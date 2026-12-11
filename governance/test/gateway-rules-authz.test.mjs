// TC-GW-P1-01：POST /gateway/rules 管理权限 + 租户限定的正反例。
// 服务器使用动态端口（listen port 0），经真实 HTTP 调用；pool 为内存假实现，记录 SQL 调用。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { registerGateway, GATEWAY_RULES_WRITE_PERMISSION } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const policy = normalizePolicy({ egress: { default: 'deny', allow: [] }, mcp: { default: 'deny', allow: [] } });
const previousAuthDisabled = process.env.AUTH_DISABLED;

function makePool() {
  const state = { calls: [], failAudit: false };
  state.query = async (sql, args = []) => {
    state.calls.push({ sql, args });
    if (sql.startsWith('INSERT INTO authz_log') && state.failAudit) throw new Error('audit unavailable');
    if (sql.includes('INSERT INTO gateway_rule')) {
      return { rows: [{ id: args[0], resource: args[1], mask_fields: args[2], rate_limit: args[3] }] };
    }
    return { rows: [] };
  };
  return state;
}

const pool = makePool();
let app;
let baseUrl;

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  app = Fastify({ logger: false });
  // 测试身份注入：x-test-auth 头为 JSON；不带头即未认证。
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerGateway(app, pool, { policy, dnsLookup: async () => [] });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  assert.ok(address && typeof address === 'object' && address.port > 0);
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await app.close();
  process.env.AUTH_DISABLED = previousAuthDisabled;
});

async function writeRule(auth, body) {
  pool.calls.length = 0;
  const headers = { 'content-type': 'application/json' };
  if (auth) headers['x-test-auth'] = JSON.stringify(auth);
  const res = await fetch(`${baseUrl}/gateway/rules`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const audits = () => pool.calls.filter((c) => c.sql.startsWith('INSERT INTO authz_log'));
const ruleWrites = () => pool.calls.filter((c) => c.sql.includes('INSERT INTO gateway_rule'));

function assertDeniedWithAudit(res, status, code, resource) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.requestId);
  assert.equal(ruleWrites().length, 0, 'gateway_rule must not be written on deny');
  const logs = audits();
  assert.equal(logs.length, 1, 'deny must write authz_log');
  assert.equal(logs[0].args[1], `gateway_rule:${resource}`);
  assert.equal(logs[0].args[2], GATEWAY_RULES_WRITE_PERMISSION);
  assert.equal(logs[0].args[4], false);
  assert.equal(JSON.parse(logs[0].args[3]).reason, code);
}

function assertAllowedWithAudit(res, resource, reason) {
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.resource, resource);
  const logs = audits();
  assert.equal(logs.length, 1, 'allow must write authz_log');
  assert.equal(logs[0].args[4], true);
  assert.equal(JSON.parse(logs[0].args[3]).reason, reason);
  assert.equal(ruleWrites().length, 1);
  assert.equal(ruleWrites()[0].args[1], resource);
}

const admin = { userId: 'root', roles: ['admin'], tenantIds: ['plant-a'] };
const tenantAdminA = { userId: 'ta', roles: ['tenant-admin'], tenantIds: ['plant-a'] };

test('placeholder permission name is gateway.rules.write (pending SEC-03)', () => {
  assert.equal(GATEWAY_RULES_WRITE_PERMISSION, 'gateway.rules.write');
});

test('unauthenticated request is rejected 401 and audited', async () => {
  const res = await writeRule(null, { resource: 'mcp__erp__get_order', maskFields: ['phone'] });
  assertDeniedWithAudit(res, 401, 'HUMAN_IDENTITY_REQUIRED', 'mcp__erp__get_order');
  assert.equal(audits()[0].args[0], 'anonymous');
});

test('logged-in user without admin role cannot change mask fields or rate limit', async () => {
  const res = await writeRule({ userId: 'bob', roles: ['operator'], tenantIds: ['plant-a'] },
    { resource: 'tenant:plant-a:mcp__erp__get_order', maskFields: [], rateLimit: 100000 });
  assertDeniedWithAudit(res, 403, 'AUTHZ_DENIED', 'tenant:plant-a:mcp__erp__get_order');
  assert.equal(audits()[0].args[0], 'bob');
});

test('node and service principals are rejected (human-only management action)', async () => {
  let res = await writeRule({ nodeId: 'node-1', tenantId: 'plant-a' }, { resource: 'tenant:plant-a:x' });
  assertDeniedWithAudit(res, 403, 'GATEWAY_RULES_HUMAN_ONLY', 'tenant:plant-a:x');
  res = await writeRule({ serviceId: 'sec', serviceTenantId: 'plant-a' }, { resource: 'x' });
  assertDeniedWithAudit(res, 403, 'GATEWAY_RULES_HUMAN_ONLY', 'x');
});

test('tenant admin cannot write another tenant rule (cross-tenant) and deny is audited', async () => {
  const res = await writeRule(tenantAdminA, { resource: 'tenant:plant-b:mcp__erp__get_order', maskFields: [] });
  assertDeniedWithAudit(res, 403, 'TENANT_ACCESS_DENIED', 'tenant:plant-b:mcp__erp__get_order');
  assert.equal(audits()[0].args[0], 'ta');
  assert.equal(JSON.parse(audits()[0].args[3]).dataScope, 'tenant:plant-b');
});

test('body tenantId is ignored; tenant comes from rule namespace + authenticated membership', async () => {
  const res = await writeRule(tenantAdminA, { resource: 'tenant:plant-b:x', tenantId: 'plant-a' });
  assertDeniedWithAudit(res, 403, 'TENANT_ACCESS_DENIED', 'tenant:plant-b:x');
});

test('tenant admin cannot write global (non-tenant) rules', async () => {
  const res = await writeRule(tenantAdminA, { resource: 'mcp__erp__get_order', maskFields: [] });
  assertDeniedWithAudit(res, 403, 'GATEWAY_RULES_PLATFORM_SCOPE', 'mcp__erp__get_order');
});

test('permission-holder without membership of the rule tenant is rejected', async () => {
  // 依据方案 C 裁定（Manager 2026-11-13 18:54）：权限点持有者 tenantIds 去重后必须恰好 1 个；0 个同样 fail-closed，
  // 拒绝码由 TENANT_MEMBERSHIP_REQUIRED 变为 TENANT_ADMIN_SINGLE_TENANT_REQUIRED（仍为 403 + authz_log）。
  const res = await writeRule({ userId: 'p', roles: [], permissions: ['gateway.rules.write'], tenantIds: [] },
    { resource: 'tenant:plant-a:x' });
  assertDeniedWithAudit(res, 403, 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED', 'tenant:plant-a:x');
});

test('deny still returns 403 when authz_log write fails (no silent allow)', async () => {
  pool.failAudit = true;
  try {
    const res = await writeRule({ userId: 'bob', roles: ['operator'], tenantIds: ['plant-a'] }, { resource: 'x' });
    assert.equal(res.status, 403);
    assert.equal(ruleWrites().length, 0);
  } finally { pool.failAudit = false; }
});

test('platform admin may write global rules (allowed + audited)', async () => {
  const res = await writeRule(admin, { resource: 'mcp__erp__get_order', maskFields: ['customer.phone'], rateLimit: 30 });
  assertAllowedWithAudit(res, 'mcp__erp__get_order', 'PLATFORM_ADMIN');
  assert.deepEqual(ruleWrites()[0].args, ['gateway.mcp__erp__get_order', 'mcp__erp__get_order', ['customer.phone'], 30]);
  assert.equal(JSON.parse(audits()[0].args[3]).dataScope, 'global');
});

test('platform admin may write any tenant rule', async () => {
  const res = await writeRule(admin, { resource: 'tenant:plant-b:x', maskFields: [] });
  assertAllowedWithAudit(res, 'tenant:plant-b:x', 'PLATFORM_ADMIN');
});

test('tenant admin may write own tenant rules', async () => {
  const res = await writeRule(tenantAdminA, { resource: 'tenant:plant-a:mcp__erp__get_order', maskFields: ['id_card'] });
  assertAllowedWithAudit(res, 'tenant:plant-a:mcp__erp__get_order', 'TENANT_ADMIN');
  assert.equal(JSON.parse(audits()[0].args[3]).dataScope, 'tenant:plant-a');
});

test('permission gateway.rules.write held by a multi-tenant user is rejected even for own-tenant rules (option C)', async () => {
  // 依据方案 C 裁定（Manager 2026-11-13 18:54）：原断言“属于 plant-a、plant-c 两个租户的权限点持有者写 tenant:plant-c:x 允许
  // （200，reason TENANT_ADMIN）”改为断言拒绝：403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED，写 authz_log，不落库。
  const res = await writeRule({ userId: 'p', roles: [], permissions: ['gateway.rules.write'], tenantIds: ['plant-a', 'plant-c'] },
    { resource: 'tenant:plant-c:x' });
  assertDeniedWithAudit(res, 403, 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED', 'tenant:plant-c:x');
  assert.equal(JSON.parse(audits()[0].args[3]).dataScope, 'tenant:plant-c');
});

test('permission gateway.rules.write held by a single-tenant user grants own-tenant write', async () => {
  // 方案 C 正例（Manager 2026-11-13 18:54）：单租户的权限点持有者写本租户规则，允许并写审计。
  const res = await writeRule({ userId: 'p1', roles: [], permissions: ['gateway.rules.write'], tenantIds: ['plant-c'] },
    { resource: 'tenant:plant-c:x' });
  assertAllowedWithAudit(res, 'tenant:plant-c:x', 'TENANT_ADMIN');
});

test('permission gateway.rules.write held by a single-tenant user cannot write another tenant rule (cross-tenant)', async () => {
  // TC-GW-03 补充（Manager 2026-11-13 19:21）：只属于 plant-c 的权限点持有者写 plant-a 的规则 → 403 TENANT_ACCESS_DENIED，写 authz_log，不落库。
  const res = await writeRule({ userId: 'p2', roles: [], permissions: ['gateway.rules.write'], tenantIds: ['plant-c'] },
    { resource: 'tenant:plant-a:x', maskFields: [] });
  assertDeniedWithAudit(res, 403, 'TENANT_ACCESS_DENIED', 'tenant:plant-a:x');
  assert.equal(audits()[0].args[0], 'p2');
  assert.equal(JSON.parse(audits()[0].args[3]).dataScope, 'tenant:plant-a');
});

test('allowed write fails closed (503, no rule write) when authz_log is unavailable', async () => {
  pool.failAudit = true;
  try {
    const res = await writeRule(admin, { resource: 'x', maskFields: [] });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'GATEWAY_AUDIT_UNAVAILABLE');
    assert.equal(ruleWrites().length, 0);
  } finally { pool.failAudit = false; }
});

test('validation: missing resource and malformed tenant namespace are 400 for authorized callers', async () => {
  let res = await writeRule(admin, { maskFields: [] });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'resource_required');
  assert.equal(ruleWrites().length, 0);
  res = await writeRule(admin, { resource: 'tenant::x' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'GATEWAY_RULE_TENANT_INVALID');
  assert.equal(ruleWrites().length, 0);
});
