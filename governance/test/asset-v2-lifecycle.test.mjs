// EAAGP-PHASE2-P0 / P0-2：AssetVersion 生命周期投影 + 审计补齐验证
// （真实 PostgreSQL，embedded-postgres，非持久；E0 固定夹具，不代表生产验收）。
// 覆盖：
//   1) 既有冻结/评估/发布路由产生 asset_lifecycle_event + asset_audit_event（Manager C4）；
//   2) 事件 → lifecycle_state 投影（FROZEN→EVALUATED→PUBLISHED），旧 status 不被写生命周期词表；
//   3) 非法迁移拒绝（FROZEN→APPROVED、DEPRECATED→PUBLISHED）；
//   4) 显式迁移 API 幂等（重复 PUBLISHED 回放不重复记账）；
//   5) 历史行无事件时由兼容投影推导（stateSource=DERIVED），显式迁移时“采纳”为事件（fromState=null）；
//   6) 跨租户读取 404 + 拒绝审计；事件回放纯函数。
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
import { projectLifecycleState, isLegalLifecycleTransition } from '../src/asset-lifecycle.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p02_asset_lifecycle_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p02-lifecycle-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

const ASSET = 'asset.p02.life';
const LEGACY = 'asset.p02.legacy';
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

const freeze = (assetId, version, extra = {}) =>
  call('POST', `/api/v1/assets/${encode(assetId)}/versions`, { body: { version, schema: { name: version }, deps: [], acl: {}, source: {}, ...extra } });
const lifecycle = (versionId) => call('GET', `/api/v1/asset-versions/${encode(versionId)}/lifecycle`);
const transition = (versionId, body, options = {}) =>
  call('POST', `/api/v1/asset-versions/${encode(versionId)}/lifecycle`, { ...options, body });
const evaluate = (assetVersionId, body = {}) =>
  call('POST', '/api/v1/asset-evaluation-runs', { body: { assetVersionId, datasetVersion: 'ds.p02', gateVersion: 'gate.p02', ...body } });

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
    VALUES ($1,'Tool','P02 Lifecycle','u.owner-a','tenant-a','draft','tool')`, [ASSET]);
  // 历史行（迁移后直接插入、无生命周期事件）：用于验证兼容投影推导与“采纳”路径。
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, current_version)
    VALUES ($1,'Tool','P02 Legacy','u.owner-a','tenant-a','active','tool','1.0.0')`, [LEGACY]);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
    VALUES ($1,$2,'1.0.0',$3,'{"name":"legacy"}','[]','{}','passed','u.owner-a')`,
  [`${LEGACY}@1.0.0`, LEGACY, `sha256:${'7'.repeat(64)}`]);
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','asset-version:*','ast.version.freeze',NULL,'allow'),
    ('operator','asset-version:*','ast.version.read',NULL,'allow'),
    ('operator','asset-version:*','ast.version.evaluate',NULL,'allow'),
    ('operator','asset-version:*','ast.version.approve',NULL,'allow'),
    ('operator','asset-version:*','ast.version.publish',NULL,'allow'),
    ('operator','asset-version:*','ast.version.deprecate',NULL,'allow'),
    ('operator','asset-evaluation:*','ast.evaluation.append',NULL,'allow')`);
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
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('P0-2 冻结：既有 freeze 路由产出 FROZEN 事件与 ast.version.freeze 审计', async () => {
  const res = await freeze(ASSET, '1.0.0');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.id, `${ASSET}@1.0.0`);

  const version = (await rawPool.query('SELECT lifecycle_state, status FROM asset_version WHERE id=$1', [`${ASSET}@1.0.0`])).rows[0];
  assert.equal(version.lifecycle_state, 'FROZEN');
  assert.equal(version.status, 'ACTIVE', 'lifecycle projection must not write lifecycle vocabulary into legacy status');

  const event = (await rawPool.query('SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1', [`${ASSET}@1.0.0`])).rows[0];
  assert.ok(event, 'freeze must record a lifecycle event');
  assert.equal(event.event_type, 'ASSET_VERSION_FROZEN');
  assert.equal(event.to_state, 'FROZEN');
  assert.equal(event.from_state, null);

  const audit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.freeze' AND outcome='SUCCEEDED' AND resource_id=$1",
    [`${ASSET}@1.0.0`],
  )).rows[0];
  assert.ok(audit, 'freeze must write an asset_audit_event fact (Manager C4)');
  assert.equal(audit.tenant_id, 'tenant-a');
  assert.equal(audit.actor_id, 'u.owner-a');
});

test('P0-2 投影查询：FROZEN 状态、允许迁移与事件历史', async () => {
  const res = await lifecycle(`${ASSET}@1.0.0`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.state, 'FROZEN');
  assert.equal(res.body.stateSource, 'PROJECTION');
  assert.deepEqual(res.body.allowedTransitions, ['EVALUATED', 'DEPRECATED']);
  assert.equal(res.body.terminal, false);
  assert.equal(res.body.events.length, 1);
  assert.equal(res.body.events[0].toState, 'FROZEN');
  assert.equal(res.body.legacy.versionStatus, 'ACTIVE');
  assert.equal(res.body.contentDigest, res.body.events[0].contentDigest);
});

test('P0-2 非法/门禁迁移：未评估不能 EVALUATED/PUBLISHED，FROZEN 不能直接 APPROVED', async () => {
  const unevaluated = await transition(`${ASSET}@1.0.0`, { to: 'EVALUATED' });
  assert.equal(unevaluated.status, 409, JSON.stringify(unevaluated.body));
  assert.equal(unevaluated.body.error.code, 'ASSET_EVALUATION_REQUIRED');

  const illegal = await transition(`${ASSET}@1.0.0`, { to: 'APPROVED', approvalId: 'appr.p02.1' });
  assert.equal(illegal.status, 409, JSON.stringify(illegal.body));
  assert.equal(illegal.body.error.code, 'ASSET_LIFECYCLE_TRANSITION_INVALID');
  assert.deepEqual(illegal.body.error.details, { from: 'FROZEN', to: 'APPROVED', allowed: ['EVALUATED', 'DEPRECATED'] });

  const badTarget = await transition(`${ASSET}@1.0.0`, { to: 'RETIRED' });
  assert.equal(badTarget.status, 422, JSON.stringify(badTarget.body));
  assert.equal(badTarget.body.error.code, 'ASSET_LIFECYCLE_TARGET_INVALID');

  const missingApproval = await transition(`${ASSET}@1.0.0`, { to: 'APPROVED' });
  assert.equal(missingApproval.status, 422);
  assert.equal(missingApproval.body.error.code, 'ASSET_APPROVAL_ID_REQUIRED');

  const stillFrozen = (await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [`${ASSET}@1.0.0`])).rows[0].lifecycle_state;
  assert.equal(stillFrozen, 'FROZEN', 'rejected transitions must not mutate the projection');
});

test('P0-2 评估：既有评估路由产出 EVALUATED 事件与 ast.version.evaluate 审计', async () => {
  const run = await evaluate(`${ASSET}@1.0.0`, { id: 'aer.p02.1' });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.status, 'passed');

  const version = (await rawPool.query('SELECT lifecycle_state, eval_status FROM asset_version WHERE id=$1', [`${ASSET}@1.0.0`])).rows[0];
  assert.equal(version.eval_status, 'passed');
  assert.equal(version.lifecycle_state, 'EVALUATED');

  const event = (await rawPool.query(
    "SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='EVALUATED'",
    [`${ASSET}@1.0.0`],
  )).rows[0];
  assert.ok(event);
  assert.equal(event.from_state, 'FROZEN');
  assert.equal(event.event_type, 'ASSET_VERSION_EVALUATED');

  const audit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.evaluate' AND outcome='SUCCEEDED' AND resource_id=$1",
    [`${ASSET}@1.0.0`],
  )).rows[0];
  assert.ok(audit, 'evaluation must write an asset_audit_event fact');

  const view = await lifecycle(`${ASSET}@1.0.0`);
  assert.equal(view.body.state, 'EVALUATED');
  assert.deepEqual(view.body.allowedTransitions, ['APPROVED', 'PUBLISHED', 'FROZEN', 'DEPRECATED']);
});

test('P0-2 发布：显式迁移 EVALUATED→PUBLISHED 写事件/审计/兼容投影，重复请求幂等', async () => {
  const published = await transition(`${ASSET}@1.0.0`, { to: 'PUBLISHED', reason: 'P0-2 demo publish' });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.equal(published.body.state, 'PUBLISHED');
  assert.equal(published.body.idempotentReplay, false);

  const row = (await rawPool.query(
    `SELECT av.lifecycle_state, av.status, ad.status AS definition_status, ad.current_version
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
    [`${ASSET}@1.0.0`],
  )).rows[0];
  assert.equal(row.lifecycle_state, 'PUBLISHED');
  assert.equal(row.status, 'ACTIVE', 'per-version PUBLISHED must not overwrite legacy ACTIVE/DEPRECATED vocabulary');
  assert.equal(row.definition_status, 'active');
  assert.equal(row.current_version, '1.0.0');

  const auditsBefore = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND outcome='SUCCEEDED' AND resource_id=$1",
    [`${ASSET}@1.0.0`],
  )).rows[0].n;
  assert.ok(auditsBefore >= 1);

  const replay = await transition(`${ASSET}@1.0.0`, { to: 'PUBLISHED' });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  const auditsAfter = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND outcome='SUCCEEDED' AND resource_id=$1",
    [`${ASSET}@1.0.0`],
  )).rows[0].n;
  assert.equal(auditsAfter, auditsBefore, 'idempotent replay must not write a second publish audit fact');
  const events = (await rawPool.query('SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1', [`${ASSET}@1.0.0`])).rows;
  assert.equal(events.filter((event) => event.to_state === 'PUBLISHED').length, 1);
});

test('P0-2 废弃：FROZEN→DEPRECATED 允许，DEPRECATED 为终态，PUBLISHED 被拒绝', async () => {
  const frozen = await freeze(ASSET, '2.0.0');
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const deprecated = await transition(`${ASSET}@2.0.0`, { to: 'DEPRECATED', reason: 'retired before evaluation' });
  assert.equal(deprecated.status, 200, JSON.stringify(deprecated.body));
  assert.equal(deprecated.body.state, 'DEPRECATED');
  assert.equal(deprecated.body.terminal, true);
  assert.deepEqual(deprecated.body.allowedTransitions, []);

  const row = (await rawPool.query('SELECT lifecycle_state, status, deprecated_by, deprecation_reason FROM asset_version WHERE id=$1', [`${ASSET}@2.0.0`])).rows[0];
  assert.equal(row.lifecycle_state, 'DEPRECATED');
  assert.equal(row.status, 'DEPRECATED', 'deprecation is the one lifecycle point that keeps the legacy status compatible');
  assert.equal(row.deprecated_by, 'u.owner-a');
  assert.equal(row.deprecation_reason, 'retired before evaluation');

  const audit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.deprecate' AND outcome='SUCCEEDED' AND resource_id=$1",
    [`${ASSET}@2.0.0`],
  )).rows[0];
  assert.ok(audit, 'lifecycle DEPRECATED must write an audit fact');

  const republish = await transition(`${ASSET}@2.0.0`, { to: 'PUBLISHED' });
  assert.equal(republish.status, 409, JSON.stringify(republish.body));
  assert.equal(republish.body.error.code, 'ASSET_VERSION_DEPRECATED');
});

test('P0-2 历史兼容：无事件旧版本由投影推导，显式迁移“采纳”为事件（fromState=null）且幂等', async () => {
  const derived = await lifecycle(`${LEGACY}@1.0.0`);
  assert.equal(derived.status, 200, JSON.stringify(derived.body));
  assert.equal(derived.body.state, 'PUBLISHED');
  assert.equal(derived.body.stateSource, 'DERIVED');
  assert.deepEqual(derived.body.events, []);

  const adopt = await transition(`${LEGACY}@1.0.0`, { to: 'PUBLISHED', reason: 'adopt legacy published state' });
  assert.equal(adopt.status, 200, JSON.stringify(adopt.body));
  assert.equal(adopt.body.idempotentReplay, false);
  assert.equal(adopt.body.events.length, 1);
  assert.equal(adopt.body.events[0].fromState, null, 'legacy adoption must not fabricate a transition');
  assert.equal(adopt.body.events[0].toState, 'PUBLISHED');

  const replay = await transition(`${LEGACY}@1.0.0`, { to: 'PUBLISHED' });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal(replay.body.events.length, 1);
  const audits = (await rawPool.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND outcome='SUCCEEDED' AND resource_id=$1",
    [`${LEGACY}@1.0.0`],
  )).rows[0].n;
  assert.equal(audits, 1);
});

test('P0-2 跨租户：读取生命周期 404 且写拒绝审计', async () => {
  const res = await lifecycle(`${ASSET}@1.0.0`);
  const cross = await call('GET', `/api/v1/asset-versions/${encode(`${ASSET}@1.0.0`)}/lifecycle`, { auth: memberB });
  assert.equal(cross.status, 404, JSON.stringify(cross.body));
  assert.equal(cross.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(cross.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
  const deny = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.read' AND outcome='DENY' AND resource_id=$1 AND tenant_id='tenant-a'",
    [`${ASSET}@1.0.0`],
  )).rows[0];
  assert.ok(deny, 'cross-tenant lifecycle read must be audited as a denial');
  assert.equal(res.status, 200);
});

test('P0-2 纯函数：事件回放与迁移表', async () => {
  assert.equal(projectLifecycleState([]), null);
  assert.equal(projectLifecycleState([{ to_state: 'FROZEN' }, { to_state: 'EVALUATED' }, { to_state: 'PUBLISHED' }]), 'PUBLISHED');
  assert.equal(isLegalLifecycleTransition('FROZEN', 'EVALUATED'), true);
  assert.equal(isLegalLifecycleTransition('FROZEN', 'PUBLISHED'), false);
  assert.equal(isLegalLifecycleTransition('PUBLISHED', 'DEPRECATED'), true);
  assert.equal(isLegalLifecycleTransition('DEPRECATED', 'PUBLISHED'), false);
});
