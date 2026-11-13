// TC-GW-P1-02：网关规则读取 / 脱敏 / 限流的租户隔离，check 接口 tenantId/sessionId 以身份为准，
// 一期 `tenant:<id>:<resource>` 前缀严格解析，以及租户网关管理员角色定名（tenant-gateway-admin，alias tenant-admin）。
// 服务器使用动态端口（listen port 0），经真实 HTTP 调用；pool 为内存假实现，记录 SQL 调用。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { registerGateway, parseRuleResource, GATEWAY_RULES_WRITE_PERMISSION } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const policy = normalizePolicy({
  egress: { default: 'deny', allow: ['api.example.com'] },
  mcp: { default: 'deny', allow: ['github:read_*'] },
});
const previousAuthDisabled = process.env.AUTH_DISABLED;

const RULES = [
  { id: 'gateway.mcp__erp__get_order', resource: 'mcp__erp__get_order', mask_fields: ['customer.phone'], rate_limit: 2 },
  { id: 'gateway.tenant:plant-a:erp', resource: 'tenant:plant-a:erp', mask_fields: ['a_secret'], rate_limit: 5 },
  { id: 'gateway.tenant:plant-b:erp', resource: 'tenant:plant-b:erp', mask_fields: ['b_secret'], rate_limit: 5 },
  { id: 'gateway.legacy', resource: 'Tenant:plant-b:legacy', mask_fields: ['x'], rate_limit: 5 },
];

const pool = { calls: [], dnsCalls: 0 };
pool.query = async (sql, args = []) => {
  pool.calls.push({ sql, args });
  if (sql.startsWith('SELECT * FROM gateway_rule')) return { rows: RULES.map((r) => ({ ...r })) };
  if (sql.startsWith('SELECT mask_fields FROM gateway_rule') || sql.startsWith('SELECT rate_limit FROM gateway_rule')) {
    const row = RULES.find((r) => r.resource === args[0]);
    return { rows: row ? [{ ...row }] : [] };
  }
  if (sql.includes('INSERT INTO gateway_rule')) {
    return { rows: [{ id: args[0], resource: args[1], mask_fields: args[2], rate_limit: args[3] }] };
  }
  return { rows: [] };
};

let app;
let baseUrl;

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerGateway(app, pool, {
    policy,
    dnsLookup: async () => { pool.dnsCalls += 1; return [{ address: '93.184.216.34', family: 4 }]; },
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  assert.ok(address && typeof address === 'object' && address.port > 0);
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await app.close();
  process.env.AUTH_DISABLED = previousAuthDisabled;
});

async function call(method, path, auth, body) {
  pool.calls.length = 0;
  pool.dnsCalls = 0;
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) headers['x-test-auth'] = JSON.stringify(auth);
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const audits = () => pool.calls.filter((c) => c.sql.startsWith('INSERT INTO authz_log'));
const ruleQueries = () => pool.calls.filter((c) => /gateway_rule/.test(c.sql));

function assertDenyAudit(res, status, code, action) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.requestId);
  const logs = audits();
  assert.equal(logs.length, 1, 'deny must write authz_log');
  assert.equal(logs[0].args[2], action);
  assert.equal(logs[0].args[4], false);
  assert.equal(JSON.parse(logs[0].args[3]).reason, code);
  return logs[0];
}

const admin = { userId: 'root', roles: ['admin'], tenantIds: [] };
const userA = { userId: 'alice', roles: ['operator'], tenantIds: ['plant-a'] };
const userAB = { userId: 'multi', roles: [], tenantIds: ['plant-a', 'plant-b'] };
const nodeA = { nodeId: 'node-a', tenantId: 'plant-a' };
const serviceA = { serviceId: 'flt', serviceTenantId: 'plant-a' };

// ---------- 一期前缀约定：严格解析 ----------

test('parseRuleResource accepts global and well-formed tenant rules', () => {
  assert.deepEqual(parseRuleResource('mcp__erp__get_order'), { kind: 'global', resource: 'mcp__erp__get_order' });
  assert.deepEqual(parseRuleResource('tenant:plant-a:mcp__erp__get_order'),
    { kind: 'tenant', resource: 'tenant:plant-a:mcp__erp__get_order', tenantId: 'plant-a', name: 'mcp__erp__get_order' });
  assert.equal(parseRuleResource('tenant:tenant_a.01:tool.mes.*').kind, 'tenant');
});

test('parseRuleResource rejects nested / forged / malformed prefixes', () => {
  for (const bad of [
    'tenant:a:tenant:b:x', 'tenant:a:x:tenant:b:y', 'tenant:a:TENANT:b:x',
    'Tenant:a:x', 'TENANT:a:x', 'mcp__tenant:b:x', 'xtenant:b:x',
    'tenant:', 'tenant::x', 'tenant:a', 'tenant:a:', 'tenant:-a:x', 'tenant:a b:x', 'tenant:a/b:x',
    ' tenant:a:x', 'tenant:a:x ', 'mcp\nx', '',
  ]) {
    assert.equal(parseRuleResource(bad).kind, 'invalid', `expected invalid: ${JSON.stringify(bad)}`);
  }
});

test('platform admin cannot create nested or forged prefix rules (400, no write)', async () => {
  for (const resource of ['tenant:plant-a:tenant:plant-b:x', 'Tenant:plant-b:x', 'mcp__tenant:plant-b:x']) {
    const res = await call('POST', '/gateway/rules', admin, { resource, maskFields: [] });
    assert.equal(res.status, 400, resource);
    assert.equal(res.body.error.code, 'GATEWAY_RULE_TENANT_INVALID');
    assert.equal(pool.calls.filter((c) => c.sql.includes('INSERT INTO gateway_rule')).length, 0);
  }
});

test('tenant gateway admin forging a nested prefix is rejected and audited', async () => {
  const res = await call('POST', '/gateway/rules',
    { userId: 'ta', roles: ['tenant-gateway-admin'], tenantIds: ['plant-a'] },
    { resource: 'tenant:plant-a:tenant:plant-b:x', maskFields: [] });
  assertDenyAudit(res, 400, 'GATEWAY_RULE_TENANT_INVALID', GATEWAY_RULES_WRITE_PERMISSION);
  assert.equal(pool.calls.filter((c) => c.sql.includes('INSERT INTO gateway_rule')).length, 0);
});

// ---------- 角色定名：tenant-gateway-admin（alias tenant-admin） ----------

for (const role of ['tenant-gateway-admin', 'tenant-admin']) {
  test(`${role} may write own-tenant rules`, async () => {
    const res = await call('POST', '/gateway/rules', { userId: 'ta', roles: [role], tenantIds: ['plant-a'] },
      { resource: 'tenant:plant-a:erp', maskFields: ['a_secret'] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const logs = audits();
    assert.equal(logs.length, 1);
    assert.equal(logs[0].args[4], true);
    assert.equal(JSON.parse(logs[0].args[3]).reason, 'TENANT_ADMIN');
  });

  test(`${role} cannot write another tenant's rules (cross-tenant, audited)`, async () => {
    const res = await call('POST', '/gateway/rules', { userId: 'ta', roles: [role], tenantIds: ['plant-a'] },
      { resource: 'tenant:plant-b:erp', maskFields: [] });
    assertDenyAudit(res, 403, 'TENANT_ACCESS_DENIED', GATEWAY_RULES_WRITE_PERMISSION);
    assert.equal(pool.calls.filter((c) => c.sql.includes('INSERT INTO gateway_rule')).length, 0);
  });

  test(`${role} cannot write global rules`, async () => {
    const res = await call('POST', '/gateway/rules', { userId: 'ta', roles: [role], tenantIds: ['plant-a'] },
      { resource: 'mcp__erp__get_order', maskFields: [] });
    assertDenyAudit(res, 403, 'GATEWAY_RULES_PLATFORM_SCOPE', GATEWAY_RULES_WRITE_PERMISSION);
  });
}

test('role-based path works without any permissions mapping (auth.permissions absent)', async () => {
  const res = await call('POST', '/gateway/rules', { userId: 'ta', roles: ['tenant-gateway-admin'], tenantIds: ['plant-a'] },
    { resource: 'tenant:plant-a:erp2' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

// ---------- GET /gateway/rules ----------

test('GET /gateway/rules: tenant member sees only global + own-tenant rules', async () => {
  const res = await call('GET', '/gateway/rules', userA);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.map((r) => r.resource), ['mcp__erp__get_order', 'tenant:plant-a:erp']);
});

test('GET /gateway/rules: node principal sees only its certificate tenant', async () => {
  const res = await call('GET', '/gateway/rules', { nodeId: 'node-b', tenantId: 'plant-b' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.map((r) => r.resource), ['mcp__erp__get_order', 'tenant:plant-b:erp']);
});

test('GET /gateway/rules: user without membership sees only global rules', async () => {
  const res = await call('GET', '/gateway/rules', { userId: 'nobody', roles: [], tenantIds: [] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.map((r) => r.resource), ['mcp__erp__get_order']);
});

test('GET /gateway/rules: platform admin sees all rules (including legacy names)', async () => {
  const res = await call('GET', '/gateway/rules', admin);
  assert.equal(res.status, 200);
  assert.equal(res.body.length, RULES.length);
});

test('GET /gateway/rules: unauthenticated is rejected 401 and audited', async () => {
  const res = await call('GET', '/gateway/rules', null);
  assertDenyAudit(res, 401, 'HUMAN_IDENTITY_REQUIRED', 'gateway.rules.read');
  assert.equal(ruleQueries().length, 0);
});

// ---------- POST /gateway/mask ----------

test('mask: cross-tenant resource is rejected before any rule lookup and audited', async () => {
  const res = await call('POST', '/gateway/mask', userA, { resource: 'tenant:plant-b:erp', payload: { b_secret: 'x' } });
  const log = assertDenyAudit(res, 403, 'TENANT_ACCESS_DENIED', 'gateway.mask');
  assert.equal(log.args[0], 'alice');
  assert.equal(ruleQueries().length, 0, 'must not read other tenant rule');
  assert.equal(res.body.payload, undefined);
});

test('mask: cross-tenant answer is identical whether or not the rule exists (no enumeration)', async () => {
  const exists = await call('POST', '/gateway/mask', userA, { resource: 'tenant:plant-b:erp', payload: {} });
  const missing = await call('POST', '/gateway/mask', userA, { resource: 'tenant:plant-b:nope', payload: {} });
  assert.equal(exists.status, missing.status);
  assert.equal(exists.body.error.code, missing.body.error.code);
});

test('mask: own-tenant and global rules are applied', async () => {
  let res = await call('POST', '/gateway/mask', userA, { resource: 'tenant:plant-a:erp', payload: { a_secret: 's', keep: 1 } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.payload, { a_secret: '***', keep: 1 });
  res = await call('POST', '/gateway/mask', userA, { resource: 'mcp__erp__get_order', payload: { customer: { phone: '138' } } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.payload, { customer: { phone: '***' } });
});

test('mask: forged prefix is a 400', async () => {
  const res = await call('POST', '/gateway/mask', userA, { resource: 'tenant:plant-a:tenant:plant-b:erp', payload: {} });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'GATEWAY_RULE_TENANT_INVALID');
});

// ---------- POST /gateway/check（限流） ----------

test('check: cross-tenant prefixed resource is rejected and audited (cannot burn other tenant quota)', async () => {
  const res = await call('POST', '/gateway/check', userA, { resource: 'tenant:plant-b:erp' });
  assertDenyAudit(res, 403, 'TENANT_ACCESS_DENIED', 'gateway.ratelimit');
});

test('check: global resource quota is bucketed per tenant; tenant A exhausting it does not affect tenant B', async () => {
  const resource = 'mcp__erp__get_order'; // rate_limit 2
  const a1 = await call('POST', '/gateway/check', userA, { resource });
  const a2 = await call('POST', '/gateway/check', userA, { resource });
  const a3 = await call('POST', '/gateway/check', userA, { resource });
  assert.deepEqual([a1.body.allowed, a2.body.allowed, a3.body.allowed], [true, true, false]);
  assert.equal(a3.body.tenantId, 'plant-a');
  const b1 = await call('POST', '/gateway/check', { userId: 'bob', roles: [], tenantIds: ['plant-b'] }, { resource });
  assert.equal(b1.status, 200);
  assert.equal(b1.body.allowed, true);
  assert.equal(b1.body.count, 1);
  assert.equal(b1.body.tenantId, 'plant-b');
});

test('check: body tenantId of a non-member tenant is rejected and audited', async () => {
  const res = await call('POST', '/gateway/check', userA, { resource: 'mcp__erp__get_order', tenantId: 'plant-b' });
  assertDenyAudit(res, 403, 'TENANT_ACCESS_DENIED', 'gateway.ratelimit');
});

test('check: multi-tenant user without default must select a tenant', async () => {
  const res = await call('POST', '/gateway/check', userAB, { resource: 'mcp__erp__get_order' });
  assertDenyAudit(res, 400, 'TENANT_SELECTION_REQUIRED', 'gateway.ratelimit');
  const ok = await call('POST', '/gateway/check', userAB, { resource: 'mcp__erp__get_order', tenantId: 'plant-b' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.tenantId, 'plant-b');
});

test('check: node principal counts against its certificate tenant', async () => {
  const res = await call('POST', '/gateway/check', { nodeId: 'node-c', tenantId: 'plant-c' }, { resource: 'mcp__erp__get_order' });
  assert.equal(res.status, 200);
  assert.equal(res.body.tenantId, 'plant-c');
});

test('check: own-tenant prefixed resource allowed', async () => {
  const res = await call('POST', '/gateway/check', userA, { resource: 'tenant:plant-a:erp' });
  assert.equal(res.status, 200);
  assert.equal(res.body.tenantId, 'plant-a');
});

// ---------- egress / mcp / version：tenantId / sessionId 以身份为准 ----------

const CHECKS = [
  { name: 'egress', path: '/gateway/egress/check', action: 'gateway.egress', body: { url: 'https://api.example.com/x' } },
  { name: 'mcp', path: '/gateway/mcp/check', action: 'gateway.mcp', body: { server: 'github', tool: 'read_file' } },
  { name: 'version', path: '/gateway/version/check', action: 'gateway.dsh-version', body: { version: 'irrelevant' } },
];

for (const check of CHECKS) {
  for (const [label, principal] of [['user', userA], ['node', nodeA], ['service', serviceA]]) {
    test(`${check.name}: ${label} claiming another tenant is rejected and audited`, async () => {
      const res = await call('POST', check.path, principal, { ...check.body, tenantId: 'plant-b', sessionId: 'ses_x' });
      const log = assertDenyAudit(res, 403, 'TENANT_ACCESS_DENIED', check.action);
      const scope = JSON.parse(JSON.parse(log.args[3]).dataScope);
      assert.equal(scope.claimedTenantId, 'plant-b');
      assert.equal(scope.sessionVerified, false);
      assert.equal(pool.dnsCalls, 0, 'no DNS lookup for rejected caller');
    });
  }

  test(`${check.name}: matching tenant is verified; audit tenantId is authoritative and sessionId is only claimed`, async () => {
    const res = await call('POST', check.path, nodeA, { ...check.body, tenantId: 'plant-a', sessionId: 'ses_1' });
    assert.notEqual(res.status, 403, JSON.stringify(res.body));
    const logs = audits();
    assert.equal(logs.length, 1);
    assert.equal(logs[0].args[0], 'node-a');
    const scope = JSON.parse(JSON.parse(logs[0].args[3]).dataScope);
    assert.equal(scope.tenantId, 'plant-a');
    assert.equal(scope.tenantSource, 'identity-verified');
    assert.equal(scope.claimedSessionId, 'ses_1');
    assert.equal(scope.sessionVerified, false);
    assert.equal(scope.sessionId, undefined, 'unverified sessionId must not be recorded as authoritative');
  });

  test(`${check.name}: without tenantId the tenant is derived from identity (no rejection)`, async () => {
    const res = await call('POST', check.path, serviceA, { ...check.body });
    assert.notEqual(res.status, 403, JSON.stringify(res.body));
    const scope = JSON.parse(JSON.parse(audits()[0].args[3]).dataScope);
    assert.equal(scope.tenantId, 'plant-a');
    assert.equal(scope.tenantSource, 'identity');
  });

  test(`${check.name}: invalid tenantId type is a 400 and audited`, async () => {
    const res = await call('POST', check.path, userA, { ...check.body, tenantId: 42 });
    assertDenyAudit(res, 400, 'TENANT_ID_INVALID', check.action);
  });
}

test('mcp: PEP-shaped call (Bearer user, sessionId only, no tenantId) still allowed', async () => {
  const res = await call('POST', '/gateway/mcp/check', userA,
    { server: 'github', tool: 'read_file', runtimeToolName: 'mcp__github__read_file', sessionId: 'ses_pep' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.allowed, true);
  const scope = JSON.parse(JSON.parse(audits()[0].args[3]).dataScope);
  assert.equal(scope.tenantId, 'plant-a');
  assert.equal(scope.claimedSessionId, 'ses_pep');
});

test('egress: multi-tenant user without tenantId is recorded with its tenant list, not rejected', async () => {
  const res = await call('POST', '/gateway/egress/check', userAB, { url: 'https://api.example.com/x' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const scope = JSON.parse(JSON.parse(audits()[0].args[3]).dataScope);
  assert.equal(scope.tenantId, null);
  assert.deepEqual(scope.tenantIds, ['plant-a', 'plant-b']);
  assert.equal(scope.tenantSource, 'identity-multi');
});

test('platform admin may select any tenant on check endpoints (recorded as selector)', async () => {
  const res = await call('POST', '/gateway/mcp/check', admin, { server: 'github', tool: 'read_file', tenantId: 'plant-z' });
  assert.equal(res.status, 200);
  const scope = JSON.parse(JSON.parse(audits()[0].args[3]).dataScope);
  assert.equal(scope.tenantId, 'plant-z');
  assert.equal(scope.tenantSource, 'platform-admin-selector');
});
