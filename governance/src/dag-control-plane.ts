/**
 * PR-A Phase 2：DAG Runner 控制面触发（manual trigger）、确定性定时调度（deterministic scheduler）、
 * 共享 ExecutionPool（<= 16）槽位对齐、标准化结构化可观测与独立 Kill-Switch（0 DB Migration）。
 *
 * 硬约束（Owner item 289 OD-01..OD-08 / PR #200 整改 / Phase 2 红线）：
 * - Feature Flag 默认 OFF：
 *   - `DAG_CONTROL_PLANE_ENABLED` 默认 false（严格 `'true'` 或 `'1'` 才开启）；
 *   - `DAG_SCHEDULER_ENABLED` 默认 false（严格 `'true'` 或 `'1'` 才允许创建/运行定时任务）；
 * - 零 DB Migration（OD-06）：复用既有 `task_definition_version`、`runtime_assignments`、`market_session`、
 *   `market_lease`、`task_run`、`task_run_lease_binding`、`flt_resource_tool_event` 与 `authz_log`；
 * - 绝不绕过 EAAGP 治理底座：
 *   1) 严禁 `input.__dagPlan` 注入（控制面 + 节点双端 fail-closed + 审计）；
 *   2) 强制校验租户隔离、身份/PDP-PEP 授权、实时权威 Grant（撤权/过期即拒并置 DRAINING）；
 *   3) 强制校验冻结 `ASSEMBLED` `task_definition_version`、`frozen_task_spec_verified === true` + 可信 digest；
 *   4) 强制绑定有效未过期 `market_lease` + 未终止 `market_session`；
 *   5) 共享 ExecutionPool 并发槽位硬上限 <= 16，超限返回确定性 `POOL_EXHAUSTED`；
 *   6) Kill-Switch 文件哨兵检查采用 `statSync` 确定性 fail-closed（FS 异常一律阻断 + 告警与审计）。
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
  ROUTE_SECURITY,
  authorizeRouteOrDeny,
  denyRoute,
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
export const DAG_MAX_OBSERVABILITY_EVENTS = 500;
export const DAG_IDEMPOTENCY_MAX_ENTRIES = 2_000;

export type DagTriggerSource = 'control_manual' | 'control_schedule' | 'fleet_dispatch';
export type DagKillSwitchState = 'INACTIVE' | 'ENV_ENABLED' | 'LATCHED' | 'FILE_SENTINEL' | 'FS_ERROR_FAIL_CLOSED';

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
 * 解析控制面共享 ExecutionPool 并发槽位上限（硬上限 <= 16）。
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
  state: DagKillSwitchState;
  reasonCode: string | null;
  errorCode: string | null;
}

/**
 * Obs 1 控制面同口径 Kill-Switch 判定器：
 * - 环境变量开关 / 内存锁存 / 文件哨兵任一命中 → active=true；
 * - 文件哨兵使用 `statSync` 检查：`ENOENT` 视为未触发，任何其他文件系统异常确定性 fail-closed
 *   （`FS_ERROR_FAIL_CLOSED`）并发出告警与审计事件。
 */
export function evaluateControlPlaneKillSwitch(options: {
  env?: ControlPlaneEnv;
  killSwitchFile?: string | null;
  runtimeKillSwitch?: boolean;
  statFn?: (path: string) => unknown;
  warn?: (msg: string) => void;
  onAudit?: (event: Record<string, unknown>) => void;
  now?: () => string;
} = {}): ControlPlaneKillSwitchStatus {
  const env = options.env ?? process.env;
  const envFlag = String(env[DAG_CONTROL_PLANE_KILL_SWITCH_ENV] ?? '').trim();
  if (envFlag === 'true' || envFlag === '1') {
    return Object.freeze({
      active: true,
      state: 'ENV_ENABLED',
      reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
      errorCode: null,
    });
  }
  if (options.runtimeKillSwitch === true) {
    return Object.freeze({
      active: true,
      state: 'LATCHED',
      reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
      errorCode: null,
    });
  }
  const file = textOf(options.killSwitchFile) ?? textOf(env[DAG_CONTROL_PLANE_KILL_SWITCH_FILE_ENV]);
  if (!file) {
    return Object.freeze({ active: false, state: 'INACTIVE', reasonCode: null, errorCode: null });
  }
  const statFn = options.statFn ?? statSync;
  try {
    statFn(file);
    return Object.freeze({
      active: true,
      state: 'FILE_SENTINEL',
      reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
      errorCode: null,
    });
  } catch (err: any) {
    if (err && err.code === 'ENOENT') {
      return Object.freeze({ active: false, state: 'INACTIVE', reasonCode: null, errorCode: null });
    }
    const errorCode = textOf(err?.code) ?? 'FS_STAT_ERROR';
    const warn = options.warn ?? ((msg: string) => console.warn(msg));
    warn(`[dag-control-plane] kill-switch filesystem check error (${errorCode}); enforcing deterministic FAIL_CLOSED`);
    if (typeof options.onAudit === 'function') {
      try {
        options.onAudit({
          eventType: 'dag.kill_switch.fs_error_fail_closed',
          kill_switch_state: 'FS_ERROR_FAIL_CLOSED',
          reason_code: 'DAG_KILL_SWITCH_ACTIVE',
          error_code: errorCode,
          occurred_at: (options.now ?? (() => new Date().toISOString()))(),
        });
      } catch {}
    }
    return Object.freeze({
      active: true,
      state: 'FS_ERROR_FAIL_CLOSED',
      reasonCode: 'DAG_KILL_SWITCH_ACTIVE',
      errorCode,
    });
  }
}

export interface DagControlKillSwitch {
  evaluate: (overrideEnv?: ControlPlaneEnv) => ControlPlaneKillSwitchStatus;
  isActive: (overrideEnv?: ControlPlaneEnv) => boolean;
  engage: (reason?: string) => { engaged: true; reason: string };
  disengage: () => { engaged: false };
}

export function createDagControlKillSwitch(options: {
  env?: ControlPlaneEnv;
  killSwitchFile?: string | null;
  statFn?: (path: string) => unknown;
  warn?: (msg: string) => void;
  onAudit?: (event: Record<string, unknown>) => void;
} = {}): DagControlKillSwitch {
  let latched = false;
  return {
    evaluate: (overrideEnv?: ControlPlaneEnv) => evaluateControlPlaneKillSwitch({
      env: overrideEnv ?? options.env ?? process.env,
      killSwitchFile: options.killSwitchFile,
      runtimeKillSwitch: latched,
      statFn: options.statFn,
      warn: options.warn,
      onAudit: options.onAudit,
    }),
    isActive: (overrideEnv?: ControlPlaneEnv) => evaluateControlPlaneKillSwitch({
      env: overrideEnv ?? options.env ?? process.env,
      killSwitchFile: options.killSwitchFile,
      runtimeKillSwitch: latched,
      statFn: options.statFn,
      warn: options.warn,
      onAudit: options.onAudit,
    }).active,
    engage: (reason = 'DAG_KILL_SWITCH_ACTIVE') => {
      latched = true;
      return { engaged: true, reason };
    },
    disengage: () => {
      latched = false;
      return { engaged: false };
    },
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

// 进程内有界只读触发元信息索引（零 DB Migration，供 GET /api/v1/task-runs 附带只读 trigger_source / correlation_id）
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

export function createDagObservabilityStore(maxEvents = DAG_MAX_OBSERVABILITY_EVENTS) {
  const eventsByTenant = new Map<string, DagObservabilityEvent[]>();
  const metricsByTenant = new Map<string, DagTenantMetrics>();

  const ensureMetrics = (tenantId: string): DagTenantMetrics => {
    let m = metricsByTenant.get(tenantId);
    if (!m) {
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
    }
    return m;
  };

  function record(event: Omit<DagObservabilityEvent, 'event_id' | 'occurred_at'> & { occurred_at?: string }): DagObservabilityEvent {
    const entry: DagObservabilityEvent = Object.freeze({
      ...event,
      event_id: `dagobs.${randomUUID()}`,
      occurred_at: event.occurred_at ?? new Date().toISOString(),
    });
    const list = eventsByTenant.get(entry.tenant_id) ?? [];
    list.push(entry);
    if (list.length > maxEvents) list.splice(0, list.length - maxEvents);
    eventsByTenant.set(entry.tenant_id, list);

    const m = ensureMetrics(entry.tenant_id);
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

  return { record, snapshotForTenants };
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
  // tenantId:idempotencyKey -> result
  const idempotencyCache = new Map<string, TriggerDagTaskRunResult>();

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
      throw { status, code, message, ...(extra.details ? { details: extra.details } : {}) };
    };

    // 1) Feature Flag 默认 OFF
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      await recordRejected(503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane trigger is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)', 'INACTIVE');
    }

    // 2) Obs 1 确定性 fail-closed Kill-Switch
    const ks = killSwitch.evaluate(runtimeEnv);
    if (ks.active) {
      await recordRejected(503, 'DAG_KILL_SWITCH_ACTIVE', 'DAG control-plane kill-switch is active', ks.state, {
        details: { killSwitchState: ks.state, errorCode: ks.errorCode },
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

    // 4) 幂等去重命中
    const cacheKey = idempotencyKey ? `${req.tenantId}\u0000${idempotencyKey}` : null;
    if (cacheKey && idempotencyCache.has(cacheKey)) {
      const cached = idempotencyCache.get(cacheKey)!;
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
        kill_switch_state: ks.state,
        duration_ms: durationMs,
        outcome: 'DEDUPLICATED',
        reason_code: 'IDEMPOTENCY_REPLAY',
        lease_id: cached.leaseId,
        correlation_id: correlationId,
        schedule_id: textOf(req.scheduleId),
      });
      return { ...cached, deduplicated: true, correlationId };
    }

    const client = await deps.pool.connect();
    let inTx = false;
    try {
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
        // 跨租户零泄漏：返回 404/403 且绝不透出 assignment 或 task_definition_id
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
      if (inTx) await client.query('ROLLBACK').catch(() => {});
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
      // 若尚未由 recordRejected 记录（如 requireAssembledTaskDefinitionForTaskRun 或事务内抛出），在此补记可观测事件
      if (err && typeof err.code === 'string' && !err._dagObserved) {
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
          reason_code: err.code,
          lease_id: textOf(req.leaseId),
          correlation_id: correlationId,
          schedule_id: textOf(req.scheduleId),
        });
        await writeControlAudit(deps.pool, req.actor, `dag-trigger:${req.assignmentId || '*'}`, 'run.task.create', false, {
          trigger_source: req.triggerSource,
          correlation_id: correlationId,
          reason_code: err.code,
          kill_switch_state: ks.state,
          lease_id: textOf(req.leaseId),
        });
      }
      throw err;
    } finally {
      client.release();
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
 * 确定性定时调度器（0 DB Migration）：
 * - 受 `DAG_SCHEDULER_ENABLED` 默认 OFF 管控；
 * - 确定性防重入（`inFlight` 锁）+ 确定性时间桶防抖/幂等键（`sched:${scheduleId}:${bucket}`）；
 * - 受 Kill-Switch 与 pause/resume 控制；
 * - 100% 干净 `stop()` / `dispose()` 清理全部定时器，零定时器泄漏。
 */
export function createDagControlScheduler(options: {
  trigger: (req: TriggerDagTaskRunInput, runtimeEnv?: ControlPlaneEnv) => Promise<TriggerDagTaskRunResult>;
  killSwitch: DagControlKillSwitch;
  observability: ReturnType<typeof createDagObservabilityStore>;
  env?: ControlPlaneEnv;
  nowMs?: () => number;
}) {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? (() => Date.now());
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
    if (schedules.has(spec.scheduleId)) {
      throw { status: 409, code: 'SCHEDULE_ALREADY_EXISTS', message: `schedule "${spec.scheduleId}" already exists` };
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
    schedules.set(spec.scheduleId, entry);
    startScheduleTimer(entry, runtimeEnv);
    return toView(entry);
  }

  async function fireSchedule(
    scheduleId: string,
    opts: { tenantId: string; nowMs?: number; actor?: string; runtimeEnv?: ControlPlaneEnv } ,
  ): Promise<{
    fired: boolean;
    deduplicated?: boolean;
    skippedReason?: string;
    bucket: number;
    idempotencyKey: string;
    result?: TriggerDagTaskRunResult;
  }> {
    const runtimeEnv = opts.runtimeEnv ?? env;
    const entry = schedules.get(scheduleId);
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
    const ks = options.killSwitch.evaluate(runtimeEnv);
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
    const entry = schedules.get(scheduleId);
    if (!entry || entry.spec.tenantId !== tenantId) {
      throw { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'schedule not found' };
    }
    entry.paused = true;
    clearScheduleTimer(entry);
    return toView(entry);
  }

  function resume(scheduleId: string, tenantId: string, runtimeEnv: ControlPlaneEnv = env): DagScheduleView {
    const entry = schedules.get(scheduleId);
    if (!entry || entry.spec.tenantId !== tenantId) {
      throw { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'schedule not found' };
    }
    if (options.killSwitch.isActive(runtimeEnv)) {
      throw { status: 503, code: 'DAG_KILL_SWITCH_ACTIVE', message: 'cannot resume schedule while kill-switch is active' };
    }
    entry.paused = false;
    startScheduleTimer(entry, runtimeEnv);
    return toView(entry);
  }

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
    return items.sort((a, b) => a.scheduleId.localeCompare(b.scheduleId));
  }

  function activeTimerCount(): number {
    let n = 0;
    for (const entry of schedules.values()) {
      if (entry.timer !== null) n += 1;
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
    pauseAll,
    listForTenants,
    activeTimerCount,
    stop,
    dispose,
  };
}

export interface RegisterDagControlPlaneOptions {
  env?: ControlPlaneEnv;
  killSwitch?: DagControlKillSwitch;
  observability?: ReturnType<typeof createDagObservabilityStore>;
  nowMs?: () => number;
}

function fail(reply: FastifyReply, status: number, code: string, message: string, details?: Record<string, unknown>) {
  return reply.code(status).send({ error: { code, message, ...(details ? { details } : {}) } });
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
  // 平台管理员 / 显式 PDP 策略放行；无允许策略则 fail-closed 403
  const roles = Array.isArray((req as any).auth?.roles)
    ? (req as any).auth.roles.map((r: unknown) => String(r).trim().toLowerCase())
    : [];
  if (roles.includes('admin')) return true;
  const query = { ...((req.query as Record<string, unknown>) ?? {}) };
  for (const key of ['tenantId', 'tenant', 'user', 'actor', 'principal']) delete query[key];
  const requestHash = canonicalRequestHash({
    method: req.method,
    routeTemplate: entry.path,
    pathParameters: (req.params as Record<string, unknown>) ?? {},
    query,
    body: req.method === 'GET' ? null : (req.body ?? null),
  });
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
 * 注册 PR-A Phase 2 控制面 DAG 触发、确定性定时调度、Kill-Switch 与可观测只读路由。
 * 所有写/触发路由均受 `DAG_CONTROL_PLANE_ENABLED`（默认 OFF）保护；定时调度另受 `DAG_SCHEDULER_ENABLED`（默认 OFF）保护。
 */
export function registerDagControlPlaneRoutes(
  app: FastifyInstance,
  pool: Pool,
  options: RegisterDagControlPlaneOptions = {},
) {
  const getEnv = () => options.env ?? process.env;
  const killSwitch = options.killSwitch ?? createDagControlKillSwitch({ env: options.env });
  const observability = options.observability ?? createDagObservabilityStore();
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

  // 2) 查询本租户定时调度列表
  app.get('/api/v1/dag/schedules', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    let scope: string[];
    try {
      scope = tenantScope(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    const targetTenant = scope[0] ?? 'default';
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagScheduleList, req, reply, targetTenant, `dag-schedule:${targetTenant}`))) {
      return;
    }
    if (!isDagControlPlaneEnabled(runtimeEnv)) {
      return fail(reply, 503, 'DAG_CONTROL_PLANE_DISABLED', 'DAG control-plane is disabled (DAG_CONTROL_PLANE_ENABLED is OFF)');
    }
    return {
      schedulerEnabled: isDagSchedulerEnabled(runtimeEnv),
      killSwitch: killSwitch.evaluate(runtimeEnv),
      items: scheduler.listForTenants(scope.length ? scope : [targetTenant]),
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

  // 5) 控制面独立 Kill-Switch（启用即立即暂停全部定时调度并阻断新触发）
  app.post('/api/v1/dag/kill-switch', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    let tenantId: string;
    try {
      tenantId = singleTenant(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagKillSwitchControl, req, reply, tenantId, `dag-kill-switch:${tenantId}`))) {
      return;
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const action = String(body.action ?? '').trim().toLowerCase();
    if (action !== 'engage' && action !== 'disengage') {
      return fail(reply, 400, 'KILL_SWITCH_ACTION_INVALID', 'action must be "engage" or "disengage"');
    }
    let pausedSchedules = 0;
    if (action === 'engage') {
      killSwitch.engage(textOf(body.reason) ?? 'OPERATOR_ENGAGED');
      pausedSchedules = scheduler.pauseAll();
    } else {
      killSwitch.disengage();
    }
    const status = killSwitch.evaluate(runtimeEnv);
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
      reason: action === 'engage' ? 'DAG_KILL_SWITCH_ENGAGED' : 'DAG_KILL_SWITCH_DISENGAGED',
      allowed: true,
      dataScope: { action, pausedSchedules, state: status.state },
    });
    return { killSwitch: status, pausedSchedules };
  });

  // 6) 只读结构化可观测快照（严格租户隔离，零明文凭证/零跨租户 task_definition_id 泄漏）
  app.get('/api/v1/dag/observability', async (req: any, reply: any) => {
    const runtimeEnv = getEnv();
    let scope: string[];
    try {
      scope = tenantScope(req, req.query?.tenantId);
    } catch (err: any) {
      return fail(reply, err?.status ?? 403, err?.code ?? 'TENANT_ACCESS_DENIED', err?.message ?? 'tenant access denied');
    }
    const targetTenant = scope[0] ?? 'default';
    if (!(await authorizeDagControlPdp(pool, ROUTE_SECURITY.dagObservabilityRead, req, reply, targetTenant, `dag-observability:${targetTenant}`))) {
      return;
    }
    const effectiveScope = scope.length ? scope : [targetTenant];
    const limit = Math.max(1, Math.min(Number(req.query?.limit ?? 50) || 50, 200));
    const snapshot = observability.snapshotForTenants(effectiveScope, limit);
    const maxSlots = resolveControlPlanePoolMaxSlots(runtimeEnv);

    // 聚合只读 DB 运行槽位与 DAG 工具事件统计（零写库）
    let activeSlots = 0;
    let dagToolEvents = { total: 0, succeeded: 0, failed: 0, denied: 0, terminated: 0 };
    try {
      const slotRes = await pool.query(
        `SELECT count(*)::int AS n FROM task_run t
           JOIN runtime_instance ri ON ri.id = t.runtime_instance_id
           JOIN node n ON n.id = ri.node_id
          WHERE n.tenant_id = ANY($1::text[]) AND t.status = ANY($2::text[])`,
        [effectiveScope, SLOT_OCCUPYING_STATUSES],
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
        [effectiveScope],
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

    return {
      controlPlaneEnabled: isDagControlPlaneEnabled(runtimeEnv),
      schedulerEnabled: isDagSchedulerEnabled(runtimeEnv),
      killSwitch: killSwitch.evaluate(runtimeEnv),
      pool: {
        pool_slots_active: activeSlots,
        pool_slots_max: maxSlots,
        pool_slots_hard_ceiling: DAG_EXECUTION_POOL_HARD_MAX_SLOTS,
      },
      schedules: {
        count: scheduler.listForTenants(effectiveScope).length,
        activeTimers: scheduler.activeTimerCount(),
      },
      metrics: snapshot.metrics,
      toolEvents: dagToolEvents,
      recentEvents: snapshot.recentEvents,
    };
  });

  return { orchestrator, scheduler, killSwitch, observability };
}
