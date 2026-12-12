/**
 * TC-P1-IMPL-SEC-01：SEC 审批接口（一期）。
 *
 * 依据：.tasks/review/EAAGP-004-v2/architect/contract-rework/sec-approval-api-contract.md（下称「契约」）、
 *   approvals-schema-migration.md、approval-migration-order.md；SEC 方案 plan-TC-P1-IMPL-SEC-01.md 与 Manager / li 定案
 *   （Q-01～Q-13，2026-11-14）。凡与契约字面不同之处，均以定案为准，并在交付报告中登记。
 *
 * 一期范围：
 *   - 进程内 createApproval(tx, ctx, input)（主路径；MKT 与 SEC 同一 DSH 运行时、同一 PG，不走 HTTP 自调用，契约 :287-288）；
 *   - HTTP POST /api/v1/approvals（只放行 serviceId==='sec'，契约 :56「浏览器不得直连创建 API」；不新增 mkt 服务身份）；
 *   - GET 列表 / 详情（读权限点 sec.approval.read；GET 不写库，超期 PENDING 只在响应中投影为 EXPIRED，Q-09）；
 *   - POST decision-nonce / decide / withdraw（withdraw 由 SEC_APPROVAL_WITHDRAW_ENABLED 控制，默认关；
 *     打开后按契约勘误 E-12-4a 方案 B：申请人本人撤回，或同租户内持有 mkt.*.manage 的真人经 MKT 代撤，审计记操作人与申请人）；
 *   - POST /api/v1/approvals/expiry/sweep（部署方每 60s 调用；进程内不起定时器，写法沿用 RUN-01 task-run-offline-sweep.ts）；
 *   - 进程内 invalidateApproval / getApprovalForSubject（供 MKT 后续卡调用）。
 * 一期不做（Q-10）：激活回执与 RECEIPT_LOST、legacy approval 桥接与双写、独立审计表 sec_audit_event（审计写 authz_log）、批量撤权。
 *
 * 文件划分（契约勘误 E-8）：枚举、kind 注册表、payload 校验器、approvalPayloadHash 在 sec-approval-kinds.ts（无 SQL）；
 *   服务函数、路由与 sweep 端点在本文件。本模块从本文件再导出 sec-approval-kinds.ts 的全部符号。
 * 边界：approvals / approval_decisions / approval_nonce 的写 SQL 只允许出现在 sec-approvals.ts / sec-approval-kinds.ts
 *   （「MKT 不直接写 SEC 表」，usage-grant-contract.md:200；E-8 白名单精确到这两个文件；由 test/sec-approvals-boundary.test.mjs 机读校验）。
 *
 * 审计口径（与 POST /policy 一致；reconcile §15.1 第 3 条）：
 *   - 放行审计与业务写入同一事务；审计写失败整体回滚，503 AUTHZ_AUDIT_UNAVAILABLE；
 *   - 拒绝审计在事务外写，写失败不吞掉原拒绝码；
 *   - 拿不到事务连接（pool.connect 失败）按审计不可用 fail-closed：503 AUTHZ_AUDIT_UNAVAILABLE。
 * AUTH_DISABLED 口径：跳过身份类型与角色检查；租户成员资格检查随 fleet-auth.ts（:33、:57）一并跳过（dev 身份没有 tenantIds）；
 *   SoD、nonce、payloadHash、过期、审计与 fail-closed 照常生效。生产禁止启用 AUTH_DISABLED。
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { enqueueOutbox } from './outbox.js';
import { boundaryErrorCode } from './error-codes.js';
import { singleTenant, tenantScope } from './fleet-auth.js';
import { samePrincipal } from './sec-resource-revocation.js';
import {
  ACTIVATION_STATE, APPROVAL_KIND, APPROVAL_STATUS, APPROVAL_STATUS_LEGACY_MAP, APPROVAL_STATUS_READ_ONLY_LEGACY, APPROVAL_KINDS, ApprovalError, approvalFail, SEC_APPROVAL_ACTIONS, SEC_APPROVAL_ADMIN_ROLES, SEC_APPROVAL_FOUR_EYES_COUNT, anyApproverRoles, approvalKind, approvalPayloadHash, approvalStatusStorageValues, coarseReaderRoles, isApprovalError, isNonEmptyString, isObj, normalizeApprovalPayload, normalizeApprovalStatus,
  type ApprovalKindDefinition, type ApprovalStatus, type Obj,
} from './sec-approval-kinds.js';
export * from './sec-approval-kinds.js';

const fail = approvalFail;

// ============================ 可配置常量（Q-12） ============================

/** 缺省决策窗口 24h；可由环境变量 SEC_APPROVAL_DEFAULT_EXPIRY_MS 覆盖。 */
export const SEC_APPROVAL_DEFAULT_EXPIRY_MS = 24 * 60 * 60 * 1000;
/** nonce 有效期上限 5min；可由环境变量 SEC_APPROVAL_NONCE_TTL_MS 覆盖。 */
export const SEC_APPROVAL_NONCE_TTL_MS = 5 * 60 * 1000;
/** 创建时 expiresAt 至少晚于 now 的时钟偏差（≤60s）。 */
export const SEC_APPROVAL_CLOCK_SKEW_MS = 60 * 1000;
/** 同一 (approvalId, approver) 允许并存的未消费 nonce 上限。 */
export const SEC_APPROVAL_MAX_OPEN_NONCES = 3;
/** payload 大小上限 256 KiB。 */
export const SEC_APPROVAL_MAX_PAYLOAD_BYTES = 256 * 1024;
export const SEC_APPROVAL_LIST_DEFAULT_LIMIT = 50;
export const SEC_APPROVAL_LIST_MAX_LIMIT = 200;
/** sweep 每批上限（沿用 RUN-01）。 */
export const SEC_APPROVAL_SWEEP_BATCH_LIMIT = 200;
/** REJECT 理由最短长度。 */
export const SEC_APPROVAL_REJECT_REASON_MIN = 4;

const envMs = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
export const defaultExpiryMs = () => envMs('SEC_APPROVAL_DEFAULT_EXPIRY_MS', SEC_APPROVAL_DEFAULT_EXPIRY_MS);
export const nonceTtlMs = () => envMs('SEC_APPROVAL_NONCE_TTL_MS', SEC_APPROVAL_NONCE_TTL_MS);
/** 撤回开关 sec.approval.withdraw，默认关。 */
export const withdrawEnabled = () => process.env.SEC_APPROVAL_WITHDRAW_ENABLED === 'true';
/**
 * E-12-4a 方案 B：撤回开关打开后，同租户内持有 `mkt.*.manage` 的人可经 MKT 代申请人撤回。
 * 只匹配单段通配 `mkt.<domain>.manage`（如 mkt.grant.manage / mkt.automation.manage / mkt.pool.manage），
 * 不接受 mkt.grant.read 之类的读权限，也不接受无 domain 的 mkt.manage。
 */
export const WITHDRAW_DELEGATE_PERMISSION_PATTERN = /^mkt\.[a-z0-9][a-z0-9_-]*\.manage$/i;

/**
 * 过期 sweep 端点调用角色（Q-09；契约勘误 E-11 :744）。暂定 admin / automation-operator，li 仍在确认；
 * 改动只改这一处，测试引用本常量。与 RUN-01 OFFLINE_SWEEP_ROLES（task-run-offline-sweep.ts）同值但不共用，避免跨模块耦合。
 */
export const APPROVAL_SWEEP_ROLES: readonly string[] = Object.freeze(['admin', 'automation-operator']);
export const SEC_APPROVALS_PATH = '/api/v1/approvals';
export const SEC_APPROVAL_SWEEP_PATH = '/api/v1/approvals/expiry/sweep';

// ============================ 身份 / 审计工具 ============================

type Auth = {
  userId?: string; roles?: string[]; tenantIds?: string[]; defaultTenantId?: string | null; permissions?: string[];
  serviceId?: string; serviceTenantId?: string; nodeId?: string; tenantId?: string; nodeEnrollment?: boolean;
};
const authDisabled = () => process.env.AUTH_DISABLED === 'true';
const authOf = (req: FastifyRequest): Auth => ((req as any).auth ?? {}) as Auth;
const roleSet = (auth: Auth) => new Set((Array.isArray(auth.roles) ? auth.roles : []).map((r) => String(r).trim().toLowerCase()));
const hasAnyRole = (auth: Auth, roles: readonly string[]) => { const set = roleSet(auth); return roles.some((r) => set.has(r)); };
const hasPermission = (auth: Auth, permission: string | null) => Boolean(permission) && Array.isArray(auth.permissions) && auth.permissions.includes(permission!);
const actorOf = (auth: Auth) => String(auth.userId ?? (auth.serviceId ? `service:${auth.serviceId}` : auth.nodeId ? `node:${auth.nodeId}` : 'anonymous'));
const requestIdOf = (req: FastifyRequest) => String((req as any).id ?? 'approval');

// ============================ E-12-4a 撤回鉴权（方案 B） ============================

/** 代撤只允许真人用户；节点、服务身份只能撤回自己作为申请人的审批。 */
const isHumanUser = (auth: Auth) => Boolean(auth.userId) && !auth.serviceId && !auth.nodeId && !auth.nodeEnrollment;

/** 返回调用者持有的第一个 `mkt.*.manage` 权限串（大小写不敏感，原样返回）；没有则 null。 */
export function delegatedWithdrawPermission(auth: Pick<Auth, 'permissions'>): string | null {
  const permissions = Array.isArray(auth.permissions) ? auth.permissions : [];
  const found = permissions.find((p) => typeof p === 'string' && WITHDRAW_DELEGATE_PERMISSION_PATTERN.test(p.trim()));
  return found ? found.trim() : null;
}

/** 同租户判断；AUTH_DISABLED 与 E-12-1 一致跳过租户成员资格比较（权限点仍须满足）。 */
function sameTenantOf(auth: Auth, tenantId: string): boolean {
  if (authDisabled()) return true;
  return Array.isArray(auth.tenantIds) && auth.tenantIds.includes(tenantId);
}

interface WithdrawAuthorization { mode: 'SELF' | 'DELEGATED'; permission: string | null }

/**
 * E-12-4a：申请人本人可撤回；否则须为同租户内持有 `mkt.*.manage` 的真人用户（代撤）。
 * 返回 null 表示无权撤回；调用方统一回 403，避免泄露对象细节（跨租户已由 preRead 一律 404）。
 */
function authorizeWithdraw(auth: Auth, row: any): WithdrawAuthorization | null {
  if (samePrincipal(row.requester_principal_id, actorOf(auth))) return { mode: 'SELF', permission: null };
  if (!isHumanUser(auth) || !sameTenantOf(auth, row.tenant_id)) return null;
  const permission = delegatedWithdrawPermission(auth);
  return permission ? { mode: 'DELEGATED', permission } : null;
}

const AUTHZ_LOG_INSERT = 'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)';
type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

interface AuditEntry { actor: string; resource: string; action: string; requestId: string; reason: string; dataScope?: Record<string, unknown> }

function auditRow(entry: AuditEntry, allowed: boolean) {
  return [entry.actor, entry.resource, entry.action, JSON.stringify({ requestId: entry.requestId, reason: entry.reason, dataScope: entry.dataScope ?? {} }), allowed];
}

/** 放行审计：与业务写入同一事务；失败抛 503 AUTHZ_AUDIT_UNAVAILABLE（调用方必须回滚）。 */
async function auditAllow(tx: Db, entry: AuditEntry): Promise<void> {
  try {
    await tx.query(AUTHZ_LOG_INSERT, auditRow(entry, true));
  } catch {
    throw fail(503, 'AUTHZ_AUDIT_UNAVAILABLE', 'audit persistence failed; approval change rolled back');
  }
}

/** 拒绝审计：事务外写；写失败不吞掉原拒绝码。 */
async function auditDeny(pool: Db | undefined, entry: AuditEntry): Promise<void> {
  if (!pool) return;
  await pool.query(AUTHZ_LOG_INSERT, auditRow(entry, false)).catch(() => {});
}

const newId = (prefix: string) => `${prefix}.${Date.now().toString(36)}.${randomUUID().replace(/-/g, '').slice(0, 16)}`;
const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');
const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : value == null ? null : new Date(String(value)).toISOString());
const ms = (value: unknown) => (value instanceof Date ? value.getTime() : new Date(String(value)).getTime());

/**
 * 读路径投影（Q-09 + D-02）：超期 PENDING 显示为 EXPIRED，不写库；
 * 其余状态按目标词表归一（历史 INVALIDATED→STALE、WITHDRAWN→REVOKED，UNKNOWN 原样隔离）。
 */
export function projectedStatus(row: { status: string; expires_at: unknown }, now: Date = new Date()): string {
  if (row.status === 'PENDING' && row.expires_at != null && ms(row.expires_at) <= now.getTime()) return 'EXPIRED';
  return normalizeApprovalStatus(row.status) ?? row.status;
}

/**
 * 生效审批人数（四眼兼容）：
 *   - 库内已存合法计数（历史 1 或新写 2）原样使用，历史 count=1 行不会被追溯改成 2；
 *   - 缺失／损坏值回落到该 kind 的当前配置（grant／listing=2），而不是 1，避免把坏数据当成"一票即过"。
 */
export function requiredApproverCountOf(row: { required_approver_count?: unknown; approval_type?: unknown }): number {
  const stored = Number(row?.required_approver_count);
  if (Number.isInteger(stored) && stored >= 1) return stored;
  const kind = typeof row?.approval_type === 'string' ? approvalKind(row.approval_type) : null;
  return kind?.requiredApproverCount ?? 1;
}

/** 已投 APPROVE 的**不同主体**数（trim + 小写归一）。四眼以它为准，不以 approvals_received 自增为准。 */
export async function distinctApproverCount(db: Db, approvalId: string): Promise<number> {
  const { rows } = await db.query(
    `SELECT count(DISTINCT lower(btrim(approver_id)))::int AS n
       FROM approval_decisions
      WHERE approval_id=$1 AND decision='APPROVE' AND approver_id IS NOT NULL`,
    [approvalId],
  );
  return Number(rows[0]?.n ?? 0);
}

function summary(row: any, now = new Date()) {
  const requiredApproverCount = requiredApproverCountOf(row);
  const approvalsReceived = Number(row.approvals_received ?? 0);
  return {
    approvalId: row.id,
    tenantId: row.tenant_id,
    kind: row.approval_type,
    subjectType: row.subject_type ?? null,
    subjectRef: row.subject_ref ?? null,
    status: projectedStatus(row, now),
    activationState: row.activation_state ?? 'N/A',
    requester: { principalId: row.requester_principal_id ?? null, ...(isObj(row.requester_json) ? row.requester_json : {}) },
    payloadHashExpected: row.payload_hash ?? null,
    requiredApproverCount,
    approvalsReceived,
    approvalsRemaining: Math.max(requiredApproverCount - approvalsReceived, 0),
    policyVersion: row.policy_version ?? null,
    expiresAt: iso(row.expires_at),
    createdAt: iso(row.created_at),
    decidedAt: iso(row.decided_at),
  };
}

// ============================ 进程内：createApproval（Q-04 主路径） ============================

export interface ApprovalCallerContext {
  /** 服务端身份上下文生成的申请人主体（不接受客户端自报）。 */
  principalId: string;
  /** 调用者可见租户；'ANY' 只用于 AUTH_DISABLED 开发模式。 */
  tenantIds: string[] | 'ANY';
  requestId?: string;
  source?: string;
  /** 申请人展示快照（displayName / orgPositionIds），写入 requester_json。 */
  requesterJson?: Record<string, unknown>;
  /** 拒绝审计用的连接池（不写入调用方事务，避免随回滚丢失）。缺省则不写拒绝审计。 */
  auditPool?: Pick<Pool, 'query'>;
  now?: Date;
}

export interface CreateApprovalInput {
  kind: string;
  tenantId: string;
  subjectType: string;
  subjectRef: string;
  payload: Record<string, unknown>;
  payloadHash?: string | null;
  policyVersion?: string | null;
  expiresAt?: string | null;
  idempotencyKey?: string | null;
  requester?: { principalId?: string } | null;
}

export interface CreateApprovalResult {
  approvalId: string;
  kind: string;
  status: ApprovalStatus;
  activationState: string;
  payloadHash: string;
  payloadHashExpected: string;
  expiresAt: string;
  createdAt: string;
  idempotentReplay: boolean;
}

/** 由 Fastify 请求的认证上下文构造进程内调用 ctx（MKT 接线时使用）。 */
export function approvalContextFromRequest(req: FastifyRequest, pool?: Pick<Pool, 'query'>): ApprovalCallerContext {
  const auth = authOf(req);
  const principalId = auth.userId ?? (auth.serviceId ? `service:${auth.serviceId}` : '');
  const tenantIds: string[] | 'ANY' = authDisabled() ? 'ANY'
    : auth.serviceId ? [auth.serviceTenantId ?? process.env.SERVICE_TENANT_ID ?? 'default']
      : Array.isArray(auth.tenantIds) ? auth.tenantIds : [];
  return { principalId, tenantIds, requestId: requestIdOf(req), source: auth.serviceId ? `service:${auth.serviceId}` : 'user', auditPool: pool };
}

const inTenants = (tenants: string[] | 'ANY', tenantId: string) => tenants === 'ANY' || tenants.includes(tenantId);

/**
 * 进程内创建审批（契约 §5.3）。必须在调用方事务 tx 内调用；本函数不做 BEGIN/COMMIT/ROLLBACK。
 * 失败抛 ApprovalError，调用方必须 ROLLBACK。幂等冲突用 ON CONFLICT DO NOTHING 识别，不在调用方事务里抛 23505。
 */
export async function createApproval(tx: Pick<PoolClient, 'query'>, ctx: ApprovalCallerContext, input: CreateApprovalInput): Promise<CreateApprovalResult> {
  const now = ctx?.now ?? new Date();
  const kindName = typeof input?.kind === 'string' ? input.kind : '';
  const tenantId = typeof input?.tenantId === 'string' ? input.tenantId.trim() : '';
  const subjectRef = typeof input?.subjectRef === 'string' ? input.subjectRef.trim() : '';
  const entry: AuditEntry = {
    actor: ctx?.principalId || 'anonymous', resource: `approval:${kindName || 'unknown'}:${subjectRef || 'unknown'}`,
    action: SEC_APPROVAL_ACTIONS.request, requestId: ctx?.requestId ?? 'approval', reason: 'APPROVAL_CREATED',
    dataScope: { kind: kindName || null, tenantId: tenantId || null, subjectRef: subjectRef || null, source: ctx?.source ?? null },
  };
  try {
    if (!ctx || !isNonEmptyString(ctx.principalId)) throw fail(401, 'HUMAN_IDENTITY_REQUIRED', 'approval creation requires an authenticated principal');
    if (!tenantId) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'tenantId is required');
    if (!inTenants(ctx.tenantIds, tenantId)) throw fail(403, 'TENANT_ACCESS_DENIED', 'caller is not a member of the requested tenant');
    if (input.requester && input.requester.principalId !== undefined && !samePrincipal(input.requester.principalId, ctx.principalId)) {
      throw fail(403, 'AUTHZ_DENIED', 'requester must match the authenticated principal', undefined, 'REQUESTER_MISMATCH');
    }
    const def = approvalKind(kindName);
    if (!def) throw fail(400, 'APPROVAL_KIND_UNKNOWN', `unknown approval kind ${kindName || '(empty)'}`);
    if (def.status === 'DEPRECATED') throw fail(409, 'APPROVAL_KIND_DEPRECATED', `approval kind ${def.kind} is deprecated`);
    if (def.status !== 'REGISTERED') throw fail(403, 'ACTION_NOT_REGISTERED', `approval kind ${def.kind} is not registered`);
    if (input.subjectType !== def.subjectType) throw fail(400, 'APPROVAL_SUBJECT_INVALID', `subjectType must be ${def.subjectType}`);
    if (!subjectRef || !def.subjectRefPattern.test(subjectRef)) throw fail(400, 'APPROVAL_SUBJECT_INVALID', `subjectRef does not match ${def.subjectRefPattern}`);
    if (!isObj(input.payload)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'payload must be a JSON object');
    const rawSize = Buffer.byteLength(JSON.stringify(input.payload) ?? '', 'utf8');
    if (rawSize > SEC_APPROVAL_MAX_PAYLOAD_BYTES) throw fail(413, 'APPROVAL_PAYLOAD_TOO_LARGE', `payload exceeds ${SEC_APPROVAL_MAX_PAYLOAD_BYTES} bytes`);
    const payload = normalizeApprovalPayload(input.payload) as Obj;
    const errors = def.validatePayload(payload);
    if (payload.tenantId !== undefined && payload.tenantId !== tenantId) errors.push('payload.tenantId must equal tenantId');
    if (errors.length) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'payload does not match the kind schema', { errors });
    if (def.kind === 'package-release-approve' && payload.packageReleaseId !== subjectRef) {
      throw fail(400, 'APPROVAL_SUBJECT_INVALID', 'subjectRef must equal packageReleaseId');
    }
    const pre = def.preconditions?.(payload);
    if (pre) throw pre;
    const payloadHash = approvalPayloadHash(payload);
    if (input.payloadHash !== undefined && input.payloadHash !== null && input.payloadHash !== payloadHash) {
      throw fail(400, 'APPROVAL_PAYLOAD_HASH_MISMATCH', 'payloadHash does not match the server-side canonical hash', { expected: payloadHash });
    }
    let expiresAt: Date;
    if (input.expiresAt === undefined || input.expiresAt === null || input.expiresAt === '') {
      expiresAt = new Date(now.getTime() + defaultExpiryMs());
    } else {
      if (typeof input.expiresAt !== 'string' || Number.isNaN(Date.parse(input.expiresAt))) throw fail(400, 'APPROVAL_EXPIRES_INVALID', 'expiresAt must be an ISO-8601 timestamp');
      expiresAt = new Date(input.expiresAt);
      if (expiresAt.getTime() <= now.getTime() + SEC_APPROVAL_CLOCK_SKEW_MS) throw fail(409, 'APPROVAL_EXPIRED_WINDOW', 'expiresAt is already within the clock-skew window');
    }
    if (input.policyVersion !== undefined && input.policyVersion !== null && !isNonEmptyString(input.policyVersion)) {
      throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'policyVersion must be a non-empty string');
    }
    const idempotencyKey = input.idempotencyKey === undefined || input.idempotencyKey === null || input.idempotencyKey === '' ? null : String(input.idempotencyKey);

    const insertNew = async () => (await tx.query(
      `INSERT INTO approvals (id, tenant_id, approval_type, subject_type, subject_ref, payload, payload_hash, policy_version,
         status, activation_state, requester_principal_id, requester_json, required_approver_count, approvals_received,
         idempotency_key, expires_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING','N/A',$9,$10,$11,0,$12,$13,$14,$14)
       ON CONFLICT DO NOTHING RETURNING *`,
      [newId('apr'), tenantId, def.kind, def.subjectType, subjectRef, JSON.stringify(payload), payloadHash, input.policyVersion ?? null,
        ctx.principalId, JSON.stringify(ctx.requesterJson ?? {}), def.requiredApproverCount, idempotencyKey, expiresAt.toISOString(), now.toISOString()],
    )).rows[0];
    let row = await insertNew();
    let replay = false;
    // ARC-04 §3.2：命中「已超期但未被 sweep 的 PENDING」时，在调用方事务内惰性过期（CAS + 审计 + outbox，source=LAZY_CREATE），
    // 再重试一次 INSERT；不得把超期行当作 PENDING 重放返回。过期与新建随调用方事务一起提交。
    for (let attempt = 0; !row; attempt += 1) {
      let existing: any;
      if (idempotencyKey) {
        existing = (await tx.query('SELECT * FROM approvals WHERE tenant_id=$1 AND idempotency_key=$2', [tenantId, idempotencyKey])).rows[0];
        if (existing && (existing.approval_type !== def.kind || existing.subject_ref !== subjectRef || existing.payload_hash !== payloadHash)) {
          throw fail(409, 'IDEMPOTENT_CONFLICT', 'idempotencyKey was already used with a different request', { approvalId: existing.id });
        }
      }
      if (!existing) {
        existing = (await tx.query(
          `SELECT * FROM approvals WHERE tenant_id=$1 AND approval_type=$2 AND subject_ref=$3 AND payload_hash=$4
             AND status IN ('PENDING','APPROVED') ORDER BY created_at LIMIT 1`,
          [tenantId, def.kind, subjectRef, payloadHash],
        )).rows[0];
      }
      if (!existing) throw fail(409, 'IDEMPOTENT_CONFLICT', 'approval could not be created because of a concurrent conflicting request');
      if (attempt === 0 && existing.status === 'PENDING' && ms(existing.expires_at) <= now.getTime()) {
        await expireForCreate(tx, existing, entry, now);
        row = await insertNew();
        continue;
      }
      row = existing;
      replay = true;
    }
    if (!replay) {
      await auditAllow(tx, { ...entry, resource: `approval:${row.id}`,
        dataScope: { ...entry.dataScope, approvalId: row.id, payloadHash, policyVersion: row.policy_version ?? null, requester: ctx.principalId } });
      await enqueueOutbox(tx, 'approval', row.id, 'approval.created.v1', {
        approvalId: row.id, tenantId, kind: def.kind, subjectType: def.subjectType, subjectRef, payloadHash,
        status: 'PENDING', expiresAt: iso(row.expires_at), requester: ctx.principalId,
      });
    }
    return {
      approvalId: row.id, kind: row.approval_type, status: projectedStatus(row, now) as ApprovalStatus, activationState: row.activation_state ?? 'N/A',
      payloadHash: row.payload_hash, payloadHashExpected: row.payload_hash, expiresAt: iso(row.expires_at)!, createdAt: iso(row.created_at)!,
      idempotentReplay: replay,
    };
  } catch (error) {
    if (isApprovalError(error) && error.status !== 503 && !error.audited) {
      await auditDeny(ctx?.auditPool, { ...entry, reason: error.auditReason ?? error.code });
      error.audited = true;
    }
    throw error;
  }
}

/** createApproval 内的惰性过期（ARC-04 §3.2）：CAS 置 EXPIRED，写放行审计与 outbox approval.expired.v1（source=LAZY_CREATE）。 */
async function expireForCreate(tx: Pick<PoolClient, 'query'>, row: any, entry: AuditEntry, now: Date): Promise<void> {
  await tx.query("UPDATE approvals SET status='EXPIRED', updated_at=$2 WHERE id=$1 AND status='PENDING'", [row.id, now.toISOString()]);
  await auditAllow(tx, { ...entry, resource: `approval:${row.id}`, reason: 'APPROVAL_EXPIRED', dataScope: { kind: row.approval_type, source: 'LAZY_CREATE' } });
  await enqueueOutbox(tx, 'approval', row.id, 'approval.expired.v1', { approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref, source: 'LAZY_CREATE' });
}

// ============================ 进程内：invalidate / 查询 ============================

/**
 * 激活前参数变化：PENDING → STALE；APPROVED 且仍 ACTIVATION_PENDING → STALE + PARAM_CHANGED。
 * 在调用方事务 tx 内调用；已 STALE 的幂等返回。
 * D-02：一期 `INVALIDATED` 已按 li 2026-11-17 拍板迁移为 `STALE`（历史行由 migration-v34 回填）。
 */
export async function invalidateApproval(tx: Pick<PoolClient, 'query'>, ctx: ApprovalCallerContext, input: { approvalId: string; reason: string }) {
  const now = ctx.now ?? new Date();
  const row = (await tx.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE', [input?.approvalId])).rows[0];
  if (!row || !inTenants(ctx.tenantIds, row.tenant_id)) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
  if (!isNonEmptyString(input.reason)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'reason is required');
  if (normalizeApprovalStatus(row.status) === 'STALE') return { approvalId: row.id, status: normalizeApprovalStatus(row.status) ?? row.status, activationState: row.activation_state, idempotentReplay: true };
  const approvedBeforeActivation = row.status === 'APPROVED' && row.activation_state === 'ACTIVATION_PENDING';
  if (row.status !== 'PENDING' && !approvedBeforeActivation) throw fail(409, 'APPROVAL_NOT_PENDING', `status ${projectedStatus(row, now)} cannot be invalidated`);
  const activation = approvedBeforeActivation ? 'PARAM_CHANGED' : row.activation_state ?? 'N/A';
  const updated = (await tx.query(
    `UPDATE approvals SET status='STALE', activation_state=$2, invalid_reason=$3, updated_at=$4
      WHERE id=$1 AND status=$5 RETURNING *`,
    [row.id, activation, input.reason, now.toISOString(), row.status],
  )).rows[0];
  await auditAllow(tx, { actor: ctx.principalId, resource: `approval:${row.id}`, action: SEC_APPROVAL_ACTIONS.request, requestId: ctx.requestId ?? 'approval',
    reason: 'APPROVAL_INVALIDATED', dataScope: { kind: row.approval_type, before: projectedStatus(row, now), invalidReason: input.reason } });
  await enqueueOutbox(tx, 'approval', row.id, 'approval.invalidated.v1', {
    approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref, before: projectedStatus(row, now), reason: input.reason,
  });
  return { approvalId: row.id, status: updated.status, activationState: updated.activation_state, idempotentReplay: false };
}

/** 只读：某业务对象最新一条审批（MKT 接线用）。 */
export async function getApprovalForSubject(db: Db, tenantId: string, kind: string, subjectRef: string, now: Date = new Date()) {
  const { rows } = await db.query(
    'SELECT * FROM approvals WHERE tenant_id=$1 AND approval_type=$2 AND subject_ref=$3 ORDER BY created_at DESC, id DESC LIMIT 1',
    [tenantId, kind, subjectRef],
  );
  return rows[0] ? summary(rows[0], now) : null;
}

// ============================ 路由工具 ============================

/** fleet-auth deny() 抛的是普通对象 { status, code, message }，统一转成 ApprovalError。 */
const toApprovalError = (error: unknown): unknown => {
  if (isApprovalError(error)) return error;
  const status = Number((error as any)?.status);
  const code = (error as any)?.code;
  if (Number.isInteger(status) && status >= 400 && status < 500 && typeof code === 'string') return fail(status, code, String((error as any)?.message ?? code));
  return error;
};

function sendFailure(reply: FastifyReply, req: FastifyRequest, error: unknown) {
  if (isApprovalError(error)) {
    // D-04：对外错误码口径在 HTTP 边界统一投影（默认 legacy 兼容，SEC_ERROR_CODE_CONTRACT=target 时返回目标码）；
    // 审计侧仍写真实内部码，不受此处映射影响。
    const boundary = boundaryErrorCode(error.code);
    return reply.code(error.status).send({
      error: {
        code: boundary.code,
        message: error.message,
        requestId: requestIdOf(req),
        ...(boundary.legacyCode !== undefined ? { legacyCode: boundary.legacyCode } : {}),
        ...(boundary.targetCode !== undefined ? { targetCode: boundary.targetCode } : {}),
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    });
  }
  req.log?.error?.({ err: error, requestId: requestIdOf(req) }, 'sec approvals internal error');
  return reply.code(500).send({ error: { code: 'INTERNAL', message: 'internal error', requestId: requestIdOf(req) } });
}

async function connectOr503(pool: Pool): Promise<PoolClient> {
  try {
    return await pool.connect();
  } catch {
    throw fail(503, 'AUTHZ_AUDIT_UNAVAILABLE', 'audit persistence unavailable; approval not changed');
  }
}

/** 决策 / nonce：Q-05 第 1–3 步（HUMAN_ONLY → 401 → 至少一个审批角色，admin 也算）。AUTH_DISABLED 下跳过。 */
function requireDecider(auth: Auth): void {
  if (authDisabled()) return;
  if (auth.nodeId || auth.serviceId || auth.nodeEnrollment) throw fail(403, 'APPROVAL_DECIDE_HUMAN_ONLY', 'node or service principals cannot decide approvals');
  if (!auth.userId) throw fail(401, 'HUMAN_IDENTITY_REQUIRED', 'approval decision requires an authenticated user');
  const decideActions = Object.values(APPROVAL_KINDS).map((d) => d.decideAction).filter(Boolean) as string[];
  if (!hasAnyRole(auth, anyApproverRoles()) && !decideActions.some((a) => hasPermission(auth, a)) && !hasPermission(auth, SEC_APPROVAL_ACTIONS.decide)) {
    throw fail(403, 'AUTHZ_DENIED', 'an approver role is required');
  }
}

function canDecideKind(auth: Auth, def: ApprovalKindDefinition): boolean {
  if (def.status !== 'REGISTERED') return false;
  if (authDisabled()) return true;
  return hasAnyRole(auth, [...SEC_APPROVAL_ADMIN_ROLES, ...def.approverRoles]) || hasPermission(auth, def.decideAction) || hasPermission(auth, SEC_APPROVAL_ACTIONS.decide);
}

function requireKindDecider(auth: Auth, kind: string): ApprovalKindDefinition {
  const def = approvalKind(kind);
  if (!def || def.status !== 'REGISTERED') throw fail(403, 'ACTION_NOT_REGISTERED', `approval kind ${kind} is not open for decisions`);
  if (!canDecideKind(auth, def)) throw fail(403, 'AUTHZ_DENIED', `${def.decideAction} is required`);
  return def;
}

/** 读：sec 服务、admin、市场类审批角色或 sec.approval.read。rbr-release-approver 不因此获得粗读。 */
function requireReader(auth: Auth): void {
  if (authDisabled()) return;
  if (auth.nodeId || auth.nodeEnrollment) throw fail(403, 'AUTHZ_DENIED', 'node principals cannot read approvals');
  if (auth.serviceId) {
    if (auth.serviceId === 'sec') return;
    throw fail(403, 'AUTHZ_DENIED', `${SEC_APPROVAL_ACTIONS.read} is required`);
  }
  if (!auth.userId) throw fail(401, 'HUMAN_IDENTITY_REQUIRED', 'approval read requires an authenticated principal');
  if (!hasAnyRole(auth, coarseReaderRoles()) && !hasPermission(auth, SEC_APPROVAL_ACTIONS.read)) throw fail(403, 'AUTHZ_DENIED', `${SEC_APPROVAL_ACTIONS.read} is required`);
}

/** 调用者可见租户；null = 不限（仅 AUTH_DISABLED 且未带选择器）。Q-01b：审批对象租户必须在 tenantIds 里（admin 也一样）。 */
function visibleTenants(req: FastifyRequest, selector?: unknown): string[] | null {
  const requested = selector === '' || selector === null ? undefined : selector;
  if (authDisabled()) return typeof requested === 'string' && requested ? [requested] : null;
  return tenantScope(req, requested);
}

/** 无锁预读（Q-05 第 4 步）：不存在或跨租户一律 404，真实原因写入拒绝审计。 */
async function preRead(pool: Pool, req: FastifyRequest, approvalId: string): Promise<{ tenant_id: string; approval_type: string }> {
  const tenants = visibleTenants(req);
  const row = (await pool.query('SELECT tenant_id, approval_type FROM approvals WHERE id=$1', [approvalId])).rows[0];
  if (!row) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
  if (tenants && !tenants.includes(row.tenant_id)) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found', undefined, 'TENANT_ACCESS_DENIED');
  return row;
}

type Handler = (req: FastifyRequest, reply: FastifyReply, entry: AuditEntry) => Promise<unknown>;

/** 统一包装：所有 4xx 拒绝写事务外拒绝审计（写失败不吞掉原拒绝码）；503 不追加审计。 */
function route(pool: Pool, action: string, resourceOf: (req: FastifyRequest) => string, handler: Handler) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const entry: AuditEntry = { actor: actorOf(authOf(req)), resource: resourceOf(req), action, requestId: requestIdOf(req), reason: 'ALLOW', dataScope: {} };
    try {
      return await handler(req, reply, entry);
    } catch (raw) {
      const error = toApprovalError(raw);
      if (isApprovalError(error) && error.status >= 400 && error.status < 500 && !error.audited) {
        const extra = isObj(error.details) && typeof error.details.payloadHashResult === 'string' ? { payloadHashResult: error.details.payloadHashResult } : {};
        await auditDeny(pool, { ...entry, reason: error.auditReason ?? error.code, dataScope: { ...(entry.dataScope ?? {}), ...extra, code: error.code } });
      }
      return sendFailure(reply, req, error);
    }
  };
}

const approvalIdParam = (req: FastifyRequest) => String((req.params as any)?.approvalId ?? '');

// ============================ 决策 ============================

/** 输入层兼容旧值 approve/reject、approved/rejected（approvals-schema-migration.md §4.4）。 */
function normalizeDecision(value: unknown): 'APPROVE' | 'REJECT' | null {
  const v = typeof value === 'string' ? value.trim() : '';
  if (v === 'APPROVE' || v === 'approve' || v === 'approved') return 'APPROVE';
  if (v === 'REJECT' || v === 'reject' || v === 'rejected') return 'REJECT';
  return null;
}

function decisionResponse(row: any, decision: string, decidedAt: unknown, replay: boolean, progress: DecisionProgress) {
  const requiredApproverCount = progress.requiredApproverCount;
  const approvalsReceived = progress.approvalsReceived;
  const approvalsRemaining = Math.max(requiredApproverCount - approvalsReceived, 0);
  // 四眼进度码只描述"还差一票"的中间态；APPROVED / REJECTED / 一票制均不带。
  const secondApproverRequired = row.status === 'PENDING' && approvalsRemaining > 0 && requiredApproverCount >= SEC_APPROVAL_FOUR_EYES_COUNT;
  return {
    approvalId: row.id,
    status: row.status,
    decision,
    decidedAt: iso(decidedAt),
    activationState: row.activation_state ?? 'N/A',
    approvalsReceived,
    requiredApproverCount,
    approvalsRemaining,
    distinctApprovers: progress.distinctApprovers,
    secondApproverRequired,
    ...(secondApproverRequired ? { pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED' } : {}),
    effect: { kind: row.approval_type, subjectRef: row.subject_ref, next: row.status === 'APPROVED' ? row.activation_state : row.status, activationReceiptId: null },
    ...(replay ? { idempotentReplay: true } : {}),
  };
}

interface DecisionProgress {
  approvalsReceived: number;
  requiredApproverCount: number;
  /** 已投 APPROVE 的不同主体数（四眼判定依据）。 */
  distinctApprovers: number;
}

/** 写路径惰性过期：事务内 CAS 置 EXPIRED + outbox，先 COMMIT，再由调用方返回 409（Q-09）。 */
async function expireAndCommit(client: PoolClient, row: any, actor: string, entry: AuditEntry, now: Date): Promise<never> {
  await client.query("UPDATE approvals SET status='EXPIRED', updated_at=$2 WHERE id=$1 AND status='PENDING'", [row.id, now.toISOString()]);
  await auditAllow(client, { ...entry, actor, resource: `approval:${row.id}`, reason: 'APPROVAL_EXPIRED', dataScope: { kind: row.approval_type, source: 'LAZY' } });
  await enqueueOutbox(client, 'approval', row.id, 'approval.expired.v1', { approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref, source: 'LAZY' });
  await client.query('COMMIT');
  const error = fail(409, 'APPROVAL_EXPIRED', 'approval expired; status persisted as EXPIRED');
  (error as any).committed = true;
  throw error;
}

const sodPrincipalsOf = (def: ApprovalKindDefinition | null, row: any): unknown[] =>
  [row.requester_principal_id, ...(def?.extraSodPrincipals?.(isObj(row.payload) ? row.payload : {}) ?? [])];

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connectOr503(pool);
  let open = false;
  try {
    await client.query('BEGIN');
    open = true;
    const result = await work(client);
    await client.query('COMMIT');
    open = false;
    return result;
  } catch (error) {
    if (open && !(error as any)?.committed) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function decideApproval(pool: Pool, req: FastifyRequest, entry: AuditEntry, now: Date = new Date()) {
  const auth = authOf(req);
  const approvalId = approvalIdParam(req);
  requireDecider(auth);
  const head = await preRead(pool, req, approvalId);
  const def = requireKindDecider(auth, head.approval_type);
  const body = (req.body ?? {}) as any;
  const decision = normalizeDecision(body.decision);
  entry.dataScope = { kind: head.approval_type, decision };
  if (!decision) throw fail(400, 'APPROVAL_DECISION_INVALID', 'decision must be APPROVE or REJECT');
  if (!isNonEmptyString(body.expectedPayloadHash)) throw fail(400, 'APPROVAL_PAYLOAD_HASH_REQUIRED', 'expectedPayloadHash is required');
  if (!isNonEmptyString(body.nonce)) throw fail(400, 'APPROVAL_NONCE_REQUIRED', 'nonce is required');
  if (body.reason !== undefined && body.reason !== null && typeof body.reason !== 'string') throw fail(400, 'APPROVAL_DECISION_INVALID', 'reason must be a string');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (decision === 'REJECT' && reason.length < SEC_APPROVAL_REJECT_REASON_MIN) {
    throw fail(400, 'APPROVAL_DECISION_INVALID', `reason of at least ${SEC_APPROVAL_REJECT_REASON_MIN} characters is required to reject`);
  }
  const approver = String(auth.userId ?? 'dev');
  const nonceHash = sha256Hex(String(body.nonce));

  return inTransaction(pool, async (client) => {
    // E-10 第 8 步：事务内加锁读（并发删除 → 404）。
    const row = (await client.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE', [approvalId])).rows[0];
    if (!row) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
    // 四眼：以行内计数为准（历史行 =1，新行 listing/grant =2），不使用 kind 注册表当前值覆盖历史。
    const required = requiredApproverCountOf(row);
    // E-10 第 9 步（Q-05）：重复 nonce 先于第 10 步状态检查识别，直接返回首次结果 200。
    const prior = (await client.query('SELECT * FROM approval_decisions WHERE approval_id=$1 AND nonce_hash=$2', [approvalId, nonceHash])).rows[0];
    if (prior) {
      if (!samePrincipal(prior.approver_id, approver)) throw fail(409, 'APPROVAL_NONCE_INVALID', 'nonce is not bound to this approver');
      return decisionResponse(row, prior.decision, prior.decided_at, true, {
        approvalsReceived: Number(row.approvals_received ?? 0),
        requiredApproverCount: required,
        distinctApprovers: await distinctApproverCount(client, row.id),
      });
    }
    // E-10 第 10–17 步。
    if (row.status !== 'PENDING') throw fail(409, 'APPROVAL_NOT_PENDING', `status ${row.status} cannot be decided`);
    if (ms(row.expires_at) <= now.getTime()) await expireAndCommit(client, row, approver, entry, now);
    // SoD：APPROVE 与 REJECT 都查；admin 同样受限（Q-01）。DB 层另有 CHECK 兜底。
    if (sodPrincipalsOf(def, row).some((p) => samePrincipal(p, approver))) throw fail(403, 'APPROVAL_SOD_VIOLATION', 'requester (or subscription owner) cannot decide this approval');
    const nonceRow = (await client.query('SELECT * FROM approval_nonce WHERE nonce_hash=$1 FOR UPDATE', [nonceHash])).rows[0];
    if (!nonceRow || nonceRow.approval_id !== row.id || !samePrincipal(nonceRow.approver_principal_id, approver)) {
      throw fail(409, 'APPROVAL_NONCE_INVALID', 'nonce is not valid for this approval and approver');
    }
    if (nonceRow.consumed_at) throw fail(409, 'APPROVAL_NONCE_CONSUMED', 'nonce was already consumed');
    if (ms(nonceRow.expires_at) <= now.getTime()) throw fail(409, 'APPROVAL_NONCE_EXPIRED', 'nonce expired; request a new one');
    // Q-06（li 选 B）：(a) 存储被篡改 → STALE（先 COMMIT 再 409）；(b) 提交方 expected 与存储不符 → 409，状态不变，nonce 不消费。
    // D-02：一期 INVALIDATED 已迁移为 STALE；outbox 事件类型沿用 approval.invalidated.v1（事件分类契约不在本项拍板范围）。
    let current: string | null;
    try { current = approvalPayloadHash(row.payload); } catch { current = null; }
    if (current !== row.payload_hash) {
      await client.query(
        `UPDATE approvals SET status='STALE', invalid_reason='PAYLOAD_TAMPERED', payload_hash_current=$2, payload_hash_result='MISMATCH', updated_at=$3
          WHERE id=$1 AND status='PENDING'`,
        [row.id, current, now.toISOString()],
      );
      await auditAllow(client, { ...entry, resource: `approval:${row.id}`, reason: 'APPROVAL_INVALIDATED', dataScope: { kind: row.approval_type, invalidReason: 'PAYLOAD_TAMPERED', payloadHashResult: 'MISMATCH' } });
      await enqueueOutbox(client, 'approval', row.id, 'approval.invalidated.v1', {
        approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref, before: 'PENDING', reason: 'PAYLOAD_TAMPERED',
      });
      await client.query('COMMIT');
      const error = fail(409, def.mismatchCode, 'stored payload no longer matches its payloadHash; approval marked STALE', { payloadHashResult: 'MISMATCH', status: 'STALE' }, 'PAYLOAD_TAMPERED');
      (error as any).committed = true;
      throw error;
    }
    if (body.expectedPayloadHash !== row.payload_hash) {
      throw fail(409, def.mismatchCode, 'expectedPayloadHash does not match the approval', { payloadHashResult: 'MISMATCH' }, 'EXPECTED_PAYLOAD_HASH_MISMATCH');
    }
    // 四眼：同一人重复票必须拒绝（第二票必须来自不同真实主体）。应用层归一比较 + DB 唯一索引双重兜底。
    const priorDecision = (await client.query(
      'SELECT decision FROM approval_decisions WHERE approval_id=$1 AND lower(btrim(approver_id))=lower(btrim($2)) LIMIT 1',
      [row.id, approver],
    )).rows[0];
    if (priorDecision) {
      if (required >= SEC_APPROVAL_FOUR_EYES_COUNT && priorDecision.decision === 'APPROVE') {
        throw fail(409, 'APPROVAL_SECOND_APPROVER_REQUIRED',
          'this approver already approved this approval; a different second approver is required',
          { approvalsReceived: Number(row.approvals_received ?? 0), requiredApproverCount: required, reason: 'SAME_APPROVER' },
          'APPROVAL_SECOND_APPROVER_REQUIRED');
      }
      throw fail(409, 'APPROVAL_ALREADY_DECIDED', 'this approver already decided this approval');
    }

    const decidedAt = now.toISOString();
    await client.query('SAVEPOINT sec_approval_decision');
    try {
      await client.query(
        `INSERT INTO approval_decisions (id, approval_id, approver_id, decision, reason, decided_at, tenant_id, decision_round, nonce_hash, decision_source, requester_principal_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,'API',$9)`,
        [newId('ad'), row.id, approver, decision, reason || null, decidedAt, row.tenant_id, nonceHash, row.requester_principal_id],
      );
      await client.query('RELEASE SAVEPOINT sec_approval_decision');
    } catch (error: any) {
      await client.query('ROLLBACK TO SAVEPOINT sec_approval_decision').catch(() => {});
      if (error?.code === '23505') {
        if (required >= SEC_APPROVAL_FOUR_EYES_COUNT) {
          throw fail(409, 'APPROVAL_SECOND_APPROVER_REQUIRED',
            'this approver already approved this approval; a different second approver is required',
            { requiredApproverCount: required, reason: 'SAME_APPROVER' }, 'APPROVAL_SECOND_APPROVER_REQUIRED');
        }
        throw fail(409, 'APPROVAL_ALREADY_DECIDED', 'this approver already decided this approval');
      }
      if (error?.code === '23514') throw fail(403, 'APPROVAL_SOD_VIOLATION', 'requester cannot decide this approval', undefined, 'APPROVAL_SOD_VIOLATION_DB');
      throw error;
    }
    // 四眼以「不同主体数」为唯一判定依据：approvals_received 只是展示投影，不参与是否通过。
    const distinctApprovers = await distinctApproverCount(client, row.id);
    const received = decision === 'APPROVE' ? distinctApprovers : Number(row.approvals_received ?? 0);
    const nextStatus = decision === 'REJECT' ? 'REJECTED' : distinctApprovers >= required ? 'APPROVED' : 'PENDING';
    const nextActivation = nextStatus === 'APPROVED' ? def.activationOnApprove : 'N/A';
    await client.query('UPDATE approval_nonce SET consumed_at=$2 WHERE nonce_hash=$1 AND consumed_at IS NULL', [nonceHash, decidedAt]);
    const updated = (await client.query(
      `UPDATE approvals SET status=$2, activation_state=$3, approvals_received=$4, decided_at=$5, payload_hash_current=$6, payload_hash_result='MATCH', updated_at=$7
        WHERE id=$1 AND status='PENDING' RETURNING *`,
      [row.id, nextStatus, nextActivation, received, nextStatus === 'PENDING' ? null : decidedAt, current, decidedAt],
    )).rows[0];
    if (!updated) throw fail(409, 'APPROVAL_NOT_PENDING', 'approval changed concurrently');
    const progress: DecisionProgress = { approvalsReceived: received, requiredApproverCount: required, distinctApprovers };
    const pendingCode = nextStatus === 'PENDING' && required >= SEC_APPROVAL_FOUR_EYES_COUNT ? 'APPROVAL_SECOND_APPROVER_REQUIRED' : null;
    await auditAllow(client, { ...entry, resource: `approval:${row.id}`, reason: nextStatus === 'PENDING' ? 'APPROVAL_PARTIALLY_APPROVED' : 'APPROVAL_DECIDED',
      dataScope: { kind: row.approval_type, decision, sod: 'PASS', payloadHashResult: 'MATCH', approvalsReceived: received, requiredApproverCount: required,
        distinctApprovers, approvalsRemaining: Math.max(required - received, 0), ...(pendingCode ? { pendingCode } : {}) } });
    await enqueueOutbox(client, 'approval', row.id, 'approval.decided.v1', {
      approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectType: row.subject_type, subjectRef: row.subject_ref,
      decision, status: nextStatus, activationState: nextActivation, payloadHash: row.payload_hash, decidedAt, approver,
      approvalsReceived: received, requiredApproverCount: required, distinctApprovers, ...(pendingCode ? { pendingCode } : {}),
    });
    return decisionResponse(updated, decision, decidedAt, false, progress);
  });
}

// ============================ nonce 下发 ============================

export async function issueDecisionNonce(pool: Pool, req: FastifyRequest, entry: AuditEntry, now: Date = new Date()) {
  const auth = authOf(req);
  const approvalId = approvalIdParam(req);
  requireDecider(auth);
  const head = await preRead(pool, req, approvalId);
  const def = requireKindDecider(auth, head.approval_type);
  const approver = String(auth.userId ?? 'dev');
  entry.dataScope = { kind: head.approval_type };
  return inTransaction(pool, async (client) => {
    const row = (await client.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE', [approvalId])).rows[0];
    if (!row) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
    if (row.status !== 'PENDING') throw fail(409, 'APPROVAL_NOT_PENDING', `status ${row.status} cannot be decided`);
    if (ms(row.expires_at) <= now.getTime()) await expireAndCommit(client, row, approver, entry, now);
    if (sodPrincipalsOf(def, row).some((p) => samePrincipal(p, approver))) throw fail(403, 'APPROVAL_SOD_VIOLATION', 'requester (or subscription owner) cannot decide this approval');
    // 四眼：已投过 APPROVE 的人不得再取第二票 nonce（第二票必须来自不同真实主体）。
    const required = requiredApproverCountOf(row);
    const priorDecision = (await client.query(
      'SELECT decision FROM approval_decisions WHERE approval_id=$1 AND lower(btrim(approver_id))=lower(btrim($2)) LIMIT 1',
      [row.id, approver],
    )).rows[0];
    if (priorDecision) {
      if (required >= SEC_APPROVAL_FOUR_EYES_COUNT && priorDecision.decision === 'APPROVE') {
        throw fail(409, 'APPROVAL_SECOND_APPROVER_REQUIRED',
          'this approver already approved this approval; a different second approver is required',
          { approvalsReceived: Number(row.approvals_received ?? 0), requiredApproverCount: required, reason: 'SAME_APPROVER' },
          'APPROVAL_SECOND_APPROVER_REQUIRED');
      }
      throw fail(409, 'APPROVAL_ALREADY_DECIDED', 'this approver already decided this approval');
    }
    const nonce = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Math.min(ms(row.expires_at), now.getTime() + nonceTtlMs()));
    await client.query(
      `INSERT INTO approval_nonce (nonce_hash, tenant_id, approval_id, approver_principal_id, issued_at, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [sha256Hex(nonce), row.tenant_id, row.id, approver, now.toISOString(), expiresAt.toISOString()],
    );
    // 同一 (approvalId, approver) 最多 3 个未消费 nonce，超出淘汰最旧。
    await client.query(
      `DELETE FROM approval_nonce WHERE nonce_hash IN (
         SELECT nonce_hash FROM approval_nonce
          WHERE approval_id=$1 AND lower(btrim(approver_principal_id))=lower(btrim($2)) AND consumed_at IS NULL
          ORDER BY issued_at DESC, nonce_hash DESC OFFSET $3)`,
      [row.id, approver, SEC_APPROVAL_MAX_OPEN_NONCES],
    );
    // 审计不记 nonce 明文。
    await auditAllow(client, { ...entry, resource: `approval:${row.id}`, reason: 'APPROVAL_NONCE_ISSUED',
      dataScope: { kind: row.approval_type, approverId: approver, expiresAt: expiresAt.toISOString() } });
    return { approvalId: row.id, nonce, expiresAt: expiresAt.toISOString() };
  });
}

// ============================ 撤回（flag sec.approval.withdraw，默认关） ============================

export async function withdrawApproval(pool: Pool, req: FastifyRequest, entry: AuditEntry, now: Date = new Date()) {
  const auth = authOf(req);
  const approvalId = approvalIdParam(req);
  if (!authDisabled()) {
    if (auth.nodeId || auth.nodeEnrollment) throw fail(403, 'AUTHZ_DENIED', 'node principals cannot withdraw approvals');
    if (!auth.userId && !auth.serviceId) throw fail(401, 'HUMAN_IDENTITY_REQUIRED', 'withdrawal requires an authenticated principal');
  }
  await preRead(pool, req, approvalId);
  if (!withdrawEnabled()) throw fail(409, 'APPROVAL_WITHDRAWAL_DISABLED', 'approval withdrawal is disabled (sec.approval.withdraw)');
  const actor = actorOf(auth);
  const body = (req.body ?? {}) as any;
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null;
  return inTransaction(pool, async (client) => {
    const row = (await client.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE', [approvalId])).rows[0];
    if (!row) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
    // E-12-4a 方案 B：申请人本人，或同租户内持有 mkt.*.manage 的人（经 MKT 代撤）。
    // 先鉴权再判幂等/状态：未授权者不能通过 409/200 的差异探测审批状态。
    const authz = authorizeWithdraw(auth, row);
    if (!authz) throw fail(403, 'AUTHZ_DENIED', 'only the requester or a same-tenant holder of mkt.*.manage can withdraw this approval');
    const onBehalfOf = row.requester_principal_id ?? null;
    const outcome = { withdrawnBy: actor, onBehalfOf, withdrawMode: authz.mode };
    // D-02：一期 WITHDRAWN → REVOKED（历史行由 migration-v34 回填，边界归一后仍幂等）。
    const projected = projectedStatus(row, now);
    if (projected === 'REVOKED') return { approvalId: row.id, status: projected, idempotentReplay: true, ...outcome };
    if (projected !== 'PENDING') throw fail(409, 'APPROVAL_NOT_PENDING', `status ${projected} cannot be withdrawn`);
    if (ms(row.expires_at) <= now.getTime()) await expireAndCommit(client, row, actor, entry, now);
    await client.query("UPDATE approvals SET status='REVOKED', invalid_reason=$2, updated_at=$3 WHERE id=$1 AND status='PENDING'", [row.id, reason, now.toISOString()]);
    // 审计（authz_log.user_id）记操作人，data_scope 记申请人（onBehalfOf）与撤回模式。
    await auditAllow(client, { ...entry, resource: `approval:${row.id}`, reason: 'APPROVAL_WITHDRAWN',
      dataScope: { kind: row.approval_type, withdrawReason: reason, onBehalfOf, withdrawMode: authz.mode,
        ...(authz.mode === 'DELEGATED' ? { delegatePermission: authz.permission } : {}) } });
    await enqueueOutbox(client, 'approval', row.id, 'approval.withdrawn.v1', {
      approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref,
      actor, onBehalfOf, withdrawMode: authz.mode, reason,
    });
    return { approvalId: row.id, status: 'REVOKED', idempotentReplay: false, ...outcome };
  });
}

// ============================ 消费（D-02 CONSUMED；S4 ActionExecution 的唯一入口） ============================

/**
 * D-02：APPROVED → CONSUMED，`(consumed_at, action_execution_id)` 同事务写入。
 * 必须在调用方事务内调用（ActionExecution 创建与审批消费同一事务；ARC/ 两阶段投影见 rbrApprovalRound）。
 * 语义：
 *   - 只有 APPROVED 可消费；已 CONSUMED 幂等回放，但换一个 actionExecutionId 视为重消费 → 409；
 *   - 不修改 activation_state（激活回执与执行消费是两条链：CONSUMED 只表示审批已被使用）；
 *   - 审计写 canonical `sec.approval.consume`，outbox `approval.consumed.v1`。
 */
export async function consumeApproval(tx: Pick<PoolClient, 'query'>, ctx: ApprovalCallerContext, input: { approvalId: string; actionExecutionId: string }) {
  const now = ctx.now ?? new Date();
  if (!ctx || !isNonEmptyString(ctx.principalId)) throw fail(401, 'HUMAN_IDENTITY_REQUIRED', 'approval consumption requires an authenticated principal');
  const row = (await tx.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE', [input?.approvalId])).rows[0];
  if (!row || !inTenants(ctx.tenantIds, row.tenant_id)) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
  if (!isNonEmptyString(input.actionExecutionId)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'actionExecutionId is required');
  const projected = projectedStatus(row, now);
  if (projected === 'CONSUMED') {
    // R1-04 把同一行消费到资产版本时不写 action_execution_id。那次消费不能被任意 executionId 当成幂等回放。
    if (row.approval_type === APPROVAL_KINDS['package-release-approve'].kind && !row.consumed_asset_version_id && !row.consumed_package_release_id) {
      throw fail(409, 'APPROVAL_KIND_MISMATCH', 'package release approvals cannot be replayed as an action execution');
    }
    if (row.consumed_asset_version_id) {
      throw fail(409, 'APPROVAL_ALREADY_CONSUMED', 'approval was consumed for an asset version', {
        assetVersionId: row.consumed_asset_version_id, digest: row.consumed_digest ?? null,
      });
    }
    // PackageRelease 消费写 consumed_package_release_id，不写 action_execution_id。不能当成执行回放。
    if (row.consumed_package_release_id) {
      throw fail(409, 'APPROVAL_ALREADY_CONSUMED', 'approval was consumed for a package release', {
        packageReleaseId: row.consumed_package_release_id, digest: row.consumed_digest ?? null,
      });
    }
    const recorded = row.action_execution_id ?? null;
    if (recorded && recorded !== input.actionExecutionId) {
      throw fail(409, 'APPROVAL_ALREADY_CONSUMED', 'approval was consumed by a different action execution', { actionExecutionId: recorded });
    }
    return { approvalId: row.id, status: 'CONSUMED', consumedAt: iso(row.consumed_at), actionExecutionId: recorded ?? input.actionExecutionId, idempotentReplay: true };
  }
  if (projected !== 'APPROVED') throw fail(409, 'APPROVAL_NOT_PENDING', `status ${projected} cannot be consumed`);
  // 专用发布 kind 只能走 PackageRelease 消费。仍为 APPROVED 时不写 action_execution_id。
  if (row.approval_type === APPROVAL_KINDS['package-release-approve'].kind) {
    throw fail(409, 'APPROVAL_KIND_MISMATCH', 'package release approvals cannot be consumed as an action execution');
  }
  const updated = (await tx.query(
    `UPDATE approvals SET status='CONSUMED', consumed_at=$2, action_execution_id=$3, updated_at=$2
      WHERE id=$1 AND status='APPROVED' RETURNING *`,
    [row.id, now.toISOString(), input.actionExecutionId],
  )).rows[0];
  if (!updated) throw fail(409, 'RESOURCE_CONFLICT', 'approval changed concurrently');
  await auditAllow(tx, { actor: ctx.principalId, resource: `approval:${row.id}`, action: SEC_APPROVAL_ACTIONS.consume, requestId: ctx.requestId ?? 'approval',
    reason: 'APPROVAL_CONSUMED', dataScope: { kind: row.approval_type, actionExecutionId: input.actionExecutionId, consumedAt: now.toISOString() } });
  await enqueueOutbox(tx, 'approval', row.id, 'approval.consumed.v1', {
    approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref,
    actionExecutionId: input.actionExecutionId, consumedAt: now.toISOString(),
  });
  return { approvalId: row.id, status: 'CONSUMED', consumedAt: iso(updated.consumed_at), actionExecutionId: updated.action_execution_id, idempotentReplay: false };
}

// ============================ 资产发布消费（GAPA-R1-04） ============================

/**
 * 受控资产审批/发布的消费。必须在调用方事务内调用。
 * 绑定并核对 Approval、Tenant、Action、Resource、AssetVersion、Digest、Approver、Status。
 * 审批必须真实存在、已批准、未过期、未撤销；四眼人数与申请人独立性按行内既有规则复核，不降低。
 * 同一审批、同一版本、同一 Digest（且动作/资源相同）再次消费返回第一次结果。
 * 同一审批已经消费到另一个版本或 Digest 时冲突，条件更新保证只有一个成功。
 * 失败不改审批行；拒绝审计写在调用方事务之外。
 */
export interface AssetReleaseConsumptionInput {
  approvalId: string;
  tenantId: string;
  action: string;
  resource: string;
  assetVersionId: string;
  digest: string;
  /** 调用方点名的审批人。给出时必须是已记录的 APPROVE 主体之一；不给出则以决策行为准。 */
  approverId?: string | null;
  /** 允许路径上的既有 Decision 标识，写入消费审计，不在这里新造 Decision。 */
  decisionId?: string | null;
  /** 拒绝路径按原因码计算同一个 Decision 标识，便于和资产拒绝审计对齐。 */
  denyDecisionId?: (reasonCode: string) => string;
}

export interface AssetReleaseConsumptionResult {
  approvalId: string;
  status: 'CONSUMED';
  consumedAt: string | null;
  tenantId: string;
  action: string;
  resource: string;
  assetVersionId: string;
  digest: string;
  approverId: string | null;
  idempotentReplay: boolean;
}

function payloadObject(value: unknown): Obj | null {
  if (isObj(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return isObj(parsed) ? parsed : null;
    } catch { return null; }
  }
  return null;
}

function releaseBindingOf(payload: Obj | null): { action: string; resource: string; assetVersionId: string; digest: string } | null {
  if (!payload) return null;
  const action = payload.action;
  const resource = payload.resource;
  const assetVersionId = payload.assetVersionId;
  const digest = payload.contentDigest;
  if (!isNonEmptyString(action) || !isNonEmptyString(resource) || !isNonEmptyString(assetVersionId) || !isNonEmptyString(digest)) return null;
  return { action: action.trim(), resource: resource.trim(), assetVersionId: assetVersionId.trim(), digest: digest.trim() };
}

function sameTarget(row: any, input: { action: string; resource: string; assetVersionId: string; digest: string }): boolean {
  return row.consumed_asset_version_id === input.assetVersionId
    && row.consumed_digest === input.digest
    && row.consumed_action === input.action
    && row.consumed_resource === input.resource;
}

export async function consumeApprovalForAssetRelease(
  tx: Pick<PoolClient, 'query'>,
  ctx: ApprovalCallerContext,
  input: AssetReleaseConsumptionInput,
): Promise<AssetReleaseConsumptionResult> {
  const now = ctx?.now ?? new Date();
  const approvalId = isNonEmptyString(input?.approvalId) ? input.approvalId.trim() : '';
  const entry: AuditEntry = {
    actor: ctx?.principalId || 'anonymous',
    resource: `approval:${approvalId || 'unknown'}`,
    action: SEC_APPROVAL_ACTIONS.consume,
    requestId: ctx?.requestId ?? 'approval',
    reason: 'APPROVAL_CONSUMED',
    dataScope: {
      tenantId: input?.tenantId ?? null,
      action: input?.action ?? null,
      resource: input?.resource ?? null,
      assetVersionId: input?.assetVersionId ?? null,
      digest: input?.digest ?? null,
    },
  };
  try {
    if (!ctx || !isNonEmptyString(ctx.principalId)) throw fail(401, 'HUMAN_IDENTITY_REQUIRED', 'approval consumption requires an authenticated principal');
    if (!approvalId) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'approvalId is required');
    if (!isNonEmptyString(input.tenantId)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'tenantId is required');
    if (!isNonEmptyString(input.action) || !isNonEmptyString(input.resource) || !isNonEmptyString(input.assetVersionId) || !isNonEmptyString(input.digest)) {
      throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'action, resource, assetVersionId and digest are required');
    }
    const requested = {
      tenantId: input.tenantId.trim(),
      action: input.action.trim(),
      resource: input.resource.trim(),
      assetVersionId: input.assetVersionId.trim(),
      digest: input.digest.trim(),
      approverId: isNonEmptyString(input.approverId) ? input.approverId.trim() : null,
    };
    const row = (await tx.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE', [approvalId])).rows[0];
    if (!row || !inTenants(ctx.tenantIds, row.tenant_id)) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
    const replay = (): AssetReleaseConsumptionResult => ({
      approvalId: row.id,
      status: 'CONSUMED',
      consumedAt: iso(row.consumed_at),
      tenantId: row.tenant_id,
      action: row.consumed_action,
      resource: row.consumed_resource,
      assetVersionId: row.consumed_asset_version_id,
      digest: row.consumed_digest,
      approverId: row.consumed_approver_id ?? null,
      idempotentReplay: true,
    });
    if (row.status === 'CONSUMED' || row.consumed_asset_version_id || row.consumed_package_release_id || row.consumed_at) {
      if (sameTarget(row, requested) && row.tenant_id === requested.tenantId) {
        if (row.approval_type === APPROVAL_KINDS['package-release-approve'].kind) {
          throw fail(409, 'APPROVAL_KIND_MISMATCH', 'package release approvals cannot be replayed as an asset release');
        }
        return replay();
      }
      throw fail(409, 'APPROVAL_ALREADY_CONSUMED', 'approval was already consumed for a different target', {
        assetVersionId: row.consumed_asset_version_id ?? null,
        packageReleaseId: row.consumed_package_release_id ?? null,
        digest: row.consumed_digest ?? null,
      });
    }
    if (row.approval_type === APPROVAL_KINDS['package-release-approve'].kind) {
      throw fail(409, 'APPROVAL_KIND_MISMATCH', 'package release approvals cannot be consumed as an asset release');
    }
    if (row.expires_at != null && ms(row.expires_at) <= now.getTime()) {
      throw fail(409, 'APPROVAL_EXPIRED', 'approval has expired');
    }
    const projected = projectedStatus(row, now);
    if (projected === 'REVOKED' || row.status === 'REVOKED') throw fail(409, 'APPROVAL_REVOKED', 'approval was revoked');
    if (projected !== 'APPROVED' || row.status !== 'APPROVED') {
      throw fail(409, 'APPROVAL_NOT_APPROVED', `status ${projected} cannot be consumed`);
    }
    if (row.tenant_id !== requested.tenantId) throw fail(409, 'APPROVAL_TENANT_MISMATCH', 'approval tenant does not match the asset tenant');
    const payload = payloadObject(row.payload);
    let current: string | null = null;
    try { current = payload ? approvalPayloadHash(payload) : null; } catch { current = null; }
    if (!payload || current !== row.payload_hash) {
      throw fail(409, 'APPROVAL_PAYLOAD_MISMATCH', 'stored payload no longer matches its payloadHash');
    }
    if (isNonEmptyString(payload.tenantId) && payload.tenantId.trim() !== requested.tenantId) {
      throw fail(409, 'APPROVAL_TENANT_MISMATCH', 'approval payload tenant does not match the asset tenant');
    }
    const binding = releaseBindingOf(payload);
    if (!binding) throw fail(409, 'APPROVAL_TARGET_UNBOUND', 'approval does not bind action, resource, asset version and digest');
    if (binding.action !== requested.action) throw fail(409, 'APPROVAL_ACTION_MISMATCH', 'approval action does not match this release');
    if (binding.resource !== requested.resource) throw fail(409, 'APPROVAL_RESOURCE_MISMATCH', 'approval resource does not match this release');
    if (binding.assetVersionId !== requested.assetVersionId) throw fail(409, 'APPROVAL_VERSION_MISMATCH', 'approval asset version does not match this release');
    if (binding.digest !== requested.digest) throw fail(409, 'APPROVAL_DIGEST_MISMATCH', 'approval digest does not match this release');
    const decisions = (await tx.query(
      `SELECT approver_id FROM approval_decisions
        WHERE approval_id=$1 AND decision='APPROVE' AND approver_id IS NOT NULL`,
      [row.id],
    )).rows;
    const sod = sodPrincipalsOf(approvalKind(row.approval_type), row);
    const approvers: string[] = [];
    const seen = new Set<string>();
    let sodHit = false;
    for (const decision of decisions) {
      const approver = String(decision.approver_id).trim();
      if (!approver) continue;
      if (sod.some((principal) => samePrincipal(principal, approver))) { sodHit = true; continue; }
      const key = approver.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      approvers.push(approver);
    }
    if (sodHit) throw fail(403, 'APPROVAL_SOD_VIOLATION', 'requester cannot be an approver of the approval being consumed');
    const required = requiredApproverCountOf(row);
    if (approvers.length < required) {
      if (required >= SEC_APPROVAL_FOUR_EYES_COUNT) {
        throw fail(409, 'APPROVAL_SECOND_APPROVER_REQUIRED', 'approval does not have enough distinct approvers', {
          requiredApproverCount: required, distinctApprovers: approvers.length,
        }, 'APPROVAL_SECOND_APPROVER_REQUIRED');
      }
      throw fail(409, 'APPROVAL_NOT_APPROVED', 'approval does not have the required approvers');
    }
    if (requested.approverId && !approvers.some((approver) => samePrincipal(approver, requested.approverId))) {
      throw fail(409, 'APPROVAL_APPROVER_MISMATCH', 'approverId is not one of the recorded approvers');
    }
    const recordedApprover = [...approvers].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join(',');
    const consumedAt = now.toISOString();
    const updated = (await tx.query(
      `UPDATE approvals
          SET status='CONSUMED', consumed_at=$2, consumed_asset_version_id=$3, consumed_digest=$4,
              consumed_action=$5, consumed_resource=$6, consumed_approver_id=$7, updated_at=$2
        WHERE id=$1 AND status='APPROVED' AND consumed_at IS NULL
        RETURNING *`,
      [row.id, consumedAt, requested.assetVersionId, requested.digest, requested.action, requested.resource, recordedApprover],
    )).rows[0];
    if (!updated) throw fail(409, 'APPROVAL_ALREADY_CONSUMED', 'approval was consumed concurrently');
    await auditAllow(tx, {
      ...entry,
      reason: 'APPROVAL_CONSUMED',
      dataScope: {
        ...entry.dataScope,
        decisionId: input.decisionId ?? null,
        approverId: recordedApprover,
        consumedAt,
        kind: row.approval_type,
      },
    });
    await enqueueOutbox(tx, 'approval', row.id, 'approval.consumed.v1', {
      approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref,
      action: requested.action, resource: requested.resource, assetVersionId: requested.assetVersionId,
      digest: requested.digest, approverId: recordedApprover, consumedAt,
    });
    return {
      approvalId: updated.id, status: 'CONSUMED', consumedAt: iso(updated.consumed_at), tenantId: updated.tenant_id,
      action: updated.consumed_action, resource: updated.consumed_resource, assetVersionId: updated.consumed_asset_version_id,
      digest: updated.consumed_digest, approverId: updated.consumed_approver_id ?? null, idempotentReplay: false,
    };
  } catch (error) {
    if (isApprovalError(error) && error.status !== 503 && !error.audited) {
      const decisionId = input?.denyDecisionId?.(error.code) ?? null;
      await auditDeny(ctx?.auditPool, {
        ...entry,
        reason: error.auditReason ?? error.code,
        dataScope: { ...entry.dataScope, decisionId, code: error.code },
      });
      error.audited = true;
    }
    throw error;
  }
}

// ============================ PackageRelease 审批消费 ============================

/**
 * PackageRelease 只消费 package-release-approve。硬切换：market-agent-grant 即使带了
 * packageReleaseId / contentDigest（或 releaseId 碰巧相同）也拒绝，不设双读窗口。
 */
const PACKAGE_RELEASE_CONSUMPTION_KIND = APPROVAL_KINDS['package-release-approve'].kind;

/**
 * PackageRelease approve 的消费。必须在调用方事务内调用。
 * 绑定并核对 Approval kind、Tenant、Action、Resource、PackageRelease、Digest、Approver、Status。
 * 目标只读 payload.packageReleaseId。payload.assetVersionId 有值时拒绝，不把它写成发布 id。
 * 同一审批、同一 Release、同一 Digest（且动作/资源/租户相同）再次消费返回第一次结果。
 * 失败不改审批行；拒绝审计写在调用方事务之外。
 */
export interface PackageReleaseConsumptionInput {
  approvalId: string;
  tenantId: string;
  action: string;
  resource: string;
  packageReleaseId: string;
  digest: string;
  /** 调用方点名的审批人。给出时必须是已记录的 APPROVE 主体之一。 */
  approverId?: string | null;
  decisionId?: string | null;
  denyDecisionId?: (reasonCode: string) => string;
}

export interface PackageReleaseConsumptionResult {
  approvalId: string;
  status: 'CONSUMED';
  consumedAt: string | null;
  tenantId: string;
  action: string;
  resource: string;
  packageReleaseId: string;
  digest: string;
  approverId: string | null;
  idempotentReplay: boolean;
}

function packageReleaseBindingOf(payload: Obj | null): { action: string; resource: string; packageReleaseId: string; digest: string } | null {
  if (!payload) return null;
  if (isNonEmptyString(payload.assetVersionId)) return null;
  const action = payload.action;
  const resource = payload.resource;
  const packageReleaseId = payload.packageReleaseId;
  const digest = payload.contentDigest;
  if (!isNonEmptyString(action) || !isNonEmptyString(resource) || !isNonEmptyString(packageReleaseId) || !isNonEmptyString(digest)) return null;
  return { action: action.trim(), resource: resource.trim(), packageReleaseId: packageReleaseId.trim(), digest: digest.trim() };
}

function samePackageTarget(row: any, input: { action: string; resource: string; packageReleaseId: string; digest: string }): boolean {
  return row.consumed_package_release_id === input.packageReleaseId
    && row.consumed_digest === input.digest
    && row.consumed_action === input.action
    && row.consumed_resource === input.resource
    && !row.consumed_asset_version_id;
}

export async function consumeApprovalForPackageRelease(
  tx: Pick<PoolClient, 'query'>,
  ctx: ApprovalCallerContext,
  input: PackageReleaseConsumptionInput,
): Promise<PackageReleaseConsumptionResult> {
  const now = ctx?.now ?? new Date();
  const approvalId = isNonEmptyString(input?.approvalId) ? input.approvalId.trim() : '';
  const entry: AuditEntry = {
    actor: ctx?.principalId || 'anonymous',
    resource: `approval:${approvalId || 'unknown'}`,
    action: SEC_APPROVAL_ACTIONS.consume,
    requestId: ctx?.requestId ?? 'approval',
    reason: 'APPROVAL_CONSUMED',
    dataScope: {
      tenantId: input?.tenantId ?? null,
      action: input?.action ?? null,
      resource: input?.resource ?? null,
      packageReleaseId: input?.packageReleaseId ?? null,
      digest: input?.digest ?? null,
    },
  };
  try {
    if (!ctx || !isNonEmptyString(ctx.principalId)) throw fail(401, 'HUMAN_IDENTITY_REQUIRED', 'approval consumption requires an authenticated principal');
    if (!approvalId) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'approvalId is required');
    if (!isNonEmptyString(input.tenantId)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'tenantId is required');
    if (!isNonEmptyString(input.action) || !isNonEmptyString(input.resource) || !isNonEmptyString(input.packageReleaseId) || !isNonEmptyString(input.digest)) {
      throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'action, resource, packageReleaseId and digest are required');
    }
    const requested = {
      tenantId: input.tenantId.trim(),
      action: input.action.trim(),
      resource: input.resource.trim(),
      packageReleaseId: input.packageReleaseId.trim(),
      digest: input.digest.trim(),
      approverId: isNonEmptyString(input.approverId) ? input.approverId.trim() : null,
    };
    const row = (await tx.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE', [approvalId])).rows[0];
    if (!row || !inTenants(ctx.tenantIds, row.tenant_id)) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
    if (row.approval_type !== PACKAGE_RELEASE_CONSUMPTION_KIND) {
      entry.dataScope = { ...entry.dataScope, kind: row.approval_type ?? null };
      throw fail(409, 'APPROVAL_KIND_MISMATCH', 'approval kind cannot be consumed for a package release');
    }
    const replay = (): PackageReleaseConsumptionResult => ({
      approvalId: row.id,
      status: 'CONSUMED',
      consumedAt: iso(row.consumed_at),
      tenantId: row.tenant_id,
      action: row.consumed_action,
      resource: row.consumed_resource,
      packageReleaseId: row.consumed_package_release_id,
      digest: row.consumed_digest,
      approverId: row.consumed_approver_id ?? null,
      idempotentReplay: true,
    });
    if (row.status === 'CONSUMED' || row.consumed_package_release_id || row.consumed_asset_version_id || row.consumed_at) {
      if (samePackageTarget(row, requested) && row.tenant_id === requested.tenantId) return replay();
      throw fail(409, 'APPROVAL_ALREADY_CONSUMED', 'approval was already consumed for a different target', {
        packageReleaseId: row.consumed_package_release_id ?? null,
        assetVersionId: row.consumed_asset_version_id ?? null,
        digest: row.consumed_digest ?? null,
      });
    }
    if (row.expires_at != null && ms(row.expires_at) <= now.getTime()) {
      throw fail(409, 'APPROVAL_EXPIRED', 'approval has expired');
    }
    const projected = projectedStatus(row, now);
    if (projected === 'REVOKED' || row.status === 'REVOKED') throw fail(409, 'APPROVAL_REVOKED', 'approval was revoked');
    if (projected !== 'APPROVED' || row.status !== 'APPROVED') {
      throw fail(409, 'APPROVAL_NOT_APPROVED', `status ${projected} cannot be consumed`);
    }
    if (row.tenant_id !== requested.tenantId) throw fail(409, 'APPROVAL_TENANT_MISMATCH', 'approval tenant does not match the package release tenant');
    const payload = payloadObject(row.payload);
    let current: string | null = null;
    try { current = payload ? approvalPayloadHash(payload) : null; } catch { current = null; }
    if (!payload || current !== row.payload_hash) {
      throw fail(409, 'APPROVAL_PAYLOAD_MISMATCH', 'stored payload no longer matches its payloadHash');
    }
    if (isNonEmptyString(payload.tenantId) && payload.tenantId.trim() !== requested.tenantId) {
      throw fail(409, 'APPROVAL_TENANT_MISMATCH', 'approval payload tenant does not match the package release tenant');
    }
    if (isNonEmptyString(payload.assetVersionId)) {
      throw fail(409, 'APPROVAL_TARGET_UNBOUND', 'approval binds an asset version and cannot be consumed as a package release');
    }
    const binding = packageReleaseBindingOf(payload);
    if (!binding) throw fail(409, 'APPROVAL_TARGET_UNBOUND', 'approval does not bind action, resource, package release and digest');
    if (binding.action !== requested.action) throw fail(409, 'APPROVAL_ACTION_MISMATCH', 'approval action does not match this package release');
    if (binding.resource !== requested.resource) throw fail(409, 'APPROVAL_RESOURCE_MISMATCH', 'approval resource does not match this package release');
    if (binding.packageReleaseId !== requested.packageReleaseId) throw fail(409, 'APPROVAL_RELEASE_MISMATCH', 'approval package release does not match this release');
    if (binding.digest !== requested.digest) throw fail(409, 'APPROVAL_DIGEST_MISMATCH', 'approval digest does not match this package release');
    const decisions = (await tx.query(
      `SELECT approver_id FROM approval_decisions
        WHERE approval_id=$1 AND decision='APPROVE' AND approver_id IS NOT NULL`,
      [row.id],
    )).rows;
    const sod = sodPrincipalsOf(approvalKind(row.approval_type), row);
    const approvers: string[] = [];
    const seen = new Set<string>();
    let sodHit = false;
    for (const decision of decisions) {
      const approver = String(decision.approver_id).trim();
      if (!approver) continue;
      if (sod.some((principal) => samePrincipal(principal, approver))) { sodHit = true; continue; }
      const key = approver.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      approvers.push(approver);
    }
    if (sodHit) throw fail(403, 'APPROVAL_SOD_VIOLATION', 'requester cannot be an approver of the approval being consumed');
    const required = requiredApproverCountOf(row);
    if (approvers.length < required) {
      if (required >= SEC_APPROVAL_FOUR_EYES_COUNT) {
        throw fail(409, 'APPROVAL_SECOND_APPROVER_REQUIRED', 'approval does not have enough distinct approvers', {
          requiredApproverCount: required, distinctApprovers: approvers.length,
        }, 'APPROVAL_SECOND_APPROVER_REQUIRED');
      }
      throw fail(409, 'APPROVAL_NOT_APPROVED', 'approval does not have the required approvers');
    }
    if (requested.approverId && !approvers.some((approver) => samePrincipal(approver, requested.approverId))) {
      throw fail(409, 'APPROVAL_APPROVER_MISMATCH', 'approverId is not one of the recorded approvers');
    }
    const recordedApprover = [...approvers].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join(',');
    const consumedAt = now.toISOString();
    const updated = (await tx.query(
      `UPDATE approvals
          SET status='CONSUMED', consumed_at=$2, consumed_package_release_id=$3, consumed_digest=$4,
              consumed_action=$5, consumed_resource=$6, consumed_approver_id=$7, updated_at=$2
        WHERE id=$1 AND status='APPROVED' AND consumed_at IS NULL
          AND consumed_asset_version_id IS NULL AND consumed_package_release_id IS NULL
        RETURNING *`,
      [row.id, consumedAt, requested.packageReleaseId, requested.digest, requested.action, requested.resource, recordedApprover],
    )).rows[0];
    if (!updated) throw fail(409, 'APPROVAL_ALREADY_CONSUMED', 'approval was consumed concurrently');
    await auditAllow(tx, {
      ...entry,
      reason: 'APPROVAL_CONSUMED',
      dataScope: {
        ...entry.dataScope,
        decisionId: input.decisionId ?? null,
        approverId: recordedApprover,
        consumedAt,
        kind: row.approval_type,
      },
    });
    await enqueueOutbox(tx, 'approval', row.id, 'approval.consumed.v1', {
      approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref,
      action: requested.action, resource: requested.resource, packageReleaseId: requested.packageReleaseId,
      digest: requested.digest, approverId: recordedApprover, consumedAt,
    });
    return {
      approvalId: updated.id, status: 'CONSUMED', consumedAt: iso(updated.consumed_at), tenantId: updated.tenant_id,
      action: updated.consumed_action, resource: updated.consumed_resource, packageReleaseId: updated.consumed_package_release_id,
      digest: updated.consumed_digest, approverId: updated.consumed_approver_id ?? null, idempotentReplay: false,
    };
  } catch (error) {
    if (isApprovalError(error) && error.status !== 503 && !error.audited) {
      const decisionId = input?.denyDecisionId?.(error.code) ?? null;
      await auditDeny(ctx?.auditPool, {
        ...entry,
        reason: error.auditReason ?? error.code,
        dataScope: { ...entry.dataScope, decisionId, code: error.code },
      });
      error.audited = true;
    }
    throw error;
  }
}

// ============================ 过期 sweep（Q-09） ============================

/** 鉴权同 decision-log-2026-11-13.md N2 / RUN-01（契约勘误 E-11）：不因 AUTH_DISABLED 跳过（AUTH_DISABLED 下钩子注入 dev admin）。 */
function requireSweepOperator(auth: Auth): void {
  if (auth.nodeId || auth.serviceId || auth.nodeEnrollment) throw fail(403, 'APPROVAL_SWEEP_HUMAN_ONLY', 'node or service principals cannot run the approval expiry sweep');
  if (!auth.userId) throw fail(401, 'HUMAN_IDENTITY_REQUIRED', 'approval expiry sweep requires an authenticated user');
  if (!hasAnyRole(auth, APPROVAL_SWEEP_ROLES)) throw fail(403, 'AUTHZ_DENIED', `approval expiry sweep requires one of: ${APPROVAL_SWEEP_ROLES.join(',')}`);
}

/** 过期扫描：同一事务内 CAS 置 EXPIRED，逐行写审计与 outbox；每批 ≤200。端点不接受 now 注入。 */
export async function sweepExpiredApprovals(pool: Pool, input: { tenantId: string; actor: string; requestId: string; now?: Date }) {
  const now = input.now ?? new Date();
  return inTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `WITH picked AS MATERIALIZED (
         SELECT id FROM approvals WHERE tenant_id=$1 AND status='PENDING' AND expires_at <= $2
          ORDER BY expires_at, id LIMIT ${SEC_APPROVAL_SWEEP_BATCH_LIMIT} FOR UPDATE SKIP LOCKED)
       UPDATE approvals a SET status='EXPIRED', updated_at=$2
         FROM picked WHERE a.id = picked.id AND a.status='PENDING'
       RETURNING a.id, a.tenant_id, a.approval_type, a.subject_ref`,
      [input.tenantId, now.toISOString()],
    );
    for (const row of rows) {
      // D-03：sweep 使用独立 canonical Action（不再挂靠 sec.approval.decide），审计可区分系统过期与人工决策；
      // D-08：调用者口径不变（admin / automation-operator），独立 Action 只影响审计归属。
      await auditAllow(client, { actor: input.actor, resource: `approval:${row.id}`, action: SEC_APPROVAL_ACTIONS.sweep, requestId: input.requestId,
        reason: 'APPROVAL_EXPIRED', dataScope: { kind: row.approval_type, source: 'SWEEP' } });
      await enqueueOutbox(client, 'approval', row.id, 'approval.expired.v1', { approvalId: row.id, tenantId: row.tenant_id, kind: row.approval_type, subjectRef: row.subject_ref, source: 'SWEEP' });
    }
    return { tenantId: input.tenantId, expired: rows.map((r: any) => r.id), count: rows.length };
  });
}

// ============================ 列表 / 详情（GET 不写库，Q-09 / E-11） ============================

/**
 * 状态过滤（D-02）：入参接受目标词表与一期旧值（INVALIDATED／WITHDRAWN → STALE／REVOKED），
 * 也接受只读历史态 UNKNOWN（隔离取证）。返回目标态集合；SQL 侧再展开到库内可能的旧值。
 * 词表大小写敏感（保持一期 `status=pending` → 400 APPROVAL_QUERY_INVALID 的既有口径）。
 */
function parseApprovalStatusList(value: unknown): string[] | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw fail(400, 'APPROVAL_QUERY_INVALID', 'status must be a comma-separated string');
  const out: string[] = [];
  for (const raw of value.split(',').map((item) => item.trim()).filter(Boolean)) {
    const normalized = (APPROVAL_STATUS as readonly string[]).includes(raw)
      ? raw
      : (APPROVAL_STATUS_LEGACY_MAP as Readonly<Record<string, string>>)[raw] ?? null;
    const accepted = normalized ?? ((APPROVAL_STATUS_READ_ONLY_LEGACY as readonly string[]).includes(raw) ? raw : null);
    if (!accepted) throw fail(400, 'APPROVAL_QUERY_INVALID', `status has an unsupported value ${raw}`);
    if (!out.includes(accepted)) out.push(accepted);
  }
  return out.length ? out : null;
}

function parseList(value: unknown, allowed: readonly string[], name: string): string[] | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw fail(400, 'APPROVAL_QUERY_INVALID', `${name} must be a comma-separated string`);
  const items = value.split(',').map((v) => v.trim()).filter(Boolean);
  for (const item of items) if (!allowed.includes(item)) throw fail(400, 'APPROVAL_QUERY_INVALID', `${name} has an unsupported value ${item}`);
  return items.length ? items : null;
}

function decodeCursor(value: unknown): { c: string; i: string } | null {
  if (value === undefined || value === null || value === '') return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
    if (typeof parsed?.c === 'string' && !Number.isNaN(Date.parse(parsed.c)) && typeof parsed?.i === 'string') return parsed;
  } catch { /* fallthrough */ }
  throw fail(400, 'APPROVAL_QUERY_INVALID', 'cursor is invalid');
}
const encodeCursor = (row: any) => Buffer.from(JSON.stringify({ c: iso(row.created_at), i: row.id }), 'utf8').toString('base64url');

export async function listApprovals(pool: Pool, req: FastifyRequest, now: Date = new Date()) {
  const auth = authOf(req);
  requireReader(auth);
  const q = (req.query ?? {}) as any;
  const tenants = visibleTenants(req, q.tenantId);
  const kinds = parseList(q.kind, APPROVAL_KIND, 'kind');
  const statuses = parseApprovalStatusList(q.status);
  const activation = parseList(q.activationState, ACTIVATION_STATE, 'activationState');
  let limit = SEC_APPROVAL_LIST_DEFAULT_LIMIT;
  if (q.limit !== undefined && q.limit !== '') {
    const n = Number(q.limit);
    if (!Number.isInteger(n) || n < 1 || n > SEC_APPROVAL_LIST_MAX_LIMIT) throw fail(400, 'APPROVAL_QUERY_INVALID', `limit must be an integer between 1 and ${SEC_APPROVAL_LIST_MAX_LIMIT}`);
    limit = n;
  }
  const cursor = decodeCursor(q.cursor);
  for (const key of ['subjectRef', 'requesterId']) if (q[key] !== undefined && typeof q[key] !== 'string') throw fail(400, 'APPROVAL_QUERY_INVALID', `${key} must be a string`);
  const args: unknown[] = [];
  const where: string[] = [];
  const p = (value: unknown) => { args.push(value); return `$${args.length}`; };
  if (tenants) where.push(`tenant_id = ANY(${p(tenants)}::text[])`);
  if (kinds) where.push(`approval_type = ANY(${p(kinds)}::text[])`);
  if (statuses) {
    // 读投影（E-11）：PENDING 只含未超期；EXPIRED 含已持久化的 EXPIRED 与超期未扫的 PENDING。
    const parts: string[] = [];
    const plain = statuses.filter((s) => s !== 'PENDING' && s !== 'EXPIRED');
    if (plain.length) parts.push(`status = ANY(${p([...new Set(plain.flatMap((status) => approvalStatusStorageValues(status as ApprovalStatus)))] as string[])}::text[])`);
    // 只在需要时间投影时追加参数：仅按 APPROVED 等过滤时留下未使用的 $n 会让 PG 报 "could not determine data type"。
    const nowRef = () => `${p(now.toISOString())}::timestamptz`;
    if (statuses.includes('PENDING')) parts.push(`(status='PENDING' AND expires_at > ${nowRef()})`);
    if (statuses.includes('EXPIRED')) parts.push(`(status='EXPIRED' OR (status='PENDING' AND expires_at <= ${nowRef()}))`);
    where.push(`(${parts.join(' OR ')})`);
  }
  if (activation) where.push(`activation_state = ANY(${p(activation)}::text[])`);
  if (q.subjectRef) where.push(`subject_ref = ${p(q.subjectRef)}`);
  if (q.requesterId) where.push(`lower(btrim(requester_principal_id)) = lower(btrim(${p(q.requesterId)}))`);
  if (cursor) where.push(`(created_at, id) < (${p(cursor.c)}::timestamptz, ${p(cursor.i)})`);
  const sql = `SELECT * FROM approvals ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT ${p(limit + 1)}`;
  const { rows } = await pool.query(sql, args);
  const items = rows.slice(0, limit);
  return { items: items.map((row: any) => summary(row, now)), nextCursor: rows.length > limit ? encodeCursor(items[items.length - 1]) : null };
}

export async function getApprovalDetail(pool: Pool, req: FastifyRequest, now: Date = new Date()) {
  const auth = authOf(req);
  requireReader(auth);
  const approvalId = approvalIdParam(req);
  await preRead(pool, req, approvalId);
  const row = (await pool.query('SELECT * FROM approvals WHERE id=$1', [approvalId])).rows[0];
  if (!row) throw fail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
  const decisions = (await pool.query('SELECT id, approver_id, decision, reason, decided_at FROM approval_decisions WHERE approval_id=$1 ORDER BY decided_at, id', [approvalId])).rows;
  let current: string | null = null;
  try { current = row.payload == null ? null : approvalPayloadHash(row.payload); } catch { current = null; }
  const def = approvalKind(row.approval_type);
  const status = projectedStatus(row, now);
  const caller = String(auth.userId ?? (auth.serviceId ? `service:${auth.serviceId}` : 'dev'));
  const human = authDisabled() || (!auth.serviceId && !auth.nodeId);
  const requiredApproverCount = requiredApproverCountOf(row);
  const approvalsReceived = Number(row.approvals_received ?? 0);
  // 四眼进度：以 decisions 里的不同主体为准，canDecide 对被申请人 SoD 与已投票者都为 false。
  const distinctApprovers = new Set(
    decisions.filter((d: any) => d.decision === 'APPROVE' && d.approver_id != null).map((d: any) => String(d.approver_id).trim().toLowerCase()),
  ).size;
  const callerAlreadyDecided = decisions.some((d: any) => samePrincipal(d.approver_id, caller));
  const canDecide = Boolean(def) && status === 'PENDING' && human && canDecideKind(auth, def!)
    && !callerAlreadyDecided && !sodPrincipalsOf(def, row).some((x) => samePrincipal(x, caller));
  // E-12-4a：canWithdraw 同时覆盖申请人本人与同租户 mkt.*.manage 代撤。
  const canWithdraw = withdrawEnabled() && status === 'PENDING' && authorizeWithdraw(auth, row) !== null;
  return {
    ...summary(row, now),
    payload: row.payload ?? null,
    payloadHashCurrent: current,
    payloadHashResult: current === null ? 'UNKNOWN' : current === row.payload_hash ? 'MATCH' : 'MISMATCH',
    invalidReason: row.invalid_reason ?? null,
    decisions: decisions.map((d: any) => ({ decisionId: d.id, approverId: d.approver_id, decision: d.decision, reason: d.reason, decidedAt: iso(d.decided_at) })),
    // 四眼显式进度与等待原因：第一票后 PENDING、还差一票时必须能看出来。
    distinctApproverCount: distinctApprovers,
    approvalsRemaining: Math.max(requiredApproverCount - approvalsReceived, 0),
    secondApproverRequired: status === 'PENDING' && requiredApproverCount >= SEC_APPROVAL_FOUR_EYES_COUNT && approvalsReceived < requiredApproverCount,
    ...(status === 'PENDING' && requiredApproverCount >= SEC_APPROVAL_FOUR_EYES_COUNT && approvalsReceived < requiredApproverCount
      ? { pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED' } : {}),
    activationReceipt: null,
    riskChange: null,
    diff: null,
    auditRefs: null,
    capabilities: { canDecide, canWithdraw, requiresNonce: true },
  };
}

// ============================ HTTP 创建（Q-04：只放行 serviceId==='sec'） ============================

function requireSecService(auth: Auth): void {
  if (authDisabled()) return;
  if (auth.serviceId === 'sec') return;
  if (auth.nodeId || auth.nodeEnrollment || auth.serviceId || auth.userId) {
    throw fail(403, 'AUTHZ_DENIED', 'approval creation over HTTP is limited to the sec service identity', undefined, 'APPROVAL_CREATE_SERVICE_ONLY');
  }
  throw fail(401, 'SERVICE_IDENTITY_REQUIRED', 'approval creation requires an authenticated service identity');
}

// ============================ 注册 ============================

export function registerSecApprovals(app: FastifyInstance, pool: Pool) {
  // 创建：薄封装，主路径是进程内 createApproval。
  app.post(SEC_APPROVALS_PATH, route(pool, SEC_APPROVAL_ACTIONS.request, () => 'approval:new', async (req, reply) => {
    const auth = authOf(req);
    requireSecService(auth);
    const body = (req.body ?? {}) as any;
    const header = req.headers['idempotency-key'];
    const headerKey = Array.isArray(header) ? header[0] : header;
    if (headerKey !== undefined && body.idempotencyKey !== undefined && body.idempotencyKey !== null && String(body.idempotencyKey) !== String(headerKey)) {
      throw fail(400, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency-Key header and body.idempotencyKey differ');
    }
    const tenantId = authDisabled()
      ? (typeof body.tenantId === 'string' && body.tenantId ? body.tenantId : 'default')
      : singleTenant(req, body.tenantId === '' || body.tenantId === null ? undefined : body.tenantId);
    const ctx = approvalContextFromRequest(req, pool);
    if (!ctx.principalId) ctx.principalId = 'dev';
    const result = await inTransaction(pool, (client) => createApproval(client, ctx, {
      kind: body.kind, tenantId, subjectType: body.subjectType, subjectRef: body.subjectRef, payload: body.payload,
      payloadHash: body.payloadHash, policyVersion: body.policyVersion, expiresAt: body.expiresAt,
      idempotencyKey: headerKey ?? body.idempotencyKey ?? null, requester: body.requester ?? null,
    }));
    const { idempotentReplay, ...rest } = result;
    if (idempotentReplay) reply.header('Idempotent-Replay', 'true');
    return reply.code(idempotentReplay ? 200 : 201).send(rest);
  }));

  app.get(SEC_APPROVALS_PATH, route(pool, SEC_APPROVAL_ACTIONS.read, () => 'approval:*', async (req) => listApprovals(pool, req)));

  // 过期 sweep：部署方每 60 秒调用一次；进程内不起定时器；不接受 now 注入（E-11）。
  // D-03：独立 canonical Action sec.approval.sweep；D-08：调用者仍是 admin / automation-operator（requireSweepOperator 不变）。
  app.post(SEC_APPROVAL_SWEEP_PATH, route(pool, SEC_APPROVAL_ACTIONS.sweep, () => 'approval:*', async (req) => {
    const auth = authOf(req);
    requireSweepOperator(auth);
    const tenantId = singleTenant(req, (req.query as any)?.tenantId);
    return sweepExpiredApprovals(pool, { tenantId, actor: String(auth.userId ?? 'dev'), requestId: requestIdOf(req) });
  }));

  app.get(`${SEC_APPROVALS_PATH}/:approvalId`, route(pool, SEC_APPROVAL_ACTIONS.read, (req) => `approval:${approvalIdParam(req)}`, async (req) => getApprovalDetail(pool, req)));

  app.post(`${SEC_APPROVALS_PATH}/:approvalId/decision-nonce`, route(pool, SEC_APPROVAL_ACTIONS.decide, (req) => `approval:${approvalIdParam(req)}`,
    async (req, _reply, entry) => issueDecisionNonce(pool, req, entry)));

  app.post(`${SEC_APPROVALS_PATH}/:approvalId/decide`, route(pool, SEC_APPROVAL_ACTIONS.decide, (req) => `approval:${approvalIdParam(req)}`,
    async (req, _reply, entry) => decideApproval(pool, req, entry)));

  // D-03：撤回使用独立 canonical Action sec.approval.withdraw（申请人本人或同租户 mkt.*.manage 代撤）。
  app.post(`${SEC_APPROVALS_PATH}/:approvalId/withdraw`, route(pool, SEC_APPROVAL_ACTIONS.withdraw, (req) => `approval:${approvalIdParam(req)}`,
    async (req, _reply, entry) => withdrawApproval(pool, req, entry)));
}
