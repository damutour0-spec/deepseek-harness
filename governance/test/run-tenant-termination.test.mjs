// D-14 / SEC S9（RUN）：termination-request 与 /terminate 租户校验 + 项目计划 §6 RUN：/resume 统一 409（真实 PostgreSQL）
// 覆盖：跨租户对外 404 RUN_NOT_FOUND（authz_log 记 TENANT_ACCESS_DENIED）/ 无成员资格先校验且不泄露存在性 /
//       同租户正向用例写 allowed=true / requestTermination 事务内租户钉住 / HTTP serviceId 回调与节点证书拒绝 /
//       /resume 未认证与已认证一致 409。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { LEGACY_TASK_DEFINITION_VERSION_ID, seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';
import { registerLeaseV1 } from '../src/lease-v1.ts';
import { registerTaskRunReview, requestTermination } from '../src/task-run-review.ts';

let PORT;
const DB = 'mfg_run_tenant_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

let epg;
let pool;
let app;

const ownerA = { 'x-principal': 'u.owner-a', 'x-roles': 'admin', 'x-tenants': TENANT_A };
const operatorA = { 'x-principal': 'u.operator-a', 'x-roles': 'automation-operator', 'x-tenants': TENANT_A };
const operatorB = { 'x-principal': 'u.operator-b', 'x-roles': 'automation-operator', 'x-tenants': TENANT_B };
const adminB = { 'x-principal': 'u.admin-b', 'x-roles': 'admin', 'x-tenants': TENANT_B };
const noTenant = { 'x-principal': 'u.orphan', 'x-roles': 'system', 'x-tenants': '' };
const anonymous = { 'x-anonymous': '1' };
const node = { 'x-node-id': 'node-a' };
const serviceA = { 'x-service-principal': 'sec', 'x-service-tenant': TENANT_A };
const serviceB = { 'x-service-principal': 'sec', 'x-service-tenant': TENANT_B };

// C2（task-19）：默认 enforce 下通过 HTTP 创建 TaskRun 必须绑定真实的 market_session + market_lease。
// 本文件只补测试夹具（占位签名 lease 原文，不代表生产签发），不改变任何既有断言。
const SESSION_ID = 'ses.run.tenant';
const MARKET_LEASE_ID = 'lease.run.tenant';
const fixtureDigest = (char) => `sha256:${char.repeat(64)}`;

async function insertSessionAndLease(client) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY','u.owner-a','pos.fixture',NULL,'grant.fixture','rel.a','rm.fixture',$3,'{}'::jsonb,'{}'::jsonb,
        'dshres.fixture',$2,$4,'task-19 fixture',$5,$6,'sm.fixture',$7,$8,1)`,
    [SESSION_ID, TENANT_A, fixtureDigest('4'), fixtureDigest('5'), `idem.${SESSION_ID}`, fixtureDigest('6'), fixtureDigest('7'), MARKET_LEASE_ID],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.fixture',1,$5,'ACTIVE',1,300,now(),now() + interval '10 minutes',now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,1)`,
    [MARKET_LEASE_ID, TENANT_A, SESSION_ID, fixtureDigest('7'), `nonce.${SESSION_ID}`],
  );
}

async function makeApp(db) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    if (req.headers['x-anonymous']) return; // 未认证：不设置 req.auth
    const serviceId = req.headers['x-service-principal'];
    if (serviceId) {
      // 与 /cancel 测试对齐：服务身份只来自认证注入的 serviceId / serviceTenantId，不从 body 取租户。
      req.auth = { serviceId: String(serviceId), serviceTenantId: String(req.headers['x-service-tenant'] ?? TENANT_A) };
      return;
    }
    const nodeId = req.headers['x-node-id'];
    if (nodeId) {
      req.auth = { nodeId: String(nodeId), tenantId: TENANT_A };
      return;
    }
    const tenants = String(req.headers['x-tenants'] ?? '').split(',').filter(Boolean);
    req.auth = {
      userId: String(req.headers['x-principal'] ?? 'u.unknown'),
      roles: String(req.headers['x-roles'] ?? '').split(',').filter(Boolean),
      tenantIds: tenants,
      defaultTenantId: tenants[0],
    };
  });
  registerFleetV1(instance, db);
  registerLeaseV1(instance, db);
  registerTaskRunReview(instance, db);
  await instance.ready();
  return instance;
}

before(async () => {
  delete process.env.AUTH_DISABLED;
  PORT = process.env.TEST_PG_PORT_RUN_TENANT
    ? Number(process.env.TEST_PG_PORT_RUN_TENANT)
    : await freePort();
  epg = new EmbeddedPostgres({ databaseDir: `.pgdata-test-run-tenant-${process.pid}`, user: USER, password: PASS, port: PORT, persistent: false });
  await epg.initialise();
  await epg.start();
  PORT = epg.options.port;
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
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ('node-a','tenant-test-node',$1,'registered')`, [TENANT_A]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ('dsh-a','node-a','ready',true)`);
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','tenant-test-role',$1,'active')`, [TENANT_A]);
  await client.query(`INSERT INTO role_package (id, role_id, version_label, assets, policies) VALUES ('rp.a','role.a','1.0.0','{}'::jsonb,'{}'::jsonb)`);
  await client.query(`INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest) VALUES ('ba.a','rp.a','dsh','0.2.1-test','sha256:artifact')`);
  await client.query(`INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ('rel.a','ba.a','sha256:artifact','APPROVED')`);
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id,
        subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ('asg.a','dsh-a','role.a','rel.a','ba.a','sha256:artifact','ready',true,true,
        'grant.fx.asg.a',1,1,'rel.a','sha256:artifact','${TENANT_A}',
        'ORG_POSITION','pos.fx.a','sha256:${'9'.repeat(64)}','sha256:${'8'.repeat(64)}','ACTIVE',1)`,
  );
  await insertGrantRow(client, {
    grant_id: 'grant.fx.asg.a', tenant_id: TENANT_A, status: 'ACTIVE',
    subject_json: { type: 'ORG_POSITION', orgPositionIds: ['pos.fx.a'] },
    subject_digest: `sha256:${'9'.repeat(64)}`,
    role_package_id: 'rp.a', package_digest: `sha256:${'e'.repeat(64)}`,
    release_id: 'rel.a', release_content_digest: 'sha256:artifact',
    allowed_capabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
    capability_digest: `sha256:${'5'.repeat(64)}`,
  });
  // C2（task-19）：合法的会话 + 租约夹具，供 runAwaitingReview / run.resume 创建任务时绑定。
  await insertSessionAndLease(client);
  await seedAssembledTaskDefinitionFixture(client, { assignmentId: 'asg.a' });
  await client.end();

  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

const inject = (options) => app.inject(options);
const HIGH_RISK_TARGET = { type: 'WEBHOOK', uri: 'https://example.test/hook', dataScope: 'QMS-READ' };

async function runAwaitingReview(id) {
  // 夹具：绑定同一个合法 market_session/market_lease（默认 enforce），断言语义不变。
  const created = await inject({ method: 'POST', url: '/api/v1/task-runs', headers: ownerA, payload: { id, assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID, marketSessionId: SESSION_ID, leaseId: MARKET_LEASE_ID, input: { prompt: id }, outputTarget: HIGH_RISK_TARGET } });
  assert.equal(created.statusCode, 200, created.body);
  const dispatched = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: ownerA });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  const started = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
  assert.equal(started.statusCode, 200, started.body);
  const submitted = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/result`, headers: node, payload: { payload: { output: id } } });
  assert.equal(submitted.statusCode, 202, submitted.body); // 高风险结果进复核闸门返回 202
  assert.equal((await loadStatus(id)), 'AWAITING_REVIEW');
}

async function loadStatus(id) {
  return (await pool.query('SELECT status FROM task_run WHERE id=$1', [id])).rows[0]?.status;
}

test('S9: cross-tenant termination-request is denied, run unchanged, denial audited', async () => {
  await runAwaitingReview('run.s9.cross');
  for (const headers of [operatorB, adminB]) {
    const denied = await inject({
      method: 'POST', url: '/api/v1/task-runs/run.s9.cross/termination-request', headers,
      payload: { reason: 'SUBSCRIPTION_STOPPED', reasonRef: 'sub.cross' },
    });
    assert.equal(denied.statusCode, 404, denied.body);
    assert.equal(denied.json().error.code, 'RUN_NOT_FOUND');
  }
  assert.equal(await loadStatus('run.s9.cross'), 'AWAITING_REVIEW');
  const review = (await pool.query('SELECT status FROM review_task WHERE task_run_id=$1', ['run.s9.cross'])).rows[0];
  assert.equal(review.status, 'PENDING', 'cross-tenant request must not cancel the review task');
  const audit = (await pool.query(
    `SELECT user_id, data_scope, allowed FROM authz_log WHERE resource=$1 AND action='task.termination_request' ORDER BY id`,
    ['task_run:run.s9.cross'],
  )).rows;
  assert.deepEqual(audit.map((row) => [row.user_id, row.data_scope, row.allowed]), [
    ['u.operator-b', 'TENANT_ACCESS_DENIED', false],
    ['u.admin-b', 'TENANT_ACCESS_DENIED', false],
  ]);
  assert.ok(audit.every((row) => row.data_scope !== 'RUN_NOT_FOUND'));
});

test('S9: requester without any tenant membership is denied for existing and unknown runs', async () => {
  await runAwaitingReview('run.s9.orphan');
  for (const [label, id] of [['existing', 'run.s9.orphan'], ['unknown', 'run.s9.orphan-missing']]) {
    const denied = await inject({
      method: 'POST', url: `/api/v1/task-runs/${id}/termination-request`, headers: noTenant,
      payload: { reason: 'SUBSCRIPTION_STOPPED' },
    });
    assert.equal(denied.statusCode, 403, `${label} ${denied.body}`);
    assert.equal(denied.json().error.code, 'TENANT_MEMBERSHIP_REQUIRED', label);
  }
  assert.equal(await loadStatus('run.s9.orphan'), 'AWAITING_REVIEW');
  const audit = (await pool.query(
    `SELECT resource, data_scope, allowed FROM authz_log WHERE user_id='u.orphan' AND action='task.termination_request' ORDER BY id`,
  )).rows;
  assert.equal(audit.length, 2);
  assert.ok(audit.every((row) => row.data_scope === 'TENANT_MEMBERSHIP_REQUIRED' && row.allowed === false));
});

test('S9: unknown run returns 404 and is audited without leaking tenant', async () => {
  const missing = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.s9.none/termination-request', headers: operatorB,
    payload: { reason: 'SUBSCRIPTION_STOPPED' },
  });
  assert.equal(missing.statusCode, 404, missing.body);
  assert.equal(missing.json().error.code, 'RUN_NOT_FOUND');
  const audit = (await pool.query("SELECT data_scope, allowed FROM authz_log WHERE resource='task_run:run.s9.none' AND action='task.termination_request'")).rows;
  assert.deepEqual(audit.map((row) => [row.data_scope, row.allowed]), [['RUN_NOT_FOUND', false]]);
});

test('S9: same-tenant termination-request still follows the D3 termination chain', async () => {
  await runAwaitingReview('run.s9.same');
  const stopped = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.s9.same/termination-request', headers: operatorA,
    payload: { reason: 'SUBSCRIPTION_STOPPED', reasonRef: 'sub.same' },
  });
  assert.equal(stopped.statusCode, 200, stopped.body);
  assert.equal(stopped.json().status, 'TERMINATED');
  assert.deepEqual(stopped.json().chain, ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
  assert.equal(await loadStatus('run.s9.same'), 'TERMINATED');
  const audit = (await pool.query(
    `SELECT user_id, allowed, data_scope FROM authz_log WHERE resource='task_run:run.s9.same' AND action='task.termination_request'`,
  )).rows;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].user_id, 'u.operator-a');
  assert.equal(audit[0].allowed, true);
  assert.notEqual(audit[0].data_scope, 'RUN_NOT_FOUND');
});

test('S9: requestTermination pins tenant inside the transaction (internal callers)', async () => {
  await runAwaitingReview('run.s9.pin');
  await assert.rejects(
    requestTermination(pool, { taskRunId: 'run.s9.pin', reason: 'SUBSCRIPTION_STOPPED', actor: 'u.operator-b', scope: 'system', allowedTenantIds: [TENANT_B] }),
    (error) => error.status === 403 && error.code === 'TENANT_ACCESS_DENIED',
  );
  await assert.rejects(
    requestTermination(pool, { taskRunId: 'run.s9.pin', reason: 'SUBSCRIPTION_STOPPED', actor: 'u.orphan', scope: 'system', allowedTenantIds: [] }),
    (error) => error.status === 403 && error.code === 'TENANT_ACCESS_DENIED',
  );
  assert.equal(await loadStatus('run.s9.pin'), 'AWAITING_REVIEW');
  const ok = await requestTermination(pool, { taskRunId: 'run.s9.pin', reason: 'SUBSCRIPTION_STOPPED', actor: 'u.operator-a', scope: 'system', allowedTenantIds: [TENANT_A] });
  assert.equal(ok.status, 'TERMINATED');
});

test('S9: /terminate cross-tenant is 404, audited as task.terminate with real reason', async () => {
  await runAwaitingReview('run.s9.term.cross');
  const denied = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.s9.term.cross/terminate', headers: adminB,
    payload: { reason: 'MANUAL' },
  });
  assert.equal(denied.statusCode, 404, denied.body);
  assert.equal(denied.json().error.code, 'RUN_NOT_FOUND');
  assert.equal(await loadStatus('run.s9.term.cross'), 'AWAITING_REVIEW');
  const review = (await pool.query('SELECT status FROM review_task WHERE task_run_id=$1', ['run.s9.term.cross'])).rows[0];
  assert.equal(review.status, 'PENDING');
  const audit = (await pool.query(
    `SELECT user_id, data_scope, allowed FROM authz_log WHERE resource='task_run:run.s9.term.cross' AND action='task.terminate'`,
  )).rows;
  assert.deepEqual(audit.map((row) => [row.user_id, row.data_scope, row.allowed]), [['u.admin-b', 'TENANT_ACCESS_DENIED', false]]);
});

test('S9: /terminate same-tenant succeeds and writes authz_log allowed=true', async () => {
  await runAwaitingReview('run.s9.term.same');
  const stopped = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.s9.term.same/terminate', headers: ownerA,
    payload: { reason: 'MANUAL' },
  });
  assert.equal(stopped.statusCode, 200, stopped.body);
  assert.equal(stopped.json().status, 'TERMINATED');
  assert.equal(await loadStatus('run.s9.term.same'), 'TERMINATED');
  const audit = (await pool.query(
    `SELECT user_id, allowed FROM authz_log WHERE resource='task_run:run.s9.term.same' AND action='task.terminate'`,
  )).rows;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].user_id, 'u.owner-a');
  assert.equal(audit[0].allowed, true);
});

test('S9: /terminate without membership is 403 for existing and unknown ids', async () => {
  await runAwaitingReview('run.s9.term.orphan');
  for (const id of ['run.s9.term.orphan', 'run.s9.term.missing']) {
    const denied = await inject({
      method: 'POST', url: `/api/v1/task-runs/${id}/terminate`, headers: noTenant,
      payload: { reason: 'MANUAL' },
    });
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal(denied.json().error.code, 'TENANT_MEMBERSHIP_REQUIRED');
  }
  assert.equal(await loadStatus('run.s9.term.orphan'), 'AWAITING_REVIEW');
});

test('S9: HTTP service principal can terminate with serviceTenantId; body tenantId is ignored', async () => {
  await runAwaitingReview('run.s9.svc.ok');
  const spoofed = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.s9.svc.ok/termination-request',
    headers: serviceB,
    payload: { reason: 'SUBSCRIPTION_STOPPED', tenantId: TENANT_A },
  });
  assert.equal(spoofed.statusCode, 404, spoofed.body);
  assert.equal(spoofed.json().error.code, 'RUN_NOT_FOUND');
  assert.equal(await loadStatus('run.s9.svc.ok'), 'AWAITING_REVIEW');
  const spoofAudit = (await pool.query(
    `SELECT user_id, data_scope, allowed FROM authz_log WHERE resource='task_run:run.s9.svc.ok' AND action='task.termination_request'`,
  )).rows;
  assert.deepEqual(spoofAudit.map((row) => [row.user_id, row.data_scope, row.allowed]), [['service.sec', 'TENANT_ACCESS_DENIED', false]]);

  const ok = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.s9.svc.ok/termination-request',
    headers: serviceA,
    payload: { reason: 'SUBSCRIPTION_STOPPED', tenantId: TENANT_B, reasonRef: 'svc.ok' },
  });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().status, 'TERMINATED');
  assert.equal(await loadStatus('run.s9.svc.ok'), 'TERMINATED');
  const okAudit = (await pool.query(
    `SELECT user_id, allowed FROM authz_log WHERE resource='task_run:run.s9.svc.ok' AND action='task.termination_request' AND allowed=true`,
  )).rows;
  assert.equal(okAudit.length, 1);
  assert.equal(okAudit[0].user_id, 'service.sec');
});

test('S9: node certificate cannot call termination-request or terminate', async () => {
  await runAwaitingReview('run.s9.node');
  const requested = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.s9.node/termination-request', headers: node,
    payload: { reason: 'SUBSCRIPTION_STOPPED' },
  });
  assert.equal(requested.statusCode, 401, requested.body);
  assert.equal(requested.json().error.code, 'HUMAN_OR_SERVICE_IDENTITY_REQUIRED');
  const terminated = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.s9.node/terminate', headers: node,
    payload: { reason: 'MANUAL' },
  });
  assert.equal(terminated.statusCode, 401, terminated.body);
  assert.equal(terminated.json().error.code, 'HUMAN_IDENTITY_REQUIRED');
  assert.equal(await loadStatus('run.s9.node'), 'AWAITING_REVIEW');
});

test('plan §6 RUN: /resume returns 409 PAUSE_NOT_SUPPORTED for anonymous, same-tenant, cross-tenant and unknown ids', async () => {
  const created = await inject({ method: 'POST', url: '/api/v1/task-runs', headers: ownerA, payload: { id: 'run.resume', assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID, marketSessionId: SESSION_ID, leaseId: MARKET_LEASE_ID, input: { prompt: 'resume' } } });
  assert.equal(created.statusCode, 200, created.body);
  const before = await loadStatus('run.resume');
  const results = [];
  for (const [label, headers, id] of [
    ['anonymous', anonymous, 'run.resume'],
    ['same-tenant', ownerA, 'run.resume'],
    ['cross-tenant', adminB, 'run.resume'],
    ['anonymous-unknown', anonymous, 'run.does-not-exist'],
    ['same-tenant-unknown', ownerA, 'run.does-not-exist'],
  ]) {
    const res = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/resume`, headers, payload: { checkpointRef: 'cp.1' } });
    results.push([label, res.statusCode, res.json().error?.code]);
  }
  for (const [label, status, code] of results) {
    assert.equal(status, 409, label);
    assert.equal(code, 'PAUSE_NOT_SUPPORTED', label);
  }
  assert.equal(await loadStatus('run.resume'), before, '/resume must not transition the run');
});
