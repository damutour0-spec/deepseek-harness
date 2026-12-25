// DELIV 会话装载 / Ready 回传的节点侧协议原语。
//
// 与治理面 `governance/src/delivery/` 的纯函数层共享同一 wire 契约：
//   - canonical JSON（键排序、undefined 省略/数组内转 null）→ contentDigest
//   - 域分隔签名输入 `EAAGP/<schemaVersion>/<purpose>\n<digest>`（Ed25519, base64url）
//   - session-manifest v2 在下一行追加 canonical signedAt，不回退到 v1 输入
//   - SessionManifest 装载前校验（resource-manifest-contract §6.1 第 1～6 步）
//
// 节点安装包自包含（仅 Node 内置模块），因此不 import 治理面 TypeScript 构建产物；
// 两端字节级一致性由 governance/test/deliv-node-agent-protocol.test.mjs 用真实 Ed25519
// 交叉验证（治理面签发 → 节点验签；节点回传 Ready → 治理面 11 步校验）。
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign, verify as edVerify } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SESSION_MANIFEST_SCHEMA_VERSION = 'eaagp.session-manifest/v1';
export const SESSION_MANIFEST_SCHEMA_VERSION_V2 = 'eaagp.session-manifest/v2';
export const SESSION_LEASE_SCHEMA_VERSION = 'eaagp.session-lease/v1';
const SIGNED_AT_CANONICAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const READY_EVIDENCE_SCHEMA_VERSION = 'eaagp.ready-evidence/v1';

// P0-5：`ONTOLOGY` 为 P0-4 新增的 ARTIFACT 交付类型（旧包/旧节点不含）。
// P1-5：`KNOWLEDGE` / `CONTEXT` 为 REFERENCE 交付类型（无正文，只登记引用）。
// 未知类型仍然 fail-closed（MF_ENTRY_TYPE_UNSUPPORTED），不静默忽略。
export const ENTRY_TYPES = [
  'ROLE', 'SKILL', 'TOOL', 'KB', 'POLICY', 'MODEL', 'MEMORY', 'RUNTIME', 'ONTOLOGY', 'KNOWLEDGE', 'CONTEXT',
];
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
  // P1-5：KNOWLEDGE/CONTEXT 只经 REFERENCE 下发（无字节；正文由 Provider 在运行期按授权解析）。
  KNOWLEDGE: ['REFERENCE'],
  CONTEXT: ['REFERENCE'],
};
export const DEFAULT_MANDATORY = {
  ROLE: true, SKILL: false, TOOL: true, KB: false, POLICY: true, MODEL: false, MEMORY: false, RUNTIME: true,
  ONTOLOGY: true,
  KNOWLEDGE: false, CONTEXT: true,
};

/** P1-5 §2.1：REFERENCE 通道的 Entry 类型（只固定「哪份资产的哪个版本/构建/Provider」）。 */
export const REFERENCE_ENTRY_TYPES = ['KNOWLEDGE', 'CONTEXT'];

/**
 * 契约 `phase2-p1-manifest-knowledge-context.md` §1.1：`providerRef` 正则
 * （P1-11 errata D1：name 允许点/下划线/连字符；版本部分逐字 `major.minor.patch`）。
 * providerRef 是独立必填字段，不从 assetId/provider id 派生。
 */
export const MANIFEST_PROVIDER_REF_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$/;
/** 契约 §1.4：`accessScope` 语法（声明性，不是授权）。 */
export const MANIFEST_ACCESS_SCOPE_PATTERN = /^(tenant|data-scope|org-position|user):[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
/** 契约 §1.5：`metadata` 体量上限（>8 KiB → MF_INVALID_ENTRY）。 */
export const MAX_REFERENCE_ENTRY_METADATA_BYTES = 8 * 1024;
/** 契约 §1.5：允许的 metadata 键（白名单；其它键忽略且不参与 digest 语义）。 */
export const REFERENCE_ENTRY_METADATA_KEYS = Object.freeze({
  KNOWLEDGE: Object.freeze(['schemaVersion', 'indexBuildDigest', 'retrievalMode', 'aclRef', 'contentLanguage', 'note']),
  CONTEXT: Object.freeze([
    'schemaVersion', 'supportedSections', 'freshnessSeconds', 'sourceKind', 'note',
    // item 117：CONTEXT 五项引用闭包的验证/评估回显（仅引用，不含正文）。
    'verificationDigest', 'evaluationRunId',
  ]),
});
/** 契约 §1.5 禁止项：正文 / chunk / endpoint / secret / 用户清单。命中即拒绝（fail-closed）。 */
const FORBIDDEN_METADATA_KEYS = new Set([
  'text', 'content', 'body', 'chunks', 'chunk', 'endpoint', 'secret', 'secrets', 'credential', 'credentials',
  'users', 'userlist', 'documenttext',
]);

// P0-4 §2.1：manifest 层只校验形状（schemaVersion 形如 eaagp.ontology/vN），
// 具体版本是否被本节点支持由装载阶段判定（SESSION-ONTOLOGY §3，fail-closed）。
export const ONTOLOGY_SCHEMA_VERSION_PATTERN = /^eaagp\.ontology\/v[0-9]+$/;
const MAX_ENTRIES = 512;
const MAX_SESSION_ENTRIES = 256;

/**
 * `accessScope` 解析（语法已由 normalize 校验；不可解析 → null，调用方 fail-closed）。
 * 注意语义：`accessScope` 只声明「这个引用面向谁」，不是授权（运行期仍以 PDP + Provider ACL 为准）。
 */
export function parseAccessScope(scope) {
  const match = MANIFEST_ACCESS_SCOPE_PATTERN.exec(String(scope ?? '').trim());
  if (!match) return null;
  const kind = match[1];
  return { kind, value: String(scope).trim().slice(kind.length + 1) };
}

export function isReferenceEntryType(type) {
  return REFERENCE_ENTRY_TYPES.includes(type);
}

function referenceEntryErrorCode(type) {
  return type === 'KNOWLEDGE' ? 'MF_INVALID_KNOWLEDGE_ENTRY' : 'MF_INVALID_CONTEXT_ENTRY';
}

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

export function isSupportedSessionManifestSchema(schemaVersion) {
  return schemaVersion === SESSION_MANIFEST_SCHEMA_VERSION || schemaVersion === SESSION_MANIFEST_SCHEMA_VERSION_V2;
}

export function signatureInput(schemaVersion, purpose, digest, signedAt) {
  const base = `EAAGP/${schemaVersion}/${purpose}\n${digest}`;
  if (schemaVersion !== SESSION_MANIFEST_SCHEMA_VERSION_V2) return base;
  if (typeof signedAt !== 'string' || !SIGNED_AT_CANONICAL.test(signedAt)) {
    fail('SIG_SIGNED_AT_INVALID', 'session manifest v2 signature requires signedAt as UTC ISO-8601 with milliseconds');
  }
  return `${base}\n${signedAt}`;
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
    Buffer.from(signatureInput(schemaVersion, purpose, digest, signedAt), 'utf8'),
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
      Buffer.from(signatureInput(schemaVersion, purpose, digest, envelope.signedAt), 'utf8'),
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

/**
 * P1-5 §1.1/§2：KNOWLEDGE/CONTEXT Entry 的**纯结构**校验（无 DB），与治理面
 * `governance/src/delivery/session-manifest.ts` 的 `normalizeReferenceEntry` 同口径：
 * 节点只验证被签名覆盖的形状与等值约束；`assetVersionId` 存在性、构建/租户状态属签发侧事实。
 * 这里**不下载正文**、不做授权判定（Reference ≠ 权限绕过）。
 */
function normalizeReferenceEntry(raw, index, type, mandatory) {
  const code = referenceEntryErrorCode(type);
  const assetId = typeof raw.assetId === 'string' ? raw.assetId.trim() : '';
  if (!assetId) fail(code, `entries[${index}].assetId is required for ${type} entries`);
  if (assetId !== raw.ref) {
    fail('MF_ASSET_ID_REF_MISMATCH', `entries[${index}].assetId ${assetId} must equal ref ${String(raw.ref)} (P0 compatibility field)`);
  }
  const assetVersionId = typeof raw.assetVersionId === 'string' ? raw.assetVersionId.trim() : '';
  if (!assetVersionId) fail(code, `entries[${index}].assetVersionId is required for ${type} entries`);
  const expectedVersionId = `${raw.ref}@${raw.version}`;
  if (assetVersionId !== expectedVersionId) {
    fail('MF_ENTRY_VERSION_LABEL_MISMATCH',
      `entries[${index}].assetVersionId ${assetVersionId} must equal <ref>@<version> (${expectedVersionId})`);
  }
  // CONTEXT 必须显式声明 indexBuildId:null（键必须存在），KNOWLEDGE 必须非空：
  // 缺省值会掩盖签发端漏填，因此键缺失一律拒绝。
  if (!Object.prototype.hasOwnProperty.call(raw, 'indexBuildId')) {
    fail(code, `entries[${index}].indexBuildId key is required (${type === 'CONTEXT' ? 'must be null' : 'knowledge index build id'})`);
  }
  let indexBuildId;
  if (type === 'KNOWLEDGE') {
    if (typeof raw.indexBuildId !== 'string' || !raw.indexBuildId.trim()) {
      fail(code, `KNOWLEDGE entry ${raw.ref} requires a non-null indexBuildId (knowledge_index_build reference)`);
    }
    indexBuildId = raw.indexBuildId.trim();
  } else {
    if (raw.indexBuildId !== null) {
      fail(code, `CONTEXT entry ${raw.ref} must declare indexBuildId=null (context providers are not index built)`);
    }
    indexBuildId = null;
  }
  const providerRef = typeof raw.providerRef === 'string' ? raw.providerRef.trim() : '';
  if (!providerRef) fail(code, `entries[${index}].providerRef is required for ${type} entries`);
  if (!MANIFEST_PROVIDER_REF_PATTERN.test(providerRef)) {
    fail('MF_PROVIDER_REF_INVALID', `entries[${index}].providerRef ${providerRef} must match <name>@<major.minor.patch> (name: a-z0-9 . _ -)`);
  }
  const accessScope = typeof raw.accessScope === 'string' ? raw.accessScope.trim() : '';
  if (!accessScope) fail(code, `entries[${index}].accessScope is required for ${type} entries`);
  if (!MANIFEST_ACCESS_SCOPE_PATTERN.test(accessScope)) {
    fail('MF_ACCESS_SCOPE_INVALID',
      `entries[${index}].accessScope must match tenant:|data-scope:|org-position:|user:<id> (declaration, not authorization)`);
  }
  const required = raw.required === undefined ? DEFAULT_MANDATORY[type] : raw.required;
  if (typeof required !== 'boolean') fail(code, `entries[${index}].required must be boolean when present`);
  if (required !== mandatory) {
    fail('MF_REQUIRED_ENTRY_MISMATCH',
      `entries[${index}].required ${required} must equal the P0 compatibility field mandatory ${mandatory}`);
  }

  // metadata（有界、非权威、白名单）：未知键丢弃；正文/秘密类键拒绝；>8 KiB 拒绝。
  let metadata;
  if (raw.metadata !== undefined && raw.metadata !== null) {
    if (typeof raw.metadata !== 'object' || Array.isArray(raw.metadata)) {
      fail(code, `entries[${index}].metadata must be an object for ${type} entries`);
    }
    const keys = Object.keys(raw.metadata);
    for (const key of keys) {
      if (FORBIDDEN_METADATA_KEYS.has(String(key).toLowerCase())) {
        fail(code, `entries[${index}].metadata.${key} is forbidden (no body/chunk/endpoint/secret/user list may be referenced)`);
      }
    }
    if (Buffer.byteLength(JSON.stringify(raw.metadata), 'utf8') > MAX_REFERENCE_ENTRY_METADATA_BYTES) {
      fail('MF_INVALID_ENTRY', `entries[${index}].metadata exceeds the ${MAX_REFERENCE_ENTRY_METADATA_BYTES} byte limit`);
    }
    const allowed = REFERENCE_ENTRY_METADATA_KEYS[type];
    metadata = {};
    for (const key of keys) {
      if (allowed.includes(key)) metadata[key] = raw.metadata[key];
    }
    if (metadata.indexBuildDigest !== undefined) assertDigest(metadata.indexBuildDigest, `entries[${index}].metadata.indexBuildDigest`);
    // item 117：CONTEXT metadata 回显验证结果；digest 形状校验、run id 非空字符串。
    if (metadata.verificationDigest !== undefined) {
      assertDigest(metadata.verificationDigest, `entries[${index}].metadata.verificationDigest`);
    }
    if (metadata.evaluationRunId !== undefined
      && (typeof metadata.evaluationRunId !== 'string' || !metadata.evaluationRunId.trim())) {
      // 与 governance 同口径：CONTEXT entry 级校验失败用 MF_INVALID_CONTEXT_ENTRY（item 117 观察统一）。
      fail(code, `entries[${index}].metadata.evaluationRunId must be a non-empty string`);
    }
    if (Object.keys(metadata).length === 0) metadata = undefined;
  }
  return {
    assetId,
    assetVersionId,
    indexBuildId,
    providerRef,
    accessScope,
    required,
    ...(metadata ? { metadata } : {}),
  };
}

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
  if (isReferenceEntryType(type)) {
    // P1-5：KNOWLEDGE/CONTEXT 的冻结字段 + P0 等值约束
    // （assetId=ref / assetVersionId=ref@version / required=mandatory），与治理面一致。
    return {
      type,
      ref: raw.ref,
      version: raw.version,
      digest,
      delivery: raw.delivery,
      mandatory,
      ...normalizeReferenceEntry(raw, index, type, mandatory),
    };
  }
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
  // R4-01 E-02 整改：生命周期发现（C2-3 Lease 续租）只需要证明外层 lease 副本绑定到
  // 已验签的 SessionManifest。签名内的 lease 窗口是签发时快照，续租后服务端
  // sequence/expiresAt 会推进，过期快照不能拿来否定活着的 Lease；因此该调用方可以
  // 显式跳过窗口与 nonce 两项。schema/digest/签名/audience/tenant/entries 仍然强制。
  // 默认两项均为 true，装载路径行为不变。
  const enforceLeaseWindow = options.enforceLeaseWindow !== false;
  const enforceNonce = options.enforceNonce !== false;
  const failures = [];
  const checks = {};

  checks.schemaVersion = isSupportedSessionManifestSchema(manifest?.schemaVersion);
  if (!checks.schemaVersion) {
    failures.push({ code: 'MF_UNSUPPORTED_VERSION', message: `unsupported SessionManifest schemaVersion ${String(manifest?.schemaVersion)}` });
  }

  const computed = manifest?.contentDigest ? bodyDigest(manifest) : null;
  checks.contentDigest = computed !== null && computed === manifest.contentDigest;
  if (!checks.contentDigest) failures.push({ code: 'MF_DIGEST_MISMATCH', message: 'SessionManifest contentDigest does not bind its body' });

  checks.signatureValid = false;
  try {
    checks.signatureValid = checks.schemaVersion
      && computed !== null
      && verifyEnvelope(manifest?.signature, 'session-manifest', manifest.schemaVersion, computed, options.trustedKeys);
  } catch (error) {
    failures.push({ code: 'SM_SIGNATURE_INVALID', message: error?.message ?? 'SessionManifest signature invalid' });
  }
  if (!checks.signatureValid && !failures.some((failure) => failure.code === 'SM_SIGNATURE_INVALID')) {
    failures.push({ code: 'SM_SIGNATURE_INVALID', message: 'SessionManifest signature is invalid' });
  }

  // R4-01：信封验签通过仍不够。body.signingKeyId 与 signature.keyId 不一致时 fail-closed。
  checks.signingKeyBound = typeof manifest?.signingKeyId === 'string'
    && manifest.signingKeyId.length > 0
    && manifest.signingKeyId === manifest?.signature?.keyId;
  if (!checks.signingKeyBound) {
    failures.push({ code: 'SM_SIGNING_KEY_MISMATCH', message: 'SessionManifest signingKeyId does not match signature.keyId' });
  }

  checks.audience = options.expectedResourceId === undefined
    ? true
    : manifest?.lease?.audience === options.expectedResourceId && manifest?.resource?.resourceId === options.expectedResourceId;
  if (!checks.audience) failures.push({ code: 'SM_AUDIENCE_MISMATCH', message: 'manifest audience/resource does not match this DSH resource' });

  checks.tenant = options.expectedTenantId === undefined || manifest?.tenantId === options.expectedTenantId;
  if (!checks.tenant) failures.push({ code: 'SM_TENANT_MISMATCH', message: 'manifest tenant does not match the node tenant binding' });

  const issued = Date.parse(manifest?.lease?.issuedAt);
  const expires = Date.parse(manifest?.lease?.expiresAt);
  checks.leaseActive = enforceLeaseWindow
    ? Number.isFinite(issued) && Number.isFinite(expires) && issued - skew <= now && now <= expires + skew
    : true;
  if (!checks.leaseActive) failures.push({ code: 'LEASE_EXPIRED', message: 'manifest lease is not currently valid' });

  const nonce = manifest?.lease?.nonce;
  checks.nonceUnused = enforceNonce
    ? typeof nonce === 'string' && nonce.length > 0 && !usedNonces.has(nonce)
    : true;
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
