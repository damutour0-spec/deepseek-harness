// EAAGP-003 S0 D-01～D-08（li 2026-11-17 拍板）：契约/注册表/错误码/请求投影的单元测试。
// 只读源码与设计包（不连数据库、不启动 Fastify）；运行时依赖不读 .tasks，故用本测试校验快照与设计包一致。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTION_ALIAS_VERSION, ACTION_REGISTRY_SCHEMA_VERSION, AMBIGUOUS_ALIASES, CANONICAL_ACTIONS,
  aliasesOfAction, canonicalActionOf, isDeprecatedAction, isRegisteredAction, permissionGrantsAction, resolveAction,
} from '../src/action-registry.ts';
import { ACTION_REGISTRY_DATA } from '../src/action-registry.data.ts';
import {
  AUTHORIZATION_ENVIRONMENTS, AUTHORIZATION_REQUEST_SCHEMA_VERSION,
  buildAuthorizationRequest, normalizeAuthorizationScope, parseAuthorizationEnvironment, parseResourceSelector,
} from '../src/authorization-request.ts';
import {
  LEGACY_ERROR_CODE_MAP, TARGET_ERROR_CODES, TARGET_ERROR_STATUS, boundaryErrorCode, errorCodeContract, isTargetErrorCode,
} from '../src/error-codes.ts';
import { SEC_APPROVAL_ACTIONS } from '../src/sec-approvals.ts';
import { APPROVAL_STATUS, APPROVAL_STATUS_DB_VALUES, APPROVAL_STATUS_LEGACY_MAP, normalizeApprovalStatus } from '../src/sec-approval-kinds.ts';
import { authzActionRegistryMode } from '../src/policy.ts';
import { IDEMPOTENCY_STATES, IDEMPOTENCY_STATES_DB, IDEMPOTENCY_STATE_CHECK } from '../src/idempotency.ts';
import { findRouteSecurity } from '../src/route-security.ts';
import { assertRouteSecurityRegistry } from '../src/pep.ts';
import { APPLICATION_AUDIT_ACTIONS } from '../src/market/application.ts';
import { SUBSCRIPTION_AUDIT_ACTIONS } from '../src/market/subscription.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REGISTRY_PATH = join(HERE, '../../.tasks/review/EAAGP-003/action-registry.json');

// ============================== D-05 / D-07：Action 注册表 ==============================

test('D-05：governance 快照与设计包 action-registry.json 一致（运行时不读 .tasks）', () => {
  if (!existsSync(REGISTRY_PATH)) return; // 设计包未随仓库分发时跳过（与 route-security-registry 测试同口径）。
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
  assert.equal(ACTION_REGISTRY_SCHEMA_VERSION, registry.schemaVersion);
  assert.equal(ACTION_ALIAS_VERSION, registry.aliasVersion);
  assert.deepEqual(ACTION_REGISTRY_DATA.ambiguousAliases, registry.ambiguousAliases);
  assert.deepEqual(
    ACTION_REGISTRY_DATA.actions.map((item) => item.action),
    registry.actions.map((item) => item.action),
    '快照的 Action 集合与顺序必须与注册表一致（新增 Action 先改注册表再重生成快照）',
  );
  for (const item of registry.actions) {
    const snapshot = ACTION_REGISTRY_DATA.actions.find((candidate) => candidate.action === item.action);
    assert.deepEqual(snapshot.aliases, item.aliases, `${item.action} aliases`);
    assert.equal(snapshot.status, item.status, `${item.action} status`);
    assert.equal(snapshot.risk, item.risk, `${item.action} risk`);
  }
});

test('D-03／D-07／D-08：sweep／withdraw／suspend 均为已登记 canonical Action', () => {
  for (const action of ['sec.approval.sweep', 'sec.approval.withdraw', 'mkt.resource.suspend']) {
    assert.equal(isRegisteredAction(action), true, `${action} must be registered`);
    assert.equal(isDeprecatedAction(action), false, `${action} must be active`);
    assert.ok(CANONICAL_ACTIONS.has(action));
  }
  assert.equal(SEC_APPROVAL_ACTIONS.sweep, 'sec.approval.sweep');
  assert.equal(SEC_APPROVAL_ACTIONS.withdraw, 'sec.approval.withdraw');
  assert.equal(SEC_APPROVAL_ACTIONS.consume, 'sec.approval.consume');
  // D-08：sweep 注册独立 Action 后，路由元数据同步，但调用者口径（admin / automation-operator）不变。
  const sweep = findRouteSecurity('POST', '/api/v1/approvals/expiry/sweep');
  assert.equal(sweep?.security.action, 'sec.approval.sweep');
  assert.equal(findRouteSecurity('POST', '/api/v1/approvals/:approvalId/withdraw')?.security.action, 'sec.approval.withdraw');
});

test('D-05：resolveAction 区分 canonical／唯一别名／歧义别名／未注册', () => {
  const canonical = resolveAction('ast.asset.read');
  assert.equal(canonical.kind, 'canonical');
  assert.equal(canonical.action, 'ast.asset.read');

  const alias = resolveAction('asset.metadata.read');
  assert.equal(alias.kind, 'alias');
  assert.equal(alias.action, 'ast.asset.read');
  assert.equal(alias.alias, 'asset.metadata.read');

  const ambiguous = resolveAction('asset.read');
  assert.equal(ambiguous.kind, 'ambiguous');
  assert.deepEqual([...ambiguous.candidates].sort(), ['ast.definition.read', 'ast.version.read']);

  const unknown = resolveAction('asset.write.everything');
  assert.equal(unknown.kind, 'unregistered');
  assert.equal(resolveAction('').kind, 'unregistered');
  assert.equal(resolveAction(undefined).kind, 'unregistered');
  assert.equal(canonicalActionOf('not-an-action'), null);
  assert.equal(canonicalActionOf('role.execute'), null, '歧义别名不得静默归一');
});

test('D-07：权限点别名在边界归一（调用方持旧串或 canonical 均可）', () => {
  assert.equal(permissionGrantsAction(['sec.resource.revoke.approve'], 'sec.resourcerevocation.approve'), true);
  assert.equal(permissionGrantsAction(['sec.resourcerevocation.approve'], 'sec.resource.revoke.approve'), true);
  assert.equal(permissionGrantsAction(['mkt.resource.revoke.request'], 'mkt.resource.revoke'), true);
  assert.equal(permissionGrantsAction(['mkt.resource.revoke'], 'mkt.resource.revoke'), true);
  assert.equal(permissionGrantsAction(['role.execute'], 'rbr.release.execute'), false, '歧义别名不得匹配');
  assert.equal(permissionGrantsAction([], 'mkt.resource.revoke'), false);
  assert.equal(permissionGrantsAction(undefined, 'mkt.resource.revoke'), false);
  // 注册表里 sweep／withdraw 没有历史别名；审计只用 canonical。
  assert.deepEqual([...aliasesOfAction('sec.approval.sweep')], []);
  assert.deepEqual([...aliasesOfAction('sec.approval.withdraw')], ['approval.withdraw']);
  assert.deepEqual(Object.keys(AMBIGUOUS_ALIASES).sort(), ['asset.read', 'execute', 'role.execute']);
});

test('D-05：/authz/check 自 S2 起默认 enforce；显式 shadow／false 才回退', () => {
  const previousShadow = process.env.AUTHZ_ACTION_REGISTRY_SHADOW;
  const previousEnforce = process.env.AUTHZ_ACTION_REGISTRY_ENFORCE;
  try {
    delete process.env.AUTHZ_ACTION_REGISTRY_SHADOW;
    delete process.env.AUTHZ_ACTION_REGISTRY_ENFORCE;
    assert.equal(authzActionRegistryMode(), 'enforce', 'S2：默认强制 Action 注册校验');
    process.env.AUTHZ_ACTION_REGISTRY_ENFORCE = 'true';
    assert.equal(authzActionRegistryMode(), 'enforce');
    process.env.AUTHZ_ACTION_REGISTRY_ENFORCE = 'false';
    assert.equal(authzActionRegistryMode(), 'shadow');
    delete process.env.AUTHZ_ACTION_REGISTRY_ENFORCE;
    process.env.AUTHZ_ACTION_REGISTRY_SHADOW = 'true';
    assert.equal(authzActionRegistryMode(), 'shadow', 'shadow 白名单用于灰度回退');
    delete process.env.AUTHZ_ACTION_REGISTRY_SHADOW;
    process.env.AUTHZ_ACTION_REGISTRY_ENFORCE = 'ENFORCE-typo';
    assert.equal(authzActionRegistryMode(), 'enforce', '非法值不能静默放宽为 shadow（fail-closed）');
  } finally {
    if (previousShadow === undefined) delete process.env.AUTHZ_ACTION_REGISTRY_SHADOW;
    else process.env.AUTHZ_ACTION_REGISTRY_SHADOW = previousShadow;
    if (previousEnforce === undefined) delete process.env.AUTHZ_ACTION_REGISTRY_ENFORCE;
    else process.env.AUTHZ_ACTION_REGISTRY_ENFORCE = previousEnforce;
  }
});

// ========================= P1-6 / task-94：MKT Application／Subscription Action 决议 =========================

test('P1-6／task-94：Application/Subscription 复用 mkt.grant.*，P2 前不新增 Action kind（含路由登记）', () => {
  // 决议（docs/contracts/phase2-p1-mkt-application-subscription-impl-notes.md §4 D-2）：
  // Action 注册表是 SEC 设计包 `.tasks/review/EAAGP-003/action-registry.json` 的生成快照，
  // 新增 kind 属安全边界变更，P2 前不做。本测试锁定「不新增」与「路由已登记且指向已注册 Action」。
  for (const prefix of ['mkt.application.', 'mkt.subscription.']) {
    assert.equal(
      ACTION_REGISTRY_DATA.actions.some((item) => item.action.startsWith(prefix)),
      false,
      `${prefix}* must not be registered before P2 (reuse mkt.grant.*)`,
    );
  }
  assert.deepEqual({ ...APPLICATION_AUDIT_ACTIONS }, {
    request: 'mkt.grant.request', read: 'mkt.grant.read', manage: 'mkt.grant.manage',
  });
  assert.deepEqual({ ...SUBSCRIPTION_AUDIT_ACTIONS }, {
    request: 'mkt.grant.request', read: 'mkt.grant.read', manage: 'mkt.grant.manage',
  });

  const registered = [
    ['POST', '/api/v1/market/applications', 'mkt.grant.request'],
    ['GET', '/api/v1/market/applications', 'mkt.grant.read'],
    ['GET', '/api/v1/market/applications/:applicationId', 'mkt.grant.read'],
    ['POST', '/api/v1/market/applications/:applicationId/submit', 'mkt.grant.request'],
    ['POST', '/api/v1/market/applications/:applicationId/withdraw', 'mkt.grant.request'],
    ['POST', '/api/v1/market/applications/:applicationId/project', 'mkt.grant.manage'],
    ['POST', '/api/v1/market/subscriptions', 'mkt.grant.manage'],
    ['GET', '/api/v1/market/subscriptions', 'mkt.grant.read'],
    ['GET', '/api/v1/market/subscriptions/:subscriptionId', 'mkt.grant.read'],
    ['POST', '/api/v1/market/subscriptions/:subscriptionId/suspend', 'mkt.grant.manage'],
    ['POST', '/api/v1/market/subscriptions/:subscriptionId/resume', 'mkt.grant.manage'],
    ['POST', '/api/v1/market/subscriptions/:subscriptionId/cancel', 'mkt.grant.manage'],
  ];
  for (const [method, path, action] of registered) {
    const entry = findRouteSecurity(method, path);
    assert.ok(entry, `missing route-security entry ${method} ${path}`);
    assert.equal(entry.security.action, action, `${method} ${path} action`);
    assert.equal(entry.security.principal, 'human');
    assert.equal(entry.security.caller, 'authenticated');
    assert.ok(entry.security.resourceResolver, `${method} ${path} must declare a resourceResolver`);
    assert.equal(isRegisteredAction(action), true, `${action} must be registered`);
    assert.equal(isDeprecatedAction(action), false, `${action} must stay active`);
  }
  // 启动门禁（Action 未注册/Resolver 缺失会直接失败）对本决议同样成立。
  assert.doesNotThrow(() => assertRouteSecurityRegistry());
});

// ============================== D-02：审批状态词表 ==============================

test('D-02：审批目标 8 态；INVALIDATED→STALE、WITHDRAWN→REVOKED；UNKNOWN 只读兼容', () => {
  assert.deepEqual([...APPROVAL_STATUS], [
    'PENDING', 'APPROVED', 'CONSUMED', 'REJECTED', 'EXPIRED', 'REVOKED', 'STALE', 'SUPERSEDED',
  ]);
  assert.deepEqual({ ...APPROVAL_STATUS_LEGACY_MAP }, { INVALIDATED: 'STALE', WITHDRAWN: 'REVOKED' });
  assert.deepEqual([...APPROVAL_STATUS_DB_VALUES], [...APPROVAL_STATUS, 'UNKNOWN']);
  assert.equal(normalizeApprovalStatus('INVALIDATED'), 'STALE');
  assert.equal(normalizeApprovalStatus('WITHDRAWN'), 'REVOKED');
  assert.equal(normalizeApprovalStatus('CONSUMED'), 'CONSUMED');
  assert.equal(normalizeApprovalStatus('UNKNOWN'), null, '历史 UNKNOWN 不再作为新写目标值');
  assert.equal(normalizeApprovalStatus('made-up'), null);
});

// ============================== D-04：对外错误码口径 ==============================

test('D-04：17 类目标码（第 18 类是 202 + execution.state=UNKNOWN，不是错误码）与 HTTP 状态齐备', () => {
  assert.equal(TARGET_ERROR_CODES.length, 17);
  for (const code of TARGET_ERROR_CODES) {
    assert.ok(isTargetErrorCode(code));
    assert.ok([401, 403, 404, 409, 503].includes(TARGET_ERROR_STATUS[code]), `${code} status`);
  }
  assert.deepEqual(Object.keys(LEGACY_ERROR_CODE_MAP).sort(), [
    'APPROVAL_NONCE_CONSUMED', 'APPROVAL_PAYLOAD_HASH_MISMATCH', 'AUTHZ_DENIED',
  ]);
});

test('D-04：默认 legacy 保持旧码（不追加字段）；target 模式返回目标码并保留 legacyCode', () => {
  const previous = process.env.SEC_ERROR_CODE_CONTRACT;
  try {
    delete process.env.SEC_ERROR_CODE_CONTRACT;
    assert.equal(errorCodeContract(), 'legacy');
    assert.deepEqual(boundaryErrorCode('AUTHZ_DENIED'), { code: 'AUTHZ_DENIED', targetCode: 'ACTION_DENIED' });
    assert.deepEqual(boundaryErrorCode('SOMETHING_ELSE'), { code: 'SOMETHING_ELSE' });

    process.env.SEC_ERROR_CODE_CONTRACT = 'target';
    assert.equal(errorCodeContract(), 'target');
    assert.deepEqual(boundaryErrorCode('AUTHZ_DENIED'), { code: 'ACTION_DENIED', legacyCode: 'AUTHZ_DENIED' });
    assert.deepEqual(boundaryErrorCode('APPROVAL_NONCE_CONSUMED'), { code: 'APPROVAL_REPLAYED', legacyCode: 'APPROVAL_NONCE_CONSUMED' });
    assert.deepEqual(boundaryErrorCode('ACTION_NOT_REGISTERED'), { code: 'ACTION_NOT_REGISTERED' });

    process.env.SEC_ERROR_CODE_CONTRACT = 'TARGET-typo';
    assert.equal(errorCodeContract(), 'legacy', '非法值回退 legacy，避免拼写错误改变对外契约');
  } finally {
    if (previous === undefined) delete process.env.SEC_ERROR_CODE_CONTRACT;
    else process.env.SEC_ERROR_CODE_CONTRACT = previous;
  }
});

// ============================== D-01：authorizationRequest ==============================

test('D-01：selector／environment／scope 输入归一', () => {
  assert.deepEqual(parseResourceSelector('asset:asset.1'), { resourceType: 'asset', resourceId: 'asset.1' });
  assert.deepEqual(parseResourceSelector('asset:*'), { resourceType: 'asset', resourceId: '*' });
  assert.deepEqual(parseResourceSelector('asset.only'), { resourceType: 'resource', resourceId: 'asset.only' });
  assert.deepEqual(parseResourceSelector({ type: 'asset', id: 'asset.2' }), { resourceType: 'asset', resourceId: 'asset.2' });
  assert.deepEqual(parseResourceSelector({ resourceType: 'listing', resourceId: 'lst_1' }), { resourceType: 'listing', resourceId: 'lst_1' });
  assert.equal(parseResourceSelector(''), null);
  assert.equal(parseResourceSelector({ type: 'asset' }), null);

  assert.equal(parseAuthorizationEnvironment('prod'), 'prod');
  assert.equal(parseAuthorizationEnvironment(undefined), 'dev');
  assert.equal(parseAuthorizationEnvironment('staging'), null);
  assert.deepEqual([...AUTHORIZATION_ENVIRONMENTS], ['dev', 'test', 'prod']);
  assert.deepEqual(normalizeAuthorizationScope('QMS-READ'), ['QMS-READ']);
  assert.deepEqual(normalizeAuthorizationScope(['QMS-READ', ' MES ']), ['QMS-READ', 'MES']);
  assert.equal(normalizeAuthorizationScope(''), null);
  assert.equal(normalizeAuthorizationScope(null), null);
});

test('D-01：buildAuthorizationRequest 只产出契约七字段，身份从 Principal 派生', () => {
  const request = buildAuthorizationRequest({
    action: 'sec.approval.decide',
    selector: { resourceType: 'approval', resourceId: 'apr.1' },
    environment: 'test',
    scope: 'QMS-READ',
    context: { requestId: 'req_1' },
    tenant: 'tenant-a',
  });
  assert.equal(request.schemaVersion, AUTHORIZATION_REQUEST_SCHEMA_VERSION);
  assert.deepEqual(Object.keys(request).sort(), ['action', 'context', 'environment', 'schemaVersion', 'scope', 'selector', 'tenant']);
  // 身份字段永远不出现在请求里；tenant 只来自 Principal。
  for (const field of ['principal', 'actor', 'user', 'subject', 'requester', 'approver', 'roles', 'tenantIds']) {
    assert.ok(!(field in request), `identity field ${field} must not appear`);
  }
  assert.equal(request.tenant, 'tenant-a');
  // 非 canonical / 非 dev-test-prod 输入直接失败（边界由 policy.ts 返回 400）。
  assert.throws(() => buildAuthorizationRequest({ action: 'read', selector: 'asset:*' }));
  assert.throws(() => buildAuthorizationRequest({ action: 'ast.asset.read', selector: 'asset:*', environment: 'staging' }));
  assert.throws(() => buildAuthorizationRequest({ action: 'ast.asset.read', selector: null }));
});

// ============================== D-06：幂等状态词表 ==============================

test('D-06：IdempotencyRecord state 目标 5 值，一期 FAILED 只读兼容，DB CHECK 文本同值', () => {
  assert.deepEqual([...IDEMPOTENCY_STATES], ['IN_PROGRESS', 'SUCCEEDED', 'FAILED_RETRYABLE', 'FAILED_FINAL', 'UNKNOWN']);
  assert.deepEqual([...IDEMPOTENCY_STATES_DB], [...IDEMPOTENCY_STATES, 'FAILED']);
  const expected = `state IN (${IDEMPOTENCY_STATES_DB.map((state) => `'${state}'`).join(',')})`;
  assert.equal(IDEMPOTENCY_STATE_CHECK, expected);
});
