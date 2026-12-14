// EAAGP-PHASE2-P0 / P0-4：Ontology 冻结 → RolePackage → BuildArtifact → ReleaseManifest → SessionManifest
// → ARTIFACT 内容 的端到端验证（真实 PostgreSQL，embedded-postgres，非持久；E0 固定夹具）。
//
// 契约：docs/contracts/phase2-ontology-artifact-delivery.md、
//       docs/planning/P0-4-Ontology-交付设计输入.md §1/§2/§5、
//       docs/contracts/phase2-ontology-contract.md §5/§6/§9/§11.4。
//
// 覆盖：
//   1) freeze adapter：compile → AssetVersion（content_digest=compiledDigest）+ ontology_spec + asset_artifact
//      + lifecycle event + asset_audit_event（同一事务）；
//   2) 事务内审计：注入 DB 故障 → 冻结/发布全部回滚（无事件、无审计、无投影残留）；
//   3) ONTOLOGY 评估门（content_digest=compiledDigest）：passed + EVALUATED 事件/审计；
//   4) RolePackage ontologies 只接受精确版本、compiledDigest 必须一致、ToolRef 必须绑定到 Tool 精确版本、
//      未冻结/未评估/未发布一律拒绝；
//   5) BuildArtifact dependency_manifest 固定 ontology+tool 的 version/digest/schemaVersion/executionMode；
//   6) ReleaseManifest 追加 ONTOLOGY Entry（ARTIFACT）→ SessionManifest（gate on 有 / gate off 无）；
//   7) ARTIFACT 内容：canonical JSON 字节 sha256 = compiledDigest = Entry digest；
//   8) loadReport：接受并持久化 ONTOLOGY version/digest/schemaVersion（含 upsert 幂等与负向）。
//
// 真实性边界：测试 ERP/工具/评估闭包夹具由本文件直接写入（工具资产评估不是 P0-4 交付面）；
// 不代表生产验收。P0-7（ERP/MCP 写操作）与 P0-5（节点消费）在本测试中 NOT RUN。
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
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
const DB = 'mfg_p04_ontology_delivery_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p04-ontology-${process.pid}`);
const TENANT = 'tenant-a';
const ONTOLOGY_ASSET = 'ontology.erp-kitting';
const ONTOLOGY_VERSION = '0.1.0';
const ONTOLOGY_VERSION_ID = `${ONTOLOGY_ASSET}@${ONTOLOGY_VERSION}`;
const ROLE_ID = 'role.kitting-checker';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const STRICT_PACKAGE_ID = `${ROLE_ID}@strict-preview`;

const { canonicalJson, digestContent } = await import('../src/compiler.ts');
const { registerAssetProduction } = await import('../src/asset-production.ts');
const { registerV1 } = await import('../src/v1.ts');
const { registerAssetLifecycleRoutes } = await import('../src/asset-lifecycle.ts');
const { registerOntologyDelivery } = await import('../src/ontology-delivery.ts');
const {
  buildSessionManifest,
  normalizeManifestEntries,
} = await import('../src/delivery/session-manifest.ts');
const {
  loadOntologyArtifactForEntry,
  resolveArtifactEntryContent,
} = await import('../src/delivery/session-artifact-content.ts');
const {
  extractOntologyLoads,
  persistOntologyLoads,
  listOntologyLoads,
} = await import('../src/delivery/ontology-load-report.ts');
const { createDeliveryFixture } = await import('./deliv-fixture.mjs');

const fixture = createDeliveryFixture();
const sha256 = (payload) => 'sha256:' + createHash('sha256').update(payload).digest('hex');
const D = (char) => `sha256:${char.repeat(64)}`;

// `assetv_...` 是 P0-3 契约的精确依赖形态；这里同时是 asset_version 的不可变 id（测试夹具）。
const TOOLS = [
  { assetId: 'tool.erp.query_work_order', versionId: 'assetv_erp_query_work_order_20261124', runtimeToolName: 'erp.query_work_order' },
  { assetId: 'tool.erp.query_work_order_materials', versionId: 'assetv_erp_query_work_order_materials_20261124', runtimeToolName: 'erp.query_work_order_materials' },
  { assetId: 'tool.erp.query_inventory_availability', versionId: 'assetv_erp_query_inventory_availability_20261124', runtimeToolName: 'erp.query_inventory_availability' },
  { assetId: 'tool.eaagp.check_kitting', versionId: 'assetv_eaagp_check_kitting_20261124', runtimeToolName: 'eaagp.check_kitting' },
  { assetId: 'tool.erp.update_work_order_status', versionId: 'assetv_erp_update_work_order_status_20261124', runtimeToolName: 'erp.update_work_order_status' },
];

let epg;
let pool;
let app;
let sourceYaml;
let releaseSigning;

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

async function seed(client) {
  // 5 个 Tool 精确版本（RolePackage 绑定 + Ontology toolRefs 闭包）。资产评估夹具用于既有
  // RolePackage/Build 评估闭包（P0-4 不负责工具资产评估，仅作为依赖前置）。
  for (const [index, tool] of TOOLS.entries()) {
    const digest = D(String((index % 9) + 1));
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
        name: tool.runtimeToolName.split('.').slice(1).join('.'),
        description: `${tool.runtimeToolName} (P0-4 测试夹具)`,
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
      [`aer.tool.${index}`, TENANT, tool.versionId, digest],
    );
  }

  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Ontology','ERP 工单齐套检查','u.owner-a',$2,'draft','ontology','ontology')`,
    [ONTOLOGY_ASSET, TENANT],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,'齐套检查岗',$2,'active')`,
    [ROLE_ID, TENANT],
  );
  // 未冻结的历史行（无 compiled_digest/ontology_spec）：用于“未冻结 → 拒绝”的负向。
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ('ontology.legacy','Ontology','Legacy Ontology','u.owner-a',$1,'active','ontology','ontology','1.0.0')`,
    [TENANT],
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version)
     VALUES ('ontology.legacy@1.0.0','ontology.legacy','1.0.0',$1,'{}'::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner-a','ACTIVE','ontology','eaagp.ontology/v1')`,
    [D('a')],
  );
}

async function createRolePackage(versionLabel, tools) {
  // RolePackage 组装属既有 P0-2/E3-7 代码（`POST /api/v1/roles/:id/packages`），不是 P0-4 交付面；
  // 且该路由要求 versionId 含 '@'，而 P0-3 Ontology 依赖契约要求 `assetv_...` 精确形态。
  // 两种既有约定在 P0-4 夹具中不可同时满足，因此 RolePackage 夹具直接按既有表结构写入（与
  // skill-manifest/deliv 测试同口径），P0-4 只负责 ontologies 绑定/Build/Release 的增量语义。
  const id = `${ROLE_ID}@${versionLabel}`;
  const assets = {
    skills: [],
    tools: tools.map((tool) => ({ assetId: tool.assetId, versionId: tool.versionId })),
    knowledge: [],
    contexts: [],
  };
  const policies = { policyVersion: 'pol.p04', toolDeny: [] };
  const evaluation = {};
  const contentDigest = digestContent({ assets, policies, evaluation });
  await pool.query(
    `INSERT INTO role_package (id, role_id, version_label, runtime_requirements, assets, policies, evaluation, content_digest)
     VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8)`,
    [
      id, ROLE_ID, versionLabel,
      JSON.stringify({ runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' }),
      JSON.stringify(assets), JSON.stringify(policies), JSON.stringify(evaluation), contentDigest,
    ],
  );
  for (const tool of tools) {
    await pool.query(
      'INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ($1,$2,$3)',
      [id, tool.versionId, 'tools'],
    );
  }
  return { id, assets, policies, evaluation, content_digest: contentDigest };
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

  const pair = generateKeyPairSync('ed25519');
  releaseSigning = {
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
  process.env.RELEASE_SIGNING_PRIVATE_KEY = releaseSigning.privateKey;
  process.env.RELEASE_SIGNING_PUBLIC_KEY = releaseSigning.publicKey;

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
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

test('P0-4 freeze：compile → AssetVersion/ontology_spec/asset_artifact + 事务内 FROZEN 事件与审计', async () => {
  const response = await inject('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: ONTOLOGY_VERSION,
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool) => ({ toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
    },
  });
  assert.equal(response.statusCode, 200, response.body);
  const body = bodyOf(response);
  assert.equal(body.assetVersionId, ONTOLOGY_VERSION_ID);
  assert.equal(body.contentDigest, body.compiledDigest, 'content_digest must equal compiledDigest (P0-3 §6)');
  assert.match(body.sourceDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(body.compiledDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(body.artifact.digest, body.compiledDigest);
  assert.equal(body.lifecycleState, 'FROZEN');
  assert.equal(body.auditAction, 'ast.version.freeze');
  assert.equal(body.schemaVersion, 'eaagp.ontology/v1');
  assert.deepEqual(body.counts, { objects: 5, properties: 27, relations: 5, actions: 5, rules: 2 });
  assert.equal(body.toolRefs.length, 5);

  const version = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0];
  assert.equal(version.content_digest, body.compiledDigest);
  assert.equal(version.compiled_digest, body.compiledDigest);
  assert.equal(version.source_digest, body.sourceDigest);
  assert.equal(version.compiler_version, 'ontology-compiler/0.1.0');
  assert.equal(version.type_schema_version, 'eaagp.ontology/v1');
  assert.equal(version.asset_type_code, 'ontology');
  assert.equal(version.eval_status, 'unevaluated');

  const spec = (await pool.query('SELECT * FROM ontology_spec WHERE asset_version_id=$1', [ONTOLOGY_VERSION_ID])).rows[0];
  assert.ok(spec, 'ontology_spec must exist');
  assert.equal(spec.compiled_digest, body.compiledDigest);
  assert.equal(spec.content_digest, body.compiledDigest);
  assert.equal(spec.source_digest, body.sourceDigest);
  assert.equal(spec.schema_version, 'eaagp.ontology/v1');
  assert.equal(spec.compiler_version, 'ontology-compiler/0.1.0');
  assert.equal(spec.tool_refs.length, 5);
  assert.equal(spec.descriptor.assetVersionId, ONTOLOGY_VERSION_ID);
  assert.deepEqual(spec.dependency_closure.toolVersionIds.slice().sort(), TOOLS.map((tool) => tool.versionId).sort());
  const specBytes = Buffer.from(canonicalJson(spec.compiled_json), 'utf8');
  assert.equal(sha256(specBytes), body.compiledDigest, 'canonical compiled JSON bytes must hash to compiledDigest');

  const artifact = (await pool.query(
    "SELECT * FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED'",
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.ok(artifact, 'asset_artifact must be written');
  assert.equal(artifact.digest, body.compiledDigest);
  assert.equal(artifact.media_type, 'application/vnd.eaagp.ontology+json');
  assert.equal(Number(artifact.size_bytes), specBytes.length);
  assert.equal(sha256(Buffer.from(canonicalJson(artifact.inline_json), 'utf8')), artifact.digest);

  const event = (await pool.query('SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1', [ONTOLOGY_VERSION_ID])).rows[0];
  assert.ok(event, 'freeze must record a lifecycle event');
  assert.equal(event.event_type, 'ASSET_VERSION_FROZEN');
  assert.equal(event.to_state, 'FROZEN');
  assert.equal(event.from_state, null);
  assert.equal(event.content_digest, body.compiledDigest);
  const audit = (await pool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.freeze' AND resource_id=$1",
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.ok(audit, 'freeze must record the audit event inside the same transaction');
  assert.equal(audit.outcome, 'SUCCEEDED');
  assert.equal(audit.safe_reason_code, 'ASSET_VERSION_FROZEN');

  const dependencyRows = (await pool.query('SELECT * FROM asset_dependencies WHERE source_version_id=$1 ORDER BY source_path', [ONTOLOGY_VERSION_ID])).rows;
  assert.equal(dependencyRows.length, 5);
  assert.deepEqual(dependencyRows.map((row) => row.relation_type), Array(5).fill('uses_tool'));
});

test('P0-4 事务完整性：注入 DB 故障后冻结全部回滚（无版本/无 spec/无 artifact/无事件/无审计）', async () => {
  await pool.query(`CREATE OR REPLACE FUNCTION p04_fail_spec() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NEW.asset_version_id LIKE '%@9.9.9' THEN
        RAISE EXCEPTION 'P0-4 injected ontology_spec failure';
      END IF;
      RETURN NEW;
    END
  $fn$;`);
  await pool.query('DROP TRIGGER IF EXISTS p04_fail_spec ON ontology_spec');
  await pool.query('CREATE TRIGGER p04_fail_spec BEFORE INSERT ON ontology_spec FOR EACH ROW EXECUTE FUNCTION p04_fail_spec();');
  try {
    const currentBefore = (await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [ONTOLOGY_ASSET])).rows[0].current_version;
    const response = await inject('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
      version: '9.9.9',
      source: sourceYaml,
      dependencies: {
        tenantId: TENANT,
        tools: TOOLS.map((tool) => ({ toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
      },
    });
    assert.ok(response.statusCode >= 400, `freeze must fail when ontology_spec write fails: ${response.body}`);
    const rollbackId = `${ONTOLOGY_ASSET}@9.9.9`;
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM asset_version WHERE id=$1', [rollbackId])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM ontology_spec WHERE asset_version_id=$1', [rollbackId])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM asset_artifact WHERE asset_version_id=$1', [rollbackId])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1', [rollbackId])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM asset_audit_event WHERE resource_id=$1', [rollbackId])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [ONTOLOGY_ASSET])).rows[0].current_version, currentBefore);
  } finally {
    await pool.query('DROP TRIGGER IF EXISTS p04_fail_spec ON ontology_spec');
    await pool.query('DROP FUNCTION IF EXISTS p04_fail_spec()');
  }
});

test('RS-0-F1：ontology 冻结新写入拒绝非 semver 与 av_ 主键，存量行仍可读且不改写', async () => {
  const legacyAssetId = 'av_ont_kept';
  const legacyVersionId = 'av_ont_kept';
  const storedNonSemverId = 'ontology.legacy@draft-1';
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ($1,'Ontology','Legacy av_ ontology','u.owner-a',$2,'active','ontology','ontology','draft-1')`,
    [legacyAssetId, TENANT],
  );
  await pool.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version)
     VALUES ($1,$2,'draft-1',$3,'{}'::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner-a','ACTIVE','ontology','eaagp.ontology/v1')`,
    [legacyVersionId, legacyAssetId, D('c')],
  );
  await pool.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version)
     VALUES ($1,'ontology.legacy','draft-1',$2,'{}'::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner-a','ACTIVE','ontology','eaagp.ontology/v1')`,
    [storedNonSemverId, D('d')],
  );

  const freezeBody = {
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool) => ({ toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
    },
  };
  const currentBefore = (await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [ONTOLOGY_ASSET])).rows[0].current_version;

  const nonSemver = await inject('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    ...freezeBody,
    version: 'draft-1',
  });
  assert.equal(nonSemver.statusCode, 400, nonSemver.body);
  assert.equal(errorCodeOf(nonSemver), 'VERSION_NOT_SEMVER');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM asset_version WHERE id=$1', [`${ONTOLOGY_ASSET}@draft-1`])).rows[0].n, 0);

  const legacyUniqueId = await inject('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    ...freezeBody,
    version: '1.0.0',
    assetVersionId: 'av_new_write',
  });
  assert.equal(legacyUniqueId.statusCode, 400, legacyUniqueId.body);
  assert.equal(errorCodeOf(legacyUniqueId), 'LEGACY_VERSION_ID');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM asset_version WHERE id=$1', ['av_new_write'])).rows[0].n, 0);

  const legacyAsset = await inject('POST', `/api/v1/assets/${encodeURIComponent(legacyAssetId)}/ontology-versions`, {
    ...freezeBody,
    version: '1.0.0',
  });
  assert.equal(legacyAsset.statusCode, 400, legacyAsset.body);
  assert.equal(errorCodeOf(legacyAsset), 'LEGACY_VERSION_ID');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1', [legacyAssetId])).rows[0].n, 1);

  const latest = await inject('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    ...freezeBody,
    version: 'latest',
  });
  assert.equal(latest.statusCode, 400, latest.body);
  assert.equal(errorCodeOf(latest), 'IMMUTABLE_VERSION_REQUIRED');

  const legacyRead = await inject('GET', `/api/v1/ontology-versions/${encodeURIComponent(legacyVersionId)}/ontology-spec`);
  assert.equal(legacyRead.statusCode, 404, legacyRead.body);
  assert.equal(errorCodeOf(legacyRead), 'ONT_COMPILED_NOT_FOUND');
  const storedRead = await inject('GET', `/api/v1/ontology-versions/${encodeURIComponent(storedNonSemverId)}/ontology-spec`);
  assert.equal(storedRead.statusCode, 404, storedRead.body);
  assert.equal(errorCodeOf(storedRead), 'ONT_COMPILED_NOT_FOUND');

  assert.equal((await pool.query('SELECT version FROM asset_version WHERE id=$1', [legacyVersionId])).rows[0].version, 'draft-1');
  assert.equal((await pool.query('SELECT version FROM asset_version WHERE id=$1', [storedNonSemverId])).rows[0].version, 'draft-1');
  assert.equal((await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [legacyAssetId])).rows[0].current_version, 'draft-1');
  assert.equal((await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [ONTOLOGY_ASSET])).rows[0].current_version, currentBefore);
});

test('P0-4 评估门：ONTOLOGY 以 compiledDigest 评估 → passed + EVALUATED 事件/审计', async () => {
  const response = await inject('POST', `/api/v1/ontology-versions/${encodeURIComponent(ONTOLOGY_VERSION_ID)}/evaluate`, {
    datasetVersion: 'ds.p04.ontology',
    gateVersion: 'ontology-technical-gate-v1',
  });
  assert.equal(response.statusCode, 200, response.body);
  const body = bodyOf(response);
  assert.equal(body.status, 'passed');
  const latestSpec = bodyOf(await inject('GET', `/api/v1/ontology-versions/${encodeURIComponent(ONTOLOGY_VERSION_ID)}/ontology-spec`));
  assert.equal(body.contentDigest, latestSpec.compiledDigest);
  assert.ok(body.checks.every((check) => check.passed), JSON.stringify(body.checks));

  const run = (await pool.query('SELECT * FROM asset_evaluation_runs WHERE asset_version_id=$1', [ONTOLOGY_VERSION_ID])).rows[0];
  assert.equal(run.status, 'passed');
  assert.equal(run.content_digest, body.contentDigest);
  const version = (await pool.query('SELECT eval_status, lifecycle_state FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0];
  assert.equal(version.eval_status, 'passed');
  assert.equal(version.lifecycle_state, 'EVALUATED');
  const event = (await pool.query("SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='EVALUATED'", [ONTOLOGY_VERSION_ID])).rows[0];
  assert.ok(event, 'evaluation must record an EVALUATED lifecycle event');
  const audit = (await pool.query("SELECT * FROM asset_audit_event WHERE action='ast.version.evaluate' AND resource_id=$1", [ONTOLOGY_VERSION_ID])).rows[0];
  assert.ok(audit, 'evaluation must record the audit event');
});

test('P0-4 事务完整性：发布 audit 写失败时事件/投影一并回滚，修复后重试成功', async () => {
  await pool.query(`CREATE OR REPLACE FUNCTION p04_fail_publish_audit() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NEW.action = 'ast.version.publish' AND NEW.resource_id = 'ontology.erp-kitting@0.1.0' THEN
        RAISE EXCEPTION 'P0-4 injected publish audit failure';
      END IF;
      RETURN NEW;
    END
  $fn$;`);
  await pool.query('DROP TRIGGER IF EXISTS p04_fail_publish_audit ON asset_audit_event');
  await pool.query('CREATE TRIGGER p04_fail_publish_audit BEFORE INSERT ON asset_audit_event FOR EACH ROW EXECUTE FUNCTION p04_fail_publish_audit();');
  try {
    const failed = await inject('POST', `/api/v1/asset-versions/${encodeURIComponent(ONTOLOGY_VERSION_ID)}/lifecycle`, { to: 'PUBLISHED' });
    assert.ok(failed.statusCode >= 400, `publish must fail when the audit insert fails: ${failed.body}`);
    assert.equal(
      (await pool.query("SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'", [ONTOLOGY_VERSION_ID])).rows[0].n,
      0,
      'the PUBLISHED event must be rolled back together with the failed audit',
    );
    assert.equal((await pool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0].lifecycle_state, 'EVALUATED');
    assert.notEqual((await pool.query('SELECT status FROM asset_definition WHERE id=$1', [ONTOLOGY_ASSET])).rows[0].status, 'active');
  } finally {
    await pool.query('DROP TRIGGER IF EXISTS p04_fail_publish_audit ON asset_audit_event');
    await pool.query('DROP FUNCTION IF EXISTS p04_fail_publish_audit()');
  }

  const published = await inject('POST', `/api/v1/asset-versions/${encodeURIComponent(ONTOLOGY_VERSION_ID)}/lifecycle`, { to: 'PUBLISHED' });
  assert.equal(published.statusCode, 200, published.body);
  assert.equal(bodyOf(published).state, 'PUBLISHED');
  assert.equal((await pool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0].lifecycle_state, 'PUBLISHED');
  assert.equal((await pool.query('SELECT status FROM asset_definition WHERE id=$1', [ONTOLOGY_ASSET])).rows[0].status, 'active');
  assert.ok((await pool.query("SELECT 1 FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1", [ONTOLOGY_VERSION_ID])).rows[0]);
});

test('P0-4 RolePackage 负向：非精确版本 / digest 不一致 / 未冻结 / 未评估 / ToolRef 未绑定 全部拒绝', async () => {
  await createRolePackage('1.0.0', TOOLS);
  await createRolePackage('strict-preview', [TOOLS[0]]);

  // 非精确版本
  let response = await inject('POST', `/api/v1/role-packages/${encodeURIComponent(ROLE_PACKAGE_ID)}/ontology-bindings`, {
    ontologies: [{ assetId: ONTOLOGY_ASSET, versionId: `${ONTOLOGY_ASSET}@latest` }],
  });
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_EXACT_DEPENDENCY_REQUIRED');

  // digest 不一致
  response = await inject('POST', `/api/v1/role-packages/${encodeURIComponent(ROLE_PACKAGE_ID)}/ontology-bindings`, {
    ontologies: [{ assetId: ONTOLOGY_ASSET, versionId: ONTOLOGY_VERSION_ID, compiledDigest: D('e') }],
  });
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_ROLE_PACKAGE_DIGEST_MISMATCH');

  // 未冻结（历史行，无 ontology_spec/compiled_digest）
  response = await inject('POST', `/api/v1/role-packages/${encodeURIComponent(ROLE_PACKAGE_ID)}/ontology-bindings`, {
    ontologies: [{ assetId: 'ontology.legacy', versionId: 'ontology.legacy@1.0.0' }],
  });
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_BUILD_DEPENDENCY_UNRESOLVED');

  // 未评估（0.2.0 已冻结但未评估）
  const unfrozenEval = await inject('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: '0.2.0',
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool) => ({ toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
    },
  });
  assert.equal(unfrozenEval.statusCode, 200, unfrozenEval.body);
  response = await inject('POST', `/api/v1/role-packages/${encodeURIComponent(ROLE_PACKAGE_ID)}/ontology-bindings`, {
    ontologies: [{ assetId: ONTOLOGY_ASSET, versionId: `${ONTOLOGY_ASSET}@0.2.0` }],
  });
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'ASSET_VERSION_NOT_PUBLISHED');

  // ToolRef 未绑定：strict-preview 只含 1 个工具，Ontology 声明 5 个 toolRef。
  response = await inject('POST', `/api/v1/role-packages/${encodeURIComponent(STRICT_PACKAGE_ID)}/ontology-bindings`, {
    ontologies: [{ assetId: ONTOLOGY_ASSET, versionId: ONTOLOGY_VERSION_ID }],
  });
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(errorCodeOf(response), 'ONT_TOOL_REF_UNBOUND');
  assert.equal((await pool.query('SELECT assets FROM role_package WHERE id=$1', [STRICT_PACKAGE_ID])).rows[0].assets.ontologies, undefined);
});

test('P0-4 RolePackage/BuildArtifact：精确版本绑定 + dependency_manifest 固定 ontology/tool 闭包', async () => {
  const bind = await inject('POST', `/api/v1/role-packages/${encodeURIComponent(ROLE_PACKAGE_ID)}/ontology-bindings`, {
    ontologies: [{ assetId: ONTOLOGY_ASSET, versionId: ONTOLOGY_VERSION_ID, compiledDigest: (await pool.query('SELECT compiled_digest FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0].compiled_digest }],
  });
  assert.equal(bind.statusCode, 200, bind.body);
  const bound = bodyOf(bind);
  assert.equal(bound.ontologies.length, 1);
  assert.equal(bound.ontologies[0].versionId, ONTOLOGY_VERSION_ID);
  assert.equal(bound.ontologies[0].compiledDigest, (await pool.query('SELECT compiled_digest FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0].compiled_digest);
  const stored = (await pool.query('SELECT assets, policies, evaluation, content_digest FROM role_package WHERE id=$1', [ROLE_PACKAGE_ID])).rows[0];
  assert.equal(stored.assets.ontologies.length, 1);
  assert.equal(stored.assets.ontologies[0].versionId, ONTOLOGY_VERSION_ID);
  assert.equal(stored.content_digest, digestContent({ assets: stored.assets, policies: stored.policies, evaluation: stored.evaluation }));

  const build = await inject('POST', `/api/v1/role-packages/${encodeURIComponent(ROLE_PACKAGE_ID)}/ontology-build-artifacts`, {});
  assert.equal(build.statusCode, 200, build.body);
  const built = bodyOf(build);
  assert.equal(built.artifact.role_package_id, ROLE_PACKAGE_ID);
  const manifest = built.dependencyManifest;
  assert.equal(manifest.schemaVersion, 'eaagp.build-dependency-manifest/v1');
  assert.equal(manifest.ontologies.length, 1);
  assert.equal(manifest.ontologies[0].assetVersionId, ONTOLOGY_VERSION_ID);
  assert.equal(manifest.ontologies[0].compiledDigest, (await pool.query('SELECT compiled_digest FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0].compiled_digest);
  assert.equal(manifest.ontologies[0].schemaVersion, 'eaagp.ontology/v1');
  assert.equal(manifest.ontologies[0].sourceDigest, (await pool.query('SELECT source_digest FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0].source_digest);
  assert.equal(manifest.tools.length, 5);
  for (const tool of TOOLS) {
    const entry = manifest.tools.find((item) => item.assetVersionId === tool.versionId);
    assert.ok(entry, `${tool.versionId} must be pinned in the dependency manifest`);
    assert.match(entry.digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(entry.executionMode, 'gateway');
    assert.equal(entry.runtimeToolName, tool.runtimeToolName);
  }
  assert.equal(manifest.closureDigest, digestContent({ ontologies: manifest.ontologies, tools: manifest.tools }));
  const artifactRow = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', [built.artifact.id])).rows[0];
  assert.equal(artifactRow.dependency_manifest.ontologies[0].assetVersionId, ONTOLOGY_VERSION_ID);
  assert.equal(artifactRow.content_digest, built.artifact.content_digest);
});

test('P0-4 ReleaseManifest/SessionManifest：ONTOLOGY Entry（ARTIFACT）+ gate 双态 + ARTIFACT 字节 sha256', async () => {
  const artifactId = (await pool.query('SELECT id FROM build_artifact WHERE role_package_id=$1', [ROLE_PACKAGE_ID])).rows[0].id;
  const evaluation = await inject('POST', '/api/v1/evaluation-runs', { artifactId, datasetVersion: 'ds.p04.artifact' });
  assert.equal(evaluation.statusCode, 200, evaluation.body);
  assert.equal(bodyOf(evaluation).status, 'passed', evaluation.body);

  const release = await inject('POST', '/api/v1/package-releases', { artifactId, id: 'rel.p04.001' });
  assert.equal(release.statusCode, 200, release.body);
  const approved = await inject('POST', '/api/v1/package-releases/rel.p04.001/approve');
  assert.equal(approved.statusCode, 200, approved.body);
  assert.equal(bodyOf(approved).status, 'APPROVED');

  const issued = await inject('POST', '/api/v1/releases/rel.p04.001/ontology-release-manifests', { manifestId: 'rmf.p04.001' });
  assert.equal(issued.statusCode, 200, issued.body);
  const envelope = bodyOf(issued);
  const releaseManifest = envelope.manifest;
  const ontologyEntries = releaseManifest.entries.filter((entry) => entry.type === 'ONTOLOGY');
  assert.equal(ontologyEntries.length, 1);
  const ontologyEntry = ontologyEntries[0];
  assert.equal(ontologyEntry.ref, ONTOLOGY_ASSET);
  assert.equal(ontologyEntry.version, ONTOLOGY_VERSION);
  assert.equal(ontologyEntry.delivery, 'ARTIFACT');
  assert.equal(ontologyEntry.mandatory, true);
  assert.equal(ontologyEntry.digest, (await pool.query('SELECT compiled_digest FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0].compiled_digest);
  assert.equal(ontologyEntry.metadata.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(ontologyEntry.metadata.sourceDigest, (await pool.query('SELECT source_digest FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0].source_digest);
  assert.equal(ontologyEntry.metadata.toolRefs.length, 5);
  assert.equal(ontologyEntry.assetVersionId, ONTOLOGY_VERSION_ID);
  // 幂等：再次签发返回同一 ACTIVE Manifest，不新增行。
  const replay = await inject('POST', '/api/v1/releases/rel.p04.001/ontology-release-manifests', {});
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(bodyOf(replay).unchanged, true);
  assert.equal(bodyOf(replay).contentDigest, envelope.contentDigest);

  const trustedKeys = [{ keyId: releaseManifest.signingKeyId, publicKey: releaseSigning.publicKey }];
  const grant = fixture.grant({ releaseId: 'rel.p04.001', releaseContentDigest: releaseManifest.releaseContentDigest, allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: ['QMS-READ'] } });
  const resource = fixture.resource();
  const principal = fixture.principal;

  // gate off（默认）：无 ONTOLOGY，limitation 说明
  const gateOff = buildSessionManifest({
    principal, grant, resource,
    releaseManifest,
    releaseTrustedKeys: trustedKeys,
    now: '2026-11-16T00:00:00.000Z',
    signing: fixture.sessionConfig,
    leaseSigning: fixture.leaseConfig,
    ontologyDelivery: false,
  });
  assert.deepEqual(gateOff.manifest.entries.filter((entry) => entry.type === 'ONTOLOGY'), []);
  assert.ok(gateOff.limitations.some((line) => line.includes('capability gate is OFF')));

  // gate on：SessionManifest 含 ONTOLOGY，digest 正确
  const gateOn = buildSessionManifest({
    principal, grant, resource,
    releaseManifest,
    releaseTrustedKeys: trustedKeys,
    now: '2026-11-16T00:00:00.000Z',
    signing: fixture.sessionConfig,
    leaseSigning: fixture.leaseConfig,
    ontologyDelivery: true,
  });
  const sessionOntology = gateOn.manifest.entries.filter((entry) => entry.type === 'ONTOLOGY');
  assert.equal(sessionOntology.length, 1);
  assert.equal(sessionOntology[0].digest, ontologyEntry.digest);
  assert.equal(sessionOntology[0].version, ONTOLOGY_VERSION);
  assert.equal(normalizeManifestEntries(gateOn.manifest.entries).length, gateOn.manifest.entries.length);
  assert.equal(gateOn.manifest.entries.length, releaseManifest.entries.length);

  // ARTIFACT 字节：canonical JSON，sha256 = Entry digest
  const sessionStub = { releaseManifestId: releaseManifest.releaseManifestId };
  const ontologyArtifact = await loadOntologyArtifactForEntry(pool, sessionStub, sessionOntology[0]);
  assert.ok(ontologyArtifact, 'ontology artifact must be resolvable from the pinned ReleaseManifest');
  assert.equal(ontologyArtifact.assetVersionId, ONTOLOGY_VERSION_ID);
  const content = resolveArtifactEntryContent({
    sessionStatus: 'READY',
    closedStatuses: ['TERMINATED'],
    manifest: gateOn.manifest,
    entryRef: sessionOntology[0].ref,
    assetVersion: null,
    ontologyArtifact,
    entry: sessionOntology[0],
  });
  assert.equal(content.entryType, 'ONTOLOGY');
  assert.equal(content.mediaType, 'application/vnd.eaagp.ontology+json');
  assert.equal(content.digest, sessionOntology[0].digest);
  assert.equal(sha256(content.bytes), sessionOntology[0].digest);
  const spec = (await pool.query('SELECT compiled_json FROM ontology_spec WHERE asset_version_id=$1', [ONTOLOGY_VERSION_ID])).rows[0];
  assert.equal(content.bytes.toString('utf8'), canonicalJson(spec.compiled_json));
  assert.equal(Buffer.byteLength(content.bytes), Number((await pool.query("SELECT size_bytes FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED'", [ONTOLOGY_VERSION_ID])).rows[0].size_bytes));

  // 证据（供 Task Completion Report 直接引用；测试输出即事实）。
  console.log('P0-4-EVIDENCE', JSON.stringify({
    releaseId: 'rel.p04.001',
    releaseManifestDigest: envelope.contentDigest,
    sessionManifestDigest: gateOn.contentDigest,
    sessionOntologyEntry: sessionOntology[0],
    sourceDigest: ontologyEntry.metadata.sourceDigest,
    compiledDigest: ontologyEntry.digest,
    artifactBytes: content.bytes.length,
    artifactSha256: sha256(content.bytes),
    gateOffEntries: gateOff.manifest.entries.length,
    gateOnEntries: gateOn.manifest.entries.length,
  }, null, 2));
});

test('P0-4 loadReport：ONTOLOGY version/digest/schemaVersion 接受、校验与持久化（upsert 幂等）', async () => {
  const releaseManifest = (await pool.query("SELECT manifest FROM release_manifest WHERE release_id='rel.p04.001' AND status='ACTIVE'")).rows[0].manifest;
  const entry = releaseManifest.entries.find((item) => item.type === 'ONTOLOGY');
  const sessionManifest = buildSessionManifest({
    principal: fixture.principal,
    grant: fixture.grant({ releaseId: 'rel.p04.001', releaseContentDigest: releaseManifest.releaseContentDigest, allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [] } }),
    resource: fixture.resource(),
    releaseManifest,
    releaseTrustedKeys: [{ keyId: releaseManifest.signingKeyId, publicKey: releaseSigning.publicKey }],
    now: '2026-11-16T00:00:00.000Z',
    signing: fixture.sessionConfig,
    leaseSigning: fixture.leaseConfig,
    ontologyDelivery: true,
  }).manifest;

  const loadReport = {
    loaded: [{
      type: 'ONTOLOGY',
      ref: entry.ref,
      version: entry.version,
      digest: entry.digest,
      status: 'LOADED',
      metadata: { schemaVersion: 'eaagp.ontology/v1', sourceDigest: entry.metadata.sourceDigest, compilerVersion: 'ontology-compiler/0.1.0' },
    }],
  };
  const loads = extractOntologyLoads({ manifest: sessionManifest, evidence: { loadReport } });
  assert.equal(loads.length, 1);
  assert.equal(loads[0].version, entry.version);
  assert.equal(loads[0].digest, entry.digest);
  assert.equal(loads[0].schemaVersion, 'eaagp.ontology/v1');
  assert.equal(loads[0].sourceDigest, entry.metadata.sourceDigest);
  // SessionManifest 会丢弃 assetVersionId；持久化时按 (asset_id, version) 解析（见下方 DB 断言）。
  assert.equal(loads[0].assetVersionId, null);

  const sessionId = 'ses.p04.loads';
  await pool.query(
    `INSERT INTO market_session
       (session_id, tenant_id, status, principal_user_id, org_position_id, listing_id, grant_id, release_id,
        release_manifest_id, release_manifest_digest, resolved_version, resource_id, resource_tenant_id,
        attestation_digest, purpose, idempotency_key, create_request_digest, session_manifest_id, manifest_digest, lease_id)
     VALUES ($1,$2,'READY','u.x','pos.x','lst.x','agr.x','rel.p04.001','rmf.p04.001',$3,'{}'::jsonb,'dshres.x',$2,$4,'p0-4 loadReport','idem.p04',$5,'sman.p04',$5,'lease.p04')`,
    [sessionId, TENANT, D('c'), D('d'), D('e')],
  );
  await persistOntologyLoads(pool, {
    tenantId: TENANT,
    sessionId,
    sessionManifestId: 'sman.p04',
    sessionManifestDigest: sha256(Buffer.from(JSON.stringify(sessionManifest))),
    evidenceRowId: 'mrev.p04',
    loads,
  });
  const row = (await pool.query('SELECT * FROM session_ontology_load WHERE session_id=$1', [sessionId])).rows[0];
  assert.ok(row, 'loadReport ONTOLOGY facts must be persisted');
  assert.equal(row.version, entry.version);
  assert.equal(row.digest, entry.digest);
  assert.equal(row.schema_version, 'eaagp.ontology/v1');
  assert.equal(row.asset_version_id, ONTOLOGY_VERSION_ID);

  // upsert 幂等：重复上报同一 (session, manifestDigest, ref) 只保留一条。
  await persistOntologyLoads(pool, {
    tenantId: TENANT,
    sessionId,
    sessionManifestId: 'sman.p04',
    sessionManifestDigest: sha256(Buffer.from(JSON.stringify(sessionManifest))),
    evidenceRowId: 'mrev.p04b',
    loads: [{ ...loads[0], compilerVersion: 'ontology-compiler/0.1.1' }],
  });
  const rows = (await pool.query('SELECT * FROM session_ontology_load WHERE session_id=$1', [sessionId])).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].compiler_version, 'ontology-compiler/0.1.1');
  assert.equal(rows[0].evidence_row_id, 'mrev.p04b');

  const listed = await listOntologyLoads(pool, { tenantId: TENANT, sessionId });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].schemaVersion, 'eaagp.ontology/v1');

  const http = await inject('GET', `/api/v1/sessions/${encodeURIComponent(sessionId)}/ontology-loads`);
  assert.equal(http.statusCode, 200, http.body);
  const body = bodyOf(http);
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].digest, entry.digest);
  assert.equal(body.items[0].version, entry.version);
  assert.equal(body.items[0].schemaVersion, 'eaagp.ontology/v1');

  // 负向：digest / version / schemaVersion 不一致 → 拒绝（不降级）。
  const digestMismatch = { ...loadReport, loaded: [{ ...loadReport.loaded[0], digest: D('f') }] };
  assert.throws(() => extractOntologyLoads({ manifest: sessionManifest, evidence: { loadReport: digestMismatch } }), (error) => error.code === 'ONT_LOAD_DIGEST_MISMATCH');
  const versionMismatch = { ...loadReport, loaded: [{ ...loadReport.loaded[0], version: '9.9.9' }] };
  assert.throws(() => extractOntologyLoads({ manifest: sessionManifest, evidence: { loadReport: versionMismatch } }), (error) => error.code === 'ONT_LOAD_VERSION_MISMATCH');
  const noSchema = { ...loadReport, loaded: [{ ...loadReport.loaded[0], metadata: { sourceDigest: entry.metadata.sourceDigest } }] };
  assert.throws(() => extractOntologyLoads({ manifest: sessionManifest, evidence: { loadReport: noSchema } }), (error) => error.code === 'ONT_LOAD_SCHEMA_MISMATCH');
  const unknownRef = { ...loadReport, loaded: [{ ...loadReport.loaded[0], ref: 'ontology.unknown' }] };
  assert.throws(() => extractOntologyLoads({ manifest: sessionManifest, evidence: { loadReport: unknownRef } }), (error) => error.code === 'ONT_LOAD_REPORT_INVALID');
  // gate off 的 Manifest 不含 ONTOLOGY → loadReport 上报 ONTOLOGY 即未知条目（fail-closed）。
  const gateOffManifest = buildSessionManifest({
    principal: fixture.principal,
    grant: fixture.grant({ releaseId: 'rel.p04.001', releaseContentDigest: releaseManifest.releaseContentDigest, allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [] } }),
    resource: fixture.resource(),
    releaseManifest,
    releaseTrustedKeys: [{ keyId: releaseManifest.signingKeyId, publicKey: releaseSigning.publicKey }],
    now: '2026-11-16T00:00:00.000Z',
    signing: fixture.sessionConfig,
    leaseSigning: fixture.leaseConfig,
    ontologyDelivery: false,
  }).manifest;
  assert.throws(() => extractOntologyLoads({ manifest: gateOffManifest, evidence: { loadReport } }), (error) => error.code === 'ONT_LOAD_REPORT_INVALID');
});
