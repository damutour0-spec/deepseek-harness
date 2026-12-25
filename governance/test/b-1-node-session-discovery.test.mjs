// B-1 修复验收（docs/ops/b-1-get-sessions-pdp-issue.md）：节点会话发现的 PDP 执行缺口。
//
// 覆盖：
//   1) registry：新增 `GET /api/v1/nodes/:nodeId/sessions`（principal=node、action=mkt.session.read），
//      human 的 `GET /api/v1/market/sessions` 登记与语义不变；
//   2) PDP：节点 mTLS 主体（无 RIT runtimeBinding）可被 DB `policy` 显式指向；没有 policy 仍 DENY，
//      内置会话只读基线不为 node 隐式放行；
//   3) shadow：节点 mTLS + policy → 200 且决策 PERMIT/EXPLICIT_ALLOW（enforced=false，不阻断）；
//      节点无 policy → handler 级 403（DENY 仍写审计，且不执行资源门禁）；
//   4) 身份/资源负向：human/service 身份 403、路径 nodeId 不符 403、认领他人资源 403；
//   5) 兼容：legacy 节点路由行为不变；legacy 的 shadow DENY 仍不阻断（旧口径）；
//      human 列表在 item 160（P11-B-HUMAN-READ）后按 PDP `mkt.session.read` 放行（admin 基线 PERMIT）；
//   6) handler 兜底：未装配 route-PEP 时 handler 仍按 PDP 显式 allow 放行/拒绝；
//   7) enforce（仅路由白名单，LAB）：有 policy → 200 enforced=true；无 policy → PEP 403 且不进 handler。
//
// 真实性边界：Fastify inject + 内存 DB 替身（policy / authorization_decisions / authz_log / flt_dsh_resource /
// market_session）。PEP/PDP/handler/资源门禁均为生产代码，仅数据层替身；不启动真实 PostgreSQL，不启用全局
// AUTHZ_PEP_MODE=enforce，不代表生产验收。
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';
import {
  PEP_ENFORCE_ROUTES_ENV, PEP_MODE_ENV, PEP_SHADOW_ROUTES_ENV,
  assertRouteSecurityRegistry, registerRoutePep,
} from '../src/pep.ts';
import { buildPrincipal, evaluateDecision } from '../src/pdp.ts';
import {
  NODE_SESSION_DISCOVERY_RESOURCE, NODE_SESSION_PATHS, registerDeliverySessions,
} from '../src/delivery/session-api.ts';
import { ROUTE_RESOURCE_RESOLVERS, findRouteSecurity } from '../src/route-security.ts';

const NODE_ID = 'node.win.1';
const OTHER_NODE_ID = 'node.other.1';
const TENANT = 'tenant-a';
const RESOURCE_ID = 'dshres.tenant-a.node.win.1.dsh.win.1';
const OTHER_RESOURCE_ID = 'dshres.tenant-a.node.other.1.dsh.other.1';
const READ_ACTION = 'mkt.session.read';
const D = (char) => `sha256:${char.repeat(64)}`;

const previous = {
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  PEP_MODE: process.env[PEP_MODE_ENV],
  PEP_ENFORCE_ROUTES: process.env[PEP_ENFORCE_ROUTES_ENV],
  PEP_SHADOW_ROUTES: process.env[PEP_SHADOW_ROUTES_ENV],
};

beforeEach(() => {
  process.env.AUTH_DISABLED = 'false';
  delete process.env[PEP_MODE_ENV];
  delete process.env[PEP_ENFORCE_ROUTES_ENV];
  delete process.env[PEP_SHADOW_ROUTES_ENV];
});
afterEach(() => {
  if (previous.AUTH_DISABLED === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previous.AUTH_DISABLED;
  for (const [key, value] of [
    [PEP_MODE_ENV, previous.PEP_MODE],
    [PEP_ENFORCE_ROUTES_ENV, previous.PEP_ENFORCE_ROUTES],
    [PEP_SHADOW_ROUTES_ENV, previous.PEP_SHADOW_ROUTES],
  ]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** B-1 部署时的最小节点 policy（subject 指节点 id，资源限定会话族，不写 `market:*`）。 */
const nodePolicy = (overrides = {}) => ({
  subject: NODE_ID, resource: 'market-session:*', action: READ_ACTION, data_scope: null, effect: 'allow', ...overrides,
});

function resourceRow(resourceId, nodeId) {
  return {
    resource_id: resourceId,
    tenant_id: TENANT,
    node_id: nodeId,
    runtime_instance_id: `dsh.${nodeId}`,
    registration_status: 'REGISTERED',
    tenant_binding: TENANT,
    node_public_key: `key.${nodeId}`,
    certificate_fingerprint: null,
    attestation_digest: D('a'),
    attested_at: new Date(Date.now() - 3_600_000),
    attestation_expires_at: new Date(Date.now() + 3_600_000),
    attestation_version: 1,
    attestation_state: 'VALID',
  };
}

function sessionRow(overrides = {}) {
  return {
    session_id: 'ses.b1.1',
    tenant_id: TENANT,
    status: 'MANIFEST_READY',
    principal_user_id: 'u.owner',
    org_position_id: 'pos.b1',
    listing_id: null,
    grant_id: 'grant.b1',
    release_id: 'rel.b1',
    release_manifest_id: 'rm.b1',
    release_manifest_digest: D('1'),
    resolved_version: {},
    runtime_requirements: {},
    resource_id: RESOURCE_ID,
    resource_tenant_id: TENANT,
    attestation_digest: D('2'),
    purpose: 'B-1 test fixture',
    session_manifest_id: 'sm.b1',
    manifest_digest: D('3'),
    lease_id: 'lease.b1',
    revocation_epoch: 1,
    evidence_summary: null,
    expires_at: new Date(Date.now() + 3_600_000),
    created_at: new Date(Date.now() - 60_000),
    updated_at: new Date(),
    ...overrides,
  };
}

/** 内存 DB：只实现本组用例会触达的 SQL；授权/资源/租户判定仍在生产代码里。 */
function makePool(options = {}) {
  const calls = [];
  const policies = options.policies ?? [];
  const sessions = options.sessions ?? [];
  const resources = options.resources ?? [resourceRow(RESOURCE_ID, NODE_ID), resourceRow(OTHER_RESOURCE_ID, OTHER_NODE_ID)];
  const query = async (sql, args = []) => {
    calls.push({ sql, args });
    if (options.failPolicy && sql.includes('FROM policy')) throw new Error('policy store down');
    if (sql.startsWith('INSERT INTO authz_log')) return { rows: [] };
    if (sql.startsWith('INSERT INTO authorization_decisions')) return { rows: [] };
    if (sql.includes('FROM policy') && sql.includes('ORDER BY id')) return { rows: policies };
    if (sql.includes('FROM policy')) {
      const [subjects, resource, action, scope] = args;
      const matched = policies.filter((row) => {
        if (!Array.isArray(subjects) || !subjects.includes(row.subject)) return false;
        const pattern = `^${String(row.resource ?? '*').split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`;
        if (typeof resource !== 'string' || !new RegExp(pattern).test(resource)) return false;
        if (row.action !== '*' && row.action !== action) return false;
        const dataScope = row.data_scope;
        return dataScope === null || dataScope === undefined || dataScope === '*' || dataScope === scope;
      });
      return { rows: matched.map((row, index) => ({ id: index + 1, effect: row.effect, data_scope: row.data_scope ?? null })) };
    }
    if (sql.includes('FROM flt_dsh_resource')) {
      return { rows: resources.filter((row) => row.resource_id === args[0]) };
    }
    if (sql.startsWith('INSERT INTO flt_resource_access_event')) return { rows: [] };
    if (sql.includes('FROM market_session')) {
      const [tenantId, resourceId, statuses, now, limit] = args;
      const rows = sessions.filter((row) => row.tenant_id === tenantId && row.resource_id === resourceId
        && (Array.isArray(statuses) ? statuses.includes(row.status) : true)
        && (!row.expires_at || new Date(row.expires_at).getTime() > new Date(now).getTime()));
      return { rows: rows.slice(0, Number(limit ?? 50)) };
    }
    throw new Error(`unexpected query: ${sql}`);
  };
  return { calls, query, connect: async () => ({ query, release: () => {} }) };
}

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
  });
  // 必须在路由注册之前挂 PEP（Fastify 的 hook 只对之后注册的路由生效）。
  if (options.withPep !== false) registerRoutePep(app, pool);
  registerDeliverySessions(app, pool);
  await app.ready();
  return app;
}

async function inject(app, url, auth) {
  const headers = {};
  if (auth && auth.nodeId) {
    headers['x-node'] = auth.nodeId;
    if (auth.tenantId !== undefined && auth.tenantId !== null) headers['x-tenant'] = auth.tenantId;
    headers['x-fingerprint'] = auth.fingerprint ?? 'fp.node.win.1';
  } else if (auth) {
    headers['x-test-auth'] = JSON.stringify(auth);
  }
  const response = await app.inject({ method: 'GET', url, headers });
  let body = null;
  try { body = response.body ? JSON.parse(response.body) : null; } catch { body = null; }
  return { status: response.statusCode, body, text: response.body };
}

async function withApp(options, fn) {
  const pool = makePool(options);
  const app = await newApp(pool, options);
  try { return await fn(app, pool); } finally { await app.close(); }
}

const nodePath = (nodeId = NODE_ID) => NODE_SESSION_PATHS.list.replace(':nodeId', encodeURIComponent(nodeId));
const nodeUrl = (resourceId = RESOURCE_ID, nodeId = NODE_ID) => `${nodePath(nodeId)}?resourceId=${encodeURIComponent(resourceId)}`;
const legacyUrl = (resourceId = RESOURCE_ID) => `/api/v1/market/sessions?resourceId=${encodeURIComponent(resourceId)}`;

const nodeAuth = () => ({ nodeId: NODE_ID, tenantId: TENANT, fingerprint: 'fp.node.win.1' });
const humanAuth = () => ({ userId: 'admin', roles: ['admin'], tenantIds: [TENANT], defaultTenantId: TENANT });
const serviceAuth = () => ({ serviceId: 'sec', serviceTenantId: TENANT });

const decisionCalls = (pool) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authorization_decisions'));
const auditCalls = (pool, allowed) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authz_log') && call.args[4] === allowed);
const accessEvents = (pool) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO flt_resource_access_event'));
const decisionEnvironment = (call) => JSON.parse(call.args[4]);

// ============================== registry / 启动门禁 ==============================

test('B-1 registry：节点发现专用路由为 node principal + mkt.session.read；human 列表路由未改', () => {
  assert.doesNotThrow(() => assertRouteSecurityRegistry());

  const entry = findRouteSecurity('GET', '/api/v1/nodes/:nodeId/sessions');
  assert.ok(entry, 'node discovery route must be registered');
  assert.equal(entry.id, 'mkt.session.node.list');
  assert.equal(entry.security.principal, 'node');
  assert.equal(entry.security.caller, 'authenticated');
  assert.equal(entry.security.action, READ_ACTION);
  assert.equal(entry.security.enforcement, 'route-guard');
  assert.equal(entry.security.tenantScope, 'resource');
  assert.equal(NODE_SESSION_PATHS.list, '/api/v1/nodes/:nodeId/sessions');
  assert.equal(ROUTE_RESOURCE_RESOLVERS[entry.security.resourceResolver]({}), NODE_SESSION_DISCOVERY_RESOURCE);
  assert.ok(NODE_SESSION_DISCOVERY_RESOURCE.startsWith('market-session:'), '不得用 market:* 宽资源');

  const legacy = findRouteSecurity('GET', '/api/v1/market/sessions');
  assert.ok(legacy);
  assert.equal(legacy.id, 'mkt.session.list');
  assert.equal(legacy.security.principal, 'human');
  assert.equal(legacy.security.action, READ_ACTION);
});

// ============================== PDP：节点主体可被 policy 指向 ==============================

test('B-1 PDP：节点 policy → PERMIT；无 policy → DENY/NO_MATCHING_POLICY；内置基线不为 node 放行', async () => {
  const principal = buildPrincipal(nodeAuth());
  const input = { action: READ_ACTION, resource: NODE_SESSION_DISCOVERY_RESOURCE, requestHash: D('0') };

  const withoutPolicy = (await evaluateDecision(makePool(), principal, input)).decision;
  assert.equal(withoutPolicy.effect, 'DENY');
  assert.equal(withoutPolicy.reasonCode, 'NO_MATCHING_POLICY', 'node 主体已可被 policy 指向，但无行仍拒绝');

  const withPolicy = (await evaluateDecision(makePool({ policies: [nodePolicy()] }), principal, input)).decision;
  assert.equal(withPolicy.effect, 'PERMIT');
  assert.equal(withPolicy.reasonCode, 'EXPLICIT_ALLOW');

  // 内置基线只覆盖 human 角色：node 即使带 admin 角色也不会被隐式放行。
  const adminNode = buildPrincipal({ nodeId: NODE_ID, tenantId: TENANT, roles: ['admin'] });
  const builtinOnly = (await evaluateDecision(makePool(), adminNode, input)).decision;
  assert.equal(builtinOnly.effect, 'DENY');

  // 节点 policy 不外溢：其他资源仍 DENY。
  const otherResource = (await evaluateDecision(makePool({ policies: [nodePolicy()] }), principal, {
    action: READ_ACTION, resource: 'market-listing:l1', requestHash: D('0'),
  })).decision;
  assert.equal(otherResource.effect, 'DENY');
});

// ============================== shadow：节点 200/PERMIT ==============================

test('B-1 shadow：节点 mTLS 会话发现 → 200，PDP PERMIT/EXPLICIT_ALLOW（enforced=false 不阻断）', async () => {
  const sessions = [
    sessionRow(),
    // 跨租户 / 跨资源行不得出现在本节点发现结果里（B1-3）。
    sessionRow({ session_id: 'ses.b1.tenant-b', tenant_id: 'tenant-b' }),
    sessionRow({ session_id: 'ses.b1.other-resource', resource_id: OTHER_RESOURCE_ID }),
  ];
  await withApp({ policies: [nodePolicy()], sessions }, async (app, pool) => {
    const res = await inject(app, nodeUrl(), nodeAuth());
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.items.length, 1, JSON.stringify(res.body));
    assert.equal(res.body.items[0].sessionId, 'ses.b1.1');
    assert.equal(res.body.items[0].resourceId, RESOURCE_ID);

    const rows = decisionCalls(pool);
    assert.equal(rows.length, 1, '每请求一行 Decision 审计');
    assert.equal(rows[0].args[1], NODE_ID, 'subject 是节点 id');
    assert.equal(rows[0].args[9], 'node', 'subject_kind=node');
    assert.equal(rows[0].args[2], NODE_SESSION_DISCOVERY_RESOURCE);
    assert.equal(rows[0].args[3], READ_ACTION);
    assert.equal(rows[0].args[6], 'PERMIT');
    assert.equal(rows[0].args[7], 'EXPLICIT_ALLOW');

    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.pepMode, 'shadow');
    assert.equal(environment.routeId, 'mkt.session.node.list');
    assert.equal(environment.enforced, false, 'shadow 只记录，不以 PDP 结论阻断');
    assert.equal(environment.legacy.allowed, true);
    assert.equal(environment.diff, 'MATCH');
    assert.equal(accessEvents(pool).length, 1, '资源门禁审计仍执行');
  });
});

test('B-1 shadow：节点无 policy 绑定 → handler 403 ACTION_DENIED；DENY 仍写审计且不执行资源门禁', async () => {
  await withApp({ sessions: [sessionRow()] }, async (app, pool) => {
    const res = await inject(app, nodeUrl(), nodeAuth());
    assert.equal(res.status, 403, res.text);
    assert.equal(res.body.error.code, 'ACTION_DENIED');
    assert.equal(res.body.error.details.reasonCode, 'NO_MATCHING_POLICY');

    const rows = decisionCalls(pool);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].args[6], 'DENY');
    assert.equal(rows[0].args[7], 'NO_MATCHING_POLICY');
    const environment = decisionEnvironment(rows[0]);
    assert.equal(environment.enforced, false);
    assert.equal(environment.diff, 'PDP_STRICTER', 'legacy 允许但 PDP 拒绝');
    assert.equal(accessEvents(pool).length, 0, '未授权请求不应先进入资源门禁');
  });
});

// ============================== 身份 / 资源负向 ==============================

test('B-1 负向：human/service 身份 403、路径 nodeId 不符 403', async () => {
  await withApp({ policies: [nodePolicy()] }, async (app) => {
    const human = await inject(app, nodeUrl(), humanAuth());
    assert.equal(human.status, 403, human.text);
    assert.equal(human.body.error.code, 'NODE_IDENTITY_REQUIRED');

    const service = await inject(app, nodeUrl(), serviceAuth());
    assert.equal(service.status, 403, service.text);
    assert.equal(service.body.error.code, 'NODE_IDENTITY_REQUIRED');

    const mismatch = await inject(app, nodeUrl(RESOURCE_ID, OTHER_NODE_ID), nodeAuth());
    assert.equal(mismatch.status, 403, mismatch.text);
    assert.equal(mismatch.body.error.code, 'NODE_IDENTITY_MISMATCH');

    const noTenant = await inject(app, nodeUrl(), { nodeId: NODE_ID });
    assert.equal(noTenant.status, 403, noTenant.text);
    assert.equal(noTenant.body.error.code, 'AUTHZ_DENIED');

    const noResource = await inject(app, nodePath(), nodeAuth());
    assert.equal(noResource.status, 400, noResource.text);
    assert.equal(noResource.body.error.code, 'SES_RESOURCE_REQUIRED');
  });
});

test('B-1 负向：节点认领他人资源 → 资源门禁 403 SHR_ATTESTATION_INVALID（授权不替代资源绑定）', async () => {
  await withApp({ policies: [nodePolicy()] }, async (app, pool) => {
    const res = await inject(app, nodeUrl(OTHER_RESOURCE_ID), nodeAuth());
    assert.equal(res.status, 403, res.text);
    assert.equal(res.body.error.code, 'SHR_ATTESTATION_INVALID');
    assert.equal(decisionCalls(pool)[0].args[6], 'PERMIT', '授权通过后才由资源门禁拒绝');
    assert.equal(accessEvents(pool).length, 1);
  });
});

// ============================== 兼容：human/legacy 路由不变 ==============================

test('B-1 兼容：legacy 节点路由行为不变；shadow 下 legacy DENY 仍不阻断；human 列表按 item 160 走 PDP', async () => {
  await withApp({ policies: [nodePolicy()], sessions: [sessionRow()] }, async (app, pool) => {
    // legacy 节点轮询在 shadow 下仍是 200（旧口径未改）；节点 policy 只覆盖 market-session:*，
    // 不放宽 legacy 的 market:* 决策。
    const legacyNode = await inject(app, legacyUrl(), nodeAuth());
    assert.equal(legacyNode.status, 200, legacyNode.text);
    assert.equal(legacyNode.body.items.length, 1);

    const legacyDecision = decisionCalls(pool)[0];
    assert.equal(decisionEnvironment(legacyDecision).routeId, 'mkt.session.list');
    assert.equal(legacyDecision.args[6], 'DENY');
    assert.equal(decisionEnvironment(legacyDecision).enforced, false, 'shadow 不阻断 legacy handler');

    // item 160（P11-B-HUMAN-READ）：human admin 访问 legacy 列表 = PDP 管理员基线 PERMIT +
    // 会话所属租户成员 + 资源门禁 → 200；路由登记（human / mkt.session.list）与 handler 口径一致。
    const human = await inject(app, legacyUrl(), humanAuth());
    assert.equal(human.status, 200, human.text);
    assert.equal(human.body.items.length, 1);
    assert.equal(human.body.items[0].sessionId, 'ses.b1.1');
    assert.equal(human.body.items[0].resourceId, RESOURCE_ID);

    const humanDecision = decisionCalls(pool)[1];
    assert.ok(humanDecision, 'human 列表请求必须落 PDP Decision 证据');
    assert.equal(decisionEnvironment(humanDecision).routeId, 'mkt.session.list');
    assert.equal(humanDecision.args[6], 'PERMIT');
    assert.equal(humanDecision.args[7], 'EXPLICIT_ALLOW', 'human admin 来自 OBS-7 会话只读基线，不是 admin 捷径');
    assert.equal(decisionEnvironment(humanDecision).enforced, false, 'shadow 下由 handler 自身按 PDP 结论放行');
  });
});

// ============================== handler 级兜底（无 route-PEP） ==============================

test('B-1 handler 门：未装配 route-PEP 时仍按 PDP 显式 allow 放行/拒绝，且不重复写 Decision', async () => {
  const allowedPool = makePool({ policies: [nodePolicy()], sessions: [sessionRow()] });
  const allowedApp = await newApp(allowedPool, { withPep: false });
  try {
    const allowed = await inject(allowedApp, nodeUrl(), nodeAuth());
    assert.equal(allowed.status, 200, allowed.text);
    assert.equal(decisionCalls(allowedPool).length, 0, 'PEP 不在场时 handler 兜底求值不写 Decision 行');
  } finally {
    await allowedApp.close();
  }

  const deniedPool = makePool({ sessions: [sessionRow()] });
  const deniedApp = await newApp(deniedPool, { withPep: false });
  try {
    const denied = await inject(deniedApp, nodeUrl(), nodeAuth());
    assert.equal(denied.status, 403, denied.text);
    assert.equal(denied.body.error.code, 'ACTION_DENIED');
    assert.equal(denied.body.error.details.reasonCode, 'NO_MATCHING_POLICY');
    assert.equal(accessEvents(deniedPool).length, 0);
  } finally {
    await deniedApp.close();
  }
});

// ============================== enforce（仅路由白名单，LAB） ==============================

test('B-1 enforce（LAB）：有 policy → 200 enforced=true；无 policy → PEP 403 且不进入 handler', async () => {
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'mkt.session.node.list';

  await withApp({ policies: [nodePolicy()], sessions: [sessionRow()] }, async (app, pool) => {
    const ok = await inject(app, nodeUrl(), nodeAuth());
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.body.items.length, 1);
    const rows = decisionCalls(pool);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].args[6], 'PERMIT');
    assert.equal(decisionEnvironment(rows[0]).enforced, true);
  });

  await withApp({ sessions: [sessionRow()] }, async (app, pool) => {
    const denied = await inject(app, nodeUrl(), nodeAuth());
    assert.equal(denied.status, 403, denied.text);
    assert.equal(denied.body.error.code, 'ACTION_DENIED');
    const decisions = decisionCalls(pool);
    assert.equal(decisions.length, 1, 'non-Grant enforce DENY persists a Decision row (M4-B2)');
    assert.equal(decisions[0].args[6], 'DENY');
    assert.equal(decisionEnvironment(decisions[0]).enforced, true);
    assert.equal(decisionEnvironment(decisions[0]).grantId, null);
    const deniedAudit = auditCalls(pool, false);
    assert.equal(deniedAudit.length, 1);
    assert.equal(deniedAudit[0].args[2], READ_ACTION);
    assert.equal(JSON.parse(deniedAudit[0].args[3]).dataScope.reasonCode, 'NO_MATCHING_POLICY');
    assert.equal(accessEvents(pool).length, 0);
  });
});
