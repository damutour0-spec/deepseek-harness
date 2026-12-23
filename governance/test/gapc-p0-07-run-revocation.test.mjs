// GAPC-P0-07 RUN 侧：撤权拆分（Assignment DRAINING / 不接新 TaskRun / 在途按 Decision 收尾 /
// Lease 失效与无新 Decision 不执行 / 历史不改写）。
//
// 隔离库：默认 embedded PostgreSQL（动态端口、独立数据目录、全量真实迁移）；可用
// `GAPC_P0_07_PG_URL` 指向一次性外部 PG16（本机无则 NOT RUN）。
// 真实性边界：
//   - 真实迁移、真实 fleet-v1 路由、真实 TaskRun/Lease/Assignment 表；
//   - 撤权由 `revokeGrantFixture` 在测试库执行 SQL 模拟 C 撤权事务结果（C 代码不在此 PR）；
//   - 受保护调用的新 DENY Decision 由 B 线真实 ERP MCP 工具门 + 真实 PDP + 真实
//     `market_grant`/`authorization_decisions` 产生；`runtimeActor` 为进程内夹具（非真实 RIT 签名）；
//   - ERP Adapter 为 mock fixture；不是生产验收，不构成 M3/准入。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, freePort } from './embedded-pg-lifecycle.mjs';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { registerTaskRunReview } from '../src/task-run-review.ts';
import { registerAutomationDispatch } from '../src/automation/dispatch.ts';
import {
  applyGrantDecisionToTaskRun,
  resolveGrantDecisionPolicy,
  GRANT_DECISION_TERMINATION_SOURCE,
} from '../src/task-run-revocation.ts';
import { reconcileAssignmentsForGrant } from '../src/assignment-grant.ts';
import { recordToolDecision } from '../src/tools/tool-invocation.ts';
import { createErpMcpRuntime, createErpMockDataSource, ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-index.ts';
import {
  P005_DEFAULT_CAPABILITIES,
  P005_ERP_TOOL_POLICY,
  insertGrantRow,
  revokeGrantFixture,
  runtimeActorForGrant,
} from './gapc-p0-05-fixture.mjs';
import { seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapc_p007_run_test';
const USER = 'mfg';
const PASS = 'mfg';
// 隔离数据目录默认放在仓库根（governance 的上一级）：部分 Windows worktree 的 governance 子目录
// 对 embedded-postgres initdb 进程不可写，仓库根可写；测试结束清理该目录。可用 env 覆盖。
const PG_DIR = process.env.GAPC_P0_07_PGDATA_DIR
  || join(HERE, '..', '..', `.pgdata-test-gapc-p0-07-${process.pid}-${randomUUID().slice(0, 8)}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousLeaseEnforcement = process.env.LEASE_ENFORCEMENT;

const TENANT = 'tenant-gapc-p007';
const NODE_ID = 'node.gapc.p007';
const INSTANCE_ID = 'dsh.gapc.p007';
const ROLE_ID = 'role.p007';
const ROLE_PACKAGE_ID = 'rp.p007';
const ARTIFACT_ID = 'ba.p007';
const RELEASE_ID = 'rel.p007';
const RELEASE_DIGEST = `sha256:${'b'.repeat(64)}`;
const SUBJECT_DIGEST = `sha256:${'1'.repeat(64)}`;
const SCOPE_DIGEST = `sha256:${'8'.repeat(64)}`;
const ERP_TOOL = 'erp.query_work_order';
const ACTOR = { subjectId: 'u.p007', tenantId: TENANT, kind: 'human', roles: ['p005-operator'] };

const SNAPSHOT_COLUMNS = [
  'grant_id', 'grant_revision_at_create', 'grant_epoch_at_create', 'release_id',
  'release_content_digest', 'tenant_id', 'subject_type', 'subject_id', 'subject_digest', 'scope_digest',
];
const PROJECTION_ONLY_COLUMNS = [
  'state', 'accept_new_tasks', 'observed_accept_new_tasks', 'observed_grant_status', 'observed_grant_epoch', 'last_error',
];

let epg;
let pool;
let app;

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function seedBaseWorld(client) {
  await client.query(
    `INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`,
    [NODE_ID, TENANT],
  );
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`,
    [INSTANCE_ID, NODE_ID],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,$1,$2,'active')`,
    [ROLE_ID, TENANT],
  );
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies) VALUES ($1,$2,'1.0.0','{}'::jsonb,'{}'::jsonb)`,
    [ROLE_PACKAGE_ID, ROLE_ID],
  );
  await client.query(
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest)
     VALUES ($1,$2,'dsh','0.2.1-test',$3)`,
    [ARTIFACT_ID, ROLE_PACKAGE_ID, RELEASE_DIGEST],
  );
  await client.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,'APPROVED')`,
    [RELEASE_ID, ARTIFACT_ID, RELEASE_DIGEST],
  );
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,$4,$5)`,
    [P005_ERP_TOOL_POLICY.subject, P005_ERP_TOOL_POLICY.resource, P005_ERP_TOOL_POLICY.action, P005_ERP_TOOL_POLICY.data_scope, P005_ERP_TOOL_POLICY.effect],
  );
}

async function seedGrant(client, { grantId, position, epoch = 1, revision = 1, tenantId = TENANT, overrides = {} }) {
  return insertGrantRow(client, {
    grant_id: grantId,
    tenant_id: tenantId,
    status: 'ACTIVE',
    subject_type: 'ORG_POSITION',
    subject_json: { orgPositionIds: [position] },
    subject_digest: SUBJECT_DIGEST,
    role_package_id: ROLE_PACKAGE_ID,
    package_digest: `sha256:${'e'.repeat(64)}`,
    release_id: RELEASE_ID,
    release_content_digest: RELEASE_DIGEST,
    allowed_capabilities: P005_DEFAULT_CAPABILITIES,
    capability_digest: `sha256:${'5'.repeat(64)}`,
    revocation_epoch: epoch,
    revision,
    ...overrides,
  });
}

async function seedAssignment(client, { id, runtimeInstanceId = INSTANCE_ID, grantId, position, epoch = 1 }) {
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest,
        state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest,
        tenant_id, subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ($1,$2,$3,$4,$5,$6,'ready',true,true,$7,1,$8,$4,$6,$9,'ORG_POSITION',$10,$11,$12,'ACTIVE',$8)`,
    [id, runtimeInstanceId, ROLE_ID, RELEASE_ID, ARTIFACT_ID, RELEASE_DIGEST,
      grantId, epoch, TENANT, position, SUBJECT_DIGEST, SCOPE_DIGEST],
  );
}

async function seedSessionLease(client, { sessionId, leaseId, tenantId = TENANT, status = 'ACTIVE', expiresAt = null, generation = 1 }) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.p007',NULL,$4,$5,'rm.p007',$6,'{}'::jsonb,'{}'::jsonb,
        'dshres.p007',$2,$7,'P0-07 fixture',$8,$9,'sm.p007',$10,$11,1)`,
    [sessionId, tenantId, 'READY', 'grant.p007.session', RELEASE_ID, `sha256:${'4'.repeat(64)}`,
      `sha256:${'5'.repeat(64)}`, `idem.${sessionId}`, `sha256:${'6'.repeat(64)}`, `sha256:${'7'.repeat(64)}`, leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.p007',1,$5,$6,1,300,now(),COALESCE($7::timestamptz, now() + interval '10 minutes'),now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$8)`,
    [leaseId, tenantId, sessionId, `sha256:${'7'.repeat(64)}`, `nonce.${sessionId}`, status, expiresAt, generation],
  );
}

async function taskDefinitionFor(assignmentId, suffix) {
  return seedAssembledTaskDefinitionFixture(pool, {
    assignmentId,
    taskDefinitionId: `td.p007.${suffix}`,
    versionLabel: 'v1',
  });
}

function makeApp(poolInstance) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    req.auth = {
      userId: 'u.p007',
      roles: ['admin', 'automation-operator', 'system'],
      tenantIds: [TENANT],
      defaultTenantId: TENANT,
      serviceTenantId: TENANT,
    };
  });
  registerFleetV1(instance, poolInstance);
  registerTaskRunReview(instance, poolInstance);
  registerAutomationDispatch(instance, poolInstance);
  return instance;
}

async function call(method, url, payload) {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  const text = res.body;
  return { status: res.statusCode, body: text ? JSON.parse(text) : null };
}

function codeOf(body) {
  return body?.error?.code ?? null;
}

async function taskRunCount(where = '', values = []) {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM task_run ${where}`, values);
  return rows[0].n;
}

async function assignmentRow(id) {
  return (await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', [id])).rows[0];
}

function snapshotOf(row) {
  const out = {};
  for (const column of SNAPSHOT_COLUMNS) out[column] = row[column];
  for (const column of ['role_id', 'desired_release_id']) out[column] = row[column];
  return out;
}

function historyColumnsOf(row) {
  const out = {};
  const volatile = new Set(['status', 'termination', 'updated_at', 'review_state', 'output_status']);
  for (const [key, value] of Object.entries(row)) {
    if (!volatile.has(key)) out[key] = value;
  }
  return out;
}

function erpToolCall(runtime, name, args, context) {
  return runtime.server.handle(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    context,
  );
}

async function decisionRows(requestId) {
  const { rows } = await pool.query(
    `SELECT id, subject, resource, action, decision, reason, tenant_id, subject_kind, request_id,
            policy_version, policy_digest,
            environment->>'grantId' AS grant_id,
            NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch,
            environment->>'grantStatus' AS grant_status,
            NULLIF(environment->>'grantRevision','')::int AS grant_revision,
            environment->>'policyId' AS policy_id,
            environment->>'pdpDecisionId' AS pdp_decision_id,
            environment
       FROM authorization_decisions WHERE request_id = $1 ORDER BY decided_at ASC, id ASC`,
    [requestId],
  );
  return rows;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  const externalUrl = process.env.GAPC_P0_07_PG_URL;
  if (externalUrl) {
    const client = new Client({ connectionString: externalUrl });
    await client.connect();
    await runMigrations(client);
    await seedBaseWorld(client);
    await client.end();
    pool = new Pool({ connectionString: externalUrl, max: 8 });
  } else {
    const port = await freePort();
    epg = await bootEmbeddedPostgres({
      databaseDir: PG_DIR,
      user: USER,
      password: PASS,
      port,
      persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.createDatabase(DB);
    const client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
    await client.connect();
    await runMigrations(client);
    await seedBaseWorld(client);
    await client.end();
    pool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB, max: 8 }));
  }
  app = makeApp(pool);
  await app.ready();
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (previousLeaseEnforcement === undefined) delete process.env.LEASE_ENFORCEMENT;
  else process.env.LEASE_ENFORCEMENT = previousLeaseEnforcement;
  if (!process.env.GAPC_P0_07_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

test('纯函数：Decision 引用策略解析（STOP / DENY_ONLY / 缺失或不一致 fail-closed）', () => {
  const revoked = resolveGrantDecisionPolicy({ policyId: 'pol.grant.revoked.stop', reasonCode: 'GRANT_REVOKED' });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.policy.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
  const expired = resolveGrantDecisionPolicy({ policyId: 'pol.grant.expired.stop', reasonCode: 'GRANT_EXPIRED' });
  assert.equal(expired.ok, true);
  assert.equal(expired.policy.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
  const notActive = resolveGrantDecisionPolicy({ policyId: 'pol.grant.not_active.stop', reasonCode: 'GRANT_NOT_ACTIVE' });
  assert.equal(notActive.ok, true);
  assert.equal(notActive.policy.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
  const notFound = resolveGrantDecisionPolicy({ policyId: 'pol.grant.not_found.deny', reasonCode: 'GRANT_NOT_FOUND' });
  assert.equal(notFound.ok, true);
  assert.equal(notFound.policy.consumerGuidance, 'DENY_ONLY');
  const tenantRequired = resolveGrantDecisionPolicy({ policyId: 'pol.grant.tenant_required.deny', reasonCode: 'GRANT_TENANT_REQUIRED' });
  assert.equal(tenantRequired.ok, true);
  assert.equal(tenantRequired.policy.consumerGuidance, 'DENY_ONLY');

  assert.deepEqual(resolveGrantDecisionPolicy({ policyId: null, reasonCode: 'GRANT_REVOKED' }), { ok: false, code: 'DECISION_POLICY_ID_MISSING' });
  assert.deepEqual(resolveGrantDecisionPolicy({ policyId: 'pol.grant.revoked.stop', reasonCode: 'GRANT_EXPIRED' }), { ok: false, code: 'DECISION_POLICY_REASON_MISMATCH' });
  assert.deepEqual(resolveGrantDecisionPolicy({ policyId: 'policy:random', reasonCode: 'EXPLICIT_ALLOW' }), { ok: false, code: 'DECISION_POLICY_NOT_GRANT_CATALOG' });
  assert.equal(GRANT_DECISION_TERMINATION_SOURCE, 'GAPC_P0_07_GRANT_DECISION');
});

test('五件事 #1/#2/#4：Grant 失效 → Assignment DRAINING（心跳/fleet 报告/派发前检查/同步触发，快照不变）；新 TaskRun 拒绝 0 新行；其他 Grant 仍可接', async (t) => {
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: 'agr.p007.a', position: 'pos.p007.a1', epoch: 3, revision: 2 });
    await client.query(`UPDATE market_grant SET subject_json='{"orgPositionIds":["pos.p007.a1","pos.p007.a2"]}'::jsonb WHERE grant_id='agr.p007.a'`);
    await seedAssignment(client, { id: 'asg.p007.a1', grantId: 'agr.p007.a', position: 'pos.p007.a1', epoch: 3 });
    await seedAssignment(client, { id: 'asg.p007.a2', grantId: 'agr.p007.a', position: 'pos.p007.a2', epoch: 3 });
    await seedGrant(client, { grantId: 'agr.p007.b', position: 'pos.p007.b', epoch: 1 });
    await seedAssignment(client, { id: 'asg.p007.b', grantId: 'agr.p007.b', position: 'pos.p007.b', epoch: 1 });
    await seedGrant(client, { grantId: 'agr.p007.d', position: 'pos.p007.d', epoch: 1 });
    await seedAssignment(client, { id: 'asg.p007.d', grantId: 'agr.p007.d', position: 'pos.p007.d', epoch: 1 });
    await seedGrant(client, { grantId: 'agr.p007.e', position: 'pos.p007.e', epoch: 1 });
    await seedAssignment(client, { id: 'asg.p007.e', grantId: 'agr.p007.e', position: 'pos.p007.e', epoch: 1 });
    await seedGrant(client, { grantId: 'agr.p007.f', position: 'pos.p007.f', epoch: 1 });
    await seedAssignment(client, { id: 'asg.p007.f', grantId: 'agr.p007.f', position: 'pos.p007.f', epoch: 1 });
    await seedSessionLease(client, { sessionId: 'ses.p007.main', leaseId: 'lease.p007.main' });
  } finally {
    client.release();
  }
  const taskDefB = await taskDefinitionFor('asg.p007.b', 'b');
  const snapshotBefore = {
    a1: snapshotOf(await assignmentRow('asg.p007.a1')),
    a2: snapshotOf(await assignmentRow('asg.p007.a2')),
    b: snapshotOf(await assignmentRow('asg.p007.b')),
    d: snapshotOf(await assignmentRow('asg.p007.d')),
    e: snapshotOf(await assignmentRow('asg.p007.e')),
    f: snapshotOf(await assignmentRow('asg.p007.f')),
  };

  // (1) 心跳触发：撤权 Grant A（两个岗位 Assignment 同 grant_id），只对 a1 跑 Assignment 心跳。
  const revokedA = await revokeGrantFixture(pool, { tenantId: TENANT, grantId: 'agr.p007.a', reason: 'p007 heartbeat revoke' });
  assert.deepEqual(revokedA, { status: 'REVOKED', revocation_epoch: 4, revision: 3 });
  const hb = await call('POST', '/api/v1/runtime-assignments/asg.p007.a1/heartbeat', {
    observedArtifactId: ARTIFACT_ID, observedDigest: RELEASE_DIGEST,
    scopeDigest: SCOPE_DIGEST, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(hb.status, 200, JSON.stringify(hb.body));
  assert.equal(hb.body.state, 'draining');
  assert.equal(hb.body.accept_new_tasks, false);
  assert.equal(hb.body.observed_grant_status, 'REVOKED');
  assert.equal(hb.body.observed_grant_epoch, 4);
  const a1After = await assignmentRow('asg.p007.a1');
  const a2After = await assignmentRow('asg.p007.a2');
  for (const row of [a1After, a2After]) {
    assert.equal(row.state, 'draining');
    assert.equal(row.accept_new_tasks, false);
    assert.equal(row.observed_accept_new_tasks, false);
    assert.equal(row.observed_grant_status, 'REVOKED');
    assert.equal(row.observed_grant_epoch, 4);
  }
  assert.deepEqual(snapshotOf(a1After), snapshotBefore.a1, 'a1 snapshot columns must not change');
  assert.deepEqual(snapshotOf(a2After), snapshotBefore.a2, 'sibling a2 snapshot columns must not change (grant_id filter)');

  // (2) fleet 报告触发：runtime-instance heartbeat 同步对账（Grant D 撤权，不跑 Assignment 心跳）。
  const revokedD = await revokeGrantFixture(pool, { tenantId: TENANT, grantId: 'agr.p007.d', reason: 'p007 fleet revoke' });
  assert.equal(revokedD.revocation_epoch, 2);
  const fleetHb = await call('POST', `/api/v1/runtime-instances/${INSTANCE_ID}/heartbeat`, {
    observedArtifactId: ARTIFACT_ID, observedDigest: RELEASE_DIGEST, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(fleetHb.status, 200, JSON.stringify(fleetHb.body));
  const dAfter = await assignmentRow('asg.p007.d');
  assert.equal(dAfter.state, 'draining');
  assert.equal(dAfter.accept_new_tasks, false);
  assert.equal(dAfter.observed_grant_status, 'REVOKED');
  assert.equal(dAfter.observed_grant_epoch, 2);
  assert.deepEqual(snapshotOf(dAfter), snapshotBefore.d);

  // (3) 同步触发：导出入口按 grant_id 对账（Grant F 撤权）。
  const revokedF = await revokeGrantFixture(pool, { tenantId: TENANT, grantId: 'agr.p007.f', reason: 'p007 sync revoke' });
  assert.equal(revokedF.revocation_epoch, 2);
  const synced = await reconcileAssignmentsForGrant(pool, { tenantId: TENANT, grantId: 'agr.p007.f' });
  assert.equal(synced.grantValid, false);
  assert.deepEqual(synced.drainedIds, ['asg.p007.f']);
  const fAfter = await assignmentRow('asg.p007.f');
  assert.equal(fAfter.state, 'draining');
  assert.equal(fAfter.accept_new_tasks, false);
  assert.equal(fAfter.observed_grant_status, 'REVOKED');
  assert.equal(fAfter.observed_grant_epoch, 2);
  assert.deepEqual(snapshotOf(fAfter), snapshotBefore.f);

  // (4) 派发前检查触发：Grant E 撤权后不跑心跳，直接创建 TaskRun → 409 且 0 新行，同时投影转 DRAINING。
  await revokeGrantFixture(pool, { tenantId: TENANT, grantId: 'agr.p007.e', reason: 'p007 pre-dispatch revoke' });
  const runsBeforeE = await taskRunCount();
  const rejectE = await call('POST', '/api/v1/task-runs', {
    id: 'run.p007.reject-e', assignmentId: 'asg.p007.e',
    leaseId: 'lease.p007.main', marketSessionId: 'ses.p007.main', input: { prompt: 'revoked grant' },
  });
  assert.equal(rejectE.status, 409, JSON.stringify(rejectE.body));
  assert.equal(codeOf(rejectE.body), 'ASSIGNMENT_GRANT_REVOKED');
  assert.equal(await taskRunCount(), runsBeforeE, 'rejected TaskRun creation must insert 0 task_run rows');
  const eAfter = await assignmentRow('asg.p007.e');
  assert.equal(eAfter.state, 'draining');
  assert.equal(eAfter.accept_new_tasks, false);
  assert.equal(eAfter.observed_grant_status, 'REVOKED');
  assert.equal(eAfter.observed_grant_epoch, 2);
  assert.deepEqual(snapshotOf(eAfter), snapshotBefore.e);

  // (5) DRAINING / accept_new_tasks=false 不接新 TaskRun：create/dispatch/start 全部拒绝且 0 新行/状态不变。
  const runsBeforeA = await taskRunCount();
  const rejectCreateA = await call('POST', '/api/v1/task-runs', {
    id: 'run.p007.reject-a', assignmentId: 'asg.p007.a1',
    leaseId: 'lease.p007.main', marketSessionId: 'ses.p007.main', input: { prompt: 'draining' },
  });
  assert.equal(rejectCreateA.status, 409, JSON.stringify(rejectCreateA.body));
  assert.equal(codeOf(rejectCreateA.body), 'ASSIGNMENT_NOT_READY');
  assert.equal(await taskRunCount(), runsBeforeA);

  await pool.query(
    `INSERT INTO task_run (id,runtime_instance_id,assignment_id,package_release_id,role_package_id,artifact_id,status,session_id)
     VALUES ('run.p007.pending-a',$1,'asg.p007.a1',$2,$3,$4,'PENDING','ses.p007.main')`,
    [INSTANCE_ID, RELEASE_ID, ROLE_PACKAGE_ID, ARTIFACT_ID],
  );
  const dispatchRejectA = await call('POST', '/api/v1/task-runs/run.p007.pending-a/dispatch', {});
  assert.equal(dispatchRejectA.status, 409, JSON.stringify(dispatchRejectA.body));
  assert.equal(codeOf(dispatchRejectA.body), 'ASSIGNMENT_GRANT_REVOKED');
  assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', ['run.p007.pending-a'])).rows[0].status, 'PENDING');

  await pool.query(
    `INSERT INTO task_run (id,runtime_instance_id,assignment_id,package_release_id,role_package_id,artifact_id,status,session_id)
     VALUES ('run.p007.dispatching-a',$1,'asg.p007.a1',$2,$3,$4,'DISPATCHING','ses.p007.main')`,
    [INSTANCE_ID, RELEASE_ID, ROLE_PACKAGE_ID, ARTIFACT_ID],
  );
  const startRejectA = await call('POST', '/api/v1/task-runs/run.p007.dispatching-a/start', {});
  assert.equal(startRejectA.status, 409, JSON.stringify(startRejectA.body));
  assert.equal(codeOf(startRejectA.body), 'ASSIGNMENT_GRANT_REVOKED');
  assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', ['run.p007.dispatching-a'])).rows[0].status, 'DISPATCHING');

  // (6) 其他 Grant 的 Assignment 投影不受影响，仍可接新 TaskRun（并 dispatch/start）。
  const bRow = await assignmentRow('asg.p007.b');
  assert.equal(bRow.state, 'ready');
  assert.equal(bRow.accept_new_tasks, true);
  assert.equal(bRow.observed_accept_new_tasks, true);
  assert.equal(bRow.observed_grant_status, 'ACTIVE');
  assert.deepEqual(snapshotOf(bRow), snapshotBefore.b);

  const runsBeforeB = await taskRunCount();
  const createB = await call('POST', '/api/v1/task-runs', {
    id: 'run.p007.ok-b', assignmentId: 'asg.p007.b', taskDefinitionVersionId: taskDefB,
    leaseId: 'lease.p007.main', marketSessionId: 'ses.p007.main', input: { prompt: 'other grant still allowed' },
  });
  assert.equal(createB.status, 200, JSON.stringify(createB.body));
  assert.equal(createB.body.status, 'PENDING');
  assert.equal(await taskRunCount(), runsBeforeB + 1);
  const dispatchB = await call('POST', '/api/v1/task-runs/run.p007.ok-b/dispatch', {});
  assert.equal(dispatchB.status, 200, JSON.stringify(dispatchB.body));
  assert.equal(dispatchB.body.status, 'DISPATCHING');
  const startB = await call('POST', '/api/v1/task-runs/run.p007.ok-b/start', {});
  assert.equal(startB.status, 200, JSON.stringify(startB.body));
  assert.equal(startB.body.status, 'RUNNING');

  t.diagnostic(`GAPC-P0-07-DRAIN ${JSON.stringify({
    triggers: { heartbeat: 'asg.p007.a1+a2', fleetReport: 'asg.p007.d', sync: 'asg.p007.f', preDispatch: 'asg.p007.e' },
    revokedGrant: 'agr.p007.a', before: { state: 'ready', accept_new_tasks: true, observed_grant_status: 'ACTIVE', observed_grant_epoch: 3 },
    after: { state: 'draining', accept_new_tasks: false, observed_grant_status: 'REVOKED', observed_grant_epoch: 4 },
    snapshotColumnsStable: true, newTaskRunsForRevokedGrant: 0, otherGrantTaskRun: createB.status === 200 ? 1 : 0,
  })}`);
});

test('五件事 #1 补：EXPIRED / NOT_ACTIVE（DRAFT、未生效）Grant → Assignment 投影 DRAINING/accept_new_tasks=false（快照不变，集成）', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const sesId = `ses.p007.exp.${suffix}`;
  const leaseId = `lease.p007.exp.${suffix}`;
  const expiredGrant = `agr.p007.expired.${suffix}`;
  const expiredAsg = `asg.p007.expired.${suffix}`;
  const draftGrant = `agr.p007.draft.${suffix}`;
  const draftAsg = `asg.p007.draft.${suffix}`;
  const futureGrant = `agr.p007.future.${suffix}`;
  const futureAsg = `asg.p007.future.${suffix}`;
  const client = await pool.connect();
  try {
    await seedSessionLease(client, { sessionId: sesId, leaseId });
    // EXPIRED：status 列仍 ACTIVE 但 expires_at 已过（GAPC 语义按 EXPIRED 处理，不依赖有人调用 expire）。
    await seedGrant(client, {
      grantId: expiredGrant, position: 'pos.p007.expired', epoch: 3,
      overrides: { expires_at: new Date(Date.now() - 3_600_000).toISOString() },
    });
    await seedAssignment(client, { id: expiredAsg, grantId: expiredGrant, position: 'pos.p007.expired', epoch: 3 });
    // NOT_ACTIVE：DRAFT。
    await seedGrant(client, {
      grantId: draftGrant, position: 'pos.p007.draft', epoch: 2,
      overrides: { status: 'DRAFT', approval_id: null, approval_payload_hash: null },
    });
    await seedAssignment(client, { id: draftAsg, grantId: draftGrant, position: 'pos.p007.draft', epoch: 2 });
    // NOT_ACTIVE：status=ACTIVE 但尚未到 effective_at。
    await seedGrant(client, {
      grantId: futureGrant, position: 'pos.p007.future', epoch: 1,
      overrides: {
        effective_at: new Date(Date.now() + 3_600_000).toISOString(),
        expires_at: new Date(Date.now() + 7_200_000).toISOString(),
      },
    });
    await seedAssignment(client, { id: futureAsg, grantId: futureGrant, position: 'pos.p007.future', epoch: 1 });
  } finally {
    client.release();
  }
  const snapshotBefore = {
    expired: snapshotOf(await assignmentRow(expiredAsg)),
    draft: snapshotOf(await assignmentRow(draftAsg)),
    future: snapshotOf(await assignmentRow(futureAsg)),
  };
  const heartbeatBody = {
    observedArtifactId: ARTIFACT_ID, observedDigest: RELEASE_DIGEST,
    scopeDigest: SCOPE_DIGEST, status: 'ready', acceptNewTasks: true,
  };

  // EXPIRED：真实 Assignment 心跳路径。
  const hbExpired = await call('POST', `/api/v1/runtime-assignments/${expiredAsg}/heartbeat`, heartbeatBody);
  assert.equal(hbExpired.status, 200, JSON.stringify(hbExpired.body));
  assert.equal(hbExpired.body.state, 'draining');
  assert.equal(hbExpired.body.accept_new_tasks, false);
  assert.equal(hbExpired.body.observed_accept_new_tasks, false);
  assert.equal(hbExpired.body.observed_grant_status, 'EXPIRED');
  assert.equal(hbExpired.body.observed_grant_epoch, 3);
  const expiredRow = await assignmentRow(expiredAsg);
  assert.equal(expiredRow.state, 'draining');
  assert.equal(expiredRow.accept_new_tasks, false);
  assert.equal(expiredRow.observed_grant_status, 'EXPIRED');
  assert.equal(expiredRow.observed_grant_epoch, 3);
  assert.deepEqual(snapshotOf(expiredRow), snapshotBefore.expired, 'EXPIRED drain must not change snapshot columns');

  // NOT_ACTIVE（DRAFT）：真实 Assignment 心跳路径。
  const hbDraft = await call('POST', `/api/v1/runtime-assignments/${draftAsg}/heartbeat`, heartbeatBody);
  assert.equal(hbDraft.status, 200, JSON.stringify(hbDraft.body));
  assert.equal(hbDraft.body.state, 'draining');
  assert.equal(hbDraft.body.accept_new_tasks, false);
  assert.equal(hbDraft.body.observed_grant_status, 'DRAFT');
  assert.equal(hbDraft.body.observed_grant_epoch, 2);
  const draftRow = await assignmentRow(draftAsg);
  assert.equal(draftRow.state, 'draining');
  assert.equal(draftRow.accept_new_tasks, false);
  assert.equal(draftRow.observed_grant_status, 'DRAFT');
  assert.equal(draftRow.observed_grant_epoch, 2);
  assert.deepEqual(snapshotOf(draftRow), snapshotBefore.draft, 'DRAFT drain must not change snapshot columns');

  // NOT_ACTIVE（未生效）：同步对账入口同一 drain 路径。
  const syncedFuture = await reconcileAssignmentsForGrant(pool, { tenantId: TENANT, grantId: futureGrant });
  assert.equal(syncedFuture.grantValid, false);
  assert.equal(syncedFuture.reasonCode, 'GRANT_NOT_ACTIVE');
  assert.deepEqual(syncedFuture.drainedIds, [futureAsg]);
  const futureRow = await assignmentRow(futureAsg);
  assert.equal(futureRow.state, 'draining');
  assert.equal(futureRow.accept_new_tasks, false);
  assert.equal(futureRow.observed_accept_new_tasks, false);
  assert.equal(futureRow.observed_grant_epoch, 1);
  assert.equal(futureRow.last_error, 'GRANT_NOT_ACTIVE');
  assert.deepEqual(snapshotOf(futureRow), snapshotBefore.future, 'not-yet-effective drain must not change snapshot columns');

  // 三类 DRAINING 后均不接新 TaskRun（0 新行）。
  for (const [label, assignmentId] of [['expired', expiredAsg], ['draft', draftAsg], ['future', futureAsg]]) {
    const beforeRows = await taskRunCount();
    const rejected = await call('POST', '/api/v1/task-runs', {
      id: `run.p007.reject-${label}-${suffix}`, assignmentId,
      leaseId, marketSessionId: sesId, input: { prompt: `reject ${label}` },
    });
    assert.equal(rejected.status, 409, `${label}: ${JSON.stringify(rejected.body)}`);
    assert.equal(codeOf(rejected.body), 'ASSIGNMENT_NOT_READY', label);
    assert.equal(await taskRunCount(), beforeRows, `${label}: rejected TaskRun must insert 0 rows`);
  }

  t.diagnostic(`GAPC-P0-07-EXPIRED-NOTACTIVE ${JSON.stringify({
    expired: { grantId: expiredGrant, state: expiredRow.state, accept_new_tasks: expiredRow.accept_new_tasks, observed_grant_status: expiredRow.observed_grant_status, observed_grant_epoch: expiredRow.observed_grant_epoch },
    draft: { grantId: draftGrant, state: draftRow.state, accept_new_tasks: draftRow.accept_new_tasks, observed_grant_status: draftRow.observed_grant_status, observed_grant_epoch: draftRow.observed_grant_epoch },
    notYetEffective: { grantId: futureGrant, state: futureRow.state, accept_new_tasks: futureRow.accept_new_tasks, last_error: futureRow.last_error, observed_grant_epoch: futureRow.observed_grant_epoch },
    snapshotColumnsStable: true, newTaskRuns: 0,
  })}`);
});

test('五件事 #3/#5：在途 TaskRun 下一次受保护调用得到新 DENY Decision → RUN 按 pr.grant.* STOP 策略收尾并记录 Decision 证据；旧 ALLOW 不重放；DENY_ONLY 不终止；历史不改写', async (t) => {
  const client = await pool.connect();
  const suffix = randomUUID().slice(0, 8);
  const runA = `run.p007.g.${suffix}.a`;
  const runB = `run.p007.g.${suffix}.b`;
  const runOther = `run.p007.h.${suffix}`;
  const sesG = `ses.p007.g.${suffix}`;
  const leaseG = `lease.p007.g.${suffix}`;
  const sesH = `ses.p007.h.${suffix}`;
  const leaseH = `lease.p007.h.${suffix}`;
  const grantG = `agr.p007.g.${suffix}`;
  const grantH = `agr.p007.h.${suffix}`;
  try {
    await seedGrant(client, { grantId: grantG, position: 'pos.p007.g', epoch: 1 });
    await seedAssignment(client, { id: 'asg.p007.g', grantId: grantG, position: 'pos.p007.g', epoch: 1 });
    await seedGrant(client, { grantId: grantH, position: 'pos.p007.h', epoch: 1 });
    await seedAssignment(client, { id: 'asg.p007.h', grantId: grantH, position: 'pos.p007.h', epoch: 1 });
    await seedSessionLease(client, { sessionId: sesG, leaseId: leaseG });
    await seedSessionLease(client, { sessionId: sesH, leaseId: leaseH });
  } finally {
    client.release();
  }
  const taskDefG = await taskDefinitionFor('asg.p007.g', `g-${suffix}`);
  const taskDefH = await taskDefinitionFor('asg.p007.h', `h-${suffix}`);

  async function createRunningRun(id, assignmentId, taskDef, ses, lease) {
    const created = await call('POST', '/api/v1/task-runs', {
      id, assignmentId, taskDefinitionVersionId: taskDef,
      leaseId: lease, marketSessionId: ses, input: { prompt: `p007 ${id}` },
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const dispatched = await call('POST', `/api/v1/task-runs/${id}/dispatch`, {});
    assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
    const started = await call('POST', `/api/v1/task-runs/${id}/start`, {});
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.status, 'RUNNING');
  }
  await createRunningRun(runA, 'asg.p007.g', taskDefG, sesG, leaseG);
  await createRunningRun(runB, 'asg.p007.g', taskDefG, sesG, leaseG);
  await createRunningRun(runOther, 'asg.p007.h', taskDefH, sesH, leaseH);

  const dataSource = createErpMockDataSource();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test', ERP_REQUIRE_WRITE_APPROVAL: 'true' },
    nodeEnv: 'test',
  });
  const requestId = `p007-protected-${suffix}`;
  const toolContext = () => ({
    actor: ACTOR,
    requestId,
    runtimeActor: runtimeActorForGrant(grantG, { tenantId: TENANT, sessionId: sesG, taskId: runA }),
  });
  const toolArgs = { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED };

  try {
    // 1) ACTIVE Grant（epoch=1）→ 新的 PERMIT Decision，工具执行一次。
    const allowResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, toolContext());
    assert.equal(allowResp.result.isError, false, JSON.stringify(allowResp.result.structuredContent));
    assert.equal(dataSource.calls[ERP_TOOL] ?? 0, 1);
    const allowRows = await decisionRows(requestId);
    assert.equal(allowRows.length, 1);
    const allowDecision = allowRows[0];
    assert.equal(allowDecision.decision, 'PERMIT');
    assert.equal(allowDecision.revocation_epoch, 1);

    // 2) C 撤权（epoch 1→2）；Grant 不再有效 ACTIVE。
    const revoked = await revokeGrantFixture(pool, { tenantId: TENANT, grantId: grantG, reason: 'p007 protected call revoke' });
    assert.deepEqual(revoked, { status: 'REVOKED', revocation_epoch: 2, revision: 2 });

    // 3) 在途 TaskRun 下一次受保护调用 → 新的 DENY Decision（新 Decision ID / Policy ID / grant_id / 新 epoch），工具不执行。
    const denyResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, toolContext());
    assert.equal(denyResp.result.isError, true);
    const denyPayload = denyResp.result.structuredContent.error;
    assert.equal(denyPayload.details.reasonCode, 'GRANT_REVOKED', JSON.stringify(denyPayload));
    assert.equal(denyPayload.details.policyId, 'pol.grant.revoked.stop');
    assert.equal(denyPayload.details.grantId, grantG);
    assert.equal(denyPayload.details.revocationEpoch, 2);
    assert.equal(dataSource.calls[ERP_TOOL] ?? 0, 1, 'revoked grant must not execute protected tool');
    const rowsAfterDeny = await decisionRows(requestId);
    assert.equal(rowsAfterDeny.length, 2);
    assert.equal(rowsAfterDeny[0].id, allowDecision.id, 'old ALLOW evidence row keeps its id/content');
    assert.equal(rowsAfterDeny[0].decision, 'PERMIT');
    assert.equal(rowsAfterDeny[0].revocation_epoch, 1);
    const denyDecision = rowsAfterDeny[1];
    assert.equal(denyDecision.decision, 'DENY');
    assert.equal(denyDecision.reason, 'GRANT_REVOKED');
    assert.equal(denyDecision.policy_id, 'pol.grant.revoked.stop');
    assert.equal(denyDecision.grant_id, grantG);
    assert.equal(denyDecision.revocation_epoch, 2);
    assert.equal(denyDecision.grant_status, 'REVOKED');
    assert.notEqual(denyDecision.id, allowDecision.id);
    assert.notEqual(denyDecision.pdp_decision_id, allowDecision.pdp_decision_id);

    // 4) 历史/其他对象快照（收尾前）。
    const runAHistoryBefore = historyColumnsOf((await pool.query('SELECT * FROM task_run WHERE id=$1', [runA])).rows[0]);
    const runBHistoryBefore = historyColumnsOf((await pool.query('SELECT * FROM task_run WHERE id=$1', [runB])).rows[0]);
    const otherHistoryBefore = historyColumnsOf((await pool.query('SELECT * FROM task_run WHERE id=$1', [runOther])).rows[0]);
    const releaseBefore = (await pool.query('SELECT * FROM package_release WHERE id=$1', [RELEASE_ID])).rows[0];
    const artifactBefore = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', [ARTIFACT_ID])).rows[0];
    const sessionBefore = (await pool.query('SELECT session_id,status,revocation_epoch,lease_id FROM market_session WHERE session_id=$1', [sesG])).rows[0];
    const leaseBefore = (await pool.query('SELECT lease_id,status,lease_generation,revocation_epoch FROM market_lease WHERE lease_id=$1', [leaseG])).rows[0];
    const runCountBefore = await taskRunCount();

    // 5) 旧 ALLOW（PERMIT）不重放：提交旧 ALLOW Decision 不触发终止、不改状态。
    const oldAllow = await call('POST', `/api/v1/task-runs/${runA}/authorization-decision`, { decisionId: allowDecision.id });
    assert.equal(oldAllow.status, 200, JSON.stringify(oldAllow.body));
    assert.equal(oldAllow.body.applied, false);
    assert.equal(oldAllow.body.action, 'DECISION_NOT_DENY');
    assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', [runA])).rows[0].status, 'RUNNING');

    // 6) 新 DENY Decision → RUN 消费：STOP 策略下在途 TaskRun 进入 TERMINATION_REQUESTED，记录 Decision 证据。
    const consumed = await call('POST', `/api/v1/task-runs/${runA}/authorization-decision`, { decisionId: denyDecision.id });
    assert.equal(consumed.status, 200, JSON.stringify(consumed.body));
    assert.equal(consumed.body.applied, true);
    assert.equal(consumed.body.action, 'TERMINATE_TASKRUNS');
    assert.equal(consumed.body.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
    assert.equal(consumed.body.decisionId, denyDecision.id);
    assert.equal(consumed.body.policyId, 'pol.grant.revoked.stop');
    assert.equal(consumed.body.grantId, grantG);
    assert.equal(consumed.body.revocationEpoch, 2);
    assert.equal(consumed.body.reasonCode, 'GRANT_REVOKED');
    assert.deepEqual(consumed.body.taskRuns, [{ taskRunId: runA, fromStatus: 'RUNNING', toStatus: 'TERMINATION_REQUESTED', changed: true }]);

    const runARow = (await pool.query('SELECT * FROM task_run WHERE id=$1', [runA])).rows[0];
    assert.equal(runARow.status, 'TERMINATION_REQUESTED');
    assert.equal(runARow.termination.source, GRANT_DECISION_TERMINATION_SOURCE);
    assert.equal(runARow.termination.decisionId, denyDecision.id);
    assert.equal(runARow.termination.policyId, 'pol.grant.revoked.stop');
    assert.equal(runARow.termination.grantId, grantG);
    assert.equal(runARow.termination.revocationEpoch, 2);
    assert.equal(runARow.termination.reasonCode, 'GRANT_REVOKED');
    assert.equal(runARow.termination.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
    assert.deepEqual(runARow.termination.chain, ['RUNNING', 'TERMINATION_REQUESTED']);
    assert.equal(runARow.termination.decision.id, denyDecision.id);
    assert.equal(runARow.termination.decision.policyId, 'pol.grant.revoked.stop');
    assert.equal(runARow.termination.decision.pdpDecisionId, denyDecision.pdp_decision_id);
    // 历史结果/digest/Release/Digest 不改写。
    assert.deepEqual(historyColumnsOf(runARow), runAHistoryBefore, 'TaskRun history/result/digest columns must not be rewritten');
    assert.equal(runARow.result, null);
    const releaseAfter = (await pool.query('SELECT * FROM package_release WHERE id=$1', [RELEASE_ID])).rows[0];
    const artifactAfter = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', [ARTIFACT_ID])).rows[0];
    assert.deepEqual(releaseAfter, releaseBefore);
    assert.deepEqual(artifactAfter, artifactBefore);
    // RUN 不写 session/lease（B 侧 session-api 负责）。
    const sessionAfter = (await pool.query('SELECT session_id,status,revocation_epoch,lease_id FROM market_session WHERE session_id=$1', [sesG])).rows[0];
    const leaseAfter = (await pool.query('SELECT lease_id,status,lease_generation,revocation_epoch FROM market_lease WHERE lease_id=$1', [leaseG])).rows[0];
    assert.deepEqual(sessionAfter, sessionBefore);
    assert.deepEqual(leaseAfter, leaseBefore);
    // 审计：outbox + authz_log。
    const outbox = (await pool.query(
      "SELECT * FROM outbox_events WHERE aggregate_type='task_run' AND aggregate_id=$1 AND event_type=$2 ORDER BY id DESC LIMIT 1",
      [runA, `taskrun.${TENANT}.TERMINATION_REQUESTED`],
    )).rows[0];
    assert.ok(outbox, 'outbox termination event must be written');
    assert.equal(outbox.payload.decisionId, denyDecision.id);
    assert.equal(outbox.payload.policyId, 'pol.grant.revoked.stop');
    const audit = (await pool.query(
      "SELECT * FROM authz_log WHERE resource=$1 AND action='run.task.control' ORDER BY id DESC LIMIT 1",
      [`task_run:${runA}`],
    )).rows[0];
    assert.ok(audit, 'authz_log audit must be written');
    const auditScope = typeof audit.data_scope === 'string' ? JSON.parse(audit.data_scope) : audit.data_scope;
    assert.equal(auditScope.decisionId, denyDecision.id);
    assert.equal(auditScope.policyId, 'pol.grant.revoked.stop');
    assert.equal(auditScope.grantId, grantG);
    assert.equal(auditScope.revocationEpoch, 2);

    // 7) 同 Grant 的其他在途 TaskRun：按 grant_id 过滤收尾；其他 Grant 的 TaskRun 不变。
    const consumedB = await applyGrantDecisionToTaskRun(pool, { decisionId: denyDecision.id, tenantId: TENANT });
    assert.equal(consumedB.applied, true);
    assert.deepEqual(consumedB.taskRuns, [{ taskRunId: runB, fromStatus: 'RUNNING', toStatus: 'TERMINATION_REQUESTED', changed: true }]);
    const runBRow = (await pool.query('SELECT * FROM task_run WHERE id=$1', [runB])).rows[0];
    assert.equal(runBRow.status, 'TERMINATION_REQUESTED');
    assert.equal(runBRow.termination.decisionId, denyDecision.id);
    assert.deepEqual(historyColumnsOf(runBRow), runBHistoryBefore);
    const otherRow = (await pool.query('SELECT * FROM task_run WHERE id=$1', [runOther])).rows[0];
    assert.equal(otherRow.status, 'RUNNING', 'other Grant TaskRun must not be terminated');
    assert.equal(otherRow.termination, null);
    assert.deepEqual(historyColumnsOf(otherRow), otherHistoryBefore);
    assert.equal(await taskRunCount(), runCountBefore, 'no TaskRun rows deleted/inserted by termination');

    // 8) 幂等：同一 Decision 再次提交给已 TERMINATION_REQUESTED 的任务不重复改写。
    const again = await call('POST', `/api/v1/task-runs/${runA}/authorization-decision`, { decisionId: denyDecision.id });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.applied, false);
    assert.equal(again.body.taskRuns[0].changed, false);
    const runAAgain = (await pool.query('SELECT * FROM task_run WHERE id=$1', [runA])).rows[0];
    assert.deepEqual(runAAgain.termination, runARow.termination);

    // 9) 无 Decision / Decision 不存在 → 拒绝且不自选收尾（状态不变）。
    const noDecision = await call('POST', `/api/v1/task-runs/${runOther}/authorization-decision`, {});
    assert.equal(noDecision.status, 400, JSON.stringify(noDecision.body));
    assert.equal(codeOf(noDecision.body), 'AUTHORIZATION_DECISION_REQUIRED');
    const missingDecision = await call('POST', `/api/v1/task-runs/${runOther}/authorization-decision`, { decisionId: 'ad.p007.missing' });
    assert.equal(missingDecision.status, 404, JSON.stringify(missingDecision.body));
    assert.equal(codeOf(missingDecision.body), 'AUTHORIZATION_DECISION_NOT_FOUND');
    assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', [runOther])).rows[0].status, 'RUNNING');

    // 10) Decision grant 与 TaskRun Assignment grant 不一致 → 409，不改变状态。
    const forged = await recordToolDecision(pool, {
      actor: { subjectId: 'u.p007', tenantId: TENANT, kind: 'human', roles: [] },
      toolName: ERP_TOOL, toolKind: 'read', action: 'erp.tool.invoke', resource: `erp-tool:${ERP_TOOL}`,
      effect: 'DENY', reasonCode: 'GRANT_REVOKED', requestId: `p007-forged-${suffix}`,
      policyId: 'pol.grant.revoked.stop', grantId: grantH,
      revocationEpoch: 2, grantStatus: 'REVOKED', grantRevision: 2,
      policyVersion: 'pol_forged', policyDigest: null,
    });
    assert.ok(forged?.id);
    const mismatch = await call('POST', `/api/v1/task-runs/${runA}/authorization-decision`, { decisionId: forged.id });
    assert.equal(mismatch.status, 409, JSON.stringify(mismatch.body));
    assert.equal(codeOf(mismatch.body), 'AUTHORIZATION_DECISION_GRANT_MISMATCH');
    assert.deepEqual((await pool.query('SELECT status, termination FROM task_run WHERE id=$1', [runA])).rows[0], {
      status: runARow.status, termination: runARow.termination,
    });

    // 11) DENY_ONLY（GRANT_NOT_FOUND）只拒绝不终止：不改变 RUNNING 任务。
    const missingRequest = `p007-missing-${suffix}`;
    const missingResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, {
      actor: ACTOR,
      requestId: missingRequest,
      runtimeActor: runtimeActorForGrant(`agr.p007.missing.${suffix}`, { tenantId: TENANT, sessionId: sesH, taskId: runOther }),
    });
    assert.equal(missingResp.result.isError, true);
    const missingError = missingResp.result.structuredContent.error;
    assert.equal(missingError.details.reasonCode, 'GRANT_NOT_FOUND');
    assert.equal(missingError.details.policyId, 'pol.grant.not_found.deny');
    const missingRows = await decisionRows(missingRequest);
    assert.equal(missingRows.length, 1);
    assert.equal(missingRows[0].decision, 'DENY');
    assert.equal(missingRows[0].policy_id, 'pol.grant.not_found.deny');
    const denyOnly = await applyGrantDecisionToTaskRun(pool, {
      decisionId: missingRows[0].id, taskRunId: runOther, tenantId: TENANT,
    });
    assert.equal(denyOnly.applied, false);
    assert.equal(denyOnly.action, 'DENY_ONLY');
    assert.equal(denyOnly.consumerGuidance, 'DENY_ONLY');
    assert.deepEqual(denyOnly.taskRuns, []);
    const otherAfterDenyOnly = (await pool.query('SELECT status, termination FROM task_run WHERE id=$1', [runOther])).rows[0];
    assert.equal(otherAfterDenyOnly.status, 'RUNNING');
    assert.equal(otherAfterDenyOnly.termination, null);

    // 12) PDP/Grant 不可达 → 失败关闭：无执行、无新业务结果；无法解析策略的 DENY 不触发收尾。
    const adapterCallsBefore = dataSource.calls[ERP_TOOL] ?? 0;
    const failingDb = {
      query: (text, values) => (/FROM market_grant/i.test(String(text))
        ? Promise.reject(new Error('market_grant store down'))
        : pool.query(text, values)),
      connect: (...args) => pool.connect(...args),
    };
    const failingRuntime = createErpMcpRuntime({
      db: failingDb,
      dataSource,
      env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
      nodeEnv: 'test',
    });
    const downRequest = `p007-pdp-down-${suffix}`;
    try {
      const down = await erpToolCall(failingRuntime, ERP_TOOL, toolArgs, {
        actor: ACTOR,
        requestId: downRequest,
        runtimeActor: runtimeActorForGrant(grantH, { tenantId: TENANT, sessionId: sesH, taskId: runOther }),
      });
      assert.equal(down.result.isError, true);
      assert.equal(down.result.structuredContent.error.details.reasonCode, 'AUTHORIZATION_UNAVAILABLE');
      assert.equal(dataSource.calls[ERP_TOOL] ?? 0, adapterCallsBefore, 'PDP/Grant unavailable must not execute tool');
      const downRows = await decisionRows(downRequest);
      assert.equal(downRows.length, 1);
      assert.equal(downRows[0].decision, 'DENY');
      assert.equal(downRows[0].reason, 'AUTHORIZATION_UNAVAILABLE');
      assert.equal(downRows[0].policy_id, null);
      const downApply = await applyGrantDecisionToTaskRun(pool, { decisionId: downRows[0].id, taskRunId: runOther, tenantId: TENANT });
      assert.equal(downApply.applied, false);
      assert.equal(downApply.action, 'POLICY_NOT_TERMINATING');
      assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', [runOther])).rows[0].status, 'RUNNING');
    } finally {
      await failingRuntime.close().catch(() => {});
    }
    // Decision 存储不可达：消费入口抛错且 TaskRun 状态不变（失败关闭）。
    const failingDecisionPool = {
      query: (text, values) => (/FROM authorization_decisions/i.test(String(text))
        ? Promise.reject(new Error('authorization_decisions store down'))
        : pool.query(text, values)),
      connect: (...args) => pool.connect(...args),
    };
    const runOtherBeforeUnavailable = (await pool.query('SELECT status, termination, result FROM task_run WHERE id=$1', [runOther])).rows[0];
    await assert.rejects(
      () => applyGrantDecisionToTaskRun(failingDecisionPool, { decisionId: denyDecision.id, taskRunId: runOther, tenantId: TENANT }),
      /authorization_decisions store down/,
    );
    assert.deepEqual((await pool.query('SELECT status, termination, result FROM task_run WHERE id=$1', [runOther])).rows[0], runOtherBeforeUnavailable);

    t.diagnostic(`GAPC-P0-07-DECISION ${JSON.stringify({
      grantId: grantG, revoke: { before: { status: 'ACTIVE', revocation_epoch: 1 }, after: { status: 'REVOKED', revocation_epoch: 2 } },
      oldAllowDecisionId: allowDecision.id, newDenyDecisionId: denyDecision.id,
      policyId: 'pol.grant.revoked.stop', consumerGuidance: 'STOP_SESSION_AND_REVOKE_LEASE',
      taskRun: { id: runA, before: 'RUNNING', after: 'TERMINATION_REQUESTED' },
      oldAllowNotReplayed: true, denyOnlyNoTermination: true, pdpUnavailableFailClosed: true,
      historyColumnsUnchanged: true, sessionLeaseWritesByRun: 0,
    })}`);
  } finally {
    await runtime.close().catch(() => {});
  }
});

test('五件事 #3 补：AWAITING_REVIEW 在途任务按 STOP Decision 走完终止链并释放占用（不投递结果）', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const grantJ = `agr.p007.j.${suffix}`;
  const assignmentJ = `asg.p007.j.${suffix}`;
  const sesJ = `ses.p007.j.${suffix}`;
  const leaseJ = `lease.p007.j.${suffix}`;
  const runId = `run.p007.j.${suffix}`;
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: grantJ, position: 'pos.p007.j', epoch: 1 });
    await seedAssignment(client, { id: assignmentJ, grantId: grantJ, position: 'pos.p007.j', epoch: 1 });
    await seedSessionLease(client, { sessionId: sesJ, leaseId: leaseJ });
  } finally {
    client.release();
  }
  const taskDef = await taskDefinitionFor(assignmentJ, `j-${suffix}`);
  const created = await call('POST', '/api/v1/task-runs', {
    id: runId, assignmentId: assignmentJ, taskDefinitionVersionId: taskDef,
    leaseId: leaseJ, marketSessionId: sesJ,
    outputTarget: { type: 'WEBHOOK', uri: 'https://example.invalid/hook' },
    input: { prompt: 'awaiting review grant stop' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal((await call('POST', `/api/v1/task-runs/${runId}/dispatch`, {})).status, 200);
  assert.equal((await call('POST', `/api/v1/task-runs/${runId}/start`, {})).status, 200);
  const submitted = await call('POST', `/api/v1/task-runs/${runId}/result`, { payload: { ok: true } });
  assert.equal(submitted.status, 202, JSON.stringify(submitted.body));
  assert.equal(submitted.body.status, 'AWAITING_REVIEW');
  const beforeRow = (await pool.query('SELECT * FROM task_run WHERE id=$1', [runId])).rows[0];
  assert.equal(beforeRow.status, 'AWAITING_REVIEW');
  const historyBefore = historyColumnsOf(beforeRow);

  await revokeGrantFixture(pool, { tenantId: TENANT, grantId: grantJ, reason: 'p007 awaiting review revoke' });
  const dataSource = createErpMockDataSource();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
    nodeEnv: 'test',
  });
  const requestId = `p007-awaiting-${suffix}`;
  try {
    const denied = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantJ, { tenantId: TENANT, sessionId: sesJ, taskId: runId }),
    });
    assert.equal(denied.result.isError, true);
    assert.equal(denied.result.structuredContent.error.details.reasonCode, 'GRANT_REVOKED');
    const rows = await decisionRows(requestId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].decision, 'DENY');
    const applied = await call('POST', `/api/v1/task-runs/${runId}/authorization-decision`, { decisionId: rows[0].id });
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.equal(applied.body.applied, true);
    assert.deepEqual(applied.body.taskRuns, [{ taskRunId: runId, fromStatus: 'AWAITING_REVIEW', toStatus: 'TERMINATED', changed: true }]);
    const afterRow = (await pool.query('SELECT * FROM task_run WHERE id=$1', [runId])).rows[0];
    assert.equal(afterRow.status, 'TERMINATED');
    assert.equal(afterRow.review_state, 'CANCELLED');
    assert.equal(afterRow.output_status, 'DENIED');
    assert.deepEqual(afterRow.termination.chain, ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
    assert.equal(afterRow.termination.decisionId, rows[0].id);
    assert.equal(afterRow.termination.policyId, 'pol.grant.revoked.stop');
    assert.equal(afterRow.termination.grantId, grantJ);
    assert.equal(afterRow.termination.revocationEpoch, 2);
    assert.deepEqual(historyColumnsOf(afterRow), historyBefore, 'AWAITING_REVIEW termination must not rewrite history/result/digest columns');
    const deliveries = (await pool.query('SELECT count(*)::int AS n FROM task_run_output_delivery WHERE task_run_id=$1', [runId])).rows[0].n;
    assert.equal(deliveries, 0, 'grant STOP termination must not deliver gated result');
    const binding = (await pool.query('SELECT status, release_reason FROM task_run_lease_binding WHERE task_run_id=$1', [runId])).rows[0];
    assert.deepEqual(binding, { status: 'RELEASED', release_reason: 'TASK_TERMINATED' });
  } finally {
    await runtime.close().catch(() => {});
  }
  t.diagnostic(`GAPC-P0-07-AWAITING ${JSON.stringify({
    grantId: grantJ, taskRun: runId, before: 'AWAITING_REVIEW', after: 'TERMINATED',
    chain: ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED'],
    deliveries: 0, binding: 'RELEASED',
  })}`);
});

test('五件事 #4：Lease 失效（REVOKED/EXPIRED/generation 陈旧/无 ACTIVE binding）→ 不进入 RUNNING、状态不变；有 Lease 无新 Decision 不终止', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const grantI = `agr.p007.i.${suffix}`;
  const assignmentI = `asg.p007.i.${suffix}`;
  const taskDefI = await (async () => {
    const client = await pool.connect();
    try {
      await seedGrant(client, { grantId: grantI, position: 'pos.p007.i', epoch: 1 });
      await seedAssignment(client, { id: assignmentI, grantId: grantI, position: 'pos.p007.i', epoch: 1 });
    } finally {
      client.release();
    }
    return taskDefinitionFor(assignmentI, `i-${suffix}`);
  })();
  const cases = [
    { label: 'revoked', sessionId: `ses.p007.i.${suffix}.revoked`, leaseId: `lease.p007.i.${suffix}.revoked`, leaseStatus: 'REVOKED', mutate: null, expected: 'LEASE_NOT_ACTIVE' },
    { label: 'expired', sessionId: `ses.p007.i.${suffix}.expired`, leaseId: `lease.p007.i.${suffix}.expired`, leaseStatus: 'ACTIVE', expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), mutate: async () => {}, expected: 'LEASE_EXPIRED' },
    { label: 'generation', sessionId: `ses.p007.i.${suffix}.generation`, leaseId: `lease.p007.i.${suffix}.generation`, leaseStatus: 'ACTIVE', generation: 5, mutate: null, expected: 'LEASE_GENERATION_STALE' },
    { label: 'no-binding', sessionId: `ses.p007.i.${suffix}.nobinding`, leaseId: `lease.p007.i.${suffix}.nobinding`, leaseStatus: 'ACTIVE', mutate: null, expected: 'TASK_LEASE_BINDING_REQUIRED' },
  ];
  const client = await pool.connect();
  try {
    for (const item of cases) {
      await seedSessionLease(client, {
        sessionId: item.sessionId, leaseId: item.leaseId, status: item.leaseStatus,
        expiresAt: item.expiresAt ?? null, generation: item.generation ?? 1,
      });
    }
  } finally {
    client.release();
  }
  const diagnostics = [];
  for (const item of cases) {
    const runId = `run.p007.lease.${suffix}.${item.label}`;
    const created = await call('POST', '/api/v1/task-runs', {
      id: runId, assignmentId: assignmentI, taskDefinitionVersionId: taskDefI,
      leaseId: item.leaseId, marketSessionId: item.sessionId, input: { prompt: `lease ${item.label}` },
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const dispatched = await call('POST', `/api/v1/task-runs/${runId}/dispatch`, {});
    assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
    if (item.label === 'expired') {
      await pool.query("UPDATE market_lease SET expires_at = now() - interval '1 minute' WHERE lease_id=$1", [item.leaseId]);
    } else if (item.label === 'generation') {
      await pool.query('UPDATE market_lease SET lease_generation = lease_generation + 1 WHERE lease_id=$1', [item.leaseId]);
    } else if (item.label === 'no-binding') {
      await pool.query(
        "UPDATE task_run_lease_binding SET status='RELEASED', released_at=now(), release_reason='TASK_TERMINATED' WHERE task_run_id=$1",
        [runId],
      );
    }
    const beforeRows = await taskRunCount();
    const started = await call('POST', `/api/v1/task-runs/${runId}/start`, {});
    assert.equal(started.status, 409, `${item.label}: ${JSON.stringify(started.body)}`);
    assert.equal(codeOf(started.body), item.expected, item.label);
    assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', [runId])).rows[0].status, 'DISPATCHING', `${item.label}: status must stay DISPATCHING`);
    assert.equal(await taskRunCount(), beforeRows, `${item.label}: start rejection must not create TaskRun rows`);
    diagnostics.push({ case: item.label, error: codeOf(started.body), statusAfter: 'DISPATCHING' });
  }
  // 有 Lease 但没有新的 Decision：RUN 不自选收尾（仍保持 DISPATCHING/无 termination）。
  const untouched = (await pool.query("SELECT status, termination FROM task_run WHERE id=$1", [`run.p007.lease.${suffix}.revoked`])).rows[0];
  assert.equal(untouched.status, 'DISPATCHING');
  assert.equal(untouched.termination, null);
  t.diagnostic(`GAPC-P0-07-LEASE ${JSON.stringify({ cases: diagnostics, withLeaseNoNewDecision: 'not terminated' })}`);
});

test('自动化派发（automation/dispatch.ts）：实例 Assignment 的权威 Grant 失效 → 新 TaskRun 拒绝 0 新行（并投影 DRAINING）；legacy 无 Assignment 形态保持', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const autoNode = `node.p007.auto.${suffix}`;
  const autoInstance = `dsh.p007.auto.${suffix}`;
  const autoGrant = `agr.p007.auto.${suffix}`;
  const autoAssignment = `asg.p007.auto.${suffix}`;
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`,
      [autoNode, TENANT],
    );
    await client.query(
      `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`,
      [autoInstance, autoNode],
    );
    await seedGrant(client, { grantId: autoGrant, position: 'pos.p007.auto', epoch: 1 });
    await seedAssignment(client, {
      id: autoAssignment, runtimeInstanceId: autoInstance, grantId: autoGrant, position: 'pos.p007.auto', epoch: 1,
    });
  } finally {
    client.release();
  }
  await revokeGrantFixture(pool, { tenantId: TENANT, grantId: autoGrant, reason: 'p007 auto revoke' });
  const createdDispatch = await call('POST', `/api/v1/automation/dispatches?tenantId=${TENANT}`, {
    subscriptionId: `sub.p007.${suffix}`, subscriptionRevision: 1, triggerType: 'SCHEDULE',
    dedupKey: `p007-${suffix}`, bucket: '2026-10-01T00:00', runtimeInstanceId: autoInstance,
  });
  assert.equal(createdDispatch.status, 200, JSON.stringify(createdDispatch.body));
  const key = createdDispatch.body.dispatch.dispatch_key;
  const runsBefore = await taskRunCount('WHERE runtime_instance_id=$1', [autoInstance]);
  const dispatched = await call('POST', `/api/v1/automation/dispatches/${key}/dispatch?tenantId=${TENANT}`, {
    runtimeInstanceId: autoInstance,
  });
  assert.equal(dispatched.status, 409, JSON.stringify(dispatched.body));
  assert.equal(dispatched.body.error, 'ASSIGNMENT_GRANT_REVOKED', JSON.stringify(dispatched.body));
  assert.equal(await taskRunCount('WHERE runtime_instance_id=$1', [autoInstance]), runsBefore, 'rejected automation dispatch must insert 0 task_run rows');
  const autoAssignmentRow = await assignmentRow(autoAssignment);
  assert.equal(autoAssignmentRow.state, 'draining');
  assert.equal(autoAssignmentRow.accept_new_tasks, false);
  assert.equal(autoAssignmentRow.observed_grant_status, 'REVOKED');
  assert.equal(autoAssignmentRow.observed_grant_epoch, 2);
  const dispatchRow = (await pool.query('SELECT status, run_id, task_id FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2', [key, TENANT])).rows[0];
  assert.equal(dispatchRow.status, 'QUEUED');
  assert.equal(dispatchRow.run_id, null);
  assert.equal(dispatchRow.task_id, null);

  // 顺序 [健康 Assignment, 已撤权 Grant 的 Assignment]：一次派发触发必须把所有失效 Grant 的 Assignment
  // 都投影为 DRAINING（不能遇到第一个健康项就提前返回），同时只有健康 Assignment 所在实例可被派发（1 新 TaskRun）。
  const mixedNode = `node.p007.auto.mixed.${suffix}`;
  const mixedInstance = `dsh.p007.auto.mixed.${suffix}`;
  const healthyGrant = `agr.p007.auto.healthy.${suffix}`;
  const healthyAssignment = `asg.p007.auto.${suffix}.1.healthy`;
  const mixedRevokedGrant = `agr.p007.auto.mixedrevoked.${suffix}`;
  const mixedRevokedAssignment = `asg.p007.auto.${suffix}.2.revoked`;
  const mixedClient = await pool.connect();
  try {
    await mixedClient.query(
      `INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`,
      [mixedNode, TENANT],
    );
    await mixedClient.query(
      `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`,
      [mixedInstance, mixedNode],
    );
    await seedGrant(mixedClient, { grantId: healthyGrant, position: 'pos.p007.auto.healthy', epoch: 1 });
    await seedAssignment(mixedClient, {
      id: healthyAssignment, runtimeInstanceId: mixedInstance, grantId: healthyGrant, position: 'pos.p007.auto.healthy', epoch: 1,
    });
    await seedGrant(mixedClient, { grantId: mixedRevokedGrant, position: 'pos.p007.auto.mixedrevoked', epoch: 1 });
    await seedAssignment(mixedClient, {
      id: mixedRevokedAssignment, runtimeInstanceId: mixedInstance, grantId: mixedRevokedGrant, position: 'pos.p007.auto.mixedrevoked', epoch: 1,
    });
  } finally {
    mixedClient.release();
  }
  await revokeGrantFixture(pool, { tenantId: TENANT, grantId: mixedRevokedGrant, reason: 'p007 auto mixed revoke' });
  const healthySnapshotBefore = snapshotOf(await assignmentRow(healthyAssignment));
  const mixedRevokedSnapshotBefore = snapshotOf(await assignmentRow(mixedRevokedAssignment));
  const mixedCreated = await call('POST', `/api/v1/automation/dispatches?tenantId=${TENANT}`, {
    subscriptionId: `sub.p007.mixed.${suffix}`, subscriptionRevision: 1, triggerType: 'SCHEDULE',
    dedupKey: `p007-mixed-${suffix}`, bucket: '2026-10-01T00:00', runtimeInstanceId: mixedInstance,
  });
  assert.equal(mixedCreated.status, 200, JSON.stringify(mixedCreated.body));
  const mixedKey = mixedCreated.body.dispatch.dispatch_key;
  const mixedRunsBefore = await taskRunCount('WHERE runtime_instance_id=$1', [mixedInstance]);
  const mixedDispatched = await call('POST', `/api/v1/automation/dispatches/${mixedKey}/dispatch?tenantId=${TENANT}`, {
    runtimeInstanceId: mixedInstance,
  });
  assert.equal(mixedDispatched.status, 200, JSON.stringify(mixedDispatched.body));
  assert.equal(mixedDispatched.body.idempotent, false);
  assert.ok(mixedDispatched.body.runId, 'healthy Assignment instance must be dispatched');
  assert.equal(
    await taskRunCount('WHERE runtime_instance_id=$1', [mixedInstance]),
    mixedRunsBefore + 1,
    'only the healthy Assignment dispatch creates one TaskRun (no duplicated dispatch)',
  );
  const healthyAfter = await assignmentRow(healthyAssignment);
  const mixedRevokedAfter = await assignmentRow(mixedRevokedAssignment);
  assert.equal(healthyAfter.state, 'ready');
  assert.equal(healthyAfter.accept_new_tasks, true);
  assert.equal(healthyAfter.observed_accept_new_tasks, true);
  assert.equal(healthyAfter.observed_grant_status, 'ACTIVE');
  assert.equal(healthyAfter.observed_grant_epoch, 1);
  assert.deepEqual(snapshotOf(healthyAfter), healthySnapshotBefore, 'healthy Assignment snapshot must not change');
  assert.equal(mixedRevokedAfter.state, 'draining');
  assert.equal(mixedRevokedAfter.accept_new_tasks, false);
  assert.equal(mixedRevokedAfter.observed_accept_new_tasks, false);
  assert.equal(mixedRevokedAfter.observed_grant_status, 'REVOKED');
  assert.equal(mixedRevokedAfter.observed_grant_epoch, 2);
  assert.deepEqual(snapshotOf(mixedRevokedAfter), mixedRevokedSnapshotBefore, 'revoked Assignment snapshot must not change');
  const mixedDispatchRow = (await pool.query(
    'SELECT status, run_id, task_id FROM market_trigger_dispatch WHERE dispatch_key=$1 AND tenant_id=$2',
    [mixedKey, TENANT],
  )).rows[0];
  assert.equal(mixedDispatchRow.status, 'DISPATCHING');
  assert.ok(mixedDispatchRow.run_id);
  assert.ok(mixedDispatchRow.task_id);

  t.diagnostic(`GAPC-P0-07-AUTOMATION ${JSON.stringify({
    grantId: autoGrant, dispatchRejected: 'ASSIGNMENT_GRANT_REVOKED', newTaskRunRows: 0,
    assignmentAfter: { state: autoAssignmentRow.state, accept_new_tasks: autoAssignmentRow.accept_new_tasks, observed_grant_epoch: autoAssignmentRow.observed_grant_epoch },
    mixedOrder: { first: healthyAssignment, second: mixedRevokedAssignment },
    mixedProjection: {
      healthy: { state: healthyAfter.state, accept_new_tasks: healthyAfter.accept_new_tasks },
      revoked: { state: mixedRevokedAfter.state, accept_new_tasks: mixedRevokedAfter.accept_new_tasks, observed_grant_epoch: mixedRevokedAfter.observed_grant_epoch },
    },
    mixedDispatchedTaskRuns: 1, snapshotColumnsStable: true,
  })}`);
});
