// GAPA-R3-04：停用映射到现有 DEPRECATED；废弃前后的生产引用；归档失败关闭。
// 隔离库。不连生产。不引入新的生命周期词。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerV1 } from '../src/v1.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapa_r304';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

const ASSET = 'asset.r304.main';
const VERSION = `${ASSET}@1.0.0`;
const DIGEST = `sha256:${'a'.repeat(64)}`;
const LIFECYCLE_WORDS = ['DRAFT', 'VALIDATED', 'FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED', 'DEPRECATED'];
const FORBIDDEN_WORDS = ['ARCHIVED', 'RETIRED', 'SUSPENDED', 'DISABLED', 'SUNSET'];

let epg;
let rawPool;
let app;
let baseUrl;
let embeddedPort;

const owner = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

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
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function call(method, path, body) {
  const headers = { 'x-test-auth': JSON.stringify(owner) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function assertNoNewLifecycleWord(value, label) {
  const text = JSON.stringify(value);
  for (const word of FORBIDDEN_WORDS) {
    assert.equal(text.includes(word), false, `${label} must not contain lifecycle word ${word}`);
  }
}

async function openDatabase() {
  const external = process.env.GAPA_R304_DATABASE_URL;
  if (external) {
    const client = new Client({ connectionString: external });
    await client.connect();
    rawPool = new Pool({ connectionString: external, max: 4 });
    return client;
  }
  const port = await freePort();
  embeddedPort = port;
  epg = new EmbeddedPostgres({
    databaseDir: join(HERE, `../.pgdata-test-r304-${process.pid}`),
    user: USER,
    password: PASS,
    port,
    persistent: false,
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 4 });
  return client;
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const client = await openDatabase();
  await runMigrations(client);
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license)
     VALUES ($1,'Skill','R304','u.owner-a','tenant-a','active','skill','[]','{}',NULL)`,
    [ASSET],
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, lifecycle_state)
     VALUES ($1,$2,'1.0.0',$3,'{"name":"r304"}','[]','{}','passed','u.owner-a','PUBLISHED')`,
    [VERSION, ASSET, DIGEST],
  );
  await client.query("INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.r304','Role R304','tenant-a','active')");
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES ('operator','asset-version:*','ast.version.deprecate',NULL,'allow')`,
  );
  await client.end();

  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerV1(app, rawPool);
  registerAssetIdentityRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (embeddedPort) {
    try {
      rmSync(join(HERE, `../.pgdata-test-r304-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch { /* Windows 句柄可能晚释放 */ }
  }
});

test('GAPA-R3-04 废弃前后的生产引用，停用映射到 DEPRECATED，归档失败关闭', async () => {
  const before = await call('POST', '/api/v1/roles/role.r304/packages', {
    versionLabel: '1.0.0',
    assets: { skills: [VERSION] },
  });
  assert.equal(before.status, 200, JSON.stringify(before.body));
  const historical = (await rawPool.query('SELECT content_digest FROM role_package WHERE id=$1', ['role.r304@1.0.0'])).rows[0];
  assert.ok(historical?.content_digest, 'the pre-deprecation package must keep a digest');

  const retired = await call('POST', `/api/v1/assets/${encodeURIComponent(ASSET)}/deprecate`, {});
  assert.equal(retired.status, 200, JSON.stringify(retired.body));
  assert.equal(retired.body.status, 'deprecated');
  assert.equal(retired.body.lifecycleStatus, 'DEPRECATED');
  assert.deepEqual(retired.body.retiredVersionIds, [VERSION]);
  assertNoNewLifecycleWord(retired.body, 'retire response');

  const version = (await rawPool.query(
    'SELECT status, lifecycle_state, content_digest FROM asset_version WHERE id=$1',
    [VERSION],
  )).rows[0];
  assert.equal(version.status, 'DEPRECATED');
  assert.equal(version.lifecycle_state, 'DEPRECATED');
  assert.equal(version.content_digest, DIGEST, 'deprecation must not rewrite the historical digest');
  assert.equal(historical.content_digest, (await rawPool.query(
    'SELECT content_digest FROM role_package WHERE id=$1',
    ['role.r304@1.0.0'],
  )).rows[0].content_digest);

  const after = await call('POST', '/api/v1/roles/role.r304/packages', {
    versionLabel: '2.0.0',
    assets: { skills: [VERSION] },
  });
  assert.equal(after.status, 409, JSON.stringify(after.body));
  assert.equal(after.body.error.code, 'ASSET_VERSION_DEPRECATED');
  assert.equal((await rawPool.query("SELECT count(*)::int AS n FROM role_package WHERE id='role.r304@2.0.0'")).rows[0].n, 0);
  assertNoNewLifecycleWord(after.body, 'rejected reference');

  const eventsBefore = (await rawPool.query('SELECT count(*)::int AS n FROM asset_lifecycle_event')).rows[0].n;
  const versionsBefore = (await rawPool.query('SELECT count(*)::int AS n FROM asset_version')).rows[0].n;
  const archive = await call('POST', `/api/v1/assets/${encodeURIComponent(ASSET)}/archive`, {});
  assert.equal(archive.status, 409, JSON.stringify(archive.body));
  assert.equal(archive.body.error.code, 'ASSET_ARCHIVE_UNDECIDED');
  assertNoNewLifecycleWord(archive.body, 'archive response');
  const versionArchive = await call('POST', `/api/v1/assets/${encodeURIComponent(ASSET)}/versions/${encodeURIComponent('1.0.0')}/archive`, {});
  assert.equal(versionArchive.status, 409);
  assert.equal(versionArchive.body.error.code, 'ASSET_ARCHIVE_UNDECIDED');
  const lifecycleArchive = await call('POST', `/api/v1/asset-versions/${encodeURIComponent(VERSION)}/lifecycle`, { to: 'archive' });
  assert.equal(lifecycleArchive.status, 409, JSON.stringify(lifecycleArchive.body));
  assert.equal(lifecycleArchive.body.error.code, 'ASSET_ARCHIVE_UNDECIDED');
  assertNoNewLifecycleWord(lifecycleArchive.body, 'lifecycle archive');
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM asset_lifecycle_event')).rows[0].n, eventsBefore);
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM asset_version')).rows[0].n, versionsBefore);
  assert.equal((await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [VERSION])).rows[0].lifecycle_state, 'DEPRECATED');

  const other = 'asset.r304.other';
  const otherVersion = `${other}@1.0.0`;
  await rawPool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license)
     VALUES ($1,'Skill','R304 other','u.owner-a','tenant-a','active','skill','[]','{}',NULL)`,
    [other],
  );
  await rawPool.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, lifecycle_state)
     VALUES ($1,$2,'1.0.0',$3,'{"name":"r304-other"}','[]','{}','passed','u.owner-a','PUBLISHED')`,
    [otherVersion, other, DIGEST],
  );
  const versionDep = await call('POST', `/api/v1/assets/${encodeURIComponent(other)}/versions/${encodeURIComponent('1.0.0')}/deprecate`, { reason: 'retire other' });
  assert.equal(versionDep.status, 200, JSON.stringify(versionDep.body));
  assert.equal(versionDep.body.lifecycleStatus, 'DEPRECATED');
  assert.equal(versionDep.body.contentDigest, DIGEST);
  assertNoNewLifecycleWord(versionDep.body, 'version deprecate');
  const otherRow = (await rawPool.query(
    'SELECT status, lifecycle_state, content_digest FROM asset_version WHERE id=$1',
    [otherVersion],
  )).rows[0];
  assert.equal(otherRow.status, 'DEPRECATED');
  assert.equal(otherRow.lifecycle_state, 'DEPRECATED');
  assert.equal(otherRow.content_digest, DIGEST);

  const states = (await rawPool.query(
    'SELECT DISTINCT lifecycle_state FROM asset_version WHERE lifecycle_state IS NOT NULL',
  )).rows.map((row) => row.lifecycle_state);
  const statuses = (await rawPool.query('SELECT DISTINCT status FROM asset_version')).rows.map((row) => row.status);
  const eventStates = (await rawPool.query('SELECT DISTINCT to_state FROM asset_lifecycle_event')).rows.map((row) => row.to_state);
  for (const state of [...states, ...eventStates]) assert.ok(LIFECYCLE_WORDS.includes(state), state);
  for (const status of statuses) assert.ok(['ACTIVE', 'DEPRECATED'].includes(status), status);
});
