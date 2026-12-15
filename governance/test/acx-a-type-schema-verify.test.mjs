// ACX-A-TYPE-SCHEMA.VERIFY：Schema 矩阵八行（隔离库实跑）。
//
// 八行：创建、类型化配置、版本冻结、Digest、依赖、验证、BuildArtifact 或等价产物、Release。
// Release 的 SCHEMA 条目必须指出种子行和被引用版本的 content_digest。
// 负向：缺种子、imported_digest 与 content_digest 不符、自导入、链式自导入、
// 新路由 GET /release-reference 的跨租户拒绝。
//
// 本文件不写 artifact_release_pointer，也不把 package_release 标成 release.CONSUMABLE。
// 冻结行必须带种子类型列和 lifecycle_state=FROZEN。
// tool-build-artifacts 与 /api/v1/build-artifacts 的 dependency_manifest.schemas 必须带根 Schema digest。
// 审批固定到通用 evaluation-runs 对 canonical build-artifact 的 passed 评估。
// tools-only 工件仍按 ADR-0020 使用另一套 digest，通用评估的 reproducibleBuild 保持失败，只作负向对照。
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

import { buildArtifactContentDigestPayload, digestContent } from '../src/compiler.ts';
import {
  getActiveReleaseManifest,
  issueReleaseManifest,
  registerAssetProduction,
  verifyReleaseManifest,
} from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerV1 } from '../src/v1.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import {
  QMS_TOOL_ID,
  buildQmsMcpServerV1Content,
  buildQmsToolV2Content,
} from '../src/integrations/qms-tool-adapter.ts';
import { registerSchemaGovernanceRoutes } from '../src/schemas/routes.ts';
import {
  assertSchemaReleaseEntry,
  resolveSchemaReleaseClosure,
  resolveSchemaSeedRow,
} from '../src/schemas/schema-release-closure.ts';
import { registerToolConnectorRoutes } from '../src/tools/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_schema_verify_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';

const IMPORTED_SCHEMA_ID = 'schema.acx.verify.imported';
const IMPORTED_VERSION_ID = `${IMPORTED_SCHEMA_ID}@1.0.0`;
const ROOT_SCHEMA_ID = 'schema.acx.verify.root';
const ROOT_VERSION_ID = `${ROOT_SCHEMA_ID}@1.0.0`;
const PROVIDER_ID = 'mcp-server-qms';
const PROVIDER_VERSION_ID = `${PROVIDER_ID}@1.0.0`;
const TOOL_VERSION_ID = `${QMS_TOOL_ID}@1.0.0`;
const CONNECTOR_ID = 'conn.acx.schema.verify';
const ROLE_ID = 'role.acx.schema.verify';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const RELEASE_ID = 'rel.acx.schema.verify';

const importedSchema = {
  type: 'object',
  properties: { code: { type: 'string' } },
  required: ['code'],
};
const rootSchema = {
  type: 'object',
  properties: { code: { type: 'string' }, qty: { type: 'number' } },
  required: ['code'],
};

let epg;
let admin;
let pool;
let app;
let boot = {};
let importedDigest = '';
let rootDigest = '';
let artifactId = '';
let artifactDigest = '';
let releaseEntry = null;

function sha(seed) {
  return `sha256:${createHash('sha256').update(seed).digest('hex')}`;
}

function bodyOf(response) {
  const text = response.body;
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function call(method, url, payload, headers) {
  const response = await app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
    ...(headers ? { headers } : {}),
  });
  return { status: response.statusCode, body: bodyOf(response) };
}

function codeOf(body) {
  return body?.error?.code ?? null;
}

async function publishAssetVersion(assetId, versionId, version, digest) {
  await admin.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, finished_at)
     VALUES ($1,$2,$3,$4,'ds.acx.schema.verify','asset-technical-gate-v1','passed',now())`,
    [`aer.${versionId}`, TENANT, versionId, digest],
  );
  await admin.query('UPDATE asset_version SET eval_status=$2 WHERE id=$1', [versionId, 'passed']);
  const publish = await call('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions/${encodeURIComponent(version)}/publish`);
  assert.equal(publish.status, 200, JSON.stringify(publish.body));
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-schema-verify-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const { bootEmbeddedPostgres, embeddedDataDir } = await import('./embedded-pg-lifecycle.mjs');
  const utf8Dir = embeddedDataDir(HERE, 'acx-schema-verify');
  const base = { user: USER, password: PASS, persistent: false };
  let encoding = 'UTF8';
  try {
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: utf8Dir,
      port: await (await import('./embedded-pg-lifecycle.mjs')).freePort(),
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = `${error?.message ?? ''}`;
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    encoding = 'SQL_ASCII';
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: `${utf8Dir}-sqlascii`,
      port: await (await import('./embedded-pg-lifecycle.mjs')).freePort(),
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  await epg.createDatabase(DB);
  const connectionString = `postgres://${USER}:${PASS}@127.0.0.1:${epg.options.port}/${DB}`;
  process.env.DATABASE_URL = connectionString;
  admin = epg.track(new Client({ connectionString }));
  await admin.connect();
  pool = epg.track(new Pool({ connectionString, max: 6 }));
  const { runMigrations } = await import('../scripts/migrate-up.mjs');
  await runMigrations();
  const version = (await admin.query(`SELECT version() AS version, current_setting('server_version') AS server_version, current_setting('server_encoding') AS server_encoding`)).rows[0];
  const migrated = (await admin.query('SELECT count(*)::int AS applied FROM schema_migrations')).rows[0];
  boot = { encoding, version, migrated };
  console.log(`[acx-schema-verify] postgres ${version.server_version} encoding=${version.server_encoding} applied=${migrated.applied} ${version.version}`);

  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerAssetProduction(app, pool);
  registerSchemaGovernanceRoutes(app, pool);
  registerToolConnectorRoutes(app, pool);
  await app.ready();
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  if (epg) await epg.stop();
  delete process.env.DATABASE_URL;
  delete process.env.AUTH_DISABLED;
});

test('矩阵八行：种子行、导入 Digest、校验、BuildArtifact 与 SCHEMA Release 条目', async () => {
  const seedRow = (await admin.query(
    `SELECT at.code, at.schema_version, at.manifest_type, at.delivery_channels, at.status,
            ats.json_schema->>'x-schema-dialect' AS dialect,
            ats.json_schema->>'x-schema-dialect-version' AS dialect_version,
            ats.validator_id
       FROM asset_type at
       JOIN asset_type_schema ats ON ats.asset_type_code = at.code AND ats.schema_version = at.schema_version
      WHERE at.code = 'schema'`,
  )).rows;
  assert.equal(seedRow.length, 1);
  assert.equal(seedRow[0].schema_version, 'eaagp.schema/v1');
  assert.equal(seedRow[0].dialect, 'json-schema');
  assert.equal(seedRow[0].dialect_version, '2020-12');
  assert.equal(seedRow[0].manifest_type, null);
  assert.deepEqual(seedRow[0].delivery_channels, []);
  const seed = await resolveSchemaSeedRow(pool);
  assert.equal(seed.code, 'schema');
  assert.equal(seed.typeSchemaVersion, 'eaagp.schema/v1');

  const imported = await call('POST', '/api/v1/schemas', {
    id: IMPORTED_SCHEMA_ID, version: '1.0.0', tenantId: TENANT, schema: importedSchema,
  });
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  importedDigest = imported.body.contentDigest;
  assert.equal(imported.body.versionId, IMPORTED_VERSION_ID);
  assert.equal(
    digestContent({ schema: importedSchema, deps: [], acl: {}, source: { dialect: 'json-schema', dialectVersion: '2020-12', governance: 'S4' } }),
    importedDigest,
  );

  const created = (await admin.query(
    `SELECT ad.id, ad.kind, ad.canonical_kind, ad.tenant_id, ad.status
       FROM asset_definition ad WHERE ad.id = $1`,
    [IMPORTED_SCHEMA_ID],
  )).rows[0];
  assert.equal(created.kind, 'Schema');
  assert.equal(created.canonical_kind, 'schema');
  assert.equal(created.tenant_id, TENANT);

  const root = await call('POST', '/api/v1/schemas', {
    id: ROOT_SCHEMA_ID,
    version: '1.0.0',
    tenantId: TENANT,
    schema: rootSchema,
    imports: [{ versionId: IMPORTED_VERSION_ID, importedDigest }],
  });
  assert.equal(root.status, 200, JSON.stringify(root.body));
  rootDigest = root.body.contentDigest;
  assert.equal(root.body.versionId, ROOT_VERSION_ID);
  assert.equal(
    digestContent({ schema: rootSchema, deps: [], acl: {}, source: { dialect: 'json-schema', dialectVersion: '2020-12', governance: 'S4' } }),
    rootDigest,
  );

  const frozen = (await admin.query(
    `SELECT content_digest, lifecycle_state, asset_type_code, type_schema_version, status
       FROM asset_version WHERE id = $1`,
    [ROOT_VERSION_ID],
  )).rows[0];
  assert.equal(frozen.content_digest, rootDigest);
  assert.equal(frozen.asset_type_code, 'schema');
  assert.equal(frozen.type_schema_version, 'eaagp.schema/v1');
  assert.equal(frozen.lifecycle_state, 'FROZEN');
  const frozenEvent = (await admin.query(
    `SELECT to_state FROM asset_lifecycle_event WHERE asset_version_id = $1 AND to_state = 'FROZEN'`,
    [ROOT_VERSION_ID],
  )).rows;
  assert.equal(frozenEvent.length, 1);
  const definitionType = (await admin.query(
    'SELECT asset_type_code FROM asset_definition WHERE id = $1',
    [ROOT_SCHEMA_ID],
  )).rows[0];
  assert.equal(definitionType.asset_type_code, 'schema');
  const again = await call('POST', `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/versions`, {
    version: '1.0.0', tenantId: TENANT, schema: rootSchema,
  });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal(codeOf(again.body), 'SCHEMA_VERSION_ALREADY_EXISTS');
  const frozenAfter = (await admin.query('SELECT content_digest FROM asset_version WHERE id = $1', [ROOT_VERSION_ID])).rows[0];
  assert.equal(frozenAfter.content_digest, rootDigest);

  const importRow = (await admin.query(
    'SELECT imported_version_id, imported_digest FROM schema_imports WHERE schema_version_id = $1',
    [ROOT_VERSION_ID],
  )).rows;
  assert.equal(importRow.length, 1);
  assert.equal(importRow[0].imported_version_id, IMPORTED_VERSION_ID);
  assert.equal(importRow[0].imported_digest, importedDigest);
  const closure = await resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT });
  assert.equal(closure.contentIntegrity.recomputedDigest, rootDigest);
  assert.equal(closure.importClosure.imports[0].importedDigest, importedDigest);
  assert.equal(closure.importClosure.imports[0].contentDigest, importedDigest);
  assert.equal(closure.seed.code, 'schema');

  const validation = await call('POST', `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/validate`, {
    tenantId: TENANT,
    subjectVersionId: ROOT_VERSION_ID,
    candidateVersionId: IMPORTED_VERSION_ID,
    mode: 'backward',
  });
  assert.equal(validation.status, 200, JSON.stringify(validation.body));
  assert.equal(validation.body.subjectVersionId, ROOT_VERSION_ID);
  assert.equal(validation.body.subjectDigest, rootDigest);
  assert.equal(validation.body.candidateDigest, importedDigest);
  assert.notEqual(validation.body.status, 'PENDING');
  assert.ok(validation.body.validationId);

  const providerAsset = await call('POST', '/api/v1/assets', {
    id: PROVIDER_ID, kind: 'mcp-server', canonicalKind: 'tool', name: 'QMS MCP Server', tenantId: TENANT,
  });
  assert.equal(providerAsset.status, 200, JSON.stringify(providerAsset.body));
  const providerFreeze = await call('POST', `/api/v1/assets/${PROVIDER_ID}/versions`, {
    version: '1.0.0', schema: buildQmsMcpServerV1Content(),
  });
  assert.equal(providerFreeze.status, 200, JSON.stringify(providerFreeze.body));
  const providerDigest = (await admin.query('SELECT content_digest FROM asset_version WHERE id = $1', [PROVIDER_VERSION_ID])).rows[0].content_digest;
  await publishAssetVersion(PROVIDER_ID, PROVIDER_VERSION_ID, '1.0.0', providerDigest);

  const toolAsset = await call('POST', '/api/v1/assets', {
    id: QMS_TOOL_ID, kind: 'tool', name: 'QMS quality records search tool', tenantId: TENANT,
  });
  assert.equal(toolAsset.status, 200, JSON.stringify(toolAsset.body));
  const toolFreeze = await call('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
    version: '1.0.0',
    schema: buildQmsToolV2Content({ providerAssetId: PROVIDER_ID, providerAssetVersionId: PROVIDER_VERSION_ID }),
  });
  assert.equal(toolFreeze.status, 200, JSON.stringify(toolFreeze.body));
  const toolDigest = (await admin.query('SELECT content_digest FROM asset_version WHERE id = $1', [TOOL_VERSION_ID])).rows[0].content_digest;
  await publishAssetVersion(QMS_TOOL_ID, TOOL_VERSION_ID, '1.0.0', toolDigest);

  await admin.query(
    `INSERT INTO connector (id, name, type, tenant_id, secret_ref, endpoint_ref, data_scope, risk_level)
     VALUES ($1,'Conn Schema Verify','mcp',$2,'secret://conn/schema-verify','endpoint://schema-verify', '{"tables":["orders"]}'::jsonb, 'LOW')`,
    [CONNECTOR_ID, TENANT],
  );
  const binding = await call('POST', `/api/v1/tools/${encodeURIComponent(QMS_TOOL_ID)}/bindings`, {
    connectorId: CONNECTOR_ID,
    toolVersionId: TOOL_VERSION_ID,
    schemaVersionId: ROOT_VERSION_ID,
    runtimeBinding: { schemaVersionId: ROOT_VERSION_ID },
  });
  assert.equal(binding.status, 200, JSON.stringify(binding.body));
  assert.equal(binding.body.schemaVersionId, ROOT_VERSION_ID);

  const role = await call('POST', '/api/v1/roles', { id: ROLE_ID, name: 'ACX Schema Verify Role', tenantId: TENANT });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const rolePackage = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.schema.verify', toolDeny: [] },
    assets: { tools: [{ versionId: TOOL_VERSION_ID }] },
  });
  assert.equal(rolePackage.status, 200, JSON.stringify(rolePackage.body));
  assert.equal(rolePackage.body.id, ROLE_PACKAGE_ID);

  const toolBuild = await call('POST', '/api/v1/tool-build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(toolBuild.status, 200, JSON.stringify(toolBuild.body));
  const toolSchemas = toolBuild.body.artifact.dependency_manifest?.schemas ?? [];
  assert.equal(toolSchemas.length, 1);
  assert.equal(toolSchemas[0].assetVersionId, ROOT_VERSION_ID);
  assert.equal(toolSchemas[0].digest, rootDigest);
  // 响应顶层 dependencyManifest 仍是 tools 闭包，不含 schemas。落库列才带 schemas。
  assert.equal(Object.hasOwn(toolBuild.body.dependencyManifest ?? {}, 'schemas'), false);
  assert.equal(toolBuild.body.artifact.content_digest, digestContent({
    schemaVersion: 'eaagp.tool-build-artifact/v1',
    patch: toolBuild.body.artifact.dependency_manifest.patch,
    tools: toolBuild.body.dependencyManifest.tools,
    closureDigest: toolBuild.body.dependencyManifest.closureDigest,
  }));
  const toolEvaluation = await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.schema.verify.toolsonly',
    artifactId: toolBuild.body.artifact.id,
    datasetVersion: 'ds.acx.schema.verify.toolsonly',
    gateVersion: 'artifact-technical-gate-v1',
  });
  const toolChecks = Array.isArray(toolEvaluation.body?.checks) ? toolEvaluation.body.checks : [];
  const toolFailed = toolChecks.filter((item) => item && item.passed === false).map((item) => item.key);
  assert.equal(toolEvaluation.status, 200, JSON.stringify(toolEvaluation.body));
  assert.equal(toolEvaluation.body.status, 'failed');
  assert.deepEqual(toolFailed, ['reproducibleBuild']);

  const build = await call('POST', '/api/v1/build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  artifactId = build.body.id;
  artifactDigest = build.body.content_digest;
  const canonicalSchemas = build.body.dependency_manifest?.schemas ?? [];
  assert.equal(canonicalSchemas.length, 1);
  assert.equal(canonicalSchemas[0].assetVersionId, ROOT_VERSION_ID);
  assert.equal(canonicalSchemas[0].digest, rootDigest);
  const canonicalPayload = buildArtifactContentDigestPayload(build.body);
  assert.equal(Object.hasOwn(canonicalPayload, 'schemas'), false);
  assert.equal(digestContent(canonicalPayload), artifactDigest);
  const schemaDigestEmbedded = JSON.stringify(build.body.dependency_manifest ?? {}).includes(rootDigest);

  const release = await call('POST', '/api/v1/package-releases', { id: RELEASE_ID, artifactId });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  assert.equal(release.body.status, 'PENDING_APPROVAL');
  assert.equal(release.body.content_digest, artifactDigest);

  const httpEvaluation = await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.schema.verify.http',
    artifactId,
    datasetVersion: 'ds.acx.schema.verify',
    gateVersion: 'artifact-technical-gate-v1',
    releaseId: RELEASE_ID,
  });
  const httpChecks = Array.isArray(httpEvaluation.body?.checks) ? httpEvaluation.body.checks : [];
  const httpFailed = httpChecks.filter((item) => item && item.passed === false).map((item) => item.key);
  assert.equal(httpEvaluation.status, 200, JSON.stringify(httpEvaluation.body));
  assert.equal(httpEvaluation.body.status, 'passed', JSON.stringify(httpFailed));
  assert.equal(httpChecks.find((item) => item.key === 'reproducibleBuild')?.passed, true);
  const evaluationSource = 'http';

  const approved = await call('POST', `/api/v1/package-releases/${RELEASE_ID}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, 'APPROVED');
  assert.equal(approved.body.approved_by, 'dev');
  assert.equal(approved.body.evaluation_run_id, httpEvaluation.body.id);

  const digestBefore = (await admin.query(
    'SELECT content_digest, compiled_digest, source_digest FROM asset_version WHERE id = $1',
    [ROOT_VERSION_ID],
  )).rows[0];
  const issued = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`);
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const schemaEntries = issued.body.manifest.entries.filter((entry) => entry.type === 'SCHEMA');
  assert.equal(schemaEntries.length, 1);
  releaseEntry = schemaEntries[0];
  assert.equal(releaseEntry.ref, ROOT_SCHEMA_ID);
  assert.equal(releaseEntry.assetVersionId, ROOT_VERSION_ID);
  assert.equal(releaseEntry.version, '1.0.0');
  assert.equal(releaseEntry.digest, rootDigest);
  assert.equal(releaseEntry.metadata.contentDigest, rootDigest);
  assert.equal(releaseEntry.metadata.seed.code, 'schema');
  assert.equal(releaseEntry.metadata.seed.typeSchemaVersion, 'eaagp.schema/v1');
  assert.equal(releaseEntry.metadata.seed.dialect, 'json-schema');
  assert.equal(releaseEntry.metadata.seed.dialectVersion, '2020-12');
  assert.equal(releaseEntry.metadata.imports[0].importedDigest, importedDigest);
  assert.equal(releaseEntry.metadata.imports[0].contentDigest, importedDigest);

  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(issued.body.manifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );
  const active = await getActiveReleaseManifest(pool, RELEASE_ID);
  assert.equal(active.manifest.entries.find((entry) => entry.type === 'SCHEMA').digest, rootDigest);
  const digestAfter = (await admin.query(
    'SELECT content_digest, compiled_digest, source_digest FROM asset_version WHERE id = $1',
    [ROOT_VERSION_ID],
  )).rows[0];
  assert.deepEqual(digestAfter, digestBefore);

  const consumable = Number((await admin.query(
    "SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state = 'release.CONSUMABLE'",
  )).rows[0].n);
  assert.equal(consumable, 0);

  const reference = await call('GET', `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/release-reference?tenantId=${TENANT}`);
  assert.equal(reference.status, 200, JSON.stringify(reference.body));
  assert.equal(reference.body.releaseEntry.digest, rootDigest);
  assert.equal(reference.body.releaseEntry.metadata.seed.code, 'schema');

  const matrix = {
    postgres: `${boot.version.server_version} encoding=${boot.version.server_encoding} applied=${boot.migrated.applied}`,
    create: { assetId: IMPORTED_SCHEMA_ID, kind: created.kind, canonicalKind: created.canonical_kind, tenantId: created.tenant_id, status: created.status },
    typedConfig: {
      seedCode: seed.code,
      typeSchemaVersion: seed.typeSchemaVersion,
      dialect: seed.dialect,
      dialectVersion: seed.dialectVersion,
      manifestType: seed.manifestType,
      validatorId: seed.validatorId,
      versionAssetTypeCode: frozen.asset_type_code,
      versionTypeSchemaVersion: frozen.type_schema_version,
      versionTypeColumns: frozen.asset_type_code && frozen.type_schema_version ? 'present' : 'gap',
    },
    freeze: {
      versionId: ROOT_VERSION_ID,
      lifecycleState: frozen.lifecycle_state,
      lifecycleProjection: frozen.lifecycle_state === 'FROZEN' ? 'present' : 'gap',
      repeatStatus: again.status,
      repeatCode: codeOf(again.body),
      digestUnchanged: true,
    },
    digest: { contentDigest: rootDigest, recomputed: closure.contentIntegrity.recomputedDigest },
    dependency: {
      importedVersionId: IMPORTED_VERSION_ID,
      importedDigest,
      matchesContentDigest: importRow[0].imported_digest === importedDigest,
      closureDigest: closure.importClosure.closureDigest,
    },
    verification: {
      validationId: validation.body.validationId,
      status: validation.body.status,
      result: validation.body.result,
      subjectDigest: validation.body.subjectDigest,
    },
    buildArtifact: {
      artifactId,
      contentDigest: artifactDigest,
      schemaDigestEmbedded,
      schemaPointer: 'dependency_manifest.schemas',
      schemaVersionId: ROOT_VERSION_ID,
      toolBuildArtifactId: toolBuild.body.artifact.id,
      toolBuildSchemaDigest: toolSchemas[0].digest,
      toolEvaluationState: toolEvaluation.body?.status ?? null,
      toolFailedChecks: toolFailed,
    },
    release: {
      releaseId: RELEASE_ID,
      packageStatus: approved.body.status,
      approvedBy: approved.body.approved_by,
      entryDigest: releaseEntry.digest,
      seedCode: releaseEntry.metadata.seed.code,
      seedTypeSchemaVersion: releaseEntry.metadata.seed.typeSchemaVersion,
      consumablePointers: consumable,
      evaluationSource,
      httpEvaluationStatus: httpEvaluation.status,
      httpEvaluationState: httpEvaluation.body?.status ?? null,
      httpEvaluationCode: codeOf(httpEvaluation.body),
      httpFailedChecks: httpFailed,
    },
  };
  console.log(`SCHEMA_MATRIX ${JSON.stringify(matrix)}`);
}, { timeout: 180_000 });

test('反向：缺种子行时 release-reference 与冻结都拒绝，方言漂移在事务内拒绝', async () => {
  await admin.query('CREATE TEMP TABLE acx_seed_type AS SELECT * FROM asset_type WHERE code = $1', ['schema']);
  await admin.query("CREATE TEMP TABLE acx_seed_schema AS SELECT * FROM asset_type_schema WHERE asset_type_code = 'schema'");
  try {
    await admin.query("DELETE FROM asset_type_schema WHERE asset_type_code = 'schema'");
    await admin.query("DELETE FROM asset_type WHERE code = 'schema'");
    const missing = await call('GET', `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/release-reference?tenantId=${TENANT}`);
    assert.equal(missing.status, 409, JSON.stringify(missing.body));
    assert.equal(codeOf(missing.body), 'SCHEMA_SEED_MISSING');
    const leaked = JSON.stringify(missing.body);
    assert.equal(leaked.includes(rootDigest), false);
    assert.equal(leaked.includes(importedDigest), false);
    const seedlessId = 'schema.acx.verify.seedless';
    const freezeMissing = await call('POST', '/api/v1/schemas', {
      id: seedlessId,
      name: 'Seedless',
      version: '1.0.0',
      tenantId: TENANT,
      schema: { type: 'object' },
    });
    assert.equal(freezeMissing.status, 409, JSON.stringify(freezeMissing.body));
    assert.equal(codeOf(freezeMissing.body), 'SCHEMA_SEED_MISSING');
    const leftoverDefinition = (await admin.query('SELECT id FROM asset_definition WHERE id=$1', [seedlessId])).rows[0];
    const leftoverVersion = (await admin.query('SELECT id FROM asset_version WHERE asset_id=$1', [seedlessId])).rows[0];
    assert.equal(leftoverDefinition, undefined);
    assert.equal(leftoverVersion, undefined);
    console.log(`SCHEMA_NEGATIVE ${JSON.stringify({ case: 'missing-seed', status: missing.status, code: codeOf(missing.body), freezeStatus: freezeMissing.status, freezeCode: codeOf(freezeMissing.body), definitionRows: 0, versionRows: 0 })}`);
  } finally {
    await admin.query('INSERT INTO asset_type SELECT * FROM acx_seed_type');
    await admin.query('INSERT INTO asset_type_schema SELECT * FROM acx_seed_schema');
    await admin.query('DROP TABLE acx_seed_type');
    await admin.query('DROP TABLE acx_seed_schema');
  }
  const restored = await resolveSchemaSeedRow(pool);
  assert.equal(restored.dialectVersion, '2020-12');

  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    await tx.query(
      `UPDATE asset_type_schema
          SET json_schema = jsonb_set(json_schema, '{x-schema-dialect-version}', '"2019-09"'::jsonb)
        WHERE asset_type_code = 'schema' AND schema_version = 'eaagp.schema/v1'`,
    );
    await assert.rejects(
      resolveSchemaSeedRow(tx),
      (error) => error.status === 409 && error.code === 'SCHEMA_SEED_DIALECT_MISMATCH',
    );
    await tx.query('ROLLBACK');
  } finally {
    tx.release();
  }
});

test('反向：imported_digest 不符被写路径和 Release 闭包拒绝', async () => {
  const badDigest = sha('schema-verify-import-mismatch');
  const writeReject = await call('POST', `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/imports`, {
    tenantId: TENANT,
    schemaVersionId: ROOT_VERSION_ID,
    importedVersionId: IMPORTED_VERSION_ID,
    importedDigest: badDigest,
  });
  assert.equal(writeReject.status, 409, JSON.stringify(writeReject.body));
  assert.equal(codeOf(writeReject.body), 'SCHEMA_IMPORT_DIGEST_MISMATCH');
  const createReject = await call('POST', '/api/v1/schemas', {
    id: 'schema.acx.verify.badcreate',
    version: '1.0.0',
    tenantId: TENANT,
    schema: { type: 'object' },
    imports: [{ versionId: IMPORTED_VERSION_ID, importedDigest: badDigest }],
  });
  assert.equal(createReject.status, 409, JSON.stringify(createReject.body));
  assert.equal(codeOf(createReject.body), 'SCHEMA_IMPORT_DIGEST_MISMATCH');
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM asset_definition WHERE id = 'schema.acx.verify.badcreate'")).rows[0].n, 0);

  const mismatchRelease = 'rel.acx.schema.verify.mismatch';
  const created = await call('POST', '/api/v1/package-releases', { id: mismatchRelease, artifactId });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const mismatchEval = await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.schema.verify.mismatch',
    artifactId,
    datasetVersion: 'ds.acx.schema.verify',
    gateVersion: 'artifact-technical-gate-v1',
    releaseId: mismatchRelease,
  });
  assert.equal(mismatchEval.status, 200, JSON.stringify(mismatchEval.body));
  assert.equal(mismatchEval.body.status, 'passed');
  const approved = await call('POST', `/api/v1/package-releases/${mismatchRelease}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.evaluation_run_id, mismatchEval.body.id);

  await admin.query(
    'UPDATE schema_imports SET imported_digest = $3 WHERE schema_version_id = $1 AND imported_version_id = $2',
    [ROOT_VERSION_ID, IMPORTED_VERSION_ID, badDigest],
  );
  try {
    await assert.rejects(
      resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT }),
      (error) => error.status === 409 && error.code === 'SCHEMA_IMPORT_DIGEST_MISMATCH' && error.details?.expected === importedDigest && error.details?.actual === badDigest,
    );
    await assert.rejects(
      issueReleaseManifest(pool, { releaseId: mismatchRelease, createdBy: 'dev' }),
      (error) => error.status === 409 && error.code === 'SCHEMA_IMPORT_DIGEST_MISMATCH',
    );
    const rows = Number((await admin.query('SELECT count(*)::int AS n FROM release_manifest WHERE release_id = $1', [mismatchRelease])).rows[0].n);
    assert.equal(rows, 0);
    console.log(`SCHEMA_NEGATIVE ${JSON.stringify({ case: 'digest-mismatch', write: writeReject.status, issue: 'SCHEMA_IMPORT_DIGEST_MISMATCH', manifestRows: 0 })}`);
  } finally {
    await admin.query(
      'UPDATE schema_imports SET imported_digest = $3 WHERE schema_version_id = $1 AND imported_version_id = $2',
      [ROOT_VERSION_ID, IMPORTED_VERSION_ID, importedDigest],
    );
  }
  const recovered = await resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT });
  assert.equal(recovered.contentIntegrity.contentDigest, rootDigest);
});

test('反向：自导入与链式自导入被拒绝', async () => {
  const self = await call('POST', `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/imports`, {
    tenantId: TENANT, schemaVersionId: ROOT_VERSION_ID, importedVersionId: ROOT_VERSION_ID,
  });
  assert.equal(self.status, 422, JSON.stringify(self.body));
  assert.equal(codeOf(self.body), 'SCHEMA_IMPORT_SELF');
  const createSelf = await call('POST', '/api/v1/schemas', {
    id: 'schema.acx.verify.self',
    version: '1.0.0',
    tenantId: TENANT,
    schema: { type: 'object' },
    imports: [{ versionId: 'schema.acx.verify.self@1.0.0' }],
  });
  assert.equal(createSelf.status, 422, JSON.stringify(createSelf.body));
  assert.equal(codeOf(createSelf.body), 'SCHEMA_IMPORT_SELF');
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM asset_definition WHERE id = 'schema.acx.verify.self'")).rows[0].n, 0);
  await assert.rejects(
    admin.query(
      `INSERT INTO schema_imports (id, tenant_id, schema_version_id, imported_version_id, imported_digest, required)
       VALUES ('simp.acx.verify.self', $1, $2, $2, $3, true)`,
      [TENANT, ROOT_VERSION_ID, rootDigest],
    ),
    (error) => error.code === '23514',
  );

  const cycle = await call('POST', `/api/v1/schemas/${encodeURIComponent(IMPORTED_SCHEMA_ID)}/imports`, {
    tenantId: TENANT,
    schemaVersionId: IMPORTED_VERSION_ID,
    importedVersionId: ROOT_VERSION_ID,
    importedDigest: rootDigest,
  });
  assert.equal(cycle.status, 400, JSON.stringify(cycle.body));
  assert.equal(codeOf(cycle.body), 'SCHEMA_IMPORT_CYCLE');
  assert.equal((await admin.query(
    'SELECT count(*)::int AS n FROM schema_imports WHERE schema_version_id = $1 AND imported_version_id = $2',
    [IMPORTED_VERSION_ID, ROOT_VERSION_ID],
  )).rows[0].n, 0);

  const cyclicEntry = structuredClone(releaseEntry);
  cyclicEntry.metadata.imports = [
    {
      schemaVersionId: ROOT_VERSION_ID, importedAssetId: IMPORTED_SCHEMA_ID, importedVersionId: IMPORTED_VERSION_ID,
      importedVersion: '1.0.0', importedDigest, contentDigest: importedDigest, required: true,
    },
    {
      schemaVersionId: IMPORTED_VERSION_ID, importedAssetId: ROOT_SCHEMA_ID, importedVersionId: ROOT_VERSION_ID,
      importedVersion: '1.0.0', importedDigest: rootDigest, contentDigest: rootDigest, required: true,
    },
  ];
  assert.throws(
    () => assertSchemaReleaseEntry(cyclicEntry),
    (error) => error.status === 400 && error.code === 'SCHEMA_IMPORT_CYCLE',
  );

  await admin.query(
    `INSERT INTO schema_imports (id, tenant_id, schema_version_id, imported_version_id, imported_digest, required)
     VALUES ('simp.acx.verify.cycle', $1, $2, $3, $4, true)`,
    [TENANT, IMPORTED_VERSION_ID, ROOT_VERSION_ID, rootDigest],
  );
  try {
    await assert.rejects(
      resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT }),
      (error) => error.status === 400 && error.code === 'SCHEMA_IMPORT_CYCLE',
    );
    console.log(`SCHEMA_NEGATIVE ${JSON.stringify({ case: 'self-and-chain', self: 'SCHEMA_IMPORT_SELF', chain: 'SCHEMA_IMPORT_CYCLE' })}`);
  } finally {
    await admin.query("DELETE FROM schema_imports WHERE id = 'simp.acx.verify.cycle'");
  }
});

test('反向：认证开启时跨租户读取 release-reference 不泄漏 Digest', async () => {
  const previous = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  try {
    const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: [TENANT], defaultTenantId: TENANT };
    const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
    const noTenant = { userId: 'u.no-tenant', roles: ['operator'], tenantIds: [] };
    const path = `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/release-reference`;
    const leakMarkers = [rootDigest, importedDigest, IMPORTED_SCHEMA_ID, 'contentIntegrity', 'releaseEntry', 'importClosure'];
    const assertNoLeak = (body) => {
      const serialized = JSON.stringify(body ?? null);
      for (const marker of leakMarkers) assert.equal(serialized.includes(marker), false, serialized);
    };
    const own = await call('GET', path, undefined, { 'x-test-auth': JSON.stringify(ownerA) });
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.equal(own.body.releaseEntry.digest, rootDigest);

    const hidden = await call('GET', path, undefined, { 'x-test-auth': JSON.stringify(memberB) });
    assert.equal(hidden.status, 404, JSON.stringify(hidden.body));
    assert.equal(codeOf(hidden.body), 'ASSET_NOT_FOUND');
    assertNoLeak(hidden.body);

    const selected = await call('GET', `${path}?tenantId=${encodeURIComponent(TENANT)}`, undefined, { 'x-test-auth': JSON.stringify(memberB) });
    assert.equal(selected.status, 403, JSON.stringify(selected.body));
    assert.equal(codeOf(selected.body), 'TENANT_ACCESS_DENIED');
    assertNoLeak(selected.body);

    const none = await call('GET', path, undefined, { 'x-test-auth': JSON.stringify(noTenant) });
    assert.equal(none.status, 403, JSON.stringify(none.body));
    assert.equal(codeOf(none.body), 'TENANT_MEMBERSHIP_REQUIRED');
    assertNoLeak(none.body);
    console.log(`SCHEMA_NEGATIVE ${JSON.stringify({
      case: 'cross-tenant',
      owner: own.status,
      hidden: hidden.status,
      selected: selected.status,
      noTenant: none.status,
    })}`);
  } finally {
    process.env.AUTH_DISABLED = previous;
  }
});
