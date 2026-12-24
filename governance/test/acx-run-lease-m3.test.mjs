// ACX-RUN-LEASE-M3：Lease 与 Decision 边界（RUN 域验证 + 证据）。
//
// 依据：
//   - `.tasks/in-progress/AC-M3-CONTRACT/contract.md` §2.3（五件事）、§3.2（LEASE-M3 与 binding）、
//     §3.4「LEASE-M3」行、§4.1 B7/B9/B11、§4.2 R7/R9/R12；
//   - `docs/contracts/lease-vs-authz.md`、`lease-generation.md`、`lease-renewal-api.md`；
//   - `docs/contracts/gapc-p0-07-run-revocation.md`。
//
// 隔离库：默认 embedded PostgreSQL 18.4（动态端口、独立数据目录、全量真实迁移）；可用
// `ACX_RUN_LEASE_M3_PG_URL` 指向一次性外部 PG（本机无 Docker/PG16 时外部 PG16 = NOT RUN）。
//
// 真实性边界：
//   - 真实迁移、真实 fleet-v1 / task-run-review / delivery session 路由、真实 TaskRun/Lease/Assignment/Grant 表；
//   - 撤权由真实 C `revokeGrant` 执行（只写 C 授权状态）；受保护调用由真实 ERP MCP 工具门 + 真实 PDP +
//     真实 `market_grant`/`authorization_decisions` 产生；B 消费/终止由真实 `session-grant-decision` hook 执行；
//   - `market_session`/`market_lease`/`flt_dsh_resource` 与进程内 `runtimeActor` 为测试夹具（非真实签发/RIT）；
//   - 不构成生产验收、不构成 M3 准入；真实 RIT/节点/生产 = NOT RUN。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, freePort } from './embedded-pg-lifecycle.mjs';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { registerTaskRunReview } from '../src/task-run-review.ts';
import { registerAutomationDispatch } from '../src/automation/dispatch.ts';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import { createGrantStopDecisionHook } from '../src/delivery/session-grant-decision.ts';
import { applyGrantDecisionToTaskRun } from '../src/task-run-revocation.ts';
import { revokeGrant } from '../src/market/grant.ts';
import { recordToolDecision } from '../src/tools/tool-invocation.ts';
import { createErpMcpRuntime, createErpMockDataSource, ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-index.ts';
import { sweepLeaseExpiry } from '../src/lease-sweep.ts';
import {
  LEASE_RENEW_FAILED,
  LEASE_RENEW_GRACE_SOURCE,
  LEASE_RENEW_TASK_AUDIT_ACTION,
  LEASE_RENEW_UNAVAILABLE,
} from '../src/delivery/lease-renewal.ts';
import {
  P005_DEFAULT_CAPABILITIES,
  P005_ERP_TOOL_POLICY,
  insertGrantRow,
  runtimeActorForGrant,
} from './gapc-p0-05-fixture.mjs';
import { seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_run_lease_m3';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.ACX_RUN_LEASE_M3_PGDATA_DIR
  || join(HERE, '..', '..', `.pgdata-test-acx-run-lease-m3-${process.pid}-${randomUUID().slice(0, 8)}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousLeaseEnforcement = process.env.LEASE_ENFORCEMENT;
const previousGraceSeconds = process.env.LEASE_RENEW_GRACE_SECONDS;
const previousLeaseKey = process.env.DELIV_SESSION_LEASE_PRIVATE_KEY;

const TENANT = 'tenant.acx.m3';
const NODE_ID = 'node.acx.m3';
const INSTANCE_ID = 'dsh.acx.m3';
const GRACE_NODE_ID = 'node.acx.m3.grace';
const GRACE_INSTANCE_ID = 'dsh.acx.m3.grace';
const ROLE_ID = 'role.acx.m3';
const ROLE_PACKAGE_ID = 'rp.acx.m3';
const ARTIFACT_ID = 'ba.acx.m3';
const RELEASE_ID = 'rel.acx.m3';
const RELEASE_DIGEST = `sha256:${'b'.repeat(64)}`;
const SUBJECT_DIGEST = `sha256:${'1'.repeat(64)}`;
const SCOPE_DIGEST = `sha256:${'8'.repeat(64)}`;
const RESOURCE_ID = 'dshres.acx.m3';
const RESOURCE_EXPIRED_ATTESTATION = 'dshres.acx.m3.grace';
const ERP_TOOL = 'erp.query_work_order';
const ACTOR = { subjectId: 'u.acx.m3', tenantId: TENANT, kind: 'human', roles: ['p005-operator'] };
const GRACE_SECONDS = 60;

const D = (char) => `sha256:${char.repeat(64)}`;
const SNAPSHOT_COLUMNS = [
  'grant_id', 'grant_revision_at_create', 'grant_epoch_at_create', 'release_id',
  'release_content_digest', 'tenant_id', 'subject_type', 'subject_id', 'subject_digest', 'scope_digest',
];

const keyPair = generateKeyPairSync('ed25519');
const leasePrivatePem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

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
  for (const [nodeId, instanceId] of [[NODE_ID, INSTANCE_ID], [GRACE_NODE_ID, GRACE_INSTANCE_ID]]) {
    await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [nodeId, TENANT]);
    await client.query(
      `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`,
      [instanceId, nodeId],
    );
  }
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
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status,
        tenant_binding, node_public_key, attestation_digest, attested_at, attestation_expires_at,
        attestation_version, attestation_state)
     VALUES ($1,$2,$3,$4,'ACX-RUN-LEASE-M3 valid fixture','REGISTERED',$2,'key.m3.valid',$5,now() - interval '1 minute',
             now() + interval '1 hour',1,'VALID')`,
    [RESOURCE_ID, TENANT, NODE_ID, INSTANCE_ID, `sha256:${'c'.repeat(64)}`],
  );
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status,
        tenant_binding, node_public_key, attestation_digest, attested_at, attestation_expires_at,
        attestation_version, attestation_state)
     VALUES ($1,$2,$3,$4,'ACX-RUN-LEASE-M3 expired-attestation fixture','REGISTERED',$2,'key.m3.grace',$5,now() - interval '2 hours',
             now() - interval '1 minute',1,'VALID')`,
    [RESOURCE_EXPIRED_ATTESTATION, TENANT, GRACE_NODE_ID, GRACE_INSTANCE_ID, `sha256:${'d'.repeat(64)}`],
  );
}

async function seedGrant(client, { grantId, position, epoch = 1, revision = 1, overrides = {} }) {
  return insertGrantRow(client, {
    grant_id: grantId,
    tenant_id: TENANT,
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

async function seedAssignment(client, {
  id,
  runtimeInstanceId = INSTANCE_ID,
  grantId,
  position,
  epoch = 1,
}) {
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
  sessionStatus = 'READY',
  leaseStatus = 'ACTIVE',
  generation = 1,
  sequence = 1,
  expiresAt = null,
  renewAfter = null,
  renewalGraceUntil = null,
  lastRenewedAt = null,
  resourceId = RESOURCE_ID,
}) {
  const expires = expiresAt ?? new Date(Date.now() + 10 * 60_000);
  const renew = renewAfter ?? new Date(Date.now() - 60_000);
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.acx.m3',NULL,$4,$5,'rm.acx.m3',$6,'{}'::jsonb,'{}'::jsonb,
        $7,$2,$8,'ACX-RUN-LEASE-M3 fixture',$9,$10,'sm.acx.m3',$11,$12,1)`,
    [sessionId, tenantId, sessionStatus, grantId, RELEASE_ID, D('4'),
      resourceId, D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,
        lease_generation,last_renewed_at,renewal_grace_until)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,300,now(),$9,$10,'key.session-lease-test',
        '{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$11,$12,$13)`,
    [leaseId, tenantId, sessionId, D('7'), resourceId, sequence, `nonce.${sessionId}`, leaseStatus,
      expires, renew, generation, lastRenewedAt, renewalGraceUntil],
  );
}

async function taskDefinitionFor(assignmentId, suffix) {
  return seedAssembledTaskDefinitionFixture(pool, {
    assignmentId,
    taskDefinitionId: `td.acx.m3.${suffix}`,
    versionLabel: 'v1',
  });
}

function makeApp(poolInstance) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string' && raw) {
      try { req.auth = JSON.parse(raw); return; } catch { /* fall through */ }
    }
    const nodeId = req.headers['x-node'];
    if (nodeId) {
      req.auth = { nodeId: String(nodeId), tenantId: String(req.headers['x-tenant'] ?? TENANT) };
      return;
    }
    req.auth = {
      userId: 'u.acx.m3',
      roles: ['admin', 'automation-operator', 'system'],
      tenantIds: [TENANT],
      defaultTenantId: TENANT,
      serviceTenantId: TENANT,
    };
  });
  registerFleetV1(instance, poolInstance);
  registerTaskRunReview(instance, poolInstance);
  registerAutomationDispatch(instance, poolInstance);
  registerDeliverySessions(instance, poolInstance);
  return instance;
}

async function call(method, url, payload, headers = {}) {
  const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  const text = res.body;
  return { status: res.statusCode, body: text ? JSON.parse(text) : null };
}

function codeOf(body) {
  return body?.error?.code ?? null;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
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

async function rowsOf(sql, values = []) {
  return (await pool.query(sql, values)).rows;
}

async function rowOf(sql, values = []) {
  return (await rowsOf(sql, values))[0] ?? null;
}

async function taskRunCount() {
  return Number((await rowOf('SELECT count(*)::int AS n FROM task_run')).n);
}

function erpToolCall(runtime, name, args, context) {
  return runtime.server.handle(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    context,
  );
}

async function decisionRows(requestId) {
  return rowsOf(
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
}

async function taskRow(id) {
  return rowOf('SELECT * FROM task_run WHERE id=$1', [id]);
}

async function leaseRow(id) {
  return rowOf('SELECT * FROM market_lease WHERE lease_id=$1', [id]);
}

async function sessionRow(id) {
  return rowOf('SELECT * FROM market_session WHERE session_id=$1', [id]);
}

async function bindingRow(id) {
  return rowOf(
    'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY bound_at DESC, binding_id DESC LIMIT 1',
    [id],
  );
}

async function auditScopes(resource, action = null) {
  const rows = action
    ? await rowsOf('SELECT * FROM authz_log WHERE resource=$1 AND action=$2 ORDER BY id', [resource, action])
    : await rowsOf('SELECT * FROM authz_log WHERE resource=$1 ORDER BY id', [resource]);
  return rows.map((row) => ({
    ...row,
    scope: typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope,
  }));
}

async function seedRunningScenario(client, {
  suffix,
  runtimeInstanceId = INSTANCE_ID,
  resourceId = RESOURCE_ID,
  generation = 1,
  grantEpoch = 1,
}) {
  const grantId = `agr.acx.m3.${suffix}`;
  const assignmentId = `asg.acx.m3.${suffix}`;
  const sessionId = `ses.acx.m3.${suffix}`;
  const leaseId = `lease.acx.m3.${suffix}`;
  await seedGrant(client, { grantId, position: `pos.acx.m3.${suffix}`, epoch: grantEpoch, revision: 1 });
  await seedAssignment(client, {
    id: assignmentId, runtimeInstanceId, grantId, position: `pos.acx.m3.${suffix}`, epoch: grantEpoch,
  });
  await seedSessionLease(client, {
    sessionId, leaseId, grantId, generation, resourceId,
    renewAfter: new Date(Date.now() - 60_000),
  });
  const taskDef = await taskDefinitionFor(assignmentId, suffix);
  return { grantId, assignmentId, sessionId, leaseId, taskDef };
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  process.env.LEASE_RENEW_GRACE_SECONDS = String(GRACE_SECONDS);
  process.env.DELIV_SESSION_LEASE_PRIVATE_KEY = leasePrivatePem;
  const externalUrl = process.env.ACX_RUN_LEASE_M3_PG_URL;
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
  if (previousGraceSeconds === undefined) delete process.env.LEASE_RENEW_GRACE_SECONDS;
  else process.env.LEASE_RENEW_GRACE_SECONDS = previousGraceSeconds;
  if (previousLeaseKey === undefined) delete process.env.DELIV_SESSION_LEASE_PRIVATE_KEY;
  else process.env.DELIV_SESSION_LEASE_PRIVATE_KEY = previousLeaseKey;
  if (!process.env.ACX_RUN_LEASE_M3_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

// ============================ 1. PENDING + Lease 门禁 ============================

test('LEASE-M3-1：TaskRun 创建为 PENDING 非 RUNNING；有效 Lease 门禁进 RUNNING；负向 Lease 状态不变且不进入 RUNNING；旧 generation 完成上报被拒', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const client = await pool.connect();
  let world;
  const negative = {};
  try {
    world = await seedRunningScenario(client, { suffix: `main-${suffix}`, generation: 3 });
    // 负向 case 的 session/lease（均在同租户/同 Assignment；授权 Grant 保持 ACTIVE）。
    const cases = [
      { key: 'expired', leaseStatus: 'ACTIVE', generation: 1, expiresAt: new Date(Date.now() - 60_000), expected: 'LEASE_EXPIRED' },
      { key: 'revoked', leaseStatus: 'REVOKED', generation: 1, expected: 'LEASE_NOT_ACTIVE' },
      { key: 'stale', leaseStatus: 'ACTIVE', generation: 5, expected: 'LEASE_GENERATION_STALE', bumpGeneration: true },
      { key: 'no-binding', leaseStatus: 'ACTIVE', generation: 1, expected: 'TASK_LEASE_BINDING_REQUIRED', releaseBinding: true },
    ];
    for (const item of cases) {
      item.sessionId = `ses.acx.m3.${suffix}.${item.key}`;
      item.leaseId = `lease.acx.m3.${suffix}.${item.key}`;
      item.runId = `run.acx.m3.${suffix}.${item.key}`;
      await seedSessionLease(client, {
        sessionId: item.sessionId,
        leaseId: item.leaseId,
        grantId: world.grantId,
        leaseStatus: item.leaseStatus,
        generation: item.generation,
        expiresAt: item.expiresAt,
      });
      negative[item.key] = item;
    }
    // 旧 generation 完成上报场景（有效启动后再推进 lease generation）。
    negative.completion = {
      sessionId: `ses.acx.m3.${suffix}.completion`,
      leaseId: `lease.acx.m3.${suffix}.completion`,
      runId: `run.acx.m3.${suffix}.completion`,
      generation: 2,
    };
    await seedSessionLease(client, {
      sessionId: negative.completion.sessionId,
      leaseId: negative.completion.leaseId,
      grantId: world.grantId,
      generation: negative.completion.generation,
    });
  } finally {
    client.release();
  }

  // (A) 正向：创建 PENDING + ACTIVE binding(generation 快照) → dispatch → start RUNNING。
  const mainRun = `run.acx.m3.${suffix}.main`;
  const created = await call('POST', '/api/v1/task-runs', {
    id: mainRun,
    assignmentId: world.assignmentId,
    taskDefinitionVersionId: world.taskDef,
    leaseId: world.leaseId,
    marketSessionId: world.sessionId,
    input: { prompt: `m3 ${mainRun}` },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.status, 'PENDING', 'TaskRun must be created as PENDING, never RUNNING');
  const createdRow = await taskRow(mainRun);
  assert.equal(createdRow.status, 'PENDING');
  const bindingBefore = await bindingRow(mainRun);
  assert.equal(bindingBefore.status, 'ACTIVE');
  assert.equal(bindingBefore.lease_id, world.leaseId);
  assert.equal(bindingBefore.session_id, world.sessionId);
  assert.equal(Number(bindingBefore.lease_generation), 3, 'binding snapshots lease_generation at creation');
  assert.equal(bindingBefore.released_at, null);
  const leaseBeforeStart = await leaseRow(world.leaseId);
  assert.equal(leaseBeforeStart.status, 'ACTIVE');
  assert.equal(Number(leaseBeforeStart.lease_generation), 3);

  const dispatched = await call('POST', `/api/v1/task-runs/${mainRun}/dispatch`, {});
  assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
  assert.equal(dispatched.body.status, 'DISPATCHING');
  const started = await call('POST', `/api/v1/task-runs/${mainRun}/start`, {});
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.status, 'RUNNING');
  const bindingAfterStart = await bindingRow(mainRun);
  assert.equal(bindingAfterStart.status, 'ACTIVE');
  assert.equal(Number(bindingAfterStart.lease_generation), 3, '续租/进入 RUNNING 不改变 binding generation 快照');
  const leaseAfterStart = await leaseRow(world.leaseId);
  assert.deepEqual(
    { status: leaseAfterStart.status, generation: Number(leaseAfterStart.lease_generation) },
    { status: 'ACTIVE', generation: 3 },
  );

  // (B) 负向：expired / revoked / stale generation / no ACTIVE binding → 409，状态保持 DISPATCHING，不进入 RUNNING。
  const negativeEvidence = [];
  for (const key of ['expired', 'revoked', 'stale', 'no-binding']) {
    const item = negative[key];
    const beforeRows = await taskRunCount();
    const createNeg = await call('POST', '/api/v1/task-runs', {
      id: item.runId,
      assignmentId: world.assignmentId,
      taskDefinitionVersionId: world.taskDef,
      leaseId: item.leaseId,
      marketSessionId: item.sessionId,
      input: { prompt: `negative ${key}` },
    });
    assert.equal(createNeg.status, 200, `${key}: creation binding-only check expected 200: ${JSON.stringify(createNeg.body)}`);
    assert.equal(createNeg.body.status, 'PENDING');
    const dispatchNeg = await call('POST', `/api/v1/task-runs/${item.runId}/dispatch`, {});
    assert.equal(dispatchNeg.status, 200, `${key}: ${JSON.stringify(dispatchNeg.body)}`);
    assert.equal(dispatchNeg.body.status, 'DISPATCHING');
    if (item.bumpGeneration) {
      await pool.query('UPDATE market_lease SET lease_generation=lease_generation+1 WHERE lease_id=$1', [item.leaseId]);
    }
    if (item.releaseBinding) {
      await pool.query(
        "UPDATE task_run_lease_binding SET status='RELEASED', released_at=now(), release_reason='TASK_TERMINATED' WHERE task_run_id=$1",
        [item.runId],
      );
    }
    const startNeg = await call('POST', `/api/v1/task-runs/${item.runId}/start`, {});
    assert.equal(startNeg.status, 409, `${key}: ${JSON.stringify(startNeg.body)}`);
    assert.equal(codeOf(startNeg.body), item.expected, key);
    const afterNeg = await taskRow(item.runId);
    assert.equal(afterNeg.status, 'DISPATCHING', `${key}: rejected start must not change TaskRun status`);
    assert.notEqual(afterNeg.status, 'RUNNING');
    assert.equal(await taskRunCount(), beforeRows + 1, `${key}: only the explicitly created TaskRun row exists`);
    const leaseNow = await leaseRow(item.leaseId);
    const bindingNow = await bindingRow(item.runId);
    negativeEvidence.push({
      case: key,
      errorCode: codeOf(startNeg.body),
      taskStatus: afterNeg.status,
      leaseId: item.leaseId,
      leaseStatus: leaseNow.status,
      leaseGeneration: Number(leaseNow.lease_generation),
      bindingStatus: bindingNow?.status ?? null,
      bindingGeneration: bindingNow ? Number(bindingNow.lease_generation) : null,
    });
  }

  // (C) 旧 generation 完成上报被拒（/complete → 409 LEASE_GENERATION_STALE，不落 COMPLETED）。
  const c = negative.completion;
  const createC = await call('POST', '/api/v1/task-runs', {
    id: c.runId,
    assignmentId: world.assignmentId,
    taskDefinitionVersionId: world.taskDef,
    leaseId: c.leaseId,
    marketSessionId: c.sessionId,
    input: { prompt: 'old generation completion' },
  });
  assert.equal(createC.status, 200, JSON.stringify(createC.body));
  assert.equal((await call('POST', `/api/v1/task-runs/${c.runId}/dispatch`, {})).status, 200);
  assert.equal((await call('POST', `/api/v1/task-runs/${c.runId}/start`, {})).status, 200);
  assert.equal((await taskRow(c.runId)).status, 'RUNNING');
  await pool.query('UPDATE market_lease SET lease_generation=lease_generation+1 WHERE lease_id=$1', [c.leaseId]);
  const lateComplete = await call('POST', `/api/v1/task-runs/${c.runId}/complete`, { result: { business: 'must-not-complete' } });
  assert.equal(lateComplete.status, 409, JSON.stringify(lateComplete.body));
  assert.equal(codeOf(lateComplete.body), 'LEASE_GENERATION_STALE');
  const cAfter = await taskRow(c.runId);
  assert.equal(cAfter.status, 'RUNNING', 'stale generation completion must not change status');
  assert.equal(cAfter.result, null, 'stale generation completion must not write business result');
  const leaseC = await leaseRow(c.leaseId);
  const bindingC = await bindingRow(c.runId);

  // (D) Lease 失效（会话终止）后新 TaskRun 被拒且 0 新行。
  await pool.query("UPDATE market_session SET status='TERMINATED' WHERE session_id=$1", [negative.expired.sessionId]);
  const beforeRejectedCreate = await taskRunCount();
  const bindingCountBefore = Number((await rowOf('SELECT count(*)::int AS n FROM task_run_lease_binding')).n);
  const rejectedCreate = await call('POST', '/api/v1/task-runs', {
    id: `run.acx.m3.${suffix}.after-terminated`,
    assignmentId: world.assignmentId,
    taskDefinitionVersionId: world.taskDef,
    leaseId: negative.expired.leaseId,
    marketSessionId: negative.expired.sessionId,
    input: { prompt: 'after lease invalid' },
  });
  assert.equal(rejectedCreate.status, 409, JSON.stringify(rejectedCreate.body));
  assert.equal(codeOf(rejectedCreate.body), 'SESSION_TERMINATED');
  assert.equal(await taskRunCount(), beforeRejectedCreate, 'rejected new TaskRun must insert 0 task_run rows');
  assert.equal(
    Number((await rowOf('SELECT count(*)::int AS n FROM task_run_lease_binding')).n),
    bindingCountBefore,
    'rejected new TaskRun must insert 0 binding rows',
  );

  const leaseMain = await leaseRow(world.leaseId);
  const bindingMain = await bindingRow(mainRun);
  t.diagnostic(`ACX-RUN-LEASE-M3-BINDING ${JSON.stringify({
    tenant: TENANT,
    main: {
      taskRunId: mainRun,
      transitions: ['PENDING', 'DISPATCHING', 'RUNNING'],
      binding: { status: bindingMain.status, leaseGeneration: Number(bindingMain.lease_generation), leaseId: bindingMain.lease_id },
      lease: { leaseId: world.leaseId, status: leaseMain.status, generationBefore: 3, generationAfter: Number(leaseMain.lease_generation) },
      sessionId: world.sessionId,
    },
    negatives: negativeEvidence,
    oldGenerationComplete: {
      taskRunId: c.runId,
      errorCode: codeOf(lateComplete.body),
      statusAfter: cAfter.status,
      resultAfter: cAfter.result,
      bindingGeneration: Number(bindingC.lease_generation),
      leaseGenerationAfter: Number(leaseC.lease_generation),
    },
    afterTerminatedCreate: { errorCode: codeOf(rejectedCreate.body), newTaskRunRows: 0, newBindingRows: 0 },
  })}`);
});

// ============================ 2. 续租失败宽限与到期停止 ============================

test('LEASE-M3-2：续租失败宽限与宽限到期停止可观察（LEASE_RENEW_FAILED、状态迁移、终止链、审计）', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const client = await pool.connect();
  let world;
  try {
    world = await seedRunningScenario(client, {
      suffix: `grace-${suffix}`,
      runtimeInstanceId: GRACE_INSTANCE_ID,
      resourceId: RESOURCE_EXPIRED_ATTESTATION,
      generation: 3,
    });
  } finally {
    client.release();
  }
  const runId = `run.acx.m3.${suffix}.grace`;
  const created = await call('POST', '/api/v1/task-runs', {
    id: runId,
    assignmentId: world.assignmentId,
    taskDefinitionVersionId: world.taskDef,
    leaseId: world.leaseId,
    marketSessionId: world.sessionId,
    input: { prompt: 'grace stop' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.status, 'PENDING');
  assert.equal((await call('POST', `/api/v1/task-runs/${runId}/dispatch`, {})).status, 200);
  assert.equal((await call('POST', `/api/v1/task-runs/${runId}/start`, {})).status, 200);
  assert.equal((await taskRow(runId)).status, 'RUNNING');

  const leaseBefore = await leaseRow(world.leaseId);
  assert.equal(leaseBefore.status, 'ACTIVE');
  assert.equal(Number(leaseBefore.lease_generation), 3);
  assert.equal(leaseBefore.renewal_grace_until, null);

  // 续租失败（资源门禁可重试失败：attestation 过期）→ 503 LEASE_RENEW_UNAVAILABLE + 写 renewal_grace_until。
  const renewRes = await app.inject({
    method: 'POST',
    url: `/api/v1/market/sessions/${encodeURIComponent(world.sessionId)}/lease/renew`,
    headers: {
      'x-node': GRACE_NODE_ID,
      'x-tenant': TENANT,
      'content-type': 'application/json',
      'idempotency-key': `idem.acx.m3.grace.enter.${suffix}`,
    },
    payload: {
      leaseId: world.leaseId,
      presentedSequence: Number(leaseBefore.sequence),
      leaseGeneration: Number(leaseBefore.lease_generation),
    },
  });
  assert.equal(renewRes.statusCode, 503, renewRes.body);
  const renewBody = renewRes.json();
  assert.equal(renewBody.error.code, LEASE_RENEW_UNAVAILABLE);
  assert.equal(renewBody.error.details?.retryable, true);
  assert.equal(renewBody.error.details?.cause, 'SHR_ATTESTATION_EXPIRED');

  const leaseGrace = await leaseRow(world.leaseId);
  assert.equal(leaseGrace.status, 'ACTIVE', 'retryable failure must not expire immediately');
  assert.ok(leaseGrace.renewal_grace_until, 'renewal_grace_until must be observable');
  assert.equal(Number(leaseGrace.lease_generation), 3, 'grace entry must not change generation');
  assert.equal(Number(leaseGrace.sequence), Number(leaseBefore.sequence), 'grace entry must not change sequence');
  const graceMs = new Date(leaseGrace.renewal_grace_until).getTime();
  const nowMs = Date.now();
  assert.ok(graceMs > nowMs + 30_000 && graceMs <= nowMs + (GRACE_SECONDS + 10) * 1000,
    `grace window must be ~${GRACE_SECONDS}s, got ${new Date(graceMs).toISOString()}`);
  const graceEnteredAudit = await auditScopes(`market_lease:${world.leaseId}`, 'mkt.session.heartbeat');
  assert.ok(graceEnteredAudit.some((row) => row.scope?.event === 'LEASE_RENEW_FAILED' && row.scope?.operation === 'lease.renew'));
  assert.ok(graceEnteredAudit.some((row) => row.scope?.event === 'LEASE_GRACE_ENTERED'));
  assert.equal((await taskRow(runId)).status, 'RUNNING', 'TaskRun stays RUNNING during grace');
  assert.equal((await bindingRow(runId)).status, 'ACTIVE');

  // 宽限到期（服务端 sweep 主动收口）→ Lease EXPIRED + generation+1，TaskRun 终止链，binding REVOKED，审计。
  await pool.query("UPDATE market_lease SET renewal_grace_until=now() - interval '1 second' WHERE lease_id=$1", [world.leaseId]);
  const sweepResult = await sweepLeaseExpiry(pool, {
    tenantId: TENANT,
    actor: 'u.acx.m3.sweeper',
    now: new Date(),
    dispatchTimeoutMs: 10 * 60_000,
  });
  const graceEvent = sweepResult.graceExpiredLeases.find((item) => item.leaseId === world.leaseId);
  assert.ok(graceEvent, `grace expiry must be reported: ${JSON.stringify(sweepResult.graceExpiredLeases)}`);
  assert.equal(graceEvent.generationBefore, 3);
  assert.equal(graceEvent.generationAfter, 4);
  assert.ok(sweepResult.graceTerminatedTasks.includes(runId), 'grace expiry must terminate the bound TaskRun');

  const leaseAfter = await leaseRow(world.leaseId);
  assert.equal(leaseAfter.status, 'EXPIRED');
  assert.equal(Number(leaseAfter.lease_generation), 4, 'grace exhaustion bumps lease_generation exactly once');
  const taskAfter = await taskRow(runId);
  assert.equal(taskAfter.status, 'TERMINATED');
  assert.equal(taskAfter.termination?.reason, LEASE_RENEW_FAILED);
  assert.equal(taskAfter.termination?.error?.code, LEASE_RENEW_FAILED);
  assert.equal(taskAfter.termination?.source, LEASE_RENEW_GRACE_SOURCE);
  assert.deepEqual(taskAfter.termination?.chain, ['RUNNING', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
  assert.equal(taskAfter.termination?.leaseGenerationBefore, 3);
  assert.equal(taskAfter.termination?.leaseGenerationAfter, 4);
  assert.equal(taskAfter.result, null, 'grace termination must not write business result');
  const bindingAfter = await rowOf(
    "SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='REVOKED'",
    [runId],
  );
  assert.ok(bindingAfter, 'binding must become REVOKED');
  assert.equal(bindingAfter.release_reason, LEASE_RENEW_FAILED);
  assert.equal((await bindingRow(runId))?.status, 'REVOKED');

  const leaseAudits = (await auditScopes(`market_lease:${world.leaseId}`, 'mkt.session.heartbeat'))
    .filter((row) => row.scope?.event === 'LEASE_EXPIRED');
  assert.equal(leaseAudits.length, 1, 'exactly one LEASE_EXPIRED audit for grace expiry');
  assert.equal(leaseAudits[0].scope?.reason, LEASE_RENEW_FAILED);
  assert.equal(leaseAudits[0].scope?.source, LEASE_RENEW_GRACE_SOURCE);
  const taskAudits = (await auditScopes(`task_run:${runId}`, LEASE_RENEW_TASK_AUDIT_ACTION))
    .filter((row) => row.scope?.event === 'LEASE_RENEW_FAILED_TASK_TERMINATED');
  assert.equal(taskAudits.length, 1, 'termination chain audit written exactly once');

  // 宽限到期后迟到完成不得成功（终态不变）。
  const lateComplete = await call('POST', `/api/v1/task-runs/${runId}/complete`, { result: { ok: true } });
  assert.equal(lateComplete.status, 409, JSON.stringify(lateComplete.body));
  assert.equal((await taskRow(runId)).status, 'TERMINATED');
  assert.notEqual((await taskRow(runId)).status, 'COMPLETED');

  // 宽限到期 sweep 回收孤立 Session 后，新 TaskRun 被拒且 0 新行（Lease 失效后不启新 TaskRun）。
  const sessionAfterSweep = await sessionRow(world.sessionId);
  let postExpiryCreate = null;
  if (sessionAfterSweep.status === 'TERMINATED') {
    const beforeRows = await taskRunCount();
    postExpiryCreate = await call('POST', '/api/v1/task-runs', {
      id: `run.acx.m3.${suffix}.after-grace`,
      assignmentId: world.assignmentId,
      taskDefinitionVersionId: world.taskDef,
      leaseId: world.leaseId,
      marketSessionId: world.sessionId,
      input: { prompt: 'after grace expiry' },
    });
    assert.equal(postExpiryCreate.status, 409, JSON.stringify(postExpiryCreate.body));
    assert.equal(codeOf(postExpiryCreate.body), 'SESSION_TERMINATED');
    assert.equal(await taskRunCount(), beforeRows, 'new TaskRun after lease/session invalidation must insert 0 rows');
  }

  t.diagnostic(`ACX-RUN-LEASE-M3-GRACE ${JSON.stringify({
    leaseId: world.leaseId,
    sessionId: world.sessionId,
    taskRunId: runId,
    before: { leaseStatus: leaseBefore.status, generation: 3, sequence: Number(leaseBefore.sequence), graceUntil: null, taskStatus: 'RUNNING' },
    graceEntered: {
      httpStatus: renewRes.statusCode, errorCode: renewBody.error.code,
      leaseStatus: leaseGrace.status, generation: Number(leaseGrace.lease_generation),
      graceUntil: leaseGrace.renewal_grace_until.toISOString(), taskStatus: 'RUNNING',
      auditEvents: graceEnteredAudit.map((row) => row.scope?.event).filter(Boolean),
    },
    graceExpired: {
      leaseStatus: leaseAfter.status, generationBefore: 3, generationAfter: 4,
      taskStatus: taskAfter.status, chain: taskAfter.termination?.chain,
      errorCode: taskAfter.termination?.error?.code, bindingStatus: bindingAfter.status,
      bindingReleaseReason: bindingAfter.release_reason,
      leaseAuditEvents: leaseAudits.map((row) => row.scope?.event),
      taskAuditEvents: taskAudits.map((row) => row.scope?.event),
    },
    lateComplete: { status: lateComplete.status, errorCode: codeOf(lateComplete.body), taskStatus: (await taskRow(runId)).status },
    sessionStatusAfterSweep: sessionAfterSweep.status,
    newTaskRunAfterInvalidation: postExpiryCreate ? { status: postExpiryCreate.status, errorCode: codeOf(postExpiryCreate.body), newRows: 0 } : null,
  })}`);
});

// ============================ 3. Lease ≠ Decision ============================

test('LEASE-M3-3：Lease ≠ Decision —— 有效 Lease 但 PDP 不可达/无新 Decision 时受保护 Tool 不执行；旧 ALLOW 与旧 epoch Decision 不重放', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const client = await pool.connect();
  let world;
  try {
    world = await seedRunningScenario(client, {
      suffix: `ld-${suffix}`,
      generation: 2,
      grantEpoch: 1,
    });
  } finally {
    client.release();
  }
  const runId = `run.acx.m3.${suffix}.ld`;
  const created = await call('POST', '/api/v1/task-runs', {
    id: runId,
    assignmentId: world.assignmentId,
    taskDefinitionVersionId: world.taskDef,
    leaseId: world.leaseId,
    marketSessionId: world.sessionId,
    input: { prompt: 'lease vs decision' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal((await call('POST', `/api/v1/task-runs/${runId}/dispatch`, {})).status, 200);
  assert.equal((await call('POST', `/api/v1/task-runs/${runId}/start`, {})).status, 200);
  assert.equal((await taskRow(runId)).status, 'RUNNING');
  const leaseBefore = await leaseRow(world.leaseId);
  assert.equal(leaseBefore.status, 'ACTIVE');
  assert.equal(Number(leaseBefore.lease_generation), 2);
  assert.equal((await bindingRow(runId)).status, 'ACTIVE');

  const dataSource = createErpMockDataSource();
  const toolArgs = { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED };
  const requestId = `acx-m3-ld-${suffix}`;
  const toolContext = () => ({
    actor: ACTOR,
    requestId,
    runtimeActor: runtimeActorForGrant(world.grantId, {
      tenantId: TENANT, sessionId: world.sessionId, taskId: runId,
    }),
  });
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test', ERP_REQUIRE_WRITE_APPROVAL: 'true' },
    nodeEnv: 'test',
  });
  let failingRuntime = null;
  try {
    // (A) 有效 Lease + 有效 Grant → 本次新 PE/RMIT Decision，工具执行一次。
    const allowResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, toolContext());
    assert.equal(allowResp.result.isError, false, JSON.stringify(allowResp.result.structuredContent));
    assert.equal(dataSource.calls[ERP_TOOL] ?? 0, 1);
    const allowRows = await decisionRows(requestId);
    assert.equal(allowRows.length, 1);
    const allowDecision = allowRows[0];
    assert.equal(allowDecision.decision, 'PERMIT');
    assert.equal(allowDecision.revocation_epoch, 1);
    assert.equal(allowDecision.grant_id, world.grantId);

    // (B) Lease 仍有效，但 PDP/Grant 不可达 → 不执行、无新业务结果；缓存/Lease 不替代 PEP。
    const failingDb = {
      query: (text, values) => (/FROM market_grant/i.test(String(text))
        ? Promise.reject(new Error('market_grant store down'))
        : pool.query(text, values)),
      connect: (...args) => pool.connect(...args),
    };
    failingRuntime = createErpMcpRuntime({
      db: failingDb,
      dataSource,
      env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
      nodeEnv: 'test',
    });
    const downRequest = `acx-m3-down-${suffix}`;
    const down = await erpToolCall(failingRuntime, ERP_TOOL, toolArgs, {
      actor: ACTOR,
      requestId: downRequest,
      runtimeActor: runtimeActorForGrant(world.grantId, {
        tenantId: TENANT, sessionId: world.sessionId, taskId: runId,
      }),
    });
    assert.equal(down.result.isError, true);
    assert.equal(down.result.structuredContent.error.details?.reasonCode, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(dataSource.calls[ERP_TOOL] ?? 0, 1, 'PDP unavailable must not execute protected tool');
    const downRows = await decisionRows(downRequest);
    assert.equal(downRows.length, 1);
    assert.equal(downRows[0].decision, 'DENY');
    assert.equal(downRows[0].reason, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(downRows[0].policy_id, null);
    const leaseAfterDown = await leaseRow(world.leaseId);
    assert.equal(leaseAfterDown.status, 'ACTIVE');
    assert.equal(Number(leaseAfterDown.lease_generation), 2);
    assert.equal((await bindingRow(runId)).status, 'ACTIVE');
    assert.equal((await taskRow(runId)).status, 'RUNNING');
    assert.equal((await taskRow(runId)).result, null, 'PDP unavailable must not create new business result');
    // 无法解析策略的 DENY 不触发 RUN 收尾（不自选终止）。
    const downApply = await call('POST', `/api/v1/task-runs/${runId}/authorization-decision`, {
      decisionId: downRows[0].id,
    });
    assert.equal(downApply.status, 200, JSON.stringify(downApply.body));
    assert.equal(downApply.body.applied, false);
    assert.equal(downApply.body.action, 'POLICY_NOT_TERMINATING');
    assert.equal((await taskRow(runId)).status, 'RUNNING');

    // (C) 无本次新 Decision：RUN 拒绝自选收尾；旧 ALLOW（PERMIT）不重放。
    const noDecision = await call('POST', `/api/v1/task-runs/${runId}/authorization-decision`, {});
    assert.equal(noDecision.status, 400, JSON.stringify(noDecision.body));
    assert.equal(codeOf(noDecision.body), 'AUTHORIZATION_DECISION_REQUIRED');
    const oldAllowRun = await call('POST', `/api/v1/task-runs/${runId}/authorization-decision`, {
      decisionId: allowDecision.id,
    });
    assert.equal(oldAllowRun.status, 200, JSON.stringify(oldAllowRun.body));
    assert.equal(oldAllowRun.body.applied, false);
    assert.equal(oldAllowRun.body.action, 'DECISION_NOT_DENY');
    assert.equal((await taskRow(runId)).status, 'RUNNING');

    // (C2) 旧 DENY 但权威 Grant 当前有效 ACTIVE → RUN 直连入口同样不重放（409 AUTHORIZATION_DECISION_STALE，状态不变）。
    const staleDenyOnActive = await recordToolDecision(pool, {
      actor: { subjectId: 'u.acx.m3', tenantId: TENANT, kind: 'human', roles: [] },
      toolName: ERP_TOOL,
      toolKind: 'read',
      action: 'erp.tool.invoke',
      resource: `erp-tool:${ERP_TOOL}`,
      effect: 'DENY',
      reasonCode: 'GRANT_REVOKED',
      requestId: `acx-m3-stale-deny-active-${suffix}`,
      policyId: 'pol.grant.revoked.stop',
      grantId: world.grantId,
      revocationEpoch: 1,
      grantStatus: 'REVOKED',
      grantRevision: 1,
      policyVersion: 'pol_fixture',
      policyDigest: null,
      sessionId: world.sessionId,
      taskRunId: runId,
    });
    assert.ok(staleDenyOnActive?.id);
    const runBeforeStaleDeny = plain(await taskRow(runId));
    const staleDenyOnActiveResp = await call('POST', `/api/v1/task-runs/${runId}/authorization-decision`, {
      decisionId: staleDenyOnActive.id,
    });
    assert.equal(staleDenyOnActiveResp.status, 409, JSON.stringify(staleDenyOnActiveResp.body));
    assert.equal(codeOf(staleDenyOnActiveResp.body), 'AUTHORIZATION_DECISION_STALE');
    assert.deepEqual(plain(await taskRow(runId)), runBeforeStaleDeny);

    // (D) 撤权（epoch 1→2）；Lease 仍 ACTIVE/未过期。旧 ALLOW 不重放；下一次受保护调用产生新 DENY（新 Decision ID），工具不执行。
    const c = { principalId: 'u.acx.m3.revoker', tenantIds: 'ANY', requestId: `req-m3-${suffix}`, source: 'user' };
    const revoked = await revokeGrant(pool, c, {
      tenantId: TENANT,
      grantId: world.grantId,
      reason: 'acx m3 lease-vs-decision revoke',
    });
    assert.equal(revoked.grant.status, 'REVOKED');
    assert.equal(revoked.grant.revocationEpoch, 2);
    const leaseAfterRevoke = await leaseRow(world.leaseId);
    assert.equal(leaseAfterRevoke.status, 'ACTIVE', 'C revoke must not revoke/cascade lease');
    assert.equal(Number(leaseAfterRevoke.lease_generation), 2);
    assert.equal((await bindingRow(runId)).status, 'ACTIVE');

    // 旧epoch STOP Decision（epoch=1，当前权威 epoch=2）经 B session-api 被拒，不终止；状态全部不变。
    const oldEpochDecision = await recordToolDecision(pool, {
      actor: { subjectId: 'u.acx.m3', tenantId: TENANT, kind: 'human', roles: [] },
      toolName: ERP_TOOL,
      toolKind: 'read',
      action: 'erp.tool.invoke',
      resource: `erp-tool:${ERP_TOOL}`,
      effect: 'DENY',
      reasonCode: 'GRANT_REVOKED',
      requestId: `acx-m3-old-epoch-${suffix}`,
      policyId: 'pol.grant.revoked.stop',
      grantId: world.grantId,
      revocationEpoch: 1,
      grantStatus: 'REVOKED',
      grantRevision: 1,
      policyVersion: 'pol_fixture',
      policyDigest: null,
      sessionId: world.sessionId,
      taskRunId: runId,
    });
    assert.ok(oldEpochDecision?.id);
    const sessionBeforeOld = plain(await sessionRow(world.sessionId));
    const leaseBeforeOld = plain(await leaseRow(world.leaseId));
    const runBeforeOld = plain(await taskRow(runId));
    const staleEpochResp = await call('POST', `/api/v1/market/sessions/${world.sessionId}/authorization-decision`, {
      decisionId: oldEpochDecision.id,
    });
    assert.equal(staleEpochResp.status, 409, JSON.stringify(staleEpochResp.body));
    assert.equal(codeOf(staleEpochResp.body), 'AUTHORIZATION_DECISION_EPOCH_STALE');
    assert.deepEqual(plain(await sessionRow(world.sessionId)), sessionBeforeOld);
    assert.deepEqual(plain(await leaseRow(world.leaseId)), leaseBeforeOld);
    assert.deepEqual(plain(await taskRow(runId)), runBeforeOld);
    // RUN 直连入口也必须拒绝旧 epoch STOP Decision（不依赖调用方预检；状态不变）。
    const staleEpochRunResp = await call('POST', `/api/v1/task-runs/${runId}/authorization-decision`, {
      decisionId: oldEpochDecision.id,
    });
    assert.equal(staleEpochRunResp.status, 409, JSON.stringify(staleEpochRunResp.body));
    assert.equal(codeOf(staleEpochRunResp.body), 'AUTHORIZATION_DECISION_EPOCH_STALE');
    assert.deepEqual(plain(await sessionRow(world.sessionId)), sessionBeforeOld);
    assert.deepEqual(plain(await leaseRow(world.leaseId)), leaseBeforeOld);
    assert.deepEqual(plain(await taskRow(runId)), runBeforeOld);
    const oldAllowSession = await call('POST', `/api/v1/market/sessions/${world.sessionId}/authorization-decision`, {
      decisionId: allowDecision.id,
    });
    assert.equal(oldAllowSession.status, 200, JSON.stringify(oldAllowSession.body));
    assert.equal(oldAllowSession.body.action, 'DECISION_NOT_DENY');
    assert.equal(oldAllowSession.body.applied, false);
    assert.deepEqual(plain(await sessionRow(world.sessionId)), sessionBeforeOld);
    assert.deepEqual(plain(await leaseRow(world.leaseId)), leaseBeforeOld);
    assert.deepEqual(plain(await taskRow(runId)), runBeforeOld);

    // 下一次受保护调用：即使 Lease 仍有效，也必须由 PDP 产生新 DENY（新 Decision ID），工具不执行；旧 ALLOW 行保留。
    const denyResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, toolContext());
    assert.equal(denyResp.result.isError, true);
    const denyError = denyResp.result.structuredContent.error;
    assert.equal(denyError.details?.reasonCode, 'GRANT_REVOKED');
    assert.equal(denyError.details?.policyId, 'pol.grant.revoked.stop');
    assert.equal(denyError.details?.grantId, world.grantId);
    assert.equal(denyError.details?.revocationEpoch, 2);
    assert.equal(dataSource.calls[ERP_TOOL] ?? 0, 1, 'revoked grant must not execute despite valid lease');
    const rowsAfterDeny = await decisionRows(requestId);
    assert.equal(rowsAfterDeny.length, 2);
    assert.equal(rowsAfterDeny[0].id, allowDecision.id, 'old ALLOW evidence row preserved unchanged');
    assert.equal(rowsAfterDeny[0].decision, 'PERMIT');
    assert.equal(rowsAfterDeny[0].revocation_epoch, 1);
    const denyDecision = rowsAfterDeny[1];
    assert.equal(denyDecision.decision, 'DENY');
    assert.equal(denyDecision.reason, 'GRANT_REVOKED');
    assert.equal(denyDecision.policy_id, 'pol.grant.revoked.stop');
    assert.equal(denyDecision.grant_id, world.grantId);
    assert.equal(denyDecision.revocation_epoch, 2);
    assert.notEqual(denyDecision.id, allowDecision.id);
    assert.notEqual(denyDecision.pdp_decision_id, allowDecision.pdp_decision_id);
    assert.equal((await taskRow(runId)).status, 'RUNNING');
    assert.equal((await taskRow(runId)).result, null);
    const leaseAfterDeny = await leaseRow(world.leaseId);
    assert.equal(leaseAfterDeny.status, 'ACTIVE');
    assert.equal(Number(leaseAfterDeny.lease_generation), 2);
    assert.equal((await bindingRow(runId)).status, 'ACTIVE');

    t.diagnostic(`ACX-RUN-LEASE-M3-LEASE-DECISION ${JSON.stringify({
      grantId: world.grantId,
      lease: { leaseId: world.leaseId, status: leaseAfterDeny.status, generation: Number(leaseAfterDeny.lease_generation) },
      binding: { status: (await bindingRow(runId)).status },
      taskRun: { id: runId, statusAfterAll: (await taskRow(runId)).status, result: (await taskRow(runId)).result },
      toolCalls: { executed: dataSource.calls[ERP_TOOL] ?? 0, expectedAllowed: 1, deniedNoExecution: true },
      pdpUnavailable: { errorCode: down.result.structuredContent.error.details?.reasonCode, decisionId: downRows[0].id, executed: 0 },
      noDecisionRun: { status: noDecision.status, errorCode: codeOf(noDecision.body), stateChanged: false },
      oldAllowDecisionId: allowDecision.id,
      oldAllowNotReplayedAtRun: oldAllowRun.body.action,
      oldAllowNotReplayedAtB: oldAllowSession.body.action,
      staleDenyOnActiveGrant: { decisionId: staleDenyOnActive.id, status: staleDenyOnActiveResp.status, errorCode: codeOf(staleDenyOnActiveResp.body), stateChanged: false },
      oldEpochDecisionId: oldEpochDecision.id,
      oldEpochRejectedAtB: { status: staleEpochResp.status, errorCode: codeOf(staleEpochResp.body), stateChanged: false },
      oldEpochRejectedAtRun: { status: staleEpochRunResp.status, errorCode: codeOf(staleEpochRunResp.body), stateChanged: false },
      newDenyDecisionId: denyDecision.id,
      newDenyPolicyId: denyDecision.policy_id,
      newDenyEpoch: denyDecision.revocation_epoch,
    })}`);
  } finally {
    await failingRuntime?.close().catch(() => {});
    await runtime.close().catch(() => {});
  }
});

// ============================ 4b. Decision 新鲜度 / Grant 缺失 / 读取失败失败关闭 ============================

test('LEASE-M3-5：Decision 新鲜度/权威 Grant 失败关闭 —— EPOCH_MISMATCH、权威 Grant 缺失、Grant 读取失败 503 AUTHORIZATION_DECISION_UNAVAILABLE 均不终止且不改 TaskRun', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const client = await pool.connect();
  let world;
  try {
    world = await seedRunningScenario(client, {
      suffix: `fresh-${suffix}`,
      generation: 2,
      grantEpoch: 1,
    });
  } finally {
    client.release();
  }
  const runId = `run.acx.m3.${suffix}.fresh`;
  const created = await call('POST', '/api/v1/task-runs', {
    id: runId,
    assignmentId: world.assignmentId,
    taskDefinitionVersionId: world.taskDef,
    leaseId: world.leaseId,
    marketSessionId: world.sessionId,
    input: { prompt: 'decision freshness fail-closed' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal((await call('POST', `/api/v1/task-runs/${runId}/dispatch`, {})).status, 200);
  assert.equal((await call('POST', `/api/v1/task-runs/${runId}/start`, {})).status, 200);
  assert.equal((await taskRow(runId)).status, 'RUNNING');

  const sessionBefore = plain(await sessionRow(world.sessionId));
  const leaseBefore = plain(await leaseRow(world.leaseId));
  const taskBefore = plain(await taskRow(runId));
  const bindingBefore = plain(await bindingRow(runId));
  const auditBefore = (await auditScopes(`task_run:${runId}`, 'run.task.control')).length;
  const outboxBefore = Number((await rowOf(
    "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_type='task_run' AND aggregate_id=$1",
    [runId],
  )).n);

  // (1) 当前权威 epoch=1、Decision epoch=3（大于当前）→ EPOCH_MISMATCH（B 与 RUN 直连均拒，不终止）。
  const mismatchDecision = await recordToolDecision(pool, {
    actor: { subjectId: 'u.acx.m3', tenantId: TENANT, kind: 'human', roles: [] },
    toolName: ERP_TOOL,
    toolKind: 'read',
    action: 'erp.tool.invoke',
    resource: `erp-tool:${ERP_TOOL}`,
    effect: 'DENY',
    reasonCode: 'GRANT_REVOKED',
    requestId: `acx-m3-epoch-mismatch-${suffix}`,
    policyId: 'pol.grant.revoked.stop',
    grantId: world.grantId,
    revocationEpoch: 3,
    grantStatus: 'REVOKED',
    grantRevision: 3,
    policyVersion: 'pol_fixture',
    policyDigest: null,
    sessionId: world.sessionId,
    taskRunId: runId,
  });
  assert.ok(mismatchDecision?.id);
  const mismatchRunResp = await call('POST', `/api/v1/task-runs/${runId}/authorization-decision`, {
    decisionId: mismatchDecision.id,
  });
  assert.equal(mismatchRunResp.status, 409, JSON.stringify(mismatchRunResp.body));
  assert.equal(codeOf(mismatchRunResp.body), 'AUTHORIZATION_DECISION_EPOCH_MISMATCH');
  const mismatchBResp = await call('POST', `/api/v1/market/sessions/${world.sessionId}/authorization-decision`, {
    decisionId: mismatchDecision.id,
  });
  assert.equal(mismatchBResp.status, 409, JSON.stringify(mismatchBResp.body));
  assert.equal(codeOf(mismatchBResp.body), 'AUTHORIZATION_DECISION_EPOCH_MISMATCH');
  assert.deepEqual(plain(await sessionRow(world.sessionId)), sessionBefore);
  assert.deepEqual(plain(await leaseRow(world.leaseId)), leaseBefore);
  assert.deepEqual(plain(await taskRow(runId)), taskBefore);
  assert.deepEqual(plain(await bindingRow(runId)), bindingBefore);

  // (2) 权威 Grant 不存在（删除权威 market_grant 行，Decision/Assignment TaskRun 仍存在）→ 409 GRANT_MISMATCH，不终止。
  const missingGrantDecision = await recordToolDecision(pool, {
    actor: { subjectId: 'u.acx.m3', tenantId: TENANT, kind: 'human', roles: [] },
    toolName: ERP_TOOL,
    toolKind: 'read',
    action: 'erp.tool.invoke',
    resource: `erp-tool:${ERP_TOOL}`,
    effect: 'DENY',
    reasonCode: 'GRANT_REVOKED',
    requestId: `acx-m3-missing-grant-${suffix}`,
    policyId: 'pol.grant.revoked.stop',
    grantId: world.grantId,
    revocationEpoch: 1,
    grantStatus: 'REVOKED',
    grantRevision: 1,
    policyVersion: 'pol_fixture',
    policyDigest: null,
    sessionId: world.sessionId,
    taskRunId: runId,
  });
  assert.ok(missingGrantDecision?.id);
  await pool.query('DELETE FROM market_grant WHERE grant_id=$1 AND tenant_id=$2', [world.grantId, TENANT]);
  const missingGrantResp = await call('POST', `/api/v1/task-runs/${runId}/authorization-decision`, {
    decisionId: missingGrantDecision.id,
  });
  assert.equal(missingGrantResp.status, 409, JSON.stringify(missingGrantResp.body));
  assert.equal(codeOf(missingGrantResp.body), 'AUTHORIZATION_DECISION_GRANT_MISMATCH');
  assert.deepEqual(plain(await sessionRow(world.sessionId)), sessionBefore);
  assert.deepEqual(plain(await leaseRow(world.leaseId)), leaseBefore);
  assert.deepEqual(plain(await taskRow(runId)), taskBefore);
  assert.deepEqual(plain(await bindingRow(runId)), bindingBefore);

  // (3) 权威 Grant 读取失败 → RUN helper 503 AUTHORIZATION_DECISION_UNAVAILABLE（失败关闭），TaskRun 不变。
  const failingGrantPool = {
    query: (text, values) => (/FROM\s+market_grant/i.test(String(text))
      ? Promise.reject(new Error('market_grant store down'))
      : pool.query(text, values)),
    connect: async () => {
      const real = await pool.connect();
      return {
        query: (text, values) => (/FROM\s+market_grant/i.test(String(text))
          ? Promise.reject(new Error('market_grant store down'))
          : real.query(text, values)),
        release: () => real.release(),
      };
    },
  };
  let unavailableError = null;
  try {
    await applyGrantDecisionToTaskRun(failingGrantPool, {
      decisionId: missingGrantDecision.id,
      taskRunId: runId,
      tenantId: TENANT,
    });
  } catch (error) {
    unavailableError = error;
  }
  assert.ok(unavailableError, 'authoritative grant read failure must throw (fail-closed)');
  assert.equal(unavailableError.status, 503);
  assert.equal(unavailableError.code, 'AUTHORIZATION_DECISION_UNAVAILABLE');
  assert.equal(unavailableError.details?.reason, 'GRANT_STORE_UNAVAILABLE');
  assert.deepEqual(plain(await sessionRow(world.sessionId)), sessionBefore);
  assert.deepEqual(plain(await leaseRow(world.leaseId)), leaseBefore);
  assert.deepEqual(plain(await taskRow(runId)), taskBefore);
  assert.deepEqual(plain(await bindingRow(runId)), bindingBefore);
  assert.equal((await auditScopes(`task_run:${runId}`, 'run.task.control')).length, auditBefore, 'failed closed attempts must not write termination audit');
  assert.equal(
    Number((await rowOf(
      "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_type='task_run' AND aggregate_id=$1",
      [runId],
    )).n),
    outboxBefore,
    'failed closed attempts must not write termination outbox',
  );

  const taskAfter = await taskRow(runId);
  assert.equal(taskAfter.status, 'RUNNING');
  assert.equal(taskAfter.termination, null);
  assert.equal(taskAfter.result, null);
  t.diagnostic(`ACX-RUN-LEASE-M3-FAILCLOSED ${JSON.stringify({
    grantId: world.grantId,
    sessionId: world.sessionId,
    leaseId: world.leaseId,
    taskRunId: runId,
    epochMismatch: {
      decisionId: mismatchDecision.id, decisionEpoch: 3, currentEpoch: 1,
      runStatus: mismatchRunResp.status, runErrorCode: codeOf(mismatchRunResp.body),
      bStatus: mismatchBResp.status, bErrorCode: codeOf(mismatchBResp.body),
    },
    missingGrant: {
      decisionId: missingGrantDecision.id,
      runStatus: missingGrantResp.status, runErrorCode: codeOf(missingGrantResp.body),
    },
    grantReadUnavailable: {
      status: unavailableError.status, errorCode: unavailableError.code, reason: unavailableError.details?.reason ?? null,
    },
    taskRunAfter: { status: taskAfter.status, termination: taskAfter.termination, result: taskAfter.result },
    stateUnchanged: true,
    terminationAuditsDelta: 0,
    terminationOutboxDelta: 0,
  })}`);
});

// ============================ 4. 撤权五件事同链 ============================

test('LEASE-M3-4：撤权五件事同链（C 撤权 → Assignment DRAINING → 新 DENY → Session TERMINATED/Lease REVOKED → TaskRun 收尾），历史不改写，其他 Grant 不受影响', async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const client = await pool.connect();
  let world;
  let other;
  try {
    world = await seedRunningScenario(client, {
      suffix: `chain-${suffix}`,
      generation: 4,
      grantEpoch: 2,
    });
    other = await seedRunningScenario(client, {
      suffix: `other-${suffix}`,
      generation: 2,
      grantEpoch: 1,
    });
  } finally {
    client.release();
  }
  const runG = `run.acx.m3.${suffix}.chain`;
  const runOther = `run.acx.m3.${suffix}.other`;
  for (const [id, w] of [[runG, world], [runOther, other]]) {
    const created = await call('POST', '/api/v1/task-runs', {
      id,
      assignmentId: w.assignmentId,
      taskDefinitionVersionId: w.taskDef,
      leaseId: w.leaseId,
      marketSessionId: w.sessionId,
      input: { prompt: `chain ${id}` },
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.status, 'PENDING');
    assert.equal((await call('POST', `/api/v1/task-runs/${id}/dispatch`, {})).status, 200);
    assert.equal((await call('POST', `/api/v1/task-runs/${id}/start`, {})).status, 200);
    assert.equal((await taskRow(id)).status, 'RUNNING');
  }

  const dataSource = createErpMockDataSource();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test', ERP_REQUIRE_WRITE_APPROVAL: 'true' },
    nodeEnv: 'test',
    onGrantStopDecision: createGrantStopDecisionHook(pool, { origin: 'erp-tool-gate' }),
  });
  const toolArgs = { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED };
  const requestId = `acx-m3-chain-${suffix}`;
  const toolContext = () => ({
    actor: ACTOR,
    requestId,
    runtimeActor: runtimeActorForGrant(world.grantId, {
      tenantId: TENANT, sessionId: world.sessionId, taskId: runG,
    }),
  });
  try {
    // 撤权前：有效 Lease + 有效 Grant → 新 PERMIT Decision，工具执行一次（旧 ALLOW 证据）。
    const allowResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, toolContext());
    assert.equal(allowResp.result.isError, false, JSON.stringify(allowResp.result.structuredContent));
    assert.equal(dataSource.calls[ERP_TOOL] ?? 0, 1);
    const allowRows = await decisionRows(requestId);
    assert.equal(allowRows.length, 1);
    const allowDecision = allowRows[0];
    assert.equal(allowDecision.decision, 'PERMIT');
    assert.equal(allowDecision.revocation_epoch, 2);

    // 快照（撤权前）。
    const grantBefore = plain(await rowOf('SELECT * FROM market_grant WHERE grant_id=$1', [world.grantId]));
    const assignmentBefore = plain(await rowOf('SELECT * FROM runtime_assignments WHERE id=$1', [world.assignmentId]));
    const assignmentSnapshotBefore = snapshotOf(assignmentBefore);
    const runHistoryBefore = historyColumnsOf(await taskRow(runG));
    const otherRunHistoryBefore = historyColumnsOf(await taskRow(runOther));
    const otherSessionBefore = plain(await sessionRow(other.sessionId));
    const otherLeaseBefore = plain(await leaseRow(other.leaseId));
    const releaseBefore = plain(await rowOf('SELECT * FROM package_release WHERE id=$1', [RELEASE_ID]));
    const artifactBefore = plain(await rowOf('SELECT * FROM build_artifact WHERE id=$1', [ARTIFACT_ID]));
    const sessionBeforeRevoke = plain(await sessionRow(world.sessionId));
    const leaseBeforeRevoke = plain(await leaseRow(world.leaseId));
    const bindingBefore = plain((await rowsOf(
      'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY binding_id', [runG],
    )));
    const runBeforeRevoke = plain(await taskRow(runG));
    const runCountBefore = await taskRunCount();
    assert.equal(sessionBeforeRevoke.status, 'READY');
    assert.equal(leaseBeforeRevoke.status, 'ACTIVE');
    assert.equal(Number(leaseBeforeRevoke.lease_generation), 4);
    assert.equal(runBeforeRevoke.status, 'RUNNING');

    // 1) 真实 C 撤权（只写 C 授权状态；不停止会话/租约/TaskRun，不写 Assignment）。
    const cCtx = { principalId: 'u.acx.m3.revoker', tenantIds: 'ANY', requestId: `req-m3-chain-${suffix}`, source: 'user' };
    const revoked = await revokeGrant(pool, cCtx, {
      tenantId: TENANT,
      grantId: world.grantId,
      reason: 'acx m3 integrated revoke',
    });
    assert.equal(revoked.idempotentReplay, false);
    assert.equal(revoked.grant.status, 'REVOKED');
    assert.equal(revoked.grant.revocationEpoch, 3);
    assert.equal(revoked.grant.revision, 2);
    const grantAfterRevoke = plain(await rowOf('SELECT * FROM market_grant WHERE grant_id=$1', [world.grantId]));
    assert.deepEqual(plain(await sessionRow(world.sessionId)), sessionBeforeRevoke, 'C revoke must not write/terminate session');
    assert.deepEqual(plain(await leaseRow(world.leaseId)), leaseBeforeRevoke, 'C revoke must not revoke lease');
    assert.deepEqual(plain(await taskRow(runG)), runBeforeRevoke, 'C revoke must not write task_run');
    assert.deepEqual(plain(await rowOf('SELECT * FROM runtime_assignments WHERE id=$1', [world.assignmentId])), assignmentBefore);
    assert.equal(await taskRunCount(), runCountBefore);

    // 2) Assignment DRAINING（不再接新任务）：心跳触发按 grant_id 过滤投影；快照列不变。
    const hb = await call('POST', `/api/v1/runtime-assignments/${world.assignmentId}/heartbeat`, {
      observedArtifactId: ARTIFACT_ID,
      observedDigest: RELEASE_DIGEST,
      scopeDigest: SCOPE_DIGEST,
      status: 'ready',
      acceptNewTasks: true,
    });
    assert.equal(hb.status, 200, JSON.stringify(hb.body));
    assert.equal(hb.body.state, 'draining');
    assert.equal(hb.body.accept_new_tasks, false);
    assert.equal(hb.body.observed_grant_status, 'REVOKED');
    assert.equal(hb.body.observed_grant_epoch, 3);
    const assignmentAfter = await rowOf('SELECT * FROM runtime_assignments WHERE id=$1', [world.assignmentId]);
    assert.equal(assignmentAfter.state, 'draining');
    assert.equal(assignmentAfter.accept_new_tasks, false);
    assert.deepEqual(snapshotOf(assignmentAfter), assignmentSnapshotBefore, 'Assignment Grant snapshot columns must stay immutable');

    // 受影响 Grant 的新 TaskRun 被拒且 0 新行。
    const rejectedCreate = await call('POST', '/api/v1/task-runs', {
      id: `run.acx.m3.${suffix}.rejected`,
      assignmentId: world.assignmentId,
      taskDefinitionVersionId: world.taskDef,
      leaseId: world.leaseId,
      marketSessionId: world.sessionId,
      input: { prompt: 'rejected draining' },
    });
    assert.equal(rejectedCreate.status, 409, JSON.stringify(rejectedCreate.body));
    assert.ok(['ASSIGNMENT_NOT_READY', 'ASSIGNMENT_GRANT_REVOKED'].includes(codeOf(rejectedCreate.body)), JSON.stringify(rejectedCreate.body));
    assert.equal(await taskRunCount(), runCountBefore, 'new TaskRun for revoked grant must insert 0 rows');

    // 3) 旧 ALLOW 不重放（经 B session-api）：不终止、状态不变。
    const oldAllowB = await call('POST', `/api/v1/market/sessions/${world.sessionId}/authorization-decision`, {
      decisionId: allowDecision.id,
    });
    assert.equal(oldAllowB.status, 200, JSON.stringify(oldAllowB.body));
    assert.equal(oldAllowB.body.action, 'DECISION_NOT_DENY');
    assert.equal(oldAllowB.body.applied, false);
    assert.deepEqual(plain(await sessionRow(world.sessionId)), sessionBeforeRevoke);
    assert.deepEqual(plain(await leaseRow(world.leaseId)), leaseBeforeRevoke);
    assert.deepEqual(plain(await taskRow(runG)), runBeforeRevoke);

    // 4) 在途 TaskRun 下一次受保护调用：租约仍有效但 PDP 产生新 DENY（epoch=3），工具不执行；
    //    B hook 消费 Decision → Session TERMINATED + Lease REVOKED，RUN 收尾 → TERMINATION_REQUESTED。
    const denyResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, toolContext());
    assert.equal(denyResp.result.isError, true);
    const denial = denyResp.result.structuredContent.error;
    assert.equal(denial.details?.reasonCode, 'GRANT_REVOKED');
    assert.equal(denial.details?.policyId, 'pol.grant.revoked.stop');
    assert.equal(denial.details?.grantId, world.grantId);
    assert.equal(denial.details?.revocationEpoch, 3);
    assert.equal(dataSource.calls[ERP_TOOL] ?? 0, 1, 'revoked grant must not execute protected tool');
    assert.equal(denial.details?.sessionDecision?.ok, true, JSON.stringify(denial.details?.sessionDecision));
    assert.equal(denial.details?.sessionDecision?.action, 'TERMINATE_SESSION_AND_LEASE');
    assert.equal(denial.details?.sessionDecision?.runSubmission?.submitted, 1);
    const decisionRowsAfter = await decisionRows(requestId);
    assert.equal(decisionRowsAfter.length, 2);
    assert.equal(decisionRowsAfter[0].id, allowDecision.id, 'old ALLOW row retained unchanged');
    assert.equal(decisionRowsAfter[0].decision, 'PERMIT');
    assert.equal(decisionRowsAfter[0].revocation_epoch, 2);
    const denyDecision = decisionRowsAfter[1];
    assert.equal(denyDecision.decision, 'DENY');
    assert.equal(denyDecision.reason, 'GRANT_REVOKED');
    assert.equal(denyDecision.policy_id, 'pol.grant.revoked.stop');
    assert.equal(denyDecision.grant_id, world.grantId);
    assert.equal(denyDecision.revocation_epoch, 3);
    assert.equal(denyDecision.session_id, world.sessionId);
    assert.equal(denyDecision.task_run_id, runG);
    assert.notEqual(denyDecision.id, allowDecision.id);

    // 5) 同链结果：Session TERMINATED、Lease REVOKED + generation+1、TaskRun 收尾并记录 Decision 证据。
    const sessionAfter = await sessionRow(world.sessionId);
    assert.equal(sessionAfter.status, 'TERMINATED');
    assert.equal(Number(sessionAfter.revocation_epoch), 2);
    const leaseAfter = await leaseRow(world.leaseId);
    assert.equal(leaseAfter.status, 'REVOKED');
    assert.equal(Number(leaseAfter.lease_generation), 5, 'first lease revocation increments generation once');
    assert.equal(Number(leaseAfter.revocation_epoch), 3);
    const runGAfter = await taskRow(runG);
    assert.equal(runGAfter.status, 'TERMINATION_REQUESTED');
    assert.equal(runGAfter.termination?.source, 'GAPC_P0_07_GRANT_DECISION');
    assert.equal(runGAfter.termination?.decisionId, denyDecision.id);
    assert.equal(runGAfter.termination?.policyId, 'pol.grant.revoked.stop');
    assert.equal(runGAfter.termination?.grantId, world.grantId);
    assert.equal(runGAfter.termination?.revocationEpoch, 3);
    assert.equal(runGAfter.termination?.reasonCode, 'GRANT_REVOKED');
    assert.equal(runGAfter.termination?.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
    assert.deepEqual(runGAfter.termination?.chain, ['RUNNING', 'TERMINATION_REQUESTED']);
    assert.equal(runGAfter.termination?.decision?.pdpDecisionId, denyDecision.pdp_decision_id);
    assert.equal(runGAfter.result, null);
    assert.deepEqual(historyColumnsOf(runGAfter), runHistoryBefore, 'historical TaskRun/result/digest columns must not be rewritten');
    assert.equal(await taskRunCount(), runCountBefore, 'termination must not insert/delete TaskRun rows');

    // 审计：RUN outbox + authz_log；B 会话终止审计 + outbox。
    const runOutbox = await rowOf(
      `SELECT * FROM outbox_events WHERE aggregate_type='task_run' AND aggregate_id=$1 AND event_type=$2 ORDER BY id DESC LIMIT 1`,
      [runG, `taskrun.${TENANT}.TERMINATION_REQUESTED`],
    );
    assert.ok(runOutbox);
    assert.equal(runOutbox.payload.decisionId, denyDecision.id);
    assert.equal(runOutbox.payload.policyId, 'pol.grant.revoked.stop');
    const runAudit = await rowOf(
      "SELECT * FROM authz_log WHERE resource=$1 AND action='run.task.control' ORDER BY id DESC LIMIT 1",
      [`task_run:${runG}`],
    );
    assert.ok(runAudit);
    const runAuditScope = typeof runAudit.data_scope === 'string' ? JSON.parse(runAudit.data_scope) : runAudit.data_scope;
    assert.equal(runAuditScope.decisionId, denyDecision.id);
    assert.equal(runAuditScope.policyId, 'pol.grant.revoked.stop');
    assert.equal(runAuditScope.grantId, world.grantId);
    assert.equal(runAuditScope.revocationEpoch, 3);
    const sessionAudit = await rowOf(
      `SELECT * FROM authz_log WHERE action='mkt.session.terminate'
         AND data_scope::jsonb->>'event'='SESSION_GRANT_DECISION_TERMINATED'
         AND data_scope::jsonb->>'decisionId'=$1 ORDER BY id DESC LIMIT 1`,
      [denyDecision.id],
    );
    assert.ok(sessionAudit, 'B session termination audit must be present');
    const sessionAuditScope = typeof sessionAudit.data_scope === 'string' ? JSON.parse(sessionAudit.data_scope) : sessionAudit.data_scope;
    assert.equal(sessionAuditScope.decisionId, denyDecision.id);
    assert.equal(sessionAuditScope.sessionId, world.sessionId);
    assert.equal(sessionAuditScope.grantId, world.grantId);
    const sessionOutbox = await rowOf(
      `SELECT * FROM outbox_events WHERE aggregate_type='market_session' AND aggregate_id=$1 ORDER BY id DESC LIMIT 1`,
      [world.sessionId],
    );
    assert.ok(sessionOutbox);
    assert.equal(sessionOutbox.payload.decisionId, denyDecision.id);

    // 6) 历史不改写 / 其他对象隔离 / C 不写 session/lease/task_run。
    assert.deepEqual(plain(await rowOf('SELECT * FROM market_grant WHERE grant_id=$1', [world.grantId])), grantAfterRevoke, 'B/RUN must not write Grant');
    assert.equal(
      (await rowOf('SELECT state,accept_new_tasks,observed_grant_status,observed_grant_epoch FROM runtime_assignments WHERE id=$1', [world.assignmentId])).state,
      'draining',
    );
    assert.deepEqual(snapshotOf(await rowOf('SELECT * FROM runtime_assignments WHERE id=$1', [world.assignmentId])), assignmentSnapshotBefore);
    assert.deepEqual(plain(await rowOf('SELECT * FROM package_release WHERE id=$1', [RELEASE_ID])), releaseBefore);
    assert.deepEqual(plain(await rowOf('SELECT * FROM build_artifact WHERE id=$1', [ARTIFACT_ID])), artifactBefore);
    assert.deepEqual(plain(await sessionRow(other.sessionId)), otherSessionBefore, 'other grant Session untouched');
    assert.deepEqual(plain(await leaseRow(other.leaseId)), otherLeaseBefore, 'other grant Lease untouched');
    assert.deepEqual(historyColumnsOf(await taskRow(runOther)), otherRunHistoryBefore, 'other grant TaskRun untouched');
    assert.equal((await taskRow(runOther)).status, 'RUNNING');
    assert.equal((await rowOf('SELECT * FROM runtime_assignments WHERE id=$1', [other.assignmentId])).state, 'ready');
    assert.deepEqual(plain((await rowsOf(
      'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY binding_id', [runG],
    ))), bindingBefore, 'STOP on RUNNING task keeps binding ACTIVE until safe-point terminal cleanup');

    // 7) 会话终止后新 TaskRun 被拒且 0 新行。
    const beforeNew = await taskRunCount();
    const afterTerminateCreate = await call('POST', '/api/v1/task-runs', {
      id: `run.acx.m3.${suffix}.after-terminate`,
      assignmentId: world.assignmentId,
      taskDefinitionVersionId: world.taskDef,
      leaseId: world.leaseId,
      marketSessionId: world.sessionId,
      input: { prompt: 'after terminate' },
    });
    assert.equal(afterTerminateCreate.status, 409, JSON.stringify(afterTerminateCreate.body));
    assert.ok(
      ['SESSION_TERMINATED', 'ASSIGNMENT_NOT_READY', 'ASSIGNMENT_GRANT_REVOKED'].includes(codeOf(afterTerminateCreate.body)),
      JSON.stringify(afterTerminateCreate.body),
    );
    assert.equal(await taskRunCount(), beforeNew, 'new TaskRun after termination must insert 0 rows');

    // 8) 其他 Grant 的 Assignment 仍可接新 TaskRun（create → dispatch → start）。
    const otherRun2 = `run.acx.m3.${suffix}.other2`;
    const otherCreate = await call('POST', '/api/v1/task-runs', {
      id: otherRun2,
      assignmentId: other.assignmentId,
      taskDefinitionVersionId: other.taskDef,
      leaseId: other.leaseId,
      marketSessionId: other.sessionId,
      input: { prompt: 'other grant still accepted' },
    });
    assert.equal(otherCreate.status, 200, JSON.stringify(otherCreate.body));
    assert.equal(otherCreate.body.status, 'PENDING');
    assert.equal((await call('POST', `/api/v1/task-runs/${otherRun2}/dispatch`, {})).status, 200);
    assert.equal((await call('POST', `/api/v1/task-runs/${otherRun2}/start`, {})).status, 200);
    assert.equal((await taskRow(otherRun2)).status, 'RUNNING');

    // 9) DENY_ONLY 不终止：缺失 Grant 的受保护调用产生 DENY_ONLY Decision（LEASE 有效），不触发 Session/Lease/TaskRun 终止。
    const denyOnlyRequest = `acx-m3-denyonly-${suffix}`;
    const denyOnlyResp = await erpToolCall(runtime, ERP_TOOL, toolArgs, {
      actor: ACTOR,
      requestId: denyOnlyRequest,
      runtimeActor: runtimeActorForGrant(`agr.acx.m3.missing.${suffix}`, {
        tenantId: TENANT, sessionId: other.sessionId, taskId: otherRun2,
      }),
    });
    assert.equal(denyOnlyResp.result.isError, true);
    assert.equal(denyOnlyResp.result.structuredContent.error.details?.reasonCode, 'GRANT_NOT_FOUND');
    assert.equal(denyOnlyResp.result.structuredContent.error.details?.policyId, 'pol.grant.not_found.deny');
    const denyOnlyRows = await decisionRows(denyOnlyRequest);
    assert.equal(denyOnlyRows.length, 1);
    assert.equal(denyOnlyRows[0].decision, 'DENY');
    assert.equal(denyOnlyRows[0].policy_id, 'pol.grant.not_found.deny');
    const denyOnlyRunAction = await call('POST', `/api/v1/task-runs/${runOther}/authorization-decision`, {
      decisionId: denyOnlyRows[0].id,
    });
    assert.equal(denyOnlyRunAction.status, 200, JSON.stringify(denyOnlyRunAction.body));
    assert.equal(denyOnlyRunAction.body.applied, false);
    assert.equal(denyOnlyRunAction.body.action, 'DENY_ONLY');
    assert.equal((await sessionRow(other.sessionId)).status, 'READY');
    assert.equal((await leaseRow(other.leaseId)).status, 'ACTIVE');
    assert.equal(Number((await leaseRow(other.leaseId)).lease_generation), 2);
    assert.equal((await taskRow(runOther)).status, 'RUNNING');
    assert.equal((await taskRow(otherRun2)).status, 'RUNNING');

    t.diagnostic(`ACX-RUN-LEASE-M3-CHAIN ${JSON.stringify({
      grantId: world.grantId,
      grant: { before: { status: grantBefore.status, revocation_epoch: grantBefore.revocation_epoch, revision: grantBefore.revision }, after: { status: 'REVOKED', revocation_epoch: 3, revision: 2 } },
      cRevokeWritesNonCTables: false,
      assignment: { before: { state: assignmentBefore.state, accept_new_tasks: assignmentBefore.accept_new_tasks }, after: { state: assignmentAfter.state, accept_new_tasks: assignmentAfter.accept_new_tasks, observed_grant_status: assignmentAfter.observed_grant_status, observed_grant_epoch: 3 }, snapshotColumnsStable: true },
      protectedToolCalls: { executed: dataSource.calls[ERP_TOOL] ?? 0, expected: 1, afterRevokeDeniedWithoutExecution: true },
      decisions: { oldAllowId: allowDecision.id, oldAllowEpoch: 2, oldAllowActionAtB: oldAllowB.body.action, newDenyId: denyDecision.id, newDenyPolicyId: denyDecision.policy_id, newDenyEpoch: 3, newDenyPdpDecisionId: denyDecision.pdp_decision_id },
      session: { id: world.sessionId, before: 'READY', after: sessionAfter.status, revocationEpochBefore: 1, revocationEpochAfter: Number(sessionAfter.revocation_epoch) },
      lease: { id: world.leaseId, beforeStatus: 'ACTIVE', afterStatus: leaseAfter.status, generationBefore: 4, generationAfter: Number(leaseAfter.lease_generation), revocationEpochAfter: Number(leaseAfter.revocation_epoch) },
      binding: { id: bindingBefore[0]?.binding_id, status: bindingBefore[0]?.status, leaseGeneration: Number(bindingBefore[0]?.lease_generation) },
      taskRun: { id: runG, before: 'RUNNING', after: runGAfter.status, chain: runGAfter.termination?.chain, decisionId: runGAfter.termination?.decisionId, result: runGAfter.result, historyColumnsUnchanged: true },
      history: { releaseDigestUnchanged: true, artifactDigestUnchanged: true, otherGrantUnaffected: true },
      newTaskRunForRevokedGrant: { status: rejectedCreate.status, errorCode: codeOf(rejectedCreate.body), newRows: 0 },
      newTaskRunAfterTermination: { status: afterTerminateCreate.status, errorCode: codeOf(afterTerminateCreate.body), newRows: 0 },
      otherGrantNewTaskRun: { taskRunId: otherRun2, status: (await taskRow(otherRun2)).status },
      denyOnly: { decisionId: denyOnlyRows[0].id, action: denyOnlyRunAction.body.action, applied: denyOnlyRunAction.body.applied, sessionStatus: (await sessionRow(other.sessionId)).status, taskStatus: (await taskRow(runOther)).status },
    })}`);
  } finally {
    await runtime.close().catch(() => {});
  }
});
