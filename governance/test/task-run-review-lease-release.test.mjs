// EAAGP-C2-LEASE / C2-9（task-29）：`task-run-review.ts` 三条终态写入路径的 binding 释放。
//
// 背景（C2-4 自报缺口）：C2-4 在 `fleet-v1.transitionTaskRun` 的终态迁移里同事务释放
// `task_run_lease_binding`，但 `task-run-review.ts` 的下列写入不释放绑定，导致占用计数虚高、
// `releaseSessionLeaseIfUnoccupied` 误判 `ACTIVE_BINDINGS_REMAIN`、缺释放审计：
//   1) `POST /api/v1/task-runs/:id/result` 的 ALLOW 分支（写 COMPLETED）
//   2) `decideReview` 的 APPROVE 分支（写 COMPLETED）
//   3) `requestTermination` 终止链（写 TERMINATED）
// 本卡在这三处与状态写入同一事务内调用 `releaseTaskRunLeaseBinding`，原因映射
// `TASK_COMPLETED` / `TASK_COMPLETED` / `TASK_TERMINATED`，锁序保持 `task_run → binding → lease`。
//
// 真实性边界（与 task-run-lease-gate / task-run-completion-lease-gate / lease-release 同口径）：
//   - embedded-postgres 真实实例 + governance/db/migrations.mjs 全量真实迁移；
//   - Fastify 真实路由（registerFleetV1 + registerTaskRunReview），身份经 HTTP 头注入；
//   - market_session / market_lease 为直接写入的测试夹具（lease JSONB 为占位原文，不代表生产签发）；
//   - 「清扫已 REVOKED」用例按 C2-5/DELIV 的租约事件语义直接用 SQL 把 binding 置 REVOKED
//     （AWAITING_REVIEW 期间租约被外部事件收口），再验证终止链的释放只读跳过；
//   - 同 lease 双任务用例复用真实 `releaseSessionLeaseIfUnoccupied`（非 mock），证明 Session 不提前释放。
//
// 覆盖（本卡任务项）：
//   1) /result ALLOW → RELEASED + TASK_COMPLETED + released_at + 审计计数 1→0；
//   2) 复核 APPROVE → 复核期间 binding 仍 ACTIVE，通过后 RELEASED + TASK_COMPLETED；
//   3) /terminate → RELEASED + TASK_TERMINATED；重复终止幂等不重复释放；
//   4) 同 lease 两任务：结束其一 → 另一 ACTIVE、Session 不得释放（ACTIVE_BINDINGS_REMAIN）；
//   5) 幂等（ALREADY_RELEASED 不改写首次 released_at/reason、不重复审计）与
//      「清扫已 REVOKED」跳过（REVOKED_BY_LEASE_EVENT 不改写、不新增审计）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { LEGACY_TASK_DEFINITION_VERSION_ID, seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';
import { registerTaskRunReview } from '../src/task-run-review.ts';
import {
  LEASE_RELEASE_AUDIT_ACTION,
  releaseSessionLeaseIfUnoccupied,
  releaseTaskRunLeaseBinding,
} from '../src/delivery/lease-occupancy.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const NODE_ID = 'node-a';
const INSTANCE_ID = 'dsh-a';

const D = (char) => `sha256:${char.repeat(64)}`;
const owner = { 'x-principal': 'u.owner', 'x-roles': 'admin', 'x-tenant': TENANT };
const reviewer = { 'x-principal': 'u.reviewer', 'x-roles': 'automation-reviewer' };
const node = { 'x-node-id': NODE_ID };

// 每个场景独立 session/lease，避免跨用例干扰。
const RESULT = { sessionId: 'ses.c29.result', leaseId: 'lease.c29.result', generation: 1 };
const APPROVE = { sessionId: 'ses.c29.approve', leaseId: 'lease.c29.approve', generation: 2 };
const TERMINATE = { sessionId: 'ses.c29.terminate', leaseId: 'lease.c29.terminate', generation: 1 };
const SHARED = { sessionId: 'ses.c29.shared', leaseId: 'lease.c29.shared', generation: 1 };
const IDEMPOTENT = { sessionId: 'ses.c29.idempotent', leaseId: 'lease.c29.idempotent', generation: 3 };
const SWEPT = { sessionId: 'ses.c29.revoked', leaseId: 'lease.c29.revoked', generation: 2 };

const HIGH_RISK_TARGET = { type: 'WEBHOOK', uri: 'https://example.test/c29', dataScope: 'QMS-READ' };

let epg;
let pool;
let app;
let dataDir;
let database;
let port;
let runSeq = 0;



function nextRunId(label) {
  runSeq += 1;
  return `run.c29.${label}.${runSeq}`;
}

async function insertSessionAndLease(db, {
  sessionId, leaseId, tenantId = TENANT, sessionStatus = 'READY',
  leaseStatus = 'ACTIVE', generation = 1, expiresAt = new Date(Date.now() + 10 * 60_000),
}) {
  await db.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.c29',NULL,'grant.c29','rel.a','rm.c29',$4,'{}'::jsonb,'{}'::jsonb,
        'dshres.c29',$2,$5,'C2-9 fixture',$6,$7,'sm.c29',$8,$9,1)`,
    [sessionId, tenantId, sessionStatus, D('4'), D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await db.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.c29',1,$5,$6,1,300,now(),$7,now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$8)`,
    [leaseId, tenantId, sessionId, D('7'), `nonce.${sessionId}`, leaseStatus, expiresAt, generation],
  );
}

async function startDb() {
  port = await freePort();
  dataDir = `.pgdata-test-c29-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c29_lease_release_${randomUUID().slice(0, 8)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: DB_USER, password: DB_PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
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
  return client;
}

async function seed(client) {
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [NODE_ID, TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`, [INSTANCE_ID, NODE_ID]);
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','c29-role',$1,'active')`, [TENANT]);
  await client.query(`INSERT INTO role_package (id, role_id, version_label, assets, policies) VALUES ('rp.a','role.a','1.0.0','{}'::jsonb,'{}'::jsonb)`);
  await client.query(`INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest) VALUES ('ba.a','rp.a','dsh','0.2.1-test','sha256:artifact')`);
  await client.query(`INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ('rel.a','ba.a','sha256:artifact','APPROVED')`);
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id,
        subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ('asg.a','dsh-a','role.a','rel.a','ba.a','sha256:artifact','ready',true,true,
        'grant.fx.asg.a',1,1,'rel.a','sha256:artifact','${TENANT}',
        'ORG_POSITION','pos.fx.a','sha256:${'9'.repeat(64)}','sha256:${'8'.repeat(64)}','ACTIVE',1)`,
  );
  await insertGrantRow(client, {
    grant_id: 'grant.fx.asg.a', tenant_id: TENANT, status: 'ACTIVE',
    subject_json: { type: 'ORG_POSITION', orgPositionIds: ['pos.fx.a'] },
    subject_digest: `sha256:${'9'.repeat(64)}`,
    role_package_id: 'rp.a', package_digest: `sha256:${'e'.repeat(64)}`,
    release_id: 'rel.a', release_content_digest: 'sha256:artifact',
    allowed_capabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
    capability_digest: `sha256:${'5'.repeat(64)}`,
  });
  await seedAssembledTaskDefinitionFixture(client, { assignmentId: 'asg.a' });
}

function makeApp(instancePool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const nodeId = req.headers['x-node-id'];
    if (nodeId) {
      req.auth = { nodeId: String(nodeId), tenantId: TENANT };
      return;
    }
    req.auth = {
      userId: String(req.headers['x-principal'] ?? 'u.owner'),
      roles: String(req.headers['x-roles'] ?? 'admin').split(',').filter(Boolean),
      tenantIds: [TENANT],
      defaultTenantId: TENANT,
    };
  });
  registerFleetV1(instance, instancePool);
  registerTaskRunReview(instance, instancePool);
  return instance;
}

const inject = (options) => app.inject(options);

async function addFixture(binding) {
  await insertSessionAndLease(pool, binding);
}

async function createRun(id, binding, outputTarget) {
  const payload = {
    id,
    assignmentId: 'asg.a',
    taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID,
    marketSessionId: binding.sessionId,
    leaseId: binding.leaseId,
    input: { prompt: `C2-9 ${id}` },
  };
  if (outputTarget !== undefined) payload.outputTarget = outputTarget;
  const response = await inject({ method: 'POST', url: '/api/v1/task-runs', headers: owner, payload });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

async function startedRun(id, binding, outputTarget) {
  await createRun(id, binding, outputTarget);
  const dispatched = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  assert.equal(dispatched.json().status, 'DISPATCHING');
  const started = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().status, 'RUNNING');
}

const submitResult = (id, payload) => inject({
  method: 'POST', url: `/api/v1/task-runs/${id}/result`, headers: node, payload: { payload },
});
const terminateRun = (id, reason = 'MANUAL') => inject({
  method: 'POST', url: `/api/v1/task-runs/${id}/terminate`, headers: owner,
  payload: { reason, reasonRef: 'C2-9 evidence' },
});
const decideReview = (reviewTaskId, decision) => inject({
  method: 'POST', url: `/api/v1/review-tasks/${reviewTaskId}/decide`, headers: reviewer,
  payload: { decision, reason: 'C2-9 reviewer note' },
});

async function rowOf(sql, params) {
  return (await pool.query(sql, params)).rows[0] ?? null;
}

const taskRow = (id) => rowOf('SELECT * FROM task_run WHERE id=$1', [id]);
const leaseRow = (leaseId) => rowOf('SELECT * FROM market_lease WHERE lease_id=$1', [leaseId]);
const sessionRow = (sessionId) => rowOf('SELECT * FROM market_session WHERE session_id=$1', [sessionId]);
const activeBindingOf = (id) => rowOf("SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE'", [id]);
const latestBindingOf = (id) => rowOf('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY bound_at DESC, binding_id DESC LIMIT 1', [id]);
const bindingRowsOf = async (id) => (await pool.query('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1', [id])).rows;

/** authz_log.data_scope 是 TEXT；按 JSON 取值过滤。 */
async function releaseAuditsOf(taskRunId) {
  const { rows } = await pool.query(
    "SELECT * FROM authz_log WHERE action=$1 AND data_scope::jsonb->>'event'='TASK_LEASE_BINDING_RELEASED' ORDER BY id",
    [LEASE_RELEASE_AUDIT_ACTION],
  );
  return rows.map((row) => ({ ...row, scope: JSON.parse(row.data_scope) })).filter((row) => row.scope.taskRunId === taskRunId);
}

const iso = (value) => (value ? new Date(value).toISOString() : null);

function bindingEvidence(row) {
  return { status: row?.status ?? null, release_reason: row?.release_reason ?? null, released_at: iso(row?.released_at) };
}

before(async () => {
  process.env.LEASE_ENFORCEMENT = 'enforce';
  delete process.env.AUTH_DISABLED;
  const client = await startDb();
  try {
    await seed(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database, max: 8 });
  app = makeApp(pool);
  await app.ready();
});

after(async () => {
  delete process.env.LEASE_ENFORCEMENT;
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[c2-9-lease-release] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

test('/result ALLOW → binding RELEASED + TASK_COMPLETED + released_at（与 COMPLETED 同事务，含释放审计）', async (t) => {
  await addFixture(RESULT);
  const id = nextRunId('result-allow');
  await startedRun(id, RESULT);

  const before = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL before: ${JSON.stringify(bindingEvidence(before))} task=${(await taskRow(id)).status}`);
  assert.equal(before.status, 'ACTIVE', 'a RUNNING TaskRun must hold an ACTIVE binding');
  assert.equal(before.release_reason, null);
  assert.equal(before.released_at, null);
  const boundAt = iso(before.bound_at);

  const response = await submitResult(id, { output: 'internal artifact', note: 'C2-9 /result ALLOW' });
  t.diagnostic(`/result ALLOW ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().status, 'COMPLETED');
  assert.equal(response.json().decision, 'ALLOW');

  const binding = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL after: ${JSON.stringify(bindingEvidence(binding))} task=${(await taskRow(id)).status}`);
  assert.equal(binding.status, 'RELEASED', '/result ALLOW must release the occupancy in the same transaction');
  assert.equal(binding.release_reason, 'TASK_COMPLETED');
  assert.ok(binding.released_at, 'released_at must be written on release');
  assert.equal(iso(binding.bound_at), boundAt, 'release must not rewrite bound_at');
  assert.equal(binding.lease_generation, RESULT.generation, 'release must not rewrite the binding generation snapshot');
  assert.equal(await activeBindingOf(id), null, 'no ACTIVE binding may remain after COMPLETED');
  assert.equal((await bindingRowsOf(id)).length, 1, 'release must not delete the binding row');
  assert.equal((await taskRow(id)).status, 'COMPLETED');

  // 释放的是占用，不是 lease；Session 不能因占用释放而被提前终止。
  assert.equal((await leaseRow(RESULT.leaseId)).status, 'ACTIVE', 'RUN must not write market_lease');
  assert.equal((await sessionRow(RESULT.sessionId)).status, 'READY');

  const audits = await releaseAuditsOf(id);
  t.diagnostic(`[${id}] release audits: ${JSON.stringify(audits.map((row) => row.scope))}`);
  assert.equal(audits.length, 1, 'the release must be audited exactly once');
  assert.equal(audits[0].action, LEASE_RELEASE_AUDIT_ACTION, 'C2-9 must reuse an already-registered audit action');
  assert.equal(audits[0].scope.releaseReason, 'TASK_COMPLETED');
  assert.equal(audits[0].scope.activeBindingsBefore, 1);
  assert.equal(audits[0].scope.activeBindingsAfter, 0);
  assert.equal(audits[0].scope.occupancy, 'IDLE');
  assert.equal(audits[0].scope.leaseGeneration, RESULT.generation);
});

test('复核 APPROVE → 复核期间 binding 仍 ACTIVE，通过后 RELEASED + TASK_COMPLETED + released_at', async (t) => {
  await addFixture(APPROVE);
  const id = nextRunId('review-approve');
  await startedRun(id, APPROVE, HIGH_RISK_TARGET);

  const submitted = await submitResult(id, { output: 'high risk result', rows: 3 });
  assert.equal(submitted.statusCode, 202, submitted.body);
  assert.equal(submitted.json().status, 'AWAITING_REVIEW');
  const { reviewTaskId } = submitted.json();

  // 复核挂起期间：占用必须保留（释放只发生在复核通过、落 COMPLETED 的同一事务）。
  const held = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL while AWAITING_REVIEW: ${JSON.stringify(bindingEvidence(held))}`);
  assert.equal(held.status, 'ACTIVE', 'AWAITING_REVIEW must keep the binding until the run reaches a terminal state');
  assert.equal(await releaseAuditsOf(id).then((rows) => rows.length), 0, 'no release audit before approval');

  const approved = await decideReview(reviewTaskId, 'APPROVE');
  t.diagnostic(`APPROVE ${approved.statusCode} ${approved.body}`);
  assert.equal(approved.statusCode, 200, approved.body);
  assert.equal(approved.json().taskRunStatus, 'COMPLETED');
  assert.equal(approved.json().delivered, true, 'approval must still deliver exactly once');

  const binding = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL after APPROVE: ${JSON.stringify(bindingEvidence(binding))}`);
  assert.equal(binding.status, 'RELEASED', 'review APPROVE writes COMPLETED and must release occupancy');
  assert.equal(binding.release_reason, 'TASK_COMPLETED');
  assert.ok(binding.released_at);
  assert.equal(await activeBindingOf(id), null);
  assert.equal((await taskRow(id)).status, 'COMPLETED');
  assert.equal((await leaseRow(APPROVE.leaseId)).status, 'ACTIVE');
  assert.equal((await sessionRow(APPROVE.sessionId)).status, 'READY');

  const audits = await releaseAuditsOf(id);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].scope.releaseReason, 'TASK_COMPLETED');
  assert.equal(audits[0].scope.activeBindingsBefore, 1);
  assert.equal(audits[0].scope.activeBindingsAfter, 0);
  assert.equal(audits[0].scope.leaseGeneration, APPROVE.generation);

  // 重复释放（例如补偿任务再调一次 helper）必须幂等：不改写首次 released_at/reason、不新增审计。
  const repeat = await releaseTaskRunLeaseBinding(pool, id, 'TASK_COMPLETED');
  t.diagnostic(`repeat release after APPROVE=${JSON.stringify(repeat)}`);
  assert.equal(repeat.action, 'ALREADY_RELEASED');
  assert.equal(repeat.releasedAt, iso(binding.released_at));
  assert.equal(repeat.auditWritten, false);
  assert.equal((await releaseAuditsOf(id)).length, 1);
});

test('/terminate 终止链 → RELEASED + TASK_TERMINATED；重复终止幂等不重复释放', async (t) => {
  await addFixture(TERMINATE);
  const id = nextRunId('termination-chain');
  await startedRun(id, TERMINATE, HIGH_RISK_TARGET);

  const submitted = await submitResult(id, { output: 'manual termination target' });
  assert.equal(submitted.statusCode, 202, submitted.body);
  assert.equal(submitted.json().status, 'AWAITING_REVIEW');

  const before = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL before /terminate: ${JSON.stringify(bindingEvidence(before))}`);
  assert.equal(before.status, 'ACTIVE');

  const terminated = await terminateRun(id);
  t.diagnostic(`/terminate ${terminated.statusCode} ${terminated.body}`);
  assert.equal(terminated.statusCode, 200, terminated.body);
  assert.equal(terminated.json().status, 'TERMINATED');
  assert.deepEqual(terminated.json().chain, ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);

  const binding = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL after /terminate: ${JSON.stringify(bindingEvidence(binding))}`);
  assert.equal(binding.status, 'RELEASED', 'the termination chain must release the occupancy');
  assert.equal(binding.release_reason, 'TASK_TERMINATED');
  assert.ok(binding.released_at);
  assert.equal(await activeBindingOf(id), null);
  assert.equal((await taskRow(id)).status, 'TERMINATED');
  assert.equal((await leaseRow(TERMINATE.leaseId)).status, 'ACTIVE', 'terminating a TaskRun must not revoke the shared lease');
  assert.equal((await sessionRow(TERMINATE.sessionId)).status, 'READY');

  const audits = await releaseAuditsOf(id);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].scope.releaseReason, 'TASK_TERMINATED');
  assert.equal(audits[0].scope.activeBindingsBefore, 1);
  assert.equal(audits[0].scope.activeBindingsAfter, 0);
  assert.equal(audits[0].scope.occupancy, 'IDLE');

  // 重复终止：同因幂等返回，不进入再次释放，released_at/reason 与审计均不变。
  const replay = await terminateRun(id);
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().idempotent, true);
  const replayBinding = await latestBindingOf(id);
  assert.equal(replayBinding.status, 'RELEASED');
  assert.equal(iso(replayBinding.released_at), iso(binding.released_at));
  assert.equal(replayBinding.release_reason, 'TASK_TERMINATED');
  assert.equal((await releaseAuditsOf(id)).length, 1, 'a replayed termination must not duplicate the release audit');
});

test('同 lease 两任务：/result 结束其一 → 另一 binding 仍 ACTIVE、Session 不得释放；两者结束才清空占用', async (t) => {
  await addFixture(SHARED);
  const runA = nextRunId('shared-a');
  const runB = nextRunId('shared-b');
  await startedRun(runA, SHARED);
  await startedRun(runB, SHARED);

  const doneA = await submitResult(runA, { output: 'first task done' });
  assert.equal(doneA.statusCode, 200, doneA.body);
  const bindingA = await latestBindingOf(runA);
  t.diagnostic(`[${runA}] SQL after: ${JSON.stringify(bindingEvidence(bindingA))}`);
  assert.equal(bindingA.status, 'RELEASED');
  assert.equal(bindingA.release_reason, 'TASK_COMPLETED');

  // 另一任务的占用必须还在；Session / lease 不得被提前释放。
  const survivor = await activeBindingOf(runB);
  t.diagnostic(`[${runB}] survivor binding: ${JSON.stringify({ status: survivor?.status, lease_id: survivor?.lease_id })}`);
  assert.ok(survivor, 'the other TaskRun must keep its ACTIVE binding');
  assert.equal(survivor.lease_id, SHARED.leaseId);
  assert.equal((await taskRow(runB)).status, 'RUNNING');
  assert.equal((await sessionRow(SHARED.sessionId)).status, 'READY', 'a shared lease still in use must not release the Session');
  assert.equal((await leaseRow(SHARED.leaseId)).status, 'ACTIVE');

  // 计数变化：2 → 1（占用计数不能再因 /result 路径虚高）。
  const firstAudit = await releaseAuditsOf(runA);
  assert.equal(firstAudit.length, 1);
  assert.equal(firstAudit[0].scope.activeBindingsBefore, 2);
  assert.equal(firstAudit[0].scope.activeBindingsAfter, 1);
  assert.equal(firstAudit[0].scope.occupancy, 'IN_USE');

  const denied = await releaseSessionLeaseIfUnoccupied(pool, { sessionId: SHARED.sessionId, actor: 'u.releaser' });
  t.diagnostic(`session release while shared=${JSON.stringify(denied)}`);
  assert.equal(denied.released, false, 'Session must not be released while another TaskRun occupies the lease');
  assert.equal(denied.reason, 'ACTIVE_BINDINGS_REMAIN');
  assert.equal(denied.activeBindings, 1);
  assert.deepEqual(denied.activeTaskRunIds, [runB]);
  assert.equal((await sessionRow(SHARED.sessionId)).status, 'READY');

  // 两者都结束：占用清空（1 → 0）。
  const doneB = await submitResult(runB, { output: 'second task done' });
  assert.equal(doneB.statusCode, 200, doneB.body);
  assert.equal(await activeBindingOf(runB), null);
  const secondAudit = await releaseAuditsOf(runB);
  assert.equal(secondAudit.length, 1);
  assert.equal(secondAudit[0].scope.activeBindingsBefore, 1);
  assert.equal(secondAudit[0].scope.activeBindingsAfter, 0);

  // 占用虽为 0，但 lease 仍有效 → 仍不得释放 Session（提前释放的另一半防线）。
  const deniedByLease = await releaseSessionLeaseIfUnoccupied(pool, { sessionId: SHARED.sessionId, actor: 'u.releaser' });
  assert.equal(deniedByLease.released, false);
  assert.equal(deniedByLease.reason, 'LEASE_STILL_ACTIVE');
  assert.equal((await sessionRow(SHARED.sessionId)).status, 'READY');
});

test('幂等（ALREADY_RELEASED）与「清扫已 REVOKED」跳过（REVOKED_BY_LEASE_EVENT，不改写/不新增审计）', async (t) => {
  // --- A：/result ALLOW 之后再释放两次 → ALREADY_RELEASED，首次 released_at/reason 不变。
  await addFixture(IDEMPOTENT);
  const id = nextRunId('idempotent');
  await startedRun(id, IDEMPOTENT);
  assert.equal((await submitResult(id, { output: 'idempotent result' })).statusCode, 200);

  const first = await latestBindingOf(id);
  const firstReleasedAt = iso(first.released_at);
  assert.equal(first.release_reason, 'TASK_COMPLETED');
  assert.equal((await releaseAuditsOf(id)).length, 1);

  const repeat = await releaseTaskRunLeaseBinding(pool, id, 'TASK_COMPLETED');
  t.diagnostic(`repeat release #1=${JSON.stringify(repeat)}`);
  assert.equal(repeat.action, 'ALREADY_RELEASED');
  assert.equal(repeat.releaseReason, 'TASK_COMPLETED');
  assert.equal(repeat.releasedAt, firstReleasedAt);
  assert.equal(repeat.auditWritten, false);
  assert.equal(repeat.activeBindingsAfter, 0);

  // 换一个 reason 再释放：不得改写首次原因（契约 §3.1 幂等）。
  const repeatOtherReason = await releaseTaskRunLeaseBinding(pool, id, 'TASK_ARCHIVED');
  assert.equal(repeatOtherReason.action, 'ALREADY_RELEASED');
  assert.equal(repeatOtherReason.releaseReason, 'TASK_COMPLETED');
  const settled = await latestBindingOf(id);
  assert.equal(settled.status, 'RELEASED');
  assert.equal(iso(settled.released_at), firstReleasedAt);
  assert.equal((await releaseAuditsOf(id)).length, 1, 'repeated release must not write a second audit event');

  // --- B：终止链上「租约事件已把 binding 置 REVOKED」→ 释放只读跳过，不改写、不新增审计。
  await addFixture(SWEPT);
  const sweptRun = nextRunId('revoked');
  await startedRun(sweptRun, SWEPT, HIGH_RISK_TARGET);
  const submitted = await submitResult(sweptRun, { output: 'lease settled during review' });
  assert.equal(submitted.statusCode, 202, submitted.body);
  assert.equal(submitted.json().status, 'AWAITING_REVIEW');

  // 模拟 C2-5/DELIV 的租约事件已收口占用（AWAITING_REVIEW 期间 lease 被撤销/过期清扫）：
  // 真实调用链中 binding 由清扫器置 REVOKED，此处只构造该前置状态，随后走真实 /terminate 路由。
  await pool.query(
    "UPDATE task_run_lease_binding SET status='REVOKED', release_reason='LEASE_EXPIRED', released_at=now() WHERE task_run_id=$1 AND status='ACTIVE'",
    [sweptRun],
  );
  const revoked = await latestBindingOf(sweptRun);
  const revokedAt = iso(revoked.released_at);
  t.diagnostic(`[${sweptRun}] SQL before /terminate (lease event settled binding): ${JSON.stringify(bindingEvidence(revoked))}`);
  assert.equal(revoked.status, 'REVOKED');
  assert.equal(revoked.release_reason, 'LEASE_EXPIRED');

  const terminated = await terminateRun(sweptRun);
  t.diagnostic(`/terminate with REVOKED binding ${terminated.statusCode} ${terminated.body}`);
  assert.equal(terminated.statusCode, 200, terminated.body);
  assert.equal(terminated.json().status, 'TERMINATED');

  const after = await latestBindingOf(sweptRun);
  t.diagnostic(`[${sweptRun}] SQL after /terminate: ${JSON.stringify(bindingEvidence(after))}`);
  assert.equal(after.status, 'REVOKED', 'the termination chain must not rewrite a lease-event-settled binding');
  assert.equal(after.release_reason, 'LEASE_EXPIRED', 'the lease event reason must be preserved');
  assert.equal(iso(after.released_at), revokedAt, 'the lease event released_at must be preserved');
  assert.equal(await activeBindingOf(sweptRun), null);
  assert.equal((await releaseAuditsOf(sweptRun)).length, 0, 'a skipped release must not write an audit event');

  // 直接调用（补偿任务重放）同样幂等跳过。
  const skip = await releaseTaskRunLeaseBinding(pool, sweptRun, 'TASK_TERMINATED');
  t.diagnostic(`release after lease event=${JSON.stringify(skip)}`);
  assert.equal(skip.action, 'REVOKED_BY_LEASE_EVENT');
  assert.equal(skip.status, 'REVOKED');
  assert.equal(skip.releaseReason, 'LEASE_EXPIRED');
  assert.equal(skip.releasedAt, revokedAt);
  assert.equal(skip.auditWritten, false);
  assert.equal((await releaseAuditsOf(sweptRun)).length, 0);
});

// ============================================================================================
// C2-10（task-30）：补齐 C2-9 遗留的两处同类缺陷 —— 复核 REJECT 与复核过期 expireReview。
// 二者都把 TaskRun 收口为 TERMINATED 却不释放占用；本卡在状态写入的同一事务内补释放，
// 原因映射沿用 `TASK_TERMINAL_RELEASE_REASONS`（TERMINATED → TASK_TERMINATED），锁序
// `task_run → binding → lease`。以下用例只新增，不改动上方 C2-9 既有断言。
// ============================================================================================

// 每个场景独立 session/lease（C2-10），避免与上方 C2-9 夹具交叉。
const REJECT = { sessionId: 'ses.c210.reject', leaseId: 'lease.c210.reject', generation: 1 };
const EXPIRE = { sessionId: 'ses.c210.expire', leaseId: 'lease.c210.expire', generation: 2 };
const REJECT_REVOKED = { sessionId: 'ses.c210.reject-revoked', leaseId: 'lease.c210.reject-revoked', generation: 2 };
const EXPIRE_REVOKED = { sessionId: 'ses.c210.expire-revoked', leaseId: 'lease.c210.expire-revoked', generation: 1 };

/** A-3 到期：把复核任务保留期限推到过去，再由真实 /decide 路由触发 expireReview。 */
async function expireReviewTask(reviewTaskId) {
  await pool.query("UPDATE review_task SET expires_at=now()-interval '1 minute' WHERE id=$1", [reviewTaskId]);
}

/** 模拟 C2-5/DELIV 的租约事件先收口占用（binding ACTIVE → REVOKED，released_at/reason 由租约事件写入）。 */
async function settleBindingByLeaseEvent(taskRunId, reason) {
  await pool.query(
    "UPDATE task_run_lease_binding SET status='REVOKED', release_reason=$2, released_at=now() WHERE task_run_id=$1 AND status='ACTIVE'",
    [taskRunId, reason],
  );
}

test('C2-10 复核 REJECT → binding RELEASED + TASK_TERMINATED + released_at（同事务，审计 1 条）', async (t) => {
  await addFixture(REJECT);
  const id = nextRunId('review-reject');
  await startedRun(id, REJECT, HIGH_RISK_TARGET);

  const submitted = await submitResult(id, { output: 'rejected candidate result' });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const { reviewTaskId } = submitted.json();

  const held = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL while AWAITING_REVIEW: ${JSON.stringify(bindingEvidence(held))}`);
  assert.equal(held.status, 'ACTIVE', 'AWAITING_REVIEW must keep the binding until a terminal state');
  assert.equal((await releaseAuditsOf(id)).length, 0, 'no release audit before the rejection');

  const rejected = await decideReview(reviewTaskId, 'REJECT');
  t.diagnostic(`REJECT ${rejected.statusCode} ${rejected.body}`);
  assert.equal(rejected.statusCode, 200, rejected.body);
  assert.equal(rejected.json().decision, 'REJECT');
  assert.equal(rejected.json().taskRunStatus, 'TERMINATED');
  assert.equal(rejected.json().reason, 'REVIEW_REJECTED');
  assert.equal(rejected.json().delivered, false);

  const binding = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL after REJECT: ${JSON.stringify(bindingEvidence(binding))}`);
  assert.equal(binding.status, 'RELEASED', 'REJECT writes TERMINATED and must release the occupancy');
  assert.equal(binding.release_reason, 'TASK_TERMINATED', 'terminal TERMINATED must map to TASK_TERMINATED');
  assert.ok(binding.released_at, 'released_at must be written on release');
  assert.equal(binding.lease_generation, REJECT.generation, 'release must not rewrite the binding generation snapshot');
  assert.equal(await activeBindingOf(id), null, 'no ACTIVE binding may remain after REJECT');
  assert.equal((await bindingRowsOf(id)).length, 1, 'release must not delete the binding row');
  assert.equal((await taskRow(id)).status, 'TERMINATED');
  assert.equal((await taskRow(id)).review_state, 'REJECTED');
  assert.equal((await leaseRow(REJECT.leaseId)).status, 'ACTIVE', 'REJECT must not write market_lease');
  assert.equal((await sessionRow(REJECT.sessionId)).status, 'READY');

  const audits = await releaseAuditsOf(id);
  t.diagnostic(`[${id}] release audits: ${JSON.stringify(audits.map((row) => row.scope))}`);
  assert.equal(audits.length, 1, 'the REJECT release must be audited exactly once');
  assert.equal(audits[0].action, LEASE_RELEASE_AUDIT_ACTION);
  assert.equal(audits[0].scope.releaseReason, 'TASK_TERMINATED');
  assert.equal(audits[0].scope.activeBindingsBefore, 1);
  assert.equal(audits[0].scope.activeBindingsAfter, 0);
  assert.equal(audits[0].scope.occupancy, 'IDLE');
  assert.equal(audits[0].scope.leaseGeneration, REJECT.generation);

  // 幂等：重复决策被 PENDING 校验拦下（409），不再释放、不再审计。
  const replay = await decideReview(reviewTaskId, 'REJECT');
  t.diagnostic(`REJECT replay ${replay.statusCode} ${replay.body}`);
  assert.equal(replay.statusCode, 409, replay.body);
  assert.equal(replay.json().error.code, 'REVIEW_TASK_NOT_PENDING');
  assert.equal(iso((await latestBindingOf(id)).released_at), iso(binding.released_at));
  assert.equal((await releaseAuditsOf(id)).length, 1);

  // 补偿任务直接重放同一释放：ALREADY_RELEASED，不改写、不重复审计。
  const repeat = await releaseTaskRunLeaseBinding(pool, id, 'TASK_TERMINATED');
  t.diagnostic(`repeat release after REJECT=${JSON.stringify(repeat)}`);
  assert.equal(repeat.action, 'ALREADY_RELEASED');
  assert.equal(repeat.releaseReason, 'TASK_TERMINATED');
  assert.equal(repeat.releasedAt, iso(binding.released_at));
  assert.equal(repeat.auditWritten, false);
  assert.equal((await releaseAuditsOf(id)).length, 1);
});

test('C2-10 复核过期 expireReview → binding RELEASED + TASK_TERMINATED + released_at（同事务，审计 1 条）', async (t) => {
  await addFixture(EXPIRE);
  const id = nextRunId('review-expire');
  await startedRun(id, EXPIRE, HIGH_RISK_TARGET);

  const submitted = await submitResult(id, { output: 'expired review candidate' });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const { reviewTaskId } = submitted.json();

  const held = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL while AWAITING_REVIEW: ${JSON.stringify(bindingEvidence(held))}`);
  assert.equal(held.status, 'ACTIVE');
  assert.equal((await releaseAuditsOf(id)).length, 0, 'no release audit before expiry');

  await expireReviewTask(reviewTaskId);
  const expired = await decideReview(reviewTaskId, 'APPROVE');
  t.diagnostic(`expireReview via /decide ${expired.statusCode} ${expired.body}`);
  assert.equal(expired.statusCode, 410, expired.body);
  assert.equal(expired.json().error.code, 'REVIEW_GATE_EXPIRED');

  const binding = await latestBindingOf(id);
  t.diagnostic(`[${id}] SQL after expireReview: ${JSON.stringify(bindingEvidence(binding))}`);
  assert.equal(binding.status, 'RELEASED', 'expireReview writes TERMINATED and must release the occupancy');
  assert.equal(binding.release_reason, 'TASK_TERMINATED');
  assert.ok(binding.released_at, 'released_at must be written on release');
  assert.equal(binding.lease_generation, EXPIRE.generation, 'release must not rewrite the binding generation snapshot');
  assert.equal(await activeBindingOf(id), null);
  assert.equal((await bindingRowsOf(id)).length, 1, 'release must not delete the binding row');

  const run = await taskRow(id);
  assert.equal(run.status, 'TERMINATED', 'expiry must not auto-approve');
  assert.equal(run.review_state, 'EXPIRED');
  assert.equal(run.termination.reason, 'REVIEW_EXPIRED_NOT_EFFECTIVE');
  assert.equal((await rowOf('SELECT * FROM review_task WHERE id=$1', [reviewTaskId])).status, 'EXPIRED');
  assert.equal((await leaseRow(EXPIRE.leaseId)).status, 'ACTIVE', 'expireReview must not write market_lease');
  assert.equal((await sessionRow(EXPIRE.sessionId)).status, 'READY');

  const audits = await releaseAuditsOf(id);
  t.diagnostic(`[${id}] release audits: ${JSON.stringify(audits.map((row) => row.scope))}`);
  assert.equal(audits.length, 1, 'the expireReview release must be audited exactly once');
  assert.equal(audits[0].action, LEASE_RELEASE_AUDIT_ACTION);
  assert.equal(audits[0].scope.releaseReason, 'TASK_TERMINATED');
  assert.equal(audits[0].scope.activeBindingsBefore, 1);
  assert.equal(audits[0].scope.activeBindingsAfter, 0);
  assert.equal(audits[0].scope.occupancy, 'IDLE');
  assert.equal(audits[0].scope.leaseGeneration, EXPIRE.generation);

  // 幂等：已 EXPIRED 的复核不可再次决策；直接重放释放也不改写、不新增审计。
  const replay = await decideReview(reviewTaskId, 'APPROVE');
  t.diagnostic(`expireReview replay ${replay.statusCode} ${replay.body}`);
  assert.equal(replay.statusCode, 409, replay.body);
  assert.equal(replay.json().error.code, 'REVIEW_TASK_NOT_PENDING');
  assert.equal(iso((await latestBindingOf(id)).released_at), iso(binding.released_at));
  assert.equal((await releaseAuditsOf(id)).length, 1);

  const repeat = await releaseTaskRunLeaseBinding(pool, id, 'TASK_TERMINATED');
  t.diagnostic(`repeat release after expireReview=${JSON.stringify(repeat)}`);
  assert.equal(repeat.action, 'ALREADY_RELEASED');
  assert.equal(repeat.releaseReason, 'TASK_TERMINATED');
  assert.equal(repeat.releasedAt, iso(binding.released_at));
  assert.equal(repeat.auditWritten, false);
  assert.equal((await releaseAuditsOf(id)).length, 1);
});

test('C2-10 binding 已被租约事件置 REVOKED → REJECT/expireReview 只读跳过（不改写、不新增审计）', async (t) => {
  // --- A：REJECT 路径。
  await addFixture(REJECT_REVOKED);
  const rejectId = nextRunId('reject-revoked');
  await startedRun(rejectId, REJECT_REVOKED, HIGH_RISK_TARGET);
  const rejectedSubmit = await submitResult(rejectId, { output: 'lease settled before rejection' });
  assert.equal(rejectedSubmit.statusCode, 202, rejectedSubmit.body);
  const rejectedReviewTaskId = rejectedSubmit.json().reviewTaskId;

  await settleBindingByLeaseEvent(rejectId, 'LEASE_REVOKED');
  const revokedBefore = await latestBindingOf(rejectId);
  const revokedAt = iso(revokedBefore.released_at);
  t.diagnostic(`[${rejectId}] SQL before REJECT (lease event settled binding): ${JSON.stringify(bindingEvidence(revokedBefore))}`);
  assert.equal(revokedBefore.status, 'REVOKED');
  assert.equal(revokedBefore.release_reason, 'LEASE_REVOKED');

  const rejected = await decideReview(rejectedReviewTaskId, 'REJECT');
  t.diagnostic(`REJECT with REVOKED binding ${rejected.statusCode} ${rejected.body}`);
  assert.equal(rejected.statusCode, 200, rejected.body);
  assert.equal(rejected.json().taskRunStatus, 'TERMINATED');

  const rejectedAfter = await latestBindingOf(rejectId);
  t.diagnostic(`[${rejectId}] SQL after REJECT: ${JSON.stringify(bindingEvidence(rejectedAfter))}`);
  assert.equal(rejectedAfter.status, 'REVOKED', 'REJECT must not rewrite a lease-event-settled binding');
  assert.equal(rejectedAfter.release_reason, 'LEASE_REVOKED', 'the lease event reason must be preserved');
  assert.equal(iso(rejectedAfter.released_at), revokedAt, 'the lease event released_at must be preserved');
  assert.equal(await activeBindingOf(rejectId), null);
  assert.equal((await releaseAuditsOf(rejectId)).length, 0, 'a skipped release must not write an audit event');

  // --- B：expireReview 路径。
  await addFixture(EXPIRE_REVOKED);
  const expireId = nextRunId('expire-revoked');
  await startedRun(expireId, EXPIRE_REVOKED, HIGH_RISK_TARGET);
  const expiredSubmit = await submitResult(expireId, { output: 'lease settled before expiry' });
  assert.equal(expiredSubmit.statusCode, 202, expiredSubmit.body);
  const expiredReviewTaskId = expiredSubmit.json().reviewTaskId;

  await settleBindingByLeaseEvent(expireId, 'LEASE_EXPIRED');
  const expiredRevokedBefore = await latestBindingOf(expireId);
  const expiredRevokedAt = iso(expiredRevokedBefore.released_at);
  t.diagnostic(`[${expireId}] SQL before expireReview (lease event settled binding): ${JSON.stringify(bindingEvidence(expiredRevokedBefore))}`);
  assert.equal(expiredRevokedBefore.status, 'REVOKED');

  await expireReviewTask(expiredReviewTaskId);
  const expired = await decideReview(expiredReviewTaskId, 'APPROVE');
  t.diagnostic(`expireReview with REVOKED binding ${expired.statusCode} ${expired.body}`);
  assert.equal(expired.statusCode, 410, expired.body);
  assert.equal(expired.json().error.code, 'REVIEW_GATE_EXPIRED');

  const expiredAfter = await latestBindingOf(expireId);
  t.diagnostic(`[${expireId}] SQL after expireReview: ${JSON.stringify(bindingEvidence(expiredAfter))}`);
  assert.equal(expiredAfter.status, 'REVOKED', 'expireReview must not rewrite a lease-event-settled binding');
  assert.equal(expiredAfter.release_reason, 'LEASE_EXPIRED', 'the lease event reason must be preserved');
  assert.equal(iso(expiredAfter.released_at), expiredRevokedAt, 'the lease event released_at must be preserved');
  assert.equal(await activeBindingOf(expireId), null);
  assert.equal((await releaseAuditsOf(expireId)).length, 0, 'a skipped release must not write an audit event');
});
