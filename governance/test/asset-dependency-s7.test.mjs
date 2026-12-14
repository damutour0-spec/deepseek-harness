// EAAGP-001 S7（授权依赖图、闭包与只读影响分析）E0 测试。
//   - 依赖边 relationType hard/weak/derived。只含 hard 的环在写入时拒绝，不留行。
//     回路若经过 weak 或 derived，不按 Hard 拒绝；读接口仍可把含 hard 边的路径标成 hard。
//   - 授权闭包只含可见节点；隐藏节点不出现且 partial=true；
//   - depth/edge 预算触发 truncated；
//   - 持久化 Closure 可复读；
//   - 影响分析异步 direct/indirect/runtime，聚合 validationId 与 suggestedAction；
//   - 分析只读（资产/依赖边计数不变）；跨租户读取 404。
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
import { registerDependencyGovernanceRoutes } from '../src/dependencies/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_asset_s7_dependency_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;
const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a', permissions: ['ast.impact.readruntimereference'] };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const encode = (value) => encodeURIComponent(value);

const A = 'asset.s7.a@1.0.0';
const B = 'asset.s7.b@1.0.0';
const C = 'asset.s7.c@1.0.0';
const D = 'asset.s7.d@1.0.0';
const E = 'asset.s7.e@1.0.0';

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

const addEdge = (sourceVersionId, targetVersionId, relationType) =>
  call('POST', '/api/v1/dependencies', { body: { sourceVersionId, targetVersionId, relationType } });

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-asset-s7-${process.pid}`), user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
    VALUES
      ('asset.s7.a','Schema','S7 A','u.owner-a','tenant-a','active','schema'),
      ('asset.s7.b','Tool','S7 B','u.owner-a','tenant-a','active','tool'),
      ('asset.s7.c','Connector','S7 C','u.owner-a','tenant-a','active','connector'),
      ('asset.s7.d','Context','S7 D','u.owner-a','tenant-a','active','context'),
      ('asset.s7.e','Tool','S7 E','u.owner-b','tenant-b','active','tool')`);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
    VALUES
      ('${A}','asset.s7.a','1.0.0','sha256:${'a'.repeat(64)}','{"type":"object"}','[]','{}','passed','u.owner-a'),
      ('${B}','asset.s7.b','1.0.0','sha256:${'b'.repeat(64)}','{}','[]','{}','passed','u.owner-a'),
      ('${C}','asset.s7.c','1.0.0','sha256:${'c'.repeat(64)}','{}','[]','{}','passed','u.owner-a'),
      ('${D}','asset.s7.d','1.0.0','sha256:${'d'.repeat(64)}','{}','[]','{}','passed','u.owner-a'),
      ('${E}','asset.s7.e','1.0.0','sha256:${'e'.repeat(64)}','{}','[]','{}','passed','u.owner-b')`);
  await client.query(`INSERT INTO schema_validations
      (id, tenant_id, subject_version_id, candidate_version_id, usage_direction, mode, validator_version, status, result,
       subject_digest, candidate_digest, import_closure_digest, path_diff, cycles, partial, truncated, validated_subset, skipped_reasons, finished_at)
    VALUES ('sval.s7','tenant-a','${A}','${B}','consumer_reads_producer','backward','jsonschema-validator-v1','COMPLETED','incompatible',
      'sha256:${'a'.repeat(64)}','sha256:${'b'.repeat(64)}','sha256:${'1'.repeat(64)}','[]','[]',false,false,'[]','[]',now())`);
  await client.query("INSERT INTO node (id, name, tenant_id) VALUES ('node.s7','S7 node','tenant-a')");
  await client.query("INSERT INTO runtime_instance (id, node_id, status) VALUES ('ri.s7','node.s7','active')");
  await client.query("INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.s7','S7 Role','tenant-a','active')");
  await client.query("INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest) VALUES ('rp.s7','role.s7','1.0.0','{}','{}','{}','sha256:" + '2'.repeat(64) + "')");
  await client.query("INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ('rp.s7', $1, 'schemas')", [A]);
  await client.query("INSERT INTO build_artifact (id, role_package_id, content_digest) VALUES ('art.s7','rp.s7','sha256:" + '3'.repeat(64) + "')");
  await client.query("INSERT INTO package_release (id, artifact_id, status, content_digest) VALUES ('rel.s7','art.s7','ACTIVE','sha256:" + '4'.repeat(64) + "')");
  await client.query("INSERT INTO runtime_assignments (id, runtime_instance_id, role_id, desired_release_id) VALUES ('asg.s7','ri.s7','role.s7','rel.s7')");
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerDependencyGovernanceRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-asset-s7-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('S7 依赖边：hard/weak/derived，重复幂等；跨租户 target 拒绝', async () => {
  const ba = await addEdge(B, A, 'hard');
  assert.equal(ba.status, 200, JSON.stringify(ba.body));
  assert.equal(ba.body.relationType, 'hard');
  assert.equal(ba.body.cycleWarning.hasCycle, false);
  const cb = await addEdge(C, B, 'weak');
  assert.equal(cb.status, 200, JSON.stringify(cb.body));
  assert.equal(cb.body.relationType, 'weak');
  const dc = await addEdge(D, C, 'derived');
  assert.equal(dc.status, 200, JSON.stringify(dc.body));
  assert.equal(dc.body.relationType, 'derived');

  const replay = await addEdge(B, A, 'hard');
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM asset_dependencies')).rows[0].n, 3);

  const crossTenant = await addEdge(D, E, 'hard');
  assert.equal(crossTenant.status, 404, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.code, 'ASSET_VERSION_NOT_FOUND');
});

test('S7 依赖图：授权闭包节点/边完整、digest 稳定；隐藏节点 partial 且不泄露', async () => {
  const graph = await call('GET', `/api/v1/dependency-graph?rootVersionId=${encode(A)}`);
  assert.equal(graph.status, 200, JSON.stringify(graph.body));
  assert.deepEqual(graph.body.nodes.map((node) => node.versionId).sort(), [A, B, C, D].sort());
  assert.equal(graph.body.edges.length, 3);
  assert.deepEqual(graph.body.edges.map((edge) => edge.relationType).sort(), ['derived', 'hard', 'weak']);
  assert.equal(graph.body.partial, false);
  assert.ok(graph.body.dependencySnapshotDigest.startsWith('sha256:'));

  // 直接写入一条 tenant-a → tenant-b 的隐藏边，验证每一跳授权过滤。
  await rawPool.query(
    `INSERT INTO asset_dependencies (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, required, review_status, dependency_digest, provenance, created_by)
     VALUES ('dep.s7.hidden','tenant-b',$1,$2,'hard',true,'confirmed','sha256:${'9'.repeat(64)}','{}','u.owner-b')`,
    [D, E],
  );
  const filtered = await call('GET', `/api/v1/dependency-graph?rootVersionId=${encode(A)}`);
  assert.equal(filtered.status, 200, JSON.stringify(filtered.body));
  assert.deepEqual(filtered.body.nodes.map((node) => node.versionId).sort(), [A, B, C, D].sort());
  assert.equal(filtered.body.nodes.some((node) => node.versionId === E), false, 'hidden node must not be returned');
  assert.equal(filtered.body.partial, true, 'hidden nodes must mark the graph partial');
});

test('S7 预算：maxEdges 截断显式 truncated；持久化 Closure 可复读', async () => {
  const truncated = await call('POST', '/api/v1/dependency-graph', {
    body: { rootVersionId: A, maxEdges: 2, depth: 12, maxNodes: 100 },
  });
  assert.equal(truncated.status, 200, JSON.stringify(truncated.body));
  assert.equal(truncated.body.truncated, true);
  assert.ok(truncated.body.truncationReasons.includes('EDGE_LIMIT'));

  const persisted = await call('POST', '/api/v1/dependency-graph', { body: { rootVersionId: A, maxEdges: 100, maxNodes: 100, depth: 12 } });
  assert.equal(persisted.status, 200, JSON.stringify(persisted.body));
  assert.equal(persisted.body.persisted, true);
  assert.ok(persisted.body.closureSnapshotId.startsWith('dcs_'));
  assert.ok(persisted.body.closureDigest.startsWith('sha256:'));
  const reread = await call('GET', `/api/v1/dependency-closures/${encode(persisted.body.closureSnapshotId)}`);
  assert.equal(reread.status, 200, JSON.stringify(reread.body));
  assert.equal(reread.body.closureSnapshotId, persisted.body.closureSnapshotId);
  assert.deepEqual(reread.body.nodes.map((node) => node.versionId).sort(), [A, B, C, D].sort());
});

test('S7 环检测：经过 weak/derived 的回路不是 Hard 环，读接口仍标出含 hard 边的路径', async () => {
  const closing = await addEdge(A, D, 'hard');
  assert.equal(closing.status, 200, JSON.stringify(closing.body));
  // 回路是 A→D hard、D→C derived、C→B weak、B→A hard。Weak 与 Derived 不计入 Hard 环，所以写入保留且不返回 cycleWarning。
  assert.equal(closing.body.cycleWarning.hasCycle, false);
  const stored = await rawPool.query(
    `SELECT count(*)::int AS n FROM asset_dependencies WHERE source_version_id=$1 AND target_version_id=$2 AND relation_type='hard'`,
    [A, D],
  );
  assert.equal(stored.rows[0].n, 1);

  const detection = await call('GET', `/api/v1/dependency-graph/cycle-detection?rootVersionId=${encode(A)}`);
  assert.equal(detection.status, 200, JSON.stringify(detection.body));
  assert.equal(detection.body.hasCycle, true);
  assert.equal(detection.body.cycleType, 'hard');
  assert.equal(detection.body.cyclePath[0], A);
  assert.equal(detection.body.cyclePath[detection.body.cyclePath.length - 1], A);
  assert.ok(detection.body.cyclePath.includes(B) && detection.body.cyclePath.includes(C) && detection.body.cyclePath.includes(D));

  // 清理成环边，避免影响后续“root → 直接消费者”的影响分析方向。
  await rawPool.query('DELETE FROM asset_dependencies WHERE source_version_id=$1 AND target_version_id=$2', [A, D]);
});

test('S7 影响分析：direct/indirect/runtime、兼容证据与建议；只读无副作用', async () => {
  const beforeAssets = (await rawPool.query('SELECT count(*)::int AS n FROM asset_version')).rows[0].n;
  const beforeEdges = (await rawPool.query('SELECT count(*)::int AS n FROM asset_dependencies')).rows[0].n;
  const created = await call('POST', '/api/v1/impact-analyses', { body: { rootVersionId: A, depth: 6 } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.status, 'PENDING');
  assert.ok(created.body.analysisId.startsWith('impact_'));

  let analysis = created.body;
  for (let attempt = 0; attempt < 80 && ['PENDING', 'RUNNING'].includes(analysis.status); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const polled = await call('GET', `/api/v1/impact-analyses/${encode(created.body.analysisId)}`);
    assert.equal(polled.status, 200, JSON.stringify(polled.body));
    analysis = polled.body;
  }
  assert.equal(analysis.status, 'COMPLETED', JSON.stringify(analysis));
  assert.equal(analysis.progress, 100);
  assert.ok(analysis.dependencySnapshotDigest.startsWith('sha256:'));
  assert.equal(analysis.safeToProceed, false, 'incompatible dependent must make analysis unsafe');

  const toolB = analysis.affectedAssets.find((asset) => asset.assetId === B);
  assert.ok(toolB, JSON.stringify(analysis.affectedAssets));
  assert.equal(toolB.directness, 'direct');
  assert.equal(toolB.compatibility, 'INCOMPATIBLE');
  assert.equal(toolB.validationId, 'sval.s7');
  assert.equal(toolB.suggestedAction, 'suggestReevaluate');
  const connectorC = analysis.affectedAssets.find((asset) => asset.assetId === C);
  assert.equal(connectorC.directness, 'indirect');
  assert.equal(connectorC.compatibility, 'UNKNOWN');
  assert.equal(connectorC.suggestedAction, 'review');

  const assignment = analysis.items.find((item) => item.affectedType === 'assignment' && item.affectedId === 'asg.s7');
  assert.ok(assignment, JSON.stringify(analysis.items.map((item) => `${item.affectedType}:${item.affectedId}`)));
  assert.equal(assignment.directness, 'runtime');
  const withoutRuntime = await call('GET', `/api/v1/impact-analyses/${encode(created.body.analysisId)}`, {
    auth: { ...ownerA, permissions: [] },
  });
  assert.equal(withoutRuntime.status, 200, JSON.stringify(withoutRuntime.body));
  assert.equal(withoutRuntime.body.items.some((item) => item.directness === 'runtime'), false);
  assert.ok(withoutRuntime.body.affectedAssets.some((asset) => asset.assetId === B));
  assert.ok(analysis.items.some((item) => item.affectedType === 'role_package' && item.affectedId === 'rp.s7'));
  assert.ok(analysis.suggestions.some((item) => item.assetId === B && item.suggestion === 'suggestReevaluate'));

  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM asset_version')).rows[0].n, beforeAssets, 'analysis must not create versions');
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM asset_dependencies')).rows[0].n, beforeEdges, 'analysis must not modify dependencies');

  const denied = await call('GET', `/api/v1/impact-analyses/${encode(created.body.analysisId)}`, { auth: memberB });
  assert.equal(denied.status, 404, JSON.stringify(denied.body));
  assert.equal(denied.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
});
