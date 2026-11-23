/**
 * TC-RUN-03：结果投递闸门 + ReviewHold（H-13 一期 / C2 / C3 / D3 / H-1=A）
 *
 * 一期语义（P1 §2.5）：
 * - 结果**已生成**、尚未投递时判定；PDP 高危 → `TaskRun → AWAITING_REVIEW`。
 * - 复核前**不发生任何结果投递**：`task_run_output_delivery` 无记录，外部 sink 也无调用。
 * - 复核期间释放执行槽位与 Lease（方案 A），建立 `ReviewHold`；释放后其它运行可重新调度。
 * - 通过后按审批绑定的 `payloadHash`（= 幂等 `effectKey`）exactly-once 投递。
 * - 驳回：`AWAITING_REVIEW → TERMINATED(reason=REVIEW_REJECTED)`，不投递（直达边只用于复核结论）。
 * - 订阅停止等外部终止：`AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED`
 *   （C-1 / D3），复核任务置 `CANCELLED`，不记复核人驳回。
 *
 * 明确不做（NOT RUN / 范围外）：
 * - 工具调用前闸门（H-13 → 二期独立立项）；
 * - 真实外部投递适配器（webhook/KB 写入由 AUTO/连接器落地）；本模块只做**受治理的幂等投递台账**，
 *   `adapter` 固定 `journal`，由后续投递层消费。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { authorizeTask, requireUser, tenantScope } from './fleet-auth.js';
import { enqueueOutbox, type OutboxWriter } from './outbox.js';
import {
  evaluateResultDelivery,
  normalizeOutputTarget,
  type ResultDeliveryVerdict,
} from './result-delivery-pdp.js';
import {
  assertTaskRunTransition,
  isHumanTerminationReason,
  isSystemTerminationReason,
  SLOT_OCCUPYING_STATUSES,
} from './task-run-state.js';
import { lateReportActorOf, recordLateReportIfSwept } from './task-run-late-report.js';
import { turnErrorOf } from './task-run-turn-error.js';
import { assertCompletionLeaseGate, normalizeRuntimeSessionReport, runtimeSessionWriteSql, type RuntimeSessionReport } from './fleet-v1.js';
// C2-9（task-29）：本文件的三条终态写入路径（/result ALLOW、复核 APPROVE、终止链）原先只写
// `task_run.status` 而不释放 `task_run_lease_binding`，导致占用计数虚高、Session 释放误判
// `ACTIVE_BINDINGS_REMAIN`、缺释放审计。C2-9 先在三个 call site（/result ALLOW、复核 APPROVE、
// 终止链）与**状态写入同一事务**内补释放；C2-10（task-30）补齐同类残留的另外两处（复核 REJECT、
// 复核过期 expireReview），合计五个 call site。原因映射与 `TASK_TERMINAL_RELEASE_REASONS` 一致
// （落库终态均为 TERMINATED → `TASK_TERMINATED`），锁序保持 `task_run → binding → lease`。
import { releaseTaskRunLeaseBinding, TASK_TERMINAL_RELEASE_REASONS } from './delivery/lease-occupancy.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

type Failure = { status: number; code: string; message: string; details?: unknown };
const fail = (status: number, code: string, message: string, details?: unknown): Failure => ({ status, code, message, details });
const isFailure = (value: unknown): value is Failure => Boolean(value && typeof value === 'object' && 'code' in value);

export const REVIEW_HELD_STATUS = 'HELD';
export const REVIEW_TASK_STATUS = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'] as const;
export const REVIEW_GATE_STATUS = [
  'GATE_OPEN', 'AWAITING_DECISION', 'RESUME_PENDING', 'RESUMED', 'DENIED', 'VOID', 'EXPIRED',
] as const;

export const REVIEWER_ROLES = ['admin', 'automation-reviewer', 'reviewer', 'sec-approver'];
export const SYSTEM_TERMINATION_ROLES = ['admin', 'automation-operator', 'system'];

const TERMINATION_GRACE_MS = 10_000;
/** OQ-51 证据截止 30s；TC-P1-CLOSE-RUN-01 离线 sweep 第二段复用。 */
export const TERMINATION_EVIDENCE_DEADLINE_MS = 30_000;

function nowIso(now?: Date): string {
  return (now ?? new Date()).toISOString();
}

function idOf(prefix: string): string {
  return `${prefix}.${Date.now().toString(36)}.${randomUUID().slice(0, 8)}`;
}

/** 复核/投递审计事件与业务写入同事务（P1 §3 的 REVIEW_GATE_* 证据）。 */
async function auditEvent(db: OutboxWriter, tenantId: string, taskRunId: string, eventType: string, payload: unknown): Promise<void> {
  await enqueueOutbox(db, 'task_run', taskRunId, `taskrun.${tenantId}.${eventType}`, payload ?? {});
}

export interface ResultReviewConfig {
  /** 挂起保留期限 reviewMaxHoldMs（A-3，默认 24h）。 */
  maxHoldMs: number;
  /** 复核 SLA（默认 120min，仅用于待办倒计时/升级）。 */
  slaMinutes: number;
  /** 租户待复核上限 maxPendingReviews（A-1，默认 100）。 */
  maxPendingReviews: number;
}

export function resultReviewConfig(): ResultReviewConfig {
  const positive = (value: string | undefined, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  return {
    maxHoldMs: positive(process.env.REVIEW_MAX_HOLD_MS, 24 * 60 * 60 * 1000),
    slaMinutes: positive(process.env.REVIEW_SLA_MINUTES, 120),
    maxPendingReviews: positive(process.env.REVIEW_MAX_PENDING, 100),
  };
}

/** 占用执行槽位的运行数（AWAITING_REVIEW 不计入 → 复核即释放槽位）。 */
export async function countSlotOccupyingRuns(db: Db, runtimeInstanceId: string): Promise<number> {
  const { rows } = await db.query(
    'SELECT count(*)::int AS n FROM task_run WHERE runtime_instance_id=$1 AND status = ANY($2::text[])',
    [runtimeInstanceId, SLOT_OCCUPYING_STATUSES],
  );
  return Number(rows[0]?.n ?? 0);
}

async function countPendingReviews(db: Db, tenantId: string): Promise<number> {
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM review_task WHERE tenant_id=$1 AND status='PENDING'",
    [tenantId],
  );
  return Number(rows[0]?.n ?? 0);
}

async function loadRun(db: Db, taskRunId: string): Promise<any | null> {
  const { rows } = await db.query(
    `SELECT t.*, ri.node_id, ri.id AS instance_id, n.tenant_id
     FROM task_run t
     JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
     JOIN node n ON n.id=ri.node_id
     WHERE t.id=$1`,
    [taskRunId],
  );
  return rows[0] ?? null;
}

async function loadPendingReviewTask(db: Db, taskRunId: string): Promise<any | null> {
  const { rows } = await db.query(
    "SELECT * FROM review_task WHERE task_run_id=$1 AND status='PENDING' ORDER BY created_at DESC LIMIT 1",
    [taskRunId],
  );
  return rows[0] ?? null;
}

export function mapReviewGate(row: any): Record<string, unknown> | null {
  if (!row) return null;
  return {
    gateId: row.id,
    tenantId: row.tenant_id,
    taskRunId: row.task_run_id,
    gatePoint: row.gate_point,
    status: row.status,
    payloadHash: row.payload_hash,
    riskClass: row.risk_class,
    reviewRequiredReason: row.review_required_reason,
    policyVersion: row.policy_version,
    outputTarget: row.output_target ?? {},
    suspended: row.suspended ?? {},
    resumeCount: row.resume_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapReviewTask(row: any): Record<string, unknown> | null {
  if (!row) return null;
  return {
    reviewTaskId: row.id,
    tenantId: row.tenant_id,
    taskRunId: row.task_run_id,
    gateId: row.gate_id,
    status: row.status,
    gatePoint: row.gate_point,
    payloadHash: row.payload_hash,
    capabilityDigest: row.capability_digest,
    reviewRequiredReason: row.review_required_reason,
    policyVersion: row.policy_version,
    reviewerRole: row.reviewer_role,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
    slaDeadlineAt: row.sla_deadline_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export function mapReviewHold(row: any): Record<string, unknown> | null {
  if (!row) return null;
  return {
    reviewHoldId: row.id,
    tenantId: row.tenant_id,
    taskRunId: row.task_run_id,
    reviewTaskId: row.review_task_id,
    runtimeInstanceId: row.runtime_instance_id,
    poolId: row.pool_id,
    status: row.status,
    releasedSlot: row.released_slot,
    releasedLease: row.released_lease,
    releasedLeaseIds: row.released_lease_ids ?? [],
    workload: row.workload_snapshot ?? {},
    payloadHash: row.payload_hash,
    releaseReason: row.release_reason,
    heldAt: row.held_at,
    releasedAt: row.released_at,
    expiresAt: row.expires_at,
  };
}

export function mapOutputDelivery(row: any): Record<string, unknown> {
  return {
    deliveryId: row.id,
    taskRunId: row.task_run_id,
    outputType: row.output_type,
    outputTarget: row.output_target ?? {},
    attempt: row.attempt,
    payloadHash: row.payload_hash,
    effectKey: row.effect_key,
    status: row.status,
    adapter: row.adapter,
    reviewTaskId: row.review_task_id,
    deliveredAt: row.delivered_at,
  };
}

/** TC-P1-CLOSE-RUN-01：导出供离线 sweep 落 TERMINATED_UNCERTAIN 复用。 */
export function terminationRecord(input: {
  reason: string;
  requestedBy: string;
  now?: Date;
  chain: string[];
  finalStatus: 'TERMINATED' | 'TERMINATED_UNCERTAIN';
  escalatedToSp3?: boolean;
  isPartial?: boolean;
  evidenceRef?: string | null;
}): Record<string, unknown> {
  const now = input.now ?? new Date();
  return {
    requestedAt: nowIso(now),
    requestedBy: input.requestedBy,
    reason: input.reason,
    chain: input.chain,
    requestedSafePoint: 'SP1_AFTER_CURRENT_TOOL',
    effectiveSafePoint: input.escalatedToSp3 ? 'SP3_FORCE_KILL' : 'SP1_AFTER_CURRENT_TOOL',
    safePointBasis: 'MAX_OF_PLATFORM_DEFAULT_AND_TOOL_DECLARATION',
    escalatedToSp3: input.escalatedToSp3 === true,
    safePointReachedAt: nowIso(now),
    terminatedAt: nowIso(now),
    status: input.finalStatus,
    partial: { isPartial: input.isPartial === true, completedSteps: null, totalSteps: null, uncompletedSteps: [] },
    sideEffects: [],
    evidenceRef: input.evidenceRef ?? null,
    evidenceDeadlineAt: new Date(now.getTime() + TERMINATION_EVIDENCE_DEADLINE_MS).toISOString(),
    graceMs: TERMINATION_GRACE_MS,
  };
}

/**
 * 幂等投递：`effectKey = payloadHash`。重复调用返回既有投递记录（不产生第二条副作用）。
 * 真实外部 sink 未接入；此处为受治理的投递台账（adapter=journal）。
 */
async function deliverExactlyOnce(client: PoolClient, input: {
  tenantId: string;
  taskRunId: string;
  outputTarget: Record<string, any>;
  payloadHash: string;
  payload: unknown;
  reviewTaskId: string | null;
}): Promise<{ delivery: any; duplicate: boolean }> {
  const effectKey = input.payloadHash;
  const outputType = String(input.outputTarget.type ?? 'INTERNAL');
  try {
    const inserted = await client.query(
      `INSERT INTO task_run_output_delivery
         (id, tenant_id, task_run_id, output_type, output_target, attempt, payload_hash, effect_key, status, adapter, review_task_id, result)
       VALUES ($1,$2,$3,$4,$5,1,$6,$7,'DELIVERED','journal',$8,$9)
       ON CONFLICT (effect_key) DO NOTHING
       RETURNING *`,
      [idOf('dlv'), input.tenantId, input.taskRunId, outputType, JSON.stringify(input.outputTarget),
        input.payloadHash, effectKey, input.reviewTaskId, JSON.stringify(input.payload ?? null)],
    );
    if (inserted.rows[0]) return { delivery: inserted.rows[0], duplicate: false };
  } catch (error) {
    if ((error as any)?.code === '23505') throw fail(409, 'OUTPUT_DELIVERY_CONFLICT', 'a different delivery already occupies this run/target/attempt slot');
    throw error;
  }
  const existing = await client.query('SELECT * FROM task_run_output_delivery WHERE effect_key=$1', [effectKey]);
  if (!existing.rows[0]) throw fail(409, 'OUTPUT_DELIVERY_CONFLICT', 'delivery record disappeared during idempotent replay');
  return { delivery: existing.rows[0], duplicate: true };
}

/** TC-P1-CLOSE-RUN-01：导出供离线 sweep 释放该运行的 Lease 复用。 */
export async function releaseLeases(client: PoolClient, taskRunId: string): Promise<string[]> {
  const { rows } = await client.query(
    'UPDATE policy_lease SET revoked=true WHERE task_run_id=$1 AND revoked=false RETURNING id',
    [taskRunId],
  );
  return rows.map((row) => row.id);
}

/** 结果提交与投递闸门。成功（ALLOW）→ COMPLETED；高危（REVIEW）→ AWAITING_REVIEW。 */
export async function submitResult(pool: Pool, input: {
  taskRunId: string;
  payload: unknown;
  outputTarget?: unknown;
  riskProfile?: { riskClass?: string | null } | null;
  reviewPolicy?: { mode?: string | null } | null;
  now?: Date;
  /** 仅用于门禁记录历史无绑定任务（C2-7）；生产传 req.log，测试可省略。 */
  log?: { warn?: (info: Record<string, unknown>, message: string) => void };
  /** OBS-2（task-21 / v51）：节点显式上报的 DSH runtime session（可选，历史节点不传）。 */
  runtimeSession?: RuntimeSessionReport;
}): Promise<Record<string, unknown>> {
  const run = await loadRun(pool, input.taskRunId);
  if (!run) throw fail(404, 'RUN_NOT_FOUND', 'task run not found');
  const tenantId: string = run.tenant_id;

  const persistedTarget = run.output_target ?? null;
  const effectiveTarget = persistedTarget ?? normalizeOutputTarget(input.outputTarget);
  if (persistedTarget && input.outputTarget !== undefined) {
    const incoming = normalizeOutputTarget(input.outputTarget);
    if (JSON.stringify(incoming) !== JSON.stringify(normalizeOutputTarget(persistedTarget))) {
      throw fail(409, 'OUTPUT_TARGET_IMMUTABLE', 'outputTarget was frozen when the TaskRun was dispatched and cannot be changed');
    }
  }

  const verdict: ResultDeliveryVerdict = evaluateResultDelivery({
    tenantId,
    taskRunId: input.taskRunId,
    outputTarget: persistedTarget ?? input.outputTarget,
    payload: input.payload,
    riskProfile: input.riskProfile,
    reviewPolicy: input.reviewPolicy,
  });

  // 幂等：重复提交（例如节点重试）不得改变已挂起/已投递的载荷。
  if (run.status === 'AWAITING_REVIEW') {
    const pending = await loadPendingReviewTask(pool, input.taskRunId);
    if (!pending) throw fail(409, 'RESULT_GATE_INCONSISTENT', 'run is awaiting review but has no pending review task');
    if (run.payload_hash !== verdict.payloadHash) {
      throw fail(409, 'RESULT_ALREADY_GATED', 'a different result payload is already awaiting review');
    }
    return {
      taskRunId: input.taskRunId, status: 'AWAITING_REVIEW', decision: 'REVIEW',
      delivered: false, idempotent: true, reviewTaskId: pending.id,
      payloadHash: run.payload_hash, outputStatus: run.output_status,
    };
  }
  if (run.status === 'COMPLETED') {
    const delivered = await pool.query('SELECT * FROM task_run_output_delivery WHERE effect_key=$1', [run.payload_hash]);
    if (delivered.rows[0]) {
      return {
        taskRunId: input.taskRunId, status: 'COMPLETED', decision: 'ALLOW', delivered: true,
        idempotent: true, deliveryId: delivered.rows[0].id, payloadHash: run.payload_hash,
        outputStatus: run.output_status,
      };
    }
    throw fail(409, 'RESULT_DELIVERY_NOT_FOUND', 'run is completed without a delivery record');
  }
  if (run.status !== 'RUNNING') {
    throw fail(409, 'RESULT_SUBMIT_INVALID_STATE', `result can only be submitted while RUNNING; current status ${run.status}`);
  }

  if (verdict.decision === 'ALLOW') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // C2-7：先锁 task_run（锁序 task_run → binding → lease），在同一事务内复核 lease + generation，
      // 过期/撤销/陈旧 generation 一律 409，绝不落 COMPLETED（契约 lease-generation.md §4.4 校验点 3）。
      const lockedRow = (await client.query('SELECT * FROM task_run WHERE id=$1 FOR UPDATE', [input.taskRunId])).rows[0];
      if (!lockedRow) throw fail(404, 'RUN_NOT_FOUND', 'task run not found');
      if (lockedRow.status !== 'RUNNING') throw fail(409, 'RUN_CONFLICT', 'concurrent update');
      await assertCompletionLeaseGate(client, lockedRow, input.log);
      assertTaskRunTransition('RUNNING', 'COMPLETED');
      const delivered = await deliverExactlyOnce(client, {
        tenantId, taskRunId: input.taskRunId, outputTarget: verdict.outputTarget,
        payloadHash: verdict.payloadHash, payload: input.payload, reviewTaskId: null,
      });
      // OBS-2（task-21）：runtime session 关联与结果落库同一 UPDATE/同一事务；结果上报即执行结束。
      const runtimeSession = runtimeSessionWriteSql(5, input.runtimeSession, { endedNow: true });
      const updated = await client.query(
        `UPDATE task_run SET status='COMPLETED', result=$2, payload_hash=$3, output_target=$4,
           output_status='DELIVERED', review_state='NOT_REQUIRED', termination=NULL, updated_at=now(),
           ${runtimeSession.sql}
         WHERE id=$1 AND status='RUNNING' RETURNING *`,
        [input.taskRunId, JSON.stringify(input.payload ?? null), verdict.payloadHash, JSON.stringify(verdict.outputTarget), ...runtimeSession.values],
      );
      if (!updated.rows[0]) throw fail(409, 'RUN_CONFLICT', 'concurrent update');
      // C2-9（task-29）：COMPLETED 落库后同一事务释放占用（binding → RELEASED，不删行、不动 lease）。
      // 幂等：重复上报/并发收口只有一次能命中 ACTIVE；清扫已 REVOKED 时只读跳过（不改写、不新增审计）。
      await releaseTaskRunLeaseBinding(client, input.taskRunId, TASK_TERMINAL_RELEASE_REASONS.COMPLETED!, { logger: input.log });
      await auditEvent(client, tenantId, input.taskRunId, 'OUTPUT_DELIVERED', {
        taskRunId: input.taskRunId, deliveryId: delivered.delivery.id, payloadHash: verdict.payloadHash,
        outputType: verdict.outputTarget.type, adapter: 'journal',
      });
      await client.query('COMMIT');
      return {
        taskRunId: input.taskRunId, status: 'COMPLETED', decision: 'ALLOW', delivered: true,
        deliveryId: delivered.delivery.id, payloadHash: verdict.payloadHash, outputStatus: 'DELIVERED',
        riskClass: verdict.riskClass, reviewRequiredReason: verdict.reason, policyVersion: verdict.policyVersion,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  // REVIEW：建立 ReviewGate + ReviewTask + ReviewHold，释放槽位与 Lease，TaskRun → AWAITING_REVIEW。
  const config = resultReviewConfig();
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + config.maxHoldMs);
  const slaDeadline = new Date(Math.min(now.getTime() + config.slaMinutes * 60_000, expiresAt.getTime()));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT * FROM task_run WHERE id=$1 FOR UPDATE', [input.taskRunId]);
    const row = current.rows[0];
    if (!row) throw fail(404, 'RUN_NOT_FOUND', 'task run not found');
    if (row.status === 'AWAITING_REVIEW') {
      await client.query('ROLLBACK');
      const pending = await loadPendingReviewTask(pool, input.taskRunId);
      return {
        taskRunId: input.taskRunId, status: 'AWAITING_REVIEW', decision: 'REVIEW', delivered: false,
        idempotent: true, reviewTaskId: pending?.id ?? null, payloadHash: row.payload_hash,
      };
    }
    if (row.status !== 'RUNNING') throw fail(409, 'RESULT_SUBMIT_INVALID_STATE', `result can only be submitted while RUNNING; current status ${row.status}`);

    // C2-7：进入复核（RUNNING → AWAITING_REVIEW）同样不得绕过 lease + generation 门禁，
    // 否则过期/撤销/陈旧 generation 的结果会在复核通过后被误判成功（契约 §4.4 校验点 3/§4.5）。
    await assertCompletionLeaseGate(client, row, input.log);

    const pendingCount = await countPendingReviews(client, tenantId);
    if (pendingCount >= config.maxPendingReviews) {
      throw fail(503, 'REVIEW_BACKLOG_FULL', `pending reviews (${pendingCount}) reached tenant limit ${config.maxPendingReviews}`);
    }

    assertTaskRunTransition('RUNNING', 'AWAITING_REVIEW');
    const slotsBefore = await countSlotOccupyingRuns(client, row.runtime_instance_id);
    const gateId = idOf('rgate');
    const reviewTaskId = idOf('rvt');
    const holdId = idOf('rhold');
    const suspended = {
      gatePoint: 'OUTPUT_DELIVERY',
      outputType: verdict.outputTarget.type,
      outputUri: verdict.outputTarget.uri ?? null,
      effectKey: verdict.payloadHash,
      riskClass: verdict.riskClass,
    };
    await client.query(
      `INSERT INTO review_gate
         (id, tenant_id, task_run_id, gate_point, status, payload_hash, risk_class,
          review_required_reason, policy_version, output_target, suspended)
       VALUES ($1,$2,$3,'OUTPUT_DELIVERY','AWAITING_DECISION',$4,$5,$6,$7,$8,$9)`,
      [gateId, tenantId, input.taskRunId, verdict.payloadHash, verdict.riskClass, verdict.reason,
        verdict.policyVersion, JSON.stringify(verdict.outputTarget), JSON.stringify(suspended)],
    );
    await client.query(
      `INSERT INTO review_task
         (id, tenant_id, task_run_id, gate_id, status, gate_point, payload_hash, capability_digest,
          review_required_reason, policy_version, reviewer_role, sla_deadline_at, expires_at)
       VALUES ($1,$2,$3,$4,'PENDING','OUTPUT_DELIVERY',$5,$6,$7,$8,$9,$10,$11)`,
      [reviewTaskId, tenantId, input.taskRunId, gateId, verdict.payloadHash, verdict.capabilityDigest,
        verdict.reason, verdict.policyVersion, 'automation-reviewer', slaDeadline.toISOString(), expiresAt.toISOString()],
    );
    // H-1=A：复核期间释放该运行绑定的 Lease（REVOKED，不 bump revocationEpoch）。
    const releasedLeaseIds = await releaseLeases(client, input.taskRunId);
    // OBS-2（task-21）：进入复核同样落 runtime session（执行已结束，ended_at 可写）；
    // 与 AWAITING_REVIEW 状态写入同一 UPDATE/同一事务。
    const runtimeSession = runtimeSessionWriteSql(7, input.runtimeSession, { endedNow: true });
    const updated = await client.query(
      `UPDATE task_run SET status='AWAITING_REVIEW', result=$2, payload_hash=$3, output_target=$4,
         output_status='GATED', review_state='PENDING', review_task_id=$5, review_hold_id=$6, updated_at=now(),
         ${runtimeSession.sql}
       WHERE id=$1 AND status='RUNNING' RETURNING *`,
      [input.taskRunId, JSON.stringify(input.payload ?? null), verdict.payloadHash,
        JSON.stringify(verdict.outputTarget), reviewTaskId, holdId, ...runtimeSession.values],
    );
    if (!updated.rows[0]) throw fail(409, 'RUN_CONFLICT', 'concurrent update');
    const slotsAfter = await countSlotOccupyingRuns(client, row.runtime_instance_id);
    await client.query(
      `INSERT INTO review_hold
         (id, tenant_id, task_run_id, review_task_id, runtime_instance_id, status, released_slot,
          released_lease, released_lease_ids, workload_snapshot, payload_hash, expires_at)
       VALUES ($1,$2,$3,$4,$5,'HELD',true,true,$6,$7,$8,$9)`,
      [holdId, tenantId, input.taskRunId, reviewTaskId, row.runtime_instance_id,
        JSON.stringify(releasedLeaseIds),
        JSON.stringify({
          runtimeInstanceId: row.runtime_instance_id,
          activeRunsBefore: slotsBefore,
          activeRunsAfter: slotsAfter,
          releasedSlot: true,
          releasedLeaseCount: releasedLeaseIds.length,
        }),
        verdict.payloadHash, expiresAt.toISOString()],
    );
    await auditEvent(client, tenantId, input.taskRunId, 'REVIEW_GATE_OPENED', {
      taskRunId: input.taskRunId, gateId, reviewTaskId, reviewHoldId: holdId, gatePoint: 'OUTPUT_DELIVERY',
      effectKey: verdict.payloadHash, payloadHash: verdict.payloadHash, riskClass: verdict.riskClass,
      reviewRequiredReason: verdict.reason, policyVersion: verdict.policyVersion,
      releasedSlot: true, releasedLeaseIds, activeRunsBefore: slotsBefore, activeRunsAfter: slotsAfter,
    });
    await client.query('COMMIT');
    return {
      taskRunId: input.taskRunId, status: 'AWAITING_REVIEW', decision: 'REVIEW', delivered: false,
      reviewTaskId, gateId, reviewHoldId: holdId, payloadHash: verdict.payloadHash,
      riskClass: verdict.riskClass, reviewRequiredReason: verdict.reason, policyVersion: verdict.policyVersion,
      releasedSlot: true, releasedLeaseIds, workload: { activeRunsBefore: slotsBefore, activeRunsAfter: slotsAfter },
      expiresAt: expiresAt.toISOString(), slaDeadlineAt: slaDeadline.toISOString(),
      outputStatus: 'GATED',
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function expireReview(
  client: PoolClient,
  task: any,
  run: any,
  actor: string,
  now: Date,
  log?: { warn?: (info: Record<string, unknown>, message: string) => void },
): Promise<Record<string, unknown>> {
  await client.query(
    `UPDATE review_task SET status='EXPIRED', decided_by=$2, decided_at=$3,
       decision_note='review gate exceeded reviewMaxHold; result not effective', updated_at=now()
     WHERE id=$1`,
    [task.id, actor, nowIso(now)],
  );
  await client.query("UPDATE review_gate SET status='EXPIRED', updated_at=now() WHERE id=$1", [task.gate_id]);
  await client.query(
    "UPDATE review_hold SET status='EXPIRED', release_reason='REVIEW_EXPIRED_NOT_EFFECTIVE', released_at=$2 WHERE task_run_id=$1 AND status='HELD'",
    [task.task_run_id, nowIso(now)],
  );
  assertTaskRunTransition(run.status, 'TERMINATED');
  const termination = terminationRecord({
    reason: 'REVIEW_EXPIRED_NOT_EFFECTIVE', requestedBy: 'system:review-hold', now,
    chain: ['AWAITING_REVIEW', 'TERMINATED'], finalStatus: 'TERMINATED',
  });
  await client.query(
    `UPDATE task_run SET status='TERMINATED', output_status='DENIED', review_state='EXPIRED',
       termination=$2, updated_at=now() WHERE id=$1`,
    [task.task_run_id, JSON.stringify(termination)],
  );
  // C2-10（task-30）：复核过期同样把运行收口为 TERMINATED，必须在其状态写入的同一事务内释放占用
  // （落库终态 TERMINATED → reason=TASK_TERMINATED，与终止链/REJECT 同口径）。
  // 复用 C2-4 幂等实现：清扫器已置 REVOKED 时只读跳过（REVOKED_BY_LEASE_EVENT），不改写、不重复审计。
  await releaseTaskRunLeaseBinding(client, task.task_run_id, TASK_TERMINAL_RELEASE_REASONS.TERMINATED!, { logger: log });
  await auditEvent(client, task.tenant_id, task.task_run_id, 'REVIEW_GATE_EXPIRED', {
    taskRunId: task.task_run_id, reviewTaskId: task.id, gateId: task.gate_id,
    payloadHash: task.payload_hash, reason: 'REVIEW_EXPIRED_NOT_EFFECTIVE', delivered: false,
  });
  return { taskRunId: task.task_run_id, reviewTaskId: task.id, status: 'TERMINATED', reason: 'REVIEW_EXPIRED_NOT_EFFECTIVE', delivered: false, termination };
}

/** 复核决策：APPROVE → 按 payloadHash 投递并完成；REJECT → 终止链（不投递）。 */
export async function decideReview(pool: Pool, input: {
  reviewTaskId: string;
  decision: 'APPROVE' | 'REJECT';
  actor: string;
  note?: string | null;
  expectedPayloadHash?: string | null;
  now?: Date;
  /** 仅用于门禁记录历史无绑定任务（C2-7）；生产传 req.log，测试可省略。 */
  log?: { warn?: (info: Record<string, unknown>, message: string) => void };
}): Promise<Record<string, unknown>> {
  const decision = String(input.decision ?? '').toUpperCase();
  if (decision !== 'APPROVE' && decision !== 'REJECT') throw fail(400, 'BAD_DECISION', 'decision must be APPROVE or REJECT');
  const now = input.now ?? new Date();
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM review_task WHERE id=$1 FOR UPDATE', [input.reviewTaskId]);
    const task = found.rows[0];
    if (!task) throw fail(404, 'REVIEW_TASK_NOT_FOUND', `review task ${input.reviewTaskId} not found`);
    if (task.status !== 'PENDING') {
      throw fail(409, 'REVIEW_TASK_NOT_PENDING', `review task status ${task.status} cannot be decided`);
    }
    const runResult = await client.query('SELECT * FROM task_run WHERE id=$1 FOR UPDATE', [task.task_run_id]);
    const run = runResult.rows[0];
    if (!run) throw fail(404, 'RUN_NOT_FOUND', 'task run not found');

    // A-3：超过 reviewMaxHoldMs 未决 → 闸门到期、结果不生效（不自动通过）。
    if (new Date(task.expires_at).getTime() <= now.getTime()) {
      const expired = await expireReview(client, task, run, input.actor, now, input.log);
      await client.query('COMMIT');
      committed = true;
      throw { status: 410, code: 'REVIEW_GATE_EXPIRED', message: 'review gate expired; result is not effective', details: expired };
    }

    const gateResult = await client.query('SELECT * FROM review_gate WHERE id=$1 FOR UPDATE', [task.gate_id]);
    const gate = gateResult.rows[0];
    if (!gate) throw fail(409, 'REVIEW_GATE_NOT_FOUND', 'review gate not found');
    if (gate.payload_hash !== task.payload_hash || run.payload_hash !== task.payload_hash) {
      await client.query("UPDATE review_gate SET status='VOID', updated_at=now() WHERE id=$1", [gate.id]);
      await client.query(
        "UPDATE review_task SET status='CANCELLED', decided_by=$2, decided_at=$3, decision_note='approval payload changed', updated_at=now() WHERE id=$1",
        [task.id, input.actor, nowIso(now)],
      );
      await client.query(
        "UPDATE review_hold SET status='VOID', release_reason='REVIEW_PAYLOAD_CHANGED', released_at=$2 WHERE task_run_id=$1 AND status='HELD'",
        [task.task_run_id, nowIso(now)],
      );
      throw fail(409, 'REVIEW_PAYLOAD_HASH_MISMATCH', 'approved payload hash no longer matches the gated result; gate voided');
    }
    if (input.expectedPayloadHash && input.expectedPayloadHash !== task.payload_hash) {
      throw fail(409, 'REVIEW_PAYLOAD_HASH_MISMATCH', 'expectedPayloadHash does not match the gated result');
    }

    if (decision === 'APPROVE') {
      // C2-7：复核通过会把运行收尾为 COMPLETED，必须与完成路径同样过 lease + generation 门禁：
      // 复核期间 lease 过期/被撤销/代际推进 → 409，结果不投递、运行保持 AWAITING_REVIEW（不误判成功）。
      await assertCompletionLeaseGate(client, run, input.log);
      await client.query(
        `UPDATE review_task SET status='APPROVED', decided_by=$2, decided_at=$3, decision_note=$4, updated_at=now()
         WHERE id=$1`,
        [task.id, input.actor, nowIso(now), input.note ?? null],
      );
      await client.query(
        "UPDATE review_gate SET status='RESUMED', resume_count=resume_count+1, updated_at=now() WHERE id=$1",
        [gate.id],
      );
      await client.query(
        "UPDATE review_hold SET status='RELEASED', release_reason='APPROVED', released_at=$2 WHERE task_run_id=$1 AND status='HELD'",
        [task.task_run_id, nowIso(now)],
      );
      // 合规边：AWAITING_REVIEW → RUNNING（P1 §2.4 复核通过转 RUNNING），随后按正常完成收尾。
      assertTaskRunTransition('AWAITING_REVIEW', 'RUNNING');
      const running = await client.query(
        `UPDATE task_run SET status='RUNNING', review_state='APPROVED', updated_at=now()
         WHERE id=$1 AND status='AWAITING_REVIEW' RETURNING *`,
        [task.task_run_id],
      );
      if (!running.rows[0]) throw fail(409, 'RUN_CONFLICT', 'task run is no longer awaiting review');
      const delivered = await deliverExactlyOnce(client, {
        tenantId: task.tenant_id,
        taskRunId: task.task_run_id,
        outputTarget: run.output_target ?? { type: 'INTERNAL' },
        payloadHash: task.payload_hash,
        payload: run.result,
        reviewTaskId: task.id,
      });
      assertTaskRunTransition('RUNNING', 'COMPLETED');
      const completed = await client.query(
        `UPDATE task_run SET status='COMPLETED', output_status='DELIVERED', termination=NULL, updated_at=now()
         WHERE id=$1 AND status='RUNNING' RETURNING *`,
        [task.task_run_id],
      );
      if (!completed.rows[0]) throw fail(409, 'RUN_CONFLICT', 'concurrent update');
      // C2-9（task-29）：复核通过同样把运行收口为 COMPLETED，必须同一事务释放占用（reason=TASK_COMPLETED）。
      await releaseTaskRunLeaseBinding(client, task.task_run_id, TASK_TERMINAL_RELEASE_REASONS.COMPLETED!, { logger: input.log });
      await auditEvent(client, task.tenant_id, task.task_run_id, 'REVIEW_APPROVED', {
        taskRunId: task.task_run_id, reviewTaskId: task.id, gateId: gate.id, decidedBy: input.actor,
        payloadHash: task.payload_hash, deliveryId: delivered.delivery.id, duplicateDelivery: delivered.duplicate,
      });
      await auditEvent(client, task.tenant_id, task.task_run_id, 'OUTPUT_DELIVERED', {
        taskRunId: task.task_run_id, deliveryId: delivered.delivery.id, payloadHash: task.payload_hash,
        outputType: (run.output_target?.type ?? 'INTERNAL'), adapter: 'journal', reviewTaskId: task.id,
      });
      await client.query('COMMIT');
      committed = true;
      return {
        reviewTaskId: task.id, taskRunId: task.task_run_id, decision: 'APPROVE', reviewStatus: 'APPROVED',
        taskRunStatus: 'COMPLETED', delivered: true, duplicateDelivery: delivered.duplicate,
        deliveryId: delivered.delivery.id, payloadHash: task.payload_hash, outputStatus: 'DELIVERED',
        payloadHashBound: true,
      };
    }

    // REJECT：只经「复核结论」直达边终止；被阻断动作/投递从未发生。
    await client.query(
      `UPDATE review_task SET status='REJECTED', decided_by=$2, decided_at=$3, decision_note=$4, updated_at=now()
       WHERE id=$1`,
      [task.id, input.actor, nowIso(now), input.note ?? null],
    );
    await client.query("UPDATE review_gate SET status='DENIED', updated_at=now() WHERE id=$1", [gate.id]);
    await client.query(
      "UPDATE review_hold SET status='RELEASED', release_reason='REVIEW_REJECTED', released_at=$2 WHERE task_run_id=$1 AND status='HELD'",
      [task.task_run_id, nowIso(now)],
    );
    assertTaskRunTransition('AWAITING_REVIEW', 'TERMINATED');
    const termination = terminationRecord({
      reason: 'REVIEW_REJECTED', requestedBy: `reviewer:${input.actor}`, now,
      chain: ['AWAITING_REVIEW', 'TERMINATED'], finalStatus: 'TERMINATED',
    });
    const terminated = await client.query(
      `UPDATE task_run SET status='TERMINATED', output_status='DENIED', review_state='REJECTED',
         termination=$2, updated_at=now() WHERE id=$1 AND status='AWAITING_REVIEW' RETURNING *`,
      [task.task_run_id, JSON.stringify(termination)],
    );
    if (!terminated.rows[0]) throw fail(409, 'RUN_CONFLICT', 'concurrent update');
    // C2-10（task-30）：REJECT 落 TERMINATED 后同一事务释放占用（落库终态 TERMINATED → TASK_TERMINATED）。
    // 此前 REJECT 只写终态不释放，占用会永久留在 ACTIVE，Session 释放被判 ACTIVE_BINDINGS_REMAIN。
    // 幂等：重复决策在 PENDING 校验处 409 拦截；租约事件已置 REVOKED 时只读跳过（不改写、不新增审计）。
    await releaseTaskRunLeaseBinding(client, task.task_run_id, TASK_TERMINAL_RELEASE_REASONS.TERMINATED!, { logger: input.log });
    await auditEvent(client, task.tenant_id, task.task_run_id, 'REVIEW_REJECTED', {
      taskRunId: task.task_run_id, reviewTaskId: task.id, gateId: gate.id, decidedBy: input.actor,
      payloadHash: task.payload_hash, reason: 'REVIEW_REJECTED', delivered: false,
    });
    await client.query('COMMIT');
    committed = true;
    return {
      reviewTaskId: task.id, taskRunId: task.task_run_id, decision: 'REJECT', reviewStatus: 'REJECTED',
      taskRunStatus: 'TERMINATED', reason: 'REVIEW_REJECTED', delivered: false,
      payloadHash: task.payload_hash, outputStatus: 'DENIED', termination,
    };
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 外部终止事件（订阅停止/撤权等）→ D3 终止链。
 * 只处理复核挂起中的运行；RUNNING 的 SP 安全点链由节点侧（TC-RUN-09）负责，不在此伪造 TERMINATED。
 */
export async function requestTermination(pool: Pool, input: {
  taskRunId: string;
  reason: string;
  actor: string;
  scope: 'human' | 'system';
  reasonRef?: string | null;
  now?: Date;
  /** D-14 / SEC S9：请求方可访问的租户集合（来自认证上下文）；提供时在事务内钉住目标 run 的租户，不匹配即拒绝。 */
  allowedTenantIds?: string[];
}): Promise<Record<string, unknown>> {
  const reason = String(input.reason ?? '').trim().toUpperCase();
  if (!reason) throw fail(400, 'TERMINATION_REASON_REQUIRED', 'reason is required');
  if (input.scope === 'human') {
    if (!isHumanTerminationReason(reason)) {
      throw fail(400, 'TERMINATION_REASON_NOT_ALLOWED', `human termination reason must be one of ${'MANUAL,SAFETY_POLICY'}; system reasons are written by the platform only`);
    }
  } else if (!isSystemTerminationReason(reason)) {
    throw fail(400, 'TERMINATION_REASON_NOT_ALLOWED', `unknown system termination reason ${reason}`);
  }

  const now = input.now ?? new Date();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT * FROM task_run WHERE id=$1 FOR UPDATE', [input.taskRunId]);
    const run = current.rows[0];
    if (!run) throw fail(404, 'RUN_NOT_FOUND', 'task run not found');
    if (input.allowedTenantIds) {
      // D-14 / SEC S9：默认拒绝。租户以 node 归属为准（与 fleet-auth.authorizeTask 同源），在加锁事务内复核，
      // 防止路由层校验与写入之间对象归属变化，也约束不经 HTTP 的内部调用方。
      const owner = await client.query(
        'SELECT n.tenant_id FROM task_run t JOIN runtime_instance ri ON ri.id=t.runtime_instance_id JOIN node n ON n.id=ri.node_id WHERE t.id=$1',
        [input.taskRunId],
      );
      const runTenant = owner.rows[0]?.tenant_id as string | undefined;
      if (!runTenant || !input.allowedTenantIds.includes(runTenant)) {
        throw fail(403, 'TENANT_ACCESS_DENIED', 'requester is not a member of the task run tenant');
      }
    }
    if (['TERMINATED', 'TERMINATED_UNCERTAIN'].includes(run.status)) {
      const existingReason = run.termination?.reason ?? null;
      if (existingReason === reason) {
        await client.query('COMMIT');
        return { taskRunId: input.taskRunId, status: run.status, reason, idempotent: true, delivered: false };
      }
      throw fail(409, 'TERMINATION_ALREADY_FINAL', `task run already ${run.status} with reason ${existingReason ?? 'unknown'}`);
    }
    if (run.status !== 'AWAITING_REVIEW') {
      throw fail(409, 'TERMINATION_NOT_APPLICABLE_IN_STATE', `termination from ${run.status} is not part of TC-RUN-03; running-task safe-point cancellation is handled by the node SP chain`);
    }

    const pending = await loadPendingReviewTask(client, input.taskRunId);
    if (pending) {
      // D3：外部停止不得伪造复核人驳回；复核任务置 CANCELLED，结果保留为证据。
      await client.query(
        `UPDATE review_task SET status='CANCELLED', decided_by=$2, decided_at=$3,
           decision_note='source stopped; result not effective (D3)', updated_at=now() WHERE id=$1`,
        [pending.id, input.actor, nowIso(now)],
      );
      await client.query("UPDATE review_gate SET status='VOID', updated_at=now() WHERE id=$1", [pending.gate_id]);
    }
    await client.query(
      "UPDATE review_hold SET status='VOID', release_reason=$2, released_at=$3 WHERE task_run_id=$1 AND status='HELD'",
      [input.taskRunId, reason, nowIso(now)],
    );

    // C-1：外部终止唯一出口必须经终止链，不得走 AWAITING_REVIEW → TERMINATED 直达边。
    assertTaskRunTransition('AWAITING_REVIEW', 'TERMINATION_REQUESTED');
    await client.query(
      "UPDATE task_run SET status='TERMINATION_REQUESTED', review_state='CANCELLED', output_status='DENIED', updated_at=now() WHERE id=$1",
      [input.taskRunId],
    );
    assertTaskRunTransition('TERMINATION_REQUESTED', 'TERMINATING');
    await client.query("UPDATE task_run SET status='TERMINATING', updated_at=now() WHERE id=$1", [input.taskRunId]);
    assertTaskRunTransition('TERMINATING', 'TERMINATED');
    const termination = terminationRecord({
      reason, requestedBy: input.scope === 'human' ? `user:${input.actor}` : `system:${input.actor}`, now,
      chain: ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED'], finalStatus: 'TERMINATED',
    });
    if (input.reasonRef) (termination as any).reasonRef = input.reasonRef;
    const terminated = await client.query(
      `UPDATE task_run SET status='TERMINATED', termination=$2, updated_at=now()
       WHERE id=$1 AND status='TERMINATING' RETURNING *`,
      [input.taskRunId, JSON.stringify(termination)],
    );
    if (!terminated.rows[0]) throw fail(409, 'RUN_CONFLICT', 'concurrent update');
    // C2-9（task-29）：终止链落 TERMINATED 后同一事务释放占用（reason=TASK_TERMINATED）。
    // 复核挂起中的运行此前仍持有 ACTIVE binding；不释放会让占用计数虚高、Session 无法按契约释放。
    // 幂等：重复终止走上方同因幂等返回，不再进入本分支；租约事件已置 REVOKED 时只读跳过。
    await releaseTaskRunLeaseBinding(client, input.taskRunId, TASK_TERMINAL_RELEASE_REASONS.TERMINATED!);
    await auditEvent(client, run.tenant_id, input.taskRunId, 'REVIEW_GATE_VOIDED', {
      taskRunId: input.taskRunId, cancelledReviewTaskId: pending?.id ?? null,
      reason, actor: input.actor, scope: input.scope, delivered: false,
    });
    await auditEvent(client, run.tenant_id, input.taskRunId, 'TERMINATED', {
      taskRunId: input.taskRunId, reason, chain: termination.chain, delivered: false,
    });
    await client.query('COMMIT');
    return {
      taskRunId: input.taskRunId, status: 'TERMINATED', reason, delivered: false,
      cancelledReviewTaskId: pending?.id ?? null,
      chain: ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED'],
      termination,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// ============================ HTTP 接入 ============================

function authOf(req: FastifyRequest): any {
  return (req as any).auth ?? null;
}

function hasAnyRole(auth: any, roles: string[]): boolean {
  const owned: string[] = Array.isArray(auth?.roles) ? auth.roles : [];
  return owned.some((role) => roles.includes(role));
}

function sendFailure(reply: FastifyReply, error: unknown) {
  if (isFailure(error)) {
    return reply.code(error.status).send({ error: { code: error.code, message: error.message, details: error.details } });
  }
  return reply.code(500).send({ error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } });
}

const wrap = (handler: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
  async (req: FastifyRequest, reply: FastifyReply) => {
    try { return await handler(req, reply); } catch (error) { return sendFailure(reply, error); }
  };

async function reviewSnapshot(pool: Db, taskRunId: string): Promise<Record<string, unknown>> {
  const run = await loadRun(pool, taskRunId);
  if (!run) throw fail(404, 'RUN_NOT_FOUND', 'task run not found');
  const gate = await pool.query('SELECT * FROM review_gate WHERE task_run_id=$1 ORDER BY created_at DESC LIMIT 1', [taskRunId]);
  const task = await pool.query('SELECT * FROM review_task WHERE task_run_id=$1 ORDER BY created_at DESC LIMIT 1', [taskRunId]);
  const hold = await pool.query('SELECT * FROM review_hold WHERE task_run_id=$1 ORDER BY held_at DESC LIMIT 1', [taskRunId]);
  const deliveries = await pool.query('SELECT * FROM task_run_output_delivery WHERE task_run_id=$1 ORDER BY delivered_at DESC', [taskRunId]);
  return {
    taskRunId,
    status: run.status,
    reviewState: run.review_state,
    outputStatus: run.output_status,
    payloadHash: run.payload_hash,
    outputTarget: run.output_target ?? null,
    termination: run.termination ?? null,
    gate: gate.rows[0] ? mapReviewGate(gate.rows[0]) : null,
    reviewTask: task.rows[0] ? mapReviewTask(task.rows[0]) : null,
    reviewHold: hold.rows[0] ? mapReviewHold(hold.rows[0]) : null,
    deliveries: deliveries.rows.map(mapOutputDelivery),
    deliveryCount: deliveries.rows.length,
  };
}

const CROSS_TENANT_DENY_CODES = new Set(['TENANT_ACCESS_DENIED', 'TENANT_MISMATCH']);

async function writeAuthzLog(
  pool: Pool,
  input: { userId: string; resource: string; action: string; dataScope: string | null; allowed: boolean },
): Promise<void> {
  await pool.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,$5)',
    [input.userId, input.resource, input.action, input.dataScope, input.allowed],
  );
}

/**
 * D-14 / SEC S9 第 5 条（Manager 已入账）：
 * - 人工通道保留 requireUser()（/terminate 不用 service 冒充用户）。
 * - 跨模块回调允许已认证 serviceId（与 /cancel 一致）；租户只取 serviceTenantId。
 * - 节点证书拒绝。
 */
function requireTerminationPrincipal(req: FastifyRequest, kind: 'human' | 'system'): { actor: string; auth: any } {
  const auth = authOf(req);
  if (process.env.AUTH_DISABLED === 'true') {
    return { actor: String(auth?.userId ?? 'dev'), auth };
  }
  if (kind === 'system' && auth?.serviceId) {
    return { actor: `service.${auth.serviceId}`, auth };
  }
  if (kind === 'system' && !auth?.userId) {
    throw fail(401, 'HUMAN_OR_SERVICE_IDENTITY_REQUIRED', 'termination-request requires an authenticated user or service principal');
  }
  requireUser(req);
  if (kind === 'system' && !hasAnyRole(auth, SYSTEM_TERMINATION_ROLES)) {
    throw fail(403, 'AUTHZ_DENIED', `system termination requires one of roles: ${SYSTEM_TERMINATION_ROLES.join(',')}`);
  }
  return { actor: String(auth.userId), auth };
}

/**
 * D-14 / SEC S9：先用 tenantScope 无参校验成员资格，再 authorizeTask / 查 run。
 * 跨租户对外 404 RUN_NOT_FOUND，authz_log 仍记 TENANT_ACCESS_DENIED / TENANT_MISMATCH。
 * 无成员资格对外和审计都是 403 TENANT_MEMBERSHIP_REQUIRED，不泄露 run 是否存在。
 */
async function authorizeTerminationTenant(
  pool: Pool,
  req: FastifyRequest,
  taskRunId: string,
  action: 'task.terminate' | 'task.termination_request',
  actor: string,
): Promise<string[] | undefined> {
  const resource = `task_run:${taskRunId}`;
  const logDeny = async (dataScope: string) => {
    await writeAuthzLog(pool, { userId: actor, resource, action, dataScope, allowed: false }).catch(() => {});
  };

  let allowedTenantIds: string[] | undefined;
  try {
    allowedTenantIds = process.env.AUTH_DISABLED === 'true' ? undefined : tenantScope(req);
  } catch (error) {
    const code = isFailure(error) ? error.code : 'AUTHZ_ERROR';
    await logDeny(code);
    throw error;
  }

  try {
    await authorizeTask(pool, req, taskRunId);
  } catch (error) {
    const code = isFailure(error) ? error.code : 'AUTHZ_ERROR';
    await logDeny(code);
    if (CROSS_TENANT_DENY_CODES.has(code)) {
      throw fail(404, 'RUN_NOT_FOUND', 'task run not found');
    }
    throw error;
  }
  return allowedTenantIds;
}

export function registerTaskRunReview(app: FastifyInstance, pool: Pool) {
  // 节点提交执行结果：PDP 判定 → ALLOW 直接幂等投递；REVIEW 挂起并释放槽位/Lease。
  app.post('/api/v1/task-runs/:id/result', wrap(async (req, reply) => {
    const auth = authOf(req);
    if (!auth?.nodeId && process.env.AUTH_DISABLED !== 'true') {
      throw fail(401, 'NODE_IDENTITY_REQUIRED', 'result submission requires a verified node certificate');
    }
    const taskRunId = (req.params as any).id as string;
    await authorizeTask(pool, req, taskRunId, { nodeOnly: true });
    const body = (req.body ?? {}) as any;
    if (body.payload === undefined) throw fail(400, 'RESULT_PAYLOAD_REQUIRED', 'payload is required');
    // P1-E3-02：/result 与 /complete 相同，不得把 turn/end error 写成成功或送入复核。
    // 节点实际把事件放在 payload.events；同时兼容误传到 result.events 的请求体。
    const turnError = turnErrorOf(body?.payload?.events ?? body?.result?.events);
    if (turnError) {
      throw fail(422, 'TURN_ENDED_WITH_ERROR', `turn/end.reason.kind=error cannot be completed (${turnError.code}); report failure via POST /api/v1/task-runs/:id/fail`);
    }
    // OBS-2（task-21）：/result 接受**可选** runtime session 上报（不改变投递闸门与状态机）。
    // 只使用请求体显式字段；**不得**从 payload.events[*].sessionId 推断（那是 taskId，契约 §2.1 #4）。
    const runtimeSession = normalizeRuntimeSessionReport(body, req.log);
    let submitted: Record<string, unknown>;
    try {
      submitted = await submitResult(pool, {
        taskRunId,
        payload: body.payload,
        outputTarget: body.outputTarget,
        riskProfile: body.riskProfile ?? null,
        reviewPolicy: body.reviewPolicy ?? null,
        runtimeSession,
        log: req.log,
      });
    } catch (error) {
      // TC-P1-CLOSE-RUN-01（OQ-52 Q4）：离线 sweep 收口后迟到的结果仍回 409、终态不变，只追加证据与审计。
      if (isFailure(error) && error.code === 'RESULT_SUBMIT_INVALID_STATE') {
        await recordLateReportIfSwept(pool, {
          taskRunId, action: 'result', attemptedStatus: 'COMPLETED', actor: lateReportActorOf(req), errorCode: error.code,
        }).catch((evidenceError) => req.log?.warn?.({ err: evidenceError, taskRunId }, 'late report evidence write failed'));
      }
      throw error;
    }
    return reply.code(submitted.status === 'AWAITING_REVIEW' ? 202 : 200).send(submitted);
  }));

  // 复核视图：状态/闸门/复核任务/ReviewHold/投递台账（只读）。
  app.get('/api/v1/task-runs/:id/review', wrap(async (req) => {
    const taskRunId = (req.params as any).id as string;
    await authorizeTask(pool, req, taskRunId);
    return reviewSnapshot(pool, taskRunId);
  }));

  // 复核队列。
  app.get('/api/v1/review-tasks', wrap(async (req) => {
    requireUser(req);
    const auth = authOf(req);
    const query = (req.query ?? {}) as any;
    const tenants = tenantScope(req, query.tenantId);
    const args: unknown[] = [tenants];
    let sql = 'SELECT * FROM review_task WHERE tenant_id = ANY($1::text[])';
    if (query.status) { args.push(String(query.status).toUpperCase()); sql += ` AND status=$${args.length}`; }
    if (query.taskRunId) { args.push(query.taskRunId); sql += ` AND task_run_id=$${args.length}`; }
    args.push(Math.min(Math.max(Number(query.limit) || 100, 1), 200));
    sql += ` ORDER BY created_at DESC LIMIT $${args.length}`;
    const { rows } = await pool.query(sql, args);
    return {
      items: rows.map(mapReviewTask),
      nextCursor: null,
      pendingCount: Number((await pool.query('SELECT count(*)::int AS n FROM review_task WHERE tenant_id = ANY($1::text[]) AND status=$2', [tenants, 'PENDING'])).rows[0]?.n ?? 0),
      reviewer: auth?.userId ?? null,
      reviewerRoles: auth?.roles ?? [],
    };
  }));

  app.get('/api/v1/review-tasks/:id', wrap(async (req) => {
    requireUser(req);
    const { rows } = await pool.query('SELECT * FROM review_task WHERE id=$1', [(req.params as any).id]);
    if (!rows[0]) throw fail(404, 'REVIEW_TASK_NOT_FOUND', 'review task not found');
    tenantScope(req, rows[0].tenant_id);
    return mapReviewTask(rows[0]);
  }));

  // 复核决策（通过 → 按 payloadHash 投递；驳回 → 终止链）。决策 nonce 由 payloadHash 校验承担。
  app.post('/api/v1/review-tasks/:id/decide', wrap(async (req, reply) => {
    requireUser(req);
    const auth = authOf(req);
    if (!hasAnyRole(auth, REVIEWER_ROLES)) {
      throw fail(403, 'AUTHZ_DENIED', `review decision requires one of roles: ${REVIEWER_ROLES.join(',')}`);
    }
    const found = await pool.query('SELECT tenant_id FROM review_task WHERE id=$1', [(req.params as any).id]);
    if (!found.rows[0]) throw fail(404, 'REVIEW_TASK_NOT_FOUND', 'review task not found');
    tenantScope(req, found.rows[0].tenant_id);
    const body = (req.body ?? {}) as any;
    const decided = await decideReview(pool, {
      reviewTaskId: (req.params as any).id,
      decision: String(body.decision ?? '').toUpperCase() as 'APPROVE' | 'REJECT',
      actor: auth.userId!,
      note: body.reason ?? body.note ?? null,
      expectedPayloadHash: body.expectedPayloadHash ?? body.payloadHash ?? null,
      log: req.log,
    });
    return reply.code(200).send(decided);
  }));

  // ReviewHold 列表（复核占用的可见性 / 超限告警依据）。
  app.get('/api/v1/review-holds', wrap(async (req) => {
    requireUser(req);
    const query = (req.query ?? {}) as any;
    const tenants = tenantScope(req, query.tenantId);
    const args: unknown[] = [tenants];
    let sql = 'SELECT * FROM review_hold WHERE tenant_id = ANY($1::text[])';
    if (query.status) { args.push(String(query.status).toUpperCase()); sql += ` AND status=$${args.length}`; }
    args.push(Math.min(Math.max(Number(query.limit) || 100, 1), 200));
    sql += ` ORDER BY held_at DESC LIMIT $${args.length}`;
    const { rows } = await pool.query(sql, args);
    return { items: rows.map(mapReviewHold), nextCursor: null };
  }));

  // 人工终止：原因只允许 MANUAL / SAFETY_POLICY（D2）。
  // HTTP 人工通道保留 requireUser()，不用 service 角色冒充用户，亦拒绝节点证书。
  // D-14 / SEC S9：先校验成员资格再查 run；跨租户对外 404 RUN_NOT_FOUND，authz_log 记真实原因；成功补 allowed=true。
  app.post('/api/v1/task-runs/:id/terminate', wrap(async (req) => {
    const { actor } = requireTerminationPrincipal(req, 'human');
    const taskRunId = (req.params as any).id as string;
    const allowedTenantIds = await authorizeTerminationTenant(pool, req, taskRunId, 'task.terminate', actor);
    const body = (req.body ?? {}) as any;
    const result = await requestTermination(pool, {
      taskRunId,
      reason: String(body.reason ?? ''),
      actor,
      scope: 'human',
      reasonRef: body.reasonRef ?? null,
      allowedTenantIds,
    });
    await writeAuthzLog(pool, {
      userId: actor,
      resource: `task_run:${taskRunId}`,
      action: 'task.terminate',
      dataScope: null,
      allowed: true,
    });
    return result;
  }));

  // 系统终止事件入口（订阅 STOPPED/EXPIRED、撤权、资源安全失败等，D3）。
  // 身份契约（D-14 / SEC S9 第 5 条，Manager 已入账）：
  // - HTTP 人工通道：requireUser() + SYSTEM_TERMINATION_ROLES，不用 system 角色冒充用户。
  // - HTTP 跨模块回调：允许已认证 serviceId（与 /cancel 一致），租户只取 serviceTenantId，不取 body；节点证书拒绝。
  // - 进程内调用继续走 requestTermination(..., allowedTenantIds)。
  app.post('/api/v1/task-runs/:id/termination-request', wrap(async (req) => {
    const { actor } = requireTerminationPrincipal(req, 'system');
    const taskRunId = (req.params as any).id as string;
    const allowedTenantIds = await authorizeTerminationTenant(pool, req, taskRunId, 'task.termination_request', actor);
    const body = (req.body ?? {}) as any;
    const result = await requestTermination(pool, {
      taskRunId,
      reason: String(body.reason ?? ''),
      actor,
      scope: 'system',
      reasonRef: body.reasonRef ?? null,
      allowedTenantIds,
    });
    await writeAuthzLog(pool, {
      userId: actor,
      resource: `task_run:${taskRunId}`,
      action: 'task.termination_request',
      dataScope: null,
      allowed: true,
    });
    return result;
  }));
}
