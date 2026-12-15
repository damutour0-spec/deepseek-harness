// P1-6：MKT Application → SEC 审批 → Grant → Subscription 全链 E2 测试（真实 PostgreSQL + 真实 SEC 审批接口）。
//
// 覆盖（docs/contracts/phase2-p1-mkt-sec-run.md §2.2/§2.3/§2.4/§2.5/§8）：
//   MK-02 申请提交同事务建 Grant(DRAFT→PENDING_APPROVAL)；审批通过后必须经 activate 校验收据才 ACTIVE；
//   MK-03 申请 revision 外能力 → APPLICATION_CAPABILITY_INVALID 且不创建 Grant；
//   MK-04 Subscription 基于 ACTIVE Grant 创建 → ACTIVE，Application APPROVED→CONVERTED；
//   MK-08 跨租户申请 → 403/404 且不泄露存在性；
//   撤回 → Application WITHDRAWN + Grant REJECTED + SEC 审批 STALE（不可再激活）；
//   审批 REJECTED → Application REJECTED（读模型实时派生 / 投影补偿一致）；
//   同一主体同一 revision 已有 ACTIVE Grant → 409 APPLICATION_ALREADY_GRANTED（extend=true 例外）。
//
// 运行（在 governance/）：
//   & "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-application.test.mjs
// 数据目录按 pid 唯一；可选 TEST_PG_PORT_P1_MKT_APPLICATION 指定端口。
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerSecApprovals, approvalContextFromRequest } from '../src/sec-approvals.ts';
import { registerGrantApi } from '../src/market/grant-api.ts';
import { registerApplicationApi } from '../src/market/application-api.ts';
import { registerSubscriptionApi } from '../src/market/subscription-api.ts';
import { registerListingApi } from '../src/market/listing-api.ts';
import { SecListingReviewClient } from '../src/market/listing-sec-client.ts';
import { isMarketApplicationEnabled } from '../src/market/application.ts';
import { isMarketGrantEnabled } from '../src/market/grant.ts';
import { digestContent } from '../src/compiler.ts';
import { isMarketSubscriptionEnabled, isSubscriptionRequired } from '../src/market/subscription.ts';

const USER = 'mfg';
const PASS = 'mfg';
const DB = 'mfg_p1_mkt_application_test';
const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';
const D = (c) => `sha256:${c.repeat(64)}`;

const APPLICANT = 'u.applicant';
const MANAGER = 'u.manager';
const APPROVER = 'u.approver';
/** 四眼第二票必须来自不同真实主体（SEC `APPROVAL_SECOND_APPROVER_REQUIRED`；2026-11-30 four-eye `2218c1b`）。 */
const APPROVER2 = 'u.approver2';

const APPLICANT_ACTIONS = 'mkt.grant.request,mkt.grant.read';
const MANAGER_ACTIONS = 'mkt.grant.request,mkt.grant.read,mkt.grant.manage,mkt.grant.revoke';

const LISTING_ID = 'lst_p1_mkt_appl_001';
const PUBLISHED_REVISION = 'lrev_002';
const REVISION_DIGEST = D('1');
const RELEASE_DIGEST = D('8');
const POSITION_ID = 'pos.quality.analyst';

const capabilityManifest = {
  skills: [{ skillId: 'skill.quality.anomaly-analysis', version: '1.4.0', contentDigest: D('b') }],
  tools: [{ toolId: 'tool.mes.read_workorder', version: '2.1.0', schemaDigest: D('c'), executionMode: 'GATEWAY' }],
  contexts: [{ contextRef: 'ctx.quality.workorder', version: '1.0.0' }],
  dataScopes: ['QMS-READ', 'QMS-WRITE'],
};

const requestedCapabilities = {
  skills: ['skill.quality.anomaly-analysis@1.4.0'],
  tools: ['tool.mes.read_workorder@2.1.0'],
  dataScopes: ['QMS-READ'],
};

let epg;
let port;
let pool;
let app;
let dataDir;
let seq = 0;

const newKey = (prefix = 'key') => `${prefix}-${process.pid}-${seq++}-${randomUUID().slice(0, 8)}`;

function headers(overrides = {}) {
  return {
    'x-principal': APPLICANT,
    'x-roles': '',
    'x-tenants': TENANT,
    'x-actions': APPLICANT_ACTIONS,
    ...overrides,
  };
}
const applicantHeaders = (overrides = {}) => headers(overrides);
const managerHeaders = (overrides = {}) => headers({ 'x-principal': MANAGER, 'x-actions': MANAGER_ACTIONS, ...overrides });
const approverHeaders = () => headers({ 'x-principal': APPROVER, 'x-roles': 'mkt-grant-approver', 'x-actions': 'mkt.grant.read' });
const secondApproverHeaders = () => headers({ 'x-principal': APPROVER2, 'x-roles': 'mkt-grant-approver', 'x-actions': 'mkt.grant.read' });

const inject = (options) => app.inject(options);

// ============================ fixtures ============================

function applicationBody(overrides = {}) {
  return {
    listingId: LISTING_ID,
    revisionNo: PUBLISHED_REVISION,
    applicant: { type: 'ORG_POSITION', orgPositionIds: [POSITION_ID] },
    requestedCapabilities,
    environmentConstraints: { fleetTags: ['plant-shanghai'], allowedExecutionModes: ['GATEWAY', 'CONNECTOR'] },
    purpose: '质量异常分析（P1-6 申请链）',
    expiresAt: null,
    ...overrides,
  };
}

async function createApplication(headersOverride = {}, bodyOverrides = {}) {
  return inject({
    method: 'POST',
    url: '/api/v1/market/applications',
    headers: headersOverride['idempotency-key'] ? headersOverride : { ...applicantHeaders(), 'idempotency-key': newKey('appl') },
    payload: applicationBody(bodyOverrides),
  });
}

async function submitApplication(applicationId, headersOverride = {}, key = newKey('appl-submit')) {
  return inject({
    method: 'POST',
    url: `/api/v1/market/applications/${applicationId}/submit`,
    headers: { ...applicantHeaders(), 'idempotency-key': key },
    payload: {},
  });
}

async function withdrawApplication(applicationId, reason = '需求变更') {
  return inject({
    method: 'POST',
    url: `/api/v1/market/applications/${applicationId}/withdraw`,
    headers: applicantHeaders(),
    payload: { reason },
  });
}

async function getApplication(applicationId, headersOverride = {}) {
  return inject({ method: 'GET', url: `/api/v1/market/applications/${applicationId}`, headers: headersOverride || applicantHeaders() });
}

/** 四眼：Grant 审批 requiredApproverCount=2；第一票保持 PENDING，第二票（不同主体）才 APPROVED。 */
async function approve(approvalId, payloadHash) {
  const first = await decideAs(approvalId, payloadHash, 'APPROVE', approverHeaders());
  assert.equal(first.status, 'PENDING', JSON.stringify(first));
  assert.equal(first.pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');
  assert.equal(first.activationState, 'N/A');
  const second = await decideAs(approvalId, payloadHash, 'APPROVE', secondApproverHeaders());
  assert.equal(second.status, 'APPROVED', JSON.stringify(second));
  assert.equal(second.activationState, 'ACTIVATION_PENDING');
  return second;
}

async function decideAs(approvalId, payloadHash, decision, approverHeadersValue) {
  const nonceResponse = await inject({
    method: 'POST', url: `/api/v1/approvals/${approvalId}/decision-nonce`, headers: approverHeadersValue,
  });
  assert.equal(nonceResponse.statusCode, 200, nonceResponse.body);
  const { nonce } = nonceResponse.json();
  const decided = await inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decide`,
    headers: approverHeadersValue,
    payload: { decision, expectedPayloadHash: payloadHash, nonce },
  });
  assert.equal(decided.statusCode, 200, decided.body);
  return decided.json();
}

async function reject(approvalId, payloadHash, reason = '能力范围过大') {
  const nonceResponse = await inject({
    method: 'POST', url: `/api/v1/approvals/${approvalId}/decision-nonce`, headers: approverHeaders(),
  });
  assert.equal(nonceResponse.statusCode, 200, nonceResponse.body);
  const { nonce } = nonceResponse.json();
  const decided = await inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decide`,
    headers: approverHeaders(),
    payload: { decision: 'REJECT', expectedPayloadHash: payloadHash, nonce, reason },
  });
  assert.equal(decided.statusCode, 200, decided.body);
  return decided.json();
}

async function activate(grantId) {
  return inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grantId}/activate`,
    headers: managerHeaders(),
    payload: {},
  });
}

async function createSubscription(grantId, extra = {}) {
  return inject({
    method: 'POST',
    url: '/api/v1/market/subscriptions',
    headers: { ...managerHeaders(), 'idempotency-key': newKey('sub') },
    payload: { grantId, ...extra },
  });
}

/** 完整链：申请 → 提交 → 审批通过 → 激活 → 订阅；返回各环节事实。 */
async function fullChain() {
  const created = await createApplication();
  assert.equal(created.statusCode, 201, created.body);
  const application = created.json();
  const submitted = await submitApplication(application.applicationId);
  assert.equal(submitted.statusCode, 202, submitted.body);
  const submitBody = submitted.json();
  await approve(submitBody.approvalId, submitBody.payloadHash);
  const activated = await activate(submitBody.grantId);
  assert.equal(activated.statusCode, 200, activated.body);
  assert.equal(activated.json().status, 'ACTIVE');
  const subscription = await createSubscription(submitBody.grantId, { applicationId: application.applicationId });
  assert.equal(subscription.statusCode, 201, subscription.body);
  return {
    applicationId: application.applicationId,
    grantId: submitBody.grantId,
    approvalId: submitBody.approvalId,
    payloadHash: submitBody.payloadHash,
    subscriptionId: subscription.json().subscriptionId,
  };
}

/**
 * 新 Grant 经 Application 提交钉住当前 revision。这一行在插入时写成
 * authority_reconciled=true，并与下面已对账的 RolePackage / Release 一致。
 * 不 UPDATE 历史 Grant，也不是迁移回填。
 */
async function seedReconciledRolePackage(db) {
  const compiled = { toolRefs: [] };
  const ontologyDigest = digestContent(compiled);
  const ontologyRelease = 'assetv_p1appl_ont';
  const manifest = {
    schemaVersion: 'eaagp.role-package-authority/v1',
    entries: [
      { usageType: 'skills', releaseId: 'rel_001', assetId: 'skill.p1appl', version: '1.0.0', digest: RELEASE_DIGEST, freezeStatus: 'PUBLISHED' },
      { usageType: 'ontologies', releaseId: ontologyRelease, assetId: 'ontology.p1appl', version: '0.1.0', digest: ontologyDigest, freezeStatus: 'PUBLISHED' },
    ],
    ontologyClosure: [
      { releaseId: ontologyRelease, assetId: 'ontology.p1appl', version: '0.1.0', digest: ontologyDigest, dependencyClosure: { tools: [] } },
    ],
  };
  await db.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES
       ('skill.p1appl','Skill','Application skill','u.publisher',$1,'active','skill','skill'),
       ('ontology.p1appl','Ontology','Application ontology','u.publisher',$1,'active','ontology','ontology')`,
    [TENANT],
  );
  await db.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ('rel_001','skill.p1appl','1.0.0',$1,'{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.p1appl.skill','skill')`,
    [RELEASE_DIGEST],
  );
  await db.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,'ontology.p1appl','0.1.0',$2,$2,'{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.p1appl.ont','ontology')`,
    [ontologyRelease, ontologyDigest],
  );
  await db.query(
    `INSERT INTO ontology_spec
       (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
     VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,$5::jsonb,'{"tools":[]}'::jsonb,'[]'::jsonb)`,
    [ontologyRelease, TENANT, digestContent({ source: ontologyRelease }), ontologyDigest, JSON.stringify(compiled)],
  );
  await db.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.p1appl','Application listing',$1,'active')`,
    [TENANT],
  );
  await db.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest, dependency_manifest)
     VALUES ('rpkg_001','role.p1appl','1.0.0','{}','{}','{}',$1,$2::jsonb)`,
    [D('5'), JSON.stringify(manifest)],
  );
}

async function seedListing() {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO market_listing (id, tenant_id, status, current_revision_no, current_revision_digest, publisher_id, title, cas_version)
       VALUES ($1,$2,'PUBLISHED',$3,$4,'u.publisher','质量异常分析能力包',1)`,
      [LISTING_ID, TENANT, PUBLISHED_REVISION, REVISION_DIGEST],
    );
    await client.query(
      `INSERT INTO market_listing_revision (
         id, listing_id, tenant_id, revision_no, revision_digest, cas_version, status,
         title, summary, source_frozen, dependencies_closed, evaluation_status,
         role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
         capability_manifest, data_scopes, authority_reconciled
       ) VALUES ($1,$2,$3,$4,$5,1,'SUBMITTED','质量异常分析能力包','条目：质量异常分析 Agent 能力包',true,true,'PASSED',
         'rpkg_001',$6,'rel_001',$7,'evr_001',$8,$9::jsonb,$10::jsonb,true)`,
      [
        'lrr_p1_mkt_appl_01', LISTING_ID, TENANT, PUBLISHED_REVISION, REVISION_DIGEST,
        D('5'), RELEASE_DIGEST, D('7'), JSON.stringify(capabilityManifest), JSON.stringify(['QMS-READ', 'QMS-WRITE']),
      ],
    );
    await client.query(
      `INSERT INTO market_org_position_projection (position_id, tenant_id, status, display_name, position_version, position_digest, source)
       VALUES ($1,$2,'ACTIVE','质量分析岗','2026-11-01',$3,'SEC')`,
      [POSITION_ID, TENANT, D('3')],
    );
  } finally {
    client.release();
  }
}

// ============================ lifecycle ============================
async function freePort() {
  if (process.env.TEST_PG_PORT_P1_MKT_APPLICATION) return Number(process.env.TEST_PG_PORT_P1_MKT_APPLICATION);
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

before(async () => {
  process.env.MARKET_GRANT_ENABLED = 'true';
  process.env.MARKET_LISTING_ENABLED = 'true';
  const externalUrl = process.env.P1_MKT_APPLICATION_PG_URL;
  let client;
  if (externalUrl) {
    client = new Client({ connectionString: externalUrl });
    await client.connect();
  } else {
    port = await freePort();
    dataDir = `.pgdata-test-p1-mkt-appl-${process.pid}-${randomUUID().slice(0, 8)}`;
    epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
    await client.connect();
  }
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  // v61 可重入验证：对同一库**再执行一次**（expand-only 的全部语句必须是 IF NOT EXISTS 幂等的）。
  {
    const sql = readFileSync(`${dbDir}migration-v61-p1-mkt-application-subscription.sql`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  await client.end();

  pool = externalUrl
    ? new Pool({ connectionString: externalUrl, max: 6 })
    : new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const list = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    const tenants = list(req.headers['x-tenants'] ?? TENANT);
    req.auth = {
      userId: String(req.headers['x-principal'] ?? APPLICANT),
      roles: list(req.headers['x-roles']),
      tenantIds: tenants,
      defaultTenantId: tenants[0] ?? TENANT,
      actions: list(req.headers['x-actions']),
      permissions: [],
    };
  });
  registerSecApprovals(app, pool);
  // task-94：与生产装配（`buildGovernanceApp`）一致，Grant / Application / Subscription 各自显式注册；
  // 原 `registerGrantApi` 末尾的链式挂载已移除，测试不得再依赖它。
  registerGrantApi(app, pool);
  registerApplicationApi(app, pool);
  registerSubscriptionApi(app, pool);
  registerListingApi(app, pool, {
    reviewClientForRequest: (req) => new SecListingReviewClient(pool, approvalContextFromRequest(req, pool)),
  });
  await app.ready();
  await seedReconciledRolePackage(pool);
  await seedListing();
});

after(async () => {
  await app?.close();
  await pool?.end();
  await epg?.stop();
});

/**
 * 每个用例独立：清掉 MKT/SEC 的派生数据，只保留 seedListing 的 Listing/Revision 与岗位投影。
 * 这样「已有 ACTIVE Grant」等前置条件只由用例自己构造，避免用例间隐式耦合。
 */
beforeEach(async () => {
  await pool.query(
    `TRUNCATE market_application, market_subscription, market_grant,
              approvals, approval_decisions, approval_nonce,
              outbox_events, authz_log, authorization_decisions,
              market_session, market_session_manifest, market_lease, market_ready_evidence
     CASCADE`,
  );
});

// ============================ 开关 ============================

test('P1-6 开关默认值：Application/Subscription 写 API 默认开启，subscription.required 默认 false', () => {
  assert.equal(isMarketApplicationEnabled({}), true);
  assert.equal(isMarketApplicationEnabled({ MARKET_APPLICATION_ENABLED: 'false' }), false);
  assert.equal(isMarketSubscriptionEnabled({}), true);
  assert.equal(isSubscriptionRequired(TENANT, {}), false);
  assert.equal(isSubscriptionRequired(TENANT, { MARKET_SUBSCRIPTION_REQUIRED: 'true' }), true);
  assert.equal(
    isSubscriptionRequired(TENANT, { MARKET_SUBSCRIPTION_REQUIRED: 'true', MARKET_SUBSCRIPTION_REQUIRED_TENANTS: OTHER_TENANT }),
    false,
  );
  assert.equal(
    isSubscriptionRequired(OTHER_TENANT, { MARKET_SUBSCRIPTION_REQUIRED: 'true', MARKET_SUBSCRIPTION_REQUIRED_TENANTS: OTHER_TENANT }),
    true,
  );
});

// ============================ 生产装配（task-94 路由注册收口） ============================

test('task-94：生产装配 buildGovernanceApp 显式注册 Application/Subscription 路由（不再依赖 Grant 链式挂载）', async () => {
  // 生产入口与测试共用 `buildGovernanceApp`（P0-4b 防假阳性约定）。stub pool 不会真正连库：
  // 这里只断言路由集合，验证「生产装配」里确实有 P1-6 的 12 条路由。
  const { buildGovernanceApp } = await import('../src/index.ts');
  const stubPool = {
    query: async () => ({ rows: [] }),
    connect: async () => { throw new Error('p1-mkt-application: no database connection in the assembly test'); },
  };
  const PROD_ROUTES = [
    ['POST', '/api/v1/market/applications'],
    ['GET', '/api/v1/market/applications'],
    ['GET', '/api/v1/market/applications/:applicationId'],
    ['POST', '/api/v1/market/applications/:applicationId/submit'],
    ['POST', '/api/v1/market/applications/:applicationId/withdraw'],
    ['POST', '/api/v1/market/applications/:applicationId/project'],
    ['POST', '/api/v1/market/subscriptions'],
    ['GET', '/api/v1/market/subscriptions'],
    ['GET', '/api/v1/market/subscriptions/:subscriptionId'],
    ['POST', '/api/v1/market/subscriptions/:subscriptionId/suspend'],
    ['POST', '/api/v1/market/subscriptions/:subscriptionId/resume'],
    ['POST', '/api/v1/market/subscriptions/:subscriptionId/cancel'],
  ];
  const prodApp = buildGovernanceApp(stubPool, Fastify({ logger: false }));
  const grantOnly = Fastify({ logger: false });
  try {
    await prodApp.ready();
    for (const [method, url] of PROD_ROUTES) {
      assert.equal(prodApp.hasRoute({ method, url }), true, `production app missing ${method} ${url}`);
    }
    // 反证链式挂载已移除：只装配 Grant API 时不得到达 Application/Subscription 路由。
    registerGrantApi(grantOnly, stubPool);
    await grantOnly.ready();
    for (const [method, url] of PROD_ROUTES) {
      assert.equal(grantOnly.hasRoute({ method, url }), false, `registerGrantApi must not mount ${method} ${url} anymore`);
    }
  } finally {
    await prodApp.close();
    await grantOnly.close();
  }
});

// ============================ 全链 ============================

test('MK-02/04：申请→审批→Grant ACTIVE→订阅 ACTIVE，Application 依次 SUBMITTED→APPROVED→CONVERTED', async () => {
  const created = await createApplication();
  assert.equal(created.statusCode, 201, created.body);
  const application = created.json();
  assert.match(application.applicationId, /^appl\.[a-z0-9]+$/);
  assert.equal(application.status, 'DRAFT');
  assert.equal(application.effectiveStatus, 'DRAFT');
  assert.equal(application.grantId, null);
  assert.equal(application.authorizationBearing, false);
  assert.equal(application.capabilityDigest.startsWith('sha256:'), true);

  // 申请草稿不产生任何 Grant（不变量 2）。
  const grantsBefore = await pool.query('SELECT count(*)::int AS n FROM market_grant WHERE tenant_id=$1', [TENANT]);
  assert.equal(grantsBefore.rows[0].n, 0);

  const submitted = await submitApplication(application.applicationId);
  assert.equal(submitted.statusCode, 202, submitted.body);
  const submitBody = submitted.json();
  assert.equal(submitBody.status, 'SUBMITTED');
  assert.equal(submitBody.effectiveStatus, 'SUBMITTED');
  assert.match(submitBody.grantId, /^agr\./);
  assert.ok(submitBody.approvalId);
  assert.equal(submitBody.grant.status, 'PENDING_APPROVAL');
  assert.equal(submitBody.grant.applicationId, application.applicationId);

  // Grant 由 Application 派生：application_id 反向投影已写入，且能力 = 申请能力（子集，不丢维度）。
  const grantRow = (await pool.query('SELECT * FROM market_grant WHERE grant_id=$1', [submitBody.grantId])).rows[0];
  assert.equal(grantRow.application_id, application.applicationId);
  assert.equal(grantRow.status, 'PENDING_APPROVAL');
  assert.deepEqual(grantRow.allowed_capabilities.dataScopes, ['QMS-READ']);
  assert.deepEqual(grantRow.allowed_capabilities.skills.map((item) => `${item.skillId}@${item.version}`), requestedCapabilities.skills);
  assert.deepEqual(grantRow.allowed_capabilities.tools.map((item) => `${item.toolId}@${item.version}`), requestedCapabilities.tools);
  // 申请能力 digest 与 Grant 能力 digest 一致（Application ⊆ Revision，Grant = Application 子集）。
  assert.equal(grantRow.capability_digest, submitBody.application.capabilityDigest);

  // 审批通过本身不产生授权：审批 APPROVED 后 Grant 仍 PENDING_APPROVAL。
  await approve(submitBody.approvalId, submitBody.payloadHash);
  const beforeActivate = (await pool.query('SELECT status FROM market_grant WHERE grant_id=$1', [submitBody.grantId])).rows[0];
  assert.equal(beforeActivate.status, 'PENDING_APPROVAL');
  // 读模型实时派生：审批已通过但 Grant 未激活 → Application 仍是 SUBMITTED（不伪造 APPROVED）。
  const stillSubmitted = await getApplication(application.applicationId);
  assert.equal(stillSubmitted.json().effectiveStatus, 'SUBMITTED');

  const activated = await activate(submitBody.grantId);
  assert.equal(activated.statusCode, 200, activated.body);
  assert.equal(activated.json().status, 'ACTIVE');
  assert.equal(activated.json().applicationId, application.applicationId);

  // 激活后 Application 投影为 APPROVED（投影补偿在同一 API 调用内完成）。
  const approved = await getApplication(application.applicationId);
  assert.equal(approved.json().status, 'APPROVED');
  assert.equal(approved.json().effectiveStatus, 'APPROVED');
  assert.equal(approved.json().grant.effectiveStatus, 'ACTIVE');
  assert.equal(approved.json().approval.status, 'APPROVED');

  // Subscription：基于 ACTIVE Grant 创建 → ACTIVE，并完成 APPROVED → CONVERTED。
  const subscription = await createSubscription(submitBody.grantId, { applicationId: application.applicationId });
  assert.equal(subscription.statusCode, 201, subscription.body);
  const sub = subscription.json();
  assert.match(sub.subscriptionId, /^sub\.[a-z0-9]+$/);
  assert.equal(sub.status, 'ACTIVE');
  assert.equal(sub.effectiveStatus, 'ACTIVE');
  assert.equal(sub.grant.grantId, submitBody.grantId);
  assert.equal(sub.grant.effectiveStatus, 'ACTIVE');
  assert.equal(sub.capabilitiesBearing, false);
  assert.equal(sub.autoRenew, false);
  assert.equal(sub.applicationId, application.applicationId);

  const converted = await getApplication(application.applicationId);
  assert.equal(converted.json().status, 'CONVERTED');
  assert.equal(converted.json().effectiveStatus, 'CONVERTED');
  assert.equal(converted.json().subscriptionId, sub.subscriptionId);

  // 反向投影：Grant.subscription_id 已回填；Grant 能力仍是权威（Subscription 未携带能力）。
  const linked = (await pool.query('SELECT subscription_id FROM market_grant WHERE grant_id=$1', [submitBody.grantId])).rows[0];
  assert.equal(linked.subscription_id, sub.subscriptionId);

  // 审计与 outbox：申请/提交/订阅事件均落库（同一事务写入）。
  // outbox_events 无 tenant_id 列（v31 结构）：用 aggregate_id 前缀区分本用例的对象。
  const events = await pool.query(
    "SELECT event_type FROM outbox_events WHERE event_type LIKE 'market.application.%' OR event_type LIKE 'market.subscription.%'",
  );
  const types = events.rows.map((row) => row.event_type);
  assert.ok(types.includes('market.application.draft-created.v1'), types.join(','));
  assert.ok(types.includes('market.application.submitted.v1'), types.join(','));
  assert.ok(types.includes('market.application.converted.v1'), types.join(','));
  assert.ok(types.includes('market.subscription.created.v1'), types.join(','));
});

test('MK-03：申请 revision 外能力 → 409 APPLICATION_CAPABILITY_INVALID 且不创建 Grant', async () => {
  const before = await pool.query('SELECT count(*)::int AS n FROM market_grant WHERE tenant_id=$1', [TENANT]);
  const response = await createApplication({}, {
    requestedCapabilities: { skills: ['skill.not-in-manifest@9.9.9'] },
  });
  assert.equal(response.statusCode, 409, response.body);
  const body = response.json();
  assert.equal(body.error.code, 'APPLICATION_CAPABILITY_INVALID');
  assert.equal(body.error.details.grantCode, 'GRANT_CAPABILITY_NOT_IN_REVISION');
  const after = await pool.query('SELECT count(*)::int AS n FROM market_grant WHERE tenant_id=$1', [TENANT]);
  assert.equal(after.rows[0].n, before.rows[0].n);
});

test('MK-08：跨租户申请不泄露存在性（成员可访问的其它租户 → 404；非成员 → 403）', async () => {
  const created = await createApplication();
  assert.equal(created.statusCode, 201, created.body);
  const { applicationId } = created.json();

  // 调用方同时是 tenant-b 成员：默认租户仍是 tenant-a → 200；显式查 tenant-b → 404（不泄露存在性）。
  const memberOfBoth = await getApplication(applicationId, headers({ 'x-tenants': `${TENANT},${OTHER_TENANT}` }));
  assert.equal(memberOfBoth.statusCode, 200, memberOfBoth.body);

  const asOtherTenant = await inject({
    method: 'GET',
    url: `/api/v1/market/applications/${applicationId}?tenantId=${OTHER_TENANT}`,
    headers: headers({ 'x-tenants': `${TENANT},${OTHER_TENANT}` }),
  });
  assert.equal(asOtherTenant.statusCode, 404, asOtherTenant.body);
  assert.equal(asOtherTenant.json().error.code, 'APPLICATION_NOT_FOUND');

  // 非成员租户直接 403 AUTHZ_DENIED。
  const notMember = await inject({
    method: 'GET',
    url: `/api/v1/market/applications/${applicationId}?tenantId=${OTHER_TENANT}`,
    headers: headers(),
  });
  assert.equal(notMember.statusCode, 403, notMember.body);
  assert.equal(notMember.json().error.code, 'AUTHZ_DENIED');

  // 跨租户申请写入：tenant-b 里没有该 Listing → 404 LISTING_NOT_FOUND（不泄露 tenant-a 的 Listing 存在性）。
  const crossCreate = await inject({
    method: 'POST',
    url: '/api/v1/market/applications',
    headers: { ...headers({ 'x-tenants': `${TENANT},${OTHER_TENANT}` }), 'idempotency-key': newKey('appl-x') },
    payload: applicationBody({ tenantId: OTHER_TENANT }),
  });
  assert.equal(crossCreate.statusCode, 404, crossCreate.body);
  assert.equal(crossCreate.json().error.code, 'LISTING_NOT_FOUND');
});

test('APPLICATION_ALREADY_GRANTED：同一主体同一 revision 已有 ACTIVE Grant 时拒绝重复申请（extend=true 例外）', async () => {
  const chain = await fullChain();
  const duplicate = await createApplication();
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  assert.equal(duplicate.json().error.code, 'APPLICATION_ALREADY_GRANTED');
  assert.equal(duplicate.json().error.details.grantId, chain.grantId);

  const extended = await createApplication({}, { extend: true });
  assert.equal(extended.statusCode, 201, extended.body);
  assert.equal(extended.json().status, 'DRAFT');
});

test('申请撤回：Application WITHDRAWN + Grant REJECTED + SEC 审批 STALE（不可再激活）', async () => {
  const created = await createApplication();
  const { applicationId } = created.json();
  const submitted = await submitApplication(applicationId);
  assert.equal(submitted.statusCode, 202, submitted.body);
  const { grantId, approvalId } = submitted.json();

  const withdrawn = await withdrawApplication(applicationId, '需求变更，撤回申请');
  assert.equal(withdrawn.statusCode, 200, withdrawn.body);
  assert.equal(withdrawn.json().status, 'WITHDRAWN');
  assert.equal(withdrawn.json().effectiveStatus, 'WITHDRAWN');
  assert.ok(withdrawn.json().withdrawnAt);

  const grant = (await pool.query('SELECT status FROM market_grant WHERE grant_id=$1', [grantId])).rows[0];
  assert.equal(grant.status, 'REJECTED');
  const approval = (await pool.query('SELECT status FROM approvals WHERE id=$1', [approvalId])).rows[0];
  assert.equal(approval.status, 'STALE');

  // 撤回后不可激活：Grant 已 REJECTED，activate 幂等返回 REJECTED（不会变成 ACTIVE）。
  const activated = await activate(grantId);
  assert.equal(activated.statusCode, 200, activated.body);
  assert.equal(activated.json().status, 'REJECTED');
  assert.equal(activated.json().effectiveStatus, 'REJECTED');
  const again = await withdrawApplication(applicationId, '再次撤回');
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.headers['idempotent-replay'], 'true');
});

test('审批 REJECTED：Application 读模型派发为 REJECTED，投影补偿幂等', async () => {
  const created = await createApplication();
  const { applicationId } = created.json();
  const submitted = await submitApplication(applicationId);
  const { grantId, approvalId, payloadHash } = submitted.json();
  await reject(approvalId, payloadHash, '能力范围过大，驳回');

  const derived = await getApplication(applicationId);
  assert.equal(derived.statusCode, 200, derived.body);
  assert.equal(derived.json().status, 'SUBMITTED');
  assert.equal(derived.json().effectiveStatus, 'REJECTED');
  assert.equal(derived.json().approval.status, 'REJECTED');

  const projected = await inject({
    method: 'POST',
    url: `/api/v1/market/applications/${applicationId}/project`,
    headers: { ...managerHeaders(), 'x-actions': MANAGER_ACTIONS },
    payload: {},
  });
  assert.equal(projected.statusCode, 200, projected.body);
  assert.equal(projected.json().changed, true);
  assert.equal(projected.json().status, 'REJECTED');
  assert.equal(projected.json().application.status, 'REJECTED');

  const again = await inject({
    method: 'POST',
    url: `/api/v1/market/applications/${applicationId}/project`,
    headers: { ...managerHeaders(), 'x-actions': MANAGER_ACTIONS },
    payload: {},
  });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json().changed, false);
  void grantId;
});

test('提交幂等（K2）：同 key 重放返回同一审批，换 key 再提交 → 409', async () => {
  const created = await createApplication();
  const { applicationId } = created.json();
  const key = newKey('appl-submit');
  const first = await submitApplication(applicationId, {}, key);
  assert.equal(first.statusCode, 202, first.body);
  const replay = await submitApplication(applicationId, {}, key);
  assert.equal(replay.statusCode, 202, replay.body);
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.equal(replay.json().approvalId, first.json().approvalId);
  const conflict = await submitApplication(applicationId);
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json().error.code, 'APPLICATION_STATE_INVALID');
});

test('申请人岗位缺失/非 ACTIVE → 403 APPLICATION_APPLICANT_INVALID；个人申请被拒（P1 只发组织岗位 Grant）', async () => {
  const unknownPosition = await createApplication({}, {
    applicant: { type: 'ORG_POSITION', orgPositionIds: ['pos.not-projected'] },
  });
  assert.equal(unknownPosition.statusCode, 403, unknownPosition.body);
  assert.equal(unknownPosition.json().error.code, 'APPLICATION_APPLICANT_INVALID');

  const personal = await createApplication({}, {
    applicant: { type: 'USER', id: 'u.someone' },
  });
  assert.equal(personal.statusCode, 403, personal.body);
  assert.equal(personal.json().error.code, 'APPLICATION_APPLICANT_INVALID');
  assert.equal(personal.json().error.details.reason, 'P1_APPLICANT_TYPE_ORG_POSITION_ONLY');
});

test('写入开关：MARKET_APPLICATION_ENABLED=false → 403 FEATURE_DISABLED（读仍可用）', async () => {
  process.env.MARKET_APPLICATION_ENABLED = 'false';
  try {
    const blocked = await createApplication();
    assert.equal(blocked.statusCode, 403, blocked.body);
    assert.equal(blocked.json().error.code, 'FEATURE_DISABLED');
    const list = await inject({ method: 'GET', url: '/api/v1/market/applications', headers: applicantHeaders() });
    assert.equal(list.statusCode, 200, list.body);
  } finally {
    delete process.env.MARKET_APPLICATION_ENABLED;
  }
});

// G-F2：Application 提交在同事务内 createGrantInTx + submitGrantInTx，必须与 Grant 写 API 同口径 fail-closed。
// 关窗态（UNSET/空/非法/显式 false）→ 403 FEATURE_DISABLED 且不产生 Grant；显式 true → 进入既有校验与写入。
test('G-F2：Application 提交受 Grant gate 约束（缺失/关闭 403；显式开启进入既有校验；草稿创建不受影响）', async () => {
  const created = await createApplication();
  assert.equal(created.statusCode, 201, created.body);
  const { applicationId } = created.json();
  const previous = process.env.MARKET_GRANT_ENABLED;

  try {
    // 缺失（UNSET）：Gate 默认关闭；Application 草稿（不写 Grant）仍可创建。
    delete process.env.MARKET_GRANT_ENABLED;
    assert.equal(isMarketGrantEnabled(), false);
    const draftWhileClosed = await createApplication();
    assert.equal(draftWhileClosed.statusCode, 201, draftWhileClosed.body);

    const submittedMissingEnv = await submitApplication(applicationId);
    assert.equal(submittedMissingEnv.statusCode, 403, submittedMissingEnv.body);
    assert.equal(submittedMissingEnv.json().error.code, 'FEATURE_DISABLED');
    assert.equal(submittedMissingEnv.json().error.details.gate, 'market.grant.enabled');
    assert.equal(submittedMissingEnv.json().error.details.operation, 'market.application.submit');

    // 路由层同样先于 Idempotency-Key / 鉴权校验：缺 key、缺 action 也是 403 FEATURE_DISABLED（不会先 400/403 AUTHZ_DENIED）。
    const noKeyWhileClosed = await inject({
      method: 'POST',
      url: `/api/v1/market/applications/${applicationId}/submit`,
      headers: applicantHeaders(),
      payload: {},
    });
    assert.equal(noKeyWhileClosed.statusCode, 403, noKeyWhileClosed.body);
    assert.equal(noKeyWhileClosed.json().error.code, 'FEATURE_DISABLED');
    const noActionWhileClosed = await inject({
      method: 'POST',
      url: `/api/v1/market/applications/${applicationId}/submit`,
      headers: headers({ 'x-actions': '', 'idempotency-key': newKey('appl-submit-gate') }),
      payload: {},
    });
    assert.equal(noActionWhileClosed.statusCode, 403, noActionWhileClosed.body);
    assert.equal(noActionWhileClosed.json().error.code, 'FEATURE_DISABLED');

    // 不产生任何 Grant / SEC 审批，Application 仍是 DRAFT（失败整体不落库）。
    const grantsAfterClosed = await pool.query('SELECT count(*)::int AS n FROM market_grant WHERE tenant_id=$1', [TENANT]);
    assert.equal(grantsAfterClosed.rows[0].n, 0);
    const approvalsAfterClosed = await pool.query("SELECT count(*)::int AS n FROM approvals WHERE approval_type='market-agent-grant'");
    assert.equal(approvalsAfterClosed.rows[0].n, 0);
    const stillDraft = await getApplication(applicationId);
    assert.equal(stillDraft.json().status, 'DRAFT');

    // 空串 / 非法值 / 显式 false：与 UNSET 同一出口（isMarketGrantEnabled 同口径，不因拼写错误意外开启）。
    for (const value of ['', 'garbage', 'false', '0']) {
      process.env.MARKET_GRANT_ENABLED = value;
      assert.equal(isMarketGrantEnabled(), false, `env=${JSON.stringify(value)}`);
      const blocked = await submitApplication(applicationId);
      assert.equal(blocked.statusCode, 403, `env=${JSON.stringify(value)}: ${blocked.body}`);
      assert.equal(blocked.json().error.code, 'FEATURE_DISABLED', `env=${JSON.stringify(value)}`);
    }
    const grantsAfterAllClosed = await pool.query('SELECT count(*)::int AS n FROM market_grant WHERE tenant_id=$1', [TENANT]);
    assert.equal(grantsAfterAllClosed.rows[0].n, 0);

    // 显式开启：放行到既有提交校验（缺 Idempotency-Key → 400，证明已越过 gate 而非被 403 拦截）。
    process.env.MARKET_GRANT_ENABLED = 'true';
    assert.equal(isMarketGrantEnabled(), true);
    const missingKey = await inject({
      method: 'POST',
      url: `/api/v1/market/applications/${applicationId}/submit`,
      headers: applicantHeaders(),
      payload: {},
    });
    assert.equal(missingKey.statusCode, 400, missingKey.body);
    assert.equal(missingKey.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');

    // 合法提交：既有行为不变（202 + Grant PENDING_APPROVAL + SEC 审批）。
    const submitted = await submitApplication(applicationId);
    assert.equal(submitted.statusCode, 202, submitted.body);
    assert.equal(submitted.json().status, 'SUBMITTED');
    assert.equal(submitted.json().grant.status, 'PENDING_APPROVAL');
    const grantsAfterOpen = await pool.query('SELECT count(*)::int AS n FROM market_grant WHERE tenant_id=$1', [TENANT]);
    assert.equal(grantsAfterOpen.rows[0].n, 1);
    const approvalsAfterOpen = await pool.query("SELECT count(*)::int AS n FROM approvals WHERE approval_type='market-agent-grant'");
    assert.equal(approvalsAfterOpen.rows[0].n, 1);
  } finally {
    if (previous === undefined) delete process.env.MARKET_GRANT_ENABLED;
    else process.env.MARKET_GRANT_ENABLED = previous;
  }
});
