// TC-D3-SEC-05 方案 C 授予侧 · AUTH_DISABLED 补充用例（SEC，2026-11-13；清 QA 复验条件①）：
// AUTH_DISABLED=true 时，POST /roles/assign 授予 tenant-gateway-admin 的单租户检查同样生效。
// 认证钩子按 index.ts:69 的写法注入 { userId: 'dev', roles: ['admin'] }；policy.ts 本身不读取 AUTH_DISABLED。
// 真实 PostgreSQL（embedded-postgres），数据库端口和 HTTP 端口均为动态端口，数据目录按 pid 独立、非持久。
// 表结构同 sec-role-grant-single-tenant.test.mjs（取自 db/schema.sql 与 migration-v31-*），不执行 db/migrations.mjs。
// 全量运行请加 --test-concurrency=1。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Pool } from 'pg';
import { registerPolicy, SINGLE_TENANT_GRANT_CODE } from '../src/policy.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_sec_role_grant_auth_disabled_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close((e) => (e ? reject(e) : resolve(port))); });
  });
}

before(async () => {
  try {
    process.env.AUTH_DISABLED = 'true';
    const port = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: join(HERE, `../.pgdata-test-sec-role-grant-auth-disabled-${process.pid}`),
      user: USER, password: PASS, port, persistent: false,
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 4 });
    await rawPool.query(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, status TEXT NOT NULL DEFAULT 'active')`);
    await rawPool.query(`CREATE TABLE tenants (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT, status TEXT NOT NULL DEFAULT 'active')`);
    await rawPool.query(`CREATE TABLE user_tenants (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      is_default BOOLEAN NOT NULL DEFAULT false, PRIMARY KEY (user_id, tenant_id))`);
    await rawPool.query(`CREATE TABLE role_assignment (user_id TEXT NOT NULL, role TEXT NOT NULL, tenant_id TEXT, PRIMARY KEY (user_id, role))`);
    await rawPool.query(`CREATE TABLE authz_log (
      id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, resource TEXT NOT NULL, action TEXT NOT NULL,
      data_scope TEXT, allowed BOOLEAN NOT NULL, when_ts TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await rawPool.query(`INSERT INTO tenants (id, code, status) VALUES ('t1','t1','active'), ('t2','t2','active')`);
    for (const id of ['u-multi', 'u-single']) await rawPool.query('INSERT INTO users (id, name) VALUES ($1,$1)', [id]);
    await rawPool.query(`INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES
      ('u-multi','t1',true), ('u-multi','t2',false), ('u-single','t1',true)`);
    app = Fastify({ logger: false });
    // 同 index.ts:69：AUTH_DISABLED 时注入开发身份后直接返回，不做任何认证。
    app.addHook('onRequest', async (req) => {
      if (process.env.AUTH_DISABLED === 'true') { req.auth = { userId: 'dev', roles: ['admin'] }; return; }
    });
    registerPolicy(app, rawPool);
    await app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  } catch (error) {
    process.exitCode = 1;
    throw error;
  }
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
});

async function assign(body) {
  const res = await fetch(`${baseUrl}/roles/assign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function rolesOf(userId) {
  const { rows } = await rawPool.query('SELECT role FROM role_assignment WHERE user_id=$1 ORDER BY role', [userId]);
  return rows.map((r) => r.role);
}

async function logsFor(userId) {
  const { rows } = await rawPool.query('SELECT * FROM authz_log WHERE resource=$1 ORDER BY id', [`role_assignment:${userId}`]);
  return rows;
}

test('AUTH_DISABLED=true：给有 2 个 active 租户的用户授予 tenant-gateway-admin → 403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED，写拒绝审计', async () => {
  assert.equal(process.env.AUTH_DISABLED, 'true');
  const res = await assign({ userId: 'u-multi', role: 'tenant-gateway-admin' });
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.error.code, SINGLE_TENANT_GRANT_CODE);
  assert.equal(SINGLE_TENANT_GRANT_CODE, 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED');
  assert.match(res.body.error.message, /found 2/);
  assert.ok(res.body.error.requestId);
  assert.deepEqual(await rolesOf('u-multi'), [], '被拒的授予不得写 role_assignment');
  const logs = await logsFor('u-multi');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].allowed, false);
  assert.equal(logs[0].action, 'sec.role.grant');
  assert.equal(logs[0].user_id, 'dev', '审计主体为 AUTH_DISABLED 注入的 dev 身份');
  const scope = JSON.parse(logs[0].data_scope);
  assert.equal(scope.reason, SINGLE_TENANT_GRANT_CODE);
  assert.equal(scope.requestId, res.body.error.requestId);
  assert.equal(scope.dataScope.memberTenantCount, 2);
  assert.equal(scope.dataScope.role, 'tenant-gateway-admin');
});

test('AUTH_DISABLED=true 对照：只有 1 个租户的用户授予 tenant-gateway-admin 成功，不写拒绝审计', async () => {
  assert.equal(process.env.AUTH_DISABLED, 'true');
  const res = await assign({ userId: 'u-single', role: 'tenant-gateway-admin' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.user_id, 'u-single');
  assert.deepEqual(await rolesOf('u-single'), ['tenant-gateway-admin']);
  assert.equal((await logsFor('u-single')).filter((l) => l.allowed === false).length, 0);
});
