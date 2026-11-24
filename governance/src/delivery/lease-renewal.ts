// EAAGP-C2-LEASE / C2-3（task-14）：执行期 Lease 自动续租 + 宽限期 + 暂停/终止。
//
// 权威契约：docs/contracts/lease-renewal-api.md（端点/鉴权/请求响应/错误码/幂等/宽限/node 行为）
//           docs/contracts/lease-generation.md（普通续租**不递增** generation；last_renewed_at/grace）
//           docs/contracts/lease-vs-authz.md（续租不得替代授权）
//
// 端点：POST /api/v1/market/sessions/:sessionId/lease/renew
//   - 认证：节点身份（mTLS → req.auth.nodeId）+ 会话绑定资源门禁（evaluateSessionResourceAccess）；
//     人类/服务身份一律拒绝（NODE_IDENTITY_REQUIRED）。
//   - 校验顺序按契约 §3：身份 → 会话归属 → lease 存在 → 同 session → 同 tenant → generation →
//     状态 → sequence → 窗口 → Grant/资源门禁 → 事务内复核 expires_at/grace → 同行走廊更新。
//   - 成功：last_renewed_at=now、expires_at 延长、sequence+1、renewal_grace_until=NULL、generation **不变**。
//   - 幂等：Idempotency-Key 作用域含 sessionId；同键同载荷重放首次响应（不重复递增 sequence）。
//   - 跨会话：同一 (tenant, actor, key) 只允许绑定一个 session；判定与 canonical 首记录写入
//     在同一把键级 `pg_advisory_xact_lock` 内完成（C2-13 / QA O-3），并发下恰好一个成功。
//   - 报错复用已注册 action `mkt.session.heartbeat`，但审计 `data_scope.operation='lease.renew'`
//     与既有 heartbeat 明确区分（Task Order §9 前置条件 1）。
//
// 宽限（契约 §5）：
//   - 可重试失败（资源门禁 retryable / 依赖不可用）→ 写 renewal_grace_until=now+LEASE_RENEW_GRACE_SECONDS，
//     返回 503 LEASE_RENEW_UNAVAILABLE；
//   - 宽限结束仍失败 → 由 enforceLeaseRenewalGrace 把 Lease 置 EXPIRED（generation+1）并终止绑定任务，
//     错误码 LEASE_RENEW_FAILED（区别于清扫的 LEASE_EXPIRED）；不得静默继续。
//   - 不可重试错误（403/404/409）不写宽限，直接拒绝。
//
// 锁序（与 fleet-v1.assertRunningLeaseGate / lease-sweep 一致，防死锁）：
//   每个任务事务固定 task_run → task_run_lease_binding → market_lease；无绑定任务的 lease 单独事务只锁 lease。
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { digestContent } from '../compiler.js';
import { evaluateSessionResourceAccess, type ResourceIdentity } from '../flt-dsh-resource.js';
import {
  abortIdempotency,
  beginIdempotency,
  completeIdempotency,
  type BeginOutcome,
  type IdempotencyScope,
} from '../idempotency.js';
import { grantSnapshotForSession, isGrantFailure } from '../market/grant.js';
import { enqueueOutbox } from '../outbox.js';
import { assertSystemSweepTransition, assertTaskRunTransition } from '../task-run-state.js';
import { terminationRecord } from '../task-run-review.js';
import { applySessionLeaseRenewalGrace, renewSessionLease, type SessionLease } from './session-lease.js';
import {
  fail,
  iso,
  loadDeliverySigningConfig,
  SESSION_LEASE_SCHEMA_VERSION,
  type SigningConfig,
} from './schema.js';
import { loadSession } from './session-store.js';

export const LEASE_RENEW_PATH = '/api/v1/market/sessions/:sessionId/lease/renew';
export const LEASE_RENEW_ACTION = 'mkt.session.heartbeat';
/** 审计口径：与既有 heartbeat 必须可区分（Task Order §9 前置条件 1）。 */
export const LEASE_RENEW_OPERATION = 'lease.renew';
export const LEASE_RENEW_GRACE_ENV = 'LEASE_RENEW_GRACE_SECONDS';
export const LEASE_RENEW_GRACE_SECONDS_DEFAULT = 300;
/** 契约 §2.1：请求 TTL 上限（建议 ≤ 当前 TTL 的 2 倍）。 */
export const LEASE_RENEW_MAX_TTL_FACTOR = 2;
/** 宽限结束的任务终止链错误码（与 LEASE_EXPIRED 可区分）。 */
export const LEASE_RENEW_FAILED = 'LEASE_RENEW_FAILED';
/** 可重试的续租失败（写宽限；节点退避重试）。 */
export const LEASE_RENEW_UNAVAILABLE = 'LEASE_RENEW_UNAVAILABLE';
export const LEASE_RENEW_GRACE_SOURCE = 'LEASE_RENEW_GRACE';
export const LEASE_RENEW_TASK_AUDIT_ACTION = 'run.task.control';
export const LEASE_RENEW_BATCH_LIMIT = 200;

const TERMINAL_TASK_STATUSES = [
  'COMPLETED', 'FAILED', 'CANCELLED', 'ARCHIVED', 'TERMINATED', 'TERMINATED_UNCERTAIN',
] as const;

/** 宽限结束必须收口的执行中状态；其余状态不越权改（由各自流程处理）。 */
const LEASE_RENEW_ABORTABLE_STATUSES = ['RUNNING', 'CANCEL_REQUESTED', 'AWAITING_REVIEW', 'DISPATCHING'] as const;

type ApiFailure = { status: number; code: string; message: string; details?: unknown };
type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

type SessionAuth = {
  nodeId?: string;
  tenantId?: string;
  serviceId?: string;
  userId?: string;
  fingerprint?: string;
};

const authDisabled = () => process.env.AUTH_DISABLED === 'true';
const authOf = (req: FastifyRequest): SessionAuth => ((req as FastifyRequest & { auth?: SessionAuth }).auth ?? {});
const requestIdOf = (req: FastifyRequest): string => String((req as any).id ?? req.headers['x-request-id'] ?? randomUUID());

function isApiFailure(value: unknown): value is ApiFailure {
  return Boolean(value && typeof value === 'object' && 'status' in value && 'code' in value);
}

function sendFailure(reply: FastifyReply, req: FastifyRequest, error: ApiFailure) {
  const body: { error: { code: string; message: string; requestId: string; details?: unknown } } = {
    error: { code: error.code, message: error.message, requestId: requestIdOf(req) },
  };
  if (error.details !== undefined) body.error.details = error.details;
  return reply.code(error.status).send(body);
}

function respondFailure(reply: FastifyReply, req: FastifyRequest, error: unknown) {
  if (isApiFailure(error) || isGrantFailure(error)) return sendFailure(reply, req, error as ApiFailure);
  throw error;
}

function headerOf(req: FastifyRequest, name: string): string | null {
  const value = req.headers[name.toLowerCase()];
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first.trim() ? first.trim() : null;
}

function asObject(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : null;
}

/** 任意时间投影 → ISO（DB 列是 Date，签名体是 string；都不得静默失败）。 */
function isoOf(value: unknown): string {
  const ms = value instanceof Date ? value.getTime() : Date.parse(String(value));
  if (!Number.isFinite(ms)) fail(500, 'LEASE_TIMESTAMP_INVALID', `invalid lease timestamp: ${String(value)}`);
  return new Date(ms).toISOString();
}

/** 宽限秒数：正数才生效，否则回落默认 300s（契约 §5：由 DELIV 配置）。 */
export function leaseRenewGraceSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env[LEASE_RENEW_GRACE_ENV]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : LEASE_RENEW_GRACE_SECONDS_DEFAULT;
}

export function leaseRenewMaxTtlSeconds(currentTtlSeconds: number): number {
  const current = Number(currentTtlSeconds);
  const base = Number.isFinite(current) && current > 0 ? Math.floor(current) : LEASE_RENEW_GRACE_SECONDS_DEFAULT;
  return base * LEASE_RENEW_MAX_TTL_FACTOR;
}

/** 行锁内的 Lease 原文（签名体）+ 列为权威投影；历史 Lease 缺新字段按契约缺省解释。 */
export function leaseFromRow(row: Record<string, any>): SessionLease {
  const signed = asObject(row.lease) ?? {};
  const generation = Number(row.lease_generation);
  return {
    schemaVersion: String(signed.schemaVersion ?? SESSION_LEASE_SCHEMA_VERSION),
    leaseId: String(row.lease_id),
    sessionId: String(row.session_id),
    tenantId: String(row.tenant_id),
    resourceId: String(row.resource_id ?? signed.resourceId ?? ''),
    sessionManifestDigest: String(row.session_manifest_digest ?? signed.sessionManifestDigest ?? ''),
    issuedAt: isoOf(row.issued_at ?? signed.issuedAt),
    expiresAt: isoOf(row.expires_at ?? signed.expiresAt),
    renewAfter: isoOf(row.renew_after ?? signed.renewAfter),
    ttlSeconds: Number(row.ttl_seconds ?? signed.ttlSeconds ?? 300),
    sequence: Number(row.sequence),
    nonce: String(row.nonce ?? signed.nonce ?? ''),
    revocationEpoch: Number(row.revocation_epoch ?? signed.revocationEpoch ?? 1),
    status: String(row.status) as SessionLease['status'],
    signingKeyId: String(row.signing_key_id ?? signed.signingKeyId ?? ''),
    leaseGeneration: Number.isInteger(generation) && generation >= 1
      ? generation
      : Number(signed.leaseGeneration ?? 1),
    lastRenewedAt: row.last_renewed_at ? isoOf(row.last_renewed_at) : (signed.lastRenewedAt ?? null),
    renewalGraceUntil: row.renewal_grace_until ? isoOf(row.renewal_grace_until) : (signed.renewalGraceUntil ?? null),
    ...(asObject(signed.signature) ? { signature: signed.signature } : {}),
  } as SessionLease;
}

export function leaseRenewalResponse(lease: SessionLease) {
  return {
    leaseId: lease.leaseId,
    sessionId: lease.sessionId,
    tenantId: lease.tenantId,
    status: lease.status,
    sequence: lease.sequence,
    leaseGeneration: lease.leaseGeneration ?? 1,
    issuedAt: lease.issuedAt,
    renewAfter: lease.renewAfter,
    leaseExpiresAt: lease.expiresAt,
    lastRenewedAt: lease.lastRenewedAt ?? null,
    renewalGraceUntil: lease.renewalGraceUntil ?? null,
    revocationEpoch: lease.revocationEpoch,
    signature: lease.signature ?? null,
  };
}

async function writeAudit(db: Db, input: {
  actor: string;
  resource: string;
  action?: string;
  allowed: boolean;
  dataScope: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.query(
      'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,$5)',
      [
        input.actor,
        input.resource,
        input.action ?? LEASE_RENEW_ACTION,
        JSON.stringify({ operation: LEASE_RENEW_OPERATION, ...input.dataScope }),
        input.allowed,
      ],
    );
  } catch (error: any) {
    // 成功路径的审计与业务同事务（失败即回滚）；宽限/拒绝路径 best-effort。
    if (input.allowed) throw error;
    console.warn(`[lease-renew] audit write failed: ${String(error?.message ?? error).slice(0, 200)}`);
  }
}

// ==================== 失败 → 宽限 ====================

export interface RecordLeaseRenewalFailureInput {
  tenantId: string;
  leaseId: string;
  actor: string;
  reasonCode: string;
  requestId?: string;
  now?: Date;
  signing?: SigningConfig;
  graceSeconds?: number;
}

export interface RecordLeaseRenewalFailureResult {
  leaseId: string;
  graceUntil: string;
  priorGraceUntil: string | null;
}

/**
 * 续租失败 → 写 `renewal_grace_until`（契约 §5）。幂等：
 * 已有未过期宽限时**不延长**（防止无限重试把降级窗口永久续命），保留首次宽限截止。
 * Lease 已过期/非 ACTIVE 时不写宽限（交由过期清扫处置）。
 */
export async function recordLeaseRenewalFailure(
  pool: Pool,
  input: RecordLeaseRenewalFailureInput,
): Promise<RecordLeaseRenewalFailureResult | null> {
  const now = input.now ?? new Date();
  const signing = input.signing ?? loadDeliverySigningConfig('session-lease');
  const graceSeconds = input.graceSeconds ?? leaseRenewGraceSeconds();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = (await client.query('SELECT * FROM market_lease WHERE lease_id=$1 FOR UPDATE', [input.leaseId])).rows[0];
    if (!row || row.tenant_id !== input.tenantId || row.status !== 'ACTIVE') {
      await client.query('ROLLBACK');
      return null;
    }
    if (Date.parse(isoOf(row.expires_at)) <= now.getTime()) {
      await client.query('ROLLBACK');
      return null;
    }
    const priorGraceUntil = row.renewal_grace_until ? isoOf(row.renewal_grace_until) : null;
    const priorGraceActive = priorGraceUntil !== null && Date.parse(priorGraceUntil) > now.getTime();
    const graceUntil = priorGraceActive ? priorGraceUntil : iso(now.getTime() + graceSeconds * 1000);
    const graceLease = applySessionLeaseRenewalGrace(leaseFromRow(row), { now, graceUntil, signing });
    await client.query(
      `UPDATE market_lease
          SET renewal_grace_until=$2, lease=$3, signing_key_id=$4, updated_at=now()
        WHERE lease_id=$1 AND status='ACTIVE'`,
      [input.leaseId, graceUntil, JSON.stringify(graceLease), graceLease.signingKeyId],
    );
    await writeAudit(client, {
      actor: input.actor,
      resource: `market_lease:${input.leaseId}`,
      allowed: true,
      dataScope: {
        event: 'LEASE_RENEW_FAILED',
        leaseId: input.leaseId,
        sessionId: row.session_id,
        tenantId: row.tenant_id,
        reasonCode: input.reasonCode,
        retryable: true,
        graceUntil,
        requestId: input.requestId ?? null,
      },
    });
    if (!priorGraceActive) {
      await writeAudit(client, {
        actor: input.actor,
        resource: `market_lease:${input.leaseId}`,
        allowed: true,
        dataScope: {
          event: 'LEASE_GRACE_ENTERED',
          leaseId: input.leaseId,
          sessionId: row.session_id,
          graceUntil,
          requestId: input.requestId ?? null,
        },
      });
    }
    await client.query('COMMIT');
    return { leaseId: input.leaseId, graceUntil, priorGraceUntil };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// ==================== 宽限结束 → 过期 + 任务终止 ====================

export interface LeaseRenewalGraceExpired {
  leaseId: string;
  tenantId: string;
  sessionId: string;
  generationBefore: number;
  generationAfter: number;
  graceUntil: string;
}

export interface LeaseRenewalGraceResult {
  tenantId: string;
  now: string;
  expiredLeases: LeaseRenewalGraceExpired[];
  terminatedTasks: string[];
  skipped: Array<{ target: string; reason: string }>;
}

async function expireLeaseAfterGrace(
  pool: Pool,
  input: { tenantId: string; actor: string; now: Date; leaseId: string },
): Promise<LeaseRenewalGraceExpired | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = (await client.query('SELECT * FROM market_lease WHERE lease_id=$1 FOR UPDATE', [input.leaseId])).rows[0];
    if (!row || row.tenant_id !== input.tenantId || row.status !== 'ACTIVE'
      || !row.renewal_grace_until || Date.parse(isoOf(row.renewal_grace_until)) > input.now.getTime()) {
      await client.query('ROLLBACK');
      return null;
    }
    const generationBefore = Number(row.lease_generation ?? 1);
    const updated = (await client.query(
      `UPDATE market_lease SET status='EXPIRED', lease_generation=lease_generation+1, updated_at=now()
        WHERE lease_id=$1 AND status='ACTIVE' AND renewal_grace_until IS NOT NULL AND renewal_grace_until <= $2
        RETURNING lease_generation`,
      [input.leaseId, input.now],
    )).rows[0];
    if (!updated) {
      await client.query('ROLLBACK');
      return null;
    }
    const event: LeaseRenewalGraceExpired = {
      leaseId: input.leaseId,
      tenantId: row.tenant_id,
      sessionId: row.session_id,
      generationBefore,
      generationAfter: Number(updated.lease_generation),
      graceUntil: isoOf(row.renewal_grace_until),
    };
    await writeAudit(client, {
      actor: input.actor,
      resource: `market_lease:${input.leaseId}`,
      allowed: true,
      dataScope: {
        event: 'LEASE_EXPIRED',
        reason: LEASE_RENEW_FAILED,
        source: LEASE_RENEW_GRACE_SOURCE,
        ...event,
      },
    });
    await client.query('COMMIT');
    return event;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** 宽限结束的任务收口：`<来源> → TERMINATION_REQUESTED → TERMINATING → TERMINATED`。 */
async function terminateTaskForRenewFailure(
  client: PoolClient,
  run: Record<string, any>,
  ctx: { actor: string; now: Date; event: LeaseRenewalGraceExpired; lease: Record<string, any> },
): Promise<boolean> {
  const from = String(run.status);
  const chain = [from, 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED'];
  assertSystemSweepTransition(from, 'TERMINATION_REQUESTED');
  if (from === 'AWAITING_REVIEW') {
    // 过期结果不得在复核通过后被判成功（与 lease-sweep 同口径）。
    await client.query(
      `UPDATE review_task SET status='CANCELLED', decided_by=$2, decided_at=$3,
         decision_note='lease renewal grace expired; result is not effective', updated_at=now()
       WHERE task_run_id=$1 AND status='PENDING'`,
      [run.id, `system:${ctx.actor}`, ctx.now.toISOString()],
    );
    await client.query(
      `UPDATE review_gate SET status='VOID', updated_at=now()
        WHERE task_run_id=$1 AND status IN ('GATE_OPEN','AWAITING_DECISION','RESUME_PENDING')`,
      [run.id],
    );
    await client.query(
      `UPDATE review_hold SET status='VOID', release_reason=$2, released_at=$3
        WHERE task_run_id=$1 AND status='HELD'`,
      [run.id, LEASE_RENEW_FAILED, ctx.now.toISOString()],
    );
  }
  const requested = await client.query(
    "UPDATE task_run SET status='TERMINATION_REQUESTED', updated_at=now() WHERE id=$1 AND status=$2 RETURNING id",
    [run.id, from],
  );
  if (!requested.rows[0]) return false;
  assertTaskRunTransition('TERMINATION_REQUESTED', 'TERMINATING');
  const terminating = await client.query(
    "UPDATE task_run SET status='TERMINATING', updated_at=now() WHERE id=$1 AND status='TERMINATION_REQUESTED' RETURNING id",
    [run.id],
  );
  if (!terminating.rows[0]) return false;
  assertTaskRunTransition('TERMINATING', 'TERMINATED');
  const base = terminationRecord({
    reason: LEASE_RENEW_FAILED,
    requestedBy: `system:${ctx.actor}`,
    now: ctx.now,
    chain,
    finalStatus: 'TERMINATED',
  });
  const termination = {
    ...base,
    source: LEASE_RENEW_GRACE_SOURCE,
    fromStatus: from,
    systemReasonClass: 'LEASE_EXPIRED',
    error: {
      code: LEASE_RENEW_FAILED,
      message: 'session lease renewal failed through the whole grace window; the TaskRun was aborted and can never be reported as COMPLETED',
    },
    outcomeKnown: false,
    leaseId: ctx.event.leaseId,
    leaseGenerationBefore: ctx.event.generationBefore,
    leaseGenerationAfter: ctx.event.generationAfter,
    leaseExpiresAt: isoOf(ctx.lease.expires_at),
    renewalGraceUntil: ctx.event.graceUntil,
    releasedBinding: true,
    finalizedBy: `system:${ctx.actor}`,
  };
  const terminated = await client.query(
    "UPDATE task_run SET status='TERMINATED', termination=$2, updated_at=now() WHERE id=$1 AND status='TERMINATING' RETURNING id",
    [run.id, JSON.stringify(termination)],
  );
  if (!terminated.rows[0]) return false;
  await client.query(
    `UPDATE task_run_lease_binding
        SET status='REVOKED', released_at=$2, release_reason=$3
      WHERE task_run_id=$1 AND status='ACTIVE'`,
    [run.id, ctx.now.toISOString(), LEASE_RENEW_FAILED],
  );
  await writeAudit(client, {
    actor: ctx.actor,
    resource: `task_run:${run.id}`,
    action: LEASE_RENEW_TASK_AUDIT_ACTION,
    allowed: true,
    dataScope: {
      event: 'LEASE_RENEW_FAILED_TASK_TERMINATED',
      taskRunId: run.id,
      leaseId: ctx.event.leaseId,
      sessionId: ctx.event.sessionId,
      fromStatus: from,
      chain,
      reason: LEASE_RENEW_FAILED,
      leaseGenerationBefore: ctx.event.generationBefore,
      leaseGenerationAfter: ctx.event.generationAfter,
      renewalGraceUntil: ctx.event.graceUntil,
      error: termination.error,
    },
  });
  await enqueueOutbox(client, 'task_run', run.id, `taskrun.${ctx.event.tenantId}.TERMINATED`, {
    taskRunId: run.id,
    reason: LEASE_RENEW_FAILED,
    source: LEASE_RENEW_GRACE_SOURCE,
    fromStatus: from,
    chain,
    renewalGraceUntil: ctx.event.graceUntil,
  });
  return true;
}

async function processGraceTask(
  pool: Pool,
  input: { tenantId: string; actor: string; now: Date; leaseId: string; taskRunId: string },
): Promise<{ taskRunId: string; action: 'TERMINATED' | 'SKIPPED'; reason?: string; event?: LeaseRenewalGraceExpired }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // 锁序：task_run → binding → market_lease（与 RUNNING 门禁一致，绝不反向）。
    const run = (await client.query('SELECT * FROM task_run WHERE id=$1 FOR UPDATE', [input.taskRunId])).rows[0];
    if (!run) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'RUN_NOT_FOUND' };
    }
    const binding = (await client.query(
      "SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE' FOR UPDATE",
      [input.taskRunId],
    )).rows[0];
    if (!binding || binding.lease_id !== input.leaseId) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'BINDING_CHANGED' };
    }
    const lease = (await client.query('SELECT * FROM market_lease WHERE lease_id=$1 FOR UPDATE', [input.leaseId])).rows[0];
    if (!lease || lease.tenant_id !== input.tenantId || lease.status !== 'ACTIVE') {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'LEASE_NOT_ACTIVE' };
    }
    if (!lease.renewal_grace_until || Date.parse(isoOf(lease.renewal_grace_until)) > input.now.getTime()) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'GRACE_NOT_EXPIRED' };
    }
    const generationBefore = Number(lease.lease_generation ?? 1);
    const updated = (await client.query(
      `UPDATE market_lease SET status='EXPIRED', lease_generation=lease_generation+1, updated_at=now()
        WHERE lease_id=$1 AND status='ACTIVE' AND renewal_grace_until IS NOT NULL AND renewal_grace_until <= $2
        RETURNING lease_generation`,
      [input.leaseId, input.now],
    )).rows[0];
    if (!updated) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'CONCURRENT_UPDATE' };
    }
    const event: LeaseRenewalGraceExpired = {
      leaseId: input.leaseId,
      tenantId: lease.tenant_id,
      sessionId: lease.session_id,
      generationBefore,
      generationAfter: Number(updated.lease_generation),
      graceUntil: isoOf(lease.renewal_grace_until),
    };
    await writeAudit(client, {
      actor: input.actor,
      resource: `market_lease:${input.leaseId}`,
      allowed: true,
      dataScope: {
        event: 'LEASE_EXPIRED',
        reason: LEASE_RENEW_FAILED,
        source: LEASE_RENEW_GRACE_SOURCE,
        taskRunId: run.id,
        ...event,
      },
    });
    const status = String(run.status);
    if ((TERMINAL_TASK_STATUSES as readonly string[]).includes(status)) {
      await client.query('COMMIT');
      return { taskRunId: run.id, action: 'SKIPPED', reason: `STATUS_${status}`, event };
    }
    if (!(LEASE_RENEW_ABORTABLE_STATUSES as readonly string[]).includes(status)) {
      await client.query('COMMIT');
      return { taskRunId: run.id, action: 'SKIPPED', reason: `STATUS_${status}`, event };
    }
    const terminated = await terminateTaskForRenewFailure(client, run, {
      actor: input.actor, now: input.now, event, lease,
    });
    if (!terminated) {
      await client.query('ROLLBACK');
      return { taskRunId: run.id, action: 'SKIPPED', reason: 'CONCURRENT_UPDATE' };
    }
    await client.query('COMMIT');
    return { taskRunId: run.id, action: 'TERMINATED', event };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 宽限结束处置（幂等、可重入）：ACTIVE 且 `renewal_grace_until <= now` 的 Lease →
 * `EXPIRED` + `lease_generation+1`，并终止其 ACTIVE 绑定的执行中任务（`LEASE_RENEW_FAILED`）。
 *
 * 调用方：续租端点（对请求的 lease 惰性执行）与测试/运维显式调用；可将本函数接入后续
 * 周期 sweep（本卡不改 `lease-sweep.ts`，见报告“偏差”）。
 */
export async function enforceLeaseRenewalGrace(
  pool: Pool,
  options: { tenantId: string; actor?: string; now?: Date; leaseId?: string },
): Promise<LeaseRenewalGraceResult> {
  const tenantId = options.tenantId;
  if (!tenantId) fail(400, 'TENANT_REQUIRED', 'tenantId is required');
  const actor = options.actor || 'lease-renew-grace';
  const now = options.now ?? new Date();
  const result: LeaseRenewalGraceResult = {
    tenantId,
    now: now.toISOString(),
    expiredLeases: [],
    terminatedTasks: [],
    skipped: [],
  };
  const seen = new Set<string>();
  const record = (event?: LeaseRenewalGraceExpired) => {
    if (!event || seen.has(event.leaseId)) return;
    seen.add(event.leaseId);
    result.expiredLeases.push(event);
  };

  const args: unknown[] = [tenantId, now];
  let filter = '';
  if (options.leaseId) {
    args.push(options.leaseId);
    filter = ` AND lease_id=$${args.length}`;
  }
  const due = await pool.query(
    `SELECT lease_id FROM market_lease
      WHERE tenant_id=$1 AND status='ACTIVE' AND renewal_grace_until IS NOT NULL AND renewal_grace_until <= $2${filter}
      ORDER BY renewal_grace_until, lease_id
      LIMIT ${LEASE_RENEW_BATCH_LIMIT}`,
    args,
  );
  for (const row of due.rows) {
    const bound = await pool.query(
      `SELECT t.id AS task_run_id
         FROM task_run t
         JOIN task_run_lease_binding b ON b.task_run_id=t.id AND b.status='ACTIVE'
        WHERE b.lease_id=$1
        ORDER BY t.id`,
      [row.lease_id],
    );
    if (!bound.rows.length) {
      record((await expireLeaseAfterGrace(pool, { tenantId, actor, now, leaseId: row.lease_id })) ?? undefined);
      continue;
    }
    for (const task of bound.rows) {
      const outcome = await processGraceTask(pool, {
        tenantId, actor, now, leaseId: row.lease_id, taskRunId: task.task_run_id,
      });
      record(outcome.event);
      if (outcome.action === 'TERMINATED') result.terminatedTasks.push(outcome.taskRunId);
      else if (outcome.reason) result.skipped.push({ target: outcome.taskRunId, reason: outcome.reason });
    }
    if (!seen.has(row.lease_id)) {
      record((await expireLeaseAfterGrace(pool, { tenantId, actor, now, leaseId: row.lease_id })) ?? undefined);
    }
  }
  return result;
}

// ==================== HTTP 端点 ====================

type ParsedRenewalBody = {
  leaseId: string;
  presentedSequence: number;
  leaseGeneration: number;
  ttlSeconds: number | null;
};

function parseRenewalBody(body: Record<string, any>): ParsedRenewalBody {
  const leaseId = typeof body.leaseId === 'string' && body.leaseId.trim() ? body.leaseId.trim() : null;
  if (!leaseId) fail(400, 'INVALID_BODY', 'leaseId is required');
  const presentedSequence = Number(body.presentedSequence);
  if (!Number.isInteger(presentedSequence) || presentedSequence < 1) {
    fail(400, 'LEASE_SEQUENCE_INVALID', 'presentedSequence must be an integer >= 1');
  }
  const leaseGeneration = Number(body.leaseGeneration);
  if (!Number.isInteger(leaseGeneration) || leaseGeneration < 1) {
    fail(400, 'INVALID_BODY', 'leaseGeneration must be an integer >= 1');
  }
  let ttlSeconds: number | null = null;
  if (body.ttlSeconds !== undefined && body.ttlSeconds !== null) {
    const parsed = Number(body.ttlSeconds);
    if (!Number.isInteger(parsed) || parsed <= 0) fail(400, 'LEASE_TTL_INVALID', 'ttlSeconds must be a positive integer');
    ttlSeconds = parsed;
  }
  return { leaseId, presentedSequence, leaseGeneration, ttlSeconds };
}

function bodyOf(req: FastifyRequest): Record<string, any> {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_BODY', 'request body must be a JSON object');
  return body as Record<string, any>;
}

function claimedResourceId(req: FastifyRequest, body: Record<string, any>): string | null {
  const candidate = typeof body.resourceId === 'string' && body.resourceId.trim()
    ? body.resourceId.trim()
    : headerOf(req, 'x-dsh-resource-id');
  return candidate && candidate.trim() ? candidate.trim() : null;
}

async function requireLeaseRenewGrant(pool: Pool, session: { tenantId: string; grantId: string }, now: Date): Promise<void> {
  try {
    await grantSnapshotForSession(pool, { tenantId: session.tenantId, grantId: session.grantId, now });
  } catch (error) {
    if (!isGrantFailure(error)) throw error;
    if (error.code === 'GRANT_REVOKED') fail(403, 'GRANT_NOT_ACTIVE', 'grant is revoked; renewal denied');
    if (error.code === 'GRANT_EXPIRED') fail(403, 'GRANT_NOT_ACTIVE', 'grant is expired; renewal denied');
    if (error.code === 'GRANT_NOT_FOUND') fail(403, 'GRANT_NOT_ACTIVE', 'grant is not available; renewal denied');
    throw error;
  }
}

function idempotencyScopeFor(input: {
  tenantId: string;
  nodeId: string;
  sessionId: string;
  key: string;
  body: ParsedRenewalBody;
}): IdempotencyScope {
  return {
    tenantId: input.tenantId,
    actorKind: 'node',
    actorId: input.nodeId,
    method: 'POST',
    // 作用域必须含 sessionId（契约 §4.1），故用已解析的实际路径而非路由模板。
    routeTemplate: `/api/v1/market/sessions/${input.sessionId}/lease/renew`,
    idempotencyKey: input.key,
    requestHash: digestContent({
      sessionId: input.sessionId,
      leaseId: input.body.leaseId,
      presentedSequence: input.body.presentedSequence,
      leaseGeneration: input.body.leaseGeneration,
      ttlSeconds: input.body.ttlSeconds,
    }),
  };
}

/**
 * 跨会话 Key 隔离判定：同一 (tenant, actor, method, key) 是否已落在**其它 session** 的续租作用域。
 * 只读 canonical `idempotency_record`，与 v1.ts preHandler guard 的判定口径一致（LIKE 限定续租路由）。
 */
async function hasRenewalRecordForOtherSession(db: Db, scope: IdempotencyScope): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM idempotency_record
      WHERE tenant_id=$1 AND actor_kind='node' AND actor_id=$2 AND method='POST' AND idempotency_key=$3
        AND route_template LIKE '/api/v1/market/sessions/%/lease/renew'
        AND route_template <> $4
      LIMIT 1`,
    [scope.tenantId, scope.actorId, scope.idempotencyKey, scope.routeTemplate],
  );
  return rows.length > 0;
}

/**
 * 幂等准入（C2-13 / QA O-3）：在**同一把键级 advisory lock** 内完成「跨会话判定 + 写 canonical 首记录」。
 *
 * 缺陷：v1.ts 的跨会话 guard 是 preHandler 里的「先读后判」；两个会话用同一 Key 并发续租时，
 * 两个请求都可能读到“无记录”，随后各自写入自己 routeTemplate（含 sessionId）的作用域记录——
 * 六段唯一键互不冲突，于是两边都通过并各自续租成功。
 *
 * 修复：把判定与首记录写入放进同一事务，并用 `pg_advisory_xact_lock` 串行化同一
 * (tenant, actor, key)。后到者在前者 COMMIT 释放锁后才能进入临界区，其判定必然看到
 * 已提交的跨会话记录 → REUSED（上层映射 409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD）。
 * 同作用域（同 session 同载荷）的重放/进行中裁决仍完全交给 `beginIdempotency`，语义不变。
 *
 * 锁边界：锁**只包住这条短事务**（BEGIN → 跨会话判定 → INSERT canonical → COMMIT），
 * 不覆盖 session/lease 校验、资源门禁、签名与 lease 更新，也不跨 HTTP 请求。因此等待上限
 * ≈ 一次 canonical 写入事务；同 Key 的其它事务还会在本锁上排队，无需额外 `lock_timeout`
 * （未来若把更多逻辑移入该临界区，必须补 `SET LOCAL lock_timeout`）。
 *
 * 为什么不在 lease 更新事务里加锁：canonical 首记录在 lease 更新事务之前就已提交，两个并发
 * 请求都能看到对方的 IN_PROGRESS 记录；若在 lease 事务里“见到任何跨会话记录就拒绝”，
 * 双方会互相拒绝（0 成功）。真正的临界区是「判定 + 首记录写入」。
 */
export async function beginLeaseRenewalIdempotency(pool: Pool, scope: IdempotencyScope): Promise<BeginOutcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `lease-renew:${scope.tenantId}:${scope.actorId}:${scope.idempotencyKey}`,
    ]);
    if (await hasRenewalRecordForOtherSession(client, scope)) {
      // 拒绝方不写 canonical 记录、不产生任何续租副作用（与 preHandler guard 口径一致）。
      await client.query('ROLLBACK');
      return { outcome: 'REUSED', row: null };
    }
    const begun = await beginIdempotency(client, scope);
    await client.query('COMMIT');
    return begun;
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.warn(`[lease-renew] idempotency store unavailable: ${String(error?.message ?? error).slice(0, 200)}`);
    fail(503, LEASE_RENEW_UNAVAILABLE, 'idempotency store is unavailable; the renewal request was not executed', { retryable: true });
  } finally {
    client.release();
  }
}

function mapIdempotencyRejection(outcome: Exclude<BeginOutcome['outcome'], 'NEW' | 'REPLAY'>, key: string): never {
  if (outcome === 'IN_PROGRESS') {
    fail(409, 'IDEMPOTENCY_IN_PROGRESS', 'the same Idempotency-Key is still in progress', { idempotencyKey: key });
  }
  if (outcome === 'REUSED') {
    fail(409, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD', 'the Idempotency-Key was already used with a different payload', { idempotencyKey: key });
  }
  if (outcome === 'FAILED_FINAL') {
    fail(409, 'IDEMPOTENCY_FINAL_FAILURE', 'the Idempotency-Key is bound to a final failure', { idempotencyKey: key });
  }
  fail(409, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD', 'legacy global idempotency keys are quarantined and never replayed', { idempotencyKey: key });
}

async function handleLeaseRenew(req: FastifyRequest, reply: FastifyReply, pool: Pool) {
  const { sessionId } = req.params as { sessionId: string };
  const auth = authOf(req);
  if (!authDisabled() && !auth.nodeId) {
    fail(403, 'NODE_IDENTITY_REQUIRED', 'lease renewal requires a verified node identity (mTLS)');
  }
  if (!authDisabled() && auth.serviceId) {
    fail(403, 'NODE_IDENTITY_REQUIRED', 'service identities cannot renew a session lease');
  }
  const nodeActor = auth.nodeId ? `node:${auth.nodeId}` : `dev:${auth.userId ?? 'local'}`;

  const body = parseRenewalBody(bodyOf(req));
  const idempotencyKey = headerOf(req, 'idempotency-key');
  if (!idempotencyKey) fail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required for lease renewal');

  // 2) 会话存在 + 节点绑定资源（权威 = 会话记录的 resourceId；客户端自报仅一致性校验）。
  const session = await loadSession(pool, sessionId);
  if (!session || session.resourceTenantId !== session.tenantId) fail(404, 'LEASE_NOT_FOUND', 'session not found');
  const claimed = claimedResourceId(req, body);
  if (claimed && claimed !== session.resourceId) {
    fail(404, 'LEASE_NOT_FOUND', 'session not found for the claimed resource');
  }
  if (!authDisabled() && auth.tenantId && auth.tenantId !== session.tenantId) {
    fail(403, 'LEASE_TENANT_MISMATCH', 'node tenant does not match the session tenant');
  }

  // 3) Lease 存在。
  const leaseRow = (await pool.query('SELECT * FROM market_lease WHERE lease_id=$1', [body.leaseId])).rows[0];
  if (!leaseRow) fail(404, 'LEASE_NOT_FOUND', 'session lease not found');
  // 4) 必须属于路径 session。
  if (String(leaseRow.session_id) !== sessionId) {
    fail(409, 'LEASE_SESSION_MISMATCH', 'session lease does not belong to the requested market session', {
      leaseId: body.leaseId,
      leaseSessionId: leaseRow.session_id,
      requestedSessionId: sessionId,
    });
  }
  // 5) 同租户。
  if (String(leaseRow.tenant_id) !== session.tenantId) {
    fail(403, 'LEASE_TENANT_MISMATCH', 'session lease belongs to another tenant', {
      leaseId: body.leaseId,
      leaseTenantId: leaseRow.tenant_id,
      sessionTenantId: session.tenantId,
    });
  }

  // 幂等：先判定重放（不重新校验 sequence，避免“首响应成功后 sequence+1 → 重放变 stale”）。
  const scope = idempotencyScopeFor({ tenantId: session.tenantId, nodeId: auth.nodeId ?? nodeActor, sessionId, key: idempotencyKey, body });
  const begun = await beginLeaseRenewalIdempotency(pool, scope);
  if (begun.outcome === 'REPLAY') {
    reply.header('Idempotent-Replay', 'true');
    return reply.code(Number(begun.row?.response_status ?? 200)).send(begun.row?.response_body ?? null);
  }
  if (begun.outcome !== 'NEW') mapIdempotencyRejection(begun.outcome, idempotencyKey);

  try {
    const signing = loadDeliverySigningConfig('session-lease', process.env);
    const response = await performRenewal(req, pool, {
      sessionId, session, leaseRow, body, nodeActor, signing, idempotencyKey,
    });
    await completeIdempotency(pool, scope, 200, response).catch((error: any) => {
      console.warn(`[lease-renew] idempotency completion failed after commit: ${String(error?.message ?? error).slice(0, 200)}`);
    });
    return reply.code(200).send(response);
  } catch (error) {
    if (isApiFailure(error) && error.status >= 400 && error.status < 500) {
      const bodyOut = {
        error: {
          code: error.code,
          message: error.message,
          requestId: requestIdOf(req),
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      };
      await completeIdempotency(pool, scope, error.status, bodyOut).catch(() => {});
      return reply.code(error.status).send(bodyOut);
    }
    // 5xx / 基础设施失败：释放 in-progress 记录，允许同键重试（节点会退避重试并进入宽限）。
    await abortIdempotency(pool, scope).catch(() => {});
    throw error;
  }
}

async function performRenewal(req: FastifyRequest, pool: Pool, input: {
  sessionId: string;
  session: { tenantId: string; resourceId: string; grantId: string; status: string };
  leaseRow: Record<string, any>;
  body: ParsedRenewalBody;
  nodeActor: string;
  signing: SigningConfig;
  idempotencyKey: string;
}) {
  const now = new Date();
  const requestId = requestIdOf(req);
  const currentGeneration = Number.isInteger(Number(input.leaseRow.lease_generation)) && Number(input.leaseRow.lease_generation) >= 1
    ? Number(input.leaseRow.lease_generation)
    : 1;

  // 6) generation：陈旧执行者（清扫/撤销/重签后）必须在状态/窗口之前被确定性拒绝。
  if (input.body.leaseGeneration !== currentGeneration) {
    await writeAudit(pool, {
      actor: input.nodeActor,
      resource: `market_lease:${input.body.leaseId}`,
      allowed: false,
      dataScope: {
        event: 'LEASE_GENERATION_STALE',
        leaseId: input.body.leaseId,
        sessionId: input.sessionId,
        presentedGeneration: input.body.leaseGeneration,
        currentGeneration,
        requestId,
      },
    });
    fail(409, 'LEASE_GENERATION_STALE', `presented lease generation ${input.body.leaseGeneration} is stale; current is ${currentGeneration}`, {
      leaseId: input.body.leaseId,
      presentedGeneration: input.body.leaseGeneration,
      currentGeneration,
    });
  }

  // 7) 状态：EXPIRED / OFFLINE_HALTED → LEASE_EXPIRED；ISSUED / REVOKED → LEASE_NOT_ACTIVE。
  const status = String(input.leaseRow.status);
  if (status === 'EXPIRED' || status === 'OFFLINE_HALTED') {
    fail(409, 'LEASE_EXPIRED', `session lease status ${status} cannot be renewed`);
  }
  if (status !== 'ACTIVE') {
    fail(409, 'LEASE_NOT_ACTIVE', `session lease status ${status} cannot be renewed`);
  }
  // 8) sequence（非幂等重放）：旧 sequence → LEASE_STALE_SEQUENCE。
  if (Number(input.leaseRow.sequence) !== input.body.presentedSequence) {
    fail(409, 'LEASE_STALE_SEQUENCE', `presented sequence ${input.body.presentedSequence} is stale; current is ${input.leaseRow.sequence}`, {
      leaseId: input.body.leaseId,
      presentedSequence: input.body.presentedSequence,
      currentSequence: Number(input.leaseRow.sequence),
    });
  }
  // 9) 宽限结束 → 终止链（错误码 LEASE_RENEW_FAILED，区别于清扫的 LEASE_EXPIRED）。
  const graceUntil = input.leaseRow.renewal_grace_until ? isoOf(input.leaseRow.renewal_grace_until) : null;
  if (graceUntil && Date.parse(graceUntil) <= now.getTime()) {
    const enforcement = await enforceLeaseRenewalGrace(pool, {
      tenantId: input.session.tenantId,
      actor: input.nodeActor,
      now,
      leaseId: input.body.leaseId,
    });
    if (enforcement.expiredLeases.some((item) => item.leaseId === input.body.leaseId)) {
      fail(409, LEASE_RENEW_FAILED, 'lease renewal failed through the whole grace window; the lease is now EXPIRED and bound TaskRuns were terminated', {
        leaseId: input.body.leaseId,
        graceUntil,
        terminatedTaskRunIds: enforcement.terminatedTasks,
        retryable: false,
      });
    }
  }
  // 10) 窗口 + 有效期。
  if (now.getTime() < Date.parse(isoOf(input.leaseRow.renew_after))) {
    fail(409, 'LEASE_RENEW_TOO_EARLY', `renewal is allowed after ${isoOf(input.leaseRow.renew_after)}`, {
      leaseId: input.body.leaseId,
      renewAfter: isoOf(input.leaseRow.renew_after),
    });
  }
  if (Date.parse(isoOf(input.leaseRow.expires_at)) <= now.getTime()) {
    fail(409, 'LEASE_EXPIRED', 'session lease has expired; offline halt applies instead of renewal', {
      leaseId: input.body.leaseId,
      leaseExpiresAt: isoOf(input.leaseRow.expires_at),
    });
  }
  // 11) Grant + 资源门禁（enforcement 不替代授权，见 lease-vs-authz.md）。
  await requireLeaseRenewGrant(pool, input.session, now);
  const identity: ResourceIdentity = {
    resourceId: input.session.resourceId,
    tenantId: input.session.tenantId,
    nodeId: authOf(req).nodeId,
    certificateFingerprint: authOf(req).fingerprint ?? null,
  };
  const decision = await evaluateSessionResourceAccess(pool, req, identity, { mode: 'ACTION', now });
  if (!decision.allowed) {
    if (decision.retryable) {
      const grace = await recordLeaseRenewalFailure(pool, {
        tenantId: input.session.tenantId,
        leaseId: input.body.leaseId,
        actor: input.nodeActor,
        reasonCode: decision.reasonCode ?? 'SHR_RESOURCE_GATE_DENIED',
        requestId,
        now,
        signing: input.signing,
      });
      fail(503, LEASE_RENEW_UNAVAILABLE, 'lease renewal dependency is temporarily unavailable; retry within the grace window', {
        retryable: true,
        cause: decision.reasonCode,
        graceUntil: grace?.graceUntil ?? null,
      });
    }
    fail(decision.httpStatus || 403, decision.reasonCode ?? 'SHR_RESOURCE_GATE_DENIED', 'DSHResource gate denied lease renewal', {
      retryable: decision.retryable,
      checks: decision.checks,
      attestation: decision.attestation,
    });
  }

  // 12) 事务内锁定并复核，再同行更新。generation 不变。
  const currentTtl = Number(input.leaseRow.ttl_seconds ?? asObject(input.leaseRow.lease)?.ttlSeconds ?? 300);
  const effectiveTtl = input.body.ttlSeconds === null
    ? currentTtl
    : Math.min(input.body.ttlSeconds, leaseRenewMaxTtlSeconds(currentTtl));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = (await client.query('SELECT * FROM market_lease WHERE lease_id=$1 FOR UPDATE', [input.body.leaseId])).rows[0];
    if (!row) fail(404, 'LEASE_NOT_FOUND', 'session lease disappeared during renewal');
    // 复核（D-3：宽限内不放行新执行；续租必须 ACTIVE 且未过期）。
    if (Number(row.lease_generation ?? 1) !== currentGeneration) {
      fail(409, 'LEASE_GENERATION_STALE', 'lease generation advanced during renewal', {
        leaseId: input.body.leaseId,
        presentedGeneration: input.body.leaseGeneration,
        currentGeneration: Number(row.lease_generation ?? 1),
      });
    }
    if (String(row.status) !== 'ACTIVE') {
      fail(409, String(row.status) === 'EXPIRED' ? 'LEASE_EXPIRED' : 'LEASE_NOT_ACTIVE', 'lease is no longer ACTIVE');
    }
    if (Number(row.sequence) !== input.body.presentedSequence) {
      fail(409, 'LEASE_STALE_SEQUENCE', 'lease sequence advanced during renewal', {
        leaseId: input.body.leaseId,
        presentedSequence: input.body.presentedSequence,
        currentSequence: Number(row.sequence),
      });
    }
    if (Date.parse(isoOf(row.expires_at)) <= now.getTime()) {
      fail(409, 'LEASE_EXPIRED', 'lease expired during renewal');
    }
    const currentLease = leaseFromRow(row);
    const renewed = renewSessionLease(currentLease, {
      now,
      presentedSequence: input.body.presentedSequence,
      ttlSeconds: effectiveTtl,
      leaseGeneration: currentGeneration,
      signing: input.signing,
    });
    const updated = await client.query(
      `UPDATE market_lease
          SET sequence=$2, issued_at=$3, expires_at=$4, renew_after=$5, ttl_seconds=$6,
              last_renewed_at=$7, renewal_grace_until=NULL, lease=$8, signing_key_id=$9, updated_at=now()
        WHERE lease_id=$1 AND status='ACTIVE' AND sequence=$10 AND lease_generation=$11`,
      [
        input.body.leaseId,
        renewed.lease.sequence,
        renewed.lease.issuedAt,
        renewed.lease.expiresAt,
        renewed.lease.renewAfter,
        renewed.lease.ttlSeconds,
        renewed.lease.lastRenewedAt,
        JSON.stringify(renewed.lease),
        renewed.lease.signingKeyId,
        input.body.presentedSequence,
        currentGeneration,
      ],
    );
    if (Number(updated.rowCount ?? 0) !== 1) {
      fail(409, 'LEASE_STALE_SEQUENCE', 'lease changed concurrently; retry with the current sequence');
    }
    const response = leaseRenewalResponse(renewed.lease);
    await writeAudit(client, {
      actor: input.nodeActor,
      resource: `market_lease:${input.body.leaseId}`,
      allowed: true,
      dataScope: {
        event: 'LEASE_RENEWED',
        leaseId: input.body.leaseId,
        sessionId: input.sessionId,
        tenantId: input.session.tenantId,
        nodeId: authOf(req).nodeId ?? null,
        sequenceBefore: input.body.presentedSequence,
        sequenceAfter: renewed.lease.sequence,
        leaseGeneration: renewed.lease.leaseGeneration ?? currentGeneration,
        leaseExpiresAtBefore: isoOf(row.expires_at),
        leaseExpiresAtAfter: renewed.lease.expiresAt,
        lastRenewedAt: renewed.lease.lastRenewedAt,
        requestId,
        idempotencyKey: input.idempotencyKey,
      },
    });
    if (row.renewal_grace_until) {
      await writeAudit(client, {
        actor: input.nodeActor,
        resource: `market_lease:${input.body.leaseId}`,
        allowed: true,
        dataScope: {
          event: 'LEASE_GRACE_CLEARED',
          leaseId: input.body.leaseId,
          sessionId: input.sessionId,
          priorGraceUntil: isoOf(row.renewal_grace_until),
          requestId,
        },
      });
    }
    await client.query('COMMIT');
    return response;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export function registerLeaseRenewal(app: FastifyInstance, pool: Pool): void {
  app.post(LEASE_RENEW_PATH, async (req, reply) => {
    try {
      return await handleLeaseRenew(req, reply, pool);
    } catch (error) {
      if (!isApiFailure(error) && !isGrantFailure(error) && error && typeof error === 'object' && Number((error as any).status) >= 500) {
        return sendFailure(reply, req, {
          status: 503,
          code: LEASE_RENEW_UNAVAILABLE,
          message: 'lease renewal is temporarily unavailable; retry with backoff',
          details: { retryable: true },
        });
      }
      return respondFailure(reply, req, error);
    }
  });
}
