// EAAGP-003 S2（PEP 接线）：route-security registry → pdp.ts（Principal／Decision）。
// 覆盖：
//   1) 启动门禁：registry 可枚举、Action 已注册、Resolver 存在；坏配置直接失败；
//   2) 默认 shadow：旧调用者策略准入，PDP Decision 只记录（PDP_STRICTER／PDP_LOOSER），不以 shadow PERMIT 放行；
//   3) enforce（全局或按路由白名单）：PDP DENY → 403 + 拒绝审计；PERMIT → 落 Decision 证据；
//   4) fail-closed：PDP 存储不可用／Decision 审计写失败 → 503 AUTHORIZATION_UNAVAILABLE；
//   5) AUTH_DISABLED=true 跳过 PEP（dev 身份），并保留旧口径。
// 使用 Fastify inject + 内存池，不启动 HTTP 端口、不连真实 PostgreSQL。
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';
import {
  PEP_ENFORCE_ROUTES_ENV, PEP_MODE_ENV, PEP_SHADOW_ROUTES_ENV, assertRouteSecurityRegistry, denialFromPep,
  evaluateRoutePep, pepMode, pepModeForRoute, registerRoutePep,
} from '../src/pep.ts';
import { ROUTE_SECURITY, authorizeRouteOrDeny, findRouteSecurity } from '../src/route-security.ts';

const previous = {
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  PEP_MODE: process.env[PEP_MODE_ENV],
  PEP_ENFORCE_ROUTES: process.env[PEP_ENFORCE_ROUTES_ENV],
  PEP_SHADOW_ROUTES: process.env[PEP_SHADOW_ROUTES_ENV],
};

const ADMIN = { userId: 'admin', roles: ['admin'], tenantIds: ['t1'], defaultTenantId: 't1' };
const ALICE = { userId: 'alice', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1' };
const BOB = { userId: 'bob', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1' };

beforeEach(() => {
  process.env.AUTH_DISABLED = 'false';
  delete process.env[PEP_MODE_ENV];
  delete process.env[PEP_ENFORCE_ROUTES_ENV];
  delete process.env[PEP_SHADOW_ROUTES_ENV];
});
afterEach(() => {
  if (previous.AUTH_DISABLED === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previous.AUTH_DISABLED;
  if (previous.PEP_MODE === undefined) delete process.env[PEP_MODE_ENV];
  else process.env[PEP_MODE_ENV] = previous.PEP_MODE;
  if (previous.PEP_ENFORCE_ROUTES === undefined) delete process.env[PEP_ENFORCE_ROUTES_ENV];
  else process.env[PEP_ENFORCE_ROUTES_ENV] = previous.PEP_ENFORCE_ROUTES;
  if (previous.PEP_SHADOW_ROUTES === undefined) delete process.env[PEP_SHADOW_ROUTES_ENV];
  else process.env[PEP_SHADOW_ROUTES_ENV] = previous.PEP_SHADOW_ROUTES;
});

/** 内存池：支持 policy 快照/匹配、authz_log、authorization_decisions。 */
function makePool(options = {}) {
  const calls = [];
  const policies = options.policies ?? [];
  const query = async (sql, args = []) => {
    calls.push({ sql, args });
    if (options.failPolicy && sql.includes('FROM policy')) throw new Error('policy store down');
    if (sql.startsWith('INSERT INTO authz_log')) return { rows: [] };
    if (sql.startsWith('INSERT INTO authorization_decisions')) {
      if (options.failDecisionInsert) throw new Error('decision audit down');
      return { rows: [] };
    }
    if (sql.includes('FROM policy') && sql.includes('ORDER BY id')) return { rows: policies };
    if (sql.includes('FROM policy')) {
      const [roles, resource, action, scope] = args;
      const matched = policies.filter((row) => {
        if (!roles.includes(row.subject)) return false;
        const pattern = String(row.resource ?? '*').replace(/\*/g, '%');
        if (typeof resource !== 'string' || !resource.match(new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`))) return false;
        if (row.action !== '*' && row.action !== action) return false;
        const dataScope = row.data_scope;
        return dataScope === null || dataScope === undefined || dataScope === '*' || dataScope === scope;
      });
      return { rows: matched.map((row, index) => ({ id: index + 1, effect: row.effect, data_scope: row.data_scope ?? null })) };
    }
    throw new Error(`unexpected query: ${sql}`);
  };
  return { calls, policies, query, connect: async () => ({ query, release: () => {} }) };
}

async function newApp(pool) {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  // 必须在路由注册之前挂 PEP（Fastify 的 hook 只对之后注册的路由生效）。
  registerRoutePep(app, pool);
  app.get('/roles/:user', async (req, reply) => {
    const { user } = req.params;
    if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.rolesRead, req, reply, { targetUserId: user, resource: `role_assignment:${user}` }))) return;
    return { ok: true, user };
  });
  app.get('/audit/events', async (req, reply) => {
    if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.auditEvents, req, reply))) return;
    return { ok: true };
  });
  await app.ready();
  return app;
}

async function inject(app, method, url, auth) {
  const headers = {};
  if (auth !== undefined && auth !== null) headers['x-test-auth'] = JSON.stringify(auth);
  const res = await app.inject({ method, url, headers });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function withApp(options, fn) {
  const pool = makePool(options);
  const app = await newApp(pool);
  try { return await fn(app, pool); } finally { await app.close(); }
}

const decisionRows = (pool) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authorization_decisions'));
const auditRows = (pool, allowed) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authz_log') && call.args[4] === allowed);
const decisionEnvironment = (call) => JSON.parse(call.args[4]);

// ============================== 启动门禁 / 模式 ==============================

test('启动门禁：registry 全部 action 已注册、Resolver 存在、id/path 无重复', () => {
  assert.doesNotThrow(() => assertRouteSecurityRegistry());
  const brokenAction = [{ ...ROUTE_SECURITY.rolesRead, id: 'roles.broken', security: { ...ROUTE_SECURITY.rolesRead.security, action: 'sec.not.registered' } }];
  assert.throws(() => assertRouteSecurityRegistry(brokenAction), /unregistered action sec\.not\.registered/);
  const brokenResolver = [{ ...ROUTE_SECURITY.rolesRead, id: 'roles.broken2', security: { ...ROUTE_SECURITY.rolesRead.security, resourceResolver: 'missing.resolver' } }];
  assert.throws(() => assertRouteSecurityRegistry(brokenResolver), /unknown resourceResolver missing\.resolver/);
  const duplicate = [ROUTE_SECURITY.rolesRead, ROUTE_SECURITY.rolesRead];
  assert.throws(() => assertRouteSecurityRegistry(duplicate), /duplicate route id roles\.read/);
});

test('模式：默认 shadow；enforce 全局／白名单／shadow 白名单；非法值回退 shadow', () => {
  assert.equal(pepMode(), 'shadow');
  assert.equal(pepModeForRoute('roles.read'), 'shadow');

  process.env[PEP_MODE_ENV] = 'enforce';
  assert.equal(pepMode(), 'enforce');
  assert.equal(pepModeForRoute('roles.read'), 'enforce');

  process.env[PEP_ENFORCE_ROUTES_ENV] = 'audit.events';
  assert.equal(pepModeForRoute('audit.events'), 'enforce');
  assert.equal(pepModeForRoute('roles.read'), 'shadow', '白名单外的路由退回 shadow');

  process.env[PEP_MODE_ENV] = 'off';
  assert.equal(pepModeForRoute('audit.events'), 'off');

  process.env[PEP_MODE_ENV] = 'ENFORCE-typo';
  delete process.env[PEP_ENFORCE_ROUTES_ENV];
  assert.equal(pepMode(), 'shadow');
  assert.equal(pepModeForRoute('roles.read'), 'shadow');

  process.env[PEP_MODE_ENV] = 'enforce';
  process.env[PEP_SHADOW_ROUTES_ENV] = 'roles.read';
  assert.equal(pepModeForRoute('roles.read'), 'shadow', 'shadow 白名单优先于全局 enforce');
});

// ============================== shadow ==============================

test('shadow：旧守卫允许、PDP DENY → 请求仍 200，只记录 PDP_STRICTER', async () => {
  await withApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = decisionRows(pool);
    assert.equal(rows.length, 1, 'shadow must persist the PDP decision');
    assert.equal(rows[0].args[6], 'DENY');
    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.pepMode, 'shadow');
    assert.equal(environment.routeId, 'roles.read');
    assert.equal(environment.enforced, false);
    assert.equal(environment.legacy.allowed, true);
    assert.equal(environment.diff, 'PDP_STRICTER');
    assert.equal(rows[0].args[2], 'user:alice', 'resource comes from the registry resolver');
    assert.equal(rows[0].args[3], 'sec.membership.read', 'audit action must be canonical');
  });
});

test('shadow：旧守卫拒绝、PDP PERMIT → 仍 403（shadow PERMIT 不放行），记录 PDP_LOOSER', async () => {
  const policies = [{ subject: 'operator', resource: 'user:*', action: 'sec.membership.read', data_scope: null, effect: 'allow' }];
  await withApp({ policies }, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/bob', ALICE);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'ACTION_DENIED');
    const rows = decisionRows(pool);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].args[6], 'PERMIT');
    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.legacy.allowed, false);
    assert.equal(environment.diff, 'PDP_LOOSER');
  });
});

// ============================== enforce ==============================

test('enforce：PDP DENY → 403 ACTION_DENIED，写拒绝审计，handler 不执行', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  await withApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'ACTION_DENIED');
    assert.ok(res.body.error.requestId);
    const denied = auditRows(pool, false);
    assert.equal(denied.length, 1);
    assert.equal(denied[0].args[2], 'sec.membership.read');
    assert.equal(decisionRows(pool).length, 0, 'deny path records the deny audit, not a PERMIT decision row');
  });
});

test('enforce：PDP PERMIT + 旧守卫允许 → 200，并落 Decision 证据（enforced=true）', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  const policies = [{ subject: 'operator', resource: 'user:*', action: 'sec.membership.read', data_scope: null, effect: 'allow' }];
  await withApp({ policies }, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ok, true);
    const rows = decisionRows(pool);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].args[6], 'PERMIT');
    assert.equal(decisionEnvironment(rows[0]).enforced, true);
    assert.equal(decisionEnvironment(rows[0]).diff, 'MATCH');
  });
});

test('enforce：PDP 存储不可用 → 503 AUTHORIZATION_UNAVAILABLE（fail-closed）', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  await withApp({ failPolicy: true }, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(decisionRows(pool).length, 0);
  });
});

test('enforce：Decision 审计写失败 → 503（不执行 handler）', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  const policies = [{ subject: 'operator', resource: 'user:*', action: 'sec.membership.read', data_scope: null, effect: 'allow' }];
  await withApp({ policies, failDecisionInsert: true }, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(auditRows(pool, true).length, 0);
  });
});

// ============================== 其它口径 ==============================

test('AUTH_DISABLED=true：跳过 PEP（不写 Decision），旧口径仍生效', async () => {
  process.env.AUTH_DISABLED = 'true';
  await withApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/anyone', { userId: 'dev', roles: ['admin'], tenantIds: ['t1'], defaultTenantId: 't1' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(decisionRows(pool).length, 0);
  });
});

test('/authz/check 与 public 路由不被 route PEP 拦截（无 canonical Action）', async () => {
  assert.equal(findRouteSecurity('GET', '/authz/check')?.security.action, undefined);
  assert.equal(findRouteSecurity('GET', '/authz/check')?.security.enforcement, 'route-guard');
  await withApp({}, async (app, pool) => {
    const entry = findRouteSecurity('GET', '/roles/:user');
    const req = { method: 'GET', routeOptions: { url: '/roles/:user' }, params: { user: 'alice' }, query: {}, headers: {}, auth: ALICE, id: 'req-1' };
    const result = await evaluateRoutePep(pool, entry, req, { mode: 'shadow' });
    assert.equal(result.routeId, 'roles.read');
    assert.equal(result.resource, 'user:alice');
    assert.equal(result.principal.subjectId, 'alice');
    assert.equal(result.diff, 'PDP_STRICTER');
    assert.equal(denialFromPep({ ...result, decision: { ...result.decision, reasonCode: 'NO_ROLE_ASSIGNMENT' } }).code, 'ACTION_DENIED');
  });
});

