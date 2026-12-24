// ACX-B-M3 A/C 独立 LAB（2026-12-24）。
// 隔离库 + 全量迁移至 migrations.mjs 末项（v82）+ AUTH_DISABLED=false。
// 真实 ERP 工具门 / PDP / PEP、真实 C revokeGrant、真实 B session-api、真实 RUN helper。
// 历史旧 DENY 行只用 recordToolDecision 种植（当前有效 Grant 下工具门不会产生 STOP DENY）；
// 新 DENY 一律来自下一次真实 tools/call。
// 不改产品代码。不构成 M3 / 生产准入。nonce / lease 签名体不写入证据。
//
// 用法：DATABASE_URL=postgres://... node --import tsx .tasks/in-progress/ACX-B-M3-A-C-LAB/lab.mjs

process.env.AUTH_DISABLED = 'false';
process.env.LEASE_ENFORCEMENT = 'enforce';
process.env.NODE_ENV = 'test';

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const requireFromGovernance = createRequire(fileURLToPath(new URL('../../../governance/package.json', import.meta.url)));
const Fastify = requireFromGovernance('fastify');
const pg = requireFromGovernance('pg');

const { Client, Pool } = pg;
const HERE = dirname(fileURLToPath(import.meta.url));
const GOV = fileURLToPath(new URL('../../../governance/', import.meta.url));
const RUNS = join(HERE, 'runs');

const {
  P005_DEFAULT_CAPABILITIES,
  P005_ERP_TOOL_POLICY,
  insertGrantRow,
  runtimeActorForGrant,
} = await import('../../../governance/test/gapc-p0-05-fixture.mjs');
const { seedAssembledTaskDefinitionFixture } = await import('../../../governance/test/task-definition-fixture.mjs');
const { registerFleetV1 } = await import('../../../governance/src/fleet-v1.ts');
const { registerTaskRunReview } = await import('../../../governance/src/task-run-review.ts');
const { registerAutomationDispatch } = await import('../../../governance/src/automation/dispatch.ts');
const { registerDeliverySessions } = await import('../../../governance/src/delivery/session-api.ts');
const { createGrantStopDecisionHook, consumeGrantDecisionForSession } = await import('../../../governance/src/delivery/session-grant-decision.ts');
const { applyGrantDecisionToTaskRun } = await import('../../../governance/src/task-run-revocation.ts');
const { revokeGrant } = await import('../../../governance/src/market/grant.ts');
const { recordToolDecision } = await import('../../../governance/src/tools/tool-invocation.ts');
const { evaluateGrantAuthority } = await import('../../../governance/src/grant-authority.ts');
const { createErpMcpRuntime, createErpMockDataSource, ERP_MOCK_FIXTURE_IDS } = await import('../../../governance/src/integrations/erp-index.ts');

const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';
const NODE_ID = 'node.acx.m3.ac';
const OTHER_NODE_ID = 'node.acx.m3.ac.other';
const INSTANCE_ID = 'dsh.acx.m3.ac';
const ROLE_ID = 'role.acx.m3.ac';
const ROLE_PACKAGE_ID = 'rp.acx.m3.ac';
const ARTIFACT_ID = 'ba.acx.m3.ac';
const RELEASE_ID = 'rel.acx.m3.ac';
const RELEASE_DIGEST = `sha256:${'b'.repeat(64)}`;
const SUBJECT_DIGEST = `sha256:${'1'.repeat(64)}`;
const SCOPE_DIGEST = `sha256:${'8'.repeat(64)}`;
const RESOURCE_ID = 'dshres.acx.m3.ac';
const ERP_TOOL = 'erp.query_work_order';
const ERP_ENV = { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test', ERP_REQUIRE_WRITE_APPROVAL: 'true' };
const ADMIN_AUTH = {
  userId: 'u.ac.admin',
  roles: ['admin', 'approver'],
  tenantIds: [TENANT],
  defaultTenantId: TENANT,
  serviceTenantId: TENANT,
};
const NODE_AUTH = { nodeId: NODE_ID, tenantId: TENANT };

const items = [];
let pool;
let app;

function record(id, title, status, evidence, error) {
  const row = { id, title, status, evidence: redact(evidence ?? {}), ...(error ? { error: String(error?.stack || error).slice(0, 2000) } : {}) };
  items.push(row);
  console.log(`${status} ${id} ${title}`);
  return row;
}

function redact(value) {
  if (value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(redact);
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (/nonce|token|secret|password|privateKey/i.test(key)) out[key] = '[redacted]';
    else out[key] = redact(child);
  }
  return out;
}

function codeOf(body) {
  return body?.error?.code ?? null;
}

function plain(value) {
  return value == null ? null : JSON.parse(JSON.stringify(value));
}

function snapshotState(row) {
  if (!row) return null;
  return {
    status: row.status ?? null,
    revocationEpoch: row.revocation_epoch == null ? null : Number(row.revocation_epoch),
    leaseGeneration: row.lease_generation == null ? null : Number(row.lease_generation),
    result: row.result ?? null,
    termination: row.termination ?? null,
  };
}

async function runMigrations(client) {
  const dbDir = join(GOV, 'db', '');
  const { migrations, ensureEaagpAppRole } = await import('../../../governance/db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(join(dbDir, file), 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
  return migrations.at(-1);
}

async function seedBase(client) {
  for (const nodeId of [NODE_ID, OTHER_NODE_ID]) {
    await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [nodeId, TENANT]);
  }
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`,
    [INSTANCE_ID, NODE_ID],
  );
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,$1,$2,'active')`, [ROLE_ID, TENANT]);
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies) VALUES ($1,$2,'1.0.0','{}'::jsonb,'{}'::jsonb)`,
    [ROLE_PACKAGE_ID, ROLE_ID],
  );
  await client.query(
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest) VALUES ($1,$2,'dsh','0.2.1-test',$3)`,
    [ARTIFACT_ID, ROLE_PACKAGE_ID, RELEASE_DIGEST],
  );
  await client.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,'APPROVED')`,
    [RELEASE_ID, ARTIFACT_ID, RELEASE_DIGEST],
  );
  for (const policy of [
    P005_ERP_TOOL_POLICY,
    { subject: 'node-operator', resource: 'erp-tool:*', action: 'erp.tool.invoke', data_scope: null, effect: 'allow' },
  ]) {
    await client.query(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,$4,$5)`,
      [policy.subject, policy.resource, policy.action, policy.data_scope, policy.effect],
    );
  }
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status,
        tenant_binding, node_public_key, attestation_digest, attested_at, attestation_expires_at,
        attestation_version, attestation_state)
     VALUES ($1,$2,$3,$4,'ACX-B-M3 A/C fixture','REGISTERED',$2,'key.ac.lab',$5,now() - interval '1 minute',
             now() + interval '1 hour',1,'VALID')`,
    [RESOURCE_ID, TENANT, NODE_ID, INSTANCE_ID, `sha256:${'c'.repeat(64)}`],
  );
}

async function seedGrant(client, { grantId, position, epoch = 1, revision = 1 }) {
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
  });
}

async function seedAssignment(client, { id, grantId, position, epoch = 1 }) {
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest,
        state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest,
        tenant_id, subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ($1,$2,$3,$4,$5,$6,'ready',true,true,$7,1,$8,$4,$6,$9,'ORG_POSITION',$10,$11,$12,'ACTIVE',$8)`,
    [id, INSTANCE_ID, ROLE_ID, RELEASE_ID, ARTIFACT_ID, RELEASE_DIGEST,
      grantId, epoch, TENANT, position, SUBJECT_DIGEST, SCOPE_DIGEST],
  );
}

async function seedSessionLease(client, {
  sessionId, leaseId, grantId, sessionStatus = 'READY', leaseStatus = 'ACTIVE', generation = 1, expiresAt = null,
}) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner',$4,NULL,$5,$6,'rm.ac.lab',$7,'{}'::jsonb,'{}'::jsonb,
        $8,$2,$9,'ACX-B-M3 A/C lab',$10,$11,'sm.ac.lab',$12,$13,1)`,
    [sessionId, TENANT, sessionStatus, grantId ? `pos.${grantId}` : 'pos.ac.lab', grantId, RELEASE_ID,
      `sha256:${'4'.repeat(64)}`, RESOURCE_ID, `sha256:${'5'.repeat(64)}`,
      `idem.${sessionId}`, `sha256:${'6'.repeat(64)}`, `sha256:${'7'.repeat(64)}`, leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,$7,1,300,now(),COALESCE($8::timestamptz, now() + interval '10 minutes'),now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$9)`,
    [leaseId, TENANT, sessionId, `sha256:${'7'.repeat(64)}`, RESOURCE_ID, `nonce-redacted-${sessionId.slice(-8)}`,
      leaseStatus, expiresAt, generation],
  );
}

function makeApp(poolInstance) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string' && raw.length) {
      req.auth = JSON.parse(raw);
      return;
    }
    req.auth = ADMIN_AUTH;
  });
  registerFleetV1(instance, poolInstance);
  registerTaskRunReview(instance, poolInstance);
  registerAutomationDispatch(instance, poolInstance);
  registerDeliverySessions(instance, poolInstance);
  return instance;
}

async function call(method, url, payload, target = app, headers) {
  const res = await target.inject({
    method,
    url,
    ...(headers ? { headers } : {}),
    ...(payload === undefined ? {} : { payload }),
  });
  let body = null;
  if (res.body) {
    try { body = JSON.parse(res.body); } catch { body = { raw: String(res.body).slice(0, 500) }; }
  }
  return { status: res.statusCode, body: redact(body) };
}

function authHeader(auth) {
  return { 'x-test-auth': JSON.stringify(auth) };
}

async function decisionRows(requestId) {
  const { rows } = await pool.query(
    `SELECT id, decision, reason,
            environment->>'grantId' AS grant_id,
            NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch,
            environment->>'grantStatus' AS grant_status,
            environment->>'policyId' AS policy_id,
            environment->>'pdpDecisionId' AS pdp_decision_id,
            environment->>'sessionId' AS session_id,
            environment->>'taskRunId' AS task_run_id
       FROM authorization_decisions WHERE request_id=$1 ORDER BY decided_at ASC, id ASC`,
    [requestId],
  );
  return rows;
}

async function sessionRow(id) {
  return (await pool.query('SELECT session_id, status, revocation_epoch, grant_id FROM market_session WHERE session_id=$1', [id])).rows[0];
}
async function leaseRow(id) {
  return (await pool.query('SELECT lease_id, status, lease_generation, revocation_epoch FROM market_lease WHERE lease_id=$1', [id])).rows[0];
}
async function taskRow(id) {
  return (await pool.query('SELECT * FROM task_run WHERE id=$1', [id])).rows[0];
}
async function counts() {
  const names = ['market_session', 'market_lease', 'task_run', 'task_run_lease_binding', 'runtime_assignments', 'authorization_decisions', 'market_grant'];
  const out = {};
  for (const name of names) out[name] = Number((await pool.query(`SELECT count(*)::int AS n FROM ${name}`)).rows[0].n);
  return out;
}

function toolRuntime(dataSource, { hook = true, db = pool } = {}) {
  return createErpMcpRuntime({
    db,
    dataSource,
    env: ERP_ENV,
    nodeEnv: 'test',
    ...(hook ? { onGrantStopDecision: createGrantStopDecisionHook(pool, { origin: 'erp-tool-gate' }) } : {}),
  });
}

function erpCall(runtime, args, context) {
  return runtime.server.handle(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: ERP_TOOL, arguments: args } },
    context,
  );
}

function actorFor(position, extra = {}) {
  return {
    subjectId: 'u.ac.operator',
    tenantId: TENANT,
    kind: 'human',
    roles: ['p005-operator'],
    orgPositionIds: [position],
    ...extra,
  };
}

async function world(client, key, { epoch = 1 } = {}) {
  const suffix = `${key}-${randomUUID().slice(0, 8)}`;
  const position = `pos.grant.${suffix}`;
  const ids = {
    grantId: `agr.ac.${suffix}`,
    assignmentId: `asg.ac.${suffix}`,
    sessionId: `ses.ac.${suffix}`,
    leaseId: `lease.ac.${suffix}`,
    runId: `run.ac.${suffix}`,
    position,
  };
  await seedGrant(client, { grantId: ids.grantId, position, epoch });
  await seedAssignment(client, { id: ids.assignmentId, grantId: ids.grantId, position, epoch });
  await seedSessionLease(client, { sessionId: ids.sessionId, leaseId: ids.leaseId, grantId: ids.grantId });
  const taskDef = await seedAssembledTaskDefinitionFixture(pool, {
    assignmentId: ids.assignmentId,
    taskDefinitionId: `td.ac.${suffix}`,
    versionLabel: 'v1',
  });
  ids.taskDef = taskDef;
  return ids;
}

async function startRun(ids) {
  const created = await call('POST', '/api/v1/task-runs', {
    id: ids.runId,
    assignmentId: ids.assignmentId,
    taskDefinitionVersionId: ids.taskDef,
    leaseId: ids.leaseId,
    marketSessionId: ids.sessionId,
    input: { prompt: ids.runId },
  });
  if (created.status !== 200) throw new Error(`create ${ids.runId} ${created.status} ${JSON.stringify(created.body)}`);
  const dispatched = await call('POST', `/api/v1/task-runs/${ids.runId}/dispatch`, {});
  if (dispatched.status !== 200) throw new Error(`dispatch ${dispatched.status} ${JSON.stringify(dispatched.body)}`);
  const started = await call('POST', `/api/v1/task-runs/${ids.runId}/start`, {}, app, authHeader(NODE_AUTH));
  if (started.status !== 200) throw new Error(`start ${started.status} ${JSON.stringify(started.body)}`);
  return { created: created.body?.status, started: started.body?.status };
}

function toolContext(ids, actor, requestId) {
  return {
    actor,
    requestId,
    runtimeActor: runtimeActorForGrant(ids.grantId, { tenantId: TENANT, sessionId: ids.sessionId, taskId: ids.runId }),
  };
}

async function plantDecision(ids, { effect, reasonCode, policyId, epoch, grantStatus, requestId }) {
  const row = await recordToolDecision(pool, {
    actor: { subjectId: 'u.ac.operator', tenantId: TENANT, kind: 'human', roles: ['p005-operator'] },
    toolName: ERP_TOOL,
    toolKind: 'read',
    action: 'erp.tool.invoke',
    resource: `erp-tool:${ERP_TOOL}`,
    effect,
    reasonCode,
    requestId,
    policyId,
    grantId: ids.grantId,
    revocationEpoch: epoch,
    grantStatus,
    grantRevision: epoch,
    policyVersion: 'pol_historical_fixture',
    policyDigest: null,
    sessionId: ids.sessionId,
    taskRunId: ids.runId,
  });
  return row.id;
}

function failingPool(pattern, message) {
  const reject = (text) => pattern.test(String(text));
  return {
    query: (text, values) => (reject(text) ? Promise.reject(new Error(message)) : pool.query(text, values)),
    connect: async () => {
      const real = await pool.connect();
      return {
        query: (text, values) => (reject(text) ? Promise.reject(new Error(message)) : real.query(text, values)),
        release: async () => {
          try { await real.query('ROLLBACK'); } catch { /* no open transaction */ }
          real.release();
        },
      };
    },
  };
}

async function catchStatus(fn) {
  try {
    const value = await fn();
    return { ok: true, value };
  } catch (error) {
    return {
      ok: false,
      status: error?.status ?? null,
      code: error?.code ?? null,
      reason: error?.details?.reason ?? null,
      message: String(error?.message ?? error).slice(0, 300),
    };
  }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required (throwaway postgres only)');
  if (process.env.AUTH_DISABLED !== 'false') throw new Error('AUTH_DISABLED must stay false');
  mkdirSync(RUNS, { recursive: true });
  const admin = new Client({ connectionString: databaseUrl });
  await admin.connect();
  const lastMigration = await runMigrations(admin);
  await seedBase(admin);
  await admin.end();
  pool = new Pool({ connectionString: databaseUrl, max: 8 });
  app = makeApp(pool);
  await app.ready();
  const toolArgs = { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED };
  const client = await pool.connect();

  try {
    const version = (await pool.query('SHOW server_version')).rows[0].server_version;
    const toolGrant = await pool.query(`SELECT to_regclass('public.tool_grant') AS rel`);
    record('ENV', '隔离库 / AUTH_DISABLED=false / 迁移', 'PASS', {
      serverVersion: version,
      lastMigration,
      authDisabled: process.env.AUTH_DISABLED,
      leaseEnforcement: process.env.LEASE_ENFORCEMENT,
      toolGrantRelation: toolGrant.rows[0].rel,
      tenants: [TENANT, OTHER_TENANT],
    });

    // ----- M1 -----
    try {
      const ids = await world(client, 'm1');
      await startRun(ids);
      const before = { session: snapshotState(await sessionRow(ids.sessionId)), lease: snapshotState(await leaseRow(ids.leaseId)), task: snapshotState(await taskRow(ids.runId)) };
      const dataSource = createErpMockDataSource();
      const runtime = toolRuntime(dataSource);
      const requestId = `ac-m1-${ids.grantId}`;
      const response = await erpCall(runtime, toolArgs, toolContext(ids, actorFor(ids.position), requestId));
      await runtime.close().catch(() => {});
      const decisions = await decisionRows(requestId);
      const after = { session: snapshotState(await sessionRow(ids.sessionId)), lease: snapshotState(await leaseRow(ids.leaseId)), task: snapshotState(await taskRow(ids.runId)) };
      const ok = response.result?.isError === false
        && decisions.length === 1
        && decisions[0].decision === 'PERMIT'
        && after.session.status === 'READY'
        && after.task.status === 'RUNNING'
        && (dataSource.calls[ERP_TOOL] ?? 0) === 1;
      record('M1', 'Active Grant 受保护工具 PERMIT，会话不终止', ok ? 'PASS' : 'FAIL', {
        ids, before, after,
        calls: dataSource.calls[ERP_TOOL] ?? 0,
        decision: decisions[0] ?? null,
        isError: response.result?.isError ?? null,
        adapterMode: response.result?.structuredContent?.adapterMode ?? null,
      });
    } catch (error) {
      record('M1', 'Active Grant 受保护工具 PERMIT，会话不终止', 'FAIL', {}, error);
    }

    // ----- M2 + M9 + M10 + 409 -----
    try {
      const ids = await world(client, 'm2');
      await startRun(ids);
      const dataSource = createErpMockDataSource();
      const runtime = toolRuntime(dataSource, { hook: false });
      const allowRequest = `ac-m2-allow-${ids.grantId}`;
      const allowResp = await erpCall(runtime, toolArgs, toolContext(ids, actorFor(ids.position), allowRequest));
      const allowDecision = (await decisionRows(allowRequest))[0];
      const releaseBefore = (await pool.query('SELECT id, content_digest, status FROM package_release WHERE id=$1', [RELEASE_ID])).rows[0];
      const artifactBefore = (await pool.query('SELECT id, content_digest FROM build_artifact WHERE id=$1', [ARTIFACT_ID])).rows[0];
      const taskHistoryBefore = plain(await taskRow(ids.runId));

      const staleWhileActiveId = await plantDecision(ids, {
        effect: 'DENY', reasonCode: 'GRANT_REVOKED', policyId: 'pol.grant.revoked.stop',
        epoch: 1, grantStatus: 'REVOKED', requestId: `ac-m2-stale-active-${ids.grantId}`,
      });
      const staleWhileActive = await call('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, { decisionId: staleWhileActiveId });
      const staleWhileActiveRun = await call('POST', `/api/v1/task-runs/${ids.runId}/authorization-decision`, { decisionId: staleWhileActiveId });

      const countsBeforeRevoke = await counts();
      const sessionBeforeRevoke = plain(await sessionRow(ids.sessionId));
      const leaseBeforeRevoke = plain(await leaseRow(ids.leaseId));
      const taskBeforeRevoke = plain(await taskRow(ids.runId));
      const revoked = await revokeGrant(pool, {
        principalId: 'u.ac.admin', tenantIds: 'ANY', requestId: `req-revoke-${ids.grantId}`, source: 'user',
      }, { tenantId: TENANT, grantId: ids.grantId, reason: 'ac lab revoke' });
      const countsAfterRevoke = await counts();
      const sessionAfterRevoke = plain(await sessionRow(ids.sessionId));
      const leaseAfterRevoke = plain(await leaseRow(ids.leaseId));
      const taskAfterRevoke = plain(await taskRow(ids.runId));
      const grantAfterRevoke = (await pool.query('SELECT status, revocation_epoch, revision FROM market_grant WHERE grant_id=$1', [ids.grantId])).rows[0];
      const cOnly = sessionAfterRevoke.status === 'READY'
        && leaseAfterRevoke.status === 'ACTIVE'
        && taskAfterRevoke.status === 'RUNNING'
        && countsAfterRevoke.market_session === countsBeforeRevoke.market_session
        && countsAfterRevoke.market_lease === countsBeforeRevoke.market_lease
        && countsAfterRevoke.task_run === countsBeforeRevoke.task_run
        && countsAfterRevoke.task_run_lease_binding === countsBeforeRevoke.task_run_lease_binding
        && countsAfterRevoke.runtime_assignments === countsBeforeRevoke.runtime_assignments
        && countsAfterRevoke.authorization_decisions === countsBeforeRevoke.authorization_decisions
        && grantAfterRevoke.status === 'REVOKED'
        && Number(grantAfterRevoke.revocation_epoch) === 2;

      const oldAllow = await call('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, { decisionId: allowDecision.id });
      const oldEpochId = await plantDecision(ids, {
        effect: 'DENY', reasonCode: 'GRANT_REVOKED', policyId: 'pol.grant.revoked.stop',
        epoch: 1, grantStatus: 'REVOKED', requestId: `ac-m2-old-epoch-${ids.grantId}`,
      });
      const oldEpoch = await call('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, { decisionId: oldEpochId });
      const oldEpochRun = await call('POST', `/api/v1/task-runs/${ids.runId}/authorization-decision`, { decisionId: oldEpochId });
      const mismatchId = await plantDecision(ids, {
        effect: 'DENY', reasonCode: 'GRANT_REVOKED', policyId: 'pol.grant.revoked.stop',
        epoch: 9, grantStatus: 'REVOKED', requestId: `ac-m2-epoch-mismatch-${ids.grantId}`,
      });
      const mismatch = await call('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, { decisionId: mismatchId });

      const hooked = toolRuntime(dataSource, { hook: true });
      const denyRequest = `ac-m2-deny-${ids.grantId}`;
      const denyResp = await erpCall(hooked, toolArgs, toolContext(ids, actorFor(ids.position), denyRequest));
      await hooked.close().catch(() => {});
      await runtime.close().catch(() => {});
      const denyDecision = (await decisionRows(denyRequest)).at(-1);
      const after = {
        session: snapshotState(await sessionRow(ids.sessionId)),
        lease: snapshotState(await leaseRow(ids.leaseId)),
        task: snapshotState(await taskRow(ids.runId)),
      };
      const releaseAfter = (await pool.query('SELECT id, content_digest, status FROM package_release WHERE id=$1', [RELEASE_ID])).rows[0];
      const artifactAfter = (await pool.query('SELECT id, content_digest FROM build_artifact WHERE id=$1', [ARTIFACT_ID])).rows[0];
      const denial = denyResp.result?.structuredContent?.error?.details ?? null;
      const m2ok = allowResp.result?.isError === false
        && allowDecision?.decision === 'PERMIT'
        && staleWhileActive.status === 409 && codeOf(staleWhileActive.body) === 'AUTHORIZATION_DECISION_STALE'
        && staleWhileActiveRun.status === 409 && codeOf(staleWhileActiveRun.body) === 'AUTHORIZATION_DECISION_STALE'
        && cOnly
        && oldAllow.status === 200 && oldAllow.body?.action === 'DECISION_NOT_DENY'
        && oldEpoch.status === 409 && codeOf(oldEpoch.body) === 'AUTHORIZATION_DECISION_EPOCH_STALE'
        && oldEpochRun.status === 409 && codeOf(oldEpochRun.body) === 'AUTHORIZATION_DECISION_EPOCH_STALE'
        && mismatch.status === 409 && codeOf(mismatch.body) === 'AUTHORIZATION_DECISION_EPOCH_MISMATCH'
        && denyResp.result?.isError === true
        && denial?.reasonCode === 'GRANT_REVOKED'
        && denial?.policyId === 'pol.grant.revoked.stop'
        && denyDecision?.decision === 'DENY'
        && denyDecision?.id !== allowDecision?.id
        && after.session.status === 'TERMINATED'
        && after.lease.status === 'REVOKED'
        && after.task.status === 'TERMINATION_REQUESTED'
        && (dataSource.calls[ERP_TOOL] ?? 0) === 1
        && JSON.stringify(releaseBefore) === JSON.stringify(releaseAfter)
        && JSON.stringify(artifactBefore) === JSON.stringify(artifactAfter)
        && taskHistoryBefore.artifact_digest === (await taskRow(ids.runId)).artifact_digest
        && taskHistoryBefore.assembly_digest === (await taskRow(ids.runId)).assembly_digest
        && taskHistoryBefore.result == null
        && after.task.result == null;
      record('M2', '撤权后新 DENY 终止；旧 ALLOW 不重放；旧 epoch/旧 DENY 409', m2ok ? 'PASS' : 'FAIL', {
        ids,
        allow: { decisionId: allowDecision?.id, effect: allowDecision?.decision, calls: 1 },
        staleWhileActive: { http: staleWhileActive.status, code: codeOf(staleWhileActive.body), runHttp: staleWhileActiveRun.status, runCode: codeOf(staleWhileActiveRun.body) },
        cRevoke: {
          idempotentReplay: revoked.idempotentReplay,
          grantStatus: revoked.grant?.status,
          epoch: revoked.grant?.revocationEpoch,
          sessionBefore: sessionBeforeRevoke.status,
          sessionAfterRevoke: sessionAfterRevoke.status,
          leaseAfterRevoke: leaseAfterRevoke.status,
          taskAfterRevoke: taskAfterRevoke.status,
          forbiddenCountsUnchanged: cOnly,
        },
        oldAllow: { http: oldAllow.status, action: oldAllow.body?.action },
        oldEpoch: { http: oldEpoch.status, code: codeOf(oldEpoch.body), runCode: codeOf(oldEpochRun.body) },
        epochMismatch: { http: mismatch.status, code: codeOf(mismatch.body) },
        newDeny: { decisionId: denyDecision?.id, reason: denyDecision?.reason, policyId: denyDecision?.policy_id, epoch: denyDecision?.revocation_epoch, calls: dataSource.calls[ERP_TOOL] ?? 0 },
        after,
      });
      record('M9', 'Release/Digest/TaskRun 历史列未改写', m2ok ? 'PASS' : 'FAIL', {
        releaseBefore, releaseAfter, artifactBefore, artifactAfter,
        taskDigestBefore: { artifact: taskHistoryBefore.artifact_digest, assembly: taskHistoryBefore.assembly_digest },
        taskResultBefore: taskHistoryBefore.result,
        taskResultAfter: after.task.result,
      });
      record('M10', 'PR-C 后 C 撤权不写 session/lease/task_run；终止由 B/RUN 完成', cOnly && after.session.status === 'TERMINATED' ? 'PASS' : 'FAIL', {
        grantId: ids.grantId,
        afterC: { session: sessionAfterRevoke.status, lease: leaseAfterRevoke.status, task: taskAfterRevoke.status, grant: grantAfterRevoke.status, epoch: Number(grantAfterRevoke.revocation_epoch) },
        afterB: after,
      });
    } catch (error) {
      record('M2', '撤权后新 DENY 终止；旧 ALLOW 不重放；旧 epoch/旧 DENY 409', 'FAIL', {}, error);
      record('M9', 'Release/Digest/TaskRun 历史列未改写', 'FAIL', {}, error);
      record('M10', 'PR-C 后 C 撤权不写 session/lease/task_run；终止由 B/RUN 完成', 'FAIL', {}, error);
    }

    // ----- M3 expired -----
    try {
      const ids = await world(client, 'm3');
      await startRun(ids);
      const dataSource = createErpMockDataSource();
      const runtime = toolRuntime(dataSource);
      await pool.query(`UPDATE market_grant SET expires_at = now() - interval '1 minute' WHERE grant_id=$1`, [ids.grantId]);
      const requestId = `ac-m3-expired-${ids.grantId}`;
      const response = await erpCall(runtime, toolArgs, toolContext(ids, actorFor(ids.position), requestId));
      await runtime.close().catch(() => {});
      const decision = (await decisionRows(requestId))[0];
      const after = { session: snapshotState(await sessionRow(ids.sessionId)), lease: snapshotState(await leaseRow(ids.leaseId)), task: snapshotState(await taskRow(ids.runId)) };
      const details = response.result?.structuredContent?.error?.details ?? null;
      const ok = response.result?.isError === true
        && details?.reasonCode === 'GRANT_EXPIRED'
        && details?.policyId === 'pol.grant.expired.stop'
        && decision?.decision === 'DENY'
        && after.session.status === 'TERMINATED'
        && after.lease.status === 'REVOKED'
        && after.task.status === 'TERMINATION_REQUESTED'
        && (dataSource.calls[ERP_TOOL] ?? 0) === 0;
      record('M3', 'Expired Grant 新 DENY GRANT_EXPIRED 同链终止', ok ? 'PASS' : 'FAIL', { ids, details, decision, after, calls: dataSource.calls[ERP_TOOL] ?? 0 });
    } catch (error) {
      record('M3', 'Expired Grant 新 DENY GRANT_EXPIRED 同链终止', 'FAIL', {}, error);
    }

    // ----- M4 -----
    try {
      const ids = await world(client, 'm4');
      await startRun(ids);
      const before = { session: snapshotState(await sessionRow(ids.sessionId)), lease: snapshotState(await leaseRow(ids.leaseId)), task: snapshotState(await taskRow(ids.runId)) };
      const dataSource = createErpMockDataSource();
      const runtime = toolRuntime(dataSource);
      const missing = `agr.ac.missing-${randomUUID().slice(0, 8)}`;
      const requestId = `ac-m4-missing-${ids.grantId}`;
      const response = await erpCall(runtime, toolArgs, {
        actor: actorFor(ids.position),
        requestId,
        runtimeActor: runtimeActorForGrant(missing, { tenantId: TENANT, sessionId: ids.sessionId, taskId: ids.runId }),
      });
      await runtime.close().catch(() => {});
      const decision = (await decisionRows(requestId))[0];
      const manual = await call('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, { decisionId: decision?.id });
      const after = { session: snapshotState(await sessionRow(ids.sessionId)), lease: snapshotState(await leaseRow(ids.leaseId)), task: snapshotState(await taskRow(ids.runId)) };
      const details = response.result?.structuredContent?.error?.details ?? null;
      const ok = details?.reasonCode === 'GRANT_NOT_FOUND'
        && details?.policyId === 'pol.grant.not_found.deny'
        && decision?.decision === 'DENY'
        && manual.body?.action === 'DENY_ONLY'
        && JSON.stringify(before) === JSON.stringify(after)
        && (dataSource.calls[ERP_TOOL] ?? 0) === 0;
      const tenantRequired = evaluateGrantAuthority(null, { expectedTenantId: null });
      record('M4', 'DENY_ONLY：GRANT_NOT_FOUND 不终止；GRANT_TENANT_REQUIRED 工具门不可构造', ok ? 'PASS' : 'FAIL', {
        ids, details, decisionId: decision?.id, manual: { http: manual.status, action: manual.body?.action }, before, after,
        calls: dataSource.calls[ERP_TOOL] ?? 0,
        grantTenantRequired: {
          toolGate: 'NOT RUN',
          reason: 'ERP actor.tenantId 在进入 PDP 前必填，工具门路径无法构造空租户',
          authorityFunction: { reasonCode: tenantRequired.reasonCode, policyId: tenantRequired.policyId },
        },
      });
    } catch (error) {
      record('M4', 'DENY_ONLY：GRANT_NOT_FOUND 不终止；GRANT_TENANT_REQUIRED 工具门不可构造', 'FAIL', {}, error);
    }

    // ----- M5 -----
    try {
      const ids = await world(client, 'm5');
      await startRun(ids);
      const before = snapshotState(await sessionRow(ids.sessionId));
      const dataSource = createErpMockDataSource();
      const runtime = toolRuntime(dataSource);
      const requestId = `ac-m5-mismatch-${ids.grantId}`;
      const response = await erpCall(runtime, toolArgs, toolContext(ids, {
        subjectId: OTHER_NODE_ID,
        tenantId: TENANT,
        kind: 'node',
        roles: ['node-operator'],
        orgPositionIds: ['pos.not-on-grant'],
      }, requestId));
      await runtime.close().catch(() => {});
      const decision = (await decisionRows(requestId))[0];
      const after = snapshotState(await sessionRow(ids.sessionId));
      const details = response.result?.structuredContent?.error?.details ?? null;
      const ok = details?.reasonCode === 'GRANT_SUBJECT_MISMATCH'
        && details?.policyId === 'pol.grant.subject_mismatch.deny'
        && decision?.decision === 'DENY'
        && after.status === 'READY'
        && before.status === 'READY'
        && (dataSource.calls[ERP_TOOL] ?? 0) === 0;
      record('M5', '179 同租户非 Grant 岗位节点 DENY_ONLY，会话保持 READY', ok ? 'PASS' : 'FAIL', {
        ids, details, decision, sessionBefore: before, sessionAfter: after, calls: dataSource.calls[ERP_TOOL] ?? 0,
        allowPolicy: 'node-operator erp-tool:* erp.tool.invoke allow',
      });
    } catch (error) {
      record('M5', '179 同租户非 Grant 岗位节点 DENY_ONLY，会话保持 READY', 'FAIL', {}, error);
    }

    // ----- M6 + M8 on a fresh revoked-but-not-consumed decision -----
    try {
      const ids = await world(client, 'm8');
      await startRun(ids);
      const dataSource = createErpMockDataSource();
      const runtime = toolRuntime(dataSource, { hook: false });
      const allowRequest = `ac-m8-allow-${ids.grantId}`;
      await erpCall(runtime, toolArgs, toolContext(ids, actorFor(ids.position), allowRequest));
      await revokeGrant(pool, {
        principalId: 'u.ac.admin', tenantIds: 'ANY', requestId: `req-m8-${ids.grantId}`, source: 'user',
      }, { tenantId: TENANT, grantId: ids.grantId, reason: 'ac lab m8 revoke' });
      const denyRequest = `ac-m8-deny-${ids.grantId}`;
      const denyResp = await erpCall(runtime, toolArgs, toolContext(ids, actorFor(ids.position), denyRequest));
      await runtime.close().catch(() => {});
      const denyDecision = (await decisionRows(denyRequest)).at(-1);
      const endpoint = `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`;
      const beforeNeg = snapshotState(await sessionRow(ids.sessionId));
      const unauth = await call('POST', endpoint, { decisionId: denyDecision.id }, app, authHeader({}));
      const noAction = await call('POST', endpoint, { decisionId: denyDecision.id }, app, authHeader({
        userId: 'u.nobody', roles: [], tenantIds: [TENANT], defaultTenantId: TENANT,
      }));
      const cross = await call('POST', endpoint, { decisionId: denyDecision.id }, app, authHeader({
        userId: 'u.tenant.b', roles: ['admin'], tenantIds: [OTHER_TENANT], defaultTenantId: OTHER_TENANT,
      }));
      const afterNeg = snapshotState(await sessionRow(ids.sessionId));
      const m6ok = unauth.status === 401 && codeOf(unauth.body) === 'AUTHENTICATION_REQUIRED'
        && noAction.status === 403 && codeOf(noAction.body) === 'AUTHZ_DENIED'
        && cross.status === 404 && codeOf(cross.body) === 'SESSION_NOT_FOUND'
        && afterNeg.status === 'READY'
        && beforeNeg.status === 'READY'
        && denyResp.result?.isError === true
        && (dataSource.calls[ERP_TOOL] ?? 0) === 1;
      record('M6', '跨租户/未认证/无权限 401/403/404，不终止，Decision 保留', m6ok ? 'PASS' : 'FAIL', {
        ids,
        decisionId: denyDecision?.id,
        unauthenticated: { http: unauth.status, code: codeOf(unauth.body) },
        noPermission: { http: noAction.status, code: codeOf(noAction.body) },
        crossTenant: { http: cross.status, code: codeOf(cross.body) },
        sessionAfter: afterNeg.status,
        calls: dataSource.calls[ERP_TOOL] ?? 0,
      });

      const before503 = {
        session: snapshotState(await sessionRow(ids.sessionId)),
        lease: snapshotState(await leaseRow(ids.leaseId)),
        task: snapshotState(await taskRow(ids.runId)),
      };
      const decisionDown = await catchStatus(() => consumeGrantDecisionForSession(failingPool(/authorization_decisions/i, 'decision store down'), {
        decisionId: denyDecision.id, sessionId: ids.sessionId, tenantId: TENANT, origin: 'ac-lab',
      }));
      const grantDown = await catchStatus(() => consumeGrantDecisionForSession(failingPool(/FROM\s+market_grant/i, 'grant store down'), {
        decisionId: denyDecision.id, sessionId: ids.sessionId, tenantId: TENANT, origin: 'ac-lab',
      }));
      const runGrantDown = await catchStatus(() => applyGrantDecisionToTaskRun(failingPool(/FROM\s+market_grant/i, 'grant store down'), {
        decisionId: denyDecision.id, taskRunId: ids.runId, tenantId: TENANT,
      }));
      const after503 = {
        session: snapshotState(await sessionRow(ids.sessionId)),
        lease: snapshotState(await leaseRow(ids.leaseId)),
        task: snapshotState(await taskRow(ids.runId)),
      };
      let failRunWrite = true;
      const flaky = {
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
      const flakyApp = makeApp(flaky);
      await flakyApp.ready();
      const failedSubmit = await call('POST', endpoint, { decisionId: denyDecision.id }, flakyApp);
      const auditsFailed = (await pool.query(
        `SELECT data_scope FROM authz_log WHERE action='mkt.session.terminate' AND data_scope LIKE $1`,
        [`%${denyDecision.id}%SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED%`],
      )).rows.length;
      const auditEvent = (await pool.query(
        `SELECT (data_scope::jsonb)->>'event' AS event FROM authz_log
          WHERE action='mkt.session.terminate' AND left(btrim(data_scope),1)='{'
            AND (data_scope::jsonb)->>'decisionId'=$1
            AND (data_scope::jsonb)->>'event'='SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED'`,
        [denyDecision.id],
      )).rows;
      failRunWrite = false;
      const retried = await call('POST', endpoint, { decisionId: denyDecision.id }, flakyApp);
      await flakyApp.close().catch(() => {});
      const afterRetry = {
        session: snapshotState(await sessionRow(ids.sessionId)),
        lease: snapshotState(await leaseRow(ids.leaseId)),
        task: snapshotState(await taskRow(ids.runId)),
      };
      const m8ok = decisionDown.status === 503 && decisionDown.code === 'AUTHORIZATION_DECISION_UNAVAILABLE'
        && grantDown.status === 503 && grantDown.code === 'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE'
        && runGrantDown.status === 503 && runGrantDown.code === 'AUTHORIZATION_DECISION_UNAVAILABLE' && runGrantDown.reason === 'GRANT_STORE_UNAVAILABLE'
        && after503.session.status === 'READY' && after503.task.status === 'RUNNING'
        && failedSubmit.status === 502 && codeOf(failedSubmit.body) === 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED'
        && failedSubmit.body?.error?.details?.retryable === true
        && auditEvent.length === 1
        && retried.status === 200
        && afterRetry.session.status === 'TERMINATED'
        && afterRetry.task.status === 'TERMINATION_REQUESTED';
      record('M8', '503/502 映射可构造项', m8ok ? 'PASS' : 'FAIL', {
        ids,
        decisionId: denyDecision?.id,
        before503,
        decisionStore: decisionDown,
        bGrantStore: grantDown,
        runGrantStore: runGrantDown,
        afterUnavailable: after503,
        runSubmitFailed: { http: failedSubmit.status, code: codeOf(failedSubmit.body), retryable: failedSubmit.body?.error?.details?.retryable ?? null, auditEvents: auditEvent.map((row) => row.event), looseAuditHits: auditsFailed },
        retry: { http: retried.status, action: retried.body?.action ?? null },
        afterRetry,
        notRun: ['真实 RIT/QMS MySQL/ERP DB HTTP 故障注入不在本窗口'],
      });
    } catch (error) {
      record('M6', '跨租户/未认证/无权限 401/403/404，不终止，Decision 保留', 'FAIL', {}, error);
      record('M8', '503/502 映射可构造项', 'FAIL', {}, error);
    }

    // ----- M7 -----
    try {
      const ids = await world(client, 'm7');
      await startRun(ids);
      const dataSource = createErpMockDataSource();
      const runtime = toolRuntime(dataSource, { hook: false });
      const allowRequest = `ac-m7-allow-${ids.grantId}`;
      const allowResp = await erpCall(runtime, toolArgs, toolContext(ids, actorFor(ids.position), allowRequest));
      const allowDecision = (await decisionRows(allowRequest))[0];
      const downDb = failingPool(/FROM\s+market_grant/i, 'market_grant store down');
      const downRuntime = toolRuntime(dataSource, { hook: false, db: downDb });
      const downRequest = `ac-m7-down-${ids.grantId}`;
      const down = await erpCall(downRuntime, toolArgs, toolContext(ids, actorFor(ids.position), downRequest));
      await downRuntime.close().catch(() => {});
      await runtime.close().catch(() => {});
      const downDecision = (await decisionRows(downRequest))[0];
      const callsAfterDown = dataSource.calls[ERP_TOOL] ?? 0;
      const noDecision = await call('POST', `/api/v1/task-runs/${ids.runId}/authorization-decision`, {});
      const oldAllow = await call('POST', `/api/v1/task-runs/${ids.runId}/authorization-decision`, { decisionId: allowDecision.id });
      const stillRunning = (await taskRow(ids.runId)).status;

      const negatives = [];
      const cases = [
        { key: 'expired', leaseStatus: 'ACTIVE', generation: 1, expiresAt: new Date(Date.now() - 60_000), expected: 'LEASE_EXPIRED' },
        { key: 'revoked', leaseStatus: 'REVOKED', generation: 1, expected: 'LEASE_NOT_ACTIVE' },
        { key: 'stale', leaseStatus: 'ACTIVE', generation: 5, expected: 'LEASE_GENERATION_STALE', bump: true },
        { key: 'nobinding', leaseStatus: 'ACTIVE', generation: 1, expected: 'TASK_LEASE_BINDING_REQUIRED', release: true },
      ];
      for (const item of cases) {
        const sessionId = `${ids.sessionId}.${item.key}`;
        const leaseId = `${ids.leaseId}.${item.key}`;
        const runId = `${ids.runId}.${item.key}`;
        await seedSessionLease(client, { sessionId, leaseId, grantId: ids.grantId, leaseStatus: item.leaseStatus, generation: item.generation, expiresAt: item.expiresAt ?? null });
        const before = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);
        const created = await call('POST', '/api/v1/task-runs', {
          id: runId, assignmentId: ids.assignmentId, taskDefinitionVersionId: ids.taskDef,
          leaseId, marketSessionId: sessionId, input: { prompt: item.key },
        });
        const dispatched = await call('POST', `/api/v1/task-runs/${runId}/dispatch`, {});
        if (item.bump) await pool.query('UPDATE market_lease SET lease_generation=lease_generation+1 WHERE lease_id=$1', [leaseId]);
        if (item.release) {
          await pool.query(`UPDATE task_run_lease_binding SET status='RELEASED', released_at=now(), release_reason='TASK_TERMINATED' WHERE task_run_id=$1`, [runId]);
        }
        const started = await call('POST', `/api/v1/task-runs/${runId}/start`, {}, app, authHeader(NODE_AUTH));
        const row = await taskRow(runId);
        negatives.push({
          key: item.key, expected: item.expected, create: created.status, dispatch: dispatched.status,
          start: started.status, code: codeOf(started.body), taskStatus: row?.status ?? null,
          newRows: Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n) - before,
        });
      }
      const completionSession = `${ids.sessionId}.complete`;
      const completionLease = `${ids.leaseId}.complete`;
      const completionRun = `${ids.runId}.complete`;
      await seedSessionLease(client, { sessionId: completionSession, leaseId: completionLease, grantId: ids.grantId, generation: 2 });
      await call('POST', '/api/v1/task-runs', {
        id: completionRun, assignmentId: ids.assignmentId, taskDefinitionVersionId: ids.taskDef,
        leaseId: completionLease, marketSessionId: completionSession, input: { prompt: 'complete' },
      });
      await call('POST', `/api/v1/task-runs/${completionRun}/dispatch`, {});
      await call('POST', `/api/v1/task-runs/${completionRun}/start`, {}, app, authHeader(NODE_AUTH));
      await pool.query('UPDATE market_lease SET lease_generation=lease_generation+1 WHERE lease_id=$1', [completionLease]);
      const late = await call('POST', `/api/v1/task-runs/${completionRun}/complete`, { result: { business: 'must-not-land' } }, app, authHeader(NODE_AUTH));
      const lateRow = await taskRow(completionRun);
      await pool.query(`UPDATE market_session SET status='TERMINATED' WHERE session_id=$1`, [`${ids.sessionId}.expired`]);
      const beforeRejected = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);
      const beforeBindings = Number((await pool.query('SELECT count(*)::int AS n FROM task_run_lease_binding')).rows[0].n);
      const rejected = await call('POST', '/api/v1/task-runs', {
        id: `${ids.runId}.after`, assignmentId: ids.assignmentId, taskDefinitionVersionId: ids.taskDef,
        leaseId: `${ids.leaseId}.expired`, marketSessionId: `${ids.sessionId}.expired`, input: { prompt: 'after' },
      });
      const afterRejected = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);
      const afterBindings = Number((await pool.query('SELECT count(*)::int AS n FROM task_run_lease_binding')).rows[0].n);
      const downDetails = down.result?.structuredContent?.error?.details ?? null;
      const negOk = negatives.every((item) => item.start === 409 && item.code === item.expected && item.taskStatus === 'DISPATCHING');
      const ok = allowResp.result?.isError === false
        && down.result?.isError === true
        && downDetails?.reasonCode === 'AUTHORIZATION_UNAVAILABLE'
        && callsAfterDown === 1
        && downDecision?.decision === 'DENY'
        && noDecision.status === 400 && codeOf(noDecision.body) === 'AUTHORIZATION_DECISION_REQUIRED'
        && oldAllow.body?.action === 'DECISION_NOT_DENY'
        && stillRunning === 'RUNNING'
        && negOk
        && late.status === 409 && codeOf(late.body) === 'LEASE_GENERATION_STALE'
        && lateRow.status === 'RUNNING' && lateRow.result == null
        && rejected.status === 409 && codeOf(rejected.body) === 'SESSION_TERMINATED'
        && afterRejected === beforeRejected
        && afterBindings === beforeBindings;
      record('M7', 'Lease≠Decision：无新 Decision 不执行；Lease 失效不进 RUNNING', ok ? 'PASS' : 'FAIL', {
        ids,
        allowDecisionId: allowDecision?.id,
        pdpDown: { reasonCode: downDetails?.reasonCode, decisionId: downDecision?.id, calls: callsAfterDown },
        noDecision: { http: noDecision.status, code: codeOf(noDecision.body) },
        oldAllow: { http: oldAllow.status, action: oldAllow.body?.action },
        taskStill: stillRunning,
        negatives,
        lateComplete: { http: late.status, code: codeOf(late.body), status: lateRow.status, result: lateRow.result },
        newAfterTerminated: { http: rejected.status, code: codeOf(rejected.body), taskRunDelta: afterRejected - beforeRejected, bindingDelta: afterBindings - beforeBindings },
      });
    } catch (error) {
      record('M7', 'Lease≠Decision：无新 Decision 不执行；Lease 失效不进 RUNNING', 'FAIL', {}, error);
    }

    record('TOOLGRANT', '字面 ToolGrant（tool_grant / TOOL_GRANT_INVALID）撤权', 'NOT RUN', {
      reason: 'public.tool_grant 不存在；ADR-0010 目标态无签发/撤销端点。真实 RIT/节点不在本窗口。未用 mock 冒充。Market Grant 撤权链见 M2/M8/M10。',
      relation: (await pool.query(`SELECT to_regclass('public.tool_grant') AS rel`)).rows[0].rel,
    });
    record('QMS', '真实 QMS MySQL / DB HTTP 工具门', 'NOT RUN', {
      reason: '本窗口没有受控 QMS/ERP 外部库。ERP 路径使用 mock adapter（输出带 adapterMode=mock），只证明治理门，不证明外部系统。',
    });
  } finally {
    client.release();
    await app.close().catch(() => {});
    await pool.end().catch(() => {});
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    base: '01a6461cd525ec5e27e373db3a6f5f3feb7ac4c1',
    authDisabled: 'false',
    counts: items.reduce((acc, item) => { acc[item.status] = (acc[item.status] ?? 0) + 1; return acc; }, {}),
    items,
  };
  writeFileSync(join(RUNS, 'results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  const lines = ['| id | status | title |', '|---|---|---|', ...items.map((item) => `| ${item.id} | ${item.status} | ${item.title.replace(/\|/g, '/')} |`)];
  writeFileSync(join(RUNS, 'matrix.md'), `${lines.join('\n')}\n`);
  console.log(JSON.stringify(summary.counts));
  if (items.some((item) => item.status === 'FAIL')) process.exitCode = 1;
}

await main();
