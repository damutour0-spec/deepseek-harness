// ACX-A-TYPE-TOOL.VERIFY：Tool 矩阵八行 + 「mcp-server 不是可消费条目」负向（隔离库验收）。
//
// 八行：创建、类型化配置、版本冻结、Digest、依赖、验证、BuildArtifact、Release。
// 负向：`asset_type.manifest_type IS NULL` 的 `mcp-server` 不得进入 BuildArtifact 的
//   `dependency_manifest.tools`，也不得成为 ReleaseManifest 的可消费条目（两条路径都 fail-closed）。
//
// 真实性边界：
//   - 一次性 embedded PostgreSQL（实际服务端版本在测试输出 `[evidence][env]` 中给出）；
//   - 不连接生产、不执行生产迁移、不改 node-agent；
//   - 本测试不写 `release.CONSUMABLE`，也不把 `requiresApproval=false` 的内置类型写成已受控；
//     §8 审批边界与生产准入仍是 NOT ADMITTED / NOT RUN。
//   - `package_release` 只经 AUTH_DISABLED 的本地开发审批到 APPROVED（PENDING_APPROVAL → APPROVED），
//     同时复用同一份真实 artifact 评估；没有伪造 `ACTIVE` 或 `release.CONSUMABLE`。
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { registerV1 } from '../src/v1.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import {
  getActiveReleaseManifest,
  issueReleaseManifest,
  registerAssetProduction,
  verifyReleaseManifest,
} from '../src/asset-production.ts';
import { buildToolOnlyDependencyManifest } from '../src/ontology-delivery.ts';
import { buildSessionManifest, verifySessionManifest } from '../src/delivery/session-manifest.ts';
import { loadDeliverySigningConfig } from '../src/delivery/schema.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import { digestContent } from '../src/compiler.ts';
import {
  QMS_PERMISSION_REF,
  QMS_TOOL_ID,
  QMS_TOOL_NAME,
  buildQmsMcpServerV1Content,
  buildQmsToolV2Content,
} from '../src/integrations/qms-tool-adapter.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_tool_verify_test';
const USER = 'mfg';
const PASS = 'mfg';
// Windows 中文用户名/非 ASCII 路径下 initdb 会把路径字节写进 UTF8 bootstrap；
// 允许用 ASCII 数据目录覆盖（证据命令用 subst Z: 映射 governance/）。
const PG_DIR = process.env.ACX_TOOL_VERIFY_PGDATA || join(HERE, `../.pgdata-test-acx-a-tool-verify-${process.pid}`);
const TENANT = 'tenant-a';

const PROVIDER_ID = 'mcp-server-qms';
const PROVIDER_VERSION_ID = `${PROVIDER_ID}@1.0.0`;
const UNFROZEN_PROVIDER_ID = 'mcp-server-qms-unfrozen';
const TOOL_VERSION = '1.0.0';
const TOOL_VERSION_ID = `${QMS_TOOL_ID}@${TOOL_VERSION}`;
const ROLE_ID = 'role.acx.tool.verify';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const BAD_ROLE_ID = 'role.acx.tool.verify.mcp';
const BAD_ROLE_PACKAGE_ID = `${BAD_ROLE_ID}@1.0.0`;
const POSITIVE_RELEASE_ID = 'rel.acx.tool.verify';
const BAD_RELEASE_ID = 'rel.acx.tool.verify.mcp';
const ASSET_EVALUATION_ID = 'aer.acx.tool.verify';
const ARTIFACT_EVALUATION_ID = 'evr.acx.tool.verify';

const PROTECTED_COLUMNS = [
  'schema', 'deps', 'acl', 'source', 'content_digest', 'compiled_digest',
  'source_digest', 'asset_type_code', 'type_schema_version',
];

let epg;
let pool;
let client;
let app;
let pgVersion;
let toolContent;
let toolVersionBefore;
let toolsOnlyArtifact;
let positiveArtifact;
let positiveManifest;

function sha(seed) {
  return `sha256:${createHash('sha256').update(seed).digest('hex')}`;
}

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

async function applyAllMigrations() {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const migrationsModule = await import('../db/migrations.mjs');
  for (const file of migrationsModule.migrations) {
    await migrationsModule.ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

async function callJson(method, url, payload) {
  const response = await app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload, headers: { 'content-type': 'application/json' } }),
  });
  const text = response.body;
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: response.statusCode, body };
}

async function insertCapture(versionId) {
  return (await client.query('SELECT * FROM acx_tool_verify_insert_capture WHERE id=$1', [versionId])).rows[0];
}

async function currentVersionRow(versionId) {
  return (await client.query('SELECT * FROM asset_version WHERE id=$1', [versionId])).rows[0];
}

function checksByKey(evaluation) {
  return Object.fromEntries((evaluation.checks ?? []).map((check) => [check.key, check]));
}

async function evaluateAssetVersion(versionId, evaluationId, datasetVersion) {
  const evaluated = await callJson('POST', '/api/v1/asset-evaluation-runs', {
    id: evaluationId,
    assetVersionId: versionId,
    datasetVersion,
    gateVersion: 'asset-technical-gate-v1',
  });
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  return evaluated.body;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-a-tool-verify-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const port = await freePort();
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR,
    user: USER,
    password: PASS,
    port,
    persistent: false,
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await applyAllMigrations();

  const versionRow = (await client.query("SELECT current_setting('server_version') AS server_version, version() AS full_version")).rows[0];
  pgVersion = versionRow.server_version;
  console.log(`[evidence][env] PostgreSQL ${versionRow.server_version} | ${versionRow.full_version}`);

  // 隔离库证据守卫：捕获 asset_version INSERT 时的受保护列；禁止 INSERT 之后 UPDATE 这些列。
  // 这不是生产 REVOKE（GAPA-R2-02.DB-IMMUTABLE），只用于证明 Tool 冻结/评估/发布/签发路径不补写内容列。
  await client.query(`
    CREATE TABLE acx_tool_verify_insert_capture (
      id text PRIMARY KEY,
      asset_id text,
      version text,
      schema jsonb,
      deps jsonb,
      acl jsonb,
      source jsonb,
      content_digest text,
      compiled_digest text,
      source_digest text,
      asset_type_code text,
      type_schema_version text,
      lifecycle_state text
    )
  `);
  await client.query(`
    CREATE FUNCTION acx_tool_verify_capture_insert() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      INSERT INTO acx_tool_verify_insert_capture
        (id, asset_id, version, schema, deps, acl, source, content_digest, compiled_digest,
         source_digest, asset_type_code, type_schema_version, lifecycle_state)
      VALUES
        (NEW.id, NEW.asset_id, NEW.version, NEW.schema, NEW.deps, NEW.acl, NEW.source, NEW.content_digest,
         NEW.compiled_digest, NEW.source_digest, NEW.asset_type_code, NEW.type_schema_version, NEW.lifecycle_state);
      RETURN NEW;
    END;
    $fn$
  `);
  await client.query(`
    CREATE TRIGGER acx_tool_verify_capture_insert
    AFTER INSERT ON asset_version
    FOR EACH ROW EXECUTE FUNCTION acx_tool_verify_capture_insert()
  `);
  await client.query(`
    CREATE FUNCTION acx_tool_verify_forbid_protected_update() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NEW.schema IS DISTINCT FROM OLD.schema
         OR NEW.deps IS DISTINCT FROM OLD.deps
         OR NEW.acl IS DISTINCT FROM OLD.acl
         OR NEW.source IS DISTINCT FROM OLD.source
         OR NEW.content_digest IS DISTINCT FROM OLD.content_digest
         OR NEW.compiled_digest IS DISTINCT FROM OLD.compiled_digest
         OR NEW.source_digest IS DISTINCT FROM OLD.source_digest
         OR NEW.asset_type_code IS DISTINCT FROM OLD.asset_type_code
         OR NEW.type_schema_version IS DISTINCT FROM OLD.type_schema_version
      THEN
        RAISE EXCEPTION 'ACX_VERIFY_PROTECTED_COLUMN_UPDATED';
      END IF;
      RETURN NEW;
    END;
    $fn$
  `);
  await client.query(`
    CREATE TRIGGER acx_tool_verify_forbid_protected_update
    BEFORE UPDATE ON asset_version
    FOR EACH ROW EXECUTE FUNCTION acx_tool_verify_forbid_protected_update()
  `);

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerAssetProduction(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await client?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows handles may release late. */ }
});

/* ==================== Row 1：创建 ==================== */

test('Row 1 创建：Tool 资产经 canonical create 创建；asset_type 种子可查；mcp-server 不是 canonical kind', async () => {
  const types = (await client.query(
    "SELECT code, manifest_type, schema_version, delivery_channels, lifecycle_policy FROM asset_type WHERE code IN ('tool','mcp-server') ORDER BY code",
  )).rows;
  const byCode = Object.fromEntries(types.map((row) => [row.code, row]));
  assert.equal(byCode.tool.manifest_type, 'TOOL');
  assert.deepEqual(byCode.tool.delivery_channels, ['GATEWAY', 'CONNECTOR']);
  assert.equal(byCode.tool.lifecycle_policy.requiresApproval, false, 'seed policy requiresApproval=false is §8 boundary, not controlled admission');
  assert.equal(byCode['mcp-server'].manifest_type, null, 'mcp-server manifest_type is NULL; it is not a consumable release entry');
  assert.deepEqual(byCode['mcp-server'].delivery_channels, []);

  const providerAsset = await callJson('POST', '/api/v1/assets', {
    id: PROVIDER_ID, kind: 'mcp-server', canonicalKind: 'tool', name: 'QMS MCP Server', tenantId: TENANT,
  });
  assert.equal(providerAsset.status, 200, JSON.stringify(providerAsset.body));
  assert.equal(providerAsset.body.id, PROVIDER_ID);
  assert.equal(providerAsset.body.canonicalKind, 'tool', 'mcp-server is a Tool provider subtype, not a canonical kind');

  const toolAsset = await callJson('POST', '/api/v1/assets', {
    id: QMS_TOOL_ID, kind: 'tool', name: 'QMS quality records search tool', tenantId: TENANT,
  });
  assert.equal(toolAsset.status, 200, JSON.stringify(toolAsset.body));
  assert.equal(toolAsset.body.id, QMS_TOOL_ID);
  assert.equal(toolAsset.body.canonicalKind, 'tool');
  assert.equal(toolAsset.body.tenant_id, TENANT);

  const toolDefinition = (await client.query(
    'SELECT id, kind, canonical_kind, asset_type_code, status, tenant_id FROM asset_definition WHERE id=$1',
    [QMS_TOOL_ID],
  )).rows[0];
  assert.deepEqual(toolDefinition, {
    id: QMS_TOOL_ID,
    kind: 'tool',
    canonical_kind: 'tool',
    asset_type_code: null,
    status: 'draft',
    tenant_id: TENANT,
  });
  const providerDefinition = (await client.query(
    'SELECT id, kind, canonical_kind, asset_type_code, status, tenant_id FROM asset_definition WHERE id=$1',
    [PROVIDER_ID],
  )).rows[0];
  assert.equal(providerDefinition.kind, 'mcp-server');
  assert.equal(providerDefinition.canonical_kind, 'tool');
  assert.equal(providerDefinition.tenant_id, TENANT);

  // 反向：只写 kind=mcp-server 必须被 canonical kind 白名单拒绝，不得创建第二个资产定义。
  const invalidKind = await callJson('POST', '/api/v1/assets', {
    id: 'mcp-server-kind-probe', kind: 'mcp-server', name: 'mcp-server kind probe', tenantId: TENANT,
  });
  assert.equal(invalidKind.status, 422, JSON.stringify(invalidKind.body));
  assert.equal(invalidKind.body.error?.code, 'ASSET_KIND_INVALID');
  assert.equal(Number((await client.query("SELECT count(*)::int AS n FROM asset_definition WHERE id='mcp-server-kind-probe'")).rows[0].n), 0);

  console.log(`[evidence][row-1] created tool asset ${QMS_TOOL_ID} (canonical_kind=tool, tenant=${TENANT}) and provider ${PROVIDER_ID} (canonical_kind=tool, asset_type=mcp-server); asset_type tool.manifest_type=TOOL, mcp-server.manifest_type=NULL`);
});

/* ==================== Row 2：类型化配置 ==================== */

test('Row 2 类型化配置：eaagp.tool/v2 注册与真校验；字段/摘要/秘密/风险/权限契约拒绝', async () => {
  const schemaRow = (await client.query(
    "SELECT schema_version, validator_id, json_schema FROM asset_type_schema WHERE asset_type_code='tool' AND schema_version='eaagp.tool/v2'",
  )).rows[0];
  assert.ok(schemaRow, 'eaagp.tool/v2 must be seeded');
  assert.equal(schemaRow.validator_id, 'eaagp.tool-validation/v2');
  assert.equal(schemaRow.json_schema['x-p02-skeleton'], false);

  // 先冻结 mcp-server provider 版本：Tool 契约校验要求 provider.assetVersionId 已 FROZEN。
  const providerFreeze = await callJson('POST', `/api/v1/assets/${PROVIDER_ID}/versions`, {
    version: '1.0.0', schema: buildQmsMcpServerV1Content(),
  });
  assert.equal(providerFreeze.status, 200, JSON.stringify(providerFreeze.body));
  const providerRow = await currentVersionRow(PROVIDER_VERSION_ID);
  assert.equal(providerRow.asset_type_code, 'mcp-server');
  assert.equal(providerRow.type_schema_version, 'eaagp.mcp-server/v1');
  assert.equal(providerRow.lifecycle_state, 'FROZEN');
  const providerCapture = await insertCapture(PROVIDER_VERSION_ID);
  assert.equal(providerCapture.asset_type_code, 'mcp-server');
  assert.equal(providerCapture.type_schema_version, 'eaagp.mcp-server/v1');
  assert.equal(providerCapture.lifecycle_state, 'FROZEN');

  toolContent = buildQmsToolV2Content({ providerAssetId: PROVIDER_ID, providerAssetVersionId: PROVIDER_VERSION_ID });
  const valid = await callJson('POST', '/api/v1/asset-types/tool/validate', {
    schemaVersion: 'eaagp.tool/v2', assetId: QMS_TOOL_ID, content: toolContent,
  });
  assert.equal(valid.status, 200, JSON.stringify(valid.body));
  assert.equal(valid.body.valid, true);
  assert.equal(valid.body.skeleton, false);
  assert.equal(valid.body.validatorId, 'eaagp.tool-validation/v2');
  assert.equal(valid.body.inputDigest, digestContent(toolContent.schema.inputSchema));
  assert.equal(valid.body.outputDigest, digestContent(toolContent.schema.outputSchema));
  assert.equal(valid.body.permissionRef, QMS_PERMISSION_REF);
  assert.deepEqual(valid.body.pdp, { action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}` });

  const validateInvalid = async (content, expectedDomainCode, pattern) => {
    const response = await callJson('POST', '/api/v1/asset-types/tool/validate', {
      schemaVersion: 'eaagp.tool/v2', assetId: QMS_TOOL_ID, content,
    });
    assert.equal(response.status, 422, JSON.stringify(response.body));
    assert.equal(response.body.error?.code, 'ASSET_TYPE_CONTENT_INVALID');
    assert.equal(response.body.error?.details?.domainCode, expectedDomainCode);
    if (pattern) assert.match(JSON.stringify(response.body.error.details), pattern);
  };

  // 输入/输出 schema digest 不可自报。
  const tamperedDigest = structuredClone(toolContent);
  tamperedDigest.schema.inputDigest = sha('tampered-input');
  await validateInvalid(tamperedDigest, 'TOOL_SCHEMA_DIGEST_MISMATCH');

  // 秘密原文禁止进入 Tool 内容（只能引用 secretRef）。
  const secretContent = structuredClone(toolContent);
  secretContent.security.password = 'p@ssw0rd';
  await validateInvalid(secretContent, 'TOOL_SECRET_MATERIAL_FORBIDDEN');

  // permissionRef 必须是 <namespace>.tool.invoke 形态。
  const badPermission = structuredClone(toolContent);
  badPermission.security.permissionRef = 'QMS TOOL';
  await validateInvalid(badPermission, 'TOOL_PERMISSION_REF_INVALID');

  // 风险参数：WRITE/ADMIN 必须显式 requiresApproval=true。
  const writeWithoutApproval = structuredClone(toolContent);
  writeWithoutApproval.security.riskClass = 'WRITE';
  await validateInvalid(writeWithoutApproval, 'ASSET_TYPE_CONTENT_INVALID', /requiresApproval=true/);

  // 名称必须与 runtimeToolName 一致。
  const badName = structuredClone(toolContent);
  badName.runtimeToolName = 'qms.search_quality_record';
  await validateInvalid(badName, 'TOOL_NAME_MISMATCH');

  // 以上拒绝都不落版本行（没有半成品）。
  assert.equal(Number((await client.query('SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1', [QMS_TOOL_ID])).rows[0].n), 0);

  console.log(`[evidence][row-2] eaagp.tool/v2 seeded (validator=eaagp.tool-validation/v2, skeleton=false); valid content accepted with inputDigest/outputDigest/PDP; 5 invalid contract forms rejected with no asset_version rows`);
});

/* ==================== Row 3：版本冻结 ==================== */

test('Row 3 版本冻结：POST /assets/:id/versions 同一条 INSERT 写齐受保护列与 FROZEN；重复/非精确版本拒绝', async () => {
  const frozen = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
    version: TOOL_VERSION, schema: toolContent,
  });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));

  const row = await currentVersionRow(TOOL_VERSION_ID);
  assert.equal(row.asset_id, QMS_TOOL_ID);
  assert.equal(row.version, TOOL_VERSION);
  assert.equal(row.lifecycle_state, 'FROZEN');
  assert.equal(row.asset_type_code, 'tool');
  assert.equal(row.type_schema_version, 'eaagp.tool/v2');
  assert.equal(row.eval_status, 'unevaluated');
  assert.equal(row.source_digest, null);
  assert.equal(row.content_digest, digestContent({ schema: toolContent, deps: [], acl: {}, source: {} }));
  assert.equal(row.compiled_digest, digestContent(toolContent));

  // INSERT 捕获：受保护列与 FROZEN 在版本 INSERT 当时就已写齐，不靠 INSERT 之后补 UPDATE。
  const capture = await insertCapture(TOOL_VERSION_ID);
  assert.ok(capture, 'asset_version INSERT must be captured');
  for (const column of [...PROTECTED_COLUMNS, 'lifecycle_state', 'asset_id', 'version']) {
    assert.deepEqual(row[column], capture[column], `${column} must match the INSERT-time value`);
  }
  assert.equal(capture.lifecycle_state, 'FROZEN');

  const definition = (await client.query(
    'SELECT asset_type_code, current_version, status FROM asset_definition WHERE id=$1',
    [QMS_TOOL_ID],
  )).rows[0];
  assert.equal(definition.asset_type_code, 'tool');
  assert.equal(definition.current_version, TOOL_VERSION);
  assert.equal(definition.status, 'draft');

  // 不可重写同一版本。
  const duplicate = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
    version: TOOL_VERSION, schema: toolContent,
  });
  assert.equal(duplicate.status, 409, JSON.stringify(duplicate.body));
  assert.equal(duplicate.body.error?.code, 'ASSET_VERSION_ALREADY_EXISTS');

  // 非精确版本标签拒绝。
  const mutableLabel = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
    version: 'latest', schema: toolContent,
  });
  assert.equal(mutableLabel.status, 400, JSON.stringify(mutableLabel.body));
  assert.equal(mutableLabel.body.error?.code, 'IMMUTABLE_VERSION_REQUIRED');
  assert.equal(Number((await client.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1 AND version='latest'", [QMS_TOOL_ID])).rows[0].n), 0);

  toolVersionBefore = {
    id: row.id,
    content_digest: row.content_digest,
    compiled_digest: row.compiled_digest,
    lifecycle_state: row.lifecycle_state,
  };
  console.log(`[evidence][row-3] frozen ${TOOL_VERSION_ID}: asset_type_code=${row.asset_type_code}, type_schema_version=${row.type_schema_version}, lifecycle_state=INSERT:${capture.lifecycle_state}, content_digest=${row.content_digest}, compiled_digest=${row.compiled_digest}`);
});

/* ==================== Row 4：Digest ==================== */

test('Row 4 Digest：envelope digest 与 Tool 契约 digest 可复算；AssetVersion 内容列不可 UPDATE', async () => {
  assert.match(toolVersionBefore.content_digest, /^sha256:[0-9a-f]{64}$/);
  assert.match(toolVersionBefore.compiled_digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(
    toolVersionBefore.content_digest,
    digestContent({ schema: toolContent, deps: [], acl: {}, source: {} }),
    'content_digest uses the frozen envelope formula',
  );
  assert.equal(
    toolVersionBefore.compiled_digest,
    digestContent(toolContent),
    'compiled_digest is the eaagp.tool/v2 contract content digest',
  );

  const view = await callJson('GET', `/api/v1/tool-assets/${QMS_TOOL_ID}/versions/${TOOL_VERSION}`);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.body.assetVersionId, TOOL_VERSION_ID);
  assert.equal(view.body.assetVersionContentDigest, toolVersionBefore.content_digest);
  assert.equal(view.body.toolContractDigest, toolVersionBefore.compiled_digest);
  assert.equal(view.body.inputDigest, digestContent(toolContent.schema.inputSchema));
  assert.equal(view.body.outputDigest, digestContent(toolContent.schema.outputSchema));
  assert.equal(view.body.lifecycleState, 'FROZEN');
  assert.deepEqual(view.body.pdp, { action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}` });

  // 反向：隔离库守卫禁止 UPDATE 受保护内容列；尝试改写 Digest 必须失败且旧值不变。
  await assert.rejects(
    client.query('UPDATE asset_version SET content_digest=$2 WHERE id=$1', [TOOL_VERSION_ID, sha('mutation-probe')]),
    (error) => /ACX_VERIFY_PROTECTED_COLUMN_UPDATED/.test(String(error?.message ?? '')),
  );
  const afterAttempt = await currentVersionRow(TOOL_VERSION_ID);
  assert.equal(afterAttempt.content_digest, toolVersionBefore.content_digest);
  assert.equal(afterAttempt.compiled_digest, toolVersionBefore.compiled_digest);
  const capture = await insertCapture(TOOL_VERSION_ID);
  assert.equal(capture.content_digest, afterAttempt.content_digest);
  assert.equal(capture.compiled_digest, afterAttempt.compiled_digest);

  console.log(`[evidence][row-4] content_digest=${toolVersionBefore.content_digest} (envelope), compiled_digest=${toolVersionBefore.compiled_digest} (tool contract); protected UPDATE rejected; view digest/PDP consistent`);
});

/* ==================== Row 5：依赖 ==================== */

test('Row 5 依赖：Tool→MCP Server provider 精确版本被校验；RolePackage 拒绝未评估/未发布版本', async () => {
  const row = await currentVersionRow(TOOL_VERSION_ID);
  assert.deepEqual(row.schema.provider, {
    assetId: PROVIDER_ID,
    assetVersionId: PROVIDER_VERSION_ID,
    mcpServerName: 'qms',
  });
  const provider = (await client.query(
    `SELECT av.id, av.lifecycle_state, av.content_digest, ad.asset_type_code, ad.canonical_kind, at.manifest_type
       FROM asset_version av
       JOIN asset_definition ad ON ad.id=av.asset_id
       LEFT JOIN asset_type at ON at.code=ad.asset_type_code
      WHERE av.id=$1`,
    [PROVIDER_VERSION_ID],
  )).rows[0];
  assert.equal(provider.lifecycle_state, 'FROZEN');
  assert.equal(provider.asset_type_code, 'mcp-server');
  assert.equal(provider.canonical_kind, 'tool');
  assert.equal(provider.manifest_type, null);

  // 依赖闭合：provider 版本不存在/未冻结时 Tool 冻结必须拒绝，且不落版本行。
  const unfrozenAsset = await callJson('POST', '/api/v1/assets', {
    id: UNFROZEN_PROVIDER_ID, kind: 'mcp-server', canonicalKind: 'tool', name: 'Unfrozen MCP provider', tenantId: TENANT,
  });
  assert.equal(unfrozenAsset.status, 200, JSON.stringify(unfrozenAsset.body));
  const danglingProvider = structuredClone(toolContent);
  danglingProvider.provider.assetId = UNFROZEN_PROVIDER_ID;
  danglingProvider.provider.assetVersionId = `${UNFROZEN_PROVIDER_ID}@1.0.0`;
  const danglingFreeze = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
    version: '1.0.1', schema: danglingProvider,
  });
  assert.equal(danglingFreeze.status, 409, JSON.stringify(danglingFreeze.body));
  assert.equal(danglingFreeze.body.error?.code, 'TOOL_PROVIDER_VERSION_NOT_FOUND');
  assert.equal(Number((await client.query("SELECT count(*)::int AS n FROM asset_version WHERE id=$1", [`${QMS_TOOL_ID}@1.0.1`])).rows[0].n), 0);

  // RolePackage 只接受已评估、已发布的精确 AssetVersion；未评估/未发布的 Tool 版本不得被依赖。
  const role = await callJson('POST', '/api/v1/roles', {
    id: ROLE_ID, name: 'ACX Tool Verify Role', tenantId: TENANT,
  });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const tooEarly = await callJson('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.tool.verify', toolDeny: [] },
    assets: { tools: [{ versionId: TOOL_VERSION_ID }] },
  });
  assert.equal(tooEarly.status, 409, JSON.stringify(tooEarly.body));
  assert.equal(tooEarly.body.error?.code, 'ASSET_VERSION_NOT_PUBLISHED');
  assert.equal(Number((await client.query('SELECT count(*)::int AS n FROM role_package WHERE id=$1', [ROLE_PACKAGE_ID])).rows[0].n), 0);

  console.log(`[evidence][row-5] tool provider pinned to ${PROVIDER_VERSION_ID} (asset_type=mcp-server, manifest_type=NULL, lifecycle=FROZEN); missing/unfrozen provider rejected TOOL_PROVIDER_VERSION_NOT_FOUND; RolePackage dependency on unpublished tool rejected 409 ASSET_VERSION_NOT_PUBLISHED`);
});

/* ==================== Row 6：验证 ==================== */

test('Row 6 验证：Tool evaluator 种子、真实 asset evaluation 与 publish 门禁', async () => {
  const evaluators = (await client.query(
    "SELECT evaluator_id, evaluator_version, status FROM asset_type_evaluator WHERE asset_type_code='tool' ORDER BY evaluator_id",
  )).rows;
  const evaluatorIds = new Map(evaluators.map((row) => [row.evaluator_id, row]));
  for (const expected of [
    'tool.input-output-schema',
    'tool.secret-scan',
    'tool.risk-param-constraints',
    'tool.permission-ref',
  ]) {
    assert.ok(evaluatorIds.has(expected), `${expected} evaluator must be seeded for tool`);
    assert.equal(evaluatorIds.get(expected).status, 'active');
  }

  // 没有 passed + 同 digest 的评估，publish 必须失败关闭。
  const publishBeforeEvaluation = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions/${TOOL_VERSION}/publish`);
  assert.equal(publishBeforeEvaluation.status, 409, JSON.stringify(publishBeforeEvaluation.body));
  assert.equal(publishBeforeEvaluation.body.error?.code, 'ASSET_EVALUATION_REQUIRED');
  assert.equal((await currentVersionRow(TOOL_VERSION_ID)).lifecycle_state, 'FROZEN');

  const evaluation = await evaluateAssetVersion(TOOL_VERSION_ID, ASSET_EVALUATION_ID, 'ds.acx.tool.verify');
  assert.equal(evaluation.status, 'passed');
  assert.equal(evaluation.content_digest, toolVersionBefore.content_digest);
  const checks = checksByKey(evaluation);
  assert.equal(checks.contentDigest?.passed, true);
  assert.equal(checks.contentDigest?.evidence, toolVersionBefore.content_digest);
  assert.equal(checks.plaintextSecretScan?.passed, true);
  assert.equal(checks.dependencyClosure?.passed, true);
  assert.deepEqual(checks.dependencyClosure?.missing, []);
  assert.equal((await currentVersionRow(TOOL_VERSION_ID)).eval_status, 'passed');

  const published = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions/${TOOL_VERSION}/publish`);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const publishedRow = await currentVersionRow(TOOL_VERSION_ID);
  assert.equal(publishedRow.eval_status, 'passed');
  assert.equal(publishedRow.lifecycle_state, 'PUBLISHED');
  const definition = (await client.query(
    'SELECT status, current_version FROM asset_definition WHERE id=$1', [QMS_TOOL_ID],
  )).rows[0];
  assert.equal(definition.status, 'active');
  assert.equal(definition.current_version, TOOL_VERSION);
  assert.equal(definition.status, 'active');

  console.log(`[evidence][row-6] seeded evaluators active: ${evaluators.map((row) => row.evaluator_id).join(',')}; publish before evaluation rejected 409 ASSET_EVALUATION_REQUIRED; evaluation ${ASSET_EVALUATION_ID} passed (contentDigest/plaintextSecretScan/dependencyClosure); published lifecycle_state=${publishedRow.lifecycle_state}, definition.status=${definition.status}`);
});

/* ==================== Row 7：BuildArtifact ==================== */

test('Row 7 BuildArtifact：tools-only 与通用构建产物固定 Tool 精确版本与 Digest', async () => {
  const rolePackage = await callJson('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.tool.verify', toolDeny: [] },
    assets: { tools: [{ versionId: TOOL_VERSION_ID }] },
  });
  assert.equal(rolePackage.status, 200, JSON.stringify(rolePackage.body));
  assert.equal(rolePackage.body.id, ROLE_PACKAGE_ID);
  assert.deepEqual(rolePackage.body.assets.tools, [{ versionId: TOOL_VERSION_ID }]);
  const bound = (await client.query(
    `SELECT rpa.usage_type, rpa.asset_version_id, av.asset_type_code, av.version, av.content_digest
       FROM role_package_assets rpa JOIN asset_version av ON av.id=rpa.asset_version_id
      WHERE rpa.role_package_id=$1 ORDER BY rpa.usage_type, rpa.asset_version_id`,
    [ROLE_PACKAGE_ID],
  )).rows;
  assert.deepEqual(bound, [{
    usage_type: 'tools',
    asset_version_id: TOOL_VERSION_ID,
    asset_type_code: 'tool',
    version: TOOL_VERSION,
    content_digest: toolVersionBefore.content_digest,
  }]);

  const expectedTool = {
    assetId: QMS_TOOL_ID,
    assetVersionId: TOOL_VERSION_ID,
    version: TOOL_VERSION,
    digest: toolVersionBefore.content_digest,
    executionMode: 'gateway',
    runtimeToolName: QMS_TOOL_NAME,
    permissionRef: QMS_PERMISSION_REF,
    namespace: 'qms',
    protocol: 'MCP',
  };

  const build = await callJson('POST', '/api/v1/tool-build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  const manifest = build.body.dependencyManifest;
  assert.equal(manifest.schemaVersion, 'eaagp.tool-dependency-manifest/v1');
  assert.equal(manifest.rolePackageId, ROLE_PACKAGE_ID);
  assert.equal(manifest.tools.length, 1);
  assert.deepEqual(manifest.tools[0], expectedTool);
  assert.equal(manifest.closureDigest, digestContent({ tools: manifest.tools }));
  assert.equal(build.body.toolCount, 1);
  toolsOnlyArtifact = build.body.artifact;
  assert.equal(toolsOnlyArtifact.content_digest, build.body.contentDigest);
  assert.equal(build.body.contentDigest, digestContent({
    schemaVersion: 'eaagp.tool-build-artifact/v1',
    patch: toolsOnlyArtifact.dependency_manifest.patch,
    tools: manifest.tools,
    closureDigest: manifest.closureDigest,
  }));

  const stored = (await client.query('SELECT * FROM build_artifact WHERE id=$1', [toolsOnlyArtifact.id])).rows[0];
  assert.ok(stored);
  assert.equal(stored.role_package_id, ROLE_PACKAGE_ID);
  assert.equal(stored.content_digest, build.body.contentDigest);
  assert.deepEqual(stored.dependency_manifest.tools, [expectedTool]);
  assert.equal(stored.dependency_manifest.closureDigest, manifest.closureDigest);
  assert.equal(stored.dependency_manifest.schemaVersion, 'eaagp.tool-dependency-manifest/v1');
  assert.equal(
    stored.content_digest,
    digestContent({
      schemaVersion: 'eaagp.tool-build-artifact/v1',
      patch: stored.dependency_manifest.patch,
      tools: stored.dependency_manifest.tools,
      closureDigest: stored.dependency_manifest.closureDigest,
    }),
  );

  // 通用 BuildArtifact（P1-C2 tools 闭包）：固定同一 Tool 精确版本与 Digest，并可用于真实 artifact 评估。
  const general = await callJson('POST', '/api/v1/build-artifacts', {
    id: 'ba.acx.tool.verify.general', rolePackageId: ROLE_PACKAGE_ID,
  });
  assert.equal(general.status, 200, JSON.stringify(general.body));
  assert.equal(general.body.id, 'ba.acx.tool.verify.general');
  assert.equal(general.body.dependency_manifest.tools.length, 1);
  // P1-C2 通用构建闭包形状固定 6 个字段（tool-only 入口额外带 permissionRef/namespace/protocol）。
  assert.deepEqual(general.body.dependency_manifest.tools[0], {
    assetId: QMS_TOOL_ID,
    assetVersionId: TOOL_VERSION_ID,
    version: TOOL_VERSION,
    digest: toolVersionBefore.content_digest,
    executionMode: 'gateway',
    runtimeToolName: QMS_TOOL_NAME,
  });
  assert.equal(general.body.dependency_manifest.tools.some((tool) => tool.assetId === PROVIDER_ID || tool.assetVersionId === PROVIDER_VERSION_ID), false);
  assert.equal(general.body.content_digest, digestContent({
    patch: general.body.dependency_manifest.patch,
    profileBundleRefs: general.body.profile_bundle_refs,
    compilerVersion: general.body.compiler_version,
    runtimeVersion: general.body.runtime_version,
  }));
  positiveArtifact = general.body;

  const toolsOnlyGapProbe = await callJson('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.tool.verify.toolsonly.gap',
    artifactId: toolsOnlyArtifact.id,
    datasetVersion: 'ds.acx.tool.verify.toolsonly',
    gateVersion: 'artifact-technical-gate-v1',
  });
  console.log('[evidence][row-7][gap-probe]', JSON.stringify({
    http: toolsOnlyGapProbe.status,
    status: toolsOnlyGapProbe.body?.status ?? null,
    failedChecks: (toolsOnlyGapProbe.body?.checks ?? []).filter((c) => !c.passed).map((c) => ({ key: c.key, passed: c.passed })),
    checks: (toolsOnlyGapProbe.body?.checks ?? []).map((c) => ({ key: c.key, passed: c.passed })),
    error: toolsOnlyGapProbe.body?.error ?? null,
  }));

  console.log(`[evidence][row-7] tool-build-artifact ${toolsOnlyArtifact.id} content_digest=${stored.content_digest}; general build-artifact ${positiveArtifact.id} content_digest=${positiveArtifact.content_digest}; both dependency_manifest.tools[0]=${JSON.stringify(stored.dependency_manifest.tools[0])}`);
  console.log('[evidence][row-7][gap] tools-only artifact uses eaagp.tool-build-artifact/v1 digest (ADR-0020 §负面), not the generic compileDshPackage digest; the real evaluation/Release path below therefore uses the canonical /api/v1/build-artifacts artifact. This card does not claim tools-only artifact technical-evaluation PASS.');
});

/* ==================== Row 8：Release ==================== */

test('Row 8 Release：真实 artifact 评估 + APPROVED 签发 ReleaseManifest TOOL Entry（version+digest）；SessionManifest 消费同一版本与 Digest', async () => {
  const artifactId = positiveArtifact.id;
  const artifactDigest = positiveArtifact.content_digest;

  const release = await callJson('POST', '/api/v1/package-releases', {
    id: POSITIVE_RELEASE_ID, artifactId,
  });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  assert.equal(release.body.status, 'PENDING_APPROVAL');
  assert.equal(release.body.content_digest, artifactDigest);

  const artifactEvaluation = await callJson('POST', '/api/v1/evaluation-runs', {
    id: ARTIFACT_EVALUATION_ID,
    artifactId,
    datasetVersion: 'ds.acx.tool.verify.artifact',
    gateVersion: 'artifact-technical-gate-v1',
  });
  assert.equal(artifactEvaluation.status, 200, JSON.stringify(artifactEvaluation.body));
  const artifactEval = artifactEvaluation.body;
  assert.equal(artifactEval.status, 'passed');
  assert.equal(artifactEval.content_digest, artifactDigest);
  const checks = checksByKey(artifactEval);
  assert.equal(checks.reproducibleBuild?.passed, true);
  assert.equal(checks.reproducibleBuild?.evidence, artifactDigest);
  assert.equal(checks.dependencyManifest?.passed, true);
  assert.equal(checks.plaintextSecretScan?.passed, true);
  assert.equal(checks.assetEvaluationClosure?.passed, true);
  assert.equal(checks.assetEvaluationClosure?.referencedTotal, 1);
  assert.equal(artifactEval.closureDigest, digestContent(artifactEval.closure));
  const closureAsset = artifactEval.closure.assets[0];
  assert.equal(closureAsset.assetVersionId, TOOL_VERSION_ID);
  assert.equal(closureAsset.version, TOOL_VERSION);
  assert.equal(closureAsset.contentDigest, toolVersionBefore.content_digest);
  assert.equal(closureAsset.evaluationStatus, 'passed');
  assert.equal(closureAsset.evaluationId, ASSET_EVALUATION_ID);

  // 本地开发审批（AUTH_DISABLED）：PENDING_APPROVAL → APPROVED，固定 evaluation_run_id 与签名；不写 release.CONSUMABLE。
  const approved = await callJson('POST', `/api/v1/package-releases/${POSITIVE_RELEASE_ID}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, 'APPROVED');
  assert.equal(approved.body.evaluation_run_id, ARTIFACT_EVALUATION_ID);
  assert.ok(typeof approved.body.signature === 'string' && approved.body.signature.length > 0);
  assert.equal(approved.body.approved_by, 'dev');

  const issued = await callJson('POST', `/api/v1/releases/${POSITIVE_RELEASE_ID}/release-manifests`, {
    manifestId: 'rmf.acx.tool.verify',
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  positiveManifest = issued.body.manifest;
  assert.equal(issued.body.status, 'ACTIVE');
  assert.equal(positiveManifest.schemaVersion, 'eaagp.release-manifest/v2');
  assert.equal(positiveManifest.releaseId, POSITIVE_RELEASE_ID);
  assert.equal(positiveManifest.rolePackageId, ROLE_PACKAGE_ID);
  assert.equal(positiveManifest.artifactId, artifactId);
  assert.equal(positiveManifest.artifactDigest, artifactDigest);
  assert.equal(positiveManifest.releaseContentDigest, artifactDigest);
  assert.equal(positiveManifest.evaluationRunId, ARTIFACT_EVALUATION_ID);

  const toolEntries = positiveManifest.entries.filter((entry) => entry.type === 'TOOL');
  assert.equal(toolEntries.length, 1);
  const toolEntry = toolEntries[0];
  assert.equal(toolEntry.ref, QMS_TOOL_ID);
  assert.equal(toolEntry.assetVersionId, TOOL_VERSION_ID);
  assert.equal(toolEntry.version, TOOL_VERSION);
  assert.equal(toolEntry.digest, toolVersionBefore.content_digest);
  assert.equal(toolEntry.metadata.schemaDigest, toolEntry.digest);
  assert.equal(toolEntry.metadata.runtimeToolName, QMS_TOOL_NAME);
  assert.equal(toolEntry.metadata.executionMode, 'gateway');
  assert.equal(toolEntry.metadata.riskClass, 'READ');
  assert.equal(toolEntry.metadata.namespace, 'qms');
  assert.equal(toolEntry.delivery, 'GATEWAY');
  assert.equal(toolEntry.mandatory, true);
  assert.equal(positiveManifest.entries.some((entry) => entry.ref === PROVIDER_ID || entry.assetVersionId === PROVIDER_VERSION_ID), false, 'mcp-server must not appear as a manifest entry');

  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(positiveManifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );

  // 只读回读与 DB 事实一致。
  const active = await getActiveReleaseManifest(pool, POSITIVE_RELEASE_ID);
  const activeToolEntry = active.manifest.entries.find((entry) => entry.type === 'TOOL');
  assert.equal(active.manifest.releaseManifestId, positiveManifest.releaseManifestId);
  assert.equal(activeToolEntry.version, TOOL_VERSION);
  assert.equal(activeToolEntry.digest, toolVersionBefore.content_digest);
  const fetched = await callJson('GET', `/api/v1/releases/${POSITIVE_RELEASE_ID}/release-manifest`);
  assert.equal(fetched.status, 200, JSON.stringify(fetched.body));
  assert.equal(fetched.body.manifest.entries.find((entry) => entry.type === 'TOOL').digest, toolVersionBefore.content_digest);

  const releaseManifestRow = (await client.query(
    'SELECT id, status, content_digest, entries, manifest FROM release_manifest WHERE release_id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0];
  assert.equal(releaseManifestRow.id, positiveManifest.releaseManifestId);
  assert.equal(releaseManifestRow.status, 'ACTIVE');
  assert.equal(releaseManifestRow.content_digest, issued.body.contentDigest);
  assert.equal(releaseManifestRow.entries.find((entry) => entry.type === 'TOOL').digest, toolVersionBefore.content_digest);

  // Release 签发不触碰 AssetVersion：Digest 保持冻结时的值，受保护列仍等于 INSERT 捕获。
  const finalRow = await currentVersionRow(TOOL_VERSION_ID);
  const capture = await insertCapture(TOOL_VERSION_ID);
  assert.equal(finalRow.content_digest, toolVersionBefore.content_digest);
  assert.equal(finalRow.compiled_digest, toolVersionBefore.compiled_digest);
  for (const column of PROTECTED_COLUMNS) {
    assert.deepEqual(finalRow[column], capture[column], `${column} must remain identical to INSERT-time value after Release issuance`);
  }

  // 签名消费清单（SessionManifest）沿用同一 TOOL version + digest；不是 release.CONSUMABLE。
  const signing = loadDeliverySigningConfig('session-manifest', process.env);
  const leaseSigning = loadDeliverySigningConfig('session-lease', process.env);
  const built = buildSessionManifest({
    principal: { userId: 'u.acx.tool.verify', orgPositionIds: ['pos.acx.tool.verify'] },
    grant: {
      grantId: 'grant.acx.tool.verify',
      tenantId: TENANT,
      status: 'ACTIVE',
      subject: { userId: 'u.acx.tool.verify' },
      releaseId: POSITIVE_RELEASE_ID,
      releaseContentDigest: artifactDigest,
      allowedCapabilities: { skills: [], tools: [`${QMS_TOOL_ID}@${TOOL_VERSION}`], contexts: [], dataScopes: ['qms.quality.read'] },
      revision: 1,
    },
    resource: {
      resourceId: 'dshres.acx.tool.verify',
      tenantId: TENANT,
      status: 'REGISTERED',
      attestationDigest: sha('attestation.acx.tool.verify'),
      attestationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      runtimeVersion: '0.2.1',
    },
    releaseManifest: positiveManifest,
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    policyVersion: 'pol.acx.tool.verify',
    sessionId: 'ses.acx.tool.verify',
    sessionManifestId: 'sman.acx.tool.verify',
    nodeCapabilities: [],
    signing,
    leaseSigning,
  });
  const sessionToolEntry = built.manifest.entries.find((entry) => entry.type === 'TOOL');
  assert.ok(sessionToolEntry);
  assert.equal(sessionToolEntry.ref, QMS_TOOL_ID);
  assert.equal(sessionToolEntry.version, TOOL_VERSION);
  assert.equal(sessionToolEntry.digest, toolVersionBefore.content_digest);
  assert.deepEqual(built.manifest.authorization.allowedCapabilities.tools, [`${QMS_TOOL_ID}@${TOOL_VERSION}`]);
  assert.equal(built.manifest.entries.some((entry) => entry.ref === PROVIDER_ID || entry.assetVersionId === PROVIDER_VERSION_ID), false);
  assert.equal(verifySessionManifest(built.manifest, {
    trustedKeys: [{ keyId: signing.keyId, publicKey: signing.publicKey }],
    expectedResourceId: 'dshres.acx.tool.verify',
    expectedTenantId: TENANT,
  }).ok, true);

  assert.equal(Number((await client.query('SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1', [POSITIVE_RELEASE_ID])).rows[0].n), 1);
  console.log(`[evidence][row-8] release ${POSITIVE_RELEASE_ID} status=APPROVED -> ReleaseManifest ${positiveManifest.releaseManifestId} ACTIVE; TOOL entry assetVersionId=${toolEntry.assetVersionId} version=${toolEntry.version} digest=${toolEntry.digest}; signatureValid=true; SessionManifest TOOL entry matches; no release.CONSUMABLE written`);
});

/* ==================== 负向：mcp-server 不是可消费条目 ==================== */

test('反向：mcp-server（manifest_type NULL）不得进入 BuildArtifact 或 ReleaseManifest 可消费条目', async () => {
  const typeRow = (await client.query(
    "SELECT code, manifest_type FROM asset_type WHERE code='mcp-server'",
  )).rows[0];
  assert.equal(typeRow.manifest_type, null);

  // 先把 mcp-server provider 版本评估并发布，证明拒绝来自 manifest_type 规则而不是生命周期未就绪。
  const providerEvaluation = await evaluateAssetVersion(
    PROVIDER_VERSION_ID,
    'aer.acx.tool.verify.mcp',
    'ds.acx.tool.verify.mcp',
  );
  assert.equal(providerEvaluation.status, 'passed');
  const providerPublished = await callJson('POST', `/api/v1/assets/${PROVIDER_ID}/versions/1.0.0/publish`);
  assert.equal(providerPublished.status, 200, JSON.stringify(providerPublished.body));
  const providerRow = await currentVersionRow(PROVIDER_VERSION_ID);
  assert.equal(providerRow.lifecycle_state, 'PUBLISHED');
  assert.equal(providerRow.asset_type_code, 'mcp-server');
  assert.equal(providerRow.eval_status, 'passed');

  // RolePackage（tools 引用 mcp-server）本身可以存在（历史/坏绑定），但构建与签发必须 fail-closed。
  const badRole = await callJson('POST', '/api/v1/roles', {
    id: BAD_ROLE_ID, name: 'ACX Tool Verify MCP Rejection', tenantId: TENANT,
  });
  assert.equal(badRole.status, 200, JSON.stringify(badRole.body));
  const badRolePackage = await callJson('POST', `/api/v1/roles/${BAD_ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.tool.verify.mcp', toolDeny: [] },
    assets: { tools: [{ versionId: PROVIDER_VERSION_ID }] },
  });
  assert.equal(badRolePackage.status, 200, JSON.stringify(badRolePackage.body));
  const badBinding = (await client.query(
    `SELECT rpa.usage_type, av.asset_type_code, at.manifest_type
       FROM role_package_assets rpa
       JOIN asset_version av ON av.id=rpa.asset_version_id
       JOIN asset_type at ON at.code=av.asset_type_code
      WHERE rpa.role_package_id=$1 AND rpa.asset_version_id=$2`,
    [BAD_ROLE_PACKAGE_ID, PROVIDER_VERSION_ID],
  )).rows[0];
  assert.deepEqual(badBinding, { usage_type: 'tools', asset_type_code: 'mcp-server', manifest_type: null });

  const buildCountBefore = Number((await client.query('SELECT count(*)::int AS n FROM build_artifact')).rows[0].n);
  await assert.rejects(
    buildToolOnlyDependencyManifest(pool, BAD_ROLE_PACKAGE_ID),
    (error) => error.status === 422 && error.code === 'ONT_DEPENDENCY_INVALID',
  );
  const toolBuild = await callJson('POST', '/api/v1/tool-build-artifacts', { rolePackageId: BAD_ROLE_PACKAGE_ID });
  assert.equal(toolBuild.status, 422, JSON.stringify(toolBuild.body));
  assert.equal(toolBuild.body.error?.code, 'ONT_DEPENDENCY_INVALID');
  const generalBuild = await callJson('POST', '/api/v1/build-artifacts', { rolePackageId: BAD_ROLE_PACKAGE_ID });
  assert.equal(generalBuild.status, 422, JSON.stringify(generalBuild.body));
  const generalBuildCode = generalBuild.body.error?.code ?? null;
  // 通用构建入口先跑 compileDshPackage；mcp-server 内容没有 runtimeToolName，因此先命中
  // TOOL_RUNTIME_BINDING_REQUIRED，尚未走到 tools 闭包的 ONT_DEPENDENCY_INVALID。
  assert.equal(
    generalBuildCode,
    'TOOL_RUNTIME_BINDING_REQUIRED',
    `general build must fail closed on mcp-server Tool binding: ${JSON.stringify(generalBuild.body)}`,
  );
  const buildCountAfter = Number((await client.query('SELECT count(*)::int AS n FROM build_artifact')).rows[0].n);
  assert.equal(buildCountAfter, buildCountBefore, 'rejected mcp-server builds must not create build_artifact rows');

  // 即使把 mcp-server 直接写进既有正例岗位包的 role_package_assets(usage_type='tools')，
  // ReleaseManifest 也必须 fail-closed，且不落 release_manifest 行。
  const secondRelease = await callJson('POST', '/api/v1/package-releases', {
    id: BAD_RELEASE_ID, artifactId: positiveArtifact.id,
  });
  assert.equal(secondRelease.status, 200, JSON.stringify(secondRelease.body));
  const secondApprove = await callJson('POST', `/api/v1/package-releases/${BAD_RELEASE_ID}/approve`);
  assert.equal(secondApprove.status, 200, JSON.stringify(secondApprove.body));
  assert.equal(secondApprove.body.status, 'APPROVED');

  const positiveManifestBefore = Number((await client.query(
    'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0].n);
  await client.query(
    "INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ($1,$2,'tools')",
    [ROLE_PACKAGE_ID, PROVIDER_VERSION_ID],
  );
  try {
    const badIssue = await callJson('POST', `/api/v1/releases/${BAD_RELEASE_ID}/release-manifests`, {
      manifestId: 'rmf.acx.tool.verify.mcp',
    });
    assert.equal(badIssue.status, 422, JSON.stringify(badIssue.body));
    assert.equal(badIssue.body.error?.code, 'MF_ENTRY_TYPE_UNSUPPORTED');

    const directError = await issueReleaseManifest(pool, { releaseId: BAD_RELEASE_ID, createdBy: 'dev' })
      .then(() => null, (error) => error);
    assert.ok(directError, 'issueReleaseManifest must fail closed on mcp-server binding');
    assert.equal(directError.status, 422);
    assert.equal(directError.code, 'MF_ENTRY_TYPE_UNSUPPORTED');
    assert.equal(directError.details?.assetVersionId, PROVIDER_VERSION_ID);
    assert.equal(directError.details?.manifestType, null);
    assert.equal(directError.details?.assetTypeCode, 'mcp-server');

    assert.equal(Number((await client.query(
      'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
      [BAD_RELEASE_ID],
    )).rows[0].n), 0, 'failed closed issuance must not leave a release_manifest row');
    assert.equal(Number((await client.query(
      'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
      [POSITIVE_RELEASE_ID],
    )).rows[0].n), positiveManifestBefore, 'existing consumable release must not gain rows from rejected issuance');

    const positiveEntries = (await client.query(
      'SELECT entries FROM release_manifest WHERE release_id=$1',
      [POSITIVE_RELEASE_ID],
    )).rows[0].entries;
    assert.equal(positiveEntries.some((entry) => entry.ref === PROVIDER_ID || entry.assetVersionId === PROVIDER_VERSION_ID), false);
    assert.equal(positiveEntries.some((entry) => entry.type === 'TOOL' && entry.assetVersionId !== TOOL_VERSION_ID), false);

    const storedArtifact = (await client.query(
      'SELECT dependency_manifest FROM build_artifact WHERE id=$1', [positiveArtifact.id],
    )).rows[0];
    assert.equal(storedArtifact.dependency_manifest.tools.some((tool) => tool.assetId === PROVIDER_ID || tool.assetVersionId === PROVIDER_VERSION_ID), false);
  } finally {
    await client.query(
      'DELETE FROM role_package_assets WHERE role_package_id=$1 AND asset_version_id=$2 AND usage_type=$3',
      [ROLE_PACKAGE_ID, PROVIDER_VERSION_ID, 'tools'],
    );
  }

  console.log(`[evidence][negative] mcp-server (manifest_type=NULL, lifecycle=PUBLISHED) rejected: buildToolOnlyDependencyManifest=422 ONT_DEPENDENCY_INVALID; POST /api/v1/tool-build-artifacts=422 ONT_DEPENDENCY_INVALID; POST /api/v1/build-artifacts=422 ${generalBuildCode} (compileDshPackage runs before tools closure; mcp-server content has no runtimeToolName); POST /api/v1/releases/${BAD_RELEASE_ID}/release-manifests=422 MF_ENTRY_TYPE_UNSUPPORTED(details.manifestType=null, assetTypeCode=mcp-server); build_artifact and release_manifest row counts unchanged`);
});
