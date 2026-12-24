// GAPC-P0-07 C 侧：`market/grant.ts` `revokeGrant` 只写 C 授权状态 + 移除旧 session/lease/task_run 级联。
//
// 隔离库：默认 embedded PostgreSQL（动态端口、独立数据目录、全量真实迁移）；可用
// `GAPC_P0_07_C_PG_URL` 指向一次性外部 PG（本机无 Docker/PG16 时 NOT RUN）。
// 真实性边界：
//   - 真实迁移、真实 `market_grant`/`market_subscription`/`market_session`/`market_lease`/`task_run`/
//     `task_run_lease_binding` 表、真实 `revokeGrant`（C）、真实 B 手工消费入口 + RUN helper；
//   - 写表审计用测试库触发器（AFTER INSERT/UPDATE/DELETE on 非 C 表）记录任何写入，不属于产品迁移；
//   - Decision 由 `recordToolDecision` 写入真实 `authorization_decisions` 行（模拟 PEP/PDP 产生的
//     旧 ALLOW / 新 STOP DENY / DENY_ONLY 证据；不冒充真实 RIT 签名或外部模型）。
//   - 不构成生产验收、不构成 M3/准入。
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
import { revokeGrant } from '../src/market/grant.ts';
import { recordToolDecision } from '../src/tools/tool-invocation.ts';
import { P005_DEFAULT_CAPABILITIES, insertGrantRow } from './gapc-p0-05-fixture.mjs';
import { seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapc_p007_c_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_07_C_PGDATA_DIR
  || join(HERE, '..', '..', `.pgdata-test-gapc-p0-07-c-${process.pid}-${randomUUID().slice(0, 8)}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousLeaseEnforcement = process.env.LEASE_ENFORCEMENT;

const TENANT = 'tenant-gapc-p007c';
const OTHER_TENANT = 'tenant-gapc-p007c-other';
const NODE_ID = 'node.gapc.p007c';
const INSTANCE_ID = 'dsh.gapc.p007c';
const ROLE_ID = 'role.p007c';
const ROLE_PACKAGE_ID = 'rp.p007c';
const ARTIFACT_ID = 'ba.p007c';
const RELEASE_ID = 'rel.p007c';
const RELEASE_DIGEST = `sha256:${'b'.repeat(64)}`;
const SUBJECT_DIGEST = `sha256:${'1'.repeat(64)}`;
const SCOPE_DIGEST = `sha256:${'8'.repeat(64)}`;
const RESOURCE_ID = 'dshres.p007c';
const ERP_TOOL = 'erp.query_work_order';
const FORBIDDEN_TABLES = [
  'market_session',
  'market_lease',
  'task_run',
  'task_run_lease_binding',
  'runtime_assignments',
  'authorization_decisions',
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

async function installWriteAuditTriggers(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS test_c_write_audit (
      seq BIGSERIAL PRIMARY KEY,
      table_name TEXT NOT NULL,
      op TEXT NOT NULL,
      at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    )`);
  await client.query(`
    CREATE OR REPLACE FUNCTION test_c_record_table_write() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO test_c_write_audit(table_name, op) VALUES (TG_TABLE_NAME, TG_OP);
      RETURN COALESCE(NEW, OLD);
    END;
    $$`);
  for (const table of FORBIDDEN_TABLES) {
    await client.query(`DROP TRIGGER IF EXISTS trg_test_c_write_audit ON ${table}`);
    await client.query(
      `CREATE TRIGGER trg_test_c_write_audit
         AFTER INSERT OR UPDATE OR DELETE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION test_c_record_table_write()`,
    );
  }
}

async function clearWriteAudit() {
  await pool.query('TRUNCATE test_c_write_audit');
}

async function writeAuditRows() {
  return (await pool.query('SELECT seq, table_name, op, at FROM test_c_write_audit ORDER BY seq')).rows;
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
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ('p005-operator','erp-tool:*','erp.tool.invoke',NULL,'allow')`,
  );
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status,
        tenant_binding, node_public_key, attestation_digest, attested_at, attestation_expires_at,
        attestation_version, attestation_state)
     VALUES ($1,$2,$3,$4,'P0-07 C fixture','REGISTERED',$2,'key.p007c',$5,now() - interval '1 minute',
             now() + interval '1 hour',1,'VALID')`,
    [RESOURCE_ID, TENANT, NODE_ID, INSTANCE_ID, `sha256:${'c'.repeat(64)}`],
  );
}

async function seedGrant(client, {
  grantId,
  position,
  epoch = 1,
  revision = 1,
  tenantId = TENANT,
  subjectOrgPositionIds = null,
  overrides = {},
}) {
  return insertGrantRow(client, {
    grant_id: grantId,
    tenant_id: tenantId,
    status: 'ACTIVE',
    subject_type: 'ORG_POSITION',
    subject_json: { orgPositionIds: subjectOrgPositionIds ?? [position] },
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
  generation = 1,
  resourceId = RESOURCE_ID,
}) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.p007c',NULL,$4,$5,'rm.p007c',$6,'{}'::jsonb,'{}'::jsonb,
        $7,$2,$8,'P0-07 C fixture',$9,$10,'sm.p007c',$11,$12,1)`,
    [sessionId, tenantId, status, grantId, RELEASE_ID, `sha256:${'4'.repeat(64)}`,
      resourceId, `sha256:${'5'.repeat(64)}`, `idem.${sessionId}`, `sha256:${'6'.repeat(64)}`,
      `sha256:${'7'.repeat(64)}`, leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,$7,1,300,now(),now() + interval '10 minutes',now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$8)`,
    [leaseId, tenantId, sessionId, `sha256:${'7'.repeat(64)}`, resourceId, `nonce.${sessionId}`,
      status === 'READY' ? 'ACTIVE' : status, generation],
  );
}

async function seedSubscription(client, { subscriptionId, grantId, position, tenantId = TENANT, status = 'ACTIVE' }) {
  await client.query(
    `INSERT INTO market_subscription
       (subscription_id, tenant_id, status, listing_id, revision_no, revision_digest, subject_json, subject_digest,
        grant_id, effective_at, expires_at, requested_by, idempotency_key, create_request_digest, revision)
     VALUES ($1,$2,$3,'lst.p007c','1',$4,$5::jsonb,$6,$7,now() - interval '1 hour', now() + interval '1 hour',
             '{}'::jsonb,$8,$9,1)`,
    [subscriptionId, tenantId, status, `sha256:${'9'.repeat(64)}`,
      JSON.stringify({ orgPositionIds: [position] }), SUBJECT_DIGEST,
      grantId, `idem.${subscriptionId}`, `sha256:${'a'.repeat(64)}`],
  );
}

async function taskDefinitionFor(assignmentId, suffix) {
  return seedAssembledTaskDefinitionFixture(pool, {
    assignmentId,
    taskDefinitionId: `td.p007c.${suffix}`,
    versionLabel: 'v1',
  });
}

async function seedScenario(client, { suffix, epoch = 1, revision = 1, subjectOrgPositionIds = null }) {
  const grantId = `agr.p007c.${suffix}`;
  const asgId = `asg.p007c.${suffix}`;
  const sesId = `ses.p007c.${suffix}`;
  const leaseId = `lease.p007c.${suffix}`;
  const runId = `run.p007c.${suffix}`;
  const position = `pos.p007c.${suffix}`;
  await seedGrant(client, {
    grantId,
    position,
    epoch,
    revision,
    subjectOrgPositionIds: subjectOrgPositionIds ?? [position],
  });
  await seedAssignment(client, { id: asgId, grantId, position, epoch });
  await seedSessionLease(client, { sessionId: sesId, leaseId, grantId });
  const taskDef = await taskDefinitionFor(asgId, suffix);
  return { grantId, asgId, sesId, leaseId, runId, position, taskDef };
}

function makeApp(poolInstance) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    req.auth = {
      userId: 'u.p007c',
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

async function call(method, url, payload, target = app) {
  const res = await target.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  const text = res.body;
  return { status: res.statusCode, body: text ? JSON.parse(text) : null };
}

function codeOf(error) {
  return error?.code ?? null;
}

function statusOf(error) {
  return error?.status ?? null;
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

async function tableCounts() {
  const out = {};
  for (const table of FORBIDDEN_TABLES) {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${table}`);
    out[table] = rows[0].n;
  }
  return out;
}

async function rowOf(table, keyColumn, keyValue) {
  const { rows } = await pool.query(`SELECT * FROM ${table} WHERE ${keyColumn}=$1`, [keyValue]);
  return rows[0] ? plain(rows[0]) : null;
}

async function outboxRevokedRows(grantId) {
  const { rows } = await pool.query(
    "SELECT * FROM outbox_events WHERE aggregate_type='market_grant' AND aggregate_id=$1 AND event_type='market.grant.revoked.v1' ORDER BY id",
    [grantId],
  );
  return rows;
}

async function revokeAuditRows(grantId) {
  const { rows } = await pool.query(
    `SELECT id, user_id, resource, action, data_scope, allowed FROM authz_log
      WHERE action='mkt.grant.revoke' AND resource=$1 ORDER BY id`,
    [`market:grant:${grantId}`],
  );
  return rows.map((row) => ({
    ...row,
    scope: typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope,
  }));
}

async function createRunningRun(id, assignmentId, taskDef, sessionId, leaseId) {
  const created = await call('POST', '/api/v1/task-runs', {
    id,
    assignmentId,
    taskDefinitionVersionId: taskDef,
    leaseId,
    marketSessionId: sessionId,
    input: { prompt: `p007c ${id}` },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const dispatched = await call('POST', `/api/v1/task-runs/${id}/dispatch`, {});
  assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
  const started = await call('POST', `/api/v1/task-runs/${id}/start`, {});
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.status, 'RUNNING');
}

function revokeCtx(actor = 'u.c.revoker') {
  return {
    principalId: actor,
    tenantIds: 'ANY',
    requestId: `req-c-${randomUUID()}`,
    source: 'user',
  };
}

function recordDecision(overrides = {}) {
  return recordToolDecision(pool, {
    actor: { subjectId: 'u.p007c', tenantId: TENANT, kind: 'human', roles: [] },
    toolName: ERP_TOOL,
    toolKind: 'read',
    action: 'erp.tool.invoke',
    resource: `erp-tool:${ERP_TOOL}`,
    effect: 'DENY',
    reasonCode: 'GRANT_REVOKED',
    requestId: `p007c-decision-${randomUUID()}`,
    policyId: 'pol.grant.revoked.stop',
    grantId: 'agr.p007c.placeholder',
    revocationEpoch: 2,
    grantStatus: 'REVOKED',
    grantRevision: 2,
    policyVersion: 'pol_fixture',
    policyDigest: null,
    ...overrides,
  });
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  const externalUrl = process.env.GAPC_P0_07_C_PG_URL;
  if (externalUrl) {
    const client = new Client({ connectionString: externalUrl });
    await client.connect();
    await runMigrations(client);
    await seedBaseWorld(client);
    await installWriteAuditTriggers(client);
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
    await installWriteAuditTriggers(client);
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
  if (!process.env.GAPC_P0_07_C_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

// ============================ 1. 只写 C 表 ============================

test('C revoke transaction writes only C authority tables: zero market_session/market_lease/task_run/task_run_lease_binding/runtime_assignments/authorization_decisions writes', async (t) => {
  const suffix = `only-c-${randomUUID().slice(0, 8)}`;
  const client = await pool.connect();
  try {
    const world = await seedScenario(client, { suffix, epoch: 3, revision: 5 });
    const subId = `sub.p007c.${suffix}`;
    await seedSubscription(client, { subscriptionId: subId, grantId: world.grantId, position: world.position });
    await createRunningRun(world.runId, world.asgId, world.taskDef, world.sesId, world.leaseId);

    const sessionBefore = await rowOf('market_session', 'session_id', world.sesId);
    const leaseBefore = await rowOf('market_lease', 'lease_id', world.leaseId);
    const runBefore = await rowOf('task_run', 'id', world.runId);
    const bindingsBefore = plain((await pool.query(
      'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY binding_id',
      [world.runId],
    )).rows);
    const assignmentBefore = await rowOf('runtime_assignments', 'id', world.asgId);
    const decisionsBefore = plain((await pool.query(
      'SELECT * FROM authorization_decisions ORDER BY id',
    )).rows);
    const countsBefore = await tableCounts();
    const subBefore = await rowOf('market_subscription', 'subscription_id', subId);
    assert.equal(subBefore.status, 'ACTIVE');

    await clearWriteAudit();
    const result = await revokeGrant(pool, revokeCtx('u.c.writer'), {
      tenantId: TENANT,
      grantId: world.grantId,
      reason: 'p007c only C tables',
    });

    // 1) C 撤权结果：Grant CAS + epoch + revision。
    assert.equal(result.idempotentReplay, false);
    assert.equal(result.grant.status, 'REVOKED');
    assert.equal(result.grant.revocationEpoch, 4);
    assert.equal(result.grant.revision, 6);
    const grantRow = await rowOf('market_grant', 'grant_id', world.grantId);
    assert.equal(grantRow.status, 'REVOKED');
    assert.equal(grantRow.revocation_epoch, 4);
    assert.equal(grantRow.revision, 6);
    assert.equal(grantRow.revoked_by, 'u.c.writer');
    assert.ok(grantRow.revoked_at);

    // 2) 写表审计：撤权事务对非 C 表零写入。
    const writes = await writeAuditRows();
    assert.deepEqual(writes, [], `C revoke must not write non-C tables: ${JSON.stringify(writes)}`);

    // 3) 非 C 表行数与内容逐项保持不变（历史 TaskRun/Lease/Session/Assignment/Decision 不改写/不终止）。
    assert.deepEqual(await tableCounts(), countsBefore);
    assert.deepEqual(await rowOf('market_session', 'session_id', world.sesId), sessionBefore);
    assert.deepEqual(await rowOf('market_lease', 'lease_id', world.leaseId), leaseBefore);
    assert.equal((await rowOf('market_session', 'session_id', world.sesId)).status, 'READY');
    assert.equal((await rowOf('market_lease', 'lease_id', world.leaseId)).status, 'ACTIVE');
    assert.deepEqual(await rowOf('task_run', 'id', world.runId), runBefore);
    assert.equal((await rowOf('task_run', 'id', world.runId)).status, 'RUNNING');
    assert.deepEqual(plain((await pool.query(
      'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY binding_id',
      [world.runId],
    )).rows), bindingsBefore);
    assert.deepEqual(await rowOf('runtime_assignments', 'id', world.asgId), assignmentBefore);
    assert.deepEqual(plain((await pool.query('SELECT * FROM authorization_decisions ORDER BY id')).rows), decisionsBefore);

    // 4) C 自有授权投影 market_subscription 同事务更新（P1-6 / 契约 §2.5）。
    const subAfter = await rowOf('market_subscription', 'subscription_id', subId);
    assert.equal(subAfter.status, 'REVOKED');
    assert.equal(Number(subAfter.revision), 2);
    assert.equal(subAfter.revoked_by, 'u.c.writer');
    assert.match(subAfter.revoke_reason, /^GRANT_REVOKED: p007c only C tables$/);
    assert.ok(subAfter.revoked_at);

    // 5) 审计 + outbox 与 Grant 变更同事务。
    const audits = await revokeAuditRows(world.grantId);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].allowed, true);
    assert.equal(audits[0].user_id, 'u.c.writer');
    assert.equal(audits[0].scope.dataScope.revocationEpoch, 4);
    assert.equal(audits[0].scope.dataScope.cascadeRemoved, true);
    assert.deepEqual(audits[0].scope.dataScope.revokedSubscriptions, [subId]);
    const outbox = await outboxRevokedRows(world.grantId);
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0].payload.revocationEpoch, 4);

    t.diagnostic(`GAPC-P0-07-C-ONLY-WRITES ${JSON.stringify({
      grantId: world.grantId,
      grant: { before: { status: 'ACTIVE', revocation_epoch: 3, revision: 5 }, after: { status: 'REVOKED', revocation_epoch: 4, revision: 6 } },
      forbiddenTableWrites: writes.length,
      session: (await rowOf('market_session', 'session_id', world.sesId)).status,
      lease: (await rowOf('market_lease', 'lease_id', world.leaseId)).status,
      taskRun: (await rowOf('task_run', 'id', world.runId)).status,
      subscription: subAfter.status,
      auditRows: audits.length,
      outboxRows: outbox.length,
    })}`);
  } finally {
    client.release();
  }
});

// ============================ 2. outbox payload + 审计 ============================

test('C revoke publishes market.grant.revoked.v1 with grantId/tenantId/revocationEpoch/revokedAt/revokedBy/reason/orgPositionIds plus revoke audit', async () => {
  const suffix = `outbox-${randomUUID().slice(0, 8)}`;
  const grantId = `agr.p007c.${suffix}`;
  const positions = ['pos.p007c.out.1', 'pos.p007c.out.2'];
  await seedGrant(pool, {
    grantId,
    epoch: 7,
    revision: 2,
    subjectOrgPositionIds: positions,
  });
  const ctx = revokeCtx('u.c.auditor');
  const reason = '岗位离岗撤销授权';
  const result = await revokeGrant(pool, ctx, { tenantId: TENANT, grantId, reason });
  assert.equal(result.grant.status, 'REVOKED');
  assert.equal(result.grant.revocationEpoch, 8);
  assert.equal(result.grant.revision, 3);

  const grantRow = await rowOf('market_grant', 'grant_id', grantId);
  const outbox = await outboxRevokedRows(grantId);
  assert.equal(outbox.length, 1);
  const event = outbox[0];
  assert.equal(event.aggregate_type, 'market_grant');
  assert.equal(event.aggregate_id, grantId);
  assert.equal(event.event_type, 'market.grant.revoked.v1');
  const payload = event.payload;
  assert.deepEqual(
    Object.keys(payload).sort(),
    ['grantId', 'orgPositionIds', 'reason', 'revocationEpoch', 'revokedAt', 'revokedBy', 'tenantId'],
  );
  assert.deepEqual(payload, {
    grantId,
    tenantId: TENANT,
    revocationEpoch: 8,
    revokedAt: new Date(grantRow.revoked_at).toISOString(),
    revokedBy: 'u.c.auditor',
    reason,
    orgPositionIds: positions,
  });

  const audits = await revokeAuditRows(grantId);
  assert.equal(audits.length, 1);
  const audit = audits[0];
  assert.equal(audit.user_id, 'u.c.auditor');
  assert.equal(audit.action, 'mkt.grant.revoke');
  assert.equal(audit.resource, `market:grant:${grantId}`);
  assert.equal(audit.allowed, true);
  assert.equal(audit.scope.requestId, ctx.requestId);
  assert.equal(audit.scope.reason, 'GRANT_REVOKED');
  assert.equal(audit.scope.dataScope.grantId, grantId);
  assert.equal(audit.scope.dataScope.tenantId, TENANT);
  assert.equal(audit.scope.dataScope.reason, reason);
  assert.equal(audit.scope.dataScope.revocationEpoch, 8);
  assert.equal(audit.scope.dataScope.subjectDigest, SUBJECT_DIGEST);
  assert.equal(audit.scope.dataScope.cascadeRemoved, true);
  assert.deepEqual(audit.scope.dataScope.revokedSubscriptions, []);
});

// ============================ 3. 幂等 / 非 ACTIVE ============================

test('C revoke is idempotent on REVOKED and preserves existing non-ACTIVE semantics (409/403/404/400)', async () => {
  const suffix = `idem-${randomUUID().slice(0, 8)}`;
  const activeGrant = `agr.p007c.${suffix}.active`;
  const position = `pos.p007c.${suffix}`;
  const subId = `sub.p007c.${suffix}`;
  await seedGrant(pool, { grantId: activeGrant, position, epoch: 1, revision: 1 });
  await seedSubscription(pool, { subscriptionId: subId, grantId: activeGrant, position });
  const first = await revokeGrant(pool, revokeCtx('u.c.first'), {
    tenantId: TENANT, grantId: activeGrant, reason: 'first revoke',
  });
  assert.equal(first.idempotentReplay, false);
  assert.equal(first.grant.revocationEpoch, 2);
  assert.equal(first.grant.revision, 2);
  const grantAfterFirst = await rowOf('market_grant', 'grant_id', activeGrant);
  const subAfterFirst = await rowOf('market_subscription', 'subscription_id', subId);

  await clearWriteAudit();
  const second = await revokeGrant(pool, revokeCtx('u.c.second'), {
    tenantId: TENANT, grantId: activeGrant, reason: 'repeat revoke with different reason',
  });
  assert.equal(second.idempotentReplay, true);
  assert.equal(second.grant.status, 'REVOKED');
  assert.equal(second.grant.revocationEpoch, 2);
  assert.equal(second.grant.revision, 2);
  assert.equal(second.grant.revokeReason, 'first revoke');
  assert.deepEqual(await rowOf('market_grant', 'grant_id', activeGrant), grantAfterFirst);
  assert.deepEqual(await rowOf('market_subscription', 'subscription_id', subId), subAfterFirst);
  assert.equal((await outboxRevokedRows(activeGrant)).length, 1);
  assert.equal((await revokeAuditRows(activeGrant)).length, 1);
  assert.deepEqual(await writeAuditRows(), [], 'idempotent replay must not write non-C tables');

  // 非 ACTIVE 语义保持：DRAFT → 409 GRANT_NOT_ACTIVE；EXPIRED → 403 GRANT_EXPIRED；缺失/不存在 → 404；短理由 → 400。
  const draftId = `agr.p007c.${suffix}.draft`;
  await seedGrant(pool, { grantId: draftId, position, overrides: { status: 'DRAFT' } });
  const draftBefore = await rowOf('market_grant', 'grant_id', draftId);
  await assert.rejects(
    () => revokeGrant(pool, revokeCtx(), { tenantId: TENANT, grantId: draftId, reason: 'draft revoke' }),
    (error) => statusOf(error) === 409 && codeOf(error) === 'GRANT_NOT_ACTIVE',
  );
  assert.deepEqual(await rowOf('market_grant', 'grant_id', draftId), draftBefore);
  assert.equal(draftBefore.status, 'DRAFT');
  assert.equal((await outboxRevokedRows(draftId)).length, 0);
  assert.equal((await revokeAuditRows(draftId)).length, 0);

  const expiredId = `agr.p007c.${suffix}.expired`;
  await seedGrant(pool, { grantId: expiredId, position, overrides: { status: 'EXPIRED' } });
  await assert.rejects(
    () => revokeGrant(pool, revokeCtx(), { tenantId: TENANT, grantId: expiredId, reason: 'expired revoke' }),
    (error) => statusOf(error) === 403 && codeOf(error) === 'GRANT_EXPIRED',
  );
  assert.equal((await pool.query('SELECT status FROM market_grant WHERE grant_id=$1', [expiredId])).rows[0].status, 'EXPIRED');
  assert.equal((await outboxRevokedRows(expiredId)).length, 0);
  assert.equal((await revokeAuditRows(expiredId)).length, 0);

  await assert.rejects(
    () => revokeGrant(pool, revokeCtx(), { tenantId: TENANT, grantId: activeGrant, reason: ' ' }),
    (error) => statusOf(error) === 400 && codeOf(error) === 'GRANT_REVOKE_REASON_REQUIRED',
  );
  await assert.rejects(
    () => revokeGrant(pool, revokeCtx(), { tenantId: TENANT, grantId: 'agr.p007c.nonexistent', reason: 'missing grant' }),
    (error) => statusOf(error) === 404 && codeOf(error) === 'GRANT_NOT_FOUND',
  );
  // 跨租户按不存在处理，不泄露另一租户对象，且不改变目标 Grant。
  const crossTenantGrant = `agr.p007c.${suffix}.cross`;
  await seedGrant(pool, { grantId: crossTenantGrant, position, tenantId: OTHER_TENANT });
  const crossBefore = await rowOf('market_grant', 'grant_id', crossTenantGrant);
  await assert.rejects(
    () => revokeGrant(pool, revokeCtx(), { tenantId: TENANT, grantId: crossTenantGrant, reason: 'cross tenant revoke' }),
    (error) => statusOf(error) === 404 && codeOf(error) === 'GRANT_NOT_FOUND',
  );
  assert.deepEqual(await rowOf('market_grant', 'grant_id', crossTenantGrant), crossBefore);
  assert.equal((await outboxRevokedRows(crossTenantGrant)).length, 0);
});

// ============================ 4. 并发撤权 ============================

test('C revoke concurrency: single CAS winner, revocation_epoch+1 exactly once, one audit and one outbox', async () => {
  const suffix = `concurrent-${randomUUID().slice(0, 8)}`;
  const grantId = `agr.p007c.${suffix}`;
  const position = `pos.p007c.${suffix}`;
  const subId = `sub.p007c.${suffix}`;
  await seedGrant(pool, { grantId, position, epoch: 1, revision: 1 });
  await seedSubscription(pool, { subscriptionId: subId, grantId, position });

  const callers = [1, 2, 3, 4].map((index) => revokeGrant(pool, revokeCtx(`u.c.racer${index}`), {
    tenantId: TENANT,
    grantId,
    reason: `concurrent revoke ${index}`,
  }));
  const results = await Promise.all(callers);
  const winners = results.filter((item) => item.idempotentReplay === false);
  const replays = results.filter((item) => item.idempotentReplay === true);
  assert.equal(winners.length, 1);
  assert.equal(replays.length, 3);
  const winner = winners[0];
  assert.equal(winner.grant.status, 'REVOKED');
  assert.equal(winner.grant.revocationEpoch, 2);
  assert.equal(winner.grant.revision, 2);
  for (const replay of replays) {
    assert.equal(replay.grant.status, 'REVOKED');
    assert.equal(replay.grant.revocationEpoch, 2);
    assert.equal(replay.grant.revokedBy, winner.grant.revokedBy);
  }
  const finalGrant = await rowOf('market_grant', 'grant_id', grantId);
  assert.equal(finalGrant.status, 'REVOKED');
  assert.equal(finalGrant.revocation_epoch, 2);
  assert.equal(finalGrant.revision, 2);
  assert.equal(finalGrant.revoked_by, winner.grant.revokedBy);
  const outbox = await outboxRevokedRows(grantId);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].payload.revocationEpoch, 2);
  assert.equal(outbox[0].payload.revokedBy, winner.grant.revokedBy);
  const audits = await revokeAuditRows(grantId);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].user_id, winner.grant.revokedBy);
  assert.equal(audits[0].scope.dataScope.revocationEpoch, 2);
  const sub = await rowOf('market_subscription', 'subscription_id', subId);
  assert.equal(sub.status, 'REVOKED');
  assert.equal(Number(sub.revision), 2, 'subscription revision bumps exactly once');
});

// ============================ 5. B10：订阅投影更新失败 ============================

test('B10: subscription projection failure rolls back the whole revoke transaction (no REVOKED without audit/outbox), then retry succeeds', async () => {
  const suffix = `b10-${randomUUID().slice(0, 8)}`;
  const grantId = `agr.p007c.${suffix}`;
  const position = `pos.p007c.${suffix}`;
  const subId = `sub.p007c.${suffix}`;
  await seedGrant(pool, { grantId, position, epoch: 1, revision: 1 });
  await seedSubscription(pool, { subscriptionId: subId, grantId, position });
  const grantBefore = await rowOf('market_grant', 'grant_id', grantId);
  const subBefore = await rowOf('market_subscription', 'subscription_id', subId);

  const client = await pool.connect();
  try {
    await client.query(`
      CREATE OR REPLACE FUNCTION test_c_fail_subscription_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'TEST_P0_07_C_SUBSCRIPTION_FAILURE';
      END;
      $$`);
    await client.query('DROP TRIGGER IF EXISTS trg_test_c_fail_subscription_update ON market_subscription');
    await client.query(
      `CREATE TRIGGER trg_test_c_fail_subscription_update
         BEFORE UPDATE ON market_subscription
         FOR EACH ROW EXECUTE FUNCTION test_c_fail_subscription_update()`,
    );

    await clearWriteAudit();
    let failure = null;
    try {
      await revokeGrant(pool, revokeCtx('u.c.b10'), { tenantId: TENANT, grantId, reason: 'b10 failure injection' });
    } catch (error) {
      failure = error;
    }
    assert.ok(failure, 'subscription update failure must fail the revoke call');
    assert.match(String(failure.message), /TEST_P0_07_C_SUBSCRIPTION_FAILURE/);

    // 失败关闭：Grant 仍 ACTIVE、订阅未改、无审计、无 outbox、无非 C 表写入——不存在「Grant 已撤但无审计/无 outbox」。
    assert.deepEqual(await rowOf('market_grant', 'grant_id', grantId), grantBefore);
    assert.equal(grantBefore.status, 'ACTIVE');
    assert.equal(grantBefore.revocation_epoch, 1);
    assert.deepEqual(await rowOf('market_subscription', 'subscription_id', subId), subBefore);
    assert.equal((await outboxRevokedRows(grantId)).length, 0);
    assert.equal((await revokeAuditRows(grantId)).length, 0);
    assert.deepEqual(await writeAuditRows(), []);

    await client.query('DROP TRIGGER IF EXISTS trg_test_c_fail_subscription_update ON market_subscription');
  } finally {
    await client.query('DROP TRIGGER IF EXISTS trg_test_c_fail_subscription_update ON market_subscription').catch(() => {});
    await client.query('DROP FUNCTION IF EXISTS test_c_fail_subscription_update()').catch(() => {});
    client.release();
  }

  // 故障解除后可重试：Grant 撤权 + 审计 + outbox + 订阅投影一次性提交。
  const retried = await revokeGrant(pool, revokeCtx('u.c.b10'), { tenantId: TENANT, grantId, reason: 'b10 retry after fix' });
  assert.equal(retried.idempotentReplay, false);
  assert.equal(retried.grant.status, 'REVOKED');
  assert.equal(retried.grant.revocationEpoch, 2);
  assert.equal(retried.grant.revision, 2);
  const grantAfter = await rowOf('market_grant', 'grant_id', grantId);
  assert.equal(grantAfter.status, 'REVOKED');
  assert.equal(grantAfter.revocation_epoch, 2);
  assert.equal((await outboxRevokedRows(grantId)).length, 1);
  assert.equal((await revokeAuditRows(grantId)).length, 1);
  const subAfter = await rowOf('market_subscription', 'subscription_id', subId);
  assert.equal(subAfter.status, 'REVOKED');
  assert.equal(Number(subAfter.revision), 2);
});

// ============================ 6. 与 B/RUN 新链集成 ============================

test('C+B+RUN new chain: C revoke leaves session/lease/task_run untouched; B consumes new DENY -> session TERMINATED, lease REVOKED, RUN TaskRun TERMINATION_REQUESTED; old ALLOW not replayed; DENY_ONLY does not terminate', async (t) => {
  const suffix = `integ-${randomUUID().slice(0, 8)}`;
  const client = await pool.connect();
  try {
    const world = await seedScenario(client, { suffix, epoch: 1, revision: 1 });
    await createRunningRun(world.runId, world.asgId, world.taskDef, world.sesId, world.leaseId);

    // 另一个 Grant / Session / Lease（不受影响对照）。
    const otherSuffix = `${suffix}.other`;
    const otherGrant = `agr.p007c.${otherSuffix}`;
    const otherAsg = `asg.p007c.${otherSuffix}`;
    const otherSes = `ses.p007c.${otherSuffix}`;
    const otherLease = `lease.p007c.${otherSuffix}`;
    const otherPosition = `pos.p007c.${otherSuffix}`;
    await seedGrant(client, { grantId: otherGrant, position: otherPosition, epoch: 1, revision: 1 });
    await seedAssignment(client, { id: otherAsg, grantId: otherGrant, position: otherPosition, epoch: 1 });
    await seedSessionLease(client, { sessionId: otherSes, leaseId: otherLease, grantId: otherGrant });
    const otherSessionBefore = await rowOf('market_session', 'session_id', otherSes);
    const otherLeaseBefore = await rowOf('market_lease', 'lease_id', otherLease);

    // 旧 ALLOW（PERMIT，epoch=1）Decision 证据；撤权后不得重放。
    const oldAllow = await recordDecision({
      effect: 'PERMIT',
      reasonCode: 'GRANT_ACTIVE',
      policyId: null,
      grantId: world.grantId,
      revocationEpoch: 1,
      grantStatus: 'ACTIVE',
      grantRevision: 1,
      sessionId: world.sesId,
      taskRunId: world.runId,
      requestId: `p007c-old-allow-${suffix}`,
    });
    assert.ok(oldAllow?.id);

    const sessionBeforeRevoke = await rowOf('market_session', 'session_id', world.sesId);
    const leaseBeforeRevoke = await rowOf('market_lease', 'lease_id', world.leaseId);
    const runBeforeRevoke = await rowOf('task_run', 'id', world.runId);
    const bindingBefore = plain((await pool.query(
      'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY binding_id',
      [world.runId],
    )).rows);
    const assignmentBefore = await rowOf('runtime_assignments', 'id', world.asgId);
    const historyBefore = historyColumnsOf(await rowOf('task_run', 'id', world.runId));
    const releaseBefore = await rowOf('package_release', 'id', RELEASE_ID);
    const artifactBefore = await rowOf('build_artifact', 'id', ARTIFACT_ID);
    const countsBeforeRevoke = await tableCounts();
    assert.equal(sessionBeforeRevoke.status, 'READY');
    assert.equal(leaseBeforeRevoke.status, 'ACTIVE');
    assert.equal(runBeforeRevoke.status, 'RUNNING');

    // 步骤 1：真实 C revokeGrant（只写 C 授权状态；不停止会话/租约/TaskRun）。
    await clearWriteAudit();
    const revoked = await revokeGrant(pool, revokeCtx('u.c.integ'), {
      tenantId: TENANT,
      grantId: world.grantId,
      reason: 'p007c integrated revoke',
    });
    assert.equal(revoked.idempotentReplay, false);
    assert.equal(revoked.grant.status, 'REVOKED');
    assert.equal(revoked.grant.revocationEpoch, 2);
    assert.equal(revoked.grant.revision, 2);
    const cWrites = await writeAuditRows();
    assert.deepEqual(cWrites, [], `C revoke must not write non-C tables: ${JSON.stringify(cWrites)}`);
    assert.deepEqual(await rowOf('market_session', 'session_id', world.sesId), sessionBeforeRevoke);
    assert.deepEqual(await rowOf('market_lease', 'lease_id', world.leaseId), leaseBeforeRevoke);
    assert.deepEqual(await rowOf('task_run', 'id', world.runId), runBeforeRevoke);
    assert.deepEqual(plain((await pool.query(
      'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY binding_id',
      [world.runId],
    )).rows), bindingBefore);
    assert.deepEqual(await rowOf('runtime_assignments', 'id', world.asgId), assignmentBefore);
    const countsAfterRevoke = await tableCounts();
    assert.deepEqual(countsAfterRevoke, countsBeforeRevoke, 'C revoke must not add/remove rows in non-C tables');
    assert.equal((await rowOf('market_session', 'session_id', world.sesId)).status, 'READY');
    assert.equal((await rowOf('market_lease', 'lease_id', world.leaseId)).status, 'ACTIVE');
    assert.equal((await rowOf('task_run', 'id', world.runId)).status, 'RUNNING');
    const grantAfterRevoke = await rowOf('market_grant', 'grant_id', world.grantId);

    // 新的 STOP DENY Decision（引用当前权威 Grant epoch=2 / REVOKED）。
    const stopDeny = await recordDecision({
      effect: 'DENY',
      reasonCode: 'GRANT_REVOKED',
      policyId: 'pol.grant.revoked.stop',
      grantId: world.grantId,
      revocationEpoch: 2,
      grantStatus: 'REVOKED',
      grantRevision: 2,
      sessionId: world.sesId,
      taskRunId: world.runId,
      requestId: `p007c-stop-deny-${suffix}`,
    });
    assert.ok(stopDeny?.id);
    // DENY_ONLY Decision（只拒绝该次调用，不终止）。
    const denyOnly = await recordDecision({
      effect: 'DENY',
      reasonCode: 'GRANT_NOT_FOUND',
      policyId: 'pol.grant.not_found.deny',
      grantId: world.grantId,
      revocationEpoch: 2,
      grantStatus: 'REVOKED',
      grantRevision: 2,
      sessionId: world.sesId,
      taskRunId: world.runId,
      requestId: `p007c-deny-only-${suffix}`,
    });
    assert.ok(denyOnly?.id);

    // 步骤 2：旧 ALLOW 不重放（不终止、不改状态）。
    await clearWriteAudit();
    const oldAllowResp = await call('POST', `/api/v1/market/sessions/${world.sesId}/authorization-decision`, {
      decisionId: oldAllow.id,
    });
    assert.equal(oldAllowResp.status, 200, JSON.stringify(oldAllowResp.body));
    assert.equal(oldAllowResp.body.action, 'DECISION_NOT_DENY');
    assert.equal(oldAllowResp.body.applied, false);
    assert.deepEqual(await rowOf('market_session', 'session_id', world.sesId), sessionBeforeRevoke);
    assert.deepEqual(await rowOf('market_lease', 'lease_id', world.leaseId), leaseBeforeRevoke);
    assert.deepEqual(await rowOf('task_run', 'id', world.runId), runBeforeRevoke);
    assert.deepEqual(await writeAuditRows(), []);

    // 步骤 3：DENY_ONLY 不终止。
    const denyOnlyResp = await call('POST', `/api/v1/market/sessions/${world.sesId}/authorization-decision`, {
      decisionId: denyOnly.id,
    });
    assert.equal(denyOnlyResp.status, 200, JSON.stringify(denyOnlyResp.body));
    assert.equal(denyOnlyResp.body.action, 'DENY_ONLY');
    assert.equal(denyOnlyResp.body.applied, false);
    assert.equal(denyOnlyResp.body.consumerGuidance, 'DENY_ONLY');
    assert.deepEqual(await rowOf('market_session', 'session_id', world.sesId), sessionBeforeRevoke);
    assert.deepEqual(await rowOf('market_lease', 'lease_id', world.leaseId), leaseBeforeRevoke);
    assert.deepEqual(await rowOf('task_run', 'id', world.runId), runBeforeRevoke);

    // 步骤 4：B 经 STOP DENY 终止会话 + 撤销租约，并调用 RUN helper 收尾在途 TaskRun。
    await clearWriteAudit();
    const stopResp = await call('POST', `/api/v1/market/sessions/${world.sesId}/authorization-decision`, {
      decisionId: stopDeny.id,
    });
    assert.equal(stopResp.status, 200, JSON.stringify(stopResp.body));
    assert.equal(stopResp.body.ok, true);
    assert.equal(stopResp.body.applied, true);
    assert.equal(stopResp.body.action, 'TERMINATE_SESSION_AND_LEASE');
    assert.equal(stopResp.body.decisionId, stopDeny.id);
    assert.equal(stopResp.body.policyId, 'pol.grant.revoked.stop');
    assert.equal(stopResp.body.reasonCode, 'GRANT_REVOKED');
    assert.equal(stopResp.body.grantId, world.grantId);
    assert.equal(stopResp.body.revocationEpoch, 2);
    assert.equal(stopResp.body.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
    assert.equal(stopResp.body.runSubmission.transport, 'in_process_helper');
    assert.equal(stopResp.body.runSubmission.ok, true);
    assert.equal(stopResp.body.runSubmission.attempted, true);
    assert.equal(stopResp.body.runSubmission.submitted.length, 1);
    assert.equal(stopResp.body.runSubmission.submitted[0].taskRunId, world.runId);
    assert.equal(stopResp.body.runSubmission.submitted[0].changed, true);

    // B/RUN 实际写了 session/lease/task_run（而非 C）；未写 Grant/Assignment/Decision。
    const bWrites = await writeAuditRows();
    const bWrittenTables = new Set(bWrites.map((row) => row.table_name));
    assert.ok(bWrittenTables.has('market_session'), `B must terminate session: ${JSON.stringify(bWrites)}`);
    assert.ok(bWrittenTables.has('market_lease'), `B must revoke lease: ${JSON.stringify(bWrites)}`);
    assert.ok(bWrittenTables.has('task_run'), `RUN must finalize task_run: ${JSON.stringify(bWrites)}`);
    assert.equal(bWrittenTables.has('market_grant'), false);
    assert.equal(bWrittenTables.has('runtime_assignments'), false);
    assert.equal(bWrittenTables.has('authorization_decisions'), false);

    // 终态与历史。
    const sessionAfter = await rowOf('market_session', 'session_id', world.sesId);
    assert.equal(sessionAfter.status, 'TERMINATED');
    const leaseAfter = await rowOf('market_lease', 'lease_id', world.leaseId);
    assert.equal(leaseAfter.status, 'REVOKED');
    assert.equal(Number(leaseAfter.lease_generation), 2, 'B first revocation increments lease generation once');
    const runAfter = await rowOf('task_run', 'id', world.runId);
    assert.equal(runAfter.status, 'TERMINATION_REQUESTED');
    assert.equal(runAfter.termination.source, 'GAPC_P0_07_GRANT_DECISION');
    assert.equal(runAfter.termination.decisionId, stopDeny.id);
    assert.equal(runAfter.termination.policyId, 'pol.grant.revoked.stop');
    assert.equal(runAfter.termination.grantId, world.grantId);
    assert.equal(runAfter.termination.revocationEpoch, 2);
    assert.equal(runAfter.termination.reasonCode, 'GRANT_REVOKED');
    assert.equal(runAfter.termination.consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
    assert.deepEqual(runAfter.termination.chain, ['RUNNING', 'TERMINATION_REQUESTED']);
    assert.equal(runAfter.result, null);
    assert.deepEqual(historyColumnsOf(runAfter), historyBefore, 'TaskRun history/result/digest columns must not be rewritten');
    assert.equal((await rowOf('task_run', 'id', world.runId)).status, 'TERMINATION_REQUESTED');
    assert.deepEqual(await rowOf('market_grant', 'grant_id', world.grantId), grantAfterRevoke, 'B/RUN must not write Grant');
    assert.deepEqual(await rowOf('runtime_assignments', 'id', world.asgId), assignmentBefore, 'B/RUN path must not write Assignment');
    assert.deepEqual(await rowOf('package_release', 'id', RELEASE_ID), releaseBefore);
    assert.deepEqual(await rowOf('build_artifact', 'id', ARTIFACT_ID), artifactBefore);
    assert.deepEqual(await rowOf('market_session', 'session_id', otherSes), otherSessionBefore, 'other grant Session untouched');
    assert.deepEqual(await rowOf('market_lease', 'lease_id', otherLease), otherLeaseBefore, 'other grant Lease untouched');
    const oldAllowRow = (await pool.query(
      `SELECT decision, environment->>'revocationEpoch' AS epoch FROM authorization_decisions WHERE id=$1`,
      [oldAllow.id],
    )).rows[0];
    assert.equal(oldAllowRow.decision, 'PERMIT');
    assert.equal(oldAllowRow.epoch, '1', 'old ALLOW evidence row is retained unchanged');

    // 重复消费幂等：不二次递增 epoch/generation、不重复写终止审计/事件。
    const repeat = await call('POST', `/api/v1/market/sessions/${world.sesId}/authorization-decision`, {
      decisionId: stopDeny.id,
    });
    assert.equal(repeat.status, 200, JSON.stringify(repeat.body));
    assert.equal(repeat.body.applied, false);
    assert.equal(repeat.body.idempotentReplay, true);
    assert.equal(Number((await rowOf('market_session', 'session_id', world.sesId)).revocation_epoch), Number(sessionAfter.revocation_epoch));
    assert.equal(Number((await rowOf('market_lease', 'lease_id', world.leaseId)).lease_generation), 2);

    t.diagnostic(`GAPC-P0-07-C-INTEGRATION ${JSON.stringify({
      grantId: world.grantId,
      grant: { status: (await rowOf('market_grant', 'grant_id', world.grantId)).status, revocationEpoch: 2 },
      cForbiddenTableWrites: cWrites.length,
      bWrittenTables: [...bWrittenTables].sort(),
      session: sessionAfter.status,
      lease: { status: leaseAfter.status, generation: Number(leaseAfter.lease_generation) },
      taskRun: { status: runAfter.status, chain: runAfter.termination?.chain },
      oldAllowAction: oldAllowResp.body.action,
      denyOnlyAction: denyOnlyResp.body.action,
      stopDecisionId: stopDeny.id,
      otherGrantUnaffected: true,
    })}`);
  } finally {
    client.release();
  }
});

// ============================ 7. 静态守卫 ============================

test('C static guard: grant.ts revoke path has no SQL writes to market_session/market_lease/task_run/task_run_lease_binding/runtime_assignments/authorization_decisions', () => {
  const source = readFileSync(new URL('../src/market/grant.ts', import.meta.url), 'utf8');
  for (const table of FORBIDDEN_TABLES) {
    const write = new RegExp(`\\b(UPDATE|INSERT\\s+INTO|DELETE\\s+FROM)\\s+${table}\\b`, 'i');
    assert.doesNotMatch(source, write, `grant.ts must not write ${table}`);
  }
  assert.match(source, /market\.grant\.revoked\.v1/);
  assert.match(source, /cascadeRemoved:\s*true/);
});
