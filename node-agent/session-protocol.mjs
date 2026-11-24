// DELIV 会话装载 / Ready 回传的节点侧协议原语。
//
// 与治理面 `governance/src/delivery/` 的纯函数层共享同一 wire 契约：
//   - canonical JSON（键排序、undefined 省略/数组内转 null）→ contentDigest
//   - 域分隔签名输入 `EAAGP/<schemaVersion>/<purpose>\n<digest>`（Ed25519, base64url）
//   - SessionManifest 装载前校验（resource-manifest-contract §6.1 第 1～6 步）
//
// 节点安装包自包含（仅 Node 内置模块），因此不 import 治理面 TypeScript 构建产物；
// 两端字节级一致性由 governance/test/deliv-node-agent-protocol.test.mjs 用真实 Ed25519
// 交叉验证（治理面签发 → 节点验签；节点回传 Ready → 治理面 11 步校验）。
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign, verify as edVerify } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SESSION_MANIFEST_SCHEMA_VERSION = 'eaagp.session-manifest/v1';
export const SESSION_LEASE_SCHEMA_VERSION = 'eaagp.session-lease/v1';
export const READY_EVIDENCE_SCHEMA_VERSION = 'eaagp.ready-evidence/v1';

// P0-5：`ONTOLOGY` 为 P0-4 新增的 ARTIFACT 交付类型（旧包/旧节点不含）。
// 未知类型仍然 fail-closed（MF_ENTRY_TYPE_UNSUPPORTED），不静默忽略。
export const ENTRY_TYPES = ['ROLE', 'SKILL', 'TOOL', 'KB', 'POLICY', 'MODEL', 'MEMORY', 'RUNTIME', 'ONTOLOGY'];
export const DELIVERY_CHANNELS = ['CONFIG', 'ARTIFACT', 'GATEWAY', 'CONNECTOR', 'REFERENCE'];

// 与 governance/src/delivery/session-manifest.ts 的 delivery 矩阵一致；TOOL 的 LOCAL 组合
// 尚未冻结（handoff GAP-04），这里只接受 CONFIG + executionMode=LOCAL。
export const DELIVERY_BY_TYPE = {
  ROLE: ['CONFIG'],
  SKILL: ['ARTIFACT'],
  TOOL: ['GATEWAY', 'CONNECTOR', 'CONFIG'],
  KB: ['CONNECTOR'],
  POLICY: ['CONFIG'],
  MODEL: ['REFERENCE'],
  MEMORY: ['REFERENCE'],
  RUNTIME: ['CONFIG'],
  // P0-4 §2.1：Ontology compiled JSON 只经 ARTIFACT 下发；GATEWAY/CONNECTOR 是工具通道。
  ONTOLOGY: ['ARTIFACT'],
};
export const DEFAULT_MANDATORY = {
  ROLE: true, SKILL: false, TOOL: true, KB: false, POLICY: true, MODEL: false, MEMORY: false, RUNTIME: true,
  ONTOLOGY: true,
};

// P0-4 §2.1：manifest 层只校验形状（schemaVersion 形如 eaagp.ontology/vN），
// 具体版本是否被本节点支持由装载阶段判定（SESSION-ONTOLOGY §3，fail-closed）。
export const ONTOLOGY_SCHEMA_VERSION_PATTERN = /^eaagp\.ontology\/v[0-9]+$/;
const MAX_ENTRIES = 512;
const MAX_SESSION_ENTRIES = 256;

export class SessionProtocolError extends Error {
  constructor(code, message, detail = null) {
    super(message);
    this.name = 'SessionProtocolError';
    this.code = code;
    this.detail = detail;
  }
}

export function fail(code, message, detail = null) {
  throw new SessionProtocolError(code, message, detail);
}

// ==================== canonical 编码与摘要 ====================

export function canonicalJson(value) {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map((item) => (item === undefined ? null : normalize(item)));
    if (input && typeof input === 'object') {
      return Object.fromEntries(Object.keys(input).sort().flatMap((key) => (
        input[key] === undefined ? [] : [[key, normalize(input[key])]]
      )));
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

/** 对象自身的 content digest；契约 §2.1：计算时排除 contentDigest 与 signature。 */
export function bodyDigest(body) {
  const { contentDigest: _contentDigest, signature: _signature, ...rest } = body ?? {};
  return digestOf(rest);
}

export function digestOf(payload) {
  return 'sha256:' + createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

/** 内容寻址 blob 的摘要（ARTIFACT delivery 用原始字节，不做 JSON 规范化）。 */
export function digestOfBytes(bytes) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

export function parseDigest(value) {
  return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value) ? value : null;
}

export function assertDigest(value, field = 'digest') {
  if (!parseDigest(value)) fail('MF_BAD_DIGEST', `${field} must be sha256:<64 lowercase hex>, got ${String(value)}`);
  return value;
}

export function assertNoLatest(value, field) {
  if (typeof value === 'string' && value.toLowerCase().includes('latest')) {
    fail('SM_VERSION_NOT_PINNED', `${field} must pin an exact version; "latest" is forbidden (DD-24)`);
  }
}

export function nowMs(value) {
  if (value === undefined) return Date.now();
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) fail('INVALID_TIMESTAMP', `invalid timestamp: ${String(value)}`);
  return ms;
}

export function iso(ms) {
  return new Date(ms).toISOString();
}

// ==================== Ed25519 域分隔签名 ====================

export function keyIdForPublicKey(publicKey) {
  return 'key.' + createHash('sha256').update(String(publicKey).trim()).digest('hex').slice(0, 16);
}

export function signatureInput(schemaVersion, purpose, digest) {
  return `EAAGP/${schemaVersion}/${purpose}\n${digest}`;
}

export function parseTrustedKeys(text, source = 'trusted keys') {
  const value = JSON.parse(text);
  const items = Array.isArray(value) ? value : value?.items;
  if (!Array.isArray(items)) throw new Error(`${source} must be an array or { items }`);
  return items.map((item) => {
    if (!item?.keyId || !item?.publicKey) throw new Error(`${source} entry requires keyId/publicKey`);
    createPublicKey(item.publicKey);
    return { keyId: item.keyId, publicKey: item.publicKey };
  });
}

/**
 * 会话 Manifest/Lease 信任库（带外分发，resource-manifest-contract §9.1）。
 * 未配置时返回空数组：装载侧必须 fail-closed（不去自证公钥）。
 */
export function loadSessionTrustedKeys(env = process.env, options = {}) {
  const file = options.file ?? env.SESSION_TRUSTED_PUBLIC_KEYS_FILE;
  const text = file ? (existsSync(file) ? readFileSync(file, 'utf8') : null) : env.SESSION_TRUSTED_PUBLIC_KEYS;
  return text ? parseTrustedKeys(text, 'session trusted keys') : [];
}

export function signEnvelope(purpose, schemaVersion, digest, identity, signedAt = new Date().toISOString()) {
  if (!identity?.privateKey) fail('SESSION_IDENTITY_MISSING', 'signing identity is required');
  const value = edSign(
    null,
    Buffer.from(signatureInput(schemaVersion, purpose, digest), 'utf8'),
    identity.privateKey,
  ).toString('base64url');
  return { alg: 'ed25519', keyId: identity.keyId, purpose, signedAt, value };
}

export function verifyEnvelope(envelope, purpose, schemaVersion, digest, trustedKeys) {
  if (!envelope || envelope.alg !== 'ed25519' || envelope.purpose !== purpose) return false;
  if (typeof envelope.value !== 'string' || !envelope.value) return false;
  const trusted = (trustedKeys ?? []).find((key) => key.keyId === envelope.keyId);
  if (!trusted) return false;
  try {
    return edVerify(
      null,
      Buffer.from(signatureInput(schemaVersion, purpose, digest), 'utf8'),
      createPublicKey(trusted.publicKey),
      Buffer.from(envelope.value, 'base64url'),
    );
  } catch {
    return false;
  }
}

// ==================== 资源身份密钥（Ready 证据签名） ====================

/**
 * 加载/生成资源节点身份密钥（Ed25519）。
 *
 * 契约要求：Ready 证据由资源身份密钥签名，公钥在资源注册时登记（OQ-42 归属未决，
 * 见 impl-review §5 P1-6）。本实现把私钥落在 `ARTIFACT_ROOT/<instance>/resource-key.ed25519.pkcs8`
 * （base64url DER，0600），公钥以 PEM 输出，keyId 与治理面 `keyIdForPublicKey` 一致。
 * 生产可用 `SESSION_RESOURCE_PRIVATE_KEY` 注入 KMS/HSM 导出的密钥。
 */
export function loadOrCreateResourceIdentity(artifactRoot, instanceId, options = {}) {
  const env = options.env ?? process.env;
  const configured = env.SESSION_RESOURCE_PRIVATE_KEY
    ? env.SESSION_RESOURCE_PRIVATE_KEY.replace(/\\n/g, '\n').trim()
    : null;
  const keyFile = options.file ?? (instanceId ? join(artifactRoot, instanceId, 'resource-key.ed25519.pkcs8') : null);
  let privateKey;
  if (configured) {
    privateKey = createPrivateKey(configured);
  } else {
    if (!keyFile) throw new Error('INSTANCE_ID or an explicit resource key file is required');
    mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
    let encoded;
    if (existsSync(keyFile)) {
      encoded = readFileSync(keyFile, 'utf8').trim();
    } else {
      const pair = generateKeyPairSync('ed25519');
      encoded = pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url');
      writeFileSync(keyFile, encoded, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    }
    try { chmodSync(keyFile, 0o600); } catch { /* Windows ACLs are managed by the host. */ }
    privateKey = createPrivateKey({ key: Buffer.from(encoded, 'base64url'), format: 'der', type: 'pkcs8' });
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('resource identity key must be Ed25519');
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString().trim();
  return { privateKey, publicKey, keyId: keyIdForPublicKey(publicKey), keyFile };
}

// ==================== Manifest entry 规范化（客户端侧 fail-closed） ====================

function normalizeEntry(raw, index) {
  if (!raw || typeof raw !== 'object') fail('MF_INVALID_ENTRY', `entries[${index}] must be an object`);
  const type = raw.type;
  if (!ENTRY_TYPES.includes(type)) {
    fail('MF_ENTRY_TYPE_UNSUPPORTED', `entries[${index}].type ${String(type)} is not a typed delivery type (INV-01)`);
  }
  if (typeof raw.ref !== 'string' || !raw.ref.trim()) fail('MF_INVALID_ENTRY', `entries[${index}].ref is required`);
  if (typeof raw.version !== 'string' || !raw.version.trim()) fail('MF_INVALID_ENTRY', `entries[${index}].version is required`);
  assertNoLatest(raw.version, `entries[${index}].version`);
  const digest = assertDigest(raw.digest, `entries[${index}].digest`);
  if (!DELIVERY_BY_TYPE[type].includes(raw.delivery)) {
    fail('MF_INVALID_DELIVERY', `entries[${index}] type ${type} cannot use delivery ${String(raw.delivery)}`);
  }
  if (type === 'TOOL') {
    const mode = String(raw.metadata?.executionMode ?? '').toUpperCase();
    if (!['GATEWAY', 'LOCAL', 'CONNECTOR'].includes(mode)) {
      fail('SM_MODE_MISMATCH', `TOOL entry ${raw.ref} must declare executionMode GATEWAY/LOCAL/CONNECTOR`);
    }
    if (raw.delivery === 'CONFIG' && mode !== 'LOCAL') {
      fail('MF_INVALID_DELIVERY', 'TOOL delivery CONFIG is only valid for LOCAL executionMode (handoff GAP-04, unfrozen)');
    }
  }
  if (type === 'ONTOLOGY') {
    // P0-4 §2.1：Entry 只承载 compiled JSON（delivery=ARTIFACT），metadata 必须可追溯。
    // 与 governance normalizeEntry 同口径 fail-closed；这里不做授权判定（注入 ≠ 授权）。
    const metadata = raw.metadata && typeof raw.metadata === 'object' && !Array.isArray(raw.metadata) ? raw.metadata : {};
    if (typeof metadata.schemaVersion !== 'string' || !ONTOLOGY_SCHEMA_VERSION_PATTERN.test(metadata.schemaVersion)) {
      fail('MF_INVALID_ENTRY', `ONTOLOGY entry ${raw.ref} must declare metadata.schemaVersion matching eaagp.ontology/vN`);
    }
    assertDigest(metadata.sourceDigest, `entries[${index}].metadata.sourceDigest`);
    if (typeof metadata.compilerVersion !== 'string' || !metadata.compilerVersion.trim()) {
      fail('MF_INVALID_ENTRY', `ONTOLOGY entry ${raw.ref} must declare metadata.compilerVersion`);
    }
    if (!Array.isArray(metadata.toolRefs)) {
      fail('MF_INVALID_ENTRY', `ONTOLOGY entry ${raw.ref} must declare metadata.toolRefs[] (binding declaration, not authorization)`);
    }
  }
  const mandatory = raw.mandatory === undefined ? DEFAULT_MANDATORY[type] : raw.mandatory;
  if (typeof mandatory !== 'boolean') fail('MF_INVALID_ENTRY', `entries[${index}].mandatory must be boolean`);
  return {
    type,
    ref: raw.ref,
    version: raw.version,
    digest,
    delivery: raw.delivery,
    mandatory,
    ...(raw.metadata && typeof raw.metadata === 'object' ? { metadata: raw.metadata } : {}),
  };
}

export function normalizeSessionEntries(rawEntries) {
  if (!Array.isArray(rawEntries)) fail('MF_INVALID_ENTRIES', 'entries must be an array');
  if (rawEntries.length > MAX_ENTRIES) fail('MF_TOO_MANY_ENTRIES', `${rawEntries.length} entries exceed the ${MAX_ENTRIES} limit`);
  const seen = new Set();
  const entries = rawEntries.map((raw, index) => {
    const entry = normalizeEntry(raw, index);
    const key = `${entry.type}|${entry.ref}`;
    if (seen.has(key)) fail('MF_DUPLICATE_ENTRY', `duplicate session entry ${key}`);
    seen.add(key);
    return entry;
  });
  if (entries.length > MAX_SESSION_ENTRIES) {
    fail('SES_MANIFEST_ENTRY_LIMIT', `${entries.length} entries exceed the per-session limit ${MAX_SESSION_ENTRIES}`);
  }
  return entries;
}

// ==================== 运行时版本比较（Ready 第 8 步本地可判定部分） ====================

function parseRuntimeVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ?? null };
}

export function compareRuntimeVersion(a, b) {
  const left = parseRuntimeVersion(a);
  const right = parseRuntimeVersion(b);
  if (!left || !right) fail('RUNTIME_VERSION_INVALID', `cannot compare runtime versions ${a} and ${b}`);
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1;
  }
  if (left.pre === null && right.pre === null) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;
  return left.pre.localeCompare(right.pre, 'en', { numeric: true });
}

export function satisfiesRuntimeRequirements(requirements, version) {
  if (!requirements) return true;
  if (!parseRuntimeVersion(version)) return false;
  if (requirements.minRuntimeVersion && compareRuntimeVersion(version, requirements.minRuntimeVersion) < 0) return false;
  if (requirements.maxRuntimeVersion && compareRuntimeVersion(version, requirements.maxRuntimeVersion) > 0) return false;
  return true;
}

// ==================== SessionManifest 装载前校验（契约 §6.1） ====================

export function verifySessionManifest(manifest, options = {}) {
  const now = nowMs(options.now);
  const skew = options.clockSkewMs ?? 60_000;
  const usedNonces = new Set(options.usedNonces ?? []);
  const failures = [];
  const checks = {};

  checks.schemaVersion = manifest?.schemaVersion === SESSION_MANIFEST_SCHEMA_VERSION;
  if (!checks.schemaVersion) {
    failures.push({ code: 'MF_UNSUPPORTED_VERSION', message: `unsupported SessionManifest schemaVersion ${String(manifest?.schemaVersion)}` });
  }

  const computed = manifest?.contentDigest ? bodyDigest(manifest) : null;
  checks.contentDigest = computed !== null && computed === manifest.contentDigest;
  if (!checks.contentDigest) failures.push({ code: 'MF_DIGEST_MISMATCH', message: 'SessionManifest contentDigest does not bind its body' });

  checks.signatureValid = false;
  try {
    checks.signatureValid = computed !== null
      && verifyEnvelope(manifest?.signature, 'session-manifest', SESSION_MANIFEST_SCHEMA_VERSION, computed, options.trustedKeys);
  } catch (error) {
    failures.push({ code: 'SM_SIGNATURE_INVALID', message: error?.message ?? 'SessionManifest signature invalid' });
  }
  if (!checks.signatureValid && !failures.some((failure) => failure.code === 'SM_SIGNATURE_INVALID')) {
    failures.push({ code: 'SM_SIGNATURE_INVALID', message: 'SessionManifest signature is invalid' });
  }

  checks.audience = options.expectedResourceId === undefined
    ? true
    : manifest?.lease?.audience === options.expectedResourceId && manifest?.resource?.resourceId === options.expectedResourceId;
  if (!checks.audience) failures.push({ code: 'SM_AUDIENCE_MISMATCH', message: 'manifest audience/resource does not match this DSH resource' });

  checks.tenant = options.expectedTenantId === undefined || manifest?.tenantId === options.expectedTenantId;
  if (!checks.tenant) failures.push({ code: 'SM_TENANT_MISMATCH', message: 'manifest tenant does not match the node tenant binding' });

  const issued = Date.parse(manifest?.lease?.issuedAt);
  const expires = Date.parse(manifest?.lease?.expiresAt);
  checks.leaseActive = Number.isFinite(issued) && Number.isFinite(expires) && issued - skew <= now && now <= expires + skew;
  if (!checks.leaseActive) failures.push({ code: 'LEASE_EXPIRED', message: 'manifest lease is not currently valid' });

  const nonce = manifest?.lease?.nonce;
  checks.nonceUnused = typeof nonce === 'string' && nonce.length > 0 && !usedNonces.has(nonce);
  if (!checks.nonceUnused) failures.push({ code: 'SM_NONCE_REPLAYED', message: 'manifest lease nonce is missing or already used' });

  checks.leaseSequence = Number.isInteger(manifest?.lease?.sequence) && manifest.lease.sequence >= 1;
  if (!checks.leaseSequence) failures.push({ code: 'SM_LEASE_SEQUENCE_INVALID', message: 'manifest lease sequence must be an integer >= 1' });

  checks.entriesValid = true;
  try {
    normalizeSessionEntries(manifest?.entries);
  } catch (error) {
    checks.entriesValid = false;
    failures.push({ code: error?.code ?? 'MF_INVALID_ENTRY', message: error?.message ?? 'manifest entries are invalid' });
  }

  return { ok: Object.values(checks).every(Boolean), checks, failures };
}

export function assertSessionManifest(manifest, options = {}) {
  const result = verifySessionManifest(manifest, options);
  if (!result.ok) {
    const first = result.failures[0] ?? { code: 'SM_INVALID', message: 'SessionManifest verification failed' };
    fail(first.code, first.message);
  }
  return result;
}

/** E-02 响应头 `X-EAAGP-Manifest-Digest` 与复算 digest 的比对（契约 §4.3）。 */
export function assertManifestDigestHeader(manifest, headerDigest) {
  if (headerDigest == null) return null;
  if (headerDigest !== bodyDigest(manifest)) {
    fail('MF_DIGEST_MISMATCH', 'X-EAAGP-Manifest-Digest does not match the recomputed SessionManifest digest');
  }
  return headerDigest;
}

// ==================== 单次使用 nonce 存储（防本机重复 Ready） ====================

/**
 * Manifest/Lease nonce 单次使用记录。
 * - 有 directory：每个 nonce 一个文件（sha256 文件名 + 原文内容），write flag 'wx' 保证并发唯一；
 * - 无 directory：进程内存（测试/一次性工具）。
 * 服务端仍保留权威 nonce 库；本存储只防止本节点把同一 Manifest 重复用于 Ready。
 */
export function createNonceStore({ directory = null } = {}) {
  const dir = directory ? String(directory) : null;
  const memory = new Map();
  const fileFor = (nonce) => join(dir, createHash('sha256').update(String(nonce)).digest('hex') + '.json');
  const store = {
    directory: dir,
    has(nonce) {
      if (typeof nonce !== 'string' || !nonce) return false;
      if (memory.has(nonce)) return true;
      if (!dir) return false;
      return existsSync(fileFor(nonce));
    },
    all() {
      const values = new Set(memory.keys());
      if (dir && existsSync(dir)) {
        for (const name of readdirSync(dir)) {
          if (!name.endsWith('.json')) continue;
          try {
            const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
            if (typeof parsed?.nonce === 'string') values.add(parsed.nonce);
          } catch { /* 忽略损坏记录；服务端 nonce 库仍是权威 */ }
        }
      }
      return [...values];
    },
    remember(nonce, meta = {}) {
      if (store.has(nonce)) fail('SM_NONCE_REPLAYED', 'manifest lease nonce was already used on this node');
      const record = { nonce, usedAt: new Date().toISOString(), ...meta };
      memory.set(nonce, record);
      if (!dir) return record;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      try {
        writeFileSync(fileFor(nonce), JSON.stringify(record), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      } catch (error) {
        if (error?.code === 'EEXIST') fail('SM_NONCE_REPLAYED', 'manifest lease nonce was already used on this node');
        throw error;
      }
      return record;
    },
    size() {
      return store.all().length;
    },
  };
  return store;
}
