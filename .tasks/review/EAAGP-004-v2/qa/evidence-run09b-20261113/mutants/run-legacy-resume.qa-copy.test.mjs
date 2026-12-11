// TC-RUN-09b：legacy /tasks/:id/resume 与 /pause 同口径，统一 409 PAUSE_NOT_SUPPORTED（真实 PostgreSQL，动态端口）
// 覆盖：匿名 / 同租户 / 跨租户 / 不存在 id 一律 409；不查库、不把 pending/paused 改为 running。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { createRequire as __qaCR } from 'node:module';
import { pathToFileURL as __qaURL } from 'node:url';
const __qaReq = __qaCR('E:/work/deepseek harness/governance/package.json');
const __qaImp = (m) => import(__qaURL(__qaReq.resolve(m)).href);
const Fastify = (await __qaImp('fastify')).default;
const EmbeddedPostgres = (await __qaImp('embedded-postgres')).default;
const __qaPg = await __qaImp('pg'); const { Client, Pool } = __qaPg.default ?? __qaPg;
const { registerTasks } = await import(new URL(`./${process.env.QA_TASKS_VARIANT}`, import.meta.url).href);
let PORT;
const DB = 'mfg_run_legacy_resume_test';
const USER = 'mfg';
const PASS = 'mfg';

let epg;
let pool;
let app;
let queryCount = 0;

async function makeApp(db) {
  const instance = Fastify({ logger: false });
  const counting = {
    query: (...args) => {
      queryCount += 1;
      return db.query(...args);
    },
  };
  registerTasks(instance, counting);
  await instance.ready();
  return instance;
}

before(async () => {
  PORT = process.env.TEST_PG_PORT_RUN_LEGACY_RESUME
    ? Number(process.env.TEST_PG_PORT_RUN_LEGACY_RESUME)
    : await new Promise((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const port = server.address().port;
          server.close(() => resolve(port));
        });
      });
  epg = new EmbeddedPostgres({
    databaseDir: `E:/work/deepseek harness/.tasks/review/EAAGP-004-v2/qa/evidence-run09b-20261113/mutants/pgdata-qa-${process.env.QA_TASKS_VARIANT}-${process.pid}`,
    user: USER,
    password: PASS,
    port: PORT,
    persistent: false,
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB });
  await client.connect();
  await client.query(`
    CREATE TABLE IF NOT EXISTS task (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL,
      post TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      checkpoint_ref TEXT,
      payload JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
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

async function loadStatus(id) {
  return (await pool.query('SELECT status FROM task WHERE id=$1', [id])).rows[0]?.status;
}

test('TC-RUN-09b: legacy /tasks/:id/resume returns 409 PAUSE_NOT_SUPPORTED for any caller and does not change status or query the db', async () => {
  const created = await inject({ method: 'POST', url: '/tasks', payload: { id: 'task.resume.pending', instanceId: 'inst.a', post: 'role.a' } });
  assert.equal(created.statusCode, 200, created.body);
  assert.equal(created.json().status, 'pending');

  await pool.query(`INSERT INTO task (id, instance_id, post, status) VALUES ('task.resume.paused','inst.a','role.a','paused')`);
  assert.equal(await loadStatus('task.resume.pending'), 'pending');
  assert.equal(await loadStatus('task.resume.paused'), 'paused');

  const queriesBefore = queryCount;
  const cases = [
    ['anonymous-pending', { 'x-anonymous': '1' }, 'task.resume.pending'],
    ['same-tenant-paused', { 'x-principal': 'u.owner-a', 'x-roles': 'admin', 'x-tenants': 'tenant-a' }, 'task.resume.paused'],
    ['cross-tenant-pending', { 'x-principal': 'u.admin-b', 'x-roles': 'admin', 'x-tenants': 'tenant-b' }, 'task.resume.pending'],
    ['anonymous-unknown', { 'x-anonymous': '1' }, 'task.does-not-exist'],
    ['same-tenant-unknown', { 'x-principal': 'u.owner-a', 'x-roles': 'admin', 'x-tenants': 'tenant-a' }, 'task.does-not-exist'],
  ];
  for (const [label, headers, id] of cases) {
    const res = await inject({ method: 'POST', url: `/tasks/${id}/resume`, headers, payload: { checkpointRef: 'cp.1' } });
    assert.equal(res.statusCode, 409, `${label} status`);
    assert.equal(res.json().error?.code, 'PAUSE_NOT_SUPPORTED', `${label} code`);
    assert.equal(res.json().error?.message, 'task pause/resume is not supported; stop and re-run instead', `${label} message`);
  }
  assert.equal(await loadStatus('task.resume.pending'), 'pending', 'pending task must not become running');
  assert.equal(await loadStatus('task.resume.paused'), 'paused', 'paused task must not become running');
  assert.equal(queryCount, queriesBefore, '/resume must not query the database');
});
