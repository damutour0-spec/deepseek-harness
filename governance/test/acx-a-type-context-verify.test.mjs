// ACX-A-TYPE-CONTEXT.VERIFY：Context 矩阵八行（隔离库实跑）。
//
// 八行：创建、类型化配置、版本冻结、Digest、依赖、验证、BuildArtifact 或等价产物、Release。
// Release 的 CONTEXT 条目必须带齐五项引用。缺任一字段则签发失败（409），不写 release_manifest。
// materialized=false 的等价产物是那五项字段，不是外部正文。实时 resolve 不产生新 AssetVersion。
//
// 发布时由产品路径把 passed 评估投影回 asset_version.eval_status，RolePackage 组包原生读取该投影。
// 本文件不写 artifact_release_pointer，也不把 package_release 标成 release.CONSUMABLE。
// ADR-0019 必须保持 proposed。不改 node-agent。
//
// 数据库：Windows 默认用一次性 Docker postgres:16（本机中文用户名会让 embedded initdb 失败）；
// 无 Docker 时可设 ACX_CONTEXT_VERIFY_PG=embedded 使用 embedded-postgres（UTF8 失败则回退 SQL_ASCII）。
// 非 Windows 用 embedded-postgres。真实 RAGFlow / ContextForge 不在本文件范围。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

import { issueReleaseManifest, registerAssetProduction, verifyReleaseManifest } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { digestContent } from '../src/compiler.ts';
import { registerContextStudio } from '../src/context-studio.ts';
import { contextProviderContentDigest } from '../src/context/context-provider-contract.ts';
import {
  CONTEXT_REFERENCE_CLOSURE_ERROR_CODES,
  assertContextReferenceEntry,
  contextReferenceVerificationDigest,
} from '../src/context/context-reference-closure.ts';
import { registerDependencyGovernanceRoutes } from '../src/dependencies/routes.ts';
import { buildSessionManifest, verifySessionManifest } from '../src/delivery/session-manifest.ts';
import { keyIdForPublicKey, loadReleaseSigningConfig } from '../src/release-signing.ts';
import { registerV1 } from '../src/v1.ts';
import { bootEmbeddedPostgres, embeddedDataDir } from './embedded-pg-lifecycle.mjs';
import { loadSessionEntries } from '../../node-agent/session-loader.mjs';

const exec = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_context_verify_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';
const ADR_PATH = join(HERE, '../../docs/adr/0019-context-provider-vs-context-forge.md');

const ASSET_ID = 'context.acx.verify';
const VERSION = '1.0.0';
const VERSION_ID = `${ASSET_ID}@${VERSION}`;
const PROVIDER_ID = 'cp.acx-context-verify';
const PROVIDER_REF = 'acx-context-verify@1.0.0';
const TOOL_ASSET_ID = 'tool.acx.context.verify.dep';
const TOOL_VERSION_ID = `${TOOL_ASSET_ID}@${VERSION}`;
const ROLE_ID = 'role.acx.context.verify';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const RELEASE_ID = 'rel.acx.context.verify';
const NEGATIVE_RELEASE_ID = 'rel.acx.context.verify.missing';
const FOREIGN_BODY = 'EXTERNAL-BODY-DO-NOT-COPY-acx-context-verify';

let epg;
let dockerName;
let pool;
let app;
let pgVersion = '';
let contentDigest = '';
let verificationDigest = '';
let evaluationRunId = '';
let artifactId = '';
let positiveManifest = null;
let sessionBuilt = null;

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

function bodyOf(response) {
  const text = response.body;
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function call(method, url, payload) {
  const response = await app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: response.statusCode, body: bodyOf(response) };
}

async function applyMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

async function waitForPostgres(port) {
  const deadline = Date.now() + 40_000;
  let lastError;
  while (Date.now() < deadline) {
    const client = new Client({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB });
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  throw lastError ?? new Error('postgres did not become ready');
}

async function startDatabase() {
  if (process.platform !== 'win32' || process.env.ACX_CONTEXT_VERIFY_PG === 'embedded') {
    const pgDir = embeddedDataDir(HERE, 'acx-context-verify');
    const base = { user: USER, password: PASS, persistent: false };
    try {
      epg = await bootEmbeddedPostgres({
        ...base,
        databaseDir: pgDir,
        port: await freePort(),
        initdbFlags: ['--locale=C', '--encoding=UTF8'],
      });
    } catch (error) {
      const detail = `${error?.message ?? ''}`;
      if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
      epg = await bootEmbeddedPostgres({
        ...base,
        databaseDir: `${pgDir}-sqlascii`,
        port: await freePort(),
        initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
      });
    }
    await epg.createDatabase(DB);
    return { port: epg.options.port, pgDir: epg.options.databaseDir };
  }
  dockerName = `acx-ctx-verify-${process.pid}`;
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
  await waitForPostgres(port);
  return { port, pgDir: null };
}

function providerBody(extra = {}) {
  return {
    id: PROVIDER_ID,
    name: 'ACX context verify',
    sourceKind: 'request-facts',
    supportedScopes: [],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    assetId: ASSET_ID,
    assetVersion: VERSION,
    providerRef: PROVIDER_REF,
    tenantId: TENANT,
    ...extra,
  };
}

async function manifestRows(releaseId) {
  return Number((await pool.query(
    'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
    [releaseId],
  )).rows[0].n);
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-ctx-verify-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const started = await startDatabase();
  const client = new Client({ host: '127.0.0.1', port: started.port, user: USER, password: PASS, database: DB });
  await client.connect();
  try {
    const versionRow = (await client.query("SELECT version() AS full, current_setting('server_version') AS server")).rows[0];
    pgVersion = `${versionRow.server} | ${versionRow.full}`;
    console.log(`[acx-context-verify] postgres ${pgVersion}`);
    await applyMigrations(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: '127.0.0.1', port: started.port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerAssetProduction(app, pool);
  registerDependencyGovernanceRoutes(app, pool);
  registerContextStudio(app, pool);
  await app.ready();
}, { timeout: 300_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dockerName) await exec('docker', ['rm', '-f', dockerName]).catch(() => {});
  if (epg?.options?.databaseDir) {
    try { rmSync(epg.options.databaseDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows handles may release late. */ }
  }
});

test('八行：创建、类型化配置、冻结、Digest、依赖、验证、BuildArtifact、Release', async () => {
  const created = await call('POST', '/api/v1/context-providers', providerBody({ publish: false }));
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.assetization.state, 'FROZEN');
  assert.equal(created.body.assetization.assetVersionId, VERSION_ID);
  assert.equal(created.body.assetization.delivery, 'REFERENCE');
  const definition = (await pool.query(
    'SELECT id, kind, canonical_kind, tenant_id, asset_type_code FROM asset_definition WHERE id=$1',
    [ASSET_ID],
  )).rows[0];
  assert.equal(definition.kind, 'context');
  assert.equal(definition.canonical_kind, 'context');
  assert.equal(definition.tenant_id, TENANT);
  assert.equal(definition.asset_type_code, 'context');

  const version = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0];
  assert.equal(version.lifecycle_state, 'FROZEN');
  assert.equal(version.eval_status, 'unevaluated');
  assert.equal(version.asset_type_code, 'context');
  assert.equal(version.type_schema_version, 'eaagp.context/v1');
  assert.equal(version.schema.schemaVersion, 'eaagp.context/v1');
  assert.equal(version.schema.providerRef, PROVIDER_REF);
  assert.equal(version.schema.delivery, 'REFERENCE');
  assert.equal(version.schema.provider.sourceKind, 'request-facts');
  assert.equal(version.schema.provider.freshnessSeconds, 30);
  assert.equal(version.schema.accessScope, `tenant:${TENANT}`);
  assert.equal(JSON.stringify(version.schema).includes(FOREIGN_BODY), false);
  assert.equal(Object.hasOwn(version.schema, 'text'), false);
  assert.equal(Object.hasOwn(version.schema, 'chunks'), false);
  contentDigest = version.content_digest;
  assert.equal(contentDigest, contextProviderContentDigest(version.schema));
  const freezeEvents = (await pool.query(
    "SELECT to_state, content_digest FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='FROZEN'",
    [VERSION_ID],
  )).rows;
  assert.ok(freezeEvents.length >= 1);
  assert.ok(freezeEvents.every((row) => row.content_digest === contentDigest));
  const versionArtifacts = (await pool.query(
    'SELECT kind FROM asset_artifact WHERE asset_version_id=$1',
    [VERSION_ID],
  )).rows;
  const freezeDeps = version.deps;
  assert.deepEqual(freezeDeps, []);

  const tool = await call('POST', '/api/v1/assets', {
    id: TOOL_ASSET_ID, kind: 'tool', name: 'ACX context verify tool', tenantId: TENANT,
  });
  assert.equal(tool.status, 200, JSON.stringify(tool.body));
  const toolVersion = await call('POST', `/api/v1/assets/${TOOL_ASSET_ID}/versions`, {
    version: VERSION,
    schema: { runtimeToolName: 'acx.context.verify.lookup' },
    deps: [],
  });
  assert.equal(toolVersion.status, 200, JSON.stringify(toolVersion.body));
  const edge = await call('POST', '/api/v1/dependencies', {
    tenantId: TENANT,
    sourceVersionId: VERSION_ID,
    targetVersionId: TOOL_VERSION_ID,
    relationType: 'hard',
  });
  assert.equal(edge.status, 200, JSON.stringify(edge.body));
  assert.equal(edge.body.targetVersionId, TOOL_VERSION_ID);
  assert.equal(edge.body.relationType, 'hard');
  const dependencyRows = (await pool.query(
    'SELECT target_version_id, relation_type FROM asset_dependencies WHERE source_version_id=$1 ORDER BY target_version_id',
    [VERSION_ID],
  )).rows;
  assert.deepEqual(dependencyRows, [{ target_version_id: TOOL_VERSION_ID, relation_type: 'hard' }]);

  const published = await call('POST', `/api/v1/context-providers/${PROVIDER_ID}/bind-asset`, providerBody());
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.equal(published.body.assetization.state, 'PUBLISHED');
  const publishedRow = (await pool.query(
    'SELECT lifecycle_state, content_digest, eval_status, schema FROM asset_version WHERE id=$1',
    [VERSION_ID],
  )).rows[0];
  assert.equal(publishedRow.lifecycle_state, 'PUBLISHED');
  assert.equal(publishedRow.content_digest, contentDigest);
  assert.equal(JSON.stringify(publishedRow.schema).includes(FOREIGN_BODY), false);
  // 产品路径在发布时把 passed 评估投影回 eval_status，RolePackage 组包直接读取该投影。
  const evalStatusAtPublish = publishedRow.eval_status;
  assert.equal(evalStatusAtPublish, 'passed');
  const versionArtifactsAtPublish = (await pool.query(
    'SELECT kind FROM asset_artifact WHERE asset_version_id=$1',
    [VERSION_ID],
  )).rows;
  assert.equal(versionArtifactsAtPublish.length, 0);
  const evalRun = (await pool.query(
    `SELECT * FROM asset_evaluation_runs
      WHERE asset_version_id=$1 AND content_digest=$2 AND gate_version='context.provider-contract/1' AND status='passed'
      ORDER BY finished_at DESC NULLS LAST, created_at DESC LIMIT 1`,
    [VERSION_ID, contentDigest],
  )).rows[0];
  assert.ok(evalRun, 'publish must record a passed context.provider-contract/1 run');
  assert.ok(Array.isArray(evalRun.checks) && evalRun.checks.every((check) => check.status === 'passed'));
  evaluationRunId = evalRun.id;
  verificationDigest = contextReferenceVerificationDigest(evalRun);
  assert.match(verificationDigest, /^sha256:[0-9a-f]{64}$/);

  // 不再手工补 eval_status 投影：RolePackage 组包必须走产品原生路径（缺投影时应 409）。
  const role = await call('POST', '/api/v1/roles', {
    id: ROLE_ID, name: 'ACX Context Verify Role', tenantId: TENANT,
  });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const packaged = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.context.verify' },
    assets: { contexts: [{ versionId: VERSION_ID }] },
  });
  assert.equal(packaged.status, 200, JSON.stringify(packaged.body));
  assert.equal(packaged.body.id, ROLE_PACKAGE_ID);

  const artifact = await call('POST', '/api/v1/build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(artifact.status, 200, JSON.stringify(artifact.body));
  artifactId = artifact.body.id;
  const stored = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', [artifactId])).rows[0];
  assert.deepEqual(stored.dependency_manifest.contexts, [{
    assetId: ASSET_ID,
    assetVersionId: VERSION_ID,
    version: VERSION,
    digest: contentDigest,
  }]);
  assert.equal(JSON.stringify(stored.dependency_manifest).includes(FOREIGN_BODY), false);
  assert.equal(JSON.stringify(stored.profile_bundle_refs ?? null).includes(FOREIGN_BODY), false);

  const evaluation = await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.context.verify',
    artifactId,
    datasetVersion: 'ds.acx.context.verify.artifact',
  });
  assert.equal(evaluation.status, 200, JSON.stringify(evaluation.body));
  assert.equal(evaluation.body.status, 'passed', JSON.stringify(evaluation.body.checks ?? evaluation.body));
  const release = await call('POST', '/api/v1/package-releases', { id: RELEASE_ID, artifactId });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  assert.equal(release.body.status, 'PENDING_APPROVAL');
  const approved = await call('POST', `/api/v1/package-releases/${RELEASE_ID}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, 'APPROVED');

  const issued = await call('POST', `/api/v1/releases/${RELEASE_ID}/release-manifests`, {
    manifestId: 'rmf.acx.context.verify',
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  positiveManifest = issued.body.manifest;
  const contextEntry = positiveManifest.entries.find((entry) => entry.type === 'CONTEXT');
  assert.ok(contextEntry, 'ReleaseManifest must carry a CONTEXT entry');
  assert.equal(JSON.stringify(contextEntry).includes(FOREIGN_BODY), false);
  assert.doesNotThrow(() => assertContextReferenceEntry(contextEntry));
  assert.equal(contextEntry.providerRef, PROVIDER_REF);
  assert.equal(contextEntry.delivery, 'REFERENCE');
  assert.equal(contextEntry.version, VERSION);
  assert.equal(contextEntry.assetVersionId, VERSION_ID);
  assert.equal(contextEntry.indexBuildId, null);
  assert.equal(contextEntry.assetId, ASSET_ID);
  assert.equal(contextEntry.ref, ASSET_ID);
  assert.equal(contextEntry.digest, contentDigest);
  assert.equal(contextEntry.metadata.evaluationRunId, evaluationRunId);
  assert.equal(contextEntry.metadata.verificationDigest, verificationDigest);
  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(positiveManifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );
  const digestAfterRelease = (await pool.query('SELECT content_digest FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0];
  assert.equal(digestAfterRelease.content_digest, contentDigest);
  const versionCountAtRelease = Number((await pool.query('SELECT count(*)::int AS n FROM asset_version')).rows[0].n);

  const consumable = Number((await pool.query(
    "SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state='release.CONSUMABLE'",
  )).rows[0].n);
  assert.equal(consumable, 0);
  const adr = readFileSync(ADR_PATH, 'utf8');
  assert.match(adr, /状态：proposed/);

  const fields = {
    provider: contextEntry.providerRef,
    exactVersion: contextEntry.version,
    identity: contextEntry.assetVersionId,
    contentIntegrity: contextEntry.digest,
    verificationResult: contextEntry.metadata.verificationDigest,
  };
  console.log(`[acx-context-verify] matrix ${JSON.stringify({
    postgres: pgVersion,
    create: {
      assetId: definition.id,
      kind: definition.kind,
      canonicalKind: definition.canonical_kind,
      tenantId: definition.tenant_id,
      providerId: PROVIDER_ID,
    },
    typedConfig: {
      typeSchemaVersion: version.type_schema_version,
      assetTypeCode: version.asset_type_code,
      schemaVersion: version.schema.schemaVersion,
      providerRef: version.schema.providerRef,
      delivery: version.schema.delivery,
      sourceKind: version.schema.provider.sourceKind,
      freshnessSeconds: version.schema.provider.freshnessSeconds,
      accessScope: version.schema.accessScope,
    },
    freeze: {
      lifecycleState: 'FROZEN',
      eventDigest: freezeEvents[0].content_digest,
      frozenEventCount: freezeEvents.length,
      versionArtifactKinds: versionArtifacts.map((row) => row.kind),
    },
    digest: { contentDigest, recomputed: true, unchangedAfterRelease: true },
    dependency: {
      form: 'resolved-edge',
      emptySetOnly: false,
      freezeDeps: [],
      sourceVersionId: VERSION_ID,
      targetVersionId: TOOL_VERSION_ID,
      targetKind: 'tool',
      relationType: 'hard',
      assetDependencyCount: dependencyRows.length,
      buildArtifactContexts: stored.dependency_manifest.contexts,
    },
    verification: {
      evaluationRunId,
      gateVersion: 'context.provider-contract/1',
      status: 'passed',
      verificationDigest,
      evalStatusAtPublish,
      evalStatusProjectedByProduct: evalStatusAtPublish === 'passed',
      versionArtifactCountAtPublish: versionArtifactsAtPublish.length,
      realRagflow: 'NOT RUN',
      realContextForge: 'NOT RUN',
    },
    buildArtifact: {
      artifactId,
      contexts: stored.dependency_manifest.contexts,
      externalBodyCopied: false,
      versionArtifactCount: versionArtifactsAtPublish.length,
      nativeEndToEnd: true,
    },
    release: {
      releaseId: RELEASE_ID,
      packageStatus: approved.body.status,
      fields,
      consumablePointers: consumable,
      adr0019: 'proposed',
      nativeEndToEnd: true,
      assetVersionCount: versionCountAtRelease,
    },
  })}`);
});

test('反向：缺任一引用字段则 409 拒绝签发 ReleaseManifest', async () => {
  const evaluation = await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.context.verify.missing',
    artifactId,
    datasetVersion: 'ds.acx.context.verify.artifact',
  });
  assert.equal(evaluation.status, 200, JSON.stringify(evaluation.body));
  assert.equal(evaluation.body.status, 'passed', JSON.stringify(evaluation.body));
  const release = await call('POST', '/api/v1/package-releases', { id: NEGATIVE_RELEASE_ID, artifactId });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  const approved = await call('POST', `/api/v1/package-releases/${NEGATIVE_RELEASE_ID}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, 'APPROVED');

  const evalRun = (await pool.query('SELECT * FROM asset_evaluation_runs WHERE id=$1', [evaluationRunId])).rows[0];
  const cases = [
    {
      field: 'provider',
      code: 'CONTEXT_PROVIDER_ASSET_UNBOUND',
      apply: () => pool.query(`UPDATE context_provider_definitions SET status='disabled' WHERE id=$1`, [PROVIDER_ID]),
      restore: () => pool.query(`UPDATE context_provider_definitions SET status='active' WHERE id=$1`, [PROVIDER_ID]),
    },
    {
      field: 'exactVersion',
      code: 'CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED',
      apply: () => pool.query(`UPDATE asset_version SET lifecycle_state='FROZEN' WHERE id=$1`, [VERSION_ID]),
      restore: () => pool.query(`UPDATE asset_version SET lifecycle_state='PUBLISHED' WHERE id=$1`, [VERSION_ID]),
    },
    {
      field: 'identity',
      code: CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.CLOSURE_INCOMPLETE,
      apply: () => pool.query(`UPDATE context_provider_definitions SET asset_id=$2 WHERE id=$1`, [PROVIDER_ID, 'context.acx.verify.other']),
      restore: () => pool.query(`UPDATE context_provider_definitions SET asset_id=$2 WHERE id=$1`, [PROVIDER_ID, ASSET_ID]),
    },
    {
      field: 'contentIntegrity',
      code: CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.CONTENT_INTEGRITY_INVALID,
      apply: () => pool.query(`UPDATE asset_version SET content_digest=$2 WHERE id=$1`, [VERSION_ID, `sha256:${'0'.repeat(64)}`]),
      restore: () => pool.query(`UPDATE asset_version SET content_digest=$2 WHERE id=$1`, [VERSION_ID, contentDigest]),
    },
    {
      field: 'verification',
      code: CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.VERIFICATION_MISSING,
      apply: () => pool.query('DELETE FROM asset_evaluation_runs WHERE id=$1', [evaluationRunId]),
      restore: () => pool.query(
        `INSERT INTO asset_evaluation_runs
           (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)`,
        [evalRun.id, evalRun.tenant_id, evalRun.asset_version_id, evalRun.content_digest, evalRun.dataset_version,
          evalRun.gate_version, evalRun.status, JSON.stringify(evalRun.checks), evalRun.created_by, evalRun.finished_at],
      ),
    },
  ];

  for (const item of cases) {
    await item.apply();
    try {
      const issued = await call('POST', `/api/v1/releases/${NEGATIVE_RELEASE_ID}/release-manifests`, {
        manifestId: `rmf.acx.context.verify.missing.${item.field}`,
      });
      assert.equal(issued.status, 409, JSON.stringify(issued.body));
      assert.equal(issued.body.error.code, item.code);
      assert.equal(await manifestRows(NEGATIVE_RELEASE_ID), 0, item.field);
      let thrownMissingFields = null;
      await assert.rejects(
        () => issueReleaseManifest(pool, { releaseId: NEGATIVE_RELEASE_ID, createdBy: 'dev' }),
        (error) => {
          assert.equal(error.status, 409);
          assert.equal(error.code, item.code);
          thrownMissingFields = error.details?.missingFields ?? null;
          if (item.field === 'identity') assert.ok(thrownMissingFields?.includes('identity'), JSON.stringify(error.details));
          return true;
        },
      );
      assert.equal(await manifestRows(NEGATIVE_RELEASE_ID), 0, item.field);
      console.log(`[acx-context-verify] missing ${JSON.stringify({
        field: item.field,
        httpStatus: issued.status,
        code: issued.body.error.code,
        httpMissingFields: issued.body.error.details?.missingFields ?? null,
        thrownMissingFields,
        manifestRows: 0,
      })}`);
    } finally {
      await item.restore();
    }
  }

  const restored = await call('POST', `/api/v1/releases/${NEGATIVE_RELEASE_ID}/release-manifests`, {
    manifestId: 'rmf.acx.context.verify.missing.restored',
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.equal(restored.body.manifest.entries.find((entry) => entry.type === 'CONTEXT').metadata.evaluationRunId, evaluationRunId);
});

test('负向：Context 评估失败投影 eval_status=failed，不迁移生命周期', async () => {
  const providerId = 'cp.acx-context-fail';
  const assetId = 'context.acx.fail';
  const versionId = `${assetId}@1.0.0`;
  const providerRef = 'acx-context-fail@1.0.0';
  const created = await call('POST', '/api/v1/context-providers', {
    id: providerId,
    name: 'ACX context failure probe',
    sourceKind: 'request-facts',
    supportedScopes: [],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    assetId,
    assetVersion: '1.0.0',
    providerRef,
    tenantId: TENANT,
    publish: false,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const frozen = (await pool.query(
    'SELECT schema, content_digest, eval_status, lifecycle_state FROM asset_version WHERE id=$1',
    [versionId],
  )).rows[0];
  assert.equal(frozen.eval_status, 'unevaluated');
  assert.equal(frozen.lifecycle_state, 'FROZEN');
  // 声明 digest 自洽但 delivery 违反 REFERENCE 契约，触发真实评估失败。
  const broken = { ...frozen.schema, delivery: 'ARTIFACT' };
  const brokenDigest = contextProviderContentDigest(broken);
  await pool.query(
    'UPDATE asset_version SET schema=$2::jsonb, content_digest=$3 WHERE id=$1',
    [versionId, JSON.stringify(broken), brokenDigest],
  );
  const failed = await call('POST', `/api/v1/context-providers/${providerId}/bind-asset`, {
    assetId,
    assetVersion: '1.0.0',
    providerRef,
    sourceKind: 'request-facts',
    supportedScopes: [],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    tenantId: TENANT,
  });
  assert.equal(failed.status, 409, JSON.stringify(failed.body));
  assert.equal(failed.body.error.code, 'CONTEXT_PROVIDER_EVALUATION_FAILED');
  const after = (await pool.query(
    'SELECT eval_status, lifecycle_state FROM asset_version WHERE id=$1',
    [versionId],
  )).rows[0];
  assert.equal(after.eval_status, 'failed');
  assert.equal(after.lifecycle_state, 'FROZEN');
  const runs = (await pool.query(
    `SELECT status FROM asset_evaluation_runs
      WHERE asset_version_id=$1 AND content_digest=$2 AND gate_version='context.provider-contract/1'`,
    [versionId, brokenDigest],
  )).rows;
  assert.deepEqual(runs, [{ status: 'failed' }]);
});

test('回滚：评估投影事务异常时 ROLLBACK，eval_status 与评估行都不落库', async () => {
  const providerId = 'cp.acx-context-rollback';
  const assetId = 'context.acx.rollback';
  const versionId = `${assetId}@1.0.0`;
  const providerRef = 'acx-context-rollback@1.0.0';
  const body = {
    id: providerId,
    name: 'ACX context rollback probe',
    sourceKind: 'request-facts',
    supportedScopes: [],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    assetId,
    assetVersion: '1.0.0',
    providerRef,
    tenantId: TENANT,
    publish: false,
  };
  const created = await call('POST', '/api/v1/context-providers', body);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const before = (await pool.query(
    'SELECT eval_status, lifecycle_state FROM asset_version WHERE id=$1',
    [versionId],
  )).rows[0];
  assert.equal(before.eval_status, 'unevaluated');
  assert.equal(before.lifecycle_state, 'FROZEN');

  await pool.query(`
    CREATE OR REPLACE FUNCTION acx_fail_eval_projection() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NEW.id = '${versionId}' AND NEW.eval_status IS DISTINCT FROM OLD.eval_status THEN
        RAISE EXCEPTION 'probe eval projection rollback';
      END IF;
      RETURN NEW;
    END;
    $fn$
  `);
  await pool.query(`
    CREATE TRIGGER acx_fail_eval_projection
    BEFORE UPDATE ON asset_version
    FOR EACH ROW EXECUTE FUNCTION acx_fail_eval_projection()
  `);
  let failed;
  try {
    failed = await call('POST', `/api/v1/context-providers/${providerId}/bind-asset`, body);
  } finally {
    await pool.query('DROP TRIGGER IF EXISTS acx_fail_eval_projection ON asset_version');
    await pool.query('DROP FUNCTION IF EXISTS acx_fail_eval_projection()');
  }
  assert.equal(failed.status, 500, JSON.stringify(failed.body));
  const after = (await pool.query(
    'SELECT eval_status, lifecycle_state FROM asset_version WHERE id=$1',
    [versionId],
  )).rows[0];
  assert.equal(after.eval_status, 'unevaluated');
  assert.equal(after.lifecycle_state, 'FROZEN');
  const runs = (await pool.query(
    `SELECT id, status FROM asset_evaluation_runs
      WHERE asset_version_id=$1 AND gate_version='context.provider-contract/1'`,
    [versionId],
  )).rows;
  assert.deepEqual(runs, [], 'failed projection must roll back the evaluation run');
  const events = (await pool.query(
    "SELECT to_state FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state IN ('EVALUATED','PUBLISHED')",
    [versionId],
  )).rows;
  assert.deepEqual(events, [], 'failed evaluation transaction must not advance lifecycle');

  // 恢复后重绑可正常投影为 passed。
  const retried = await call('POST', `/api/v1/context-providers/${providerId}/bind-asset`, body);
  assert.equal(retried.status, 200, JSON.stringify(retried.body));
  const projected = (await pool.query(
    'SELECT eval_status, lifecycle_state FROM asset_version WHERE id=$1',
    [versionId],
  )).rows[0];
  assert.equal(projected.eval_status, 'passed');
  assert.equal(projected.lifecycle_state, 'PUBLISHED');
});

test('materialized=false：实时 resolve 不产生新 AssetVersion；外部正文不进 Manifest/DB', async () => {
  await pool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,'context.resolve',$3,'allow')`,
    ['context-runner', `context-provider:${PROVIDER_REF}`, TENANT],
  );
  const versionCountBefore = Number((await pool.query('SELECT count(*)::int AS n FROM asset_version')).rows[0].n);
  const artifactCountBefore = Number((await pool.query('SELECT count(*)::int AS n FROM asset_artifact')).rows[0].n);
  const versionIdsBefore = new Set((await pool.query('SELECT id FROM asset_version')).rows.map((row) => row.id));

  const resolved = await call('POST', `/api/v1/context-providers/${PROVIDER_ID}/resolve`, {
    principal: {
      kind: 'service', subjectId: 'svc.ctx-runner', userId: 'svc.ctx-runner',
      roles: ['context-runner'], scopes: [], tenantId: TENANT,
    },
    facts: [{ text: FOREIGN_BODY, sourceRef: 'mes.acx.external', version: 'v3', section: 'work' }],
  });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  assert.equal(resolved.body.delivery, 'REFERENCE');
  assert.equal(resolved.body.reference.assetId, ASSET_ID);
  assert.equal(resolved.body.reference.assetVersionId, VERSION_ID);
  assert.equal(resolved.body.reference.providerRef, PROVIDER_REF);
  assert.equal(resolved.body.reference.assetContentDigest, contentDigest);
  assert.equal(resolved.body.contextItems.length, 1);
  assert.equal(resolved.body.contextItems[0].text, FOREIGN_BODY);

  const versionIdsAfter = (await pool.query('SELECT id FROM asset_version')).rows.map((row) => row.id);
  assert.equal(versionIdsAfter.length, versionCountBefore);
  assert.deepEqual(new Set(versionIdsAfter), versionIdsBefore);
  const artifactCountAfter = Number((await pool.query('SELECT count(*)::int AS n FROM asset_artifact')).rows[0].n);
  assert.equal(artifactCountAfter, artifactCountBefore);

  const storedManifests = (await pool.query('SELECT manifest::text AS body FROM release_manifest')).rows;
  assert.equal(storedManifests.some((row) => row.body.includes(FOREIGN_BODY)), false);
  const versionSchemas = (await pool.query('SELECT schema::text AS body FROM asset_version')).rows;
  assert.equal(versionSchemas.some((row) => row.body.includes(FOREIGN_BODY)), false);
  const providerRows = (await pool.query('SELECT config::text AS body FROM context_provider_definitions')).rows;
  assert.equal(providerRows.some((row) => row.body.includes(FOREIGN_BODY)), false);
  const buildRows = (await pool.query('SELECT dependency_manifest::text AS body FROM build_artifact')).rows;
  assert.equal(buildRows.some((row) => row.body.includes(FOREIGN_BODY)), false);

  const releaseConfig = loadReleaseSigningConfig(process.env);
  const sessionKey = generateKeyPairSync('ed25519');
  const leaseKey = generateKeyPairSync('ed25519');
  const signing = {
    privateKey: sessionKey.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: sessionKey.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
  signing.keyId = keyIdForPublicKey(signing.publicKey);
  const leaseSigning = {
    privateKey: leaseKey.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: leaseKey.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
  leaseSigning.keyId = keyIdForPublicKey(leaseSigning.publicKey);
  sessionBuilt = buildSessionManifest({
    principal: { userId: 'u.acx.context.verify', orgPositionIds: ['pos.acx.context.verify'] },
    grant: {
      grantId: 'grant.acx.context.verify', tenantId: TENANT, status: 'ACTIVE', subject: { userId: 'u.acx.context.verify' },
      releaseId: RELEASE_ID, releaseContentDigest: positiveManifest.artifactDigest,
      allowedCapabilities: { skills: [], tools: [], contexts: [VERSION_ID], dataScopes: [] },
      revision: 1,
    },
    resource: {
      resourceId: 'dshres.acx.context.verify', tenantId: TENANT, status: 'REGISTERED',
      attestationDigest: digestContent('attestation.acx.context.verify'),
      attestationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      runtimeVersion: '0.2.1',
    },
    releaseManifest: positiveManifest,
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    policyVersion: 'pol.acx.context.verify',
    sessionId: 'ses.acx.context.verify', sessionManifestId: 'sman.acx.context.verify',
    nodeCapabilities: ['context.provider.v1'],
    signing,
    leaseSigning,
  });
  const sessionContext = sessionBuilt.manifest.entries.find((entry) => entry.type === 'CONTEXT');
  assert.equal(JSON.stringify(sessionContext).includes(FOREIGN_BODY), false);
  assert.equal(sessionContext.providerRef, PROVIDER_REF);
  assert.equal(sessionContext.assetVersionId, VERSION_ID);
  assert.equal(sessionContext.assetId, ASSET_ID);
  assert.equal(sessionContext.digest, contentDigest);
  assert.equal(sessionContext.metadata.evaluationRunId, evaluationRunId);
  assert.equal(sessionContext.metadata.verificationDigest, verificationDigest);
  const verified = verifySessionManifest(sessionBuilt.manifest, {
    trustedKeys: [{ keyId: signing.keyId, publicKey: signing.publicKey }],
    expectedResourceId: 'dshres.acx.context.verify',
    expectedTenantId: TENANT,
  });
  assert.equal(verified.ok, true, JSON.stringify(verified.failures));

  const artifactRoot = mkdtempSync(join(tmpdir(), 'acx-ctx-verify-node-'));
  try {
    const report = await loadSessionEntries({
      manifest: sessionBuilt.manifest,
      artifactRoot,
      applyConfig: async ({ entry, manifest }) => ({
        applied: true,
        digest: manifest?.runtimeConfig?.digest ?? entry.metadata?.runtimeConfigDigest ?? null,
        source: 'test-hook',
      }),
    });
    assert.equal(report.status, 'READY', JSON.stringify(report.failures));
    const record = report.loaded.find((item) => item.type === 'CONTEXT');
    assert.ok(record);
    assert.equal(record.materialized, false);
    assert.equal(record.registered, true);
    assert.equal(record.delivery, 'REFERENCE');
    assert.equal(record.path, undefined);
    assert.equal(record.providerRef, PROVIDER_REF);
    assert.equal(record.assetVersionId, VERSION_ID);
    assert.equal(record.assetId, ASSET_ID);
    assert.equal(record.digest, contentDigest);
    assert.equal(JSON.stringify(report).includes(FOREIGN_BODY), false);
    assert.equal(report.artifacts.some((item) => item.type === 'CONTEXT'), false);
    const fiveFields = {
      provider: record.providerRef,
      exactVersion: record.assetVersionId,
      identity: record.assetId,
      contentIntegrity: record.digest,
      verificationResult: sessionContext.metadata.verificationDigest,
    };
    assert.equal(fiveFields.provider, PROVIDER_REF);
    assert.equal(fiveFields.exactVersion, VERSION_ID);
    assert.equal(fiveFields.identity, ASSET_ID);
    assert.equal(fiveFields.contentIntegrity, contentDigest);
    assert.equal(fiveFields.verificationResult, verificationDigest);
    console.log(`[acx-context-verify] materialized ${JSON.stringify({
      materialized: false,
      registered: true,
      delivery: 'REFERENCE',
      newAssetVersions: 0,
      externalBodyInManifest: false,
      externalBodyInDb: false,
      fiveFields,
    })}`);
  } finally {
    rmSync(artifactRoot, { recursive: true, force: true });
  }
});
