// ACX-A-TYPE-ONTOLOGY.RELEASE-CLOSURE：Ontology 进入受控 Release 闭包（隔离库验收）。
//
// 正向：已发布的 Ontology 版本进入 ReleaseManifest 的 ONTOLOGY 条目，条目指向
//   不可变 assetVersionId / version / Digest，并能按这三项解析回 asset_version。
// 反向：只有编译 JSON、文件路径或 artifact id，latest，以及未 PUBLISHED 的精确版本，
//   不得记成 Release 条目；失败签发返回 422，不留 release_manifest 行，也不改旧 Digest。
//
// 数据库证据：
//   Windows 分支用一次性 Docker postgres:16（本机中文用户名会让 initdb 把 GBK 字节写进 UTF-8 bootstrap）。
//   非 Windows / 嵌入分支用 embedded-postgres@18.4.0-beta.17，即 embedded PostgreSQL 18.4；
//   数据目录取 os.tmpdir()/acx-ont-rel-<pid>（跨平台临时目录，不写死 Windows 路径）。
//   Linux 上的 embedded PostgreSQL 路径由 CI ubuntu-latest 覆盖。
// 不连接生产、不执行生产迁移、不改 node-agent。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { digestContent } from '../src/compiler.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { verifyReleaseManifest } from '../src/asset-production.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetLifecycleRoutes } from '../src/asset-lifecycle.ts';
import { registerOntologyDelivery } from '../src/ontology-delivery.ts';
import { buildSessionManifest } from '../src/delivery/session-manifest.ts';
import { loadOntologyArtifactForEntry } from '../src/delivery/session-artifact-content.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import { createDeliveryFixture } from './deliv-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_ontology_release_closure_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.ACX_ONTOLOGY_RELEASE_PGDATA
  || join(tmpdir(), `acx-ont-rel-${process.pid}`);
const TENANT = 'tenant-a';
const ONTOLOGY_ASSET = 'ontology.erp-kitting';
const ONTOLOGY_VERSION = '0.1.0';
const ONTOLOGY_VERSION_ID = `${ONTOLOGY_ASSET}@${ONTOLOGY_VERSION}`;
const ROLE_ID = 'role.acx.ontology.release';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const POSITIVE_RELEASE_ID = 'rel.acx.ontology.positive';

const TOOLS = [
  { assetId: 'tool.erp.query_work_order', versionId: 'assetv_erp_query_work_order_20261124', runtimeToolName: 'erp.query_work_order' },
  { assetId: 'tool.erp.query_work_order_materials', versionId: 'assetv_erp_query_work_order_materials_20261124', runtimeToolName: 'erp.query_work_order_materials' },
  { assetId: 'tool.erp.query_inventory_availability', versionId: 'assetv_erp_query_inventory_availability_20261124', runtimeToolName: 'erp.query_inventory_availability' },
  { assetId: 'tool.eaagp.check_kitting', versionId: 'assetv_eaagp_check_kitting_20261124', runtimeToolName: 'eaagp.check_kitting' },
  { assetId: 'tool.erp.update_work_order_status', versionId: 'assetv_erp_update_work_order_status_20261124', runtimeToolName: 'erp.update_work_order_status' },
];

const fixture = createDeliveryFixture();
const exec = promisify(execFile);
const D = (char) => `sha256:${char.repeat(64)}`;

let epg;
let dockerName;
let pool;
let app;
let sourceYaml;
let frozenDigest;
let artifactId;
let positiveManifest;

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
  return text ? JSON.parse(text) : null;
}

function errorCodeOf(response) {
  const body = bodyOf(response);
  return body?.error?.code ?? body?.code ?? null;
}

async function applyMigrations(client) {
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

async function seed(client) {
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
        description: `${tool.runtimeToolName} (ACX ontology release fixture)`,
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
     VALUES ($1,'Ontology','ERP kitting ontology','u.owner-a',$2,'draft','ontology','ontology')`,
    [ONTOLOGY_ASSET, TENANT],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,'ACX ontology release role',$2,'active')`,
    [ROLE_ID, TENANT],
  );
}

async function call(method, url, payload) {
  return app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
}

async function createRolePackage() {
  const assets = {
    skills: [],
    tools: TOOLS.map((tool) => ({ assetId: tool.assetId, versionId: tool.versionId })),
    knowledge: [],
    contexts: [],
  };
  const policies = { policyVersion: 'pol.acx.ontology', toolDeny: [] };
  const evaluation = {};
  const contentDigest = digestContent({ assets, policies, evaluation });
  await pool.query(
    `INSERT INTO role_package (id, role_id, version_label, runtime_requirements, assets, policies, evaluation, content_digest)
     VALUES ($1,$2,'1.0.0',$3::jsonb,$4::jsonb,$5::jsonb,'{}'::jsonb,$6)`,
    [
      ROLE_PACKAGE_ID, ROLE_ID,
      JSON.stringify({ runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' }),
      JSON.stringify(assets), JSON.stringify(policies), contentDigest,
    ],
  );
  for (const tool of TOOLS) {
    await pool.query(
      'INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ($1,$2,$3)',
      [ROLE_PACKAGE_ID, tool.versionId, 'tools'],
    );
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
    epg = new EmbeddedPostgres({
      databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    return port;
  }
  dockerName = `acx-ont-rel-${process.pid}`;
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
  return port;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-ont-rel-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const port = await startDatabase();
  const client = new Client({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB });
  await client.connect();
  try {
    const pgInfo = (await client.query(
      `SELECT version() AS version, current_setting('server_version') AS server_version, current_setting('server_encoding') AS server_encoding`,
    )).rows[0];
    console.log(`[evidence][env] ${pgInfo.version} server_version=${pgInfo.server_version} server_encoding=${pgInfo.server_encoding}`);
    await applyMigrations(client);
    await seed(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerAssetLifecycleRoutes(app, pool);
  registerOntologyDelivery(app, pool);
  await app.ready();
  sourceYaml = readFileSync(join(HERE, 'fixtures/ontology/p0-7-kitting.positive.yaml'), 'utf8').replace(/\r\n?/g, '\n');
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dockerName) await exec('docker', ['rm', '-f', dockerName]).catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows handles may release late. */ }
});

test('正向：可消费 Release 的 ONTOLOGY 条目解析到不可变版本与 Digest', async () => {
  const freeze = await call('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: ONTOLOGY_VERSION,
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool) => ({ toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
    },
  });
  assert.equal(freeze.statusCode, 200, freeze.body);
  const frozen = bodyOf(freeze);
  assert.equal(frozen.assetVersionId, ONTOLOGY_VERSION_ID);
  assert.equal(frozen.lifecycleState, 'FROZEN');
  assert.equal(frozen.contentDigest, frozen.compiledDigest);
  frozenDigest = frozen.compiledDigest;

  const evaluated = await call('POST', `/api/v1/ontology-versions/${encodeURIComponent(ONTOLOGY_VERSION_ID)}/evaluate`, {
    datasetVersion: 'ds.acx.ontology',
    gateVersion: 'ontology-technical-gate-v1',
  });
  assert.equal(evaluated.statusCode, 200, evaluated.body);
  const published = await call('POST', `/api/v1/asset-versions/${encodeURIComponent(ONTOLOGY_VERSION_ID)}/lifecycle`, { to: 'PUBLISHED' });
  assert.equal(published.statusCode, 200, published.body);
  assert.equal(bodyOf(published).state, 'PUBLISHED');

  await createRolePackage();
  const versionRow = (await pool.query('SELECT compiled_digest, content_digest FROM asset_version WHERE id=$1', [ONTOLOGY_VERSION_ID])).rows[0];
  const bind = await call('POST', `/api/v1/role-packages/${encodeURIComponent(ROLE_PACKAGE_ID)}/ontology-bindings`, {
    ontologies: [{ assetId: ONTOLOGY_ASSET, versionId: ONTOLOGY_VERSION_ID, compiledDigest: versionRow.compiled_digest }],
  });
  assert.equal(bind.statusCode, 200, bind.body);
  const build = await call('POST', `/api/v1/role-packages/${encodeURIComponent(ROLE_PACKAGE_ID)}/ontology-build-artifacts`, {});
  assert.equal(build.statusCode, 200, build.body);
  artifactId = bodyOf(build).artifact.id;

  const evaluation = await call('POST', '/api/v1/evaluation-runs', { artifactId, datasetVersion: 'ds.acx.ontology.artifact' });
  assert.equal(evaluation.statusCode, 200, evaluation.body);
  assert.equal(bodyOf(evaluation).status, 'passed', evaluation.body);
  const release = await call('POST', '/api/v1/package-releases', { artifactId, id: POSITIVE_RELEASE_ID });
  assert.equal(release.statusCode, 200, release.body);
  const approved = await call('POST', `/api/v1/package-releases/${POSITIVE_RELEASE_ID}/approve`);
  assert.equal(approved.statusCode, 200, approved.body);

  const digestBefore = (await pool.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [ONTOLOGY_VERSION_ID],
  )).rows[0];

  const issued = await call('POST', `/api/v1/releases/${POSITIVE_RELEASE_ID}/ontology-release-manifests`, {
    manifestId: 'rmf.acx.ontology.positive',
  });
  assert.equal(issued.statusCode, 200, issued.body);
  positiveManifest = bodyOf(issued).manifest;
  const ontologyEntries = positiveManifest.entries.filter((entry) => entry.type === 'ONTOLOGY');
  assert.equal(ontologyEntries.length, 1);
  const entry = ontologyEntries[0];
  assert.equal(entry.ref, ONTOLOGY_ASSET);
  assert.equal(entry.assetVersionId, ONTOLOGY_VERSION_ID);
  assert.equal(entry.version, ONTOLOGY_VERSION);
  assert.equal(entry.digest, frozenDigest);
  assert.equal(entry.metadata.contentDigest, frozenDigest);
  assert.equal(entry.compiledJson, undefined);
  assert.equal(entry.metadata.compiledJson, undefined);
  assert.equal(JSON.stringify(entry).includes('"objects"'), false);

  const resolved = (await pool.query(
    `SELECT id, version, content_digest, compiled_digest, lifecycle_state
       FROM asset_version WHERE id=$1 AND version=$2 AND content_digest=$3`,
    [entry.assetVersionId, entry.version, entry.digest],
  )).rows[0];
  assert.ok(resolved, 'Release ONTOLOGY entry must resolve to the immutable ontology version and digest');
  assert.equal(resolved.compiled_digest, entry.digest);
  assert.equal(resolved.lifecycle_state, 'PUBLISHED');

  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(positiveManifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );

  const session = buildSessionManifest({
    principal: fixture.principal,
    grant: fixture.grant({
      releaseId: POSITIVE_RELEASE_ID,
      releaseContentDigest: positiveManifest.releaseContentDigest,
      allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: ['QMS-READ'] },
    }),
    resource: fixture.resource(),
    releaseManifest: positiveManifest,
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    now: '2026-12-14T00:00:00.000Z',
    signing: fixture.sessionConfig,
    leaseSigning: fixture.leaseConfig,
    ontologyDelivery: true,
  });
  const sessionEntry = session.manifest.entries.find((item) => item.type === 'ONTOLOGY');
  assert.ok(sessionEntry);
  assert.equal(sessionEntry.version, ONTOLOGY_VERSION);
  assert.equal(sessionEntry.digest, frozenDigest);
  const loaded = await loadOntologyArtifactForEntry(pool, { releaseManifestId: positiveManifest.releaseManifestId }, sessionEntry);
  assert.equal(loaded.assetVersionId, ONTOLOGY_VERSION_ID);
  assert.equal(loaded.version, ONTOLOGY_VERSION);
  assert.equal(loaded.compiledDigest, frozenDigest);

  const digestAfter = (await pool.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(digestAfter.content_digest, digestBefore.content_digest);
  assert.equal(digestAfter.compiled_digest, digestBefore.compiled_digest);

  const artifact = (await pool.query(
    "SELECT artifact_id FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED'",
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  const artifactAsRelease = Number((await pool.query(
    'SELECT count(*)::int AS n FROM package_release WHERE id=$1',
    [artifact.artifact_id],
  )).rows[0].n);
  assert.equal(artifactAsRelease, 0, 'the compiled artifact id is not a Release');
}, { timeout: 180_000 });

test('反向：只有编译 JSON 或非 Release 引用不得记成 Release，且不改旧 Digest', async () => {
  const digestBefore = (await pool.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  const positiveRowsBefore = Number((await pool.query(
    'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0].n);
  const spec = (await pool.query(
    'SELECT compiled_json, compiled_digest FROM ontology_spec WHERE asset_version_id=$1',
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  const artifact = (await pool.query(
    "SELECT artifact_id, digest FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED'",
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  const pinned = (await pool.query(
    'SELECT evaluation_run_id, content_digest FROM package_release WHERE id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0];
  const pinnedRun = (await pool.query(
    'SELECT release_id, content_digest FROM evaluation_runs WHERE id=$1',
    [pinned.evaluation_run_id],
  )).rows[0];

  async function rejectReference(releaseId, reference, expectedCode) {
    const saved = (await pool.query('SELECT assets, content_digest FROM role_package WHERE id=$1', [ROLE_PACKAGE_ID])).rows[0];
    const nextAssets = { ...saved.assets, ontologies: [reference] };
    await pool.query('UPDATE role_package SET assets=$2::jsonb WHERE id=$1', [ROLE_PACKAGE_ID, JSON.stringify(nextAssets)]);
    try {
      const created = await call('POST', '/api/v1/package-releases', { artifactId, id: releaseId });
      assert.equal(created.statusCode, 200, created.body);
      assert.equal(bodyOf(created).content_digest, pinnedRun.content_digest);
      assert.equal(pinnedRun.release_id, null);
      await pool.query(
        `UPDATE package_release SET status='APPROVED', evaluation_run_id=$2 WHERE id=$1`,
        [releaseId, pinned.evaluation_run_id],
      );
      const manifestsBefore = Number((await pool.query('SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1', [releaseId])).rows[0].n);
      const issued = await call('POST', `/api/v1/releases/${releaseId}/ontology-release-manifests`, {});
      assert.equal(issued.statusCode, 422, issued.body);
      assert.equal(errorCodeOf(issued), expectedCode, issued.body);
      const manifestsAfter = Number((await pool.query('SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1', [releaseId])).rows[0].n);
      assert.equal(manifestsBefore, 0);
      assert.equal(manifestsAfter, 0, 'a rejected ontology reference must not leave a ReleaseManifest row');
    } finally {
      await pool.query(
        'UPDATE role_package SET assets=$2::jsonb, content_digest=$3 WHERE id=$1',
        [ROLE_PACKAGE_ID, JSON.stringify(saved.assets), saved.content_digest],
      );
    }
  }

  await rejectReference('rel.acx.ontology.compiled-json', {
    compiledJson: spec.compiled_json,
    digest: spec.compiled_digest,
  }, 'ONT_COMPILED_FILE_NOT_RELEASE');
  await rejectReference('rel.acx.ontology.compiled-path', 'ontology.compiled.json', 'ONT_COMPILED_FILE_NOT_RELEASE');
  await rejectReference('rel.acx.ontology.artifact-id', {
    artifactId: artifact.artifact_id,
    digest: artifact.digest,
  }, 'ONT_COMPILED_FILE_NOT_RELEASE');
  await rejectReference('rel.acx.ontology.latest', {
    assetId: ONTOLOGY_ASSET,
    versionId: `${ONTOLOGY_ASSET}@latest`,
  }, 'ONT_EXACT_DEPENDENCY_REQUIRED');

  const digestAfter = (await pool.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(digestAfter.content_digest, digestBefore.content_digest);
  assert.equal(digestAfter.compiled_digest, digestBefore.compiled_digest);
  assert.equal(digestAfter.content_digest, frozenDigest);
  const positiveRowsAfter = Number((await pool.query(
    'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0].n);
  assert.equal(positiveRowsAfter, positiveRowsBefore);
  const still = (await pool.query(
    "SELECT manifest FROM release_manifest WHERE release_id=$1 AND status='ACTIVE'",
    [POSITIVE_RELEASE_ID],
  )).rows[0].manifest;
  const stillEntry = still.entries.find((entry) => entry.type === 'ONTOLOGY');
  assert.equal(stillEntry.digest, frozenDigest);
  assert.equal(stillEntry.version, ONTOLOGY_VERSION);
  assert.equal(stillEntry.assetVersionId, ONTOLOGY_VERSION_ID);
}, { timeout: 180_000 });

test('反向：未 PUBLISHED 的精确版本经 role_package.assets 签发被拒，且不落 Release', async () => {
  const unpublishedId = `${ONTOLOGY_ASSET}@0.2.0`;
  const publishedDigestBefore = (await pool.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  const unpublishedFreeze = await call('POST', `/api/v1/assets/${encodeURIComponent(ONTOLOGY_ASSET)}/ontology-versions`, {
    version: '0.2.0',
    source: sourceYaml,
    dependencies: {
      tenantId: TENANT,
      tools: TOOLS.map((tool) => ({ toolRef: tool.runtimeToolName, assetId: tool.assetId, versionId: tool.versionId, tenantId: TENANT })),
    },
  });
  assert.equal(unpublishedFreeze.statusCode, 200, unpublishedFreeze.body);
  const unpublished = (await pool.query(
    'SELECT id, version, lifecycle_state, content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [unpublishedId],
  )).rows[0];
  assert.equal(unpublished.id, unpublishedId);
  assert.equal(unpublished.version, '0.2.0');
  assert.notEqual(unpublished.lifecycle_state, 'PUBLISHED');
  assert.match(unpublished.content_digest, /^sha256:[0-9a-f]{64}$/);

  const pinned = (await pool.query(
    'SELECT evaluation_run_id FROM package_release WHERE id=$1',
    [POSITIVE_RELEASE_ID],
  )).rows[0];
  const saved = (await pool.query('SELECT assets, content_digest FROM role_package WHERE id=$1', [ROLE_PACKAGE_ID])).rows[0];
  const stored = (await pool.query('SELECT assets FROM role_package WHERE id=$1', [ROLE_PACKAGE_ID])).rows[0];
  assert.equal(stored.assets.ontologies[0].versionId, ONTOLOGY_VERSION_ID);
  const nextAssets = {
    ...saved.assets,
    ontologies: [{ assetId: ONTOLOGY_ASSET, versionId: unpublishedId, compiledDigest: unpublished.compiled_digest }],
  };
  await pool.query('UPDATE role_package SET assets=$2::jsonb WHERE id=$1', [ROLE_PACKAGE_ID, JSON.stringify(nextAssets)]);
  const releaseId = 'rel.acx.ontology.not-published';
  try {
    const bound = (await pool.query('SELECT assets FROM role_package WHERE id=$1', [ROLE_PACKAGE_ID])).rows[0];
    assert.equal(bound.assets.ontologies[0].versionId, unpublishedId);
    const created = await call('POST', '/api/v1/package-releases', { artifactId, id: releaseId });
    assert.equal(created.statusCode, 200, created.body);
    await pool.query(
      `UPDATE package_release SET status='APPROVED', evaluation_run_id=$2 WHERE id=$1`,
      [releaseId, pinned.evaluation_run_id],
    );
    const issued = await call('POST', `/api/v1/releases/${releaseId}/ontology-release-manifests`, {});
    assert.equal(issued.statusCode, 422, issued.body);
    assert.equal(errorCodeOf(issued), 'ONT_MANIFEST_ENTRY_INVALID', issued.body);
    assert.equal(bodyOf(issued).error.details.assetVersionId, unpublishedId);
    assert.notEqual(bodyOf(issued).error.details.lifecycleState, 'PUBLISHED');
    const manifests = Number((await pool.query(
      'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
      [releaseId],
    )).rows[0].n);
    assert.equal(manifests, 0, 'a non-published exact ontology version must not leave a ReleaseManifest row');
  } finally {
    await pool.query(
      'UPDATE role_package SET assets=$2::jsonb, content_digest=$3 WHERE id=$1',
      [ROLE_PACKAGE_ID, JSON.stringify(saved.assets), saved.content_digest],
    );
  }

  const unpublishedAfter = (await pool.query(
    'SELECT content_digest, compiled_digest, lifecycle_state FROM asset_version WHERE id=$1',
    [unpublishedId],
  )).rows[0];
  assert.equal(unpublishedAfter.content_digest, unpublished.content_digest);
  assert.equal(unpublishedAfter.compiled_digest, unpublished.compiled_digest);
  assert.notEqual(unpublishedAfter.lifecycle_state, 'PUBLISHED');
  const publishedAfter = (await pool.query(
    'SELECT content_digest, compiled_digest FROM asset_version WHERE id=$1',
    [ONTOLOGY_VERSION_ID],
  )).rows[0];
  assert.equal(publishedAfter.content_digest, publishedDigestBefore.content_digest);
  assert.equal(publishedAfter.compiled_digest, publishedDigestBefore.compiled_digest);
}, { timeout: 180_000 });
