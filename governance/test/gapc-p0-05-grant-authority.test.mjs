// GAPC-P0-05：Decision 把 Grant 当前 epoch 当作输入（撤权/过期 → 新 DENY；旧 ALLOW 不重放；
// PDP 不可达 fail-closed；缓存键含 tenant/grant/epoch/action/digest/策略版本；Grant 单一权威读取）。
//
// 真实性边界：本文件是**进程内 fake DB** 单元测试（不连 PostgreSQL、不触达真实 Grant 写入方），
// 用于证明判定/缓存/证据路径的语义；真实 `market_grant`/`authorization_decisions` 落库与查询见
// `gapc-p0-05-grant-decisions-db.test.mjs`（embedded-postgres + 真实迁移）。夹具不是生产验收。
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';
import {
  DECISION_CACHE_KEY_VERSION,
  DecisionCache,
  decisionCacheKey,
  resetRouteDecisionCache,
} from '../src/decision-cache.ts';
import { buildPrincipal, evaluateDecision } from '../src/pdp.ts';
import { evaluateToolDecision } from '../src/tools/tool-invocation.ts';
import { registerRoutePep } from '../src/pep.ts';
import {
  GRANT_DENY_POLICY_CATALOG,
  GRANT_DENY_POLICY_IDS,
  P06_GRANT_SNAPSHOT_FIELD_MAP,
  evaluateGrantAuthority,
  grantAuthoritySnapshotDigest,
  grantDenyPolicyIdOf,
  normalizeGrantCapabilities,
  projectAuthoritativeGrant,
  queryGrantDecisionEvidence,
  readAuthoritativeGrant,
} from '../src/grant-authority.ts';
import { loadDecisionPolicySnapshot } from '../src/decision-policy-snapshot.ts';
import { buildPolicySnapshot } from '../src/task-definition.ts';
import { canonicalCapabilities, effectiveGrantStatus } from '../src/market/grant.ts';

const D = (c) => `sha256:${c.repeat(64)}`;
const TENANT = 't1';
const GRANT_ID = 'agr.p005.unit.1';
const ALICE = { userId: 'alice', roles: ['operator'], tenantIds: [TENANT], defaultTenantId: TENANT };
const PAST = new Date(Date.now() - 3600_000).toISOString();
const FUTURE = new Date(Date.now() + 3600_000).toISOString();

const CAPABILITIES = {
  skills: [{ skillId: 'skill.a', version: '1.0.0', contentDigest: D('a') }],
  tools: [
    { toolId: 'tool.erp', version: '2.0.0', schemaDigest: D('b'), executionMode: 'GATEWAY' },
    { toolId: 'tool.qms', version: '1.0.1', schemaDigest: null, executionMode: 'LOCAL' },
  ],
  knowledge: [{ knowledgeId: 'kb.1', version: '1.0.0', contentDigest: D('c') }],
  contexts: [{ contextRef: 'ctx.1', version: '1.0.0' }],
  dataScopes: ['QMS-READ', 'ERP-READ'],
};

function ertRow(overrides = {}) {
  return {
    grant_id: GRANT_ID,
    tenant_id: TENANT,
    status: 'ACTIVE',
    subject_type: 'ORG_POSITION',
    subject_json: { orgPositionIds: ['pos.a', 'pos.b'] },
    subject_digest: D('1'),
    listing_id: 'lst.p005',
    revision_no: '3',
    revision_digest: D('4'),
    role_package_id: 'rpkg.p005',
    package_digest: D('5'),
    release_id: 'rel.p005',
    release_content_digest: D('6'),
    allowed_capabilities: CAPABILITIES,
    capability_digest: D('7'),
    environment_constraints: {},
    effective_at: PAST,
    expires_at: FUTURE,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: null,
    revocation_epoch: 2,
    revision: 5,
    ...overrides,
  };
}

/** 与 decision-cache.test 同形的内存池：policy 快照/匹配 + market_grant 读取 + 决策/审计写入。 */
function makePool(options = {}) {
  const state = {
    policies: options.policies ?? [
      { id: 7, subject: 'operator', resource: 'market-session:*', action: 'mkt.session.read', data_scope: null, effect: 'allow' },
    ],
    grants: new Map(),
    calls: [],
    decisionInserts: [],
    auditInserts: [],
    evidenceRows: options.evidenceRows ?? [],
    grantError: options.grantError ?? null,
    policyError: options.policyError ?? null,
  };
  if (options.grant) state.grants.set(`${options.grant.tenant_id}\u0000${options.grant.grant_id}`, options.grant);
  const query = async (sql, args = []) => {
    state.calls.push({ sql, args });
    if (sql.startsWith('INSERT INTO authorization_decisions')) { state.decisionInserts.push({ sql, args }); return { rows: [], rowCount: 1 }; }
    if (sql.startsWith('INSERT INTO authz_log')) { state.auditInserts.push({ sql, args }); return { rows: [], rowCount: 1 }; }
    if (sql.includes('FROM authorization_decisions')) return { rows: state.evidenceRows };
    if (sql.includes('FROM market_grant')) {
      if (state.grantError) throw state.grantError;
      const [grantId, tenantId] = args;
      const row = state.grants.get(`${tenantId}\u0000${grantId}`);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (sql.includes('FROM policy') && sql.includes('ORDER BY id')) {
      if (state.policyError) throw state.policyError;
      return { rows: state.policies.map((row) => ({ ...row })) };
    }
    if (sql.includes('FROM policy')) {
      if (state.policyError) throw state.policyError;
      const [subjects, resource, action, scope] = args;
      const allowedSubjects = Array.isArray(subjects) ? subjects : [];
      return {
        rows: state.policies
          .filter((row) => {
            if (!allowedSubjects.includes(row.subject)) return false;
            const pattern = String(row.resource ?? '*').replace(/\*/g, '%');
            const regex = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`);
            if (!regex.test(String(resource))) return false;
            if (row.action !== '*' && row.action !== action) return false;
            return row.data_scope === null || row.data_scope === undefined || row.data_scope === '*' || row.data_scope === scope;
          })
          .map((row) => ({ id: row.id, effect: row.effect, data_scope: row.data_scope ?? null })),
      };
    }
    throw new Error(`unexpected query: ${sql}`);
  };
  return { state, query, connect: async () => ({ query, release: () => {} }) };
}

const principalOf = () => buildPrincipal(ALICE);
const sessionInput = (overrides = {}) => ({
  action: 'mkt.session.read',
  resource: 'market-session:ses.1',
  requestHash: D('e'),
  selectedTenantId: TENANT,
  grantId: GRANT_ID,
  ...overrides,
});

beforeEach(() => {
  resetRouteDecisionCache();
  delete process.env.AUTHZ_DECISION_CACHE_MODE;
});
afterEach(() => {
  resetRouteDecisionCache();
  delete process.env.AUTHZ_DECISION_CACHE_MODE;
});

/* ====================== 1. Grant 权威读取 / 快照 / 判定 ====================== */

test('Grant 权威读取：只读 SELECT + 租户隔离 + 快照字段对齐 P0-06', async () => {
  const pool = makePool({ grant: ertRow() });
  const snapshot = await readAuthoritativeGrant(pool, { grantId: GRANT_ID, tenantId: TENANT });

  assert.ok(snapshot);
  // 只读：唯一一次查询是 SELECT，且按 (grant_id, tenant_id) 过滤。
  assert.equal(pool.state.calls.length, 1);
  assert.match(pool.state.calls[0].sql, /^SELECT \* FROM market_grant WHERE grant_id=\$1 AND tenant_id=\$2$/);
  assert.doesNotMatch(pool.state.calls[0].sql, /\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/i);
  assert.deepEqual(pool.state.calls[0].args, [GRANT_ID, TENANT]);

  // P0-06 对齐字段（AC-M3 §1.1 / §3.1）：grant_id/status/revocation_epoch/release/tenant/subject/
  // allowed capabilities/revision/期限 全部在快照上。
  for (const field of [
    'grantId', 'tenantId', 'status', 'effectiveStatus', 'active', 'revocationEpoch', 'revision',
    'releaseId', 'releaseContentDigest', 'subjectType', 'subject', 'subjectDigest',
    'allowedCapabilities', 'capabilityRefs', 'capabilityDigest', 'effectiveAt', 'expiresAt', 'expired', 'digest',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(snapshot, field), `grantSnapshot 缺字段 ${field}`);
  }
  // P0-06 快照列 → 本快照字段的映射表逐项可解析（subject_id 为 Assignment 维度）。
  for (const [column, camel] of Object.entries(P06_GRANT_SNAPSHOT_FIELD_MAP)) {
    if (camel === 'subject.orgPositionIds[]') {
      assert.ok(Array.isArray(snapshot.subject.orgPositionIds) && snapshot.subject.orgPositionIds.length > 0, `${column} 映射缺失`);
      continue;
    }
    assert.ok(Object.prototype.hasOwnProperty.call(snapshot, camel), `${column} → ${camel} 映射缺失`);
  }
  assert.equal(snapshot.grantId, GRANT_ID);
  assert.equal(snapshot.tenantId, TENANT);
  assert.equal(snapshot.status, 'ACTIVE');
  assert.equal(snapshot.effectiveStatus, 'ACTIVE');
  assert.equal(snapshot.active, true);
  assert.equal(snapshot.revocationEpoch, 2);
  assert.equal(snapshot.revision, 5);
  assert.equal(snapshot.releaseId, 'rel.p005');
  assert.equal(snapshot.releaseContentDigest, D('6'));
  assert.deepEqual(snapshot.subject, { type: 'ORG_POSITION', orgPositionIds: ['pos.a', 'pos.b'], digest: D('1') });
  assert.deepEqual(snapshot.capabilityRefs.tools, ['tool.erp@2.0.0', 'tool.qms@1.0.1']);
  assert.deepEqual(snapshot.capabilityRefs.knowledge, ['kb.1@1.0.0']);
  assert.deepEqual(snapshot.capabilityRefs.dataScopes, ['ERP-READ', 'QMS-READ']);
  const { digest, ...snapshotWithoutDigest } = snapshot;
  assert.equal(snapshot.digest, grantAuthoritySnapshotDigest(snapshotWithoutDigest));

  // 租户隔离：另一租户 / 不存在 → null（不泄露另一租户对象存在性）。
  assert.equal(await readAuthoritativeGrant(pool, { grantId: GRANT_ID, tenantId: 't2' }), null);
  assert.equal(await readAuthoritativeGrant(pool, { grantId: 'missing', tenantId: TENANT }), null);
  // 缺参不查库。
  const before = pool.state.calls.length;
  assert.equal(await readAuthoritativeGrant(pool, { grantId: '', tenantId: TENANT }), null);
  assert.equal(pool.state.calls.length, before);

  // 读库错误向上抛（调用方 fail-closed）。
  const broken = makePool({ grantError: new Error('grant store down') });
  await assert.rejects(() => readAuthoritativeGrant(broken, { grantId: GRANT_ID, tenantId: TENANT }), /grant store down/);
});

test('Grant 快照摘要：同一行在不同读取时刻 digest 稳定（派生状态不入摘要）', () => {
  const row = ertRow({ expires_at: new Date(Date.now() + 5_000).toISOString() });
  const now = new Date();
  const before = projectAuthoritativeGrant(row, now);
  const later = projectAuthoritativeGrant(row, new Date(now.getTime() + 10_000));
  assert.equal(before.digest, later.digest, 'Grant 行事实不变 → 摘要不变');
  assert.equal(before.active, true);
  assert.equal(before.effectiveStatus, 'ACTIVE');
  assert.equal(later.active, false);
  assert.equal(later.effectiveStatus, 'EXPIRED');
});

test('Grant 判定：ACTIVE/过期/撤销/非 ACTIVE/未生效/不存在/无租户 → 对应原因 + 策略 ID', () => {
  const now = new Date();
  const valid = evaluateGrantAuthority(projectAuthoritativeGrant(ertRow(), now), { expectedTenantId: TENANT, now });
  assert.equal(valid.valid, true);
  assert.equal(valid.reasonCode, 'GRANT_ACTIVE');
  assert.equal(valid.policyId, null);

  const cases = [
    ['ACTIVE expired', ertRow({ expires_at: new Date(now.getTime() - 1000).toISOString() }), 'GRANT_EXPIRED', GRANT_DENY_POLICY_IDS.GRANT_EXPIRED],
    ['status EXPIRED', ertRow({ status: 'EXPIRED' }), 'GRANT_EXPIRED', GRANT_DENY_POLICY_IDS.GRANT_EXPIRED],
    ['REVOKED (status)', ertRow({ status: 'REVOKED', revoked_at: now.toISOString() }), 'GRANT_REVOKED', GRANT_DENY_POLICY_IDS.GRANT_REVOKED],
    ['ACTIVE but revoked_at set', ertRow({ revoked_at: now.toISOString() }), 'GRANT_REVOKED', GRANT_DENY_POLICY_IDS.GRANT_REVOKED],
    ['DRAFT', ertRow({ status: 'DRAFT' }), 'GRANT_NOT_ACTIVE', GRANT_DENY_POLICY_IDS.GRANT_NOT_ACTIVE],
    ['PENDING_APPROVAL', ertRow({ status: 'PENDING_APPROVAL' }), 'GRANT_NOT_ACTIVE', GRANT_DENY_POLICY_IDS.GRANT_NOT_ACTIVE],
    ['REJECTED', ertRow({ status: 'REJECTED' }), 'GRANT_NOT_ACTIVE', GRANT_DENY_POLICY_IDS.GRANT_NOT_ACTIVE],
    ['SUPERSEDED', ertRow({ status: 'SUPERSEDED' }), 'GRANT_NOT_ACTIVE', GRANT_DENY_POLICY_IDS.GRANT_NOT_ACTIVE],
    ['not yet effective', ertRow({ effective_at: new Date(now.getTime() + 3600_000).toISOString() }), 'GRANT_NOT_ACTIVE', GRANT_DENY_POLICY_IDS.GRANT_NOT_ACTIVE],
  ];
  for (const [label, row, reason, policyId] of cases) {
    const result = evaluateGrantAuthority(projectAuthoritativeGrant(row, now), { expectedTenantId: TENANT, now });
    assert.equal(result.valid, false, label);
    assert.equal(result.reasonCode, reason, label);
    assert.equal(result.policyId, policyId, label);
  }

  const notFound = evaluateGrantAuthority(null, { expectedTenantId: TENANT, now });
  assert.equal(notFound.valid, false);
  assert.equal(notFound.reasonCode, 'GRANT_NOT_FOUND');
  assert.equal(notFound.policyId, 'pol.grant.not_found.deny');

  const otherTenant = evaluateGrantAuthority(projectAuthoritativeGrant(ertRow({ tenant_id: 't2' }), now), { expectedTenantId: TENANT, now });
  assert.equal(otherTenant.reasonCode, 'GRANT_NOT_FOUND', '跨租户按不存在处理，不泄露存在性');
  assert.equal(otherTenant.policyId, 'pol.grant.not_found.deny');

  const noTenant = evaluateGrantAuthority(projectAuthoritativeGrant(ertRow(), now), { expectedTenantId: null, now });
  assert.equal(noTenant.reasonCode, 'GRANT_TENANT_REQUIRED');
  assert.equal(noTenant.policyId, 'pol.grant.tenant_required.deny');

  // Policy ID 目录：P0-07 可按 Decision/environment.policyId 引用。
  assert.equal(grantDenyPolicyIdOf('GRANT_REVOKED'), 'pol.grant.revoked.stop');
  assert.equal(grantDenyPolicyIdOf('GRANT_ACTIVE'), null);
  assert.equal(grantDenyPolicyIdOf('SOMETHING_ELSE'), null);
  assert.deepEqual(
    GRANT_DENY_POLICY_CATALOG.map((entry) => entry.reasonCode).sort(),
    ['GRANT_EXPIRED', 'GRANT_NOT_ACTIVE', 'GRANT_NOT_FOUND', 'GRANT_REVOKED', 'GRANT_SUBJECT_MISMATCH', 'GRANT_TENANT_REQUIRED'],
  );
  assert.equal(GRANT_DENY_POLICY_CATALOG.find((entry) => entry.reasonCode === 'GRANT_REVOKED').policyId, 'pol.grant.revoked.stop');
  assert.equal(GRANT_DENY_POLICY_CATALOG.find((entry) => entry.reasonCode === 'GRANT_REVOKED').consumerGuidance, 'STOP_SESSION_AND_REVOKE_LEASE');
  assert.equal(GRANT_DENY_POLICY_CATALOG.find((entry) => entry.reasonCode === 'GRANT_SUBJECT_MISMATCH').policyId, 'pol.grant.subject_mismatch.deny');
  assert.equal(GRANT_DENY_POLICY_CATALOG.find((entry) => entry.reasonCode === 'GRANT_SUBJECT_MISMATCH').consumerGuidance, 'DENY_ONLY');
});

test('item 179：Grant 主体核对——Grant 岗位 ∈ 调用者/会话岗位集合；不匹配 DENY_ONLY；撤权/过期仍优先 STOP', () => {
  const now = new Date();
  const snapshot = projectAuthoritativeGrant(ertRow(), now);
  // Grant 岗位 ['pos.a','pos.b']；调用者岗位集合需包含全部 Grant 岗位。
  assert.equal(evaluateGrantAuthority(snapshot, { expectedTenantId: TENANT, now, callerOrgPositionIds: ['pos.a', 'pos.b'] }).valid, true);
  assert.equal(evaluateGrantAuthority(snapshot, { expectedTenantId: TENANT, now, callerOrgPositionIds: ['pos.a', 'pos.b', 'pos.c'] }).valid, true);
  for (const caller of [[], ['pos.a'], ['pos.c'], ['pos.other']]) {
    const result = evaluateGrantAuthority(snapshot, { expectedTenantId: TENANT, now, callerOrgPositionIds: caller });
    assert.equal(result.valid, false, JSON.stringify(caller));
    assert.equal(result.reasonCode, 'GRANT_SUBJECT_MISMATCH');
    assert.equal(result.policyId, 'pol.grant.subject_mismatch.deny');
  }
  // 非 ORG_POSITION / 空 subject_digest / 空 Grant 岗位 → fail-closed。
  for (const row of [
    ertRow({ subject_type: 'USER' }),
    ertRow({ subject_digest: '' }),
    ertRow({ subject_json: { orgPositionIds: [] } }),
  ]) {
    const result = evaluateGrantAuthority(projectAuthoritativeGrant(row, now), {
      expectedTenantId: TENANT, now, callerOrgPositionIds: ['pos.a', 'pos.b'],
    });
    assert.equal(result.reasonCode, 'GRANT_SUBJECT_MISMATCH');
    assert.equal(result.policyId, 'pol.grant.subject_mismatch.deny');
  }
  // 撤权/过期优先于主体核对：不能因主体不匹配误报 DENY_ONLY 而漏掉 STOP。
  const revoked = evaluateGrantAuthority(projectAuthoritativeGrant(ertRow({ status: 'REVOKED', revoked_at: now.toISOString() }), now), {
    expectedTenantId: TENANT, now, callerOrgPositionIds: ['pos.other'],
  });
  assert.equal(revoked.reasonCode, 'GRANT_REVOKED');
  assert.equal(revoked.policyId, 'pol.grant.revoked.stop');
  const expired = evaluateGrantAuthority(projectAuthoritativeGrant(ertRow({ expires_at: new Date(now.getTime() - 1000).toISOString() }), now), {
    expectedTenantId: TENANT, now, callerOrgPositionIds: ['pos.other'],
  });
  assert.equal(expired.reasonCode, 'GRANT_EXPIRED');
  assert.equal(expired.policyId, 'pol.grant.expired.stop');
});

test('item 179：工具门（evaluateToolDecision）Grant 主体不匹配 → DENY GRANT_SUBJECT_MISMATCH；匹配仍 PERMIT', async () => {
  const policies = [
    { id: 31, subject: 'erp-operator', resource: 'erp-tool:*', action: 'erp.tool.invoke', data_scope: null, effect: 'allow' },
  ];
  const pool = makePool({ grant: ertRow(), policies });
  const base = {
    action: 'erp.tool.invoke', resource: 'erp-tool:erp.query_work_order', requestHash: D('f'), grantId: GRANT_ID,
  };
  const mismatch = await evaluateToolDecision(pool, {
    ...base,
    actor: { subjectId: 'u1', tenantId: TENANT, kind: 'human', roles: ['erp-operator'], orgPositionIds: ['pos.other'] },
  });
  assert.equal(mismatch.effect, 'DENY');
  assert.equal(mismatch.reasonCode, 'GRANT_SUBJECT_MISMATCH');
  assert.equal(mismatch.policyId, 'pol.grant.subject_mismatch.deny');
  assert.equal(mismatch.grantId, GRANT_ID);
  assert.equal(mismatch.revocationEpoch, 2);
  const permit = await evaluateToolDecision(pool, {
    ...base,
    actor: { subjectId: 'u1', tenantId: TENANT, kind: 'human', roles: ['erp-operator'], orgPositionIds: ['pos.a', 'pos.b'] },
  });
  assert.equal(permit.effect, 'PERMIT');
});

test('parity：Grant effectiveStatus / capabilities 规范化与 C 的 market/grant.ts 同口径（防漂移）', () => {
  const now = new Date();
  const variants = [
    ertRow(),
    ertRow({ expires_at: new Date(now.getTime() - 1).toISOString() }),
    ertRow({ expires_at: null }),
    ertRow({ status: 'REVOKED', revoked_at: now.toISOString() }),
    ertRow({ status: 'EXPIRED' }),
    ertRow({ status: 'DRAFT' }),
    ertRow({ status: 'PENDING_APPROVAL' }),
    ertRow({ status: 'SUPERSEDED' }),
  ];
  for (const row of variants) {
    assert.equal(
      projectAuthoritativeGrant(row, now).effectiveStatus,
      effectiveGrantStatus(row, now),
      `effectiveStatus drift for ${row.status} expires=${row.expires_at}`,
    );
  }
  // canonicalCapabilities 允许对象形态；Grant 行存的也是对象形态。
  const c = canonicalCapabilities(CAPABILITIES);
  const ours = normalizeGrantCapabilities(CAPABILITIES);
  assert.deepEqual(ours, c);
  // 非法项 fail-closed 丢弃。
  const dirty = normalizeGrantCapabilities({
    skills: ['skill.x@1.0.0', { skillId: 'bad' }, 'no-version-at'],
    tools: ['tool.y@2.0.0'],
    contexts: ['ctx.z@1.0.0'],
    dataScopes: ['S1', 'S1', ''],
  });
  assert.deepEqual(dirty.skills, [{ skillId: 'skill.x', version: '1.0.0', contentDigest: null }]);
  assert.deepEqual(dirty.tools, [{ toolId: 'tool.y', version: '2.0.0', schemaDigest: null, executionMode: null }]);
  assert.equal(dirty.knowledge, undefined, 'knowledge 为空时不输出该键（与 C canonical 兼容规则一致）');
});

/* ====================== 2. Decision 输入含 grant_id + 当前 epoch ====================== */

test('ACTIVE Grant：Decision 带 grant_id + 当前 epoch + Policy ID/version/digest', async () => {
  const pool = makePool({ grant: ertRow({ revocation_epoch: 2, revision: 5 }) });
  const evaluated = await evaluateDecision(pool, principalOf(), sessionInput());
  const decision = evaluated.decision;
  assert.equal(decision.effect, 'PERMIT');
  assert.equal(decision.reasonCode, 'EXPLICIT_ALLOW');
  assert.match(decision.decisionId, /^dec_[0-9a-f-]{36}$/);
  assert.equal(decision.policyId, 'policy:7', 'DB policy 行 ID 即 Policy ID');
  assert.match(decision.policyVersion, /^pol_[0-9a-f]{16}$/);
  assert.match(decision.policyDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(decision.grantId, GRANT_ID);
  assert.equal(decision.revocationEpoch, 2);
  assert.equal(decision.grantStatus, 'ACTIVE');
  assert.equal(decision.grantRevision, 5);
});

test('撤权（status=REVOKED + epoch 递增）→ 新 DENY GRANT_REVOKED（含 Policy ID/version/digest/Decision ID/effect/reason）', async () => {
  const pool = makePool({ grant: ertRow({ status: 'REVOKED', revoked_at: new Date().toISOString(), revocation_epoch: 3, revision: 6 }) });
  const evaluated = await evaluateDecision(pool, principalOf(), sessionInput());
  const decision = evaluated.decision;
  assert.equal(decision.effect, 'DENY');
  assert.equal(decision.reasonCode, 'GRANT_REVOKED');
  assert.equal(decision.policyId, 'pol.grant.revoked.stop');
  assert.match(decision.policyVersion, /^pol_/);
  assert.match(decision.policyDigest, /^sha256:/);
  assert.match(decision.decisionId, /^dec_/);
  assert.equal(decision.grantId, GRANT_ID);
  assert.equal(decision.revocationEpoch, 3, 'epoch 取自权威 Grant 行（不是旧快照）');
  assert.equal(decision.grantStatus, 'REVOKED');
  assert.equal(decision.grantRevision, 6);
  // 失效判定先于策略匹配：不再查 policy 匹配行（避免把撤权误当成普通策略拒绝）。
  const matchQueries = pool.state.calls.filter((call) => call.sql.includes('FROM policy') && call.sql.includes('action = $3'));
  assert.equal(matchQueries.length, 0);
});

test('过期（status=ACTIVE 但 expires_at 已过）→ DENY GRANT_EXPIRED', async () => {
  const pool = makePool({ grant: ertRow({ expires_at: new Date(Date.now() - 1000).toISOString(), revocation_epoch: 2 }) });
  const decision = (await evaluateDecision(pool, principalOf(), sessionInput())).decision;
  assert.equal(decision.effect, 'DENY');
  assert.equal(decision.reasonCode, 'GRANT_EXPIRED');
  assert.equal(decision.policyId, 'pol.grant.expired.stop');
  assert.equal(decision.revocationEpoch, 2);
  assert.equal(decision.grantStatus, 'EXPIRED');
});

test('非 ACTIVE / 不存在 / 跨租户 / 租户不可确定 → 新 DENY 且原因正确', async () => {
  for (const [label, row, reason, policyId] of [
    ['DRAFT', ertRow({ status: 'DRAFT' }), 'GRANT_NOT_ACTIVE', 'pol.grant.not_active.stop'],
    ['SUPERSEDED', ertRow({ status: 'SUPERSEDED' }), 'GRANT_NOT_ACTIVE', 'pol.grant.not_active.stop'],
    ['not-yet-effective', ertRow({ effective_at: new Date(Date.now() + 3600_000).toISOString() }), 'GRANT_NOT_ACTIVE', 'pol.grant.not_active.stop'],
    ['other-tenant', ertRow({ tenant_id: 't2' }), 'GRANT_NOT_FOUND', 'pol.grant.not_found.deny'],
  ]) {
    const pool = makePool({ grant: row });
    const decision = (await evaluateDecision(pool, principalOf(), sessionInput())).decision;
    assert.equal(decision.effect, 'DENY', label);
    assert.equal(decision.reasonCode, reason, label);
    assert.equal(decision.policyId, policyId, label);
    if (reason === 'GRANT_NOT_FOUND') {
      assert.equal(decision.revocationEpoch, null, `${label}: 读不到权威行时不伪造 epoch`);
      assert.equal(decision.grantId, GRANT_ID, `${label}: 仍记录调用方声明的 grant_id 供审计`);
    } else {
      assert.equal(decision.revocationEpoch, 2, label);
    }
  }
  // 无租户主体：不必读 Grant 即 fail-closed。
  const noTenantPool = makePool({ grant: ertRow() });
  const noTenantPrincipal = buildPrincipal({ userId: 'alice', roles: ['operator'] });
  const decision = (await evaluateDecision(noTenantPool, noTenantPrincipal, { ...sessionInput(), selectedTenantId: null })).decision;
  assert.equal(decision.effect, 'DENY');
  assert.equal(decision.reasonCode, 'GRANT_TENANT_REQUIRED');
  assert.equal(decision.policyId, 'pol.grant.tenant_required.deny');
});

test('PDP 不可达 fail-closed：Grant 读取失败 / 策略快照读取失败 → 抛出（不返回缓存 ALLOW）', async () => {
  const brokenGrant = makePool({ grantError: new Error('market_grant store down') });
  await assert.rejects(() => evaluateDecision(brokenGrant, principalOf(), sessionInput()), /market_grant store down/);

  const brokenPolicy = makePool({ grant: ertRow(), policyError: new Error('policy store down') });
  await assert.rejects(() => evaluateDecision(brokenPolicy, principalOf(), sessionInput()), /policy store down/);

  // 工具门：PDP/Grant 不可达 → DENY AUTHORIZATION_UNAVAILABLE（不返回旧 ALLOW，不进入执行）。
  const actor = { subjectId: 'u1', tenantId: TENANT, kind: 'human', roles: ['operator'] };
  const toolDenied = await evaluateToolDecision(brokenGrant, {
    actor, action: 'mkt.session.read', resource: 'market-session:ses.1', requestHash: D('f'), grantId: GRANT_ID,
  });
  assert.equal(toolDenied.effect, 'DENY');
  assert.equal(toolDenied.reasonCode, 'AUTHORIZATION_UNAVAILABLE');
  assert.equal(toolDenied.grantId, GRANT_ID, '失败时仍保留声明的 grant_id 供审计');
});

test('evaluateToolDecision：Grant 上下文透传 + grant_id/epoch/policyId 进入结果', async () => {
  const policies = [
    { id: 21, subject: 'erp-operator', resource: 'erp-tool:*', action: 'erp.tool.invoke', data_scope: null, effect: 'allow' },
  ];
  const actor = { subjectId: 'u1', tenantId: TENANT, kind: 'human', roles: ['erp-operator'] };
  const pool = makePool({ grant: ertRow({ revocation_epoch: 4 }), policies });
  const permit = await evaluateToolDecision(pool, {
    actor, action: 'erp.tool.invoke', resource: 'erp-tool:erp.query_work_order', requestHash: D('f'), grantId: GRANT_ID,
  });
  assert.equal(permit.effect, 'PERMIT');
  assert.equal(permit.policyId, 'policy:21');
  assert.equal(permit.grantId, GRANT_ID);
  assert.equal(permit.revocationEpoch, 4);
  assert.equal(permit.grantStatus, 'ACTIVE');

  const revokedPool = makePool({
    grant: ertRow({ status: 'REVOKED', revoked_at: new Date().toISOString(), revocation_epoch: 5 }),
    policies,
  });
  const denied = await evaluateToolDecision(revokedPool, {
    actor, action: 'erp.tool.invoke', resource: 'erp-tool:erp.query_work_order', requestHash: D('f'), grantId: GRANT_ID,
  });
  assert.equal(denied.effect, 'DENY');
  assert.equal(denied.reasonCode, 'GRANT_REVOKED');
  assert.equal(denied.policyId, 'pol.grant.revoked.stop');
  assert.equal(denied.revocationEpoch, 5);
});

/* ====================== 3. 缓存键 / 旧 ALLOW 不重放 / 失效 ====================== */

test('缓存键含 tenant_id/grant_id/revocation_epoch/action/digest/策略版本（任一变化 → 新键）', () => {
  const principal = principalOf();
  const baseInput = sessionInput();
  const baseGrant = { tenantId: TENANT, grantId: GRANT_ID, revocationEpoch: 2, status: 'ACTIVE', revision: 5, expiresAt: FUTURE };
  const base = { principal, input: baseInput, policyDigest: D('9'), policyVersion: 'pol_1234567890abcdef', grant: baseGrant };
  const keyOf = (patch = {}) => decisionCacheKey({
    ...base,
    ...patch,
    input: patch.input ?? base.input,
    grant: patch.grant === undefined ? base.grant : patch.grant,
  });
  const baseKey = keyOf();
  assert.ok(baseKey.startsWith('dc_'));
  assert.equal(DECISION_CACHE_KEY_VERSION, 'decision-cache-v2');

  const variants = {
    'tenant (principal tenantIds)': keyOf({ principal: buildPrincipal({ ...ALICE, tenantIds: ['t2'], defaultTenantId: 't2' }) }),
    'tenant (selectedTenantId)': keyOf({ input: { ...baseInput, selectedTenantId: 't2' } }),
    'grant_id': keyOf({ grant: { ...baseGrant, grantId: 'agr.other' } }),
    'revocation_epoch': keyOf({ grant: { ...baseGrant, revocationEpoch: 3 } }),
    'grant status': keyOf({ grant: { ...baseGrant, status: 'REVOKED' } }),
    'grant revision': keyOf({ grant: { ...baseGrant, revision: 6 } }),
    'grant tenant_id': keyOf({ grant: { ...baseGrant, tenantId: 't2' } }),
    'Action': keyOf({ input: { ...baseInput, action: 'sec.membership.read' } }),
    'Digest (requestHash)': keyOf({ input: { ...baseInput, requestHash: D('0') } }),
    'policyDigest': keyOf({ policyDigest: D('8') }),
    'policyVersion': keyOf({ policyVersion: 'pol_ffffffffffffffff' }),
  };
  for (const [label, key] of Object.entries(variants)) {
    assert.notEqual(key, baseKey, `${label} 必须改变缓存键`);
  }
  // 策略版本缺省时由 digest 派生（与 loadPolicySnapshot 同规则）；显式传同值 → 同键。
  const derived = decisionCacheKey({ principal, input: baseInput, policyDigest: D('9'), grant: baseGrant });
  const explicit = decisionCacheKey({
    principal, input: baseInput, policyDigest: D('9'),
    policyVersion: `pol_${'9'.repeat(16)}`, grant: baseGrant,
  });
  assert.equal(derived, explicit);
});

test('旧 ALLOW 不重放：撤权/epoch 递增后缓存不命中，新 Decision 为 DENY；旧缓存条目被丢弃', async () => {
  const cache = new DecisionCache({ ttlMs: 30_000 });
  const principal = principalOf();
  const input = sessionInput();
  const pool = makePool({ grant: ertRow({ revocation_epoch: 2 }) });

  const first = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(first.decision.effect, 'PERMIT');
  assert.equal(first.cache.hit, false);
  assert.ok(first.decision.cacheKey, 'R1 普通只读 PERMIT 可缓存');
  assert.equal(first.decision.revocationEpoch, 2);
  assert.equal(first.decision.grantId, GRANT_ID);
  assert.equal(cache.size, 1);

  const second = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(second.cache.hit, true, '同一 epoch/策略/请求的第二次调用可命中缓存');
  assert.equal(second.decision.effect, 'PERMIT');
  assert.equal(second.decision.cacheKey, first.decision.cacheKey);
  assert.equal(second.decision.grantId, GRANT_ID);
  assert.equal(second.decision.revocationEpoch, 2);

  // C 撤权：同一 Grant 行 status=REVOKED、revocation_epoch+1（通过 fixture 模拟 C 写路径）。
  pool.state.grants.set(`${TENANT}\u0000${GRANT_ID}`, ertRow({
    status: 'REVOKED', revoked_at: new Date().toISOString(), revocation_epoch: 3, revision: 6,
  }));

  const afterRevoke = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(afterRevoke.cache.hit, false, '撤权后不得命中旧 ALLOW 缓存');
  assert.equal(afterRevoke.decision.effect, 'DENY');
  assert.equal(afterRevoke.decision.reasonCode, 'GRANT_REVOKED');
  assert.equal(afterRevoke.decision.policyId, 'pol.grant.revoked.stop');
  assert.equal(afterRevoke.decision.grantId, GRANT_ID);
  assert.equal(afterRevoke.decision.revocationEpoch, 3);
  assert.equal(afterRevoke.decision.cacheKey, null, 'DENY 不写缓存');
  assert.notEqual(afterRevoke.decision.decisionId, first.decision.decisionId, '每次请求都是新的 Decision ID');
  assert.equal(cache.grantEpochObserved(GRANT_ID, TENANT), 3, '已观察到的 Grant epoch 更新为更大值');
  assert.equal(cache.size, 0, '旧 epoch 的 ALLOW 缓存条目已被丢弃');
});

test('过期（epoch 不变但 expires_at 已过）→ 不得命中缓存，必须新 DENY', async () => {
  const cache = new DecisionCache({ ttlMs: 30_000 });
  const principal = principalOf();
  const input = sessionInput();
  const pool = makePool({ grant: ertRow({ revocation_epoch: 2, expires_at: FUTURE }) });
  const first = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(first.decision.effect, 'PERMIT');
  assert.equal((await evaluateDecision(pool, principal, input, { cache })).cache.hit, true);

  // 同一 epoch/同一 revision，仅期限已过（C 尚未跑 expire；status 列仍是 ACTIVE）。
  pool.state.grants.set(`${TENANT}\u0000${GRANT_ID}`, ertRow({
    revocation_epoch: 2, expires_at: new Date(Date.now() - 1000).toISOString(),
  }));
  const expired = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(expired.cache.hit, false, '过期判定先于缓存查询');
  assert.equal(expired.decision.effect, 'DENY');
  assert.equal(expired.decision.reasonCode, 'GRANT_EXPIRED');
  assert.equal(expired.decision.policyId, 'pol.grant.expired.stop');
  assert.equal(expired.decision.cacheKey, null);
});

test('缓存失效：PDP/Grant 不可达时不得回退旧 ALLOW；observeGrant/invalidateGrant 语义', async () => {
  const cache = new DecisionCache({ ttlMs: 30_000 });
  const principal = principalOf();
  const input = sessionInput();
  const pool = makePool({ grant: ertRow({ revocation_epoch: 2 }) });
  const first = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(first.decision.effect, 'PERMIT');
  assert.equal(cache.size, 1);

  // 缓存里有 ALLOW，但 Grant 读取失败 → 必须抛出（fail-closed），绝不返回缓存里的旧 ALLOW。
  pool.state.grantError = new Error('grant store down');
  await assert.rejects(() => evaluateDecision(pool, principal, input, { cache }), /grant store down/);
  assert.equal(cache.size, 1, '失败不改变缓存；但也没有把旧 ALLOW 当作结果返回');
  pool.state.grantError = null;

  // observeGrant：更大 epoch 清该 grant 旧条目；同/更小 epoch 不清；其他 grant/tenant 不受影响。
  const otherInput = sessionInput({ grantId: 'agr.p005.unit.2' });
  const otherGrant = ertRow({ grant_id: 'agr.p005.unit.2', revocation_epoch: 1 });
  pool.state.grants.set(`${TENANT}\u0000agr.p005.unit.2`, otherGrant);
  const other = await evaluateDecision(pool, principal, otherInput, { cache });
  assert.equal(other.decision.effect, 'PERMIT');
  assert.equal(cache.size, 2);

  assert.equal(cache.observeGrant({ tenantId: TENANT, grantId: GRANT_ID, revocationEpoch: 2 }), 0, '同 epoch 不清');
  assert.equal(cache.observeGrant({ tenantId: TENANT, grantId: GRANT_ID, revocationEpoch: 1 }), 0, '更小 epoch 不降级');
  assert.equal(cache.observeGrant({ tenantId: TENANT, grantId: GRANT_ID, revocationEpoch: 4 }), 1, '更大 epoch 清该 grant 旧条目');
  assert.equal(cache.size, 1, '其他 grant 的条目保留');

  const invalidated = cache.invalidateGrant('agr.p005.unit.2', TENANT);
  assert.equal(invalidated, 1);
  assert.equal(cache.size, 0);
  assert.equal(cache.invalidateGrant('agr.p005.unit.2'), 0);
});

/* ====================== 4. Route PEP（Grant 绑定 DENY 留证） ====================== */

test('Route PEP：grantIdOf 注入后，撤权 DENY 落 authorization_decisions（含 grant_id/epoch/policyId）且不执行 handler', async () => {
  const pool = makePool({
    grant: ertRow({ status: 'REVOKED', revoked_at: new Date().toISOString(), revocation_epoch: 3, revision: 6 }),
  });
  const app = Fastify({ logger: false });
  const previousEnforceRoutes = process.env.AUTHZ_PEP_ENFORCE_ROUTES;
  process.env.AUTHZ_PEP_ENFORCE_ROUTES = 'roles.read';
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerRoutePep(app, pool, {
    mode: () => 'enforce',
    grantIdOf: async () => GRANT_ID,
  });
  let handlerCalls = 0;
  app.get('/roles/:user', async () => { handlerCalls += 1; return { ok: true }; });
  await app.ready();
  try {
    const response = await app.inject({
      method: 'GET',
      url: '/roles/alice',
      headers: { 'x-test-auth': JSON.stringify(ALICE) },
    });
    assert.equal(response.statusCode, 403, response.body);
    assert.equal(handlerCalls, 0, 'enforce DENY 不执行 handler');
    assert.equal(pool.state.decisionInserts.length, 1, 'Grant 绑定 DENY 必须留下 Decision 证据');
    const args = pool.state.decisionInserts[0].args;
    const environment = JSON.parse(args[4]);
    assert.equal(args[6], 'DENY');
    assert.equal(args[7], 'GRANT_REVOKED');
    assert.equal(environment.grantId, GRANT_ID);
    assert.equal(environment.revocationEpoch, 3);
    assert.equal(environment.grantStatus, 'REVOKED');
    assert.equal(environment.policyId, 'pol.grant.revoked.stop');
    assert.equal(environment.enforced, true);
    // 拒绝审计 dataScope 也带 Grant/Policy/Decision 引用。
    assert.equal(pool.state.auditInserts.length, 1);
    const scope = JSON.parse(pool.state.auditInserts[0].args[3]).dataScope;
    assert.equal(scope.policyId, 'pol.grant.revoked.stop');
    assert.equal(scope.grantId, GRANT_ID);
    assert.equal(scope.revocationEpoch, 3);
    assert.ok(scope.decisionId);
  } finally {
    await app.close();
    if (previousEnforceRoutes === undefined) delete process.env.AUTHZ_PEP_ENFORCE_ROUTES;
    else process.env.AUTHZ_PEP_ENFORCE_ROUTES = previousEnforceRoutes;
  }
});

/* ====================== 5. 策略快照只读形状对齐 TD-02 ====================== */

test('ActionRegistry / PolicySnapshot 只读快照复用 TD-02 既有形状 + Grant 策略目录', async () => {
  const pool = makePool({
    policies: [
      { id: 1, subject: 'operator', resource: 'market-session:*', action: 'mkt.session.read', data_scope: null, effect: 'allow' },
      { id: 2, subject: 'ops', resource: 'erp-tool:*', action: 'erp.tool.invoke', data_scope: null, effect: 'allow' },
    ],
  });
  const snapshot = await loadDecisionPolicySnapshot(pool);
  assert.equal(snapshot.snapshotRole, 'READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION');
  assert.equal(snapshot.actionRegistry.source, 'action-registry');
  assert.equal(snapshot.actionRegistry.registryId, 'eaagp-action-registry-2026-11-06');
  assert.equal(snapshot.actionRegistry.schemaVersion, 'action-registry-v2');
  assert.equal(snapshot.bPolicySnapshot.source, 'pdp.loadPolicySnapshot');
  assert.equal(snapshot.bPolicySnapshot.databasePolicyCount, 2);

  // 与 TD-02 `buildPolicySnapshot` 的 bPolicySnapshot / actionRegistry 逐字段一致（形状复用）。
  const td = await buildPolicySnapshot(pool, { role_package_id: 'rp', role_id: 'r', policies: { p: 1 } });
  assert.deepEqual(snapshot.bPolicySnapshot, td.bPolicySnapshot);
  assert.deepEqual(snapshot.actionRegistry, td.actionRegistry);
  assert.equal(td.snapshotRole, snapshot.snapshotRole);

  // Grant 授权门策略目录单独暴露（不改变 TD-02 的 builtin/database 计数与 policyIds）。
  assert.equal(snapshot.grantPolicies.source, 'grant-authority');
  const ids = snapshot.grantPolicies.policies.map((entry) => entry.policyId);
  for (const entry of GRANT_DENY_POLICY_CATALOG) assert.ok(ids.includes(entry.policyId));
  assert.equal(snapshot.bPolicySnapshot.policyIds.includes('pol.grant.revoked.stop'), false,
    'Grant 授权门策略不是 role policy 行，不计入 TD-02 policyIds');
});

/* ====================== 6. 证据查询 helper（environment 路径） ====================== */

test('queryGrantDecisionEvidence：按 environment->>\'grantId\' / ->>\'revocationEpoch\' 检索（只读）', async () => {
  const pool = makePool({ evidenceRows: [{ id: 'ad_x', decision: 'DENY' }] });
  const rows = await queryGrantDecisionEvidence(pool, {
    tenantId: TENANT, grantId: GRANT_ID, revocationEpoch: 2, since: '2026-12-23T00:00:00.000Z', limit: 5,
  });
  assert.deepEqual(rows, [{ id: 'ad_x', decision: 'DENY' }]);
  const call = pool.state.calls[0];
  assert.match(call.sql, /^SELECT /);
  assert.match(call.sql, /WHERE tenant_id = \$1/);
  assert.match(call.sql, /environment->>'grantId' = \$2/);
  assert.match(call.sql, /environment->>'revocationEpoch' = \$3/);
  assert.match(call.sql, /decided_at >= \$4::timestamptz/);
  assert.match(call.sql, /LIMIT \$5/);
  assert.deepEqual(call.args, [TENANT, GRANT_ID, '2', '2026-12-23T00:00:00.000Z', 5]);
  const wherePart = call.sql.slice(call.sql.indexOf('WHERE'), call.sql.indexOf('ORDER BY'));
  assert.equal(wherePart.includes('::int'), false, 'WHERE 不对非目标行做 ::int 转换（以文本比较 epoch）');
  // 缺参 → 空结果且不查库；limit 上限 500。
  const before = pool.state.calls.length;
  assert.deepEqual(await queryGrantDecisionEvidence(pool, { tenantId: '', grantId: GRANT_ID }), []);
  assert.equal(pool.state.calls.length, before);
  await queryGrantDecisionEvidence(pool, { tenantId: TENANT, grantId: GRANT_ID, limit: 9999 });
  const last = pool.state.calls[pool.state.calls.length - 1];
  assert.equal(last.args[last.args.length - 1], 500);
});
