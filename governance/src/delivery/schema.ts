// DELIV 交付域公共编码规则（resource-manifest-contract §2、ready-evidence-schema §2）。
//
// 本文件只做纯函数/密钥装载，不触库、不注册路由。契约状态为 proposed，
// 字段名以 .tasks/review/EAAGP-004-v2/architect/resource-manifest-contract.md 为准。
import { createPublicKey, generateKeyPairSync, sign as edSign, verify as edVerify } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { canonicalJson, digestContent } from '../compiler.js';
import { keyIdForPublicKey } from '../release-signing.js';

export const RELEASE_MANIFEST_SCHEMA_VERSION = 'eaagp.release-manifest/v1';
export const RELEASE_MANIFEST_SCHEMA_VERSION_V2 = 'eaagp.release-manifest/v2';
export const SESSION_MANIFEST_SCHEMA_VERSION = 'eaagp.session-manifest/v1';
export const SESSION_MANIFEST_SCHEMA_VERSION_V2 = 'eaagp.session-manifest/v2';
export const SESSION_LEASE_SCHEMA_VERSION = 'eaagp.session-lease/v1';
export const READY_EVIDENCE_SCHEMA_VERSION = 'eaagp.ready-evidence/v1';

/** Date.toISOString() 的原文字节。v2 签名覆盖这串字符，不覆盖解析后的时刻。 */
const SIGNED_AT_CANONICAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export type ManifestPurpose =
  | 'release-manifest'
  | 'session-manifest'
  | 'session-lease'
  | 'tool-grant'
  | 'ready-evidence';

/** 治理面持有私钥、可主动签发的用途（Ready 证据由资源侧签发，治理面只验签）。 */
export type ServerSigningPurpose = 'session-manifest' | 'session-lease';

export interface TrustedKey {
  keyId: string;
  publicKey: string;
}

export interface SigningConfig {
  privateKey: string;
  publicKey: string;
  keyId: string;
}

export interface SignatureEnvelope {
  alg: 'ed25519';
  keyId: string;
  purpose: ManifestPurpose;
  signedAt: string;
  value: string;
}

/** 统一的结构化错误；与项目其他模块一致，路由层再映射 HTTP。 */
export function fail(status: number, code: string, message: string, details?: unknown): never {
  throw { status, code, message, ...(details === undefined ? {} : { details }) };
}

export function nowMs(value?: Date | string | number): number {
  if (value === undefined) return Date.now();
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) fail(400, 'INVALID_TIMESTAMP', `invalid timestamp: ${String(value)}`);
  return ms;
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** 契约 §2.1：计算对象自身 digest 时排除 digest 与 signature。 */
export function bodyDigest(body: Record<string, any>): string {
  const { contentDigest: _contentDigest, signature: _signature, ...rest } = body;
  return digestContent(rest);
}

/** 契约 §2.2：域分隔签名输入，防跨用途/跨版本重放。v1 字节止于 digest。 */
export function signatureInput(schemaVersion: string, purpose: ManifestPurpose, digest: string): string {
  return `EAAGP/${schemaVersion}/${purpose}\n${digest}`;
}

export function signedAtBoundSchema(schemaVersion: string): boolean {
  return schemaVersion === RELEASE_MANIFEST_SCHEMA_VERSION_V2
    || schemaVersion === SESSION_MANIFEST_SCHEMA_VERSION_V2;
}

export function isSupportedReleaseManifestSchema(schemaVersion: unknown): schemaVersion is string {
  return schemaVersion === RELEASE_MANIFEST_SCHEMA_VERSION || schemaVersion === RELEASE_MANIFEST_SCHEMA_VERSION_V2;
}

export function isSupportedSessionManifestSchema(schemaVersion: unknown): schemaVersion is string {
  return schemaVersion === SESSION_MANIFEST_SCHEMA_VERSION || schemaVersion === SESSION_MANIFEST_SCHEMA_VERSION_V2;
}

/**
 * v1（以及 lease / ready-evidence）维持 `EAAGP/<schema>/<purpose>\n<digest>`。
 * v2 在下一行追加 canonical `signedAt`。v2 不得回退到不含时间的输入。
 */
export function signatureMaterial(schemaVersion: string, purpose: string, digest: string, signedAt?: string): string {
  const base = signatureInput(schemaVersion, purpose as ManifestPurpose, digest);
  if (!signedAtBoundSchema(schemaVersion)) return base;
  if (typeof signedAt !== 'string' || !SIGNED_AT_CANONICAL.test(signedAt)) {
    fail(422, 'SIG_SIGNED_AT_INVALID', 'v2 signature input requires signedAt as UTC ISO-8601 with milliseconds');
  }
  return `${base}\n${signedAt}`;
}

export function assertDigest(value: unknown): string {
  if (typeof value !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value)) {
    fail(422, 'MF_BAD_DIGEST', `digest must be sha256:<64 lowercase hex>, got ${String(value)}`);
  }
  return value;
}

export function assertNoLatest(value: unknown, field: string): void {
  if (typeof value === 'string' && value.toLowerCase().includes('latest')) {
    fail(409, 'SM_VERSION_NOT_PINNED', `${field} must pin an exact version; "latest" is forbidden (DD-24)`);
  }
}

const ENV_PREFIX: Record<ServerSigningPurpose, string> = {
  'session-manifest': 'DELIV_SESSION_MANIFEST',
  'session-lease': 'DELIV_SESSION_LEASE',
};

const devKeys = new Map<ServerSigningPurpose, SigningConfig>();

function readKey(value: string | undefined): string | null {
  return value ? value.replace(/\\n/g, '\n').trim() : null;
}

function devKey(purpose: ServerSigningPurpose): SigningConfig {
  const cached = devKeys.get(purpose);
  if (cached) return cached;
  const pair = generateKeyPairSync('ed25519');
  const config: SigningConfig = {
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    keyId: '',
  };
  config.keyId = keyIdForPublicKey(config.publicKey);
  devKeys.set(purpose, config);
  return config;
}

/**
 * 会话/租约签名密钥按 purpose 隔离（契约 §2.2 / OQ-42）。
 * AUTH_DISABLED=true 的隔离开发环境生成进程内临时密钥；正式环境必须显式配置。
 */
export function loadDeliverySigningConfig(purpose: ServerSigningPurpose, env: NodeJS.ProcessEnv = process.env): SigningConfig {
  const prefix = ENV_PREFIX[purpose];
  const privateKey = readKey(env[`${prefix}_PRIVATE_KEY`]);
  let publicKey = readKey(env[`${prefix}_PUBLIC_KEY`]);
  if (!privateKey) {
    if (env.AUTH_DISABLED === 'true') return devKey(purpose);
    fail(500, 'DELIV_SIGNING_KEY_MISSING', `${prefix}_PRIVATE_KEY is required for purpose ${purpose}`);
  }
  if (!publicKey) publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  return { privateKey, publicKey, keyId: keyIdForPublicKey(publicKey) };
}

function parseTrustedKeys(text: string, source: string): TrustedKey[] {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(500, 'DELIV_RELEASE_TRUST_INVALID', `${source} is not valid JSON`);
  }
  const items = Array.isArray(parsed) ? parsed : parsed?.items;
  if (!Array.isArray(items)) fail(500, 'DELIV_RELEASE_TRUST_INVALID', `${source} must be an array or { items }`);
  return items.map((item: any, index: number) => {
    if (!item?.keyId || !item?.publicKey) {
      fail(500, 'DELIV_RELEASE_TRUST_INVALID', `${source} entry ${index} requires keyId/publicKey`);
    }
    createPublicKey(item.publicKey);
    return { keyId: String(item.keyId), publicKey: String(item.publicKey) };
  });
}

/**
 * ReleaseManifest 验签信任库（OQ-42 的信任分发仍是提案；本切片只做 env/文件带外装载）。
 *
 * 来源优先级：
 *   1. `RELEASE_TRUSTED_PUBLIC_KEYS`（JSON 数组或 `{ items }`）；
 *   2. `RELEASE_TRUSTED_PUBLIC_KEYS_FILE`（JSON 文件）。
 * 隔离开发环境（AUTH_DISABLED=true）允许从 `RELEASE_SIGNING_PRIVATE_KEY` 派生公钥自签自验，
 * 生产环境必须显式配置信任库，否则 E-01 fail-closed（INV-06）。
 */
export function loadReleaseTrustedKeys(env: NodeJS.ProcessEnv = process.env): TrustedKey[] {
  // 注意：内联 JSON 里的 PEM 换行是 `\n` 转义序列，不能在这里做 PEM 反转义（会破坏 JSON）。
  const inline = String(env.RELEASE_TRUSTED_PUBLIC_KEYS ?? '').trim();
  const file = String(env.RELEASE_TRUSTED_PUBLIC_KEYS_FILE ?? env.RELEASE_TRUSTED_KEYS_FILE ?? '').trim();
  const text = inline || (file && existsSync(file) ? readFileSync(file, 'utf8') : null);
  if (text) return parseTrustedKeys(text, 'release trusted keys');
  if (env.AUTH_DISABLED === 'true') {
    const privateKey = readKey(env.RELEASE_SIGNING_PRIVATE_KEY);
    if (privateKey) {
      const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
      return [{ keyId: keyIdForPublicKey(publicKey), publicKey }];
    }
  }
  return [];
}

export function signDetached(
  purpose: ManifestPurpose,
  schemaVersion: string,
  digest: string,
  config: SigningConfig,
  signedAt: string = new Date().toISOString(),
): SignatureEnvelope {
  const value = edSign(null, Buffer.from(signatureMaterial(schemaVersion, purpose, digest, signedAt), 'utf8'), config.privateKey).toString('base64url');
  return { alg: 'ed25519', keyId: config.keyId, purpose, signedAt, value };
}

export function verifyDetached(
  envelope: SignatureEnvelope | null | undefined,
  purpose: ManifestPurpose,
  schemaVersion: string,
  digest: string,
  trustedKeys: TrustedKey[],
): boolean {
  if (!envelope || envelope.alg !== 'ed25519') fail(422, 'SIG_FORMAT_INVALID', 'ed25519 signature envelope is required');
  if (envelope.purpose !== purpose) fail(422, 'SIG_PURPOSE_MISMATCH', `signature purpose ${String(envelope.purpose)} != ${purpose}`);
  const trusted = trustedKeys.find((key) => key.keyId === envelope.keyId);
  if (!trusted) fail(401, 'SIG_KEY_UNTRUSTED', `signing key is not trusted for purpose ${purpose}: ${String(envelope.keyId)}`);
  const material = signatureMaterial(schemaVersion, purpose, digest, envelope.signedAt);
  let valid = false;
  try {
    valid = edVerify(
      null,
      Buffer.from(material, 'utf8'),
      createPublicKey(trusted.publicKey),
      Buffer.from(envelope.value, 'base64url'),
    );
  } catch {
    fail(422, 'SIG_FORMAT_INVALID', 'signature envelope cannot be decoded');
  }
  return valid;
}

interface ParsedVersion {
  core: [number, number, number];
  pre: string | null;
}

function parseRuntimeVersion(value: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value).trim());
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ?? null,
  };
}

/** 语义化版本比较：prerelease 低于同 core 的正式版（0.2.1-rc.3 < 0.2.1）。 */
export function compareRuntimeVersion(a: string, b: string): number {
  const left = parseRuntimeVersion(a);
  const right = parseRuntimeVersion(b);
  if (!left || !right) fail(422, 'RUNTIME_VERSION_INVALID', `cannot compare runtime versions ${a} and ${b}`);
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1;
  }
  if (left.pre === null && right.pre === null) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;
  return left.pre.localeCompare(right.pre, 'en', { numeric: true });
}

export function satisfiesRuntimeRequirements(
  requirements: { minRuntimeVersion?: string | null; maxRuntimeVersion?: string | null } | null | undefined,
  version: string,
): boolean {
  if (!requirements) return true;
  if (!parseRuntimeVersion(version)) return false;
  if (requirements.minRuntimeVersion && compareRuntimeVersion(version, requirements.minRuntimeVersion) < 0) return false;
  if (requirements.maxRuntimeVersion && compareRuntimeVersion(version, requirements.maxRuntimeVersion) > 0) return false;
  return true;
}

export function canonicalize(value: unknown): string {
  return canonicalJson(value);
}
