// EAAGP-001 S2（版本生命周期 + 引用保护 + 资产前缀幂等）：
//   1) POST /api/v1/assets/:id/versions/:version/deprecate（replacedBy／幂等／冲突）；
//   2) 引用保护：新组包 / 新冻结依赖 / Variant 派生与物化 / publish 拒绝已废弃版本；
//   3) 历史可复现：版本详情与引用仍返回原 contentDigest，RolePackage 历史引用保留；
//   4) 跨租户 404 + 拒绝审计；
//   5) 新写路由落到 SEC-ADR-09 canonical 六段键（不写旧 request_idempotency）。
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
const DB = 'mfg_asset_s2_lifecycle_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const auditorA = { userId: 'u.auditor-a', roles: ['auditor'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

const MAIN = 'asset.s2.main';
const DEP = 'asset.s2.dep';
const VARIANT_ASSET = 'asset.s2.var';
const CYCLE = 'asset.s2.cycle';
const encode = (value) => encodeURIComponent(value);
const versionId = (asset, version) => `${asset}@${version}`;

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

const deprecate = (asset, version, body = {}, options = {}) =>
  call('POST', `/api/v1/assets/${encode(asset)}/versions/${encode(version)}/deprecate`, { ...options, body });

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-asset-s2-${process.pid}`), user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license)
    VALUES
      ($1,'Skill','S2 Main','u.owner-a','tenant-a','active','skill','[]','{}',NULL),
      ($2,'Skill','S2 Dep','u.owner-a','tenant-a','active','skill','[]','{}',NULL),
      ($3,'Skill','S2 Variant','u.owner-a','tenant-a','active','skill','[]','{}',NULL),
      ($4,'Skill','S2 Cycle','u.owner-a','tenant-a','active','skill','[]','{}',NULL)`,
    [MAIN, DEP, VARIANT_ASSET, CYCLE]);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
    VALUES
      ($1,$2,'1.0.0','sha256:${'a'.repeat(64)}','{"name":"main-v1"}','[]','{}','passed','u.owner-a'),
      ($3,$2,'2.0.0','sha256:${'b'.repeat(64)}','{"name":"main-v2"}','[]','{}','passed','u.owner-a'),
      ($4,$5,'1.0.0','sha256:${'c'.repeat(64)}','{"name":"dep-v1"}','[]','{}','passed','u.owner-a'),
      ($6,$7,'1.0.0','sha256:${'d'.repeat(64)}','{"name":"var-v1"}','[]','{}','passed','u.owner-a'),
      ($8,$9,'1.0.0','sha256:${'e'.repeat(64)}','{"name":"cycle-v1"}','[]','{}','passed','u.owner-a'),
      ($10,$9,'2.0.0','sha256:${'f'.repeat(64)}','{"name":"cycle-v2"}','[]','{}','passed','u.owner-a')`,
    [versionId(MAIN, '1.0.0'), MAIN, versionId(MAIN, '2.0.0'), versionId(DEP, '1.0.0'), DEP,
      versionId(VARIANT_ASSET, '1.0.0'), VARIANT_ASSET, versionId(CYCLE, '1.0.0'), CYCLE, versionId(CYCLE, '2.0.0')]);
  // 历史 RolePackage 引用 main@1.0.0：deprecate 之后仍必须可复现。
  await client.query("INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.s2','Role S2','tenant-a','active')");
  await client.query(`INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest)
    VALUES ('role.s2@1.0.0','role.s2','1.0.0','{}','{}','{}','sha256:${'1'.repeat(64)}')`);
  await client.query("INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ('role.s2@1.0.0',$1,'skills')", [versionId(MAIN, '1.0.0')]);
  // Variant：父版本 main@1.0.0（随后废弃），用于派生／物化引用保护（same-asset）。
  await client.query("INSERT INTO variant (id, asset_id, parent_version_id, overlay, merge_rules, applicable_scope, owner) VALUES ('var.s2.main',$1,$2,'{}','{}','{}','u.owner-a')",
    [MAIN, versionId(MAIN, '1.0.0')]);
  // 脏数据环：cycle@2.0.0 预置指向 cycle@1.0.0，废弃 cycle@1.0.0 时若指向 cycle@2.0.0 会成环。
  await client.query('UPDATE asset_version SET replaced_by_version_id=$1 WHERE id=$2', [versionId(CYCLE, '1.0.0'), versionId(CYCLE, '2.0.0')]);
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','asset-version:*','ast.version.freeze',NULL,'allow'),
    ('operator','asset-version:*','ast.version.publish',NULL,'allow'),
    ('operator','asset-version:*','ast.version.deprecate',NULL,'allow'),
    ('operator','asset-variant:*','ast.variant.materialize',NULL,'allow')`);
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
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
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-asset-s2-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('S2 deprecate：ACTIVE → DEPRECATED，保留 contentDigest，写 replacedBy 与审计', async () => {
  const before = (await rawPool.query('SELECT content_digest FROM asset_version WHERE id=$1', [versionId(MAIN, '1.0.0')])).rows[0];
  const res = await deprecate(MAIN, '1.0.0', { replacedBy: versionId(MAIN, '2.0.0'), reason: 'superseded by 2.0.0' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.lifecycleStatus, 'DEPRECATED');
  assert.equal(res.body.consumable, false);
  assert.equal(res.body.replacedBy, versionId(MAIN, '2.0.0'));
  assert.equal(res.body.contentDigest, before.content_digest, 'deprecate must not rewrite the frozen digest');
  assert.equal(res.body.deprecatedBy, 'u.owner-a');
  assert.equal(res.body.deprecationReason, 'superseded by 2.0.0');
  assert.equal(res.body.lifecycleRevision, 2);

  const row = (await rawPool.query('SELECT status, replaced_by_version_id, deprecated_at FROM asset_version WHERE id=$1', [versionId(MAIN, '1.0.0')])).rows[0];
  assert.equal(row.status, 'DEPRECATED');
  assert.equal(row.replaced_by_version_id, versionId(MAIN, '2.0.0'));
  assert.ok(row.deprecated_at);
  const audit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.deprecate' AND outcome='SUCCEEDED' AND resource_id=$1 ORDER BY occurred_at DESC LIMIT 1",
    [versionId(MAIN, '1.0.0')],
  )).rows[0];
  assert.ok(audit, 'deprecate must write an allow audit event');
  assert.equal(audit.tenant_id, 'tenant-a');
  assert.equal(audit.actor_id, 'u.owner-a');
});

test('S2 deprecate：同 replacedBy 幂等，不同 replacedBy 409，非法目标 422', async () => {
  const replay = await deprecate(MAIN, '1.0.0', { replacedBy: versionId(MAIN, '2.0.0') });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  const conflict = await deprecate(MAIN, '1.0.0', { replacedBy: null });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'ASSET_VERSION_DEPRECATION_CONFLICT');

  const self = await deprecate(DEP, '1.0.0', { replacedBy: versionId(DEP, '1.0.0') });
  assert.equal(self.status, 422);
  assert.equal(self.body.error.code, 'ASSET_REPLACED_BY_SELF');

  const missing = await deprecate(DEP, '1.0.0', { replacedBy: 'asset.s2.ghost@9.9.9' });
  assert.equal(missing.status, 422);
  assert.equal(missing.body.error.code, 'ASSET_REPLACED_BY_NOT_FOUND');

  const foreign = await deprecate(DEP, '1.0.0', { replacedBy: versionId(VARIANT_ASSET, '1.0.0') });
  assert.equal(foreign.status, 422);
  assert.equal(foreign.body.error.code, 'ASSET_REPLACED_BY_INVALID');

  const badReason = await deprecate(DEP, '1.0.0', { reason: 42 });
  assert.equal(badReason.status, 422);
  assert.equal(badReason.body.error.code, 'ASSET_DEPRECATION_REASON_INVALID');

  const unknownVersion = await deprecate(DEP, '9.9.9', {});
  assert.equal(unknownVersion.status, 404);
  assert.equal(unknownVersion.body.error.code, 'ASSET_VERSION_NOT_FOUND');
  assert.equal(unknownVersion.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
});

test('S2 deprecate：替换链成环 409 ASSET_VERSION_REPLACEMENT_CYCLE；替换目标已废弃 422', async () => {
  const res = await deprecate(CYCLE, '1.0.0', { replacedBy: versionId(CYCLE, '2.0.0') });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ASSET_VERSION_REPLACEMENT_CYCLE');
  const row = (await rawPool.query('SELECT status FROM asset_version WHERE id=$1', [versionId(CYCLE, '1.0.0')])).rows[0];
  assert.equal(row.status, 'ACTIVE', 'cycle rejection must not deprecate the version');

  // 先废弃 cycle@2.0.0（把脏 replacedBy 覆盖为空），再用它做替换目标 → 已废弃 422。
  const retire = await deprecate(CYCLE, '2.0.0', {});
  assert.equal(retire.status, 200, JSON.stringify(retire.body));
  const deprecatedReplacement = await deprecate(CYCLE, '1.0.0', { replacedBy: versionId(CYCLE, '2.0.0') });
  assert.equal(deprecatedReplacement.status, 422);
  assert.equal(deprecatedReplacement.body.error.code, 'ASSET_REPLACED_BY_DEPRECATED');
});

test('S2 引用保护：新组包／新冻结依赖／Variant 派生与物化／publish 拒绝废弃版本', async () => {
  const compose = await call('POST', '/api/v1/roles/role.s2/packages', {
    body: { versionLabel: '2.0.0', assets: { skills: [versionId(MAIN, '1.0.0')] } },
  });
  assert.equal(compose.status, 409, JSON.stringify(compose.body));
  assert.equal(compose.body.error.code, 'ASSET_VERSION_DEPRECATED');
  assert.match(compose.body.error.message, /main@2\.0\.0/);
  assert.equal((await rawPool.query("SELECT count(*)::int AS n FROM role_package WHERE id='role.s2@2.0.0'")).rows[0].n, 0);

  const freeze = await call('POST', `/api/v1/assets/${encode(MAIN)}/versions`, {
    body: { version: '3.0.0', schema: { name: 'main-v3' }, deps: [versionId(MAIN, '1.0.0')] },
  });
  assert.equal(freeze.status, 422, JSON.stringify(freeze.body));
  assert.equal(freeze.body.error.code, 'DEPENDENCY_VERSION_DEPRECATED');

  const variant = await call('POST', '/api/v1/variants', {
    body: { id: 'var.s2.new', assetId: MAIN, parentVersionId: versionId(MAIN, '1.0.0'), overlay: {} },
  });
  assert.equal(variant.status, 409, JSON.stringify(variant.body));
  assert.equal(variant.body.error.code, 'ASSET_VERSION_DEPRECATED');

  const materialize = await call('POST', '/api/v1/variants/var.s2.main/materialize', { body: { version: '1.1.0' } });
  assert.equal(materialize.status, 409, JSON.stringify(materialize.body));
  assert.equal(materialize.body.error.code, 'ASSET_VERSION_DEPRECATED');

  const publish = await call('POST', `/api/v1/assets/${encode(MAIN)}/versions/1.0.0/publish`, {});
  assert.equal(publish.status, 409, JSON.stringify(publish.body));
  assert.equal(publish.body.error.code, 'ASSET_VERSION_DEPRECATED');
});

test('S2 历史可复现：废弃版本详情／引用仍返回原 digest 与 RolePackage 历史引用', async () => {
  const detail = await call('GET', `/api/v1/asset-versions/${encode(versionId(MAIN, '1.0.0'))}`, { auth: ownerA });
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.lifecycleStatus, 'DEPRECATED');
  assert.equal(detail.body.consumable, false);
  assert.equal(detail.body.replacedBy, versionId(MAIN, '2.0.0'));
  assert.equal(detail.body.contentDigest, `sha256:${'a'.repeat(64)}`);
  assert.deepEqual(detail.body.schema, { name: 'main-v1' }, 'historical content remains readable');

  const list = await call('GET', `/api/v1/assets/${encode(MAIN)}/versions`, { auth: ownerA });
  assert.equal(list.status, 200);
  const deprecated = list.body.items.find((item) => item.id === versionId(MAIN, '1.0.0'));
  assert.equal(deprecated.lifecycleStatus, 'DEPRECATED');
  assert.equal(deprecated.consumable, false);
  assert.equal(deprecated.replacedBy, versionId(MAIN, '2.0.0'));
  const active = list.body.items.find((item) => item.id === versionId(MAIN, '2.0.0'));
  assert.equal(active.lifecycleStatus, 'ACTIVE');
  assert.equal(active.consumable, true);

  const deprecatedOnly = await call('GET', `/api/v1/assets/${encode(MAIN)}/versions?lifecycleStatus=DEPRECATED`, { auth: ownerA });
  assert.equal(deprecatedOnly.status, 200, JSON.stringify(deprecatedOnly.body));
  assert.deepEqual(deprecatedOnly.body.items.map((item) => item.id), [versionId(MAIN, '1.0.0')]);
  const activeOnly = await call('GET', `/api/v1/assets/${encode(MAIN)}/versions?lifecycleStatus=active`, { auth: ownerA });
  assert.deepEqual(activeOnly.body.items.map((item) => item.id), [versionId(MAIN, '2.0.0')]);
  const badLifecycle = await call('GET', `/api/v1/assets/${encode(MAIN)}/versions?lifecycleStatus=RETIRED`, { auth: ownerA });
  assert.equal(badLifecycle.status, 400);
  assert.equal(badLifecycle.body.error.code, 'ASSET_LIFECYCLE_STATUS_INVALID');

  const references = await call('GET', `/api/v1/asset-versions/${encode(versionId(MAIN, '1.0.0'))}/references`, { auth: ownerA });
  assert.equal(references.status, 200, JSON.stringify(references.body));
  assert.deepEqual(references.body.rolePackages.map((item) => item.rolePackageId), ['role.s2@1.0.0'], 'historical RolePackage reference must survive deprecation');
  assert.equal(references.body.rolePackages[0].contentDigest, `sha256:${'1'.repeat(64)}`);
});

test('S2 审计：auditor 可读 deprecate 事件', async () => {
  const events = await call('GET', '/api/v1/asset-audit-events?action=ast.version.deprecate', { auth: auditorA });
  assert.equal(events.status, 200, JSON.stringify(events.body));
  assert.ok(events.body.items.length >= 1);
  assert.ok(events.body.items.every((item) => item.tenantId === 'tenant-a' && item.action === 'ast.version.deprecate'));
});

test('S2 跨租户：deprecate 返回 404 且写拒绝审计', async () => {
  const res = await deprecate(MAIN, '2.0.0', {}, { auth: memberB });
  assert.equal(res.status, 404, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(res.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
  const denial = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.deprecate' AND outcome='DENY' AND tenant_id='tenant-a' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.ok(denial, 'cross-tenant deprecate must write a denial audit under the owner tenant');
  assert.equal((await rawPool.query('SELECT status FROM asset_version WHERE id=$1', [versionId(MAIN, '2.0.0')])).rows[0].status, 'ACTIVE');
});

test('S2 幂等：deprecate 使用 canonical 六段键，重复请求回放首响应且不二次执行', async () => {
  const first = await deprecate(DEP, '1.0.0', { reason: 'retire dep' }, { headers: { 'idempotency-key': 's2-deprecate-key' } });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await deprecate(DEP, '1.0.0', { reason: 'retire dep' }, { headers: { 'idempotency-key': 's2-deprecate-key' } });
  assert.equal(second.status, 200);
  assert.equal(second.headers.get('x-idempotency-replayed'), 'true');
  assert.deepEqual(second.body, first.body);

  const rows = (await rawPool.query("SELECT * FROM idempotency_record WHERE idempotency_key='s2-deprecate-key'")).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].route_template, '/api/v1/assets/:id/versions/:version/deprecate');
  assert.equal(rows[0].method, 'POST');
  assert.equal(rows[0].state, 'SUCCEEDED');
  assert.equal(rows[0].actor_id, 'u.owner-a');
  assert.equal(rows[0].legacy_state, 'NOT_LEGACY');
  assert.ok(rows[0].expires_at);
  assert.deepEqual((await rawPool.query("SELECT * FROM request_idempotency WHERE key='s2-deprecate-key'")).rows, []);
  const audits = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.deprecate' AND outcome='SUCCEEDED' AND resource_id=$1",
    [versionId(DEP, '1.0.0')],
  )).rows[0];
  assert.equal(audits.n, 1, 'idempotent replay must not write a second allow audit');
});

test('S2 兼容：资产级 POST /api/v1/assets/:id/deprecate 仍可用', async () => {
  const res = await call('POST', `/api/v1/assets/${encode(DEP)}/deprecate`, {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, 'deprecated');
});
