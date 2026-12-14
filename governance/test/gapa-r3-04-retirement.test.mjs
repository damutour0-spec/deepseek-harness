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
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function call(method, path, body, options = {}) {
  const headers = { 'x-test-auth': JSON.stringify(options.auth ?? owner) };
  if (options.headers) Object.assign(headers, options.headers);
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

async function insertVersionedAsset(assetId, versions) {
  await rawPool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license)
     VALUES ($1,'Skill',$2,'u.owner-a','tenant-a','active','skill','[]','{}',NULL)`,
    [assetId, assetId],
  );
  for (const version of versions) {
    await rawPool.query(
      `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, lifecycle_state)
       VALUES ($1,$2,$3,$4,'{"name":"r304"}','[]','{}','passed','u.owner-a',$5)`,
      [`${assetId}@${version.label}`, assetId, version.label, version.digest ?? DIGEST, version.state],
    );
  }
}

async function deprecationPair(versionId) {
  const events = (await rawPool.query(
    `SELECT event_type, from_state, to_state, content_digest
       FROM asset_lifecycle_event WHERE asset_version_id=$1 AND event_type='ASSET_VERSION_DEPRECATED'`,
    [versionId],
  )).rows;
  const audits = (await rawPool.query(
    `SELECT action, outcome, safe_reason_code
       FROM asset_audit_event
      WHERE resource_id=$1 AND action='ast.version.deprecate' AND outcome='SUCCEEDED'
        AND safe_reason_code='ASSET_VERSION_DEPRECATED'`,
    [versionId],
  )).rows;
  return { events, audits };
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
  const paired = await deprecationPair(VERSION);
  assert.equal(paired.events.length, 1);
  assert.equal(paired.audits.length, 1);
  assert.equal(paired.events[0].from_state, 'PUBLISHED');
  assert.equal(paired.events[0].to_state, 'DEPRECATED');
  assert.equal(paired.events[0].content_digest, DIGEST);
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
  const otherPair = await deprecationPair(otherVersion);
  assert.equal(otherPair.events.length, 1);
  assert.equal(otherPair.audits.length, 1);
  assert.equal(otherPair.events[0].to_state, 'DEPRECATED');

  const repeatAsset = 'asset.r304.repeat';
  await insertVersionedAsset(repeatAsset, [{ label: '1.0.0', state: 'PUBLISHED' }]);
  const repeatVersion = `${repeatAsset}@1.0.0`;
  const repeatFirst = await call('POST', `/api/v1/assets/${encodeURIComponent(repeatAsset)}/deprecate`, {});
  assert.equal(repeatFirst.status, 200, JSON.stringify(repeatFirst.body));
  assert.equal(repeatFirst.body.idempotentReplay, false);
  const repeatSecond = await call('POST', `/api/v1/assets/${encodeURIComponent(repeatAsset)}/deprecate`, {});
  assert.equal(repeatSecond.status, 200, JSON.stringify(repeatSecond.body));
  assert.equal(repeatSecond.body.idempotentReplay, true);
  assert.deepEqual(repeatSecond.body.retiredVersionIds, []);
  const repeatPair = await deprecationPair(repeatVersion);
  assert.equal(repeatPair.events.length, 1, 'repeat without an idempotency key must not write a second event');
  assert.equal(repeatPair.audits.length, 1, 'repeat without an idempotency key must not write a second business audit');

  const keyedAsset = 'asset.r304.keyed';
  await insertVersionedAsset(keyedAsset, [{ label: '1.0.0', state: 'PUBLISHED' }]);
  const keyedVersion = `${keyedAsset}@1.0.0`;
  const keyedFirst = await call('POST', `/api/v1/assets/${encodeURIComponent(keyedAsset)}/deprecate`, {}, {
    headers: { 'idempotency-key': 'r304-asset-deprecate' },
  });
  assert.equal(keyedFirst.status, 200, JSON.stringify(keyedFirst.body));
  const keyedSecond = await call('POST', `/api/v1/assets/${encodeURIComponent(keyedAsset)}/deprecate`, {}, {
    headers: { 'idempotency-key': 'r304-asset-deprecate' },
  });
  assert.equal(keyedSecond.status, 200, JSON.stringify(keyedSecond.body));
  assert.equal(keyedSecond.headers.get('x-idempotency-replayed'), 'true');
  assert.deepEqual(keyedSecond.body, keyedFirst.body);
  const keyedPair = await deprecationPair(keyedVersion);
  assert.equal(keyedPair.events.length, 1);
  assert.equal(keyedPair.audits.length, 1);

  const versionKeyAsset = 'asset.r304.vkey';
  await insertVersionedAsset(versionKeyAsset, [{ label: '1.0.0', state: 'PUBLISHED' }]);
  const versionKeyId = `${versionKeyAsset}@1.0.0`;
  const versionKeyPath = `/api/v1/assets/${encodeURIComponent(versionKeyAsset)}/versions/${encodeURIComponent('1.0.0')}/deprecate`;
  const versionKeyFirst = await call('POST', versionKeyPath, { reason: 'retire keyed' }, {
    headers: { 'idempotency-key': 'r304-version-deprecate' },
  });
  assert.equal(versionKeyFirst.status, 200, JSON.stringify(versionKeyFirst.body));
  const versionKeyReplay = await call('POST', versionKeyPath, { reason: 'retire keyed' }, {
    headers: { 'idempotency-key': 'r304-version-deprecate' },
  });
  assert.equal(versionKeyReplay.headers.get('x-idempotency-replayed'), 'true');
  assert.deepEqual(versionKeyReplay.body, versionKeyFirst.body);
  const versionKeyAgain = await call('POST', versionKeyPath, { reason: 'retire keyed' });
  assert.equal(versionKeyAgain.status, 200, JSON.stringify(versionKeyAgain.body));
  assert.equal(versionKeyAgain.body.idempotentReplay, true);
  const versionKeyPair = await deprecationPair(versionKeyId);
  assert.equal(versionKeyPair.events.length, 1);
  assert.equal(versionKeyPair.audits.length, 1);

  const mixed = 'asset.r304.mixed';
  await insertVersionedAsset(mixed, [
    { label: '1.0.0', state: 'PUBLISHED' },
    { label: '1.1.0', state: 'DRAFT' },
  ]);
  const mixedDenied = await call('POST', `/api/v1/assets/${encodeURIComponent(mixed)}/deprecate`, {});
  assert.equal(mixedDenied.status, 409, JSON.stringify(mixedDenied.body));
  assert.equal(mixedDenied.body.error.code, 'ASSET_LIFECYCLE_TRANSITION_INVALID');
  assert.match(mixedDenied.body.error.message, /DRAFT -> DEPRECATED/);
  assert.deepEqual(mixedDenied.body.error.details.blockedVersionIds, [`${mixed}@1.1.0`]);
  assert.equal((await rawPool.query('SELECT status FROM asset_definition WHERE id=$1', [mixed])).rows[0].status, 'active');
  assert.equal((await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [`${mixed}@1.0.0`])).rows[0].lifecycle_state, 'PUBLISHED');
  assert.equal((await rawPool.query('SELECT lifecycle_state, status FROM asset_version WHERE id=$1', [`${mixed}@1.1.0`])).rows[0].lifecycle_state, 'DRAFT');
  assert.equal((await deprecationPair(`${mixed}@1.0.0`)).events.length, 0);
  assert.equal((await deprecationPair(`${mixed}@1.1.0`)).events.length, 0);

  const validated = 'asset.r304.validated';
  await insertVersionedAsset(validated, [{ label: '1.0.0', state: 'VALIDATED' }]);
  const validatedDenied = await call('POST', `/api/v1/assets/${encodeURIComponent(validated)}/deprecate`, {});
  assert.equal(validatedDenied.status, 409, JSON.stringify(validatedDenied.body));
  assert.equal(validatedDenied.body.error.code, 'ASSET_LIFECYCLE_TRANSITION_INVALID');
  assert.match(validatedDenied.body.error.message, /VALIDATED -> DEPRECATED/);
  assert.equal((await rawPool.query('SELECT status FROM asset_definition WHERE id=$1', [validated])).rows[0].status, 'active');
  assert.equal((await deprecationPair(`${validated}@1.0.0`)).events.length, 0);

  const versionDraft = 'asset.r304.vdraft';
  await insertVersionedAsset(versionDraft, [{ label: '1.0.0', state: 'DRAFT' }]);
  const versionDraftDenied = await call(
    'POST',
    `/api/v1/assets/${encodeURIComponent(versionDraft)}/versions/${encodeURIComponent('1.0.0')}/deprecate`,
    { reason: 'should fail' },
  );
  assert.equal(versionDraftDenied.status, 409, JSON.stringify(versionDraftDenied.body));
  assert.equal(versionDraftDenied.body.error.code, 'ASSET_LIFECYCLE_TRANSITION_INVALID');
  assert.equal((await rawPool.query(
    'SELECT status, lifecycle_state FROM asset_version WHERE id=$1',
    [`${versionDraft}@1.0.0`],
  )).rows[0].lifecycle_state, 'DRAFT');
  assert.equal((await deprecationPair(`${versionDraft}@1.0.0`)).events.length, 0);

  const aliasEvents = (await rawPool.query('SELECT count(*)::int AS n FROM asset_lifecycle_event')).rows[0].n;
  const aliasBodies = [
    { to: 'archive' },
    { to: 'ARCHIVE' },
    { to: 'Archived' },
    { to: ' archived ' },
    { to: '归档' },
    { to: ' 归档 ' },
    { state: 'archived' },
    { lifecycleState: 'ARCHIVE' },
  ];
  for (const body of aliasBodies) {
    const alias = await call('POST', `/api/v1/asset-versions/${encodeURIComponent(VERSION)}/lifecycle`, body);
    assert.equal(alias.status, 409, JSON.stringify({ body: alias.body, request: body }));
    assert.equal(alias.body.error.code, 'ASSET_ARCHIVE_UNDECIDED');
    assertNoNewLifecycleWord(alias.body, 'archive alias');
  }
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM asset_lifecycle_event')).rows[0].n, aliasEvents);

  const stranger = { userId: 'u.member-r304', roles: ['member'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
  const guarded = 'asset.r304.guarded';
  await insertVersionedAsset(guarded, [{ label: '1.0.0', state: 'PUBLISHED' }]);
  const forbidden = await call('POST', `/api/v1/assets/${encodeURIComponent(guarded)}/deprecate`, {}, { auth: stranger });
  assert.equal(forbidden.status, 403, JSON.stringify(forbidden.body));
  assert.equal(forbidden.body.error.code, 'ACTION_DENIED');
  assert.equal((await rawPool.query('SELECT status FROM asset_definition WHERE id=$1', [guarded])).rows[0].status, 'active');
  assert.equal((await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [`${guarded}@1.0.0`])).rows[0].lifecycle_state, 'PUBLISHED');
  assert.equal((await deprecationPair(`${guarded}@1.0.0`)).events.length, 0);

  const states = (await rawPool.query(
    'SELECT DISTINCT lifecycle_state FROM asset_version WHERE lifecycle_state IS NOT NULL',
  )).rows.map((row) => row.lifecycle_state);
  const statuses = (await rawPool.query('SELECT DISTINCT status FROM asset_version')).rows.map((row) => row.status);
  const eventStates = (await rawPool.query('SELECT DISTINCT to_state FROM asset_lifecycle_event')).rows.map((row) => row.to_state);
  for (const state of [...states, ...eventStates]) assert.ok(LIFECYCLE_WORDS.includes(state), state);
  for (const status of statuses) assert.ok(['ACTIVE', 'DEPRECATED'].includes(status), status);
});
