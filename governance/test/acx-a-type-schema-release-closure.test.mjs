// ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE：Schema 进入 Release 闭包（隔离库验收）。
//
// 正向：
//   schema 种子行（asset_type.code=schema / eaagp.schema/v1 / json-schema 2020-12）可被指出；
//   Schema 精确版本 + content_digest 可被 ReleaseManifest 的 SCHEMA 条目指出；
//   schema_imports.imported_digest 等于被导入版本的 content_digest，导入闭包摘要可复核；
//   Release 签发前后 Schema AssetVersion 的 content_digest 不改写；
//   SCHEMA 是 Release 闭包的治理面条目，不是 SessionManifest 下发条目。
// 反向：
//   自导入被 API、数据库约束与 Release Entry 校验拒绝；
//   imported_digest 不匹配被写路径拒绝，且即使直接篡改存储行，Release 闭包仍 fail-closed、
//   不落 release_manifest 行；
//   schema 种子行缺失或方言漂移时 Release 闭包 fail-closed。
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
import { bootEmbeddedPostgres } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { registerV1 } from '../src/v1.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerSchemaGovernanceRoutes } from '../src/schemas/routes.ts';
import { registerToolConnectorRoutes } from '../src/tools/routes.ts';
import { getActiveReleaseManifest, issueReleaseManifest, verifyReleaseManifest } from '../src/asset-production.ts';
import { buildSessionManifest, verifySessionManifest } from '../src/delivery/session-manifest.ts';
import { loadDeliverySigningConfig } from '../src/delivery/schema.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import {
  QMS_TOOL_ID,
  buildQmsMcpServerV1Content,
  buildQmsToolV2Content,
} from '../src/integrations/qms-tool-adapter.ts';
import {
  SCHEMA_RELEASE_ENTRY_TYPE,
  SCHEMA_SEED_CODE,
  SCHEMA_SEED_DIALECT,
  SCHEMA_SEED_DIALECT_VERSION,
  assertSchemaReleaseEntry,
  releaseEntryFromClosure,
  resolveSchemaReleaseClosure,
  resolveSchemaSeedRow,
} from '../src/schemas/schema-release-closure.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_schema_release_closure_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.ACX_SCHEMA_RELEASE_PGDATA || join(HERE, `../.pgdata-test-acx-a-schema-release-${process.pid}`);
const TENANT = 'tenant-a';

const PROVIDER_ID = 'mcp-server-qms';
const PROVIDER_VERSION_ID = `${PROVIDER_ID}@1.0.0`;
const TOOL_VERSION_ID = `${QMS_TOOL_ID}@1.0.0`;
const CONNECTOR_ID = 'conn.acx.schema.release';
const ROLE_ID = 'role.acx.schema.release';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const POSITIVE_RELEASE_ID = 'rel.acx.schema.positive';
const NEGATIVE_RELEASE_ID = 'rel.acx.schema.negative';

const IMPORTED_SCHEMA_ID = 'schema.acx.imported';
const IMPORTED_VERSION_ID = `${IMPORTED_SCHEMA_ID}@1.0.0`;
const ROOT_SCHEMA_ID = 'schema.acx.root';
const ROOT_VERSION_ID = `${ROOT_SCHEMA_ID}@1.0.0`;
const BAD_SCHEMA_ID = 'schema.acx.badimport';

let epg;
let pgDataDir;
let pool;
let client;
let app;
let importedDigest;
let rootDigest;
let rootEntry;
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

async function publishAssetVersion(assetId, versionId, version, digest) {
  await client.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, finished_at)
     VALUES ($1,$2,$3,$4,'ds.acx.schema','asset-technical-gate-v1','passed',now())`,
    [`aer.${versionId}`, TENANT, versionId, digest],
  );
  await client.query('UPDATE asset_version SET eval_status=$2 WHERE id=$1', [versionId, 'passed']);
  const publish = await callJson('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions/${encodeURIComponent(version)}/publish`);
  assert.equal(publish.status, 200, JSON.stringify(publish.body));
}

async function createSchemaViaApi(id, version, schema, imports) {
  const res = await callJson('POST', '/api/v1/schemas', {
    id, version, tenantId: TENANT, schema, ...(imports ? { imports } : {}),
  });
  return res;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-a-schema-release-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const base = { user: USER, password: PASS, persistent: false };
  pgDataDir = PG_DIR;
  try {
    epg = await bootEmbeddedPostgres({
      ...base, databaseDir: pgDataDir, port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = `${error?.message ?? ''}`;
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    pgDataDir = `${PG_DIR}-sqlascii`;
    epg = await bootEmbeddedPostgres({
      ...base, databaseDir: pgDataDir, port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  const port = epg.options.port;
  await epg.createDatabase(DB);
  client = new Client({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await applyAllMigrations();

  pool = new Pool({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerSchemaGovernanceRoutes(app, pool);
  registerToolConnectorRoutes(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await client?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (pgDataDir) {
    try { rmSync(pgDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows handles may release late. */ }
  }
});

/* ==================== 1. 夹具：种子行 + 导入闭包 + Tool→Schema 绑定 ==================== */

test('夹具：schema 种子行存在；schema_imports.imported_digest 等于被导入版本 content_digest', async () => {
  const rows = (await client.query(
    `SELECT at.code, at.schema_version, at.content_model, at.manifest_type, at.delivery_channels, at.status,
            ats.json_schema->>'x-schema-dialect' AS dialect,
            ats.json_schema->>'x-schema-dialect-version' AS dialect_version,
            ats.validator_id
       FROM asset_type at
       JOIN asset_type_schema ats ON ats.asset_type_code = at.code AND ats.schema_version = at.schema_version
      WHERE at.code='schema'`,
  )).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].schema_version, 'eaagp.schema/v1');
  assert.equal(rows[0].manifest_type, null);
  assert.deepEqual(rows[0].delivery_channels, []);
  assert.equal(rows[0].dialect, 'json-schema');
  assert.equal(rows[0].dialect_version, '2020-12');
  assert.equal(rows[0].validator_id, 'asset-type-structural-skeleton/v1');

  const seed = await resolveSchemaSeedRow(pool);
  assert.equal(seed.code, SCHEMA_SEED_CODE);
  assert.equal(seed.typeSchemaVersion, 'eaagp.schema/v1');
  assert.equal(seed.dialect, SCHEMA_SEED_DIALECT);
  assert.equal(seed.dialectVersion, SCHEMA_SEED_DIALECT_VERSION);
  assert.equal(seed.manifestType, null);
  assert.deepEqual(seed.deliveryChannels, []);

  const imported = await createSchemaViaApi(IMPORTED_SCHEMA_ID, '1.0.0', {
    type: 'object', properties: { code: { type: 'string' } }, required: ['code'],
  });
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  assert.equal(imported.body.versionId, IMPORTED_VERSION_ID);
  importedDigest = imported.body.contentDigest;
  assert.match(importedDigest, /^sha256:[0-9a-f]{64}$/);

  const root = await createSchemaViaApi(ROOT_SCHEMA_ID, '1.0.0', {
    type: 'object', properties: { code: { type: 'string' }, qty: { type: 'number' } }, required: ['code'],
  }, [{ versionId: IMPORTED_VERSION_ID, importedDigest }]);
  assert.equal(root.status, 200, JSON.stringify(root.body));
  assert.equal(root.body.versionId, ROOT_VERSION_ID);
  rootDigest = root.body.contentDigest;
  assert.match(rootDigest, /^sha256:[0-9a-f]{64}$/);

  const importRow = (await client.query(
    'SELECT schema_version_id, imported_version_id, imported_digest, required FROM schema_imports WHERE schema_version_id=$1',
    [ROOT_VERSION_ID],
  )).rows;
  assert.equal(importRow.length, 1);
  assert.equal(importRow[0].imported_version_id, IMPORTED_VERSION_ID);
  assert.equal(importRow[0].imported_digest, importedDigest);
  const importedRow = (await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [IMPORTED_VERSION_ID])).rows[0];
  assert.equal(importRow[0].imported_digest, importedRow.content_digest, 'schema_imports.imported_digest must equal imported version content_digest');

  const closure = await resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT });
  assert.equal(closure.seed.code, 'schema');
  assert.equal(closure.seed.typeSchemaVersion, 'eaagp.schema/v1');
  assert.equal(closure.seed.dialect, 'json-schema');
  assert.equal(closure.seed.dialectVersion, '2020-12');
  assert.equal(closure.exactVersion.assetVersionId, ROOT_VERSION_ID);
  assert.equal(closure.contentIntegrity.contentDigest, rootDigest);
  assert.equal(closure.contentIntegrity.recomputedDigest, rootDigest);
  assert.equal(closure.importClosure.imports.length, 1);
  assert.equal(closure.importClosure.imports[0].importedVersionId, IMPORTED_VERSION_ID);
  assert.equal(closure.importClosure.imports[0].importedDigest, importedDigest);
  assert.equal(closure.importClosure.imports[0].contentDigest, importedDigest);
  assert.match(closure.importClosure.closureDigest, /^sha256:[0-9a-f]{64}$/);

  // 夹具：mcp-server provider + 不可变 Tool 版本 + connector + Tool→Schema 精确绑定。
  const providerAsset = await callJson('POST', '/api/v1/assets', {
    id: PROVIDER_ID, kind: 'mcp-server', canonicalKind: 'tool', name: 'QMS MCP Server', tenantId: TENANT,
  });
  assert.equal(providerAsset.status, 200, JSON.stringify(providerAsset.body));
  const providerFreeze = await callJson('POST', `/api/v1/assets/${PROVIDER_ID}/versions`, {
    version: '1.0.0', schema: buildQmsMcpServerV1Content(),
  });
  assert.equal(providerFreeze.status, 200, JSON.stringify(providerFreeze.body));
  const providerDigest = (await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [PROVIDER_VERSION_ID])).rows[0].content_digest;
  await publishAssetVersion(PROVIDER_ID, PROVIDER_VERSION_ID, '1.0.0', providerDigest);

  const toolAsset = await callJson('POST', '/api/v1/assets', {
    id: QMS_TOOL_ID, kind: 'tool', name: 'QMS quality records search tool', tenantId: TENANT,
  });
  assert.equal(toolAsset.status, 200, JSON.stringify(toolAsset.body));
  const toolContent = buildQmsToolV2Content({ providerAssetId: PROVIDER_ID, providerAssetVersionId: PROVIDER_VERSION_ID });
  const toolFreeze = await callJson('POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
    version: '1.0.0', schema: toolContent,
  });
  assert.equal(toolFreeze.status, 200, JSON.stringify(toolFreeze.body));
  const toolDigest = (await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [TOOL_VERSION_ID])).rows[0].content_digest;
  await publishAssetVersion(QMS_TOOL_ID, TOOL_VERSION_ID, '1.0.0', toolDigest);

  await client.query(
    `INSERT INTO connector (id, name, type, tenant_id, secret_ref, endpoint_ref, data_scope, risk_level)
     VALUES ($1,'Conn Schema','mcp',$2,'secret://conn/schema','endpoint://schema', '{"tables":["orders"]}'::jsonb, 'LOW')`,
    [CONNECTOR_ID, TENANT],
  );
  const binding = await callJson('POST', `/api/v1/tools/${encodeURIComponent(QMS_TOOL_ID)}/bindings`, {
    connectorId: CONNECTOR_ID,
    toolVersionId: TOOL_VERSION_ID,
    schemaVersionId: ROOT_VERSION_ID,
    runtimeBinding: { schemaVersionId: ROOT_VERSION_ID },
  });
  assert.equal(binding.status, 200, JSON.stringify(binding.body));
  assert.equal(binding.body.schemaVersionId, ROOT_VERSION_ID);

  const res = await callJson('GET', `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/release-reference?tenantId=${TENANT}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.releaseEntry.type, SCHEMA_RELEASE_ENTRY_TYPE);
  assert.equal(res.body.releaseEntry.digest, rootDigest);
  assert.equal(res.body.releaseEntry.metadata.seed.code, 'schema');
  assert.equal(res.body.releaseEntry.metadata.imports[0].importedDigest, importedDigest);
});

/* ==================== 2. 正向：Release 指出种子行 + Digest ==================== */

test('正向：ReleaseManifest / SessionManifest 的 SCHEMA 条目指向种子行与内容 Digest', async () => {
  const role = await callJson('POST', '/api/v1/roles', {
    id: ROLE_ID, name: 'ACX Schema Release Role', tenantId: TENANT,
  });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const rp = await callJson('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.schema', toolDeny: [] },
    assets: { tools: [{ versionId: TOOL_VERSION_ID }] },
  });
  assert.equal(rp.status, 200, JSON.stringify(rp.body));
  // 另一条 Schema 引用来源：role_package_assets.usage_type='schemas'（与 Tool→Schema 绑定共存时不得重复条目）。
  await client.query(
    "INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ($1,$2,'schemas')",
    [ROLE_PACKAGE_ID, ROOT_VERSION_ID],
  );

  const build = await callJson('POST', '/api/v1/tool-build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  artifact = build.body.artifact;
  const artifactDigest = artifact.content_digest;

  const release = await callJson('POST', '/api/v1/package-releases', { id: POSITIVE_RELEASE_ID, artifactId: artifact.id });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  await client.query("UPDATE package_release SET status='ACTIVE' WHERE id=$1", [POSITIVE_RELEASE_ID]);
  await client.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
     VALUES ($1,$2,$3,$4,'ds.acx.schema','artifact-technical-gate-v1','passed',now(),$5,$4)`,
    [`evr.${POSITIVE_RELEASE_ID}`, TENANT, artifact.id, artifactDigest, POSITIVE_RELEASE_ID],
  );
  await client.query('UPDATE package_release SET evaluation_run_id=$2 WHERE id=$1', [POSITIVE_RELEASE_ID, `evr.${POSITIVE_RELEASE_ID}`]);

  const requestedSchemaBefore = (await client.query(
    'SELECT content_digest, compiled_digest, source_digest FROM asset_version WHERE id=$1',
    [ROOT_VERSION_ID],
  )).rows[0];
  const importedSchemaBefore = (await client.query(
    'SELECT content_digest FROM asset_version WHERE id=$1',
    [IMPORTED_VERSION_ID],
  )).rows[0];

  const issued = await issueReleaseManifest(pool, { releaseId: POSITIVE_RELEASE_ID, createdBy: 'dev' });
  releaseManifest = issued.manifest;
  const schemaEntries = releaseManifest.entries.filter((entry) => entry.type === 'SCHEMA');
  assert.equal(schemaEntries.length, 1, 'ReleaseManifest must carry one SCHEMA entry for the bound schema version');
  rootEntry = schemaEntries[0];
  assert.equal(rootEntry.type, SCHEMA_RELEASE_ENTRY_TYPE);
  assert.equal(rootEntry.ref, ROOT_SCHEMA_ID);
  assert.equal(rootEntry.assetId, ROOT_SCHEMA_ID);
  assert.equal(rootEntry.assetVersionId, ROOT_VERSION_ID);
  assert.equal(rootEntry.version, '1.0.0');
  assert.equal(rootEntry.digest, rootDigest, 'SCHEMA entry digest must be the immutable AssetVersion content_digest');
  assert.equal(rootEntry.metadata.contentDigest, rootDigest);
  assert.equal(rootEntry.metadata.seed.code, 'schema');
  assert.equal(rootEntry.metadata.seed.typeSchemaVersion, 'eaagp.schema/v1');
  assert.equal(rootEntry.metadata.seed.dialect, 'json-schema');
  assert.equal(rootEntry.metadata.seed.dialectVersion, '2020-12');
  assert.equal(rootEntry.metadata.seed.manifestType, null);
  assert.deepEqual(rootEntry.metadata.seed.deliveryChannels, []);
  assert.equal(rootEntry.metadata.seed.validatorId, 'asset-type-structural-skeleton/v1');
  assert.equal(rootEntry.metadata.imports.length, 1);
  assert.equal(rootEntry.metadata.imports[0].importedVersionId, IMPORTED_VERSION_ID);
  assert.equal(rootEntry.metadata.imports[0].importedDigest, importedDigest);
  assert.equal(rootEntry.metadata.imports[0].contentDigest, importedDigest);
  assert.match(rootEntry.metadata.importClosureDigest, /^sha256:[0-9a-f]{64}$/);

  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(releaseManifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );
  const active = await getActiveReleaseManifest(pool, POSITIVE_RELEASE_ID);
  const activeSchema = active.manifest.entries.find((entry) => entry.type === 'SCHEMA');
  assert.equal(activeSchema.digest, rootEntry.digest);
  assert.equal(activeSchema.assetVersionId, ROOT_VERSION_ID);
  assert.equal(activeSchema.metadata.seed.code, 'schema');

  // 旧 Digest 不被 Release 签发改写。
  const requestedSchemaAfter = (await client.query(
    'SELECT content_digest, compiled_digest, source_digest FROM asset_version WHERE id=$1',
    [ROOT_VERSION_ID],
  )).rows[0];
  const importedSchemaAfter = (await client.query(
    'SELECT content_digest FROM asset_version WHERE id=$1',
    [IMPORTED_VERSION_ID],
  )).rows[0];
  assert.deepEqual(requestedSchemaAfter, requestedSchemaBefore);
  assert.deepEqual(importedSchemaAfter, importedSchemaBefore);
  assert.equal(requestedSchemaAfter.content_digest, rootDigest);
  assert.equal(importedSchemaAfter.content_digest, importedDigest);

  // SessionManifest 消费同一 ReleaseManifest：SCHEMA 是治理面闭包条目，不下发到会话表面。
  const signing = loadDeliverySigningConfig('session-manifest', process.env);
  const leaseSigning = loadDeliverySigningConfig('session-lease', process.env);
  const built = buildSessionManifest({
    principal: { userId: 'u.acx.schema', orgPositionIds: ['pos.acx.schema'] },
    grant: {
      grantId: 'grant.acx.schema', tenantId: TENANT, status: 'ACTIVE', subject: { userId: 'u.acx.schema' },
      releaseId: POSITIVE_RELEASE_ID, releaseContentDigest: artifactDigest,
      allowedCapabilities: { skills: [], tools: [`${QMS_TOOL_ID}@1.0.0`], contexts: [], dataScopes: ['qms.quality.read'] },
      revision: 1,
    },
    resource: {
      resourceId: 'dshres.acx.schema', tenantId: TENANT, status: 'REGISTERED',
      attestationDigest: sha('attestation.acx.schema'), attestationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      runtimeVersion: '0.2.1',
    },
    releaseManifest,
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    policyVersion: 'pol.acx.schema',
    sessionId: 'ses.acx.schema', sessionManifestId: 'sman.acx.schema',
    nodeCapabilities: [],
    signing,
    leaseSigning,
  });
  assert.equal(built.manifest.entries.some((entry) => entry.type === 'SCHEMA'), false, 'SCHEMA must not become a SessionManifest entry');
  assert.ok(built.manifest.entries.some((entry) => entry.type === 'TOOL'));
  assert.equal(verifySessionManifest(built.manifest, {
    trustedKeys: [{ keyId: signing.keyId, publicKey: signing.publicKey }],
    expectedResourceId: 'dshres.acx.schema',
    expectedTenantId: TENANT,
  }).ok, true);
});

/* ==================== 3. 反向：自导入仍被拒绝 ==================== */

test('反向：自导入被 API、数据库约束与 Release Entry 校验拒绝', async () => {
  const api = await callJson('POST', `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/imports`, {
    tenantId: TENANT, schemaVersionId: ROOT_VERSION_ID, importedVersionId: ROOT_VERSION_ID,
  });
  assert.equal(api.status, 422, JSON.stringify(api.body));
  assert.equal(api.body.error.code, 'SCHEMA_IMPORT_SELF');

  const createSelf = await createSchemaViaApi('schema.acx.self', '1.0.0', { type: 'object' }, [{ versionId: 'schema.acx.self@1.0.0' }]);
  assert.equal(createSelf.status, 422, JSON.stringify(createSelf.body));
  assert.equal(createSelf.body.error.code, 'SCHEMA_IMPORT_SELF');
  const rolledBack = (await client.query('SELECT 1 FROM asset_definition WHERE id=$1', ['schema.acx.self'])).rows.length;
  assert.equal(rolledBack, 0, 'rejected self-import creation must roll back asset_definition');

  await assert.rejects(
    client.query(
      `INSERT INTO schema_imports (id, tenant_id, schema_version_id, imported_version_id, imported_digest, required)
       VALUES ('simp.acx.self', $1, $2, $2, $3, true)`,
      [TENANT, ROOT_VERSION_ID, rootDigest],
    ),
    (error) => error.code === '23514' || /schema_imports_check/.test(String(error.message)),
    'database check must reject self-import rows',
  );

  const selfImportEntry = structuredClone(rootEntry);
  selfImportEntry.metadata.imports = [{
    schemaVersionId: ROOT_VERSION_ID,
    importedAssetId: ROOT_SCHEMA_ID,
    importedVersionId: ROOT_VERSION_ID,
    importedVersion: '1.0.0',
    importedDigest: rootDigest,
    contentDigest: rootDigest,
    required: true,
  }];
  assert.throws(
    () => assertSchemaReleaseEntry(selfImportEntry),
    (error) => error.status === 422 && error.code === 'SCHEMA_IMPORT_SELF',
  );
});

/* ==================== 4. 反向：imported_digest 不匹配被拒绝 ==================== */

test('反向：imported_digest 不匹配被写路径与 Release 闭包拒绝，且不落 release_manifest 行', async () => {
  const badDigest = sha('schema-import-mismatch');
  const badSchema = await createSchemaViaApi(BAD_SCHEMA_ID, '1.0.0', { type: 'object', properties: { a: { type: 'string' } } });
  assert.equal(badSchema.status, 200, JSON.stringify(badSchema.body));

  const writeReject = await callJson('POST', `/api/v1/schemas/${encodeURIComponent(BAD_SCHEMA_ID)}/imports`, {
    tenantId: TENANT, schemaVersionId: `${BAD_SCHEMA_ID}@1.0.0`, importedVersionId: IMPORTED_VERSION_ID, importedDigest: badDigest,
  });
  assert.equal(writeReject.status, 409, JSON.stringify(writeReject.body));
  assert.equal(writeReject.body.error.code, 'SCHEMA_IMPORT_DIGEST_MISMATCH');
  assert.equal((await client.query('SELECT count(*)::int AS n FROM schema_imports WHERE schema_version_id=$1', [`${BAD_SCHEMA_ID}@1.0.0`])).rows[0].n, 0);

  const createReject = await createSchemaViaApi('schema.acx.badcreate', '1.0.0', { type: 'object' }, [{
    versionId: IMPORTED_VERSION_ID, importedDigest: badDigest,
  }]);
  assert.equal(createReject.status, 409, JSON.stringify(createReject.body));
  assert.equal(createReject.body.error.code, 'SCHEMA_IMPORT_DIGEST_MISMATCH');
  assert.equal((await client.query('SELECT count(*)::int AS n FROM asset_definition WHERE id=$1', ['schema.acx.badcreate'])).rows[0].n, 0);

  const pureEntry = structuredClone(rootEntry);
  pureEntry.metadata.imports[0].importedDigest = badDigest;
  assert.throws(
    () => assertSchemaReleaseEntry(pureEntry),
    (error) => error.status === 409 && error.code === 'SCHEMA_IMPORT_DIGEST_MISMATCH',
  );

  // 即使直接篡改存储行（绕过写路径），Release 闭包也必须 fail-closed。
  const negativeRelease = await callJson('POST', '/api/v1/package-releases', { id: NEGATIVE_RELEASE_ID, artifactId: artifact.id });
  assert.equal(negativeRelease.status, 200, JSON.stringify(negativeRelease.body));
  await client.query("UPDATE package_release SET status='ACTIVE' WHERE id=$1", [NEGATIVE_RELEASE_ID]);
  await client.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
     VALUES ($1,$2,$3,$4,'ds.acx.schema','artifact-technical-gate-v1','passed',now(),$5,$4)`,
    [`evr.${NEGATIVE_RELEASE_ID}`, TENANT, artifact.id, artifact.content_digest, NEGATIVE_RELEASE_ID],
  );
  await client.query('UPDATE package_release SET evaluation_run_id=$2 WHERE id=$1', [NEGATIVE_RELEASE_ID, `evr.${NEGATIVE_RELEASE_ID}`]);

  await client.query(
    'UPDATE schema_imports SET imported_digest=$3 WHERE schema_version_id=$1 AND imported_version_id=$2',
    [ROOT_VERSION_ID, IMPORTED_VERSION_ID, badDigest],
  );
  try {
    await assert.rejects(
      resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT }),
      (error) => {
        assert.equal(error.status, 409);
        assert.equal(error.code, 'SCHEMA_IMPORT_DIGEST_MISMATCH');
        assert.equal(error.details?.importedVersionId, IMPORTED_VERSION_ID);
        assert.equal(error.details?.expected, importedDigest);
        assert.equal(error.details?.actual, badDigest);
        return true;
      },
    );
    await assert.rejects(
      issueReleaseManifest(pool, { releaseId: NEGATIVE_RELEASE_ID, createdBy: 'dev' }),
      (error) => error.status === 409 && error.code === 'SCHEMA_IMPORT_DIGEST_MISMATCH',
    );
    const manifestRows = Number((await client.query('SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1', [NEGATIVE_RELEASE_ID])).rows[0].n);
    assert.equal(manifestRows, 0, 'failed closed issuance must not leave a ReleaseManifest row');
    const persisted = (await client.query('SELECT entries FROM release_manifest WHERE release_id=$1', [POSITIVE_RELEASE_ID])).rows[0].entries;
    assert.equal(persisted.find((entry) => entry.type === 'SCHEMA')?.digest, rootDigest);
  } finally {
    await client.query(
      'UPDATE schema_imports SET imported_digest=$3 WHERE schema_version_id=$1 AND imported_version_id=$2',
      [ROOT_VERSION_ID, IMPORTED_VERSION_ID, importedDigest],
    );
  }

  // 单点恢复后同一 Release 可正常签发，SCHEMA 条目仍指向种子行与 Digest。
  const recovered = await issueReleaseManifest(pool, { releaseId: NEGATIVE_RELEASE_ID, createdBy: 'dev' });
  const recoveredSchema = recovered.manifest.entries.find((entry) => entry.type === 'SCHEMA');
  assert.ok(recoveredSchema);
  assert.equal(recoveredSchema.digest, rootDigest);
  assert.equal(recoveredSchema.metadata.imports[0].importedDigest, importedDigest);
  assert.equal(recoveredSchema.metadata.seed.code, 'schema');
  assert.equal(releaseEntryFromClosure(await resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT })).digest, rootDigest);
});

/* ==================== 5. 反向：链式导入自导入（A↔B） ==================== */

test('反向：链式导入自导入（A↔B）被 API、Release 闭包与 Entry 校验拒绝', async () => {
  // (a) API：B 导入 A 会与 A 导入 B 形成环 → 400 SCHEMA_IMPORT_CYCLE，且不落边。
  const apiCycle = await callJson('POST', `/api/v1/schemas/${encodeURIComponent(IMPORTED_SCHEMA_ID)}/imports`, {
    tenantId: TENANT,
    schemaVersionId: IMPORTED_VERSION_ID,
    importedVersionId: ROOT_VERSION_ID,
    importedDigest: rootDigest,
  });
  assert.equal(apiCycle.status, 400, JSON.stringify(apiCycle.body));
  assert.equal(apiCycle.body.error.code, 'SCHEMA_IMPORT_CYCLE');
  assert.ok(apiCycle.body.error.details.cyclePath.includes(ROOT_VERSION_ID));
  assert.ok(apiCycle.body.error.details.cyclePath.includes(IMPORTED_VERSION_ID));
  const cycleRows = Number((await client.query(
    'SELECT count(*)::int AS n FROM schema_imports WHERE schema_version_id=$1 AND imported_version_id=$2',
    [IMPORTED_VERSION_ID, ROOT_VERSION_ID],
  )).rows[0].n);
  assert.equal(cycleRows, 0);

  // (b) Entry 层：metadata.imports 同时携带 A→B 与 B→A 时必须按环拒绝。
  const cyclicEntry = structuredClone(rootEntry);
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

  // (c) 绕过 API 直接写入 B→A 的存储行：Release 闭包与签发均 fail-closed，不留 release_manifest 行。
  await client.query(
    `INSERT INTO schema_imports (id, tenant_id, schema_version_id, imported_version_id, imported_digest, required)
     VALUES ('simp.acx.cycle', $1, $2, $3, $4, true)`,
    [TENANT, IMPORTED_VERSION_ID, ROOT_VERSION_ID, rootDigest],
  );
  try {
    await assert.rejects(
      resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT }),
      (error) => error.status === 400 && error.code === 'SCHEMA_IMPORT_CYCLE',
    );
    const cycleReleaseId = 'rel.acx.schema.cycle';
    const cycleRelease = await callJson('POST', '/api/v1/package-releases', { id: cycleReleaseId, artifactId: artifact.id });
    assert.equal(cycleRelease.status, 200, JSON.stringify(cycleRelease.body));
    await client.query("UPDATE package_release SET status='ACTIVE' WHERE id=$1", [cycleReleaseId]);
    await client.query(
      `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
       VALUES ($1,$2,$3,$4,'ds.acx.schema','artifact-technical-gate-v1','passed',now(),$5,$4)`,
      [`evr.${cycleReleaseId}`, TENANT, artifact.id, artifact.content_digest, cycleReleaseId],
    );
    await client.query('UPDATE package_release SET evaluation_run_id=$2 WHERE id=$1', [cycleReleaseId, `evr.${cycleReleaseId}`]);
    await assert.rejects(
      issueReleaseManifest(pool, { releaseId: cycleReleaseId, createdBy: 'dev' }),
      (error) => error.status === 400 && error.code === 'SCHEMA_IMPORT_CYCLE',
    );
    const manifestRows = Number((await client.query(
      'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
      [cycleReleaseId],
    )).rows[0].n);
    assert.equal(manifestRows, 0, 'cyclic import must not leave a ReleaseManifest row');
  } finally {
    await client.query("DELETE FROM schema_imports WHERE id='simp.acx.cycle'");
  }
  const recovered = await resolveSchemaReleaseClosure(pool, { versionId: ROOT_VERSION_ID, tenantId: TENANT });
  assert.equal(recovered.contentIntegrity.contentDigest, rootDigest);
});

/* ==================== 6. 反向：跨租户/非成员读取 release-reference ==================== */

test('反向（认证开启）：跨租户/非成员读取 release-reference 返回 403/404 且不泄漏正文或 Digest', async () => {
  const previousAuthDisabled = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  try {
    const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: [TENANT], defaultTenantId: TENANT };
    const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
    const noTenant = { userId: 'u.no-tenant', roles: ['operator'], tenantIds: [] };
    const path = `/api/v1/schemas/${encodeURIComponent(ROOT_SCHEMA_ID)}/release-reference`;
    const leakMarkers = [
      rootDigest, importedDigest, IMPORTED_SCHEMA_ID, 'properties', 'contentIntegrity', 'releaseEntry', 'importClosure',
    ];
    const assertNoLeak = (res) => {
      const serialized = JSON.stringify(res.body ?? null);
      for (const marker of leakMarkers) {
        assert.equal(serialized.includes(marker), false, `response must not leak ${marker}: ${serialized}`);
      }
    };

    // 同租户拥有者仍可读取完整闭包。
    const own = await app.inject({ method: 'GET', url: path, headers: { 'x-test-auth': JSON.stringify(ownerA) } });
    assert.equal(own.statusCode, 200, own.body);
    const ownBody = JSON.parse(own.body);
    assert.equal(ownBody.releaseEntry.digest, rootDigest);
    assert.equal(ownBody.releaseEntry.metadata.seed.code, 'schema');

    // 跨租户成员：不选租户 → 隐藏 404；试图选择他租户 → 403。
    const crossHidden = await app.inject({ method: 'GET', url: path, headers: { 'x-test-auth': JSON.stringify(memberB) } });
    assert.equal(crossHidden.statusCode, 404, crossHidden.body);
    const crossHiddenBody = JSON.parse(crossHidden.body);
    assert.equal(crossHiddenBody.error?.code, 'ASSET_NOT_FOUND');
    assertNoLeak({ body: crossHiddenBody });

    const crossSelect = await app.inject({
      method: 'GET', url: `${path}?tenantId=${encodeURIComponent(TENANT)}`, headers: { 'x-test-auth': JSON.stringify(memberB) },
    });
    assert.ok([403, 404].includes(crossSelect.statusCode), crossSelect.body);
    const crossSelectBody = JSON.parse(crossSelect.body);
    assert.equal(crossSelectBody.error?.code, 'TENANT_ACCESS_DENIED');
    assertNoLeak({ body: crossSelectBody });

    // 非成员（无租户 membership）→ 403，不读库、不泄漏。
    const noTenantRes = await app.inject({ method: 'GET', url: path, headers: { 'x-test-auth': JSON.stringify(noTenant) } });
    assert.ok([403, 404].includes(noTenantRes.statusCode), noTenantRes.body);
    const noTenantBody = JSON.parse(noTenantRes.body);
    assert.equal(noTenantBody.error?.code, 'TENANT_MEMBERSHIP_REQUIRED');
    assertNoLeak({ body: noTenantBody });
  } finally {
    process.env.AUTH_DISABLED = previousAuthDisabled;
  }
});

/* ==================== 7. 反向：缺种子 / 方言漂移 fail-closed ==================== */

test('反向：schema 种子行缺失或方言漂移时 Release 闭包拒绝，不伪造种子', async () => {
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    await tx.query("DELETE FROM asset_type_schema WHERE asset_type_code='schema'");
    await tx.query("DELETE FROM asset_type WHERE code='schema'");
    await assert.rejects(
      resolveSchemaSeedRow(tx),
      (error) => error.status === 409 && error.code === 'SCHEMA_SEED_MISSING',
    );
    await assert.rejects(
      resolveSchemaReleaseClosure(tx, { versionId: ROOT_VERSION_ID, tenantId: TENANT }),
      (error) => error.status === 409 && error.code === 'SCHEMA_SEED_MISSING',
    );
    await tx.query('ROLLBACK');

    await tx.query('BEGIN');
    await tx.query(
      `UPDATE asset_type_schema
          SET json_schema = jsonb_set(json_schema, '{x-schema-dialect-version}', '"2019-09"'::jsonb)
        WHERE asset_type_code='schema' AND schema_version='eaagp.schema/v1'`,
    );
    await assert.rejects(
      resolveSchemaSeedRow(tx),
      (error) => error.status === 409 && error.code === 'SCHEMA_SEED_DIALECT_MISMATCH',
    );
    await assert.rejects(
      resolveSchemaReleaseClosure(tx, { versionId: ROOT_VERSION_ID, tenantId: TENANT }),
      (error) => error.status === 409 && error.code === 'SCHEMA_SEED_DIALECT_MISMATCH',
    );
    await tx.query('ROLLBACK');
  } catch (error) {
    await tx.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    tx.release();
  }

  // 回滚后种子行仍完整可用。
  const seed = await resolveSchemaSeedRow(pool);
  assert.equal(seed.dialectVersion, '2020-12');
  assert.equal(seed.manifestType, null);
});
