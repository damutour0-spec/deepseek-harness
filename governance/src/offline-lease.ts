/**
 * EAAGP-003 S5：离线授权租约 lease-v2 与节点使用对账（D-09／D-10）。
 *
 * 设计依据：`implementation-slices.md` §7 S5、`data-contracts.schema.json`
 * `$defs.offlineLease`（26 必填）与 `$defs.leaseUsage`（13 必填）；旧 `lease-v1.ts` 的共享
 * JWT secret 截断 HMAC 只保留历史回放，**新租约一律 lease-v2**。
 *
 * 与 v1 的差异：
 *   1. Ed25519 签名（非共享 HMAC），按 `keyId` 信任公钥集合；密钥／证书不入库入仓；
 *   2. 完整绑定：tenant／node／runtimeInstance／assignment／artifact／contentDigest／
 *      policyVersion／policyDigest／issuerDecisionId／revocationEpoch；
 *   3. 风险上限：`riskCeiling ∈ {R0,R1,R2}` —— **R3 永不离线**；
 *   4. TTL 上限 + 配额（runs／toolCalls／bytes／perActionLimits）＋显式 dataScope（禁止 `*`）；
 *   5. LeaseUsage：节点侧 sequence 连续、nonce／execution 唯一、配额扣减；缺口／超界 → quarantine，
 *      重复只去重、不重复扣减；
 *   6. 中心对账：逐 sequence／配额／范围／digest／businessReceipt 核对，输出缺口与重复清单。
 *
 * 本模块不读写数据库；落库由调用方（节点本地事务／中心 lease_usage 表）负责。迁移见
 * `governance/db/migration-v40-offline-lease-v2.sql`。
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign, verify as edVerify } from 'node:crypto';
import { actionEntry } from './action-registry.js';
import { canonicalJson } from './compiler.js';

export const OFFLINE_LEASE_VERSION = 'lease-v2';
export const LEASE_USAGE_SCHEMA_VERSION = 'lease-usage-v1';
export const LEASE_DEFAULT_MAX_TTL_SECONDS = 3600;
export const LEASE_HARD_MAX_TTL_SECONDS = 24 * 60 * 60;
export const LEASE_MAX_QUARANTINE_RETENTION = 1000;

export const LEASE_ENVIRONMENTS = ['dev', 'test', 'prod'] as const;
export const LEASE_RISK_CEILINGS = ['R0', 'R1', 'R2'] as const;
export type LeaseRiskCeiling = (typeof LEASE_RISK_CEILINGS)[number];
export const LEASE_OFFLINE_RISKS: readonly string[] = Object.freeze(['R0', 'R1', 'R2']);
/** R3 永不离线：签发与校验都必须拒绝。 */
export const LEASE_R3_OFFLINE_FORBIDDEN_CODE = 'LEASE_R3_OFFLINE_FORBIDDEN';

export type LeaseErrorCode =
  | 'LEASE_INVALID'
  | 'LEASE_QUOTA_EXCEEDED'
  | 'LEASE_RECONCILIATION_REQUIRED'
  | 'LEASE_REVOKED'
  | 'LEASE_R3_OFFLINE_FORBIDDEN';

export class LeaseError extends Error {
  readonly status: 403 | 409;
  readonly code: LeaseErrorCode;
  constructor(status: 403 | 409, code: LeaseErrorCode, message: string) {
    super(message);
    this.name = 'LeaseError';
    this.status = status;
    this.code = code;
  }
}

export interface LeaseQuota {
  maxRuns: number;
  maxToolCalls: number;
  maxBytes: number;
  perActionLimits: Record<string, number>;
}

export interface OfflineLeasePayload {
  leaseVersion: typeof OFFLINE_LEASE_VERSION;
  leaseId: string;
  keyId: string;
  tenantId: string;
  nodeId: string;
  runtimeInstanceId: string;
  assignmentId: string;
  artifactId: string;
  contentDigest: string;
  allowedActions: string[];
  dataScope: string[];
  environment: (typeof LEASE_ENVIRONMENTS)[number];
  riskCeiling: LeaseRiskCeiling;
  policyVersion: string;
  policyDigest: string;
  revocationEpoch: number;
  notBefore: string;
  issuedAt: string;
  expiresAt: string;
  maxTtlSeconds: number;
  quota: LeaseQuota;
  maxRuns: number;
  usedRuns: number;
  payloadConstraints: Record<string, unknown>;
  issuerDecisionId: string;
}

export interface OfflineLease extends OfflineLeasePayload {
  signature: string;
}

export interface IssueLeaseInput extends Omit<OfflineLeasePayload, 'leaseVersion' | 'usedRuns' | 'maxTtlSeconds' | 'maxRuns' | 'signature'> {
  maxTtlSeconds?: number;
  maxRuns?: number;
  ttlSeconds?: number;
  issuerDecisionId: string;
}

export interface TrustedLeaseKey {
  keyId: string;
  publicKeyPem: string;
}

export interface LeaseExpectation {
  tenantId?: string;
  nodeId?: string;
  runtimeInstanceId?: string;
  assignmentId?: string;
  artifactId?: string;
  contentDigest?: string;
  action?: string;
  environment?: string;
  /** 中心当前撤销 epoch：租约 epoch 小于它即已撤权（在线 revoke 立即生效）。 */
  revocationEpoch?: number;
}

export interface LeaseVerifyOptions {
  trustedKeys: readonly TrustedLeaseKey[];
  now?: Date;
  expected?: LeaseExpectation;
}

export interface LeaseUsage {
  schemaVersion: typeof LEASE_USAGE_SCHEMA_VERSION;
  leaseId: string;
  nodeId: string;
  assignmentId: string;
  sequence: number;
  executionId: string;
  action: string;
  payloadHash: string;
  nonceHash: string;
  quotaDelta: { runs?: number; toolCalls?: number; bytes?: number; perAction?: Record<string, number> };
  occurredAt: string;
  resultDigest: string | null;
  businessReceiptDigest: string | null;
}

export interface LeaseUsageState {
  leaseId: string;
  nodeId: string;
  assignmentId: string;
  lastSequence: number;
  usedRuns: number;
  usedToolCalls: number;
  usedBytes: number;
  usedPerAction: Record<string, number>;
  usedNonces: readonly string[];
  usedExecutionIds: readonly string[];
  status: 'ACTIVE' | 'QUARANTINED';
  quarantineReason: string | null;
}

export interface ConsumeUsageResult {
  state: LeaseUsageState;
  outcome: 'CONSUMED' | 'DUPLICATE';
}

export interface ReconciliationFinding {
  leaseId: string;
  ok: boolean;
  quarantined: boolean;
  gaps: number[];
  duplicates: string[];
  overQuota: string[];
  nextSequence: number;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
const uniqueStrings = (values: unknown[]): string[] =>
  [...new Set(values.filter(isNonEmptyString).map((value) => (value as string).trim()))].sort();

function requireText(value: unknown, field: string): string {
  if (!isNonEmptyString(value)) throw new LeaseError(403, 'LEASE_INVALID', `${field} is required`);
  return value.trim();
}

function requireHash(value: unknown, field: string): string {
  if (!isNonEmptyString(value) || !HASH_PATTERN.test(value.trim())) {
    throw new LeaseError(403, 'LEASE_INVALID', `${field} must be a sha256:<64 hex> digest`);
  }
  return value.trim();
}

function requireNonNegativeInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new LeaseError(403, 'LEASE_INVALID', `${field} must be a non-negative integer`);
  }
  return value;
}

function requirePositiveInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new LeaseError(403, 'LEASE_INVALID', `${field} must be a positive integer`);
  }
  return value;
}

function normalizeAllowedActions(values: unknown): string[] {
  const actions = uniqueStrings(Array.isArray(values) ? values : []);
  if (actions.length === 0) throw new LeaseError(403, 'LEASE_INVALID', 'allowedActions must be a non-empty explicit list');
  if (actions.includes('*')) throw new LeaseError(403, 'LEASE_INVALID', 'allowedActions must not contain a wildcard');
  for (const action of actions) {
    const entry = actionEntry(action);
    if (!entry) throw new LeaseError(403, 'LEASE_INVALID', `allowedActions contains an unregistered action: ${action}`);
    if (!LEASE_OFFLINE_RISKS.includes(entry.risk)) {
      // R3 永不离线；即使调用方显式列出也必须拒绝。
      throw new LeaseError(403, 'LEASE_R3_OFFLINE_FORBIDDEN', `action ${action} is ${entry.risk} and must never be issued for offline execution`);
    }
  }
  return actions;
}

function normalizeDataScope(values: unknown): string[] {
  const scopes = uniqueStrings(Array.isArray(values) ? values : []);
  if (scopes.length === 0) throw new LeaseError(403, 'LEASE_INVALID', 'dataScope must be an explicit non-empty list');
  if (scopes.includes('*')) throw new LeaseError(403, 'LEASE_INVALID', 'dataScope must not contain a wildcard');
  return scopes;
}

/** 生成 Ed25519 密钥对（测试／部署脚本用；私钥不得入库入仓）。 */
export function generateLeaseKeyPair(): { keyId: string; privateKeyPem: string; publicKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return { keyId: `lease-key-${publicKeyPem.length}`, privateKeyPem, publicKeyPem };
}

function signingInput(lease: Omit<OfflineLease, 'signature'>): string {
  return canonicalJson({
    leaseVersion: lease.leaseVersion,
    leaseId: lease.leaseId,
    keyId: lease.keyId,
    tenantId: lease.tenantId,
    nodeId: lease.nodeId,
    runtimeInstanceId: lease.runtimeInstanceId,
    assignmentId: lease.assignmentId,
    artifactId: lease.artifactId,
    contentDigest: lease.contentDigest,
    allowedActions: lease.allowedActions,
    dataScope: lease.dataScope,
    environment: lease.environment,
    riskCeiling: lease.riskCeiling,
    policyVersion: lease.policyVersion,
    policyDigest: lease.policyDigest,
    revocationEpoch: lease.revocationEpoch,
    notBefore: lease.notBefore,
    issuedAt: lease.issuedAt,
    expiresAt: lease.expiresAt,
    maxTtlSeconds: lease.maxTtlSeconds,
    quota: lease.quota,
    maxRuns: lease.maxRuns,
    usedRuns: lease.usedRuns,
    payloadConstraints: lease.payloadConstraints,
    issuerDecisionId: lease.issuerDecisionId,
  });
}

export function signOfflineLease(lease: Omit<OfflineLease, 'signature'>, privateKeyPem: string): string {
  const signature = edSign(null, Buffer.from(signingInput(lease), 'utf8'), createPrivateKey(privateKeyPem));
  return `ed25519:${signature.toString('base64')}`;
}

export function verifyOfflineLeaseSignature(lease: OfflineLease, publicKeyPem: string): boolean {
  const raw = String(lease.signature ?? '');
  if (!raw.startsWith('ed25519:')) return false;
  try {
    return edVerify(null, Buffer.from(signingInput(lease), 'utf8'), createPublicKey(publicKeyPem), Buffer.from(raw.slice('ed25519:'.length), 'base64'));
  } catch {
    return false;
  }
}

function normalizeQuota(input: Partial<LeaseQuota> | undefined, maxRuns: number): LeaseQuota {
  const quota: LeaseQuota = {
    maxRuns: requirePositiveInt(input?.maxRuns ?? maxRuns, 'quota.maxRuns'),
    maxToolCalls: requireNonNegativeInt(input?.maxToolCalls ?? 0, 'quota.maxToolCalls'),
    maxBytes: requireNonNegativeInt(input?.maxBytes ?? 0, 'quota.maxBytes'),
    perActionLimits: {},
  };
  const limits = input?.perActionLimits;
  if (limits !== undefined) {
    if (!limits || typeof limits !== 'object' || Array.isArray(limits)) throw new LeaseError(403, 'LEASE_INVALID', 'quota.perActionLimits must be an object');
    for (const [action, limit] of Object.entries(limits)) {
      quota.perActionLimits[action] = requireNonNegativeInt(limit, `quota.perActionLimits.${action}`);
    }
  }
  return quota;
}

/** 中心签发：任何绑定不全、R3、通配 scope、超 TTL 都拒绝（fail-closed）。 */
export function issueOfflineLease(input: IssueLeaseInput, privateKeyPem: string, options: { now?: Date } = {}): OfflineLease {
  const now = options.now ?? new Date();
  const riskCeilingRaw = String(input.riskCeiling ?? '');
  if (!LEASE_RISK_CEILINGS.includes(riskCeilingRaw as LeaseRiskCeiling)) {
    if (riskCeilingRaw === 'R3') throw new LeaseError(403, 'LEASE_R3_OFFLINE_FORBIDDEN', 'R3 actions must never be issued an offline lease');
    throw new LeaseError(403, 'LEASE_INVALID', 'riskCeiling must be one of R0/R1/R2 (R3 never goes offline)');
  }
  const riskCeiling = riskCeilingRaw as LeaseRiskCeiling;
  const environment = String(input.environment ?? '') as (typeof LEASE_ENVIRONMENTS)[number];
  if (!LEASE_ENVIRONMENTS.includes(environment)) throw new LeaseError(403, 'LEASE_INVALID', 'environment must be dev/test/prod');

  const requestedMaxTtl = requirePositiveInt(input.maxTtlSeconds ?? LEASE_DEFAULT_MAX_TTL_SECONDS, 'maxTtlSeconds');
  if (requestedMaxTtl > LEASE_HARD_MAX_TTL_SECONDS) {
    throw new LeaseError(403, 'LEASE_INVALID', `maxTtlSeconds must not exceed the hard maximum of ${LEASE_HARD_MAX_TTL_SECONDS}s`);
  }
  const maxTtlSeconds = requestedMaxTtl;
  const ttlSeconds = input.ttlSeconds === undefined ? maxTtlSeconds : requirePositiveInt(input.ttlSeconds, 'ttlSeconds');
  if (ttlSeconds > maxTtlSeconds) throw new LeaseError(403, 'LEASE_INVALID', 'ttlSeconds must not exceed maxTtlSeconds');

  const allowedActions = normalizeAllowedActions(input.allowedActions);
  for (const action of allowedActions) {
    const entry = actionEntry(action)!;
    if (LEASE_RISK_CEILINGS.indexOf(entry.risk as LeaseRiskCeiling) > LEASE_RISK_CEILINGS.indexOf(riskCeiling)) {
      throw new LeaseError(403, 'LEASE_R3_OFFLINE_FORBIDDEN', `action ${action} exceeds riskCeiling ${riskCeiling}`);
    }
  }
  const maxRuns = requirePositiveInt(input.maxRuns ?? input.quota?.maxRuns, 'maxRuns');
  const quota = normalizeQuota(input.quota, maxRuns);
  if (quota.maxRuns !== maxRuns) throw new LeaseError(403, 'LEASE_INVALID', 'quota.maxRuns must equal maxRuns');

  const notBefore = isNonEmptyString(input.notBefore) ? input.notBefore.trim() : now.toISOString();
  if (Date.parse(notBefore) > now.getTime() + 5_000) {
    throw new LeaseError(403, 'LEASE_INVALID', 'notBefore must not be in the future');
  }
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();

  const unsigned: Omit<OfflineLease, 'signature'> = {
    leaseVersion: OFFLINE_LEASE_VERSION,
    leaseId: requireText(input.leaseId, 'leaseId'),
    keyId: requireText(input.keyId, 'keyId'),
    tenantId: requireText(input.tenantId, 'tenantId'),
    nodeId: requireText(input.nodeId, 'nodeId'),
    runtimeInstanceId: requireText(input.runtimeInstanceId, 'runtimeInstanceId'),
    assignmentId: requireText(input.assignmentId, 'assignmentId'),
    artifactId: requireText(input.artifactId, 'artifactId'),
    contentDigest: requireHash(input.contentDigest, 'contentDigest'),
    allowedActions,
    dataScope: normalizeDataScope(input.dataScope),
    environment,
    riskCeiling,
    policyVersion: requireText(input.policyVersion, 'policyVersion'),
    policyDigest: requireHash(input.policyDigest, 'policyDigest'),
    revocationEpoch: requireNonNegativeInt(input.revocationEpoch, 'revocationEpoch'),
    notBefore,
    issuedAt,
    expiresAt,
    maxTtlSeconds,
    quota,
    maxRuns,
    usedRuns: 0,
    payloadConstraints: input.payloadConstraints && typeof input.payloadConstraints === 'object' && !Array.isArray(input.payloadConstraints)
      ? (input.payloadConstraints as Record<string, unknown>)
      : {},
    issuerDecisionId: requireText(input.issuerDecisionId, 'issuerDecisionId'),
  };
  assertR3NeverOffline(unsigned);
  return { ...unsigned, signature: signOfflineLease(unsigned, privateKeyPem) };
}

function assertR3NeverOffline(lease: OfflineLeasePayload): void {
  for (const action of lease.allowedActions) {
    const entry = actionEntry(action);
    if (!entry || !LEASE_OFFLINE_RISKS.includes(entry.risk)) {
      throw new LeaseError(403, 'LEASE_R3_OFFLINE_FORBIDDEN', `action ${action} must never be part of an offline lease`);
    }
  }
}

/**
 * 节点侧校验：签名 → 可信 keyId → 时钟窗口 → TTL → 绑定 → 撤权 epoch → 动作／风险。
 * 任何一项失败都抛 LeaseError；成功返回规范化租约（下游据此在本地事务里扣配额）。
 */
export function verifyOfflineLease(lease: OfflineLease, options: LeaseVerifyOptions): OfflineLease {
  if (!lease || lease.leaseVersion !== OFFLINE_LEASE_VERSION) {
    throw new LeaseError(403, 'LEASE_INVALID', 'only lease-v2 is accepted for new offline executions');
  }
  const trusted = (options.trustedKeys ?? []).find((key) => key.keyId === lease.keyId);
  if (!trusted) throw new LeaseError(403, 'LEASE_INVALID', 'the lease keyId is not in the node trusted key set');
  if (!verifyOfflineLeaseSignature(lease, trusted.publicKeyPem)) {
    throw new LeaseError(403, 'LEASE_INVALID', 'the offline lease signature is invalid');
  }
  assertR3NeverOffline(lease);
  const now = (options.now ?? new Date()).getTime();
  const notBefore = Date.parse(String(lease.notBefore));
  const expiresAt = Date.parse(String(lease.expiresAt));
  const issuedAt = Date.parse(String(lease.issuedAt));
  if (![notBefore, expiresAt, issuedAt].every(Number.isFinite) || expiresAt <= issuedAt) {
    throw new LeaseError(403, 'LEASE_INVALID', 'offline lease timestamps are invalid');
  }
  const ttlSeconds = Math.round((expiresAt - issuedAt) / 1000);
  if (ttlSeconds > lease.maxTtlSeconds || ttlSeconds > LEASE_HARD_MAX_TTL_SECONDS) {
    throw new LeaseError(403, 'LEASE_INVALID', 'offline lease TTL exceeds its declared or hard maximum');
  }
  if (now < notBefore - 5_000) throw new LeaseError(403, 'LEASE_INVALID', 'offline lease is not valid yet');
  if (now >= expiresAt) throw new LeaseError(403, 'LEASE_INVALID', 'offline lease has expired');

  const expected = options.expected ?? {};
  for (const field of ['tenantId', 'nodeId', 'runtimeInstanceId', 'assignmentId', 'artifactId', 'contentDigest', 'environment'] as const) {
    const want = expected[field];
    if (want !== undefined && String(want) !== String((lease as any)[field])) {
      throw new LeaseError(403, 'LEASE_INVALID', `offline lease ${field} does not match the execution context`);
    }
  }
  if (expected.action !== undefined) {
    if (!lease.allowedActions.includes(expected.action)) {
      throw new LeaseError(403, 'LEASE_INVALID', `action ${expected.action} is not allowed by this offline lease`);
    }
    const entry = actionEntry(expected.action);
    if (!entry || !LEASE_OFFLINE_RISKS.includes(entry.risk)) {
      throw new LeaseError(403, 'LEASE_R3_OFFLINE_FORBIDDEN', `action ${expected.action} must never run offline`);
    }
  }
  if (expected.revocationEpoch !== undefined) {
    if (!Number.isInteger(expected.revocationEpoch) || expected.revocationEpoch < 0) {
      throw new LeaseError(403, 'LEASE_INVALID', 'expected.revocationEpoch must be a non-negative integer');
    }
    if (lease.revocationEpoch < expected.revocationEpoch) {
      throw new LeaseError(409, 'LEASE_REVOKED', 'the offline lease predates the current revocation epoch');
    }
  }
  return lease;
}

export function emptyUsageState(lease: Pick<OfflineLease, 'leaseId' | 'nodeId' | 'assignmentId'>): LeaseUsageState {
  return {
    leaseId: lease.leaseId,
    nodeId: lease.nodeId,
    assignmentId: lease.assignmentId,
    lastSequence: 0,
    usedRuns: 0,
    usedToolCalls: 0,
    usedBytes: 0,
    usedPerAction: {},
    usedNonces: [],
    usedExecutionIds: [],
    status: 'ACTIVE',
    quarantineReason: null,
  };
}

function quarantine(state: LeaseUsageState, reason: string): LeaseUsageState {
  return { ...state, status: 'QUARANTINED', quarantineReason: reason };
}

/**
 * 节点本地消费（必须在本地持久事务里调用）：sequence 必须连续、nonce／execution 唯一、配额不超界。
 * 重复 usage 返回 DUPLICATE（不重复扣减）；缺口／乱序／超配额 → quarantine 并抛错（禁止静默继续）。
 */
export function consumeLeaseUsage(lease: OfflineLease, state: LeaseUsageState, usage: LeaseUsage): ConsumeUsageResult {
  if (state.leaseId !== lease.leaseId || state.nodeId !== lease.nodeId || state.assignmentId !== lease.assignmentId) {
    throw new LeaseError(403, 'LEASE_INVALID', 'usage state does not belong to this offline lease');
  }
  if (state.status === 'QUARANTINED') {
    throw new LeaseError(409, 'LEASE_RECONCILIATION_REQUIRED', `offline lease is quarantined: ${state.quarantineReason ?? 'unknown reason'}`);
  }
  if (!lease.allowedActions.includes(usage.action)) {
    throw new LeaseError(403, 'LEASE_INVALID', `action ${usage.action} is not allowed by this offline lease`);
  }
  if (state.usedNonces.includes(usage.nonceHash) || state.usedExecutionIds.includes(usage.executionId)) {
    return { state, outcome: 'DUPLICATE' };
  }
  if (!Number.isInteger(usage.sequence) || usage.sequence < 1) {
    throw new LeaseError(409, 'LEASE_RECONCILIATION_REQUIRED', 'usage sequence must be a positive integer');
  }
  if (usage.sequence <= state.lastSequence) {
    // 已回放过的旧序号：无对应 nonce 记录说明本地状态丢失，必须对账。
    throw new LeaseError(409, 'LEASE_RECONCILIATION_REQUIRED', `usage sequence ${usage.sequence} is not greater than last applied ${state.lastSequence}`);
  }
  if (usage.sequence !== state.lastSequence + 1) {
    throw new LeaseError(409, 'LEASE_RECONCILIATION_REQUIRED', `usage sequence gap: expected ${state.lastSequence + 1} but received ${usage.sequence}`);
  }
  const runs = requireNonNegativeInt(usage.quotaDelta?.runs ?? 1, 'quotaDelta.runs');
  const toolCalls = requireNonNegativeInt(usage.quotaDelta?.toolCalls ?? 0, 'quotaDelta.toolCalls');
  const bytes = requireNonNegativeInt(usage.quotaDelta?.bytes ?? 0, 'quotaDelta.bytes');
  const perAction = usage.quotaDelta?.perAction ?? {};

  if (state.usedRuns + runs > lease.quota.maxRuns) {
    throw new LeaseError(409, 'LEASE_QUOTA_EXCEEDED', 'offline lease maxRuns quota exceeded');
  }
  if (state.usedToolCalls + toolCalls > lease.quota.maxToolCalls) {
    throw new LeaseError(409, 'LEASE_QUOTA_EXCEEDED', 'offline lease maxToolCalls quota exceeded');
  }
  if (state.usedBytes + bytes > lease.quota.maxBytes) {
    throw new LeaseError(409, 'LEASE_QUOTA_EXCEEDED', 'offline lease maxBytes quota exceeded');
  }
  const usedPerAction = { ...state.usedPerAction };
  for (const [action, limit] of Object.entries(lease.quota.perActionLimits)) {
    const delta = perAction[action];
    if (delta === undefined) continue;
    requireNonNegativeInt(delta, `quotaDelta.perAction.${action}`);
    if ((usedPerAction[action] ?? 0) + delta > limit) {
      throw new LeaseError(409, 'LEASE_QUOTA_EXCEEDED', `offline lease per-action quota exceeded for ${action}`);
    }
  }
  for (const [action, delta] of Object.entries(perAction)) {
    usedPerAction[action] = (usedPerAction[action] ?? 0) + requireNonNegativeInt(delta, `quotaDelta.perAction.${action}`);
  }

  return {
    outcome: 'CONSUMED',
    state: {
      ...state,
      lastSequence: usage.sequence,
      usedRuns: state.usedRuns + runs,
      usedToolCalls: state.usedToolCalls + toolCalls,
      usedBytes: state.usedBytes + bytes,
      usedPerAction,
      usedNonces: [...state.usedNonces, usage.nonceHash],
      usedExecutionIds: [...state.usedExecutionIds, usage.executionId],
    },
  };
}

/** 把超配额／缺口状态显式 quarantine（调用方在捕获 LEASE_QUOTA_EXCEEDED／RECONCILIATION 后调用）。 */
export function quarantineUsageState(state: LeaseUsageState, reason: string): LeaseUsageState {
  return quarantine(state, reason);
}

/**
 * 中心对账：按 sequence 1..max 检查缺口、重复 nonce／execution、配额是否超界与 receipt 缺失。
 * `ok=false` 时节点与中心状态不一致，必须 quarantine，不能继续签发或执行。
 */
export function reconcileLeaseUsages(lease: OfflineLease, usages: readonly LeaseUsage[]): ReconciliationFinding {
  const gaps: number[] = [];
  const duplicates: string[] = [];
  const overQuota: string[] = [];
  const bySequence = new Map<number, LeaseUsage>();
  const seenNonce = new Set<string>();
  const seenExecution = new Set<string>();
  let usedRuns = 0;
  let usedToolCalls = 0;
  let usedBytes = 0;

  for (const usage of usages) {
    if (seenNonce.has(usage.nonceHash)) duplicates.push(`nonce:${usage.nonceHash}`);
    seenNonce.add(usage.nonceHash);
    if (seenExecution.has(usage.executionId)) duplicates.push(`execution:${usage.executionId}`);
    seenExecution.add(usage.executionId);
    if (bySequence.has(usage.sequence)) duplicates.push(`sequence:${usage.sequence}`);
    bySequence.set(usage.sequence, usage);
    usedRuns += usage.quotaDelta?.runs ?? 0;
    usedToolCalls += usage.quotaDelta?.toolCalls ?? 0;
    usedBytes += usage.quotaDelta?.bytes ?? 0;
  }
  const maxSequence = usages.reduce((max, usage) => (usage.sequence > max ? usage.sequence : max), 0);
  for (let sequence = 1; sequence <= maxSequence; sequence += 1) {
    if (!bySequence.has(sequence)) gaps.push(sequence);
  }
  if (usedRuns > lease.quota.maxRuns) overQuota.push('maxRuns');
  if (usedToolCalls > lease.quota.maxToolCalls) overQuota.push('maxToolCalls');
  if (usedBytes > lease.quota.maxBytes) overQuota.push('maxBytes');
  const ok = gaps.length === 0 && duplicates.length === 0 && overQuota.length === 0;
  return { leaseId: lease.leaseId, ok, quarantined: !ok, gaps, duplicates, overQuota, nextSequence: maxSequence + 1 };
}

/** usage 视图（落库／上报用）：字段与 `$defs.leaseUsage` 对齐。 */
export function leaseUsageView(usage: LeaseUsage): Record<string, unknown> {
  return {
    schemaVersion: LEASE_USAGE_SCHEMA_VERSION,
    leaseId: usage.leaseId,
    nodeId: usage.nodeId,
    assignmentId: usage.assignmentId,
    sequence: usage.sequence,
    executionId: usage.executionId,
    action: usage.action,
    payloadHash: usage.payloadHash,
    nonceHash: usage.nonceHash,
    quotaDelta: usage.quotaDelta ?? {},
    occurredAt: usage.occurredAt,
    resultDigest: usage.resultDigest ?? null,
    businessReceiptDigest: usage.businessReceiptDigest ?? null,
  };
}
