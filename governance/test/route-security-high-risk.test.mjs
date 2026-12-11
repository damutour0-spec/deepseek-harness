// EAAGP-003 S0 路由安全硬化（独立安全卡）：
// 6 条高危路由的调用者校验（allow / deny），AUTH_DISABLED=true 与 false 两种口径。
// 使用 Fastify inject + 内存池，不启动 HTTP 端口、不连真实 PostgreSQL；企业微信 fetch 用本地 stub。
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';
import { registerAuth } from '../src/auth.ts';
import { registerPolicy } from '../src/policy.ts';
import { registerAudit } from '../src/audit.ts';

const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousFetch = globalThis.fetch;

const ADMIN = { userId: 'admin', roles: ['admin'], tenantIds: ['t1'], defaultTenantId: 't1' };
const AUDITOR = { userId: 'auditor', roles: ['auditor'], tenantIds: ['t1'], defaultTenantId: 't1' };
const ALICE = { userId: 'alice', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1' };
const BOB = { userId: 'bob', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1' };
const NODE = { nodeId: 'node-1', tenantId: 't1', fingerprint: 'AA:BB' };
const SERVICE = { serviceId: 'sec', serviceTenantId: 't1', fingerprint: 'CC:DD' };
const DEV = { userId: 'dev', roles: ['admin'], tenantIds: ['t1'], defaultTenantId: 't1' };

beforeEach(() => { process.env.AUTH_DISABLED = 'false'; });
afterEach(() => {
  process.env.AUTH_DISABLED = previousAuthDisabled;
  globalThis.fetch = previousFetch;
});

const jsonResponse = (data) => ({ json: async () => data });

function wecomStub() {
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('gettoken')) return jsonResponse({ access_token: 'test-token' });
    if (target.includes('department/list')) return jsonResponse({ department: [] });
    if (target.includes('user/simplelist')) return jsonResponse({ userlist: [] });
    if (target.includes('user/get')) return jsonResponse({ userid: 'u1', name: 'U1', status: 1, department: [1] });
    throw new Error(`unexpected fetch: ${target}`);
  };
}

function makePool() {
  const calls = [];
  const users = new Map([['admin', 'active'], ['auditor', 'active'], ['alice', 'active'], ['bob', 'active'], ['u1', 'active'], ['u2', 'active']]);
  const roles = new Map([['admin', [{ role: 'admin' }]], ['auditor', [{ role: 'auditor' }]], ['alice', [{ role: 'operator' }]], ['bob', [{ role: 'operator' }]]]);
  const query = async (sql, args = []) => {
    calls.push({ sql, args });
    if (sql.startsWith('INSERT INTO authz_log')) return { rows: [] };
    if (sql.startsWith('INSERT INTO org_sync_run')) return { rows: [{ id: 99 }] };
    if (sql.startsWith('UPDATE org_sync_run')) return { rows: [] };
    if (sql.startsWith('INSERT INTO users')) return { rows: [] };
    if (sql.startsWith('SELECT * FROM org_sync_run')) return { rows: [{ id: 1, mode: 'full' }] };
    if (sql.startsWith('SELECT * FROM run_ledger')) return { rows: [{ id: 1, when_ts: '2026-11-17T00:00:00.000Z', summary: 'ledger' }] };
    if (sql.startsWith('SELECT * FROM authz_log')) return { rows: [{ id: 1, when_ts: '2026-11-17T00:00:00.000Z', action: 'sec.membership.read', allowed: true }] };
    if (sql.startsWith('SELECT status FROM users')) {
      const status = users.get(args[0]);
      return { rows: status ? [{ status }] : [] };
    }
    if (sql.startsWith("UPDATE users SET status='left'")) {
      users.set(args[0], 'left');
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM role_assignment')) return { rows: [] };
    if (sql.startsWith('SELECT role FROM role_assignment')) return { rows: roles.get(args[0]) ?? [] };
    throw new Error(`unexpected query: ${sql}`);
  };
  return { calls, users, query, connect: async () => ({ query, release: () => {} }) };
}

async function newApp(pool) {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    // 与 index.ts:80 一致：AUTH_DISABLED=true 注入 dev 身份并跳过认证。
    if (process.env.AUTH_DISABLED === 'true') { req.auth = DEV; return; }
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAuth(app, pool);
  registerPolicy(app, pool);
  registerAudit(app, pool);
  await app.ready();
  return app;
}

async function inject(app, method, url, { auth, payload } = {}) {
  const headers = {};
  if (auth !== undefined && auth !== null) headers['x-test-auth'] = JSON.stringify(auth);
  if (payload !== undefined) headers['content-type'] = 'application/json';
  const res = await app.inject({ method, url, headers, payload: payload === undefined ? undefined : payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function withApp(fn) {
  const pool = makePool();
  const app = await newApp(pool);
  try { return await fn(app, pool); } finally { await app.close(); }
}

const audits = (pool, allowed) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authz_log') && call.args[4] === allowed);
const errorCode = (body) => body?.error?.code ?? body?.error;

// ==================== AUTH_DISABLED=false ====================

test('POST /auth/sync：平台管理员 allow，写 allow 审计（sec.identity.sync）', async () => {
  wecomStub();
  await withApp(async (app, pool) => {
    const res = await inject(app, 'POST', '/auth/sync', { auth: ADMIN, payload: { userids: ['u1'] } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.mode, 'incremental');
    assert.equal(res.body.runId, 99);
    const allowed = audits(pool, true);
    assert.equal(allowed.length, 1);
    assert.equal(allowed[0].args[0], 'admin');
    assert.equal(allowed[0].args[1], 'org_sync_run:*');
    assert.equal(allowed[0].args[2], 'sec.identity.sync');
  });
});

test('POST /auth/sync：operator / 未认证 / node 身份均 deny，并写拒绝审计', async () => {
  wecomStub();
  await withApp(async (app, pool) => {
    const asOperator = await inject(app, 'POST', '/auth/sync', { auth: ALICE, payload: { userids: ['u1'] } });
    assert.equal(asOperator.status, 403, JSON.stringify(asOperator.body));
    assert.equal(errorCode(asOperator.body), 'ACTION_DENIED');
    assert.equal(audits(pool, false).length, 1);
    assert.equal(audits(pool, false)[0].args[2], 'sec.identity.sync');

    const anonymous = await inject(app, 'POST', '/auth/sync', { payload: { userids: ['u1'] } });
    assert.equal(anonymous.status, 401, JSON.stringify(anonymous.body));
    assert.equal(errorCode(anonymous.body), 'AUTHENTICATION_REQUIRED');

    const asNode = await inject(app, 'POST', '/auth/sync', { auth: NODE, payload: { userids: ['u1'] } });
    assert.equal(asNode.status, 403, JSON.stringify(asNode.body));
    assert.equal(errorCode(asNode.body), 'ACTION_DENIED');
    assert.equal(pool.calls.filter((call) => call.sql.startsWith('INSERT INTO org_sync_run')).length, 0);
  });
});

test('POST /auth/sync：userids 非字符串数组 → 400 AUTH_SYNC_INVALID，不启动同步', async () => {
  wecomStub();
  await withApp(async (app, pool) => {
    const res = await inject(app, 'POST', '/auth/sync', { auth: ADMIN, payload: { userids: 'u1' } });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(errorCode(res.body), 'AUTH_SYNC_INVALID');
    assert.equal(pool.calls.filter((call) => call.sql.startsWith('INSERT INTO org_sync_run')).length, 0);
    assert.equal(audits(pool, false).length, 1);
  });
});

test('POST /auth/revoke：平台管理员 allow，目标 active 用户被吊销并写 allow 审计', async () => {
  await withApp(async (app, pool) => {
    const res = await inject(app, 'POST', '/auth/revoke', { auth: ADMIN, payload: { userId: 'u1' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.revoked, true);
    assert.equal(pool.users.get('u1'), 'left');
    const allowed = audits(pool, true);
    assert.equal(allowed.length, 1);
    assert.equal(allowed[0].args[1], 'user:u1');
    assert.equal(allowed[0].args[2], 'sec.identity.sync');
  });
});

test('POST /auth/revoke：operator deny；admin 对不存在/非 active 目标 404；缺 userId 400', async () => {
  await withApp(async (app, pool) => {
    const asOperator = await inject(app, 'POST', '/auth/revoke', { auth: ALICE, payload: { userId: 'u1' } });
    assert.equal(asOperator.status, 403, JSON.stringify(asOperator.body));
    assert.equal(errorCode(asOperator.body), 'ACTION_DENIED');
    assert.equal(pool.users.get('u1'), 'active');

    const ghost = await inject(app, 'POST', '/auth/revoke', { auth: ADMIN, payload: { userId: 'ghost' } });
    assert.equal(ghost.status, 404, JSON.stringify(ghost.body));
    assert.equal(errorCode(ghost.body), 'RESOURCE_NOT_FOUND');
    assert.equal(audits(pool, false).length, 2);

    const missing = await inject(app, 'POST', '/auth/revoke', { auth: ADMIN, payload: {} });
    assert.equal(missing.status, 400, JSON.stringify(missing.body));
    assert.equal(errorCode(missing.body), 'AUTH_REVOKE_INVALID');
    assert.equal(pool.users.get('u1'), 'active');
  });
});

test('GET /roles/:user：平台管理员与本人 allow，其他用户 deny 且不查询目标存在性', async () => {
  await withApp(async (app, pool) => {
    const asAdmin = await inject(app, 'GET', '/roles/alice', { auth: ADMIN });
    assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
    assert.deepEqual(asAdmin.body, ['operator']);

    const self = await inject(app, 'GET', '/roles/alice', { auth: ALICE });
    assert.equal(self.status, 200, JSON.stringify(self.body));

    pool.calls.length = 0;
    const other = await inject(app, 'GET', '/roles/bob', { auth: ALICE });
    assert.equal(other.status, 403, JSON.stringify(other.body));
    assert.equal(errorCode(other.body), 'ACTION_DENIED');
    assert.equal(pool.calls.filter((call) => call.sql.startsWith('SELECT status FROM users')).length, 0, 'deny must precede target lookup');

    const anonymous = await inject(app, 'GET', '/roles/alice');
    assert.equal(anonymous.status, 401, JSON.stringify(anonymous.body));

    const ghost = await inject(app, 'GET', '/roles/ghost', { auth: ADMIN });
    assert.equal(ghost.status, 404, JSON.stringify(ghost.body));
    assert.equal(errorCode(ghost.body), 'RESOURCE_NOT_FOUND');
  });
});

test('GET /auth/sync-runs：平台管理员 allow；operator deny；非法 limit 400', async () => {
  await withApp(async (app) => {
    const allowed = await inject(app, 'GET', '/auth/sync-runs', { auth: ADMIN });
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
    assert.deepEqual(allowed.body, [{ id: 1, mode: 'full' }]);

    const denied = await inject(app, 'GET', '/auth/sync-runs', { auth: ALICE });
    assert.equal(denied.status, 403, JSON.stringify(denied.body));
    assert.equal(errorCode(denied.body), 'ACTION_DENIED');

    const invalid = await inject(app, 'GET', '/auth/sync-runs?limit=abc', { auth: ADMIN });
    assert.equal(invalid.status, 400, JSON.stringify(invalid.body));
    assert.equal(errorCode(invalid.body), 'SYNC_RUNS_QUERY_INVALID');
  });
});

test('GET /audit/events：admin/auditor allow，operator deny；非法 limit/since 400', async () => {
  await withApp(async (app) => {
    const asAdmin = await inject(app, 'GET', '/audit/events?limit=10', { auth: ADMIN });
    assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
    assert.equal(asAdmin.body.events.length, 1);

    const asAuditor = await inject(app, 'GET', '/audit/events?since=2026-11-17T00:00:00.000Z', { auth: AUDITOR });
    assert.equal(asAuditor.status, 200, JSON.stringify(asAuditor.body));

    const denied = await inject(app, 'GET', '/audit/events', { auth: ALICE });
    assert.equal(denied.status, 403, JSON.stringify(denied.body));
    assert.equal(errorCode(denied.body), 'ACTION_DENIED');

    const badLimit = await inject(app, 'GET', '/audit/events?limit=0', { auth: ADMIN });
    assert.equal(badLimit.status, 400, JSON.stringify(badLimit.body));
    assert.equal(errorCode(badLimit.body), 'AUDIT_QUERY_INVALID');

    const badSince = await inject(app, 'GET', '/audit/events?since=not-a-date', { auth: ADMIN });
    assert.equal(badSince.status, 400, JSON.stringify(badSince.body));
    assert.equal(errorCode(badSince.body), 'AUDIT_QUERY_INVALID');
  });
});

test('GET /audit/authz：admin/auditor allow，operator deny；service 身份 deny', async () => {
  await withApp(async (app) => {
    const asAdmin = await inject(app, 'GET', '/audit/authz', { auth: ADMIN });
    assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
    const asAuditor = await inject(app, 'GET', '/audit/authz', { auth: AUDITOR });
    assert.equal(asAuditor.status, 200, JSON.stringify(asAuditor.body));
    const denied = await inject(app, 'GET', '/audit/authz', { auth: ALICE });
    assert.equal(denied.status, 403, JSON.stringify(denied.body));
    assert.equal(errorCode(denied.body), 'ACTION_DENIED');
    const asService = await inject(app, 'GET', '/audit/authz', { auth: SERVICE });
    assert.equal(asService.status, 403, JSON.stringify(asService.body));
    assert.equal(errorCode(asService.body), 'ACTION_DENIED');
  });
});

// ==================== AUTH_DISABLED=true ====================
// 口径：只跳过调用者身份/角色校验（index.ts 注入 dev admin）；目标对象与参数校验仍生效。

test('AUTH_DISABLED=true：6 条路由 allow（dev 身份），且 allow 审计主体为 dev', async () => {
  process.env.AUTH_DISABLED = 'true';
  wecomStub();
  await withApp(async (app, pool) => {
    assert.equal((await inject(app, 'POST', '/auth/sync', { payload: { userids: ['u1'] } })).status, 200);
    const syncAudit = audits(pool, true).find((call) => call.args[2] === 'sec.identity.sync');
    assert.equal(syncAudit.args[0], 'dev');
    assert.equal((await inject(app, 'POST', '/auth/revoke', { payload: { userId: 'u2' } })).status, 200);
    assert.equal((await inject(app, 'GET', '/roles/alice')).status, 200);
    assert.equal((await inject(app, 'GET', '/auth/sync-runs')).status, 200);
    assert.equal((await inject(app, 'GET', '/audit/events')).status, 200);
    assert.equal((await inject(app, 'GET', '/audit/authz')).status, 200);
  });
});

test('AUTH_DISABLED=true：6 条路由 deny（目标/参数校验仍生效）', async () => {
  process.env.AUTH_DISABLED = 'true';
  wecomStub();
  await withApp(async (app, pool) => {
    const badSync = await inject(app, 'POST', '/auth/sync', { payload: { userids: 'u1' } });
    assert.equal(badSync.status, 400, JSON.stringify(badSync.body));
    assert.equal(errorCode(badSync.body), 'AUTH_SYNC_INVALID');

    const badRevoke = await inject(app, 'POST', '/auth/revoke', { payload: {} });
    assert.equal(badRevoke.status, 400, JSON.stringify(badRevoke.body));
    assert.equal(errorCode(badRevoke.body), 'AUTH_REVOKE_INVALID');
    const ghostRevoke = await inject(app, 'POST', '/auth/revoke', { payload: { userId: 'ghost' } });
    assert.equal(ghostRevoke.status, 404, JSON.stringify(ghostRevoke.body));
    assert.equal(errorCode(ghostRevoke.body), 'RESOURCE_NOT_FOUND');

    const ghostRoles = await inject(app, 'GET', '/roles/ghost');
    assert.equal(ghostRoles.status, 404, JSON.stringify(ghostRoles.body));
    assert.equal(errorCode(ghostRoles.body), 'RESOURCE_NOT_FOUND');

    const badSyncRuns = await inject(app, 'GET', '/auth/sync-runs?limit=0');
    assert.equal(badSyncRuns.status, 400, JSON.stringify(badSyncRuns.body));
    assert.equal(errorCode(badSyncRuns.body), 'SYNC_RUNS_QUERY_INVALID');

    for (const url of ['/audit/events?limit=abc', '/audit/authz?since=not-a-date']) {
      const res = await inject(app, 'GET', url);
      assert.equal(res.status, 400, `${url}: ${JSON.stringify(res.body)}`);
      assert.equal(errorCode(res.body), 'AUDIT_QUERY_INVALID');
    }
    // 参数/目标拒绝也写拒绝审计（actor 为 dev）。
    assert.ok(audits(pool, false).every((call) => call.args[0] === 'dev'));
  });
});
