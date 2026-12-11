// P1-21：TaskRun QMS 会话/任务上下文解析与 fail-closed 单测。
//
// 覆盖：来源优先级（task 字段 → 任务行回查 → 唯一 tracked lease）、歧义判缺失、
// 缺失时的 env 标记与任务级 patch 移除 QMS 行（不发无归属请求）、回查失败不抛。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QMS_SESSION_SOURCES,
  describeQmsTaskContext,
  pickQmsSessionId,
  resolveQmsTaskContext,
} from '../qms-task-context.mjs';
import {
  QMS_MCP_CONTEXT_MISSING_ENV,
  QMS_MCP_SESSION_ID_ENV,
  QMS_MCP_TASK_ID_ENV,
  qmsMcpTaskContextEnv,
  resolveQmsMcpRegistration,
} from '../qms-mcp.mjs';
import { patchWithoutQmsRows, patchWithQmsContext } from '../qms-task-patch.mjs';

const TOKEN = 'p1-21-test-token-not-a-secret';
const baseEnv = () => ({
  QMS_MCP_ENABLED: 'true',
  CONTROL_PLANE: 'http://localhost:3000',
  QMS_MCP_TOKEN: TOKEN,
  DEPLOYMENT_ENV: 'development',
});

const qmsPatchDocument = () => ([{
  insert: [
    { id: 'qms-mcp-client', name: '@deepseek-ai/dsh-mcp-client', config: { headers: { Authorization: { __jsExpr: '`Bearer ${process.env.QMS_MCP_TOKEN}`' } } } },
    { id: 'qms-mcp-tool-scope', name: '@mfg/qms-mcp-tool-scope', config: {} },
    { id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: {} },
  ],
}]);

test('P1-21：会话引用来源按可信度排序，空串/非字符串不算来源', () => {
  assert.deepEqual([...QMS_SESSION_SOURCES], ['task.session_id', 'task.market_session_id', 'task.sessionId', 'task_run_query', 'lease_tracked']);
  assert.deepEqual(pickQmsSessionId({ task: { session_id: 'ses.a' } }), { sessionId: 'ses.a', source: 'task.session_id' });
  assert.deepEqual(pickQmsSessionId({ task: { session_id: '   ', market_session_id: 'ses.b' } }), { sessionId: 'ses.b', source: 'task.market_session_id' });
  assert.deepEqual(pickQmsSessionId({ task: { sessionId: 'ses.c' } }), { sessionId: 'ses.c', source: 'task.sessionId' });
  assert.deepEqual(pickQmsSessionId({ task: { session_id: null } }), { sessionId: '', source: null });
  assert.deepEqual(pickQmsSessionId({}), { sessionId: '', source: null });
});


test('P1-21：task.session_id 缺失时回查任务行（节点同一 API），命中即完整', async () => {
  const calls = [];
  const api = async (path) => {
    calls.push(path);
    return { items: [{ id: 'run.1' }, { id: 'run.2', session_id: 'ses.query' }] };
  };
  const context = await resolveQmsTaskContext({ task: { id: 'run.2' }, api, instanceId: 'inst.1' });
  assert.equal(context.sessionId, 'ses.query');
  assert.equal(context.sessionSource, 'task_run_query');
  assert.equal(context.complete, true);
  assert.equal(context.reason, null);
  assert.deepEqual(calls, ['/task-runs?runtimeInstanceId=inst.1']);
});

test('P1-21：回查失败时才回退到唯一 tracked lease 会话；多会话/已停止判缺失', async () => {
  const failing = async () => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }); };
  const single = await resolveQmsTaskContext({
    task: { id: 'run.3' }, api: failing, instanceId: 'inst.1',
    leaseStates: [{ sessionId: 'ses.only', stopped: false }, { sessionId: '', stopped: false }],
  });
  assert.equal(single.sessionId, 'ses.only');
  assert.equal(single.sessionSource, 'lease_tracked');
  assert.equal(single.complete, true);
  assert.ok(single.tried.includes('task_run_query_failed'));

  const ambiguous = await resolveQmsTaskContext({
    task: { id: 'run.3' }, api: async () => ({ items: [] }), instanceId: 'inst.1',
    leaseStates: [{ sessionId: 'ses.x' }, { sessionId: 'ses.y' }],
  });
  assert.equal(ambiguous.sessionId, '');
  assert.equal(ambiguous.complete, false);
  assert.equal(ambiguous.reason, 'AMBIGUOUS_LEASE_SESSIONS');
  assert.equal(ambiguous.leaseCandidates, 2);

  // 已停止的 lease 不参与回退：不能用已停止会话冒充本次任务归属。
  const stopped = await resolveQmsTaskContext({
    task: { id: 'run.3' }, api: async () => ({ items: [] }), instanceId: 'inst.1',
    leaseStates: [{ sessionId: 'ses.stopped', stopped: true }],
  });
  assert.equal(stopped.complete, false);
  assert.equal(stopped.reason, 'SESSION_ID_UNAVAILABLE');
});

test('P1-21：完全缺失时给可解释原因且不抛（不发送无归属请求的依据）', async () => {
  const context = await resolveQmsTaskContext({ task: { id: 'run.4' }, api: async () => ({ items: [] }), instanceId: 'inst.1' });
  assert.equal(context.complete, false);
  assert.equal(context.reason, 'SESSION_ID_UNAVAILABLE');
  const described = describeQmsTaskContext(context);
  assert.match(described, /QMS 上下文缺失（sessionId）/);
  assert.match(described, /fail-closed/);
  assert.match(described, /SESSION_ID_UNAVAILABLE/);
  const noTask = await resolveQmsTaskContext({});
  assert.equal(noTask.reason, 'TASK_ID_MISSING');
  assert.equal(noTask.complete, false);
});


test('P1-21：env 片段带缺失标记（缺项名，不含值），未注册时不注入', () => {
  const registration = resolveQmsMcpRegistration(baseEnv());
  assert.equal(registration.state, 'registered');
  const complete = qmsMcpTaskContextEnv(registration, { sessionId: 'ses.1', taskId: 'run.1' });
  assert.equal(complete[QMS_MCP_SESSION_ID_ENV], 'ses.1');
  assert.equal(complete[QMS_MCP_TASK_ID_ENV], 'run.1');
  assert.equal(complete[QMS_MCP_CONTEXT_MISSING_ENV], '');
  const missing = qmsMcpTaskContextEnv(registration, { sessionId: '  ', taskId: 'run.1' });
  assert.equal(missing[QMS_MCP_SESSION_ID_ENV], '');
  assert.equal(missing[QMS_MCP_CONTEXT_MISSING_ENV], 'sessionId');
  assert.equal(JSON.stringify(missing).includes(TOKEN), false);
  assert.deepEqual(qmsMcpTaskContextEnv(resolveQmsMcpRegistration({}), { sessionId: 'ses', taskId: 'run' }), {});
});

test('P1-21：有上下文 → 显式写会话/任务头；缺上下文 → 移除 QMS 行（fail-closed）', () => {
  const literal = patchWithQmsContext(qmsPatchDocument(), { sessionId: 'ses.9', taskId: 'run.9' });
  assert.ok(literal);
  const client = literal[0].insert.find((row) => row.id === 'qms-mcp-client');
  assert.equal(client.config.headers['x-eaagp-session-id'], 'ses.9');
  assert.equal(client.config.headers['x-eaagp-task-id'], 'run.9');
  // Authorization 仍是 env 表达式：patch 里没有任何 token。
  assert.deepEqual(client.config.headers.Authorization, { __jsExpr: '`Bearer ${process.env.QMS_MCP_TOKEN}`' });
  assert.equal(JSON.stringify(literal).includes(TOKEN), false);
  // 入参不被修改（同一 base 文档可重复使用）。
  assert.equal(qmsPatchDocument()[0].insert.length, 3);
  assert.equal(client.config.headers['x-eaagp-session-id'], 'ses.9');

  const dropped = patchWithoutQmsRows(qmsPatchDocument());
  assert.ok(dropped);
  assert.equal(dropped[0].insert.some((row) => row.id === 'qms-mcp-client'), false);
  assert.equal(dropped[0].insert.some((row) => row.id === 'qms-mcp-tool-scope'), false);
  // 其他行保持原样（只摘 QMS，不动 artifact 基线）。
  assert.equal(dropped[0].insert.some((row) => row.id === 'sdk-preset-binding'), true);
  // 缺 session/task 时字面头不可生成 → 调用方按 fail-closed 处理。
  assert.equal(patchWithQmsContext(qmsPatchDocument(), { sessionId: '', taskId: 'run.9' }), null);
  assert.equal(patchWithoutQmsRows([{ insert: [] }]), null);
});
