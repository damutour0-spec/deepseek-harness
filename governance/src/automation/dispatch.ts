/**
 * TC-AUTO-01：派发表硬规则（AUTO）
 *
 * 边界（task-cards-2026-11-13）：
 * - 复用现有 outbox / 调度器；不新建 outbox 或第二套调度器；
 * - 不改既有表名；不碰执行池（FLT 表只读）；
 * - 死信归 AUTO、不可关闭；只做派发/attempt/TTL/重试分类。
 *
 * 表：market_trigger_dispatch / market_dispatch_attempt（见 db/migration-v31-automation-dispatch.sql）
 */
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { enqueueOutbox } from '../outbox.js';
import { singleTenant } from '../fleet-auth.js';
import { assignmentStateAcceptsNewTasks, drainAssignmentsForGrant } from '../assignment-grant.js';
import { evaluateGrantAuthority, readAuthoritativeGrant } from '../grant-authority.js';

export const MAX_AUTO_RETRIES = 3; // 不含首次派发；attempt_no <= 4
export const MAX_PAUSE_HOLD_MS = 24 * 60 * 60 * 1000;

type Db = Pick<Pool, 'query'> | PoolClient;
type AnyRow = Record<string, any>;

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export function dispatchKeyFor(input: {
  subscriptionId: string;
  triggerType: string;
  dedupKey: string;
  bucket: string;
}): string {
  return 'dk_' + hash(`${input.subscriptionId}|${input.triggerType}|${input.dedupKey}|${input.bucket}`).slice(0, 24);
}

export function attemptKeyFor(input: {
  lineageId: string;
  dispatchKey: string;
  attemptNo: number;
  runKind: 'DISPATCH' | 'RETRY' | 'REPLAY';
}): string {
  return 'ak_' + hash(`${input.lineageId}|${input.dispatchKey}|${input.attemptNo}|${input.runKind}`).slice(0, 32);
}

export class DomainError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  /** TC-AUTO-02b：为 true 时错误体用 GW 拒绝路径结构 {error:{code,message,requestId}}（仅新错误码使用；既有错误体不变）。 */
  envelope?: boolean;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** 构造使用 GW 结构错误体的 DomainError（见 gateway.ts denyWithAudit）。 */
function envelopeError(status: number, code: string, message: string): DomainError {
  const e = new DomainError(status, code, message);
  e.envelope = true;
  return e;
}

/** 与 gateway.ts requestIdOf 同口径：优先 Fastify req.id。 */
function requestIdOf(req: any): string {
  return String(req?.id ?? req?.requestId ?? 'automation');
}

/** 纯函数：重试分类（UI/API 共用；结果待核实永不重试）。 */
export function classifyRetry(row: AnyRow): { allowed: boolean; code: string; reason: string } {
  if (!row) return { allowed: false, code: 'DISPATCH_NOT_FOUND', reason: '派发记录不存在' };
  if (row.result_verification === 'UNKNOWN' || row.tool_state === 'INVOKED_RESULT_UNKNOWN') {
    return { allowed: false, code: 'DISPATCH_RESULT_UNVERIFIED', reason: '结果待核实：永不重试/重放，需人工核实或补偿' };
  }
  if (row.dead_letter_id) return { allowed: false, code: 'DISPATCH_DEAD_LETTER', reason: '死信仅可重放，不可重试' };
  if (row.status !== 'REJECTED') return { allowed: false, code: 'DISPATCH_NOT_RETRYABLE', reason: '仅 REJECTED 记录可重试' };
  if (row.tool_state === 'INVOKED') {
    return { allowed: false, code: 'DISPATCH_TOOL_INVOKED', reason: '工具已执行（有完成回执）；不自动重试，按失败转死信/补偿' };
  }
  if (row.last_error && ['EVT_POOL_DRAINING', 'EVT_POOL_CLOSED', 'EVT_POOL_PAUSED_TIMEOUT'].includes(row.last_error)) {
    return { allowed: false, code: 'DISPATCH_POOL_STATE', reason: '池状态拒绝不可重试；DRAINING 的 payload 保留 30 天待重新触发' };
  }
  if (row.last_error && ['EVT_QUEUE_TTL_EXCEEDED', 'SUB_QUOTA_EXCEEDED', 'SUB_NOT_ACTIVE', 'EVT_INPUT_MISSING'].includes(row.last_error)) {
    return { allowed: false, code: 'DISPATCH_NOT_RETRYABLE', reason: `${row.last_error} 不可重试；需重新触发或在 MKT 修复` };
  }
  if (Number(row.attempt_no ?? 0) >= MAX_AUTO_RETRIES + 1) {
    return { allowed: false, code: 'DISPATCH_RETRY_LIMIT', reason: `自动重试已达上限 ${MAX_AUTO_RETRIES} 次（attempt_no=${row.attempt_no}），转死信` };
  }
  return { allowed: true, code: 'RETRY_ALLOWED', reason: '工具未执行，可重试' };
}

function parseTime(value: unknown, fallback = new Date()): Date {
  if (value === undefined || value === null) return fallback;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw new DomainError(400, 'INVALID_TIME', '时间格式非法');
  return d;
}

function requireAutomation(req: any, allowed = ['admin', 'automation-operator']) {
  const auth = req?.auth;
  if (!auth) throw new DomainError(401, 'UNAUTHORIZED', '未认证');
  // S5（SEC 2026-11-13）：一期人工端点只接受 SSO 用户；节点证书与服务身份一律拒绝。
  if (auth.nodeId) throw new DomainError(403, 'AUTOMATION_HUMAN_ONLY', '节点身份不得调用 AUTO 人工操作');
  if (auth.serviceId) throw new DomainError(403, 'AUTOMATION_HUMAN_ONLY', '服务身份不得调用 AUTO 人工操作');
  const roles: string[] = auth.roles ?? [];
  if (!roles.some((r) => allowed.includes(r))) {
    throw new DomainError(403, 'AUTOMATION_FORBIDDEN', '缺少 AUTO 调度操作权限');
  }
  return auth;
}

function principalOf(req: any): string {
  const auth = req?.auth ?? {};
  return String(auth.userId ?? auth.serviceId ?? auth.nodeId ?? 'anonymous');
}

/** S8：跨租户拒绝写 authz_log（DENY / TENANT_MISMATCH），走独立连接，事务回滚也保留。 */
async function logTenantDeny(db: Db, req: any, action: string, resource: string, details: Record<string, unknown>) {
  await db.query(
    'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,false)',
    [principalOf(req), resource, action, JSON.stringify({ decision: 'DENY', reason: 'TENANT_MISMATCH', ...details })],
  );
}

/**
 * D-14 / S2：automation-operator 为租户级角色。作用租户复用 fleet-auth.singleTenant：
 * 只认认证上下文；`?tenantId=` 仅作选择器，必须属于 auth.tenantIds，否则 403 TENANT_ACCESS_DENIED；
 * 请求体里的 tenantId 一律忽略。
 */
async function tenantFor(pool: Db, req: any, action: string, resource = 'automation_dispatch:*'): Promise<string> {
  const requested = (req?.query ?? {}).tenantId;
  try {
    return singleTenant(req, requested);
  } catch (error: any) {
    if (error?.code === 'TENANT_ACCESS_DENIED') {
      await logTenantDeny(pool, req, action, resource, {
        requestedTenant: requested ?? null,
        memberTenants: Array.isArray(req?.auth?.tenantIds) ? req.auth.tenantIds : [],
      });
    }
    throw error;
  }
}

/** S6：按 dispatchKey 寻址时跨租户一律 404（防枚举）；若对象属于其他租户则按 S8 记 authz_log。 */
async function dispatchNotFound(pool: Db, req: any, action: string, dispatchKey: string, tenant: string): Promise<never> {
  const other = await pool.query(
    'SELECT tenant_id FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id<>$2 LIMIT 5',
    [dispatchKey, tenant],
  );
  if (other.rows.length) {
    await logTenantDeny(pool, req, action, `automation_dispatch:${dispatchKey}`, {
      callerTenant: tenant,
      actualTenants: other.rows.map((r: AnyRow) => r.tenant_id),
    });
  }
  throw new DomainError(404, 'DISPATCH_NOT_FOUND', '派发记录不存在');
}

/** S3：replay 与人工改 tool-state 必填理由（一期只记审计，双人复核放二期）。 */
function requireReason(input: AnyRow): string {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason) throw new DomainError(400, 'REASON_REQUIRED', '该操作必须填写理由（reason）');
  return reason.slice(0, 500);
}

export type ToolState = 'NOT_INVOKED' | 'INVOKED_RESULT_UNKNOWN' | 'INVOKED';
const TOOL_STATE_RANK: Record<ToolState, number> = { NOT_INVOKED: 0, INVOKED_RESULT_UNKNOWN: 1, INVOKED: 2 };
/** SQL 侧同一顺序，用于带条件 UPDATE，保证并发下也只进不退。 */
const TOOL_STATE_RANK_SQL = "(CASE tool_state WHEN 'NOT_INVOKED' THEN 0 WHEN 'INVOKED_RESULT_UNKNOWN' THEN 1 WHEN 'INVOKED' THEN 2 ELSE 3 END)";

/** G1/G2：tool_state 单调 NOT_INVOKED → INVOKED_RESULT_UNKNOWN → INVOKED，允许跳级、禁止回退（同一 attempt 内）。 */
export function toolStateTransition(from: string, to: string): 'ADVANCE' | 'NO_CHANGE' | 'REGRESSION' {
  const a = TOOL_STATE_RANK[from as ToolState] ?? 3;
  const b = TOOL_STATE_RANK[to as ToolState];
  if (b === undefined) throw new DomainError(400, 'INVALID_TOOL_STATE', 'toolState 非法');
  if (b > a) return 'ADVANCE';
  if (b === a) return 'NO_CHANGE';
  return 'REGRESSION';
}

function fail(reply: FastifyReply, error: unknown, req?: any) {
  if (error instanceof DomainError && error.envelope) {
    return reply.code(error.status).send({ error: { code: error.code, message: error.message, requestId: requestIdOf(req) } });
  }
  if (error instanceof DomainError) {
    return reply.code(error.status).send({ error: error.code, message: error.message, ...(error.details ?? {}) });
  }
  const e = error as any;
  if (e && typeof e.status === 'number' && typeof e.code === 'string' && !(e instanceof Error)) {
    return reply.code(e.status).send({ error: e.code, message: String(e.message ?? e.code) });
  }
  if (e?.code === '23505') return reply.code(409).send({ error: 'CONFLICT', message: '唯一键冲突' });
  return reply.code(500).send({ error: 'INTERNAL', message: String(e?.message ?? e) });
}

const wrap = (handler: (req: any, reply: FastifyReply) => Promise<unknown>) =>
  async (req: any, reply: FastifyReply) => {
    try { return await handler(req, reply); } catch (error) { return fail(reply, error, req); }
  };

const AUTOMATION_GRANT_FAILURE_CODES: Record<string, string> = {
  GRANT_REVOKED: 'ASSIGNMENT_GRANT_REVOKED',
  GRANT_EXPIRED: 'ASSIGNMENT_GRANT_EXPIRED',
  GRANT_NOT_ACTIVE: 'ASSIGNMENT_GRANT_NOT_ACTIVE',
  GRANT_NOT_FOUND: 'ASSIGNMENT_GRANT_NOT_FOUND',
  GRANT_TENANT_REQUIRED: 'ASSIGNMENT_GRANT_TENANT_REQUIRED',
};

/**
 * GAPC-P0-07（RUN 侧，派发前检查）：自动派发入口也属于“新 TaskRun”。
 * - 实例存在 Assignment 时，必须至少有一个 Assignment 的权威 Grant 仍有效 ACTIVE 且投影 ready/可接新任务；
 *   **所有** Grant 不再有效 ACTIVE 的 Assignment 都在本次派发触发时按 grant_id 过滤置 DRAINING/accept_new_tasks=false
 *   （即使另有健康 Assignment 可放行也不跳过后面的失效项）；无可接任务时拒绝（0 新 task_run 行）；
 * - 实例没有任何 Assignment（既有 AUTO 回归夹具的 legacy 形态）保持原行为不变；
 * - 不写 market_grant；其他 Grant 的 Assignment 不影响判定。
 */
async function assertAutomationDispatchAssignmentAuthority(pool: Pool, runtimeInstanceId: string): Promise<void> {
  const { rows } = await pool.query(
    `SELECT a.id, a.grant_id, a.state, a.accept_new_tasks, a.observed_accept_new_tasks, n.tenant_id
       FROM runtime_assignments a
       JOIN runtime_instance ri ON ri.id = a.runtime_instance_id
       JOIN node n ON n.id = ri.node_id
      WHERE a.runtime_instance_id = $1
      ORDER BY a.id`,
    [runtimeInstanceId],
  );
  if (!rows.length) return;
  const now = new Date();
  const failures: Array<{ assignmentId: string; grantId: string | null; code: string }> = [];
  const invalidGrants = new Map<string, { tenantId: string; grantId: string }>();
  let hasUsableAssignment = false;
  // 第一阶段：全量扫描该实例的所有 Assignment（不能遇到第一个健康项就提前返回：
  // 排在后面的失效 Grant Assignment 也必须在本次派发触发时更新为 DRAINING 投影）。
  for (const row of rows) {
    const tenantId = String(row.tenant_id ?? '').trim();
    const grantId = typeof row.grant_id === 'string' && row.grant_id.trim() ? row.grant_id.trim() : null;
    if (!grantId) {
      failures.push({ assignmentId: String(row.id), grantId: null, code: 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED' });
      continue;
    }
    const grant = await readAuthoritativeGrant(pool, { grantId, tenantId, now });
    const evaluation = evaluateGrantAuthority(grant, { expectedTenantId: tenantId, now });
    if (!evaluation.valid) {
      failures.push({ assignmentId: String(row.id), grantId, code: AUTOMATION_GRANT_FAILURE_CODES[evaluation.reasonCode] ?? 'ASSIGNMENT_GRANT_NOT_ACTIVE' });
      invalidGrants.set(`${tenantId}\u0000${grantId}`, { tenantId, grantId });
      continue;
    }
    const ready = assignmentStateAcceptsNewTasks(row.state)
      && row.accept_new_tasks === true
      && row.observed_accept_new_tasks === true;
    if (ready) hasUsableAssignment = true;
    else failures.push({ assignmentId: String(row.id), grantId, code: 'ASSIGNMENT_NOT_READY' });
  }
  // 第二阶段：本次派发触发时把所有 Grant 已失效的 Assignment 投影为 DRAINING/accept_new_tasks=false
  // （按 grant_id 过滤；快照列不变；不写 market_grant），再决定是否允许派发。
  for (const target of invalidGrants.values()) {
    try {
      await drainAssignmentsForGrant(pool, { tenantId: target.tenantId, grantId: target.grantId, now });
    } catch {
      // 投影更新失败不改变拒绝/放行结论（所有权威判定已在第一阶段完成）；健康 Assignment 仍可派发。
    }
  }
  if (hasUsableAssignment) return;
  const grantFailure = failures.find((item) => item.code.startsWith('ASSIGNMENT_GRANT_'));
  const code = grantFailure?.code ?? 'ASSIGNMENT_NOT_READY';
  throw new DomainError(409, code, 'runtime instance has no Assignment whose authoritative Grant can accept a new TaskRun', {
    runtimeInstanceId,
    assignments: failures,
  });
}

async function newTaskRun(pool: Pool, client: PoolClient, runtimeInstanceId: string): Promise<{ taskId: string; runId: string }> {
  if (!runtimeInstanceId) throw new DomainError(400, 'RUNTIME_INSTANCE_REQUIRED', '重试/重放需要 runtimeInstanceId 以创建新 TaskRun');
  await assertAutomationDispatchAssignmentAuthority(pool, runtimeInstanceId);
  const runId = `run.${randomUUID()}`;
  const taskId = `task.${randomUUID()}`;
  await client.query(
    'INSERT INTO task_run (id, runtime_instance_id, status) VALUES ($1,$2,$3)',
    [runId, runtimeInstanceId, 'PENDING'],
  );
  return { taskId, runId };
}

async function audit(client: PoolClient, row: AnyRow, event: string, payload: Record<string, unknown> = {}) {
  await enqueueOutbox(client, 'market_trigger_dispatch', row.dispatch_key, `automation.dispatch.${event}`, {
    dispatchKey: row.dispatch_key, tenantId: row.tenant_id, subscriptionId: row.subscription_id, attemptNo: row.attempt_no,
    toolState: row.tool_state, ...payload,
  });
}

async function markDeadLetter(client: PoolClient, row: AnyRow, reason: string, errorCode: string) {
  const deadLetterId = `dl_${randomUUID()}`;
  const { rows } = await client.query(
    `UPDATE market_trigger_dispatch
        SET status='REJECTED', dead_letter_id=COALESCE(dead_letter_id,$2), dead_letter_reason=$3,
            dead_letter_at=COALESCE(dead_letter_at,now()), last_error=COALESCE(last_error,$4), updated_at=now()
      WHERE dispatch_key=$1 AND tenant_id=$5 RETURNING *`,
    [row.dispatch_key, deadLetterId, reason, errorCode, row.tenant_id],
  );
  await audit(client, rows[0], 'dead_lettered', { deadLetterId: rows[0].dead_letter_id, reason });
  return rows[0];
}

/** 创建派发记录；同租户同 dispatchKey 仅一行（S7：唯一键 (tenant_id, dispatch_key)；ON CONFLICT DO NOTHING → DUPLICATE）。 */
export async function createDispatch(pool: Pool, req: any, input: AnyRow) {
  requireAutomation(req);
  const tenant = await tenantFor(pool, req, 'auto.dispatch.create');
  if (!input.subscriptionId || !input.triggerType) {
    throw new DomainError(400, 'DISPATCH_FIELDS_REQUIRED', 'subscriptionId/triggerType 必填');
  }
  if (!Number.isInteger(Number(input.subscriptionRevision)) || Number(input.subscriptionRevision) < 1) {
    throw new DomainError(400, 'SUBSCRIPTION_REVISION_REQUIRED', 'subscriptionRevision 必填且为整数');
  }
  const dedupKey = String(input.dedupKey ?? input.eventId ?? input.bucket ?? input.fireAt ?? '');
  if (!dedupKey) throw new DomainError(400, 'DEDUP_KEY_REQUIRED', 'dedupKey/eventId/bucket 至少一项');
  const dispatchKey = String(input.dispatchKey ?? dispatchKeyFor({
    subscriptionId: String(input.subscriptionId),
    triggerType: String(input.triggerType),
    dedupKey,
    bucket: String(input.bucket ?? input.fireAt ?? ''),
  }));
  const toolState = String(input.toolState ?? 'NOT_INVOKED');
  if (!['NOT_INVOKED', 'INVOKED', 'INVOKED_RESULT_UNKNOWN'].includes(toolState)) {
    throw new DomainError(400, 'INVALID_TOOL_STATE', 'toolState 非法');
  }
  const resultVerification = String(input.resultVerification ?? (toolState === 'INVOKED_RESULT_UNKNOWN' ? 'UNKNOWN' : 'NOT_VERIFIED'));
  const status = toolState === 'INVOKED_RESULT_UNKNOWN' ? 'REJECTED' : 'QUEUED';
  const fireAt = parseTime(input.fireAt);

  const inserted = await pool.query(
    `INSERT INTO market_trigger_dispatch
       (dispatch_key, tenant_id, subscription_id, subscription_revision, trigger_type, fire_at, bucket, priority,
        status, event_id, payload_ref, pool_id, pool_state, tool_state, result_verification,
        dead_letter_id, dead_letter_reason, dead_letter_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT (tenant_id, dispatch_key) DO NOTHING RETURNING *`,
    [dispatchKey, tenant, String(input.subscriptionId), Number(input.subscriptionRevision),
      String(input.triggerType), fireAt, input.bucket ?? null, String(input.priority ?? 'P2'), status,
      input.eventId ?? null, input.payloadRef ?? null, input.poolId ?? null, String(input.poolState ?? 'ACTIVE'),
      toolState, resultVerification,
      toolState === 'INVOKED_RESULT_UNKNOWN' ? `dl_${randomUUID()}` : null,
      toolState === 'INVOKED_RESULT_UNKNOWN' ? 'INVOKED_RESULT_UNKNOWN' : null,
      toolState === 'INVOKED_RESULT_UNKNOWN' ? new Date() : null],
  );

  if (inserted.rows[0]) {
    await enqueueOutbox(pool as any, 'market_trigger_dispatch', dispatchKey, 'automation.dispatch.created', {
      dispatchKey, subscriptionId: input.subscriptionId, triggerType: input.triggerType,
    });
    return { duplicate: false, dispatch: inserted.rows[0] };
  }

  const existing = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [dispatchKey, tenant]);
  if (!existing.rows[0]) throw new DomainError(500, 'DISPATCH_INSERT_FAILED', '派发记录插入失败');
  return { duplicate: true, dispatch: existing.rows[0] };
}

/** 首次派发：为 QUEUED 记录建新 TaskRun（重复调用不重复建）。 */
export async function dispatchNow(pool: Pool, req: any, dispatchKey: string, input: AnyRow = {}) {
  requireAutomation(req);
  const tenant = await tenantFor(pool, req, 'auto.dispatch.dispatch', `automation_dispatch:${dispatchKey}`);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2 FOR UPDATE', [dispatchKey, tenant]);
    const row = rows[0];
    if (!row) await dispatchNotFound(pool, req, 'auto.dispatch.dispatch', dispatchKey, tenant);
    if (row.task_id) {
      await client.query('COMMIT');
      return { idempotent: true, dispatch: row };
    }
    if (row.status !== 'QUEUED') throw new DomainError(409, 'DISPATCH_NOT_QUEUED', '仅 QUEUED 可派发');
    const { taskId, runId } = await newTaskRun(pool, client, String(input.runtimeInstanceId ?? ''));
    const attemptNo = Math.max(1, Number(row.attempt_no ?? 0));
    await client.query(
      `UPDATE market_trigger_dispatch
          SET status='DISPATCHING', task_id=$2, run_id=$3, attempt_no=$4, updated_at=now()
        WHERE dispatch_key=$1 AND tenant_id=$5`,
      [dispatchKey, taskId, runId, attemptNo, tenant],
    );
    await client.query(
      `INSERT INTO market_dispatch_attempt
         (attempt_key, tenant_id, dispatch_key, lineage_id, attempt_no, run_kind, subscription_revision, task_id, run_id, status, tool_state)
       VALUES ($1,$8,$2,$3,$4,'DISPATCH',$5,$6,$7,'QUEUED','NOT_INVOKED')
       ON CONFLICT (tenant_id, dispatch_key, attempt_no) DO NOTHING`,
      [attemptKeyFor({ lineageId: row.subscription_id, dispatchKey, attemptNo, runKind: 'DISPATCH' }),
        dispatchKey, row.subscription_id, attemptNo, row.subscription_revision, taskId, runId, tenant],
    );
    await audit(client, row, 'dispatched', { taskId, runId, attemptNo });
    const updated = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [dispatchKey, tenant]);
    await client.query('COMMIT');
    return { idempotent: false, dispatch: updated.rows[0], taskId, runId };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** TTL 扫描：QUEUED 到期 → REJECTED(EVT_QUEUE_TTL_EXCEEDED)；PAUSED 冻结，超硬上限拒绝。 */
export async function sweepQueueTtl(pool: Pool, req: any, input: AnyRow = {}) {
  requireAutomation(req);
  const tenant = await tenantFor(pool, req, 'auto.dispatch.ttl-sweep');
  const now = parseTime(input.now);
  const queueTtlMs = Number(input.queueTtlMs ?? 15 * 60 * 1000);
  const maxPauseHoldMs = Number(input.maxPauseHoldMs ?? MAX_PAUSE_HOLD_MS);
  if (!Number.isFinite(queueTtlMs) || queueTtlMs <= 0) throw new DomainError(400, 'INVALID_TTL', 'queueTtlMs 非法');
  const pools: Record<string, string> = input.poolStates ?? {};
  const client = await pool.connect();
  const result = { checked: 0, rejectedTtl: 0, rejectedPoolTimeout: 0, stillQueued: 0 };
  try {
    await client.query('BEGIN');
    const { rows } = await client.query("SELECT * FROM market_trigger_dispatch WHERE status='QUEUED' AND tenant_id=$1 FOR UPDATE", [tenant]);
    for (const row of rows) {
      result.checked += 1;
      const state = pools[row.pool_id] ?? row.pool_state ?? 'ACTIVE';
      if (state === 'PAUSED') {
        const pausedAt = row.ttl_paused_at ? new Date(row.ttl_paused_at) : now;
        const pausedTotal = Number(row.ttl_paused_total_ms ?? 0) + Math.max(0, now.getTime() - pausedAt.getTime());
        if (pausedTotal > maxPauseHoldMs) {
          await client.query(
            `UPDATE market_trigger_dispatch SET status='REJECTED', last_error='EVT_POOL_PAUSED_TIMEOUT',
               last_error_detail=$2, pool_state='PAUSED', ttl_paused_at=$3, ttl_paused_total_ms=$4, updated_at=now()
             WHERE dispatch_key=$1 AND tenant_id=$5`,
            [row.dispatch_key, 'PAUSED 冻结累计超过 maxPauseHoldMs，排队项拒绝', pausedAt, pausedTotal, tenant],
          );
          result.rejectedPoolTimeout += 1;
        } else {
          await client.query(
            `UPDATE market_trigger_dispatch SET pool_state='PAUSED', ttl_paused_at=COALESCE(ttl_paused_at,$2),
               ttl_paused_total_ms=$3, updated_at=now() WHERE dispatch_key=$1 AND tenant_id=$4`,
            [row.dispatch_key, pausedAt, Number(row.ttl_paused_total_ms ?? 0), tenant],
          );
          result.stillQueued += 1;
        }
        continue;
      }
      if (state === 'DRAINING' || state === 'CLOSED') {
        await client.query(
          `UPDATE market_trigger_dispatch SET status='REJECTED', pool_state=$2, last_error=$3,
             last_error_detail=$4, updated_at=now() WHERE dispatch_key=$1 AND tenant_id=$5`,
          [row.dispatch_key, state, state === 'DRAINING' ? 'EVT_POOL_DRAINING' : 'EVT_POOL_CLOSED',
            state === 'DRAINING' ? '池 DRAINING：排队项立即拒绝；payload 保留 30 天' : '池 CLOSED：排队项立即拒绝并告警', tenant],
        );
        result.rejectedTtl += 1;
        continue;
      }
      const pausedTotal = Number(row.ttl_paused_total_ms ?? 0)
        + (row.ttl_paused_at ? Math.max(0, now.getTime() - new Date(row.ttl_paused_at).getTime()) : 0);
      const age = now.getTime() - new Date(row.created_at).getTime() - pausedTotal;
      if (age > queueTtlMs) {
        await client.query(
          `UPDATE market_trigger_dispatch SET status='REJECTED', pool_state='ACTIVE',
             ttl_paused_at=NULL, ttl_paused_total_ms=$2,
             last_error='EVT_QUEUE_TTL_EXCEEDED', last_error_detail=$3, updated_at=now()
           WHERE dispatch_key=$1 AND tenant_id=$4`,
          [row.dispatch_key, pausedTotal, `排队 ${age}ms 超过 TTL ${queueTtlMs}ms`, tenant],
        );
        result.rejectedTtl += 1;
      } else {
        await client.query(
          `UPDATE market_trigger_dispatch SET pool_state='ACTIVE', ttl_paused_at=NULL,
             ttl_paused_total_ms=$2, updated_at=now() WHERE dispatch_key=$1 AND tenant_id=$3`,
          [row.dispatch_key, pausedTotal, tenant],
        );
        result.stillQueued += 1;
      }
    }
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** FLT 池状态投影同步（只读 FLT；仅更新派发侧副本，不写执行池） */
export async function applyPoolState(pool: Pool, input: { poolId: string; state: string; tenantId: string; at?: unknown }) {
  if (!input.tenantId) throw new DomainError(400, 'TENANT_REQUIRED', '池状态投影必须指定租户');
  const at = parseTime(input.at);
  const { rows } = await pool.query(
    `UPDATE market_trigger_dispatch
        SET pool_state=$2,
            ttl_paused_at=CASE WHEN $2='PAUSED' THEN COALESCE(ttl_paused_at,$3) ELSE NULL END,
            ttl_paused_total_ms=CASE WHEN $2='ACTIVE' AND ttl_paused_at IS NOT NULL
              THEN ttl_paused_total_ms + GREATEST(0, FLOOR(EXTRACT(EPOCH FROM ($3::timestamptz - ttl_paused_at))*1000))::bigint
              ELSE ttl_paused_total_ms END,
            updated_at=now()
      WHERE pool_id=$1 AND status='QUEUED' AND tenant_id=$4 RETURNING *`,
    [input.poolId, input.state, at, input.tenantId],
  );
  return rows;
}

/** FLT 工具事件状态 → AUTO 派发表 tool_state（FLT 的 COMPLETED/FAILED 表示工具已调用）。 */
export function mapFltToolState(state: string): 'NOT_INVOKED' | 'INVOKED' | 'INVOKED_RESULT_UNKNOWN' | null {
  if (state === 'NOT_INVOKED') return 'NOT_INVOKED';
  if (state === 'INVOKED_RESULT_UNKNOWN') return 'INVOKED_RESULT_UNKNOWN';
  if (state === 'COMPLETED' || state === 'FAILED' || state === 'INVOKED') return 'INVOKED';
  return null;
}

export type ToolStateSyncResult =
  | { applied: true; from: ToolState; to: ToolState; dispatchKey: string }
  | { applied: false; reason: 'NO_CHANGE'; dispatchKey: string; current: ToolState }
  | { applied: false; reason: 'TOOL_STATE_REGRESSION'; dispatchKey: string; current: ToolState; attempted: ToolState };

/**
 * TC-FLT-01 → TC-AUTO-01 自动接线（FLT 进程内调用）：工具事件入库后按 taskRunId 更新派发表。
 * 契约（auto-d14-sec-flt-handoff-2026-11-13.md §2）：
 * - 租户取已认证实例的 tenant_id；taskRunId 找不到记录或 tenant 不符 → null；
 * - 单调 NOT_INVOKED → INVOKED_RESULT_UNKNOWN → INVOKED，允许跳级；回退不抛异常，返回 TOOL_STATE_REGRESSION；
 * - 带条件 UPDATE（rank < 目标）保证并发下也不回退；
 * - 不改派发 status；仅派发已 REJECTED 且结果未知时补死信（运行中 STARTED 不提前死信）；
 * - 生效与回退被拒均写审计 automation.dispatch.tool_state_synced；内部出错写 tool_state_sync_failed 后抛
 *   TOOL_STATE_SYNC_FAILED；审计也写不进去时抛 TOOL_STATE_SYNC_AUDIT_FAILED。
 */
export async function syncToolStateForTaskRun(
  pool: Pool,
  taskRunId: string,
  fltState: string,
  tenantId?: string,
  options: { eventId?: string | null } = {},
): Promise<ToolStateSyncResult | null> {
  const toolState = mapFltToolState(fltState);
  if (!toolState || !taskRunId || !tenantId) return null;
  const eventId = options.eventId ?? null;
  const client = await pool.connect();
  let dispatchKey: string | null = null;
  let fromState: string | null = null;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM market_trigger_dispatch WHERE (run_id=$1 OR task_id=$1) AND tenant_id=$2
        ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
      [taskRunId, tenantId],
    );
    const row = rows[0];
    if (!row) {
      await client.query('COMMIT');
      return null;
    }
    dispatchKey = String(row.dispatch_key);
    fromState = String(row.tool_state);
    const transition = toolStateTransition(fromState, toolState);
    let result: ToolStateSyncResult;
    if (transition === 'NO_CHANGE') {
      result = { applied: false, reason: 'NO_CHANGE', dispatchKey, current: fromState as ToolState };
    } else if (transition === 'REGRESSION') {
      result = { applied: false, reason: 'TOOL_STATE_REGRESSION', dispatchKey, current: fromState as ToolState, attempted: toolState };
      await audit(client, row, 'tool_state_synced', {
        eventId, taskRunId, from: fromState, to: toolState, result: 'REJECTED_REGRESSION', source: 'FLT_TOOL_EVENT',
      });
    } else {
      const resultVerification = toolState === 'INVOKED_RESULT_UNKNOWN' ? 'UNKNOWN' : 'NOT_VERIFIED';
      const deadLetterId = toolState === 'INVOKED_RESULT_UNKNOWN' ? `dl_${randomUUID()}` : null;
      const updated = await client.query(
        `UPDATE market_trigger_dispatch
            SET tool_state=$2, result_verification=$3, updated_at=now(),
                dead_letter_id=CASE WHEN status='REJECTED' AND $2='INVOKED_RESULT_UNKNOWN'
                  THEN COALESCE(dead_letter_id,$4) ELSE dead_letter_id END,
                dead_letter_reason=CASE WHEN status='REJECTED' AND $2='INVOKED_RESULT_UNKNOWN'
                  THEN COALESCE(dead_letter_reason,'INVOKED_RESULT_UNKNOWN') ELSE dead_letter_reason END,
                dead_letter_at=CASE WHEN status='REJECTED' AND $2='INVOKED_RESULT_UNKNOWN'
                  THEN COALESCE(dead_letter_at,now()) ELSE dead_letter_at END
          WHERE dispatch_key=$1 AND tenant_id=$5 AND ${TOOL_STATE_RANK_SQL} < $6
          RETURNING *`,
        [dispatchKey, toolState, resultVerification, deadLetterId, tenantId, TOOL_STATE_RANK[toolState]],
      );
      if (!updated.rows[0]) {
        // 防御：并发下已被推进到更高/相同状态，按当前值重新判定，绝不回退。
        const cur = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [dispatchKey, tenantId]);
        const current = String(cur.rows[0]?.tool_state ?? fromState) as ToolState;
        result = toolStateTransition(current, toolState) === 'REGRESSION'
          ? { applied: false, reason: 'TOOL_STATE_REGRESSION', dispatchKey, current, attempted: toolState }
          : { applied: false, reason: 'NO_CHANGE', dispatchKey, current };
        if (result.reason === 'TOOL_STATE_REGRESSION') {
          await audit(client, cur.rows[0] ?? row, 'tool_state_synced', {
            eventId, taskRunId, from: current, to: toolState, result: 'REJECTED_REGRESSION', source: 'FLT_TOOL_EVENT',
          });
        }
      } else {
        await client.query(
          `UPDATE market_dispatch_attempt a SET tool_state=$3
            WHERE a.tenant_id=$1 AND a.dispatch_key=$2
              AND a.attempt_no = (SELECT max(b.attempt_no) FROM market_dispatch_attempt b WHERE b.tenant_id=$1 AND b.dispatch_key=$2)`,
          [tenantId, dispatchKey, toolState],
        );
        result = { applied: true, from: fromState as ToolState, to: toolState, dispatchKey };
        await audit(client, updated.rows[0], 'tool_state_synced', {
          eventId, taskRunId, from: fromState, to: toolState, result: 'APPLIED', source: 'FLT_TOOL_EVENT',
        });
      }
    }
    await client.query('COMMIT');
    return result;
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    const message = String(error?.message ?? error).slice(0, 500);
    try {
      await enqueueOutbox(pool as any, 'market_trigger_dispatch', dispatchKey ?? `task_run:${taskRunId}`, 'automation.dispatch.tool_state_sync_failed', {
        dispatchKey, tenantId, taskRunId, eventId, from: fromState, to: toolState, error: message,
      });
    } catch (auditError: any) {
      throw new DomainError(500, 'TOOL_STATE_SYNC_AUDIT_FAILED', `tool_state 同步失败且审计写入失败：${message}`, {
        dispatchKey, taskRunId, eventId, auditError: String(auditError?.message ?? auditError).slice(0, 300),
      });
    }
    throw new DomainError(500, 'TOOL_STATE_SYNC_FAILED', `tool_state 同步失败：${message}`, { dispatchKey, taskRunId, eventId });
  } finally {
    client.release();
  }
}

/** 重试：仅 NOT_INVOKED；最多 3 次；每次新 attempt + 新 TaskRun；结果待核实永不重试。 */
export async function retryDispatch(pool: Pool, req: any, dispatchKey: string, input: AnyRow = {}) {
  requireAutomation(req);
  const tenant = await tenantFor(pool, req, 'auto.dispatch.retry', `automation_dispatch:${dispatchKey}`);
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2 FOR UPDATE', [dispatchKey, tenant]);
    const row = rows[0];
    if (!row) await dispatchNotFound(pool, req, 'auto.dispatch.retry', dispatchKey, tenant);
    const classification = classifyRetry(row);
    if (!classification.allowed) {
      if (['DISPATCH_RETRY_LIMIT', 'DISPATCH_RESULT_UNVERIFIED', 'DISPATCH_TOOL_INVOKED'].includes(classification.code)) {
        await markDeadLetter(client, row, classification.reason, classification.code);
      }
      await client.query('COMMIT');
      committed = true;
      throw new DomainError(409, classification.code, classification.reason, { retryAllowed: false });
    }
    const attemptNo = Number(row.attempt_no ?? 0) + 1;
    const revision = Number(input.currentRevision ?? row.subscription_revision);
    const { taskId, runId } = await newTaskRun(pool, client, String(input.runtimeInstanceId ?? ''));
    await client.query(
      `INSERT INTO market_dispatch_attempt
         (attempt_key, tenant_id, dispatch_key, lineage_id, attempt_no, run_kind, subscription_revision, task_id, run_id, status, tool_state)
       VALUES ($1,$8,$2,$3,$4,'RETRY',$5,$6,$7,'QUEUED','NOT_INVOKED')`,
      [attemptKeyFor({ lineageId: row.subscription_id, dispatchKey, attemptNo, runKind: 'RETRY' }),
        dispatchKey, row.subscription_id, attemptNo, revision, taskId, runId, tenant],
    );
    const updated = await client.query(
      `UPDATE market_trigger_dispatch
          SET status='QUEUED', attempt_no=$2, subscription_revision=$3, task_id=$4, run_id=$5,
              tool_state='NOT_INVOKED', result_verification='NOT_VERIFIED', last_error=NULL, last_error_detail=NULL, updated_at=now()
        WHERE dispatch_key=$1 AND tenant_id=$6 RETURNING *`,
      [dispatchKey, attemptNo, revision, taskId, runId, tenant],
    );
    await audit(client, updated.rows[0], 'retried', { taskId, runId, attemptNo, revision });
    await client.query('COMMIT');
    committed = true;
    return { dispatch: updated.rows[0], attemptNo, taskId, runId };
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** 死信重放：仅 AUTO；不可关闭；结果待核实永不重放。 */
export async function replayDeadLetter(pool: Pool, req: any, dispatchKey: string, input: AnyRow = {}) {
  requireAutomation(req);
  const tenant = await tenantFor(pool, req, 'auto.dispatch.replay', `automation_dispatch:${dispatchKey}`);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2 FOR UPDATE', [dispatchKey, tenant]);
    const row = rows[0];
    if (!row) await dispatchNotFound(pool, req, 'auto.dispatch.replay', dispatchKey, tenant);
    const reason = requireReason(input);
    if (!row.dead_letter_id) throw new DomainError(409, 'DISPATCH_NOT_DEAD_LETTER', '仅死信可重放');
    if (row.result_verification === 'UNKNOWN' || row.tool_state === 'INVOKED_RESULT_UNKNOWN') {
      throw new DomainError(409, 'DISPATCH_RESULT_UNVERIFIED', '结果待核实：永不重试/重放，需人工核实或补偿');
    }
    if (row.tool_state === 'INVOKED') {
      throw new DomainError(409, 'DISPATCH_TOOL_INVOKED', '工具已执行；不重放，按失败转人工补偿/死信核实');
    }
    if (row.dead_letter_replayed_at) throw new DomainError(409, 'DISPATCH_ALREADY_REPLAYED', '已重放，不可重复');
    const attemptNo = Number(row.attempt_no ?? 0) + 1;
    const revision = Number(input.currentRevision ?? row.subscription_revision);
    const { taskId, runId } = await newTaskRun(pool, client, String(input.runtimeInstanceId ?? ''));
    await client.query(
      `INSERT INTO market_dispatch_attempt
         (attempt_key, tenant_id, dispatch_key, lineage_id, attempt_no, run_kind, subscription_revision, task_id, run_id, status, tool_state)
       VALUES ($1,$8,$2,$3,$4,'REPLAY',$5,$6,$7,'QUEUED','NOT_INVOKED')`,
      [attemptKeyFor({ lineageId: row.subscription_id, dispatchKey, attemptNo, runKind: 'REPLAY' }),
        dispatchKey, row.subscription_id, attemptNo, revision, taskId, runId, tenant],
    );
    const updated = await client.query(
      `UPDATE market_trigger_dispatch
          SET status='QUEUED', attempt_no=$2, subscription_revision=$3, task_id=$4, run_id=$5,
              tool_state='NOT_INVOKED', result_verification='NOT_VERIFIED', last_error=NULL, last_error_detail=NULL,
              dead_letter_replayed_at=now(), updated_at=now()
        WHERE dispatch_key=$1 AND tenant_id=$6 RETURNING *`,
      [dispatchKey, attemptNo, revision, taskId, runId, tenant],
    );
    await audit(client, updated.rows[0], 'dead_letter_replayed', { taskId, runId, attemptNo, revision, reason, actor: principalOf(req), deadLetterId: row.dead_letter_id });
    await client.query('COMMIT');
    return { dispatch: updated.rows[0], attemptNo, taskId, runId };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 人工改工具状态（HTTP /tool-state）：只进不退（回退 409 TOOL_STATE_REGRESSION）；
 * S3：必填 reason 并写审计 tool_state_set（一期不做双人复核）；结果待核实直接进死信。
 */
export async function setToolState(pool: Pool, req: any, dispatchKey: string, input: AnyRow) {
  requireAutomation(req);
  const tenant = await tenantFor(pool, req, 'auto.dispatch.tool-state', `automation_dispatch:${dispatchKey}`);
  const toolState = String(input.toolState ?? '');
  if (!['NOT_INVOKED', 'INVOKED', 'INVOKED_RESULT_UNKNOWN'].includes(toolState)) {
    throw new DomainError(400, 'INVALID_TOOL_STATE', 'toolState 非法');
  }
  const resultVerification = toolState === 'INVOKED_RESULT_UNKNOWN' ? 'UNKNOWN' : String(input.resultVerification ?? 'NOT_VERIFIED');
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2 FOR UPDATE', [dispatchKey, tenant]);
    const row = rows[0];
    if (!row) await dispatchNotFound(pool, req, 'auto.dispatch.tool-state', dispatchKey, tenant);
    const reason = requireReason(input);
    /**
     * TC-AUTO-02：HTTP 回退被拒也写审计，字段口径与进程内 syncToolStateForTaskRun 一致
     * （automation.dispatch.tool_state_synced / result=REJECTED_REGRESSION），另记 actor、reason。
     * 审计与拒绝在同一事务提交（不改派发记录）；审计写不进则回滚并抛 500 TOOL_STATE_AUDIT_FAILED（fail-closed，同 sync）。
     * 响应体与状态码不变：409 TOOL_STATE_REGRESSION。
     */
    const rejectRegression = async (current: string, message: string, details: Record<string, unknown>): Promise<never> => {
      try {
        await audit(client, { ...row, tool_state: current }, 'tool_state_synced', {
          eventId: null, taskRunId: row.run_id ?? row.task_id ?? null, from: current, to: toolState,
          result: 'REJECTED_REGRESSION', source: 'MANUAL', actor: principalOf(req), reason,
        });
      } catch (auditError: any) {
        throw envelopeError(500, 'TOOL_STATE_AUDIT_FAILED', `回退被拒审计写入失败：${String(auditError?.message ?? auditError).slice(0, 300)}`);
      }
      await client.query('COMMIT');
      committed = true;
      throw new DomainError(409, 'TOOL_STATE_REGRESSION', message, details);
    };
    const transition = toolStateTransition(String(row.tool_state), toolState);
    if (transition === 'REGRESSION') {
      await rejectRegression(String(row.tool_state), `tool_state 只进不退：${row.tool_state} → ${toolState} 被拒绝`, {
        current: row.tool_state, attempted: toolState,
      });
    }
    if (transition === 'NO_CHANGE') {
      await client.query('COMMIT');
      return { dispatch: row, applied: false, reason: 'NO_CHANGE' };
    }
    const runUpdate = () => client.query(
      `UPDATE market_trigger_dispatch SET tool_state=$2, result_verification=$3, last_error=COALESCE($4,last_error), updated_at=now()
        WHERE dispatch_key=$1 AND tenant_id=$5 AND ${TOOL_STATE_RANK_SQL} < $6 RETURNING *`,
      [dispatchKey, toolState, resultVerification, input.errorCode ?? null, tenant, TOOL_STATE_RANK[toolState as ToolState]],
    );
    let updated = await runUpdate();
    let from = String(row.tool_state);
    /**
     * TC-AUTO-02b：条件 UPDATE 命中 0 行（并发路径）——先重读当前 tool_state，再按 sync 规则判定：
     * 记录已不存在 → 404 DISPATCH_NOT_FOUND；与尝试值相同 → NO_CHANGE（同现有 HTTP 无变化响应，不写回退审计）；
     * 已推进得更远 → 409 TOOL_STATE_REGRESSION + REJECTED_REGRESSION 审计；仍落后 → 按当前值重试一次，再落空回滚并 409 TOOL_STATE_CONFLICT。
     */
    for (let retried = false; !updated.rows[0]; retried = true) {
      const cur = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [dispatchKey, tenant]);
      const curRow = cur.rows[0];
      if (!curRow) throw new DomainError(404, 'DISPATCH_NOT_FOUND', '派发记录不存在');
      const curTransition = toolStateTransition(String(curRow.tool_state), toolState);
      if (curTransition === 'NO_CHANGE') {
        await client.query('COMMIT');
        committed = true;
        return { dispatch: curRow, applied: false, reason: 'NO_CHANGE' };
      }
      if (curTransition === 'REGRESSION') {
        // TC-AUTO-02c：响应体与非并发回退 409 一致（current + attempted）
        await rejectRegression(String(curRow.tool_state), 'tool_state 已被并发推进，拒绝回退', { current: curRow.tool_state, attempted: toolState });
      }
      if (retried) throw new DomainError(409, 'TOOL_STATE_CONFLICT', 'tool_state 并发更新冲突，重试一次仍未生效，请稍后重试');
      from = String(curRow.tool_state);
      updated = await runUpdate();
    }
    await audit(client, updated.rows[0], 'tool_state_set', {
      from, to: toolState, reason, actor: principalOf(req), source: 'MANUAL',
    });
    if (toolState === 'INVOKED_RESULT_UNKNOWN') {
      updated = { rows: [await markDeadLetter(client, updated.rows[0], 'INVOKED_RESULT_UNKNOWN：工具已执行、结果未知', 'EVT_RESULT_UNVERIFIED')] } as any;
    }
    await client.query('COMMIT');
    committed = true;
    return { dispatch: updated.rows[0], applied: true, from, to: toolState };
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export function registerAutomationDispatch(app: FastifyInstance, pool: Pool) {
  app.post('/api/v1/automation/dispatches', wrap(async (req) => createDispatch(pool, req, req.body ?? {})));
  app.get('/api/v1/automation/dispatches', wrap(async (req) => {
    requireAutomation(req);
    const { status } = req.query as { status?: string };
    const args: unknown[] = [await tenantFor(pool, req, 'auto.dispatch.list')];
    let sql = 'SELECT * FROM market_trigger_dispatch WHERE tenant_id=$1';
    if (status) { args.push(status); sql += ` AND status=$${args.length}`; }
    sql += ' ORDER BY created_at DESC LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return rows;
  }));
  app.post('/api/v1/automation/dispatches/ttl-sweep', wrap(async (req) => sweepQueueTtl(pool, req, req.body ?? {})));
  app.post('/api/v1/automation/dispatches/:key/dispatch', wrap(async (req: any) =>
    dispatchNow(pool, req, req.params.key, req.body ?? {})));
  app.post('/api/v1/automation/dispatches/:key/retry', wrap(async (req: any) =>
    retryDispatch(pool, req, req.params.key, req.body ?? {})));
  app.post('/api/v1/automation/dispatches/:key/replay', wrap(async (req: any) =>
    replayDeadLetter(pool, req, req.params.key, req.body ?? {})));
  app.post('/api/v1/automation/dispatches/:key/tool-state', wrap(async (req: any) =>
    setToolState(pool, req, req.params.key, req.body ?? {})));
  app.post('/api/v1/automation/dispatches/:key/dead-letter/close', wrap(async (req, reply) => {
    requireAutomation(req);
    return reply.code(409).send({ error: 'DEAD_LETTER_NOT_CLOSABLE', message: '死信不可关闭；仅可重放' });
  }));
}
