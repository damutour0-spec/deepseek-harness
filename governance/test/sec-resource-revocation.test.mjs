// TC-SEC-02：资源吊销双人复核 / 事件号 / R-05 202（真实 PostgreSQL）
// SEC-01 F1/F2/F3：租户只取自认证上下文、跨租户 403/404 + authz_log、角色无关 SoD、break-glass 独立权限与 24h 窗口。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import {
  SEC_BREAK_GLASS_WINDOW_MS,
  SEC_RESOURCE_REVOCATION_TTL_MS,
  decideResourceRevocation,
  registerSecResourceRevocation,
} from '../src/sec-resource-revocation.ts';

const DB = 'mfg_sec_revocation_test';
const USER = 'mfg';
const PASS = 'mfg';
// 数据目录按 pid + 随机后缀唯一，避免与并行测试 / 残留目录冲突。
const DATA_DIR = `.pgdata-test-sec-revocation-${process.pid}-${randomUUID().slice(0, 8)}`;

let PORT;
let epg;
let pool;
let app;

/** 动态端口：先 listen(0) 取系统分配的空闲端口，再交给嵌入式 Postgres（可用 TEST_PG_PORT_SEC_REVOCATION 覆盖）。 */
async function freePort() {
  if (process.env.TEST_PG_PORT_SEC_REVOCATION) return Number(process.env.TEST_PG_PORT_SEC_REVOCATION);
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

const list = (value, fallback) => String(value ?? fallback).split(',').map((item) => item.trim()).filter(Boolean);

async function makeApp(pool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const tenantIds = list(req.headers['x-tenants'], 'tenant-a');
    req.auth = {
      userId: String(req.headers['x-principal'] ?? 'u.ops'),
      roles: list(req.headers['x-roles'], 'admin,sec-approver'),
      permissions: list(req.headers['x-permissions'], ''),
      tenantIds,
      defaultTenantId: req.headers['x-default-tenant'] ? String(req.headers['x-default-tenant']) : (tenantIds[0] ?? null),
    };
  });
  registerSecResourceRevocation(instance, pool);
  await instance.ready();
  return instance;
}

before(async () => {
  PORT = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: DATA_DIR, user: USER, password: PASS, port: PORT, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  await client.end();
  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  // 只清理本次运行自己的数据目录。
  rmSync(fileURLToPath(new URL(`../${DATA_DIR}`, import.meta.url)), { recursive: true, force: true });
});

const inject = (options) => app.inject(options);

const BREAK_GLASS_HEADERS = { 'x-principal': 'u.sec', 'x-roles': 'sec-breakglass' };

async function openIncident(headers = { 'x-principal': 'u.ops' }, payload = {}) {
  const incident = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers, payload });
  assert.equal(incident.statusCode, 201, incident.body);
  return incident.json().securityIncidentId;
}

async function requestRevocation(resourceId, headers = { 'x-principal': 'u.ops' }) {
  const securityIncidentId = await openIncident(headers);
  const requested = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${resourceId}/revoke`, headers,
    payload: { reason: 'SECURITY_INCIDENT', securityIncidentId },
  });
  assert.equal(requested.statusCode, 202, requested.body);
  return requested.json().revocationRequestId;
}

const authzRows = async (resource, action) => (await pool.query(
  'SELECT user_id, data_scope, allowed FROM authz_log WHERE resource=$1 AND action=$2 ORDER BY id', [resource, action],
)).rows;

test('security incident sequence is tenant+day scoped and keeps external SOC reference', async () => {
  const first = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers: { 'x-principal': 'u.ops' }, payload: { reason: '证书泄露', externalIncidentRef: 'INC-1' } });
  assert.equal(first.statusCode, 201, first.body);
  assert.match(first.json().securityIncidentId, /^sec-inc-\d{8}-0001$/);
  const second = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers: { 'x-principal': 'u.ops' }, payload: { reason: '第二次' } });
  assert.equal(second.statusCode, 201, second.body);
  assert.match(second.json().securityIncidentId, /^sec-inc-\d{8}-0002$/);
  assert.equal(first.json().externalIncidentRef, 'INC-1');
});

test('R-05 returns 202 REQUESTED and leaves resource state unchanged', async () => {
  const incident = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers: { 'x-principal': 'u.ops' }, payload: {} });
  const incidentId = incident.json().securityIncidentId;
  const requested = await inject({
    method: 'POST', url: '/api/v1/market/dsh/resources/dsh-res.0194/revoke', headers: { 'x-principal': 'u.ops' },
    payload: { reason: 'SECURITY_INCIDENT', securityIncidentId: incidentId, impact: { sessions: 2 }, expectedRevision: 7 },
  });
  assert.equal(requested.statusCode, 202, requested.body);
  const body = requested.json();
  assert.equal(body.status, 'REQUESTED');
  assert.equal(body.resourceState, 'UNCHANGED');
  assert.match(body.revocationRequestId, /^rvk\./);
  assert.match(body.payloadHash, /^sha256:[0-9a-f]{64}$/);
  const ttl = new Date(body.expiresAt).getTime() - Date.now();
  assert.ok(Math.abs(ttl - SEC_RESOURCE_REVOCATION_TTL_MS) < 5000, `TTL expected ~15min, got ${ttl}ms`);
});

test('request and approve must be different principals (SOD_VIOLATION)', async () => {
  const incident = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers: { 'x-principal': 'u.ops' }, payload: {} });
  const requested = await inject({
    method: 'POST', url: '/api/v1/market/dsh/resources/dsh-res.0194/revoke', headers: { 'x-principal': 'u.ops' },
    payload: { reason: 'SECURITY_INCIDENT', securityIncidentId: incident.json().securityIncidentId },
  });
  const id = requested.json().revocationRequestId;
  const same = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: { 'x-principal': 'u.ops' }, payload: { decision: 'APPROVE' } });
  assert.equal(same.statusCode, 403, same.body);
  assert.equal(same.json().error.code, 'SOD_VIOLATION');
  const still = await inject({ method: 'GET', url: `/api/v1/sec/resource-revocations/${id}`, headers: { 'x-principal': 'u.auditor' } });
  assert.equal(still.json().status, 'REQUESTED');

  const decided = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: { 'x-principal': 'u.approver' }, payload: { decision: 'APPROVE', reason: '另一主体审批' } });
  assert.equal(decided.statusCode, 200, decided.body);
  assert.equal(decided.json().status, 'APPROVED');
  assert.equal(decided.json().approvedBy, 'u.approver');
  const again = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: { 'x-principal': 'u.approver2' }, payload: { decision: 'APPROVE' } });
  assert.equal(again.statusCode, 409, again.body);
});

test('database constraint also forbids the same principal as approver', async () => {
  await assert.rejects(
    pool.query(`INSERT INTO sec_resource_revocation
      (id, tenant_id, resource_id, reason, security_incident_id, status, payload_hash, requested_by, approved_by, expires_at)
      VALUES ('rvk.bad.sod','tenant-a','dsh-res.0194','x','sec-inc-20260101-0001','APPROVED','sha256:x','u.same','u.same', now()+interval '15 minutes')`),
    (error) => error.code === '23514' && /sec_resource_revocation_sod/.test(error.message),
  );
});

test('expired request cannot be approved', async () => {
  const incident = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers: { 'x-principal': 'u.ops' }, payload: {} });
  const requested = await inject({
    method: 'POST', url: '/api/v1/market/dsh/resources/dsh-res.0201/revoke', headers: { 'x-principal': 'u.ops' },
    payload: { reason: 'POLICY_CHANGE', securityIncidentId: incident.json().securityIncidentId },
  });
  const id = requested.json().revocationRequestId;
  await pool.query('UPDATE sec_resource_revocation SET expires_at=now()-interval \'1 minute\' WHERE id=$1', [id]);
  const decided = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: { 'x-principal': 'u.approver' }, payload: { decision: 'APPROVE' } });
  assert.equal(decided.statusCode, 410, decided.body);
  assert.equal(decided.json().error.code, 'REVOCATION_REQUEST_EXPIRED');
  // QA P1-3：410 不得回滚 EXPIRED；查询必须持久化为 EXPIRED（不是 REQUESTED）。
  const persisted = await inject({ method: 'GET', url: `/api/v1/sec/resource-revocations/${id}`, headers: { 'x-principal': 'u.auditor' } });
  assert.equal(persisted.json().status, 'EXPIRED', persisted.body);
});

test('K1: expired path updates exactly the addressed row (affected-row-count assertion)', async () => {
  const expiredId = await requestRevocation('dsh-res.k1.expired');
  const untouchedId = await requestRevocation('dsh-res.k1.untouched');
  await pool.query(
    "UPDATE sec_resource_revocation SET expires_at=now()-interval '1 minute' WHERE id=ANY($1::text[])",
    [[expiredId, untouchedId]],
  );
  const decided = await inject({
    method: 'POST', url: `/api/v1/sec/resource-revocations/${expiredId}/decide`,
    headers: { 'x-principal': 'u.approver' }, payload: { decision: 'APPROVE' },
  });
  assert.equal(decided.statusCode, 410, decided.body);
  assert.equal(decided.json().error.code, 'REVOCATION_REQUEST_EXPIRED');

  const rows = (await pool.query(
    'SELECT id, status, approved_by, rejected_by FROM sec_resource_revocation WHERE id=ANY($1::text[])',
    [[expiredId, untouchedId]],
  )).rows;
  assert.equal(rows.length, 2);
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
  assert.deepEqual(byId[expiredId], { id: expiredId, status: 'EXPIRED', approved_by: null, rejected_by: null });
  // 影响行数断言：同一批两条超期记录里只有被寻址的那一条被更新。
  assert.deepEqual(byId[untouchedId], { id: untouchedId, status: 'REQUESTED', approved_by: null, rejected_by: null });
  const affected = await pool.query(
    "SELECT count(*)::int AS n FROM sec_resource_revocation WHERE id=ANY($1::text[]) AND status='EXPIRED'",
    [[expiredId, untouchedId]],
  );
  assert.equal(affected.rows[0].n, 1);
  const decisions = await pool.query(
    'SELECT count(*)::int AS n FROM sec_resource_revocation_decision WHERE revocation_id=ANY($1::text[])',
    [[expiredId, untouchedId]],
  );
  assert.equal(decisions.rows[0].n, 0);
});

test('K1: EXPIRED update affecting 0 rows is logged/warned and fails closed instead of returning 410', async () => {
  const id = await requestRevocation('dsh-res.k1.anomaly');
  await pool.query("UPDATE sec_resource_revocation SET expires_at=now()-interval '1 minute' WHERE id=$1", [id]);
  // 用 BEFORE UPDATE 触发器让 EXPIRED 更新命中 0 行，模拟“状态没有真正写进去”。
  await pool.query('CREATE OR REPLACE FUNCTION sec_revocation_block_expire() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$');
  await pool.query(`CREATE TRIGGER sec_revocation_block_expire_trg BEFORE UPDATE ON sec_resource_revocation
    FOR EACH ROW WHEN (OLD.status='REQUESTED' AND NEW.status='EXPIRED') EXECUTE FUNCTION sec_revocation_block_expire()`);
  const logged = [];
  const logger = { error: (details, message) => logged.push({ details, message }) };
  try {
    await assert.rejects(
      decideResourceRevocation(pool, { tenantId: 'tenant-a', id, approver: 'u.approver', decision: 'APPROVE', logger }),
      (error) => error?.status === 500 && error?.code === 'REVOCATION_EXPIRE_PERSIST_FAILED',
    );
  } finally {
    await pool.query('DROP TRIGGER IF EXISTS sec_revocation_block_expire_trg ON sec_resource_revocation');
    await pool.query('DROP FUNCTION IF EXISTS sec_revocation_block_expire()');
  }
  assert.equal(logged.length, 1, 'anomaly must be logged exactly once');
  assert.equal(logged[0].details.revocationRequestId, id);
  assert.equal(logged[0].details.affectedRows, 0);
  assert.equal(logged[0].details.expectedRows, 1);
  assert.match(logged[0].message, /unexpected number of rows/);
  const unchanged = await pool.query('SELECT status, approved_by FROM sec_resource_revocation WHERE id=$1', [id]);
  assert.deepEqual(unchanged.rows[0], { status: 'REQUESTED', approved_by: null });

  // 触发器移除后同一请求可正常过期落库，证明异常路径只影响该次写入。
  const retry = await inject({
    method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`,
    headers: { 'x-principal': 'u.approver' }, payload: { decision: 'APPROVE' },
  });
  assert.equal(retry.statusCode, 410, retry.body);
  assert.equal((await pool.query('SELECT status FROM sec_resource_revocation WHERE id=$1', [id])).rows[0].status, 'EXPIRED');
});

test('break-glass executes immediately, requires incident, and post-review cannot be the same principal', async () => {
  const incident = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers: BREAK_GLASS_HEADERS, payload: { mode: 'BREAK_GLASS', externalIncidentRef: 'INC-BG-1' } });
  assert.equal(incident.statusCode, 201, incident.body);
  const incidentId = incident.json().securityIncidentId;
  assert.match(incidentId, /^sec-inc-\d{8}-\d{4}$/);
  const missing = await inject({
    method: 'POST', url: '/api/v1/sec/resource-revocations/break-glass', headers: BREAK_GLASS_HEADERS,
    payload: { resourceId: 'dsh-res.0187', reason: 'CERT_REVOKED' },
  });
  assert.equal(missing.statusCode, 422, missing.body);
  assert.equal(missing.json().error.code, 'SECURITY_INCIDENT_REQUIRED');
  const bg = await inject({
    method: 'POST', url: '/api/v1/sec/resource-revocations/break-glass', headers: BREAK_GLASS_HEADERS,
    payload: { resourceId: 'dsh-res.0187', reason: 'CERT_REVOKED', securityIncidentId: incidentId },
  });
  assert.equal(bg.statusCode, 202, bg.body);
  assert.equal(bg.json().status, 'BREAK_GLASS_EXECUTED');
  assert.equal(bg.json().resourceState, 'REVOKED');
  const id = bg.json().revocationRequestId;
  // break-glass 执行人即便同时持有审批角色，也不能做自己的事后复核。
  const same = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/post-review`, headers: { 'x-principal': 'u.sec', 'x-roles': 'sec-breakglass,security-approver' }, payload: {} });
  assert.equal(same.statusCode, 403, same.body);
  assert.equal(same.json().error.code, 'SOD_VIOLATION');
  const reviewed = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/post-review`, headers: { 'x-principal': 'u.reviewer' }, payload: { reason: '24h 内复核' } });
  assert.equal(reviewed.statusCode, 200, reviewed.body);
  assert.equal(reviewed.json().status, 'POST_REVIEWED');
});

test('list endpoint exposes REQUESTED/APPROVED for P05 resource revocation view', async () => {
  const response = await inject({ method: 'GET', url: '/api/v1/sec/resource-revocations?status=REQUESTED', headers: { 'x-principal': 'u.auditor' } });
  assert.equal(response.statusCode, 200, response.body);
  assert.ok(Array.isArray(response.json().items));
  assert.ok(response.json().items.every((item) => item.status === 'REQUESTED'));
});

// ---------------- SEC-01 F1：租户只取自认证上下文 ----------------

test('F1: body tenantId outside auth.tenantIds is rejected with 403 TENANT_ACCESS_DENIED and audited', async () => {
  const securityIncidentId = await openIncident();
  const response = await inject({
    method: 'POST', url: '/api/v1/market/dsh/resources/dsh-res.f1.body/revoke', headers: { 'x-principal': 'u.ops' },
    payload: { tenantId: 'tenant-b', reason: 'SECURITY_INCIDENT', securityIncidentId },
  });
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(response.json().error.code, 'TENANT_ACCESS_DENIED');
  const persisted = await pool.query("SELECT count(*)::int AS n FROM sec_resource_revocation WHERE resource_id='dsh-res.f1.body'");
  assert.equal(persisted.rows[0].n, 0, 'no row may be written into another tenant');
  assert.deepEqual(await authzRows('dsh_resource:dsh-res.f1.body', 'mkt.resource.revoke'), [
    { user_id: 'u.ops', data_scope: 'TENANT_ACCESS_DENIED', allowed: false },
  ]);

  const incident = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers: { 'x-principal': 'u.ops' }, payload: { tenantId: 'tenant-b' } });
  assert.equal(incident.statusCode, 403, incident.body);
  assert.equal(incident.json().error.code, 'TENANT_ACCESS_DENIED');

  const bg = await inject({
    method: 'POST', url: '/api/v1/sec/resource-revocations/break-glass', headers: BREAK_GLASS_HEADERS,
    payload: { tenantId: 'tenant-b', resourceId: 'dsh-res.f1.bg', reason: 'CERT_REVOKED', securityIncidentId },
  });
  assert.equal(bg.statusCode, 403, bg.body);
  assert.equal(bg.json().error.code, 'TENANT_ACCESS_DENIED');

  const listed = await inject({ method: 'GET', url: '/api/v1/sec/resource-revocations?tenantId=tenant-b', headers: { 'x-principal': 'u.auditor' } });
  assert.equal(listed.statusCode, 403, listed.body);
  assert.equal(listed.json().error.code, 'TENANT_ACCESS_DENIED');
});

test('F1: body tenantId inside membership is honoured (multi-tenant principal)', async () => {
  const headers = { 'x-principal': 'u.multi', 'x-tenants': 'tenant-a,tenant-c', 'x-default-tenant': 'tenant-a' };
  const incident = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers, payload: { tenantId: 'tenant-c' } });
  assert.equal(incident.statusCode, 201, incident.body);
  assert.equal(incident.json().tenantId, 'tenant-c');
  const requested = await inject({
    method: 'POST', url: '/api/v1/market/dsh/resources/dsh-res.f1.multi/revoke', headers,
    payload: { tenantId: 'tenant-c', reason: 'SECURITY_INCIDENT', securityIncidentId: incident.json().securityIncidentId },
  });
  assert.equal(requested.statusCode, 202, requested.body);
  const row = await pool.query('SELECT tenant_id FROM sec_resource_revocation WHERE id=$1', [requested.json().revocationRequestId]);
  assert.equal(row.rows[0].tenant_id, 'tenant-c');
});

test('F1: path-addressed cross-tenant revocation returns 404 and authz_log records the real reason', async () => {
  const tenantB = { 'x-principal': 'u.ops.b', 'x-tenants': 'tenant-b' };
  const id = await requestRevocation('dsh-res.f1.path', tenantB);
  const tenantAApprover = { 'x-principal': 'u.approver.a' };

  const decided = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: tenantAApprover, payload: { decision: 'APPROVE' } });
  assert.equal(decided.statusCode, 404, decided.body);
  assert.equal(decided.json().error.code, 'RESOURCE_REVOCATION_NOT_FOUND');
  const read = await inject({ method: 'GET', url: `/api/v1/sec/resource-revocations/${id}`, headers: tenantAApprover });
  assert.equal(read.statusCode, 404, read.body);
  assert.equal(read.json().error.code, 'RESOURCE_REVOCATION_NOT_FOUND');
  // 不存在的对象与跨租户对象对外完全一致（防枚举）。
  const ghost = await inject({ method: 'GET', url: '/api/v1/sec/resource-revocations/rvk.does-not-exist', headers: tenantAApprover });
  assert.equal(ghost.statusCode, 404, ghost.body);
  assert.deepEqual(ghost.json().error.code, read.json().error.code);
  // 选择器指向自己不属于的租户 → 403（选择器本身不合法），不是 404。
  const selector = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: tenantAApprover, payload: { decision: 'APPROVE', tenantId: 'tenant-b' } });
  assert.equal(selector.statusCode, 403, selector.body);
  assert.equal(selector.json().error.code, 'TENANT_ACCESS_DENIED');

  assert.deepEqual(await authzRows(`sec_resource_revocation:${id}`, 'sec.resourcerevocation.approve'), [
    { user_id: 'u.approver.a', data_scope: 'TENANT_ACCESS_DENIED', allowed: false },
    { user_id: 'u.approver.a', data_scope: 'TENANT_ACCESS_DENIED', allowed: false },
  ]);
  assert.deepEqual(await authzRows(`sec_resource_revocation:${id}`, 'sec.resourcerevocation.read'), [
    { user_id: 'u.approver.a', data_scope: 'TENANT_ACCESS_DENIED', allowed: false },
  ]);
  const still = await pool.query('SELECT status, approved_by FROM sec_resource_revocation WHERE id=$1', [id]);
  assert.deepEqual(still.rows[0], { status: 'REQUESTED', approved_by: null });

  // 同租户另一审批人可以正常处理，并写 allowed=true。
  const ok = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: { 'x-principal': 'u.approver.b', 'x-tenants': 'tenant-b' }, payload: { decision: 'APPROVE' } });
  assert.equal(ok.statusCode, 200, ok.body);
  const allowed = (await authzRows(`sec_resource_revocation:${id}`, 'sec.resourcerevocation.approve')).filter((row) => row.allowed);
  assert.deepEqual(allowed, [{ user_id: 'u.approver.b', data_scope: 'tenant:tenant-b', allowed: true }]);

  // 列表只返回认证上下文内的租户。
  const listed = await inject({ method: 'GET', url: '/api/v1/sec/resource-revocations', headers: tenantAApprover });
  assert.equal(listed.statusCode, 200, listed.body);
  assert.ok(listed.json().items.every((item) => item.tenantId === 'tenant-a'), listed.body);
});

test('F1: principal without tenant membership is rejected before any lookup', async () => {
  // x-tenants 为 ',' 表示空成员集合（未带该头时 hook 默认 tenant-a）。
  const orphan = await inject({ method: 'GET', url: '/api/v1/sec/resource-revocations/rvk.any', headers: { 'x-principal': 'u.orphan', 'x-tenants': ',' } });
  assert.equal(orphan.statusCode, 403, orphan.body);
  assert.equal(orphan.json().error.code, 'TENANT_MEMBERSHIP_REQUIRED');
  assert.deepEqual(await authzRows('sec_resource_revocation:rvk.any', 'sec.resourcerevocation.read'), [
    { user_id: 'u.orphan', data_scope: 'TENANT_MEMBERSHIP_REQUIRED', allowed: false },
  ]);
});

// ---------------- 角色 / SoD（F2） ----------------

test('roles without the permission get 403 AUTHZ_DENIED (request / decide)', async () => {
  const securityIncidentId = await openIncident();
  const viewer = { 'x-principal': 'u.viewer', 'x-roles': 'viewer' };
  const requested = await inject({
    method: 'POST', url: '/api/v1/market/dsh/resources/dsh-res.role/revoke', headers: viewer,
    payload: { reason: 'SECURITY_INCIDENT', securityIncidentId },
  });
  assert.equal(requested.statusCode, 403, requested.body);
  assert.equal(requested.json().error.code, 'AUTHZ_DENIED');
  assert.deepEqual(await authzRows('dsh_resource:dsh-res.role', 'mkt.resource.revoke'), [
    { user_id: 'u.viewer', data_scope: 'AUTHZ_DENIED', allowed: false },
  ]);

  const id = await requestRevocation('dsh-res.role2');
  const operator = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: { 'x-principal': 'u.operator', 'x-roles': 'operator' }, payload: { decision: 'APPROVE' } });
  assert.equal(operator.statusCode, 403, operator.body);
  assert.equal(operator.json().error.code, 'AUTHZ_DENIED');
  // 显式权限点可替代角色。
  const byPermission = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: { 'x-principal': 'u.perm', 'x-roles': 'viewer', 'x-permissions': 'sec.resource.revoke.approve' }, payload: { decision: 'REJECT' } });
  assert.equal(byPermission.statusCode, 200, byPermission.body);
  assert.equal(byPermission.json().status, 'REJECTED');
});

test('F2: admin / security-approver cannot self-approve or self-reject their own request (role-independent SoD)', async () => {
  for (const roles of ['admin', 'security-approver', 'admin,sec-approver,security-approver']) {
    const principal = `u.self.${roles.replace(/[^a-z]/g, '')}`;
    const headers = { 'x-principal': principal, 'x-roles': roles };
    const id = await requestRevocation(`dsh-res.sod.${principal}`, headers);
    for (const decision of ['APPROVE', 'REJECT']) {
      const self = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers, payload: { decision } });
      assert.equal(self.statusCode, 403, `${roles} ${decision}: ${self.body}`);
      assert.equal(self.json().error.code, 'SOD_VIOLATION');
    }
    // 大小写 / 空白变体同样视为同一主体。
    const variant = await inject({ method: 'POST', url: `/api/v1/sec/resource-revocations/${id}/decide`, headers: { ...headers, 'x-principal': ` ${principal.toUpperCase()} ` }, payload: { decision: 'APPROVE' } });
    assert.equal(variant.statusCode, 403, variant.body);
    assert.equal(variant.json().error.code, 'SOD_VIOLATION');
    const row = await pool.query('SELECT status, approved_by, rejected_by FROM sec_resource_revocation WHERE id=$1', [id]);
    assert.deepEqual(row.rows[0], { status: 'REQUESTED', approved_by: null, rejected_by: null });
    const decisions = await pool.query('SELECT count(*)::int AS n FROM sec_resource_revocation_decision WHERE revocation_id=$1', [id]);
    assert.equal(decisions.rows[0].n, 0);
    const denies = (await authzRows(`sec_resource_revocation:${id}`, 'sec.resourcerevocation.approve')).map((r) => r.data_scope);
    assert.deepEqual(denies, ['SOD_VIOLATION', 'SOD_VIOLATION', 'SOD_VIOLATION']);
  }
});

// ---------------- F3：break-glass 独立权限 + 24h ----------------

test('F3: break-glass without sec.resource.revoke.breakglass is rejected even for admin / approvers', async () => {
  const securityIncidentId = await openIncident(BREAK_GLASS_HEADERS, { mode: 'BREAK_GLASS' });
  for (const roles of ['admin', 'admin,sec-approver', 'security-approver', 'operator']) {
    const resourceId = `dsh-res.bg.noperm.${roles.replace(/[^a-z]/g, '')}`;
    const response = await inject({
      method: 'POST', url: '/api/v1/sec/resource-revocations/break-glass', headers: { 'x-principal': 'u.nobg', 'x-roles': roles },
      payload: { resourceId, reason: 'CERT_REVOKED', securityIncidentId },
    });
    assert.equal(response.statusCode, 403, `${roles}: ${response.body}`);
    assert.equal(response.json().error.code, 'AUTHZ_DENIED');
    assert.match(response.json().error.message, /sec\.resourcerevocation\.breakglass/);
    assert.deepEqual(await authzRows(`dsh_resource:${resourceId}`, 'sec.resourcerevocation.breakglass'), [
      { user_id: 'u.nobg', data_scope: 'AUTHZ_DENIED', allowed: false },
    ]);
  }
  const persisted = await pool.query("SELECT count(*)::int AS n FROM sec_resource_revocation WHERE resource_id LIKE 'dsh-res.bg.noperm.%'");
  assert.equal(persisted.rows[0].n, 0);

  // 显式权限点（无专门角色）可以执行。
  const byPermission = await inject({
    method: 'POST', url: '/api/v1/sec/resource-revocations/break-glass',
    headers: { 'x-principal': 'u.bg.perm', 'x-roles': 'viewer', 'x-permissions': 'sec.resource.revoke.breakglass' },
    payload: { resourceId: 'dsh-res.bg.perm', reason: 'CERT_REVOKED', securityIncidentId },
  });
  assert.equal(byPermission.statusCode, 202, byPermission.body);
});

test('F3: break-glass referencing a security incident older than 24h is rejected (fail-closed)', async () => {
  const securityIncidentId = await openIncident(BREAK_GLASS_HEADERS, { mode: 'BREAK_GLASS' });
  await pool.query(
    "UPDATE sec_security_incident SET created_at = now() - ($1::bigint * interval '1 millisecond') - interval '1 minute' WHERE tenant_id='tenant-a' AND id=$2",
    [SEC_BREAK_GLASS_WINDOW_MS, securityIncidentId],
  );
  const response = await inject({
    method: 'POST', url: '/api/v1/sec/resource-revocations/break-glass', headers: BREAK_GLASS_HEADERS,
    payload: { resourceId: 'dsh-res.bg.stale', reason: 'CERT_REVOKED', securityIncidentId },
  });
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(response.json().error.code, 'BREAK_GLASS_WINDOW_EXPIRED');
  const persisted = await pool.query("SELECT count(*)::int AS n FROM sec_resource_revocation WHERE resource_id='dsh-res.bg.stale'");
  assert.equal(persisted.rows[0].n, 0);
  assert.deepEqual(await authzRows('dsh_resource:dsh-res.bg.stale', 'sec.resourcerevocation.breakglass'), [
    { user_id: 'u.sec', data_scope: 'BREAK_GLASS_WINDOW_EXPIRED', allowed: false },
  ]);

  // 23h 的事件仍在窗口内。
  const fresh = await openIncident(BREAK_GLASS_HEADERS, { mode: 'BREAK_GLASS' });
  await pool.query("UPDATE sec_security_incident SET created_at = now() - interval '23 hours' WHERE tenant_id='tenant-a' AND id=$1", [fresh]);
  const ok = await inject({
    method: 'POST', url: '/api/v1/sec/resource-revocations/break-glass', headers: BREAK_GLASS_HEADERS,
    payload: { resourceId: 'dsh-res.bg.fresh', reason: 'CERT_REVOKED', securityIncidentId: fresh },
  });
  assert.equal(ok.statusCode, 202, ok.body);
});
