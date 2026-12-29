// PR-A Phase 1 MVP（Owner item 289 / G-S2 PASS Rev 2 / A/C PR #200 整改闭环）：
// 100% 纯函数确定性分流器（默认 Flag OFF，空 allowlist 拒绝全部 DAG，唯一 FAIL_CLOSED）。
//
// P0-1 / OD-01 = A：生产路径仅消费治理面 GET /api/v1/task-runs 只读投影的可信冻结 task_spec 与
// `frozen_task_spec_envelope`，强制校验 taskRunId / taskDefinitionVersionId / assemblyDigest /
// taskSpecDigest / dagSpecDigest；不信任 task_spec 内自报字段；严禁 task.input.__dagPlan 注入。
// P1-3：生产遇到 task.input.__dagPlan 一律 fail-closed 拒绝 DAG_INPUT_DAGPLAN_FORBIDDEN 并写决策标记。
// P1-5：独立运行时 Kill-Switch（文件哨兵 / 内存开关）立即阻断新 DAG 并中止在途 DAG（无需重启）。
import { existsSync } from 'node:fs';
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
export const DAG_FALLBACK_POLICY_FAIL_CLOSED = 'FAIL_CLOSED';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** 仅严格 'true' 或 '1' 视为启用，其余含空值/拼写错误一律 false（默认 OFF）。 */
export function isDagRunnerEnabled(env = process.env) {
  const raw = String(env?.[DAG_RUNNER_ENABLED_ENV] ?? '').trim();
  return raw === 'true' || raw === '1';
}

/** 独立运行时 Kill-Switch 判定（内存标志或文件哨兵任一命中即立即生效，无需重启）。 */
export function isDagKillSwitchActive({ env = process.env, killSwitchFile = null, runtimeKillSwitch = false } = {}) {
  if (runtimeKillSwitch === true) return true;
  const file = typeof killSwitchFile === 'string' && killSwitchFile.trim()
    ? killSwitchFile.trim()
    : (typeof env?.[DAG_RUNNER_KILL_SWITCH_FILE_ENV] === 'string' ? env[DAG_RUNNER_KILL_SWITCH_FILE_ENV].trim() : '');
  if (!file) return false;
  try {
    return existsSync(file);
  } catch {
    return false;
  }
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
  now = () => new Date().toISOString(),
  warn = undefined,
} = {}) {
  const fallbackPolicy = resolveDagFallbackPolicy(env, { warn });
  const taskRunId = typeof task?.id === 'string' ? task.id : null;
  const serverEnvelope = isPlainObject(task?.frozen_task_spec_envelope) ? task.frozen_task_spec_envelope : null;
  const taskDefinitionId = typeof task?.task_definition_id === 'string'
    ? task.task_definition_id
    : (typeof task?.taskDefinitionId === 'string'
      ? task.taskDefinitionId
      : (typeof serverEnvelope?.taskDefinitionId === 'string' ? serverEnvelope.taskDefinitionId : null));
  const taskDefinitionVersionId = typeof task?.task_definition_version_id === 'string'
    ? task.task_definition_version_id
    : (typeof task?.taskDefinitionVersionId === 'string' ? task.taskDefinitionVersionId : null);
  const assemblyDigest = typeof task?.assembly_digest === 'string'
    ? task.assembly_digest
    : (typeof task?.assemblyDigest === 'string' ? task.assemblyDigest : null);
  const inputDigest = digestOf(task?.input ?? null);
  const decidedAt = typeof now === 'function' ? String(now()) : String(now);
  const forbiddenInputDagPlan = !allowTestFixturePlan && hasForbiddenInputDagPlan(task);

  const build = (route, ruleId, reasonCode, extra = {}) => {
    const decision = Object.freeze({
      schemaVersion: DAG_ROUTING_DECISION_SCHEMA_VERSION,
      taskRunId,
      taskDefinitionId,
      taskDefinitionVersionId,
      assemblyDigest,
      route,
      ruleId,
      reasonCode,
      dagSpecDigest: extra.dagSpecDigest ?? null,
      inputDigest,
      fallbackPolicy,
      dshSpawned: false,
      forbiddenInputDagPlan,
      decidedAt,
    });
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

  // P0：Feature Flag 默认 OFF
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

  // P2：显式要求 DSH_REASONING 时走既有 DSH 链
  if (mode === 'DSH_REASONING') {
    return build('DSH_REASONING', 'ROUTE_EXPLICIT_DSH', 'EXPLICIT_DSH_MODE');
  }

  // P0-1 补齐：若任务命中白名单，但治理面标记 frozen_task_spec_verified=false（缺少/篡改/非 ASSEMBLED）
  // 必须 REJECTED fail-closed，绝不能落入 P1 静默回退到 DSH！
  if (allowlisted && task?.frozen_task_spec_verified === false) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED, {
      details: { reason: task?.frozen_task_spec_error ?? 'FROZEN_TASK_SPEC_NOT_VERIFIED' },
    });
  }

  // P1：未声明 DAG_DETERMINISTIC 且无冻结 dagPlan → 常规 DSH 推理（不受空 allowlist 影响）
  if (mode !== 'DAG_DETERMINISTIC' && !plan) {
    return build('DSH_REASONING', 'ROUTE_NO_DAG_SPEC', 'NO_DAG_PLAN_DECLARED');
  }

  // P1-5：独立运行时 Kill-Switch（无需重启，立即阻断新 DAG，绝不回退 DSH）
  if (isDagKillSwitchActive({ env, killSwitchFile, runtimeKillSwitch })) {
    return build('REJECTED', 'ROUTE_KILL_SWITCH_ACTIVE', DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE, {
      details: { reason: 'DAG runner runtime kill-switch is active' },
    });
  }

  // P3：精确白名单检查（空 allowlist 拒绝全部显式 DAG，绝不 fail-open，绝不回退 DSH）
  if (!allowlisted) {
    return build('REJECTED', 'ROUTE_ALLOWLIST_MISS', DAG_ERROR_CODES.DAG_TASK_DEF_NOT_ALLOWLISTED);
  }

  // P4：强制校验治理面可信版本/摘要信封（P0-1 & P1-4）+ 静态 Schema/图/只读锁死校验
  if (!plan) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', DAG_ERROR_CODES.DAG_SCHEMA_INVALID, {
      details: { reason: 'executionMode=DAG_DETERMINISTIC requires a frozen task_spec.dag plan' },
    });
  }
  if (!allowTestFixturePlan) {
    const trusted = verifyTrustedFrozenEnvelope(task, envelope.taskSpec, plan);
    if (!trusted.ok) {
      return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED, {
        details: { reason: trusted.reason },
      });
    }
  }

  const validated = validateDagPlan(plan);
  if (!validated.ok) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', validated.code, {
      details: validated.details,
    });
  }

  // P5：受保护集成通道可用性
  const integrationCheck = checkRequiredIntegrations(validated.normalizedPlan.steps, integrations);
  if (!integrationCheck.ok) {
    return build('REJECTED', 'ROUTE_UNSUPPORTED_CAPABILITY', DAG_ERROR_CODES.DAG_REQUIRED_INTEGRATION_UNAVAILABLE, {
      dagSpecDigest: validated.dagSpecDigest,
      details: { reason: integrationCheck.reason },
    });
  }

  // P6：本地纵深策略预检（不替代执行期每步实时远程 PEP/PDP）
  const policyCheck = checkLocalPolicyForSteps(validated.normalizedPlan.steps, runtimePolicy);
  if (!policyCheck.ok) {
    return build('REJECTED', 'ROUTE_LOCAL_POLICY_DENY', policyCheck.code, {
      dagSpecDigest: validated.dagSpecDigest,
      details: { stepId: policyCheck.stepId, tool: policyCheck.tool },
    });
  }

  // P7：命中确定性只读直跑
  return build('DAG_DETERMINISTIC', 'ROUTE_DETERMINISTIC_OK', 'DAG_ROUTE_MATCHED', {
    dagSpecDigest: validated.dagSpecDigest,
    rawDagSpecDigest: digestOf(plan),
    validated,
    expectedDagSpecDigest: validated.dagSpecDigest,
  });
}
