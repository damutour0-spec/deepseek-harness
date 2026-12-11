/**
 * EAAGP-C2-LEASE / C2-5（task-16）：SessionLease 过期清扫 + 不得误判成功。
 * EAAGP-C2-LEASE / C2-8（task-28）：续租宽限到期主动收口接入本 sweep。
 *
 * 契约依据：docs/contracts/lease-generation.md、docs/contracts/lease-renewal-api.md
 *   - §2.2 状态机：ACTIVE → EXPIRED（到期清扫，task-16）；
 *   - §4.2 generation 语义：到期清扫 **+1（同一行）**，旧 generation 的完成上报必须被拒；
 *   - §3.3 binding 规则：Lease 过期后 binding 不得静默保持 ACTIVE；
 *   - §4.5 代际事件与运行中任务：已绑定且未终态的任务按终止链处理（reason=LEASE_EXPIRED），
 *     不得继续执行成功；清扫器不得把过期期间的结果判为成功；
 *   - lease-renewal-api §5：续租可重试失败写 `renewal_grace_until`；宽限结束仍失败必须
 *     `EXPIRED` + `lease_generation+1` 并终止绑定任务，错误码 `LEASE_RENEW_FAILED`
 *     （与到期清扫的 `LEASE_EXPIRED` 可区分）。C2-3 只在续租请求上惰性执行，本卡把同一处置
 *     接入周期 sweep：节点在宽限内死亡/停止续租也会被主动收口，不再是语义空窗；
 *   - §6.6 回滚：清扫器注册可关闭（移除 index.ts 注册即回到旧行为）。
 *
 * 每个租户的扫描与动作：
 *   1. C2-8 宽限到期：`status='ACTIVE' AND renewal_grace_until IS NOT NULL AND renewal_grace_until <= now`
 *      → 委托 `enforceLeaseRenewalGrace`（EXPIRED + generation+1 + 终止链，reason=LEASE_RENEW_FAILED）。
 *      必须先于 `expires_at` 清扫执行：宽限到期的 lease 往往也已过 expires_at，先收口保证同一 lease
 *      只处置一次、generation 只 +1 一次；
 *   2. `market_lease.status='ACTIVE' AND expires_at <= now` → `EXPIRED`、`lease_generation+1`、写审计；
 *   3. 绑定该 lease 且未终态的任务：
 *      - RUNNING / CANCEL_REQUESTED / AWAITING_REVIEW → 终止链
 *        `<来源> → TERMINATION_REQUESTED → TERMINATING → TERMINATED`，`termination.reason=LEASE_EXPIRED`、
 *        `termination.error.code=LEASE_EXPIRED`；binding → `REVOKED`/`release_reason=LEASE_EXPIRED`；
 *        AWAITING_REVIEW 额外 void 复核链（避免复核通过后把过期结果落成 COMPLETED）；
 *      - **DISPATCHING（本卡裁定：方案 b）**：C2-2 门禁失败后任务停留在 DISPATCHING，且 `task-run-state.ts`
 *        没有 `DISPATCHING → FAILED` 边。本清扫器**不**扩展状态机、**不**伪造 FAILED：
 *        保持 DISPATCHING，写 `termination.phase='DISPATCH_EXPIRED'` 标记（`retryable/cancellable`、
 *        `error.code=LEASE_EXPIRED`）与超时审计事件，binding 保持 ACTIVE（门禁继续以 `LEASE_EXPIRED` 拒绝
 *        start）；超过 `LEASE_DISPATCH_TIMEOUT_SECONDS` 后由后续 sweep 经**已存在的合法边**
 *        `DISPATCHING → TERMINATION_REQUESTED` 取消（终止链），不会永久卡死。
 *        “重试”语义 = 以新 lease 新建 TaskRun（同一 run 重绑定不在本期范围）；
 *        “取消”语义 = 上述终止链（`termination.cancellable=true`）。
 *   4. 已为 EXPIRED 但仍有未终态绑定的任务（清扫中断、或过期后新建任务）→ 同上兜底（可重入）；
 *   5. 孤立 Session 回收：无未终态任务、无有效 ACTIVE lease（未过期）、且至少有一份已终态 lease 的
 *      可回收状态会话 → `TERMINATED` + `revocation_epoch+1` + 审计。终态任务（尤其历史 COMPLETED）
 *      **永不改写**。
 *
 * 锁序（硬约束，防死锁）：每个事务固定 **task_run → task_run_lease_binding → market_lease**，
 * 与 fleet-v1.ts `assertRunningLeaseGate` 完全一致；绝不允许“先 lease 排他、后改 task_run”的反向顺序。
 * 一个事务只处理一个 task_run，lease 行只在事务末尾锁定，持锁时长与一次状态迁移同量级。
 * 宽限到期处置同样委托给 lease-renewal.ts 的 `enforceLeaseRenewalGrace`（其内部事务同序；
 * 无绑定任务时只锁 lease），本 sweep 不新增任何反向锁序。
 *
 * 定时 / 幂等 / 可重入：与 task-run-offline-sweep.ts 同口径——进程内不起 setInterval，由部署方按间隔
 * 调用 `POST /api/v1/task-runs/lease-expiry/sweep`（调用角色 admin / automation-operator，仅 SSO 用户）。
 * 所有 UPDATE 均带 `status`/`expires_at`/`renewal_grace_until` 条件；重复执行不重复 +1、不重复审计、
 * 不重复迁移状态。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import {
  enforceLeaseRenewalGrace,
  type LeaseRenewalGraceExpired,
} from './delivery/lease-renewal.js';
import { singleTenant } from './fleet-auth.js';
import { enqueueOutbox } from './outbox.js';
import { assertSystemSweepTransition, assertTaskRunTransition } from './task-run-state.js';
import { terminationRecord } from './task-run-review.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const LEASE_SWEEP_PATH = '/api/v1/task-runs/lease-expiry/sweep';
/** 与 AUTO ttl-sweep / 离线 sweep 一致：只允许人工运维角色调用（节点/服务身份一律拒绝）。 */
export const LEASE_SWEEP_ROLES = ['admin', 'automation-operator'];
/** 复用已注册 Action（不新增 SEC 注册表批次）；系统归因写 data_scope.systemReason。 */
export const LEASE_SWEEP_AUDIT_ACTION = 'run.task.control';
export const LEASE_SWEEP_SESSION_AUDIT_ACTION = 'mkt.session.terminate';
export const LEASE_SWEEP_SYSTEM_REASON = 'LEASE_EXPIRY_SWEEP';
/** 写入 task_run.termination.source，供审计/复盘与后续清扫阶段识别（区别于 OFFLINE_LEASE_SWEEP）。 */
export const LEASE_SWEEP_SOURCE = 'LEASE_SWEEP';
export const LEASE_SWEEP_TERMINATION_REASON = 'LEASE_EXPIRED';
/** 单次 sweep 每类最多处理的条数，避免长事务；剩余的由下一次 sweep 继续。 */
export const LEASE_SWEEP_BATCH_LIMIT = 200;

/**
 * 方案 b：DISPATCHING 任务在 lease 过期后先保持原状并写超时审计，超过该时长后由后续 sweep
 * 经终止链取消。默认 60s；部署可用环境变量覆盖（非负秒）。
 */
export const LEASE_DISPATCH_TIMEOUT_SECONDS = 60;
export const LEASE_DISPATCH_TIMEOUT_ENV = 'LEASE_DISPATCH_TIMEOUT_SECONDS';

/** 已终态（不再受 lease 过期影响）；清扫器永不改写这些记录（历史 COMPLETED 只读）。 */
export const TERMINAL_TASK_STATUSES = [
  'COMPLETED', 'FAILED', 'CANCELLED', 'ARCHIVED', 'TERMINATED', 'TERMINATED_UNCERTAIN',
] as const;

/** 可被 lease 过期收口的未终态任务（方案 b 的 DISPATCHING 单独处理）。 */
export const LEASE_EXPIRY_ABORTABLE_STATUSES = ['RUNNING', 'CANCEL_REQUESTED', 'AWAITING_REVIEW'] as const;

/** 可被回收为 TERMINATED 的孤立会话状态；终止流程中的状态不碰（由各自流程收口）。 */
export const RECLAIMABLE_SESSION_STATUSES = [
  'SESSION_CREATING', 'MANIFEST_READY', 'LOADING', 'READY', 'DEGRADED_READY', 'LOAD_FAILED',
  'ACTIVE', 'OFFLINE_HALTED',
] as const;

const fail = (status: number, code: string, message: string) => ({ status, code, message });
const iso = (value: unknown): string => new Date(value as any).toISOString();

/** 生效的 DISPATCHING 取消超时：显式参数（>=0 毫秒） > 环境变量（秒） > 默认 60s。 */
export function leaseDispatchTimeoutMs(override?: number): number {
  const nonNegative = (value: unknown): number | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  };
  const envSeconds = nonNegative(process.env[LEASE_DISPATCH_TIMEOUT_ENV]);
  return nonNegative(override)
    ?? (envSeconds === undefined ? undefined : envSeconds * 1000)
    ?? LEASE_DISPATCH_TIMEOUT_SECONDS * 1000;
}

export interface LeaseExpiredEvent {
  leaseId: string;
  tenantId: string;
  sessionId: string;
  generationBefore: number;
  generationAfter: number;
}

export interface LeaseSweepSkips {
  target: string;
  reason: string;
}

export interface LeaseSweepResult {
  tenantId: string;
  now: string;
  /** 本轮 `expires_at` 到期候选 lease 数（不含宽限候选）。 */
  checkedLeases: number;
  /** C2-8：本轮 `renewal_grace_until` 到期候选 lease 数（不含 expires_at 候选）。 */
  checkedGraceLeases: number;
  /** `expires_at` 到期清扫收口的 lease（leaseExpired / LEASE_EXPIRED），与宽限事件分开计数。 */
  expiredLeases: LeaseExpiredEvent[];
  /** 续租宽限到期收口的 lease（graceExpired / LEASE_RENEW_FAILED），与 expiredLeases 分开计数。 */
  graceExpiredLeases: LeaseRenewalGraceExpired[];
  /** 由 `expires_at` 清扫终止的任务。 */
  terminatedTasks: string[];
  /** C2-8：由宽限到期终止的任务（与 terminatedTasks 分开计数）。 */
  graceTerminatedTasks: string[];
  dispatchTimeouts: string[];
  cancelledDispatches: string[];
  dispatchRecovered: string[];
  reclaimedSessions: string[];
  skipped: LeaseSweepSkips[];
}

/** 写一条系统 sweep 审计（authz_log）；不记录签名原文/secret。 */
async function writeAudit(
  db: Db,
  actor: string,
  resource: string,
  action: string,
  scope: Record<string, unknown>,
): Promise<void> {
  await db.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,true)',
    [actor, resource, action, JSON.stringify({ systemReason: LEASE_SWEEP_SYSTEM_REASON, ...scope })],
  );
}

type TaskAction =
  | 'TERMINATED'
  | 'DISPATCH_TIMEOUT_MARKED'
  | 'DISPATCH_CANCELLED'
  | 'DISPATCH_RECOVERED'
  | 'SKIPPED';

interface TaskOutcome {
  taskRunId: string;
  action: TaskAction;
  reason?: string;
  leaseExpired?: LeaseExpiredEvent;
}

/**
 * 处理「一个 task_run + 它的 ACTIVE binding + 该 lease」。
 *
 * 锁序严格为 task_run → binding → market_lease（与 RUNNING 门禁一致）：
 * 1) 只锁一个 task_run 行；2) 再锁该 run 的 ACTIVE binding；3) 最后锁 lease 并在同一事务内
 * 判断/落地过期。绝不在未锁 task_run 的前提下先锁 lease，因此与门禁并发不会形成环。
 *
 * @param cancelDispatched true = 第二阶段（超时后取消 DISPATCHING）；false = 首轮（保持 DISPATCHING 并标记）
 */
async function processLeaseTask(
  pool: Pool,
  input: {
    tenantId: string;
    actor: string;
    now: Date;
    leaseId: string;
    taskRunId: string;
    dispatchTimeoutMs: number;
    cancelDispatched: boolean;
  },
): Promise<TaskOutcome> {
  const client = await pool.connect();
  let leaseExpired: LeaseExpiredEvent | undefined;
  try {
    await client.query('BEGIN');

    // 1) task_run 先锁（与 assertRunningLeaseGate 的 applyTaskRunTransition 同序）。
    const run = (await client.query('SELECT * FROM task_run WHERE id=$1 FOR UPDATE', [input.taskRunId])).rows[0];
    if (!run) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'RUN_NOT_FOUND' };
    }
    // 2) 占用关系。
    const binding = (await client.query(
      "SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE' FOR UPDATE",
      [input.taskRunId],
    )).rows[0];
    if (binding && binding.lease_id !== input.leaseId) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'BINDING_LEASE_CHANGED' };
    }
    if (binding && binding.tenant_id !== input.tenantId) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'TENANT_MISMATCH' };
    }
    // 3) lease 最后锁。
    const lease = (await client.query('SELECT * FROM market_lease WHERE lease_id=$1 FOR UPDATE', [input.leaseId])).rows[0];
    if (!lease) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'LEASE_NOT_FOUND' };
    }
    if (lease.tenant_id !== input.tenantId) {
      await client.query('ROLLBACK');
      return { taskRunId: input.taskRunId, action: 'SKIPPED', reason: 'TENANT_MISMATCH' };
    }

    // 过期落地：条件更新保证并发/重跑只 +1 一次；行锁保证与门禁的“校验后过期”竞态不出现。
    const expiredNow = new Date(lease.expires_at).getTime() <= input.now.getTime();
    if (lease.status === 'ACTIVE' && expiredNow) {
      const generationBefore = Number(lease.lease_generation);
      const updated = (await client.query(
        `UPDATE market_lease SET status='EXPIRED', lease_generation=lease_generation+1, updated_at=now()
          WHERE lease_id=$1 AND status='ACTIVE' AND expires_at <= $2
          RETURNING lease_generation`,
        [input.leaseId, input.now],
      )).rows[0];
      if (updated) {
        leaseExpired = {
          leaseId: input.leaseId,
          tenantId: lease.tenant_id,
          sessionId: lease.session_id,
          generationBefore,
          generationAfter: Number(updated.lease_generation),
        };
        await writeAudit(client, input.actor, `market_lease:${input.leaseId}`, LEASE_SWEEP_AUDIT_ACTION, {
          event: 'LEASE_EXPIRED',
          reason: LEASE_SWEEP_TERMINATION_REASON,
          ...leaseExpired,
          expiresAt: iso(lease.expires_at),
        });
      }
    }

    /** 提交已落地的 lease 过期（leaseExpired 已写），否则回滚。 */
    const finish = async (outcome: TaskOutcome): Promise<TaskOutcome> => {
      if (leaseExpired) await client.query('COMMIT');
      else await client.query('ROLLBACK');
      return { ...outcome, leaseExpired };
    };

    const status = String(run.status);
    const marker = run.termination && typeof run.termination === 'object' ? run.termination : null;
    const leaseAlive = lease.status === 'ACTIVE' && new Date(lease.expires_at).getTime() > input.now.getTime();
    const generationBefore = leaseExpired?.generationBefore ?? Number(lease.lease_generation);
    const generationAfter = leaseExpired?.generationAfter ?? Number(lease.lease_generation);

    // 终态任务：永不改写（含历史 COMPLETED）；只把本事务里的 lease 过期提交。
    if ((TERMINAL_TASK_STATUSES as readonly string[]).includes(status)) {
      return finish({ taskRunId: run.id, action: 'SKIPPED', reason: `STATUS_${status}` });
    }

    // lease 在本次事务中被续租/恢复（task-14 落地后的前瞻路径）：清掉遗留的 DISPATCH_EXPIRED 标记。
    if (leaseAlive && status === 'DISPATCHING') {
      if (marker?.source === LEASE_SWEEP_SOURCE && marker?.phase === 'DISPATCH_EXPIRED') {
        await client.query('UPDATE task_run SET termination=NULL, updated_at=now() WHERE id=$1 AND status=$2', [run.id, status]);
        await writeAudit(client, input.actor, `task_run:${run.id}`, LEASE_SWEEP_AUDIT_ACTION, {
          event: 'LEASE_DISPATCH_RECOVERED',
          taskRunId: run.id,
          leaseId: input.leaseId,
          reason: 'lease is ACTIVE again; the dispatch-timeout marker is cleared',
        });
        await client.query('COMMIT');
        return { taskRunId: run.id, action: 'DISPATCH_RECOVERED', leaseExpired };
      }
      return finish({ taskRunId: run.id, action: 'SKIPPED', reason: 'LEASE_NOT_EXPIRED' });
    }

    if (!leaseAlive && status === 'DISPATCHING') {
      // 方案 b：超时后取消（终止链）；未到超时则保持 DISPATCHING 并写标记 + 超时审计。
      const dispatchExpiredAt = Number.isFinite(Date.parse(String(marker?.dispatchExpiredAt ?? '')))
        ? Date.parse(String(marker?.dispatchExpiredAt))
        : null;
      const timeoutReached = dispatchExpiredAt !== null
        && input.now.getTime() >= dispatchExpiredAt + input.dispatchTimeoutMs;
      if (!input.cancelDispatched || !timeoutReached) {
        const marked = await markDispatchTimeout(client, run, {
          actor: input.actor,
          now: input.now,
          leaseId: input.leaseId,
          lease,
          generationBefore,
          generationAfter,
          dispatchTimeoutMs: input.dispatchTimeoutMs,
        });
        if (marked) {
          await client.query('COMMIT');
          return { taskRunId: run.id, action: 'DISPATCH_TIMEOUT_MARKED', leaseExpired };
        }
        return finish({ taskRunId: run.id, action: 'SKIPPED', reason: 'DISPATCH_ALREADY_MARKED' });
      }
      const cancelled = await terminateLeaseExpiredTask(client, run, {
        actor: input.actor,
        now: input.now,
        leaseId: input.leaseId,
        lease,
        generationBefore,
        generationAfter,
      });
      if (!cancelled) return finish({ taskRunId: run.id, action: 'SKIPPED', reason: 'CONCURRENT_UPDATE' });
      await client.query('COMMIT');
      return { taskRunId: run.id, action: 'DISPATCH_CANCELLED', leaseExpired };
    }

    if (!leaseAlive && (LEASE_EXPIRY_ABORTABLE_STATUSES as readonly string[]).includes(status)) {
      const terminated = await terminateLeaseExpiredTask(client, run, {
        actor: input.actor,
        now: input.now,
        leaseId: input.leaseId,
        lease,
        generationBefore,
        generationAfter,
      });
      if (!terminated) return finish({ taskRunId: run.id, action: 'SKIPPED', reason: 'CONCURRENT_UPDATE' });
      await client.query('COMMIT');
      return { taskRunId: run.id, action: 'TERMINATED', leaseExpired };
    }

    // PENDING / RESUMING / TERMINATION_REQUESTED / TERMINATING 等：不越权改状态，交由各自流程。
    return finish({ taskRunId: run.id, action: 'SKIPPED', reason: `STATUS_${status}` });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 方案 b 的首轮动作：保持 DISPATCHING，写 termination 标记 + 超时审计 + Outbox。
 * 幂等：已有 DISPATCH_EXPIRED 标记时不再写第二条审计。
 */
async function markDispatchTimeout(
  client: PoolClient,
  run: any,
  ctx: {
    actor: string;
    now: Date;
    leaseId: string;
    lease: any;
    generationBefore: number;
    generationAfter: number;
    dispatchTimeoutMs: number;
  },
): Promise<boolean> {
  const dispatchExpiredAt = ctx.now.toISOString();
  const cancellableAt = new Date(ctx.now.getTime() + ctx.dispatchTimeoutMs).toISOString();
  const marker = {
    source: LEASE_SWEEP_SOURCE,
    phase: 'DISPATCH_EXPIRED',
    reason: LEASE_SWEEP_TERMINATION_REASON,
    error: {
      code: LEASE_SWEEP_TERMINATION_REASON,
      message: 'session lease expired while the TaskRun was DISPATCHING; the lease gate keeps it out of RUNNING',
    },
    retryable: true,
    retryHint: 'create a new TaskRun bound to a fresh SessionLease (re-binding the same run is not supported)',
    cancellable: true,
    cancelPolicy: 'system sweep cancels the run through the termination chain after the dispatch timeout',
    dispatchExpiredAt,
    cancellableAt,
    dispatchTimeoutMs: ctx.dispatchTimeoutMs,
    leaseId: ctx.leaseId,
    fromStatus: String(run.status),
    leaseGenerationBefore: ctx.generationBefore,
    leaseGenerationAfter: ctx.generationAfter,
    leaseExpiresAt: iso(ctx.lease.expires_at),
    markedBy: `system:${ctx.actor}`,
  };
  const updated = await client.query(
    `UPDATE task_run SET termination=COALESCE(termination,'{}'::jsonb) || $2::jsonb, updated_at=now()
      WHERE id=$1 AND status='DISPATCHING' AND COALESCE(termination->>'phase','') <> 'DISPATCH_EXPIRED'
      RETURNING id`,
    [run.id, JSON.stringify(marker)],
  );
  if (!updated.rows[0]) return false;
  await writeAudit(client, ctx.actor, `task_run:${run.id}`, LEASE_SWEEP_AUDIT_ACTION, {
    event: 'LEASE_EXPIRED_DISPATCH_TIMEOUT',
    taskRunId: run.id,
    leaseId: ctx.leaseId,
    sessionId: ctx.lease.session_id,
    dispatchExpiredAt,
    cancellableAt,
    retryable: true,
    cancellable: true,
    error: marker.error,
  });
  await enqueueOutbox(client, 'task_run', run.id, `taskrun.${ctx.lease.tenant_id}.LEASE_EXPIRED_DISPATCH_TIMEOUT`, {
    taskRunId: run.id,
    reason: LEASE_SWEEP_TERMINATION_REASON,
    source: LEASE_SWEEP_SOURCE,
    leaseId: ctx.leaseId,
    dispatchExpiredAt,
    cancellableAt,
    retryable: true,
    cancellable: true,
  });
  return true;
}

/**
 * 终止链收口：`<来源> → TERMINATION_REQUESTED → TERMINATING → TERMINATED`（契约 §4.5）。
 * AWAITING_REVIEW 先 void 复核链，保证复核通过也不能把过期结果落成 COMPLETED。
 * 只用 task-run-state 已存在的合法边（CANCEL_REQUESTED 走 system-sweep 专用边），不扩展状态机。
 */
async function terminateLeaseExpiredTask(
  client: PoolClient,
  run: any,
  ctx: {
    actor: string;
    now: Date;
    leaseId: string;
    lease: any;
    generationBefore: number;
    generationAfter: number;
  },
): Promise<boolean> {
  const from = String(run.status);
  assertSystemSweepTransition(from, 'TERMINATION_REQUESTED');
  if (from === 'AWAITING_REVIEW') {
    await client.query(
      `UPDATE review_task SET status='CANCELLED', decided_by=$2, decided_at=$3,
         decision_note='lease expired; result is not effective', updated_at=now()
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
      [run.id, LEASE_SWEEP_TERMINATION_REASON, ctx.now.toISOString()],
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
  const chain = [from, 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED'];
  const base = terminationRecord({
    reason: LEASE_SWEEP_TERMINATION_REASON,
    requestedBy: `system:${ctx.actor}`,
    now: ctx.now,
    chain,
    finalStatus: 'TERMINATED',
  });
  const termination = {
    ...base,
    source: LEASE_SWEEP_SOURCE,
    fromStatus: from,
    error: {
      code: LEASE_SWEEP_TERMINATION_REASON,
      message: 'session lease expired; the TaskRun was aborted and can never be reported as COMPLETED',
    },
    outcomeKnown: false,
    leaseId: ctx.leaseId,
    leaseGenerationBefore: ctx.generationBefore,
    leaseGenerationAfter: ctx.generationAfter,
    leaseExpiresAt: iso(ctx.lease.expires_at),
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
    [run.id, ctx.now.toISOString(), LEASE_SWEEP_TERMINATION_REASON],
  );
  await writeAudit(client, ctx.actor, `task_run:${run.id}`, LEASE_SWEEP_AUDIT_ACTION, {
    event: 'LEASE_EXPIRED_TASK_TERMINATED',
    taskRunId: run.id,
    leaseId: ctx.leaseId,
    sessionId: ctx.lease.session_id,
    fromStatus: from,
    chain,
    reason: LEASE_SWEEP_TERMINATION_REASON,
    leaseGenerationBefore: ctx.generationBefore,
    leaseGenerationAfter: ctx.generationAfter,
    error: termination.error,
  });
  await enqueueOutbox(client, 'task_run', run.id, `taskrun.${ctx.lease.tenant_id}.TERMINATED`, {
    taskRunId: run.id,
    reason: LEASE_SWEEP_TERMINATION_REASON,
    source: LEASE_SWEEP_SOURCE,
    fromStatus: from,
    chain,
  });
  return true;
}

/** 无绑定任务时只落 lease 过期（仍按条件更新，重复执行不重复 +1）。 */
async function expireLeaseOnly(
  pool: Pool,
  input: { tenantId: string; actor: string; now: Date; leaseId: string },
): Promise<LeaseExpiredEvent | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lease = (await client.query('SELECT * FROM market_lease WHERE lease_id=$1 FOR UPDATE', [input.leaseId])).rows[0];
    if (!lease || lease.tenant_id !== input.tenantId || lease.status !== 'ACTIVE'
      || new Date(lease.expires_at).getTime() > input.now.getTime()) {
      await client.query('ROLLBACK');
      return null;
    }
    const generationBefore = Number(lease.lease_generation);
    const updated = (await client.query(
      `UPDATE market_lease SET status='EXPIRED', lease_generation=lease_generation+1, updated_at=now()
        WHERE lease_id=$1 AND status='ACTIVE' AND expires_at <= $2
        RETURNING lease_generation`,
      [input.leaseId, input.now],
    )).rows[0];
    if (!updated) {
      await client.query('ROLLBACK');
      return null;
    }
    const event: LeaseExpiredEvent = {
      leaseId: input.leaseId,
      tenantId: lease.tenant_id,
      sessionId: lease.session_id,
      generationBefore,
      generationAfter: Number(updated.lease_generation),
    };
    await writeAudit(client, input.actor, `market_lease:${input.leaseId}`, LEASE_SWEEP_AUDIT_ACTION, {
      event: 'LEASE_EXPIRED',
      reason: LEASE_SWEEP_TERMINATION_REASON,
      ...event,
      expiresAt: iso(lease.expires_at),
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

/** 回收一份孤立 Session（在行锁内复核全部谓词，避免与任务创建/终止流程抢跑）。 */
async function reclaimOrphanSession(
  pool: Pool,
  input: { tenantId: string; actor: string; now: Date; sessionId: string },
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const session = (await client.query('SELECT * FROM market_session WHERE session_id=$1 FOR UPDATE', [input.sessionId])).rows[0];
    if (!session || session.tenant_id !== input.tenantId) {
      await client.query('ROLLBACK');
      return false;
    }
    if (!(RECLAIMABLE_SESSION_STATUSES as readonly string[]).includes(String(session.status))) {
      await client.query('ROLLBACK');
      return false;
    }
    const validLease = await client.query(
      "SELECT 1 FROM market_lease WHERE session_id=$1 AND status='ACTIVE' AND expires_at > $2",
      [input.sessionId, input.now],
    );
    if (validLease.rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }
    const settledLease = await client.query(
      "SELECT 1 FROM market_lease WHERE session_id=$1 AND status IN ('EXPIRED','REVOKED','OFFLINE_HALTED')",
      [input.sessionId],
    );
    if (!settledLease.rows[0]) {
      // 从未签发过 lease 的会话（如 SESSION_CREATING）不当作孤立回收，避免误杀在建会话。
      await client.query('ROLLBACK');
      return false;
    }
    const pendingTask = await client.query(
      `SELECT 1 FROM task_run t
         LEFT JOIN task_run_lease_binding b ON b.task_run_id=t.id AND b.status='ACTIVE'
        WHERE (t.session_id=$1 OR b.session_id=$1)
          AND upper(t.status) NOT IN ('COMPLETED','FAILED','CANCELLED','ARCHIVED','TERMINATED','TERMINATED_UNCERTAIN')
        LIMIT 1`,
      [input.sessionId],
    );
    if (pendingTask.rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }
    const released = await client.query(
      `UPDATE market_session
          SET status='TERMINATED', revocation_epoch=revocation_epoch+1, updated_at=now()
        WHERE session_id=$1 AND status=$2
        RETURNING status, revocation_epoch`,
      [input.sessionId, session.status],
    );
    if (!released.rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }
    await writeAudit(client, input.actor, `market_session:${input.sessionId}`, LEASE_SWEEP_SESSION_AUDIT_ACTION, {
      event: 'SESSION_RECLAIMED',
      sessionId: input.sessionId,
      tenantId: input.tenantId,
      fromStatus: session.status,
      reason: 'no non-terminal TaskRun and no valid ACTIVE SessionLease',
      revocationEpoch: Number(released.rows[0].revocation_epoch),
    });
    await enqueueOutbox(client, 'market_session', input.sessionId, 'market.session.reclaimed.v1', {
      sessionId: input.sessionId,
      tenantId: input.tenantId,
      fromStatus: session.status,
      reason: LEASE_SWEEP_TERMINATION_REASON,
      reclaimedBy: `system:${input.actor}`,
    });
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * C2-8（task-28）：续租宽限到期的主动收口。
 *
 * C2-3 的 `enforceLeaseRenewalGrace` 只在续租请求上惰性执行：节点在宽限内死亡/停止续租时，
 * 宽限到期不会被主动执行，只能等 `expires_at` 之后以 `LEASE_EXPIRED` 收口（最终一致，但语义
 * 空窗）。本阶段扫描 `ACTIVE AND renewal_grace_until <= now` 的 lease 并对每个 lease 调用它，
 * 使宽限结束稳定地产生 `EXPIRED + generation+1 + 终止链`（错误码 `LEASE_RENEW_FAILED`）。
 *
 * 位置（关键）：必须在 `expires_at` 清扫**之前**执行。宽限到期的 lease 通常也已过 `expires_at`；
 * 先走宽限收口，后续 `expires_at` 候选查询只取 `status='ACTIVE'`，因此同一 lease 不会被二次处置，
 * `lease_generation` 只 +1 一次（两个事务内的条件更新 + 行锁兜底，即便并发 sweep 也成立）。
 *
 * 锁序：完全复用 `enforceLeaseRenewalGrace`（任务事务 task_run → binding → market_lease；
 * 无绑定任务时只锁 lease），本 sweep 不在未锁 task_run 前先锁 lease。
 *
 * 幂等/可重入：候选只取未收口的 ACTIVE 行；`enforceLeaseRenewalGrace` 内部再做
 * `WHERE status='ACTIVE' AND renewal_grace_until <= $now` 条件更新；重复/并发执行不重复 +1、
 * 不重复写审计（重入时 lease 已 EXPIRED → 不再命中候选）。
 */
async function sweepRenewalGrace(
  pool: Pool,
  input: { tenantId: string; actor: string; now: Date; result: LeaseSweepResult },
): Promise<void> {
  const due = await pool.query(
    `SELECT lease_id FROM market_lease
      WHERE tenant_id=$1
        AND status='ACTIVE'
        AND renewal_grace_until IS NOT NULL
        AND renewal_grace_until <= $2
      ORDER BY renewal_grace_until, lease_id
      LIMIT ${LEASE_SWEEP_BATCH_LIMIT}`,
    [input.tenantId, input.now],
  );
  input.result.checkedGraceLeases += due.rows.length;
  const graceSeen = new Set<string>();
  for (const row of due.rows) {
    const enforcement = await enforceLeaseRenewalGrace(pool, {
      tenantId: input.tenantId,
      actor: input.actor,
      now: input.now,
      leaseId: row.lease_id,
    });
    for (const event of enforcement.expiredLeases) {
      if (graceSeen.has(event.leaseId)) continue;
      graceSeen.add(event.leaseId);
      input.result.graceExpiredLeases.push(event);
    }
    for (const taskRunId of enforcement.terminatedTasks) {
      if (!input.result.graceTerminatedTasks.includes(taskRunId)) {
        input.result.graceTerminatedTasks.push(taskRunId);
      }
    }
    for (const skip of enforcement.skipped) {
      input.result.skipped.push({ target: `grace:${row.lease_id}:${skip.target}`, reason: skip.reason });
    }
  }
}

export interface LeaseSweepOptions {
  tenantId: string;
  actor: string;
  /** 注入“现在”（测试/回放）；默认 new Date()。 */
  now?: Date;
  /** 注入 DISPATCHING 取消超时（毫秒，>=0）；未注入时取环境变量或默认 60s。 */
  dispatchTimeoutMs?: number;
}

/**
 * 系统 sweep 主入口（独立函数，不经人工终止入口）。
 * 顺序：宽限到期收口（C2-8）→ 超时 DISPATCHING 取消 → ACTIVE 过期 lease 清扫 →
 *       已过期 lease 的遗留任务兜底 → 孤立 Session 回收。
 * 宽限阶段必须最先跑：宽限到期的 lease 通常也已过 expires_at，先收口才能保证同一 lease
 * 只被处置一次、generation 只 +1 一次（见 sweepRenewalGrace 注释）。
 */
export async function sweepLeaseExpiry(pool: Pool, options: LeaseSweepOptions): Promise<LeaseSweepResult> {
  const tenantId = options.tenantId;
  if (!tenantId) throw fail(400, 'TENANT_REQUIRED', 'tenantId is required');
  const actor = options.actor || 'lease-sweep';
  const now = options.now ?? new Date();
  const dispatchTimeoutMs = leaseDispatchTimeoutMs(options.dispatchTimeoutMs);
  const result: LeaseSweepResult = {
    tenantId,
    now: now.toISOString(),
    checkedLeases: 0,
    checkedGraceLeases: 0,
    expiredLeases: [],
    graceExpiredLeases: [],
    terminatedTasks: [],
    graceTerminatedTasks: [],
    dispatchTimeouts: [],
    cancelledDispatches: [],
    dispatchRecovered: [],
    reclaimedSessions: [],
    skipped: [],
  };
  const expiredSeen = new Set<string>();
  const recordLeaseEvent = (event?: LeaseExpiredEvent) => {
    if (!event || expiredSeen.has(event.leaseId)) return;
    expiredSeen.add(event.leaseId);
    result.expiredLeases.push(event);
  };
  const recordTaskOutcome = (outcome: TaskOutcome) => {
    recordLeaseEvent(outcome.leaseExpired);
    switch (outcome.action) {
      case 'TERMINATED': result.terminatedTasks.push(outcome.taskRunId); break;
      case 'DISPATCH_TIMEOUT_MARKED': result.dispatchTimeouts.push(outcome.taskRunId); break;
      case 'DISPATCH_CANCELLED': result.cancelledDispatches.push(outcome.taskRunId); break;
      case 'DISPATCH_RECOVERED': result.dispatchRecovered.push(outcome.taskRunId); break;
      default:
        if (outcome.reason) result.skipped.push({ target: outcome.taskRunId, reason: outcome.reason });
    }
  };

  // 阶段 1（C2-8）：续租宽限到期主动收口（LEASE_RENEW_FAILED）。
  // 必须先于阶段 3 的 expires_at 清扫，否则同一 lease 会先被以 LEASE_EXPIRED 收口（语义空窗）。
  await sweepRenewalGrace(pool, { tenantId, actor, now, result });

  // 阶段 2：方案 b 的第二阶段——超时 DISPATCHING 任务经终止链取消。
  // 独立于 lease 候选（lease 可能早已 EXPIRED），按 termination 标记里的 dispatchExpiredAt 判定。
  const dueCancels = await pool.query(
    `SELECT t.id AS task_run_id, b.lease_id
       FROM task_run t
       JOIN task_run_lease_binding b ON b.task_run_id=t.id AND b.status='ACTIVE'
      WHERE t.status='DISPATCHING'
        AND b.tenant_id=$1
        AND t.termination->>'source'=$2
        AND t.termination->>'phase'='DISPATCH_EXPIRED'
        AND (t.termination->>'dispatchExpiredAt')::timestamptz <= $3
      ORDER BY t.id
      LIMIT ${LEASE_SWEEP_BATCH_LIMIT}`,
    [tenantId, LEASE_SWEEP_SOURCE, new Date(now.getTime() - dispatchTimeoutMs)],
  );
  for (const row of dueCancels.rows) {
    const outcome = await processLeaseTask(pool, {
      tenantId, actor, now, leaseId: row.lease_id, taskRunId: row.task_run_id,
      dispatchTimeoutMs, cancelDispatched: true,
    });
    recordTaskOutcome(outcome);
  }

  // 阶段 3：ACTIVE 且已过期的 lease → EXPIRED / generation+1；绑定任务按状态收口。
  const dueLeases = await pool.query(
    `SELECT lease_id FROM market_lease
      WHERE tenant_id=$1 AND status='ACTIVE' AND expires_at <= $2
      ORDER BY expires_at, lease_id
      LIMIT ${LEASE_SWEEP_BATCH_LIMIT}`,
    [tenantId, now],
  );
  for (const row of dueLeases.rows) {
    result.checkedLeases += 1;
    const bound = await pool.query(
      `SELECT t.id AS task_run_id
         FROM task_run t
         JOIN task_run_lease_binding b ON b.task_run_id=t.id AND b.status='ACTIVE'
        WHERE b.lease_id=$1
        ORDER BY t.id`,
      [row.lease_id],
    );
    if (!bound.rows.length) {
      recordLeaseEvent((await expireLeaseOnly(pool, { tenantId, actor, now, leaseId: row.lease_id })) ?? undefined);
      continue;
    }
    for (const task of bound.rows) {
      const outcome = await processLeaseTask(pool, {
        tenantId, actor, now, leaseId: row.lease_id, taskRunId: task.task_run_id,
        dispatchTimeoutMs, cancelDispatched: false,
      });
      recordTaskOutcome(outcome);
    }
    // 兜底：绑定任务全部在并发中变成终态时，lease 也可能还没落过期（processLeaseTask 会在处理终态
    // 任务的事务里落过期；这里再补一次条件更新，仍幂等）。
    if (!expiredSeen.has(row.lease_id)) {
      recordLeaseEvent((await expireLeaseOnly(pool, { tenantId, actor, now, leaseId: row.lease_id })) ?? undefined);
    }
  }

  // 阶段 4：已 EXPIRED 的 lease 仍有未终态绑定任务（清扫中断 / 过期后新建任务）→ 兜底收口。
  const stragglers = await pool.query(
    `SELECT t.id AS task_run_id, b.lease_id
       FROM task_run t
       JOIN task_run_lease_binding b ON b.task_run_id=t.id AND b.status='ACTIVE'
       JOIN market_lease l ON l.lease_id=b.lease_id
      WHERE b.tenant_id=$1
        AND l.status='EXPIRED'
        AND upper(t.status) IN ('RUNNING','CANCEL_REQUESTED','AWAITING_REVIEW','DISPATCHING')
        AND t.termination->>'source' IS DISTINCT FROM $2
      ORDER BY t.id
      LIMIT ${LEASE_SWEEP_BATCH_LIMIT}`,
    [tenantId, LEASE_SWEEP_SOURCE],
  );
  for (const row of stragglers.rows) {
    const outcome = await processLeaseTask(pool, {
      tenantId, actor, now, leaseId: row.lease_id, taskRunId: row.task_run_id,
      dispatchTimeoutMs, cancelDispatched: false,
    });
    recordTaskOutcome(outcome);
  }

  // 阶段 5：孤立 Session 回收（无未终态任务、无有效 lease、至少一份已终态 lease）。
  const orphanSessions = await pool.query(
    `SELECT s.session_id
       FROM market_session s
      WHERE s.tenant_id=$1
        AND s.status = ANY($2::text[])
        AND NOT EXISTS (
          SELECT 1 FROM market_lease l
           WHERE l.session_id=s.session_id AND l.status='ACTIVE' AND l.expires_at > $3
        )
        AND EXISTS (
          SELECT 1 FROM market_lease l
           WHERE l.session_id=s.session_id AND l.status IN ('EXPIRED','REVOKED','OFFLINE_HALTED')
        )
        AND NOT EXISTS (
          SELECT 1 FROM task_run t
            LEFT JOIN task_run_lease_binding b ON b.task_run_id=t.id AND b.status='ACTIVE'
           WHERE (t.session_id=s.session_id OR b.session_id=s.session_id)
             AND upper(t.status) NOT IN ('COMPLETED','FAILED','CANCELLED','ARCHIVED','TERMINATED','TERMINATED_UNCERTAIN')
        )
      ORDER BY s.session_id
      LIMIT ${LEASE_SWEEP_BATCH_LIMIT}`,
    [tenantId, RECLAIMABLE_SESSION_STATUSES, now],
  );
  for (const row of orphanSessions.rows) {
    if (await reclaimOrphanSession(pool, { tenantId, actor, now, sessionId: row.session_id })) {
      result.reclaimedSessions.push(row.session_id);
    } else {
      result.skipped.push({ target: `session:${row.session_id}`, reason: 'RECLAIM_CONDITION_CHANGED' });
    }
  }

  return result;
}

// ============================ HTTP 接入 ============================

async function logSweepDeny(pool: Pool, req: FastifyRequest, code: string): Promise<void> {
  const auth = (req as any).auth ?? {};
  const actor = String(auth.userId ?? (auth.nodeId ? `node:${auth.nodeId}` : auth.serviceId ? `service.${auth.serviceId}` : 'anonymous'));
  await pool.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,false)',
    [actor, 'task_run:*', LEASE_SWEEP_AUDIT_ACTION, JSON.stringify({ systemReason: LEASE_SWEEP_SYSTEM_REASON, decision: 'DENY', reason: code })],
  ).catch(() => {});
}

/** 与 AUTO requireAutomation / 离线 sweep 一致：必须认证；节点证书与服务身份一律拒绝。 */
function requireSweepOperator(req: FastifyRequest): any {
  const auth = (req as any).auth;
  if (!auth) throw fail(401, 'UNAUTHORIZED', '未认证');
  if (auth.nodeId) throw fail(403, 'RUN_SWEEP_HUMAN_ONLY', '节点身份不得调用 lease 过期清扫 sweep');
  if (auth.serviceId) throw fail(403, 'RUN_SWEEP_HUMAN_ONLY', '服务身份不得调用 lease 过期清扫 sweep');
  if (!auth.userId) throw fail(401, 'UNAUTHORIZED', '未认证');
  const roles: string[] = Array.isArray(auth.roles) ? auth.roles : [];
  if (!roles.some((role) => LEASE_SWEEP_ROLES.includes(role))) {
    throw fail(403, 'RUN_SWEEP_FORBIDDEN', `lease 过期清扫 sweep 需要以下角色之一：${LEASE_SWEEP_ROLES.join(',')}`);
  }
  return auth;
}

export function registerLeaseSweep(app: FastifyInstance, pool: Pool) {
  // 与离线 sweep 同口径：部署方按固定间隔调用；进程内不起定时器。
  // 端点不接受 now / dispatchTimeoutMs / 候选注入，避免调用方快进超时或指定收口对象。
  app.post(LEASE_SWEEP_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const auth = requireSweepOperator(req);
      const tenantId = singleTenant(req, (req.query as any)?.tenantId);
      return await sweepLeaseExpiry(pool, { tenantId, actor: String(auth.userId) });
    } catch (error: any) {
      const status = Number(error?.status) || 500;
      const code = String(error?.code ?? 'INTERNAL');
      if (status === 401 || status === 403) await logSweepDeny(pool, req, code);
      return reply.code(status).send({ error: { code, message: String(error?.message ?? 'lease sweep failed') } });
    }
  });
}
