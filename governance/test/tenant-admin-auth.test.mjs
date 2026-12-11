import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import Fastify from 'fastify';
import { registerAuth } from '../src/auth.ts';
import { tenantScope } from '../src/fleet-auth.ts';

const previousAuthDisabled = process.env.AUTH_DISABLED;
afterEach(() => { process.env.AUTH_DISABLED = previousAuthDisabled; });

function membershipPool(memberships) {
  const calls = [];
  const client = { query: async (sql, args) => {
    calls.push({ sql, args });
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    // TC-SEC-06：成员加入在事务内先取 advisory lock、再查租户级管理角色（本用例中不持有）。
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [{}] };
    if (sql.startsWith('SELECT role FROM role_assignment')) return { rows: [] };
    if (sql.startsWith('UPDATE user_tenants SET is_default=false')) {
      for (const membership of memberships) membership.is_default = false;
      return { rows: [] };
    }
    if (sql.includes('INSERT INTO user_tenants')) {
      const membership = { user_id: args[0], tenant_id: args[1], is_default: args[2] };
      const index = memberships.findIndex((item) => item.tenant_id === args[1]);
      if (index >= 0) memberships[index] = membership;
      else memberships.push(membership);
      return { rows: [membership] };
    }
    throw new Error(`unexpected transaction query: ${sql}`);
  }, release: () => {} };
  return { calls, pool: {
    connect: async () => client,
    query: async (sql, args) => {
      calls.push({ sql, args });
      if (sql.includes('(SELECT status FROM users')) return { rows: [{ user_status: 'active', tenant_status: 'active' }] };
      if (sql.includes('FROM user_tenants ut')) return { rows: memberships.map((item) => ({ ...item, code: item.tenant_id, name: item.tenant_id })) };
      if (sql.startsWith('DELETE FROM user_tenants')) {
        const index = memberships.findIndex((item) => item.user_id === args[0] && item.tenant_id === args[1]);
        return { rows: index >= 0 ? memberships.splice(index, 1) : [] };
      }
      throw new Error(`unexpected query: ${sql}`);
    },
  } };
}

async function authApp(auth, memberships) {
  process.env.AUTH_DISABLED = 'false';
  const harness = membershipPool(memberships);
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    req.auth = typeof auth === 'function' ? auth(req, memberships) : auth;
  });
  registerAuth(app, harness.pool);
  await app.ready();
  return { app, calls: harness.calls };
}

test('non-admin SSO cannot grant or revoke tenant membership', async () => {
  const memberships = [{ user_id: 'alice', tenant_id: 'plant-a', is_default: true }];
  const { app, calls } = await authApp({ userId: 'alice', roles: ['operator'], tenantIds: ['plant-a'] }, memberships);
  try {
    const granted = await app.inject({ method: 'PUT', url: '/auth/users/bob/tenants/plant-b', payload: { isDefault: true } });
    assert.equal(granted.statusCode, 403);
    assert.equal(granted.json().error, 'tenant_admin_required');
    const revoked = await app.inject({ method: 'DELETE', url: '/auth/users/alice/tenants/plant-a' });
    assert.equal(revoked.statusCode, 403);
    assert.equal(memberships.length, 1);
    assert.equal(calls.length, 0);
  } finally { await app.close(); }
});

test('admin can grant and revoke membership and revoked identity fails closed', async () => {
  const memberships = [{ user_id: 'alice', tenant_id: 'plant-a', is_default: true }];
  const auth = (_req, current) => ({
    userId: 'alice', roles: ['admin'],
    tenantIds: current.map((item) => item.tenant_id),
    defaultTenantId: current.find((item) => item.is_default)?.tenant_id,
  });
  const { app } = await authApp(auth, memberships);
  try {
    const granted = await app.inject({ method: 'PUT', url: '/auth/users/alice/tenants/plant-b', payload: { isDefault: true } });
    assert.equal(granted.statusCode, 200, granted.body);
    assert.equal(granted.json().is_default, true);
    assert.equal(memberships.find((item) => item.tenant_id === 'plant-a').is_default, false);
    const tenants = await app.inject({ method: 'GET', url: '/auth/tenants' });
    assert.equal(tenants.statusCode, 200);
    assert.equal(tenants.json().items.length, 2);
    const revoked = await app.inject({ method: 'DELETE', url: '/auth/users/alice/tenants/plant-b' });
    assert.equal(revoked.statusCode, 200, revoked.body);
    assert.equal(memberships.length, 1);
    const removedAll = await app.inject({ method: 'DELETE', url: '/auth/users/alice/tenants/plant-a' });
    assert.equal(removedAll.statusCode, 200);
    assert.throws(() => tenantScope({ auth: auth(null, memberships) }), (error) => error.code === 'TENANT_MEMBERSHIP_REQUIRED');
    const empty = await app.inject({ method: 'GET', url: '/auth/tenants' });
    assert.deepEqual(empty.json().items, []);
  } finally { await app.close(); }
});
