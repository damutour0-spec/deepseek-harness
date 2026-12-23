// EAAGP-PHASE2-P1 / P1-2：Tool 资产统一治理链路（v58 类型注册 + Tool v2 + mock 全链 + tool_invocations）。
//
// 覆盖：
//   1) v58 expand-only 迁移：context/mcp-server 类型、四个 schema 版本、P0 骨架只读、
//      knowledge.manifest_type KB→KNOWLEDGE、可重入、tool_invocations 新列；
//   2) Tool v2 内容模型：freeze 前校验（digest/provider/name/permissionRef/secret）、freeze 后类型投影、
//      精确版本引用与 digest 复算；
//   3) mock 全链：RolePackage（tools 精确版本）→ BuildArtifact(dependency_manifest.tools)
//      → ReleaseManifest(TOOL Entry) → SessionManifest(TOOL Entry) → QMS MCP mock 运行时
//      → PDP 工具门（qms.tool.invoke / qms-tool:...）→ authorization_decisions + tool_invocations；
//   4) 权限负向：无 Grant、无 permissionRef、跨租户、PDP 显式 DENY、Manifest 无 TOOL Entry → DENY；
//   5) ERP 兼容映射：erp.tool.invoke + erp-tool:<name> 逐字不变；qms 不串台；
//   6) KB/MEMORY 新产物门 `MF_LEGACY_ENTRY_TYPE_FORBIDDEN`（P1-2 提供可执行断言，接线属 P1-5）。
//
// 真实性边界：Adapter 为 mock（fixture），不是真实 QMS 验收；DO-6/D6 未决，真实 QMS NOT RUN。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import Fastify from 'fastify';

import { registerV1 } from '../src/v1.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { digestContent } from '../src/compiler.ts';
import { issueReleaseManifest } from '../src/asset-production.ts';
import { buildSessionManifest, verifySessionManifest, assertNoLegacyEntryTypes } from '../src/delivery/session-manifest.ts';
import { loadDeliverySigningConfig } from '../src/delivery/schema.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import { erpToolResource } from '../src/integrations/erp-decisions.ts';
import {
  QMS_PERMISSION_REF,
  QMS_TOOL_ID,
  QMS_TOOL_NAME,
  buildQmsMcpServerV1Content,
  buildQmsToolV2Content,
  createMockQmsAdapter,
  createQmsAdapterFromEnv,
  normalizeQmsQuery,
  QmsAdapterError,
} from '../src/integrations/qms-tool-adapter.ts';
import { createQmsMcpServer } from '../src/integrations/qms-mcp-server.ts';
import {
  TOOL_ERROR_CODES,
  loadToolRuntimeBinding,
  toolPdpBinding,
  validateToolContentShape,
} from '../src/tools/tool-contract.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p1_tool_asset_v2_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p1-tool-asset-${process.pid}`);
const MIGRATION = 'migration-v58-p1-asset-types.sql';
const TENANT = 'tenant-a';
const PROVIDER_ID = 'mcp-server-qms';
const PROVIDER_VERSION_ID = `${PROVIDER_ID}@1.0.0`;
const TOOL_VERSION_ID = `${QMS_TOOL_ID}@1.0.0`;
const SESSION_ID = 'ses.qms.1';
const SESSION_MANIFEST_ID = 'sman.qms.1';
const TASK_RUN_ID = 'run.qms.1';

let epg;
let pool;
let client;
let app;
let toolContent;
let releaseManifest;
let sessionManifest;
let appContext;

function sha(seed) {
  return `sha256:${createHash('sha256').update(seed).digest('hex')}`;
}



async function applyFile(file) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
  const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
  for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
}

async function counts() {
  const one = async (sql) => (await client.query(sql)).rows[0].n;
  return {
    types: await one('SELECT count(*)::int AS n FROM asset_type'),
    schemas: await one('SELECT count(*)::int AS n FROM asset_type_schema'),
    evaluators: await one('SELECT count(*)::int AS n FROM asset_type_evaluator'),
    adapters: await one('SELECT count(*)::int AS n FROM asset_type_adapter'),
    invocations: await one('SELECT count(*)::int AS n FROM tool_invocations'),
  };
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

function toolCallResult(rpc) {
  return rpc?.result ?? { isError: true, structuredContent: { error: rpc?.error } };
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'p1-tool-asset-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  let port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  const { migrations } = await import('../db/migrations.mjs');
  assert.ok(migrations.includes(MIGRATION), `${MIGRATION} must be registered in db/migrations.mjs`);
  assert.equal(migrations.indexOf(MIGRATION), migrations.lastIndexOf(MIGRATION), `${MIGRATION} must be registered exactly once`);
  for (const file of migrations) await applyFile(file);

  // 运行时/任务夹具：tool_invocations.task_run_id 是 P0 NOT NULL 外键，必须有真实 task_run。
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ('node-qms-1','QMS node','${TENANT}','registered')`);
  await client.query(`INSERT INTO runtime_instance (id, node_id, runtime_type, runtime_version, status)
    VALUES ('dsh.qms.1','node-qms-1','dsh','0.2.1','running')`);
  await client.query(`INSERT INTO task_run (id, runtime_instance_id, status, session_id)
    VALUES ('${TASK_RUN_ID}','dsh.qms.1','running','${SESSION_ID}')`);
  // PDP 策略：qms-operator 允许 qms 工具门；qms-blocked 显式 deny（deny 优先）。
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('qms-operator','qms-tool:*','${QMS_PERMISSION_REF}',NULL,'allow'),
    ('qms-blocked','qms-tool:*','${QMS_PERMISSION_REF}',NULL,'deny')`);
  // GAPC-P0-05：工具门每次读取权威 `market_grant` 行；该夹具的 SessionManifest 钉住 grant.qms.1。
  await client.query(
    `INSERT INTO market_grant
       (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, revision_no, revision_digest,
        role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest,
        environment_constraints, requested_by, purpose, idempotency_key, create_request_digest, approval_id, approval_payload_hash,
        effective_at, expires_at, revocation_epoch, revision)
     VALUES ('grant.qms.1',$1,'ACTIVE','ORG_POSITION','{"userId":"u.qms","orgPositionIds":["pos.qms"]}'::jsonb,$2,
        'lst.qms.1','1',$2,'rpkg.qms',$2,'rel.qms.p116',$2,$3::jsonb,$2,'{}'::jsonb,'{"userId":"u.qms"}'::jsonb,
        'p1 tool asset fixture','grant.qms.1-fixture',$2,'grant.qms.1-approval',$2,
        now() - interval '1 hour', now() + interval '1 hour', 1, 1)`,
    [
      TENANT,
      `sha256:${'a'.repeat(64)}`,
      JSON.stringify({
        skills: [],
        tools: [{ toolId: QMS_TOOL_ID, version: '1.0.0', schemaDigest: null, executionMode: 'GATEWAY' }],
        contexts: [],
        dataScopes: ['qms.quality.read'],
      }),
    ],
  );

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await client?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

/* ==================== 1. v58 迁移 / 类型注册 ==================== */

test('v58 迁移：context/mcp-server 类型 + 四类 schema 版本 + P0 骨架只读 + KB→KNOWLEDGE', async () => {
  const types = (await client.query('SELECT code, display_name, schema_version, manifest_type, delivery_channels FROM asset_type ORDER BY code')).rows;
  const byCode = Object.fromEntries(types.map((row) => [row.code, row]));
  assert.equal(byCode.context.display_name, 'Context Provider');
  assert.equal(byCode.context.schema_version, 'eaagp.context/v1');
  assert.equal(byCode.context.manifest_type, 'CONTEXT');
  assert.deepEqual(byCode.context.delivery_channels, ['REFERENCE']);
  assert.equal(byCode['mcp-server'].schema_version, 'eaagp.mcp-server/v1');
  assert.equal(byCode['mcp-server'].manifest_type, null);
  assert.deepEqual(byCode['mcp-server'].delivery_channels, []);
  assert.equal(byCode.knowledge.manifest_type, 'KNOWLEDGE', 'KB is a read-only legacy alias after v58');
  // P0 骨架行只读保留（v58 不覆盖 v53）。
  assert.equal(byCode.tool.schema_version, 'eaagp.tool/v1');
  assert.equal(byCode.knowledge.schema_version, 'eaagp.knowledge/v1');

  const schemas = (await client.query(
    "SELECT asset_type_code, schema_version, validator_id, json_schema FROM asset_type_schema WHERE schema_version IN ('eaagp.tool/v2','eaagp.knowledge/v2','eaagp.context/v1','eaagp.mcp-server/v1') ORDER BY schema_version",
  )).rows;
  assert.equal(schemas.length, 4);
  const exec = (schemaVersion) => schemas.find((row) => row.schema_version === schemaVersion);
  assert.equal(exec('eaagp.tool/v2').validator_id, 'eaagp.tool-validation/v2');
  assert.equal(exec('eaagp.knowledge/v2').validator_id, 'eaagp.knowledge-validation/v2');
  assert.equal(exec('eaagp.context/v1').validator_id, 'eaagp.context-validation/v1');
  assert.equal(exec('eaagp.mcp-server/v1').validator_id, 'eaagp.mcp-server-validation/v1');
  assert.equal(exec('eaagp.tool/v2').json_schema['x-p02-skeleton'], false);
  // P0 v1 骨架仍是原样（只读）。
  const v1Tool = (await client.query("SELECT json_schema FROM asset_type_schema WHERE asset_type_code='tool' AND schema_version='eaagp.tool/v1'")).rows[0];
  assert.equal(v1Tool.json_schema['x-p02-skeleton'], true);
  assert.ok(v1Tool.json_schema.required.includes('runtimeToolName'));

  const evaluators = (await client.query("SELECT asset_type_code, evaluator_id FROM asset_type_evaluator WHERE evaluator_id IN ('tool.permission-ref','knowledge.digest','knowledge.index-binding','context.provider-contract','mcp-server.transport') ORDER BY evaluator_id")).rows;
  assert.equal(evaluators.length, 5);
  const adapterIds = (await client.query("SELECT asset_type_code, adapter_id FROM asset_type_adapter WHERE adapter_id IN ('knowledge-reference','context-reference') ORDER BY adapter_id")).rows;
  assert.deepEqual(adapterIds.map((row) => row.adapter_id), ['context-reference', 'knowledge-reference']);

  const columns = (await client.query("SELECT column_name FROM information_schema.columns WHERE table_name='tool_invocations'")).rows.map((row) => row.column_name);
  for (const column of ['tenant_id', 'session_id', 'session_manifest_id', 'tool_asset_id', 'runtime_tool_name',
    'tool_content_digest', 'tool_contract_digest', 'request_id', 'result_status', 'result_digest', 'result_json', 'occurred_at']) {
    assert.ok(columns.includes(column), `tool_invocations.${column} must be added by v58`);
  }
});

test('v58 迁移可重入：重复应用两次不重复种子、不覆盖 P0 行、KB 不复活', async () => {
  const before = await counts();
  await applyFile(MIGRATION);
  await applyFile(MIGRATION);
  const after = await counts();
  assert.deepEqual(after, before);
  const knowledge = (await client.query("SELECT manifest_type FROM asset_type WHERE code='knowledge'")).rows[0];
  assert.equal(knowledge.manifest_type, 'KNOWLEDGE');
  assert.equal((await client.query("SELECT count(*)::int AS n FROM asset_type_schema WHERE schema_version='eaagp.tool/v2'")).rows[0].n, 1);
});

/* ==================== 2. Tool v2 内容模型 / freeze / 精确引用 ==================== */

test('MCP Server / Tool 资产：freeze 前契约校验 + freeze 后类型投影 + digest 复算', async () => {
  // 夹具口径（Owner 已接受 M0，AC-M0-DECISION-2026-12-10：
  // `mcp-server` 是相邻资产类型 / Tool 的展示与提供者子类型，不是独立 canonical kind，
  // manifest_type 为空、不是可消费 Release 条目）。因此创建 Definition 时 canonicalKind 必须是合法
  // `tool`；MCP Server 语义由 `eaagp.mcp-server/v1` 内容承载，freeze 后由类型投影写入
  // asset_version.asset_type_code / asset_definition.asset_type_code = 'mcp-server'，
  // 而 canonical_kind 仍是 tool（不新增 canonical kind、不登记可消费 Entry）。
  const providerAsset = await callJson('POST', '/api/v1/assets', {
    id: PROVIDER_ID, kind: 'mcp-server', canonicalKind: 'tool', name: 'QMS MCP Server', tenantId: TENANT,
  });
  assert.equal(providerAsset.status, 200, JSON.stringify(providerAsset.body));
  assert.equal(providerAsset.body.canonicalKind, 'tool');

  // fail-closed 守卫（锁定 B 裁定）：只用 kind=mcp-server 创建必须被 422 拒绝，
  // 防止后续以“把 mcp-server 补进 CANONICAL_ASSET_KINDS”的方式修绿夹具或放宽契约。
  const invalidKind = await callJson('POST', '/api/v1/assets', {
    id: 'mcp-server-kind-probe', kind: 'mcp-server', name: 'mcp-server kind probe', tenantId: TENANT,
  });
  assert.equal(invalidKind.status, 422, JSON.stringify(invalidKind.body));
  assert.equal(invalidKind.body.error?.code, 'ASSET_KIND_INVALID', 'mcp-server must stay outside CANONICAL_ASSET_KINDS');

  const providerFreeze = await callJson('POST', `/api/v1/assets/${PROVIDER_ID}/versions`, {
    version: '1.0.0', schema: buildQmsMcpServerV1Content(),
  });
  assert.equal(providerFreeze.status, 200, JSON.stringify(providerFreeze.body));
  const providerRow = (await client.query(`SELECT asset_type_code, type_schema_version, lifecycle_state, compiled_digest FROM asset_version WHERE id='${PROVIDER_VERSION_ID}'`)).rows[0];
  assert.equal(providerRow.asset_type_code, 'mcp-server');
  assert.equal(providerRow.type_schema_version, 'eaagp.mcp-server/v1');
  assert.equal(providerRow.lifecycle_state, 'FROZEN', 'freeze observer must project mcp-server type + FROZEN');
  // canonical kind 不被 MCP Server 子类型投影改写：mcp-server 不是 canonical asset kind。
  const providerDefinition = (await client.query(`SELECT canonical_kind, asset_type_code FROM asset_definition WHERE id='${PROVIDER_ID}'`)).rows[0];
  assert.equal(providerDefinition.canonical_kind, 'tool', 'mcp-server is a Tool subtype, not a canonical asset kind');
  assert.equal(providerDefinition.asset_type_code, 'mcp-server', 'mcp-server subtype is projected from eaagp.mcp-server/v1 content');

  const toolAsset = await callJson('POST', '/api/v1/assets', {
    id: QMS_TOOL_ID, kind: 'tool', name: 'QMS quality records search tool', tenantId: TENANT,
  });
  assert.equal(toolAsset.status, 200, JSON.stringify(toolAsset.body));
  toolContent = buildQmsToolV2Content();

  // 负向：篡改 inputDigest → TOOL_SCHEMA_DIGEST_MISMATCH（409；不落版本）。
  const tampered = JSON.parse(JSON.stringify(toolContent));
  tampered.schema.inputDigest = sha('tampered');
  const tamperedFreeze = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, { version: '1.0.0', schema: tampered });
  assert.equal(tamperedFreeze.status, 409);
  assert.equal(tamperedFreeze.body.error.code, TOOL_ERROR_CODES.TOOL_SCHEMA_DIGEST_MISMATCH);

  // 负向：provider 版本不存在/未冻结 → TOOL_PROVIDER_VERSION_NOT_FOUND。
  const missingProvider = JSON.parse(JSON.stringify(toolContent));
  missingProvider.provider.assetVersionId = `${PROVIDER_ID}@9.9.9`;
  const missingFreeze = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, { version: '1.0.0', schema: missingProvider });
  assert.equal(missingFreeze.status, 409);
  assert.equal(missingFreeze.body.error.code, TOOL_ERROR_CODES.TOOL_PROVIDER_VERSION_NOT_FOUND);

  // 负向：name ≠ runtimeToolName → TOOL_NAME_MISMATCH。
  const badName = JSON.parse(JSON.stringify(toolContent));
  badName.runtimeToolName = 'qms.search_quality_record';
  assert.equal((await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, { version: '1.0.0', schema: badName })).body.error.code, TOOL_ERROR_CODES.TOOL_NAME_MISMATCH);

  // 负向：permissionRef 非法 → TOOL_PERMISSION_REF_INVALID。
  const badPermission = JSON.parse(JSON.stringify(toolContent));
  badPermission.security.permissionRef = 'QMS TOOL';
  assert.equal((await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, { version: '1.0.0', schema: badPermission })).body.error.code, TOOL_ERROR_CODES.TOOL_PERMISSION_REF_INVALID);

  // 负向：内容含 secret 原文 → TOOL_SECRET_MATERIAL_FORBIDDEN。
  const badSecret = JSON.parse(JSON.stringify(toolContent));
  badSecret.security.password = 'p@ssw0rd';
  assert.equal((await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, { version: '1.0.0', schema: badSecret })).body.error.code, TOOL_ERROR_CODES.TOOL_SECRET_MATERIAL_FORBIDDEN);

  // 负向：schema.id ≠ asset_definition.id → TOOL_ASSET_ID_MISMATCH。
  const badId = JSON.parse(JSON.stringify(toolContent));
  badId.id = 'tool.qms.other';
  assert.equal((await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, { version: '1.0.0', schema: badId })).body.error.code, TOOL_ERROR_CODES.TOOL_ASSET_ID_MISMATCH);

  // 负向版本均未落库（没有半成品）。
  assert.equal((await client.query(`SELECT count(*)::int AS n FROM asset_version WHERE asset_id='${QMS_TOOL_ID}'`)).rows[0].n, 0);

  // 正向 freeze。
  const freeze = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, { version: '1.0.0', schema: toolContent });
  assert.equal(freeze.status, 200, JSON.stringify(freeze.body));
  const row = (await client.query(`SELECT * FROM asset_version WHERE id='${TOOL_VERSION_ID}'`)).rows[0];
  // P0 freeze 信封 digest（兼容口径）：digestContent({schema,deps,acl,source})。
  assert.equal(row.content_digest, digestContent({ schema: toolContent, deps: [], acl: {}, source: {} }));
  // P1-2 契约内容 digest（整个 eaagp.tool/v2 JSON）落在类型投影列（不改写权威 content_digest）。
  assert.equal(row.compiled_digest, digestContent(toolContent));
  assert.equal(row.asset_type_code, 'tool');
  assert.equal(row.type_schema_version, 'eaagp.tool/v2');
  assert.equal(row.lifecycle_state, 'FROZEN');
  assert.equal((await client.query(`SELECT asset_type_code FROM asset_definition WHERE id='${QMS_TOOL_ID}'`)).rows[0].asset_type_code, 'tool');

  // 只读视图：input/output digest 可复算 + PDP 映射。
  const view = await callJson('GET', `/api/v1/tool-assets/${QMS_TOOL_ID}/versions/1.0.0`);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.body.inputDigest, digestContent(toolContent.schema.inputSchema));
  assert.equal(view.body.outputDigest, digestContent(toolContent.schema.outputSchema));
  assert.equal(view.body.toolContractDigest, digestContent(toolContent));
  assert.deepEqual(view.body.pdp, { action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}` });

  // 重复 freeze 同版本 → P0 既有冲突码（不改语义）。
  const duplicate = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, { version: '1.0.0', schema: toolContent });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'ASSET_VERSION_ALREADY_EXISTS');

  // 发布路径复用既有 v1 路由：同 digest 的技术评估 + passed。
  await client.query(`INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, finished_at)
    VALUES ('aer.qms.1','${TENANT}','${TOOL_VERSION_ID}','${row.content_digest}','ds.qms.1','asset-technical-gate-v1','passed',now())`);
  await client.query(`UPDATE asset_version SET eval_status='passed' WHERE id='${TOOL_VERSION_ID}'`);
  const publish = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions/1.0.0/publish`);
  assert.equal(publish.status, 200, JSON.stringify(publish.body));
  const definition = (await client.query(`SELECT status, current_version FROM asset_definition WHERE id='${QMS_TOOL_ID}'`)).rows[0];
  assert.equal(definition.status, 'active');
  assert.equal(definition.current_version, '1.0.0');
});

test('asset-types/:code/validate：Tool v2 / MCP Server v1 走真校验（skeleton=false）', async () => {
  const valid = await callJson('POST', '/api/v1/asset-types/tool/validate', {
    schemaVersion: 'eaagp.tool/v2', assetId: QMS_TOOL_ID, content: toolContent,
  });
  assert.equal(valid.status, 200, JSON.stringify(valid.body));
  assert.equal(valid.body.valid, true);
  assert.equal(valid.body.skeleton, false);
  assert.equal(valid.body.validatorId, 'eaagp.tool-validation/v2');
  assert.equal(valid.body.inputDigest, digestContent(toolContent.schema.inputSchema));
  assert.equal(valid.body.pdp.action, QMS_PERMISSION_REF);

  const tampered = JSON.parse(JSON.stringify(toolContent));
  tampered.schema.outputDigest = sha('bad');
  const invalid = await callJson('POST', '/api/v1/asset-types/tool/validate', {
    schemaVersion: 'eaagp.tool/v2', assetId: QMS_TOOL_ID, content: tampered,
  });
  assert.equal(invalid.status, 422);
  assert.equal(invalid.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
  assert.equal(invalid.body.error.details.domainCode, TOOL_ERROR_CODES.TOOL_SCHEMA_DIGEST_MISMATCH);

  const serverValid = await callJson('POST', '/api/v1/asset-types/mcp-server/validate', {
    schemaVersion: 'eaagp.mcp-server/v1', content: buildQmsMcpServerV1Content(),
  });
  assert.equal(serverValid.status, 200, JSON.stringify(serverValid.body));
  assert.equal(serverValid.body.skeleton, false);
  assert.equal(serverValid.body.serverName, 'qms');
});

/* ==================== 3. mock 全链：RP → BuildArtifact → ReleaseManifest → SessionManifest ==================== */

test('mock 全链：RolePackage 精确版本 → BuildArtifact dependency_manifest.tools → ReleaseManifest/SessionManifest TOOL Entry', async () => {
  const role = await callJson('POST', '/api/v1/roles', { id: 'role.qms.1', name: 'QMS Operator', tenantId: TENANT });
  assert.equal(role.status, 200, JSON.stringify(role.body));

  const rp = await callJson('POST', '/api/v1/roles/role.qms.1/packages', {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.qms.1', toolDeny: [] },
    assets: { tools: [{ versionId: TOOL_VERSION_ID }] },
  });
  assert.equal(rp.status, 200, JSON.stringify(rp.body));

  const build = await callJson('POST', '/api/v1/tool-build-artifacts', { rolePackageId: 'role.qms.1@1.0.0' });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  const dependencyManifest = build.body.dependencyManifest;
  assert.equal(dependencyManifest.schemaVersion, 'eaagp.tool-dependency-manifest/v1');
  assert.equal(dependencyManifest.tools.length, 1);
  assert.deepEqual(dependencyManifest.tools[0], {
    assetId: QMS_TOOL_ID,
    assetVersionId: TOOL_VERSION_ID,
    version: '1.0.0',
    digest: (await client.query(`SELECT content_digest FROM asset_version WHERE id='${TOOL_VERSION_ID}'`)).rows[0].content_digest,
    executionMode: 'gateway',
    runtimeToolName: QMS_TOOL_NAME,
    permissionRef: QMS_PERMISSION_REF,
    namespace: 'qms',
    protocol: 'MCP',
  });
  assert.match(dependencyManifest.closureDigest, /^sha256:[0-9a-f]{64}$/);
  const storedArtifact = (await client.query(`SELECT dependency_manifest FROM build_artifact WHERE id='${build.body.artifact.id}'`)).rows[0];
  assert.equal(storedArtifact.dependency_manifest.tools.length, 1);
  console.log('[evidence] dependency_manifest.tools =', JSON.stringify(storedArtifact.dependency_manifest.tools));

  const release = await callJson('POST', '/api/v1/package-releases', { artifactId: build.body.artifact.id });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  const artifactDigest = build.body.artifact.content_digest;
  // 夹具：把发布推进到 ACTIVE 并固定一条同 digest 的通过评估（真实审批链属 P1-6/P1-9）。
  await client.query(`UPDATE package_release SET status='ACTIVE' WHERE id='${release.body.id}'`);
  await client.query(`INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
    VALUES ('evr.qms.1','${TENANT}','${build.body.artifact.id}','${artifactDigest}','ds.qms.1','artifact-technical-gate-v1','passed',now(),'${release.body.id}','${artifactDigest}')`);
  await client.query(`UPDATE package_release SET evaluation_run_id='evr.qms.1' WHERE id='${release.body.id}'`);

  const issued = await issueReleaseManifest(pool, { releaseId: release.body.id, createdBy: 'dev' });
  releaseManifest = issued.manifest;
  const toolEntry = releaseManifest.entries.find((entry) => entry.type === 'TOOL');
  assert.ok(toolEntry, 'ReleaseManifest must carry a TOOL entry');
  assert.equal(toolEntry.ref, QMS_TOOL_ID);
  assert.equal(toolEntry.assetVersionId, TOOL_VERSION_ID);
  assert.equal(toolEntry.version, '1.0.0');
  assert.equal(toolEntry.delivery, 'GATEWAY');
  assert.equal(toolEntry.mandatory, true);
  assert.equal(toolEntry.metadata.runtimeToolName, QMS_TOOL_NAME);
  assert.equal(toolEntry.metadata.executionMode, 'gateway');
  assert.equal(toolEntry.metadata.riskClass, 'READ');
  assert.equal(toolEntry.metadata.namespace, 'qms');
  assert.equal(toolEntry.metadata.schemaDigest, (await client.query(`SELECT content_digest FROM asset_version WHERE id='${TOOL_VERSION_ID}'`)).rows[0].content_digest);
  console.log('[evidence] ReleaseManifest TOOL entry =', JSON.stringify(toolEntry));

  // SessionManifest：Grant 只授予该工具的精确版本；Entry 与 ReleaseManifest 一致且签名覆盖。
  const signing = loadDeliverySigningConfig('session-manifest', process.env);
  const leaseSigning = loadDeliverySigningConfig('session-lease', process.env);
  const releaseConfig = loadReleaseSigningConfig(process.env);
  const grant = {
    grantId: 'grant.qms.1', tenantId: TENANT, status: 'ACTIVE', subject: { userId: 'u.qms' },
    releaseId: release.body.id, releaseContentDigest: artifactDigest,
    allowedCapabilities: { skills: [], tools: [`${QMS_TOOL_ID}@1.0.0`], contexts: [], dataScopes: ['qms.quality.read'] },
    revision: 1,
  };
  const built = buildSessionManifest({
    principal: { userId: 'u.qms', orgPositionIds: ['pos.qms'] },
    grant,
    resource: {
      resourceId: 'dshres.qms.1', tenantId: TENANT, status: 'REGISTERED',
      attestationDigest: sha('attestation.qms.1'), attestationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      runtimeVersion: '0.2.1',
    },
    releaseManifest,
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    policyVersion: 'pol.qms.1',
    sessionId: SESSION_ID,
    sessionManifestId: SESSION_MANIFEST_ID,
    nodeCapabilities: [],
    signing,
    leaseSigning,
  });
  sessionManifest = built.manifest;
  const sessionToolEntry = sessionManifest.entries.find((entry) => entry.type === 'TOOL');
  assert.ok(sessionToolEntry);
  assert.equal(sessionToolEntry.ref, QMS_TOOL_ID);
  assert.equal(sessionToolEntry.version, '1.0.0');
  assert.deepEqual(sessionManifest.authorization.allowedCapabilities.tools, [`${QMS_TOOL_ID}@1.0.0`]);
  assert.deepEqual(sessionManifest.authorization.allowedCapabilities.dataScopes, ['qms.quality.read']);
  assert.deepEqual(sessionManifest.authorization.toolExecutionModes, ['GATEWAY']);
  assert.equal(verifySessionManifest(sessionManifest, {
    trustedKeys: [{ keyId: signing.keyId, publicKey: signing.publicKey }],
    expectedResourceId: 'dshres.qms.1',
    expectedTenantId: TENANT,
  }).ok, true);
  console.log('[evidence] SessionManifest TOOL entry =', JSON.stringify(sessionToolEntry));
  appContext = { sessionId: SESSION_ID, sessionManifestId: SESSION_MANIFEST_ID, taskRunId: TASK_RUN_ID };
});

/* ==================== 4. QMS MCP mock 运行时 + PDP + tool_invocations ==================== */

test('QMS mock 运行时：tools/list 可见 + tools/call 经 PDP 放行 + authorization_decisions + tool_invocations 落行', async () => {
  const binding = await loadToolRuntimeBinding(pool, TOOL_VERSION_ID);
  assert.equal(binding.assetId, QMS_TOOL_ID);
  assert.equal(binding.tenantId, TENANT);
  assert.equal(binding.contentDigest, (await client.query(`SELECT content_digest FROM asset_version WHERE id='${TOOL_VERSION_ID}'`)).rows[0].content_digest);
  assert.equal(binding.contractDigest, digestContent(toolContent));
  assert.equal(binding.lifecycleState, 'PUBLISHED', 'published tool remains consumable by runtime');
  assert.ok(['FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED'].includes(binding.lifecycleState));

  const adapter = createMockQmsAdapter();
  const server = createQmsMcpServer({ db: pool, binding, adapter });
  const listed = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {
    actor: { subjectId: 'u.qms', tenantId: TENANT, kind: 'human', roles: ['qms-operator'] }, requestId: 'list-1',
  });
  assert.equal(listed.result.tools.length, 1);
  assert.equal(listed.result.tools[0].name, QMS_TOOL_NAME);
  assert.equal(listed.result.tools[0]._meta.permissionRef, QMS_PERMISSION_REF);
  assert.equal(listed.result.tools[0]._meta.namespace, 'qms');

  const requestId = 'qms-req-allow-1';
  const rpc = await server.handle({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: QMS_TOOL_NAME, arguments: { productCode: 'P-QMS-1001' } },
  }, {
    actor: { subjectId: 'u.qms', tenantId: TENANT, kind: 'human', roles: ['qms-operator'] },
    requestId,
    session: {
      ...appContext,
      sessionManifest,
      grantedTools: [`${QMS_TOOL_ID}@1.0.0`],
      grantedDataScopes: ['qms.quality.read'],
    },
  });
  const result = toolCallResult(rpc);
  assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
  assert.equal(result.structuredContent.adapterMode, 'mock');
  assert.equal(result.structuredContent.fixture, 'qms-quality-records');
  assert.equal(result.structuredContent.items.length, 2);
  assert.equal(adapter.calls, 1);

  const decision = (await client.query(
    `SELECT * FROM authorization_decisions WHERE request_id='${requestId}' AND action='${QMS_PERMISSION_REF}'`,
  )).rows[0];
  assert.ok(decision, 'tool gate decision must be persisted');
  assert.equal(decision.decision, 'PERMIT');
  assert.equal(decision.reason, 'EXPLICIT_ALLOW');
  assert.equal(decision.resource, `qms-tool:${QMS_TOOL_NAME}`);
  assert.equal(decision.tenant_id, TENANT);
  assert.equal(decision.subject, 'u.qms');
  assert.equal(decision.subject_kind, 'human');
  assert.equal(decision.environment.source, 'p1.tool.mcp');
  assert.equal(decision.environment.pdpDecisionId, result.structuredContent.decisionId);

  const invocation = (await client.query(`SELECT * FROM tool_invocations WHERE request_id='${requestId}'`)).rows[0];
  assert.ok(invocation, 'MCP tool call must write tool_invocations');
  assert.equal(invocation.tenant_id, TENANT);
  assert.equal(invocation.session_id, SESSION_ID);
  assert.equal(invocation.task_run_id, TASK_RUN_ID);
  assert.equal(invocation.tool_asset_id, QMS_TOOL_ID);
  assert.equal(invocation.tool_version_id, TOOL_VERSION_ID);
  assert.equal(invocation.runtime_tool_name, QMS_TOOL_NAME);
  assert.equal(invocation.status, 'SUCCEEDED');
  assert.equal(invocation.result_status, 'SUCCEEDED');
  assert.equal(invocation.authz_decision_id, decision.id);
  assert.equal(invocation.tool_content_digest, binding.contentDigest);
  assert.equal(invocation.tool_contract_digest, binding.contractDigest);
  assert.equal(invocation.result_digest, digestContent(invocation.result_json));
  assert.equal(invocation.result_digest, result.structuredContent.resultDigest);
  assert.match(invocation.id, /^tinv_[0-9a-f]{32}$/);
  console.log('[evidence] tool_invocations row =', JSON.stringify({
    id: invocation.id, tenant_id: invocation.tenant_id, session_id: invocation.session_id,
    task_run_id: invocation.task_run_id, tool_asset_id: invocation.tool_asset_id,
    tool_version_id: invocation.tool_version_id, runtime_tool_name: invocation.runtime_tool_name,
    authz_decision_id: invocation.authz_decision_id, status: invocation.status,
    tool_content_digest: invocation.tool_content_digest, result_digest: invocation.result_digest,
    result_status: invocation.result_status,
  }));

  // 同一 requestId 重放：决策与调用均按内容寻址 id 去重（不重复记账）。
  const replay = await server.handle({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: QMS_TOOL_NAME, arguments: { productCode: 'P-QMS-1001' } },
  }, {
    actor: { subjectId: 'u.qms', tenantId: TENANT, kind: 'human', roles: ['qms-operator'] },
    requestId,
    session: { ...appContext, sessionManifest, grantedTools: [`${QMS_TOOL_ID}@1.0.0`], grantedDataScopes: ['qms.quality.read'] },
  });
  assert.equal(toolCallResult(replay).isError, false);
  assert.equal((await client.query(`SELECT count(*)::int AS n FROM tool_invocations WHERE request_id='${requestId}'`)).rows[0].n, 1);
  assert.equal((await client.query(
    `SELECT count(*)::int AS n FROM authorization_decisions WHERE request_id='${requestId}' AND action='${QMS_PERMISSION_REF}'`,
  )).rows[0].n, 1);

  await server.close();
});

test('权限负向：无 Grant / 无 permissionRef / 跨租户 / PDP 显式 DENY / Manifest 无 Entry 全部 DENY', async () => {
  const binding = await loadToolRuntimeBinding(pool, TOOL_VERSION_ID);
  const adapter = createMockQmsAdapter();
  const server = createQmsMcpServer({ db: pool, binding, adapter });
  const actor = { subjectId: 'u.qms', tenantId: TENANT, kind: 'human', roles: ['qms-operator'] };
  const session = {
    ...appContext,
    sessionManifest,
    grantedTools: [`${QMS_TOOL_ID}@1.0.0`],
    grantedDataScopes: ['qms.quality.read'],
  };

  const invoke = (requestId, overrides = {}) => server.handle({
    jsonrpc: '2.0', id: 9, method: 'tools/call',
    params: { name: QMS_TOOL_NAME, arguments: { productCode: 'P-QMS-1001' } },
  }, {
    actor,
    requestId,
    session,
    ...overrides,
  });

  // 1) 无 Grant：SessionManifest 有 Entry，但 Grant 能力为空 → TOOL_NOT_IN_ROLE_PACKAGE。
  const noGrantId = 'qms-req-no-grant';
  const noGrant = toolCallResult(await invoke(noGrantId, { session: { ...session, grantedTools: [] } }));
  assert.equal(noGrant.isError, true);
  assert.equal(noGrant.structuredContent.error.code, TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE);
  assert.equal(noGrant.structuredContent.error.details.reasonCode, 'GRANT_CAPABILITY_MISSING');
  const noGrantDecision = (await client.query(`SELECT decision, reason FROM authorization_decisions WHERE request_id='${noGrantId}'`)).rows[0];
  assert.equal(noGrantDecision.decision, 'DENY');
  const noGrantInvocation = (await client.query(`SELECT status FROM tool_invocations WHERE request_id='${noGrantId}'`)).rows[0];
  assert.equal(noGrantInvocation?.status, 'DENIED');

  // 2) 无 dataScopes：Tool 声明 qms.quality.read，Grant 未授予 → DENY。
  const noScopeId = 'qms-req-no-datascope';
  const noScope = toolCallResult(await invoke(noScopeId, { session: { ...session, grantedDataScopes: [] } }));
  assert.equal(noScope.isError, true);
  assert.equal(noScope.structuredContent.error.code, TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE);
  assert.equal(noScope.structuredContent.error.details.reasonCode, 'DATA_SCOPE_MISSING');

  // 3) 无 permissionRef：运行时绑定内容缺 security.permissionRef → TOOL_PERMISSION_REF_INVALID（fail-closed）。
  const noPermissionBinding = {
    ...binding,
    content: { ...binding.content, security: { ...binding.content.security, permissionRef: undefined } },
  };
  const noPermissionServer = createQmsMcpServer({ db: pool, binding: noPermissionBinding, adapter });
  const noPermissionId = 'qms-req-no-permission';
  const noPermission = toolCallResult(await noPermissionServer.handle({
    jsonrpc: '2.0', id: 9, method: 'tools/call',
    params: { name: QMS_TOOL_NAME, arguments: { productCode: 'P-QMS-1001' } },
  }, { actor, requestId: noPermissionId, session }));
  assert.equal(noPermission.isError, true);
  assert.equal(noPermission.structuredContent.error.code, TOOL_ERROR_CODES.TOOL_PERMISSION_REF_INVALID);
  const noPermissionDecision = (await client.query(`SELECT decision FROM authorization_decisions WHERE request_id='${noPermissionId}'`)).rows[0];
  assert.equal(noPermissionDecision.decision, 'DENY');

  // 4) 跨租户：actor tenant-b → DENY，且不写进 tenant-a。
  const crossId = 'qms-req-cross-tenant';
  const cross = toolCallResult(await invoke(crossId, {
    actor: { ...actor, tenantId: 'tenant-b' },
    session: { ...session, grantedTools: [`${QMS_TOOL_ID}@1.0.0`] },
  }));
  assert.equal(cross.isError, true);
  assert.equal(cross.structuredContent.error.code, TOOL_ERROR_CODES.TOOL_DENIED);
  assert.equal(cross.structuredContent.error.details.reasonCode, 'TENANT_MISMATCH');
  const crossDecision = (await client.query(`SELECT decision, tenant_id FROM authorization_decisions WHERE request_id='${crossId}'`)).rows[0];
  assert.equal(crossDecision.decision, 'DENY');
  assert.equal(crossDecision.tenant_id, 'tenant-b');
  assert.equal(adapter.calls, 0, 'denied calls must not reach the Adapter');

  // 5) PDP 显式 DENY（deny 优先）。
  const blockedId = 'qms-req-pdp-deny';
  const blocked = toolCallResult(await invoke(blockedId, {
    actor: { ...actor, roles: ['qms-blocked'] },
  }));
  assert.equal(blocked.isError, true);
  assert.equal(blocked.structuredContent.error.code, TOOL_ERROR_CODES.TOOL_DENIED);
  assert.equal(blocked.structuredContent.error.details.reasonCode, 'EXPLICIT_DENY');
  assert.equal((await client.query(`SELECT decision FROM authorization_decisions WHERE request_id='${blockedId}'`)).rows[0].decision, 'DENY');

  // 6) Manifest 无 TOOL Entry → TOOL_NOT_IN_ROLE_PACKAGE（会话未授权工具）。
  const noEntryId = 'qms-req-no-entry';
  const noEntryManifest = { ...sessionManifest, entries: sessionManifest.entries.filter((entry) => entry.type !== 'TOOL') };
  const noEntry = toolCallResult(await invoke(noEntryId, { session: { ...session, sessionManifest: noEntryManifest } }));
  assert.equal(noEntry.isError, true);
  assert.equal(noEntry.structuredContent.error.code, TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE);
  assert.equal(noEntry.structuredContent.error.details.reasonCode, 'MANIFEST_ENTRY_MISSING');

  // 7) 未知工具名 → TOOL_ASSET_NOT_FOUND，不触达 Adapter，也不写决策。
  const unknownId = 'qms-req-unknown-tool';
  const unknownRpc = await server.handle({
    jsonrpc: '2.0', id: 10, method: 'tools/call',
    params: { name: 'qms.delete_everything', arguments: {} },
  }, { actor, requestId: unknownId, session });
  assert.equal(toolCallResult(unknownRpc).structuredContent.error.code, TOOL_ERROR_CODES.TOOL_ASSET_NOT_FOUND);
  assert.equal((await client.query(`SELECT count(*)::int AS n FROM authorization_decisions WHERE request_id='${unknownId}'`)).rows[0].n, 0);

  // 每个 DENY 请求都没有 SUCCEEDED 的 tool_invocations 行。
  for (const requestId of [noGrantId, noPermissionId, crossId, blockedId, noEntryId]) {
    const succeeded = (await client.query(`SELECT count(*)::int AS n FROM tool_invocations WHERE request_id='${requestId}' AND status='SUCCEEDED'`)).rows[0].n;
    assert.equal(succeeded, 0, `${requestId} must not have a SUCCEEDED invocation`);
  }

  await server.close();
  await noPermissionServer.close();
});

/* ==================== 5. ERP 兼容 + 新产物门 ==================== */

test('ERP 兼容：permissionRef→PDP 映射对 erp 逐字不变；qms 资源不与 erp 串台', () => {
  const qms = toolPdpBinding({ permissionRef: QMS_PERMISSION_REF, namespace: 'qms', runtimeToolName: QMS_TOOL_NAME });
  assert.deepEqual(qms, { action: 'qms.tool.invoke', resource: 'qms-tool:qms.search_quality_records', namespace: 'qms', runtimeToolName: QMS_TOOL_NAME });
  assert.notEqual(qms.resource, erpToolResource(QMS_TOOL_NAME));

  // P0 ERP：action 与 resource 与 erp-decisions.ts 的既有实现逐字一致（运行时零变化）。
  const erp = toolPdpBinding({ permissionRef: 'erp.tool.invoke', namespace: 'erp', runtimeToolName: 'erp.query_work_order' });
  assert.equal(erp.action, 'erp.tool.invoke');
  assert.equal(erp.resource, erpToolResource('erp.query_work_order'));

  // Tool v2 内容形状校验不改变 ERP v1 资产；这里只断言拒绝跨 namespace 的 permissionRef 缺失。
  assert.throws(
    () => toolPdpBinding({ permissionRef: '', namespace: 'qms', runtimeToolName: QMS_TOOL_NAME }),
    (error) => error.code === TOOL_ERROR_CODES.TOOL_PERMISSION_REF_INVALID,
  );
  const shape = validateToolContentShape(toolContent, { assetId: QMS_TOOL_ID });
  assert.equal(shape.permissionRef, QMS_PERMISSION_REF);
});

test('新产物门：KB/MEMORY 只读历史别名，新构建断言 MF_LEGACY_ENTRY_TYPE_FORBIDDEN', () => {
  assert.doesNotThrow(() => assertNoLegacyEntryTypes([{ type: 'TOOL', ref: QMS_TOOL_ID }]));
  assert.doesNotThrow(() => assertNoLegacyEntryTypes([]));
  for (const type of ['KB', 'MEMORY']) {
    assert.throws(
      () => assertNoLegacyEntryTypes([{ type }]),
      (error) => error.code === 'MF_LEGACY_ENTRY_TYPE_FORBIDDEN' && error.status === 422,
      `${type} must be forbidden in new builds`,
    );
  }
});

test('QMS Adapter：mock 固定输出；真实 QMS 模式 fail-closed；非法参数不触达 Adapter', async () => {
  const adapter = createQmsAdapterFromEnv({ QMS_ADAPTER_MODE: 'mock' });
  assert.equal(adapter.mode, 'mock');
  const result = await adapter.searchRecords({ productCode: 'P-QMS-1001', limit: 1 });
  assert.equal(result.schemaVersion, 'eaagp.qms-quality-records/v1');
  assert.equal(result.items.length, 1);
  assert.throws(() => createQmsAdapterFromEnv({ QMS_ADAPTER_MODE: 'qms' }), (error) => error.code === 'QMS_ADAPTER_NOT_CONFIGURED');
  assert.throws(() => normalizeQmsQuery({}), (error) => error instanceof QmsAdapterError && error.code === 'QMS_QUERY_INVALID');
  assert.throws(() => normalizeQmsQuery({ productCode: 'P', limit: 999 }), (error) => error.code === 'QMS_QUERY_INVALID');
});

test('tool_invocations 缺口关闭：P0 0 行 → P1 全链后至少 1 行 SUCCEEDED（P0 表结构兼容）', async () => {
  const rows = (await client.query("SELECT count(*)::int AS n FROM tool_invocations WHERE status='SUCCEEDED'")).rows[0].n;
  assert.ok(rows >= 1);
  const legacyColumns = (await client.query("SELECT column_name FROM information_schema.columns WHERE table_name='tool_invocations'")).rows.map((row) => row.column_name);
  for (const column of ['id', 'task_run_id', 'tool_version_id', 'authz_decision_id', 'status', 'result_ref', 'duration_ms', 'created_at']) {
    assert.ok(legacyColumns.includes(column), `P0 column ${column} must remain`);
  }
});
