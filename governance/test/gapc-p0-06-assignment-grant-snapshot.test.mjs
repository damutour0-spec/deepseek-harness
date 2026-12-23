// GAPC-P0-06：Assignment 保存 Grant 快照（RUN 域；v81 expand / v82 unique swap）。
// 隔离库：默认 embedded PostgreSQL；可用 GAPC_P0_06_PG_URL 指向一次性 PG16（本机无则 NOT RUN）。
// 覆盖：T0 正向快照与权威 Grant/Release 行逐项一致（含多岗位/多 Grant/新唯一键）；
//       T1 READY 需要观测 digest 一致 + scope 匹配 + Grant 当前有效 ACTIVE；T2 投影 DRAINING/观察列；
//       负向（非 ACTIVE/过期/跨租户/digest/主体/范围/缺字段/旧约束）全部 0 新行；
//       旧无 grant_id 行在 TaskRun/调度/TD-02/心跳被拒绝（ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED）；
//       R5 状态词表映射与 DRAINING/RETIRED 不接新任务。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import { digestContent } from '../src/compiler.ts';
import { normalizeGrantCapabilities } from '../src/grant-authority.ts';
import {
  ASSIGNMENT_STATE_MAP,
  assignmentStateAcceptsNewTasks,
  assignmentStateSemantics,
  normalizeAssignmentState,
} from '../src/assignment-grant.ts';
import { insertGrantRow, revokeGrantFixture } from './gapc-p0-05-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapc_p006_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_06_PGDATA_DIR || embeddedDataDir(HERE, 'gapc-p0-06');
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousLeaseEnforcement = process.env.LEASE_ENFORCEMENT;

const TENANT = 'tenant-gapc-p006';
const OTHER_TENANT = 'tenant-gapc-p006-other';
const NODE_ID = 'node.gapc.p006';
const INSTANCE_ID = 'dsh.gapc.p006';
const POSITION = 'pos.p006.one';
const D = (char) => `sha256:${char.repeat(64)}`;
const RELEASE_DIGEST = D('b');
const A_RELEASE_DIGEST = D('a');
const DEFAULT_CAPABILITIES = {
  skills: [{ skillId: 'skill.p006', version: '1.0.0', contentDigest: D('3') }],
  tools: [{ toolId: 'tool.p006', version: '1.0.0', schemaDigest: null, executionMode: 'GATEWAY' }],
  contexts: [],
  dataScopes: ['QMS-READ'],
};

let epg;
let pool;
let app;
let instanceReady = false;

async function runMigrations(client, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const registry = await import('../db/migrations.mjs');
  for (const file of files) {
    await registry.ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function ensureInstance(client, suffix = 'main') {
  await client.query(
    `INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered') ON CONFLICT (id) DO NOTHING`,
    [`${NODE_ID}.${suffix}`, TENANT],
  );
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true) ON CONFLICT (id) DO NOTHING`,
    [`${INSTANCE_ID}.${suffix}`, `${NODE_ID}.${suffix}`],
  );
  return { nodeId: `${NODE_ID}.${suffix}`, instanceId: `${INSTANCE_ID}.${suffix}` };
}

async function seedWorld(client, suffix, options = {}) {
  const tenantId = options.tenantId ?? TENANT;
  const roleTenantId = options.roleTenantId ?? tenantId;
  const roleId = `role.p006.${suffix}`;
  const packageId = `rp.p006.${suffix}`;
  const artifactId = `ba.p006.${suffix}`;
  const releaseId = `rel.p006.${suffix}`;
  const assetId = `asset.p006.${suffix}`;
  const assetVersionId = `assetv_p006_${suffix}`;
  const packageDigest = digestContent({ suffix, assets: {}, policies: {}, evaluation: {} });
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Skill',$1,'fixture',$2,'active','skill','skill')`,
    [assetId, tenantId],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,$2,'1.0.0',$3,$3,'{}','[]','{}','passed','fixture','ACTIVE','PUBLISHED','apr.p006.$3','skill')`,
    [assetVersionId, assetId, A_RELEASE_DIGEST],
  );
  await client.query(
    `INSERT INTO ontology_spec
       (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
     VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,'{"toolRefs":[]}'::jsonb,'{}'::jsonb,'[]'::jsonb)`,
    [assetVersionId, tenantId, digestContent({ fixture: assetVersionId }), A_RELEASE_DIGEST],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,$1,$2,'active')`,
    [roleId, roleTenantId],
  );
  const manifest = {
    schemaVersion: 'eaagp.role-package-authority/v1',
    entries: [{
      usageType: 'skills', releaseId: assetVersionId, assetId, version: '1.0.0',
      digest: A_RELEASE_DIGEST, freezeStatus: 'PUBLISHED',
    }],
    ontologyClosure: [{
      releaseId: assetVersionId, assetId, version: '1.0.0',
      digest: A_RELEASE_DIGEST, dependencyClosure: {},
    }],
  };
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest, dependency_manifest)
     VALUES ($1,$2,'1.0.0','{}'::jsonb,'{}'::jsonb,'{}'::jsonb,$3,$4::jsonb)`,
    [packageId, roleId, packageDigest, JSON.stringify(manifest)],
  );
  await client.query(
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest)
     VALUES ($1,$2,'dsh','0.2.1-test',$3)`,
    [artifactId, packageId, options.releaseDigest ?? RELEASE_DIGEST],
  );
  await client.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,$4)`,
    [releaseId, artifactId, options.releaseDigest ?? RELEASE_DIGEST, options.releaseStatus ?? 'APPROVED'],
  );
  return {
    tenantId, roleId, packageId, artifactId, releaseId,
    releaseDigest: options.releaseDigest ?? RELEASE_DIGEST,
    rolePackageDigest: packageDigest,
    assetVersionId, aReleaseDigest: A_RELEASE_DIGEST,
  };
}

async function seedGrant(client, world, suffix, overrides = {}) {
  const row = {
    grant_id: overrides.grant_id ?? `agr.p006.${suffix}`,
    tenant_id: overrides.tenant_id ?? world.tenantId,
    status: overrides.status ?? 'ACTIVE',
    subject_type: 'ORG_POSITION',
    subject_json: overrides.subject_json ?? { orgPositionIds: [POSITION] },
    subject_digest: overrides.subject_digest ?? D('1'),
    listing_id: overrides.listing_id ?? `lst.p006.${suffix}`,
    revision_no: '1',
    role_package_id: overrides.role_package_id ?? world.packageId,
    package_digest: overrides.package_digest ?? world.rolePackageDigest,
    release_id: overrides.release_id ?? world.releaseId,
    release_content_digest: overrides.release_content_digest ?? world.releaseDigest,
    allowed_capabilities: overrides.allowed_capabilities ?? DEFAULT_CAPABILITIES,
    capability_digest: overrides.capability_digest ?? D('f'),
    effective_at: overrides.effective_at ?? new Date(Date.now() - 3600_000).toISOString(),
    expires_at: overrides.expires_at === undefined ? new Date(Date.now() + 3600_000).toISOString() : overrides.expires_at,
    revoked_at: overrides.revoked_at ?? (overrides.status === 'REVOKED' ? new Date().toISOString() : null),
    revoked_by: overrides.revoked_by ?? null,
    revoke_reason: overrides.revoke_reason ?? null,
    revocation_epoch: overrides.revocation_epoch ?? 1,
    revision: overrides.revision ?? 1,
  };
  return insertGrantRow(client, row);
}

async function call(method, url, payload) {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  const text = res.body;
  return { status: res.statusCode, body: text ? JSON.parse(text) : null };
}

function codeOf(body) {
  return body?.error?.code ?? null;
}

async function assignmentCount() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM runtime_assignments');
  return rows[0].n;
}

async function taskRunCount() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM task_run');
  return rows[0].n;
}

async function createAssignment(payload) {
  return call('POST', '/api/v1/runtime-assignments', payload);
}

async function heartbeat(id, payload) {
  return call('POST', `/api/v1/runtime-assignments/${id}/heartbeat`, payload);
}

async function expectNoAssignment(payload, expectedStatus, expectedCode, label) {
  const before = await assignmentCount();
  const res = await createAssignment(payload);
  assert.equal(res.status, expectedStatus, `${label}: ${JSON.stringify(res.body)}`);
  assert.equal(codeOf(res.body), expectedCode, `${label}: ${JSON.stringify(res.body)}`);
  assert.equal(await assignmentCount(), before, `${label}: must insert 0 assignment rows`);
  return res;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  const externalUrl = process.env.GAPC_P0_06_PG_URL;
  if (externalUrl) {
    const client = new Client({ connectionString: externalUrl });
    await client.connect();
    const { migrations } = await import('../db/migrations.mjs');
    await runMigrations(client, migrations);
    await ensureInstance(client);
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
    const { migrations } = await import('../db/migrations.mjs');
    await runMigrations(client, migrations);
    await ensureInstance(client);
    await client.end();
    pool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB, max: 8 }));
  }
  const { registerV1 } = await import('../src/v1.ts');
  const { registerFleetV1 } = await import('../src/fleet-v1.ts');
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerFleetV1(app, pool);
  await app.ready();
  instanceReady = true;
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (previousLeaseEnforcement === undefined) delete process.env.LEASE_ENFORCEMENT;
  else process.env.LEASE_ENFORCEMENT = previousLeaseEnforcement;
  if (!process.env.GAPC_P0_06_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

test('R5 状态词表：PENDING/READY/DRAINING/RETIRED 与旧值读兼容且 DRAINING/RETIRED 不接新任务', () => {
  assert.equal(ASSIGNMENT_STATE_MAP.PENDING, 'pending');
  assert.equal(ASSIGNMENT_STATE_MAP.READY, 'ready');
  assert.equal(ASSIGNMENT_STATE_MAP.DRAINING, 'draining');
  assert.equal(ASSIGNMENT_STATE_MAP.RETIRED, 'retired');
  assert.equal(normalizeAssignmentState('DRAINING'), 'draining');
  assert.equal(normalizeAssignmentState('RETIRED'), 'retired');
  assert.equal(assignmentStateSemantics('ready'), 'READY');
  assert.equal(assignmentStateSemantics('deploying'), 'DEPLOYING');
  assert.equal(assignmentStateSemantics('paused'), 'PAUSED');
  assert.equal(assignmentStateSemantics('offline'), 'OFFLINE');
  assert.equal(assignmentStateSemantics('drift'), 'DRIFT');
  assert.equal(assignmentStateAcceptsNewTasks('ready'), true);
  assert.equal(assignmentStateAcceptsNewTasks('PENDING'), false);
  assert.equal(assignmentStateAcceptsNewTasks('DRAINING'), false);
  assert.equal(assignmentStateAcceptsNewTasks('retired'), false);
  assert.equal(normalizeAssignmentState('unknown-state'), null);
});

test('迁移 v81/v82：可重放、不回填、列可空、新唯一键替换旧约束（含旧行统计）', async (t) => {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const v81 = 'migration-v81-runtime-assignment-grant-snapshot.sql';
  const v82 = 'migration-v82-runtime-assignment-grant-unique.sql';
  const sql81 = readFileSync(`${dbDir}${v81}`, 'utf8');
  const sql82 = readFileSync(`${dbDir}${v82}`, 'utf8');
  for (const [name, sql] of [[v81, sql81], [v82, sql82]]) {
    const executable = sql.replace(/--[^\n]*/g, '');
    assert.doesNotMatch(executable, /\bDO\s*\$\$/i, `${name}: splitter forbids DO blocks`);
    assert.doesNotMatch(executable, /\bUPDATE\b/i, `${name}: must not backfill existing rows`);
    assert.doesNotMatch(executable, /\bINSERT\b/i, `${name}: must not fabricate rows`);
  }
  for (const column of [
    'grant_id', 'grant_revision_at_create', 'grant_epoch_at_create', 'release_id', 'release_content_digest',
    'tenant_id', 'subject_type', 'subject_id', 'subject_digest', 'scope_digest',
    'observed_grant_status', 'observed_grant_epoch',
  ]) {
    assert.match(sql81, new RegExp(`ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS ${column}\\b`), `v81 column ${column}`);
  }
  assert.match(sql81, /idx_runtime_assignments_grant_state[\s\S]*\(grant_id, state\)/);
  assert.match(sql82, /DROP CONSTRAINT IF EXISTS runtime_assignments_runtime_instance_id_role_id_key/);
  assert.match(sql82, /CREATE UNIQUE INDEX IF NOT EXISTS runtime_assignments_instance_grant_subject_uq[\s\S]*\(runtime_instance_id, grant_id, subject_id\)/);

  // registry 顺序（未来兼容：不写死 migrations.at(-1)）：v72..v82 连续、无重复/乱序。
  const registry = readFileSync(new URL('../db/migrations.mjs', import.meta.url), 'utf8');
  const arrayMatch = registry.match(/export const migrations = \[([\s\S]*?)\n\];/);
  assert.ok(arrayMatch);
  const listed = [...arrayMatch[1].matchAll(/'([^']+\.sql)'/g)].map((m) => m[1]);
  assert.equal(new Set(listed).size, listed.length, 'no duplicate migration file names');
  const i80 = listed.indexOf('migration-v80-task-definition.sql');
  assert.ok(i80 > 0);
  assert.equal(listed[i80 + 1], v81);
  assert.equal(listed[i80 + 2], v82);
  const tail = listed.filter((file) => /^migration-v(7[2-9]|8[0-2])-/.test(file));
  assert.deepEqual(tail, [
    'migration-v72-asset-version-content-revoke.sql',
    'migration-v73-outbox-delivery.sql',
    'migration-v74-artifact-release-pointer.sql',
    'migration-v75-audit-append-only-revoke.sql',
    'migration-v76-asset-version-draft-revision.sql',
    'migration-v77-skill-content-digest-revoke.sql',
    'migration-v78-role-package-authority-manifest.sql',
    'migration-v79-market-listing-authority-reconciled.sql',
    'migration-v80-task-definition.sql',
    v81, v82,
  ]);

  const columns = (await pool.query(
    `SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_schema='public' AND table_name='runtime_assignments'
        AND column_name = ANY($1::text[]) ORDER BY column_name`,
    [[
      'grant_id', 'grant_revision_at_create', 'grant_epoch_at_create', 'release_id', 'release_content_digest',
      'tenant_id', 'subject_type', 'subject_id', 'subject_digest', 'scope_digest',
      'observed_grant_status', 'observed_grant_epoch',
    ]],
  )).rows;
  assert.equal(columns.length, 12);
  assert.ok(columns.every((row) => row.is_nullable === 'YES'), 'all v81 snapshot/projection columns are nullable');

  const oldConstraint = (await pool.query(
    `SELECT conname FROM pg_constraint WHERE conname='runtime_assignments_runtime_instance_id_role_id_key'`,
  )).rows;
  assert.equal(oldConstraint.length, 0, 'v82 must retire old UNIQUE (runtime_instance_id, role_id)');
  const newIndex = (await pool.query(
    `SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='runtime_assignments_instance_grant_subject_uq'`,
  )).rows[0];
  assert.ok(newIndex, 'v82 must create new unique index');
  assert.match(newIndex.indexdef, /CREATE UNIQUE INDEX/);
  assert.match(newIndex.indexdef, /\(runtime_instance_id, grant_id, subject_id\)/);

  // v81/v82 均可重放，且不改变既有行（不回填）。
  const beforeRows = (await pool.query('SELECT count(*)::int AS n FROM runtime_assignments')).rows[0].n;
  await runMigrations(pool, [v81, v81, v82, v82]);
  const afterRows = (await pool.query('SELECT count(*)::int AS n FROM runtime_assignments')).rows[0].n;
  assert.equal(afterRows, beforeRows, 'replaying v81/v82 must not add or delete rows');
  const nullSnapshotCount = (await pool.query(
    `SELECT count(*)::int AS n FROM runtime_assignments WHERE grant_id IS NULL`,
  )).rows[0].n;
  t.diagnostic(`GAPC-P0-06-MIGRATION ${JSON.stringify({ oldConstraint: 'retired', newUniqueIndex: true, oldRowsWithNullGrantId: nullSnapshotCount })}`);
});

test('正向：ACTIVE Grant 创建快照逐项一致；scope_digest 为子集规范摘要且不混用 capability_digest', async (t) => {
  const world = await seedWorld(pool, 'main');
  const grant = await seedGrant(pool, world, 'main', {
    allowed_capabilities: DEFAULT_CAPABILITIES,
    // 故意写入错误的 capability_digest：scope_digest 必须由 allowed_capabilities 规范复算，不能复制该列。
    capability_digest: D('f'),
    revision: 7,
    revocation_epoch: 3,
  });
  const created = await createAssignment({
    id: 'asg.p006.main',
    runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world.roleId,
    desiredReleaseId: world.releaseId,
    grantId: grant.grant_id,
    acceptNewTasks: true,
    scope: { skills: ['skill.p006@1.0.0'], contexts: [], dataScopes: ['QMS-READ'] },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const row = created.body;
  assert.equal(row.id, 'asg.p006.main');
  assert.equal(row.runtime_instance_id, `${INSTANCE_ID}.main`);
  assert.equal(row.role_id, world.roleId);
  assert.equal(row.desired_release_id, world.releaseId);
  assert.equal(row.release_id, world.releaseId);
  assert.equal(row.release_id, grant.release_id);
  assert.equal(row.release_content_digest, grant.release_content_digest);
  assert.equal(row.grant_id, grant.grant_id);
  assert.equal(row.grant_revision_at_create, 7);
  assert.equal(row.grant_epoch_at_create, 3);
  assert.equal(row.tenant_id, TENANT);
  assert.equal(row.subject_type, 'ORG_POSITION');
  assert.equal(row.subject_id, POSITION);
  assert.equal(row.subject_digest, grant.subject_digest);
  assert.equal(row.state, 'pending');
  assert.equal(row.observed_accept_new_tasks, false);
  assert.equal(row.observed_grant_status, 'ACTIVE');
  assert.equal(row.observed_grant_epoch, 3);
  const expectedScope = normalizeGrantCapabilities({ skills: ['skill.p006@1.0.0'], contexts: [], dataScopes: ['QMS-READ'] });
  const expectedScopeDigest = digestContent(expectedScope);
  assert.equal(row.scope_digest, expectedScopeDigest);
  assert.notEqual(row.scope_digest, grant.capability_digest, 'scope_digest must not copy market_grant.capability_digest');
  assert.notEqual(row.scope_digest, digestContent(normalizeGrantCapabilities(DEFAULT_CAPABILITIES)));

  // scope 省略时使用 Grant allowed_capabilities 子集（仍规范复算，不取被篡改的 capability_digest）。
  const grant2 = await seedGrant(pool, world, 'main2', { allowed_capabilities: DEFAULT_CAPABILITIES, capability_digest: D('f') });
  const created2 = await createAssignment({
    id: 'asg.p006.full',
    runtimeInstanceId: `${INSTANCE_ID}.main`,
    desiredReleaseId: world.releaseId,
    grantId: grant2.grant_id,
  });
  assert.equal(created2.status, 200, JSON.stringify(created2.body));
  assert.equal(created2.body.role_id, world.roleId, 'role_id derived from C Release when not supplied');
  assert.equal(created2.body.scope_digest, digestContent(normalizeGrantCapabilities(DEFAULT_CAPABILITIES)));
  assert.notEqual(created2.body.scope_digest, D('f'));

  t.diagnostic(`GAPC-P0-06-POSITIVE ${JSON.stringify({
    assignmentId: row.id,
    grantId: row.grant_id,
    grantRevisionAtCreate: row.grant_revision_at_create,
    grantEpochAtCreate: row.grant_epoch_at_create,
    releaseId: row.release_id,
    releaseContentDigest: row.release_content_digest,
    scopeDigest: row.scope_digest,
    capabilityDigestTampered: D('f'),
  })}`);
});

test('正向：v82 后同实例不同 grant_id / subject_id 多行成功；多岗位每岗位一行；同三元组重复被拒', async () => {
  const world = await seedWorld(pool, 'multi');
  // 同实例不同 grant_id（相同 subject）
  const g1 = await seedGrant(pool, world, 'multi.g1', { subject_json: { orgPositionIds: [POSITION] } });
  const g2 = await seedGrant(pool, world, 'multi.g2', { subject_json: { orgPositionIds: [POSITION] } });
  const r1 = await createAssignment({
    id: 'asg.p006.multi.g1', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world.roleId, desiredReleaseId: world.releaseId, grantId: g1.grant_id,
  });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const r2 = await createAssignment({
    id: 'asg.p006.multi.g2', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world.roleId, desiredReleaseId: world.releaseId, grantId: g2.grant_id,
  });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));

  // 多岗位：每岗位一行，subject_id 为服务器主体快照内的单个 position_id。
  const gMulti = await seedGrant(pool, world, 'multi.positions', {
    subject_json: { orgPositionIds: ['pos.p006.b', 'pos.p006.a'] },
  });
  const before = await assignmentCount();
  const rMulti = await createAssignment({
    id: 'asg.p006.multi.positions', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world.roleId, desiredReleaseId: world.releaseId, grantId: gMulti.grant_id,
  });
  assert.equal(rMulti.status, 200, JSON.stringify(rMulti.body));
  assert.equal(await assignmentCount(), before + 2);
  const multiRows = (await pool.query(
    `SELECT * FROM runtime_assignments WHERE grant_id=$1 ORDER BY subject_id ASC`,
    [gMulti.grant_id],
  )).rows;
  assert.equal(multiRows.length, 2);
  assert.deepEqual(multiRows.map((row) => row.subject_id), ['pos.p006.a', 'pos.p006.b']);
  for (const row of multiRows) {
    assert.equal(row.runtime_instance_id, `${INSTANCE_ID}.main`);
    assert.equal(row.role_id, world.roleId);
    assert.equal(row.grant_id, gMulti.grant_id);
    assert.equal(row.subject_digest, gMulti.subject_digest);
    assert.equal(row.subject_type, 'ORG_POSITION');
  }
  // 同三元组重复被拒（0 新行）。
  const beforeDup = await assignmentCount();
  const dup = await createAssignment({
    id: 'asg.p006.multi.dup', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world.roleId, desiredReleaseId: world.releaseId, grantId: gMulti.grant_id,
  });
  assert.equal(dup.status, 409, JSON.stringify(dup.body));
  assert.equal(codeOf(dup.body), 'ASSIGNMENT_ALREADY_EXISTS');
  assert.equal(await assignmentCount(), beforeDup);
});

test('负向：非 ACTIVE/过期/未生效/跨租户/Release/Digest/A 闭包/主体/范围/缺字段 → 0 新行', async (t) => {
  const world = await seedWorld(pool, 'neg');
  const base = {
    runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world.roleId,
    desiredReleaseId: world.releaseId,
  };
  const cases = [];

  // 缺 grantId
  await expectNoAssignment({ ...base }, 400, 'ASSIGNMENT_GRANT_REQUIRED', 'missing grantId');
  cases.push(['missing grantId', 'ASSIGNMENT_GRANT_REQUIRED']);

  // 请求体自报权威字段（状态/租户/digest/岗位/范围摘要/有效期）
  for (const [field, value] of [
    ['status', 'ACTIVE'], ['tenantId', TENANT], ['releaseContentDigest', D('e')],
    ['subjectId', 'pos.other'], ['positionId', 'pos.other'], ['subjectDigest', D('e')],
    ['scopeDigest', D('e')], ['capabilityDigest', D('e')], ['effectiveAt', new Date().toISOString()],
    ['expiresAt', new Date(Date.now() + 1000).toISOString()],
  ]) {
    await expectNoAssignment({ ...base, grantId: 'agr.p006.neg.self', [field]: value }, 400, 'ASSIGNMENT_FIELD_NOT_ALLOWED', `self-reported ${field}`);
    cases.push([`self-reported ${field}`, 'ASSIGNMENT_FIELD_NOT_ALLOWED']);
  }

  // 非 ACTIVE Grant
  for (const [status, expected] of [
    ['DRAFT', 409], ['PENDING_APPROVAL', 409], ['REVOKED', 409], ['EXPIRED', 409],
    ['SUPERSEDED', 409], ['REJECTED', 409],
  ]) {
    const g = await seedGrant(pool, world, `neg.status.${status.toLowerCase()}`, { status });
    const expectedCode = status === 'REVOKED' ? 'ASSIGNMENT_GRANT_REVOKED'
      : status === 'EXPIRED' ? 'ASSIGNMENT_GRANT_EXPIRED' : 'ASSIGNMENT_GRANT_NOT_ACTIVE';
    const res = await expectNoAssignment({ ...base, grantId: g.grant_id }, expected, expectedCode, `grant status ${status}`);
    assert.equal(JSON.stringify(res.body).includes(OTHER_TENANT), false, 'failure body must not leak another tenant');
    cases.push([`status ${status}`, expectedCode]);
  }

  // ACTIVE 但过期 / 尚未生效（即使 status 列仍 ACTIVE）
  {
    const g = await seedGrant(pool, world, 'neg.expired', {
      status: 'ACTIVE', expires_at: new Date(Date.now() - 60_000).toISOString(),
    });
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 409, 'ASSIGNMENT_GRANT_EXPIRED', 'expired ACTIVE');
    cases.push(['expired ACTIVE', 'ASSIGNMENT_GRANT_EXPIRED']);
  }
  {
    const g = await seedGrant(pool, world, 'neg.notyet', {
      status: 'ACTIVE', effective_at: new Date(Date.now() + 60_000).toISOString(),
    });
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 409, 'ASSIGNMENT_GRANT_NOT_ACTIVE', 'not yet effective');
    cases.push(['not yet effective', 'ASSIGNMENT_GRANT_NOT_ACTIVE']);
  }

  // 跨租户：按不存在处理，不泄露另一租户对象是否/细节
  {
    const g = await seedGrant(pool, world, 'neg.crosstenant', { tenant_id: OTHER_TENANT });
    const res = await expectNoAssignment({ ...base, grantId: g.grant_id }, 404, 'ASSIGNMENT_GRANT_NOT_FOUND', 'cross-tenant grant');
    const serialized = JSON.stringify(res.body);
    assert.equal(serialized.includes(OTHER_TENANT), false, 'cross-tenant failure must not leak other tenant');
    assert.equal(serialized.includes(g.grant_id), false, 'cross-tenant failure must not leak grant existence');
    cases.push(['cross-tenant grant', 'ASSIGNMENT_GRANT_NOT_FOUND']);
  }

  // Release / digest / 闭包不符
  {
    const g = await seedGrant(pool, world, 'neg.digest', { release_content_digest: D('c') });
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 409, 'ASSIGNMENT_RELEASE_DIGEST_MISMATCH', 'release digest mismatch');
    cases.push(['release digest mismatch', 'ASSIGNMENT_RELEASE_DIGEST_MISMATCH']);
  }
  {
    const g = await seedGrant(pool, world, 'neg.norelease', { release_id: 'rel.p006.missing' });
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 404, 'ASSIGNMENT_RELEASE_NOT_FOUND', 'missing C Release');
    cases.push(['missing C Release', 'ASSIGNMENT_RELEASE_NOT_FOUND']);
  }
  {
    const g = await seedGrant(pool, world, 'neg.closure');
    await pool.query('UPDATE asset_version SET content_digest=$2 WHERE id=$1', [world.assetVersionId, D('0')]);
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 409, 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH', 'A Release closure tamper');
    cases.push(['A Release closure tamper', 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH']);
    await pool.query('UPDATE asset_version SET content_digest=$2 WHERE id=$1', [world.assetVersionId, world.aReleaseDigest]);
  }
  {
    const otherWorld = await seedWorld(pool, 'neg.crosstenantrel', { roleTenantId: OTHER_TENANT });
    const g = await seedGrant(pool, otherWorld, 'neg.crosstenantrel', { tenant_id: TENANT });
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 409, 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH', 'C Release tenant mismatch');
    cases.push(['C Release tenant mismatch', 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH']);
  }
  {
    const badReleaseWorld = await seedWorld(pool, 'neg.notdeploy', { releaseStatus: 'PENDING_APPROVAL' });
    const g = await seedGrant(pool, badReleaseWorld, 'neg.notdeploy');
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 409, 'ASSIGNMENT_RELEASE_NOT_DEPLOYABLE', 'non-deployable C Release');
    cases.push(['non-deployable C Release', 'ASSIGNMENT_RELEASE_NOT_DEPLOYABLE']);
  }

  // 主体不符：Grant 主体快照为空 / 无 digest；调用方自报岗位已在上方拒绝
  {
    const g = await seedGrant(pool, world, 'neg.subject.empty', { subject_json: { orgPositionIds: [] } });
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 409, 'ASSIGNMENT_SUBJECT_INVALID', 'empty grant subject positions');
    cases.push(['empty grant subject', 'ASSIGNMENT_SUBJECT_INVALID']);
  }
  {
    const g = await seedGrant(pool, world, 'neg.subject.nodigest', { subject_digest: '' });
    await expectNoAssignment({ ...base, grantId: g.grant_id }, 409, 'ASSIGNMENT_SUBJECT_INVALID', 'missing grant subject digest');
    cases.push(['missing grant subject digest', 'ASSIGNMENT_SUBJECT_INVALID']);
  }

  // 范围扩大 / 非法 scope
  {
    const g = await seedGrant(pool, world, 'neg.scope');
    await expectNoAssignment({ ...base, grantId: g.grant_id, scope: { skills: ['skill.other@1.0.0'] } }, 409, 'ASSIGNMENT_SCOPE_EXCEEDS_GRANT', 'scope skill widening');
    await expectNoAssignment({ ...base, grantId: g.grant_id, scope: { dataScopes: ['WRITE-ALL'] } }, 409, 'ASSIGNMENT_SCOPE_EXCEEDS_GRANT', 'scope data widening');
    await expectNoAssignment({ ...base, grantId: g.grant_id, scope: 'not-an-object' }, 409, 'ASSIGNMENT_SCOPE_INVALID', 'scope invalid type');
    cases.push(['scope widening', 'ASSIGNMENT_SCOPE_EXCEEDS_GRANT'], ['scope invalid', 'ASSIGNMENT_SCOPE_INVALID']);
  }

  // 角色/Release 候选与 Grant 不一致
  {
    const g = await seedGrant(pool, world, 'neg.role');
    await expectNoAssignment({ ...base, roleId: 'role.other', grantId: g.grant_id }, 409, 'ASSIGNMENT_ROLE_RELEASE_MISMATCH', 'role mismatch');
    await expectNoAssignment({ ...base, desiredReleaseId: 'rel.other', grantId: g.grant_id }, 409, 'ASSIGNMENT_RELEASE_MISMATCH', 'release candidate mismatch');
    cases.push(['role mismatch', 'ASSIGNMENT_ROLE_RELEASE_MISMATCH'], ['release candidate mismatch', 'ASSIGNMENT_RELEASE_MISMATCH']);
  }

  t.diagnostic(`GAPC-P0-06-NEGATIVE ${JSON.stringify({ cases, assignmentsInserted: 0 })}`);
});

test('T1/T2：READY 仅当观测 digest 一致 + scope 匹配 + Grant 当前有效 ACTIVE；撤权后 DRAINING 且快照不变', async (t) => {
  const world = await seedWorld(pool, 'ready');
  const grant = await seedGrant(pool, world, 'ready', {
    revision: 2, revocation_epoch: 5, allowed_capabilities: DEFAULT_CAPABILITIES,
  });
  const created = await createAssignment({
    id: 'asg.p006.ready', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world.roleId, desiredReleaseId: world.releaseId, grantId: grant.grant_id, acceptNewTasks: true,
    scope: { skills: ['skill.p006@1.0.0'], dataScopes: ['QMS-READ'] },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const scopeDigest = created.body.scope_digest;

  // 缺 scopeDigest（未上报 scope）沿用创建时已核验的 scope_digest 快照；Grant ACTIVE + digest 一致 → READY。
  // 若显式上报 scope 但内容不匹配，则必须保持非 READY（见下）。
  assert.equal(assignmentStateAcceptsNewTasks('pending'), false);

  // scopeDigest 不匹配 → 不能 READY
  const wrongScopeBefore = await heartbeat('asg.p006.ready', {
    observedArtifactId: world.artifactId, observedDigest: world.releaseDigest,
    scopeDigest: D('0'), status: 'ready', acceptNewTasks: true,
  });
  assert.equal(wrongScopeBefore.status, 200, JSON.stringify(wrongScopeBefore.body));
  assert.notEqual(wrongScopeBefore.body.state, 'ready');
  assert.equal(wrongScopeBefore.body.observed_accept_new_tasks, false);
  assert.equal(wrongScopeBefore.body.observed_grant_status, 'ACTIVE');
  assert.equal(wrongScopeBefore.body.observed_grant_epoch, 5);

  // 观测 digest 不一致 → 不能 READY
  const wrongDigest = await heartbeat('asg.p006.ready', {
    observedArtifactId: world.artifactId, observedDigest: D('7'),
    scopeDigest, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(wrongDigest.status, 200, JSON.stringify(wrongDigest.body));
  assert.equal(wrongDigest.body.state, 'drift');
  assert.equal(wrongDigest.body.observed_accept_new_tasks, false);

  // scope 对象按规范算法复算不匹配 → 不能 READY
  const wrongScopeObject = await heartbeat('asg.p006.ready', {
    observedArtifactId: world.artifactId, observedDigest: world.releaseDigest,
    scope: { skills: ['skill.other@1.0.0'] }, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(wrongScopeObject.status, 200, JSON.stringify(wrongScopeObject.body));
  assert.notEqual(wrongScopeObject.body.state, 'ready');
  assert.equal(wrongScopeObject.body.observed_accept_new_tasks, false);

  // 全部一致 + Grant ACTIVE → READY（scope 对象规范复算匹配）
  const ready = await heartbeat('asg.p006.ready', {
    observedArtifactId: world.artifactId, observedDigest: world.releaseDigest,
    scope: { skills: ['skill.p006@1.0.0'], dataScopes: ['QMS-READ'] }, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  assert.equal(ready.body.state, 'ready');
  assert.equal(ready.body.observed_accept_new_tasks, true);
  assert.equal(ready.body.observed_grant_status, 'ACTIVE');
  assert.equal(ready.body.observed_grant_epoch, 5);
  assert.equal(ready.body.drift, false);

  // READY 的 Assignment 能通过 Assignment 门禁（随后因缺 Task Definition 失败，而非 ASSIGNMENT_NOT_READY/REQUIRED）。
  const runTry = await call('POST', '/api/v1/task-runs', {
    id: 'run.p006.ready-probe', assignmentId: 'asg.p006.ready',
    leaseId: 'lease.p006.probe', marketSessionId: 'ses.p006.probe', input: { prompt: 'probe' },
  });
  assert.equal(runTry.status, 409, JSON.stringify(runTry.body));
  assert.equal(codeOf(runTry.body), 'TASK_DEFINITION_NOT_ASSEMBLED');
  assert.equal(await taskRunCount(), 0);

  // 快照列在后续投影变化前后逐项不变。
  const snapshotBefore = (await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', ['asg.p006.ready'])).rows[0];
  const revoked = await revokeGrantFixture(pool, { tenantId: TENANT, grantId: grant.grant_id, reason: 'p006 test revoke' });
  assert.equal(revoked.status, 'REVOKED');
  assert.equal(revoked.revocation_epoch, 6);

  const draining = await heartbeat('asg.p006.ready', {
    observedArtifactId: world.artifactId, observedDigest: world.releaseDigest,
    scopeDigest, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(draining.status, 200, JSON.stringify(draining.body));
  assert.equal(draining.body.state, 'draining');
  assert.equal(draining.body.accept_new_tasks, false);
  assert.equal(draining.body.observed_accept_new_tasks, false);
  assert.equal(draining.body.observed_grant_status, 'REVOKED');
  assert.equal(draining.body.observed_grant_epoch, 6);
  const snapshotAfter = (await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', ['asg.p006.ready'])).rows[0];
  for (const field of ['grant_id', 'grant_revision_at_create', 'grant_epoch_at_create', 'release_id',
    'release_content_digest', 'tenant_id', 'subject_type', 'subject_id', 'subject_digest', 'scope_digest', 'role_id', 'desired_release_id']) {
    assert.equal(snapshotAfter[field], snapshotBefore[field], `snapshot column ${field} must not change`);
  }
  const newRun = await call('POST', '/api/v1/task-runs', {
    id: 'run.p006.draining', assignmentId: 'asg.p006.ready',
    leaseId: 'lease.p006.probe', marketSessionId: 'ses.p006.probe', input: { prompt: 'draining' },
  });
  assert.equal(newRun.status, 409, JSON.stringify(newRun.body));
  assert.equal(codeOf(newRun.body), 'ASSIGNMENT_NOT_READY');
  assert.equal(await taskRunCount(), 0);

  // Grant ACTIVE 但写 ACTIVE 行已过期（无 heartbeat 也能判定）→ DRAINING + observed EXPIRED。
  const world2 = await seedWorld(pool, 'readyexp');
  const grant2 = await seedGrant(pool, world2, 'readyexp', {
    status: 'ACTIVE', expiration: undefined, expires_at: new Date(Date.now() + 1500).toISOString(),
  });
  const created2 = await createAssignment({
    id: 'asg.p006.readyexp', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world2.roleId, desiredReleaseId: world2.releaseId, grantId: grant2.grant_id, acceptNewTasks: true,
  });
  assert.equal(created2.status, 200, JSON.stringify(created2.body));
  await new Promise((resolve) => setTimeout(resolve, 1700));
  const expired = await heartbeat('asg.p006.readyexp', {
    observedArtifactId: world2.artifactId, observedDigest: world2.releaseDigest,
    scopeDigest: created2.body.scope_digest, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(expired.status, 200, JSON.stringify(expired.body));
  assert.equal(expired.body.state, 'draining');
  assert.equal(expired.body.observed_grant_status, 'EXPIRED');
  assert.equal(expired.body.observed_accept_new_tasks, false);

  t.diagnostic(`GAPC-P0-06-READY ${JSON.stringify({
    scopeDigest, readyState: ready.body.state, readyObservedAccept: ready.body.observed_accept_new_tasks,
    revokedState: draining.body.state, revokedObservedGrantStatus: draining.body.observed_grant_status,
    revokedObservedGrantEpoch: draining.body.observed_grant_epoch, snapshotStable: true,
    expiredState: expired.body.state,
  })}`);
});

test('TaskRun 创建/调度当次回读权威 Grant：撤权/过期即使未跑心跳也被拒 0 行；其他 Grant 正常', async (t) => {
  const baseRun = (assignmentId, id, extra = {}) => ({
    id, assignmentId, leaseId: 'lease.p006.probe', marketSessionId: 'ses.p006.probe',
    input: { prompt: 'p006 authoritative grant recheck' }, ...extra,
  });
  const expectRun = async (payload, status, code, label) => {
    const beforeRuns = await taskRunCount();
    const res = await call('POST', '/api/v1/task-runs', payload);
    assert.equal(res.status, status, `${label}: ${JSON.stringify(res.body)}`);
    assert.equal(codeOf(res.body), code, `${label}: ${JSON.stringify(res.body)}`);
    assert.equal(await taskRunCount(), beforeRuns, `${label}: must insert 0 task_run rows`);
    return res;
  };

  // 撤权后不跑心跳：Assignment 仍保留上次心跳的 ready/accept_new_tasks，但新 TaskRun 仍必须被拒。
  const worldRevoked = await seedWorld(pool, 'recheck.revoked');
  const grantRevoked = await seedGrant(pool, worldRevoked, 'recheck.revoked', { allowed_capabilities: DEFAULT_CAPABILITIES });
  const createdRevoked = await createAssignment({
    id: 'asg.p006.recheck.revoked', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: worldRevoked.roleId, desiredReleaseId: worldRevoked.releaseId, grantId: grantRevoked.grant_id, acceptNewTasks: true,
  });
  assert.equal(createdRevoked.status, 200, JSON.stringify(createdRevoked.body));
  const readyRevoked = await heartbeat('asg.p006.recheck.revoked', {
    observedArtifactId: worldRevoked.artifactId, observedDigest: worldRevoked.releaseDigest,
    scopeDigest: createdRevoked.body.scope_digest, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(readyRevoked.body.state, 'ready');
  assert.equal(readyRevoked.body.observed_accept_new_tasks, true);
  const revokedRecheck = await revokeGrantFixture(pool, { tenantId: TENANT, grantId: grantRevoked.grant_id, reason: 'p006 recheck' });
  assert.equal(revokedRecheck.status, 'REVOKED');
  const assignmentBeforeReject = (await pool.query('SELECT state, observed_grant_status FROM runtime_assignments WHERE id=$1', ['asg.p006.recheck.revoked'])).rows[0];
  assert.equal(assignmentBeforeReject.state, 'ready', 'no heartbeat ran: stale ready projection remains');
  assert.equal(assignmentBeforeReject.observed_grant_status, 'ACTIVE', 'no heartbeat ran: stale observed grant status remains');
  await expectRun(baseRun('asg.p006.recheck.revoked', 'run.p006.recheck.revoked'), 409, 'ASSIGNMENT_GRANT_REVOKED', 'create after revoke without heartbeat');
  // 调度（dispatch）同样当次回读，不依赖心跳投影。
  await pool.query(
    `INSERT INTO task_run (id,runtime_instance_id,assignment_id,package_release_id,role_package_id,artifact_id,status)
     VALUES ('run.p006.recheck.revoked-dispatch',$1,'asg.p006.recheck.revoked',$2,$3,$4,'PENDING')`,
    [`${INSTANCE_ID}.main`, worldRevoked.releaseId, worldRevoked.packageId, worldRevoked.artifactId],
  );
  const dispatchRevoked = await call('POST', '/api/v1/task-runs/run.p006.recheck.revoked-dispatch/dispatch', {});
  assert.equal(dispatchRevoked.status, 409, JSON.stringify(dispatchRevoked.body));
  assert.equal(codeOf(dispatchRevoked.body), 'ASSIGNMENT_GRANT_REVOKED');
  assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', ['run.p006.recheck.revoked-dispatch'])).rows[0].status, 'PENDING');

  // ACTIVE 行但已过期（status 列未改）同样在当次 TaskRun 创建/调度被拒。
  const worldExpired = await seedWorld(pool, 'recheck.expired');
  const grantExpired = await seedGrant(pool, worldExpired, 'recheck.expired', { allowed_capabilities: DEFAULT_CAPABILITIES });
  const createdExpired = await createAssignment({
    id: 'asg.p006.recheck.expired', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: worldExpired.roleId, desiredReleaseId: worldExpired.releaseId, grantId: grantExpired.grant_id, acceptNewTasks: true,
  });
  assert.equal(createdExpired.status, 200, JSON.stringify(createdExpired.body));
  const readyExpired = await heartbeat('asg.p006.recheck.expired', {
    observedArtifactId: worldExpired.artifactId, observedDigest: worldExpired.releaseDigest,
    scopeDigest: createdExpired.body.scope_digest, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(readyExpired.body.state, 'ready');
  await pool.query(
    "UPDATE market_grant SET expires_at = now() - interval '1 minute' WHERE grant_id=$1 AND tenant_id=$2",
    [grantExpired.grant_id, TENANT],
  );
  await expectRun(baseRun('asg.p006.recheck.expired', 'run.p006.recheck.expired'), 409, 'ASSIGNMENT_GRANT_EXPIRED', 'create after expiry without heartbeat');
  await pool.query(
    `INSERT INTO task_run (id,runtime_instance_id,assignment_id,package_release_id,role_package_id,artifact_id,status)
     VALUES ('run.p006.recheck.expired-dispatch',$1,'asg.p006.recheck.expired',$2,$3,$4,'PENDING')`,
    [`${INSTANCE_ID}.main`, worldExpired.releaseId, worldExpired.packageId, worldExpired.artifactId],
  );
  const dispatchExpired = await call('POST', '/api/v1/task-runs/run.p006.recheck.expired-dispatch/dispatch', {});
  assert.equal(dispatchExpired.status, 409, JSON.stringify(dispatchExpired.body));
  assert.equal(codeOf(dispatchExpired.body), 'ASSIGNMENT_GRANT_EXPIRED');
  assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', ['run.p006.recheck.expired-dispatch'])).rows[0].status, 'PENDING');

  // 其他 Grant 的正常 Assignment 不受影响：能通过 Assignment + Grant 门禁（仅因缺 Task Definition 失败）。
  const worldOther = await seedWorld(pool, 'recheck.other');
  const grantOther = await seedGrant(pool, worldOther, 'recheck.other', { allowed_capabilities: DEFAULT_CAPABILITIES });
  const createdOther = await createAssignment({
    id: 'asg.p006.recheck.other', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: worldOther.roleId, desiredReleaseId: worldOther.releaseId, grantId: grantOther.grant_id, acceptNewTasks: true,
  });
  assert.equal(createdOther.status, 200, JSON.stringify(createdOther.body));
  const readyOther = await heartbeat('asg.p006.recheck.other', {
    observedArtifactId: worldOther.artifactId, observedDigest: worldOther.releaseDigest,
    scopeDigest: createdOther.body.scope_digest, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(readyOther.body.state, 'ready');
  const otherRun = await call('POST', '/api/v1/task-runs', baseRun('asg.p006.recheck.other', 'run.p006.recheck.other'));
  assert.equal(otherRun.status, 409, JSON.stringify(otherRun.body));
  assert.equal(codeOf(otherRun.body), 'TASK_DEFINITION_NOT_ASSEMBLED', 'other active Grant assignment must pass Grant gate');

  t.diagnostic(`GAPC-P0-06-TASKRUN-RECHECK ${JSON.stringify({
    revokedCreate: 'ASSIGNMENT_GRANT_REVOKED', revokedDispatch: 'ASSIGNMENT_GRANT_REVOKED',
    expiredCreate: 'ASSIGNMENT_GRANT_EXPIRED', expiredDispatch: 'ASSIGNMENT_GRANT_EXPIRED',
    otherGrantGate: 'TASK_DEFINITION_NOT_ASSEMBLED', newTaskRunRowsOnRejected: 0,
  })}`);
});

test('心跳同时提供 scope 与 scopeDigest：校验规范摘要一致且 scope ⊆ Grant 当前 allowed_capabilities；仅合法可 READY', async (t) => {
  const world = await seedWorld(pool, 'scopecheck');
  const grant = await seedGrant(pool, world, 'scopecheck', { allowed_capabilities: DEFAULT_CAPABILITIES });
  const scopeInput = { skills: ['skill.p006@1.0.0'], dataScopes: ['QMS-READ'] };
  const expectedScopeDigest = digestContent(normalizeGrantCapabilities(scopeInput));
  const created = await createAssignment({
    id: 'asg.p006.scopecheck', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: world.roleId, desiredReleaseId: world.releaseId, grantId: grant.grant_id, acceptNewTasks: true,
    scope: scopeInput,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.scope_digest, expectedScopeDigest);
  const baseHeartbeat = {
    observedArtifactId: world.artifactId, observedDigest: world.releaseDigest,
    status: 'ready', acceptNewTasks: true,
  };

  // 1) scope 含 Grant 不允许的能力：即使 scopeDigest 与 scope 自洽，也必须非 READY（SCOPE_EXCEEDS_GRANT）。
  const forbiddenScope = { skills: ['skill.forbidden@1.0.0'], dataScopes: ['QMS-READ'] };
  const forbiddenDigest = digestContent(normalizeGrantCapabilities(forbiddenScope));
  const exceeds = await heartbeat('asg.p006.scopecheck', {
    ...baseHeartbeat, scope: forbiddenScope, scopeDigest: forbiddenDigest,
  });
  assert.equal(exceeds.status, 200, JSON.stringify(exceeds.body));
  assert.notEqual(exceeds.body.state, 'ready');
  assert.equal(exceeds.body.observed_accept_new_tasks, false);
  assert.equal(exceeds.body.scopeReason, 'SCOPE_EXCEEDS_GRANT');
  assert.equal(exceeds.body.readinessReason, 'SCOPE_EXCEEDS_GRANT');

  // 2) scope 与 scopeDigest 不一致 → 非 READY（SCOPE_DIGEST_MISMATCH）。
  const mismatch = await heartbeat('asg.p006.scopecheck', {
    ...baseHeartbeat, scope: scopeInput, scopeDigest: D('0'),
  });
  assert.equal(mismatch.status, 200, JSON.stringify(mismatch.body));
  assert.notEqual(mismatch.body.state, 'ready');
  assert.equal(mismatch.body.observed_accept_new_tasks, false);
  assert.equal(mismatch.body.scopeReason, 'SCOPE_DIGEST_MISMATCH');
  assert.equal(mismatch.body.readinessReason, 'SCOPE_DIGEST_MISMATCH');

  // 3) scope 在 Grant allowed 内但不是 Assignment 生效子集（digest 自洽）→ 非 READY（SCOPE_MISMATCH）。
  const widerAllowed = {
    skills: ['skill.p006@1.0.0'],
    tools: [{ toolId: 'tool.p006', version: '1.0.0', schemaDigest: null, executionMode: 'GATEWAY' }],
    dataScopes: ['QMS-READ'],
  };
  const widerDigest = digestContent(normalizeGrantCapabilities(widerAllowed));
  const wider = await heartbeat('asg.p006.scopecheck', {
    ...baseHeartbeat, scope: widerAllowed, scopeDigest: widerDigest,
  });
  assert.equal(wider.status, 200, JSON.stringify(wider.body));
  assert.notEqual(wider.body.state, 'ready');
  assert.equal(wider.body.scopeReason, 'SCOPE_MISMATCH');

  // 4) 合法 scope + 对应 scopeDigest → READY。
  const valid = await heartbeat('asg.p006.scopecheck', {
    ...baseHeartbeat, scope: scopeInput, scopeDigest: expectedScopeDigest,
  });
  assert.equal(valid.status, 200, JSON.stringify(valid.body));
  assert.equal(valid.body.state, 'ready');
  assert.equal(valid.body.observed_accept_new_tasks, true);
  assert.equal(valid.body.readinessReason, 'READY');
  assert.equal(valid.body.scopeReason, 'SCOPE_MATCH');

  // 5) 仅 scopeDigest 合法（Grant ACTIVE + observed digest 一致）→ READY。
  const digestOnly = await heartbeat('asg.p006.scopecheck', {
    ...baseHeartbeat, scopeDigest: expectedScopeDigest,
  });
  assert.equal(digestOnly.status, 200, JSON.stringify(digestOnly.body));
  assert.equal(digestOnly.body.state, 'ready');
  assert.equal(digestOnly.body.scopeReason, 'SCOPE_DIGEST_MATCH');

  t.diagnostic(`GAPC-P0-06-SCOPE-BOTH ${JSON.stringify({
    forbiddenScope: exceeds.body.scopeReason, digestMismatch: mismatch.body.scopeReason,
    widerAllowedNotSnapshot: wider.body.scopeReason, valid: valid.body.state,
    digestOnly: digestOnly.body.state,
  })}`);
});

test('旧无 grant_id 行：新 TaskRun / dispatch / TD-02 / 心跳全部拒绝 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED；不当作已授权', async (t) => {
  const world = await seedWorld(pool, 'legacy');
  const inst = await ensureInstance(pool, 'legacy');
  await pool.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest,
        state, accept_new_tasks, observed_accept_new_tasks)
     VALUES ('asg.p006.legacy',$1,$2,$3,$4,$5,'ready',true,true)`,
    [inst.instanceId, world.roleId, world.releaseId, world.artifactId, world.releaseDigest],
  );
  const legacy = (await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', ['asg.p006.legacy'])).rows[0];
  assert.equal(legacy.grant_id, null);
  assert.equal(legacy.grant_revision_at_create, null);

  // TaskRun 创建：旧行被拒绝，0 新 task_run 行；不回填旧行。
  const runCreate = await call('POST', '/api/v1/task-runs', {
    id: 'run.p006.legacy', assignmentId: 'asg.p006.legacy',
    leaseId: 'lease.p006.legacy', marketSessionId: 'ses.p006.legacy',
    input: { prompt: 'legacy assignment must be rejected' },
  });
  const legacyRunRowsBefore = await taskRunCount();
  assert.equal(runCreate.status, 409, JSON.stringify(runCreate.body));
  assert.equal(codeOf(runCreate.body), 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED');
  assert.equal(await taskRunCount(), legacyRunRowsBefore, 'rejected legacy TaskRun must insert 0 rows');
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM task_run WHERE id='run.p006.legacy'")).rows[0].n, 0);

  // dispatch：旧 Assignment 的 TaskRun 调度也被拒绝，状态保持 PENDING。
  await pool.query(
    `INSERT INTO task_run (id,runtime_instance_id,assignment_id,package_release_id,role_package_id,artifact_id,status)
     VALUES ('run.p006.legacy-dispatch',$1,'asg.p006.legacy',$2,$3,$4,'PENDING')`,
    [inst.instanceId, world.releaseId, world.packageId, world.artifactId],
  );
  const dispatched = await call('POST', '/api/v1/task-runs/run.p006.legacy-dispatch/dispatch', {});
  assert.equal(dispatched.status, 409, JSON.stringify(dispatched.body));
  assert.equal(codeOf(dispatched.body), 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED');
  assert.equal((await pool.query('SELECT status FROM task_run WHERE id=$1', ['run.p006.legacy-dispatch'])).rows[0].status, 'PENDING');

  // TD-02 装配：旧 Assignment 拒绝装配（版本 FAILED），不产生可调度对象。
  const tdCreate = await call('POST', '/api/v1/task-definitions', {
    id: 'td.p006.legacy', name: 'P0-06 legacy TD', assignmentId: 'asg.p006.legacy',
  });
  assert.equal(tdCreate.status, 200, JSON.stringify(tdCreate.body));
  const tdAssemble = await call('POST', '/api/v1/task-definitions/td.p006.legacy/versions/v1/assemble', {});
  assert.equal(tdAssemble.status, 409, JSON.stringify(tdAssemble.body));
  assert.equal(codeOf(tdAssemble.body), 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED');
  const tdRow = (await pool.query("SELECT status, assembly_digest FROM task_definition_version WHERE id='td.p006.legacy@v1'")).rows[0];
  assert.equal(tdRow.status, 'FAILED');
  assert.equal(tdRow.assembly_digest, null);

  // 旧行心跳不更新、不变成 ready。
  const hb = await heartbeat('asg.p006.legacy', {
    observedArtifactId: world.artifactId, observedDigest: world.releaseDigest, status: 'ready', acceptNewTasks: true,
  });
  assert.equal(hb.status, 409, JSON.stringify(hb.body));
  assert.equal(codeOf(hb.body), 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED');
  const legacyAfter = (await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', ['asg.p006.legacy'])).rows[0];
  assert.equal(legacyAfter.grant_id, null);
  assert.equal(legacyAfter.state, 'ready');
  assert.equal(legacyAfter.observed_grant_status, null);

  // 回滚/退役口径：实验行标 RETIRED 不 DELETE，且不被新任务当成已授权。
  const worldRet = await seedWorld(pool, 'retired');
  const grantRet = await seedGrant(pool, worldRet, 'retired');
  const createdRet = await createAssignment({
    id: 'asg.p006.retired', runtimeInstanceId: `${INSTANCE_ID}.main`,
    roleId: worldRet.roleId, desiredReleaseId: worldRet.releaseId, grantId: grantRet.grant_id, acceptNewTasks: true,
  });
  assert.equal(createdRet.status, 200, JSON.stringify(createdRet.body));
  await pool.query("UPDATE runtime_assignments SET state='retired', accept_new_tasks=false WHERE id='asg.p006.retired'");
  const retried = await call('POST', '/api/v1/task-runs', {
    id: 'run.p006.retired', assignmentId: 'asg.p006.retired',
    leaseId: 'lease.p006.retired', marketSessionId: 'ses.p006.retired', input: { prompt: 'retired' },
  });
  assert.equal(retried.status, 409, JSON.stringify(retried.body));
  assert.equal(codeOf(retried.body), 'ASSIGNMENT_NOT_READY');
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM runtime_assignments WHERE id='asg.p006.retired'")).rows[0].n, 1, 'RETIRED row is kept, not deleted');

  t.diagnostic(`GAPC-P0-06-LEGACY ${JSON.stringify({
    legacyGrantId: legacy.grant_id, legacyRevision: legacy.grant_revision_at_create,
    taskRunCreate: codeOf(runCreate.body), dispatch: codeOf(dispatched.body),
    tdAssemble: codeOf(tdAssemble.body), heartbeat: codeOf(hb.body),
    legacyRowStillNull: legacyAfter.grant_id === null, retiredRowKept: true,
  })}`);
});
