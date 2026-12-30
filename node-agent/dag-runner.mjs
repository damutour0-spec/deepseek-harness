// PR-A Phase 1 MVP（Owner item 289 / G-S2 PASS Rev 2）：
// 执行层确定性只读 DAG Runner（0 DSH CLI 子进程 / 0 LLM Token）。
//
// 安全与治理硬约束：
// - Phase 1 仅执行 3 类节点：MCP_TOOL_CALL（ERP 4 只读 + QMS 1 只读）、BUILTIN_TRANSFORM、CONDITION_BRANCH；
// - 每步受保护调用实时走 /gateway/mcp/check + ERP/QMS MCP HTTP（mTLS + 内存短期 RIT + x-eaagp-session-id + x-eaagp-task-id），
//   零本地 ALLOW 缓存，服务端派生权威非空六字段 RuntimeActor 并落全新 authorization_decisions.id；
// - 严格遵守 Lease/Generation 正交、SP1 停止标志安全点、撤权/STOP 立即 fail-fast 中止全 DAG；
// - 拓扑层有界并发 + Promise.allSettled + fail-fast 中止兄弟步 + 下游 SKIPPED + finally 全资源零泄漏清理（不停止共享 leaseRenewal）；
// - WAL 工具事件调用 toolEvents.recordDirectToolEvent（仅 sha256: 哈希，零正文/零 Prompt/零秘密落盘）；
// - 离线 --dry-run CLI 仅做本地静态校验与拓扑分层，零网络/零 DSH。
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactContextSecrets } from './context-delivery.mjs';
import { ERP_MCP_PATH, ERP_SESSION_ID_HEADER, ERP_TASK_ID_HEADER, mcpPublicToolName } from './erp-mcp.mjs';
import { QMS_MCP_PATH } from './qms-mcp.mjs';
import { transportRequest } from './transport.mjs';
import {
  DAG_ERROR_CODES,
  deepFreeze,
  digestOf,
  isForbiddenTriggerToolName,
  isWriteToolName,
  readSafeFieldPath,
  resolveSafeRefs,
  validateDataAgainstRestrictedSchema,
  validateDagPlan,
  validateFieldPath,
} from './dag-schema.mjs';
import { evaluateCondition, runBuiltinTransform } from './dag-transforms.mjs';

export const DAG_TASK_MEMORY_MB = 32;
export const DAG_CIRCUIT_BREAKER_THRESHOLD = 5;

export const DAG_REVOCATION_TERMINAL_CODES = Object.freeze([
  'RUNTIME_IDENTITY_REVOKED',
  'RUNTIME_IDENTITY_EPOCH_STALE',
  'RUNTIME_IDENTITY_AUDIENCE_MISMATCH',
  'LEASE_REVOKED',
  'LEASE_EXPIRED',
  'LEASE_GENERATION_STALE',
  'LEASE_NOT_ACTIVE',
  'GRANT_REVOKED',
  'GRANT_EXPIRED',
  'GRANT_NOT_ACTIVE',
  'SUBSCRIPTION_STOPPED',
  'STOP_SESSION_AND_REVOKE_LEASE',
]);
const REVOCATION_CODE_SET = new Set(DAG_REVOCATION_TERMINAL_CODES);

const NON_RETRYABLE_AUDIT_CODES = new Set([
  'RUNTIME_AUDIT_UNAVAILABLE',
  'GATEWAY_AUDIT_UNAVAILABLE',
  'DECISION_STORE_UNAVAILABLE',
  'ERP_AUTHORIZATION_UNAVAILABLE',
  'TOOL_AUTHORIZATION_UNAVAILABLE',
]);

const DENIED_ERROR_CODES = new Set([
  'ACTION_DENIED',
  'ERP_TOOL_DENIED',
  'TOOL_DENIED',
  'TOOL_NOT_IN_ROLE_PACKAGE',
  'TOOL_INVOCATION_NOT_RECORDED',
  'ERP_AUTHORIZATION_UNAVAILABLE',
  'TOOL_AUTHORIZATION_UNAVAILABLE',
  'RUNTIME_AUDIT_UNAVAILABLE',
  'GATEWAY_AUDIT_UNAVAILABLE',
  'RUNTIME_IDENTITY_REQUIRED',
  'RUNTIME_IDENTITY_INVALID',
  'RUNTIME_IDENTITY_EXPIRED',
  'RUNTIME_IDENTITY_REVOKED',
  'RUNTIME_IDENTITY_EPOCH_STALE',
  'RUNTIME_IDENTITY_AUDIENCE_MISMATCH',
  'RUNTIME_IDENTITY_SCOPE_INSUFFICIENT',
  'RUNTIME_LEGACY_JWT_FORBIDDEN',
  'SESSION_REQUIRED',
  'TASK_REQUIRED',
  'SESSION_NOT_FOUND',
  'SESSION_NOT_ACTIVE',
  'TASK_SESSION_MISMATCH',
  'MANIFEST_ENTRY_MISSING',
  'MANIFEST_DIGEST_MISMATCH',
  'GRANT_CAPABILITY_MISSING',
  'DATA_SCOPE_MISSING',
  'MCP_TOOL_DENIED',
]);

function dagError(code, message, details = {}) {
  const err = new Error(message || code);
  err.code = code;
  err.details = details;
  return err;
}

export function isRevocationOrLeaseTerminalCode(code, extra = {}) {
  const normalized = String(code ?? '').trim();
  if (REVOCATION_CODE_SET.has(normalized)) return true;
  if (extra?.reasonCode && REVOCATION_CODE_SET.has(String(extra.reasonCode).trim())) return true;
  if (extra?.sessionDecision && typeof extra.sessionDecision === 'object') return true;
  if (typeof extra?.policyId === 'string' && extra.policyId.startsWith('pol.grant.')) return true;
  return false;
}

function isAbortError(error) {
    if (error && (error.name === 'AbortError'
      || error.code === 'ABORT_ERR'
      || error.code === DAG_ERROR_CODES.DAG_TIMEOUT
      || error.code === DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED
      || error.code === DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE
      || error.code === DAG_ERROR_CODES.DAG_REVOCATION_ABORTED)) {
      return true;
    }
    return false;
}

function backoffMs(initialBackoffMs, attempt) {
  const base = Number.isFinite(Number(initialBackoffMs)) ? Number(initialBackoffMs) : 250;
  return Math.min(5_000, base * (2 ** Math.max(0, attempt - 1)));
}

function sleepAbortable(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolveSleep) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveSleep();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      resolveSleep();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function assertBoundedStepOutput(output, budgets, currentTotalBytes) {
  const serialized = JSON.stringify(output ?? null);
  const bytes = Buffer.byteLength(serialized ?? 'null', 'utf8');
  if (bytes > budgets.maxStepOutputBytes) {
    throw dagError(
      DAG_ERROR_CODES.DAG_OUTPUT_TOO_LARGE,
      `Step output ${bytes} bytes exceeds limit ${budgets.maxStepOutputBytes}`,
      { bytes, maxStepOutputBytes: budgets.maxStepOutputBytes },
    );
  }
  if (currentTotalBytes + bytes > budgets.maxTotalMemoryBytes) {
    throw dagError(
      DAG_ERROR_CODES.DAG_OUTPUT_TOO_LARGE,
      `Total DAG memory ${currentTotalBytes + bytes} bytes exceeds limit ${budgets.maxTotalMemoryBytes}`,
      { totalBytes: currentTotalBytes + bytes, maxTotalMemoryBytes: budgets.maxTotalMemoryBytes },
    );
  }
  return bytes;
}

function assertLocalPolicyAllowsReadOnlyMcp(mcpTool, runtimePolicy) {
  const { server, tool, accessMode } = mcpTool;
  if (isForbiddenTriggerToolName(tool)) {
    throw dagError(DAG_ERROR_CODES.DAG_FORBIDDEN_TOOL, `Forbidden trigger tool "${tool}"`, { tool });
  }
  // OD-02 = A：无条件拒绝写工具，绝不看 guardWrites
  if (accessMode !== 'READ_ONLY' || isWriteToolName(tool)) {
    throw dagError(DAG_ERROR_CODES.DAG_WRITE_TOOL_DISABLED_IN_MVP, `Write tool "${tool}" disabled in Phase 1 MVP`, { tool, accessMode });
  }
  if (!runtimePolicy) return;
  const publicName = mcpPublicToolName(server, tool);
  const deny = Array.isArray(runtimePolicy.toolDeny) ? runtimePolicy.toolDeny.map(String) : [];
  if (deny.includes(tool) || deny.includes(publicName)) {
    throw dagError(DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED, `Tool "${tool}" denied by runtimePolicy.toolDeny`, { tool });
  }
  const allow = Array.isArray(runtimePolicy.toolAllow) ? runtimePolicy.toolAllow.map(String).filter(Boolean) : [];
  if (allow.length > 0 && !allow.includes(tool) && !allow.includes(publicName)) {
    throw dagError(DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED, `Tool "${tool}" is outside runtimePolicy.toolAllow`, { tool });
  }
}

/** 默认 /gateway/mcp/check HTTP 适配器（复用 mTLS transportRequest，绝不记录 token）。 */
export async function postGatewayMcpCheck({
  gatewayBaseUrl,
  ritToken,
  server,
  tool,
  runtimeToolName,
  sessionId,
  signal,
  timeoutMs = 5_000,
  request = transportRequest,
}) {
  const base = String(gatewayBaseUrl ?? '').replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '');
  if (!base) {
    return { allowed: false, code: 'GATEWAY_URL_UNCONFIGURED', requestId: null, timedOut: false };
  }
  try {
    const res = await request(`${base}/gateway/mcp/check`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(ritToken ? { authorization: `Bearer ${ritToken}` } : {}),
      },
      body: JSON.stringify({
        server,
        tool,
        runtimeToolName,
        sessionId: sessionId ?? null,
      }),
      signal,
      timeoutMs,
    });
    const body = await res.json().catch(() => null);
    const requestId = body?.requestId ?? body?.error?.requestId ?? null;
    if (res.ok && body?.allowed === true) {
      return { allowed: true, requestId, status: res.status };
    }
    const code = body?.error?.code ?? (res.status === 401 ? 'RUNTIME_IDENTITY_REQUIRED' : 'MCP_TOOL_DENIED');
    return {
      allowed: false,
      status: res.status,
      code,
      reasonCode: body?.error?.details?.reasonCode ?? null,
      requestId,
      timedOut: false,
    };
  } catch (error) {
    const timedOut = error?.code === 'ETIMEDOUT' || signal?.reason === DAG_ERROR_CODES.DAG_TIMEOUT;
    return {
      allowed: false,
      status: null,
      code: timedOut ? DAG_ERROR_CODES.DAG_TIMEOUT : 'GATEWAY_UNREACHABLE',
      requestId: null,
      timedOut,
      aborted: isAbortError(error),
    };
  }
}

/** 默认 ERP/QMS MCP HTTP JSON-RPC tools/call 适配器（复用 mTLS，强制带 session/task 头）。 */
export async function postMcpToolCall({
  endpoint,
  ritToken,
  headers = {},
  tool,
  toolCallId = 'dag-call',
  arguments: toolArgs = {},
  signal,
  timeoutMs = 10_000,
  request = transportRequest,
}) {
  if (!endpoint) {
    return { ok: false, denied: false, retryable: false, code: DAG_ERROR_CODES.DAG_REQUIRED_INTEGRATION_UNAVAILABLE };
  }
  try {
    const res = await request(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(ritToken ? { authorization: `Bearer ${ritToken}` } : {}),
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: toolCallId,
        method: 'tools/call',
        params: { name: tool, arguments: toolArgs },
      }),
      signal,
      timeoutMs,
    });
    const body = await res.json().catch(() => null);

    // 1. HTTP 级或 JSON-RPC 顶层错误（如 401/403/409/503）
    if (!res.ok || body?.error) {
      const rpcErr = body?.error ?? {};
      const errData = rpcErr?.data ?? {};
      const code = String(errData?.code ?? rpcErr?.code ?? `HTTP_${res.status}`);
      const reasonCode = errData?.details?.reasonCode ?? errData?.reasonCode ?? null;
      const decisionId = errData?.details?.authorizationDecisionId ?? errData?.authorizationDecisionId ?? errData?.decisionId ?? null;
      const policyId = errData?.details?.policyId ?? errData?.policyId ?? null;
      const sessionDecision = errData?.details?.sessionDecision ?? errData?.sessionDecision ?? null;
      const isRevoke = isRevocationOrLeaseTerminalCode(code, { reasonCode, policyId, sessionDecision });
      const isAuditUnavailable = NON_RETRYABLE_AUDIT_CODES.has(code);
      const denied = isRevoke || isAuditUnavailable || res.status === 401 || res.status === 403 || res.status === 409 || DENIED_ERROR_CODES.has(code) || (reasonCode && DENIED_ERROR_CODES.has(String(reasonCode)));
      const retryable = !denied && !isRevoke && !isAuditUnavailable && (res.status >= 500 || res.status === 429);
      return {
        ok: false,
        status: res.status,
        denied,
        retryable,
        code,
        reasonCode,
        decisionId,
        policyId,
        sessionDecision,
        timedOut: false,
      };
    }

    // 2. JSON-RPC 200 结果壳（ERP/QMS MCP tools/call 标准响应）
    const mcpResult = body?.result ?? null;
    if (!mcpResult || typeof mcpResult !== 'object') {
      return { ok: false, status: res.status, denied: false, retryable: false, code: 'MCP_RESPONSE_INVALID' };
    }

    if (mcpResult.isError === true) {
      const structured = mcpResult.structuredContent ?? {};
      const errObj = structured?.error ?? structured;
      const details = errObj?.details ?? {};
      const code = String(errObj?.code ?? 'MCP_TOOL_ERROR');
      const reasonCode = details?.reasonCode ?? errObj?.reasonCode ?? null;
      const decisionId = details?.authorizationDecisionId ?? errObj?.authorizationDecisionId ?? details?.decisionId ?? errObj?.decisionId ?? null;
      const policyId = details?.policyId ?? errObj?.policyId ?? null;
      const sessionDecision = details?.sessionDecision ?? errObj?.sessionDecision ?? null;
      const isRevoke = isRevocationOrLeaseTerminalCode(code, { reasonCode, policyId, sessionDecision });
      const isAuditUnavailable = NON_RETRYABLE_AUDIT_CODES.has(code) || NON_RETRYABLE_AUDIT_CODES.has(String(reasonCode ?? ''));
      const denied = isRevoke || isAuditUnavailable || DENIED_ERROR_CODES.has(code) || (reasonCode && DENIED_ERROR_CODES.has(String(reasonCode)));
      const retryable = !denied && !isRevoke && !isAuditUnavailable && (code === 'ERP_ADAPTER_UNAVAILABLE' || code === 'QMS_ADAPTER_FAILED' || code === 'TRANSIENT_ERROR');
      return {
        ok: false,
        status: res.status,
        denied,
        retryable,
        code,
        reasonCode,
        decisionId,
        policyId,
        sessionDecision,
        timedOut: false,
      };
    }

    let data = mcpResult.structuredContent;
    if (data === undefined && Array.isArray(mcpResult.content)) {
      const textItem = mcpResult.content.find((c) => c?.type === 'text' && typeof c.text === 'string');
      if (textItem) {
        try { data = JSON.parse(textItem.text); } catch { data = { text: textItem.text }; }
      }
    }
    const decisionId = data?.authorizationDecisionId ?? data?.decisionId ?? data?._meta?.decisionId ?? null;
    return {
      ok: true,
      status: res.status,
      data: data ?? null,
      decisionId,
    };
  } catch (error) {
    const timedOut = error?.code === 'ETIMEDOUT' || signal?.reason === DAG_ERROR_CODES.DAG_TIMEOUT;
    const aborted = isAbortError(error) && !timedOut;
    return {
      ok: false,
      status: null,
      denied: false,
      retryable: !aborted,
      code: timedOut ? DAG_ERROR_CODES.DAG_TIMEOUT : (aborted ? String(signal?.reason ?? DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED) : 'MCP_NETWORK_ERROR'),
      timedOut,
      aborted,
    };
  }
}

function extractOutputBinding(outputBinding, stepOutputs) {
  const base = stepOutputs.get(outputBinding.sourceStepId);
  if (!outputBinding.path) return base;
  const parsed = validateFieldPath(outputBinding.path);
  if (!parsed.ok) {
    throw dagError(DAG_ERROR_CODES.DAG_REF_PATH_INVALID, `Invalid outputBinding.path: ${outputBinding.path}`);
  }
  return readSafeFieldPath(base, parsed.segments);
}

/**
 * 核心确定性只读 DAG 执行函数（R-01 ~ R-07 全闭环）。
 */
export async function executeDagTask({
  task,
  plan,
  expectedDagSpecDigest = null,
  sessionContext = {},
  runtimePolicy = null,
  controller = {},
  deps = {},
}) {
  const startedWallMs = Date.now();
  const validated = validateDagPlan(plan);
  if (!validated.ok) {
    return {
      ok: false,
      cancelled: false,
      errorCode: validated.code,
      errorMessage: validated.message,
      details: validated.details,
      dagSummary: null,
    };
  }
  if (expectedDagSpecDigest && expectedDagSpecDigest !== validated.dagSpecDigest) {
    return {
      ok: false,
      cancelled: false,
      errorCode: DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED,
      errorMessage: 'DAG plan digest mismatch against frozen task_spec',
      details: { expectedDagSpecDigest, actualDagSpecDigest: validated.dagSpecDigest },
      dagSummary: null,
    };
  }

  const inputCheck = validateDataAgainstRestrictedSchema(task?.input ?? {}, validated.normalizedPlan.inputSchema, 'input');
  if (!inputCheck.ok) {
    return {
      ok: false,
      cancelled: false,
      errorCode: DAG_ERROR_CODES.DAG_INPUT_SCHEMA_INVALID,
      errorMessage: inputCheck.message,
      details: inputCheck.details,
      dagSummary: null,
    };
  }

  const frozenPlan = deepFreeze(structuredClone(validated.normalizedPlan));
  const frozenInput = deepFreeze(structuredClone(task?.input ?? {}));
  const inputDigest = digestOf(frozenInput);
  const executionSnapshotDigest = digestOf({
    taskRunId: task?.id ?? null,
    taskDefinitionVersionId: task?.task_definition_version_id ?? task?.taskDefinitionVersionId ?? null,
    assemblyDigest: task?.assembly_digest ?? task?.assemblyDigest ?? null,
    dagSpecDigest: validated.dagSpecDigest,
    inputDigest,
    sessionId: sessionContext?.sessionId ?? null,
    leaseId: sessionContext?.leaseId ?? null,
    leaseGeneration: sessionContext?.leaseGeneration ?? null,
  });

  const dagAbort = new AbortController();
  controller.abort = (reason) => {
    if (!dagAbort.signal.aborted) dagAbort.abort(reason ?? DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED);
  };
  const deadlineTimer = setTimeout(() => {
    if (!dagAbort.signal.aborted) dagAbort.abort(DAG_ERROR_CODES.DAG_TIMEOUT);
  }, frozenPlan.budgets.timeoutMs);

  const stepOutputs = new Map();
  const stepSummaries = [];
  let totalOutputBytes = 0;
  let remoteCallCount = 0;
  let localTransformSteps = 0;
  let abortError = null;
  let cancelledBySafepoint = false;

  const stopFlagExists = typeof deps.stopFlagExists === 'function'
    ? deps.stopFlagExists
    : (typeof deps.stopFlagPath === 'function' ? (id) => existsSync(deps.stopFlagPath(id)) : () => false);
  const isLeaseStopped = typeof deps.isLeaseStopped === 'function' ? deps.isLeaseStopped : () => false;
  let lastKillSwitchState = 'INACTIVE';

  // Obs 1：Kill-Switch 即时检查封装——任何检查异常一律确定性 fail-closed（绝不 fail-open）。
  const evaluateKillSwitchSafe = () => {
    try {
      if (typeof deps.evaluateKillSwitch === 'function') {
        const res = deps.evaluateKillSwitch();
        if (res && typeof res === 'object') {
          lastKillSwitchState = typeof res.state === 'string' ? res.state : (res.active ? 'LATCHED' : 'INACTIVE');
          return { active: Boolean(res.active), state: lastKillSwitchState, errorCode: res.errorCode ?? null };
        }
      }
      if (typeof deps.isKillSwitchActive === 'function') {
        const active = Boolean(deps.isKillSwitchActive());
        lastKillSwitchState = active ? 'LATCHED' : 'INACTIVE';
        return { active, state: lastKillSwitchState, errorCode: null };
      }
      return { active: false, state: 'INACTIVE', errorCode: null };
    } catch (err) {
      lastKillSwitchState = 'FS_ERROR_FAIL_CLOSED';
      const errorCode = typeof err?.code === 'string' && err.code ? err.code : 'KILL_SWITCH_CHECK_ERROR';
      console.warn(`[dag-runner] kill-switch check threw (${errorCode}); enforcing deterministic FAIL_CLOSED`);
      if (typeof deps.onAudit === 'function') {
        try {
          deps.onAudit({
            eventType: 'dag.kill_switch.fs_error_fail_closed',
            task_run_id: task?.id ?? null,
            kill_switch_state: lastKillSwitchState,
            reason_code: DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE,
            error_code: errorCode,
            occurred_at: new Date().toISOString(),
          });
        } catch {}
      }
      return { active: true, state: lastKillSwitchState, errorCode };
    }
  };

  const observabilityContext = {
    trigger_source: typeof deps.observability?.trigger_source === 'string'
      ? deps.observability.trigger_source
      : (typeof task?.dag_trigger_meta?.trigger_source === 'string' ? task.dag_trigger_meta.trigger_source : 'fleet_dispatch'),
    // Obs 3：仅在已验签同租户投影时才透传 task_definition_id
    task_definition_id: task?.frozen_task_spec_verified === true && typeof task?.task_definition_id === 'string'
      ? task.task_definition_id
      : (typeof deps.observability?.task_definition_id === 'string' ? deps.observability.task_definition_id : null),
    frozen_spec_digest: validated.dagSpecDigest,
    execution_mode: 'DAG_DETERMINISTIC',
    lease_id: sessionContext?.leaseId ?? null,
    correlation_id: typeof deps.observability?.correlation_id === 'string'
      ? deps.observability.correlation_id
      : (typeof task?.dag_trigger_meta?.correlation_id === 'string' ? task.dag_trigger_meta.correlation_id : null),
  };

  const currentPoolSnapshot = () => (
    typeof deps.getPoolSnapshot === 'function' ? deps.getPoolSnapshot() : null
  );

  const gatewayBaseUrl = deps.gatewayBaseUrl ?? deps.controlPlane ?? process.env.CONTROL_PLANE ?? 'http://localhost:3000';
  const erpEndpoint = deps.erpEndpoint ?? `${String(gatewayBaseUrl).replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '')}${ERP_MCP_PATH}`;
  const qmsEndpoint = deps.qmsEndpoint ?? `${String(gatewayBaseUrl).replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '')}${QMS_MCP_PATH}`;
  const endpointOf = (server) => (server === 'erp' ? erpEndpoint : qmsEndpoint);

  const gatewayCheckFn = deps.postGatewayMcpCheck
    ?? ((opts) => postGatewayMcpCheck({ ...opts, gatewayBaseUrl, request: deps.request ?? transportRequest }));
  const mcpCallFn = deps.postMcpToolCall
    ?? ((opts) => postMcpToolCall({ ...opts, request: deps.request ?? transportRequest }));
  const recordDirectEvent = (payload) => {
    if (typeof deps.toolEvents?.recordDirectToolEvent === 'function') {
      const poolSnap = currentPoolSnapshot();
      return deps.toolEvents.recordDirectToolEvent({
        triggerSource: observabilityContext.trigger_source,
        taskDefinitionId: observabilityContext.task_definition_id,
        frozenSpecDigest: observabilityContext.frozen_spec_digest,
        leaseId: observabilityContext.lease_id,
        correlationId: observabilityContext.correlation_id,
        killSwitchState: lastKillSwitchState,
        ...(poolSnap ? { poolSlotsActive: poolSnap.pool_slots_active, poolSlotsMax: poolSnap.pool_slots_max } : {}),
        ...payload,
      });
    }
    return null;
  };

  const recordStepSummary = (step, status, errorCode = null, extra = {}) => {
    stepSummaries.push({
      stepId: step.stepId,
      nodeType: step.nodeType,
      status,
      attempt: extra.attempt ?? 0,
      toolCallId: extra.toolCallId ?? null,
      argsHash: extra.argsHash ?? null,
      resultHash: extra.resultHash ?? null,
      gatewayRequestId: extra.gatewayRequestId ?? null,
      decisionId: extra.decisionId ?? null,
      durationMs: extra.durationMs ?? 0,
      errorCode: errorCode ?? null,
    });
  };

  const triggerFailFast = (err, { safepoint = false } = {}) => {
    if (safepoint) cancelledBySafepoint = true;
    if (!abortError) abortError = err;
    if (!dagAbort.signal.aborted) {
      dagAbort.abort(err?.code ?? DAG_ERROR_CODES.DAG_STEP_FAILED);
    }
  };

  const buildDagSummary = (outcome = 'SUCCEEDED', reasonCode = null) => {
    const elapsedMs = Date.now() - startedWallMs;
    const poolSnap = currentPoolSnapshot();
    return {
      dagId: frozenPlan.dagId,
      dagVersion: frozenPlan.dagVersion,
      dagSpecDigest: validated.dagSpecDigest,
      executionSnapshotDigest,
      dshSpawned: false,
      observability: {
        trigger_source: observabilityContext.trigger_source,
        task_definition_id: observabilityContext.task_definition_id,
        frozen_spec_digest: observabilityContext.frozen_spec_digest,
        execution_mode: 'DAG_DETERMINISTIC',
        pool_slots_active: poolSnap?.pool_slots_active ?? null,
        pool_slots_max: poolSnap?.pool_slots_max ?? null,
        kill_switch_state: lastKillSwitchState,
        duration_ms: elapsedMs,
        outcome,
        reason_code: reasonCode,
        lease_id: observabilityContext.lease_id,
        correlation_id: observabilityContext.correlation_id,
      },
      usage: {
        llmCalls: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        remoteToolCalls: remoteCallCount,
        localTransformSteps,
        elapsedMs,
      },
      steps: stepSummaries,
    };
  };

  function createStepSignal(timeoutMs) {
    const stepAbort = new AbortController();
    const onParentAbort = () => {
      if (!stepAbort.signal.aborted) {
        stepAbort.abort(dagAbort.signal.reason ?? DAG_ERROR_CODES.DAG_UPSTREAM_ABORTED);
      }
    };
    if (dagAbort.signal.aborted) {
      onParentAbort();
    } else {
      dagAbort.signal.addEventListener('abort', onParentAbort, { once: true });
    }
    const stepTimer = setTimeout(() => {
      if (!stepAbort.signal.aborted) stepAbort.abort(DAG_ERROR_CODES.DAG_TIMEOUT);
    }, timeoutMs);
    return {
      signal: stepAbort.signal,
      cleanup: () => {
        clearTimeout(stepTimer);
        dagAbort.signal.removeEventListener('abort', onParentAbort);
      },
    };
  }

  function checkSafepoint() {
    const ks = evaluateKillSwitchSafe();
    if (ks.active) {
      return { hit: true, code: DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE, safepoint: false, killSwitchState: ks.state };
    }
    if (controller.cancelRequested || stopFlagExists(task?.id)) {
      return { hit: true, code: DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED, safepoint: true };
    }
    if (sessionContext?.leaseId && isLeaseStopped(sessionContext.leaseId)) {
      return { hit: true, code: DAG_ERROR_CODES.DAG_REVOCATION_ABORTED, safepoint: false };
    }
    if (dagAbort.signal.aborted) {
      const reason = String(dagAbort.signal.reason ?? DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED);
      if (reason === DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE) {
        return { hit: true, code: DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE, safepoint: false };
      }
      if (reason === DAG_ERROR_CODES.DAG_TIMEOUT) {
        return { hit: true, code: DAG_ERROR_CODES.DAG_TIMEOUT, safepoint: false };
      }
      if (reason === DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED) {
        return { hit: true, code: DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED, safepoint: true };
      }
      return { hit: true, code: abortError?.code ?? reason, safepoint: false };
    }
    return { hit: false };
  }

  try {
    // Obs 1：执行入口即时 Kill-Switch 检查（避免仅依赖陈旧轮询缓存）
    const entrySp = checkSafepoint();
    if (entrySp.hit) {
      triggerFailFast(dagError(entrySp.code, entrySp.code, { killSwitchState: lastKillSwitchState }), { safepoint: entrySp.safepoint });
    }
    for (const layer of validated.topologicalLayers) {
      if (abortError || dagAbort.signal.aborted) {
        if (!abortError) {
          const sp = checkSafepoint();
          if (sp.hit) {
            triggerFailFast(dagError(sp.code, sp.code), { safepoint: sp.safepoint });
          }
        }
        for (const step of layer) {
          recordStepSummary(step, 'SKIPPED', DAG_ERROR_CODES.DAG_UPSTREAM_ABORTED);
        }
        continue;
      }

      const layerQueue = [...layer];
      const workerCount = Math.min(frozenPlan.budgets.maxStepConcurrency, layerQueue.length);

      const workers = Array.from({ length: workerCount }, async () => {
        while (layerQueue.length > 0) {
          const step = layerQueue.shift();
          if (!step) break;

          // 3.1 安全点检查
          const preSp = checkSafepoint();
          if (abortError || preSp.hit) {
            const code = preSp.hit ? preSp.code : (abortError?.code ?? DAG_ERROR_CODES.DAG_UPSTREAM_ABORTED);
            if (!abortError && preSp.hit) {
              triggerFailFast(dagError(code, code), { safepoint: preSp.safepoint });
            }
            recordStepSummary(step, preSp.safepoint ? 'CANCELLED' : 'SKIPPED', preSp.hit ? code : DAG_ERROR_CODES.DAG_UPSTREAM_ABORTED);
            continue;
          }

          // 3.2 when 条件分支短路
          if (step.when) {
            const branchOut = stepOutputs.get(step.when.branchStepId);
            if (!branchOut || branchOut.matched !== step.when.expected) {
              stepOutputs.set(step.stepId, null);
              recordStepSummary(step, 'SKIPPED', DAG_ERROR_CODES.DAG_CONDITION_NOT_MET);
              continue;
            }
          }

          // 3.3 纯内存节点（CONDITION_BRANCH / BUILTIN_TRANSFORM）
          if (step.nodeType === 'CONDITION_BRANCH' || step.nodeType === 'BUILTIN_TRANSFORM') {
            const stepStarted = Date.now();
            try {
              let out;
              let resolvedForHash;
              if (step.nodeType === 'CONDITION_BRANCH') {
                const leftVal = resolveSafeRefs(step.condition.left, frozenInput, stepOutputs);
                resolvedForHash = { left: leftVal, op: step.condition.op };
                out = evaluateCondition(step.condition, leftVal);
              } else {
                const resolvedInputs = resolveSafeRefs(step.transform.inputs, frozenInput, stepOutputs);
                resolvedForHash = resolvedInputs;
                out = runBuiltinTransform(step.transform.operator, resolvedInputs, step.transform.params);
                localTransformSteps += 1;
              }
              const bytes = assertBoundedStepOutput(out, frozenPlan.budgets, totalOutputBytes);
              totalOutputBytes += bytes;
              stepOutputs.set(step.stepId, out);
              recordStepSummary(step, 'SUCCEEDED', null, {
                attempt: 1,
                argsHash: digestOf(resolvedForHash),
                resultHash: digestOf(out),
                durationMs: Date.now() - stepStarted,
              });
            } catch (err) {
              const code = err?.code ?? DAG_ERROR_CODES.DAG_ENGINE_INTERNAL_ERROR;
              recordStepSummary(step, 'FAILED', code, {
                attempt: 1,
                durationMs: Date.now() - stepStarted,
              });
              triggerFailFast(dagError(code, err?.message ?? code, err?.details));
            }
            continue;
          }

          // 3.4 受保护只读 MCP 工具节点（Phase 1 单受众 eaagp-gateway）
          const maxAttempts = 1 + (step.retry?.maxRetries ?? 0);
          for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const sp = checkSafepoint();
            if (abortError || sp.hit) {
              const code = sp.hit ? sp.code : (abortError?.code ?? DAG_ERROR_CODES.DAG_UPSTREAM_ABORTED);
              if (!abortError && sp.hit) {
                triggerFailFast(dagError(code, code), { safepoint: sp.safepoint });
              }
              recordStepSummary(step, 'CANCELLED', code, { attempt });
              break;
            }

            // 精确计量受保护工具调用总尝试次数（MAX_TOTAL_REMOTE_CALLS=20）
            remoteCallCount += 1;
            if (remoteCallCount > frozenPlan.budgets.maxRemoteCalls) {
              remoteCallCount -= 1;
              const err = dagError(
                DAG_ERROR_CODES.DAG_BUDGET_REMOTE_CALLS_EXCEEDED,
                `Remote tool call count exceeded budget ${frozenPlan.budgets.maxRemoteCalls}`,
              );
              recordStepSummary(step, 'FAILED', err.code, { attempt });
              triggerFailFast(err);
              break;
            }

            // 本地纵深检查（无条件拒绝写工具/触发器/被拒工具）
            try {
              assertLocalPolicyAllowsReadOnlyMcp(step.mcpTool, runtimePolicy);
            } catch (policyErr) {
              recordStepSummary(step, 'DENIED', policyErr.code, { attempt });
              triggerFailFast(policyErr);
              break;
            }

            // 取内存短期 RIT（单受众 eaagp-gateway；绝不回退 legacy JWT）
            const minRemainingSeconds = Math.ceil(step.timeoutMs / 1000) + 10;
            const ritState = typeof deps.getGatewayRit === 'function'
              ? await deps.getGatewayRit({ minRemainingSeconds })
              : { ok: false, reason: 'RIT provider unavailable' };
            if (!ritState?.ok || typeof ritState.token !== 'string' || !ritState.token.trim()) {
              const err = dagError(DAG_ERROR_CODES.DAG_RIT_UNAVAILABLE, ritState?.reason ?? 'Gateway RIT unavailable');
              recordStepSummary(step, 'DENIED', err.code, { attempt });
              triggerFailFast(err);
              break;
            }

            // 强制绑定 sessionId + taskId（缺一即 fail-closed）
            if (!sessionContext?.sessionId || !task?.id) {
              const err = dagError(DAG_ERROR_CODES.DAG_SESSION_CONTEXT_REQUIRED, 'Bound sessionId and taskId are required for protected MCP calls');
              recordStepSummary(step, 'DENIED', err.code, { attempt });
              triggerFailFast(err);
              break;
            }

            let resolvedArgs;
            try {
              resolvedArgs = resolveSafeRefs(step.mcpTool.arguments, frozenInput, stepOutputs);
            } catch (refErr) {
              const code = refErr?.code ?? DAG_ERROR_CODES.DAG_REF_PATH_INVALID;
              recordStepSummary(step, 'FAILED', code, { attempt });
              triggerFailFast(dagError(code, refErr?.message ?? code));
              break;
            }

            const argsHash = digestOf(resolvedArgs);
            const toolCallId = `${step.stepId}.a${attempt}`;
            const runtimeToolName = mcpPublicToolName(step.mcpTool.server, step.mcpTool.tool);
            const stepStarted = Date.now();

            // R-01：WAL 仅写 argsHash（零业务正文/零秘密）
            recordDirectEvent({
              taskRunId: task.id,
              sessionId: sessionContext.sessionId,
              toolCallId,
              toolId: step.mcpTool.tool,
              runtimeToolName,
              executionMode: 'DAG_DETERMINISTIC',
              phase: 'STARTED',
              argsHash,
            });

            const stepCtl = createStepSignal(step.timeoutMs);
            try {
              // 步骤 A：强制实时 /gateway/mcp/check（零缓存）
              const gwRes = await gatewayCheckFn({
                ritToken: ritState.token,
                server: step.mcpTool.server,
                tool: step.mcpTool.tool,
                runtimeToolName,
                sessionId: sessionContext.sessionId,
                signal: stepCtl.signal,
                timeoutMs: step.timeoutMs,
              });

              if (!gwRes?.allowed) {
                const isRevoke = isRevocationOrLeaseTerminalCode(gwRes?.code, { reasonCode: gwRes?.reasonCode });
                const isTimedOut = gwRes?.timedOut === true || stepCtl.signal.reason === DAG_ERROR_CODES.DAG_TIMEOUT;
                const isAbortedBySibling = gwRes?.aborted === true && dagAbort.signal.aborted;
                const walResultCode = isRevoke || isAbortedBySibling
                  ? 'TERMINATED'
                  : (isTimedOut ? 'TIMEOUT' : 'DENIED');
                recordDirectEvent({
                  taskRunId: task.id,
                  sessionId: sessionContext.sessionId,
                  toolCallId,
                  toolId: step.mcpTool.tool,
                  runtimeToolName,
                  executionMode: 'DAG_DETERMINISTIC',
                  phase: 'FINISHED',
                  resultCode: walResultCode,
                  resultHash: digestOf({ code: gwRes?.code ?? 'GATEWAY_DENIED' }),
                });
                const errCode = isRevoke
                  ? DAG_ERROR_CODES.DAG_REVOCATION_ABORTED
                  : (isAbortedBySibling
                    ? (abortError?.code ?? DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED)
                    : (isTimedOut ? DAG_ERROR_CODES.DAG_TIMEOUT : DAG_ERROR_CODES.DAG_GATEWAY_DENIED));
                const err = dagError(errCode, `Gateway check rejected step "${step.stepId}": ${gwRes?.code ?? errCode}`, {
                  gatewayCode: gwRes?.code ?? null,
                  gatewayRequestId: gwRes?.requestId ?? null,
                });
                recordStepSummary(step, isAbortedBySibling ? 'CANCELLED' : (isTimedOut ? 'TIMED_OUT' : 'DENIED'), errCode, {
                  attempt,
                  toolCallId,
                  argsHash,
                  gatewayRequestId: gwRes?.requestId ?? null,
                  durationMs: Date.now() - stepStarted,
                });
                triggerFailFast(err, { safepoint: errCode === DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED });
                break;
              }

              // 步骤 B：强制实时 ERP/QMS MCP HTTP 工具门（权威非空六字段 RuntimeActor + 全新 Decision）
              const mcpRes = await mcpCallFn({
                endpoint: endpointOf(step.mcpTool.server),
                server: step.mcpTool.server,
                ritToken: ritState.token,
                headers: {
                  [ERP_SESSION_ID_HEADER]: sessionContext.sessionId,
                  [ERP_TASK_ID_HEADER]: task.id,
                },
                tool: step.mcpTool.tool,
                toolCallId,
                arguments: resolvedArgs,
                signal: stepCtl.signal,
                timeoutMs: step.timeoutMs,
              });

              if (!mcpRes?.ok) {
                const isRevoke = isRevocationOrLeaseTerminalCode(mcpRes?.code, {
                  reasonCode: mcpRes?.reasonCode,
                  policyId: mcpRes?.policyId,
                  sessionDecision: mcpRes?.sessionDecision,
                });
                const isTimedOut = mcpRes?.timedOut === true || stepCtl.signal.reason === DAG_ERROR_CODES.DAG_TIMEOUT;
                const isAbortedByParent = mcpRes?.aborted === true && dagAbort.signal.aborted && !isTimedOut;
                const walResultCode = (isRevoke || isAbortedByParent)
                  ? 'TERMINATED'
                  : (mcpRes?.denied ? 'DENIED' : (isTimedOut ? 'TIMEOUT' : 'FAILED'));

                recordDirectEvent({
                  taskRunId: task.id,
                  sessionId: sessionContext.sessionId,
                  toolCallId,
                  toolId: step.mcpTool.tool,
                  runtimeToolName,
                  executionMode: 'DAG_DETERMINISTIC',
                  phase: 'FINISHED',
                  resultCode: walResultCode,
                  resultHash: digestOf({ code: mcpRes?.code ?? 'MCP_ERROR' }),
                });

                if (isRevoke) {
                  const err = dagError(DAG_ERROR_CODES.DAG_REVOCATION_ABORTED, `Revocation/STOP triggered on "${step.stepId}": ${mcpRes?.code}`, {
                    upstreamCode: mcpRes?.code ?? null,
                    reasonCode: mcpRes?.reasonCode ?? null,
                    decisionId: mcpRes?.decisionId ?? null,
                  });
                  recordStepSummary(step, 'DENIED', err.code, {
                    attempt,
                    toolCallId,
                    argsHash,
                    gatewayRequestId: gwRes?.requestId ?? null,
                    decisionId: mcpRes?.decisionId ?? null,
                    durationMs: Date.now() - stepStarted,
                  });
                  triggerFailFast(err);
                  break;
                }

                if (isAbortedByParent) {
                  const code = abortError?.code ?? String(dagAbort.signal.reason ?? DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED);
                  recordStepSummary(step, 'CANCELLED', code, {
                    attempt,
                    toolCallId,
                    argsHash,
                    gatewayRequestId: gwRes?.requestId ?? null,
                    decisionId: mcpRes?.decisionId ?? null,
                    durationMs: Date.now() - stepStarted,
                  });
                  if (!abortError) triggerFailFast(dagError(code, code), { safepoint: code === DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED });
                  break;
                }

                // 仅只读步的可重试瞬时错误/超时，在未耗尽重试且未触发全局中止时退避重试
                if (!mcpRes?.denied && (mcpRes?.retryable === true || isTimedOut) && attempt < maxAttempts && !dagAbort.signal.aborted && !checkSafepoint().hit) {
                  await sleepAbortable(backoffMs(step.retry?.initialBackoffMs, attempt), dagAbort.signal);
                  continue;
                }

                const errCode = mcpRes?.denied
                  ? DAG_ERROR_CODES.DAG_PDP_DENIED
                  : (isTimedOut ? DAG_ERROR_CODES.DAG_TIMEOUT : DAG_ERROR_CODES.DAG_STEP_FAILED);
                const err = dagError(errCode, `Step "${step.stepId}" failed: ${mcpRes?.code ?? errCode}`, {
                  upstreamCode: mcpRes?.code ?? null,
                  reasonCode: mcpRes?.reasonCode ?? null,
                  decisionId: mcpRes?.decisionId ?? null,
                });
                recordStepSummary(step, mcpRes?.denied ? 'DENIED' : (isTimedOut ? 'TIMED_OUT' : 'FAILED'), errCode, {
                  attempt,
                  toolCallId,
                  argsHash,
                  gatewayRequestId: gwRes?.requestId ?? null,
                  decisionId: mcpRes?.decisionId ?? null,
                  durationMs: Date.now() - stepStarted,
                });
                triggerFailFast(err);
                break;
              }

              // 成功：输出预算校验 + hash-only WAL + 写入 stepOutputs
              let bytes;
              try {
                bytes = assertBoundedStepOutput(mcpRes.data, frozenPlan.budgets, totalOutputBytes);
              } catch (budgetErr) {
                recordDirectEvent({
                  taskRunId: task.id,
                  sessionId: sessionContext.sessionId,
                  toolCallId,
                  toolId: step.mcpTool.tool,
                  runtimeToolName,
                  executionMode: 'DAG_DETERMINISTIC',
                  phase: 'FINISHED',
                  resultCode: 'FAILED',
                  resultHash: digestOf({ code: budgetErr.code }),
                });
                recordStepSummary(step, 'FAILED', budgetErr.code, {
                  attempt,
                  toolCallId,
                  argsHash,
                  gatewayRequestId: gwRes?.requestId ?? null,
                  decisionId: mcpRes.decisionId ?? null,
                  durationMs: Date.now() - stepStarted,
                });
                triggerFailFast(budgetErr);
                break;
              }

              totalOutputBytes += bytes;
              const resultHash = digestOf(mcpRes.data);
              recordDirectEvent({
                taskRunId: task.id,
                sessionId: sessionContext.sessionId,
                toolCallId,
                toolId: step.mcpTool.tool,
                runtimeToolName,
                executionMode: 'DAG_DETERMINISTIC',
                phase: 'FINISHED',
                resultCode: 'SUCCESS',
                resultHash,
              });
              stepOutputs.set(step.stepId, mcpRes.data);
              recordStepSummary(step, 'SUCCEEDED', null, {
                attempt,
                toolCallId,
                argsHash,
                resultHash,
                gatewayRequestId: gwRes?.requestId ?? null,
                decisionId: mcpRes.decisionId ?? null,
                durationMs: Date.now() - stepStarted,
              });
              break;
            } finally {
              // R-07：强制清理 stepTimer 并移除 dagAbort.signal 监听器（零泄漏）
              stepCtl.cleanup();
            }
          }
        }
      });

      // R-07：强制 await Promise.allSettled 确保所有同层兄弟步完全收尾后再推进/退出；
      // 任何 worker 未预期异常均转为 DAG_ENGINE_INTERNAL_ERROR 并触发 fail-fast（绝不静默吞错）。
      const settledWorkers = await Promise.allSettled(workers);
      for (const item of settledWorkers) {
        if (item.status === 'rejected') {
          const reason = item.reason;
          const code = reason?.code ?? DAG_ERROR_CODES.DAG_ENGINE_INTERNAL_ERROR;
          triggerFailFast(dagError(code, reason?.message ?? String(reason), reason?.details));
        }
      }
    }

    if (abortError) {
      const isCancelled = cancelledBySafepoint || abortError.code === DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED;
      const errCode = abortError.code ?? DAG_ERROR_CODES.DAG_STEP_FAILED;
      return {
        ok: false,
        cancelled: isCancelled,
        errorCode: errCode,
        errorMessage: abortError.message,
        details: abortError.details ?? null,
        dagSummary: buildDagSummary(isCancelled ? 'CANCELLED' : 'FAILED', errCode),
      };
    }

    const finalOutput = extractOutputBinding(frozenPlan.outputBinding, stepOutputs);
    if (frozenPlan.outputSchema) {
      const outCheck = validateDataAgainstRestrictedSchema(finalOutput, frozenPlan.outputSchema, 'output');
      if (!outCheck.ok) {
        return {
          ok: false,
          cancelled: false,
          errorCode: DAG_ERROR_CODES.DAG_OUTPUT_SCHEMA_INVALID,
          errorMessage: outCheck.message,
          details: outCheck.details,
          dagSummary: buildDagSummary('FAILED', DAG_ERROR_CODES.DAG_OUTPUT_SCHEMA_INVALID),
        };
      }
    }

    const redactedOutput = redactContextSecrets(finalOutput, sessionContext?.secrets ?? []);
    return {
      ok: true,
      cancelled: false,
      output: redactedOutput,
      dagSummary: buildDagSummary('SUCCEEDED', null),
    };
  } catch (unexpected) {
    const code = unexpected?.code ?? DAG_ERROR_CODES.DAG_ENGINE_INTERNAL_ERROR;
    return {
      ok: false,
      cancelled: false,
      errorCode: code,
      errorMessage: unexpected?.message ?? String(unexpected),
      details: unexpected?.details ?? null,
      dagSummary: buildDagSummary('FAILED', code),
    };
  } finally {
    // R-07 & A/C Obs：外层 finally 完整资源清理清单（绝不停止共享 leaseRenewal！）
    clearTimeout(deadlineTimer);
    stepOutputs.clear();
    if (Array.isArray(sessionContext?.secrets)) {
      sessionContext.secrets.length = 0;
    }
  }
}

/** 带熔断降级状态的 DAG Runner 封装（连续 5 次 DAG_ENGINE_INTERNAL_ERROR 触发 degraded）。 */
export function createDagRunner(defaultDeps = {}) {
  let consecutiveInternalErrors = 0;
  let degraded = false;

  return {
    isDegraded: () => degraded,
    consecutiveInternalErrors: () => consecutiveInternalErrors,
    resetDegraded: () => {
      consecutiveInternalErrors = 0;
      degraded = false;
    },
    async execute(params) {
      if (degraded) {
        return {
          ok: false,
          cancelled: false,
          errorCode: DAG_ERROR_CODES.DAG_ENGINE_INTERNAL_ERROR,
          errorMessage: 'DAG runner is degraded (fail-closed; circuit breaker open)',
          details: { degraded: true, consecutiveInternalErrors },
          dagSummary: null,
        };
      }
      const res = await executeDagTask({
        ...params,
        deps: { ...defaultDeps, ...(params.deps ?? {}) },
      });
      if (res.errorCode === DAG_ERROR_CODES.DAG_ENGINE_INTERNAL_ERROR) {
        consecutiveInternalErrors += 1;
        if (consecutiveInternalErrors >= DAG_CIRCUIT_BREAKER_THRESHOLD) {
          degraded = true;
        }
      } else {
        consecutiveInternalErrors = 0;
      }
      return res;
    },
  };
}

/** 离线 Dry-Run（零网络、零 DSH、纯静态校验与拓扑分层）。 */
export function runDryRun(plan, input = undefined) {
  const validated = validateDagPlan(plan);
  if (!validated.ok) {
    return {
      ok: false,
      code: validated.code,
      message: validated.message,
      details: validated.details,
      dshSpawned: false,
    };
  }
  let inputValidation = { ok: true };
  if (input !== undefined && validated.normalizedPlan.inputSchema) {
    inputValidation = validateDataAgainstRestrictedSchema(input, validated.normalizedPlan.inputSchema, 'input');
  }
  return {
    ok: inputValidation.ok,
    code: inputValidation.ok ? null : DAG_ERROR_CODES.DAG_INPUT_SCHEMA_INVALID,
    message: inputValidation.ok ? null : inputValidation.message,
    dagId: validated.normalizedPlan.dagId,
    dagVersion: validated.normalizedPlan.dagVersion,
    dagSpecDigest: validated.dagSpecDigest,
    budgets: validated.normalizedPlan.budgets,
    topologicalLayers: validated.topologicalLayers.map((layer) => layer.map((s) => s.stepId)),
    stepCount: validated.normalizedPlan.steps.length,
    dshSpawned: false,
  };
}

function runCli(argv = process.argv.slice(2)) {
  if (!argv.includes('--dry-run')) {
    console.error('Usage: node node-agent/dag-runner.mjs --dry-run --plan <plan.json> [--input <input.json>]');
    process.exitCode = 2;
    return;
  }
  const planIdx = argv.indexOf('--plan');
  const inputIdx = argv.indexOf('--input');
  if (planIdx === -1 || !argv[planIdx + 1]) {
    console.error('Missing required --plan <plan.json>');
    process.exitCode = 2;
    return;
  }
  const plan = JSON.parse(readFileSync(argv[planIdx + 1], 'utf8'));
  const input = inputIdx !== -1 && argv[inputIdx + 1]
    ? JSON.parse(readFileSync(argv[inputIdx + 1], 'utf8'))
    : undefined;
  const result = runDryRun(plan, input);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) runCli();
