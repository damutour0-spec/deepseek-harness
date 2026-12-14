// ACX-A-TYPE-KNOWLEDGE.REFERENCE-CLOSURE：Knowledge 引用闭包（隔离库）。
//
// 正向：五项齐全的 KNOWLEDGE 引用可以进入可消费 Release，并被解析回
//   provider / exactVersion / identity / contentIntegrity / verificationResult。
// 反向：缺任一字段则签发失败，不留下 ReleaseManifest 行。
// 外部正文留在知识版本里，BuildArtifact 与 Release 条目都不得复制它。
// 外部 ACL 被当成 PDP 跳过、或引擎表被当成 Asset Model 时拒绝。
//
// 真实性边界：Embedded PostgreSQL + 一次性隔离库。不连接生产，不改 node-agent，不改旧 Digest。
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import EmbeddedPostgres from 'embedded-postgres';
import { Client, Pool } from 'pg';

import { registerV1 } from '../src/v1.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { getActiveReleaseManifest, issueReleaseManifest, verifyReleaseManifest } from '../src/asset-production.ts';
import { collectKnowledgeContextManifestEntries } from '../src/delivery/knowledge-context-entry.ts';
import { buildSessionManifest, normalizeManifestEntries, verifySessionManifest } from '../src/delivery/session-manifest.ts';
import { loadDeliverySigningConfig } from '../src/delivery/schema.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import { KNOWLEDGE_ERROR_CODES } from '../src/knowledge/knowledge-contract.ts';
import {
  assertKnowledgeProjectionOmitsExternalBody,
  parseKnowledgeReleaseReference,
} from '../src/knowledge/knowledge-release-reference.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_knowledge_reference_closure_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.ACX_KNOWLEDGE_REF_PGDATA || join(tmpdir(), `acx-a-knowledge-ref-${process.pid}`);
const TENANT = 'tenant-a';
const ASSET_ID = 'knowledge.acx.reference';
const VERSION = '1.0.0';
const VERSION_ID = `${ASSET_ID}@${VERSION}`;
const BUILD_ID = 'kib.acx.reference';
const ROLE_ID = 'role.acx.knowledge.reference';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const RELEASE_ID = 'rel.acx.knowledge.reference';
const NEGATIVE_RELEASE_ID = 'rel.acx.knowledge.reference.missing';
const EXTERNAL_BODY = 'EXTERNAL-BODY-DO-NOT-COPY-acx-knowledge-reference';
const PROVIDER = 'ragflow-provider@1.2.0';

let epg;
let pool;
let client;
let app;
let contentDigest;
let verificationDigest;
let artifactDigestBefore;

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
  let body = null;
  try { body = response.body ? JSON.parse(response.body) : null; } catch { body = response.body; }
  return { status: response.statusCode, body };
}

function codeOf(error) {
  return error?.code ?? error?.body?.error?.code ?? null;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-a-knowledge-ref-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const externalUrl = process.env.ACX_KNOWLEDGE_REF_PG_URL;
  if (externalUrl) {
    client = new Client({ connectionString: externalUrl });
    pool = new Pool({ connectionString: externalUrl, max: 4 });
  } else {
    const port = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
    pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 4 });
  }
  await client.connect();
  await applyAllMigrations();
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.ready();

  contentDigest = sha('knowledge-version-acx-reference');
  verificationDigest = sha('knowledge-verification-acx-reference');
  const manifestDigest = sha('knowledge-manifest-acx-reference');
  const buildSpecDigest = sha('knowledge-build-spec-acx-reference');
  const engineConfigDigest = sha('knowledge-engine-config-acx-reference');
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ($1,'Knowledge','ACX knowledge reference','u.owner',$2,'active','knowledge','knowledge',$3)`,
    [ASSET_ID, TENANT, VERSION],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version, lifecycle_state)
     VALUES ($1,$2,$3,$4,$5::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner','ACTIVE','knowledge','eaagp.knowledge/v2','PUBLISHED')`,
    [VERSION_ID, ASSET_ID, VERSION, contentDigest, JSON.stringify({
      schemaVersion: 'eaagp.knowledge/v2',
      description: EXTERNAL_BODY,
      retrieval: { mode: 'hybrid' },
      acl: { aclRef: 'acl.knowledge.acx.reference@v1', aclVersion: 'v1' },
      required: true,
    })],
  );
  await client.query(
    `INSERT INTO asset_artifact
       (artifact_id, asset_version_id, tenant_id, kind, media_type, digest, size_bytes, inline_json, meta, created_by)
     VALUES ($1,$2,$3,'COMPILED','application/vnd.eaagp.knowledge-document-manifest+json',$4,32,$5::jsonb,'{}'::jsonb,'u.owner')`,
    [`art.${ASSET_ID}`, VERSION_ID, TENANT, manifestDigest, JSON.stringify({ content: EXTERNAL_BODY })],
  );
  await client.query(
    `INSERT INTO knowledge_index_build
       (index_build_id, tenant_id, asset_id, asset_version_id, content_digest, document_manifest_digest,
        build_spec_digest, provider_ref, engine, engine_dataset_id, engine_index_version, engine_config_digest,
        status, document_count, chunk_count, verification_digest, idempotency_key, published_at, verified_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ragflow','ds.external.table','idx.acx.1',$9,'PUBLISHED',1,1,$10,'idem.acx.knowledge.ref',now(),now())`,
    [BUILD_ID, TENANT, ASSET_ID, VERSION_ID, contentDigest, manifestDigest, buildSpecDigest, PROVIDER, engineConfigDigest, verificationDigest],
  );
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await client?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows handles may release late. */ }
});

test('正向：五项齐全的 Knowledge 引用进入可消费 Release，外部正文不进 BuildArtifact', async () => {
  const role = await callJson('POST', '/api/v1/roles', {
    id: ROLE_ID, name: 'ACX Knowledge Reference Role', tenantId: TENANT,
  });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const packaged = await callJson('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.knowledge' },
    assets: { knowledge: [{ versionId: VERSION_ID }] },
  });
  assert.equal(packaged.status, 200, JSON.stringify(packaged.body));

  const versionBefore = (await client.query(
    'SELECT content_digest FROM asset_version WHERE id=$1',
    [VERSION_ID],
  )).rows[0];

  const build = await callJson('POST', '/api/v1/build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  const stored = (await client.query('SELECT * FROM build_artifact WHERE role_package_id=$1', [ROLE_PACKAGE_ID])).rows[0];
  artifactDigestBefore = stored.content_digest;
  const projection = JSON.stringify(stored.dependency_manifest);
  assert.equal(projection.includes(EXTERNAL_BODY), false, 'BuildArtifact must not copy the external document text');
  assert.deepEqual(stored.dependency_manifest.knowledge, [{
    assetId: ASSET_ID,
    assetVersionId: VERSION_ID,
    version: VERSION,
    digest: contentDigest,
  }]);
  assert.doesNotThrow(() => assertKnowledgeProjectionOmitsExternalBody(stored, EXTERNAL_BODY));
  assert.equal(stored.dependency_manifest.knowledge[0].digest, contentDigest);

  const release = await callJson('POST', '/api/v1/package-releases', { id: RELEASE_ID, artifactId: stored.id });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  await client.query(`UPDATE package_release SET status='ACTIVE' WHERE id=$1`, [RELEASE_ID]);
  await client.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
     VALUES ($1,$2,$3,$4,'ds.acx.knowledge','artifact-technical-gate-v1','passed',now(),$5,$4)`,
    [`evr.${RELEASE_ID}`, TENANT, stored.id, artifactDigestBefore, RELEASE_ID],
  );
  await client.query(`UPDATE package_release SET evaluation_run_id=$2 WHERE id=$1`, [RELEASE_ID, `evr.${RELEASE_ID}`]);

  const issued = await issueReleaseManifest(pool, { releaseId: RELEASE_ID, createdBy: 'dev' });
  const knowledge = issued.manifest.entries.find((entry) => entry.type === 'KNOWLEDGE');
  assert.ok(knowledge, 'ReleaseManifest must carry a KNOWLEDGE entry');
  assert.equal(JSON.stringify(knowledge).includes(EXTERNAL_BODY), false);
  const parsed = parseKnowledgeReleaseReference(knowledge);
  assert.deepEqual(parsed, {
    provider: PROVIDER,
    exactVersion: VERSION,
    identity: VERSION_ID,
    contentIntegrity: contentDigest,
    verificationResult: verificationDigest,
  });
  assert.equal(knowledge.providerRef, parsed.provider);
  assert.equal(knowledge.version, parsed.exactVersion);
  assert.equal(knowledge.assetVersionId, parsed.identity);
  assert.equal(knowledge.digest, parsed.contentIntegrity);
  assert.equal(knowledge.metadata.indexBuildDigest, parsed.verificationResult);
  assert.equal(knowledge.delivery, 'REFERENCE');
  assert.doesNotThrow(() => normalizeManifestEntries([knowledge]));

  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(issued.manifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );
  const active = await getActiveReleaseManifest(pool, RELEASE_ID);
  assert.deepEqual(parseKnowledgeReleaseReference(active.manifest.entries.find((entry) => entry.type === 'KNOWLEDGE')), parsed);

  const versionAfter = (await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0];
  assert.equal(versionAfter.content_digest, versionBefore.content_digest, 'issuing a reference must not rewrite the old digest');
  const artifactAfter = (await client.query('SELECT content_digest FROM build_artifact WHERE id=$1', [stored.id])).rows[0];
  assert.equal(artifactAfter.content_digest, artifactDigestBefore);

  const signing = loadDeliverySigningConfig('session-manifest', process.env);
  const leaseSigning = loadDeliverySigningConfig('session-lease', process.env);
  const built = buildSessionManifest({
    principal: { userId: 'u.acx.knowledge', orgPositionIds: ['pos.acx.knowledge'] },
    grant: {
      grantId: 'grant.acx.knowledge', tenantId: TENANT, status: 'ACTIVE', subject: { userId: 'u.acx.knowledge' },
      releaseId: RELEASE_ID, releaseContentDigest: artifactDigestBefore,
      allowedCapabilities: {
        skills: [], tools: [], contexts: [], dataScopes: [],
        knowledge: [`${ASSET_ID}@${VERSION}`],
      },
      revision: 1,
    },
    resource: {
      resourceId: 'dshres.acx.knowledge', tenantId: TENANT, status: 'REGISTERED',
      attestationDigest: sha('attestation.acx.knowledge'),
      attestationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      runtimeVersion: '0.2.1',
    },
    releaseManifest: issued.manifest,
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    policyVersion: 'pol.acx.knowledge',
    sessionId: 'ses.acx.knowledge', sessionManifestId: 'sman.acx.knowledge',
    nodeCapabilities: ['knowledge.reference.v1'],
    signing,
    leaseSigning,
  });
  const sessionKnowledge = built.manifest.entries.find((entry) => entry.type === 'KNOWLEDGE');
  assert.deepEqual(parseKnowledgeReleaseReference(sessionKnowledge), parsed);
  assert.equal(JSON.stringify(sessionKnowledge).includes(EXTERNAL_BODY), false);
  assert.equal(verifySessionManifest(built.manifest, {
    trustedKeys: [{ keyId: signing.keyId, publicKey: signing.publicKey }],
    expectedResourceId: 'dshres.acx.knowledge',
    expectedTenantId: TENANT,
  }).ok, true);
});

test('反向：缺验证结果不能进入可消费 Release，且不留下 ReleaseManifest 行', async () => {
  const stored = (await client.query('SELECT id, content_digest FROM build_artifact WHERE role_package_id=$1', [ROLE_PACKAGE_ID])).rows[0];
  const release = await callJson('POST', '/api/v1/package-releases', { id: NEGATIVE_RELEASE_ID, artifactId: stored.id });
  assert.equal(release.status, 200, JSON.stringify(release.body));
  await client.query(`UPDATE package_release SET status='ACTIVE' WHERE id=$1`, [NEGATIVE_RELEASE_ID]);
  await client.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
     VALUES ($1,$2,$3,$4,'ds.acx.knowledge','artifact-technical-gate-v1','passed',now(),$5,$4)`,
    [`evr.${NEGATIVE_RELEASE_ID}`, TENANT, stored.id, stored.content_digest, NEGATIVE_RELEASE_ID],
  );
  await client.query(`UPDATE package_release SET evaluation_run_id=$2 WHERE id=$1`, [NEGATIVE_RELEASE_ID, `evr.${NEGATIVE_RELEASE_ID}`]);
  await client.query('UPDATE knowledge_index_build SET verification_digest=NULL WHERE index_build_id=$1', [BUILD_ID]);
  try {
    await assert.rejects(
      issueReleaseManifest(pool, { releaseId: NEGATIVE_RELEASE_ID, createdBy: 'dev' }),
      (error) => {
        assert.equal(error.status, 422);
        assert.equal(error.code, KNOWLEDGE_ERROR_CODES.REFERENCE_INCOMPLETE);
        assert.equal(error.details.missingField, 'verificationResult');
        return true;
      },
    );
    const rows = Number((await client.query(
      'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
      [NEGATIVE_RELEASE_ID],
    )).rows[0].n);
    assert.equal(rows, 0);
  } finally {
    await client.query('UPDATE knowledge_index_build SET verification_digest=$2 WHERE index_build_id=$1', [BUILD_ID, verificationDigest]);
  }
});

test('反向：缺 provider、精确版本、身份或内容完整性时采集拒绝', async () => {
  const cases = [
    {
      field: 'provider',
      apply: () => client.query(`UPDATE knowledge_index_build SET provider_ref='' WHERE index_build_id=$1`, [BUILD_ID]),
      restore: () => client.query(`UPDATE knowledge_index_build SET provider_ref=$2 WHERE index_build_id=$1`, [BUILD_ID, PROVIDER]),
    },
    {
      field: 'exactVersion',
      apply: () => client.query(`UPDATE asset_version SET version='latest' WHERE id=$1`, [VERSION_ID]),
      restore: () => client.query(`UPDATE asset_version SET version=$2 WHERE id=$1`, [VERSION_ID, VERSION]),
    },
    {
      field: 'identity',
      apply: () => client.query(`UPDATE asset_version SET version='1.0.1' WHERE id=$1`, [VERSION_ID]),
      restore: () => client.query(`UPDATE asset_version SET version=$2 WHERE id=$1`, [VERSION_ID, VERSION]),
    },
    {
      field: 'contentIntegrity',
      apply: () => client.query(`UPDATE asset_version SET content_digest=NULL WHERE id=$1`, [VERSION_ID]),
      restore: () => client.query(`UPDATE asset_version SET content_digest=$2 WHERE id=$1`, [VERSION_ID, contentDigest]),
    },
  ];
  for (const item of cases) {
    await item.apply();
    try {
      await assert.rejects(
        collectKnowledgeContextManifestEntries(pool, { id: ROLE_PACKAGE_ID }, TENANT),
        (error) => codeOf(error) === KNOWLEDGE_ERROR_CODES.REFERENCE_INCOMPLETE && error.details?.missingField === item.field,
        item.field,
      );
    } finally {
      await item.restore();
    }
  }
});

test('反向：外部 ACL 当作 PDP 跳过、或引擎表当作资产模型时拒绝', async () => {
  await client.query(
    `UPDATE role_package_assets SET resolved_config=$2::jsonb WHERE role_package_id=$1 AND asset_version_id=$3`,
    [ROLE_PACKAGE_ID, JSON.stringify({ required: true, skipPdp: true }), VERSION_ID],
  );
  try {
    await assert.rejects(
      collectKnowledgeContextManifestEntries(pool, { id: ROLE_PACKAGE_ID }, TENANT),
      (error) => error.status === 422 && error.code === KNOWLEDGE_ERROR_CODES.EXTERNAL_ACL_NOT_AUTHORITY,
    );
  } finally {
    await client.query(
      `UPDATE role_package_assets SET resolved_config='{}'::jsonb WHERE role_package_id=$1 AND asset_version_id=$2`,
      [ROLE_PACKAGE_ID, VERSION_ID],
    );
  }

  await client.query(
    `UPDATE role_package_assets SET resolved_config=$2::jsonb WHERE role_package_id=$1 AND asset_version_id=$3`,
    [ROLE_PACKAGE_ID, JSON.stringify({ required: true, engineTable: 'ragflow.public.chunks' }), VERSION_ID],
  );
  try {
    await assert.rejects(
      collectKnowledgeContextManifestEntries(pool, { id: ROLE_PACKAGE_ID }, TENANT),
      (error) => error.status === 422 && error.code === KNOWLEDGE_ERROR_CODES.EXTERNAL_MODEL_NOT_ASSET,
    );
  } finally {
    await client.query(
      `UPDATE role_package_assets SET resolved_config='{}'::jsonb WHERE role_package_id=$1 AND asset_version_id=$2`,
      [ROLE_PACKAGE_ID, VERSION_ID],
    );
  }
});
