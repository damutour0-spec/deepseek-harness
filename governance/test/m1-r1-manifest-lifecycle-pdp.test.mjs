// GAPA-R1-03-MANIFEST-LIFECYCLE：ReleaseManifest 与显式生命周期迁移接 canonical Action + 真实 PDP。
// 真实 PostgreSQL（embedded-postgres，全量迁移）+ 真实 Fastify 路由 + 测试 Ed25519 签发密钥。
// 本文件不宣称 M1 通过；生产 NOT ADMITTED。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssetProduction } from '../src/asset-production.ts';
import { ASSET_LIFECYCLE_AUDIT_ACTIONS, registerAssetLifecycleRoutes } from '../src/asset-lifecycle.ts';
import { resolveAction } from '../src/action-registry.ts';
import { assertReleaseManifestAction } from '../src/assets/release-manifest-authz.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_m1_manifest_lifecycle_pdp_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-m1-manifest-lifecycle-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousPrivate = process.env.RELEASE_SIGNING_PRIVATE_KEY;
const previousPublic = process.env.RELEASE_SIGNING_PUBLIC_KEY;

const RELEASE_ID = 'rel.m1.mf';
const ARTIFACT_ID = 'ba.m1.mf';
const ROLE_ID = 'role.m1.mf';
const ROLE_PACKAGE_ID = 'rp.m1.mf';
const ARTIFACT_DIGEST = `sha256:${'b'.repeat(64)}`;
const ASSET_ID = 'asset.m1.mf';
const VERSION_ID = `${ASSET_ID}@1.0.0`;

const MANIFEST_ACTIONS = ['rbr.manifest.issue', 'rbr.manifest.read', 'rbr.manifest.verify'];
const LIFECYCLE_ACTIONS = ['ast.version.evaluate', 'ast.version.approve', 'ast.version.freeze', 'ast.version.publish', 'ast.version.deprecate'];

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const observerA = { userId: 'u.observer-a', roles: ['observer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

const releaseSigning = generateKeyPairSync('ed25519');
const pem = (pair) => pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const spki = (pair) => pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

let epg;
let rawPool;
let app;
let baseUrl;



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
const countDecision = (action, decision) => count(
  'SELECT count(*)::int AS n FROM authorization_decisions WHERE action=$1 AND decision=$2', [action, decision],
);
const countAudit = (action, outcome) => count(
  'SELECT count(*)::int AS n FROM asset_audit_event WHERE action=$1 AND outcome=$2', [action, outcome],
);
// Decision 与审计必须能按 decision_id 配对（allow 与 deny 都成立）。
const countPaired = (action, decision, outcome) => count(
  `SELECT count(*)::int AS n FROM asset_audit_event e
     JOIN authorization_decisions d ON d.id = e.decision_id
    WHERE e.action=$1 AND d.decision=$2 AND e.outcome=$3`,
  [action, decision, outcome],
);
const hiddenShape = (body) => ({ code: body?.error?.code, message: body?.error?.message });

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pem(releaseSigning);
  process.env.RELEASE_SIGNING_PUBLIC_KEY = spki(releaseSigning);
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
    ('operator','release:*','rbr.manifest.issue',NULL,'allow'),
    ('operator','release:*','rbr.manifest.read',NULL,'allow'),
    ('operator','release-manifest:*','rbr.manifest.read',NULL,'allow'),
    ('operator','release-manifest:*','rbr.manifest.verify',NULL,'allow'),
    ('operator','asset-version:*','ast.version.evaluate',NULL,'allow'),
    ('operator','asset-version:*','ast.version.approve',NULL,'allow'),
    ('operator','asset-version:*','ast.version.publish',NULL,'allow'),
    ('operator','asset-version:*','ast.version.deprecate',NULL,'allow')`);
  await client.query(
    `INSERT INTO role_definition (id, name, description, owner, tenant_id, status)
     VALUES ($1,'M1 manifest role','fixture','u.owner-a','tenant-a','active')`, [ROLE_ID],
  );
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, runtime_requirements, assets, policies, content_digest)
     VALUES ($1,$2,'1.0.0','{"timeoutMs":1000}'::jsonb,'{}'::jsonb,'{"policyVersion":"pol.m1"}'::jsonb,$3)`,
    [ROLE_PACKAGE_ID, ROLE_ID, `sha256:${'a'.repeat(64)}`],
  );
  await client.query(
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, compiler_version, content_digest)
     VALUES ($1,$2,'dsh','0.2.1','dsh-compiler-0.2.0',$3)`, [ARTIFACT_ID, ROLE_PACKAGE_ID, ARTIFACT_DIGEST],
  );
  await client.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, evaluation_run_id, status)
     VALUES ($1,$2,$3,'evr.m1.mf','ACTIVE')`, [RELEASE_ID, ARTIFACT_ID, ARTIFACT_DIGEST],
  );
  await client.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, runtime_version,
       status, finished_at, release_id, release_content_digest)
     VALUES ('evr.m1.mf','tenant-a',$1,$2,'ds.m1','gate.m1','0.2.1','passed',now(),$3,$4)`,
    [ARTIFACT_ID, ARTIFACT_DIGEST, RELEASE_ID, ARTIFACT_DIGEST],
  );
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
     VALUES ($1,'tool','M1 manifest lifecycle','u.owner-a','tenant-a','draft','tool')`, [ASSET_ID],
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, lifecycle_state)
     VALUES ($1,$2,'1.0.0',$3,'{"runtimeToolName":"m1_tool"}','[]','{}','passed','u.owner-a','FROZEN')`,
    [VERSION_ID, ASSET_ID, `sha256:${'c'.repeat(64)}`],
  );
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAssetProduction(app, rawPool);
  registerAssetLifecycleRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (previousPrivate === undefined) delete process.env.RELEASE_SIGNING_PRIVATE_KEY; else process.env.RELEASE_SIGNING_PRIVATE_KEY = previousPrivate;
  if (previousPublic === undefined) delete process.env.RELEASE_SIGNING_PUBLIC_KEY; else process.env.RELEASE_SIGNING_PUBLIC_KEY = previousPublic;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('新增 Action 均为已登记 canonical/active，未登记名称仍在读取前失败关闭', () => {
  for (const action of [...MANIFEST_ACTIONS, ...LIFECYCLE_ACTIONS]) {
    const resolved = resolveAction(action);
    assert.equal(resolved.kind, 'canonical', action);
    assert.equal(resolved.entry.status, 'active', action);
    assert.equal(assertReleaseManifestAction(action), action);
  }
  assert.throws(
    () => assertReleaseManifestAction('rbr.manifest.unregistered'),
    (error) => error.status === 403 && error.code === 'ACTION_NOT_REGISTERED',
  );
  // 生命周期目标动作使用既有审计名，不发明平行事件名。
  assert.equal(ASSET_LIFECYCLE_AUDIT_ACTIONS.EVALUATED, 'ast.version.evaluate');
  assert.equal(ASSET_LIFECYCLE_AUDIT_ACTIONS.APPROVED, 'ast.version.approve');
});

test('ReleaseManifest 签发/读取/校验：允许与拒绝都有 Decision 与审计配对', async () => {
  const manifestsBefore = await count('SELECT count(*)::int AS n FROM release_manifest');
  const issue = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`, { auth: ownerA, body: { manifestId: 'rmf.m1.mf' } });
  assert.equal(issue.status, 200, JSON.stringify(issue.body));
  assert.equal(issue.body.manifest.releaseManifestId, 'rmf.m1.mf');
  assert.equal(await count('SELECT count(*)::int AS n FROM release_manifest'), manifestsBefore + 1);
  assert.ok(await countDecision('rbr.manifest.issue', 'PERMIT') >= 1);
  assert.ok(await countPaired('rbr.manifest.issue', 'PERMIT', 'SUCCEEDED') >= 1);

  const active = await call('GET', `/api/v1/releases/${RELEASE_ID}/release-manifest`, { auth: ownerA });
  assert.equal(active.status, 200, JSON.stringify(active.body));
  assert.equal(active.body.contentDigest, issue.body.contentDigest);
  assert.ok(await countPaired('rbr.manifest.read', 'PERMIT', 'SUCCEEDED') >= 1);

  const byId = await call('GET', `/api/v1/release-manifests/${issue.body.manifest.releaseManifestId}`, { auth: ownerA });
  assert.equal(byId.status, 200, JSON.stringify(byId.body));
  assert.equal(byId.body.contentDigest, issue.body.contentDigest);

  const verify = await call('POST', `/api/v1/release-manifests/${issue.body.manifest.releaseManifestId}/verify`, { auth: ownerA, body: {} });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.equal(verify.body.digestBound, true);
  assert.equal(verify.body.signatureValid, true);
  assert.ok(await countPaired('rbr.manifest.verify', 'PERMIT', 'SUCCEEDED') >= 1);

  const observer = await call('GET', `/api/v1/release-manifests/${issue.body.manifest.releaseManifestId}`, { auth: observerA });
  assert.equal(observer.status, 403, JSON.stringify(observer.body));
  assert.equal(observer.body.error.code, 'ACTION_DENIED');
  assert.match(observer.body.error.decisionId, /^dec_/);
  assert.ok(await countDecision('rbr.manifest.read', 'DENY') >= 1);
  assert.ok(await countPaired('rbr.manifest.read', 'DENY', 'DENY') >= 1);

  const manifestsAfterAllow = await count('SELECT count(*)::int AS n FROM release_manifest');
  const deniedIssue = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`, { auth: observerA, body: {} });
  assert.equal(deniedIssue.status, 403, JSON.stringify(deniedIssue.body));
  assert.equal(deniedIssue.body.error.code, 'ACTION_DENIED');
  assert.ok(await countPaired('rbr.manifest.issue', 'DENY', 'DENY') >= 1);
  const deniedActive = await call('GET', `/api/v1/releases/${RELEASE_ID}/release-manifest`, { auth: observerA });
  assert.equal(deniedActive.status, 403, JSON.stringify(deniedActive.body));
  assert.equal(deniedActive.body.error.code, 'ACTION_DENIED');
  const deniedVerify = await call('POST', `/api/v1/release-manifests/${issue.body.manifest.releaseManifestId}/verify`, { auth: observerA, body: {} });
  assert.equal(deniedVerify.status, 403, JSON.stringify(deniedVerify.body));
  assert.equal(deniedVerify.body.error.code, 'ACTION_DENIED');
  assert.ok(await countPaired('rbr.manifest.verify', 'DENY', 'DENY') >= 1);
  assert.equal(await count('SELECT count(*)::int AS n FROM release_manifest'), manifestsAfterAllow);

  // 成功审计不得再用本地占位 dec_local_none。
  assert.equal(
    await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action=ANY($1) AND outcome='SUCCEEDED' AND decision_id='dec_local_none'`, [MANIFEST_ACTIONS]),
    0,
  );
  assert.equal(
    await count(`SELECT count(*)::int AS n FROM asset_audit_event WHERE action=ANY($1) AND outcome IN ('SUCCEEDED','DENY') AND decision_id LIKE 'dec_local_%'`, [MANIFEST_ACTIONS]),
    0,
  );
});

test('ReleaseManifest 跨租户 404 不泄露，且拒绝不产生 Manifest', async () => {
  const manifest = (await rawPool.query("SELECT id, tenant_id FROM release_manifest WHERE release_id=$1 AND status='ACTIVE'", [RELEASE_ID])).rows[0];
  const manifestsBefore = await count('SELECT count(*)::int AS n FROM release_manifest');

  const foreignIssue = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`, { auth: memberB, body: {} });
  const missingIssue = await call('POST', '/api/v1/releases/rel.m1.missing/release-manifests', { auth: ownerA, body: {} });
  assert.equal(foreignIssue.status, 404, JSON.stringify(foreignIssue.body));
  assert.equal(missingIssue.status, 404, JSON.stringify(missingIssue.body));
  assert.deepEqual(hiddenShape(foreignIssue.body), hiddenShape(missingIssue.body));
  assert.equal(foreignIssue.body.error.decisionId, undefined);
  assert.equal(await count('SELECT count(*)::int AS n FROM release_manifest'), manifestsBefore);

  const foreignRead = await call('GET', `/api/v1/releases/${RELEASE_ID}/release-manifest`, { auth: memberB });
  assert.equal(foreignRead.status, 404, JSON.stringify(foreignRead.body));
  assert.equal(foreignRead.body.error.decisionId, undefined);

  const foreignById = await call('GET', `/api/v1/release-manifests/${manifest.id}`, { auth: memberB });
  const missingById = await call('GET', '/api/v1/release-manifests/rmf.m1.missing', { auth: ownerA });
  assert.equal(foreignById.status, 404, JSON.stringify(foreignById.body));
  assert.deepEqual(hiddenShape(foreignById.body), hiddenShape(missingById.body));
  assert.equal(foreignById.body.error.decisionId, undefined);

  const foreignVerify = await call('POST', `/api/v1/release-manifests/${manifest.id}/verify`, { auth: memberB, body: {} });
  assert.equal(foreignVerify.status, 404, JSON.stringify(foreignVerify.body));
  assert.equal(foreignVerify.body.error.decisionId, undefined);
  assert.ok(await countAudit('rbr.manifest.read', 'DENY') >= 1);
});

test('ReleaseManifest PDP 不可达返回 503 且不产生新 Decision 或业务副作用', async () => {
  const beforeDecisions = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const beforeManifests = await count('SELECT count(*)::int AS n FROM release_manifest');
  await rawPool.query('ALTER TABLE policy RENAME TO policy_m1_manifest_unavailable');
  try {
    const read = await call('GET', `/api/v1/releases/${RELEASE_ID}/release-manifest`, { auth: ownerA });
    assert.equal(read.status, 503, JSON.stringify(read.body));
    assert.equal(read.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(read.body.error.decisionId, undefined);
    const issue = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`, { auth: ownerA, body: {} });
    assert.equal(issue.status, 503, JSON.stringify(issue.body));
    assert.equal(issue.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    const manifest = (await rawPool.query("SELECT id FROM release_manifest WHERE release_id=$1 AND status='ACTIVE'", [RELEASE_ID])).rows[0];
    const verify = await call('POST', `/api/v1/release-manifests/${manifest.id}/verify`, { auth: ownerA, body: {} });
    assert.equal(verify.status, 503, JSON.stringify(verify.body));
    assert.equal(verify.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
  } finally {
    await rawPool.query('ALTER TABLE policy_m1_manifest_unavailable RENAME TO policy');
  }
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions);
  assert.equal(await count('SELECT count(*)::int AS n FROM release_manifest'), beforeManifests);
});

test('生命周期迁移：允许与拒绝都有 Decision 与事件审计配对', async () => {
  const allow = await call('POST', `/api/v1/asset-versions/${encodeURIComponent(VERSION_ID)}/lifecycle`, {
    auth: ownerA,
    body: { to: 'EVALUATED', reason: 'm1 explicit transition' },
  });
  assert.equal(allow.status, 200, JSON.stringify(allow.body));
  assert.equal(allow.body.state, 'EVALUATED');
  assert.equal(allow.body.idempotentReplay, false);
  assert.ok(await countDecision('ast.version.evaluate', 'PERMIT') >= 1);
  assert.ok(await countPaired('ast.version.evaluate', 'PERMIT', 'SUCCEEDED') >= 1);

  const event = (await rawPool.query(
    "SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='EVALUATED'", [VERSION_ID],
  )).rows[0];
  assert.ok(event);
  const audit = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.evaluate' AND outcome='SUCCEEDED' AND resource_id=$1", [VERSION_ID],
  )).rows[0];
  assert.ok(audit);
  assert.match(audit.decision_id, /^dec_/);
  assert.notEqual(audit.decision_id, 'dec_local_none');

  const observer = await call('POST', `/api/v1/asset-versions/${encodeURIComponent(VERSION_ID)}/lifecycle`, {
    auth: observerA,
    body: { to: 'DEPRECATED' },
  });
  assert.equal(observer.status, 403, JSON.stringify(observer.body));
  assert.equal(observer.body.error.code, 'ACTION_DENIED');
  assert.match(observer.body.error.decisionId, /^dec_/);
  assert.ok(await countDecision('ast.version.deprecate', 'DENY') >= 1);
  assert.ok(await countPaired('ast.version.deprecate', 'DENY', 'DENY') >= 1);
  const stateAfterDeny = (await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0].lifecycle_state;
  assert.equal(stateAfterDeny, 'EVALUATED');

  // 同一事实重放：不写第二个事件、不写第二条成功审计。
  const auditsBefore = await countAudit('ast.version.evaluate', 'SUCCEEDED');
  const replay = await call('POST', `/api/v1/asset-versions/${encodeURIComponent(VERSION_ID)}/lifecycle`, {
    auth: ownerA,
    body: { to: 'EVALUATED' },
  });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal(await countAudit('ast.version.evaluate', 'SUCCEEDED'), auditsBefore);
  assert.equal(await count(
    'SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state=$2', [VERSION_ID, 'EVALUATED'],
  ), 1);
});

test('生命周期跨租户 404 不泄露，PDP 故障 503 且无状态副作用', async () => {
  const foreign = await call('POST', `/api/v1/asset-versions/${encodeURIComponent(VERSION_ID)}/lifecycle`, {
    auth: memberB,
    body: { to: 'DEPRECATED' },
  });
  const missing = await call('POST', '/api/v1/asset-versions/asset.m1.missing%401.0.0/lifecycle', {
    auth: ownerA,
    body: { to: 'DEPRECATED' },
  });
  assert.equal(foreign.status, 404, JSON.stringify(foreign.body));
  assert.equal(missing.status, 404, JSON.stringify(missing.body));
  // 保留既有 AssetPermission 守卫语义：跨租户投影 ASSET_NOT_FOUND，不返回 decisionId。
  assert.equal(foreign.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(missing.body.error.code, 'ASSET_VERSION_NOT_FOUND');
  assert.equal(foreign.body.error.decisionId, undefined);
  const stateForeign = (await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0].lifecycle_state;
  assert.equal(stateForeign, 'EVALUATED');

  const beforeDecisions = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const beforeEvents = await count('SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1', [VERSION_ID]);
  await rawPool.query('ALTER TABLE policy RENAME TO policy_m1_lifecycle_unavailable');
  try {
    const down = await call('POST', `/api/v1/asset-versions/${encodeURIComponent(VERSION_ID)}/lifecycle`, {
      auth: ownerA,
      body: { to: 'DEPRECATED' },
    });
    assert.equal(down.status, 503, JSON.stringify(down.body));
    assert.equal(down.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(down.body.error.decisionId, undefined);
  } finally {
    await rawPool.query('ALTER TABLE policy_m1_lifecycle_unavailable RENAME TO policy');
  }
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions);
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1', [VERSION_ID]), beforeEvents);
  const stateDown = (await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0].lifecycle_state;
  assert.equal(stateDown, 'EVALUATED');
});

// #52 条件修复：主体默认租户 ≠ 对象租户时，Decision 落库必须用对象租户，与审计同口径。
// 两个主体都是 tenant-a 成员但默认租户是 tenant-b；对象（release / asset）属于 tenant-a。
const dualOperator = { userId: 'u.dual-operator', roles: ['operator'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };
const dualObserver = { userId: 'u.dual-observer', roles: ['observer'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };

test('多租户 Decision 归属：authorization_decisions.tenant_id 与审计同记对象租户（allow/deny）', async () => {
  const allow = await call('GET', `/api/v1/releases/${RELEASE_ID}/release-manifest`, { auth: dualOperator });
  assert.equal(allow.status, 200, JSON.stringify(allow.body));

  const deny = await call('GET', `/api/v1/releases/${RELEASE_ID}/release-manifest`, { auth: dualObserver });
  assert.equal(deny.status, 403, JSON.stringify(deny.body));
  assert.equal(deny.body.error.code, 'ACTION_DENIED');
  assert.match(deny.body.error.decisionId, /^dec_/);

  for (const subject of [dualOperator.userId, dualObserver.userId]) {
    const rows = (await rawPool.query(
      `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='rbr.manifest.read' AND e.action='rbr.manifest.read'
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

// item 62 ③ / T1：admin 角色不替代显式租户 membership。
// - tenantIds:[] 的 admin（含 defaultTenantId=default）按不可见对象 404 投影；
// - 显式 tenant-a 成员 admin 保持租户内读写能力；
// - 只属于 tenant-b / default 的 admin 不因 admin 角色跨租户；
// - 非 admin 空租户与跨租户仍 404。
const adminNone = { userId: 'u.admin-none', roles: ['admin'], tenantIds: [] };
const adminDefault = { userId: 'u.admin-default', roles: ['admin'], tenantIds: [], defaultTenantId: 'default' };
const adminDefaultMember = { userId: 'u.admin-default-member', roles: ['admin'], tenantIds: ['default'], defaultTenantId: 'default' };
const adminTenantA = { userId: 'u.admin-a', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const adminTenantB = { userId: 'u.admin-b', roles: ['admin'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const emptyOperator = { userId: 'u.empty-op', roles: ['operator'], tenantIds: [] };

test('item 62 ③：空 tenantIds admin 失败关闭；显式 membership admin 保持租户内能力；default 无 membership 边界正确', async () => {
  assert.ok(await count(`SELECT count(*)::int AS n FROM release_manifest WHERE id='rmf.m1.mf'`) >= 1, 'rmf.m1.mf must already exist');
  await rawPool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
      ('admin','release-manifest:*','rbr.manifest.read',NULL,'allow'),
      ('admin','release:*','rbr.manifest.read',NULL,'allow'),
      ('admin','release:*','rbr.manifest.issue',NULL,'allow')`,
  );
  try {
    // 显式对象租户成员 admin：租户内能力保留。
    const allowed = await call('GET', '/api/v1/release-manifests/rmf.m1.mf', { auth: adminTenantA });
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
    assert.equal(allowed.body.manifest.releaseManifestId, 'rmf.m1.mf');
    const paired = (await rawPool.query(
      `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='rbr.manifest.read' AND e.outcome='SUCCEEDED'
        ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
      [adminTenantA.userId],
    )).rows;
    assert.equal(paired.length, 1);
    assert.equal(paired[0].decision, 'PERMIT');
    assert.equal(paired[0].decision_tenant, 'tenant-a');
    assert.equal(paired[0].audit_tenant, 'tenant-a');

    // 空租户/显式 default 成员/他租户 admin/非 admin：对象路由统一不可见 404。
    const missing = await call('GET', '/api/v1/release-manifests/rmf.m1.missing', { auth: ownerA });
    const emptyRead = await call('GET', '/api/v1/release-manifests/rmf.m1.mf', { auth: adminNone });
    const defaultRead = await call('GET', '/api/v1/release-manifests/rmf.m1.mf', { auth: adminDefault });
    const defaultMemberRead = await call('GET', '/api/v1/release-manifests/rmf.m1.mf', { auth: adminDefaultMember });
    const crossRead = await call('GET', '/api/v1/release-manifests/rmf.m1.mf', { auth: memberB });
    const otherAdminRead = await call('GET', '/api/v1/release-manifests/rmf.m1.mf', { auth: adminTenantB });
    const emptyOperatorRead = await call('GET', '/api/v1/release-manifests/rmf.m1.mf', { auth: emptyOperator });
    for (const denied of [emptyRead, defaultRead, defaultMemberRead, crossRead, otherAdminRead, emptyOperatorRead]) {
      assert.equal(denied.status, 404, JSON.stringify(denied.body));
      assert.equal(denied.body.error.code, 'RELEASE_MANIFEST_NOT_FOUND');
      assert.equal(denied.body.error.decisionId, undefined);
      assert.equal(denied.body.error.message, missing.body.error.message);
    }

    // 空租户 admin 的拒绝仍写配对 DENY Decision/审计，且都记对象租户。
    const adminDeny = (await rawPool.query(
      `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='rbr.manifest.read' AND e.outcome='DENY'
        ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
      [adminNone.userId],
    )).rows;
    assert.equal(adminDeny.length, 1);
    assert.equal(adminDeny[0].decision, 'DENY');
    assert.equal(adminDeny[0].decision_tenant, 'tenant-a');
    assert.equal(adminDeny[0].audit_tenant, 'tenant-a');
    // 他租户 admin 的拒绝按跨租户记录，不因 admin 角色放开。
    assert.ok(await count(
      `SELECT count(*)::int AS n FROM asset_audit_event
        WHERE actor_id=$1 AND action='rbr.manifest.read' AND outcome='DENY' AND safe_reason_code='CROSS_TENANT_READ_DENIED'`,
      [adminTenantB.userId],
    ) >= 1);

    // 写路径：空租户/他租户 admin 与跨租户同样 404，且不产生 Manifest。
    const manifestsBefore = await count('SELECT count(*)::int AS n FROM release_manifest');
    const emptyIssue = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`, { auth: adminNone, body: { manifestId: 'rmf.m1.admin-none' } });
    const otherAdminIssue = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`, { auth: adminTenantB, body: { manifestId: 'rmf.m1.admin-b' } });
    for (const denied of [emptyIssue, otherAdminIssue]) {
      assert.equal(denied.status, 404, JSON.stringify(denied.body));
      assert.equal(denied.body.error.code, 'RELEASE_NOT_FOUND');
      assert.equal(denied.body.error.decisionId, undefined);
    }
    assert.equal(await count('SELECT count(*)::int AS n FROM release_manifest'), manifestsBefore);

    // 显式 tenant-a 成员 admin 的租户内写能力保留。
    const adminIssue = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`, { auth: adminTenantA, body: { manifestId: 'rmf.m1.admin-a' } });
    assert.equal(adminIssue.status, 200, JSON.stringify(adminIssue.body));
    // 同一 release 已存在同内容 ACTIVE Manifest 时按幂等回放返回既有信封。
    assert.equal(adminIssue.body.manifest.releaseManifestId, 'rmf.m1.mf');
    assert.equal(adminIssue.body.manifest.tenantId, 'tenant-a');
    assert.equal((await rawPool.query("SELECT tenant_id FROM release_manifest WHERE id='rmf.m1.mf'")).rows[0].tenant_id, 'tenant-a');
    const issuedPaired = (await rawPool.query(
      `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
         FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
        WHERE d.subject=$1 AND d.action='rbr.manifest.issue' AND e.outcome='SUCCEEDED'
        ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
      [adminTenantA.userId],
    )).rows;
    assert.equal(issuedPaired.length, 1);
    assert.equal(issuedPaired[0].decision, 'PERMIT');
    assert.equal(issuedPaired[0].decision_tenant, 'tenant-a');
    assert.equal(issuedPaired[0].audit_tenant, 'tenant-a');
  } finally {
    await rawPool.query(`DELETE FROM policy WHERE subject='admin' AND resource='release-manifest:*' AND action='rbr.manifest.read'`);
    await rawPool.query(`DELETE FROM policy WHERE subject='admin' AND resource='release:*' AND action IN ('rbr.manifest.read','rbr.manifest.issue')`);
  }
});
