// EAAGP-PHASE2-P0 / P0-4b：Ontology 生产接线 + RolePackage/Build 原生集成。
//
// 覆盖：
//   1) 生产注册 smoke：由 `src/index.ts` 的 `buildGovernanceApp()` 装配（与生产同一路径），
//      断言 P0-4 additive 路由真实存在——不是测试里单独 registerOntologyDelivery；
//   2) HTTP 端到端：Ontology freeze（assetv_ 精确 ID）→ evaluate → publish → 原生 RolePackage
//      （assets.ontologies）→ 原生 BuildArtifact（dependency_manifest 含 ontology+tool digest）
//      → `POST /api/v1/evaluation-runs` 的资产闭包通过；
//   3) 无 ontologies 的 RolePackage/Build 与 P1-C2 基线一致（dependency_manifest = patch + tools 精确闭包，
//      knowledge 为空时不新增 contentDigestSchema、content_digest 仍按 v1）；
//   4) `declaredAssetTotal` 与 `role_package_assets` 行数一致；负向精确版本/未冻结/未评估/ToolRef 未绑定。
//
// 已知偏差（契约 docs/contracts/phase2-ontology-artifact-delivery.md §8.1(5)）：
//   ontology 固定进 `role_package.assets.ontologies`（声明式），**暂不写** `role_package_assets` 行。
//   原因：`asset-production.ts` 的 `declaredAssetTotal` 不统计 ontologies，且 `USAGE_TYPE_TO_ENTRY`
//   无 ontologies 映射（本卡禁止修改该文件）。写行会让 runArtifactEvaluation 闭包
//   `CLOSURE_DECLARED_ASSETS_MISMATCH`、ReleaseManifest 基础签发 422 `MF_ENTRY_TYPE_UNSUPPORTED`。
//   因此本测试断言 declaredAssetTotal === role_package_assets 行数（两者都排除 ontologies）。
//
// 真实性边界：工具/ontology 夹具由测试直接写入；未连接 ERP/MCP；P0-5 节点装载 NOT RUN。
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

process.env.AUTH_DISABLED = 'true';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p04b_ontology_wiring_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p04b-ontology-${process.pid}`);
const TENANT = 'tenant-a';
const ONTOLOGY_ASSET = 'ontology.erp-kitting';
const ONTOLOGY_VERSION = '0.1.0';
const NATIVE_ONTOLOGY_VERSION_ID = 'assetv_ontology_erp_kitting_20261124';
const UNEVALUATED_ONTOLOGY_VERSION_ID = 'assetv_ontology_erp_kitting_unevaluated_20261124';
const UNFROZEN_ONTOLOGY_VERSION_ID = 'assetv_ontology_unfrozen_20261124';
const ROLE_ID = 'role.kitting-checker';
const BASELINE_PACKAGE_ID = `${ROLE_ID}@baseline-1.0.0`;
const WIRING_PACKAGE_ID = `${ROLE_ID}@wiring-1.0.0`;

const { compileDshPackage, digestContent, loadDshToolBindings } = await import('../src/compiler.ts');
const { buildToolOnlyDependencyManifest } = await import('../src/ontology-delivery.ts');
const { declaredAssetTotal, registerAssetProduction } = await import('../src/asset-production.ts');
const { registerV1 } = await import('../src/v1.ts');
const { registerAssetLifecycleRoutes } = await import('../src/asset-lifecycle.ts');
const { registerOntologyDelivery } = await import('../src/ontology-delivery.ts');
const { buildGovernanceApp } = await import('../src/index.ts');

const D = (char) => `sha256:${char.repeat(64)}`;

// Tool 精确版本。既有 v1 RolePackage 对 tools 默认要求 `<assetId>@<version>`（P0-2 约定）；
// 携带 ontologies 的组包按 P0-3 L3 使用 `assetv...` 精确工具版本（v1 仅在该分支放宽），
// 这样 Ontology 的 toolRefs 闭包与 RolePackage 的 Tool 精确版本是同一批版本。
const TOOLS = [
  { assetId: 'tool.erp.query_work_order', versionId: 'assetv_erp_query_work_order_20261124', runtimeToolName: 'erp.query_work_order' },
  { assetId: 'tool.erp.query_work_order_materials', versionId: 'assetv_erp_query_work_order_materials_20261124', runtimeToolName: 'erp.query_work_order_materials' },
  { assetId: 'tool.erp.query_inventory_availability', versionId: 'assetv_erp_query_inventory_availability_20261124', runtimeToolName: 'erp.query_inventory_availability' },
  { assetId: 'tool.eaagp.check_kitting', versionId: 'assetv_eaagp_check_kitting_20261124', runtimeToolName: 'eaagp.check_kitting' },
  { assetId: 'tool.erp.update_work_order_status', versionId: 'assetv_erp_update_work_order_status_20261124', runtimeToolName: 'erp.update_work_order_status' },
];

// 仅用于负向「assetv 精确形态但非 ontology 资产」。
const NON_ONTOLOGY_ASSET = 'tool.legacy-reader';
const NON_ONTOLOGY_VERSION_ID = 'assetv_tool_legacy_reader_20261124';

// 基线（无 ontologies）RolePackage 仍按 P0-2 的 @ 形态绑定 Tool；单独资产避免与 P0-3 版本冲突。
const BASELINE_TOOLS = [
  { assetId: 'tool.baseline.query_work_order', versionId: 'tool.baseline.query_work_order@1.0.0', runtimeToolName: 'baseline.query_work_order' },
];

let epg;
let pool;
let app;
let sourceYaml;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function inject(method, url, payload) {
  return app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
}

function bodyOf(response) {
  const text = response.body;
  return text ? JSON.parse(text) : null;
}

function errorCodeOf(response) {
  return bodyOf(response)?.error?.code ?? bodyOf(response)?.code ?? null;
}

async function applyMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

function toolAssetsPayload() {
  return TOOLS.map((tool) => ({ assetId: tool.assetId, versionId: tool.versionId }));
}

async function seed(client) {
  for (const [index, tool] of TOOLS.entries()) {
    const digest = D(String((index % 9) + 1));
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
       VALUES ($1,'Tool',$1,'u.owner-a',$2,'active','tool','tool','1.0.0')`,
      [tool.assetId, TENANT],
    );
    await client.query(
      `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version, lifecycle_state, approval_id)
       VALUES ($1,$2,'1.0.0',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner-a','ACTIVE','tool','eaagp.tool/v1','PUBLISHED',$5)`,
      [tool.versionId, tool.assetId, digest, JSON.stringify({
        runtimeToolName: tool.runtimeToolName,
        namespace: tool.runtimeToolName.split('.')[0],
        name: tool.runtimeToolName.split('.').slice(1).join('.'),
        description: `${tool.runtimeToolName} (P0-4b 测试夹具)`,
        executionMode: 'gateway',
        riskClass: 'low',
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        paramConstraints: {},
      }), `apr.p04b.tool.${index}`],
    );
    await client.query(
      `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
       VALUES ($1,$2,$3,$4,'ds.tool','gate.tool','passed','[]'::jsonb,'u.owner-a',now())`,
      [`aer.tool.p04b.${index}`, TENANT, tool.versionId, digest],
    );
  }

  // 基线（无 ontologies）单个 Tool：@ 形态，验证既有行为不变。
  for (const [index, tool] of BASELINE_TOOLS.entries()) {
    const digest = D(String((index % 9) + 4));
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
       VALUES ($1,'Tool',$1,'u.owner-a',$2,'active','tool','tool','1.0.0')`,
      [tool.assetId, TENANT],
    );
    await client.query(
      `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version)
       VALUES ($1,$2,'1.0.0',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner-a','ACTIVE','tool','eaagp.tool/v1')`,
      [tool.versionId, tool.assetId, digest, JSON.stringify({
        runtimeToolName: tool.runtimeToolName,
        namespace: tool.runtimeToolName.split('.')[0],
        name: tool.runtimeToolName.split('.')[1],
        executionMode: 'gateway',
        riskClass: 'low',
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        paramConstraints: {},
      })],
    );
    await client.query(
      `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
       VALUES ($1,$2,$3,$4,'ds.tool','gate.tool','passed','[]'::jsonb,'u.owner-a',now())`,
      [`aer.baseline.${index}`, TENANT, tool.versionId, digest],
    );
  }

  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Ontology','ERP 工单齐套检查','u.owner-a',$2,'draft','ontology','ontology')`,
    [ONTOLOGY_ASSET, TENANT],
  );
  // assetv 精确形态但类型是 tool：负向「非 ontology」夹具。
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ($1,'Tool',$1,'u.owner-a',$2,'active','tool','tool','1.0.0')`,
    [NON_ONTOLOGY_ASSET, TENANT],
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version)
     VALUES ($1,$2,'1.0.0',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner-a','ACTIVE','tool','eaagp.tool/v1')`,
    [NON_ONTOLOGY_VERSION_ID, NON_ONTOLOGY_ASSET, D('9'), JSON.stringify({ runtimeToolName: 'legacy.reader', executionMode: 'gateway' })],
  );
  // 未冻结的 ontology 版本（无 compiled_digest/ontology_spec）：负向“未冻结”夹具。
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ('ontology.unfrozen','Ontology','Unfrozen Ontology','u.owner-a',$1,'active','ontology','ontology','1.0.0')`,
    [TENANT],
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version)
     VALUES ($1,'ontology.unfrozen','1.0.0',$2,'{}'::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner-a','ACTIVE','ontology','eaagp.ontology/v1')`,
    [UNFROZEN_ONTOLOGY_VERSION_ID, D('a')],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,'齐套检查岗',$2,'active')`,
    [ROLE_ID, TENANT],
  );
}

before(async () => {
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  try {
    await applyMigrations(client);
    await seed(client);
  } finally {
    await client.end();
  }

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  // 与生产 index.ts 相同顺序注册（测试 app 只装配本卡相关模块；生产注册另由 smoke 覆盖）。
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerAssetLifecycleRoutes(app, pool);
  registerOntologyDelivery(app, pool);
  await app.ready();

  sourceYaml = readFileSync(join(HERE, 'fixtures/ontology/p0-7-kitting.positive.yaml'), 'utf8');
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('P0-4b 生产注册 smoke：src/index.ts 装配包含 Ontology delivery 全部路由', async () => {
  // 桩 pool：装配期不应访问数据库（路由注册只建立闭包）；一旦装配期触库会显式失败。
  const stubPool = {
    query: async () => ({ rows: [] }),
    connect: async () => { throw new Error('stub pool: 生产 smoke 不应在装配期取连接'); },
  };
  const prodApp = buildGovernanceApp(stubPool, Fastify({ logger: false }));
  await prodApp.ready();
  try {
    const expectedRoutes = [
      ['POST', '/api/v1/assets/:assetId/ontology-versions'],
      ['POST', '/api/v1/ontology-versions/:versionId/evaluate'],
      ['GET', '/api/v1/ontology-versions/:versionId/ontology-spec'],
      ['POST', '/api/v1/role-packages/:rolePackageId/ontology-bindings'],
      ['POST', '/api/v1/role-packages/:rolePackageId/ontology-build-artifacts'],
      ['POST', '/api/v1/releases/:releaseId/ontology-release-manifests'],
      ['GET', '/api/v1/sessions/:sessionId/ontology-loads'],
    ];
    for (const [method, url] of expectedRoutes) {
      assert.equal(prodApp.hasRoute({ method, url }), true, `production app missing route ${method} ${url}`);
    }
    // 既有 P0-2/P0-4 相邻路由也要在（证明装配完整而非空壳）。
    assert.equal(prodApp.hasRoute({ method: 'POST', url: '/api/v1/roles/:id/packages' }), true);
    assert.equal(prodApp.hasRoute({ method: 'POST', url: '/api/v1/build-artifacts' }), true);
    assert.equal(prodApp.hasRoute({ method: 'POST', url: '/api/v1/asset-versions/:versionId/lifecycle' }), true);
  } finally {
    await prodApp.close();
  }
});

test('P0-4b 基线：无 ontologies 的 RolePackage/Build 与既有行为一致', async () => {
  const assets = { skills: [], tools: BASELINE_TOOLS.map((tool) => ({ assetId: tool.assetId, versionId: tool.versionId })), knowledge: [], contexts: [] };
  const response = await inject('POST', `/api/v1/roles/${encodeURIComponent(ROLE_ID)}/packages`, {
    versionLabel: 'baseline-1.0.0',
    runtimeRequirements: { runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' },
    assets,
    policies: { policyVersion: 'pol.p04b.baseline', toolDeny: [] },
    evaluation: {},
  });
  assert.equal(response.statusCode, 200, response.body);
  const pkg = bodyOf(response);
  assert.equal(pkg.id, BASELINE_PACKAGE_ID);
  assert.equal(pkg.assets.ontologies, undefined, 'no ontologies must not add a new assets key');
  assert.equal(pkg.content_digest, digestContent({ assets: pkg.assets, policies: pkg.policies, evaluation: pkg.evaluation }));
  const rows = (await pool.query('SELECT asset_version_id, usage_type FROM role_package_assets WHERE role_package_id=$1', [pkg.id])).rows;
  assert.equal(rows.length, BASELINE_TOOLS.length);
  assert.equal(declaredAssetTotal(pkg.assets), rows.length);

  const expected = compileDshPackage(pkg, 'dsh-compiler-0.2.0', '0.2.1-rc.2', await loadDshToolBindings(pool, pkg.id));
  const build = await inject('POST', '/api/v1/build-artifacts', { rolePackageId: pkg.id, id: 'ba.p04b.baseline' });
  assert.equal(build.statusCode, 200, build.body);
  const artifact = bodyOf(build);
  assert.equal(artifact.content_digest, expected.contentDigest);
  // P1-C2 起无 ontology 但有 tools 的岗位包会写精确 tools 闭包；knowledge 为空时不得出现 v2 marker。
  const expectedToolClosure = await buildToolOnlyDependencyManifest(pool, pkg.id);
  assert.deepEqual(artifact.dependency_manifest, { patch: expected.patch, ...(expectedToolClosure ?? {}) });
  assert.equal(artifact.dependency_manifest.contentDigestSchema, undefined);
  assert.equal(artifact.dependency_manifest.knowledge, undefined);
  assert.equal(artifact.compiler_version, 'dsh-compiler-0.2.0');
  assert.equal(artifact.runtime_version, '0.2.1-rc.2');

  const evaluation = await inject('POST', '/api/v1/evaluation-runs', { artifactId: artifact.id, datasetVersion: 'ds.p04b.baseline' });
  assert.equal(evaluation.statusCode, 200, evaluation.body);
  const run = bodyOf(evaluation);
  assert.equal(run.status, 'passed', evaluation.body);
  assert.equal(run.closure.passed, true);
  assert.deepEqual(run.closure.failures, []);
});

test('P0-4b HTTP E2E：freeze(assetv_) → evaluate → publish → RolePackage(ontologies) → Build(dependency_manifest) → 闭包通过', async () => {
  // 1) freeze：P0-3 精确 ID（assetv_），不走 @ 历史形态。
  const freeze = await inject('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: ONTOLOGY_VERSION,
    assetVersionId: NATIVE_ONTOLOGY_VERSION_ID,
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool) => ({ toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
    },
  });
  assert.equal(freeze.statusCode, 200, freeze.body);
  const frozen = bodyOf(freeze);
  assert.equal(frozen.assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(frozen.contentDigest, frozen.compiledDigest);
  assert.equal(frozen.lifecycleState, 'FROZEN');
  assert.equal(frozen.toolRefs.length, TOOLS.length);

  const specResponse = await inject('GET', `/api/v1/ontology-versions/${encodeURIComponent(NATIVE_ONTOLOGY_VERSION_ID)}/ontology-spec`);
  assert.equal(specResponse.statusCode, 200, specResponse.body);
  const spec = bodyOf(specResponse);
  assert.equal(spec.compiledDigest, frozen.compiledDigest);
  assert.equal(spec.schemaVersion, 'eaagp.ontology/v1');

  // 2) evaluate（content_digest=compiledDigest）→ 3) publish（生产组包门禁）。
  const evaluated = await inject('POST', `/api/v1/ontology-versions/${encodeURIComponent(NATIVE_ONTOLOGY_VERSION_ID)}/evaluate`, {
    datasetVersion: 'ds.p04b.ontology',
    gateVersion: 'ontology-technical-gate-v1',
  });
  assert.equal(evaluated.statusCode, 200, evaluated.body);
  assert.equal(bodyOf(evaluated).status, 'passed');

  const published = await inject('POST', `/api/v1/asset-versions/${encodeURIComponent(NATIVE_ONTOLOGY_VERSION_ID)}/lifecycle`, { to: 'PUBLISHED' });
  assert.equal(published.statusCode, 200, published.body);
  assert.equal(bodyOf(published).state, 'PUBLISHED');
  // GAPC-P0-02：组包经 P0-01 读模型，已发布本体还要有 approval_id 才能进入新闭包。
  await pool.query(
    `UPDATE asset_version SET approval_id=$2 WHERE id=$1 AND (approval_id IS NULL OR btrim(approval_id) = '')`,
    [NATIVE_ONTOLOGY_VERSION_ID, 'apr.p04b.ontology'],
  );

  // 4) 原生 RolePackage：assets.ontologies 精确版本。
  const rolePackage = await inject('POST', `/api/v1/roles/${encodeURIComponent(ROLE_ID)}/packages`, {
    versionLabel: 'wiring-1.0.0',
    runtimeRequirements: { runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' },
    assets: {
      skills: [],
      tools: toolAssetsPayload(),
      knowledge: [],
      contexts: [],
      ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: NATIVE_ONTOLOGY_VERSION_ID, required: true }],
    },
    policies: { policyVersion: 'pol.p04b.wiring', toolDeny: [] },
    evaluation: {},
  });
  assert.equal(rolePackage.statusCode, 200, rolePackage.body);
  const pkg = bodyOf(rolePackage);
  assert.equal(pkg.id, WIRING_PACKAGE_ID);
  assert.equal(pkg.assets.ontologies.length, 1);
  const pinned = pkg.assets.ontologies[0];
  assert.equal(pinned.assetId, ONTOLOGY_ASSET);
  assert.equal(pinned.versionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(pinned.compiledDigest, frozen.compiledDigest);
  assert.equal(pinned.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(pkg.content_digest, digestContent({ assets: pkg.assets, policies: pkg.policies, evaluation: pkg.evaluation }));

  // 5) declaredAssetTotal 与 role_package_assets 一致（两者都排除 ontologies，见文件头偏差）。
  const rows = (await pool.query('SELECT asset_version_id, usage_type FROM role_package_assets WHERE role_package_id=$1 ORDER BY asset_version_id', [pkg.id])).rows;
  assert.equal(rows.length, TOOLS.length);
  assert.equal(declaredAssetTotal(pkg.assets), rows.length);
  assert.equal(rows.some((row) => row.usage_type === 'ontologies'), false, 'ontology is declared in assets.ontologies (deviation §8.1(5)); no ONTOLOGY row until asset-production.ts opens');

  // 6) 原生 BuildArtifact：dependency_manifest 固定 ontology + tool 精确版本/digest。
  const build = await inject('POST', '/api/v1/build-artifacts', { rolePackageId: pkg.id, id: 'ba.p04b.wiring.001' });
  assert.equal(build.statusCode, 200, build.body);
  const artifact = bodyOf(build);
  const manifest = artifact.dependency_manifest;
  assert.equal(manifest.schemaVersion, 'eaagp.build-dependency-manifest/v1');
  assert.equal(manifest.rolePackageId, WIRING_PACKAGE_ID);
  assert.equal(manifest.ontologies.length, 1);
  const ontologyDependency = manifest.ontologies[0];
  assert.equal(ontologyDependency.assetId, ONTOLOGY_ASSET);
  assert.equal(ontologyDependency.assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(ontologyDependency.version, ONTOLOGY_VERSION);
  assert.equal(ontologyDependency.compiledDigest, frozen.compiledDigest);
  assert.equal(ontologyDependency.contentDigest, frozen.compiledDigest);
  assert.equal(ontologyDependency.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(ontologyDependency.sourceDigest, frozen.sourceDigest);
  assert.equal(ontologyDependency.toolRefs.length, TOOLS.length);
  assert.equal(manifest.tools.length, TOOLS.length);
  for (const tool of TOOLS) {
    const pinnedTool = manifest.tools.find((item) => item.assetVersionId === tool.versionId);
    assert.ok(pinnedTool, `${tool.versionId} must be pinned in the dependency manifest`);
    assert.equal(pinnedTool.assetId, tool.assetId);
    assert.equal(pinnedTool.version, '1.0.0');
    assert.match(pinnedTool.digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(pinnedTool.executionMode, 'gateway');
    assert.equal(pinnedTool.runtimeToolName, tool.runtimeToolName);
  }
  assert.equal(manifest.closureDigest, digestContent({ ontologies: manifest.ontologies, tools: manifest.tools }));
  assert.ok(Array.isArray(manifest.patch) && manifest.patch.length > 0, 'patch must remain in dependency_manifest');
  const artifactRow = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', ['ba.p04b.wiring.001'])).rows[0];
  assert.equal(artifactRow.dependency_manifest.ontologies[0].assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(artifactRow.content_digest, artifact.content_digest);

  // 7) 产物评估：闭包由 role_package_assets（tools）与 declaredAssetTotal 共同校验，必须通过。
  const evaluation = await inject('POST', '/api/v1/evaluation-runs', { artifactId: 'ba.p04b.wiring.001', datasetVersion: 'ds.p04b.artifact' });
  assert.equal(evaluation.statusCode, 200, evaluation.body);
  const run = bodyOf(evaluation);
  assert.equal(run.status, 'passed', evaluation.body);
  assert.equal(run.gateDecision, 'passed');
  assert.equal(run.closure.passed, true);
  assert.deepEqual(run.closure.failures, []);
  assert.equal(run.closure.declaredTotal, TOOLS.length);
  assert.equal(run.closure.referencedTotal, TOOLS.length);
  assert.deepEqual(run.closure.assets.map((asset) => asset.assetVersionId).sort(), TOOLS.map((tool) => tool.versionId).sort());

  console.log('P0-4B-EVIDENCE', JSON.stringify({
    rolePackageId: pkg.id,
    rolePackageDigest: pkg.content_digest,
    ontologyVersionId: NATIVE_ONTOLOGY_VERSION_ID,
    ontologyCompiledDigest: frozen.compiledDigest,
    artifactId: artifact.id,
    artifactContentDigest: artifact.content_digest,
    dependencyManifestClosureDigest: manifest.closureDigest,
    dependencyManifestOntologies: manifest.ontologies.length,
    dependencyManifestTools: manifest.tools.length,
    evaluationRunId: run.id,
    evaluationClosure: { passed: run.closure.passed, declaredTotal: run.closure.declaredTotal, referencedTotal: run.closure.referencedTotal },
  }, null, 2));
});

test('P0-4b RolePackage 负向：非精确 @ 形态 / 未冻结 / 未评估 / 非 ontology / ToolRef 未绑定 全部拒绝', async () => {
  const attempt = (versionLabel, ontologies, tools = toolAssetsPayload()) => inject('POST', `/api/v1/roles/${encodeURIComponent(ROLE_ID)}/packages`, {
    versionLabel,
    assets: { skills: [], tools, knowledge: [], contexts: [], ontologies },
    policies: { policyVersion: `pol.p04b.${versionLabel}` },
    evaluation: {},
  });

  // @ 历史形态（即使版本真实存在）不被原生路径接受。
  let response = await attempt('neg-at-form', [{ assetId: ONTOLOGY_ASSET, assetVersionId: `${ONTOLOGY_ASSET}@${ONTOLOGY_VERSION}` }]);
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_EXACT_DEPENDENCY_REQUIRED');

  // latest/stable 同样拒绝。
  response = await attempt('neg-latest', [{ assetId: ONTOLOGY_ASSET, assetVersionId: `${ONTOLOGY_ASSET}@latest` }]);
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_EXACT_DEPENDENCY_REQUIRED');

  // 不存在的 assetv_ ID。
  response = await attempt('neg-missing', [{ assetId: ONTOLOGY_ASSET, assetVersionId: 'assetv_ontology_missing_20261124' }]);
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ASSET_VERSION_NOT_FOUND');

  // 未冻结（无 compiled_digest/ontology_spec）。
  response = await attempt('neg-unfrozen', [{ assetId: 'ontology.unfrozen', assetVersionId: UNFROZEN_ONTOLOGY_VERSION_ID }]);
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_BUILD_DEPENDENCY_UNRESOLVED');

  // 非 ontology 资产版本（assetv 精确形态但类型是 tool）。
  response = await attempt('neg-wrong-type', [{ assetId: NON_ONTOLOGY_ASSET, assetVersionId: NON_ONTOLOGY_VERSION_ID }]);
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_FREEZE_ASSET_TYPE_MISMATCH');

  // 已冻结但未评估：0.2.0 只 freeze，不 evaluate/publish。
  const unevaluated = await inject('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: '0.2.0',
    assetVersionId: UNEVALUATED_ONTOLOGY_VERSION_ID,
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool) => ({ toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
    },
  });
  assert.equal(unevaluated.statusCode, 200, unevaluated.body);
  response = await attempt('neg-unevaluated', [{ assetId: ONTOLOGY_ASSET, assetVersionId: UNEVALUATED_ONTOLOGY_VERSION_ID }]);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'ASSET_VERSION_NOT_PUBLISHED');

  // ToolRef 未绑定：RolePackage 只声明 1 个 Tool，Ontology 声明 5 个 toolRef。
  response = await attempt('neg-unbound-toolref', [{ assetId: ONTOLOGY_ASSET, assetVersionId: NATIVE_ONTOLOGY_VERSION_ID }], [toolAssetsPayload()[0]]);
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_TOOL_REF_UNBOUND');

  // 负向请求必须整笔回滚：未留下任何 RolePackage 行。
  const leaked = (await pool.query(
    "SELECT count(*)::int AS n FROM role_package WHERE version_label LIKE 'neg-%'",
  )).rows[0].n;
  assert.equal(leaked, 0, 'failed ontology composition must roll back entirely');
});
