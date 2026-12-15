// EAAGP-PHASE2-P1 / P1-10：Manifest 生产接线（asset-production/v1）+ 409 回归 + validate 对齐 全链测试。
//
// 覆盖（QA BLOCKER-1/2 + MEDIUM-4 放行条件）：
//   1) 409：真实 DB + Fastify 路由重复 freeze → 409 ASSET_VERSION_ALREADY_EXISTS，旧行 digest 不变；并发 23505 见
//      asset-version-freeze-conflict.test.mjs（提交后干净树可跑）。
//   2) validate：POST /api/v1/asset-types/knowledge/validate → eaagp.knowledge-validation/v2 + skeleton:false，
//      contentDigest == 冻结 digest；负向 422 ASSET_TYPE_CONTENT_INVALID + details.domainCode；
//      POST /api/v1/asset-types/context/validate → eaagp.context-validation/v1 + skeleton:false；负向 domainCode；
//      v63 迁移后注册表 schema 两行 additionalProperties:false / x-p02-skeleton:false / 必填完整。
//   3) Knowledge 全链（新产物）：RolePackage → BuildArtifact(dependency_manifest.knowledge) → ReleaseManifest
//      KNOWLEDGE Entry → SessionManifest → Runtime Resolve（进程内 mock RAGFlow）→ 来源/版本/digest/审计。
//   4) Context 全链：同上（Provider 绑定 + PDP policy），dependency_manifest.contexts + CONTEXT Entry。
//   5) 新产物不再出现 KB/MEMORY；历史 KB/MEMORY ReleaseManifest 仍可验签并签发 Session。
//   6) required 失败：节点能力缺失 → SM_REQUIRED_ENTRY_UNAVAILABLE；Grant 无 knowledge → SM_KNOWLEDGE_NOT_GRANTED。
//
// 真实性边界：Embedded Postgres + 进程内确定性 mock RAGFlow（RAGFLOW_ADAPTER_MODE=mock）/ request-facts Provider；
// 真实 RAGFlow、ContextForge、QMS、ERP、生产部署 NOT RUN（O-01/O-02）。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { bootEmbeddedPostgres } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { registerV1 } from '../src/v1.ts';
import {
  BUILD_CONTENT_DIGEST_SCHEMA_V2,
  compileDshPackage,
  loadDshKnowledgeBindings,
  loadDshToolBindings,
} from '../src/compiler.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerContextStudio } from '../src/context-studio.ts';
import {
  computeManifestContentDigest,
  issueReleaseManifest,
  signManifestBody,
  verifyReleaseManifest,
} from '../src/asset-production.ts';
import {
  buildSessionManifest,
  verifySessionManifest,
} from '../src/delivery/session-manifest.ts';
import { grantCapabilityDigest } from '../src/delivery/grant-knowledge.ts';
import { loadReleaseTrustedKeys } from '../src/delivery/schema.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import { resolveRuntimeReference } from '../src/delivery/runtime-resolve.ts';
import { issueRuntimeIdentity } from '../src/runtime-identity/index.ts';
import {
  callJson,
  createKnowledgeAssetAndVersion,
  engineConfig,
  freePort,
  applyAllMigrations,
} from './p1-knowledge-fixtures.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p1_10_wiring_test';
const PG_DIR = join(HERE, `../.pgdata-test-p1-10-wiring-${process.pid}`);
const TENANT = 'tenant-a';
const NODE_ID = 'node-p110';
const RESOURCE_ID = 'dsh-res.p110';
const KNOWLEDGE_ASSET_ID = 'knowledge.p110-craft-spec';
const KNOWLEDGE_VERSION = '1.0.0';
const CONTEXT_ASSET_ID = 'context.p110-order';
const CONTEXT_VERSION = '1.2.0';
const CONTEXT_VERSION_ID = `${CONTEXT_ASSET_ID}@${CONTEXT_VERSION}`;
const CONTEXT_PROVIDER_ID = 'cp.p110-order-context';
const CONTEXT_PROVIDER_REF = 'p110-order-context@1.2.0';
const ROLE_ID = 'role.p110.analyst';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const SESSION_ID = 'ses.p110.chain';
const GRANT_ID = 'grant.p110.chain';
const D = (char) => `sha256:${char.repeat(64)}`;

const releaseKey = generateKeyPairSync('ed25519');
const sessionKey = generateKeyPairSync('ed25519');
const leaseKey = generateKeyPairSync('ed25519');
const ritKey = generateKeyPairSync('ed25519');
const pem = (pair, type) => pair.privateKey.export({ type, format: 'pem' }).toString();
const spki = (pair) => pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const SIGNING = { privateKey: pem(sessionKey, 'pkcs8'), publicKey: spki(sessionKey), keyId: 'p1-10-session-manifest' };
const LEASE_SIGNING = { privateKey: pem(leaseKey, 'pkcs8'), publicKey: spki(leaseKey), keyId: 'p1-10-session-lease' };

process.env.AUTH_DISABLED = 'true';
process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'p1-10-wiring-'));
process.env.RELEASE_SIGNING_PRIVATE_KEY = pem(releaseKey, 'pkcs8');
process.env.RELEASE_SIGNING_PUBLIC_KEY = spki(releaseKey);
process.env.DELIV_SESSION_MANIFEST_PRIVATE_KEY = SIGNING.privateKey;
process.env.DELIV_SESSION_MANIFEST_PUBLIC_KEY = SIGNING.publicKey;
process.env.DELIV_SESSION_LEASE_PRIVATE_KEY = LEASE_SIGNING.privateKey;
process.env.DELIV_SESSION_LEASE_PUBLIC_KEY = LEASE_SIGNING.publicKey;
process.env.RUNTIME_IDENTITY_PRIVATE_KEY = pem(ritKey, 'pkcs8');
process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
process.env.RUNTIME_IDENTITY_MODE = 'enforce';
process.env.RUNTIME_IDENTITY_LEGACY_JWT = 'deny';
process.env.RAGFLOW_ADAPTER_MODE = 'mock';

const resource = {
  resourceId: RESOURCE_ID,
  tenantId: TENANT,
  status: 'REGISTERED',
  attestationDigest: D('a'),
  attestationExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  runtimeVersion: '0.2.1',
};

let epg;
let client;
let pool;
let app;
let knowledge;
let knowledgeBuildId;
let contextContent;
let contextDigest;
let contextLifecycleState;
let artifact;
let release;
let issued;
let sessionBuilt;
let ritToken;

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    return { code: error.code ?? null, status: error.status ?? null, message: error.message };
  }
  assert.fail('expected the call to throw');
}

async function countRows(sql, values = []) {
  return Number((await client.query(sql, values)).rows[0].n);
}

function fakeReq({ body, token }) {
  return { id: `req.p110.${Math.random().toString(16).slice(2, 10)}`, headers: token ? { authorization: `Bearer ${token}` } : {}, body };
}

function manualReleaseManifest(entries, overrides = {}) {
  const body = {
    schemaVersion: 'eaagp.release-manifest/v1',
    releaseManifestId: `rmf.p110.${Math.random().toString(16).slice(2, 10)}`,
    tenantId: TENANT,
    roleId: ROLE_ID,
    roleRevision: '1.0.0',
    rolePackageId: ROLE_PACKAGE_ID,
    rolePackageDigest: D('e'),
    releaseId: `rel.p110.${Math.random().toString(16).slice(2, 10)}`,
    releaseContentDigest: D('f'),
    artifactId: 'ba.p110',
    artifactDigest: D('1'),
    compilerVersion: 'dsh-compiler-0.2.0',
    runtimeRequirements: {},
    entries,
    policyRef: { policyVersion: 'pol.p110', digest: D('2') },
    evaluationRunId: 'aer.p110',
    evaluationDigest: D('3'),
    createdAt: '2026-11-26T00:00:00.000Z',
    createdBy: 'tester',
    ...overrides,
    // 与 signManifestBody 使用同一把发布密钥。夹具以前漏写 body signingKeyId，信封仍带 keyId。
    signingKeyId: loadReleaseSigningConfig(process.env).keyId,
  };
  const contentDigest = computeManifestContentDigest(body);
  return { ...body, contentDigest, signature: signManifestBody(contentDigest, process.env) };
}

function grantSnapshot(overrides = {}, capabilityOverrides = {}) {
  return {
    grantId: GRANT_ID,
    tenantId: TENANT,
    status: 'ACTIVE',
    subject: { userId: 'u.owner', orgPositionIds: ['pos.p110'] },
    releaseId: release?.id ?? 'rel.p110',
    releaseContentDigest: issued?.manifest?.releaseContentDigest ?? D('f'),
    allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [], ...capabilityOverrides },
    expiresAt: null,
    revision: 1,
    ...overrides,
  };
}

async function seedGrant(grantId, { knowledgeRefs = [], tenantId = TENANT } = {}) {
  const capabilities = {
    skills: [], tools: [], contexts: [], dataScopes: [],
    ...(knowledgeRefs.length ? { knowledge: knowledgeRefs.map((ref) => {
      const [knowledgeId, version] = ref.split('@');
      return { knowledgeId, version, contentDigest: null };
    }) } : {}),
  };
  await client.query(
    `INSERT INTO market_grant
       (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, revision_no, revision_digest,
        role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest,
        environment_constraints, requested_by, purpose, idempotency_key, create_request_digest, approval_id, approval_payload_hash)
     VALUES ($1,$2,'ACTIVE','ORG_POSITION','{"userId":"u.owner","orgPositionIds":["pos.p110"]}'::jsonb,'sha256:subject','listing.p110','1','sha256:revision',
        $3,'sha256:package',$4,$5,$6::jsonb,$7,'{}'::jsonb,'{"userId":"u.owner"}'::jsonb,'p1-10 test',$8,$9,$10,'sha256:approval')`,
    [grantId, tenantId, ROLE_PACKAGE_ID, release.id, issued.manifest.releaseContentDigest, JSON.stringify(capabilities),
      grantCapabilityDigest(capabilities), `${grantId}-idem`, `sha256:request-${grantId}`, `${grantId}-approval`],
  );
  return capabilities;
}

async function insertSession({ manifest, lease, tenantId = TENANT, status = 'ACTIVE' }) {
  const sessionId = String(manifest.sessionId);
  await client.query(
    `INSERT INTO market_session
       (session_id, tenant_id, status, principal_user_id, org_position_id, listing_id, grant_id, release_id,
        release_manifest_id, release_manifest_digest, resolved_version, runtime_requirements, resource_id,
        resource_tenant_id, attestation_digest, purpose, idempotency_key, create_request_digest,
        session_manifest_id, manifest_digest, lease_id, revocation_epoch, expires_at, created_at, updated_at)
     VALUES ($1,$2,$3,'u.owner','pos.p110','listing.p110',$4,$5,$6, $7, $8::jsonb, '{}'::jsonb, $9, $2,
        $10,'p1-10 chain',$11,$12,$13,$14,$15,$16,$17,now(),now())`,
    [
      sessionId, tenantId, status, manifest.authorization.grantId, release.id, manifest.releaseManifestId,
      manifest.releaseManifestDigest, JSON.stringify(manifest.resolvedVersion), RESOURCE_ID, resource.attestationDigest,
      `${sessionId}-idem`, `sha256:session-request-${sessionId}`, manifest.sessionManifestId,
      manifest.contentDigest, lease.leaseId, Number(manifest.revocationEpoch ?? 1), lease.expiresAt,
    ],
  );
  await client.query(
    `INSERT INTO market_session_manifest
       (session_manifest_id, tenant_id, session_id, digest, schema_version, status, manifest, signing_key_id, issued_at, created_at)
     VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,$7,$8,now())`,
    [manifest.sessionManifestId, tenantId, sessionId, manifest.contentDigest, manifest.schemaVersion,
      JSON.stringify(manifest), manifest.signingKeyId, manifest.createdAt],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce, status, revocation_epoch,
        ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'ACTIVE',$8,$9,$10,$11,$12,$13,$14,now(),now())`,
    [lease.leaseId, tenantId, sessionId, manifest.contentDigest, RESOURCE_ID, lease.sequence, lease.nonce,
      lease.revocationEpoch, lease.ttlSeconds, lease.issuedAt, lease.expiresAt, lease.renewAfter,
      LEASE_SIGNING.keyId, JSON.stringify(lease)],
  );
}

before(async () => {
  const base = { user: 'mfg', password: 'mfg', persistent: false };
  const port = await freePort();
  try {
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: PG_DIR,
      port,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = `${error?.message ?? ''}`;
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: `${PG_DIR}-sqlascii`,
      port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  const activePort = epg.options.port;
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port: activePort, user: 'mfg', password: 'mfg', database: DB });
  await client.connect();
  await applyAllMigrations(client);
  pool = new Pool({ host: 'localhost', port: activePort, user: 'mfg', password: 'mfg', database: DB, max: 8 });

  await client.query(
    `INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch) VALUES ($1,'p1-10 node',$2,'active','enrolled',1)`,
    [NODE_ID, TENANT],
  );
  await client.query("INSERT INTO tenants (id,code,name) VALUES ('tenant-a','tenant-a','Tenant A') ON CONFLICT (id) DO NOTHING");
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, runtime_version, status) VALUES ('dsh-p110',$1,'0.2.1','running')`,
    [NODE_ID],
  );

  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerContextStudio(app, pool);
  await app.ready();

  // ---------- Knowledge 资产/版本/Index Build（真实 P1-3 API；RAGFlow 为进程内 mock） ----------
  knowledge = await createKnowledgeAssetAndVersion({ app, pool }, { assetId: KNOWLEDGE_ASSET_ID, version: KNOWLEDGE_VERSION });
  assert.equal(knowledge.frozen.status, 200, JSON.stringify(knowledge.frozen.body));
  await client.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, created_by, finished_at)
     VALUES ('aer.p110.knowledge',$1,$2,$3,'ds.p110','asset-technical-gate-v1','passed','dev',now())`,
    [TENANT, knowledge.versionId, knowledge.fixture.contentDigest],
  );
  await client.query("UPDATE asset_version SET eval_status='passed' WHERE id=$1", [knowledge.versionId]);
  const evaluated = await callJson(app, 'POST', `/api/v1/asset-versions/${encodeURIComponent(knowledge.versionId)}/lifecycle`, { to: 'EVALUATED' });
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  const buildResponse = await callJson(app, 'POST', `/api/v1/knowledge/versions/${encodeURIComponent(knowledge.versionId)}/index-builds`,
    { engineConfig: engineConfig() }, { 'idempotency-key': 'idem.p110.build' });
  assert.equal(buildResponse.status, 201, JSON.stringify(buildResponse.body));
  knowledgeBuildId = buildResponse.body.indexBuildId;
  const verifiedBuild = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${knowledgeBuildId}/verify`, {});
  assert.equal(verifiedBuild.status, 200, JSON.stringify(verifiedBuild.body));
  const publishedBuild = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${knowledgeBuildId}/publish`, {});
  assert.equal(publishedBuild.status, 200, JSON.stringify(publishedBuild.body));
  const publishedKnowledge = await callJson(app, 'POST', `/api/v1/asset-versions/${encodeURIComponent(knowledge.versionId)}/lifecycle`, { to: 'PUBLISHED' });
  assert.equal(publishedKnowledge.status, 200, JSON.stringify(publishedKnowledge.body));

  // ---------- Context Provider（P1-4 资产化 + 绑定 + 发布） ----------
  const providerResponse = await callJson(app, 'POST', '/api/v1/context-providers', {
    id: CONTEXT_PROVIDER_ID,
    name: 'P1-10 order context',
    sourceKind: 'request-facts',
    supportedScopes: [],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    assetId: CONTEXT_ASSET_ID,
    assetVersion: CONTEXT_VERSION,
    providerRef: CONTEXT_PROVIDER_REF,
    tenantId: TENANT,
    publish: true,
  });
  assert.equal(providerResponse.status, 200, JSON.stringify(providerResponse.body));
  // publish=true 已写入同 digest 的 passed asset_evaluation_runs，并把 eval_status 投影为 passed。
  const contextRow = (await client.query('SELECT schema, content_digest, lifecycle_state, eval_status FROM asset_version WHERE id=$1', [CONTEXT_VERSION_ID])).rows[0];
  assert.ok(contextRow, 'context asset version must exist');
  assert.equal(contextRow.lifecycle_state, 'PUBLISHED', 'context provider version must be published for a CONTEXT entry');
  assert.equal(contextRow.eval_status, 'passed');
  contextContent = contextRow.schema;
  contextDigest = contextRow.content_digest;
  contextLifecycleState = contextRow.lifecycle_state;

  // ---------- RolePackage(knowledge+contexts) → BuildArtifact → ReleaseManifest ----------
  const role = await callJson(app, 'POST', '/api/v1/roles', { id: ROLE_ID, name: 'P1-10 analyst', tenantId: TENANT });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const rolePackage = await callJson(app, 'POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.p110', toolDeny: [] },
    assets: {
      knowledge: [{ versionId: knowledge.versionId }],
      contexts: [{ versionId: CONTEXT_VERSION_ID }],
    },
  });
  assert.equal(rolePackage.status, 200, JSON.stringify(rolePackage.body));

  const build = await callJson(app, 'POST', '/api/v1/build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  artifact = build.body;
  // P1-BA-KD：knowledge 依赖进入工件 content_digest；同一 RolePackage 去掉 knowledge 复算必须不同。
  assert.equal(artifact.dependency_manifest.contentDigestSchema, BUILD_CONTENT_DIGEST_SCHEMA_V2);
  const knowledgeDependencies = await loadDshKnowledgeBindings(pool, ROLE_PACKAGE_ID);
  assert.deepEqual(knowledgeDependencies.map((item) => item.assetVersionId), [knowledge.versionId]);
  const rebuilt = compileDshPackage(
    rolePackage.body, artifact.compiler_version, artifact.runtime_version,
    await loadDshToolBindings(pool, ROLE_PACKAGE_ID), knowledgeDependencies,
  );
  assert.equal(rebuilt.contentDigest, artifact.content_digest, 'artifact digest must bind knowledge');
  const withoutKnowledge = compileDshPackage(
    rolePackage.body, artifact.compiler_version, artifact.runtime_version,
    await loadDshToolBindings(pool, ROLE_PACKAGE_ID),
  );
  assert.notEqual(withoutKnowledge.contentDigest, artifact.content_digest, 'knowledge must change the artifact digest');

  const releaseResponse = await callJson(app, 'POST', '/api/v1/package-releases', { artifactId: artifact.id });
  assert.equal(releaseResponse.status, 200, JSON.stringify(releaseResponse.body));
  release = releaseResponse.body;
  assert.equal(release.content_digest, artifact.content_digest);
  // 夹具：把发布推进到 ACTIVE 并固定一条同 digest 的通过评估（真实审批链属 P1-6/P1-9）。
  await client.query("UPDATE package_release SET status='ACTIVE' WHERE id=$1", [release.id]);
  await client.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
     VALUES ('evr.p110','${TENANT}','${artifact.id}','${artifact.content_digest}','ds.p110','artifact-technical-gate-v1','passed',now(),'${release.id}','${artifact.content_digest}')`,
  );
  await client.query("UPDATE package_release SET evaluation_run_id='evr.p110' WHERE id=$1", [release.id]);
  issued = await issueReleaseManifest(pool, { releaseId: release.id, createdBy: 'dev' });
  assert.equal(issued.contentDigest, issued.manifest.contentDigest);
  assert.equal(issued.manifest.releaseContentDigest, artifact.content_digest);
  assert.equal(issued.manifest.artifactDigest, artifact.content_digest);

  // ---------- SessionManifest（Grant 第五维 knowledge + 节点能力） ----------
  await seedGrant(GRANT_ID, { knowledgeRefs: [`${knowledge.assetId}@${knowledge.version}`] });
  sessionBuilt = buildSessionManifest({
    principal: { userId: 'u.owner', orgPositionIds: ['pos.p110'] },
    grant: grantSnapshot({}, { knowledge: [`${knowledge.assetId}@${knowledge.version}`] }),
    resource,
    releaseManifest: issued.manifest,
    releaseTrustedKeys: loadReleaseTrustedKeys(process.env),
    policyVersion: 'pol.p110',
    sessionId: SESSION_ID,
    sessionManifestId: 'sman.p110.chain',
    nodeCapabilities: ['knowledge.reference.v1', 'context.provider.v1'],
    revocationEpoch: 1,
    now: new Date(),
    signing: SIGNING,
    leaseSigning: LEASE_SIGNING,
  });
  await insertSession({ manifest: sessionBuilt.manifest, lease: sessionBuilt.lease });
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, status, session_id) VALUES ('task.p110','dsh-p110','running',$1)`,
    [SESSION_ID],
  );
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
       ($1,$2,'knowledge.retrieve',$4,'allow'),
       ($1,$3,'context.resolve',$4,'allow')`,
    [NODE_ID, `knowledge:${knowledge.assetId}@${knowledge.version}`, `context-provider:${CONTEXT_PROVIDER_REF}`, TENANT],
  );
  const issuedRit = await issueRuntimeIdentity(pool, {
    kind: 'node',
    nodeId: NODE_ID,
    resourceId: RESOURCE_ID,
    requestedScope: ['knowledge.retrieve', 'context.resolve'],
    ttlSeconds: 300,
    audience: 'eaagp-runtime-resolve',
    env: process.env,
  });
  ritToken = issuedRit.token;
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  try { await client?.end(); } catch { /* ignore */ }
  await epg?.stop().catch(() => {});
  for (const dir of new Set([PG_DIR, epg?.options?.databaseDir].filter(Boolean))) {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
  }
});

// ============================== 1. validate（D4） ==============================

test('AC-VAL-01/02：knowledge validate 接专用校验器（skeleton:false）+ contentDigest == 冻结 digest + 域内码', async () => {
  const valid = await callJson(app, 'POST', '/api/v1/asset-types/knowledge/validate', {
    schemaVersion: 'eaagp.knowledge/v2',
    content: knowledge.fixture.content,
  });
  assert.equal(valid.status, 200, JSON.stringify(valid.body));
  assert.equal(valid.body.valid, true);
  assert.equal(valid.body.skeleton, false);
  assert.equal(valid.body.validatorId, 'eaagp.knowledge-validation/v2');
  // AC-VAL-01：与冻结时写入的 asset_version.content_digest 逐字相等。
  assert.equal(valid.body.contentDigest, knowledge.fixture.contentDigest);
  assert.equal((await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [knowledge.versionId])).rows[0].content_digest,
    valid.body.contentDigest);

  const unknownKey = await callJson(app, 'POST', '/api/v1/asset-types/knowledge/validate', {
    schemaVersion: 'eaagp.knowledge/v2',
    content: { ...knowledge.fixture.content, inlineBody: 'must be rejected' },
  });
  assert.equal(unknownKey.status, 422, JSON.stringify(unknownKey.body));
  assert.equal(unknownKey.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
  assert.equal(unknownKey.body.error.details.domainCode, 'KNOWLEDGE_CONTENT_INVALID');
  assert.equal(unknownKey.body.error.details.skeleton, false);
  assert.equal(unknownKey.body.error.details.valid, false);

  const missingDigest = JSON.parse(JSON.stringify(knowledge.fixture.content));
  delete missingDigest.documentManifest.artifactDigest;
  const missing = await callJson(app, 'POST', '/api/v1/asset-types/knowledge/validate', {
    schemaVersion: 'eaagp.knowledge/v2',
    content: missingDigest,
  });
  assert.equal(missing.status, 422, JSON.stringify(missing.body));
  assert.equal(missing.body.error.details.domainCode, 'KNOWLEDGE_CONTENT_INVALID');
  assert.ok(String(missing.body.error.details.diagnostics?.[0]?.message ?? '').includes('artifactDigest'));
});

test('AC-VAL-03/04：context validate 接专用校验器（skeleton:false）+ providerRef/delivery/绑定/secret 负向', async () => {
  const valid = await callJson(app, 'POST', '/api/v1/asset-types/context/validate', {
    schemaVersion: 'eaagp.context/v1',
    content: contextContent,
  });
  assert.equal(valid.status, 200, JSON.stringify(valid.body));
  assert.equal(valid.body.valid, true);
  assert.equal(valid.body.skeleton, false);
  assert.equal(valid.body.validatorId, 'eaagp.context-validation/v1');
  assert.equal(valid.body.contentDigest, contextDigest);
  assert.equal(valid.body.providerRef, CONTEXT_PROVIDER_REF);
  assert.equal(valid.body.sourceKind, 'request-facts');

  const badRef = await callJson(app, 'POST', '/api/v1/asset-types/context/validate', {
    schemaVersion: 'eaagp.context/v1',
    content: { ...contextContent, providerRef: 'Bad.Ref@1.0.0' },
  });
  assert.equal(badRef.status, 422, JSON.stringify(badRef.body));
  assert.equal(badRef.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
  assert.equal(badRef.body.error.details.domainCode, 'CONTEXT_PROVIDER_DECLARATION_INVALID');
  assert.equal(badRef.body.error.details.skeleton, false);

  const badDelivery = await callJson(app, 'POST', '/api/v1/asset-types/context/validate', {
    schemaVersion: 'eaagp.context/v1',
    content: { ...contextContent, delivery: 'GATEWAY' },
  });
  assert.equal(badDelivery.status, 422, JSON.stringify(badDelivery.body));
  assert.equal(badDelivery.body.error.details.domainCode, 'CONTEXT_PROVIDER_DECLARATION_INVALID');

  const boundMismatch = await callJson(app, 'POST', '/api/v1/asset-types/context/validate', {
    schemaVersion: 'eaagp.context/v1',
    content: { ...contextContent, provider: { ...contextContent.provider, providerRef: 'other-context@1.2.0' } },
  });
  assert.equal(boundMismatch.status, 422, JSON.stringify(boundMismatch.body));
  assert.equal(boundMismatch.body.error.details.domainCode, 'CONTEXT_PROVIDER_REF_MISMATCH');

  const plaintextSecret = await callJson(app, 'POST', '/api/v1/asset-types/context/validate', {
    schemaVersion: 'eaagp.context/v1',
    content: { ...contextContent, provider: { ...contextContent.provider, config: { apiKey: 'plaintext' } } },
  });
  assert.equal(plaintextSecret.status, 422, JSON.stringify(plaintextSecret.body));
  assert.equal(plaintextSecret.body.error.details.domainCode, 'SECRET_CONTENT_DETECTED');
});

test('AC-VAL-05：v63 收紧注册表 schema（两行 additionalProperties:false / x-p02-skeleton:false / 必填完整 / 可重入）', async () => {
  const rows = (await client.query(
    `SELECT asset_type_code, schema_version, validator_id, json_schema
       FROM asset_type_schema
      WHERE (asset_type_code, schema_version) IN (('knowledge','eaagp.knowledge/v2'), ('context','eaagp.context/v1'))
      ORDER BY asset_type_code`,
  )).rows;
  assert.equal(rows.length, 2);
  const byCode = Object.fromEntries(rows.map((row) => [row.asset_type_code, row]));
  assert.equal(byCode.knowledge.validator_id, 'eaagp.knowledge-validation/v2');
  assert.equal(byCode.context.validator_id, 'eaagp.context-validation/v1');
  for (const [code, row] of Object.entries(byCode)) {
    assert.equal(row.json_schema.additionalProperties, false, `${code}: additionalProperties must be false`);
    assert.equal(row.json_schema['x-p02-skeleton'], false, `${code}: x-p02-skeleton must be false`);
    assert.equal(row.json_schema['x-p1-validator'], row.validator_id, `${code}: x-p1-validator must equal validator_id`);
  }
  assert.deepEqual(byCode.knowledge.json_schema.required,
    ['schemaVersion', 'description', 'sourceSnapshot', 'documentManifest', 'parser', 'chunking', 'acl', 'retrieval', 'required']);
  assert.deepEqual(byCode.context.json_schema.required,
    ['schemaVersion', 'provider', 'providerRef', 'delivery', 'required', 'accessScope']);
  assert.deepEqual(byCode.context.json_schema.properties.provider.required,
    ['providerId', 'providerRef', 'sourceKind', 'supportedScopes', 'freshnessSeconds', 'authRequirements', 'config', 'sections']);

  // P0 骨架 knowledge v1 仍只读保留（历史内容不被新规则误杀）。
  const legacy = (await client.query("SELECT json_schema FROM asset_type_schema WHERE asset_type_code='knowledge' AND schema_version='eaagp.knowledge/v1'")).rows[0];
  assert.equal(legacy.json_schema['x-p02-skeleton'], true);
  const legacyValidate = await callJson(app, 'POST', '/api/v1/asset-types/knowledge/validate', {
    content: { description: 'legacy', parserVersion: 'parser-v1', chunkStrategy: { size: 400 }, retrievalConfig: { topK: 5 }, sourceRefs: ['doc.legacy'] },
  });
  assert.equal(legacyValidate.status, 200, JSON.stringify(legacyValidate.body));
  assert.equal(legacyValidate.body.skeleton, true);

  // 迁移幂等：重复执行 v63 语句不改变 schema digest。
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(join(HERE, '../db/migration-v63-p1-knowledge-context-schema-tighten.sql'), 'utf8').replace(/--[^\n]*/g, '');
  const before = JSON.stringify(byCode.knowledge.json_schema);
  for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  const after = (await client.query("SELECT json_schema FROM asset_type_schema WHERE asset_type_code='knowledge' AND schema_version='eaagp.knowledge/v2'")).rows[0].json_schema;
  assert.equal(JSON.stringify(after), before);
});

// ============================== 2. 409 干净树（真实路由 + DB） ==============================

test('409：重复 freeze 经 POST /api/v1/assets/:id/versions → 409 ASSET_VERSION_ALREADY_EXISTS，旧行不变', async () => {
  const assetId = 'tool.p110.freeze';
  const created = await callJson(app, 'POST', '/api/v1/assets', { id: assetId, kind: 'tool', name: 'freeze target', tenantId: TENANT });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const content = { schema: { name: 'freeze target' }, deps: [], acl: {}, source: {} };
  const first = await callJson(app, 'POST', `/api/v1/assets/${assetId}/versions`, { version: '1.0.0', ...content });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const stored = (await client.query('SELECT * FROM asset_version WHERE id=$1', [`${assetId}@1.0.0`])).rows[0];

  const sameContent = await callJson(app, 'POST', `/api/v1/assets/${assetId}/versions`, { version: '1.0.0', ...content });
  assert.equal(sameContent.status, 409, JSON.stringify(sameContent.body));
  assert.equal(sameContent.body.error.code, 'ASSET_VERSION_ALREADY_EXISTS');

  const changedContent = await callJson(app, 'POST', `/api/v1/assets/${assetId}/versions`, {
    version: '1.0.0', schema: { name: 'changed' }, deps: [], acl: {}, source: {},
  });
  assert.equal(changedContent.status, 409, JSON.stringify(changedContent.body));
  assert.equal(changedContent.body.error.code, 'ASSET_VERSION_ALREADY_EXISTS');

  const still = (await client.query('SELECT * FROM asset_version WHERE id=$1', [`${assetId}@1.0.0`])).rows[0];
  assert.equal(still.content_digest, stored.content_digest);
  assert.deepEqual(still.schema, stored.schema);
});

// ============================== 3. Knowledge/Context 全链 ==============================

test('全链：BuildArtifact 固定 knowledge/contexts 精确版本 + digest（无 KB/MEMORY）', async () => {
  const stored = (await client.query('SELECT dependency_manifest FROM build_artifact WHERE id=$1', [artifact.id])).rows[0];
  const manifest = stored.dependency_manifest;
  assert.ok(Array.isArray(manifest.knowledge), 'dependency_manifest.knowledge must exist');
  assert.ok(Array.isArray(manifest.contexts), 'dependency_manifest.contexts must exist');
  assert.deepEqual(manifest.knowledge, [{
    assetId: KNOWLEDGE_ASSET_ID,
    assetVersionId: knowledge.versionId,
    version: KNOWLEDGE_VERSION,
    digest: knowledge.fixture.contentDigest,
  }]);
  assert.deepEqual(manifest.contexts, [{
    assetId: CONTEXT_ASSET_ID,
    assetVersionId: CONTEXT_VERSION_ID,
    version: CONTEXT_VERSION,
    digest: contextDigest,
  }]);
  // 既有桶不被破坏（无 tools/skills/ontologies 时只保留 patch）。
  assert.ok(Array.isArray(manifest.patch));
  assert.equal(manifest.tools, undefined);
  assert.equal(manifest.ontologies, undefined);
  console.log('[evidence] dependency_manifest =', JSON.stringify({ knowledge: manifest.knowledge, contexts: manifest.contexts }));
});

test('全链：ReleaseManifest 由生产路径产出 KNOWLEDGE/CONTEXT Entry（不再 KB/MEMORY）且验签通过', async () => {
  const manifest = issued.manifest;
  const types = manifest.entries.map((entry) => entry.type);
  assert.ok(types.includes('KNOWLEDGE'), 'ReleaseManifest must include KNOWLEDGE');
  assert.ok(types.includes('CONTEXT'), 'ReleaseManifest must include CONTEXT');
  assert.equal(types.includes('KB'), false, 'new builds must not emit KB');
  assert.equal(types.includes('MEMORY'), false, 'new builds must not emit MEMORY');

  const knowledgeEntry = manifest.entries.find((entry) => entry.type === 'KNOWLEDGE');
  assert.equal(knowledgeEntry.ref, KNOWLEDGE_ASSET_ID);
  assert.equal(knowledgeEntry.assetId, KNOWLEDGE_ASSET_ID);
  assert.equal(knowledgeEntry.assetVersionId, knowledge.versionId);
  assert.equal(knowledgeEntry.version, KNOWLEDGE_VERSION);
  assert.equal(knowledgeEntry.indexBuildId, knowledgeBuildId);
  assert.equal(knowledgeEntry.providerRef, 'ragflow-provider@1.0.0');
  assert.equal(knowledgeEntry.digest, knowledge.fixture.contentDigest);
  assert.equal(knowledgeEntry.delivery, 'REFERENCE');
  assert.equal(knowledgeEntry.required, true);
  assert.equal(knowledgeEntry.mandatory, true);
  assert.equal(knowledgeEntry.accessScope, `tenant:${TENANT}`);
  const buildRow = (await client.query(
    'SELECT verification_digest, build_spec_digest FROM knowledge_index_build WHERE index_build_id=$1',
    [knowledgeBuildId],
  )).rows[0];
  assert.equal(knowledgeEntry.metadata.indexBuildDigest, buildRow.verification_digest ?? buildRow.build_spec_digest);

  const contextEntry = manifest.entries.find((entry) => entry.type === 'CONTEXT');
  assert.equal(contextEntry.ref, CONTEXT_ASSET_ID);
  assert.equal(contextEntry.assetVersionId, CONTEXT_VERSION_ID);
  assert.equal(contextEntry.indexBuildId, null);
  assert.equal(contextEntry.providerRef, CONTEXT_PROVIDER_REF);
  assert.equal(contextEntry.digest, contextDigest);
  assert.equal(contextEntry.required, true);
  assert.equal(contextEntry.accessScope, `tenant:${TENANT}`);

  const verified = verifyReleaseManifest(manifest, loadReleaseTrustedKeys(process.env));
  assert.equal(verified.digestBound, true);
  assert.equal(verified.signatureValid, true);
  console.log('[evidence] ReleaseManifest KNOWLEDGE =', JSON.stringify(knowledgeEntry));
  console.log('[evidence] ReleaseManifest CONTEXT  =', JSON.stringify(contextEntry));
});

test('全链：SessionManifest 携带 KNOWLEDGE/CONTEXT 且验签通过（签名覆盖 Entry）', () => {
  const manifest = sessionBuilt.manifest;
  const types = manifest.entries.map((entry) => entry.type);
  assert.ok(types.includes('KNOWLEDGE'));
  assert.ok(types.includes('CONTEXT'));
  const verified = verifySessionManifest(manifest, { trustedKeys: [SIGNING] });
  assert.equal(verified.ok, true, JSON.stringify(verified.failures));
  const tampered = JSON.parse(JSON.stringify(manifest));
  tampered.entries.find((entry) => entry.type === 'KNOWLEDGE').providerRef = 'other-provider@9.9.9';
  const tamperedVerified = verifySessionManifest(tampered, { trustedKeys: [SIGNING] });
  assert.equal(tamperedVerified.ok, false);
  assert.ok(tamperedVerified.failures.some((failure) => failure.code === 'MF_DIGEST_MISMATCH'));
});

test('全链：Runtime Resolve KNOWLEDGE → 200 来源/版本/digest + Decision/Audit（mock RAGFlow）', async () => {
  const beforeDecisions = await countRows('SELECT count(*)::int AS n FROM authorization_decisions');
  const beforeAudits = await countRows('SELECT count(*)::int AS n FROM runtime_audit_event');
  const result = await resolveRuntimeReference({
    pool,
    req: fakeReq({
      token: ritToken,
      body: {
        schemaVersion: 'eaagp.runtime-resolve/v1',
        sessionId: SESSION_ID,
        taskId: 'task.p110',
        entryRef: KNOWLEDGE_ASSET_ID,
        assetVersionId: knowledge.versionId,
        indexBuildId: knowledgeBuildId,
        kind: 'KNOWLEDGE_SEARCH',
        request: { query: 'doc-001', topK: 5 },
      },
    }),
    env: process.env,
  });
  assert.equal(result.entryRef, KNOWLEDGE_ASSET_ID);
  assert.equal(result.assetVersionId, knowledge.versionId);
  assert.equal(result.indexBuildId, knowledgeBuildId);
  assert.equal(result.providerRef, 'ragflow-provider@1.0.0');
  assert.equal(result.delivery, 'REFERENCE');
  assert.equal(result.dataComplete, true);
  assert.ok(result.items.length >= 1, 'mock RAGFlow must return at least one chunk');
  for (const item of result.items) {
    assert.equal(item.assetVersionId, knowledge.versionId);
    assert.equal(item.indexBuildId, knowledgeBuildId);
    assert.ok(item.sourceRef, 'sourceRef must be present');
    assert.ok(item.contentDigest, 'contentDigest must be present');
  }
  assert.ok(result.decisionId);
  assert.ok(result.auditId);
  assert.equal(await countRows('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions + 1);
  assert.equal(await countRows('SELECT count(*)::int AS n FROM runtime_audit_event'), beforeAudits + 1);
  console.log('[evidence] runtime KNOWLEDGE item =', JSON.stringify(result.items[0]));
});

test('全链：Runtime Resolve CONTEXT → 200（Provider 绑定 + ACL/PDP）', async () => {
  const result = await resolveRuntimeReference({
    pool,
    req: fakeReq({
      token: ritToken,
      body: {
        schemaVersion: 'eaagp.runtime-resolve/v1',
        sessionId: SESSION_ID,
        taskId: 'task.p110',
        entryRef: CONTEXT_ASSET_ID,
        assetVersionId: CONTEXT_VERSION_ID,
        indexBuildId: null,
        kind: 'CONTEXT_RESOLVE',
        request: {
          section: 'work',
          facts: [{ text: '工单 WO-1100 当前在焊接工序', sourceRef: 'doc.workorder.WO-1100', version: 'gen-2026-11-26', section: 'work', acl: {} }],
        },
      },
    }),
    env: process.env,
  });
  assert.equal(result.entryRef, CONTEXT_ASSET_ID);
  assert.equal(result.assetVersionId, CONTEXT_VERSION_ID);
  assert.equal(result.indexBuildId, null);
  assert.equal(result.providerRef, CONTEXT_PROVIDER_REF);
  assert.equal(result.delivery, 'REFERENCE');
  assert.equal(result.dataComplete, true);
  assert.ok(result.items.length >= 1);
  assert.equal(result.items[0].locator.providerRef, CONTEXT_PROVIDER_REF);
  console.log('[evidence] runtime CONTEXT item =', JSON.stringify(result.items[0]));
});

// ============================== 4. required / Grant 失败路径 ==============================

test('required 失败：节点能力缺失 → SM_REQUIRED_ENTRY_UNAVAILABLE（KNOWLEDGE/CONTEXT 各自独立）', () => {
  const base = {
    principal: { userId: 'u.owner', orgPositionIds: ['pos.p110'] },
    resource,
    releaseManifest: issued.manifest,
    releaseTrustedKeys: loadReleaseTrustedKeys(process.env),
    policyVersion: 'pol.p110',
    sessionId: 'ses.p110.required',
    sessionManifestId: 'sman.p110.required',
    revocationEpoch: 1,
    now: new Date(),
    signing: SIGNING,
    leaseSigning: LEASE_SIGNING,
  };
  const noKnowledgeCapability = codeOf(() => buildSessionManifest({
    ...base,
    grant: grantSnapshot({}, { knowledge: [`${knowledge.assetId}@${knowledge.version}`] }),
    nodeCapabilities: ['context.provider.v1'],
  }));
  assert.equal(noKnowledgeCapability.code, 'SM_REQUIRED_ENTRY_UNAVAILABLE');
  assert.equal(noKnowledgeCapability.status, 409);

  const noContextCapability = codeOf(() => buildSessionManifest({
    ...base,
    grant: grantSnapshot({}, { knowledge: [`${knowledge.assetId}@${knowledge.version}`] }),
    nodeCapabilities: ['knowledge.reference.v1'],
  }));
  assert.equal(noContextCapability.code, 'SM_REQUIRED_ENTRY_UNAVAILABLE');
  assert.equal(noContextCapability.status, 409);
});

test('required 失败：Grant 未声明 knowledge 能力 → SM_KNOWLEDGE_NOT_GRANTED', () => {
  const failure = codeOf(() => buildSessionManifest({
    principal: { userId: 'u.owner', orgPositionIds: ['pos.p110'] },
    resource,
    releaseManifest: issued.manifest,
    releaseTrustedKeys: loadReleaseTrustedKeys(process.env),
    policyVersion: 'pol.p110',
    sessionId: 'ses.p110.ungranted',
    sessionManifestId: 'sman.p110.ungranted',
    nodeCapabilities: ['knowledge.reference.v1', 'context.provider.v1'],
    revocationEpoch: 1,
    now: new Date(),
    signing: SIGNING,
    leaseSigning: LEASE_SIGNING,
    grant: grantSnapshot(),
  }));
  assert.equal(failure.code, 'SM_KNOWLEDGE_NOT_GRANTED');
  assert.equal(failure.status, 409);
});

// ============================== 5. 历史 Manifest 兼容 ==============================

test('历史兼容：P0 KB/MEMORY ReleaseManifest 仍可验签并签发 Session（KB/MEMORY 只读保留）', () => {
  const releaseManifest = manualReleaseManifest([
    { type: 'KB', ref: 'kb.p110-legacy', version: '1.0.0', digest: D('4'), delivery: 'CONNECTOR', mandatory: false, metadata: { kbId: 'kb.p110-legacy' } },
    { type: 'MEMORY', ref: 'memory.p110-legacy', version: '1.0.0', digest: D('5'), delivery: 'REFERENCE', mandatory: false },
  ]);
  const verified = verifyReleaseManifest(releaseManifest, loadReleaseTrustedKeys(process.env));
  assert.equal(verified.digestBound, true);
  assert.equal(verified.signatureValid, true);

  const built = buildSessionManifest({
    principal: { userId: 'u.owner', orgPositionIds: ['pos.p110'] },
    grant: { ...grantSnapshot(), releaseId: releaseManifest.releaseId, releaseContentDigest: releaseManifest.releaseContentDigest },
    resource,
    releaseManifest,
    releaseTrustedKeys: loadReleaseTrustedKeys(process.env),
    policyVersion: 'pol.p110',
    sessionId: 'ses.p110.legacy',
    sessionManifestId: 'sman.p110.legacy',
    nodeCapabilities: [],
    revocationEpoch: 1,
    now: new Date(),
    signing: SIGNING,
    leaseSigning: LEASE_SIGNING,
  });
  assert.deepEqual(built.manifest.entries.map((entry) => entry.type), ['KB', 'MEMORY']);
  assert.equal(built.manifest.kbRefs.length, 1);
  assert.equal(built.manifest.memoryRefs.length, 1);
  assert.equal(verifySessionManifest(built.manifest, { trustedKeys: [SIGNING] }).ok, true);
});

test('历史兼容：新生产者不写 KB/MEMORY usage_type，ReleaseManifest 也无 legacy Entry', async () => {
  // 生产端 collectManifestEntries 只从 role_package_assets + 角色/策略/运行时构造 Entry，
  // 因此历史 role_package_assets 若仍是 usage_type=KB/MEMORY 会被 entryTypeForUsageType fail-closed。
  const before = (await client.query("SELECT count(*)::int AS n FROM role_package_assets WHERE usage_type IN ('KB','MEMORY','kb','memory')")).rows[0].n;
  assert.equal(Number(before), 0, 'new RolePackage composition must not write legacy usage types');
  assert.equal(issued.manifest.entries.some((entry) => entry.type === 'KB' || entry.type === 'MEMORY'), false);
});
