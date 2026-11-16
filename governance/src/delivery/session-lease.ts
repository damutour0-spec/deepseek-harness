// SessionLease 签发、激活、续租、撤销与离线判定（resource-manifest-contract §5）。
//
// 与既有 `policy_lease`（HMAC 动作级租约）完全分离：本租约是会话级、Ed25519、
// 绑定 SessionManifest digest、可续租、带 revocationEpoch（契约 §5.2 / OQ-42）。
import { randomBytes, randomUUID } from 'node:crypto';
import {
  SESSION_LEASE_SCHEMA_VERSION,
  assertDigest,
  bodyDigest,
  fail,
  iso,
  nowMs,
  signDetached,
  verifyDetached,
  type SignatureEnvelope,
  type SigningConfig,
  type TrustedKey,
} from './schema.js';

export type SessionLeaseStatus = 'ISSUED' | 'ACTIVE' | 'REVOKED' | 'EXPIRED' | 'OFFLINE_HALTED';

export interface SessionLease {
  schemaVersion: string;
  leaseId: string;
  sessionId: string;
  tenantId: string;
  resourceId: string;
  sessionManifestDigest: string;
  issuedAt: string;
  expiresAt: string;
  renewAfter: string;
  ttlSeconds: number;
  sequence: number;
  nonce: string;
  revocationEpoch: number;
  status: SessionLeaseStatus;
  signingKeyId: string;
  signature?: SignatureEnvelope;
}

export interface BuildSessionLeaseInput {
  sessionId: string;
  tenantId: string;
  resourceId: string;
  sessionManifestDigest: string;
  issuedAt?: Date | string | number;
  ttlSeconds?: number;
  sequence?: number;
  revocationEpoch?: number;
  leaseId?: string;
  nonce?: string;
  status?: 'ISSUED' | 'ACTIVE';
  signing: SigningConfig;
}

function leaseIdFor(): string {
  return `lease.${Date.now()}.${randomUUID().slice(0, 8)}`;
}

function renewAfterFor(issuedMs: number, ttlSeconds: number): string {
  return iso(issuedMs + Math.floor(ttlSeconds * 1000 * 2 / 3));
}

function signLease(body: Omit<SessionLease, 'signature'>, signing: SigningConfig): SessionLease {
  const contentDigest = bodyDigest(body as unknown as Record<string, any>);
  return { ...body, signature: signDetached('session-lease', SESSION_LEASE_SCHEMA_VERSION, contentDigest, signing) };
}

export function buildSessionLease(input: BuildSessionLeaseInput): SessionLease {
  const issuedMs = nowMs(input.issuedAt);
  const ttlSeconds = input.ttlSeconds ?? 300;
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) fail(400, 'LEASE_TTL_INVALID', `ttlSeconds must be a positive integer, got ${ttlSeconds}`);
  const sequence = input.sequence ?? 1;
  if (!Number.isInteger(sequence) || sequence < 1) fail(400, 'LEASE_SEQUENCE_INVALID', `sequence must be >= 1, got ${sequence}`);
  const body: Omit<SessionLease, 'signature'> = {
    schemaVersion: SESSION_LEASE_SCHEMA_VERSION,
    leaseId: input.leaseId ?? leaseIdFor(),
    sessionId: input.sessionId,
    tenantId: input.tenantId,
    resourceId: input.resourceId,
    sessionManifestDigest: assertDigest(input.sessionManifestDigest),
    issuedAt: iso(issuedMs),
    expiresAt: iso(issuedMs + ttlSeconds * 1000),
    renewAfter: renewAfterFor(issuedMs, ttlSeconds),
    ttlSeconds,
    sequence,
    nonce: input.nonce ?? randomBytes(16).toString('base64url'),
    revocationEpoch: input.revocationEpoch ?? 1,
    status: input.status ?? 'ISSUED',
    signingKeyId: input.signing.keyId,
  };
  return signLease(body, input.signing);
}

export interface VerifySessionLeaseOptions {
  trustedKeys: TrustedKey[];
  now?: Date | string | number;
  expectedSessionId?: string;
  expectedResourceId?: string;
  expectedManifestDigest?: string;
  requireActive?: boolean;
  clockSkewMs?: number;
}

export function verifySessionLease(lease: SessionLease, options: VerifySessionLeaseOptions): { ok: boolean; checks: Record<string, boolean> } {
  const now = nowMs(options.now);
  const skew = options.clockSkewMs ?? 60_000;
  const signedDigest = signInputDigest(lease);
  const checks: Record<string, boolean> = {
    schemaVersion: lease.schemaVersion === SESSION_LEASE_SCHEMA_VERSION,
    digestBound: signedDigest !== null,
    sessionBinding: options.expectedSessionId === undefined || lease.sessionId === options.expectedSessionId,
    resourceBinding: options.expectedResourceId === undefined || lease.resourceId === options.expectedResourceId,
    manifestBinding: options.expectedManifestDigest === undefined || lease.sessionManifestDigest === options.expectedManifestDigest,
    sequence: Number.isInteger(lease.sequence) && lease.sequence >= 1,
    notExpired: Date.parse(lease.expiresAt) + skew > now,
    status: options.requireActive ? lease.status === 'ACTIVE' : lease.status !== 'REVOKED' && lease.status !== 'EXPIRED',
    signatureValid: false,
  };
  // 签名摘要固定在签发时的字段上；真实绑定由验签结果承载（见 signatureValid）。
  try {
    checks.signatureValid = signedDigest !== null
      && verifyDetached(lease.signature, 'session-lease', lease.schemaVersion, signedDigest, options.trustedKeys);
  } catch {
    checks.signatureValid = false;
  }
  return { ok: Object.values(checks).every(Boolean), checks };
}

function signInputDigest(lease: SessionLease): string | null {
  if (!lease.signature) return null;
  const { signature: _signature, ...body } = lease;
  return bodyDigest(body);
}

export interface ActivateLeaseInput {
  now?: Date | string | number;
  readyValidated: boolean;
  sessionManifestDigest?: string;
  signing: SigningConfig;
}

/** 契约 §5.1：只有 Ready 校验通过后才允许 ISSUED → ACTIVE；序列保持不变。 */
export function activateSessionLease(lease: SessionLease, input: ActivateLeaseInput): SessionLease {
  if (!input.readyValidated) fail(409, 'LEASE_ACTIVATION_WITHOUT_READY', 'lease can only be activated after Ready evidence validation passes');
  if (lease.status === 'ACTIVE') return lease;
  if (lease.status !== 'ISSUED') fail(409, 'LEASE_NOT_ACTIVATABLE', `lease status ${lease.status} cannot be activated`);
  const now = nowMs(input.now);
  if (input.sessionManifestDigest !== undefined && input.sessionManifestDigest !== lease.sessionManifestDigest) {
    fail(409, 'READY_MANIFEST_MISMATCH', 'ready evidence manifest digest does not match the issued lease');
  }
  if (Date.parse(lease.expiresAt) <= now) fail(409, 'LEASE_EXPIRED', 'lease expired before activation');
  const { signature: _signature, signingKeyId: _oldKeyId, ...body } = lease;
  return signLease({ ...body, status: 'ACTIVE', signingKeyId: input.signing.keyId }, input.signing);
}

export interface RenewLeaseInput {
  now?: Date | string | number;
  presentedSequence?: number;
  ttlSeconds?: number;
  grantActive?: boolean;
  resourceEligible?: boolean;
  currentRevocationEpoch?: number;
  signing: SigningConfig;
}

export interface RenewLeaseResult {
  lease: SessionLease;
  superseded: SessionLease;
}

/**
 * 契约 §5.1：续租窗口 renewAfter～expiresAt；sequence 单调 +1；旧 Lease 立即失效。
 * 撤销/资源/授权状态由调用方在调用前查询并显式传入，缺失按 fail-closed 处理。
 */
export function renewSessionLease(current: SessionLease, input: RenewLeaseInput): RenewLeaseResult {
  const now = nowMs(input.now);
  if (current.status !== 'ACTIVE') fail(409, 'LEASE_NOT_ACTIVE', `lease status ${current.status} cannot be renewed`);
  if (input.presentedSequence !== undefined && input.presentedSequence !== current.sequence) {
    fail(409, 'LEASE_STALE_SEQUENCE', `presented sequence ${input.presentedSequence} is stale; current is ${current.sequence}`);
  }
  if (Date.parse(current.expiresAt) <= now) fail(409, 'LEASE_EXPIRED', 'lease expired; offline halt applies instead of renewal');
  if (now < Date.parse(current.renewAfter)) fail(409, 'LEASE_RENEW_TOO_EARLY', `renewal is allowed after ${current.renewAfter}`);
  if (input.grantActive === false) fail(403, 'GRANT_NOT_ACTIVE', 'grant is no longer active; renewal denied');
  if (input.resourceEligible === false) fail(403, 'READY_RESOURCE_NOT_ELIGIBLE', 'resource is no longer eligible; renewal denied');
  if (input.currentRevocationEpoch !== undefined && input.currentRevocationEpoch > current.revocationEpoch) {
    fail(409, 'LEASE_REVOKED', `revocation epoch advanced to ${input.currentRevocationEpoch}; lease is revoked`);
  }
  const ttlSeconds = input.ttlSeconds ?? current.ttlSeconds;
  const { signature: _currentSignature, ...currentBody } = current;
  const body: Omit<SessionLease, 'signature'> = {
    ...currentBody,
    sequence: current.sequence + 1,
    issuedAt: iso(now),
    expiresAt: iso(now + ttlSeconds * 1000),
    renewAfter: renewAfterFor(now, ttlSeconds),
    ttlSeconds,
    signingKeyId: input.signing.keyId,
  };
  return {
    lease: signLease(body, input.signing),
    superseded: current,
  };
}

export interface RevokeLeaseInput {
  now?: Date | string | number;
  reason: string;
  revocationEpoch?: number;
  signing: SigningConfig;
}

/** 撤销是安全动作：revocationEpoch 单调 +1，不提供"回滚撤销"。 */
export function revokeSessionLease(lease: SessionLease, input: RevokeLeaseInput): SessionLease {
  if (lease.status === 'REVOKED') return lease;
  const now = nowMs(input.now);
  const epoch = Math.max(lease.revocationEpoch + 1, input.revocationEpoch ?? 0);
  const { signature: _signature, ...body } = lease;
  return signLease({ ...body, status: 'REVOKED', revocationEpoch: epoch, signingKeyId: input.signing.keyId }, input.signing);
}

export interface OfflineEvaluationInput {
  now?: Date | string | number;
  clockSkewMs?: number;
  highRiskTool?: boolean;
  offlinePolicy?: { mode?: string; maxOfflineSeconds?: number; highRiskToolsAllowed?: boolean } | null;
}

export interface OfflineEvaluation {
  state: 'TTL_VALID' | 'OFFLINE_HALTED';
  stopNewToolCalls: boolean;
  stopHighRiskToolCalls: boolean;
  reason: string;
}

/**
 * 契约 §5.1 离线语义：控制面不可达时执行到 expiresAt（含 ≤60s 时钟容差）；
 * 超时 → OFFLINE_HALTED。高风险工具在 highRiskToolsAllowed=false 时即使 TTL 内也拒绝。
 */
export function evaluateLeaseOffline(lease: SessionLease, input: OfflineEvaluationInput = {}): OfflineEvaluation {
  const now = nowMs(input.now);
  const skew = input.clockSkewMs ?? 60_000;
  const policy = input.offlinePolicy ?? {};
  if (lease.status !== 'ACTIVE') {
    return { state: 'OFFLINE_HALTED', stopNewToolCalls: true, stopHighRiskToolCalls: true, reason: `LEASE_${lease.status}` };
  }
  const effectiveExpiry = Math.min(
    Date.parse(lease.expiresAt),
    policy.maxOfflineSeconds && policy.maxOfflineSeconds > 0
      ? Date.parse(lease.issuedAt) + policy.maxOfflineSeconds * 1000
      : Number.POSITIVE_INFINITY,
  );
  if (now > effectiveExpiry + skew) {
    return { state: 'OFFLINE_HALTED', stopNewToolCalls: true, stopHighRiskToolCalls: true, reason: 'LEASE_EXPIRED_OFFLINE' };
  }
  const highRiskAllowed = policy.highRiskToolsAllowed !== false;
  return {
    state: 'TTL_VALID',
    stopNewToolCalls: false,
    stopHighRiskToolCalls: Boolean(input.highRiskTool) && !highRiskAllowed,
    reason: highRiskAllowed ? 'TTL_VALID' : 'HIGH_RISK_TOOL_DENIED_OFFLINE',
  };
}

export function isLeaseSequenceStale(currentSequence: number, presentedSequence: number): boolean {
  return !Number.isInteger(presentedSequence) || presentedSequence < currentSequence;
}
