// GAPC-P0-07 B 侧：session-api 消费新的 DENY Decision（STOP_SESSION_AND_REVOKE_LEASE）→
// 终止对应 Session、释放 SessionLease、并向 RUN 提交 Decision ID 收尾在途 TaskRun。
//
// 隔离库：默认 embedded PostgreSQL（动态端口、独立数据目录、全量真实迁移）；可用
// `GAPC_P0_07_B_PG_URL` 指向一次性外部 PG（本机无则 NOT RUN）。
// 真实性边界：
//   - 真实迁移、真实 `session-api` / `fleet-v1` 路由、真实 `market_session`/`market_lease`/
//     `task_run`/`authorization_decisions` 表、真实 ERP MCP 工具门 + PDP + RUN `task-run-revocation` helper；
//   - 撤权由 `revokeGrantFixture` 在测试库执行 SQL 模拟 C 撤权结果（本 PR 不改 C 代码）；
//     「C 旧级联双终止」用例额外以 SQL 模拟 C 当前仍会写的 `market_session`/`market_lease` 级联；
//   - ERP Adapter 为 mock fixture、RIT 为进程内 `runtimeActor` 夹具（非真实签名）；
//     不构成生产验收、不构成 M3/准入。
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
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import {
  createGrantStopDecisionHook,
  resolveSessionDecisionTarget,
  SESSION_DECISION_CONSUME_ACTION,
  SESSION_GRANT_DECISION_AUDIT_EVENT,
  SESSION_GRANT_DECISION_OUTBOX_EVENT,
  SESSION_GRANT_DECISION_RUN_SUBMITTED_EVENT,
  SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED_EVENT,
} from '../src/delivery/session-grant-decision.ts';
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
const DB = 'mfg_gapc_p007_b_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_07_B_PGDATA_DIR
  || join(HERE, '..', '..', `.pgdata-test-gapc-p0-07-b-${process.pid}-${randomUUID().slice(0, 8)}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousLeaseEnforcement = process.env.LEASE_ENFORCEMENT;

const TENANT = 'tenant-gapc-p007b';
const OTHER_TENANT = 'tenant-gapc-p007b-other';
const NODE_ID = 'node.gapc.p007b';
const STOCK_NODE_ID = 'node.p007b.other';
const INSTANCE_ID = 'dsh.gapc.p007b';
const ROLE_ID = 'role.p007b';
const ROLE_PACKAGE_ID = 'rp.p007b';
const ARTIFACT_ID = 'ba.p007b';
const RELEASE_ID = 'rel.p007b';
const RELEASE_DIGEST = `sha256:${'b'.repeat(64)}`;
const SUBJECT_DIGEST = `sha256:${'1'.repeat(64)}`;
const SCOPE_DIGEST = `sha256:${'8'.repeat(64)}`;
const RESOURCE_ID = 'dshres.p007b';
const ERP_TOOL = 'erp.query_work_order';
const ACTOR = { subjectId: 'u.p007b', tenantId: TENANT, kind: 'human', roles: ['p005-operator'] };
const ERP_ENV = { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test', ERP_REQUIRE_WRITE_APPROVAL: 'true' };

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
    `INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`,
    [STOCK_NODE_ID, TENANT],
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
    [P005_ERP_TOOL_POLICY.subject, P005_ERP_TOOL_POLICY.resource, P005_ERP_TOOL_POLICY.action,
      P005_ERP_TOOL_POLICY.data_scope, P005_ERP_TOOL_POLICY.effect],
  );
  // 会话绑定资源（node/service 手工消费入口的会话绑定资源门禁；VALID 证明）。
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status,
        tenant_binding, node_public_key, attestation_digest, attested_at, attestation_expires_at,
        attestation_version, attestation_state)
     VALUES ($1,$2,$3,$4,'P0-07 B fixture','REGISTERED',$2,'key.p007b',$5,now() - interval '1 minute',
             now() + interval '1 hour',1,'VALID')`,
    [RESOURCE_ID, TENANT, NODE_ID, INSTANCE_ID, `sha256:${'c'.repeat(64)}`],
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

async function seedSessionLease(client, {
  sessionId,
  leaseId,
  grantId,
  tenantId = TENANT,
  status = 'READY',
  expiresAt = null,
  generation = 1,
  resourceId = RESOURCE_ID,
}) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.p007b',NULL,$4,$5,'rm.p007b',$6,'{}'::jsonb,'{}'::jsonb,
        $7,$2,$8,'P0-07 B fixture',$9,$10,'sm.p007b',$11,$12,1)`,
    [sessionId, tenantId, status, grantId, RELEASE_ID, `sha256:${'4'.repeat(64)}`,
      resourceId, `sha256:${'5'.repeat(64)}`, `idem.${sessionId}`, `sha256:${'6'.repeat(64)}`,
      `sha256:${'7'.repeat(64)}`, leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,$7,1,300,now(),COALESCE($8::timestamptz, now() + interval '10 minutes'),now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$9)`,
    [leaseId, tenantId, sessionId, `sha256:${'7'.repeat(64)}`, resourceId, `nonce.${sessionId}`,
      status === 'READY' ? 'ACTIVE' : status, expiresAt, generation],
  );
}

async function taskDefinitionFor(assignmentId, suffix) {
  return seedAssembledTaskDefinitionFixture(pool, {
    assignmentId,
    taskDefinitionId: `td.p007b.${suffix}`,
    versionLabel: 'v1',
  });
}

function makeApp(poolInstance, options = {}) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string' && raw) {
      try {
        req.auth = JSON.parse(raw);
        return;
      } catch { /* fall through to default admin */ }
    }
    req.auth = {
      userId: 'u.p007b',
      roles: ['admin', 'automation-operator', 'system'],
      tenantIds: [TENANT],
      defaultTenantId: TENANT,
      serviceTenantId: TENANT,
    };
  });
  registerFleetV1(instance, poolInstance);
  registerTaskRunReview(instance, poolInstance);
  registerAutomationDispatch(instance, poolInstance);
  registerDeliverySessions(instance, poolInstance, options);
  return instance;
}

async function call(method, url, payload, target = app) {
  const res = await target.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  const text = res.body;
  return { status: res.statusCode, body: text ? JSON.parse(text) : null };
}

function makeAuthHeader(auth) {
  return { 'x-test-auth': JSON.stringify(auth) };
}

function codeOf(body) {
  return body?.error?.code ?? null;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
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
            environment->>'sessionId' AS session_id,
            environment->>'taskRunId' AS task_run_id,
            environment
       FROM authorization_decisions WHERE request_id = $1 ORDER BY decided_at ASC, id ASC`,
    [requestId],
  );
  return rows;
}

async function decisionCount() {
  return Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
}

async function auditRowsOf(decisionId, event = SESSION_GRANT_DECISION_AUDIT_EVENT) {
  const { rows } = await pool.query(
    `SELECT * FROM authz_log
      WHERE action=$1 AND data_scope IS NOT NULL AND left(btrim(data_scope),1)='{'
        AND (data_scope::jsonb)->>'event'=$2
        AND (data_scope::jsonb)->>'decisionId'=$3
      ORDER BY id`,
    [SESSION_DECISION_CONSUME_ACTION, event, decisionId],
  );
  return rows.map((row) => ({ ...row, scope: typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope }));
}

async function outboxRowsOf(sessionId, eventType = SESSION_GRANT_DECISION_OUTBOX_EVENT) {
  const { rows } = await pool.query(
    `SELECT * FROM outbox_events WHERE aggregate_type='market_session' AND aggregate_id=$1 AND event_type=$2 ORDER BY id`,
    [sessionId, eventType],
  );
  return rows;
}

async function sessionRowOf(sessionId) {
  return (await pool.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
}

async function leaseRowOf(leaseId) {
  return (await pool.query('SELECT * FROM market_lease WHERE lease_id=$1', [leaseId])).rows[0];
}

async function taskRunRowOf(taskRunId) {
  return (await pool.query('SELECT * FROM task_run WHERE id=$1', [taskRunId])).rows[0];
}

async function seedRunningScenario(client, {
  suffix,
  grantId,
  assignmentId,
  position,
  sessionId,
  leaseId,
  runId,
  taskDefinitionId,
  epoch = 1,
}) {
  await seedGrant(client, { grantId, position, epoch });
  await seedAssignment(client, { id: assignmentId, grantId, position, epoch });
  await seedSessionLease(client, { sessionId, leaseId, grantId });
  const taskDef = await taskDefinitionFor(assignmentId, taskDefinitionId);
  return { taskDef };
}

async function createRunningRun(id, assignmentId, taskDef, sessionId, leaseId) {
  const created = await call('POST', '/api/v1/task-runs', {
    id,
    assignmentId,
    taskDefinitionVersionId: taskDef,
    leaseId,
    marketSessionId: sessionId,
    input: { prompt: `p007b ${id}` },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const dispatched = await call('POST', `/api/v1/task-runs/${id}/dispatch`, {});
  assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
  const started = await call('POST', `/api/v1/task-runs/${id}/start`, {});
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.status, 'RUNNING');
}

async function recordDenyDecision(overrides = {}) {
  const result = await recordToolDecision(pool, {
    actor: { subjectId: 'u.p007b', tenantId: TENANT, kind: 'human', roles: [] },
    toolName: ERP_TOOL,
    toolKind: 'read',
    action: 'erp.tool.invoke',
    resource: `erp-tool:${ERP_TOOL}`,
    effect: 'DENY',
    reasonCode: 'GRANT_REVOKED',
    requestId: `p007b-fabricated-${randomUUID()}`,
    policyId: 'pol.grant.revoked.stop',
    grantId: 'agr.p007b.fabricated',
    revocationEpoch: 2,
    grantStatus: 'REVOKED',
    grantRevision: 2,
    policyVersion: 'pol_fixture',
    policyDigest: null,
    ...overrides,
  });
  assert.ok(result?.id);
  return result.id;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  const externalUrl = process.env.GAPC_P0_07_B_PG_URL;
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
  if (!process.env.GAPC_P0_07_B_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

test('纯函数：Decision 目标 Session/TaskRun 解析与证据冲突失败关闭', () => {
  assert.deepEqual(
    resolveSessionDecisionTarget({ evidence: { sessionId: 'ses.a', runtimeActorSessionId: null, taskRunId: null, runtimeActorTaskId: null }, sessionId: 'ses.a' }),
    { ok: true, sessionId: 'ses.a', taskRunId: null },
  );
  assert.deepEqual(
    resolveSessionDecisionTarget({
      evidence: { sessionId: null, runtimeActorSessionId: 'ses.a', taskRunId: null, runtimeActorTaskId: 'run.a' },
      sessionId: 'ses.a',
    }),
    { ok: true, sessionId: 'ses.a', taskRunId: 'run.a' },
  );
  const sessionConflict = resolveSessionDecisionTarget({
    evidence: { sessionId: 'ses.a', runtimeActorSessionId: null, taskRunId: null, runtimeActorTaskId: null },
    sessionId: 'ses.b',
  });
  assert.equal(sessionConflict.ok, false);
  assert.equal(sessionConflict.code, 'AUTHORIZATION_DECISION_SESSION_MISMATCH');
  const taskConflict = resolveSessionDecisionTarget({
    evidence: { sessionId: 'ses.a', runtimeActorSessionId: null, taskRunId: 'run.a', runtimeActorTaskId: null },
    taskRunId: 'run.b',
  });
  assert.equal(taskConflict.ok, false);
  assert.equal(taskConflict.code, 'AUTHORIZATION_DECISION_TASK_SESSION_MISMATCH');
  const evidenceConflict = resolveSessionDecisionTarget({
    evidence: { sessionId: 'ses.a', runtimeActorSessionId: 'ses.b', taskRunId: null, runtimeActorTaskId: null },
  });
  assert.equal(evidenceConflict.ok, false);
  assert.equal(evidenceConflict.code, 'AUTHORIZATION_DECISION_SESSION_MISMATCH');
});

test('B11 STOP：撤权 → 工具门新 DENY → Session TERMINATED + Lease REVOKED + RUN TERMINATION_REQUESTED；旧 ALLOW 不重放；幂等；历史不改写', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const grantG = `agr.p007b.g.${suffix}`;
  const grantH = `agr.p007b.h.${suffix}`;
  const asgG = `asg.p007b.g.${suffix}`;
  const asgH = `asg.p007b.h.${suffix}`;
  const sesG = `ses.p007b.g.${suffix}`;
  const leaseG = `lease.p007b.g.${suffix}`;
  const sesH = `ses.p007b.h.${suffix}`;
  const leaseH = `lease.p007b.h.${suffix}`;
  const runA = `run.p007b.g.${suffix}.a`;
  const runH = `run.p007b.h.${suffix}`;
  const client = await pool.connect();
  let runtime = null;
  try {
    const { taskDef: taskDefG } = await seedRunningScenario(client, {
      suffix, grantId: grantG, assignmentId: asgG, position: `pos.p007b.g.${suffix}`,
      sessionId: sesG, leaseId: leaseG, runId: runA, taskDefinitionId: `g-${suffix}`, epoch: 1,
    });
    const { taskDef: taskDefH } = await seedRunningScenario(client, {
      suffix, grantId: grantH, assignmentId: asgH, position: `pos.p007b.h.${suffix}`,
      sessionId: sesH, leaseId: leaseH, runId: runH, taskDefinitionId: `h-${suffix}`, epoch: 1,
    });
    await createRunningRun(runA, asgG, taskDefG, sesG, leaseG);
    await createRunningRun(runH, asgH, taskDefH, sesH, leaseH);

    const dataSource = createErpMockDataSource();
    runtime = createErpMcpRuntime({
      db: pool,
      dataSource,
      env: ERP_ENV,
      nodeEnv: 'test',
      // 与 `registerErpMcpRoutes` 生产装饰同款：工具门 STOP DENY → 同一消费路径（含提交 RUN）。
      onGrantStopDecision: createGrantStopDecisionHook(pool, { origin: 'erp-tool-gate' }),
    });
    const requestId = `p007b-protected-${suffix}`;
    const toolContext = () => ({
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantG, { tenantId: TENANT, sessionId: sesG, taskId: runA }),
    });
    const toolArgs = { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED };

    // 1) ACTIVE Grant（epoch=1）→ 新的 PERMIT Decision，工具执行一次。
    const allowResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, toolContext());
    assert.equal(allowResp.result.isError, false, JSON.stringify(allowResp.result.structuredContent));
    assert.equal(dataSource.calls[ERP_TOOL] ?? 0, 1);
    const allowRows = await decisionRows(requestId);
    assert.equal(allowRows.length, 1);
    const allowDecision = allowRows[0];
    assert.equal(allowDecision.decision, 'PERMIT');
    assert.equal(allowDecision.revocation_epoch, 1);
    assert.equal(allowDecision.session_id, sesG, 'ERP Decision environment 应带服务端派生的 sessionId');
    assert.equal(allowDecision.task_run_id, runA, 'ERP Decision environment 应带服务端派生的 taskRunId');

    // 2) C 撤权（epoch 1→2；C 旧级联未模拟：本用例验证 PR-B 独立终止路径）。
    const revoked = await revokeGrantFixture(pool, { tenantId: TENANT, grantId: grantG, reason: 'p007b revoke' });
    assert.deepEqual(revoked, { status: 'REVOKED', revocation_epoch: 2, revision: 2 });

    // 3) 旧 ALLOW（旧 epoch/旧 decisionId）不重放：不终止、不改状态。
    const sessionBeforeAllow = plain(await sessionRowOf(sesG));
    const leaseBeforeAllow = plain(await leaseRowOf(leaseG));
    const runBeforeAllow = plain(await taskRunRowOf(runA));
    const oldAllow = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, {
      decisionId: allowDecision.id,
    });
    assert.equal(oldAllow.status, 200, JSON.stringify(oldAllow.body));
    assert.equal(oldAllow.body.applied, false);
    assert.equal(oldAllow.body.action, 'DECISION_NOT_DENY');
    assert.equal(oldAllow.body.skipCode, 'DECISION_EFFECT_NOT_DENY');
    assert.deepEqual(plain(await sessionRowOf(sesG)), sessionBeforeAllow);
    assert.deepEqual(plain(await leaseRowOf(leaseG)), leaseBeforeAllow);
    assert.deepEqual(plain(await taskRunRowOf(runA)), runBeforeAllow);
    assert.equal((await auditRowsOf(allowDecision.id)).length, 0);

    // 4) 收尾前快照（Grant/Assignment/TaskRun 历史/其他 Grant 对象）。
    const grantBefore = plain((await pool.query('SELECT * FROM market_grant WHERE grant_id=$1', [grantG])).rows[0]);
    const assignmentBefore = plain((await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', [asgG])).rows[0]);
    const runAHistoryBefore = historyColumnsOf((await taskRunRowOf(runA)));
    const otherRunBefore = plain(await taskRunRowOf(runH));
    const otherSessionBefore = plain(await sessionRowOf(sesH));
    const otherLeaseBefore = plain(await leaseRowOf(leaseH));
    const releaseBefore = plain((await pool.query('SELECT * FROM package_release WHERE id=$1', [RELEASE_ID])).rows[0]);
    const artifactBefore = plain((await pool.query('SELECT * FROM build_artifact WHERE id=$1', [ARTIFACT_ID])).rows[0]);
    const decisionsBeforeDeny = await decisionCount();
    const runCountBefore = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);

    // 5) 在途 TaskRun 下一次受保护调用 → 新 DENY Decision（新 Decision ID / Policy ID / grantId / epoch），
    //    工具不执行；工具门 STOP DENY 自动进入同一消费路径。
    const denyResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, toolContext());
    assert.equal(denyResp.result.isError, true);
    const denial = denyResp.result.structuredContent.error;
    assert.equal(denial.details.reasonCode, 'GRANT_REVOKED', JSON.stringify(denial));
    assert.equal(denial.details.policyId, 'pol.grant.revoked.stop');
    assert.equal(denial.details.grantId, grantG);
    assert.equal(denial.details.revocationEpoch, 2);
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
    assert.equal(denyDecision.session_id, sesG);
    assert.equal(denyDecision.task_run_id, runA);

    // 6) B 消费结果：Decision ID 记录在工具门错误详情中（不改变拒绝语义）。
    assert.equal(denial.details.authorizationDecisionId, denyDecision.id);
    assert.equal(denial.details.sessionDecision?.ok, true, JSON.stringify(denial.details.sessionDecision));
    assert.equal(denial.details.sessionDecision.action, 'TERMINATE_SESSION_AND_LEASE');
    assert.equal(denial.details.sessionDecision.runSubmission.attempted, true);
    assert.equal(denial.details.sessionDecision.runSubmission.ok, true);
    assert.equal(denial.details.sessionDecision.runSubmission.submitted, 1);

    // 7) Session 终止 + Lease 失效（首次撤销 generation+1、epoch 单调）+ RUN 收尾。
    const sessionAfter = await sessionRowOf(sesG);
    assert.equal(sessionAfter.status, 'TERMINATED');
    assert.equal(Number(sessionAfter.revocation_epoch), 2, 'Session epoch must be incremented exactly once');
    const leaseAfter = await leaseRowOf(leaseG);
    assert.equal(leaseAfter.status, 'REVOKED');
    assert.equal(Number(leaseAfter.lease_generation), 2, 'first lease revocation increments generation once');
    assert.equal(Number(leaseAfter.revocation_epoch), 2);
    const runAAfter = await taskRunRowOf(runA);
    assert.equal(runAAfter.status, 'TERMINATION_REQUESTED');
    assert.equal(runAAfter.termination.source, 'GAPC_P0_07_GRANT_DECISION');
    assert.equal(runAAfter.termination.decisionId, denyDecision.id);
    assert.equal(runAAfter.termination.policyId, 'pol.grant.revoked.stop');
    assert.equal(runAAfter.termination.grantId, grantG);
    assert.equal(runAAfter.termination.revocationEpoch, 2);
    assert.equal(runAAfter.termination.reasonCode, 'GRANT_REVOKED');
    assert.equal(runAAfter.termination.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
    assert.deepEqual(runAAfter.termination.chain, ['RUNNING', 'TERMINATION_REQUESTED']);
    assert.equal(runAAfter.termination.decision.id, denyDecision.id);
    assert.equal(runAAfter.termination.decision.pdpDecisionId, denyDecision.pdp_decision_id);
    assert.equal(runAAfter.result, null);
    assert.deepEqual(historyColumnsOf(runAAfter), runAHistoryBefore, 'TaskRun history/result/digest columns must not be rewritten');
    assert.deepEqual(plain(await taskRunRowOf(runH)), otherRunBefore, 'other grant TaskRun must stay RUNNING');
    assert.deepEqual(plain(await sessionRowOf(sesH)), otherSessionBefore, 'other grant Session must stay untouched');
    assert.deepEqual(plain(await leaseRowOf(leaseH)), otherLeaseBefore, 'other grant Lease must stay untouched');

    // 8) B 不写 Grant/Assignment/Release/Digest；新增 Decision 行计数不变（B 不铸造 Decision）。
    assert.deepEqual(plain((await pool.query('SELECT * FROM market_grant WHERE grant_id=$1', [grantG])).rows[0]), grantBefore);
    assert.deepEqual(plain((await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', [asgG])).rows[0]), assignmentBefore);
    assert.deepEqual(plain((await pool.query('SELECT * FROM package_release WHERE id=$1', [RELEASE_ID])).rows[0]), releaseBefore);
    assert.deepEqual(plain((await pool.query('SELECT * FROM build_artifact WHERE id=$1', [ARTIFACT_ID])).rows[0]), artifactBefore);
    assert.equal(await decisionCount(), decisionsBeforeDeny + 1, 'only the new DENY Decision row is added');
    assert.equal(Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n), runCountBefore, 'no new TaskRun rows');

    // 9) 审计/事件：会话终止 + RUN 提交成功；Decision 证据字段可追溯。
    const terminationAudits = await auditRowsOf(denyDecision.id);
    assert.equal(terminationAudits.length, 1);
    assert.equal(terminationAudits[0].allowed, true);
    assert.equal(terminationAudits[0].scope.sessionId, sesG);
    assert.equal(terminationAudits[0].scope.grantId, grantG);
    assert.equal(terminationAudits[0].scope.policyId, 'pol.grant.revoked.stop');
    assert.equal(terminationAudits[0].scope.decisionId, denyDecision.id);
    assert.equal(terminationAudits[0].scope.sessionChanged, true);
    assert.equal(terminationAudits[0].scope.cascadeCompatibility, false);
    const outbox = await outboxRowsOf(sesG);
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0].event_type, SESSION_GRANT_DECISION_OUTBOX_EVENT);
    assert.equal(outbox[0].payload.decisionId, denyDecision.id);
    assert.equal(outbox[0].payload.grantId, grantG);
    assert.equal(outbox[0].payload.revocationEpoch, 2);
    assert.equal(outbox[0].payload.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
    assert.equal(outbox[0].payload.sessionChanged, true);
    const runSubmittedAudits = await auditRowsOf(denyDecision.id, SESSION_GRANT_DECISION_RUN_SUBMITTED_EVENT);
    assert.equal(runSubmittedAudits.length, 1);
    assert.equal(runSubmittedAudits[0].scope.taskRunId, runA);

    // 10) 重复消费幂等：不二次递增 epoch/generation、不重复审计/事件、RUN 侧已收尾任务不变。
    const repeat = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, {
      decisionId: denyDecision.id,
    });
    assert.equal(repeat.status, 200, JSON.stringify(repeat.body));
    assert.equal(repeat.body.ok, true);
    assert.equal(repeat.body.action, 'TERMINATE_SESSION_AND_LEASE');
    assert.equal(repeat.body.applied, false);
    assert.equal(repeat.body.idempotentReplay, true);
    assert.equal(repeat.body.session.changed, false);
    assert.equal(repeat.body.session.revocationEpochAfter, 2);
    assert.equal(repeat.body.leases[0].changed, false);
    assert.equal(repeat.body.leases[0].generationAfter, 2);
    assert.equal(repeat.body.runSubmission.ok, true);
    assert.equal(repeat.body.runSubmission.submitted[0].changed, false);
    assert.equal(repeat.body.runSubmission.submitted[0].skippedReason, 'ALREADY_TERMINATING_OR_FINAL');
    const sessionAfterRepeat = await sessionRowOf(sesG);
    const leaseAfterRepeat = await leaseRowOf(leaseG);
    assert.equal(Number(sessionAfterRepeat.revocation_epoch), 2);
    assert.equal(Number(leaseAfterRepeat.lease_generation), 2);
    assert.equal(Number(leaseAfterRepeat.revocation_epoch), 2);
    assert.equal((await auditRowsOf(denyDecision.id)).length, 1);
    assert.equal((await outboxRowsOf(sesG)).length, 1);
    assert.equal((await auditRowsOf(denyDecision.id, SESSION_GRANT_DECISION_RUN_SUBMITTED_EVENT)).length, 1);

    t.diagnostic(`GAPC-P0-07-B-STOP ${JSON.stringify({
      grantId: grantG,
      oldAllowDecisionId: allowDecision.id,
      newDenyDecisionId: denyDecision.id,
      policyId: 'pol.grant.revoked.stop',
      consumerGuidance: 'STOP_SESSION_AND_REVOKE_LEASE',
      session: { id: sesG, before: 'READY', after: sessionAfter.status, epoch: Number(sessionAfter.revocation_epoch) },
      lease: { id: leaseG, before: 'ACTIVE', after: leaseAfter.status, generation: Number(leaseAfter.lease_generation), epoch: Number(leaseAfter.revocation_epoch) },
      taskRun: { id: runA, before: 'RUNNING', after: runAAfter.status, chain: runAAfter.termination.chain },
      oldAllowNotReplayed: true,
      idempotentReplay: true,
      historyColumnsUnchanged: true,
      grantAssignmentUnchanged: true,
      otherGrantUnaffected: true,
    })}`);
  } finally {
    await runtime?.close().catch(() => {});
    client.release();
  }
});

test('B11 STOP 补：EXPIRED / 非 ACTIVE Grant → 新 DENY（STOP）→ Session 终止 + Lease 失效 + RUN 收尾', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource: createErpMockDataSource(),
    env: ERP_ENV,
    nodeEnv: 'test',
    onGrantStopDecision: createGrantStopDecisionHook(pool, { origin: 'erp-tool-gate' }),
  });
  const toolArgs = { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED };
  try {
    const scenarios = [
      {
        key: 'expired',
        grantId: `agr.p007b.expired.${suffix}`,
        makeInvalid: (grantId) => pool.query("UPDATE market_grant SET expires_at = now() - interval '1 minute' WHERE grant_id=$1", [grantId]),
        reason: 'GRANT_EXPIRED',
        policyId: 'pol.grant.expired.stop',
      },
      {
        key: 'not-active',
        grantId: `agr.p007b.superseded.${suffix}`,
        makeInvalid: (grantId) => pool.query("UPDATE market_grant SET status='SUPERSEDED' WHERE grant_id=$1", [grantId]),
        reason: 'GRANT_NOT_ACTIVE',
        policyId: 'pol.grant.not_active.stop',
      },
    ];
    for (const item of scenarios) {
      const client = await pool.connect();
      const asgId = `asg.p007b.${item.key}.${suffix}`;
      const sesId = `ses.p007b.${item.key}.${suffix}`;
      const leaseId = `lease.p007b.${item.key}.${suffix}`;
      const runId = `run.p007b.${item.key}.${suffix}`;
      try {
        const { taskDef } = await seedRunningScenario(client, {
          suffix: `${item.key}-${suffix}`, grantId: item.grantId, assignmentId: asgId,
          position: `pos.p007b.${item.key}.${suffix}`, sessionId: sesId, leaseId,
          runId, taskDefinitionId: `${item.key}-${suffix}`, epoch: 1,
        });
        await createRunningRun(runId, asgId, taskDef, sesId, leaseId);
        await item.makeInvalid(item.grantId);
        const requestId = `p007b-${item.key}-${suffix}`;
        const response = await erpToolCall(runtime, ERP_TOOL, toolArgs, {
          actor: ACTOR,
          requestId,
          runtimeActor: runtimeActorForGrant(item.grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
        });
        assert.equal(response.result.isError, true, `${item.key}: denied expected`);
        const error = response.result.structuredContent.error;
        assert.equal(error.details.reasonCode, item.reason, `${item.key}: ${JSON.stringify(error)}`);
        assert.equal(error.details.policyId, item.policyId);
        assert.equal(error.details.sessionDecision?.ok, true, `${item.key}: ${JSON.stringify(error.details.sessionDecision)}`);
        assert.equal(error.details.sessionDecision.action, 'TERMINATE_SESSION_AND_LEASE');
        assert.equal((await sessionRowOf(sesId)).status, 'TERMINATED', item.key);
        assert.equal((await leaseRowOf(leaseId)).status, 'REVOKED', item.key);
        const runRow = await taskRunRowOf(runId);
        assert.equal(runRow.status, 'TERMINATION_REQUESTED', item.key);
        assert.equal(runRow.termination.reasonCode, item.reason, item.key);
        assert.equal(runRow.termination.policyId, item.policyId, item.key);
        const rows = await decisionRows(requestId);
        assert.equal(rows.length, 1, item.key);
        assert.equal(rows[0].decision, 'DENY', item.key);
        assert.equal(rows[0].policy_id, item.policyId, item.key);
        assert.equal(rows[0].revocation_epoch, 1, item.key);
        t.diagnostic(`GAPC-P0-07-B-${item.key.toUpperCase()} ${JSON.stringify({
          grantId: item.grantId,
          decisionId: rows[0].id,
          reasonCode: item.reason,
          policyId: item.policyId,
          session: (await sessionRowOf(sesId)).status,
          lease: (await leaseRowOf(leaseId)).status,
          taskRun: (await taskRunRowOf(runId)).status,
        })}`);
      } finally {
        client.release();
      }
    }
  } finally {
    await runtime.close().catch(() => {});
  }
});

test('B11 DENY_ONLY：只拒绝不终止；手工入口同样不终止；无 Decision/未知 Decision 不变更状态', async () => {
  const suffix = randomUUID().slice(0, 8);
  const grantG = `agr.p007b.denyonly.${suffix}`;
  const asgG = `asg.p007b.denyonly.${suffix}`;
  const sesG = `ses.p007b.denyonly.${suffix}`;
  const leaseG = `lease.p007b.denyonly.${suffix}`;
  const runId = `run.p007b.denyonly.${suffix}`;
  const client = await pool.connect();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource: createErpMockDataSource(),
    env: ERP_ENV,
    nodeEnv: 'test',
    onGrantStopDecision: createGrantStopDecisionHook(pool, { origin: 'erp-tool-gate' }),
  });
  try {
    const { taskDef } = await seedRunningScenario(client, {
      suffix: `denyonly-${suffix}`, grantId: grantG, assignmentId: asgG,
      position: `pos.p007b.denyonly.${suffix}`, sessionId: sesG, leaseId: leaseG,
      runId, taskDefinitionId: `denyonly-${suffix}`, epoch: 1,
    });
    await createRunningRun(runId, asgG, taskDef, sesG, leaseG);
    const sessionBefore = plain(await sessionRowOf(sesG));
    const leaseBefore = plain(await leaseRowOf(leaseG));
    const runBefore = plain(await taskRunRowOf(runId));
    const missingGrant = `agr.p007b.missing.${suffix}`;
    const requestId = `p007b-denyonly-${suffix}`;
    const response = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(missingGrant, { tenantId: TENANT, sessionId: sesG, taskId: runId }),
    });
    assert.equal(response.result.isError, true);
    const error = response.result.structuredContent.error;
    assert.equal(error.details.reasonCode, 'GRANT_NOT_FOUND');
    assert.equal(error.details.policyId, 'pol.grant.not_found.deny');
    assert.equal(error.details.sessionDecision, undefined, 'DENY_ONLY must not enter termination result');
    const rows = await decisionRows(requestId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].decision, 'DENY');
    assert.equal(rows[0].policy_id, 'pol.grant.not_found.deny');
    assert.deepEqual(plain(await sessionRowOf(sesG)), sessionBefore);
    assert.deepEqual(plain(await leaseRowOf(leaseG)), leaseBefore);
    assert.deepEqual(plain(await taskRunRowOf(runId)), runBefore);
    assert.equal((await auditRowsOf(rows[0].id)).length, 0);
    assert.equal((await outboxRowsOf(sesG)).length, 0);

    // 手工入口消费 DENY_ONLY → 返回 DENY_ONLY，不终止。
    const manual = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, {
      decisionId: rows[0].id,
    });
    assert.equal(manual.status, 200, JSON.stringify(manual.body));
    assert.equal(manual.body.ok, true);
    assert.equal(manual.body.applied, false);
    assert.equal(manual.body.action, 'DENY_ONLY');
    assert.equal(manual.body.consumerGuidance, 'DENY_ONLY');
    assert.equal(manual.body.skipCode, 'DENY_ONLY_NO_TERMINATION');
    assert.deepEqual(plain(await sessionRowOf(sesG)), sessionBefore);
    assert.deepEqual(plain(await leaseRowOf(leaseG)), leaseBefore);
    assert.deepEqual(plain(await taskRunRowOf(runId)), runBefore);

    // 无 Decision → 400；不存在 → 404；均不改状态。
    const missing = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, {});
    assert.equal(missing.status, 400);
    assert.equal(codeOf(missing.body), 'AUTHORIZATION_DECISION_REQUIRED');
    const unknown = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: 'ad.p007b.unknown' });
    assert.equal(unknown.status, 404);
    assert.equal(codeOf(unknown.body), 'AUTHORIZATION_DECISION_NOT_FOUND');
    assert.deepEqual(plain(await sessionRowOf(sesG)), sessionBefore);
    assert.deepEqual(plain(await leaseRowOf(leaseG)), leaseBefore);
    assert.deepEqual(plain(await taskRunRowOf(runId)), runBefore);
  } finally {
    await runtime.close().catch(() => {});
    client.release();
  }
});

test('B11 失败关闭：错误策略/缺 Grant 证据/grant 不匹配/旧 epoch/旧 DENY 恢复/任务不匹配 → 不终止；随后正确 STOP 可消费', async () => {
  const suffix = randomUUID().slice(0, 8);
  const grantG = `agr.p007b.neg.${suffix}`;
  const grantOther = `agr.p007b.negother.${suffix}`;
  const grantValid = `agr.p007b.negvalid.${suffix}`;
  const asgG = `asg.p007b.neg.${suffix}`;
  const sesG = `ses.p007b.neg.${suffix}`;
  const leaseG = `lease.p007b.neg.${suffix}`;
  const runId = `run.p007b.neg.${suffix}`;
  const asgH = `asg.p007b.negother.${suffix}`;
  const sesH = `ses.p007b.negother.${suffix}`;
  const leaseH = `lease.p007b.negother.${suffix}`;
  const runH = `run.p007b.negother.${suffix}`;
  const asgV = `asg.p007b.negvalid.${suffix}`;
  const sesV = `ses.p007b.negvalid.${suffix}`;
  const leaseV = `lease.p007b.negvalid.${suffix}`;
  const runV = `run.p007b.negvalid.${suffix}`;
  const client = await pool.connect();
  let runtime = null;
  try {
    const { taskDef: tdG } = await seedRunningScenario(client, {
      suffix: `neg-${suffix}`, grantId: grantG, assignmentId: asgG,
      position: `pos.p007b.neg.${suffix}`, sessionId: sesG, leaseId: leaseG,
      runId, taskDefinitionId: `neg-${suffix}`, epoch: 1,
    });
    const { taskDef: tdH } = await seedRunningScenario(client, {
      suffix: `negother-${suffix}`, grantId: grantOther, assignmentId: asgH,
      position: `pos.p007b.negother.${suffix}`, sessionId: sesH, leaseId: leaseH,
      runId: runH, taskDefinitionId: `negother-${suffix}`, epoch: 1,
    });
    const { taskDef: tdV } = await seedRunningScenario(client, {
      suffix: `negvalid-${suffix}`, grantId: grantValid, assignmentId: asgV,
      position: `pos.p007b.negvalid.${suffix}`, sessionId: sesV, leaseId: leaseV,
      runId: runV, taskDefinitionId: `negvalid-${suffix}`, epoch: 1,
    });
    await createRunningRun(runId, asgG, tdG, sesG, leaseG);
    await createRunningRun(runH, asgH, tdH, sesH, leaseH);
    await createRunningRun(runV, asgV, tdV, sesV, leaseV);

    // 先用真实工具门（不接 hook）产生一条有效的新 DENY（grantG epoch 2）。
    const dataSource = createErpMockDataSource();
    runtime = createErpMcpRuntime({ db: pool, dataSource, env: ERP_ENV, nodeEnv: 'test' });
    const requestId = `p007b-neg-${suffix}`;
    const denyResp = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantG, { tenantId: TENANT, sessionId: sesG, taskId: runId }),
    });
    assert.equal(denyResp.result.isError, false, 'still ACTIVE before revoke');
    await revokeGrantFixture(pool, { tenantId: TENANT, grantId: grantG, reason: 'p007b neg revoke' });
    const denyResp2 = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantG, { tenantId: TENANT, sessionId: sesG, taskId: runId }),
    });
    assert.equal(denyResp2.result.isError, true);
    const denyRows = await decisionRows(requestId);
    assert.equal(denyRows.length, 2);
    const realDenyId = denyRows[1].id;
    assert.equal(denyRows[1].decision, 'DENY');

    const sessionBefore = plain(await sessionRowOf(sesG));
    const leaseBefore = plain(await leaseRowOf(leaseG));
    const runBefore = plain(await taskRunRowOf(runId));
    const sessionVBefore = plain(await sessionRowOf(sesV));
    const leaseVBefore = plain(await leaseRowOf(leaseV));
    const runVBefore = plain(await taskRunRowOf(runV));

    // 1) 策略不在 pol.grant 目录 / reason 不匹配 → POLICY_NOT_TERMINATING（不终止）。
    const wrongPolicy = await recordDenyDecision({
      policyId: 'policy:something-else', reasonCode: 'EXPLICIT_DENY', grantId: grantG, revocationEpoch: 2,
      sessionId: sesG, taskRunId: runId,
    });
    const wrongPolicyResp = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: wrongPolicy });
    assert.equal(wrongPolicyResp.status, 200, JSON.stringify(wrongPolicyResp.body));
    assert.equal(wrongPolicyResp.body.action, 'POLICY_NOT_TERMINATING');
    assert.equal(wrongPolicyResp.body.applied, false);
    const reasonMismatch = await recordDenyDecision({
      policyId: 'pol.grant.revoked.stop', reasonCode: 'GRANT_EXPIRED', grantId: grantG, revocationEpoch: 2,
      sessionId: sesG, taskRunId: runId,
    });
    const reasonMismatchResp = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: reasonMismatch });
    assert.equal(reasonMismatchResp.status, 200);
    assert.equal(reasonMismatchResp.body.action, 'POLICY_NOT_TERMINATING');
    assert.equal(reasonMismatchResp.body.skipCode, 'DECISION_POLICY_REASON_MISMATCH');

    // 2) STOP 缺 grantId/revocationEpoch → 409 GRANT_EVIDENCE_REQUIRED。
    const missingEvidence = await recordDenyDecision({
      grantId: null, revocationEpoch: null, sessionId: sesG, taskRunId: runId,
    });
    const missingEvidenceResp = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: missingEvidence });
    assert.equal(missingEvidenceResp.status, 409);
    assert.equal(codeOf(missingEvidenceResp.body), 'AUTHORIZATION_DECISION_GRANT_EVIDENCE_REQUIRED');

    // 3) Session 的 grant 与 Decision grantId 不一致 → 409 GRANT_MISMATCH（Session 未改）。
    const grantMismatch = await recordDenyDecision({
      grantId: grantValid, revocationEpoch: 1, sessionId: sesG, taskRunId: runId,
    });
    const grantMismatchResp = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: grantMismatch });
    assert.equal(grantMismatchResp.status, 409);
    assert.equal(codeOf(grantMismatchResp.body), 'AUTHORIZATION_DECISION_GRANT_MISMATCH');

    // 4) 旧 epoch（Decision epoch=1，当前 Grant epoch=2）→ 409 EPOCH_STALE。
    const staleEpoch = await recordDenyDecision({
      grantId: grantG, revocationEpoch: 1, sessionId: sesG, taskRunId: runId,
    });
    const staleEpochResp = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: staleEpoch });
    assert.equal(staleEpochResp.status, 409);
    assert.equal(codeOf(staleEpochResp.body), 'AUTHORIZATION_DECISION_EPOCH_STALE');

    // 5) 旧 DENY 但 Grant 现已有效 ACTIVE → 409 DECISION_STALE（旧 DENY 不重放；不终止有效会话）。
    const staleDeny = await recordDenyDecision({
      reasonCode: 'GRANT_NOT_ACTIVE', policyId: 'pol.grant.not_active.stop',
      grantId: grantValid, revocationEpoch: 1, grantStatus: 'ACTIVE', sessionId: sesV, taskRunId: runV,
    });
    const staleDenyResp = await call('POST', `/api/v1/market/sessions/${sesV}/authorization-decision`, { decisionId: staleDeny });
    assert.equal(staleDenyResp.status, 409);
    assert.equal(codeOf(staleDenyResp.body), 'AUTHORIZATION_DECISION_STALE');
    assert.deepEqual(plain(await sessionRowOf(sesV)), sessionVBefore);
    assert.deepEqual(plain(await leaseRowOf(leaseV)), leaseVBefore);
    assert.deepEqual(plain(await taskRunRowOf(runV)), runVBefore);

    // 6) TaskRun 不属于目标 Session → 409 TASK_SESSION_MISMATCH。
    const taskMismatch = await recordDenyDecision({
      grantId: grantG, revocationEpoch: 2, sessionId: sesG, taskRunId: runH,
    });
    const taskMismatchResp = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: taskMismatch });
    assert.equal(taskMismatchResp.status, 409);
    assert.equal(codeOf(taskMismatchResp.body), 'AUTHORIZATION_DECISION_TASK_SESSION_MISMATCH');

    // 7) Decision 指向另一 Session（手工路径指定 sesG）→ 409 SESSION_MISMATCH。
    const sessionMismatch = await recordDenyDecision({
      grantId: grantG, revocationEpoch: 2, sessionId: sesH, taskRunId: runH,
    });
    const sessionMismatchResp = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: sessionMismatch });
    assert.equal(sessionMismatchResp.status, 409);
    assert.equal(codeOf(sessionMismatchResp.body), 'AUTHORIZATION_DECISION_SESSION_MISMATCH');

    // 全部失败关闭后，目标 Session/Lease/TaskRun 均原样。
    assert.deepEqual(plain(await sessionRowOf(sesG)), sessionBefore);
    assert.deepEqual(plain(await leaseRowOf(leaseG)), leaseBefore);
    assert.deepEqual(plain(await taskRunRowOf(runId)), runBefore);
    assert.equal((await auditRowsOf(realDenyId)).length, 0, 'failed attempts must not write termination audit');
    assert.equal((await outboxRowsOf(sesG)).length, 0);

    // 8) 正确 STOP Decision 仍可消费（证明失败关闭不会留下半终止状态）。
    const okResp = await call('POST', `/api/v1/market/sessions/${sesG}/authorization-decision`, { decisionId: realDenyId });
    assert.equal(okResp.status, 200, JSON.stringify(okResp.body));
    assert.equal(okResp.body.ok, true);
    assert.equal(okResp.body.action, 'TERMINATE_SESSION_AND_LEASE');
    assert.equal(okResp.body.applied, true);
    assert.equal((await sessionRowOf(sesG)).status, 'TERMINATED');
    assert.equal((await leaseRowOf(leaseG)).status, 'REVOKED');
    assert.equal((await taskRunRowOf(runId)).status, 'TERMINATION_REQUESTED');
  } finally {
    await runtime?.close().catch(() => {});
    client.release();
  }
});

test('B11 手工入口联合路径：工具门产生新 DENY（未接 hook）→ 手工 POST session authorization-decision → Session/Lease 终止 + RUN 收尾', async () => {
  const suffix = randomUUID().slice(0, 8);
  const grantId = `agr.p007b.manual.${suffix}`;
  const asgId = `asg.p007b.manual.${suffix}`;
  const sesId = `ses.p007b.manual.${suffix}`;
  const leaseId = `lease.p007b.manual.${suffix}`;
  const runId = `run.p007b.manual.${suffix}`;
  const client = await pool.connect();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource: createErpMockDataSource(),
    env: ERP_ENV,
    nodeEnv: 'test',
    // 不接 hook：模拟调用方拿到新 DENY 后，手动提交 Decision ID 给 session-api。
  });
  try {
    const { taskDef } = await seedRunningScenario(client, {
      suffix: `manual-${suffix}`, grantId, assignmentId: asgId,
      position: `pos.p007b.manual.${suffix}`, sessionId: sesId, leaseId,
      runId, taskDefinitionId: `manual-${suffix}`, epoch: 1,
    });
    await createRunningRun(runId, asgId, taskDef, sesId, leaseId);
    const requestId = `p007b-manual-${suffix}`;
    const allow = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    assert.equal(allow.result.isError, false);
    await revokeGrantFixture(pool, { tenantId: TENANT, grantId, reason: 'p007b manual revoke' });
    const deny = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    assert.equal(deny.result.isError, true);
    const rows = await decisionRows(requestId);
    assert.equal(rows.length, 2);
    const denyDecision = rows[1];
    assert.equal(denyDecision.decision, 'DENY');
    // 未接 hook：工具门拒绝本身不终止 Session/Lease/TaskRun。
    assert.equal((await sessionRowOf(sesId)).status, 'READY');
    assert.equal((await leaseRowOf(leaseId)).status, 'ACTIVE');
    assert.equal((await taskRunRowOf(runId)).status, 'RUNNING');

    // 手工提交 Decision ID（authorization_decisions.id）→ session-api 消费 → RUN helper 收尾。
    const manual = await call('POST', `/api/v1/market/sessions/${sesId}/authorization-decision`, {
      decisionId: denyDecision.id,
    });
    assert.equal(manual.status, 200, JSON.stringify(manual.body));
    assert.equal(manual.body.ok, true);
    assert.equal(manual.body.applied, true);
    assert.equal(manual.body.action, 'TERMINATE_SESSION_AND_LEASE');
    assert.equal(manual.body.decisionId, denyDecision.id);
    assert.equal(manual.body.policyId, 'pol.grant.revoked.stop');
    assert.equal(manual.body.grantId, grantId);
    assert.equal(manual.body.revocationEpoch, 2);
    assert.equal(manual.body.reasonCode, 'GRANT_REVOKED');
    assert.equal(manual.body.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
    assert.equal(manual.body.runSubmission.transport, 'in_process_helper');
    assert.equal(manual.body.runSubmission.ok, true);
    assert.equal(manual.body.runSubmission.attempted, true);
    assert.equal(manual.body.runSubmission.submitted.length, 1);
    assert.equal(manual.body.runSubmission.submitted[0].taskRunId, runId);
    assert.equal(manual.body.runSubmission.submitted[0].changed, true);
    assert.equal((await sessionRowOf(sesId)).status, 'TERMINATED');
    assert.equal((await leaseRowOf(leaseId)).status, 'REVOKED');
    const runRow = await taskRunRowOf(runId);
    assert.equal(runRow.status, 'TERMINATION_REQUESTED');
    assert.equal(runRow.termination.decisionId, denyDecision.id);
    assert.equal((await auditRowsOf(denyDecision.id)).length, 1);
    assert.equal((await outboxRowsOf(sesId)).length, 1);
  } finally {
    await runtime.close().catch(() => {});
    client.release();
  }
});

test('B11 联合收尾：AWAITING_REVIEW 在途任务 → B STOP → RUN 终止链 + task_run_lease_binding RELEASED（不投递结果）', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const grantId = `agr.p007b.await.${suffix}`;
  const asgId = `asg.p007b.await.${suffix}`;
  const sesId = `ses.p007b.await.${suffix}`;
  const leaseId = `lease.p007b.await.${suffix}`;
  const runId = `run.p007b.await.${suffix}`;
  const client = await pool.connect();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource: createErpMockDataSource(),
    env: ERP_ENV,
    nodeEnv: 'test',
    onGrantStopDecision: createGrantStopDecisionHook(pool, { origin: 'erp-tool-gate' }),
  });
  try {
    const { taskDef } = await seedRunningScenario(client, {
      suffix: `await-${suffix}`, grantId, assignmentId: asgId,
      position: `pos.p007b.await.${suffix}`, sessionId: sesId, leaseId,
      runId, taskDefinitionId: `await-${suffix}`, epoch: 1,
    });
    await createRunningRun(runId, asgId, taskDef, sesId, leaseId);
    // 夹具：把在途任务置为 AWAITING_REVIEW（保持 ACTIVE binding；不伪造结果/不投递）。
    await pool.query("UPDATE task_run SET status='AWAITING_REVIEW' WHERE id=$1", [runId]);
    const historyBefore = historyColumnsOf(await taskRunRowOf(runId));
    const bindingBefore = (await pool.query(
      "SELECT binding_id,status,release_reason FROM task_run_lease_binding WHERE task_run_id=$1",
      [runId],
    )).rows[0];
    assert.equal(bindingBefore.status, 'ACTIVE');

    await revokeGrantFixture(pool, { tenantId: TENANT, grantId, reason: 'p007b await revoke' });
    const requestId = `p007b-await-${suffix}`;
    const response = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    assert.equal(response.result.isError, true);
    const error = response.result.structuredContent.error;
    assert.equal(error.details.reasonCode, 'GRANT_REVOKED');
    assert.equal(error.details.sessionDecision?.ok, true, JSON.stringify(error.details.sessionDecision));
    const rows = await decisionRows(requestId);
    assert.equal(rows.length, 1);
    const denyDecision = rows[0];

    assert.equal((await sessionRowOf(sesId)).status, 'TERMINATED');
    assert.equal((await leaseRowOf(leaseId)).status, 'REVOKED');
    const runAfter = await taskRunRowOf(runId);
    assert.equal(runAfter.status, 'TERMINATED');
    assert.equal(runAfter.review_state, 'CANCELLED');
    assert.equal(runAfter.output_status, 'DENIED');
    assert.deepEqual(runAfter.termination.chain, ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
    assert.equal(runAfter.termination.source, 'GAPC_P0_07_GRANT_DECISION');
    assert.equal(runAfter.termination.decisionId, denyDecision.id);
    assert.equal(runAfter.result, null);
    assert.deepEqual(historyColumnsOf(runAfter), historyBefore, 'TaskRun result/digest/history must not be rewritten');
    const bindingAfter = (await pool.query(
      'SELECT status, release_reason, released_at FROM task_run_lease_binding WHERE task_run_id=$1',
      [runId],
    )).rows[0];
    assert.equal(bindingAfter.status, 'RELEASED');
    assert.equal(bindingAfter.release_reason, 'TASK_TERMINATED');
    assert.ok(bindingAfter.released_at);
    const deliveries = Number((await pool.query('SELECT count(*)::int AS n FROM task_run_output_delivery WHERE task_run_id=$1', [runId])).rows[0].n);
    assert.equal(deliveries, 0, 'terminated AWAITING_REVIEW result must not be delivered');
    t.diagnostic(`GAPC-P0-07-B-AWAITING ${JSON.stringify({
      grantId,
      decisionId: denyDecision.id,
      session: (await sessionRowOf(sesId)).status,
      lease: (await leaseRowOf(leaseId)).status,
      taskRun: runAfter.status,
      binding: bindingAfter.status,
      deliveries,
    })}`);
  } finally {
    await runtime.close().catch(() => {});
    client.release();
  }
});

test('B11 与 C 旧级联兼容（双终止）：C 已置 session=TERMINATED/lease=REVOKED → B 幂等确认+补审计+提交 RUN，不二次递增、不恢复 ACTIVE', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const grantId = `agr.p007b.cascade.${suffix}`;
  const asgId = `asg.p007b.cascade.${suffix}`;
  const sesId = `ses.p007b.cascade.${suffix}`;
  const leaseId = `lease.p007b.cascade.${suffix}`;
  const runId = `run.p007b.cascade.${suffix}`;
  const client = await pool.connect();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource: createErpMockDataSource(),
    env: ERP_ENV,
    nodeEnv: 'test',
    // 不接 hook：由测试显式提交 Decision，便于固定「C 级联已发生」的时序。
  });
  try {
    const { taskDef } = await seedRunningScenario(client, {
      suffix: `cascade-${suffix}`, grantId, assignmentId: asgId,
      position: `pos.p007b.cascade.${suffix}`, sessionId: sesId, leaseId,
      runId, taskDefinitionId: `cascade-${suffix}`, epoch: 1,
    });
    await createRunningRun(runId, asgId, taskDef, sesId, leaseId);
    const requestId = `p007b-cascade-${suffix}`;
    await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    // C 撤权（grant epoch 1→2）+ C 旧级联（当前仍写 session TERMINATED/epoch+1 与 lease REVOKED，
    // 且不递增 lease_generation；本用例固定 PR-C 未启动时的真实时序）。
    await revokeGrantFixture(pool, { tenantId: TENANT, grantId, reason: 'p007b cascade revoke' });
    await client.query(
      "UPDATE market_session SET status='TERMINATED', revocation_epoch=revocation_epoch+1, updated_at=now() WHERE session_id=$1",
      [sesId],
    );
    await client.query(
      "UPDATE market_lease SET status='REVOKED', revocation_epoch=GREATEST(revocation_epoch, 2) WHERE lease_id=$1",
      [leaseId],
    );
    const sessionAfterCascade = plain(await sessionRowOf(sesId));
    const leaseAfterCascade = plain(await leaseRowOf(leaseId));
    assert.equal(sessionAfterCascade.status, 'TERMINATED');
    assert.equal(Number(sessionAfterCascade.revocation_epoch), 2);
    assert.equal(leaseAfterCascade.status, 'REVOKED');
    assert.equal(Number(leaseAfterCascade.lease_generation), 1, 'C legacy cascade does not bump lease_generation');
    const runBefore = plain(await taskRunRowOf(runId));
    assert.equal(runBefore.status, 'RUNNING');

    // 在 C 已终止后产生新 DENY Decision（Grant 已 REVOKED epoch=2）；工具仍被拒绝、不执行。
    const denyResp = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    assert.equal(denyResp.result.isError, true);
    const rows = await decisionRows(requestId);
    const denyDecision = rows.at(-1);
    assert.equal(denyDecision.decision, 'DENY');
    assert.equal(denyDecision.revocation_epoch, 2);

    const consumed = await call('POST', `/api/v1/market/sessions/${sesId}/authorization-decision`, {
      decisionId: denyDecision.id,
    });
    assert.equal(consumed.status, 200, JSON.stringify(consumed.body));
    assert.equal(consumed.body.ok, true);
    assert.equal(consumed.body.action, 'TERMINATE_SESSION_AND_LEASE');
    assert.equal(consumed.body.cascadeCompatibility, true);
    assert.equal(consumed.body.session.changed, false);
    assert.equal(consumed.body.session.revocationEpochBefore, 2);
    assert.equal(consumed.body.session.revocationEpochAfter, 2);
    assert.equal(consumed.body.leases[0].changed, false);
    assert.equal(consumed.body.leases[0].generationBefore, 1);
    assert.equal(consumed.body.leases[0].generationAfter, 1);
    assert.equal(consumed.body.leases[0].revocationEpochBefore, 2);
    assert.equal(consumed.body.leases[0].revocationEpochAfter, 2);
    assert.equal(consumed.body.auditWritten, true, 'B must backfill termination audit after C cascade');
    assert.equal(consumed.body.outboxEventWritten, true);
    assert.equal(consumed.body.runSubmission.ok, true);
    assert.equal(consumed.body.runSubmission.submitted[0].taskRunId, runId);
    assert.equal(consumed.body.runSubmission.submitted[0].changed, true, 'RUN still closes the in-flight TaskRun');
    assert.equal(consumed.body.applied, true);

    const sessionAfter = await sessionRowOf(sesId);
    const leaseAfter = await leaseRowOf(leaseId);
    assert.equal(sessionAfter.status, 'TERMINATED');
    assert.equal(Number(sessionAfter.revocation_epoch), 2, 'no second epoch increment');
    assert.equal(leaseAfter.status, 'REVOKED');
    assert.equal(Number(leaseAfter.lease_generation), 1, 'no second generation increment');
    assert.equal(Number(leaseAfter.revocation_epoch), 2);
    const runAfter = await taskRunRowOf(runId);
    assert.equal(runAfter.status, 'TERMINATION_REQUESTED');
    assert.equal(runAfter.termination.decisionId, denyDecision.id);
    const audits = await auditRowsOf(denyDecision.id);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].scope.cascadeCompatibility, true);
    assert.equal(audits[0].scope.sessionChanged, false);
    assert.equal((await outboxRowsOf(sesId)).length, 1);

    // 第三次重复消费仍幂等。
    const repeat = await call('POST', `/api/v1/market/sessions/${sesId}/authorization-decision`, {
      decisionId: denyDecision.id,
    });
    assert.equal(repeat.status, 200);
    assert.equal(repeat.body.idempotentReplay, true);
    assert.equal(repeat.body.applied, false);
    assert.equal(Number((await sessionRowOf(sesId)).revocation_epoch), 2);
    assert.equal(Number((await leaseRowOf(leaseId)).lease_generation), 1);
    assert.equal((await auditRowsOf(denyDecision.id)).length, 1);
    t.diagnostic(`GAPC-P0-07-B-CASCADE ${JSON.stringify({
      grantId,
      decisionId: denyDecision.id,
      cascade: { sessionEpochBefore: 2, sessionEpochAfter: Number(sessionAfter.revocation_epoch), leaseGenerationBefore: 1, leaseGenerationAfter: Number(leaseAfter.lease_generation) },
      auditBackfilled: true,
      taskRun: { before: runBefore.status, after: runAfter.status },
      cascadeCompatibility: true,
    })}`);
  } finally {
    await runtime.close().catch(() => {});
    client.release();
  }
});

test('B11 失败补偿/重试：Session/Lease 终止后 RUN 提交失败 → 502 + 失败审计，不回滚、不重复递增；同一 decisionId 重试成功', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const grantId = `agr.p007b.retry.${suffix}`;
  const asgId = `asg.p007b.retry.${suffix}`;
  const sesId = `ses.p007b.retry.${suffix}`;
  const leaseId = `lease.p007b.retry.${suffix}`;
  const runId = `run.p007b.retry.${suffix}`;
  const client = await pool.connect();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource: createErpMockDataSource(),
    env: ERP_ENV,
    nodeEnv: 'test',
  });
  let flakyApp = null;
  try {
    const { taskDef } = await seedRunningScenario(client, {
      suffix: `retry-${suffix}`, grantId, assignmentId: asgId,
      position: `pos.p007b.retry.${suffix}`, sessionId: sesId, leaseId,
      runId, taskDefinitionId: `retry-${suffix}`, epoch: 1,
    });
    await createRunningRun(runId, asgId, taskDef, sesId, leaseId);
    const requestId = `p007b-retry-${suffix}`;
    await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    await revokeGrantFixture(pool, { tenantId: TENANT, grantId, reason: 'p007b retry revoke' });
    const denyResp = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    assert.equal(denyResp.result.isError, true);
    const rows = await decisionRows(requestId);
    const denyDecision = rows.at(-1);

    // 仅让 RUN helper 的 TaskRun 终态写入失败：B 的 Session/Lease 事务仍应提交（已终止不回滚）。
    let failRunWrite = true;
    const flakyPool = {
      query: (text, values) => pool.query(text, values),
      connect: async () => {
        const real = await pool.connect();
        return {
          query: async (text, values) => {
            if (failRunWrite && /UPDATE\s+task_run\s+SET status='TERMINATION_REQUESTED'/i.test(String(text))) {
              throw new Error('simulated RUN task_run write failure');
            }
            return real.query(text, values);
          },
          release: () => real.release(),
        };
      },
    };
    flakyApp = makeApp(flakyPool);
    await flakyApp.ready();

    const failed = await call('POST', `/api/v1/market/sessions/${sesId}/authorization-decision`, {
      decisionId: denyDecision.id,
    }, flakyApp);
    assert.equal(failed.status, 502, JSON.stringify(failed.body));
    assert.equal(codeOf(failed.body), 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED');
    assert.equal(failed.body.error.details.sessionTerminated, true);
    assert.equal(failed.body.error.details.leaseRevoked, true);
    assert.equal(failed.body.error.details.retryable, true);
    // 已终止状态保留且只递增一次；TaskRun 仍未收尾（RUN 写入失败）。
    assert.equal((await sessionRowOf(sesId)).status, 'TERMINATED');
    assert.equal(Number((await sessionRowOf(sesId)).revocation_epoch), 2);
    assert.equal((await leaseRowOf(leaseId)).status, 'REVOKED');
    assert.equal(Number((await leaseRowOf(leaseId)).lease_generation), 2);
    assert.equal(Number((await leaseRowOf(leaseId)).revocation_epoch), 2);
    assert.equal((await taskRunRowOf(runId)).status, 'RUNNING');
    const failureAudits = await auditRowsOf(denyDecision.id, SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED_EVENT);
    assert.equal(failureAudits.length, 1);
    assert.equal(failureAudits[0].allowed, false);
    assert.equal(failureAudits[0].scope.taskRunId, runId);
    assert.equal(failureAudits[0].scope.retryable, true);
    assert.equal((await auditRowsOf(denyDecision.id, SESSION_GRANT_DECISION_AUDIT_EVENT)).length, 1);

    // 重试：RUN 恢复后同一 decisionId 成功收尾；Session/Lease 不二次递增、不重复审计/事件。
    failRunWrite = false;
    const retry = await call('POST', `/api/v1/market/sessions/${sesId}/authorization-decision`, {
      decisionId: denyDecision.id,
    }, flakyApp);
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.ok, true);
    assert.equal(retry.body.applied, true);
    assert.equal(retry.body.idempotentReplay, false);
    assert.equal(retry.body.session.changed, false);
    assert.equal(retry.body.leases[0].changed, false);
    assert.equal(retry.body.runSubmission.ok, true);
    assert.equal(retry.body.runSubmission.submitted[0].changed, true);
    assert.equal((await sessionRowOf(sesId)).status, 'TERMINATED');
    assert.equal(Number((await sessionRowOf(sesId)).revocation_epoch), 2);
    assert.equal(Number((await leaseRowOf(leaseId)).lease_generation), 2);
    assert.equal(Number((await leaseRowOf(leaseId)).revocation_epoch), 2);
    assert.equal((await taskRunRowOf(runId)).status, 'TERMINATION_REQUESTED');
    assert.equal((await auditRowsOf(denyDecision.id, SESSION_GRANT_DECISION_AUDIT_EVENT)).length, 1);
    assert.equal((await outboxRowsOf(sesId)).length, 1);
    assert.equal((await auditRowsOf(denyDecision.id, SESSION_GRANT_DECISION_RUN_SUBMITTED_EVENT)).length, 1);

    // 再次重复 → 幂等。
    const repeat = await call('POST', `/api/v1/market/sessions/${sesId}/authorization-decision`, {
      decisionId: denyDecision.id,
    }, flakyApp);
    assert.equal(repeat.status, 200);
    assert.equal(repeat.body.idempotentReplay, true);
    assert.equal(repeat.body.applied, false);
    t.diagnostic(`GAPC-P0-07-B-RETRY ${JSON.stringify({
      grantId,
      decisionId: denyDecision.id,
      firstAttempt: { http: 502, session: 'TERMINATED', lease: 'REVOKED', taskRun: 'RUNNING', failureAudit: true },
      retry: { http: 200, sessionEpoch: 2, leaseGeneration: 2, taskRun: 'TERMINATION_REQUESTED' },
      noDoubleIncrement: true,
    })}`);
  } finally {
    await flakyApp?.close().catch(() => {});
    await runtime.close().catch(() => {});
    client.release();
  }
});

test('CA-2/item169 负向：跨租户/无权限主体 → 401/403/404 且不终止；Decision/审计保留；node 绑定校验', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const grantId = `agr.p007b.authz.${suffix}`;
  const asgId = `asg.p007b.authz.${suffix}`;
  const sesId = `ses.p007b.authz.${suffix}`;
  const leaseId = `lease.p007b.authz.${suffix}`;
  const runId = `run.p007b.authz.${suffix}`;
  const client = await pool.connect();
  const runtime = createErpMcpRuntime({ db: pool, dataSource: createErpMockDataSource(), env: ERP_ENV, nodeEnv: 'test' });
  try {
    const { taskDef } = await seedRunningScenario(client, {
      suffix: `authz-${suffix}`, grantId, assignmentId: asgId,
      position: `pos.p007b.authz.${suffix}`, sessionId: sesId, leaseId,
      runId, taskDefinitionId: `authz-${suffix}`, epoch: 1,
    });
    await createRunningRun(runId, asgId, taskDef, sesId, leaseId);
    const requestId = `p007b-authz-${suffix}`;
    await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    await revokeGrantFixture(pool, { tenantId: TENANT, grantId, reason: 'p007b authz revoke' });
    const denyResp = await erpToolCall(runtime, ERP_TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR,
      requestId,
      runtimeActor: runtimeActorForGrant(grantId, { tenantId: TENANT, sessionId: sesId, taskId: runId }),
    });
    assert.equal(denyResp.result.isError, true);
    const denyRows = await decisionRows(requestId);
    const denyDecision = denyRows.at(-1);
    assert.equal(denyDecision.decision, 'DENY');

    const sessionBefore = plain(await sessionRowOf(sesId));
    const leaseBefore = plain(await leaseRowOf(leaseId));
    const runBefore = plain(await taskRunRowOf(runId));
    const decisionCountBefore = await decisionCount();

    process.env.AUTH_DISABLED = 'false';
    const endpoint = `/api/v1/market/sessions/${sesId}/authorization-decision`;

    // 1) 未认证 → 401，不终止。
    const unauthenticated = await app.inject({
      method: 'POST', url: endpoint, payload: { decisionId: denyDecision.id },
      headers: makeAuthHeader({}),
    });
    assert.equal(unauthenticated.statusCode, 401, unauthenticated.body);
    assert.equal(unauthenticated.json().error.code, 'AUTHENTICATION_REQUIRED');

    // 2) 同租户但无 `mkt.session.terminate` 权限 → 403 AUTHZ_DENIED，不终止。
    const noAction = await app.inject({
      method: 'POST', url: endpoint, payload: { decisionId: denyDecision.id },
      headers: makeAuthHeader({ userId: 'u.nobody', roles: [], tenantIds: [TENANT], defaultTenantId: TENANT }),
    });
    assert.equal(noAction.statusCode, 403, noAction.body);
    assert.equal(noAction.json().error.code, 'AUTHZ_DENIED');

    // 3) 跨租户 human admin → 404（防枚举），不终止。
    const crossTenantHuman = await app.inject({
      method: 'POST', url: endpoint, payload: { decisionId: denyDecision.id },
      headers: makeAuthHeader({ userId: 'u.tenant.other', roles: ['admin'], tenantIds: [OTHER_TENANT], defaultTenantId: OTHER_TENANT }),
    });
    assert.equal(crossTenantHuman.statusCode, 404, crossTenantHuman.body);
    assert.equal(crossTenantHuman.json().error.code, 'SESSION_NOT_FOUND');

    // 4) 跨租户 Decision（Decision 属于另一租户）→ 403 TENANT_ACCESS_DENIED，不终止。
    const crossTenantDecision = await recordToolDecision(pool, {
      actor: { subjectId: 'u.other', tenantId: OTHER_TENANT, kind: 'human', roles: [] },
      toolName: ERP_TOOL, toolKind: 'read', action: 'erp.tool.invoke', resource: `erp-tool:${ERP_TOOL}`,
      effect: 'DENY', reasonCode: 'GRANT_REVOKED', requestId: `p007b-xdec-${suffix}`,
      policyId: 'pol.grant.revoked.stop', grantId, revocationEpoch: 2, grantStatus: 'REVOKED', grantRevision: 2,
      sessionId: sesId, taskRunId: runId, policyVersion: 'pol_fixture',
    });
    const crossTenantDecisionResp = await app.inject({
      method: 'POST', url: endpoint, payload: { decisionId: crossTenantDecision.id },
      headers: makeAuthHeader({ userId: 'u.tenant.a.admin', roles: ['admin'], tenantIds: [TENANT], defaultTenantId: TENANT }),
    });
    assert.equal(crossTenantDecisionResp.statusCode, 403, crossTenantDecisionResp.body);
    assert.equal(crossTenantDecisionResp.json().error.code, 'TENANT_ACCESS_DENIED');

    // 5) 同租户 node 但未绑定该会话资源 → 资源门禁 403 SHR_*，不终止。
    const wrongNode = await app.inject({
      method: 'POST', url: endpoint, payload: { decisionId: denyDecision.id },
      headers: makeAuthHeader({ nodeId: STOCK_NODE_ID, tenantId: TENANT }),
    });
    assert.equal(wrongNode.statusCode, 403, wrongNode.body);
    assert.equal(wrongNode.json().error.code, 'SHR_ATTESTATION_INVALID');

    // 6) 跨租户 node（node 租户与 Session 不一致）→ 403 AUTHZ_DENIED，不终止。
    const crossTenantNode = await app.inject({
      method: 'POST', url: endpoint, payload: { decisionId: denyDecision.id },
      headers: makeAuthHeader({ nodeId: NODE_ID, tenantId: OTHER_TENANT }),
    });
    assert.equal(crossTenantNode.statusCode, 403, crossTenantNode.body);

    // 所有负向均不得改变 Session/Lease/TaskRun，也不得铸造新 Decision。
    assert.deepEqual(plain(await sessionRowOf(sesId)), sessionBefore);
    assert.deepEqual(plain(await leaseRowOf(leaseId)), leaseBefore);
    assert.deepEqual(plain(await taskRunRowOf(runId)), runBefore);
    assert.equal(await decisionCount(), decisionCountBefore + 1, 'only the cross-tenant Decision fixture is added; no new Decisions minted');
    assert.equal((await auditRowsOf(denyDecision.id)).length, 0);
    assert.equal((await auditRowsOf(crossTenantDecision.id)).length, 0);
    assert.equal((await outboxRowsOf(sesId)).length, 0);

    // 7) 绑定资源且同租户的 node 正向：消费同一 Decision → 终止 + 审计（保留 Decision/审计证据）。
    const boundNode = await app.inject({
      method: 'POST', url: endpoint, payload: { decisionId: denyDecision.id },
      headers: makeAuthHeader({ nodeId: NODE_ID, tenantId: TENANT }),
    });
    assert.equal(boundNode.statusCode, 200, boundNode.body);
    const boundBody = boundNode.json();
    assert.equal(boundBody.ok, true);
    assert.equal(boundBody.action, 'TERMINATE_SESSION_AND_LEASE');
    assert.equal((await sessionRowOf(sesId)).status, 'TERMINATED');
    assert.equal((await leaseRowOf(leaseId)).status, 'REVOKED');
    assert.equal((await taskRunRowOf(runId)).status, 'TERMINATION_REQUESTED');
    assert.equal((await auditRowsOf(denyDecision.id)).length, 1);
    assert.equal((await outboxRowsOf(sesId)).length, 1);
    // Decision 行保留且未被改写（不删除/不改写历史 Decision）。
    const decisionAfter = (await pool.query('SELECT decision, reason, policy_digest, environment FROM authorization_decisions WHERE id=$1', [denyDecision.id])).rows[0];
    assert.equal(decisionAfter.decision, 'DENY');
    assert.equal(decisionAfter.reason, 'GRANT_REVOKED');
    t.diagnostic(`GAPC-P0-07-B-CA2 ${JSON.stringify({
      sessionId: sesId,
      negatives: {
        unauthenticated: 401,
        noAction: 403,
        crossTenantHuman: 404,
        crossTenantDecision: 403,
        wrongNode: '403/SHR_ATTESTATION_INVALID',
        crossTenantNode: 403,
      },
      stateUnchangedAfterNegatives: true,
      decisionsMinted: 0,
      boundNodePositive: 200,
      decisionPreserved: true,
    })}`);
  } finally {
    process.env.AUTH_DISABLED = 'true';
    await runtime.close().catch(() => {});
    client.release();
  }
});

test('边界静态核对：B 不复制 RUN helper、不写 market_grant/runtime_assignments/task_run/task_run_lease_binding；B→RUN 调用 RUN-owned helper', () => {
  const bModule = readFileSync(join(HERE, '..', 'src', 'delivery', 'session-grant-decision.ts'), 'utf8');
  assert.match(bModule, /applyGrantDecisionToTaskRun/);
  assert.match(bModule, /from '\.\.\/task-run-revocation\.js'/);
  assert.equal(/UPDATE\s+market_grant\b|INSERT\s+INTO\s+market_grant\b|DELETE\s+FROM\s+market_grant\b/i.test(bModule), false, 'B must not write market_grant');
  assert.equal(/UPDATE\s+runtime_assignments\b|INSERT\s+INTO\s+runtime_assignments\b|DELETE\s+FROM\s+runtime_assignments\b/i.test(bModule), false, 'B must not write runtime_assignments');
  assert.equal(/UPDATE\s+task_run\b|INSERT\s+INTO\s+task_run\b|DELETE\s+FROM\s+task_run\b/i.test(bModule), false, 'B must not write task_run (RUN helper owns TaskRun state)');
  assert.equal(/UPDATE\s+task_run_lease_binding\b|INSERT\s+INTO\s+task_run_lease_binding\b|DELETE\s+FROM\s+task_run_lease_binding\b/i.test(bModule), false, 'B must not write task_run_lease_binding');
  assert.equal(/INSERT\s+INTO\s+authorization_decisions\b|UPDATE\s+authorization_decisions\b/i.test(bModule), false, 'B must not mint or rewrite Decisions');
  const sessionApi = readFileSync(join(HERE, '..', 'src', 'delivery', 'session-api.ts'), 'utf8');
  assert.match(sessionApi, /consumeGrantDecisionForSession/);
  assert.match(sessionApi, /authorization-decision/);
  assert.equal(/UPDATE\s+market_grant\b|INSERT\s+INTO\s+market_grant\b/i.test(sessionApi), false);
  assert.equal(/UPDATE\s+task_run\b|INSERT\s+INTO\s+task_run\b/i.test(sessionApi), false);
  const runModule = readFileSync(join(HERE, '..', 'src', 'task-run-revocation.ts'), 'utf8');
  assert.match(runModule, /export async function applyGrantDecisionToTaskRun/);
  assert.match(runModule, /GRANT_DECISION_STOP_GUIDANCE/);
  // 生产 HTTP 装配（工具门）注入同一消费 hook。
  const erpHttp = readFileSync(join(HERE, '..', 'src', 'integrations', 'erp-mcp-http.ts'), 'utf8');
  const qmsHttp = readFileSync(join(HERE, '..', 'src', 'integrations', 'qms-mcp-http.ts'), 'utf8');
  assert.match(erpHttp, /createGrantStopDecisionHook/);
  assert.match(erpHttp, /onGrantStopDecision/);
  assert.match(qmsHttp, /createGrantStopDecisionHook/);
  assert.match(qmsHttp, /onGrantStopDecision/);
});
