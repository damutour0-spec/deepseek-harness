// EAAGP-001 S5（本体精确版本、import 闭包、映射评审与候选）E0 测试。
//   - stable URI 跨版本不变，版本 URI 全局唯一；重复版本 409；
//   - import 闭包顺序 root→imports；form 环时 400 并返回完整路径；
//   - 关系 domain/range/cardinality 校验与层级环拒绝；
//   - 映射 PENDING 不能作为 hard 依赖；REVIEWED 后放行；旧 revision 评审 409；
//   - 术语 deprecated 必须有同本体替代且无环，旧映射保留；
//   - 自动候选只生成建议，采纳也只创建 PENDING 映射；
//   - 跨租户 404 + 拒绝审计。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；E0 固定夹具。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerOntologyGovernanceRoutes } from '../src/ontologies/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_asset_s5_ontology_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const encode = (value) => encodeURIComponent(value);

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
  const { auth = ownerA, body, headers = {} } = options;
  const requestHeaders = { ...authHeaders(auth), ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, { method, headers: requestHeaders, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

let ontologyA;
let ontologyB;
let ontologyC;
let termA1;
let termA1v11;
let termA2;
let termB1;

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-asset-s5-${process.pid}`), user: USER, password: PASS, port, persistent: false });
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
  registerOntologyGovernanceRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  const a = await call('POST', '/api/v1/ontologies', { body: { id: 'ont.a', name: 'Ontology A', namespace: 'urn:ontology-a' } });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  ontologyA = a.body.ontologyId;
  const b = await call('POST', '/api/v1/ontologies', { body: { id: 'ont.b', name: 'Ontology B', namespace: 'urn:ontology-b' } });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  ontologyB = b.body.ontologyId;
  const c = await call('POST', '/api/v1/ontologies', { body: { id: 'ont.c', name: 'Ontology C', namespace: 'urn:ontology-c' } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  ontologyC = c.body.ontologyId;

  const a1 = await call('POST', '/api/v1/ontologies/ont.a/terms', { body: { uri: 'urn:ontology-a:term-a1', version: 'v1.0', label: 'Term A1', dataType: 'string' } });
  assert.equal(a1.status, 200, JSON.stringify(a1.body));
  termA1 = a1.body.termId;
  const a1v11 = await call('POST', '/api/v1/ontologies/ont.a/terms', { body: { uri: 'urn:ontology-a:term-a1', version: '1.1', label: 'Term A1 v1.1', dataType: 'string' } });
  assert.equal(a1v11.status, 200, JSON.stringify(a1v11.body));
  termA1v11 = a1v11.body.termId;
  const a2 = await call('POST', '/api/v1/ontologies/ont.a/terms', { body: { uri: 'urn:ontology-a:term-a2', version: 'v1.0', label: 'Term A2', dataType: 'number' } });
  assert.equal(a2.status, 200, JSON.stringify(a2.body));
  termA2 = a2.body.termId;
  const b1 = await call('POST', '/api/v1/ontologies/ont.b/terms', { body: { uri: 'urn:ontology-b:term-b1', version: 'v1.0', label: 'Term B1', dataType: 'string' } });
  assert.equal(b1.status, 200, JSON.stringify(b1.body));
  termB1 = b1.body.termId;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-asset-s5-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('S5 URI：稳定 URI 跨版本不变，版本 URI 变化；重复版本 409；非法 URI 422', async () => {
  const detail = await call('GET', `/api/v1/ontology-terms/${encode(termA1)}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.stableUri, 'urn:ontology-a:term-a1');
  assert.equal(detail.body.versionUri, 'urn:ontology-a:term-a1:v1.0');
  assert.equal(detail.body.termVersionId, 'urn:ontology-a:term-a1:v1.0');

  const newer = await call('GET', `/api/v1/ontology-terms/${encode(termA1v11)}`);
  assert.equal(newer.body.stableUri, detail.body.stableUri, 'stable URI must not change across versions');
  assert.equal(newer.body.versionUri, 'urn:ontology-a:term-a1:v1.1');
  assert.notEqual(newer.body.versionUri, detail.body.versionUri);

  const duplicate = await call('POST', '/api/v1/ontologies/ont.a/terms', { body: { uri: 'urn:ontology-a:term-a1', version: 'v1.0', label: 'dup' } });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'ONTOLOGY_TERM_EXISTS');

  const invalid = await call('POST', '/api/v1/ontologies/ont.a/terms', { body: { uri: 'http://example.com/a', version: 'v1.0', label: 'bad' } });
  assert.equal(invalid.status, 422);
  assert.equal(invalid.body.error.code, 'ONTOLOGY_TERM_URI_INVALID');
});

test('S5 Import：闭包顺序 root→imports；导入环 400 带完整路径', async () => {
  const ba = await call('POST', '/api/v1/ontologies/ont.b/imports', { body: { importedOntologyId: 'ont.a' } });
  assert.equal(ba.status, 200, JSON.stringify(ba.body));
  const closureB = await call('GET', '/api/v1/ontologies/ont.b/import-closure');
  assert.equal(closureB.status, 200, JSON.stringify(closureB.body));
  assert.deepEqual(closureB.body.closure, ['ont.b', 'ont.a']);
  assert.equal(closureB.body.cycles.length, 0);
  assert.ok(closureB.body.closureDigest.startsWith('sha256:'));

  const cb = await call('POST', '/api/v1/ontologies/ont.c/imports', { body: { importedOntologyId: 'ont.b' } });
  assert.equal(cb.status, 200, JSON.stringify(cb.body));
  const closureC = await call('GET', '/api/v1/ontologies/ont.c/import-closure');
  assert.deepEqual(closureC.body.closure, ['ont.c', 'ont.b', 'ont.a']);

  const cycle = await call('POST', '/api/v1/ontologies/ont.a/imports', { body: { importedOntologyId: 'ont.c' } });
  assert.equal(cycle.status, 400, JSON.stringify(cycle.body));
  assert.equal(cycle.body.error.code, 'ONTOLOGY_IMPORT_CYCLE');
  const path = cycle.body.error.details.cyclePath;
  assert.equal(path[0], 'ont.a');
  assert.equal(path[path.length - 1], 'ont.a');
  assert.ok(path.includes('ont.c') && path.includes('ont.b'));

  const self = await call('POST', '/api/v1/ontologies/ont.a/imports', { body: { importedOntologyId: 'ont.a' } });
  assert.equal(self.status, 422);
  assert.equal(self.body.error.code, 'ONTOLOGY_IMPORT_SELF');
});

test('S5 关系：domain/range/cardinality 校验；层级环 409 带路径', async () => {
  const ok = await call('POST', '/api/v1/ontologies/ont.a/relations', {
    body: { sourceTermId: termA1, targetTermId: termA2, relationType: 'references', domain: 'urn:ontology-a:term-a1', range: 'urn:ontology-a:term-a2', cardinality: 'one-to-many' },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.cardinality, 'one-to-many');

  const badDomain = await call('POST', '/api/v1/ontologies/ont.a/relations', {
    body: { sourceTermId: termA1, targetTermId: termA2, relationType: 'references', domain: 'urn:ontology-a:wrong' },
  });
  assert.equal(badDomain.status, 422);
  assert.equal(badDomain.body.error.code, 'ONTOLOGY_RELATION_DOMAIN_MISMATCH');

  const badCardinality = await call('POST', '/api/v1/ontologies/ont.a/relations', {
    body: { sourceTermId: termA1, targetTermId: termA2, relationType: 'references', cardinality: 'many' },
  });
  assert.equal(badCardinality.status, 422);
  assert.equal(badCardinality.body.error.code, 'ONTOLOGY_RELATION_CARDINALITY_INVALID');

  const hierarchy = await call('POST', '/api/v1/ontologies/ont.a/relations', {
    body: { sourceTermId: termA1, targetTermId: termA2, relationType: 'subClassOf', cardinality: 'one-to-many' },
  });
  assert.equal(hierarchy.status, 200, JSON.stringify(hierarchy.body));
  const cycle = await call('POST', '/api/v1/ontologies/ont.a/relations', {
    body: { sourceTermId: termA2, targetTermId: termA1, relationType: 'subClassOf' },
  });
  assert.equal(cycle.status, 409, JSON.stringify(cycle.body));
  assert.equal(cycle.body.error.code, 'ONTOLOGY_RELATION_CYCLE');
  assert.ok(cycle.body.error.details.cyclePath.length >= 2);
});

test('S5 映射：PENDING 阻断 hard 依赖；REVIEWED 放行；旧 revision 评审 409', async () => {
  const created = await call('POST', '/api/v1/ontologies/ont.a/mappings', {
    body: { sourceTermId: termA1, targetTermId: termB1, relationType: 'exactMatch', required: true, evidence: ['fixture'] },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const mappingId = created.body.mappingId;
  assert.equal(created.body.reviewStatus, 'PENDING');
  assert.equal(created.body.hardReferenceAllowed, false);

  const blocked = await call('POST', `/api/v1/ontology-mappings/${encode(mappingId)}/hard-reference-check`, { body: {} });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'ONTOLOGY_MAPPING_NOT_REVIEWED');

  const reviewed = await call('POST', `/api/v1/ontology-mappings/${encode(mappingId)}/reviews`, {
    body: { decision: 'REVIEWED', mappingRevision: 1, reasonCode: 'SEMANTICS_VERIFIED' },
  });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
  assert.equal(reviewed.body.reviewStatus, 'REVIEWED');
  assert.equal(reviewed.body.hardReferenceAllowed, true);
  assert.equal(reviewed.body.mappingRevision, 2);
  assert.equal(reviewed.body.review.reviewerId, 'u.owner-a');

  const allowed = await call('POST', `/api/v1/ontology-mappings/${encode(mappingId)}/hard-reference-check`, { body: {} });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.hardReferenceAllowed, true);

  const stale = await call('POST', `/api/v1/ontology-mappings/${encode(mappingId)}/reviews`, {
    body: { decision: 'REJECTED', mappingRevision: 1 },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'ONTOLOGY_MAPPING_REVISION_CONFLICT');
});

test('S5 术语废弃：必须有同本体替代、无环；旧映射保留并提示替代', async () => {
  const deprecated = await call('POST', `/api/v1/ontology-terms/${encode(termA1)}/deprecate`, { body: { replacedByTermId: termA1v11 } });
  assert.equal(deprecated.status, 200, JSON.stringify(deprecated.body));
  assert.equal(deprecated.body.status, 'DEPRECATED');
  assert.equal(deprecated.body.replacementSuggested, true);
  assert.equal(deprecated.body.replacementTermVersionId, 'urn:ontology-a:term-a1:v1.1');
  assert.ok(deprecated.body.affectedMappingCount >= 1, 'historical mappings must be retained');

  const replay = await call('POST', `/api/v1/ontology-terms/${encode(termA1)}/deprecate`, { body: { replacedByTermId: termA1v11 } });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotentReplay, true);

  const missing = await call('POST', `/api/v1/ontology-terms/${encode(termA2)}/deprecate`, { body: {} });
  assert.equal(missing.status, 422);
  assert.equal(missing.body.error.code, 'ONTOLOGY_TERM_REPLACEMENT_REQUIRED');

  const deprecatedTarget = await call('POST', `/api/v1/ontology-terms/${encode(termA1v11)}/deprecate`, { body: { replacedByTermId: termA1 } });
  assert.equal(deprecatedTarget.status, 422);
  assert.equal(deprecatedTarget.body.error.code, 'ONTOLOGY_TERM_REPLACEMENT_DEPRECATED');
});

test('S5 候选：自动建议不创建映射；人工采纳只创建 PENDING 映射', async () => {
  const before = (await rawPool.query("SELECT count(*)::int AS n FROM ontology_mappings WHERE ontology_id='ont.a'")).rows[0].n;
  const suggestion = await call('POST', '/api/v1/ontologies/ont.a/candidate-suggestions', {
    body: { termId: termA2, sourceRef: 'knowledge-doc:doc-1#section-2', sourceType: 'knowledge-document', confidence: 0.82, evidence: ['keyword match'] },
  });
  assert.equal(suggestion.status, 200, JSON.stringify(suggestion.body));
  assert.equal(suggestion.body.automatic, true);
  assert.equal(suggestion.body.createsMappingAutomatically, false);
  assert.equal(suggestion.body.status, 'SUGGESTED');
  const after = (await rawPool.query("SELECT count(*)::int AS n FROM ontology_mappings WHERE ontology_id='ont.a'")).rows[0].n;
  assert.equal(after, before, 'automatic candidate must not create a mapping');

  const accepted = await call('POST', `/api/v1/ontology-candidate-suggestions/${encode(suggestion.body.suggestionId)}/accept`, {
    body: { targetTermId: termB1, relationType: 'relatedMatch' },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.status, 'ACCEPTED');
  assert.equal(accepted.body.mappingReviewStatus, 'PENDING');
  assert.equal(accepted.body.hardReferenceAllowed, false);
  assert.equal(accepted.body.automaticMappingCreated, false);
  assert.equal(accepted.body.mapping.reviewStatus, 'PENDING');
});

test('S5 跨租户：本体详情 404 + 拒绝审计', async () => {
  const denied = await call('GET', '/api/v1/ontologies/ont.a', { auth: memberB });
  assert.equal(denied.status, 404, JSON.stringify(denied.body));
  assert.equal(denied.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
  const audit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.asset.read' AND outcome='DENY' AND resource_type='ontology' AND tenant_id='tenant-a' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.ok(audit, 'cross-tenant ontology read must write a denial audit');
});
