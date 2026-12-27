// item 160 P11-B-HUMAN-READ 验收：human 合法读取 `GET /api/v1/market/sessions`（及 UI-A 必需的
// `GET /api/v1/market/sessions/:sessionId/manifest`），同时不扩大可见性、不回退节点 mTLS 路径。
//
// 覆盖：
//   1) registry：`mkt.session.list` / `mkt.session.manifest` 为 human + `mkt.session.read`；
//   2) human 正向：admin / tenant-admin（OBS-7 会话只读基线）→ 200；租户成员（owner）有 DB policy
//      显式 allow → 200；DTO 与 UI-A 期望一致（列表六字段 / Manifest 顶层 manifest+session+lease+serverTime）；
//   3) 负向：普通成员无 policy → 403（PDP DENY，不绕过 PDP）；跨租户 → 403/404；无成员资格 → 403；
//      未认证 → 401；负向资源（SUSPENDED/缺失/跨租户）→ 403 SHR_*；不泄露其他租户会话；
//   4) Manifest：humanRead 不触发 markSessionLoading（MANIFEST_READY 保持）；节点仍触发既有 LOADING；
//      跨租户/无成员 → 404 防枚举；无 `mkt.session.read` → 403；
//   5) 节点/服务路径回归：legacy 节点/服务列表 200（shadow 旧口径）；节点专用发现路由不变；
//      human 访问节点专用路由仍 403 NODE_IDENTITY_REQUIRED；
//   6) shadow / enforce / 无 PEP fallback 同口径（PDP 结论唯一依据）。
//
// 真实性边界：Fastify inject + 内存 DB 替身；PEP/PDP/handler/资源门禁均为生产代码，仅数据层替身；
// 不启动真实 PostgreSQL，不启用 AUTH_DISABLED，不改 `AUTHZ_PEP_MODE`/`MARKET_*`，不代表生产验收。
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';
import {
  PEP_ENFORCE_ROUTES_ENV, PEP_MODE_ENV, PEP_SHADOW_ROUTES_ENV, registerRoutePep,
} from '../src/pep.ts';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import { DECISION_CACHE_MODE_ENV } from '../src/decision-cache.ts';
import { findRouteSecurity } from '../src/route-security.ts';

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_ID = 'node.win.1';
const RES_A = 'dshres.tenant-a.node.win.1.dsh.win.1';
const RES_B = 'dshres.tenant-b.node.win.1.dsh-b';
const RES_SUSPENDED = 'dshres.tenant-a.node.win.1.dsh.suspended';
const SES_PENDING = 'ses.read.pending';
const SES_LOADING = 'ses.read.loading';
const SES_LOAD_FAILED = 'ses.read.load-failed';
const SES_READY = 'ses.read.ready';
const SES_B = 'ses.read.tenant-b';
const READ_ACTION = 'mkt.session.read';
const D = (char) => `sha256:${char.repeat(64)}`;
const LIST_KEYS = ['expiresAt', 'manifestRef', 'resourceId', 'sessionId', 'status', 'tenantId'];

const previous = {
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  PEP_MODE: process.env[PEP_MODE_ENV],
  PEP_ENFORCE_ROUTES: process.env[PEP_ENFORCE_ROUTES_ENV],
  PEP_SHADOW_ROUTES: process.env[PEP_SHADOW_ROUTES_ENV],
  CACHE_MODE: process.env[DECISION_CACHE_MODE_ENV],
};

beforeEach(() => {
  process.env.AUTH_DISABLED = 'false';
  process.env[DECISION_CACHE_MODE_ENV] = 'off';
  delete process.env[PEP_MODE_ENV];
  delete process.env[PEP_ENFORCE_ROUTES_ENV];
  delete process.env[PEP_SHADOW_ROUTES_ENV];
});
afterEach(() => {
  for (const [key, value] of [
    ['AUTH_DISABLED', previous.AUTH_DISABLED],
    [PEP_MODE_ENV, previous.PEP_MODE],
    [PEP_ENFORCE_ROUTES_ENV, previous.PEP_ENFORCE_ROUTES],
    [PEP_SHADOW_ROUTES_ENV, previous.PEP_SHADOW_ROUTES],
    [DECISION_CACHE_MODE_ENV, previous.CACHE_MODE],
  ]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

// ---------------------------------------------------------------------------------------------
// 夹具行（snake_case，对齐真实表）
// ---------------------------------------------------------------------------------------------
function resourceRow(resourceId, tenantId, overrides = {}) {
  return {
    resource_id: resourceId,
    tenant_id: tenantId,
    node_id: NODE_ID,
    runtime_instance_id: `dsh.${tenantId}`,
    registration_status: 'REGISTERED',
    tenant_binding: tenantId,
    node_public_key: 'key.test',
    certificate_fingerprint: null,
    attestation_digest: D('a'),
    attested_at: new Date(Date.now() - 3_600_000),
    attestation_expires_at: new Date(Date.now() + 3_600_000),
    attestation_version: 1,
    attestation_state: 'VALID',
    ...overrides,
  };
}

function sessionRow({ sessionId, tenantId = TENANT_A, resourceId = RES_A, tenantResourceId = tenantId, status = 'MANIFEST_READY', principal = 'u.owner' }) {
  return {
    session_id: sessionId,
    tenant_id: tenantId,
    status,
    principal_user_id: principal,
    org_position_id: 'pos.read',
    listing_id: null,
    grant_id: 'grant.read',
    release_id: 'rel.read',
    release_manifest_id: 'rm.read',
    release_manifest_digest: D('1'),
    resolved_version: {},
    runtime_requirements: {},
    resource_id: resourceId,
    resource_tenant_id: tenantResourceId,
    attestation_digest: D('2'),
    purpose: 'P11-B-HUMAN-READ fixture',
    session_manifest_id: `sm.${sessionId}`,
    manifest_digest: D('3'),
    lease_id: `lease.${sessionId}`,
    revocation_epoch: 1,
    evidence_summary: null,
    expires_at: new Date(Date.now() + 3_600_000),
    created_at: new Date(Date.now() - 60_000),
    updated_at: new Date(),
  };
}

function manifestRow(sessionId, tenantId = TENANT_A) {
  return {
    session_manifest_id: `sm.${sessionId}`,
    tenant_id: tenantId,
    session_id: sessionId,
    digest: D('3'),
    schema_version: 'eaagp.session-manifest/v1',
    status: 'ACTIVE',
    manifest: { contentDigest: D('3'), tenantId, sessionId, roleId: 'role.read' },
    signing_key_id: 'key.session.test',
    issued_at: new Date(Date.now() - 60_000),
  };
}

function leaseRow(sessionId, tenantId = TENANT_A) {
  return {
    lease_id: `lease.${sessionId}`,
    tenant_id: tenantId,
    session_id: sessionId,
    session_manifest_digest: D('3'),
    resource_id: RES_A,
    sequence: 1,
    nonce: 'nonce.read.test',
    status: 'ISSUED',
    lease: {
      leaseId: `lease.${sessionId}`,
      nonce: 'nonce.read.test',
      sequence: 1,
      status: 'ISSUED',
      issuedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    },
    lease_generation: 1,
  };
}

function defaultData() {
  return {
    resources: [
      resourceRow(RES_A, TENANT_A),
      resourceRow(RES_B, TENANT_B),
      resourceRow(RES_SUSPENDED, TENANT_A, { registration_status: 'SUSPENDED' }),
    ],
    sessions: [
      sessionRow({ sessionId: SES_PENDING, status: 'MANIFEST_READY' }),
      sessionRow({ sessionId: SES_LOADING, status: 'LOADING' }),
      sessionRow({ sessionId: SES_LOAD_FAILED, status: 'LOAD_FAILED' }),
      sessionRow({ sessionId: SES_READY, status: 'READY' }),
      sessionRow({ sessionId: SES_B, tenantId: TENANT_B, resourceId: RES_B, status: 'MANIFEST_READY' }),
    ],
    manifests: [
      manifestRow(SES_PENDING, TENANT_A),
      manifestRow(SES_READY, TENANT_A),
      manifestRow(SES_B, TENANT_B),
    ],
    leases: [
      leaseRow(SES_PENDING, TENANT_A),
      leaseRow(SES_READY, TENANT_A),
      leaseRow(SES_B, TENANT_B),
    ],
    policies: [],
  };
}

/** 内存 DB：只实现本组用例会触达的 SQL；授权/资源/租户判定仍在生产代码里。 */
function makePool(options = {}) {
  const data = {
    ...defaultData(),
    ...(options.resources ? { resources: options.resources } : {}),
    ...(options.sessions ? { sessions: options.sessions } : {}),
    ...(options.manifests ? { manifests: options.manifests } : {}),
    ...(options.leases ? { leases: options.leases } : {}),
    ...(options.policies ? { policies: options.policies } : {}),
  };
  const calls = [];
  const query = async (sql, args = []) => {
    calls.push({ sql, args });
    if (sql.startsWith('INSERT INTO authz_log')) return { rows: [] };
    if (sql.startsWith('INSERT INTO authorization_decisions')) return { rows: [] };
    if (sql.startsWith('INSERT INTO flt_resource_access_event')) return { rows: [] };
    if (sql.startsWith("UPDATE market_session SET status='LOADING'")) {
      const row = data.sessions.find((item) => item.session_id === args[0] && item.status === 'MANIFEST_READY');
      if (!row) return { rows: [], rowCount: 0 };
      row.status = 'LOADING';
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('to_regclass')) return { rows: [{ regclass: 'x' }] };
    if (sql.includes('FROM policy') && sql.includes('ORDER BY id')) return { rows: data.policies };
    if (sql.includes('FROM policy')) {
      const [subjects, resource, action, scope] = args;
      const matched = data.policies.filter((row) => {
        if (!Array.isArray(subjects) || !subjects.includes(row.subject)) return false;
        const pattern = `^${String(row.resource ?? '*').split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`;
        if (typeof resource !== 'string' || !new RegExp(pattern).test(resource)) return false;
        if (row.action !== '*' && row.action !== action) return false;
        const dataScope = row.data_scope;
        return dataScope === null || dataScope === undefined || dataScope === '*' || dataScope === scope;
      });
      return { rows: matched.map((row, index) => ({ id: row.id ?? index + 1, effect: row.effect, data_scope: row.data_scope ?? null })) };
    }
    if (sql.includes('FROM flt_dsh_resource')) {
      return { rows: data.resources.filter((row) => row.resource_id === args[0]) };
    }
    if (sql.includes('FROM market_grant')) {
      return { rows: [] };
    }
    if (sql.includes('FROM market_session_manifest')) {
      const rows = data.manifests.filter((row) => row.session_id === args[0] && row.status === 'ACTIVE');
      return { rows };
    }
    if (sql.includes('FROM market_lease')) {
      return { rows: data.leases.filter((row) => row.session_id === args[0] && row.session_manifest_digest === args[1]) };
    }
    if (sql.includes('FROM market_session') && sql.includes('WHERE tenant_id=$1 AND resource_id=$2')) {
      const [tenantId, resourceId, statuses, now, limit] = args;
      const rows = data.sessions.filter((row) => row.tenant_id === tenantId && row.resource_id === resourceId
        && (Array.isArray(statuses) ? statuses.includes(row.status) : true)
        && (!row.expires_at || new Date(row.expires_at).getTime() > new Date(now).getTime()));
      return { rows: rows.slice(0, Number(limit ?? 50)) };
    }
    if (sql.includes('FROM market_session')) {
      return { rows: data.sessions.filter((row) => row.session_id === args[0]) };
    }
    throw new Error(`unexpected query: ${sql}`);
  };
  return { calls, data, query, connect: async () => ({ query, release: () => {} }) };
}

// ---------------------------------------------------------------------------------------------
// 身份 / 请求辅助
// ---------------------------------------------------------------------------------------------
const ADMIN_A = { userId: 'u.admin.a', roles: ['admin'], tenantIds: [TENANT_A], defaultTenantId: TENANT_A };
const TENANT_ADMIN_A = { userId: 'u.tadmin.a', roles: ['tenant-admin'], tenantIds: [TENANT_A], defaultTenantId: TENANT_A };
const OWNER_A = { userId: 'u.owner', roles: ['operator'], tenantIds: [TENANT_A], defaultTenantId: TENANT_A };
const ADMIN_B = { userId: 'u.admin.b', roles: ['admin'], tenantIds: [TENANT_B], defaultTenantId: TENANT_B };
const ADMIN_NO_TENANT = { userId: 'u.admin.none', roles: ['admin'], tenantIds: [] };
const NODE_A = { nodeId: NODE_ID, tenantId: TENANT_A, fingerprint: 'fp.node.win.1' };
const SERVICE_A = { serviceId: 'flt', serviceTenantId: TENANT_A };

/** 租户成员（owner）的 DB policy 显式 allow（列表 `market:*` + Manifest `market-session:*`）。 */
const ownerPolicies = () => [
  { id: 71, subject: 'operator', resource: 'market:*', action: READ_ACTION, data_scope: null, effect: 'allow' },
  { id: 72, subject: 'operator', resource: 'market-session:*', action: READ_ACTION, data_scope: null, effect: 'allow' },
];
const nodePolicies = () => [
  { id: 73, subject: NODE_ID, resource: 'market-session:*', action: READ_ACTION, data_scope: null, effect: 'allow' },
];

async function newApp(pool, options = {}) {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const nodeId = req.headers['x-node'];
    if (typeof nodeId === 'string' && nodeId) {
      req.auth = {
        nodeId,
        tenantId: typeof req.headers['x-tenant'] === 'string' ? req.headers['x-tenant'] : undefined,
        fingerprint: String(req.headers['x-fingerprint'] ?? 'fp.node.win.1'),
      };
      return;
    }
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
    else req.auth = {};
  });
  // 与 index.ts 的挂载顺序一致：PEP 必须在路由注册之前。
  if (options.withPep !== false) registerRoutePep(app, pool);
  registerDeliverySessions(app, pool);
  await app.ready();
  return app;
}

async function inject(app, url, auth, method = 'GET') {
  const headers = {};
  if (auth && auth.nodeId) {
    headers['x-node'] = auth.nodeId;
    if (auth.tenantId !== undefined && auth.tenantId !== null) headers['x-tenant'] = auth.tenantId;
    headers['x-fingerprint'] = auth.fingerprint ?? 'fp.node.win.1';
  } else if (auth) {
    headers['x-test-auth'] = JSON.stringify(auth);
  }
  const response = await app.inject({ method, url, headers });
  let body = null;
  try { body = response.body ? JSON.parse(response.body) : null; } catch { body = null; }
  return { status: response.statusCode, body, text: response.body, headers: response.headers };
}

async function withApp(options, fn) {
  const pool = makePool(options);
  const app = await newApp(pool, options);
  try { return await fn(app, pool); } finally { await app.close(); }
}

async function withPepMode(mode, fn) {
  if (mode === 'enforce') {
    process.env[PEP_ENFORCE_ROUTES_ENV] = 'mkt.session.list,mkt.session.manifest';
  } else {
    delete process.env[PEP_ENFORCE_ROUTES_ENV];
  }
  process.env[PEP_MODE_ENV] = mode === 'enforce' ? 'shadow' : mode;
  try {
    return await fn();
  } finally {
    delete process.env[PEP_ENFORCE_ROUTES_ENV];
    delete process.env[PEP_MODE_ENV];
  }
}

const listUrl = (resourceId = RES_A, extra = '') => `/api/v1/market/sessions?resourceId=${encodeURIComponent(resourceId)}${extra}`;
const manifestUrl = (sessionId) => `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/manifest`;
const nodeListUrl = (resourceId = RES_A) => `/api/v1/nodes/${encodeURIComponent(NODE_ID)}/sessions?resourceId=${encodeURIComponent(resourceId)}`;
const decisionCalls = (pool) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authorization_decisions'));
const decisionEnvironment = (call) => JSON.parse(call.args[4]);
const auditCalls = (pool, allowed) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authz_log') && call.args[4] === allowed);
const accessEvents = (pool) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO flt_resource_access_event'));
const listQueries = (pool) => pool.calls.filter((call) => call.sql.includes('FROM market_session') && call.sql.includes('WHERE tenant_id=$1 AND resource_id=$2'));
const loadingUpdates = (pool) => pool.calls.filter((call) => call.sql.startsWith("UPDATE market_session SET status='LOADING'"));

function assertListKeys(item) {
  assert.deepEqual(Object.keys(item).sort(), LIST_KEYS, `UI-A 列表摘要必须是六字段: ${JSON.stringify(item)}`);
}

// ============================== registry ==============================

test('item 160 registry：list/manifest 为 human + mkt.session.read（market:* / market-session:<id>），route-guard', () => {
  const expected = [
    ['GET', '/api/v1/market/sessions', 'mkt.session.list', 'market.collection', 'caller'],
    ['GET', '/api/v1/market/sessions/:sessionId/manifest', 'mkt.session.manifest', 'market.session', 'resource'],
  ];
  for (const [method, path, id, resolver, tenantScope] of expected) {
    const entry = findRouteSecurity(method, path);
    assert.ok(entry, `missing registry entry ${method} ${path}`);
    assert.equal(entry.id, id);
    assert.equal(entry.security.principal, 'human');
    assert.equal(entry.security.caller, 'authenticated');
    assert.equal(entry.security.action, READ_ACTION);
    assert.equal(entry.security.resourceResolver, resolver);
    assert.equal(entry.security.tenantScope, tenantScope);
    assert.equal(entry.security.enforcement, 'route-guard');
    assert.ok(entry.security.pep, `${id} must name its PEP`);
  }
});

// ============================== human 正向 ==============================

test('item 160 human 正向：admin / tenant-admin 读本租户列表 200，DTO 六字段，租户隔离，PDP 决策 PERMIT/EXPLICIT_ALLOW', async () => {
  await withApp({}, async (app, pool) => {
    for (const [label, auth] of [['admin', ADMIN_A], ['tenant-admin', TENANT_ADMIN_A]]) {
      const res = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}&limit=100`), auth);
      assert.equal(res.status, 200, `${label}: ${res.text}`);
      const items = res.body.items;
      const ids = items.map((item) => item.sessionId);
      assert.ok(ids.includes(SES_PENDING), `${label} 默认待装载应含 MANIFEST_READY`);
      assert.ok(ids.includes(SES_LOADING), `${label} 默认待装载应含 LOADING`);
      assert.ok(ids.includes(SES_LOAD_FAILED), `${label} 默认待装载应含 LOAD_FAILED`);
      assert.equal(ids.includes(SES_READY), false, `${label} 默认待装载不含 READY`);
      assert.equal(ids.includes(SES_B), false, `${label} 不得出现其他租户会话`);
      assert.equal(res.body.nextCursor, null);
      for (const item of items) {
        assertListKeys(item);
        assert.equal(item.tenantId, TENANT_A);
        assert.equal(item.resourceId, RES_A);
        assert.equal(item.manifestRef, `/api/v1/market/sessions/${encodeURIComponent(item.sessionId)}/manifest`);
      }
      assert.equal(JSON.stringify(res.body).includes('assignmentId'), false, '列表 DTO 不含 assignmentId');
      assert.equal(JSON.stringify(res.body).includes('skillLoad'), false, '列表 DTO 不含 skillLoad');

      const decision = decisionCalls(pool).at(-1);
      assert.ok(decision, `${label} 必须有 PDP Decision 证据`);
      assert.equal(decision.args[1], auth.userId);
      assert.equal(decision.args[2], 'market:*', 'list resolver 资源投影');
      assert.equal(decision.args[3], READ_ACTION);
      assert.equal(decision.args[6], 'PERMIT');
      assert.equal(decision.args[7], 'EXPLICIT_ALLOW');
      assert.equal(decisionEnvironment(decision).routeId, 'mkt.session.list');
      assert.equal(decisionEnvironment(decision).pepMode, 'shadow');
    }

    // 状态筛选：UI-A `status=READY` 必须显式带；只返回 READY 摘要，且仍为六字段。
    const ready = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}&status=READY&limit=100`), ADMIN_A);
    assert.equal(ready.status, 200, ready.text);
    assert.ok(ready.body.items.some((item) => item.sessionId === SES_READY && item.status === 'READY'));
    assert.equal(ready.body.items.some((item) => item.sessionId === SES_PENDING), false);
    ready.body.items.forEach(assertListKeys);
  });
});

test('item 160 human 正向：租户成员（owner）持 DB policy 显式 allow 可读；同租户 admin 仍为基线 allow', async () => {
  await withApp({ policies: ownerPolicies() }, async (app, pool) => {
    const res = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}&status=MANIFEST_READY`), OWNER_A);
    assert.equal(res.status, 200, res.text);
    assert.ok(res.body.items.some((item) => item.sessionId === SES_PENDING && item.tenantId === TENANT_A));
    res.body.items.forEach(assertListKeys);

    const decision = decisionCalls(pool).at(-1);
    assert.equal(decision.args[1], OWNER_A.userId);
    assert.equal(decision.args[6], 'PERMIT');
    assert.equal(decision.args[7], 'EXPLICIT_ALLOW');
    assert.match(String(decisionEnvironment(decision).policyId ?? ''), /^policy:/, 'DB policy 显式 allow（非管理员基线）');
  });
});

// ============================== 负向：PDP / 租户 / 未认证 ==============================

test('item 160 负向：普通成员无 DB policy → 403 AUTHZ_DENIED（PDP DENY，不绕过 PDP，不查会话）', async () => {
  await withApp({}, async (app, pool) => {
    const res = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}`), OWNER_A);
    assert.equal(res.status, 403, res.text);
    assert.equal(res.body.error.code, 'AUTHZ_DENIED');
    assert.match(res.body.error.message, /NO_MATCHING_POLICY/);
    assert.ok(res.body.error.requestId);
    const decision = decisionCalls(pool).at(-1);
    assert.equal(decision.args[6], 'DENY');
    assert.equal(decision.args[7], 'NO_MATCHING_POLICY');
    assert.equal(listQueries(pool).length, 0, 'PDP 拒绝后不得查询会话列表');
    assert.equal(accessEvents(pool).length, 0, 'PDP 拒绝后不得进入资源门禁');
  });
});

test('item 160 负向：跨租户 admin / 无租户成员 → 403，且不泄露他租户会话', async () => {
  await withApp({}, async (app, pool) => {
    // admin-b 指定 tenant-a（不是其成员）→ handler 租户成员校验 403；PDP 对 admin 基线仍 PERMIT。
    const crossTenant = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}`), ADMIN_B);
    assert.equal(crossTenant.status, 403, crossTenant.text);
    assert.equal(crossTenant.body.error.code, 'AUTHZ_DENIED');
    assert.match(crossTenant.body.error.message, /tenant/);
    assert.equal(crossTenant.body.items, undefined);
    const crossDecision = decisionCalls(pool).at(-1);
    assert.equal(crossDecision.args[6], 'PERMIT', 'PDP 不按 query tenantId 授权；租户隔离由 handler 成员校验兜底');

    // admin-b 不指定 tenantId → 解析为其默认租户 tenant-b；拿 tenant-a 资源 → 资源门禁 403 SHR_TENANT_MISMATCH。
    const tenantMismatch = await inject(app, listUrl(RES_A), ADMIN_B);
    assert.equal(tenantMismatch.status, 403, tenantMismatch.text);
    assert.equal(tenantMismatch.body.error.code, 'SHR_TENANT_MISMATCH');
    assert.equal(tenantMismatch.body.items, undefined);

    // admin-a 指定 tenant-b（不是其成员）→ 403。
    const reverse = await inject(app, listUrl(RES_B, `&tenantId=${TENANT_B}`), ADMIN_A);
    assert.equal(reverse.status, 403, reverse.text);
    assert.equal(reverse.body.error.code, 'AUTHZ_DENIED');

    // 无任何租户成员资格 → PDP DENY（NO_ROLE_ASSIGNMENT）→ 403。
    const noTenant = await inject(app, listUrl(RES_A), ADMIN_NO_TENANT);
    assert.equal(noTenant.status, 403, noTenant.text);
    assert.equal(noTenant.body.error.code, 'AUTHZ_DENIED');
    assert.match(noTenant.body.error.message, /NO_ROLE_ASSIGNMENT/);

    // 反证：admin-b 读自己的资源/租户 → 200 且只看到 tenant-b 会话。
    const own = await inject(app, listUrl(RES_B, `&tenantId=${TENANT_B}`), ADMIN_B);
    assert.equal(own.status, 200, own.text);
    assert.deepEqual(own.body.items.map((item) => item.sessionId), [SES_B]);
    assert.equal(own.body.items[0].tenantId, TENANT_B);
  });
});

test('item 160 负向：未认证 → 401（list / manifest 均不是 403 NODE_IDENTITY_REQUIRED）', async () => {
  await withApp({}, async (app) => {
    const list = await inject(app, listUrl(RES_A));
    assert.equal(list.status, 401, list.text);
    assert.equal(list.body.error.code, 'AUTHENTICATION_REQUIRED');

    const manifest = await inject(app, manifestUrl(SES_PENDING));
    assert.equal(manifest.status, 401, manifest.text);
    assert.equal(manifest.body.error.code, 'AUTHENTICATION_REQUIRED');
  });
});

test('item 160 负向：负向资源仍走资源门禁（SUSPENDED 403 SHR_RESOURCE_SUSPENDED；未知资源 403）', async () => {
  await withApp({}, async (app) => {
    const suspended = await inject(app, listUrl(RES_SUSPENDED, `&tenantId=${TENANT_A}`), ADMIN_A);
    assert.equal(suspended.status, 403, suspended.text);
    assert.equal(suspended.body.error.code, 'SHR_RESOURCE_SUSPENDED');
    assert.equal(suspended.body.items, undefined);

    const missing = await inject(app, listUrl('dshres.tenant-a.node.win.1.dsh.missing', `&tenantId=${TENANT_A}`), ADMIN_A);
    assert.equal(missing.status, 403, missing.text);
    assert.equal(missing.body.error.code, 'SHR_RESOURCE_NOT_REGISTERED');
  });
});

// ============================== Manifest humanRead ==============================

test('item 160 Manifest：human admin 读本租户 MANIFEST_READY → 200、DTO 形状不变、不触发 LOADING；节点仍触发 LOADING', async () => {
  await withApp({}, async (app, pool) => {
    const human = await inject(app, manifestUrl(SES_PENDING), ADMIN_A);
    assert.equal(human.status, 200, human.text);
    assert.equal(human.body.session.sessionId, SES_PENDING);
    assert.equal(human.body.session.status, 'MANIFEST_READY');
    assert.equal(human.body.session.tenantId, TENANT_A);
    assert.equal(human.body.session.manifestStatus, 'ACTIVE');
    assert.deepEqual(Object.keys(human.body).sort(), ['lease', 'manifest', 'serverTime', 'session']);
    assert.deepEqual(Object.keys(human.body.session.grant).sort(), ['expiresAt', 'grantId', 'status']);
    assert.equal(human.body.session.resource.resourceId, RES_A);
    assert.equal(typeof human.body.session.resource.attestationState, 'string');
    assert.equal(loadingUpdates(pool).length, 0, 'humanRead 不得触发 markSessionLoading');
    assert.equal(pool.data.sessions.find((row) => row.session_id === SES_PENDING).status, 'MANIFEST_READY');

    const decision = decisionCalls(pool).at(-1);
    assert.equal(decision.args[2], `market-session:${SES_PENDING}`, 'manifest resolver 资源投影');
    assert.equal(decision.args[3], READ_ACTION);
    assert.equal(decision.args[6], 'PERMIT');
    assert.equal(decisionEnvironment(decision).routeId, 'mkt.session.manifest');

    // 节点 mTLS 路径保持：同一 MANIFEST_READY 会话由节点取 Manifest 仍按既有语义进入 LOADING。
    const node = await inject(app, manifestUrl(SES_PENDING), NODE_A);
    assert.equal(node.status, 200, node.text);
    assert.equal(node.body.session.status, 'LOADING');
    assert.equal(loadingUpdates(pool).length, 1, '非 humanRead 节点路径仍执行 markSessionLoading');
    assert.equal(pool.data.sessions.find((row) => row.session_id === SES_PENDING).status, 'LOADING');
  });
});

test('item 160 Manifest：租户成员（owner）持 DB policy 可读；无 policy → 403；跨租户/无成员 → 404 防枚举', async () => {
  await withApp({ policies: ownerPolicies() }, async (app) => {
    const owner = await inject(app, manifestUrl(SES_PENDING), OWNER_A);
    assert.equal(owner.status, 200, owner.text);
    assert.equal(owner.body.session.sessionId, SES_PENDING);
  });

  await withApp({}, async (app, pool) => {
    // 同租户普通成员无 policy → 403（PDP DENY），且不触发 LOADING。
    const denied = await inject(app, manifestUrl(SES_PENDING), OWNER_A);
    assert.equal(denied.status, 403, denied.text);
    assert.equal(denied.body.error.code, 'AUTHZ_DENIED');
    assert.match(denied.body.error.message, /NO_MATCHING_POLICY/);

    // 跨租户 admin-b 读 tenant-a 会话 → 404 SESSION_NOT_FOUND（不泄露存在性）。
    const cross = await inject(app, manifestUrl(SES_PENDING), ADMIN_B);
    assert.equal(cross.status, 404, cross.text);
    assert.equal(cross.body.error.code, 'SESSION_NOT_FOUND');
    assert.equal(cross.body.manifest, undefined);

    // admin-a 读 tenant-b 会话 → 404。
    const reverse = await inject(app, manifestUrl(SES_B), ADMIN_A);
    assert.equal(reverse.status, 404, reverse.text);
    assert.equal(reverse.body.error.code, 'SESSION_NOT_FOUND');

    // 无租户成员资格 → 404。
    const noTenant = await inject(app, manifestUrl(SES_PENDING), ADMIN_NO_TENANT);
    assert.equal(noTenant.status, 404, noTenant.text);
    assert.equal(noTenant.body.error.code, 'SESSION_NOT_FOUND');

    assert.equal(loadingUpdates(pool).length, 0, 'humanRead 拒绝路径也不得触发 LOADING');
  });
});

// ============================== 节点 / 服务回归 ==============================

test('item 160 回归：legacy 节点列表 200（旧口径）、服务列表 200；human 访问节点专用路由仍 403 NODE_IDENTITY_REQUIRED', async () => {
  await withApp({ policies: nodePolicies() }, async (app, pool) => {
    const nodeLegacy = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}&limit=100`), NODE_A);
    assert.equal(nodeLegacy.status, 200, nodeLegacy.text);
    assert.ok(nodeLegacy.body.items.some((item) => item.sessionId === SES_PENDING));
    nodeLegacy.body.items.forEach(assertListKeys);
    assert.equal(nodeLegacy.body.items.some((item) => item.tenantId === TENANT_B), false);

    const serviceLegacy = await inject(app, listUrl(RES_A, `&limit=100`), SERVICE_A);
    assert.equal(serviceLegacy.status, 200, serviceLegacy.text);
    assert.ok(serviceLegacy.body.items.some((item) => item.sessionId === SES_PENDING));

    // 节点专用发现路由（B-1）：节点 + market-session:* policy → 200；human → 403。
    const nodeOwn = await inject(app, nodeListUrl(RES_A), NODE_A);
    assert.equal(nodeOwn.status, 200, nodeOwn.text);
    assert.ok(nodeOwn.body.items.some((item) => item.sessionId === SES_PENDING));

    const humanOnNodeRoute = await inject(app, nodeListUrl(RES_A), ADMIN_A);
    assert.equal(humanOnNodeRoute.status, 403, humanOnNodeRoute.text);
    assert.equal(humanOnNodeRoute.body.error.code, 'NODE_IDENTITY_REQUIRED');
  });
});

test('item 160 回归：未装配 route-PEP（AUTHZ_PEP_MODE=off）时 human 仍按同一 PDP 判定，不回退角色捷径', async () => {
  await withPepMode('off', async () => {
    await withApp({ withPep: false }, async (app, pool) => {
      const admin = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}`), ADMIN_A);
      assert.equal(admin.status, 200, admin.text);
      assert.ok(admin.body.items.some((item) => item.sessionId === SES_PENDING));
      assert.equal(decisionCalls(pool).length, 0, 'fallback 补算不写 Decision 行');

      const operator = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}`), OWNER_A);
      assert.equal(operator.status, 403, operator.text);
      assert.equal(operator.body.error.code, 'AUTHZ_DENIED');
      assert.match(operator.body.error.message, /NO_MATCHING_POLICY/);

      const manifest = await inject(app, manifestUrl(SES_PENDING), ADMIN_A);
      assert.equal(manifest.status, 200, manifest.text);
      assert.equal(loadingUpdates(pool).length, 0);
      const manifestDenied = await inject(app, manifestUrl(SES_PENDING), OWNER_A);
      assert.equal(manifestDenied.status, 403, manifestDenied.text);
      assert.equal(manifestDenied.body.error.code, 'AUTHZ_DENIED');
    });
  });
});

// ============================== shadow / enforce 同口径 ==============================

test('item 160 enforce（仅路由白名单 LAB）：admin 200 enforced=true；普通成员 403 ACTION_DENIED（PEP 先拒）；跨租户仍 403', async () => {
  await withPepMode('enforce', async () => {
    await withApp({}, async (app, pool) => {
      const admin = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}`), ADMIN_A);
      assert.equal(admin.status, 200, admin.text);
      const adminDecision = decisionCalls(pool).at(-1);
      assert.equal(adminDecision.args[6], 'PERMIT');
      assert.equal(decisionEnvironment(adminDecision).enforced, true);

      const operator = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}`), OWNER_A);
      assert.equal(operator.status, 403, operator.text);
      assert.equal(operator.body.error.code, 'ACTION_DENIED');
      assert.equal(auditCalls(pool, false).length, 1, 'PEP 拒绝写一条拒绝审计');
      const decisions = decisionCalls(pool);
      assert.equal(decisions.length, 2, 'PEP 拒绝也写一条 DENY Decision（非 Grant enforce DENY 留证）');
      assert.equal(decisions[1].args[6], 'DENY');
      assert.equal(decisions[1].args[7], 'NO_MATCHING_POLICY');
      assert.equal(decisionEnvironment(decisions[1]).enforced, true);
      assert.equal(decisionEnvironment(decisions[1]).grantId, null);

      const cross = await inject(app, listUrl(RES_A, `&tenantId=${TENANT_A}`), ADMIN_B);
      assert.equal(cross.status, 403, cross.text);
      assert.equal(cross.body.error.code, 'AUTHZ_DENIED', '跨租户由 handler 成员校验拒绝，不放宽');

      const manifest = await inject(app, manifestUrl(SES_PENDING), ADMIN_A);
      assert.equal(manifest.status, 200, manifest.text);
      assert.equal(loadingUpdates(pool).length, 0);
      assert.equal(decisionCalls(pool).at(-1).args[6], 'PERMIT');

      const manifestDenied = await inject(app, manifestUrl(SES_PENDING), OWNER_A);
      assert.equal(manifestDenied.status, 403, manifestDenied.text);
      assert.equal(manifestDenied.body.error.code, 'ACTION_DENIED');
      assert.equal(loadingUpdates(pool).length, 0, 'PEP 拒绝后不得进入 handler / 不得触发 LOADING');
    });
  });
});
