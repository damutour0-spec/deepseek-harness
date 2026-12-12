// TC-D3-SEC-05 方案 C 授予侧（SEC，2026-11-13）：POST /roles/assign 授予租户级网关管理角色
// （tenant-gateway-admin / 旧名 tenant-admin）时，被授予用户必须恰好属于一个 active 租户，否则 403
// TENANT_ADMIN_SINGLE_TENANT_REQUIRED，并写 allowed=false 的 authz_log（action=sec.role.grant）。
// 真实 PostgreSQL（embedded-postgres），数据库端口和 HTTP 端口均为动态端口，数据目录按 pid 独立、非持久。
// 只建本测试需要的表（结构取自 db/schema.sql 与 migration-v31-detailed2 / migration-v31-tenant-authz），不执行 db/migrations.mjs。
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
const DB = 'mfg_sec_role_grant_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;
const faults = { membership: false, audit: false };

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close((e) => (e ? reject(e) : resolve(port))); });
  });
}

before(async () => {
  try {
    process.env.AUTH_DISABLED = 'false';
    const port = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: join(HERE, `../.pgdata-test-sec-role-grant-${process.pid}`),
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
    await rawPool.query(`INSERT INTO tenants (id, code, status) VALUES ('t1','t1','active'), ('t2','t2','active'), ('t9','t9','suspended')`);
    for (const id of ['u-single', 'u-multi', 'u-none', 'u-inactive-extra', 'u-alias-single']) {
      await rawPool.query('INSERT INTO users (id, name) VALUES ($1,$1)', [id]);
    }
    await rawPool.query(`INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES
      ('u-single','t1',true), ('u-multi','t1',true), ('u-multi','t2',false),
      ('u-inactive-extra','t1',true), ('u-inactive-extra','t9',false), ('u-alias-single','t2',true)`);
    // 包装 pool：按开关注入成员资格查询失败、审计写入失败。
    const faulty = (target) => async (sql, args) => {
      if (faults.membership && /FROM user_tenants/.test(sql)) throw new Error('membership lookup down');
      if (faults.audit && /^INSERT INTO authz_log/.test(sql)) throw new Error('audit down');
      return target.query(sql, args);
    };
    // TC-SEC-06：授予路径改为事务内执行（pool.connect），客户端查询同样注入故障。
    const pool = {
      query: faulty(rawPool),
      connect: async () => {
        const client = await rawPool.connect();
        return { query: faulty(client), release: () => client.release() };
      },
    };
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      const raw = req.headers['x-test-auth'];
      if (typeof raw === 'string') req.auth = JSON.parse(raw);
    });
    registerPolicy(app, pool);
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

const granter = { userId: 'root', roles: ['admin'], tenantIds: ['t1'] };

async function assign(body) {
  const res = await fetch(`${baseUrl}/roles/assign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-auth': JSON.stringify(granter) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function rolesOf(userId) {
  const { rows } = await rawPool.query('SELECT role FROM role_assignment WHERE user_id=$1 ORDER BY role', [userId]);
  return rows.map((r) => r.role);
}

async function denyLogsFor(userId) {
  const { rows } = await rawPool.query(
    'SELECT * FROM authz_log WHERE resource=$1 AND allowed=false ORDER BY id', [`role_assignment:${userId}`],
  );
  return rows;
}

function assertDenied(res) {
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.error.code, SINGLE_TENANT_GRANT_CODE);
  assert.equal(SINGLE_TENANT_GRANT_CODE, 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED');
  assert.ok(res.body.error.requestId);
}

test('单租户用户：授予 tenant-gateway-admin 成功，不写拒绝审计', async () => {
  const res = await assign({ userId: 'u-single', role: 'tenant-gateway-admin' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.user_id, 'u-single');
  assert.deepEqual(await rolesOf('u-single'), ['tenant-gateway-admin']);
  assert.equal((await denyLogsFor('u-single')).length, 0);
});

test('多租户用户：授予 tenant-gateway-admin 被拒，写 1 条拒绝审计，不写 role_assignment', async () => {
  const res = await assign({ userId: 'u-multi', role: 'tenant-gateway-admin' });
  assertDenied(res);
  assert.match(res.body.error.message, /found 2/);
  assert.deepEqual(await rolesOf('u-multi'), []);
  const logs = await denyLogsFor('u-multi');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].user_id, 'root');
  assert.equal(logs[0].action, 'sec.role.grant');
  const scope = JSON.parse(logs[0].data_scope);
  assert.equal(scope.reason, SINGLE_TENANT_GRANT_CODE);
  assert.equal(scope.requestId, res.body.error.requestId);
  assert.deepEqual(scope.dataScope, { targetUserId: 'u-multi', role: 'tenant-gateway-admin', memberTenantCount: 2 });
});

test('无租户用户：被拒并写拒绝审计', async () => {
  const res = await assign({ userId: 'u-none', role: 'tenant-gateway-admin' });
  assertDenied(res);
  assert.match(res.body.error.message, /found 0/);
  assert.deepEqual(await rolesOf('u-none'), []);
  const logs = await denyLogsFor('u-none');
  assert.equal(logs.length, 1);
  assert.equal(JSON.parse(logs[0].data_scope).dataScope.memberTenantCount, 0);
});

test('别名 tenant-admin（含大小写、空白变体）同样被拦', async () => {
  for (const role of ['tenant-admin', ' Tenant-Admin ', 'TENANT-GATEWAY-ADMIN']) {
    const res = await assign({ userId: 'u-multi', role });
    assertDenied(res);
  }
  assert.deepEqual(await rolesOf('u-multi'), []);
  assert.equal((await denyLogsFor('u-multi')).length, 1 + 3);
  // 别名授予给单租户用户可以成功
  const ok = await assign({ userId: 'u-alias-single', role: 'tenant-admin' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(await rolesOf('u-alias-single'), ['tenant-admin']);
});

test('其他角色不受影响：多租户 / 无租户用户仍可授予 operator 等角色', async () => {
  const before = await rawPool.query('SELECT count(*)::int AS n FROM authz_log');
  const beforeDeny = await rawPool.query('SELECT count(*)::int AS n FROM authz_log WHERE allowed=false');
  for (const [userId, role] of [['u-multi', 'operator'], ['u-none', 'security-approver'], ['u-multi', 'admin']]) {
    const res = await assign({ userId, role });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  assert.deepEqual(await rolesOf('u-multi'), ['admin', 'operator']);
  assert.deepEqual(await rolesOf('u-none'), ['security-approver']);
  const afterCount = await rawPool.query('SELECT count(*)::int AS n FROM authz_log');
  // TC-SEC-06 第 4 条：允许授予也写审计（sec.role.grant，allowed=true），3 次授予各 1 条，无拒绝审计。
  assert.equal(afterCount.rows[0].n, before.rows[0].n + 3);
  const afterDeny = await rawPool.query('SELECT count(*)::int AS n FROM authz_log WHERE allowed=false');
  assert.equal(afterDeny.rows[0].n, beforeDeny.rows[0].n);
});

test('非 active 租户不计入：1 个 active + 1 个 suspended 视为单租户，授予成功', async () => {
  const res = await assign({ userId: 'u-inactive-extra', role: 'tenant-gateway-admin' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(await rolesOf('u-inactive-extra'), ['tenant-gateway-admin']);
});

test('无法判定：userId 缺失、成员资格查询失败，一律 fail-closed', async () => {
  // TC-SEC-06（Manager 19:23）：缺 userId 改为 400 ROLE_GRANT_INVALID（返回码变更，原为 403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED）。
  const missing = await assign({ role: 'tenant-gateway-admin' });
  assert.equal(missing.status, 400, JSON.stringify(missing.body));
  assert.equal(missing.body.error.code, 'ROLE_GRANT_INVALID');
  assert.equal((await denyLogsFor('unknown')).length, 1);

  // TC-SEC-06（Manager 19:23）：成员资格查询失败改为 403 AUTHZ_DENIED（原为 TENANT_ADMIN_SINGLE_TENANT_REQUIRED）。
  faults.membership = true;
  try {
    const res = await assign({ userId: 'u-single', role: 'tenant-admin' });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHZ_DENIED');
    assert.match(res.body.error.message, /lookup failed/);
  } finally { faults.membership = false; }
  assert.deepEqual(await rolesOf('u-single'), ['tenant-gateway-admin']);
  const logs = await denyLogsFor('u-single');
  assert.equal(logs.length, 1);
  assert.equal(JSON.parse(logs[0].data_scope).dataScope.memberTenantCount, null);
});

test('审计写入失败不吞掉拒绝：仍返回 403，且不写 role_assignment', async () => {
  faults.audit = true;
  try {
    const res = await assign({ userId: 'u-multi', role: 'tenant-gateway-admin' });
    assertDenied(res);
  } finally { faults.audit = false; }
  assert.deepEqual(await rolesOf('u-multi'), ['admin', 'operator']);
});
