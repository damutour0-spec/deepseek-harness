// EAAGP-PHASE2-P0 / P0-3：Ontology 最小 API 验证（真实 PostgreSQL，embedded-postgres，非持久）。
// 覆盖：
//   1) 纯计算 API：/ontologies/validate|compile（正向 PASS + 负向 422 + YAML 错误）；
//   2) 复用 P0-2 Registry（类型/schema 已注册、limits）与 AssetPermission（VIEW/EDIT、租户隔离）；
//   3) 草稿保存/读取/编译/读取 compiled JSON；compiledDigest = sha256(canonical compiled JSON)；
//   4) 编译幂等（同 source 重复编译不重复 bump revision）；乐观锁冲突 409；
//   5) 非 ontology 资产拒绝、未编译 compiled 404、权限拒绝写拒绝审计。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { registerAssetTypeRegistry } from '../src/asset-type-registry.ts';
import { canonicalJson } from '../src/compiler.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p03_ontology_api_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p03-ontology-api-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;
const BASE = readFileSync(join(HERE, 'fixtures/ontology/p0-7-kitting.positive.yaml'), 'utf8');

const ONTOLOGY_ASSET = 'asset.p03.ontology';
const TOOL_ASSET = 'asset.p03.tool';

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberA = { userId: 'u.member-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

let epg;
let pool;
let app;
let baseUrl;

const encode = (value) => encodeURIComponent(value);
const sha256 = (payload) => 'sha256:' + createHash('sha256').update(payload).digest('hex');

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

async function call(method, path, options = {}) {
  const { auth = ownerA, body } = options;
  const headers = { 'x-test-auth': JSON.stringify(auth) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const statelessValidate = (body, auth = ownerA) => call('POST', '/api/v1/ontologies/validate', { auth, body });
const statelessCompile = (body, auth = ownerA) => call('POST', '/api/v1/ontologies/compile', { auth, body });
const createDraft = (assetId, body, auth = ownerA) => call('POST', `/api/v1/assets/${encode(assetId)}/ontology-drafts`, { auth, body });
const updateDraft = (assetId, draftId, body, auth = ownerA) => call('PUT', `/api/v1/assets/${encode(assetId)}/ontology-drafts/${encode(draftId)}`, { auth, body });
const compileDraft = (assetId, draftId, body = {}, auth = ownerA) => call('POST', `/api/v1/assets/${encode(assetId)}/ontology-drafts/${encode(draftId)}/compile`, { auth, body });
const readDraft = (assetId, draftId, auth = ownerA) => call('GET', `/api/v1/assets/${encode(assetId)}/ontology-drafts/${encode(draftId)}`, { auth });
const readCompiled = (assetId, draftId, auth = ownerA) => call('GET', `/api/v1/assets/${encode(assetId)}/ontology-drafts/${encode(draftId)}/compiled`, { auth });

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
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Ontology','P03 Ontology API','u.owner-a','tenant-a','draft','ontology','ontology'),
            ($2,'Tool','P03 Tool API','u.owner-a','tenant-a','draft','tool','tool')`,
    [ONTOLOGY_ASSET, TOOL_ASSET],
  );
  await client.end();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAssetTypeRegistry(app, pool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('P0-3 API：/ontologies/validate 正向四层 PASS（复用 P0-2 Registry 断言）', async () => {
  const res = await statelessValidate({ source: BASE });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.valid, true);
  assert.equal(res.body.readyForBuild, true);
  assert.deepEqual(res.body.report.layers, { schema: 'PASS', semantic: 'PASS', dependency: 'PASS', ready: 'PASS' });
  assert.equal(res.body.report.validatorId, 'ontology-compiler-validator/0.1.0');
  assert.equal(res.body.report.schemaVersion, 'eaagp.ontology/v1');
  assert.match(res.body.report.sourceDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(res.body.report.compiledDigest, /^sha256:[0-9a-f]{64}$/);
});

test('P0-3 API：/ontologies/compile 返回 compiled JSON（digest 可独立复算）与 P0-4 所需 descriptor', async () => {
  const res = await statelessCompile({ source: BASE });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.report.readyForBuild, true);
  assert.ok(res.body.compiled);
  assert.equal(res.body.compiledJson, canonicalJson(res.body.compiled));
  assert.equal(res.body.report.compiledDigest, sha256(Buffer.from(res.body.compiledJson, 'utf8')));
  assert.equal(res.body.report.contentDigest, res.body.report.compiledDigest);
  assert.deepEqual(res.body.compiled.counts, { objects: 5, properties: 27, relations: 5, actions: 5, rules: 2 });
  assert.ok(res.body.compiledJson.includes('"toolRefs"'));
});

test('P0-3 API：非法 YAML validate=200 结构化报告，compile=422 fail-closed', async () => {
  const invalid = 'apiVersion: eaagp.io/v1\nkind: Ontology\nobjects: [unclosed\n';
  const validated = await statelessValidate({ source: invalid });
  assert.equal(validated.status, 200, JSON.stringify(validated.body));
  assert.equal(validated.body.valid, false);
  assert.ok(validated.body.report.diagnostics.some((item) => item.code === 'ONT_YAML_INVALID'));

  const compiled = await statelessCompile({ source: invalid });
  assert.equal(compiled.status, 422, JSON.stringify(compiled.body));
  assert.equal(compiled.body.error.code, 'ONT_YAML_INVALID');
  assert.ok(compiled.body.error.details.report.diagnostics.length > 0);
});

test('P0-3 API：跨租户依赖在纯计算 compile 上 fail-closed（ONT_CROSS_TENANT_DEPENDENCY）', async () => {
  const res = await statelessCompile({ source: BASE, dependencies: { tenantId: 'tenant-b' } });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ONT_CROSS_TENANT_DEPENDENCY');
  assert.equal(res.body.error.details.firstError.path, '/dependenciesSnapshot/tenantId');
});

test('P0-3 API：草稿保存/读取复用 AssetPermission（EDIT/VIEW）与租户隔离', async () => {
  const created = await createDraft(ONTOLOGY_ASSET, { draftId: 'ontdraft.p03.main', source: BASE, message: 'p0-3 fixture' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.draft.revision, 1);
  assert.equal(created.body.draft.hasCompiled, false);
  assert.match(created.body.draft.sourceDigest, /^sha256:[0-9a-f]{64}$/);

  const read = await readDraft(ONTOLOGY_ASSET, 'ontdraft.p03.main', memberA);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.draft.source.yaml, BASE);
  assert.equal(read.body.draft.hasCompiled, false);

  const denied = await createDraft(ONTOLOGY_ASSET, { draftId: 'ontdraft.p03.denied', source: BASE }, memberA);
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ASSET_PERMISSION_DENIED');
  const denial = (await pool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.draft.create' AND outcome='DENY' AND resource_id=$1 ORDER BY occurred_at DESC LIMIT 1",
    [ONTOLOGY_ASSET],
  )).rows[0];
  assert.ok(denial, 'permission denial must be audited by the shared assetRouteHandler');

  const crossTenant = await readDraft(ONTOLOGY_ASSET, 'ontdraft.p03.main', memberB);
  assert.equal(crossTenant.status, 404, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.code, 'ASSET_NOT_FOUND');

  const notCompiled = await readCompiled(ONTOLOGY_ASSET, 'ontdraft.p03.main', memberA);
  assert.equal(notCompiled.status, 404, JSON.stringify(notCompiled.body));
  assert.equal(notCompiled.body.error.code, 'ONT_COMPILED_NOT_FOUND');
});

test('P0-3 API：编译草稿持久化 compiled JSON；读取 digest 与 canonical JSON 一致；重复编译幂等', async () => {
  const compiled = await compileDraft(ONTOLOGY_ASSET, 'ontdraft.p03.main');
  assert.equal(compiled.status, 200, JSON.stringify(compiled.body));
  assert.equal(compiled.body.report.readyForBuild, true);
  assert.equal(compiled.body.idempotentReplay, false);
  assert.equal(compiled.body.draft.revision, 2);
  assert.equal(compiled.body.draft.hasCompiled, true);
  assert.equal(compiled.body.compiledDigest, compiled.body.report.compiledDigest);

  const read = await readCompiled(ONTOLOGY_ASSET, 'ontdraft.p03.main', memberA);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.compiledDigest, compiled.body.compiledDigest);
  assert.equal(read.body.contentDigest, read.body.compiledDigest);
  assert.equal(read.body.compilerVersion, 'ontology-compiler/0.1.0');
  assert.equal(read.body.compiledDigest, sha256(Buffer.from(canonicalJson(read.body.compiled), 'utf8')));
  assert.deepEqual(read.body.layers, { schema: 'PASS', semantic: 'PASS', dependency: 'PASS', ready: 'PASS' });

  const replay = await compileDraft(ONTOLOGY_ASSET, 'ontdraft.p03.main');
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal(replay.body.draft.revision, 2, 'idempotent compile must not bump the draft revision');
  assert.equal(replay.body.compiledDigest, compiled.body.compiledDigest);

  const stale = await updateDraft(ONTOLOGY_ASSET, 'ontdraft.p03.main', { source: BASE, revision: 1 });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.error.code, 'ONT_DRAFT_REVISION_CONFLICT');
});

test('P0-3 API：非 ontology 资产拒绝写草稿；未编译草案编译失败 422 不落库', async () => {
  const mismatch = await createDraft(TOOL_ASSET, { source: BASE });
  assert.equal(mismatch.status, 422, JSON.stringify(mismatch.body));
  assert.equal(mismatch.body.error.code, 'ONT_ASSET_TYPE_MISMATCH');

  const created = await createDraft(ONTOLOGY_ASSET, { draftId: 'ontdraft.p03.invalid', source: 'apiVersion: eaagp.io/v1\nkind: Ontology\nobjects: [bad\n' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const before = (await pool.query('SELECT revision FROM asset_drafts WHERE id=$1', ['ontdraft.p03.invalid'])).rows[0].revision;

  const compiled = await compileDraft(ONTOLOGY_ASSET, 'ontdraft.p03.invalid');
  assert.equal(compiled.status, 422, JSON.stringify(compiled.body));
  assert.equal(compiled.body.error.code, 'ONT_YAML_INVALID');
  const afterRow = (await pool.query('SELECT revision, content FROM asset_drafts WHERE id=$1', ['ontdraft.p03.invalid'])).rows[0];
  assert.equal(afterRow.revision, before, 'failed compile must not change the draft revision');
  assert.equal(afterRow.content.compiled, null);
});
