// GAPC-P0-07 C 联合 LAB。只读产品代码。
// 真实迁移到 v82、真实 Fastify 生产装配、AUTH_DISABLED=false。
// 受保护调用走 QMS 工具门现铸 Decision（evaluateToolDecision），不调用 recordToolDecision。
// 不连生产、不使用真实 QMS/ERP。不构成 M3 或生产准入。
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const GOV = join(ROOT, 'governance');
const EVIDENCE = join(HERE, 'evidence');
const href = (path) => pathToFileURL(path).href;

const { freePort } = await import(href(join(GOV, 'test', 'embedded-pg-lifecycle.mjs')));
const { migrations, ensureEaagpAppRole } = await import(href(join(GOV, 'db', 'migrations.mjs')));
const { digestContent } = await import(href(join(GOV, 'src', 'compiler.ts')));
const { buildGovernanceApp } = await import(href(join(GOV, 'src', 'index.ts')));
const { issueToken } = await import(href(join(GOV, 'src', 'auth-tokens.ts')));
const { issueRuntimeIdentity } = await import(href(join(GOV, 'src', 'runtime-identity', 'index.ts')));
const { revokeGrant } = await import(href(join(GOV, 'src', 'market', 'grant.ts')));
const {
  QMS_MCP_HTTP_PATH,
  QMS_SESSION_ID_HEADER,
  QMS_TASK_ID_HEADER,
} = await import(href(join(GOV, 'src', 'integrations', 'qms-mcp-http.ts')));
const {
  QMS_TOOL_NAME,
  QMS_PERMISSION_REF,
  QMS_TOOL_ID,
  buildQmsToolV2Content,
} = await import(href(join(GOV, 'src', 'integrations', 'qms-tool-adapter.ts')));
const { insertGrantRow } = await import(href(join(GOV, 'test', 'gapc-p0-05-fixture.mjs')));
const { seedAssembledTaskDefinitionFixture } = await import(href(join(GOV, 'test', 'task-definition-fixture.mjs')));

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_A = 'node-a';
const NODE_B = 'node-b';
const NODE_OTHER = 'node-other';
const RESOURCE_A = 'dshres.p007c.lab.a';
const INSTANCE_A = 'dsh.p007c.lab.a';
const ROLE_ID = 'role.p007c.lab';
const ROLE_PACKAGE_ID = 'rp.p007c.lab';
const ARTIFACT_ID = 'ba.p007c.lab';
const RELEASE_ID = 'rel.p007c.lab';
const ADMIN = 'u.admin.a';
const VIEWER = 'u.viewer.a';
const ADMIN_B = 'u.admin.b';
const POSITION = 'pos.p007c.lab';
const TOOL_VERSION = '1.0.1';
const TOOL_VERSION_ID = `${QMS_TOOL_ID}@${TOOL_VERSION}`;
const JWT_SECRET = 'p007c-lab-jwt-secret-not-production!!';
const DB = 'mfg_p007c_lab';
const PG_USER = 'mfg';
const PG_PASS = 'mfg';
const FORBIDDEN = [
  'market_session',
  'market_lease',
  'task_run',
  'task_run_lease_binding',
  'runtime_assignments',
  'authorization_decisions',
];
const OUTBOX_FIELDS = ['grantId', 'tenantId', 'revokedAt', 'revokedBy', 'reason', 'revocationEpoch', 'orgPositionIds'];

const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const TOOL_CONTENT = buildQmsToolV2Content();
const TOOL_DIGEST = digestContent(TOOL_CONTENT);
const RELEASE_DIGEST = `sha256:${'b'.repeat(64)}`;
const SUBJECT_DIGEST = `sha256:${'1'.repeat(64)}`;
const SCOPE_DIGEST = `sha256:${'8'.repeat(64)}`;

const results = [];
let pool;
let app;
let dockerContainer = null;
let pgVersion = null;
let databaseMode = null;
let dbConfig = null;

function treeSha() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (error) {
    return `unknown:${error.message}`;
  }
}

function mainlineSha() {
  try {
    return execFileSync('git', ['rev-parse', 'origin/feat/eaagp001-ontology-skill'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (error) {
    return `unknown:${error.message}`;
  }
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (/nonce|password|privatekey|cookie/i.test(key) || /^(token|secret|authorization)$/i.test(key)) out[key] = '[redacted]';
      else out[key] = redact(child);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 4000) return `${value.slice(0, 240)}…[truncated ${value.length}]`;
  return value;
}

function plain(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function record(id, title, verdict, detail) {
  const item = { id, title, verdict, ...redact(detail) };
  results.push(item);
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, `${id}.json`), `${JSON.stringify(item, null, 2)}\n`);
  console.log(`[${verdict}] ${id} ${title}`);
  if (verdict === 'FAIL' && detail?.error) console.log(String(detail.error).split('\n').slice(0, 8).join('\n'));
}

function idsOf(suffix) {
  return {
    suffix,
    grantId: `agr.lab.${suffix}`,
    assignmentId: `asg.lab.${suffix}`,
    sessionId: `ses.lab.${suffix}`,
    leaseId: `lease.lab.${suffix}`,
    manifestId: `sm.lab.${suffix}`,
    runId: `run.lab.${suffix}`,
    subscriptionId: `sub.lab.${suffix}`,
  };
}

function setEnv() {
  process.env.AUTH_DISABLED = 'false';
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.NODE_ENV = 'test';
  process.env.DEPLOYMENT_ENV = 'lab';
  process.env.QMS_DB_MODE = 'mock';
  process.env.ERP_ADAPTER_MODE = 'mock';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  process.env.RUNTIME_IDENTITY_PRIVATE_KEY = PRIVATE_PEM;
  process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
  process.env.RUNTIME_IDENTITY_MODE = 'enforce';
  process.env.RUNTIME_IDENTITY_LEGACY_JWT = 'deny';
  process.env.AUTHZ_PEP_MODE = 'shadow';
  process.env.LEGACY_WRITE_GUARD_MODE = 'warn';
  process.env.MARKET_GRANT_ENABLED = 'true';
  delete process.env.DATABASE_URL;
  delete process.env.SERVICE_PRINCIPALS;
}

function runDocker(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`docker ${args[0]} exited ${code}: ${stderr || stdout}`));
    });
  });
}

async function waitForPostgres(port) {
  const deadline = Date.now() + 60_000;
  let last = null;
  while (Date.now() < deadline) {
    const client = new Client({ host: '127.0.0.1', port, user: PG_USER, password: PG_PASS, database: 'postgres' });
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return;
    } catch (error) {
      last = error;
      await client.end().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error(`postgres did not accept connections: ${last?.message ?? 'timeout'}`);
}

async function openDatabase() {
  const port = await freePort();
  dockerContainer = `p007c-lab-pg-${process.pid}`;
  await runDocker(['rm', '-f', dockerContainer]).catch(() => {});
  await runDocker([
    'run', '-d', '--name', dockerContainer,
    '-e', `POSTGRES_PASSWORD=${PG_PASS}`,
    '-e', `POSTGRES_USER=${PG_USER}`,
    '-p', `127.0.0.1:${port}:5432`,
    'postgres:18',
  ]);
  await waitForPostgres(port);
  const admin = new Client({ host: '127.0.0.1', port, user: PG_USER, password: PG_PASS, database: 'postgres' });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${DB}`);
  await admin.end();
  databaseMode = 'docker-postgres:18';
  return { host: '127.0.0.1', port, user: PG_USER, password: PG_PASS, database: DB };
}

async function migrate(client) {
  const dbDir = join(GOV, 'db');
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(join(dbDir, file), 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

async function installWriteAudit(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS test_c_lab_write_audit (
      seq BIGSERIAL PRIMARY KEY,
      table_name TEXT NOT NULL,
      op TEXT NOT NULL,
      at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    )`);
  await client.query(`
    CREATE OR REPLACE FUNCTION test_c_lab_record_table_write() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO test_c_lab_write_audit(table_name, op) VALUES (TG_TABLE_NAME, TG_OP);
      RETURN COALESCE(NEW, OLD);
    END;
    $$`);
  for (const table of FORBIDDEN) {
    await client.query(`DROP TRIGGER IF EXISTS trg_test_c_lab_write_audit ON ${table}`);
    await client.query(
      `CREATE TRIGGER trg_test_c_lab_write_audit
         AFTER INSERT OR UPDATE OR DELETE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION test_c_lab_record_table_write()`,
    );
  }
}

async function clearAudit() {
  await pool.query('TRUNCATE test_c_lab_write_audit');
}

async function auditRows() {
  return (await pool.query('SELECT seq, table_name, op FROM test_c_lab_write_audit ORDER BY seq')).rows;
}

async function seedWorld(client) {
  await client.query(`INSERT INTO tenants (id, code, name, status) VALUES
    ($1,$1,'Tenant A','active'), ($2,$2,'Tenant B','active') ON CONFLICT (id) DO NOTHING`, [TENANT_A, TENANT_B]);
  for (const [id, name] of [[ADMIN, 'Lab Admin A'], [VIEWER, 'Lab Viewer A'], [ADMIN_B, 'Lab Admin B']]) {
    await client.query(`INSERT INTO users (id, name, status) VALUES ($1,$2,'active') ON CONFLICT (id) DO NOTHING`, [id, name]);
  }
  await client.query(`INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES
    ($1,$3,true), ($2,$3,true), ($4,$5,true) ON CONFLICT DO NOTHING`, [ADMIN, VIEWER, TENANT_A, ADMIN_B, TENANT_B]);
  await client.query(`INSERT INTO role_assignment (user_id, role, tenant_id) VALUES
    ($1,'admin',$3), ($2,'viewer',$3), ($4,'admin',$5)`, [ADMIN, VIEWER, TENANT_A, ADMIN_B, TENANT_B]);
  for (const [id, tenant] of [[NODE_A, TENANT_A], [NODE_B, TENANT_B], [NODE_OTHER, TENANT_A]]) {
    await client.query(
      `INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch)
       VALUES ($1,$1,$2,'active','enrolled',1)`,
      [id, tenant],
    );
  }
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`,
    [INSTANCE_A, NODE_A],
  );
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,$1,$2,'active')`, [ROLE_ID, TENANT_A]);
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies) VALUES ($1,$2,'1.0.0','{}'::jsonb,'{}'::jsonb)`,
    [ROLE_PACKAGE_ID, ROLE_ID],
  );
  await client.query(
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest) VALUES ($1,$2,'dsh','0.2.1-lab',$3)`,
    [ARTIFACT_ID, ROLE_PACKAGE_ID, RELEASE_DIGEST],
  );
  await client.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,'APPROVED')`,
    [RELEASE_ID, ARTIFACT_ID, RELEASE_DIGEST],
  );
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,NULL,'allow')`,
    [`runtime:node:${NODE_A}`, 'qms-tool:*', QMS_PERMISSION_REF],
  );
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status,
        tenant_binding, node_public_key, attestation_digest, attested_at, attestation_expires_at,
        attestation_version, attestation_state)
     VALUES ($1,$2,$3,$4,'P0-07 C lab','REGISTERED',$2,'key.lab',$5,now() - interval '1 minute',
             now() + interval '1 day',1,'VALID')`,
    [RESOURCE_A, TENANT_A, NODE_A, INSTANCE_A, `sha256:${'c'.repeat(64)}`],
  );
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ($1,'tool',$2,$3,$4,'active','tool','tool',$5)`,
    [QMS_TOOL_ID, QMS_TOOL_NAME, ADMIN, TENANT_A, TOOL_VERSION],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status,
        asset_type_code, type_schema_version, lifecycle_state)
     VALUES ($1,$2,$3,$4,$5::jsonb,'[]'::jsonb,'{}'::jsonb,'passed',$6,'ACTIVE','tool','eaagp.tool/v2','PUBLISHED')`,
    [TOOL_VERSION_ID, QMS_TOOL_ID, TOOL_VERSION, TOOL_DIGEST, JSON.stringify(TOOL_CONTENT), ADMIN],
  );
}

async function seedGrant(client, { grantId, epoch = 1, status = 'ACTIVE', tenantId = TENANT_A, position = POSITION }) {
  return insertGrantRow(client, {
    grant_id: grantId,
    tenant_id: tenantId,
    status,
    subject_type: 'ORG_POSITION',
    subject_json: { orgPositionIds: [position] },
    subject_digest: SUBJECT_DIGEST,
    role_package_id: ROLE_PACKAGE_ID,
    package_digest: `sha256:${'e'.repeat(64)}`,
    release_id: RELEASE_ID,
    release_content_digest: RELEASE_DIGEST,
    allowed_capabilities: {
      skills: [],
      tools: [`${QMS_TOOL_ID}@${TOOL_VERSION}`],
      contexts: [],
      dataScopes: ['qms.quality.read'],
      knowledge: [],
    },
    capability_digest: `sha256:${'5'.repeat(64)}`,
    revocation_epoch: epoch,
    revision: 1,
    purpose: 'P0-07 C local lab',
  });
}

async function seedSubscription(client, { subscriptionId, grantId, position, tenantId = TENANT_A }) {
  await client.query(
    `INSERT INTO market_subscription
       (subscription_id, tenant_id, status, listing_id, revision_no, revision_digest, subject_json, subject_digest,
        grant_id, effective_at, expires_at, requested_by, idempotency_key, create_request_digest, revision)
     VALUES ($1,$2,'ACTIVE','lst.p007c','1',$3,$4::jsonb,$5,$6,now() - interval '1 hour', now() + interval '1 day',
             '{}'::jsonb,$7,$8,1)`,
    [subscriptionId, tenantId, `sha256:${'9'.repeat(64)}`,
      JSON.stringify({ orgPositionIds: [position] }), SUBJECT_DIGEST,
      grantId, `idem.${subscriptionId}`, `sha256:${'a'.repeat(64)}`],
  );
}

async function seedAssignment(client, input) {
  const id = input.id ?? input.assignmentId;
  const { grantId, position = POSITION, epoch = 1 } = input;
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest,
        state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest,
        tenant_id, subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ($1,$2,$3,$4,$5,$6,'ready',true,true,$7,1,$8,$4,$6,$9,'ORG_POSITION',$10,$11,$12,'ACTIVE',$8)`,
    [id, INSTANCE_A, ROLE_ID, RELEASE_ID, ARTIFACT_ID, RELEASE_DIGEST,
      grantId, epoch, TENANT_A, position, SUBJECT_DIGEST, SCOPE_DIGEST],
  );
}

function manifestOf({ sessionId, manifestId, grantId, digest, position = POSITION }) {
  return {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: manifestId,
    sessionId,
    tenantId: TENANT_A,
    principal: { userId: ADMIN, orgPositionIds: [position], subjectType: 'ORG_POSITION' },
    resource: { resourceId: RESOURCE_A, attestationDigest: `sha256:${'c'.repeat(64)}`, runtimeVersion: '0.2.2-lab' },
    revocationEpoch: 1,
    entries: [{
      type: 'TOOL',
      ref: QMS_TOOL_ID,
      version: TOOL_VERSION,
      digest,
      delivery: 'GATEWAY',
      mandatory: true,
      metadata: { runtimeToolName: QMS_TOOL_NAME, namespace: 'qms', executionMode: 'gateway', riskClass: 'READ' },
    }],
    authorization: {
      grantId,
      allowedCapabilities: {
        skills: [],
        tools: [`${QMS_TOOL_ID}@${TOOL_VERSION}`],
        contexts: [],
        dataScopes: ['qms.quality.read'],
        knowledge: [],
      },
    },
  };
}

async function seedSession(client, ids, position = POSITION) {
  const manifest = manifestOf({ ...ids, digest: TOOL_DIGEST, position });
  const manifestDigest = digestContent(manifest);
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY',$3,$4,NULL,$5,$6,'rm.lab',$7,'{}'::jsonb,'{}'::jsonb,
        $8,$2,$9,'P0-07 C lab',$10,$11,$12,$13,$14,1)`,
    [ids.sessionId, TENANT_A, ADMIN, position, ids.grantId, RELEASE_ID, `sha256:${'4'.repeat(64)}`,
      RESOURCE_A, `sha256:${'5'.repeat(64)}`, `idem.${ids.sessionId}`, `sha256:${'6'.repeat(64)}`,
      ids.manifestId, manifestDigest, ids.leaseId],
  );
  await client.query(
    `INSERT INTO market_session_manifest
       (session_manifest_id,tenant_id,session_id,digest,schema_version,status,manifest,signing_key_id,issued_at,created_at)
     VALUES ($1,$2,$3,$4,'eaagp.session-manifest/v1','ACTIVE',$5::jsonb,'key.lab',now(),now())`,
    [ids.manifestId, TENANT_A, ids.sessionId, manifestDigest, JSON.stringify(manifest)],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,'ACTIVE',1,300,now(),now() + interval '30 minutes',now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,1)`,
    [ids.leaseId, TENANT_A, ids.sessionId, manifestDigest, RESOURCE_A, `nonce.${ids.sessionId}`],
  );
}

async function seedRun(client, ids, result = { fixture: 'historical', digestMarker: 'do-not-touch' }) {
  const columns = (await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='task_run'`,
  )).rows.map((row) => row.column_name);
  const values = {
    id: ids.runId,
    runtime_instance_id: INSTANCE_A,
    assignment_id: ids.assignmentId,
    package_release_id: RELEASE_ID,
    role_package_id: ROLE_PACKAGE_ID,
    artifact_id: ARTIFACT_ID,
    runtime_type: 'dsh',
    runtime_version: '0.2.1-lab',
    input: { prompt: ids.runId },
    status: 'RUNNING',
    session_id: ids.sessionId,
    result,
    role_package_release_digest: RELEASE_DIGEST,
    role_package_digest: `sha256:${'d'.repeat(64)}`,
    artifact_digest: RELEASE_DIGEST,
    policy_snapshot_digest: `sha256:${'9'.repeat(64)}`,
    authorization_snapshot_digest: `sha256:${'a'.repeat(64)}`,
    assembly_digest: `sha256:${'f'.repeat(64)}`,
  };
  const keys = Object.keys(values).filter((key) => columns.includes(key));
  await client.query(
    `INSERT INTO task_run (${keys.join(',')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(',')})`,
    keys.map((key) => (typeof values[key] === 'object' ? JSON.stringify(values[key]) : values[key])),
  );
  await client.query(
    `INSERT INTO task_run_lease_binding (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status)
     VALUES ($1,$2,$3,$4,$5,1,'ACTIVE')`,
    [`trlb.${ids.runId}`, ids.runId, ids.leaseId, TENANT_A, ids.sessionId],
  );
}

function bearer(token) {
  return { authorization: `Bearer ${token}` };
}

async function issueNode(nodeId, resourceId = RESOURCE_A) {
  return issueRuntimeIdentity(pool, {
    kind: 'node',
    nodeId,
    resourceId,
    requestedScope: ['qms.tool.invoke'],
    ttlSeconds: 600,
    env: process.env,
  });
}

async function qmsCall(token, ids, productNo = 'P-LAB-1') {
  const headers = {
    ...bearer(token),
    'content-type': 'application/json',
    ...(ids.sessionId ? { [QMS_SESSION_ID_HEADER]: ids.sessionId } : {}),
    ...(ids.runId ? { [QMS_TASK_ID_HEADER]: ids.runId } : {}),
  };
  const response = await app.inject({
    method: 'POST',
    url: QMS_MCP_HTTP_PATH,
    headers,
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: QMS_TOOL_NAME, arguments: { productNo } },
    },
  });
  let body = null;
  try { body = response.body ? JSON.parse(response.body) : null; } catch { body = { raw: response.body }; }
  return { status: response.statusCode, body: redact(body) };
}

async function http(method, url, token, payload) {
  const response = await app.inject({
    method,
    url,
    headers: {
      ...(token ? bearer(token) : {}),
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
  let body = null;
  try { body = response.body ? JSON.parse(response.body) : null; } catch { body = { raw: response.body }; }
  return { status: response.statusCode, body: redact(body) };
}

async function rowOf(table, keyColumn, keyValue) {
  const { rows } = await pool.query(`SELECT * FROM ${table} WHERE ${keyColumn}=$1`, [keyValue]);
  return rows[0] ? plain(rows[0]) : null;
}

async function snapshot(sessionId, leaseId, runIds = []) {
  const session = await rowOf('market_session', 'session_id', sessionId);
  const lease = await rowOf('market_lease', 'lease_id', leaseId);
  const runs = [];
  for (const runId of runIds) {
    const row = await rowOf('task_run', 'id', runId);
    if (row) runs.push(row);
  }
  const counts = (await pool.query(
    `SELECT
       count(*) FILTER (WHERE result_status='SUCCEEDED')::int AS succeeded,
       count(*) FILTER (WHERE status='DENIED')::int AS denied,
       count(*)::int AS total
     FROM tool_invocations WHERE session_id=$1`,
    [sessionId],
  )).rows[0];
  return {
    session: session && { session_id: session.session_id, status: session.status, revocation_epoch: session.revocation_epoch, grant_id: session.grant_id },
    lease: lease && { lease_id: lease.lease_id, status: lease.status, lease_generation: lease.lease_generation, revocation_epoch: lease.revocation_epoch },
    runs: runs.map((row) => ({
      id: row.id,
      status: row.status,
      result: row.result,
      role_package_digest: row.role_package_digest,
      artifact_digest: row.artifact_digest,
      assembly_digest: row.assembly_digest,
      termination: row.termination,
    })),
    invocations: counts,
  };
}

async function decisionsFor(sessionId) {
  const { rows } = await pool.query(
    `SELECT id, decision, reason, action, tenant_id, decided_at,
            environment->>'policyId' AS policy_id,
            environment->>'grantId' AS grant_id,
            environment->>'revocationEpoch' AS revocation_epoch,
            environment->>'grantStatus' AS grant_status
       FROM authorization_decisions
      WHERE environment->>'sessionId'=$1
      ORDER BY decided_at ASC`,
    [sessionId],
  );
  return rows;
}

async function auditsFor(decisionId) {
  const { rows } = await pool.query(
    `SELECT action, allowed, data_scope FROM authz_log
      WHERE data_scope IS NOT NULL AND left(btrim(data_scope),1)='{'
        AND (data_scope::jsonb)->>'decisionId'=$1
      ORDER BY id`,
    [decisionId],
  );
  return rows.map((row) => {
    const scope = typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope;
    return { action: row.action, allowed: row.allowed, event: scope.event ?? null, origin: scope.origin ?? null, scope: redact(scope) };
  });
}

function revokeCtx(actor, requestId) {
  return { principalId: actor, tenantIds: [TENANT_A], requestId, source: 'p007c-lab' };
}

function sessionDecisionOf(response) {
  return response.body?.result?.structuredContent?.error?.details?.sessionDecision
    ?? response.body?.result?.structuredContent?.sessionDecision
    ?? null;
}

async function caseRevokeAuthorityOnly() {
  const id = 'c1-revoke-c-only';
  const ids = idsOf('c1');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedSubscription(client, ids);
    await seedAssignment(client, ids);
    await seedSession(client, ids);
    await seedRun(client, ids);
    const sessionBefore = await rowOf('market_session', 'session_id', ids.sessionId);
    const leaseBefore = await rowOf('market_lease', 'lease_id', ids.leaseId);
    const runBefore = await rowOf('task_run', 'id', ids.runId);
    const bindingBefore = plain((await pool.query(
      'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY binding_id',
      [ids.runId],
    )).rows);
    const assignmentBefore = await rowOf('runtime_assignments', 'id', ids.assignmentId);
    const releaseBefore = await rowOf('package_release', 'id', RELEASE_ID);
    const artifactBefore = await rowOf('build_artifact', 'id', ARTIFACT_ID);
    await clearAudit();
    const revoked = await revokeGrant(pool, revokeCtx('c.lab.c1', `lab-c1-${ids.suffix}`), {
      tenantId: TENANT_A, grantId: ids.grantId, reason: 'lab C revoke authority only',
    });
    const writes = await auditRows();
    const grant = await rowOf('market_grant', 'grant_id', ids.grantId);
    const subscription = await rowOf('market_subscription', 'subscription_id', ids.subscriptionId);
    const outbox = (await pool.query(
      `SELECT event_type, payload FROM outbox_events
        WHERE aggregate_type='market_grant' AND aggregate_id=$1 AND event_type='market.grant.revoked.v1'
        ORDER BY id`,
      [ids.grantId],
    )).rows.map((row) => ({ event_type: row.event_type, payload: plain(row.payload) }));
    const audit = (await pool.query(
      `SELECT user_id, action, data_scope FROM authz_log WHERE action='mkt.grant.revoke' AND resource=$1 ORDER BY id`,
      [`market:grant:${ids.grantId}`],
    )).rows.map((row) => ({
      user_id: row.user_id,
      action: row.action,
      scope: plain(typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope),
    }));
    const replay = await revokeGrant(pool, revokeCtx('c.lab.c1', `lab-c1-replay-${ids.suffix}`), {
      tenantId: TENANT_A, grantId: ids.grantId, reason: 'lab C revoke replay',
    });
    const grantAfterReplay = await rowOf('market_grant', 'grant_id', ids.grantId);
    const outboxAfterReplay = Number((await pool.query(
      `SELECT count(*)::int AS n FROM outbox_events
        WHERE aggregate_type='market_grant' AND aggregate_id=$1 AND event_type='market.grant.revoked.v1'`,
      [ids.grantId],
    )).rows[0].n);
    const auditAfterReplay = Number((await pool.query(
      `SELECT count(*)::int AS n FROM authz_log WHERE action='mkt.grant.revoke' AND resource=$1`,
      [`market:grant:${ids.grantId}`],
    )).rows[0].n);
    const payloadKeys = outbox[0] ? Object.keys(outbox[0].payload).sort() : [];
    const ok = revoked.idempotentReplay === false
      && grant.status === 'REVOKED'
      && Number(grant.revocation_epoch) === 2
      && Number(grant.revision) === 2
      && subscription.status === 'REVOKED'
      && Number(subscription.revision) === 2
      && writes.length === 0
      && outbox.length === 1
      && JSON.stringify(payloadKeys) === JSON.stringify([...OUTBOX_FIELDS].sort())
      && outbox[0].payload.revocationEpoch === 2
      && outbox[0].payload.grantId === ids.grantId
      && audit.length === 1
      && audit[0].scope.reason === 'GRANT_REVOKED'
      && audit[0].scope.dataScope.cascadeRemoved === true
      && JSON.stringify(await rowOf('market_session', 'session_id', ids.sessionId)) === JSON.stringify(sessionBefore)
      && JSON.stringify(await rowOf('market_lease', 'lease_id', ids.leaseId)) === JSON.stringify(leaseBefore)
      && JSON.stringify(await rowOf('task_run', 'id', ids.runId)) === JSON.stringify(runBefore)
      && JSON.stringify(plain((await pool.query(
        'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY binding_id',
        [ids.runId],
      )).rows)) === JSON.stringify(bindingBefore)
      && JSON.stringify(await rowOf('runtime_assignments', 'id', ids.assignmentId)) === JSON.stringify(assignmentBefore)
      && JSON.stringify(await rowOf('package_release', 'id', RELEASE_ID)) === JSON.stringify(releaseBefore)
      && JSON.stringify(await rowOf('build_artifact', 'id', ARTIFACT_ID)) === JSON.stringify(artifactBefore)
      && replay.idempotentReplay === true
      && Number(grantAfterReplay.revocation_epoch) === 2
      && Number(grantAfterReplay.revision) === 2
      && outboxAfterReplay === 1
      && auditAfterReplay === 1;
    record(id, 'C revokeGrant 只写 Grant/订阅/审计/outbox，会话租约 TaskRun 零更新，重放不二次递增', ok ? 'PASS' : 'FAIL', {
      revoked: { status: revoked.grant?.status, revocationEpoch: revoked.grant?.revocationEpoch, revision: revoked.grant?.revision, idempotentReplay: revoked.idempotentReplay },
      grant: { status: grant.status, revocation_epoch: grant.revocation_epoch, revision: grant.revision },
      subscription: { status: subscription.status, revision: subscription.revision },
      writes, outbox, audit, replay: { idempotentReplay: replay.idempotentReplay },
      sessionStatus: sessionBefore.status,
      runStatus: runBefore.status,
      releaseDigest: releaseBefore.content_digest,
      artifactDigest: artifactBefore.content_digest,
    });
  } catch (error) {
    record(id, 'C revokeGrant 只写 C 授权状态', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseRealDeny() {
  const id = 'c2-real-deny';
  const ids = idsOf('c2');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedAssignment(client, ids);
    await seedSession(client, ids);
    await seedRun(client, ids);
    const token = (await issueNode(NODE_A)).token;
    const adminToken = issueToken(ADMIN, { env: process.env });
    const before = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const permit = await qmsCall(token, ids, 'P-ALLOW');
    const afterPermit = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const permitDecisions = await decisionsFor(ids.sessionId);
    const oldAllow = permitDecisions.find((row) => row.decision === 'PERMIT') ?? null;
    await clearAudit();
    const revoked = await revokeGrant(pool, revokeCtx('c.lab.c2', `lab-c2-${ids.suffix}`), {
      tenantId: TENANT_A, grantId: ids.grantId, reason: 'lab C revoke then real deny',
    });
    const writesDuringRevoke = await auditRows();
    const sessionStillReady = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const oldAllowReplay = await http('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, adminToken, {
      decisionId: oldAllow?.id,
    });
    const afterOldAllow = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    await clearAudit();
    const denied = await qmsCall(token, ids, 'P-AFTER-REVOKE');
    const afterDeny = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const decisions = await decisionsFor(ids.sessionId);
    const stop = [...decisions].reverse().find((row) => row.decision === 'DENY' && row.reason === 'GRANT_REVOKED') ?? null;
    const hook = sessionDecisionOf(denied);
    const consumeWrites = await auditRows();
    const sessionApi = stop ? await http('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, adminToken, {
      decisionId: stop.id, taskRunId: ids.runId,
    }) : null;
    const afterReplay = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const stopAudits = stop ? await auditsFor(stop.id) : [];
    const oldAllowRow = oldAllow ? (await pool.query(
      `SELECT decision, environment->>'revocationEpoch' AS epoch FROM authorization_decisions WHERE id=$1`,
      [oldAllow.id],
    )).rows[0] : null;
    const run = afterDeny.runs[0];
    const ok = permit.status === 200
      && permit.body?.result?.isError === false
      && afterPermit.session?.status === 'READY'
      && oldAllow
      && revoked.idempotentReplay === false
      && writesDuringRevoke.length === 0
      && sessionStillReady.session?.status === 'READY'
      && sessionStillReady.lease?.status === 'ACTIVE'
      && sessionStillReady.runs[0]?.status === 'RUNNING'
      && oldAllowReplay.status === 200
      && oldAllowReplay.body?.action === 'DECISION_NOT_DENY'
      && afterOldAllow.session?.status === 'READY'
      && denied.body?.result?.isError === true
      && stop
      && stop.id !== oldAllow.id
      && stop.policy_id === 'pol.grant.revoked.stop'
      && stop.grant_id === ids.grantId
      && String(stop.revocation_epoch) === '2'
      && afterDeny.session?.status === 'TERMINATED'
      && afterDeny.lease?.status === 'REVOKED'
      && run?.status === 'TERMINATION_REQUESTED'
      && Number(afterDeny.invocations.succeeded) === 1
      && JSON.stringify(run?.result) === JSON.stringify(before.runs[0]?.result)
      && run?.assembly_digest === before.runs[0]?.assembly_digest
      && (hook?.action === 'TERMINATE_SESSION_AND_LEASE' || sessionApi?.body?.action === 'TERMINATE_SESSION_AND_LEASE')
      && (sessionApi?.body?.idempotentReplay === true || sessionApi?.body?.applied === true)
      && sessionApi?.body?.decisionId === stop.id
      && Number(afterReplay.session?.revocation_epoch) === Number(afterDeny.session?.revocation_epoch)
      && Number(afterReplay.lease?.lease_generation) === Number(afterDeny.lease?.lease_generation)
      && oldAllowRow?.decision === 'PERMIT'
      && stopAudits.some((row) => row.event === 'SESSION_GRANT_DECISION_TERMINATED');
    record(id, '撤权后真实 QMS 工具门新 DENY，B 消费终止会话/租约/TaskRun，旧 ALLOW 不重放', ok ? 'PASS' : 'FAIL', {
      permit: { status: permit.status, isError: permit.body?.result?.isError ?? null },
      oldAllow, writesDuringRevoke, oldAllowReplay, denied, hook, stop, sessionApi,
      before, afterPermit, sessionStillReady, afterDeny, afterReplay,
      consumeTables: [...new Set(consumeWrites.map((row) => row.table_name))].sort(),
      stopAudits, oldAllowRow,
    });
  } catch (error) {
    record(id, '撤权后真实新 DENY', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseDenyOnly() {
  const id = 'c3-deny-only-not-found';
  const ids = idsOf('c3nf');
  ids.grantId = `agr.missing.${ids.suffix}`;
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: 'agr.other.for.c3nf' });
    await seedAssignment(client, { id: ids.assignmentId, grantId: 'agr.other.for.c3nf' });
    await seedSession(client, ids);
    await seedRun(client, ids);
    const token = (await issueNode(NODE_A)).token;
    const beforeInvocations = Number((await pool.query(
      'SELECT count(*)::int AS n FROM tool_invocations WHERE session_id=$1',
      [ids.sessionId],
    )).rows[0].n);
    const before = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const response = await qmsCall(token, ids);
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const decision = (await decisionsFor(ids.sessionId)).at(-1) ?? null;
    const ok = response.body?.result?.isError === true
      && decision?.policy_id === 'pol.grant.not_found.deny'
      && decision?.reason === 'GRANT_NOT_FOUND'
      && after.session?.status === 'READY'
      && after.lease?.status === 'ACTIVE'
      && after.runs[0]?.status === 'RUNNING'
      && Number(after.invocations.succeeded) === 0
      && !sessionDecisionOf(response);
    record(id, 'GRANT_NOT_FOUND DENY_ONLY：拒绝本次调用，不终止，无成功执行', ok ? 'PASS' : 'FAIL', {
      response, before, after, decision, invocationsBefore: beforeInvocations,
    });
  } catch (error) {
    record(id, 'GRANT_NOT_FOUND DENY_ONLY', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseSubjectMismatch() {
  const id = 'c4-subject-mismatch';
  const ids = idsOf('c4sub');
  const client = await pool.connect();
  try {
    await pool.query(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,NULL,'allow')`,
      [`runtime:node:${NODE_OTHER}`, 'qms-tool:*', QMS_PERMISSION_REF],
    );
    await seedGrant(client, { grantId: ids.grantId, position: 'pos.only-grantee' });
    await seedAssignment(client, { ...ids, position: 'pos.only-grantee' });
    await seedSession(client, ids, POSITION);
    await seedRun(client, ids);
    const token = (await issueNode(NODE_OTHER)).token;
    const before = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const response = await qmsCall(token, ids);
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const decision = (await decisionsFor(ids.sessionId)).at(-1) ?? null;
    const ok = response.body?.result?.isError === true
      && decision?.reason === 'GRANT_SUBJECT_MISMATCH'
      && decision?.policy_id === 'pol.grant.subject_mismatch.deny'
      && decision?.grant_id === ids.grantId
      && after.session?.status === 'READY'
      && after.lease?.status === 'ACTIVE'
      && after.runs[0]?.status === 'RUNNING'
      && Number(after.invocations.succeeded) === 0
      && !sessionDecisionOf(response);
    record(id, '同租户非 Grant 岗位节点自有 policy：GRANT_SUBJECT_MISMATCH DENY_ONLY，不终止', ok ? 'PASS' : 'FAIL', {
      callerNode: NODE_OTHER,
      grantPosition: 'pos.only-grantee',
      sessionPosition: POSITION,
      response, before, after, decision,
    });
  } catch (error) {
    record(id, 'GRANT_SUBJECT_MISMATCH', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseCrossTenant(adminBToken, viewerToken) {
  const id = 'c4-cross-tenant';
  const ids = idsOf('c4xt');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedAssignment(client, ids);
    await seedSession(client, ids);
    await seedRun(client, ids);
    const countInvocations = async () => Number((await pool.query(
      'SELECT count(*)::int AS n FROM tool_invocations WHERE session_id=$1',
      [ids.sessionId],
    )).rows[0].n);
    const beforeInvocations = await countInvocations();
    const before = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const anon = await app.inject({
      method: 'POST',
      url: QMS_MCP_HTTP_PATH,
      headers: { [QMS_SESSION_ID_HEADER]: ids.sessionId, [QMS_TASK_ID_HEADER]: ids.runId, 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: QMS_TOOL_NAME, arguments: { productNo: 'X' } } },
    });
    let anonBody = null;
    try { anonBody = anon.body ? JSON.parse(anon.body) : null; } catch { anonBody = { raw: anon.body }; }
    const ritB = await issueNode(NODE_B, 'dshres.tenant-b');
    const cross = await qmsCall(ritB.token, ids, 'X');
    const afterCrossInvocations = await countInvocations();
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const manifestCross = await http('GET', `/api/v1/market/sessions/${ids.sessionId}/manifest?resourceId=${RESOURCE_A}`, adminBToken);
    const manifestViewer = await http('GET', `/api/v1/market/sessions/${ids.sessionId}/manifest?resourceId=${RESOURCE_A}`, viewerToken);
    const qmsOk = anon.statusCode === 401
      && (cross.status === 401 || cross.status === 403)
      && afterCrossInvocations === beforeInvocations
      && after.session?.status === 'READY'
      && after.lease?.status === 'ACTIVE'
      && Number(after.invocations.succeeded) === 0;
    const readOk = manifestCross.status === 404 && (manifestViewer.status === 403 || manifestViewer.status === 401);
    record(id, '跨租户/未认证 QMS 与 Manifest 失败关闭，无 tool invocation，不终止', qmsOk && readOk ? 'PASS' : 'FAIL', {
      anonymous: { status: anon.statusCode, body: redact(anonBody) },
      crossTenantQms: cross,
      manifestCross, manifestViewer,
      invocationsBefore: beforeInvocations,
      invocationsAfter: afterCrossInvocations,
      before, after,
    });
  } catch (error) {
    record(id, '跨租户失败关闭', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseAssignments(adminToken) {
  const id = 'c5-assignment-drain';
  const affected = idsOf('c5a');
  const other = idsOf('c5b');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: affected.grantId, position: 'pos.c5.affected' });
    await seedGrant(client, { grantId: other.grantId, position: 'pos.c5.other' });
    await seedAssignment(client, { ...affected, position: 'pos.c5.affected' });
    await seedAssignment(client, { ...other, position: 'pos.c5.other' });
    await seedSession(client, affected, 'pos.c5.affected');
    await seedSession(client, other, 'pos.c5.other');
    const affectedVersion = await seedAssembledTaskDefinitionFixture(pool, {
      assignmentId: affected.assignmentId,
      taskDefinitionId: `td.p007c.${affected.suffix}`,
      versionLabel: 'v1',
    });
    const otherVersion = await seedAssembledTaskDefinitionFixture(pool, {
      assignmentId: other.assignmentId,
      taskDefinitionId: `td.p007c.${other.suffix}`,
      versionLabel: 'v1',
    });
    const countFor = async (assignmentId) => Number((await pool.query(
      'SELECT count(*)::int AS n FROM task_run WHERE assignment_id=$1',
      [assignmentId],
    )).rows[0].n);
    await revokeGrant(pool, revokeCtx('c.lab.c5', `lab-c5-${affected.suffix}`), {
      tenantId: TENANT_A, grantId: affected.grantId, reason: 'lab C assignment drain',
    });
    const affectedBefore = await countFor(affected.assignmentId);
    const otherBefore = await countFor(other.assignmentId);
    const rejected = await http('POST', '/api/v1/task-runs', adminToken, {
      id: affected.runId,
      assignmentId: affected.assignmentId,
      taskDefinitionVersionId: affectedVersion,
      leaseId: affected.leaseId,
      marketSessionId: affected.sessionId,
      input: { prompt: affected.runId },
    });
    const affectedAfterReject = await countFor(affected.assignmentId);
    const affectedAssignment = await rowOf('runtime_assignments', 'id', affected.assignmentId);
    const accepted = await http('POST', '/api/v1/task-runs', adminToken, {
      id: other.runId,
      assignmentId: other.assignmentId,
      taskDefinitionVersionId: otherVersion,
      leaseId: other.leaseId,
      marketSessionId: other.sessionId,
      input: { prompt: other.runId },
    });
    const otherAfter = await countFor(other.assignmentId);
    const otherAssignment = await rowOf('runtime_assignments', 'id', other.assignmentId);
    const otherRun = await rowOf('task_run', 'id', other.runId);
    const ok = affectedBefore === 0
      && rejected.status === 409
      && rejected.body?.error?.code === 'ASSIGNMENT_GRANT_REVOKED'
      && affectedAfterReject === 0
      && affectedAssignment.state === 'draining'
      && affectedAssignment.accept_new_tasks === false
      && otherBefore === 0
      && accepted.status === 200
      && otherAfter === 1
      && otherRun?.assignment_id === other.assignmentId
      && otherAssignment.state === 'ready'
      && otherAssignment.accept_new_tasks === true
      && otherAssignment.observed_grant_status === 'ACTIVE';
    record(id, '受影响 Assignment 投影 draining 且新 TaskRun 0 行；另一 Grant 仍可创建 TaskRun', ok ? 'PASS' : 'FAIL', {
      rejected, accepted: { status: accepted.status, id: accepted.body?.id ?? null, code: accepted.body?.error?.code ?? null },
      affectedAssignment: {
        state: affectedAssignment?.state,
        accept_new_tasks: affectedAssignment?.accept_new_tasks,
        observed_grant_status: affectedAssignment?.observed_grant_status,
        grant_revision_at_create: affectedAssignment?.grant_revision_at_create,
      },
      otherAssignment: {
        state: otherAssignment?.state,
        accept_new_tasks: otherAssignment?.accept_new_tasks,
        observed_grant_status: otherAssignment?.observed_grant_status,
      },
      counts: { affectedBefore, affectedAfterReject, otherBefore, otherAfter },
    });
  } catch (error) {
    record(id, 'Assignment 投影', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseB10() {
  const id = 'c6-b10-subscription';
  const ids = idsOf('c6b10');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedSubscription(client, ids);
    await seedSession(client, ids);
    const grantBefore = await rowOf('market_grant', 'grant_id', ids.grantId);
    const subBefore = await rowOf('market_subscription', 'subscription_id', ids.subscriptionId);
    const sessionBefore = await rowOf('market_session', 'session_id', ids.sessionId);
    await client.query(`
      CREATE OR REPLACE FUNCTION test_c_lab_fail_subscription_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'TEST_P0_07_C_SUBSCRIPTION_FAILURE';
      END;
      $$`);
    await client.query('DROP TRIGGER IF EXISTS trg_test_c_lab_fail_subscription ON market_subscription');
    await client.query(
      `CREATE TRIGGER trg_test_c_lab_fail_subscription
         BEFORE UPDATE ON market_subscription
         FOR EACH ROW EXECUTE FUNCTION test_c_lab_fail_subscription_update()`,
    );
    await clearAudit();
    let failure = null;
    try {
      await revokeGrant(pool, revokeCtx('c.lab.b10', `lab-b10-${ids.suffix}`), {
        tenantId: TENANT_A, grantId: ids.grantId, reason: 'b10 failure injection',
      });
    } catch (error) {
      failure = String(error?.message || error);
    }
    const writes = await auditRows();
    const outboxDuringFailure = Number((await pool.query(
      `SELECT count(*)::int AS n FROM outbox_events
        WHERE aggregate_type='market_grant' AND aggregate_id=$1 AND event_type='market.grant.revoked.v1'`,
      [ids.grantId],
    )).rows[0].n);
    const auditDuringFailure = Number((await pool.query(
      `SELECT count(*)::int AS n FROM authz_log WHERE action='mkt.grant.revoke' AND resource=$1`,
      [`market:grant:${ids.grantId}`],
    )).rows[0].n);
    const grantDuringFailure = await rowOf('market_grant', 'grant_id', ids.grantId);
    const subDuringFailure = await rowOf('market_subscription', 'subscription_id', ids.subscriptionId);
    await client.query('DROP TRIGGER IF EXISTS trg_test_c_lab_fail_subscription ON market_subscription');
    const retried = await revokeGrant(pool, revokeCtx('c.lab.b10', `lab-b10-retry-${ids.suffix}`), {
      tenantId: TENANT_A, grantId: ids.grantId, reason: 'b10 retry after fix',
    });
    const replay = await revokeGrant(pool, revokeCtx('c.lab.b10', `lab-b10-replay-${ids.suffix}`), {
      tenantId: TENANT_A, grantId: ids.grantId, reason: 'b10 idempotent replay',
    });
    const grantAfter = await rowOf('market_grant', 'grant_id', ids.grantId);
    const subAfter = await rowOf('market_subscription', 'subscription_id', ids.subscriptionId);
    const sessionAfter = await rowOf('market_session', 'session_id', ids.sessionId);
    const outboxAfter = Number((await pool.query(
      `SELECT count(*)::int AS n FROM outbox_events
        WHERE aggregate_type='market_grant' AND aggregate_id=$1 AND event_type='market.grant.revoked.v1'`,
      [ids.grantId],
    )).rows[0].n);
    const ok = failure && failure.includes('TEST_P0_07_C_SUBSCRIPTION_FAILURE')
      && JSON.stringify(grantDuringFailure) === JSON.stringify(grantBefore)
      && JSON.stringify(subDuringFailure) === JSON.stringify(subBefore)
      && outboxDuringFailure === 0
      && auditDuringFailure === 0
      && writes.length === 0
      && JSON.stringify(sessionAfter) === JSON.stringify(sessionBefore)
      && retried.idempotentReplay === false
      && grantAfter.status === 'REVOKED'
      && Number(grantAfter.revocation_epoch) === 2
      && subAfter.status === 'REVOKED'
      && outboxAfter === 1
      && replay.idempotentReplay === true
      && Number(grantAfter.revision) === 2;
    record(id, '订阅更新失败整笔回滚，解除后重试成功且再次调用幂等', ok ? 'PASS' : 'FAIL', {
      failure, writes, outboxDuringFailure, auditDuringFailure,
      grantDuringFailure: { status: grantDuringFailure.status, revocation_epoch: grantDuringFailure.revocation_epoch },
      retried: { idempotentReplay: retried.idempotentReplay, revocationEpoch: retried.grant?.revocationEpoch },
      replay: { idempotentReplay: replay.idempotentReplay },
      grantAfter: { status: grantAfter.status, revocation_epoch: grantAfter.revocation_epoch, revision: grantAfter.revision },
      subscriptionAfter: { status: subAfter.status, revision: subAfter.revision },
      sessionStatus: sessionAfter.status,
    });
  } catch (error) {
    record(id, 'B10 订阅失败回滚', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    await client.query('DROP TRIGGER IF EXISTS trg_test_c_lab_fail_subscription ON market_subscription').catch(() => {});
    await client.query('DROP FUNCTION IF EXISTS test_c_lab_fail_subscription_update()').catch(() => {});
    client.release();
  }
}

async function casePdpUnreachable() {
  const id = 'c6-pdp-unreachable';
  const ids = idsOf('c6pdp');
  const client = await pool.connect();
  let renamed = false;
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedAssignment(client, ids);
    await seedSession(client, ids);
    await seedRun(client, ids);
    const token = (await issueNode(NODE_A)).token;
    const before = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const businessBefore = Number((await pool.query(
      `SELECT count(*)::int AS n FROM tool_invocations WHERE session_id=$1 AND result_status='SUCCEEDED'`,
      [ids.sessionId],
    )).rows[0].n);
    await client.query('ALTER TABLE policy RENAME TO policy_p007c_hidden');
    renamed = true;
    const response = await qmsCall(token, ids, 'P-PDP-DOWN');
    await client.query('ALTER TABLE policy_p007c_hidden RENAME TO policy');
    renamed = false;
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const businessAfter = Number((await pool.query(
      `SELECT count(*)::int AS n FROM tool_invocations WHERE session_id=$1 AND result_status='SUCCEEDED'`,
      [ids.sessionId],
    )).rows[0].n);
    const reason = response?.body?.result?.structuredContent?.error?.details?.reasonCode
      ?? response?.body?.error?.code
      ?? null;
    const ok = businessAfter === businessBefore
      && after.session?.status === 'READY'
      && after.lease?.status === 'ACTIVE'
      && after.runs[0]?.status === 'RUNNING'
      && JSON.stringify(after.runs[0]?.result) === JSON.stringify(before.runs[0]?.result)
      && (reason === 'AUTHORIZATION_UNAVAILABLE' || reason === 'TOOL_AUTHORIZATION_UNAVAILABLE');
    record(id, 'PDP policy 表不可读：无成功执行、无新业务结果、会话不终止', ok ? 'PASS' : 'FAIL', {
      injection: 'ALTER TABLE policy RENAME TO policy_p007c_hidden',
      response, reason, before, after, businessBefore, businessAfter,
    });
  } catch (error) {
    record(id, 'PDP 不可达', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    if (renamed) await client.query('ALTER TABLE policy_p007c_hidden RENAME TO policy').catch(() => {});
    client.release();
  }
}

function renderReport(summary) {
  const lines = [
    '# P0-07 C 联合 LAB 报告',
    '',
    `- 执行树：临时分支 \`lab/p0-07-c-verify\` @ \`${summary.tree}\`。`,
    '- 该树是 `git fetch` 后的 mainline `origin/feat/eaagp001-ontology-skill` 再合并 PR #156 head `f5c7acc`。没有推回 PR #156，没有改产品代码。',
    `- 已获取的 mainline：\`${summary.mainline}\`。`,
    `- 认证：\`AUTH_DISABLED=${summary.authDisabled}\`。QMS 走 \`buildGovernanceApp\` 注册的工具门，Decision 由 PDP 现铸。脚本不调用 \`recordToolDecision\`。`,
    `- 数据库：${summary.databaseMode} / ${summary.postgres}`,
    `- 迁移：${summary.migrations.count} 个文件，末项 \`${summary.migrations.last}\`。`,
    `- 路由：\`${summary.qmsPath}\` registered=${summary.qmsRouteRegisteredByBuildGovernanceApp}。`,
    `- 结论计数：PASS ${summary.counts.pass} / FAIL ${summary.counts.fail} / NOT RUN ${summary.counts.notRun}。`,
    '',
    '| id | verdict | title |',
    '|---|---|---|',
    ...summary.results.map((item) => `| ${item.id} | ${item.verdict} | ${item.title.replace(/\|/g, '/')} |`),
    '',
    '请求、响应和库快照在 `evidence/results.json`。nonce 和 token 已脱敏。',
    '',
    '## 覆盖',
    '',
    '- c1：真实 `revokeGrant`。断言 Grant CAS REVOKED、epoch+1、revision+1、审计、outbox 七字段、订阅 REVOKED。写触发器证明撤权事务没有更新 session/lease/task_run/binding/assignment/decision。历史 Release/Artifact/TaskRun 行不变。第二次调用幂等。',
    '- c2：撤权前真实 QMS 调用得到 PERMIT。撤权后旧 ALLOW 经 session-api 返回 `DECISION_NOT_DENY`。随后同一会话的真实 QMS 调用现铸 `GRANT_REVOKED` / `pol.grant.revoked.stop`。生产工具门用与 session-api 相同的消费函数终止会话和租约，并把 TaskRun 收到 `TERMINATION_REQUESTED`。session-api 再消费同一 Decision ID。',
    '- c3：缺失 Grant 的真实 QMS 调用得到 `GRANT_NOT_FOUND` DENY_ONLY。',
    '- c4：持有自身 qms policy、但会话岗位不是 Grant 岗位的节点得到 `GRANT_SUBJECT_MISMATCH`。跨租户节点和未认证调用被拒绝。跨租户 human 读 Manifest 为 404。',
    '- c5：撤权后向受影响 Assignment 创建 TaskRun，走 RUN 的 Grant 拒绝和 draining 投影。另一 Grant 的 Assignment 仍创建出新 TaskRun。',
    '- c6：订阅 BEFORE UPDATE 触发器抛错，撤权整笔回滚；去掉触发器后重试成功，再调用幂等。PDP 读取的 `policy` 表在调用期间被改名，真实 QMS 调用失败关闭，随后表名恢复。',
    '',
    '## 观察',
    '',
    '- 工具门到达后的 DENY（`GRANT_NOT_FOUND`、`GRANT_SUBJECT_MISMATCH`）会写一行 `tool_invocations.status=DENIED`，`result_status` 不是 `SUCCEEDED`，适配器没有执行，会话保持 READY。跨租户和未认证请求在工具门之前被拒绝，`tool_invocations` 行数保持 0。',
    '- PDP 的 `policy` 表被改名时，QMS HTTP 状态是 200，JSON-RPC 结果里的 reason 是 `AUTHORIZATION_UNAVAILABLE`。没有成功执行，TaskRun 结果和会话状态都没有变。这不是产品缺陷记录；C 撤权路径按上述断言通过。',
    '',
    '## NOT RUN',
    '',
    '- 真实 RIT 设备证书、真实 QMS MySQL、真实 ERP。本 LAB 的 QMS 适配器是 `QMS_DB_MODE=mock`。ERP HTTP 工具门没有单独调用；QMS 与 ERP 共用 `evaluateToolDecision`。',
    '- `GRANT_TENANT_REQUIRED` 没有从 QMS/ERP 工具门打到：这两条生产路径在认证主体上总是带租户。未另造一条绕过工具门的 Decision。',
    '- 生产、12-25 部署窗口、PG16、UI、完整 `npm test`。',
    '- 不构成 M3 或生产准入。',
  ];
  return `${lines.filter((line) => line !== undefined).join('\n')}\n`;
}

async function main() {
  mkdirSync(EVIDENCE, { recursive: true });
  setEnv();
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const shortcut = ['recordTool', 'Decision('].join('');
  if (source.includes(shortcut)) throw new Error('lab must not call the decision write shortcut');
  dbConfig = await openDatabase();
  const client = new Client(dbConfig);
  await client.connect();
  await migrate(client);
  await seedWorld(client);
  await installWriteAudit(client);
  pgVersion = (await client.query('SELECT version() AS v')).rows[0].v;
  await client.end();
  pool = new Pool({ ...dbConfig, max: 8 });
  app = buildGovernanceApp(pool, Fastify({ logger: false }));
  await app.ready();
  const adminBToken = issueToken(ADMIN_B, { env: process.env });
  const viewerToken = issueToken(VIEWER, { env: process.env });
  const adminToken = issueToken(ADMIN, { env: process.env });
  const qmsRoutes = app.printRoutes({ commonPrefix: false });
  await caseRevokeAuthorityOnly();
  await caseRealDeny();
  await caseDenyOnly();
  await caseSubjectMismatch();
  await caseCrossTenant(adminBToken, viewerToken);
  await caseAssignments(adminToken);
  await caseB10();
  await casePdpUnreachable();
  record('c-not-run-external', '真实 RIT/QMS/ERP、生产、PG16、UI、完整 npm test、GRANT_TENANT_REQUIRED 工具门', 'NOT RUN', {
    note: '这些项不在本次本地 lab 的执行范围内。',
  });
  const summary = {
    tree: treeSha(),
    pr156: 'f5c7acc15cd51e87d685d181b6730016ee5b3cdf',
    mainline: mainlineSha(),
    authDisabled: process.env.AUTH_DISABLED,
    qmsPath: QMS_MCP_HTTP_PATH,
    qmsRouteRegisteredByBuildGovernanceApp: qmsRoutes.includes(QMS_MCP_HTTP_PATH),
    recordToolDecisionCalled: false,
    migrations: { count: migrations.length, last: migrations.at(-1) },
    databaseMode,
    postgres: pgVersion,
    toolDigest: TOOL_DIGEST,
    counts: {
      pass: results.filter((item) => item.verdict === 'PASS').length,
      fail: results.filter((item) => item.verdict === 'FAIL').length,
      notRun: results.filter((item) => item.verdict === 'NOT RUN').length,
    },
    results,
  };
  writeFileSync(join(EVIDENCE, 'results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(join(HERE, 'report.md'), renderReport(summary));
  console.log(JSON.stringify(summary.counts));
  console.log(summary.tree);
}

try {
  await main();
} finally {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  if (dockerContainer) await runDocker(['rm', '-f', dockerContainer]).catch(() => {});
}
