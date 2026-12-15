// P1-6：MKT Subscription 状态机 + Session 检查点（S2）E2 测试 —— 真实 PostgreSQL + 真实 Fastify HTTP。
//
// 覆盖（docs/contracts/phase2-p1-mkt-sec-run.md §2.5/§2.6/§5/§8）：
//   MK-04 Subscription 基于 ACTIVE Grant 创建 → ACTIVE；Grant 撤销 → Subscription REVOKED；
//   MK-05 market.subscription.required=false 时不查订阅（P0 回归不变），true 时无订阅 → SESSION_SUBSCRIPTION_REQUIRED；
//   过期订阅（读路径派生 EXPIRED）→ SESSION_SUBSCRIPTION_INACTIVE；SUSPENDED/CANCELLED → SESSION_SUBSCRIPTION_INACTIVE；
//   Grant 缺失/过期/撤销 → 能力不生效（GRANT_NOT_FOUND / GRANT_EXPIRED / GRANT_REVOKED，先于 Subscription 判定）；
//   MK-09 AssetPermission 被撤销/不存在都不改变运行判定（ASSET 与 MKT/PDP 互不替代）；
//   跨租户订阅 → 403/404 且不泄露存在性；Listing 下架 → SUBSCRIPTION_GRANT_MISMATCH。
//
// 运行（在 governance/）：
//   & "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-subscription.test.mjs
// 数据目录按 pid 唯一；可选 TEST_PG_PORT_P1_MKT_SUBSCRIPTION 指定端口。
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerSecApprovals } from '../src/sec-approvals.ts';
import { registerGrantApi } from '../src/market/grant-api.ts';
import { registerApplicationApi } from '../src/market/application-api.ts';
import { registerSubscriptionApi } from '../src/market/subscription-api.ts';
import { createSession } from '../src/delivery/session-store.ts';
import {
  effectiveSubscriptionStatus,
  evaluateSubscriptionGate,
  isSubscriptionRequired,
} from '../src/market/subscription.ts';

const USER = 'mfg';
const PASS = 'mfg';
const DB = 'mfg_p1_mkt_subscription_test';
const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';
const D = (c) => `sha256:${c.repeat(64)}`;

const MANAGER = 'u.manager';
const MANAGER_ACTIONS = 'mkt.grant.request,mkt.grant.read,mkt.grant.manage,mkt.grant.revoke';

const LISTING_ID = 'lst_p1_mkt_sub_001';
const REVISION_NO = 'lrev_002';
const REVISION_DIGEST = D('1');
const POSITION_ID = 'pos.quality.analyst';
const RELEASE_ID = 'rel_sub_001';

const capabilityManifest = {
  skills: [{ skillId: 'skill.quality.anomaly-analysis', version: '1.4.0', contentDigest: D('b') }],
  tools: [{ toolId: 'tool.mes.read_workorder', version: '2.1.0', schemaDigest: D('c'), executionMode: 'GATEWAY' }],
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
    'x-principal': MANAGER,
    'x-roles': '',
    'x-tenants': TENANT,
    'x-actions': MANAGER_ACTIONS,
    ...overrides,
  };
}
const managerHeaders = (overrides = {}) => headers(overrides);
const inject = (options) => app.inject(options);

// ============================ fixtures ============================

/** 直接落库一条 ACTIVE Grant（Grant 自身状态机由 market-grant.test.mjs 覆盖，本文件聚焦订阅与检查点）。 */
async function seedActiveGrant(overrides = {}) {
  const grantId = overrides.grantId ?? `agr.sub.${Date.now().toString(36)}${randomUUID().replace(/-/g, '').slice(0, 8)}`;
  const expiresAt = overrides.expiresAt ?? null;
  await pool.query(
    `INSERT INTO market_grant (
       grant_id, tenant_id, status, subject_type, subject_json, subject_digest,
       listing_id, listing_status_at_grant, revision_no, revision_digest,
       role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
       allowed_capabilities, capability_digest, environment_constraints,
       effective_at, expires_at, requested_by, purpose, idempotency_key, create_request_digest,
       approval_id, approval_payload_hash, revocation_epoch
     ) VALUES (
       $1,$2,'ACTIVE','ORG_POSITION',$3::jsonb,$4,
       $5,'PUBLISHED',$6,$7,
       'rpkg_001',$8,$9,$10,'evr_001',$11,
       $12::jsonb,$13,$14::jsonb,
       now(),$15,$16::jsonb,'订阅检查点用例',$17,$18,
       $20,$19,0
     )`,
    [
      grantId, TENANT,
      JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POSITION_ID], orgPositionSource: 'MKT_PROJECTION', orgPositionDigest: D('3') }),
      D('3'), LISTING_ID, REVISION_NO, REVISION_DIGEST,
      D('5'), RELEASE_ID, D('8'), D('7'),
      JSON.stringify(capabilityManifest), D('a'), JSON.stringify({ tenantId: TENANT, fleetTags: [], registeredResourceRequired: true, allowedResourceIds: [], requiredRuntimeVersion: null, allowedExecutionModes: ['GATEWAY'] }),
      expiresAt, JSON.stringify({ userId: MANAGER, displayName: null, orgPositionIds: [POSITION_ID] }),
      `grant-seed-${grantId}`, D('b'), D('c'),
      // market_grant_approval_uq：每条 Grant 的 approval_id 必须唯一（测试夹具里用 grant 派生值）。
      `apr.seed.${grantId}`,
    ],
  );
  return grantId;
}

async function seedApplication(grantId, overrides = {}) {
  const applicationId = overrides.applicationId ?? `appl.sub.${Date.now().toString(36)}${randomUUID().replace(/-/g, '').slice(0, 8)}`;
  await pool.query(
    `INSERT INTO market_application (
       application_id, tenant_id, status, listing_id, revision_no, revision_digest,
       applicant_json, applicant_digest, requested_capabilities, capability_digest, environment_constraints,
       purpose, grant_id, approval_id, requested_by, idempotency_key, create_request_digest, submitted_at
     ) VALUES (
       $1,$2,'SUBMITTED',$3,$4,$5,
       $6::jsonb,$7,$8::jsonb,$9,$10::jsonb,
       '订阅转换用例',$11,$15,$12::jsonb,$13,$14,now()
     )`,
    [
      applicationId, TENANT, LISTING_ID, REVISION_NO, REVISION_DIGEST,
      JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POSITION_ID] }), D('3'),
      JSON.stringify(capabilityManifest), D('a'),
      JSON.stringify({ tenantId: TENANT, fleetTags: [], registeredResourceRequired: true, allowedResourceIds: [], requiredRuntimeVersion: null, allowedExecutionModes: ['GATEWAY'] }),
      grantId, JSON.stringify({ userId: MANAGER, displayName: null }),
      `appl-seed-${applicationId}`, D('d'),
      `apr.seed.${applicationId}`,
    ],
  );
  return applicationId;
}

async function createSubscription(grantId, extra = {}, headerOverrides = {}) {
  return inject({
    method: 'POST',
    url: '/api/v1/market/subscriptions',
    headers: { ...managerHeaders(headerOverrides), 'idempotency-key': extra.idempotencyKey ?? newKey('sub') },
    payload: { grantId, ...extra },
  });
}

async function activeSubscription(grantId, extra = {}) {
  const response = await createSubscription(grantId, extra);
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

/** 直接调用领域层 createSession（跳过 HTTP 资源门禁），用于验证 S2 检查点与 Grant 检查顺序。 */
async function tryCreateSession(grantId, envOverrides = {}) {
  process.env.MARKET_SUBSCRIPTION_REQUIRED = envOverrides.required ?? 'false';
  if (envOverrides.tenants) process.env.MARKET_SUBSCRIPTION_REQUIRED_TENANTS = envOverrides.tenants;
  else delete process.env.MARKET_SUBSCRIPTION_REQUIRED_TENANTS;
  try {
    return await createSession(pool, {
      tenantId: TENANT,
      principalUserId: MANAGER,
      orgPositionId: POSITION_ID,
      listingId: LISTING_ID,
      grantId,
      purpose: '订阅检查点',
      requestedReleaseId: null,
      dataScopeRequests: [],
      resourceId: 'dshres.tenant-a.node-01.dsh-01',
      idempotencyKey: newKey('sess'),
      requestDigest: D('e'),
      env: process.env,
    });
  } finally {
    delete process.env.MARKET_SUBSCRIPTION_REQUIRED;
    delete process.env.MARKET_SUBSCRIPTION_REQUIRED_TENANTS;
  }
}

/**
 * 历史行夹具：直接插入已发布 revision，不走 Listing 提交。
 * authority_reconciled 保持默认 false，不回填 true，不能当作已对账来源。
 */
async function seedListing() {
  await pool.query(
    `INSERT INTO market_listing (id, tenant_id, status, current_revision_no, current_revision_digest, publisher_id, title, cas_version)
     VALUES ($1,$2,'PUBLISHED',$3,$4,'u.publisher','质量异常分析能力包',1)`,
    [LISTING_ID, TENANT, REVISION_NO, REVISION_DIGEST],
  );
  await pool.query(
    `INSERT INTO market_listing_revision (
       id, listing_id, tenant_id, revision_no, revision_digest, cas_version, status,
       title, summary, source_frozen, dependencies_closed, evaluation_status,
       role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
       capability_manifest, data_scopes
     ) VALUES ($1,$2,$3,$4,$5,1,'SUBMITTED','质量异常分析能力包','条目',true,true,'PASSED',
       'rpkg_001',$6,$7,$8,'evr_001',$9,$10::jsonb,$11::jsonb)`,
    [
      'lrr_p1_mkt_sub_01', LISTING_ID, TENANT, REVISION_NO, REVISION_DIGEST,
      D('5'), RELEASE_ID, D('8'), D('7'), JSON.stringify(capabilityManifest), JSON.stringify(['QMS-READ']),
    ],
  );
  await pool.query(
    `INSERT INTO market_org_position_projection (position_id, tenant_id, status, display_name, position_version, position_digest, source)
     VALUES ($1,$2,'ACTIVE','质量分析岗','2026-11-01',$3,'SEC')`,
    [POSITION_ID, TENANT, D('3')],
  );
}

// ============================ lifecycle ============================

async function freePort() {
  if (process.env.TEST_PG_PORT_P1_MKT_SUBSCRIPTION) return Number(process.env.TEST_PG_PORT_P1_MKT_SUBSCRIPTION);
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
  port = await freePort();
  dataDir = `.pgdata-test-p1-mkt-sub-${process.pid}-${randomUUID().slice(0, 8)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  await client.end();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const list = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    const tenants = list(req.headers['x-tenants'] ?? TENANT);
    req.auth = {
      userId: String(req.headers['x-principal'] ?? MANAGER),
      roles: list(req.headers['x-roles']),
      tenantIds: tenants,
      defaultTenantId: tenants[0] ?? TENANT,
      actions: list(req.headers['x-actions']),
      permissions: [],
    };
  });
  registerSecApprovals(app, pool);
  // task-94：与生产装配（`buildGovernanceApp`）一致，各模块显式注册（Grant 不再链式挂载生命周期路由）。
  registerGrantApi(app, pool);
  registerApplicationApi(app, pool);
  registerSubscriptionApi(app, pool);
  await app.ready();
  await seedListing();
});

after(async () => {
  await app?.close();
  await pool?.end();
  await epg?.stop();
});

beforeEach(async () => {
  await pool.query(
    `TRUNCATE market_application, market_subscription, market_grant,
              approvals, approval_decisions, approval_nonce,
              outbox_events, authz_log, authorization_decisions,
              market_session, market_session_manifest, market_lease, market_ready_evidence,
              asset_permission, asset_definition
     CASCADE`,
  );
  await pool.query("UPDATE market_listing SET status='PUBLISHED', current_revision_no=$2, current_revision_digest=$3 WHERE id=$1", [
    LISTING_ID, REVISION_NO, REVISION_DIGEST,
  ]);
});

// ============================ 纯函数 / 开关 ============================

test('effectiveSubscriptionStatus：窗口过期即派生 EXPIRED；isSubscriptionRequired 默认 false 且支持按租户收窄', () => {
  const now = new Date('2026-11-25T00:00:00.000Z');
  assert.equal(effectiveSubscriptionStatus({ status: 'ACTIVE', expires_at: '2026-11-24T00:00:00.000Z' }, now), 'EXPIRED');
  assert.equal(effectiveSubscriptionStatus({ status: 'ACTIVE', expires_at: '2026-11-26T00:00:00.000Z' }, now), 'ACTIVE');
  assert.equal(effectiveSubscriptionStatus({ status: 'ACTIVE', expires_at: null }, now), 'ACTIVE');
  assert.equal(effectiveSubscriptionStatus({ status: 'CANCELLED', expires_at: '2026-11-24T00:00:00.000Z' }, now), 'CANCELLED');
  assert.equal(isSubscriptionRequired(TENANT, {}), false);
  assert.equal(isSubscriptionRequired(TENANT, { MARKET_SUBSCRIPTION_REQUIRED: '1' }), true);
  assert.equal(isSubscriptionRequired(TENANT, { MARKET_SUBSCRIPTION_REQUIRED: 'true', MARKET_SUBSCRIPTION_REQUIRED_TENANTS: 'tenant-z' }), false);
});

// ============================ 创建 ============================

test('MK-04：基于 ACTIVE Grant 创建订阅 → ACTIVE；Application APPROVED→CONVERTED；Grant.subscription_id 回填', async () => {
  const grantId = await seedActiveGrant();
  const applicationId = await seedApplication(grantId);
  const response = await createSubscription(grantId, { applicationId });
  assert.equal(response.statusCode, 201, response.body);
  const sub = response.json();
  assert.match(sub.subscriptionId, /^sub\.[a-z0-9]+$/);
  assert.equal(sub.status, 'ACTIVE');
  assert.equal(sub.effectiveStatus, 'ACTIVE');
  assert.equal(sub.grant.grantId, grantId);
  assert.equal(sub.grant.effectiveStatus, 'ACTIVE');
  assert.equal(sub.applicationId, applicationId);
  assert.equal(sub.capabilitiesBearing, false, 'Subscription 不携带能力');
  assert.equal(sub.autoRenew, false, 'P1 固定 false（无计费/续费）');
  assert.equal(sub.subject.subjectDigest, D('3'));

  const application = (await pool.query('SELECT status, subscription_id FROM market_application WHERE application_id=$1', [applicationId])).rows[0];
  assert.equal(application.status, 'CONVERTED');
  assert.equal(application.subscription_id, sub.subscriptionId);
  const grant = (await pool.query('SELECT subscription_id FROM market_grant WHERE grant_id=$1', [grantId])).rows[0];
  assert.equal(grant.subscription_id, sub.subscriptionId);
});

test('非 ACTIVE / 不存在的 Grant 不能订阅（SUBSCRIPTION_GRANT_NOT_ACTIVE）；重复 ACTIVE 订阅被拒', async () => {
  const grantId = await seedActiveGrant();
  await pool.query("UPDATE market_grant SET status='PENDING_APPROVAL' WHERE grant_id=$1", [grantId]);
  const pending = await createSubscription(grantId);
  assert.equal(pending.statusCode, 409, pending.body);
  assert.equal(pending.json().error.code, 'SUBSCRIPTION_GRANT_NOT_ACTIVE');

  const missing = await createSubscription('agr.does.not.exist');
  assert.equal(missing.statusCode, 404, missing.body);

  await pool.query("UPDATE market_grant SET status='ACTIVE' WHERE grant_id=$1", [grantId]);
  const first = await activeSubscription(grantId);
  assert.equal(first.status, 'ACTIVE');
  const duplicate = await createSubscription(grantId);
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  assert.equal(duplicate.json().error.code, 'SUBSCRIPTION_STATE_INVALID');
  assert.equal(duplicate.json().error.details.reason, 'ALREADY_ACTIVE');
});

test('窗口校验：expiresAt 已过 → 403 SUBSCRIPTION_EXPIRED；effectiveAt 在未来 → PENDING', async () => {
  const grantId = await seedActiveGrant();
  const past = await createSubscription(grantId, { expiresAt: new Date(Date.now() - 60_000).toISOString() });
  assert.equal(past.statusCode, 403, past.body);
  assert.equal(past.json().error.code, 'SUBSCRIPTION_EXPIRED');

  const future = await createSubscription(grantId, {
    effectiveAt: new Date(Date.now() + 3_600_000).toISOString(),
    expiresAt: new Date(Date.now() + 7_200_000).toISOString(),
  });
  assert.equal(future.statusCode, 201, future.body);
  assert.equal(future.json().status, 'PENDING');
  assert.equal(future.json().effectiveStatus, 'PENDING');
});

test('创建的幂等：同 Idempotency-Key 重放返回同一订阅；同 key 异载荷 → 409 IDEMPOTENT_CONFLICT', async () => {
  const grantId = await seedActiveGrant();
  const key = newKey('sub-idem');
  const first = await createSubscription(grantId, { idempotencyKey: key });
  assert.equal(first.statusCode, 201, first.body);
  const replay = await createSubscription(grantId, { idempotencyKey: key });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.equal(replay.json().subscriptionId, first.json().subscriptionId);

  const otherGrant = await seedActiveGrant();
  const conflict = await createSubscription(otherGrant, { idempotencyKey: key });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json().error.code, 'IDEMPOTENT_CONFLICT');
});

test('MK-08：跨租户订阅不泄露存在性（其它租户成员 → 404；非成员写入 → 403）', async () => {
  const grantId = await seedActiveGrant();
  const sub = await activeSubscription(grantId);
  const asOtherTenant = await inject({
    method: 'GET',
    url: `/api/v1/market/subscriptions/${sub.subscriptionId}?tenantId=${OTHER_TENANT}`,
    headers: managerHeaders({ 'x-tenants': `${TENANT},${OTHER_TENANT}` }),
  });
  assert.equal(asOtherTenant.statusCode, 404, asOtherTenant.body);
  assert.equal(asOtherTenant.json().error.code, 'SUBSCRIPTION_NOT_FOUND');

  const notMember = await inject({
    method: 'GET',
    url: `/api/v1/market/subscriptions/${sub.subscriptionId}?tenantId=${OTHER_TENANT}`,
    headers: managerHeaders(),
  });
  assert.equal(notMember.statusCode, 403, notMember.body);

  const crossWrite = await createSubscription(grantId, { tenantId: OTHER_TENANT }, { 'x-tenants': `${TENANT},${OTHER_TENANT}` });
  assert.equal(crossWrite.statusCode, 404, crossWrite.body);
});

test('Listing 下架 / revision 漂移 → 409 SUBSCRIPTION_GRANT_MISMATCH（订阅必须固定当前 PUBLISHED revision）', async () => {
  const grantId = await seedActiveGrant();
  await pool.query("UPDATE market_listing SET status='UNLISTED' WHERE id=$1", [LISTING_ID]);
  const response = await createSubscription(grantId);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(response.json().error.code, 'SUBSCRIPTION_GRANT_MISMATCH');

  await pool.query("UPDATE market_listing SET status='PUBLISHED', current_revision_digest=$2 WHERE id=$1", [LISTING_ID, D('9')]);
  const drifted = await createSubscription(grantId);
  assert.equal(drifted.statusCode, 409, drifted.body);
  assert.equal(drifted.json().error.code, 'SUBSCRIPTION_GRANT_MISMATCH');
});

// ============================ 状态机 ============================

test('状态机：ACTIVE → SUSPENDED → ACTIVE（resume 要求 Grant 仍 ACTIVE 且窗口未过）→ CANCELLED', async () => {
  const grantId = await seedActiveGrant();
  const sub = await activeSubscription(grantId);
  const path = `/api/v1/market/subscriptions/${sub.subscriptionId}`;

  const suspended = await inject({ method: 'POST', url: `${path}/suspend`, headers: managerHeaders(), payload: { reason: '临时停用复核' } });
  assert.equal(suspended.statusCode, 200, suspended.body);
  assert.equal(suspended.json().status, 'SUSPENDED');
  const suspendAgain = await inject({ method: 'POST', url: `${path}/suspend`, headers: managerHeaders(), payload: { reason: '临时停用复核' } });
  assert.equal(suspendAgain.statusCode, 200, suspendAgain.body);
  assert.equal(suspendAgain.headers['idempotent-replay'], 'true');

  const resumed = await inject({ method: 'POST', url: `${path}/resume`, headers: managerHeaders(), payload: {} });
  assert.equal(resumed.statusCode, 200, resumed.body);
  assert.equal(resumed.json().status, 'ACTIVE');

  const cancelled = await inject({ method: 'POST', url: `${path}/cancel`, headers: managerHeaders(), payload: { reason: '业务下线' } });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(cancelled.json().status, 'CANCELLED');
  assert.ok(cancelled.json().cancelledAt);

  const resumeAfterCancel = await inject({ method: 'POST', url: `${path}/resume`, headers: managerHeaders(), payload: {} });
  assert.equal(resumeAfterCancel.statusCode, 409, resumeAfterCancel.body);
  assert.equal(resumeAfterCancel.json().error.code, 'SUBSCRIPTION_STATE_INVALID');
});

test('MK-04：Grant 撤销 → Subscription REVOKED（同事务级联），且会话/租约撤销证据可查', async () => {
  const grantId = await seedActiveGrant();
  const sub = await activeSubscription(grantId);
  const revoked = await inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grantId}/revoke`,
    headers: managerHeaders(),
    payload: { reason: '岗位调整，撤销授权' },
  });
  assert.equal(revoked.statusCode, 200, revoked.body);
  assert.equal(revoked.json().status, 'REVOKED');

  const row = (await pool.query('SELECT status, revoked_at, revoke_reason FROM market_subscription WHERE subscription_id=$1', [sub.subscriptionId])).rows[0];
  assert.equal(row.status, 'REVOKED');
  assert.ok(row.revoked_at);
  assert.match(row.revoke_reason, /GRANT_REVOKED/);

  // 撤销即终止：Grant 撤销后订阅不能再作为会话门的放行依据。
  await assert.rejects(tryCreateSession(grantId, { required: 'true' }), (error) => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'GRANT_REVOKED');
    return true;
  });
});

// ============================ Session 检查点 S2 ============================

test('MK-05：required=false（默认）不查订阅，P0 会话回归不变；true 且无订阅 → 403 SESSION_SUBSCRIPTION_REQUIRED', async () => {
  const grantId = await seedActiveGrant();

  // required=false：通过 Grant/岗位检查后继续走 Release 校验（本夹具无 ReleaseManifest）。
  await assert.rejects(tryCreateSession(grantId, { required: 'false' }), (error) => {
    assert.equal(error.code, 'SES_RELEASE_NOT_AVAILABLE', `unexpected code ${error.code}`);
    return true;
  });

  // required=true + 无订阅：在 Grant 之后、Release 之前被订阅门拒绝。
  await assert.rejects(tryCreateSession(grantId, { required: 'true' }), (error) => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'SESSION_SUBSCRIPTION_REQUIRED');
    return true;
  });

  // required=true + ACTIVE 订阅：放行订阅门，继续到 Release 校验。
  await activeSubscription(grantId);
  await assert.rejects(tryCreateSession(grantId, { required: 'true' }), (error) => {
    assert.equal(error.code, 'SES_RELEASE_NOT_AVAILABLE', `unexpected code ${error.code}`);
    return true;
  });
});

test('按租户灰度：required 全局 true 但只对 tenant-z 生效时，tenant-a 仍不查订阅', async () => {
  const grantId = await seedActiveGrant();
  await assert.rejects(
    tryCreateSession(grantId, { required: 'true', tenants: 'tenant-z' }),
    (error) => {
      assert.equal(error.code, 'SES_RELEASE_NOT_AVAILABLE', `unexpected code ${error.code}`);
      return true;
    },
  );
});

test('订阅 SUSPENDED / EXPIRED（窗口派生） / CANCELLED → 403 SESSION_SUBSCRIPTION_INACTIVE', async () => {
  const grantId = await seedActiveGrant();
  const sub = await activeSubscription(grantId);
  const path = `/api/v1/market/subscriptions/${sub.subscriptionId}`;

  await inject({ method: 'POST', url: `${path}/suspend`, headers: managerHeaders(), payload: { reason: '停用' } });
  await assert.rejects(tryCreateSession(grantId, { required: 'true' }), (error) => {
    assert.equal(error.code, 'SESSION_SUBSCRIPTION_INACTIVE');
    assert.equal(error.details.status, 'SUSPENDED');
    return true;
  });
  await inject({ method: 'POST', url: `${path}/resume`, headers: managerHeaders(), payload: {} });

  // 过期：读路径实时派生 EXPIRED（不依赖扫描器），门禁按派生状态拒绝。
  // 注意 DB 约束 market_subscription_window_chk 要求 expires_at > effective_at，因此整窗后移。
  await pool.query(
    "UPDATE market_subscription SET effective_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE subscription_id=$1",
    [sub.subscriptionId],
  );
  await assert.rejects(tryCreateSession(grantId, { required: 'true' }), (error) => {
    assert.equal(error.code, 'SESSION_SUBSCRIPTION_INACTIVE');
    assert.equal(error.details.effectiveStatus, 'EXPIRED');
    return true;
  });
  const listed = await inject({ method: 'GET', url: '/api/v1/market/subscriptions?status=EXPIRED', headers: managerHeaders() });
  assert.equal(listed.statusCode, 200, listed.body);
  assert.equal(listed.json().items.length, 1);
  assert.equal(listed.json().items[0].effectiveStatus, 'EXPIRED');

  // 取消：终态，不再放行。
  await pool.query('UPDATE market_subscription SET expires_at = NULL WHERE subscription_id=$1', [sub.subscriptionId]);
  await inject({ method: 'POST', url: `${path}/cancel`, headers: managerHeaders(), payload: { reason: '取消订阅' } });
  await assert.rejects(tryCreateSession(grantId, { required: 'true' }), (error) => {
    assert.equal(error.code, 'SESSION_SUBSCRIPTION_INACTIVE');
    assert.equal(error.details.status, 'CANCELLED');
    return true;
  });
});

test('Grant 缺失 / 过期 → 能力不生效（GRANT_NOT_FOUND / GRANT_EXPIRED，先于订阅判定）', async () => {
  await assert.rejects(tryCreateSession('agr.missing.grant', { required: 'true' }), (error) => {
    assert.equal(error.code, 'GRANT_NOT_FOUND');
    return true;
  });

  const grantId = await seedActiveGrant({ expiresAt: new Date(Date.now() + 60_000).toISOString() });
  await pool.query("UPDATE market_grant SET expires_at = now() - interval '1 minute' WHERE grant_id=$1", [grantId]);
  await assert.rejects(tryCreateSession(grantId, { required: 'true' }), (error) => {
    assert.equal(error.code, 'GRANT_EXPIRED');
    return true;
  });

  // 观察：即使订阅 ACTIVE，Grant 过期也让能力不生效（Grant 是权威）。
  await assert.rejects(tryCreateSession(grantId, { required: 'false' }), (error) => {
    assert.equal(error.code, 'GRANT_EXPIRED');
    return true;
  });
});

test('MK-09：AssetPermission 不参与运行判定（有/无授权记录，订阅门与 Grant 判定完全一致）', async () => {
  const grantId = await seedActiveGrant();

  const withoutPermission = await evaluateSubscriptionGate(pool, {
    tenantId: TENANT, grantId, env: { MARKET_SUBSCRIPTION_REQUIRED: 'true' },
  });
  assert.equal(withoutPermission.allowed, false);
  assert.equal(withoutPermission.code, 'SESSION_SUBSCRIPTION_REQUIRED');

  // 写入一条 AssetPermission（ASSET 域），运行判定不应因此变化。
  await pool.query(
    "INSERT INTO asset_definition (id, kind, name, tenant_id, status) VALUES ('asset.sub.001','knowledge','测试知识资产',$1,'active')",
    [TENANT],
  );
  await pool.query(
    `INSERT INTO asset_permission (id, asset_id, tenant_id, subject_kind, subject, permission, effect, granted_by)
     VALUES ('perm.sub.001','asset.sub.001',$1,'role',$2,'VIEW','ALLOW','u.asset.owner')`,
    [TENANT, POSITION_ID],
  );
  const withPermission = await evaluateSubscriptionGate(pool, {
    tenantId: TENANT, grantId, env: { MARKET_SUBSCRIPTION_REQUIRED: 'true' },
  });
  assert.deepEqual(withPermission, withoutPermission, 'AssetPermission 不得改变订阅/Grant 运行判定');

  // 撤销 AssetPermission 同样不改变判定（ASSET 与 MKT/PDP 互不替代）。
  await pool.query("UPDATE asset_permission SET revoked_at=now(), revoked_by='u.asset.owner' WHERE id='perm.sub.001'");
  const revokedPermission = await evaluateSubscriptionGate(pool, {
    tenantId: TENANT, grantId, env: { MARKET_SUBSCRIPTION_REQUIRED: 'true' },
  });
  assert.deepEqual(revokedPermission, withoutPermission);
});

test('写入开关：MARKET_SUBSCRIPTION_ENABLED=false → 403 FEATURE_DISABLED（读仍可用）', async () => {
  const grantId = await seedActiveGrant();
  process.env.MARKET_SUBSCRIPTION_ENABLED = 'false';
  try {
    const blocked = await createSubscription(grantId);
    assert.equal(blocked.statusCode, 403, blocked.body);
    assert.equal(blocked.json().error.code, 'FEATURE_DISABLED');
    const listed = await inject({ method: 'GET', url: '/api/v1/market/subscriptions', headers: managerHeaders() });
    assert.equal(listed.statusCode, 200, listed.body);
  } finally {
    delete process.env.MARKET_SUBSCRIPTION_ENABLED;
  }
});
