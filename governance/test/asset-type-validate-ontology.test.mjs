// EAAGP-PHASE2-P0 / C1（QA F-01）：`POST /api/v1/asset-types/:code/validate` 对 ontology 必须走
// P0-3 真 Compiler/Validator，而不是 P0-2 结构骨架（旧行为对缺 objects/primaryKey 的 payload 返回 valid=true）。
//
// 覆盖：
//   1) 正向：合法 Ontology（含 primaryKey，结构化 document）→ 200 + valid=true + 四层 PASS +
//      validatorId=ontology-compiler-validator/0.1.0 + skeleton=false + compiledDigest；
//   2) 正向：YAML source 入口（P0-3 SoT）→ 同样走真校验并通过；
//   3) 负向（稳定性）：无 objects / 无 primaryKey / 无效 toolRef / 空 payload 均 valid=false +
//      stable `ONT_*` code + JSON Pointer path（不再假阳性）；
//   4) 骨架类型标识：tool/knowledge/skill 仍是结构骨架，响应显式 validatorId + skeleton:true；
//   5) P0-2 响应形状兼容：code/schemaVersion/valid/diagnostics/contentDigest 仍在。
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
const DB = 'mfg_c1_asset_type_validate_ontology_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-c1-validate-ontology-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

const skeletonValidatorId = 'asset-type-structural-skeleton/v1';
const ontologyValidatorId = 'ontology-compiler-validator/0.1.0';
const ontologySchemaVersion = 'eaagp.ontology/v1';

let epg;
let rawPool;
let app;
let baseUrl;

const adminA = { userId: 'u.admin-a', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

/** 合法 Ontology：L1 结构 + L2 语义（primaryKey 已声明且 required）+ L3/L4 均通过。 */
const VALID_ONTOLOGY = Object.freeze({
  apiVersion: 'eaagp.io/v1',
  kind: 'Ontology',
  metadata: { name: 'manufacturing', version: '1.0.0' },
  domain: { id: 'manufacturing', name: 'Manufacturing' },
  objects: [
    {
      id: 'WorkOrder',
      name: 'Work Order',
      primaryKey: 'workOrderNo',
      properties: [{ name: 'workOrderNo', type: 'string', required: true }],
    },
  ],
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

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

async function validateOntology(body) {
  return call('POST', '/api/v1/asset-types/ontology/validate', { body });
}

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

test('C1 正向：合法 Ontology（含 primaryKey）走 P0-3 真校验 → valid=true + 四层 PASS', async () => {
  const res = await validateOntology({ content: VALID_ONTOLOGY });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.code, 'ontology');
  assert.equal(res.body.schemaVersion, ontologySchemaVersion);
  assert.equal(res.body.valid, true);
  assert.equal(res.body.skeleton, false);
  assert.equal(res.body.validatorId, ontologyValidatorId);
  assert.equal(res.body.readyForBuild, true);
  assert.deepEqual(res.body.layers, { schema: 'PASS', semantic: 'PASS', dependency: 'PASS', ready: 'PASS' });
  assert.deepEqual(res.body.diagnostics, []);
  assert.equal(res.body.counts.objects, 1);
  assert.equal(res.body.counts.properties, 1);
  // P0-2 形状兼容：contentDigest 仍为提交内容摘要；compiledDigest 是 additive 字段。
  assert.match(res.body.contentDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(res.body.compiledDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(res.body.report.valid, true);
  assert.equal(res.body.report.readyForBuild, true);
});

test('C1 正向：YAML source 入口同样走 P0-3（5 对象 / 5 Action 的 M1 fixture）', async () => {
  const source = readFileSync(join(HERE, 'fixtures/ontology/p0-7-kitting.positive.yaml'), 'utf8');
  const res = await validateOntology({ content: source });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.valid, true, JSON.stringify(res.body.diagnostics));
  assert.equal(res.body.skeleton, false);
  assert.equal(res.body.validatorId, ontologyValidatorId);
  assert.equal(res.body.readyForBuild, true);
  assert.deepEqual(res.body.diagnostics, []);
  assert.equal(res.body.counts.objects, 5);
  assert.equal(res.body.counts.actions, 5);
  assert.equal(res.body.toolRefs.length, 5);
  assert.match(res.body.sourceDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(res.body.compiledDigest, /^sha256:[0-9a-f]{64}$/);
});

test('C1 负向：无 objects → valid=false + ONT_SCHEMA_INVALID @ /objects（旧骨架会假阳性）', async () => {
  const { objects, ...noObjects } = VALID_ONTOLOGY;
  assert.ok(objects);
  const res = await validateOntology({ content: noObjects });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
  const details = res.body.error.details;
  assert.equal(details.valid, false);
  assert.equal(details.skeleton, false);
  assert.equal(details.firstError.code, 'ONT_SCHEMA_INVALID');
  assert.equal(details.firstError.path, '/objects');
  assert.ok(details.diagnostics.some((item) => item.code === 'ONT_SCHEMA_INVALID' && item.path === '/objects'));
  assert.equal(details.report.valid, false);
});

test('C1 负向：无 primaryKey → valid=false + ONT_SCHEMA_INVALID @ /objects/0/primaryKey', async () => {
  const noPrimaryKey = clone(VALID_ONTOLOGY);
  delete noPrimaryKey.objects[0].primaryKey;
  const res = await validateOntology({ content: noPrimaryKey });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  const details = res.body.error.details;
  assert.equal(details.valid, false);
  assert.equal(details.firstError.code, 'ONT_SCHEMA_INVALID');
  assert.equal(details.firstError.path, '/objects/0/primaryKey');
  assert.ok(details.diagnostics.some((item) => item.code === 'ONT_SCHEMA_INVALID' && item.path === '/objects/0/primaryKey'));
});

test('C1 负向：无效 toolRef → valid=false + ONT_TOOL_REF_INVALID @ /actions/0/toolRef', async () => {
  const badToolRef = clone(VALID_ONTOLOGY);
  badToolRef.objects[0].properties.push({ name: 'status', type: 'string' });
  badToolRef.actions = [{
    id: 'query_work_order',
    name: 'Query Work Order',
    target: 'WorkOrder',
    toolRef: 'erp_unknown', // 非 <namespace>.<name> 形式，L2 拒绝
  }];
  const res = await validateOntology({ content: badToolRef });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  const details = res.body.error.details;
  assert.equal(details.valid, false);
  assert.equal(details.firstError.code, 'ONT_TOOL_REF_INVALID');
  assert.equal(details.firstError.path, '/actions/0/toolRef');
  assert.equal(details.firstError.stage, 'SEMANTIC');
  assert.ok(details.diagnostics.some((item) => item.code === 'ONT_TOOL_REF_INVALID' && item.path === '/actions/0/toolRef'));
  assert.equal(details.layers.semantic, 'FAIL');
});

test('C1 负向（fail-closed）：空 payload 不再 valid=true', async () => {
  const res = await validateOntology({ content: {} });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  const details = res.body.error.details;
  assert.equal(details.valid, false);
  assert.ok(details.diagnostics.length > 0);
  assert.ok(details.diagnostics.every((item) => item.code.startsWith('ONT_')));
  assert.equal(details.report.valid, false);

  const missingContent = await validateOntology({});
  assert.equal(missingContent.status, 422, JSON.stringify(missingContent.body));
  assert.equal(missingContent.body.error.details.valid, false);
});

test('C1 骨架类型标识：tool/knowledge/skill 保留骨架但显式 validatorId + skeleton:true', async () => {
  const cases = [
    ['tool', {
      runtimeToolName: 'erp.query_work_order',
      namespace: 'erp',
      description: 'query work order',
      executionMode: 'gateway',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      riskClass: 'low',
    }],
    ['knowledge', {
      description: 'ERP knowledge base',
      parserVersion: 'parser-v1',
      chunkStrategy: { size: 400, overlap: 40 },
      retrievalConfig: { topK: 5 },
      sourceRefs: ['doc.erp.gp51'],
    }],
    ['skill', {
      description: 'kitting skill',
      whenToUse: 'when kitting is requested',
      skillMarkdown: '# Kitting',
    }],
  ];
  for (const [code, content] of cases) {
    const res = await call('POST', `/api/v1/asset-types/${code}/validate`, { body: { content } });
    assert.equal(res.status, 200, `${code}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.valid, true, code);
    assert.equal(res.body.skeleton, true, `${code} must be marked as skeleton`);
    assert.equal(res.body.validatorId, skeletonValidatorId, code);
    assert.equal(res.body.code, code);
    // 骨架类型不伪造 P0-3 四层报告。
    assert.equal(res.body.layers, undefined, code);
    assert.equal(res.body.report, undefined, code);
  }
});

test('C1 骨架类型：非法内容仍是骨架 422（diagnostics 形状不变）', async () => {
  const res = await call('POST', '/api/v1/asset-types/tool/validate', {
    body: {
      content: {
        runtimeToolName: 'erp.query', namespace: 'erp', description: 'query', executionMode: 'ssh', riskClass: 'low',
      },
    },
  });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
  assert.equal(res.body.error.details.valid, false);
  assert.equal(res.body.error.details.skeleton, true);
  assert.equal(res.body.error.details.validatorId, skeletonValidatorId);
  assert.ok(res.body.error.details.diagnostics.some((item) => item.code === 'ASSET_TYPE_SCHEMA_FIELD_ENUM_MISMATCH'));
});
