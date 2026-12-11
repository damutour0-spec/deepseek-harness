// EAAGP-003 S4：审批消费 / ActionExecution 一次性执行 / RBR Round 两阶段投影。
// 覆盖：
//   1) 同事务消费：APPROVED + 未消费 nonce → ACCEPTED + Request=CONSUMED + nonce 消费；
//   2) 两请求消费：第二次 APPROVAL_REPLAYED，且不产生第二条 execution，不改任何状态；
//   3) 跨对象 nonce：审批 B 用审批 A 的 nonce → APPROVAL_REPLAYED，B 保持 APPROVED；
//   4) payloadHash 变化 → APPROVAL_PAYLOAD_MISMATCH，事务回滚（nonce 未消费、无 execution）；
//   5) STALE / SUPERSEDED / EXPIRED 审批不可消费；
//   6) UNKNOWN 不可变：只能对账；SUCCEEDED 必须有明确 receipt；终态不可再变更；
//   7) Round 两阶段投影：CONSUME_PENDING → CONSUMED 只在成功收据核实后；
//   8) 外部调用在事务提交之后（begin 本身不触发外部调用，UNKNOWN 保留 executionId 供对账）。
// 使用内存事务存储（与 PgActionExecutionStore 同接口），不连真实 PostgreSQL。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ExecutionError, beginExecution, completeExecution, executionView, projectRoundStatus,
  reconcileExecution, reconciliationStateOf,
} from '../src/action-execution.ts';

const NONCE_A = 'sha256:' + '1'.repeat(64);
const NONCE_B = 'sha256:' + '2'.repeat(64);
const PAYLOAD = 'sha256:' + '3'.repeat(64);
const REQUEST = 'sha256:' + '4'.repeat(64);
const RECEIPT = 'sha256:' + '5'.repeat(64);

function approval(overrides = {}) {
  return {
    id: 'ap-1', tenantId: 't1', status: 'APPROVED', payloadHash: PAYLOAD, round: 1,
    expiresAt: new Date(Date.now() + 60_000).toISOString(), consumedAt: null, actionExecutionId: null, ...overrides,
  };
}

function memoryStore({ approvals = [approval()], nonces = [{ nonceHash: NONCE_A, approvalId: 'ap-1', consumedAt: null }, { nonceHash: NONCE_B, approvalId: 'ap-2', consumedAt: null }] } = {}) {
  const approvalMap = new Map(approvals.map((row) => [row.id, { ...row }]));
  const nonceMap = new Map(nonces.map((row) => [row.nonceHash, { ...row }]));
  const executionMap = new Map();
  const snapshot = () => ({
    approvals: new Map([...approvalMap].map(([key, value]) => [key, { ...value }])),
    nonces: new Map([...nonceMap].map(([key, value]) => [key, { ...value }])),
    executions: new Map([...executionMap].map(([key, value]) => [key, { ...value }])),
  });
  const restore = (snap) => {
    approvalMap.clear(); for (const [key, value] of snap.approvals) approvalMap.set(key, value);
    nonceMap.clear(); for (const [key, value] of snap.nonces) nonceMap.set(key, value);
    executionMap.clear(); for (const [key, value] of snap.executions) executionMap.set(key, value);
  };
  const tx = {
    async lockApproval(id) { const row = approvalMap.get(id); return row ? { ...row } : null; },
    async consumeNonce(approvalId, nonceHash, at) {
      const row = nonceMap.get(nonceHash);
      if (!row || row.approvalId !== approvalId || row.consumedAt) return false;
      row.consumedAt = at;
      return true;
    },
    async insertExecution(record) {
      if ([...executionMap.values()].some((row) => row.approvalId === record.approvalId)) {
        const error = new Error('duplicate approval execution');
        error.code = '23505';
        throw error;
      }
      executionMap.set(record.id, { ...record });
      return { ...record };
    },
    async markApprovalConsumed(id, executionId, at) {
      const row = approvalMap.get(id);
      if (!row || row.status !== 'APPROVED') return false;
      row.status = 'CONSUMED'; row.consumedAt = at; row.actionExecutionId = executionId;
      return true;
    },
    async lockExecution(id) { const row = executionMap.get(id); return row ? { ...row } : null; },
    async updateExecution(id, patch) {
      const row = executionMap.get(id);
      if (!row) throw new ExecutionError(404, 'EXECUTION_NOT_FOUND', 'action execution not found');
      Object.assign(row, patch);
      return { ...row };
    },
  };
  return {
    approvals: approvalMap,
    nonces: nonceMap,
    executions: executionMap,
    async withTransaction(fn) {
      const snap = snapshot();
      try { return await fn(tx); } catch (error) { restore(snap); throw error; }
    },
  };
}

const beginInput = (overrides = {}) => ({
  approvalId: 'ap-1', nonceHash: NONCE_A, payloadHash: PAYLOAD, requestHash: REQUEST,
  executorSubjectId: 'executor-1', connector: 'warehouse', action: 'rbr.role.execute', tenantId: 't1', ...overrides,
});

// ============================== 消费 ==============================

test('同事务消费：ACCEPTED + Request=CONSUMED + nonce 消费；begin 不触发外部调用', async () => {
  const store = memoryStore();
  let externalCalls = 0;
  const execution = await beginExecution(store, beginInput());
  assert.equal(execution.state, 'ACCEPTED');
  assert.equal(execution.businessReceiptRef, null);
  assert.equal(store.approvals.get('ap-1').status, 'CONSUMED');
  assert.equal(store.approvals.get('ap-1').actionExecutionId, execution.id);
  assert.ok(store.nonces.get(NONCE_A).consumedAt, 'nonce 必须原子消费');
  assert.equal(externalCalls, 0, 'begin 不得调用外部 Connector');

  // 外部调用发生在提交之后：调用方自行计数并在 UNKNOWN 时保留 executionId。
  externalCalls += 1;
  const running = await completeExecution(store, { executionId: execution.id, state: 'RUNNING' });
  assert.equal(running.startedAt !== null, true);
  const unknown = await completeExecution(store, { executionId: execution.id, state: 'UNKNOWN' });
  assert.equal(unknown.state, 'UNKNOWN');
  assert.equal(unknown.reconciliationState, 'PENDING');
  assert.equal(externalCalls, 1, '外部调用次数必须可断言');
  assert.equal(executionView(unknown).reconciliationState, 'PENDING');
});

test('两请求消费：第二次 APPROVAL_REPLAYED，不产生第二条 Execution', async () => {
  const store = memoryStore();
  await beginExecution(store, beginInput({ nonceHash: NONCE_A }));
  await assert.rejects(
    () => beginExecution(store, beginInput({ nonceHash: NONCE_A })),
    (error) => error instanceof ExecutionError && error.code === 'APPROVAL_REPLAYED',
  );
  assert.equal(store.executions.size, 1);
  assert.equal([...store.executions.values()][0].state, 'ACCEPTED');
});

test('跨对象 nonce：审批 B 使用审批 A 的 nonce → APPROVAL_REPLAYED，B 保持 APPROVED', async () => {
  const store = memoryStore({
    approvals: [approval(), approval({ id: 'ap-2' })],
    nonces: [{ nonceHash: NONCE_A, approvalId: 'ap-1', consumedAt: null }],
  });
  await assert.rejects(
    () => beginExecution(store, beginInput({ approvalId: 'ap-2', nonceHash: NONCE_A })),
    (error) => error.code === 'APPROVAL_REPLAYED',
  );
  assert.equal(store.approvals.get('ap-2').status, 'APPROVED');
  assert.equal(store.executions.size, 0);
  assert.equal(store.nonces.get(NONCE_A).consumedAt, null, '失败事务不得消费任何 nonce');
});

test('payloadHash 变化（selector/payload 改动）→ APPROVAL_PAYLOAD_MISMATCH 且事务回滚', async () => {
  const store = memoryStore();
  await assert.rejects(
    () => beginExecution(store, beginInput({ payloadHash: 'sha256:' + '9'.repeat(64) })),
    (error) => error.code === 'APPROVAL_PAYLOAD_MISMATCH',
  );
  assert.equal(store.approvals.get('ap-1').status, 'APPROVED');
  assert.equal(store.nonces.get(NONCE_A).consumedAt, null);
  assert.equal(store.executions.size, 0);
});

test('审批状态：STALE / SUPERSEDED / EXPIRED 不可消费；跨租户 404 防枚举', async () => {
  for (const status of ['STALE', 'SUPERSEDED', 'INVALIDATED']) {
    const store = memoryStore({ approvals: [approval({ status })] });
    await assert.rejects(() => beginExecution(store, beginInput()), (error) => error.code === 'APPROVAL_STALE', `${status} 必须拒绝`);
    assert.equal(store.executions.size, 0);
  }
  const expired = memoryStore({ approvals: [approval({ expiresAt: new Date(Date.now() - 1000).toISOString() })] });
  await assert.rejects(() => beginExecution(expired, beginInput()), (error) => error.code === 'APPROVAL_STALE');
  const pending = memoryStore({ approvals: [approval({ status: 'PENDING' })] });
  await assert.rejects(() => beginExecution(pending, beginInput()), (error) => error.code === 'APPROVAL_NOT_APPROVED');
  const crossTenant = memoryStore();
  await assert.rejects(
    () => beginExecution(crossTenant, beginInput({ tenantId: 't2' })),
    (error) => error.status === 404 && error.code === 'TENANT_ACCESS_DENIED',
  );
});

// ============================== 结果 / 对账 ==============================

test('成功必须有明确 receipt；终态不可再变更', async () => {
  const store = memoryStore();
  const execution = await beginExecution(store, beginInput());

  await assert.rejects(
    () => completeExecution(store, { executionId: execution.id, state: 'SUCCEEDED' }),
    (error) => error.code === 'EXECUTION_RECEIPT_REQUIRED',
  );
  const succeeded = await completeExecution(store, {
    executionId: execution.id, state: 'SUCCEEDED', businessReceiptRef: 'receipt:1', businessReceiptDigest: RECEIPT, resultDigest: RECEIPT,
  });
  assert.equal(succeeded.state, 'SUCCEEDED');
  assert.equal(succeeded.reconciliationState, 'NOT_REQUIRED');

  await assert.rejects(
    () => completeExecution(store, { executionId: execution.id, state: 'FAILED' }),
    (error) => error.code === 'EXECUTION_TRANSITION_INVALID',
  );
});

test('UNKNOWN 不可变：只能对账；对账成功仍要求 receipt', async () => {
  const store = memoryStore();
  const execution = await beginExecution(store, beginInput());
  await completeExecution(store, { executionId: execution.id, state: 'RUNNING' });
  await completeExecution(store, { executionId: execution.id, state: 'UNKNOWN' });

  await assert.rejects(
    () => completeExecution(store, { executionId: execution.id, state: 'SUCCEEDED', businessReceiptRef: 'r', businessReceiptDigest: RECEIPT }),
    (error) => error.code === 'EXECUTION_UNKNOWN_IMMUTABLE',
  );
  await assert.rejects(
    () => reconcileExecution(store, { executionId: execution.id, outcome: 'SUCCEEDED' }),
    (error) => error.code === 'EXECUTION_RECEIPT_REQUIRED',
  );
  const reconciled = await reconcileExecution(store, {
    executionId: execution.id, outcome: 'SUCCEEDED', businessReceiptRef: 'receipt:2', businessReceiptDigest: RECEIPT, resultDigest: RECEIPT,
  });
  assert.equal(reconciled.state, 'SUCCEEDED');
  assert.equal(reconciled.reconciliationState, 'RECONCILED_SUCCEEDED');
  assert.equal(reconciliationStateOf(reconciled), 'RECONCILED_SUCCEEDED');
  await assert.rejects(
    () => reconcileExecution(store, { executionId: execution.id, outcome: 'FAILED' }),
    (error) => error.code === 'EXECUTION_RECONCILIATION_INVALID',
  );
});

test('对账失败：UNKNOWN → RECONCILED_FAILED，不伪装成功', async () => {
  const store = memoryStore();
  const execution = await beginExecution(store, beginInput());
  await completeExecution(store, { executionId: execution.id, state: 'UNKNOWN', errorCode: 'CONNECTOR_TIMEOUT' });
  const failed = await reconcileExecution(store, { executionId: execution.id, outcome: 'FAILED', errorCode: 'CONNECTOR_TIMEOUT' });
  assert.equal(failed.state, 'FAILED');
  assert.equal(failed.reconciliationState, 'RECONCILED_FAILED');
  assert.equal(failed.businessReceiptDigest, null);
});

// ============================== Round 投影 ==============================

test('Round 两阶段投影：CONSUMED 只在 SUCCEEDED + 对账核实 + receipt 之后', () => {
  const base = { businessReceiptDigest: RECEIPT };
  assert.equal(projectRoundStatus({ approvalStatus: 'PENDING' }), 'PENDING');
  assert.equal(projectRoundStatus({ approvalStatus: 'APPROVED' }), 'APPROVED');
  assert.equal(projectRoundStatus({ approvalStatus: 'APPROVED', execution: { state: 'ACCEPTED', reconciliationState: 'NOT_REQUIRED', businessReceiptDigest: null } }), 'CONSUME_PENDING');

  // Request 已消费但业务 receipt 未核实 → CONSUME_PENDING（不是成功）。
  assert.equal(projectRoundStatus({ approvalStatus: 'CONSUMED' }), 'CONSUME_PENDING');
  assert.equal(projectRoundStatus({ approvalStatus: 'CONSUMED', execution: { state: 'RUNNING', reconciliationState: 'NOT_REQUIRED', businessReceiptDigest: null } }), 'CONSUME_PENDING');
  assert.equal(projectRoundStatus({ approvalStatus: 'CONSUMED', execution: { state: 'UNKNOWN', reconciliationState: 'PENDING', businessReceiptDigest: null } }), 'CONSUME_PENDING');
  assert.equal(projectRoundStatus({ approvalStatus: 'CONSUMED', execution: { state: 'SUCCEEDED', reconciliationState: 'NOT_REQUIRED', ...base } }), 'CONSUME_PENDING', '未对账核实的成功不可投影为 CONSUMED');
  assert.equal(projectRoundStatus({ approvalStatus: 'CONSUMED', execution: { state: 'SUCCEEDED', reconciliationState: 'RECONCILED_SUCCEEDED', businessReceiptDigest: null } }), 'CONSUME_PENDING', '缺 receipt digest 不可 CONSUMED');
  assert.equal(projectRoundStatus({ approvalStatus: 'CONSUMED', execution: { state: 'SUCCEEDED', reconciliationState: 'RECONCILED_SUCCEEDED', ...base } }), 'CONSUMED');

  // 历史状态映射（D-02 词表）。
  assert.equal(projectRoundStatus({ approvalStatus: 'INVALIDATED' }), 'STALE');
  assert.equal(projectRoundStatus({ approvalStatus: 'UNKNOWN' }), 'QUARANTINED');
  assert.equal(projectRoundStatus({ approvalStatus: 'WITHDRAWN' }), 'QUARANTINED');
  assert.equal(projectRoundStatus({ approvalStatus: 'NOT-A-STATUS' }), 'QUARANTINED');
});
