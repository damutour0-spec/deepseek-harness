// TC-FLT-01：DSH 原生工具事件实时上报/落盘/查询（append-only）
// 事件由节点先写本地 WAL 再上报；本路由只做幂等写入、缺口检测与状态推导。
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { authorizeInstance, authorizeTask, tenantScope } from './fleet-auth.js';
import { syncToolStateForTaskRun as defaultSyncToolStateForTaskRun } from './automation/dispatch.js';
import type { ToolStateSyncResult } from './automation/dispatch.js';

const SCHEMA = 'eaagp.resource-tool-event/v1';
const PHASES = new Set(['STARTED', 'FINISHED']);
const RESULT_CODES = new Set(['SUCCESS', 'FAILED', 'TIMEOUT', 'TERMINATED', 'DENIED']);
const FORBIDDEN_OBS_KEYS = new Set(['arguments', 'args', 'result', 'payload', 'body', 'output', 'prompt', 'raw', 'token', 'secret', 'password']);

/** PR-A Phase 2：校验并裁剪 DAG 结构化可观测元数据（拒明文字段，严防凭证/正文落库）。 */
export function sanitizeDagToolEventObservability(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (FORBIDDEN_OBS_KEYS.has(key.toLowerCase())) {
      throw { status: 400, code: 'TOOL_EVENT_PLAINTEXT_FORBIDDEN', message: `observability field "${key}" is forbidden (hash-only WAL required)` };
    }
  }
  const str = (v: unknown, max = 160) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
  const digest = typeof input.frozen_spec_digest === 'string' && /^sha256:[0-9a-f]{64}$/.test(input.frozen_spec_digest)
    ? input.frozen_spec_digest
    : null;
  return {
    trigger_source: str(input.trigger_source, 64),
    task_definition_id: str(input.task_definition_id, 160),
    frozen_spec_digest: digest,
    execution_mode: str(input.execution_mode, 64) ?? 'DAG_DETERMINISTIC',
    pool_slots_active: num(input.pool_slots_active),
    pool_slots_max: num(input.pool_slots_max),
    kill_switch_state: str(input.kill_switch_state, 32),
    duration_ms: num(input.duration_ms),
    outcome: str(input.outcome, 64),
    reason_code: str(input.reason_code, 96),
    lease_id: str(input.lease_id, 160),
    correlation_id: str(input.correlation_id, 160),
  };
}

function fail(reply: any, code: number, ecode: string, message: string) {
  return reply.code(code).send({ error: { code: ecode, message } });
}

export type SyncToolStateForTaskRun = (
  pool: Pool,
  taskRunId: string,
  fltState: string,
  tenantId?: string,
  options?: { eventId?: string | null },
) => Promise<ToolStateSyncResult | null>;

export function deriveToolState(events: any[]): { state: string; toolCallId: string | null; lastEvent: any } {
  const ordered = [...events].sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime());
  if (!ordered.length) return { state: 'NOT_INVOKED', toolCallId: null, lastEvent: null };
  const byCall = new Map<string, any[]>();
  for (const event of ordered) {
    const list = byCall.get(event.tool_call_id) ?? [];
    list.push(event);
    byCall.set(event.tool_call_id, list);
  }
  const latestCallId = ordered[ordered.length - 1].tool_call_id;
  const callEvents = byCall.get(latestCallId) ?? [];
  const started = callEvents.some((event) => event.phase === 'STARTED');
  const finished = callEvents.find((event) => event.phase === 'FINISHED');
  if (!started) return { state: 'NOT_INVOKED', toolCallId: latestCallId, lastEvent: ordered[ordered.length - 1] };
  if (!finished) return { state: 'INVOKED_RESULT_UNKNOWN', toolCallId: latestCallId, lastEvent: ordered[ordered.length - 1] };
  return { state: finished.result_code === 'SUCCESS' ? 'COMPLETED' : 'FAILED', toolCallId: latestCallId, lastEvent: finished };
}

/** 本次运行已有事件时，不把 NOT_INVOKED 传给 AUTO，避免乱序推导造成状态回退。 */
export function shouldSyncDerivedState(state: { state: string; lastEvent: any } | null): boolean {
  if (!state) return false;
  if (state.state === 'NOT_INVOKED' && state.lastEvent) return false;
  return true;
}

async function markToolStateSyncFailed(pool: Pool, eventId: string, error: unknown): Promise<void> {
  const message = String((error as any)?.message ?? error).slice(0, 500);
  try {
    await pool.query(
      `UPDATE flt_resource_tool_event
          SET tool_state_sync_failed_at = now(), tool_state_sync_error = $2
        WHERE event_id = $1`,
      [eventId, message],
    );
  } catch (markError: any) {
    console.warn(`[flt-tool-events] 写入 tool_state 同步失败标记失败: ${String(markError?.message ?? markError).slice(0, 300)}`);
  }
}

export function registerFltToolEvents(
  app: FastifyInstance,
  pool: Pool,
  options: { syncToolStateForTaskRun?: SyncToolStateForTaskRun } = {},
) {
  const syncToolState = options.syncToolStateForTaskRun ?? defaultSyncToolStateForTaskRun;

  app.post('/api/v1/market/dsh/tool-events', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    if (!b.eventId || !b.runtimeInstanceId || !b.toolCallId || !PHASES.has(b.phase) || !b.sequence || !b.occurredAt) {
      return fail(reply, 400, 'TOOL_EVENT_FIELDS_REQUIRED', 'eventId/runtimeInstanceId/toolCallId/phase/sequence/occurredAt are required');
    }
    if (b.phase === 'FINISHED' && !RESULT_CODES.has(b.resultCode)) return fail(reply, 400, 'TOOL_EVENT_RESULT_REQUIRED', 'FINISHED requires a valid resultCode');
    try {
      if (b.observability !== undefined && b.observability !== null) {
        b.observability = sanitizeDagToolEventObservability(b.observability);
      }
      let instanceTenantId: string | undefined;
      if (process.env.AUTH_DISABLED !== 'true') {
        const instance = await authorizeInstance(pool, req, b.runtimeInstanceId, { nodeOnly: true });
        if (b.taskRunId) {
          const task = await authorizeTask(pool, req, b.taskRunId, { nodeOnly: true });
          if (task.runtime_instance_id !== b.runtimeInstanceId) throw { status: 403, code: 'TOOL_EVENT_TASK_INSTANCE_MISMATCH', message: 'task and runtime instance do not match' };
        }
        instanceTenantId = instance.tenant_id;
        b.nodeId = instance.node_id;
        b.tenantId = instance.tenant_id;
      }
      const previous = await pool.query(
        `SELECT max(sequence) AS last FROM flt_resource_tool_event
         WHERE runtime_instance_id=$1 AND task_run_id IS NOT DISTINCT FROM $2 AND sequence < $3`,
        [b.runtimeInstanceId, b.taskRunId ?? null, b.sequence],
      );
      const last = previous.rows[0]?.last == null ? null : Number(previous.rows[0].last);
      const gap = last != null && Number(b.sequence) > last + 1;
      const inserted = await pool.query(
        `INSERT INTO flt_resource_tool_event
         (event_id,schema_version,tenant_id,node_id,runtime_instance_id,task_run_id,session_id,tool_call_id,tool_id,
          runtime_tool_name,execution_mode,phase,result_code,sequence,prev_event_hash,args_hash,result_hash,reported_via,occurred_at,raw)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
        [b.eventId, SCHEMA, b.tenantId ?? 'default', b.nodeId ?? null, b.runtimeInstanceId, b.taskRunId ?? null,
         b.sessionId ?? null, b.toolCallId, b.toolId ?? b.runtimeToolName ?? null, b.runtimeToolName ?? b.toolId ?? null,
         b.executionMode ?? null, b.phase, b.resultCode ?? null, b.sequence, b.prevEventHash ?? null,
         b.argsHash ?? null, b.resultHash ?? null, b.reportedVia ?? 'REALTIME', b.occurredAt, b],
      );
      const duplicate = !inserted.rows[0];
      const state = await stateFor(pool, b.taskRunId ?? null, b.runtimeInstanceId);
      // TC-FLT-01 → TC-AUTO-01：工具事件入库后自动同步派发表；租户只取已认证实例的 tenant_id（S5）。
      // PR-A Phase 1（A/C Obs）：DAG_DETERMINISTIC 直跑为只读多步执行，不触发 AUTO market_trigger_dispatch
      // 的 tool_state 自动同步，避免多步事件产生意外 dispatch 变更或 TOOL_STATE_REGRESSION。
      const isDagDirect = b.executionMode === 'DAG_DETERMINISTIC';
      if (b.taskRunId && !isDagDirect && shouldSyncDerivedState(state)) {
        try {
          const result = await syncToolState(pool, b.taskRunId, state.state, instanceTenantId, { eventId: b.eventId });
          if (result && result.applied === false && result.reason === 'TOOL_STATE_REGRESSION') {
            console.info(
              `[flt-tool-events] tool_state 回退已忽略 eventId=${b.eventId} dispatchKey=${result.dispatchKey} current=${result.current} attempted=${result.attempted}`,
            );
          }
        } catch (error: any) {
          console.warn(`[flt-tool-events] AUTO tool_state 同步失败（不影响事件落库）: ${String(error?.message ?? error).slice(0, 300)}`);
          await markToolStateSyncFailed(pool, b.eventId, error);
        }
      }
      if (gap) console.warn(`[flt-tool-events] TOOL_EVENT_GAP runtimeInstanceId=${b.runtimeInstanceId} taskRunId=${b.taskRunId ?? '-'} last=${last} got=${b.sequence}`);
      return { accepted: true, duplicate, gap, state };
    } catch (error: any) {
      return fail(reply, error.status ?? 500, error.code ?? 'TOOL_EVENT_INGEST_FAILED', error.message ?? 'tool event ingest failed');
    }
  });

  app.get('/api/v1/market/dsh/tool-events', async (req, reply) => {
    const { taskRunId, runtimeInstanceId, tenantId } = req.query as any;
    let scope: string[];
    try { scope = tenantScope(req, tenantId); }
    catch (error: any) { return fail(reply, error.status ?? 500, error.code ?? 'AUTHORIZATION_FAILED', error.message ?? 'authorization failed'); }
    const args: unknown[] = [];
    let sql = 'SELECT * FROM flt_resource_tool_event WHERE 1=1';
    if ((req as any).auth?.nodeId) { args.push((req as any).auth.nodeId); sql += ` AND node_id = $${args.length}`; }
    else if (scope.length) { args.push(scope); sql += ` AND tenant_id = ANY($${args.length})`; }
    if (taskRunId) { args.push(taskRunId); sql += ` AND task_run_id = $${args.length}`; }
    if (runtimeInstanceId) { args.push(runtimeInstanceId); sql += ` AND runtime_instance_id = $${args.length}`; }
    sql += ' ORDER BY occurred_at DESC, sequence DESC LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return { items: rows, state: deriveToolState(rows), nextCursor: null };
  });
}

async function stateFor(db: Pick<Pool, 'query'>, taskRunId: string | null, runtimeInstanceId: string): Promise<any> {
  if (!taskRunId) return null;
  const { rows } = await db.query(
    'SELECT * FROM flt_resource_tool_event WHERE task_run_id=$1 AND runtime_instance_id=$2 ORDER BY occurred_at ASC, sequence ASC',
    [taskRunId, runtimeInstanceId],
  );
  return deriveToolState(rows);
}
