// EAAGP-002 B 阶段：RoleDefinition／If-Match／409／编辑器 API／审计的 **真实 PostgreSQL** 测试。
//
// 证据级别：E1（真实 embedded PostgreSQL + 全量迁移 + Fastify inject）；不使用 mock 闭包，
// 不创建闭包列、不做 RolePackage 冻结。v1.ts 不被修改；本测试额外验证与 registerV1 同进程注册无重复路由。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerRoleDefinitions } from '../src/role-definitions.ts';

const USER = 'mfg';
const PASS = 'mfg';

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function applyMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

const definition = (over = {}) => ({
  roleKey: 'quality-anomaly',
  name: '质量异常分析',
  description: '负责产线质量异常分析',
  status: 'DRAFT',
  responsibility: { summary: '分析异常', allowedActivities: ['read'], prohibitedActivities: ['write'] },
  ...over,
});

const createBody = (id, over = {}) => ({ id, tenantId: 'tenant-a', definitionJson: definition(), ...over });

let epg;
let pool;
let app;
let authApp;
let dataDir;
let authDisabledBefore;

before(async () => {
  authDisabledBefore = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'true';
  const port = await freePort();
  dataDir = `.pgdata-test-rbr-role-def-${process.pid}-${randomUUID().slice(0, 8)}`;
  const database = `mfg_rbr_role_def_${process.pid}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database });
  await client.connect();
  await applyMigrations(client);
  // 历史遗留行：没有 definition_json/revision 的旧写法（列默认值负责 expand）。
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, owner, status) VALUES ('role.legacy', '遗留岗位', 'tenant-a', 'u.legacy', 'active')`);
  await client.end();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database, max: 8 });
  app = Fastify({ logger: false });
  registerRoleDefinitions(app, pool);
  await app.ready();

  // 独立 app：模拟已认证身份（生产 index.ts 的全局 onRequest 负责注入 req.auth）。
  authApp = Fastify({ logger: false });
  authApp.addHook('onRequest', async (req) => {
    try {
      req.auth = JSON.parse(String(req.headers['x-auth'] ?? '{}'));
    } catch {
      req.auth = {};
    }
  });
  registerRoleDefinitions(authApp, pool);
  await authApp.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await authApp?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch (error) {
    console.warn(`[rbr-role-definition] could not remove ${dataDir}: ${error?.code ?? error}`);
  }
  if (authDisabledBefore === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = authDisabledBefore;
});

const inject = (options) => app.inject(options);
const authInject = (options) => authApp.inject(options);
const withAuth = (identity) => ({ 'x-auth': JSON.stringify(identity) });

test('B migration: RoleDefinition gains definition_json/revision/history; no closure/frozen columns or tables', async () => {
  const { rows } = await pool.query(`
    SELECT table_name, column_name FROM information_schema.columns
     WHERE table_name IN ('role_definition','role_package','role_definition_revision')`);
  const roleDefinitionColumns = rows.filter((row) => row.table_name === 'role_definition').map((row) => row.column_name);
  for (const column of ['definition_json', 'revision', 'definition_digest', 'role_key', 'created_by', 'updated_by', 'updated_at']) {
    assert.ok(roleDefinitionColumns.includes(column), `role_definition.${column} missing`);
  }
  const suspicious = rows.filter((row) => /closure|frozen|package_digest|knowledge_snapshot/i.test(row.column_name));
  assert.deepEqual(suspicious, [], 'B stage must not add closure/freeze columns');

  const rolePackageColumns = rows.filter((row) => row.table_name === 'role_package').map((row) => row.column_name);
  for (const forbidden of ['definition_json', 'revision', 'frozen_payload', 'package_digest', 'dependency_digest']) {
    assert.equal(rolePackageColumns.includes(forbidden), false, `role_package must not gain ${forbidden} in B stage`);
  }
  // 001 S7 的 dependency_closures 属资产域依赖图，不属本模块的 role 闭包；按域排除。
  const { rows: closureTables } = await pool.query(`
    SELECT table_name FROM information_schema.tables
     WHERE table_schema='public' AND (table_name ILIKE '%closure%' OR table_name ILIKE '%frozen%')
       AND table_name NOT LIKE 'dependency%'`);
  assert.deepEqual(closureTables, []);

  const historyColumns = rows.filter((row) => row.table_name === 'role_definition_revision').map((row) => row.column_name);
  for (const column of ['role_definition_id', 'revision', 'definition_json', 'definition_digest', 'change_summary', 'actor', 'request_id']) {
    assert.ok(historyColumns.includes(column), `role_definition_revision.${column} missing`);
  }

  // 本模块不注册角色冻结/闭包路由；001 S7 的 /api/v1/dependency-* 属资产域，按域排除。
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/v1/roles/:id/packages' }), false);
  const roleClosureRoutes = app.printRoutes().split('\n').filter((line) => line.includes('/roles') && /closure/i.test(line));
  assert.deepEqual(roleClosureRoutes, [], 'B stage must not expose role closure routes');
});

test('POST create: revision=1, ETag, canonical definitionDigest, audit and revision history', async () => {
  const response = await inject({ method: 'POST', url: '/api/v1/role-definitions', payload: createBody('role.quality') });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.headers.etag, '"1"');
  const body = response.json();
  assert.equal(body.id, 'role.quality');
  assert.equal(body.tenantId, 'tenant-a');
  assert.equal(body.roleKey, 'quality-anomaly');
  assert.equal(body.revision, 1);
  assert.equal(body.status, 'DRAFT');
  assert.deepEqual(body.definitionJson, definition());
  assert.match(body.definitionDigest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(body.createdBy, { kind: 'human', subjectId: 'dev' });
  assert.deepEqual(body.updatedBy, { kind: 'human', subjectId: 'dev' });

  const { rows: stored } = await pool.query('SELECT definition_json, revision, definition_digest, role_key FROM role_definition WHERE id=$1', ['role.quality']);
  assert.deepEqual(stored[0].definition_json, definition());
  assert.equal(stored[0].revision, 1);
  assert.equal(stored[0].definition_digest, body.definitionDigest);
  assert.equal(stored[0].role_key, 'quality-anomaly');

  const { rows: history } = await pool.query('SELECT revision, change_summary FROM role_definition_revision WHERE role_definition_id=$1 ORDER BY revision', ['role.quality']);
  assert.equal(history.length, 1);
  assert.equal(history[0].revision, 1);
  assert.equal(history[0].change_summary.kind, 'CREATE');

  const { rows: audit } = await pool.query("SELECT * FROM authz_log WHERE resource='role_definition:role.quality' AND action='rbr.role.create'");
  assert.equal(audit.length, 1);
  assert.equal(audit[0].allowed, true);
  const createAuditScope = JSON.parse(audit[0].data_scope);
  assert.equal(createAuditScope.authorization, 'LOCAL_TENANT_GUARD');
  assert.equal(createAuditScope.authzDecisionId, null);
  assert.equal(createAuditScope.dataScope.revision, 1);
});

test('POST create rejects duplicate id / duplicate roleKey per tenant; same roleKey in another tenant is allowed', async () => {
  const duplicateId = await inject({ method: 'POST', url: '/api/v1/role-definitions', payload: createBody('role.quality') });
  assert.equal(duplicateId.statusCode, 409);
  assert.equal(duplicateId.json().error.code, 'ROLE_ALREADY_EXISTS');

  const duplicateKey = await inject({
    method: 'POST', url: '/api/v1/role-definitions',
    payload: createBody('role.quality-2', { definitionJson: definition({ roleKey: 'quality-anomaly' }) }),
  });
  assert.equal(duplicateKey.statusCode, 409);
  assert.equal(duplicateKey.json().error.code, 'ROLE_KEY_CONFLICT');

  const otherTenant = await inject({
    method: 'POST', url: '/api/v1/role-definitions',
    payload: createBody('role.quality-b', { tenantId: 'tenant-b', definitionJson: definition() }),
  });
  assert.equal(otherTenant.statusCode, 201, otherTenant.body);
  assert.equal(otherTenant.json().tenantId, 'tenant-b');
});

test('GET returns current revision + ETag; If-None-Match yields 304', async () => {
  const response = await inject({ method: 'GET', url: '/api/v1/roles/role.quality' });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers.etag, '"1"');
  assert.equal(response.json().revision, 1);

  const notModified = await inject({ method: 'GET', url: '/api/v1/roles/role.quality', headers: { 'if-none-match': '"1"' } });
  assert.equal(notModified.statusCode, 304);
  assert.equal(notModified.body, '');

  const fresh = await inject({ method: 'GET', url: '/api/v1/roles/role.quality', headers: { 'if-none-match': '"999"' } });
  assert.equal(fresh.statusCode, 200);

  const missing = await inject({ method: 'GET', url: '/api/v1/roles/role.missing' });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.code, 'ROLE_NOT_FOUND');
});

test('PUT with If-Match increments revision, recomputes digest, appends history and allowed audit', async () => {
  const next = definition({ name: '质量异常分析（v2）', status: 'ACTIVE' });
  const response = await inject({
    method: 'PUT', url: '/api/v1/roles/role.quality',
    headers: { 'if-match': '"1"' },
    payload: { definitionJson: next, expectedRevision: 1 },
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers.etag, '"2"');
  const body = response.json();
  assert.equal(body.revision, 2);
  assert.equal(body.name, '质量异常分析（v2）');
  assert.equal(body.status, 'ACTIVE');
  assert.deepEqual(body.definitionJson, next);
  assert.notEqual(body.definitionDigest, 'sha256:' + '0'.repeat(64));

  // 再次 GET：revision/digest 已持久化。
  const fetched = await inject({ method: 'GET', url: '/api/v1/roles/role.quality' });
  assert.equal(fetched.headers.etag, '"2"');
  assert.equal(fetched.json().revision, 2);
  assert.equal(fetched.json().definitionDigest, body.definitionDigest);

  const { rows: history } = await pool.query('SELECT revision, change_summary FROM role_definition_revision WHERE role_definition_id=$1 ORDER BY revision', ['role.quality']);
  assert.deepEqual(history.map((row) => row.revision), [1, 2]);
  assert.equal(history[1].change_summary.kind, 'UPDATE');
  assert.equal(history[1].change_summary.fromRevision, 1);
  assert.equal(history[1].change_summary.toRevision, 2);
  assert.ok(history[1].change_summary.fieldDiff.some((change) => change.path === 'status'));

  const { rows: audit } = await pool.query("SELECT * FROM authz_log WHERE resource='role_definition:role.quality' AND action='rbr.role.update' AND allowed=true ORDER BY id DESC LIMIT 1");
  const updateAuditScope = JSON.parse(audit[0].data_scope);
  assert.equal(updateAuditScope.dataScope.fromRevision, 1);
  assert.equal(updateAuditScope.dataScope.toRevision, 2);

  const revisions = await inject({ method: 'GET', url: '/api/v1/roles/role.quality/revisions' });
  assert.equal(revisions.statusCode, 200);
  assert.deepEqual(revisions.json().items.map((item) => item.revision), [2, 1]);
});

test('stale If-Match returns 409 REVISION_CONFLICT with currentRevision + fieldDiff and does not write', async () => {
  const response = await inject({
    method: 'PUT', url: '/api/v1/roles/role.quality',
    headers: { 'if-match': '"1"' },
    payload: { definitionJson: definition({ name: '旧会话写入' }) },
  });
  assert.equal(response.statusCode, 409);
  const error = response.json().error;
  assert.equal(error.code, 'REVISION_CONFLICT');
  assert.equal(error.currentRevision, 2);
  assert.ok(Array.isArray(error.details.fieldDiff));
  assert.ok(error.details.fieldDiff.some((change) => change.path === 'name'));

  const current = await inject({ method: 'GET', url: '/api/v1/roles/role.quality' });
  assert.equal(current.json().revision, 2);
  assert.equal(current.json().name, '质量异常分析（v2）');

  const { rows: denied } = await pool.query("SELECT * FROM authz_log WHERE resource='role_definition:role.quality' AND action='rbr.role.update' AND allowed=false ORDER BY id DESC LIMIT 1");
  const denyAuditScope = JSON.parse(denied[0].data_scope);
  assert.equal(denyAuditScope.reason, 'REVISION_CONFLICT');
  assert.equal(denyAuditScope.dataScope.currentRevision, 2);
});

test('concurrent PUT with the same If-Match: exactly one succeeds, the other gets 409', async () => {
  const payloadFor = (name) => ({ definitionJson: definition({ name }), expectedRevision: 2 });
  const [first, second] = await Promise.all([
    inject({ method: 'PUT', url: '/api/v1/roles/role.quality', headers: { 'if-match': '"2"' }, payload: payloadFor('并发写 A') }),
    inject({ method: 'PUT', url: '/api/v1/roles/role.quality', headers: { 'if-match': '"2"' }, payload: payloadFor('并发写 B') }),
  ]);
  const statuses = [first.statusCode, second.statusCode].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);
  const conflict = first.statusCode === 409 ? first : second;
  assert.equal(conflict.json().error.code, 'REVISION_CONFLICT');
  assert.equal(conflict.json().error.currentRevision, 3);

  const current = await inject({ method: 'GET', url: '/api/v1/roles/role.quality' });
  assert.equal(current.json().revision, 3);
  const { rows } = await pool.query('SELECT max(revision) AS revision FROM role_definition_revision WHERE role_definition_id=$1', ['role.quality']);
  assert.equal(Number(rows[0].revision), 3);
});

test('If-Match is mandatory and malformed values are 400; wildcard is accepted', async () => {
  const missing = await inject({ method: 'PUT', url: '/api/v1/roles/role.quality', payload: { definitionJson: definition({ name: 'x' }) } });
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.json().error.code, 'IF_MATCH_REQUIRED');

  const malformed = await inject({
    method: 'PUT', url: '/api/v1/roles/role.quality', headers: { 'if-match': 'not-a-revision' },
    payload: { definitionJson: definition({ name: 'x' }) },
  });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.json().error.code, 'IF_MATCH_INVALID');

  const wildcard = await inject({
    method: 'PUT', url: '/api/v1/roles/role.quality', headers: { 'if-match': '*' },
    payload: { definitionJson: definition({ name: '通配写入' }) },
  });
  assert.equal(wildcard.statusCode, 200, wildcard.body);
  assert.equal(wildcard.json().revision, 4);
});

test('validation: unknown field / immutable server field 422; definitionJson.revision conflict 409', async () => {
  const unknown = await inject({
    method: 'PUT', url: '/api/v1/roles/role.quality', headers: { 'if-match': '"4"' },
    payload: { definitionJson: { ...definition(), unexpected: true } },
  });
  assert.equal(unknown.statusCode, 422);
  assert.equal(unknown.json().error.code, 'ROLE_DEFINITION_INVALID');

  const immutable = await inject({
    method: 'PUT', url: '/api/v1/roles/role.quality', headers: { 'if-match': '"4"' },
    payload: { definitionJson: { ...definition(), tenantId: 'tenant-b' } },
  });
  assert.equal(immutable.statusCode, 422);
  assert.equal(immutable.json().error.code, 'ROLE_DEFINITION_IMMUTABLE_FIELD');

  const staleBody = await inject({
    method: 'PUT', url: '/api/v1/roles/role.quality', headers: { 'if-match': '"4"' },
    payload: { definitionJson: { ...definition(), revision: 3 } },
  });
  assert.equal(staleBody.statusCode, 409);
  assert.equal(staleBody.json().error.code, 'REVISION_CONFLICT');
  assert.equal(staleBody.json().error.currentRevision, 4);
});

test('legacy RoleDefinition: first edit is revision 2, lowercase status normalizes, no fabricated revision 1 history', async () => {
  const before = await inject({ method: 'GET', url: '/api/v1/roles/role.legacy' });
  assert.equal(before.statusCode, 200);
  assert.equal(before.json().revision, 1);
  assert.deepEqual(before.json().definitionJson, {});
  assert.equal(before.json().status, 'ACTIVE');

  const response = await inject({
    method: 'PUT', url: '/api/v1/roles/role.legacy',
    headers: { 'if-match': '"1"' },
    payload: { definitionJson: { roleKey: 'legacy-role', name: '遗留岗位（编辑）', status: 'ACTIVE' } },
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().revision, 2);
  assert.equal(response.json().roleKey, 'legacy-role');
  assert.equal(response.json().ownerPrincipalId, 'u.legacy');

  const { rows } = await pool.query('SELECT revision FROM role_definition_revision WHERE role_definition_id=$1 ORDER BY revision', ['role.legacy']);
  assert.deepEqual(rows.map((row) => row.revision), [2]);
});

test('write path fails closed 503 when authz_log is unavailable; revision does not move', async () => {
  const before = await inject({ method: 'GET', url: '/api/v1/roles/role.quality' });
  const revision = before.json().revision;
  await pool.query('ALTER TABLE authz_log RENAME TO authz_log_audit_down');
  try {
    const response = await inject({
      method: 'PUT', url: '/api/v1/roles/role.quality', headers: { 'if-match': `"${revision}"` },
      payload: { definitionJson: definition({ name: '审计不可用写入' }) },
    });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().error.code, 'AUTHZ_AUDIT_UNAVAILABLE');
  } finally {
    await pool.query('ALTER TABLE authz_log_audit_down RENAME TO authz_log');
  }
  const after = await inject({ method: 'GET', url: '/api/v1/roles/role.quality' });
  assert.equal(after.json().revision, revision);
  assert.notEqual(after.json().name, '审计不可用写入');
});

test('authenticated tenant isolation and write guard: cross-tenant 404, non-owner 403, owner/admin allowed', async () => {
  const previous = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  try {
    const owner = { userId: 'u.owner', roles: [], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
    const created = await authInject({
      method: 'POST', url: '/api/v1/role-definitions', headers: withAuth(owner),
      payload: { id: 'role.auth', tenantId: 'tenant-a', definitionJson: definition({ roleKey: 'quality-auth', name: '认证岗位' }) },
    });
    assert.equal(created.statusCode, 201, created.body);
    assert.deepEqual(created.json().createdBy, { kind: 'human', subjectId: 'u.owner' });
    assert.equal(created.json().ownerPrincipalId, 'u.owner');

    const crossTenant = await authInject({
      method: 'GET', url: '/api/v1/roles/role.auth',
      headers: withAuth({ userId: 'u.other', tenantIds: ['tenant-b'] }),
    });
    assert.equal(crossTenant.statusCode, 404);
    assert.equal(crossTenant.json().error.code, 'ROLE_NOT_FOUND');

    const nodeIdentity = await authInject({
      method: 'GET', url: '/api/v1/roles/role.auth',
      headers: withAuth({ nodeId: 'node-1', tenantId: 'tenant-a' }),
    });
    assert.equal(nodeIdentity.statusCode, 403);
    assert.equal(nodeIdentity.json().error.code, 'NODE_IDENTITY_NOT_ALLOWED');

    const nonOwner = await authInject({
      method: 'PUT', url: '/api/v1/roles/role.auth', headers: { ...withAuth({ userId: 'u.other', tenantIds: ['tenant-a'], roles: [] }), 'if-match': '"1"' },
      payload: { definitionJson: definition({ roleKey: 'quality-auth', name: '越权写入' }) },
    });
    assert.equal(nonOwner.statusCode, 403);
    assert.equal(nonOwner.json().error.code, 'ROLE_EDIT_DENIED');

    const ownerUpdate = await authInject({
      method: 'PUT', url: '/api/v1/roles/role.auth', headers: { ...withAuth(owner), 'if-match': '"1"' },
      payload: { definitionJson: definition({ roleKey: 'quality-auth', name: 'Owner 写入' }) },
    });
    assert.equal(ownerUpdate.statusCode, 200, ownerUpdate.body);
    assert.equal(ownerUpdate.json().revision, 2);

    const adminUpdate = await authInject({
      method: 'PUT', url: '/api/v1/roles/role.auth', headers: { ...withAuth({ userId: 'u.admin', roles: ['admin'], tenantIds: ['tenant-a'] }), 'if-match': '"2"' },
      payload: { definitionJson: definition({ roleKey: 'quality-auth', name: 'Admin 写入' }) },
    });
    assert.equal(adminUpdate.statusCode, 200, adminUpdate.body);
    assert.equal(adminUpdate.json().revision, 3);

    // 选择他人租户创建必须被 SEC/租户选择守卫拒绝。
    const crossTenantCreate = await authInject({
      method: 'POST', url: '/api/v1/role-definitions',
      headers: withAuth({ userId: 'u.tenant-b', tenantIds: ['tenant-b'] }),
      payload: { id: 'role.cross', tenantId: 'tenant-a', definitionJson: definition({ roleKey: 'cross-tenant' }) },
    });
    assert.equal(crossTenantCreate.statusCode, 403);
    assert.equal(crossTenantCreate.json().error.code, 'TENANT_ACCESS_DENIED');

    // 请求体身份不可信：自报 owner 不能覆盖服务端主体（definitionJson.ownerPrincipalId 只是被接受为 owner 管理字段，
    // 但 createdBy 与写守卫仍取认证上下文）。
    const spoofed = await authInject({
      method: 'POST', url: '/api/v1/role-definitions',
      headers: withAuth({ userId: 'u.real', tenantIds: ['tenant-a'] }),
      payload: { id: 'role.spoof', tenantId: 'tenant-a', definitionJson: definition({ roleKey: 'spoof', ownerPrincipalId: 'u.victim' }) },
    });
    assert.equal(spoofed.statusCode, 201, spoofed.body);
    assert.deepEqual(spoofed.json().createdBy, { kind: 'human', subjectId: 'u.real' });
    assert.equal(spoofed.json().ownerPrincipalId, 'u.victim');
  } finally {
    if (previous === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = previous;
  }
});

test('composition with registerV1: no duplicate routes; legacy POST /roles is readable/editable through the B API', async () => {
  const { registerV1 } = await import('../src/v1.ts');
  const composed = Fastify({ logger: false });
  registerV1(composed, pool);
  registerRoleDefinitions(composed, pool);
  await composed.ready();
  try {
    const created = await composed.inject({
      method: 'POST', url: '/api/v1/roles',
      payload: { id: 'role.v1compose', name: 'v1 创建岗位', tenantId: 'tenant-a' },
    });
    assert.equal(created.statusCode, 200, created.body);

    const read = await composed.inject({ method: 'GET', url: '/api/v1/roles/role.v1compose' });
    assert.equal(read.statusCode, 200);
    assert.equal(read.json().revision, 1);
    assert.deepEqual(read.json().definitionJson, {});

    const updated = await composed.inject({
      method: 'PUT', url: '/api/v1/roles/role.v1compose', headers: { 'if-match': '"1"' },
      payload: { definitionJson: definition({ roleKey: 'v1-compose', name: 'v1 创建岗位（编辑）' }) },
    });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(updated.json().revision, 2);
  } finally {
    await composed.close();
  }
});
