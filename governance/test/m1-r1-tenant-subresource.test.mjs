// GAPA-R1-01 / R1-02：资产子资源租户与 ShareGrant 边界。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移。AUTH_DISABLED=false。
// 历史 PASS 不作为本文件证据。本文件不宣称 M1 或 R1-01 全部完成。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from 'embedded-postgres';
import { Client, Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerDomainStudios } from '../src/domain-studios.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_m1_r1_subresource_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-m1-r1-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const readerA = { userId: 'u.reader-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const observerA = { userId: 'u.observer-a', roles: ['observer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

const ASSET_A = 'asset.m1.a';
const ASSET_B = 'asset.m1.b';
const VERSION_A = `${ASSET_A}@1.0.0`;
const VERSION_B = `${ASSET_B}@1.0.0`;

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

async function call(method, path, options = {}) {
  const { auth = ownerA, body, headers = {} } = options;
  const requestHeaders = { 'x-test-auth': JSON.stringify(auth), ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, { method, headers: requestHeaders, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

const count = async (sql, params = []) => (await rawPool.query(sql, params)).rows[0].n;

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
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','asset-version:*','ast.version.freeze',NULL,'allow'),
    ('operator','asset-version:*','ast.version.publish',NULL,'allow'),
    ('operator','asset-version:*','ast.version.deprecate',NULL,'allow'),
    ('operator','asset-draft:*','ast.draft.create',NULL,'allow'),
    ('operator','asset-draft:*','ast.draft.update',NULL,'allow'),
    ('operator','asset-evaluation:*','ast.evaluation.append',NULL,'allow'),
    ('operator','asset-evaluation:*','ast.evaluation.read',NULL,'allow'),
    ('operator','asset-dependency:*','ast.dependency.readgraph',NULL,'allow'),
    ('operator','asset-impact:*','ast.impact.read',NULL,'allow'),
    ('operator','asset-variant:*','ast.variant.materialize',NULL,'allow'),
    ('operator','release-evaluation:*','rbr.evaluation.read',NULL,'allow')`);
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
  registerDomainStudios(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('同租户：有 Decision 且有 AssetPermission 的读写成功', async () => {
  const created = await call('POST', '/api/v1/assets', {
    body: { id: ASSET_A, kind: 'skill', name: 'M1 A', canonicalKind: 'skill' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.owner, 'u.owner-a');
  assert.equal(created.body.tenant_id, 'tenant-a');

  const frozen = await call('POST', `/api/v1/assets/${ASSET_A}/versions`, {
    body: { version: '1.0.0', schema: { name: 'a' }, deps: [], acl: {}, source: { origin: 'm1' } },
  });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  assert.equal(frozen.body.id, VERSION_A);

  const evaluated = await call('POST', '/api/v1/asset-evaluation-runs', {
    body: { id: 'aer.m1.a1', assetVersionId: VERSION_A, datasetVersion: 'ds.m1', gateVersion: 'gate.m1' },
  });
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  assert.equal(evaluated.body.status, 'passed');

  const published = await call('POST', `/api/v1/assets/${ASSET_A}/versions/1.0.0/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));

  const listed = await call('GET', `/api/v1/asset-evaluation-runs?assetVersionId=${encodeURIComponent(VERSION_A)}`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.items.length, 1);
  assert.equal(listed.body.items[0].id, 'aer.m1.a1');

  const graph = await call('GET', `/api/v1/asset-dependencies?versionId=${encodeURIComponent(VERSION_A)}`);
  assert.equal(graph.status, 200, JSON.stringify(graph.body));
  assert.ok(graph.body.nodes.some((node) => node.id === VERSION_A));

  const impact = await call('GET', `/api/v1/assets/${ASSET_A}/impact`);
  assert.equal(impact.status, 200, JSON.stringify(impact.body));

  const draft = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
    body: { id: 'draft.m1.a', content: { schema: { name: 'draft' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal(draft.body.revision, 1);

  const updated = await call('PUT', `/api/v1/assets/${ASSET_A}/drafts/draft.m1.a`, {
    body: { revision: 1, content: { schema: { name: 'draft-2' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.revision, 2);

  const decisions = await count(
    `SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.create' AND decision='PERMIT'`,
  );
  assert.ok(decisions >= 1);
  const allows = await count(
    `SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.freeze' AND outcome='SUCCEEDED'`,
  );
  assert.ok(allows >= 1);
});

test('同租户无写权限与无策略：拒绝且不产生草稿', async () => {
  const before = await count('SELECT count(*)::int AS n FROM asset_drafts');
  const reader = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
    auth: readerA,
    body: { id: 'draft.m1.reader', content: { schema: { name: 'no' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(reader.status, 403, JSON.stringify(reader.body));
  assert.equal(reader.body.error.code, 'ASSET_PERMISSION_DENIED');
  assert.match(reader.body.error.decisionId, /^dec_/);
  const observer = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
    auth: observerA,
    body: { id: 'draft.m1.observer', content: { schema: { name: 'no' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(observer.status, 403, JSON.stringify(observer.body));
  assert.equal(observer.body.error.code, 'ACTION_DENIED');
  assert.match(observer.body.error.decisionId, /^dec_/);
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_drafts'), before);
});

test('跨租户无 ShareGrant：读、写都拒绝，正文不泄露，且没有新的有效业务行', async () => {
  const created = await call('POST', '/api/v1/assets', {
    auth: memberB,
    body: { id: ASSET_B, kind: 'skill', name: 'M1 B', canonicalKind: 'skill' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const frozen = await call('POST', `/api/v1/assets/${ASSET_B}/versions`, {
    auth: memberB,
    body: { version: '1.0.0', schema: { name: 'b' }, deps: [], acl: {}, source: { origin: 'm1' } },
  });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));

  const missing = await call('POST', '/api/v1/assets/asset.m1.missing/drafts', {
    body: { id: 'draft.m1.missing', content: { schema: { name: 'x' }, deps: [], acl: {}, source: {} } },
  });
  const foreign = await call('POST', `/api/v1/assets/${ASSET_B}/drafts`, {
    body: { id: 'draft.m1.cross', content: { schema: { name: 'x' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(missing.status, 404);
  assert.equal(foreign.status, 404);
  assert.deepEqual(foreign.body, missing.body);
  assert.equal(foreign.body.error.decisionId, undefined);
  assert.equal(foreign.body.error.code, 'ASSET_NOT_FOUND');

  const draftsBefore = await count('SELECT count(*)::int AS n FROM asset_drafts');
  const versionsBefore = await count('SELECT count(*)::int AS n FROM asset_version');
  const write = await call('POST', `/api/v1/assets/${ASSET_A}/versions`, {
    auth: memberB,
    body: { version: '9.0.0', schema: { name: 'stolen' }, deps: [], acl: {}, source: {} },
  });
  assert.equal(write.status, 404, JSON.stringify(write.body));
  assert.equal(write.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(write.body.error.decisionId, undefined);
  const publish = await call('POST', `/api/v1/assets/${ASSET_A}/versions/1.0.0/publish`, { auth: memberB });
  assert.equal(publish.status, 404, JSON.stringify(publish.body));
  assert.equal(publish.body.error.code, 'VERSION_NOT_FOUND');
  const evaluate = await call('POST', '/api/v1/asset-evaluation-runs', {
    auth: memberB,
    body: { id: 'aer.m1.stolen', assetVersionId: VERSION_A, datasetVersion: 'ds.m1', gateVersion: 'gate.m1' },
  });
  assert.equal(evaluate.status, 404, JSON.stringify(evaluate.body));
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_drafts'), draftsBefore);
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_version'), versionsBefore);
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_evaluation_runs WHERE id='aer.m1.stolen'`), 0);
  const status = (await rawPool.query('SELECT status, current_version FROM asset_definition WHERE id=$1', [ASSET_A])).rows[0];
  assert.equal(status.status, 'active');
  assert.equal(status.current_version, '1.0.0');
  const denied = await count(
    `SELECT count(*)::int AS n FROM asset_audit_event WHERE outcome='DENY' AND safe_reason_code='CROSS_TENANT_WRITE_DENIED'`,
  );
  assert.ok(denied >= 1);
});

test('跨租户只有读 ShareGrant：可读版本元数据，不能创建、更新、冻结、发布或评估', async () => {
  await rawPool.query(
    `INSERT INTO share_grant
       (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, actions, expires_at, revision, created_by)
     VALUES ('sg.m1.read',$1,$2,$3,$1,'tenant-b',$4::jsonb, now() + interval '1 day', 1, 'u.owner-a')`,
    [ 'tenant-a', VERSION_A, ASSET_A, JSON.stringify(['ast.version.read', 'ast.content.read']) ],
  );
  const read = await call('GET', `/api/v1/asset-versions/${encodeURIComponent(VERSION_A)}`, { auth: memberB });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.accessSource, 'SHARE');

  const draftsBefore = await count('SELECT count(*)::int AS n FROM asset_drafts');
  const evalBefore = await count('SELECT count(*)::int AS n FROM asset_evaluation_runs WHERE asset_version_id=$1', [VERSION_A]);
  const evalStatus = (await rawPool.query('SELECT eval_status FROM asset_version WHERE id=$1', [VERSION_A])).rows[0].eval_status;
  const draft = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
    auth: memberB,
    body: { id: 'draft.m1.grant', content: { schema: { name: 'grant' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(draft.status, 404, JSON.stringify(draft.body));
  assert.equal(draft.body.error.decisionId, undefined);
  const update = await call('PUT', `/api/v1/assets/${ASSET_A}/drafts/draft.m1.a`, {
    auth: memberB,
    body: { revision: 2, content: { schema: { name: 'hijack' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(update.status, 404, JSON.stringify(update.body));
  const freeze = await call('POST', `/api/v1/assets/${ASSET_A}/drafts/draft.m1.a/freeze`, {
    auth: memberB,
    body: { revision: 2, version: '8.0.0' },
  });
  assert.equal(freeze.status, 404, JSON.stringify(freeze.body));
  const publish = await call('POST', `/api/v1/assets/${ASSET_A}/versions/1.0.0/publish`, { auth: memberB });
  assert.equal(publish.status, 404, JSON.stringify(publish.body));
  const evaluate = await call('POST', '/api/v1/asset-evaluation-runs', {
    auth: memberB,
    body: { id: 'aer.m1.grant', assetVersionId: VERSION_A, datasetVersion: 'ds.m1', gateVersion: 'gate.m1' },
  });
  assert.equal(evaluate.status, 404, JSON.stringify(evaluate.body));
  const list = await call('GET', `/api/v1/asset-evaluation-runs?assetVersionId=${encodeURIComponent(VERSION_A)}`, { auth: memberB });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.items, []);
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_drafts'), draftsBefore);
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_evaluation_runs WHERE asset_version_id=$1', [VERSION_A]), evalBefore);
  assert.equal((await rawPool.query('SELECT eval_status FROM asset_version WHERE id=$1', [VERSION_A])).rows[0].eval_status, evalStatus);
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_version WHERE id='${ASSET_A}@8.0.0'`), 0);
  const revision = (await rawPool.query('SELECT revision, content FROM asset_drafts WHERE id=$1', ['draft.m1.a'])).rows[0];
  assert.equal(revision.revision, 2);
  assert.equal(revision.content.schema.name, 'draft-2');
});

test('路径 ID、正文关联 ID、图混入与游标都不能越权', async () => {
  const draftsBefore = await count('SELECT count(*)::int AS n FROM asset_drafts');
  const swapped = await call('POST', `/api/v1/assets/${ASSET_B}/drafts`, {
    auth: ownerA,
    body: { id: 'draft.m1.swap', content: { schema: { name: 'swap' }, deps: [], acl: {}, source: {} } },
  });
  const missingAsset = await call('POST', '/api/v1/assets/asset.m1.no-such/drafts', {
    auth: ownerA,
    body: { id: 'draft.m1.nosuch', content: { schema: { name: 'swap' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(swapped.status, 404);
  assert.deepEqual(swapped.body, missingAsset.body);

  const foreignBase = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
    body: { id: 'draft.m1.base', baseVersionId: VERSION_B, content: { schema: { name: 'base' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(foreignBase.status, 404, JSON.stringify(foreignBase.body));
  assert.equal(foreignBase.body.error.code, 'ASSET_VERSION_NOT_FOUND');
  const foreignDep = await call('POST', `/api/v1/assets/${ASSET_A}/versions`, {
    body: { version: '1.1.0', schema: { name: 'dep' }, deps: [VERSION_B], acl: {}, source: {} },
  });
  assert.equal(foreignDep.status, 404, JSON.stringify(foreignDep.body));
  assert.equal(foreignDep.body.error.code, 'ASSET_VERSION_NOT_FOUND');
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_version WHERE id='${ASSET_A}@1.1.0'`), 0);
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_drafts'), draftsBefore);

  await rawPool.query(
    `INSERT INTO asset_dependencies
       (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, required, review_status, dependency_digest)
     VALUES ('dep.m1.cross','tenant-a',$1,$2,'uses',true,'confirmed','sha256:${'ab'.repeat(32)}')`,
    [VERSION_A, VERSION_B],
  );
  const graph = await call('GET', `/api/v1/asset-dependencies?versionId=${encodeURIComponent(VERSION_A)}&depth=2`);
  assert.equal(graph.status, 200, JSON.stringify(graph.body));
  assert.ok(graph.body.nodes.every((node) => node.tenant_id === 'tenant-a'));
  assert.ok(graph.body.edges.every((edge) => edge.target_version_id !== VERSION_B));
  const foreignGraph = await call('GET', `/api/v1/asset-dependencies?versionId=${encodeURIComponent(VERSION_B)}`);
  const absentGraph = await call('GET', `/api/v1/asset-dependencies?versionId=${encodeURIComponent('asset.missing@1.0.0')}`);
  assert.equal(foreignGraph.status, 404);
  assert.equal(absentGraph.status, 404);
  assert.equal(foreignGraph.body.error.code, absentGraph.body.error.code);
  assert.equal(foreignGraph.body.error.message, absentGraph.body.error.message);
  assert.equal(foreignGraph.body.error.decisionId, undefined);

  await rawPool.query(
    `INSERT INTO asset_evaluation_runs
       (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks)
     VALUES ('aer.m1.b1','tenant-b',$1,'sha256:${'b'.repeat(64)}','ds.b','gate.b','passed','[]')`,
    [VERSION_B],
  );
  const second = await call('POST', '/api/v1/asset-evaluation-runs', {
    body: { id: 'aer.m1.a2', assetVersionId: VERSION_A, datasetVersion: 'ds.m1.2', gateVersion: 'gate.m1' },
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const page = await call('GET', '/api/v1/asset-evaluation-runs?limit=1');
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(page.body.items.length, 1);
  assert.notEqual(page.body.items[0].asset_version_id, VERSION_B);
  assert.ok(page.body.nextCursor);
  const next = await call('GET', `/api/v1/asset-evaluation-runs?limit=1&cursor=${encodeURIComponent(page.body.nextCursor)}`);
  assert.ok(next.body.items.every((item) => item.asset_version_id !== VERSION_B));
  const foreignCursor = Buffer.from(JSON.stringify({ createdAt: '2099-01-01T00:00:00.000Z', id: 'aer.m1.b1' }), 'utf8').toString('base64url');
  const overreach = await call('GET', `/api/v1/asset-evaluation-runs?cursor=${encodeURIComponent(foreignCursor)}`);
  assert.ok(overreach.body.items.every((item) => item.tenant_id !== 'tenant-b' && item.asset_version_id !== VERSION_B));
  const filtered = await call('GET', `/api/v1/asset-evaluation-runs?assetVersionId=${encodeURIComponent(VERSION_B)}`);
  assert.equal(filtered.status, 200);
  assert.deepEqual(filtered.body.items, []);
});

test('未注册动作失败关闭，重复草稿不产生第二行', async () => {
  const existing = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`);
  const missing = await call('GET', '/api/v1/assets/asset.m1.missing/drafts');
  assert.equal(existing.status, 403, JSON.stringify(existing.body));
  assert.equal(missing.status, 403, JSON.stringify(missing.body));
  assert.deepEqual(existing.body, missing.body);
  assert.equal(existing.body.error.code, 'ACTION_NOT_REGISTERED');
  assert.equal(existing.body.error.decisionId, undefined);

  const studioExisting = await call('POST', '/api/v1/studio/drafts/draft.m1.a/validate', {});
  const studioMissing = await call('POST', '/api/v1/studio/drafts/draft.m1.missing/validate', {});
  assert.equal(studioExisting.status, 403, JSON.stringify(studioExisting.body));
  assert.equal(studioMissing.status, 403);
  assert.deepEqual(studioExisting.body, studioMissing.body);

  const variants = await call('GET', '/api/v1/variants');
  assert.equal(variants.status, 403, JSON.stringify(variants.body));
  assert.equal(variants.body.error.code, 'ACTION_NOT_REGISTERED');

  const unregisteredDecisions = await count(
    `SELECT count(*)::int AS n FROM authorization_decisions WHERE action IN ('ast.draft.read','ast.variant.read')`,
  );
  assert.equal(unregisteredDecisions, 0);
  const unregisteredAudits = await count(
    `SELECT count(*)::int AS n FROM asset_audit_event WHERE outcome='DENY' AND safe_reason_code='ACTION_NOT_REGISTERED'`,
  );
  assert.ok(unregisteredAudits >= 1);

  const replay = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
    body: { id: 'draft.m1.a', content: { schema: { name: 'draft-2' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.id, 'draft.m1.a');
  const conflict = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
    body: { id: 'draft.m1.a', content: { schema: { name: 'other' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  assert.equal(conflict.body.error.code, 'DRAFT_ID_REUSED');
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_drafts WHERE id='draft.m1.a'`), 1);
  assert.equal((await rawPool.query('SELECT revision FROM asset_drafts WHERE id=$1', ['draft.m1.a'])).rows[0].revision, 2);
});
