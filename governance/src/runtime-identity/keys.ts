/**
 * P1-7 Runtime Identity 密钥（EdDSA / Ed25519），按用途隔离并以 `kid` 版本化（契约 §2 / §3.2）。
 *
 * 硬约束（ADR-0018 §3 / 契约 §2）：
 *   - 算法固定 Ed25519；密钥用途 `purpose='runtime-identity'`；
 *   - **不得**复用 `release-manifest` / `session-lease` / `session-manifest` 密钥：
 *     装载时与其他用途的公钥指纹比对，命中即 `RUNTIME_IDENTITY_KEY_REUSED`；
 *   - 私钥只存在治理面（env 或受控文件），公钥可经 `GET /api/v1/runtime/identity/keys` 分发；
 *   - 旧 `kid` 在过渡窗内仍可验签，`retireAt` 之后从信任集移除并拒绝（`RUNTIME_KEY_UNKNOWN`）；
 *   - 隔离开发环境（`AUTH_DISABLED=true`）允许进程内临时密钥；正式环境缺密钥 fail-closed（503）。
 *
 * 环境变量：
 *   RUNTIME_IDENTITY_PRIVATE_KEY / RUNTIME_IDENTITY_PRIVATE_KEY_FILE   （PKCS8 PEM）
 *   RUNTIME_IDENTITY_PUBLIC_KEY  / RUNTIME_IDENTITY_PUBLIC_KEY_FILE    （SPKI PEM 或 base64url DER）
 *   RUNTIME_IDENTITY_KEY_ID                                             （可选显式 kid）
 *   RUNTIME_IDENTITY_KEY_PURPOSE                                        （若设置必须为 runtime-identity）
 *   RUNTIME_IDENTITY_VERIFICATION_KEYS                                  （JSON 数组：轮换期旧公钥）
 */
import { createHash, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  RUNTIME_IDENTITY_ERROR_CODES as CODES,
  ritError,
} from './errors.js';

export const RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
/** 其他用途的公钥环境变量：命中同一公钥即视为跨用途复用（禁止）。 */
export const RUNTIME_IDENTITY_FOREIGN_KEY_ENVS = Object.freeze([
  'RELEASE_SIGNING_PUBLIC_KEY',
  'RELEASE_SIGNING_PUBLIC_KEY_FILE',
  'DELIV_SESSION_MANIFEST_PUBLIC_KEY',
  'DELIV_SESSION_LEASE_PUBLIC_KEY',
]);

export interface RuntimeIdentityKey {
  kid: string;
  alg: 'EdDSA';
  purpose: typeof RUNTIME_IDENTITY_KEY_PURPOSE;
  /** SPKI PEM（内部使用；JWKS 输出用 base64url DER，不输出 PEM 私钥）。 */
  publicKey: string;
  privateKey?: string;
  /** 生效起点（秒）；缺省无下界。 */
  notBefore: number | null;
  /** 退役时刻（秒）；到达后验签拒绝。 */
  retireAt: number | null;
}

export interface RuntimeIdentityKeyring {
  /** 当前签发密钥；verify-only 部署为 null。 */
  active: RuntimeIdentityKey | null;
  /** 验签信任集（含 active + 过渡期旧公钥），已按时间窗过滤。 */
  verification: RuntimeIdentityKey[];
}

export interface RuntimeIdentityJwksEntry {
  kid: string;
  alg: 'EdDSA';
  publicKey: string;
  notBefore: string | null;
  retireAt: string | null;
  purpose: typeof RUNTIME_IDENTITY_KEY_PURPOSE;
}

const KID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

const keyRequired = (message: string, details?: Record<string, unknown>) =>
  ritError(CODES.RUNTIME_IDENTITY_KEY_REQUIRED, message, details ? { details } : {});

function readKey(value: string | undefined, file: string | undefined, fileEnvName: string): string | null {
  if (file) {
    try {
      return readFileSync(file, 'utf8').trim();
    } catch {
      throw keyRequired(`${fileEnvName} could not be read`);
    }
  }
  const inline = typeof value === 'string' ? value.replace(/\\n/g, '\n').trim() : '';
  return inline || null;
}

/** 公钥统一转 SPKI PEM；接受 PEM 或 base64url/base64 SPKI DER（JWKS 交换格式）。 */
export function normalizeRuntimeIdentityPublicKey(input: string): { pem: string; derBase64Url: string } {
  const raw = String(input ?? '').trim();
  if (!raw) throw keyRequired('runtime identity public key is empty');
  let key: KeyObject;
  try {
    key = createPublicKey(raw.includes('-----BEGIN') ? raw : { key: Buffer.from(raw, 'base64url'), format: 'der', type: 'spki' });
  } catch {
    throw keyRequired('runtime identity public key is not a valid SPKI/Ed25519 public key');
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw keyRequired('runtime identity public key must be Ed25519', { keyType: key.asymmetricKeyType ?? 'unknown' });
  }
  const der = key.export({ type: 'spki', format: 'der' });
  return { pem: key.export({ type: 'spki', format: 'pem' }).toString(), derBase64Url: Buffer.from(der).toString('base64url') };
}

/** 稳定 `kid`：对 SPKI DER 取 sha256 前 16 hex（PEM / base64url 两种写法得到同一 kid）。 */
export function runtimeIdentityKeyId(publicKey: string): string {
  const { derBase64Url } = normalizeRuntimeIdentityPublicKey(publicKey);
  const digest = createHash('sha256').update(Buffer.from(derBase64Url, 'base64url')).digest('hex');
  return `rit_${digest.slice(0, 16)}`;
}

function publicFingerprint(publicKey: string): string {
  const { derBase64Url } = normalizeRuntimeIdentityPublicKey(publicKey);
  return createHash('sha256').update(Buffer.from(derBase64Url, 'base64url')).digest('hex');
}

function parseTimestamp(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value > 1e12 ? value / 1000 : value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) return parseTimestamp(Number(trimmed));
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return null;
}

function validateKid(kid: string): string {
  const trimmed = String(kid ?? '').trim();
  if (!KID_PATTERN.test(trimmed)) throw keyRequired('runtime identity kid must match ^[A-Za-z0-9._-]{1,64}$');
  return trimmed;
}

let developmentKeys: { privateKey: string; publicKey: string } | null = null;

function developmentKeyPair(): { privateKey: string; publicKey: string } {
  if (!developmentKeys) {
    const pair = generateKeyPairSync('ed25519');
    developmentKeys = {
      privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    };
  }
  return developmentKeys;
}

/** 与既有用途的密钥做指纹比对：复用即 fail-closed（防止跨用途重放）。 */
function assertNotReusedAcrossPurposes(publicKeys: string[], env: NodeJS.ProcessEnv): void {
  const known = new Set<string>();
  for (const envName of RUNTIME_IDENTITY_FOREIGN_KEY_ENVS) {
    // `_FILE` 变量表示「公钥文件路径」：读出内容后再算指纹（不能把内容当路径）。
    const value = envName.endsWith('_FILE')
      ? readKey(undefined, env[envName], envName)
      : String(env[envName] ?? '').trim() || null;
    if (!value) continue;
    try {
      known.add(publicFingerprint(value));
    } catch {
      // 其他用途密钥本身非法时不在本模块报错；只做「已配置且可解析」的比对。
    }
  }
  if (known.size === 0) return;
  for (const publicKey of publicKeys) {
    if (known.has(publicFingerprint(publicKey))) {
      throw ritError(
        CODES.RUNTIME_IDENTITY_KEY_REUSED,
        'runtime identity key must not reuse a release/session signing key (purpose isolation)',
      );
    }
  }
}

interface RawVerificationKey {
  kid?: string;
  publicKey?: string;
  algorithm?: string;
  alg?: string;
  purpose?: string;
  notBefore?: string | number | null;
  retireAt?: string | number | null;
}

/**
 * 装载密钥环。`nowSeconds` 用于过渡窗过滤（`retireAt <= now` 的旧公钥不再进入信任集）。
 * 返回值可安全注入签名/验签函数；私钥字段调用方不得写入日志。
 */
export function loadRuntimeIdentityKeyring(options: {
  env?: NodeJS.ProcessEnv;
  nowSeconds?: number;
} = {}): RuntimeIdentityKeyring {
  const env = options.env ?? process.env;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);

  const purposeEnv = String(env.RUNTIME_IDENTITY_KEY_PURPOSE ?? '').trim();
  if (purposeEnv && purposeEnv !== RUNTIME_IDENTITY_KEY_PURPOSE) {
    throw keyRequired('RUNTIME_IDENTITY_KEY_PURPOSE must be runtime-identity when set');
  }

  let privateKey = readKey(env.RUNTIME_IDENTITY_PRIVATE_KEY, env.RUNTIME_IDENTITY_PRIVATE_KEY_FILE, 'RUNTIME_IDENTITY_PRIVATE_KEY_FILE');
  let publicKeyPem = readKey(env.RUNTIME_IDENTITY_PUBLIC_KEY, env.RUNTIME_IDENTITY_PUBLIC_KEY_FILE, 'RUNTIME_IDENTITY_PUBLIC_KEY_FILE');
  if (!privateKey && !publicKeyPem && env.AUTH_DISABLED === 'true') {
    // 仅隔离开发环境：进程内临时密钥对（重启即轮换，不可用于生产验收）。
    const pair = developmentKeyPair();
    privateKey = pair.privateKey;
    publicKeyPem = pair.publicKey;
  }

  let active: RuntimeIdentityKey | null = null;
  const verification: RuntimeIdentityKey[] = [];
  const allPublicKeys: string[] = [];

  if (privateKey) {
    let derivedPublic: string;
    try {
      const keyObject = createPublicKey(privateKey);
      if (keyObject.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
      derivedPublic = keyObject.export({ type: 'spki', format: 'pem' }).toString();
    } catch {
      throw keyRequired('RUNTIME_IDENTITY_PRIVATE_KEY must be an Ed25519 PKCS8 private key');
    }
    if (publicKeyPem && publicFingerprint(publicKeyPem) !== publicFingerprint(derivedPublic)) {
      throw keyRequired('RUNTIME_IDENTITY_PUBLIC_KEY does not match RUNTIME_IDENTITY_PRIVATE_KEY');
    }
    publicKeyPem = derivedPublic;
    const kidEnv = String(env.RUNTIME_IDENTITY_KEY_ID ?? '').trim();
    const kid = validateKid(kidEnv || runtimeIdentityKeyId(publicKeyPem));
    active = {
      kid,
      alg: 'EdDSA',
      purpose: RUNTIME_IDENTITY_KEY_PURPOSE,
      publicKey: normalizeRuntimeIdentityPublicKey(publicKeyPem).pem,
      privateKey: privateKey.includes('-----BEGIN') ? privateKey : String(privateKey),
      notBefore: null,
      retireAt: null,
    };
    verification.push(active);
    allPublicKeys.push(active.publicKey);
  } else if (publicKeyPem) {
    // verify-only 部署（例如 PEP 节点侧只持公钥）：可验签，不可签发。
    const kidEnv = String(env.RUNTIME_IDENTITY_KEY_ID ?? '').trim();
    const key: RuntimeIdentityKey = {
      kid: validateKid(kidEnv || runtimeIdentityKeyId(publicKeyPem)),
      alg: 'EdDSA',
      purpose: RUNTIME_IDENTITY_KEY_PURPOSE,
      publicKey: normalizeRuntimeIdentityPublicKey(publicKeyPem).pem,
      notBefore: null,
      retireAt: null,
    };
    verification.push(key);
    allPublicKeys.push(key.publicKey);
  } else {
    throw keyRequired('RUNTIME_IDENTITY_PRIVATE_KEY (or _FILE) / RUNTIME_IDENTITY_PUBLIC_KEY is required');
  }

  // 轮换期旧公钥：JSON 数组；每项必须声明 purpose='runtime-identity'（缺省视为本用途）。
  const rawVerification = String(env.RUNTIME_IDENTITY_VERIFICATION_KEYS ?? '').trim();
  if (rawVerification) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawVerification);
    } catch {
      throw keyRequired('RUNTIME_IDENTITY_VERIFICATION_KEYS is not valid JSON');
    }
    const items = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown })?.items;
    if (!Array.isArray(items)) throw keyRequired('RUNTIME_IDENTITY_VERIFICATION_KEYS must be an array or { items }');
    for (const [index, item] of items.entries()) {
      const raw = item as RawVerificationKey;
      if (!raw || typeof raw !== 'object') throw keyRequired(`RUNTIME_IDENTITY_VERIFICATION_KEYS[${index}] must be an object`);
      if (raw.purpose && raw.purpose !== RUNTIME_IDENTITY_KEY_PURPOSE) {
        throw keyRequired(`RUNTIME_IDENTITY_VERIFICATION_KEYS[${index}].purpose must be runtime-identity`);
      }
      if (!raw.publicKey) throw keyRequired(`RUNTIME_IDENTITY_VERIFICATION_KEYS[${index}].publicKey is required`);
      const normalized = normalizeRuntimeIdentityPublicKey(String(raw.publicKey));
      const kid = validateKid(raw.kid || runtimeIdentityKeyId(normalized.pem));
      if (verification.some((existing) => existing.kid === kid)) continue;
      verification.push({
        kid,
        alg: 'EdDSA',
        purpose: RUNTIME_IDENTITY_KEY_PURPOSE,
        publicKey: normalized.pem,
        notBefore: parseTimestamp(raw.notBefore),
        retireAt: parseTimestamp(raw.retireAt),
      });
      allPublicKeys.push(normalized.pem);
    }
  }

  assertNotReusedAcrossPurposes(allPublicKeys, env);

  // 过渡窗过滤：retireAt <= now 的旧 kid 不再进入信任集（新签发 token 也不会再被接受）。
  const trusted = verification.filter((key) => {
    if (key.notBefore !== null && key.notBefore > now) return false;
    if (key.retireAt !== null && key.retireAt <= now) return false;
    return true;
  });
  if (active && !trusted.some((key) => key.kid === active!.kid)) {
    // active 自身被 retireAt 排除说明配置矛盾：fail-closed，不让「已退役 kid」继续签发。
    throw keyRequired('active runtime identity key is outside its configured validity window');
  }

  return { active, verification: trusted };
}

/** JWKS 视图（公钥可分发；`retireAt` 之后由装载方过滤，不在列表里出现）。 */
export function runtimeIdentityJwks(keyring: RuntimeIdentityKeyring): { keys: RuntimeIdentityJwksEntry[] } {
  return {
    keys: keyring.verification.map((key) => {
      const normalized = normalizeRuntimeIdentityPublicKey(key.publicKey);
      return {
        kid: key.kid,
        alg: 'EdDSA' as const,
        publicKey: normalized.derBase64Url,
        notBefore: key.notBefore === null ? null : new Date(key.notBefore * 1000).toISOString(),
        retireAt: key.retireAt === null ? null : new Date(key.retireAt * 1000).toISOString(),
        purpose: RUNTIME_IDENTITY_KEY_PURPOSE,
      };
    }),
  };
}

/** 按 `kid` 在信任集里解析公钥；未知/已退役 → `RUNTIME_KEY_UNKNOWN`。 */
export function findRuntimeIdentityVerificationKey(keyring: RuntimeIdentityKeyring, kid: string): RuntimeIdentityKey {
  const normalizedKid = String(kid ?? '').trim();
  const key = keyring.verification.find((candidate) => candidate.kid === normalizedKid);
  if (!key) {
    throw ritError(CODES.RUNTIME_KEY_UNKNOWN, 'runtime identity kid is not in the trusted key set', {
      details: { kid: normalizedKid },
    });
  }
  return key;
}
