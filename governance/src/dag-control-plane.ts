/**
 * PR-A Phase 2：DAG Runner 控制面触发（manual trigger）、确定性定时调度（deterministic scheduler）、
 * 共享 ExecutionPool（<= 16）槽位对齐、标准化结构化可观测与独立 Kill-Switch（0 DB Migration）。
 *
 * 硬约束（Owner item 289 OD-01..OD-08 / PR #200 整改 / PR #206 独立 QA L0 返工与 O1-O6 收口）：
 * - Feature Flag 默认 OFF（认证与 PDP 鉴权后，已授权调用者在全部 8 条 `/api/v1/dag/*` 路由均受 `DAG_CONTROL_PLANE_ENABLED` 门控返回 503；未认证 401，未授权/PDP DENY 及非平台管理员 global kill-switch 在 Flag Gate 前 fail-closed 返回 403）：
 *   - `DAG_CONTROL_PLANE_ENABLED` 默认 false（严格 `'true'` 或 `'1'` 才开启）；
 *   - `DAG_SCHEDULER_ENABLED` 默认 false（严格 `'true'` 或 `'1'` 才允许创建/运行定时任务）；
 * - 零 DB Migration（OD-06）：复用既有 PG 表；定时调度、租户级 Kill-Switch latch 与可观测/幂等去重表均为**单实例进程内有界状态**（多实例持久化留 Phase 3）；
 * - 绝不绕过 EAAGP 治理底座：
 *   1) 严禁 `input.__dagPlan` 注入（控制面 + 节点双端 fail-closed + 审计）；
 *   2) 强制校验租户隔离、身份/逐租户 PDP-PEP 授权、实时权威 Grant（撤权/过期即拒并置 DRAINING）；
 *   3) 强制校验冻结 `ASSEMBLED` `task_definition_version`、`frozen_task_spec_verified === true` + 可信 digest；
 *   4) 强制绑定有效未过期 `market_lease` + 未终止 `market_session`；
 *   5) 共享 ExecutionPool 并发槽位硬上限 <= 16，超限返回确定性 `POOL_EXHAUSTED`；
 *   6) Kill-Switch 区分租户级（tenant-scoped，仅影响所属租户）与全局级（global，仅 platform-admin 可控；
 *      宿主机文件哨兵 `statSync` 异常确定性 fail-closed 并触发结构化审计）；
 *   7) 单次拒绝严格仅记录 1 条可观测事件、1 次指标计数与 1 条 `authz_log`（零双写）。
 */
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from './compiler.js';
import { canonicalRequestHash } from './canonical-request.js';
import {
  assertAssignmentGrantAuthoritativeForTask,
  assertAssignmentGrantSnapshotComplete,
  assignmentStateAcceptsNewTasks,
  drainAssignmentsForGrant,
  isAssignmentGrantInvalidErrorCode,
} from './assignment-grant.js';
import { singleTenant, tenantScope } from './fleet-auth.js';
import { buildPrincipal, evaluateDecision } from './pdp.js';
import {
  PLATFORM_ADMIN_ROLES,
  ROUTE_SECURITY,
  authorizeRouteOrDeny,
  denyRoute,
  hasAnyRole,
  routeActor,
  routeRequestId,
  writeRouteAudit,
  type RouteSecurityEntry,
} from './route-security.js';
import {
  projectFrozenTaskSpecForTaskRun,
  requireAssembledTaskDefinitionForTaskRun,
} from './task-definition.js';
import { SLOT_OCCUPYING_STATUSES } from './task-run-state.js';

export const DAG_CONTROL_PLANE_ENABLED_ENV = 'DAG_CONTROL_PLANE_ENABLED';
export const DAG_SCHEDULER_ENABLED_ENV = 'DAG_SCHEDULER_ENABLED';
export const DAG_CONTROL_PLANE_KILL_SWITCH_ENV = 'DAG_CONTROL_PLANE_KILL_SWITCH';
export const DAG_CONTROL_PLANE_KILL_SWITCH_FILE_ENV = 'DAG_CONTROL_PLANE_KILL_SWITCH_FILE';
export const DAG_EXECUTION_POOL_MAX_SLOTS_ENV = 'DAG_EXECUTION_POOL_MAX_SLOTS';
export const DAG_EXECUTION_POOL_STRICT_ENV = 'DAG_EXECUTION_POOL_STRICT';

export const DAG_EXECUTION_POOL_HARD_MAX_SLOTS = 16;
export const DAG_EXECUTION_POOL_DEFAULT_MAX_SLOTS = 8;
export const DAG_SCHEDULE_MIN_INTERVAL_MS = 1_000;
export const DAG_SCHEDULE_MAX_INTERVAL_MS = 86_400_000; // 24h
export const DAG_SCHEDULES_MAX_PER_TENANT = 64;
export const DAG_SCHEDULES_MAX_TOTAL = 256;
export const DAG_MAX_OBSERVABILITY_EVENTS = 500;
export const DAG_OBSERVABILITY_MAX_TENANTS = 1_024;
export const DAG_KILL_SWITCH_MAX_LATCHED_TENANTS = 1_024;
export const DAG_KILL_SWITCH_AUDIT_COOLDOWN_DEFAULT_MS = 60_000;
export const DAG_IDEMPOTENCY_MAX_ENTRIES = 2_000;

export type DagTriggerSource = 'control_manual' | 'control_schedule' | 'fleet_dispatch';
export type DagKillSwitchState =
  | 'INACTIVE'
  | 'ENV_ENABLED'
  | 'LATCHED'
  | 'TENANT_LATCHED'
  | 'FILE_SENTINEL'
  | 'FS_ERROR_FAIL_CLOSED';

const DEPLOYABLE_RELEASE_STATUSES = ['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE'];
const SESSION_NOT_BINDABLE_STATUSES = ['TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED'];
const READ_ONLY_DAG_TOOLS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  erp: Object.freeze([
    'erp.query_work_order',
    'erp.query_work_order_materials',
    'erp.query_inventory_availability',
    'eaagp.check_kitting',
  ]),
  qms: Object.freeze([
    'qms.search_quality_records',
  ]),
});
const ALLOWED_DAG_NODE_TYPES = new Set(['MCP_TOOL_CALL', 'BUILTIN_TRANSFORM', 'CONDITION_BRANCH']);
const FORBIDDEN_TRIGGER_TOOLS = new Set(['schedule', 'tool-schedule', 'webhook']);
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:@/-]{4,160}$/;
const SCHEDULE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/;

type Db = {
  query(text: string, values?: unknown[]): Promise<{ rows: any[] }>;
  connect?: () => Promise<any>;
};

export type ControlPlaneEnv = Record<string, string | undefined>;

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function textOf(value: unknown): string | null {
  return nonEmpty(value) ? value.trim() : null;
}

/** 仅严格 `'true'` 或 `'1'` 视为开启（默认 OFF）。 */
export function isDagControlPlaneEnabled(env: ControlPlaneEnv = process.env): boolean {
  const raw = String(env[DAG_CONTROL_PLANE_ENABLED_ENV] ?? '').trim();
  return raw === 'true' || raw === '1';
}

/** 仅严格 `'true'` 或 `'1'` 视为开启（默认 OFF）。 */
export function isDagSchedulerEnabled(env: ControlPlaneEnv = process.env): boolean {
  const raw = String(env[DAG_SCHEDULER_ENABLED_ENV] ?? '').trim();
  return raw === 'true' || raw === '1';
}

/** 双端红线（OD-01）：严禁 `input.__dagPlan` 注入。 */
export function hasForbiddenInputDagPlan(input: unknown): boolean {
  return Boolean(
    isPlainObject(input)
    && Object.prototype.hasOwnProperty.call(input, '__dagPlan')
    && input.__dagPlan !== undefined,
  );
}

/**
 * 解析控制面共享 ExecutionPool 并发槽位上限（默认 8，硬上限 <= 16）。
 * - strict=true 时配置 > 16 或非法直接抛错（fail-closed）；
 * - 默认 clamp 模式截断至 16 并记录告警。
 */
export function resolveControlPlanePoolMaxSlots(
  env: ControlPlaneEnv = process.env,
  options: { warn?: (msg: string) => void; strict?: boolean } = {},
): number {
  const strict = options.strict ?? (String(env[DAG_EXECUTION_POOL_STRICT_ENV] ?? '').trim().toLowerCase() === 'true');
  const raw = env[DAG_EXECUTION_POOL_MAX_SLOTS_ENV] ?? env.TASK_RUN_MAX_CONCURRENT_PER_INSTANCE;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DAG_EXECUTION_POOL_DEFAULT_MAX_SLOTS;
  }
  const parsed = Number(String(raw).trim());
  const warn = options.warn ?? ((msg: string) => console.warn(msg));
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
    if (strict) {
      throw { status: 500, code: 'POOL_CONFIG_INVALID', message: `Invalid DAG execution pool max slots: ${String(raw)}` };
    }
    warn(`[dag-control-plane] invalid pool max slots "${String(raw)}"; using default ${DAG_EXECUTION_POOL_DEFAULT_MAX_SLOTS}`);
    return DAG_EXECUTION_POOL_DEFAULT_MAX_SLOTS;
  }
  if (parsed > DAG_EXECUTION_POOL_HARD_MAX_SLOTS) {
    if (strict) {
      throw {
        status: 500,
        code: 'POOL_CONFIG_EXCEEDS_MAX_SLOTS',
        message: `Configured DAG pool slots ${parsed} exceeds hard limit ${DAG_EXECUTION_POOL_HARD_MAX_SLOTS}`,
      };
    }
    warn(`[dag-control-plane] pool max slots ${parsed} exceeds hard cap ${DAG_EXECUTION_POOL_HARD_MAX_SLOTS}; clamping to ${DAG_EXECUTION_POOL_HARD_MAX_SLOTS}`);
    return DAG_EXECUTION_POOL_HARD_MAX_SLOTS;
  }
  return parsed;
}

export interface ControlPlaneKillSwitchStatus {
  active: boolean;
  scope: 'global' | 'tenant' | null;
  tenantId?: string | null;
  state: DagKillSwitchState;
  reasonCode: string | null;
  errorCode: string | null;
}

export interface KillSwitchAuditGateDecision {
  shouldEmit: boolean;
  transition: 'entered' | 'heartbeat' | 'recovered' | 'suppressed' | 'unchanged';
  suppressedCount: number;
  previousState?: DagKillSwitchState;
  previousErrorCode?: string | null;
}

export interface KillSwitchAuditGate {
  evaluate: (status: Pick<ControlPlaneKillSwitchStatus, 'state' | 'errorCode'>) => KillSwitchAuditGateDecision;
  reset: () => void;
}

/**
 * O4 (F5)：Kill-Switch 状态跃迁去重 + 冷却窗口限频器（绝不削弱 fail-closed 判定本身）：
 * - 首次进入 FS_ERROR_FAIL_CLOSED / FILE_SENTINEL、错误码变化、或从 INACTIVE 恢复后再次故障 → 立即放行审计；
 * - 持续相同故障期间在 auditCooldownMs 内抑制重复审计，超过冷却窗口放行一次心跳提醒；
 * - 恢复到 INACTIVE 时清空去重状态并放行一次恢复事件。
 */
export function createControlPlaneKillSwitchAuditGate(options: {
  auditCooldownMs?: number;
  nowMs?: () => number;
} = {}): KillSwitchAuditGate {
  const cooldownMs = Math.max(
    0,
    Number.isFinite(Number(options.auditCooldownMs))
      ? Number(options.auditCooldownMs)
      : DAG_KILL_SWITCH_AUDIT_COOLDOWN_DEFAULT_MS,
  );
  const nowMs = options.nowMs ?? (() => Date.now());
  let lastState: DagKillSwitchState = 'INACTIVE';
  let lastErrorCode: string | null = null;
  let lastAuditAtMs: number | null = null;
  let suppressedCount = 0;

  return {
    evaluate(status) {
      const state = status.state;
      const errCode = status.errorCode ?? null;
      if (state === 'FS_ERROR_FAIL_CLOSED' || state === 'FILE_SENTINEL') {
        const now = nowMs();
        const isTransition = lastState !== state || lastErrorCode !== errCode;
        const elapsed = lastAuditAtMs === null ? Infinity : (now - lastAuditAtMs);
        if (isTransition || elapsed >= cooldownMs) {
          const suppressed = suppressedCount;
          lastState = state;
          lastErrorCode = errCode;
          lastAuditAtMs = now;
          suppressedCount = 0;
          return {
            shouldEmit: true,
            transition: isTransition ? 'entered' : 'heartbeat',
            suppressedCount: suppressed,
          };
        }
        suppressedCount += 1;
        return { shouldEmit: false, transition: 'suppressed', suppressedCount };
      }
      if (state === 'INACTIVE') {
        if (lastState === 'FS_ERROR_FAIL_CLOSED' || lastState === 'FILE_SENTINEL') {
          const previousState = lastState;
          const previousErrorCode = lastErrorCode;
          const suppressed = suppressedCount;
          lastState = 'INACTIVE';
          lastErrorCode = null;
          lastAuditAtMs = null;
          suppressedCount = 0;
          return {
            shouldEmit: true,
            transition: 'recovered',
            suppressedCount: suppressed,
            previousState,
            previousErrorCode,
          };
        }
        lastState = 'INACTIVE';
        lastErrorCode = null;
        lastAuditAtMs = null;
        suppressedCount = 0;
        return { shouldEmit: false, transition: 'unchanged', suppressedCount: 0 };
      }
      lastState = state;
      lastErrorCode = null;
      lastAuditAtMs = null;
      suppressedCount = 0;
      return { shouldEmit: false, transition: 'unchanged', suppressedCount: 0 };
    },
    reset() {
      lastState = 'INACTIVE';
      lastErrorCode = null;
      lastAuditAtMs = null;
      suppressedCount = 0;
    },
  };
}

/**
 * Obs 1 & L0-1 & O4 控制面 Kill-Switch 判定器：
 * - 全局层：环境变量开关 / 全局内存锁存 / 宿主机文件哨兵（`statSync`：`ENOENT` 视为未触发，
 *   任意其他 FS 异常确定性 fail-closed `FS_ERROR_FAIL_CLOSED` + 结构化告警与审计）；
 * - 租户层：指定 `tenantId` 处于租户级 latch 时仅对该租户返回 `TENANT_LATCHED`，绝不影响其他租户；
 * - 注入 `auditGate` 时仅对审计/告警流做状态跃迁去重与冷却窗口限频，fail-closed 判定 100% 不受影响。
 */
export function evaluateControlPlaneKillSwitch(options: {
  env?: ControlPlaneEnv;
  killSwitchFile?: string | null;
  runtimeKillSwitch?: boolean;
  tenantId?: string | null;
  tenantLatched?: boolean;
  statFn?: (path: string) => unknown;
  warn?: (msg: string) => void;
  onAudit?: (event: Record<string, unknown>) => void;
  auditGate?: KillSwitchAuditGate;
  now?: () => string;
} = {}): ControlPlaneKillSwitchStatus {
  const env = options.env ?? process.env;
  const nowIso = () => (options.now ?? (() => new Date().toISOString()))();
  const emitAuditSafe = (evt: Record<string, unknown>) => {
    if (typeof options.onAudit === 'function') {
      try {
        options.onAudit(evt);
      } catch {}
    }
  };
  const envFlag = String(env[DAG_CONTROL_PLANE_KILL_SWITCH_ENV] ?? '').trim();
  if (envFlag === 'true' || envFlag === '1') {
    const res = Object.freeze({
      active: true,
      scope: 'global' as const,
      tenantId: null,
      state: 'ENV_ENABLED' as const,
      reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
      errorCode: null,
    });
    options.auditGate?.evaluate(res);
    return res;
  }
  if (options.runtimeKillSwitch === true) {
    const res = Object.freeze({
      active: true,
      scope: 'global' as const,
      tenantId: null,
      state: 'LATCHED' as const,
      reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
      errorCode: null,
    });
    options.auditGate?.evaluate(res);
    return res;
  }
  const file = textOf(options.killSwitchFile) ?? textOf(env[DAG_CONTROL_PLANE_KILL_SWITCH_FILE_ENV]);
  if (file) {
    const statFn = options.statFn ?? statSync;
    try {
      statFn(file);
      const res = Object.freeze({
        active: true,
        scope: 'global' as const,
        tenantId: null,
        state: 'FILE_SENTINEL' as const,
        reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
        errorCode: null,
      });
      if (options.auditGate) {
        const gate = options.auditGate.evaluate(res);
        if (gate.shouldEmit) {
          emitAuditSafe({
            eventType: 'dag.kill_switch.file_sentinel_active',
            kill_switch_state: 'FILE_SENTINEL',
            reason_code: 'DAG_KILL_SWITCH_ACTIVE',
            error_code: null,
            tenant_id: textOf(options.tenantId),
            transition: gate.transition,
            suppressed_count: gate.suppressedCount,
            occurred_at: nowIso(),
          });
        }
      }
      return res;
    } catch (err: any) {
      if (!err || err.code !== 'ENOENT') {
        const errorCode = textOf(err?.code) ?? 'FS_STAT_ERROR';
        const res = Object.freeze({
          active: true,
          scope: 'global' as const,
          tenantId: null,
          state: 'FS_ERROR_FAIL_CLOSED' as const,
          reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
          errorCode,
        });
        const gate = options.auditGate ? options.auditGate.evaluate(res) : null;
        if (!gate || gate.shouldEmit) {
          const warn = options.warn ?? ((msg: string) => console.warn(msg));
          warn(`[dag-control-plane] kill-switch filesystem check error (${errorCode}); enforcing deterministic FAIL_CLOSED`);
          emitAuditSafe({
            eventType: 'dag.kill_switch.fs_error_fail_closed',
            kill_switch_state: 'FS_ERROR_FAIL_CLOSED',
            reason_code: 'DAG_KILL_SWITCH_ACTIVE',
            error_code: errorCode,
            tenant_id: textOf(options.tenantId),
            ...(gate ? { transition: gate.transition, suppressed_count: gate.suppressedCount } : {}),
            occurred_at: nowIso(),
          });
        }
        return res;
      }
    }
  }
  const tid = textOf(options.tenantId);
  if (tid && options.tenantLatched === true) {
    // 即使租户仍处于 latch，若文件哨兵/FS 故障已恢复为 ENOENT，也应清空全局 FS 故障去重态
    if (options.auditGate) {
      const rec = options.auditGate.evaluate({ state: 'INACTIVE', errorCode: null });
      if (rec.shouldEmit && rec.transition === 'recovered') {
        emitAuditSafe({
          eventType: 'dag.kill_switch.recovered',
          kill_switch_state: 'INACTIVE',
          previous_state: rec.previousState ?? null,
          previous_error_code: rec.previousErrorCode ?? null,
          reason_code: null,
          error_code: null,
          tenant_id: tid,
          suppressed_count: rec.suppressedCount,
          occurred_at: nowIso(),
        });
      }
    }
    return Object.freeze({
      active: true,
      scope: 'tenant',
      tenantId: tid,
      state: 'TENANT_LATCHED',
      reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
      errorCode: null,
    });
  }
  const inactive = Object.freeze({
    active: false,
    scope: null,
    tenantId: tid,
    state: 'INACTIVE' as const,
    reasonCode: null,
    errorCode: null,
  });
  if (options.auditGate) {
    const rec = options.auditGate.evaluate(inactive);
    if (rec.shouldEmit && rec.transition === 'recovered') {
      emitAuditSafe({
        eventType: 'dag.kill_switch.recovered',
        kill_switch_state: 'INACTIVE',
        previous_state: rec.previousState ?? null,
        previous_error_code: rec.previousErrorCode ?? null,
        reason_code: null,
        error_code: null,
        tenant_id: tid,
        suppressed_count: rec.suppressedCount,
        occurred_at: nowIso(),
      });
    }
  }
  return inactive;
}

export interface DagControlKillSwitch {
  evaluate: (overrideEnv?: ControlPlaneEnv, tenantId?: string | null) => ControlPlaneKillSwitchStatus;
  evaluateForTenants: (
    overrideEnv: ControlPlaneEnv | undefined,
    tenantIds: readonly string[],
  ) => { primary: ControlPlaneKillSwitchStatus; byTenant: Record<string, ControlPlaneKillSwitchStatus> };
  isActive: (overrideEnv?: ControlPlaneEnv, tenantId?: string | null) => boolean;
  engage: (reason?: string) => { engaged: true; scope: 'global'; reason: string };
  disengage: () => { engaged: false; scope: 'global' };
  engageGlobal: (reason?: string) => { engaged: true; scope: 'global'; reason: string };
  disengageGlobal: () => { engaged: false; scope: 'global' };
  engageTenant: (tenantId: string, reason?: string) => { engaged: true; scope: 'tenant'; tenantId: string; reason: string };
  disengageTenant: (tenantId: string) => { engaged: false; scope: 'tenant'; tenantId: string };
  isTenantLatched: (tenantId: string) => boolean;
  latchedTenantCount: () => number;
  resetAuditGate: () => void;
}

export function createDagControlKillSwitch(options: {
  env?: ControlPlaneEnv;
  killSwitchFile?: string | null;
  statFn?: (path: string) => unknown;
  warn?: (msg: string) => void;
  onAudit?: (event: Record<string, unknown>) => void;
  auditCooldownMs?: number;
  nowMs?: () => number;
  maxLatchedTenants?: number;
} = {}): DagControlKillSwitch {
  let globalLatched = false;
  const latchedTenants = new Set<string>();
  const maxLatchedTenants = Math.max(
    1,
    Number(options.maxLatchedTenants ?? DAG_KILL_SWITCH_MAX_LATCHED_TENANTS) || DAG_KILL_SWITCH_MAX_LATCHED_TENANTS,
  );
  const nowMs = options.nowMs ?? (() => Date.now());
  const auditGate = createControlPlaneKillSwitchAuditGate({
    auditCooldownMs: options.auditCooldownMs,
    nowMs,
  });

  const evalFn = (overrideEnv?: ControlPlaneEnv, tenantId?: string | null) => {
    const tid = textOf(tenantId);
    return evaluateControlPlaneKillSwitch({
      env: overrideEnv ?? options.env ?? process.env,
      killSwitchFile: options.killSwitchFile,
      runtimeKillSwitch: globalLatched,
      tenantId: tid,
      tenantLatched: Boolean(tid && latchedTenants.has(tid)),
      statFn: options.statFn,
      warn: options.warn,
      onAudit: options.onAudit,
      auditGate,
      now: () => new Date(nowMs()).toISOString(),
    });
  };

  /**
   * O4：多租户批量查询对全局文件哨兵按请求仅评估 1 次（不再对 N 个租户重复执行 N 次 FS stat 与审计），
   * 全局层未触发时再逐租户读取内存 tenantLatches（零额外 FS 检查）。
   */
  const evaluateForTenants = (overrideEnv: ControlPlaneEnv | undefined, tenantIds: readonly string[]) => {
    const globalStatus = evalFn(overrideEnv, null);
    const byTenant: Record<string, ControlPlaneKillSwitchStatus> = {};
    for (const rawTid of tenantIds) {
      const tid = textOf(rawTid);
      if (!tid) continue;
      if (globalStatus.active) {
        byTenant[tid] = globalStatus;
      } else if (latchedTenants.has(tid)) {
        byTenant[tid] = Object.freeze({
          active: true,
          scope: 'tenant',
          tenantId: tid,
          state: 'TENANT_LATCHED',
          reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
          errorCode: null,
        });
      } else {
        byTenant[tid] = Object.freeze({
          active: false,
          scope: null,
          tenantId: tid,
          state: 'INACTIVE',
          reasonCode: null,
          errorCode: null,
        });
      }
    }
    const primary = tenantIds.length === 1 && textOf(tenantIds[0])
      ? (byTenant[textOf(tenantIds[0])!] ?? globalStatus)
      : globalStatus;
    return { primary, byTenant };
  };

  const engageGlobal = (reason = 'DAG_KILL_SWITCH_ACTIVE') => {
    globalLatched = true;
    return { engaged: true as const, scope: 'global' as const, reason };
  };
  const disengageGlobal = () => {
    globalLatched = false;
    return { engaged: false as const, scope: 'global' as const };
  };
  const engageTenant = (tenantId: string, reason = 'DAG_KILL_SWITCH_ACTIVE') => {
    const tid = textOf(tenantId);
    if (!tid) throw { status: 400, code: 'TENANT_REQUIRED', message: 'tenantId is required for tenant kill-switch' };
    // O6：有界化租户级 latch 集合，超限确定性 fail-closed 429
    if (!latchedTenants.has(tid) && latchedTenants.size >= maxLatchedTenants) {
      throw {
        status: 429,
        code: 'KILL_SWITCH_TENANT_LIMIT_EXCEEDED',
        message: `latched tenant limit reached (${maxLatchedTenants})`,
        details: { maxLatchedTenants },
      };
    }
    latchedTenants.add(tid);
    return { engaged: true as const, scope: 'tenant' as const, tenantId: tid, reason };
  };
  const disengageTenant = (tenantId: string) => {
    const tid = textOf(tenantId);
    if (!tid) throw { status: 400, code: 'TENANT_REQUIRED', message: 'tenantId is required for tenant kill-switch' };
    latchedTenants.delete(tid);
    return { engaged: false as const, scope: 'tenant' as const, tenantId: tid };
  };

  return {
    evaluate: evalFn,
    evaluateForTenants,
    isActive: (overrideEnv?: ControlPlaneEnv, tenantId?: string | null) => evalFn(overrideEnv, tenantId).active,
    engage: engageGlobal,
    disengage: disengageGlobal,
    engageGlobal,
    disengageGlobal,
    engageTenant,
    disengageTenant,
    isTenantLatched: (tenantId: string) => Boolean(textOf(tenantId) && latchedTenants.has(textOf(tenantId)!)),
    latchedTenantCount: () => latchedTenants.size,
    resetAuditGate: () => auditGate.reset(),
  };
}

/**
 * 控制面静态冻结 DAG 计划核验（P2-01 / OD-02 / OD-05 / OD-08）：
 * 在控制面派发前即拦下非确定性模式、写工具、禁用触发器、不支持的节点类型、预算超限与带环图。
 */
export function validateFrozenDagSpecForControlPlane(taskSpec: unknown): { ok: true; dagSpecDigest: string; dagId: string; stepCount: number } | { ok: false; code: string; message: string } {
  if (!isPlainObject(taskSpec)) {
    return { ok: false, code: 'DAG_SCHEMA_INVALID', message: 'frozen task_spec must be an object' };
  }
  const dag = isPlainObject(taskSpec.dag) ? taskSpec.dag : (isPlainObject(taskSpec.dagPlan) ? taskSpec.dagPlan : null);
  const executionMode = textOf(taskSpec.executionMode) ?? textOf(dag?.executionMode);
  if (executionMode !== 'DAG_DETERMINISTIC' || !dag) {
    return { ok: false, code: 'DAG_MODE_REQUIRED', message: 'TaskDefinitionVersion must declare executionMode=DAG_DETERMINISTIC with a frozen task_spec.dag' };
  }
  if (dag.schemaVersion !== 'eaagp.dag-plan/v1') {
    return { ok: false, code: 'DAG_SCHEMA_UNSUPPORTED_VERSION', message: `Unsupported DAG schemaVersion: ${String(dag.schemaVersion ?? '')}` };
  }
  if (dag.fallbackPolicy !== 'FAIL_CLOSED') {
    return { ok: false, code: 'DAG_SCHEMA_INVALID', message: 'fallbackPolicy must be FAIL_CLOSED' };
  }
  const dagId = textOf(dag.dagId);
  if (!dagId) {
    return { ok: false, code: 'DAG_SCHEMA_INVALID', message: 'dagId is required' };
  }
  const budgets = dag.budgets;
  if (!isPlainObject(budgets)) {
    return { ok: false, code: 'DAG_SCHEMA_INVALID', message: 'budgets is required' };
  }
  if (!Number.isInteger(budgets.timeoutMs) || budgets.timeoutMs < 1_000 || budgets.timeoutMs > 120_000) {
    return { ok: false, code: 'DAG_BUDGET_TIMEOUT_EXCEEDED', message: 'budgets.timeoutMs must be in 1000..120000' };
  }
  if (!Number.isInteger(budgets.maxStepConcurrency) || budgets.maxStepConcurrency < 1 || budgets.maxStepConcurrency > 4) {
    return { ok: false, code: 'DAG_BUDGET_CONCURRENCY_EXCEEDED', message: 'budgets.maxStepConcurrency must be in 1..4' };
  }
  if (!Number.isInteger(budgets.maxRemoteCalls) || budgets.maxRemoteCalls < 0 || budgets.maxRemoteCalls > 20) {
    return { ok: false, code: 'DAG_BUDGET_REMOTE_CALLS_EXCEEDED', message: 'budgets.maxRemoteCalls must be in 0..20' };
  }
  if (!Array.isArray(dag.steps) || dag.steps.length < 1 || dag.steps.length > 32) {
    return { ok: false, code: 'DAG_BUDGET_STEPS_EXCEEDED', message: 'steps must contain 1..32 items' };
  }

  const stepMap = new Map<string, any>();
  for (const step of dag.steps) {
    if (!isPlainObject(step) || !nonEmpty(step.stepId)) {
      return { ok: false, code: 'DAG_SCHEMA_INVALID', message: 'each step must have a non-empty stepId' };
    }
    if (stepMap.has(step.stepId)) {
      return { ok: false, code: 'DAG_SCHEMA_INVALID', message: `duplicate stepId "${step.stepId}"` };
    }
    if (!ALLOWED_DAG_NODE_TYPES.has(String(step.nodeType))) {
      return { ok: false, code: 'DAG_NODE_TYPE_UNSUPPORTED', message: `unsupported nodeType "${String(step.nodeType)}"` };
    }
    if (step.nodeType === 'MCP_TOOL_CALL') {
      const mcp = step.mcpTool;
      if (!isPlainObject(mcp)) {
        return { ok: false, code: 'DAG_SCHEMA_INVALID', message: `step "${step.stepId}" missing mcpTool` };
      }
      const toolName = String(mcp.tool ?? '').trim();
      const tail = toolName.includes('.') ? toolName.slice(toolName.lastIndexOf('.') + 1) : toolName;
      if (FORBIDDEN_TRIGGER_TOOLS.has(toolName.toLowerCase()) || FORBIDDEN_TRIGGER_TOOLS.has(tail.toLowerCase())) {
        return { ok: false, code: 'DAG_FORBIDDEN_TOOL', message: `forbidden trigger tool "${toolName}"` };
      }
      const allowedTools = READ_ONLY_DAG_TOOLS[String(mcp.server ?? '')];
      if (mcp.accessMode !== 'READ_ONLY' || !allowedTools || !allowedTools.includes(toolName)) {
        return { ok: false, code: 'DAG_WRITE_TOOL_DISABLED_IN_MVP', message: `tool "${toolName}" is not in read-only allowlist` };
      }
    }
    stepMap.set(step.stepId, step);
  }

  // Kahn 无环校验
  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const id of stepMap.keys()) {
    inDegree.set(id, 0);
    children.set(id, []);
  }
  for (const [id, step] of stepMap.entries()) {
    const deps = Array.isArray(step.dependsOn) ? step.dependsOn : [];
    for (const dep of deps) {
      if (typeof dep !== 'string' || !stepMap.has(dep)) {
        return { ok: false, code: 'DAG_DEPENDENCY_NOT_FOUND', message: `step "${id}" depends on missing step "${String(dep)}"` };
      }
      inDegree.set(id, (inDegree.get(id) ?? 0) + 1);
      children.get(dep)!.push(id);
    }
  }
  const queue = [...inDegree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    visited += 1;
    for (const next of children.get(cur) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  if (visited !== stepMap.size) {
    return { ok: false, code: 'DAG_CYCLE_DETECTED', message: 'DAG plan contains a cycle' };
  }

  return { ok: true, dagSpecDigest: digestContent(dag), dagId, stepCount: dag.steps.length };
}

export interface DagObservabilityEvent {
  event_id: string;
  event_type: string;
  tenant_id: string;
  trigger_source: DagTriggerSource;
  task_run_id: string | null;
  task_definition_id: string | null; // 仅在 verified 同租户时非空，绝不跨租户泄漏
  frozen_spec_digest: string | null;
  execution_mode: 'DAG_DETERMINISTIC';
  pool_slots_active: number | null;
  pool_slots_max: number | null;
  kill_switch_state: DagKillSwitchState;
  duration_ms: number;
  outcome: 'ACCEPTED' | 'DEDUPLICATED' | 'REJECTED' | 'SCHEDULE_TICK' | 'KILL_SWITCH_CHANGED';
  reason_code: string | null;
  lease_id: string | null;
  correlation_id: string | null;
  schedule_id: string | null;
  occurred_at: string;
}

export interface DagTriggerMetadata {
  trigger_source: DagTriggerSource;
  correlation_id: string;
  schedule_id: string | null;
  idempotency_key: string | null;
  recorded_at: string;
}

// 进程内有界只读触发元信息索引（单实例范围、零 DB Migration，供 GET /api/v1/task-runs 附带只读 trigger_source / correlation_id）
const recordedTriggerMeta = new Map<string, DagTriggerMetadata>();

export function recordDagTriggerMeta(taskRunId: string, meta: DagTriggerMetadata): void {
  if (!taskRunId) return;
  if (recordedTriggerMeta.size >= DAG_IDEMPOTENCY_MAX_ENTRIES) {
    const oldestKey = recordedTriggerMeta.keys().next().value;
    if (oldestKey) recordedTriggerMeta.delete(oldestKey);
  }
  recordedTriggerMeta.set(taskRunId, Object.freeze({ ...meta }));
}

export function getRecordedDagTriggerMeta(taskRunId: string | null | undefined): DagTriggerMetadata | null {
  if (!taskRunId) return null;
  return recordedTriggerMeta.get(taskRunId) ?? null;
}

export interface DagTenantMetrics {
  triggers_total: number;
  triggers_succeeded: number;
  triggers_rejected: number;
  triggers_deduplicated: number;
  pool_exhausted_total: number;
  kill_switch_blocked_total: number;
  forbidden_dagplan_total: number;
  schedule_ticks_total: number;
  schedule_skipped_reentrant: number;
}

export function createDagObservabilityStore(
  maxEvents = DAG_MAX_OBSERVABILITY_EVENTS,
  maxTenants = DAG_OBSERVABILITY_MAX_TENANTS,
) {
  const safeMaxEvents = Math.max(1, Number(maxEvents) || DAG_MAX_OBSERVABILITY_EVENTS);
  const safeMaxTenants = Math.max(1, Number(maxTenants) || DAG_OBSERVABILITY_MAX_TENANTS);
  const eventsByTenant = new Map<string, DagObservabilityEvent[]>();
  const metricsByTenant = new Map<string, DagTenantMetrics>();

  // O6：有界化 per-tenant observability/metrics Map（超限时按最久未用 LRU 驱逐旧租户计数，绝不影响安全判定与 latch）
  const evictIfOverTenantCap = (incomingTenantId: string) => {
    if (metricsByTenant.has(incomingTenantId) || eventsByTenant.has(incomingTenantId)) return;
    while (metricsByTenant.size >= safeMaxTenants || eventsByTenant.size >= safeMaxTenants) {
      const oldest = metricsByTenant.keys().next().value ?? eventsByTenant.keys().next().value;
      if (!oldest) break;
      metricsByTenant.delete(oldest);
      eventsByTenant.delete(oldest);
    }
  };

  const ensureMetrics = (tenantId: string): DagTenantMetrics => {
    let m = metricsByTenant.get(tenantId);
    if (m) {
      // 刷新 LRU 顺序
      metricsByTenant.delete(tenantId);
      metricsByTenant.set(tenantId, m);
      return m;
    }
    evictIfOverTenantCap(tenantId);
    m = {
      triggers_total: 0,
      triggers_succeeded: 0,
      triggers_rejected: 0,
      triggers_deduplicated: 0,
      pool_exhausted_total: 0,
      kill_switch_blocked_total: 0,
      forbidden_dagplan_total: 0,
      schedule_ticks_total: 0,
      schedule_skipped_reentrant: 0,
    };
    metricsByTenant.set(tenantId, m);
    return m;
  };

  function record(event: Omit<DagObservabilityEvent, 'event_id' | 'occurred_at'> & { occurred_at?: string }): DagObservabilityEvent {
    const entry: DagObservabilityEvent = Object.freeze({
      ...event,
      event_id: `dagobs.${randomUUID()}`,
      occurred_at: event.occurred_at ?? new Date().toISOString(),
    });
    const m = ensureMetrics(entry.tenant_id);
    const list = eventsByTenant.get(entry.tenant_id) ?? [];
    list.push(entry);
    if (list.length > safeMaxEvents) list.splice(0, list.length - safeMaxEvents);
    eventsByTenant.delete(entry.tenant_id);
    eventsByTenant.set(entry.tenant_id, list);

    if (entry.event_type === 'dag.trigger') {
      m.triggers_total += 1;
      if (entry.outcome === 'ACCEPTED') m.triggers_succeeded += 1;
      else if (entry.outcome === 'DEDUPLICATED') m.triggers_deduplicated += 1;
      else if (entry.outcome === 'REJECTED') {
        m.triggers_rejected += 1;
        if (entry.reason_code === 'POOL_EXHAUSTED' || entry.reason_code === 'DAG_POOL_EXHAUSTED') {
          m.pool_exhausted_total += 1;
        }
        if (entry.reason_code === 'DAG_KILL_SWITCH_ACTIVE') {
          m.kill_switch_blocked_total += 1;
        }
        if (entry.reason_code === 'DAG_INPUT_DAGPLAN_FORBIDDEN') {
          m.forbidden_dagplan_total += 1;
        }
      }
    } else if (entry.event_type === 'dag.schedule.tick') {
      m.schedule_ticks_total += 1;
      if (entry.reason_code === 'SCHEDULE_REENTRANT_SKIPPED') {
        m.schedule_skipped_reentrant += 1;
      }
    }
    return entry;
  }

  function snapshotForTenants(tenantIds: readonly string[], limit = 50): {
    metrics: DagTenantMetrics;
    recentEvents: DagObservabilityEvent[];
  } {
    const allowed = new Set(tenantIds.filter(Boolean));
    const agg: DagTenantMetrics = {
      triggers_total: 0,
      triggers_succeeded: 0,
      triggers_rejected: 0,
      triggers_deduplicated: 0,
      pool_exhausted_total: 0,
      kill_switch_blocked_total: 0,
      forbidden_dagplan_total: 0,
      schedule_ticks_total: 0,
      schedule_skipped_reentrant: 0,
    };
    const events: DagObservabilityEvent[] = [];
    for (const tid of allowed) {
      const m = metricsByTenant.get(tid);
      if (m) {
        agg.triggers_total += m.triggers_total;
        agg.triggers_succeeded += m.triggers_succeeded;
        agg.triggers_rejected += m.triggers_rejected;
        agg.triggers_deduplicated += m.triggers_deduplicated;
        agg.pool_exhausted_total += m.pool_exhausted_total;
        agg.kill_switch_blocked_total += m.kill_switch_blocked_total;
        agg.forbidden_dagplan_total += m.forbidden_dagplan_total;
        agg.schedule_ticks_total += m.schedule_ticks_total;
        agg.schedule_skipped_reentrant += m.schedule_skipped_reentrant;
      }
      const list = eventsByTenant.get(tid);
      if (list) events.push(...list);
    }
    events.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    return {
      metrics: agg,
      recentEvents: events.slice(0, Math.max(1, Math.min(limit, 200))),
    };
  }

  return {
    record,
    snapshotForTenants,
    trackedTenantCount: () => metricsByTenant.size,
    maxTenants: safeMaxTenants,
  };
}

export interface TriggerDagTaskRunInput {
  tenantId: string;
  actor: string;
  assignmentId: string;
  taskDefinitionVersionId: string;
  leaseId: string;
  marketSessionId: string;
  input: unknown;
  triggerSource: DagTriggerSource;
  idempotencyKey?: string | null;
  correlationId?: string | null;
  scheduleId?: string | null;
  autoDispatch?: boolean;
}

export interface TriggerDagTaskRunResult {
  ok: true;
  deduplicated: boolean;
  taskRunId: string;
  status: string;
  triggerSource: DagTriggerSource;
  correlationId: string;
  taskDefinitionId: string;
  taskDefinitionVersionId: string;
  frozenSpecDigest: string;
  leaseId: string;
  sessionId: string;
  poolSlotsActive: number;
  poolSlotsMax: number;
  killSwitchState: DagKillSwitchState;
}

export interface DagControlPlaneOrchestratorDeps {
  pool: Pool;
  env?: ControlPlaneEnv;
  killSwitch?: DagControlKillSwitch;
  observability?: ReturnType<typeof createDagObservabilityStore>;
  nowMs?: () => number;
}

export function createDagControlPlaneOrchestrator(deps: DagControlPlaneOrchestratorDeps) {
  const env = deps.env ?? process.env;
  const killSwitch = deps.killSwitch ?? createDagControlKillSwitch({ env });
  const observability = deps.observability ?? createDagObservabilityStore();
  const nowMs = deps.nowMs ?? (() => Date.now());
  // 单实例进程内幂等缓存与并发同 key in-flight 去重锁（F7）
  const idempotencyCache = new Map<string, TriggerDagTaskRunResult>();
  const inFlightIdempotency = new Map<string, Promise<TriggerDagTaskRunResult>>();

  const rememberIdempotency = (cacheKey: string, result: TriggerDagTaskRunResult) => {
    if (idempotencyCache.size >= DAG_IDEMPOTENCY_MAX_ENTRIES) {
      const oldest = idempotencyCache.keys().next().value;
      if (oldest) idempotencyCache.delete(oldest);
    }
    idempotencyCache.set(cacheKey, result);
  };

  async function writeControlAudit(
    db: Db,
    actor: string,
    resource: string,
    action: string,
    allowed: boolean,
    details: Record<string, unknown>,
  ): Promise<void> {
    try {
      await db.query(
        'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
        [actor, resource, action, JSON.stringify(details), allowed],
      );
    } catch {
      // 审计写入失败不覆盖原拒绝错误
    }
  }

  async function trigger(req: TriggerDagTaskRunInput, runtimeEnv: ControlPlaneEnv = env): Promise<TriggerDagTaskRunResult> {
    const startedAt = nowMs();
    const correlationId = textOf(req.correlationId) ?? `corr.${randomUUID()}`;
    const idempotencyKey = textOf(req.idempotencyKey);
    const maxSlots = resolveControlPlanePoolMaxSlots(runtimeEnv);

    // L0-2：唯一权威拒绝记录点；抛出的错误强制打标 `_dagObserved = true`，确保 catch 绝不二次写入。
    const recordRejected = async (
      status: number,
      code: string,
      message: string,
      ksState: DagKillSwitchState,
      extra: {
        taskDefinitionId?: string | null;
        frozenSpecDigest?: string | null;
        poolSlotsActive?: number | null;
        details?: Record<string, unknown>;
      } = {},
    ): Promise<never> => {
      const durationMs = Math.max(0, nowMs() - startedAt);
      observability.record({
        event_type: 'dag.trigger',
        tenant_id: req.tenantId,
        trigger_source: req.triggerSource,
        task_run_id: null,
        task_definition_id: extra.taskDefinitionId ?? null,
        frozen_spec_digest: extra.frozenSpecDigest ?? null,
        execution_mode: 'DAG_DETERMINISTIC',
        pool_slots_active: extra.poolSlotsActive ?? null,
        pool_slots_max: maxSlots,
        kill_switch_state: ksState,
        duration_ms: durationMs,
        outcome: 'REJECTED',
        reason_code: code,
        lease_id: textOf(req.leaseId),
        correlation_id: correlationId,
        schedule_id: textOf(req.scheduleId),
      });
      await writeControlAudit(deps.pool, req.actor, `dag-trigger:${req.assignmentId || '*'}`, 'run.task.create', false, {
        trigger_source: req.triggerSource,
        correlation_id: correlationId,
        reason_code: code,
        kill_switch_state: ksState,
        pool_slots_max: maxSlots,
        lease_id: textOf(req.leaseId),
        schedule_id: textOf(req.scheduleId),
      });
      const err: any = { status, code, message, _dagObserved: true, ...(extra.details ? { details: extra.details } : {}) };
      throw err;
    };

    const recordDeduplicated = (cached: TriggerDagTaskRunResult, ksState: DagKillSwitchState): TriggerDagTaskRunResult => {
      const durationMs = Math.max(0, nowMs() - startedAt);
      observability.record({
        event_type: 'dag.trigger',
        tenant_id: req.tenantId,
        trigger_source: req.triggerSource,
        task_run_id: cached.taskRunId,
        task_definition_id: cached.taskDefinitionId,
        frozen_spec_digest: cached.frozenSpecDigest,
        execution_mode: 'DAG_DETERMINISTIC',
        pool_slots_active: cached.poolSlotsActive,
        pool_slots_max: maxSlots,
        kill_switch_state: ksState,
        duration_ms: durationMs,
        outcome: 'DEDUPLICATED',
        reason_code: 'IDEMPOTENCY_REPLAY',
        lease_id: cached.leaseId,
        correlation_id: correlationId,
        schedule_id: textOf(req.scheduleId),
      });
      return { ...cached, deduplicated: true, correlationId };
    };

    // 1) Feature Flag 默认 OFF
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      await recordRejected(503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane trigger is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)', 'INACTIVE');
    }

    // 2) Obs 1 & L0-1：按全局 + 租户级评估 Kill-Switch（租户 A latch 仅阻断租户 A）
    const ks = killSwitch.evaluate(runtimeEnv, req.tenantId);
    if (ks.active) {
      await recordRejected(503, 'DAG_KILL_SWITCH_ACTIVE', 'DAG control-plane kill-switch is active', ks.state, {
        details: { killSwitchScope: ks.scope, killSwitchState: ks.state, errorCode: ks.errorCode },
      });
    }

    // 3) 双端红线：严禁 input.__dagPlan 注入
    if (hasForbiddenInputDagPlan(req.input)) {
      await recordRejected(400, 'DAG_INPUT_DAGPLAN_FORBIDDEN', 'input.__dagPlan injection is forbidden (OD-01)', ks.state);
    }
    if (req.input === undefined || req.input === null || !isPlainObject(req.input)) {
      await recordRejected(400, 'TASK_INPUT_REQUIRED', 'input must be a plain object', ks.state);
    }
    if (!nonEmpty(req.assignmentId) || !nonEmpty(req.taskDefinitionVersionId)) {
      await recordRejected(400, 'DAG_TRIGGER_FIELDS_REQUIRED', 'assignmentId and taskDefinitionVersionId are required', ks.state);
    }
    if (!nonEmpty(req.leaseId) || !nonEmpty(req.marketSessionId)) {
      await recordRejected(400, 'TASK_LEASE_BINDING_REQUIRED', 'leaseId and marketSessionId are required (zero-bypass Lease governance)', ks.state);
    }
    if (idempotencyKey && !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
      await recordRejected(400, 'IDEMPOTENCY_KEY_INVALID', 'idempotencyKey must match ^[A-Za-z0-9._:@/-]{4,160}$', ks.state);
    }

    // 4) 幂等去重命中（含 F7 并发同 key in-flight 去重锁，防止并发竞态双发）
    const cacheKey = idempotencyKey ? `${req.tenantId}\u0000${idempotencyKey}` : null;
    if (cacheKey && idempotencyCache.has(cacheKey)) {
      return recordDeduplicated(idempotencyCache.get(cacheKey)!, ks.state);
    }
    if (cacheKey && inFlightIdempotency.has(cacheKey)) {
      const shared = await inFlightIdempotency.get(cacheKey)!;
      return recordDeduplicated(shared, ks.state);
    }

    const executeTrigger = async (): Promise<TriggerDagTaskRunResult> => {
      let client: any = null;
      let inTx = false;
      try {
        // F9：pool.connect() 纳入 try 块，确保 DB 连接失败也能被结构化观测/metrics 单次记录且零泄漏
        client = await deps.pool.connect();

        // 5) 回读 Assignment（强制同租户、Ready、含完整 Grant 快照）
        const assignment = (await client.query(
          `SELECT a.*, ri.status AS instance_status, ri.accept_new_tasks AS instance_accept_new_tasks,
                  ri.runtime_type AS instance_runtime_type, ri.runtime_version AS instance_runtime_version,
                  pr.status AS release_status, pr.artifact_id, pr.content_digest,
                  ba.role_package_id, ba.runtime_type AS artifact_runtime_type,
                  ba.runtime_version AS artifact_runtime_version, ba.content_digest AS artifact_content_digest,
                  rp.assets, rp.policies, rp.content_digest AS role_package_content_digest,
                  n.tenant_id AS node_tenant_id
             FROM runtime_assignments a
             JOIN runtime_instance ri ON ri.id = a.runtime_instance_id
             JOIN node n ON n.id = ri.node_id
             JOIN package_release pr ON pr.id = a.desired_release_id
             JOIN build_artifact ba ON ba.id = pr.artifact_id
             JOIN role_package rp ON rp.id = ba.role_package_id
            WHERE a.id = $1`,
          [req.assignmentId.trim()],
        )).rows[0];
        if (!assignment) {
          await recordRejected(404, 'ASSIGNMENT_NOT_FOUND', 'runtime assignment not found', ks.state);
        }
        const assignmentTenantId = String(assignment.node_tenant_id ?? assignment.tenant_id ?? '').trim();
        if (!assignmentTenantId || assignmentTenantId !== req.tenantId) {
          await recordRejected(403, 'TENANT_ACCESS_DENIED', 'assignment belongs to another tenant', ks.state);
        }
        assertAssignmentGrantSnapshotComplete(assignment, 'DAG control-plane trigger');
        if (assignment.release_id !== assignment.desired_release_id || assignment.release_content_digest !== assignment.content_digest) {
          await recordRejected(409, 'ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH', 'assignment grant snapshot does not match desired release', ks.state);
        }
        if (!DEPLOYABLE_RELEASE_STATUSES.includes(assignment.release_status)) {
          await recordRejected(409, 'ASSIGNMENT_RELEASE_NOT_DEPLOYABLE', 'assignment release is not deployable', ks.state);
        }
        const observedMatches = assignment.observed_artifact_id === assignment.artifact_id
          && assignment.observed_digest === assignment.content_digest
          && assignment.observed_digest === assignment.release_content_digest;
        if (!assignmentStateAcceptsNewTasks(assignment.state) || !observedMatches || !assignment.accept_new_tasks || !assignment.observed_accept_new_tasks) {
          await recordRejected(409, 'ASSIGNMENT_NOT_READY', 'assignment is not ready to accept tasks', ks.state);
        }
        if (assignment.instance_status !== 'ready' || !assignment.instance_accept_new_tasks) {
          await recordRejected(409, 'INSTANCE_NOT_READY', 'runtime instance is not ready to accept tasks', ks.state);
        }

        // 6) 实时回读权威 Grant（撤权/过期即拒，不信任陈旧心跳投影）
        await assertAssignmentGrantAuthoritativeForTask(client, assignment, assignmentTenantId, new Date(nowMs()));

        // 7) 强制校验冻结 ASSEMBLED TaskDefinitionVersion + 静态 DAG 计划 + 可信投影
        const td = await requireAssembledTaskDefinitionForTaskRun(client, {
          taskDefinitionVersionId: req.taskDefinitionVersionId.trim(),
          assignmentId: req.assignmentId.trim(),
          assignment,
        });
        const taskId = `run.dag.${randomUUID()}`;
        const projected = projectFrozenTaskSpecForTaskRun(
          {
            id: taskId,
            task_definition_version_id: td.id,
            assembly_digest: td.assembly_digest,
            assignment_id: assignment.id,
            runtime_instance_id: assignment.runtime_instance_id,
            package_release_id: assignment.desired_release_id,
            artifact_id: assignment.artifact_id,
          },
          td,
          assignmentTenantId,
        );
        if (projected.frozen_task_spec_verified !== true || !isPlainObject(projected.frozen_task_spec_envelope)) {
          await recordRejected(409, 'DAG_SNAPSHOT_TAMPERED', 'frozen task_spec failed server integrity projection', ks.state);
        }
        const planCheck = validateFrozenDagSpecForControlPlane(projected.task_spec);
        if (!planCheck.ok) {
          await recordRejected(409, planCheck.code, planCheck.message, ks.state, {
            taskDefinitionId: td.task_definition_id,
          });
        }
        const verifiedTaskDefId = String(td.task_definition_id);
        const frozenSpecDigest = planCheck.ok ? planCheck.dagSpecDigest : td.assembly_digest;

        // 8) 原子事务：Grant 复核 + SessionLease 有效性/租户/未过期校验 + ExecutionPool <= 16 槽位检查 + 写 task_run & binding
        await client.query('BEGIN');
        inTx = true;
        await assertAssignmentGrantAuthoritativeForTask(client, assignment, assignmentTenantId, new Date(nowMs()));

        const lease = (await client.query(
          `SELECT lease_id, tenant_id, session_id, status, lease_generation, (expires_at <= now()) AS expired
             FROM market_lease WHERE lease_id = $1 FOR SHARE`,
          [req.leaseId.trim()],
        )).rows[0];
        if (!lease) {
          throw { status: 404, code: 'LEASE_NOT_FOUND', message: 'session lease not found' };
        }
        if (lease.tenant_id !== assignmentTenantId) {
          throw { status: 403, code: 'LEASE_TENANT_MISMATCH', message: 'session lease belongs to another tenant' };
        }
        if (lease.session_id !== req.marketSessionId.trim()) {
          throw { status: 409, code: 'LEASE_SESSION_MISMATCH', message: 'session lease does not belong to the requested market session' };
        }
        if (lease.status === 'EXPIRED' || lease.expired) {
          throw { status: 409, code: 'LEASE_EXPIRED', message: 'session lease has expired' };
        }
        if (lease.status !== 'ACTIVE') {
          throw { status: 409, code: 'LEASE_NOT_ACTIVE', message: `session lease status ${lease.status} is not ACTIVE` };
        }
        const session = (await client.query(
          'SELECT status, tenant_id FROM market_session WHERE session_id = $1',
          [req.marketSessionId.trim()],
        )).rows[0];
        if (!session || session.tenant_id !== assignmentTenantId) {
          throw { status: 404, code: 'SESSION_NOT_FOUND', message: 'market session not found' };
        }
        if (SESSION_NOT_BINDABLE_STATUSES.includes(session.status)) {
          throw { status: 409, code: 'SESSION_TERMINATED', message: `market session is ${session.status}` };
        }

        // 共享 ExecutionPool <= 16 槽位硬上限校验（按 runtime_instance_id 统计全部在途槽位占用任务）
        const activeCountRes = await client.query(
          `SELECT count(*)::int AS n FROM task_run
            WHERE runtime_instance_id = $1 AND status = ANY($2::text[])`,
          [assignment.runtime_instance_id, SLOT_OCCUPYING_STATUSES],
        );
        const activeSlots = Number(activeCountRes.rows[0]?.n ?? 0);
        if (activeSlots >= maxSlots) {
          throw {
            status: 409,
            code: 'POOL_EXHAUSTED',
            message: `ExecutionPool exhausted on instance ${assignment.runtime_instance_id} (${activeSlots}/${maxSlots} slots active)`,
            details: { pool_slots_active: activeSlots, pool_slots_max: maxSlots },
          };
        }

        const initialStatus = req.autoDispatch === false ? 'PENDING' : 'DISPATCHING';
        await client.query(
          `INSERT INTO task_run
             (id, runtime_instance_id, assignment_id, package_release_id, role_package_id, artifact_id,
              runtime_type, runtime_version, input, status, context_delivery_required, output_target, session_id,
              task_definition_version_id, role_package_release_digest, role_package_digest, artifact_digest,
              policy_snapshot_digest, authorization_snapshot_digest, assembly_digest)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,NULL,$11,$12,$13,$14,$15,$16,$17,$18)`,
          [
            taskId,
            assignment.runtime_instance_id,
            assignment.id,
            assignment.desired_release_id,
            assignment.role_package_id,
            assignment.artifact_id,
            assignment.artifact_runtime_type ?? assignment.instance_runtime_type ?? 'dsh',
            assignment.artifact_runtime_version ?? assignment.instance_runtime_version ?? '0.2.2-rc.1',
            req.input,
            initialStatus,
            lease.session_id,
            td.id,
            td.role_package_release_digest,
            td.role_package_digest,
            td.artifact_digest,
            td.policy_snapshot_digest,
            td.authorization_snapshot_digest,
            td.assembly_digest,
          ],
        );
        await client.query(
          `INSERT INTO task_run_lease_binding
             (binding_id, task_run_id, lease_id, tenant_id, session_id, lease_generation, status)
           VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE')`,
          [`trlb.${randomUUID()}`, taskId, lease.lease_id, assignmentTenantId, lease.session_id, Number(lease.lease_generation)],
        );
        await client.query('COMMIT');
        inTx = false;

        const postSlotsActive = initialStatus === 'DISPATCHING' ? activeSlots + 1 : activeSlots;
        recordDagTriggerMeta(taskId, {
          trigger_source: req.triggerSource,
          correlation_id: correlationId,
          schedule_id: textOf(req.scheduleId),
          idempotency_key: idempotencyKey,
          recorded_at: new Date(nowMs()).toISOString(),
        });

        const result: TriggerDagTaskRunResult = {
          ok: true,
          deduplicated: false,
          taskRunId: taskId,
          status: initialStatus,
          triggerSource: req.triggerSource,
          correlationId,
          taskDefinitionId: verifiedTaskDefId,
          taskDefinitionVersionId: td.id,
          frozenSpecDigest,
          leaseId: lease.lease_id,
          sessionId: lease.session_id,
          poolSlotsActive: postSlotsActive,
          poolSlotsMax: maxSlots,
          killSwitchState: ks.state,
        };
        if (cacheKey) rememberIdempotency(cacheKey, result);

        const durationMs = Math.max(0, nowMs() - startedAt);
        observability.record({
          event_type: 'dag.trigger',
          tenant_id: assignmentTenantId,
          trigger_source: req.triggerSource,
          task_run_id: taskId,
          task_definition_id: verifiedTaskDefId,
          frozen_spec_digest: frozenSpecDigest,
          execution_mode: 'DAG_DETERMINISTIC',
          pool_slots_active: postSlotsActive,
          pool_slots_max: maxSlots,
          kill_switch_state: ks.state,
          duration_ms: durationMs,
          outcome: 'ACCEPTED',
          reason_code: null,
          lease_id: lease.lease_id,
          correlation_id: correlationId,
          schedule_id: textOf(req.scheduleId),
        });
        await writeControlAudit(deps.pool, req.actor, `task-run:${taskId}`, 'run.task.create', true, {
          trigger_source: req.triggerSource,
          task_definition_id: verifiedTaskDefId,
          frozen_spec_digest: frozenSpecDigest,
          execution_mode: 'DAG_DETERMINISTIC',
          pool_slots_active: postSlotsActive,
          pool_slots_max: maxSlots,
          kill_switch_state: ks.state,
          duration_ms: durationMs,
          outcome: 'ACCEPTED',
          lease_id: lease.lease_id,
          correlation_id: correlationId,
          schedule_id: textOf(req.scheduleId),
        });
        return result;
      } catch (err: any) {
        if (inTx && client) await client.query('ROLLBACK').catch(() => {});
        inTx = false;
        if (isAssignmentGrantInvalidErrorCode(err?.code)) {
          try {
            const row = (await deps.pool.query(
              `SELECT a.grant_id, n.tenant_id FROM runtime_assignments a
                 JOIN runtime_instance ri ON ri.id = a.runtime_instance_id
                 JOIN node n ON n.id = ri.node_id
                WHERE a.id = $1`,
              [req.assignmentId],
            )).rows[0];
            if (row?.grant_id && row?.tenant_id) {
              await drainAssignmentsForGrant(deps.pool, {
                tenantId: String(row.tenant_id),
                grantId: String(row.grant_id),
                now: new Date(nowMs()),
              });
            }
          } catch {}
        }
        // L0-2 & F9：仅对未经 recordRejected 记录的外部/事务/连接异常补记 1 次，并打标防二次写入
        if (err && !err._dagObserved) {
          const reasonCode = textOf(err?.code) ?? 'DAG_CONTROL_PLANE_DB_ERROR';
          const durationMs = Math.max(0, nowMs() - startedAt);
          observability.record({
            event_type: 'dag.trigger',
            tenant_id: req.tenantId,
            trigger_source: req.triggerSource,
            task_run_id: null,
            task_definition_id: null,
            frozen_spec_digest: null,
            execution_mode: 'DAG_DETERMINISTIC',
            pool_slots_active: typeof err?.details?.pool_slots_active === 'number' ? err.details.pool_slots_active : null,
            pool_slots_max: maxSlots,
            kill_switch_state: ks.state,
            duration_ms: durationMs,
            outcome: 'REJECTED',
            reason_code: reasonCode,
            lease_id: textOf(req.leaseId),
            correlation_id: correlationId,
            schedule_id: textOf(req.scheduleId),
          });
          await writeControlAudit(deps.pool, req.actor, `dag-trigger:${req.assignmentId || '*'}`, 'run.task.create', false, {
            trigger_source: req.triggerSource,
            correlation_id: correlationId,
            reason_code: reasonCode,
            kill_switch_state: ks.state,
            pool_slots_max: maxSlots,
            lease_id: textOf(req.leaseId),
            schedule_id: textOf(req.scheduleId),
          });
          try { err._dagObserved = true; } catch {}
        }
        throw err;
      } finally {
        if (client) client.release();
      }
    };

    if (!cacheKey) {
      return executeTrigger();
    }
    const execPromise = executeTrigger();
    inFlightIdempotency.set(cacheKey, execPromise);
    try {
      return await execPromise;
    } finally {
      if (inFlightIdempotency.get(cacheKey) === execPromise) {
        inFlightIdempotency.delete(cacheKey);
      }
    }
  }

  return {
    trigger,
    killSwitch,
    observability,
  };
}

export interface DagScheduleSpec {
  scheduleId: string;
  tenantId: string;
  assignmentId: string;
  taskDefinitionVersionId: string;
  leaseId: string;
  marketSessionId: string;
  intervalMs: number;
  input: Record<string, unknown>;
  autoDispatch?: boolean;
  createdBy: string;
  startTimer?: boolean;
}

export interface DagScheduleView {
  scheduleId: string;
  tenantId: string;
  assignmentId: string;
  taskDefinitionVersionId: string;
  leaseId: string;
  marketSessionId: string;
  intervalMs: number;
  paused: boolean;
  inFlight: boolean;
  lastBucket: number | null;
  lastFiredAt: string | null;
  lastTaskRunId: string | null;
  lastOutcome: string | null;
  lastErrorCode: string | null;
  fireCount: number;
  skippedReentrantCount: number;
  deduplicatedCount: number;
  createdBy: string;
  createdAt: string;
}

/**
 * 确定性定时调度器（单实例进程内有界状态，0 DB Migration）：
 * - 受 `DAG_SCHEDULER_ENABLED` 默认 OFF 管控；
 * - F7：每租户上限（默认 64）+ 实例总上限（默认 256），超限确定性 429；
 * - 确定性防重入（`inFlight` 锁）+ 确定性时间桶防抖/幂等键（`sched:${scheduleId}:${bucket}`）；
 * - L0-1：受租户级 + 全局级 Kill-Switch 控制，`pauseForTenant(tenantId)` 严格按租户隔离；
 * - 100% 干净 `stop()` / `dispose()` 清理全部定时器，零定时器泄漏。
 */
export function createDagControlScheduler(options: {
  trigger: (req: TriggerDagTaskRunInput, runtimeEnv?: ControlPlaneEnv) => Promise<TriggerDagTaskRunResult>;
  killSwitch: DagControlKillSwitch;
  observability: ReturnType<typeof createDagObservabilityStore>;
  env?: ControlPlaneEnv;
  nowMs?: () => number;
  maxSchedulesPerTenant?: number;
  maxSchedulesTotal?: number;
}) {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? (() => Date.now());
  const maxPerTenant = Math.max(1, Number(options.maxSchedulesPerTenant ?? DAG_SCHEDULES_MAX_PER_TENANT) || DAG_SCHEDULES_MAX_PER_TENANT);
  const maxTotal = Math.max(1, Number(options.maxSchedulesTotal ?? DAG_SCHEDULES_MAX_TOTAL) || DAG_SCHEDULES_MAX_TOTAL);

  const schedules = new Map<string, {
    spec: DagScheduleSpec;
    paused: boolean;
    inFlight: boolean;
    lastBucket: number | null;
    lastFiredAt: string | null;
    lastTaskRunId: string | null;
    lastOutcome: string | null;
    lastErrorCode: string | null;
    fireCount: number;
    skippedReentrantCount: number;
    deduplicatedCount: number;
    createdAt: string;
    timer: ReturnType<typeof setInterval> | null;
  }>();
  // O6：按租户命名空间隔离 scheduleId，彻底消除跨租户 409 存在性预言机
  const scheduleKey = (tenantId: string, scheduleId: string) => `${tenantId}\u0000${scheduleId}`;
  let disposed = false;

  const toView = (entry: NonNullable<ReturnType<typeof schedules.get>>): DagScheduleView => ({
    scheduleId: entry.spec.scheduleId,
    tenantId: entry.spec.tenantId,
    assignmentId: entry.spec.assignmentId,
    taskDefinitionVersionId: entry.spec.taskDefinitionVersionId,
    leaseId: entry.spec.leaseId,
    marketSessionId: entry.spec.marketSessionId,
    intervalMs: entry.spec.intervalMs,
    paused: entry.paused,
    inFlight: entry.inFlight,
    lastBucket: entry.lastBucket,
    lastFiredAt: entry.lastFiredAt,
    lastTaskRunId: entry.lastTaskRunId,
    lastOutcome: entry.lastOutcome,
    lastErrorCode: entry.lastErrorCode,
    fireCount: entry.fireCount,
    skippedReentrantCount: entry.skippedReentrantCount,
    deduplicatedCount: entry.deduplicatedCount,
    createdBy: entry.spec.createdBy,
    createdAt: entry.createdAt,
  });

  function clearScheduleTimer(entry: NonNullable<ReturnType<typeof schedules.get>>): void {
    if (entry.timer) {
      clearInterval(entry.timer);
      entry.timer = null;
    }
  }

  function startScheduleTimer(entry: NonNullable<ReturnType<typeof schedules.get>>, runtimeEnv: ControlPlaneEnv): void {
    clearScheduleTimer(entry);
    if (disposed || entry.paused || entry.spec.startTimer === false) return;
    entry.timer = setInterval(() => {
      void fireSchedule(entry.spec.scheduleId, {
        tenantId: entry.spec.tenantId,
        runtimeEnv,
      }).catch(() => {});
    }, entry.spec.intervalMs);
    if (typeof (entry.timer as any).unref === 'function') {
      (entry.timer as any).unref();
    }
  }

  function registerSchedule(spec: DagScheduleSpec, runtimeEnv: ControlPlaneEnv = env): DagScheduleView {
    if (disposed) {
      throw { status: 503, code: 'DAG_SCHEDULER_DISPOSED', message: 'DAG scheduler has been disposed' };
    }
    if (!isDagSchedulerEnabled(runtimeEnv)) {
      throw { status: 503, code: 'DAG_SCHEDULER_DISABLED', message: 'DAG deterministic scheduler is disabled (DAG_SCHEDULER_ENABLED is OFF)' };
    }
    if (!SCHEDULE_ID_RE.test(spec.scheduleId)) {
      throw { status: 400, code: 'SCHEDULE_ID_INVALID', message: 'scheduleId must match ^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$' };
    }
    const key = scheduleKey(spec.tenantId, spec.scheduleId);
    if (schedules.has(key)) {
      throw { status: 409, code: 'SCHEDULE_ALREADY_EXISTS', message: `schedule "${spec.scheduleId}" already exists` };
    }
    // F7：实例总量与每租户调度表上限防内存耗尽
    if (schedules.size >= maxTotal) {
      throw {
        status: 429,
        code: 'SCHEDULE_CAPACITY_EXCEEDED',
        message: `scheduler reached instance capacity limit (${maxTotal})`,
        details: { maxSchedulesTotal: maxTotal },
      };
    }
    let tenantCount = 0;
    for (const existing of schedules.values()) {
      if (existing.spec.tenantId === spec.tenantId) tenantCount += 1;
    }
    if (tenantCount >= maxPerTenant) {
      throw {
        status: 429,
        code: 'SCHEDULE_TENANT_LIMIT_EXCEEDED',
        message: `tenant "${spec.tenantId}" reached schedule limit (${maxPerTenant})`,
        details: { maxSchedulesPerTenant: maxPerTenant },
      };
    }
    if (!Number.isInteger(spec.intervalMs) || spec.intervalMs < DAG_SCHEDULE_MIN_INTERVAL_MS || spec.intervalMs > DAG_SCHEDULE_MAX_INTERVAL_MS) {
      throw {
        status: 400,
        code: 'SCHEDULE_INTERVAL_INVALID',
        message: `intervalMs must be an integer in ${DAG_SCHEDULE_MIN_INTERVAL_MS}..${DAG_SCHEDULE_MAX_INTERVAL_MS}`,
      };
    }
    if (hasForbiddenInputDagPlan(spec.input)) {
      throw { status: 400, code: 'DAG_INPUT_DAGPLAN_FORBIDDEN', message: 'schedule input.__dagPlan injection is forbidden (OD-01)' };
    }
    if (!isPlainObject(spec.input)) {
      throw { status: 400, code: 'TASK_INPUT_REQUIRED', message: 'schedule input must be a plain object' };
    }

    const entry = {
      spec: { ...spec, input: structuredClone(spec.input) },
      paused: false,
      inFlight: false,
      lastBucket: null as number | null,
      lastFiredAt: null as string | null,
      lastTaskRunId: null as string | null,
      lastOutcome: null as string | null,
      lastErrorCode: null as string | null,
      fireCount: 0,
      skippedReentrantCount: 0,
      deduplicatedCount: 0,
      createdAt: new Date(nowMs()).toISOString(),
      timer: null as ReturnType<typeof setInterval> | null,
    };
    schedules.set(key, entry);
    startScheduleTimer(entry, runtimeEnv);
    return toView(entry);
  }

  async function fireSchedule(
    scheduleId: string,
    opts: { tenantId: string; nowMs?: number; actor?: string; runtimeEnv?: ControlPlaneEnv },
  ): Promise<{
    fired: boolean;
    deduplicated?: boolean;
    skippedReason?: string;
    bucket: number;
    idempotencyKey: string;
    result?: TriggerDagTaskRunResult;
  }> {
    const runtimeEnv = opts.runtimeEnv ?? env;
    const entry = schedules.get(scheduleKey(opts.tenantId, scheduleId));
    if (!entry || entry.spec.tenantId !== opts.tenantId) {
      throw { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'schedule not found' };
    }
    const tickTime = opts.nowMs ?? nowMs();
    const bucket = Math.floor(tickTime / entry.spec.intervalMs);
    const idempotencyKey = `sched:${entry.spec.scheduleId}:${bucket}`;

    if (disposed || !isDagSchedulerEnabled(runtimeEnv)) {
      return { fired: false, skippedReason: 'DAG_SCHEDULER_DISABLED', bucket, idempotencyKey };
    }
    if (entry.paused) {
      return { fired: false, skippedReason: 'SCHEDULE_PAUSED', bucket, idempotencyKey };
    }
    const ks = options.killSwitch.evaluate(runtimeEnv, entry.spec.tenantId);
    if (ks.active) {
      entry.lastOutcome = 'REJECTED';
      entry.lastErrorCode = 'DAG_KILL_SWITCH_ACTIVE';
      options.observability.record({
        event_type: 'dag.schedule.tick',
        tenant_id: entry.spec.tenantId,
        trigger_source: 'control_schedule',
        task_run_id: null,
        task_definition_id: null,
        frozen_spec_digest: null,
        execution_mode: 'DAG_DETERMINISTIC',
        pool_slots_active: null,
        pool_slots_max: resolveControlPlanePoolMaxSlots(runtimeEnv),
        kill_switch_state: ks.state,
        duration_ms: 0,
        outcome: 'REJECTED',
        reason_code: 'DAG_KILL_SWITCH_ACTIVE',
        lease_id: entry.spec.leaseId,
        correlation_id: `sched-corr.${entry.spec.scheduleId}.${bucket}`,
        schedule_id: entry.spec.scheduleId,
      });
      return { fired: false, skippedReason: 'DAG_KILL_SWITCH_ACTIVE', bucket, idempotencyKey };
    }

    // 确定性防重入（并发/重入 tick 直接跳过，不叠发）
    if (entry.inFlight) {
      entry.skippedReentrantCount += 1;
      options.observability.record({
        event_type: 'dag.schedule.tick',
        tenant_id: entry.spec.tenantId,
        trigger_source: 'control_schedule',
        task_run_id: null,
        task_definition_id: null,
        frozen_spec_digest: null,
        execution_mode: 'DAG_DETERMINISTIC',
        pool_slots_active: null,
        pool_slots_max: resolveControlPlanePoolMaxSlots(runtimeEnv),
        kill_switch_state: ks.state,
        duration_ms: 0,
        outcome: 'SCHEDULE_TICK',
        reason_code: 'SCHEDULE_REENTRANT_SKIPPED',
        lease_id: entry.spec.leaseId,
        correlation_id: `sched-corr.${entry.spec.scheduleId}.${bucket}`,
        schedule_id: entry.spec.scheduleId,
      });
      return { fired: false, skippedReason: 'SCHEDULE_REENTRANT_SKIPPED', bucket, idempotencyKey };
    }

    // 确定性防抖/同桶去重
    if (entry.lastBucket === bucket && entry.lastTaskRunId) {
      entry.deduplicatedCount += 1;
      return { fired: false, deduplicated: true, skippedReason: 'SCHEDULE_BUCKET_DEDUPLICATED', bucket, idempotencyKey };
    }

    entry.inFlight = true;
    try {
      const result = await options.trigger({
        tenantId: entry.spec.tenantId,
        actor: opts.actor ?? `scheduler:${entry.spec.scheduleId}`,
        assignmentId: entry.spec.assignmentId,
        taskDefinitionVersionId: entry.spec.taskDefinitionVersionId,
        leaseId: entry.spec.leaseId,
        marketSessionId: entry.spec.marketSessionId,
        input: entry.spec.input,
        triggerSource: 'control_schedule',
        idempotencyKey,
        correlationId: `sched-corr.${entry.spec.scheduleId}.${bucket}`,
        scheduleId: entry.spec.scheduleId,
        autoDispatch: entry.spec.autoDispatch,
      }, runtimeEnv);
      entry.lastBucket = bucket;
      entry.lastFiredAt = new Date(tickTime).toISOString();
      entry.lastTaskRunId = result.taskRunId;
      entry.lastOutcome = result.deduplicated ? 'DEDUPLICATED' : 'ACCEPTED';
      entry.lastErrorCode = null;
      if (result.deduplicated) entry.deduplicatedCount += 1;
      else entry.fireCount += 1;
      return { fired: !result.deduplicated, deduplicated: result.deduplicated, bucket, idempotencyKey, result };
    } catch (err: any) {
      entry.lastOutcome = 'REJECTED';
      entry.lastErrorCode = textOf(err?.code) ?? 'SCHEDULE_TRIGGER_FAILED';
      throw err;
    } finally {
      entry.inFlight = false;
    }
  }

  function pause(scheduleId: string, tenantId: string): DagScheduleView {
    const entry = schedules.get(scheduleKey(tenantId, scheduleId));
    if (!entry || entry.spec.tenantId !== tenantId) {
      throw { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'schedule not found' };
    }
    entry.paused = true;
    clearScheduleTimer(entry);
    return toView(entry);
  }

  function resume(scheduleId: string, tenantId: string, runtimeEnv: ControlPlaneEnv = env): DagScheduleView {
    const entry = schedules.get(scheduleKey(tenantId, scheduleId));
    if (!entry || entry.spec.tenantId !== tenantId) {
      throw { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'schedule not found' };
    }
    if (options.killSwitch.isActive(runtimeEnv, tenantId)) {
      throw { status: 503, code: 'DAG_KILL_SWITCH_ACTIVE', message: 'cannot resume schedule while kill-switch is active' };
    }
    entry.paused = false;
    startScheduleTimer(entry, runtimeEnv);
    return toView(entry);
  }

  /** L0-1：仅暂停指定租户的定时调度，绝不影响其他租户。 */
  function pauseForTenant(tenantId: string): number {
    let count = 0;
    for (const entry of schedules.values()) {
      if (entry.spec.tenantId !== tenantId) continue;
      if (!entry.paused) count += 1;
      entry.paused = true;
      clearScheduleTimer(entry);
    }
    return count;
  }

  /** 全局 Kill-Switch 专用（仅 platform-admin 可调用）：暂停全部租户定时调度。 */
  function pauseAll(): number {
    let count = 0;
    for (const entry of schedules.values()) {
      if (!entry.paused) count += 1;
      entry.paused = true;
      clearScheduleTimer(entry);
    }
    return count;
  }

  function listForTenants(tenantIds: readonly string[]): DagScheduleView[] {
    const allowed = new Set(tenantIds.filter(Boolean));
    const items: DagScheduleView[] = [];
    for (const entry of schedules.values()) {
      if (allowed.has(entry.spec.tenantId)) items.push(toView(entry));
    }
    return items.sort((a, b) => a.scheduleId.localeCompare(b.scheduleId) || a.tenantId.localeCompare(b.tenantId));
  }

  function activeTimerCount(): number {
    let n = 0;
    for (const entry of schedules.values()) {
      if (entry.timer !== null) n += 1;
    }
    return n;
  }

  function activeTimerCountForTenants(tenantIds: readonly string[]): number {
    const allowed = new Set(tenantIds.filter(Boolean));
    let n = 0;
    for (const entry of schedules.values()) {
      if (allowed.has(entry.spec.tenantId) && entry.timer !== null) n += 1;
    }
    return n;
  }

  function stop(): void {
    for (const entry of schedules.values()) {
      entry.paused = true;
      clearScheduleTimer(entry);
    }
  }

  function dispose(): void {
    disposed = true;
    stop();
    schedules.clear();
  }

  return {
    registerSchedule,
    fireSchedule,
    pause,
    resume,
    pauseForTenant,
    pauseAll,
    listForTenants,
    activeTimerCount,
    activeTimerCountForTenants,
    stop,
    dispose,
  };
}

export interface RegisterDagControlPlaneOptions {
  env?: ControlPlaneEnv;
  killSwitch?: DagControlKillSwitch;
  killSwitchFile?: string | null;
  killSwitchStatFn?: (path: string) => unknown;
  killSwitchAuditCooldownMs?: number;
  maxLatchedTenants?: number;
  onKillSwitchAudit?: (event: Record<string, unknown>) => void;
  observability?: ReturnType<typeof createDagObservabilityStore>;
  maxObservabilityTenants?: number;
  nowMs?: () => number;
  maxSchedulesPerTenant?: number;
  maxSchedulesTotal?: number;
}

function fail(reply: FastifyReply, status: number, code: string, message: string, details?: Record<string, unknown>) {
  return reply.code(status).send({ error: { code, message, ...(details ? { details } : {}) } });
}

function buildRouteRequestHash(entry: RouteSecurityEntry, req: FastifyRequest): string {
  const query = { ...((req.query as Record<string, unknown>) ?? {}) };
  for (const key of ['tenantId', 'tenant', 'user', 'actor', 'principal']) delete query[key];
  return canonicalRequestHash({
    method: req.method,
    routeTemplate: entry.path,
    pathParameters: (req.params as Record<string, unknown>) ?? {},
    query,
    body: req.method === 'GET' ? null : (req.body ?? null),
  });
}

async function authorizeDagControlPdp(
  pool: Pool,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  reply: FastifyReply,
  tenantId: string,
  resource: string,
): Promise<boolean> {
  if (!(await authorizeRouteOrDeny(pool, entry, req, reply, { resource, targetTenantId: tenantId }))) {
    return false;
  }
  if (process.env.AUTH_DISABLED === 'true') return true;
  const principal = buildPrincipal((req as any).auth, { requestedTenantId: tenantId });
  if (!principal) {
    await denyRoute(pool, entry, req, reply, {
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
      message: 'an authenticated principal is required',
    }, { resource });
    return false;
  }
  if (hasAnyRole((req as any).auth, PLATFORM_ADMIN_ROLES)) return true;
  const requestHash = buildRouteRequestHash(entry, req);
  try {
    const evaluation = await evaluateDecision(pool, principal, {
      action: entry.security.action ?? 'run.task.read',
      resource,
      requestHash,
      selectedTenantId: tenantId,
      scope: tenantId,
    });
    if (evaluation.decision.effect !== 'PERMIT') {
      await denyRoute(pool, entry, req, reply, {
        status: 403,
        code: 'ACTION_DENIED',
        message: `PDP denied ${entry.security.action ?? 'action'} on ${resource} (${evaluation.decision.reasonCode})`,
      }, { resource, dataScope: { decisionId: evaluation.decision.decisionId } });
      return false;
    }
    return true;
  } catch {
    reply.code(503).send({
      error: {
        code: 'AUTHORIZATION_UNAVAILABLE',
        message: 'policy decision point unavailable (fail-closed)',
        requestId: routeRequestId(req),
      },
    });
    return false;
  }
}

/**
 * F6：多租户 GET 端点逐租户 PDP 授权过滤。
 * 绝不只对 `scope[0]` 调一次 PDP 就放行全部 membership 租户：
 * 对候选集合中每一个 `tenantId` 单独调用 `evaluateDecision`，仅保留返回 `PERMIT` 的租户；
 * 若显式指定了 `?tenantId=` 且被拒绝，或全部候选租户均被拒绝，则 fail-closed 返回 403。
 */
async function resolveAuthorizedDagTenants(
  pool: Pool,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  reply: FastifyReply,
  resourcePrefix: string,
): Promise<string[] | null> {
  const requestedTenant = textOf((req.query as any)?.tenantId);
  let candidates: string[];
  try {
    candidates = tenantScope(req, requestedTenant ?? undefined);
  } catch (err: any) {
    fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    return null;
  }
  const effectiveCandidates = candidates.length ? candidates : ['default'];
  if (!(await authorizeRouteOrDeny(pool, entry, req, reply, {
    resource: `${resourcePrefix}:${effectiveCandidates[0]}`,
    targetTenantId: effectiveCandidates[0],
  }))) {
    return null;
  }
  if (process.env.AUTH_DISABLED === 'true' || hasAnyRole((req as any).auth, PLATFORM_ADMIN_ROLES)) {
    return effectiveCandidates;
  }

  const requestHash = buildRouteRequestHash(entry, req);
  const action = entry.security.action ?? 'run.task.read';
  const permitted: string[] = [];
  let lastReason = 'DEFAULT_DENY';
  let lastDecisionId: string | null = null;
  for (const tid of effectiveCandidates) {
    const principal = buildPrincipal((req as any).auth, { requestedTenantId: tid });
    if (!principal) {
      await denyRoute(pool, entry, req, reply, {
        status: 401,
        code: 'AUTHENTICATION_REQUIRED',
        message: 'an authenticated principal is required',
      }, { resource: `${resourcePrefix}:${tid}` });
      return null;
    }
    try {
      const evaluation = await evaluateDecision(pool, principal, {
        action,
        resource: `${resourcePrefix}:${tid}`,
        requestHash,
        selectedTenantId: tid,
        scope: tid,
      });
      if (evaluation.decision.effect === 'PERMIT') {
        permitted.push(tid);
      } else {
        lastReason = evaluation.decision.reasonCode;
        lastDecisionId = evaluation.decision.decisionId;
      }
    } catch {
      reply.code(503).send({
        error: {
          code: 'AUTHORIZATION_UNAVAILABLE',
          message: 'policy decision point unavailable (fail-closed)',
          requestId: routeRequestId(req),
        },
      });
      return null;
    }
  }

  if (permitted.length === 0) {
    await denyRoute(pool, entry, req, reply, {
      status: 403,
      code: 'ACTION_DENIED',
      message: `PDP denied ${action} on all requested tenants (${lastReason})`,
    }, {
      resource: `${resourcePrefix}:${requestedTenant ?? effectiveCandidates.join(',')}`,
      dataScope: { decisionId: lastDecisionId, requestedTenant },
    });
    return null;
  }
  return permitted;
}

/**
 * 注册 PR-A Phase 2 控制面 DAG 触发、确定性定时调度、Kill-Switch 与可观测只读路由。
 * 全部 8 条路由均受 `DAG_CONTROL_PLANE_ENABLED`（默认 OFF → 503）保护；
 * 定时调度另受 `DAG_SCHEDULER_ENABLED`（默认 OFF → 503）保护。
 */
export function registerDagControlPlaneRoutes(
  app: FastifyInstance,
  pool: Pool,
  options: RegisterDagControlPlaneOptions = {},
) {
  const getEnv = () => options.env ?? process.env;
  const observability = options.observability ?? createDagObservabilityStore(
    DAG_MAX_OBSERVABILITY_EVENTS,
    options.maxObservabilityTenants ?? DAG_OBSERVABILITY_MAX_TENANTS,
  );

  // F5 & O4：为控制面 Kill-Switch 接入结构化 onAudit 回调（状态跃迁去重 + 冷却窗口限频，同步写可观测事件与 authz_log）
  const emitKillSwitchAudit = (evt: Record<string, unknown>) => {
    if (typeof options.onKillSwitchAudit === 'function') {
      try { options.onKillSwitchAudit(evt); } catch {}
    }
    const auditTenant = textOf(evt.tenant_id) ?? '__global__';
    const eventType = String(evt.eventType ?? 'dag.kill_switch.fs_error_fail_closed');
    const isRecovered = eventType === 'dag.kill_switch.recovered';
    const ksState = (textOf(evt.kill_switch_state) as DagKillSwitchState | null)
      ?? (isRecovered ? 'INACTIVE' : 'FS_ERROR_FAIL_CLOSED');
    const reasonCode = isRecovered ? null : String(evt.reason_code ?? 'DAG_KILL_SWITCH_ACTIVE');
    observability.record({
      event_type: eventType,
      tenant_id: auditTenant,
      trigger_source: 'control_schedule',
      task_run_id: null,
      task_definition_id: null,
      frozen_spec_digest: null,
      execution_mode: 'DAG_DETERMINISTIC',
      pool_slots_active: null,
      pool_slots_max: resolveControlPlanePoolMaxSlots(getEnv()),
      kill_switch_state: ksState,
      duration_ms: 0,
      outcome: isRecovered ? 'KILL_SWITCH_CHANGED' : 'REJECTED',
      reason_code: reasonCode,
      lease_id: null,
      correlation_id: null,
      schedule_id: null,
    });
    void writeRouteAudit(pool, {
      actor: 'system:dag-kill-switch',
      resource: 'dag-kill-switch:global',
      action: 'run.task.control',
      requestId: 'dag-kill-switch-audit',
      reason: isRecovered ? 'DAG_KILL_SWITCH_RECOVERED' : String(evt.reason_code ?? 'DAG_KILL_SWITCH_ACTIVE'),
      allowed: isRecovered,
      dataScope: {
        eventType,
        kill_switch_state: ksState,
        error_code: evt.error_code ?? null,
        transition: evt.transition ?? null,
        suppressed_count: typeof evt.suppressed_count === 'number' ? evt.suppressed_count : 0,
      },
    }).catch(() => {});
  };

  const killSwitch = options.killSwitch ?? createDagControlKillSwitch({
    env: options.env,
    killSwitchFile: options.killSwitchFile,
    statFn: options.killSwitchStatFn,
    onAudit: emitKillSwitchAudit,
    auditCooldownMs: options.killSwitchAuditCooldownMs,
    nowMs: options.nowMs,
    maxLatchedTenants: options.maxLatchedTenants,
  });
  const orchestrator = createDagControlPlaneOrchestrator({
    pool,
    env: options.env,
    killSwitch,
    observability,
    nowMs: options.nowMs,
  });
  const scheduler = createDagControlScheduler({
    trigger: (req, runtimeEnv) => orchestrator.trigger(req, runtimeEnv),
    killSwitch,
    observability,
    env: options.env,
    nowMs: options.nowMs,
    maxSchedulesPerTenant: options.maxSchedulesPerTenant,
    maxSchedulesTotal: options.maxSchedulesTotal,
  });

  // 优雅停机：Fastify 关闭时 100% 清理全部定时调度器，零定时器泄漏
  app.addHook('onClose', async () => {
    scheduler.dispose();
  });

  // 1) 控制面手动触发 DAG TaskRun
  app.post('/api/v1/dag/triggers', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    let tenantId: string;
    try {
      tenantId = singleTenant(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagTriggerCreate, req, reply, tenantId, `dag-trigger:${tenantId}`))) {
      return;
    }
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane trigger is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)');
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const headerIdem = textOf(req.headers?.['idempotency-key']);
    try {
      const result = await orchestrator.trigger({
        tenantId,
        actor: routeActor(req.auth),
        assignmentId: String(body.assignmentId ?? ''),
        taskDefinitionVersionId: String(body.taskDefinitionVersionId ?? ''),
        leaseId: String(body.leaseId ?? ''),
        marketSessionId: String(body.marketSessionId ?? body.sessionId ?? ''),
        input: body.input,
        triggerSource: 'control_manual',
        idempotencyKey: headerIdem ?? textOf(body.idempotencyKey),
        correlationId: textOf(body.correlationId) ?? routeRequestId(req),
        autoDispatch: body.autoDispatch !== false,
      }, runtimeEnv);
      return result;
    } catch (err: any) {
      return fail(reply, err?.status ?? 500, err?.code ?? 'DAG_TRIGGER_FAILED', err?.message ?? 'trigger failed', err?.details);
    }
  });

  // 2) 查询定时调度列表（F6：逐租户 PDP 过滤 + L0-1 Flag Gate + O4 单次全局哨兵评估）
  app.get('/api/v1/dag/schedules', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    const permittedTenants = await resolveAuthorizedDagTenants(pool, ROUTE_SECURITY.dagScheduleList, req, reply, 'dag-schedule');
    if (!permittedTenants) return;
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)');
    }
    const ksBatch = killSwitch.evaluateForTenants(runtimeEnv, permittedTenants);
    return {
      schedulerEnabled: isDagSchedulerEnabled(runtimeEnv),
      killSwitch: ksBatch.primary,
      tenantKillSwitches: ksBatch.byTenant,
      items: scheduler.listForTenants(permittedTenants),
    };
  });

  // 3) 注册确定性定时调度
  app.post('/api/v1/dag/schedules', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    let tenantId: string;
    try {
      tenantId = singleTenant(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagScheduleCreate, req, reply, tenantId, `dag-schedule:${tenantId}`))) {
      return;
    }
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)');
    }
    if (!isDagSchedulerEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_SCHEDULER_DISABLED', 'DAG scheduler is disabled (DAG_SCHEDULER_ENABLED is OFF)');
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const scheduleId = textOf(body.scheduleId) ?? `sched.${randomUUID().slice(0, 12)}`;
    try {
      const created = scheduler.registerSchedule({
        scheduleId,
        tenantId,
        assignmentId: String(body.assignmentId ?? '').trim(),
        taskDefinitionVersionId: String(body.taskDefinitionVersionId ?? '').trim(),
        leaseId: String(body.leaseId ?? '').trim(),
        marketSessionId: String(body.marketSessionId ?? body.sessionId ?? '').trim(),
        intervalMs: Number(body.intervalMs),
        input: isPlainObject(body.input) ? body.input : (body.input as any),
        autoDispatch: body.autoDispatch !== false,
        createdBy: routeActor(req.auth),
        startTimer: body.startTimer !== false,
      }, runtimeEnv);
      await writeRouteAudit(pool, {
        actor: routeActor(req.auth),
        resource: `dag-schedule:${created.scheduleId}`,
        action: 'run.task.create',
        requestId: routeRequestId(req),
        reason: 'DAG_SCHEDULE_REGISTERED',
        allowed: true,
        dataScope: { tenantId, scheduleId: created.scheduleId, intervalMs: created.intervalMs },
      });
      return created;
    } catch (err: any) {
      return fail(reply, err?.status ?? 500, err?.code ?? 'DAG_SCHEDULE_REGISTER_FAILED', err?.message ?? 'failed to register schedule', err?.details);
    }
  });

  // 4) 暂停 / 恢复 / 确定性触发指定调度
  app.post('/api/v1/dag/schedules/:id/pause', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    let tenantId: string;
    try {
      tenantId = singleTenant(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    const scheduleId = String(req.params?.id ?? '');
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagSchedulePause, req, reply, tenantId, `dag-schedule:${scheduleId}`))) {
      return;
    }
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled');
    }
    try {
      return scheduler.pause(scheduleId, tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 500, err?.code ?? 'SCHEDULE_PAUSE_FAILED', err?.message ?? 'pause failed');
    }
  });

  app.post('/api/v1/dag/schedules/:id/resume', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    let tenantId: string;
    try {
      tenantId = singleTenant(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    const scheduleId = String(req.params?.id ?? '');
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagScheduleResume, req, reply, tenantId, `dag-schedule:${scheduleId}`))) {
      return;
    }
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled');
    }
    try {
      return scheduler.resume(scheduleId, tenantId, runtimeEnv);
    } catch (err: any) {
      return fail(reply, err?.status ?? 500, err?.code ?? 'SCHEDULE_RESUME_FAILED', err?.message ?? 'resume failed');
    }
  });

  app.post('/api/v1/dag/schedules/:id/fire', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    let tenantId: string;
    try {
      tenantId = singleTenant(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    const scheduleId = String(req.params?.id ?? '');
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagScheduleFire, req, reply, tenantId, `dag-schedule:${scheduleId}`))) {
      return;
    }
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled');
    }
    try {
      return await scheduler.fireSchedule(scheduleId, {
        tenantId,
        actor: routeActor(req.auth),
        runtimeEnv,
      });
    } catch (err: any) {
      return fail(reply, err?.status ?? 500, err?.code ?? 'SCHEDULE_FIRE_FAILED', err?.message ?? 'fire failed', err?.details);
    }
  });

  // 5) 控制面独立 Kill-Switch（L0-1：Flag Gate 503 + 租户级隔离 / 全局级仅 platform-admin）
  app.post('/api/v1/dag/kill-switch', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    const body = isPlainObject(req.body) ? req.body : {};
    const scopeRaw = body.scope === undefined || body.scope === null || body.scope === ''
      ? 'tenant'
      : String(body.scope).trim().toLowerCase();
    if (scopeRaw !== 'tenant' && scopeRaw !== 'global') {
      return fail(reply, 400, 'KILL_SWITCH_SCOPE_INVALID', 'scope must be "tenant" or "global"');
    }
    const action = String(body.action ?? '').trim().toLowerCase();

    if (scopeRaw === 'global') {
      // L0-1：全局 Kill-Switch 严格仅允许 platform-admin，普通租户主体即使有 PDP PERMIT 一律 403 fail-closed
      if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.dagKillSwitchControl, req, reply, { resource: 'dag-kill-switch:global' }))) {
        return;
      }
      if (process.env.AUTH_DISABLED !== 'true' && !hasAnyRole(req.auth, PLATFORM_ADMIN_ROLES)) {
        await denyRoute(pool, ROUTE_SECURITY.dagKillSwitchControl, req, reply, {
          status: 403,
          code: 'ACTION_DENIED',
          message: 'global DAG kill-switch requires a platform administrator role',
        }, { resource: 'dag-kill-switch:global', dataScope: { requestedScope: 'global' } });
        return;
      }
      if (!isDagControlPlaneEnabled(runtimeEnv)) {
        return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)');
      }
      if (action !== 'engage' && action !== 'disengage') {
        return fail(reply, 400, 'KILL_SWITCH_ACTION_INVALID', 'action must be "engage" or "disengage"');
      }
      let pausedSchedules = 0;
      if (action === 'engage') {
        killSwitch.engageGlobal(textOf(body.reason) ?? 'PLATFORM_ADMIN_ENGAGED');
        pausedSchedules = scheduler.pauseAll();
      } else {
        killSwitch.disengageGlobal();
      }
      const status = killSwitch.evaluate(runtimeEnv);
      const auditTenant = textOf(req.auth?.defaultTenantId) ?? '__global__';
      observability.record({
        event_type: 'dag.kill_switch.control',
        tenant_id: auditTenant,
        trigger_source: 'control_manual',
        task_run_id: null,
        task_definition_id: null,
        frozen_spec_digest: null,
        execution_mode: 'DAG_DETERMINISTIC',
        pool_slots_active: null,
        pool_slots_max: resolveControlPlanePoolMaxSlots(runtimeEnv),
        kill_switch_state: status.state,
        duration_ms: 0,
        outcome: 'KILL_SWITCH_CHANGED',
        reason_code: action === 'engage' ? 'DAG_KILL_SWITCH_ACTIVE' : 'DAG_KILL_SWITCH_DISENGAGED',
        lease_id: null,
        correlation_id: routeRequestId(req),
        schedule_id: null,
      });
      await writeRouteAudit(pool, {
        actor: routeActor(req.auth),
        resource: 'dag-kill-switch:global',
        action: 'run.task.control',
        requestId: routeRequestId(req),
        reason: action === 'engage' ? 'DAG_GLOBAL_KILL_SWITCH_ENGAGED' : 'DAG_GLOBAL_KILL_SWITCH_DISENGAGED',
        allowed: true,
        dataScope: { scope: 'global', action, pausedSchedules, state: status.state },
      });
      return { scope: 'global', killSwitch: status, pausedSchedules };
    }

    // 租户级 Kill-Switch（严格仅作用于 caller 所属单一租户，绝不影响或暴露其他租户）
    let tenantId: string;
    try {
      tenantId = singleTenant(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagKillSwitchControl, req, reply, tenantId, `dag-kill-switch:${tenantId}`))) {
      return;
    }
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)');
    }
    if (action !== 'engage' && action !== 'disengage') {
      return fail(reply, 400, 'KILL_SWITCH_ACTION_INVALID', 'action must be "engage" or "disengage"');
    }
    let pausedSchedules = 0;
    try {
      if (action === 'engage') {
        killSwitch.engageTenant(tenantId, textOf(body.reason) ?? 'TENANT_OPERATOR_ENGAGED');
        pausedSchedules = scheduler.pauseForTenant(tenantId);
      } else {
        killSwitch.disengageTenant(tenantId);
      }
    } catch (err: any) {
      return fail(reply, err?.status ?? 500, err?.code ?? 'KILL_SWITCH_FAILED', err?.message ?? 'kill-switch failed', err?.details);
    }
    const status = killSwitch.evaluate(runtimeEnv, tenantId);
    observability.record({
      event_type: 'dag.kill_switch.control',
      tenant_id: tenantId,
      trigger_source: 'control_manual',
      task_run_id: null,
      task_definition_id: null,
      frozen_spec_digest: null,
      execution_mode: 'DAG_DETERMINISTIC',
      pool_slots_active: null,
      pool_slots_max: resolveControlPlanePoolMaxSlots(runtimeEnv),
      kill_switch_state: status.state,
      duration_ms: 0,
      outcome: 'KILL_SWITCH_CHANGED',
      reason_code: action === 'engage' ? 'DAG_KILL_SWITCH_ACTIVE' : 'DAG_KILL_SWITCH_DISENGAGED',
      lease_id: null,
      correlation_id: routeRequestId(req),
      schedule_id: null,
    });
    await writeRouteAudit(pool, {
      actor: routeActor(req.auth),
      resource: `dag-kill-switch:${tenantId}`,
      action: 'run.task.control',
      requestId: routeRequestId(req),
      reason: action === 'engage' ? 'DAG_TENANT_KILL_SWITCH_ENGAGED' : 'DAG_TENANT_KILL_SWITCH_DISENGAGED',
      allowed: true,
      dataScope: { scope: 'tenant', tenantId, action, pausedSchedules, state: status.state },
    });
    return { scope: 'tenant', tenantId, killSwitch: status, pausedSchedules };
  });

  // 6) 只读结构化可观测快照（L0-1 Flag Gate 503 + F6 逐租户 PDP 过滤 + 零跨租户泄漏）
  app.get('/api/v1/dag/observability', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    const permittedTenants = await resolveAuthorizedDagTenants(pool, ROUTE_SECURITY.dagObservabilityRead, req, reply, 'dag-observability');
    if (!permittedTenants) return;
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)');
    }
    const limit = Math.max(1, Math.min(Number(req.query?.limit ?? 50) || 50, 200));
    const snapshot = observability.snapshotForTenants(permittedTenants, limit);
    const maxSlots = resolveControlPlanePoolMaxSlots(runtimeEnv);

    // 聚合只读 DB 运行槽位与 DAG 工具事件统计（严格按 PDP 允许租户过滤，零写库）
    let activeSlots = 0;
    let dagToolEvents = { total: 0, succeeded: 0, failed: 0, denied: 0, terminated: 0 };
    try {
      const slotRes = await pool.query(
        `SELECT count(*)::int AS n FROM task_run t
           JOIN runtime_instance ri ON ri.id = t.runtime_instance_id
           JOIN node n ON n.id = ri.node_id
          WHERE n.tenant_id = ANY($1::text[]) AND t.status = ANY($2::text[])`,
        [permittedTenants, SLOT_OCCUPYING_STATUSES],
      );
      activeSlots = Number(slotRes.rows[0]?.n ?? 0);
      const evtRes = await pool.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE phase='FINISHED' AND result_code='SUCCESS')::int AS succeeded,
                count(*) FILTER (WHERE phase='FINISHED' AND result_code='FAILED')::int AS failed,
                count(*) FILTER (WHERE phase='FINISHED' AND result_code='DENIED')::int AS denied,
                count(*) FILTER (WHERE phase='FINISHED' AND result_code='TERMINATED')::int AS terminated
           FROM flt_resource_tool_event
          WHERE tenant_id = ANY($1::text[]) AND execution_mode = 'DAG_DETERMINISTIC'`,
        [permittedTenants],
      );
      const row = evtRes.rows[0];
      if (row) {
        dagToolEvents = {
          total: Number(row.total ?? 0),
          succeeded: Number(row.succeeded ?? 0),
          failed: Number(row.failed ?? 0),
          denied: Number(row.denied ?? 0),
          terminated: Number(row.terminated ?? 0),
        };
      }
    } catch {
      // 只读汇总在最小桩 DB 单测中可优雅降级为内存快照
    }

    const ksBatch = killSwitch.evaluateForTenants(runtimeEnv, permittedTenants);

    return {
      controlPlaneEnabled: isDagControlPlaneEnabled(runtimeEnv),
      schedulerEnabled: isDagSchedulerEnabled(runtimeEnv),
      permittedTenants,
      killSwitch: ksBatch.primary,
      tenantKillSwitches: ksBatch.byTenant,
      pool: {
        pool_slots_active: activeSlots,
        pool_slots_max: maxSlots,
        pool_slots_hard_ceiling: DAG_EXECUTION_POOL_HARD_MAX_SLOTS,
      },
      schedules: {
        count: scheduler.listForTenants(permittedTenants).length,
        activeTimers: scheduler.activeTimerCountForTenants(permittedTenants),
      },
      metrics: snapshot.metrics,
      toolEvents: dagToolEvents,
      recentEvents: snapshot.recentEvents,
    };
  });

  return { orchestrator, scheduler, killSwitch, observability };
}
