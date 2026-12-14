// EAAGP-PHASE2-P0 / P0-2：AssetType Registry API 验证（真实 PostgreSQL，embedded-postgres，非持久）。
// 覆盖：
//   1) 首批类型种子查询（列表/详情/未知 404）；
//   2) 注册（platform admin）+ `ast.type.register` 审计 + 幂等回放不重复记账；
//   3) 冲突：同名不同类型定义 409、同 schema 版本不改写 409、schemaVersion=latest 422；
//   4) 校验入口：ontology 已接入 P0-3 真 Compiler/Validator（四层 + ONT_* 诊断；C1/QA F-01），
//      其余类型保持结构骨架；未注册 schema 版本 fail-closed。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssetTypeRegistry } from '../src/asset-type-registry.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p02_asset_type_registry_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p02-type-registry-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const adminA = { userId: 'u.admin-a', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberA = { userId: 'u.member-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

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

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

function authHeaders(auth) {
  return { 'x-test-auth': JSON.stringify(auth) };
}

async function call(method, path, options = {}) {
  const { auth = adminA, body, headers = {} } = options;
  const requestHeaders = { ...authHeaders(auth), ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, { method, headers: requestHeaders, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

const ONTOLOGY_CONTENT = Object.freeze({
  apiVersion: 'eaagp.io/v1',
  kind: 'Ontology',
  metadata: { name: 'manufacturing', version: '1.0.0' },
  domain: { id: 'manufacturing', name: 'Manufacturing' },
  objects: [{
    id: 'WorkOrder',
    name: 'Work Order',
    primaryKey: 'workOrderNo',
    properties: [{ name: 'workOrderNo', type: 'string', required: true }],
  }],
});

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAssetTypeRegistry(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('P0-2 Registry：首批四类型 + P1 追加类型可查询，列表不含大 JSON Schema', async () => {
  const list = await call('GET', '/api/v1/asset-types');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  // P0-2 四类型 + P1-2 v58 追加的 context / mcp-server（只追加、不覆盖 P0 行）。
  assert.deepEqual(list.body.items.map((item) => item.code), ['context', 'knowledge', 'mcp-server', 'ontology', 'schema', 'skill', 'tool']);
  assert.ok(list.body.items.every((item) => item.schemaVersions.length >= 1));
  assert.ok(list.body.items.every((item) => item.jsonSchema === undefined));
  assert.deepEqual(list.body.items.find((item) => item.code === 'ontology').deliveryChannels, ['ARTIFACT']);
  // P1-2：tool/knowledge 在 v1 骨架之上追加 v2；P0 指针仍指向 v1（历史解析口径不变）。
  assert.deepEqual(list.body.items.find((item) => item.code === 'tool').schemaVersions.map((item) => item.schemaVersion), ['eaagp.tool/v1', 'eaagp.tool/v2']);
  assert.equal(list.body.items.find((item) => item.code === 'knowledge').manifestType, 'KNOWLEDGE');

  const active = await call('GET', '/api/v1/asset-types?status=active');
  assert.equal(active.body.items.length, 7);
  const invalid = await call('GET', '/api/v1/asset-types?status=retired');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'ASSET_TYPE_INVALID');
});

test('P0-2 Registry：类型详情含 schema/evaluator/adapter；未知类型 404', async () => {
  const detail = await call('GET', '/api/v1/asset-types/ontology');
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.displayName, 'Ontology');
  assert.equal(detail.body.schemas.length, 1);
  assert.equal(detail.body.schemas[0].schemaVersion, 'eaagp.ontology/v1');
  assert.equal(detail.body.schemas[0].validatorId, 'asset-type-structural-skeleton/v1');
  assert.ok(detail.body.schemas[0].jsonSchema.required.includes('apiVersion'));
  assert.deepEqual(detail.body.evaluators.map((item) => item.evaluatorId), ['ontology.dependency', 'ontology.schema', 'ontology.semantic']);
  assert.deepEqual(detail.body.adapters.map((item) => item.adapterId), ['ontology-artifact']);

  const missing = await call('GET', '/api/v1/asset-types/does-not-exist');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'ASSET_TYPE_NOT_FOUND');
});

test('P0-2 Registry：注册需要 platform admin（403 + 拒绝审计）', async () => {
  const res = await call('POST', '/api/v1/asset-types', {
    auth: memberA,
    body: { code: 'prompt', displayName: 'Prompt', schemaVersion: 'eaagp.prompt/v1' },
  });
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ASSET_TYPE_FORBIDDEN');
  assert.ok(res.body.error.decisionId, 'denial must carry a local guard decisionId');
  const denial = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.type.register' AND outcome='DENY' AND resource_id='prompt' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.ok(denial, 'type registration denial must be audited');
  assert.equal(denial.tenant_id, 'tenant-a');
});

test('P0-2 Registry：admin 注册新类型写 ast.type.register，重复注册幂等不重复记账', async () => {
  const body = {
    code: 'demo-type',
    displayName: 'Demo Type',
    schemaVersion: 'eaagp.demo-type/v1',
    contentModel: 'hybrid',
    manifestType: 'CONFIG',
    deliveryChannels: ['CONFIG'],
    lifecyclePolicy: { requiresApproval: false },
    limits: { sourceBytes: 262144, compiledBytes: 262144 },
    jsonSchema: { type: 'object', required: ['providerId'], properties: { providerId: { type: 'string' } } },
    evaluators: [{ id: 'demo.provider-check', version: '1' }],
    adapters: [{ id: 'demo-resolver', protocol: 'internal', capabilities: ['CONFIG'] }],
  };
  const created = await call('POST', '/api/v1/asset-types', { body });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.type.code, 'demo-type');
  assert.equal(created.body.idempotentReplay, false);
  assert.equal(created.body.type.schemas.length, 1);
  assert.deepEqual(created.body.type.evaluators.map((item) => item.evaluatorId), ['demo.provider-check']);
  assert.deepEqual(created.body.type.adapters.map((item) => item.adapterId), ['demo-resolver']);

  const audits = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.type.register' AND outcome='SUCCEEDED' AND resource_id='demo-type'",
  )).rows[0].n;
  assert.equal(audits, 1);

  const replay = await call('POST', '/api/v1/asset-types', { body });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  const afterReplay = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.type.register' AND outcome='SUCCEEDED' AND resource_id='demo-type'",
  )).rows[0].n;
  assert.equal(afterReplay, 1, 'idempotent replay must not write a second audit fact');
});

test('P0-2 Registry：冲突与非法 schemaVersion', async () => {
  const conflict = await call('POST', '/api/v1/asset-types', {
    body: { code: 'demo-type', displayName: 'Demo Renamed', schemaVersion: 'eaagp.demo-type/v1' },
  });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  assert.equal(conflict.body.error.code, 'ASSET_TYPE_CONFLICT');

  const schemaConflict = await call('POST', '/api/v1/asset-types', {
    body: {
      code: 'demo-type', displayName: 'Demo Type', schemaVersion: 'eaagp.demo-type/v1',
      contentModel: 'hybrid', manifestType: 'CONFIG',
      jsonSchema: { type: 'object', required: ['differentField'] },
    },
  });
  assert.equal(schemaConflict.status, 409, JSON.stringify(schemaConflict.body));
  assert.equal(schemaConflict.body.error.code, 'ASSET_TYPE_SCHEMA_CONFLICT');

  const latest = await call('POST', '/api/v1/asset-types', {
    body: { code: 'prompt', displayName: 'Prompt', schemaVersion: 'latest' },
  });
  assert.equal(latest.status, 422, JSON.stringify(latest.body));
  assert.equal(latest.body.error.code, 'ASSET_TYPE_SCHEMA_VERSION_INVALID');
});

test('P0-2/P0-3 校验入口：ontology 走真校验；tool 骨架仍返回结构化 diagnostics', async () => {
  const valid = await call('POST', '/api/v1/asset-types/ontology/validate', { body: { content: ONTOLOGY_CONTENT } });
  assert.equal(valid.status, 200, JSON.stringify(valid.body));
  assert.equal(valid.body.valid, true);
  assert.equal(valid.body.skeleton, false);
  assert.equal(valid.body.validatorId, 'ontology-compiler-validator/0.1.0');
  assert.equal(valid.body.readyForBuild, true);
  assert.deepEqual(valid.body.diagnostics, []);
  assert.match(valid.body.contentDigest, /^sha256:[0-9a-f]{64}$/);

  const missing = await call('POST', '/api/v1/asset-types/ontology/validate', {
    body: { content: { kind: 'Ontology', metadata: { name: 'x', version: '1.0.0' } } },
  });
  assert.equal(missing.status, 422, JSON.stringify(missing.body));
  assert.equal(missing.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
  assert.equal(missing.body.error.details.valid, false);
  const codes = missing.body.error.details.diagnostics.map((item) => item.code);
  assert.ok(codes.includes('ONT_SCHEMA_INVALID'));
  assert.ok(missing.body.error.details.diagnostics.some((item) => item.path === '/apiVersion'));

  const mismatch = await call('POST', '/api/v1/asset-types/ontology/validate', {
    body: { content: { ...ONTOLOGY_CONTENT, apiVersion: 'eaagp.io/v2' } },
  });
  assert.equal(mismatch.status, 422);
  assert.ok(mismatch.body.error.details.diagnostics.some((item) => item.code === 'ONT_SCHEMA_INVALID' && item.path === '/apiVersion'));

  const enumMismatch = await call('POST', '/api/v1/asset-types/tool/validate', {
    body: {
      content: {
        runtimeToolName: 'erp.query', namespace: 'erp', description: 'query', executionMode: 'ssh', riskClass: 'low',
      },
    },
  });
  assert.equal(enumMismatch.status, 422);
  assert.equal(enumMismatch.body.error.details.skeleton, true);
  assert.ok(enumMismatch.body.error.details.diagnostics.some((item) => item.code === 'ASSET_TYPE_SCHEMA_FIELD_ENUM_MISMATCH'));

  const unknownVersion = await call('POST', '/api/v1/asset-types/ontology/validate', {
    body: { schemaVersion: 'eaagp.ontology/v9', content: ONTOLOGY_CONTENT },
  });
  assert.equal(unknownVersion.status, 422, JSON.stringify(unknownVersion.body));
  assert.equal(unknownVersion.body.error.code, 'ASSET_TYPE_SCHEMA_VERSION_UNKNOWN');
});
