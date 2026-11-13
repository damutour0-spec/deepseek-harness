// TC-FLT-01：节点侧 WAL/实时上报/重放/结果码解析
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createToolEventReporter, parseToolEvent, resultCodeOf } from '../tool-events.mjs';

const call = (taskRunId, callId = 'tc1', name = 'pwsh') => ({
  event: { type: 'tool/call', data: { callId, name, arguments: { cmd: 'echo hi' } } },
  sessionId: taskRunId,
});
const result = (taskRunId, callId = 'tc1', data = {}) => ({
  event: { type: 'tool/result', data: { callId, name: 'pwsh', message: { content: [{ type: 'text', text: 'ok' }] }, ...data } },
  sessionId: taskRunId,
});

test('TC-FLT-01: 工具事件先落 WAL（离线仍保留），重连后重放且不重复', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'node-tool-events-'));
  let online = false;
  let now = 100000;
  const received = [];
  const send = async (event) => { if (!online) throw new Error('offline'); received.push(event); };
  const reporter = createToolEventReporter({ directory, send, instanceId: 'dsh-1', nodeId: 'node-1', now: () => now });
  const captured = reporter.capture(call('run-1'), 'run-1');
  assert.ok(captured?.event, 'STARTED 必须被采集');
  assert.equal(captured.event.phase, 'STARTED');
  assert.equal(captured.event.eventType, 'tool.call.started');
  assert.equal(captured.event.prevEventHash, null);
  assert.equal(reporter.pending(), 1, 'WAL 必须先落盘');
  assert.equal(existsSync(join(directory, 'reporter-state')), true);
  await captured.flushed;
  assert.equal(reporter.pending(), 1, '离线时事件保留在 WAL');

  online = true;
  now += 65000;
  const restarted = createToolEventReporter({ directory, send, instanceId: 'dsh-1', nodeId: 'node-1', now: () => now });
  const replayed = await restarted.flush();
  assert.equal(replayed.sent, 1);
  assert.equal(restarted.pending(), 0);
  assert.equal(received.length, 1);
  assert.equal(received[0].eventId, 'tev.run-1.tc1.started');
  assert.equal(restarted.state().sequence, 1, 'sequence 重启后保持单调');
});

test('TC-FLT-01: 断线积压按 sequence 重放（STARTED 先于 FINISHED）', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'node-tool-events-'));
  let online = false;
  let now = 100000;
  const received = [];
  const send = async (event) => { if (!online) throw new Error('offline'); received.push(event); };
  const reporter = createToolEventReporter({ directory, send, instanceId: 'dsh-1', nodeId: 'node-1', now: () => now });
  const first = reporter.capture(call('run-order', 'tc-order'), 'run-order');
  const second = reporter.capture(result('run-order', 'tc-order', { status: 'SUCCESS' }), 'run-order');
  await first.flushed;
  await second.flushed;
  assert.equal(reporter.pending(), 2);
  online = true;
  now += 65000;
  const restarted = createToolEventReporter({ directory, send, instanceId: 'dsh-1', nodeId: 'node-1', now: () => now });
  const replayed = await restarted.flush();
  assert.equal(replayed.sent, 2);
  assert.deepEqual(received.map((event) => event.phase), ['STARTED', 'FINISHED']);
  assert.deepEqual(received.map((event) => event.sequence), [1, 2]);
});

test('TC-FLT-01: STARTED 无 FINISHED 仍是 invoked；FINISHED 产生 resultCode 与链式哈希', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'node-tool-events-'));
  const received = [];
  const reporter = createToolEventReporter({ directory, send: async (event) => received.push(event), instanceId: 'dsh-1', nodeId: 'node-1' });
  const first = reporter.capture(call('run-2', 'tc2'), 'run-2');
  assert.equal(reporter.state().sequence, 1);
  const second = reporter.capture(result('run-2', 'tc2', { status: 'SUCCESS' }), 'run-2');
  await first.flushed;
  await second.flushed;
  assert.equal(reporter.state().sequence, 2);
  assert.equal(received.length, 2);
  assert.equal(received[1].phase, 'FINISHED');
  assert.equal(received[1].resultCode, 'SUCCESS');
  assert.match(received[1].prevEventHash, /^sha256:/);
  assert.notEqual(received[1].prevEventHash, received[0].prevEventHash);
});

test('TC-FLT-01: tool/result 缺 callId 时关联最近一次 STARTED', () => {
  const parsed = parseToolEvent({ event: { type: 'tool/result', data: { message: { content: [] } } } }, 'run-3', 2, 'sha256:prev', { toolCallId: 'tc9', toolId: 'pwsh' });
  assert.equal(parsed.toolCallId, 'tc9');
  assert.equal(parsed.toolId, 'pwsh');
  assert.equal(parsed.resultCode, 'SUCCESS');
});

test('TC-FLT-01: 结果码映射 FAILED/TIMEOUT/TERMINATED/DENIED', () => {
  assert.equal(resultCodeOf({ isError: true }), 'FAILED');
  assert.equal(resultCodeOf({ status: 'TIMEOUT' }), 'TIMEOUT');
  assert.equal(resultCodeOf({ status: 'TERMINATED' }), 'TERMINATED');
  assert.equal(resultCodeOf({ status: 'DENIED' }), 'DENIED');
  assert.equal(resultCodeOf({ message: { content: [{ text: 'ok' }] } }), 'SUCCESS');
});

test('TC-FLT-01: 非工具事件不被采集', () => {
  const directory = mkdtempSync(join(tmpdir(), 'node-tool-events-'));
  const reporter = createToolEventReporter({ directory, send: async () => {}, instanceId: 'dsh-1', nodeId: 'node-1' });
  assert.equal(reporter.capture({ event: { type: 'assistant/message', data: {} } }, 'run-1'), null);
  assert.equal(readdirSync(directory).length, 0);
});
