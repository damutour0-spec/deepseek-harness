// TC-RUN-10：旧 /tasks/:id/resume 与其它旧 /tasks 路由同口径，统一 410 DEPRECATED_ENDPOINT（真实 PostgreSQL，动态端口）
// 覆盖：任意调用者一律 410；不查库、不改预置任务状态。TC-RUN-09b 的 409 口径已被 410 取代。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerTasks } from '../src/tasks.ts';

let PORT;
const DB = 'mfg_run_legacy_resume_test';
const USER = 'mfg';
const PASS = 'mfg';
const MESSAGE = '旧 /tasks 接口已下线，请改用 /api/v1/task-runs';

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
    databaseDir: `.pgdata-test-run-legacy-resume-${process.pid}`,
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

function assertGone(res, label) {
  assert.equal(res.statusCode, 410, `${label} status ${res.body}`);
  const body = res.json();
  assert.equal(body.error?.code, 'DEPRECATED_ENDPOINT', `${label} code`);
  assert.equal(body.error?.message, MESSAGE, `${label} message`);
  assert.equal(typeof body.error?.requestId, 'string', `${label} requestId type`);
  assert.ok(body.error.requestId.length > 0, `${label} requestId`);
}

test('TC-RUN-10：旧 /tasks/:id/resume 对任意调用者返回 410 DEPRECATED_ENDPOINT，且不查库、不改状态', async () => {
  await pool.query(`INSERT INTO task (id, instance_id, post, status) VALUES ('task.resume.pending','inst.a','role.a','pending')`);
  await pool.query(`INSERT INTO task (id, instance_id, post, status) VALUES ('task.resume.paused','inst.a','role.a','paused')`);
  assert.equal(await loadStatus('task.resume.pending'), 'pending');
  assert.equal(await loadStatus('task.resume.paused'), 'paused');

  const queriesBefore = queryCount;
  const cases = [
    ['匿名-pending', { 'x-anonymous': '1' }, 'task.resume.pending'],
    ['同租户-paused', { 'x-principal': 'u.owner-a', 'x-roles': 'admin', 'x-tenants': 'tenant-a' }, 'task.resume.paused'],
    ['跨租户-pending', { 'x-principal': 'u.admin-b', 'x-roles': 'admin', 'x-tenants': 'tenant-b' }, 'task.resume.pending'],
    ['匿名-不存在', { 'x-anonymous': '1' }, 'task.does-not-exist'],
    ['同租户-不存在', { 'x-principal': 'u.owner-a', 'x-roles': 'admin', 'x-tenants': 'tenant-a' }, 'task.does-not-exist'],
  ];
  for (const [label, headers, id] of cases) {
    const res = await inject({ method: 'POST', url: `/tasks/${id}/resume`, headers, payload: { checkpointRef: 'cp.1' } });
    assertGone(res, label);
  }
  assert.equal(await loadStatus('task.resume.pending'), 'pending', 'pending 任务不得变为 running');
  assert.equal(await loadStatus('task.resume.paused'), 'paused', 'paused 任务不得变为 running');
  assert.equal(queryCount, queriesBefore, '/resume 不得查询数据库');
});
