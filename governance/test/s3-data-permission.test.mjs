// EAAGP-003 S3：KCX／MKT 数据权限、ShareGrant、Connector 主体传播。
// 覆盖：
//   1) 路由 registry：S3 新增 KCX／MKT／Connector 条目全部通过启动门禁（Action 已注册、Resolver 存在）；
//   2) 路由 PEP：MKT 条目进入统一 PEP（shadow 记录 canonical Action 与资源）；
//   3) 数据权限：body 自报 roles/scopes 被忽略、search≠raw、跨 Snapshot、跨租户 ShareGrant 只读、
//      revoked／expired 不生效、分类上限、dataScope 交集、目录可见≠可安装≠可执行；
//   4) Context nonce 一次性；
//   5) Connector envelope：匿名拒绝、绑定校验、篡改／过期／跨租户拒绝、日志脱敏。
// 使用内存池 + Fastify inject，不连真实 PostgreSQL。
import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import {
  SHARE_GRANT_READ_ACTIONS, ContextNonceLedger, DataPermissionError, assertDataPermission, dataActorFromAuth,
  evaluateDataPermission, shareGrantAllows, stripSelfReportedAuthority,
} from '../src/data-permission.ts';
import {
  CONNECTOR_ENVELOPE_DEFAULT_TTL_MS, ConnectorEnvelopeError, buildConnectorEnvelope, redactConnectorEnvelopeForLog,
  verifyConnectorEnvelope,
} from '../src/connector-envelope.ts';
import {
  ROUTE_RESOURCE_RESOLVERS, ROUTE_SECURITY, ROUTE_SECURITY_REGISTRY, authorizeRouteOrDeny, findRouteSecurity,
} from '../src/route-security.ts';
import { assertRouteSecurityRegistry, registerRoutePep } from '../src/pep.ts';

const DIGEST = 'sha256:' + 'c'.repeat(64);
const ALICE = { userId: 'alice', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1', permissions: ['kcx.knowledge.search'] };
const GRANTEE = { userId: 'bob', roles: ['operator'], tenantIds: ['t2'], defaultTenantId: 't2', permissions: ['kcx.knowledge.search'] };
const NOW = new Date('2026-11-19T00:00:00.000Z');

const actorOf = (auth) => dataActorFromAuth(auth);
const resource = (overrides = {}) => ({ kind: 'knowledge-document', id: 'doc-1', tenantId: 't1', classification: 'internal', ...overrides });
const grant = (overrides = {}) => ({
  id: 'grant_1', granteeTenantId: 't2', granteeSubjectId: null, actions: ['kcx.knowledge.search'],
  expiresAt: new Date(NOW.getTime() + 60_000), revokedAt: null, ...overrides,
});

// ============================== registry / PEP ==============================

test('registry 门禁：S3 新增条目 Action 已注册、Resolver 存在、无重复', () => {
  assert.doesNotThrow(() => assertRouteSecurityRegistry());
  const s3 = ROUTE_SECURITY_REGISTRY.filter((entry) => ['kcx', 'market', 'connector'].includes(entry.family));
  assert.ok(s3.length >= 40, `S3 条目应覆盖 KCX／MKT／Connector，实际 ${s3.length}`);
  for (const entry of s3) {
    assert.ok(entry.security.action, `${entry.id} 必须有 canonical Action`);
    assert.ok(ROUTE_RESOURCE_RESOLVERS[entry.security.resourceResolver], `${entry.id} 的 Resolver 必须存在`);
    assert.equal(entry.security.tenantScope === 'resource' || entry.security.tenantScope === 'caller'
      || entry.security.tenantScope === 'selected-for-create', true, `${entry.id} tenantScope 必须显式`);
  }
  assert.ok(ROUTE_SECURITY.kcxDocumentChunks, 'KCX 原文读取必须登记');
  assert.equal(ROUTE_SECURITY.kcxDocumentChunks.security.action, 'kcx.knowledgeraw.read');
  assert.equal(ROUTE_SECURITY.kcxDocumentChunks.security.audit, 'export');
  assert.equal(findRouteSecurity('POST', '/api/v1/market/agent-grants/:grantId/revoke')?.security.action, 'mkt.grant.revoke');
});

test('路由 PEP：MKT 条目进入统一 PEP（shadow 记录 canonical Action 与资源）', async () => {
  const policies = [{ subject: 'operator', resource: 'market-grant:*', action: 'mkt.grant.revoke', data_scope: null, effect: 'allow' }];
  const calls = [];
  const query = async (sql, args = []) => {
    calls.push({ sql, args });
    if (sql.startsWith('INSERT INTO authz_log') || sql.startsWith('INSERT INTO authorization_decisions')) return { rows: [] };
    if (sql.includes('FROM policy') && sql.includes('ORDER BY id')) return { rows: policies };
    if (sql.includes('FROM policy')) return { rows: policies.map((row, index) => ({ id: index + 1, effect: row.effect, data_scope: row.data_scope })) };
    throw new Error(`unexpected query: ${sql}`);
  };
  const pool = { query };
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerRoutePep(app, pool);
  app.post('/api/v1/market/agent-grants/:grantId/revoke', async (req, reply) => {
    if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.marketGrantRevoke, req, reply))) return;
    return { revoked: true };
  });
  await app.ready();
  try {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/market/agent-grants/g1/revoke',
      headers: { 'x-test-auth': JSON.stringify(ALICE) },
    });
    assert.equal(res.statusCode, 200, res.body);
    const decision = calls.find((call) => call.sql.startsWith('INSERT INTO authorization_decisions'));
    assert.ok(decision, 'PEP 必须记录 Decision 证据');
    assert.equal(decision.args[3], 'mkt.grant.revoke', '审计只写 canonical Action');
    assert.equal(decision.args[2], 'market-grant:g1', '资源来自 registry resolver');
    assert.equal(JSON.parse(decision.args[4]).routeId, 'mkt.grant.revoke');
  } finally {
    await app.close();
  }
});

// ============================== 数据权限 ==============================

test('身份：只认 req.auth；body 自报 roles／scopes 被忽略并登记', () => {
  const actor = actorOf(ALICE);
  assert.deepEqual(actor.roles, ['operator']);
  assert.deepEqual(actor.tenantIds, ['t1']);

  const { payload, ignored } = stripSelfReportedAuthority({ roles: ['admin'], scopes: ['*'], permissions: ['mkt.install.execute'], documentId: 'd1' });
  assert.deepEqual(ignored.sort(), ['permissions', 'roles', 'scopes']);
  assert.deepEqual(payload, { documentId: 'd1' }, '自报授权字段必须从业务载荷剥离');
  // 用被剥离后的 body 之外没有任何授权入口：无权主体即使 body 声称 admin，安装仍被拒绝。
  const verdict = evaluateDataPermission({
    actor: actorOf({ ...ALICE, permissions: [] }),
    operation: 'mkt.install.request',
    resource: resource({ kind: 'market-listing', classification: 'internal' }),
    now: NOW,
  });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.reasonCode, 'ACTION_DENIED');
});

test('search 与 raw 分权：search 允许，raw 需要原始正文角色／权限且只允许同租户', () => {
  const actor = actorOf(ALICE);
  const search = evaluateDataPermission({ actor, operation: 'kcx.search', resource: resource(), now: NOW });
  assert.equal(search.allowed, true);
  assert.equal(search.raw, false);

  const rawDenied = evaluateDataPermission({ actor, operation: 'kcx.raw', resource: resource(), now: NOW });
  assert.equal(rawDenied.allowed, false, '仅有 search 权限不得读原文');
  assert.equal(rawDenied.reasonCode, 'ACTION_DENIED');

  const rawReader = actorOf({ ...ALICE, roles: ['knowledge-raw-reader'] });
  const rawAllowed = evaluateDataPermission({ actor: rawReader, operation: 'kcx.raw', resource: resource(), now: NOW });
  assert.equal(rawAllowed.allowed, true);
  assert.equal(rawAllowed.raw, true);

  assert.throws(
    () => assertDataPermission({ actor, operation: 'kcx.raw', resource: resource(), now: NOW }),
    (error) => error instanceof DataPermissionError && error.status === 403 && error.code === 'ACTION_DENIED',
  );
});

test('跨租户：只允许显式只读 ShareGrant；raw／写／执行一律 404 防枚举', () => {
  const actor = actorOf(GRANTEE);
  const shared = resource({ tenantId: 't1' });

  const withoutGrant = evaluateDataPermission({ actor, operation: 'kcx.search', resource: shared, now: NOW });
  assert.equal(withoutGrant.allowed, false);
  assert.equal(withoutGrant.reasonCode, 'RESOURCE_NOT_FOUND', '跨租户不可见统一 404 防枚举');

  const allowed = evaluateDataPermission({ actor, operation: 'kcx.search', resource: shared, shareGrants: [grant()], now: NOW });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.crossTenantGrantId, 'grant_1');
  assert.equal(allowed.reasonCode, 'SHARED_READ_ALLOWED');

  // H-SEC-02：ShareGrant 永不共享 raw。
  assert.equal(SHARE_GRANT_READ_ACTIONS.includes('kcx.knowledgeraw.read'), false);
  const rawCross = evaluateDataPermission({ actor, operation: 'kcx.raw', resource: shared, shareGrants: [grant({ actions: ['kcx.knowledgeraw.read'] })], now: NOW });
  assert.equal(rawCross.allowed, false);
  assert.equal(rawCross.reasonCode, 'RESOURCE_NOT_FOUND');

  const resolveCross = evaluateDataPermission({ actor, operation: 'kcx.context.resolve', resource: resource({ tenantId: 't1', kind: 'context-provider' }), shareGrants: [grant({ actions: ['kcx.context.resolve'] })], now: NOW });
  assert.equal(resolveCross.allowed, false, 'context resolve 会实体化上下文，不属于 ShareGrant 只读白名单');
  assert.equal(resolveCross.reasonCode, 'RESOURCE_NOT_FOUND');
  const sourceManage = evaluateDataPermission({ actor, operation: 'mkt.install.request', resource: resource({ tenantId: 't1', kind: 'market-listing' }), shareGrants: [grant({ actions: ['mkt.install.request'] })], now: NOW });
  assert.equal(sourceManage.allowed, false, '安装类动作不可跨租户');

  // 撤销／过期／错误 grantee／动作不在白名单：全部不生效。
  assert.equal(shareGrantAllows(grant({ revokedAt: new Date(NOW.getTime() - 1) }), 'kcx.knowledge.search', actor, NOW), false);
  assert.equal(shareGrantAllows(grant({ expiresAt: new Date(NOW.getTime() - 1) }), 'kcx.knowledge.search', actor, NOW), false);
  assert.equal(shareGrantAllows(grant({ granteeTenantId: 't9' }), 'kcx.knowledge.search', actor, NOW), false);
  assert.equal(shareGrantAllows(grant({ actions: ['kcx.snapshot.read'] }), 'kcx.knowledge.search', actor, NOW), false);
});

test('跨 Snapshot：快照租户与资源租户不一致即拒绝', () => {
  const actor = actorOf(ALICE);
  const verdict = evaluateDataPermission({
    actor,
    operation: 'kcx.snapshot.read',
    resource: resource({ kind: 'knowledge-snapshot', id: 'snap-1', snapshotTenantId: 't2' }),
    now: NOW,
  });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.reasonCode, 'RESOURCE_NOT_FOUND');
});

test('分类上限与 dataScope：confidential 需同租户（跨租户 grant 也不放行）、restricted 需原始正文权限、空交集拒绝', () => {
  const actor = actorOf(ALICE);
  const confidential = evaluateDataPermission({ actor, operation: 'kcx.search', resource: resource({ classification: 'confidential' }), now: NOW });
  assert.equal(confidential.allowed, true, '同租户 confidential 可检索');
  const crossConfidential = evaluateDataPermission({ actor: actorOf(GRANTEE), operation: 'kcx.search', resource: resource({ tenantId: 't1', classification: 'confidential' }), shareGrants: [grant()], now: NOW });
  assert.equal(crossConfidential.allowed, false, 'confidential 不得跨租户共享');

  const restricted = evaluateDataPermission({ actor, operation: 'kcx.search', resource: resource({ classification: 'restricted' }), now: NOW });
  assert.equal(restricted.allowed, false);
  const restrictedPrivileged = evaluateDataPermission({ actor: actorOf({ ...ALICE, permissions: ['kcx.knowledgeraw.read'] }), operation: 'kcx.search', resource: resource({ classification: 'restricted' }), now: NOW });
  assert.equal(restrictedPrivileged.allowed, true);

  const scoped = actorOf({ ...ALICE, dataScopes: ['scope-a'] });
  assert.equal(evaluateDataPermission({ actor: scoped, operation: 'kcx.search', resource: resource({ dataScopes: ['scope-b'] }), now: NOW }).allowed, false);
  assert.equal(evaluateDataPermission({ actor: scoped, operation: 'kcx.search', resource: resource({ dataScopes: ['scope-a', 'scope-b'] }), now: NOW }).allowed, true);
  assert.equal(evaluateDataPermission({ actor: actorOf({ ...ALICE, dataScopes: '*' }), operation: 'kcx.search', resource: resource({ dataScopes: ['scope-b'] }), now: NOW }).allowed, true);
});

test('MKT：目录可见 ≠ 可安装 ≠ 可执行；安装后仍需 rbr.role.execute', () => {
  const actor = actorOf({ ...ALICE, permissions: ['mkt.catalog.read'] });
  const listing = resource({ kind: 'market-listing', classification: 'internal', installed: true });

  assert.equal(evaluateDataPermission({ actor, operation: 'mkt.catalog.read', resource: listing, now: NOW }).allowed, true);
  assert.equal(evaluateDataPermission({ actor, operation: 'mkt.install.request', resource: listing, now: NOW }).allowed, false);
  assert.equal(evaluateDataPermission({ actor, operation: 'mkt.install.execute', resource: listing, now: NOW }).allowed, false);

  const installer = actorOf({ ...ALICE, permissions: ['mkt.install.request', 'mkt.install.execute'] });
  assert.equal(evaluateDataPermission({ actor: installer, operation: 'mkt.install.request', resource: listing, now: NOW }).allowed, true);
  assert.equal(evaluateDataPermission({ actor: installer, operation: 'mkt.install.execute', resource: listing, now: NOW }).allowed, true);

  // 已安装但未授予 rbr.role.execute：仍不得执行。
  assert.equal(evaluateDataPermission({ actor: installer, operation: 'mkt.role.execute', resource: listing, now: NOW }).allowed, false);
  const executor = actorOf({ ...ALICE, permissions: ['rbr.role.execute'] });
  assert.equal(evaluateDataPermission({ actor: executor, operation: 'mkt.role.execute', resource: listing, now: NOW }).allowed, true);
  assert.equal(evaluateDataPermission({ actor: executor, operation: 'mkt.role.execute', resource: { ...listing, installed: false }, now: NOW }).allowed, false);
});

test('租户选择器：不在成员集合内 → TENANT_MEMBERSHIP_REQUIRED；无租户 human fail-closed', () => {
  const actor = actorOf(ALICE);
  const verdict = evaluateDataPermission({ actor, operation: 'kcx.search', resource: resource(), requestedTenantId: 't2', now: NOW });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.reasonCode, 'TENANT_MEMBERSHIP_REQUIRED');
  const noTenant = evaluateDataPermission({ actor: actorOf({ userId: 'ghost', roles: [], tenantIds: [] }), operation: 'kcx.search', resource: resource(), now: NOW });
  assert.equal(noTenant.allowed, false);
  assert.equal(noTenant.reasonCode, 'TENANT_MEMBERSHIP_REQUIRED');
});

test('Context nonce：单用途、5 分钟窗口、跨主体／provider 拒绝', () => {
  let now = NOW.getTime();
  const ledger = new ContextNonceLedger(() => now);
  ledger.issue({ nonce: 'n1', tenantId: 't1', subjectId: 'alice', providerId: 'p1', budget: 1000 });
  assert.equal(ledger.consume({ nonce: 'n1', tenantId: 't1', subjectId: 'alice', providerId: 'p1' }), true);
  assert.equal(ledger.consume({ nonce: 'n1', tenantId: 't1', subjectId: 'alice', providerId: 'p1' }), false, 'nonce 只能确认一次');

  ledger.issue({ nonce: 'n2', tenantId: 't1', subjectId: 'alice', providerId: 'p1', budget: 1000 });
  assert.equal(ledger.consume({ nonce: 'n2', tenantId: 't1', subjectId: 'bob', providerId: 'p1' }), false);
  assert.equal(ledger.consume({ nonce: 'n2', tenantId: 't1', subjectId: 'alice', providerId: 'p2' }), false);
  assert.equal(ledger.consume({ nonce: 'n2', tenantId: 't2', subjectId: 'alice', providerId: 'p1' }), false);

  ledger.issue({ nonce: 'n3', tenantId: 't1', subjectId: 'alice', providerId: 'p1', budget: 1000 });
  now += 5 * 60 * 1000;
  assert.equal(ledger.consume({ nonce: 'n3', tenantId: 't1', subjectId: 'alice', providerId: 'p1' }), false, '过期 nonce 不确认');
});

// ============================== Connector envelope ==============================

const ENVELOPE_SECRET = 'test-connector-envelope-secret';
const envelopeInput = (overrides = {}) => ({
  auth: ALICE,
  taskRunId: 'run-1',
  assignmentId: 'assign-1',
  artifactId: 'artifact-1',
  contentDigest: DIGEST,
  dataScope: ['scope-a'],
  payloadHash: DIGEST,
  policyVersion: 'pol_1',
  policyDigest: DIGEST,
  ...overrides,
});

test('Connector envelope：匿名拒绝、绑定完整、签名可验、默认短 TTL', () => {
  assert.throws(
    () => buildConnectorEnvelope(envelopeInput({ auth: {} }), { secret: ENVELOPE_SECRET }),
    (error) => error instanceof ConnectorEnvelopeError && error.status === 401 && error.code === 'AUTHENTICATION_REQUIRED',
  );
  assert.throws(
    () => buildConnectorEnvelope(envelopeInput({ dataScope: ['*'] }), { secret: ENVELOPE_SECRET }),
    (error) => error.code === 'CONNECTOR_ENVELOPE_INVALID',
  );
  assert.throws(
    () => buildConnectorEnvelope(envelopeInput({ payloadHash: 'not-a-hash' }), { secret: ENVELOPE_SECRET }),
    (error) => error.code === 'CONNECTOR_ENVELOPE_INVALID',
  );

  const envelope = buildConnectorEnvelope(envelopeInput(), { secret: ENVELOPE_SECRET, now: NOW, nonce: 'n1' });
  assert.equal(envelope.principal.subjectId, 'alice');
  assert.equal(envelope.principal.tenantId, 't1');
  assert.equal(Date.parse(envelope.expiresAt) - Date.parse(envelope.issuedAt), CONNECTOR_ENVELOPE_DEFAULT_TTL_MS);
  assert.ok(envelope.signature.startsWith('hmac-sha256:'));
  assert.equal(verifyConnectorEnvelope(envelope, { secret: ENVELOPE_SECRET, now: NOW }).envelopeId, envelope.envelopeId);
});

test('Connector envelope：篡改／过期／跨租户／绑定不一致均拒绝', () => {
  const envelope = buildConnectorEnvelope(envelopeInput(), { secret: ENVELOPE_SECRET, now: NOW, nonce: 'n2' });

  const tampered = { ...envelope, dataScope: ['scope-a', 'scope-b'] };
  assert.throws(() => verifyConnectorEnvelope(tampered, { secret: ENVELOPE_SECRET, now: NOW }), /signature is invalid/);

  assert.throws(
    () => verifyConnectorEnvelope(envelope, { secret: ENVELOPE_SECRET, now: new Date(NOW.getTime() + CONNECTOR_ENVELOPE_DEFAULT_TTL_MS + 1) }),
    (error) => error.code === 'CONNECTOR_ENVELOPE_EXPIRED',
  );
  assert.throws(
    () => verifyConnectorEnvelope(envelope, { secret: ENVELOPE_SECRET, now: NOW, expected: { tenantId: 't2' } }),
    (error) => error.code === 'CONNECTOR_ENVELOPE_TENANT_MISMATCH',
  );
  assert.throws(
    () => verifyConnectorEnvelope(envelope, { secret: ENVELOPE_SECRET, now: NOW, expected: { payloadHash: 'sha256:' + 'd'.repeat(64) } }),
    (error) => error.code === 'CONNECTOR_ENVELOPE_BINDING_MISMATCH',
  );
  assert.throws(
    () => verifyConnectorEnvelope(envelope, { secret: 'other-secret', now: NOW }),
    (error) => error.code === 'CONNECTOR_ENVELOPE_INVALID',
  );
});

test('Connector envelope：日志投影不含签名与 dataScope 明细', () => {
  const envelope = buildConnectorEnvelope(envelopeInput(), { secret: ENVELOPE_SECRET, now: NOW, nonce: 'n3' });
  const log = redactConnectorEnvelopeForLog(envelope);
  assert.equal(log.signature, '[redacted]');
  assert.equal(log.dataScope, undefined, 'dataScope 明细不得进日志');
  assert.ok(String(log.principal.subjectHash).startsWith('sha256:'));
  assert.notEqual(log.principal.subjectHash, 'alice');
  assert.equal(JSON.stringify(log).includes(ENVELOPE_SECRET), false);
});
