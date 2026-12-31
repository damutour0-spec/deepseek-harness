// src/fleet-v1.ts —— Node / RuntimeInstance / TaskRun（v3.1 §7，/api/v1 前缀）
import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { clientCertificateFingerprint } from './tls.js';
import { digestContent } from './compiler.js';
import { composeGovernedContext } from './context-service.js';
import { sealContextDelivery, validateContextPublicKey } from './context-delivery.js';
import { authorizeAssignment, authorizeInstance, authorizeNode, authorizeSnapshot, authorizeTask, requireUser, singleTenant, tenantScope } from './fleet-auth.js';
import { TASKRUN_TRANSITIONS, SLOT_OCCUPYING_STATUSES } from './task-run-state.js';
import { normalizeOutputTarget } from './result-delivery-pdp.js';
import { lateReportActorOf, recordLateReportIfSwept } from './task-run-late-report.js';
import { turnErrorOf } from './task-run-turn-error.js';
// C2-4（task-15）：任务终态释放占用（契约 lease-generation.md §3.1/§3.3）。
import { releaseTaskRunLeaseBinding, TASK_TERMINAL_RELEASE_REASONS } from './delivery/lease-occupancy.js';
// P0-5b：节点 capability 上报规范化（ONTOLOGY gate 事实源；见 delivery/capabilities.ts）。
import { normalizeNodeCapabilities } from './delivery/capabilities.js';
// P1-7：节点/运行时心跳接入 Runtime Identity（RIT 优先；过渡开关见 runtime-identity/pep.ts）。
import { attachRuntimeIdentityToRequest, authorizeRuntimeOperation } from './runtime-identity/pep.js';
import { recordRuntimeAuditEvent } from './runtime-identity/audit.js';
import { RUNTIME_IDENTITY_GATEWAY_AUDIENCE } from './runtime-identity/claims.js';
import { declareEndpointAudience } from './runtime-identity/audience-registry.js';
// ACX-RUN-TD-02：RUN 域 Task Definition 聚合与装配门禁（v80）。
import {
  assertTaskDefinitionAssembledForTask,
  projectFrozenTaskSpecForTaskRun,
  registerTaskDefinitionRoutes,
  requireAssembledTaskDefinitionForTaskRun,
} from './task-definition.js';
// PR-A Phase 2：控制面双端 __dagPlan 守卫（Flag 门控，默认 OFF）与只读 trigger 元信息投影。
import {
  getRecordedDagTriggerMeta,
  hasForbiddenInputDagPlan,
  isDagControlPlaneEnabled,
} from './dag-control-plane.js';
// GAPC-P0-06：Assignment 保存 Grant 创建时快照与观察投影（v81 expand / v82 unique swap）。
import {
  assertAssignmentGrantAuthoritativeForTask,
  assertAssignmentGrantSnapshotComplete,
  assignmentGrantSnapshotMissing,
  assignmentStateAcceptsNewTasks,
  drainAssignmentsForGrant,
  evaluateAssignmentHeartbeatScope,
  grantSubjectPositionsOf,
  isAssignmentGrantInvalidErrorCode,
  normalizeAssignmentState,
  readAndVerifyAssignmentGrant,
  reconcileAssignmentsForInstance,
  resolveAssignmentScope,
  ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED,
} from './assignment-grant.js';
import { evaluateGrantAuthority, readAuthoritativeGrant } from './grant-authority.js';
// GAPC-P0-07（RUN 侧）：消费 PEP/PDP 新 DENY Decision 并按引用策略终止/收尾在途 TaskRun。
import { applyGrantDecisionToTaskRun } from './task-run-revocation.js';

/** P1-7 心跳端点（G1-B 端点受众注册表键；两个心跳均要求 gateway 受众）。 */
export const NODE_HEARTBEAT_PATH = '/api/v1/nodes/:id/heartbeat';
export const RUNTIME_INSTANCE_HEARTBEAT_PATH = '/api/v1/runtime-instances/:id/heartbeat';

const WHITELIST = [
  'deployArtifact', 'activateArtifact', 'rollbackArtifact',
  'pauseNewTasks', 'resumeNewTasks',
  'cancelTask',
  'refreshPolicy', 'rotateCredential', 'collectDiagnostics',
];

function fail(reply: any, code: number, ecode: string, message: string, details?: Record<string, unknown>) {
  return reply.code(code).send({ error: { code: ecode, message, ...(details ? { details } : {}) } });
}

const DEPLOYABLE_RELEASE_STATUSES = ['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE'];

// EAAGP-C2-LEASE / C2-1：TaskRun ↔ SessionLease 绑定（docs/contracts/lease-generation.md）。
// 强制模式（task-order §9.1 Manager 裁定）：**默认 enforce**——未设置环境变量时新任务必须绑定
// SessionLease，历史无绑定任务不得 dispatch；仅显式 `LEASE_ENFORCEMENT=shadow` 才降级为只观测不阻断。
// 空值/未知值一律按 fail-closed 视为 enforce，shadow 只保留给运维回滚与个别旧路径测试。
const LEASE_ENFORCEMENT_ENV = 'LEASE_ENFORCEMENT';
type LeaseEnforcementMode = 'enforce' | 'shadow';

function leaseEnforcementMode(): LeaseEnforcementMode {
  return String(process.env[LEASE_ENFORCEMENT_ENV] ?? '').trim().toLowerCase() === 'shadow' ? 'shadow' : 'enforce';
}

function leaseBindingEnforced(): boolean {
  return leaseEnforcementMode() === 'enforce';
}

/** 已进入终止流程/已终止的会话不允许再绑定新 TaskRun（防止创建永不执行的运行）。 */
const SESSION_NOT_BINDABLE_STATUSES = ['TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED'];

type LeaseBindingTarget = { leaseId: string; sessionId: string; leaseGeneration: number };

/** 既能接 Pool 也能接 PoolClient 的最小查询接口（事务内复用同一连接）。 */
type LeaseGateDb = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * C2-1 创建前置校验（顺序按 task card §2：租户 → 会话归属 → 会话状态）：
 * lease 必须存在、与 TaskRun 同租户、属于请求的 marketSession、且该会话未终止。
 * 返回绑定时快照的当前 lease_generation（续租不改变它，见契约 §4.2）。
 */
async function resolveLeaseBindingTarget(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
  leaseId: string,
  sessionId: string,
  taskTenantId: string,
): Promise<LeaseBindingTarget> {
  const lease = (await db.query(
    'SELECT lease_id,tenant_id,session_id,lease_generation FROM market_lease WHERE lease_id=$1 FOR SHARE',
    [leaseId],
  )).rows[0];
  if (!lease) throw { status: 404, code: 'LEASE_NOT_FOUND', message: 'session lease not found' };
  if (lease.tenant_id !== taskTenantId) {
    throw { status: 403, code: 'LEASE_TENANT_MISMATCH', message: 'session lease belongs to another tenant' };
  }
  if (lease.session_id !== sessionId) {
    throw { status: 409, code: 'LEASE_SESSION_MISMATCH', message: 'session lease does not belong to the requested market session' };
  }
  const session = (await db.query('SELECT status FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
  if (!session) throw { status: 404, code: 'SESSION_NOT_FOUND', message: 'market session not found' };
  if (SESSION_NOT_BINDABLE_STATUSES.includes(session.status)) {
    throw { status: 409, code: 'SESSION_TERMINATED', message: `market session is ${session.status}; new TaskRuns cannot bind to it` };
  }
  return { leaseId, sessionId, leaseGeneration: Number(lease.lease_generation) };
}

/**
 * C2-2（task-13 / AC-4 / AC-5）：`DISPATCHING → RUNNING` 前的 Lease 有效性 + generation 门禁。
 *
 * 契约依据：docs/contracts/lease-generation.md §3.3（进入 RUNNING 复核 generation 且 lease 有效）、
 * §4.4（校验点 2：事务内比较 binding.generation == lease.generation，过期/状态失败仍需拒绝）、
 * §5（错误码归属：LEASE_* 只由 DELIV 产生，RUN/FLT 只消费/透传，不新增目标码）。
 *
 * 硬约束：
 * - 必须在**与状态迁移同一事务**内调用（本函数由 transitionTaskRun 在 RUNNING 事务中调用）；
 * - 对 ACTIVE binding 行与 market_lease 行 `FOR SHARE`：与并发续租/清扫/撤销的排他写串行化，
 *   避免「校验通过后、提交前过期」的竞态（校验的可见性延续到事务提交）。
 * - 失败一律抛结构化错误，任务状态保持不变（DISPATCHING→FAILED 不是 task-run-state 允许的边，
 *   因此不伪造 FAILED），绝不进入 RUNNING。
 *
 * 校验顺序（task card 顺序，错误码可优先状态）：tenant → session → status/expiry → generation。
 * 其中 status=EXPIRED（已清扫）按契约 §5「LEASE_EXPIRED = 已过期（含清扫后）」返回 LEASE_EXPIRED；
 * ISSUED/REVOKED/OFFLINE_HALTED 返回 LEASE_NOT_ACTIVE。
 */
async function assertRunningLeaseGate(db: LeaseGateDb, task: any): Promise<void> {
  // 1) 占用关系权威：必须有 ACTIVE binding（历史 session_id IS NULL 的无绑定任务在这里被拒）。
  if (!task.session_id) {
    throw { status: 409, code: 'TASK_LEASE_BINDING_REQUIRED', message: 'this TaskRun predates SessionLease binding (session_id is NULL) and cannot enter RUNNING' };
  }
  const binding = (await db.query(
    `SELECT binding_id,lease_id,tenant_id,session_id,lease_generation
       FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE' FOR SHARE`,
    [task.id],
  )).rows[0];
  if (!binding) {
    throw { status: 409, code: 'TASK_LEASE_BINDING_REQUIRED', message: 'this TaskRun has no ACTIVE task_run_lease_binding and cannot enter RUNNING' };
  }

  // 2) Lease 有效性 + generation（与 C2-7 完成门禁共用同一实现，锁序 task_run → binding → lease）。
  await assertBoundLeaseValid(db, task, binding, 'enter RUNNING');
}

type LeaseGateLogger = { warn?: (info: Record<string, unknown>, message: string) => void };

/** 与状态迁移同事务执行的门禁开关（C2-2 RUNNING 门禁 / C2-7 完成门禁 / C2-4 终态释放）。 */
type TransitionGateOptions = {
  runningLeaseGate?: boolean;
  completionLeaseGate?: boolean;
  /**
   * C2-4（task-15）：任务进入终态时，同一事务内释放占用所用的 `release_reason`
   * （取值见 `TASK_TERMINAL_RELEASE_REASONS`）；未设置 = 不释放。
   */
  releaseLeaseBinding?: string;
  logger?: LeaseGateLogger;
  /** OBS-2（task-21）：节点显式上报的 DSH runtime session（可选，历史节点不传）。 */
  runtimeSession?: RuntimeSessionReport;
};

// ==================== OBS-2（task-21 / v51）：DSH Runtime Session 关联 ====================
// 契约（权威）：docs/contracts/session-observability.md §9.1。
// 硬约束：runtime session 标识只能由节点**显式上报**；**不得**从 `result.events[*].sessionId` 推断
//（实测该字段是 taskId，见契约 §2.1 #4 / F2），也不得用节点本地路径冒充。
// 字段全部可选：历史节点不传仍可用（列为 NULL，读侧以 null + RUNTIME_SESSION_NOT_RECORDED 表达）。

export type RuntimeSessionReport = {
  ref?: string;
  status?: string;
  startedAt?: Date;
  endedAt?: Date;
};

type RuntimeSessionLogger = { warn?: (info: Record<string, unknown>, message: string) => void };

function parseReportTimestamp(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function parseReportString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 256) : undefined;
}

/**
 * 解析节点上报的可选 runtime session 字段（camelCase，与 v51 列一一对应）：
 * `runtimeSessionRef` / `runtimeSessionStatus` / `runtimeStartedAt` / `runtimeEndedAt`。
 * 非法值不新增错误码（§6.2 目标码不放宽）：按「未上报」处理并记录 warn。
 */
export function normalizeRuntimeSessionReport(body: unknown, logger?: RuntimeSessionLogger): RuntimeSessionReport | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const source = body as Record<string, unknown>;
  const ref = parseReportString(source.runtimeSessionRef);
  if (source.runtimeSessionRef !== undefined && source.runtimeSessionRef !== null && ref === undefined) {
    logger?.warn?.({ field: 'runtimeSessionRef' }, 'ignored invalid runtimeSessionRef (must be a non-empty string)');
  }
  const status = parseReportString(source.runtimeSessionStatus)?.slice(0, 64);
  const startedAt = parseReportTimestamp(source.runtimeStartedAt);
  if (source.runtimeStartedAt !== undefined && startedAt === undefined) {
    logger?.warn?.({ field: 'runtimeStartedAt' }, 'ignored invalid runtimeStartedAt (must be an ISO-8601 timestamp)');
  }
  const endedAt = parseReportTimestamp(source.runtimeEndedAt);
  if (source.runtimeEndedAt !== undefined && endedAt === undefined) {
    logger?.warn?.({ field: 'runtimeEndedAt' }, 'ignored invalid runtimeEndedAt (must be an ISO-8601 timestamp)');
  }
  if (ref === undefined && status === undefined && startedAt === undefined && endedAt === undefined) return undefined;
  return { ref, status, startedAt, endedAt };
}

/**
 * v51 列写入片段：必须与状态/结果落库在**同一 UPDATE、同一事务**内执行。
 *
 * 语义（task-21 卡）：
 * - `runtime_session_ref`：以**首次非空**上报为准（`COALESCE(既有, 新值)`，不覆盖已有非空值）；
 * - `runtime_session_started_at`：首次写入；进入 RUNNING 时若节点未给值且已上报 ref，则以 now() 记首次开始；
 * - `runtime_session_ended_at`：终态（COMPLETED/FAILED/CANCELLED/TERMINATED/ARCHIVED）或结果上报时写入，
 *   已有值不覆盖；无 ref 的任务不写（历史任务保持 NULL，避免伪造结束时间）。
 *
 * @param base 本片段首个参数编号（调用方已有 `base - 1` 个参数）。
 */
export function runtimeSessionWriteSql(
  base: number,
  report: RuntimeSessionReport | undefined,
  options: { startedNow?: boolean; endedNow?: boolean } = {},
): { sql: string; values: unknown[] } {
  const at = (offset: number) => `$${base + offset - 1}`;
  const ref = at(1);
  const status = at(2);
  const startedAt = at(3);
  const endedAt = at(4);
  const startedNow = at(5);
  const endedNow = at(6);
  const sql = [
    `runtime_session_ref=COALESCE(runtime_session_ref,${ref})`,
    `runtime_session_status=COALESCE(${status},runtime_session_status)`,
    `runtime_started_at=COALESCE(runtime_started_at,${startedAt}::timestamptz,`
      + `CASE WHEN ${startedNow}::boolean AND COALESCE(runtime_session_ref,${ref}) IS NOT NULL THEN now() END)`,
    `runtime_ended_at=COALESCE(runtime_ended_at,${endedAt}::timestamptz,`
      + `CASE WHEN ${endedNow}::boolean AND COALESCE(runtime_session_ref,${ref}) IS NOT NULL THEN now() END)`,
  ].join(', ');
  return {
    sql,
    values: [
      report?.ref ?? null,
      report?.status ?? null,
      report?.startedAt ?? null,
      report?.endedAt ?? null,
      options.startedNow === true,
      options.endedNow === true,
    ],
  };
}

/** 占用关系行（task_run_lease_binding）在门禁内需要的最小投影。 */
type LeaseBindingRow = {
  binding_id: string;
  lease_id: string;
  tenant_id: string;
  session_id: string;
  lease_generation: number;
};

/**
 * RUNNING 门禁与完成/结果上报门禁共用的「绑定 Lease 有效性 + generation」校验。
 *
 * 调用方约束（与契约 §4.4 一致）：
 * - 必须在**与状态/结果落库同一事务**内调用；
 * - 调用前必须已按 `task_run → task_run_lease_binding → market_lease` 顺序持有行锁，
 *   本函数只补 `FOR SHARE` lease 锁，绝不反向先锁 lease；
 * - 失败一律抛结构化 409/403/404，调用方事务回滚，状态/结果不变。
 *
 * @param attempt 动作短语，用于错误消息（如 `enter RUNNING`、`be reported as COMPLETED`）
 */
async function assertBoundLeaseValid(
  db: LeaseGateDb,
  task: any,
  binding: LeaseBindingRow,
  attempt: string,
): Promise<void> {
  // Lease 行共享锁 + `expires_at <= now()` 由数据库判定（避免应用与数据库时钟偏差）。
  const lease = (await db.query(
    `SELECT lease_id,tenant_id,session_id,status,lease_generation,(expires_at <= now()) AS expired
       FROM market_lease WHERE lease_id=$1 FOR SHARE`,
    [binding.lease_id],
  )).rows[0];
  if (!lease) {
    // FK 保证 binding 存在时 lease 不会被删；防御性保留契约 §5 的 404 语义。
    throw { status: 404, code: 'LEASE_NOT_FOUND', message: 'session lease bound to this TaskRun no longer exists' };
  }

  // 同租户：以节点租户（task_run → runtime_instance → node）为权威，degrade 到 binding 快照。
  const tenantRow = (await db.query(
    `SELECT n.tenant_id FROM task_run t
       JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
       JOIN node n ON n.id=ri.node_id
      WHERE t.id=$1`,
    [task.id],
  )).rows[0];
  const taskTenantId = tenantRow?.tenant_id ?? binding.tenant_id;
  if (lease.tenant_id !== taskTenantId) {
    throw {
      status: 403,
      code: 'LEASE_TENANT_MISMATCH',
      message: 'session lease bound to this TaskRun belongs to another tenant',
      details: { leaseId: lease.lease_id, leaseTenantId: lease.tenant_id, taskTenantId },
    };
  }

  // 属于绑定的 session（binding 为权威，lease 必须与其一致）。
  if (lease.session_id !== binding.session_id) {
    throw {
      status: 409,
      code: 'LEASE_SESSION_MISMATCH',
      message: 'session lease bound to this TaskRun does not belong to the bound market session',
      details: { leaseId: lease.lease_id, leaseSessionId: lease.session_id, bindingSessionId: binding.session_id },
    };
  }

  // 状态 + 有效期：非 ACTIVE 拒绝；ACTIVE 但已过期（含已清扫为 EXPIRED）→ LEASE_EXPIRED。
  if (lease.status === 'REVOKED' || lease.status === 'ISSUED' || lease.status === 'OFFLINE_HALTED') {
    throw {
      status: 409,
      code: 'LEASE_NOT_ACTIVE',
      message: `session lease status ${lease.status} cannot ${attempt}`,
      details: { leaseId: lease.lease_id, leaseStatus: lease.status },
    };
  }
  if (lease.status === 'EXPIRED' || lease.expired) {
    throw {
      status: 409,
      code: 'LEASE_EXPIRED',
      message: `session lease has expired; the TaskRun must not ${attempt}`,
      details: { leaseId: lease.lease_id, leaseStatus: lease.status },
    };
  }
  if (lease.status !== 'ACTIVE') {
    throw {
      status: 409,
      code: 'LEASE_NOT_ACTIVE',
      message: `session lease status ${lease.status} cannot ${attempt}`,
      details: { leaseId: lease.lease_id, leaseStatus: lease.status },
    };
  }

  // generation：绑定时快照必须等于当前 lease 代际（普通续租不变，清扫/撤销/重签才 +1，契约 §4.2）。
  const bindingGeneration = Number(binding.lease_generation);
  const currentGeneration = Number(lease.lease_generation);
  if (!Number.isInteger(bindingGeneration) || bindingGeneration !== currentGeneration) {
    throw {
      status: 409,
      code: 'LEASE_GENERATION_STALE',
      message: `lease generation ${binding.lease_generation} is stale; current is ${lease.lease_generation}`,
      details: { leaseId: lease.lease_id, bindingGeneration: binding.lease_generation, currentGeneration: lease.lease_generation },
    };
  }
}

/**
 * C2-7（task-order C2-7 / AC-9 / AC-11）：完成与结果上报（`→ COMPLETED` / `→ AWAITING_REVIEW`）前的
 * SessionLease + generation 门禁，与 `assertRunningLeaseGate` 同风格、同锁序。
 *
 * 契约依据：docs/contracts/lease-generation.md §3.3（任务终态前复核占用）、§4.4 校验点 3
 * （complete/fail/late-report/termination evidence 回传 generation，陈旧执行者 `LEASE_GENERATION_STALE`）、
 * §5（错误码归属：LEASE_* 由 DELIV 产生，RUN/FLT 只消费/透传，不新增目标码）。
 *
 * 行为：
 * - **有 ACTIVE binding**：复核租户/session/status/有效期/generation（与 RUNNING 门禁同一实现），
 *   失败 → 409/403/404；绝不落 COMPLETED、绝不进入 AWAITING_REVIEW。
 * - **存在但非 ACTIVE 的 binding**（C2-5 清扫置 `REVOKED`，或生命周期释放置 `RELEASED`）：一律拒绝；
 *   lease 已过期/已清扫 → `LEASE_EXPIRED`，否则 → `LEASE_NOT_ACTIVE`（卡片要求「binding REVOKED → 409」）。
 * - **没有任何 binding**（C2 之前的历史任务，`session_id` 多为 NULL）：保持既有完成行为并记录一条
 *   warn，**不得凭空 400/409 破坏历史任务**；历史 COMPLETED 记录永不改写（契约 §6.3）。
 *
 * 锁序（硬约束）：调用方已锁 `task_run`，本函数再锁 `task_run_lease_binding` → `market_lease`，
 * 与 `assertRunningLeaseGate`、`lease-sweep.ts` 完全一致，避免与清扫/续租并发形成死锁环。
 */
export async function assertCompletionLeaseGate(
  db: LeaseGateDb,
  task: any,
  logger?: LeaseGateLogger,
): Promise<'ENFORCED' | 'SKIPPED_NO_BINDING'> {
  // 1) 占用关系权威：只认 ACTIVE binding；与清扫/续租的排他写串行化（共享锁延续到事务提交）。
  const binding: LeaseBindingRow | undefined = (await db.query(
    `SELECT binding_id,lease_id,tenant_id,session_id,lease_generation
       FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE' FOR SHARE`,
    [task.id],
  )).rows[0];
  if (binding) {
    await assertBoundLeaseValid(db, task, binding, 'be reported as COMPLETED');
    return 'ENFORCED';
  }

  // 2) 没有 ACTIVE binding：区分「历史从未绑定」与「占用已被收口（REVOKED/RELEASED）」。
  const settled: (LeaseBindingRow & { status: string; release_reason: string | null }) | undefined = (await db.query(
    `SELECT binding_id,lease_id,tenant_id,session_id,lease_generation,status,release_reason
       FROM task_run_lease_binding WHERE task_run_id=$1
      ORDER BY bound_at DESC, binding_id DESC LIMIT 1`,
    [task.id],
  )).rows[0];
  if (!settled) {
    logger?.warn?.(
      { taskRunId: task.id, sessionId: task.session_id ?? null, reason: 'NO_LEASE_BINDING' },
      '[lease] completion without task_run_lease_binding: historical TaskRun keeps its pre-C2 behavior (not blocked)',
    );
    return 'SKIPPED_NO_BINDING';
  }

  // 3) 占用已 REVOKED/RELEASED：先按同一锁序锁住其 lease 行，再按契约 §5 给出最精确的错误码。
  const lease = (await db.query(
    `SELECT lease_id,status,lease_generation,(expires_at <= now()) AS expired
       FROM market_lease WHERE lease_id=$1 FOR SHARE`,
    [settled.lease_id],
  )).rows[0];
  const details = {
    bindingId: settled.binding_id,
    bindingStatus: settled.status,
    releaseReason: settled.release_reason ?? null,
    leaseId: settled.lease_id,
    leaseStatus: lease?.status ?? null,
  };
  if (lease && (lease.status === 'EXPIRED' || lease.expired)) {
    throw {
      status: 409,
      code: 'LEASE_EXPIRED',
      message: 'session lease has expired; the TaskRun must not be reported as COMPLETED',
      details,
    };
  }
  throw {
    status: 409,
    code: 'LEASE_NOT_ACTIVE',
    message: `task_run_lease_binding status ${settled.status} no longer allows a successful result`,
    details,
  };
}

export function registerFleetV1(app: FastifyInstance, pool: Pool) {
  // G1-B：声明心跳端点受众（启动期与 RUNTIME_AUDIENCE_REGISTRY 比对；不一致即启动失败）。
  declareEndpointAudience(app, {
    id: 'fleet.node.heartbeat',
    method: 'POST',
    path: NODE_HEARTBEAT_PATH,
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'fleet-v1.ts',
    registrar: 'registerFleetV1',
  });
  declareEndpointAudience(app, {
    id: 'fleet.runtime-instance.heartbeat',
    method: 'POST',
    path: RUNTIME_INSTANCE_HEARTBEAT_PATH,
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'fleet-v1.ts',
    registrar: 'registerFleetV1',
  });
  // 运维可观测（task-19）：启动即打印当前强制模式；模式显式切换后，首个 /api/v1 请求再次打印，
  // 便于确认默认值没有被悄悄改回 shadow。
  let loggedLeaseMode: LeaseEnforcementMode | null = null;
  const logLeaseEnforcementMode = (log: any): void => {
    const mode = leaseEnforcementMode();
    if (loggedLeaseMode === mode) return;
    loggedLeaseMode = mode;
    const configured = process.env[LEASE_ENFORCEMENT_ENV] ?? null;
    log?.info?.(
      { enforcementMode: mode, envVar: LEASE_ENFORCEMENT_ENV, configured },
      `[lease] TaskRun SessionLease enforcement mode: ${mode}`,
    );
    const normalized = String(configured ?? '').trim().toLowerCase();
    if (mode === 'shadow') {
      log?.warn?.({ enforcementMode: mode }, '[lease] LEASE_ENFORCEMENT=shadow: binding is observed but NOT enforced (rollback path only)');
    } else if (normalized && normalized !== 'enforce') {
      log?.warn?.({ configured }, `[lease] unrecognized ${LEASE_ENFORCEMENT_ENV} value; fail-closed as enforce`);
    }
  };
  logLeaseEnforcementMode(app.log);

  /**
   * GAPC-P0-07（RUN 侧，派发前检查触发）：TaskRun create/dispatch/start 因权威 Grant 失效被拒后，
   * 以 `assignment.grant_id = 被拒 Grant` 过滤把对应 Assignment 投影置 DRAINING/accept_new_tasks=false。
   * 调用发生在事务回滚之后（使用独立连接），不改变拒绝结果；投影更新失败只记录告警，不掩盖原拒绝。
   */
  const drainAfterGrantRejection = async (
    error: any,
    target: { assignmentId?: string | null; taskRunId?: string | null },
    logger?: LeaseGateLogger,
  ): Promise<void> => {
    if (!isAssignmentGrantInvalidErrorCode(error?.code)) return;
    try {
      const row = target.assignmentId
        ? (await pool.query(
          `SELECT a.grant_id, n.tenant_id
             FROM runtime_assignments a
             JOIN runtime_instance ri ON ri.id = a.runtime_instance_id
             JOIN node n ON n.id = ri.node_id
            WHERE a.id = $1`,
          [target.assignmentId],
        )).rows[0]
        : (await pool.query(
          `SELECT a.grant_id, n.tenant_id
             FROM task_run t
             JOIN runtime_assignments a ON a.id = t.assignment_id
             JOIN runtime_instance ri ON ri.id = t.runtime_instance_id
             JOIN node n ON n.id = ri.node_id
            WHERE t.id = $1`,
          [target.taskRunId],
        )).rows[0];
      if (row?.grant_id && row?.tenant_id) {
        await drainAssignmentsForGrant(pool, {
          tenantId: String(row.tenant_id),
          grantId: String(row.grant_id),
          now: new Date(),
        });
      }
    } catch (drainError: any) {
      logger?.warn?.(
        { err: drainError?.message ?? String(drainError), ...target, causeCode: error?.code ?? null },
        'assignment DRAINING projection update failed after grant authority rejection',
      );
    }
  };

  // 统一对象级授权：节点只能写自己的运行对象；人员只能管理 SSO 租户内对象。
  // 开发模式保持既有冒烟链兼容，生产认证由全局 onRequest 提供权威身份。
  app.addHook('preHandler', async (req, reply) => {
    const path = new URL(req.url, 'http://fleet.local').pathname;
    if (!path.startsWith('/api/v1/')) return;
    logLeaseEnforcementMode(req.log);
    if (process.env.AUTH_DISABLED === 'true') return;
    const b = (req.body ?? {}) as any;
    const id = (req.params as any)?.id;
    try {
      if (req.method === 'GET' && ['/api/v1/nodes', '/api/v1/runtime-instances', '/api/v1/task-runs', '/api/v1/runtime-assignments'].includes(path)) {
        (req as any).tenantScope = tenantScope(req, (req.query as any)?.tenantId);
      } else if (path === '/api/v1/enrollment-tokens' && req.method === 'POST') {
        const tenantId = singleTenant(req, b.tenantId);
        if ((req as any).auth?.nodeId && b.nodeId !== (req as any).auth.nodeId) throw { status: 403, code: 'NODE_OBJECT_ACCESS_DENIED', message: 'node can only enroll itself' };
        if (b.nodeId) {
          const existing = await pool.query('SELECT 1 FROM node WHERE id=$1', [b.nodeId]);
          if (existing.rows[0]) {
            const node = await authorizeNode(pool, req, b.nodeId);
            if (node.tenant_id !== tenantId) throw { status: 403, code: 'TENANT_ACCESS_DENIED', message: 'enrollment tenant must match the existing node tenant' };
          }
        }
        (req as any).tenantId = tenantId;
      } else if (path === '/api/v1/nodes' && req.method === 'POST') {
        if ((req as any).auth?.nodeId && (req as any).auth.nodeId !== b.id) throw { status: 403, code: 'NODE_OBJECT_ACCESS_DENIED', message: 'node can only register itself' };
      } else if (/^\/api\/v1\/nodes\/[^/]+\/heartbeat$/.test(path)) {
        await authorizeNode(pool, req, id, { nodeOnly: true });
      } else if (path === '/api/v1/runtime-instances' && req.method === 'POST') {
        if (b.nodeId) await authorizeNode(pool, req, b.nodeId);
        if (b.id) {
          const existing = await pool.query('SELECT 1 FROM runtime_instance WHERE id=$1', [b.id]);
          if (existing.rows[0]) await authorizeInstance(pool, req, b.id);
        }
      } else if (/^\/api\/v1\/runtime-instances\/[^/]+\/heartbeat$/.test(path)) {
        await authorizeInstance(pool, req, id, { nodeOnly: true });
      } else if (/^\/api\/v1\/runtime-instances\/[^/]+\/(desired|commands)$/.test(path)) {
        requireUser(req);
        await authorizeInstance(pool, req, id);
      } else if (path === '/api/v1/task-runs' && req.method === 'POST') {
        requireUser(req);
        if (b.assignmentId) await authorizeAssignment(pool, req, b.assignmentId);
        else if (b.runtimeInstanceId) await authorizeInstance(pool, req, b.runtimeInstanceId);
      } else if (/^\/api\/v1\/task-runs\/[^/]+\/context-delivery(\/ack)?$/.test(path)) {
        await authorizeTask(pool, req, id, { nodeOnly: true });
      } else if (/^\/api\/v1\/context-snapshots\/[^/]+$/.test(path)) {
        await authorizeSnapshot(pool, req, id);
      } else if (/^\/api\/v1\/task-runs\/[^/]+\/authorization-decision$/.test(path)) {
        // GAPC-P0-07：RUN 消费 Decision 的入口；节点（本人任务）/服务/同租户用户均可提交 Decision ID。
        await authorizeTask(pool, req, id);
      } else if (/^\/api\/v1\/task-runs\/[^/]+\/(dispatch|start|complete|fail|cancel|cancelled|archive)$/.test(path)) {
        const action = path.split('/').at(-1)!;
        if (['start', 'complete', 'fail', 'cancelled'].includes(action)) await authorizeTask(pool, req, id, { nodeOnly: true });
        else if (action === 'cancel' && (req as any).auth?.serviceId) await authorizeTask(pool, req, id);
        else { requireUser(req); await authorizeTask(pool, req, id); }
      } else if (path === '/api/v1/task-definitions' && req.method === 'POST') {
        requireUser(req);
        if (b.assignmentId) await authorizeAssignment(pool, req, b.assignmentId);
      } else if (/^\/api\/v1\/task-definitions\/[^/]+\/versions$/.test(path) && req.method === 'POST') {
        requireUser(req);
        if (b.assignmentId) await authorizeAssignment(pool, req, b.assignmentId);
      } else if (/^\/api\/v1\/task-definitions\/[^/]+\/versions\/[^/]+\/assemble$/.test(path) && req.method === 'POST') {
        requireUser(req);
        const parts = path.split('/');
        const tdId = decodeURIComponent(parts[4] ?? '');
        const versionLabel = decodeURIComponent(parts[6] ?? '');
        const versionRow = await pool.query(
          'SELECT assignment_id FROM task_definition_version WHERE task_definition_id=$1 AND version_label=$2',
          [tdId, versionLabel],
        );
        if (versionRow.rows[0]?.assignment_id) await authorizeAssignment(pool, req, versionRow.rows[0].assignment_id);
      } else if (path.startsWith('/api/v1/task-definitions') && req.method === 'GET') {
        (req as any).tenantScope = tenantScope(req, (req.query as any)?.tenantId);
      } else if (path === '/api/v1/runtime-assignments' && req.method === 'POST') {
        requireUser(req);
        if (b.runtimeInstanceId) await authorizeInstance(pool, req, b.runtimeInstanceId);
      } else if (/^\/api\/v1\/runtime-assignments\/[^/]+\/heartbeat$/.test(path)) {
        await authorizeAssignment(pool, req, id, { nodeOnly: true });
      }
    } catch (e: any) {
      return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'authorization failed');
    }
  });

  // ==================== Task Definition（ACX-RUN-TD-02）====================
  registerTaskDefinitionRoutes(app, pool);

  // ==================== Node ====================
  // 签发 enrollment token（一次性、带有效期）
  app.post('/api/v1/enrollment-tokens', async (req, reply) => {
    const b = req.body as any;
    const tenantId = process.env.AUTH_DISABLED === 'true' ? (b.tenantId ?? 'default') : (req as any).tenantId;
    // 唯一性：同一节点仅保留一个有效 token——作废旧未使用的 token
    if (b.nodeId) {
      await pool.query("UPDATE enrollment_tokens SET expires_at=now() WHERE node_id=$1 AND used=false", [b.nodeId]);
    }
    // 密码学强度随机（2^128 空间，几乎不可能碰撞）+ DB 主键唯一约束兜底
    const token = 'enr.' + randomBytes(16).toString('hex');
    const ttlSeconds = b.ttlSeconds ?? 3600;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await pool.query(
      'INSERT INTO enrollment_tokens (token, tenant_id, node_id, expires_at) VALUES ($1,$2,$3,$4) RETURNING *',
      [token, tenantId, b.nodeId ?? null, expiresAt],
    );
    return { token, expiresAt };
  });

  // 证书身份只从 TLS socket 提取；请求体不能绑定或轮换证书。
  app.post('/api/v1/nodes', async (req, reply) => {
    const b = req.body as any;
    const certificateFingerprint = clientCertificateFingerprint(req as unknown as { raw?: { socket?: unknown }; headers?: Record<string, string | string[] | undefined> });
    if (process.env.MTLS_REQUIRE_CLIENT_CERT === 'true' && !certificateFingerprint) return fail(reply, 401, 'CLIENT_CERTIFICATE_REQUIRED', 'verified client certificate is required');
    if (!b.id) return fail(reply, 400, 'NODE_ID_REQUIRED', 'id is required');
    if (!b.enrollmentToken) return fail(reply, 401, 'ENROLLMENT_TOKEN_REQUIRED', 'enrollment token is required');
    const t = await pool.query('SELECT * FROM enrollment_tokens WHERE token=$1', [b.enrollmentToken]);
    if (!t.rows[0]) return fail(reply, 401, 'INVALID_ENROLLMENT_TOKEN', 'enrollment token not found');
    const token = t.rows[0];
    if (token.node_id && token.node_id !== b.id) return fail(reply, 401, 'TOKEN_NODE_MISMATCH', 'enrollment token is bound to another node');
    // 幂等重注册只允许同一节点 + 同一证书；换证书必须签发新的一次性 token。
    if (token.used && token.node_id !== b.id) return fail(reply, 401, 'TOKEN_USED', 'enrollment token already used by another node');
    if (new Date(token.expires_at).getTime() < Date.now()) return fail(reply, 401, 'TOKEN_EXPIRED', 'enrollment token expired');
    const existing = await pool.query('SELECT certificate_fingerprint FROM node WHERE id=$1', [b.id]);
    if (token.used && existing.rows[0]?.certificate_fingerprint !== certificateFingerprint) {
      return fail(reply, 403, 'CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN', 'certificate rotation requires a new enrollment token');
    }
    await pool.query('UPDATE enrollment_tokens SET used=true, node_id=$2 WHERE token=$1', [b.enrollmentToken, b.id]);
    const { rows } = await pool.query(
      `INSERT INTO node (id, name, tenant_id, certificate_fingerprint, enrollment_status)
       VALUES ($1,$2,$3,$4,'enrolled')
       ON CONFLICT (id) DO UPDATE SET last_seen=now(), certificate_fingerprint=EXCLUDED.certificate_fingerprint,
         name=EXCLUDED.name, tenant_id=EXCLUDED.tenant_id, enrollment_status='enrolled'
       RETURNING *`,
      [b.id, b.name ?? null, token.tenant_id, certificateFingerprint],
    );
    return rows[0];
  });
  // P1-E3-08：node-agent 的启动恢复依赖本端点的身份收敛语义：node 身份只返回本节点，
  // 证书指纹 → 节点的映射由全局 onRequest（index.ts）完成；不要改成按租户返回全部节点。
  app.get('/api/v1/nodes', async (req) => {
    const requested = (req.query as any).tenantId as string | undefined;
    const scope = (req as any).tenantScope ?? (requested ? [requested] : []);
    const args: unknown[] = [];
    let sql = 'SELECT * FROM node WHERE 1=1';
    if ((req as any).auth?.nodeId) { args.push((req as any).auth.nodeId); sql += ` AND id = $${args.length}`; }
    else if (scope.length) { args.push(scope); sql += ` AND tenant_id = ANY($${args.length})`; }
    sql += ' ORDER BY id LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return { items: rows, nextCursor: null };
  });
  app.post(NODE_HEARTBEAT_PATH, async (req, reply) => {
    const { id } = req.params as any;
    const b = (req.body ?? {}) as any;
    // P1-7：心跳是运行侧操作。RIT 存在时验证并交叉校验 nodeId；无 RIT 按 RUNTIME_IDENTITY_MODE
    // 处理（默认 shadow 兼容 P0 节点；enforce 下 401 RUNTIME_IDENTITY_REQUIRED）。
    const runtimeAuthorization = await authorizeRuntimeOperation(req as any, {
      db: pool,
      audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
      action: 'runtime.node.heartbeat',
      resource: `node:${String(id)}`,
      requireIdentity: true,
      requestId: typeof (req as any).id === 'string' ? (req as any).id : null,
    });
    attachRuntimeIdentityToRequest(req as any, runtimeAuthorization);
    if (!runtimeAuthorization.allowed) {
      const failure = runtimeAuthorization.error!;
      return reply.code(failure.status).send({ error: { code: failure.code, message: failure.message, ...(failure.details ? { details: failure.details } : {}) } });
    }
    if (runtimeAuthorization.identity?.nodeId && runtimeAuthorization.identity.nodeId !== id) {
      return fail(reply, 409, 'RUNTIME_DELEGATION_MISMATCH', 'runtime identity node does not match the heartbeat target', {
        tokenNodeId: runtimeAuthorization.identity.nodeId, targetNodeId: id,
      });
    }
    // P0-5b：capabilities 是 additive 字段；旧节点不发送时保持既有心跳语义（不清空历史记录）。
    // 只接受数组；非数组/非法项被规范化丢弃（未知能力名保留，gate 只识别已知名）。
    const capabilities = normalizeNodeCapabilities(b.capabilities);
    const { rows } = capabilities === null
      ? await pool.query('UPDATE node SET last_seen=now() WHERE id=$1 RETURNING *', [id])
      : await pool.query(
        'UPDATE node SET last_seen=now(), capabilities=$2::jsonb WHERE id=$1 RETURNING *',
        [id, JSON.stringify(capabilities)],
      );
    if (!rows[0]) return fail(reply, 404, 'NODE_NOT_FOUND', 'node not found');
    // P1-7：RIT 路径写运行侧审计（六字段；心跳无会话 → session/task/grant 为 null）。DB 不可用即 fail-closed。
    if (runtimeAuthorization.identity) {
      try {
        await recordRuntimeAuditEvent(pool, {
          runtimeActor: runtimeAuthorization.runtimeActor!,
          action: 'runtime.node.heartbeat',
          resource: `node:${id}`,
          outcome: 'PERMIT',
          reasonCode: 'HEARTBEAT_ACCEPTED',
          requestId: typeof (req as any).id === 'string' ? (req as any).id : null,
          details: { capabilityCount: Array.isArray(capabilities) ? capabilities.length : null },
        });
      } catch {
        return reply.code(503).send({ error: { code: 'RUNTIME_AUDIT_UNAVAILABLE', message: 'runtime audit persistence failed; heartbeat rejected', requestId: (req as any).id ?? null } });
      }
    }
    return rows[0];
  });

  // ==================== RuntimeInstance ====================
  app.post('/api/v1/runtime-instances', async (req, reply) => {
    const b = req.body as any;
    if (!b.id || !b.nodeId) return fail(reply, 400, 'INSTANCE_FIELDS_REQUIRED', 'id/nodeId are required');
    let contextKey: { publicKey: string; keyId: string } | null = null;
    if (b.contextPublicKey !== undefined || b.contextKeyId !== undefined) {
      try { contextKey = validateContextPublicKey(b.contextPublicKey, b.contextKeyId); }
      catch (e: any) { return fail(reply, 422, 'CONTEXT_DELIVERY_KEY_INVALID', e.message); }
    }
    const { rows } = await pool.query(
      `INSERT INTO runtime_instance (id,node_id,runtime_type,runtime_version,context_public_key,context_key_id)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET runtime_type=EXCLUDED.runtime_type,runtime_version=EXCLUDED.runtime_version,
         context_public_key=COALESCE(EXCLUDED.context_public_key,runtime_instance.context_public_key),
         context_key_id=COALESCE(EXCLUDED.context_key_id,runtime_instance.context_key_id)
       RETURNING *`,
      [b.id, b.nodeId, b.runtimeType ?? 'dsh', b.runtimeVersion ?? null, contextKey?.publicKey ?? null, contextKey?.keyId ?? null],
    );
    return rows[0];
  });
  app.get('/api/v1/runtime-instances', async (req) => {
    const requested = (req.query as any).tenantId as string | undefined;
    const scope = (req as any).tenantScope ?? (requested ? [requested] : []);
    const args: unknown[] = [];
    let sql = `SELECT ri.*, pr.artifact_id AS desired_artifact_id, pr.content_digest AS desired_content_digest,
       (ri.desired_release_id IS NOT NULL AND (
         ri.observed_artifact_id IS DISTINCT FROM pr.artifact_id OR
         ri.observed_digest IS DISTINCT FROM pr.content_digest
       )) AS drift
       FROM runtime_instance ri
       JOIN node n ON n.id=ri.node_id
       LEFT JOIN package_release pr ON pr.id = ri.desired_release_id WHERE 1=1`;
    if ((req as any).auth?.nodeId) { args.push((req as any).auth.nodeId); sql += ` AND ri.node_id = $${args.length}`; }
    else if (scope.length) { args.push(scope); sql += ` AND n.tenant_id = ANY($${args.length})`; }
    sql += ' ORDER BY ri.id LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return { items: rows, nextCursor: null };
  });

  // 心跳 + 上报 ObservedState
  app.post(RUNTIME_INSTANCE_HEARTBEAT_PATH, async (req, reply) => {
    const { id } = req.params as any;
    const b = req.body as any;
    // P1-7：同节点心跳——运行侧操作优先使用 RIT；RIT 的 nodeId 必须拥有实例归属。
    const runtimeAuthorization = await authorizeRuntimeOperation(req as any, {
      db: pool,
      audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
      action: 'runtime.instance.heartbeat',
      resource: `runtime-instance:${String(id)}`,
      requireIdentity: true,
      requestId: typeof (req as any).id === 'string' ? (req as any).id : null,
    });
    attachRuntimeIdentityToRequest(req as any, runtimeAuthorization);
    if (!runtimeAuthorization.allowed) {
      const failure = runtimeAuthorization.error!;
      return reply.code(failure.status).send({ error: { code: failure.code, message: failure.message, ...(failure.details ? { details: failure.details } : {}) } });
    }
    if (runtimeAuthorization.identity?.nodeId) {
      const owner = await pool.query('SELECT node_id FROM runtime_instance WHERE id=$1', [id]);
      const ownerNodeId = owner.rows[0] ? String(owner.rows[0].node_id) : null;
      if (ownerNodeId && ownerNodeId !== runtimeAuthorization.identity.nodeId) {
        return fail(reply, 409, 'RUNTIME_DELEGATION_MISMATCH', 'runtime identity node does not own the runtime instance', {
          tokenNodeId: runtimeAuthorization.identity.nodeId, instanceNodeId: ownerNodeId, instanceId: id,
        });
      }
    }
    const { rows } = await pool.query(
      'UPDATE runtime_instance SET observed_artifact_id=$2, observed_digest=$3, status=$4, accept_new_tasks=$5, last_heartbeat=now() WHERE id=$1 RETURNING *',
      [id, b.observedArtifactId ?? null, b.observedDigest ?? null, b.status ?? 'ready', b.acceptNewTasks ?? false],
    );
    if (!rows[0]) return fail(reply, 404, 'INSTANCE_NOT_FOUND', 'instance not found');
    // GAPC-P0-07（fleet 报告/同步触发）：实例心跳按该实例下 Assignment 的 grant_id 对账权威 Grant，
    // 权威 Grant 不再有效 ACTIVE 时把对应 Assignment 投影置 DRAINING/accept_new_tasks=false（不写 Grant）。
    try {
      await reconcileAssignmentsForInstance(pool, { runtimeInstanceId: id, now: new Date() });
    } catch (error: any) {
      req.log?.warn?.(
        { err: error?.message ?? String(error), runtimeInstanceId: id },
        'fleet grant reconciliation failed during instance heartbeat; pre-dispatch checks remain fail-closed',
      );
    }
    if (runtimeAuthorization.identity) {
      try {
        await recordRuntimeAuditEvent(pool, {
          runtimeActor: runtimeAuthorization.runtimeActor!,
          action: 'runtime.instance.heartbeat',
          resource: `runtime-instance:${id}`,
          outcome: 'PERMIT',
          reasonCode: 'HEARTBEAT_ACCEPTED',
          requestId: typeof (req as any).id === 'string' ? (req as any).id : null,
          details: { status: b.status ?? 'ready', acceptNewTasks: b.acceptNewTasks ?? false },
        });
      } catch {
        return reply.code(503).send({ error: { code: 'RUNTIME_AUDIT_UNAVAILABLE', message: 'runtime audit persistence failed; heartbeat rejected', requestId: (req as any).id ?? null } });
      }
    }
    return rows[0];
  });

  // 设置 DesiredState（目标 PackageRelease + 是否接新任务）
  // B12：与 Assignment 共用可部署白名单；未知字段（如 releaseId）必须 400，不得静默忽略。
  app.put('/api/v1/runtime-instances/:id/desired', async (req, reply) => {
    const { id } = req.params as any;
    const b = (req.body ?? {}) as any;
    if (b === null || typeof b !== 'object' || Array.isArray(b)) {
      return fail(reply, 400, 'DESIRED_STATE_INVALID', 'request body must be an object');
    }
    const allowed = new Set(['desiredReleaseId', 'acceptNewTasks']);
    const unknown = Object.keys(b).filter((key) => !allowed.has(key));
    if (unknown.length) {
      return fail(reply, 400, 'DESIRED_STATE_UNKNOWN_FIELD', `unknown field(s): ${unknown.join(', ')}`);
    }
    if (b.desiredReleaseId) {
      const target = await pool.query('SELECT id, status FROM package_release WHERE id=$1', [b.desiredReleaseId]);
      if (!target.rows[0]) return fail(reply, 404, 'RELEASE_NOT_FOUND', 'package release not found');
      if (!DEPLOYABLE_RELEASE_STATUSES.includes(target.rows[0].status)) {
        return fail(reply, 409, 'RELEASE_NOT_DEPLOYABLE', 'package release is not approved for deployment');
      }
    }
    const { rows } = await pool.query(
      'UPDATE runtime_instance SET desired_release_id=$2, accept_new_tasks=$3, updated_at=now() WHERE id=$1 RETURNING *',
      [id, b.desiredReleaseId ?? null, b.acceptNewTasks ?? false],
    );
    if (!rows[0]) return fail(reply, 404, 'INSTANCE_NOT_FOUND', 'instance not found');
    return rows[0];
  });

  // 控制命令（白名单；命令带 commandId/签发/有效期/签名由节点验签后执行）
  app.post('/api/v1/runtime-instances/:id/commands', async (req, reply) => {
    const { id } = req.params as any;
    const b = req.body as any;
    if (!WHITELIST.includes(b.type)) return fail(reply, 400, 'UNSUPPORTED_COMMAND', 'command type not whitelisted');
    const commandId = b.commandId ?? `cmd.${Date.now()}`;
    return { commandId, instanceId: id, type: b.type, status: 'queued', issuedAt: new Date().toISOString() };
  });

  // ==================== RuntimeAssignment 权威解析 ====================
  async function loadAssignment(id: string, db: any = pool): Promise<any> {
    const { rows } = await db.query(
      `SELECT a.*, ri.runtime_type AS instance_runtime_type, ri.runtime_version AS instance_runtime_version,
         ri.status AS instance_status, ri.accept_new_tasks AS instance_accept_new_tasks,
         ri.context_public_key, ri.context_key_id,
         pr.status AS release_status, pr.artifact_id, pr.content_digest,
         ba.role_package_id, ba.runtime_type AS artifact_runtime_type, ba.runtime_version AS artifact_runtime_version,
         ba.content_digest AS artifact_content_digest,
         rp.assets, rp.policies, rp.content_digest AS role_package_content_digest,
         n.tenant_id AS node_tenant_id
       FROM runtime_assignments a
       JOIN runtime_instance ri ON ri.id=a.runtime_instance_id
       JOIN node n ON n.id=ri.node_id
       JOIN package_release pr ON pr.id=a.desired_release_id
       JOIN build_artifact ba ON ba.id=pr.artifact_id
       JOIN role_package rp ON rp.id=ba.role_package_id
       WHERE a.id=$1`,
      [id],
    );
    return rows[0] ?? null;
  }

  function assertAssignmentReady(a: any, expectedReleaseId?: string): void {
    if (!a) throw { status: 404, code: 'ASSIGNMENT_NOT_FOUND', message: 'runtime assignment not found' };
    // GAPC-P0-06 / R11：旧无 grant_id 行或快照不完整的行不得被新 TaskRun/调度当成已授权。
    assertAssignmentGrantSnapshotComplete(a, 'TaskRun creation/dispatch');
    if (a.release_id !== a.desired_release_id || a.release_content_digest !== a.content_digest) {
      throw {
        status: 409,
        code: 'ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH',
        message: 'assignment Grant snapshot release/digest does not match the Assignment projection',
        details: { assignmentId: a.id },
      };
    }
    if (!DEPLOYABLE_RELEASE_STATUSES.includes(a.release_status)) {
      throw { status: 409, code: 'ASSIGNMENT_RELEASE_NOT_DEPLOYABLE', message: `release ${a.desired_release_id} is not deployable` };
    }
    if (expectedReleaseId && a.desired_release_id !== expectedReleaseId) {
      throw { status: 409, code: 'TASK_RELEASE_NO_LONGER_DESIRED', message: 'TaskRun fixed Release is no longer the Assignment desired Release' };
    }
    const observedMatches = a.observed_artifact_id === a.artifact_id
      && a.observed_digest === a.content_digest
      && a.observed_digest === a.release_content_digest;
    if (!assignmentStateAcceptsNewTasks(a.state) || !observedMatches || !a.accept_new_tasks || !a.observed_accept_new_tasks) {
      throw { status: 409, code: 'ASSIGNMENT_NOT_READY', message: `assignment ${a.id} is not ready to accept tasks` };
    }
    if (a.instance_status !== 'ready' || !a.instance_accept_new_tasks) {
      throw { status: 409, code: 'INSTANCE_NOT_READY', message: `runtime instance ${a.runtime_instance_id} is not ready to accept tasks` };
    }
  }

  // ==================== TaskRun ====================
  app.post('/api/v1/task-runs', async (req, reply) => {
    const b = req.body as any;
    if (b.input === undefined || b.input === null) return fail(reply, 400, 'TASK_INPUT_REQUIRED', 'input is required');
    // PR-A Phase 2（OD-01 双端守卫）：当控制面 DAG 开关开启时，POST /api/v1/task-runs 同步 fail-closed 拦截 input.__dagPlan。
    // Flag OFF 时保持既有行为不变（仍由 node-agent 节点侧无条件拦截 DAG_INPUT_DAGPLAN_FORBIDDEN）。
    if (isDagControlPlaneEnabled() && hasForbiddenInputDagPlan(b.input)) {
      await pool.query(
        'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,false)',
        [String((req as any).auth?.userId ?? 'anonymous'), 'task-run:create', 'run.task.create', JSON.stringify({ reason: 'DAG_INPUT_DAGPLAN_FORBIDDEN' })],
      ).catch(() => {});
      return fail(reply, 400, 'DAG_INPUT_DAGPLAN_FORBIDDEN', 'input.__dagPlan injection is forbidden (OD-01)');
    }
    // C2-1：新任务必须绑定 SessionLease（marketSessionId 或 sessionId 别名）。
    const bindingEnforced = leaseBindingEnforced();
    const requestedLeaseId = typeof b.leaseId === 'string' && b.leaseId.trim() ? b.leaseId.trim() : null;
    const requestedSessionId = typeof b.marketSessionId === 'string' && b.marketSessionId.trim()
      ? b.marketSessionId.trim()
      : typeof b.sessionId === 'string' && b.sessionId.trim() ? b.sessionId.trim() : null;
    if (bindingEnforced && (!requestedLeaseId || !requestedSessionId)) {
      return fail(reply, 400, 'TASK_LEASE_BINDING_REQUIRED', 'leaseId and marketSessionId are required to create a TaskRun bound to a SessionLease');
    }
    if (!bindingEnforced && (requestedLeaseId || requestedSessionId)) {
      // shadow 只观测、不写未校验的占用（契约 §6.5：先 shadow 观察历史调用，再切 enforce）。
      req.log?.warn?.(
        { leaseId: requestedLeaseId, marketSessionId: requestedSessionId, taskRunId: b.id ?? null, enforcement: 'shadow' },
        'LEASE_ENFORCEMENT=shadow: lease binding fields observed but not enforced',
      );
    }
    let assignmentId = b.assignmentId as string | undefined;
    if (!assignmentId && b.runtimeInstanceId) {
      const candidates = await pool.query('SELECT id FROM runtime_assignments WHERE runtime_instance_id=$1 ORDER BY id', [b.runtimeInstanceId]);
      if (candidates.rows.length !== 1) {
        return fail(reply, 409, 'ASSIGNMENT_REQUIRED', candidates.rows.length
          ? 'runtimeInstanceId has multiple Assignments; assignmentId is required'
          : 'create and converge an Assignment before creating a TaskRun');
      }
      assignmentId = candidates.rows[0].id;
    }
    if (!assignmentId) return fail(reply, 400, 'ASSIGNMENT_REQUIRED', 'assignmentId is required');

    const client = await pool.connect();
    let inTx = false;
    try {
      const a = await loadAssignment(assignmentId, client);
      if (!a) return fail(reply, 404, 'ASSIGNMENT_NOT_FOUND', 'runtime assignment not found');
      assertAssignmentReady(a);
      const assignmentTenantId = String(a.node_tenant_id ?? a.tenant_id ?? '').trim();
      if (b.packageReleaseId && b.packageReleaseId !== a.desired_release_id) {
        return fail(reply, 409, 'TASK_RELEASE_MISMATCH', 'TaskRun Release must be derived from the Assignment');
      }
      if (b.rolePackageId && b.rolePackageId !== a.role_package_id) {
        return fail(reply, 409, 'TASK_ROLE_PACKAGE_MISMATCH', 'TaskRun RolePackage must be derived from the Assignment Artifact');
      }
      // GAPC-P0-06：先于 Task Definition 门禁当次回读权威 Grant；撤权/过期即使未跑心跳也不进入后续创建流程。
      await assertAssignmentGrantAuthoritativeForTask(client, a, assignmentTenantId, new Date());
      // ACX-RUN-TD-02：未装配/缺 Task Definition Version → 失败关闭；装配后 TaskRun 固定当次事实。
      const taskDefinitionVersionId = typeof b.taskDefinitionVersionId === 'string' && b.taskDefinitionVersionId.trim()
        ? b.taskDefinitionVersionId.trim()
        : null;
      const taskDefinition = await requireAssembledTaskDefinitionForTaskRun(client, {
        taskDefinitionVersionId,
        assignmentId,
        assignment: a,
      });

      const id = typeof b.id === 'string' && b.id.startsWith('run.') ? b.id : `run.${Date.now()}`;
      const snapshotId = `ctx.${id}`;
      // TC-RUN-03：输出目标在派发时冻结（来源订阅/模板决定），结果投递闸门据此判定。
      if (b.outputTarget !== undefined && b.outputTarget !== null && (typeof b.outputTarget !== 'object' || Array.isArray(b.outputTarget))) {
        return fail(reply, 400, 'OUTPUT_TARGET_INVALID', 'outputTarget must be an object');
      }
      const outputTarget = b.outputTarget ? normalizeOutputTarget(b.outputTarget) : null;
      const contextInput = b.contextComposition ?? {};
      let principal = contextInput.principal ?? { roles: ['admin'], scopes: [] };
      if (process.env.AUTH_DISABLED !== 'true') {
        const userId = (req as any).auth?.userId;
        const roleRows = await client.query('SELECT role FROM role_assignment WHERE user_id=$1', [userId]);
        const roles = roleRows.rows.map((row: any) => row.role);
        const scopeRows = await client.query(`SELECT DISTINCT data_scope FROM policy WHERE effect='allow' AND data_scope IS NOT NULL AND (subject=$1 OR subject=ANY($2))`, [userId, roles]);
        principal = { userId, tenantId: assignmentTenantId, roles, scopes: scopeRows.rows.map((row: any) => row.data_scope).filter(Boolean) };
      }
      const stableAssets = (a.assets?.contexts ?? []).map((reference: any) => ({
        versionId: typeof reference === 'string' ? reference : reference.versionId,
        section: typeof reference === 'object' && ['enterprise', 'domain', 'role'].includes(reference.section) ? reference.section : 'role',
      }));
      const legacyWorkRefs = b.context ?? b.contextRefs ?? [];
      const additionalWorkContextRefs = Array.isArray(legacyWorkRefs) ? legacyWorkRefs : Object.keys(legacyWorkRefs).length ? [legacyWorkRefs] : [];
      const composed = await composeGovernedContext(client, {
        ...contextInput, principal, stableAssets, additionalWorkContextRefs,
        tokenBudget: contextInput.tokenBudget ?? 8192,
      });
      if (composed.status !== 'passed') throw { status: 409, code: 'TASK_CONTEXT_OVER_BUDGET', message: 'stable context exceeds the TaskRun token budget; no task was created' };
      const runtimeContextHash = digestContent({
        assignmentId, packageReleaseId: a.desired_release_id, artifactId: a.artifact_id,
        contentDigest: a.content_digest, runtimeType: a.artifact_runtime_type,
        runtimeVersion: a.artifact_runtime_version ?? a.instance_runtime_version,
        policies: a.policies ?? {}, contextHash: composed.contextHash,
      });
      const deliveryRequired = composed.injected.length > 0;
      if (deliveryRequired && (!a.context_public_key || !a.context_key_id)) {
        throw { status: 409, code: 'CONTEXT_DELIVERY_KEY_REQUIRED', message: 'target runtime instance must register an X25519 context delivery key' };
      }
      const deliveryExpiresAt = deliveryRequired
        ? new Date(Math.min(Date.now() + 300_000, composed.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY))
        : null;
      const binding = deliveryExpiresAt ? {
        taskId: id, assignmentId, snapshotId, runtimeContextHash, expiresAt: deliveryExpiresAt.toISOString(),
      } : null;
      const envelope = binding ? sealContextDelivery({
        schemaVersion: 1, ...binding, contexts: composed.injected,
      }, a.context_public_key, a.context_key_id, binding) : null;
      await client.query('BEGIN');
      inTx = true;
      // GAPC-P0-06：TaskRun 创建前当次回读权威 Grant 行，不依赖上次心跳的 ready 投影；
      // 撤权/过期后即使下一次心跳未跑，也在同一事务内拒绝（0 新行）。
      await assertAssignmentGrantAuthoritativeForTask(client, a, assignmentTenantId, new Date());
      // C2-1：绑定校验与 binding 写入必须与 task_run 创建同一事务（lease 行加共享锁，防并发撤销/重签）。
      let leaseBinding: LeaseBindingTarget | null = null;
      if (bindingEnforced && requestedLeaseId && requestedSessionId) {
        leaseBinding = await resolveLeaseBindingTarget(client, requestedLeaseId, requestedSessionId, assignmentTenantId);
      }
      await client.query(
        `INSERT INTO task_run
         (id,runtime_instance_id,assignment_id,package_release_id,role_package_id,artifact_id,
          runtime_type,runtime_version,input,status,context_delivery_required,output_target,session_id,
          task_definition_version_id,role_package_release_digest,role_package_digest,artifact_digest,
          policy_snapshot_digest,authorization_snapshot_digest,assembly_digest)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PENDING',$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [id, a.runtime_instance_id, assignmentId, a.desired_release_id, a.role_package_id, a.artifact_id,
          a.artifact_runtime_type, a.artifact_runtime_version ?? a.instance_runtime_version, b.input, deliveryRequired,
          outputTarget ? JSON.stringify(outputTarget) : null, leaseBinding?.sessionId ?? null,
          taskDefinition.id, taskDefinition.role_package_release_digest, taskDefinition.role_package_digest,
          taskDefinition.artifact_digest, taskDefinition.policy_snapshot_digest,
          taskDefinition.authorization_snapshot_digest, taskDefinition.assembly_digest],
      );
      if (leaseBinding) {
        // 占用关系权威：binding 的 lease_generation 是创建时的快照，不随续租变化（契约 §3.1/§4.2）。
        await client.query(
          `INSERT INTO task_run_lease_binding
           (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status)
           VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE')`,
          [`trlb.${randomUUID()}`, id, leaseBinding.leaseId, assignmentTenantId, leaseBinding.sessionId, leaseBinding.leaseGeneration],
        );
      }
      await client.query(
        `INSERT INTO context_snapshots
         (id,task_run_id,stable_asset_versions,work_context_refs,runtime_context_hash,principal,provider_ids,source_refs,manifest,status,token_budget,estimated_tokens,injected_tokens,denied_count,trimmed_count,conflict_count,stable_tokens,observed_at,expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'passed',$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [snapshotId, id, JSON.stringify(composed.stableAssetVersions), JSON.stringify(composed.workContextRefs), runtimeContextHash,
          composed.principal, JSON.stringify(composed.providerIds), JSON.stringify(composed.sourceRefs), JSON.stringify(composed.manifest),
          composed.tokenBudget, composed.estimatedTokens, composed.injectedTokens, composed.deniedCount, composed.trimmedCount,
          composed.conflictCount, composed.stableTokens, composed.observedAt, composed.expiresAt],
      );
      if (binding && envelope && deliveryExpiresAt) {
        await client.query(
          `INSERT INTO task_context_deliveries
           (task_run_id,assignment_id,context_snapshot_id,runtime_context_hash,key_id,envelope,expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [id, assignmentId, snapshotId, runtimeContextHash, a.context_key_id, JSON.stringify(envelope), deliveryExpiresAt],
        );
      }
      const { rows } = await client.query('UPDATE task_run SET context_snapshot_id=$2 WHERE id=$1 RETURNING *', [id, snapshotId]);
      await client.query('COMMIT');
      inTx = false;
      return rows[0];
    } catch (e: any) {
      if (inTx) await client.query('ROLLBACK').catch(() => {});
      inTx = false;
      await drainAfterGrantRejection(e, { assignmentId }, req.log);
      return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'error', e.details);
    } finally {
      client.release();
    }
  });
  app.get('/api/v1/task-runs', async (req) => {
    const { runtimeInstanceId, assignmentId, status } = req.query as any;
    const requested = (req.query as any).tenantId as string | undefined;
    const scope = (req as any).tenantScope ?? (requested ? [requested] : []);
    const args: unknown[] = [];
    // PR-A Phase 1（OD-01 A / OD-06 A）：只读 LEFT JOIN task_definition_version，
    // 零写库/零 DB Migration，校验 ASSEMBLED + assembly_digest 后投递可信冻结 task_spec 信封。
    let sql = `SELECT t.*,
      n.tenant_id AS _node_tenant_id,
      td.id AS _td_id,
      td.task_definition_id AS _td_task_definition_id,
      td.version_label AS _td_version_label,
      td.tenant_id AS _td_tenant_id,
      td.status AS _td_status,
      td.assignment_id AS _td_assignment_id,
      td.runtime_instance_id AS _td_runtime_instance_id,
      td.role_id AS _td_role_id,
      td.role_package_release_id AS _td_role_package_release_id,
      td.role_package_release_digest AS _td_role_package_release_digest,
      td.role_package_id AS _td_role_package_id,
      td.role_package_digest AS _td_role_package_digest,
      td.artifact_id AS _td_artifact_id,
      td.artifact_digest AS _td_artifact_digest,
      td.resource_binding AS _td_resource_binding,
      td.policy_snapshot AS _td_policy_snapshot,
      td.policy_snapshot_digest AS _td_policy_snapshot_digest,
      td.authorization_snapshot AS _td_authorization_snapshot,
      td.authorization_snapshot_digest AS _td_authorization_snapshot_digest,
      td.release_reference AS _td_release_reference,
      td.task_spec AS _td_task_spec,
      td.assembly_digest AS _td_assembly_digest
      FROM task_run t
      JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
      JOIN node n ON n.id=ri.node_id
      LEFT JOIN task_definition_version td ON td.id=t.task_definition_version_id
      WHERE 1=1`;
    if ((req as any).auth?.nodeId) { args.push((req as any).auth.nodeId); sql += ` AND ri.node_id = $${args.length}`; }
    else if (scope.length) { args.push(scope); sql += ` AND n.tenant_id = ANY($${args.length})`; }
    if (runtimeInstanceId) { args.push(runtimeInstanceId); sql += ` AND t.runtime_instance_id = $${args.length}`; }
    if (assignmentId) { args.push(assignmentId); sql += ` AND t.assignment_id = $${args.length}`; }
    if (status) { args.push(status); sql += ` AND t.status = $${args.length}`; }
    sql += ' ORDER BY t.created_at DESC LIMIT 200';
    const { rows } = await pool.query(sql, args);
    const items = rows.map((row: any) => {
      const {
        _node_tenant_id,
        _td_id,
        _td_task_definition_id,
        _td_version_label,
        _td_tenant_id,
        _td_status,
        _td_assignment_id,
        _td_runtime_instance_id,
        _td_role_id,
        _td_role_package_release_id,
        _td_role_package_release_digest,
        _td_role_package_id,
        _td_role_package_digest,
        _td_artifact_id,
        _td_artifact_digest,
        _td_resource_binding,
        _td_policy_snapshot,
        _td_policy_snapshot_digest,
        _td_authorization_snapshot,
        _td_authorization_snapshot_digest,
        _td_release_reference,
        _td_task_spec,
        _td_assembly_digest,
        ...taskRow
      } = row;
      const tdRow = _td_id
        ? {
          id: _td_id,
          task_definition_id: _td_task_definition_id,
          version_label: _td_version_label,
          tenant_id: _td_tenant_id,
          status: _td_status,
          assignment_id: _td_assignment_id,
          runtime_instance_id: _td_runtime_instance_id,
          role_id: _td_role_id,
          role_package_release_id: _td_role_package_release_id,
          role_package_release_digest: _td_role_package_release_digest,
          role_package_id: _td_role_package_id,
          role_package_digest: _td_role_package_digest,
          artifact_id: _td_artifact_id,
          artifact_digest: _td_artifact_digest,
          resource_binding: _td_resource_binding,
          policy_snapshot: _td_policy_snapshot,
          policy_snapshot_digest: _td_policy_snapshot_digest,
          authorization_snapshot: _td_authorization_snapshot,
          authorization_snapshot_digest: _td_authorization_snapshot_digest,
          release_reference: _td_release_reference,
          task_spec: _td_task_spec,
          assembly_digest: _td_assembly_digest,
        }
        : null;
      const projected = projectFrozenTaskSpecForTaskRun(taskRow, tdRow, _node_tenant_id);
      const triggerMeta = getRecordedDagTriggerMeta(taskRow.id);
      // PR-A Phase 2（Obs 3 防御收口）：unverified / 租户不匹配时严禁透出 task_definition_id 或 task_spec。
      const safeProjected = projected.frozen_task_spec_verified === false
        ? { ...projected, task_definition_id: null }
        : projected;
      return {
        ...taskRow,
        ...safeProjected,
        ...(triggerMeta ? { dag_trigger_meta: triggerMeta } : {}),
      };
    });
    return { items, nextCursor: null };
  });
  async function deliverContext(req: any, reply: any, acknowledge: boolean) {
    const body = req.body as any;
    if (!body?.runtimeInstanceId || typeof body.leaseId !== 'string' || !/^[\w.:-]{8,200}$/.test(body.leaseId)) {
      return fail(reply, 400, 'CONTEXT_DELIVERY_FIELDS_REQUIRED', 'runtimeInstanceId and a valid leaseId are required');
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT d.*,t.runtime_instance_id,t.status AS task_status,ri.node_id
         FROM task_context_deliveries d
         JOIN task_run t ON t.id=d.task_run_id
         JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
         WHERE d.task_run_id=$1 FOR UPDATE`,
        [req.params.id],
      );
      const delivery = rows[0];
      if (!delivery) throw { status: 404, code: 'CONTEXT_DELIVERY_NOT_FOUND', message: 'context delivery not found' };
      if (delivery.runtime_instance_id !== body.runtimeInstanceId) throw { status: 403, code: 'CONTEXT_DELIVERY_INSTANCE_MISMATCH', message: 'task belongs to another runtime instance' };
      if (process.env.AUTH_DISABLED !== 'true' && (!req.auth?.nodeId || req.auth.nodeId !== delivery.node_id)) {
        throw { status: 403, code: 'CONTEXT_DELIVERY_NODE_MISMATCH', message: 'verified node identity does not own this runtime instance' };
      }
      if (!['DISPATCHING', 'RUNNING'].includes(delivery.task_status)) throw { status: 409, code: 'CONTEXT_DELIVERY_TASK_NOT_ACTIVE', message: 'context can only be delivered while dispatching or running' };
      if (Date.parse(delivery.expires_at) <= Date.now()) throw { status: 410, code: 'CONTEXT_DELIVERY_EXPIRED', message: 'context delivery expired' };
      if (acknowledge) {
        if (!delivery.envelope || delivery.acknowledged_at || delivery.lease_id !== body.leaseId) throw { status: 409, code: 'CONTEXT_DELIVERY_ACK_REJECTED', message: 'delivery was consumed or belongs to another lease' };
        await client.query(
          `UPDATE task_context_deliveries SET acknowledged_at=now(),envelope=NULL,lease_expires_at=now() WHERE task_run_id=$1`,
          [req.params.id],
        );
        await client.query('COMMIT');
        return { taskRunId: req.params.id, runtimeInstanceId: body.runtimeInstanceId, leaseId: body.leaseId, acknowledged: true };
      }
      if (!delivery.envelope || delivery.acknowledged_at) throw { status: 410, code: 'CONTEXT_DELIVERY_CONSUMED', message: 'context delivery was already consumed' };
      if (delivery.lease_id && delivery.lease_id !== body.leaseId && Date.parse(delivery.lease_expires_at) > Date.now()) {
        throw { status: 409, code: 'CONTEXT_DELIVERY_LEASE_MISMATCH', message: 'context delivery is held by another lease' };
      }
      const leaseExpiresAt = new Date(Math.min(Date.now() + 60_000, Date.parse(delivery.expires_at)));
      await client.query(
        `UPDATE task_context_deliveries SET lease_id=$2,lease_expires_at=$3,delivered_at=COALESCE(delivered_at,now()) WHERE task_run_id=$1`,
        [req.params.id, body.leaseId, leaseExpiresAt],
      );
      await client.query('COMMIT');
      return {
        taskRunId: req.params.id, runtimeInstanceId: body.runtimeInstanceId,
        assignmentId: delivery.assignment_id, snapshotId: delivery.context_snapshot_id,
        runtimeContextHash: delivery.runtime_context_hash,
        keyId: delivery.key_id, expiresAt: delivery.expires_at, leaseId: body.leaseId,
        leaseExpiresAt, envelope: delivery.envelope,
      };
    } catch (e: any) {
      await client.query('ROLLBACK').catch(() => {});
      return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'error');
    } finally { client.release(); }
  }
  app.post('/api/v1/task-runs/:id/context-delivery', async (req, reply) => deliverContext(req, reply, false));
  app.post('/api/v1/task-runs/:id/context-delivery/ack', async (req, reply) => deliverContext(req, reply, true));

  app.get('/api/v1/context-snapshots/:id', async (req, reply) => {
    const { rows } = await pool.query('SELECT * FROM context_snapshots WHERE id=$1', [(req.params as any).id]);
    if (!rows[0]) return fail(reply, 404, 'CONTEXT_SNAPSHOT_NOT_FOUND', 'context snapshot not found');
    const delivery = await pool.query(
      `SELECT key_id,expires_at,lease_id,lease_expires_at,delivered_at,acknowledged_at,(envelope IS NOT NULL) AS available
       FROM task_context_deliveries WHERE context_snapshot_id=$1`,
      [(req.params as any).id],
    );
    return {
      ...rows[0], sensitiveTextStored: rows[0].status === 'legacy' ? null : false,
      contextDelivery: delivery.rows[0] ?? null,
    };
  });

  // TaskRun 状态机（§3.6.1，TC-RUN-03 按 C3 接入复核与终止链；见 task-run-state.ts）
  const TASKRUN_TRANSITIONS_GUARD = TASKRUN_TRANSITIONS;

  // C2-1 历史兼容：`task_run.session_id IS NULL` 的任务只读可查，enforce 下一律不得进入 DISPATCHING/RUNNING，
  // 避免无 Lease 绑定的任务被执行（AC「历史无绑定任务 dispatch → 409」）。
  async function assertTaskRunLeaseBound(task: any): Promise<void> {
    if (!task.session_id) {
      throw { status: 409, code: 'TASK_LEASE_BINDING_REQUIRED', message: 'this TaskRun predates SessionLease binding (session_id is NULL) and cannot be dispatched' };
    }
    const active = await pool.query("SELECT 1 FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE'", [task.id]);
    if (!active.rows[0]) {
      throw { status: 409, code: 'TASK_LEASE_BINDING_REQUIRED', message: 'this TaskRun has no ACTIVE task_run_lease_binding and cannot be dispatched' };
    }
  }

  /**
   * C2-2（task-13）：`DISPATCHING → RUNNING` 的 Lease 门禁与状态迁移必须**同一事务**（契约 §4.4 校验点 2）。
   * C2-7（task-27）：`→ COMPLETED` 的完成门禁同样与状态落库同一事务（契约 §4.4 校验点 3）。
   * C2-4（task-15）：**终态**（COMPLETED/FAILED/CANCELLED/ARCHIVED）占用释放与状态落库同一事务
   * （契约 §3.3「任务终态 → RELEASED」）；其它目标状态保持既有行为（不引入事务）。
   */
  async function transitionTaskRun(
    id: string,
    to: string,
    checkpointRef?: string,
    result?: unknown,
    logger?: LeaseGateLogger,
    runtimeSession?: RuntimeSessionReport,
  ): Promise<any> {
    const runningLeaseGate = to === 'RUNNING' && leaseBindingEnforced();
    const completionLeaseGate = to === 'COMPLETED' && leaseBindingEnforced();
    // C2-4：终态必须释放占用（即使 LEASE_ENFORCEMENT=shadow——释放是生命周期收口，不是门禁）。
    const releaseLeaseBinding = TASK_TERMINAL_RELEASE_REASONS[to];
    if (runningLeaseGate || completionLeaseGate || releaseLeaseBinding !== undefined) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const row = await applyTaskRunTransition(client, id, to, checkpointRef, result, {
          runningLeaseGate, completionLeaseGate, releaseLeaseBinding, logger, runtimeSession,
        });
        await client.query('COMMIT');
        return row;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        await drainAfterGrantRejection(e, { taskRunId: id }, logger);
        throw e;
      } finally {
        client.release();
      }
    }
    try {
      return await applyTaskRunTransition(pool, id, to, checkpointRef, result, { logger, runtimeSession });
    } catch (e) {
      await drainAfterGrantRejection(e, { taskRunId: id }, logger);
      throw e;
    }
  }

  async function applyTaskRunTransition(
    db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
    id: string,
    to: string,
    checkpointRef: string | undefined,
    result: unknown,
    options: TransitionGateOptions = {},
  ): Promise<any> {
    // 门禁/释放要求与写入同事务，且先锁 task_run（锁序 task_run → binding → lease）。
    const lockTaskRun = options.runningLeaseGate === true || options.completionLeaseGate === true
      || options.releaseLeaseBinding !== undefined;
    const cur = await db.query(lockTaskRun ? 'SELECT * FROM task_run WHERE id=$1 FOR UPDATE' : 'SELECT * FROM task_run WHERE id=$1', [id]);
    if (!cur.rows[0]) throw { status: 404, code: 'RUN_NOT_FOUND', message: 'task run not found' };
    const task = cur.rows[0];
    const from = task.status as string;
    if (!(TASKRUN_TRANSITIONS_GUARD[to] ?? []).includes(from)) {
      throw { status: 409, code: 'RUN_INVALID_TRANSITION', message: `cannot ${to.toLowerCase()} from ${from}` };
    }
    // GAPC-P0-06 / R11：调度/启动新 TaskRun 前先拒绝旧无 grant_id 行（不把旧行当已授权），
    // 并在当次调度前回读权威 Grant 行（撤权/过期不等下一次心跳投影）。
    if ((to === 'DISPATCHING' || to === 'RUNNING') && task.assignment_id) {
      const assignmentRow = (await db.query('SELECT * FROM runtime_assignments WHERE id=$1', [task.assignment_id])).rows[0];
      if (assignmentRow) {
        assertAssignmentGrantSnapshotComplete(assignmentRow, 'TaskRun dispatch/start');
        const tenantRow = (await db.query(
          `SELECT n.tenant_id FROM runtime_instance ri JOIN node n ON n.id=ri.node_id WHERE ri.id=$1`,
          [assignmentRow.runtime_instance_id],
        )).rows[0];
        const tenantId = String(tenantRow?.tenant_id ?? '').trim();
        if (!tenantId) {
          throw { status: 409, code: 'ASSIGNMENT_TENANT_UNRESOLVED', message: 'assignment runtime instance has no server tenant' };
        }
        await assertAssignmentGrantAuthoritativeForTask(db, assignmentRow, tenantId, new Date());
      }
    }
    // C2-1：进入执行前必须有 ACTIVE binding；同时覆盖历史卡在 DISPATCHING 的无绑定任务（start → RUNNING）。
    // RUNNING 的绑定/租约/代际校验已并入同一事务（assertRunningLeaseGate），此处不重复。
    if ((to === 'DISPATCHING' || to === 'RUNNING') && leaseBindingEnforced() && !options.runningLeaseGate) {
      await assertTaskRunLeaseBound(task);
    }
    // C2-2：RUNNING 前门禁——binding ACTIVE、同租户、同 session、status ACTIVE、未过期、generation 一致。
    if (options.runningLeaseGate && to === 'RUNNING') {
      await assertRunningLeaseGate(db, task);
    }
    // C2-7：完成路径门禁——过期/撤销/陈旧 generation 一律 409，绝不落 COMPLETED；
    // 历史无绑定任务保持既有行为（门禁内部记录 warn 后返回 SKIPPED_NO_BINDING）。
    if (options.completionLeaseGate && to === 'COMPLETED') {
      await assertCompletionLeaseGate(db, task, options.logger);
    }
    // ACX-RUN-TD-02：调度/启动前必须固定 ASSEMBLED 的 Task Definition Version；无 Task Definition 的历史行失败关闭。
    // 放在既有 Lease 门禁之后，保持 C2 的 TASK_LEASE_BINDING_REQUIRED / LEASE_* 语义不被改写。
    if (to === 'DISPATCHING' || to === 'RUNNING') {
      await assertTaskDefinitionAssembledForTask(db, task);
    }
    if (to === 'DISPATCHING' && task.assignment_id) {
      assertAssignmentReady(await loadAssignment(task.assignment_id), task.package_release_id);
    }
    // H-1=A 槽位口径：AWAITING_REVIEW 不占执行槽位；上限默认 0=不限制（既有行为不变）。
    if (to === 'DISPATCHING') {
      const limit = Number(process.env.TASK_RUN_MAX_CONCURRENT_PER_INSTANCE ?? '0');
      if (limit > 0) {
        const active = await db.query('SELECT count(*)::int AS n FROM task_run WHERE runtime_instance_id=$1 AND status = ANY($2::text[]) AND id<>$3', [task.runtime_instance_id, SLOT_OCCUPYING_STATUSES, id]);
        if (Number(active.rows[0]?.n ?? 0) >= limit) {
          throw { status: 409, code: 'TASK_RUN_CAPACITY_EXHAUSTED', message: `runtime instance reached max concurrent runs (${limit}); awaiting-review runs do not occupy a slot` };
        }
      }
    }
    // OBS-2（task-21）：runtime session 关联与状态迁移同一 UPDATE/同一事务（expand-only，全部可选）。
    const runtimeSession = runtimeSessionWriteSql(6, options.runtimeSession, {
      startedNow: to === 'RUNNING',
      endedNow: options.releaseLeaseBinding !== undefined,
    });
    const r = await db.query(
      `UPDATE task_run SET status=$2, checkpoint_ref=COALESCE($3, checkpoint_ref), result=COALESCE($4, result), updated_at=now(), ${runtimeSession.sql} WHERE id=$1 AND status=$5 RETURNING *`,
      [id, to, checkpointRef ?? null, result === undefined ? null : JSON.stringify(result), from, ...runtimeSession.values],
    );
    if (!r.rows[0]) throw { status: 409, code: 'RUN_CONFLICT', message: 'concurrent update' };
    // C2-4（task-15）：终态收口占用——同一事务内把该任务 ACTIVE binding 置 RELEASED（不删行）。
    // 幂等/异常路径：无 ACTIVE binding（已释放/被清扫置 REVOKED/历史无绑定）时只读不写。
    // 注意：这里**不**终止 Session、**不**写 market_lease；Session 释放只能经
    // `releaseSessionLeaseIfUnoccupied`（要求 ACTIVE 绑定数为 0，见契约 §3.3）。
    if (options.releaseLeaseBinding !== undefined) {
      await releaseTaskRunLeaseBinding(db, id, options.releaseLeaseBinding, { logger: options.logger });
    }
    return r.rows[0];
  }

  // TC-P1-CLOSE-RUN-01（OQ-52 Q4，Manager 裁定第 4(c) 项）：离线 sweep 收口后的迟到上报
  // 仍回原 409、终态不变，只追加证据（normalized_run_event）与审计（authz_log）。
  const LATE_REPORT_ACTIONS: Record<string, string> = { start: 'RUNNING', complete: 'COMPLETED', fail: 'FAILED', cancelled: 'CANCELLED' };
  const wrapRun = (handler: (req: any) => Promise<any>) => async (req: any, reply: any) => {
    try { return await handler(req); }
    catch (e: any) {
      if (e?.status === 409 && (e.code === 'RUN_INVALID_TRANSITION' || e.code === 'RUN_CONFLICT')) {
        const action = new URL(req.url, 'http://fleet.local').pathname.split('/').at(-1) ?? '';
        if (LATE_REPORT_ACTIONS[action]) {
          await recordLateReportIfSwept(pool, {
            taskRunId: req.params?.id, action, attemptedStatus: LATE_REPORT_ACTIONS[action],
            actor: lateReportActorOf(req), errorCode: e.code,
          }).catch((evidenceError) => req.log?.warn?.({ err: evidenceError, taskRunId: req.params?.id }, 'late report evidence write failed'));
        }
      }
      return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'error', e.details);
    }
  };

  app.post('/api/v1/task-runs/:id/dispatch', wrapRun((req) => transitionTaskRun(req.params.id, 'DISPATCHING')));
  // OBS-2（task-21）：start/complete 接受**可选** runtime session 上报（不改变既有状态机行为）。
  app.post('/api/v1/task-runs/:id/start', wrapRun((req) => transitionTaskRun(
    req.params.id, 'RUNNING', undefined, undefined, req.log,
    normalizeRuntimeSessionReport(req.body, req.log),
  )));
  // H-12 / TC-RUN-04：一期不提供暂停；任何入口都不得发起暂停，统一 409。
  app.post('/api/v1/task-runs/:id/pause', async (_req, reply) => fail(reply, 409, 'PAUSE_NOT_SUPPORTED', 'task pause is not supported; stop and re-run instead'));
  app.post('/api/v1/task-runs/:id/paused', async (_req, reply) => fail(reply, 409, 'PAUSE_NOT_SUPPORTED', 'task pause is not supported; stop and re-run instead'));
  // 项目计划 §6 RUN（2026-11-13）：/resume 与 /pause 同口径。一期无暂停即无恢复；不进入状态迁移、不查库，
  // 未认证与已认证请求一律 409 PAUSE_NOT_SUPPORTED，避免借 /resume 探测对象是否存在。
  app.post('/api/v1/task-runs/:id/resume', async (_req, reply) => fail(reply, 409, 'PAUSE_NOT_SUPPORTED', 'task pause/resume is not supported; stop and re-run instead'));
  // TC-RUN-03：带 outputTarget 的运行必须走结果投递闸门，`/complete` 不得绕道投递。
  app.post('/api/v1/task-runs/:id/complete', wrapRun(async (req) => {
    const body = (req.body ?? {}) as any;
    if (body.outputTarget !== undefined) {
      throw { status: 400, code: 'RESULT_DELIVERY_VIA_GATE_REQUIRED', message: 'result delivery must go through POST /api/v1/task-runs/:id/result so the delivery gate applies' };
    }
    const current = await pool.query('SELECT output_target FROM task_run WHERE id=$1', [req.params.id]);
    if (current.rows[0]?.output_target) {
      throw { status: 409, code: 'RESULT_DELIVERY_REQUIRED', message: 'this TaskRun has a frozen outputTarget; submit its result through POST /api/v1/task-runs/:id/result (delivery gate)' };
    }
    // P1-E3-02：complete 不得把事件流中的 turn/end error 静默标为 COMPLETED。
    const turnError = turnErrorOf(body?.result?.events);
    if (turnError) {
      throw { status: 422, code: 'TURN_ENDED_WITH_ERROR', message: `turn/end.reason.kind=error cannot be completed (${turnError.code}); report failure via POST /api/v1/task-runs/:id/fail` };
    }
    return transitionTaskRun(req.params.id, 'COMPLETED', undefined, body?.result, req.log, normalizeRuntimeSessionReport(body, req.log));
  }));
  app.post('/api/v1/task-runs/:id/fail', wrapRun((req) => transitionTaskRun(req.params.id, 'FAILED', undefined, (req.body as any)?.result)));
  app.post('/api/v1/task-runs/:id/cancel', wrapRun(async (req) => {
    // TC-FLT-02：取消请求必须记录发起人 + 原因；服务身份只来自已验证 mTLS（req.auth.serviceId），
    // 不接受请求体/请求头自报。人工原因仅 MANUAL/SAFETY_POLICY；服务身份不得使用 MANUAL。
    const body = (req.body ?? {}) as any;
    const auth = (req as any).auth ?? {};
    const serviceId = auth.serviceId as string | undefined;
    const userId = auth.userId as string | undefined;
    if (!serviceId && !userId) throw { status: 401, code: 'HUMAN_OR_SERVICE_IDENTITY_REQUIRED', message: 'cancel requires an authenticated user or service principal' };
    const actor = serviceId
      ? { type: 'SERVICE', id: `service.${serviceId}` }
      : { type: 'USER', id: userId! };
    if (body.requestedBy) {
      const requested = body.requestedBy as any;
      const requestedId = String(requested.id ?? '');
      const matches = requested.type === actor.type && (requestedId === actor.id || requestedId === serviceId);
      if (!matches) throw { status: 403, code: 'CANCEL_FORBIDDEN', message: 'requestedBy does not match the authenticated principal' };
    }
    const reason = body.reason;
    if (reason !== 'MANUAL' && reason !== 'SAFETY_POLICY') {
      throw { status: 400, code: 'TERMINATION_REASON_NOT_ALLOWED', message: 'cancel reason must be MANUAL or SAFETY_POLICY' };
    }
    if (actor.type === 'SERVICE' && reason === 'MANUAL') {
      throw { status: 400, code: 'TERMINATION_REASON_NOT_ALLOWED', message: 'service principals may only cancel with SAFETY_POLICY' };
    }
    const idempotencyKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey ? body.idempotencyKey : null;
    if (idempotencyKey) {
      const existing = await pool.query('SELECT * FROM task_cancel_request WHERE task_run_id=$1 AND idempotency_key=$2', [req.params.id, idempotencyKey]);
      if (existing.rows[0]) return { requestId: existing.rows[0].request_id, status: 'CANCEL_REQUESTED', requestedBy: { type: existing.rows[0].requested_by_type, id: existing.rows[0].requested_by_id }, reason: existing.rows[0].reason, duplicated: true };
    }
    await authorizeTask(pool, req, req.params.id);
    const requestId = `cancel.${randomUUID()}`;
    const via = serviceId ? `mTLS(service.${serviceId})` : 'SSO';
    await pool.query(
      `INSERT INTO task_cancel_request (request_id,task_run_id,requested_by_type,requested_by_id,reason,via,outcome,idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,'ACCEPTED',$7)`,
      [requestId, req.params.id, actor.type, actor.id, reason, via, idempotencyKey],
    );
    await pool.query(
      `INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,'task.cancel',$3,true)`,
      [actor.id, `task_run:${req.params.id}`, reason],
    );
    const task = await transitionTaskRun(req.params.id, 'CANCEL_REQUESTED');
    return { requestId, status: task.status, task, requestedBy: actor, reason, via, duplicated: false };
  }));
  app.post('/api/v1/task-runs/:id/cancelled', wrapRun((req) => transitionTaskRun(req.params.id, 'CANCELLED')));
  app.post('/api/v1/task-runs/:id/archive', wrapRun((req) => transitionTaskRun(req.params.id, 'ARCHIVED')));
  // GAPC-P0-07（RUN 侧）：提交一条新的 DENY Decision（authorization_decisions.id）→ 按 Decision 引用的
  // `pol.grant.*` 策略执行在途 TaskRun 收尾（STOP → 终止链；DENY_ONLY → 只拒绝不终止；无 Decision → 400）。
  app.post('/api/v1/task-runs/:id/authorization-decision', wrapRun(async (req: any) => {
    const taskRunId = String(req.params.id);
    const access = await authorizeTask(pool, req, taskRunId);
    const body = (req.body ?? {}) as any;
    const decisionId = typeof body.decisionId === 'string' && body.decisionId.trim() ? body.decisionId.trim() : '';
    if (!decisionId) {
      throw {
        status: 400,
        code: 'AUTHORIZATION_DECISION_REQUIRED',
        message: 'decisionId is required; RUN does not choose termination without a Decision',
      };
    }
    const auth = req.auth ?? {};
    const actor = auth.serviceId ? `service.${auth.serviceId}`
      : auth.nodeId ? `node.${auth.nodeId}`
        : auth.userId ? `user.${auth.userId}` : 'system:grant-decision';
    return applyGrantDecisionToTaskRun(pool, {
      decisionId,
      taskRunId,
      tenantId: access?.tenant_id ?? null,
      actor,
    });
  }));

  // ==================== RuntimeAssignment（实例 × 岗位）====================
  app.get('/api/v1/runtime-assignments', async (req) => {
    const { runtimeInstanceId, roleId } = req.query as any;
    const requested = (req.query as any).tenantId as string | undefined;
    const scope = (req as any).tenantScope ?? (requested ? [requested] : []);
    const args: unknown[] = [];
    let sql = `SELECT a.*, pr.artifact_id AS desired_artifact_id, pr.content_digest AS desired_content_digest,
      (a.desired_release_id IS NOT NULL AND (
        a.observed_artifact_id IS DISTINCT FROM pr.artifact_id OR
        a.observed_digest IS DISTINCT FROM pr.content_digest
      )) AS drift
      FROM runtime_assignments a
      JOIN runtime_instance ri ON ri.id=a.runtime_instance_id
      JOIN node n ON n.id=ri.node_id
      LEFT JOIN package_release pr ON pr.id=a.desired_release_id WHERE 1=1`;
    if ((req as any).auth?.nodeId) { args.push((req as any).auth.nodeId); sql += ` AND ri.node_id = $${args.length}`; }
    else if (scope.length) { args.push(scope); sql += ` AND n.tenant_id = ANY($${args.length})`; }
    if (runtimeInstanceId) { args.push(runtimeInstanceId); sql += ` AND a.runtime_instance_id = $${args.length}`; }
    if (roleId) { args.push(roleId); sql += ` AND a.role_id = $${args.length}`; }
    sql += ' ORDER BY a.id LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return { items: rows, nextCursor: null };
  });
  const ASSIGNMENT_FORBIDDEN_AUTHORITY_FIELDS = [
    'status', 'state', 'tenantId', 'tenant_id',
    'releaseId', 'release_id', 'releaseContentDigest', 'release_content_digest',
    'subjectType', 'subject_type', 'subjectId', 'subject_id', 'positionId', 'position_id',
    'positionIds', 'position_ids', 'orgPositionIds', 'org_position_ids', 'subjectIds', 'subject_ids',
    'subjectDigest', 'subject_digest', 'userId', 'user_id',
    'scopeDigest', 'scope_digest', 'capabilityDigest', 'capability_digest',
    'observedGrantStatus', 'observed_grant_status', 'observedGrantEpoch', 'observed_grant_epoch',
    'grantRevisionAtCreate', 'grant_revision_at_create', 'grantEpochAtCreate', 'grant_epoch_at_create',
    'effectiveAt', 'effective_at', 'expiresAt', 'expires_at',
  ] as const;
  const nonEmptyText = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

  app.post('/api/v1/runtime-assignments', async (req, reply) => {
    const b = req.body as any;
    if (!b || typeof b !== 'object' || Array.isArray(b)) {
      return fail(reply, 400, 'ASSIGNMENT_FIELDS_REQUIRED', 'request body must be an object');
    }
    const forbidden = Object.keys(b).filter((key) => (ASSIGNMENT_FORBIDDEN_AUTHORITY_FIELDS as readonly string[]).includes(key));
    if (forbidden.length) {
      return fail(reply, 400, 'ASSIGNMENT_FIELD_NOT_ALLOWED', `field(s) are server-derived and must not be self-reported: ${forbidden.join(', ')}`, { forbidden });
    }
    const runtimeInstanceId = nonEmptyText(b.runtimeInstanceId);
    if (!runtimeInstanceId) return fail(reply, 400, 'ASSIGNMENT_FIELDS_REQUIRED', 'runtimeInstanceId is required');
    const grantId = nonEmptyText(b.grantId);
    if (!grantId) return fail(reply, 400, 'ASSIGNMENT_GRANT_REQUIRED', 'grantId is required for a new runtime assignment');
    const requestedRoleId = b.roleId === undefined || b.roleId === null ? null : nonEmptyText(b.roleId);
    if (b.roleId !== undefined && b.roleId !== null && !requestedRoleId) {
      return fail(reply, 400, 'ASSIGNMENT_FIELDS_REQUIRED', 'roleId must be a non-empty string when provided');
    }
    const requestedDesiredReleaseId = b.desiredReleaseId === undefined || b.desiredReleaseId === null ? null : nonEmptyText(b.desiredReleaseId);

    const client = await pool.connect();
    let inTx = false;
    const rollback = async () => {
      if (!inTx) return;
      inTx = false;
      await client.query('ROLLBACK').catch(() => {});
    };
    try {
      await client.query('BEGIN');
      inTx = true;
      // 服务器租户只取自实例→节点；请求体 tenantId 是禁用字段，不接受自报。
      const instance = (await client.query(
        `SELECT ri.id, ri.node_id, ri.status AS instance_status, ri.accept_new_tasks AS instance_accept_new_tasks, n.tenant_id
           FROM runtime_instance ri JOIN node n ON n.id=ri.node_id WHERE ri.id=$1`,
        [runtimeInstanceId],
      )).rows[0];
      if (!instance) {
        await rollback();
        return fail(reply, 404, 'INSTANCE_NOT_FOUND', 'runtime instance not found');
      }
      const tenantId = String(instance.tenant_id ?? '').trim();
      if (!tenantId) {
        await rollback();
        return fail(reply, 409, 'ASSIGNMENT_TENANT_UNRESOLVED', 'runtime instance has no server tenant');
      }
      // T0：同一事务回读权威 Grant 行、C Release 行与 A Release 闭包；任一不符 0 新行。
      const { grant, release } = await readAndVerifyAssignmentGrant(client, { grantId, tenantId, now: new Date() });
      if (requestedRoleId && requestedRoleId !== release.role_id) {
        await rollback();
        return fail(reply, 409, 'ASSIGNMENT_ROLE_RELEASE_MISMATCH', 'Release RolePackage belongs to another role');
      }
      if (requestedDesiredReleaseId && requestedDesiredReleaseId !== grant.releaseId) {
        await rollback();
        return fail(reply, 409, 'ASSIGNMENT_RELEASE_MISMATCH', 'Assignment Release must be derived from the authoritative Grant', {
          requestedReleaseId: requestedDesiredReleaseId,
        });
      }
      const positions = grantSubjectPositionsOf(grant);
      const hasScopeInput = b.scope !== undefined || b.capabilities !== undefined || b.allowedCapabilities !== undefined;
      const scopeInput = b.scope !== undefined ? b.scope
        : b.capabilities !== undefined ? b.capabilities
          : b.allowedCapabilities;
      const { scopeDigest } = resolveAssignmentScope(scopeInput, grant, hasScopeInput);
      const baseId = typeof b.id === 'string' && b.id.trim() ? b.id.trim() : `asg.${Date.now()}`;
      const created: any[] = [];
      for (const position of positions) {
        const rowId = positions.length === 1 ? baseId : `${baseId}.${position}`;
        const inserted = (await client.query(
          `INSERT INTO runtime_assignments
             (id, runtime_instance_id, role_id, desired_release_id, accept_new_tasks, state, observed_accept_new_tasks,
              grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest,
              tenant_id, subject_type, subject_id, subject_digest, scope_digest,
              observed_grant_status, observed_grant_epoch)
           VALUES ($1,$2,$3,$4,$5,'pending',false,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
           ON CONFLICT (runtime_instance_id, grant_id, subject_id) DO NOTHING
           RETURNING *`,
          [
            rowId, runtimeInstanceId, release.role_id, grant.releaseId, b.acceptNewTasks === true,
            grant.grantId, grant.revision, grant.revocationEpoch, grant.releaseId, grant.releaseContentDigest,
            tenantId, grant.subjectType, position, grant.subjectDigest, scopeDigest,
            grant.effectiveStatus, grant.revocationEpoch,
          ],
        )).rows[0];
        if (!inserted) {
          throw {
            status: 409,
            code: 'ASSIGNMENT_ALREADY_EXISTS',
            message: 'an assignment for this runtime instance, grant and subject already exists',
            details: { runtimeInstanceId, grantId: grant.grantId, subjectId: position },
          };
        }
        created.push(inserted);
      }
      await client.query('COMMIT');
      inTx = false;
      return created.length === 1 ? created[0] : { ...created[0], assignments: created };
    } catch (e: any) {
      await rollback();
      if (e?.code === '23505') {
        return fail(reply, 409, 'ASSIGNMENT_ALREADY_EXISTS', 'runtime assignment conflicts with an existing row', {
          constraint: e?.constraint ?? null,
        });
      }
      return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'error', e.details);
    } finally {
      client.release();
    }
  });
  app.post('/api/v1/runtime-assignments/:id/heartbeat', async (req, reply) => {
    const { id } = req.params as any;
    const b = (req.body ?? {}) as any;
    const current = await pool.query(
      `SELECT a.*, pr.artifact_id, pr.content_digest,
              ri.accept_new_tasks AS instance_accept_new_tasks,
              n.tenant_id AS instance_tenant_id
         FROM runtime_assignments a
         JOIN runtime_instance ri ON ri.id=a.runtime_instance_id
         JOIN node n ON n.id=ri.node_id
         LEFT JOIN package_release pr ON pr.id=a.desired_release_id
        WHERE a.id=$1`,
      [id],
    );
    const a = current.rows[0];
    if (!a) return fail(reply, 404, 'ASSIGNMENT_NOT_FOUND', 'runtime assignment not found');
    const missing = assignmentGrantSnapshotMissing(a);
    if (missing.length) {
      return fail(reply, 409, ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED, 'runtime assignment has no complete Grant snapshot; legacy rows are not authorized', {
        assignmentId: id,
        missing,
      });
    }
    // T1/T2：从权威 Grant 行更新只读观察投影；Grant 仍是唯一授权来源，投影不授权。
    const now = new Date();
    const instanceTenantId = String(a.instance_tenant_id ?? '').trim();
    const grant = await readAuthoritativeGrant(pool, { grantId: a.grant_id, tenantId: instanceTenantId, now });
    const grantEvaluation = evaluateGrantAuthority(grant, { expectedTenantId: instanceTenantId, now });
    const snapshotConsistent = a.tenant_id === instanceTenantId
      && a.release_id === a.desired_release_id
      && a.content_digest != null
      && a.release_content_digest === a.content_digest;
    const grantValid = snapshotConsistent && grantEvaluation.valid;
    const observedGrantStatus = grant ? grant.effectiveStatus : null;
    const observedGrantEpoch = grant ? grant.revocationEpoch : null;
    const observedMatches = Boolean(a.desired_release_id)
      && b.observedArtifactId === a.artifact_id
      && b.observedDigest === a.content_digest
      && b.observedDigest === a.release_content_digest;
    const scopeResult = evaluateAssignmentHeartbeatScope(a, b, grant);
    const scopeMatches = scopeResult.ok;
    const ready = b.status === 'ready' && observedMatches && scopeMatches && grantValid;
    const currentState = normalizeAssignmentState(a.state);
    let state: string;
    if (currentState === 'retired') state = 'retired';
    else if (!grantValid) state = 'draining';
    else if (!a.desired_release_id) state = 'pending';
    else if (ready) state = 'ready';
    else if (['deploying', 'paused', 'offline'].includes(b.status)) state = b.status;
    else state = 'drift';
    const acceptNewTasks = state === 'draining' || state === 'retired' ? false : a.accept_new_tasks;
    const observedAccept = state === 'ready' && acceptNewTasks && b.acceptNewTasks === true;
    let readinessReason: string;
    if (state === 'ready') readinessReason = 'READY';
    else if (state === 'retired') readinessReason = 'ASSIGNMENT_RETIRED';
    else if (!snapshotConsistent) readinessReason = 'ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH';
    else if (!grantValid) readinessReason = grant ? grantEvaluation.reasonCode : 'GRANT_NOT_FOUND';
    else if (!observedMatches) readinessReason = 'OBSERVED_DIGEST_MISMATCH';
    else if (!scopeResult.ok) readinessReason = scopeResult.reason;
    else if (b.status !== 'ready') readinessReason = 'OBSERVED_STATUS_NOT_READY';
    else if (!acceptNewTasks) readinessReason = 'ACCEPT_NEW_TASKS_FALSE';
    else readinessReason = 'NOT_READY';
    const { rows } = await pool.query(
      `UPDATE runtime_assignments SET observed_artifact_id=$2, observed_digest=$3, state=$4,
       observed_accept_new_tasks=$5, last_heartbeat=now(), last_error=$6, updated_at=now(),
       observed_grant_status=$7, observed_grant_epoch=$8, accept_new_tasks=$9
       WHERE id=$1 RETURNING *`,
      [id, b.observedArtifactId ?? null, b.observedDigest ?? null, state, observedAccept, b.lastError ?? null,
        observedGrantStatus, observedGrantEpoch, acceptNewTasks],
    );
    // GAPC-P0-07（心跳触发）：Grant 不再有效 ACTIVE 时，以 assignment.grant_id 过滤把同 Grant 的
    // 其他 Assignment 也置 DRAINING/accept_new_tasks=false（当前行已由上方逻辑更新，排除避免覆盖）。
    if (!grantEvaluation.valid) {
      try {
        await drainAssignmentsForGrant(pool, {
          tenantId: instanceTenantId,
          grantId: a.grant_id,
          now,
          excludeAssignmentIds: [id],
        });
      } catch (error: any) {
        req.log?.warn?.(
          { err: error?.message ?? String(error), assignmentId: id, grantId: a.grant_id },
          'sibling assignment DRAINING projection update failed during assignment heartbeat',
        );
      }
    }
    return {
      ...rows[0],
      drift: state !== 'ready' && Boolean(a.desired_release_id),
      grantActive: grantValid,
      readinessReason,
      scopeReason: scopeResult.reason,
    };
  });
}
