// FLT S1b：DSHResource / attestation 权威存储与资源侧 API + 资源门禁。
//
// 契约来源：
//   - architect/execution-pool-and-dsh-registration.md §4/§6（R-01～R-05）
//   - architect/contract-rework/flt-read-apis-r09-r21.md（R-09～R-21 资源侧）
//   - architect/contract-rework/b4-b7-b8/{capacity-metric-definition,attestation-expiry-semantics}.md
//
// 边界：
//   - 只实现 FLT 资源事实（registration/attestation/capacity）；不实现池（flt_pool/候选）与 MKT 目录。
//   - 门禁 `SHR_*` 以本模块导出的 evaluateDshResourceGate 为唯一判定入口；R-07/R-08 由 MKT S2 接线消费。
//   - 不把节点自报容量当权威；心跳只写 observed_*，声明容量只由注册/复证写入。
//   - 不伪造 Lease/ToolGrant 级联计数：无下游权威时返回 null + cascadeSource。
import { createPublicKey, randomBytes, randomUUID, verify as edVerify, type KeyObject } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { digestContent } from './compiler.js';
import { permissionGrantsAction } from './action-registry.js';
import { keyIdForPublicKey } from './release-signing.js';
import { singleTenant, tenantScope } from './fleet-auth.js';
import { SLOT_OCCUPYING_STATUSES } from './task-run-state.js';

export const FLT_RESOURCE_SCHEMA = 'eaagp.dsh-resource/v1';
export const FLT_ATTESTATION_SCHEMA = 'eaagp.resource-attestation/v1';
export const FLT_CHALLENGE_DOMAIN_SEP = 'EAAGP/RESOURCE-ATTEST/v1';
export const FLT_ATTESTATION_RENEW_AHEAD_SECONDS = 7200;
export const FLT_HEARTBEAT_INTERVAL_SECONDS = 15;
export const FLT_HEALTH_UNREACHABLE_FACTOR = 3;
export const FLT_DEFAULT_SESSION_RESERVE_RATIO = 0.25;
export const FLT_CHALLENGE_TTL_SECONDS = 300;

export type ResourceStatus = 'PENDING' | 'REGISTERED' | 'SUSPENDED' | 'REVOKED';
export type AttestationState = 'MISSING' | 'VALID' | 'EXPIRING' | 'EXPIRED_TIMELINESS' | 'INVALID_SECURITY' | 'UNKNOWN';
export type ResourceHealth = 'ONLINE' | 'UNREACHABLE' | 'DRIFT' | 'ATTEST_EXPIRING' | 'ATTEST_EXPIRED' | 'ATTEST_INVALID' | 'UNKNOWN';
export type GateMode = 'LIST' | 'ACTION';

export interface FltPolicy {
  attestationTtlSeconds: number;
  renewAheadSeconds: number;
  heartbeatIntervalSeconds: number;
  unreachableFactor: number;
  defaultSessionReserveRatio: number;
  challengeTtlSeconds: number;
}

export interface FltFailure {
  status: number;
  code: string;
  message: string;
  details?: unknown;
  retryable?: boolean;
}

export interface FltAuthContext {
  userId?: string;
  roles?: string[];
  permissions?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  nodeId?: string;
  tenantId?: string;
  serviceId?: string;
  serviceTenantId?: string;
  fingerprint?: string;
}

export interface NodePublicKeyInfo {
  pem: string;
  keyId: string;
  rawBase64Url: string;
}

export interface ResourceIdentity {
  resourceId?: string | null;
  nodeId?: string | null;
  runtimeInstanceId?: string | null;
  tenantId?: string | null;
  tenantIds?: string[] | null;
  certificateFingerprint?: string | null;
  serviceId?: string | null;
  userId?: string | null;
}

export interface GateCheck {
  code: string;
  ok: boolean;
  evaluated: boolean;
  detail?: string;
}

export interface ResourceGateDecision {
  decision: 'ALLOW' | 'ALLOW_EMPTY' | 'DENY';
  allowed: boolean;
  mode: GateMode;
  reasonCode: string | null;
  httpStatus: number;
  retryable: boolean;
  resourceId: string | null;
  tenantId: string | null;
  statusAtTime: ResourceStatus | 'UNKNOWN';
  checks: GateCheck[];
  attestation: { state: AttestationState; expiresAt: string | null; expired: boolean; remainingSeconds: number | null } | null;
  asOf: string;
}

export interface DshResourceSnapshot {
  resourceId: string;
  tenantId: string;
  status: string;
  registrationStatus: string;
  attestationDigest: string;
  attestationExpiresAt: string;
  attestationState: AttestationState;
  runtimeVersion: string;
  nodeKeyId: string | null;
  /** 资源归属用户；NULL 表示共享/服务型资源（一期 E-01 fail-closed 拒绝）。 */
  ownerUserId: string | null;
}

export interface ResourceCapacityProjection {
  resourceId: string;
  tenantId: string;
  slots: number | null;
  maxConcurrentRuns: number | null;
  sessionReserved: number | null;
  sessionReservedSource: 'DECLARED' | 'DEFAULT_CONSERVATIVE' | 'UNKNOWN';
  activeRunsGlobal: number;
  queueDepth: number | null;
  freeGlobal: number | null;
  availableSlots: number | null;
  reasonCode: string | null;
  observed: { activeRuns: number | null; queueDepth: number | null; observedAt: string | null } | null;
  asOf: string;
}

type QueryResultLike = { rows: any[]; rowCount?: number | null };
type Queryable = { query: (text: string, values?: unknown[]) => Promise<QueryResultLike> };

const READ_ROLES = ['admin', 'operator', 'sec-responder', 'security-approver', 'auditor', 'viewer'];
const MANAGE_ROLES = ['admin', 'operator'];
const REGISTER_ROLES = ['admin', 'operator'];
const ATTEST_ROLES = ['admin', 'operator'];
const STATUS_VALUES: ResourceStatus[] = ['PENDING', 'REGISTERED', 'SUSPENDED', 'REVOKED'];
const HEALTH_VALUES = new Set(['ONLINE', 'UNREACHABLE', 'DRIFT', 'ATTEST_EXPIRING', 'ATTEST_EXPIRED', 'ATTEST_INVALID', 'UNKNOWN']);

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const authDisabled = () => process.env.AUTH_DISABLED === 'true';

export const fail = (status: number, code: string, message: string, details?: unknown, retryable?: boolean): FltFailure => ({
  status, code, message, ...(details === undefined ? {} : { details }), ...(retryable === undefined ? {} : { retryable }),
});
export const isFltFailure = (value: unknown): value is FltFailure => Boolean(value && typeof value === 'object' && 'code' in value && 'status' in value);

function envNumber(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(value, min), max);
}

/** 阈值全部可配置（attestation-expiry-semantics §7）；默认值为建议值，未实测。 */
export function fltPolicy(env: NodeJS.ProcessEnv = process.env): FltPolicy {
  return {
    attestationTtlSeconds: envNumber(env, 'FLT_ATTESTATION_TTL_SECONDS', 43200, 3600, 7 * 24 * 3600),
    renewAheadSeconds: envNumber(env, 'FLT_ATTESTATION_RENEW_AHEAD_SECONDS', FLT_ATTESTATION_RENEW_AHEAD_SECONDS, 60, 6 * 3600),
    heartbeatIntervalSeconds: envNumber(env, 'FLT_HEARTBEAT_INTERVAL_SECONDS', FLT_HEARTBEAT_INTERVAL_SECONDS, 5, 60),
    unreachableFactor: envNumber(env, 'FLT_HEALTH_UNREACHABLE_FACTOR', FLT_HEALTH_UNREACHABLE_FACTOR, 2, 10),
    defaultSessionReserveRatio: envNumber(env, 'FLT_DEFAULT_SESSION_RESERVE_RATIO', FLT_DEFAULT_SESSION_RESERVE_RATIO, 0.01, 0.5),
    challengeTtlSeconds: envNumber(env, 'FLT_CHALLENGE_TTL_SECONDS', FLT_CHALLENGE_TTL_SECONDS, 30, 300),
  };
}

export function toIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function asRecord(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : null;
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function asIntInRange(value: unknown, min: number, max: number, field: string): number {
  const parsed = asNumber(value);
  if (parsed === null || !Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', `${field} must be an integer in [${min}, ${max}]`);
  }
  return parsed;
}

function normalizeStringArray(value: unknown, field: string, max: number): string[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', `${field} must be an array of strings`);
  const items = [...new Set(value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean))];
  if (items.length > max) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', `${field} supports at most ${max} entries`);
  return items;
}

export function deriveResourceId(tenantId: string, nodeId: string, runtimeInstanceId: string): string {
  const clean = (value: string) => String(value).trim().replace(/[^A-Za-z0-9._-]/g, '-').replace(/^-+|-+$/g, '');
  const id = `dshres.${clean(tenantId)}.${clean(nodeId)}.${clean(runtimeInstanceId)}`;
  return id.slice(0, 200);
}

/** 节点公钥支持 PEM 或 base64url/base64 原始 32 字节 Ed25519 公钥；统一存 PEM 并派生 keyId。 */
export function normalizeNodePublicKey(value: unknown): NodePublicKeyInfo {
  if (typeof value !== 'string' || !value.trim()) throw fail(400, 'SHR_ATTESTATION_INVALID', 'nodePublicKey is required');
  const trimmed = value.trim();
  let key: KeyObject;
  if (trimmed.includes('BEGIN PUBLIC KEY')) {
    try {
      key = createPublicKey(trimmed.replace(/\\n/g, '\n'));
    } catch {
      throw fail(400, 'SHR_ATTESTATION_INVALID', 'nodePublicKey is not a valid PEM public key');
    }
  } else {
    let raw: Buffer;
    try {
      raw = Buffer.from(trimmed, trimmed.includes('+') || trimmed.includes('/') ? 'base64' : 'base64url');
    } catch {
      throw fail(400, 'SHR_ATTESTATION_INVALID', 'nodePublicKey must be base64url or PEM');
    }
    if (raw.length === 44 && raw[0] === 0x30) {
      try {
        key = createPublicKey({ key: raw, format: 'der', type: 'spki' });
        raw = Buffer.from(key.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32);
      } catch {
        throw fail(400, 'SHR_ATTESTATION_INVALID', 'nodePublicKey DER is not a valid Ed25519 SPKI key');
      }
    } else if (raw.length === 32) {
      try {
        key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
      } catch {
        throw fail(400, 'SHR_ATTESTATION_INVALID', 'nodePublicKey is not a valid Ed25519 raw key');
      }
    } else {
      throw fail(400, 'SHR_ATTESTATION_INVALID', 'nodePublicKey must be 32 raw bytes, SPKI DER, or PEM');
    }
    const der = key.export({ format: 'der', type: 'spki' }) as Buffer;
    raw = Buffer.from(der.subarray(-32));
    return {
      pem: key.export({ format: 'pem', type: 'spki' }).toString().trim(),
      keyId: keyIdForPublicKey(key.export({ format: 'pem', type: 'spki' }).toString().trim()),
      rawBase64Url: raw.toString('base64url'),
    };
  }
  const der = key.export({ format: 'der', type: 'spki' }) as Buffer;
  const pem = key.export({ format: 'pem', type: 'spki' }).toString().trim();
  return { pem, keyId: keyIdForPublicKey(pem), rawBase64Url: Buffer.from(der.subarray(-32)).toString('base64url') };
}

export function challengeSignaturePayload(input: {
  domainSep?: string;
  tenantId: string;
  bindingId: string;
  challengeId: string;
}): string {
  const domainSep = input.domainSep ?? FLT_CHALLENGE_DOMAIN_SEP;
  return `${domainSep}\n${input.tenantId}/${input.bindingId}/${input.challengeId}`;
}

function signatureBytes(signature: unknown): Buffer {
  if (typeof signature !== 'string' || !signature.trim()) throw fail(401, 'SHR_CHALLENGE_EXPIRED', 'challenge signature is required');
  const raw = Buffer.from(signature.trim(), signature.includes('+') || signature.includes('/') ? 'base64' : 'base64url');
  if (raw.length !== 64) throw fail(403, 'SHR_ATTESTATION_INVALID', 'challenge signature must be 64 bytes (Ed25519)');
  return raw;
}

function verifyEd25519(publicKeyPem: string, message: string, signature: unknown): boolean {
  try {
    return edVerify(null, Buffer.from(message, 'utf8'), createPublicKey(publicKeyPem), signatureBytes(signature));
  } catch (error) {
    if (isFltFailure(error)) throw error;
    return false;
  }
}

export interface NormalizedCapacity {
  maxConcurrentRuns: number;
  slots: number;
  sessionReserved: number | null;
  queueDepth: number | null;
  declaredAt: string;
}

export function normalizeCapacity(value: unknown, now: Date): NormalizedCapacity | null {
  if (value === null || value === undefined) return null;
  const record = asRecord(value);
  if (!record) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'capacity must be an object');
  const maxConcurrentRaw = record.maxConcurrentRuns ?? record.slots;
  if (maxConcurrentRaw === null || maxConcurrentRaw === undefined) {
    throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'capacity.maxConcurrentRuns (slots) is required when capacity is provided');
  }
  const maxConcurrentRuns = asIntInRange(maxConcurrentRaw, 0, 1024, 'capacity.maxConcurrentRuns');
  const sessionReservedRaw = record.sessionReserved ?? record.reservedForSession ?? null;
  const sessionReserved = sessionReservedRaw === null || sessionReservedRaw === undefined
    ? null
    : asIntInRange(sessionReservedRaw, 0, maxConcurrentRuns, 'capacity.sessionReserved');
  const queueDepthRaw = record.queueDepth ?? null;
  const queueDepth = queueDepthRaw === null || queueDepthRaw === undefined
    ? null
    : asIntInRange(queueDepthRaw, 0, 1_000_000, 'capacity.queueDepth');
  return { maxConcurrentRuns, slots: maxConcurrentRuns, sessionReserved, queueDepth, declaredAt: now.toISOString() };
}

export interface NormalizedRuntime {
  type: string;
  version: string;
  capabilities: string[];
}

export function normalizeRuntime(value: unknown): NormalizedRuntime {
  const record = asRecord(value);
  if (!record) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'runtime must be an object');
  const type = typeof record.type === 'string' ? record.type.trim() : '';
  if (!type) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'runtime.type is required');
  if (type !== 'dsh') throw fail(409, 'SHR_RUNTIME_INCOMPATIBLE', `runtime.type ${type} is not supported by DSHResource`);
  const version = typeof record.version === 'string' ? record.version.trim() : '';
  if (!version) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'runtime.version is required');
  if (version.toLowerCase().includes('latest')) throw fail(409, 'SHR_RUNTIME_INCOMPATIBLE', 'runtime.version must pin an exact version (DD-24)');
  const capabilities = normalizeStringArray(record.capabilities, 'runtime.capabilities', 64);
  return { type, version, capabilities };
}

export interface ComplianceClaim {
  claim: string;
  value: unknown;
  source: string;
  evidenceDigest: string | null;
}

export function normalizeComplianceClaims(value: unknown): ComplianceClaim[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'complianceClaims must be an array');
  if (value.length > 64) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'complianceClaims supports at most 64 entries');
  return value.map((item) => {
    const record = asRecord(item);
    if (!record || typeof record.claim !== 'string' || !record.claim.trim()) {
      throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'each complianceClaim requires claim/value/source');
    }
    return {
      claim: record.claim.trim().slice(0, 200),
      value: record.value ?? null,
      source: typeof record.source === 'string' && record.source.trim() ? record.source.trim().slice(0, 100) : 'unknown',
      evidenceDigest: typeof record.evidenceDigest === 'string' && record.evidenceDigest.trim() ? record.evidenceDigest.trim().slice(0, 200) : null,
    };
  });
}

export function computeAttestationState(row: Record<string, any>, now: Date, policy: FltPolicy): AttestationState {
  const stored = String(row.attestation_state ?? 'MISSING') as AttestationState;
  if (stored === 'INVALID_SECURITY') return 'INVALID_SECURITY';
  if (stored === 'UNKNOWN') return 'UNKNOWN';
  if (!row.attestation_digest) return 'MISSING';
  const expires = row.attestation_expires_at ? new Date(row.attestation_expires_at).getTime() : NaN;
  if (!Number.isFinite(expires)) return 'MISSING';
  if (now.getTime() > expires) return 'EXPIRED_TIMELINESS';
  if (expires - now.getTime() <= policy.renewAheadSeconds * 1000) return 'EXPIRING';
  return 'VALID';
}

export function computeResourceHealth(row: Record<string, any>, state: AttestationState, now: Date, policy: FltPolicy): ResourceHealth {
  if (state === 'INVALID_SECURITY' || state === 'UNKNOWN') return 'ATTEST_INVALID';
  if (state === 'EXPIRED_TIMELINESS') return 'ATTEST_EXPIRED';
  const lastSeen = row.last_seen ? new Date(row.last_seen).getTime() : NaN;
  if (!Number.isFinite(lastSeen)) return state === 'EXPIRING' ? 'ATTEST_EXPIRING' : 'UNKNOWN';
  if (now.getTime() - lastSeen > policy.heartbeatIntervalSeconds * policy.unreachableFactor * 1000) return 'UNREACHABLE';
  if (state === 'EXPIRING') return 'ATTEST_EXPIRING';
  return 'ONLINE';
}

export function computeAttestationDigest(input: {
  resourceId: string;
  nodeId: string;
  runtimeInstanceId: string;
  tenantId: string;
  nodeKeyId: string;
  certificateFingerprint: string | null;
  challenge: string;
  attestedAt: string;
}): string {
  return digestContent({
    schema: FLT_ATTESTATION_SCHEMA,
    resourceId: input.resourceId,
    nodeId: input.nodeId,
    runtimeInstanceId: input.runtimeInstanceId,
    tenantId: input.tenantId,
    nodeKeyId: input.nodeKeyId,
    certificateFingerprint: input.certificateFingerprint,
    challenge: input.challenge,
    attestedAt: input.attestedAt,
  });
}

function normalizeFingerprint(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[^0-9a-fA-F]/g, '').toLowerCase() : '';
}

function fingerprintPrefix(value: unknown): string | null {
  const normalized = normalizeFingerprint(value);
  return normalized ? normalized.slice(0, 16) : null;
}

function authOf(req: FastifyRequest): FltAuthContext {
  return ((req as any).auth ?? {}) as FltAuthContext;
}

function actorOf(req: FastifyRequest): string {
  const auth = authOf(req);
  return auth.userId ?? (auth.serviceId ? `service.${auth.serviceId}` : auth.nodeId ? `node.${auth.nodeId}` : 'anonymous');
}

function hasRole(auth: FltAuthContext, roles: string[]): boolean {
  return (auth.roles ?? []).some((role) => roles.includes(role));
}

function hasPermission(auth: FltAuthContext, permission: string): boolean {
  // D-07：权限点边界归一（调用方可能持一期别名，如 mkt.resource.revoke.request）。
  return permissionGrantsAction(auth.permissions, permission);
}

function requireServiceOrUser(req: FastifyRequest, permission: string, roles: string[]): FltAuthContext {
  if (authDisabled()) return {};
  const auth = authOf(req);
  if (auth.serviceId === 'flt' || auth.serviceId === 'sec') return auth;
  if (auth.userId && (hasPermission(auth, permission) || hasRole(auth, roles))) return auth;
  throw fail(403, 'AUTHZ_DENIED', `${permission} is required`);
}

function requireNodeOrPermission(req: FastifyRequest, permission: string, roles: string[]): FltAuthContext {
  if (authDisabled()) return {};
  const auth = authOf(req);
  if (auth.nodeId) return auth;
  if (auth.userId && (hasPermission(auth, permission) || hasRole(auth, roles))) return auth;
  throw fail(401, 'NODE_IDENTITY_REQUIRED', 'this operation requires a verified node certificate or an explicit permission');
}

function requireUserPermission(req: FastifyRequest, permission: string, roles: string[]): FltAuthContext {
  if (authDisabled()) return {};
  const auth = requireServiceOrUser(req, permission, roles);
  if (auth.userId) return auth;
  throw fail(403, 'AUTHZ_DENIED', `${permission} requires an authenticated user`);
}

function resolveWriteTenant(req: FastifyRequest, requested: unknown): string {
  if (authDisabled()) return typeof requested === 'string' && requested ? requested : 'default';
  return singleTenant(req, requested === '' || requested === null ? undefined : requested);
}

function resolveReadTenantScope(req: FastifyRequest, requested: unknown): string[] | null {
  if (authDisabled()) return typeof requested === 'string' && requested ? [requested] : null;
  try {
    return tenantScope(req, requested === '' || requested === null ? undefined : requested);
  } catch (error: any) {
    throw fail(error.status ?? 403, error.code ?? 'TENANT_ACCESS_DENIED', error.message ?? 'tenant access denied');
  }
}

function readRequestedResourceId(req: FastifyRequest): string | null {
  const params = (req.params ?? {}) as any;
  const query = (req.query ?? {}) as any;
  const header = req.headers['x-dsh-resource-id'];
  const candidate = params.resourceId ?? query.resourceId ?? (Array.isArray(header) ? header[0] : header);
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null;
}

function mediaTypeRequestId(req: FastifyRequest): string | undefined {
  const id = (req as any).id;
  return typeof id === 'string' ? id : undefined;
}

async function writeAuthzLog(db: Queryable, input: {
  actor: string; resource: string; action: string; allowed: boolean; dataScope?: string | null; tenantId?: string | null;
}): Promise<void> {
  try {
    await db.query(
      'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,$5)',
      [input.actor, input.resource, input.action, input.dataScope ?? (input.tenantId ? `tenant:${input.tenantId}` : null), input.allowed],
    );
  } catch (error: any) {
    console.warn(`[flt-dsh-resource] authz_log 写入失败: ${String(error?.message ?? error).slice(0, 200)}`);
  }
}

async function tableExists(db: Queryable, name: string): Promise<boolean> {
  const { rows } = await db.query('SELECT to_regclass($1) AS regclass', [name]);
  return Boolean(rows[0]?.regclass);
}

async function loadResourceRow(db: Queryable, resourceId: string): Promise<Record<string, any> | null> {
  const { rows } = await db.query('SELECT * FROM flt_dsh_resource WHERE resource_id=$1', [resourceId]);
  return rows[0] ?? null;
}

async function loadResourceRowForUpdate(client: PoolClient, resourceId: string): Promise<Record<string, any> | null> {
  const { rows } = await client.query('SELECT * FROM flt_dsh_resource WHERE resource_id=$1 FOR UPDATE', [resourceId]);
  return rows[0] ?? null;
}

async function activeRunsByInstance(db: Queryable, runtimeInstanceIds: string[]): Promise<Map<string, number>> {
  if (!runtimeInstanceIds.length) return new Map();
  const { rows } = await db.query(
    `SELECT runtime_instance_id, count(*)::int AS active
       FROM task_run
      WHERE runtime_instance_id = ANY($1::text[]) AND status = ANY($2::text[])
      GROUP BY runtime_instance_id`,
    [runtimeInstanceIds, [...SLOT_OCCUPYING_STATUSES]],
  );
  return new Map(rows.map((row) => [String(row.runtime_instance_id), Number(row.active) || 0]));
}

async function activeRunsForInstance(db: Queryable, runtimeInstanceId: string | null): Promise<number> {
  if (!runtimeInstanceId) return 0;
  const map = await activeRunsByInstance(db, [runtimeInstanceId]);
  return map.get(runtimeInstanceId) ?? 0;
}

function capacityView(row: Record<string, any>, active: number, policy: FltPolicy): Record<string, any> | null {
  const declared = asRecord(row.capacity);
  if (!declared) return null;
  const maxConcurrentRuns = asNumber(declared.maxConcurrentRuns ?? declared.slots);
  if (maxConcurrentRuns === null) return null;
  const declaredReserved = asNumber(declared.sessionReserved ?? declared.reservedForSession);
  const sessionReserved = declaredReserved === null ? Math.ceil(maxConcurrentRuns * policy.defaultSessionReserveRatio) : declaredReserved;
  return {
    maxConcurrentRuns,
    slots: maxConcurrentRuns,
    globalActiveRuns: active,
    sessionReserved,
    sessionReservedSource: declaredReserved === null ? 'DEFAULT_CONSERVATIVE' : 'DECLARED',
    queueDepth: asNumber(declared.queueDepth),
    freeGlobal: Math.max(0, maxConcurrentRuns - active - sessionReserved),
  };
}

function attestationView(row: Record<string, any>, state: AttestationState): Record<string, any> {
  return {
    digest: row.attestation_digest ?? null,
    state,
    version: Number(row.attestation_version ?? 0),
    attestedAt: toIso(row.attested_at),
    expiresAt: toIso(row.attestation_expires_at),
  };
}

function healthView(row: Record<string, any>, state: AttestationState, now: Date, policy: FltPolicy): Record<string, any> {
  const health = computeResourceHealth(row, state, now, policy);
  const lastSeen = toIso(row.last_seen);
  return {
    state: health,
    lastSeen,
    lastSeenAgeSec: lastSeen ? Math.max(0, Math.floor((now.getTime() - Date.parse(lastSeen)) / 1000)) : null,
    drift: null,
    driftReason: null,
    asOf: now.toISOString(),
  };
}

function listItem(row: Record<string, any>, ctx: { now: Date; policy: FltPolicy; active: number; instanceAcceptNewTasks: boolean | null }): Record<string, any> {
  const state = computeAttestationState(row, ctx.now, ctx.policy);
  const capacity = capacityView(row, ctx.active, ctx.policy);
  const registrationOk = row.registration_status === 'REGISTERED';
  const attestationOk = state === 'VALID' || state === 'EXPIRING';
  const acceptNewTasks = registrationOk && attestationOk
    ? (ctx.instanceAcceptNewTasks === null ? null : ctx.instanceAcceptNewTasks)
    : false;
  return {
    resourceId: row.resource_id,
    tenantId: row.tenant_id,
    nodeId: row.node_id,
    runtimeInstanceId: row.runtime_instance_id,
    displayName: row.display_name,
    fleetTags: row.fleet_tags ?? [],
    runtime: asRecord(row.runtime) ?? {},
    registrationStatus: row.registration_status,
    attestation: attestationView(row, state),
    health: computeResourceHealth(row, state, ctx.now, ctx.policy),
    capacity: capacity ? {
      maxConcurrentRuns: capacity.maxConcurrentRuns,
      slots: capacity.slots,
      globalActiveRuns: capacity.globalActiveRuns,
      queueDepth: capacity.queueDepth,
      reservedForSession: capacity.sessionReserved,
      sessionReserved: capacity.sessionReserved,
      sessionReservedSource: capacity.sessionReservedSource,
      freeGlobal: capacity.freeGlobal,
    } : null,
    acceptNewTasks,
    lastSeen: toIso(row.last_seen),
    legacyInstance: false,
    revision: Number(row.revision ?? 1),
  };
}

function legacyListItem(row: Record<string, any>, ctx: { now: Date; policy: FltPolicy; active: number }): Record<string, any> {
  const state: AttestationState = 'MISSING';
  const health = row.last_heartbeat
    ? computeResourceHealth({ last_seen: row.last_heartbeat }, state, ctx.now, ctx.policy)
    : 'UNKNOWN';
  return {
    resourceId: null,
    tenantId: row.tenant_id,
    nodeId: row.node_id,
    runtimeInstanceId: row.runtime_instance_id,
    displayName: row.runtime_instance_id,
    fleetTags: [],
    runtime: { type: row.runtime_type ?? 'dsh', version: row.runtime_version ?? null, capabilities: [] },
    registrationStatus: null,
    attestation: { digest: null, state, version: 0, attestedAt: null, expiresAt: null },
    health,
    capacity: null,
    acceptNewTasks: false,
    lastSeen: toIso(row.last_heartbeat),
    legacyInstance: true,
    revision: null,
  };
}

// ==================== 挑战与注册 ====================

export interface ChallengeView {
  challengeId: string;
  challenge: string;
  expiresAt: string;
  purpose: string;
  domainSep: string;
  signatureInput: string;
}

async function issueChallenge(db: Queryable, input: {
  tenantId: string;
  resourceId: string | null;
  nodeId: string;
  runtimeInstanceId: string | null;
  purpose: 'REGISTER' | 'ATTEST' | 'ROTATE_KEY';
  nodePublicKey: string;
  now: Date;
  policy: FltPolicy;
}): Promise<ChallengeView> {
  const challengeId = `chl.${randomUUID()}`;
  const challenge = randomBytes(32).toString('base64url');
  const expiresAt = new Date(input.now.getTime() + input.policy.challengeTtlSeconds * 1000);
  await db.query(
    `INSERT INTO flt_resource_challenge
       (challenge_id,tenant_id,resource_id,node_id,runtime_instance_id,purpose,node_public_key,challenge,domain_sep,expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [challengeId, input.tenantId, input.resourceId, input.nodeId, input.runtimeInstanceId, input.purpose,
      input.nodePublicKey, challenge, FLT_CHALLENGE_DOMAIN_SEP, expiresAt],
  );
  const bindingId = input.purpose === 'REGISTER' ? input.nodeId : (input.resourceId ?? input.nodeId);
  return {
    challengeId,
    challenge,
    expiresAt: expiresAt.toISOString(),
    purpose: input.purpose,
    domainSep: FLT_CHALLENGE_DOMAIN_SEP,
    signatureInput: challengeSignaturePayload({ tenantId: input.tenantId, bindingId, challengeId }),
  };
}

async function consumeChallenge(db: Queryable, challengeId: string, now: Date): Promise<Record<string, any>> {
  const { rows } = await db.query('SELECT * FROM flt_resource_challenge WHERE challenge_id=$1', [challengeId]);
  const row = rows[0];
  if (!row) throw fail(401, 'SHR_CHALLENGE_EXPIRED', 'challenge not found; request a new challenge');
  if (row.used_at) throw fail(409, 'SHR_CHALLENGE_USED', 'challenge was already used; request a new challenge');
  if (new Date(row.expires_at).getTime() <= now.getTime()) throw fail(401, 'SHR_CHALLENGE_EXPIRED', 'challenge expired; request a new challenge');
  const consumed = await db.query(
    'UPDATE flt_resource_challenge SET used_at=$2 WHERE challenge_id=$1 AND used_at IS NULL RETURNING challenge_id',
    [challengeId, now],
  );
  if (!consumed.rows[0]) throw fail(409, 'SHR_CHALLENGE_USED', 'challenge was already used; request a new challenge');
  return row;
}

export async function createRegistrationChallenge(pool: Pool, input: {
  tenantId: string;
  nodeId: string;
  runtimeInstanceId: string;
  nodePublicKey: unknown;
}, options: { now?: Date; policy?: FltPolicy } = {}): Promise<ChallengeView> {
  const now = options.now ?? new Date();
  const policy = options.policy ?? fltPolicy();
  if (!input.nodeId) throw fail(400, 'NODE_ID_REQUIRED', 'nodeId is required');
  if (!input.runtimeInstanceId) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'runtimeInstanceId is required');
  const publicKey = normalizeNodePublicKey(input.nodePublicKey);
  const { rows } = await pool.query('SELECT id, tenant_id, enrollment_status FROM node WHERE id=$1', [input.nodeId]);
  const node = rows[0];
  if (!node) throw fail(404, 'NODE_NOT_FOUND', 'node not found');
  if (node.tenant_id !== input.tenantId) throw fail(403, 'SHR_TENANT_MISMATCH', 'node tenant does not match the requested tenant');
  if (node.enrollment_status !== 'enrolled') throw fail(403, 'SHR_ATTESTATION_INVALID', 'node must be enrolled before resource registration');
  const existingInstance = await pool.query('SELECT node_id FROM runtime_instance WHERE id=$1', [input.runtimeInstanceId]);
  if (existingInstance.rows[0] && existingInstance.rows[0].node_id !== input.nodeId) {
    throw fail(409, 'SHR_RESOURCE_CONFLICT', 'runtimeInstanceId belongs to another node');
  }
  return issueChallenge(pool, {
    tenantId: input.tenantId,
    resourceId: null,
    nodeId: input.nodeId,
    runtimeInstanceId: input.runtimeInstanceId,
    purpose: 'REGISTER',
    nodePublicKey: publicKey.pem,
    now,
    policy,
  });
}

export interface RegisterResourceInput {
  tenantId: string;
  nodeId: string;
  runtimeInstanceId: string;
  displayName: string;
  fleetTags: unknown;
  runtime: unknown;
  nodePublicKey: unknown;
  challengeId: string;
  signature: unknown;
  resourceId?: string | null;
  complianceClaims?: unknown;
  capacity?: unknown;
  certificateFingerprint?: string | null;
}

export async function registerDshResource(pool: Pool, input: RegisterResourceInput, options: {
  now?: Date; policy?: FltPolicy; actor?: string;
} = {}): Promise<Record<string, any>> {
  const now = options.now ?? new Date();
  const policy = options.policy ?? fltPolicy();
  const publicKey = normalizeNodePublicKey(input.nodePublicKey);
  if (!input.challengeId) throw fail(401, 'SHR_CHALLENGE_EXPIRED', 'challengeId is required');
  const challenge = await consumeChallenge(pool, input.challengeId, now);
  if (challenge.purpose !== 'REGISTER') throw fail(403, 'SHR_ATTESTATION_INVALID', 'challenge purpose is not REGISTER');
  if (challenge.tenant_id !== input.tenantId || challenge.node_id !== input.nodeId
    || challenge.runtime_instance_id !== input.runtimeInstanceId || challenge.node_public_key !== publicKey.pem) {
    throw fail(403, 'SHR_ATTESTATION_INVALID', 'challenge does not bind this tenant/node/instance/public key');
  }
  const message = challengeSignaturePayload({
    domainSep: challenge.domain_sep,
    tenantId: challenge.tenant_id,
    bindingId: challenge.node_id,
    challengeId: challenge.challenge_id,
  });
  if (!verifyEd25519(publicKey.pem, message, input.signature)) {
    throw fail(403, 'SHR_ATTESTATION_INVALID', 'challenge signature is invalid');
  }
  if (!input.displayName || typeof input.displayName !== 'string') throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'displayName is required');
  const fleetTags = normalizeStringArray(input.fleetTags, 'fleetTags', 32);
  const runtime = normalizeRuntime(input.runtime);
  const complianceClaims = normalizeComplianceClaims(input.complianceClaims);
  const capacity = normalizeCapacity(input.capacity, now);

  const nodeResult = await pool.query(
    'SELECT id, tenant_id, certificate_fingerprint, enrollment_status FROM node WHERE id=$1',
    [input.nodeId],
  );
  const node = nodeResult.rows[0];
  if (!node) throw fail(404, 'NODE_NOT_FOUND', 'node not found');
  if (node.tenant_id !== input.tenantId) throw fail(403, 'SHR_TENANT_MISMATCH', 'node tenant does not match the requested tenant');
  if (node.enrollment_status !== 'enrolled') throw fail(403, 'SHR_ATTESTATION_INVALID', 'node must be enrolled before resource registration');
  const certificateFingerprint = input.certificateFingerprint ?? node.certificate_fingerprint ?? null;
  if (input.certificateFingerprint && node.certificate_fingerprint
    && normalizeFingerprint(input.certificateFingerprint) !== normalizeFingerprint(node.certificate_fingerprint)) {
    throw fail(403, 'SHR_ATTESTATION_INVALID', 'certificate fingerprint does not match the enrolled node');
  }

  const instance = await pool.query('SELECT node_id FROM runtime_instance WHERE id=$1', [input.runtimeInstanceId]);
  if (!instance.rows[0]) throw fail(409, 'SHR_RESOURCE_CONFLICT', 'runtimeInstanceId must be registered before the DSHResource');
  if (instance.rows[0].node_id !== input.nodeId) throw fail(409, 'SHR_RESOURCE_CONFLICT', 'runtimeInstanceId belongs to another node');

  const resourceId = input.resourceId ? String(input.resourceId).trim() : deriveResourceId(input.tenantId, input.nodeId, input.runtimeInstanceId);
  if (!/^[A-Za-z0-9._-]{3,200}$/.test(resourceId)) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'resourceId has an invalid format');

  const identityConflict = await pool.query(
    `SELECT resource_id, tenant_id FROM flt_dsh_resource
      WHERE resource_id=$1 OR (tenant_id=$2 AND node_id=$3 AND runtime_instance_id=$4)`,
    [resourceId, input.tenantId, input.nodeId, input.runtimeInstanceId],
  );
  if (identityConflict.rows[0]) throw fail(409, 'SHR_RESOURCE_CONFLICT', 'resource identity is already registered; use attest to renew');
  const keyConflict = await pool.query('SELECT resource_id FROM flt_dsh_resource WHERE node_key_id=$1', [publicKey.keyId]);
  if (keyConflict.rows[0]) throw fail(409, 'SHR_RESOURCE_CONFLICT', 'node public key is already bound to another resource');

  const attestedAt = now;
  const expiresAt = new Date(attestedAt.getTime() + policy.attestationTtlSeconds * 1000);
  const digest = computeAttestationDigest({
    resourceId,
    nodeId: input.nodeId,
    runtimeInstanceId: input.runtimeInstanceId,
    tenantId: input.tenantId,
    nodeKeyId: publicKey.keyId,
    certificateFingerprint,
    challenge: challenge.challenge,
    attestedAt: attestedAt.toISOString(),
  });

  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO flt_dsh_resource
         (resource_id,tenant_id,node_id,runtime_instance_id,display_name,fleet_tags,runtime,registration_status,
          tenant_binding,node_key_id,node_public_key,certificate_fingerprint,attestation_digest,attested_at,
          attestation_expires_at,attestation_version,attestation_state,compliance_claims,capacity,revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'REGISTERED',$2,$8,$9,$10,$11,$12,$13,1,'VALID',$14,$15,1)`,
      [resourceId, input.tenantId, input.nodeId, input.runtimeInstanceId, input.displayName.trim(), fleetTags,
        JSON.stringify(runtime), publicKey.keyId, publicKey.pem, certificateFingerprint, digest, attestedAt,
        expiresAt, JSON.stringify(complianceClaims), capacity ? JSON.stringify(capacity) : null],
    );
    await client.query(
      `INSERT INTO flt_resource_attestation
         (attestation_id,tenant_id,resource_id,digest,attestation_version,result,attested_at,expires_at,
          challenge_id,node_key_id,certificate_fingerprint,runtime,capacity,compliance_claims,evidence)
       VALUES ($1,$2,$3,$4,1,'PASS',$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [`att.${randomUUID()}`, input.tenantId, resourceId, digest, attestedAt, expiresAt, challenge.challenge_id,
        publicKey.keyId, certificateFingerprint, JSON.stringify(runtime), capacity ? JSON.stringify(capacity) : null,
        JSON.stringify(complianceClaims), JSON.stringify({ schema: FLT_ATTESTATION_SCHEMA, source: 'REGISTER' })],
    );
    await client.query('COMMIT');
    committed = true;
  } catch (error: any) {
    if (!committed) await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23505') throw fail(409, 'SHR_RESOURCE_CONFLICT', 'resource identity was registered concurrently');
    throw error;
  } finally {
    client.release();
  }

  await writeAuthzLog(pool, {
    actor: options.actor ?? 'unknown', resource: `dsh_resource:${resourceId}`,
    action: 'dsh.resource.register', allowed: true, tenantId: input.tenantId,
  });

  return {
    resourceId,
    tenantId: input.tenantId,
    nodeId: input.nodeId,
    runtimeInstanceId: input.runtimeInstanceId,
    registrationStatus: 'REGISTERED',
    attestationDigest: digest,
    attestationState: 'VALID',
    attestedAt: attestedAt.toISOString(),
    attestationExpiresAt: expiresAt.toISOString(),
    attestationVersion: 1,
    nodeKeyId: publicKey.keyId,
    revision: 1,
  };
}

// ==================== 复证 ====================

export async function createAttestationChallenge(pool: Pool, input: {
  tenantId: string;
  resourceId: string;
  purpose?: string;
  newNodePublicKey?: unknown;
}, options: { now?: Date; policy?: FltPolicy } = {}): Promise<ChallengeView> {
  const now = options.now ?? new Date();
  const policy = options.policy ?? fltPolicy();
  const purpose = input.purpose ?? 'ATTEST';
  const row = await loadResourceRow(pool, input.resourceId);
  if (!row) throw fail(404, 'FLT_RESOURCE_NOT_FOUND', 'resource not found');
  if (row.tenant_id !== input.tenantId) throw fail(404, 'FLT_RESOURCE_NOT_FOUND', 'resource not found');
  if (row.registration_status === 'SUSPENDED') throw fail(403, 'SHR_RESOURCE_SUSPENDED', 'resource is suspended');
  if (row.registration_status === 'REVOKED') throw fail(403, 'SHR_RESOURCE_REVOKED', 'resource is revoked');
  if (row.registration_status !== 'REGISTERED') throw fail(403, 'SHR_RESOURCE_NOT_REGISTERED', 'resource is not registered');
  if (purpose === 'ROTATE_KEY') {
    // R-12 轮换密钥为 P1（FP-ATT-06），本切片不实现：不签发无法消费的挑战。
    throw fail(409, 'KEY_PURPOSE_NOT_IMPLEMENTED', 'ROTATE_KEY purpose is not implemented in this slice');
  }
  if (purpose !== 'ATTEST') throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'purpose must be ATTEST');
  return issueChallenge(pool, {
    tenantId: input.tenantId,
    resourceId: input.resourceId,
    nodeId: row.node_id,
    runtimeInstanceId: row.runtime_instance_id,
    purpose: 'ATTEST',
    nodePublicKey: row.node_public_key,
    now,
    policy,
  });
}

export interface AttestResourceInput {
  tenantId: string;
  resourceId: string;
  challengeId: string;
  signature: unknown;
  runtime?: unknown;
  capacity?: unknown;
  complianceClaims?: unknown;
  attestationDigest?: string | null;
  clientErrorClass?: string | null;
}

export async function attestDshResource(pool: Pool, input: AttestResourceInput, options: {
  now?: Date; policy?: FltPolicy; actor?: string;
} = {}): Promise<Record<string, any>> {
  const now = options.now ?? new Date();
  const policy = options.policy ?? fltPolicy();
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const row = await loadResourceRowForUpdate(client, input.resourceId);
    if (!row) throw fail(404, 'FLT_RESOURCE_NOT_FOUND', 'resource not found');
    if (row.tenant_id !== input.tenantId) throw fail(404, 'FLT_RESOURCE_NOT_FOUND', 'resource not found');
    if (row.registration_status === 'SUSPENDED') throw fail(403, 'SHR_RESOURCE_SUSPENDED', 'resource is suspended');
    if (row.registration_status === 'REVOKED') throw fail(403, 'SHR_RESOURCE_REVOKED', 'resource is revoked');
    if (row.registration_status !== 'REGISTERED') throw fail(403, 'SHR_RESOURCE_NOT_REGISTERED', 'resource is not registered');
    if (!input.challengeId) throw fail(401, 'SHR_CHALLENGE_EXPIRED', 'challengeId is required');
    const challenge = await consumeChallenge(client, input.challengeId, now);
    if (challenge.purpose !== 'ATTEST') throw fail(403, 'SHR_ATTESTATION_INVALID', 'challenge purpose is not ATTEST');
    if (challenge.tenant_id !== input.tenantId || challenge.resource_id !== input.resourceId
      || challenge.node_id !== row.node_id || challenge.node_public_key !== row.node_public_key) {
      throw fail(403, 'SHR_ATTESTATION_INVALID', 'challenge does not bind this resource');
    }
    const message = challengeSignaturePayload({
      domainSep: challenge.domain_sep,
      tenantId: input.tenantId,
      bindingId: input.resourceId,
      challengeId: challenge.challenge_id,
    });
    if (!verifyEd25519(row.node_public_key, message, input.signature)) {
      // 安全失败：证明状态置 INVALID_SECURITY（门禁 fail-closed），不延长有效期；不静默改写状态机。
      await client.query(
        `UPDATE flt_dsh_resource
            SET attestation_state='INVALID_SECURITY', revision=revision+1, updated_at=now()
          WHERE resource_id=$1`,
        [input.resourceId],
      );
      await client.query(
        `INSERT INTO flt_resource_attestation
           (attestation_id,tenant_id,resource_id,digest,attestation_version,result,attested_at,expires_at,
            challenge_id,node_key_id,certificate_fingerprint,error_class,error_code,evidence)
         VALUES ($1,$2,$3,NULL,$4,'FAIL',NULL,NULL,$5,$6,$7,'VERIFY_SIGNATURE','SHR_ATTESTATION_INVALID',$8)`,
        [`att.${randomUUID()}`, input.tenantId, input.resourceId, Number(row.attestation_version ?? 0) + 1,
          challenge.challenge_id, row.node_key_id, row.certificate_fingerprint,
          JSON.stringify({ schema: FLT_ATTESTATION_SCHEMA, source: 'ATTEST', reason: 'SIGNATURE_VERIFY_FAILED' })],
      );
      await client.query('COMMIT');
      committed = true;
      throw fail(403, 'SHR_ATTESTATION_INVALID', 'challenge signature is invalid');
    }
    const runtime = input.runtime === undefined || input.runtime === null ? null : normalizeRuntime(input.runtime);
    const capacity = input.capacity === undefined || input.capacity === null ? null : normalizeCapacity(input.capacity, now);
    const complianceClaims = input.complianceClaims === undefined || input.complianceClaims === null
      ? null : normalizeComplianceClaims(input.complianceClaims);
    const attestedAt = now;
    const expiresAt = new Date(attestedAt.getTime() + policy.attestationTtlSeconds * 1000);
    const nextVersion = Number(row.attestation_version ?? 0) + 1;
    const digest = computeAttestationDigest({
      resourceId: input.resourceId,
      nodeId: row.node_id,
      runtimeInstanceId: row.runtime_instance_id,
      tenantId: row.tenant_id,
      nodeKeyId: row.node_key_id,
      certificateFingerprint: row.certificate_fingerprint,
      challenge: challenge.challenge,
      attestedAt: attestedAt.toISOString(),
    });
    await client.query(
      `UPDATE flt_dsh_resource
          SET runtime=$2, capacity=COALESCE($3,capacity), compliance_claims=COALESCE($4,compliance_claims),
              attestation_digest=$5, attested_at=$6, attestation_expires_at=$7, attestation_version=$8,
              attestation_state='VALID', revision=revision+1, updated_at=now()
        WHERE resource_id=$1`,
      [input.resourceId,
        JSON.stringify(runtime ?? asRecord(row.runtime) ?? {}),
        capacity ? JSON.stringify(capacity) : null,
        complianceClaims ? JSON.stringify(complianceClaims) : null,
        digest, attestedAt, expiresAt, nextVersion],
    );
    await client.query(
      `INSERT INTO flt_resource_attestation
         (attestation_id,tenant_id,resource_id,digest,attestation_version,result,attested_at,expires_at,
          challenge_id,node_key_id,certificate_fingerprint,runtime,capacity,compliance_claims,evidence)
       VALUES ($1,$2,$3,$4,$5,'PASS',$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [`att.${randomUUID()}`, input.tenantId, input.resourceId, digest, nextVersion, attestedAt, expiresAt,
        challenge.challenge_id, row.node_key_id, row.certificate_fingerprint,
        JSON.stringify(runtime ?? asRecord(row.runtime) ?? {}),
        capacity ? JSON.stringify(capacity) : JSON.stringify(row.capacity),
        JSON.stringify(complianceClaims ?? row.compliance_claims ?? []),
        JSON.stringify({ schema: FLT_ATTESTATION_SCHEMA, source: 'ATTEST' })],
    );
    const updated = await loadResourceRowForUpdate(client, input.resourceId);
    await client.query('COMMIT');
    committed = true;
    await writeAuthzLog(pool, {
      actor: options.actor ?? 'unknown', resource: `dsh_resource:${input.resourceId}`,
      action: 'dsh.resource.attest', allowed: true, tenantId: input.tenantId,
    });
    return {
      resourceId: input.resourceId,
      attestationDigest: digest,
      attestedAt: attestedAt.toISOString(),
      attestationExpiresAt: expiresAt.toISOString(),
      attestationVersion: nextVersion,
      attestationState: 'VALID',
      revision: Number(updated?.revision ?? nextVersion),
    };
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// ==================== 心跳 ====================

export interface HeartbeatInput {
  tenantId: string;
  resourceId: string;
  nodeId?: string | null;
  attestationDigest?: string | null;
  runtimeVersion?: string | null;
  capacity?: unknown;
  assignments?: unknown;
  sessionLeases?: unknown;
  observedAt?: string | null;
  sequence?: number | null;
}

export async function heartbeatDshResource(pool: Pool, input: HeartbeatInput, options: {
  now?: Date; policy?: FltPolicy;
} = {}): Promise<Record<string, any>> {
  const now = options.now ?? new Date();
  const policy = options.policy ?? fltPolicy();
  const row = await loadResourceRow(pool, input.resourceId);
  if (!row) throw fail(403, 'SHR_RESOURCE_NOT_REGISTERED', 'resource is not registered');
  if (row.tenant_id !== input.tenantId) throw fail(403, 'SHR_TENANT_MISMATCH', 'resource tenant does not match the heartbeat tenant');
  if (input.nodeId && row.node_id !== input.nodeId) throw fail(403, 'NODE_OBJECT_ACCESS_DENIED', 'node does not own this resource');
  if (row.registration_status === 'SUSPENDED') throw fail(403, 'SHR_RESOURCE_SUSPENDED', 'resource is suspended');
  if (row.registration_status === 'REVOKED') throw fail(403, 'SHR_RESOURCE_REVOKED', 'resource is revoked');
  if (row.registration_status !== 'REGISTERED') throw fail(403, 'SHR_RESOURCE_NOT_REGISTERED', 'resource is not registered');

  const observedAt = input.observedAt ? new Date(input.observedAt) : now;
  if (!Number.isFinite(observedAt.getTime())) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'observedAt must be a valid timestamp');
  const sequence = input.sequence === null || input.sequence === undefined ? null : asIntInRange(input.sequence, 0, Number.MAX_SAFE_INTEGER, 'sequence');
  const staleSequence = sequence !== null && row.heartbeat_sequence !== null && row.heartbeat_sequence !== undefined
    && sequence <= Number(row.heartbeat_sequence);
  const observedCapacity = input.capacity === undefined || input.capacity === null
    ? null
    : (asRecord(input.capacity) ?? (() => { throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'capacity must be an object'); })());
  const assignments = input.assignments === undefined || input.assignments === null ? null : input.assignments;
  if (assignments !== null && !Array.isArray(assignments)) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'assignments must be an array');
  const sessionLeases = input.sessionLeases === undefined || input.sessionLeases === null ? null : input.sessionLeases;
  if (sessionLeases !== null && !Array.isArray(sessionLeases)) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'sessionLeases must be an array');
  // A5：sessionLeases 只读交叉校验；DELIV 尚无 Lease 权威表，这里只做 payload 内重放/重复检查，不伪造结论。
  const leaseIds = new Set<string>();
  const duplicateLeaseIds: string[] = [];
  for (const lease of (sessionLeases ?? [])) {
    const leaseId = typeof lease?.leaseId === 'string' ? lease.leaseId : '';
    if (!leaseId) continue;
    if (leaseIds.has(leaseId)) duplicateLeaseIds.push(leaseId);
    leaseIds.add(leaseId);
  }
  const attestationMatched = input.attestationDigest
    ? row.attestation_digest === input.attestationDigest
    : null;
  const centerActiveRuns = await activeRunsForInstance(pool, row.runtime_instance_id);
  const reportedActiveRuns = asNumber(observedCapacity?.activeRuns);
  const capacityCounterDrift = reportedActiveRuns === null
    ? null
    : { reported: reportedActiveRuns, center: centerActiveRuns, drift: reportedActiveRuns - centerActiveRuns };

  await pool.query(
    `UPDATE flt_dsh_resource
        SET last_seen=$2, last_heartbeat_at=$2, heartbeat_sequence=GREATEST(COALESCE(heartbeat_sequence,0),$3),
            observed_capacity=COALESCE($4,observed_capacity),
            observed_runtime=COALESCE($5,observed_runtime),
            observed_assignments=COALESCE($6,observed_assignments),
            observed_session_leases=COALESCE($7,observed_session_leases),
            updated_at=now()
      WHERE resource_id=$1`,
    [input.resourceId, now, sequence ?? 0,
      observedCapacity ? JSON.stringify(observedCapacity) : null,
      input.runtimeVersion ? JSON.stringify({ version: input.runtimeVersion }) : null,
      assignments ? JSON.stringify(assignments) : null,
      sessionLeases ? JSON.stringify(sessionLeases) : null],
  );
  if (capacityCounterDrift && Math.abs(capacityCounterDrift.drift) > 1) {
    console.warn(`[flt-dsh-resource] CAPACITY_COUNTER_DRIFT resourceId=${input.resourceId} reported=${capacityCounterDrift.reported} center=${capacityCounterDrift.center}`);
  }
  if (duplicateLeaseIds.length) {
    console.warn(`[flt-dsh-resource] LEASE_SEQUENCE_MISMATCH resourceId=${input.resourceId} duplicate=${duplicateLeaseIds.join(',')}`);
  }
  const updated = await loadResourceRow(pool, input.resourceId);
  const state = computeAttestationState(updated!, now, policy);
  return {
    resourceId: input.resourceId,
    health: computeResourceHealth(updated!, state, now, policy),
    lastSeen: toIso(updated!.last_seen),
    accepted: true,
    attestationState: state,
    attestationMatched,
    sequence: sequence ?? null,
    staleSequence,
    leaseCheck: 'NOT_AVAILABLE',
    duplicateLeaseIds,
    capacityCounterDrift,
    asOf: now.toISOString(),
  };
}

// ==================== 暂停 / 吊销 ====================

export interface SuspendResourceInput {
  tenantId: string;
  resourceId: string;
  reason: string;
  reasonClass: string;
  securityIncidentId?: string | null;
  expectedRevision?: number | null;
  actor: string;
}

export async function suspendDshResource(pool: Pool, input: SuspendResourceInput, options: {
  now?: Date; policy?: FltPolicy;
} = {}): Promise<Record<string, any>> {
  const now = options.now ?? new Date();
  if (!input.reason || !String(input.reason).trim()) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'reason is required');
  const reasonClass = String(input.reasonClass ?? '').toUpperCase();
  if (reasonClass !== 'MAINTENANCE' && reasonClass !== 'SECURITY') {
    throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'reasonClass must be MAINTENANCE or SECURITY');
  }
  if (input.expectedRevision === null || input.expectedRevision === undefined) {
    throw fail(428, 'FLT_PRECONDITION_REQUIRED', 'expectedRevision is required');
  }
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const row = await loadResourceRowForUpdate(client, input.resourceId);
    if (!row || row.tenant_id !== input.tenantId) throw fail(404, 'FLT_RESOURCE_NOT_FOUND', 'resource not found');
    if (Number(row.revision) !== Number(input.expectedRevision)) {
      throw fail(409, 'FLT_RESOURCE_REVISION_CONFLICT', 'resource revision does not match expectedRevision', {
        currentRevision: Number(row.revision), expectedRevision: Number(input.expectedRevision),
      });
    }
    if (row.registration_status === 'REVOKED') throw fail(409, 'FLT_RESOURCE_STATE_CONFLICT', 'resource is already revoked');
    if (row.registration_status === 'PENDING') throw fail(409, 'FLT_RESOURCE_STATE_CONFLICT', 'resource is not registered yet');
    if (row.registration_status === 'SUSPENDED') {
      await client.query('COMMIT');
      committed = true;
      return suspendView(row, now);
    }
    let securityIncidentId: string | null = input.securityIncidentId ?? null;
    if (reasonClass === 'SECURITY') {
      if (!securityIncidentId) throw fail(400, 'FLT_SECURITY_INCIDENT_REQUIRED', 'securityIncidentId is required for SECURITY suspend');
      if (await tableExists(client, 'sec_security_incident')) {
        const incident = await client.query('SELECT 1 FROM sec_security_incident WHERE tenant_id=$1 AND id=$2', [input.tenantId, securityIncidentId]);
        if (!incident.rows[0]) throw fail(422, 'FLT_SECURITY_INCIDENT_REQUIRED', 'security incident does not exist in this tenant');
      }
    }
    const updated = await client.query(
      `UPDATE flt_dsh_resource
          SET registration_status='SUSPENDED', suspended_reason=$2, suspended_reason_class=$3,
              revision=revision+1, updated_at=now()
        WHERE resource_id=$1 RETURNING *`,
      [input.resourceId, String(input.reason).trim().slice(0, 500), reasonClass],
    );
    await writeAuthzLog(client, {
      // D-07：审计只写 canonical Action（mkt.resource.suspend 已在 action-registry 登记）。
      // 一期事件标签 RESOURCE_SUSPENDED 不再写入 authz_log.action（只写 canonical），状态机语义由资源 registration_status 体现。
      actor: input.actor, resource: `dsh_resource:${input.resourceId}`, action: 'mkt.resource.suspend',
      allowed: true, dataScope: reasonClass === 'SECURITY' ? `SECURITY:${securityIncidentId}` : 'MAINTENANCE',
    });
    await client.query('COMMIT');
    committed = true;
    return suspendView(updated.rows[0], now);
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function suspendView(row: Record<string, any>, now: Date): Record<string, any> {
  return {
    resourceId: row.resource_id,
    registrationStatus: 'SUSPENDED',
    revision: Number(row.revision),
    suspendedAt: toIso(row.updated_at),
    reason: row.suspended_reason,
    reasonClass: row.suspended_reason_class,
    cascade: {
      acceptNewTasks: false,
      marketVisible: false,
      poolCandidate: false,
      leasesToRevoke: null,
      toolGrantsToRevoke: null,
      cascadeSource: 'FLT_ONLY',
      asOf: now.toISOString(),
    },
  };
}

export interface AppliedRevocation {
  applied: boolean;
  reason: string;
  resourceId: string;
  tenantId: string;
  registrationStatus: string | null;
  revision: number | null;
  alreadyRevoked: boolean;
  cascade: Record<string, unknown>;
  asOf: string;
}

/**
 * R-05 吊销请求前置校验（SEC 路由调用）：
 *   - confirmResourceId 必须等于 resourceId（提供时）；
 *   - expectedRevision 与资源当前 revision 冲突 → 409（资源存在时）。
 * 资源不存在时放行（由 SEC 的 202 REQUESTED / 后续人工流程处理），不伪造 404。
 */
export async function checkRevocationPreconditions(db: Queryable, input: {
  tenantId: string;
  resourceId: string;
  expectedRevision?: number | null;
  confirmResourceId?: string | null;
}): Promise<{ ok: true; revision: number | null }> {
  if (input.confirmResourceId !== undefined && input.confirmResourceId !== null
    && String(input.confirmResourceId) !== input.resourceId) {
    throw fail(400, 'FLT_RESOURCE_CONFIRM_MISMATCH', 'confirmResourceId must equal the target resourceId');
  }
  if (!(await tableExists(db, 'flt_dsh_resource'))) return { ok: true, revision: null };
  const { rows } = await db.query(
    'SELECT revision FROM flt_dsh_resource WHERE resource_id=$1 AND tenant_id=$2',
    [input.resourceId, input.tenantId],
  );
  const revision = rows[0] ? Number(rows[0].revision) : null;
  if (input.expectedRevision !== undefined && input.expectedRevision !== null && revision !== null
    && revision !== Number(input.expectedRevision)) {
    throw fail(409, 'FLT_RESOURCE_REVISION_CONFLICT', 'resource revision does not match expectedRevision', {
      currentRevision: revision, expectedRevision: Number(input.expectedRevision),
    });
  }
  return { ok: true, revision };
}

/**
 * 吊销审批通过/break-glass 后由 SEC 调用，把资源置 REVOKED（R-05 契约：审批通过后才改状态）。
 * 表不存在（旧库未应用 additive migration）时返回 TABLE_MISSING，不阻断 SEC 审批路径。
 */
export async function applyApprovedResourceRevocation(db: Queryable, input: {
  tenantId: string;
  resourceId: string;
  revocationRequestId?: string | null;
  actor?: string;
  reason?: string | null;
  now?: Date;
}): Promise<AppliedRevocation> {
  const now = input.now ?? new Date();
  if (!(await tableExists(db, 'flt_dsh_resource'))) {
    return {
      applied: false, reason: 'TABLE_MISSING', resourceId: input.resourceId, tenantId: input.tenantId,
      registrationStatus: null, revision: null, alreadyRevoked: false,
      cascade: { cascadeSource: 'FLT_TABLE_MISSING', asOf: now.toISOString() }, asOf: now.toISOString(),
    };
  }
  const updated = await db.query(
    `UPDATE flt_dsh_resource
        SET registration_status='REVOKED', revoked_reason=COALESCE($3,revoked_reason), revoked_at=$4,
            revocation_request_id=COALESCE($5,revocation_request_id), revision=revision+1, updated_at=now()
      WHERE resource_id=$1 AND tenant_id=$2 AND registration_status<>'REVOKED'
      RETURNING *`,
    [input.resourceId, input.tenantId, input.reason ?? null, now, input.revocationRequestId ?? null],
  );
  if (updated.rows[0]) {
    const row = updated.rows[0];
    await writeAuthzLog(db, {
      // D-07：审计只写 canonical Action（mkt.resource.revoke）；资源状态机语义由 registration_status 体现。
      actor: input.actor ?? 'system', resource: `dsh_resource:${input.resourceId}`, action: 'mkt.resource.revoke',
      allowed: true, dataScope: input.revocationRequestId ? `revocation:${input.revocationRequestId}` : 'BREAK_GLASS',
    });
    return {
      applied: true, reason: 'APPLIED', resourceId: row.resource_id, tenantId: row.tenant_id,
      registrationStatus: row.registration_status, revision: Number(row.revision), alreadyRevoked: false,
      cascade: {
        acceptNewTasks: false, marketVisible: false, poolCandidate: false,
        leasesToRevoke: null, toolGrantsToRevoke: null, revocationEpochBump: null,
        cascadeSource: 'FLT_ONLY', asOf: now.toISOString(),
      },
      asOf: now.toISOString(),
    };
  }
  const existing = await db.query('SELECT registration_status, revision FROM flt_dsh_resource WHERE resource_id=$1 AND tenant_id=$2', [input.resourceId, input.tenantId]);
  const row = existing.rows[0] ?? null;
  return {
    applied: false, reason: row ? 'ALREADY_REVOKED' : 'RESOURCE_NOT_FOUND',
    resourceId: input.resourceId, tenantId: input.tenantId,
    registrationStatus: row?.registration_status ?? null, revision: row ? Number(row.revision) : null,
    alreadyRevoked: row?.registration_status === 'REVOKED',
    cascade: { cascadeSource: 'FLT_ONLY', asOf: now.toISOString() }, asOf: now.toISOString(),
  };
}

// ==================== 门禁 ====================

function tenantMatches(identity: ResourceIdentity, tenantId: string): boolean {
  if (identity.tenantId && identity.tenantId !== tenantId) return false;
  if (identity.tenantIds && identity.tenantIds.length && !identity.tenantIds.includes(tenantId)) return false;
  return Boolean(identity.tenantId || (identity.tenantIds && identity.tenantIds.length));
}

function gateDecision(input: {
  mode: GateMode;
  reasonCode: string | null;
  resourceId: string | null;
  tenantId: string | null;
  statusAtTime: ResourceStatus | 'UNKNOWN';
  checks: GateCheck[];
  attestation: ResourceGateDecision['attestation'];
  retryable?: boolean;
  now: Date;
}): ResourceGateDecision {
  const deny = Boolean(input.reasonCode);
  if (!deny) {
    return {
      decision: 'ALLOW', allowed: true, mode: input.mode, reasonCode: null, httpStatus: 200, retryable: false,
      resourceId: input.resourceId, tenantId: input.tenantId, statusAtTime: input.statusAtTime, checks: input.checks,
      attestation: input.attestation, asOf: input.now.toISOString(),
    };
  }
  return {
    decision: input.mode === 'LIST' ? 'ALLOW_EMPTY' : 'DENY',
    allowed: false,
    mode: input.mode,
    reasonCode: input.reasonCode,
    httpStatus: input.mode === 'LIST' ? 200 : 403,
    retryable: input.retryable ?? false,
    resourceId: input.resourceId,
    tenantId: input.tenantId,
    statusAtTime: input.statusAtTime,
    checks: input.checks,
    attestation: input.attestation,
    asOf: input.now.toISOString(),
  };
}

/**
 * 唯一门禁判定入口。列表类返回 ALLOW_EMPTY（HTTP 200），动作类返回 DENY（HTTP 403）。
 * 不写审计；需要 R-19 证据时用 evaluateRequestResourceGate（会写 flt_resource_access_event）。
 */
export async function evaluateDshResourceGate(db: Queryable, identity: ResourceIdentity, options: {
  mode: GateMode; now?: Date; policy?: FltPolicy;
} = { mode: 'ACTION' }): Promise<ResourceGateDecision> {
  const now = options.now ?? new Date();
  const policy = options.policy ?? fltPolicy();
  const checks: GateCheck[] = [];
  const identityBound = Boolean(identity.nodeId || identity.certificateFingerprint || identity.serviceId || identity.userId);
  checks.push({ code: 'mTLS', ok: identityBound, evaluated: true, ...(identityBound ? {} : { detail: 'verified node certificate is required' }) });

  let row: Record<string, any> | null = null;
  if (identity.resourceId) {
    row = await loadResourceRow(db, identity.resourceId);
  } else if (identity.nodeId) {
    const { rows } = await db.query(
      identity.runtimeInstanceId
        ? 'SELECT * FROM flt_dsh_resource WHERE node_id=$1 AND runtime_instance_id=$2'
        : 'SELECT * FROM flt_dsh_resource WHERE node_id=$1',
      identity.runtimeInstanceId ? [identity.nodeId, identity.runtimeInstanceId] : [identity.nodeId],
    );
    if (rows.length === 1) row = rows[0];
  }
  checks.push({
    code: 'RESOURCE_ID', ok: Boolean(row), evaluated: true,
    ...(row ? {} : { detail: 'resource identity could not be resolved from the verified certificate' }),
  });
  if (!row) {
    return gateDecision({
      mode: options.mode, reasonCode: 'SHR_RESOURCE_NOT_REGISTERED', resourceId: identity.resourceId ?? null,
      tenantId: identity.tenantId ?? identity.tenantIds?.[0] ?? null,
      statusAtTime: 'UNKNOWN', checks, attestation: null, now,
    });
  }

  const statusAtTime = String(row.registration_status) as ResourceStatus;
  const state = computeAttestationState(row, now, policy);
  const attestationExpiry = row.attestation_expires_at ? new Date(row.attestation_expires_at).getTime() : NaN;
  const attestation = {
    state,
    expiresAt: toIso(row.attestation_expires_at),
    expired: state === 'EXPIRED_TIMELINESS' || (Number.isFinite(attestationExpiry) && attestationExpiry <= now.getTime()),
    remainingSeconds: Number.isFinite(attestationExpiry) ? Math.max(0, Math.floor((attestationExpiry - now.getTime()) / 1000)) : null,
  };

  if (identity.nodeId && row.node_id !== identity.nodeId) {
    checks.push({ code: 'NODE_BINDING', ok: false, evaluated: true, detail: 'resource is bound to another node' });
    return gateDecision({ mode: options.mode, reasonCode: 'SHR_ATTESTATION_INVALID', resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime, checks, attestation, now });
  }
  checks.push({ code: 'NODE_BINDING', ok: true, evaluated: true });

  const tenantOk = tenantMatches(identity, row.tenant_id);
  checks.push({ code: 'TENANT_MATCH', ok: tenantOk, evaluated: true, ...(tenantOk ? {} : { detail: 'tenant does not match the resource binding' }) });
  if (!tenantOk) {
    return gateDecision({ mode: options.mode, reasonCode: 'SHR_TENANT_MISMATCH', resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime, checks, attestation, now });
  }

  const identityFingerprint = normalizeFingerprint(identity.certificateFingerprint);
  const boundFingerprint = normalizeFingerprint(row.certificate_fingerprint);
  const certificateOk = !identityFingerprint || !boundFingerprint || identityFingerprint === boundFingerprint;
  checks.push({ code: 'CERTIFICATE_BINDING', ok: certificateOk, evaluated: Boolean(identityFingerprint && boundFingerprint), ...(certificateOk ? {} : { detail: 'certificate fingerprint does not match the registered binding' }) });
  if (!certificateOk) {
    return gateDecision({ mode: options.mode, reasonCode: 'SHR_ATTESTATION_INVALID', resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime, checks, attestation, now });
  }

  const registeredOk = statusAtTime === 'REGISTERED';
  checks.push({
    code: 'REGISTERED', ok: registeredOk, evaluated: true,
    ...(registeredOk ? {} : { detail: `registrationStatus=${statusAtTime}` }),
  });
  if (statusAtTime === 'SUSPENDED') {
    return gateDecision({ mode: options.mode, reasonCode: 'SHR_RESOURCE_SUSPENDED', resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime, checks, attestation, now });
  }
  if (statusAtTime === 'REVOKED') {
    return gateDecision({ mode: options.mode, reasonCode: 'SHR_RESOURCE_REVOKED', resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime, checks, attestation, now });
  }
  if (!registeredOk) {
    return gateDecision({ mode: options.mode, reasonCode: 'SHR_RESOURCE_NOT_REGISTERED', resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime, checks, attestation, now });
  }

  if (state === 'MISSING' || state === 'INVALID_SECURITY' || state === 'UNKNOWN') {
    checks.push({ code: 'ATTESTATION_VALID', ok: false, evaluated: true, detail: `attestationState=${state}` });
    return gateDecision({
      mode: options.mode, reasonCode: 'SHR_ATTESTATION_INVALID', resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime,
      checks, attestation, retryable: false, now,
    });
  }
  if (state === 'EXPIRED_TIMELINESS') {
    checks.push({ code: 'ATTESTATION_VALID', ok: false, evaluated: true, detail: 'attestation TTL expired (timeliness)' });
    return gateDecision({
      mode: options.mode, reasonCode: 'SHR_ATTESTATION_EXPIRED', resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime,
      checks, attestation, retryable: true, now,
    });
  }
  checks.push({ code: 'ATTESTATION_VALID', ok: true, evaluated: true });
  return gateDecision({ mode: options.mode, reasonCode: null, resourceId: row.resource_id, tenantId: row.tenant_id, statusAtTime, checks, attestation, now });
}

/** 从已验证身份解析资源；客户端自报只作 selector，权威仍是 mTLS 绑定的 node/租户。 */
export async function resolveRequestResourceIdentity(req: FastifyRequest): Promise<ResourceIdentity> {
  const auth = authOf(req);
  const requestedResourceId = readRequestedResourceId(req);
  if (authDisabled()) {
    const query = (req.query ?? {}) as any;
    return {
      resourceId: requestedResourceId,
      tenantId: typeof query.tenantId === 'string' && query.tenantId ? query.tenantId : 'default',
      certificateFingerprint: auth.fingerprint ?? null,
      userId: auth.userId ?? null,
    };
  }
  if (auth.nodeId) {
    return {
      resourceId: requestedResourceId,
      nodeId: auth.nodeId,
      tenantId: auth.tenantId ?? null,
      certificateFingerprint: auth.fingerprint ?? null,
    };
  }
  if (auth.serviceId) {
    return {
      resourceId: requestedResourceId,
      tenantId: auth.serviceTenantId ?? process.env.SERVICE_TENANT_ID ?? 'default',
      serviceId: auth.serviceId,
      certificateFingerprint: auth.fingerprint ?? null,
    };
  }
  if (auth.userId) {
    const query = (req.query ?? {}) as any;
    const body = (req.body ?? {}) as any;
    const requestedTenant = typeof query.tenantId === 'string' ? query.tenantId
      : typeof body.tenantId === 'string' ? body.tenantId : null;
    return {
      resourceId: requestedResourceId,
      tenantIds: Array.isArray(auth.tenantIds) ? auth.tenantIds : [],
      tenantId: requestedTenant,
      userId: auth.userId,
      certificateFingerprint: auth.fingerprint ?? null,
    };
  }
  return { resourceId: requestedResourceId, certificateFingerprint: null };
}

async function recordAccessEvent(db: Queryable, decision: ResourceGateDecision, meta: {
  req: FastifyRequest;
  tenantId?: string | null;
  nodeId?: string | null;
  fingerprint?: string | null;
}): Promise<void> {
  try {
    const pathname = new URL(meta.req.url, 'http://flt.local').pathname;
    await db.query(
      `INSERT INTO flt_resource_access_event
         (event_id,tenant_id,resource_id,node_id,certificate_fingerprint_prefix,status_at_time,action,decision,
          reason_code,http_status,retryable,request_id,occurred_at,details)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),$13)`,
      [`evt.${randomUUID()}`, decision.tenantId ?? meta.tenantId ?? null, decision.resourceId, meta.nodeId ?? null,
        fingerprintPrefix(meta.fingerprint), decision.statusAtTime, `${meta.req.method} ${pathname}`,
        decision.decision, decision.reasonCode, decision.httpStatus, decision.retryable,
        mediaTypeRequestId(meta.req) ?? null,
        JSON.stringify({ checks: decision.checks, mode: decision.mode, asOf: decision.asOf })],
    );
  } catch (error: any) {
    console.warn(`[flt-dsh-resource] 资源门禁审计写入失败: ${String(error?.message ?? error).slice(0, 200)}`);
  }
}

export async function evaluateRequestResourceGate(db: Queryable, req: FastifyRequest, options: {
  mode: GateMode; now?: Date; policy?: FltPolicy; audit?: boolean;
} = { mode: 'ACTION' }): Promise<ResourceGateDecision> {
  const identity = await resolveRequestResourceIdentity(req);
  const decision = await evaluateDshResourceGate(db, identity, options);
  if (options.audit !== false) {
    await recordAccessEvent(db, decision, {
      req, tenantId: identity.tenantId ?? identity.tenantIds?.[0] ?? null,
      nodeId: identity.nodeId ?? null, fingerprint: identity.certificateFingerprint ?? null,
    });
  }
  return decision;
}

// ==================== AUTO / DELIV 消费接口 ====================

/** DELIV DshResourceSnapshot 投影；不存在或跨租户返回 null（调用方 fail-closed）。 */
export async function getDshResourceSnapshot(db: Queryable, input: {
  tenantId: string; resourceId: string; now?: Date; policy?: FltPolicy;
}): Promise<DshResourceSnapshot | null> {
  const now = input.now ?? new Date();
  const policy = input.policy ?? fltPolicy();
  const row = await loadResourceRow(db, input.resourceId);
  if (!row || row.tenant_id !== input.tenantId) return null;
  const runtime = asRecord(row.runtime) ?? {};
  return {
    resourceId: row.resource_id,
    tenantId: row.tenant_id,
    status: row.registration_status,
    registrationStatus: row.registration_status,
    attestationDigest: row.attestation_digest ?? '',
    attestationExpiresAt: toIso(row.attestation_expires_at) ?? '',
    attestationState: computeAttestationState(row, now, policy),
    runtimeVersion: typeof runtime.version === 'string' ? runtime.version : '',
    nodeKeyId: row.node_key_id ?? null,
    ownerUserId: row.owner_user_id ?? null,
  };
}

/**
 * DELIV E-03 消费接口：读取资源注册/复证时登记的身份公钥（Ready 证据验签信任源）。
 *
 * 这不是"节点自证"：公钥在 R-01 注册时经 challenge 签名绑定，并由 FLT 权威存储；
 * 治理面只读该登记事实。资源不存在/跨租户返回 null（调用方必须 fail-closed）。
 * OQ-42 的密钥轮换/信任分发策略仍未定，本函数不负责信任锚新鲜度。
 */
export async function getDshResourceTrustedKey(db: Queryable, input: {
  tenantId: string; resourceId: string;
}): Promise<{ keyId: string; publicKey: string } | null> {
  const { rows } = await db.query(
    'SELECT node_key_id, node_public_key FROM flt_dsh_resource WHERE resource_id=$1 AND tenant_id=$2',
    [input.resourceId, input.tenantId],
  );
  const row = rows[0];
  if (!row?.node_public_key) return null;
  return {
    keyId: row.node_key_id ?? keyIdForPublicKey(String(row.node_public_key)),
    publicKey: String(row.node_public_key),
  };
}

/**
 * DELIV E-01/E-02/E-03 的资源门禁 + R-19 `resource_access` 审计。
 *
 * 与 `evaluateRequestResourceGate` 的差别：resourceId 由 DELIV 从会话记录解析后传入，
 * 客户端自报值只做一致性校验（F1/N8），不进入本函数作为权威。
 */
export async function evaluateSessionResourceAccess(db: Queryable, req: FastifyRequest, identity: ResourceIdentity, options: {
  mode: GateMode; now?: Date; policy?: FltPolicy;
} = { mode: 'ACTION' }): Promise<ResourceGateDecision> {
  const decision = await evaluateDshResourceGate(db, identity, options);
  await recordAccessEvent(db, decision, {
    req, tenantId: identity.tenantId ?? identity.tenantIds?.[0] ?? null,
    nodeId: identity.nodeId ?? null, fingerprint: identity.certificateFingerprint ?? null,
  });
  return decision;
}

/** L1 容量投影：slots/maxConcurrentRuns/activeRunsGlobal/sessionReserved/freeGlobal；缺失为 null（UNKNOWN≠0）。 */
export async function projectResourceCapacity(db: Queryable, input: {
  tenantId: string; resourceId: string; now?: Date; policy?: FltPolicy;
}): Promise<ResourceCapacityProjection | null> {
  const now = input.now ?? new Date();
  const policy = input.policy ?? fltPolicy();
  const row = await loadResourceRow(db, input.resourceId);
  if (!row || row.tenant_id !== input.tenantId) return null;
  const activeRunsGlobal = await activeRunsForInstance(db, row.runtime_instance_id);
  const declared = asRecord(row.capacity);
  const observed = asRecord(row.observed_capacity);
  const maxConcurrentRuns = declared ? asNumber(declared.maxConcurrentRuns ?? declared.slots) : null;
  const declaredReserved = declared ? asNumber(declared.sessionReserved ?? declared.reservedForSession) : null;
  const sessionReserved = maxConcurrentRuns === null
    ? null
    : declaredReserved === null ? Math.ceil(maxConcurrentRuns * policy.defaultSessionReserveRatio) : declaredReserved;
  const freeGlobal = maxConcurrentRuns === null || sessionReserved === null
    ? null
    : Math.max(0, maxConcurrentRuns - activeRunsGlobal - sessionReserved);
  return {
    resourceId: row.resource_id,
    tenantId: row.tenant_id,
    slots: maxConcurrentRuns,
    maxConcurrentRuns,
    sessionReserved,
    sessionReservedSource: maxConcurrentRuns === null ? 'UNKNOWN' : (declaredReserved === null ? 'DEFAULT_CONSERVATIVE' : 'DECLARED'),
    activeRunsGlobal,
    queueDepth: declared ? asNumber(declared.queueDepth) : null,
    freeGlobal,
    availableSlots: freeGlobal,
    reasonCode: maxConcurrentRuns === null ? 'FLT_CAPACITY_UNKNOWN' : null,
    observed: observed ? {
      activeRuns: asNumber(observed.activeRuns),
      queueDepth: asNumber(observed.queueDepth),
      observedAt: toIso(row.last_heartbeat_at),
    } : null,
    asOf: now.toISOString(),
  };
}

// ==================== 读模型（R-09/R-10/R-04/R-19） ====================

export interface ResourceListParams {
  tenantIds: string[] | null;
  status?: string[];
  attestation?: string | null;
  health?: string | null;
  tag?: string[];
  runtimeVersion?: string | null;
  q?: string | null;
  legacyInstance?: boolean;
  limit?: number;
  cursor?: string | null;
  includeSummary?: boolean;
  now?: Date;
  policy?: FltPolicy;
}

export async function listDshResources(db: Queryable, params: ResourceListParams): Promise<Record<string, any>> {
  const now = params.now ?? new Date();
  const policy = params.policy ?? fltPolicy();
  const limit = Math.min(Math.max(Number(params.limit ?? 50) || 50, 1), 200);
  const statuses = (params.status ?? []).map((item) => String(item).toUpperCase());
  for (const status of statuses) {
    if (!STATUS_VALUES.includes(status as ResourceStatus)) throw fail(400, 'FLT_FILTER_INVALID', `unknown status filter ${status}`);
  }
  if (params.attestation && !['valid', 'expiring', 'expired', 'missing'].includes(params.attestation)) {
    throw fail(400, 'FLT_FILTER_INVALID', 'attestation filter must be valid|expiring|expired|missing');
  }
  if (params.health && !HEALTH_VALUES.has(params.health)) throw fail(400, 'FLT_FILTER_INVALID', `unknown health filter ${params.health}`);

  const args: unknown[] = [];
  let sql = `SELECT r.*, ri.accept_new_tasks AS instance_accept_new_tasks
               FROM flt_dsh_resource r
               LEFT JOIN runtime_instance ri ON ri.id = r.runtime_instance_id
              WHERE 1=1`;
  if (params.tenantIds && params.tenantIds.length) {
    args.push(params.tenantIds); sql += ` AND r.tenant_id = ANY($${args.length}::text[])`;
  }
  if (statuses.length) {
    args.push(statuses); sql += ` AND r.registration_status = ANY($${args.length}::text[])`;
  }
  if (params.tag && params.tag.length) {
    args.push(params.tag); sql += ` AND r.fleet_tags @> $${args.length}::text[]`;
  }
  if (params.runtimeVersion) {
    args.push(params.runtimeVersion); sql += ` AND r.runtime->>'version' = $${args.length}`;
  }
  if (params.q) {
    args.push(`%${String(params.q).replace(/[%_]/g, '')}%`);
    sql += ` AND (r.resource_id ILIKE $${args.length} OR r.display_name ILIKE $${args.length} OR r.node_id ILIKE $${args.length})`;
  }
  sql += ' ORDER BY r.resource_id ASC LIMIT 2000';
  // `legacyInstance=true` 是筛选（只返回无 DSHResource 的历史实例），不是“追加”。
  const normalRows = params.legacyInstance ? [] : (await db.query(sql, args)).rows;
  const active = await activeRunsByInstance(db, normalRows.map((row) => String(row.runtime_instance_id)));
  let items: Record<string, any>[] = normalRows.map((row) => listItem(row, {
    now, policy, active: active.get(String(row.runtime_instance_id)) ?? 0,
    instanceAcceptNewTasks: row.instance_accept_new_tasks === null || row.instance_accept_new_tasks === undefined
      ? null : Boolean(row.instance_accept_new_tasks),
  }));

  if (params.legacyInstance) {
    const legacyArgs: unknown[] = [];
    let legacySql = `SELECT ri.id AS runtime_instance_id, ri.node_id, n.tenant_id, ri.runtime_type, ri.runtime_version,
                            ri.last_heartbeat
                       FROM runtime_instance ri
                       JOIN node n ON n.id = ri.node_id
                      WHERE NOT EXISTS (
                        SELECT 1 FROM flt_dsh_resource r
                         WHERE r.runtime_instance_id = ri.id AND r.tenant_id = n.tenant_id
                      )`;
    if (params.tenantIds && params.tenantIds.length) {
      legacyArgs.push(params.tenantIds); legacySql += ` AND n.tenant_id = ANY($${legacyArgs.length}::text[])`;
    }
    legacySql += ' ORDER BY ri.id ASC LIMIT 500';
    const legacyRows = await db.query(legacySql, legacyArgs);
    const legacyActive = await activeRunsByInstance(db, legacyRows.rows.map((row) => String(row.runtime_instance_id)));
    items = items.concat(legacyRows.rows.map((row) => legacyListItem(row, {
      now, policy, active: legacyActive.get(String(row.runtime_instance_id)) ?? 0,
    })));
    items.sort((a, b) => String(a.resourceId ?? a.runtimeInstanceId ?? '').localeCompare(String(b.resourceId ?? b.runtimeInstanceId ?? '')));
  }

  if (params.attestation) {
    const stateMap: Record<string, AttestationState[]> = {
      valid: ['VALID'],
      expiring: ['EXPIRING'],
      expired: ['EXPIRED_TIMELINESS', 'INVALID_SECURITY', 'UNKNOWN'],
      missing: ['MISSING'],
    };
    const states = stateMap[params.attestation] ?? [];
    items = items.filter((item) => states.includes(item.attestation.state));
  }
  if (params.health) items = items.filter((item) => item.health === params.health);

  const summary = params.includeSummary ? summarize(items) : undefined;
  const cursor = params.cursor ?? null;
  const filtered = cursor ? items.filter((item) => String(item.resourceId ?? item.runtimeInstanceId ?? '') > cursor) : items;
  const page = filtered.slice(0, limit);
  const nextCursor = filtered.length > limit ? String(page[page.length - 1]?.resourceId ?? page[page.length - 1]?.runtimeInstanceId ?? '') : null;
  return {
    items: page,
    ...(summary ? { summary } : {}),
    nextCursor: nextCursor || null,
    asOf: now.toISOString(),
  };
}

export function summarize(items: Record<string, any>[]): Record<string, any> {
  let gateAvailable = 0; let expiring = 0; let expired = 0; let unreachable = 0; let drift = 0; let pending = 0;
  for (const item of items) {
    const state = item.attestation?.state;
    if (item.registrationStatus === 'PENDING') pending += 1;
    if (state === 'EXPIRING') expiring += 1;
    if (state === 'EXPIRED_TIMELINESS' || state === 'INVALID_SECURITY' || state === 'UNKNOWN') expired += 1;
    if (item.health === 'UNREACHABLE') unreachable += 1;
    if (item.health === 'DRIFT') drift += 1;
    if (item.registrationStatus === 'REGISTERED' && (state === 'VALID' || state === 'EXPIRING')) gateAvailable += 1;
  }
  return {
    visible: items.length,
    gateAvailable,
    expiring,
    expired,
    unreachable,
    drift,
    pending,
  };
}

export async function getDshResourceDetail(db: Queryable, input: {
  resourceId: string; tenantIds: string[] | null; now?: Date; policy?: FltPolicy;
}): Promise<Record<string, any> | null> {
  const now = input.now ?? new Date();
  const policy = input.policy ?? fltPolicy();
  const { rows } = await db.query(
    `SELECT r.*, ri.accept_new_tasks AS instance_accept_new_tasks
       FROM flt_dsh_resource r
       LEFT JOIN runtime_instance ri ON ri.id = r.runtime_instance_id
      WHERE r.resource_id=$1`,
    [input.resourceId],
  );
  const row = rows[0];
  if (!row) return null;
  if (input.tenantIds && input.tenantIds.length && !input.tenantIds.includes(row.tenant_id)) return null;
  const state = computeAttestationState(row, now, policy);
  const active = await activeRunsForInstance(db, row.runtime_instance_id);
  const capacity = capacityView(row, active, policy);
  const assignmentRows = await db.query(
    'SELECT * FROM runtime_assignments WHERE runtime_instance_id=$1 ORDER BY id',
    [row.runtime_instance_id],
  );
  const observedAssignments = Array.isArray(row.observed_assignments) ? row.observed_assignments : [];
  const assignments = assignmentRows.rows.map((assignment) => ({
    assignmentId: assignment.id,
    state: assignment.state,
    acceptNewTasks: Boolean(assignment.accept_new_tasks),
    observedAcceptNewTasks: assignment.observed_accept_new_tasks === null || assignment.observed_accept_new_tasks === undefined
      ? null : Boolean(assignment.observed_accept_new_tasks),
  }));
  const gate = await evaluateDshResourceGate(db, {
    resourceId: row.resource_id,
    tenantId: row.tenant_id,
    certificateFingerprint: row.certificate_fingerprint ?? null,
  }, { mode: 'ACTION', now, policy });
  return {
    resourceId: row.resource_id,
    tenantId: row.tenant_id,
    nodeId: row.node_id,
    runtimeInstanceId: row.runtime_instance_id,
    displayName: row.display_name,
    fleetTags: row.fleet_tags ?? [],
    runtime: asRecord(row.runtime) ?? {},
    registration: {
      status: row.registration_status,
      enrolledAt: toIso(row.created_at),
      certificateFingerprint: row.certificate_fingerprint ?? null,
      nodeKeyId: row.node_key_id ?? null,
      tenantBinding: row.tenant_binding,
      attestationDigest: row.attestation_digest ?? null,
      attestedAt: toIso(row.attested_at),
      attestationExpiresAt: toIso(row.attestation_expires_at),
      attestationState: state,
      attestationVersion: Number(row.attestation_version ?? 0),
      complianceClaims: Array.isArray(row.compliance_claims) ? row.compliance_claims : [],
      suspendedReason: row.suspended_reason ?? null,
      suspendedReasonClass: row.suspended_reason_class ?? null,
      revokedReason: row.revoked_reason ?? null,
      revokedAt: toIso(row.revoked_at),
    },
    health: healthView(row, state, now, policy),
    capacity: capacity ? {
      maxConcurrentRuns: capacity.maxConcurrentRuns,
      slots: capacity.slots,
      globalActiveRuns: capacity.globalActiveRuns,
      queueDepth: capacity.queueDepth,
      reservedForSession: capacity.sessionReserved,
      sessionReserved: capacity.sessionReserved,
      sessionReservedSource: capacity.sessionReservedSource,
      freeGlobal: capacity.freeGlobal,
      observed: asRecord(row.observed_capacity),
      observedAt: toIso(row.last_heartbeat_at),
    } : null,
    assignments,
    observedAssignments,
    observedSessionLeases: Array.isArray(row.observed_session_leases) ? row.observed_session_leases : [],
    gateDecision: {
      eligible: gate.allowed,
      reasonCode: gate.reasonCode,
      retryable: gate.retryable,
      checks: gate.checks.map((check) => ({ code: check.code, ok: check.ok, evaluated: check.evaluated, ...(check.detail ? { detail: check.detail } : {}) })),
    },
    legacyInstance: false,
    revision: Number(row.revision ?? 1),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export async function listResourceAttestation(db: Queryable, input: {
  resourceId: string; tenantIds: string[] | null; now?: Date; policy?: FltPolicy; historyLimit?: number;
}): Promise<Record<string, any> | null> {
  const now = input.now ?? new Date();
  const policy = input.policy ?? fltPolicy();
  const row = await loadResourceRow(db, input.resourceId);
  if (!row) return null;
  if (input.tenantIds && input.tenantIds.length && !input.tenantIds.includes(row.tenant_id)) return null;
  const state = computeAttestationState(row, now, policy);
  const limit = Math.min(Math.max(Number(input.historyLimit ?? 20) || 20, 1), 100);
  const history = await db.query(
    `SELECT * FROM flt_resource_attestation WHERE resource_id=$1 ORDER BY created_at DESC LIMIT $2`,
    [input.resourceId, limit],
  );
  const expires = row.attestation_expires_at ? new Date(row.attestation_expires_at).getTime() : NaN;
  const latestPass = history.rows.find((entry) => entry.result === 'PASS');
  return {
    resourceId: row.resource_id,
    tenantId: row.tenant_id,
    policy: {
      ttlSeconds: policy.attestationTtlSeconds,
      renewAheadSeconds: policy.renewAheadSeconds,
      heartbeatIntervalSeconds: policy.heartbeatIntervalSeconds,
    },
    attestation: {
      digest: row.attestation_digest ?? null,
      state,
      version: Number(row.attestation_version ?? 0),
      attestedAt: toIso(row.attested_at),
      expiresAt: toIso(row.attestation_expires_at),
      nextDueAt: toIso(row.attestation_expires_at),
      remainingSeconds: Number.isFinite(expires) ? Math.max(0, Math.floor((expires - now.getTime()) / 1000)) : null,
      challenge: latestPass?.challenge_id ?? null,
      complianceClaims: Array.isArray(row.compliance_claims) ? row.compliance_claims : [],
      complianceMode: 'informational',
    },
    history: history.rows.map((entry) => ({
      attestationId: entry.attestation_id,
      at: toIso(entry.created_at),
      result: entry.result,
      digest: entry.digest,
      attestedAt: toIso(entry.attested_at),
      expiresAt: toIso(entry.expires_at),
      version: Number(entry.attestation_version),
      challengeId: entry.challenge_id,
      errorClass: entry.error_class,
      errorCode: entry.error_code,
      note: entry.result === 'FAIL' ? '失败不延长有效期' : null,
    })),
    asOf: now.toISOString(),
  };
}

export interface AccessEventParams {
  tenantIds: string[] | null;
  decision?: string | null;
  resourceId?: string | null;
  statusAtTime?: string | null;
  reasonCode?: string | null;
  requestId?: string | null;
  from?: string | null;
  to?: string | null;
  limit?: number;
  cursor?: string | null;
  now?: Date;
}

export async function listResourceAccessEvents(db: Queryable, params: AccessEventParams): Promise<Record<string, any>> {
  const now = params.now ?? new Date();
  const limit = Math.min(Math.max(Number(params.limit ?? 50) || 50, 1), 200);
  const args: unknown[] = [];
  let sql = 'SELECT * FROM flt_resource_access_event WHERE 1=1';
  if (params.tenantIds && params.tenantIds.length) {
    args.push(params.tenantIds); sql += ` AND tenant_id = ANY($${args.length}::text[])`;
  }
  if (params.decision) {
    const decision = String(params.decision).toUpperCase();
    if (!['ALLOW', 'ALLOW_EMPTY', 'DENY'].includes(decision)) throw fail(400, 'FLT_FILTER_INVALID', 'decision must be ALLOW|ALLOW_EMPTY|DENY');
    args.push(decision); sql += ` AND decision=$${args.length}`;
  }
  if (params.resourceId) { args.push(params.resourceId); sql += ` AND resource_id=$${args.length}`; }
  if (params.statusAtTime) { args.push(String(params.statusAtTime).toUpperCase()); sql += ` AND status_at_time=$${args.length}`; }
  if (params.reasonCode) { args.push(params.reasonCode); sql += ` AND reason_code=$${args.length}`; }
  if (params.requestId) { args.push(params.requestId); sql += ` AND request_id=$${args.length}`; }
  const to = params.to ? new Date(params.to) : now;
  if (!Number.isFinite(to.getTime())) throw fail(400, 'FLT_FILTER_INVALID', 'to must be a valid timestamp');
  const from = params.from ? new Date(params.from) : new Date(to.getTime() - 7 * 24 * 3600 * 1000);
  if (!Number.isFinite(from.getTime())) throw fail(400, 'FLT_FILTER_INVALID', 'from must be a valid timestamp');
  if (from.getTime() > to.getTime()) throw fail(400, 'FLT_FILTER_INVALID', 'from must be before to');
  if (to.getTime() - from.getTime() > 90 * 24 * 3600 * 1000) {
    throw fail(400, 'FLT_AUDIT_RANGE_TOO_WIDE', 'resource access event range must not exceed 90 days');
  }
  args.push(from, to); sql += ` AND occurred_at >= $${args.length - 1} AND occurred_at <= $${args.length}`;
  if (params.cursor) {
    const cursorTime = new Date(params.cursor);
    if (!Number.isFinite(cursorTime.getTime())) throw fail(400, 'FLT_FILTER_INVALID', 'cursor must be an ISO timestamp');
    args.push(cursorTime); sql += ` AND occurred_at < $${args.length}`;
  }
  sql += ' ORDER BY occurred_at DESC, event_id DESC LIMIT ' + (limit + 1);
  const { rows } = await db.query(sql, args);
  const page = rows.slice(0, limit);
  return {
    items: page.map((row) => ({
      eventId: row.event_id,
      occurredAt: toIso(row.occurred_at),
      resourceId: row.resource_id,
      tenantId: row.tenant_id,
      statusAtTime: row.status_at_time,
      action: row.action,
      decision: row.decision,
      reasonCode: row.reason_code,
      httpStatus: row.http_status,
      retryable: row.retryable,
      requestId: row.request_id,
      auditRef: row.event_id,
    })),
    nextCursor: rows.length > limit ? toIso(page[page.length - 1]?.occurred_at) : null,
    asOf: now.toISOString(),
  };
}

// ==================== 路由 ====================

function sendFailure(req: FastifyRequest, reply: FastifyReply, error: unknown) {
  const requestId = mediaTypeRequestId(req);
  if (isFltFailure(error)) {
    return reply.code(error.status).send({
      error: {
        code: error.code,
        message: error.message,
        ...(requestId ? { requestId } : {}),
        ...(error.details === undefined ? {} : { details: error.details }),
        ...(error.retryable === undefined ? {} : { retryable: error.retryable }),
      },
    });
  }
  return reply.code(500).send({
    error: {
      code: 'FLT_RESOURCE_INTERNAL',
      message: error instanceof Error ? error.message : String(error),
      ...(requestId ? { requestId } : {}),
    },
  });
}

const wrap = (handler: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
  async (req: FastifyRequest, reply: FastifyReply) => {
    try { return await handler(req, reply); } catch (error) { return sendFailure(req, reply, error); }
  };

function parseList(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const items = String(value).split(',').map((item) => item.trim()).filter(Boolean);
  return items.length ? items : undefined;
}

function parseBooleanFlag(value: unknown): boolean {
  return String(value ?? '').toLowerCase() === 'true';
}

async function validateEnrollmentToken(pool: Pool, token: unknown, tenantId: string, nodeId: string): Promise<void> {
  const header = Array.isArray(token) ? token[0] : token;
  if (typeof header !== 'string' || !header.trim()) return; // mTLS 节点身份为权威；token 作为可选第二因子（契约 §4.3 与 R-20 存在口径差异）。
  const { rows } = await pool.query('SELECT * FROM enrollment_tokens WHERE token=$1', [header.trim()]);
  const row = rows[0];
  if (!row) throw fail(401, 'SHR_TOKEN_INVALID', 'enrollment token is invalid');
  if (new Date(row.expires_at).getTime() < Date.now()) throw fail(401, 'SHR_TOKEN_INVALID', 'enrollment token expired');
  if (row.tenant_id !== tenantId) throw fail(403, 'SHR_TENANT_MISMATCH', 'enrollment token belongs to another tenant');
  if (row.node_id && row.node_id !== nodeId) throw fail(401, 'SHR_TOKEN_INVALID', 'enrollment token is bound to another node');
  if (!row.used) await pool.query('UPDATE enrollment_tokens SET used=true, node_id=$2 WHERE token=$1 AND used=false', [row.token, nodeId]);
}

export function registerFltDshResources(app: FastifyInstance, pool: Pool) {
  // R-20 注册挑战（两阶段；解决 §4.3「同一请求既提交又接收 nonce」的矛盾）
  app.post('/api/v1/market/dsh/resources/register/challenge', wrap(async (req) => {
    const auth = requireNodeOrPermission(req, 'dsh.resource.register', REGISTER_ROLES);
    const body = (req.body ?? {}) as any;
    const nodeId = body.nodeId ?? auth.nodeId;
    if (auth.nodeId && body.nodeId && body.nodeId !== auth.nodeId) throw fail(403, 'NODE_OBJECT_ACCESS_DENIED', 'node can only register its own DSHResource');
    if (!nodeId) throw fail(400, 'NODE_ID_REQUIRED', 'nodeId is required');
    const tenantId = resolveWriteTenant(req, body.tenantId);
    if (!body.runtimeInstanceId) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'runtimeInstanceId is required');
    await validateEnrollmentToken(pool, req.headers['x-enrollment-token'], tenantId, String(nodeId));
    return createRegistrationChallenge(pool, {
      tenantId, nodeId: String(nodeId), runtimeInstanceId: String(body.runtimeInstanceId), nodePublicKey: body.nodePublicKey,
    });
  }));

  // R-01 资源注册
  app.post('/api/v1/market/dsh/resources/register', wrap(async (req) => {
    const auth = requireNodeOrPermission(req, 'dsh.resource.register', REGISTER_ROLES);
    const body = (req.body ?? {}) as any;
    const nodeId = body.nodeId ?? auth.nodeId;
    if (auth.nodeId && body.nodeId && body.nodeId !== auth.nodeId) throw fail(403, 'NODE_OBJECT_ACCESS_DENIED', 'node can only register its own DSHResource');
    if (!nodeId) throw fail(400, 'NODE_ID_REQUIRED', 'nodeId is required');
    if (!body.runtimeInstanceId) throw fail(400, 'FLT_RESOURCE_VALIDATION_FAILED', 'runtimeInstanceId is required');
    const tenantId = resolveWriteTenant(req, body.tenantId);
    await validateEnrollmentToken(pool, req.headers['x-enrollment-token'], tenantId, String(nodeId));
    return registerDshResource(pool, {
      tenantId,
      nodeId: String(nodeId),
      runtimeInstanceId: String(body.runtimeInstanceId),
      displayName: body.displayName,
      fleetTags: body.fleetTags,
      runtime: body.runtime,
      nodePublicKey: body.nodePublicKey,
      challengeId: body.challengeId,
      signature: body.signature,
      resourceId: body.resourceId ?? null,
      complianceClaims: body.complianceClaims,
      capacity: body.capacity,
      certificateFingerprint: body.certificateFingerprint ?? auth.fingerprint ?? null,
    }, { actor: actorOf(req) });
  }));

  // R-21 复证/轮换挑战
  app.post('/api/v1/market/dsh/resources/:resourceId/attest/challenge', wrap(async (req) => {
    requireNodeOrPermission(req, 'dsh.resource.attest', ATTEST_ROLES);
    const body = (req.body ?? {}) as any;
    const resourceId = String((req.params as any).resourceId);
    const tenantId = resolveWriteTenant(req, body.tenantId);
    return createAttestationChallenge(pool, {
      tenantId, resourceId, purpose: body.purpose ?? 'ATTEST', newNodePublicKey: body.newNodePublicKey,
    });
  }));

  // R-02 复证
  app.post('/api/v1/market/dsh/resources/:resourceId/attest', wrap(async (req) => {
    requireNodeOrPermission(req, 'dsh.resource.attest', ATTEST_ROLES);
    const body = (req.body ?? {}) as any;
    const resourceId = String((req.params as any).resourceId);
    const tenantId = resolveWriteTenant(req, body.tenantId);
    return attestDshResource(pool, {
      tenantId, resourceId, challengeId: body.challengeId, signature: body.signature,
      runtime: body.runtime, capacity: body.capacity, complianceClaims: body.complianceClaims,
      attestationDigest: body.attestationDigest ?? null,
    }, { actor: actorOf(req) });
  }));

  // R-03 心跳 v2（additive；旧节点仍可走 /runtime-instances/{id}/heartbeat）
  app.post('/api/v1/market/dsh/resources/:resourceId/heartbeat', wrap(async (req) => {
    const auth = requireNodeOrPermission(req, 'dsh.resource.heartbeat', ATTEST_ROLES);
    const body = (req.body ?? {}) as any;
    const resourceId = String((req.params as any).resourceId);
    const tenantId = resolveWriteTenant(req, body.tenantId);
    return heartbeatDshResource(pool, {
      tenantId, resourceId, nodeId: auth.nodeId ?? null,
      attestationDigest: body.attestationDigest ?? null, runtimeVersion: body.runtimeVersion ?? null,
      capacity: body.capacity, assignments: body.assignments, sessionLeases: body.sessionLeases,
      observedAt: body.observedAt ?? null, sequence: body.sequence ?? null,
    });
  }));

  // R-04 证明查询（管理面；敏感读审计）
  app.get('/api/v1/market/dsh/resources/:resourceId/attestation', wrap(async (req) => {
    const auth = requireServiceOrUser(req, 'mkt.resource.read', READ_ROLES);
    const resourceId = String((req.params as any).resourceId);
    const tenantIds = resolveReadTenantScope(req, (req.query as any)?.tenantId);
    const view = await listResourceAttestation(pool, { resourceId, tenantIds });
    if (!view) throw fail(404, 'FLT_RESOURCE_NOT_FOUND', 'resource not found');
    await writeAuthzLog(pool, {
      actor: auth.userId ?? (auth.serviceId ? `service.${auth.serviceId}` : 'unknown'),
      // D-07：敏感读也写 canonical Action（mkt.resource.read），不再写事件标签。
      resource: `dsh_resource:${resourceId}`, action: 'mkt.resource.read', allowed: true, tenantId: view.tenantId,
    });
    return view;
  }));

  // R-05 暂停（吊销请求由 SEC 模块的 202 路由负责，审批通过后调用 applyApprovedResourceRevocation）
  app.post('/api/v1/market/dsh/resources/:resourceId/suspend', wrap(async (req) => {
    const auth = requireUserPermission(req, 'mkt.resource.suspend', MANAGE_ROLES);
    const body = (req.body ?? {}) as any;
    const resourceId = String((req.params as any).resourceId);
    const tenantId = resolveWriteTenant(req, body.tenantId);
    return suspendDshResource(pool, {
      tenantId, resourceId, reason: body.reason, reasonClass: body.reasonClass,
      securityIncidentId: body.securityIncidentId ?? null,
      expectedRevision: body.expectedRevision ?? (req.headers['if-match'] ? Number(String(req.headers['if-match']).replace(/[^0-9]/g, '')) : null),
      actor: auth.userId ?? 'unknown',
    });
  }));

  // R-09 资源列表（管理面全量；含 PENDING/SUSPENDED/REVOKED）
  app.get('/api/v1/market/dsh/resources', wrap(async (req) => {
    requireServiceOrUser(req, 'mkt.resource.read', READ_ROLES);
    const query = (req.query ?? {}) as any;
    const tenantIds = resolveReadTenantScope(req, query.tenantId);
    return listDshResources(pool, {
      tenantIds,
      status: parseList(query.status),
      attestation: query.attestation ?? null,
      health: query.health ?? null,
      tag: parseList(query.tag),
      runtimeVersion: query.runtimeVersion ?? null,
      q: query.q ?? null,
      legacyInstance: parseBooleanFlag(query.legacyInstance),
      limit: query.limit ? Number(query.limit) : undefined,
      cursor: query.cursor ?? null,
      includeSummary: query.include === 'summary',
    });
  }));

  // R-10 资源详情（ETag/CAS 投影；304）
  app.get('/api/v1/market/dsh/resources/:resourceId', wrap(async (req, reply) => {
    requireServiceOrUser(req, 'mkt.resource.read', READ_ROLES);
    const resourceId = String((req.params as any).resourceId);
    const tenantIds = resolveReadTenantScope(req, (req.query as any)?.tenantId);
    const detail = await getDshResourceDetail(pool, { resourceId, tenantIds });
    if (!detail) throw fail(404, 'FLT_RESOURCE_NOT_FOUND', 'resource not found');
    const etag = `"res-${detail.revision}"`;
    if (req.headers['if-none-match'] === etag) {
      return reply.code(304).header('ETag', etag).send();
    }
    return reply.header('ETag', etag).send(detail);
  }));

  // R-19 门禁事件（append-only）
  app.get('/api/v1/market/dsh/resource-access-events', wrap(async (req) => {
    requireServiceOrUser(req, 'mkt.resource.read', READ_ROLES);
    const query = (req.query ?? {}) as any;
    const tenantIds = resolveReadTenantScope(req, query.tenantId);
    return listResourceAccessEvents(pool, {
      tenantIds,
      decision: query.decision ?? null,
      resourceId: query.resourceId ?? null,
      statusAtTime: query.statusAtTime ?? null,
      reasonCode: query.reasonCode ?? null,
      requestId: query.requestId ?? null,
      from: query.from ?? null,
      to: query.to ?? null,
      limit: query.limit ? Number(query.limit) : undefined,
      cursor: query.cursor ?? null,
    });
  }));
}
