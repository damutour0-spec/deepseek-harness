// FLT→AUTO tool_state 自动接线（真实 PostgreSQL + AUTO syncToolStateForTaskRun）
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAutomationDispatch } from '../src/automation/dispatch.ts';
import { registerFltToolEvents } from '../src/flt-tool-events.ts';

const DB = 'mfg_flt_auto_toolstate_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';
const NODE = 'node.a';
const RUNTIME = 'dsh.a';

let PORT;
let epg;
let pool;
let app;

function authFrom(req) {
  const tenant = String(req.headers['x-tenant'] ?? TENANT);
  if (String(req.headers['x-node'] ?? '')) return { nodeId: String(req.headers['x-node']), tenantId: tenant };
  if (String(req.headers['x-service'] ?? '')) {
    return { serviceId: String(req.headers['x-service']), serviceTenantId: tenant, roles: ['automation-operator'] };
  }
  return {
    userId: String(req.headers['x-principal'] ?? 'u.auto'),
    roles: ['automation-operator'],
    tenantIds: [tenant],
    defaultTenantId: tenant,
  };
}

async function makeApp(db, options = {}) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => { req.auth = authFrom(req); });
  registerAutomationDispatch(instance, db);
  registerFltToolEvents(instance, db, options);
  await instance.ready();
  return instance;
}

before(async () => {
  delete process.env.AUTH_DISABLED;
  PORT = await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
  epg = new EmbeddedPostgres({
    databaseDir: `.pgdata-test-flt-auto-toolstate-${process.pid}`,
    user: USER, password: PASS, port: PORT, persistent: false,
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,'flt-auto-toolstate',$2,'registered')`, [NODE, TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`, [RUNTIME, NODE]);
  await client.end();
  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

const autoHeaders = { 'x-principal': 'u.auto', 'x-roles': 'automation-operator', 'x-tenant': TENANT };
const nodeHeaders = { 'x-node': NODE, 'x-tenant': TENANT };

const inject = (opts) => app.inject({ ...opts, headers: { ...autoHeaders, ...(opts.headers ?? {}) } });

async function createDispatch(sub = `sub.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, extra = {}) {
  const res = await inject({
    method: 'POST', url: '/api/v1/automation/dispatches',
    payload: {
      subscriptionId: sub,
      subscriptionRevision: 1,
      triggerType: 'SCHEDULE',
      dedupKey: `${sub}:2026-11-13T00:00`,
      bucket: '2026-11-13T00:00',
      fireAt: '2026-11-13T00:00:00Z',
      priority: 'P2',
      runtimeInstanceId: RUNTIME,
      ...extra,
    },
  });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}

async function dispatchNow(key) {
  const res = await inject({
    method: 'POST', url: `/api/v1/automation/dispatches/${key}/dispatch`,
    payload: { runtimeInstanceId: RUNTIME },
  });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}

async function dispatchRow(key) {
  const { rows } = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [key]);
  return rows[0];
}

async function eventRow(eventId) {
  const { rows } = await pool.query(
    'SELECT event_id, tool_state_sync_failed_at, tool_state_sync_error FROM flt_resource_tool_event WHERE event_id=$1',
    [eventId],
  );
  return rows[0];
}

function toolEvent(overrides = {}) {
  const now = new Date().toISOString();
  return {
    eventId: `tev.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
    runtimeInstanceId: RUNTIME,
    toolCallId: 'tc1',
    toolId: 'mcp__mes__read',
    runtimeToolName: 'mcp__mes__read',
    phase: 'STARTED',
    sequence: 1,
    occurredAt: now,
    ...overrides,
  };
}

async function postEvent(payload, appInstance = app) {
  return appInstance.inject({
    method: 'POST',
    url: '/api/v1/market/dsh/tool-events',
    headers: nodeHeaders,
    payload,
  });
}

async function preparedRun() {
  const created = await createDispatch();
  await dispatchNow(created.dispatch.dispatch_key);
  const row = await dispatchRow(created.dispatch.dispatch_key);
  assert.ok(row.run_id, 'dispatch must create a TaskRun');
  return { key: created.dispatch.dispatch_key, runId: row.run_id, row };
}

test('事件到达 STARTED+FINISHED → 派发 tool_state 置为 INVOKED', async () => {
  const { key, runId } = await preparedRun();
  const started = toolEvent({ taskRunId: runId, eventId: `tev.${runId}.tc1.started`, sequence: 1, phase: 'STARTED' });
  const finished = toolEvent({
    taskRunId: runId, eventId: `tev.${runId}.tc1.finished`, toolCallId: 'tc1',
    phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 2,
    occurredAt: new Date(Date.now() + 10).toISOString(),
  });
  const first = await postEvent(started);
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().state.state, 'INVOKED_RESULT_UNKNOWN');
  let row = await dispatchRow(key);
  assert.equal(row.tool_state, 'INVOKED_RESULT_UNKNOWN');

  const second = await postEvent(finished);
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().state.state, 'COMPLETED');
  row = await dispatchRow(key);
  assert.equal(row.tool_state, 'INVOKED');
  const ev = await eventRow(finished.eventId);
  assert.equal(ev.tool_state_sync_failed_at, null);
});

test('INVOKED 之后重试被拒绝（DISPATCH_TOOL_INVOKED）', async () => {
  const { key, runId } = await preparedRun();
  const started = await postEvent(toolEvent({ taskRunId: runId, phase: 'STARTED', sequence: 1 }));
  const finished = await postEvent(toolEvent({
    taskRunId: runId, toolCallId: started.json().state.toolCallId, phase: 'FINISHED', resultCode: 'SUCCESS',
    sequence: 2, occurredAt: new Date(Date.now() + 10).toISOString(),
  }));
  assert.equal(finished.statusCode, 200, finished.body);
  assert.equal((await dispatchRow(key)).tool_state, 'INVOKED');
  await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', last_error='EVT_RUN_FAILED' WHERE dispatch_key=$1", [key]);
  const retry = await inject({
    method: 'POST', url: `/api/v1/automation/dispatches/${key}/retry`,
    payload: { runtimeInstanceId: RUNTIME },
  });
  assert.equal(retry.statusCode, 409, retry.body);
  assert.equal(retry.json().error, 'DISPATCH_TOOL_INVOKED', retry.body);
});

test('重复事件幂等：同一 eventId 不推进、不标失败', async () => {
  const { key, runId } = await preparedRun();
  const started = toolEvent({ taskRunId: runId, phase: 'STARTED', sequence: 1 });
  const finished = toolEvent({
    taskRunId: runId, toolCallId: started.toolCallId, phase: 'FINISHED', resultCode: 'SUCCESS',
    sequence: 2, occurredAt: new Date(Date.now() + 10).toISOString(),
  });
  assert.equal((await postEvent(started)).statusCode, 200);
  const first = await postEvent(finished);
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().duplicate, false);
  const second = await postEvent(finished);
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().duplicate, true);
  const row = await dispatchRow(key);
  assert.equal(row.tool_state, 'INVOKED');
  const ev = await eventRow(finished.eventId);
  assert.equal(ev.tool_state_sync_failed_at, null);
  assert.equal(ev.tool_state_sync_error, null);
});

test('乱序事件不回退：已 INVOKED 后再到 UNKNOWN 时 AUTO 返回 REGRESSION，FLT 不标失败', async () => {
  const { key, runId } = await preparedRun();
  await postEvent(toolEvent({ taskRunId: runId, eventId: `tev.${runId}.a.started`, toolCallId: 'tc-a', phase: 'STARTED', sequence: 1 }));
  await postEvent(toolEvent({
    taskRunId: runId, eventId: `tev.${runId}.a.finished`, toolCallId: 'tc-a',
    phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 2,
    occurredAt: new Date(Date.now() + 10).toISOString(),
  }));
  assert.equal((await dispatchRow(key)).tool_state, 'INVOKED');

  const laterStarted = toolEvent({
    taskRunId: runId, eventId: `tev.${runId}.b.started`, toolCallId: 'tc-b',
    phase: 'STARTED', sequence: 3,
    occurredAt: new Date(Date.now() + 20).toISOString(),
  });
  const res = await postEvent(laterStarted);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().state.state, 'INVOKED_RESULT_UNKNOWN', '最新 toolCall 只有 STARTED，推导为 UNKNOWN');
  const row = await dispatchRow(key);
  assert.equal(row.tool_state, 'INVOKED', 'AUTO 拒绝 UNKNOWN 回退，保持 INVOKED');
  const ev = await eventRow(laterStarted.eventId);
  assert.equal(ev.tool_state_sync_failed_at, null, 'TOOL_STATE_REGRESSION 是预期结果，不得标失败');
  assert.equal(ev.tool_state_sync_error, null);
});

test('乱序推导为 NOT_INVOKED 时不把该状态传给 AUTO', async () => {
  const { key, runId } = await preparedRun();
  await postEvent(toolEvent({ taskRunId: runId, eventId: `tev.${runId}.c.started`, toolCallId: 'tc-c', phase: 'STARTED', sequence: 1 }));
  await postEvent(toolEvent({
    taskRunId: runId, eventId: `tev.${runId}.c.finished`, toolCallId: 'tc-c',
    phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 2,
    occurredAt: new Date(Date.now() + 10).toISOString(),
  }));
  assert.equal((await dispatchRow(key)).tool_state, 'INVOKED');

  const finishedOnly = toolEvent({
    taskRunId: runId, eventId: `tev.${runId}.d.finished`, toolCallId: 'tc-d',
    phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 3,
    occurredAt: new Date(Date.now() + 20).toISOString(),
  });
  const res = await postEvent(finishedOnly);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().state.state, 'NOT_INVOKED', '最新 call 无 STARTED 时 deriveToolState 仍为 NOT_INVOKED');
  const row = await dispatchRow(key);
  assert.equal(row.tool_state, 'INVOKED', '不得把 NOT_INVOKED 传下去造成回退');
  const ev = await eventRow(finishedOnly.eventId);
  assert.equal(ev.tool_state_sync_failed_at, null);
});

test('同步抛异常时在事件记录上写下失败时间与原因，上报仍成功', async () => {
  const failingApp = await makeApp(pool, {
    syncToolStateForTaskRun: async () => {
      const error = new Error('tool_state 同步失败：simulated-db-unavailable');
      error.code = 'TOOL_STATE_SYNC_FAILED';
      throw error;
    },
  });
  try {
    const { runId } = await preparedRun();
    const payload = toolEvent({ taskRunId: runId, eventId: `tev.${runId}.fail.started`, phase: 'STARTED', sequence: 1 });
    const res = await postEvent(payload, failingApp);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().accepted, true);
    const ev = await eventRow(payload.eventId);
    assert.ok(ev, '事件必须已落库');
    assert.ok(ev.tool_state_sync_failed_at, 'tool_state_sync_failed_at 必须有值');
    assert.match(String(ev.tool_state_sync_error), /simulated-db-unavailable/);
    const flagged = await pool.query(
      'SELECT count(*)::int AS n FROM flt_resource_tool_event WHERE tool_state_sync_failed_at IS NOT NULL AND event_id=$1',
      [payload.eventId],
    );
    assert.equal(flagged.rows[0].n, 1);
  } finally {
    await failingApp.close();
  }
});

test('找不到派发记录时事件仍接受，不标失败', async () => {
  const runId = `run-orphan-${Date.now()}`;
  await pool.query("INSERT INTO task_run (id, runtime_instance_id, status) VALUES ($1,$2,'RUNNING')", [runId, RUNTIME]);
  const payload = toolEvent({ taskRunId: runId, eventId: `tev.${runId}.started`, phase: 'STARTED', sequence: 1 });
  const res = await postEvent(payload);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().accepted, true);
  const ev = await eventRow(payload.eventId);
  assert.equal(ev.tool_state_sync_failed_at, null);
  assert.equal(ev.tool_state_sync_error, null);
});

test('派发已是终态时事件仍接受，已 INVOKED 不再变化、不标失败', async () => {
  const { key, runId } = await preparedRun();
  await postEvent(toolEvent({ taskRunId: runId, eventId: `tev.${runId}.t.started`, toolCallId: 'tc-t', phase: 'STARTED', sequence: 1 }));
  await postEvent(toolEvent({
    taskRunId: runId, eventId: `tev.${runId}.t.finished`, toolCallId: 'tc-t',
    phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 2,
    occurredAt: new Date(Date.now() + 10).toISOString(),
  }));
  await pool.query("UPDATE market_trigger_dispatch SET status='CANCELLED' WHERE dispatch_key=$1", [key]);
  const again = toolEvent({
    taskRunId: runId, eventId: `tev.${runId}.t.finished2`, toolCallId: 'tc-t',
    phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 3,
    occurredAt: new Date(Date.now() + 20).toISOString(),
  });
  const res = await postEvent(again);
  assert.equal(res.statusCode, 200, res.body);
  const row = await dispatchRow(key);
  assert.equal(row.status, 'CANCELLED');
  assert.equal(row.tool_state, 'INVOKED');
  const ev = await eventRow(again.eventId);
  assert.equal(ev.tool_state_sync_failed_at, null);
  assert.equal(ev.tool_state_sync_error, null);
});
