// EAAGP-PHASE2-P1 / P1-5：Runtime Provider Resolve（契约 §4 的 10 个检查点）端到端测试。
//
// 覆盖：
//   - P1 RIT（无 RIT 401）；P2 Session 状态；P3 Lease/纪元；P4/P5 Entry 逐字匹配与 REFERENCE；
//   - P6 Grant；P7 Subscription（默认关闭）；P8 每次 PDP（PERMIT/DENY 都落 authorization_decisions）；
//   - P9 Provider 解析 + 反伪造（chunk digest/文档 manifest）+ 不可用降级（required vs optional）；
//   - P10 runtime_audit_event（PERMIT/DENY 都落库，审计失败 fail-closed）；
//   - 未绑定 Provider fail-closed、跨租户拒绝、索引构建废弃后拒绝、入口不在会话内。
//
// 真实性边界：Embedded Postgres + 进程内确定性 mock RAGFlow Adapter/Ed25519 测试密钥；
// 真实 RAGFlow、真实 ContextForge、生产部署 NOT RUN（O-02）。
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { issueToken } from '../src/auth-tokens.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerContextStudio } from '../src/context-studio.ts';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import {
  buildSessionManifest,
  verifySessionManifest,
} from '../src/delivery/session-manifest.ts';
import { grantCapabilityDigest } from '../src/delivery/grant-knowledge.ts';
import {
  RUNTIME_RESOLVE_PATH,
  registerRuntimeResolve,
  resolveRuntimeReference,
} from '../src/delivery/runtime-resolve.ts';
// G1-B：生产全局身份门（与 index.ts 同一实现）——用于验证纯 Bearer RIT 经受众门到达 resolve。
import { registerGlobalRuntimeIdentityGate } from '../src/global-runtime-auth.ts';
import { loadReleaseTrustedKeys } from '../src/delivery/schema.ts';
import { computeManifestContentDigest, signManifestBody } from '../src/asset-production.ts';
import { loadReleaseSigningConfig } from '../src/release-signing.ts';
import { issueRuntimeIdentity } from '../src/runtime-identity/index.ts';
import { RagFlowError, defaultRagFlowAdapter } from '../src/integrations/ragflow-adapter.ts';
import { createMockRagFlowAdapter } from '../src/integrations/ragflow-mock.ts';
import { createKnowledgeIndexBuild } from '../src/knowledge/index-build-service.ts';
import {
  evaluateKnowledgeRelevanceAlerts,
  summarizeKnowledgeRelevanceAudit,
} from '../src/knowledge/relevance-observability.ts';
import {
  TENANT,
  OTHER_TENANT,
  applyAllMigrations,
  callJson,
  createKnowledgeAssetAndVersion,
  engineConfig,
  freePort,
} from './p1-knowledge-fixtures.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p1_5_runtime_resolve_test';
const PG_DIR = join(HERE, `../.pgdata-test-p1-5-resolve-${process.pid}`);
const D = (char) => `sha256:${char.repeat(64)}`;
const sha256OfText = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const NODE_ID = 'node-001';
const NODE_B_ID = 'node-b';
const RESOURCE_ID = 'dsh-res.p15';
const CONTEXT_PROVIDER_REF = 'mfg-order-context@1.2.0';
const CONTEXT_ASSET_ID = 'context.mfg-order';
const CONTEXT_VERSION = '1.2.0';
const CONTEXT_VERSION_ID = `${CONTEXT_ASSET_ID}@${CONTEXT_VERSION}`;
const UNBOUND_PROVIDER_REF = 'unbound-context@1.0.0';

const releaseKey = generateKeyPairSync('ed25519');
const sessionKey = generateKeyPairSync('ed25519');
const leaseKey = generateKeyPairSync('ed25519');
const ritKey = generateKeyPairSync('ed25519');
const pem = (pair, type) => pair.privateKey.export({ type, format: 'pem' }).toString();
const spki = (pair) => pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const SIGNING = { privateKey: pem(sessionKey, 'pkcs8'), publicKey: spki(sessionKey), keyId: 'session-manifest-test' };
const LEASE_SIGNING = { privateKey: pem(leaseKey, 'pkcs8'), publicKey: spki(leaseKey), keyId: 'session-lease-test' };

let epg;
let client;
let pool;
let app;
let knowledge;
let buildId;
let adoptKnowledge;
let adoptBuildId;
let adoptEngineIndexVersion;
let adoptAdapter;
let defaultMock;
let contextDigest;
let seq = 0;

const ADOPT_ASSET_ID = 'knowledge.mfg-quality-adopt';
const ADOPT_DATASET_ID = 'ce2c0d988c8a11f1a831b16e504f25fa';
const ADOPT_SCENARIO_QUERY = '质量异常处理流程';
const ADOPT_CHUNK_TEXT = '质量异常处理流程：发现异常后由质检员在 QMS 登记异常单并通知责任工序。';

const resource = {
  resourceId: RESOURCE_ID,
  tenantId: TENANT,
  status: 'REGISTERED',
  attestationDigest: D('a'),
  attestationExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  runtimeVersion: '0.2.1',
};

function knowledgeEntry(overrides = {}) {
  return {
    type: 'KNOWLEDGE',
    ref: knowledge.assetId,
    assetId: knowledge.assetId,
    version: knowledge.version,
    assetVersionId: knowledge.versionId,
    indexBuildId: buildId,
    providerRef: 'ragflow-provider@1.0.0',
    delivery: 'REFERENCE',
    digest: knowledge.fixture.contentDigest,
    accessScope: `tenant:${TENANT}`,
    required: true,
    mandatory: true,
    metadata: { schemaVersion: 'eaagp.knowledge/v2', retrievalMode: 'hybrid' },
    ...overrides,
  };
}

function contextEntry(overrides = {}) {
  return {
    type: 'CONTEXT',
    ref: CONTEXT_ASSET_ID,
    assetId: CONTEXT_ASSET_ID,
    version: CONTEXT_VERSION,
    assetVersionId: CONTEXT_VERSION_ID,
    indexBuildId: null,
    providerRef: CONTEXT_PROVIDER_REF,
    delivery: 'REFERENCE',
    digest: contextDigest,
    accessScope: `tenant:${TENANT}`,
    required: true,
    mandatory: true,
    metadata: { schemaVersion: 'eaagp.context/v1', sourceKind: 'request-facts' },
    ...overrides,
  };
}

function releaseManifest(entries, overrides = {}) {
  const body = {
    schemaVersion: 'eaagp.release-manifest/v1',
    releaseManifestId: `rmf.p15.${++seq}`,
    tenantId: TENANT,
    roleId: 'role.qa.analyst',
    roleRevision: '1.0.0',
    rolePackageId: 'rp.p15',
    rolePackageDigest: D('e'),
    releaseId: 'rel.p15.001',
    releaseContentDigest: D('f'),
    artifactId: 'art.p15',
    artifactDigest: D('1'),
    compilerVersion: 'p0.2.0',
    runtimeRequirements: { runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' },
    entries,
    policyRef: { policyVersion: 'pol.p15', digest: D('2') },
    evaluationRunId: 'aer.p15',
    evaluationDigest: D('3'),
    createdAt: '2026-11-25T00:00:00.000Z',
    createdBy: 'tester',
    ...overrides,
    // 与 signManifestBody 使用同一把发布密钥。夹具以前漏写 body signingKeyId，信封仍带 keyId。
    signingKeyId: loadReleaseSigningConfig(process.env).keyId,
  };
  const contentDigest = computeManifestContentDigest(body);
  return { ...body, contentDigest, signature: signManifestBody(contentDigest, process.env) };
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
     VALUES ($1,$2,'ACTIVE','ORG_POSITION','{"userId":"u.owner","orgPositionIds":["pos.qa"]}'::jsonb,'sha256:subject','listing.p15','1','sha256:revision',
        'rp.p15','sha256:package','rel.p15.001',$3,$4::jsonb,$5,'{}'::jsonb,'{"userId":"u.owner"}'::jsonb,'p1-5 resolve',$6,$7,$8,'sha256:approval')`,
    [grantId, tenantId, D('f'), JSON.stringify(capabilities), grantCapabilityDigest(capabilities), `${grantId}-idem`, `sha256:request-${grantId}`, `${grantId}-approval`],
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
     VALUES ($1,$2,$3,'u.owner','pos.qa','listing.p15',$4,'rel.p15.001','rmf.p15', $5, $6::jsonb, '{}'::jsonb, $7, $2,
        $8,'p1-5 resolve',$9,$10,$11,$12,$13,$14,$15,now(),now())`,
    [
      sessionId, tenantId, status, manifest.authorization.grantId, manifest.releaseManifestDigest,
      JSON.stringify(manifest.resolvedVersion), RESOURCE_ID, resource.attestationDigest,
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
  return { sessionId, grantId: manifest.authorization.grantId };
}

async function makeSession({ sessionId, grantId, knowledgeRefs, entries, nodeCapabilities = ['knowledge.reference.v1', 'context.provider.v1'], status = 'ACTIVE' }) {
  const grant = {
    grantId,
    tenantId: TENANT,
    status: 'ACTIVE',
    subject: { userId: 'u.owner', orgPositionIds: ['pos.qa'] },
    releaseId: 'rel.p15.001',
    releaseContentDigest: D('f'),
    allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [], ...(knowledgeRefs.length ? { knowledge: knowledgeRefs } : {}) },
    expiresAt: null,
    revision: 1,
  };
  const built = buildSessionManifest({
    principal: { userId: 'u.owner', orgPositionIds: ['pos.qa'] },
    grant,
    resource,
    releaseManifest: releaseManifest(entries),
    releaseTrustedKeys: loadReleaseTrustedKeys(process.env),
    policyVersion: 'pol.p15',
    sessionId,
    sessionManifestId: `sman.${sessionId}`,
    nodeCapabilities,
    revocationEpoch: 1,
    now: new Date(),
    signing: SIGNING,
    leaseSigning: LEASE_SIGNING,
  });
  const verified = verifySessionManifest(built.manifest, { trustedKeys: [SIGNING] });
  assert.equal(verified.ok, true, JSON.stringify(verified.failures));
  await insertSession({ manifest: built.manifest, lease: built.lease, status });
  return { built, sessionId, grantId };
}

async function issueRit({
  nodeId = NODE_ID,
  scope = ['knowledge.retrieve', 'context.resolve'],
  resourceId = RESOURCE_ID,
  audience = 'eaagp-runtime-resolve',
} = {}) {
  const issued = await issueRuntimeIdentity(pool, {
    kind: 'node',
    nodeId,
    resourceId,
    requestedScope: scope,
    ttlSeconds: 300,
    // 契约 §4.2 P1：受众逐字匹配本端点；个别用例故意使用错误受众。
    audience,
    env: process.env,
  });
  return issued.token;
}

let requestSeq = 0;
function fakeReq({ body, token }) {
  requestSeq += 1;
  return {
    id: `req.p15.${requestSeq}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
  };
}

function knowledgeBody(sessionId, overrides = {}) {
  return {
    schemaVersion: 'eaagp.runtime-resolve/v1',
    sessionId,
    taskId: 'task.p15',
    entryRef: knowledge.assetId,
    assetVersionId: knowledge.versionId,
    indexBuildId: buildId,
    kind: 'KNOWLEDGE_SEARCH',
    request: { query: 'doc-001', topK: 5 },
    ...overrides,
  };
}

function contextBody(sessionId, overrides = {}) {
  return {
    schemaVersion: 'eaagp.runtime-resolve/v1',
    sessionId,
    taskId: 'task.p15',
    entryRef: CONTEXT_ASSET_ID,
    assetVersionId: CONTEXT_VERSION_ID,
    indexBuildId: null,
    kind: 'CONTEXT_RESOLVE',
    request: {
      section: 'work',
      facts: [{ text: '工单 WO-1001 当前在焊接工序', sourceRef: 'doc.workorder.WO-1001', version: 'gen-2026-11-25', section: 'work', acl: {} }],
    },
    ...overrides,
  };
}

function codeOf(fn) {
  return fn().then(
    (value) => ({ value }),
    (error) => ({ code: error.code ?? null, status: error.status ?? null, message: error.message }),
  );
}

async function resolveDirect({ body, token, adapter, env }) {
  return resolveRuntimeReference({ pool, req: fakeReq({ body, token }), env: env ?? process.env, ...(adapter ? { adapter } : {}) });
}

/** D1-3：包装默认 mock，给命中条目注入确定分数（仍走真实 manifest 反伪造校验）。 */
function scoredAdapter(scores) {
  return {
    providerRef: 'ragflow-provider@1.0.0',
    mode: 'mock',
    async retrieve(input) {
      const result = await defaultMock.retrieve(input);
      return {
        ...result,
        items: result.items.map((item, index) => ({
          ...item,
          score: scores[index] ?? scores[scores.length - 1] ?? 0.5,
        })),
      };
    },
  };
}

async function countRows(sql, values = []) {
  return Number((await client.query(sql, values)).rows[0].n);
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'p1-5-resolve-'));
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

  let port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: 'mfg', password: 'mfg', port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port, user: 'mfg', password: 'mfg', database: DB });
  await client.connect();
  await applyAllMigrations(client);
  pool = new Pool({ host: 'localhost', port, user: 'mfg', password: 'mfg', database: DB, max: 8 });

  await client.query(
    `INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch) VALUES
       ($1,'node one',$3,'active','enrolled',1),
       ($2,'node b',$4,'active','enrolled',1)`,
    [NODE_ID, NODE_B_ID, TENANT, OTHER_TENANT],
  );
  await client.query("INSERT INTO tenants (id,code,name) VALUES ('tenant-a','tenant-a','Tenant A') ON CONFLICT (id) DO NOTHING");
  await client.query("INSERT INTO tenants (id,code,name) VALUES ('tenant-b','tenant-b','Tenant B') ON CONFLICT (id) DO NOTHING");
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, runtime_version, status) VALUES ('dsh-a1',$1,'0.2.1','running')`,
    [NODE_ID],
  );

  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerContextStudio(app, pool);
  registerDeliverySessions(app, pool);
  await app.ready();

  // ---------- Knowledge 资产/版本/索引构建（真实 P1-3 API 全链，RAGFlow 为进程内 mock） ----------
  knowledge = await createKnowledgeAssetAndVersion({ app, pool }, { version: '1.0.0' });
  const buildResponse = await callJson(app, 'POST', `/api/v1/knowledge/versions/${encodeURIComponent(knowledge.versionId)}/index-builds`,
    { engineConfig: engineConfig() }, { 'idempotency-key': 'idem.p15.build' });
  assert.equal(buildResponse.status, 201, JSON.stringify(buildResponse.body));
  buildId = buildResponse.body.indexBuildId;
  const verified = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${buildId}/verify`, {});
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  await client.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, created_by, finished_at)
     VALUES ('aer.p15.knowledge',$1,$2,$3,'ds.p15','asset-technical-gate-v1','passed','dev',now())`,
    [TENANT, knowledge.versionId, knowledge.fixture.contentDigest],
  );
  await client.query("UPDATE asset_version SET eval_status='passed' WHERE id=$1", [knowledge.versionId]);
  const evaluated = await callJson(app, 'POST', `/api/v1/asset-versions/${encodeURIComponent(knowledge.versionId)}/lifecycle`, { to: 'EVALUATED' });
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  const publishedBuild = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${buildId}/publish`, {});
  assert.equal(publishedBuild.status, 200, JSON.stringify(publishedBuild.body));
  const publishedVersion = await callJson(app, 'POST', `/api/v1/asset-versions/${encodeURIComponent(knowledge.versionId)}/lifecycle`, { to: 'PUBLISHED' });
  assert.equal(publishedVersion.status, 200, JSON.stringify(publishedVersion.body));

  // ---------- Context Provider（P1-4 资产化 + 绑定，request-facts 来源） ----------
  const providerResponse = await callJson(app, 'POST', '/api/v1/context-providers', {
    id: 'cp.mfg-order-context',
    name: 'Manufacturing order context',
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
  contextDigest = (await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [CONTEXT_VERSION_ID])).rows[0].content_digest;

  // 未绑定历史 provider（无 asset 四列）→ 运行时 fail-closed 的负向夹具。
  // provider_ref 存在但 asset_id/asset_version_id 为 NULL：P1-4 的「未绑定」语义。
  await client.query(
    `INSERT INTO context_provider_definitions
       (id, schema_version, source_kind, supported_scopes, freshness_seconds, auth_requirements, config, status, provider_ref)
     VALUES ('cp.unbound','eaagp.context/v1','request-facts','[]'::jsonb,30,'{"roles":[]}'::jsonb,'{}'::jsonb,'active',$1)`,
    [UNBOUND_PROVIDER_REF],
  );

  // ---------- PDP policy（节点主体 + 租户 data_scope；不引入管理员基线放行） ----------
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
       ($1,$2,'knowledge.retrieve',$4,'allow'),
       ($1,$3,'context.resolve',$4,'allow')`,
    [NODE_ID, `knowledge:${knowledge.assetId}@${knowledge.version}`, `context-provider:${CONTEXT_PROVIDER_REF}`, TENANT],
  );

  // reason 契约：knowledge providerRef 与 build 记录一致（P1-3 mock 默认 providerRef）。
  const buildProvider = (await client.query('SELECT provider_ref FROM knowledge_index_build WHERE index_build_id=$1', [buildId])).rows[0].provider_ref;
  assert.equal(buildProvider, 'ragflow-provider@1.0.0');

  // ---------- P1-15：adopt 既有 RAGFlow 数据集（场景 A）→ PUBLISHED build ----------
  adoptAdapter = createMockRagFlowAdapter({
    adoptedDatasets: [{
      engineDatasetId: ADOPT_DATASET_ID,
      name: '质量异常知识库',
      tenantId: TENANT,
      embeddingModel: 'bge-m3',
      documents: [{
        engineDocumentId: 'rgdoc-001',
        name: '质量异常处理流程.md',
        chunkTexts: [ADOPT_CHUNK_TEXT],
      }],
    }],
  });
  // 路由（POST /api/v1/runtime/resolve）不注入 adapter，走进程级默认 mock；同一份 fixture 也要注册到默认实例。
  defaultMock = defaultRagFlowAdapter(process.env);
  defaultMock.registerAdoptedDataset({
    engineDatasetId: ADOPT_DATASET_ID,
    name: '质量异常知识库',
    tenantId: TENANT,
    embeddingModel: 'bge-m3',
    documents: [{
      engineDocumentId: 'rgdoc-001',
      name: '质量异常处理流程.md',
      chunkTexts: [ADOPT_CHUNK_TEXT],
    }],
  });
  adoptKnowledge = await createKnowledgeAssetAndVersion({ app, pool }, { assetId: ADOPT_ASSET_ID, version: '1.0.0' });
  const adoptCreated = await createKnowledgeIndexBuild(pool, {
    params: { versionId: adoptKnowledge.versionId },
    body: {
      providerRef: 'ragflow-provider@1.0.0',
      indexBuildMode: 'adopt',
      engineDatasetId: ADOPT_DATASET_ID,
      idempotencyKey: 'idem.p15.adopt',
      verificationProbe: {
        schemaVersion: 'eaagp.knowledge-verify/v1',
        query: ADOPT_SCENARIO_QUERY,
        topK: 5,
        expectMinChunks: 1,
        engineIndexVersionExpect: 'same-as-build',
      },
    },
    headers: {},
    query: {},
    auth: {},
    id: 'req.p15.adopt',
  }, { adapter: adoptAdapter, providerRef: 'ragflow-provider@1.0.0' });
  assert.equal(adoptCreated.build.status, 'PUBLISHED', JSON.stringify(adoptCreated.build));
  assert.equal(adoptCreated.build.indexBuildMode, 'adopt');
  adoptBuildId = adoptCreated.build.indexBuildId;
  adoptEngineIndexVersion = adoptCreated.build.engineIndexVersion;

  await client.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, created_by, finished_at)
     VALUES ('aer.p15.adopt',$1,$2,$3,'ds.p15.adopt','asset-technical-gate-v1','passed','dev',now())`,
    [TENANT, adoptKnowledge.versionId, adoptKnowledge.fixture.contentDigest],
  );
  await client.query("UPDATE asset_version SET eval_status='passed' WHERE id=$1", [adoptKnowledge.versionId]);
  const adoptEvaluated = await callJson(app, 'POST', `/api/v1/asset-versions/${encodeURIComponent(adoptKnowledge.versionId)}/lifecycle`, { to: 'EVALUATED' });
  assert.equal(adoptEvaluated.status, 200, JSON.stringify(adoptEvaluated.body));
  const adoptPublished = await callJson(app, 'POST', `/api/v1/asset-versions/${encodeURIComponent(adoptKnowledge.versionId)}/lifecycle`, { to: 'PUBLISHED' });
  assert.equal(adoptPublished.status, 200, JSON.stringify(adoptPublished.body));

  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,'knowledge.retrieve',$3,'allow')`,
    [NODE_ID, `knowledge:${ADOPT_ASSET_ID}@1.0.0`, TENANT],
  );
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  try { await client?.end(); } catch { /* ignore */ }
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

// ============================== 会话夹具（每个用例独立 session/grant） ==============================

let shared = null;

async function sharedSession() {
  if (shared) return shared;
  const sessionId = 'ses.p15.happy';
  const grantId = 'grant.p15.happy';
  await seedGrant(grantId, { knowledgeRefs: [`${knowledge.assetId}@${knowledge.version}`] });
  shared = await makeSession({
    sessionId,
    grantId,
    knowledgeRefs: [`${knowledge.assetId}@${knowledge.version}`],
    entries: [knowledgeEntry(), contextEntry()],
  });
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, status, session_id) VALUES ('task.p15','dsh-a1','running',$1)`,
    [sessionId],
  );
  return shared;
}

// ============================== P1-15 adopt 会话夹具 ==============================

function adoptEntry(overrides = {}) {
  return {
    type: 'KNOWLEDGE',
    ref: ADOPT_ASSET_ID,
    assetId: ADOPT_ASSET_ID,
    version: '1.0.0',
    assetVersionId: adoptKnowledge.versionId,
    indexBuildId: adoptBuildId,
    providerRef: 'ragflow-provider@1.0.0',
    delivery: 'REFERENCE',
    digest: adoptKnowledge.fixture.contentDigest,
    accessScope: `tenant:${TENANT}`,
    required: true,
    mandatory: true,
    metadata: { schemaVersion: 'eaagp.knowledge/v2', retrievalMode: 'hybrid' },
    ...overrides,
  };
}

function adoptBody(sessionId, overrides = {}) {
  return {
    schemaVersion: 'eaagp.runtime-resolve/v1',
    sessionId,
    taskId: 'task.p15.adopt',
    entryRef: ADOPT_ASSET_ID,
    assetVersionId: adoptKnowledge.versionId,
    indexBuildId: adoptBuildId,
    kind: 'KNOWLEDGE_SEARCH',
    request: { query: ADOPT_SCENARIO_QUERY, topK: 5 },
    ...overrides,
  };
}

let sharedAdopt = null;

async function sharedAdoptSession() {
  if (sharedAdopt) return sharedAdopt;
  const sessionId = 'ses.p15.adopt';
  const grantId = 'grant.p15.adopt';
  await seedGrant(grantId, { knowledgeRefs: [`${ADOPT_ASSET_ID}@1.0.0`] });
  sharedAdopt = await makeSession({
    sessionId,
    grantId,
    knowledgeRefs: [`${ADOPT_ASSET_ID}@1.0.0`],
    entries: [adoptEntry()],
  });
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, status, session_id) VALUES ('task.p15.adopt','dsh-a1','running',$1)`,
    [sessionId],
  );
  return sharedAdopt;
}

// ============================== P1～P10 正向 ==============================

test('Runtime Resolve 正向：10 检查点全通过 → REFERENCE 结果含来源/版本/digest + Decision + Audit', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const beforeDecisions = await countRows('SELECT count(*)::int AS n FROM authorization_decisions');
  const beforeAudits = await countRows('SELECT count(*)::int AS n FROM runtime_audit_event');

  const response = await app.inject({
    method: 'POST',
    url: RUNTIME_RESOLVE_PATH,
    headers: { authorization: `Bearer ${token}` },
    payload: knowledgeBody(session.sessionId),
  });
  assert.equal(response.statusCode, 200, response.body);
  const body = JSON.parse(response.body);
  assert.equal(body.schemaVersion, 'eaagp.runtime-resolve-result/v1');
  assert.equal(body.entryRef, knowledge.assetId);
  assert.equal(body.assetVersionId, knowledge.versionId);
  assert.equal(body.indexBuildId, buildId);
  assert.equal(body.providerRef, 'ragflow-provider@1.0.0');
  assert.equal(body.delivery, 'REFERENCE');
  assert.equal(body.assetDigest, knowledge.fixture.contentDigest);
  assert.equal(body.dataComplete, true);
  assert.ok(body.items.length > 0, 'mock provider must return chunks for doc-001');
  for (const item of body.items) {
    assert.equal(item.assetVersionId, knowledge.versionId, 'provider echo must be attested by the frozen entry');
    assert.equal(item.indexBuildId, buildId);
    assert.match(item.contentDigest, /^sha256:[0-9a-f]{64}$/);
    assert.ok(item.sourceRef, 'every item must carry its source ref');
    assert.ok(item.locator.documentId);
  }
  assert.match(body.contextHash, /^sha256:[0-9a-f]{64}$/);
  assert.ok(body.decisionId.startsWith('dec_'));
  assert.ok(body.auditId.startsWith('ra_'));

  assert.equal(await countRows('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions + 1);
  const decision = (await client.query("SELECT * FROM authorization_decisions WHERE id=$1", [body.decisionId])).rows[0];
  assert.equal(decision.decision, 'PERMIT');
  assert.equal(decision.action, 'knowledge.retrieve');
  assert.equal(decision.resource, `knowledge:${knowledge.assetId}@${knowledge.version}`);
  const environment = typeof decision.environment === 'string' ? JSON.parse(decision.environment) : decision.environment;
  assert.equal(environment.source, 'p1.runtime.resolve');
  assert.equal(environment.runtimeActor.runtimeIdentity, `runtime:node:${NODE_ID}`);
  assert.equal(environment.runtimeActor.sessionId, session.sessionId);
  assert.equal(environment.runtimeActor.grantId, session.grantId);
  assert.equal(environment.runtimeActor.delegatedBy, 'u.owner');

  assert.equal(await countRows('SELECT count(*)::int AS n FROM runtime_audit_event'), beforeAudits + 1);
  const audit = (await client.query('SELECT * FROM runtime_audit_event WHERE event_id=$1', [body.auditId])).rows[0];
  assert.equal(audit.outcome, 'PERMIT');
  assert.equal(audit.action, 'knowledge.retrieve');
  assert.equal(audit.asset_version_id, knowledge.versionId);
  assert.equal(audit.index_build_id, buildId);
  assert.equal(audit.provider_ref, 'ragflow-provider@1.0.0');
  assert.equal(audit.session_id, session.sessionId);
  assert.equal(audit.tenant_id, TENANT);
  assert.equal(Number(audit.item_count), body.items.length);
  // 不写检索正文全文：details 只含引用/摘要。
  assert.equal(JSON.stringify(audit.details).includes('工单'), false);
});

test('P1-15 Runtime Resolve adopt：使用 adopt build 的 datasetId/providerRef，校验来源/版本/digest', async () => {
  const session = await sharedAdoptSession();
  const token = await issueRit();
  const adapterCallsBefore = { retrieve: defaultMock.calls.retrieve };
  const response = await app.inject({
    method: 'POST',
    url: RUNTIME_RESOLVE_PATH,
    headers: { authorization: `Bearer ${token}` },
    payload: adoptBody(session.sessionId),
  });
  assert.equal(response.statusCode, 200, response.body);
  const body = JSON.parse(response.body);
  assert.equal(body.entryRef, ADOPT_ASSET_ID);
  assert.equal(body.assetVersionId, adoptKnowledge.versionId);
  assert.equal(body.indexBuildId, adoptBuildId);
  assert.equal(body.providerRef, 'ragflow-provider@1.0.0');
  assert.equal(body.delivery, 'REFERENCE');
  assert.equal(body.assetDigest, adoptKnowledge.fixture.contentDigest);
  assert.equal(body.dataComplete, true);
  assert.ok(body.items.length >= 1, 'adopt provider must return the scenario chunk');
  const item = body.items[0];
  assert.equal(item.sourceRef, '质量异常处理流程.md');
  assert.equal(item.sourceVersion, adoptEngineIndexVersion, 'source version must be the adopted ds-<12hex>');
  assert.equal(item.title, '质量异常处理流程.md');
  assert.equal(item.text, ADOPT_CHUNK_TEXT);
  assert.equal(item.contentDigest, sha256OfText(ADOPT_CHUNK_TEXT), 'adopt chunk digest must be sha256(text)');
  assert.equal(item.assetVersionId, adoptKnowledge.versionId);
  assert.equal(item.indexBuildId, adoptBuildId);
  assert.equal(item.providerRef, 'ragflow-provider@1.0.0');
  assert.equal(item.locator.documentId, 'rgdoc-001');
  assert.equal(item.locator.engineDatasetId, ADOPT_DATASET_ID);
  assert.equal(item.locator.engineIndexVersion, adoptEngineIndexVersion);
  assert.equal(item.locator.managed, false);
  assert.equal(defaultMock.calls.retrieve, adapterCallsBefore.retrieve + 1);

  const decision = (await client.query('SELECT * FROM authorization_decisions WHERE id=$1', [body.decisionId])).rows[0];
  assert.equal(decision.decision, 'PERMIT');
  assert.equal(decision.action, 'knowledge.retrieve');
  assert.equal(decision.resource, `knowledge:${ADOPT_ASSET_ID}@1.0.0`);
  const audit = (await client.query('SELECT * FROM runtime_audit_event WHERE event_id=$1', [body.auditId])).rows[0];
  assert.equal(audit.outcome, 'PERMIT');
  assert.equal(audit.index_build_id, adoptBuildId);
  assert.equal(Number(audit.item_count), body.items.length);
});

test('Runtime Resolve 正向：CONTEXT_RESOLVE → Provider ACL + 来源/digest + context.resolve Decision', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const response = await app.inject({
    method: 'POST',
    url: RUNTIME_RESOLVE_PATH,
    headers: { authorization: `Bearer ${token}` },
    payload: contextBody(session.sessionId),
  });
  assert.equal(response.statusCode, 200, response.body);
  const body = JSON.parse(response.body);
  assert.equal(body.entryRef, CONTEXT_ASSET_ID);
  assert.equal(body.assetVersionId, CONTEXT_VERSION_ID);
  assert.equal(body.indexBuildId, null);
  assert.equal(body.providerRef, CONTEXT_PROVIDER_REF);
  assert.equal(body.dataComplete, true);
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].sourceRef, 'doc.workorder.WO-1001');
  assert.equal(body.items[0].sourceVersion, 'gen-2026-11-25');
  assert.match(body.items[0].contentDigest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(body.expiresAt, 'context freshness must produce an expiry');
  const decision = (await client.query('SELECT * FROM authorization_decisions WHERE id=$1', [body.decisionId])).rows[0];
  assert.equal(decision.action, 'context.resolve');
  assert.equal(decision.resource, `context-provider:${CONTEXT_PROVIDER_REF}`);
  assert.equal(decision.decision, 'PERMIT');
});

// ============================== P1 / P4 / P5 负向（不触达 Provider） ==============================

test('P1：无 RIT → 401 RUNTIME_IDENTITY_REQUIRED（不返回任何内容）', async () => {
  const session = await sharedSession();
  const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId) }));
  assert.equal(failure.status, 401);
  assert.ok(['RUNTIME_IDENTITY_REQUIRED', 'RUNTIME_IDENTITY_INVALID'].includes(failure.code), failure.code);
});

// ============================== HTTP 入口鉴权矩阵（P1-7 / P1-5 §4.2） ==============================
// 这些用例直接打 `POST /api/v1/runtime/resolve` 路由（不是进程内 resolve），覆盖
// 「无凭据 / human admin JWT / 错误 audience / 错误 scope / 跨租户」的 HTTP 状态与错误码。
// 测试进程的 RUNTIME_IDENTITY_MODE=enforce（见 before），用来验证细粒度 401/403；
// 生产部署保持 shadow，shadow 下的折叠行为由最后一个用例单独锁定。

function httpResolve({ token, sessionId, overrides = {} } = {}) {
  return app.inject({
    method: 'POST',
    url: RUNTIME_RESOLVE_PATH,
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    payload: knowledgeBody(sessionId, overrides),
  });
}

/**
 * G1-B：用**生产全局身份门**（`registerGlobalRuntimeIdentityGate`，与 `index.ts` 同一实现）
 * + 同一个 resolve 路由注册函数构造一个最小 app。用于验证「无 mTLS、仅 Bearer RIT」时，
 * 全局受众门按端点注册表选中 `eaagp-runtime-resolve` 并把请求交给路由。
 *
 * 本测试进程其余用例设置 `AUTH_DISABLED=true`（无全局门）；这里临时关闭，确保走真实 RIT 分支。
 */
async function withProductionGate(fn) {
  const gateApp = Fastify({ logger: false });
  registerGlobalRuntimeIdentityGate(gateApp, pool);
  registerRuntimeResolve(gateApp, pool);
  await gateApp.ready();
  const previous = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  try {
    return await fn(gateApp);
  } finally {
    if (previous === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = previous;
    await gateApp.close();
  }
}

function httpError(body) {
  return JSON.parse(body).error ?? {};
}

test('HTTP P1：无凭据 → 401 RUNTIME_IDENTITY_REQUIRED（不返回 CHUNK）', async () => {
  const session = await sharedSession();
  const response = await httpResolve({ sessionId: session.sessionId });
  assert.equal(response.statusCode, 401, response.body);
  const error = httpError(response.body);
  assert.equal(error.code, 'RUNTIME_IDENTITY_REQUIRED');
  assert.equal(JSON.parse(response.body).items, undefined);
});

test('HTTP P1：human admin JWT 不是运行身份 → 401 RUNTIME_LEGACY_JWT_FORBIDDEN + DENY 审计', async () => {
  const session = await sharedSession();
  const adminJwt = issueToken('00002018', { env: process.env });
  const beforeAudits = await countRows(
    "SELECT count(*)::int AS n FROM runtime_audit_event WHERE reason_code='RUNTIME_LEGACY_JWT_FORBIDDEN'",
  );
  const response = await httpResolve({ token: adminJwt, sessionId: session.sessionId });
  assert.equal(response.statusCode, 401, response.body);
  const error = httpError(response.body);
  assert.equal(error.code, 'RUNTIME_LEGACY_JWT_FORBIDDEN');
  const afterAudits = await countRows(
    "SELECT count(*)::int AS n FROM runtime_audit_event WHERE reason_code='RUNTIME_LEGACY_JWT_FORBIDDEN'",
  );
  assert.equal(afterAudits, beforeAudits + 1, 'legacy JWT denial must be persisted before the 401 is returned');
  const latest = (await client.query(
    "SELECT outcome, action FROM runtime_audit_event WHERE reason_code='RUNTIME_LEGACY_JWT_FORBIDDEN' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.equal(latest.outcome, 'DENY');
  assert.equal(latest.action, 'knowledge.retrieve');
});

test('HTTP P1：错误 audience 的合法 RIT → 401 RUNTIME_IDENTITY_AUDIENCE_MISMATCH（enforce 口径）', async () => {
  const session = await sharedSession();
  const token = await issueRit({ audience: 'eaagp-gateway' });
  const response = await httpResolve({ token, sessionId: session.sessionId });
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(httpError(response.body).code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
});

test('HTTP P1：错误 scope 的合法 RIT → 403 RUNTIME_IDENTITY_SCOPE_DENIED（enforce 口径）', async () => {
  const session = await sharedSession();
  const token = await issueRit({ scope: ['qms.tool.invoke'] });
  const response = await httpResolve({ token, sessionId: session.sessionId });
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(httpError(response.body).code, 'RUNTIME_IDENTITY_SCOPE_DENIED');
});

test('HTTP P1：跨租户 RIT（node-b / tenant-b）→ 403 RUNTIME_IDENTITY_TENANT_MISMATCH（enforce 口径）', async () => {
  const session = await sharedSession();
  const token = await issueRit({ nodeId: NODE_B_ID });
  const response = await httpResolve({ token, sessionId: session.sessionId });
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(httpError(response.body).code, 'RUNTIME_IDENTITY_TENANT_MISMATCH');
});

test('G2/AC4（G1-B）：shadow 只折叠响应、不折叠审计——受众拒绝留下可辨识 DENY（AUDIENCE_MISMATCH + shadowFolded）', async () => {
  const session = await sharedSession();
  const token = await issueRit({ audience: 'eaagp-gateway' });
  const before = await countRows(
    "SELECT count(*)::int AS n FROM runtime_audit_event WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'shadowFolded'='true'",
  );
  process.env.RUNTIME_IDENTITY_MODE = 'shadow';
  try {
    const response = await httpResolve({ token, sessionId: session.sessionId });
    // 响应仍按 shadow 折叠（不把 RIT 细节暴露给调用方），但审计必须可辨。
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(httpError(response.body).code, 'RUNTIME_IDENTITY_REQUIRED');
    const after = await countRows(
      "SELECT count(*)::int AS n FROM runtime_audit_event WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'shadowFolded'='true'",
    );
    assert.equal(after, before + 1, 'shadow audience denial must be audited distinguishably');
    const denial = (await client.query(
      "SELECT runtime_identity, tenant_id, session_id, task_id, grant_id, delegated_by, outcome, action, details FROM runtime_audit_event WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'shadowFolded'='true' ORDER BY occurred_at DESC LIMIT 1",
    )).rows[0];
    assert.equal(denial.outcome, 'DENY');
    // 审计 actor 来自已验签 token（不是 legacy-human-jwt / anonymous）。
    assert.equal(denial.runtime_identity, `runtime:node:${NODE_ID}`);
    assert.equal(denial.tenant_id, TENANT);
    const details = typeof denial.details === 'string' ? JSON.parse(denial.details) : denial.details;
    assert.equal(details.audienceGate, 'route-pep');
    assert.equal(details.shadowFolded, true);
    assert.equal(details.endpointAudience, 'eaagp-runtime-resolve');
    assert.equal(details.tokenAudience, 'eaagp-gateway');
    // G1-OL / L3（真实 PostgreSQL）：受众拒绝发生在会话绑定之前，但审计入口用**同一套**
    // Manifest 复核重新派生绑定；通过后才补齐 actor 六字段（声明值本身不作为信任来源）。
    assert.equal(details.correlationRequested, true);
    assert.equal(details.correlationVerified, true);
    assert.equal(denial.session_id, session.sessionId);
    assert.equal(denial.task_id, 'task.p15');
    assert.equal(denial.grant_id, session.grantId);
    assert.equal(denial.delegated_by, 'u.owner');
    assert.match(String(details.requestIdTag ?? ''), /^rid_[0-9a-f]{32}$/);
  } finally {
    process.env.RUNTIME_IDENTITY_MODE = 'enforce';
  }
});

// ============================== G1-B：生产全局受众门（纯 Bearer RIT） ==============================
// 这些用例走 `registerGlobalRuntimeIdentityGate`（与 index.ts 同一实现），覆盖：
//   AC1 纯 Bearer resolve 经受众门后 200；AC2 错误受众在门处 401；R2 编码/尾斜杠变体的方向。

test('AC1（G1-B）：无 mTLS、仅 Bearer RIT（aud=eaagp-runtime-resolve）→ 生产受众门放行，POST /api/v1/runtime/resolve 200', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  await withProductionGate(async (gateApp) => {
    const response = await gateApp.inject({
      method: 'POST',
      url: RUNTIME_RESOLVE_PATH,
      headers: { authorization: `Bearer ${token}` },
      payload: knowledgeBody(session.sessionId),
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = JSON.parse(response.body);
    assert.equal(body.schemaVersion, 'eaagp.runtime-resolve-result/v1');
    assert.ok(body.decisionId.startsWith('dec_'));
    assert.ok(body.auditId.startsWith('ra_'));
    assert.equal(body.dataComplete, true);
    assert.ok(body.items.length > 0);
  });
});

test('AC2（G1-B）：aud=eaagp-gateway 的合法 RIT 打 resolve → 受众门 401 AUDIENCE_MISMATCH，且 DENY 审计可辨', async () => {
  const token = await issueRit({ audience: 'eaagp-gateway' });
  await withProductionGate(async (gateApp) => {
    const response = await gateApp.inject({
      method: 'POST',
      url: RUNTIME_RESOLVE_PATH,
      headers: { authorization: `Bearer ${token}` },
      payload: knowledgeBody('ses.g1b-never-reached'),
    });
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(JSON.parse(response.body).error.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
    const audit = (await client.query(
      `SELECT runtime_identity, tenant_id, outcome, action, details FROM runtime_audit_event
       WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'audienceGate'='endpoint-registry'
       ORDER BY occurred_at DESC LIMIT 1`,
    )).rows[0];
    assert.ok(audit, 'gate audience denial must be audited (AC4)');
    assert.equal(audit.outcome, 'DENY');
    assert.equal(audit.runtime_identity, `runtime:node:${NODE_ID}`);
    assert.equal(audit.tenant_id, TENANT);
    assert.equal(audit.action, 'runtime.endpoint.audience');
    const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
    assert.equal(details.audienceGate, 'endpoint-registry');
    assert.equal(details.audience, 'eaagp-runtime-resolve');
    assert.equal(details.resolvedAudience, 'eaagp-runtime-resolve');
    assert.equal(details.endpointId, 'runtime.resolve');
    assert.equal(details.tokenAudience, 'eaagp-gateway');
  });
});

test('R2（G1-B）：百分号编码变体 /api/v1/runtime/%72esolve 经路由器解码到 resolve → 受众门仍选 resolve 受众（200）', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  await withProductionGate(async (gateApp) => {
    const response = await gateApp.inject({
      method: 'POST',
      url: '/api/v1/runtime/%72esolve',
      headers: { authorization: `Bearer ${token}` },
      payload: knowledgeBody(session.sessionId),
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(JSON.parse(response.body).schemaVersion, 'eaagp.runtime-resolve-result/v1');
  });
});

test('R2（G1-B）：尾斜杠变体（Fastify 默认 404）不得获得 resolve 受众——方向为 fail-closed', async () => {
  const token = await issueRit();
  await withProductionGate(async (gateApp) => {
    const response = await gateApp.inject({
      method: 'POST',
      url: `${RUNTIME_RESOLVE_PATH}/`,
      headers: { authorization: `Bearer ${token}` },
      payload: knowledgeBody('ses.g1b-trailing-slash'),
    });
    // 未命中路由 → 受众门按默认 gateway 校验 → resolve token 被拒（不会「悄悄放行」到 404 之外的处理）。
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(JSON.parse(response.body).error.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  });
});

test('P4：请求不在 Manifest 的 assetVersionId → 409 RT_ENTRY_VERSION_MISMATCH，且不触达 Provider', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const calls = { count: 0 };
  const adapter = {
    providerRef: 'ragflow-provider@1.0.0',
    mode: 'mock',
    async retrieve() { calls.count += 1; return { items: [], deniedCount: 0, engineIndexVersion: null }; },
  };
  const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId, { assetVersionId: `${knowledge.assetId}@9.9.9` }), token, adapter }));
  assert.equal(failure.status, 409);
  assert.equal(failure.code, 'RT_ENTRY_VERSION_MISMATCH');
  assert.equal(calls.count, 0, 'a mismatched entry must never reach the provider');
});

test('P4：请求一个不在会话内的 Entry → 409 RT_ENTRY_NOT_IN_SESSION；indexBuildId 漂移 → RT_ENTRY_VERSION_MISMATCH', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const notInSession = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId, { entryRef: 'knowledge.not-in-session' }), token }));
  assert.equal(notInSession.status, 409);
  assert.equal(notInSession.code, 'RT_ENTRY_NOT_IN_SESSION');

  const drift = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId, { indexBuildId: 'kib.other' }), token }));
  assert.equal(drift.status, 409);
  assert.equal(drift.code, 'RT_ENTRY_VERSION_MISMATCH');

  const wrongKind = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId, { kind: 'CONTEXT_RESOLVE', indexBuildId: null }), token }));
  assert.equal(wrongKind.status, 409);
  assert.equal(wrongKind.code, 'RT_ENTRY_NOT_IN_SESSION');
});

// ============================== P8 PDP ==============================

test('P8：PDP DENY → 403 KNOWLEDGE_ACCESS_DENIED，Decision/Audit 各 1 行 DENY，响应无 chunk', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,'knowledge.retrieve',$3,'deny')`,
    [NODE_ID, `knowledge:${knowledge.assetId}@${knowledge.version}`, TENANT],
  );
  try {
    const beforeDecisions = await countRows('SELECT count(*)::int AS n FROM authorization_decisions');
    const beforeAudits = await countRows('SELECT count(*)::int AS n FROM runtime_audit_event');
    const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token }));
    assert.equal(failure.status, 403);
    assert.equal(failure.code, 'KNOWLEDGE_ACCESS_DENIED');
    assert.equal(await countRows('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions + 1);
    const denied = (await client.query(
      "SELECT decision, reason FROM authorization_decisions WHERE action='knowledge.retrieve' ORDER BY decided_at DESC LIMIT 1",
    )).rows[0];
    assert.equal(denied.decision, 'DENY');
    const audits = await client.query(
      "SELECT outcome, reason_code FROM runtime_audit_event WHERE action='knowledge.retrieve' ORDER BY occurred_at DESC LIMIT 1",
    );
    assert.equal(Number(await countRows('SELECT count(*)::int AS n FROM runtime_audit_event')), beforeAudits + 1);
    assert.equal(audits.rows[0].outcome, 'DENY');
    assert.equal(audits.rows[0].reason_code, 'KNOWLEDGE_ACCESS_DENIED');
  } finally {
    await client.query(
      `DELETE FROM policy WHERE subject=$1 AND action='knowledge.retrieve' AND effect='deny'`,
      [NODE_ID],
    );
  }
});

test('P8：CONTEXT PDP DENY → 403 CONTEXT_RESOLVE_DENIED', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,'context.resolve',$3,'deny')`,
    [NODE_ID, `context-provider:${CONTEXT_PROVIDER_REF}`, TENANT],
  );
  try {
    const failure = await codeOf(() => resolveDirect({ body: contextBody(session.sessionId), token }));
    assert.equal(failure.status, 403);
    assert.equal(failure.code, 'CONTEXT_RESOLVE_DENIED');
  } finally {
    await client.query(`DELETE FROM policy WHERE subject=$1 AND action='context.resolve' AND effect='deny'`, [NODE_ID]);
  }
});

// ============================== P9 Provider 反伪造 / 降级 ==============================

test('P9：Provider 返回与环境不符的 chunk → 502 RT_PROVIDER_RESULT_MISMATCH（整批丢弃 + DENY 审计）', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const adapter = {
    providerRef: 'ragflow-provider@1.0.0',
    mode: 'mock',
    async retrieve() {
      return {
        items: [{ chunkId: 'doc-001#c0', documentId: 'doc-001', sourceId: 'ks.mfg-engineering', sourceGeneration: 'gen-2026-11-20', contentDigest: D('9'), score: 0.9, text: 'forged chunk' }],
        deniedCount: 0,
        engineIndexVersion: 'idx.p15',
      };
    },
  };
  const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token, adapter }));
  assert.equal(failure.status, 502);
  assert.equal(failure.code, 'RT_PROVIDER_RESULT_MISMATCH');
  const audit = (await client.query(
    "SELECT outcome, reason_code FROM runtime_audit_event WHERE action='knowledge.retrieve' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.equal(audit.outcome, 'DENY');
  assert.equal(audit.reason_code, 'RT_PROVIDER_RESULT_MISMATCH');
});

test('P9：超 topK 结果 → 502 RT_PROVIDER_RESULT_INVALID', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const adapter = {
    providerRef: 'ragflow-provider@1.0.0',
    mode: 'mock',
    async retrieve() {
      return { items: new Array(6).fill(null).map((_, i) => ({ chunkId: `doc-001#c${i}`, documentId: 'doc-001', sourceId: 'ks.mfg-engineering', sourceGeneration: 'gen-2026-11-20', contentDigest: D('0'), score: 0.5, text: 'x' })), deniedCount: 0, engineIndexVersion: 'idx.p15' };
    },
  };
  const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token, adapter }));
  assert.equal(failure.status, 502);
  assert.equal(failure.code, 'RT_PROVIDER_RESULT_INVALID');
});

test('P9：required + Provider 不可用 → 503 KNOWLEDGE_PROVIDER_UNAVAILABLE；optional → 200 dataComplete:false + limitation', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const unavailable = {
    providerRef: 'ragflow-provider@1.0.0',
    mode: 'mock',
    async retrieve() { throw new RagFlowError('RAGFLOW_PROVIDER_UNAVAILABLE', 503, 'engine down'); },
  };
  const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token, adapter: unavailable }));
  assert.equal(failure.status, 503);
  assert.equal(failure.code, 'KNOWLEDGE_PROVIDER_UNAVAILABLE');

  // 可选 Entry：同资产/版本但 required=false 的会话，降级为 200 + dataComplete=false + limitation。
  const optionalSessionId = 'ses.p15.optional';
  const optionalGrantId = 'grant.p15.optional';
  await seedGrant(optionalGrantId, { knowledgeRefs: [`${knowledge.assetId}@${knowledge.version}`] });
  await makeSession({
    sessionId: optionalSessionId,
    grantId: optionalGrantId,
    knowledgeRefs: [`${knowledge.assetId}@${knowledge.version}`],
    entries: [knowledgeEntry({ required: false, mandatory: false }), contextEntry()],
  });
  const degraded = await resolveDirect({ body: knowledgeBody(optionalSessionId, { taskId: undefined }), token, adapter: unavailable });
  assert.equal(degraded.dataComplete, false);
  assert.deepEqual(degraded.limitations, ['KNOWLEDGE_PROVIDER_UNAVAILABLE']);
  assert.deepEqual(degraded.items, []);
  const degradedAudit = (await client.query('SELECT * FROM runtime_audit_event WHERE event_id=$1', [degraded.auditId])).rows[0];
  assert.equal(degradedAudit.outcome, 'PERMIT');
  assert.equal(degradedAudit.data_complete, false);
});

test('P9：Provider ACL 全部拒绝 + required → 403 KNOWLEDGE_PROVIDER_DENIED', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const deniedAdapter = {
    providerRef: 'ragflow-provider@1.0.0',
    mode: 'mock',
    async retrieve() { return { items: [], deniedCount: 3, engineIndexVersion: 'idx.p15' }; },
  };
  const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token, adapter: deniedAdapter }));
  assert.equal(failure.status, 403);
  assert.equal(failure.code, 'KNOWLEDGE_PROVIDER_DENIED');
});

// ============================== P2 / P3 / 跨租户 / 构建废弃 ==============================

test('P2：会话状态不允许解析 → 409 RT_SESSION_NOT_ACTIVE', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  await client.query("UPDATE market_session SET status='TERMINATED' WHERE session_id=$1", [session.sessionId]);
  try {
    const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token }));
    assert.equal(failure.status, 409);
    assert.equal(failure.code, 'RT_SESSION_NOT_ACTIVE');
  } finally {
    await client.query("UPDATE market_session SET status='ACTIVE' WHERE session_id=$1", [session.sessionId]);
  }
});

test('P3：Lease 过期 → 403 RT_LEASE_EXPIRED；revocationEpoch 落后 → 403 RT_REVOCATION_EPOCH_STALE', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const manifestRow = (await client.query(
    "SELECT manifest FROM market_session_manifest WHERE session_id=$1 AND status='ACTIVE'",
    [session.sessionId],
  )).rows[0];
  const original = manifestRow.manifest;

  const expired = JSON.parse(JSON.stringify(original));
  expired.lease.expiresAt = new Date(Date.now() - 60_000).toISOString();
  await client.query('UPDATE market_session_manifest SET manifest=$2::jsonb WHERE session_id=$1', [session.sessionId, JSON.stringify(expired)]);
  let failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token }));
  assert.equal(failure.status, 403);
  assert.equal(failure.code, 'RT_LEASE_EXPIRED');

  const stale = JSON.parse(JSON.stringify(original));
  stale.revocationEpoch = 2;
  await client.query('UPDATE market_session_manifest SET manifest=$2::jsonb WHERE session_id=$1', [session.sessionId, JSON.stringify(stale)]);
  failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token }));
  assert.equal(failure.status, 403);
  assert.equal(failure.code, 'RT_REVOCATION_EPOCH_STALE');

  await client.query('UPDATE market_session_manifest SET manifest=$2::jsonb WHERE session_id=$1', [session.sessionId, JSON.stringify(original)]);
});

test('跨租户：RIT 租户与会话不一致 → 403（不返回内容）；索引构建租户漂移 → 409 KNOWLEDGE_TENANT_MISMATCH', async () => {
  const session = await sharedSession();
  const otherTenantToken = await issueRit({ nodeId: NODE_B_ID });
  const crossTenant = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token: otherTenantToken }));
  assert.equal(crossTenant.status, 403);
  assert.equal(crossTenant.code, 'RUNTIME_IDENTITY_TENANT_MISMATCH');

  const token = await issueRit();
  await client.query("UPDATE knowledge_index_build SET tenant_id=$2 WHERE index_build_id=$1", [buildId, OTHER_TENANT]);
  try {
    const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token }));
    assert.equal(failure.status, 409);
    assert.equal(failure.code, 'RT_ENTRY_VERSION_MISMATCH');
    assert.equal(failure.message.includes('tenant'), true);
  } finally {
    await client.query("UPDATE knowledge_index_build SET tenant_id=$2 WHERE index_build_id=$1", [buildId, TENANT]);
  }
});

test('构建/版本在会话内废弃 → 下次 Resolve 在 P9 拒绝（不回落旧内容）', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  await client.query("UPDATE knowledge_index_build SET status='DEPRECATED', deprecated_at=now() WHERE index_build_id=$1", [buildId]);
  try {
    const failure = await codeOf(() => resolveDirect({ body: knowledgeBody(session.sessionId), token }));
    assert.equal(failure.status, 409);
    assert.equal(failure.code, 'RT_ENTRY_VERSION_MISMATCH');
    assert.ok(failure.message.includes('KNOWLEDGE_INDEX_BUILD_DEPRECATED'), failure.message);
  } finally {
    await client.query("UPDATE knowledge_index_build SET status='PUBLISHED', deprecated_at=NULL WHERE index_build_id=$1", [buildId]);
  }
});

// ============================== CONTEXT fail-closed ==============================

test('CONTEXT：未绑定资产的 Provider → 409 CONTEXT_PROVIDER_ASSET_UNBOUND（fail-closed）', async () => {
  const nodeCap = ['knowledge.reference.v1', 'context.provider.v1'];
  const sessionId = 'ses.p15.unbound';
  const grantId = 'grant.p15.unbound';
  await seedGrant(grantId);
  const unboundEntry = contextEntry({
    ref: 'context.unbound',
    assetId: 'context.unbound',
    version: '1.0.0',
    assetVersionId: 'context.unbound@1.0.0',
    providerRef: UNBOUND_PROVIDER_REF,
    digest: D('8'),
  });
  await makeSession({ sessionId, grantId, knowledgeRefs: [], entries: [unboundEntry], nodeCapabilities: nodeCap });
  // PDP 显式 allow（证明即使是 PDP 放行，未绑定 Provider 仍在 P9 绑定门 fail-closed）。
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,'context.resolve',$3,'allow')`,
    [NODE_ID, `context-provider:${UNBOUND_PROVIDER_REF}`, TENANT],
  );
  const token = await issueRit();
  const failure = await codeOf(() => resolveDirect({
    body: { ...contextBody(sessionId, { taskId: undefined }), entryRef: 'context.unbound', assetVersionId: 'context.unbound@1.0.0' },
    token,
  }));
  assert.equal(failure.status, 409);
  assert.equal(failure.code, 'CONTEXT_PROVIDER_ASSET_UNBOUND');
});

// ============================== D1-3：最低相关性阈值 + 证据不足拒答 ==============================

const GATE_ENV = Object.freeze({
  KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true',
  KNOWLEDGE_RELEVANCE_MIN_SCORE: '0.3',
  KNOWLEDGE_RELEVANCE_TENANTS: TENANT,
  KNOWLEDGE_RELEVANCE_POLICY_VERSION: 'd1-3-test-v1',
});

const gateEnv = (overrides = {}) => ({ ...process.env, ...GATE_ENV, ...overrides });

function latestKnowledgeAudit() {
  return client.query(
    "SELECT * FROM runtime_audit_event WHERE action='knowledge.retrieve' ORDER BY occurred_at DESC, event_id DESC LIMIT 1",
  ).then((result) => result.rows[0]);
}

test('D1-3 默认关闭：低分命中仍按原样返回（refusal=null，relevance 回显 gate=off/候选得分）', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const response = await resolveDirect({
    body: knowledgeBody(session.sessionId),
    token,
    adapter: scoredAdapter([0.236, 0.227, 0.224]),
  });
  assert.equal(response.dataComplete, true);
  assert.ok(response.items.length >= 1);
  assert.equal(response.refusal, null);
  assert.equal(response.limitations.includes('EVIDENCE_INSUFFICIENT'), false);
  assert.equal(response.relevance.gate, 'off');
  assert.equal(response.relevance.applied, false);
  assert.equal(response.relevance.topScore, 0.236);
  assert.ok(response.relevance.policyVersion);

  // D1-3-OBS：非法 MIN_SCORE 不得静默——响应 relevance 与审计 details.relevance 都回显
  // invalidConfig，阈值回退 0、门保持 fail-safe（不启用、不抛 5xx）。
  const beforeInvalid = new Date(Date.now() - 1000).toISOString();
  const invalidResponse = await resolveDirect({
    body: knowledgeBody(session.sessionId),
    token,
    adapter: scoredAdapter([0.236, 0.227, 0.224]),
    env: gateEnv({ KNOWLEDGE_RELEVANCE_MIN_SCORE: 'bogus' }),
  });
  assert.equal(invalidResponse.dataComplete, true);
  assert.equal(invalidResponse.refusal, null);
  assert.deepEqual(invalidResponse.relevance.invalidConfig, ['MIN_SCORE_NOT_IN_0_1']);
  assert.equal(invalidResponse.relevance.applied, false);
  assert.equal(invalidResponse.relevance.gate, 'off', '非法配置仍 fail-safe 关闭，不得静默「启用」');
  assert.equal(invalidResponse.relevance.threshold, 0);
  assert.equal(invalidResponse.relevance.policyVersion, 'd1-3-test-v1');

  const invalidAuditRows = await client.query(
    "SELECT * FROM runtime_audit_event WHERE action='knowledge.retrieve' AND occurred_at >= $1 ORDER BY occurred_at DESC",
    [beforeInvalid],
  );
  const invalidAudit = invalidAuditRows.rows.find((row) => {
    const rowDetails = typeof row.details === 'string' ? JSON.parse(row.details) : row.details;
    return Array.isArray(rowDetails?.relevance?.invalidConfig)
      && rowDetails.relevance.invalidConfig.includes('MIN_SCORE_NOT_IN_0_1');
  });
  assert.ok(invalidAudit, 'audit details.relevance must expose invalidConfig（配置非法必须可审计）');
  const invalidDetails = typeof invalidAudit.details === 'string' ? JSON.parse(invalidAudit.details) : invalidAudit.details;
  assert.equal(invalidDetails.relevance.threshold, 0);
  assert.equal(invalidDetails.relevance.policyVersion, 'd1-3-test-v1');
});

test('D1-3 低相关拒答：低于阈值返回 EVIDENCE_INSUFFICIENT（策略版本/阈值/得分/来源元数据）且不返回正文', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const response = await resolveDirect({
    body: knowledgeBody(session.sessionId),
    token,
    adapter: scoredAdapter([0.236, 0.227, 0.224]),
    env: gateEnv(),
  });
  assert.equal(response.dataComplete, false);
  assert.deepEqual(response.items, []);
  assert.deepEqual(response.limitations, ['EVIDENCE_INSUFFICIENT']);
  assert.equal(response.refusal.code, 'EVIDENCE_INSUFFICIENT');
  assert.equal(response.refusal.reason, 'BELOW_RELEVANCE_THRESHOLD');
  assert.equal(response.refusal.policyVersion, 'd1-3-test-v1');
  assert.equal(response.refusal.threshold, 0.3);
  assert.equal(response.refusal.score, 0.236);
  assert.ok(response.refusal.candidateCount >= 1);
  assert.equal(response.relevance.gate, 'enforce');
  assert.equal(response.relevance.applied, true);
  assert.equal(response.relevance.returnedCount, 0);
  for (const candidate of response.refusal.candidates) {
    assert.ok(candidate.sourceRef, 'refusal candidates must keep sourceRef');
    assert.ok(candidate.contentDigest, 'refusal candidates must keep contentDigest');
    assert.equal(Object.prototype.hasOwnProperty.call(candidate, 'text'), false, 'refusal must not leak chunk text');
  }

  const audit = await latestKnowledgeAudit();
  assert.equal(audit.outcome, 'PERMIT');
  assert.equal(audit.reason_code, 'EVIDENCE_INSUFFICIENT');
  assert.equal(audit.data_complete, false);
  assert.equal(Number(audit.item_count), 0);
  const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
  assert.equal(details.refusal.reason, 'BELOW_RELEVANCE_THRESHOLD');
  assert.equal(details.refusal.policyVersion, 'd1-3-test-v1');
  assert.equal(details.refusal.threshold, 0.3);
  assert.equal(details.refusal.score, 0.236);
  assert.equal(details.relevance.gate, 'enforce');
  assert.equal(details.relevance.applied, true);

  // D1-3-OBS-MON：生产审计行可直接被监控汇总消费（拒答率 / top score / invalidConfig）。
  const monitored = summarizeKnowledgeRelevanceAudit([audit], {
    from: new Date(Date.now() - 60_000).toISOString(),
    to: new Date().toISOString(),
  });
  assert.equal(monitored.totals.resolve, 1);
  assert.equal(monitored.totals.refused, 1);
  assert.equal(monitored.totals.refusalRate, 1);
  assert.deepEqual(monitored.byReason, { BELOW_RELEVANCE_THRESHOLD: 1 });
  assert.equal(monitored.topScore.p50, 0.236);
  assert.equal(monitored.invalidConfig.affectedRows, 0);
  const monitoredAlerts = evaluateKnowledgeRelevanceAlerts(monitored);
  assert.equal(monitoredAlerts.find((alert) => alert.code === 'MIN_SCORE_INVALID')?.fired, false);
  assert.equal(monitoredAlerts.find((alert) => alert.code === 'SCORE_UNAVAILABLE')?.fired, false);
});

test('D1-3 相关命中：阈值以上正常返回（dataComplete=true，过滤低分但保留来源/版本/digest）', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const response = await resolveDirect({
    body: knowledgeBody(session.sessionId),
    token,
    adapter: scoredAdapter([0.82, 0.12]),
    env: gateEnv(),
  });
  assert.equal(response.dataComplete, true);
  assert.ok(response.items.length >= 1);
  assert.equal(response.refusal, null);
  assert.equal(response.relevance.applied, true);
  assert.equal(response.relevance.topScore, 0.82);
  assert.ok(response.relevance.filteredCount >= 1);
  for (const item of response.items) assert.ok(item.score >= 0.3);
  for (const item of response.items) {
    assert.ok(item.sourceRef);
    assert.ok(item.sourceVersion);
    assert.match(item.contentDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(item.assetVersionId, knowledge.versionId);
  }

  // D1-3-OBS：审计补齐可直接排障的来源元数据（chunkId/来源/版本/digest/得分），不写正文。
  const audit = await latestKnowledgeAudit();
  const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
  assert.ok(Array.isArray(details.sources), 'audit details.sources must be an array');
  assert.equal(details.sources.length, response.items.length);
  for (const source of details.sources) {
    assert.ok(source.sourceRef);
    assert.match(source.contentDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(typeof source.score, 'number');
    assert.equal(Object.prototype.hasOwnProperty.call(source, 'text'), false, 'audit must not store chunk text');
  }
  assert.deepEqual(details.relevance.invalidConfig, [], '合法配置的审计必须回显空 invalidConfig');
  assert.equal(details.relevance.policyVersion, 'd1-3-test-v1');
  assert.equal(details.relevance.threshold, 0.3);
  assert.equal(details.relevance.topScore, 0.82);
});

test('D1-3 阈值边界：score == threshold 通过；score 略低于 threshold 拒答', async () => {
  const session = await sharedSession();
  const token = await issueRit();

  const atBoundary = await resolveDirect({
    body: knowledgeBody(session.sessionId),
    token,
    adapter: scoredAdapter([0.3, 0.3, 0.3]),
    env: gateEnv(),
  });
  assert.equal(atBoundary.dataComplete, true);
  assert.equal(atBoundary.refusal, null);
  assert.ok(atBoundary.items.length >= 1);
  assert.equal(atBoundary.relevance.topScore, 0.3);

  const belowBoundary = await resolveDirect({
    body: knowledgeBody(session.sessionId),
    token,
    adapter: scoredAdapter([0.2999, 0.2999, 0.2999]),
    env: gateEnv(),
  });
  assert.equal(belowBoundary.dataComplete, false);
  assert.equal(belowBoundary.refusal.reason, 'BELOW_RELEVANCE_THRESHOLD');
  assert.equal(belowBoundary.refusal.threshold, 0.3);
  assert.equal(belowBoundary.refusal.score, 0.2999);
});

test('D1-3 无证据拒答：Provider 返回 0 条 → NO_EVIDENCE（门关闭也拒答），审计记录策略版本', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const emptyAdapter = {
    providerRef: 'ragflow-provider@1.0.0',
    mode: 'mock',
    async retrieve() { return { items: [], deniedCount: 0, engineIndexVersion: 'idx.p15' }; },
  };
  const response = await resolveDirect({ body: knowledgeBody(session.sessionId), token, adapter: emptyAdapter });
  assert.equal(response.dataComplete, false);
  assert.deepEqual(response.items, []);
  assert.deepEqual(response.limitations, ['EVIDENCE_INSUFFICIENT']);
  assert.equal(response.refusal.reason, 'NO_EVIDENCE');
  assert.equal(response.refusal.score, null);
  assert.equal(response.refusal.candidateCount, 0);
  assert.ok(response.refusal.policyVersion);

  const audit = await latestKnowledgeAudit();
  assert.equal(audit.reason_code, 'EVIDENCE_INSUFFICIENT');
  const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
  assert.equal(details.refusal.reason, 'NO_EVIDENCE');
  assert.ok(details.refusal.policyVersion);
});

test('D1-3 租户范围：门只对白名单租户生效；其他租户保持原行为（不全局开启）', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const response = await resolveDirect({
    body: knowledgeBody(session.sessionId),
    token,
    adapter: scoredAdapter([0.2, 0.19, 0.18]),
    env: gateEnv({ KNOWLEDGE_RELEVANCE_TENANTS: OTHER_TENANT }),
  });
  assert.equal(response.dataComplete, true);
  assert.equal(response.refusal, null);
  assert.ok(response.items.length >= 1);
  assert.equal(response.relevance.enabled, true);
  assert.equal(response.relevance.tenantMatched, false);
  assert.equal(response.relevance.gate, 'off');
});

test('D1-3 无分数 fail-closed：阈值生效但 Provider 未给 score → SCORE_UNAVAILABLE', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  const noScoreAdapter = {
    providerRef: 'ragflow-provider@1.0.0',
    mode: 'mock',
    async retrieve(input) {
      const result = await defaultMock.retrieve(input);
      return { ...result, items: result.items.map(({ score, ...item }) => item) };
    },
  };
  const response = await resolveDirect({
    body: knowledgeBody(session.sessionId),
    token,
    adapter: noScoreAdapter,
    env: gateEnv(),
  });
  assert.equal(response.dataComplete, false);
  assert.equal(response.refusal.reason, 'SCORE_UNAVAILABLE');
  assert.deepEqual(response.items, []);
});

// ============================== 请求结构校验 ==============================

test('请求结构：schemaVersion/kind/indexBuildId/topK 非法 → 422 RT_REQUEST_INVALID（不触达 Provider/Session）', async () => {
  const session = await sharedSession();
  const token = await issueRit();
  for (const invalid of [
    { schemaVersion: 'v0' },
    { kind: 'OTHER' },
    { indexBuildId: null },
    { request: { query: 'doc-001', topK: 999 } },
    { entryRef: '' },
  ]) {
    const failure = await codeOf(() => resolveDirect({ body: { ...knowledgeBody(session.sessionId), ...invalid }, token }));
    assert.equal(failure.status, 422, JSON.stringify(invalid));
    assert.equal(failure.code, 'RT_REQUEST_INVALID');
  }
});

// ============================== OD-03：CONTEXT_RESOLVE ragflow-index scope='adopt' + topK/filters 透传 ==============================

test('OD-03 Runtime Resolve CONTEXT_RESOLVE（ragflow-index）：scope=adopt 与 topK/filters 正向透传及默认兼容', async () => {
  const ctxDatasetId = 'ds-p15-ctx-ragflow-adopt';
  const ctxProviderId = 'cp.p15-ragflow-adopt';
  const ctxAssetId = 'context.p15-ragflow-adopt';
  const ctxVersion = '1.0.0';
  const ctxVersionId = `${ctxAssetId}@${ctxVersion}`;
  const ctxProviderRef = 'p15-ragflow-adopt@1.0.0';

  defaultMock.registerAdoptedDataset({
    engineDatasetId: ctxDatasetId,
    name: 'Runtime Resolve Context Adopt 数据集',
    tenantId: TENANT,
    embeddingModel: 'bge-m3',
    documents: [
      {
        engineDocumentId: 'rgdoc-ctx-1',
        name: '质量异常处理流程.md',
        chunkTexts: [
          '质量异常处理步骤一：发现异常立即停机记录。',
          '质量异常处理步骤二：通知质检员复核尺寸。',
        ],
      },
      {
        engineDocumentId: 'rgdoc-ctx-2',
        name: '质检规程.md',
        chunkTexts: [
          '质量异常处理规程一：隔圈外观复检标准。',
          '质量异常处理规程二：隔离单归档要求。',
        ],
      },
    ],
  });

  const reg = await callJson(app, 'POST', '/api/v1/context-providers', {
    id: ctxProviderId,
    name: 'Runtime Resolve RAGFlow Adopt Context',
    sourceKind: 'ragflow-index',
    supportedScopes: [],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    config: {
      engineDatasetId: ctxDatasetId,
      indexBuildId: 'kib.p15.ctx.adopt',
      scope: 'adopt',
      topK: 3,
    },
    assetId: ctxAssetId,
    assetVersion: ctxVersion,
    providerRef: ctxProviderRef,
    tenantId: TENANT,
    publish: true,
  });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  const ctxAdoptDigest = (await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [ctxVersionId])).rows[0].content_digest;

  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,'context.resolve',$3,'allow')`,
    [NODE_ID, `context-provider:${ctxProviderRef}`, TENANT],
  );

  const sessionId = 'ses.p15.ctx.ragflow.adopt';
  const grantId = 'grant.p15.ctx.ragflow.adopt';
  await seedGrant(grantId, { knowledgeRefs: [] });
  await makeSession({
    sessionId,
    grantId,
    knowledgeRefs: [],
    entries: [contextEntry({
      ref: ctxAssetId,
      assetId: ctxAssetId,
      version: ctxVersion,
      assetVersionId: ctxVersionId,
      providerRef: ctxProviderRef,
      digest: ctxAdoptDigest,
      metadata: { schemaVersion: 'eaagp.context/v1', sourceKind: 'ragflow-index' },
    })],
  });
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, status, session_id) VALUES ('task.p15.ctx.adopt','dsh-a1','running',$1)`,
    [sessionId],
  );

  const token = await issueRit();
  const capturedInputs = [];
  const originalRetrieve = defaultMock.retrieve.bind(defaultMock);
  defaultMock.retrieve = async (retrieveInput) => {
    capturedInputs.push(retrieveInput);
    return originalRetrieve(retrieveInput);
  };
  try {
    // 1) 正向透传：request.topK + request.filters.documentIds + provider config.scope='adopt'
    const filtered = await app.inject({
      method: 'POST',
      url: RUNTIME_RESOLVE_PATH,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        schemaVersion: 'eaagp.runtime-resolve/v1',
        sessionId,
        taskId: 'task.p15.ctx.adopt',
        entryRef: ctxAssetId,
        assetVersionId: ctxVersionId,
        indexBuildId: null,
        kind: 'CONTEXT_RESOLVE',
        request: {
          query: '质量异常处理',
          topK: 1,
          filters: { documentIds: ['rgdoc-ctx-2'] },
        },
      },
    });
    assert.equal(filtered.statusCode, 200, filtered.body);
    const filteredBody = JSON.parse(filtered.body);
    assert.equal(capturedInputs.length, 1);
    assert.equal(capturedInputs[0].scope, 'adopt');
    assert.equal(capturedInputs[0].topK, 1);
    assert.deepEqual(capturedInputs[0].filterDocumentIds, ['rgdoc-ctx-2']);
    assert.equal(filteredBody.dataComplete, true);
    assert.equal(filteredBody.items.length, 1);
    assert.equal(filteredBody.items[0].sourceRef, '质检规程.md');
    assert.equal(filteredBody.items[0].locator.documentId, 'rgdoc-ctx-2');
    assert.equal(filteredBody.items[0].assetVersionId, ctxVersionId);

    // 2) 默认兼容：未传 topK/filters 时回退 provider config.topK=3 且不传 filterDocumentIds
    const defaulted = await app.inject({
      method: 'POST',
      url: RUNTIME_RESOLVE_PATH,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        schemaVersion: 'eaagp.runtime-resolve/v1',
        sessionId,
        taskId: 'task.p15.ctx.adopt',
        entryRef: ctxAssetId,
        assetVersionId: ctxVersionId,
        indexBuildId: null,
        kind: 'CONTEXT_RESOLVE',
        request: {
          query: '质量异常处理',
        },
      },
    });
    assert.equal(defaulted.statusCode, 200, defaulted.body);
    const defaultedBody = JSON.parse(defaulted.body);
    assert.equal(capturedInputs.length, 2);
    assert.equal(capturedInputs[1].scope, 'adopt');
    assert.equal(capturedInputs[1].topK, 3);
    assert.equal(capturedInputs[1].filterDocumentIds, undefined);
    assert.equal(defaultedBody.dataComplete, true);
    assert.equal(defaultedBody.items.length, 3);
  } finally {
    defaultMock.retrieve = originalRetrieve;
  }
});
