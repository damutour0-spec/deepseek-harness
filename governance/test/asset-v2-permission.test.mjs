// EAAGP-PHASE2-P0 / P0-2：最小 AssetPermission 验证（真实 PostgreSQL，embedded-postgres，非持久）。
// 覆盖：
//   1) 默认权限：同租户人类默认 VIEW；Owner / admin 默认 MAINTAIN；
//   2) 最小权限强制：无 MAINTAIN 不能做生命周期迁移（403 + 拒绝审计），EDIT 不蕴含 MAINTAIN；
//   3) 授权/撤销：写 asset_audit_event（ast.permission.grant / revoke），幂等回放不重复记账，
//      同主体同 permission 的 effect 冲突必须先撤销；
//   4) DENY 优先：显式 DENY 可覆盖同租户默认读与 admin 默认写；
//   5) 租户隔离：跨租户一律 404（不泄露存在性）且写拒绝审计；
//   6) 版本级授权与非法 versionId fail-closed。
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
const DB = 'mfg_p02_asset_permission_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p02-permission-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberA = { userId: 'u.member-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const adminA = { userId: 'u.admin-a', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

const ASSET = 'asset.p02.perm';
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

async function call(method, path, options = {}) {
  const { auth = ownerA, body, headers = {} } = options;
  const requestHeaders = { 'x-test-auth': JSON.stringify(auth), ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, { method, headers: requestHeaders, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

const freeze = (version) =>
  call('POST', `/api/v1/assets/${encode(ASSET)}/versions`, { body: { version, schema: { name: version }, deps: [], acl: {}, source: {} } });
const permissions = (auth = ownerA) => call('GET', `/api/v1/assets/${encode(ASSET)}/permissions`, { auth });
const grant = (body, auth = ownerA) => call('POST', `/api/v1/assets/${encode(ASSET)}/permissions`, { auth, body });
const revoke = (permissionId, body = {}, auth = ownerA) =>
  call('DELETE', `/api/v1/assets/${encode(ASSET)}/permissions/${encode(permissionId)}`, { auth, body });
const transition = (versionId, body, auth = ownerA) =>
  call('POST', `/api/v1/asset-versions/${encode(versionId)}/lifecycle`, { auth, body });
const lifecycle = (versionId, auth = ownerA) =>
  call('GET', `/api/v1/asset-versions/${encode(versionId)}/lifecycle`, { auth });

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
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
    VALUES ($1,'Tool','P02 Permissions','u.owner-a','tenant-a','draft','tool')`, [ASSET]);
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','asset-version:*','ast.version.freeze',NULL,'allow'),
    ('operator','asset-version:*','ast.version.read',NULL,'allow'),
    ('operator','asset-version:*','ast.version.deprecate',NULL,'allow'),
    ('admin','asset-version:*','ast.version.read',NULL,'allow'),
    ('admin','asset-version:*','ast.version.deprecate',NULL,'allow')`);
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAssets(app, rawPool);
  registerV1(app, rawPool);
  registerAssetProduction(app, rawPool);
  registerAssetIdentityRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  for (const version of ['1.0.0', '2.0.0', '3.0.0', '4.0.0']) {
    const frozen = await freeze(version);
    assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  }
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('P0-2 默认权限：同租户默认 VIEW，Owner/admin 默认 MAINTAIN', async () => {
  const member = await permissions(memberA);
  assert.equal(member.status, 200, JSON.stringify(member.body));
  assert.deepEqual(member.body.caller.effective, { VIEW: true, EDIT: false, MAINTAIN: false });
  assert.equal(member.body.caller.reason, 'BASE_READ');

  const owner = await permissions(ownerA);
  assert.equal(owner.status, 200);
  assert.deepEqual(owner.body.caller.effective, { VIEW: true, EDIT: true, MAINTAIN: true });
  assert.equal(owner.body.caller.reason, 'OWNER');

  const admin = await permissions(adminA);
  assert.equal(admin.status, 200);
  assert.deepEqual(admin.body.caller.effective, { VIEW: true, EDIT: true, MAINTAIN: true });
  assert.equal(admin.body.caller.reason, 'ADMIN');
  assert.deepEqual(owner.body.items, []);
});

test('P0-2 最小权限：无 MAINTAIN 不能迁移生命周期（403 + 拒绝审计）', async () => {
  const res = await transition(`${ASSET}@1.0.0`, { to: 'DEPRECATED' }, memberA);
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ASSET_PERMISSION_DENIED');
  assert.deepEqual(res.body.error.details.effective, { VIEW: true, EDIT: false, MAINTAIN: false });
  assert.ok(res.body.error.decisionId);
  const deny = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.deprecate' AND outcome='DENY' AND resource_id=$1 AND tenant_id='tenant-a'",
    [`${ASSET}@1.0.0`],
  )).rows[0];
  assert.ok(deny, 'permission denial must be audited');
  const state = (await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [`${ASSET}@1.0.0`])).rows[0].lifecycle_state;
  assert.equal(state, 'FROZEN', 'denied transition must not mutate the version');
});

test('P0-2 授权：MAINTAIN 授权立即生效，写审计，重复授权幂等，effect 变更需先撤销', async () => {
  const created = await grant({ subjectKind: 'user', subject: 'u.member-a', permission: 'MAINTAIN', reason: 'p02 grant' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.idempotentReplay, false);
  assert.equal(created.body.permission.effect, 'ALLOW');
  assert.equal(created.body.permission.permission, 'MAINTAIN');
  const permissionId = created.body.permission.id;
  assert.match(permissionId, /^perm\./);

  const audit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.permission.grant' AND outcome='SUCCEEDED' AND resource_id=$1",
    [permissionId],
  )).rows[0];
  assert.ok(audit, 'permission grant must write an asset_audit_event fact');
  assert.equal(audit.tenant_id, 'tenant-a');

  const replay = await grant({ subjectKind: 'user', subject: 'u.member-a', permission: 'MAINTAIN' });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal(replay.body.permission.id, permissionId);
  const audits = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.permission.grant' AND outcome='SUCCEEDED' AND resource_id=$1",
    [permissionId],
  )).rows[0].n;
  assert.equal(audits, 1, 'idempotent grant replay must not write a second audit fact');

  const conflict = await grant({ subjectKind: 'user', subject: 'u.member-a', permission: 'MAINTAIN', effect: 'DENY' });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  assert.equal(conflict.body.error.code, 'ASSET_PERMISSION_CONFLICT');

  // 授权立即生效：memberA 现在可以迁移生命周期。
  const allowed = await transition(`${ASSET}@1.0.0`, { to: 'DEPRECATED', reason: 'granted demote' }, memberA);
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.state, 'DEPRECATED');
  const member = await permissions(memberA);
  assert.equal(member.body.caller.reason, 'GRANT');
  assert.equal(member.body.items.length, 1);
});

test('P0-2 撤销：撤销即失效并写审计，重复撤销幂等', async () => {
  const list = await permissions(ownerA);
  const active = list.body.items.find((item) => item.subject === 'u.member-a' && item.active);
  assert.ok(active);
  const revoked = await revoke(active.id, { reason: 'p02 revoke' });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  assert.equal(revoked.body.permission.active, false);
  assert.equal(revoked.body.permission.revokedBy, 'u.owner-a');
  const audit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.permission.revoke' AND outcome='SUCCEEDED' AND resource_id=$1",
    [active.id],
  )).rows[0];
  assert.ok(audit, 'permission revoke must write an asset_audit_event fact');

  const replay = await revoke(active.id);
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  const audits = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.permission.revoke' AND outcome='SUCCEEDED' AND resource_id=$1",
    [active.id],
  )).rows[0].n;
  assert.equal(audits, 1);

  const denied = await transition(`${ASSET}@2.0.0`, { to: 'DEPRECATED' }, memberA);
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ASSET_PERMISSION_DENIED');
  const state = (await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [`${ASSET}@2.0.0`])).rows[0].lifecycle_state;
  assert.equal(state, 'FROZEN');
});

test('P0-2 EDIT 不蕴含 MAINTAIN：可编辑但不可发布/迁移', async () => {
  const edit = await grant({ subjectKind: 'user', subject: 'u.member-a', permission: 'EDIT' });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  const member = await permissions(memberA);
  assert.deepEqual(member.body.caller.effective, { VIEW: true, EDIT: true, MAINTAIN: false });
  const res = await transition(`${ASSET}@2.0.0`, { to: 'DEPRECATED' }, memberA);
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ASSET_PERMISSION_DENIED');
});

test('P0-2 DENY 优先：DENY VIEW 覆盖同租户默认读与 EDIT 授权', async () => {
  const denyView = await grant({ subjectKind: 'user', subject: 'u.member-a', permission: 'VIEW', effect: 'DENY', reason: 'p02 deny read' });
  assert.equal(denyView.status, 200, JSON.stringify(denyView.body));
  const read = await lifecycle(`${ASSET}@4.0.0`, memberA);
  assert.equal(read.status, 403, JSON.stringify(read.body));
  assert.equal(read.body.error.code, 'ASSET_PERMISSION_DENIED');
  assert.equal(read.body.error.details.reason, 'EXPLICIT_DENY');

  const revoked = await revoke(denyView.body.permission.id, { reason: 'lift deny' });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  const readAgain = await lifecycle(`${ASSET}@4.0.0`, memberA);
  assert.equal(readAgain.status, 200, JSON.stringify(readAgain.body));
});

test('P0-2 DENY 优先：DENY MAINTAIN 覆盖 admin 默认写', async () => {
  const allowedBefore = await transition(`${ASSET}@3.0.0`, { to: 'DEPRECATED' }, adminA);
  assert.equal(allowedBefore.status, 200, JSON.stringify(allowedBefore.body));
  const denyMaint = await grant({ subjectKind: 'user', subject: 'u.admin-a', permission: 'MAINTAIN', effect: 'DENY', reason: 'p02 deny admin maintain' });
  assert.equal(denyMaint.status, 200, JSON.stringify(denyMaint.body));
  const denied = await transition(`${ASSET}@2.0.0`, { to: 'DEPRECATED' }, adminA);
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.details.reason, 'EXPLICIT_DENY');
  const revoked = await revoke(denyMaint.body.permission.id, { reason: 'lift deny' });
  assert.equal(revoked.status, 200);
  const allowedAfter = await transition(`${ASSET}@2.0.0`, { to: 'DEPRECATED' }, adminA);
  assert.equal(allowedAfter.status, 200, JSON.stringify(allowedAfter.body));
});

test('P0-2 租户隔离：跨租户读/写一律 404 且写拒绝审计，不产生授权行', async () => {
  const read = await permissions(memberB);
  assert.equal(read.status, 404, JSON.stringify(read.body));
  assert.equal(read.body.error.code, 'ASSET_NOT_FOUND');

  const before = (await rawPool.query('SELECT count(*)::int AS n FROM asset_permission')).rows[0].n;
  const write = await grant({ subjectKind: 'user', subject: 'u.member-b', permission: 'MAINTAIN' }, memberB);
  assert.equal(write.status, 404, JSON.stringify(write.body));
  assert.equal(write.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(write.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM asset_permission')).rows[0].n, before);
  const deny = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.permission.grant' AND outcome='DENY' AND tenant_id='tenant-a' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.ok(deny, 'cross-tenant grant must be audited as a denial');

  const transitioned = await transition(`${ASSET}@4.0.0`, { to: 'DEPRECATED' }, memberB);
  assert.equal(transitioned.status, 404, JSON.stringify(transitioned.body));
});

test('P0-2 版本级授权与非法输入 fail-closed', async () => {
  const scoped = await grant({ subjectKind: 'role', subject: 'operator', permission: 'VIEW', versionId: `${ASSET}@4.0.0` });
  assert.equal(scoped.status, 200, JSON.stringify(scoped.body));
  assert.equal(scoped.body.permission.versionId, `${ASSET}@4.0.0`);
  const listed = await permissions(ownerA);
  assert.ok(listed.body.items.some((item) => item.versionId === `${ASSET}@4.0.0` && item.subjectKind === 'role'));

  const badVersion = await grant({ subjectKind: 'user', subject: 'u.member-a', permission: 'VIEW', versionId: 'asset.ghost@9.9.9' });
  assert.equal(badVersion.status, 422, JSON.stringify(badVersion.body));
  assert.equal(badVersion.body.error.code, 'ASSET_PERMISSION_VERSION_INVALID');

  const badKind = await grant({ subjectKind: 'group', subject: 'u.member-a', permission: 'VIEW' });
  assert.equal(badKind.status, 422, JSON.stringify(badKind.body));
  assert.equal(badKind.body.error.code, 'ASSET_PERMISSION_INVALID');

  const badPermission = await grant({ subjectKind: 'user', subject: 'u.member-a', permission: 'READ' });
  assert.equal(badPermission.status, 422, JSON.stringify(badPermission.body));
  assert.equal(badPermission.body.error.code, 'ASSET_PERMISSION_INVALID');
});
