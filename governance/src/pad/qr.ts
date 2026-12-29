/**
 * PR-B Phase 1（OQ-05 / B-06）：A 类实物条码保守正则校验 + B 类 Ed25519 Signed Pad QR 签发/验签/防重放。
 *
 * 硬不变量：
 *   - 独立域前缀：EAAGP/eaagp.pad-qr/v1\n
 *   - 整码字节上限 <= 1024 bytes（PAD_QR_TOO_LARGE）
 *   - 强制 oneTime === true（禁 false/缺省 -> 400 PAD_QR_INVALID）
 *   - jti 长度 22..64（/^[A-Za-z0-9_-]{22,64}$/）
 *   - exp - iat <= 900s，时钟容忍 <= 30s
 *   - kid 轮换与毫秒级撤销（revoked 立即 401/400）
 *   - 保留清理：sweepExpiredPadQrConsumption 仅删 expires_at + 24h < now()
 */
import { createPrivateKey, createPublicKey, randomBytes, sign as edSign, verify as edVerify } from 'node:crypto';
import type { Pool } from 'pg';
import {
  PAD_QR_CLOCK_SKEW_SECONDS,
  PAD_QR_DEFAULT_TTL_SECONDS,
  PAD_QR_MAX_BYTES,
  PAD_QR_MAX_TTL_SECONDS,
} from './config.js';
import type {
  PadQrSigningKeyConfig,
  PadQrTrustedPublicKey,
  PadQueryKind,
  PadSignedQrPayload,
} from './types.js';

export const PAD_QR_DOMAIN_PREFIX = 'EAAGP/eaagp.pad-qr/v1\n';
export const PAD_QR_SCHEME_PREFIX = 'eaagp://pad/v1?p=';

/** OQ-05 保守正则：实物条码与工位标识 */
export const WORK_ORDER_NO_RE = /^[A-Za-z0-9._-]{3,48}$/;
export const PRODUCT_OR_BATCH_RE = /^[A-Za-z0-9._-]{2,64}$/;
export const STATION_ID_RE = /^[A-Za-z0-9._:-]{2,64}$/;
export const PAD_QR_JTI_RE = /^[A-Za-z0-9_-]{22,64}$/;

const ALLOWED_QUERY_KINDS = new Set<PadQueryKind>([
  'kitting_check',
  'rework_history',
  'work_order_kitting_rework',
]);

export function validateSafeWorkOrderNo(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (!WORK_ORDER_NO_RE.test(v) || v.includes('..')) return null;
  return v;
}

export function validateSafeProductOrBatch(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (!PRODUCT_OR_BATCH_RE.test(v) || v.includes('..')) return null;
  return v;
}

export function validateSafeStationId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (!STATION_ID_RE.test(v) || v.includes('..')) return null;
  return v;
}

export function signPadQrToken(input: {
  tenantId: string;
  stationId: string;
  queryKind: PadQueryKind;
  workOrderNo?: string;
  productNo?: string;
  batch?: string;
  ttlSeconds?: number;
  signingKey: PadQrSigningKeyConfig;
  nowMs?: number;
}): { qrToken: string; payload: PadSignedQrPayload } {
  if (!ALLOWED_QUERY_KINDS.has(input.queryKind)) {
    throw new Error('PAD_QR_INVALID_QUERY_KIND');
  }
  const stationId = validateSafeStationId(input.stationId);
  if (!stationId) throw new Error('PAD_QR_INVALID_STATION_ID');

  const workOrderNo = input.workOrderNo !== undefined ? validateSafeWorkOrderNo(input.workOrderNo) : undefined;
  if (input.workOrderNo !== undefined && !workOrderNo) throw new Error('PAD_QR_INVALID_WORK_ORDER');
  const productNo = input.productNo !== undefined ? validateSafeProductOrBatch(input.productNo) : undefined;
  if (input.productNo !== undefined && !productNo) throw new Error('PAD_QR_INVALID_PRODUCT_NO');
  const batch = input.batch !== undefined ? validateSafeProductOrBatch(input.batch) : undefined;
  if (input.batch !== undefined && !batch) throw new Error('PAD_QR_INVALID_BATCH');

  const ttl = Math.max(30, Math.min(Math.floor(input.ttlSeconds ?? PAD_QR_DEFAULT_TTL_SECONDS), PAD_QR_MAX_TTL_SECONDS));
  const iat = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const exp = iat + ttl;
  // 24 bytes base64url = 32 chars (within 22..64)
  const jti = randomBytes(24).toString('base64url');

  const payload: PadSignedQrPayload = {
    v: 1,
    kid: input.signingKey.kid,
    jti,
    tenantId: input.tenantId.trim(),
    stationId,
    queryKind: input.queryKind,
    ...(workOrderNo ? { workOrderNo } : {}),
    ...(productNo ? { productNo } : {}),
    ...(batch ? { batch } : {}),
    iat,
    exp,
    oneTime: true,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = Buffer.from(`${PAD_QR_DOMAIN_PREFIX}${encodedPayload}`, 'utf8');
  const privateKey = createPrivateKey(input.signingKey.privateKeyPem);
  const sig = edSign(null, signingInput, privateKey).toString('base64url');
  const qrToken = `${PAD_QR_SCHEME_PREFIX}${encodedPayload}.${sig}`;

  if (Buffer.byteLength(qrToken, 'utf8') > PAD_QR_MAX_BYTES) {
    throw new Error('PAD_QR_TOO_LARGE');
  }
  return { qrToken, payload };
}

export interface VerifyPadQrResult {
  valid: boolean;
  status: number;
  code: string | null;
  message: string | null;
  payload: PadSignedQrPayload | null;
}

export function verifyPadQrToken(
  rawQrToken: string,
  options: {
    trustedKeys: readonly PadQrTrustedPublicKey[];
    expectedTenantId: string;
    expectedStationId: string;
    nowMs?: number;
  },
): VerifyPadQrResult {
  if (typeof rawQrToken !== 'string' || !rawQrToken.trim()) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'signedQrToken is required', payload: null };
  }
  const trimmed = rawQrToken.trim();
  if (Buffer.byteLength(trimmed, 'utf8') > PAD_QR_MAX_BYTES) {
    return { valid: false, status: 400, code: 'PAD_QR_TOO_LARGE', message: 'signed QR exceeds 1024 byte limit', payload: null };
  }
  if (!trimmed.startsWith(PAD_QR_SCHEME_PREFIX)) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'invalid pad QR scheme prefix', payload: null };
  }
  const tokenPart = trimmed.slice(PAD_QR_SCHEME_PREFIX.length);
  const parts = tokenPart.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'malformed signed QR payload', payload: null };
  }
  const [encodedPayload, encodedSig] = parts;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'corrupted QR JSON payload', payload: null };
  }

  // B-06 硬不变量：强制 oneTime === true，禁止关闭或缺失
  if (parsed.oneTime !== true) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'oneTime must be strictly true', payload: null };
  }
  if (
    parsed.v !== 1
    || typeof parsed.kid !== 'string' || !parsed.kid.trim()
    || typeof parsed.jti !== 'string' || !PAD_QR_JTI_RE.test(parsed.jti)
    || typeof parsed.tenantId !== 'string' || !parsed.tenantId.trim()
    || typeof parsed.stationId !== 'string' || !validateSafeStationId(parsed.stationId)
    || typeof parsed.queryKind !== 'string' || !ALLOWED_QUERY_KINDS.has(parsed.queryKind as PadQueryKind)
    || typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat)
    || typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp)
  ) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'QR payload schema validation failed', payload: null };
  }

  if (parsed.exp <= parsed.iat || parsed.exp - parsed.iat > PAD_QR_MAX_TTL_SECONDS) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'QR TTL out of allowed bounds', payload: null };
  }

  if (parsed.workOrderNo !== undefined && !validateSafeWorkOrderNo(parsed.workOrderNo)) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'invalid workOrderNo in QR', payload: null };
  }
  if (parsed.productNo !== undefined && !validateSafeProductOrBatch(parsed.productNo)) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'invalid productNo in QR', payload: null };
  }
  if (parsed.batch !== undefined && !validateSafeProductOrBatch(parsed.batch)) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'invalid batch in QR', payload: null };
  }

  const keyEntry = options.trustedKeys.find((k) => k.kid === parsed.kid);
  if (!keyEntry) {
    return { valid: false, status: 401, code: 'PAD_QR_KEY_UNKNOWN', message: 'QR signing key not trusted', payload: null };
  }
  if (keyEntry.status === 'revoked') {
    return { valid: false, status: 401, code: 'PAD_QR_KEY_REVOKED', message: 'QR signing key has been revoked', payload: null };
  }

  try {
    const publicKey = createPublicKey(keyEntry.publicKeyPem);
    const signingInput = Buffer.from(`${PAD_QR_DOMAIN_PREFIX}${encodedPayload}`, 'utf8');
    const sigBytes = Buffer.from(encodedSig, 'base64url');
    const sigOk = edVerify(null, signingInput, publicKey, sigBytes);
    if (!sigOk) {
      return { valid: false, status: 400, code: 'PAD_QR_SIGNATURE_INVALID', message: 'Ed25519 QR signature mismatch', payload: null };
    }
  } catch {
    return { valid: false, status: 400, code: 'PAD_QR_SIGNATURE_INVALID', message: 'Ed25519 QR verification error', payload: null };
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (parsed.iat > nowSec + PAD_QR_CLOCK_SKEW_SECONDS) {
    return { valid: false, status: 400, code: 'PAD_QR_INVALID', message: 'QR issued in the future', payload: null };
  }
  if (parsed.exp <= nowSec - PAD_QR_CLOCK_SKEW_SECONDS) {
    return { valid: false, status: 409, code: 'PAD_QR_EXPIRED', message: 'signed QR token has expired', payload: null };
  }

  const payload = parsed as unknown as PadSignedQrPayload;
  if (payload.tenantId !== options.expectedTenantId) {
    return { valid: false, status: 403, code: 'PAD_QR_TENANT_MISMATCH', message: 'QR tenant does not match session tenant', payload };
  }
  if (payload.stationId !== options.expectedStationId) {
    return { valid: false, status: 403, code: 'PAD_QR_STATION_MISMATCH', message: 'QR stationId does not match session stationId', payload };
  }

  return { valid: true, status: 200, code: null, message: null, payload };
}

/**
 * 并发原子消费 jti（在调用下游 ERP/QMS 之前提交；下游失败不回退 jti，闭环 B-06 / E1-PAD-07）。
 */
export async function consumePadQrJtiAtomically(
  pool: Pick<Pool, 'query'>,
  input: { jti: string; tenantId: string; stationId: string; consumedBy: string; expSec: number },
): Promise<{ consumed: boolean }> {
  const expiresAt = new Date(input.expSec * 1000).toISOString();
  const res = await pool.query(
    `INSERT INTO pad_qr_consumption (jti, tenant_id, station_id, consumed_by, expires_at)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (jti) DO NOTHING
     RETURNING jti`,
    [input.jti, input.tenantId, input.stationId, input.consumedBy, expiresAt],
  );
  return { consumed: Boolean(res.rows[0]) };
}

/** 清理 sweep：仅删除 expires_at + 24h < now() 的过期行，保留期内不误删（B-06 / E1-PAD-07）。 */
export async function sweepExpiredPadQrConsumption(
  pool: Pick<Pool, 'query'>,
  nowIso?: string,
): Promise<{ deleted: number }> {
  const res = nowIso
    ? await pool.query(
      "DELETE FROM pad_qr_consumption WHERE expires_at + interval '24 hours' < $1::timestamptz RETURNING jti",
      [nowIso],
    )
    : await pool.query(
      "DELETE FROM pad_qr_consumption WHERE expires_at + interval '24 hours' < now() RETURNING jti",
    );
  return { deleted: res.rows.length };
}
