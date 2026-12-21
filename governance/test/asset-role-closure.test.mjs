// EAAGP-001 resolveRoleClosure 生产端（POST /api/v1/asset-versions/batch-consume-check）E0 测试。
// 不覆盖 002 C 冻结 / RolePackage 写入；只验证 001 生产函数与 HTTP 契约字段、失败码、
// 以及既有 POST /api/v1/dependency-graph 形状不被改坏。
//
// RS-4：闭包只解析依赖与持久化快照；ast.version.consume 许可由 SEC PEP/PDP 逐根决定。
// 本文件在真实 PostgreSQL 上验证：真实 Decision 落 authorization_decisions、PDP DENY 来自
// PEP 而非解析器本地过滤、5 字段 Principal 投影／伪造 decisionId／aclDecision 投影／
// 缺 obligations 的 Decision 不进入 PEP、跨租户与租户绑定失败。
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
import {
  ROLE_CLOSURE_ALGORITHM_VERSION,
  ROLE_CLOSURE_HTTP_PATH,
  ROLE_CLOSURE_REQUEST_SCHEMA_VERSION,
  ROLE_CLOSURE_RESPONSE_SCHEMA_VERSION,
  ROLE_CLOSURE_SCHEMA_VERSION,
  closureSnapshotIdOf,
  computeDependencyDigest,
  resolveRoleClosure,
} from '../src/dependencies/role-closure-service.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_asset_role_closure_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;
const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
// 有租户成员资格但没有任何 ast.version.consume policy 的主体：PDP 必须拒绝。
const noConsumeA = { userId: 'u.no-consume-a', roles: ['observer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

const A = 'asset.rc.a@1.0.0';
const B = 'asset.rc.b@1.0.0';
const C = 'asset.rc.c@1.0.0';
const D = 'asset.rc.d@1.0.0';
const E = 'asset.rc.e@1.0.0';
const X = 'asset.rc.x@1.0.0';
const Y = 'asset.rc.y@1.0.0';
const Z = 'asset.rc.z@1.0.0';
const F = 'asset.rc.f@1.0.0';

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

function closureBody(overrides = {}) {
  return {
    schemaVersion: ROLE_CLOSURE_REQUEST_SCHEMA_VERSION,
    versionIds: [A],
    knowledgeSnapshotIds: [],
    consumerContext: { rolePackageId: 'rp.rc.001', purpose: 'role_package_create' },
    requestId: 'req_rc_001',
    ...overrides,
  };
}

const count = async (sql, params = []) => (await rawPool.query(sql, params)).rows[0].n;

function fullDecision(overrides = {}) {
  return {
    schemaVersion: 'decision-v1',
    effect: 'PERMIT',
    reasonCode: 'EXPLICIT_ALLOW',
    decisionId: 'dec_forged_caller_001',
    policyVersion: 'pol_forged_0000000000000000',
    policyDigest: 'sha256:' + '9'.repeat(64),
    evaluatedAt: new Date().toISOString(),
    resourceDigest: 'sha256:' + '8'.repeat(64),
    requestHash: 'sha256:' + '7'.repeat(64),
    cacheKey: null,
    cacheExpiresAt: null,
    obligations: {
      approvalRequired: false,
      onlineRequired: false,
      leaseRequired: false,
      mfaRequired: false,
      auditProfile: 'metadata',
      redactionProfile: 'none',
    },
    ...overrides,
  };
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-asset-rc-${process.pid}`), user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  // RS-4 夹具：只给 operator 同租户 consume 许可；observer 无许可（PDP 默认拒绝）。
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','asset-version:*','ast.version.consume',NULL,'allow')`);
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
    VALUES
      ('asset.rc.a','Schema','RC A','u.owner-a','tenant-a','active','schema'),
      ('asset.rc.b','Tool','RC B','u.owner-a','tenant-a','active','tool'),
      ('asset.rc.c','Schema','RC C','u.owner-a','tenant-a','active','schema'),
      ('asset.rc.d','Tool','RC D','u.owner-a','tenant-a','active','tool'),
      ('asset.rc.e','Tool','RC E','u.owner-a','tenant-a','active','tool'),
      ('asset.rc.x','Tool','RC X','u.owner-b','tenant-b','active','tool'),
      ('asset.rc.y','Schema','RC Y','u.owner-a','tenant-a','active','schema'),
      ('asset.rc.z','Schema','RC Z','u.owner-a','tenant-a','active','schema'),
      ('asset.rc.f','Schema','RC F','u.owner-a','tenant-a','active','schema')`);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status)
    VALUES
      ('${A}','asset.rc.a','1.0.0','sha256:${'a'.repeat(64)}','{}','[]','{}','passed','u.owner-a','ACTIVE'),
      ('${B}','asset.rc.b','1.0.0','sha256:${'b'.repeat(64)}','{}','[]','{}','passed','u.owner-a','ACTIVE'),
      ('${C}','asset.rc.c','1.0.0','sha256:${'c'.repeat(64)}','{}','[]','{}','passed','u.owner-a','ACTIVE'),
      ('${D}','asset.rc.d','1.0.0','sha256:${'d'.repeat(64)}','{}','[]','{}','passed','u.owner-a','ACTIVE'),
      ('${E}','asset.rc.e','1.0.0','sha256:${'e'.repeat(64)}','{}','[]','{}','passed','u.owner-a','DEPRECATED'),
      ('${X}','asset.rc.x','1.0.0','sha256:${'x'.repeat(64)}','{}','[]','{}','passed','u.owner-b','ACTIVE'),
      ('${Y}','asset.rc.y','1.0.0','sha256:${'y'.repeat(64)}','{}','[]','{}','failed','u.owner-a','ACTIVE'),
      ('${Z}','asset.rc.z','1.0.0','sha256:${'z'.repeat(64)}','{}','[]','{}','passed','u.owner-a','ACTIVE'),
      ('${F}','asset.rc.f','1.0.0','sha256:${'f'.repeat(64)}','{}','[]','{}','passed','u.owner-a','ACTIVE')`);
  for (const [id, version] of [['sval.rc.a', A], ['sval.rc.b', B], ['sval.rc.c', C], ['sval.rc.d', D], ['sval.rc.x', X], ['sval.rc.z', Z]]) {
    const tenant = version === X ? 'tenant-b' : 'tenant-a';
    await client.query(
      `INSERT INTO schema_validations
        (id, tenant_id, subject_version_id, candidate_version_id, usage_direction, mode, validator_version, status, result,
         subject_digest, candidate_digest, import_closure_digest, path_diff, cycles, partial, truncated, validated_subset, skipped_reasons, finished_at)
       VALUES ($1,$2,$3,$3,'consumer_reads_producer','backward','jsonschema-validator-v1','COMPLETED','compatible',
        'sha256:${'a'.repeat(64)}','sha256:${'a'.repeat(64)}','sha256:${'1'.repeat(64)}','[]','[]',false,false,'[]','[]',now())`,
      [id, tenant, version],
    );
  }
  await client.query(
    `INSERT INTO asset_dependencies
      (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, required, review_status, dependency_digest, provenance, created_by)
     VALUES
      ('dep.rc.ab','tenant-a',$1,$2,'hard',true,'accepted','sha256:${'2'.repeat(64)}','{}','u.owner-a'),
      ('dep.rc.cd','tenant-a',$3,$4,'hard',true,'accepted','sha256:${'2'.repeat(64)}','{}','u.owner-a'),
      ('dep.rc.dc','tenant-a',$4,$3,'hard',true,'accepted','sha256:${'2'.repeat(64)}','{}','u.owner-a')`,
    [A, B, C, D],
  );
  await client.query(
    `INSERT INTO share_grant
      (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, actions, expires_at, created_by)
     VALUES ('sg.rc.x','tenant-b',$1,'asset.rc.x','tenant-b','tenant-a','["ast.version.read"]'::jsonb, now() + interval '1 day','u.owner-b')`,
    [X],
  );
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
  try { rmSync(join(HERE, `../.pgdata-test-asset-rc-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* ignore */ }
});

test('resolveRoleClosure 已导出为可调用生产函数', () => {
  assert.equal(typeof resolveRoleClosure, 'function');
  assert.match(ROLE_CLOSURE_HTTP_PATH, /\/api\/v1\/asset-versions\/batch-consume-check$/);
});

test('成功：精确根版本返回契约字段、digest 可复算、快照可回查；dependency-graph 形状不变', async () => {
  const response = await call('POST', ROLE_CLOSURE_HTTP_PATH, { body: closureBody() });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const body = response.body;
  assert.equal(body.schemaVersion, ROLE_CLOSURE_RESPONSE_SCHEMA_VERSION);
  assert.equal(body.allowed, true);
  assert.equal(body.requestId, 'req_rc_001');
  const snapshot = body.closureSnapshot;
  assert.equal(snapshot.closureSchemaVersion, ROLE_CLOSURE_SCHEMA_VERSION);
  assert.equal(snapshot.algorithmVersion, ROLE_CLOSURE_ALGORITHM_VERSION);
  assert.deepEqual(snapshot.rootVersionIds, [A]);
  assert.equal(snapshot.ownerVersionId, A);
  assert.equal(snapshot.partial, false);
  assert.equal(snapshot.truncated, false);
  assert.deepEqual(snapshot.nodes.map((node) => node.versionId).sort(), [A, B].sort());
  assert.ok(snapshot.edges.some((edge) => edge.sourceVersionId === A && edge.targetVersionId === B && edge.relationType === 'hard'));
  for (const node of snapshot.nodes) {
    assert.ok(node.contentDigest);
    assert.ok(node.canonicalKind);
    assert.equal(node.lifecycleStatus, 'ACTIVE');
    assert.equal(node.ownerTenantId, 'tenant-a');
  }
  const recomputed = computeDependencyDigest({
    nodes: snapshot.nodes,
    edges: snapshot.edges,
    knowledgeSnapshots: snapshot.knowledgeSnapshots,
    compatibilityResults: snapshot.compatibilityResults,
    aclDecisions: snapshot.aclDecisions,
    algorithmVersion: snapshot.algorithmVersion,
  });
  assert.equal(snapshot.dependencyDigest, recomputed);
  assert.equal(snapshot.closureSnapshotId, closureSnapshotIdOf(recomputed));
  assert.match(snapshot.closureSnapshotId, /^dcs_[0-9a-f]{16}$/);
  assert.equal(body.consumeDecisions.length, 1);
  assert.equal(body.consumeDecisions[0].versionId, A);
  assert.equal(body.consumeDecisions[0].effect, 'PERMIT');
  // RS-4：许可来自真实 SEC PDP Decision，而不是本地 guard。
  assert.match(body.consumeDecisions[0].decisionId, /^dec_[0-9a-f-]{36}$/);
  assert.match(body.consumeDecisions[0].policyVersion, /^pol_[0-9a-f]{16}$/);
  assert.notEqual(body.consumeDecisions[0].policyVersion, 'asset-local-scope-guard-v1');
  assert.match(body.consumeDecisions[0].policyDigest, /^sha256:[0-9a-f]{64}$/);
  const consumeDecisionRow = (await rawPool.query('SELECT * FROM authorization_decisions WHERE id=$1', [body.consumeDecisions[0].decisionId])).rows[0];
  assert.ok(consumeDecisionRow, 'consume decision must be persisted in authorization_decisions');
  assert.equal(consumeDecisionRow.action, 'ast.version.consume');
  assert.equal(consumeDecisionRow.resource, `asset-version:${A}`);
  assert.equal(consumeDecisionRow.decision, 'PERMIT');
  assert.equal(consumeDecisionRow.subject, 'u.owner-a');
  assert.equal(consumeDecisionRow.tenant_id, 'tenant-a');
  assert.equal(consumeDecisionRow.policy_version, body.consumeDecisions[0].policyVersion);
  assert.equal(consumeDecisionRow.reason, body.consumeDecisions[0].reasonCode);
  assert.ok(consumeDecisionRow.obligations, 'Decision obligations must be stored');
  assert.equal(consumeDecisionRow.environment?.routeId, 'asset.closure.consume');
  assert.match(consumeDecisionRow.request_hash, /^sha256:[0-9a-f]{64}$/);
  // 成功审计与真实 Decision 配对，不再落 dec_local_none／本地 guard policyVersion。
  const successAudit = (await rawPool.query(
    `SELECT * FROM asset_audit_event
      WHERE resource_type='role_closure' AND resource_id=$1 AND outcome='SUCCEEDED'
      ORDER BY sequence DESC LIMIT 1`,
    [snapshot.closureSnapshotId],
  )).rows[0];
  assert.ok(successAudit, 'role closure success audit must exist');
  assert.equal(successAudit.action, 'ast.version.consume');
  assert.equal(successAudit.safe_reason_code, 'ROLE_CLOSURE_RESOLVED');
  assert.equal(successAudit.decision_id, body.consumeDecisions[0].decisionId);
  assert.equal(successAudit.policy_version, body.consumeDecisions[0].policyVersion);
  assert.equal(successAudit.policy_digest, body.consumeDecisions[0].policyDigest);
  assert.notEqual(successAudit.policy_version, 'asset-local-scope-guard-v1');
  // aclDecisions 是真实 Decision 的 5 字段投影，不是本地守卫许可。
  assert.deepEqual(snapshot.aclDecisions, [{
    versionId: A,
    action: 'ast.version.consume',
    effect: 'PERMIT',
    reasonCode: body.consumeDecisions[0].reasonCode,
    decisionId: body.consumeDecisions[0].decisionId,
  }]);

  const stored = await call('GET', `/api/v1/asset-closure-snapshots/${snapshot.closureSnapshotId}`);
  assert.equal(stored.status, 200, JSON.stringify(stored.body));
  assert.equal(stored.body.closureSnapshot.dependencyDigest, snapshot.dependencyDigest);
  assert.deepEqual(stored.body.closureSnapshot.rootVersionIds, [A]);
  assert.equal(stored.body.closureSnapshot.ownerVersionId, A);

  const graph = await call('POST', '/api/v1/dependency-graph', { body: { rootVersionId: A, persist: false } });
  assert.equal(graph.status, 200, JSON.stringify(graph.body));
  assert.equal(graph.body.rootVersionId, A);
  assert.equal(typeof graph.body.dependencySnapshotDigest, 'string');
  assert.equal(graph.body.persisted, false);
});

test('失败：latest 被拒绝；缺根；自报 digest 不一致；deprecated；硬环；评估无效', async () => {
  const latest = await call('POST', ROLE_CLOSURE_HTTP_PATH, { body: closureBody({ versionIds: ['asset.rc.a@latest'], requestId: 'req_rc_latest' }) });
  assert.equal(latest.status, 422, JSON.stringify(latest.body));
  assert.equal(latest.body.error.code, 'EXACT_VERSION_REQUIRED');

  const missing = await call('POST', ROLE_CLOSURE_HTTP_PATH, { body: closureBody({ versionIds: ['asset.rc.missing@1.0.0'], requestId: 'req_rc_missing' }) });
  assert.equal(missing.status, 422, JSON.stringify(missing.body));
  assert.equal(missing.body.error.code, 'CLOSURE_MISSING_TARGET');

  const mismatch = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    body: closureBody({ requestId: 'req_rc_mismatch', dependencyDigest: 'sha256:' + '0'.repeat(64) }),
  });
  assert.equal(mismatch.status, 409, JSON.stringify(mismatch.body));
  assert.equal(mismatch.body.error.code, 'CLOSURE_MISMATCH');

  const deprecated = await call('POST', ROLE_CLOSURE_HTTP_PATH, { body: closureBody({ versionIds: [E], requestId: 'req_rc_deprecated' }) });
  assert.equal(deprecated.status, 422, JSON.stringify(deprecated.body));
  assert.equal(deprecated.body.error.code, 'DEPRECATED_VERSION');

  const cycle = await call('POST', ROLE_CLOSURE_HTTP_PATH, { body: closureBody({ versionIds: [C], requestId: 'req_rc_cycle' }) });
  assert.equal(cycle.status, 422, JSON.stringify(cycle.body));
  assert.equal(cycle.body.error.code, 'CLOSURE_CYCLE');

  const invalid = await call('POST', ROLE_CLOSURE_HTTP_PATH, { body: closureBody({ versionIds: [Y], requestId: 'req_rc_eval' }) });
  assert.equal(invalid.status, 422, JSON.stringify(invalid.body));
  assert.equal(invalid.body.error.code, 'EVALUATION_INVALID');
});

test('失败：跨租户根版本 consume 返回 403 CONSUME_DENIED；未知 schemaVersion 422', async () => {
  const sameTenant = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: memberB,
    body: closureBody({ versionIds: [X], requestId: 'req_rc_same', consumerContext: { rolePackageId: 'rp.rc.b', purpose: 'role_package_create' } }),
  });
  assert.equal(sameTenant.status, 200, JSON.stringify(sameTenant.body));
  assert.equal(sameTenant.body.consumeDecisions[0].effect, 'PERMIT');
  const sameTenantDecision = (await rawPool.query('SELECT * FROM authorization_decisions WHERE id=$1', [sameTenant.body.consumeDecisions[0].decisionId])).rows[0];
  assert.equal(sameTenantDecision.decision, 'PERMIT');
  assert.equal(sameTenantDecision.tenant_id, 'tenant-b');

  const beforeDecisions = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const beforeClosures = await count('SELECT count(*)::int AS n FROM dependency_closures');
  const cross = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: ownerA,
    body: closureBody({ versionIds: [X], requestId: 'req_rc_cross', consumerContext: { rolePackageId: 'rp.rc.cross', purpose: 'role_package_create' } }),
  });
  assert.equal(cross.status, 403, JSON.stringify(cross.body));
  assert.equal(cross.body.error.code, 'CONSUME_DENIED');
  // RS-4：跨租户 consume 由 PEP 租户绑定拒绝（H-SEC-02），不把跨租户 root 送进 PDP。
  assert.equal(cross.body.error.details.failedVersionId, X);
  assert.equal(cross.body.error.details.reasonCode, 'CROSS_TENANT_CONSUME_NOT_SHAREABLE');
  assert.equal(cross.body.error.details.source, 'pep-tenant-binding');
  assert.equal(cross.body.error.details.effect, 'DENY');
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions);
  assert.equal(await count('SELECT count(*)::int AS n FROM dependency_closures'), beforeClosures);

  // 租户绑定失败：自报 tenantId 不属于认证上下文成员集合。
  const tenantBinding = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: ownerA,
    body: closureBody({ versionIds: [A], tenantId: 'tenant-b', requestId: 'req_rc_tenant_binding' }),
  });
  assert.equal(tenantBinding.status, 403, JSON.stringify(tenantBinding.body));
  assert.equal(tenantBinding.body.error.code, 'TENANT_ACCESS_DENIED');
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions);
  assert.equal(await count('SELECT count(*)::int AS n FROM dependency_closures'), beforeClosures);

  const schema = await call('POST', ROLE_CLOSURE_HTTP_PATH, { body: closureBody({ schemaVersion: 'role-closure-request-v0', requestId: 'req_rc_schema' }) });
  assert.equal(schema.status, 422, JSON.stringify(schema.body));
  assert.equal(schema.body.error.code, 'CLOSURE_SCHEMA_UNSUPPORTED');
});

test('成功：两个根时 rootVersionIds 含这两个根，不把 ownerVersionId 静默写成第一个；与单根兼容', async () => {
  const response = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    body: closureBody({ versionIds: [A, Z], requestId: 'req_rc_two_roots' }),
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const snapshot = response.body.closureSnapshot;
  assert.deepEqual(snapshot.rootVersionIds, [A, Z]);
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot, 'ownerVersionId'), false);
  assert.notEqual(snapshot.rootVersionIds[0] === A && snapshot.rootVersionIds.length === 1, true);
  assert.deepEqual(snapshot.nodes.map((node) => node.versionId).sort(), [A, B, Z].sort());
  assert.ok(snapshot.nodes.every((node) => !Object.prototype.hasOwnProperty.call(node, '__roleClosureRootIndex')));
  assert.deepEqual(response.body.consumeDecisions.map((item) => item.versionId), [A, Z]);
  assert.ok(response.body.consumeDecisions.every((item) => item.effect === 'PERMIT'));
  const recomputed = computeDependencyDigest({
    nodes: snapshot.nodes,
    edges: snapshot.edges,
    knowledgeSnapshots: snapshot.knowledgeSnapshots,
    compatibilityResults: snapshot.compatibilityResults,
    aclDecisions: snapshot.aclDecisions,
    algorithmVersion: snapshot.algorithmVersion,
  });
  assert.equal(snapshot.dependencyDigest, recomputed);

  const stored = await call('GET', `/api/v1/asset-closure-snapshots/${snapshot.closureSnapshotId}`);
  assert.equal(stored.status, 200, JSON.stringify(stored.body));
  assert.deepEqual(stored.body.closureSnapshot.rootVersionIds, [A, Z]);
  assert.equal(Object.prototype.hasOwnProperty.call(stored.body.closureSnapshot, 'ownerVersionId'), false);
  assert.equal(stored.body.closureSnapshot.dependencyDigest, snapshot.dependencyDigest);
  assert.ok(stored.body.closureSnapshot.nodes.every((node) => !Object.prototype.hasOwnProperty.call(node, '__roleClosureRootIndex')));

  const reversed = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    body: closureBody({ versionIds: [Z, A], requestId: 'req_rc_two_roots_order' }),
  });
  assert.equal(reversed.status, 200, JSON.stringify(reversed.body));
  assert.deepEqual(reversed.body.closureSnapshot.rootVersionIds, [Z, A]);
  assert.equal(Object.prototype.hasOwnProperty.call(reversed.body.closureSnapshot, 'ownerVersionId'), false);
});

test('失败：无验证证据返回 422 CLOSURE_INCOMPATIBLE，且不写快照', async () => {
  const before = await rawPool.query('SELECT count(*)::int AS n FROM dependency_closures');
  const response = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    body: closureBody({ versionIds: [F], requestId: 'req_rc_no_evidence' }),
  });
  assert.equal(response.status, 422, JSON.stringify(response.body));
  assert.equal(response.body.error.code, 'CLOSURE_INCOMPATIBLE');
  const after = await rawPool.query('SELECT count(*)::int AS n FROM dependency_closures');
  assert.equal(after.rows[0].n, before.rows[0].n);
  const owned = await rawPool.query('SELECT id FROM dependency_closures WHERE owner_version_id=$1', [F]);
  assert.equal(owned.rows.length, 0);
});

test('RS-4 负向：无 ast.version.consume 许可时失败来自 PEP/PDP，不是解析器本地过滤', async () => {
  const decisionsBefore = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const closuresBefore = await count('SELECT count(*)::int AS n FROM dependency_closures');
  const response = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: noConsumeA,
    body: closureBody({ versionIds: [A], requestId: 'req_rc_pep_deny' }),
  });
  assert.equal(response.status, 403, JSON.stringify(response.body));
  assert.equal(response.body.error.code, 'CONSUME_DENIED');
  assert.equal(response.body.error.details.failedVersionId, A);
  assert.equal(response.body.error.details.effect, 'DENY');
  assert.equal(response.body.error.details.source, 'pdp');
  assert.ok(['NO_MATCHING_POLICY', 'NO_ROLE_ASSIGNMENT'].includes(response.body.error.details.reasonCode), response.body.error.details.reasonCode);
  assert.match(response.body.error.decisionId, /^dec_[0-9a-f-]{36}$/);
  assert.equal(response.body.error.details.decisionId, response.body.error.decisionId);

  const row = (await rawPool.query('SELECT * FROM authorization_decisions WHERE id=$1', [response.body.error.decisionId])).rows[0];
  assert.ok(row, 'PDP DENY decision must be persisted for PEP evidence');
  assert.equal(row.action, 'ast.version.consume');
  assert.equal(row.resource, `asset-version:${A}`);
  assert.equal(row.decision, 'DENY');
  assert.equal(row.subject, 'u.no-consume-a');
  assert.equal(row.tenant_id, 'tenant-a');
  assert.equal(row.reason, response.body.error.details.reasonCode);
  assert.match(row.policy_version, /^pol_[0-9a-f]{16}$/);
  assert.notEqual(row.policy_version, 'asset-local-scope-guard-v1');
  assert.ok(row.obligations, 'Decision obligations must be stored');
  assert.equal(row.environment?.routeId, 'asset.closure.consume');

  // 失败关闭：不写闭包快照；只新增一条真实 DENY Decision，不是本地 guard 许可。
  assert.equal(await count('SELECT count(*)::int AS n FROM dependency_closures'), closuresBefore);
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), decisionsBefore + 1);
  assert.equal(await count("SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.version.consume' AND policy_version='asset-local-scope-guard-v1'"), 0);
  assert.equal(await count("SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.version.consume' AND decision='PERMIT' AND subject='u.no-consume-a'"), 0);
});

test('RS-4 负向：自报 5 字段 Principal 投影一律 403，不进入 PEP', async () => {
  const decisionsBefore = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const closuresBefore = await count('SELECT count(*)::int AS n FROM dependency_closures');

  const fiveFieldPrincipal = {
    schemaVersion: 'principal-v1',
    kind: 'service',
    subjectId: 'rbr-rolesvc',
    tenantIds: ['tenant-a'],
    selectedTenantId: 'tenant-a',
  };
  const cases = [
    { label: 'principal', body: closureBody({ requestId: 'req_rc_self_principal', principal: fiveFieldPrincipal }), field: 'principal', projection: true },
    { label: 'principalSummary', body: closureBody({ requestId: 'req_rc_self_summary', principalSummary: fiveFieldPrincipal }), field: 'principalSummary', projection: true },
    {
      label: 'flattened',
      body: closureBody({ requestId: 'req_rc_self_flat', kind: 'service', subjectId: 'rbr-rolesvc', tenantIds: ['tenant-a'], selectedTenantId: 'tenant-a' }),
      field: 'kind',
      projection: false,
    },
  ];
  for (const item of cases) {
    const response = await call('POST', ROLE_CLOSURE_HTTP_PATH, { auth: ownerA, body: item.body });
    assert.equal(response.status, 403, `${item.label}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error.code, 'PRINCIPAL_OVERRIDE_FORBIDDEN', item.label);
    assert.equal(response.body.error.details.field, item.field, item.label);
    assert.equal(response.body.error.details.projection, item.projection, item.label);
  }
  // principal 5 字段投影缺 7 个全量字段；不得被补齐成 12 字段后送进 PEP。
  const first = await call('POST', ROLE_CLOSURE_HTTP_PATH, { auth: ownerA, body: cases[0].body });
  assert.equal(first.body.error.details.missingFields.length, 7);
  assert.ok(first.body.error.details.missingFields.includes('roles'));
  assert.ok(first.body.error.details.missingFields.includes('authn'));

  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), decisionsBefore);
  assert.equal(await count('SELECT count(*)::int AS n FROM dependency_closures'), closuresBefore);
});

test('RS-4 负向：伪造 decisionId／完整 Decision 403，aclDecision/decisionSummary 投影 403，缺 obligations 400 且都不进入 PEP', async () => {
  const decisionsBefore = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const closuresBefore = await count('SELECT count(*)::int AS n FROM dependency_closures');

  // 1) 伪造 decisionId
  const forged = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: ownerA,
    body: closureBody({ requestId: 'req_rc_forged_decision_id', decisionId: 'dec_forged_123' }),
  });
  assert.equal(forged.status, 403, JSON.stringify(forged.body));
  assert.equal(forged.body.error.code, 'DECISION_OVERRIDE_FORBIDDEN');
  assert.equal(forged.body.error.details.field, 'decisionId');

  // 2) 把 5 字段 aclDecision 当完整 Decision 提交
  const aclProjection = {
    versionId: A,
    action: 'ast.version.consume',
    effect: 'PERMIT',
    reasonCode: 'OWNER_SAME_TENANT',
    decisionId: 'dec_acl_fake_001',
  };
  const aclAsDecision = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: ownerA,
    body: closureBody({ requestId: 'req_rc_acl_decision', aclDecision: aclProjection }),
  });
  assert.equal(aclAsDecision.status, 403, JSON.stringify(aclAsDecision.body));
  assert.equal(aclAsDecision.body.error.code, 'DECISION_PROJECTION_FORBIDDEN');
  assert.equal(aclAsDecision.body.error.details.field, 'aclDecision');
  assert.ok(aclAsDecision.body.error.details.missingFields.includes('schemaVersion'));
  assert.ok(aclAsDecision.body.error.details.missingFields.includes('obligations'));

  // 2b) 把同一个 5 字段 aclDecision 投影直接当完整 Decision 提交：缺必填 → 400，不进入 PEP。
  const aclAsFullDecision = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: ownerA,
    body: closureBody({ requestId: 'req_rc_acl_as_full_decision', decision: aclProjection }),
  });
  assert.equal(aclAsFullDecision.status, 400, JSON.stringify(aclAsFullDecision.body));
  assert.equal(aclAsFullDecision.body.error.code, 'DECISION_INPUT_INCOMPLETE');
  assert.equal(aclAsFullDecision.body.error.details.field, 'decision');
  assert.ok(aclAsFullDecision.body.error.details.missingFields.includes('schemaVersion'));
  assert.ok(aclAsFullDecision.body.error.details.missingFields.includes('obligations'));
  assert.ok(aclAsFullDecision.body.error.details.missingFields.includes('obligations.approvalRequired'));

  // 3) decisionSummary 5 字段投影
  const summary = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: ownerA,
    body: closureBody({
      requestId: 'req_rc_decision_summary',
      decisionSummary: {
        effect: 'PERMIT',
        decisionId: 'dec_summary_fake_001',
        reasonCode: 'OWNER_SAME_TENANT',
        policyVersion: 'pol_fake',
        policyDigest: 'sha256:' + '6'.repeat(64),
      },
    }),
  });
  assert.equal(summary.status, 403, JSON.stringify(summary.body));
  assert.equal(summary.body.error.code, 'DECISION_PROJECTION_FORBIDDEN');
  assert.equal(summary.body.error.details.field, 'decisionSummary');

  // 4) 调用方提交完整 12 字段 Decision：仍不能授权
  const complete = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: ownerA,
    body: closureBody({ requestId: 'req_rc_complete_decision', decision: fullDecision() }),
  });
  assert.equal(complete.status, 403, JSON.stringify(complete.body));
  assert.equal(complete.body.error.code, 'DECISION_OVERRIDE_FORBIDDEN');
  assert.equal(complete.body.error.details.field, 'decision');

  // 5) 缺 obligations 等必填字段的 Decision 400，且不调用 PEP/PDP、不写任何 Decision 或快照
  const incompleteDecision = fullDecision({ decisionId: 'dec_incomplete_001' });
  delete incompleteDecision.obligations;
  const incomplete = await call('POST', ROLE_CLOSURE_HTTP_PATH, {
    auth: ownerA,
    body: closureBody({ requestId: 'req_rc_incomplete_decision', decision: incompleteDecision }),
  });
  assert.equal(incomplete.status, 400, JSON.stringify(incomplete.body));
  assert.equal(incomplete.body.error.code, 'DECISION_INPUT_INCOMPLETE');
  assert.equal(incomplete.body.error.details.field, 'decision');
  assert.ok(incomplete.body.error.details.missingFields.includes('obligations'));
  assert.ok(incomplete.body.error.details.missingFields.includes('obligations.approvalRequired'));

  // 以上请求全部在任何 PDP 求值之前被拒收：没有新增 authorization_decisions／快照。
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), decisionsBefore);
  assert.equal(await count('SELECT count(*)::int AS n FROM dependency_closures'), closuresBefore);
  assert.equal(await count("SELECT count(*)::int AS n FROM authorization_decisions WHERE id IN ('dec_forged_123','dec_acl_fake_001','dec_summary_fake_001','dec_forged_caller_001','dec_incomplete_001')"), 0);
});
