// ACX-A-TYPE-KNOWLEDGE.VERIFY：Knowledge 矩阵八行（隔离库实跑）。
//
// 八行：创建、类型化配置、版本冻结、Digest、依赖、验证、BuildArtifact、Release。
// Release 的 KNOWLEDGE 条目必须带齐五项引用。缺任一字段则签发失败，不写 release_manifest。
// 外部 ACL 被当成 PDP 跳过时拒绝。外部正文不进入 BuildArtifact。
//
// 本文件不写 artifact_release_pointer，也不把 package_release 标成 release.CONSUMABLE。
// ADR-0019 必须保持 proposed。
//
// 数据库：Windows 用一次性 Docker postgres:16（本机中文用户名会让 embedded initdb 失败）。
// 非 Windows 用 embedded-postgres。真实 RAGFlow 不在本文件范围，验证探针走进程内 mock。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { generateKeyPairSync } from 'node:crypto';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { issueReleaseManifest, registerAssetProduction, verifyReleaseManifest } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerDependencyGovernanceRoutes } from '../src/dependencies/routes.ts';
import { registerV1 } from '../src/v1.ts';
import { KNOWLEDGE_ERROR_CODES } from '../src/knowledge/knowledge-contract.ts';
import {
  KNOWLEDGE_RELEASE_REFERENCE_FIELDS,
  assertKnowledgeProjectionOmitsExternalBody,
  parseKnowledgeReleaseReference,
} from '../src/knowledge/knowledge-release-reference.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import {
  TENANT,
  buildKnowledgeFixture,
  engineConfig,
} from './p1-knowledge-fixtures.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_knowledge_verify_test';
const USER = 'mfg';
const PASS = 'mfg';
const exec = promisify(execFile);

const ASSET_ID = 'knowledge.acx.verify';
const VERSION = '1.0.0';
const VERSION_ID = `${ASSET_ID}@${VERSION}`;
const TOOL_ASSET_ID = 'tool.acx.verify.dep';
const TOOL_VERSION_ID = `${TOOL_ASSET_ID}@${VERSION}`;
const ROLE_ID = 'role.acx.knowledge.verify';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const RELEASE_ID = 'rel.acx.knowledge.verify';
const NEGATIVE_RELEASE_ID = 'rel.acx.knowledge.verify.missing';
const PROVIDER = 'ragflow-provider@1.2.0';
const EXTERNAL_BODY = 'EXTERNAL-BODY-DO-NOT-COPY-acx-knowledge-verify';
const ADR_PATH = join(HERE, '../../docs/adr/0019-context-provider-vs-context-forge.md');

let epg;
let dockerName;
let pool;
let app;
let fixture;
let pgVersion = '';
let contentDigest = '';
let verificationDigest = '';
let artifactId = '';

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

async function call(method, url, payload, headers) {
  const response = await app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
    ...(headers ? { headers } : {}),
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
  if (process.platform !== 'win32') {
    const port = await freePort();
    const pgDir = join(tmpdir(), `acx-kn-verify-${process.pid}`);
    epg = new EmbeddedPostgres({
      databaseDir: pgDir, user: USER, password: PASS, port, persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    return { port, pgDir };
  }
  dockerName = `acx-kn-verify-${process.pid}`;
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

function probe() {
  return {
    schemaVersion: 'eaagp.knowledge-verify/v1',
    query: 'doc-001 doc-002',
    topK: 5,
    expectDocumentIds: ['doc-001'],
    expectMinChunks: 2,
    engineIndexVersionExpect: 'same-as-build',
  };
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.RAGFLOW_MODE = 'mock';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-kn-verify-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const started = await startDatabase();
  const client = new Client({ host: '127.0.0.1', port: started.port, user: USER, password: PASS, database: DB });
  await client.connect();
  try {
    const versionRow = (await client.query('SELECT version() AS full, current_setting(\'server_version\') AS server')).rows[0];
    pgVersion = `${versionRow.server} | ${versionRow.full}`;
    console.log(`[acx-knowledge-verify] postgres ${pgVersion}`);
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
  await app.ready();
  fixture = buildKnowledgeFixture({
    description: EXTERNAL_BODY,
    artifactId: `art.${ASSET_ID}`,
  });
}, { timeout: 180_000 });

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
  const created = await call('POST', '/api/v1/assets', {
    id: ASSET_ID, kind: 'knowledge', name: 'ACX knowledge verify', tenantId: TENANT,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const definition = (await pool.query('SELECT id, kind, tenant_id, asset_type_code FROM asset_definition WHERE id=$1', [ASSET_ID])).rows[0];
  assert.equal(definition.kind, 'knowledge');
  assert.equal(definition.tenant_id, TENANT);

  const frozen = await call('POST', `/api/v1/assets/${ASSET_ID}/versions`, {
    version: VERSION,
    schema: fixture.content,
    documentManifestLines: fixture.lines,
  });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const version = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0];
  assert.equal(version.lifecycle_state, 'FROZEN');
  assert.equal(version.asset_type_code, 'knowledge');
  assert.equal(version.type_schema_version, 'eaagp.knowledge/v2');
  assert.equal(version.schema.schemaVersion, 'eaagp.knowledge/v2');
  assert.equal(version.schema.parser.parserId, fixture.content.parser.parserId);
  assert.equal(version.schema.chunking.strategy, fixture.content.chunking.strategy);
  assert.equal(version.schema.acl.aclRef, fixture.content.acl.aclRef);
  assert.equal(version.schema.retrieval.mode, fixture.content.retrieval.mode);
  assert.equal(JSON.stringify(version.schema).includes('"documents"'), false);
  assert.equal(JSON.stringify(version.schema).includes('"chunks"'), false);
  contentDigest = version.content_digest;
  assert.equal(contentDigest, fixture.contentDigest);
  const freezeEvent = (await pool.query(
    "SELECT to_state, content_digest FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='FROZEN'",
    [VERSION_ID],
  )).rows[0];
  assert.equal(freezeEvent.content_digest, contentDigest);
  const compiled = (await pool.query(
    "SELECT kind, digest FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED'",
    [VERSION_ID],
  )).rows[0];
  assert.equal(compiled.digest, fixture.documentManifestDigest);
  const view = await call('GET', `/api/v1/knowledge/versions/${encodeURIComponent(VERSION_ID)}`);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.body.digestMatches, true);
  assert.equal(view.body.contentDigestRecomputed, contentDigest);

  const freezeDeps = (await pool.query('SELECT deps FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0].deps;
  assert.deepEqual(freezeDeps, [], 'knowledge freeze still writes an empty deps array');
  const tool = await call('POST', '/api/v1/assets', {
    id: TOOL_ASSET_ID, kind: 'tool', name: 'ACX knowledge verify tool', tenantId: TENANT,
  });
  assert.equal(tool.status, 200, JSON.stringify(tool.body));
  const toolVersion = await call('POST', `/api/v1/assets/${TOOL_ASSET_ID}/versions`, {
    version: VERSION,
    schema: { runtimeToolName: 'acx.verify.lookup' },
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

  const evaluated = await call('POST', `/api/v1/knowledge/versions/${encodeURIComponent(VERSION_ID)}/evaluate`, {
    datasetVersion: 'ds.acx.knowledge.verify',
    reason: 'ACX-A-TYPE-KNOWLEDGE.VERIFY dependency closure',
  });
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  assert.equal(evaluated.body.status, 'passed');
  const dependency = (evaluated.body.checks ?? []).find((check) => check.key === 'dependencyClosure');
  assert.equal(dependency.passed, true);
  assert.deepEqual(dependency.missing ?? [], []);
  const dependencyRows = (await pool.query(
    'SELECT target_version_id, relation_type FROM asset_dependencies WHERE source_version_id=$1 ORDER BY target_version_id',
    [VERSION_ID],
  )).rows;
  assert.deepEqual(dependencyRows, [{ target_version_id: TOOL_VERSION_ID, relation_type: 'hard' }]);
  const dependencyCount = dependencyRows.length;

  const published = await call('POST', `/api/v1/assets/${ASSET_ID}/versions/${VERSION}/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const publishedRow = (await pool.query('SELECT lifecycle_state, content_digest FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0];
  assert.equal(publishedRow.lifecycle_state, 'PUBLISHED');
  assert.equal(publishedRow.content_digest, contentDigest);

  const built = await call('POST', `/api/v1/knowledge/versions/${encodeURIComponent(VERSION_ID)}/index-builds`, {
    providerRef: PROVIDER,
    engineConfig: engineConfig(),
    verificationProbe: probe(),
  }, { 'idempotency-key': 'idem.acx.knowledge.verify' });
  assert.equal(built.status, 201, JSON.stringify(built.body));
  assert.equal(built.body.status, 'BUILT');
  assert.equal(built.body.adapterMode, 'mock');
  assert.equal(built.body.contentDigest, contentDigest);
  const verified = await call('POST', `/api/v1/knowledge/index-builds/${built.body.indexBuildId}/verify`, {});
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.status, 'VERIFIED');
  assert.match(verified.body.verificationDigest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(verified.body.verificationProbe.failures, []);
  verificationDigest = verified.body.verificationDigest;
  const indexPublished = await call('POST', `/api/v1/knowledge/index-builds/${built.body.indexBuildId}/publish`, {});
  assert.equal(indexPublished.status, 200, JSON.stringify(indexPublished.body));
  assert.equal(indexPublished.body.status, 'PUBLISHED');
  const digestAfterIndex = (await pool.query('SELECT content_digest FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0];
  assert.equal(digestAfterIndex.content_digest, contentDigest);

  const role = await call('POST', '/api/v1/roles', {
    id: ROLE_ID, name: 'ACX Knowledge Verify Role', tenantId: TENANT,
  });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const packaged = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.knowledge.verify' },
    assets: { knowledge: [{ versionId: VERSION_ID }] },
  });
  assert.equal(packaged.status, 200, JSON.stringify(packaged.body));
  assert.equal(packaged.body.id, ROLE_PACKAGE_ID);

  const artifact = await call('POST', '/api/v1/build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(artifact.status, 200, JSON.stringify(artifact.body));
  artifactId = artifact.body.id;
  const stored = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', [artifactId])).rows[0];
  assert.deepEqual(stored.dependency_manifest.knowledge, [{
    assetId: ASSET_ID,
    assetVersionId: VERSION_ID,
    version: VERSION,
    digest: contentDigest,
  }]);
  assert.equal(JSON.stringify(stored.dependency_manifest).includes(EXTERNAL_BODY), false);
  assert.equal(JSON.stringify(stored.profile_bundle_refs).includes(EXTERNAL_BODY), false);
  assert.doesNotThrow(() => assertKnowledgeProjectionOmitsExternalBody(stored, EXTERNAL_BODY));

  const evaluation = await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.knowledge.verify',
    artifactId,
    datasetVersion: 'ds.acx.knowledge.verify.artifact',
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
    manifestId: 'rmf.acx.knowledge.verify',
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const knowledge = issued.body.manifest.entries.find((entry) => entry.type === 'KNOWLEDGE');
  assert.ok(knowledge, 'ReleaseManifest must carry a KNOWLEDGE entry');
  assert.equal(JSON.stringify(knowledge).includes(EXTERNAL_BODY), false);
  const parsed = parseKnowledgeReleaseReference(knowledge);
  assert.deepEqual(Object.keys(parsed).sort(), [...KNOWLEDGE_RELEASE_REFERENCE_FIELDS].sort());
  assert.deepEqual(parsed, {
    provider: PROVIDER,
    exactVersion: VERSION,
    identity: VERSION_ID,
    contentIntegrity: contentDigest,
    verificationResult: verificationDigest,
  });
  assert.equal(knowledge.delivery, 'REFERENCE');
  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(issued.body.manifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );
  const digestAfterRelease = (await pool.query('SELECT content_digest FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0];
  assert.equal(digestAfterRelease.content_digest, contentDigest);

  const consumable = Number((await pool.query(
    "SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state='release.CONSUMABLE'",
  )).rows[0].n);
  assert.equal(consumable, 0);
  const adr = readFileSync(ADR_PATH, 'utf8');
  assert.match(adr, /状态：proposed/);

  console.log(`[acx-knowledge-verify] matrix ${JSON.stringify({
    postgres: pgVersion,
    create: { assetId: definition.id, kind: definition.kind, tenantId: definition.tenant_id },
    typedConfig: {
      typeSchemaVersion: version.type_schema_version,
      schemaVersion: version.schema.schemaVersion,
      parserId: version.schema.parser.parserId,
      chunking: version.schema.chunking.strategy,
      aclRef: version.schema.acl.aclRef,
      retrieval: version.schema.retrieval.mode,
    },
    freeze: { lifecycleState: 'FROZEN', eventDigest: freezeEvent.content_digest, artifactKind: compiled.kind },
    digest: { contentDigest, digestMatches: true, unchangedAfterRelease: true },
    dependency: {
      form: 'resolved-edge',
      emptySetOnly: false,
      freezeDeps: [],
      sourceVersionId: VERSION_ID,
      targetVersionId: TOOL_VERSION_ID,
      targetKind: 'tool',
      relationType: 'hard',
      dependencyClosure: true,
      assetDependencyCount: dependencyCount,
    },
    verification: {
      indexBuildId: built.body.indexBuildId,
      status: 'PUBLISHED',
      verificationDigest,
      adapterMode: 'mock',
      realRagflow: 'NOT RUN',
    },
    buildArtifact: {
      artifactId,
      knowledge: stored.dependency_manifest.knowledge,
      externalBodyCopied: false,
    },
    release: {
      releaseId: RELEASE_ID,
      packageStatus: approved.body.status,
      fields: parsed,
      consumablePointers: consumable,
      adr0019: 'proposed',
    },
  })}`);
});

test('反向：缺任一引用字段则不能进入 Release', async () => {
  const evaluation = await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.acx.knowledge.verify.missing',
    artifactId,
    datasetVersion: 'ds.acx.knowledge.verify.artifact',
  });
  assert.equal(evaluation.status, 200, JSON.stringify(evaluation.body));
  assert.equal(evaluation.body.status, 'passed');
  const release = await call('POST', '/api/v1/package-releases', { id: NEGATIVE_RELEASE_ID, artifactId });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  const approved = await call('POST', `/api/v1/package-releases/${NEGATIVE_RELEASE_ID}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));

  const cases = [
    {
      field: 'provider',
      apply: () => pool.query(`UPDATE knowledge_index_build SET provider_ref='' WHERE asset_version_id=$1`, [VERSION_ID]),
      restore: () => pool.query(`UPDATE knowledge_index_build SET provider_ref=$2 WHERE asset_version_id=$1`, [VERSION_ID, PROVIDER]),
    },
    {
      field: 'exactVersion',
      apply: () => pool.query(`UPDATE asset_version SET version='latest' WHERE id=$1`, [VERSION_ID]),
      restore: () => pool.query(`UPDATE asset_version SET version=$2 WHERE id=$1`, [VERSION_ID, VERSION]),
    },
    {
      field: 'identity',
      apply: () => pool.query(`UPDATE asset_version SET version='1.0.1' WHERE id=$1`, [VERSION_ID]),
      restore: () => pool.query(`UPDATE asset_version SET version=$2 WHERE id=$1`, [VERSION_ID, VERSION]),
    },
    {
      field: 'contentIntegrity',
      apply: () => pool.query(`UPDATE asset_version SET content_digest=NULL WHERE id=$1`, [VERSION_ID]),
      restore: () => pool.query(`UPDATE asset_version SET content_digest=$2 WHERE id=$1`, [VERSION_ID, contentDigest]),
    },
    {
      field: 'verificationResult',
      apply: () => pool.query(`UPDATE knowledge_index_build SET verification_digest=NULL WHERE asset_version_id=$1`, [VERSION_ID]),
      restore: () => pool.query(`UPDATE knowledge_index_build SET verification_digest=$2 WHERE asset_version_id=$1`, [VERSION_ID, verificationDigest]),
    },
  ];

  for (const item of cases) {
    await item.apply();
    try {
      const issued = await call('POST', `/api/v1/releases/${NEGATIVE_RELEASE_ID}/release-manifests`, {
        manifestId: `rmf.acx.knowledge.verify.missing.${item.field}`,
      });
      assert.equal(issued.status, 422, JSON.stringify(issued.body));
      assert.equal(issued.body.error.code, KNOWLEDGE_ERROR_CODES.REFERENCE_INCOMPLETE);
      const rows = Number((await pool.query(
        'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
        [NEGATIVE_RELEASE_ID],
      )).rows[0].n);
      assert.equal(rows, 0, item.field);
      // ITEM-126：HTTP 错误信封也带 details.missingField，值为实际缺失的引用字段。
      assert.equal(issued.body.error.details?.missingField, item.field, JSON.stringify(issued.body));
      let missingField = null;
      await assert.rejects(
        () => issueReleaseManifest(pool, { releaseId: NEGATIVE_RELEASE_ID, createdBy: 'dev' }),
        (error) => {
          assert.equal(error.status, 422);
          assert.equal(error.code, KNOWLEDGE_ERROR_CODES.REFERENCE_INCOMPLETE);
          missingField = error.details?.missingField ?? null;
          assert.equal(missingField, item.field);
          return true;
        },
      );
      const rowsAfter = Number((await pool.query(
        'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
        [NEGATIVE_RELEASE_ID],
      )).rows[0].n);
      assert.equal(rowsAfter, 0, item.field);
      console.log(`[acx-knowledge-verify] missing ${JSON.stringify({
        field: item.field,
        httpStatus: issued.status,
        code: issued.body.error.code,
        httpMissingField: issued.body.error.details?.missingField ?? null,
        missingField,
        manifestRows: rowsAfter,
      })}`);
    } finally {
      await item.restore();
    }
  }
});

test('反向：外部 ACL 当作 PDP 跳过时拒绝，复制正文的请求也被拒绝', async () => {
  await pool.query(
    `UPDATE role_package_assets SET resolved_config=$2::jsonb WHERE role_package_id=$1 AND asset_version_id=$3`,
    [ROLE_PACKAGE_ID, JSON.stringify({ required: true, skipPdp: true }), VERSION_ID],
  );
  try {
    const issued = await call('POST', `/api/v1/releases/${NEGATIVE_RELEASE_ID}/release-manifests`, {
      manifestId: 'rmf.acx.knowledge.verify.acl',
    });
    assert.equal(issued.status, 422, JSON.stringify(issued.body));
    assert.equal(issued.body.error.code, KNOWLEDGE_ERROR_CODES.EXTERNAL_ACL_NOT_AUTHORITY);
    // ITEM-126 范围守卫：其它错误码不因本次改动新增 details 字段。
    assert.equal(issued.body.error.details, undefined);
    const rows = Number((await pool.query(
      'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
      [NEGATIVE_RELEASE_ID],
    )).rows[0].n);
    assert.equal(rows, 0);
    console.log(`[acx-knowledge-verify] acl ${JSON.stringify({
      status: issued.status,
      code: issued.body.error.code,
      manifestRows: rows,
    })}`);
  } finally {
    await pool.query(
      `UPDATE role_package_assets SET resolved_config='{}'::jsonb WHERE role_package_id=$1 AND asset_version_id=$2`,
      [ROLE_PACKAGE_ID, VERSION_ID],
    );
  }

  await pool.query(
    `UPDATE role_package_assets SET resolved_config=$2::jsonb WHERE role_package_id=$1 AND asset_version_id=$3`,
    [ROLE_PACKAGE_ID, JSON.stringify({ required: true, copyBody: EXTERNAL_BODY }), VERSION_ID],
  );
  try {
    const issued = await call('POST', `/api/v1/releases/${NEGATIVE_RELEASE_ID}/release-manifests`, {
      manifestId: 'rmf.acx.knowledge.verify.body',
    });
    assert.equal(issued.status, 422, JSON.stringify(issued.body));
    assert.equal(issued.body.error.code, KNOWLEDGE_ERROR_CODES.EXTERNAL_BODY_FORBIDDEN);
    assert.equal(issued.body.error.details, undefined);
    const rows = Number((await pool.query(
      'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
      [NEGATIVE_RELEASE_ID],
    )).rows[0].n);
    assert.equal(rows, 0);
    const stored = (await pool.query('SELECT dependency_manifest FROM build_artifact WHERE id=$1', [artifactId])).rows[0];
    assert.equal(JSON.stringify(stored.dependency_manifest).includes(EXTERNAL_BODY), false);
    console.log(`[acx-knowledge-verify] body ${JSON.stringify({
      status: issued.status,
      code: issued.body.error.code,
      manifestRows: rows,
      buildArtifactContainsExternalBody: false,
    })}`);
  } finally {
    await pool.query(
      `UPDATE role_package_assets SET resolved_config='{}'::jsonb WHERE role_package_id=$1 AND asset_version_id=$2`,
      [ROLE_PACKAGE_ID, VERSION_ID],
    );
  }
});
