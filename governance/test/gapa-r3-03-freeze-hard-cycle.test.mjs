// GAPA-R3-03：冻结事务内再查一次 hard 环，失败则整笔回滚，不写生命周期事件/投影/审计/Outbox。
//
// 覆盖（真实 PostgreSQL，embedded-postgres，一次性隔离库，非持久）：
//   1) 依赖闭包含 hard 环（历史直接写入的 A↔B）→ freeze 路由失败，版本/边/事件/审计/Outbox 都不留；
//   2) 正常（无环）版本 freeze 成功，四类生命周期事实齐全；
//   3) Weak 环不被当成 Hard 环阻断；
//   4) Derived 环不被当成 Hard 环阻断；
//   5) 只有 weak 边的混合环（hard + weak）不按 Hard 阻断；
//   6) 复查只针对本次冻结版本的 hard 依赖闭包，无关的历史 hard 环不把正常 freeze 变成全局失败。
//
// 证据为一次性隔离库，不代表生产验收。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerDomainStudios } from '../src/domain-studios.ts';
import { registerOntologyDelivery } from '../src/ontology-delivery.ts';
import { digestContent } from '../src/compiler.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_r303_hard_cycle';
const USER = 'mfg';
const PASS = 'mfg';
// Windows 中文用户目录会让 initdb 把路径按 GBK 写进 UTF8 集群；允许用 ASCII 路径覆盖，
// CI/Linux 保持测试目录下的隔离数据目录。
const PG_DIR = process.env.R303_PGDATA || join(HERE, `../.pgdata-test-r303-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

// 冻结目标
const HARD_TARGET = 'asset.r303.hard';
const NORMAL_TARGET = 'asset.r303.normal';
const WEAK_TARGET = 'asset.r303.weak';
const DERIVED_TARGET = 'asset.r303.derived';
const MIXED_TARGET = 'asset.r303.mixed';
const UNRELATED_TARGET = 'asset.r303.unrelated';
const STUDIO_TARGET = 'asset.r303.studio';
const VARIANT_TARGET = 'asset.r303.variant';
const THREE_ROOT_TARGET = 'asset.r303.three.root';
const USES_ROOT_TARGET = 'asset.r303.uses.root';

// 预置依赖版本
const HARD_A = 'asset.r303.hard.a';
const HARD_B = 'asset.r303.hard.b';
const NORMAL_DEP = 'asset.r303.normal.dep';
const WEAK_A = 'asset.r303.weak.a';
const WEAK_B = 'asset.r303.weak.b';
const DERIVED_A = 'asset.r303.derived.a';
const DERIVED_B = 'asset.r303.derived.b';
const MIXED_A = 'asset.r303.mixed.a';
const MIXED_B = 'asset.r303.mixed.b';
const THREE_A = 'asset.r303.three.a';
const THREE_B = 'asset.r303.three.b';
const THREE_C = 'asset.r303.three.c';
const USES_A = 'asset.r303.uses.a';
const USES_B = 'asset.r303.uses.b';
const BUILD_OK = 'asset.r303.build.ok';

const ASSETS = [
  HARD_TARGET, HARD_A, HARD_B,
  NORMAL_TARGET, NORMAL_DEP,
  WEAK_TARGET, WEAK_A, WEAK_B,
  DERIVED_TARGET, DERIVED_A, DERIVED_B,
  MIXED_TARGET, MIXED_A, MIXED_B,
  UNRELATED_TARGET,
  STUDIO_TARGET, THREE_ROOT_TARGET, USES_ROOT_TARGET,
  THREE_A, THREE_B, THREE_C, USES_A, USES_B, BUILD_OK,
];
const SEEDED_VERSIONS = [
  HARD_A, HARD_B, NORMAL_DEP, WEAK_A, WEAK_B, DERIVED_A, DERIVED_B, MIXED_A, MIXED_B,
  THREE_A, THREE_B, THREE_C, USES_A, USES_B, BUILD_OK,
];

let epg;
let pool;
let app;
let baseUrl;

const encode = (value) => encodeURIComponent(value);
const versionId = (assetId, version = '1.0.0') => `${assetId}@${version}`;

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function runMigrations(dbClient) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(dbClient, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await dbClient.query(statement);
  }
}

async function call(method, path, options = {}) {
  const { body, headers = {} } = options;
  const requestHeaders = { ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function freeze(assetId, deps = [], version = '1.0.0') {
  return call('POST', `/api/v1/assets/${encode(assetId)}/versions`, {
    body: { version, schema: { name: `${assetId}-${version}` }, deps, acl: {}, source: { origin: 'r303' } },
  });
}

async function insertEdge(sourceVersionId, targetVersionId, relationType) {
  await pool.query(
    `INSERT INTO asset_dependencies
       (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, required, review_status, edge_source)
     VALUES ($1,'tenant-a',$2,$3,$4,true,'confirmed','r303')`,
    [`dep.r303.${sourceVersionId}.${targetVersionId}.${relationType}`, sourceVersionId, targetVersionId, relationType],
  );
}

async function edgeRows(sourceVersionId) {
  return (await pool.query('SELECT * FROM asset_dependencies WHERE source_version_id=$1 ORDER BY target_version_id', [sourceVersionId])).rows;
}

async function lifecycleEvents(assetVersionId) {
  return (await pool.query('SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1', [assetVersionId])).rows;
}

async function freezeAudits(assetVersionId) {
  return (await pool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.freeze' AND outcome='SUCCEEDED' AND resource_id=$1",
    [assetVersionId],
  )).rows;
}

async function outboxRows(assetVersionId) {
  return (await pool.query(
    "SELECT * FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.frozen.v1'",
    [assetVersionId],
  )).rows;
}

before(async () => {
  // 隔离库只验证事务边界，不验证生产身份/权限。
  process.env.AUTH_DISABLED = 'true';
  const port = await freePort();
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  for (const assetId of ASSETS) {
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'Tool',$2,'u.r303','tenant-a','draft','tool')`,
      [assetId, `R303 ${assetId}`],
    );
  }
  for (const assetId of SEEDED_VERSIONS) {
    await client.query(
      `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
       VALUES ($1,$2,'1.0.0',$3,'{}','[]','{}','unevaluated','u.r303')`,
      [versionId(assetId), assetId, `sha256:${assetId.replace(/[^a-z0-9]/gi, '').padEnd(64, 'x').slice(0, 64)}`],
    );
  }
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.r303','R303 role','tenant-a','draft')`,
  );
  await client.end();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  registerAssets(app, pool);
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerDomainStudios(app, pool);
  registerOntologyDelivery(app, pool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('GAPA-R3-03 含 hard 环的版本冻结失败，且版本/依赖边/事件/审计/Outbox 都不留', { timeout: 180000 }, async () => {
  // 历史/写入锁之外的 hard 环：直接写库，模拟 R3-02 上线前留下的边。
  await insertEdge(versionId(HARD_A), versionId(HARD_B), 'hard');
  await insertEdge(versionId(HARD_B), versionId(HARD_A), 'hard');
  const targetVersionId = versionId(HARD_TARGET);

  // 目标版本冻结时依赖 A，A↔B 的 hard 环进入其依赖闭包。
  const res = await freeze(HARD_TARGET, [{ versionId: versionId(HARD_A), relationType: 'hard' }]);
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');

  assert.equal((await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [targetVersionId])).rows.length, 0, '冻结版本行必须回滚');
  assert.equal((await edgeRows(targetVersionId)).length, 0, '本次冻结插入的依赖边必须回滚');
  assert.equal((await lifecycleEvents(targetVersionId)).length, 0, '不得留下生命周期事件');
  assert.equal((await freezeAudits(targetVersionId)).length, 0, '不得留下冻结业务审计');
  assert.equal((await outboxRows(targetVersionId)).length, 0, '不得留下 Outbox 行');
  const definition = (await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [HARD_TARGET])).rows[0];
  assert.equal(definition.current_version, null, 'asset_definition.current_version 不得被部分写入');

  // 兜底复查只读：预置的 hard 环边保持原样，不删边、不改类型。
  assert.equal((await edgeRows(versionId(HARD_A))).filter((row) => row.relation_type === 'hard').length, 1);
  assert.equal((await edgeRows(versionId(HARD_B))).filter((row) => row.relation_type === 'hard').length, 1);
});

test('GAPA-R3-03 正常版本 freeze 成功，投影/事件/审计/Outbox 齐全', async () => {
  const targetVersionId = versionId(NORMAL_TARGET);
  const res = await freeze(NORMAL_TARGET, [{ versionId: versionId(NORMAL_DEP), relationType: 'hard' }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.id, targetVersionId);

  const version = (await pool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [targetVersionId])).rows[0];
  assert.equal(version.lifecycle_state, 'FROZEN');
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
  assert.equal((await freezeAudits(targetVersionId)).length, 1);
  assert.equal((await outboxRows(targetVersionId)).length, 1);
});

test('GAPA-R3-03 Weak 环不按 Hard 阻断：冻结成功并写入生命周期事实', async () => {
  await insertEdge(versionId(WEAK_A), versionId(WEAK_B), 'weak');
  await insertEdge(versionId(WEAK_B), versionId(WEAK_A), 'weak');
  const targetVersionId = versionId(WEAK_TARGET);

  const res = await freeze(WEAK_TARGET, [{ versionId: versionId(WEAK_A), relationType: 'weak' }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
  assert.equal((await freezeAudits(targetVersionId)).length, 1);
});

test('GAPA-R3-03 Derived 环不按 Hard 阻断：冻结成功并写入生命周期事实', async () => {
  await insertEdge(versionId(DERIVED_A), versionId(DERIVED_B), 'derived');
  await insertEdge(versionId(DERIVED_B), versionId(DERIVED_A), 'derived');
  const targetVersionId = versionId(DERIVED_TARGET);

  const res = await freeze(DERIVED_TARGET, [{ versionId: versionId(DERIVED_A), relationType: 'derived' }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
});

test('GAPA-R3-03 混合环只要有一条不是 hard 边，就不按 Hard 阻断', async () => {
  await insertEdge(versionId(MIXED_A), versionId(MIXED_B), 'hard');
  await insertEdge(versionId(MIXED_B), versionId(MIXED_A), 'weak');
  const targetVersionId = versionId(MIXED_TARGET);

  const res = await freeze(MIXED_TARGET, [{ versionId: versionId(MIXED_A), relationType: 'hard' }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
});

test('GAPA-R3-03 无关历史 hard 环不把正常 freeze 变成全局失败', async () => {
  // A↔B 的 hard 环仍在库里，但不在本版本的依赖闭包里。
  const targetVersionId = versionId(UNRELATED_TARGET);
  const res = await freeze(UNRELATED_TARGET, []);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
});

test('GAPA-R3-03 三节点 hard 环（A→B→C→A）同样拒绝冻结且无部分写入', async () => {
  await insertEdge(versionId(THREE_A), versionId(THREE_B), 'hard');
  await insertEdge(versionId(THREE_B), versionId(THREE_C), 'hard');
  await insertEdge(versionId(THREE_C), versionId(THREE_A), 'hard');
  const targetVersionId = versionId(THREE_ROOT_TARGET);

  const res = await freeze(THREE_ROOT_TARGET, [{ versionId: versionId(THREE_A), relationType: 'hard' }]);
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');
  assert.equal((await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [targetVersionId])).rows.length, 0);
  assert.equal((await edgeRows(targetVersionId)).length, 0);
  // 预置的三节点环保持原样。
  assert.equal((await edgeRows(versionId(THREE_A))).length, 1);
  assert.equal((await edgeRows(versionId(THREE_B))).length, 1);
  assert.equal((await edgeRows(versionId(THREE_C))).length, 1);
});

test('GAPA-R3-03 历史 uses 边按 required 归一为 hard，闭包含环仍拒绝冻结', async () => {
  // 历史边不改写：relation_type='uses' 且 required=true，detector 按 normalizeRelationType 归一为 hard。
  await insertEdge(versionId(USES_A), versionId(USES_B), 'uses');
  await insertEdge(versionId(USES_B), versionId(USES_A), 'uses');
  const targetVersionId = versionId(USES_ROOT_TARGET);

  const res = await freeze(USES_ROOT_TARGET, [{ versionId: versionId(USES_A), relationType: 'uses' }]);
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');
  assert.equal((await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [targetVersionId])).rows.length, 0);
  assert.equal((await edgeRows(targetVersionId)).length, 0);
  // 历史边的 relation_type 不被改写。
  assert.equal((await edgeRows(versionId(USES_A)))[0].relation_type, 'uses');
});

test('GAPA-R3-03 Studio draft 冻结落版：hard 环依赖闭包被拒，版本/边/definition 指针都不留', async () => {
  // Studio 冻结不经过 recordFrozenAssetVersionFacts，但同样走 freezeAssetVersion 的落版复查。
  const content = {
    schema: { name: 'studio-r303' },
    deps: [{ versionId: versionId(HARD_A), relationType: 'hard' }],
    acl: {},
    source: {},
  };
  const digest = digestContent({ schema: content.schema ?? null, deps: content.deps ?? [], acl: content.acl ?? {}, source: content.source ?? {} });
  await pool.query(
    `INSERT INTO asset_drafts (id, asset_id, content, revision, updated_by) VALUES ($1,$2,$3::jsonb,1,'u.r303')`,
    ['draft.r303.studio', STUDIO_TARGET, JSON.stringify(content)],
  );
  await pool.query(
    `INSERT INTO studio_validation_runs (id, draft_id, draft_revision, studio_kind, content_digest, validator_version, status)
     VALUES ('svr.r303.studio','draft.r303.studio',1,'tool',$1,'r303','passed')`,
    [digest],
  );
  const targetVersionId = versionId(STUDIO_TARGET);

  const res = await call('POST', '/api/v1/studio/drafts/draft.r303.studio/freeze', { body: { revision: 1, version: '1.0.0' } });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');
  assert.equal((await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [targetVersionId])).rows.length, 0);
  assert.equal((await edgeRows(targetVersionId)).length, 0);
  assert.equal((await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [STUDIO_TARGET])).rows[0].current_version, null);
});

test('GAPA-R3-03 Variant 物化落版：hard 环依赖闭包被拒，物化行/版本/边都不留', async () => {
  // Variant 物化不经过 recordFrozenAssetVersionFacts，但同样走 freezeAssetVersion 的落版复查。
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
     VALUES ($1,'Skill',$1,'u.r303','tenant-a','draft','skill')`,
    [VARIANT_TARGET],
  );
  const parentId = versionId(VARIANT_TARGET);
  const parentDigest = `sha256:${'v'.repeat(64)}`;
  await pool.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
     VALUES ($1,$2,'1.0.0',$3,$4::jsonb,$5::jsonb,'{}','unevaluated','u.r303')`,
    [parentId, VARIANT_TARGET, parentDigest, JSON.stringify({ instructions: 'base' }),
      JSON.stringify([{ versionId: versionId(HARD_A), relationType: 'hard' }])],
  );
  await pool.query(
    `INSERT INTO variant
       (id, asset_id, parent_version_id, parent_digest, kind, overlay, merge_rules, base_overlay, allowed_fields,
        materializer_version, applicable_scope, owner, status, revision, conflict_status)
     VALUES ('var.r303.cycle',$1,$2,$3,'skill','{}'::jsonb,'{}'::jsonb,'{}'::jsonb,'["instructions"]'::jsonb,
             'materializer-v1','{}'::jsonb,'u.r303','draft',1,'NONE')`,
    [VARIANT_TARGET, parentId, parentDigest],
  );

  const res = await call('POST', '/api/v1/variants/var.r303.cycle/materialize', { body: { version: '1.1.0', revision: 1 } });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');
  const outputVersionId = versionId(VARIANT_TARGET, '1.1.0');
  assert.equal((await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [outputVersionId])).rows.length, 0);
  assert.equal((await edgeRows(outputVersionId)).length, 0);
  assert.equal((await pool.query('SELECT 1 FROM variant_materializations WHERE variant_id=$1', ['var.r303.cycle'])).rows.length, 0);
});

test('GAPA-R3-03 构建入口拒绝 hard 环目标版本，且不写 build_artifact', async () => {
  await pool.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest)
     VALUES ('rp.r303.blocked','role.r303','1.0.0','{}'::jsonb,'{}'::jsonb,'{}'::jsonb,$1)`,
    [`sha256:${'r'.repeat(64)}`],
  );
  await pool.query(
    `INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ('rp.r303.blocked',$1,'tools')`,
    [versionId(HARD_A)],
  );

  const res = await call('POST', '/api/v1/build-artifacts', { body: { rolePackageId: 'rp.r303.blocked', id: 'ba.r303.blocked' } });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');
  assert.equal((await pool.query('SELECT 1 FROM build_artifact WHERE id=$1', ['ba.r303.blocked'])).rows.length, 0);
});

test('GAPA-R3-03 构建入口放行无 hard 环的目标版本', async () => {
  await pool.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest)
     VALUES ('rp.r303.ok','role.r303','1.0.0','{}'::jsonb,'{}'::jsonb,'{}'::jsonb,$1)`,
    [`sha256:${'o'.repeat(64)}`],
  );
  await pool.query(
    `INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ('rp.r303.ok',$1,'tools')`,
    [versionId(BUILD_OK)],
  );

  const res = await call('POST', '/api/v1/build-artifacts', { body: { rolePackageId: 'rp.r303.ok', id: 'ba.r303.ok' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.id, 'ba.r303.ok');
  assert.equal((await pool.query('SELECT 1 FROM build_artifact WHERE id=$1', ['ba.r303.ok'])).rows.length, 1);
});

// ==================== freezeOntologyVersion：uses_tool/imports 环 ====================

const ONTOLOGY_ASSET = 'ontology.r303.kitting';
const ONTOLOGY_TOOLS = [
  { assetId: 'tool.erp.query_work_order', versionId: 'assetv_erp_query_work_order_20261124', toolRef: 'erp.query_work_order' },
  { assetId: 'tool.erp.query_work_order_materials', versionId: 'assetv_erp_query_work_order_materials_20261124', toolRef: 'erp.query_work_order_materials' },
  { assetId: 'tool.erp.query_inventory_availability', versionId: 'assetv_erp_query_inventory_availability_20261124', toolRef: 'erp.query_inventory_availability' },
  { assetId: 'tool.eaagp.check_kitting', versionId: 'assetv_eaagp_check_kitting_20261124', toolRef: 'eaagp.check_kitting' },
  { assetId: 'tool.erp.update_work_order_status', versionId: 'assetv_erp_update_work_order_status_20261124', toolRef: 'erp.update_work_order_status' },
];

const ONTOLOGY_YAML = readFileSync(join(HERE, 'fixtures/ontology/p0-7-kitting.positive.yaml'), 'utf8');

function ontologyFreezeBody(version) {
  return {
    version,
    source: ONTOLOGY_YAML,
    dependencies: {
      tenantId: 'tenant-a',
      tools: ONTOLOGY_TOOLS.map((tool) => ({ toolRef: tool.toolRef, assetId: tool.assetId, versionId: tool.versionId, tenantId: 'tenant-a' })),
    },
  };
}

async function seedOntologyFixture() {
  for (const [index, tool] of ONTOLOGY_TOOLS.entries()) {
    await pool.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
       VALUES ($1,'Tool',$1,'u.r303','tenant-a','active','tool','tool','1.0.0')`,
      [tool.assetId],
    );
    await pool.query(
      `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version)
       VALUES ($1,$2,'1.0.0',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.r303','ACTIVE','tool','eaagp.tool/v1')`,
      [tool.versionId, tool.assetId, `sha256:${String(index + 1).repeat(64)}`, JSON.stringify({ runtimeToolName: tool.toolRef, executionMode: 'gateway' })],
    );
  }
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Ontology','R303 Kitting','u.r303','tenant-a','draft','ontology','ontology')`,
    [ONTOLOGY_ASSET],
  );
}

async function ontologyVersionRows(assetVersionId) {
  return {
    version: (await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [assetVersionId])).rows,
    spec: (await pool.query('SELECT 1 FROM ontology_spec WHERE asset_version_id=$1', [assetVersionId])).rows,
    artifact: (await pool.query('SELECT 1 FROM asset_artifact WHERE asset_version_id=$1', [assetVersionId])).rows,
    events: (await pool.query('SELECT 1 FROM asset_lifecycle_event WHERE asset_version_id=$1', [assetVersionId])).rows,
    edges: (await pool.query('SELECT 1 FROM asset_dependencies WHERE source_version_id=$1', [assetVersionId])).rows,
  };
}

test('GAPA-R3-03 Ontology 冻结：uses_tool 依赖闭包含 hard 环 → 422 且版本/spec/artifact/边/事件/指针都不留', { timeout: 180000 }, async () => {
  await seedOntologyFixture();
  // 两个被引用的 Tool 版本之间已有 hard 环；Ontology 的 uses_tool 边归一为 hard，闭包命中环。
  await insertEdge(ONTOLOGY_TOOLS[0].versionId, ONTOLOGY_TOOLS[1].versionId, 'hard');
  await insertEdge(ONTOLOGY_TOOLS[1].versionId, ONTOLOGY_TOOLS[0].versionId, 'hard');
  const blockedVersionId = `${ONTOLOGY_ASSET}@0.3.0`;

  const res = await call('POST', `/api/v1/assets/${encode(ONTOLOGY_ASSET)}/ontology-versions`, { body: ontologyFreezeBody('0.3.0') });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');
  const rows = await ontologyVersionRows(blockedVersionId);
  assert.equal(rows.version.length, 0, 'asset_version 必须回滚');
  assert.equal(rows.spec.length, 0, 'ontology_spec 必须回滚');
  assert.equal(rows.artifact.length, 0, 'asset_artifact 必须回滚');
  assert.equal(rows.events.length, 0, '不得留下生命周期事件');
  assert.equal(rows.edges.length, 0, '不得留下 uses_tool/imports 边');
  const definition = (await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [ONTOLOGY_ASSET])).rows[0];
  assert.equal(definition.current_version, null, 'definition 指针不得被部分写入');
  // 兜底复查只读：预置 Tool 之间的 hard 环保持原样。
  assert.equal((await edgeRows(ONTOLOGY_TOOLS[0].versionId)).length, 1);
  assert.equal((await edgeRows(ONTOLOGY_TOOLS[1].versionId)).length, 1);
});

test('GAPA-R3-03 Ontology 冻结：无 hard 环时正常落版，投影/事件/审计齐全', { timeout: 180000 }, async () => {
  // 移除上一用例预置的 Tool 间 hard 环，使闭包无环。
  await pool.query(
    `DELETE FROM asset_dependencies
      WHERE (source_version_id=$1 AND target_version_id=$2) OR (source_version_id=$2 AND target_version_id=$1)`,
    [ONTOLOGY_TOOLS[0].versionId, ONTOLOGY_TOOLS[1].versionId],
  );
  const versionIdOk = `${ONTOLOGY_ASSET}@0.4.0`;
  const res = await call('POST', `/api/v1/assets/${encode(ONTOLOGY_ASSET)}/ontology-versions`, { body: ontologyFreezeBody('0.4.0') });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.assetVersionId, versionIdOk);
  assert.equal(res.body.lifecycleState, 'FROZEN');
  const rows = await ontologyVersionRows(versionIdOk);
  assert.equal(rows.version.length, 1);
  assert.equal(rows.spec.length, 1);
  assert.equal(rows.artifact.length, 1);
  assert.equal(rows.events.length, 1);
  assert.equal(rows.edges.length, ONTOLOGY_TOOLS.length);
  const definition = (await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [ONTOLOGY_ASSET])).rows[0];
  assert.equal(definition.current_version, '0.4.0');
});

// ==================== tool-build-artifacts 构建入口 ====================

const TOOL_V2_ASSET = 'asset.r303.tool.v2';
const TOOL_V2_VERSION = 'asset.r303.tool.v2@1.0.0';

async function seedToolBuildFixture() {
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ($1,'Tool',$1,'u.r303','tenant-a','active','tool','tool','1.0.0')`,
    [TOOL_V2_ASSET],
  );
  await pool.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version)
     VALUES ($1,$2,'1.0.0',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.r303','ACTIVE','tool','eaagp.tool/v2')`,
    [TOOL_V2_VERSION, TOOL_V2_ASSET, `sha256:${'t'.repeat(64)}`, JSON.stringify({
      schemaVersion: 'eaagp.tool/v2',
      runtimeToolName: 'r303.probe',
      namespace: 'r303',
      protocol: 'MCP',
      executionMode: 'gateway',
      security: { permissionRef: 'perm.r303.probe' },
    })],
  );
  await pool.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest)
     VALUES ('rp.r303.tool','role.r303','1.0.0',$1::jsonb,'{}'::jsonb,'{}'::jsonb,$2)`,
    [JSON.stringify({ tools: [{ assetId: TOOL_V2_ASSET, versionId: TOOL_V2_VERSION }] }), `sha256:${'u'.repeat(64)}`],
  );
  await pool.query(
    `INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ('rp.r303.tool',$1,'tools')`,
    [TOOL_V2_VERSION],
  );
}

test('GAPA-R3-03 tool-build-artifacts 拒绝 hard 环目标版本，且不写 build_artifact', async () => {
  await seedToolBuildFixture();
  // 被绑定的 Tool 版本进入 hard 环（与已存在的 hard A 版本互相引用）。
  await insertEdge(TOOL_V2_VERSION, versionId(HARD_A), 'hard');
  await insertEdge(versionId(HARD_A), TOOL_V2_VERSION, 'hard');

  const res = await call('POST', '/api/v1/tool-build-artifacts', { body: { rolePackageId: 'rp.r303.tool', id: 'ba.tool.r303.blocked' } });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');
  assert.equal((await pool.query('SELECT 1 FROM build_artifact WHERE id=$1', ['ba.tool.r303.blocked'])).rows.length, 0);
});

test('GAPA-R3-03 tool-build-artifacts 放行无 hard 环的目标版本', async () => {
  await pool.query(
    `DELETE FROM asset_dependencies
      WHERE (source_version_id=$1 AND target_version_id=$2) OR (source_version_id=$2 AND target_version_id=$1)`,
    [TOOL_V2_VERSION, versionId(HARD_A)],
  );
  const res = await call('POST', '/api/v1/tool-build-artifacts', { body: { rolePackageId: 'rp.r303.tool', id: 'ba.tool.r303.ok' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.artifact.id, 'ba.tool.r303.ok');
  assert.equal((await pool.query('SELECT 1 FROM build_artifact WHERE id=$1', ['ba.tool.r303.ok'])).rows.length, 1);
});
