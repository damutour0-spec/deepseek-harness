// ACX-A-TYPE-ONTOLOGY.VERIFY：Ontology 矩阵八行实跑 + 「编译 JSON 文件不是 Release」反向（隔离库验收）。
//
// 八行：创建、类型化配置、版本冻结、Digest、依赖、验证、BuildArtifact 或等价产物、Release。
// 反向：编译 JSON 正文/路径/artifact id、latest、未 PUBLISHED 的精确版本不得记成 Release，
//   不落 release_manifest 行，也不改旧 Digest。
//
// 真实性边界：
//   - 默认一次性 embedded PostgreSQL；设置 `ACX_ONTOLOGY_VERIFY_USE_DOCKER=1` 时改用一次性
//     Docker `postgres:16` 容器。实际服务端版本由 `[evidence][env]` 与 `MATRIX_EVIDENCE` 的
//     `server_version` 打印给出；
//   - 不连接生产、不执行生产迁移、不改 node-agent；
//   - 装载 LOADED 与 registerProvider 的两段证明不在本单，未在本测试冒充 M4；
//   - 本测试不写 `release.CONSUMABLE`，也不把 `requiresApproval=false` 的内置类型写成已受控；
//     §8 审批边界与生产准入仍是 NOT ADMITTED / NOT RUN。
//   - Tool 精确版本夹具由本测试直接写入（Tool 类型验证属于 ACX-A-TYPE-TOOL.VERIFY，不是本单的八行）；
//     Ontology 本身通过 HTTP 创建、校验、冻结、评估、发布、组包、构建与签发。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

const exec = promisify(execFile);

const saved = {
  DATABASE_URL: process.env.DATABASE_URL,
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  STORAGE_DIR: process.env.STORAGE_DIR,
  RELEASE_SIGNING_PRIVATE_KEY: process.env.RELEASE_SIGNING_PRIVATE_KEY,
  RELEASE_SIGNING_PUBLIC_KEY: process.env.RELEASE_SIGNING_PUBLIC_KEY,
};

const storageDir = mkdtempSync(join(tmpdir(), 'acx-ontology-verify-'));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_DISABLED = 'true';
const signingPair = generateKeyPairSync('ed25519');
process.env.RELEASE_SIGNING_PRIVATE_KEY = signingPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
process.env.RELEASE_SIGNING_PUBLIC_KEY = signingPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_ontology_verify_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';
const ONTOLOGY_ASSET = 'ontology.erp-kitting';
const ONTOLOGY_VERSION = '0.1.0';
const NATIVE_ONTOLOGY_VERSION_ID = 'assetv_ontology_erp_kitting_verify_20261214';
const UNPUBLISHED_VERSION = '0.2.0';
const UNPUBLISHED_VERSION_ID = 'assetv_ontology_erp_kitting_unpublished_20261214';
const ROLE_ID = 'role.acx.ontology.verify';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const ARTIFACT_ID = 'ba.acx.ontology.verify';
const POSITIVE_RELEASE_ID = 'rel.acx.ontology.verify';
const POSITIVE_MANIFEST_ID = 'rmf.acx.ontology.verify';

const TOOLS = [
  { assetId: 'tool.erp.query_work_order', versionId: 'assetv_erp_query_work_order_20261124', runtimeToolName: 'erp.query_work_order' },
  { assetId: 'tool.erp.query_work_order_materials', versionId: 'assetv_erp_query_work_order_materials_20261124', runtimeToolName: 'erp.query_work_order_materials' },
  { assetId: 'tool.erp.query_inventory_availability', versionId: 'assetv_erp_query_inventory_availability_20261124', runtimeToolName: 'erp.query_inventory_availability' },
  { assetId: 'tool.eaagp.check_kitting', versionId: 'assetv_eaagp_check_kitting_20261124', runtimeToolName: 'eaagp.check_kitting' },
  { assetId: 'tool.erp.update_work_order_status', versionId: 'assetv_erp_update_work_order_status_20261124', runtimeToolName: 'erp.update_work_order_status' },
];

const ontologyDependencies = () => ({
  tenantId: TENANT,
  tools: TOOLS.map((tool) => ({
    toolRef: tool.runtimeToolName,
    assetId: tool.assetId,
    versionId: tool.versionId,
    tenantId: TENANT,
  })),
});

let epg;
let dockerName;
let admin;
let pool;
let app;
let sourceYaml;
let boot;
let canonicalJson;
let digestContent;
let verifyReleaseManifest;
let loadReleaseSigningConfig;

let frozen;
let specRow;
let artifactRow;
let rolePackage;
let buildArtifact;
let artifactEvaluation;
let positiveRelease;
let positiveManifest;
let positiveOntologyEntry;
let unpublishedVersion;
let rows;
let reverseRows;

function restoreEnv() {
  const put = (key, value) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  put('DATABASE_URL', saved.DATABASE_URL);
  put('AUTH_DISABLED', saved.AUTH_DISABLED);
  put('STORAGE_DIR', saved.STORAGE_DIR);
  put('RELEASE_SIGNING_PRIVATE_KEY', saved.RELEASE_SIGNING_PRIVATE_KEY);
  put('RELEASE_SIGNING_PUBLIC_KEY', saved.RELEASE_SIGNING_PUBLIC_KEY);
}

async function call(method, url, payload) {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  let body = null;
  if (res.body) {
    try { body = JSON.parse(res.body); } catch { body = res.body; }
  }
  return { status: res.statusCode, body };
}

function codeOf(body) {
  return body?.error?.code ?? body?.code ?? null;
}

function must(label, res, status = 200) {
  assert.equal(res.status, status, `${label}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

function sha256Hex(payload) {
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

async function seedToolFixtures(client) {
  for (const [index, tool] of TOOLS.entries()) {
    const digest = `sha256:${String((index % 9) + 1).repeat(64)}`;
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
        description: `${tool.runtimeToolName} (ACX ontology verify fixture)`,
        executionMode: 'gateway',
        riskClass: 'low',
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        paramConstraints: {},
      }), `apr.acx.ontology.tool.${index}`],
    );
    await client.query(
      `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
       VALUES ($1,$2,$3,$4,'ds.tool','gate.tool','passed','[]'::jsonb,'u.owner-a',now())`,
      [`aer.tool.ontology.verify.${index}`, TENANT, tool.versionId, digest],
    );
  }
}

async function startDockerPostgres() {
  dockerName = `acx-ont-verify-${process.pid}`;
  await exec('docker', ['rm', '-f', dockerName]).catch(() => {});
  await exec('docker', [
    'run', '-d', '--name', dockerName,
    '-e', `POSTGRES_USER=${USER}`,
    '-e', `POSTGRES_PASSWORD=${PASS}`,
    '-e', `POSTGRES_DB=${DB}`,
    '-p', '127.0.0.1::5432',
    'postgres:16',
  ]);
  const mapped = (await exec('docker', ['port', dockerName, '5432/tcp'])).stdout.trim();
  const port = Number(mapped.split(':').pop());
  if (!Number.isInteger(port) || port <= 0) throw new Error(`docker did not publish 5432: ${mapped}`);
  const deadline = Date.now() + 60_000;
  let lastError;
  while (Date.now() < deadline) {
    const client = new Client({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB });
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return port;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  throw lastError ?? new Error('docker postgres did not become ready');
}

before(async () => {
  let port;
  let mode = 'embedded';
  let image = null;
  let initdbEncoding = null;
  if (process.env.ACX_ONTOLOGY_VERIFY_USE_DOCKER === '1') {
    port = await startDockerPostgres();
    mode = 'docker';
    image = 'postgres:16';
  } else {
    const { bootEmbeddedPostgres, embeddedDataDir, freePort } = await import('./embedded-pg-lifecycle.mjs');
    const base = { user: USER, password: PASS, persistent: false };
    const utf8Dir = process.env.ACX_ONTOLOGY_VERIFY_PGDATA || embeddedDataDir(HERE, 'acx-ontology-verify');
    let encoding = 'UTF8';
    try {
      epg = await bootEmbeddedPostgres({
        ...base,
        databaseDir: utf8Dir,
        port: await freePort(),
        initdbFlags: ['--locale=C', '--encoding=UTF8'],
      });
    } catch (error) {
      const detail = `${error?.message ?? ''}`;
      if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
      encoding = 'SQL_ASCII';
      epg = await bootEmbeddedPostgres({
        ...base,
        databaseDir: `${utf8Dir}-sqlascii`,
        port: await freePort(),
        initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
      });
    }
    await epg.createDatabase(DB);
    port = epg.options.port;
    initdbEncoding = encoding;
  }
  const connectionString = `postgres://${USER}:${PASS}@127.0.0.1:${port}/${DB}`;
  process.env.DATABASE_URL = connectionString;
  admin = new Client({ connectionString });
  if (epg) epg.track(admin);
  await admin.connect();
  pool = new Pool({ connectionString, max: 8 });
  if (epg) epg.track(pool);
  const { runMigrations } = await import('../scripts/migrate-up.mjs');
  await runMigrations();
  await seedToolFixtures(admin);
  const version = (await admin.query(
    `SELECT version() AS version, current_setting('server_version') AS server_version, current_setting('server_encoding') AS server_encoding`,
  )).rows[0];
  const migrated = (await admin.query('SELECT count(*)::int AS applied FROM schema_migrations')).rows[0];
  boot = {
    mode,
    image,
    container: dockerName ?? null,
    initdbEncoding,
    initdbFlags: initdbEncoding === 'UTF8'
      ? ['--locale=C', '--encoding=UTF8']
      : initdbEncoding === 'SQL_ASCII' ? ['--locale=C', '--encoding=SQL_ASCII'] : null,
    version,
    migrated,
  };
  console.log(`[evidence][env] mode=${boot.mode} image=${boot.image ?? 'embedded'} ${version.version} server_version=${version.server_version} server_encoding=${version.server_encoding}`);

  const compiler = await import('../src/compiler.ts');
  canonicalJson = compiler.canonicalJson;
  digestContent = compiler.digestContent;
  const production = await import('../src/asset-production.ts');
  verifyReleaseManifest = production.verifyReleaseManifest;
  const signing = await import('../src/release-signing.ts');
  loadReleaseSigningConfig = signing.loadReleaseSigningConfig;
  const { registerV1 } = await import('../src/v1.ts');
  const { registerAssetIdentityRoutes } = await import('../src/assets/routes.ts');
  const { registerAssetProduction } = await import('../src/asset-production.ts');
  const { registerOntologyDelivery } = await import('../src/ontology-delivery.ts');
  app = Fastify({ logger: false });
  // 仅给 /api/v1/asset-types/* 校验入口提供 tenant-a 身份；其余路由仍走 AUTH_DISABLED 隔离开发分支。
  app.addHook('onRequest', async (req) => {
    if (typeof req.url === 'string' && req.url.startsWith('/api/v1/asset-types/')) {
      req.auth = { userId: 'u.verify', roles: ['admin'], tenantIds: [TENANT], defaultTenantId: TENANT };
    }
  });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerAssetProduction(app, pool);
  registerOntologyDelivery(app, pool);
  await app.ready();
  sourceYaml = readFileSync(join(HERE, 'fixtures/ontology/p0-7-kitting.positive.yaml'), 'utf8').replace(/\r\n?/g, '\n');
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  if (epg) await epg.stop().catch(() => {});
  if (dockerName) await exec('docker', ['rm', '-f', dockerName]).catch(() => {});
  restoreEnv();
});

test('Ontology 矩阵八行实跑：创建/类型化配置/冻结/Digest/依赖/验证/BuildArtifact/Release', async () => {
  rows = {};

  // ==================== 1. 创建 ====================
  const created = must('创建 ontology 资产', await call('POST', '/api/v1/assets', {
    id: ONTOLOGY_ASSET,
    kind: 'ontology',
    canonicalKind: 'ontology',
    name: 'ERP kitting ontology (ACX-A-TYPE-ONTOLOGY.VERIFY)',
    tenantId: TENANT,
  }));
  const definition = (await admin.query(
    'SELECT id, kind, canonical_kind, asset_type_code, status, tenant_id FROM asset_definition WHERE id=$1',
    [ONTOLOGY_ASSET],
  )).rows[0];
  assert.equal(definition.id, ONTOLOGY_ASSET);
  assert.equal(definition.kind, 'ontology');
  assert.equal(definition.canonical_kind, 'ontology');
  assert.equal(definition.status, 'draft');
  assert.equal(definition.tenant_id, TENANT);
  assert.equal(definition.asset_type_code, null, 'created ontology asset_definition.asset_type_code must stay null while canonical_kind carries the type');
  assert.equal(created.canonicalKind ?? created.canonical_kind ?? created.kind, 'ontology');
  rows.create = {
    verdict: 'PASS',
    route: 'POST /api/v1/assets',
    assetId: definition.id,
    kind: definition.kind,
    canonicalKind: definition.canonical_kind,
    tenantId: definition.tenant_id,
    status: definition.status,
    definitionAssetTypeCode: definition.asset_type_code,
    definitionAssetTypeCodeAsserted: '=== null',
    note: '经 HTTP 创建 ontology 资产定义。测试断言锁住 asset_definition.asset_type_code === null，类型按 canonical_kind=ontology 解析；版本行的类型投影见下一行。',
  };
  console.log(`[evidence][row-1] created ${definition.id} kind=${definition.kind} canonical_kind=${definition.canonical_kind} definition.asset_type_code=${definition.asset_type_code} tenant=${definition.tenant_id} status=${definition.status}`);

  // ==================== 2. 类型化配置 ====================
  const seedType = (await admin.query(
    `SELECT code, display_name, schema_version, content_model, manifest_type, delivery_channels, lifecycle_policy, limits, status
       FROM asset_type WHERE code='ontology'`,
  )).rows[0];
  const seedSchema = (await admin.query(
    `SELECT schema_version, validator_id, json_schema, status
       FROM asset_type_schema WHERE asset_type_code='ontology' AND schema_version='eaagp.ontology/v1'`,
  )).rows[0];
  const evaluators = (await admin.query(
    `SELECT evaluator_id, evaluator_version, status FROM asset_type_evaluator
      WHERE asset_type_code='ontology' ORDER BY evaluator_id`,
  )).rows;
  const adapters = (await admin.query(
    `SELECT adapter_id, protocol, capabilities, status FROM asset_type_adapter
      WHERE asset_type_code='ontology' ORDER BY adapter_id`,
  )).rows;
  assert.equal(seedType.code, 'ontology');
  assert.equal(seedType.schema_version, 'eaagp.ontology/v1');
  assert.equal(seedType.content_model, 'hybrid');
  assert.equal(seedType.manifest_type, 'ONTOLOGY');
  assert.deepEqual(seedType.delivery_channels, ['ARTIFACT']);
  assert.equal(seedType.status, 'active');
  assert.equal(seedType.lifecycle_policy.requiresApproval, false);
  assert.equal(seedType.limits.sourceBytes, 524288);
  assert.equal(seedType.limits.compiledBytes, 1048576);
  assert.equal(seedType.limits.maxObjects, 500);
  assert.equal(seedType.limits.maxRules, 200);
  assert.equal(seedSchema.schema_version, 'eaagp.ontology/v1');
  assert.equal(seedSchema.status, 'active');
  assert.equal(seedSchema.json_schema['x-p02-skeleton'], true);
  const evaluatorIds = evaluators.map((row) => row.evaluator_id);
  assert.deepEqual(evaluatorIds, ['ontology.dependency', 'ontology.schema', 'ontology.semantic']);
  assert.equal(evaluators.every((row) => row.status === 'active'), true);
  assert.deepEqual(adapters.map((row) => row.adapter_id), ['ontology-artifact']);

  const validated = must('asset-types ontology 真校验', await call('POST', '/api/v1/asset-types/ontology/validate', {
    content: sourceYaml,
    dependencies: ontologyDependencies(),
  }));
  assert.equal(validated.code, 'ontology');
  assert.equal(validated.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(validated.valid, true, JSON.stringify(validated.diagnostics));
  assert.equal(validated.skeleton, false);
  assert.equal(validated.readyForBuild, true);
  assert.equal(validated.validatorId, 'ontology-compiler-validator/0.1.0');
  assert.deepEqual(validated.layers, { schema: 'PASS', semantic: 'PASS', dependency: 'PASS', ready: 'PASS' });
  assert.deepEqual(validated.counts, { objects: 5, properties: 27, relations: 5, actions: 5, rules: 2 });
  assert.deepEqual(validated.toolRefs, TOOLS.map((tool) => tool.runtimeToolName).sort());
  assert.match(validated.sourceDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(validated.compiledDigest, /^sha256:[0-9a-f]{64}$/);

  const invalid = await call('POST', '/api/v1/asset-types/ontology/validate', {
    content: 'apiVersion: eaagp.io/v1\nkind: Ontology\nmetadata:\n  name: broken\n  version: 0.1.0\nobjects: []\n',
  });
  assert.equal(invalid.status, 422, JSON.stringify(invalid.body));
  assert.equal(codeOf(invalid.body), 'ASSET_TYPE_CONTENT_INVALID');
  assert.equal(invalid.body.error.details.valid, false);
  assert.equal(invalid.body.error.details.skeleton, false);
  assert.equal(invalid.body.error.details.firstError.severity, 'ERROR');
  assert.ok(invalid.body.error.details.diagnostics.some((item) => item.severity === 'ERROR'));

  // 草稿保存与编译（typed authoring 路径）：不落 asset_version，只落 asset_drafts。
  const draft = must('保存 ontology 草稿', await call('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-drafts`, {
    draftId: 'draft.acx.ontology.verify',
    source: sourceYaml,
    dependencies: ontologyDependencies(),
  }));
  assert.equal(draft.draft.draftId, 'draft.acx.ontology.verify');
  assert.equal(draft.draft.hasCompiled, false);
  const compiledDraft = must('编译 ontology 草稿', await call(
    'POST',
    `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-drafts/draft.acx.ontology.verify/compile`,
    {},
  ));
  assert.equal(compiledDraft.idempotentReplay, false);
  assert.equal(compiledDraft.compiledDigest, validated.compiledDigest);
  assert.equal(compiledDraft.report.valid, true);
  assert.equal(compiledDraft.report.readyForBuild, true);
  const compiledRead = must('读取编译草稿', await call(
    'GET',
    `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-drafts/draft.acx.ontology.verify/compiled`,
  ));
  assert.equal(compiledRead.compiledDigest, validated.compiledDigest);
  assert.equal(compiledRead.compiled.metadata.name, 'erp-kitting');
  assert.equal(compiledRead.compiled.metadata.version, '0.1.0');
  const draftVersionCount = (await admin.query('SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1', [ONTOLOGY_ASSET])).rows[0].n;
  assert.equal(draftVersionCount, 0, 'ontology draft is not an AssetVersion');

  rows.typedConfig = {
    verdict: 'PASS',
    seedType: {
      codeType: seedType.code,
      schemaVersion: seedType.schema_version,
      contentModel: seedType.content_model,
      manifestType: seedType.manifest_type,
      deliveryChannels: seedType.delivery_channels,
      lifecyclePolicy: seedType.lifecycle_policy,
      limits: seedType.limits,
      status: seedType.status,
    },
    seedSchema: {
      schemaVersion: seedSchema.schema_version,
      validatorId: seedSchema.validator_id,
      xP02Skeleton: seedSchema.json_schema['x-p02-skeleton'],
      note: 'asset_type_schema 种子是结构骨架标记；ontology 校验入口走专用 ontology-compiler/validator，返回 skeleton=false。',
    },
    evaluators: evaluators.map((row) => row.evaluator_id),
    adapters: adapters.map((row) => row.adapter_id),
    validation: {
      route: 'POST /api/v1/asset-types/ontology/validate',
      valid: validated.valid,
      skeleton: validated.skeleton,
      readyForBuild: validated.readyForBuild,
      validatorId: validated.validatorId,
      layers: validated.layers,
      counts: validated.counts,
      toolRefs: validated.toolRefs,
      invalidStatus: invalid.status,
      invalidCode: codeOf(invalid.body),
      invalidFirstError: invalid.body.error.details.firstError,
    },
    draft: {
      draftId: compiledDraft.draft.draftId,
      revision: compiledDraft.draft.revision,
      compiledDigest: compiledDraft.compiledDigest,
      assetVersionRows: draftVersionCount,
    },
  };
  console.log(`[evidence][row-2] type=${seedType.schema_version} manifest=${seedType.manifest_type} validation.valid=${validated.valid} skeleton=${validated.skeleton} layers=${JSON.stringify(validated.layers)} invalid=${invalid.status}/${codeOf(invalid.body)} draftDigest=${compiledDraft.compiledDigest}`);

  // ==================== 3. 版本冻结 ====================
  const freezeBody = {
    version: ONTOLOGY_VERSION,
    assetVersionId: NATIVE_ONTOLOGY_VERSION_ID,
    source: sourceYaml,
    dependencies: ontologyDependencies(),
  };
  const freeze = must('冻结 ontology 0.1.0', await call(
    'POST',
    `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`,
    freezeBody,
  ));
  frozen = freeze;
  assert.equal(frozen.assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(frozen.assetId, ONTOLOGY_ASSET);
  assert.equal(frozen.version, ONTOLOGY_VERSION);
  assert.equal(frozen.assetTypeCode, 'ontology');
  assert.equal(frozen.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(frozen.compilerVersion, 'ontology-compiler/0.1.0');
  assert.equal(frozen.lifecycleState, 'FROZEN');
  assert.equal(frozen.contentDigest, frozen.compiledDigest);
  assert.equal(frozen.artifact.digest, frozen.compiledDigest);
  assert.equal(frozen.artifact.mediaType, 'application/vnd.eaagp.ontology+json');
  assert.deepEqual(frozen.counts, { objects: 5, properties: 27, relations: 5, actions: 5, rules: 2 });
  assert.equal(frozen.toolRefs.length, 5);

  const versionRow = (await admin.query(
    `SELECT id, asset_id, version, content_digest, compiled_digest, source_digest, compiler_version,
            asset_type_code, type_schema_version, lifecycle_state, eval_status
       FROM asset_version WHERE id=$1`,
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(versionRow.id, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(versionRow.version, '0.1.0');
  assert.equal(versionRow.asset_type_code, 'ontology');
  assert.equal(versionRow.type_schema_version, 'eaagp.ontology/v1');
  assert.equal(versionRow.lifecycle_state, 'FROZEN');
  assert.equal(versionRow.eval_status, 'unevaluated');
  assert.equal(versionRow.compiler_version, 'ontology-compiler/0.1.0');
  assert.equal(versionRow.content_digest, frozen.contentDigest);
  assert.equal(versionRow.compiled_digest, frozen.compiledDigest);
  assert.equal(versionRow.source_digest, frozen.sourceDigest);

  specRow = (await admin.query('SELECT * FROM ontology_spec WHERE asset_version_id=$1', [NATIVE_ONTOLOGY_VERSION_ID])).rows[0];
  assert.ok(specRow, 'ontology_spec must exist after freeze');
  assert.equal(specRow.compiled_digest, frozen.compiledDigest);
  assert.equal(specRow.content_digest, frozen.compiledDigest);
  assert.equal(specRow.source_digest, frozen.sourceDigest);
  assert.equal(specRow.schema_version, 'eaagp.ontology/v1');
  assert.equal(specRow.media_type, 'application/vnd.eaagp.ontology+json');
  assert.equal(specRow.descriptor.assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.deepEqual(specRow.dependency_closure.toolVersionIds.slice().sort(), TOOLS.map((tool) => tool.versionId).sort());

  const lifecycleEvent = (await admin.query(
    'SELECT event_type, to_state, from_state, content_digest FROM asset_lifecycle_event WHERE asset_version_id=$1 ORDER BY occurred_at, event_id',
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows;
  assert.equal(lifecycleEvent.length, 1);
  assert.equal(lifecycleEvent[0].event_type, 'ASSET_VERSION_FROZEN');
  assert.equal(lifecycleEvent[0].to_state, 'FROZEN');
  assert.equal(lifecycleEvent[0].from_state, null);
  assert.equal(lifecycleEvent[0].content_digest, frozen.compiledDigest);
  const freezeAudit = (await admin.query(
    "SELECT outcome, safe_reason_code FROM asset_audit_event WHERE action='ast.version.freeze' AND resource_id=$1",
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(freezeAudit.outcome, 'SUCCEEDED');
  assert.equal(freezeAudit.safe_reason_code, 'ASSET_VERSION_FROZEN');

  const duplicate = await call('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    ...freezeBody,
    source: sourceYaml.replace('name: erp-kitting', 'name: erp-kitting-rewritten'),
  });
  assert.equal(duplicate.status, 409, JSON.stringify(duplicate.body));
  assert.equal(codeOf(duplicate.body), 'ASSET_VERSION_ALREADY_EXISTS');
  const afterDuplicate = (await admin.query(
    'SELECT content_digest, compiled_digest, lifecycle_state FROM asset_version WHERE id=$1',
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(afterDuplicate.content_digest, frozen.contentDigest);
  assert.equal(afterDuplicate.compiled_digest, frozen.compiledDigest);
  assert.equal(afterDuplicate.lifecycle_state, 'FROZEN');

  const latestFreeze = await call('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: 'latest',
    source: sourceYaml,
    dependencies: ontologyDependencies(),
  });
  assert.equal(latestFreeze.status, 400, JSON.stringify(latestFreeze.body));
  assert.equal(codeOf(latestFreeze.body), 'IMMUTABLE_VERSION_REQUIRED');
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1', [ONTOLOGY_ASSET])).rows[0].n, 1);

  rows.freeze = {
    verdict: 'PASS',
    route: 'POST /api/v1/assets/:assetId/ontology-versions',
    assetVersionId: NATIVE_ONTOLOGY_VERSION_ID,
    version: frozen.version,
    lifecycleState: frozen.lifecycleState,
    assetTypeCode: versionRow.asset_type_code,
    typeSchemaVersion: versionRow.type_schema_version,
    compilerVersion: versionRow.compiler_version,
    lifecycleEvent: lifecycleEvent[0].event_type,
    auditAction: 'ast.version.freeze',
    duplicateFreezeStatus: duplicate.status,
    duplicateFreezeCode: codeOf(duplicate.body),
    latestFreezeStatus: latestFreeze.status,
    latestFreezeCode: codeOf(latestFreeze.body),
    digestUnchangedAfterRejectedWrites: true,
  };
  console.log(`[evidence][row-3] frozen ${NATIVE_ONTOLOGY_VERSION_ID} version=${frozen.version} lifecycle=${frozen.lifecycleState} asset_type_code=${versionRow.asset_type_code} type_schema_version=${versionRow.type_schema_version} digest=${frozen.compiledDigest} duplicate=${duplicate.status}/${codeOf(duplicate.body)} latest=${latestFreeze.status}/${codeOf(latestFreeze.body)}`);

  // ==================== 4. Digest ====================
  const specCanonical = canonicalJson(specRow.compiled_json);
  const recomputedCompiled = sha256Hex(Buffer.from(specCanonical, 'utf8'));
  const recomputedSource = sha256Hex(Buffer.from(sourceYaml, 'utf8'));
  assert.equal(recomputedCompiled, frozen.compiledDigest);
  assert.equal(recomputedCompiled, versionRow.content_digest);
  assert.equal(recomputedCompiled, versionRow.compiled_digest);
  assert.equal(recomputedCompiled, specRow.compiled_digest);
  assert.equal(recomputedSource, frozen.sourceDigest);
  assert.notEqual(frozen.sourceDigest, frozen.compiledDigest);

  artifactRow = (await admin.query(
    "SELECT artifact_id, asset_version_id, tenant_id, kind, media_type, digest, size_bytes, inline_json, meta FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED'",
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.ok(artifactRow, 'asset_artifact COMPILED must exist after freeze');
  assert.equal(artifactRow.artifact_id, frozen.artifact.artifactId);
  assert.equal(artifactRow.digest, frozen.compiledDigest);
  assert.equal(artifactRow.media_type, 'application/vnd.eaagp.ontology+json');
  assert.equal(Number(artifactRow.size_bytes), Buffer.byteLength(specCanonical, 'utf8'));
  assert.equal(sha256Hex(Buffer.from(canonicalJson(artifactRow.inline_json), 'utf8')), artifactRow.digest);
  assert.equal(artifactRow.meta.contentDigest, frozen.compiledDigest);
  assert.equal(artifactRow.meta.sourceDigest, frozen.sourceDigest);

  const specRead = must('读取 ontology-spec', await call(
    'GET',
    `/api/v1/ontology-versions/${encodeURIComponent(NATIVE_ONTOLOGY_VERSION_ID)}/ontology-spec`,
  ));
  assert.equal(specRead.compiledDigest, frozen.compiledDigest);
  assert.equal(specRead.contentDigest, frozen.compiledDigest);
  assert.equal(specRead.bytesDigest, frozen.compiledDigest);
  assert.equal(specRead.sourceDigest, frozen.sourceDigest);
  assert.equal(specRead.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(specRead.compiled.metadata.name, 'erp-kitting');

  // 库级：eaagp_app 改 asset_version.content_digest 被 v72 拒绝。
  await admin.query('BEGIN');
  await admin.query('SET LOCAL ROLE eaagp_app');
  let digestUpdate = { ok: true, code: null };
  try {
    await admin.query('UPDATE asset_version SET content_digest=$1 WHERE id=$2', [`sha256:${'ef'.repeat(32)}`, NATIVE_ONTOLOGY_VERSION_ID]);
  } catch (error) {
    digestUpdate = { ok: false, code: error.code ?? null };
  }
  await admin.query('ROLLBACK');
  assert.equal(digestUpdate.ok, false);
  assert.equal(digestUpdate.code, '42501');
  const digestAfterAttempt = (await admin.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(digestAfterAttempt.content_digest, frozen.contentDigest);
  assert.equal(digestAfterAttempt.compiled_digest, frozen.compiledDigest);

  rows.digest = {
    verdict: 'PASS',
    contentDigest: versionRow.content_digest,
    compiledDigest: versionRow.compiled_digest,
    sourceDigest: versionRow.source_digest,
    canonicalCompiledDigest: recomputedCompiled,
    sourceDigestRecomputed: recomputedSource,
    datasetRowCompiledDigest: specRow.compiled_digest,
    assetArtifact: {
      artifactId: artifactRow.artifact_id,
      kind: artifactRow.kind,
      digest: artifactRow.digest,
      sizeBytes: Number(artifactRow.size_bytes),
      mediaType: artifactRow.media_type,
    },
    ontologySpecBytesDigest: specRead.bytesDigest,
    eaagpAppContentDigestUpdate: digestUpdate,
    note: 'content_digest = compiled_digest = sha256(canonicalJson(ontology_spec.compiled_json)) = asset_artifact(COMPILED).digest；source_digest 是原始 YAML 字节摘要，与 compiled_digest 不同。',
  };
  console.log(`[evidence][row-4] content_digest=${versionRow.content_digest} compiled_digest=${versionRow.compiled_digest} source_digest=${versionRow.source_digest} artifact=${artifactRow.artifact_id}/${artifactRow.digest} eaagp_app_update=${JSON.stringify(digestUpdate)}`);

  // ==================== 5. 依赖 ====================
  const depRows = (await admin.query(
    `SELECT target_version_id, relation_type, source_path, required
       FROM asset_dependencies WHERE source_version_id=$1 ORDER BY source_path`,
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows;
  assert.equal(depRows.length, 5);
  assert.deepEqual(depRows.map((row) => row.target_version_id).sort(), TOOLS.map((tool) => tool.versionId).sort());
  assert.equal(depRows.every((row) => row.relation_type === 'uses_tool'), true);
  assert.equal(depRows.every((row) => row.required === true), true);
  assert.deepEqual(depRows.map((row) => row.source_path).sort(), TOOLS.map((tool) => tool.runtimeToolName).sort());
  assert.deepEqual(specRow.tool_refs.slice().sort(), TOOLS.map((tool) => tool.runtimeToolName).sort());
  assert.deepEqual(specRow.dependency_closure.toolVersionIds.slice().sort(), TOOLS.map((tool) => tool.versionId).sort());

  // 负向：非精确依赖（@latest）在冻结入口被拒绝，不落版本行。
  const nonExact = await call('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: '0.1.1',
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool, index) => (index === 0
        ? { toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: `${tool.assetId}@latest`, tenantId: TENANT }
        : { toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
    },
  });
  assert.equal(nonExact.status, 422, JSON.stringify(nonExact.body));
  assert.equal(codeOf(nonExact.body), 'ONT_EXACT_DEPENDENCY_REQUIRED');
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1 AND version='0.1.1'", [ONTOLOGY_ASSET])).rows[0].n, 0);

  // 负向：依赖声明跨租户被拒绝。
  const crossTenant = await call('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: '0.1.2',
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool, index) => ({
        toolRef: tool.runtimeToolName,
        assetId: tool.assetId,
        versionId: tool.versionId,
        tenantId: index === 0 ? 'tenant-b' : TENANT,
      })),
    },
  });
  assert.equal(crossTenant.status, 422, JSON.stringify(crossTenant.body));
  assert.equal(codeOf(crossTenant.body), 'ONT_CROSS_TENANT_DEPENDENCY');
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1 AND version='0.1.2'", [ONTOLOGY_ASSET])).rows[0].n, 0);

  const role = must('创建角色', await call('POST', '/api/v1/roles', {
    id: ROLE_ID,
    name: 'ACX ontology verify role',
    tenantId: TENANT,
  }));
  assert.equal(role.id, ROLE_ID);

  rows.dependency = {
    verdict: 'PASS',
    edges: depRows.map((row) => ({
      targetVersionId: row.target_version_id,
      relationType: row.relation_type,
      sourcePath: row.source_path,
      required: row.required,
    })),
    toolRefs: specRow.tool_refs,
    closureToolVersionIds: specRow.dependency_closure.toolVersionIds,
    nonExactDependency: { status: nonExact.status, code: codeOf(nonExact.body) },
    crossTenantDependency: { status: crossTenant.status, code: codeOf(crossTenant.body) },
    note: 'Ontology 冻结时把 5 条 uses_tool 精确依赖写入 asset_dependencies 与 ontology_spec.dependency_closure；非精确与跨租户依赖在冻结入口失败关闭。RolePackage 的 toolRef 闭包负向见验证行。',
  };
  console.log(`[evidence][row-5] edges=${depRows.length} targets=${depRows.map((row) => row.target_version_id).join(',')} nonExact=${nonExact.status}/${codeOf(nonExact.body)} crossTenant=${crossTenant.status}/${codeOf(crossTenant.body)}`);

  // ==================== 6. 验证 ====================
  const evaluate = must('ontology 技术评估门', await call(
    'POST',
    `/api/v1/ontology-versions/${encodeURIComponent(NATIVE_ONTOLOGY_VERSION_ID)}/evaluate`,
    { datasetVersion: 'ds.acx.ontology.verify', gateVersion: 'ontology-technical-gate-v1' },
  ));
  assert.equal(evaluate.status, 'passed', JSON.stringify(evaluate.checks));
  const checks = Object.fromEntries((evaluate.checks ?? []).map((check) => [check.key, check.passed]));
  assert.deepEqual(checks, {
    contentDigest: true,
    compiledDigest: true,
    sourceDigest: true,
    artifactBinding: true,
    schemaVersion: true,
    toolRefClosure: true,
    counts: true,
  });
  assert.equal(evaluate.contentDigest, frozen.compiledDigest);
  assert.equal(evaluate.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(evaluate.lifecycle.state, 'EVALUATED');
  const evaluationRow = (await admin.query(
    'SELECT id, status, content_digest, checks FROM asset_evaluation_runs WHERE id=$1',
    [evaluate.evaluation.id],
  )).rows[0];
  assert.equal(evaluationRow.status, 'passed');
  assert.equal(evaluationRow.content_digest, frozen.compiledDigest);
  const evaluatedVersion = (await admin.query(
    'SELECT eval_status, lifecycle_state FROM asset_version WHERE id=$1',
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(evaluatedVersion.eval_status, 'passed');
  assert.equal(evaluatedVersion.lifecycle_state, 'EVALUATED');

  // 负向：冻结但未评估的 0.2.0 不得发布（同时留给反向用例）。
  const unpublishedFreeze = must('冻结未发布 v0.2.0', await call(
    'POST',
    `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`,
    {
      version: UNPUBLISHED_VERSION,
      assetVersionId: UNPUBLISHED_VERSION_ID,
      source: sourceYaml,
      dependencies: ontologyDependencies(),
    },
  ));
  unpublishedVersion = {
    assetVersionId: unpublishedFreeze.assetVersionId,
    version: unpublishedFreeze.version,
    contentDigest: unpublishedFreeze.contentDigest,
    compiledDigest: unpublishedFreeze.compiledDigest,
    sourceDigest: unpublishedFreeze.sourceDigest,
    lifecycleState: unpublishedFreeze.lifecycleState,
  };
  assert.equal(unpublishedVersion.lifecycleState, 'FROZEN');
  const publishUnpublished = await call(
    'POST',
    `/api/v1/asset-versions/${encodeURIComponent(UNPUBLISHED_VERSION_ID)}/lifecycle`,
    { to: 'PUBLISHED' },
  );
  assert.equal(publishUnpublished.status, 409, JSON.stringify(publishUnpublished.body));
  assert.equal(codeOf(publishUnpublished.body), 'ASSET_EVALUATION_REQUIRED');
  assert.notEqual((await admin.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [UNPUBLISHED_VERSION_ID])).rows[0].lifecycle_state, 'PUBLISHED');

  const published = must('发布已评估 ontology 0.1.0', await call(
    'POST',
    `/api/v1/asset-versions/${encodeURIComponent(NATIVE_ONTOLOGY_VERSION_ID)}/lifecycle`,
    { to: 'PUBLISHED' },
  ));
  assert.equal(published.state, 'PUBLISHED');
  const publishedRow = (await admin.query(
    'SELECT av.lifecycle_state, av.eval_status, ad.status AS definition_status, ad.current_version, ad.asset_type_code AS definition_asset_type_code, ad.canonical_kind'
       + ' FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1',
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(publishedRow.lifecycle_state, 'PUBLISHED');
  assert.equal(publishedRow.eval_status, 'passed');
  assert.equal(publishedRow.definition_status, 'active');
  assert.equal(publishedRow.current_version, ONTOLOGY_VERSION);

  // 负向：RolePackage 只绑定 1 个 Tool，Ontology 声明 5 个 toolRef → ONT_TOOL_REF_UNBOUND，且事务回滚。
  const unboundPackage = await call('POST', `/api/v1/roles/${encodeURIComponent(ROLE_ID)}/packages`, {
    versionLabel: 'neg-unbound-toolref',
    runtimeRequirements: { runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' },
    assets: {
      skills: [],
      tools: [{ assetId: TOOLS[0].assetId, versionId: TOOLS[0].versionId }],
      knowledge: [],
      contexts: [],
      ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: NATIVE_ONTOLOGY_VERSION_ID, required: true }],
    },
    policies: { policyVersion: 'pol.acx.ontology.verify.neg', toolDeny: [] },
    evaluation: {},
  });
  assert.equal(unboundPackage.status, 422, JSON.stringify(unboundPackage.body));
  assert.equal(codeOf(unboundPackage.body), 'ONT_TOOL_REF_UNBOUND');
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM role_package WHERE version_label='neg-unbound-toolref'")).rows[0].n, 0);

  rows.verify = {
    verdict: 'PASS',
    evaluationId: evaluate.evaluation.id,
    evaluationStatus: evaluate.status,
    contentDigest: evaluate.contentDigest,
    checks,
    lifecycle: evaluate.lifecycle,
    published: {
      state: published.state,
      evalStatus: publishedRow.eval_status,
      definitionStatus: publishedRow.definition_status,
      currentVersion: publishedRow.current_version,
    },
    seededEvaluators: evaluatorIds,
    negative: {
      invalidContent: { status: invalid.status, code: codeOf(invalid.body), firstError: invalid.body.error.details.firstError },
      publishFrozenUnevaluated: { status: publishUnpublished.status, code: codeOf(publishUnpublished.body), versionId: UNPUBLISHED_VERSION_ID },
      unboundToolRefPackage: { status: unboundPackage.status, code: codeOf(unboundPackage.body) },
    },
    note: '评估门的 7 项检查由 ontology-versions/:versionId/evaluate 实跑；未评估版本发布被 409 拒绝；RolePackage 未绑定全部 toolRef 被 422 拒绝并回滚。',
  };
  console.log(`[evidence][row-6] evaluation=${evaluate.evaluation.id} status=${evaluate.status} checks=${JSON.stringify(checks)} published=${published.state} publishUnevaluated=${publishUnpublished.status}/${codeOf(publishUnpublished.body)} unboundPackage=${unboundPackage.status}/${codeOf(unboundPackage.body)}`);

  // ==================== 7. BuildArtifact 或等价产物 ====================
  // GAPC-P0-02：已发布本体要带 approval_id，组包才会经 P0-01 钉住。
  await admin.query(
    `UPDATE asset_version SET approval_id=$2 WHERE id=$1 AND (approval_id IS NULL OR btrim(approval_id) = '')`,
    [NATIVE_ONTOLOGY_VERSION_ID, 'apr.acx.ontology'],
  );
  rolePackage = must('原生 RolePackage 绑定 ontology + 5 tools', await call(
    'POST',
    `/api/v1/roles/${encodeURIComponent(ROLE_ID)}/packages`,
    {
      versionLabel: '1.0.0',
      runtimeRequirements: { runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' },
      assets: {
        skills: [],
        tools: TOOLS.map((tool) => ({ assetId: tool.assetId, versionId: tool.versionId })),
        knowledge: [],
        contexts: [],
        ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: NATIVE_ONTOLOGY_VERSION_ID, required: true }],
      },
      policies: { policyVersion: 'pol.acx.ontology.verify', toolDeny: [] },
      evaluation: {},
    },
  ));
  assert.equal(rolePackage.id, ROLE_PACKAGE_ID);
  assert.equal(rolePackage.assets.ontologies.length, 1);
  assert.equal(rolePackage.assets.ontologies[0].assetId, ONTOLOGY_ASSET);
  assert.equal(rolePackage.assets.ontologies[0].versionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(rolePackage.assets.ontologies[0].compiledDigest, frozen.compiledDigest);
  assert.equal(rolePackage.assets.ontologies[0].schemaVersion, 'eaagp.ontology/v1');
  assert.equal(rolePackage.content_digest, digestContent({
    assets: rolePackage.assets,
    policies: rolePackage.policies,
    evaluation: rolePackage.evaluation,
  }));
  const rolePackageAssetRows = (await admin.query(
    'SELECT asset_version_id, usage_type FROM role_package_assets WHERE role_package_id=$1 ORDER BY asset_version_id',
    [ROLE_PACKAGE_ID],
  )).rows;
  assert.equal(rolePackageAssetRows.length, 5);
  assert.equal(rolePackageAssetRows.every((row) => row.usage_type === 'tools'), true);

  buildArtifact = must('构建原生 BuildArtifact', await call('POST', '/api/v1/build-artifacts', {
    rolePackageId: ROLE_PACKAGE_ID,
    id: ARTIFACT_ID,
  }));
  assert.equal(buildArtifact.id, ARTIFACT_ID);
  assert.equal(buildArtifact.role_package_id, ROLE_PACKAGE_ID);
  assert.match(buildArtifact.content_digest, /^sha256:[0-9a-f]{64}$/);
  const manifest = buildArtifact.dependency_manifest;
  assert.equal(manifest.schemaVersion, 'eaagp.build-dependency-manifest/v1');
  assert.equal(manifest.rolePackageId, ROLE_PACKAGE_ID);
  assert.equal(manifest.contentDigestSchema, 'eaagp.build-content-digest/v3');
  assert.equal(manifest.ontologies.length, 1);
  const ontologyDep = manifest.ontologies[0];
  assert.equal(ontologyDep.assetId, ONTOLOGY_ASSET);
  assert.equal(ontologyDep.assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(ontologyDep.version, ONTOLOGY_VERSION);
  assert.equal(ontologyDep.compiledDigest, frozen.compiledDigest);
  assert.equal(ontologyDep.contentDigest, frozen.compiledDigest);
  assert.equal(ontologyDep.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(ontologyDep.sourceDigest, frozen.sourceDigest);
  assert.deepEqual(ontologyDep.toolRefs.slice().sort(), TOOLS.map((tool) => tool.runtimeToolName).sort());
  assert.equal(manifest.tools.length, 5);
  for (const tool of TOOLS) {
    const pinnedTool = manifest.tools.find((item) => item.assetVersionId === tool.versionId);
    assert.ok(pinnedTool, `${tool.versionId} must be pinned in dependency manifest`);
    assert.equal(pinnedTool.assetId, tool.assetId);
    assert.equal(pinnedTool.version, '1.0.0');
    assert.match(pinnedTool.digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(pinnedTool.executionMode, 'gateway');
    assert.equal(pinnedTool.runtimeToolName, tool.runtimeToolName);
  }
  assert.equal(manifest.closureDigest, digestContent({ ontologies: manifest.ontologies, tools: manifest.tools }));
  assert.ok(Array.isArray(manifest.patch) && manifest.patch.length > 0);
  const providerRows = manifest.patch.filter((row) => row && row.name === '@mfg/ontology-provider');
  assert.equal(providerRows.length, 1, 'v3 build must carry exactly one ontology provider patch row');
  const artifactDbRow = (await admin.query('SELECT * FROM build_artifact WHERE id=$1', [ARTIFACT_ID])).rows[0];
  assert.equal(artifactDbRow.content_digest, buildArtifact.content_digest);
  assert.equal(artifactDbRow.dependency_manifest.ontologies[0].assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(artifactDbRow.dependency_manifest.ontologies[0].compiledDigest, frozen.compiledDigest);

  artifactEvaluation = must('产物评估', await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.ontology.verify',
    artifactId: ARTIFACT_ID,
    datasetVersion: 'ds.acx.ontology.verify',
    gateVersion: 'artifact-technical-gate-v1',
  }));
  assert.equal(artifactEvaluation.status, 'passed', JSON.stringify(artifactEvaluation.checks ?? artifactEvaluation));
  assert.equal(artifactEvaluation.closure.passed, true, JSON.stringify(artifactEvaluation.closure));
  assert.deepEqual(artifactEvaluation.closure.failures, []);
  assert.equal(artifactEvaluation.closure.declaredTotal, 5);
  assert.equal(artifactEvaluation.closure.referencedTotal, 5);
  const projectionCheck = (artifactEvaluation.checks ?? []).find((check) => check.key === 'ontologyProjectionBound');
  assert.equal(projectionCheck?.passed, true);
  assert.equal(projectionCheck?.evidence, NATIVE_ONTOLOGY_VERSION_ID);

  rows.buildArtifact = {
    verdict: 'PASS',
    buildArtifactId: buildArtifact.id,
    contentDigest: buildArtifact.content_digest,
    dependencyManifestSchema: manifest.schemaVersion,
    contentDigestSchema: manifest.contentDigestSchema,
    closureDigest: manifest.closureDigest,
    ontologies: manifest.ontologies.map((item) => ({
      assetId: item.assetId,
      assetVersionId: item.assetVersionId,
      version: item.version,
      compiledDigest: item.compiledDigest,
      contentDigest: item.contentDigest,
      schemaVersion: item.schemaVersion,
      sourceDigest: item.sourceDigest,
      toolRefs: item.toolRefs,
    })),
    tools: manifest.tools.length,
    ontologyProviderPatchRows: providerRows.length,
    ontologySpecCompiledArtifact: {
      artifactId: artifactRow.artifact_id,
      digest: artifactRow.digest,
      sizeBytes: Number(artifactRow.size_bytes),
      mediaType: artifactRow.media_type,
    },
    artifactEvaluation: {
      id: artifactEvaluation.id,
      status: artifactEvaluation.status,
      closurePassed: artifactEvaluation.closure.passed,
      declaredTotal: artifactEvaluation.closure.declaredTotal,
      referencedTotal: artifactEvaluation.closure.referencedTotal,
      ontologyProjectionBound: projectionCheck,
    },
    note: 'BuildArtifact 固定 ontology + 5 个 tool 的精确版本与 Digest；等价产物是 ontology_spec + asset_artifact(COMPILED) 内容寻址字节。两者都不是 Release。',
  };
  console.log(`[evidence][row-7] buildArtifact=${buildArtifact.id} contentDigest=${buildArtifact.content_digest} manifest.schema=${manifest.schemaVersion} contentDigestSchema=${manifest.contentDigestSchema} closureDigest=${manifest.closureDigest} ontology=${ontologyDep.assetVersionId}@${ontologyDep.version}/${ontologyDep.compiledDigest} tools=${manifest.tools.length} providerPatchRows=${providerRows.length} artifactEval=${artifactEvaluation.status}`);

  // ==================== 8. Release ====================
  positiveRelease = must('创建 PackageRelease', await call('POST', '/api/v1/package-releases', {
    id: POSITIVE_RELEASE_ID,
    artifactId: ARTIFACT_ID,
  }));
  assert.equal(positiveRelease.status, 'PENDING_APPROVAL');
  assert.equal(positiveRelease.content_digest, buildArtifact.content_digest);
  const approved = must('审批发布到 APPROVED', await call(
    'POST',
    `/api/v1/package-releases/${encodeURIComponent(POSITIVE_RELEASE_ID)}/approve`,
  ));
  assert.equal(approved.status, 'APPROVED');
  assert.equal(approved.content_digest, buildArtifact.content_digest);
  assert.ok(approved.evaluation_run_id, 'approval must bind a passed artifact evaluation');

  const issued = must('签发 ontology ReleaseManifest', await call(
    'POST',
    `/api/v1/releases/${encodeURIComponent(POSITIVE_RELEASE_ID)}/ontology-release-manifests`,
    { manifestId: POSITIVE_MANIFEST_ID },
  ));
  assert.equal(issued.status, 'ACTIVE');
  assert.equal(issued.unchanged, false);
  positiveManifest = issued.manifest;
  const ontologyEntries = positiveManifest.entries.filter((entry) => entry.type === 'ONTOLOGY');
  assert.equal(ontologyEntries.length, 1);
  positiveOntologyEntry = ontologyEntries[0];
  assert.equal(positiveOntologyEntry.ref, ONTOLOGY_ASSET);
  assert.equal(positiveOntologyEntry.assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(positiveOntologyEntry.version, ONTOLOGY_VERSION);
  assert.equal(positiveOntologyEntry.digest, frozen.compiledDigest);
  assert.equal(positiveOntologyEntry.delivery, 'ARTIFACT');
  assert.equal(positiveOntologyEntry.mandatory, true);
  assert.equal(positiveOntologyEntry.metadata.contentDigest, frozen.compiledDigest);
  assert.equal(positiveOntologyEntry.metadata.sourceDigest, frozen.sourceDigest);
  assert.equal(positiveOntologyEntry.metadata.schemaVersion, 'eaagp.ontology/v1');
  assert.deepEqual(positiveOntologyEntry.metadata.toolRefs.slice().sort(), TOOLS.map((tool) => tool.runtimeToolName).sort());
  assert.equal(positiveOntologyEntry.compiledJson, undefined);
  assert.equal(positiveOntologyEntry.metadata.compiledJson, undefined);
  assert.equal(JSON.stringify(positiveOntologyEntry).includes('"objects"'), false, 'Release ONTOLOGY entry must not embed compiled JSON');

  const signingConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(positiveManifest, [{ keyId: signingConfig.keyId, publicKey: signingConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );

  const manifestRow = (await admin.query(
    "SELECT id, status, content_digest, manifest, release_id FROM release_manifest WHERE id=$1",
    [POSITIVE_MANIFEST_ID],
  )).rows[0];
  assert.equal(manifestRow.id, POSITIVE_MANIFEST_ID);
  assert.equal(manifestRow.status, 'ACTIVE');
  assert.equal(manifestRow.release_id, POSITIVE_RELEASE_ID);
  assert.equal(manifestRow.content_digest, positiveManifest.contentDigest);
  assert.equal(manifestRow.manifest.releaseManifestId, positiveManifest.releaseManifestId);
  const baseManifestRow = (await admin.query(
    'SELECT id, status, superseded_by FROM release_manifest WHERE id=$1',
    [`${POSITIVE_MANIFEST_ID}.base`],
  )).rows[0];
  assert.equal(baseManifestRow.status, 'SUPERSEDED');
  assert.equal(baseManifestRow.superseded_by, POSITIVE_MANIFEST_ID);
  assert.equal(manifestRow.manifest.releaseManifestId, baseManifestRow.id);
  const dbOntologyEntries = manifestRow.manifest.entries.filter((entry) => entry.type === 'ONTOLOGY');
  assert.equal(dbOntologyEntries.length, 1);
  assert.equal(dbOntologyEntries[0].assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(dbOntologyEntries[0].digest, frozen.compiledDigest);

  const resolved = (await admin.query(
    `SELECT id, version, content_digest, compiled_digest, lifecycle_state
       FROM asset_version WHERE id=$1 AND version=$2 AND content_digest=$3`,
    [positiveOntologyEntry.assetVersionId, positiveOntologyEntry.version, positiveOntologyEntry.digest],
  )).rows[0];
  assert.ok(resolved, 'ONTOLOGY Release entry must resolve to the immutable published version and digest');
  assert.equal(resolved.compiled_digest, positiveOntologyEntry.digest);
  assert.equal(resolved.lifecycle_state, 'PUBLISHED');

  const releaseAfter = (await admin.query(
    'SELECT status, evaluation_run_id, content_digest FROM package_release WHERE id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0];
  assert.equal(releaseAfter.status, 'APPROVED');
  assert.equal(releaseAfter.content_digest, buildArtifact.content_digest);
  const consumable = (await admin.query(
    "SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state='release.CONSUMABLE'",
  )).rows[0].n;
  assert.equal(consumable, 0);
  const compiledArtifactAsRelease = (await admin.query(
    'SELECT count(*)::int AS n FROM package_release WHERE id=$1',
    [artifactRow.artifact_id],
  )).rows[0].n;
  assert.equal(compiledArtifactAsRelease, 0, 'compiled ontology artifact id must not be a Release');

  rows.release = {
    verdict: 'PASS',
    releaseId: POSITIVE_RELEASE_ID,
    releaseStatus: releaseAfter.status,
    releaseConsumablePointers: consumable,
    manifestActiveRowId: manifestRow.id,
    manifestBodyReleaseManifestId: manifestRow.manifest.releaseManifestId,
    manifestSupersededBaseRowId: baseManifestRow.id,
    manifestStatus: issued.status,
    manifestContentDigest: positiveManifest.contentDigest,
    signature: { digestBound: true, signatureValid: true },
    ontologyEntry: {
      type: positiveOntologyEntry.type,
      ref: positiveOntologyEntry.ref,
      assetVersionId: positiveOntologyEntry.assetVersionId,
      version: positiveOntologyEntry.version,
      digest: positiveOntologyEntry.digest,
      delivery: positiveOntologyEntry.delivery,
      mandatory: positiveOntologyEntry.mandatory,
      metadataSchemaVersion: positiveOntologyEntry.metadata.schemaVersion,
      metadataContentDigest: positiveOntologyEntry.metadata.contentDigest,
      metadataSourceDigest: positiveOntologyEntry.metadata.sourceDigest,
      metadataToolRefs: positiveOntologyEntry.metadata.toolRefs,
      compiledJsonEmbedded: false,
    },
    resolvedVersion: {
      id: resolved.id,
      version: resolved.version,
      contentDigest: resolved.content_digest,
      compiledDigest: resolved.compiled_digest,
      lifecycleState: resolved.lifecycle_state,
    },
    compiledArtifactAsReleaseCount: compiledArtifactAsRelease,
    note: 'ONTOLOGY 条目带已发布精确版本与 Digest，签名验证通过。Release 停在 package_release.status=APPROVED；没有写入 release.CONSUMABLE。契约 §8.1(1) 的中间 SUPERSEDED 行可见：ACTIVE 行 id 是请求的 manifestId，签名 body 的 releaseManifestId 仍是 .base 行 id。',
  };
  console.log(`[evidence][row-8] release=${POSITIVE_RELEASE_ID} status=${releaseAfter.status} manifestActiveRow=${manifestRow.id} manifestBodyId=${manifestRow.manifest.releaseManifestId} entry=${positiveOntologyEntry.type}/${positiveOntologyEntry.assetVersionId}@${positiveOntologyEntry.version}/${positiveOntologyEntry.digest} signature=digestBound+signatureValid consumable=${consumable} compiledArtifactAsRelease=${compiledArtifactAsRelease}`);

  const summary = {
    card: 'ACX-A-TYPE-ONTOLOGY.VERIFY',
    postgresMode: boot.mode,
    postgresImage: boot.image,
    postgres: boot.version,
    postgresServerVersion: boot.version.server_version,
    postgresServerEncoding: boot.version.server_encoding,
    initdbEncoding: boot.initdbEncoding,
    migrations: boot.migrated,
    authDisabled: true,
    releaseConsumableWritten: false,
    rows,
  };
  console.log(`MATRIX_EVIDENCE ${JSON.stringify(summary)}`);
  for (const key of ['create', 'typedConfig', 'freeze', 'digest', 'dependency', 'verify', 'buildArtifact', 'release']) {
    assert.equal(rows[key].verdict, 'PASS', key);
  }
}, { timeout: 180_000 });

test('反向：编译 JSON 文件/路径/artifact id、latest、未发布精确版本不得记成 Release，且不改旧 Digest', async () => {
  reverseRows = {};
  const digestBefore = (await admin.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  const unpublishedBefore = (await admin.query(
    'SELECT content_digest, compiled_digest, lifecycle_state FROM asset_version WHERE id=$1',
    [UNPUBLISHED_VERSION_ID],
  )).rows[0];
  const positiveRowsBefore = Number((await admin.query(
    'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0].n);
  const pinned = (await admin.query(
    'SELECT evaluation_run_id, content_digest FROM package_release WHERE id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0];
  assert.ok(pinned.evaluation_run_id, 'positive release approval must have bound an evaluation run');

  async function rejectReference(releaseId, reference, expectedCode) {
    const savedAssets = (await admin.query(
      'SELECT assets, content_digest FROM role_package WHERE id=$1',
      [ROLE_PACKAGE_ID],
    )).rows[0];
    const nextAssets = { ...savedAssets.assets, ontologies: [reference] };
    await admin.query('UPDATE role_package SET assets=$2::jsonb WHERE id=$1', [ROLE_PACKAGE_ID, JSON.stringify(nextAssets)]);
    try {
      const created = await call('POST', '/api/v1/package-releases', { artifactId: ARTIFACT_ID, id: releaseId });
      assert.equal(created.status, 200, `${releaseId}: ${JSON.stringify(created.body)}`);
      await admin.query(
        "UPDATE package_release SET status='APPROVED', evaluation_run_id=$2 WHERE id=$1",
        [releaseId, pinned.evaluation_run_id],
      );
      const manifestsBefore = Number((await admin.query(
        'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
        [releaseId],
      )).rows[0].n);
      const issued = await call(
        'POST',
        `/api/v1/releases/${encodeURIComponent(releaseId)}/ontology-release-manifests`,
        {},
      );
      assert.equal(issued.status, 422, `${releaseId}: ${JSON.stringify(issued.body)}`);
      assert.equal(codeOf(issued.body), expectedCode, `${releaseId}: ${JSON.stringify(issued.body)}`);
      const manifestsAfter = Number((await admin.query(
        'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
        [releaseId],
      )).rows[0].n);
      assert.equal(manifestsBefore, 0);
      assert.equal(manifestsAfter, 0, `${releaseId} must not leave a release_manifest row`);
      return { releaseId, expectedStatus: 422, code: codeOf(issued.body), manifestRows: manifestsAfter, details: issued.body?.error?.details ?? null };
    } finally {
      await admin.query(
        'UPDATE role_package SET assets=$2::jsonb, content_digest=$3 WHERE id=$1',
        [ROLE_PACKAGE_ID, JSON.stringify(savedAssets.assets), savedAssets.content_digest],
      );
    }
  }

  reverseRows.compiledJson = await rejectReference(
    'rel.acx.ontology.verify.compiled-json',
    { compiledJson: specRow.compiled_json, digest: specRow.compiled_digest },
    'ONT_COMPILED_FILE_NOT_RELEASE',
  );
  reverseRows.compiledPath = await rejectReference(
    'rel.acx.ontology.verify.compiled-path',
    'ontology.compiled.json',
    'ONT_COMPILED_FILE_NOT_RELEASE',
  );
  reverseRows.artifact = await rejectReference(
    'rel.acx.ontology.verify.artifact-id',
    { artifactId: artifactRow.artifact_id, digest: artifactRow.digest },
    'ONT_COMPILED_FILE_NOT_RELEASE',
  );
  reverseRows.latest = await rejectReference(
    'rel.acx.ontology.verify.latest',
    { assetId: ONTOLOGY_ASSET, versionId: `${ONTOLOGY_ASSET}@latest` },
    'ONT_EXACT_DEPENDENCY_REQUIRED',
  );
  reverseRows.unpublished = await rejectReference(
    'rel.acx.ontology.verify.not-published',
    { assetId: ONTOLOGY_ASSET, versionId: UNPUBLISHED_VERSION_ID, compiledDigest: unpublishedVersion.compiledDigest },
    'ONT_MANIFEST_ENTRY_INVALID',
  );
  assert.equal(reverseRows.unpublished.details?.assetVersionId, UNPUBLISHED_VERSION_ID);
  assert.notEqual(reverseRows.unpublished.details?.lifecycleState, 'PUBLISHED');

  const digestAfter = (await admin.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [NATIVE_ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(digestAfter.content_digest, digestBefore.content_digest);
  assert.equal(digestAfter.compiled_digest, digestBefore.compiled_digest);
  assert.equal(digestAfter.content_digest, frozen.compiledDigest);
  const unpublishedAfter = (await admin.query(
    'SELECT content_digest, compiled_digest, lifecycle_state FROM asset_version WHERE id=$1',
    [UNPUBLISHED_VERSION_ID],
  )).rows[0];
  assert.equal(unpublishedAfter.content_digest, unpublishedBefore.content_digest);
  assert.equal(unpublishedAfter.compiled_digest, unpublishedBefore.compiled_digest);
  assert.equal(unpublishedAfter.lifecycle_state, unpublishedBefore.lifecycle_state);
  assert.notEqual(unpublishedAfter.lifecycle_state, 'PUBLISHED');

  const positiveRowsAfter = Number((await admin.query(
    'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0].n);
  assert.equal(positiveRowsAfter, positiveRowsBefore);
  const stillManifest = (await admin.query(
    "SELECT id, manifest, status FROM release_manifest WHERE release_id=$1 AND status='ACTIVE'",
    [POSITIVE_RELEASE_ID],
  )).rows[0];
  assert.equal(stillManifest.status, 'ACTIVE');
  assert.equal(stillManifest.id, POSITIVE_MANIFEST_ID);
  const stillEntry = stillManifest.manifest.entries.find((entry) => entry.type === 'ONTOLOGY');
  assert.equal(stillEntry.assetVersionId, NATIVE_ONTOLOGY_VERSION_ID);
  assert.equal(stillEntry.version, ONTOLOGY_VERSION);
  assert.equal(stillEntry.digest, frozen.compiledDigest);

  // 正向 RolePackage 绑定恢复后仍可读，且未留下可消费指针。
  const restoredPackage = (await admin.query(
    'SELECT assets FROM role_package WHERE id=$1',
    [ROLE_PACKAGE_ID],
  )).rows[0];
  assert.equal(restoredPackage.assets.ontologies[0].versionId, NATIVE_ONTOLOGY_VERSION_ID);
  const consumable = (await admin.query(
    "SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state='release.CONSUMABLE'",
  )).rows[0].n;
  assert.equal(consumable, 0);
  const compiledArtifactAsRelease = (await admin.query(
    'SELECT count(*)::int AS n FROM package_release WHERE id=$1',
    [artifactRow.artifact_id],
  )).rows[0].n;
  assert.equal(compiledArtifactAsRelease, 0);

  console.log(`REVERSE_EVIDENCE ${JSON.stringify({
    card: 'ACX-A-TYPE-ONTOLOGY.VERIFY',
    postgresMode: boot.mode,
    postgresImage: boot.image,
    postgres: boot.version,
    postgresServerVersion: boot.version.server_version,
    postgresServerEncoding: boot.version.server_encoding,
    reverseRows,
    digestBefore,
    digestAfter,
    unpublishedBefore,
    unpublishedAfter,
    positiveManifestActiveRowId: stillManifest.id,
    positiveManifestBodyId: stillManifest.manifest.releaseManifestId,
    positiveManifestRows: positiveRowsBefore,
    releaseConsumableWritten: false,
    compiledArtifactAsReleaseCount: compiledArtifactAsRelease,
    note: `PR #99 的编译 JSON 不是 Release 反向覆盖在本文件独立复跑；本次实际数据库为 ${boot.mode}${boot.image ? ` (${boot.image})` : ''} ${boot.version.server_version}，PR #99 原测试同批实跑并在其日志打印 server_version。`,
  })}`);
}, { timeout: 180_000 });
