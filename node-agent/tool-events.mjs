// TC-FLT-01：节点侧工具事件采集 + 本地 WAL + 实时上报。
// 采集 DSH 原生 session.event（tool/call、tool/result），先把事件原子落盘到 event-outbox，
// 再尝试上报；断线/强杀后由 outbox 按 eventId 幂等 replay。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEventOutbox } from './event-outbox.mjs';

export const TOOL_EVENT_SCHEMA = 'eaagp.resource-tool-event/v1';

const SHA256_HASH_RE = /^sha256:[0-9a-f]{64}$/;
const DIRECT_PHASES = new Set(['STARTED', 'FINISHED']);
const DIRECT_RESULT_CODES = new Set(['SUCCESS', 'FAILED', 'TIMEOUT', 'TERMINATED', 'DENIED']);
const FORBIDDEN_PLAINTEXT_KEYS = Object.freeze(['arguments', 'args', 'result', 'payload', 'body', 'output', 'prompt', 'raw']);

const sha256 = (value) => 'sha256:' + createHash('sha256').update(value).digest('hex');

export function resultCodeOf(data = {}) {
  const status = String(data.status ?? data.result?.status ?? data.resultCode ?? '').toUpperCase();
  if (status === 'TIMEOUT') return 'TIMEOUT';
  if (status === 'TERMINATED' || status === 'CANCELLED' || status === 'ABORTED') return 'TERMINATED';
  if (status === 'DENIED' || status === 'BLOCKED') return 'DENIED';
  if (data.isError || data.error || data.message?.isError || data.result?.isError) return 'FAILED';
  if (status === 'FAILED' || status === 'ERROR') return 'FAILED';
  return 'SUCCESS';
}

// 解析单个 DSH session.event；返回 null 表示不是工具事件。
// tool/result 可能不带 callId，此时由 reporter 用同任务最近一次 STARTED 关联。
export function parseToolEvent(params, taskRunId, sequence, prevEventHash, lastCall = null, occurredAt = new Date().toISOString()) {
  const event = params?.event;
  if (!event || !taskRunId) return null;
  if (event.type === 'tool/call') {
    const callId = event.data?.callId ?? event.data?.id;
    if (!callId) return null;
    const tool = event.data?.name ?? event.data?.toolName ?? 'unknown';
    const eventId = `tev.${taskRunId}.${callId}.started`;
    return {
      schemaVersion: TOOL_EVENT_SCHEMA, eventId, eventType: 'tool.call.started', taskRunId, toolCallId: callId,
      toolId: tool, runtimeToolName: tool, phase: 'STARTED', resultCode: null,
      sequence, prevEventHash, argsHash: sha256(JSON.stringify(event.data?.arguments ?? null)),
      occurredAt, reportedVia: 'REALTIME',
    };
  }
  if (event.type === 'tool/result') {
    const data = event.data ?? {};
    const callId = data.callId ?? data.toolCallId ?? lastCall?.toolCallId ?? `call.${sequence}`;
    const tool = data.name ?? data.toolName ?? lastCall?.toolId ?? 'unknown';
    const eventId = `tev.${taskRunId}.${callId}.finished`;
    return {
      schemaVersion: TOOL_EVENT_SCHEMA, eventId, eventType: 'tool.call.finished', taskRunId, toolCallId: callId,
      toolId: tool, runtimeToolName: tool, phase: 'FINISHED', resultCode: resultCodeOf(data),
      sequence, prevEventHash, resultHash: sha256(JSON.stringify(data.message ?? data.result ?? null)),
      occurredAt, reportedVia: 'REALTIME',
    };
  }
  return null;
}

export function createToolEventReporter({ directory, send, instanceId, nodeId, now = () => Date.now() }) {
  mkdirSync(directory, { recursive: true });
  const stateFile = join(directory, 'reporter-state');
  const readState = () => {
    try { return JSON.parse(readFileSync(stateFile, 'utf8')); } catch { return { sequence: 0, prevEventHash: null }; }
  };
  const writeState = (state) => {
    const temp = `${stateFile}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(state));
    renameSync(temp, stateFile);
  };
  let state = readState();
  let outbox = null;
  const getOutbox = () => outbox ??= createEventOutbox({ directory, send, now, orderBy: (a, b) => (a.sequence ?? 0) - (b.sequence ?? 0) });
  const lastCallByTask = new Map();
  let flushing = Promise.resolve();

  const runFlush = () => {
    const next = flushing.then(() => getOutbox().flush());
    flushing = next.then(() => undefined, () => undefined);
    return next;
  };

  const report = (event) => {
    getOutbox().enqueue(event);
    return runFlush().then((result) => {
      if (result.pending) console.warn(`[node-agent] 工具事件待补传 ${result.pending} 条（已落盘）`);
      return result;
    }).catch((error) => {
      // 上报失败不阻塞业务；事件已在 WAL，后续 flush/replay。
      console.warn(`[node-agent] 工具事件上报失败（已落盘，待补传）: ${String(error?.message ?? error).slice(0, 300)}`);
      return { sent: 0, pending: getOutbox().size() };
    });
  };

  const capture = (params, taskRunId, options = {}) => {
    try {
      const lastCall = lastCallByTask.get(taskRunId) ?? null;
      const nextSequence = Number(state.sequence ?? 0) + 1;
      const event = parseToolEvent(params, taskRunId, nextSequence, state.prevEventHash, lastCall, new Date(now()).toISOString());
      if (!event) return null;
      event.runtimeInstanceId = instanceId;
      event.nodeId = nodeId;
      event.reportedVia = options.reportedVia ?? 'REALTIME';
      const prevEventHash = sha256(`${state.prevEventHash ?? ''}|${event.eventId}|${nextSequence}`);
      event.prevEventHash = state.prevEventHash;
      state = { sequence: nextSequence, prevEventHash };
      writeState(state);
      if (event.phase === 'STARTED') lastCallByTask.set(taskRunId, event);
      else lastCallByTask.set(taskRunId, null);
      const flushed = report(event);
      return { event, flushed };
    } catch (error) {
      console.warn(`[node-agent] 工具事件采集失败（不阻塞业务）: ${String(error?.message ?? error).slice(0, 300)}`);
      return null;
    }
  };

  /**
   * PR-A Phase 1（R-01）：DAG 确定性直跑使用的纯哈希工具事件写入 API。
   * - 严禁传入原始参数/响应正文（强制校验 argsHash/resultHash 为 sha256:<64hex>，拒绝明文字段）；
   * - 复用同一套 sequence/prevEventHash 链、本地原子 event-outbox WAL 与 /api/v1/market/dsh/tool-events；
   * - 既有 capture(params, taskRunId) 行为保持逐字节不变。
   */
  const recordDirectToolEvent = (input = {}) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error('recordDirectToolEvent requires a plain input object');
    }
    for (const forbiddenKey of FORBIDDEN_PLAINTEXT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(input, forbiddenKey) && input[forbiddenKey] !== undefined) {
        throw new Error(`recordDirectToolEvent rejects plaintext field "${forbiddenKey}" (hash-only WAL required)`);
      }
    }
    const taskRunId = typeof input.taskRunId === 'string' ? input.taskRunId.trim() : '';
    const toolCallId = typeof input.toolCallId === 'string' ? input.toolCallId.trim() : '';
    const toolId = typeof input.toolId === 'string' ? input.toolId.trim() : '';
    const runtimeToolName = typeof input.runtimeToolName === 'string' && input.runtimeToolName.trim()
      ? input.runtimeToolName.trim()
      : toolId;
    const phase = typeof input.phase === 'string' ? input.phase.trim().toUpperCase() : '';
    if (!taskRunId || !toolCallId || !toolId) {
      throw new Error('recordDirectToolEvent requires non-empty taskRunId, toolCallId, and toolId');
    }
    if (!DIRECT_PHASES.has(phase)) {
      throw new Error(`recordDirectToolEvent invalid phase: ${input.phase}`);
    }
    if (phase === 'STARTED') {
      if (typeof input.argsHash !== 'string' || !SHA256_HASH_RE.test(input.argsHash)) {
        throw new Error('recordDirectToolEvent STARTED requires argsHash matching ^sha256:[0-9a-f]{64}$');
      }
    } else {
      if (!DIRECT_RESULT_CODES.has(input.resultCode)) {
        throw new Error(`recordDirectToolEvent FINISHED requires valid resultCode, got: ${input.resultCode}`);
      }
      if (typeof input.resultHash !== 'string' || !SHA256_HASH_RE.test(input.resultHash)) {
        throw new Error('recordDirectToolEvent FINISHED requires resultHash matching ^sha256:[0-9a-f]{64}$');
      }
    }

    const nextSequence = Number(state.sequence ?? 0) + 1;
    const eventId = `tev.${taskRunId}.${toolCallId}.${phase.toLowerCase()}`;
    // PR-A Phase 2：标准化结构化可观测元数据（仅允许白名单安全字段，严禁正文/凭证/未验签跨租户 ID）。
    const safeStr = (val, maxLen = 128) => (typeof val === 'string' && val.trim() ? val.trim().slice(0, maxLen) : null);
    const safeNonNegInt = (val) => (typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.floor(val) : null);
    const triggerSource = safeStr(input.triggerSource ?? input.trigger_source, 64);
    const taskDefinitionId = safeStr(input.taskDefinitionId ?? input.task_definition_id, 160);
    const frozenSpecDigest = typeof (input.frozenSpecDigest ?? input.frozen_spec_digest) === 'string'
      && SHA256_HASH_RE.test(String(input.frozenSpecDigest ?? input.frozen_spec_digest))
      ? String(input.frozenSpecDigest ?? input.frozen_spec_digest)
      : null;
    const killSwitchState = safeStr(input.killSwitchState ?? input.kill_switch_state, 32);
    const poolSlotsActive = safeNonNegInt(input.poolSlotsActive ?? input.pool_slots_active);
    const poolSlotsMax = safeNonNegInt(input.poolSlotsMax ?? input.pool_slots_max);
    const durationMs = safeNonNegInt(input.durationMs ?? input.duration_ms);
    const outcome = safeStr(input.outcome, 64);
    const reasonCode = safeStr(input.reasonCode ?? input.reason_code, 96);
    const leaseId = safeStr(input.leaseId ?? input.lease_id, 160);
    const correlationId = safeStr(input.correlationId ?? input.correlation_id, 160);
    const observability = (
      triggerSource || taskDefinitionId || frozenSpecDigest || killSwitchState
      || poolSlotsActive !== null || poolSlotsMax !== null || durationMs !== null
      || outcome || reasonCode || leaseId || correlationId
    )
      ? {
        trigger_source: triggerSource,
        task_definition_id: taskDefinitionId,
        frozen_spec_digest: frozenSpecDigest,
        execution_mode: typeof input.executionMode === 'string' && input.executionMode.trim()
          ? input.executionMode.trim()
          : 'DAG_DETERMINISTIC',
        pool_slots_active: poolSlotsActive,
        pool_slots_max: poolSlotsMax,
        kill_switch_state: killSwitchState,
        duration_ms: durationMs,
        outcome,
        reason_code: reasonCode,
        lease_id: leaseId,
        correlation_id: correlationId,
      }
      : undefined;

    const event = {
      schemaVersion: TOOL_EVENT_SCHEMA,
      eventId,
      eventType: phase === 'STARTED' ? 'tool.call.started' : 'tool.call.finished',
      runtimeInstanceId: instanceId,
      nodeId,
      taskRunId,
      sessionId: typeof input.sessionId === 'string' && input.sessionId.trim() ? input.sessionId.trim() : null,
      toolCallId,
      toolId,
      runtimeToolName,
      executionMode: typeof input.executionMode === 'string' && input.executionMode.trim()
        ? input.executionMode.trim()
        : 'DAG_DETERMINISTIC',
      phase,
      resultCode: phase === 'FINISHED' ? input.resultCode : null,
      sequence: nextSequence,
      prevEventHash: state.prevEventHash,
      ...(phase === 'STARTED' ? { argsHash: input.argsHash } : { resultHash: input.resultHash }),
      ...(observability ? { observability } : {}),
      occurredAt: new Date(now()).toISOString(),
      reportedVia: typeof input.reportedVia === 'string' && input.reportedVia.trim() ? input.reportedVia.trim() : 'REALTIME',
    };
    const nextPrevHash = sha256(`${state.prevEventHash ?? ''}|${eventId}|${nextSequence}`);
    state = { sequence: nextSequence, prevEventHash: nextPrevHash };
    writeState(state);
    const flushed = report(event);
    return { event, flushed };
  };

  return {
    capture,
    recordDirectToolEvent,
    flush: () => runFlush(),
    pending: () => getOutbox().size(),
    state: () => ({ ...state }),
    close: () => {},
  };
}
