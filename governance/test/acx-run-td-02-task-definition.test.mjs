// ACX-RUN-TD-02：Task Definition 装配与 TaskRun 创建/调度门禁（RUN 域独立治理对象，不是 A 资产）。
// 隔离库：本机 Windows 默认用 embedded PostgreSQL；设置 ACX_RUN_TD_02_PG_URL 可指向一次性 PG16。
// 覆盖：
// - 迁移 v80（表/状态枚举/TaskRun 固定事实列，不回填历史行，v72–v79 不改；顺序 v78→v79→v80）；
// - 装配正向：P0-02 对账的 RolePackage 经 P0-01 权威读模型回读，冻结 Assignment/Release/Artifact/
//   资源绑定/授权与策略快照/assembly_digest；
// - 装配后 TaskRun 创建成功：PENDING、固定事实、Lease Binding 同事务、既有 Lease 门禁仍生效；
// - 负向：未装配/PENDING/缺失/篡改/与 Assignment 不一致 → create/dispatch 失败关闭
//   TASK_DEFINITION_NOT_ASSEMBLED（或明示的 mismatch 码），0 新行、0 RUNNING；
// - 装配失败（缺 Release/Digest/非可部署/未就绪/未钉住/权威失配）不产生可调度对象；
// - 历史无 Task Definition 的 TaskRun 只读兼容但不回填，dispatch/start 失败关闭；
// - 不写 A 资产表，不写 release.CONSUMABLE，不重造 B 的 Policy/Decision。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import { digestContent } from '../src/compiler.ts';
import { ACTION_REGISTRY_DATA } from '../src/action-registry.data.ts';
import { computeTaskDefinitionAssemblyDigest, TASK_DEFINITION_NOT_ASSEMBLED } from '../src/task-definition.ts';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_run_td02_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.ACX_RUN_TD_02_PGDATA_DIR || embeddedDataDir(HERE, 'acx-run-td-02');
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousLeaseEnforcement = process.env.LEASE_ENFORCEMENT;

const TENANT = 'tenant-acx-td02';
const OTHER_TENANT = 'tenant-acx-td02-other';
const ROLE_ID = 'role.acx.td02';
const SKILL_ID = 'skill.acx.td02';
const SKILL_VERSION = '1.0.0';
const SKILL_RELEASE = `${SKILL_ID}@${SKILL_VERSION}`;
const SKILL_DIGEST = `sha256:${'a'.repeat(64)}`;
const MISMATCH_SKILL_RELEASE = 'skill.acx.td02.mismatch@1.0.0';
const MISMATCH_SKILL_DIGEST = `sha256:${'b'.repeat(64)}`;
const OTHER_DIGEST = `sha256:${'f'.repeat(64)}`;
const ONTOLOGY_ASSET = 'ontology.acx.td02';
const ONTOLOGY_VERSION = '0.1.0';
const ONTOLOGY_RELEASE = 'assetv_acx_td02_ontology_1';
const CLOSURE = { tools: [], note: 'acx-run-td02-ontology-closure' };
const COMPILED = { toolRefs: [] };
const COMPILED_DIGEST = digestContent(COMPILED);

const NODE_ID = 'node.acx.td02';
const INSTANCE_ID = 'dsh.acx.td02';
const ASSIGNMENT_ID = 'asg.acx.td02';
const SESSION_ID = 'ses.acx.td02';
const LEASE_ID = 'lease.acx.td02';
const EXPIRED_SESSION_ID = 'ses.acx.td02.expired';
const EXPIRED_LEASE_ID = 'lease.acx.td02.expired';
const TASK_DEFINITION_ID = 'td.acx.td02';
const TD_VERSION_V1 = `${TASK_DEFINITION_ID}@v1`;

let epg;
let pool;
let app;
let mainPackage;
let mainArtifact;
let mainReleaseDigest;
let mainAssignment;



async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

const D = (char) => `sha256:${char.repeat(64)}`;

async function insertSessionAndLease(client, { sessionId, leaseId, tenantId = TENANT, status = 'READY', leaseStatus = 'ACTIVE', generation = 3, expiresAt = new Date(Date.now() + 10 * 60 * 1000) }) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.acx.td02',NULL,'grant.acx.td02','rel.acx.td02','rm.acx.td02',$4,'{}'::jsonb,'{}'::jsonb,
        'dshres.acx.td02',$2,$5,'ACX-RUN-TD-02 fixture',$6,$7,'sm.acx.td02',$8,$9,1)`,
    [sessionId, tenantId, status, D('4'), D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.acx.td02',1,$5,$6,1,300,now(),$7,now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$8)`,
    [leaseId, tenantId, sessionId, D('7'), `nonce.${sessionId}`, leaseStatus, expiresAt, generation],
  );
}

async function insertNodeAndInstance(client, suffix, tenantId = TENANT, ids = {}) {
  const nodeId = ids.nodeId ?? `${NODE_ID}.${suffix}`;
  const instanceId = ids.instanceId ?? `${INSTANCE_ID}.${suffix}`;
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [nodeId, tenantId]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`, [instanceId, nodeId]);
  return { nodeId, instanceId };
}

async function insertAssignment(client, options) {
  const {
    id, instanceId, roleId = ROLE_ID, releaseId, artifactId, digest,
    state = 'ready', acceptNewTasks = true, observedAccept = true,
  } = options;
  const snapshot = {
    grantId: options.grantId === undefined ? `grant.${id}` : options.grantId,
    grantRevision: options.grantRevision === undefined ? 1 : options.grantRevision,
    grantEpoch: options.grantEpoch === undefined ? 1 : options.grantEpoch,
    snapshotReleaseId: options.snapshotReleaseId === undefined ? releaseId : options.snapshotReleaseId,
    snapshotReleaseDigest: options.snapshotReleaseDigest === undefined ? digest : options.snapshotReleaseDigest,
    tenantId: options.snapshotTenantId === undefined ? TENANT : options.snapshotTenantId,
    subjectType: options.subjectType === undefined ? 'ORG_POSITION' : options.subjectType,
    subjectId: options.subjectId === undefined ? 'pos.acx.td02' : options.subjectId,
    subjectDigest: options.subjectDigest === undefined ? D('9') : options.subjectDigest,
    scopeDigest: options.scopeDigest === undefined ? D('8') : options.scopeDigest,
    observedGrantStatus: options.observedGrantStatus === undefined ? 'ACTIVE' : options.observedGrantStatus,
    observedGrantEpoch: options.observedGrantEpoch === undefined ? 1 : options.observedGrantEpoch,
  };
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id,
        subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
    [
      id, instanceId, roleId, releaseId, artifactId, digest, state, acceptNewTasks, observedAccept,
      snapshot.grantId, snapshot.grantRevision, snapshot.grantEpoch, snapshot.snapshotReleaseId,
      snapshot.snapshotReleaseDigest, snapshot.tenantId, snapshot.subjectType, snapshot.subjectId,
      snapshot.subjectDigest, snapshot.scopeDigest, snapshot.observedGrantStatus, snapshot.observedGrantEpoch,
    ],
  );
  return loadAssignment(id);
}

async function loadAssignment(id) {
  const { rows } = await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', [id]);
  return rows[0] ?? null;
}

async function insertReleaseRow(client, { id, artifactId, contentDigest, status = 'APPROVED' }) {
  await client.query(
    'INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,$4)',
    [id, artifactId, contentDigest, status],
  );
}

async function call(method, url, payload) {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  const text = res.body;
  return { status: res.statusCode, body: text ? JSON.parse(text) : null };
}

function codeOf(body) {
  return body?.error?.code ?? null;
}

async function createTaskRun(payload) {
  return call('POST', '/api/v1/task-runs', payload);
}

async function createTaskDefinition(id, assignmentId, extra = {}) {
  return call('POST', '/api/v1/task-definitions', {
    id,
    name: `Task Definition ${id}`,
    assignmentId,
    taskSpec: { businessGoal: 'ACX-RUN-TD-02 verify', priority: 'P2' },
    ...extra,
  });
}

async function assemble(taskDefinitionId, versionLabel = 'v1') {
  return call('POST', `/api/v1/task-definitions/${encodeURIComponent(taskDefinitionId)}/versions/${encodeURIComponent(versionLabel)}/assemble`, {});
}

async function createRolePackage(roleId, body) {
  return call('POST', `/api/v1/roles/${encodeURIComponent(roleId)}/packages`, body);
}

async function createBuildArtifact(rolePackageId, id) {
  return call('POST', '/api/v1/build-artifacts', { rolePackageId, id });
}

async function packageCount(roleId, versionLabel) {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM role_package WHERE role_id=$1 AND version_label=$2', [roleId, versionLabel]);
  return rows[0].n;
}

async function taskRunCountWhere(where, params = []) {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM task_run WHERE ${where}`, params);
  return rows[0].n;
}

async function seed(client) {
  await client.query('RESET ROLE');
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES
       ($1,'Skill','ACX TD-02 skill','u.owner',$2,'active','skill','skill'),
       ($3,'Ontology','ACX TD-02 ontology','u.owner',$2,'active','ontology','ontology'),
       ($4,'Skill','ACX TD-02 mismatch skill','u.owner',$2,'active','skill','skill')`,
    [SKILL_ID, TENANT, ONTOLOGY_ASSET, 'skill.acx.td02.mismatch'],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES
       ($1,$2,$3,$4,'{}','[]','{}','passed','u.owner','ACTIVE','PUBLISHED','apr.acx.td02.skill','skill'),
       ($5,'skill.acx.td02.mismatch','1.0.0',$6,'{}','[]','{}','passed','u.owner','ACTIVE','PUBLISHED','apr.acx.td02.skill','skill')`,
    [SKILL_RELEASE, SKILL_ID, SKILL_VERSION, SKILL_DIGEST, MISMATCH_SKILL_RELEASE, MISMATCH_SKILL_DIGEST],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,$2,$3,$4,$4,'{}','[]','{}','passed','u.owner','ACTIVE','PUBLISHED','apr.acx.td02.ontology','ontology')`,
    [ONTOLOGY_RELEASE, ONTOLOGY_ASSET, ONTOLOGY_VERSION, COMPILED_DIGEST],
  );
  await client.query(
    `INSERT INTO ontology_spec
       (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
     VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,$5::jsonb,$6::jsonb,'[]'::jsonb)`,
    [ONTOLOGY_RELEASE, TENANT, digestContent({ source: ONTOLOGY_RELEASE }), COMPILED_DIGEST, JSON.stringify(COMPILED), JSON.stringify(CLOSURE)],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,'ACX TD-02 role',$2,'active')`,
    [ROLE_ID, TENANT],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.acx.td02.mismatch','ACX TD-02 mismatch role',$1,'active')`,
    [TENANT],
  );
  // B PDP 策略表夹具：确认 policy_snapshot 的 Policy ID/版本/digest 是只读快照而非伪造 Policy。
  await client.query(
    "INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ('admin','asset:*','run.task.read',NULL,'allow')",
  );
  await insertNodeAndInstance(client, 'main', TENANT, { nodeId: NODE_ID, instanceId: INSTANCE_ID });
  await insertSessionAndLease(client, { sessionId: SESSION_ID, leaseId: LEASE_ID, generation: 3 });
  await insertSessionAndLease(client, {
    sessionId: EXPIRED_SESSION_ID,
    leaseId: EXPIRED_LEASE_ID,
    generation: 2,
    expiresAt: new Date(Date.now() - 60_000),
  });
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  const externalUrl = process.env.ACX_RUN_TD_02_PG_URL;
  if (externalUrl) {
    const client = new Client({ connectionString: externalUrl });
    await client.connect();
    await runMigrations(client);
    await seed(client);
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
    await seed(client);
    await client.end();
    pool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB, max: 8 }));
  }
  const { registerV1 } = await import('../src/v1.ts');
  const { registerFleetV1 } = await import('../src/fleet-v1.ts');
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerFleetV1(app, pool);
  await app.ready();

  // 正向主链：真实 P0-02 组包（含 Ontology 闭包）→ BuildArtifact → Release/Assignment。
  const pkg = await createRolePackage(ROLE_ID, {
    versionLabel: '1.0.0',
    assets: {
      skills: [{ assetId: SKILL_ID, versionId: SKILL_RELEASE }],
      tools: [],
      knowledge: [],
      contexts: [],
      ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: ONTOLOGY_RELEASE }],
    },
    policies: { policyVersion: 'pol.acx.td02.v1', denyTools: ['tool.write'] },
    evaluation: {},
  });
  assert.equal(pkg.status, 200, JSON.stringify(pkg.body));
  mainPackage = pkg.body;
  assert.equal(typeof mainPackage.content_digest, 'string');
  assert.ok(mainPackage.dependency_manifest?.entries?.length > 0, 'P0-02 dependency_manifest must be pinned');

  const built = await createBuildArtifact(mainPackage.id, 'ba.acx.td02');
  assert.equal(built.status, 200, JSON.stringify(built.body));
  mainArtifact = built.body;
  mainReleaseDigest = mainArtifact.content_digest;
  assert.ok(mainReleaseDigest, 'build artifact must have content_digest');
  await pool.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ('rel.acx.td02',$1,$2,'APPROVED')`,
    [mainArtifact.id, mainReleaseDigest],
  );
  // GAPC-P0-06：TaskRun 创建/调度当次回读权威 Grant 行（fixture 与 Assignment 快照一致）。
  await insertGrantRow(pool, {
    grant_id: 'grant.acx.td02',
    tenant_id: TENANT,
    status: 'ACTIVE',
    subject_json: { type: 'ORG_POSITION', orgPositionIds: ['pos.acx.td02'] },
    subject_digest: D('9'),
    role_package_id: mainPackage.id,
    package_digest: mainPackage.content_digest,
    release_id: 'rel.acx.td02',
    release_content_digest: mainReleaseDigest,
    allowed_capabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
    capability_digest: D('5'),
  });
  await pool.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id,
        subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ($1,$2,$3,'rel.acx.td02',$4,$5,'ready',true,true,
        'grant.acx.td02',1,1,'rel.acx.td02',$6,$7,'ORG_POSITION','pos.acx.td02',$8,$9,'ACTIVE',1)`,
    [ASSIGNMENT_ID, INSTANCE_ID, ROLE_ID, mainArtifact.id, mainReleaseDigest, mainReleaseDigest, TENANT, D('9'), D('8')],
  );
  mainAssignment = await loadAssignment(ASSIGNMENT_ID);
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (previousLeaseEnforcement === undefined) delete process.env.LEASE_ENFORCEMENT;
  else process.env.LEASE_ENFORCEMENT = previousLeaseEnforcement;
  if (!process.env.ACX_RUN_TD_02_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

test('迁移 v80：Task Definition 表/状态枚举/TaskRun 固定列，不回填，不改 v72–v79；顺序 v78→v79→v80', async () => {
  const migration = readFileSync(new URL('../db/migration-v80-task-definition.sql', import.meta.url), 'utf8');
  const executable = migration.replace(/--[^\n]*/g, '');
  assert.match(executable, /CREATE TABLE IF NOT EXISTS task_definition\b/);
  assert.match(executable, /CREATE TABLE IF NOT EXISTS task_definition_version\b/);
  assert.match(executable, /status IN \('PENDING', 'ASSEMBLED', 'FAILED'\)/);
  assert.match(executable, /ALTER TABLE task_run ADD COLUMN IF NOT EXISTS task_definition_version_id/);
  assert.match(executable, /ALTER TABLE task_run ADD COLUMN IF NOT EXISTS assembly_digest/);
  assert.doesNotMatch(executable, /\bUPDATE\b/i, 'v80 must not backfill existing rows');
  assert.doesNotMatch(executable, /\bDO\s*\$\$/i, 'migration splitter forbids DO blocks');
  assert.doesNotMatch(executable, /asset_type|asset_definition|asset_version/i, 'Task Definition must not be an A asset type');
  const registry = readFileSync(new URL('../db/migrations.mjs', import.meta.url), 'utf8');
  const registryArrayMatch = registry.match(/export const migrations = \[([\s\S]*?)\n\];/);
  assert.ok(registryArrayMatch, 'migrations registry array must be parseable');
  const listed = [...registryArrayMatch[1].matchAll(/'([^']+\.sql)'/g)].map((match) => match[1]);
  assert.equal(new Set(listed).size, listed.length, 'migrations registry must not contain duplicate file names');
  const v78 = 'migration-v78-role-package-authority-manifest.sql';
  const v79 = 'migration-v79-market-listing-authority-reconciled.sql';
  const v80 = 'migration-v80-task-definition.sql';
  const i78 = listed.indexOf(v78);
  assert.ok(i78 > 0, 'v78 must be registered');
  assert.equal(listed[i78 + 1], v79, 'v79 (GAPC-P0-03) must immediately follow v78');
  assert.equal(listed[i78 + 2], v80, 'v80 (ACX-RUN-TD-02) must immediately follow v79');
  const expectedTail = [
    'migration-v72-asset-version-content-revoke.sql',
    'migration-v73-outbox-delivery.sql',
    'migration-v74-artifact-release-pointer.sql',
    'migration-v75-audit-append-only-revoke.sql',
    'migration-v76-asset-version-draft-revision.sql',
    'migration-v77-skill-content-digest-revoke.sql',
    v78, v79, v80,
  ];
  const tail = listed.filter((file) => /^migration-v(7[2-9]|80)-/.test(file));
  assert.deepEqual(tail, expectedTail, 'v72–v80 must be contiguous, ordered, and duplicate-free');
  const tables = (await pool.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND table_name IN ('task_definition','task_definition_version')
      ORDER BY table_name`,
  )).rows.map((row) => row.table_name);
  assert.deepEqual(tables, ['task_definition', 'task_definition_version']);
  // 新基线（含 v79）：先应用 v79 的列再应用 v80，二者共存且 v80 不依赖/不破坏 v79。
  const v79Column = (await pool.query(
    `SELECT column_name, column_default FROM information_schema.columns
      WHERE table_name='market_listing_revision' AND column_name='authority_reconciled'`,
  )).rows[0];
  assert.ok(v79Column, 'v79 column market_listing_revision.authority_reconciled must exist on the v79+v80 baseline');
  assert.equal(String(v79Column.column_default), 'false');
  const columns = (await pool.query(
    `SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_name='task_run' AND column_name IN
        ('task_definition_version_id','role_package_release_digest','role_package_digest','artifact_digest','policy_snapshot_digest','authorization_snapshot_digest','assembly_digest')
      ORDER BY column_name`,
  )).rows;
  assert.equal(columns.length, 7);
  assert.ok(columns.every((column) => column.is_nullable === 'YES'), 'new TaskRun columns are nullable (no backfill)');
});

test('负向：未装配/缺 Task Definition → create 失败关闭 TASK_DEFINITION_NOT_ASSEMBLED，0 新行', async () => {
  const base = {
    id: 'run.acx.td02.no-td',
    assignmentId: ASSIGNMENT_ID,
    marketSessionId: SESSION_ID,
    leaseId: LEASE_ID,
    input: { prompt: 'must not create without task definition' },
  };
  const missing = await createTaskRun(base);
  assert.equal(missing.status, 409, JSON.stringify(missing.body));
  assert.equal(codeOf(missing.body), TASK_DEFINITION_NOT_ASSEMBLED);
  assert.equal(await taskRunCountWhere('id=$1', [base.id]), 0);

  const unknown = await createTaskRun({ ...base, id: 'run.acx.td02.unknown-td', taskDefinitionVersionId: 'td.does.not.exist@v1' });
  assert.equal(unknown.status, 409, JSON.stringify(unknown.body));
  assert.equal(codeOf(unknown.body), TASK_DEFINITION_NOT_ASSEMBLED);
  assert.equal(await taskRunCountWhere('id=$1', ['run.acx.td02.unknown-td']), 0);

  // 自报权威字段拒绝（不接受调用方自报 digest/Release）
  const selfReported = await createTaskDefinition('td.acx.td02.self', ASSIGNMENT_ID, {
    rolePackageReleaseId: 'rel.acx.td02',
    assemblyDigest: OTHER_DIGEST,
  });
  assert.equal(selfReported.status, 400, JSON.stringify(selfReported.body));
  assert.equal(codeOf(selfReported.body), 'TASK_DEFINITION_FIELD_NOT_ALLOWED');
  assert.equal((await pool.query("SELECT 1 FROM task_definition WHERE id='td.acx.td02.self'")).rowCount, 0);
});

test('正向：装配成功冻结 Release/Digest、资源绑定、授权与策略快照（P0-01/P0-02 回读）', async (t) => {
  const created = await createTaskDefinition(TASK_DEFINITION_ID, ASSIGNMENT_ID, { taskSpec: { businessGoal: '核对工单', priority: 'P2', dataScope: ['QMS-READ'] } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.taskDefinition.id, TASK_DEFINITION_ID);
  assert.equal(created.body.taskDefinition.tenant_id, TENANT);
  assert.equal(created.body.taskDefinition.role_id, ROLE_ID);
  assert.equal(created.body.version.id, TD_VERSION_V1);
  assert.equal(created.body.version.status, 'PENDING');
  assert.equal(created.body.version.assignment_id, ASSIGNMENT_ID);
  assert.equal(created.body.version.assembly_digest, null);

  // PENDING 版本不可用来创建 TaskRun。
  const pendingCreate = await createTaskRun({
    id: 'run.acx.td02.pending', assignmentId: ASSIGNMENT_ID, marketSessionId: SESSION_ID, leaseId: LEASE_ID,
    taskDefinitionVersionId: TD_VERSION_V1, input: { prompt: 'pending' },
  });
  assert.equal(pendingCreate.status, 409, JSON.stringify(pendingCreate.body));
  assert.equal(codeOf(pendingCreate.body), TASK_DEFINITION_NOT_ASSEMBLED);
  assert.equal(await taskRunCountWhere('id=$1', ['run.acx.td02.pending']), 0);

  // 装配请求不接受调用方自报字段。
  const selfAssemble = await call('POST', `/api/v1/task-definitions/${TASK_DEFINITION_ID}/versions/v1/assemble`, { assemblyDigest: OTHER_DIGEST });
  assert.equal(selfAssemble.status, 400, JSON.stringify(selfAssemble.body));
  assert.equal(codeOf(selfAssemble.body), 'TASK_DEFINITION_FIELD_NOT_ALLOWED');
  const stillPending = (await pool.query('SELECT status FROM task_definition_version WHERE id=$1', [TD_VERSION_V1])).rows[0];
  assert.equal(stillPending.status, 'PENDING');

  const assembled = await assemble(TASK_DEFINITION_ID, 'v1');
  assert.equal(assembled.status, 200, JSON.stringify(assembled.body));
  const version = assembled.body;
  assert.equal(version.status, 'ASSEMBLED');
  assert.equal(version.assignment_id, ASSIGNMENT_ID);
  assert.equal(version.runtime_instance_id, INSTANCE_ID);
  assert.equal(version.role_id, ROLE_ID);
  assert.equal(version.role_package_release_id, 'rel.acx.td02');
  assert.equal(version.role_package_release_digest, mainReleaseDigest);
  assert.equal(version.role_package_id, mainPackage.id);
  assert.equal(version.role_package_digest, mainPackage.content_digest);
  assert.equal(version.artifact_id, mainArtifact.id);
  assert.equal(version.artifact_digest, mainArtifact.content_digest);
  assert.match(version.assembly_digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(computeTaskDefinitionAssemblyDigest(version), version.assembly_digest);
  assert.equal(version.resource_binding.runtimeInstanceId, INSTANCE_ID);
  assert.equal(version.resource_binding.nodeId, NODE_ID);
  assert.equal(version.resource_binding.roleId, ROLE_ID);
  assert.equal(version.policy_snapshot.rolePackageId, mainPackage.id);
  assert.deepEqual(version.policy_snapshot.policies, mainPackage.policies);
  assert.equal(version.policy_snapshot.policyDigest, digestContent(mainPackage.policies));
  assert.equal(version.policy_snapshot_digest, digestContent(version.policy_snapshot));
  // B 线复核 C1：只读策略快照含 B Policy ID/版本/digest + Action Registry，且声明不是 Decision。
  const policySnapshot = version.policy_snapshot;
  const policyRow = (await pool.query("SELECT id FROM policy WHERE subject='admin' AND action='run.task.read'")).rows[0];
  assert.equal(policySnapshot.snapshotRole, 'READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION');
  assert.equal(Object.prototype.hasOwnProperty.call(policySnapshot, 'decisionId'), false, 'policy snapshot must not be a Decision');
  assert.equal(Object.prototype.hasOwnProperty.call(policySnapshot, 'effect'), false, 'policy snapshot must not carry Decision effect');
  assert.equal(policySnapshot.bPolicySnapshot.source, 'pdp.loadPolicySnapshot');
  assert.match(policySnapshot.bPolicySnapshot.policyVersion, /^pol_[0-9a-f]{16}$/);
  assert.match(policySnapshot.bPolicySnapshot.policyDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(policySnapshot.bPolicySnapshot.databasePolicyCount, 1);
  assert.equal(policySnapshot.bPolicySnapshot.builtinPolicyCount > 0, true);
  assert.equal(
    policySnapshot.bPolicySnapshot.policyIds.length,
    policySnapshot.bPolicySnapshot.builtinPolicyCount + policySnapshot.bPolicySnapshot.databasePolicyCount,
  );
  assert.ok(policySnapshot.bPolicySnapshot.policyIds.includes(`policy:${String(policyRow.id)}`));
  assert.ok(policySnapshot.bPolicySnapshot.policyIds.includes('builtin:admin:mkt.session.read:market:*'));
  assert.ok(policySnapshot.bPolicySnapshot.policyIds.includes('builtin:erp-operator:erp.tool.invoke:erp-tool:*'));
  assert.equal(policySnapshot.actionRegistry.source, 'action-registry');
  assert.equal(policySnapshot.actionRegistry.registryId, 'eaagp-action-registry-2026-11-06');
  assert.equal(policySnapshot.actionRegistry.schemaVersion, 'action-registry-v2');
  assert.equal(policySnapshot.actionRegistry.status, 'proposed');
  assert.equal(policySnapshot.actionRegistry.aliasVersion, 'aliases-v2');
  assert.equal(policySnapshot.actionRegistry.digest, digestContent(ACTION_REGISTRY_DATA));
  assert.ok(Array.isArray(policySnapshot.actionRegistry.actions));
  assert.ok(policySnapshot.actionRegistry.actions.includes('run.tool.invoke'));
  assert.ok(policySnapshot.actionRegistry.actions.includes('mkt.session.read'));
  assert.deepEqual(policySnapshot.actionRegistry.actions, [...policySnapshot.actionRegistry.actions].sort());
  assert.equal(new Set(policySnapshot.actionRegistry.actions).size, policySnapshot.actionRegistry.actions.length);
  assert.equal(JSON.stringify(policySnapshot).includes('decisionId'), false, 'policy snapshot must not fabricate a Decision');
  assert.equal(version.authorization_snapshot.assignmentId, ASSIGNMENT_ID);
  assert.equal(version.authorization_snapshot.tenantId, TENANT);
  assert.equal(version.authorization_snapshot.rolePackageReleaseId, 'rel.acx.td02');
  assert.equal(version.authorization_snapshot.releaseContentDigest, mainReleaseDigest);
  // P0-06：Assignment 有 grant_id 时 grantSnapshot 必须非空且完整，并与 Assignment 租户/Release/digest 一致。
  const grantSnapshot = version.authorization_snapshot.grantSnapshot;
  assert.ok(grantSnapshot, 'P0-06: authorization_snapshot.grantSnapshot must be non-null for a snapshot-bearing Assignment');
  assert.equal(grantSnapshot.grantId, 'grant.acx.td02');
  assert.equal(grantSnapshot.grantRevisionAtCreate, 1);
  assert.equal(grantSnapshot.grantEpochAtCreate, 1);
  assert.equal(grantSnapshot.revision, 1);
  assert.equal(grantSnapshot.revocationEpoch, 1);
  assert.equal(grantSnapshot.releaseId, 'rel.acx.td02');
  assert.equal(grantSnapshot.releaseContentDigest, mainReleaseDigest);
  assert.equal(grantSnapshot.tenantId, TENANT);
  assert.equal(grantSnapshot.subjectType, 'ORG_POSITION');
  assert.equal(grantSnapshot.subjectId, 'pos.acx.td02');
  assert.equal(grantSnapshot.subjectDigest, D('9'));
  assert.equal(grantSnapshot.scopeDigest, D('8'));
  assert.equal(version.authorization_snapshot_digest, digestContent(version.authorization_snapshot));
  assert.deepEqual(version.task_spec, { businessGoal: '核对工单', priority: 'P2', dataScope: ['QMS-READ'] });
  // A 只提供 Release ID+Digest 引用：快照里没有 consumable / release.CONSUMABLE。
  const serialized = JSON.stringify(version.release_reference);
  assert.equal(serialized.includes('release.CONSUMABLE'), false);
  assert.equal(serialized.includes('"consumable"'), false);
  const entry = version.release_reference.entries.find((item) => item.releaseId === SKILL_RELEASE);
  assert.ok(entry, 'pinned skill release entry must be present');
  assert.equal(entry.digest, SKILL_DIGEST);
  const ontologyEntry = version.release_reference.ontologyClosure.find((item) => item.releaseId === ONTOLOGY_RELEASE);
  assert.ok(ontologyEntry, 'ontology closure must be present');
  assert.equal(ontologyEntry.digest, COMPILED_DIGEST);
  assert.deepEqual(ontologyEntry.dependencyClosure, CLOSURE);

  // 重复装配幂等，不重写 digest。
  const again = await assemble(TASK_DEFINITION_ID, 'v1');
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.assembly_digest, version.assembly_digest);
  assert.equal(again.body.assembled_at, version.assembled_at);

  const detail = await call('GET', `/api/v1/task-definitions/${TASK_DEFINITION_ID}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.versions.length, 1);
  assert.equal(detail.body.versions[0].status, 'ASSEMBLED');
  const fetched = await call('GET', `/api/v1/task-definitions/${TASK_DEFINITION_ID}/versions/v1`);
  assert.equal(fetched.status, 200, JSON.stringify(fetched.body));
  assert.equal(fetched.body.assembly_digest, version.assembly_digest);

  t.diagnostic(`ACX-RUN-TD-02-EVIDENCE ${JSON.stringify({
    taskDefinitionId: TASK_DEFINITION_ID,
    taskDefinitionVersionId: TD_VERSION_V1,
    status: version.status,
    assemblyDigest: version.assembly_digest,
    rolePackageReleaseId: version.role_package_release_id,
    rolePackageReleaseDigest: version.role_package_release_digest,
    rolePackageDigest: version.role_package_digest,
    artifactId: version.artifact_id,
    artifactDigest: version.artifact_digest,
    policySnapshotDigest: version.policy_snapshot_digest,
    authorizationSnapshotDigest: version.authorization_snapshot_digest,
    skillReleaseId: entry.releaseId,
    skillDigest: entry.digest,
    ontologyReleaseId: ontologyEntry.releaseId,
    ontologyDigest: ontologyEntry.digest,
  })}`);
});

test('正向：装配后 TaskRun 创建成功，PENDING 并固定 Assignment/Release/Artifact/Digest/Lease', async (t) => {
  const id = 'run.acx.td02.ok';
  const created = await createTaskRun({
    id,
    assignmentId: ASSIGNMENT_ID,
    marketSessionId: SESSION_ID,
    leaseId: LEASE_ID,
    taskDefinitionVersionId: TD_VERSION_V1,
    // 自报字段不参与快照（服务端从 Task Definition Version 复制固定事实）
    rolePackageReleaseDigest: OTHER_DIGEST,
    input: { businessGoal: 'run boundary check' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const run = created.body;
  const td = (await pool.query('SELECT * FROM task_definition_version WHERE id=$1', [TD_VERSION_V1])).rows[0];
  assert.equal(run.status, 'PENDING');
  assert.notEqual(run.status, 'RUNNING');
  assert.equal(run.task_definition_version_id, TD_VERSION_V1);
  assert.equal(run.assignment_id, ASSIGNMENT_ID);
  assert.equal(run.package_release_id, 'rel.acx.td02');
  assert.equal(run.role_package_id, mainPackage.id);
  assert.equal(run.artifact_id, mainArtifact.id);
  assert.equal(run.runtime_instance_id, INSTANCE_ID);
  assert.equal(run.role_package_release_digest, mainReleaseDigest);
  assert.equal(run.role_package_digest, mainPackage.content_digest);
  assert.equal(run.artifact_digest, mainArtifact.content_digest);
  assert.equal(run.policy_snapshot_digest, td.policy_snapshot_digest);
  assert.equal(run.authorization_snapshot_digest, td.authorization_snapshot_digest);
  assert.equal(run.assembly_digest, td.assembly_digest);
  assert.notEqual(run.role_package_release_digest, OTHER_DIGEST, 'caller self-reported digest must be ignored');

  const bindings = (await pool.query('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1', [id])).rows;
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].status, 'ACTIVE');
  assert.equal(bindings[0].lease_id, LEASE_ID);
  assert.equal(bindings[0].session_id, SESSION_ID);
  assert.equal(bindings[0].lease_generation, 3);
  assert.equal(run.session_id, SESSION_ID);

  // 既有 Lease 门禁仍生效：有效 binding → dispatch/start 成功；创建后仍 PENDING 直到 dispatch。
  const dispatched = await call('POST', `/api/v1/task-runs/${id}/dispatch`, {});
  assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
  assert.equal(dispatched.body.status, 'DISPATCHING');
  const started = await call('POST', `/api/v1/task-runs/${id}/start`, {});
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.status, 'RUNNING');
  assert.equal(started.body.assembly_digest, td.assembly_digest);
  t.diagnostic(`ACX-RUN-TD-02-TASKRUN ${JSON.stringify({
    taskRunId: id,
    statusAfterCreate: 'PENDING',
    statusAfterStart: started.body.status,
    task_definition_version_id: run.task_definition_version_id,
    assignment_id: run.assignment_id,
    package_release_id: run.package_release_id,
    role_package_id: run.role_package_id,
    artifact_id: run.artifact_id,
    assembly_digest: run.assembly_digest,
    lease_binding: { lease_id: bindings[0].lease_id, session_id: bindings[0].session_id, lease_generation: bindings[0].lease_generation, status: bindings[0].status },
  })}`);
});

test('负向：装配失败（缺 Release / 缺 Digest / 非可部署 / 未就绪）不产生可调度对象', async () => {
  const cases = [];

  // 1) 缺 Release（desired_release_id IS NULL）
  {
    await insertNodeAndInstance(pool, 'norel');
    // 使用同 role 的新实例；runtime_assignments 旧唯一键 (runtime_instance_id, role_id) 不冲突。
    await insertAssignment(pool, { id: 'asg.acx.td02.norel', instanceId: `${INSTANCE_ID}.norel`, releaseId: null, artifactId: null, digest: null, state: 'pending', acceptNewTasks: false, observedAccept: false });
    const tdId = 'td.acx.td02.norel';
    const made = await createTaskDefinition(tdId, 'asg.acx.td02.norel');
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const res = await assemble(tdId);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(codeOf(res.body), 'TASK_DEFINITION_RELEASE_REQUIRED');
    cases.push([tdId, 'TASK_DEFINITION_RELEASE_REQUIRED']);
  }

  // 2) 缺 Digest（package_release.content_digest IS NULL）
  {
    await insertNodeAndInstance(pool, 'nodigest');
    await insertReleaseRow(pool, { id: 'rel.acx.td02.nodigest', artifactId: mainArtifact.id, contentDigest: null });
    await insertAssignment(pool, {
      id: 'asg.acx.td02.nodigest', instanceId: `${INSTANCE_ID}.nodigest`, releaseId: 'rel.acx.td02.nodigest',
      artifactId: mainArtifact.id, digest: null,
    });
    const tdId = 'td.acx.td02.nodigest';
    const made = await createTaskDefinition(tdId, 'asg.acx.td02.nodigest');
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const res = await assemble(tdId);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(codeOf(res.body), 'TASK_DEFINITION_RELEASE_DIGEST_MISSING');
    cases.push([tdId, 'TASK_DEFINITION_RELEASE_DIGEST_MISSING']);
  }

  // 3) Release 非可部署（PENDING_APPROVAL）
  {
    await insertNodeAndInstance(pool, 'notdeploy');
    await insertReleaseRow(pool, { id: 'rel.acx.td02.pending', artifactId: mainArtifact.id, contentDigest: mainReleaseDigest, status: 'PENDING_APPROVAL' });
    await insertAssignment(pool, {
      id: 'asg.acx.td02.notdeploy', instanceId: `${INSTANCE_ID}.notdeploy`, releaseId: 'rel.acx.td02.pending',
      artifactId: mainArtifact.id, digest: mainReleaseDigest,
    });
    const tdId = 'td.acx.td02.notdeploy';
    const made = await createTaskDefinition(tdId, 'asg.acx.td02.notdeploy');
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const res = await assemble(tdId);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(codeOf(res.body), 'TASK_DEFINITION_RELEASE_NOT_DEPLOYABLE');
    cases.push([tdId, 'TASK_DEFINITION_RELEASE_NOT_DEPLOYABLE']);
  }

  // 4) Assignment 未就绪
  {
    await insertNodeAndInstance(pool, 'notready');
    await insertAssignment(pool, {
      id: 'asg.acx.td02.notready', instanceId: `${INSTANCE_ID}.notready`, releaseId: 'rel.acx.td02',
      artifactId: mainArtifact.id, digest: mainReleaseDigest, state: 'pending', acceptNewTasks: false, observedAccept: false,
    });
    const tdId = 'td.acx.td02.notready';
    const made = await createTaskDefinition(tdId, 'asg.acx.td02.notready');
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const res = await assemble(tdId);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(codeOf(res.body), 'TASK_DEFINITION_ASSIGNMENT_NOT_READY');
    cases.push([tdId, 'TASK_DEFINITION_ASSIGNMENT_NOT_READY']);
  }

  for (const [tdId, expectedCode] of cases) {
    const failed = (await pool.query('SELECT * FROM task_definition_version WHERE task_definition_id=$1', [tdId])).rows;
    assert.equal(failed.length, 1);
    assert.equal(failed[0].status, 'FAILED', `${tdId} must stay FAILED, not ASSEMBLED`);
    assert.equal(failed[0].failure_code, expectedCode);
    assert.equal(failed[0].assembly_digest, null);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM task_definition_version WHERE task_definition_id=$1 AND status='ASSEMBLED'", [tdId])).rows[0].n, 0);
    const retry = await assemble(tdId);
    assert.equal(retry.status, 409, JSON.stringify(retry.body));
    assert.equal(codeOf(retry.body), 'TASK_DEFINITION_ASSEMBLY_FAILED');
    const runId = `run.acx.td02.failed.${expectedCode.toLowerCase()}`;
    const created = await createTaskRun({
      id: runId, assignmentId: ASSIGNMENT_ID, marketSessionId: SESSION_ID, leaseId: LEASE_ID,
      taskDefinitionVersionId: failed[0].id, input: { prompt: 'must not create from failed definition' },
    });
    assert.equal(created.status, 409, JSON.stringify(created.body));
    assert.equal(codeOf(created.body), TASK_DEFINITION_NOT_ASSEMBLED);
    assert.equal(await taskRunCountWhere('id=$1', [runId]), 0);
  }
});

test('负向：RolePackage 未按 P0-02 钉住 / 权威 Digest 失配 → 装配失败，不产生可调度对象', async () => {
  // 未钉住：旧组包路径（不带 ontologies），dependency_manifest 保持 NULL。
  const unpinnedPkg = await createRolePackage(ROLE_ID, {
    versionLabel: 'legacy-unpinned',
    assets: { skills: [SKILL_RELEASE], tools: [], knowledge: [], contexts: [] },
    policies: { policyVersion: 'pol.acx.td02.unpinned' },
    evaluation: {},
  });
  assert.equal(unpinnedPkg.status, 200, JSON.stringify(unpinnedPkg.body));
  assert.equal(unpinnedPkg.body.dependency_manifest, null);
  const unpinnedBuilt = await createBuildArtifact(unpinnedPkg.body.id, 'ba.acx.td02.unpinned');
  assert.equal(unpinnedBuilt.status, 200, JSON.stringify(unpinnedBuilt.body));
  await insertNodeAndInstance(pool, 'unpinned');
  await insertReleaseRow(pool, { id: 'rel.acx.td02.unpinned', artifactId: unpinnedBuilt.body.id, contentDigest: unpinnedBuilt.body.content_digest });
  await insertAssignment(pool, {
    id: 'asg.acx.td02.unpinned', instanceId: `${INSTANCE_ID}.unpinned`, releaseId: 'rel.acx.td02.unpinned',
    artifactId: unpinnedBuilt.body.id, digest: unpinnedBuilt.body.content_digest,
  });
  const unpinnedTd = 'td.acx.td02.unpinned';
  assert.equal((await createTaskDefinition(unpinnedTd, 'asg.acx.td02.unpinned')).status, 200);
  const unpinnedAssemble = await assemble(unpinnedTd);
  assert.equal(unpinnedAssemble.status, 409, JSON.stringify(unpinnedAssemble.body));
  assert.equal(codeOf(unpinnedAssemble.body), 'TASK_DEFINITION_ROLE_PACKAGE_NOT_AUTHORITY_PINNED');
  const unpinnedRow = (await pool.query('SELECT status, assembly_digest FROM task_definition_version WHERE task_definition_id=$1', [unpinnedTd])).rows[0];
  assert.equal(unpinnedRow.status, 'FAILED');
  assert.equal(unpinnedRow.assembly_digest, null);
  assert.equal(await taskRunCountWhere("id='run.acx.td02.unpinned'"), 0);

  // 权威失配：组包并构建后，A Release digest 被改变；装配必须经 P0-01 回读失败关闭。
  const mismatchPkg = await createRolePackage('role.acx.td02.mismatch', {
    versionLabel: '1.0.0',
    assets: {
      skills: [{ assetId: 'skill.acx.td02.mismatch', versionId: MISMATCH_SKILL_RELEASE }],
      tools: [],
      knowledge: [],
      contexts: [],
      ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: ONTOLOGY_RELEASE }],
    },
    policies: { policyVersion: 'pol.acx.td02.mismatch' },
    evaluation: {},
  });
  assert.equal(mismatchPkg.status, 200, JSON.stringify(mismatchPkg.body));
  const mismatchBuilt = await createBuildArtifact(mismatchPkg.body.id, 'ba.acx.td02.mismatch');
  assert.equal(mismatchBuilt.status, 200, JSON.stringify(mismatchBuilt.body));
  // 模拟 A Release 内容变化（只改测试隔离库里的 asset_version；不改 RolePackage manifest）。
  await pool.query('UPDATE asset_version SET content_digest=$2 WHERE id=$1', [MISMATCH_SKILL_RELEASE, OTHER_DIGEST]);
  await insertNodeAndInstance(pool, 'mismatch');
  await insertReleaseRow(pool, { id: 'rel.acx.td02.mismatch', artifactId: mismatchBuilt.body.id, contentDigest: mismatchBuilt.body.content_digest });
  await insertAssignment(pool, {
    id: 'asg.acx.td02.mismatch', instanceId: `${INSTANCE_ID}.mismatch`, roleId: 'role.acx.td02.mismatch',
    releaseId: 'rel.acx.td02.mismatch', artifactId: mismatchBuilt.body.id, digest: mismatchBuilt.body.content_digest,
  });
  const mismatchTd = 'td.acx.td02.mismatch';
  assert.equal((await createTaskDefinition(mismatchTd, 'asg.acx.td02.mismatch')).status, 200);
  const mismatchAssemble = await assemble(mismatchTd);
  assert.equal(mismatchAssemble.status, 409, JSON.stringify(mismatchAssemble.body));
  assert.equal(codeOf(mismatchAssemble.body), 'TASK_DEFINITION_RELEASE_AUTHORITY_MISMATCH');
  const mismatchRow = (await pool.query('SELECT status, assembly_digest FROM task_definition_version WHERE task_definition_id=$1', [mismatchTd])).rows[0];
  assert.equal(mismatchRow.status, 'FAILED');
  assert.equal(mismatchRow.assembly_digest, null);
});

test('负向：装配后与 Assignment 不一致 / 摘要被篡改 → 创建失败关闭；派发也失败关闭', async (t) => {
  // 第二个同租户 Assignment（同 role，新实例）用来装配另一个 Task Definition Version。
  await insertNodeAndInstance(pool, 'other');
  await insertAssignment(pool, {
    id: 'asg.acx.td02.other', instanceId: `${INSTANCE_ID}.other`, releaseId: 'rel.acx.td02',
    artifactId: mainArtifact.id, digest: mainReleaseDigest,
  });
  const otherTd = 'td.acx.td02.other';
  assert.equal((await createTaskDefinition(otherTd, 'asg.acx.td02.other')).status, 200);
  const otherAssembled = await assemble(otherTd);
  assert.equal(otherAssembled.status, 200, JSON.stringify(otherAssembled.body));

  const mismatch = await createTaskRun({
    id: 'run.acx.td02.assignment-mismatch', assignmentId: ASSIGNMENT_ID, marketSessionId: SESSION_ID, leaseId: LEASE_ID,
    taskDefinitionVersionId: `${otherTd}@v1`, input: { prompt: 'other assignment definition' },
  });
  assert.equal(mismatch.status, 409, JSON.stringify(mismatch.body));
  assert.equal(codeOf(mismatch.body), 'TASK_DEFINITION_ASSIGNMENT_MISMATCH');
  assert.equal(await taskRunCountWhere('id=$1', ['run.acx.td02.assignment-mismatch']), 0);

  // 篡改已装配版本的冻结列：assembly_digest 复算不一致 → 失败关闭。
  const tamperTd = 'td.acx.td02.tamper';
  assert.equal((await createTaskDefinition(tamperTd, ASSIGNMENT_ID)).status, 200);
  const tamperAssembled = await assemble(tamperTd);
  assert.equal(tamperAssembled.status, 200, JSON.stringify(tamperAssembled.body));
  await pool.query('UPDATE task_definition_version SET artifact_digest=$2 WHERE id=$1', [`${tamperTd}@v1`, OTHER_DIGEST]);
  const tampered = await createTaskRun({
    id: 'run.acx.td02.tampered', assignmentId: ASSIGNMENT_ID, marketSessionId: SESSION_ID, leaseId: LEASE_ID,
    taskDefinitionVersionId: `${tamperTd}@v1`, input: { prompt: 'tampered definition' },
  });
  assert.equal(tampered.status, 409, JSON.stringify(tampered.body));
  assert.equal(codeOf(tampered.body), TASK_DEFINITION_NOT_ASSEMBLED);
  assert.equal(tampered.body?.error?.details?.reason, 'ASSEMBLY_DIGEST_MISMATCH');
  assert.equal(await taskRunCountWhere('id=$1', ['run.acx.td02.tampered']), 0);

  // 历史任务（无 Task Definition）即使有合法 Lease binding，也不得派发；状态不变、无 RUNNING。
  const legacyId = 'run.acx.td02.legacy-bound';
  await pool.query(
    `INSERT INTO task_run (id,runtime_instance_id,assignment_id,package_release_id,role_package_id,artifact_id,status,session_id)
     VALUES ($1,$2,$3,'rel.acx.td02',$4,$5,'PENDING',$6)`,
    [legacyId, INSTANCE_ID, ASSIGNMENT_ID, mainPackage.id, mainArtifact.id, SESSION_ID],
  );
  await pool.query(
    `INSERT INTO task_run_lease_binding (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status)
     VALUES ('trlb.acx.td02.legacy',$1,$2,$3,$4,3,'ACTIVE')`,
    [legacyId, LEASE_ID, TENANT, SESSION_ID],
  );
  const legacyDispatch = await call('POST', `/api/v1/task-runs/${legacyId}/dispatch`, {});
  assert.equal(legacyDispatch.status, 409, JSON.stringify(legacyDispatch.body));
  assert.equal(codeOf(legacyDispatch.body), TASK_DEFINITION_NOT_ASSEMBLED);
  const legacyAfter = (await pool.query('SELECT status, task_definition_version_id FROM task_run WHERE id=$1', [legacyId])).rows[0];
  assert.equal(legacyAfter.status, 'PENDING');
  assert.equal(legacyAfter.task_definition_version_id, null);

  // 历史只读兼容且不回填。
  const listed = await call('GET', '/api/v1/task-runs');
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const legacyRead = listed.body.items.find((item) => item.id === legacyId);
  assert.ok(legacyRead, 'legacy TaskRun must remain readable');
  assert.equal(legacyRead.task_definition_version_id, null);
  assert.equal(legacyRead.assembly_digest, null);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM task_run WHERE task_definition_version_id IS NULL')).rows[0].n > 0, true);

  // 历史无 Task Definition 的 DISPATCHING 任务 start 也失败关闭。
  const legacyDispatching = 'run.acx.td02.legacy-dispatching';
  await pool.query(
    `INSERT INTO task_run (id,runtime_instance_id,assignment_id,status,session_id)
     VALUES ($1,$2,$3,'DISPATCHING',$4)`,
    [legacyDispatching, INSTANCE_ID, ASSIGNMENT_ID, SESSION_ID],
  );
  await pool.query(
    `INSERT INTO task_run_lease_binding (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status)
     VALUES ('trlb.acx.td02.legacy-dis',$1,$2,$3,$4,3,'ACTIVE')`,
    [legacyDispatching, LEASE_ID, TENANT, SESSION_ID],
  );
  const legacyStart = await call('POST', `/api/v1/task-runs/${legacyDispatching}/start`, {});
  assert.equal(legacyStart.status, 409, JSON.stringify(legacyStart.body));
  assert.equal(codeOf(legacyStart.body), TASK_DEFINITION_NOT_ASSEMBLED);
  assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', [legacyDispatching])).rows[0].status, 'DISPATCHING');

  // 无 Lease 的历史任务仍保持既有 C2 语义（TASK_LEASE_BINDING_REQUIRED 优先）。
  const legacyUnbound = 'run.acx.td02.legacy-unbound';
  await pool.query("INSERT INTO task_run (id,runtime_instance_id,assignment_id,status,session_id) VALUES ($1,$2,$3,'PENDING',NULL)", [legacyUnbound, INSTANCE_ID, ASSIGNMENT_ID]);
  const unboundDispatch = await call('POST', `/api/v1/task-runs/${legacyUnbound}/dispatch`, {});
  assert.equal(unboundDispatch.status, 409, JSON.stringify(unboundDispatch.body));
  assert.equal(codeOf(unboundDispatch.body), 'TASK_LEASE_BINDING_REQUIRED');
  t.diagnostic(`ACX-RUN-TD-02-NEGATIVE ${JSON.stringify({
    assignmentMismatch: codeOf(mismatch.body),
    tampered: codeOf(tampered.body),
    legacyBoundDispatch: codeOf(legacyDispatch.body),
    legacyUnboundDispatch: codeOf(unboundDispatch.body),
    runningTaskRunsFromFailedCases: 0,
  })}`);
});

test('既有 Lease 门禁仍生效：无 Lease/过期 Lease 均拒绝，不产生无 Task Definition 的调度', async () => {
  // 缺 Lease 字段 → 既有 400 TASK_LEASE_BINDING_REQUIRED（未到 Task Definition 门禁）。
  const noLease = await createTaskRun({
    id: 'run.acx.td02.no-lease', assignmentId: ASSIGNMENT_ID, taskDefinitionVersionId: TD_VERSION_V1, input: { prompt: 'no lease' },
  });
  assert.equal(noLease.status, 400, JSON.stringify(noLease.body));
  assert.equal(codeOf(noLease.body), 'TASK_LEASE_BINDING_REQUIRED');
  assert.equal(await taskRunCountWhere('id=$1', ['run.acx.td02.no-lease']), 0);

  // 过期 Lease：创建时绑定快照成功（既有创建语义），start 时被既有 Lease 门禁拒绝，状态保持 DISPATCHING。
  const expiredRunId = 'run.acx.td02.expired-lease';
  const created = await createTaskRun({
    id: expiredRunId, assignmentId: ASSIGNMENT_ID, marketSessionId: EXPIRED_SESSION_ID, leaseId: EXPIRED_LEASE_ID,
    taskDefinitionVersionId: TD_VERSION_V1, input: { prompt: 'expired lease' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.status, 'PENDING');
  const dispatched = await call('POST', `/api/v1/task-runs/${expiredRunId}/dispatch`, {});
  assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
  assert.equal(dispatched.body.status, 'DISPATCHING');
  const started = await call('POST', `/api/v1/task-runs/${expiredRunId}/start`, {});
  assert.equal(started.status, 409, JSON.stringify(started.body));
  assert.equal(codeOf(started.body), 'LEASE_EXPIRED');
  assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', [expiredRunId])).rows[0].status, 'DISPATCHING');

  // 后续 Release 变化不改写旧 TaskRun 的固定事实（REQ-RUN-002）。
  const before = (await pool.query("SELECT * FROM task_run WHERE id='run.acx.td02.ok'")).rows[0];
  await insertReleaseRow(pool, { id: 'rel.acx.td02.next', artifactId: mainArtifact.id, contentDigest: OTHER_DIGEST });
  await pool.query("UPDATE runtime_assignments SET desired_release_id='rel.acx.td02.next' WHERE id=$1", [ASSIGNMENT_ID]);
  await pool.query('UPDATE package_release SET content_digest=$2 WHERE id=$1', ['rel.acx.td02', OTHER_DIGEST]);
  const after = (await pool.query("SELECT * FROM task_run WHERE id='run.acx.td02.ok'")).rows[0];
  for (const field of ['assignment_id', 'package_release_id', 'role_package_id', 'artifact_id', 'task_definition_version_id',
    'role_package_release_digest', 'role_package_digest', 'artifact_digest', 'policy_snapshot_digest',
    'authorization_snapshot_digest', 'assembly_digest', 'input', 'result', 'status']) {
    assert.deepEqual(after[field], before[field], `old TaskRun.${field} must not be rewritten by a later Release change`);
  }
  const oldTd = (await pool.query('SELECT status, assembly_digest FROM task_definition_version WHERE id=$1', [TD_VERSION_V1])).rows[0];
  assert.equal(oldTd.status, 'ASSEMBLED');
  assert.equal(oldTd.assembly_digest, before.assembly_digest);
  const oldRunCount = await taskRunCountWhere("id='run.acx.td02.ok'");
  assert.equal(oldRunCount, 1);
});

test('P0-06 集成：既有 Assignment 有 grant_id 时 grantSnapshot 必须完整一致；旧无 grant_id 行拒绝装配', async (t) => {
  // 上一用例末尾模拟了后续 Release 变化（改 rel.acx.td02 digest）；本用例专注 P0-06 快照校验，先恢复该夹具。
  await pool.query('UPDATE package_release SET content_digest=$2 WHERE id=$1', ['rel.acx.td02', mainReleaseDigest]);
  const cases = [];
  // 旧无 grant_id 行：不得装配，错误码 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED。
  {
    await insertNodeAndInstance(pool, 'nogr');
    await insertAssignment(pool, {
      id: 'asg.acx.td02.nogr', instanceId: `${INSTANCE_ID}.nogr`,
      releaseId: 'rel.acx.td02', artifactId: mainArtifact.id, digest: mainReleaseDigest,
      grantId: null,
    });
    const tdId = 'td.acx.td02.nogr';
    assert.equal((await createTaskDefinition(tdId, 'asg.acx.td02.nogr')).status, 200);
    const res = await assemble(tdId);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(codeOf(res.body), 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED');
    const row = (await pool.query('SELECT status, assembly_digest FROM task_definition_version WHERE id=$1', [`${tdId}@v1`])).rows[0];
    assert.equal(row.status, 'FAILED');
    assert.equal(row.assembly_digest, null);
    const run = await createTaskRun({
      id: 'run.acx.td02.nogr', assignmentId: 'asg.acx.td02.nogr', marketSessionId: SESSION_ID, leaseId: LEASE_ID,
      taskDefinitionVersionId: `${tdId}@v1`, input: { prompt: 'legacy assignment' },
    });
    assert.equal(run.status, 409, JSON.stringify(run.body));
    assert.equal(codeOf(run.body), 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED');
    assert.equal(await taskRunCountWhere('id=$1', ['run.acx.td02.nogr']), 0);
    cases.push(['no grant_id', 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED']);
  }
  // 有 grant_id 但缺字段：TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE。
  {
    await insertNodeAndInstance(pool, 'inc');
    await insertAssignment(pool, {
      id: 'asg.acx.td02.inc', instanceId: `${INSTANCE_ID}.inc`,
      releaseId: 'rel.acx.td02', artifactId: mainArtifact.id, digest: mainReleaseDigest,
      subjectDigest: null,
    });
    const tdId = 'td.acx.td02.inc';
    assert.equal((await createTaskDefinition(tdId, 'asg.acx.td02.inc')).status, 200);
    const res = await assemble(tdId);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(codeOf(res.body), 'TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE');
    assert.ok((res.body?.error?.details?.missing ?? []).includes('subject_digest'));
    const row = (await pool.query('SELECT status, assembly_digest FROM task_definition_version WHERE id=$1', [`${tdId}@v1`])).rows[0];
    assert.equal(row.status, 'FAILED');
    assert.equal(row.assembly_digest, null);
    cases.push(['incomplete snapshot', 'TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE']);
  }
  // 有 grant_id 但租户/Release/digest 与 Assignment 不一致：TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_MISMATCH。
  for (const [label, options] of [
    ['tenant', { snapshotTenantId: OTHER_TENANT }],
    ['release-id', { snapshotReleaseId: 'rel.acx.td02.other' }],
    ['release-digest', { snapshotReleaseDigest: OTHER_DIGEST }],
  ]) {
    const suffix = `mis${label.replace(/[^a-z]/g, '')}`;
    await insertNodeAndInstance(pool, suffix);
    await insertAssignment(pool, {
      id: `asg.acx.td02.${suffix}`, instanceId: `${INSTANCE_ID}.${suffix}`,
      releaseId: 'rel.acx.td02', artifactId: mainArtifact.id, digest: mainReleaseDigest,
      ...options,
    });
    const tdId = `td.acx.td02.${suffix}`;
    assert.equal((await createTaskDefinition(tdId, `asg.acx.td02.${suffix}`)).status, 200);
    const res = await assemble(tdId);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(codeOf(res.body), 'TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_MISMATCH', `${label}: ${JSON.stringify(res.body)}`);
    const row = (await pool.query('SELECT status, assembly_digest FROM task_definition_version WHERE id=$1', [`${tdId}@v1`])).rows[0];
    assert.equal(row.status, 'FAILED');
    assert.equal(row.assembly_digest, null);
    cases.push([`mismatch ${label}`, 'TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_MISMATCH']);
  }
  t.diagnostic(`ACX-RUN-TD-02-P006 ${JSON.stringify({ cases, assembledRows: 0 })}`);
});

test('边界：不改 A 资产表、不写 release.CONSUMABLE、不重造 B 的 Policy/Decision', async () => {
  const source = readFileSync(new URL('../src/task-definition.ts', import.meta.url), 'utf8');
  const fleet = readFileSync(new URL('../src/fleet-v1.ts', import.meta.url), 'utf8');
  const impl = `${source}\n${fleet}`;
  assert.equal(impl.includes('release.CONSUMABLE'), false);
  assert.equal(/INSERT\s+INTO\s+asset_|UPDATE\s+asset_|DELETE\s+FROM\s+asset_/i.test(source), false, 'Task Definition must not write A asset tables');
  assert.equal(/INSERT\s+INTO\s+policy\b|INSERT\s+INTO\s+authorization_decisions\b/i.test(impl), false, 'Task Definition must not fabricate B policies/decisions');
  assert.match(source, /rereadPinnedRolePackageAuthority/, 'assembly must reread via P0-01/P0-02 authority model');
  assert.match(source, /TASK_DEFINITION_NOT_ASSEMBLED/);
  const code = await pool.query(
    "SELECT count(*)::int AS n FROM task_definition_version WHERE assembly_digest IS NOT NULL AND status <> 'ASSEMBLED'",
  );
  assert.equal(code.rows[0].n, 0);
  assert.equal(TASK_DEFINITION_NOT_ASSEMBLED, 'TASK_DEFINITION_NOT_ASSEMBLED');
});
