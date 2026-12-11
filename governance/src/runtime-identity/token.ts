/**
 * P1-7 RIT 签发与验签（compact JWS，`alg=EdDSA`，`typ=EAAGP-RIT/v1`）。
 *
 * 签名输入：`ASCII(RUNTIME_IDENTITY_SIGNING_PREFIX + BASE64URL(header) + "." + BASE64URL(payload))`
 * —— 带用途域前缀，与 manifest 签名防跨用途重放同理（契约 §2）。
 *
 * 与 `auth-tokens.ts` 的 human JWT 物理区分：本格式恒为三段、header 含 `typ=EAAGP-RIT/v1`、
 * 用 Ed25519 非对称密钥；human token 是两段 HMAC。`looksLikeRuntimeIdentityToken()` 只做形状判定，
 * **任何判定成功都必须再过 `verifyRuntimeIdentityToken()`**，不得据形状放行。
 */
import { sign, verify } from 'node:crypto';
import {
  RUNTIME_IDENTITY_ALG,
  RUNTIME_IDENTITY_SIGNING_PREFIX,
  RUNTIME_IDENTITY_TYP,
} from './claims.js';
import { RUNTIME_IDENTITY_ERROR_CODES as CODES, ritError } from './errors.js';
import {
  findRuntimeIdentityVerificationKey,
  type RuntimeIdentityKeyring,
} from './keys.js';

export interface RuntimeIdentityTokenHeader {
  alg: typeof RUNTIME_IDENTITY_ALG;
  typ: typeof RUNTIME_IDENTITY_TYP;
  kid: string;
}

export interface SignRuntimeIdentityTokenOptions {
  keyring: RuntimeIdentityKeyring;
  /** 覆盖签发密钥（轮换演练/测试）；缺省使用 keyring.active。 */
  key?: RuntimeIdentityKeyring['active'];
}

export interface SignRuntimeIdentityTokenResult {
  token: string;
  kid: string;
  /** 签名输入（诊断用；**不含私钥**，可安全参与摘要）。 */
  signingInput: string;
}

export interface DecodedRuntimeIdentityToken {
  header: RuntimeIdentityTokenHeader;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: string;
}

const base64urlJson = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const invalid = (message: string, details?: Record<string, unknown>) =>
  ritError(CODES.RUNTIME_IDENTITY_INVALID, message, details ? { details } : {});

export function runtimeIdentitySigningInput(headerSegment: string, payloadSegment: string): string {
  return `${RUNTIME_IDENTITY_SIGNING_PREFIX}${headerSegment}.${payloadSegment}`;
}

/** 签发 RIT。缺签发密钥 → `RUNTIME_IDENTITY_KEY_REQUIRED`（503，不降级为 HMAC/admin JWT）。 */
export function signRuntimeIdentityToken(
  payload: Record<string, unknown>,
  options: SignRuntimeIdentityTokenOptions,
): SignRuntimeIdentityTokenResult {
  const key = options.key ?? options.keyring.active;
  if (!key || !key.privateKey) {
    throw ritError(CODES.RUNTIME_IDENTITY_KEY_REQUIRED, 'no runtime identity signing key is configured; refusing to issue a token');
  }
  const header: RuntimeIdentityTokenHeader = { alg: RUNTIME_IDENTITY_ALG, typ: RUNTIME_IDENTITY_TYP, kid: key.kid };
  const headerSegment = base64urlJson(header);
  const payloadSegment = base64urlJson(payload);
  const signingInput = runtimeIdentitySigningInput(headerSegment, payloadSegment);
  const signature = sign(null, Buffer.from(signingInput, 'utf8'), key.privateKey).toString('base64url');
  return { token: `${headerSegment}.${payloadSegment}.${signature}`, kid: key.kid, signingInput };
}

/**
 * 形状判定（**不验签**）：三段 + header 可解析 + `typ=EAAGP-RIT/v1`。
 * 用于在 PEP/过渡逻辑里区分「RIT」与「human JWT」，绝不据此放行。
 */
export function looksLikeRuntimeIdentityToken(token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return false;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as Record<string, unknown>;
    return header?.typ === RUNTIME_IDENTITY_TYP;
  } catch {
    return false;
  }
}

/** 解析三段与 header（不验签）；结构非法 → `RUNTIME_IDENTITY_INVALID`。 */
export function decodeRuntimeIdentityToken(token: unknown): DecodedRuntimeIdentityToken {
  if (typeof token !== 'string' || !token.trim()) throw invalid('runtime identity token is required');
  const parts = token.trim().split('.');
  if (parts.length !== 3) throw invalid('runtime identity token must be a compact JWS with three segments');
  const [headerSegment, payloadSegment, signature] = parts;
  if (!headerSegment || !payloadSegment || !signature) throw invalid('runtime identity token segments must be non-empty');

  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(Buffer.from(headerSegment, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8'));
  } catch {
    throw invalid('runtime identity token header/payload is not valid base64url JSON');
  }
  if (!isRecord(header)) throw invalid('runtime identity header must be a JSON object');
  if (!isRecord(payload)) throw invalid('runtime identity payload must be a JSON object');
  if (header.alg !== RUNTIME_IDENTITY_ALG) throw invalid('runtime identity alg must be EdDSA', { alg: String(header.alg ?? '') });
  if (header.typ !== RUNTIME_IDENTITY_TYP) throw invalid('runtime identity typ must be EAAGP-RIT/v1', { typ: String(header.typ ?? '') });
  if (typeof header.kid !== 'string' || !header.kid.trim()) throw invalid('runtime identity header kid is required');

  return {
    header: { alg: RUNTIME_IDENTITY_ALG, typ: RUNTIME_IDENTITY_TYP, kid: header.kid.trim() },
    payload,
    signingInput: runtimeIdentitySigningInput(headerSegment, payloadSegment),
    signature,
  };
}

export interface VerifyRuntimeIdentityTokenResult {
  header: RuntimeIdentityTokenHeader;
  payload: Record<string, unknown>;
  kid: string;
}

/**
 * 验签（**只验签名与 header**；claims 语义由 `validateRuntimeIdentityClaims` 校验）。
 * 未知/已退役 kid → `RUNTIME_KEY_UNKNOWN`；签名不匹配 → `RUNTIME_IDENTITY_INVALID`。
 */
export function verifyRuntimeIdentityToken(
  token: unknown,
  options: { keyring: RuntimeIdentityKeyring },
): VerifyRuntimeIdentityTokenResult {
  const decoded = decodeRuntimeIdentityToken(token);
  const key = findRuntimeIdentityVerificationKey(options.keyring, decoded.header.kid);
  let valid = false;
  try {
    valid = verify(
      null,
      Buffer.from(decoded.signingInput, 'utf8'),
      key.publicKey,
      Buffer.from(decoded.signature, 'base64url'),
    );
  } catch {
    valid = false;
  }
  if (!valid) {
    throw invalid('runtime identity signature verification failed', { kid: decoded.header.kid });
  }
  return { header: decoded.header, payload: decoded.payload, kid: decoded.header.kid };
}
