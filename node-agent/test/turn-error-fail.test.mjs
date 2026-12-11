import assert from 'node:assert/strict';
import test from 'node:test';
import { taskExecution, turnErrorOf } from '../node-agent.mjs';

function turnEnd(kind, error) {
  return {
    sessionId: 'run.test',
    event: {
      type: 'turn/end',
      data: { turn: 1, reason: error !== undefined ? { kind, error } : { kind } },
    },
  };
}

function fakeDsh(events, receipt = { messageId: 'msg.test' }) {
  const requests = [];
  return {
    requests,
    beginEvents() {},
    takeEvents() { return events; },
    discardEvents() {},
    close: async () => true,
    request: async (method, params) => {
      requests.push({ method, params });
      if (method === 'session/prompt') return receipt;
      return {};
    },
  };
}

async function runWithEvents(events, taskExtra = {}) {
  const calls = [];
  const reports = [];
  const dsh = fakeDsh(events);
  await taskExecution.run(
    { id: 'run.test', package_release_id: 'rel.test', input: { prompt: 'hello' }, ...taskExtra },
    {
      api: async (path, method, body) => {
        calls.push({ path, method, body });
        return { status: 'ok' };
      },
      reportEvent: async (event) => { reports.push(event); },
      ensureDsh: async () => dsh,
    },
  );
  return { calls, reports, dsh };
}

test('turnErrorOf：从 session.event 包装中识别最后一次 turn/end 错误', () => {
  const found = turnErrorOf([
    turnEnd('completed'),
    turnEnd('error', { code: 'MISSING_CREDENTIAL', message: 'provider credential is missing' }),
  ]);
  assert.equal(found.code, 'MISSING_CREDENTIAL');
  assert.match(found.message, /provider credential is missing/);
});

test('turnErrorOf：先错误后成功的回合不视为失败', () => {
  assert.equal(turnErrorOf([
    turnEnd('error', { code: 'MISSING_CREDENTIAL', message: 'missing' }),
    { event: { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } } },
  ]), null);
});

test('P1-E3-02：注入无凭证错误后上报 FAILED 且 result 含 MISSING_CREDENTIAL', async () => {
  const { calls, reports } = await runWithEvents([
    turnEnd('error', { code: 'MISSING_CREDENTIAL', message: 'provider credential is missing' }),
  ]);
  const fail = calls.find((item) => item.path.endsWith('/fail'));
  const complete = calls.find((item) => item.path.endsWith('/complete') || item.path.endsWith('/result'));
  assert.ok(fail, '必须调用 /fail');
  assert.equal(fail.method, 'POST');
  assert.equal(fail.body.result.code, 'MISSING_CREDENTIAL');
  assert.match(String(fail.body.result.error), /MISSING_CREDENTIAL|provider credential is missing/);
  assert.equal(complete, undefined, '不得走 /complete 或 /result');
  assert.equal(reports.at(-1)?.eventType, 'task.failed');
});

test('P1-E3-02：注入模型错误后上报 FAILED 且 result 含错误码', async () => {
  const { calls, reports } = await runWithEvents([
    turnEnd('error', { code: 'MODEL_ERROR', message: 'model request failed' }),
  ]);
  const fail = calls.find((item) => item.path.endsWith('/fail'));
  assert.ok(fail, '必须调用 /fail');
  assert.equal(fail.body.result.code, 'MODEL_ERROR');
  assert.match(String(fail.body.result.error), /model request failed|MODEL_ERROR/);
  assert.equal(calls.some((item) => item.path.endsWith('/complete')), false);
  assert.equal(reports.at(-1)?.eventType, 'task.failed');
});

test('P1-E3-02：正常回合仍走 complete，不走 fail', async () => {
  const { calls, reports } = await runWithEvents([
    { event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } } },
  ]);
  const complete = calls.find((item) => item.path.endsWith('/complete'));
  const fail = calls.find((item) => item.path.endsWith('/fail'));
  assert.ok(complete, '必须调用 /complete');
  assert.equal(complete.body.result.messageId, 'msg.test');
  assert.equal(fail, undefined);
  assert.equal(reports.at(-1)?.eventType, 'task.completed');
});

test('P1-E3-02：有 output_target 时回合失败仍走 fail，不提交结果投递', async () => {
  const { calls } = await runWithEvents(
    [turnEnd('error', { code: 'MISSING_CREDENTIAL', message: 'provider credential is missing' })],
    { output_target: { kind: 'WEBHOOK', url: 'https://example.invalid' } },
  );
  assert.ok(calls.some((item) => item.path.endsWith('/fail')));
  assert.equal(calls.some((item) => item.path.endsWith('/result') || item.path.endsWith('/complete')), false);
});
