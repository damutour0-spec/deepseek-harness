// PR-A Phase 1 MVP + Phase 2 硬化（Owner item 289 / G-S2 PASS Rev 2 / A/C PR #200 整改 & Obs 1-2 闭环）：
// 100% 纯函数确定性分流器（默认 Flag OFF，空 allowlist 拒绝全部 DAG，唯一 FAIL_CLOSED）。
//
// P0-1 / OD-01 = A：生产路径仅消费治理面 GET /api/v1/task-runs 只读投影的可信冻结 task_spec 与
// `frozen_task_spec_envelope`，强制校验 taskRunId / taskDefinitionVersionId / assemblyDigest /
// taskSpecDigest / dagSpecDigest；不信任 task_spec 内自报字段；严禁 task.input.__dagPlan 注入。
// P1-3：生产遇到 task.input.__dagPlan 一律 fail-closed 拒绝 DAG_INPUT_DAGPLAN_FORBIDDEN 并写决策标记。
// P1-5 & Obs 1：独立运行时 Kill-Switch（文件哨兵 / 内存开关 / FS 异常确定性 fail-closed + 告警与审计）。
// Obs 2：Flag ON 且 frozen_task_spec_verified === false（含未命中 allowlist 边缘分支与 null/缺失标记）
// 一律无条件 REJECTED fail-closed，绝不回退 DSH_REASONING。
import { statSync } from 'node:fs';
import { mcpPublicToolName } from './erp-mcp.mjs';
import {
  DAG_ERROR_CODES,
  DAG_ROUTING_DECISION_SCHEMA_VERSION,
  FROZEN_TASK_SPEC_ENVELOPE_SCHEMA,
  digestOf,
  isForbiddenTriggerToolName,
  isWriteToolName,
  validateDagPlan,
} from './dag-schema.mjs';

export const DAG_RUNNER_ENABLED_ENV = 'DAG_RUNNER_ENABLED';
export const DAG_RUNNER_ALLOWLIST_ENV = 'DAG_RUNNER_ALLOWLIST_TASK_DEFS';
export const DAG_RUNNER_FALLBACK_POLICY_ENV = 'DAG_RUNNER_FALLBACK_POLICY';
export const DAG_RUNNER_KILL_SWITCH_FILE_ENV = 'DAG_RUNNER_KILL_SWITCH_FILE';
export const DAG_RUNNER_KILL_SWITCH_POLL_MS_ENV = 'DAG_RUNNER_KILL_SWITCH_POLL_MS';
export const DAG_KILL_SWITCH_POLL_DEFAULT_MS = 1_000;
export const DAG_KILL_SWITCH_POLL_MIN_MS = 100;
export const DAG_KILL_SWITCH_POLL_MAX_MS = 5_000;
export const DAG_KILL_SWITCH_AUDIT_COOLDOWN_DEFAULT_MS = 60_000;
export const DAG_FALLBACK_POLICY_FAIL_CLOSED = 'FAIL_CLOSED';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** 仅严格 'true' 或 '1' 视为启用，其余含空值/拼写错误一律 false（默认 OFF）。 */
export function isDagRunnerEnabled(env = process.env) {
  const raw = String(env?.[DAG_RUNNER_ENABLED_ENV] ?? '').trim();
  return raw === 'true' || raw === '1';
}

/**
 * Obs 1：收敛 Kill-Switch 轮询周期（默认 1000ms，强制受限于 [100ms, 5000ms] 安全边界）。
 */
export function resolveDagKillSwitchPollMs(env = process.env, options = {}) {
  const raw = env?.[DAG_RUNNER_KILL_SWITCH_POLL_MS_ENV];
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DAG_KILL_SWITCH_POLL_DEFAULT_MS;
  }
  const parsed = Number(String(raw).trim());
  const warn = typeof options.warn === 'function' ? options.warn : (msg) => console.warn(msg);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    warn(`[dag-kill-switch] invalid ${DAG_RUNNER_KILL_SWITCH_POLL_MS_ENV}="${String(raw)}"; using default ${DAG_KILL_SWITCH_POLL_DEFAULT_MS}ms`);
    return DAG_KILL_SWITCH_POLL_DEFAULT_MS;
  }
  const rounded = Math.floor(parsed);
  if (rounded < DAG_KILL_SWITCH_POLL_MIN_MS) {
    warn(`[dag-kill-switch] ${DAG_RUNNER_KILL_SWITCH_POLL_MS_ENV}=${rounded}ms below minimum; clamping to ${DAG_KILL_SWITCH_POLL_MIN_MS}ms`);
    return DAG_KILL_SWITCH_POLL_MIN_MS;
  }
  if (rounded > DAG_KILL_SWITCH_POLL_MAX_MS) {
    warn(`[dag-kill-switch] ${DAG_RUNNER_KILL_SWITCH_POLL_MS_ENV}=${rounded}ms exceeds hard cap ${DAG_KILL_SWITCH_POLL_MAX_MS}ms; clamping to ${DAG_KILL_SWITCH_POLL_MAX_MS}ms`);
    return DAG_KILL_SWITCH_POLL_MAX_MS;
  }
  return rounded;
}

/**
 * O4 (F5)：Kill-Switch 审计状态跃迁去重 + 冷却窗口限频器（绝不削弱 fail-closed 判定本身）。
 * - 首次进入 FS_ERROR_FAIL_CLOSED / FILE_SENTINEL、错误码变化、或从 INACTIVE 恢复后再次故障 → 立即放行审计；
 * - 持续相同故障期间在 auditCooldownMs 内抑制重复审计与报告流，超过冷却窗口放行一次心跳提醒；
 * - 恢复到 INACTIVE 时清空去重状态并放行一次恢复事件。
 */
export function createDagKillSwitchAuditGate({
  auditCooldownMs = DAG_KILL_SWITCH_AUDIT_COOLDOWN_DEFAULT_MS,
  nowMs = () => Date.now(),
} = {}) {
  let cooldownMs = Math.max(
    0,
    Number.isFinite(Number(auditCooldownMs)) ? Number(auditCooldownMs) : DAG_KILL_SWITCH_AUDIT_COOLDOWN_DEFAULT_MS,
  );
  let clock = typeof nowMs === 'function' ? nowMs : () => Date.now();
  let lastState = 'INACTIVE';
  let lastErrorCode = null;
  let lastAuditAtMs = null;
  let suppressedCount = 0;

  return {
    evaluate(status) {
      const state = status?.state ?? 'INACTIVE';
      const errCode = status?.errorCode ?? null;
      if (state === 'FS_ERROR_FAIL_CLOSED' || state === 'FILE_SENTINEL') {
        const now = clock();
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
    configure(opts = {}) {
      if (opts.auditCooldownMs !== undefined && Number.isFinite(Number(opts.auditCooldownMs))) {
        cooldownMs = Math.max(0, Number(opts.auditCooldownMs));
      }
      if (typeof opts.nowMs === 'function') {
        clock = opts.nowMs;
      }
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
 * Obs 1 & O4：确定性 fail-closed Kill-Switch 判定器。
 * - 内存锁存（runtimeKillSwitch=true）→ active=true (LATCHED)；
 * - 使用 statSync 检查哨兵文件：
 *   - 文件存在 → active=true (FILE_SENTINEL)；
 *   - err.code === 'ENOENT' → active=false (INACTIVE)；
 *   - 任意其他文件系统异常（EACCES/EPERM/EIO/ENOTDIR/异常等）→ 确定性 fail-closed（active=true, FS_ERROR_FAIL_CLOSED），
 *     并发出明确结构化告警与审计事件（绝不 fail-open）；
 * - 传入 auditGate 时仅对审计/告警流执行状态跃迁去重与冷却窗口限频，fail-closed 判定 100% 不变。
 */
export function evaluateDagKillSwitch({
  env = process.env,
  killSwitchFile = null,
  runtimeKillSwitch = false,
  statFn = statSync,
  warn = undefined,
  onAudit = undefined,
  auditGate = undefined,
  now = () => new Date().toISOString(),
} = {}) {
  const file = typeof killSwitchFile === 'string' && killSwitchFile.trim()
    ? killSwitchFile.trim()
    : (typeof env?.[DAG_RUNNER_KILL_SWITCH_FILE_ENV] === 'string' ? env[DAG_RUNNER_KILL_SWITCH_FILE_ENV].trim() : '');
  const nowIso = () => (typeof now === 'function' ? String(now()) : String(now));
  const emitAuditSafe = (evt) => {
    if (typeof onAudit === 'function') {
      try {
        onAudit(evt);
      } catch {
        // 审计回调异常不得影响 fail-closed 结论
      }
    }
  };
  if (runtimeKillSwitch === true) {
    const res = Object.freeze({
      active: true,
      state: 'LATCHED',
      reasonCode: DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE,
      file: file || null,
      errorCode: null,
      errorMessage: null,
    });
    auditGate?.evaluate(res);
    return res;
  }
  if (!file) {
    const res = Object.freeze({
      active: false,
      state: 'INACTIVE',
      reasonCode: null,
      file: null,
      errorCode: null,
      errorMessage: null,
    });
    if (auditGate) {
      const gate = auditGate.evaluate(res);
      if (gate.shouldEmit && gate.transition === 'recovered') {
        emitAuditSafe({
          eventType: 'dag.kill_switch.recovered',
          kill_switch_state: 'INACTIVE',
          previous_state: gate.previousState ?? null,
          previous_error_code: gate.previousErrorCode ?? null,
          reason_code: null,
          error_code: null,
          suppressed_count: gate.suppressedCount,
          occurred_at: nowIso(),
        });
      }
    }
    return res;
  }
  try {
    statFn(file);
    const res = Object.freeze({
      active: true,
      state: 'FILE_SENTINEL',
      reasonCode: DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE,
      file,
      errorCode: null,
      errorMessage: null,
    });
    if (auditGate) {
      const gate = auditGate.evaluate(res);
      if (gate.shouldEmit) {
        emitAuditSafe({
          eventType: 'dag.kill_switch.file_sentinel_active',
          kill_switch_state: 'FILE_SENTINEL',
          reason_code: DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE,
          error_code: null,
          transition: gate.transition,
          suppressed_count: gate.suppressedCount,
          occurred_at: nowIso(),
        });
      }
    }
    return res;
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      const res = Object.freeze({
        active: false,
        state: 'INACTIVE',
        reasonCode: null,
        file,
        errorCode: null,
        errorMessage: null,
      });
      if (auditGate) {
        const gate = auditGate.evaluate(res);
        if (gate.shouldEmit && gate.transition === 'recovered') {
          emitAuditSafe({
            eventType: 'dag.kill_switch.recovered',
            kill_switch_state: 'INACTIVE',
            previous_state: gate.previousState ?? null,
            previous_error_code: gate.previousErrorCode ?? null,
            reason_code: null,
            error_code: null,
            suppressed_count: gate.suppressedCount,
            occurred_at: nowIso(),
          });
        }
      }
      return res;
    }
    const errorCode = typeof err?.code === 'string' && err.code ? err.code : 'FS_STAT_ERROR';
    const errorMessage = String(err?.message ?? err ?? 'kill-switch filesystem check failed').slice(0, 200);
    const res = Object.freeze({
      active: true,
      state: 'FS_ERROR_FAIL_CLOSED',
      reasonCode: DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE,
      file,
      errorCode,
      errorMessage,
    });
    const gate = auditGate ? auditGate.evaluate(res) : null;
    if (!gate || gate.shouldEmit) {
      const emitWarn = typeof warn === 'function' ? warn : (msg) => console.warn(msg);
      emitWarn(`[dag-kill-switch] filesystem check error (${errorCode}); enforcing deterministic FAIL_CLOSED`);
      emitAuditSafe({
        eventType: 'dag.kill_switch.fs_error_fail_closed',
        kill_switch_state: 'FS_ERROR_FAIL_CLOSED',
        reason_code: DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE,
        error_code: errorCode,
        ...(gate ? { transition: gate.transition, suppressed_count: gate.suppressedCount } : {}),
        occurred_at: nowIso(),
      });
    }
    return res;
  }
}

/** 独立运行时 Kill-Switch 判定（布尔便捷封装，文件系统异常确定性 fail-closed）。 */
export function isDagKillSwitchActive(options = {}) {
  return evaluateDagKillSwitch(options).active;
}

/**
 * 解析逗号分隔的精确 taskDefinitionId / taskDefinitionVersionId 白名单。
 * - 不支持通配符（含 '*' 的条目被忽略，永不匹配任意 ID）；
 * - 空集/未配置时返回空 Set，P3 规则将拒绝全部显式 DAG 任务（绝不 fail-open）。
 */
export function parseDagAllowlist(env = process.env) {
  const raw = String(env?.[DAG_RUNNER_ALLOWLIST_ENV] ?? '').trim();
  if (!raw) return new Set();
  const entries = new Set();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || trimmed.includes('*')) continue;
    entries.add(trimmed);
  }
  return entries;
}

/** MVP 仅支持 FAIL_CLOSED；任何其他配置值均告警并强制回落为 FAIL_CLOSED。 */
export function resolveDagFallbackPolicy(env = process.env, options = {}) {
  const raw = String(env?.[DAG_RUNNER_FALLBACK_POLICY_ENV] ?? '').trim();
  if (!raw || raw === DAG_FALLBACK_POLICY_FAIL_CLOSED) {
    return DAG_FALLBACK_POLICY_FAIL_CLOSED;
  }
  const warn = typeof options.warn === 'function' ? options.warn : (msg) => console.warn(msg);
  warn(`[dag-router] unsupported ${DAG_RUNNER_FALLBACK_POLICY_ENV}="${raw}" in Phase 1 MVP; forcing FAIL_CLOSED`);
  return DAG_FALLBACK_POLICY_FAIL_CLOSED;
}

/** 检测任务输入是否携带禁止的 __dagPlan 注入字段（OD-01 / P1-3 生产 fail-closed 拦截）。 */
export function hasForbiddenInputDagPlan(task) {
  return Boolean(
    isPlainObject(task?.input)
    && Object.prototype.hasOwnProperty.call(task.input, '__dagPlan')
    && task.input.__dagPlan !== undefined,
  );
}

/**
 * 仅供离线 E0 单元测试构造与治理面 `projectFrozenTaskSpecForTaskRun` 同口径的信封夹具。
 * 生产路径由治理面 GET /api/v1/task-runs 计算并下发，节点绝不自行签发。
 */
export function buildFrozenTaskSpecEnvelopeForFixture(task, taskSpec) {
  const spec = isPlainObject(taskSpec) ? taskSpec : {};
  const rawDag = isPlainObject(spec.dag) ? spec.dag : (isPlainObject(spec.dagPlan) ? spec.dagPlan : null);
  const executionMode = typeof spec.executionMode === 'string' && spec.executionMode.trim()
    ? spec.executionMode.trim()
    : (typeof rawDag?.executionMode === 'string' ? rawDag.executionMode.trim() : null);
  return {
    schemaVersion: FROZEN_TASK_SPEC_ENVELOPE_SCHEMA,
    verified: true,
    taskRunId: task?.id ?? null,
    taskDefinitionId: task?.task_definition_id ?? task?.taskDefinitionId ?? null,
    taskDefinitionVersionId: task?.task_definition_version_id ?? task?.taskDefinitionVersionId ?? null,
    assemblyDigest: task?.assembly_digest ?? task?.assemblyDigest ?? null,
    taskSpecDigest: digestOf(spec),
    dagSpecDigest: rawDag ? digestOf(rawDag) : null,
    executionMode,
  };
}

/**
 * OD-01 = A & P1-4：从治理面 GET /api/v1/task-runs 下发的只读冻结投影提取 task_spec 与可信信封。
 * - 不信任 task_spec 内自报的 dagSpecDigest/taskDefinitionVersionId；
 * - 生产路径严禁读取 task.input.__dagPlan。
 */
export function extractFrozenDagEnvelope(task, options = {}) {
  const taskSpec = isPlainObject(task?.task_spec)
    ? task.task_spec
    : (isPlainObject(task?.taskSpec) ? task.taskSpec : null);
  const serverEnvelope = isPlainObject(task?.frozen_task_spec_envelope)
    ? task.frozen_task_spec_envelope
    : null;
  const serverVerifiedFlag = task?.frozen_task_spec_verified;

  let dagPlan = null;
  let executionMode = null;
  let source = 'none';

  if (taskSpec) {
    if (typeof taskSpec.executionMode === 'string' && taskSpec.executionMode.trim()) {
      executionMode = taskSpec.executionMode.trim();
    }
    if (isPlainObject(taskSpec.dag)) {
      dagPlan = taskSpec.dag;
      source = 'task_spec.dag';
    } else if (isPlainObject(taskSpec.dagPlan)) {
      dagPlan = taskSpec.dagPlan;
      source = 'task_spec.dagPlan';
    }
  }

  // OD-01：仅当离线测试夹具显式开启 allowTestFixturePlan 时才允许读取 __dagPlan
  if (!dagPlan && options.allowTestFixturePlan === true && hasForbiddenInputDagPlan(task) && isPlainObject(task.input.__dagPlan)) {
    dagPlan = task.input.__dagPlan;
    if (!executionMode && typeof dagPlan.executionMode === 'string') {
      executionMode = dagPlan.executionMode;
    }
    source = 'test_fixture.__dagPlan';
  }

  if (!executionMode && isPlainObject(dagPlan) && typeof dagPlan.executionMode === 'string') {
    executionMode = dagPlan.executionMode;
  }
  if (!executionMode && typeof serverEnvelope?.executionMode === 'string' && serverEnvelope.executionMode.trim()) {
    executionMode = serverEnvelope.executionMode.trim();
  }

  return {
    taskSpec,
    dagPlan,
    executionMode,
    serverEnvelope,
    serverVerifiedFlag,
    source,
    forbiddenInputDagPlan: source !== 'test_fixture.__dagPlan' && hasForbiddenInputDagPlan(task),
  };
}

/**
 * P1-4：强制校验治理面下发的可信版本/摘要信封（防缺失、防篡改、防跨版本/跨任务重放）。
 */
export function verifyTrustedFrozenEnvelope(task, taskSpec, dagPlan) {
  if (task?.frozen_task_spec_verified !== true) {
    return {
      ok: false,
      reason: task?.frozen_task_spec_error ?? 'FROZEN_TASK_SPEC_NOT_VERIFIED',
    };
  }
  const env = task?.frozen_task_spec_envelope;
  if (!isPlainObject(env) || env.schemaVersion !== FROZEN_TASK_SPEC_ENVELOPE_SCHEMA || env.verified !== true) {
    return { ok: false, reason: 'FROZEN_ENVELOPE_MISSING_OR_INVALID' };
  }
  const taskRunId = typeof task?.id === 'string' ? task.id : null;
  const taskDefId = typeof task?.task_definition_id === 'string'
    ? task.task_definition_id
    : (typeof task?.taskDefinitionId === 'string' ? task.taskDefinitionId : null);
  const taskDefVersionId = typeof task?.task_definition_version_id === 'string'
    ? task.task_definition_version_id
    : (typeof task?.taskDefinitionVersionId === 'string' ? task.taskDefinitionVersionId : null);
  const assemblyDigest = typeof task?.assembly_digest === 'string'
    ? task.assembly_digest
    : (typeof task?.assemblyDigest === 'string' ? task.assemblyDigest : null);

  if (!taskRunId || env.taskRunId !== taskRunId) {
    return { ok: false, reason: 'ENVELOPE_TASK_RUN_ID_MISMATCH' };
  }
  if (!taskDefVersionId || env.taskDefinitionVersionId !== taskDefVersionId) {
    return { ok: false, reason: 'ENVELOPE_TASK_DEF_VERSION_MISMATCH' };
  }
  if (!env.taskDefinitionId || (taskDefId && env.taskDefinitionId !== taskDefId)) {
    return { ok: false, reason: 'ENVELOPE_TASK_DEF_ID_MISMATCH' };
  }
  if (!assemblyDigest || env.assemblyDigest !== assemblyDigest) {
    return { ok: false, reason: 'ENVELOPE_ASSEMBLY_DIGEST_MISMATCH' };
  }
  if (!isPlainObject(taskSpec) || env.taskSpecDigest !== digestOf(taskSpec)) {
    return { ok: false, reason: 'ENVELOPE_TASK_SPEC_DIGEST_MISMATCH' };
  }
  if (!isPlainObject(dagPlan) || env.dagSpecDigest !== digestOf(dagPlan)) {
    return { ok: false, reason: 'ENVELOPE_DAG_SPEC_DIGEST_MISMATCH' };
  }
  return { ok: true, envelope: env };
}

function checkLocalPolicyForSteps(steps, runtimePolicy) {
  const toolAllow = Array.isArray(runtimePolicy?.toolAllow)
    ? runtimePolicy.toolAllow.map((x) => String(x)).filter(Boolean)
    : [];
  const toolDeny = Array.isArray(runtimePolicy?.toolDeny)
    ? runtimePolicy.toolDeny.map((x) => String(x)).filter(Boolean)
    : [];
  const allowSet = new Set(toolAllow);
  const denySet = new Set(toolDeny);

  for (const step of steps) {
    if (step.nodeType !== 'MCP_TOOL_CALL') continue;
    const { server, tool, accessMode } = step.mcpTool;
    if (isForbiddenTriggerToolName(tool)) {
      return { ok: false, code: DAG_ERROR_CODES.DAG_FORBIDDEN_TOOL, stepId: step.stepId, tool };
    }
    // OD-02 = A：无条件拒绝写工具，绝不看 runtimePolicy.guardWrites
    if (accessMode !== 'READ_ONLY' || isWriteToolName(tool)) {
      return { ok: false, code: DAG_ERROR_CODES.DAG_WRITE_TOOL_DISABLED_IN_MVP, stepId: step.stepId, tool };
    }
    const publicName = mcpPublicToolName(server, tool);
    if (denySet.has(tool) || denySet.has(publicName)) {
      return { ok: false, code: DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED, stepId: step.stepId, tool };
    }
    if (allowSet.size > 0 && !allowSet.has(tool) && !allowSet.has(publicName)) {
      return { ok: false, code: DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED, stepId: step.stepId, tool };
    }
  }
  return { ok: true };
}

function checkRequiredIntegrations(steps, integrations) {
  if (!integrations) return { ok: true };
  let needsErp = false;
  let needsQms = false;
  for (const step of steps) {
    if (step.nodeType !== 'MCP_TOOL_CALL') continue;
    if (step.mcpTool.server === 'erp') needsErp = true;
    if (step.mcpTool.server === 'qms') needsQms = true;
  }
  if ((needsErp || needsQms) && integrations.rit?.misconfigured === true) {
    return { ok: false, reason: 'rit_misconfigured' };
  }
  if (needsErp && integrations.erp && integrations.erp.state !== 'registered') {
    return { ok: false, reason: 'erp_not_registered' };
  }
  if (needsQms && integrations.qms && integrations.qms.state !== 'registered') {
    return { ok: false, reason: 'qms_not_registered' };
  }
  return { ok: true };
}

/**
 * 确定性分流判定器（短路优先级，100% 纯函数，可审计）。
 */
export function resolveDagRoute({
  env = process.env,
  task = {},
  dagPlan: explicitDagPlan = undefined,
  executionMode: explicitExecutionMode = undefined,
  runtimePolicy = null,
  integrations = null,
  allowTestFixturePlan = false,
  killSwitchFile = null,
  runtimeKillSwitch = false,
  statFn = statSync,
  killSwitchAuditGate = undefined,
  onAudit = undefined,
  now = () => new Date().toISOString(),
  warn = undefined,
} = {}) {
  const fallbackPolicy = resolveDagFallbackPolicy(env, { warn });
  const taskRunId = typeof task?.id === 'string' ? task.id : null;
  const serverEnvelope = isPlainObject(task?.frozen_task_spec_envelope) ? task.frozen_task_spec_envelope : null;
  const isVerifiedProjection = task?.frozen_task_spec_verified === true;
  // Obs 3：仅在已验签同租户投影时才读取 task_definition_id，绝不信任未验签信封中的 taskDefinitionId。
  const taskDefinitionId = isVerifiedProjection
    ? (typeof task?.task_definition_id === 'string'
      ? task.task_definition_id
      : (typeof task?.taskDefinitionId === 'string'
        ? task.taskDefinitionId
        : (serverEnvelope?.verified === true && typeof serverEnvelope?.taskDefinitionId === 'string'
          ? serverEnvelope.taskDefinitionId
          : null)))
    : (task?.frozen_task_spec_verified === false
      ? null
      : (typeof task?.task_definition_id === 'string'
        ? task.task_definition_id
        : (typeof task?.taskDefinitionId === 'string' ? task.taskDefinitionId : null)));
  const taskDefinitionVersionId = typeof task?.task_definition_version_id === 'string'
    ? task.task_definition_version_id
    : (typeof task?.taskDefinitionVersionId === 'string' ? task.taskDefinitionVersionId : null);
  const assemblyDigest = typeof task?.assembly_digest === 'string'
    ? task.assembly_digest
    : (typeof task?.assemblyDigest === 'string' ? task.assemblyDigest : null);
  const triggerSource = typeof task?.dag_trigger_meta?.trigger_source === 'string'
    ? task.dag_trigger_meta.trigger_source
    : (typeof task?.trigger_source === 'string' ? task.trigger_source : 'fleet_dispatch');
  const correlationId = typeof task?.dag_trigger_meta?.correlation_id === 'string'
    ? task.dag_trigger_meta.correlation_id
    : (typeof task?.correlation_id === 'string' ? task.correlation_id : null);
  const inputDigest = digestOf(task?.input ?? null);
  const decidedAt = typeof now === 'function' ? String(now()) : String(now);
  const forbiddenInputDagPlan = !allowTestFixturePlan && hasForbiddenInputDagPlan(task);

  const emitAudit = (event) => {
    if (typeof onAudit === 'function') {
      try {
        onAudit(event);
      } catch {
        // 审计回调异常不得影响确定性路由结果
      }
    }
  };

  const build = (route, ruleId, reasonCode, extra = {}) => {
    const decision = Object.freeze({
      schemaVersion: DAG_ROUTING_DECISION_SCHEMA_VERSION,
      taskRunId,
      taskDefinitionId: extra.redactTaskDefinitionId ? null : taskDefinitionId,
      taskDefinitionVersionId,
      assemblyDigest,
      route,
      ruleId,
      reasonCode,
      dagSpecDigest: extra.dagSpecDigest ?? null,
      frozenSpecDigest: extra.dagSpecDigest ?? serverEnvelope?.taskSpecDigest ?? assemblyDigest ?? null,
      executionMode: route,
      triggerSource,
      correlationId,
      killSwitchState: extra.killSwitchState ?? 'INACTIVE',
      inputDigest,
      fallbackPolicy,
      dshSpawned: false,
      forbiddenInputDagPlan,
      decidedAt,
    });
    if (route === 'REJECTED') {
      emitAudit({
        eventType: 'dag.route.rejected',
        task_run_id: taskRunId,
        task_definition_id: decision.taskDefinitionId,
        frozen_spec_digest: decision.frozenSpecDigest,
        execution_mode: route,
        trigger_source: triggerSource,
        correlation_id: correlationId,
        kill_switch_state: decision.killSwitchState,
        outcome: 'REJECTED',
        rule_id: ruleId,
        reason_code: reasonCode,
        occurred_at: decidedAt,
      });
    }
    return {
      route,
      ruleId,
      reasonCode,
      decision,
      validated: extra.validated ?? null,
      expectedDagSpecDigest: extra.expectedDagSpecDigest ?? null,
      rawDagSpecDigest: extra.rawDagSpecDigest ?? null,
      details: extra.details ?? null,
    };
  };

  // P1-3 / OD-01 硬红线：生产路径遇到 task.input.__dagPlan 一律 fail-closed 拒绝，绝不静默继续或回退 DSH
  if (forbiddenInputDagPlan) {
    return build('REJECTED', 'ROUTE_INPUT_DAGPLAN_FORBIDDEN', DAG_ERROR_CODES.DAG_INPUT_DAGPLAN_FORBIDDEN, {
      details: { reason: 'task.input.__dagPlan injection is forbidden in production (OD-01)' },
    });
  }

  // P0：Feature Flag 默认 OFF（保持既有非 DAG 路径 100% 兼容）
  if (!isDagRunnerEnabled(env)) {
    return build('DSH_REASONING', 'ROUTE_FLAG_OFF', DAG_ERROR_CODES.DAG_FEATURE_DISABLED);
  }

  const envelope = explicitDagPlan !== undefined
    ? {
      taskSpec: isPlainObject(task?.task_spec) ? task.task_spec : { executionMode: 'DAG_DETERMINISTIC', dag: explicitDagPlan },
      dagPlan: explicitDagPlan,
      executionMode: explicitExecutionMode ?? (isPlainObject(explicitDagPlan) ? explicitDagPlan.executionMode : null),
      serverEnvelope,
      serverVerifiedFlag: task?.frozen_task_spec_verified,
      source: 'explicit',
      forbiddenInputDagPlan: false,
    }
    : extractFrozenDagEnvelope(task, { allowTestFixturePlan });

  const mode = explicitExecutionMode ?? envelope.executionMode;
  const plan = envelope.dagPlan;
  const allowlist = parseDagAllowlist(env);
  const allowlisted = allowlist.size > 0 && (
    (taskDefinitionId && allowlist.has(taskDefinitionId))
    || (taskDefinitionVersionId && allowlist.has(taskDefinitionVersionId))
  );

  // Obs 2（PR #200 整改闭环）：
  // 当 DAG_RUNNER_ENABLED=ON 且 frozen_task_spec_verified === false（或显式 null / 信封 verified=false）时，
  // 无论是否命中 allowlist（含未命中 allowlist 边缘分支与非 DAG mode），一律无条件 REJECTED fail-closed，
  // 绝不回退到 DSH_REASONING！
  if (!allowTestFixturePlan && (
    task?.frozen_task_spec_verified === false
    || task?.frozen_task_spec_verified === null
    || serverEnvelope?.verified === false
  )) {
    return build('REJECTED', 'ROUTE_FROZEN_SPEC_UNVERIFIED', DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED, {
      redactTaskDefinitionId: true,
      details: {
        reason: task?.frozen_task_spec_error ?? serverEnvelope?.error ?? 'FROZEN_TASK_SPEC_NOT_VERIFIED',
        allowlisted,
        frozenTaskSpecVerified: task?.frozen_task_spec_verified ?? null,
      },
    });
  }

  // P2：显式要求 DSH_REASONING 时走既有 DSH 链
  if (mode === 'DSH_REASONING') {
    return build('DSH_REASONING', 'ROUTE_EXPLICIT_DSH', 'EXPLICIT_DSH_MODE');
  }

  // P1：未声明 DAG_DETERMINISTIC 且无冻结 dagPlan → 常规 DSH 推理（不受空 allowlist 影响）
  if (mode !== 'DAG_DETERMINISTIC' && !plan) {
    return build('DSH_REASONING', 'ROUTE_NO_DAG_SPEC', 'NO_DAG_PLAN_DECLARED');
  }

  // Obs 2 补齐：显式声明 DAG_DETERMINISTIC 或携带冻结 dagPlan 但缺失 frozen_task_spec_verified=true 标记，
  // 无论是否命中 allowlist 均无条件 REJECTED fail-closed（绝不静默回退 DSH）。
  if (!allowTestFixturePlan && task?.frozen_task_spec_verified !== true) {
    return build('REJECTED', 'ROUTE_FROZEN_SPEC_UNVERIFIED', DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED, {
      redactTaskDefinitionId: true,
      details: {
        reason: task?.frozen_task_spec_error ?? 'FROZEN_TASK_SPEC_VERIFIED_MISSING',
        allowlisted,
        frozenTaskSpecVerified: task?.frozen_task_spec_verified ?? null,
      },
    });
  }

  // P1-5 & Obs 1：独立运行时 Kill-Switch（文件哨兵 / 内存开关 / FS 异常确定性 fail-closed，无需重启）
  const ks = evaluateDagKillSwitch({ env, killSwitchFile, runtimeKillSwitch, statFn, warn, onAudit, auditGate: killSwitchAuditGate, now });
  if (ks.active) {
    return build('REJECTED', 'ROUTE_KILL_SWITCH_ACTIVE', DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE, {
      killSwitchState: ks.state,
      details: {
        reason: ks.state === 'FS_ERROR_FAIL_CLOSED'
          ? `DAG kill-switch filesystem check failed (${ks.errorCode}); enforced FAIL_CLOSED`
          : 'DAG runner runtime kill-switch is active',
        state: ks.state,
        errorCode: ks.errorCode,
      },
    });
  }

  // P3：精确白名单检查（空 allowlist 拒绝全部显式 DAG，绝不 fail-open，绝不回退 DSH）
  if (!allowlisted) {
    return build('REJECTED', 'ROUTE_ALLOWLIST_MISS', DAG_ERROR_CODES.DAG_TASK_DEF_NOT_ALLOWLISTED, {
      killSwitchState: ks.state,
    });
  }

  // P4：强制校验治理面可信版本/摘要信封（P0-1 & P1-4）+ 静态 Schema/图/只读锁死校验
  if (!plan) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', DAG_ERROR_CODES.DAG_SCHEMA_INVALID, {
      killSwitchState: ks.state,
      details: { reason: 'executionMode=DAG_DETERMINISTIC requires a frozen task_spec.dag plan' },
    });
  }
  if (!allowTestFixturePlan) {
    const trusted = verifyTrustedFrozenEnvelope(task, envelope.taskSpec, plan);
    if (!trusted.ok) {
      return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED, {
        killSwitchState: ks.state,
        details: { reason: trusted.reason },
      });
    }
  }

  const validated = validateDagPlan(plan);
  if (!validated.ok) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', validated.code, {
      killSwitchState: ks.state,
      details: validated.details,
    });
  }

  // P5：受保护集成通道可用性
  const integrationCheck = checkRequiredIntegrations(validated.normalizedPlan.steps, integrations);
  if (!integrationCheck.ok) {
    return build('REJECTED', 'ROUTE_UNSUPPORTED_CAPABILITY', DAG_ERROR_CODES.DAG_REQUIRED_INTEGRATION_UNAVAILABLE, {
      dagSpecDigest: validated.dagSpecDigest,
      killSwitchState: ks.state,
      details: { reason: integrationCheck.reason },
    });
  }

  // P6：本地纵深策略预检（不替代执行期每步实时远程 PEP/PDP）
  const policyCheck = checkLocalPolicyForSteps(validated.normalizedPlan.steps, runtimePolicy);
  if (!policyCheck.ok) {
    return build('REJECTED', 'ROUTE_LOCAL_POLICY_DENY', policyCheck.code, {
      dagSpecDigest: validated.dagSpecDigest,
      killSwitchState: ks.state,
      details: { stepId: policyCheck.stepId, tool: policyCheck.tool },
    });
  }

  // P7：命中确定性只读直跑
  return build('DAG_DETERMINISTIC', 'ROUTE_DETERMINISTIC_OK', 'DAG_ROUTE_MATCHED', {
    dagSpecDigest: validated.dagSpecDigest,
    rawDagSpecDigest: digestOf(plan),
    validated,
    expectedDagSpecDigest: validated.dagSpecDigest,
    killSwitchState: ks.state,
  });
}
