// EAAGP-003 S0 路由安全硬化：requireTenantAdmin 目标租户校验（成员加入/移除）。
// 覆盖：平台管理员全局放行；租户级管理员仅能管理自己 active 成员资格内的目标租户；
// 非管理员保持既有 tenant_admin_required；AUTH_DISABLED=true 仍执行目标用户/租户校验。
// 使用 Fastify inject + 内存池，不连真实 PostgreSQL。
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';
import { registerAuth } from '../src/auth.ts';

const previousAuthDisabled = process.env.AUTH_DISABLED;

const ADMIN = { userId: 'admin', roles: ['admin'], tenantIds: ['t1'], defaultTenantId: 't1' };
const TENANT_ADMIN = { userId: 'tadmin', roles: ['tenant-admin'], tenantIds: ['t1'], defaultTenantId: 't1' };
const TENANT_GATEWAY_ADMIN = { userId: 'tgadmin', roles: ['tenant-gateway-admin'], tenantIds: ['t1'], defaultTenantId: 't1' };
const OPERATOR = { userId: 'operator', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1' };

beforeEach(() => { process.env.AUTH_DISABLED = 'false'; });
afterEach(() => { process.env.AUTH_DISABLED = previousAuthDisabled; });

function makePool() {
  const calls = [];
  const users = new Map([['admin', 'active'], ['tadmin', 'active'], ['tgadmin', 'active'], ['operator', 'active'], ['u1', 'active'], ['u2', 'active']]);
  const tenants = new Map([['t1', 'active'], ['t2', 'active']]);
  const memberships = [
    { user_id: 'admin', tenant_id: 't1', is_default: true },
    { user_id: 'tadmin', tenant_id: 't1', is_default: true },
    { user_id: 'tgadmin', tenant_id: 't1', is_default: true },
    { user_id: 'operator', tenant_id: 't1', is_default: true },
    { user_id: 'u1', tenant_id: 't1', is_default: true },
  ];
  const client = {
    query: async (sql, args = []) => {
      calls.push({ sql, args });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [{}] };
      if (sql.startsWith('SELECT role FROM role_assignment')) return { rows: [] };
      if (sql.startsWith('UPDATE user_tenants SET is_default=false')) {
        for (const membership of memberships) if (membership.user_id === args[0]) membership.is_default = false;
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO user_tenants')) {
        const membership = { user_id: args[0], tenant_id: args[1], is_default: args[2] };
        const index = memberships.findIndex((item) => item.user_id === args[0] && item.tenant_id === args[1]);
        if (index >= 0) memberships[index] = membership; else memberships.push(membership);
        return { rows: [membership] };
      }
      throw new Error(`unexpected transaction query: ${sql}`);
    },
    release: () => {},
  };
  const query = async (sql, args = []) => {
    calls.push({ sql, args });
    if (sql.includes('(SELECT status FROM users')) {
      return { rows: [{ user_status: users.get(args[0]) ?? null, tenant_status: tenants.get(args[1]) ?? null }] };
    }
    if (sql.startsWith('DELETE FROM user_tenants')) {
      const index = memberships.findIndex((item) => item.user_id === args[0] && item.tenant_id === args[1]);
      return { rows: index >= 0 ? memberships.splice(index, 1) : [] };
    }
    if (sql.startsWith('INSERT INTO authz_log')) return { rows: [] };
    throw new Error(`unexpected query: ${sql}`);
  };
  return { calls, memberships, pool: { query, connect: async () => client } };
}

async function withApp(fn) {
  const state = makePool();
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    if (process.env.AUTH_DISABLED === 'true') { req.auth = { userId: 'dev', roles: ['admin'], tenantIds: ['t1'], defaultTenantId: 't1' }; return; }
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAuth(app, state.pool);
  await app.ready();
  try { return await fn(app, state); } finally { await app.close(); }
}

async function inject(app, method, url, { auth, payload } = {}) {
  const headers = {};
  if (auth !== undefined && auth !== null) headers['x-test-auth'] = JSON.stringify(auth);
  if (payload !== undefined) headers['content-type'] = 'application/json';
  const res = await app.inject({ method, url, headers, payload: payload === undefined ? undefined : payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

const writes = (state) => state.calls.filter((call) => call.sql.includes('INSERT INTO user_tenants') || call.sql.startsWith('DELETE FROM user_tenants'));

test('平台管理员可管理任意 active 租户（不受调用者成员资格限制）', async () => {
  await withApp(async (app, state) => {
    const res = await inject(app, 'PUT', '/auth/users/u2/tenants/t2', { auth: ADMIN, payload: { isDefault: true } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.tenant_id, 't2');
    assert.equal(state.memberships.some((item) => item.user_id === 'u2' && item.tenant_id === 't2'), true);
  });
});

test('租户级管理员只能管理自己 active 成员资格内的目标租户', async () => {
  for (const caller of [TENANT_ADMIN, TENANT_GATEWAY_ADMIN]) {
    await withApp(async (app, state) => {
      const allowed = await inject(app, 'PUT', '/auth/users/u2/tenants/t1', { auth: caller, payload: {} });
      assert.equal(allowed.status, 200, JSON.stringify(allowed.body));

      const denied = await inject(app, 'PUT', '/auth/users/u2/tenants/t2', { auth: caller, payload: {} });
      assert.equal(denied.status, 403, JSON.stringify(denied.body));
      assert.equal(denied.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED');
      assert.ok(denied.body.error.requestId);

      // 拒绝不得写成员关系；写一条拒绝审计（sec.membership.manage）。
      assert.equal(state.memberships.some((item) => item.user_id === 'u2' && item.tenant_id === 't2'), false);
      const denyAudits = state.calls.filter((call) => call.sql.startsWith('INSERT INTO authz_log') && call.args[4] === false);
      assert.equal(denyAudits.length, 1);
      assert.equal(denyAudits[0].args[1], 'user_tenants:u2:t2');
      assert.equal(denyAudits[0].args[2], 'sec.membership.manage');
    });
  }
});

test('租户级管理员没有 tenantIds（无法判定成员资格）时 fail-closed', async () => {
  await withApp(async (app, state) => {
    const res = await inject(app, 'PUT', '/auth/users/u2/tenants/t1', { auth: { userId: 'tadmin', roles: ['tenant-admin'] }, payload: {} });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED');
    assert.equal(writes(state).length, 0);
  });
});

test('非管理员保持既有 tenant_admin_required，且不触碰数据库', async () => {
  await withApp(async (app, state) => {
    const res = await inject(app, 'PUT', '/auth/users/u2/tenants/t1', { auth: OPERATOR, payload: {} });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error, 'tenant_admin_required');
    assert.equal(state.calls.length, 0);
  });
});

test('未认证调用者 401；目标用户/租户非 active 时 404（平台管理员也生效）', async () => {
  await withApp(async (app) => {
    const anonymous = await inject(app, 'PUT', '/auth/users/u2/tenants/t1', { payload: {} });
    assert.equal(anonymous.status, 401, JSON.stringify(anonymous.body));

    const leftUser = await inject(app, 'PUT', '/auth/users/ghost/tenants/t1', { auth: ADMIN, payload: {} });
    assert.equal(leftUser.status, 404, JSON.stringify(leftUser.body));
    assert.equal(leftUser.body.error, 'user_not_active');

    const missingTenant = await inject(app, 'PUT', '/auth/users/u2/tenants/t-missing', { auth: ADMIN, payload: {} });
    assert.equal(missingTenant.status, 404, JSON.stringify(missingTenant.body));
    assert.equal(missingTenant.body.error, 'tenant_not_active');
  });
});

test('DELETE 成员：本人租户允许，他租户拒绝且不删除成员关系', async () => {
  await withApp(async (app, state) => {
    const allowed = await inject(app, 'DELETE', '/auth/users/u1/tenants/t1', { auth: TENANT_ADMIN });
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
    assert.equal(state.memberships.some((item) => item.user_id === 'u1' && item.tenant_id === 't1'), false);

    const denied = await inject(app, 'DELETE', '/auth/users/u1/tenants/t2', { auth: TENANT_ADMIN });
    assert.equal(denied.status, 403, JSON.stringify(denied.body));
    assert.equal(denied.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED');
  });
});

test('AUTH_DISABLED=true：调用者检查跳过，但目标用户/租户校验仍生效', async () => {
  process.env.AUTH_DISABLED = 'true';
  await withApp(async (app, state) => {
    const allowed = await inject(app, 'PUT', '/auth/users/u2/tenants/t2', { payload: {} });
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
    assert.equal(state.memberships.some((item) => item.user_id === 'u2' && item.tenant_id === 't2'), true);

    const missingTenant = await inject(app, 'PUT', '/auth/users/u2/tenants/t-missing', { payload: {} });
    assert.equal(missingTenant.status, 404, JSON.stringify(missingTenant.body));
    assert.equal(missingTenant.body.error, 'tenant_not_active');

    const ghostUser = await inject(app, 'PUT', '/auth/users/ghost/tenants/t1', { payload: {} });
    assert.equal(ghostUser.status, 404, JSON.stringify(ghostUser.body));
    assert.equal(ghostUser.body.error, 'user_not_active');
  });
});
