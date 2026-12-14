// ACX-A-TYPE-TOOL.RELEASE-CLOSURE：Tool 进入受控 Release 闭包（隔离库验收）。
//
// 正向：
//   RolePackage（tool 精确版本）→ BuildArtifact（dependency_manifest.tools）→ ReleaseManifest
//   的 TOOL 条目必须指向不可变 AssetVersion（assetVersionId / version）与 Digest；
//   该条目经 SessionManifest 可消费，版本与 Digest 保持一致。
// 反向：
//   `asset_type.manifest_type` 为空的 `mcp-server` 不得进入可消费 Release 条目。
//   - BuildArtifact 路径拒绝把 mcp-server 当 Tool；
//   - 即使 role_package_assets 被写成 tools，ReleaseManifest 签发也必须 fail-closed，
//     不落 ReleaseManifest 行，也不产出 mcp-server 条目。
//
// 真实性边界：Embedded PostgreSQL + 一次性隔离库；不连接生产、不执行生产迁移、不改 node-agent。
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
import { getActiveReleaseManifest, issueReleaseManifest, verifyReleaseManifest } from '../src/asset-production.ts';
import { buildToolOnlyDependencyManifest } from '../src/ontology-delivery.ts';
import { buildSessionManifest, verifySessionManifest } from '../src/delivery/session-manifest.ts';
import { loadDeliverySigningConfig } from '../src/delivery/schema.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import {
  QMS_PERMISSION_REF,
  QMS_TOOL_ID,
  buildQmsMcpServerV1Content,
  buildQmsToolV2Content,
} from '../src/integrations/qms-tool-adapter.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_tool_release_closure_test';
const USER = 'mfg';
const PASS = 'mfg';
// Windows 中文用户名/非 ASCII 路径下 initdb 会把路径字节写进 UTF8 bootstrap；
// 允许用 ASCII 数据目录覆盖（与 acx-b-m2-consistency / acx-a-rel-03 测试一致）。
const PG_DIR = process.env.ACX_TOOL_RELEASE_PGDATA || join(HERE, `../.pgdata-test-acx-a-tool-release-${process.pid}`);
const TENANT = 'tenant-a';

const PROVIDER_ID = 'mcp-server-qms';
const PROVIDER_VERSION_ID = `${PROVIDER_ID}@1.0.0`;
const TOOL_VERSION_ID = `${QMS_TOOL_ID}@1.0.0`;
const ROLE_ID = 'role.acx.tool.release';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const BAD_ROLE_ID = 'role.acx.tool.mcp-server';
const BAD_ROLE_PACKAGE_ID = `${BAD_ROLE_ID}@1.0.0`;
const POSITIVE_RELEASE_ID = 'rel.acx.tool.positive';
const NEGATIVE_RELEASE_ID = 'rel.acx.tool.negative';

let epg;
let pool;
let client;
let app;
let toolContent;
let toolVersionBefore;
let artifact;
let releaseManifest;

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
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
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

async function publishAssetVersion(assetId, versionId, version, digest) {
  await client.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, finished_at)
     VALUES ($1,$2,$3,$4,'ds.acx.tool','asset-technical-gate-v1','passed',now())`,
    [`aer.${versionId}`, TENANT, versionId, digest],
  );
  await client.query('UPDATE asset_version SET eval_status=$2 WHERE id=$1', [versionId, 'passed']);
  const publish = await callJson('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions/${version}/publish`);
  assert.equal(publish.status, 200, JSON.stringify(publish.body));
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-a-tool-release-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const port = await freePort();
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
    // Windows 中文系统默认 locale（936/GBK）会让 initdb 在 bootstrap 阶段写入 GBK 字节。
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await applyAllMigrations();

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
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows handles may release late. */ }
});

/* ==================== 1. 夹具：mcp-server 与不可变 Tool 版本 ==================== */

test('夹具：mcp-server manifest_type 为空；Tool 版本冻结后带不可变版本与 Digest', async () => {
  const types = (await client.query("SELECT code, manifest_type FROM asset_type WHERE code IN ('tool','mcp-server') ORDER BY code")).rows;
  const byCode = Object.fromEntries(types.map((row) => [row.code, row]));
  assert.equal(byCode.tool.manifest_type, 'TOOL');
  assert.equal(byCode['mcp-server'].manifest_type, null, 'mcp-server has empty manifest_type and is not a consumable Release entry');

  const providerAsset = await callJson('POST', '/api/v1/assets', {
    id: PROVIDER_ID, kind: 'mcp-server', canonicalKind: 'tool', name: 'QMS MCP Server', tenantId: TENANT,
  });
  assert.equal(providerAsset.status, 200, JSON.stringify(providerAsset.body));
  const providerFreeze = await callJson('POST', `/api/v1/assets/${PROVIDER_ID}/versions`, {
    version: '1.0.0', schema: buildQmsMcpServerV1Content(),
  });
  assert.equal(providerFreeze.status, 200, JSON.stringify(providerFreeze.body));
  const providerRow = (await client.query(
    'SELECT asset_type_code, type_schema_version, lifecycle_state, content_digest FROM asset_version WHERE id=$1',
    [PROVIDER_VERSION_ID],
  )).rows[0];
  assert.equal(providerRow.asset_type_code, 'mcp-server');
  assert.equal(providerRow.type_schema_version, 'eaagp.mcp-server/v1');
  assert.equal(providerRow.lifecycle_state, 'FROZEN');
  // mcp-server 仍是 Tool 的提供者子类型，不是 canonical kind；其 asset_type.manifest_type 保持为空。
  const providerDefinition = (await client.query(
    'SELECT canonical_kind, asset_type_code FROM asset_definition WHERE id=$1',
    [PROVIDER_ID],
  )).rows[0];
  assert.equal(providerDefinition.canonical_kind, 'tool');
  assert.equal(providerDefinition.asset_type_code, 'mcp-server');
  await publishAssetVersion(PROVIDER_ID, PROVIDER_VERSION_ID, '1.0.0', providerRow.content_digest);

  const toolAsset = await callJson('POST', '/api/v1/assets', {
    id: QMS_TOOL_ID, kind: 'tool', name: 'QMS quality records search tool', tenantId: TENANT,
  });
  assert.equal(toolAsset.status, 200, JSON.stringify(toolAsset.body));
  toolContent = buildQmsToolV2Content({ providerAssetId: PROVIDER_ID, providerAssetVersionId: PROVIDER_VERSION_ID });
  const toolFreeze = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
    version: '1.0.0', schema: toolContent,
  });
  assert.equal(toolFreeze.status, 200, JSON.stringify(toolFreeze.body));
  toolVersionBefore = (await client.query(
    `SELECT id, asset_id, version, content_digest, compiled_digest, asset_type_code, type_schema_version, lifecycle_state
       FROM asset_version WHERE id=$1`,
    [TOOL_VERSION_ID],
  )).rows[0];
  assert.equal(toolVersionBefore.version, '1.0.0');
  assert.equal(toolVersionBefore.asset_type_code, 'tool');
  assert.equal(toolVersionBefore.type_schema_version, 'eaagp.tool/v2');
  assert.equal(toolVersionBefore.lifecycle_state, 'FROZEN');
  assert.match(toolVersionBefore.content_digest, /^sha256:[0-9a-f]{64}$/);
  assert.match(toolVersionBefore.compiled_digest, /^sha256:[0-9a-f]{64}$/);
  await publishAssetVersion(QMS_TOOL_ID, TOOL_VERSION_ID, '1.0.0', toolVersionBefore.content_digest);
  const definition = (await client.query(
    'SELECT status, current_version, asset_type_code FROM asset_definition WHERE id=$1',
    [QMS_TOOL_ID],
  )).rows[0];
  assert.equal(definition.status, 'active');
  assert.equal(definition.current_version, '1.0.0');
  assert.equal(definition.asset_type_code, 'tool');
});

/* ==================== 2. 正向：可消费路径上的 Tool 条目带 Version + Digest ==================== */

test('正向：ReleaseManifest / SessionManifest 的 TOOL 条目指向不可变版本与 Digest', async () => {
  const role = await callJson('POST', '/api/v1/roles', {
    id: ROLE_ID, name: 'ACX Tool Release Role', tenantId: TENANT,
  });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const rp = await callJson('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.tool', toolDeny: [] },
    assets: { tools: [{ versionId: TOOL_VERSION_ID }] },
  });
  assert.equal(rp.status, 200, JSON.stringify(rp.body));

  const build = await callJson('POST', '/api/v1/tool-build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  assert.equal(build.body.dependencyManifest.tools.length, 1);
  assert.equal(build.body.dependencyManifest.tools[0].assetVersionId, TOOL_VERSION_ID);
  assert.equal(build.body.dependencyManifest.tools[0].version, '1.0.0');
  assert.equal(build.body.dependencyManifest.tools[0].digest, toolVersionBefore.content_digest);
  artifact = build.body.artifact;
  const artifactDigest = artifact.content_digest;

  const release = await callJson('POST', '/api/v1/package-releases', { id: POSITIVE_RELEASE_ID, artifactId: artifact.id });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  await client.query(`UPDATE package_release SET status='ACTIVE' WHERE id=$1`, [POSITIVE_RELEASE_ID]);
  await client.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
     VALUES ($1,$2,$3,$4,'ds.acx.tool','artifact-technical-gate-v1','passed',now(),$5,$4)`,
    [`evr.${POSITIVE_RELEASE_ID}`, TENANT, artifact.id, artifactDigest, POSITIVE_RELEASE_ID],
  );
  await client.query(`UPDATE package_release SET evaluation_run_id=$2 WHERE id=$1`, [POSITIVE_RELEASE_ID, `evr.${POSITIVE_RELEASE_ID}`]);

  const issued = await issueReleaseManifest(pool, { releaseId: POSITIVE_RELEASE_ID, createdBy: 'dev' });
  releaseManifest = issued.manifest;
  const toolEntry = releaseManifest.entries.find((entry) => entry.type === 'TOOL');
  assert.ok(toolEntry, 'ReleaseManifest must carry a TOOL entry for the bound Tool version');
  assert.equal(toolEntry.ref, QMS_TOOL_ID);
  assert.equal(toolEntry.assetVersionId, TOOL_VERSION_ID);
  assert.equal(toolEntry.version, '1.0.0');
  assert.equal(toolEntry.digest, toolVersionBefore.content_digest, 'TOOL entry digest must be the immutable AssetVersion content_digest');
  assert.equal(toolEntry.metadata.schemaDigest, toolEntry.digest);
  assert.equal(toolEntry.metadata.runtimeToolName, 'qms.search_quality_records');
  assert.equal(toolEntry.metadata.executionMode, 'gateway');
  assert.equal(toolEntry.metadata.riskClass, 'READ');
  assert.equal(toolEntry.metadata.namespace, 'qms');
  assert.equal(toolEntry.delivery, 'GATEWAY');

  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(releaseManifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );
  const active = await getActiveReleaseManifest(pool, POSITIVE_RELEASE_ID);
  assert.equal(active.manifest.entries.find((entry) => entry.type === 'TOOL').digest, toolEntry.digest);
  assert.equal(active.manifest.entries.find((entry) => entry.type === 'TOOL').version, toolEntry.version);

  // 旧 Digest 不被改写的正向检查：Release 签发不触碰 AssetVersion 行。
  const toolVersionAfter = (await client.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [TOOL_VERSION_ID],
  )).rows[0];
  assert.equal(toolVersionAfter.content_digest, toolVersionBefore.content_digest);
  assert.equal(toolVersionAfter.compiled_digest, toolVersionBefore.compiled_digest);

  // SessionManifest 消费同一 ReleaseManifest：TOOL 条目仍能指出 Version 与 Digest。
  const signing = loadDeliverySigningConfig('session-manifest', process.env);
  const leaseSigning = loadDeliverySigningConfig('session-lease', process.env);
  const built = buildSessionManifest({
    principal: { userId: 'u.acx.tool', orgPositionIds: ['pos.acx.tool'] },
    grant: {
      grantId: 'grant.acx.tool', tenantId: TENANT, status: 'ACTIVE', subject: { userId: 'u.acx.tool' },
      releaseId: POSITIVE_RELEASE_ID, releaseContentDigest: artifactDigest,
      allowedCapabilities: { skills: [], tools: [`${QMS_TOOL_ID}@1.0.0`], contexts: [], dataScopes: ['qms.quality.read'] },
      revision: 1,
    },
    resource: {
      resourceId: 'dshres.acx.tool', tenantId: TENANT, status: 'REGISTERED',
      attestationDigest: sha('attestation.acx.tool'), attestationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      runtimeVersion: '0.2.1',
    },
    releaseManifest,
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    policyVersion: 'pol.acx.tool',
    sessionId: 'ses.acx.tool', sessionManifestId: 'sman.acx.tool',
    nodeCapabilities: [],
    signing,
    leaseSigning,
  });
  const sessionToolEntry = built.manifest.entries.find((entry) => entry.type === 'TOOL');
  assert.ok(sessionToolEntry, 'SessionManifest must carry the Release TOOL entry');
  assert.equal(sessionToolEntry.ref, QMS_TOOL_ID);
  assert.equal(sessionToolEntry.version, toolEntry.version);
  assert.equal(sessionToolEntry.digest, toolEntry.digest);
  assert.deepEqual(built.manifest.authorization.allowedCapabilities.tools, [`${QMS_TOOL_ID}@1.0.0`]);
  assert.deepEqual(built.manifest.authorization.toolExecutionModes, ['GATEWAY']);
  assert.equal(verifySessionManifest(built.manifest, {
    trustedKeys: [{ keyId: signing.keyId, publicKey: signing.publicKey }],
    expectedResourceId: 'dshres.acx.tool',
    expectedTenantId: TENANT,
  }).ok, true);
  assert.equal(QMS_PERMISSION_REF, 'qms.tool.invoke');
});

/* ==================== 3. 反向：mcp-server 不成为可消费条目 ==================== */

test('反向：mcp-server 绑定到 tools 时 BuildArtifact / ReleaseManifest 均拒绝，不产出可消费条目', async () => {
  // (a) RolePackage 绑定 mcp-server 为 tools：BuildArtifact 两道入口都必须拒绝，不写 build_artifact。
  const badRole = await callJson('POST', '/api/v1/roles', {
    id: BAD_ROLE_ID, name: 'ACX Tool MCP Server Rejection', tenantId: TENANT,
  });
  assert.equal(badRole.status, 200, JSON.stringify(badRole.body));
  const badRp = await callJson('POST', `/api/v1/roles/${BAD_ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.tool.bad', toolDeny: [] },
    assets: { tools: [{ versionId: PROVIDER_VERSION_ID }] },
  });
  assert.equal(badRp.status, 200, JSON.stringify(badRp.body));
  const bound = (await client.query(
    'SELECT rpa.usage_type, av.asset_type_code, at.manifest_type FROM role_package_assets rpa JOIN asset_version av ON av.id=rpa.asset_version_id JOIN asset_type at ON at.code=av.asset_type_code WHERE rpa.role_package_id=$1 AND rpa.asset_version_id=$2',
    [BAD_ROLE_PACKAGE_ID, PROVIDER_VERSION_ID],
  )).rows[0];
  assert.deepEqual(bound, { usage_type: 'tools', asset_type_code: 'mcp-server', manifest_type: null });

  const buildCountBefore = Number((await client.query('SELECT count(*)::int AS n FROM build_artifact')).rows[0].n);
  // 构建依赖清单收集器直接按 Tool 类型校验，mcp-server 被拒绝为 ONT_DEPENDENCY_INVALID。
  await assert.rejects(
    buildToolOnlyDependencyManifest(pool, BAD_ROLE_PACKAGE_ID),
    (error) => error.status === 422 && error.code === 'ONT_DEPENDENCY_INVALID',
  );
  const toolBuild = await callJson('POST', '/api/v1/tool-build-artifacts', { rolePackageId: BAD_ROLE_PACKAGE_ID });
  assert.equal(toolBuild.status, 422, JSON.stringify(toolBuild.body));
  assert.equal(toolBuild.body.error?.code, 'ONT_DEPENDENCY_INVALID');
  const generalBuild = await callJson('POST', '/api/v1/build-artifacts', { rolePackageId: BAD_ROLE_PACKAGE_ID });
  assert.equal(generalBuild.status, 422, JSON.stringify(generalBuild.body));
  assert.ok(
    ['ONT_DEPENDENCY_INVALID', 'TOOL_RUNTIME_BINDING_REQUIRED'].includes(generalBuild.body.error?.code),
    `general build must fail closed on mcp-server Tool binding: ${JSON.stringify(generalBuild.body)}`,
  );
  const buildCountAfter = Number((await client.query('SELECT count(*)::int AS n FROM build_artifact')).rows[0].n);
  assert.equal(buildCountAfter, buildCountBefore, 'rejected mcp-server Tool build must not create build_artifact rows');

  // (b) 即使 role_package_assets 被直接写成 tools（模拟历史/坏绑定），ReleaseManifest 也 fail-closed。
  const negativeRelease = await callJson('POST', '/api/v1/package-releases', { id: NEGATIVE_RELEASE_ID, artifactId: artifact.id });
  assert.equal(negativeRelease.status, 200, JSON.stringify(negativeRelease.body));
  await client.query(`UPDATE package_release SET status='ACTIVE' WHERE id=$1`, [NEGATIVE_RELEASE_ID]);
  await client.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
     VALUES ($1,$2,$3,$4,'ds.acx.tool','artifact-technical-gate-v1','passed',now(),$5,$4)`,
    [`evr.${NEGATIVE_RELEASE_ID}`, TENANT, artifact.id, artifact.content_digest, NEGATIVE_RELEASE_ID],
  );
  await client.query(`UPDATE package_release SET evaluation_run_id=$2 WHERE id=$1`, [NEGATIVE_RELEASE_ID, `evr.${NEGATIVE_RELEASE_ID}`]);
  await client.query(
    `INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ($1,$2,'tools')`,
    [ROLE_PACKAGE_ID, PROVIDER_VERSION_ID],
  );
  try {
    await assert.rejects(
      issueReleaseManifest(pool, { releaseId: NEGATIVE_RELEASE_ID, createdBy: 'dev' }),
      (error) => {
        assert.equal(error.status, 422);
        assert.equal(error.code, 'MF_ENTRY_TYPE_UNSUPPORTED');
        assert.equal(error.details?.assetVersionId, PROVIDER_VERSION_ID);
        assert.equal(error.details?.manifestType, null);
        assert.equal(error.details?.assetTypeCode, 'mcp-server');
        return true;
      },
    );
    const manifestRows = Number((await client.query('SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1', [NEGATIVE_RELEASE_ID])).rows[0].n);
    assert.equal(manifestRows, 0, 'failed closed issuance must not leave a ReleaseManifest row');
    const entries = (await client.query('SELECT entries FROM release_manifest WHERE release_id=$1', [POSITIVE_RELEASE_ID])).rows[0].entries;
    assert.equal(entries.some((entry) => entry.type === 'TOOL' && entry.ref === PROVIDER_ID), false, 'existing consumable entries must not contain mcp-server');
  } finally {
    await client.query(
      'DELETE FROM role_package_assets WHERE role_package_id=$1 AND asset_version_id=$2',
      [ROLE_PACKAGE_ID, PROVIDER_VERSION_ID],
    );
  }
});
