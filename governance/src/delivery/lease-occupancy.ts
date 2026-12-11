/**
 * EAAGP-C2-LEASE / C2-4（task-15）：任务终态释放占用 + Session 不得提前释放。
 *
 * 权威契约：docs/contracts/lease-generation.md
 *   - §3.1/§3.3：`task_run_lease_binding` 是 TaskRun↔SessionLease 的**占用关系权威**；
 *     任务进入终态 → 置 `status='RELEASED'`、写 `released_at`/`release_reason`，**不删行**；
 *     释放必须幂等（重复释放不改变首次 `released_at`/`release_reason`，返回首次结果）。
 *   - §3.3 Session 释放判定：仅当该 lease 的 ACTIVE 绑定数为 0 且无其他依赖时才允许释放 Session；
 *     **仍有其他 ACTIVE 绑定 → 不得释放 Session**（task-11 B.4，C2 反例缺陷）。
 *   - §4.5：多任务共享同一 lease 时，任务结束只释放自己的绑定，不影响其他任务；generation 只在代际事件变化。
 *   - §4.2：释放是终态收口，不改 `lease_generation`（binding 快照）、不改 `bound_at`。
 *
 * 本模块职责（RUN/FLT 侧，DEC 之外不写 `market_lease`）：
 *   1. `releaseTaskRunLeaseBinding`：单一 TaskRun 的占用释放（幂等；清扫/终止链已置 REVOKED 时跳过）；
 *   2. `releaseSessionLeaseIfUnoccupied`：Session 释放判定 + 满足条件时终止 Session（绝不提前释放）。
 *
 * 硬约束：
 * - 释放只 UPDATE（`status`/`released_at`/`release_reason`），**不 DELETE**、不改 `bound_at`/`lease_generation`；
 *   条件固定 `status='ACTIVE'`，因此重复调用/并发收口不会二次写入。
 * - 审计复用既有已注册 action（`run.task.control` / `mkt.session.terminate`），**不新增目标错误码**
 *   （`error-codes.ts` 的 `TARGET_ERROR_CODES` 不变）；释放事件携带 `activeBindingsBefore/After`，
 *   让「占用计数变化」与释放本身都可追溯。
 * - 本模块不写 `market_lease`：契约 §2.2/§2.3 规定唯一写入方是 DELIV；lease 撤销/过期由 DELIV 与
 *   清扫器负责，这里只读它来决定能否释放 Session。
 * - 锁序：`task_run → task_run_lease_binding → market_lease`（与 `fleet-v1.assertRunningLeaseGate`、
 *   `lease-sweep`、`lease-renewal` 一致）。Session 释放只锁 `market_session`，且只读绑定/租约，
 *   避免与任务迁移形成「先 binding 后 session」的反向环。
 */
import type { Pool } from 'pg';

/** 既能接 Pool 也能接 PoolClient 的最小查询接口（事务内复用同一连接）。 */
type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

type ReleaseLogger = { warn?: (info: Record<string, unknown>, message: string) => void };

/**
 * 终态 → `release_reason`（契约 §3.1 建议枚举，task-15 定稿）。
 *
 * `TERMINATED`/`TERMINATED_UNCERTAIN` 是 `task-run-state.ts` 的终止链终态，必须一并释放；
 * 否则手工终止链（`task-run-review.requestTermination`）会把占用永久留在 ACTIVE。
 */
export const TASK_TERMINAL_RELEASE_REASONS: Readonly<Record<string, string | undefined>> = Object.freeze({
  COMPLETED: 'TASK_COMPLETED',
  FAILED: 'TASK_FAILED',
  CANCELLED: 'TASK_CANCELLED',
  TERMINATED: 'TASK_TERMINATED',
  TERMINATED_UNCERTAIN: 'TASK_TERMINATED_UNCERTAIN',
  ARCHIVED: 'TASK_ARCHIVED',
});

/** 复用既有审计 action（已在 action-registry 注册；不新增注册表批次、不新增目标码）。 */
export const LEASE_RELEASE_AUDIT_ACTION = 'run.task.control';
export const LEASE_RELEASE_SESSION_AUDIT_ACTION = 'mkt.session.terminate';
/** 审计归因：任务终态释放由系统生命周期动作触发（无用户请求上下文）。 */
export const LEASE_RELEASE_SYSTEM_REASON = 'TASK_LEASE_RELEASE';
export const LEASE_RELEASE_ACTOR = 'system:task-run-release';

/**
 * 可被本函数终止的 Session 状态。
 *
 * 与 `lease-sweep.RECLAIMABLE_SESSION_STATUSES` 同口径（此处不复用该常量，避免
 * fleet-v1 → lease-sweep → task-run-review → fleet-v1 的模块环）。终态会话（TERMINATED）与
 * 终止流程中的会话（TERMINATION_REQUESTED/TERMINATING）一律不碰。
 */
export const SESSION_RELEASABLE_STATUSES = [
  'SESSION_CREATING', 'MANIFEST_READY', 'LOADING', 'READY', 'DEGRADED_READY', 'LOAD_FAILED',
  'ACTIVE', 'OFFLINE_HALTED',
] as const;

/** 已结算（不再有效）的 lease 状态：允许据此释放 Session（契约 §3.3）。 */
export const LEASE_SETTLED_STATUSES = ['EXPIRED', 'REVOKED', 'OFFLINE_HALTED'] as const;

export type LeaseBindingReleaseAction = 'RELEASED' | 'ALREADY_RELEASED' | 'REVOKED_BY_LEASE_EVENT' | 'NO_BINDING';

export interface LeaseBindingRelease {
  action: LeaseBindingReleaseAction;
  taskRunId: string;
  bindingId: string | null;
  leaseId: string | null;
  sessionId: string | null;
  /** 释放后该 binding 的状态（RELEASED/REVOKED；无绑定时为 null）。 */
  status: string | null;
  /** 首次生效的 `release_reason`（幂等重复调用时保持不变）。 */
  releaseReason: string | null;
  /** 首次生效的 `released_at`（幂等重复调用时保持不变）。 */
  releasedAt: string | null;
  /** 同一 lease 的 ACTIVE 绑定数：释放前 / 释放后（计数变化证据）。 */
  activeBindingsBefore: number;
  activeBindingsAfter: number;
  auditWritten: boolean;
}

const iso = (value: unknown): string => new Date(value as any).toISOString();

async function activeBindingCount(db: Db, leaseId: string): Promise<number> {
  const row = (await db.query(
    "SELECT count(*)::int AS n FROM task_run_lease_binding WHERE lease_id=$1 AND status='ACTIVE'",
    [leaseId],
  )).rows[0];
  return Number(row?.n ?? 0);
}

/** 写一条释放审计（authz_log）；复用既有 action，`data_scope` 携带计数变化与归因。 */
async function writeReleaseAudit(
  db: Db,
  actor: string,
  resource: string,
  action: string,
  scope: Record<string, unknown>,
): Promise<void> {
  await db.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,true)',
    [actor, resource, action, JSON.stringify({ systemReason: LEASE_RELEASE_SYSTEM_REASON, ...scope })],
  );
}

function settledOutcome(
  action: LeaseBindingReleaseAction,
  taskRunId: string,
  binding: any | null,
  activeBindingsAfter: number,
  extra: { status?: string | null; releaseReason?: string | null; releasedAt?: string | null } = {},
): LeaseBindingRelease {
  return {
    action,
    taskRunId,
    bindingId: binding?.binding_id ?? null,
    leaseId: binding?.lease_id ?? null,
    sessionId: binding?.session_id ?? null,
    status: extra.status ?? (binding?.status ?? null),
    releaseReason: extra.releaseReason ?? (binding?.release_reason ?? null),
    releasedAt: extra.releasedAt ?? (binding?.released_at ? iso(binding.released_at) : null),
    activeBindingsBefore: activeBindingsAfter,
    activeBindingsAfter,
    auditWritten: false,
  };
}

/**
 * 释放一个 TaskRun 的占用（`task_run_lease_binding` ACTIVE → RELEASED）。
 *
 * 必须在**任务终态写入同一事务**内调用（由 `fleet-v1.transitionTaskRun` 保证）；
 * 调用方通常已 `SELECT ... FOR UPDATE` 锁住 `task_run`，本函数再锁 ACTIVE binding。
 *
 * 幂等 / 异常路径：
 * - **无 ACTIVE 绑定**：不再写任何行、不再写审计，按最后一次 binding 状态返回
 *   `ALREADY_RELEASED`（首次 `released_at`/`release_reason` 原样保留）或 `REVOKED_BY_LEASE_EVENT`
 *   （C2-5 清扫 / C2-3 宽限终止链已置 REVOKED，不得改写为 RELEASED）。
 * - **无任何绑定**（C2 之前的历史任务，或事件 TaskRun）：`NO_BINDING`，不阻塞既有生命周期。
 * - **任务非终态**：拒绝释放（否则等于提前放弃占用，会让 Session 被误判为可释放）；
 *   抛既有错误码 `RUN_INVALID_TRANSITION`，调用方事务回滚。
 *
 * @param reason `release_reason`，取值见 `TASK_TERMINAL_RELEASE_REASONS`（也允许调用方传明确原因）
 */
export async function releaseTaskRunLeaseBinding(
  db: Db,
  taskRunId: string,
  reason: string,
  options: { actor?: string; logger?: ReleaseLogger } = {},
): Promise<LeaseBindingRelease> {
  const task = (await db.query('SELECT id,status FROM task_run WHERE id=$1', [taskRunId])).rows[0];
  const active = (await db.query(
    `SELECT binding_id,lease_id,session_id,tenant_id,lease_generation
       FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE' FOR UPDATE`,
    [taskRunId],
  )).rows[0];

  if (active) {
    // 非终态不得释放占用：守住「仍是 ACTIVE 占用 → Session 不得释放」的前提（契约 §3.3）。
    if (!task || TASK_TERMINAL_RELEASE_REASONS[String(task.status)] === undefined) {
      throw {
        status: 409,
        code: 'RUN_INVALID_TRANSITION',
        message: `lease occupancy can only be released when the TaskRun is terminal; current status ${task?.status ?? 'unknown'}`,
      };
    }
    // 条件更新固定 status='ACTIVE'：并发/重复释放只有一次能命中，其余走幂等分支。
    const updated = (await db.query(
      `UPDATE task_run_lease_binding
          SET status='RELEASED', released_at=now(), release_reason=$2
        WHERE binding_id=$1 AND status='ACTIVE'
        RETURNING binding_id,lease_id,session_id,status,released_at,release_reason`,
      [active.binding_id, reason],
    )).rows[0];
    if (!updated) {
      // 理论不可达（上面的 FOR UPDATE 已锁住该行）；保守地按已收口处理，绝不重复写。
      const latest = (await db.query(
        `SELECT binding_id,lease_id,session_id,status,released_at,release_reason
           FROM task_run_lease_binding WHERE task_run_id=$1
          ORDER BY bound_at DESC, binding_id DESC LIMIT 1`,
        [taskRunId],
      )).rows[0] ?? active;
      const after = await activeBindingCount(db, latest.lease_id);
      return settledOutcome(latest.status === 'REVOKED' ? 'REVOKED_BY_LEASE_EVENT' : 'ALREADY_RELEASED', taskRunId, latest, after);
    }
    // 计数以释放后的真实查询为准，释放前 = 释放后 + 本次释放的 1 条。
    const after = await activeBindingCount(db, updated.lease_id);
    const before = after + 1;
    const result: LeaseBindingRelease = {
      action: 'RELEASED',
      taskRunId,
      bindingId: updated.binding_id,
      leaseId: updated.lease_id,
      sessionId: updated.session_id,
      status: updated.status,
      releaseReason: updated.release_reason,
      releasedAt: iso(updated.released_at),
      activeBindingsBefore: before,
      activeBindingsAfter: after,
      auditWritten: true,
    };
    await writeReleaseAudit(db, options.actor ?? LEASE_RELEASE_ACTOR, `task_run:${taskRunId}`, LEASE_RELEASE_AUDIT_ACTION, {
      event: 'TASK_LEASE_BINDING_RELEASED',
      taskRunId,
      bindingId: updated.binding_id,
      leaseId: updated.lease_id,
      sessionId: updated.session_id,
      leaseGeneration: Number(active.lease_generation),
      releaseReason: reason,
      releasedAt: result.releasedAt,
      activeBindingsBefore: before,
      activeBindingsAfter: after,
      occupancy: after === 0 ? 'IDLE' : 'IN_USE',
    });
    return result;
  }

  // 没有 ACTIVE 绑定：读最后一次绑定，区分「已释放」与「被租约事件收口（REVOKED）」。
  const latest = (await db.query(
    `SELECT binding_id,lease_id,session_id,status,released_at,release_reason
       FROM task_run_lease_binding WHERE task_run_id=$1
      ORDER BY bound_at DESC, binding_id DESC LIMIT 1`,
    [taskRunId],
  )).rows[0];
  if (!latest) {
    options.logger?.warn?.(
      { taskRunId, reason: 'NO_LEASE_BINDING' },
      '[lease] terminal TaskRun has no task_run_lease_binding: nothing to release (historical/Event TaskRun)',
    );
    return settledOutcome('NO_BINDING', taskRunId, null, 0);
  }
  const after = await activeBindingCount(db, latest.lease_id);
  return settledOutcome(
    latest.status === 'REVOKED' ? 'REVOKED_BY_LEASE_EVENT' : 'ALREADY_RELEASED',
    taskRunId,
    latest,
    after,
  );
}

export type SessionLeaseReleaseReason =
  | 'RELEASED'
  | 'ACTIVE_BINDINGS_REMAIN'
  | 'LEASE_STILL_ACTIVE'
  | 'LEASE_NOT_FOUND'
  | 'SESSION_NOT_FOUND'
  | 'SESSION_NOT_RELEASABLE'
  | 'CONCURRENT_UPDATE';

export type SessionLeaseReleaseVia = 'LEASE_SETTLED' | 'EXPLICIT_RELEASE_REQUEST';

export interface SessionLeaseReleaseEvaluation {
  sessionId: string;
  leaseId: string | null;
  released: boolean;
  reason: SessionLeaseReleaseReason;
  /** 释放路径：租约已结算，或调用方显式请求释放（两者都要求 ACTIVE 绑定数为 0）。 */
  via: SessionLeaseReleaseVia | null;
  activeBindings: number;
  activeTaskRunIds: string[];
  sessionStatusBefore: string | null;
  sessionStatusAfter: string | null;
  revocationEpoch: number | null;
}

function sessionReleaseDenied(
  reason: SessionLeaseReleaseReason,
  input: { sessionId: string; session?: any; leaseId?: string | null; bindings?: string[] },
): SessionLeaseReleaseEvaluation {
  return {
    sessionId: input.sessionId,
    leaseId: input.leaseId ?? null,
    released: false,
    reason,
    via: null,
    activeBindings: input.bindings?.length ?? 0,
    activeTaskRunIds: input.bindings ?? [],
    sessionStatusBefore: input.session?.status ?? null,
    sessionStatusAfter: input.session?.status ?? null,
    revocationEpoch: input.session ? Number(input.session.revocation_epoch) : null,
  };
}

/**
 * **Session 不得提前释放**的判定与执行入口（契约 §3.3，AC-8 反例）。
 *
 * 释放条件（两条**同时**满足）：
 *   1. 该 Session 名下 `task_run_lease_binding` 的 ACTIVE 绑定数为 **0**（仍有占用 → 拒绝，`ACTIVE_BINDINGS_REMAIN`）；
 *   2. 释放依据成立：该 Session 的 lease 已结算（`EXPIRED`/`REVOKED`/`OFFLINE_HALTED` 且无仍有效的
 *      ACTIVE lease），**或**调用方显式给出释放请求（`explicitRelease`）。
 *      仍有有效 ACTIVE lease 且未显式请求 → 拒绝（`LEASE_STILL_ACTIVE`）。
 *
 * 通过判定后：`market_session.status='TERMINATED'`、`revocation_epoch+1`、写审计（复用
 * `mkt.session.terminate`）。**不写 `market_lease`**（DELIV 单一写入方）：显式释放请求下若 lease
 * 仍 ACTIVE，由 DELIV/清扫按自身节奏撤销或过期；本函数只保证「有占用就绝不终止 Session」。
 *
 * 并发/幂等：锁 `market_session` 行后复核全部谓词；重复调用（首个已把会话置 TERMINATED）返回
 * `SESSION_NOT_RELEASABLE`，不重复 +revocation_epoch、不重复审计。
 */
export async function releaseSessionLeaseIfUnoccupied(
  pool: Pool,
  input: { sessionId: string; tenantId?: string; actor?: string; explicitRelease?: boolean },
): Promise<SessionLeaseReleaseEvaluation> {
  const sessionId = input.sessionId;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const session = (await client.query('SELECT * FROM market_session WHERE session_id=$1 FOR UPDATE', [sessionId])).rows[0];
    if (!session || (input.tenantId !== undefined && session.tenant_id !== input.tenantId)) {
      await client.query('ROLLBACK');
      return sessionReleaseDenied('SESSION_NOT_FOUND', { sessionId });
    }
    if (!(SESSION_RELEASABLE_STATUSES as readonly string[]).includes(String(session.status))) {
      await client.query('ROLLBACK');
      return sessionReleaseDenied('SESSION_NOT_RELEASABLE', { sessionId, session });
    }

    // 条件 1：占用必须清空。任何 ACTIVE 绑定都意味着仍有任务占用该 lease → 不得释放 Session。
    const bindings = (await client.query(
      "SELECT task_run_id FROM task_run_lease_binding WHERE session_id=$1 AND status='ACTIVE' ORDER BY task_run_id",
      [sessionId],
    )).rows.map((row: any) => String(row.task_run_id));
    if (bindings.length) {
      await client.query('ROLLBACK');
      return sessionReleaseDenied('ACTIVE_BINDINGS_REMAIN', { sessionId, session, bindings });
    }

    // 条件 2：lease 已结算，或显式释放请求。
    const leases = (await client.query(
      `SELECT lease_id,status,(expires_at > now()) AS still_valid
         FROM market_lease WHERE session_id=$1 ORDER BY sequence DESC`,
      [sessionId],
    )).rows;
    const validActive = leases.find((lease: any) => lease.status === 'ACTIVE' && lease.still_valid === true);
    const settled = leases.some((lease: any) => (LEASE_SETTLED_STATUSES as readonly string[]).includes(String(lease.status)));
    const leaseId = (validActive ?? leases[0])?.lease_id ?? null;
    if (validActive && input.explicitRelease !== true) {
      await client.query('ROLLBACK');
      return sessionReleaseDenied('LEASE_STILL_ACTIVE', { sessionId, session, leaseId });
    }
    if (!validActive && !settled) {
      await client.query('ROLLBACK');
      return sessionReleaseDenied('LEASE_NOT_FOUND', { sessionId, session, leaseId });
    }

    const via: SessionLeaseReleaseVia = input.explicitRelease === true ? 'EXPLICIT_RELEASE_REQUEST' : 'LEASE_SETTLED';
    const released = (await client.query(
      `UPDATE market_session
          SET status='TERMINATED', revocation_epoch=revocation_epoch+1, updated_at=now()
        WHERE session_id=$1 AND status=$2
        RETURNING status,revocation_epoch`,
      [sessionId, session.status],
    )).rows[0];
    if (!released) {
      await client.query('ROLLBACK');
      return sessionReleaseDenied('CONCURRENT_UPDATE', { sessionId, session, leaseId });
    }
    const revocationEpoch = Number(released.revocation_epoch);
    await writeReleaseAudit(
      client,
      input.actor ?? LEASE_RELEASE_ACTOR,
      `market_session:${sessionId}`,
      LEASE_RELEASE_SESSION_AUDIT_ACTION,
      {
        event: 'SESSION_RELEASED',
        sessionId,
        tenantId: session.tenant_id,
        fromStatus: session.status,
        via,
        activeBindings: 0,
        leaseId,
        leaseStatus: (validActive ?? leases[0])?.status ?? null,
        revocationEpoch,
      },
    );
    await client.query('COMMIT');
    return {
      sessionId,
      leaseId,
      released: true,
      reason: 'RELEASED',
      via,
      activeBindings: 0,
      activeTaskRunIds: [],
      sessionStatusBefore: session.status,
      sessionStatusAfter: released.status,
      revocationEpoch,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
