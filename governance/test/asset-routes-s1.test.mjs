// EAAGP-001 S1（资产路由扩展）：/api/v1/assets* 服务端目录 + PATCH 元数据 + 版本/引用 +
// /api/v1/asset-shares + /api/v1/asset-audit-events。
// 覆盖：
//   1) 目录 canonicalKind/q/tags/owner/status 服务端筛选、稳定游标、tenant scope；
//   2) POST 保留 tags/source/license/canonicalKind；PATCH revision 乐观锁 + canonical 六段键幂等；
//   3) 版本列表/详情：同租户读原文，跨租户 404 且写拒绝审计（隐藏 404 不投影 decisionId）；
//   4) ShareGrant：动作/期限校验、共享后可见、撤权下一请求立即拒绝、逻辑撤销保留审计；
//   5) 审计读取：auditor 可读且租户隔离，非 auditor 403；
//   6) P0-1：只扩展 /api/v1/*，不注册无前缀 /assets 同名族；legacy + canonical 同进程不冲突。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；E0 固定夹具，不代表生产环境验收。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_asset_s1_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const auditorA = { userId: 'u.auditor-a', roles: ['auditor'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const operatorA = { userId: 'u.operator-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const auditorB = { userId: 'u.auditor-b', roles: ['auditor'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

const DAY = 24 * 60 * 60 * 1000;
const plusDays = (days) => new Date(Date.now() + days * DAY).toISOString();
// 幂等重放要求同载荷：expiresAt 必须在两次请求间保持完全一致。
const SHARE_EXPIRY = plusDays(7);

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

const encode = (value) => encodeURIComponent(value);
const shareBody = (overrides = {}) => ({
  versionId: 'asset.a.skill@1.0.0',
  granteeTenantId: 'tenant-b',
  actions: ['ast.version.read'],
  expiresAt: SHARE_EXPIRY,
  ...overrides,
});

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-asset-s1-${process.pid}`), user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license)
    VALUES
      ('asset.a.skill','Skill','Alpha Skill','u.owner-a','tenant-a','active','skill','["safety","ops"]','{"origin":"seed"}','MIT'),
      ('asset.a.schema','Schema','Alpha Schema','u.owner-a','tenant-a','active','schema','[]','{}',NULL),
      ('asset.b.tool','Tool','Beta Tool','u.owner-b','tenant-b','draft','tool','["ops"]','{}',NULL)`);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
    VALUES
      ('asset.a.skill@1.0.0','asset.a.skill','1.0.0','sha256:${'a'.repeat(64)}','{"name":"alpha"}','[]','{}','passed','u.owner-a'),
      ('asset.a.schema@1.0.0','asset.a.schema','1.0.0','sha256:${'b'.repeat(64)}','{"type":"object"}','[]','{}','passed','u.owner-a'),
      ('asset.b.tool@1.0.0','asset.b.tool','1.0.0','sha256:${'c'.repeat(64)}','{"executionMode":"gateway"}','[]','{}','passed','u.owner-b')`);
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  // legacy /assets + canonical /api/v1/assets* 同时挂载（P0-1 验证：不重复注册、不冲突）。
  registerAssets(app, rawPool);
  registerV1(app, rawPool);
  registerAssetProduction(app, rawPool);
  registerAssetIdentityRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-asset-s1-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('S1 目录：服务端筛选、稳定游标与租户 scope', async () => {
  const all = await call('GET', '/api/v1/assets', { auth: ownerA });
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.deepEqual(all.body.items.map((item) => item.id).sort(), ['asset.a.schema', 'asset.a.skill']);
  assert.equal(all.body.totalCount, 2);
  assert.ok(all.body.items.every((item) => item.accessSource === 'OWNER' && item.canonicalKind));
  assert.ok(all.body.items.every((item) => item.tenant_id === 'tenant-a'));

  const otherTenant = await call('GET', '/api/v1/assets', { auth: memberB });
  assert.deepEqual(otherTenant.body.items.map((item) => item.id), ['asset.b.tool'], 'cross-tenant rows must not leak');

  const skillOnly = await call('GET', '/api/v1/assets?canonicalKind=skill', { auth: ownerA });
  assert.deepEqual(skillOnly.body.items.map((item) => item.id), ['asset.a.skill']);
  assert.equal(skillOnly.body.totalCount, 1);

  const byName = await call('GET', '/api/v1/assets?q=alpha', { auth: ownerA });
  assert.deepEqual(byName.body.items.map((item) => item.id).sort(), ['asset.a.schema', 'asset.a.skill']);

  const byTags = await call('GET', '/api/v1/assets?tags=safety', { auth: ownerA });
  assert.deepEqual(byTags.body.items.map((item) => item.id), ['asset.a.skill']);

  const byOwner = await call('GET', '/api/v1/assets?ownerId=u.owner-a', { auth: ownerA });
  assert.equal(byOwner.body.totalCount, 2);

  const byStatus = await call('GET', '/api/v1/assets?status=active', { auth: ownerA });
  assert.equal(byStatus.body.totalCount, 2);

  const firstPage = await call('GET', '/api/v1/assets?limit=1', { auth: ownerA });
  assert.equal(firstPage.body.items.length, 1);
  assert.equal(firstPage.body.totalCount, 2);
  assert.ok(firstPage.body.nextCursor);
  const secondPage = await call('GET', `/api/v1/assets?limit=1&cursor=${encode(firstPage.body.nextCursor)}`, { auth: ownerA });
  assert.equal(secondPage.body.items.length, 1);
  assert.notEqual(secondPage.body.items[0].id, firstPage.body.items[0].id);
  assert.equal(secondPage.body.nextCursor, null);

  // tenantId 只是选择器；非成员 403 + requestId/decisionId 证据。
  const denied = await call('GET', '/api/v1/assets?tenantId=tenant-b', { auth: ownerA });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'TENANT_ACCESS_DENIED');
  assert.ok(denied.body.error.requestId);
  assert.match(denied.body.error.decisionId, /^dec_local_/);
});

test('S1 写入：POST 保留元数据；PATCH revision 乐观锁与 canonical 幂等键', async () => {
  const promptKind = await call('POST', '/api/v1/assets', {
    auth: ownerA,
    body: { id: 'asset.a.prompt', kind: 'Prompt', name: 'New Prompt', canonicalKind: 'prompt', tags: ['x'], source: { origin: 'api' }, license: 'Apache-2.0' },
  });
  assert.equal(promptKind.status, 422, JSON.stringify(promptKind.body));
  assert.equal(promptKind.body.error.code, 'ASSET_KIND_INVALID');

  const created = await call('POST', '/api/v1/assets', {
    auth: ownerA,
    body: { id: 'asset.a.new', kind: 'skill', name: 'New Skill', canonicalKind: 'skill', tags: ['x'], source: { origin: 'api' }, license: 'Apache-2.0' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.tenant_id, 'tenant-a');
  assert.equal(created.body.canonicalKind, 'skill');
  assert.deepEqual(created.body.tags, ['x']);
  assert.deepEqual(created.body.source, { origin: 'api' });
  assert.equal(created.body.license, 'Apache-2.0');
  assert.equal(created.body.revision, 1);

  const patched = await call('PATCH', '/api/v1/assets/asset.a.new', {
    auth: ownerA,
    headers: { 'idempotency-key': 'asset-s1-patch-key' },
    body: { revision: 1, name: 'Renamed Skill', tags: ['y'] },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.name, 'Renamed Skill');
  assert.equal(patched.body.revision, 2);

  const replay = await call('PATCH', '/api/v1/assets/asset.a.new', {
    auth: ownerA,
    headers: { 'idempotency-key': 'asset-s1-patch-key' },
    body: { revision: 1, name: 'Renamed Skill', tags: ['y'] },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.headers.get('x-idempotency-replayed'), 'true');
  assert.deepEqual(replay.body, patched.body);
  const dbRow = (await rawPool.query('SELECT name, revision FROM asset_definition WHERE id=$1', ['asset.a.new'])).rows[0];
  assert.deepEqual(dbRow, { name: 'Renamed Skill', revision: 2 }, 'replay must not execute a second write');

  const stale = await call('PATCH', '/api/v1/assets/asset.a.new', { auth: ownerA, body: { revision: 1, name: 'Stale' } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'ASSET_REVISION_CONFLICT');
  assert.equal(stale.body.error.details.currentRevision, 2);

  const foreign = await call('PATCH', '/api/v1/assets/asset.a.new', { auth: memberB, body: { revision: 2, name: 'Hijack' } });
  assert.equal(foreign.status, 404, 'cross-tenant update must not reveal existence');
  assert.equal(foreign.body.error.decisionId, undefined, 'hidden 404 must not project the local guard decision id');
  assert.doesNotMatch(JSON.stringify(foreign.body), /dec_/);
  const deniedAudit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.definition.update' AND outcome='DENY' AND resource_id='asset.a.new' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.ok(deniedAudit, 'denied update must write an audit event');
  assert.equal(deniedAudit.tenant_id, 'tenant-a');
  assert.match(deniedAudit.decision_id, /^dec_local_/);

  // PATCH 也走 canonical 六段键：route_template 使用注册模板，旧全局表不写。
  const idem = (await rawPool.query("SELECT * FROM idempotency_record WHERE idempotency_key='asset-s1-patch-key'")).rows;
  assert.equal(idem.length, 1);
  assert.equal(idem[0].method, 'PATCH');
  assert.equal(idem[0].route_template, '/api/v1/assets/:id');
  assert.equal(idem[0].state, 'SUCCEEDED');
  assert.deepEqual((await rawPool.query("SELECT * FROM request_idempotency WHERE key='asset-s1-patch-key'")).rows, []);
});

test('S1 版本：同租户读原文；跨租户 404 并写拒绝审计', async () => {
  const versions = await call('GET', '/api/v1/assets/asset.a.skill/versions', { auth: ownerA });
  assert.equal(versions.status, 200, JSON.stringify(versions.body));
  assert.equal(versions.body.items.length, 1);
  assert.equal(versions.body.items[0].contentRedacted, false);
  assert.deepEqual(versions.body.items[0].schema, { name: 'alpha' });

  const detail = await call('GET', `/api/v1/asset-versions/${encode('asset.a.skill@1.0.0')}`, { auth: ownerA });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.accessSource, 'OWNER');
  assert.deepEqual(detail.body.schema, { name: 'alpha' });

  const foreignVersion = await call('GET', `/api/v1/asset-versions/${encode('asset.a.skill@1.0.0')}`, { auth: memberB });
  assert.equal(foreignVersion.status, 404);
  assert.equal(foreignVersion.body.error.code, 'ASSET_VERSION_NOT_FOUND');
  assert.equal(foreignVersion.body.error.decisionId, undefined);
  assert.doesNotMatch(JSON.stringify(foreignVersion.body), /dec_/);
  const versionDeny = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.read' AND outcome='DENY' AND resource_id=$1 ORDER BY occurred_at DESC LIMIT 1",
    ['asset.a.skill@1.0.0'],
  )).rows[0];
  assert.ok(versionDeny, 'denied version read must be audited');
  assert.equal(versionDeny.tenant_id, 'tenant-a');

  const foreignAsset = await call('GET', '/api/v1/assets/asset.a.skill', { auth: memberB });
  assert.equal(foreignAsset.status, 404);
  assert.equal(foreignAsset.body.error.decisionId, undefined);
  assert.doesNotMatch(JSON.stringify(foreignAsset.body), /dec_/);

  const references = await call('GET', `/api/v1/asset-versions/${encode('asset.a.skill@1.0.0')}/references`, { auth: ownerA });
  assert.equal(references.status, 200);
  assert.deepEqual(references.body.references, []);
  assert.deepEqual(references.body.rolePackages, []);
});

test('S1 隐藏 404：跨租户与不存在同形、不投影 decisionId，服务端审计保留守卫 Decision', async () => {
  const withoutRequestId = (res) => {
    assert.ok(res.body?.error?.requestId, 'every asset error body must carry requestId');
    const { requestId, ...fields } = res.body.error;
    return fields;
  };
  const assertHidden404 = (res) => {
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body.error), ['code', 'message', 'requestId'], JSON.stringify(res.body));
    assert.equal(res.body.error.decisionId, undefined);
    assert.doesNotMatch(JSON.stringify(res.body), /dec_/, JSON.stringify(res.body));
  };

  // 1) 资产详情：跨租户（对象存在但不可见）与不存在必须逐字段一致（requestId 除外）。
  const foreign = await call('GET', '/api/v1/assets/asset.a.skill', { auth: memberB });
  const missing = await call('GET', '/api/v1/assets/asset.a.missing', { auth: memberB });
  const missingAgain = await call('GET', '/api/v1/assets/asset.a.missing', { auth: memberB });
  const foreignAgain = await call('GET', '/api/v1/assets/asset.a.skill', { auth: memberB });
  for (const res of [foreign, missing, missingAgain, foreignAgain]) assertHidden404(res);
  assert.deepEqual(withoutRequestId(foreign), withoutRequestId(missing));
  assert.deepEqual(withoutRequestId(foreign), withoutRequestId(foreignAgain), 'repeat must not flip the side channel');
  assert.deepEqual(withoutRequestId(missing), withoutRequestId(missingAgain));
  assert.equal(foreign.body.error.code, 'ASSET_NOT_FOUND');

  // 2) 版本详情同样不泄露：跨租户 404 与不存在 404 同形。
  const foreignVersion = await call('GET', `/api/v1/asset-versions/${encode('asset.a.skill@1.0.0')}`, { auth: memberB });
  const missingVersion = await call('GET', `/api/v1/asset-versions/${encode('asset.a.skill@9.9.9')}`, { auth: memberB });
  for (const res of [foreignVersion, missingVersion]) assertHidden404(res);
  assert.deepEqual(withoutRequestId(foreignVersion), withoutRequestId(missingVersion));
  assert.equal(foreignVersion.body.error.code, 'ASSET_VERSION_NOT_FOUND');

  // 3) 服务端拒绝审计仍保留本地守卫 Decision，供对账；不存在的对象不产生拒绝审计。
  const assetDeny = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.asset.read' AND outcome='DENY' AND resource_id='asset.a.skill' AND tenant_id='tenant-a' ORDER BY occurred_at DESC, sequence DESC LIMIT 1",
  )).rows[0];
  assert.ok(assetDeny, 'cross-tenant asset detail denial must be audited server-side');
  assert.match(assetDeny.decision_id, /^dec_local_/);
  const versionDeny = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.read' AND outcome='DENY' AND resource_id=$1 AND tenant_id='tenant-a' ORDER BY occurred_at DESC, sequence DESC LIMIT 1",
    ['asset.a.skill@1.0.0'],
  )).rows[0];
  assert.ok(versionDeny, 'cross-tenant version detail denial must be audited server-side');
  assert.match(versionDeny.decision_id, /^dec_local_/);
  const missingAudits = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE resource_id IN ($1,$2) AND outcome='DENY'",
    ['asset.a.missing', 'asset.a.skill@9.9.9'],
  )).rows[0].n;
  assert.equal(missingAudits, 0, 'nonexistent objects must not create denial audit rows');

  // 4) 同租户允许与非隐藏 403 的 Decision ID 语义不回退。
  const allowed = await call('GET', '/api/v1/assets/asset.a.skill', { auth: ownerA });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  const explicit403 = await call('GET', '/api/v1/assets?tenantId=tenant-b', { auth: ownerA });
  assert.equal(explicit403.status, 403);
  assert.match(explicit403.body.error.decisionId, /^dec_local_/, 'non-hidden 403 must keep its local guard decision id');
});

test('S1 共享：动作/期限校验、共享后可见、撤权下一请求立即拒绝', async () => {
  const forbidden = await call('POST', '/api/v1/asset-shares', {
    auth: ownerA,
    body: shareBody({ actions: ['ast.version.consume'] }),
  });
  assert.equal(forbidden.status, 422);
  assert.equal(forbidden.body.error.code, 'SHARE_ACTION_NOT_ALLOWED');

  const tooLong = await call('POST', '/api/v1/asset-shares', {
    auth: ownerA,
    body: shareBody({ expiresAt: plusDays(91) }),
  });
  assert.equal(tooLong.status, 422);
  assert.equal(tooLong.body.error.code, 'SHARE_EXPIRY_TOO_LONG');

  const created = await call('POST', '/api/v1/asset-shares', {
    auth: ownerA,
    headers: { 'idempotency-key': 'asset-s1-share-key' },
    body: shareBody({ actions: ['ast.version.read', 'ast.content.read'] }),
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.status, 'ACTIVE');
  assert.equal(created.body.ownerTenantId, 'tenant-a');
  assert.equal(created.body.granteeTenantId, 'tenant-b');
  assert.deepEqual(created.body.actions.sort(), ['ast.content.read', 'ast.version.read']);
  const grantId = created.body.id;

  const replayedShare = await call('POST', '/api/v1/asset-shares', {
    auth: ownerA,
    headers: { 'idempotency-key': 'asset-s1-share-key' },
    body: shareBody({ actions: ['ast.version.read', 'ast.content.read'] }),
  });
  assert.equal(replayedShare.status, 200);
  assert.equal(replayedShare.headers.get('x-idempotency-replayed'), 'true');
  assert.equal(replayedShare.body.id, grantId);
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM share_grant')).rows[0].n, 1, 'idempotent replay must not create a second grant');
  const shareIdem = (await rawPool.query("SELECT * FROM idempotency_record WHERE idempotency_key='asset-s1-share-key'")).rows;
  assert.equal(shareIdem.length, 1);
  assert.equal(shareIdem[0].route_template, '/api/v1/asset-shares');

  // 共享前置：memberB 仍看不到 tenant-a 目录。
  const beforeShare = await call('GET', '/api/v1/assets', { auth: memberB });
  assert.deepEqual(beforeShare.body.items.map((item) => item.id).sort(), ['asset.a.skill', 'asset.b.tool']);

  const sharedOnly = await call('GET', `/api/v1/assets/${encode('asset.a.skill')}`, { auth: memberB });
  assert.equal(sharedOnly.status, 200);
  assert.equal(sharedOnly.body.accessSource, 'SHARE');
  assert.equal(sharedOnly.body.versions[0].contentRedacted, false, 'ast.content.read grant exposes frozen content');
  assert.deepEqual(sharedOnly.body.versions[0].schema, { name: 'alpha' });

  const sharedVersion = await call('GET', `/api/v1/asset-versions/${encode('asset.a.skill@1.0.0')}`, { auth: memberB });
  assert.equal(sharedVersion.status, 200);
  assert.equal(sharedVersion.body.accessSource, 'SHARE');
  assert.deepEqual(sharedVersion.body.schema, { name: 'alpha' });

  const listForGrantee = await call('GET', '/api/v1/asset-shares', { auth: memberB });
  assert.equal(listForGrantee.status, 200);
  assert.deepEqual(listForGrantee.body.items.map((item) => item.id), [grantId]);

  const revoked = await call('DELETE', `/api/v1/asset-shares/${grantId}?revision=1&reason=${encode('s1 revoke test')}`, { auth: ownerA });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  assert.equal(revoked.body.status, 'REVOKED');
  assert.equal(revoked.body.revision, 2);
  assert.equal(revoked.body.revokedBy, 'u.owner-a');

  // 撤权即时生效：下一请求目录/详情/版本全部不可见。
  const afterRevoke = await call('GET', '/api/v1/assets', { auth: memberB });
  assert.deepEqual(afterRevoke.body.items.map((item) => item.id), ['asset.b.tool']);
  assert.equal((await call('GET', `/api/v1/assets/${encode('asset.a.skill')}`, { auth: memberB })).status, 404);
  assert.equal((await call('GET', `/api/v1/asset-versions/${encode('asset.a.skill@1.0.0')}`, { auth: memberB })).status, 404);

  const revokeAgain = await call('DELETE', `/api/v1/asset-shares/${grantId}?revision=2&reason=again`, { auth: ownerA });
  assert.equal(revokeAgain.status, 409);
  assert.equal(revokeAgain.body.error.code, 'SHARE_ALREADY_REVOKED');

  const auditActions = (await rawPool.query(
    "SELECT action, outcome FROM asset_audit_event WHERE tenant_id='tenant-a' AND action IN ('ast.share.create','ast.share.revoke') ORDER BY occurred_at",
  )).rows;
  assert.ok(auditActions.some((row) => row.action === 'ast.share.create' && row.outcome === 'SUCCEEDED'));
  assert.ok(auditActions.some((row) => row.action === 'ast.share.revoke' && row.outcome === 'SUCCEEDED'));
  assert.ok((await rawPool.query("SELECT revoked_at, revocation_reason FROM share_grant WHERE id=$1", [grantId])).rows[0].revoked_at, 'revoke is logical (row retained)');
});

test('S1 审计：auditor 可读且租户隔离；非 auditor 403', async () => {
  const readable = await call('GET', '/api/v1/asset-audit-events', { auth: auditorA });
  assert.equal(readable.status, 200, JSON.stringify(readable.body));
  assert.ok(readable.body.items.length > 0);
  assert.ok(readable.body.items.every((item) => item.tenantId === 'tenant-a'), 'audit list must be tenant scoped');
  assert.ok(readable.body.items.every((item) => /^sha256:/.test(item.eventHash) && /^sha256:/.test(item.prevEventHash)));

  const deniedOnly = await call('GET', '/api/v1/asset-audit-events?outcome=DENY', { auth: auditorA });
  assert.ok(deniedOnly.body.items.length > 0);
  assert.ok(deniedOnly.body.items.every((item) => item.outcome === 'DENY' && /^dec_local_/.test(item.decisionId)));

  const byAction = await call('GET', '/api/v1/asset-audit-events?action=ast.share.create', { auth: auditorA });
  assert.ok(byAction.body.items.length >= 1);
  assert.ok(byAction.body.items.every((item) => item.action === 'ast.share.create'));

  const nonAuditor = await call('GET', '/api/v1/asset-audit-events', { auth: operatorA });
  assert.equal(nonAuditor.status, 403);
  assert.equal(nonAuditor.body.error.code, 'ASSET_AUDIT_FORBIDDEN');
  assert.ok(nonAuditor.body.error.decisionId);

  const tenantBDeny = await call('GET', '/api/v1/asset-audit-events', { auth: auditorB });
  assert.equal(tenantBDeny.status, 200);
  assert.ok(tenantBDeny.body.items.every((item) => item.tenantId === 'tenant-b'));

  const crossTenantFilter = await call('GET', '/api/v1/asset-audit-events?tenantId=tenant-a', { auth: auditorB });
  assert.equal(crossTenantFilter.status, 403);
  assert.equal(crossTenantFilter.body.error.code, 'TENANT_ACCESS_DENIED');
});

test('S1 边界：只扩展 /api/v1，不注册无前缀 /assets 同名族', async () => {
  // 单独挂载 S1 模块 + v1（不挂 legacy registerAssets），证明新模块没有创建 /assets。
  const isolated = Fastify({ logger: false });
  isolated.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerV1(isolated, rawPool);
  registerAssetIdentityRoutes(isolated, rawPool);
  await isolated.ready();
  try {
    assert.equal(isolated.hasRoute({ method: 'GET', url: '/assets' }), false, 'S1 must not register the unprefixed /assets family (P0-1)');
    assert.equal(isolated.hasRoute({ method: 'PATCH', url: '/assets/:id' }), false);
    assert.equal(isolated.hasRoute({ method: 'GET', url: '/api/v1/assets' }), true);
    assert.equal(isolated.hasRoute({ method: 'PATCH', url: '/api/v1/assets/:id' }), true);
    assert.equal(isolated.hasRoute({ method: 'GET', url: '/api/v1/asset-shares' }), true);
    assert.equal(isolated.hasRoute({ method: 'GET', url: '/api/v1/asset-audit-events' }), true);
  } finally {
    await isolated.close();
  }
  // 主 app 同时挂载 legacy + canonical：ready() 成功即证明没有重复路由冲突。
  assert.equal(app.hasRoute({ method: 'GET', url: '/assets' }), true);
  assert.equal(app.hasRoute({ method: 'GET', url: '/api/v1/assets' }), true);
});
