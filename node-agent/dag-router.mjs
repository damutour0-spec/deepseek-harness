// PR-A Phase 1 MVP（Owner item 289 / G-S2 PASS Rev 2）：
// 100% 纯函数确定性分流器（P0..P7 优先级，默认 Flag OFF，空 allowlist 拒绝全部 DAG，唯一 FAIL_CLOSED）。
//
// OD-01 = A：生产路径仅从冻结 TaskRun task_spec 读取 DAG Plan，严禁从 task.input.__dagPlan 注入。
// OD-02 = A：Phase 1 纯只读锁死，不依赖 guardWrites 放行任何写工具。
// R-03：彻底消除 allowlist/fallback 矛盾——MVP 仅允许 FAIL_CLOSED，空 allowlist 拒绝全部显式 DAG。
import { mcpPublicToolName } from './erp-mcp.mjs';
import {
  DAG_ERROR_CODES,
  DAG_ROUTING_DECISION_SCHEMA_VERSION,
  computeDagSpecDigest,
  digestOf,
  isForbiddenTriggerToolName,
  isWriteToolName,
  validateDagPlan,
} from './dag-schema.mjs';

export const DAG_RUNNER_ENABLED_ENV = 'DAG_RUNNER_ENABLED';
export const DAG_RUNNER_ALLOWLIST_ENV = 'DAG_RUNNER_ALLOWLIST_TASK_DEFS';
export const DAG_RUNNER_FALLBACK_POLICY_ENV = 'DAG_RUNNER_FALLBACK_POLICY';
export const DAG_FALLBACK_POLICY_FAIL_CLOSED = 'FAIL_CLOSED';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** 仅严格 'true' 或 '1' 视为启用，其余含空值/拼写错误一律 false（默认 OFF）。 */
export function isDagRunnerEnabled(env = process.env) {
  const raw = String(env?.[DAG_RUNNER_ENABLED_ENV] ?? '').trim();
  return raw === 'true' || raw === '1';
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

/** 检测任务输入是否携带禁止的 __dagPlan 注入字段（OD-01 生产审计断言用）。 */
export function hasForbiddenInputDagPlan(task) {
  return Boolean(
    isPlainObject(task?.input)
    && Object.prototype.hasOwnProperty.call(task.input, '__dagPlan')
    && task.input.__dagPlan !== undefined,
  );
}

/**
 * OD-01 = A：仅从冻结 TaskRun task_spec 提取 DAG 声明与版本/摘要。
 * 生产路径严禁读取 task.input.__dagPlan；仅在 E0/E1 离线测试夹具显式传入
 * `allowTestFixturePlan: true` 时允许测试夹具注入。
 */
export function extractFrozenDagEnvelope(task, options = {}) {
  const taskSpec = isPlainObject(task?.task_spec)
    ? task.task_spec
    : (isPlainObject(task?.taskSpec) ? task.taskSpec : null);

  let dagPlan = null;
  let executionMode = null;
  let expectedDagSpecDigest = null;
  let specTaskDefVersionId = null;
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
    if (typeof taskSpec.dagSpecDigest === 'string' && taskSpec.dagSpecDigest.trim()) {
      expectedDagSpecDigest = taskSpec.dagSpecDigest.trim();
    }
    if (typeof taskSpec.taskDefinitionVersionId === 'string' && taskSpec.taskDefinitionVersionId.trim()) {
      specTaskDefVersionId = taskSpec.taskDefinitionVersionId.trim();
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

  return {
    dagPlan,
    executionMode,
    expectedDagSpecDigest,
    specTaskDefVersionId,
    source,
    inputDagPlanIgnored: source !== 'test_fixture.__dagPlan' && hasForbiddenInputDagPlan(task),
  };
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
 * 确定性分流判定器（P0 ~ P7 短路，100% 纯函数，可审计）。
 */
export function resolveDagRoute({
  env = process.env,
  task = {},
  dagPlan: explicitDagPlan = undefined,
  executionMode: explicitExecutionMode = undefined,
  runtimePolicy = null,
  integrations = null,
  allowTestFixturePlan = false,
  now = () => new Date().toISOString(),
  warn = undefined,
} = {}) {
  const fallbackPolicy = resolveDagFallbackPolicy(env, { warn });
  const taskRunId = typeof task?.id === 'string' ? task.id : null;
  const taskDefinitionId = typeof task?.task_definition_id === 'string'
    ? task.task_definition_id
    : (typeof task?.taskDefinitionId === 'string' ? task.taskDefinitionId : null);
  const taskDefinitionVersionId = typeof task?.task_definition_version_id === 'string'
    ? task.task_definition_version_id
    : (typeof task?.taskDefinitionVersionId === 'string' ? task.taskDefinitionVersionId : null);
  const assemblyDigest = typeof task?.assembly_digest === 'string'
    ? task.assembly_digest
    : (typeof task?.assemblyDigest === 'string' ? task.assemblyDigest : null);
  const inputDigest = digestOf(task?.input ?? null);
  const decidedAt = typeof now === 'function' ? String(now()) : String(now);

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
      decidedAt,
    });
    return {
      route,
      ruleId,
      reasonCode,
      decision,
      validated: extra.validated ?? null,
      expectedDagSpecDigest: extra.expectedDagSpecDigest ?? null,
      details: extra.details ?? null,
    };
  };

  // P0：Feature Flag 默认 OFF
  if (!isDagRunnerEnabled(env)) {
    return build('DSH_REASONING', 'ROUTE_FLAG_OFF', DAG_ERROR_CODES.DAG_FEATURE_DISABLED);
  }

  const envelope = explicitDagPlan !== undefined
    ? {
      dagPlan: explicitDagPlan,
      executionMode: explicitExecutionMode ?? (isPlainObject(explicitDagPlan) ? explicitDagPlan.executionMode : null),
      expectedDagSpecDigest: typeof task?.task_spec?.dagSpecDigest === 'string' ? task.task_spec.dagSpecDigest : null,
      specTaskDefVersionId: typeof task?.task_spec?.taskDefinitionVersionId === 'string' ? task.task_spec.taskDefinitionVersionId : null,
      source: 'explicit',
      inputDagPlanIgnored: hasForbiddenInputDagPlan(task),
    }
    : extractFrozenDagEnvelope(task, { allowTestFixturePlan });

  const mode = explicitExecutionMode ?? envelope.executionMode;
  const plan = envelope.dagPlan;

  // P2（前置判定显式 DSH 模式）：显式要求 DSH_REASONING 时无论是否带 dag 字段均走既有 DSH 链
  if (mode === 'DSH_REASONING') {
    return build('DSH_REASONING', 'ROUTE_EXPLICIT_DSH', 'EXPLICIT_DSH_MODE');
  }

  // P1：未声明 DAG_DETERMINISTIC 且无冻结 dagPlan → 常规 DSH 推理（不受空 allowlist 影响）
  if (mode !== 'DAG_DETERMINISTIC' && !plan) {
    return build('DSH_REASONING', 'ROUTE_NO_DAG_SPEC', 'NO_DAG_PLAN_DECLARED');
  }

  // P3：精确白名单检查（空 allowlist 拒绝全部显式 DAG，绝不 fail-open，绝不回退 DSH）
  const allowlist = parseDagAllowlist(env);
  const allowlisted = allowlist.size > 0 && (
    (taskDefinitionId && allowlist.has(taskDefinitionId))
    || (taskDefinitionVersionId && allowlist.has(taskDefinitionVersionId))
  );
  if (!allowlisted) {
    return build('REJECTED', 'ROUTE_ALLOWLIST_MISS', DAG_ERROR_CODES.DAG_TASK_DEF_NOT_ALLOWLISTED);
  }

  // P4：静态校验（Schema/互斥/写锁死/无环/闭包/预算/ReDoS）+ OD-01 冻结版本/摘要一致性
  if (!plan) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', DAG_ERROR_CODES.DAG_SCHEMA_INVALID, {
      details: { reason: 'executionMode=DAG_DETERMINISTIC requires a frozen task_spec.dag plan' },
    });
  }
  const validated = validateDagPlan(plan);
  if (!validated.ok) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', validated.code, {
      details: validated.details,
    });
  }
  if (envelope.specTaskDefVersionId && taskDefinitionVersionId && envelope.specTaskDefVersionId !== taskDefinitionVersionId) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED, {
      dagSpecDigest: validated.dagSpecDigest,
      details: { reason: 'task_spec.taskDefinitionVersionId mismatch' },
    });
  }
  if (envelope.expectedDagSpecDigest && envelope.expectedDagSpecDigest !== validated.dagSpecDigest) {
    return build('REJECTED', 'ROUTE_SCHEMA_OR_GRAPH_INVALID', DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED, {
      dagSpecDigest: validated.dagSpecDigest,
      details: { reason: 'task_spec.dagSpecDigest mismatch' },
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
    validated,
    expectedDagSpecDigest: envelope.expectedDagSpecDigest,
  });
}
