// RS-4：闭包 PEP 输入边界（纯单测，不连数据库）。
// 证明：5 字段 Principal 投影、aclDecision／decisionSummary 投影、伪造 decisionId 与
// 缺 obligations 等必填字段的对象都在进入 PEP/PDP 之前被拒绝；跨租户 consume 由 PEP
// 租户绑定拒绝；PDP 返回不完整 Decision 时 fail-closed 且不落 Decision/快照。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACL_DECISION_FIELDS,
  CLOSURE_CONSUME_PEP_ROUTE_ID,
  DECISION_FULL_FIELDS,
  DECISION_SUMMARY_FIELDS,
  OBLIGATION_FIELDS,
  PRINCIPAL_FULL_FIELDS,
  PRINCIPAL_SUMMARY_FIELDS,
  ROLE_CLOSURE_CONSUME_ACTION,
  assertCompleteDecision,
  assertCompletePrincipal,
  authorizeClosureConsume,
  deriveClosureConsumePrincipal,
  rejectCallerSuppliedAuthorizationInput,
} from '../src/dependencies/role-closure-pep.ts';

const VERSION_A = 'asset.rs4.a@1.0.0';
const AUTH_A = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

function requestWith(auth = AUTH_A) {
  return {
    id: 'req_rs4_unit_1',
    method: 'POST',
    routeOptions: { url: '/api/v1/asset-versions/batch-consume-check' },
    params: {},
    query: {},
    auth,
  };
}

function fiveFieldPrincipal(overrides = {}) {
  return {
    schemaVersion: 'principal-v1',
    kind: 'service',
    subjectId: 'rbr-rolesvc',
    tenantIds: ['tenant-a'],
    selectedTenantId: 'tenant-a',
    ...overrides,
  };
}

function completeDecision(overrides = {}) {
  return {
    schemaVersion: 'decision-v1',
    effect: 'PERMIT',
    reasonCode: 'EXPLICIT_ALLOW',
    decisionId: 'dec_rs4_unit_001',
    policyVersion: 'pol_0000000000000000',
    policyDigest: 'sha256:' + 'a'.repeat(64),
    evaluatedAt: '2026-12-21T02:00:00.000Z',
    resourceDigest: 'sha256:' + 'b'.repeat(64),
    requestHash: 'sha256:' + 'c'.repeat(64),
    cacheKey: null,
    cacheExpiresAt: null,
    obligations: {
      approvalRequired: false,
      onlineRequired: false,
      leaseRequired: false,
      mfaRequired: false,
      auditProfile: 'metadata',
      redactionProfile: 'none',
    },
    ...overrides,
  };
}

const dummyDb = { query: async () => ({ rows: [] }) };

test('RS-4 字段集：12 字段 Principal/Decision、5 字段投影、obligations 必填子字段', () => {
  assert.equal(PRINCIPAL_FULL_FIELDS.length, 12);
  assert.equal(DECISION_FULL_FIELDS.length, 12);
  assert.equal(PRINCIPAL_SUMMARY_FIELDS.length, 5);
  assert.equal(DECISION_SUMMARY_FIELDS.length, 5);
  assert.equal(ACL_DECISION_FIELDS.length, 5);
  assert.equal(OBLIGATION_FIELDS.length, 6);
  assert.equal(ROLE_CLOSURE_CONSUME_ACTION, 'ast.version.consume');
  assert.equal(CLOSURE_CONSUME_PEP_ROUTE_ID, 'asset.closure.consume');
});

test('RS-4 Principal：服务端从认证上下文派生 12 字段；5 字段投影 403', () => {
  const principal = deriveClosureConsumePrincipal(requestWith(), 'tenant-a');
  assert.ok(principal);
  for (const field of PRINCIPAL_FULL_FIELDS) assert.ok(Object.prototype.hasOwnProperty.call(principal, field), field);
  assert.equal(principal.schemaVersion, 'principal-v1');
  assert.equal(principal.kind, 'human');
  assert.equal(principal.subjectId, 'u.owner-a');
  assert.deepEqual(principal.tenantIds, ['tenant-a']);
  assert.equal(principal.selectedTenantId, 'tenant-a');
  assert.ok(principal.authn && typeof principal.authn.method === 'string');
  assert.equal(principal.runtimeBinding, null);

  // 5 字段摘要不是 12 字段 Principal，不能进入 PEP。
  assert.throws(() => assertCompletePrincipal(fiveFieldPrincipal()), (error) => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'PRINCIPAL_PROJECTION_FORBIDDEN');
    assert.equal(error.details.missingFields.length, 7);
    return true;
  });
  // 无认证主体 → null（路由 401）。
  assert.equal(deriveClosureConsumePrincipal(requestWith({}), 'tenant-a'), null);
  // selectedTenantId 不在权威成员集合内 → 403 租户绑定失败。
  assert.throws(
    () => assertCompletePrincipal({ ...principal, selectedTenantId: 'tenant-b' }),
    (error) => error.status === 403 && error.code === 'PRINCIPAL_OVERRIDE_FORBIDDEN' && error.details.reason === 'PRINCIPAL_TENANT_SELECTION_INVALID',
  );
});

test('RS-4 请求体：5 字段主体／Decision 投影／伪造 decisionId／缺 obligations 均在 PEP 之前拒绝', () => {
  // 合法请求体（仅业务字段）不抛。
  rejectCallerSuppliedAuthorizationInput({
    schemaVersion: 'role-closure-request-v1',
    versionIds: [VERSION_A],
    knowledgeSnapshotIds: [],
    consumerContext: { rolePackageId: 'rp.unit', purpose: 'role_package_create' },
    requestId: 'req_unit_ok',
  });

  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({ principal: fiveFieldPrincipal() }),
    (error) => error.status === 403 && error.code === 'PRINCIPAL_OVERRIDE_FORBIDDEN'
      && error.details.field === 'principal' && error.details.projection === true,
  );
  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({ principalSummary: fiveFieldPrincipal() }),
    (error) => error.status === 403 && error.code === 'PRINCIPAL_OVERRIDE_FORBIDDEN' && error.details.field === 'principalSummary',
  );
  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({ kind: 'service', subjectId: 'rbr-rolesvc', tenantIds: ['tenant-a'], selectedTenantId: 'tenant-a' }),
    (error) => error.status === 403 && error.code === 'PRINCIPAL_OVERRIDE_FORBIDDEN' && error.details.field === 'kind',
  );

  // 5 字段 aclDecision 不能当完整 Decision 提交。
  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({
      aclDecision: { versionId: VERSION_A, action: 'ast.version.consume', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_acl_fake' },
    }),
    (error) => error.status === 403 && error.code === 'DECISION_PROJECTION_FORBIDDEN'
      && error.details.field === 'aclDecision' && error.details.projection === true
      && error.details.missingFields.includes('schemaVersion') && error.details.missingFields.includes('obligations'),
  );
  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({
      decisionSummary: { effect: 'PERMIT', decisionId: 'dec_summary_fake', reasonCode: 'OWNER_SAME_TENANT', policyVersion: 'pol_x', policyDigest: 'sha256:' + 'd'.repeat(64) },
    }),
    (error) => error.status === 403 && error.code === 'DECISION_PROJECTION_FORBIDDEN' && error.details.field === 'decisionSummary',
  );
  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({ decisionId: 'dec_forged' }),
    (error) => error.status === 403 && error.code === 'DECISION_OVERRIDE_FORBIDDEN' && error.details.field === 'decisionId',
  );
  // 完整 12 字段 Decision 仍不能由调用方提交。
  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({ decision: completeDecision() }),
    (error) => error.status === 403 && error.code === 'DECISION_OVERRIDE_FORBIDDEN' && error.details.field === 'decision',
  );
  // 缺 obligations → 400，不进入 PEP。
  const withoutObligations = completeDecision();
  delete withoutObligations.obligations;
  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({ decision: withoutObligations }),
    (error) => error.status === 400 && error.code === 'DECISION_INPUT_INCOMPLETE'
      && error.details.field === 'decision'
      && error.details.missingFields.includes('obligations')
      && error.details.missingFields.includes('obligations.approvalRequired'),
  );
  // 把 5 字段 aclDecision 投影直接当作完整 Decision 提交 → 400，不进入 PEP。
  const aclProjectionAsDecision = {
    versionId: VERSION_A,
    action: 'ast.version.consume',
    effect: 'PERMIT',
    reasonCode: 'OWNER_SAME_TENANT',
    decisionId: 'dec_acl_fake_001',
  };
  assert.throws(
    () => rejectCallerSuppliedAuthorizationInput({ decision: aclProjectionAsDecision }),
    (error) => error.status === 400 && error.code === 'DECISION_INPUT_INCOMPLETE'
      && error.details.field === 'decision'
      && error.details.missingFields.includes('schemaVersion')
      && error.details.missingFields.includes('obligations'),
  );
});

test('RS-4 Decision 完整性：缺 obligations 的 caller/PDP Decision 都被拒绝', () => {
  const withoutObligations = completeDecision();
  delete withoutObligations.obligations;
  assert.throws(
    () => assertCompleteDecision(withoutObligations, { source: 'caller' }),
    (error) => error.status === 400 && error.code === 'DECISION_INPUT_INCOMPLETE' && error.details.missingFields.includes('obligations'),
  );
  // 5 字段 aclDecision 投影也不能当完整 Decision 使用。
  assert.throws(
    () => assertCompleteDecision(
      { versionId: VERSION_A, action: 'ast.version.consume', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_acl_fake_001' },
      { source: 'caller' },
    ),
    (error) => error.status === 400 && error.code === 'DECISION_INPUT_INCOMPLETE' && error.details.missingFields.includes('obligations'),
  );
  assert.throws(
    () => assertCompleteDecision(withoutObligations, { source: 'pdp' }),
    (error) => error.status === 503 && error.code === 'AUTHORIZATION_UNAVAILABLE'
      && error.details.missingFields.includes('obligations'),
  );
  const missingAuditProfile = completeDecision({
    obligations: { ...completeDecision().obligations, auditProfile: undefined },
  });
  delete missingAuditProfile.obligations.auditProfile;
  assert.throws(
    () => assertCompleteDecision(missingAuditProfile, { source: 'pdp' }),
    (error) => error.status === 503 && error.details.missingFields.includes('obligations.auditProfile'),
  );
  assert.equal(assertCompleteDecision(completeDecision()).effect, 'PERMIT');
});

test('RS-4 PEP 边界：5 字段 Principal 不调用 PDP；PDP 返回缺 obligations 的 Decision 不落库', async () => {
  const evaluated = [];
  const recorded = [];
  const evaluate = async (_db, principal, input) => {
    evaluated.push({ principal, input });
    return { decision: completeDecision(), filterScope: null };
  };
  const record = async (...args) => { recorded.push(args); };

  // 5 字段 Principal：在 PEP 边界 403，未调用 PDP。
  await assert.rejects(
    authorizeClosureConsume(dummyDb, requestWith(), {
      principal: fiveFieldPrincipal(),
      targets: [{ versionId: VERSION_A, ownerTenantId: 'tenant-a' }],
      requestHash: 'sha256:' + 'e'.repeat(64),
    }, { evaluate, record }),
    (error) => error.status === 403 && error.code === 'PRINCIPAL_PROJECTION_FORBIDDEN',
  );
  assert.equal(evaluated.length, 0);
  assert.equal(recorded.length, 0);

  // PDP 返回缺 obligations 的 Decision：503 fail-closed，不写 authorization_decisions。
  const incomplete = completeDecision();
  delete incomplete.obligations;
  await assert.rejects(
    authorizeClosureConsume(dummyDb, requestWith(), {
      principal: deriveClosureConsumePrincipal(requestWith(), 'tenant-a'),
      targets: [{ versionId: VERSION_A, ownerTenantId: 'tenant-a' }],
      requestHash: 'sha256:' + 'f'.repeat(64),
    }, { evaluate: async () => ({ decision: incomplete, filterScope: null }), record }),
    (error) => error.status === 503 && error.code === 'AUTHORIZATION_UNAVAILABLE'
      && error.details.missingFields.includes('obligations'),
  );
  assert.equal(recorded.length, 0);
});

test('RS-4 PEP：同租户逐根 PDP 求值并投影；跨租户由 PEP 租户绑定拒绝且不调用 PDP', async () => {
  const principal = deriveClosureConsumePrincipal(requestWith(), 'tenant-a');
  const evaluated = [];
  const recorded = [];
  const requestHash = 'sha256:' + '1'.repeat(64);
  const evaluate = async (_db, evaluatedPrincipal, input) => {
    evaluated.push({ principal: evaluatedPrincipal, input });
    return { decision: completeDecision({ reasonCode: 'EXPLICIT_ALLOW', decisionId: 'dec_rs4_allow_1' }), filterScope: null };
  };
  const record = async (db, req, scopedPrincipal, decision, action, resource) => {
    recorded.push({ scopedPrincipal, decision, action, resource });
  };

  const outcome = await authorizeClosureConsume(dummyDb, requestWith(), {
    principal,
    targets: [{ versionId: VERSION_A, ownerTenantId: 'tenant-a' }],
    requestHash,
  }, { evaluate, record });
  assert.equal(evaluated.length, 1);
  assert.equal(evaluated[0].input.action, 'ast.version.consume');
  assert.equal(evaluated[0].input.resource, `asset-version:${VERSION_A}`);
  assert.equal(evaluated[0].input.selectedTenantId, 'tenant-a');
  assert.equal(evaluated[0].input.scope, 'tenant-a');
  assert.equal(evaluated[0].input.requestHash, requestHash);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].action, 'ast.version.consume');
  assert.equal(recorded[0].resource, `asset-version:${VERSION_A}`);
  assert.equal(recorded[0].scopedPrincipal.selectedTenantId, 'tenant-a');
  assert.deepEqual(outcome.consumeDecisions, [{
    versionId: VERSION_A,
    effect: 'PERMIT',
    decisionId: 'dec_rs4_allow_1',
    policyVersion: 'pol_0000000000000000',
    policyDigest: 'sha256:' + 'a'.repeat(64),
    reasonCode: 'EXPLICIT_ALLOW',
  }]);
  assert.deepEqual(outcome.aclDecisions, [{
    versionId: VERSION_A,
    action: 'ast.version.consume',
    effect: 'PERMIT',
    reasonCode: 'EXPLICIT_ALLOW',
    decisionId: 'dec_rs4_allow_1',
  }]);

  // 跨租户 root：PEP 租户绑定直接拒绝，不调用 PDP、不落 Decision。
  evaluated.length = 0;
  recorded.length = 0;
  await assert.rejects(
    authorizeClosureConsume(dummyDb, requestWith(), {
      principal,
      targets: [{ versionId: 'asset.rs4.b@1.0.0', ownerTenantId: 'tenant-b' }],
      requestHash,
    }, { evaluate, record }),
    (error) => {
      assert.equal(error.status, 403);
      assert.equal(error.code, 'CONSUME_DENIED');
      assert.equal(error.details.failedVersionId, 'asset.rs4.b@1.0.0');
      assert.equal(error.details.reasonCode, 'CROSS_TENANT_CONSUME_NOT_SHAREABLE');
      assert.equal(error.details.source, 'pep-tenant-binding');
      assert.equal(error.decisionId, undefined);
      return true;
    },
  );
  assert.equal(evaluated.length, 0);
  assert.equal(recorded.length, 0);

  // 多租户成员显式选择 tenant-a 时，owner 为 tenant-b 的 root 仍在有效 scope 之外 → 拒绝。
  const multiAuth = { userId: 'u.multi', roles: ['operator'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-a' };
  const multiPrincipal = deriveClosureConsumePrincipal(requestWith(multiAuth), 'tenant-a');
  await assert.rejects(
    authorizeClosureConsume(dummyDb, requestWith(multiAuth), {
      principal: multiPrincipal,
      targets: [{ versionId: 'asset.rs4.b@1.0.0', ownerTenantId: 'tenant-b' }],
      requestHash,
      scopeTenants: ['tenant-a'],
    }, { evaluate, record }),
    (error) => error.status === 403 && error.code === 'CONSUME_DENIED'
      && error.details.reasonCode === 'CROSS_TENANT_CONSUME_NOT_SHAREABLE',
  );
  assert.equal(evaluated.length, 0);
  assert.equal(recorded.length, 0);
});

test('RS-4 PEP：PDP DENY 带真实 decisionId 失败；PDP 不可用 503；均不返回部分许可', async () => {
  const principal = deriveClosureConsumePrincipal(requestWith(), 'tenant-a');
  const requestHash = 'sha256:' + '2'.repeat(64);
  const recorded = [];
  const record = async (_db, _req, _principal, decision, action, resource) => {
    recorded.push({ decision, action, resource });
  };

  // PDP DENY
  const denyDecision = completeDecision({ effect: 'DENY', reasonCode: 'NO_MATCHING_POLICY', decisionId: 'dec_rs4_deny_1' });
  await assert.rejects(
    authorizeClosureConsume(dummyDb, requestWith(), {
      principal,
      targets: [
        { versionId: VERSION_A, ownerTenantId: 'tenant-a' },
        { versionId: 'asset.rs4.z@1.0.0', ownerTenantId: 'tenant-a' },
      ],
      requestHash,
    }, {
      evaluate: async (_db, _principal, input) => ({
        decision: input.resource.endsWith(VERSION_A)
          ? completeDecision({ decisionId: 'dec_rs4_allow_2' })
          : denyDecision,
        filterScope: null,
      }),
      record,
    }),
    (error) => {
      assert.equal(error.status, 403);
      assert.equal(error.code, 'CONSUME_DENIED');
      assert.equal(error.decisionId, 'dec_rs4_deny_1');
      assert.equal(error.details.failedVersionId, 'asset.rs4.z@1.0.0');
      assert.equal(error.details.reasonCode, 'NO_MATCHING_POLICY');
      assert.equal(error.details.source, 'pdp');
      assert.deepEqual(error.details.deniedVersionIds, ['asset.rs4.z@1.0.0']);
      return true;
    },
  );
  // 逐根求值：两个 root 都有真实 Decision 落库（先 PERMIT 后 DENY），但整体失败、不返回部分许可。
  assert.equal(recorded.length, 2);
  assert.equal(recorded[0].decision.decisionId, 'dec_rs4_allow_2');
  assert.equal(recorded[1].decision.decisionId, 'dec_rs4_deny_1');

  // PDP 不可用 → 503，不落 Decision。
  const downRecorded = [];
  await assert.rejects(
    authorizeClosureConsume(dummyDb, requestWith(), {
      principal,
      targets: [{ versionId: VERSION_A, ownerTenantId: 'tenant-a' }],
      requestHash,
    }, {
      evaluate: async () => { throw new Error('policy storage down'); },
      record: async (...args) => { downRecorded.push(args); },
    }),
    (error) => error.status === 503 && error.code === 'AUTHORIZATION_UNAVAILABLE',
  );
  assert.equal(downRecorded.length, 0);
});
