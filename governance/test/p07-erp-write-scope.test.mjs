// P0-7 / task-80：ERP 写门 PDP `scope`（`data_scope` 租户隔离）回归。
//
// 背景（E2E-2 实测）：`erp-write.ts` 的写门 `createPdpErpWriteAuthorizer` 调用 `evaluateDecision`
// 时未传 `scope`，导致 `data_scope='tenant-a'` 的 allow 行永不匹配（只有 NULL/`*` 行能放行）：
// 一旦部署按租户登记写门 allow，写操作会 `NO_MATCHING_POLICY`；只能用部署级行放行，租户隔离被削弱。
//
// 本文件覆盖：
//   1) `data_scope='tenant-a'` + tenant-a 主体 → PERMIT，且 PDP 匹配查询收到 `scope=tenant-a`；
//   2) tenant-b 主体 → DENY `NO_MATCHING_POLICY`（写链 403、不写 ERP、状态不变、幂等键释放）；
//   3) `data_scope IS NULL/'*'` 行保持既有“部署级/全租户”语义（本卡不收紧，见契约 §6.2）；
//   4) 无租户 → fail-closed（`NO_TENANT_SELECTED`，不读策略、不写）；PDP 异常 → `AUTHORIZATION_UNAVAILABLE`；
//   5) 写链回归：PDP(scope) + 审批 + 幂等重放/冲突 + 审计链（ATTEMPTED/SUCCEEDED 共享 decisionId）。
//
// 真实性边界：PDP 为假策略库（test/fixtures/erp-pdp.mjs，与 `pdp.ts` 的 SQL 形状同义），
// ERP 为内置 mock fixture；**不是真实 Postgres / 真实 ERP 证据**（真实库落库见
// `p07-erp-mcp-decisions-db.test.mjs` / `p07-erp-audit-db.test.mjs`）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createErpAdapter,
  createErpMockDataSource,
  ERP_ERROR_CODES,
  ERP_MOCK_FIXTURE_IDS,
  ERP_WRITE_ACTION,
} from '../src/integrations/erp-index.ts';
import { createMemoryErpAuditSink } from '../src/integrations/erp-audit.ts';
import {
  createMemoryErpIdempotencyStore,
  createObligationApprovalPolicy,
  createPdpErpWriteAuthorizer,
} from '../src/integrations/erp-write.ts';
import { createFakePolicyDb } from './fixtures/erp-pdp.mjs';

const ACTOR_A = { subjectId: 'u-kitting-a', tenantId: 'tenant-a', kind: 'human', roles: ['kitting-operator'] };
const ACTOR_B = { subjectId: 'u-kitting-b', tenantId: 'tenant-b', kind: 'human', roles: ['kitting-operator'] };
const WORK_ORDER = 'WO-SCOPE-001';

const scopedRow = (dataScope, overrides = {}) => ({
  id: 1,
  subject: 'kitting-operator',
  resource: 'erp.work-order:*',
  action: ERP_WRITE_ACTION,
  data_scope: dataScope,
  effect: 'allow',
  ...overrides,
});

/** 记录每次 PDP 查询（含 `FROM policy` 快照与匹配 SQL 的绑定参数）。 */
function recordingPolicyDb(rows) {
  const inner = createFakePolicyDb(rows);
  const calls = [];
  return {
    calls,
    async query(text, values = []) {
      calls.push({ text, values });
      return inner.query(text, values);
    },
  };
}

const writeRequest = (actor, overrides = {}) => ({
  actor,
  workOrderNo: WORK_ORDER,
  fromStatus: '2',
  targetStatus: '4',
  reason: 'kitting passed',
  idempotencyKey: 'scope-key-a',
  adapterMode: 'mock',
  requestId: 'req-write-scope-a',
  ...overrides,
});

const writeInput = (actor, overrides = {}) => ({
  actor,
  workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
  targetStatus: '4',
  reason: 'kitting passed',
  idempotencyKey: 'write-scope-idem-1',
  requestId: 'req-write-scope-chain',
  ...overrides,
});

test('写门 scope 生效：data_scope=tenant-a 的 allow 对 tenant-a 主体 PERMIT，PDP 收到 scope=tenant-a', async () => {
  const db = recordingPolicyDb([scopedRow('tenant-a')]);
  const authorizer = createPdpErpWriteAuthorizer({ db });

  const decision = await authorizer.authorize(writeRequest(ACTOR_A));
  assert.equal(decision.effect, 'PERMIT');
  assert.equal(decision.reasonCode, 'EXPLICIT_ALLOW');
  assert.match(decision.decisionId, /^dec_/);
  assert.match(decision.policyVersion, /^pol_[0-9a-f]{16}$/);
  assert.match(decision.policyDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(decision.obligations.approvalRequired, false);

  const matchCall = db.calls.find((call) => /FROM policy\s+WHERE subject/i.test(String(call.text)));
  assert.ok(matchCall, '必须执行 policy 匹配查询');
  assert.equal(matchCall.values[1], `erp.work-order:${WORK_ORDER}`);
  assert.equal(matchCall.values[2], ERP_WRITE_ACTION);
  assert.equal(matchCall.values[3], 'tenant-a', 'task-80：写门 PDP scope 必须是主体租户，否则 data_scope 行永不匹配');
});

test('跨租户 DENY：tenant-b 主体不得继承 tenant-a 的 data_scope allow（NO_MATCHING_POLICY）', async () => {
  const authorizer = createPdpErpWriteAuthorizer({ db: createFakePolicyDb([scopedRow('tenant-a')]) });

  const denied = await authorizer.authorize(writeRequest(ACTOR_B, { idempotencyKey: 'scope-key-b', requestId: 'req-write-scope-b' }));
  assert.equal(denied.effect, 'DENY');
  assert.equal(denied.reasonCode, 'NO_MATCHING_POLICY');
  assert.match(denied.decisionId, /^dec_/);
  assert.equal(denied.policyVersion.startsWith('pol_'), true);
});

test('跨租户写链：WRITE_DENIED/403、不写 ERP、状态不变、幂等键释放、拒绝有审计', async () => {
  const dataSource = createErpMockDataSource();
  const idempotencyStore = createMemoryErpIdempotencyStore();
  const auditSink = createMemoryErpAuditSink();
  const adapter = createErpAdapter({
    dataSource,
    authorizer: createPdpErpWriteAuthorizer({ db: createFakePolicyDb([scopedRow('tenant-a')]) }),
    idempotencyStore,
    auditSink,
    settings: { requireWriteApproval: false },
  });

  await assert.rejects(
    adapter.write.updateWorkOrderStatus(writeInput(ACTOR_B)),
    (error) => {
      assert.equal(error.code, ERP_ERROR_CODES.WRITE_DENIED);
      assert.equal(error.status, 403);
      assert.equal(error.details.reasonCode, 'NO_MATCHING_POLICY');
      assert.equal(error.details.workOrderNo, ERP_MOCK_FIXTURE_IDS.KITTED);
      return true;
    },
  );
  assert.equal(dataSource.writes, 0, '未授权不得调用 ERP 写');
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2');
  assert.equal(idempotencyStore.size(), 0, '未尝试写的拒绝必须释放幂等键，允许修正后重试');

  const audit = adapter.auditView();
  assert.equal(audit.verified.valid, true);
  const denied = audit.events.filter((event) => event.action === 'erp.work_order.status_change');
  assert.equal(denied.length, 1);
  assert.equal(denied[0].outcome, 'DENY');
  assert.equal(denied[0].safeReasonCode, ERP_ERROR_CODES.WRITE_DENIED);
});

test('NULL / "*" data_scope 兼容：部署级 allow 对任意租户仍 PERMIT（本卡不收紧）', async () => {
  // 既有 PDP 语义：data_scope IS NULL 或 '*' = 部署级（全租户）策略行；
  // task-80 只让“租户限定行”真正按 scope 匹配，不改变部署级行的行为。
  // 若未来要收紧为“写门也必须租户限定”，需单独契约/决策（见契约 §6.2）。
  for (const dataScope of [null, '*']) {
    const authorizer = createPdpErpWriteAuthorizer({ db: createFakePolicyDb([scopedRow(dataScope)]) });
    for (const actor of [ACTOR_A, ACTOR_B]) {
      const decision = await authorizer.authorize(writeRequest(actor, {
        idempotencyKey: `scope-key-deployment-${dataScope === null ? 'null' : 'star'}-${actor.tenantId}`,
        requestId: `req-deployment-${actor.tenantId}`,
      }));
      assert.equal(decision.effect, 'PERMIT', `data_scope=${String(dataScope)} 对 ${actor.tenantId} 保持放行`);
      assert.equal(decision.reasonCode, 'EXPLICIT_ALLOW');
    }
  }
});

test('无租户 fail-closed：DENY NO_TENANT_SELECTED（不读策略）；写服务空租户 INVALID_ARGUMENT；PDP 异常 AUTHORIZATION_UNAVAILABLE', async () => {
  const db = recordingPolicyDb([scopedRow('tenant-a')]);
  const authorizer = createPdpErpWriteAuthorizer({ db });
  const noTenant = await authorizer.authorize(writeRequest({ ...ACTOR_A, tenantId: '' }));
  assert.equal(noTenant.effect, 'DENY');
  assert.equal(noTenant.reasonCode, 'NO_TENANT_SELECTED');
  assert.equal(noTenant.obligations.approvalRequired, false);
  assert.equal(db.calls.length, 0, '缺租户必须在读取策略前 fail-closed');

  const unavailable = createPdpErpWriteAuthorizer({
    db: { query: async () => { throw new Error('policy db down'); } },
  });
  const unavailableDecision = await unavailable.authorize(writeRequest(ACTOR_A));
  assert.equal(unavailableDecision.effect, 'DENY');
  assert.equal(unavailableDecision.reasonCode, 'AUTHORIZATION_UNAVAILABLE');

  const dataSource = createErpMockDataSource();
  const adapter = createErpAdapter({ dataSource, authorizer, settings: { requireWriteApproval: false } });
  await assert.rejects(
    adapter.write.updateWorkOrderStatus(writeInput({ ...ACTOR_A, tenantId: '' })),
    (error) => error.code === ERP_ERROR_CODES.INVALID_ARGUMENT,
  );
  assert.equal(dataSource.writes, 0);
});

test('写链回归：PDP(scope) + 审批 + 幂等 + 审计（无审批不写；2→4；重放不重写；同键异载荷拒绝）', async () => {
  const dataSource = createErpMockDataSource();
  const idempotencyStore = createMemoryErpIdempotencyStore();
  const auditSink = createMemoryErpAuditSink();
  const adapter = createErpAdapter({
    dataSource,
    authorizer: createPdpErpWriteAuthorizer({ db: createFakePolicyDb([scopedRow('tenant-a')]) }),
    // task-81：默认审批校验器 join 真实 `approval` 表；本用例是假 DB/内存 sink（无该表），
    // 故显式注入审批校验器以保持“写门 scope + 审批 + 幂等 + 审计”链可测；
    // 默认 DB 校验的负向矩阵见 `p07-erp-write-approval-idempotency.test.mjs`。
    approvalPolicy: createObligationApprovalPolicy({ requireApproval: true, validateApprovalId: () => true }),
    idempotencyStore,
    auditSink,
    settings: { requireWriteApproval: false },
  });

  // 1) 审批策略要求审批：缺审批单 → 不写，幂等键释放。
  await assert.rejects(
    adapter.write.updateWorkOrderStatus(writeInput(ACTOR_A)),
    (error) => error.code === ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED,
  );
  assert.equal(dataSource.writes, 0);
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2');
  assert.equal(idempotencyStore.size(), 0);

  // 2) 补审批单 → PDP(scope=tenant-a) PERMIT → 2→4 成功，审计 ATTEMPTED + SUCCEEDED。
  const result = await adapter.write.updateWorkOrderStatus(writeInput(ACTOR_A, { approvalId: 'appr-scope-1' }));
  assert.equal(result.changed, true);
  assert.equal(result.fromStatus, '2');
  assert.equal(result.toStatus, '4');
  assert.equal(result.replayed, false);
  assert.equal(result.decision.effect, 'PERMIT');
  assert.equal(dataSource.writes, 1);
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '4');

  const audit = adapter.auditView();
  assert.equal(audit.verified.valid, true);
  const writeEvents = audit.events.filter((event) => event.action === 'erp.work_order.status_change');
  assert.deepEqual(writeEvents.map((event) => event.outcome), ['DENY', 'ACCEPTED', 'SUCCEEDED']);
  const attempted = writeEvents[1];
  const succeeded = writeEvents[2];
  assert.equal(attempted.decisionId, result.decision.decisionId, 'ATTEMPTED 与写门 Decision 可交叉');
  assert.equal(succeeded.decisionId, result.decision.decisionId, 'SUCCEEDED 与写门 Decision 可交叉');
  assert.equal(attempted.policyDigest, result.decision.policyDigest);
  assert.deepEqual(result.auditEventIds, [attempted.eventId, succeeded.eventId]);

  // 3) 同键同载荷重放 → 首结果，不再次写 ERP。
  const replay = await adapter.write.updateWorkOrderStatus(writeInput(ACTOR_A, { approvalId: 'appr-scope-1' }));
  assert.equal(replay.changed, true);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.auditEventIds, []);
  assert.equal(dataSource.writes, 1);
  assert.equal(adapter.auditView().events.length, writeEvents.length, '重放不得新增审计事件');

  // 4) 同键异载荷 → 409，不写。
  await assert.rejects(
    adapter.write.updateWorkOrderStatus(writeInput(ACTOR_A, { approvalId: 'appr-scope-1', reason: 'different reason' })),
    (error) => error.code === ERP_ERROR_CODES.IDEMPOTENCY_KEY_REUSED,
  );
  assert.equal(dataSource.writes, 1);
});
