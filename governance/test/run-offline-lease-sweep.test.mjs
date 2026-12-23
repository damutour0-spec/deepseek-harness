// TC-P1-CLOSE-RUN-01：OQ-52 Q4 一期写入 TERMINATED_UNCERTAIN（节点离线且 Lease 到期的系统 sweep 收口，真实 PostgreSQL）
// 覆盖：两段收口（TERMINATING → 证据截止后 TERMINATED_UNCERTAIN）/ 三种来源状态 / CANCEL_REQUESTED 新边仅 sweep 可走 /
//       迟到上报 409 + 证据 + 审计且终态不变 / 终态不可回退 / 并发与乱序不倒退 / 默认候选判定保守 / sweep 端点鉴权。
// TC-P1-CLOSE-RUN-02（2026-11-14）：默认候选判定按 li 2026-11-14 09:29 裁定（decision-log L503–542）改为 node.last_seen 超过 300 秒，
//       不要求任务级 Lease；补 299/301 秒边界、无 Lease 收口、绑定 Lease 吊销、非来源状态不收口。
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
import {
  assertSystemSweepTransition,
  assertTaskRunTransition,
  canSystemSweepTransition,
  canTransition,
} from '../src/task-run-state.ts';
import {
  OFFLINE_NODE_THRESHOLD_ENV,
  OFFLINE_NODE_THRESHOLD_SECONDS,
  OFFLINE_SWEEP_PATH,
  createNodeOfflineCandidateSelector,
  defaultOfflineLeaseCandidateSelector,
  defaultOfflineNodeCandidateSelector,
  offlineNodeThresholdSeconds,
  registerTaskRunOfflineSweep,
  sweepOfflineLeaseExpiry,
} from '../src/task-run-offline-sweep.ts';

let PORT;
const DB = 'mfg_run_offline_sweep_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const TENANT_C = 'tenant-c';
const DEADLINE_MS = 30_000;

let epg;
let pool;
let app;

const ownerA = { 'x-principal': 'u.owner-a', 'x-roles': 'admin', 'x-tenants': TENANT_A };
const operatorB = { 'x-principal': 'u.operator-b', 'x-roles': 'automation-operator', 'x-tenants': TENANT_B };
const adminB = { 'x-principal': 'u.admin-b', 'x-roles': 'admin', 'x-tenants': TENANT_B };
const reviewerB = { 'x-principal': 'u.reviewer-b', 'x-roles': 'reviewer', 'x-tenants': TENANT_B };
const anonymous = { 'x-anonymous': '1' };
const node = { 'x-node-id': 'node-a' };
const serviceB = { 'x-service-principal': 'sec', 'x-service-tenant': TENANT_B };

// C2（task-19）：默认 enforce 下通过 HTTP 创建 TaskRun 必须绑定真实的 market_session + market_lease。
// 本文件只补测试夹具（占位签名 lease 原文，不代表生产签发），不改变任何既有断言。
const SESSION_A = 'ses.run.offline';
const MARKET_LEASE_A = 'lease.run.offline';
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
    [SESSION_A, TENANT_A, fixtureDigest('4'), fixtureDigest('5'), `idem.${SESSION_A}`, fixtureDigest('6'), fixtureDigest('7'), MARKET_LEASE_A],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.fixture',1,$5,'ACTIVE',1,300,now(),now() + interval '10 minutes',now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,1)`,
    [MARKET_LEASE_A, TENANT_A, SESSION_A, fixtureDigest('7'), `nonce.${SESSION_A}`],
  );
}

async function makeApp(db) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    if (req.headers['x-anonymous']) return;
    const serviceId = req.headers['x-service-principal'];
    if (serviceId) {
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
  registerTaskRunOfflineSweep(instance, db);
  await instance.ready();
  return instance;
}

before(async () => {
  delete process.env.AUTH_DISABLED;
  PORT = process.env.TEST_PG_PORT_RUN_OFFLINE
    ? Number(process.env.TEST_PG_PORT_RUN_OFFLINE)
    : await freePort();
  epg = new EmbeddedPostgres({ databaseDir: `.pgdata-test-run-offline-${process.pid}`, user: USER, password: PASS, port: PORT, persistent: false });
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
  // 租户 A：走真实 HTTP 链路建运行（node-a / dsh-a）
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ('node-a','offline-sweep-node',$1,'registered')`, [TENANT_A]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ('dsh-a','node-a','ready',true)`);
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','offline-sweep-role',$1,'active')`, [TENANT_A]);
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
  // C2（task-19）：合法的会话 + 租约夹具，供 makeRun 通过 HTTP 创建任务时绑定。
  await insertSessionAndLease(client);
  await seedAssembledTaskDefinitionFixture(client, { assignmentId: 'asg.a' });
  // 租户 B：默认候选判定与端点用例（li 2026-11-14 09:29 裁定：node.last_seen 超过 300 秒判定离线）
  // node-b-off：10 分钟前心跳（离线），实例 last_heartbeat 刚刚更新（证明不再看实例心跳）；
  // node-b-on：刚心跳（在线）；node-b-never：last_seen 为 NULL（从未心跳，保守不收口）。
  await client.query(`INSERT INTO node (id, name, tenant_id, status, last_seen) VALUES ('node-b-off','b-off',$1,'registered', now() - interval '10 minutes')`, [TENANT_B]);
  await client.query(`INSERT INTO node (id, name, tenant_id, status, last_seen) VALUES ('node-b-on','b-on',$1,'registered', now())`, [TENANT_B]);
  await client.query(`INSERT INTO node (id, name, tenant_id, status, last_seen) VALUES ('node-b-never','b-never',$1,'registered', NULL)`, [TENANT_B]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks, last_heartbeat) VALUES ('dsh-b-off','node-b-off','ready',true, now())`);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ('dsh-b-on','node-b-on','ready',true)`);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ('dsh-b-never','node-b-never','ready',true)`);
  const runsB = [
    ['run.b.off.nolease', 'dsh-b-off', 'RUNNING'],
    ['run.b.off.lease', 'dsh-b-off', 'RUNNING'],
    ['run.b.off.dispatching', 'dsh-b-off', 'DISPATCHING'],
    ['run.b.off.cancelreq', 'dsh-b-off', 'CANCEL_REQUESTED'],
    ['run.b.off.pending', 'dsh-b-off', 'PENDING'],
    ['run.b.off.awaiting', 'dsh-b-off', 'AWAITING_REVIEW'],
    ['run.b.off.done', 'dsh-b-off', 'COMPLETED'],
    ['run.b.off.terminated', 'dsh-b-off', 'TERMINATED'],
    ['run.b.on.running', 'dsh-b-on', 'RUNNING'],
    ['run.b.never.running', 'dsh-b-never', 'RUNNING'],
  ];
  for (const [id, instance, status] of runsB) {
    await client.query('INSERT INTO task_run (id, runtime_instance_id, status) VALUES ($1,$2,$3)', [id, instance, status]);
  }
  // 绑定 Lease：lease.b.1 未到期、未吊销，收口时应被一并吊销；其余用于证明 Lease 不再影响候选判定。
  const leasesB = [
    ['lease.b.1', 'run.b.off.lease', 'dsh-b-off', "now() + interval '10 minutes'", false],
    ['lease.b.2', 'run.b.on.running', 'dsh-b-on', "now() - interval '5 minutes'", false],
    ['lease.b.3', 'run.b.off.done', 'dsh-b-off', "now() + interval '10 minutes'", false],
  ];
  for (const [id, run, instance, expires, revoked] of leasesB) {
    await client.query(
      `INSERT INTO policy_lease (id, tenant_id, runtime_instance_id, task_run_id, action, expires_at, revoked)
       VALUES ($1,$2,$3,$4,'run.execute',${expires},$5)`,
      [id, TENANT_B, instance, run, revoked],
    );
  }
  // 租户 C：300 秒阈值边界用例（last_seen 在用例里按固定 now 设置）
  for (const suffix of ['299', '301']) {
    await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [`node-c-${suffix}`, TENANT_C]);
    await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`, [`dsh-c-${suffix}`, `node-c-${suffix}`]);
    await client.query('INSERT INTO task_run (id, runtime_instance_id, status) VALUES ($1,$2,$3)', [`run.c.${suffix}`, `dsh-c-${suffix}`, 'RUNNING']);
  }
  await client.end();

  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 8 });
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

const inject = (options) => app.inject(options);

async function makeRun(id, target) {
  const created = await inject({
    method: 'POST', url: '/api/v1/task-runs', headers: ownerA,
    payload: { id, assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID, marketSessionId: SESSION_A, leaseId: MARKET_LEASE_A, input: { prompt: id } },
  });
  assert.equal(created.statusCode, 200, created.body);
  const dispatched = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: ownerA });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  if (target !== 'DISPATCHING') {
    const started = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
    assert.equal(started.statusCode, 200, started.body);
  }
  if (target === 'CANCEL_REQUESTED') {
    const cancel = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/cancel`, headers: ownerA, payload: { reason: 'MANUAL' } });
    assert.equal(cancel.statusCode, 200, cancel.body);
  }
  assert.equal(await statusOf(id), target);
}

async function addLease(id, taskRunId, expiresAt) {
  await pool.query(
    `INSERT INTO policy_lease (id, tenant_id, node_id, runtime_instance_id, task_run_id, action, expires_at)
     VALUES ($1,$2,'node-a','dsh-a',$3,'run.execute',$4)`,
    [id, TENANT_A, taskRunId, expiresAt],
  );
}

async function runRow(id) {
  return (await pool.query('SELECT * FROM task_run WHERE id=$1', [id])).rows[0];
}

async function statusOf(id) {
  return (await runRow(id))?.status;
}

async function lateEvents(id) {
  return (await pool.query(
    "SELECT * FROM normalized_run_event WHERE task_run_id=$1 AND event_type='TASK_RUN_LATE_REPORT' ORDER BY occurred_at, event_id",
    [id],
  )).rows;
}

async function auditRows(id, action) {
  return (await pool.query('SELECT * FROM authz_log WHERE resource=$1 AND action=$2 ORDER BY id', [`task_run:${id}`, action])).rows;
}

async function outboxTypes(id) {
  return (await pool.query("SELECT event_type FROM outbox_events WHERE aggregate_type='task_run' AND aggregate_id=$1 ORDER BY available_at, id", [id])).rows.map((row) => row.event_type);
}

/** 测试注入的候选判定：直接构造候选，不依赖待定的离线 / Lease 口径。 */
const pick = (...ids) => async (_db, ctx) => ids
  .filter((id) => !ctx.taskRunIds || ctx.taskRunIds.includes(id))
  .map((taskRunId) => ({ taskRunId, basis: { selector: 'test-injected' } }));

const sweep = (now, selectCandidates) => sweepOfflineLeaseExpiry(pool, { tenantId: TENANT_A, actor: 'u.sweeper', now, selectCandidates });

test('两段收口：首次 sweep 到 TERMINATING，截止前不变，过了 30s 证据截止才落 TERMINATED_UNCERTAIN，并有审计', async () => {
  const id = 'run.two-phase';
  await makeRun(id, 'RUNNING');
  await addLease('lease.two-phase', id, new Date(Date.now() - 60_000));
  const t0 = new Date();

  const first = await sweep(t0, pick(id));
  assert.deepEqual(first.terminating, [id]);
  assert.ok(!first.uncertain.includes(id));
  let row = await runRow(id);
  assert.equal(row.status, 'TERMINATING');
  assert.equal(row.termination.reason, 'LEASE_EXPIRED');
  assert.equal(row.termination.source, 'OFFLINE_LEASE_SWEEP');
  assert.equal(row.termination.fromStatus, 'RUNNING');
  assert.deepEqual(row.termination.chain, ['RUNNING', 'TERMINATION_REQUESTED', 'TERMINATING']);
  assert.equal(row.termination.evidenceDeadlineAt, new Date(t0.getTime() + DEADLINE_MS).toISOString());
  assert.deepEqual(row.termination.releasedLeaseIds, ['lease.two-phase']);
  assert.equal((await pool.query('SELECT revoked FROM policy_lease WHERE id=$1', ['lease.two-phase'])).rows[0].revoked, true);

  const beforeDeadline = await sweep(new Date(t0.getTime() + DEADLINE_MS - 1000), pick(id));
  assert.ok(!beforeDeadline.uncertain.includes(id));
  assert.ok(!beforeDeadline.terminating.includes(id));
  assert.equal(await statusOf(id), 'TERMINATING');

  const atDeadline = await sweep(new Date(t0.getTime() + DEADLINE_MS), pick());
  assert.deepEqual(atDeadline.uncertain.filter((x) => x === id), [id]);
  row = await runRow(id);
  assert.equal(row.status, 'TERMINATED_UNCERTAIN');
  assert.equal(row.termination.status, 'TERMINATED_UNCERTAIN');
  assert.equal(row.termination.reason, 'LEASE_EXPIRED');
  assert.equal(row.termination.outcomeKnown, false);
  assert.equal(row.termination.evidenceStatus, 'DEADLINE_EXCEEDED');
  assert.deepEqual(row.termination.chain, ['RUNNING', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED_UNCERTAIN']);
  assert.equal(row.termination.partial.isPartial, false); // TERMINATED_PARTIAL 只是标记，不是状态

  const audits = await auditRows(id, 'run.task.control');
  assert.deepEqual(audits.map((a) => JSON.parse(a.data_scope).phase), ['TERMINATING', 'TERMINATED_UNCERTAIN']);
  // D-08：审计写 canonical run.task.control，并用 systemReason 标明系统 sweep 归因。
  assert.ok(audits.every((a) => JSON.parse(a.data_scope).systemReason === 'OFFLINE_LEASE_EXPIRY_SWEEP'));
  assert.ok(audits.every((a) => a.allowed === true && a.user_id === 'u.sweeper'));
  const events = await outboxTypes(id);
  for (const type of ['TERMINATION_REQUESTED', 'TERMINATION_EVIDENCE_DEADLINE_EXCEEDED', 'TERMINATED_UNCERTAIN']) {
    assert.ok(events.includes(`taskrun.${TENANT_A}.${type}`), `缺少 outbox 事件 ${type}：${events.join(',')}`);
  }
});

test('三种来源状态 RUNNING / DISPATCHING / CANCEL_REQUESTED 都能进入收口链并落 TERMINATED_UNCERTAIN', async () => {
  const ids = { RUNNING: 'run.src.running', DISPATCHING: 'run.src.dispatching', CANCEL_REQUESTED: 'run.src.cancel-requested' };
  for (const [status, id] of Object.entries(ids)) await makeRun(id, status);
  const t0 = new Date();
  const first = await sweep(t0, pick(...Object.values(ids)));
  assert.deepEqual([...first.terminating].sort(), Object.values(ids).sort());
  for (const [status, id] of Object.entries(ids)) {
    const row = await runRow(id);
    assert.equal(row.status, 'TERMINATING');
    assert.equal(row.termination.fromStatus, status);
    assert.deepEqual(row.termination.chain, [status, 'TERMINATION_REQUESTED', 'TERMINATING']);
  }
  await sweep(new Date(t0.getTime() + DEADLINE_MS + 1), pick());
  for (const id of Object.values(ids)) assert.equal(await statusOf(id), 'TERMINATED_UNCERTAIN');
});

test('条件不成立时不写入：候选为空、来源状态不符、行锁内复核不再成立（续租 / 心跳恢复）均不改状态', async () => {
  const id = 'run.not-candidate';
  await makeRun(id, 'RUNNING');
  const t0 = new Date();
  const empty = await sweep(t0, pick());
  assert.ok(!empty.terminating.includes(id));
  assert.equal(await statusOf(id), 'RUNNING');

  // 首次判定选中，但加锁后复核不再成立 → 放弃，不误杀
  const flaky = async (_db, ctx) => (ctx.taskRunIds ? [] : [{ taskRunId: id }]);
  const rechecked = await sweep(t0, flaky);
  assert.deepEqual(rechecked.skipped.filter((s) => s.taskRunId === id), [{ taskRunId: id, reason: 'CANDIDATE_NO_LONGER_VALID' }]);
  assert.equal(await statusOf(id), 'RUNNING');
  assert.equal((await runRow(id)).termination, null);
  assert.equal((await auditRows(id, 'run.task.control')).length, 0);

  // 已完成的运行即使被选中也不收口
  const done = 'run.not-candidate.done';
  await makeRun(done, 'RUNNING');
  const completed = await inject({ method: 'POST', url: `/api/v1/task-runs/${done}/complete`, headers: node, payload: { result: { ok: true } } });
  assert.equal(completed.statusCode, 200, completed.body);
  const skipped = await sweep(t0, pick(done));
  assert.deepEqual(skipped.skipped.filter((s) => s.taskRunId === done), [{ taskRunId: done, reason: 'STATUS_COMPLETED' }]);
  assert.equal(await statusOf(done), 'COMPLETED');
  // 非 sweep 收口的运行，迟到 409 不写迟到证据
  const again = await inject({ method: 'POST', url: `/api/v1/task-runs/${done}/complete`, headers: node, payload: {} });
  assert.equal(again.statusCode, 409);
  assert.equal((await lateEvents(done)).length, 0);
});

test('CANCEL_REQUESTED → TERMINATION_REQUESTED 新边只允许系统 sweep：通用校验、人工入口与 HTTP 终止都被拒', async () => {
  assert.equal(canTransition('CANCEL_REQUESTED', 'TERMINATION_REQUESTED'), false);
  assert.equal(canSystemSweepTransition('CANCEL_REQUESTED', 'TERMINATION_REQUESTED'), true);
  assert.throws(() => assertTaskRunTransition('CANCEL_REQUESTED', 'TERMINATION_REQUESTED'), { status: 409, code: 'RUN_INVALID_TRANSITION' });
  assert.doesNotThrow(() => assertSystemSweepTransition('CANCEL_REQUESTED', 'TERMINATION_REQUESTED'));
  assert.throws(() => assertSystemSweepTransition('COMPLETED', 'TERMINATION_REQUESTED'), { code: 'RUN_INVALID_TRANSITION' });
  assert.throws(() => assertSystemSweepTransition('TERMINATED_UNCERTAIN', 'TERMINATION_REQUESTED'), { code: 'RUN_INVALID_TRANSITION' });

  const id = 'run.edge.cancel-requested';
  await makeRun(id, 'CANCEL_REQUESTED');
  await assert.rejects(
    requestTermination(pool, { taskRunId: id, reason: 'MANUAL', actor: 'u.owner-a', scope: 'human' }),
    { status: 409, code: 'TERMINATION_NOT_APPLICABLE_IN_STATE' },
  );
  await assert.rejects(
    requestTermination(pool, { taskRunId: id, reason: 'LEASE_EXPIRED', actor: 'svc', scope: 'system' }),
    { status: 409, code: 'TERMINATION_NOT_APPLICABLE_IN_STATE' },
  );
  const http = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/terminate`, headers: ownerA, payload: { reason: 'MANUAL' } });
  assert.equal(http.statusCode, 409, http.body);
  assert.equal(await statusOf(id), 'CANCEL_REQUESTED');
  // 节点正常 /cancelled 路径不受影响
  const cancelled = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/cancelled`, headers: node });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(await statusOf(id), 'CANCELLED');
});

test('迟到上报：completed / cancelled / fail / start / result 一律 409，记 normalized_run_event 证据与 authz_log 审计，终态不变', async () => {
  const running = 'run.late.running';
  const cancelReq = 'run.late.cancel-requested';
  await makeRun(running, 'RUNNING');
  await makeRun(cancelReq, 'CANCEL_REQUESTED');
  const t0 = new Date();
  await sweep(t0, pick(running, cancelReq));

  // TERMINATING 期间迟到
  const lateComplete = await inject({ method: 'POST', url: `/api/v1/task-runs/${running}/complete`, headers: node, payload: { result: { ok: true } } });
  assert.equal(lateComplete.statusCode, 409, lateComplete.body);
  assert.equal(lateComplete.json().error.code, 'RUN_INVALID_TRANSITION');
  const lateCancelled = await inject({ method: 'POST', url: `/api/v1/task-runs/${cancelReq}/cancelled`, headers: node });
  assert.equal(lateCancelled.statusCode, 409, lateCancelled.body);
  assert.equal(await statusOf(running), 'TERMINATING');
  assert.equal(await statusOf(cancelReq), 'TERMINATING');

  // 落终态后再迟到
  await sweep(new Date(t0.getTime() + DEADLINE_MS), pick());
  assert.equal(await statusOf(running), 'TERMINATED_UNCERTAIN');
  assert.equal(await statusOf(cancelReq), 'TERMINATED_UNCERTAIN');
  for (const action of ['fail', 'start', 'complete']) {
    const res = await inject({ method: 'POST', url: `/api/v1/task-runs/${running}/${action}`, headers: node, payload: {} });
    assert.equal(res.statusCode, 409, `${action}: ${res.body}`);
  }
  const lateResult = await inject({ method: 'POST', url: `/api/v1/task-runs/${running}/result`, headers: node, payload: { payload: { output: 'late' } } });
  assert.equal(lateResult.statusCode, 409, lateResult.body);
  assert.equal(lateResult.json().error.code, 'RESULT_SUBMIT_INVALID_STATE');
  const lateCancelled2 = await inject({ method: 'POST', url: `/api/v1/task-runs/${cancelReq}/cancelled`, headers: node });
  assert.equal(lateCancelled2.statusCode, 409);

  assert.equal(await statusOf(running), 'TERMINATED_UNCERTAIN');
  assert.equal(await statusOf(cancelReq), 'TERMINATED_UNCERTAIN');

  const runningEvents = await lateEvents(running);
  assert.deepEqual(runningEvents.map((e) => e.raw_event_type), ['complete', 'fail', 'start', 'complete', 'result']);
  assert.deepEqual(runningEvents.map((e) => e.policy_decision.currentStatus), ['TERMINATING', 'TERMINATED_UNCERTAIN', 'TERMINATED_UNCERTAIN', 'TERMINATED_UNCERTAIN', 'TERMINATED_UNCERTAIN']);
  assert.ok(runningEvents.every((e) => e.tenant_id === TENANT_A && e.node_id === 'node-a' && e.runtime_instance_id === 'dsh-a'));
  assert.ok(runningEvents.every((e) => e.policy_decision.responseStatus === 409 && e.policy_decision.terminationReason === 'LEASE_EXPIRED'));
  const cancelEvents = await lateEvents(cancelReq);
  assert.deepEqual(cancelEvents.map((e) => [e.raw_event_type, e.policy_decision.attemptedStatus]), [['cancelled', 'CANCELLED'], ['cancelled', 'CANCELLED']]);

  const runningAudits = await auditRows(running, 'task.late_report');
  assert.equal(runningAudits.length, 5);
  assert.ok(runningAudits.every((a) => a.allowed === false && a.user_id === 'node:node-a'));
  assert.equal((await auditRows(cancelReq, 'task.late_report')).length, 2);
});

test('终态不可回退：TERMINATED_UNCERTAIN 不被节点回调、人工取消 / 终止、再次 sweep 或心跳恢复改写', async () => {
  const id = 'run.final.locked';
  await makeRun(id, 'RUNNING');
  const t0 = new Date();
  await sweep(t0, pick(id));
  await sweep(new Date(t0.getTime() + DEADLINE_MS), pick());
  const finalRow = await runRow(id);
  assert.equal(finalRow.status, 'TERMINATED_UNCERTAIN');

  for (const action of ['start', 'complete', 'fail', 'cancelled']) {
    const res = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/${action}`, headers: node, payload: {} });
    assert.equal(res.statusCode, 409, `${action}: ${res.body}`);
  }
  for (const action of ['dispatch']) {
    const res = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/${action}`, headers: ownerA });
    assert.equal(res.statusCode, 409, `${action}: ${res.body}`);
  }
  const cancel = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/cancel`, headers: ownerA, payload: { reason: 'MANUAL' } });
  assert.equal(cancel.statusCode, 409, cancel.body);
  await assert.rejects(
    requestTermination(pool, { taskRunId: id, reason: 'MANUAL', actor: 'u.owner-a', scope: 'human' }),
    { status: 409, code: 'TERMINATION_ALREADY_FINAL' },
  );
  const resweep = await sweep(new Date(t0.getTime() + 10 * DEADLINE_MS), pick(id));
  assert.deepEqual(resweep.skipped.filter((s) => s.taskRunId === id), [{ taskRunId: id, reason: 'STATUS_TERMINATED_UNCERTAIN' }]);
  const heartbeat = await inject({ method: 'POST', url: '/api/v1/nodes/node-a/heartbeat', headers: node });
  assert.equal(heartbeat.statusCode, 200, heartbeat.body);

  const after = await runRow(id);
  assert.equal(after.status, 'TERMINATED_UNCERTAIN');
  assert.deepEqual(after.termination, finalRow.termination);
});

test('并发与乱序不倒退：sweep 与迟到 complete 竞争、并发 sweep、迟到 cancelled 先于第二段、心跳恢复', async () => {
  // 1) sweep 与节点 complete 并发：要么完成在先（sweep 跳过），要么收口在先（complete 409 + 证据），不会互相覆盖
  for (let i = 0; i < 6; i += 1) {
    const id = `run.race.complete.${i}`;
    await makeRun(id, 'RUNNING');
    const [swept, completed] = await Promise.all([
      sweep(new Date(), pick(id)),
      inject({ method: 'POST', url: `/api/v1/task-runs/${id}/complete`, headers: node, payload: { result: { i } } }),
    ]);
    const row = await runRow(id);
    if (row.status === 'COMPLETED') {
      assert.equal(completed.statusCode, 200, completed.body);
      assert.ok(!swept.terminating.includes(id));
      assert.equal(row.termination, null);
      assert.equal((await lateEvents(id)).length, 0);
    } else {
      assert.equal(row.status, 'TERMINATING');
      assert.ok(swept.terminating.includes(id));
      assert.equal(completed.statusCode, 409, completed.body);
      assert.equal((await lateEvents(id)).length, 1);
    }
  }

  // 2) 两个 sweep 并发推进同一运行：只推进一次、只记一条审计
  const dup = 'run.race.double-sweep';
  await makeRun(dup, 'DISPATCHING');
  const t0 = new Date();
  const [a, b] = await Promise.all([sweep(t0, pick(dup)), sweep(t0, pick(dup))]);
  assert.equal([...a.terminating, ...b.terminating].filter((x) => x === dup).length, 1);
  assert.equal((await auditRows(dup, 'run.task.control')).length, 1);
  assert.equal(await statusOf(dup), 'TERMINATING');

  // 3) 第二段并发：只落一次终态
  const later = new Date(t0.getTime() + DEADLINE_MS);
  const [c, d] = await Promise.all([sweep(later, pick()), sweep(later, pick())]);
  assert.equal([...c.uncertain, ...d.uncertain].filter((x) => x === dup).length, 1);
  assert.equal(await statusOf(dup), 'TERMINATED_UNCERTAIN');
  assert.deepEqual((await auditRows(dup, 'run.task.control')).map((r) => JSON.parse(r.data_scope).phase), ['TERMINATING', 'TERMINATED_UNCERTAIN']);

  // 4) 乱序：CANCEL_REQUESTED 被收口后，迟到的 /cancelled 先于第二段到达，也不会落 CANCELLED；心跳恢复不改状态
  const ooo = 'run.race.out-of-order';
  await makeRun(ooo, 'CANCEL_REQUESTED');
  const t1 = new Date();
  await sweep(t1, pick(ooo));
  const lateCancelled = await inject({ method: 'POST', url: `/api/v1/task-runs/${ooo}/cancelled`, headers: node });
  assert.equal(lateCancelled.statusCode, 409);
  const heartbeat = await inject({ method: 'POST', url: '/api/v1/nodes/node-a/heartbeat', headers: node });
  assert.equal(heartbeat.statusCode, 200);
  assert.equal(await statusOf(ooo), 'TERMINATING');
  await sweep(new Date(t1.getTime() + DEADLINE_MS), pick());
  assert.equal(await statusOf(ooo), 'TERMINATED_UNCERTAIN');
  assert.equal((await lateEvents(ooo)).length, 1);
});

test('默认候选判定（li 2026-11-14 09:29 裁定）：node.last_seen 超过 300 秒即选中，不要求 Lease、不看实例心跳、last_seen 为空不选中', async () => {
  assert.equal(OFFLINE_NODE_THRESHOLD_SECONDS, 300);
  assert.equal(offlineNodeThresholdSeconds(), 300);
  assert.equal(defaultOfflineLeaseCandidateSelector, defaultOfflineNodeCandidateSelector); // 兼容旧导出名
  const found = await defaultOfflineNodeCandidateSelector(pool, { tenantId: TENANT_B, now: new Date() });
  assert.deepEqual(found.map((c) => c.taskRunId), ['run.b.off.cancelreq', 'run.b.off.dispatching', 'run.b.off.lease', 'run.b.off.nolease']);
  assert.ok(found.every((c) => c.basis.selector === 'node-last-seen' && c.basis.thresholdSeconds === 300 && c.basis.nodeId === 'node-b-off'));
  // 租户隔离：租户 A 下看不到租户 B 的运行
  const crossTenant = await defaultOfflineNodeCandidateSelector(pool, { tenantId: TENANT_A, now: new Date() });
  assert.ok(!crossTenant.some((c) => c.taskRunId.startsWith('run.b.')));
});

test('300 秒阈值边界：离线 299 秒不收口，301 秒收口；阈值可由参数与环境变量配置', async () => {
  const now = new Date();
  await pool.query('UPDATE node SET last_seen=$2 WHERE id=$1', ['node-c-299', new Date(now.getTime() - 299_000)]);
  await pool.query('UPDATE node SET last_seen=$2 WHERE id=$1', ['node-c-301', new Date(now.getTime() - 301_000)]);

  const ids = async (selector) => (await selector(pool, { tenantId: TENANT_C, now })).map((c) => c.taskRunId);
  assert.deepEqual(await ids(defaultOfflineNodeCandidateSelector), ['run.c.301']);
  // 参数注入：阈值 600 秒时两者都不算离线；阈值 200 秒时两者都算离线
  assert.deepEqual(await ids(createNodeOfflineCandidateSelector({ thresholdSeconds: 600 })), []);
  assert.deepEqual(await ids(createNodeOfflineCandidateSelector({ thresholdSeconds: 200 })), ['run.c.299', 'run.c.301']);
  // 环境变量：非法值回落默认 300
  const saved = process.env[OFFLINE_NODE_THRESHOLD_ENV];
  try {
    process.env[OFFLINE_NODE_THRESHOLD_ENV] = '200';
    assert.equal(offlineNodeThresholdSeconds(), 200);
    assert.deepEqual(await ids(defaultOfflineNodeCandidateSelector), ['run.c.299', 'run.c.301']);
    process.env[OFFLINE_NODE_THRESHOLD_ENV] = 'abc';
    assert.equal(offlineNodeThresholdSeconds(), 300);
    assert.equal(offlineNodeThresholdSeconds(120), 120); // 参数注入优先于环境变量
  } finally {
    if (saved === undefined) delete process.env[OFFLINE_NODE_THRESHOLD_ENV];
    else process.env[OFFLINE_NODE_THRESHOLD_ENV] = saved;
  }

  // sweep 用默认判定：先用 600 秒阈值注入，不收口；再用默认 300 秒，只收口 301 秒那条
  const none = await sweepOfflineLeaseExpiry(pool, { tenantId: TENANT_C, actor: 'u.sweeper', now, offlineThresholdSeconds: 600 });
  assert.deepEqual(none.terminating, []);
  const swept = await sweepOfflineLeaseExpiry(pool, { tenantId: TENANT_C, actor: 'u.sweeper', now });
  assert.deepEqual(swept.terminating, ['run.c.301']);
  assert.equal(await statusOf('run.c.301'), 'TERMINATING');
  assert.equal(await statusOf('run.c.299'), 'RUNNING');
  const row = await runRow('run.c.301');
  assert.equal(row.termination.reason, 'LEASE_EXPIRED');
  assert.equal(row.termination.candidateBasis.thresholdSeconds, 300);
  assert.deepEqual(row.termination.releasedLeaseIds, []); // 没有任务级 Lease 也照样收口
});

test('sweep 端点鉴权：未认证 401、节点 / 服务身份 403、角色不对 403、跨租户 403，均不改状态并留拒绝审计', async () => {
  const cases = [
    [anonymous, 401, 'UNAUTHORIZED'],
    [{ 'x-node-id': 'node-a' }, 403, 'RUN_SWEEP_HUMAN_ONLY'],
    [serviceB, 403, 'RUN_SWEEP_HUMAN_ONLY'],
    [reviewerB, 403, 'RUN_SWEEP_FORBIDDEN'],
  ];
  for (const [headers, status, code] of cases) {
    const res = await inject({ method: 'POST', url: OFFLINE_SWEEP_PATH, headers });
    assert.equal(res.statusCode, status, res.body);
    assert.equal(res.json().error.code, code);
  }
  const cross = await inject({ method: 'POST', url: `${OFFLINE_SWEEP_PATH}?tenantId=${TENANT_A}`, headers: operatorB });
  assert.equal(cross.statusCode, 403, cross.body);
  assert.equal(cross.json().error.code, 'TENANT_ACCESS_DENIED');
  assert.equal(await statusOf('run.b.off.nolease'), 'RUNNING');
  const denies = (await pool.query("SELECT * FROM authz_log WHERE action='run.task.control' AND allowed=false AND user_id='u.reviewer-b'")).rows;
  assert.equal(denies.length, 1);
  assert.equal(JSON.parse(denies[0].data_scope).reason, 'RUN_SWEEP_FORBIDDEN');
});

test('sweep 端点：没有 Lease 的离线运行被收口，绑定的 Lease 被吊销，不在三种来源状态的不收口；截止前再调不落终态', async () => {
  const res = await inject({ method: 'POST', url: OFFLINE_SWEEP_PATH, headers: operatorB, payload: { now: '2099-01-01T00:00:00Z' } });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.tenantId, TENANT_B);
  assert.deepEqual([...body.terminating].sort(), ['run.b.off.cancelreq', 'run.b.off.dispatching', 'run.b.off.lease', 'run.b.off.nolease']);

  // 没有 Lease 的离线运行被收口
  const noLease = await runRow('run.b.off.nolease');
  assert.equal(noLease.status, 'TERMINATING');
  assert.equal(noLease.termination.candidateBasis.selector, 'node-last-seen');
  assert.deepEqual(noLease.termination.releasedLeaseIds, []);
  // 有绑定 Lease 时一并吊销（Lease 本身尚未到期）
  const withLease = await runRow('run.b.off.lease');
  assert.equal(withLease.status, 'TERMINATING');
  assert.deepEqual(withLease.termination.releasedLeaseIds, ['lease.b.1']);
  assert.equal((await pool.query('SELECT revoked FROM policy_lease WHERE id=$1', ['lease.b.1'])).rows[0].revoked, true);
  // 不在三种来源状态的不收口，其绑定 Lease 也不动
  for (const [id, status] of [['run.b.off.pending', 'PENDING'], ['run.b.off.awaiting', 'AWAITING_REVIEW'], ['run.b.off.done', 'COMPLETED'], ['run.b.off.terminated', 'TERMINATED']]) {
    assert.equal(await statusOf(id), status, id);
    assert.equal((await runRow(id)).termination, null, id);
  }
  assert.equal((await pool.query('SELECT revoked FROM policy_lease WHERE id=$1', ['lease.b.3'])).rows[0].revoked, false);
  // 在线节点、last_seen 为空的节点不收口
  assert.equal(await statusOf('run.b.on.running'), 'RUNNING');
  assert.equal(await statusOf('run.b.never.running'), 'RUNNING');

  // 请求体里的 now 被忽略：截止前再次调用不会落终态；admin 也可调用
  const again = await inject({ method: 'POST', url: OFFLINE_SWEEP_PATH, headers: adminB });
  assert.equal(again.statusCode, 200, again.body);
  assert.deepEqual(again.json().uncertain, []);
  assert.deepEqual(again.json().terminating, []);
  assert.equal(await statusOf('run.b.off.nolease'), 'TERMINATING');

  const audits = await auditRows('run.b.off.nolease', 'run.task.control');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].user_id, 'u.operator-b');
});
