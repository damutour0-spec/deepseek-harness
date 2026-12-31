// EAAGP-003 S2（PEP 接线）：route-security registry → pdp.ts（Principal／Decision）。
// 覆盖：
//   1) 启动门禁：registry 可枚举、Action 已注册、Resolver 存在；坏配置直接失败；
//   2) 默认 shadow：旧调用者策略准入，PDP Decision 只记录（PDP_STRICTER／PDP_LOOSER），不以 shadow PERMIT 放行；
//   3) enforce（全局或按路由白名单）：PDP DENY → 403 + 拒绝审计 + 落 DENY Decision 证据（含非 Grant）；PERMIT → 落 Decision 证据；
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
import {
  BUILTIN_ERP_TOOL_POLICY_ROWS, BUILTIN_POLICY_ROWS, BUILTIN_POLICY_SUBJECTS,
  BUILTIN_SESSION_READ_ACTION, BUILTIN_SESSION_READ_POLICY_ROWS,
  buildPrincipal, evaluateDecision,
} from '../src/pdp.ts';
import { registerSessionObservability } from '../src/delivery/session-observability.ts';
import {
  PLATFORM_ADMIN_ROLES, ROUTE_SECURITY, TENANT_ADMIN_ROLES, authorizeRouteOrDeny, findRouteSecurity,
} from '../src/route-security.ts';

const previous = {
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  PEP_MODE: process.env[PEP_MODE_ENV],
  PEP_ENFORCE_ROUTES: process.env[PEP_ENFORCE_ROUTES_ENV],
  PEP_SHADOW_ROUTES: process.env[PEP_SHADOW_ROUTES_ENV],
};

const ADMIN = { userId: 'admin', roles: ['admin'], tenantIds: ['t1'], defaultTenantId: 't1' };
const ALICE = { userId: 'alice', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1' };
const BOB = { userId: 'bob', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1' };
// OBS-7／QA N-2：租户管理员与跨租户管理员（Task Order §3「租户管理员可查本租户」；跨租户仍 403）。
const TENANT_ADMIN = { userId: 'tadmin', roles: ['tenant-admin'], tenantIds: ['t1'], defaultTenantId: 't1' };
const ADMIN_B = { userId: 'admin-b', roles: ['admin'], tenantIds: ['t2'], defaultTenantId: 't2' };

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
    // OBS-7：真实只读 handler 的列表查询（数据层替身返回空页；授权仍走真实 PEP/PDP + handler 租户校验）。
    if (sql.includes('FROM market_session')) return { rows: [] };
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

/**
 * OBS-7：真实 PEP + 真实只读 handler（`registerSessionObservability`）的路由级验证。
 * 只有 DB 数据层被替成空页（列表查询返回 `{rows: []}`）；授权链路（PDP/PEP + handler 的
 * JWT 租户成员校验）全部执行生产代码，未用 mock 冒充授权；handler 是否执行由 HTTP 状态码
 * 与 Decision／拒绝审计证据直接观察。
 */
async function withObservabilityApp(options, fn) {
  const pool = makePool(options);
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  // 必须在路由注册之前挂 PEP（Fastify 的 hook 只对之后注册的路由生效）。
  registerRoutePep(app, pool);
  registerSessionObservability(app, pool);
  await app.ready();
  try { return await fn(app, pool); } finally { await app.close(); }
}

/** 直接调用 PDP（不经 PEP），用于逐 Case 断言 Decision 本身。 */
const pdpRequest = (resource, action = BUILTIN_SESSION_READ_ACTION) => ({
  action, resource, requestHash: `sha256:${'0'.repeat(64)}`,
});

async function decide(pool, auth, resource, action) {
  const principal = buildPrincipal(auth);
  assert.ok(principal, 'principal must be buildable from the auth context');
  return (await evaluateDecision(pool, principal, pdpRequest(resource, action))).decision;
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

test('enforce：非 Grant PDP DENY → 403 ACTION_DENIED，落 DENY Decision 证据并写拒绝审计，handler 不执行', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  await withApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'ACTION_DENIED');
    assert.ok(res.body.error.requestId);
    const denied = auditRows(pool, false);
    assert.equal(denied.length, 1);
    assert.equal(denied[0].args[2], 'sec.membership.read');
    // M4-B2（A/C 2026-12-25）：非 Grant enforce DENY 仍须持久化 Decision 证据。
    const rows = decisionRows(pool);
    assert.equal(rows.length, 1, 'non-Grant enforce DENY must persist a Decision row');
    assert.equal(rows[0].args[1], 'alice');
    assert.equal(rows[0].args[2], 'user:alice');
    assert.equal(rows[0].args[3], 'sec.membership.read');
    assert.equal(rows[0].args[6], 'DENY');
    assert.equal(rows[0].args[7], 'NO_MATCHING_POLICY');
    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.pepMode, 'enforce');
    assert.equal(environment.routeId, 'roles.read');
    assert.equal(environment.enforced, true);
    assert.equal(environment.legacy.allowed, true);
    assert.equal(environment.diff, 'PDP_STRICTER');
    assert.equal(environment.cacheHit, false);
    assert.equal(environment.cacheKey, null);
    assert.equal(environment.requestId, res.body.error.requestId);
    assert.equal(environment.runtimeActor, null);
    for (const key of ['grantId', 'revocationEpoch', 'grantStatus', 'grantRevision']) {
      assert.equal(environment[key], null, `${key} must be null for a non-Grant DENY`);
    }
    assert.equal(environment.policyId, null, 'policyId must be null when no DB policy matched (NO_MATCHING_POLICY)');
    // denyRoute 的拒绝审计保留，并携带同一 Decision 引用。
    const dataScope = JSON.parse(denied[0].args[3]).dataScope;
    assert.equal(dataScope.decisionId, rows[0].args[0]);
    assert.equal(dataScope.grantId, null);
    assert.equal(dataScope.revocationEpoch, null);
    assert.equal(dataScope.policyId, null);
  });
});

test('enforce：非 Grant 显式 DB DENY（PR #174 观察 3）→ 403 ACTION_DENIED，落 DENY Decision 且 policyId 非空、grantId 为 null', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  const policies = [
    { subject: 'operator', resource: 'user:*', action: 'sec.membership.read', data_scope: null, effect: 'deny' },
  ];
  await withApp({ policies }, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'ACTION_DENIED');
    assert.ok(res.body.error.requestId);

    const rows = decisionRows(pool);
    assert.equal(rows.length, 1, 'explicit DB deny must persist a Decision row');
    assert.equal(rows[0].args[6], 'DENY');
    assert.equal(rows[0].args[7], 'EXPLICIT_DENY');
    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.pepMode, 'enforce');
    assert.equal(environment.routeId, 'roles.read');
    assert.equal(environment.enforced, true);
    assert.equal(environment.policyId, 'policy:1', 'explicit DB deny must populate non-null policyId');
    for (const key of ['grantId', 'revocationEpoch', 'grantStatus', 'grantRevision']) {
      assert.equal(environment[key], null, `${key} must be null for a non-Grant explicit DENY`);
    }

    const denied = auditRows(pool, false);
    assert.equal(denied.length, 1);
    const dataScope = JSON.parse(denied[0].args[3]).dataScope;
    assert.equal(dataScope.reasonCode, 'EXPLICIT_DENY');
    assert.equal(dataScope.policyId, 'policy:1');
    assert.equal(dataScope.decisionId, rows[0].args[0]);
    assert.equal(dataScope.grantId, null);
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

test('enforce：PDP 存储不可用 → 503 AUTHORIZATION_UNAVAILABLE（fail-closed），failure 路径不写 Decision', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  await withApp({ failPolicy: true }, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(decisionRows(pool).length, 0, 'no PDP decision exists on failure, so no Decision row is written');
  });
});

test('enforce：无认证主体（failure／无 Decision）→ 401，不写 authorization_decisions', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  await withApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', null);
    assert.equal(res.status, 401, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHENTICATION_REQUIRED');
    assert.equal(decisionRows(pool).length, 0, 'failure/no-decision path must not write a Decision row');
    assert.equal(auditRows(pool, false).length, 1, 'denyRoute authz_log remains best-effort');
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

test('enforce：非 Grant DENY 的 Decision 审计写失败 → 503 fail-closed（不写拒绝审计、不执行 handler）', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  await withApp({ failDecisionInsert: true }, async (app, pool) => {
    const res = await inject(app, 'GET', '/roles/alice', ALICE);
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(auditRows(pool, false).length, 0, 'audit write failure must fail before denyRoute');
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

// =============================================================================================
// OBS-7（task-35）／QA N-2：观测端点 PDP 授权对齐
//   背景：shadow 下 PDP 曾判 DENY/NO_MATCHING_POLICY，200 全靠 handler 的 admin 捷径；
//   本组用例证明 PDP 对 `mkt.session.read` 有显式 allow，且 enforce 下端点行为符合契约。
// =============================================================================================

test('OBS-7 基线策略：会话只读部分只登记 mkt.session.read 的显式 allow，主体与 route-security 管理员角色常量一致', () => {
  assert.equal(BUILTIN_SESSION_READ_ACTION, 'mkt.session.read');
  // 主体只来自既有 PDP 角色常量（平台管理员 + 租户管理员），不新增「任意已认证」主体。
  assert.deepEqual(
    [...BUILTIN_POLICY_SUBJECTS].sort(),
    [...new Set([...PLATFORM_ADMIN_ROLES, ...TENANT_ADMIN_ROLES])].sort(),
  );
  // task-69：BUILTIN_POLICY_ROWS 追加 ERP 工具门基线（erp.tool.invoke）；本组只断言会话只读子集。
  assert.equal(BUILTIN_SESSION_READ_POLICY_ROWS.length, BUILTIN_POLICY_SUBJECTS.length * 2, '每个主体对应集合/详情两个资源');
  for (const row of BUILTIN_SESSION_READ_POLICY_ROWS) {
    assert.equal(row.action, 'mkt.session.read');
    assert.equal(row.effect, 'allow');
    assert.equal(row.data_scope, null);
    assert.ok(['market:*', 'market-session:*'].includes(row.resource), `unexpected resource ${row.resource}`);
  }
  assert.equal(
    BUILTIN_POLICY_ROWS.length,
    BUILTIN_SESSION_READ_POLICY_ROWS.length + BUILTIN_ERP_TOOL_POLICY_ROWS.length,
    '生效基线 = 会话只读 + ERP 工具门',
  );
  for (const row of BUILTIN_ERP_TOOL_POLICY_ROWS) {
    assert.equal(row.action, 'erp.tool.invoke');
    assert.equal(row.resource, 'erp-tool:*');
    assert.equal(row.effect, 'allow');
    assert.equal(row.data_scope, null);
  }
});

test('OBS-7 PDP：管理员/租户管理员 → EXPLICIT_ALLOW；普通成员、无租户、node、其他资源/动作仍 DENY（不放宽）', async () => {
  // 无 DB policy 行：精确复现 QA N-2 的「NO_MATCHING_POLICY」场景。
  const pool = makePool();

  const list = await decide(pool, ADMIN, 'market:*');
  assert.equal(list.effect, 'PERMIT');
  assert.equal(list.reasonCode, 'EXPLICIT_ALLOW', '不再是 NO_MATCHING_POLICY');

  const detail = await decide(pool, ADMIN, 'market-session:ses.obs.1');
  assert.equal(detail.effect, 'PERMIT');
  assert.equal(detail.reasonCode, 'EXPLICIT_ALLOW');

  // Task Order §3：租户管理员可查本租户（跨租户 403 仍由 handler 的 JWT 租户成员校验执行）。
  const tenantAdmin = await decide(pool, TENANT_ADMIN, 'market:*');
  assert.equal(tenantAdmin.effect, 'PERMIT');

  // 普通成员不因基线获得授权：仍需 DB `policy` 的显式 allow（既有 PDP 语义）。
  const member = await decide(pool, ALICE, 'market:*');
  assert.equal(member.effect, 'DENY');
  assert.equal(member.reasonCode, 'NO_MATCHING_POLICY');

  // 无 JWT 租户成员资格 → 角色 fail-closed 为空（pdp.ts buildPrincipal），基线不命中。
  const noTenant = (await evaluateDecision(pool, buildPrincipal({ userId: 'x', roles: ['admin'], tenantIds: [] }), pdpRequest('market:*'))).decision;
  assert.equal(noTenant.effect, 'DENY');

  // node 身份即使携带 admin 角色也不命中基线（人类只读）。
  const nodePrincipal = buildPrincipal({ nodeId: 'node-a', tenantId: 't1', roles: ['admin'] });
  const nodeDecision = (await evaluateDecision(pool, nodePrincipal, pdpRequest('market:*'))).decision;
  assert.equal(nodeDecision.effect, 'DENY');

  // 基线不外溢：其他资源、其他 mkt.session.* 动作保持 DENY。
  assert.equal((await decide(pool, ADMIN, 'market-listing:listing.1')).effect, 'DENY');
  assert.equal((await decide(pool, ADMIN, 'market-session:ses.obs.1', 'mkt.session.terminate')).effect, 'DENY');
});

test('OBS-7 PDP：DB 显式 deny 仍优先于基线 allow（deny 语义不放宽）', async () => {
  const pool = makePool({
    policies: [{ subject: 'admin', resource: 'market-session:*', action: 'mkt.session.read', data_scope: null, effect: 'deny' }],
  });
  const detail = await decide(pool, ADMIN, 'market-session:ses.obs.1');
  assert.equal(detail.effect, 'DENY');
  assert.equal(detail.reasonCode, 'EXPLICIT_DENY');
  // deny 行只覆盖其声明的资源：集合读取仍由基线 allow。
  const list = await decide(pool, ADMIN, 'market:*');
  assert.equal(list.effect, 'PERMIT');
});

test('OBS-7 shadow：管理员 GET 租户会话列表 → 200，PDP 决策 PERMIT/EXPLICIT_ALLOW（diff=MATCH）', async () => {
  await withObservabilityApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/api/v1/tenants/t1/sessions', ADMIN);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { items: [], nextCursor: null });

    const rows = decisionRows(pool);
    assert.equal(rows.length, 1, 'shadow 也必须落 PDP Decision 证据');
    assert.equal(rows[0].args[2], 'market:*', 'list resolver 资源投影');
    assert.equal(rows[0].args[3], 'mkt.session.read');
    assert.equal(rows[0].args[6], 'PERMIT');
    assert.equal(rows[0].args[7], 'EXPLICIT_ALLOW');
    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.pepMode, 'shadow');
    assert.equal(environment.routeId, 'mkt.tenant.session.list');
    assert.equal(environment.enforced, false);
    assert.equal(environment.legacy.allowed, true);
    assert.equal(environment.diff, 'MATCH', 'PDP 与 handler 判定不再分叉');
  });
});

test('OBS-7 shadow：详情路由 PDP 决策为 allow（market-session:* 资源，routeId=mkt.tenant.session.detail）', async () => {
  const pool = makePool();
  const entry = findRouteSecurity('GET', '/api/v1/tenants/:tenantId/sessions/:sessionId');
  assert.ok(entry, 'detail route must be registered');
  const req = {
    method: 'GET', routeOptions: { url: entry.path },
    params: { tenantId: 't1', sessionId: 'ses.obs.1' }, query: {}, headers: {}, auth: ADMIN, id: 'req-obs-7',
  };
  const result = await evaluateRoutePep(pool, entry, req, { mode: 'shadow' });
  assert.equal(result.routeId, 'mkt.tenant.session.detail');
  assert.equal(result.resource, 'market-session:ses.obs.1');
  assert.equal(result.decision.effect, 'PERMIT');
  assert.equal(result.decision.reasonCode, 'EXPLICIT_ALLOW');
  assert.equal(result.diff, 'MATCH');
});

test('OBS-7 enforce：管理员 → 200 且 Decision enforced=true', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'mkt.tenant.session.list';
  await withObservabilityApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/api/v1/tenants/t1/sessions', ADMIN);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = decisionRows(pool);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].args[6], 'PERMIT');
    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.pepMode, 'enforce');
    assert.equal(environment.enforced, true);
  });
});

test('OBS-7 enforce：普通成员（operator，无 DB 策略）→ 403 ACTION_DENIED + 拒绝审计，POLICY 仍为 NO_MATCHING_POLICY', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'mkt.tenant.session.list';
  await withObservabilityApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/api/v1/tenants/t1/sessions', ALICE);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'ACTION_DENIED');
    assert.ok(res.body.error.requestId);

    const denied = auditRows(pool, false);
    assert.equal(denied.length, 1);
    assert.equal(denied[0].args[2], 'mkt.session.read');
    assert.equal(JSON.parse(denied[0].args[3]).dataScope.reasonCode, 'NO_MATCHING_POLICY');
    const rows = decisionRows(pool);
    assert.equal(rows.length, 1, 'enforce DENY persists a Decision row (M4-B2)');
    assert.equal(rows[0].args[6], 'DENY');
    assert.equal(rows[0].args[7], 'NO_MATCHING_POLICY');
    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.pepMode, 'enforce');
    assert.equal(environment.routeId, 'mkt.tenant.session.list');
    assert.equal(environment.enforced, true);
    assert.equal(environment.grantId, null);
  });
});

test('OBS-7 enforce：tenant-b 管理员访问 tenant-a → PDP PERMIT 但 handler 403（跨租户 403 不放宽）', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'mkt.tenant.session.list';
  await withObservabilityApp({}, async (app, pool) => {
    const res = await inject(app, 'GET', '/api/v1/tenants/t1/sessions', ADMIN_B);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHZ_DENIED', '跨租户由 handler 的 JWT 租户成员校验拦截');
    assert.ok(res.body.error.requestId);

    const rows = decisionRows(pool);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].args[6], 'PERMIT', 'PDP 不按路径 tenantId 授权；租户隔离仍由 handler 执行');
    assert.equal(decisionEnvironment(rows[0]).enforced, true);
  });
});


