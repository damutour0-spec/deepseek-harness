// EAAGP-003 S1（P0-4 修订）：`role_assignment` 租户化 —— expand + backfill + 租户化读取。
// 覆盖：
//   1) Migration expand：tenant_id 可空列 + 索引；旧主键 (user_id, role) 保留；
//   2) backfill：user_tenants 为权威来源（active 租户、优先 is_default），无 active 成员 → global quarantine；
//      回填后 0 空值；旧主键下一期不为同一 (user_id, role) 展开多行（swap 二期）；
//   3) 迁移可重跑（幂等）；
//   4) GET /roles/:user 租户化读取（tenant 选择、成员校验、global quarantine 不可读、未选定 tenant fail-closed）；
//   5) POST /roles/assign 写租户（单租户校验、默认租户、global quarantine）；
//   6) PUT /auth/users/:userId/tenants/:tenantId 的跨租户跨度判定读取带 tenant（t1 持 tenant-admin → 加入 t2 被拒）。
// 真实 PostgreSQL（embedded-postgres）+ 迁移；数据目录按 pid 独立、非持久。全量运行请加 --test-concurrency=1。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { GLOBAL_TENANT_ID, SINGLE_TENANT_GRANT_CODE, registerPolicy } from '../src/policy.ts';
import { registerAuth } from '../src/auth.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_role_assignment_tenant_test';
const USER = 'mfg';
const PASS = 'mfg';
const MIGRATION = 'migration-v35-role-assignment-tenant.sql';
const PG_DIR = join(HERE, `../.pgdata-test-role-assignment-tenant-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ADMIN = { userId: 'root', roles: ['admin'], tenantIds: ['t1', 't2'], defaultTenantId: 't1' };

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function applyMigrations(db, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of files) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(db, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }
  }
}

const rowsByUser = async (userId) => (await rawPool.query(
  'SELECT role, tenant_id FROM role_assignment WHERE user_id=$1 ORDER BY role', [userId],
)).rows;

async function rolesOf(userId, tenantId) {
  const { rows } = await rawPool.query(
    'SELECT role FROM role_assignment WHERE user_id=$1 AND tenant_id=$2', [userId, tenantId],
  );
  return rows.map((row) => row.role).sort();
}

async function distribution() {
  const { rows } = await rawPool.query(
    'SELECT tenant_id, count(*)::int AS n FROM role_assignment GROUP BY tenant_id ORDER BY tenant_id',
  );
  return Object.fromEntries(rows.map((row) => [row.tenant_id, row.n]));
}

const authHeaders = (auth) => ({ 'x-test-auth': JSON.stringify(auth) });

async function getRoles(userId, auth, query = '') {
  const res = await fetch(`${baseUrl}/roles/${userId}${query}`, { headers: authHeaders(auth) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function assign(auth, body) {
  const res = await fetch(`${baseUrl}/roles/assign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(auth) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function joinTenant(userId, tenantId, auth = ADMIN) {
  const res = await fetch(`${baseUrl}/auth/users/${userId}/tenants/${tenantId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...authHeaders(auth) },
    body: '{}',
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  try {
    process.env.AUTH_DISABLED = 'false';
    const port = await freePort();
    epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);

    const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
    await client.connect();
    const { migrations } = await import('../db/migrations.mjs');
    const registered = migrations.indexOf(MIGRATION);
    assert.ok(registered >= 0, `${MIGRATION} must be registered in db/migrations.mjs`);
    assert.equal(migrations.lastIndexOf(MIGRATION), registered, `${MIGRATION} must be registered exactly once`);
    // 先建到 v35 之前的 schema，再写入「历史全局 role_assignment」，最后单独应用 v35 验证 expand/backfill。
    await applyMigrations(client, migrations.slice(0, registered));
    await client.query(`INSERT INTO tenants (id, code, name, status) VALUES
      ('t1','t1','Tenant 1','active'), ('t2','t2','Tenant 2','active'), ('t9','t9','Tenant 9','suspended')`);
    await client.query(`INSERT INTO users (id, name, status) VALUES
      ('u-default','u-default','active'), ('u-single','u-single','active'), ('u-nodefault','u-nodefault','active'),
      ('u-none','u-none','active'), ('u-suspended','u-suspended','active'), ('u-holder','u-holder','active'),
      ('u-plain','u-plain','active'), ('u-grant','u-grant','active'), ('u-multi2','u-multi2','active')`);
    await client.query(`INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES
      ('u-default','t1',true), ('u-default','t2',false),
      ('u-single','t1',true),
      ('u-nodefault','t2',false),
      ('u-suspended','t9',false),
      ('u-holder','t1',true),
      ('u-plain','t1',true),
      ('u-grant','t2',true),
      ('u-multi2','t1',true), ('u-multi2','t2',false)`);
    // 历史行：expand 前只有 (user_id, role)。
    await client.query(`INSERT INTO role_assignment (user_id, role) VALUES
      ('u-default','operator'), ('u-default','auditor'), ('u-single','tenant-gateway-admin'),
      ('u-nodefault','operator'), ('u-none','operator'), ('u-suspended','auditor'), ('u-holder','tenant-admin')`);
    await applyMigrations(client, [MIGRATION]);
    await client.end();

    rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 4 });

    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      const raw = req.headers['x-test-auth'];
      if (typeof raw === 'string') req.auth = JSON.parse(raw);
    });
    registerPolicy(app, rawPool);
    registerAuth(app, rawPool);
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
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('expand：tenant_id 列可空 + 租户索引；旧 (user_id, role) 主键保留', async () => {
  const column = await rawPool.query(
    `SELECT is_nullable FROM information_schema.columns WHERE table_name='role_assignment' AND column_name='tenant_id'`,
  );
  assert.equal(column.rows.length, 1, 'tenant_id column must exist');
  assert.equal(column.rows[0].is_nullable, 'YES', 'expand 阶段 tenant_id 必须可空（swap 二期才收紧）');

  const index = await rawPool.query(
    `SELECT indexname FROM pg_indexes WHERE tablename='role_assignment' AND indexname='idx_role_assignment_tenant'`,
  );
  assert.equal(index.rows.length, 1, 'tenant index must exist');

  const pk = await rawPool.query(`SELECT a.attname FROM pg_index i
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='role_assignment'::regclass AND i.indisprimary ORDER BY a.attnum`);
  assert.deepEqual(pk.rows.map((row) => row.attname), ['user_id', 'role'], 'expand 阶段旧主键必须保留');
});

test('backfill：user_tenants 权威、默认租户优先、无 active 成员 → global quarantine、0 空值', async () => {
  assert.deepEqual(await rowsByUser('u-default'), [
    { role: 'auditor', tenant_id: 't1' },
    { role: 'operator', tenant_id: 't1' },
  ]);
  assert.deepEqual(await rowsByUser('u-single'), [{ role: 'tenant-gateway-admin', tenant_id: 't1' }]);
  assert.deepEqual(await rowsByUser('u-nodefault'), [{ role: 'operator', tenant_id: 't2' }], '无 default 时取唯一 active 租户');
  assert.deepEqual(await rowsByUser('u-none'), [{ role: 'operator', tenant_id: GLOBAL_TENANT_ID }], '无成员 → global quarantine');
  assert.deepEqual(await rowsByUser('u-suspended'), [{ role: 'auditor', tenant_id: GLOBAL_TENANT_ID }], 'suspended 租户不计入');
  assert.deepEqual(await rowsByUser('u-holder'), [{ role: 'tenant-admin', tenant_id: 't1' }]);

  const nulls = await rawPool.query('SELECT count(*)::int AS n FROM role_assignment WHERE tenant_id IS NULL');
  assert.equal(nulls.rows[0].n, 0, '回填后 tenant_id 必须 0 空值');
  assert.deepEqual(await distribution(), { global: 2, t1: 4, t2: 1 });

  // 旧主键一期仍在：同一 (user_id, role) 不能展开成 t1/t2 两行，多租户展开留到 swap 二期。
  const expanded = await rawPool.query(
    `SELECT count(*)::int AS n FROM role_assignment WHERE user_id='u-default' AND role='operator'`,
  );
  assert.equal(expanded.rows[0].n, 1, 'expand 阶段受旧主键约束，不展开多租户行');
});

test('幂等：迁移可重跑，行数/分布/空值不变', async () => {
  const before = await distribution();
  await applyMigrations(rawPool, [MIGRATION]);
  await applyMigrations(rawPool, [MIGRATION]);
  assert.deepEqual(await distribution(), before);
  const nulls = await rawPool.query('SELECT count(*)::int AS n FROM role_assignment WHERE tenant_id IS NULL');
  assert.equal(nulls.rows[0].n, 0);
  assert.deepEqual(await rowsByUser('u-none'), [{ role: 'operator', tenant_id: GLOBAL_TENANT_ID }]);
});

test('租户化读取：GET /roles/:user 按 tenant 过滤；成员校验、quarantine 与未选租户 fail-closed', async () => {
  const tenant1 = await getRoles('u-default', ADMIN, '?tenantId=t1');
  assert.equal(tenant1.status, 200, JSON.stringify(tenant1.body));
  assert.deepEqual([...tenant1.body].sort(), ['auditor', 'operator']);

  const tenant2 = await getRoles('u-default', ADMIN, '?tenantId=t2');
  assert.equal(tenant2.status, 200, JSON.stringify(tenant2.body));
  assert.deepEqual(tenant2.body, [], '其他租户的角色行不得泄露');

  const fallback = await getRoles('u-default', ADMIN);
  assert.equal(fallback.status, 200, JSON.stringify(fallback.body));
  assert.deepEqual([...fallback.body].sort(), ['auditor', 'operator'], '未传 tenantId 时用 defaultTenantId');

  const self = { userId: 'u-single', roles: ['tenant-gateway-admin'], tenantIds: ['t1'], defaultTenantId: 't1' };
  assert.deepEqual((await getRoles('u-single', self)).body, ['tenant-gateway-admin']);
  const foreign = await getRoles('u-single', self, '?tenantId=t2');
  assert.equal(foreign.status, 403, JSON.stringify(foreign.body));
  assert.equal(foreign.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED');

  const quarantine = await getRoles('u-none', ADMIN, '?tenantId=global');
  assert.equal(quarantine.status, 403, JSON.stringify(quarantine.body));
  assert.equal(quarantine.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED', 'global quarantine 桶不可通过角色 API 读取');
  assert.deepEqual((await getRoles('u-none', ADMIN, '?tenantId=t1')).body, [], 'quarantine 行不得作为任何租户角色返回');

  const multiWithoutDefault = { userId: 'u-default', roles: [], tenantIds: ['t1', 't2'], defaultTenantId: null };
  const ambiguous = await getRoles('u-default', multiWithoutDefault);
  assert.equal(ambiguous.status, 403, JSON.stringify(ambiguous.body));
  assert.equal(ambiguous.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED', '未选定 tenant 时 fail-closed');

  const invalid = await getRoles('u-default', ADMIN, '?tenantId=');
  assert.equal(invalid.status, 400, JSON.stringify(invalid.body));
  assert.equal(invalid.body.error.code, 'TENANT_ID_INVALID');
});

test('授予写租户：单租户校验生效、多租户写默认租户、无成员写 global quarantine', async () => {
  // 多租户用户授予租户级管理角色 → 仍被方案 C 拒绝，且不写 role_assignment。
  const denied = await assign(ADMIN, { userId: 'u-multi2', role: 'tenant-gateway-admin' });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, SINGLE_TENANT_GRANT_CODE);
  assert.deepEqual(await rolesOf('u-multi2', 't1'), []);

  // 单租户用户 → 写入其唯一 active 租户。
  const granted = await assign(ADMIN, { userId: 'u-grant', role: 'tenant-gateway-admin' });
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  assert.equal(granted.body.tenant_id, 't2');
  assert.deepEqual(await rolesOf('u-grant', 't2'), ['tenant-gateway-admin']);

  // 多租户普通角色 → 写默认租户（t1），不写 global。
  const defaultGrant = await assign(ADMIN, { userId: 'u-multi2', role: 'operator' });
  assert.equal(defaultGrant.status, 200, JSON.stringify(defaultGrant.body));
  assert.equal(defaultGrant.body.tenant_id, 't1');
  assert.deepEqual(await rolesOf('u-multi2', 't1'), ['operator']);

  // 无 active 成员 → global quarantine。
  const quarantined = await assign(ADMIN, { userId: 'u-none', role: 'auditor' });
  assert.equal(quarantined.status, 200, JSON.stringify(quarantined.body));
  assert.equal(quarantined.body.tenant_id, GLOBAL_TENANT_ID);
  assert.deepEqual(await rolesOf('u-none', GLOBAL_TENANT_ID), ['auditor', 'operator']);
});

test('成员加入侧：跨租户跨度判定读取 role_assignment 时带 tenant（t1 持 tenant-admin → 加入 t2 被拒）', async () => {
  const denied = await joinTenant('u-holder', 't2');
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, SINGLE_TENANT_GRANT_CODE);
  const tenants = await rawPool.query('SELECT tenant_id FROM user_tenants WHERE user_id=$1 ORDER BY tenant_id', ['u-holder']);
  assert.deepEqual(tenants.rows.map((row) => row.tenant_id), ['t1']);

  // 无租户级管理角色的用户仍可加入第二个租户。
  const allowed = await joinTenant('u-plain', 't2');
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.tenant_id, 't2');
});
