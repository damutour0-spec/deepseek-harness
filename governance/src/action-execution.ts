/**
 * EAAGP-003 S4：统一审批消费、ActionExecution 一次性执行与 RBR Round 投影。
 *
 * 设计依据：`implementation-slices.md` §6 S4、`data-contracts.schema.json`
 * `$defs.actionExecution`（D-07）与 `$defs.rbrApprovalRound`（D-06）、
 * `sec-approval-kinds.ts` 的 nonce／payloadHash 契约。
 *
 * 关键语义：
 *   1. **同事务消费**：锁 `approvals` 行 → 校验状态／tenant／payloadHash → 原子消费 nonce
 *      （`approval_nonce` 主键全局唯一）→ 插入 `action_execution`（`approval_id` 唯一）→
 *      把 Request 置 `CONSUMED` 并写 `action_execution_id`；任一步失败整事务回滚。
 *   2. **外部调用在提交之后**：本模块不调用 Connector；调用方在 `beginExecution` 提交后执行外部
 *      动作，再用 `completeExecution` 落结果。UNKNOWN 必须保留 executionId 供对账。
 *   3. **成功必须有明确 receipt**：`SUCCEEDED` 要求 `businessReceiptRef` 与
 *      `businessReceiptDigest`；没有 receipt 只能停在 `RUNNING`／`FAILED`／`UNKNOWN`。
 *   4. **UNKNOWN 不可变**：只能通过 `reconcileExecution` 结算为 `RECONCILED_SUCCEEDED`／
 *      `RECONCILED_FAILED`，不能直接改成 SUCCEEDED／FAILED。
 *   5. **Round 两阶段投影（C-03）**：Request=CONSUMED 但业务 receipt 未核实 → `CONSUME_PENDING`；
 *      只有 execution SUCCEEDED、对账已核实、receipt digest 非空 → `CONSUMED`。
 *   6. 选择器／载荷变化：payloadHash 不一致直接 409 `APPROVAL_PAYLOAD_MISMATCH`；
 *      新 Round 由新建 Request 产生，不复用旧审批或 nonce（`STALE`／`SUPERSEDED` 由审批侧写入）。
 *
 * 存储：`ActionExecutionStore` 接口（纯逻辑，便于单测）＋ `PgActionExecutionStore`（生产实现）。
 */
import { randomUUID } from 'node:crypto';

export const ACTION_EXECUTION_SCHEMA_VERSION = 'action-execution-v1';
export const RBR_APPROVAL_ROUND_SCHEMA_VERSION = 'rbr-approval-round-v1';

export const EXECUTION_STATES = ['ACCEPTED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'UNKNOWN'] as const;
export type ExecutionState = (typeof EXECUTION_STATES)[number];

export const RECONCILIATION_STATES = ['NOT_REQUIRED', 'PENDING', 'RECONCILED_SUCCEEDED', 'RECONCILED_FAILED'] as const;
export type ReconciliationState = (typeof RECONCILIATION_STATES)[number];

export const ROUND_STATES = [
  'PENDING', 'APPROVED', 'CONSUME_PENDING', 'CONSUMED', 'REJECTED', 'EXPIRED', 'REVOKED', 'STALE', 'SUPERSEDED', 'QUARANTINED',
] as const;
export type RoundStatus = (typeof ROUND_STATES)[number];

export const APPROVAL_STATUSES = [
  'PENDING', 'APPROVED', 'CONSUMED', 'REJECTED', 'EXPIRED', 'REVOKED', 'STALE', 'SUPERSEDED', 'UNKNOWN', 'INVALIDATED', 'WITHDRAWN',
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export type ExecutionErrorCode =
  | 'APPROVAL_NOT_FOUND'
  | 'APPROVAL_NOT_APPROVED'
  | 'APPROVAL_REPLAYED'
  | 'APPROVAL_PAYLOAD_MISMATCH'
  | 'APPROVAL_STALE'
  | 'TENANT_ACCESS_DENIED'
  | 'EXECUTION_NOT_FOUND'
  | 'EXECUTION_TRANSITION_INVALID'
  | 'EXECUTION_UNKNOWN_IMMUTABLE'
  | 'EXECUTION_RECEIPT_REQUIRED'
  | 'EXECUTION_RECONCILIATION_INVALID';

export class ExecutionError extends Error {
  readonly status: 403 | 404 | 409;
  readonly code: ExecutionErrorCode;
  constructor(status: 403 | 404 | 409, code: ExecutionErrorCode, message: string) {
    super(message);
    this.name = 'ExecutionError';
    this.status = status;
    this.code = code;
  }
}

export interface ApprovalSnapshot {
  id: string;
  tenantId: string;
  action: string | null;
  status: ApprovalStatus | string;
  payloadHash: string | null;
  consumptionPayloadHash?: string | null;
  round?: number;
  expiresAt?: string | Date | null;
  consumedAt?: string | Date | null;
  actionExecutionId?: string | null;
  rbrRoundId?: string | null;
}

export interface ActionExecutionRecord {
  id: string;
  approvalId: string;
  tenantId: string;
  action: string;
  nonceHash: string;
  payloadHash: string;
  requestHash: string;
  executorSubjectId: string;
  connector: string;
  businessReceiptRef: string | null;
  businessReceiptDigest: string | null;
  state: ExecutionState;
  acceptedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  resultDigest: string | null;
  errorCode: string | null;
  reconciliationState: ReconciliationState;
}

export interface ExecutionTransaction {
  /** `SELECT ... FOR UPDATE`：同一审批的并发消费在此串行。 */
  lockApproval(approvalId: string): Promise<ApprovalSnapshot | null>;
  /** 原子消费 nonce；nonce 属于其它审批或已消费都返回 false。 */
  consumeNonce(approvalId: string, nonceHash: string, at: string): Promise<boolean>;
  /** 插入执行记录；`approval_id` 唯一冲突必须抛出（由调用方转 APPROVAL_REPLAYED）。 */
  insertExecution(record: ActionExecutionRecord): Promise<ActionExecutionRecord>;
  markApprovalConsumed(approvalId: string, executionId: string, at: string): Promise<boolean>;
  lockExecution(executionId: string): Promise<ActionExecutionRecord | null>;
  updateExecution(executionId: string, patch: Partial<ActionExecutionRecord>): Promise<ActionExecutionRecord>;
}

export interface ActionExecutionStore {
  withTransaction<T>(fn: (tx: ExecutionTransaction) => Promise<T>): Promise<T>;
}

export interface BeginExecutionInput {
  approvalId: string;
  nonceHash: string;
  payloadHash: string;
  requestHash: string;
  executorSubjectId: string;
  connector: string;
  action: string;
  tenantId: string;
  executionId?: string;
  acceptedAt?: string;
}

export interface CompleteExecutionInput {
  executionId: string;
  state: Extract<ExecutionState, 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN'>;
  businessReceiptRef?: string | null;
  businessReceiptDigest?: string | null;
  resultDigest?: string | null;
  errorCode?: string | null;
  at?: string;
}

export interface ReconcileExecutionInput {
  executionId: string;
  outcome: 'SUCCEEDED' | 'FAILED';
  businessReceiptRef?: string | null;
  businessReceiptDigest?: string | null;
  resultDigest?: string | null;
  errorCode?: string | null;
  at?: string;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const iso = (value?: string) => (isNonEmptyString(value) ? value.trim() : new Date().toISOString());

const TERMINAL: ReadonlySet<ExecutionState> = new Set(['SUCCEEDED', 'FAILED']);
const ALLOWED_TRANSITIONS: Readonly<Record<ExecutionState, readonly ExecutionState[]>> = Object.freeze({
  ACCEPTED: ['RUNNING', 'SUCCEEDED', 'FAILED', 'UNKNOWN'],
  RUNNING: ['SUCCEEDED', 'FAILED', 'UNKNOWN'],
  SUCCEEDED: [],
  FAILED: [],
  UNKNOWN: [],
});

export function assertTransition(from: ExecutionState, to: ExecutionState): void {
  if (from === 'UNKNOWN') {
    throw new ExecutionError(409, 'EXECUTION_UNKNOWN_IMMUTABLE', 'an UNKNOWN execution can only be settled through reconciliation');
  }
  if (TERMINAL.has(from)) {
    throw new ExecutionError(409, 'EXECUTION_TRANSITION_INVALID', `execution state ${from} is terminal and cannot transition to ${to}`);
  }
  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    throw new ExecutionError(409, 'EXECUTION_TRANSITION_INVALID', `execution state cannot transition from ${from} to ${to}`);
  }
}

function assertReceipt(input: { businessReceiptRef?: string | null; businessReceiptDigest?: string | null }): void {
  if (!isNonEmptyString(input.businessReceiptRef) || !isNonEmptyString(input.businessReceiptDigest)) {
    throw new ExecutionError(409, 'EXECUTION_RECEIPT_REQUIRED', 'SUCCEEDED requires an explicit business receipt reference and digest');
  }
}

function approvalExpired(approval: ApprovalSnapshot, at: string): boolean {
  if (!approval.expiresAt) return false;
  const expiresAt = approval.expiresAt instanceof Date ? approval.expiresAt.getTime() : Date.parse(String(approval.expiresAt));
  return Number.isFinite(expiresAt) && expiresAt <= Date.parse(at);
}

/**
 * 消费审批并创建 ActionExecution（单事务）。返回的 execution 仍是 ACCEPTED：
 * **调用方必须在事务提交后**才允许调用外部 Connector。
 */
export async function beginExecution(store: ActionExecutionStore, input: BeginExecutionInput): Promise<ActionExecutionRecord> {
  if (!isNonEmptyString(input.approvalId)) throw new ExecutionError(404, 'APPROVAL_NOT_FOUND', 'approvalId is required');
  if (!isNonEmptyString(input.nonceHash) || !isNonEmptyString(input.payloadHash) || !isNonEmptyString(input.requestHash)) {
    throw new ExecutionError(409, 'APPROVAL_PAYLOAD_MISMATCH', 'nonceHash / payloadHash / requestHash are required');
  }
  const at = iso(input.acceptedAt);
  return store.withTransaction(async (tx) => {
    const approval = await tx.lockApproval(input.approvalId);
    if (!approval) throw new ExecutionError(404, 'APPROVAL_NOT_FOUND', 'approval request not found');
    if (isNonEmptyString(input.tenantId) && approval.tenantId !== input.tenantId) {
      // 跨租户不可见：与审批详情一致用 404 防枚举。
      throw new ExecutionError(404, 'TENANT_ACCESS_DENIED', 'approval request not found');
    }
    if (approval.status === 'CONSUMED') {
      throw new ExecutionError(409, 'APPROVAL_REPLAYED', 'the approval request was already consumed');
    }
    if (approval.status === 'STALE' || approval.status === 'SUPERSEDED' || approval.status === 'INVALIDATED') {
      throw new ExecutionError(409, 'APPROVAL_STALE', 'the approval request is stale or superseded; open a new round');
    }
    if (approval.status !== 'APPROVED') {
      throw new ExecutionError(409, 'APPROVAL_NOT_APPROVED', `approval request status ${approval.status} cannot be consumed`);
    }
    if (approvalExpired(approval, at)) {
      throw new ExecutionError(409, 'APPROVAL_STALE', 'the approval request has expired; open a new round');
    }
    const boundHash = approval.consumptionPayloadHash ?? approval.payloadHash;
    if (isNonEmptyString(boundHash) && boundHash !== input.payloadHash) {
      throw new ExecutionError(409, 'APPROVAL_PAYLOAD_MISMATCH', 'payloadHash does not match the approved payload');
    }
    const nonceConsumed = await tx.consumeNonce(approval.id, input.nonceHash, at);
    if (!nonceConsumed) {
      // nonce 属于其它对象或已被消费：不允许复用（跨对象 nonce 攻击）。
      throw new ExecutionError(409, 'APPROVAL_REPLAYED', 'the approval nonce is unknown, already consumed, or bound to another approval');
    }

    const record: ActionExecutionRecord = {
      id: isNonEmptyString(input.executionId) ? input.executionId.trim() : `exec_${randomUUID()}`,
      approvalId: approval.id,
      tenantId: approval.tenantId,
      action: isNonEmptyString(input.action) ? input.action.trim() : String(approval.action ?? ''),
      nonceHash: input.nonceHash,
      payloadHash: input.payloadHash,
      requestHash: input.requestHash,
      executorSubjectId: input.executorSubjectId,
      connector: input.connector,
      businessReceiptRef: null,
      businessReceiptDigest: null,
      state: 'ACCEPTED',
      acceptedAt: at,
      startedAt: null,
      finishedAt: null,
      resultDigest: null,
      errorCode: null,
      reconciliationState: 'NOT_REQUIRED',
    };
    try {
      await tx.insertExecution(record);
    } catch (error: any) {
      if (error?.code === '23505' || error?.uniqueViolation === true) {
        throw new ExecutionError(409, 'APPROVAL_REPLAYED', 'an action execution already exists for this approval');
      }
      throw error;
    }
    const consumed = await tx.markApprovalConsumed(approval.id, record.id, at);
    if (!consumed) {
      throw new ExecutionError(409, 'APPROVAL_REPLAYED', 'the approval request was consumed concurrently');
    }
    return record;
  });
}

/** 落执行结果（事务外调用外部 Connector 之后）。UNKNOWN／成功 receipt 规则在此强制。 */
export async function completeExecution(store: ActionExecutionStore, input: CompleteExecutionInput): Promise<ActionExecutionRecord> {
  const at = iso(input.at);
  return store.withTransaction(async (tx) => {
    const execution = await tx.lockExecution(input.executionId);
    if (!execution) throw new ExecutionError(404, 'EXECUTION_NOT_FOUND', 'action execution not found');
    assertTransition(execution.state, input.state);
    if (input.state === 'SUCCEEDED') assertReceipt(input);
    const patch: Partial<ActionExecutionRecord> = {
      state: input.state,
      businessReceiptRef: isNonEmptyString(input.businessReceiptRef) ? input.businessReceiptRef.trim() : execution.businessReceiptRef,
      businessReceiptDigest: isNonEmptyString(input.businessReceiptDigest) ? input.businessReceiptDigest.trim() : execution.businessReceiptDigest,
      resultDigest: isNonEmptyString(input.resultDigest) ? input.resultDigest.trim() : execution.resultDigest,
      errorCode: isNonEmptyString(input.errorCode) ? input.errorCode.trim() : execution.errorCode,
    };
    if (input.state === 'RUNNING') patch.startedAt = execution.startedAt ?? at;
    if (input.state === 'SUCCEEDED' || input.state === 'FAILED') patch.finishedAt = at;
    if (input.state === 'UNKNOWN') {
      patch.reconciliationState = 'PENDING';
      patch.errorCode = isNonEmptyString(input.errorCode) ? input.errorCode.trim() : 'EXTERNAL_RESULT_UNKNOWN';
    }
    return tx.updateExecution(execution.id, patch);
  });
}

/** 对账：只有 UNKNOWN 可以结算；SUCCEEDED 仍要求明确 receipt。 */
export async function reconcileExecution(store: ActionExecutionStore, input: ReconcileExecutionInput): Promise<ActionExecutionRecord> {
  const at = iso(input.at);
  return store.withTransaction(async (tx) => {
    const execution = await tx.lockExecution(input.executionId);
    if (!execution) throw new ExecutionError(404, 'EXECUTION_NOT_FOUND', 'action execution not found');
    if (execution.state !== 'UNKNOWN' || (execution.reconciliationState !== 'PENDING' && execution.reconciliationState !== 'NOT_REQUIRED')) {
      throw new ExecutionError(409, 'EXECUTION_RECONCILIATION_INVALID', 'only an UNKNOWN execution can be reconciled');
    }
    if (input.outcome === 'SUCCEEDED') assertReceipt(input);
    return tx.updateExecution(execution.id, {
      state: input.outcome,
      reconciliationState: input.outcome === 'SUCCEEDED' ? 'RECONCILED_SUCCEEDED' : 'RECONCILED_FAILED',
      businessReceiptRef: isNonEmptyString(input.businessReceiptRef) ? input.businessReceiptRef.trim() : null,
      businessReceiptDigest: isNonEmptyString(input.businessReceiptDigest) ? input.businessReceiptDigest.trim() : null,
      resultDigest: isNonEmptyString(input.resultDigest) ? input.resultDigest.trim() : null,
      errorCode: isNonEmptyString(input.errorCode) ? input.errorCode.trim() : null,
      finishedAt: at,
    });
  });
}

/**
 * C-03 两阶段 Round 投影：SEC 是审批／nonce／Execution 的唯一权威，Round 只是业务投影。
 * 只有「SUCCEEDED + 对账已核实 + receipt digest 非空」才是 CONSUMED；其余已消费态一律 CONSUME_PENDING。
 */
export function projectRoundStatus(input: {
  approvalStatus: ApprovalStatus | string;
  execution?: Pick<ActionExecutionRecord, 'state' | 'reconciliationState' | 'businessReceiptDigest'> | null;
}): RoundStatus {
  const { approvalStatus, execution } = input;
  if (approvalStatus === 'CONSUMED') {
    const successVerified = execution
      && execution.state === 'SUCCEEDED'
      && execution.reconciliationState === 'RECONCILED_SUCCEEDED'
      && isNonEmptyString(execution.businessReceiptDigest);
    return successVerified ? 'CONSUMED' : 'CONSUME_PENDING';
  }
  switch (approvalStatus) {
    case 'APPROVED': return execution ? 'CONSUME_PENDING' : 'APPROVED';
    case 'REJECTED': return 'REJECTED';
    case 'EXPIRED': return 'EXPIRED';
    case 'REVOKED': return 'REVOKED';
    case 'STALE':
    case 'INVALIDATED': return 'STALE';
    case 'SUPERSEDED': return 'SUPERSEDED';
    case 'UNKNOWN':
    case 'WITHDRAWN': return 'QUARANTINED';
    case 'PENDING': return 'PENDING';
    default: return 'QUARANTINED';
  }
}

/** 对账状态投影：UNKNOWN → PENDING（UI 必须显示对账按钮，不得显示成功）。 */
export function reconciliationStateOf(execution: Pick<ActionExecutionRecord, 'state' | 'reconciliationState'>): ReconciliationState {
  if (execution.state === 'UNKNOWN') {
    return execution.reconciliationState === 'NOT_REQUIRED' ? 'PENDING' : execution.reconciliationState;
  }
  return execution.reconciliationState;
}

// ---------------------------------------------------------------------------
// PostgreSQL 实现（生产路径）。与 SQL 迁移保持同步，见 governance/db/migration-v39-*.sql。
// ---------------------------------------------------------------------------

type PgLike = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }>;
  connect?: () => Promise<{ query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }>; release: () => void }>;
};

function rowToExecution(row: any): ActionExecutionRecord {
  return {
    id: row.id,
    approvalId: row.approval_id,
    tenantId: row.tenant_id,
    action: row.action,
    nonceHash: row.nonce_hash,
    payloadHash: row.payload_hash,
    requestHash: row.request_hash,
    executorSubjectId: row.executor_subject_id,
    connector: row.connector,
    businessReceiptRef: row.business_receipt_ref ?? null,
    businessReceiptDigest: row.business_receipt_digest ?? null,
    state: row.state,
    acceptedAt: row.accepted_at instanceof Date ? row.accepted_at.toISOString() : String(row.accepted_at),
    startedAt: row.started_at ? (row.started_at instanceof Date ? row.started_at.toISOString() : String(row.started_at)) : null,
    finishedAt: row.finished_at ? (row.finished_at instanceof Date ? row.finished_at.toISOString() : String(row.finished_at)) : null,
    resultDigest: row.result_digest ?? null,
    errorCode: row.error_code ?? null,
    reconciliationState: row.reconciliation_state,
  };
}

export class PgActionExecutionStore implements ActionExecutionStore {
  constructor(private readonly pool: PgLike) {}

  async withTransaction<T>(fn: (tx: ExecutionTransaction) => Promise<T>): Promise<T> {
    const client = this.pool.connect ? await this.pool.connect() : { query: this.pool.query, release: () => {} };
    try {
      await client.query('BEGIN');
      const result = await fn(pgTransaction(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}

export function pgTransaction(client: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }): ExecutionTransaction {
  return {
    async lockApproval(approvalId) {
      const { rows } = await client.query(
        `SELECT id, tenant_id, status, payload_hash, payload_hash_current, consumed_at, action_execution_id, round, expires_at
           FROM approvals WHERE id=$1 FOR UPDATE`,
        [approvalId],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        tenantId: row.tenant_id,
        status: row.status,
        action: null,
        payloadHash: row.payload_hash ?? null,
        consumptionPayloadHash: row.payload_hash_current ?? row.payload_hash ?? null,
        round: row.round ?? 1,
        expiresAt: row.expires_at ?? null,
        consumedAt: row.consumed_at ?? null,
        actionExecutionId: row.action_execution_id ?? null,
      };
    },
    async consumeNonce(approvalId, nonceHash, at) {
      const { rows } = await client.query(
        `UPDATE approval_nonce SET consumed_at=$3
          WHERE nonce_hash=$1 AND approval_id=$2 AND consumed_at IS NULL
          RETURNING nonce_hash`,
        [nonceHash, approvalId, at],
      );
      return rows.length > 0;
    },
    async insertExecution(record) {
      const { rows } = await client.query(
        `INSERT INTO action_execution
           (id, approval_id, tenant_id, action, nonce_hash, payload_hash, request_hash, executor_subject_id, connector,
            state, accepted_at, reconciliation_state)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [
          record.id, record.approvalId, record.tenantId, record.action, record.nonceHash, record.payloadHash,
          record.requestHash, record.executorSubjectId, record.connector, record.state, record.acceptedAt,
          record.reconciliationState,
        ],
      );
      return rowToExecution(rows[0]);
    },
    async markApprovalConsumed(approvalId, executionId, at) {
      const { rows } = await client.query(
        `UPDATE approvals SET status='CONSUMED', consumed_at=$2, action_execution_id=$3, updated_at=now()
          WHERE id=$1 AND status='APPROVED' RETURNING id`,
        [approvalId, at, executionId],
      );
      return rows.length > 0;
    },
    async lockExecution(executionId) {
      const { rows } = await client.query('SELECT * FROM action_execution WHERE id=$1 FOR UPDATE', [executionId]);
      return rows[0] ? rowToExecution(rows[0]) : null;
    },
    async updateExecution(executionId, patch) {
      const current = (await client.query('SELECT * FROM action_execution WHERE id=$1 FOR UPDATE', [executionId])).rows[0];
      if (!current) throw new ExecutionError(404, 'EXECUTION_NOT_FOUND', 'action execution not found');
      const merged = { ...rowToExecution(current), ...patch };
      const { rows } = await client.query(
        `UPDATE action_execution SET
            state=$2, business_receipt_ref=$3, business_receipt_digest=$4, result_digest=$5, error_code=$6,
            reconciliation_state=$7, started_at=$8, finished_at=$9, updated_at=now()
          WHERE id=$1 RETURNING *`,
        [
          executionId, merged.state, merged.businessReceiptRef, merged.businessReceiptDigest, merged.resultDigest,
          merged.errorCode, merged.reconciliationState, merged.startedAt, merged.finishedAt,
        ],
      );
      return rowToExecution(rows[0]);
    },
  };
}

/** 视图投影（UI／API）：不包含 nonce 原文，只保留 hash 与状态。 */
export function executionView(record: ActionExecutionRecord): Record<string, unknown> {
  return {
    schemaVersion: ACTION_EXECUTION_SCHEMA_VERSION,
    id: record.id,
    approvalId: record.approvalId,
    tenantId: record.tenantId,
    action: record.action,
    nonceHash: record.nonceHash,
    payloadHash: record.payloadHash,
    requestHash: record.requestHash,
    executorSubjectId: record.executorSubjectId,
    connector: record.connector,
    businessReceiptRef: record.businessReceiptRef,
    businessReceiptDigest: record.businessReceiptDigest,
    state: record.state,
    acceptedAt: record.acceptedAt,
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    resultDigest: record.resultDigest,
    errorCode: record.errorCode,
    reconciliationState: reconciliationStateOf(record),
  };
}
