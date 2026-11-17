/**
 * TC-P1-CLOSE-RUN-01：OQ-52 Q4 —— 节点离线时，由控制面系统 sweep 收口为 TERMINATED_UNCERTAIN。
 * TC-P1-CLOSE-RUN-02（2026-11-14）：候选判定按 li 2026-11-14 09:29 裁定改为 node.last_seen 超过 300 秒，不再要求任务级 Lease。
 *
 * 口径来源：decision-log-2026-11-13.md:412-421（b7d5de4，Q4 一期写入 TERMINATED_UNCERTAIN，方案 3）；
 * 草案 .tasks/review/EAAGP-003/arc-draft-oq-offline-lease-expiry-2026-11-13.md 选项 3；Manager 裁定第 3–7 项。
 *
 * - 来源状态：RUNNING / DISPATCHING / CANCEL_REQUESTED；原因码 LEASE_EXPIRED。
 * - 两段收口：
 *   第一段：<来源> → TERMINATION_REQUESTED → TERMINATING（同一事务），写 termination 记录、证据截止时间
 *          （OQ-51=30s），释放该运行的 Lease（releaseLeases）；
 *   第二段：证据截止过后，由下一次 sweep 落 TERMINATED_UNCERTAIN（终态，执行结果未知）。
 * - CANCEL_REQUESTED → TERMINATION_REQUESTED 只允许本 sweep 走（task-run-state.ts SYSTEM_SWEEP_ONLY_TRANSITIONS），
 *   人工入口 requestTermination 与节点回调都不能走。
 * - 所有 UPDATE 都带 `WHERE status=…` 条件，并在 FOR UPDATE 行锁内复核，并发 / 乱序不倒退。
 * - 不在进程内 setInterval；由部署方按间隔调用 POST /api/v1/task-runs/offline-lease-expiry/sweep
 *   （调用角色与 AUTO ttl-sweep 一致：admin / automation-operator，仅 SSO 用户）。
 * - 一期不新增 OFFLINE_HALTED；TERMINATED_PARTIAL 仍只是 termination.partial 标记。
 *
 * 【触发条件：li 裁定 2026-11-14 09:29，decision-log-2026-11-13.md L503–542 第 2 条】
 * - 以 node.last_seen 超过 300 秒判定节点离线并收口（阈值 OFFLINE_NODE_THRESHOLD_SECONDS，可配置）；
 * - 不新增任务级 Lease，候选判定不要求 Lease；
 * - 有绑定 Lease 的运行，收口时一并吊销（releaseLeases）。
 * 候选判定仍由 OfflineCandidateSelector 提供，可通过参数注入替换；默认实现见 defaultOfflineNodeCandidateSelector。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { singleTenant } from './fleet-auth.js';
import { enqueueOutbox } from './outbox.js';
import { assertSystemSweepTransition, assertTaskRunTransition } from './task-run-state.js';
import { releaseLeases, terminationRecord, TERMINATION_EVIDENCE_DEADLINE_MS } from './task-run-review.js';
import { OFFLINE_LEASE_SWEEP_REASON, OFFLINE_LEASE_SWEEP_SOURCE } from './task-run-late-report.js';

export { OFFLINE_LEASE_SWEEP_REASON, OFFLINE_LEASE_SWEEP_SOURCE } from './task-run-late-report.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const OFFLINE_SWEEP_FROM_STATUSES = ['RUNNING', 'DISPATCHING', 'CANCEL_REQUESTED'] as const;
/** 与 AUTO ttl-sweep（automation/dispatch.ts requireAutomation 默认角色）一致。 */
export const OFFLINE_SWEEP_ROLES = ['admin', 'automation-operator'];
/**
 * D-08（li 2026-11-17）：离线 sweep 记 canonical Action `run.task.control`（注册表已登记），
 * 不再写未注册的事件标签 `task.offline_lease_sweep`；系统归因写 `data_scope.systemReason`，
 * 便于与人工控制区分。调用者口径不变：admin / automation-operator（requireSweepOperator）。
 */
export const OFFLINE_SWEEP_AUDIT_ACTION = 'run.task.control';
/** 系统 sweep 的归因（写进 authz_log.data_scope.systemReason）。 */
export const OFFLINE_SWEEP_SYSTEM_REASON = 'OFFLINE_LEASE_EXPIRY_SWEEP';
export const OFFLINE_SWEEP_PATH = '/api/v1/task-runs/offline-lease-expiry/sweep';
/** 单次 sweep 每段最多处理的运行数，避免长事务；剩余的由下一次 sweep 继续。 */
export const OFFLINE_SWEEP_BATCH_LIMIT = 200;

type Failure = { status: number; code: string; message: string };
const fail = (status: number, code: string, message: string): Failure => ({ status, code, message });

export interface OfflineSweepCandidate {
  taskRunId: string;
  /** 选中依据（写入 termination.candidateBasis，供审计 / 复盘）。 */
  basis?: Record<string, unknown>;
}

export interface CandidateSelectorContext {
  tenantId: string;
  now: Date;
  /** 提供时只在这些运行里判定（用于行锁内复核）。 */
  taskRunIds?: string[];
}

/** 候选判定：可替换。返回仍应被收口的运行。 */
export type OfflineCandidateSelector = (db: Db, ctx: CandidateSelectorContext) => Promise<OfflineSweepCandidate[]>;

/** li 2026-11-14 09:29 裁定的离线阈值：node.last_seen 超过 300 秒判定离线。 */
export const OFFLINE_NODE_THRESHOLD_SECONDS = 300;
/** 部署可用环境变量覆盖阈值（正数秒）；未设或非法时取 OFFLINE_NODE_THRESHOLD_SECONDS。 */
export const OFFLINE_NODE_THRESHOLD_ENV = 'RUN_OFFLINE_NODE_THRESHOLD_SECONDS';

/** 生效阈值：参数注入 > 环境变量 > 默认 300 秒。 */
export function offlineNodeThresholdSeconds(override?: number): number {
  const positive = (value: unknown): number | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  };
  return positive(override) ?? positive(process.env[OFFLINE_NODE_THRESHOLD_ENV]) ?? OFFLINE_NODE_THRESHOLD_SECONDS;
}

/**
 * 候选判定（li 裁定 2026-11-14 09:29，decision-log-2026-11-13.md L503–542 第 2 条）：
 * - 状态是 RUNNING / DISPATCHING / CANCEL_REQUESTED 之一；
 * - 所在节点 node.last_seen 早于「now − 阈值」（严格早于，默认阈值 300 秒）即判定离线；
 * - 不要求任务级 Lease，也不看 runtime_instance.last_heartbeat；
 * - node.last_seen 为 NULL（从未心跳）：裁定原文未写，暂按保守处理，不收口（待 Manager / li 确认）；
 * - 只在调用方租户内（node.tenant_id）。
 */
export function createNodeOfflineCandidateSelector(options: { thresholdSeconds?: number } = {}): OfflineCandidateSelector {
  return async (db, ctx) => {
    const thresholdSeconds = offlineNodeThresholdSeconds(options.thresholdSeconds);
    const cutoff = new Date(ctx.now.getTime() - thresholdSeconds * 1000);
    const { rows } = await db.query(
      `SELECT t.id AS task_run_id, t.status, n.id AS node_id, n.last_seen AS node_last_seen
         FROM task_run t
         JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
         JOIN node n ON n.id=ri.node_id
        WHERE n.tenant_id=$1
          AND t.status = ANY($2::text[])
          AND n.last_seen IS NOT NULL
          AND n.last_seen < $3
          AND ($4::text[] IS NULL OR t.id = ANY($4::text[]))
        ORDER BY t.id
        LIMIT ${OFFLINE_SWEEP_BATCH_LIMIT}`,
      [ctx.tenantId, OFFLINE_SWEEP_FROM_STATUSES, cutoff, ctx.taskRunIds ?? null],
    );
    return rows.map((row) => ({
      taskRunId: row.task_run_id,
      basis: {
        selector: 'node-last-seen',
        decision: 'li 2026-11-14 09:29（decision-log-2026-11-13.md L503–542 第 2 条）',
        thresholdSeconds,
        cutoff: cutoff.toISOString(),
        nodeId: row.node_id,
        nodeLastSeen: new Date(row.node_last_seen).toISOString(),
        fromStatus: row.status,
      },
    }));
  };
}

/** 默认候选判定：阈值在每次调用时按「环境变量 > 默认 300 秒」取值。 */
export const defaultOfflineNodeCandidateSelector: OfflineCandidateSelector = createNodeOfflineCandidateSelector();
/** 兼容 RUN-01（52463e1）导出名；口径已按 li 2026-11-14 09:29 裁定改为节点离线判定，不再要求 Lease。 */
export const defaultOfflineLeaseCandidateSelector: OfflineCandidateSelector = defaultOfflineNodeCandidateSelector;

export interface OfflineSweepOptions {
  tenantId: string;
  actor: string;
  now?: Date;
  /** 候选判定注入点（测试或后续口径替换）；默认按节点离线判定（createNodeOfflineCandidateSelector）。 */
  selectCandidates?: OfflineCandidateSelector;
  /** 离线阈值（秒）注入；只在未注入 selectCandidates 时生效。默认取环境变量或 300 秒。 */
  offlineThresholdSeconds?: number;
  /** 证据截止，默认 OQ-51 的 30s。 */
  evidenceDeadlineMs?: number;
}

export interface OfflineSweepResult {
  tenantId: string;
  checked: number;
  terminating: string[];
  uncertain: string[];
  skipped: Array<{ taskRunId: string; reason: string }>;
}

async function writeSweepAudit(db: Db, actor: string, taskRunId: string, scope: Record<string, unknown>): Promise<void> {
  await db.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,true)',
    [actor, `task_run:${taskRunId}`, OFFLINE_SWEEP_AUDIT_ACTION, JSON.stringify({ systemReason: OFFLINE_SWEEP_SYSTEM_REASON, ...scope })],
  );
}

async function lockRun(db: Db, taskRunId: string): Promise<any | null> {
  const { rows } = await db.query(
    `SELECT t.*, ri.node_id, n.tenant_id
       FROM task_run t
       JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
       JOIN node n ON n.id=ri.node_id
      WHERE t.id=$1
      FOR UPDATE OF t`,
    [taskRunId],
  );
  return rows[0] ?? null;
}

/** 第一段：<来源> → TERMINATION_REQUESTED → TERMINATING。返回 null 表示已推进，否则返回跳过原因。 */
async function beginOfflineTermination(
  pool: Pool,
  candidate: OfflineSweepCandidate,
  ctx: { tenantId: string; actor: string; now: Date; deadlineMs: number; selector: OfflineCandidateSelector },
): Promise<string | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const run = await lockRun(client, candidate.taskRunId);
    const skip = async (reason: string) => { await client.query('ROLLBACK'); return reason; };
    if (!run) return await skip('RUN_NOT_FOUND');
    if (run.tenant_id !== ctx.tenantId) return await skip('TENANT_MISMATCH');
    if (!(OFFLINE_SWEEP_FROM_STATUSES as readonly string[]).includes(run.status)) return await skip(`STATUS_${run.status}`);
    // 行锁内复核：节点心跳已恢复（node.last_seen 已更新）则放弃，不误杀。
    const still = await ctx.selector(client, { tenantId: ctx.tenantId, now: ctx.now, taskRunIds: [run.id] });
    const current = still.find((item) => item.taskRunId === run.id);
    if (!current) return await skip('CANDIDATE_NO_LONGER_VALID');

    const from = String(run.status);
    assertSystemSweepTransition(from, 'TERMINATION_REQUESTED');
    assertTaskRunTransition('TERMINATION_REQUESTED', 'TERMINATING');
    const releasedLeaseIds = await releaseLeases(client as any, run.id);
    const requestedAt = ctx.now.toISOString();
    const evidenceDeadlineAt = new Date(ctx.now.getTime() + ctx.deadlineMs).toISOString();
    const termination = {
      source: OFFLINE_LEASE_SWEEP_SOURCE,
      reason: OFFLINE_LEASE_SWEEP_REASON,
      requestedAt,
      requestedBy: `system:${ctx.actor}`,
      fromStatus: from,
      chain: [from, 'TERMINATION_REQUESTED', 'TERMINATING'],
      status: 'TERMINATING',
      evidenceDeadlineAt,
      evidenceDeadlineMs: ctx.deadlineMs,
      releasedLeaseIds,
      candidateBasis: current.basis ?? candidate.basis ?? null,
      partial: { isPartial: false, completedSteps: null, totalSteps: null, uncompletedSteps: [] },
    };
    const requested = await client.query(
      `UPDATE task_run SET status='TERMINATION_REQUESTED', termination=$3, updated_at=now()
        WHERE id=$1 AND status=$2 RETURNING id`,
      [run.id, from, JSON.stringify(termination)],
    );
    if (!requested.rows[0]) return await skip('CONCURRENT_UPDATE');
    const terminating = await client.query(
      `UPDATE task_run SET status='TERMINATING', updated_at=now()
        WHERE id=$1 AND status='TERMINATION_REQUESTED' RETURNING id`,
      [run.id],
    );
    if (!terminating.rows[0]) return await skip('CONCURRENT_UPDATE');
    await enqueueOutbox(client, 'task_run', run.id, `taskrun.${run.tenant_id}.TERMINATION_REQUESTED`, {
      taskRunId: run.id, reason: OFFLINE_LEASE_SWEEP_REASON, source: OFFLINE_LEASE_SWEEP_SOURCE,
      fromStatus: from, chain: termination.chain, evidenceDeadlineAt, releasedLeaseIds,
    });
    await writeSweepAudit(client, ctx.actor, run.id, {
      phase: 'TERMINATING', reason: OFFLINE_LEASE_SWEEP_REASON, fromStatus: from, evidenceDeadlineAt, releasedLeaseIds,
    });
    await client.query('COMMIT');
    return null;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** 第二段：证据截止过后 TERMINATING → TERMINATED_UNCERTAIN。返回 null 表示已落终态，否则返回跳过原因。 */
async function finalizeOfflineTermination(pool: Pool, taskRunId: string, ctx: { tenantId: string; actor: string; now: Date }): Promise<string | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const run = await lockRun(client, taskRunId);
    const skip = async (reason: string) => { await client.query('ROLLBACK'); return reason; };
    if (!run) return await skip('RUN_NOT_FOUND');
    if (run.tenant_id !== ctx.tenantId) return await skip('TENANT_MISMATCH');
    const prev = run.termination ?? {};
    if (run.status !== 'TERMINATING' || prev.source !== OFFLINE_LEASE_SWEEP_SOURCE) return await skip(`STATUS_${run.status}`);
    const deadline = Date.parse(String(prev.evidenceDeadlineAt ?? ''));
    if (!Number.isFinite(deadline) || ctx.now.getTime() < deadline) return await skip('EVIDENCE_DEADLINE_NOT_REACHED');

    assertTaskRunTransition('TERMINATING', 'TERMINATED_UNCERTAIN');
    const chain = [...(Array.isArray(prev.chain) ? prev.chain : ['TERMINATION_REQUESTED', 'TERMINATING']), 'TERMINATED_UNCERTAIN'];
    const base = terminationRecord({
      reason: OFFLINE_LEASE_SWEEP_REASON,
      requestedBy: String(prev.requestedBy ?? `system:${ctx.actor}`),
      now: ctx.now,
      chain,
      finalStatus: 'TERMINATED_UNCERTAIN',
    });
    const termination = {
      ...base,
      // 节点离线：控制面无法确认是否到达安全点、执行结果未知。
      source: OFFLINE_LEASE_SWEEP_SOURCE,
      fromStatus: prev.fromStatus ?? null,
      requestedAt: prev.requestedAt ?? base.requestedAt,
      evidenceDeadlineAt: prev.evidenceDeadlineAt,
      evidenceDeadlineMs: prev.evidenceDeadlineMs ?? null,
      evidenceStatus: 'DEADLINE_EXCEEDED',
      outcomeKnown: false,
      effectiveSafePoint: null,
      safePointReachedAt: null,
      releasedLeaseIds: prev.releasedLeaseIds ?? [],
      candidateBasis: prev.candidateBasis ?? null,
      finalizedBy: `system:${ctx.actor}`,
    };
    const updated = await client.query(
      `UPDATE task_run SET status='TERMINATED_UNCERTAIN', termination=$2, updated_at=now()
        WHERE id=$1 AND status='TERMINATING' RETURNING id`,
      [run.id, JSON.stringify(termination)],
    );
    if (!updated.rows[0]) return await skip('CONCURRENT_UPDATE');
    await enqueueOutbox(client, 'task_run', run.id, `taskrun.${run.tenant_id}.TERMINATION_EVIDENCE_DEADLINE_EXCEEDED`, {
      taskRunId: run.id, reason: OFFLINE_LEASE_SWEEP_REASON, evidenceDeadlineAt: prev.evidenceDeadlineAt,
    });
    await enqueueOutbox(client, 'task_run', run.id, `taskrun.${run.tenant_id}.TERMINATED_UNCERTAIN`, {
      taskRunId: run.id, reason: OFFLINE_LEASE_SWEEP_REASON, chain, delivered: false,
    });
    await writeSweepAudit(client, ctx.actor, run.id, {
      phase: 'TERMINATED_UNCERTAIN', reason: OFFLINE_LEASE_SWEEP_REASON, chain, evidenceDeadlineAt: prev.evidenceDeadlineAt,
    });
    await client.query('COMMIT');
    return null;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 系统 sweep（独立函数，不经 requestTermination 人工入口）。
 * 先跑第二段再跑第一段：同一次 sweep 刚推进到 TERMINATING 的运行不会在本次落终态。
 */
export async function sweepOfflineLeaseExpiry(pool: Pool, options: OfflineSweepOptions): Promise<OfflineSweepResult> {
  const tenantId = options.tenantId;
  if (!tenantId) throw fail(400, 'TENANT_REQUIRED', 'tenantId is required');
  const now = options.now ?? new Date();
  const selector = options.selectCandidates
    ?? (options.offlineThresholdSeconds !== undefined
      ? createNodeOfflineCandidateSelector({ thresholdSeconds: options.offlineThresholdSeconds })
      : defaultOfflineNodeCandidateSelector);
  const deadlineMs = Number(options.evidenceDeadlineMs ?? TERMINATION_EVIDENCE_DEADLINE_MS);
  if (!Number.isFinite(deadlineMs) || deadlineMs < 0) throw fail(400, 'INVALID_EVIDENCE_DEADLINE', 'evidenceDeadlineMs must be a non-negative number');
  const result: OfflineSweepResult = { tenantId, checked: 0, terminating: [], uncertain: [], skipped: [] };

  const due = await pool.query(
    `SELECT t.id
       FROM task_run t
       JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
       JOIN node n ON n.id=ri.node_id
      WHERE n.tenant_id=$1 AND t.status='TERMINATING' AND t.termination->>'source'=$2
        AND (t.termination->>'evidenceDeadlineAt')::timestamptz <= $3
      ORDER BY t.id
      LIMIT ${OFFLINE_SWEEP_BATCH_LIMIT}`,
    [tenantId, OFFLINE_LEASE_SWEEP_SOURCE, now],
  );
  for (const row of due.rows) {
    const skipped = await finalizeOfflineTermination(pool, row.id, { tenantId, actor: options.actor, now });
    if (skipped) result.skipped.push({ taskRunId: row.id, reason: skipped });
    else result.uncertain.push(row.id);
  }

  const candidates = await selector(pool, { tenantId, now });
  const seen = new Set<string>();
  for (const candidate of candidates.slice(0, OFFLINE_SWEEP_BATCH_LIMIT)) {
    if (!candidate?.taskRunId || seen.has(candidate.taskRunId)) continue;
    seen.add(candidate.taskRunId);
    result.checked += 1;
    const skipped = await beginOfflineTermination(pool, candidate, { tenantId, actor: options.actor, now, deadlineMs, selector });
    if (skipped) result.skipped.push({ taskRunId: candidate.taskRunId, reason: skipped });
    else result.terminating.push(candidate.taskRunId);
  }
  return result;
}

// ============================ HTTP 接入 ============================

async function logSweepDeny(pool: Pool, req: FastifyRequest, code: string): Promise<void> {
  const auth = (req as any).auth ?? {};
  const actor = String(auth.userId ?? (auth.nodeId ? `node:${auth.nodeId}` : auth.serviceId ? `service.${auth.serviceId}` : 'anonymous'));
  await pool.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,false)',
    [actor, 'task_run:*', OFFLINE_SWEEP_AUDIT_ACTION, JSON.stringify({ systemReason: OFFLINE_SWEEP_SYSTEM_REASON, decision: 'DENY', reason: code })],
  ).catch(() => {});
}

/** 与 AUTO requireAutomation 一致：必须认证；节点证书与服务身份一律拒绝；角色 admin / automation-operator。 */
function requireSweepOperator(req: FastifyRequest): any {
  const auth = (req as any).auth;
  if (!auth) throw fail(401, 'UNAUTHORIZED', '未认证');
  if (auth.nodeId) throw fail(403, 'RUN_SWEEP_HUMAN_ONLY', '节点身份不得调用离线收口 sweep');
  if (auth.serviceId) throw fail(403, 'RUN_SWEEP_HUMAN_ONLY', '服务身份不得调用离线收口 sweep');
  if (!auth.userId) throw fail(401, 'UNAUTHORIZED', '未认证');
  const roles: string[] = Array.isArray(auth.roles) ? auth.roles : [];
  if (!roles.some((role) => OFFLINE_SWEEP_ROLES.includes(role))) {
    throw fail(403, 'RUN_SWEEP_FORBIDDEN', `离线收口 sweep 需要以下角色之一：${OFFLINE_SWEEP_ROLES.join(',')}`);
  }
  return auth;
}

export function registerTaskRunOfflineSweep(app: FastifyInstance, pool: Pool) {
  // 部署方按固定间隔调用（见 governance/README.md「离线 Lease 到期收口 sweep」）；进程内不起定时器。
  // 端点不接受 now / 候选 / 阈值注入，防止调用方快进证据截止或指定收口对象；
  // 候选判定固定为 li 2026-11-14 09:29 裁定的节点离线判定（阈值可由环境变量 RUN_OFFLINE_NODE_THRESHOLD_SECONDS 配置）。
  app.post(OFFLINE_SWEEP_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const auth = requireSweepOperator(req);
      const tenantId = singleTenant(req, (req.query as any)?.tenantId);
      return await sweepOfflineLeaseExpiry(pool, { tenantId, actor: String(auth.userId) });
    } catch (error: any) {
      const status = Number(error?.status) || 500;
      const code = String(error?.code ?? 'INTERNAL');
      if (status === 401 || status === 403) await logSweepDeny(pool, req, code);
      return reply.code(status).send({ error: { code, message: String(error?.message ?? 'offline sweep failed') } });
    }
  });
}
