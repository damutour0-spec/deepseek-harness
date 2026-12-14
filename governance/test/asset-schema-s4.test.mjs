// EAAGP-001 S4（Schema import、方向性兼容与字段术语绑定）E0 测试。
//   - 同一变更在 backward／forward 下结论不同：新增 optional / required、类型收窄、删除 required；
//   - import 闭包顺序与环路径；
//   - 字段绑定精确 termVersionId；换绑需 revision；术语废弃返回 warning；
//   - 异步验证 PENDING → COMPLETED；validatorVersion 不匹配 / 不支持关键字 → PARTIAL；
//   - 非法 Schema 文档 → FAILED + errorCode；历史 validation 不覆盖；
//   - 跨租户读取 404。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；E0 固定夹具。
// Windows 用户名不是合法 UTF-8 时，initdb 改用 SQL_ASCII 再启动一次，断言不变。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import { bootEmbeddedPostgres } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerSchemaGovernanceRoutes } from '../src/schemas/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_asset_s4_schema_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;
let pgDir;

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

const versions = {};

async function createSchema(id, version, schema, imports) {
  const res = await call('POST', '/api/v1/schemas', { body: { id, version, schema, imports } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.versionId;
}

async function addVersion(id, version, schema, imports) {
  const res = await call('POST', `/api/v1/schemas/${encode(id)}/versions`, { body: { version, schema, imports } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.versionId;
}

async function validate(body) {
  const res = await call('POST', '/api/v1/schemas/schema.dir/validate', { body });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  pgDir = join(HERE, `../.pgdata-test-asset-s4-${process.pid}`);
  const pgBase = { user: USER, password: PASS, persistent: false };
  try {
    epg = await bootEmbeddedPostgres({
      ...pgBase,
      databaseDir: pgDir,
      port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = `${error?.message ?? ''}`;
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    pgDir = `${pgDir}-sqlascii`;
    epg = await bootEmbeddedPostgres({
      ...pgBase,
      databaseDir: pgDir,
      port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  const port = epg.options.port;
  await epg.createDatabase(DB);
  const client = new Client({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB });
  await client.connect();
  const version = (await client.query(`SELECT current_setting('server_version') AS server_version, current_setting('server_encoding') AS server_encoding, version() AS version`)).rows[0];
  console.log(`[asset-schema-s4] postgres ${version.server_version} encoding=${version.server_encoding} ${version.version}`);
  await runMigrations(client);
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
    VALUES
      ('ont.s4.a','Ontology','Ontology S4 A','u.owner-a','tenant-a','active','ontology'),
      ('ont.s4.b','Ontology','Ontology S4 B','u.owner-b','tenant-b','active','ontology')`);
  await client.query(`INSERT INTO ontology_details (asset_id, tenant_id, name, namespace, version)
    VALUES ('ont.s4.a','tenant-a','Ontology S4 A','urn:ontology-s4','v1.0'),
           ('ont.s4.b','tenant-b','Ontology S4 B','urn:ontology-s4b','v1.0')`);
  await client.query(`INSERT INTO ontology_terms (id, tenant_id, ontology_id, stable_uri, version, version_uri, label, data_type, status, revision, created_by)
    VALUES
      ('term.s4.name.v10','tenant-a','ont.s4.a','urn:ontology-s4:name','v1.0','urn:ontology-s4:name:v1.0','Name','string','ACTIVE',1,'u.owner-a'),
      ('term.s4.name.v11','tenant-a','ont.s4.a','urn:ontology-s4:name','v1.1','urn:ontology-s4:name:v1.1','Name v1.1','string','ACTIVE',1,'u.owner-a'),
      ('term.s4.b.x.v10','tenant-b','ont.s4.b','urn:ontology-s4b:x','v1.0','urn:ontology-s4b:x:v1.0','B X','string','ACTIVE',1,'u.owner-b')`);
  await client.end();

  rawPool = new Pool({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerSchemaGovernanceRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  const base = { type: 'object', properties: { name: { type: 'string' }, age: { type: 'number' } }, required: ['name'] };
  versions.dir10 = await createSchema('schema.dir', '1.0.0', base);
  versions.dir11 = await addVersion('schema.dir', '1.1.0', {
    type: 'object', properties: { name: { type: 'string' }, age: { type: 'number' }, email: { type: 'string' } }, required: ['name'],
  });
  versions.dir12 = await addVersion('schema.dir', '1.2.0', {
    type: 'object', properties: { name: { type: 'string' }, age: { type: 'number' }, email: { type: 'string' } }, required: ['name', 'email'],
  });
  versions.dir13 = await addVersion('schema.dir', '1.3.0', {
    type: 'object', properties: { name: { type: 'string' }, age: { type: 'integer' } }, required: ['name'],
  });
  versions.dir14 = await addVersion('schema.dir', '1.4.0', {
    type: 'object', properties: { age: { type: 'number' } }, required: [],
  });
  versions.dir15 = await addVersion('schema.dir', '1.5.0', { type: 'str' });

  versions.cycleA = await createSchema('schema.cycle.a', '1.0.0', { type: 'object', properties: { a: { type: 'string' } } });
  versions.cycleB = await createSchema('schema.cycle.b', '1.0.0', { type: 'object', properties: { b: { type: 'string' } } });
  versions.cycleC = await createSchema('schema.cycle.c', '1.0.0', { type: 'object', properties: { c: { type: 'string' } } });

  const bigProperties = {};
  for (let index = 0; index < 250; index += 1) bigProperties[`field${index}`] = { type: 'string' };
  versions.big = await createSchema('schema.big', '1.0.0', { type: 'object', properties: bigProperties });

  versions.partial10 = await createSchema('schema.partial', '1.0.0', { type: 'object', properties: { a: { type: 'string' } } });
  versions.partial11 = await addVersion('schema.partial', '1.1.0', {
    type: 'object', properties: { a: { oneOf: [{ type: 'string' }, { type: 'number' }] } },
  });
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (pgDir) {
    try { rmSync(pgDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
  }
});

test('S4 方向矩阵：optional 新增双向兼容；required 新增 backward 不兼容／forward 兼容', async () => {
  const backward = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir11, mode: 'backward' });
  assert.equal(backward.result, 'compatible', JSON.stringify(backward));
  assert.equal(backward.pathDiff.length >= 1, true);
  const optional = backward.pathDiff.find((item) => item.path === '$.properties.email');
  assert.equal(optional.changeType, 'property_added');
  assert.equal(optional.optional, true);
  assert.equal(optional.compatibility, 'compatible');

  const forward = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir11, mode: 'forward' });
  assert.equal(forward.result, 'compatible');

  const requiredBackward = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir12, mode: 'backward' });
  assert.equal(requiredBackward.result, 'incompatible');
  assert.ok(requiredBackward.reasonCodes.includes('CONSUMER_INPUT_REQUIRED_ADDED'));
  assert.equal(requiredBackward.pathDiff.find((item) => item.path === '$.properties.email').compatibility, 'incompatible');

  const requiredForward = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir12, mode: 'forward' });
  assert.equal(requiredForward.result, 'compatible', JSON.stringify(requiredForward));
});

test('S4 方向矩阵：类型收窄 backward 不兼容／forward 兼容；删除 required 反向', async () => {
  const narrowed = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir13, mode: 'backward' });
  assert.equal(narrowed.result, 'incompatible');
  const typeChange = narrowed.pathDiff.find((item) => item.path === '$.properties.age');
  assert.equal(typeChange.changeType, 'type_changed');
  assert.equal(typeChange.reasonCode, 'TYPE_NARROWED');
  assert.equal(typeChange.backwardCompatible, false);
  assert.equal(typeChange.forwardCompatible, true);
  const narrowedForward = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir13, mode: 'forward' });
  assert.equal(narrowedForward.result, 'compatible');

  const removed = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir14, mode: 'backward' });
  assert.equal(removed.result, 'compatible', JSON.stringify(removed));
  const removedForward = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir14, mode: 'forward' });
  assert.equal(removedForward.result, 'incompatible');
  assert.ok(removedForward.reasonCodes.includes('PRODUCER_MAY_OMIT_REQUIRED_FIELD'));

  const full = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir13, mode: 'full' });
  assert.equal(full.result, 'incompatible');
});

test('S4 import：闭包顺序与环路径', async () => {
  const bImportsA = await call('POST', '/api/v1/schemas/schema.cycle.b/imports', { body: { importedVersionId: versions.cycleA } });
  assert.equal(bImportsA.status, 200, JSON.stringify(bImportsA.body));
  const cImportsB = await call('POST', '/api/v1/schemas/schema.cycle.c/imports', { body: { importedVersionId: versions.cycleB } });
  assert.equal(cImportsB.status, 200, JSON.stringify(cImportsB.body));
  const closure = await call('GET', '/api/v1/schemas/schema.cycle.c/imports');
  assert.equal(closure.status, 200, JSON.stringify(closure.body));
  assert.deepEqual(closure.body.closure, [versions.cycleC, versions.cycleB, versions.cycleA]);
  assert.ok(closure.body.closureDigest.startsWith('sha256:'));

  const cycle = await call('POST', '/api/v1/schemas/schema.cycle.a/imports', { body: { importedVersionId: versions.cycleC } });
  assert.equal(cycle.status, 400, JSON.stringify(cycle.body));
  assert.equal(cycle.body.error.code, 'SCHEMA_IMPORT_CYCLE');
  const path = cycle.body.error.details.cyclePath;
  assert.equal(path[0], versions.cycleA);
  assert.equal(path[path.length - 1], versions.cycleA);
  assert.ok(path.includes(versions.cycleB) && path.includes(versions.cycleC));
});

test('S4 字段绑定：精确 termVersionId、换绑 revision、废弃 warning、跨租户拒绝', async () => {
  const bound = await call('POST', '/api/v1/schemas/schema.dir/field-bindings', {
    body: { schemaVersionId: versions.dir10, sourcePath: '$.properties.name', termVersionId: 'urn:ontology-s4:name:v1.0' },
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.body));
  assert.equal(bound.body.termVersionId, 'urn:ontology-s4:name:v1.0');
  assert.equal(bound.body.termStableUri, 'urn:ontology-s4:name');
  assert.equal(bound.body.bindingStatus, 'approved');
  assert.equal(bound.body.warning, null);
  assert.equal(bound.body.bindingRevision, 1);

  const invalidPath = await call('POST', '/api/v1/schemas/schema.dir/field-bindings', {
    body: { schemaVersionId: versions.dir10, sourcePath: '$.properties.missing', termVersionId: 'urn:ontology-s4:name:v1.0' },
  });
  assert.equal(invalidPath.status, 422);
  assert.equal(invalidPath.body.error.code, 'SCHEMA_FIELD_PATH_INVALID');

  const crossTenant = await call('POST', '/api/v1/schemas/schema.dir/field-bindings', {
    body: { schemaVersionId: versions.dir10, sourcePath: '$.properties.age', termVersionId: 'urn:ontology-s4b:x:v1.0' },
  });
  assert.equal(crossTenant.status, 403, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.code, 'SCHEMA_TERM_NOT_VISIBLE');

  await rawPool.query("UPDATE ontology_terms SET status='DEPRECATED', replaced_by_term_id='term.s4.name.v11' WHERE id='term.s4.name.v10'");
  const listed = await call('GET', `/api/v1/schemas/schema.dir/field-bindings?schemaVersionId=${encode(versions.dir10)}`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const warning = listed.body.items.find((item) => item.sourcePath === '$.properties.name');
  assert.equal(warning.warning.code, 'BOUND_TERM_DEPRECATED');
  assert.equal(warning.warning.replacedByTermVersionId, 'term.s4.name.v11');

  const rebindWithoutRevision = await call('POST', '/api/v1/schemas/schema.dir/field-bindings', {
    body: { schemaVersionId: versions.dir10, sourcePath: '$.properties.name', termVersionId: 'urn:ontology-s4:name:v1.1' },
  });
  assert.equal(rebindWithoutRevision.status, 409);
  assert.equal(rebindWithoutRevision.body.error.code, 'SCHEMA_BINDING_REVISION_REQUIRED');

  const rebound = await call('POST', '/api/v1/schemas/schema.dir/field-bindings', {
    body: { schemaVersionId: versions.dir10, sourcePath: '$.properties.name', termVersionId: 'urn:ontology-s4:name:v1.1', revision: 1 },
  });
  assert.equal(rebound.status, 200, JSON.stringify(rebound.body));
  assert.equal(rebound.body.bindingRevision, 2);
  assert.equal(rebound.body.termVersionId, 'urn:ontology-s4:name:v1.1');
  assert.equal(rebound.body.warning, null);
});

test('S4 降级：validatorVersion 不匹配 / 不支持关键字 → PARTIAL；非法文档 → FAILED', async () => {
  const mismatched = await validate({
    subjectVersionId: versions.dir10, candidateVersionId: versions.dir11, mode: 'backward', validatorVersion: 'jsonschema-validator-v0',
  });
  assert.equal(mismatched.status, 'PARTIAL');
  assert.ok(mismatched.skippedReasons.includes('VALIDATOR_VERSION_MISMATCH'));
  assert.equal(mismatched.partial, true);

  const unsupported = await call('POST', '/api/v1/schemas/schema.partial/validate', {
    body: { subjectVersionId: versions.partial10, candidateVersionId: versions.partial11, mode: 'backward' },
  });
  assert.equal(unsupported.status, 200, JSON.stringify(unsupported.body));
  assert.equal(unsupported.body.status, 'PARTIAL');
  assert.ok(unsupported.body.skippedReasons.includes('UNSUPPORTED_KEYWORD:oneOf'));

  const invalid = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir15, mode: 'backward' });
  assert.equal(invalid.status, 'FAILED');
  assert.equal(invalid.result, 'error');
  assert.equal(invalid.errorCode, 'SCHEMA_DOCUMENT_INVALID');
});

test('S4 异步：大 Schema 返回 PENDING，轮询后 COMPLETED 且 validatedSubset 完整', async () => {
  const created = await call('POST', '/api/v1/schemas/schema.big/validate', {
    body: { subjectVersionId: versions.big, candidateVersionId: versions.big, mode: 'backward' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.status, 'PENDING');
  assert.equal(created.body.async, true);
  let current = created.body;
  for (let attempt = 0; attempt < 60 && ['PENDING', 'RUNNING'].includes(current.status); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const polled = await call('GET', `/api/v1/validations/${encode(created.body.validationId)}`);
    assert.equal(polled.status, 200, JSON.stringify(polled.body));
    current = polled.body;
  }
  assert.equal(current.status, 'COMPLETED', JSON.stringify(current));
  assert.equal(current.result, 'compatible');
  assert.ok(current.validatedSubset.length >= 250);
  assert.equal(current.progress, 100);
});

test('S4 历史不可覆盖：重复验证得到不同 validationId、相同 pathDiff；跨租户读取 404', async () => {
  const first = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir11, mode: 'backward' });
  const second = await validate({ subjectVersionId: versions.dir10, candidateVersionId: versions.dir11, mode: 'backward' });
  assert.notEqual(first.validationId, second.validationId);
  assert.deepEqual(first.pathDiff, second.pathDiff);
  assert.equal(first.validationDigest, second.validationDigest);

  const stored = await call('GET', `/api/v1/validations/${encode(first.validationId)}`);
  assert.equal(stored.status, 200);
  assert.deepEqual(stored.body.pathDiff, first.pathDiff);

  const denied = await call('GET', `/api/v1/validations/${encode(first.validationId)}`, { auth: memberB });
  assert.equal(denied.status, 404, JSON.stringify(denied.body));
  assert.equal(denied.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
});
