// EAAGP-001 S6（Variant 创建、rebase、冲突与确定性物化）E0 测试。
//   - same-asset / kind / overlay 白名单 / security 字段禁止；
//   - revision 乐观锁 409 并返回当前 revision；
//   - 三方 rebase 结构化冲突，resolutions 解决后 revision+1；
//   - 显式 parent 变更走 rebase；
//   - 物化键确定：同输入同 outputVersionId；并发只产生一个 Materialization；
//   - materializerVersion 变化产生新版本；parent 废弃拒绝物化。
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
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerVariantGovernanceRoutes } from '../src/variants/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_asset_s6_variant_test';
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

const createVariant = (body) => call('POST', '/api/v1/variants', { body });
const materialize = (variantId, body = {}) => call('POST', `/api/v1/variants/${encode(variantId)}/materialize`, { body });

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-asset-s6-${process.pid}`), user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
    VALUES
      ('asset.s6.skill','Skill','S6 Skill','u.owner-a','tenant-a','active','skill'),
      ('asset.s6.tool','Tool','S6 Tool','u.owner-a','tenant-a','active','tool')`);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
    VALUES
      ('asset.s6.skill@1.0.0','asset.s6.skill','1.0.0','sha256:${'a'.repeat(64)}','{"description":"parent","instructions":"parent"}','[]','{}','passed','u.owner-a'),
      ('asset.s6.skill@2.0.0','asset.s6.skill','2.0.0','sha256:${'b'.repeat(64)}','{"description":"parent2","instructions":"parent2"}','[]','{}','passed','u.owner-a')`);
  await client.query("UPDATE asset_definition SET current_version='1.0.0' WHERE id='asset.s6.skill'");
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','asset-variant:*','ast.variant.materialize',NULL,'allow')`);
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 10 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAssets(app, rawPool);
  registerV1(app, rawPool);
  registerAssetProduction(app, rawPool);
  registerVariantGovernanceRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-asset-s6-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('S6 Variant：same-asset/kind/白名单校验，创建返回 parentDigest 与 revision=1', async () => {
  const created = await createVariant({
    id: 'var.s6.a', assetId: 'asset.s6.skill', parentVersionId: 'asset.s6.skill@1.0.0',
    overlay: { description: 'mine', instructions: 'mine' }, allowedFields: ['description', 'instructions'],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.variantId, 'var.s6.a');
  assert.equal(created.body.revision, 1);
  assert.equal(created.body.parentDigest, `sha256:${'a'.repeat(64)}`);
  assert.equal(created.body.kind, 'skill');
  assert.deepEqual(created.body.allowedFields, ['description', 'instructions']);
  assert.equal(created.body.conflictStatus, 'NONE');

  // C-6：Tool 派生是二期。一期不扩大 variant.kind，仍只接受 skill/prompt。
  const tool = await createVariant({ id: 'var.s6.tool', assetId: 'asset.s6.tool', parentVersionId: 'asset.s6.skill@1.0.0' });
  assert.equal(tool.status, 422);
  assert.equal(tool.body.error.code, 'VARIANT_KIND_NOT_ALLOWED');

  const crossAsset = await createVariant({ id: 'var.s6.bad', assetId: 'asset.s6.skill', parentVersionId: 'asset.s6.tool@1.0.0' });
  assert.equal(crossAsset.status, 422);
  assert.equal(crossAsset.body.error.code, 'ASSET_VERSION_NOT_FOUND');

  const forbidden = await createVariant({ id: 'var.s6.for', assetId: 'asset.s6.skill', parentVersionId: 'asset.s6.skill@1.0.0', overlay: { fieldY: 'x' } });
  assert.equal(forbidden.status, 422);
  assert.equal(forbidden.body.error.code, 'VARIANT_OVERLAY_FORBIDDEN');
  assert.deepEqual(forbidden.body.error.details.allowedFields, ['description', 'instructions', 'prompt', 'rules', 'examples', 'metadata']);

  const security = await createVariant({ id: 'var.s6.sec', assetId: 'asset.s6.skill', parentVersionId: 'asset.s6.skill@1.0.0', overlay: { acl: {} } });
  assert.equal(security.status, 422);
  assert.equal(security.body.error.code, 'VARIANT_OVERLAY_FORBIDDEN');

  const detail = await call('GET', '/api/v1/variants/var.s6.a');
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.revisions.length, 1);
  assert.equal(detail.body.revisions[0].revision, 1);
});

test('S6 并发编辑：旧 revision 409 并返回当前 revision 2', async () => {
  const first = await call('PUT', '/api/v1/variants/var.s6.a', { body: { revision: 1, overlay: { description: 'rev2', instructions: 'mine' } } });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.revision, 2);

  const stale = await call('PUT', '/api/v1/variants/var.s6.a', { body: { revision: 1, overlay: { description: 'stale', instructions: 'mine' } } });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.error.code, 'VARIANT_REVISION_CONFLICT');
  assert.equal(stale.body.error.details.currentRevision, 2);

  const diff = await call('GET', '/api/v1/variants/var.s6.a/diff');
  assert.equal(diff.status, 200, JSON.stringify(diff.body));
  assert.ok(diff.body.changes.some((change) => change.path === 'description' && change.changeType === 'added'));
});

test('S6 Rebase：三方冲突 409 带 path；resolutions 解决后 revision+1 且 parent 可显式更新', async () => {
  const created = await createVariant({
    id: 'var.s6.rebase', assetId: 'asset.s6.skill', parentVersionId: 'asset.s6.skill@1.0.0',
    baseOverlay: { description: 'base', instructions: 'base' },
    overlay: { description: 'ours', instructions: 'base' },
    allowedFields: ['description', 'instructions'],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));

  const conflict = await call('POST', '/api/v1/variants/var.s6.rebase/rebase', {
    body: { variantRevision: 1, theirsOverlay: { description: 'theirs', instructions: 'base' } },
  });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  assert.equal(conflict.body.error.code, 'VARIANT_REBASE_CONFLICT');
  assert.deepEqual(conflict.body.error.details.conflicts.map((item) => item.path), ['description']);
  assert.equal(conflict.body.error.details.conflicts[0].oursValue, 'ours');
  assert.equal(conflict.body.error.details.conflicts[0].theirsValue, 'theirs');

  const resolved = await call('POST', '/api/v1/variants/var.s6.rebase/rebase', {
    body: { variantRevision: 1, theirsOverlay: { description: 'theirs', instructions: 'base' }, resolutions: [{ path: 'description', resolution: 'THEIRS' }] },
  });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  assert.equal(resolved.body.revision, 2);
  assert.equal(resolved.body.overlay.description, 'theirs');
  assert.equal(resolved.body.baseOverlay.description, 'theirs');
  assert.equal(resolved.body.conflictStatus, 'RESOLVED');
  assert.equal(resolved.body.resolvedConflicts[0].path, 'description');

  const parentChange = await call('POST', '/api/v1/variants/var.s6.rebase/rebase', {
    body: { variantRevision: 2, parentVersionId: 'asset.s6.skill@2.0.0', theirsOverlay: { description: 'parent2', instructions: 'parent2' } },
  });
  assert.equal(parentChange.status, 200, JSON.stringify(parentChange.body));
  assert.equal(parentChange.body.parentVersionId, 'asset.s6.skill@2.0.0');
  assert.equal(parentChange.body.parentDigest, `sha256:${'b'.repeat(64)}`);
  assert.equal(parentChange.body.revision, 3);
});

test('S6 物化：确定性 key、重复返回同一 outputVersion、并发只产生一条记录', async () => {
  const created = await createVariant({
    id: 'var.s6.mat', assetId: 'asset.s6.skill', parentVersionId: 'asset.s6.skill@1.0.0',
    overlay: { description: 'materialized', instructions: 'materialized' }, allowedFields: ['description', 'instructions'],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));

  const first = await materialize('var.s6.mat', { version: '3.0.0' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.reusedExistingResult, false);
  assert.ok(first.body.materializationKey.startsWith('sha256:'));
  assert.equal(first.body.materializerVersion, 'materializer-v1');
  const outputVersionId = first.body.outputVersionId;
  assert.equal(outputVersionId, 'asset.s6.skill@3.0.0');

  const replay = await materialize('var.s6.mat');
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.reusedExistingResult, true);
  assert.equal(replay.body.outputVersionId, outputVersionId);

  const [left, right] = await Promise.all([
    materialize('var.s6.mat', { revision: 1 }),
    materialize('var.s6.mat', { revision: 1 }),
  ]);
  assert.equal(left.status, 200, JSON.stringify(left.body));
  assert.equal(right.status, 200, JSON.stringify(right.body));
  assert.equal(left.body.outputVersionId, outputVersionId);
  assert.equal(right.body.outputVersionId, outputVersionId);

  const rows = (await rawPool.query("SELECT * FROM variant_materializations WHERE variant_id='var.s6.mat'")).rows;
  assert.equal(rows.length, 1, 'same materialization input must create exactly one row');
  const output = (await rawPool.query('SELECT * FROM asset_version WHERE id=$1', [outputVersionId])).rows[0];
  assert.ok(output, 'output AssetVersion must exist');
  assert.equal(output.source_variant_id, 'var.s6.mat');
  assert.equal(output.source_variant_revision, 1);
  assert.equal(output.schema.description, 'materialized');
  assert.equal(output.schema.instructions, 'materialized');
});

test('S6 materializerVersion 变化产生新 key 与新版本；parent 废弃拒绝物化', async () => {
  const first = await materialize('var.s6.mat');
  const upgraded = await materialize('var.s6.mat', { materializerVersion: 'materializer-v1.1', version: '3.1.0' });
  assert.equal(upgraded.status, 200, JSON.stringify(upgraded.body));
  assert.notEqual(upgraded.body.materializationKey, first.body.materializationKey);
  assert.notEqual(upgraded.body.outputVersionId, first.body.outputVersionId);
  assert.equal(upgraded.body.materializerVersion, 'materializer-v1.1');

  await rawPool.query("UPDATE asset_version SET status='DEPRECATED' WHERE id='asset.s6.skill@2.0.0'");
  const denied = await materialize('var.s6.rebase', { revision: 3 });
  assert.equal(denied.status, 409, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ASSET_VERSION_DEPRECATED');

  const crossTenant = await call('GET', '/api/v1/variants/var.s6.a', { auth: memberB });
  assert.equal(crossTenant.status, 404, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
});
