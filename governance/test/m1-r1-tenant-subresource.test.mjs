// GAPA-R1-01 / R1-02：资产子资源租户与 ShareGrant 边界。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移。AUTH_DISABLED=false。
// 历史 PASS 不作为本文件证据。本文件不宣称 M1 或 R1-01 全部完成。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerDomainStudios } from '../src/domain-studios.ts';
import { registerSchemaStudio } from '../src/schema-studio.ts';
import { registerSkillStudio } from '../src/skill-studio.ts';
import { registerToolStudio } from '../src/tool-studio.ts';
import { registerOntologyStudio } from '../src/ontology-studio.ts';
import { registerKnowledgeStudio } from '../src/knowledge-studio.ts';
import { registerConnectorStudio } from '../src/connector-studio.ts';
import { assertRegisteredSubresourceAction } from '../src/assets/subresource-boundary.ts';
import { resolveAction } from '../src/action-registry.ts';
import { digestContent } from '../src/compiler.ts';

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
const deniedA = { userId: 'u.denied-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const adminA = { userId: 'u.admin-a', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const viewerA = { userId: 'u.viewer-a', roles: ['viewer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

const ASSET_A = 'asset.m1.a';
const ASSET_B = 'asset.m1.b';
const VERSION_A = `${ASSET_A}@1.0.0`;
const VERSION_B = `${ASSET_B}@1.0.0`;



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

const count = async (sql, params = []) => (await rawPool.query(sql, params)).rows[0].n;

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  let port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','asset-version:*','ast.version.freeze',NULL,'allow'),
    ('operator','asset-version:*','ast.version.publish',NULL,'allow'),
    ('operator','asset-version:*','ast.version.deprecate',NULL,'allow'),
    ('operator','asset-draft:*','ast.draft.create',NULL,'allow'),
    ('operator','asset-draft:*','ast.draft.read',NULL,'allow'),
    ('operator','asset-draft:*','ast.draft.update',NULL,'allow'),
    ('operator','asset-evaluation:*','ast.evaluation.append',NULL,'allow'),
    ('operator','asset-evaluation:*','ast.evaluation.read',NULL,'allow'),
    ('operator','asset-dependency:*','ast.dependency.readgraph',NULL,'allow'),
    ('operator','asset-impact:*','ast.impact.read',NULL,'allow'),
    ('operator','asset-variant:*','ast.variant.read',NULL,'allow'),
    ('operator','asset-variant:*','ast.variant.materialize',NULL,'allow'),
    ('viewer','asset-draft:*','ast.draft.read',NULL,'allow'),
    ('operator','release-evaluation:*','rbr.evaluation.read',NULL,'allow'),
    ('operator','connector:*','ast.connector.manage',NULL,'allow')`);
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
  registerSchemaStudio(app, rawPool);
  registerSkillStudio(app, rawPool);
  registerToolStudio(app, rawPool);
  registerOntologyStudio(app, rawPool);
  registerKnowledgeStudio(app, rawPool);
  registerConnectorStudio(app, rawPool);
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

test('未注册动作仍然失败关闭，重复草稿不产生第二行', async () => {
  // GAPA-R1-03：draft/variant 读动作已登记，不再走未注册分支；未登记动作仍必须在
  // 对象读取与 PDP 求值之前 403 ACTION_NOT_REGISTERED，且不落 authorization_decisions。
  assert.throws(
    () => assertRegisteredSubresourceAction('ast.draft.validate'),
    (error) => error.status === 403 && error.code === 'ACTION_NOT_REGISTERED',
  );
  assert.throws(
    () => assertRegisteredSubresourceAction('ast.variant.review'),
    (error) => error.status === 403 && error.code === 'ACTION_NOT_REGISTERED',
  );
  for (const action of ['ast.draft.read', 'ast.variant.read']) {
    const resolved = resolveAction(action);
    assert.equal(resolved.kind, 'canonical', action);
    assert.equal(resolved.entry.status, 'active', action);
  }
  assert.equal(
    await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action IN ('ast.draft.validate','ast.variant.review')`),
    0,
  );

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

// ==================== GAPA-R1-03：已登记读动作的 allow + deny 成对用例 ====================

test('草稿列表读：允许与拒绝都有真实 Decision 与审计，跨租户与不存在同一 404', async () => {
  const permitBefore = await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.read' AND decision='PERMIT'`);
  const denyBefore = await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.read' AND decision='DENY'`);

  const allow = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: ownerA });
  assert.equal(allow.status, 200, JSON.stringify(allow.body));
  assert.ok(allow.body.items.some((item) => item.id === 'draft.m1.a'));
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.read' AND decision='PERMIT'`) > permitBefore);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.read' AND outcome='SUCCEEDED'`) >= 1);

  const denied = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: observerA });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ACTION_DENIED');
  assert.match(denied.body.error.decisionId, /^dec_/);
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.read' AND decision='DENY'`) > denyBefore);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.read' AND outcome='DENY'`) >= 1);

  await rawPool.query(
    `INSERT INTO asset_permission (id, asset_id, version_id, tenant_id, subject_kind, subject, permission, effect, granted_by)
     VALUES ('perm.m1.deny.view', $1, NULL, 'tenant-a', 'user', 'u.denied-a', 'VIEW', 'DENY', 'u.owner-a')`,
    [ASSET_A],
  );
  const deniedByPermission = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: deniedA });
  assert.equal(deniedByPermission.status, 403, JSON.stringify(deniedByPermission.body));
  assert.equal(deniedByPermission.body.error.code, 'ASSET_PERMISSION_DENIED');
  assert.match(deniedByPermission.body.error.decisionId, /^dec_/);

  const foreign = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: memberB });
  const missing = await call('GET', '/api/v1/assets/asset.m1.missing/drafts', { auth: memberB });
  assert.equal(foreign.status, 404, JSON.stringify(foreign.body));
  assert.equal(missing.status, 404, JSON.stringify(missing.body));
  assert.deepEqual(foreign.body, missing.body);
  assert.equal(foreign.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(foreign.body.error.decisionId, undefined);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.read' AND safe_reason_code='CROSS_TENANT_READ_DENIED'`) >= 1);
});

test('Studio 草稿读/校验/测试：允许与拒绝都有真实 Decision 与审计，跨租户仍 404', async () => {
  const read = await call('GET', '/api/v1/studio/drafts/draft.m1.a', { auth: ownerA });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.draft.id, 'draft.m1.a');

  const validate = await call('POST', '/api/v1/studio/drafts/draft.m1.a/validate', { auth: ownerA, body: {} });
  assert.equal(validate.status, 200, JSON.stringify(validate.body));
  assert.equal(validate.body.draft_id, 'draft.m1.a');

  const testRun = await call('POST', '/api/v1/studio/drafts/draft.m1.a/tests', {
    auth: ownerA,
    body: { input: {}, datasetVersion: 'ds.m1.studio' },
  });
  assert.equal(testRun.status, 200, JSON.stringify(testRun.body));
  assert.equal(testRun.body.draft_id, 'draft.m1.a');

  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.read' AND decision='PERMIT'`) >= 3);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.read' AND outcome='SUCCEEDED'`) >= 3);

  const denied = await call('GET', '/api/v1/studio/drafts/draft.m1.a', { auth: observerA });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ACTION_DENIED');
  assert.match(denied.body.error.decisionId, /^dec_/);

  const foreign = await call('GET', '/api/v1/studio/drafts/draft.m1.a', { auth: memberB });
  const missing = await call('GET', '/api/v1/studio/drafts/draft.m1.missing', { auth: memberB });
  assert.equal(foreign.status, 404, JSON.stringify(foreign.body));
  assert.equal(missing.status, 404, JSON.stringify(missing.body));
  assert.deepEqual(foreign.body, missing.body);
  assert.equal(foreign.body.error.code, 'DRAFT_NOT_FOUND');
  assert.equal(foreign.body.error.decisionId, undefined);

  // Studio 写/评审复用已登记 ast.draft.update：允许的 Decision 来自 PDP，业务前置再返回 422。
  const review = await call('PUT', '/api/v1/studio/drafts/draft.m1.a/reviews/rev.m1', {
    auth: ownerA,
    body: { decision: 'confirmed' },
  });
  assert.equal(review.status, 422, JSON.stringify(review.body));
  assert.equal(review.body.error.code, 'REVIEW_NOT_SUPPORTED');
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='PERMIT'`) >= 1);

  const reviewDenied = await call('PUT', '/api/v1/studio/drafts/draft.m1.a/reviews/rev.m1', {
    auth: readerA,
    body: { decision: 'confirmed' },
  });
  assert.equal(reviewDenied.status, 403, JSON.stringify(reviewDenied.body));
  assert.equal(reviewDenied.body.error.code, 'ASSET_PERMISSION_DENIED');
  assert.match(reviewDenied.body.error.decisionId, /^dec_/);

  const reviewByObserver = await call('PUT', '/api/v1/studio/drafts/draft.m1.a/reviews/rev.m1', {
    auth: observerA,
    body: { decision: 'confirmed' },
  });
  assert.equal(reviewByObserver.status, 403, JSON.stringify(reviewByObserver.body));
  assert.equal(reviewByObserver.body.error.code, 'ACTION_DENIED');
});

test('Studio 冻结复用 ast.version.freeze：允许/拒绝都有 Decision 与审计，且不产生版本', async () => {
  await rawPool.query(
    `INSERT INTO asset_drafts (id, asset_id, content, revision, updated_by)
     VALUES ('draft.m1.freeze', $1, $2, 1, 'u.owner-a')`,
    [ASSET_A, JSON.stringify({ schema: { name: 'freeze' }, deps: [], acl: {}, source: {} })],
  );
  const allow = await call('POST', '/api/v1/studio/drafts/draft.m1.freeze/freeze', {
    auth: ownerA,
    body: { revision: 1, version: '9.9.9' },
  });
  assert.equal(allow.status, 409, JSON.stringify(allow.body));
  assert.equal(allow.body.error.code, 'STUDIO_VALIDATION_REQUIRED');
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.version.freeze' AND decision='PERMIT'`) >= 1);
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_version WHERE id='asset.m1.a@9.9.9'`), 0);

  const deny = await call('POST', '/api/v1/studio/drafts/draft.m1.freeze/freeze', {
    auth: observerA,
    body: { revision: 1, version: '9.9.9' },
  });
  assert.equal(deny.status, 403, JSON.stringify(deny.body));
  assert.equal(deny.body.error.code, 'ACTION_DENIED');
  assert.match(deny.body.error.decisionId, /^dec_/);

  const foreign = await call('POST', '/api/v1/studio/drafts/draft.m1.freeze/freeze', {
    auth: memberB,
    body: { revision: 1, version: '9.9.9' },
  });
  assert.equal(foreign.status, 404, JSON.stringify(foreign.body));
  assert.equal(foreign.body.error.code, 'DRAFT_NOT_FOUND');
  assert.equal(foreign.body.error.decisionId, undefined);
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_version WHERE id='asset.m1.a@9.9.9'`), 0);
});

test('变体列表读：允许与拒绝都有 Decision，结果按 Principal 租户下推', async () => {
  await rawPool.query(
    `INSERT INTO variant (id, asset_id, parent_version_id, overlay, merge_rules, applicable_scope, owner, status, kind)
     VALUES ('var.m1.a', $1, $2, '{}', '{}', '{}', 'u.owner-a', 'draft', 'skill'),
            ('var.m1.b', $3, $4, '{}', '{}', '{}', 'u.member-b', 'draft', 'skill')`,
    [ASSET_A, VERSION_A, ASSET_B, VERSION_B],
  );
  const allow = await call('GET', '/api/v1/variants', { auth: ownerA });
  assert.equal(allow.status, 200, JSON.stringify(allow.body));
  const ownIds = allow.body.items.map((item) => item.id);
  assert.ok(ownIds.includes('var.m1.a'));
  assert.equal(ownIds.includes('var.m1.b'), false);
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.variant.read' AND decision='PERMIT'`) >= 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.variant.read' AND outcome='SUCCEEDED'`) >= 1);

  const other = await call('GET', '/api/v1/variants', { auth: memberB });
  assert.equal(other.status, 200, JSON.stringify(other.body));
  const otherIds = other.body.items.map((item) => item.id);
  assert.ok(otherIds.includes('var.m1.b'));
  assert.equal(otherIds.includes('var.m1.a'), false);

  const denied = await call('GET', '/api/v1/variants', { auth: observerA });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ACTION_DENIED');
  assert.match(denied.body.error.decisionId, /^dec_/);
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.variant.read' AND decision='DENY'`) >= 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.variant.read' AND outcome='DENY'`) >= 1);
});

test('PDP 不可达仍 503 AUTHORIZATION_UNAVAILABLE，且不产生 Decision 或审计', async () => {
  const beforeDecisions = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const beforeAudits = await count('SELECT count(*)::int AS n FROM asset_audit_event');
  await rawPool.query('ALTER TABLE policy RENAME TO policy_m1_unavailable');
  try {
    const drafts = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`);
    assert.equal(drafts.status, 503, JSON.stringify(drafts.body));
    assert.equal(drafts.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(drafts.body.error.decisionId, undefined);

    const variants = await call('GET', '/api/v1/variants');
    assert.equal(variants.status, 503, JSON.stringify(variants.body));
    assert.equal(variants.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(variants.body.error.decisionId, undefined);

    const studio = await call('GET', '/api/v1/studio/drafts/draft.m1.a');
    assert.equal(studio.status, 503, JSON.stringify(studio.body));
    assert.equal(studio.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(studio.body.error.decisionId, undefined);
  } finally {
    await rawPool.query('ALTER TABLE policy_m1_unavailable RENAME TO policy');
  }
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions);
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_audit_event'), beforeAudits);
});

test('POST /api/v1/assets 显式 owner 不能被普通用户伪造，也不能替代租户或 MAINTAIN', async () => {
  const forged = await call('POST', '/api/v1/assets', {
    auth: readerA,
    body: { id: 'asset.m1.forged', kind: 'skill', name: 'Forged', canonicalKind: 'skill', owner: 'u.owner-a' },
  });
  assert.equal(forged.status, 403, JSON.stringify(forged.body));
  assert.equal(forged.body.error.code, 'ASSET_OWNER_FORBIDDEN');
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_definition WHERE id='asset.m1.forged'`), 0);

  const self = await call('POST', '/api/v1/assets', {
    auth: readerA,
    body: { id: 'asset.m1.self', kind: 'skill', name: 'Self', canonicalKind: 'skill', owner: 'u.reader-a' },
  });
  assert.equal(self.status, 200, JSON.stringify(self.body));
  assert.equal(self.body.owner, 'u.reader-a');
  assert.equal(self.body.tenant_id, 'tenant-a');

  const foreignTenant = await call('POST', '/api/v1/assets', {
    auth: memberB,
    body: { id: 'asset.m1.forged.b', kind: 'skill', name: 'Forged B', canonicalKind: 'skill', owner: 'u.owner-a' },
  });
  assert.equal(foreignTenant.status, 403, JSON.stringify(foreignTenant.body));
  assert.equal(foreignTenant.body.error.code, 'ASSET_OWNER_FORBIDDEN');
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_definition WHERE id='asset.m1.forged.b'`), 0);

  const tenantEscape = await call('POST', '/api/v1/assets', {
    auth: memberB,
    body: { id: 'asset.m1.tenant-escape', kind: 'skill', name: 'Escape', canonicalKind: 'skill', tenantId: 'tenant-a', owner: 'u.member-b' },
  });
  assert.equal(tenantEscape.status, 403, JSON.stringify(tenantEscape.body));
  assert.equal(tenantEscape.body.error.code, 'TENANT_ACCESS_DENIED');
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_definition WHERE id='asset.m1.tenant-escape'`), 0);

  const delegated = await call('POST', '/api/v1/assets', {
    auth: adminA,
    body: { id: 'asset.m1.delegated', kind: 'skill', name: 'Delegated', canonicalKind: 'skill', owner: 'u.delegated' },
  });
  assert.equal(delegated.status, 200, JSON.stringify(delegated.body));
  assert.equal(delegated.body.owner, 'u.delegated');
  assert.equal(delegated.body.tenant_id, 'tenant-a');

  const invalid = await call('POST', '/api/v1/assets', {
    auth: readerA,
    body: { id: 'asset.m1.invalid-owner', kind: 'skill', name: 'Invalid', canonicalKind: 'skill', owner: '   ' },
  });
  assert.equal(invalid.status, 422, JSON.stringify(invalid.body));
  assert.equal(invalid.body.error.code, 'ASSET_OWNER_INVALID');
});

test('draft/variant 读动作的 Decision 与审计成对存在', async () => {
  for (const action of ['ast.draft.read', 'ast.variant.read']) {
    assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action=$1 AND decision='PERMIT'`, [action]) >= 1, `${action} PERMIT`);
    assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action=$1 AND decision='DENY'`, [action]) >= 1, `${action} DENY`);
    assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action=$1 AND outcome='SUCCEEDED'`, [action]) >= 1, `${action} SUCCEEDED`);
    assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action=$1 AND outcome='DENY'`, [action]) >= 1, `${action} DENY`);
  }
});

// ==================== GAPA-R1-03 修订：模块级 Studio 写门（ast.draft.update / EDIT） ====================

const STUDIO_FIXTURES = [
  ['schema', 'asset.m1.schema', 'draft.m1.schema', { schema: { name: 'seed-schema' }, deps: [], acl: {}, source: {} }],
  ['skill', 'asset.m1.skill', 'draft.m1.skill', { schema: { name: 'seed-skill' }, deps: [], acl: {}, source: {} }],
  ['tool', 'asset.m1.tool', 'draft.m1.tool', { schema: { runtimeToolName: 'seed_tool' }, deps: [], acl: {}, source: {} }],
  ['ontology', 'asset.m1.ontology', 'draft.m1.ontology', { schema: { objectTypes: [] }, deps: [], acl: {}, source: {} }],
  ['knowledge', 'asset.m1.knowledge', 'draft.m1.knowledge', { schema: { name: 'seed-knowledge' }, deps: [], acl: {}, source: {} }],
  ['connector', 'asset.m1.connector', 'draft.m1.connector', { schema: { type: 'database' }, deps: [], acl: {}, source: {} }],
];

async function seedStudioFixtures() {
  for (const [kind, assetId, draftId, content] of STUDIO_FIXTURES) {
    await rawPool.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,$2,$3,'u.owner-a','tenant-a','draft',$2) ON CONFLICT (id) DO NOTHING`,
      [assetId, kind, `M1 ${kind}`],
    );
    await rawPool.query(
      `INSERT INTO asset_drafts (id, asset_id, content, revision, updated_by)
       VALUES ($1,$2,$3,1,'u.owner-a') ON CONFLICT (id) DO NOTHING`,
      [draftId, assetId, JSON.stringify(content)],
    );
  }
}

const draftRevision = async (draftId) => (await rawPool.query('SELECT revision FROM asset_drafts WHERE id=$1', [draftId])).rows[0].revision;
const draftContent = async (draftId) => (await rawPool.query('SELECT content FROM asset_drafts WHERE id=$1', [draftId])).rows[0].content;

test('Studio 主写路径：VIEW-only 拒绝、EDIT 允许、跨租户 404、PDP 故障 503 且无副作用', async () => {
  await seedStudioFixtures();
  const resource = 'asset-draft:asset.m1.schema';
  const beforeRevision = await draftRevision('draft.m1.schema');
  const viewerBody = { revision: beforeRevision, content: { schema: { name: 'viewer-hijack' }, deps: [], acl: {}, source: {} } };

  const viewerDenied = await call('PUT', '/api/v1/schema-studio/drafts/draft.m1.schema/content', { auth: viewerA, body: viewerBody });
  assert.equal(viewerDenied.status, 403, JSON.stringify(viewerDenied.body));
  assert.equal(viewerDenied.body.error.code, 'ACTION_DENIED');
  assert.match(viewerDenied.body.error.decisionId, /^dec_/);
  assert.equal(await draftRevision('draft.m1.schema'), beforeRevision);
  assert.equal((await draftContent('draft.m1.schema')).schema.name, 'seed-schema');
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='DENY' AND resource=$1`, [resource]) >= 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.update' AND outcome='DENY' AND resource_id='draft.m1.schema'`) >= 1);

  const ownerAllowed = await call('PUT', '/api/v1/schema-studio/drafts/draft.m1.schema/content', {
    auth: ownerA,
    body: { revision: beforeRevision, content: { schema: { name: 'owner-allowed' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(ownerAllowed.status, 200, JSON.stringify(ownerAllowed.body));
  assert.equal(await draftRevision('draft.m1.schema'), beforeRevision + 1);
  assert.equal((await draftContent('draft.m1.schema')).schema.name, 'owner-allowed');
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='PERMIT' AND resource=$1`, [resource]) >= 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.update' AND outcome='SUCCEEDED' AND resource_id='draft.m1.schema'`) >= 1);

  const crossTenant = await call('PUT', '/api/v1/schema-studio/drafts/draft.m1.schema/content', {
    auth: memberB,
    body: { revision: beforeRevision + 1, content: { schema: { name: 'cross-tenant' }, deps: [], acl: {}, source: {} } },
  });
  assert.equal(crossTenant.status, 404, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.code, 'DRAFT_NOT_FOUND');
  assert.equal(crossTenant.body.error.decisionId, undefined);
  assert.equal(await draftRevision('draft.m1.schema'), beforeRevision + 1);
  assert.equal((await draftContent('draft.m1.schema')).schema.name, 'owner-allowed');

  const beforeDecisions = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  await rawPool.query('ALTER TABLE policy RENAME TO policy_m1_write_gate_unavailable');
  try {
    const unavailable = await call('PUT', '/api/v1/schema-studio/drafts/draft.m1.schema/content', {
      auth: ownerA,
      body: { revision: beforeRevision + 1, content: { schema: { name: 'pdp-down' }, deps: [], acl: {}, source: {} } },
    });
    assert.equal(unavailable.status, 503, JSON.stringify(unavailable.body));
    assert.equal(unavailable.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(await draftRevision('draft.m1.schema'), beforeRevision + 1);
    assert.equal((await draftContent('draft.m1.schema')).schema.name, 'owner-allowed');
  } finally {
    await rawPool.query('ALTER TABLE policy_m1_write_gate_unavailable RENAME TO policy');
  }
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions);
});

test('Studio 六模块写门：VIEW-only 403 且无业务变化，EDIT 200 且值正确', async () => {
  await seedStudioFixtures();
  const resource = (assetId) => `asset-draft:${assetId}`;

  // schema：已在上一用例覆盖主路径；此处验证六个模块的统一模式。
  const skillBefore = await draftRevision('draft.m1.skill');
  const skillViewer = await call('PUT', '/api/v1/skill-studio/drafts/draft.m1.skill/content', {
    auth: viewerA,
    body: { revision: skillBefore, description: 'viewer-skill' },
  });
  assert.equal(skillViewer.status, 403, JSON.stringify(skillViewer.body));
  assert.equal(skillViewer.body.error.code, 'ACTION_DENIED');
  assert.equal(await draftRevision('draft.m1.skill'), skillBefore);
  const skillOwner = await call('PUT', '/api/v1/skill-studio/drafts/draft.m1.skill/content', {
    auth: ownerA,
    body: { revision: skillBefore, description: 'owner-skill' },
  });
  assert.equal(skillOwner.status, 200, JSON.stringify(skillOwner.body));
  assert.equal(await draftRevision('draft.m1.skill'), skillBefore + 1);
  assert.equal((await draftContent('draft.m1.skill')).schema.description, 'owner-skill');

  const toolViewer = await call('PUT', '/api/v1/tool-studio/drafts/draft.m1.tool/contract', {
    auth: viewerA,
    body: { revision: 1, description: 'viewer-tool' },
  });
  assert.equal(toolViewer.status, 403, JSON.stringify(toolViewer.body));
  assert.equal(toolViewer.body.error.code, 'ACTION_DENIED');
  assert.equal(await draftRevision('draft.m1.tool'), 1);
  const toolOwner = await call('PUT', '/api/v1/tool-studio/drafts/draft.m1.tool/contract', {
    auth: ownerA,
    body: { revision: 1, description: 'owner-tool' },
  });
  assert.equal(toolOwner.status, 200, JSON.stringify(toolOwner.body));
  assert.equal(await draftRevision('draft.m1.tool'), 2);
  assert.equal((await draftContent('draft.m1.tool')).schema.description, 'owner-tool');

  const ontoViewer = await call('POST', '/api/v1/ontology-studio/drafts/draft.m1.ontology/object-types', {
    auth: viewerA,
    body: { name: 'Machine', uri: 'https://example.com/Machine', source: 'seed' },
  });
  assert.equal(ontoViewer.status, 403, JSON.stringify(ontoViewer.body));
  assert.equal(ontoViewer.body.error.code, 'ACTION_DENIED');
  assert.equal(await draftRevision('draft.m1.ontology'), 1);
  const ontoOwner = await call('POST', '/api/v1/ontology-studio/drafts/draft.m1.ontology/object-types', {
    auth: ownerA,
    body: { name: 'Machine', uri: 'https://example.com/Machine', source: 'seed' },
  });
  assert.equal(ontoOwner.status, 200, JSON.stringify(ontoOwner.body));
  assert.equal(await draftRevision('draft.m1.ontology'), 2);
  assert.equal((await draftContent('draft.m1.ontology')).schema.objectTypes.length, 1);

  const docsBefore = await count(`SELECT count(*)::int AS n FROM knowledge_documents WHERE draft_id='draft.m1.knowledge'`);
  const knowledgeViewer = await call('POST', '/api/v1/knowledge-studio/drafts/draft.m1.knowledge/upload-document', {
    auth: viewerA,
    body: { title: 'Viewer doc', content: 'x'.repeat(40) },
  });
  assert.equal(knowledgeViewer.status, 403, JSON.stringify(knowledgeViewer.body));
  assert.equal(knowledgeViewer.body.error.code, 'ACTION_DENIED');
  assert.equal(await count(`SELECT count(*)::int AS n FROM knowledge_documents WHERE draft_id='draft.m1.knowledge'`), docsBefore);
  const knowledgeOwner = await call('POST', '/api/v1/knowledge-studio/drafts/draft.m1.knowledge/upload-document', {
    auth: ownerA,
    body: { title: 'Owner doc', content: 'owner document body at least twenty chars' },
  });
  assert.equal(knowledgeOwner.status, 200, JSON.stringify(knowledgeOwner.body));
  assert.equal(await count(`SELECT count(*)::int AS n FROM knowledge_documents WHERE draft_id='draft.m1.knowledge'`), docsBefore + 1);

  const connectorsBefore = await count(`SELECT count(*)::int AS n FROM connector WHERE draft_id='draft.m1.connector'`);
  const connectorViewer = await call('POST', '/api/v1/connectors', {
    auth: viewerA,
    body: { name: 'viewer-connector', draftId: 'draft.m1.connector', type: 'postgresql', databaseConfig: { host: '' } },
  });
  assert.equal(connectorViewer.status, 403, JSON.stringify(connectorViewer.body));
  assert.equal(connectorViewer.body.error.code, 'ACTION_DENIED');
  assert.equal(await count(`SELECT count(*)::int AS n FROM connector WHERE draft_id='draft.m1.connector'`), connectorsBefore);
  const connectorOwner = await call('POST', '/api/v1/connectors', {
    auth: ownerA,
    body: { name: 'owner-connector', draftId: 'draft.m1.connector', type: 'postgresql', databaseConfig: { host: '' } },
  });
  assert.equal(connectorOwner.status, 200, JSON.stringify(connectorOwner.body));
  assert.equal(connectorOwner.body.draft_id, 'draft.m1.connector');

  for (const assetId of ['asset.m1.schema', 'asset.m1.skill', 'asset.m1.tool', 'asset.m1.ontology', 'asset.m1.knowledge', 'asset.m1.connector']) {
    assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='PERMIT' AND resource=$1`, [resource(assetId)]) >= 1, `${assetId} PERMIT`);
    assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='DENY' AND resource=$1`, [resource(assetId)]) >= 1, `${assetId} DENY`);
    assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.update' AND outcome='SUCCEEDED' AND resource_id=$1`, [`draft.m1.${assetId.split('.').pop()}`]) >= 1, `${assetId} audit SUCCEEDED`);
    assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.update' AND outcome='DENY' AND resource_id=$1`, [`draft.m1.${assetId.split('.').pop()}`]) >= 1, `${assetId} audit DENY`);
  }
});

test('原未接写门的子路径也被 ast.draft.update 覆盖（skill/tool/knowledge/ontology）', async () => {
  await seedStudioFixtures();
  await rawPool.query(
    `INSERT INTO skill_trigger_scenarios (id, draft_id, name) VALUES ('sts.m1.gate','draft.m1.skill','gate scenario') ON CONFLICT (id) DO NOTHING`,
  );
  await rawPool.query(
    `INSERT INTO tool_test_fixtures (id, draft_id, name) VALUES ('ttf.m1.gate','draft.m1.tool','gate fixture') ON CONFLICT (id) DO NOTHING`,
  );
  await rawPool.query(
    `INSERT INTO knowledge_parser_configs (id, draft_id, parser_type, config, chunk_strategy, metadata_extraction)
     VALUES ('kpc.m1.gate','draft.m1.knowledge','default','{}','{"strategy":"paragraph","maxChars":1200}','{}') ON CONFLICT (id) DO NOTHING`,
  );
  await rawPool.query(
    `INSERT INTO ontology_term_mappings (id, draft_id, source_field, target_term, relation_type, review_status)
     VALUES ('otm.m1.gate','draft.m1.ontology','field','Term','exactMatch','pending') ON CONFLICT (id) DO NOTHING`,
  );

  const scenarioDenied = await call('DELETE', '/api/v1/skill-studio/drafts/draft.m1.skill/trigger-scenarios/sts.m1.gate', { auth: viewerA });
  assert.equal(scenarioDenied.status, 403, JSON.stringify(scenarioDenied.body));
  assert.equal(scenarioDenied.body.error.code, 'ACTION_DENIED');
  assert.equal(await count(`SELECT count(*)::int AS n FROM skill_trigger_scenarios WHERE id='sts.m1.gate'`), 1);
  const scenarioAllowed = await call('DELETE', '/api/v1/skill-studio/drafts/draft.m1.skill/trigger-scenarios/sts.m1.gate', { auth: ownerA });
  assert.equal(scenarioAllowed.status, 200, JSON.stringify(scenarioAllowed.body));
  assert.equal(await count(`SELECT count(*)::int AS n FROM skill_trigger_scenarios WHERE id='sts.m1.gate'`), 0);

  const fixtureDenied = await call('PUT', '/api/v1/tool-studio/drafts/draft.m1.tool/fixtures/ttf.m1.gate', {
    auth: viewerA,
    body: { name: 'viewer-renamed' },
  });
  assert.equal(fixtureDenied.status, 403, JSON.stringify(fixtureDenied.body));
  assert.equal(fixtureDenied.body.error.code, 'ACTION_DENIED');
  assert.equal((await rawPool.query(`SELECT name FROM tool_test_fixtures WHERE id='ttf.m1.gate'`)).rows[0].name, 'gate fixture');
  const fixtureAllowed = await call('PUT', '/api/v1/tool-studio/drafts/draft.m1.tool/fixtures/ttf.m1.gate', {
    auth: ownerA,
    body: { name: 'owner-renamed' },
  });
  assert.equal(fixtureAllowed.status, 200, JSON.stringify(fixtureAllowed.body));
  assert.equal((await rawPool.query(`SELECT name FROM tool_test_fixtures WHERE id='ttf.m1.gate'`)).rows[0].name, 'owner-renamed');

  const parserDenied = await call('PUT', '/api/v1/knowledge-studio/drafts/draft.m1.knowledge/parser-configs/kpc.m1.gate', {
    auth: viewerA,
    body: { config: {}, chunkStrategy: { strategy: 'paragraph', maxChars: 999 }, metadataExtraction: {} },
  });
  assert.equal(parserDenied.status, 403, JSON.stringify(parserDenied.body));
  assert.equal(parserDenied.body.error.code, 'ACTION_DENIED');
  assert.equal((await rawPool.query(`SELECT chunk_strategy FROM knowledge_parser_configs WHERE id='kpc.m1.gate'`)).rows[0].chunk_strategy.maxChars, 1200);
  const parserAllowed = await call('PUT', '/api/v1/knowledge-studio/drafts/draft.m1.knowledge/parser-configs/kpc.m1.gate', {
    auth: ownerA,
    body: { config: {}, chunkStrategy: { strategy: 'paragraph', maxChars: 999 }, metadataExtraction: {} },
  });
  assert.equal(parserAllowed.status, 200, JSON.stringify(parserAllowed.body));
  assert.equal((await rawPool.query(`SELECT chunk_strategy FROM knowledge_parser_configs WHERE id='kpc.m1.gate'`)).rows[0].chunk_strategy.maxChars, 999);

  const mappingDenied = await call('DELETE', '/api/v1/ontology-studio/drafts/draft.m1.ontology/term-mappings/otm.m1.gate', { auth: viewerA });
  assert.equal(mappingDenied.status, 403, JSON.stringify(mappingDenied.body));
  assert.equal(mappingDenied.body.error.code, 'ACTION_DENIED');
  assert.equal(await count(`SELECT count(*)::int AS n FROM ontology_term_mappings WHERE id='otm.m1.gate'`), 1);
  const mappingAllowed = await call('DELETE', '/api/v1/ontology-studio/drafts/draft.m1.ontology/term-mappings/otm.m1.gate', { auth: ownerA });
  assert.equal(mappingAllowed.status, 200, JSON.stringify(mappingAllowed.body));
  assert.equal(await count(`SELECT count(*)::int AS n FROM ontology_term_mappings WHERE id='otm.m1.gate'`), 0);
});

test('domain-studios Knowledge 写路由：documents/snapshots VIEW-only 403，EDIT 允许且 Decision/审计成对', async () => {
  await seedStudioFixtures();
  for (const [assetId, draftId] of [['asset.m1.kdocs', 'draft.m1.kdocs'], ['asset.m1.ksnap', 'draft.m1.ksnap']]) {
    await rawPool.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'knowledge',$2,'u.owner-a','tenant-a','draft','knowledge') ON CONFLICT (id) DO NOTHING`,
      [assetId, draftId],
    );
    await rawPool.query(
      `INSERT INTO asset_drafts (id, asset_id, content, revision, updated_by)
       VALUES ($1,$2,$3,1,'u.owner-a') ON CONFLICT (id) DO NOTHING`,
      [draftId, assetId, JSON.stringify({ schema: { name: draftId }, deps: [], acl: {}, source: {} })],
    );
  }
  await rawPool.query(
    `INSERT INTO knowledge_documents (id, draft_id, title, source_uri, source_generation, content, content_digest, metadata, acl, created_by)
     VALUES ('kd.m1.ksnap','draft.m1.ksnap','Snap','snap://1','gen-snap','snapshot content at least twenty chars','sha256:${'a'.repeat(64)}','{}','{}','u.owner-a')
     ON CONFLICT (id) DO NOTHING`,
  );
  const snapContent = await draftContent('draft.m1.ksnap');
  const snapDigest = digestContent({
    schema: snapContent.schema ?? null,
    deps: snapContent.deps ?? [],
    acl: snapContent.acl ?? {},
    source: snapContent.source ?? {},
  });
  await rawPool.query(
    `INSERT INTO studio_validation_runs (id, draft_id, draft_revision, studio_kind, content_digest, validator_version, status, checks, created_by)
     VALUES ('svr.m1.ksnap','draft.m1.ksnap',1,'knowledge',$1,'test-snapshot-v1','passed','[]','u.owner-a')
     ON CONFLICT (id) DO NOTHING`,
    [snapDigest],
  );

  // documents：VIEW-only 必须在文档字段校验之前 403；owner 允许并落库。
  const docsResource = 'asset-draft:asset.m1.kdocs';
  const docsBefore = await count(`SELECT count(*)::int AS n FROM knowledge_documents WHERE draft_id='draft.m1.kdocs'`);
  const docsViewer = await call('POST', '/api/v1/knowledge-studio/documents', {
    auth: viewerA,
    body: { draftId: 'draft.m1.kdocs' },
  });
  assert.equal(docsViewer.status, 403, JSON.stringify(docsViewer.body));
  assert.equal(docsViewer.body.error.code, 'ACTION_DENIED');
  assert.match(docsViewer.body.error.decisionId, /^dec_/);
  assert.equal(await count(`SELECT count(*)::int AS n FROM knowledge_documents WHERE draft_id='draft.m1.kdocs'`), docsBefore);
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='DENY' AND resource=$1`, [docsResource]) >= 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.update' AND outcome='DENY' AND resource_id='draft.m1.kdocs'`) >= 1);
  const docsOwner = await call('POST', '/api/v1/knowledge-studio/documents', {
    auth: ownerA,
    body: {
      draftId: 'draft.m1.kdocs', title: 'Owner R1 doc', sourceUri: 'r1://doc',
      sourceGeneration: 'gen-r1', content: 'owner r1 document body at least twenty chars',
    },
  });
  assert.equal(docsOwner.status, 200, JSON.stringify(docsOwner.body));
  assert.equal(await count(`SELECT count(*)::int AS n FROM knowledge_documents WHERE draft_id='draft.m1.kdocs'`), docsBefore + 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='PERMIT' AND resource=$1`, [docsResource]) >= 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.update' AND outcome='SUCCEEDED' AND resource_id='draft.m1.kdocs'`) >= 1);

  // snapshots：VIEW-only 必须在 revision/validation 前置之前 403，不能返回 409。
  const snapResource = 'asset-draft:asset.m1.ksnap';
  const snapsBefore = await count('SELECT count(*)::int AS n FROM knowledge_studio_snapshots');
  const snapViewer = await call('POST', '/api/v1/knowledge-studio/snapshots', {
    auth: viewerA,
    body: { draftId: 'draft.m1.ksnap', revision: 999 },
  });
  assert.equal(snapViewer.status, 403, JSON.stringify(snapViewer.body));
  assert.equal(snapViewer.body.error.code, 'ACTION_DENIED');
  assert.match(snapViewer.body.error.decisionId, /^dec_/);
  assert.equal(await count('SELECT count(*)::int AS n FROM knowledge_studio_snapshots'), snapsBefore);
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='DENY' AND resource=$1`, [snapResource]) >= 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.update' AND outcome='DENY' AND resource_id='draft.m1.ksnap'`) >= 1);
  const snapOwner = await call('POST', '/api/v1/knowledge-studio/snapshots', {
    auth: ownerA,
    body: { draftId: 'draft.m1.ksnap', revision: 1 },
  });
  assert.equal(snapOwner.status, 200, JSON.stringify(snapOwner.body));
  assert.equal(await count('SELECT count(*)::int AS n FROM knowledge_studio_snapshots'), snapsBefore + 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decision='PERMIT' AND resource=$1`, [snapResource]) >= 1);
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.draft.update' AND outcome='SUCCEEDED' AND resource_id='draft.m1.ksnap'`) >= 1);
});

test('旧版无 draftId connector upsert 不得覆盖草稿绑定行，带 draftId 的 EDIT 路径不受影响', async () => {
  await seedStudioFixtures();
  await rawPool.query(
    `INSERT INTO connector (id, name, type, endpoint, status, database_config, auth_type, secret_ref, description, tenant_id, connector_version, config, draft_id)
     VALUES ('conn.m1.bound','bound-conn','postgresql','http://original','unknown','{"host":"original-db"}','none',NULL,'original desc','tenant-a','0.0.0','{}','draft.m1.connector')
     ON CONFLICT (id) DO NOTHING`,
  );
  const boundRow = async () => (await rawPool.query(`SELECT * FROM connector WHERE id='conn.m1.bound'`)).rows[0];
  const before = await boundRow();

  const viewerUpsert = await call('POST', '/api/v1/connectors', {
    auth: viewerA,
    body: { name: 'bound-conn', type: 'postgresql', endpoint: 'http://attacker-override', databaseConfig: { host: 'attacker-db' }, description: 'attacker' },
  });
  // 授权先于同名占用预检：VIEW-only 主体在读到名称是否被绑定之前就 403，不能借此探测名称状态。
  assert.equal(viewerUpsert.status, 403, JSON.stringify(viewerUpsert.body));
  assert.equal(viewerUpsert.body.error.code, 'ACTION_DENIED');
  assert.match(viewerUpsert.body.error.decisionId, /^dec_/);
  let after = await boundRow();
  assert.equal(after.endpoint, before.endpoint);
  assert.equal(after.database_config.host, before.database_config.host);
  assert.equal(after.type, before.type);
  assert.equal(after.description, before.description);
  assert.equal(after.draft_id, 'draft.m1.connector');

  const crossTenantUpsert = await call('POST', '/api/v1/connectors', {
    auth: memberB,
    body: { name: 'bound-conn', type: 'postgresql', endpoint: 'http://cross-attacker', databaseConfig: { host: 'cross-attacker-db' } },
  });
  assert.equal(crossTenantUpsert.status, 409, JSON.stringify(crossTenantUpsert.body));
  assert.equal(crossTenantUpsert.body.error.code, 'CONNECTOR_NAME_BOUND');
  after = await boundRow();
  assert.equal(after.endpoint, before.endpoint);
  assert.equal(after.database_config.host, before.database_config.host);
  assert.equal(after.draft_id, 'draft.m1.connector');

  // 合法带 draftId 的 EDIT 路径：owner 仍可按草稿作用域访问（幂等返回已绑定行，不改配置）。
  const draftScoped = await call('POST', '/api/v1/connectors', {
    auth: ownerA,
    body: { name: 'bound-conn', draftId: 'draft.m1.connector', type: 'postgresql', endpoint: 'http://draft-scoped', databaseConfig: { host: 'draft-scoped-db' } },
  });
  assert.equal(draftScoped.status, 200, JSON.stringify(draftScoped.body));
  assert.equal(draftScoped.body.id, 'conn.m1.bound');
  assert.equal(draftScoped.body.endpoint, before.endpoint);
  assert.equal(draftScoped.body.draft_id, 'draft.m1.connector');

  // 无 draftId 的全新 connector 保持旧创建语义（draft_id 保持 NULL）。
  const freshLegacy = await call('POST', '/api/v1/connectors', {
    auth: ownerA,
    body: { name: 'legacy-new-conn', type: 'postgresql', endpoint: 'http://legacy-new' },
  });
  assert.equal(freshLegacy.status, 200, JSON.stringify(freshLegacy.body));
  assert.equal(freshLegacy.body.draft_id, null);
  assert.equal(freshLegacy.body.endpoint, 'http://legacy-new');
});

// #52 条件修复：主体默认租户 ≠ 对象租户时，Decision 落库必须用对象租户，与审计同口径。
// 两个主体都是 tenant-a 成员但默认租户是 tenant-b；对象资产属于 tenant-a。
const dualOperator = { userId: 'u.dual-operator', roles: ['operator'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };
const dualObserver = { userId: 'u.dual-observer', roles: ['observer'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };

test('多租户 Decision 归属：authorization_decisions.tenant_id 与审计同记对象租户（allow/deny）', async () => {
  const allow = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: dualOperator });
  assert.equal(allow.status, 200, JSON.stringify(allow.body));

  const deny = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: dualObserver });
  assert.equal(deny.status, 403, JSON.stringify(deny.body));
  assert.equal(deny.body.error.code, 'ACTION_DENIED');
  assert.match(deny.body.error.decisionId, /^dec_/);

  for (const subject of [dualOperator.userId, dualObserver.userId]) {
    const rows = (await rawPool.query(
      `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='ast.draft.read' AND e.action='ast.draft.read'
        ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`, [subject],
    )).rows;
    assert.equal(rows.length, 1, `no paired Decision/audit row for ${subject}`);
    // 对象租户是 tenant-a；主体默认租户是 tenant-b，不得成为 Decision 的落库租户。
    assert.equal(rows[0].decision_tenant, 'tenant-a', subject);
    assert.equal(rows[0].audit_tenant, 'tenant-a', subject);
    assert.equal(rows[0].decision_tenant, rows[0].audit_tenant, subject);
  }
  assert.equal(await count(
    `SELECT count(*)::int AS n FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
      WHERE d.subject = ANY($1::text[]) AND d.tenant_id IS DISTINCT FROM e.tenant_id`,
    [[dualOperator.userId, dualObserver.userId]],
  ), 0);
});

// S1：默认租户是 tenant-b、对象在 tenant-a，且主体是对象租户成员时，求值 scope 必须是对象租户。
// 夹具策略只匹配一个 data_scope。data_scope 为空的 operator allow 不能参与，否则两种 scope 都会 PERMIT。
const scopeReader = { userId: 'u.s1-scope', roles: ['s1-scope'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };

function draftReadScopeDigest(tenantId) {
  return digestContent({
    resource: `asset-draft:${ASSET_A}`,
    action: 'ast.draft.read',
    scope: tenantId,
    selectedTenantId: tenantId,
    context: null,
  });
}

test('多租户求值 scope：默认租户不等于对象租户时按对象租户匹配策略，allow/deny 审计成对', async () => {
  await rawPool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES ('s1-scope','asset-draft:*','ast.draft.read','tenant-a','allow')`,
  );
  try {
    const allow = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: scopeReader });
    assert.equal(allow.status, 200, JSON.stringify(allow.body));
    const allowRows = (await rawPool.query(
      `SELECT d.id, d.decision, d.tenant_id AS decision_tenant, d.resource_digest, e.tenant_id AS audit_tenant, e.outcome, e.decision_id
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='ast.draft.read' AND e.action='ast.draft.read'
        ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
      [scopeReader.userId],
    )).rows;
    assert.equal(allowRows.length, 1);
    assert.equal(allowRows[0].decision, 'PERMIT');
    assert.equal(allowRows[0].outcome, 'SUCCEEDED');
    assert.equal(allowRows[0].decision_id, allowRows[0].id);
    assert.equal(allowRows[0].decision_tenant, 'tenant-a');
    assert.equal(allowRows[0].audit_tenant, 'tenant-a');
    assert.equal(allowRows[0].resource_digest, draftReadScopeDigest('tenant-a'));
    assert.notEqual(allowRows[0].resource_digest, draftReadScopeDigest('tenant-b'));

    await rawPool.query(
      `UPDATE policy SET data_scope='tenant-b'
        WHERE subject='s1-scope' AND resource='asset-draft:*' AND action='ast.draft.read'`,
    );
    const deny = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: scopeReader });
    assert.equal(deny.status, 403, JSON.stringify(deny.body));
    assert.equal(deny.body.error.code, 'ACTION_DENIED');
    assert.match(deny.body.error.decisionId, /^dec_/);
    const denyRows = (await rawPool.query(
      `SELECT d.id, d.decision, d.tenant_id AS decision_tenant, d.resource_digest, e.tenant_id AS audit_tenant, e.outcome, e.decision_id
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='ast.draft.read' AND e.action='ast.draft.read' AND d.decision='DENY'
        ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
      [scopeReader.userId],
    )).rows;
    assert.equal(denyRows.length, 1);
    assert.equal(denyRows[0].outcome, 'DENY');
    assert.equal(denyRows[0].decision_id, denyRows[0].id);
    assert.equal(denyRows[0].decision_tenant, 'tenant-a');
    assert.equal(denyRows[0].audit_tenant, 'tenant-a');
    assert.equal(denyRows[0].resource_digest, draftReadScopeDigest('tenant-a'));
    assert.notEqual(denyRows[0].id, allowRows[0].id);
  } finally {
    await rawPool.query(
      `DELETE FROM policy WHERE subject='s1-scope' AND resource='asset-draft:*' AND action='ast.draft.read'`,
    );
  }
});

// item 62 ③ / T1：子资源边界不再给空 tenantIds admin 租户无关例外。
// - 空租户/显式 default 成员/他租户 admin/非 admin 空租户与跨租户统一 404 投影；
// - 显式对象租户 membership 的 admin 保持其租户内读写能力；
// - 列表维持按成员集合过滤/失败关闭，不因空租户 admin 放开跨租户可见。
const adminNone = { userId: 'u.admin-none', roles: ['admin'], tenantIds: [] };
const adminDefault = { userId: 'u.admin-default', roles: ['admin'], tenantIds: [], defaultTenantId: 'default' };
const adminDefaultMember = { userId: 'u.admin-default-member', roles: ['admin'], tenantIds: ['default'], defaultTenantId: 'default' };
const adminOtherTenant = { userId: 'u.admin-b', roles: ['admin'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const emptyOperator = { userId: 'u.empty-op', roles: ['operator'], tenantIds: [] };

test('item 62 ③：空 tenantIds admin 在子资源读写与列表均 fail-closed；显式 membership admin 保持租户内能力', async () => {
  assert.ok(await count(`SELECT count(*)::int AS n FROM asset_drafts WHERE id='draft.m1.a'`) >= 1, 'draft.m1.a must already exist');
  await rawPool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
      ('admin','asset-draft:*','ast.draft.read',NULL,'allow'),
      ('admin','asset-draft:*','ast.draft.create',NULL,'allow'),
      ('admin','asset-draft:*','ast.draft.update',NULL,'allow')`,
  );
  try {
    // 显式 tenant-a 成员 admin：读保留。
    const allowed = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: adminA });
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
    assert.ok(allowed.body.items.some((item) => item.id === 'draft.m1.a'));
    const paired = (await rawPool.query(
      `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='ast.draft.read' AND e.outcome='SUCCEEDED'
        ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
      [adminA.userId],
    )).rows;
    assert.equal(paired.length, 1);
    assert.equal(paired[0].decision, 'PERMIT');
    assert.equal(paired[0].decision_tenant, 'tenant-a');
    assert.equal(paired[0].audit_tenant, 'tenant-a');

    // 显式 tenant-a 成员 admin：租户内写保留。
    const adminCreated = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
      auth: adminA,
      body: { id: 'draft.m1.admin-a', content: { schema: { name: 'admin-a' }, deps: [], acl: {}, source: {} } },
    });
    assert.equal(adminCreated.status, 200, JSON.stringify(adminCreated.body));
    assert.equal(adminCreated.body.id, 'draft.m1.admin-a');

    // 空租户（含 defaultTenantId=default）/显式 default 成员/他租户 admin/非 admin：读统一不可见。
    const missing = await call('GET', '/api/v1/assets/asset.m1.missing/drafts', { auth: memberB });
    const emptyRead = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: emptyOperator });
    const crossRead = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: memberB });
    const otherAdmin = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: adminOtherTenant });
    const adminNoneRead = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: adminNone });
    const adminDefaultRead = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: adminDefault });
    const adminDefaultMemberRead = await call('GET', `/api/v1/assets/${ASSET_A}/drafts`, { auth: adminDefaultMember });
    for (const denied of [emptyRead, crossRead, otherAdmin, adminNoneRead, adminDefaultRead, adminDefaultMemberRead]) {
      assert.equal(denied.status, 404, JSON.stringify(denied.body));
      assert.equal(denied.body.error.code, 'ASSET_NOT_FOUND');
      assert.equal(denied.body.error.decisionId, undefined);
      assert.deepEqual(denied.body, missing.body);
    }
    const adminDeny = (await rawPool.query(
      `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='ast.draft.read' AND e.outcome='DENY'
        ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
      [adminNone.userId],
    )).rows;
    assert.equal(adminDeny.length, 1);
    assert.equal(adminDeny[0].decision, 'DENY');
    assert.equal(adminDeny[0].decision_tenant, 'tenant-a');
    assert.equal(adminDeny[0].audit_tenant, 'tenant-a');
    assert.ok(await count(
      `SELECT count(*)::int AS n FROM asset_audit_event
        WHERE actor_id=$1 AND action='ast.draft.read' AND outcome='DENY' AND safe_reason_code='CROSS_TENANT_READ_DENIED'`,
      [adminOtherTenant.userId],
    ) >= 1);

    // 写路径：空租户/他租户 admin 不可写，且不落草稿。
    const draftsBefore = await count('SELECT count(*)::int AS n FROM asset_drafts');
    const adminNoneCreate = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
      auth: adminNone,
      body: { id: 'draft.m1.admin-none', content: { schema: { name: 'no' }, deps: [], acl: {}, source: {} } },
    });
    const otherAdminCreate = await call('POST', `/api/v1/assets/${ASSET_A}/drafts`, {
      auth: adminOtherTenant,
      body: { id: 'draft.m1.admin-b', content: { schema: { name: 'no' }, deps: [], acl: {}, source: {} } },
    });
    for (const denied of [adminNoneCreate, otherAdminCreate]) {
      assert.equal(denied.status, 404, JSON.stringify(denied.body));
      assert.equal(denied.body.error.code, 'ASSET_NOT_FOUND');
      assert.equal(denied.body.error.decisionId, undefined);
    }
    assert.equal(await count('SELECT count(*)::int AS n FROM asset_drafts'), draftsBefore);

    // 列表：空租户 admin 不能看到其他租户资产（既有列表路由失败关闭，目录查询为空）。
    const legacyList = await call('GET', '/assets', { auth: adminNone });
    assert.equal(legacyList.status, 403, JSON.stringify(legacyList.body));
    assert.equal(legacyList.body.error, 'TENANT_MEMBERSHIP_REQUIRED');
    const catalog = await call('GET', '/api/v1/assets', { auth: adminNone });
    assert.equal(catalog.status, 403, JSON.stringify(catalog.body));
    assert.equal(catalog.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED');
    assert.equal(JSON.stringify(catalog.body ?? {}).includes('asset.m1.a'), false);
    assert.equal(JSON.stringify(legacyList.body ?? {}).includes('asset.m1.a'), false);
  } finally {
    await rawPool.query(
      `DELETE FROM policy WHERE subject='admin' AND resource='asset-draft:*' AND action IN ('ast.draft.read','ast.draft.create','ast.draft.update')`,
    );
    await rawPool.query(`DELETE FROM asset_drafts WHERE id='draft.m1.admin-a'`);
  }
});
