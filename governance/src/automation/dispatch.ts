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
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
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
  if (auth.nodeId) throw new DomainError(403, 'AUTOMATION_HUMAN_ONLY', '节点身份不得调用 AUTO 人工操作');
  const roles: string[] = auth.roles ?? [];
  if (!roles.some((r) => allowed.includes(r))) {
    throw new DomainError(403, 'AUTOMATION_FORBIDDEN', '缺少 AUTO 调度操作权限');
  }
  return auth;
}

function tenantOf(req: any): string {
  return String(req?.auth?.defaultTenantId ?? req?.auth?.tenantId ?? 'default');
}

function fail(reply: FastifyReply, error: unknown) {
  if (error instanceof DomainError) {
    return reply.code(error.status).send({ error: error.code, message: error.message, ...(error.details ?? {}) });
  }
  const e = error as any;
  if (e?.code === '23505') return reply.code(409).send({ error: 'CONFLICT', message: '唯一键冲突' });
  return reply.code(500).send({ error: 'INTERNAL', message: String(e?.message ?? e) });
}

const wrap = (handler: (req: any, reply: FastifyReply) => Promise<unknown>) =>
  async (req: any, reply: FastifyReply) => {
    try { return await handler(req, reply); } catch (error) { return fail(reply, error); }
  };

async function newTaskRun(client: PoolClient, runtimeInstanceId: string): Promise<{ taskId: string; runId: string }> {
  if (!runtimeInstanceId) throw new DomainError(400, 'RUNTIME_INSTANCE_REQUIRED', '重试/重放需要 runtimeInstanceId 以创建新 TaskRun');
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
    dispatchKey: row.dispatch_key, subscriptionId: row.subscription_id, attemptNo: row.attempt_no,
    toolState: row.tool_state, ...payload,
  });
}

async function markDeadLetter(client: PoolClient, row: AnyRow, reason: string, errorCode: string) {
  const deadLetterId = `dl_${randomUUID()}`;
  const { rows } = await client.query(
    `UPDATE market_trigger_dispatch
        SET status='REJECTED', dead_letter_id=COALESCE(dead_letter_id,$2), dead_letter_reason=$3,
            dead_letter_at=COALESCE(dead_letter_at,now()), last_error=COALESCE(last_error,$4), updated_at=now()
      WHERE dispatch_key=$1 RETURNING *`,
    [row.dispatch_key, deadLetterId, reason, errorCode],
  );
  await audit(client, rows[0], 'dead_lettered', { deadLetterId: rows[0].dead_letter_id, reason });
  return rows[0];
}

/** 创建派发记录；同 dispatchKey 仅一行（ON CONFLICT DO NOTHING → DUPLICATE）。 */
export async function createDispatch(pool: Pool, req: any, input: AnyRow) {
  const auth = requireAutomation(req);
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
     ON CONFLICT (dispatch_key) DO NOTHING RETURNING *`,
    [dispatchKey, tenantOf(req), String(input.subscriptionId), Number(input.subscriptionRevision),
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

  const existing = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [dispatchKey]);
  if (!existing.rows[0]) throw new DomainError(500, 'DISPATCH_INSERT_FAILED', '派发记录插入失败');
  return { duplicate: true, dispatch: existing.rows[0] };
}

/** 首次派发：为 QUEUED 记录建新 TaskRun（重复调用不重复建）。 */
export async function dispatchNow(pool: Pool, req: any, dispatchKey: string, input: AnyRow = {}) {
  requireAutomation(req);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 FOR UPDATE', [dispatchKey]);
    const row = rows[0];
    if (!row) throw new DomainError(404, 'DISPATCH_NOT_FOUND', '派发记录不存在');
    if (row.task_id) {
      await client.query('COMMIT');
      return { idempotent: true, dispatch: row };
    }
    if (row.status !== 'QUEUED') throw new DomainError(409, 'DISPATCH_NOT_QUEUED', '仅 QUEUED 可派发');
    const { taskId, runId } = await newTaskRun(client, String(input.runtimeInstanceId ?? ''));
    const attemptNo = Math.max(1, Number(row.attempt_no ?? 0));
    await client.query(
      `UPDATE market_trigger_dispatch
          SET status='DISPATCHING', task_id=$2, run_id=$3, attempt_no=$4, updated_at=now()
        WHERE dispatch_key=$1`,
      [dispatchKey, taskId, runId, attemptNo],
    );
    await client.query(
      `INSERT INTO market_dispatch_attempt
         (attempt_key, dispatch_key, lineage_id, attempt_no, run_kind, subscription_revision, task_id, run_id, status, tool_state)
       VALUES ($1,$2,$3,$4,'DISPATCH',$5,$6,$7,'QUEUED','NOT_INVOKED')
       ON CONFLICT (dispatch_key, attempt_no) DO NOTHING`,
      [attemptKeyFor({ lineageId: row.subscription_id, dispatchKey, attemptNo, runKind: 'DISPATCH' }),
        dispatchKey, row.subscription_id, attemptNo, row.subscription_revision, taskId, runId],
    );
    await audit(client, row, 'dispatched', { taskId, runId, attemptNo });
    const updated = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [dispatchKey]);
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
  const now = parseTime(input.now);
  const queueTtlMs = Number(input.queueTtlMs ?? 15 * 60 * 1000);
  const maxPauseHoldMs = Number(input.maxPauseHoldMs ?? MAX_PAUSE_HOLD_MS);
  if (!Number.isFinite(queueTtlMs) || queueTtlMs <= 0) throw new DomainError(400, 'INVALID_TTL', 'queueTtlMs 非法');
  const pools: Record<string, string> = input.poolStates ?? {};
  const client = await pool.connect();
  const result = { checked: 0, rejectedTtl: 0, rejectedPoolTimeout: 0, stillQueued: 0 };
  try {
    await client.query('BEGIN');
    const { rows } = await client.query("SELECT * FROM market_trigger_dispatch WHERE status='QUEUED' FOR UPDATE");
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
             WHERE dispatch_key=$1`,
            [row.dispatch_key, 'PAUSED 冻结累计超过 maxPauseHoldMs，排队项拒绝', pausedAt, pausedTotal],
          );
          result.rejectedPoolTimeout += 1;
        } else {
          await client.query(
            `UPDATE market_trigger_dispatch SET pool_state='PAUSED', ttl_paused_at=COALESCE(ttl_paused_at,$2),
               ttl_paused_total_ms=$3, updated_at=now() WHERE dispatch_key=$1`,
            [row.dispatch_key, pausedAt, Number(row.ttl_paused_total_ms ?? 0)],
          );
          result.stillQueued += 1;
        }
        continue;
      }
      if (state === 'DRAINING' || state === 'CLOSED') {
        await client.query(
          `UPDATE market_trigger_dispatch SET status='REJECTED', pool_state=$2, last_error=$3,
             last_error_detail=$4, updated_at=now() WHERE dispatch_key=$1`,
          [row.dispatch_key, state, state === 'DRAINING' ? 'EVT_POOL_DRAINING' : 'EVT_POOL_CLOSED',
            state === 'DRAINING' ? '池 DRAINING：排队项立即拒绝；payload 保留 30 天' : '池 CLOSED：排队项立即拒绝并告警'],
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
           WHERE dispatch_key=$1`,
          [row.dispatch_key, pausedTotal, `排队 ${age}ms 超过 TTL ${queueTtlMs}ms`],
        );
        result.rejectedTtl += 1;
      } else {
        await client.query(
          `UPDATE market_trigger_dispatch SET pool_state='ACTIVE', ttl_paused_at=NULL,
             ttl_paused_total_ms=$2, updated_at=now() WHERE dispatch_key=$1`,
          [row.dispatch_key, pausedTotal],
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
export async function applyPoolState(pool: Pool, input: { poolId: string; state: string; at?: unknown }) {
  const at = parseTime(input.at);
  const { rows } = await pool.query(
    `UPDATE market_trigger_dispatch
        SET pool_state=$2,
            ttl_paused_at=CASE WHEN $2='PAUSED' THEN COALESCE(ttl_paused_at,$3) ELSE NULL END,
            ttl_paused_total_ms=CASE WHEN $2='ACTIVE' AND ttl_paused_at IS NOT NULL
              THEN ttl_paused_total_ms + GREATEST(0, FLOOR(EXTRACT(EPOCH FROM ($3::timestamptz - ttl_paused_at))*1000))::bigint
              ELSE ttl_paused_total_ms END,
            updated_at=now()
      WHERE pool_id=$1 AND status='QUEUED' RETURNING *`,
    [input.poolId, input.state, at],
  );
  return rows;
}

/** 重试：仅 NOT_INVOKED；最多 3 次；每次新 attempt + 新 TaskRun；结果待核实永不重试。 */
export async function retryDispatch(pool: Pool, req: any, dispatchKey: string, input: AnyRow = {}) {
  requireAutomation(req);
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 FOR UPDATE', [dispatchKey]);
    const row = rows[0];
    if (!row) throw new DomainError(404, 'DISPATCH_NOT_FOUND', '派发记录不存在');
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
    const { taskId, runId } = await newTaskRun(client, String(input.runtimeInstanceId ?? ''));
    await client.query(
      `INSERT INTO market_dispatch_attempt
         (attempt_key, dispatch_key, lineage_id, attempt_no, run_kind, subscription_revision, task_id, run_id, status, tool_state)
       VALUES ($1,$2,$3,$4,'RETRY',$5,$6,$7,'QUEUED','NOT_INVOKED')`,
      [attemptKeyFor({ lineageId: row.subscription_id, dispatchKey, attemptNo, runKind: 'RETRY' }),
        dispatchKey, row.subscription_id, attemptNo, revision, taskId, runId],
    );
    const updated = await client.query(
      `UPDATE market_trigger_dispatch
          SET status='QUEUED', attempt_no=$2, subscription_revision=$3, task_id=$4, run_id=$5,
              tool_state='NOT_INVOKED', result_verification='NOT_VERIFIED', last_error=NULL, last_error_detail=NULL, updated_at=now()
        WHERE dispatch_key=$1 RETURNING *`,
      [dispatchKey, attemptNo, revision, taskId, runId],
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
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 FOR UPDATE', [dispatchKey]);
    const row = rows[0];
    if (!row) throw new DomainError(404, 'DISPATCH_NOT_FOUND', '派发记录不存在');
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
    const { taskId, runId } = await newTaskRun(client, String(input.runtimeInstanceId ?? ''));
    await client.query(
      `INSERT INTO market_dispatch_attempt
         (attempt_key, dispatch_key, lineage_id, attempt_no, run_kind, subscription_revision, task_id, run_id, status, tool_state)
       VALUES ($1,$2,$3,$4,'REPLAY',$5,$6,$7,'QUEUED','NOT_INVOKED')`,
      [attemptKeyFor({ lineageId: row.subscription_id, dispatchKey, attemptNo, runKind: 'REPLAY' }),
        dispatchKey, row.subscription_id, attemptNo, revision, taskId, runId],
    );
    const updated = await client.query(
      `UPDATE market_trigger_dispatch
          SET status='QUEUED', attempt_no=$2, subscription_revision=$3, task_id=$4, run_id=$5,
              tool_state='NOT_INVOKED', result_verification='NOT_VERIFIED', last_error=NULL, last_error_detail=NULL,
              dead_letter_replayed_at=now(), updated_at=now()
        WHERE dispatch_key=$1 RETURNING *`,
      [dispatchKey, attemptNo, revision, taskId, runId],
    );
    await audit(client, updated.rows[0], 'dead_letter_replayed', { taskId, runId, attemptNo, revision });
    await client.query('COMMIT');
    return { dispatch: updated.rows[0], attemptNo, taskId, runId };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** 工具状态同步（FLT → AUTO）：结果待核实直接进死信。 */
export async function setToolState(pool: Pool, req: any, dispatchKey: string, input: AnyRow) {
  requireAutomation(req);
  const toolState = String(input.toolState ?? '');
  if (!['NOT_INVOKED', 'INVOKED', 'INVOKED_RESULT_UNKNOWN'].includes(toolState)) {
    throw new DomainError(400, 'INVALID_TOOL_STATE', 'toolState 非法');
  }
  const resultVerification = toolState === 'INVOKED_RESULT_UNKNOWN' ? 'UNKNOWN' : String(input.resultVerification ?? 'NOT_VERIFIED');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 FOR UPDATE', [dispatchKey]);
    const row = rows[0];
    if (!row) throw new DomainError(404, 'DISPATCH_NOT_FOUND', '派发记录不存在');
    let updated = await client.query(
      `UPDATE market_trigger_dispatch SET tool_state=$2, result_verification=$3, last_error=COALESCE($4,last_error), updated_at=now()
        WHERE dispatch_key=$1 RETURNING *`,
      [dispatchKey, toolState, resultVerification, input.errorCode ?? null],
    );
    if (toolState === 'INVOKED_RESULT_UNKNOWN') {
      updated = { rows: [await markDeadLetter(client, updated.rows[0], 'INVOKED_RESULT_UNKNOWN：工具已执行、结果未知', 'EVT_RESULT_UNVERIFIED')] } as any;
    }
    await client.query('COMMIT');
    return { dispatch: updated.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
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
    const args: unknown[] = [tenantOf(req)];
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
