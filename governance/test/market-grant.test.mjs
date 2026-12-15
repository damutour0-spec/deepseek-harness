// TC-P1-IMPL-MKT-01：UsageGrant（MKT S2）E2 测试 —— 真实 PostgreSQL（embedded-postgres）+ 真实 SEC 审批接口。
// 覆盖：组织岗位主体、固定版本、能力只减不增、创建/提交幂等（K2）、SEC payloadHash 绑定、
//       ACTIVE 只能由事实校验后写入、撤销即终止（revocationEpoch）、到期、租户隔离、DELIV S3.1 上游投影。
// 运行（在 governance/）：
//   & "C:\Program Files\nodejs\node.exe" --import tsx --test test/market-grant.test.mjs
// 数据目录按 pid 唯一；可选 TEST_PG_PORT_MARKET_GRANT 指定端口。
// 本机 embedded initdb 不可用时设 MARKET_GRANT_PG_URL 指向已有 Postgres 16。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerSecApprovals, approvalContextFromRequest, approvalPayloadHash } from '../src/sec-approvals.ts';
import { registerGrantApi } from '../src/market/grant-api.ts';
import { registerListingApi } from '../src/market/listing-api.ts';
import { SecListingReviewClient } from '../src/market/listing-sec-client.ts';
import {
  canonicalCapabilities,
  capabilityDigestOf,
  grantSnapshotForSession,
  isMarketGrantEnabled,
  normalizeCapabilityManifest,
  resolveRequestedCapabilities,
} from '../src/market/grant.ts';
import { grantCapabilityDigest } from '../src/delivery/grant-knowledge.ts';
import { digestContent } from '../src/compiler.ts';
import { createDeliveryFixture } from './deliv-fixture.mjs';

const USER = 'mfg';
const PASS = 'mfg';
const DB = 'mfg_market_grant_test';
const TENANT = 'tenant-a';
const D = (c) => `sha256:${c.repeat(64)}`;
const ACTIONS = 'mkt.grant.request,mkt.grant.read,mkt.grant.revoke,mkt.grant.manage';
const LISTING_ACTIONS = 'mkt.listing.create,mkt.listing.update,mkt.listing.submit,mkt.listing.unlist,mkt.catalog.read';

let epg;
let port;
let pool;
let app;
let dataDir;
let seq = 0;

const newKey = (prefix = 'key') => `${prefix}-${process.pid}-${seq++}-${randomUUID().slice(0, 8)}`;

function headers(overrides = {}) {
  return {
    'x-principal': 'u.requester',
    'x-roles': '',
    'x-tenants': TENANT,
    'x-actions': ACTIONS,
    ...overrides,
  };
}

const approverHeaders = () => headers({ 'x-principal': 'u.approver', 'x-roles': 'mkt-grant-approver' });
const managerHeaders = () => headers({ 'x-principal': 'u.manager' });

const inject = (options) => app.inject(options);

// ============================ fixtures ============================

const LISTING_ID = 'lst_mktgrant001';
const PUBLISHED_REVISION = 'lrev_002';
const OLD_REVISION = 'lrev_001';
const REVISION_DIGEST = D('1');
const RELEASE_DIGEST = D('8');

const capabilityManifest = {
  skills: [{ skillId: 'skill.quality.anomaly-analysis', version: '1.4.0', contentDigest: D('b') }],
  tools: [{ toolId: 'tool.mes.read_workorder', version: '2.1.0', schemaDigest: D('c'), executionMode: 'GATEWAY' }],
  contexts: [{ contextRef: 'ctx.quality.workorder', version: '1.0.0' }],
  dataScopes: ['QMS-READ', 'QMS-WRITE'],
};

const readySource = {
  rolePackageId: 'rpkg_001',
  packageDigest: D('5'),
  releaseId: 'rel_001',
  releaseContentDigest: RELEASE_DIGEST,
  evaluationRunId: 'evr_001',
  evaluationDigest: D('7'),
  screenshotRefs: ['asset://screenshots/qa-1.png'],
  frozen: true,
  dependenciesClosed: true,
  evaluationStatus: 'PASSED',
};

const requestedCapabilities = {
  skills: ['skill.quality.anomaly-analysis@1.4.0'],
  tools: ['tool.mes.read_workorder@2.1.0'],
  dataScopes: ['QMS-READ'],
};

// ============================ P1-5 第五维 knowledge 夹具 ============================

const KNOWLEDGE_LISTING_ID = 'lst_mktgrant_knowledge';
const KNOWLEDGE_REVISION = 'lrev_001';
const KNOWLEDGE_REVISION_DIGEST = D('a');
const KNOWLEDGE_REF = 'knowledge.mfg-quality';
const KNOWLEDGE_VERSION = '1.0.0';
const KNOWLEDGE_VERSION_ID = `${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`;
const KNOWLEDGE_CONTENT_DIGEST = D('9');
const KNOWLEDGE_BUILD_ID = 'kib.mktgrant-knowledge.1';

const knowledgeCapabilityManifest = {
  skills: [],
  tools: [],
  knowledge: [{ knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: KNOWLEDGE_CONTENT_DIGEST }],
  contexts: [],
  dataScopes: [],
};

/** P1-5：knowledge 版 ReleaseManifest Entry（形状与 p1-10/p1-15 契约夹具一致）。 */
function knowledgeEntry(overrides = {}) {
  return {
    type: 'KNOWLEDGE',
    ref: KNOWLEDGE_REF,
    assetId: KNOWLEDGE_REF,
    version: KNOWLEDGE_VERSION,
    assetVersionId: KNOWLEDGE_VERSION_ID,
    indexBuildId: KNOWLEDGE_BUILD_ID,
    providerRef: 'ragflow-provider@1.0.0',
    delivery: 'REFERENCE',
    digest: KNOWLEDGE_CONTENT_DIGEST,
    accessScope: `tenant:${TENANT}`,
    required: true,
    mandatory: true,
    metadata: {
      schemaVersion: 'eaagp.knowledge/v2',
      indexBuildDigest: D('c'),
      retrievalMode: 'hybrid',
      aclRef: 'acl.knowledge.mfg-quality@v1',
    },
    ...overrides,
  };
}

/** 领域失败是普通对象（`grantFail`/`fail`），用 try/catch 取 code/status 比 assert.throws 语义更准确。 */
function thrown(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  assert.fail('expected the call to throw');
}

function draftBody(overrides = {}) {
  return {
    listingId: LISTING_ID,
    revisionNo: PUBLISHED_REVISION,
    subject: { type: 'ORG_POSITION', orgPositionIds: ['pos.quality.analyst'] },
    allowedCapabilities: requestedCapabilities,
    environmentConstraints: { fleetTags: ['plant-shanghai'], allowedExecutionModes: ['GATEWAY', 'CONNECTOR'] },
    purpose: '质量异常分析',
    expiresAt: null,
    ...overrides,
  };
}

async function createDraft(overrides = {}) {
  const response = await inject({
    method: 'POST',
    url: '/api/v1/market/agent-grants',
    headers: headers({ 'idempotency-key': overrides.idempotencyKey ?? newKey('create') }),
    payload: draftBody(overrides.payload),
  });
  return response;
}

async function createAndSubmit(payloadOverrides = {}) {
  const created = await createDraft({ payload: payloadOverrides });
  assert.equal(created.statusCode, 201, created.body);
  const grant = created.json();
  const submitKey = newKey('submit');
  const submitted = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grant.grantId}/submit`,
    headers: headers({ 'idempotency-key': submitKey }),
    payload: {},
  });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const body = submitted.json();
  return { grant, approvalId: body.approvalId, payloadHash: body.payloadHash, submitKey };
}

async function approveAs(approvalId, payloadHash, approverHeadersValue) {
  const nonceResponse = await inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decision-nonce`,
    headers: approverHeadersValue,
  });
  assert.equal(nonceResponse.statusCode, 200, nonceResponse.body);
  const { nonce } = nonceResponse.json();
  const decided = await inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decide`,
    headers: approverHeadersValue,
    payload: { decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce },
  });
  assert.equal(decided.statusCode, 200, decided.body);
  return decided.json();
}

/** 四眼（Human 技术项 2）：grant 由两名不同审批人各投一票；返回第二票（最终）响应。 */
async function approveGrant(approvalId, payloadHash) {
  const first = await approveAs(approvalId, payloadHash, approverHeaders());
  assert.equal(first.status, 'PENDING', JSON.stringify(first));
  assert.equal(first.pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');
  assert.equal(first.activationState, 'N/A');
  return approveAs(approvalId, payloadHash, headers({ 'x-principal': 'u.approver2', 'x-roles': 'mkt-grant-approver' }));
}

async function activateGrantAsManager(grantId) {
  return inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grantId}/activate`,
    headers: managerHeaders(),
    payload: {},
  });
}

async function activeGrant() {
  const { grant, approvalId, payloadHash } = await createAndSubmit();
  await approveGrant(approvalId, payloadHash);
  const activated = await activateGrantAsManager(grant.grantId);
  assert.equal(activated.statusCode, 200, activated.body);
  assert.equal(activated.json().status, 'ACTIVE');
  return activated.json();
}

/**
 * AC-1 的 HTTP 提交走 P0-03：RolePackage 必须已由 P0-02 对上 P0-01 的已发布 Release。
 * readySource 的 rpkg_001 / rel_001 / packageDigest / releaseContentDigest 与这里的服务器行一致。
 */
async function seedReconciledRolePackage(db) {
  const compiled = { toolRefs: [] };
  const ontologyDigest = digestContent(compiled);
  const ontologyRelease = 'assetv_mktgrant_ont';
  const manifest = {
    schemaVersion: 'eaagp.role-package-authority/v1',
    entries: [
      { usageType: 'skills', releaseId: 'rel_001', assetId: 'skill.mktgrant', version: '1.0.0', digest: RELEASE_DIGEST, freezeStatus: 'PUBLISHED' },
      { usageType: 'ontologies', releaseId: ontologyRelease, assetId: 'ontology.mktgrant', version: '0.1.0', digest: ontologyDigest, freezeStatus: 'PUBLISHED' },
    ],
    ontologyClosure: [
      { releaseId: ontologyRelease, assetId: 'ontology.mktgrant', version: '0.1.0', digest: ontologyDigest, dependencyClosure: { tools: [] } },
    ],
  };
  await db.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES
       ('skill.mktgrant','Skill','Grant skill','u.publisher',$1,'active','skill','skill'),
       ('ontology.mktgrant','Ontology','Grant ontology','u.publisher',$1,'active','ontology','ontology')`,
    [TENANT],
  );
  await db.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ('rel_001','skill.mktgrant','1.0.0',$1,'{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.mktgrant.skill','skill')`,
    [RELEASE_DIGEST],
  );
  await db.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,'ontology.mktgrant','0.1.0',$2,$2,'{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.mktgrant.ont','ontology')`,
    [ontologyRelease, ontologyDigest],
  );
  await db.query(
    `INSERT INTO ontology_spec
       (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
     VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,$5::jsonb,'{"tools":[]}'::jsonb,'[]'::jsonb)`,
    [ontologyRelease, TENANT, digestContent({ source: ontologyRelease }), ontologyDigest, JSON.stringify(compiled)],
  );
  await db.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.mktgrant','Grant listing',$1,'active')`,
    [TENANT],
  );
  await db.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest, dependency_manifest)
     VALUES ('rpkg_001','role.mktgrant','1.0.0','{}','{}','{}',$1,$2::jsonb)`,
    [D('5'), JSON.stringify(manifest)],
  );
}

/**
 * 当前已发布 revision 在插入时写成 authority_reconciled=true，因为上面的 RolePackage
 * 与 Release 已经和 P0-01/P0-02 对齐，新 Grant 只能钉住这一行。
 * 被取代的旧 revision 仍是 false，不回填，不能当作已对账来源。这不是迁移 UPDATE。
 */
async function seedListing() {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO market_listing (id, tenant_id, status, current_revision_no, current_revision_digest, publisher_id, title, cas_version)
       VALUES ($1,$2,'PUBLISHED',$3,$4,'u.publisher','质量异常分析能力包',1)`,
      [LISTING_ID, TENANT, PUBLISHED_REVISION, REVISION_DIGEST],
    );
    for (const [revisionNo, revisionDigest, status, reconciled] of [
      [OLD_REVISION, D('2'), 'SUPERSEDED', false],
      [PUBLISHED_REVISION, REVISION_DIGEST, 'SUBMITTED', true],
    ]) {
      await client.query(
        `INSERT INTO market_listing_revision (
           id, listing_id, tenant_id, revision_no, revision_digest, cas_version, status,
           title, summary, source_frozen, dependencies_closed, evaluation_status,
           role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
           capability_manifest, data_scopes, authority_reconciled
         ) VALUES ($1,$2,$3,$4,$5,1,$6,'质量异常分析能力包','条目：质量异常分析 Agent 能力包',true,true,'PASSED',
           'rpkg_001',$7,'rel_001',$8,'evr_001',$9,$10::jsonb,$11::jsonb,$12)`,
        [
          `lrr_${randomUUID().replace(/-/g, '').slice(0, 16)}`, LISTING_ID, TENANT, revisionNo, revisionDigest, status,
          D('5'), RELEASE_DIGEST, D('7'), JSON.stringify(capabilityManifest), JSON.stringify(['QMS-READ', 'QMS-WRITE']),
          reconciled,
        ],
      );
    }
    await client.query(
      `INSERT INTO market_org_position_projection (position_id, tenant_id, status, display_name, position_version, position_digest, source)
       VALUES ('pos.quality.analyst',$1,'ACTIVE','质量分析岗','2026-11-01',$2,'SEC')`,
      [TENANT, D('3')],
    );
  } finally {
    client.release();
  }
}

/**
 * P1-5 第五维夹具：PUBLISHED Listing，其 revision capabilityManifest 显式声明 knowledge 精确版本能力。
 * 不新增表/列：Listing 清单本就是自由 JSONB。
 * 当前 revision 插入时写成 authority_reconciled=true，与已对账的 rpkg_001 / rel_001 一致。
 * 不 UPDATE 旧行。
 */
async function seedKnowledgeListing() {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO market_listing (id, tenant_id, status, current_revision_no, current_revision_digest, publisher_id, title, cas_version)
       VALUES ($1,$2,'PUBLISHED',$3,$4,'u.publisher','知识检索能力包',1)`,
      [KNOWLEDGE_LISTING_ID, TENANT, KNOWLEDGE_REVISION, KNOWLEDGE_REVISION_DIGEST],
    );
    await client.query(
      `INSERT INTO market_listing_revision (
         id, listing_id, tenant_id, revision_no, revision_digest, cas_version, status,
         title, summary, source_frozen, dependencies_closed, evaluation_status,
         role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
         capability_manifest, data_scopes, authority_reconciled
       ) VALUES ($1,$2,$3,$4,$5,1,'SUBMITTED','知识检索能力包','P1-5 第五维 knowledge 夹具',true,true,'PASSED',
         'rpkg_001',$6,'rel_001',$7,'evr_001',$8,$9::jsonb,$10::jsonb,true)`,
      [
        `lrr_${randomUUID().replace(/-/g, '').slice(0, 16)}`, KNOWLEDGE_LISTING_ID, TENANT, KNOWLEDGE_REVISION,
        KNOWLEDGE_REVISION_DIGEST, D('5'), RELEASE_DIGEST, D('7'),
        JSON.stringify(knowledgeCapabilityManifest), JSON.stringify([]),
      ],
    );
  } finally {
    client.release();
  }
}

// ============================ lifecycle ============================

async function freePort() {
  if (process.env.TEST_PG_PORT_MARKET_GRANT) return Number(process.env.TEST_PG_PORT_MARKET_GRANT);
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port: allocated } = server.address();
      server.close(() => resolve(allocated));
    });
  });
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

before(async () => {
  try {
    process.env.MARKET_GRANT_ENABLED = 'true';
    process.env.MARKET_LISTING_ENABLED = 'true';
    if (process.env.MARKET_GRANT_PG_URL) {
      const client = new Client({ connectionString: process.env.MARKET_GRANT_PG_URL });
      await client.connect();
      await applyMigrations(client);
      await client.end();
      pool = new Pool({ connectionString: process.env.MARKET_GRANT_PG_URL, max: 6 });
    } else {
      port = await freePort();
      dataDir = `.pgdata-test-market-grant-${process.pid}-${randomUUID().slice(0, 8)}`;
      epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
      await epg.initialise();
      await epg.start();
      await epg.createDatabase(DB);
      const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
      await client.connect();
      await applyMigrations(client);
      await client.end();
      pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
    }
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      const list = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
      const tenants = list(req.headers['x-tenants'] ?? TENANT);
      req.auth = {
        userId: String(req.headers['x-principal'] ?? 'u.requester'),
        roles: list(req.headers['x-roles']),
        tenantIds: tenants.length ? tenants : [TENANT],
        defaultTenantId: tenants[0] ?? TENANT,
        actions: list(req.headers['x-actions']),
        permissions: [],
      };
    });
    registerSecApprovals(app, pool);
    registerGrantApi(app, pool);
    registerListingApi(app, pool, {
      reviewClientForRequest: (req) => new SecListingReviewClient(pool, approvalContextFromRequest(req, pool)),
    });
    await app.ready();
    await seedReconciledRolePackage(pool);
    await seedListing();
    await seedKnowledgeListing();
  } catch (error) {
    process.exitCode = 1;
    throw error;
  }
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[market-grant] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

// ============================ tests ============================

test('create requires Idempotency-Key and rejects unprojected org positions (GR-INV-01)', async () => {
  const missingKey = await inject({
    method: 'POST',
    url: '/api/v1/market/agent-grants',
    headers: headers(),
    payload: draftBody(),
  });
  assert.equal(missingKey.statusCode, 400, missingKey.body);
  assert.equal(missingKey.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');

  const badSubject = await createDraft({ payload: { subject: { type: 'ORG_POSITION', orgPositionIds: ['pos.unknown'] } } });
  assert.equal(badSubject.statusCode, 400, badSubject.body);
  assert.equal(badSubject.json().error.code, 'GRANT_INVALID_SUBJECT');
  assert.deepEqual(badSubject.json().error.details.invalidOrgPositionIds, ['pos.unknown']);

  const individual = await createDraft({ payload: { subject: { type: 'USER', orgPositionIds: ['pos.quality.analyst'] } } });
  assert.equal(individual.statusCode, 400, individual.body);
  assert.equal(individual.json().error.code, 'GRANT_INVALID_SUBJECT');

  const ok = await createDraft();
  assert.equal(ok.statusCode, 201, ok.body);
  const grant = ok.json();
  assert.match(grant.grantId, /^agr\.[A-Za-z0-9._-]+$/);
  assert.equal(grant.status, 'DRAFT');
  assert.equal(grant.effectiveStatus, 'DRAFT');
  assert.equal(grant.subject.type, 'ORG_POSITION');
  assert.deepEqual(grant.subject.orgPositionIds, ['pos.quality.analyst']);
  assert.match(grant.subject.orgPositionDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(grant.subject.orgPositionSource, 'MKT_PROJECTION');
  assert.match(grant.capabilityDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(grant.environmentConstraints.registeredResourceRequired, true);
});

test('capabilities are an exact subset of revision capabilityManifest and cannot escalate (GR-INV-02)', async () => {
  const escalated = await createDraft({
    payload: { allowedCapabilities: { skills: ['skill.quality.anomaly-analysis@9.9.9'] } },
  });
  assert.equal(escalated.statusCode, 409, escalated.body);
  assert.equal(escalated.json().error.code, 'GRANT_CAPABILITY_NOT_IN_REVISION');
  assert.equal(escalated.json().error.details.rejected[0].dimension, 'skills');

  const latest = await createDraft({ payload: { allowedCapabilities: { tools: ['tool.mes.read_workorder'] } } });
  assert.equal(latest.statusCode, 409, latest.body);
  assert.equal(latest.json().error.code, 'GRANT_CAPABILITY_NOT_IN_REVISION');

  const scope = await createDraft({ payload: { allowedCapabilities: { dataScopes: ['QMS-DELETE'] } } });
  assert.equal(scope.statusCode, 409, scope.body);

  const subset = await createDraft({
    payload: {
      allowedCapabilities: {
        skills: ['skill.quality.anomaly-analysis@1.4.0'],
        tools: ['tool.mes.read_workorder@2.1.0'],
        contexts: ['ctx.quality.workorder@1.0.0'],
        dataScopes: ['QMS-READ'],
      },
    },
  });
  assert.equal(subset.statusCode, 201, subset.body);
  const caps = subset.json().allowedCapabilities;
  assert.deepEqual(caps.skills.map((item) => `${item.skillId}@${item.version}`), ['skill.quality.anomaly-analysis@1.4.0']);
  assert.equal(caps.tools[0].executionMode, 'GATEWAY');
  assert.deepEqual(caps.dataScopes, ['QMS-READ']);
  // 默认最小集：未申请的维度为空，不隐式补全。
  assert.deepEqual(caps.contexts.map((item) => `${item.contextRef}@${item.version}`), ['ctx.quality.workorder@1.0.0']);
});

test('grant pins only the current PUBLISHED revision, never latest or history (GR-INV-03)', async () => {
  const historical = await createDraft({ payload: { revisionNo: OLD_REVISION } });
  assert.equal(historical.statusCode, 409, historical.body);
  assert.equal(historical.json().error.code, 'GRANT_VERSION_NOT_PUBLISHED');

  const wrongDigest = await createDraft({ payload: { revisionDigest: D('f') } });
  assert.equal(wrongDigest.statusCode, 409, wrongDigest.body);

  const draftListingId = 'lst_mktgrant_draft';
  // 历史 DRAFT 行：不走提交，authority_reconciled 保持默认 false，不能当作已对账来源。
  await pool.query(
    `INSERT INTO market_listing (id, tenant_id, status, current_revision_no, current_revision_digest, publisher_id, cas_version)
     VALUES ($1,$2,'DRAFT','lrev_001',$3,'u.publisher',1)`,
    [draftListingId, TENANT, D('4')],
  );
  await pool.query(
    `INSERT INTO market_listing_revision (id, listing_id, tenant_id, revision_no, revision_digest, status, capability_manifest)
     VALUES ($1,$2,$3,'lrev_001',$4,'DRAFT','{}'::jsonb)`,
    [`lrr_${randomUUID().replace(/-/g, '').slice(0, 16)}`, draftListingId, TENANT, D('4')],
  );
  const notPublished = await createDraft({ payload: { listingId: draftListingId, revisionNo: 'lrev_001' } });
  assert.equal(notPublished.statusCode, 409, notPublished.body);
  assert.equal(notPublished.json().error.code, 'GRANT_VERSION_NOT_PUBLISHED');
});

test('create is idempotent per Idempotency-Key; same key with a different request conflicts', async () => {
  const key = newKey('idem-create');
  const first = await createDraft({ idempotencyKey: key });
  assert.equal(first.statusCode, 201, first.body);
  const replay = await createDraft({ idempotencyKey: key });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.equal(replay.json().grantId, first.json().grantId);

  const conflict = await createDraft({ idempotencyKey: key, payload: { purpose: '另一个用途' } });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json().error.code, 'IDEMPOTENT_CONFLICT');

  const rows = await pool.query('SELECT count(*)::int AS n FROM market_grant WHERE idempotency_key=$1', [key]);
  assert.equal(rows.rows[0].n, 1);
});

test('submit creates a real SEC approval whose payloadHash binds every pinned field (K2)', async () => {
  const { grant, approvalId, payloadHash, submitKey } = await createAndSubmit();
  assert.ok(approvalId);

  const { rows } = await pool.query('SELECT * FROM approvals WHERE id=$1', [approvalId]);
  assert.equal(rows.length, 1);
  const approval = rows[0];
  assert.equal(approval.tenant_id, TENANT);
  assert.equal(approval.approval_type, 'market-agent-grant');
  assert.equal(approval.subject_type, 'USAGE_GRANT');
  assert.equal(approval.subject_ref, grant.grantId);
  assert.equal(approval.status, 'PENDING');
  assert.equal(approval.activation_state, 'N/A');
  assert.equal(approval.requester_principal_id, 'u.requester');
  assert.equal(approvalPayloadHash(approval.payload), approval.payload_hash);
  assert.equal(approval.payload_hash, payloadHash);
  assert.equal(approval.payload.schemaVersion, 'eaagp.grant-proposal/v1');
  assert.equal(approval.payload.revisionNo, PUBLISHED_REVISION);
  assert.equal(approval.payload.revisionDigest, REVISION_DIGEST);
  assert.equal(approval.payload.releaseId, 'rel_001');
  assert.equal(approval.payload.releaseContentDigest, RELEASE_DIGEST);
  assert.equal(approval.payload.evaluationRunId, 'evr_001');
  assert.equal(approval.payload.evaluationDigest, D('7'));
  assert.equal(approval.payload.capabilityDigest, grant.capabilityDigest);
  assert.deepEqual(approval.payload.subject.orgPositionIds, ['pos.quality.analyst']);

  // K2：已提交后用新 key 重试 → 409；用同一个 key 重试 → 幂等重放同一条审批。
  const newKeyAttempt = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grant.grantId}/submit`,
    headers: headers({ 'idempotency-key': newKey('submit-new') }),
    payload: {},
  });
  assert.equal(newKeyAttempt.statusCode, 409, newKeyAttempt.body);
  assert.equal(newKeyAttempt.json().error.code, 'GRANT_ALREADY_SUBMITTED');

  const replay = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grant.grantId}/submit`,
    headers: headers({ 'idempotency-key': submitKey }),
    payload: {},
  });
  assert.equal(replay.statusCode, 202, replay.body);
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.equal(replay.json().approvalId, approvalId);

  const count = await pool.query(
    "SELECT count(*)::int AS n FROM approvals WHERE tenant_id=$1 AND subject_ref=$2 AND approval_type='market-agent-grant'",
    [TENANT, grant.grantId],
  );
  assert.equal(count.rows[0].n, 1);

  const outbox = await pool.query(
    "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1 AND event_type='market.grant.submitted.v1'",
    [grant.grantId],
  );
  assert.equal(outbox.rows[0].n, 1);

  const missingKey = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grant.grantId}/submit`,
    headers: headers(),
    payload: {},
  });
  // K2 先于状态检查：缺 key 一律 400，不创建审批。
  assert.equal(missingKey.statusCode, 400, missingKey.body);
  assert.equal(missingKey.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');

  const fresh = await createDraft();
  assert.equal(fresh.statusCode, 201, fresh.body);
  const missingKeyOnDraft = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${fresh.json().grantId}/submit`,
    headers: headers(),
    payload: {},
  });
  assert.equal(missingKeyOnDraft.statusCode, 400, missingKeyOnDraft.body);
  assert.equal(missingKeyOnDraft.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');
});

test('SEC decision does not activate the grant; MKT activation verifies payloadHash and pins ACTIVE', async () => {
  const { grant, approvalId, payloadHash } = await createAndSubmit();
  const decision = await approveGrant(approvalId, payloadHash);
  assert.equal(decision.status, 'APPROVED');
  assert.equal(decision.activationState, 'ACTIVATION_PENDING');

  const beforeActivation = await pool.query('SELECT status FROM market_grant WHERE grant_id=$1', [grant.grantId]);
  assert.equal(beforeActivation.rows[0].status, 'PENDING_APPROVAL');

  const activated = await activateGrantAsManager(grant.grantId);
  assert.equal(activated.statusCode, 200, activated.body);
  const active = activated.json();
  assert.equal(active.status, 'ACTIVE');
  assert.equal(active.effectiveStatus, 'ACTIVE');
  assert.equal(active.approval.status, 'APPROVED');
  assert.equal(active.approval.activationState, 'ACTIVATION_PENDING'); // SEC 回执尚未实现（Q-10），MKT 侧已 ACTIVE
  assert.equal(active.revocationEpoch, 0);

  const again = await activateGrantAsManager(grant.grantId);
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.headers['idempotent-replay'], 'true');

  const outbox = await pool.query(
    "SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type='market.grant.activated.v1'",
    [grant.grantId],
  );
  assert.equal(outbox.rows.length, 1);
  assert.equal(outbox.rows[0].payload.payloadHash, payloadHash);
});

test('tampered approval payload blocks activation and never writes ACTIVE', async () => {
  const { grant, approvalId } = await createAndSubmit();
  // 绕过 SEC decide，模拟存储被篡改后仍被错误置为 APPROVED 的事实。
  await pool.query(
    `UPDATE approvals SET status='APPROVED', activation_state='ACTIVATION_PENDING', payload = payload || '{"purpose":"tampered"}'::jsonb
      WHERE id=$1`,
    [approvalId],
  );
  const activated = await activateGrantAsManager(grant.grantId);
  assert.equal(activated.statusCode, 409, activated.body);
  assert.equal(activated.json().error.code, 'GRANT_APPROVAL_PAYLOAD_MISMATCH');
  const row = await pool.query('SELECT status FROM market_grant WHERE grant_id=$1', [grant.grantId]);
  assert.equal(row.rows[0].status, 'PENDING_APPROVAL');
});

test('revoke is idempotent, bumps revocationEpoch and denies new sessions (GR-INV-06)', async () => {
  const active = await activeGrant();
  const revoked = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${active.grantId}/revoke`,
    headers: managerHeaders(),
    payload: { reason: '岗位离岗' },
  });
  assert.equal(revoked.statusCode, 200, revoked.body);
  assert.equal(revoked.json().status, 'REVOKED');
  assert.ok(revoked.json().revokedAt);
  assert.equal(revoked.json().revocationEpoch, 1);

  const again = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${active.grantId}/revoke`,
    headers: managerHeaders(),
    payload: { reason: '重复撤销' },
  });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.headers['idempotent-replay'], 'true');
  assert.equal(again.json().revocationEpoch, 1);

  await assert.rejects(
    () => grantSnapshotForSession(pool, { tenantId: TENANT, grantId: active.grantId }),
    (error) => error.code === 'GRANT_REVOKED' && error.status === 403,
  );
  const outbox = await pool.query(
    "SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type='market.grant.revoked.v1'",
    [active.grantId],
  );
  assert.equal(outbox.rows.length, 1);
  assert.equal(outbox.rows[0].payload.revocationEpoch, 1);
});

test('expiry is projected on reads and only a CAS command persists EXPIRED', async () => {
  const active = await activeGrant();
  await pool.query("UPDATE market_grant SET expires_at=now()-interval '1 second' WHERE grant_id=$1", [active.grantId]);

  const detail = await inject({
    method: 'GET',
    url: `/api/v1/market/agent-grants/${active.grantId}`,
    headers: headers(),
  });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().status, 'ACTIVE'); // 读路径不写库
  assert.equal(detail.json().effectiveStatus, 'EXPIRED');

  const expired = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${active.grantId}/expire`,
    headers: managerHeaders(),
    payload: {},
  });
  assert.equal(expired.statusCode, 200, expired.body);
  assert.equal(expired.json().status, 'EXPIRED');

  const replay = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${active.grantId}/expire`,
    headers: managerHeaders(),
    payload: {},
  });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.headers['idempotent-replay'], 'true');

  await assert.rejects(
    () => grantSnapshotForSession(pool, { tenantId: TENANT, grantId: active.grantId }),
    (error) => error.code === 'GRANT_EXPIRED',
  );
});

test('grants are tenant-scoped and list supports status / org-position filters', async () => {
  const active = await activeGrant();
  const otherTenant = await inject({
    method: 'GET',
    url: `/api/v1/market/agent-grants/${active.grantId}`,
    headers: headers({ 'x-tenants': 'tenant-b', 'x-tenant-id': 'tenant-b' }),
  });
  assert.equal(otherTenant.statusCode, 404, otherTenant.body);
  assert.equal(otherTenant.json().error.code, 'GRANT_NOT_FOUND');

  const list = await inject({
    method: 'GET',
    url: '/api/v1/market/agent-grants?status=ACTIVE&subject=pos.quality.analyst&limit=10',
    headers: headers(),
  });
  assert.equal(list.statusCode, 200, list.body);
  assert.ok(list.json().items.some((item) => item.grantId === active.grantId));
  assert.ok('nextCursor' in list.json());

  const invalid = await inject({ method: 'GET', url: '/api/v1/market/agent-grants?status=NOPE', headers: headers() });
  assert.equal(invalid.statusCode, 400, invalid.body);
});

test('authorization: missing action is denied; feature flag disables writes only', async () => {
  const denied = await inject({
    method: 'POST',
    url: '/api/v1/market/agent-grants',
    headers: headers({ 'x-actions': 'mkt.grant.read', 'idempotency-key': newKey('deny') }),
    payload: draftBody(),
  });
  assert.equal(denied.statusCode, 403, denied.body);
  assert.equal(denied.json().error.code, 'AUTHZ_DENIED');

  process.env.MARKET_GRANT_ENABLED = 'false';
  try {
    assert.equal(isMarketGrantEnabled(), false);
    const disabled = await createDraft();
    assert.equal(disabled.statusCode, 403, disabled.body);
    assert.equal(disabled.json().error.code, 'FEATURE_DISABLED');
    const read = await inject({ method: 'GET', url: '/api/v1/market/agent-grants', headers: headers() });
    assert.equal(read.statusCode, 200, read.body);
  } finally {
    process.env.MARKET_GRANT_ENABLED = 'true';
  }
});

test('G-F1 fail-closed: unset MARKET_GRANT_ENABLED closes writes (403 FEATURE_DISABLED), keeps reads, explicit true/false unchanged', async () => {
  const previous = process.env.MARKET_GRANT_ENABLED;
  try {
    // 纯函数：未设置/空值/空白 → false（旧实现返回 true，即 G-F1 根因）。
    const envWithout = { ...process.env };
    delete envWithout.MARKET_GRANT_ENABLED;
    delete envWithout['market.grant.enabled'];
    assert.equal(isMarketGrantEnabled(envWithout), false);
    assert.equal(isMarketGrantEnabled({ MARKET_GRANT_ENABLED: '' }), false);
    assert.equal(isMarketGrantEnabled({ MARKET_GRANT_ENABLED: '   ' }), false);
    assert.equal(isMarketGrantEnabled({ 'market.grant.enabled': '' }), false);
    // 显式 true 语义保留（大小写、别名一致）。
    for (const value of ['true', 'TRUE', '1', 'on', 'yes']) {
      assert.equal(isMarketGrantEnabled({ MARKET_GRANT_ENABLED: value }), true, value);
    }
    assert.equal(isMarketGrantEnabled({ 'market.grant.enabled': 'on' }), true);
    // 显式 false 及任意不可识别值 → false（拼写错误不得意外开启）。
    for (const value of ['false', '0', 'off', 'no', 'enabled', 'garbage']) {
      assert.equal(isMarketGrantEnabled({ MARKET_GRANT_ENABLED: value }), false, value);
    }

    // HTTP：UNSET 是关窗后的真实状态 → 写口 403，且先于鉴权/请求体校验（复现 G-F1 探针的 400 越闸路径）。
    delete process.env.MARKET_GRANT_ENABLED;
    assert.equal(isMarketGrantEnabled(), false);
    const noKey = await inject({
      method: 'POST',
      url: '/api/v1/market/agent-grants',
      headers: headers(),
      payload: draftBody(),
    });
    assert.equal(noKey.statusCode, 403, noKey.body);
    assert.equal(noKey.json().error.code, 'FEATURE_DISABLED');
    const noAction = await inject({
      method: 'POST',
      url: '/api/v1/market/agent-grants',
      headers: headers({ 'x-actions': '' }),
      payload: draftBody(),
    });
    assert.equal(noAction.statusCode, 403, noAction.body);
    assert.equal(noAction.json().error.code, 'FEATURE_DISABLED');
    const blocked = await createDraft();
    assert.equal(blocked.statusCode, 403, blocked.body);
    assert.equal(blocked.json().error.code, 'FEATURE_DISABLED');

    // 五个写路由统一默认关闭；读路径不受影响。
    for (const [method, url] of [
      ['POST', '/api/v1/market/agent-grants'],
      ['POST', '/api/v1/market/agent-grants/agr.g-f1-probe/submit'],
      ['POST', '/api/v1/market/agent-grants/agr.g-f1-probe/revoke'],
      ['POST', '/api/v1/market/agent-grants/agr.g-f1-probe/expire'],
      ['POST', '/api/v1/market/agent-grants/agr.g-f1-probe/activate'],
    ]) {
      const response = await inject({ method, url, headers: headers({ 'idempotency-key': newKey('g-f1') }), payload: {} });
      assert.equal(response.statusCode, 403, `${method} ${url}: ${response.body}`);
      assert.equal(response.json().error.code, 'FEATURE_DISABLED', `${method} ${url}`);
    }
    const list = await inject({ method: 'GET', url: '/api/v1/market/agent-grants', headers: headers() });
    assert.equal(list.statusCode, 200, list.body);
    const detail = await inject({ method: 'GET', url: '/api/v1/market/agent-grants/agr.g-f1-probe', headers: headers() });
    assert.equal(detail.statusCode, 404, detail.body);
    assert.equal(detail.json().error.code, 'GRANT_NOT_FOUND');

    // 显式 true → gate 放行，正常进入参数校验与写入。
    process.env.MARKET_GRANT_ENABLED = 'true';
    assert.equal(isMarketGrantEnabled(), true);
    const missingKey = await inject({
      method: 'POST',
      url: '/api/v1/market/agent-grants',
      headers: headers(),
      payload: draftBody(),
    });
    assert.equal(missingKey.statusCode, 400, missingKey.body);
    assert.equal(missingKey.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');
    const created = await createDraft();
    assert.equal(created.statusCode, 201, created.body);

    // 显式 false → 写口重新关闭（与 unset 同一出口）。
    process.env.MARKET_GRANT_ENABLED = 'false';
    assert.equal(isMarketGrantEnabled(), false);
    const explicitOff = await createDraft();
    assert.equal(explicitOff.statusCode, 403, explicitOff.body);
    assert.equal(explicitOff.json().error.code, 'FEATURE_DISABLED');
  } finally {
    if (previous === undefined) delete process.env.MARKET_GRANT_ENABLED;
    else process.env.MARKET_GRANT_ENABLED = previous;
  }
});

test('DELIV S3.1 consumes the authoritative grant projection (not a request body)', async () => {
  const active = await activeGrant();
  const snapshot = await grantSnapshotForSession(pool, { tenantId: TENANT, grantId: active.grantId });
  assert.equal(snapshot.grantId, active.grantId);
  assert.equal(snapshot.status, 'ACTIVE');
  assert.deepEqual(snapshot.subject.orgPositionIds, ['pos.quality.analyst']);
  assert.equal(snapshot.releaseId, 'rel_001');
  assert.equal(snapshot.releaseContentDigest, RELEASE_DIGEST);
  assert.deepEqual(snapshot.allowedCapabilities.skills, ['skill.quality.anomaly-analysis@1.4.0']);
  assert.deepEqual(snapshot.allowedCapabilities.tools, ['tool.mes.read_workorder@2.1.0']);
  assert.deepEqual(snapshot.allowedCapabilities.contexts, []);
  assert.deepEqual(snapshot.allowedCapabilities.dataScopes, ['QMS-READ']);

  // 用真实 DELIV S3.1 纯函数验证上游快照可直接签发 SessionManifest（E2，非 DSH 联调）。
  const fixture = createDeliveryFixture();
  const session = fixture.buildSession({ grant: snapshot });
  assert.ok(session.manifest.sessionId);
  assert.equal(session.manifest.authorization.grantId, active.grantId);
  assert.ok(session.capabilities.skills.includes('skill.quality.anomaly-analysis@1.4.0'));
  assert.ok(session.capabilities.dataScopes.includes('QMS-READ'));
  assert.ok(Array.isArray(session.manifest.entries));
});

test('Listing submit/publish uses the real SEC approval end-to-end (AC-1), then Grant pins it (AC-2)', async () => {
  const created = await inject({
    method: 'POST',
    url: '/api/v1/market/listings',
    headers: headers({ 'x-actions': LISTING_ACTIONS }),
    payload: {
      title: 'MKT 端到端条目',
      edition: '1.0',
      summary: 'Listing → SEC 审核 → 发布 → Grant',
      domain: 'quality',
      source: readySource,
      executionModes: 'SESSION',
      capabilityManifest,
      dataScopes: ['QMS-READ'],
    },
  });
  assert.equal(created.statusCode, 201, created.body);
  const listing = created.json();
  const draftDigest = listing.currentRevision.revisionDigest;

  const submitted = await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${listing.listingId}/revisions/lrev_001/submit`,
    headers: headers({ 'x-actions': LISTING_ACTIONS }),
    payload: { expectedRevisionDigest: draftDigest },
  });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const approvalId = submitted.json().currentRevision.approvalId;
  assert.ok(approvalId);

  const approval = await pool.query('SELECT * FROM approvals WHERE id=$1', [approvalId]);
  assert.equal(approval.rows.length, 1);
  assert.equal(approval.rows[0].approval_type, 'market-listing-review');
  assert.equal(approval.rows[0].subject_type, 'LISTING');
  assert.equal(approval.rows[0].subject_ref, listing.listingId);
  assert.equal(approvalPayloadHash(approval.rows[0].payload), approval.rows[0].payload_hash);

  const listingReviewer = headers({ 'x-principal': 'u.listing-reviewer', 'x-roles': 'mkt-listing-reviewer' });
  const nonceResponse = await inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decision-nonce`,
    headers: listingReviewer,
  });
  assert.equal(nonceResponse.statusCode, 200, nonceResponse.body);
  const firstDecision = await inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decide`,
    headers: listingReviewer,
    payload: { decision: 'APPROVE', expectedPayloadHash: approval.rows[0].payload_hash, nonce: nonceResponse.json().nonce },
  });
  assert.equal(firstDecision.statusCode, 200, firstDecision.body);
  // 四眼：listing 第一票后仍 PENDING，不进入激活态。
  assert.equal(firstDecision.json().status, 'PENDING');
  assert.equal(firstDecision.json().activationState, 'N/A');
  assert.equal(firstDecision.json().pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');

  const listingReviewer2 = headers({ 'x-principal': 'u.listing-reviewer2', 'x-roles': 'mkt-listing-reviewer' });
  const nonce2 = await inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decision-nonce`,
    headers: listingReviewer2,
  });
  assert.equal(nonce2.statusCode, 200, nonce2.body);
  const decided = await inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decide`,
    headers: listingReviewer2,
    payload: { decision: 'APPROVE', expectedPayloadHash: approval.rows[0].payload_hash, nonce: nonce2.json().nonce },
  });
  assert.equal(decided.statusCode, 200, decided.body);
  assert.equal(decided.json().status, 'APPROVED');
  assert.equal(decided.json().activationState, 'ACTIVATION_PENDING');

  const publishedListing = await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${listing.listingId}/publish`,
    headers: headers({ 'x-actions': LISTING_ACTIONS }),
    payload: {},
  });
  assert.equal(publishedListing.statusCode, 200, publishedListing.body);
  assert.equal(publishedListing.json().status, 'PUBLISHED');

  const publishedRevisionNo = publishedListing.json().currentRevisionNo;
  const grant = await createDraft({
    payload: { listingId: listing.listingId, revisionNo: publishedRevisionNo, purpose: '真实链路验证' },
  });
  assert.equal(grant.statusCode, 201, grant.body);
  assert.equal(grant.json().listing.listingId, listing.listingId);
  assert.equal(grant.json().source.releaseId, 'rel_001');
  assert.equal(grant.json().source.releaseContentDigest, RELEASE_DIGEST);
});

// ============================ P1-5 第五维 knowledge（B2 接线回归） ============================

test('P1-5 knowledge：revision capabilityManifest 的精确版本能力被保留、digest 覆盖第五维（B2）', async () => {
  // 1) 纯函数：manifest → resolve 保留 knowledge（含 contentDigest）；空请求不输出该键。
  const manifest = normalizeCapabilityManifest(knowledgeCapabilityManifest);
  assert.deepEqual(manifest.knowledge, [
    { knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: KNOWLEDGE_CONTENT_DIGEST },
  ]);

  const resolved = resolveRequestedCapabilities({ knowledge: [KNOWLEDGE_VERSION_ID] }, manifest);
  assert.deepEqual(resolved.knowledge, manifest.knowledge);
  const withoutKnowledge = resolveRequestedCapabilities({}, manifest);
  assert.equal(Object.prototype.hasOwnProperty.call(withoutKnowledge, 'knowledge'), false);
  // 历史四维 digest 兼容：空 knowledge 与 P0 canonical 逐字节相等。
  assert.equal(
    capabilityDigestOf(withoutKnowledge),
    capabilityDigestOf({ skills: [], tools: [], contexts: [], dataScopes: [] }),
  );

  // 集合语义：同一 id@version 的重复项折叠为一条。
  const deduped = normalizeCapabilityManifest({
    knowledge: [KNOWLEDGE_VERSION_ID, { knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: KNOWLEDGE_CONTENT_DIGEST }],
  });
  assert.equal(deduped.knowledge.length, 1);

  // 2) 拒绝：版本不符 / 缺少精确版本（fail-closed，整体 409）。
  const wrongVersion = thrown(() => resolveRequestedCapabilities({ knowledge: [`${KNOWLEDGE_REF}@9.9.9`] }, manifest));
  assert.equal(wrongVersion.code, 'GRANT_CAPABILITY_NOT_IN_REVISION');
  assert.ok(wrongVersion.details.rejected.some((item) => item.dimension === 'knowledge' && item.reason === 'NOT_IN_CAPABILITY_MANIFEST'));
  const missingVersion = thrown(() => resolveRequestedCapabilities({ knowledge: [KNOWLEDGE_REF] }, manifest));
  assert.ok(missingVersion.details.rejected.some(
    (item) => item.dimension === 'knowledge' && item.reason === 'KNOWLEDGE_REF_REQUIRES_EXACT_VERSION',
  ));

  // 3) 真实 API：knowledge 能力落库并进入 capabilityDigest（不再是四维 digest）。
  const created = await createDraft({
    payload: {
      listingId: KNOWLEDGE_LISTING_ID,
      revisionNo: KNOWLEDGE_REVISION,
      allowedCapabilities: { knowledge: [KNOWLEDGE_VERSION_ID] },
    },
  });
  assert.equal(created.statusCode, 201, created.body);
  const grant = created.json();
  assert.deepEqual(grant.allowedCapabilities.knowledge, [
    { knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: KNOWLEDGE_CONTENT_DIGEST },
  ]);
  assert.equal(grant.capabilityDigest, capabilityDigestOf(grant.allowedCapabilities));
  assert.equal(grant.capabilityDigest, grantCapabilityDigest(grant.allowedCapabilities));
  assert.notEqual(grant.capabilityDigest, capabilityDigestOf({ skills: [], tools: [], contexts: [], dataScopes: [] }));

  const stored = await pool.query('SELECT allowed_capabilities, capability_digest FROM market_grant WHERE grant_id=$1', [grant.grantId]);
  assert.deepEqual(stored.rows[0].allowed_capabilities.knowledge, grant.allowedCapabilities.knowledge);
  assert.equal(grantCapabilityDigest(stored.rows[0].allowed_capabilities), stored.rows[0].capability_digest);

  // 4) 请求清单未声明的 knowledge → 409（不静默补全、不扩展）。
  const escalated = await createDraft({
    payload: {
      listingId: KNOWLEDGE_LISTING_ID,
      revisionNo: KNOWLEDGE_REVISION,
      allowedCapabilities: { knowledge: ['knowledge.other@1.0.0'] },
    },
  });
  assert.equal(escalated.statusCode, 409, escalated.body);
  assert.equal(escalated.json().error.code, 'GRANT_CAPABILITY_NOT_IN_REVISION');
  assert.equal(escalated.json().error.details.rejected[0].dimension, 'knowledge');

  // 5) 不申请 knowledge 的 Grant：四维 digest 与历史口径逐字节相同，且不输出 knowledge 键。
  const noKnowledge = await createDraft({
    payload: { listingId: KNOWLEDGE_LISTING_ID, revisionNo: KNOWLEDGE_REVISION, allowedCapabilities: {} },
  });
  assert.equal(noKnowledge.statusCode, 201, noKnowledge.body);
  assert.equal(Object.prototype.hasOwnProperty.call(noKnowledge.json().allowedCapabilities, 'knowledge'), false);
  assert.equal(noKnowledge.json().capabilityDigest, capabilityDigestOf({ skills: [], tools: [], contexts: [], dataScopes: [] }));
});

test('P1-5 knowledge：审批 payloadHash 覆盖第五维；激活后快照与 SessionManifest 消费 knowledge（不再是 SM_KNOWLEDGE_NOT_GRANTED）', async () => {
  const { grant, approvalId, payloadHash } = await createAndSubmit({
    listingId: KNOWLEDGE_LISTING_ID,
    revisionNo: KNOWLEDGE_REVISION,
    allowedCapabilities: { knowledge: [KNOWLEDGE_VERSION_ID] },
  });

  const approvalRow = (await pool.query('SELECT payload, payload_hash FROM approvals WHERE id=$1', [approvalId])).rows[0];
  assert.deepEqual(approvalRow.payload.allowedCapabilities.knowledge, [
    { knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: KNOWLEDGE_CONTENT_DIGEST },
  ]);
  assert.equal(approvalPayloadHash(approvalRow.payload), approvalRow.payload_hash);
  assert.equal(approvalRow.payload_hash, payloadHash);

  await approveGrant(approvalId, payloadHash);
  const activated = await activateGrantAsManager(grant.grantId);
  assert.equal(activated.statusCode, 200, activated.body);
  const active = activated.json();
  assert.equal(active.status, 'ACTIVE');
  assert.deepEqual(active.allowedCapabilities.knowledge, [
    { knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: KNOWLEDGE_CONTENT_DIGEST },
  ]);

  // DELIV S3.1 上游投影：第五维由 MKT 原生化（不再依赖 DELIV 只读补齐）。
  const snapshot = await grantSnapshotForSession(pool, { tenantId: TENANT, grantId: active.grantId });
  assert.deepEqual(snapshot.allowedCapabilities.knowledge, [KNOWLEDGE_VERSION_ID]);

  // Session 消费：用真实 Grant 快照 + 带 KNOWLEDGE Entry 的 ReleaseManifest 签发。
  const fixture = createDeliveryFixture();
  const entries = [
    ...fixture.buildReleaseManifest().entries.filter((entry) => entry.type !== 'KB'),
    knowledgeEntry(),
  ];
  const releaseManifest = fixture.buildReleaseManifest({ entries });
  const session = fixture.buildSession({
    grant: snapshot,
    releaseManifest,
    nodeCapabilities: ['knowledge.reference.v1'],
    sessionId: 'ses.mktgrant.knowledge',
    sessionManifestId: 'sman.mktgrant.knowledge',
  });
  assert.deepEqual(session.capabilities.knowledge, [KNOWLEDGE_VERSION_ID]);
  assert.deepEqual(session.manifest.authorization.allowedCapabilities.knowledge, [KNOWLEDGE_VERSION_ID]);
  assert.equal(session.manifest.entries.some((entry) => entry.type === 'KNOWLEDGE'), true);
  assert.equal(session.limitations.some((line) => line.includes('SM_KNOWLEDGE_NOT_GRANTED')), false);

  // 反向对照：同一 Release/Grant 去掉 knowledge → required KNOWLEDGE 仍 fail-closed（授权门是活的）。
  const control = thrown(() => fixture.buildSession({
    grant: { ...snapshot, allowedCapabilities: { ...snapshot.allowedCapabilities, knowledge: [] } },
    releaseManifest,
    nodeCapabilities: ['knowledge.reference.v1'],
    sessionId: 'ses.mktgrant.knowledge.control',
    sessionManifestId: 'sman.mktgrant.knowledge.control',
  }));
  assert.equal(control.code, 'SM_KNOWLEDGE_NOT_GRANTED');
  assert.equal(control.status, 409);
});
