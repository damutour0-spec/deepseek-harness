/**
 * PR-B Phase 1（B-03 / I-02 / E1-IM-05）：IM 深链 `lt` 签名、uidMac 与常量时间验证。
 *
 * 格式：`${IM_INTERNAL_BASE_URL}/approve/${approvalId}?lt=${b64url(payload)}.${b64url(hmacSig)}`
 * payload: { v: 1, kid, aid, tid, uidMac, exp, jti }
 * - uidMac = base64url(HMAC-SHA256(uidBindingKey(kid), userId))（替代无密钥 hash）
 * - hmacSig 与 uidMac 均强制使用 crypto.timingSafeEqual 常量时间比较
 * - jti 为 128-bit CSPRNG，用于审计追踪与单链撤销（im_link_revocation）
 * - lt 绝不作为认证凭据：打开深链仍必须持有有效内网 SSO mfg_token 且用户 active
 */
import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ImKeyRingEntry } from './config.js';

export interface ImDeepLinkPayload {
  v: 1;
  kid: string;
  aid: string;
  tid: string;
  uidMac: string;
  exp: number;
  jti: string;
}

export interface SignImDeepLinkInput {
  approvalId: string;
  tenantId: string;
  userId: string;
  internalBaseUrl: string;
  ttlSeconds: number;
  linkSigningKeys: readonly ImKeyRingEntry[];
  uidBindingKeys: readonly ImKeyRingEntry[];
  nowMs?: number;
}

export interface SignedImDeepLink {
  url: string;
  lt: string;
  jti: string;
  kid: string;
  expiresAt: string;
}

export interface VerifyImDeepLinkResult {
  valid: boolean;
  reason: string | null;
  payload: ImDeepLinkPayload | null;
}

const UID_BINDING_HKDF_INFO = 'eaagp.im-uid-binding/v1';

function keyBytes(hex: string): Buffer {
  return Buffer.from(hex, 'hex');
}

export function deriveUidBindingKeyFromSigningKey(signingSecretHex: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', keyBytes(signingSecretHex), Buffer.alloc(0), Buffer.from(UID_BINDING_HKDF_INFO, 'utf8'), 32),
  );
}

export function computeUidMac(userId: string, uidKey: Buffer): string {
  return createHmac('sha256', uidKey).update(userId, 'utf8').digest('base64url');
}

function constantTimeEqualStrings(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function findActiveKey(keys: readonly ImKeyRingEntry[], label: string): ImKeyRingEntry {
  const active = keys.find((k) => k.status === 'active');
  if (!active) throw new Error(`${label} has no active key`);
  return active;
}

function findVerifiableKey(keys: readonly ImKeyRingEntry[], kid: string): ImKeyRingEntry | null {
  const found = keys.find((k) => k.kid === kid);
  if (!found || found.status === 'revoked') return null;
  return found;
}

export function signImDeepLink(input: SignImDeepLinkInput): SignedImDeepLink {
  const signingKey = findActiveKey(input.linkSigningKeys, 'IM_LINK_SIGNING_KEYS');
  const uidKeyEntry = input.uidBindingKeys.find((k) => k.kid === signingKey.kid && k.status !== 'revoked')
    ?? findActiveKey(input.uidBindingKeys, 'IM_UID_BINDING_KEYS');

  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const exp = nowSec + Math.max(60, Math.min(input.ttlSeconds, 3600));
  const jti = randomBytes(16).toString('base64url');
  const uidMac = computeUidMac(input.userId, keyBytes(uidKeyEntry.secretHex));

  const payload: ImDeepLinkPayload = {
    v: 1,
    kid: signingKey.kid,
    aid: input.approvalId,
    tid: input.tenantId,
    uidMac,
    exp,
    jti,
  };

  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', keyBytes(signingKey.secretHex)).update(body, 'utf8').digest('base64url');
  const lt = `${body}.${sig}`;
  const base = input.internalBaseUrl.trim().replace(/\/+$/, '');
  const url = `${base}/approve/${encodeURIComponent(input.approvalId)}?lt=${encodeURIComponent(lt)}`;

  return {
    url,
    lt,
    jti,
    kid: signingKey.kid,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export async function verifyImDeepLink(
  lt: string,
  options: {
    expectedApprovalId: string;
    expectedTenantId: string;
    expectedUserId: string;
    linkSigningKeys: readonly ImKeyRingEntry[];
    uidBindingKeys: readonly ImKeyRingEntry[];
    isJtiRevoked?: (jti: string) => Promise<boolean>;
    nowMs?: number;
  },
): Promise<VerifyImDeepLinkResult> {
  if (typeof lt !== 'string' || !lt.trim()) {
    return { valid: false, reason: 'IM_LINK_MISSING', payload: null };
  }
  const parts = lt.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'IM_LINK_MALFORMED', payload: null };
  }
  const [body, suppliedSig] = parts;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return { valid: false, reason: 'IM_LINK_MALFORMED', payload: null };
  }

  if (
    parsed.v !== 1
    || typeof parsed.kid !== 'string' || !parsed.kid
    || typeof parsed.aid !== 'string' || !parsed.aid
    || typeof parsed.tid !== 'string' || !parsed.tid
    || typeof parsed.uidMac !== 'string' || !parsed.uidMac
    || typeof parsed.jti !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(parsed.jti)
    || typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp)
  ) {
    return { valid: false, reason: 'IM_LINK_PAYLOAD_INVALID', payload: null };
  }

  const payload = parsed as unknown as ImDeepLinkPayload;
  const signingKey = findVerifiableKey(options.linkSigningKeys, payload.kid);
  if (!signingKey) {
    return { valid: false, reason: 'IM_LINK_KEY_REVOKED_OR_UNKNOWN', payload };
  }

  const expectedSig = createHmac('sha256', keyBytes(signingKey.secretHex)).update(body, 'utf8').digest('base64url');
  if (!constantTimeEqualStrings(suppliedSig, expectedSig)) {
    return { valid: false, reason: 'IM_LINK_SIGNATURE_INVALID', payload };
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (payload.exp <= nowSec) {
    return { valid: false, reason: 'IM_LINK_EXPIRED', payload };
  }

  if (payload.aid !== options.expectedApprovalId) {
    return { valid: false, reason: 'IM_LINK_APPROVAL_MISMATCH', payload };
  }
  if (payload.tid !== options.expectedTenantId) {
    return { valid: false, reason: 'IM_LINK_TENANT_MISMATCH', payload };
  }

  const uidCandidates = options.uidBindingKeys.filter((k) => k.status !== 'revoked');
  const matchingUidKey = uidCandidates.find((k) => k.kid === payload.kid);
  const keysToTry = matchingUidKey ? [matchingUidKey] : uidCandidates;
  let uidMatched = false;
  for (const keyEntry of keysToTry) {
    const expectedUidMac = computeUidMac(options.expectedUserId, keyBytes(keyEntry.secretHex));
    if (constantTimeEqualStrings(payload.uidMac, expectedUidMac)) {
      uidMatched = true;
      break;
    }
  }
  if (!uidMatched) {
    return { valid: false, reason: 'IM_LINK_USER_MISMATCH', payload };
  }

  if (options.isJtiRevoked) {
    const revoked = await options.isJtiRevoked(payload.jti);
    if (revoked) {
      return { valid: false, reason: 'IM_LINK_REVOKED', payload };
    }
  }

  return { valid: true, reason: null, payload };
}
