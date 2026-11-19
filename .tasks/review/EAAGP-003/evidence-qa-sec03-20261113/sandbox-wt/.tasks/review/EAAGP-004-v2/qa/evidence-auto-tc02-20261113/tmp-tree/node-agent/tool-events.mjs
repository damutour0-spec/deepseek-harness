// TC-FLT-01：节点侧工具事件采集 + 本地 WAL + 实时上报。
// 采集 DSH 原生 session.event（tool/call、tool/result），先把事件原子落盘到 event-outbox，
// 再尝试上报；断线/强杀后由 outbox 按 eventId 幂等 replay。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEventOutbox } from './event-outbox.mjs';

export const TOOL_EVENT_SCHEMA = 'eaagp.resource-tool-event/v1';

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

  return {
    capture,
    flush: () => runFlush(),
    pending: () => getOutbox().size(),
    state: () => ({ ...state }),
    close: () => {},
  };
}
