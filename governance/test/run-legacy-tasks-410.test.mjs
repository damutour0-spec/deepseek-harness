// TC-RUN-10：旧 /tasks 全路由 410；经与 index.ts 相同的全局 onRequest 鉴权钩子（真实 PostgreSQL，动态端口）
// 匿名返回 401；已认证返回 410 DEPRECATED_ENDPOINT；SQL 预置任务调用后状态不变。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerTasks } from '../src/tasks.ts';
import { issueToken, verifyToken } from '../src/auth-tokens.ts';
import { peerCertificateFingerprint } from '../src/tls.ts';

const ENV_KEYS = ['AUTH_DISABLED', 'JWT_SECRET', 'AUTH_TOKEN_ISSUER', 'AUTH_TOKEN_AUDIENCE', 'SERVICE_PRINCIPALS', 'SERVICE_TENANT_ID'];
const previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

const PUBLIC_PREFIXES = ['/healthz', '/admin', '/auth/wecom/login', '/auth/wecom/callback'];
const MESSAGE = '旧 /tasks 接口已下线，请改用 /api/v1/task-runs';
const ROUTES = [
  ['GET', '/tasks'],
  ['POST', '/tasks'],
  ['POST', '/tasks/task.run10.seed/pause'],
  ['POST', '/tasks/task.run10.seed/resume'],
  ['POST', '/tasks/task.run10.seed/archive'],
];

let PORT;
const DB = 'mfg_run_legacy_tasks_410_test';
const USER = 'mfg';
const PASS = 'mfg';

let epg;
let pool;
let app;
let token;
let taskQueries = 0;

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
}

async function makeApp(db) {
  const instance = Fastify({ logger: false });
  // 与 governance/src/index.ts:66-102 的全局 onRequest 对齐，保证鉴权钩子先于旧路由执行。
  instance.addHook('onRequest', async (req, reply) => {
    if (PUBLIC_PREFIXES.some((p) => req.url.startsWith(p))) return;
    if (process.env.AUTH_DISABLED === 'true') { req.auth = { userId: 'dev', roles: ['admin'] }; return; }
    const fingerprint = peerCertificateFingerprint(req.raw.socket);
    if (fingerprint) {
      let servicePrincipals = {};
      try { servicePrincipals = JSON.parse(process.env.SERVICE_PRINCIPALS ?? '{}'); } catch { servicePrincipals = {}; }
      const serviceId = servicePrincipals[fingerprint];
      if (serviceId === 'sec' || serviceId === 'flt') {
        req.auth = { serviceId, serviceTenantId: process.env.SERVICE_TENANT_ID ?? 'default', fingerprint };
        return;
      }
      if (req.method === 'POST' && req.url === '/api/v1/nodes') { req.auth = { nodeEnrollment: true, fingerprint }; return; }
      const enrolled = await db.query('SELECT id,tenant_id FROM node WHERE certificate_fingerprint=$1 AND enrollment_status=$2', [fingerprint, 'enrolled']);
      if (!enrolled.rows[0]) return reply.code(401).send({ error: 'node_certificate_not_enrolled' });
      req.auth = { nodeId: enrolled.rows[0].id, tenantId: enrolled.rows[0].tenant_id, fingerprint };
      return;
    }
    const payload = verifyToken((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    if (!payload) return reply.code(401).send({ error: 'unauthorized' });
    const user = await db.query('SELECT status FROM users WHERE id=$1', [payload.sub]);
    if (user.rows[0]?.status !== 'active') return reply.code(403).send({ error: 'user_not_active' });
    const [roles, memberships] = await Promise.all([
      db.query('SELECT role FROM role_assignment WHERE user_id=$1', [payload.sub]),
      db.query(`SELECT ut.tenant_id,ut.is_default FROM user_tenants ut
        JOIN tenants t ON t.id=ut.tenant_id WHERE ut.user_id=$1 AND t.status='active'`, [payload.sub]),
    ]);
    req.auth = {
      userId: payload.sub,
      roles: roles.rows.map((row) => row.role),
      tenantIds: memberships.rows.map((row) => row.tenant_id),
      defaultTenantId: memberships.rows.find((row) => row.is_default)?.tenant_id ?? null,
    };
  });
  const counting = {
    query: (sql, ...rest) => {
      if (typeof sql === 'string' && /\btask\b/i.test(sql) && !/user_tenants|tenants/.test(sql)) {
        taskQueries += 1;
      }
      return db.query(sql, ...rest);
    },
  };
  registerTasks(instance, counting);
  await instance.ready();
  return instance;
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.JWT_SECRET = 'run10-legacy-tasks-410-test-secret-at-least-32-chars';
  delete process.env.AUTH_TOKEN_ISSUER;
  delete process.env.AUTH_TOKEN_AUDIENCE;
  delete process.env.SERVICE_PRINCIPALS;
  delete process.env.SERVICE_TENANT_ID;

  PORT = process.env.TEST_PG_PORT_RUN_LEGACY_TASKS_410
    ? Number(process.env.TEST_PG_PORT_RUN_LEGACY_TASKS_410)
    : await new Promise((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const port = server.address().port;
          server.close(() => resolve(port));
        });
      });
  epg = new EmbeddedPostgres({
    databaseDir: `.pgdata-test-run-legacy-tasks-410-${process.pid}`,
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
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      dept TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      policy JSONB DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS role_assignment (
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      PRIMARY KEY (user_id, role)
    );
    CREATE TABLE IF NOT EXISTS user_tenants (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      is_default BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, tenant_id)
    );
    CREATE TABLE IF NOT EXISTS task (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL,
      post TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      checkpoint_ref TEXT,
      payload JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    INSERT INTO users (id, name, status) VALUES ('alice', 'Alice', 'active');
    INSERT INTO tenants (id, code, name, status) VALUES ('tenant-a', 'tenant-a', '租户 A', 'active');
    INSERT INTO role_assignment (user_id, role) VALUES ('alice', 'admin');
    INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ('alice', 'tenant-a', true);
    INSERT INTO task (id, instance_id, post, status) VALUES ('task.run10.seed', 'inst.a', 'role.a', 'pending');
  `);
  await client.end();

  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  token = issueToken('alice');
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  restoreEnv();
});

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

test('TC-RUN-10：匿名请求旧 /tasks 各路由由全局鉴权钩子返回 401，且不改变预置任务状态', async () => {
  const beforeStatus = await loadStatus('task.run10.seed');
  assert.equal(beforeStatus, 'pending');
  const queriesBefore = taskQueries;
  for (const [method, url] of ROUTES) {
    const res = await app.inject({ method, url, payload: method === 'GET' ? undefined : { instanceId: 'inst.a', post: 'role.a' } });
    assert.equal(res.statusCode, 401, `${method} ${url} ${res.body}`);
    assert.equal(res.json().error, 'unauthorized', `${method} ${url} error`);
  }
  assert.equal(await loadStatus('task.run10.seed'), 'pending', '匿名请求后状态不得变化');
  assert.equal(taskQueries, queriesBefore, '匿名 401 不得查询 task 表');
});

test('TC-RUN-10：已认证请求旧 /tasks 各路由返回 410 DEPRECATED_ENDPOINT，且不改变预置任务状态', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const queriesBefore = taskQueries;
  for (const [method, url] of ROUTES) {
    const res = await app.inject({
      method,
      url,
      headers,
      payload: method === 'GET' ? undefined : { instanceId: 'inst.a', post: 'role.a', checkpointRef: 'cp.1' },
    });
    assertGone(res, `${method} ${url}`);
  }
  assert.equal(await loadStatus('task.run10.seed'), 'pending', '已认证 410 后状态不得变化');
  assert.equal(taskQueries, queriesBefore, '410 路径不得查询 task 表');
});
