// A/C 后续第 1 节：GET /api/v1/asset-versions/:versionId/lifecycle 接入对象级 PDP 守卫。
// 真实 PostgreSQL（embedded-postgres，全量迁移）+ 真实 Fastify 路由；AUTH_DISABLED=false。
// 本文件不宣称 M1 通过；生产 NOT ADMITTED。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssetLifecycleRoutes } from '../src/asset-lifecycle.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_ac_get_lifecycle_pdp_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-ac-get-lifecycle-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

const ASSET_ID = 'asset.ac.get';
const VERSION_ID = `${ASSET_ID}@1.0.0`;
const LIFECYCLE_PATH = `/api/v1/asset-versions/${encodeURIComponent(VERSION_ID)}/lifecycle`;

// tenant-a 的资产；owner/observer 在 tenant-a，memberB 在 tenant-b。
const ownerA = { userId: 'u.ac.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const observerA = { userId: 'u.ac.observer-a', roles: ['observer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const memberB = { userId: 'u.ac.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
// item 62 ③ / T1：空 tenantIds 的平台 admin 不再有“租户无关”例外。
const adminNone = { userId: 'u.ac.admin-none', roles: ['admin'], tenantIds: [] };
const adminDefault = { userId: 'u.ac.admin-default', roles: ['admin'], tenantIds: [], defaultTenantId: 'default' };
const adminTenantA = { userId: 'u.ac.admin-a', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const adminTenantB = { userId: 'u.ac.admin-b', roles: ['admin'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const emptyOperator = { userId: 'u.ac.empty-op', roles: ['operator'], tenantIds: [] };
// 双租户成员，默认租户是 tenant-b；对象在 tenant-a。只有按对象租户求值才能命中 data_scope=tenant-a 的策略。
const dualReader = { userId: 'u.ac.dual-reader', roles: ['dualreader'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };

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
const lifecycleEventCount = () => count(
  'SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1', [VERSION_ID],
);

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
    ('operator','asset-version:*','ast.version.read',NULL,'allow'),
    ('admin','asset-version:*','ast.version.read',NULL,'allow'),
    ('dualreader','asset-version:*','ast.version.read','tenant-a','allow')`);
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
     VALUES ($1,'skill','A/C GET lifecycle','u.ac.owner-a','tenant-a','active','skill')`, [ASSET_ID],
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, lifecycle_state, lifecycle_state_at)
     VALUES ($1,$2,'1.0.0',$3,'{"name":"ac-get"}','[]','{}','passed','u.ac.owner-a','FROZEN',now())`,
    [VERSION_ID, ASSET_ID, `sha256:${'d'.repeat(64)}`],
  );
  await client.query(
    `INSERT INTO asset_lifecycle_event
       (event_id, idempotency_key, tenant_id, asset_id, asset_version_id, event_type, from_state, to_state, actor_type, actor)
     VALUES ('ale.ac.get.frozen','ale.ac.get.frozen','tenant-a',$1,$2,'ASSET_VERSION_FROZEN','VALIDATED','FROZEN','human','u.ac.owner-a')`,
    [ASSET_ID, VERSION_ID],
  );
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAssetLifecycleRoutes(app, rawPool);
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

test('同租户允许：200，PERMIT Decision 与 SUCCEEDED 审计按 decision_id 配对，事件不增加', async () => {
  const eventsBefore = await lifecycleEventCount();
  const res = await call('GET', LIFECYCLE_PATH, { auth: ownerA });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.versionId, VERSION_ID);
  assert.equal(res.body.state, 'FROZEN');
  assert.equal(res.body.events.length, 1);
  assert.equal(res.body.events[0].toState, 'FROZEN');
  assert.ok(await countDecision('ast.version.read', 'PERMIT') >= 1);
  assert.ok(await countPaired('ast.version.read', 'PERMIT', 'SUCCEEDED') >= 1);
  assert.equal(await lifecycleEventCount(), eventsBefore);

  const paired = (await rawPool.query(
    `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant, e.outcome
       FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
      WHERE d.subject=$1 AND d.action='ast.version.read' AND e.outcome='SUCCEEDED'
      ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
    [ownerA.userId],
  )).rows;
  assert.equal(paired.length, 1);
  assert.equal(paired[0].decision, 'PERMIT');
  // 落库与审计都用对象租户。
  assert.equal(paired[0].decision_tenant, 'tenant-a');
  assert.equal(paired[0].audit_tenant, 'tenant-a');
});

test('同租户 PDP 拒绝：403 ACTION_DENIED 带 decisionId，DENY Decision/审计配对，正文无事件', async () => {
  const eventsBefore = await lifecycleEventCount();
  const res = await call('GET', LIFECYCLE_PATH, { auth: observerA });
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ACTION_DENIED');
  assert.match(res.body.error.decisionId, /^dec_/);
  assert.equal(res.body.error.events, undefined);
  assert.ok(await countPaired('ast.version.read', 'DENY', 'DENY') >= 1);
  assert.equal(await lifecycleEventCount(), eventsBefore);
});

test('跨租户/非成员 404 不返回 decisionId 与事件；持有 ShareGrant 也不打开；版本不存在仍是另一 404', async () => {
  await rawPool.query(
    `INSERT INTO share_grant
       (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, actions, expires_at, revision, created_by)
     VALUES ('sg.ac.get','tenant-a',$1,$2,'tenant-a','tenant-b',$3::jsonb, now() + interval '1 day', 1, 'u.ac.owner-a')`,
    [VERSION_ID, ASSET_ID, JSON.stringify(['ast.version.read'])],
  );
  const foreign = await call('GET', LIFECYCLE_PATH, { auth: memberB });
  assert.equal(foreign.status, 404, JSON.stringify(foreign.body));
  assert.equal(foreign.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(foreign.body.error.decisionId, undefined);
  assert.equal(foreign.body.events, undefined);
  assert.ok(await countAudit('ast.version.read', 'DENY') >= 1);
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.read' AND outcome='DENY' AND safe_reason_code='CROSS_TENANT_READ_DENIED'`,
  ) >= 1);

  // 版本不存在保持 ASSET_VERSION_NOT_FOUND，不与“资产不可见”合并（与 POST 对齐）。
  const missing = await call('GET', `/api/v1/asset-versions/${encodeURIComponent('asset.ac.missing@1.0.0')}/lifecycle`, { auth: ownerA });
  assert.equal(missing.status, 404, JSON.stringify(missing.body));
  assert.equal(missing.body.error.code, 'ASSET_VERSION_NOT_FOUND');

  // 非 admin 空租户仍按不可见对象 404。
  const emptyMember = await call('GET', LIFECYCLE_PATH, { auth: emptyOperator });
  assert.equal(emptyMember.status, 404, JSON.stringify(emptyMember.body));
  assert.equal(emptyMember.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(emptyMember.body.error.decisionId, undefined);
});

test('item 62 ③：空租户平台 admin 与非 admin 一样按不可见对象 404，拒绝写配对 DENY Decision/审计', async () => {
  const eventsBefore = await lifecycleEventCount();
  const foreign = await call('GET', LIFECYCLE_PATH, { auth: memberB });
  const res = await call('GET', LIFECYCLE_PATH, { auth: adminNone });
  assert.equal(res.status, 404, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(res.body.error.decisionId, undefined);
  assert.equal(res.body.events, undefined);
  assert.equal(res.body.error.message, foreign.body.error.message);
  const paired = (await rawPool.query(
    `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
       FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
      WHERE d.subject=$1 AND d.action='ast.version.read' AND e.outcome='DENY'
      ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
    [adminNone.userId],
  )).rows;
  assert.equal(paired.length, 1);
  assert.equal(paired[0].decision, 'DENY');
  assert.equal(paired[0].decision_tenant, 'tenant-a');
  assert.equal(paired[0].audit_tenant, 'tenant-a');

  // 写路径同样失败关闭：不产生事件、不改状态。
  const stateBefore = (await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0].lifecycle_state;
  const write = await call('POST', LIFECYCLE_PATH, { auth: adminNone, body: { to: 'DEPRECATED' } });
  assert.equal(write.status, 404, JSON.stringify(write.body));
  assert.equal(write.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(write.body.error.decisionId, undefined);
  assert.equal((await rawPool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0].lifecycle_state, stateBefore);
  assert.equal(await lifecycleEventCount(), eventsBefore);
});

test('item 62 ③：显式 tenant-a 成员 admin 保持租户内能力；default 无 membership 与他租户 admin 失败关闭', async () => {
  const eventsBefore = await lifecycleEventCount();
  const allowed = await call('GET', LIFECYCLE_PATH, { auth: adminTenantA });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.state, 'FROZEN');
  const paired = (await rawPool.query(
    `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
       FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
      WHERE d.subject=$1 AND d.action='ast.version.read' AND e.outcome='SUCCEEDED'
      ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
    [adminTenantA.userId],
  )).rows;
  assert.equal(paired.length, 1);
  assert.equal(paired[0].decision, 'PERMIT');
  assert.equal(paired[0].decision_tenant, 'tenant-a');
  assert.equal(paired[0].audit_tenant, 'tenant-a');

  for (const deniedAuth of [adminDefault, adminTenantB]) {
    const res = await call('GET', LIFECYCLE_PATH, { auth: deniedAuth });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'ASSET_NOT_FOUND');
    assert.equal(res.body.error.decisionId, undefined);
    assert.equal(res.body.events, undefined);
  }
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM asset_audit_event
      WHERE actor_id=$1 AND action='ast.version.read' AND outcome='DENY' AND safe_reason_code='CROSS_TENANT_READ_DENIED'`,
    [adminTenantB.userId],
  ) >= 1);
  assert.equal(await lifecycleEventCount(), eventsBefore);
});

test('双租户成员按对象租户求值：只有 data_scope=tenant-a 的策略命中，Decision/审计都记 tenant-a', async () => {
  const res = await call('GET', LIFECYCLE_PATH, { auth: dualReader });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const paired = (await rawPool.query(
    `SELECT d.decision, d.tenant_id AS decision_tenant, e.tenant_id AS audit_tenant
       FROM asset_audit_event e JOIN authorization_decisions d ON d.id = e.decision_id
      WHERE d.subject=$1 AND d.action='ast.version.read' AND e.outcome='SUCCEEDED'
      ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
    [dualReader.userId],
  )).rows;
  assert.equal(paired.length, 1);
  assert.equal(paired[0].decision, 'PERMIT');
  assert.equal(paired[0].decision_tenant, 'tenant-a');
  assert.equal(paired[0].audit_tenant, 'tenant-a');
});

test('PDP 不可达：503 AUTHORIZATION_UNAVAILABLE，无 Decision、无事件副作用', async () => {
  const decisionsBefore = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const eventsBefore = await lifecycleEventCount();
  await rawPool.query('ALTER TABLE policy RENAME TO policy_ac_get_lifecycle_unavailable');
  try {
    const down = await call('GET', LIFECYCLE_PATH, { auth: ownerA });
    assert.equal(down.status, 503, JSON.stringify(down.body));
    assert.equal(down.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(down.body.error.decisionId, undefined);
  } finally {
    await rawPool.query('ALTER TABLE policy_ac_get_lifecycle_unavailable RENAME TO policy');
  }
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), decisionsBefore);
  assert.equal(await lifecycleEventCount(), eventsBefore);
});
