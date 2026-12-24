/**
 * GAPC-P0-07 B 侧：消费新的 DENY Decision（`STOP_SESSION_AND_REVOKE_LEASE`）→
 * 终止对应 Session、撤销/释放 SessionLease，并把同一 Decision ID 提交给 RUN 收尾在途 TaskRun。
 *
 * 契约：
 *   - `docs/contracts/gapc-p0-07-b-session-decision-consumption.md`（PR-B 增补）；
 *   - `docs/contracts/gapc-p0-07-run-revocation.md` §4/§4.1/§4.2/§5（RUN 侧 Decision 消费与收尾）；
 *   - `docs/contracts/gapc-p0-05-decision-grant-authority.md` §2.2/§3（Decision 证据与 `pol.grant.*`）；
 *   - `docs/contracts/lease-generation.md` §2.2/§4.2（Lease 撤销与 generation 语义）。
 *
 * 边界（硬）：
 *   - 只消费 Decision，不铸造 Decision、不临场自选策略；策略/原因必须与 `GRANT_DENY_POLICY_CATALOG`
 *     一致，且 `consumerGuidance` 必须为 `STOP_SESSION_AND_REVOKE_LEASE`；
 *   - `DENY_ONLY` / 旧 ALLOW（PERMIT/ALLOW）/ 缺失或错误的策略 / 无 `grantId` 或 `revocationEpoch`
 *     证据 → 失败关闭（不终止、不改任何状态）；
 *   - 只写 DELIV 自有表：`market_session`（TERMINATED + epoch+1）、`market_lease`（REVOKED +
 *     首次撤销 generation+1）、`authz_log`（`mkt.session.terminate`）、`outbox_events`；
 *   - **不写** `market_grant`、`runtime_assignments`、`task_run` 历史行、`task_run_lease_binding`；
 *   - RUN 收尾只调用 RUN 既有 helper `applyGrantDecisionToTaskRun`（等价 RUN HTTP 路由
 *     `POST /api/v1/task-runs/:id/authorization-decision` 的同一逻辑）；B 不直接改 TaskRun 状态；
 *   - 与 C 旧级联（C `revokeGrant` 仍写 `market_session=TERMINATED` / `market_lease=REVOKED`）兼容：
 *     已终止/已撤销时幂等确认、补审计、提交 RUN，不二次递增 `revocation_epoch`/`lease_generation`，
 *     不恢复 ACTIVE；
 *   - RUN 提交失败不回滚已终止的 Session/Lease，不静默成功：写失败审计、返回 `ok:false`，
 *     调用方以同一 `decisionId` 重试即可（Session/Lease 幂等，RUN 侧只补未收尾的任务）。
 */
import type { Pool } from 'pg';
import {
  evaluateGrantAuthority,
  readAuthoritativeGrant,
} from '../grant-authority.js';
import { enqueueOutbox } from '../outbox.js';
import {
  applyGrantDecisionToTaskRun,
  GRANT_DECISION_DENY_ONLY_GUIDANCE,
  GRANT_DECISION_IN_FLIGHT_STATUSES,
  GRANT_DECISION_STOP_GUIDANCE,
  GRANT_DECISION_TERMINATION_SOURCE,
  resolveGrantDecisionPolicy,
  type ApplyGrantDecisionResult,
} from '../task-run-revocation.js';

export const SESSION_DECISION_CONSUME_ACTION = 'mkt.session.terminate';
export const SESSION_GRANT_DECISION_SOURCE = GRANT_DECISION_TERMINATION_SOURCE;
export const SESSION_GRANT_DECISION_SYSTEM_REASON = 'GRANT_DECISION_TERMINATION';
export const SESSION_GRANT_DECISION_AUDIT_EVENT = 'SESSION_GRANT_DECISION_TERMINATED';
export const SESSION_GRANT_DECISION_OUTBOX_EVENT = 'market.session.terminated.v1';
export const SESSION_GRANT_DECISION_RUN_SUBMITTED_EVENT = 'SESSION_GRANT_DECISION_RUN_SUBMITTED';
export const SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED_EVENT = 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED';
export const SESSION_GRANT_DECISION_CONSUME_FAILED_EVENT = 'SESSION_GRANT_DECISION_CONSUME_FAILED';
export const SESSION_GRANT_DECISION_DEFAULT_ACTOR = 'system:grant-decision';
export const SESSION_GRANT_DECISION_DEFAULT_ORIGIN = 'session-api';

export const SESSION_DECISION_ERROR_CODES = Object.freeze({
  DECISION_REQUIRED: 'AUTHORIZATION_DECISION_REQUIRED',
  DECISION_NOT_FOUND: 'AUTHORIZATION_DECISION_NOT_FOUND',
  GRANT_EVIDENCE_REQUIRED: 'AUTHORIZATION_DECISION_GRANT_EVIDENCE_REQUIRED',
  GRANT_MISMATCH: 'AUTHORIZATION_DECISION_GRANT_MISMATCH',
  GRANT_UNAVAILABLE: 'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE',
  EPOCH_STALE: 'AUTHORIZATION_DECISION_EPOCH_STALE',
  EPOCH_MISMATCH: 'AUTHORIZATION_DECISION_EPOCH_MISMATCH',
  DECISION_STALE: 'AUTHORIZATION_DECISION_STALE',
  SESSION_MISMATCH: 'AUTHORIZATION_DECISION_SESSION_MISMATCH',
  TASK_MISMATCH: 'AUTHORIZATION_DECISION_TASK_SESSION_MISMATCH',
  TENANT_DENIED: 'TENANT_ACCESS_DENIED',
  SESSION_NOT_FOUND: 'SESSION_NOT_FOUND',
  RUN_NOT_FOUND: 'RUN_NOT_FOUND',
  UNAVAILABLE: 'AUTHORIZATION_DECISION_UNAVAILABLE',
  RUN_SUBMISSION_FAILED: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
  SESSION_CONCURRENT_UPDATE: 'SESSION_CONCURRENT_UPDATE',
});

const SETTLED_LEASE_STATUSES = ['REVOKED', 'EXPIRED', 'OFFLINE_HALTED'] as const;

type Failure = { status: number; code: string; message: string; details?: Record<string, unknown>; retryable?: boolean };

const failure = (
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
  retryable?: boolean,
): Failure => ({
  status,
  code,
  message,
  ...(details === undefined ? {} : { details }),
  ...(retryable === undefined ? {} : { retryable }),
});

export function isSessionDecisionFailure(value: unknown): value is Failure {
  return Boolean(value && typeof value === 'object' && 'code' in value && 'status' in value);
}

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const trimOrNull = (value: unknown): string | null => (nonEmpty(value) ? value.trim() : null);
const intOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
};

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export interface SessionGrantDecisionEvidence {
  decisionRecordId: string;
  tenantId: string | null;
  subject: string | null;
  subjectKind: string | null;
  action: string | null;
  resource: string | null;
  effect: string;
  reasonCode: string;
  policyId: string | null;
  policyVersion: string | null;
  policyDigest: string | null;
  grantId: string | null;
  revocationEpoch: number | null;
  grantStatus: string | null;
  grantRevision: number | null;
  pdpDecisionId: string | null;
  sessionId: string | null;
  taskRunId: string | null;
  runtimeActorSessionId: string | null;
  runtimeActorTaskId: string | null;
  decidedAt: string | Date | null;
}

/** 只读读取一条 Decision 证据行；DB 错误向上抛出（调用方失败关闭）。 */
export async function loadSessionGrantDecisionEvidence(
  db: Db,
  decisionId: string,
): Promise<SessionGrantDecisionEvidence | null> {
  const id = trimOrNull(decisionId);
  if (!id) return null;
  const { rows } = await db.query(
    `SELECT id, subject, subject_kind, action, resource, decision, reason, decided_at, tenant_id,
            policy_version, policy_digest,
            environment->>'grantId' AS grant_id,
            NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch,
            environment->>'grantStatus' AS grant_status,
            NULLIF(environment->>'grantRevision','')::int AS grant_revision,
            environment->>'policyId' AS policy_id,
            environment->>'pdpDecisionId' AS pdp_decision_id,
            environment->>'sessionId' AS session_id,
            environment->>'taskRunId' AS task_run_id,
            environment->'runtimeActor'->>'sessionId' AS runtime_actor_session_id,
            environment->'runtimeActor'->>'taskId' AS runtime_actor_task_id
       FROM authorization_decisions
      WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    decisionRecordId: String(row.id),
    tenantId: trimOrNull(row.tenant_id),
    subject: trimOrNull(row.subject),
    subjectKind: trimOrNull(row.subject_kind),
    action: trimOrNull(row.action),
    resource: trimOrNull(row.resource),
    effect: String(row.decision ?? ''),
    reasonCode: String(row.reason ?? ''),
    policyId: trimOrNull(row.policy_id),
    policyVersion: trimOrNull(row.policy_version),
    policyDigest: trimOrNull(row.policy_digest),
    grantId: trimOrNull(row.grant_id),
    revocationEpoch: intOrNull(row.revocation_epoch),
    grantStatus: trimOrNull(row.grant_status),
    grantRevision: intOrNull(row.grant_revision),
    pdpDecisionId: trimOrNull(row.pdp_decision_id),
    sessionId: trimOrNull(row.session_id),
    taskRunId: trimOrNull(row.task_run_id),
    runtimeActorSessionId: trimOrNull(row.runtime_actor_session_id),
    runtimeActorTaskId: trimOrNull(row.runtime_actor_task_id),
    decidedAt: row.decided_at ?? null,
  };
}

export type SessionDecisionTargetResolution =
  | { ok: true; sessionId: string | null; taskRunId: string | null }
  | { ok: false; code: string; message: string; details?: Record<string, unknown> };

/**
 * 纯函数：从 Decision 证据与调用方路径/body 解析目标 Session/TaskRun。
 * 证据内部（顶层 `sessionId`/`taskRunId` 与 `runtimeActor.sessionId`/`taskId`）不一致，或调用方
 * 覆盖值与证据不一致 → 失败关闭（不猜测、不把 Decision 重放到另一个 Session/TaskRun）。
 */
export function resolveSessionDecisionTarget(input: {
  evidence: Pick<SessionGrantDecisionEvidence,
    'sessionId' | 'taskRunId' | 'runtimeActorSessionId' | 'runtimeActorTaskId'>;
  sessionId?: string | null;
  taskRunId?: string | null;
}): SessionDecisionTargetResolution {
  const evidenceSessionIds = [...new Set(
    [trimOrNull(input.evidence.sessionId), trimOrNull(input.evidence.runtimeActorSessionId)].filter(Boolean) as string[],
  )];
  if (evidenceSessionIds.length > 1) {
    return {
      ok: false,
      code: SESSION_DECISION_ERROR_CODES.SESSION_MISMATCH,
      message: 'authorization decision carries conflicting session evidence',
      details: { evidenceSessionIds },
    };
  }
  const evidenceSessionId = evidenceSessionIds[0] ?? null;
  const overrideSessionId = trimOrNull(input.sessionId);
  if (overrideSessionId && evidenceSessionId && overrideSessionId !== evidenceSessionId) {
    return {
      ok: false,
      code: SESSION_DECISION_ERROR_CODES.SESSION_MISMATCH,
      message: 'authorization decision belongs to a different session than the requested session',
      details: { requestedSessionId: overrideSessionId, decisionSessionId: evidenceSessionId },
    };
  }

  const evidenceTaskRunIds = [...new Set(
    [trimOrNull(input.evidence.taskRunId), trimOrNull(input.evidence.runtimeActorTaskId)].filter(Boolean) as string[],
  )];
  if (evidenceTaskRunIds.length > 1) {
    return {
      ok: false,
      code: SESSION_DECISION_ERROR_CODES.TASK_MISMATCH,
      message: 'authorization decision carries conflicting TaskRun evidence',
      details: { evidenceTaskRunIds },
    };
  }
  const evidenceTaskRunId = evidenceTaskRunIds[0] ?? null;
  const overrideTaskRunId = trimOrNull(input.taskRunId);
  if (overrideTaskRunId && evidenceTaskRunId && overrideTaskRunId !== evidenceTaskRunId) {
    return {
      ok: false,
      code: SESSION_DECISION_ERROR_CODES.TASK_MISMATCH,
      message: 'authorization decision belongs to a different TaskRun than the requested TaskRun',
      details: { requestedTaskRunId: overrideTaskRunId, decisionTaskRunId: evidenceTaskRunId },
    };
  }
  return {
    ok: true,
    sessionId: overrideSessionId ?? evidenceSessionId,
    taskRunId: overrideTaskRunId ?? evidenceTaskRunId,
  };
}

export interface SessionDecisionLeaseOutcome {
  leaseId: string;
  beforeStatus: string;
  afterStatus: string;
  generationBefore: number;
  generationAfter: number;
  revocationEpochBefore: number;
  revocationEpochAfter: number;
  changed: boolean;
}

export interface SessionDecisionTaskSubmission {
  taskRunId: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  changed: boolean;
  skippedReason?: string;
}

export interface SessionDecisionRunSubmissionFailure {
  taskRunId: string | null;
  code: string;
  message: string;
  retryable: boolean;
  status?: number;
  action?: string;
  skipCode?: string;
}

export interface SessionDecisionRunSubmission {
  attempted: boolean;
  ok: boolean;
  transport: 'in_process_helper';
  submitted: SessionDecisionTaskSubmission[];
  failed: SessionDecisionRunSubmissionFailure[];
}

export type SessionDecisionConsumeAction =
  | 'TERMINATE_SESSION_AND_LEASE'
  | 'DENY_ONLY'
  | 'DECISION_NOT_DENY'
  | 'POLICY_NOT_TERMINATING'
  | 'NO_SESSION_TARGET';

export interface ConsumeSessionGrantDecisionResult {
  ok: boolean;
  applied: boolean;
  action: SessionDecisionConsumeAction;
  decisionId: string;
  effect: string;
  reasonCode: string;
  policyId: string | null;
  policyVersion: string | null;
  policyDigest: string | null;
  consumerGuidance: string | null;
  grantId: string | null;
  revocationEpoch: number | null;
  pdpDecisionId: string | null;
  tenantId: string | null;
  sessionId: string | null;
  origin: string;
  session: {
    beforeStatus: string | null;
    afterStatus: string | null;
    changed: boolean;
    revocationEpochBefore: number | null;
    revocationEpochAfter: number | null;
  };
  leases: SessionDecisionLeaseOutcome[];
  runSubmission: SessionDecisionRunSubmission;
  idempotentReplay: boolean;
  auditWritten: boolean;
  outboxEventWritten: boolean;
  cascadeCompatibility: boolean;
  skipCode?: string;
  skippedTaskRuns?: Array<{ taskRunId: string; reason: string; assignmentGrantId?: string | null }>;
}

export type GrantDecisionRunSubmitter = (
  pool: Pool,
  input: {
    decisionId: string;
    taskRunId?: string | null;
    tenantId?: string | null;
    actor?: string | null;
    now?: Date;
  },
) => Promise<ApplyGrantDecisionResult>;

export interface ConsumeSessionGrantDecisionInput {
  decisionId: string;
  sessionId?: string | null;
  taskRunId?: string | null;
  tenantId?: string | null;
  actor?: string | null;
  origin?: string | null;
  now?: Date;
  /** 测试/嵌入注入；生产默认使用 RUN 既有 helper。 */
  runSubmitter?: GrantDecisionRunSubmitter;
}

interface SessionDecisionTargetRow {
  id: string;
  status: string;
  submit: boolean;
}

interface ExistingAuditRow {
  existing: boolean;
}

async function auditExists(
  db: Db,
  action: string,
  resource: string,
  event: string,
  decisionId: string,
  taskRunId?: string,
): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 AS existing
       FROM authz_log
      WHERE action=$1 AND resource=$2
        AND data_scope IS NOT NULL AND left(btrim(data_scope),1)='{'
        AND (data_scope::jsonb)->>'event'=$3
        AND (data_scope::jsonb)->>'decisionId'=$4
        ${taskRunId === undefined ? '' : "AND (data_scope::jsonb)->>'taskRunId'=$5"}
      LIMIT 1`,
    taskRunId === undefined ? [action, resource, event, decisionId] : [action, resource, event, decisionId, taskRunId],
  );
  return Boolean((rows[0] as ExistingAuditRow | undefined)?.existing);
}

async function writeSessionAudit(
  db: Db,
  input: {
    actor: string;
    resource: string;
    allowed: boolean;
    dataScope: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,$5)',
    [input.actor, input.resource, SESSION_DECISION_CONSUME_ACTION, JSON.stringify(input.dataScope), input.allowed],
  );
}

function decisionEvidenceFields(evidence: SessionGrantDecisionEvidence, policy: { reasonCode: string; policyId: string; consumerGuidance: string }): Record<string, unknown> {
  return {
    source: SESSION_GRANT_DECISION_SOURCE,
    decisionId: evidence.decisionRecordId,
    policyId: policy.policyId,
    grantId: evidence.grantId,
    revocationEpoch: evidence.revocationEpoch,
    reasonCode: policy.reasonCode,
    consumerGuidance: policy.consumerGuidance,
    decision: {
      id: evidence.decisionRecordId,
      effect: evidence.effect,
      reasonCode: policy.reasonCode,
      policyId: policy.policyId,
      policyVersion: evidence.policyVersion,
      policyDigest: evidence.policyDigest,
      grantId: evidence.grantId,
      grantStatus: evidence.grantStatus,
      revocationEpoch: evidence.revocationEpoch,
      grantRevision: evidence.grantRevision,
      pdpDecisionId: evidence.pdpDecisionId,
    },
  };
}

function emptyResult(
  evidence: SessionGrantDecisionEvidence,
  input: { origin: string; sessionId?: string | null; action: SessionDecisionConsumeAction; skipCode?: string },
): ConsumeSessionGrantDecisionResult {
  return {
    ok: true,
    applied: false,
    action: input.action,
    decisionId: evidence.decisionRecordId,
    effect: evidence.effect,
    reasonCode: evidence.reasonCode,
    policyId: evidence.policyId,
    policyVersion: evidence.policyVersion,
    policyDigest: evidence.policyDigest,
    consumerGuidance: null,
    grantId: evidence.grantId,
    revocationEpoch: evidence.revocationEpoch,
    pdpDecisionId: evidence.pdpDecisionId,
    tenantId: evidence.tenantId,
    sessionId: input.sessionId ?? null,
    origin: input.origin,
    session: {
      beforeStatus: null,
      afterStatus: null,
      changed: false,
      revocationEpochBefore: null,
      revocationEpochAfter: null,
    },
    leases: [],
    runSubmission: { attempted: false, ok: true, transport: 'in_process_helper', submitted: [], failed: [] },
    idempotentReplay: false,
    auditWritten: false,
    outboxEventWritten: false,
    cascadeCompatibility: false,
    ...(input.skipCode === undefined ? {} : { skipCode: input.skipCode }),
  };
}

/**
 * 消费一条新的 DENY Decision：终止对应 Session、撤销 Lease，并把同一 Decision ID 提交给 RUN。
 *
 * 返回对象始终尽量完整（失败时也给出已发生的部分），便于 HTTP 路由/工具门审计与重试判断。
 * 约定的失败关闭（抛 `{status, code, message, details?}`，调用方转 HTTP 错误）：
 *   - 无 decisionId → 400 `AUTHORIZATION_DECISION_REQUIRED`；
 *   - Decision 不存在 → 404 `AUTHORIZATION_DECISION_NOT_FOUND`；
 *   - 跨租户/Decision 无租户 → 403 `TENANT_ACCESS_DENIED`；
 *   - STOP 缺 grantId/revocationEpoch → 409 `AUTHORIZATION_DECISION_GRANT_EVIDENCE_REQUIRED`；
 *   - Session/TaskRun 证据冲突 → 409 `AUTHORIZATION_DECISION_SESSION_MISMATCH` /
 *     `AUTHORIZATION_DECISION_TASK_SESSION_MISMATCH`；
 *   - Session 不存在 → 404 `SESSION_NOT_FOUND`；Session 的 grant 不匹配 → 409
 *     `AUTHORIZATION_DECISION_GRANT_MISMATCH`；Grant 权威回读失败/缺失 → 409/503 失败关闭；
 *   - Decision 旧 epoch / Grant 已恢复有效 → 409 `AUTHORIZATION_DECISION_EPOCH_*` / `..._STALE`
 *     （旧 DENY 不重放）；
 *   - Decision/Session/Grant 存储不可用 → 503 `AUTHORIZATION_DECISION_UNAVAILABLE`（状态不变）。
 */
export async function consumeGrantDecisionForSession(
  pool: Pool,
  input: ConsumeSessionGrantDecisionInput,
): Promise<ConsumeSessionGrantDecisionResult> {
  const decisionId = trimOrNull(input?.decisionId);
  if (!decisionId) {
    throw failure(400, SESSION_DECISION_ERROR_CODES.DECISION_REQUIRED,
      'decisionId is required; session-api does not choose termination without a Decision');
  }
  const now = input?.now instanceof Date && !Number.isNaN(input.now.getTime()) ? input.now : new Date();
  const origin = trimOrNull(input?.origin) ?? SESSION_GRANT_DECISION_DEFAULT_ORIGIN;
  const actor = trimOrNull(input?.actor) ?? SESSION_GRANT_DECISION_DEFAULT_ACTOR;
  const expectedTenant = trimOrNull(input?.tenantId);

  let evidence: SessionGrantDecisionEvidence | null;
  try {
    evidence = await loadSessionGrantDecisionEvidence(pool, decisionId);
  } catch {
    throw failure(503, SESSION_DECISION_ERROR_CODES.UNAVAILABLE,
      'authorization decision store is unavailable; no session or lease was changed', { reason: 'DECISION_STORE_UNAVAILABLE' });
  }
  if (!evidence) {
    throw failure(404, SESSION_DECISION_ERROR_CODES.DECISION_NOT_FOUND,
      'authorization decision not found; no session or lease was changed');
  }
  if (!evidence.tenantId) {
    throw failure(403, SESSION_DECISION_ERROR_CODES.TENANT_DENIED,
      'authorization decision has no tenant; refusing cross-tenant consumption');
  }
  if (expectedTenant && expectedTenant !== evidence.tenantId) {
    throw failure(403, SESSION_DECISION_ERROR_CODES.TENANT_DENIED,
      'authorization decision belongs to another tenant; no session or lease was changed');
  }
  const tenantId = evidence.tenantId;

  // 1) 旧 ALLOW（PERMIT/ALLOW）不重放：只有新的 DENY 才进入消费路径。
  if (evidence.effect !== 'DENY') {
    return emptyResult(evidence, {
      origin,
      action: 'DECISION_NOT_DENY',
      skipCode: 'DECISION_EFFECT_NOT_DENY',
      sessionId: resolveSessionDecisionTarget({ evidence, sessionId: input?.sessionId, taskRunId: input?.taskRunId }).ok
        ? (trimOrNull(input?.sessionId) ?? trimOrNull(evidence.sessionId) ?? trimOrNull(evidence.runtimeActorSessionId))
        : null,
    });
  }

  // 2) 策略必须来自 `pol.grant.*` 目录且 reason 与目录一致；B 不临场自选策略。
  const resolved = resolveGrantDecisionPolicy(evidence);
  if (!resolved.ok) {
    return emptyResult(evidence, { origin, action: 'POLICY_NOT_TERMINATING', skipCode: resolved.code });
  }
  const policy = resolved.policy;
  if (policy.consumerGuidance === GRANT_DECISION_DENY_ONLY_GUIDANCE) {
    return {
      ...emptyResult(evidence, { origin, action: 'DENY_ONLY', skipCode: 'DENY_ONLY_NO_TERMINATION' }),
      consumerGuidance: policy.consumerGuidance,
    };
  }
  if (policy.consumerGuidance !== GRANT_DECISION_STOP_GUIDANCE) {
    return {
      ...emptyResult(evidence, { origin, action: 'POLICY_NOT_TERMINATING', skipCode: 'POLICY_GUIDANCE_UNSUPPORTED' }),
      consumerGuidance: policy.consumerGuidance,
    };
  }

  // 3) STOP Decision 必须带完整 Grant 证据（grantId + 整数 revocationEpoch）。
  if (!evidence.grantId || evidence.revocationEpoch === null || !Number.isInteger(evidence.revocationEpoch)) {
    throw failure(409, SESSION_DECISION_ERROR_CODES.GRANT_EVIDENCE_REQUIRED,
      'STOP decision is missing grantId/revocationEpoch evidence; session-api refuses to terminate without complete Decision evidence');
  }
  const decisionGrantId = evidence.grantId;
  const decisionEpoch = evidence.revocationEpoch;

  // 4) 目标 Session/TaskRun 解析（证据内部/与调用方覆盖值冲突 → 失败关闭）。
  const target = resolveSessionDecisionTarget({
    evidence,
    sessionId: input?.sessionId,
    taskRunId: input?.taskRunId,
  });
  if (!target.ok) {
    throw failure(409, target.code, target.message, target.details);
  }
  const targetSessionId = target.sessionId;
  if (!targetSessionId) {
    // 例如 legacy/无会话上下文的工具门 DENY：没有可终止的对应 Session。不自选、不猜测。
    return {
      ...emptyResult(evidence, { origin, action: 'NO_SESSION_TARGET', skipCode: 'DECISION_SESSION_EVIDENCE_REQUIRED' }),
      consumerGuidance: policy.consumerGuidance,
    };
  }
  const explicitTaskRunId = target.taskRunId;
  const evidenceFields = decisionEvidenceFields(evidence, policy);
  const runSubmitter: GrantDecisionRunSubmitter = input?.runSubmitter ?? applyGrantDecisionToTaskRun;

  const skippedTaskRuns: Array<{ taskRunId: string; reason: string; assignmentGrantId?: string | null }> = [];
  let sessionChanged = false;
  let leasesChanged = false;
  let sessionBeforeStatus: string | null = null;
  let sessionAfterStatus: string | null = null;
  let sessionEpochBefore: number | null = null;
  let sessionEpochAfter: number | null = null;
  let leases: SessionDecisionLeaseOutcome[] = [];
  let auditWritten = false;
  let outboxEventWritten = false;
  let cascadeCompatibility = false;
  let targetTasks: SessionDecisionTargetRow[] = [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const session = (await client.query('SELECT * FROM market_session WHERE session_id=$1 FOR UPDATE', [targetSessionId])).rows[0];
    if (!session) {
      throw failure(404, SESSION_DECISION_ERROR_CODES.SESSION_NOT_FOUND, 'session not found; no session or lease was changed');
    }
    if (String(session.tenant_id) !== tenantId) {
      throw failure(403, SESSION_DECISION_ERROR_CODES.TENANT_DENIED,
        'session belongs to another tenant than the authorization decision; no session or lease was changed');
    }
    if (String(session.grant_id ?? '') !== decisionGrantId) {
      throw failure(409, SESSION_DECISION_ERROR_CODES.GRANT_MISMATCH,
        'session grant_id does not match the Decision grantId; no session or lease was changed', {
          sessionId: targetSessionId,
          sessionGrantId: session.grant_id ?? null,
          decisionGrantId,
        });
    }

    // 5) 权威 Grant 新鲜度校验：旧 epoch / 已恢复有效的旧 DENY 不重放。
    //    B 只读 `market_grant`（P0-05 单一权威读取），不写 Grant、不改变 Decision 引用策略。
    let grantSnapshot;
    try {
      grantSnapshot = await readAuthoritativeGrant(client, { grantId: decisionGrantId, tenantId, now });
    } catch {
      throw failure(503, SESSION_DECISION_ERROR_CODES.GRANT_UNAVAILABLE,
        'authoritative grant storage is unavailable; no session or lease was changed', { reason: 'GRANT_STORE_UNAVAILABLE' });
    }
    if (!grantSnapshot) {
      throw failure(409, SESSION_DECISION_ERROR_CODES.GRANT_MISMATCH,
        'authoritative grant row for the Decision grantId is missing in the tenant; no session or lease was changed', {
          decisionGrantId,
          tenantId,
        });
    }
    if (grantSnapshot.revocationEpoch !== decisionEpoch) {
      const stale = grantSnapshot.revocationEpoch > decisionEpoch;
      throw failure(409, stale ? SESSION_DECISION_ERROR_CODES.EPOCH_STALE : SESSION_DECISION_ERROR_CODES.EPOCH_MISMATCH,
        'Decision revocationEpoch does not match the current authoritative grant epoch; a fresh Decision is required',
        {
          decisionGrantId,
          decisionRevocationEpoch: decisionEpoch,
          currentGrantRevocationEpoch: grantSnapshot.revocationEpoch,
        });
    }
    const grantEvaluation = evaluateGrantAuthority(grantSnapshot, { expectedTenantId: tenantId, now });
    if (grantEvaluation.valid) {
      throw failure(409, SESSION_DECISION_ERROR_CODES.DECISION_STALE,
        'authoritative grant is currently valid again; a stale DENY Decision cannot terminate the session', {
          decisionGrantId,
          currentGrantStatus: grantSnapshot.effectiveStatus,
          decisionPolicyId: policy.policyId,
        });
    }

    // 6) 解析目标 TaskRun（只读；B 不改 TaskRun 状态，提交给 RUN 收尾）。
    if (explicitTaskRunId) {
      const { rows } = await client.query(
        `SELECT t.id, t.status, t.session_id AS run_session_id, t.assignment_id,
                b.session_id AS binding_session_id,
                a.grant_id AS assignment_grant_id
           FROM task_run t
           LEFT JOIN task_run_lease_binding b ON b.task_run_id=t.id AND b.status='ACTIVE'
           LEFT JOIN runtime_assignments a ON a.id=t.assignment_id
          WHERE t.id=$1`,
        [explicitTaskRunId],
      );
      const row = rows[0];
      if (!row) {
        throw failure(404, SESSION_DECISION_ERROR_CODES.RUN_NOT_FOUND,
          'task run not found; no session or lease was changed', { taskRunId: explicitTaskRunId });
      }
      const linkedSessions = [trimOrNull(row.run_session_id), trimOrNull(row.binding_session_id)].filter(Boolean) as string[];
      if (!linkedSessions.includes(targetSessionId)) {
        throw failure(409, SESSION_DECISION_ERROR_CODES.TASK_MISMATCH,
          'task run is not linked to the requested session; no session or lease was changed', {
            taskRunId: explicitTaskRunId,
            requestedSessionId: targetSessionId,
            linkedSessions,
          });
      }
      if (String(row.assignment_grant_id ?? '') !== decisionGrantId) {
        throw failure(409, SESSION_DECISION_ERROR_CODES.GRANT_MISMATCH,
          'task run Assignment grant_id does not match the Decision grantId; no session or lease was changed', {
            taskRunId: explicitTaskRunId,
            assignmentGrantId: row.assignment_grant_id ?? null,
            decisionGrantId,
          });
      }
      targetTasks = [{ id: String(row.id), status: String(row.status), submit: true }];
    } else {
      const { rows } = await client.query(
        `SELECT t.id, t.status, t.session_id AS run_session_id, t.assignment_id,
                b.session_id AS binding_session_id,
                a.grant_id AS assignment_grant_id
           FROM task_run t
           LEFT JOIN task_run_lease_binding b ON b.task_run_id=t.id AND b.status='ACTIVE'
           LEFT JOIN runtime_assignments a ON a.id=t.assignment_id
          WHERE (t.session_id=$1 OR b.session_id=$1)
            AND t.status = ANY($2::text[])
          ORDER BY t.id`,
        [targetSessionId, [...GRANT_DECISION_IN_FLIGHT_STATUSES]],
      );
      for (const row of rows) {
        const taskRunId = String(row.id);
        if (String(row.assignment_grant_id ?? '') !== decisionGrantId) {
          // 会话的 grant 与 Decision 一致；在途任务却挂在别的/缺失的 grant 上属于不一致数据：
          // 不把它提交给 RUN（RUN 会 409），但记录 skipped 证据，不阻塞 Session 终止。
          skippedTaskRuns.push({
            taskRunId,
            reason: 'ASSIGNMENT_GRANT_MISMATCH_NOT_SUBMITTED',
            assignmentGrantId: row.assignment_grant_id ?? null,
          });
          continue;
        }
        targetTasks.push({ id: taskRunId, status: String(row.status), submit: true });
      }
    }

    // 7) 终止 Session（已 TERMINATED 时幂等确认，不二次 +epoch）。
    sessionBeforeStatus = String(session.status);
    sessionEpochBefore = intOrNull(session.revocation_epoch);
    if (sessionBeforeStatus === 'TERMINATED') {
      sessionChanged = false;
      cascadeCompatibility = true;
      sessionAfterStatus = sessionBeforeStatus;
      sessionEpochAfter = sessionEpochBefore;
    } else {
      const updated = (await client.query(
        `UPDATE market_session
            SET status='TERMINATED', revocation_epoch=revocation_epoch+1, updated_at=now()
          WHERE session_id=$1 AND status=$2
          RETURNING status, revocation_epoch`,
        [targetSessionId, sessionBeforeStatus],
      )).rows[0];
      if (!updated) {
        throw failure(409, SESSION_DECISION_ERROR_CODES.SESSION_CONCURRENT_UPDATE,
          'session state changed concurrently; no session or lease was changed', { sessionId: targetSessionId });
      }
      sessionChanged = true;
      sessionAfterStatus = String(updated.status);
      sessionEpochAfter = intOrNull(updated.revocation_epoch);
    }

    // 8) 撤销/释放 Lease（已结算的 lease 保留历史；首次撤销 generation+1、epoch 单调不降）。
    const leaseRows = (await client.query(
      `SELECT lease_id, status, lease_generation, revocation_epoch
         FROM market_lease WHERE session_id=$1 ORDER BY sequence DESC, lease_id DESC FOR UPDATE`,
      [targetSessionId],
    )).rows;
    for (const lease of leaseRows) {
      const leaseId = String(lease.lease_id);
      const beforeStatus = String(lease.status);
      const generationBefore = Number(lease.lease_generation ?? 1);
      const epochBefore = Number(lease.revocation_epoch ?? 0);
      if ((SETTLED_LEASE_STATUSES as readonly string[]).includes(beforeStatus)) {
        if (beforeStatus === 'REVOKED') cascadeCompatibility = true;
        leases.push({
          leaseId,
          beforeStatus,
          afterStatus: beforeStatus,
          generationBefore,
          generationAfter: generationBefore,
          revocationEpochBefore: epochBefore,
          revocationEpochAfter: epochBefore,
          changed: false,
        });
        continue;
      }
      const updated = (await client.query(
        `UPDATE market_lease
            SET status='REVOKED', lease_generation=lease_generation+1,
                revocation_epoch=GREATEST(revocation_epoch, $2), updated_at=now()
          WHERE lease_id=$1 AND status=$3
          RETURNING status, lease_generation, revocation_epoch`,
        [leaseId, decisionEpoch, beforeStatus],
      )).rows[0];
      if (!updated) {
        throw failure(409, SESSION_DECISION_ERROR_CODES.SESSION_CONCURRENT_UPDATE,
          'lease state changed concurrently; no session or lease was changed', { leaseId });
      }
      leasesChanged = true;
      leases.push({
        leaseId,
        beforeStatus,
        afterStatus: String(updated.status),
        generationBefore,
        generationAfter: Number(updated.lease_generation ?? generationBefore),
        revocationEpochBefore: epochBefore,
        revocationEpochAfter: Number(updated.revocation_epoch ?? epochBefore),
        changed: true,
      });
    }

    // 9) 审计 + 事件（按 Decision+Session 幂等；C 旧级联已终止时也要补审计）。
    const auditResource = `market_session:${targetSessionId}`;
    const alreadyAudited = await auditExists(
      client, SESSION_DECISION_CONSUME_ACTION, auditResource, SESSION_GRANT_DECISION_AUDIT_EVENT, evidence.decisionRecordId,
    );
    if (!alreadyAudited) {
      const leaseEvidence = leases.map((lease) => ({ ...lease }));
      await writeSessionAudit(client, {
        actor,
        resource: auditResource,
        allowed: true,
        dataScope: {
          systemReason: SESSION_GRANT_DECISION_SYSTEM_REASON,
          event: SESSION_GRANT_DECISION_AUDIT_EVENT,
          ...evidenceFields,
          sessionId: targetSessionId,
          tenantId,
          fromStatus: sessionBeforeStatus,
          toStatus: sessionAfterStatus,
          sessionChanged,
          sessionRevocationEpochBefore: sessionEpochBefore,
          sessionRevocationEpochAfter: sessionEpochAfter,
          leases: leaseEvidence,
          leasesChanged,
          taskRunIds: targetTasks.map((task) => task.id),
          skippedTaskRuns,
          cascadeCompatibility,
          origin,
          consumedAt: now.toISOString(),
        },
      });
      await enqueueOutbox(client as any, 'market_session', targetSessionId, SESSION_GRANT_DECISION_OUTBOX_EVENT, {
        sessionId: targetSessionId,
        tenantId,
        fromStatus: sessionBeforeStatus,
        toStatus: sessionAfterStatus,
        sessionChanged,
        sessionRevocationEpoch: sessionEpochAfter,
        leases: leases.map((lease) => ({ ...lease })),
        taskRunIds: targetTasks.map((task) => task.id),
        skippedTaskRuns,
        cascadeCompatibility,
        origin,
        consumedAt: now.toISOString(),
        ...evidenceFields,
      });
      auditWritten = true;
      outboxEventWritten = true;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (isSessionDecisionFailure(error)) throw error;
    throw failure(503, SESSION_DECISION_ERROR_CODES.UNAVAILABLE,
      'authorization decision consumption failed before commit; no session or lease was changed', {
        reason: 'CONSUME_FAILED',
      });
  } finally {
    client.release();
  }

  // 10) 提交 RUN 收尾（在 Session/Lease 事务提交之后；失败不回滚已终止状态，不静默成功）。
  const submitted: SessionDecisionTaskSubmission[] = [];
  const failed: SessionDecisionRunSubmissionFailure[] = [];
  for (const task of targetTasks) {
    if (!task.submit) continue;
    try {
      const runResult = await runSubmitter(pool, {
        decisionId: evidence.decisionRecordId,
        taskRunId: task.id,
        tenantId,
        actor,
        now,
      });
      if (runResult.action === 'TERMINATE_TASKRUNS') {
        const runItems = runResult.taskRuns.length ? runResult.taskRuns : [{
          taskRunId: task.id, fromStatus: task.status, toStatus: task.status, changed: false,
          skippedReason: 'RUN_NO_TASK_RESULT',
        }];
        for (const item of runItems) {
          const submission: SessionDecisionTaskSubmission = {
            taskRunId: item.taskRunId,
            action: runResult.action,
            fromStatus: item.fromStatus ?? null,
            toStatus: item.toStatus ?? null,
            changed: Boolean(item.changed),
            ...(item.skippedReason ? { skippedReason: item.skippedReason } : {}),
          };
          submitted.push(submission);
          await recordRunSubmissionAudit(pool, {
            ok: true,
            actor,
            tenantId,
            sessionId: targetSessionId,
            decisionId: evidence.decisionRecordId,
            taskRunId: submission.taskRunId,
            action: submission.action,
            fromStatus: submission.fromStatus,
            toStatus: submission.toStatus,
            changed: submission.changed,
            skippedReason: submission.skippedReason,
            origin,
          }).catch(() => {});
        }
      } else {
        failed.push({
          taskRunId: task.id,
          code: 'RUN_DECISION_NOT_APPLIED',
          message: `RUN did not apply the STOP decision (action=${runResult.action}, skipCode=${runResult.skipCode ?? 'null'})`,
          retryable: false,
          action: runResult.action,
          ...(runResult.skipCode ? { skipCode: runResult.skipCode } : {}),
        });
        await recordRunSubmissionAudit(pool, {
          ok: false,
          actor,
          tenantId,
          sessionId: targetSessionId,
          decisionId: evidence.decisionRecordId,
          taskRunId: task.id,
          code: 'RUN_DECISION_NOT_APPLIED',
          message: `RUN action=${runResult.action}`,
          retryable: false,
          origin,
        }).catch(() => {});
      }
    } catch (error) {
      const normalized = normalizeFailure(error, 'RUN_SUBMISSION_FAILED');
      failed.push({
        taskRunId: task.id,
        code: normalized.code,
        message: normalized.message,
        retryable: normalized.retryable !== false,
        ...(normalized.status === undefined ? {} : { status: normalized.status }),
      });
      await recordRunSubmissionAudit(pool, {
        ok: false,
        actor,
        tenantId,
        sessionId: targetSessionId,
        decisionId: evidence.decisionRecordId,
        taskRunId: task.id,
        code: normalized.code,
        message: normalized.message,
        retryable: normalized.retryable !== false,
        origin,
      }).catch(() => {});
    }
  }

  const runSubmission: SessionDecisionRunSubmission = {
    attempted: targetTasks.some((task) => task.submit),
    ok: failed.length === 0,
    transport: 'in_process_helper',
    submitted,
    failed,
  };
  const taskChanged = submitted.some((item) => item.changed);
  const sessionOrLeaseChanged = sessionChanged || leasesChanged;
  const idempotentReplay = !auditWritten && !sessionOrLeaseChanged && !taskChanged;
  return {
    ok: runSubmission.ok,
    applied: sessionOrLeaseChanged || taskChanged,
    action: 'TERMINATE_SESSION_AND_LEASE',
    decisionId: evidence.decisionRecordId,
    effect: evidence.effect,
    reasonCode: evidence.reasonCode,
    policyId: policy.policyId,
    policyVersion: evidence.policyVersion,
    policyDigest: evidence.policyDigest,
    consumerGuidance: policy.consumerGuidance,
    grantId: decisionGrantId,
    revocationEpoch: decisionEpoch,
    pdpDecisionId: evidence.pdpDecisionId,
    tenantId,
    sessionId: targetSessionId,
    origin,
    session: {
      beforeStatus: sessionBeforeStatus,
      afterStatus: sessionAfterStatus,
      changed: sessionChanged,
      revocationEpochBefore: sessionEpochBefore,
      revocationEpochAfter: sessionEpochAfter,
    },
    leases,
    runSubmission,
    idempotentReplay,
    auditWritten,
    outboxEventWritten,
    cascadeCompatibility,
    ...(skippedTaskRuns.length ? { skippedTaskRuns } : {}),
  };
}

async function recordRunSubmissionAudit(
  db: Db,
  input: {
    ok: boolean;
    actor: string;
    tenantId: string;
    sessionId: string;
    decisionId: string;
    taskRunId: string | null;
    origin: string;
    action?: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    changed?: boolean;
    skippedReason?: string;
    code?: string;
    message?: string;
    retryable?: boolean;
  },
): Promise<void> {
  const resource = `market_session:${input.sessionId}`;
  const event = input.ok ? SESSION_GRANT_DECISION_RUN_SUBMITTED_EVENT : SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED_EVENT;
  if (input.ok) {
    const existing = await auditExists(
      db, SESSION_DECISION_CONSUME_ACTION, resource, event, input.decisionId, String(input.taskRunId ?? ''),
    );
    if (existing) return;
  }
  await writeSessionAudit(db, {
    actor: input.actor,
    resource,
    allowed: input.ok,
    dataScope: {
      systemReason: SESSION_GRANT_DECISION_SYSTEM_REASON,
      event,
      decisionId: input.decisionId,
      sessionId: input.sessionId,
      tenantId: input.tenantId,
      taskRunId: input.taskRunId,
      runTransport: 'in_process_helper',
      runAction: input.action ?? null,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      changed: input.changed ?? null,
      skippedReason: input.skippedReason ?? null,
      errorCode: input.code ?? null,
      errorMessage: input.message ?? null,
      retryable: input.retryable ?? null,
      origin: input.origin,
    },
  });
}

export interface GrantStopDecisionHookInput {
  decisionId: string;
  effect: string;
  reasonCode: string;
  policyId?: string | null;
  grantId?: string | null;
  revocationEpoch?: number | null;
  tenantId?: string | null;
  actor?: string | null;
  origin?: string | null;
}

export interface GrantStopDecisionHookSummary {
  ok: boolean;
  action: string;
  applied: boolean;
  decisionId: string;
  sessionId?: string | null;
  consumerGuidance?: string | null;
  runSubmission?: {
    attempted: boolean;
    ok: boolean;
    transport: 'in_process_helper';
    submitted: number;
    failed: number;
    retryable?: boolean;
  };
  error?: { status: number; code: string; message: string; retryable: boolean };
}

export type GrantStopDecisionHook = (
  input: GrantStopDecisionHookInput,
) => Promise<GrantStopDecisionHookSummary | null>;

function normalizeFailure(error: unknown, fallbackCode = 'AUTHORIZATION_DECISION_UNAVAILABLE'): {
  status: number;
  code: string;
  message: string;
  retryable?: boolean;
} {
  if (isSessionDecisionFailure(error)) {
    return { status: error.status, code: error.code, message: error.message, ...(error.retryable === undefined ? {} : { retryable: error.retryable }) };
  }
  const anyError = error as { status?: unknown; code?: unknown; message?: unknown } | null;
  const status = typeof anyError?.status === 'number' ? anyError.status : 503;
  const code = typeof anyError?.code === 'string' && anyError.code ? anyError.code : fallbackCode;
  const message = typeof anyError?.message === 'string' && anyError.message ? anyError.message : 'authorization decision consumption failed';
  return { status, code, message, retryable: status >= 500 };
}

export function summarizeSessionDecisionResult(result: ConsumeSessionGrantDecisionResult): GrantStopDecisionHookSummary {
  return {
    ok: result.ok,
    action: result.action,
    applied: result.applied,
    decisionId: result.decisionId,
    sessionId: result.sessionId,
    consumerGuidance: result.consumerGuidance,
    runSubmission: {
      attempted: result.runSubmission.attempted,
      ok: result.runSubmission.ok,
      transport: 'in_process_helper',
      submitted: result.runSubmission.submitted.length,
      failed: result.runSubmission.failed.length,
      ...(result.runSubmission.failed.some((item) => item.retryable) ? { retryable: true } : {}),
    },
  };
}

/**
 * 工具门 STOP DENY 消费 hook：先读取/校验 Decision，再走与手工 `session-api` 相同的消费路径。
 * 非 DENY / 非 STOP 策略 / DENY_ONLY 返回 null（不改变工具门错误结构、不终止）；
 * 消费失败（Session 缺失、Grant 读取失败、RUN 提交失败等）返回可观察的失败摘要并写失败审计，
 * 绝不让 Tool 调用因消费失败而变成放行。
 */
export function createGrantStopDecisionHook(
  pool: Pool,
  options: { origin?: string; now?: () => Date } = {},
): GrantStopDecisionHook {
  const origin = trimOrNull(options.origin) ?? 'tool-gate';
  return async (input: GrantStopDecisionHookInput) => {
    if (!input || input.effect !== 'DENY') return null;
    const decisionId = trimOrNull(input.decisionId);
    if (!decisionId) return null;
    try {
      const result = await consumeGrantDecisionForSession(pool, {
        decisionId,
        tenantId: trimOrNull(input.tenantId),
        actor: trimOrNull(input.actor),
        origin,
        now: options.now?.(),
      });
      if (result.action === 'TERMINATE_SESSION_AND_LEASE' || result.action === 'NO_SESSION_TARGET') {
        return summarizeSessionDecisionResult(result);
      }
      return null;
    } catch (error) {
      const normalized = normalizeFailure(error);
      await writeSessionAudit(pool, {
        actor: trimOrNull(input.actor) ?? SESSION_GRANT_DECISION_DEFAULT_ACTOR,
        resource: `market_decision:${decisionId}`,
        allowed: false,
        dataScope: {
          systemReason: SESSION_GRANT_DECISION_SYSTEM_REASON,
          event: SESSION_GRANT_DECISION_CONSUME_FAILED_EVENT,
          decisionId,
          tenantId: trimOrNull(input.tenantId),
          policyId: trimOrNull(input.policyId),
          grantId: trimOrNull(input.grantId),
          revocationEpoch: input.revocationEpoch ?? null,
          reasonCode: trimOrNull(input.reasonCode),
          errorCode: normalized.code,
          errorMessage: normalized.message,
          errorStatus: normalized.status,
          retryable: normalized.retryable !== false,
          origin,
        },
      }).catch(() => {});
      return {
        ok: false,
        action: 'CONSUME_FAILED',
        applied: false,
        decisionId,
        error: {
          status: normalized.status,
          code: normalized.code,
          message: normalized.message,
          retryable: normalized.retryable !== false,
        },
      };
    }
  };
}

/** 工具门调用 hook 的安全包装：hook 异常不改变工具门拒绝语义。 */
export async function invokeGrantStopDecisionHook(
  hook: GrantStopDecisionHook | null | undefined,
  input: GrantStopDecisionHookInput,
): Promise<GrantStopDecisionHookSummary | null> {
  if (typeof hook !== 'function') return null;
  try {
    return await hook(input);
  } catch (error) {
    const normalized = normalizeFailure(error);
    return {
      ok: false,
      action: 'CONSUME_FAILED',
      applied: false,
      decisionId: trimOrNull(input?.decisionId) ?? '',
      error: {
        status: normalized.status,
        code: normalized.code,
        message: normalized.message,
        retryable: normalized.retryable !== false,
      },
    };
  }
}
