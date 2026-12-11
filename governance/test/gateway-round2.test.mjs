// GW 第二轮（2026-11-13）：方案 C 使用侧拒绝、gateway.rules.write 注释口径、限流计数键上限与过期清理、
// 资源名加固（Unicode 格式字符 / NFKC / 百分号编码的 tenant:）、平台管理员非法前缀 400 写审计、
// tenant:<id>: 前缀边界（tenant:1 不匹配 tenant:10）。
// 服务器使用动态端口（listen port 0），经真实 HTTP 调用；pool 为内存假实现，记录 SQL 调用。
// GET /gateway/rules 的 SQL 层过滤在真实 PostgreSQL（embedded-postgres）上另测：gateway-round2-rules-sql.test.mjs。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import {
  registerGateway, parseRuleResource, resolveRateLimitMaxKeys,
  GATEWAY_RULES_WRITE_PERMISSION, GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS,
} from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const policy = normalizePolicy({ egress: { default: 'deny', allow: [] }, mcp: { default: 'deny', allow: [] } });
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousMaxKeys = process.env.GATEWAY_RATELIMIT_MAX_KEYS;

const RULES = [
  { id: 'gateway.mcp__erp__get_order', resource: 'mcp__erp__get_order', mask_fields: ['customer.phone'], rate_limit: 100 },
  { id: 'gateway.tenant:1:erp', resource: 'tenant:1:erp', mask_fields: ['one_secret'], rate_limit: 100 },
  { id: 'gateway.tenant:10:erp', resource: 'tenant:10:erp', mask_fields: ['ten_secret'], rate_limit: 100 },
  { id: 'gateway.tenant:1_:erp', resource: 'tenant:1_:erp', mask_fields: ['x'], rate_limit: 100 },
];

function makePool() {
  const pool = { calls: [], failAudit: false };
  pool.query = async (sql, args = []) => {
    pool.calls.push({ sql, args });
    if (sql.startsWith('INSERT INTO authz_log') && pool.failAudit) throw new Error('audit down');
    if (sql.startsWith('SELECT * FROM gateway_rule')) return { rows: RULES.map((r) => ({ ...r })) };
    if (sql.startsWith('SELECT mask_fields FROM gateway_rule') || sql.startsWith('SELECT rate_limit FROM gateway_rule')) {
      const row = RULES.find((r) => r.resource === args[0]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (sql.includes('INSERT INTO gateway_rule')) return { rows: [{ id: args[0], resource: args[1], mask_fields: args[2], rate_limit: args[3] }] };
    return { rows: [] };
  };
  return pool;
}

async function startApp(pool, options = {}) {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerGateway(app, pool, { policy, dnsLookup: async () => [], ...options });
  await app.listen({ port: 0, host: '127.0.0.1' });
  return { app, baseUrl: `http://127.0.0.1:${app.server.address().port}` };
}

const pool = makePool();
let main;

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  delete process.env.GATEWAY_RATELIMIT_MAX_KEYS;
  main = await startApp(pool);
});

after(async () => {
  await main.app.close();
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (previousMaxKeys === undefined) delete process.env.GATEWAY_RATELIMIT_MAX_KEYS;
  else process.env.GATEWAY_RATELIMIT_MAX_KEYS = previousMaxKeys;
});

async function call(target, method, path, auth, body) {
  target.pool.calls.length = 0;
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) headers['x-test-auth'] = JSON.stringify(auth);
  const res = await fetch(`${target.baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const M = () => ({ pool, baseUrl: main.baseUrl });
const audits = (p = pool) => p.calls.filter((c) => c.sql.startsWith('INSERT INTO authz_log'));
const ruleWrites = (p = pool) => p.calls.filter((c) => c.sql.includes('INSERT INTO gateway_rule'));

function assertDenyAudit(res, status, code, action, p = pool) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.requestId);
  const logs = audits(p);
  assert.equal(logs.length, 1, 'deny must write exactly one authz_log row');
  assert.equal(logs[0].args[2], action);
  assert.equal(logs[0].args[4], false);
  assert.equal(JSON.parse(logs[0].args[3]).reason, code);
  return logs[0];
}

const admin = { userId: 'root', roles: ['admin'], tenantIds: [] };

// ---------- A1 方案 C：租户级管理角色必须恰好属于一个租户 ----------

for (const role of ['tenant-gateway-admin', 'tenant-admin']) {
  test(`方案C：${role} 属于两个租户时写本租户规则也被拒绝（403 + 审计）`, async () => {
    const res = await call(M(), 'POST', '/gateway/rules', { userId: 'ta2', roles: [role], tenantIds: ['plant-a', 'plant-b'] },
      { resource: 'tenant:plant-a:erp', maskFields: [] });
    assertDenyAudit(res, 403, 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED', GATEWAY_RULES_WRITE_PERMISSION);
    assert.equal(ruleWrites().length, 0);
  });

  test(`方案C：${role} 多租户即使有 defaultTenantId 也不放宽`, async () => {
    const res = await call(M(), 'POST', '/gateway/rules',
      { userId: 'ta2', roles: [role], tenantIds: ['plant-a', 'plant-b'], defaultTenantId: 'plant-a' },
      { resource: 'tenant:plant-a:erp', maskFields: [] });
    assertDenyAudit(res, 403, 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED', GATEWAY_RULES_WRITE_PERMISSION);
  });

  test(`方案C：${role} 没有任何租户时 fail-closed`, async () => {
    const res = await call(M(), 'POST', '/gateway/rules', { userId: 'ta0', roles: [role], tenantIds: [] },
      { resource: 'tenant:plant-a:erp', maskFields: [] });
    assertDenyAudit(res, 403, 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED', GATEWAY_RULES_WRITE_PERMISSION);
  });

  test(`方案C 正例：${role} 恰好一个租户（重复项去重）可写本租户规则`, async () => {
    const res = await call(M(), 'POST', '/gateway/rules', { userId: 'ta1', roles: [role], tenantIds: ['plant-a', 'plant-a'] },
      { resource: 'tenant:plant-a:erp', maskFields: [] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(JSON.parse(audits()[0].args[3]).reason, 'TENANT_ADMIN');
    assert.equal(ruleWrites().length, 1);
  });
}

test('方案C：审计 data_scope 记录目标租户，dataScope=tenant:<id>', async () => {
  const res = await call(M(), 'POST', '/gateway/rules', { userId: 'ta2', roles: ['tenant-gateway-admin'], tenantIds: ['plant-a', 'plant-b'] },
    { resource: 'tenant:plant-b:erp' });
  const log = assertDenyAudit(res, 403, 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED', GATEWAY_RULES_WRITE_PERMISSION);
  assert.equal(JSON.parse(log.args[3]).dataScope, 'tenant:plant-b');
  assert.equal(log.args[0], 'ta2');
});

test('方案C 不影响平台管理员（即使同时持有租户管理角色且属于多个租户）', async () => {
  const res = await call(M(), 'POST', '/gateway/rules',
    { userId: 'root2', roles: ['admin', 'tenant-gateway-admin'], tenantIds: ['plant-a', 'plant-b'] },
    { resource: 'tenant:plant-b:erp' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(JSON.parse(audits()[0].args[3]).reason, 'PLATFORM_ADMIN');
});

test('方案C 不改变普通多租户成员的限流检查口径（仍是 TENANT_SELECTION_REQUIRED / 请求体 tenantId 选择）', async () => {
  const multi = { userId: 'm', roles: [], tenantIds: ['1', '10'] };
  const denied = await call(M(), 'POST', '/gateway/check', multi, { resource: 'mcp__erp__get_order' });
  assertDenyAudit(denied, 400, 'TENANT_SELECTION_REQUIRED', 'gateway.ratelimit');
  const ok = await call(M(), 'POST', '/gateway/check', multi, { resource: 'mcp__erp__get_order', tenantId: '10' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.tenantId, '10');
});

// ---------- A2 注释口径 ----------

test('gateway.ts 注释：gateway.rules.write 已登记于 SEC-03（canonical sec.gatewayrules.manage），角色定名注释保持', () => {
  const src = readFileSync(new URL('../src/gateway.ts', import.meta.url), 'utf8');
  assert.ok(!src.includes('待 SEC-03 登记'), 'old placeholder wording must be gone');
  assert.match(src, /已登记于 SEC-03[^\n]*sec\.gatewayrules\.manage/);
  assert.match(src, /正式名 tenant-gateway-admin；tenant-admin 为旧名 alias/);
});

// ---------- A3 限流计数键上限与过期清理 ----------

test('resolveRateLimitMaxKeys：默认值、环境变量覆盖、非法值回退默认并告警', () => {
  const warnings = [];
  const warn = (m) => warnings.push(m);
  assert.equal(resolveRateLimitMaxKeys(undefined, undefined, warn), GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS);
  assert.equal(resolveRateLimitMaxKeys(undefined, '', warn), GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS);
  assert.equal(resolveRateLimitMaxKeys(undefined, '50', warn), 50);
  assert.equal(resolveRateLimitMaxKeys(7, '50', warn), 7);
  assert.equal(warnings.length, 0);
  for (const bad of ['abc', '0', '-5', '1.5', '1e3', 'NaN', '99999999999999999999']) {
    assert.equal(resolveRateLimitMaxKeys(undefined, bad, warn), GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS, bad);
  }
  assert.equal(warnings.length, 7);
  assert.equal(resolveRateLimitMaxKeys(0, undefined, warn), GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS);
  assert.equal(resolveRateLimitMaxKeys(-1, '3', warn), 3);
});

test('限流计数键达到上限：新键 503 GATEWAY_RATELIMIT_CAPACITY 并写审计；已有键继续计数；跨窗口过期清理后恢复', async () => {
  const p = makePool();
  let nowMs = 60_000 * 1000;
  const target = await startApp(p, { rateLimitMaxKeys: 2, now: () => nowMs });
  try {
    const user = { userId: 'u1', roles: [], tenantIds: ['1'] };
    const t = { pool: p, baseUrl: target.baseUrl };
    assert.equal((await call(t, 'POST', '/gateway/check', user, { resource: 'r1' })).status, 200);
    assert.equal((await call(t, 'POST', '/gateway/check', user, { resource: 'r2' })).status, 200);
    const full = await call(t, 'POST', '/gateway/check', user, { resource: 'r3' });
    const log = assertDenyAudit(full, 503, 'GATEWAY_RATELIMIT_CAPACITY', 'gateway.ratelimit', p);
    const scope = JSON.parse(JSON.parse(log.args[3]).dataScope);
    assert.equal(scope.maxKeys, 2);
    assert.equal(scope.keys, 2);
    assert.equal(scope.tenantId, '1');
    const existing = await call(t, 'POST', '/gateway/check', user, { resource: 'r1' });
    assert.equal(existing.status, 200);
    assert.equal(existing.body.count, 2, 'existing key keeps counting at capacity');
    nowMs += 60_000; // 下一个自然分钟：上一窗口的键全部过期清理
    const after = await call(t, 'POST', '/gateway/check', user, { resource: 'r3' });
    assert.equal(after.status, 200, JSON.stringify(after.body));
    assert.equal(after.body.count, 1);
    const r1 = await call(t, 'POST', '/gateway/check', user, { resource: 'r1' });
    assert.equal(r1.body.count, 1, 'expired key was swept and restarts from 1');
  } finally {
    await target.app.close();
  }
});

test('限流计数上限可由环境变量 GATEWAY_RATELIMIT_MAX_KEYS 设置；非法值回退默认（不会变成 0 而全部拒绝）', async () => {
  const p = makePool();
  process.env.GATEWAY_RATELIMIT_MAX_KEYS = '1';
  const target = await startApp(p);
  process.env.GATEWAY_RATELIMIT_MAX_KEYS = 'not-a-number';
  const target2 = await startApp(makePool());
  delete process.env.GATEWAY_RATELIMIT_MAX_KEYS;
  try {
    const user = { userId: 'u1', roles: [], tenantIds: ['1'] };
    const t = { pool: p, baseUrl: target.baseUrl };
    assert.equal((await call(t, 'POST', '/gateway/check', user, { resource: 'a' })).status, 200);
    assert.equal((await call(t, 'POST', '/gateway/check', user, { resource: 'b' })).body.error.code, 'GATEWAY_RATELIMIT_CAPACITY');
    const t2 = { pool: makePool(), baseUrl: target2.baseUrl };
    for (const r of ['a', 'b', 'c']) assert.equal((await call(t2, 'POST', '/gateway/check', user, { resource: r })).status, 200);
  } finally {
    await target.app.close();
    await target2.app.close();
  }
});

test('容量拒绝时审计写不进也仍然拒绝（503，不放行）', async () => {
  const p = makePool();
  const target = await startApp(p, { rateLimitMaxKeys: 1 });
  try {
    const user = { userId: 'u1', roles: [], tenantIds: ['1'] };
    const t = { pool: p, baseUrl: target.baseUrl };
    await call(t, 'POST', '/gateway/check', user, { resource: 'a' });
    p.failAudit = true;
    const res = await call(t, 'POST', '/gateway/check', user, { resource: 'b' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'GATEWAY_RATELIMIT_CAPACITY');
  } finally {
    await target.app.close();
  }
});

// ---------- A4 资源名加固 ----------

const HARDENING_INVALID = [
  'mcp__erp\u200b__get_order', // ZWSP
  '\u200btenant:1:x', 'tenant:1:x\u200d', 'tenant:1\u2060:x', '\ufefftool.mes', 'tool\u202emes', '\u00adtool', // ZWJ / WJ / BOM / RLO / soft hyphen
  'ｔｅｎａｎｔ：10:x', 'ｔｅｎａｎｔ:10:x', 'tenant：10:x', 'ＴＥＮＡＮＴ:10:x', // 全角 / 兼容字符
  '%74enant:10:x', 'tenant%3A10%3Ax', 'tenant%3a10:x', '%2574enant%253A10:x', 'mcp__%54ENANT%3A10', 'x%E2%80%8Btenant:10', // 百分号编码 / 双重编码
  'mcp__te\u200bnant:10:x', 'ｍｃｐ__tenant:10',
  'tenant:1:%74enant:10:x', 'tenant:1:ｔｅｎａｎｔ：10:x', 'tenant:1:tenant%3A10%3Ax', // 名称部分嵌套
];

test('parseRuleResource：Unicode 格式字符、全角/兼容字符、百分号编码的 tenant: 一律 invalid', () => {
  for (const bad of HARDENING_INVALID) {
    assert.equal(parseRuleResource(bad).kind, 'invalid', `expected invalid: ${JSON.stringify(bad)}`);
  }
});

test('parseRuleResource：合法全局 / 租户规则不受加固影响（含无害的百分号与非法百分号序列）', () => {
  assert.equal(parseRuleResource('mcp__erp__get_order').kind, 'global');
  assert.equal(parseRuleResource('tool.mes.*').kind, 'global');
  assert.equal(parseRuleResource('api%20v1').kind, 'global');
  assert.equal(parseRuleResource('rate%ZZlimit').kind, 'global');
  assert.equal(parseRuleResource('数据.订单').kind, 'global');
  assert.deepEqual(parseRuleResource('tenant:1:erp'), { kind: 'tenant', resource: 'tenant:1:erp', tenantId: '1', name: 'erp' });
  assert.equal(parseRuleResource('tenant:10:erp').tenantId, '10');
});

test('平台管理员用非法 / 伪装前缀创建规则：400 且写 deny 审计（allowed=false），不落库', async () => {
  for (const resource of ['ｔｅｎａｎｔ：10:x', '%74enant:10:x', 'mcp\u200b', 'Tenant:10:x', 'tenant:1:tenant:10:x']) {
    const res = await call(M(), 'POST', '/gateway/rules', admin, { resource, maskFields: [] });
    const log = assertDenyAudit(res, 400, 'GATEWAY_RULE_TENANT_INVALID', GATEWAY_RULES_WRITE_PERMISSION);
    assert.equal(log.args[0], 'root');
    assert.equal(ruleWrites().length, 0, resource);
  }
});

test('平台管理员缺 resource：400 resource_required，也写 deny 审计', async () => {
  const res = await call(M(), 'POST', '/gateway/rules', admin, { maskFields: [] });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'resource_required');
  const logs = audits();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].args[4], false);
  assert.equal(JSON.parse(logs[0].args[3]).reason, 'resource_required');
});

test('mask / check 对伪装前缀资源返回 400 GATEWAY_RULE_TENANT_INVALID，不查规则', async () => {
  const user = { userId: 'u10', roles: [], tenantIds: ['1'] };
  for (const resource of ['ｔｅｎａｎｔ：10:erp', '%74enant:10:erp', 'tenant:10\u200b:erp']) {
    const m = await call(M(), 'POST', '/gateway/mask', user, { resource, payload: { ten_secret: 's' } });
    assert.equal(m.status, 400, resource);
    assert.equal(m.body.error.code, 'GATEWAY_RULE_TENANT_INVALID');
    const c = await call(M(), 'POST', '/gateway/check', user, { resource });
    assert.equal(c.status, 400, resource);
    assert.equal(pool.calls.filter((x) => /gateway_rule/.test(x.sql)).length, 0);
  }
});

// ---------- 前缀边界：tenant:1 不匹配 tenant:10 ----------

const ta1 = { userId: 'ta1', roles: ['tenant-gateway-admin'], tenantIds: ['1'] };
const member1 = { userId: 'm1', roles: [], tenantIds: ['1'] };

test('前缀边界（写）：租户 1 的管理员不能写 tenant:10:x / tenant:1_:x，可写 tenant:1:x', async () => {
  for (const resource of ['tenant:10:x', 'tenant:1_:x', 'tenant:1.0:x']) {
    const res = await call(M(), 'POST', '/gateway/rules', ta1, { resource });
    assertDenyAudit(res, 403, 'TENANT_ACCESS_DENIED', GATEWAY_RULES_WRITE_PERMISSION);
    assert.equal(ruleWrites().length, 0);
  }
  const ok = await call(M(), 'POST', '/gateway/rules', ta1, { resource: 'tenant:1:x' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test('前缀边界（读 / 脱敏）：租户 1 成员读 tenant:10:erp 被拒且不查库，读 tenant:1:erp 正常', async () => {
  const denied = await call(M(), 'POST', '/gateway/mask', member1, { resource: 'tenant:10:erp', payload: { ten_secret: 's' } });
  assertDenyAudit(denied, 403, 'TENANT_ACCESS_DENIED', 'gateway.mask');
  assert.equal(pool.calls.filter((c) => /gateway_rule/.test(c.sql)).length, 0);
  const ok = await call(M(), 'POST', '/gateway/mask', member1, { resource: 'tenant:1:erp', payload: { one_secret: 's', ten_secret: 't' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.payload, { one_secret: '***', ten_secret: 't' });
});

test('前缀边界（限流计数）：租户 1 成员不能为 tenant:10:erp 计数；tenant:1:erp 的计数键属于租户 1', async () => {
  const denied = await call(M(), 'POST', '/gateway/check', member1, { resource: 'tenant:10:erp' });
  assertDenyAudit(denied, 403, 'TENANT_ACCESS_DENIED', 'gateway.ratelimit');
  const ok = await call(M(), 'POST', '/gateway/check', member1, { resource: 'tenant:1:erp' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.tenantId, '1');
  const member10 = { userId: 'm10', roles: [], tenantIds: ['10'] };
  const ten = await call(M(), 'POST', '/gateway/check', member10, { resource: 'tenant:10:erp' });
  assert.equal(ten.body.tenantId, '10');
  assert.equal(ten.body.count, 1, 'tenant 10 counter is independent from tenant 1');
});

test('前缀边界（GET 过滤）：租户 1 成员只得到全局 + tenant:1: 规则；SQL 参数为精确前缀 tenant:1:', async () => {
  const res = await call(M(), 'GET', '/gateway/rules', member1);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.map((r) => r.resource), ['mcp__erp__get_order', 'tenant:1:erp']);
  const q = pool.calls.find((c) => c.sql.startsWith('SELECT * FROM gateway_rule'));
  assert.match(q.sql, /left\(resource, char_length\(p\.prefix\)\) = p\.prefix/);
  assert.doesNotMatch(q.sql, /LIKE/i);
  assert.deepEqual(q.args, [['tenant:1:']]);
});

test('GET 过滤：平台管理员不带过滤条件，看到全部', async () => {
  const res = await call(M(), 'GET', '/gateway/rules', admin);
  assert.equal(res.body.length, RULES.length);
  const q = pool.calls.find((c) => c.sql.startsWith('SELECT * FROM gateway_rule'));
  assert.equal(q.args.length, 0);
});
