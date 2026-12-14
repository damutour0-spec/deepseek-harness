// TC-FLT-01 / TC-FLT-02：工具事件实时上报 + 取消发起人/原因（真实 PostgreSQL）
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { registerFltToolEvents } from '../src/flt-tool-events.ts';

const DB = 'mfg_flt_tool_events_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';

let PORT;

let epg;
let pool;
let app;

function authFrom(req) {
  if (String(req.headers['x-service-principal'] ?? '')) {
    return { serviceId: String(req.headers['x-service-principal']), serviceTenantId: TENANT };
  }
  if (String(req.headers['x-node'] ?? '') === 'node-1') return { nodeId: 'node-1', tenantId: TENANT };
  return { userId: String(req.headers['x-principal'] ?? 'u.ops'), roles: ['admin'], tenantIds: [TENANT], defaultTenantId: TENANT };
}

async function makeApp(pool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => { req.auth = authFrom(req); });
  registerFleetV1(instance, pool);
  registerFltToolEvents(instance, pool);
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
  epg = new EmbeddedPostgres({ databaseDir: `.pgdata-test-flt-tool-${process.pid}`, user: USER, password: PASS, port: PORT, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of ['schema.sql', 'migration-v31-node.sql', 'migration-v31-resource-tool-events.sql']) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
  await client.query("INSERT INTO node (id,name,tenant_id,status) VALUES ('node-1','node-1',$1,'enrolled')", [TENANT]);
  await client.query('ALTER TABLE task_run ADD COLUMN IF NOT EXISTS assignment_id TEXT');
  await client.query('ALTER TABLE task_run ADD COLUMN IF NOT EXISTS result JSONB');
  // 取消走 applyTaskRunTransition，UPDATE 总会写 v51 的 runtime session 列（即使本次未上报）。
  // 工具事件同步失败会写 v31 的失败标记列。本夹具只用了三份迁移，这两处列要补上，否则不是产品缺列。
  await client.query('ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_session_ref TEXT');
  await client.query('ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_session_status TEXT');
  await client.query('ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_started_at TIMESTAMPTZ');
  await client.query('ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_ended_at TIMESTAMPTZ');
  await client.query(`ALTER TABLE flt_resource_tool_event
    ADD COLUMN IF NOT EXISTS tool_state_sync_failed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS tool_state_sync_error TEXT`);
  await client.query("INSERT INTO runtime_instance (id,node_id,status) VALUES ('dsh-1','node-1','ready')");
  for (const id of ['run-1', 'run-2', 'run-3']) {
    await client.query("INSERT INTO task_run (id,runtime_instance_id,status) VALUES ($1,'dsh-1','RUNNING')", [id]);
  }
  await client.end();
  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

const inject = (options) => app.inject(options);
const started = (overrides = {}) => ({
  eventId: 'tev.run-1.tc1.started', runtimeInstanceId: 'dsh-1', taskRunId: 'run-1', toolCallId: 'tc1',
  toolId: 'mcp__mes__read', runtimeToolName: 'mcp__mes__read', phase: 'STARTED', sequence: 1,
  occurredAt: new Date().toISOString(), ...overrides,
});
const finished = (overrides = {}) => ({
  eventId: 'tev.run-1.tc1.finished', runtimeInstanceId: 'dsh-1', taskRunId: 'run-1', toolCallId: 'tc1',
  toolId: 'mcp__mes__read', runtimeToolName: 'mcp__mes__read', phase: 'FINISHED', resultCode: 'SUCCESS',
  sequence: 2, occurredAt: new Date().toISOString(), ...overrides,
});

test('TC-FLT-01: STARTED → FINISHED 落库，状态 COMPLETED；重复 eventId 幂等', async () => {
  const first = await inject({ method: 'POST', url: '/api/v1/market/dsh/tool-events', headers: { 'x-node': 'node-1' }, payload: started() });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().duplicate, false);
  const second = await inject({ method: 'POST', url: '/api/v1/market/dsh/tool-events', headers: { 'x-node': 'node-1' }, payload: finished() });
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().state.state, 'COMPLETED');
  const duplicate = await inject({ method: 'POST', url: '/api/v1/market/dsh/tool-events', headers: { 'x-node': 'node-1' }, payload: started() });
  assert.equal(duplicate.json().duplicate, true);
  const query = await inject({ method: 'GET', url: '/api/v1/market/dsh/tool-events?taskRunId=run-1', headers: { 'x-principal': 'u.ops' } });
  assert.equal(query.statusCode, 200);
  assert.equal(query.json().state.state, 'COMPLETED');
  assert.equal(query.json().items.length, 2);
});

test('TC-FLT-01: 只有 STARTED（强杀/失联）→ INVOKED_RESULT_UNKNOWN；无事件 → NOT_INVOKED', async () => {
  const onlyStarted = await inject({
    method: 'POST', url: '/api/v1/market/dsh/tool-events', headers: { 'x-node': 'node-1' },
    payload: started({ eventId: 'tev.run-2.tc2.started', taskRunId: 'run-2', toolCallId: 'tc2', sequence: 1 }),
  });
  assert.equal(onlyStarted.statusCode, 200, onlyStarted.body);
  assert.equal(onlyStarted.json().state.state, 'INVOKED_RESULT_UNKNOWN');
  const none = await inject({ method: 'GET', url: '/api/v1/market/dsh/tool-events?taskRunId=run-3', headers: { 'x-principal': 'u.ops' } });
  assert.equal(none.json().state.state, 'NOT_INVOKED', '无 STARTED 才是未调用');
  const unknown = await inject({ method: 'GET', url: '/api/v1/market/dsh/tool-events?taskRunId=run-2', headers: { 'x-principal': 'u.ops' } });
  assert.equal(unknown.json().state.state, 'INVOKED_RESULT_UNKNOWN', '有 STARTED 无 FINISHED 不能当成未调用');
});

test('TC-FLT-01: sequence 缺口返回 gap=true（TOOL_EVENT_GAP 信号）', async () => {
  const gap = await inject({
    method: 'POST', url: '/api/v1/market/dsh/tool-events', headers: { 'x-node': 'node-1' },
    payload: started({ eventId: 'tev.run-2.tc3.started', taskRunId: 'run-2', toolCallId: 'tc3', sequence: 3 }),
  });
  assert.equal(gap.statusCode, 200, gap.body);
  assert.equal(gap.json().gap, true);
});

test('TC-FLT-02: 人工取消必须带 MANUAL/SAFETY_POLICY，并记录发起人+原因', async () => {
  const missing = await inject({ method: 'POST', url: '/api/v1/task-runs/run-1/cancel', headers: { 'x-principal': 'u.ops' }, payload: {} });
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.json().error.code, 'TERMINATION_REASON_NOT_ALLOWED');
  const systemReason = await inject({ method: 'POST', url: '/api/v1/task-runs/run-2/cancel', headers: { 'x-principal': 'u.ops' }, payload: { reason: 'GRANT_REVOKED' } });
  assert.equal(systemReason.statusCode, 400);
  const ok = await inject({ method: 'POST', url: '/api/v1/task-runs/run-1/cancel', headers: { 'x-principal': 'u.ops' }, payload: { reason: 'MANUAL', idempotencyKey: 'idem-1' } });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.deepEqual(ok.json().requestedBy, { type: 'USER', id: 'u.ops' });
  assert.equal(ok.json().reason, 'MANUAL');
  const replay = await inject({ method: 'POST', url: '/api/v1/task-runs/run-1/cancel', headers: { 'x-principal': 'u.ops' }, payload: { reason: 'MANUAL', idempotencyKey: 'idem-1' } });
  assert.equal(replay.json().duplicated, true);
  const rows = await pool.query('SELECT requested_by_type,requested_by_id,reason FROM task_cancel_request WHERE task_run_id=$1', ['run-1']);
  assert.equal(rows.rows.length, 1);
  assert.equal(rows.rows[0].requested_by_id, 'u.ops');
  const audit = await pool.query("SELECT * FROM authz_log WHERE resource='task_run:run-1' AND action='task.cancel'");
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].user_id, 'u.ops');
});

test('TC-FLT-02: 服务身份由认证注入，只允许 SAFETY_POLICY，不接受自报 MANUAL', async () => {
  const serviceManual = await inject({ method: 'POST', url: '/api/v1/task-runs/run-2/cancel', headers: { 'x-service-principal': 'sec' }, payload: { reason: 'MANUAL' } });
  assert.equal(serviceManual.statusCode, 400);
  assert.equal(serviceManual.json().error.code, 'TERMINATION_REASON_NOT_ALLOWED');
  const ok = await inject({ method: 'POST', url: '/api/v1/task-runs/run-2/cancel', headers: { 'x-service-principal': 'sec' }, payload: { reason: 'SAFETY_POLICY', requestedBy: { type: 'SERVICE', id: 'service.sec' } } });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.deepEqual(ok.json().requestedBy, { type: 'SERVICE', id: 'service.sec' });
  const spoof = await inject({ method: 'POST', url: '/api/v1/task-runs/run-2/cancel', headers: { 'x-service-principal': 'sec' }, payload: { reason: 'SAFETY_POLICY', requestedBy: { type: 'USER', id: 'u.mallory' } } });
  assert.equal(spoof.statusCode, 403);
  assert.equal(spoof.json().error.code, 'CANCEL_FORBIDDEN');
});
