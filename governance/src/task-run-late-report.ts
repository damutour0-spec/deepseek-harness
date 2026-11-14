/**
 * TC-P1-CLOSE-RUN-01（OQ-52 Q4，Manager 裁定第 4(c) 项）：离线 sweep 收口后的迟到上报。
 *
 * - 迟到的 start / complete / fail / cancelled / result 仍按原有守卫回 409，终态不变；
 * - 只追加证据：写一条 normalized_run_event（event_type=TASK_RUN_LATE_REPORT）+ Outbox，
 *   并写一条 authz_log 审计（allowed=false）；
 * - 只处理由离线 sweep 收口的运行（termination.source=OFFLINE_LEASE_SWEEP），其它 409 不受影响。
 *
 * 本模块不依赖 task-run-review.ts / fleet-v1.ts，避免循环引用。
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { enqueueOutbox } from './outbox.js';

export const OFFLINE_LEASE_SWEEP_SOURCE = 'OFFLINE_LEASE_SWEEP';
export const OFFLINE_LEASE_SWEEP_REASON = 'LEASE_EXPIRED';
/** sweep 收口链上的状态；运行处于这些状态时，迟到上报只记证据。 */
export const OFFLINE_SWEEP_CHAIN_STATUSES = ['TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED_UNCERTAIN'] as const;
export const LATE_REPORT_EVENT_TYPE = 'TASK_RUN_LATE_REPORT';
export const LATE_REPORT_AUDIT_ACTION = 'task.late_report';

export interface LateReportInput {
  taskRunId: string;
  /** 迟到上报的入口：start / complete / fail / cancelled / result。 */
  action: string;
  /** 该上报原本想推进到的状态。 */
  attemptedStatus: string;
  /** 上报方（节点证书 / 用户 / 服务身份）。 */
  actor: string;
  /** 实际返回给调用方的错误码（仍为 409）。 */
  errorCode: string;
}

export function isOfflineSweptRun(run: any): boolean {
  return Boolean(run)
    && run.termination?.source === OFFLINE_LEASE_SWEEP_SOURCE
    && (OFFLINE_SWEEP_CHAIN_STATUSES as readonly string[]).includes(run.status);
}

/** 节点 / 用户 / 服务身份的审计主体名。 */
export function lateReportActorOf(req: any): string {
  const auth = req?.auth ?? {};
  if (auth.nodeId) return `node:${auth.nodeId}`;
  if (auth.serviceId) return `service.${auth.serviceId}`;
  return String(auth.userId ?? 'anonymous');
}

/**
 * 运行已被离线 sweep 收口时，记录迟到上报证据并返回 true；否则不写任何东西并返回 false。
 * 不修改 task_run（终态不变）。
 */
export async function recordLateReportIfSwept(pool: Pool, input: LateReportInput): Promise<boolean> {
  if (!input.taskRunId) return false;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT t.id, t.status, t.termination, t.runtime_instance_id, t.session_id, t.package_release_id,
              ri.node_id, n.tenant_id
         FROM task_run t
         JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
         JOIN node n ON n.id=ri.node_id
        WHERE t.id=$1`,
      [input.taskRunId],
    );
    const run = rows[0];
    if (!isOfflineSweptRun(run)) {
      await client.query('ROLLBACK');
      return false;
    }
    const eventId = `evt.late.${Date.now().toString(36)}.${randomUUID().slice(0, 8)}`;
    const decision = {
      decision: 'LATE_REPORT_IGNORED_TERMINAL_UNCHANGED',
      currentStatus: run.status,
      attemptedAction: input.action,
      attemptedStatus: input.attemptedStatus,
      responseStatus: 409,
      responseCode: input.errorCode,
      terminationReason: run.termination?.reason ?? null,
      terminationSource: run.termination?.source ?? null,
      reportedBy: input.actor,
    };
    await client.query(
      `INSERT INTO normalized_run_event
         (event_id, event_type, schema_version, tenant_id, node_id, runtime_instance_id, task_run_id, session_id,
          package_release_id, policy_decision, raw_event_type, adapter_version)
       VALUES ($1,$2,'1.0',$3,$4,$5,$6,$7,$8,$9,$10,'governance.run.late-report')`,
      [eventId, LATE_REPORT_EVENT_TYPE, run.tenant_id, run.node_id, run.runtime_instance_id, run.id,
        run.session_id ?? null, run.package_release_id ?? null, JSON.stringify(decision), input.action],
    );
    await enqueueOutbox(client, 'event', eventId, `events.${run.tenant_id}.${LATE_REPORT_EVENT_TYPE}`, {
      eventId, eventType: LATE_REPORT_EVENT_TYPE, taskRunId: run.id, ...decision,
    });
    await client.query(
      'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,false)',
      [input.actor, `task_run:${run.id}`, LATE_REPORT_AUDIT_ACTION, JSON.stringify({ eventId, ...decision })],
    );
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
