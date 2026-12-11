// src/events-v1.ts —— NormalizedRunEvent 统一运行证据（v3.1 §11，/api/v1 前缀）
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { enqueueOutbox } from './outbox.js';
import { authorizeInstance, authorizeTask, tenantScope } from './fleet-auth.js';

function fail(reply: any, code: number, ecode: string, message: string) {
  return reply.code(code).send({ error: { code: ecode, message } });
}

export function registerEventsV1(app: FastifyInstance, pool: Pool) {
  // 事件摄入：业务记录与 Outbox 同事务；重复 eventId 不产生第二条 Outbox。
  app.post('/api/v1/events', async (req, reply) => {
    const b = req.body as any;
    if (!b.eventId || !b.eventType) return fail(reply, 400, 'EVENT_FIELDS_REQUIRED', 'eventId/eventType are required');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (process.env.AUTH_DISABLED !== 'true') {
        if (!b.runtimeInstanceId) throw { status: 400, code: 'EVENT_INSTANCE_REQUIRED', message: 'runtimeInstanceId is required for authenticated event ingestion' };
        const instance = await authorizeInstance(client, req, b.runtimeInstanceId, { nodeOnly: true });
        if (b.nodeId && b.nodeId !== instance.node_id) throw { status: 403, code: 'EVENT_NODE_MISMATCH', message: 'event nodeId must match the runtime instance owner' };
        if (b.tenantId && b.tenantId !== instance.tenant_id) throw { status: 403, code: 'EVENT_TENANT_MISMATCH', message: 'event tenantId must match the runtime instance tenant' };
        if (b.taskRunId) {
          const task = await authorizeTask(client, req, b.taskRunId, { nodeOnly: true });
          if (task.runtime_instance_id !== b.runtimeInstanceId) throw { status: 403, code: 'EVENT_TASK_INSTANCE_MISMATCH', message: 'event task and runtime instance do not match' };
        }
        b.nodeId = instance.node_id;
        b.tenantId = instance.tenant_id;
      }
      const { rows } = await client.query(
        `INSERT INTO normalized_run_event
         (event_id, event_type, schema_version, tenant_id, node_id, runtime_instance_id, task_run_id, session_id,
          package_release_id, asset_snapshot_id, build_digest, policy_decision, approval_id, duration_ms, usage, result_ref,
          raw_event_type, adapter_version, trace_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         ON CONFLICT (event_id) DO NOTHING RETURNING *`,
        [b.eventId, b.eventType, b.schemaVersion ?? '1.0', b.tenantId ?? 'default', b.nodeId ?? null,
         b.runtimeInstanceId ?? null, b.taskRunId ?? null, b.sessionId ?? null, b.packageReleaseId ?? null,
         b.assetSnapshotId ?? null, b.buildDigest ?? null, b.policyDecision ?? null, b.approvalId ?? null,
         b.durationMs ?? null, b.usage ?? {}, b.resultRef ?? null, b.rawEventType ?? null,
         b.adapterVersion ?? null, b.traceId ?? null],
      );
      if (rows[0]) await enqueueOutbox(client, 'event', b.eventId, `events.${b.tenantId ?? 'default'}.${b.eventType}`, b);
      await client.query('COMMIT');
      return rows[0] ?? { eventId: b.eventId, duplicated: true };
    } catch (error: any) {
      await client.query('ROLLBACK').catch(() => {});
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'event ingestion failed');
    } finally {
      client.release();
    }
  });

  // 事件查询（按 taskRunId 过滤）
  app.get('/api/v1/events', async (req, reply) => {
    const { taskRunId, runtimeInstanceId, tenantId } = req.query as any;
    let scope: string[];
    try { scope = tenantScope(req, tenantId); }
    catch (error: any) { return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'authorization failed'); }
    const args: unknown[] = [];
    let sql = 'SELECT * FROM normalized_run_event WHERE 1=1';
    if ((req as any).auth?.nodeId) { args.push((req as any).auth.nodeId); sql += ` AND node_id = $${args.length}`; }
    else if (scope.length) { args.push(scope); sql += ` AND tenant_id = ANY($${args.length})`; }
    if (taskRunId) { args.push(taskRunId); sql += ` AND task_run_id = $${args.length}`; }
    if (runtimeInstanceId) { args.push(runtimeInstanceId); sql += ` AND runtime_instance_id = $${args.length}`; }
    sql += ' ORDER BY occurred_at DESC LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return { items: rows, nextCursor: null };
  });
}
