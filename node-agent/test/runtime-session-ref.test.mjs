// OBS-2（task-21）：node-agent 的 DSH Runtime Session 标识「探测后传递」单测。
//
// 真实性边界（NOT RUN）：
//   - 本测试只验证探测/上报**接线**，不启动真实 DSH，不证明真机事件流一定提供该标识；
//   - 真机是否可得需在 DSH 运行环境验证（本轮 NOT RUN）。契约要求：不可得时保持不传、记录日志，
//     不得用 TaskRun id 冒充（docs/contracts/session-observability.md §9.1）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeSessionRefOf, runtimeSessionReportOf, taskExecution } from '../node-agent.mjs';

const TASK_ID = 'run.c21.node';

function fakeDsh(events, receipt = { messageId: 'msg.node' }) {
  return {
    beginEvents() {},
    takeEvents() { return events; },
    discardEvents() {},
    close: async () => true,
    request: async (method) => (method === 'session/prompt' ? receipt : {}),
  };
}

async function runWithEvents(events, taskExtra = {}) {
  const calls = [];
  const dsh = fakeDsh(events);
  await taskExecution.run(
    { id: TASK_ID, package_release_id: 'rel.test', input: { prompt: 'hello' }, ...taskExtra },
    {
      api: async (path, method, body) => { calls.push({ path, method, body }); return { status: 'ok' }; },
      reportEvent: async () => {},
      ensureDsh: async () => dsh,
    },
  );
  return calls;
}

const eventOf = (type, data) => ({ event: { type, data } });

test('探测：只接受显式命名的 runtime session 字段（非 taskId）', () => {
  assert.equal(
    runtimeSessionRefOf([eventOf('session/created', { runtimeSessionId: 'dsh.runtime.abc' })], TASK_ID),
    'dsh.runtime.abc',
  );
  assert.equal(
    runtimeSessionRefOf([{ runtimeSessionRef: 'dsh.runtime.ref' }], TASK_ID),
    'dsh.runtime.ref',
  );
});

test('探测：拒绝 taskId 与包装 sessionId（实测 events.sessionId 就是 taskId）', () => {
  assert.equal(runtimeSessionRefOf([{ sessionId: TASK_ID, event: { type: 'turn/start', data: {} } }], TASK_ID), null);
  assert.equal(runtimeSessionRefOf([eventOf('session/created', { sessionId: TASK_ID })], TASK_ID), null);
  assert.equal(runtimeSessionRefOf([eventOf('session/created', { runtimeSessionId: TASK_ID })], TASK_ID), null);
  assert.equal(runtimeSessionRefOf([eventOf('session/created', { runtimeSessionId: '   ' })], TASK_ID), null);
});

test('探测不可得时 report 为 null（保持不传，不伪造）', () => {
  assert.equal(runtimeSessionReportOf([{ sessionId: TASK_ID, event: { type: 'turn/end', data: {} } }], TASK_ID), null);
});

test('start 一律不携带 runtimeSessionRef（此时无事件流，不伪造）', async () => {
  const calls = await runWithEvents([eventOf('turn/end', { reason: { kind: 'completed' } })]);
  const start = calls.find((call) => call.path.endsWith('/start'));
  assert.ok(start, '必须调用 /start');
  assert.equal('runtimeSessionRef' in start.body, false);
});

test('complete 路径：事件流带显式 runtime session → 上报 runtimeSessionRef + COMPLETED', async () => {
  const calls = await runWithEvents([
    eventOf('session/created', { runtimeSessionId: 'dsh.runtime.complete' }),
    eventOf('turn/end', { reason: { kind: 'completed' } }),
  ]);
  const complete = calls.find((call) => call.path.endsWith('/complete'));
  assert.ok(complete, '必须调用 /complete');
  assert.equal(complete.body.runtimeSessionRef, 'dsh.runtime.complete');
  assert.equal(complete.body.runtimeSessionStatus, 'COMPLETED');
});

test('complete 路径：只有 taskId 时保持不传 runtimeSessionRef', async () => {
  const calls = await runWithEvents([
    { sessionId: TASK_ID, event: { type: 'assistant/message', data: { text: 'ok' } } },
    { sessionId: TASK_ID, event: { type: 'turn/end', data: { reason: { kind: 'completed' } } } },
  ]);
  const complete = calls.find((call) => call.path.endsWith('/complete'));
  assert.ok(complete, '必须调用 /complete');
  assert.equal('runtimeSessionRef' in complete.body, false);
});

test('result 路径（有 output_target）：携带探测到的 runtime session', async () => {
  const calls = await runWithEvents(
    [
      eventOf('session/created', { dshSessionId: 'dsh.runtime.result' }),
      eventOf('turn/end', { reason: { kind: 'completed' } }),
    ],
    { output_target: { kind: 'WEBHOOK', url: 'https://example.invalid' } },
  );
  const result = calls.find((call) => call.path.endsWith('/result'));
  assert.ok(result, '有 output_target 时必须走 /result');
  assert.equal(result.body.runtimeSessionRef, 'dsh.runtime.result');
  assert.equal(result.body.runtimeSessionStatus, 'COMPLETED');
  assert.equal(calls.some((call) => call.path.endsWith('/complete')), false);
});
