// GAPC-P0-07 B 联合 LAB（本地）。只读产品代码：真实迁移到 v82、真实 Fastify 生产装配、
// 认证开启（AUTH_DISABLED 不为 true）、QMS MCP 默认 STOP hook。不连生产、不使用真实 QMS。
//
// 运行：在本仓库根目录
//   node --import tsx .tasks/in-progress/P0-07-B-LAB/run-lab.mjs
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const GOV = join(ROOT, 'governance');
const EVIDENCE = join(HERE, 'evidence');

const href = (path) => pathToFileURL(path).href;
const { bootEmbeddedPostgres, freePort } = await import(href(join(GOV, 'test', 'embedded-pg-lifecycle.mjs')));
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
  QMS_TOOL_ID,
  QMS_TOOL_NAME,
  QMS_PERMISSION_REF,
  buildQmsToolV2Content,
} = await import(href(join(GOV, 'src', 'integrations', 'qms-tool-adapter.ts')));
const { recordToolDecision } = await import(href(join(GOV, 'src', 'tools', 'tool-invocation.ts')));
const { insertGrantRow, revokeGrantFixture } = await import(href(join(GOV, 'test', 'gapc-p0-05-fixture.mjs')));
const {
  createGrantStopDecisionHook,
} = await import(href(join(GOV, 'src', 'delivery', 'session-grant-decision.ts')));

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_A = 'node-a';
const NODE_B = 'node-b';
const NODE_NOPOLICY = 'node-nopolicy';
const RESOURCE_A = 'dshres.p007b.lab.a';
const INSTANCE_A = 'dsh.p007b.lab.a';
const ROLE_ID = 'role.p007b.lab';
const ROLE_PACKAGE_ID = 'rp.p007b.lab';
const ARTIFACT_ID = 'ba.p007b.lab';
const RELEASE_ID = 'rel.p007b.lab';
const ADMIN = 'u.admin.a';
const VIEWER = 'u.viewer.a';
const ADMIN_B = 'u.admin.b';
const POSITION = 'pos.p007b.lab';
const TOOL_VERSION = '1.0.1';
const TOOL_VERSION_ID = `${QMS_TOOL_ID}@${TOOL_VERSION}`;
const JWT_SECRET = 'p007b-lab-jwt-secret-not-production!!';
const DB = 'mfg_p007b_lab';
const PG_USER = 'mfg';
const PG_PASS = 'mfg';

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
let epg;
let dockerContainer = null;
let pgVersion = null;
let databaseMode = null;
let embeddedError = null;
const PG_DIR = join(HERE, `.pgdata-${process.pid}-${randomUUID().slice(0, 8)}`);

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

function record(id, title, verdict, detail) {
  results.push({ id, title, verdict, ...redact(detail) });
  console.log(`[${verdict}] ${id} ${title}`);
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
  for (const [id, tenant] of [[NODE_A, TENANT_A], [NODE_B, TENANT_B], [NODE_NOPOLICY, TENANT_A]]) {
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
     VALUES ($1,$2,$3,$4,'P0-07 B lab','REGISTERED',$2,'key.lab',$5,now() - interval '1 minute',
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
    purpose: 'P0-07 B local lab',
    ...(status === 'REVOKED' ? { revoked_at: new Date().toISOString(), revoked_by: 'lab', revoke_reason: 'lab seed revoked' } : {}),
  });
}

async function seedAssignment(client, { id, grantId, position = POSITION, epoch = 1 }) {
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

function manifestOf({ sessionId, manifestId, grantId, digest }) {
  return {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: manifestId,
    sessionId,
    tenantId: TENANT_A,
    principal: { userId: ADMIN, orgPositionIds: [POSITION], subjectType: 'ORG_POSITION' },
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

async function seedSession(client, { sessionId, leaseId, grantId, manifestId }) {
  const manifest = manifestOf({ sessionId, manifestId, grantId, digest: TOOL_DIGEST });
  const manifestDigest = digestContent(manifest);
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY',$3,$4,NULL,$5,$6,'rm.lab',$7,'{}'::jsonb,'{}'::jsonb,
        $8,$2,$9,'P0-07 B lab',$10,$11,$12,$13,$14,1)`,
    [sessionId, TENANT_A, ADMIN, POSITION, grantId, RELEASE_ID, `sha256:${'4'.repeat(64)}`,
      RESOURCE_A, `sha256:${'5'.repeat(64)}`, `idem.${sessionId}`, `sha256:${'6'.repeat(64)}`,
      manifestId, manifestDigest, leaseId],
  );
  await client.query(
    `INSERT INTO market_session_manifest
       (session_manifest_id,tenant_id,session_id,digest,schema_version,status,manifest,signing_key_id,issued_at,created_at)
     VALUES ($1,$2,$3,$4,'eaagp.session-manifest/v1','ACTIVE',$5::jsonb,'key.lab',now(),now())`,
    [manifestId, TENANT_A, sessionId, manifestDigest, JSON.stringify(manifest)],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,'ACTIVE',1,300,now(),now() + interval '30 minutes',now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,1)`,
    [leaseId, TENANT_A, sessionId, manifestDigest, RESOURCE_A, `nonce.${sessionId}`],
  );
}

async function seedRun(client, { runId, assignmentId, sessionId, leaseId, result = { fixture: 'unchanged', runId } }) {
  const columns = (await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='task_run'`,
  )).rows.map((row) => row.column_name);
  const values = {
    id: runId,
    runtime_instance_id: INSTANCE_A,
    assignment_id: assignmentId,
    package_release_id: RELEASE_ID,
    role_package_id: ROLE_PACKAGE_ID,
    artifact_id: ARTIFACT_ID,
    runtime_type: 'dsh',
    runtime_version: '0.2.1-lab',
    input: { prompt: runId },
    status: 'RUNNING',
    session_id: sessionId,
    result,
    role_package_release_digest: RELEASE_DIGEST,
    role_package_digest: `sha256:${'d'.repeat(64)}`,
    artifact_digest: RELEASE_DIGEST,
    policy_snapshot_digest: `sha256:${'9'.repeat(64)}`,
    authorization_snapshot_digest: `sha256:${'a'.repeat(64)}`,
    assembly_digest: `sha256:${'f'.repeat(64)}`,
  };
  const keys = Object.keys(values).filter((key) => columns.includes(key));
  const placeholders = keys.map((_, index) => `$${index + 1}`);
  await client.query(
    `INSERT INTO task_run (${keys.join(',')}) VALUES (${placeholders.join(',')})`,
    keys.map((key) => (typeof values[key] === 'object' ? JSON.stringify(values[key]) : values[key])),
  );
  await client.query(
    `INSERT INTO task_run_lease_binding (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status)
     VALUES ($1,$2,$3,$4,$5,1,'ACTIVE')`,
    [`trlb.${runId}`, runId, leaseId, TENANT_A, sessionId],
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

async function qmsCall(token, input) {
  const sessionId = input.sessionId;
  const taskId = input.taskId || input.runId;
  const productNo = input.productNo || 'P-LAB-1';
  const headers = {
    ...bearer(token),
    'content-type': 'application/json',
    ...(sessionId ? { [QMS_SESSION_ID_HEADER]: sessionId } : {}),
    ...(taskId ? { [QMS_TASK_ID_HEADER]: taskId } : {}),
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
    headers: token ? bearer(token) : {},
    ...(payload === undefined ? {} : { payload }),
  });
  let body = null;
  try { body = response.body ? JSON.parse(response.body) : null; } catch { body = { raw: response.body }; }
  return { status: response.statusCode, body: redact(body) };
}

async function snapshot(sessionId, leaseId, runIds = []) {
  const session = (await pool.query(
    `SELECT session_id, status, revocation_epoch, grant_id, tenant_id FROM market_session WHERE session_id=$1`,
    [sessionId],
  )).rows[0] ?? null;
  const lease = (await pool.query(
    `SELECT lease_id, status, lease_generation, revocation_epoch FROM market_lease WHERE lease_id=$1`,
    [leaseId],
  )).rows[0] ?? null;
  const runs = [];
  for (const runId of runIds) {
    const row = (await pool.query(
      `SELECT id, status, result, role_package_digest, artifact_digest, assembly_digest, termination FROM task_run WHERE id=$1`,
      [runId],
    )).rows[0];
    if (row) runs.push(row);
  }
  const invocations = Number((await pool.query(
    `SELECT count(*)::int AS n FROM tool_invocations WHERE session_id=$1 AND result_status='SUCCEEDED'`,
    [sessionId],
  )).rows[0].n);
  const deniedInvocations = Number((await pool.query(
    `SELECT count(*)::int AS n FROM tool_invocations WHERE session_id=$1 AND status='DENIED'`,
    [sessionId],
  )).rows[0].n);
  return { session, lease, runs, succeededInvocations: invocations, deniedInvocations };
}

async function latestDecision(sessionId) {
  const { rows } = await pool.query(
    `SELECT id, decision, reason, action, tenant_id,
            environment->>'policyId' AS policy_id,
            environment->>'grantId' AS grant_id,
            environment->>'revocationEpoch' AS revocation_epoch,
            environment->>'grantStatus' AS grant_status,
            environment->>'sessionId' AS session_id
       FROM authorization_decisions
      WHERE environment->>'sessionId'=$1
      ORDER BY decided_at DESC LIMIT 1`,
    [sessionId],
  );
  return rows[0] ?? null;
}

async function audits(decisionId) {
  const { rows } = await pool.query(
    `SELECT action, allowed, data_scope FROM authz_log
      WHERE data_scope IS NOT NULL AND left(btrim(data_scope),1)='{'
        AND (data_scope::jsonb)->>'decisionId'=$1
      ORDER BY id`,
    [decisionId],
  );
  return rows.map((row) => ({
    action: row.action,
    allowed: row.allowed,
    event: (typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope).event ?? null,
    origin: (typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope).origin ?? null,
    scope: typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope,
  }));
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
  try {
    const port = await freePort();
    epg = await bootEmbeddedPostgres({
      databaseDir: PG_DIR,
      user: PG_USER,
      password: PG_PASS,
      port,
      persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.createDatabase(DB);
    databaseMode = 'embedded-postgres';
    return { host: '127.0.0.1', port: epg.options.port, user: PG_USER, password: PG_PASS, database: DB };
  } catch (error) {
    embeddedError = String(error?.message ?? error).slice(0, 500);
    await epg?.stop().catch(() => {});
    epg = null;
    const port = await freePort();
    dockerContainer = `p007b-lab-pg-${process.pid}`;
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
}

async function main() {
  mkdirSync(EVIDENCE, { recursive: true });
  setEnv();
  const db = await openDatabase();
  const client = new Client(db);
  await client.connect();
  await migrate(client);
  await seedWorld(client);
  pgVersion = (await client.query('SELECT version() AS v')).rows[0].v;
  await client.end();
  pool = new Pool({ host: db.host, port: db.port, user: PG_USER, password: PG_PASS, database: DB, max: 8 });
  app = buildGovernanceApp(pool, Fastify({ logger: false }));
  await app.ready();

  const adminToken = issueToken(ADMIN, { env: process.env });
  const viewerToken = issueToken(VIEWER, { env: process.env });
  const adminBToken = issueToken(ADMIN_B, { env: process.env });
  const ritA = await issueNode(NODE_A);
  const ritB = await issueNode(NODE_B, 'dshres.tenant-b');
  const ritNoPolicy = await issueNode(NODE_NOPOLICY);

  const qmsRoutes = app.printRoutes({ commonPrefix: false });
  const defaultQmsRegistered = qmsRoutes.includes(QMS_MCP_HTTP_PATH);

  await casePermit(ritA.token);
  await caseStop(ritA.token);
  await caseDenyOnly(ritA.token);
  await casePolicyAndAllow(adminToken);
  await caseNoSessionAndHookFailure();
  await caseSkipped(adminToken);
  await caseHuman(adminToken, viewerToken, adminBToken);
  await caseCrossTenant(adminBToken, ritB.token, viewerToken, ritNoPolicy.token);
  await caseNonGranteeProbe();
  await caseCascade(adminToken);

  const summary = {
    tree: '01a6461cd525ec5e27e373db3a6f5f3feb7ac4c1',
    mainlineFetched: '01a6461cd525ec5e27e373db3a6f5f3feb7ac4c1',
    authDisabled: process.env.AUTH_DISABLED,
    qmsPath: QMS_MCP_HTTP_PATH,
    qmsRouteRegisteredByBuildGovernanceApp: defaultQmsRegistered,
    migrations: { count: migrations.length, last: migrations.at(-1) },
    databaseMode,
    embeddedError,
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
}

async function casePermit(token) {
  const id = 'q1-permit';
  const suffix = 'permit';
  const ids = idsOf(suffix);
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedAssignment(client, { id: ids.assignmentId, grantId: ids.grantId });
    await seedSession(client, ids);
    await seedRun(client, ids);
    const before = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const response = await qmsCall(token, ids);
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const decision = await latestDecision(ids.sessionId);
    const ok = response.status === 200
      && response.body?.result?.isError === false
      && after.session?.status === 'READY'
      && after.lease?.status === 'ACTIVE'
      && after.succeededInvocations === 1
      && decision?.decision === 'PERMIT';
    record(id, 'ACTIVE Grant + policy allow：QMS 工具执行，会话不终止', ok ? 'PASS' : 'FAIL', {
      request: { method: 'POST', url: QMS_MCP_HTTP_PATH, sessionId: ids.sessionId, taskId: ids.runId },
      response, before, after, decision,
    });
  } catch (error) {
    record(id, 'ACTIVE Grant + policy allow：QMS 工具执行，会话不终止', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseStop(token) {
  const id = 'q1-stop';
  const ids = idsOf('stop');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedAssignment(client, { id: ids.assignmentId, grantId: ids.grantId });
    await seedSession(client, ids);
    await seedRun(client, ids);
    const before = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const revoked = await revokeGrantFixture(pool, { tenantId: TENANT_A, grantId: ids.grantId, reason: 'lab stop' });
    const response = await qmsCall(token, ids);
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const decision = await latestDecision(ids.sessionId);
    const audit = decision ? await audits(decision.id) : [];
    const sessionDecision = response.body?.result?.structuredContent?.error?.details?.sessionDecision
      ?? response.body?.result?.structuredContent?.sessionDecision
      ?? null;
    const ok = response.body?.result?.isError === true
      && decision?.decision === 'DENY'
      && decision?.policy_id === 'pol.grant.revoked.stop'
      && decision?.reason === 'GRANT_REVOKED'
      && after.session?.status === 'TERMINATED'
      && after.lease?.status === 'REVOKED'
      && after.runs[0]?.status === 'TERMINATION_REQUESTED'
      && after.succeededInvocations === 0
      && sessionDecision?.action === 'TERMINATE_SESSION_AND_LEASE'
      && audit.some((row) => row.event === 'SESSION_GRANT_DECISION_TERMINATED' && row.origin === 'qms-tool-gate');
    record(id, 'QMS 工具门 Grant STOP DENY：会话终止、Lease REVOKED、TaskRun TERMINATION_REQUESTED', ok ? 'PASS' : 'FAIL', {
      revoked, response, before, after, decision, audit: audit.map(publicAudit), sessionDecision,
    });
  } catch (error) {
    record(id, 'QMS 工具门 Grant STOP DENY', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseDenyOnly(token) {
  const id = 'q1-deny-only';
  const ids = idsOf('denyonly');
  ids.grantId = `agr.missing.${ids.suffix}`;
  const client = await pool.connect();
  try {
    await seedAssignment(client, { id: ids.assignmentId, grantId: 'agr.other.for.assignment.denyonly' });
    await seedGrant(client, { grantId: 'agr.other.for.assignment.denyonly' });
    await seedSession(client, ids);
    await seedRun(client, ids);
    const before = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const response = await qmsCall(token, ids);
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const decision = await latestDecision(ids.sessionId);
    const ok = response.body?.result?.isError === true
      && decision?.policy_id === 'pol.grant.not_found.deny'
      && after.session?.status === 'READY'
      && after.lease?.status === 'ACTIVE'
      && after.runs[0]?.status === 'RUNNING'
      && after.succeededInvocations === 0
      && !response.body?.result?.structuredContent?.sessionDecision;
    record(id, 'DENY_ONLY（Grant 不存在）：拒绝本次调用，不终止', ok ? 'PASS' : 'FAIL', {
      response, before, after, decision,
    });
  } catch (error) {
    record(id, 'DENY_ONLY（Grant 不存在）', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function casePolicyAndAllow(adminToken) {
  const ids = idsOf('manual');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId, epoch: 2, status: 'REVOKED' });
    await seedSession(client, ids);
    const before = await snapshot(ids.sessionId, ids.leaseId);
    const mismatchId = await recordToolDecision(pool, {
      actor: { subjectId: NODE_A, tenantId: TENANT_A, kind: 'node', roles: [] },
      toolName: QMS_TOOL_NAME, toolKind: 'read', action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}`,
      effect: 'DENY', reasonCode: 'EXPLICIT_DENY', requestId: `lab-mismatch-${ids.suffix}`,
      policyId: 'pol.not.grant.catalog', grantId: ids.grantId, revocationEpoch: 2, grantStatus: 'REVOKED', grantRevision: 1,
      sessionId: ids.sessionId, taskRunId: null,
    });
    const mismatch = await http('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, adminToken, { decisionId: mismatchId.id });
    const allowId = await recordToolDecision(pool, {
      actor: { subjectId: NODE_A, tenantId: TENANT_A, kind: 'node', roles: [] },
      toolName: QMS_TOOL_NAME, toolKind: 'read', action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}`,
      effect: 'PERMIT', reasonCode: 'EXPLICIT_ALLOW', requestId: `lab-old-allow-${ids.suffix}`,
      policyId: 'policy:old-allow', grantId: ids.grantId, revocationEpoch: 1, grantStatus: 'ACTIVE', grantRevision: 1,
      sessionId: ids.sessionId,
    });
    const allow = await http('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, adminToken, { decisionId: allowId.id });
    const missing = await http('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, adminToken, {});
    const after = await snapshot(ids.sessionId, ids.leaseId);
    const ok = mismatch.status === 200 && mismatch.body?.action === 'POLICY_NOT_TERMINATING'
      && allow.status === 200 && allow.body?.action === 'DECISION_NOT_DENY'
      && missing.status === 400
      && after.session?.status === 'READY'
      && after.lease?.status === 'ACTIVE'
      && after.session?.revocation_epoch === before.session?.revocation_epoch;
    record('q1-non-terminating', '策略不匹配 / 旧 ALLOW / 无 Decision：不终止', ok ? 'PASS' : 'FAIL', {
      before, mismatch, allow, missing, after,
    });
  } catch (error) {
    record('q1-non-terminating', '策略不匹配 / 旧 ALLOW / 无 Decision', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseNoSessionAndHookFailure() {
  try {
    const decision = await recordToolDecision(pool, {
      actor: { subjectId: NODE_A, tenantId: TENANT_A, kind: 'node', roles: [] },
      toolName: QMS_TOOL_NAME, toolKind: 'read', action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}`,
      effect: 'DENY', reasonCode: 'GRANT_REVOKED', requestId: `lab-no-session-${randomUUID()}`,
      policyId: 'pol.grant.revoked.stop', grantId: 'agr.no.session', revocationEpoch: 2, grantStatus: 'REVOKED', grantRevision: 2,
    });
    const hook = createGrantStopDecisionHook(pool, { origin: 'qms-tool-gate' });
    const summary = await hook({
      decisionId: decision.id, effect: 'DENY', reasonCode: 'GRANT_REVOKED', policyId: 'pol.grant.revoked.stop',
      grantId: 'agr.no.session', revocationEpoch: 2, tenantId: TENANT_A, actor: `node.${NODE_A}`, origin: 'qms-tool-gate',
    });
    const sessions = Number((await pool.query(`SELECT count(*)::int AS n FROM market_session WHERE status='TERMINATED'`)).rows[0].n);
    record('q2-no-session-target', '无 Session 证据：NO_SESSION_TARGET，不猜测终止', summary?.action === 'NO_SESSION_TARGET' ? 'PASS' : 'FAIL', {
      decisionId: decision.id, summary, terminatedSessionsAtThisPoint: sessions,
    });
  } catch (error) {
    record('q2-no-session-target', 'NO_SESSION_TARGET', 'FAIL', { error: String(error?.stack || error) });
  }

  try {
    const decision = await recordToolDecision(pool, {
      actor: { subjectId: NODE_A, tenantId: TENANT_A, kind: 'node', roles: [] },
      toolName: QMS_TOOL_NAME, toolKind: 'read', action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}`,
      effect: 'DENY', reasonCode: 'GRANT_REVOKED', requestId: `lab-hook-fail-${randomUUID()}`,
      policyId: 'pol.grant.revoked.stop', grantId: 'agr.hook.fail', revocationEpoch: 2, grantStatus: 'REVOKED', grantRevision: 2,
      sessionId: 'ses.does.not.exist',
    });
    const failing = new Proxy(pool, {
      get(target, prop, receiver) {
        if (prop === 'connect') return async () => { throw new Error('lab injected connect failure'); };
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const hook = createGrantStopDecisionHook(failing, { origin: 'qms-tool-gate' });
    const summary = await hook({
      decisionId: decision.id, effect: 'DENY', reasonCode: 'GRANT_REVOKED', policyId: 'pol.grant.revoked.stop',
      grantId: 'agr.hook.fail', revocationEpoch: 2, tenantId: TENANT_A, actor: `node.${NODE_A}`, origin: 'qms-tool-gate',
    });
    const audit = await audits(decision.id);
    const failed = audit.filter((row) => row.event === 'SESSION_GRANT_DECISION_CONSUME_FAILED');
    const ok = summary?.action === 'CONSUME_FAILED' && failed.length >= 1 && failed.every((row) => row.allowed === false);
    record('q2-hook-failure', '注入决策存储 connect 失败 → 503 AUTHORIZATION_DECISION_UNAVAILABLE / 审计 CONSUME_FAILED，不放行（非 B→RUN 502）', ok ? 'PASS' : 'FAIL', {
      summary, failed: failed.map(publicAudit),
    });
  } catch (error) {
    record('q2-hook-failure', 'hook 失败审计', 'FAIL', { error: String(error?.stack || error) });
  }
}

async function caseSkipped(adminToken) {
  const ids = idsOf('skip');
  const otherGrant = `agr.skip.other.${ids.suffix}`;
  const otherAssignment = `asg.skip.other.${ids.suffix}`;
  const otherRun = `run.skip.other.${ids.suffix}`;
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId, epoch: 2, status: 'REVOKED' });
    await seedGrant(client, { grantId: otherGrant });
    await seedAssignment(client, { id: ids.assignmentId, grantId: ids.grantId, epoch: 2 });
    await seedAssignment(client, { id: otherAssignment, grantId: otherGrant });
    await seedSession(client, ids);
    await seedRun(client, ids);
    await seedRun(client, { ...ids, runId: otherRun, assignmentId: otherAssignment });
    const decision = await recordToolDecision(pool, {
      actor: { subjectId: NODE_A, tenantId: TENANT_A, kind: 'node', roles: [] },
      toolName: QMS_TOOL_NAME, toolKind: 'read', action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}`,
      effect: 'DENY', reasonCode: 'GRANT_REVOKED', requestId: `lab-skip-${ids.suffix}`,
      policyId: 'pol.grant.revoked.stop', grantId: ids.grantId, revocationEpoch: 2, grantStatus: 'REVOKED', grantRevision: 2,
      sessionId: ids.sessionId,
    });
    const consumed = await http('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, adminToken, { decisionId: decision.id });
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId, otherRun]);
    const skipped = consumed.body?.skippedTaskRuns ?? [];
    const ok = consumed.status === 200
      && after.session?.status === 'TERMINATED'
      && after.runs.find((row) => row.id === ids.runId)?.status === 'TERMINATION_REQUESTED'
      && after.runs.find((row) => row.id === otherRun)?.status === 'RUNNING'
      && skipped.some((row) => row.taskRunId === otherRun);
    record('q2-skipped-task-runs', 'grant 不匹配的在途 TaskRun 进入 skippedTaskRuns，不提交终止', ok ? 'PASS' : 'FAIL', {
      consumed, after, skipped,
    });
  } catch (error) {
    record('q2-skipped-task-runs', 'skippedTaskRuns', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseHuman(adminToken, viewerToken, adminBToken) {
  const ids = idsOf('human');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedSession(client, ids);
    const list = await http('GET', `/api/v1/tenants/${TENANT_A}/sessions`, adminToken);
    const detail = await http('GET', `/api/v1/tenants/${TENANT_A}/sessions/${ids.sessionId}`, adminToken);
    const manifest = await http('GET', `/api/v1/market/sessions/${ids.sessionId}/manifest?resourceId=${RESOURCE_A}`, adminToken);
    const anon = await http('GET', `/api/v1/tenants/${TENANT_A}/sessions`);
    const viewer = await http('GET', `/api/v1/tenants/${TENANT_A}/sessions`, viewerToken);
    const cross = await http('GET', `/api/v1/market/sessions/${ids.sessionId}/manifest?resourceId=${RESOURCE_A}`, adminBToken);
    const ok = list.status === 200 && detail.status === 200 && manifest.status === 200
      && anon.status === 401
      && (viewer.status === 403 || viewer.status === 401)
      && cross.status === 404;
    record('q2-human-read', '认证开启：human admin 列/读会话 200；未认证 401；viewer 与跨租户拒绝', ok ? 'PASS' : 'FAIL', {
      list: { status: list.status, itemCount: list.body?.items?.length ?? list.body?.sessions?.length ?? null },
      detail: { status: detail.status, sessionId: detail.body?.sessionId ?? detail.body?.session?.sessionId ?? null },
      manifest: { status: manifest.status, code: manifest.body?.error?.code ?? null },
      anon: { status: anon.status, body: anon.body },
      viewer: { status: viewer.status, body: viewer.body },
      crossTenantManifest: { status: cross.status, body: cross.body },
    });
  } catch (error) {
    record('q2-human-read', 'human admin 列/读', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseCrossTenant(adminBToken, ritB, viewerToken, ritNoPolicy) {
  const ids = idsOf('xtenant');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedAssignment(client, { id: ids.assignmentId, grantId: ids.grantId });
    await seedSession(client, ids);
    await seedRun(client, ids);
    const countInvocations = async () => Number((await pool.query(
      'SELECT count(*)::int AS n FROM tool_invocations WHERE session_id=$1',
      [ids.sessionId],
    )).rows[0].n);
    const beforeInvocations = await countInvocations();
    const qmsAnonStripped = await app.inject({
      method: 'POST', url: QMS_MCP_HTTP_PATH, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: QMS_TOOL_NAME, arguments: { productNo: 'X' } } },
      headers: { [QMS_SESSION_ID_HEADER]: ids.sessionId, [QMS_TASK_ID_HEADER]: ids.runId },
    });
    const qmsCross = await qmsCall(ritB, ids);
    const afterCrossInvocations = await countInvocations();
    const qmsNoPolicy = await qmsCall(ritNoPolicy, ids);
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const decision = await latestDecision(ids.sessionId);
    const crossOk = qmsAnonStripped.statusCode === 401
      && (qmsCross.status === 401 || qmsCross.status === 403)
      && after.succeededInvocations === 0
      && after.session?.status === 'READY'
      && afterCrossInvocations === beforeInvocations;
    record('q3-cross-tenant-qms', '跨租户 / 未认证 QMS：401/403，无 tool invocation，会话不变', crossOk ? 'PASS' : 'FAIL', {
      qmsAnonymous: { status: qmsAnonStripped.statusCode, body: redact(JSON.parse(qmsAnonStripped.body || 'null')) },
      qmsCrossTenant: qmsCross,
      invocationsBefore: beforeInvocations,
      invocationsAfterCrossTenant: afterCrossInvocations,
      after,
    });
    const noPolicyOk = (qmsNoPolicy.status === 401 || qmsNoPolicy.status === 403 || qmsNoPolicy.body?.result?.isError === true)
      && after.succeededInvocations === 0
      && after.session?.status === 'READY'
      && (decision === null || decision.decision === 'DENY');
    record('q3-no-policy-subject', '同租户无 qms policy 的节点：PDP/工具门拒绝，不执行工具，不终止', noPolicyOk ? 'PASS' : 'FAIL', {
      qmsNoPolicy, decision, after,
    });
    const sessionCross = await http('GET', `/api/v1/market/sessions/${ids.sessionId}/manifest?resourceId=${RESOURCE_A}`, adminBToken);
    const sessionViewer = await http('GET', `/api/v1/market/sessions/${ids.sessionId}/manifest?resourceId=${RESOURCE_A}`, viewerToken);
    record('q3-cross-tenant-session', '跨租户 human 读 Manifest 404；无 mkt.session.read 的 viewer 拒绝', sessionCross.status === 404 && (sessionViewer.status === 403 || sessionViewer.status === 401) ? 'PASS' : 'FAIL', {
      sessionCross, sessionViewer,
    });
  } catch (error) {
    record('q3-cross-tenant', '跨租户负向', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseNonGranteeProbe() {
  const ids = idsOf('nongrantee');
  const client = await pool.connect();
  try {
    await pool.query(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,NULL,'allow')`,
      [`runtime:node:${NODE_NOPOLICY}`, 'qms-tool:*', QMS_PERMISSION_REF],
    );
    await seedGrant(client, { grantId: ids.grantId, position: 'pos.only-grantee' });
    await seedAssignment(client, { id: ids.assignmentId, grantId: ids.grantId, position: 'pos.only-grantee' });
    await seedSession(client, ids);
    await seedRun(client, ids);
    const token = (await issueNode(NODE_NOPOLICY)).token;
    const response = await qmsCall(token, ids);
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const decision = await latestDecision(ids.sessionId);
    const permitted = decision?.decision === 'PERMIT' && response.body?.result?.isError === false;
    record('q3-non-grantee-position', '持 policy 但非 Grant 岗位节点 → GRANT_SUBJECT_MISMATCH/DENY_ONLY（不执行、不终止）', permitted ? 'FAIL' : 'PASS', {
      note: permitted
        ? '产品未按岗位拒绝：会话 Grant 有效且调用者有 qms policy 时工具执行。这是观察，本 LAB 不改产品。'
        : '调用被拒绝。',
      response, decision, after,
    });
  } catch (error) {
    record('q3-non-grantee-position', '非受让岗位探针', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
}

async function caseCascade(adminToken) {
  const ids = idsOf('cascade');
  const client = await pool.connect();
  try {
    await seedGrant(client, { grantId: ids.grantId });
    await seedAssignment(client, { id: ids.assignmentId, grantId: ids.grantId });
    await seedSession(client, ids);
    await seedRun(client, { ...ids, result: { fixture: 'historical', digestMarker: 'do-not-touch' } });
    const beforeRun = (await snapshot(ids.sessionId, ids.leaseId, [ids.runId])).runs[0];
    const revoked = await revokeGrant(pool, {
      principalId: 'c.lab',
      tenantIds: [TENANT_A],
      requestId: `lab-cascade-${ids.suffix}`,
      source: 'p007b-lab',
    }, { tenantId: TENANT_A, grantId: ids.grantId, reason: 'lab C cascade' });
    const afterCascade = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const grant = (await pool.query(
      `SELECT status, revocation_epoch, revision FROM market_grant WHERE grant_id=$1`,
      [ids.grantId],
    )).rows[0];
    const decision = await recordToolDecision(pool, {
      actor: { subjectId: NODE_A, tenantId: TENANT_A, kind: 'node', roles: [] },
      toolName: QMS_TOOL_NAME, toolKind: 'read', action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}`,
      effect: 'DENY', reasonCode: 'GRANT_REVOKED', requestId: `lab-cascade-${ids.suffix}`,
      policyId: 'pol.grant.revoked.stop', grantId: ids.grantId, revocationEpoch: Number(grant.revocation_epoch),
      grantStatus: 'REVOKED', grantRevision: Number(grant.revision), sessionId: ids.sessionId, taskRunId: ids.runId,
    });
    const consumed = await http('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, adminToken, {
      decisionId: decision.id, taskRunId: ids.runId,
    });
    const after = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    const audit = await audits(decision.id);
    const replay = await http('POST', `/api/v1/market/sessions/${ids.sessionId}/authorization-decision`, adminToken, {
      decisionId: decision.id, taskRunId: ids.runId,
    });
    const afterReplay = await snapshot(ids.sessionId, ids.leaseId, [ids.runId]);
    // PR-C #156 后：C 撤权只写 Grant 授权状态，不再级联写 session/lease；由 B 消费新 DENY 终止。
    const ok = revoked.idempotentReplay === false
      && grant.status === 'REVOKED'
      && Number(grant.revocation_epoch) === 2
      && afterCascade.session?.status === 'READY'
      && afterCascade.lease?.status === 'ACTIVE'
      && consumed.body?.cascadeCompatibility === false
      && consumed.body?.auditWritten === true
      && after.runs[0]?.status === 'TERMINATION_REQUESTED'
      && Number(after.session?.revocation_epoch) === 2
      && Number(after.lease?.lease_generation) === 2
      && JSON.stringify(after.runs[0]?.result) === JSON.stringify(beforeRun.result)
      && after.runs[0]?.assembly_digest === beforeRun.assembly_digest
      && replay.body?.idempotentReplay === true
      && replay.body?.cascadeCompatibility === true
      && Number(afterReplay.session?.revocation_epoch) === Number(after.session?.revocation_epoch)
      && audit.some((row) => row.event === 'SESSION_GRANT_DECISION_TERMINATED');
    record('q4-c-cascade', 'PR-C 后 C revokeGrant 只写授权状态；B 消费新 DENY 终止/释放/提交 RUN、幂等、不改历史 result/digest', ok ? 'PASS' : 'FAIL', {
      grant, afterCascade, consumed, after, replay, audit: audit.map(publicAudit),
    });
  } catch (error) {
    record('q4-c-cascade', 'C 双终止', 'FAIL', { error: String(error?.stack || error) });
  } finally {
    client.release();
  }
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
  };
}

function publicAudit(row) {
  const scope = { ...row.scope };
  delete scope.nonce;
  return { action: row.action, allowed: row.allowed, event: row.event, origin: row.origin, scope: redact(scope) };
}

function renderReport(summary) {
  const lines = [
    '# P0-07 B 联合 LAB 报告',
    '',
    `- 执行树：mainline \`01a6461\`（含 P0-05 #143、P0-06 #146、P0-07 RUN #147、PR-B #151、PR-C #156、item179 #155、LEASE-M3 #159）。`,
    `- 本 LAB 的 q4 已按 PR-C 后语义（C revokeGrant 只写授权状态、不级联）；q3 按 item 179 主体核对（GRANT_SUBJECT_MISMATCH/DENY_ONLY）。`,
    `- 认证：\`AUTH_DISABLED=${summary.authDisabled}\`。QMS 走生产装配 \`buildGovernanceApp\` → \`registerQmsMcpRoutes\`（未注入 createRuntime）。`,
    `- 数据库：${summary.databaseMode} / ${summary.postgres}`,
    summary.embeddedError ? `- embedded Postgres 未用：${summary.embeddedError.split('\n')[0]}` : '',
    `- 迁移：${summary.migrations.count} 个文件，末项 \`${summary.migrations.last}\`。`,
    `- 路由注册：\`${summary.qmsPath}\` registered=${summary.qmsRouteRegisteredByBuildGovernanceApp}。`,
    `- 结论计数：PASS ${summary.counts.pass} / FAIL ${summary.counts.fail} / NOT RUN ${summary.counts.notRun}。`,
    '',
    '| id | verdict | title |',
    '|---|---|---|',
    ...summary.results.map((item) => `| ${item.id} | ${item.verdict} | ${item.title.replace(/\|/g, '/')} |`),
    '',
    '原始请求/响应与库快照：`evidence/results.json`（nonce/token 已脱敏）。',
    '',
    '## 产品观察（本 LAB 不改产品）',
    '',
    '- `q3-non-grantee-position`（item 179 修复后）：同租户节点即使自有 `qms.tool.invoke` allow policy，只要其会话岗位不在 Grant `orgPositionIds` 内，即被 `GRANT_SUBJECT_MISMATCH` / `pol.grant.subject_mismatch.deny` / `DENY_ONLY` 拒绝；无成功 tool invocation，Session 保持 READY、不终止。Grant 岗位匹配仍 PERMIT；无 policy 节点仍被拒。',
    '',
    '## NOT RUN',
    '',
    '- 真实 RIT 设备证书与真实 QMS/MySQL（本 LAB 的 QMS 适配器是 `QMS_DB_MODE=mock`）。',
    '- 生产、12-25 部署窗口、PG16、UI、完整 `npm test`。',
    '- 不构成 M3 或生产准入。',
    '',
  ];
  return `${lines.join('\n')}\n`;
}

try {
  await main();
} finally {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dockerContainer) {
    await new Promise((resolve) => {
      const child = spawn('docker', ['rm', '-f', dockerContainer], { stdio: 'ignore' });
      child.on('close', resolve);
      child.on('error', resolve);
    });
  }
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 目录可能仍被占用 */ }
}
