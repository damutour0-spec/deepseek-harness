// FLT S1b：DSHResource / attestation / 资源门禁（真实 PostgreSQL + HTTP，E2）
//
// 覆盖：
//   - R-20/R-01 两阶段注册挑战 + Ed25519 验签 + 租户/节点绑定 + 幂等冲突
//   - R-09/R-10/R-04 资源列表/详情/证明历史（管理面全量）
//   - R-03 心跳 v2（observed_* 只作交叉校验，不覆盖声明容量）
//   - R-05 暂停（CAS）+ SEC 审批通过后的吊销级联
//   - 资源门禁 SHR_*：未注册 / 暂停 / 吊销 / 证明过期（列表 200 空、动作 403）+ R-19 审计
//   - 容量投影 slots/maxConcurrentRuns/freeGlobal（UNKNOWN≠0）+ DELIV DshResourceSnapshot
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { generateKeyPairSync, sign as edSign } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import {
  deriveResourceId,
  evaluateRequestResourceGate,
  getDshResourceSnapshot,
  projectResourceCapacity,
  registerFltDshResources,
} from '../src/flt-dsh-resource.ts';
import { registerSecResourceRevocation } from '../src/sec-resource-revocation.ts';

const DB = 'mfg_flt_dsh_resource_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';
const DATA_DIR = `.pgdata-test-flt-resource-${process.pid}-${Date.now().toString(36)}`;

const RESOURCE_ID = deriveResourceId(TENANT, 'node-1', 'dsh-1');
const LEGACY_RESOURCE_ID = deriveResourceId(TENANT, 'node-2', 'dsh-2');
const NODE_HEADERS = { 'x-node': 'node-1' };
const ADMIN_HEADERS = { 'x-principal': 'u.ops', 'x-roles': 'admin' };

let PORT;
let epg;
let pool;
let app;
let resourcePublic;
let resourcePrivate;

const keyPair = generateKeyPairSync('ed25519');
resourcePublic = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
resourcePrivate = keyPair.privateKey;

const signPayload = (payload) => edSign(null, Buffer.from(payload, 'utf8'), resourcePrivate).toString('base64url');

function listHeader(value, fallback) {
  return String(value ?? fallback).split(',').map((item) => item.trim()).filter(Boolean);
}

function authFrom(req) {
  if (String(req.headers['x-node'] ?? '')) {
    return {
      nodeId: String(req.headers['x-node']),
      tenantId: String(req.headers['x-tenant'] ?? TENANT),
      fingerprint: String(req.headers['x-fingerprint'] ?? 'fp-node-1'),
    };
  }
  const tenantIds = listHeader(req.headers['x-tenants'], TENANT);
  return {
    userId: String(req.headers['x-principal'] ?? 'u.ops'),
    roles: listHeader(req.headers['x-roles'], 'admin'),
    permissions: listHeader(req.headers['x-permissions'], ''),
    tenantIds,
    defaultTenantId: tenantIds[0] ?? null,
  };
}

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

async function makeApp(pool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => { req.auth = authFrom(req); });
  registerFltDshResources(instance, pool);
  registerSecResourceRevocation(instance, pool);

  // 测试消费者：模拟 MKT S2 的 `/market/dsh/listings` 与动作端点，验证 FLT 门禁 HTTP 语义。
  instance.get('/api/v1/market/dsh/listings', async (req, reply) => {
    const decision = await evaluateRequestResourceGate(pool, req, { mode: 'LIST' });
    if (decision.decision === 'DENY') return reply.code(decision.httpStatus).send({ error: { code: decision.reasonCode } });
    return { items: [], gate: decision.decision, asOf: decision.asOf };
  });
  instance.post('/api/v1/market/dsh/tasks', async (req, reply) => {
    const decision = await evaluateRequestResourceGate(pool, req, { mode: 'ACTION' });
    if (!decision.allowed) {
      return reply.code(decision.httpStatus).send({ error: { code: decision.reasonCode, retryable: decision.retryable } });
    }
    return { accepted: true, resourceId: decision.resourceId };
  });
  await instance.ready();
  return instance;
}

before(async () => {
  delete process.env.AUTH_DISABLED;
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
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
  await client.query(
    `INSERT INTO node (id,name,tenant_id,status,certificate_fingerprint,enrollment_status)
     VALUES ('node-1','node-1',$1,'registered','fp-node-1','enrolled'),
            ('node-2','node-2',$1,'registered','fp-node-2','enrolled')`,
    [TENANT],
  );
  await client.query(
    `INSERT INTO runtime_instance (id,node_id,status,accept_new_tasks,runtime_version)
     VALUES ('dsh-1','node-1','ready',true,'0.2.1'),
            ('dsh-2','node-2','ready',true,'0.2.1')`,
  );
  await client.end();

  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  rmSync(fileURLToPath(new URL(`../${DATA_DIR}`, import.meta.url)), { recursive: true, force: true });
});

const inject = (options) => app.inject(options);

async function registrationChallenge() {
  return inject({
    method: 'POST',
    url: '/api/v1/market/dsh/resources/register/challenge',
    headers: NODE_HEADERS,
    payload: { tenantId: TENANT, nodeId: 'node-1', runtimeInstanceId: 'dsh-1', purpose: 'REGISTER', nodePublicKey: resourcePublic },
  });
}

async function register(overrides = {}) {
  const challenge = await registrationChallenge();
  assert.equal(challenge.statusCode, 200, challenge.body);
  const c = challenge.json();
  return inject({
    method: 'POST',
    url: '/api/v1/market/dsh/resources/register',
    headers: NODE_HEADERS,
    payload: {
      tenantId: TENANT,
      nodeId: 'node-1',
      runtimeInstanceId: 'dsh-1',
      displayName: '质量部-上海-01',
      fleetTags: ['plant-shanghai', 'quality-desk'],
      runtime: { type: 'dsh', version: '0.2.1', capabilities: ['executable', 'observable'] },
      nodePublicKey: resourcePublic,
      challengeId: c.challengeId,
      signature: signPayload(c.signatureInput),
      capacity: { maxConcurrentRuns: 4, sessionReserved: 1 },
      complianceClaims: [{ claim: 'os.windows.11', value: true, source: 'node-agent', evidenceDigest: 'sha256:evidence' }],
      ...overrides,
    },
  });
}

async function attestChallenge(resourceId = RESOURCE_ID, purpose = 'ATTEST') {
  return inject({
    method: 'POST',
    url: `/api/v1/market/dsh/resources/${resourceId}/attest/challenge`,
    headers: NODE_HEADERS,
    payload: { tenantId: TENANT, purpose },
  });
}

async function attest(resourceId = RESOURCE_ID, overrides = {}) {
  const challenge = await attestChallenge(resourceId);
  assert.equal(challenge.statusCode, 200, challenge.body);
  const c = challenge.json();
  return inject({
    method: 'POST',
    url: `/api/v1/market/dsh/resources/${resourceId}/attest`,
    headers: NODE_HEADERS,
    payload: {
      tenantId: TENANT,
      challengeId: c.challengeId,
      signature: signPayload(c.signatureInput),
      runtime: { type: 'dsh', version: '0.2.1', capabilities: ['executable', 'observable'] },
      capacity: { maxConcurrentRuns: 4, sessionReserved: 1 },
      complianceClaims: [{ claim: 'os.windows.11', value: true, source: 'node-agent' }],
      ...overrides,
    },
  });
}

test('E2-REG: R-20 挑战 + R-01 注册；Ed25519/租户/节点绑定；重复注册 409', async () => {
  const challenge = await registrationChallenge();
  assert.equal(challenge.statusCode, 200, challenge.body);
  const c = challenge.json();
  assert.match(c.challengeId, /^chl\./);
  assert.equal(c.domainSep, 'EAAGP/RESOURCE-ATTEST/v1');
  assert.equal(c.signatureInput, `EAAGP/RESOURCE-ATTEST/v1\n${TENANT}/node-1/${c.challengeId}`);

  const registered = await inject({
    method: 'POST',
    url: '/api/v1/market/dsh/resources/register',
    headers: NODE_HEADERS,
    payload: {
      tenantId: TENANT,
      nodeId: 'node-1',
      runtimeInstanceId: 'dsh-1',
      displayName: '质量部-上海-01',
      fleetTags: ['plant-shanghai', 'quality-desk'],
      runtime: { type: 'dsh', version: '0.2.1', capabilities: ['executable', 'observable'] },
      nodePublicKey: resourcePublic,
      challengeId: c.challengeId,
      signature: signPayload(c.signatureInput),
      capacity: { maxConcurrentRuns: 4, sessionReserved: 1 },
      complianceClaims: [{ claim: 'os.windows.11', value: true, source: 'node-agent', evidenceDigest: 'sha256:evidence' }],
    },
  });
  assert.equal(registered.statusCode, 200, registered.body);
  const body = registered.json();
  assert.equal(body.resourceId, RESOURCE_ID);
  assert.equal(body.registrationStatus, 'REGISTERED');
  assert.match(body.attestationDigest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(new Date(body.attestationExpiresAt).getTime() > Date.now());
  assert.equal(body.revision, 1);

  const row = await pool.query('SELECT * FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  assert.equal(row.rows[0].tenant_binding, TENANT);
  assert.equal(row.rows[0].registration_status, 'REGISTERED');
  assert.equal(row.rows[0].attestation_state, 'VALID');
  assert.deepEqual(row.rows[0].fleet_tags, ['plant-shanghai', 'quality-desk']);
  const history = await pool.query('SELECT result,expires_at FROM flt_resource_attestation WHERE resource_id=$1', [RESOURCE_ID]);
  assert.equal(history.rows.length, 1);
  assert.equal(history.rows[0].result, 'PASS');

  const duplicate = await register();
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  assert.equal(duplicate.json().error.code, 'SHR_RESOURCE_CONFLICT');

  const replay = await inject({
    method: 'POST',
    url: '/api/v1/market/dsh/resources/register',
    headers: NODE_HEADERS,
    payload: {
      tenantId: TENANT, nodeId: 'node-1', runtimeInstanceId: 'dsh-1', displayName: 'replay',
      fleetTags: [], runtime: { type: 'dsh', version: '0.2.1', capabilities: [] },
      nodePublicKey: resourcePublic, challengeId: c.challengeId, signature: signPayload(c.signatureInput),
    },
  });
  assert.equal(replay.statusCode, 409, replay.body);
  assert.equal(replay.json().error.code, 'SHR_CHALLENGE_USED');

  const crossTenant = await inject({
    method: 'POST',
    url: '/api/v1/market/dsh/resources/register/challenge',
    headers: { ...NODE_HEADERS, 'x-tenant': 'tenant-b' },
    payload: { tenantId: 'tenant-b', nodeId: 'node-1', runtimeInstanceId: 'dsh-9', nodePublicKey: resourcePublic },
  });
  assert.equal(crossTenant.statusCode, 403, crossTenant.body);
});

test('E2-READ: R-09 列表/统计/筛选、R-10 详情 ETag、R-04 证明历史', async () => {
  const filtered = await inject({
    method: 'GET',
    url: '/api/v1/market/dsh/resources?status=REGISTERED&tag=plant-shanghai&attestation=valid&include=summary',
    headers: ADMIN_HEADERS,
  });
  assert.equal(filtered.statusCode, 200, filtered.body);
  const listBody = filtered.json();
  assert.equal(listBody.items.length, 1);
  assert.equal(listBody.items[0].resourceId, RESOURCE_ID);
  assert.equal(listBody.items[0].registrationStatus, 'REGISTERED');
  assert.equal(listBody.items[0].attestation.state, 'VALID');
  assert.equal(listBody.items[0].capacity.slots, 4);
  assert.equal(listBody.items[0].capacity.globalActiveRuns, 0);
  assert.equal(listBody.items[0].capacity.freeGlobal, 3);
  assert.equal(listBody.summary.visible, 1);
  assert.equal(listBody.summary.gateAvailable, 1);
  assert.equal(listBody.summary.pending, 0);
  assert.ok(listBody.asOf);

  const badFilter = await inject({ method: 'GET', url: '/api/v1/market/dsh/resources?status=NOPE', headers: ADMIN_HEADERS });
  assert.equal(badFilter.statusCode, 400);
  assert.equal(badFilter.json().error.code, 'FLT_FILTER_INVALID');

  const detail = await inject({ method: 'GET', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}`, headers: ADMIN_HEADERS });
  assert.equal(detail.statusCode, 200, detail.body);
  const d = detail.json();
  assert.equal(d.resourceId, RESOURCE_ID);
  assert.equal(d.registration.status, 'REGISTERED');
  assert.equal(d.registration.nodeKeyId, bodyKeyId(await pool.query('SELECT node_key_id FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID])));
  assert.equal(d.gateDecision.eligible, true);
  assert.equal(d.health.state, 'UNKNOWN'); // 尚未心跳
  assert.equal(d.capacity.slots, 4);
  assert.deepEqual(d.assignments, []);
  assert.equal(detail.headers.etag, '"res-1"');
  const notModified = await inject({
    method: 'GET', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}`,
    headers: { ...ADMIN_HEADERS, 'if-none-match': '"res-1"' },
  });
  assert.equal(notModified.statusCode, 304);

  const attestation = await inject({ method: 'GET', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/attestation`, headers: ADMIN_HEADERS });
  assert.equal(attestation.statusCode, 200, attestation.body);
  const att = attestation.json();
  assert.equal(att.attestation.state, 'VALID');
  assert.equal(att.attestation.complianceMode, 'informational');
  assert.equal(att.history.length, 1);
  assert.equal(att.history[0].result, 'PASS');
  assert.equal(att.policy.ttlSeconds, 43200);

  const missing = await inject({ method: 'GET', url: '/api/v1/market/dsh/resources/dshres.none/missing-thing', headers: ADMIN_HEADERS });
  assert.equal(missing.statusCode, 404);
});

function bodyKeyId(result) {
  return result.rows[0].node_key_id;
}

test('E2-HEARTBEAT: R-03 心跳只写 observed_*，声明容量不被覆盖；旧 sequence 标记 stale', async () => {
  const digestRow = await pool.query('SELECT attestation_digest FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  const digest = digestRow.rows[0].attestation_digest;

  const first = await inject({
    method: 'POST',
    url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/heartbeat`,
    headers: NODE_HEADERS,
    payload: {
      tenantId: TENANT,
      attestationDigest: digest,
      runtimeVersion: '0.2.1',
      capacity: { maxConcurrentRuns: 99, activeRuns: 1, queueDepth: 0 },
      assignments: [{ assignmentId: 'asg.quality-desk', state: 'ready', acceptNewTasks: true }],
      sessionLeases: [{ leaseId: 'lease.001', sequence: 3 }],
      observedAt: new Date().toISOString(),
      sequence: 5,
    },
  });
  assert.equal(first.statusCode, 200, first.body);
  const body = first.json();
  assert.equal(body.health, 'ONLINE');
  assert.equal(body.attestationMatched, true);
  assert.equal(body.staleSequence, false);
  assert.equal(body.leaseCheck, 'NOT_AVAILABLE');
  assert.deepEqual(body.duplicateLeaseIds, []);

  const row = await pool.query('SELECT capacity,observed_capacity,heartbeat_sequence,last_seen FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  assert.equal(row.rows[0].capacity.maxConcurrentRuns, 4, '心跳不得覆盖声明容量');
  assert.equal(row.rows[0].observed_capacity.maxConcurrentRuns, 99);
  assert.equal(Number(row.rows[0].heartbeat_sequence), 5);
  assert.ok(row.rows[0].last_seen);

  const stale = await inject({
    method: 'POST',
    url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/heartbeat`,
    headers: NODE_HEADERS,
    payload: { tenantId: TENANT, attestationDigest: digest, sequence: 3 },
  });
  assert.equal(stale.statusCode, 200, stale.body);
  assert.equal(stale.json().staleSequence, true);

  const mismatch = await inject({
    method: 'POST',
    url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/heartbeat`,
    headers: NODE_HEADERS,
    payload: { tenantId: TENANT, attestationDigest: 'sha256:deadbeef', sequence: 6 },
  });
  assert.equal(mismatch.statusCode, 200, mismatch.body);
  assert.equal(mismatch.json().attestationMatched, false, 'digest 不一致只告警，不静默吊销');

  const snapshot = await getDshResourceSnapshot(pool, { tenantId: TENANT, resourceId: RESOURCE_ID });
  assert.equal(snapshot.status, 'REGISTERED');
  assert.equal(snapshot.runtimeVersion, '0.2.1');
  assert.match(snapshot.attestationDigest, /^sha256:/);

  const capacity = await projectResourceCapacity(pool, { tenantId: TENANT, resourceId: RESOURCE_ID });
  assert.equal(capacity.slots, 4);
  assert.equal(capacity.maxConcurrentRuns, 4);
  assert.equal(capacity.activeRunsGlobal, 0);
  assert.equal(capacity.freeGlobal, 3);
  assert.equal(capacity.availableSlots, 3);
  assert.equal(capacity.observed.activeRuns, 1, '节点自报容量只作交叉校验');
});

test('E2-GATE-ALLOW: 已注册资源动作放行；列表 200 空 + 审计 ALLOW_EMPTY/ALLOW', async () => {
  const action = await inject({
    method: 'POST', url: '/api/v1/market/dsh/tasks', headers: NODE_HEADERS,
    payload: { tenantId: TENANT },
  });
  assert.equal(action.statusCode, 200, action.body);
  assert.equal(action.json().accepted, true);
  assert.equal(action.json().resourceId, RESOURCE_ID);

  const list = await inject({ method: 'GET', url: '/api/v1/market/dsh/listings', headers: NODE_HEADERS });
  assert.equal(list.statusCode, 200, list.body);
  assert.deepEqual(list.json().items, []);
  assert.equal(list.json().gate, 'ALLOW');

  const events = await pool.query(
    "SELECT decision,reason_code,action,request_id FROM flt_resource_access_event WHERE resource_id=$1 ORDER BY occurred_at",
    [RESOURCE_ID],
  );
  const allowed = events.rows.filter((row) => row.decision === 'ALLOW');
  assert.ok(allowed.length >= 2, JSON.stringify(events.rows));
  assert.ok(allowed.every((row) => row.reason_code === null));
  assert.ok(allowed.every((row) => row.action === 'POST /api/v1/market/dsh/tasks' || row.action === 'GET /api/v1/market/dsh/listings'));
  assert.ok(allowed.every((row) => row.request_id), 'requestId 必须入审计');
});

test('E2-ATTEST-EXPIRED: 证明 TTL 到期 → 动作 403 SHR_ATTESTATION_EXPIRED(retryable) / 列表 200 空；复证恢复', async () => {
  await pool.query(
    "UPDATE flt_dsh_resource SET attestation_expires_at=now() - interval '1 hour', attestation_state='VALID' WHERE resource_id=$1",
    [RESOURCE_ID],
  );

  const action = await inject({ method: 'POST', url: '/api/v1/market/dsh/tasks', headers: NODE_HEADERS, payload: { tenantId: TENANT } });
  assert.equal(action.statusCode, 403, action.body);
  assert.equal(action.json().error.code, 'SHR_ATTESTATION_EXPIRED');
  assert.equal(action.json().error.retryable, true);

  const list = await inject({ method: 'GET', url: '/api/v1/market/dsh/listings', headers: NODE_HEADERS });
  assert.equal(list.statusCode, 200, list.body);
  assert.deepEqual(list.json().items, []);
  assert.equal(list.json().gate, 'ALLOW_EMPTY');

  const detail = await inject({ method: 'GET', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}`, headers: ADMIN_HEADERS });
  assert.equal(detail.json().gateDecision.eligible, false);
  assert.equal(detail.json().gateDecision.reasonCode, 'SHR_ATTESTATION_EXPIRED');
  assert.equal(detail.json().health.state, 'ATTEST_EXPIRED');

  const adminList = await inject({ method: 'GET', url: '/api/v1/market/dsh/resources?attestation=expired', headers: ADMIN_HEADERS });
  assert.equal(adminList.json().items.length, 1, '管理面仍可见过期资源（不是 404/空）');

  const renewed = await attest(RESOURCE_ID, { capacity: { maxConcurrentRuns: 6, reservedForSession: 2 } });
  assert.equal(renewed.statusCode, 200, renewed.body);
  assert.equal(renewed.json().attestationVersion, 2);
  const renewedRow = await pool.query('SELECT attestation_expires_at,capacity FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  assert.ok(new Date(renewedRow.rows[0].attestation_expires_at).getTime() > Date.now());
  assert.equal(renewedRow.rows[0].capacity.maxConcurrentRuns, 6);

  const allowed = await inject({ method: 'POST', url: '/api/v1/market/dsh/tasks', headers: NODE_HEADERS, payload: { tenantId: TENANT } });
  assert.equal(allowed.statusCode, 200, allowed.body);

  const capacity = await projectResourceCapacity(pool, { tenantId: TENANT, resourceId: RESOURCE_ID });
  assert.equal(capacity.slots, 6);
  assert.equal(capacity.sessionReserved, 2);
  assert.equal(capacity.freeGlobal, 4);
});

test('E2-ATTEST-INVALID: 验签失败 403 且不延长有效期；状态 INVALID_SECURITY → 门禁 fail-closed', async () => {
  const before = await pool.query('SELECT attestation_expires_at,attestation_version FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  const challenge = await attestChallenge();
  assert.equal(challenge.statusCode, 200, challenge.body);
  const c = challenge.json();
  const bad = await inject({
    method: 'POST',
    url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/attest`,
    headers: NODE_HEADERS,
    payload: { tenantId: TENANT, challengeId: c.challengeId, signature: signPayload('not-the-challenge') },
  });
  assert.equal(bad.statusCode, 403, bad.body);
  assert.equal(bad.json().error.code, 'SHR_ATTESTATION_INVALID');

  const afterRow = await pool.query('SELECT attestation_expires_at,attestation_version,attestation_state FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  assert.equal(new Date(afterRow.rows[0].attestation_expires_at).toISOString(), new Date(before.rows[0].attestation_expires_at).toISOString(), '失败不延长');
  assert.equal(Number(afterRow.rows[0].attestation_version), Number(before.rows[0].attestation_version));
  assert.equal(afterRow.rows[0].attestation_state, 'INVALID_SECURITY');
  const failures = await pool.query("SELECT * FROM flt_resource_attestation WHERE resource_id=$1 AND result='FAIL'", [RESOURCE_ID]);
  assert.equal(failures.rows.length, 1);
  assert.equal(failures.rows[0].error_class, 'VERIFY_SIGNATURE');

  const denied = await inject({ method: 'POST', url: '/api/v1/market/dsh/tasks', headers: NODE_HEADERS, payload: { tenantId: TENANT } });
  assert.equal(denied.statusCode, 403, denied.body);
  assert.equal(denied.json().error.code, 'SHR_ATTESTATION_INVALID');
  assert.equal(denied.json().error.retryable, false);

  const recovered = await attest();
  assert.equal(recovered.statusCode, 200, recovered.body);
  assert.equal(recovered.json().attestationState, 'VALID');
});

test('E2-SUSPEND: R-05 CAS（428/409）、暂停后动作 403/心跳 403、管理面仍可见 + R-19 DENY', async () => {
  const row = await pool.query('SELECT revision FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  const revision = Number(row.rows[0].revision);

  const missing = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/suspend`, headers: ADMIN_HEADERS,
    payload: { reason: '维护窗口', reasonClass: 'MAINTENANCE' },
  });
  assert.equal(missing.statusCode, 428, missing.body);
  assert.equal(missing.json().error.code, 'FLT_PRECONDITION_REQUIRED');

  const conflict = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/suspend`, headers: ADMIN_HEADERS,
    payload: { reason: '维护窗口', reasonClass: 'MAINTENANCE', expectedRevision: revision - 1 },
  });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json().error.code, 'FLT_RESOURCE_REVISION_CONFLICT');
  assert.equal(conflict.json().error.details.currentRevision, revision);

  const securityMissingIncident = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/suspend`, headers: ADMIN_HEADERS,
    payload: { reason: '安全事件', reasonClass: 'SECURITY', expectedRevision: revision },
  });
  assert.equal(securityMissingIncident.statusCode, 400, securityMissingIncident.body);
  assert.equal(securityMissingIncident.json().error.code, 'FLT_SECURITY_INCIDENT_REQUIRED');

  const suspended = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/suspend`, headers: ADMIN_HEADERS,
    payload: { reason: '维护窗口', reasonClass: 'MAINTENANCE', expectedRevision: revision },
  });
  assert.equal(suspended.statusCode, 200, suspended.body);
  assert.equal(suspended.json().registrationStatus, 'SUSPENDED');
  assert.equal(suspended.json().cascade.acceptNewTasks, false);
  assert.equal(suspended.json().cascade.leasesToRevoke, null, '不伪造下游级联计数');

  const action = await inject({ method: 'POST', url: '/api/v1/market/dsh/tasks', headers: NODE_HEADERS, payload: { tenantId: TENANT } });
  assert.equal(action.statusCode, 403, action.body);
  assert.equal(action.json().error.code, 'SHR_RESOURCE_SUSPENDED');

  const heartbeat = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/heartbeat`, headers: NODE_HEADERS,
    payload: { tenantId: TENANT, sequence: 7 },
  });
  assert.equal(heartbeat.statusCode, 403, heartbeat.body);
  assert.equal(heartbeat.json().error.code, 'SHR_RESOURCE_SUSPENDED');

  const list = await inject({ method: 'GET', url: '/api/v1/market/dsh/resources?status=SUSPENDED', headers: ADMIN_HEADERS });
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().items.length, 1);
  assert.equal(list.json().items[0].registrationStatus, 'SUSPENDED');

  const access = await inject({
    method: 'GET', url: '/api/v1/market/dsh/resource-access-events?decision=DENY&reasonCode=SHR_RESOURCE_SUSPENDED',
    headers: ADMIN_HEADERS,
  });
  assert.equal(access.statusCode, 200, access.body);
  assert.ok(access.json().items.length >= 1, access.body);
  assert.ok(access.json().items.every((item) => item.decision === 'DENY' && item.reasonCode === 'SHR_RESOURCE_SUSPENDED'));
  assert.ok(access.json().items.every((item) => item.auditRef && item.statusAtTime === 'SUSPENDED'));
});

test('E2-REVOKE: R-05 202 REQUESTED 不改状态；SEC 审批通过后资源共享置 REVOKED，门禁 403', async () => {
  const incident = await inject({ method: 'POST', url: '/api/v1/sec/security-incidents', headers: ADMIN_HEADERS, payload: { reason: '密钥泄露' } });
  assert.equal(incident.statusCode, 201, incident.body);
  const securityIncidentId = incident.json().securityIncidentId;
  const revisionRow = await pool.query('SELECT revision FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  const currentRevision = Number(revisionRow.rows[0].revision);

  const badConfirm = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/revoke`, headers: ADMIN_HEADERS,
    payload: { reason: 'SECURITY_INCIDENT', securityIncidentId, confirmResourceId: 'dshres.other' },
  });
  assert.equal(badConfirm.statusCode, 400, badConfirm.body);
  assert.equal(badConfirm.json().error.code, 'FLT_RESOURCE_CONFIRM_MISMATCH');

  const badRevision = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/revoke`, headers: ADMIN_HEADERS,
    payload: { reason: 'SECURITY_INCIDENT', securityIncidentId, expectedRevision: currentRevision - 1 },
  });
  assert.equal(badRevision.statusCode, 409, badRevision.body);
  assert.equal(badRevision.json().error.code, 'FLT_RESOURCE_REVISION_CONFLICT');
  assert.equal(badRevision.json().error.details.currentRevision, currentRevision);

  const requested = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}/revoke`, headers: ADMIN_HEADERS,
    payload: { reason: 'SECURITY_INCIDENT', securityIncidentId, confirmResourceId: RESOURCE_ID, expectedRevision: currentRevision },
  });
  assert.equal(requested.statusCode, 202, requested.body);
  assert.equal(requested.json().status, 'REQUESTED');
  assert.equal(requested.json().resourceState, 'UNCHANGED');
  const unchanged = await pool.query('SELECT registration_status FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  assert.equal(unchanged.rows[0].registration_status, 'SUSPENDED');

  const decided = await inject({
    method: 'POST', url: `/api/v1/sec/resource-revocations/${requested.json().revocationRequestId}/decide`,
    headers: { 'x-principal': 'u.approver', 'x-roles': 'sec-approver' },
    payload: { decision: 'APPROVE', reason: '双人复核通过' },
  });
  assert.equal(decided.statusCode, 200, decided.body);
  assert.equal(decided.json().resource.applied, true);
  assert.equal(decided.json().resource.registrationStatus, 'REVOKED');
  assert.equal(decided.json().resource.cascade.acceptNewTasks, false);

  const revoked = await pool.query('SELECT registration_status,revoked_reason,revocation_request_id FROM flt_dsh_resource WHERE resource_id=$1', [RESOURCE_ID]);
  assert.equal(revoked.rows[0].registration_status, 'REVOKED');
  assert.equal(revoked.rows[0].revocation_request_id, requested.json().revocationRequestId);

  const action = await inject({ method: 'POST', url: '/api/v1/market/dsh/tasks', headers: NODE_HEADERS, payload: { tenantId: TENANT } });
  assert.equal(action.statusCode, 403, action.body);
  assert.equal(action.json().error.code, 'SHR_RESOURCE_REVOKED');

  const attest = await attestChallenge();
  assert.equal(attest.statusCode, 403, attest.body);
  assert.equal(attest.json().error.code, 'SHR_RESOURCE_REVOKED');
});

test('E2-GATE-UNREG: 未注册 403 SHR_RESOURCE_NOT_REGISTERED、列表 200 空；跨节点/跨租户', async () => {
  const unregistered = await inject({ method: 'POST', url: '/api/v1/market/dsh/tasks', headers: { 'x-node': 'node-2' }, payload: {} });
  assert.equal(unregistered.statusCode, 403, unregistered.body);
  assert.equal(unregistered.json().error.code, 'SHR_RESOURCE_NOT_REGISTERED');

  const list = await inject({ method: 'GET', url: '/api/v1/market/dsh/listings', headers: { 'x-node': 'node-2' } });
  assert.equal(list.statusCode, 200, list.body);
  assert.deepEqual(list.json().items, []);
  assert.equal(list.json().gate, 'ALLOW_EMPTY');

  const crossNode = await inject({
    method: 'POST', url: '/api/v1/market/dsh/tasks',
    headers: { 'x-node': 'node-2', 'x-dsh-resource-id': RESOURCE_ID }, payload: {},
  });
  assert.equal(crossNode.statusCode, 403, crossNode.body);
  assert.equal(crossNode.json().error.code, 'SHR_ATTESTATION_INVALID');

  const crossTenantDetail = await inject({
    method: 'GET', url: `/api/v1/market/dsh/resources/${RESOURCE_ID}`,
    headers: { 'x-principal': 'u.other', 'x-roles': 'admin', 'x-tenants': 'tenant-b' },
  });
  assert.equal(crossTenantDetail.statusCode, 404, crossTenantDetail.body);
  assert.equal(crossTenantDetail.json().error.code, 'FLT_RESOURCE_NOT_FOUND');

  const crossTenantList = await inject({
    method: 'GET', url: '/api/v1/market/dsh/resources',
    headers: { 'x-principal': 'u.other', 'x-roles': 'admin', 'x-tenants': 'tenant-b' },
  });
  assert.equal(crossTenantList.statusCode, 200, crossTenantList.body);
  assert.deepEqual(crossTenantList.json().items, []);
});

test('E2-CAPACITY-UNKNOWN: 未上报容量 → slots/freeGlobal=null（不是 0）；legacyInstance 可列', async () => {
  await pool.query(
    `INSERT INTO flt_dsh_resource
       (resource_id,tenant_id,node_id,runtime_instance_id,display_name,fleet_tags,runtime,registration_status,
        tenant_binding,node_key_id,node_public_key,attestation_digest,attested_at,attestation_expires_at,
        attestation_version,attestation_state,capacity,revision)
     VALUES ($1,$2,'node-2','dsh-2','质量部-北京-02','{}','{"type":"dsh","version":"0.2.1","capabilities":[]}'::jsonb,
             'REGISTERED',$2,'key.unknown-capacity',$3,$4,now(),now()+interval '12 hours',1,'VALID',NULL,1)`,
    [LEGACY_RESOURCE_ID, TENANT, resourcePublic, 'sha256:' + 'a'.repeat(64)],
  );
  await pool.query(
    "INSERT INTO runtime_instance (id,node_id,status,accept_new_tasks,runtime_version) VALUES ('dsh-legacy','node-1','ready',true,'0.2.0') ON CONFLICT (id) DO NOTHING",
  );

  const projection = await projectResourceCapacity(pool, { tenantId: TENANT, resourceId: LEGACY_RESOURCE_ID });
  assert.equal(projection.slots, null, 'UNKNOWN 不得填 0');
  assert.equal(projection.maxConcurrentRuns, null);
  assert.equal(projection.freeGlobal, null);
  assert.equal(projection.sessionReservedSource, 'UNKNOWN');
  assert.equal(projection.reasonCode, 'FLT_CAPACITY_UNKNOWN');

  const detail = await inject({ method: 'GET', url: `/api/v1/market/dsh/resources/${LEGACY_RESOURCE_ID}`, headers: ADMIN_HEADERS });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().capacity, null);
  assert.equal(detail.json().gateDecision.eligible, true);

  const all = await inject({ method: 'GET', url: '/api/v1/market/dsh/resources', headers: ADMIN_HEADERS });
  assert.equal(all.json().items.length, 2);
  assert.ok(all.json().items.every((item) => item.legacyInstance === false));

  const legacy = await inject({ method: 'GET', url: '/api/v1/market/dsh/resources?legacyInstance=true', headers: ADMIN_HEADERS });
  assert.equal(legacy.statusCode, 200, legacy.body);
  assert.equal(legacy.json().items.length, 1, legacy.body);
  assert.equal(legacy.json().items[0].legacyInstance, true);
  assert.equal(legacy.json().items[0].runtimeInstanceId, 'dsh-legacy');
  assert.equal(legacy.json().items[0].resourceId, null);

  const snapshotMissing = await getDshResourceSnapshot(pool, { tenantId: 'tenant-b', resourceId: LEGACY_RESOURCE_ID });
  assert.equal(snapshotMissing, null, '跨租户快照必须 fail-closed');
});

test('E2-AUDIT: R-19 过滤/范围限制；角色无权读 403 AUTHZ_DENIED', async () => {
  const denied = await inject({
    method: 'GET', url: '/api/v1/market/dsh/resource-access-events?decision=DENY', headers: ADMIN_HEADERS,
  });
  assert.equal(denied.statusCode, 200, denied.body);
  assert.ok(denied.json().items.length >= 1);
  assert.ok(denied.json().items.every((item) => item.decision === 'DENY'));

  const tooWide = await inject({
    method: 'GET',
    url: `/api/v1/market/dsh/resource-access-events?from=${new Date(Date.now() - 100 * 24 * 3600 * 1000).toISOString()}&to=${new Date().toISOString()}`,
    headers: ADMIN_HEADERS,
  });
  assert.equal(tooWide.statusCode, 400, tooWide.body);
  assert.equal(tooWide.json().error.code, 'FLT_AUDIT_RANGE_TOO_WIDE');

  const viewer = await inject({
    method: 'GET', url: '/api/v1/market/dsh/resources',
    headers: { 'x-principal': 'u.viewer', 'x-roles': 'viewer' },
  });
  assert.equal(viewer.statusCode, 200, viewer.body);

  const deniedRole = await inject({
    method: 'GET', url: '/api/v1/market/dsh/resources',
    headers: { 'x-principal': 'u.nobody', 'x-roles': 'guest' },
  });
  assert.equal(deniedRole.statusCode, 403, deniedRole.body);
  assert.equal(deniedRole.json().error.code, 'AUTHZ_DENIED');

  const deniedSuspend = await inject({
    method: 'POST', url: `/api/v1/market/dsh/resources/${LEGACY_RESOURCE_ID}/suspend`,
    headers: { 'x-principal': 'u.viewer', 'x-roles': 'viewer' },
    payload: { reason: 'x', reasonClass: 'MAINTENANCE', expectedRevision: 1 },
  });
  assert.equal(deniedSuspend.statusCode, 403, deniedSuspend.body);
});
