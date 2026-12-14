// TC-AUTO-01：派发表硬规则（真实 PostgreSQL）
// 覆盖：dispatchKey 去重（不建第二个 Task）/ TTL + PAUSED 冻结 / 重试分类（仅 NOT_INVOKED、≤3 次）/
//       INVOKED_RESULT_UNKNOWN 永不重试/重放 / 死信不可关闭。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAutomationDispatch, applyPoolState, classifyRetry, syncToolStateForTaskRun } from '../src/automation/dispatch.ts';
import { registerFltToolEvents } from '../src/flt-tool-events.ts';

// 动态端口：并行跑多个测试/多个 agent 时固定 55471 会撞端口；显式设置环境变量时仍以其为准。
let PORT = Number(process.env.TEST_PG_PORT_AUTO_DISPATCH ?? 0);
const freePort = () => new Promise((resolve, reject) => {
  const srv = createServer();
  srv.unref();
  srv.on('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});
const DB = 'mfg_auto_dispatch_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';
const TENANT_B = 'tenant-b';
const RUNTIME = 'dsh.a';

let epg;
let pool;
let app;

const h = { 'x-principal': 'u.auto', 'x-roles': 'automation-operator', 'x-tenant': TENANT };
const hB = { ...h, 'x-tenant': TENANT_B };

async function makeApp(pool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const tenant = String(req.headers['x-tenant'] ?? TENANT);
    const tenantIds = req.headers['x-tenant-ids'] ? String(req.headers['x-tenant-ids']).split(',') : [tenant];
    if (String(req.headers['x-node'] ?? '')) req.auth = { nodeId: 'node.a', tenantId: tenant };
    else if (String(req.headers['x-service'] ?? '')) {
      req.auth = { serviceId: String(req.headers['x-service']), serviceTenantId: tenant, roles: ['automation-operator'] };
    } else req.auth = { userId: 'u.auto', roles: ['automation-operator'], tenantIds, defaultTenantId: tenant };
  });
  registerAutomationDispatch(instance, pool);
  registerFltToolEvents(instance, pool);
  await instance.ready();
  return instance;
}

before(async () => {
  if (!PORT) PORT = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: `.pgdata-test-auto-dispatch-${process.pid}`, user: USER, password: PASS, port: PORT, persistent: false });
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
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ('node.a','auto-dispatch-test',$1,'registered')`, [TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,'node.a','ready',true)`, [RUNTIME]);
  await client.end();
  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

const inject = (opts) => app.inject({ ...opts, headers: { ...h, ...(opts.headers ?? {}) } });

async function create(sub = `sub.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, extra = {}, headers = {}) {
  const payload = {
    subscriptionId: sub,
    subscriptionRevision: 1,
    triggerType: 'SCHEDULE',
    dedupKey: `${sub}:2026-11-13T00:00`,
    bucket: '2026-11-13T00:00',
    fireAt: '2026-11-13T00:00:00Z',
    priority: 'P2',
    runtimeInstanceId: RUNTIME,
    ...extra,
  };
  const res = await inject({ method: 'POST', url: '/api/v1/automation/dispatches', payload, headers });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}

async function dispatch(key) {
  return inject({ method: 'POST', url: `/api/v1/automation/dispatches/${key}/dispatch`, payload: { runtimeInstanceId: RUNTIME } });
}

test('dispatchKey 去重：第二次投递 DUPLICATE，不建第二个 Task', async () => {
  const sub = 'sub.dedup';
  const first = await create(sub);
  assert.equal(first.duplicate, false);
  const second = await create(sub);
  assert.equal(second.duplicate, true);
  assert.equal(second.dispatch.dispatch_key, first.dispatch.dispatch_key);
  const count = await pool.query('SELECT count(*)::int AS n FROM market_trigger_dispatch WHERE dispatch_key=$1', [first.dispatch.dispatch_key]);
  assert.equal(count.rows[0].n, 1);

  const d1 = await dispatch(first.dispatch.dispatch_key);
  assert.equal(d1.statusCode, 200, d1.body);
  const d2 = await dispatch(first.dispatch.dispatch_key);
  assert.equal(d2.statusCode, 200, d2.body);
  const runs = await pool.query('SELECT count(*)::int AS n FROM task_run');
  assert.equal(runs.rows[0].n, 1, '重复触发/重复派发不得建第二个 TaskRun');
});

test('QUEUED 超 TTL → REJECTED(EVT_QUEUE_TTL_EXCEEDED)，不静默丢弃', async () => {
  const { dispatch: d } = await create('sub.ttl');
  await pool.query("UPDATE market_trigger_dispatch SET created_at=now()-interval '20 minutes' WHERE dispatch_key=$1", [d.dispatch_key]);
  const res = await inject({
    method: 'POST', url: '/api/v1/automation/dispatches/ttl-sweep',
    payload: { now: new Date().toISOString(), queueTtlMs: 15 * 60 * 1000 },
  });
  assert.equal(res.statusCode, 200, res.body);
  const row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].status, 'REJECTED');
  assert.equal(row.rows[0].last_error, 'EVT_QUEUE_TTL_EXCEEDED');
});

test('PAUSED 冻结 TTL；恢复 ACTIVE 后按有效时长判断', async () => {
  const { dispatch: d } = await create('sub.paused', { poolId: 'pool.p', poolState: 'PAUSED' });
  await pool.query("UPDATE market_trigger_dispatch SET created_at=now()-interval '40 minutes' WHERE dispatch_key=$1", [d.dispatch_key]);
  const t0 = new Date();
  let res = await inject({
    method: 'POST', url: '/api/v1/automation/dispatches/ttl-sweep',
    payload: { now: t0.toISOString(), queueTtlMs: 15 * 60 * 1000 },
  });
  assert.equal(res.statusCode, 200, res.body);
  let row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].status, 'QUEUED', 'PAUSED 冻结时不得因 TTL 拒绝');
  assert.ok(row.rows[0].ttl_paused_at);

  const t1 = new Date(t0.getTime() + 10 * 60 * 1000);
  await applyPoolState(pool, { poolId: 'pool.p', state: 'ACTIVE', tenantId: TENANT, at: t1 });
  res = await inject({
    method: 'POST', url: '/api/v1/automation/dispatches/ttl-sweep',
    payload: { now: t1.toISOString(), queueTtlMs: 15 * 60 * 1000 },
  });
  assert.equal(res.statusCode, 200, res.body);
  row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].status, 'REJECTED');
  assert.equal(row.rows[0].last_error, 'EVT_QUEUE_TTL_EXCEEDED');
});

test('重试：仅工具未执行可重试；同 dispatchKey/attemptNo+1 + 新 TaskRun', async () => {
  const { dispatch: d } = await create('sub.retry.ok');
  await dispatch(d.dispatch_key);
  await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', tool_state='NOT_INVOKED', last_error='EVT_DISPATCH_FAILED' WHERE dispatch_key=$1", [d.dispatch_key]);
  const before = await pool.query('SELECT count(*)::int AS n FROM task_run');
  const res = await inject({
    method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`,
    payload: { runtimeInstanceId: RUNTIME },
  });
  assert.equal(res.statusCode, 200, res.body);
  const out = res.json();
  assert.equal(out.attemptNo, 2);
  assert.equal(out.dispatch.dispatch_key, d.dispatch_key);
  const runs = await pool.query('SELECT count(*)::int AS n FROM task_run');
  assert.equal(runs.rows[0].n, before.rows[0].n + 1, '每次重试必须新建 TaskRun');
  const attempts = await pool.query('SELECT * FROM market_dispatch_attempt WHERE dispatch_key=$1 ORDER BY attempt_no', [d.dispatch_key]);
  assert.equal(attempts.rows.length, 2);
  assert.equal(attempts.rows[1].run_kind, 'RETRY');
});

test('重试分类：INVOKED / INVOKED_RESULT_UNKNOWN / 达到上限均不可重试', async () => {
  for (const [name, fields, code] of [
    ['invoked', { tool_state: 'INVOKED', last_error: 'EVT_RUN_FAILED' }, 'DISPATCH_TOOL_INVOKED'],
    ['unknown', { tool_state: 'INVOKED_RESULT_UNKNOWN', result_verification: 'UNKNOWN', last_error: 'EVT_RESULT_UNVERIFIED' }, 'DISPATCH_RESULT_UNVERIFIED'],
    ['limit', { tool_state: 'NOT_INVOKED', attempt_no: 4, last_error: 'EVT_DISPATCH_FAILED' }, 'DISPATCH_RETRY_LIMIT'],
  ]) {
    const { dispatch: d } = await create(`sub.retry.${name}`);
    await pool.query(
      `UPDATE market_trigger_dispatch SET status='REJECTED', attempt_no=$2, tool_state=$3, result_verification=$4, last_error=$5
        WHERE dispatch_key=$1`,
      [d.dispatch_key, fields.attempt_no ?? 1, fields.tool_state, fields.result_verification ?? 'NOT_VERIFIED', fields.last_error],
    );
    const res = await inject({
      method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`,
      payload: { runtimeInstanceId: RUNTIME },
    });
    assert.equal(res.statusCode, 409, `${name}: ${res.body}`);
    assert.equal(res.json().error, code, name);
    const row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
    assert.ok(row.rows[0].dead_letter_id, `${name} 应进死信`);
  }
});

test('结果待核实（INVOKED_RESULT_UNKNOWN）永不重试、永不重放', async () => {
  const { dispatch: d } = await create('sub.unknown');
  await pool.query(
    `UPDATE market_trigger_dispatch SET status='REJECTED', attempt_no=2,
       tool_state='INVOKED_RESULT_UNKNOWN', result_verification='UNKNOWN',
       dead_letter_id='dl_unknown', dead_letter_reason='INVOKED_RESULT_UNKNOWN', dead_letter_at=now()
     WHERE dispatch_key=$1`,
    [d.dispatch_key],
  );
  const retry = await inject({
    method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`,
    payload: { runtimeInstanceId: RUNTIME },
  });
  assert.equal(retry.statusCode, 409);
  assert.equal(retry.json().error, 'DISPATCH_RESULT_UNVERIFIED');
  const replay = await inject({
    method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/replay`,
    payload: { runtimeInstanceId: RUNTIME, reason: '人工核实后重放' },
  });
  assert.equal(replay.statusCode, 409);
  assert.equal(replay.json().error, 'DISPATCH_RESULT_UNVERIFIED');
});

test('死信不可关闭；仅可重放（非结果待核实）', async () => {
  const { dispatch: d } = await create('sub.replay');
  await pool.query(
    `UPDATE market_trigger_dispatch SET status='REJECTED', attempt_no=1, tool_state='NOT_INVOKED',
       dead_letter_id='dl_replay', dead_letter_reason='RETRY_EXHAUSTED', dead_letter_at=now()
     WHERE dispatch_key=$1`,
    [d.dispatch_key],
  );
  const close = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/dead-letter/close` });
  assert.equal(close.statusCode, 409);
  assert.equal(close.json().error, 'DEAD_LETTER_NOT_CLOSABLE');
  const replay = await inject({
    method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/replay`,
    payload: { runtimeInstanceId: RUNTIME, reason: '人工核实后重放' },
  });
  assert.equal(replay.statusCode, 200, replay.body);
  const out = replay.json();
  assert.equal(out.attemptNo, 2);
  const row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.ok(row.rows[0].dead_letter_replayed_at);
  assert.equal(row.rows[0].status, 'QUEUED');
});

test('纯函数分类表可独立复用', () => {
  assert.equal(classifyRetry({ status: 'REJECTED', tool_state: 'NOT_INVOKED', attempt_no: 1 }).allowed, true);
  assert.equal(classifyRetry({ status: 'REJECTED', tool_state: 'INVOKED', attempt_no: 1 }).allowed, false);
  assert.equal(classifyRetry({ status: 'REJECTED', tool_state: 'INVOKED_RESULT_UNKNOWN', result_verification: 'UNKNOWN', attempt_no: 1 }).code, 'DISPATCH_RESULT_UNVERIFIED');
});

// TC-FLT-01 → TC-AUTO-01：FLT 工具事件入库后自动更新 AUTO 派发表
async function toolEvent(runId, payload) {
  return inject({
    method: 'POST', url: '/api/v1/market/dsh/tool-events', headers: { 'x-node': 'node.a' },
    payload: { runtimeInstanceId: RUNTIME, taskRunId: runId, occurredAt: new Date().toISOString(), ...payload },
  });
}

test('AUTO 接线：STARTED 无 FINISHED → INVOKED_RESULT_UNKNOWN，重试 409 且进死信', async () => {
  const { dispatch: d } = await create('sub.flt.unknown');
  const dr = await dispatch(d.dispatch_key);
  assert.equal(dr.statusCode, 200, dr.body);
  const runId = dr.json().runId;
  const ev = await toolEvent(runId, {
    eventId: `evt.${runId}.tc.started`, toolCallId: 'tc', toolId: 'pwsh', phase: 'STARTED', sequence: 1,
  });
  assert.equal(ev.statusCode, 200, ev.body);
  const row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tool_state, 'INVOKED_RESULT_UNKNOWN');
  assert.equal(row.rows[0].result_verification, 'UNKNOWN');
  assert.equal(row.rows[0].dead_letter_id, null, '运行中的 STARTED 不得提前死信');
  await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', last_error='EVT_RUN_FAILED' WHERE dispatch_key=$1", [d.dispatch_key]);
  const retry = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`, payload: { runtimeInstanceId: RUNTIME } });
  assert.equal(retry.statusCode, 409, retry.body);
  assert.equal(retry.json().error, 'DISPATCH_RESULT_UNVERIFIED');
  const after = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.ok(after.rows[0].dead_letter_id, 'UNKNOWN 必须进死信、永不重试');
});

test('AUTO 接线：STARTED+FINISHED → INVOKED，重试 409 DISPATCH_TOOL_INVOKED', async () => {
  const { dispatch: d } = await create('sub.flt.invoked');
  const dr = await dispatch(d.dispatch_key);
  const runId = dr.json().runId;
  assert.equal((await toolEvent(runId, {
    eventId: `evt.${runId}.tc.started`, toolCallId: 'tc', toolId: 'pwsh', phase: 'STARTED', sequence: 1,
  })).statusCode, 200);
  assert.equal((await toolEvent(runId, {
    eventId: `evt.${runId}.tc.finished`, toolCallId: 'tc', toolId: 'pwsh', phase: 'FINISHED', resultCode: 'FAILED', sequence: 2,
  })).statusCode, 200);
  const row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tool_state, 'INVOKED', 'COMPLETED/FAILED 映射为 INVOKED');
  await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', last_error='EVT_RUN_FAILED' WHERE dispatch_key=$1", [d.dispatch_key]);
  const retry = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`, payload: { runtimeInstanceId: RUNTIME } });
  assert.equal(retry.statusCode, 409, retry.body);
  assert.equal(retry.json().error, 'DISPATCH_TOOL_INVOKED');
});

test('AUTO 接线：无工具事件保持 NOT_INVOKED，可重试', async () => {
  const { dispatch: d } = await create('sub.flt.notinvoked');
  const dr = await dispatch(d.dispatch_key);
  assert.equal(dr.statusCode, 200);
  const row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tool_state, 'NOT_INVOKED');
  await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', last_error='EVT_DISPATCH_FAILED' WHERE dispatch_key=$1", [d.dispatch_key]);
  const retry = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`, payload: { runtimeInstanceId: RUNTIME } });
  assert.equal(retry.statusCode, 200, retry.body);
});

test('租户隔离：跨租户调用变更端点被拒（404），不泄露/不修改', async () => {
  const { dispatch: d } = await create('sub.tenant.isolation');
  assert.equal((await dispatch(d.dispatch_key)).statusCode, 200);
  const before = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);

  for (const [method, url, payload] of [
    ['POST', `/api/v1/automation/dispatches/${d.dispatch_key}/dispatch`, { runtimeInstanceId: RUNTIME }],
    ['POST', `/api/v1/automation/dispatches/${d.dispatch_key}/retry`, { runtimeInstanceId: RUNTIME }],
    ['POST', `/api/v1/automation/dispatches/${d.dispatch_key}/replay`, { runtimeInstanceId: RUNTIME }],
    ['POST', `/api/v1/automation/dispatches/${d.dispatch_key}/tool-state`, { toolState: 'INVOKED_RESULT_UNKNOWN' }],
  ]) {
    const res = await inject({ method, url, payload, headers: hB });
    assert.equal(res.statusCode, 404, `${url}: ${res.body}`);
    assert.equal(res.json().error, 'DISPATCH_NOT_FOUND');
  }
  const after = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.deepEqual(after.rows[0], before.rows[0], '跨租户调用不得修改记录');
});

test('租户隔离：tenantId 不能由请求体自报；create 使用 auth 租户', async () => {
  const { dispatch: d } = await create('sub.tenant.self-report', { tenantId: TENANT_B });
  const row = await pool.query('SELECT tenant_id FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tenant_id, TENANT, '请求体 tenantId 必须被忽略');
});

test('ttl-sweep 只扫描本租户', async () => {
  const a = await create('sub.ttl.own');
  const b = await create('sub.ttl.other', {}, hB);
  await pool.query("UPDATE market_trigger_dispatch SET created_at=now()-interval '20 minutes' WHERE dispatch_key = ANY($1)", [[a.dispatch.dispatch_key, b.dispatch.dispatch_key]]);
  const res = await inject({
    method: 'POST', url: '/api/v1/automation/dispatches/ttl-sweep',
    payload: { now: new Date().toISOString(), queueTtlMs: 15 * 60 * 1000 },
  });
  assert.equal(res.statusCode, 200, res.body);
  const rows = await pool.query('SELECT dispatch_key,tenant_id,status FROM market_trigger_dispatch WHERE dispatch_key = ANY($1) ORDER BY tenant_id', [[a.dispatch.dispatch_key, b.dispatch.dispatch_key]]);
  const aRow = rows.rows.find((r) => r.tenant_id === TENANT);
  const bRow = rows.rows.find((r) => r.tenant_id === TENANT_B);
  assert.equal(aRow.status, 'REJECTED');
  assert.equal(bRow.status, 'QUEUED', 'A 租户 sweep 不得处理 B 租户');
});

// ---- D-14 / G1–G3 / SEC S2–S8（2026-11-13 AUTO 追加） ----
const outboxOf = async (dispatchKey, eventType) => (await pool.query(
  'SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type=$2 ORDER BY available_at, id', [dispatchKey, eventType],
)).rows.map((r) => r.payload);

async function setTool(key, toolState, extra = {}, headers = {}) {
  return inject({ method: 'POST', url: `/api/v1/automation/dispatches/${key}/tool-state`, payload: { toolState, reason: '人工核对 FLT 回执', ...extra }, headers });
}

test('G1：HTTP /tool-state 只进不退，回退 409 TOOL_STATE_REGRESSION，记录不变', async () => {
  const { dispatch: d } = await create('sub.mono.http');
  assert.equal((await dispatch(d.dispatch_key)).statusCode, 200);
  const up = await setTool(d.dispatch_key, 'INVOKED');
  assert.equal(up.statusCode, 200, up.body);
  assert.equal(up.json().applied, true);
  for (const back of ['NOT_INVOKED', 'INVOKED_RESULT_UNKNOWN']) {
    const res = await setTool(d.dispatch_key, back);
    assert.equal(res.statusCode, 409, res.body);
    assert.equal(res.json().error, 'TOOL_STATE_REGRESSION');
    assert.equal(res.json().current, 'INVOKED');
  }
  const same = await setTool(d.dispatch_key, 'INVOKED');
  assert.equal(same.statusCode, 200);
  assert.equal(same.json().reason, 'NO_CHANGE');
  const row = await pool.query('SELECT tool_state FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tool_state, 'INVOKED');
  const audits = await outboxOf(d.dispatch_key, 'automation.dispatch.tool_state_set');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].reason, '人工核对 FLT 回执');
  assert.equal(audits[0].from, 'NOT_INVOKED');
  assert.equal(audits[0].to, 'INVOKED');
});

test('S3：人工 /tool-state 与 /replay 缺理由 400 REASON_REQUIRED', async () => {
  const { dispatch: d } = await create('sub.reason');
  const t = await setTool(d.dispatch_key, 'INVOKED', { reason: '  ' });
  assert.equal(t.statusCode, 400, t.body);
  assert.equal(t.json().error, 'REASON_REQUIRED');
  await pool.query(
    `UPDATE market_trigger_dispatch SET status='REJECTED', attempt_no=1, tool_state='NOT_INVOKED',
       dead_letter_id='dl_reason', dead_letter_reason='RETRY_EXHAUSTED', dead_letter_at=now() WHERE dispatch_key=$1`, [d.dispatch_key]);
  const r = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/replay`, payload: { runtimeInstanceId: RUNTIME } });
  assert.equal(r.statusCode, 400, r.body);
  assert.equal(r.json().error, 'REASON_REQUIRED');
  const row = await pool.query('SELECT tool_state, dead_letter_replayed_at FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tool_state, 'NOT_INVOKED');
  assert.equal(row.rows[0].dead_letter_replayed_at, null);
  const ok = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/replay`, payload: { runtimeInstanceId: RUNTIME, reason: '修复依赖后重放' } });
  assert.equal(ok.statusCode, 200, ok.body);
  const audits = await outboxOf(d.dispatch_key, 'automation.dispatch.dead_letter_replayed');
  assert.equal(audits.at(-1).reason, '修复依赖后重放');
  assert.equal(audits.at(-1).actor, 'u.auto');
});

test('G2：进程内 syncToolStateForTaskRun 返回值契约 + 审计', async () => {
  const { dispatch: d } = await create('sub.mono.sync');
  const runId = (await dispatch(d.dispatch_key)).json().runId;
  const up1 = await syncToolStateForTaskRun(pool, runId, 'INVOKED_RESULT_UNKNOWN', TENANT, { eventId: 'evt.s1' });
  assert.deepEqual(up1, { applied: true, from: 'NOT_INVOKED', to: 'INVOKED_RESULT_UNKNOWN', dispatchKey: d.dispatch_key });
  const up2 = await syncToolStateForTaskRun(pool, runId, 'COMPLETED', TENANT, { eventId: 'evt.s2' });
  assert.deepEqual(up2, { applied: true, from: 'INVOKED_RESULT_UNKNOWN', to: 'INVOKED', dispatchKey: d.dispatch_key }, 'UNKNOWN→INVOKED 允许');
  const same = await syncToolStateForTaskRun(pool, runId, 'FAILED', TENANT, { eventId: 'evt.s3' });
  assert.deepEqual(same, { applied: false, reason: 'NO_CHANGE', dispatchKey: d.dispatch_key, current: 'INVOKED' });
  for (const [state, ev] of [['NOT_INVOKED', 'evt.s4'], ['INVOKED_RESULT_UNKNOWN', 'evt.s5']]) {
    const back = await syncToolStateForTaskRun(pool, runId, state, TENANT, { eventId: ev });
    assert.deepEqual(back, { applied: false, reason: 'TOOL_STATE_REGRESSION', dispatchKey: d.dispatch_key, current: 'INVOKED', attempted: state });
  }
  assert.equal(await syncToolStateForTaskRun(pool, runId, 'COMPLETED', TENANT_B), null, 'tenant 不符 → null');
  assert.equal(await syncToolStateForTaskRun(pool, 'run.missing', 'COMPLETED', TENANT), null, '记录不存在 → null');
  const row = await pool.query('SELECT tool_state FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tool_state, 'INVOKED');
  const attempt = await pool.query('SELECT tool_state FROM market_dispatch_attempt WHERE dispatch_key=$1 ORDER BY attempt_no DESC LIMIT 1', [d.dispatch_key]);
  assert.equal(attempt.rows[0].tool_state, 'INVOKED');
  const audits = await outboxOf(d.dispatch_key, 'automation.dispatch.tool_state_synced');
  assert.deepEqual(audits.map((a) => [a.eventId, a.result]), [
    ['evt.s1', 'APPLIED'], ['evt.s2', 'APPLIED'], ['evt.s4', 'REJECTED_REGRESSION'], ['evt.s5', 'REJECTED_REGRESSION'],
  ]);
});

test('G2：并发同步也不回退（带条件 UPDATE）', async () => {
  const { dispatch: d } = await create('sub.mono.concurrent');
  const runId = (await dispatch(d.dispatch_key)).json().runId;
  const states = ['COMPLETED', 'NOT_INVOKED', 'INVOKED_RESULT_UNKNOWN', 'NOT_INVOKED', 'FAILED', 'INVOKED_RESULT_UNKNOWN'];
  await Promise.all(states.map((s, i) => syncToolStateForTaskRun(pool, runId, s, TENANT, { eventId: `evt.c${i}` })));
  const row = await pool.query('SELECT tool_state FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tool_state, 'INVOKED');
});

test('G2：乱序事件（新调用只有 FINISHED）不把 INVOKED 改回可重试', async () => {
  const { dispatch: d } = await create('sub.mono.ooo');
  const runId = (await dispatch(d.dispatch_key)).json().runId;
  const t = Date.now();
  const at = (s) => new Date(t + s * 1000).toISOString();
  assert.equal((await toolEvent(runId, { eventId: `evt.${runId}.a.s`, toolCallId: 'a', toolId: 'pwsh', phase: 'STARTED', sequence: 1, occurredAt: at(1) })).statusCode, 200);
  assert.equal((await toolEvent(runId, { eventId: `evt.${runId}.a.f`, toolCallId: 'a', toolId: 'pwsh', phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 2, occurredAt: at(2) })).statusCode, 200);
  const beforeB = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  // 调用 b 的 FINISHED 先于 STARTED 到达：FLT 推导为 NOT_INVOKED；FLT 已在源头不再下发（shouldSyncDerivedState），派发不得被改写
  const ev = await toolEvent(runId, { eventId: `evt.${runId}.b.f`, toolCallId: 'b', toolId: 'pwsh', phase: 'FINISHED', resultCode: 'FAILED', sequence: 4, occurredAt: at(4) });
  assert.equal(ev.statusCode, 200, ev.body);
  assert.equal(ev.json().state.state, 'NOT_INVOKED', '前提：FLT 推导出 NOT_INVOKED');
  const row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [d.dispatch_key]);
  assert.equal(row.rows[0].tool_state, 'INVOKED');
  assert.deepEqual(row.rows[0], beforeB.rows[0], '源头不下发：b 事件后派发记录（含 updated_at）不得被改写');
  const audits = await outboxOf(d.dispatch_key, 'automation.dispatch.tool_state_synced');
  assert.deepEqual(audits.map((a) => [a.result, a.from, a.to]), [
    ['APPLIED', 'NOT_INVOKED', 'INVOKED_RESULT_UNKNOWN'],
    ['APPLIED', 'INVOKED_RESULT_UNKNOWN', 'INVOKED'],
  ], 'FLT 路径只下发 a 调用的两次推进；b 的 NOT_INVOKED 未下发，故无 REJECTED_REGRESSION 审计（回退被拒审计由进程内 G2 用例覆盖）');
  await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', last_error='EVT_RUN_FAILED' WHERE dispatch_key=$1", [d.dispatch_key]);
  const retry = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`, payload: { runtimeInstanceId: RUNTIME } });
  assert.equal(retry.statusCode, 409, retry.body);
  assert.equal(retry.json().error, 'DISPATCH_TOOL_INVOKED', 'INVOKED 后重试仍 409');
});

test('G3：同步内部出错写 tool_state_sync_failed 并抛异常；审计也失败时抛 AUDIT_FAILED', async () => {
  const broken = { connect: async () => ({ query: async () => { throw new Error('db down'); }, release() {} }), query: (...a) => pool.query(...a) };
  await assert.rejects(syncToolStateForTaskRun(broken, 'run.g3', 'COMPLETED', TENANT, { eventId: 'evt.g3' }), (e) => e.code === 'TOOL_STATE_SYNC_FAILED');
  const failed = await outboxOf('task_run:run.g3', 'automation.dispatch.tool_state_sync_failed');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].eventId, 'evt.g3');
  const worse = { ...broken, query: async () => { throw new Error('outbox down'); } };
  await assert.rejects(syncToolStateForTaskRun(worse, 'run.g3b', 'COMPLETED', TENANT), (e) => e.code === 'TOOL_STATE_SYNC_AUDIT_FAILED');
});

test('S2：?tenantId= 合法选择器生效；非成员租户 403 TENANT_ACCESS_DENIED 并写 authz_log', async () => {
  const multi = { 'x-tenant': TENANT, 'x-tenant-ids': `${TENANT},${TENANT_B}` };
  const res = await inject({
    method: 'POST', url: `/api/v1/automation/dispatches?tenantId=${TENANT_B}`, headers: multi,
    payload: { subscriptionId: 'sub.selector', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 'sel:1', bucket: 'b1' },
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().dispatch.tenant_id, TENANT_B);
  const list = await inject({ method: 'GET', url: `/api/v1/automation/dispatches?tenantId=${TENANT_B}`, headers: multi });
  assert.equal(list.statusCode, 200);
  assert.ok(list.json().every((r) => r.tenant_id === TENANT_B));
  const bad = await inject({ method: 'POST', url: '/api/v1/automation/dispatches/ttl-sweep?tenantId=tenant-z', payload: {} });
  assert.equal(bad.statusCode, 403, bad.body);
  assert.equal(bad.json().error, 'TENANT_ACCESS_DENIED');
  const log = await pool.query("SELECT * FROM authz_log WHERE action='auto.dispatch.ttl-sweep' AND allowed=false ORDER BY id DESC LIMIT 1");
  assert.ok(log.rows[0]);
  assert.equal(log.rows[0].user_id, 'u.auto');
  const scope = JSON.parse(log.rows[0].data_scope);
  assert.equal(scope.decision, 'DENY');
  assert.equal(scope.reason, 'TENANT_MISMATCH');
  assert.equal(scope.requestedTenant, 'tenant-z');
});

test('S7：同一 dispatchKey 在不同租户可共存，互不影响', async () => {
  const key = `dk_shared_${Date.now()}`;
  const a = await create('sub.shared', { dispatchKey: key });
  const b = await create('sub.shared', { dispatchKey: key }, hB);
  assert.equal(a.duplicate, false);
  assert.equal(b.duplicate, false, '不同租户同 key 不再 409');
  assert.equal((await create('sub.shared', { dispatchKey: key }, hB)).duplicate, true, '同租户仍去重');
  assert.equal((await dispatch(key)).statusCode, 200);
  const db = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${key}/dispatch`, payload: { runtimeInstanceId: RUNTIME }, headers: hB });
  assert.equal(db.statusCode, 200, db.body);
  const rows = await pool.query('SELECT tenant_id, status FROM market_trigger_dispatch WHERE dispatch_key=$1 ORDER BY tenant_id', [key]);
  assert.deepEqual(rows.rows.map((r) => r.tenant_id), [TENANT, TENANT_B]);
  const attempts = await pool.query('SELECT tenant_id FROM market_dispatch_attempt WHERE dispatch_key=$1 ORDER BY tenant_id', [key]);
  assert.deepEqual(attempts.rows.map((r) => r.tenant_id), [TENANT, TENANT_B]);
});

test('S8：路径寻址跨租户 404 且写 authz_log（DENY / TENANT_MISMATCH）', async () => {
  const { dispatch: d } = await create('sub.tenant.authzlog');
  const res = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`, payload: { runtimeInstanceId: RUNTIME }, headers: hB });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error, 'DISPATCH_NOT_FOUND');
  const log = await pool.query('SELECT * FROM authz_log WHERE resource=$1 AND allowed=false', [`automation_dispatch:${d.dispatch_key}`]);
  assert.equal(log.rows.length, 1);
  assert.equal(log.rows[0].action, 'auto.dispatch.retry');
  const scope = JSON.parse(log.rows[0].data_scope);
  assert.equal(scope.reason, 'TENANT_MISMATCH');
  assert.equal(scope.callerTenant, TENANT_B);
  assert.deepEqual(scope.actualTenants, [TENANT]);
  const missing = await inject({ method: 'POST', url: '/api/v1/automation/dispatches/dk_never_exists/retry', payload: { runtimeInstanceId: RUNTIME }, headers: hB });
  assert.equal(missing.statusCode, 404);
  const none = await pool.query("SELECT count(*)::int AS n FROM authz_log WHERE resource='automation_dispatch:dk_never_exists'");
  assert.equal(none.rows[0].n, 0, '真不存在的对象不记跨租户拒绝');
});

test('S5：服务身份与节点证书调用人工端点 403 AUTOMATION_HUMAN_ONLY', async () => {
  const { dispatch: d } = await create('sub.human.only');
  for (const headers of [{ 'x-service': 'svc.scheduler' }, { 'x-node': 'node.a' }]) {
    const res = await inject({ method: 'POST', url: `/api/v1/automation/dispatches/${d.dispatch_key}/retry`, payload: { runtimeInstanceId: RUNTIME }, headers });
    assert.equal(res.statusCode, 403, res.body);
    assert.equal(res.json().error, 'AUTOMATION_HUMAN_ONLY');
  }
});

// ---- S4（li 2026-11-13 确认）：一期 admin 在 AUTO 端点也只限本租户，无跨租户运维通道 ----
async function startAdminApp() {
  const adminApp = Fastify({ logger: false });
  adminApp.addHook('onRequest', async (req) => {
    req.auth = { userId: 'u.admin', roles: ['admin'], tenantIds: [TENANT], defaultTenantId: TENANT };
  });
  registerAutomationDispatch(adminApp, pool);
  await adminApp.listen({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${adminApp.server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: res.status, json, text };
  };
  return { adminApp, call };
}

test('S4：admin 对别租户 dispatch 调列表/dispatch/retry/replay/tool-state → 不可见或 404 DISPATCH_NOT_FOUND，不改记录，写 authz_log', async () => {
  const { adminApp, call } = await startAdminApp();
  try {
    const { dispatch: other } = await create('sub.s4.other', {}, hB);
    await pool.query(
      `UPDATE market_trigger_dispatch SET status='REJECTED', attempt_no=1, tool_state='NOT_INVOKED', last_error='EVT_DISPATCH_FAILED',
         dead_letter_id='dl_s4', dead_letter_reason='RETRY_EXHAUSTED', dead_letter_at=now() WHERE dispatch_key=$1 AND tenant_id=$2`,
      [other.dispatch_key, TENANT_B],
    );
    const before = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [other.dispatch_key, TENANT_B]);

    const list = await call('GET', '/api/v1/automation/dispatches');
    assert.equal(list.status, 200, list.text);
    assert.ok(list.json.length > 0, '前提：admin 本租户列表非空');
    assert.ok(list.json.every((r) => r.tenant_id === TENANT), 'admin 列表只含本租户');
    assert.ok(!list.json.some((r) => r.dispatch_key === other.dispatch_key));

    for (const [op, body] of [
      ['dispatch', { runtimeInstanceId: RUNTIME }],
      ['retry', { runtimeInstanceId: RUNTIME }],
      ['replay', { runtimeInstanceId: RUNTIME, reason: 'admin 跨租户尝试' }],
      ['tool-state', { toolState: 'INVOKED', reason: 'admin 跨租户尝试' }],
    ]) {
      const res = await call('POST', `/api/v1/automation/dispatches/${other.dispatch_key}/${op}`, body);
      assert.equal(res.status, 404, `${op}: ${res.text}`);
      assert.equal(res.json.error, 'DISPATCH_NOT_FOUND', op);
    }
    const after = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [other.dispatch_key, TENANT_B]);
    assert.deepEqual(after.rows[0], before.rows[0], 'admin 跨租户调用不得改动别租户记录');
    const logs = await pool.query(
      'SELECT action, data_scope FROM authz_log WHERE user_id=$1 AND resource=$2 AND allowed=false ORDER BY id',
      ['u.admin', `automation_dispatch:${other.dispatch_key}`],
    );
    assert.deepEqual(logs.rows.map((r) => r.action), ['auto.dispatch.dispatch', 'auto.dispatch.retry', 'auto.dispatch.replay', 'auto.dispatch.tool-state']);
    for (const r of logs.rows) {
      const scope = JSON.parse(r.data_scope);
      assert.equal(scope.decision, 'DENY');
      assert.equal(scope.reason, 'TENANT_MISMATCH');
      assert.equal(scope.callerTenant, TENANT);
      assert.deepEqual(scope.actualTenants, [TENANT_B]);
    }
  } finally {
    await adminApp.close();
  }
});

test('S4：admin 带 ?tenantId=别租户 列表/创建 → 403 TENANT_ACCESS_DENIED 并写 authz_log', async () => {
  const { adminApp, call } = await startAdminApp();
  try {
    const list = await call('GET', `/api/v1/automation/dispatches?tenantId=${TENANT_B}`);
    assert.equal(list.status, 403, list.text);
    assert.equal(list.json.error, 'TENANT_ACCESS_DENIED');
    const created = await call('POST', `/api/v1/automation/dispatches?tenantId=${TENANT_B}`, {
      subscriptionId: 'sub.s4.selector', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 's4:1', bucket: 'b1',
    });
    assert.equal(created.status, 403, created.text);
    assert.equal(created.json.error, 'TENANT_ACCESS_DENIED');
    const leaked = await pool.query("SELECT count(*)::int AS n FROM market_trigger_dispatch WHERE subscription_id='sub.s4.selector'");
    assert.equal(leaked.rows[0].n, 0, '被拒的创建不得落库');
    const logs = await pool.query(
      "SELECT action, resource, data_scope FROM authz_log WHERE user_id='u.admin' AND resource='automation_dispatch:*' AND allowed=false ORDER BY id",
    );
    assert.deepEqual(logs.rows.map((r) => r.action), ['auto.dispatch.list', 'auto.dispatch.create']);
    for (const r of logs.rows) {
      const scope = JSON.parse(r.data_scope);
      assert.equal(scope.decision, 'DENY');
      assert.equal(scope.reason, 'TENANT_MISMATCH');
      assert.equal(scope.requestedTenant, TENANT_B);
      assert.deepEqual(scope.memberTenants, [TENANT]);
    }
  } finally {
    await adminApp.close();
  }
});

test('S4：admin 访问本租户正例仍通过（创建/显式 ?tenantId=本租户/dispatch/tool-state/列表）', async () => {
  const { adminApp, call } = await startAdminApp();
  try {
    const created = await call('POST', `/api/v1/automation/dispatches?tenantId=${TENANT}`, {
      subscriptionId: 'sub.s4.own', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 's4own:1', bucket: 'b1',
    });
    assert.equal(created.status, 200, created.text);
    const key = created.json.dispatch.dispatch_key;
    assert.equal(created.json.dispatch.tenant_id, TENANT);
    const d = await call('POST', `/api/v1/automation/dispatches/${key}/dispatch`, { runtimeInstanceId: RUNTIME });
    assert.equal(d.status, 200, d.text);
    const t = await call('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'INVOKED', reason: 'admin 本租户核对' });
    assert.equal(t.status, 200, t.text);
    assert.equal(t.json.applied, true);
    const list = await call('GET', '/api/v1/automation/dispatches');
    assert.equal(list.status, 200);
    assert.ok(list.json.some((r) => r.dispatch_key === key && r.tool_state === 'INVOKED'));
    const audits = await outboxOf(key, 'automation.dispatch.tool_state_set');
    assert.equal(audits.at(-1).actor, 'u.admin');
    const denials = await pool.query("SELECT count(*)::int AS n FROM authz_log WHERE resource=$1 AND allowed=false", [`automation_dispatch:${key}`]);
    assert.equal(denials.rows[0].n, 0, '本租户正例不得产生拒绝记录');
  } finally {
    await adminApp.close();
  }
});

// ---- TC-AUTO-02（2026-11-13）：HTTP 回退审计、FLT 端到端不回退、shouldSyncDerivedState、admin 本租户 retry/replay ----
/** 真实 HTTP（listen 0 动态端口）；x-node 头走节点证书身份（FLT 事件入口），否则为本租户 automation-operator。 */
async function startListenApp(db = pool) {
  const srv = Fastify({ logger: false });
  srv.addHook('onRequest', async (req) => {
    req.auth = String(req.headers['x-node'] ?? '')
      ? { nodeId: 'node.a', tenantId: TENANT }
      : { userId: 'u.tc02', roles: ['automation-operator'], tenantIds: [TENANT], defaultTenantId: TENANT };
  });
  registerAutomationDispatch(srv, db);
  registerFltToolEvents(srv, db);
  await srv.listen({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: res.status, json, text };
  };
  return { srv, call };
}

test('TC-AUTO-02(a)：HTTP /tool-state 回退 409 响应不变，并写 REJECTED_REGRESSION 审计（口径同进程内，含 actor/reason）', async () => {
  const { srv, call } = await startListenApp();
  try {
    const c = await call('POST', '/api/v1/automation/dispatches', { subscriptionId: 'sub.tc02.a', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 'tc02a:1', bucket: 'b1' });
    assert.equal(c.status, 200, c.text);
    const key = c.json.dispatch.dispatch_key;
    const d = await call('POST', `/api/v1/automation/dispatches/${key}/dispatch`, { runtimeInstanceId: RUNTIME });
    assert.equal(d.status, 200, d.text);
    const runId = d.json.runId;
    assert.equal((await call('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'INVOKED', reason: '核对回执' })).status, 200);
    const before = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [key, TENANT]);
    const res = await call('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'NOT_INVOKED', reason: '误操作回退' });
    assert.equal(res.status, 409, res.text);
    assert.deepEqual(Object.keys(res.json).sort(), ['attempted', 'current', 'error', 'message']);
    assert.equal(res.json.error, 'TOOL_STATE_REGRESSION');
    assert.equal(res.json.current, 'INVOKED');
    assert.equal(res.json.attempted, 'NOT_INVOKED');
    const after = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [key, TENANT]);
    assert.deepEqual(after.rows[0], before.rows[0], '回退被拒不得改派发记录');
    const audits = await outboxOf(key, 'automation.dispatch.tool_state_synced');
    assert.equal(audits.length, 1);
    const a = audits[0];
    assert.equal(a.result, 'REJECTED_REGRESSION');
    assert.equal(a.from, 'INVOKED');
    assert.equal(a.to, 'NOT_INVOKED');
    assert.equal(a.source, 'MANUAL');
    assert.equal(a.actor, 'u.tc02');
    assert.equal(a.reason, '误操作回退');
    assert.equal(a.eventId, null);
    assert.equal(a.taskRunId, runId);
    assert.equal(a.tenantId, TENANT);
    assert.equal(a.dispatchKey, key);
    // 与进程内 sync 的回退审计字段口径一致：HTTP 审计字段 = sync 审计字段 + actor + reason
    const { dispatch: d2 } = await create('sub.tc02.a.shape');
    const run2 = (await dispatch(d2.dispatch_key)).json().runId;
    await syncToolStateForTaskRun(pool, run2, 'COMPLETED', TENANT, { eventId: 'evt.tc02.shape.1' });
    const back = await syncToolStateForTaskRun(pool, run2, 'NOT_INVOKED', TENANT, { eventId: 'evt.tc02.shape.2' });
    assert.equal(back.reason, 'TOOL_STATE_REGRESSION');
    const syncAudit = (await outboxOf(d2.dispatch_key, 'automation.dispatch.tool_state_synced')).find((x) => x.result === 'REJECTED_REGRESSION');
    assert.deepEqual(Object.keys(a).sort(), [...Object.keys(syncAudit), 'actor', 'reason'].sort());
    assert.equal(syncAudit.source, 'FLT_TOOL_EVENT');
  } finally {
    await srv.close();
  }
});

test('TC-AUTO-02(a)：回退被拒审计写不进 → 500 TOOL_STATE_AUDIT_FAILED，事务回滚、记录不变（fail-closed）', async () => {
  const { setToolState } = await import('../src/automation/dispatch.ts');
  const { dispatch: d } = await create('sub.tc02.auditfail');
  const runId = (await dispatch(d.dispatch_key)).json().runId;
  await syncToolStateForTaskRun(pool, runId, 'COMPLETED', TENANT, { eventId: 'evt.tc02.af' });
  const before = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [d.dispatch_key, TENANT]);
  const flaky = {
    query: (...a) => pool.query(...a),
    connect: async () => {
      const real = await pool.connect();
      return {
        query: (sql, ...rest) => (String(sql).includes('INSERT INTO outbox_events') ? Promise.reject(new Error('outbox down')) : real.query(sql, ...rest)),
        release: () => real.release(),
      };
    },
  };
  const req = { auth: { userId: 'u.tc02', roles: ['automation-operator'], tenantIds: [TENANT], defaultTenantId: TENANT }, query: {} };
  await assert.rejects(setToolState(flaky, req, d.dispatch_key, { toolState: 'NOT_INVOKED', reason: 'x' }), (e) => e.code === 'TOOL_STATE_AUDIT_FAILED' && e.status === 500);
  const after = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [d.dispatch_key, TENANT]);
  assert.deepEqual(after.rows[0], before.rows[0]);
  const regress = (await outboxOf(d.dispatch_key, 'automation.dispatch.tool_state_synced')).filter((x) => x.result === 'REJECTED_REGRESSION');
  assert.equal(regress.length, 0);
});

test('TC-AUTO-02(b)：FLT HTTP 端到端，派发已 INVOKED 后新调用只有 STARTED → 推导 UNKNOWN，AUTO 拒绝回退，派发仍 INVOKED', async () => {
  const { srv, call } = await startListenApp();
  try {
    const c = await call('POST', '/api/v1/automation/dispatches', { subscriptionId: 'sub.tc02.b', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 'tc02b:1', bucket: 'b1' });
    const key = c.json.dispatch.dispatch_key;
    const runId = (await call('POST', `/api/v1/automation/dispatches/${key}/dispatch`, { runtimeInstanceId: RUNTIME })).json.runId;
    const t = Date.now();
    const ev = (id, call_, phase, seq, s, extra = {}) => call('POST', '/api/v1/market/dsh/tool-events', {
      eventId: `evt.${runId}.${id}`, runtimeInstanceId: RUNTIME, taskRunId: runId, toolCallId: call_, toolId: 'pwsh', phase, sequence: seq,
      occurredAt: new Date(t + s * 1000).toISOString(), ...extra,
    }, { 'x-node': 'node.a' });
    assert.equal((await ev('a.s', 'a', 'STARTED', 1, 1)).status, 200);
    const fin = await ev('a.f', 'a', 'FINISHED', 2, 2, { resultCode: 'SUCCESS' });
    assert.equal(fin.status, 200, fin.text);
    assert.equal(fin.json.state.state, 'COMPLETED');
    const mid = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [key, TENANT]);
    assert.equal(mid.rows[0].tool_state, 'INVOKED');
    const b = await ev('b.s', 'b', 'STARTED', 3, 3);
    assert.equal(b.status, 200, b.text);
    assert.equal(b.json.state.state, 'INVOKED_RESULT_UNKNOWN', '前提：FLT 推导为 UNKNOWN 并下发');
    const row = await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [key, TENANT]);
    assert.equal(row.rows[0].tool_state, 'INVOKED', 'INVOKED → UNKNOWN 不得回退');
    assert.deepEqual(row.rows[0], mid.rows[0], '派发记录不被改写');
    const audits = await outboxOf(key, 'automation.dispatch.tool_state_synced');
    assert.deepEqual(audits.map((x) => [x.result, x.from, x.to, x.eventId, x.source]), [
      ['APPLIED', 'NOT_INVOKED', 'INVOKED_RESULT_UNKNOWN', `evt.${runId}.a.s`, 'FLT_TOOL_EVENT'],
      ['APPLIED', 'INVOKED_RESULT_UNKNOWN', 'INVOKED', `evt.${runId}.a.f`, 'FLT_TOOL_EVENT'],
      ['REJECTED_REGRESSION', 'INVOKED', 'INVOKED_RESULT_UNKNOWN', `evt.${runId}.b.s`, 'FLT_TOOL_EVENT'],
    ]);
    const failed = await pool.query('SELECT tool_state_sync_failed_at FROM flt_resource_tool_event WHERE event_id=$1', [`evt.${runId}.b.s`]);
    assert.equal(failed.rows[0].tool_state_sync_failed_at, null, '回退被拒不是同步失败');
    await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', last_error='EVT_RUN_FAILED' WHERE dispatch_key=$1 AND tenant_id=$2", [key, TENANT]);
    const retry = await call('POST', `/api/v1/automation/dispatches/${key}/retry`, { runtimeInstanceId: RUNTIME });
    assert.equal(retry.status, 409, retry.text);
    assert.equal(retry.json.error, 'DISPATCH_TOOL_INVOKED');
  } finally {
    await srv.close();
  }
});

test('TC-AUTO-02(c)：shouldSyncDerivedState 各分支', async () => {
  const { shouldSyncDerivedState } = await import('../src/flt-tool-events.ts');
  assert.equal(typeof shouldSyncDerivedState, 'function');
  assert.equal(shouldSyncDerivedState(null), false, '无推导结果不下发');
  assert.equal(shouldSyncDerivedState({ state: 'NOT_INVOKED', lastEvent: null }), true, '无事件的 NOT_INVOKED 照常下发');
  assert.equal(shouldSyncDerivedState({ state: 'NOT_INVOKED', lastEvent: { event_id: 'e1' } }), false, '已有事件时 NOT_INVOKED 不下发');
  for (const state of ['INVOKED_RESULT_UNKNOWN', 'COMPLETED', 'FAILED']) {
    assert.equal(shouldSyncDerivedState({ state, lastEvent: { event_id: 'e1' } }), true, state);
  }
});

test('TC-AUTO-02(d)：admin 本租户 retry 与 replay 正例（replay 必带 reason）', async () => {
  const { adminApp, call } = await startAdminApp();
  try {
    const c = await call('POST', '/api/v1/automation/dispatches', { subscriptionId: 'sub.tc02.d', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 'tc02d:1', bucket: 'b1' });
    assert.equal(c.status, 200, c.text);
    const key = c.json.dispatch.dispatch_key;
    assert.equal((await call('POST', `/api/v1/automation/dispatches/${key}/dispatch`, { runtimeInstanceId: RUNTIME })).status, 200);
    await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', tool_state='NOT_INVOKED', last_error='EVT_DISPATCH_FAILED' WHERE dispatch_key=$1 AND tenant_id=$2", [key, TENANT]);
    const retry = await call('POST', `/api/v1/automation/dispatches/${key}/retry`, { runtimeInstanceId: RUNTIME });
    assert.equal(retry.status, 200, retry.text);
    assert.equal(retry.json.attemptNo, 2);
    assert.equal(retry.json.dispatch.tenant_id, TENANT);
    await pool.query(
      `UPDATE market_trigger_dispatch SET status='REJECTED', tool_state='NOT_INVOKED', dead_letter_id='dl_tc02d', dead_letter_reason='RETRY_EXHAUSTED', dead_letter_at=now()
        WHERE dispatch_key=$1 AND tenant_id=$2`, [key, TENANT]);
    const noReason = await call('POST', `/api/v1/automation/dispatches/${key}/replay`, { runtimeInstanceId: RUNTIME });
    assert.equal(noReason.status, 400, noReason.text);
    assert.equal(noReason.json.error, 'REASON_REQUIRED');
    const replay = await call('POST', `/api/v1/automation/dispatches/${key}/replay`, { runtimeInstanceId: RUNTIME, reason: 'admin 本租户人工重放' });
    assert.equal(replay.status, 200, replay.text);
    assert.equal(replay.json.attemptNo, 3);
    const audits = await outboxOf(key, 'automation.dispatch.dead_letter_replayed');
    assert.equal(audits.at(-1).actor, 'u.admin');
    assert.equal(audits.at(-1).reason, 'admin 本租户人工重放');
    const denials = await pool.query('SELECT count(*)::int AS n FROM authz_log WHERE resource=$1 AND allowed=false', [`automation_dispatch:${key}`]);
    assert.equal(denials.rows[0].n, 0);
  } finally {
    await adminApp.close();
  }
});

// ---- TC-AUTO-02b（2026-11-13）：TOOL_STATE_AUDIT_FAILED 错误体（GW 结构）+ update 命中 0 行的并发路径 ----
const TOOL_STATE_UPDATE_PREFIX = 'UPDATE market_trigger_dispatch SET tool_state=$2, result_verification=$3, last_error=';

/**
 * 注入式连接池：setToolState 的条件 UPDATE 执行前调用 hook(realClient, params, n)，
 * 在同一事务内模拟"另一写者已提交的并发更新"；hook 返回对象时直接作为该次 UPDATE 结果（不执行）。
 * 其他语句原样透传。这样可稳定复现条件 UPDATE 命中 0 行。
 */
function racingPool(hook) {
  let n = 0;
  return {
    query: (...a) => pool.query(...a),
    connect: async () => {
      const real = await pool.connect();
      return {
        query: async (sql, ...rest) => {
          if (String(sql).startsWith(TOOL_STATE_UPDATE_PREFIX)) {
            n += 1;
            const faked = await hook(real, rest[0], n);
            if (faked) return faked;
          }
          return real.query(sql, ...rest);
        },
        release: () => real.release(),
      };
    },
    get updateCalls() { return n; },
  };
}

async function freshDispatched(tag) {
  const { dispatch: d } = await create(`sub.tc02b.${tag}`);
  const res = await dispatch(d.dispatch_key);
  assert.equal(res.statusCode, 200, res.body);
  return { key: d.dispatch_key, runId: res.json().runId };
}
const rowOf = async (key) => (await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [key, TENANT])).rows[0];
const setBy = (real, key, state) => real.query('UPDATE market_trigger_dispatch SET tool_state=$1 WHERE dispatch_key=$2 AND tenant_id=$3', [state, key, TENANT]);

test('TC-AUTO-02b：HTTP 回退被拒审计写不进 → 500，错误体为 GW 结构 {error:{code,message,requestId}}，回滚', async () => {
  const { key, runId } = await freshDispatched('envelope');
  await syncToolStateForTaskRun(pool, runId, 'COMPLETED', TENANT, { eventId: 'evt.tc02b.env' });
  const before = await rowOf(key);
  const flaky = {
    query: (...a) => pool.query(...a),
    connect: async () => {
      const real = await pool.connect();
      return {
        query: (sql, ...rest) => (String(sql).includes('INSERT INTO outbox_events') ? Promise.reject(new Error('outbox down')) : real.query(sql, ...rest)),
        release: () => real.release(),
      };
    },
  };
  const { srv, call } = await startListenApp(flaky);
  try {
    const res = await call('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'NOT_INVOKED', reason: '回退' });
    assert.equal(res.status, 500, res.text);
    assert.deepEqual(Object.keys(res.json), ['error']);
    assert.deepEqual(Object.keys(res.json.error).sort(), ['code', 'message', 'requestId']);
    assert.equal(res.json.error.code, 'TOOL_STATE_AUDIT_FAILED');
    assert.match(res.json.error.message, /回退被拒审计写入失败/);
    assert.equal(typeof res.json.error.requestId, 'string');
    assert.ok(res.json.error.requestId.length > 0);
    assert.deepEqual(await rowOf(key), before, 'fail-closed：回滚、记录不变');
  } finally {
    await srv.close();
  }
  // 对照：审计正常时同一回退仍是既有 409 扁平错误体（不变）
  const { srv: srv2, call: call2 } = await startListenApp();
  try {
    const r409 = await call2('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'NOT_INVOKED', reason: '回退' });
    assert.equal(r409.status, 409, r409.text);
    assert.deepEqual(Object.keys(r409.json).sort(), ['attempted', 'current', 'error', 'message'], '409 错误体不变');
    assert.equal(r409.json.error, 'TOOL_STATE_REGRESSION');
  } finally {
    await srv2.close();
  }
});

test('TC-AUTO-02b 并发：UPDATE 命中 0 行且当前已等于尝试值 → 200 NO_CHANGE（同现有无变化响应），不写回退审计', async () => {
  const { key } = await freshDispatched('race.same');
  const racing = racingPool(async (real, params, n) => { if (n === 1) await setBy(real, params[0], 'INVOKED'); });
  const { srv, call } = await startListenApp(racing);
  try {
    const res = await call('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'INVOKED', reason: '并发同值' });
    assert.equal(res.status, 200, res.text);
    assert.equal(racing.updateCalls, 1, '确实走到了条件 UPDATE 且只执行一次');
    assert.deepEqual(Object.keys(res.json).sort(), ['applied', 'dispatch', 'reason'], '与现有 NO_CHANGE 响应同形');
    assert.equal(res.json.applied, false);
    assert.equal(res.json.reason, 'NO_CHANGE');
    assert.equal(res.json.dispatch.tool_state, 'INVOKED');
  } finally {
    await srv.close();
  }
  // 对照：现有无变化路径的响应形状
  const plain = await setTool(key, 'INVOKED');
  assert.equal(plain.statusCode, 200);
  assert.deepEqual(Object.keys(plain.json()).sort(), ['applied', 'dispatch', 'reason']);
  assert.equal(plain.json().reason, 'NO_CHANGE');
  assert.equal((await rowOf(key)).tool_state, 'INVOKED');
  const synced = await outboxOf(key, 'automation.dispatch.tool_state_synced');
  assert.equal(synced.filter((x) => x.result === 'REJECTED_REGRESSION').length, 0, '同值不写回退审计');
  assert.equal((await outboxOf(key, 'automation.dispatch.tool_state_set')).length, 0, '未生效不写 tool_state_set');
});

test('TC-AUTO-02b 并发：UPDATE 命中 0 行且当前已推进更远 → 409 TOOL_STATE_REGRESSION 并写 REJECTED_REGRESSION 审计', async () => {
  const { key, runId } = await freshDispatched('race.further');
  let raced = null;
  const racing = racingPool(async (real, params, n) => { if (n === 1) await setBy(real, params[0], 'INVOKED'); });
  const { srv, call } = await startListenApp(racing);
  try {
    const res = await call('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'INVOKED_RESULT_UNKNOWN', reason: '并发更远' });
    assert.equal(res.status, 409, res.text);
    assert.equal(racing.updateCalls, 1);
    assert.equal(res.json.error, 'TOOL_STATE_REGRESSION');
    assert.equal(res.json.attempted, 'INVOKED_RESULT_UNKNOWN');
    raced = res.json;
  } finally {
    await srv.close();
  }
  const row = await rowOf(key);
  assert.equal(row.tool_state, 'INVOKED', '并发写者的推进保留，不回退');
  // TC-AUTO-02c：current 等于重读得到的值；键集合与非并发回退 409 完全一致
  assert.equal(raced.current, row.tool_state);
  assert.equal(raced.current, 'INVOKED');
  const { key: keyPlain } = await freshDispatched('race.further.plain');
  assert.equal((await setTool(keyPlain, 'INVOKED')).statusCode, 200);
  const plain409 = await setTool(keyPlain, 'INVOKED_RESULT_UNKNOWN');
  assert.equal(plain409.statusCode, 409, plain409.body);
  assert.equal(plain409.json().error, 'TOOL_STATE_REGRESSION');
  assert.deepEqual(Object.keys(raced).sort(), Object.keys(plain409.json()).sort(), '并发回退与非并发回退 409 键集合一致');
  assert.deepEqual(Object.keys(raced).sort(), ['attempted', 'current', 'error', 'message']);
  assert.equal(row.dead_letter_id, null, '未按 UNKNOWN 进死信');
  const audits = (await outboxOf(key, 'automation.dispatch.tool_state_synced')).filter((x) => x.result === 'REJECTED_REGRESSION');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].from, 'INVOKED');
  assert.equal(audits[0].to, 'INVOKED_RESULT_UNKNOWN');
  assert.equal(audits[0].source, 'MANUAL');
  assert.equal(audits[0].actor, 'u.tc02');
  assert.equal(audits[0].reason, '并发更远');
  assert.equal(audits[0].taskRunId, runId);
  assert.equal(audits[0].toolState, 'INVOKED');
  assert.equal((await outboxOf(key, 'automation.dispatch.tool_state_set')).length, 0);
});

test('TC-AUTO-02b 并发：UPDATE 命中 0 行且记录已不存在 → 404 DISPATCH_NOT_FOUND，回滚', async () => {
  const { key } = await freshDispatched('race.gone');
  const racing = racingPool(async (real, params, n) => {
    if (n === 1) await real.query('DELETE FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [params[0], TENANT]);
  });
  const { srv, call } = await startListenApp(racing);
  try {
    const res = await call('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'INVOKED', reason: '并发删除' });
    assert.equal(res.status, 404, res.text);
    assert.equal(res.json.error, 'DISPATCH_NOT_FOUND');
  } finally {
    await srv.close();
  }
  assert.ok(await rowOf(key), '注入的删除随事务回滚，原记录仍在');
  assert.equal((await rowOf(key)).tool_state, 'NOT_INVOKED');
});

test('TC-AUTO-02b 并发：UPDATE 命中 0 行但当前仍落后 → 按当前值重试一次生效；再落空 409 TOOL_STATE_CONFLICT 回滚', async () => {
  const { key } = await freshDispatched('race.behind');
  const once = racingPool(async (_real, _params, n) => (n === 1 ? { rows: [], rowCount: 0 } : null));
  const s1 = await startListenApp(once);
  try {
    const res = await s1.call('POST', `/api/v1/automation/dispatches/${key}/tool-state`, { toolState: 'INVOKED', reason: '重试一次' });
    assert.equal(res.status, 200, res.text);
    assert.equal(once.updateCalls, 2, '重试了一次');
    assert.equal(res.json.applied, true);
    assert.equal(res.json.from, 'NOT_INVOKED');
    assert.equal(res.json.to, 'INVOKED');
  } finally {
    await s1.srv.close();
  }
  assert.equal((await rowOf(key)).tool_state, 'INVOKED');
  assert.equal((await outboxOf(key, 'automation.dispatch.tool_state_set')).length, 1);

  const { key: key2 } = await freshDispatched('race.behind2');
  const before = await rowOf(key2);
  const always = racingPool(async () => ({ rows: [], rowCount: 0 }));
  const s2 = await startListenApp(always);
  try {
    const res = await s2.call('POST', `/api/v1/automation/dispatches/${key2}/tool-state`, { toolState: 'INVOKED', reason: '一直落空' });
    assert.equal(res.status, 409, res.text);
    assert.equal(always.updateCalls, 2, '只重试一次');
    assert.equal(res.json.error, 'TOOL_STATE_CONFLICT');
  } finally {
    await s2.srv.close();
  }
  assert.deepEqual(await rowOf(key2), before);
  assert.equal((await outboxOf(key2, 'automation.dispatch.tool_state_synced')).length, 0);
});
