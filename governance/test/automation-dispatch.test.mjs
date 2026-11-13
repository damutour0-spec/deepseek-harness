// TC-AUTO-01：派发表硬规则（真实 PostgreSQL）
// 覆盖：dispatchKey 去重（不建第二个 Task）/ TTL + PAUSED 冻结 / 重试分类（仅 NOT_INVOKED、≤3 次）/
//       INVOKED_RESULT_UNKNOWN 永不重试/重放 / 死信不可关闭。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from 'embedded-postgres';
import { Client, Pool } from 'pg';
import { registerAutomationDispatch, applyPoolState, classifyRetry } from '../src/automation/dispatch.ts';

const PORT = Number(process.env.TEST_PG_PORT_AUTO_DISPATCH ?? 55471);
const DB = 'mfg_auto_dispatch_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';
const RUNTIME = 'dsh.a';

let epg;
let pool;
let app;

const h = { 'x-principal': 'u.auto', 'x-roles': 'automation-operator', 'x-tenant': TENANT };

async function makeApp(pool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    req.auth = { userId: 'u.auto', roles: ['automation-operator'], tenantIds: [TENANT], defaultTenantId: TENANT };
  });
  registerAutomationDispatch(instance, pool);
  await instance.ready();
  return instance;
}

before(async () => {
  epg = new EmbeddedPostgres({ databaseDir: `.pgdata-test-auto-dispatch-${process.pid}`, user: USER, password: PASS, port: PORT, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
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

async function create(sub = `sub.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, extra = {}) {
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
  const res = await inject({ method: 'POST', url: '/api/v1/automation/dispatches', payload });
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
  await applyPoolState(pool, { poolId: 'pool.p', state: 'ACTIVE', at: t1 });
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
    payload: { runtimeInstanceId: RUNTIME },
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
    payload: { runtimeInstanceId: RUNTIME },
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
