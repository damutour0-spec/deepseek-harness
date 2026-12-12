// GW 第二轮（2026-11-13）：GET /gateway/rules 在 SQL 层按租户前缀过滤（真实 PostgreSQL，embedded-postgres，动态端口）。
// 断言：响应里没有其他租户的规则；并直接检查 SQL 返回的行（包装 pool.query）——相邻前缀 tenant:1 / tenant:10 / tenant:1_
// 的他租户行在 SQL 层就不返回。不合规的旧规则名（大写前缀、全角 tenant：）对非管理员隐藏。
// 只建本测试需要的两张表（结构同 db/schema.sql 的 gateway_rule / authz_log），不执行、不修改 db/migrations.mjs。
// 全量运行请加 --test-concurrency=1（见 governance/README.md 测试说明）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Pool } from 'pg';
import { registerGateway, parseRuleResource } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gateway_round2_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

const RESOURCES = [
  'mcp__erp__get_order', 'tool.mes.*',
  'tenant:1:a', 'tenant:1:b',
  'tenant:10:a', 'tenant:10:b',
  'tenant:1_:a', 'tenant:11:a', 'tenant:2:a', 'tenant:1.0:a',
  'Tenant:1:legacy', 'TENANT:10:legacy', 'ｔｅｎａｎｔ：10:fullwidth', 'mcp__tenant:10:x',
];

let epg;
let rawPool;
let app;
let baseUrl;
const sqlRows = [];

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
      databaseDir: join(HERE, `../.pgdata-test-gateway-round2-${process.pid}`),
      user: USER, password: PASS, port, persistent: false,
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 4 });
    await rawPool.query(`CREATE TABLE gateway_rule (
      id TEXT PRIMARY KEY, resource TEXT NOT NULL UNIQUE, mask_fields TEXT[] NOT NULL DEFAULT '{}',
      rate_limit INTEGER NOT NULL DEFAULT 60, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await rawPool.query(`CREATE TABLE authz_log (
      id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, resource TEXT NOT NULL, action TEXT NOT NULL,
      data_scope TEXT, allowed BOOLEAN NOT NULL, when_ts TIMESTAMPTZ NOT NULL DEFAULT now())`);
    for (const r of RESOURCES) {
      await rawPool.query('INSERT INTO gateway_rule (id, resource) VALUES ($1,$2)', [`gateway.${r}`, r]);
    }
    // 包装 pool：记录 GET /gateway/rules 的 SQL 原始返回行，便于断言 SQL 层未返回他租户的行。
    const pool = {
      query: async (sql, args) => {
        const result = await rawPool.query(sql, args);
        if (/^SELECT \* FROM gateway_rule/.test(sql)) sqlRows.push({ sql, args, resources: result.rows.map((r) => r.resource) });
        return result;
      },
    };
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      const raw = req.headers['x-test-auth'];
      if (typeof raw === 'string') req.auth = JSON.parse(raw);
    });
    registerGateway(app, pool, { policy: normalizePolicy({ egress: { default: 'deny' }, mcp: { default: 'deny' } }), dnsLookup: async () => [] });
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

async function listAs(auth) {
  sqlRows.length = 0;
  const res = await fetch(`${baseUrl}/gateway/rules`, { headers: { 'x-test-auth': JSON.stringify(auth) } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(sqlRows.length, 1, 'exactly one SELECT on gateway_rule');
  // 排序口径与数据库排序规则无关：统一按 JS 码点排序后比较。
  return { resources: body.map((r) => r.resource).sort(), sql: sqlRows[0] };
}

const GLOBALS = ['mcp__erp__get_order', 'tool.mes.*'];

function assertNoForeignTenantRows(resources, ownTenants, label) {
  for (const r of resources) {
    const parsed = parseRuleResource(r);
    if (parsed.kind === 'tenant') assert.ok(ownTenants.includes(parsed.tenantId), `${label}: foreign tenant row ${r}`);
    for (const other of ['tenant:10:', 'tenant:11:', 'tenant:1_:', 'tenant:2:', 'tenant:1.0:', 'tenant:1:']) {
      const id = other.slice('tenant:'.length, -1);
      if (!ownTenants.includes(id)) assert.ok(!r.startsWith(other), `${label}: ${r} must not be returned`);
    }
  }
}

test('真实 PG：租户 1 成员只得到全局 + tenant:1: 规则；SQL 层不返回 tenant:10/11/1_/1.0/2 的行', async () => {
  const { resources, sql } = await listAs({ userId: 'u1', roles: [], tenantIds: ['1'] });
  assert.deepEqual(resources, [...GLOBALS, 'tenant:1:a', 'tenant:1:b'].sort());
  assertNoForeignTenantRows(sql.resources, ['1'], 'SQL rows');
  assert.deepEqual(sql.args, [['tenant:1:']]);
  // SQL 层可能带回的“全局候选”只有不含 ASCII tenant: 的名字（如全角伪装），随后由 parseRuleResource 隐藏。
  assert.ok(!resources.includes('ｔｅｎａｎｔ：10:fullwidth'));
  for (const r of sql.resources) assert.ok(!r.toLowerCase().includes('tenant:') || r.startsWith('tenant:1:'), `unexpected SQL row ${r}`);
});

test('真实 PG：租户 10 成员看不到 tenant:1:；租户 1_ 成员不会匹配 tenant:10 / tenant:11（_ 不是通配符）', async () => {
  const ten = await listAs({ userId: 'u10', roles: [], tenantIds: ['10'] });
  assert.deepEqual(ten.resources, [...GLOBALS, 'tenant:10:a', 'tenant:10:b'].sort());
  assertNoForeignTenantRows(ten.sql.resources, ['10'], 'tenant 10 SQL rows');
  const underscore = await listAs({ userId: 'u1_', roles: [], tenantIds: ['1_'] });
  assert.deepEqual(underscore.resources, [...GLOBALS, 'tenant:1_:a'].sort());
  assertNoForeignTenantRows(underscore.sql.resources, ['1_'], 'tenant 1_ SQL rows');
});

test('真实 PG：多租户成员（1、2）得到两个租户的规则，仍不含 10 / 11', async () => {
  const { resources, sql } = await listAs({ userId: 'u12', roles: [], tenantIds: ['1', '2'] });
  assert.deepEqual(resources, [...GLOBALS, 'tenant:1:a', 'tenant:1:b', 'tenant:2:a'].sort());
  assertNoForeignTenantRows(sql.resources, ['1', '2'], 'SQL rows');
});

test('真实 PG：节点证书主体按证书租户过滤；无租户用户只看到全局规则', async () => {
  const node = await listAs({ nodeId: 'n10', tenantId: '10' });
  assert.deepEqual(node.resources, [...GLOBALS, 'tenant:10:a', 'tenant:10:b'].sort());
  const none = await listAs({ userId: 'nobody', roles: [], tenantIds: [] });
  assert.deepEqual(none.resources, GLOBALS);
  assert.deepEqual(none.sql.args, [[]]);
  assertNoForeignTenantRows(none.sql.resources, [], 'no-tenant SQL rows');
});

test('真实 PG：平台管理员看到全部（含不合规旧规则名，便于清理）', async () => {
  const { resources } = await listAs({ userId: 'root', roles: ['admin'], tenantIds: [] });
  assert.deepEqual(resources, [...RESOURCES].sort());
});
