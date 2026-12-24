/**
 * GAPC-P0-07 RUN 侧：按 Decision 引用策略终止/收尾在途 TaskRun（RUN 域）。
 *
 * 依据：
 *   - `.tasks/in-progress/AC-M3-CONTRACT/contract.md` §2.1/§2.2/§2.3、§4.1 B4/B5/B7/B8/B9/B10/B11、
 *     §4.2 R5/R6/R7/R9/R12/R13；
 *   - `docs/contracts/gapc-p0-05-decision-grant-authority.md` §2.2/§2.3/§3.2（Decision 证据与 Policy ID）；
 *   - `docs/contracts/gapc-p0-07-run-revocation.md`。
 *
 * 语义边界（RUN 只消费 Decision，不产生 Decision）：
 *   - Decision ID 以 `authorization_decisions.id` 为主；同时读取
 *     `environment->>'policyId'` / `->>'grantId'` / `->>'revocationEpoch'` / `->>'grantStatus'`
 *     与 `environment->>'pdpDecisionId'` 供审计；
 *   - 只执行 `GRANT_DENY_POLICY_CATALOG` 中 `consumerGuidance=STOP_SESSION_AND_REVOKE_LEASE`
 *     的 `pol.grant.*` 策略（B9：由 Decision 引用 Policy ID，RUN 不临场另选策略）；
 *   - `DENY_ONLY`（`pol.grant.not_found.deny` / `pol.grant.tenant_required.deny`）只拒绝该次
 *     受保护调用，不触发终止；
 *   - 没有 Decision / Decision 非 DENY / 策略不在目录 / Grant 证据缺失 → 不自选收尾（失败关闭，
 *     状态不变）；
 *   - RUN 不写 `market_grant`/`market_session`/`market_lease`、不写 `delivery/session-api`；
 *     会话终止与 Lease 释放属 PR-B；
 *   - 不直接改写历史 `task_run.result`、各 digest、已发布 Release/Digest；只写
 *     `task_run.status`/`task_run.termination`/`updated_at` 及审计（outbox + authz_log）。
 */
import type { Pool } from 'pg';
import {
  GRANT_DENY_POLICY_CATALOG,
  evaluateGrantAuthority,
  readAuthoritativeGrant,
  type GrantDenyPolicyDescriptor,
} from './grant-authority.js';
import { assertTaskRunTransition } from './task-run-state.js';
import { releaseTaskRunLeaseBinding, TASK_TERMINAL_RELEASE_REASONS } from './delivery/lease-occupancy.js';
import { enqueueOutbox } from './outbox.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const GRANT_DECISION_TERMINATION_SOURCE = 'GAPC_P0_07_GRANT_DECISION';
export const GRANT_DECISION_TERMINATION_AUDIT_ACTION = 'run.task.control';
export const GRANT_DECISION_TERMINATION_REASON = 'GRANT_DECISION';
export const GRANT_DECISION_STOP_GUIDANCE = 'STOP_SESSION_AND_REVOKE_LEASE';
export const GRANT_DECISION_DENY_ONLY_GUIDANCE = 'DENY_ONLY';

/** 进入 STOP 收尾的在途状态（PENDING 未进入执行且不可走 TERMINATION_REQUESTED 边）。 */
export const GRANT_DECISION_IN_FLIGHT_STATUSES = ['RUNNING', 'DISPATCHING', 'AWAITING_REVIEW'] as const;

type Failure = { status: number; code: string; message: string; details?: Record<string, unknown> };
const failure = (status: number, code: string, message: string, details?: Record<string, unknown>): Failure =>
  ({ status, code, message, ...(details ? { details } : {}) });
const isFailure = (value: unknown): value is Failure => Boolean(value && typeof value === 'object' && 'code' in value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const iso = (now: Date) => now.toISOString();

export interface AuthorizationDecisionEvidence {
  /** `authorization_decisions.id`（P0-07 主引用口径）。 */
  decisionRecordId: string;
  tenantId: string | null;
  subject: string | null;
  action: string | null;
  resource: string | null;
  requestId: string | null;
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
  decidedAt: string | Date | null;
}

export interface ResolvedGrantDecisionPolicy {
  policyId: string;
  reasonCode: string;
  consumerGuidance: GrantDenyPolicyDescriptor['consumerGuidance'];
}

/** 读取一条 Decision 证据行（只读；失败上抛，调用方失败关闭）。 */
export async function loadAuthorizationDecisionEvidence(
  db: Db,
  decisionId: string,
): Promise<AuthorizationDecisionEvidence | null> {
  const id = isNonEmptyString(decisionId) ? decisionId.trim() : '';
  if (!id) return null;
  const { rows } = await db.query(
    `SELECT id, subject, resource, action, decision, reason, decided_at, tenant_id, request_id,
            policy_version, policy_digest,
            environment->>'grantId' AS grant_id,
            NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch,
            environment->>'grantStatus' AS grant_status,
            NULLIF(environment->>'grantRevision','')::int AS grant_revision,
            environment->>'policyId' AS policy_id,
            environment->>'pdpDecisionId' AS pdp_decision_id
       FROM authorization_decisions
      WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    decisionRecordId: String(row.id),
    tenantId: isNonEmptyString(row.tenant_id) ? row.tenant_id.trim() : null,
    subject: isNonEmptyString(row.subject) ? row.subject : null,
    action: isNonEmptyString(row.action) ? row.action : null,
    resource: isNonEmptyString(row.resource) ? row.resource : null,
    requestId: isNonEmptyString(row.request_id) ? row.request_id : null,
    effect: String(row.decision ?? ''),
    reasonCode: String(row.reason ?? ''),
    policyId: isNonEmptyString(row.policy_id) ? row.policy_id.trim() : null,
    policyVersion: isNonEmptyString(row.policy_version) ? row.policy_version : null,
    policyDigest: isNonEmptyString(row.policy_digest) ? row.policy_digest : null,
    grantId: isNonEmptyString(row.grant_id) ? row.grant_id.trim() : null,
    revocationEpoch: Number.isInteger(Number(row.revocation_epoch)) && row.revocation_epoch !== null
      ? Number(row.revocation_epoch) : null,
    grantStatus: isNonEmptyString(row.grant_status) ? row.grant_status.trim() : null,
    grantRevision: Number.isInteger(Number(row.grant_revision)) && row.grant_revision !== null
      ? Number(row.grant_revision) : null,
    pdpDecisionId: isNonEmptyString(row.pdp_decision_id) ? row.pdp_decision_id : null,
    decidedAt: row.decided_at ?? null,
  };
}

/**
 * 纯函数：按 Decision 引用的 `policyId` 解析 `pol.grant.*` 消费策略。
 * `policyId` 与 reason 必须与目录一致；任何缺失/不一致返回 `malformed`（调用方不得自选收尾）。
 */
export function resolveGrantDecisionPolicy(
  evidence: Pick<AuthorizationDecisionEvidence, 'policyId' | 'reasonCode'>,
): { ok: true; policy: ResolvedGrantDecisionPolicy } | { ok: false; code: string } {
  const policyId = isNonEmptyString(evidence?.policyId) ? evidence.policyId.trim() : '';
  const reasonCode = typeof evidence?.reasonCode === 'string' ? evidence.reasonCode.trim() : '';
  if (!policyId) return { ok: false, code: 'DECISION_POLICY_ID_MISSING' };
  const descriptor = GRANT_DENY_POLICY_CATALOG.find((entry) => entry.policyId === policyId);
  if (!descriptor) return { ok: false, code: 'DECISION_POLICY_NOT_GRANT_CATALOG' };
  if (descriptor.reasonCode !== reasonCode) return { ok: false, code: 'DECISION_POLICY_REASON_MISMATCH' };
  return {
    ok: true,
    policy: {
      policyId: descriptor.policyId,
      reasonCode: descriptor.reasonCode,
      consumerGuidance: descriptor.consumerGuidance,
    },
  };
}

/** 终止证据里记录的 Decision 引用字段（camelCase 与 environment 的 camelCase 对齐，见契约 §5）。 */
export function grantDecisionTerminationFields(
  evidence: AuthorizationDecisionEvidence,
  policy: ResolvedGrantDecisionPolicy,
): Record<string, unknown> {
  return {
    source: GRANT_DECISION_TERMINATION_SOURCE,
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

export interface GrantDecisionTaskRunResult {
  taskRunId: string;
  fromStatus: string;
  toStatus: string | null;
  changed: boolean;
  skippedReason?: string;
}

export interface ApplyGrantDecisionResult {
  applied: boolean;
  action:
    | 'TERMINATE_TASKRUNS'
    | 'DENY_ONLY'
    | 'DECISION_NOT_DENY'
    | 'POLICY_NOT_TERMINATING';
  decisionId: string;
  effect: string;
  reasonCode: string;
  policyId: string | null;
  consumerGuidance: string | null;
  grantId: string | null;
  revocationEpoch: number | null;
  skipCode?: string;
  taskRuns: GrantDecisionTaskRunResult[];
}

async function writeTerminationAudit(
  db: Db,
  input: {
    tenantId: string;
    taskRunId: string;
    fromStatus: string;
    reason: string;
    actor: string;
    evidenceFields: Record<string, unknown>;
    chain: string[];
  },
): Promise<void> {
  await db.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,true)',
    [
      input.actor,
      `task_run:${input.taskRunId}`,
      GRANT_DECISION_TERMINATION_AUDIT_ACTION,
      JSON.stringify({
        systemReason: GRANT_DECISION_TERMINATION_REASON,
        taskRunId: input.taskRunId,
        fromStatus: input.fromStatus,
        reason: input.reason,
        chain: input.chain,
        ...input.evidenceFields,
      }),
    ],
  );
  await enqueueOutbox(db as any, 'task_run', input.taskRunId, `taskrun.${input.tenantId}.TERMINATION_REQUESTED`, {
    taskRunId: input.taskRunId,
    fromStatus: input.fromStatus,
    reason: input.reason,
    chain: input.chain,
    ...input.evidenceFields,
  });
}

/**
 * 消费一条新的 DENY Decision，按 Decision 引用策略对在途 TaskRun 执行终止/收尾。
 *
 * @param input.taskRunId 指定时只处理该 TaskRun（并校验其 Assignment 的 grant_id 与 Decision 的
 *                        grantId 一致）；缺省时按 `runtime_assignments.grant_id = decision.grantId`
 *                        找出该 Grant 的全部在途 TaskRun。
 * @param input.tenantId 调用方已验证的租户；提供时与 Decision/任务租户比对。
 */
export async function applyGrantDecisionToTaskRun(
  pool: Pool,
  input: {
    decisionId: string;
    taskRunId?: string | null;
    tenantId?: string | null;
    actor?: string | null;
    now?: Date;
  },
): Promise<ApplyGrantDecisionResult> {
  const decisionId = isNonEmptyString(input?.decisionId) ? input.decisionId.trim() : '';
  if (!decisionId) {
    throw failure(400, 'AUTHORIZATION_DECISION_REQUIRED', 'decisionId is required; RUN does not choose termination without a Decision');
  }
  const evidence = await loadAuthorizationDecisionEvidence(pool, decisionId);
  if (!evidence) {
    throw failure(404, 'AUTHORIZATION_DECISION_NOT_FOUND', 'authorization decision not found; no TaskRun was changed');
  }
  const expectedTenant = isNonEmptyString(input?.tenantId) ? input.tenantId.trim() : null;
  if (expectedTenant && evidence.tenantId && expectedTenant !== evidence.tenantId) {
    throw failure(403, 'TENANT_ACCESS_DENIED', 'authorization decision belongs to another tenant');
  }
  const baseResult: ApplyGrantDecisionResult = {
    applied: false,
    action: 'POLICY_NOT_TERMINATING',
    decisionId: evidence.decisionRecordId,
    effect: evidence.effect,
    reasonCode: evidence.reasonCode,
    policyId: evidence.policyId,
    consumerGuidance: null,
    grantId: evidence.grantId,
    revocationEpoch: evidence.revocationEpoch,
    taskRuns: [],
  };
  if (evidence.effect !== 'DENY') {
    return { ...baseResult, action: 'DECISION_NOT_DENY', skipCode: 'DECISION_EFFECT_NOT_DENY' };
  }
  const resolved = resolveGrantDecisionPolicy(evidence);
  if (!resolved.ok) {
    return { ...baseResult, skipCode: resolved.code };
  }
  const policy = resolved.policy;
  if (policy.consumerGuidance === GRANT_DECISION_DENY_ONLY_GUIDANCE) {
    return { ...baseResult, action: 'DENY_ONLY', consumerGuidance: policy.consumerGuidance, skipCode: 'DENY_ONLY_NO_TERMINATION' };
  }
  if (policy.consumerGuidance !== GRANT_DECISION_STOP_GUIDANCE) {
    return { ...baseResult, consumerGuidance: policy.consumerGuidance, skipCode: 'POLICY_GUIDANCE_UNSUPPORTED' };
  }
  if (!isNonEmptyString(evidence.grantId) || evidence.revocationEpoch === null || !Number.isInteger(evidence.revocationEpoch)) {
    throw failure(409, 'AUTHORIZATION_DECISION_GRANT_EVIDENCE_REQUIRED',
      'STOP decision is missing grant_id/revocation_epoch evidence; RUN refuses to terminate without complete Decision evidence');
  }

  const now = input.now instanceof Date ? input.now : new Date();
  const actor = isNonEmptyString(input.actor) ? input.actor.trim() : 'system:grant-decision';
  const effectiveTenant = expectedTenant ?? evidence.tenantId;
  const evidenceFields = grantDecisionTerminationFields(evidence, policy);
  const taskRunId = isNonEmptyString(input.taskRunId) ? input.taskRunId.trim() : null;
  const client = await pool.connect();
  const results: GrantDecisionTaskRunResult[] = [];
  try {
    await client.query('BEGIN');
    let targets: any[] = [];
    if (taskRunId) {
      const { rows } = await client.query(
        `SELECT t.*, n.tenant_id AS node_tenant_id, a.grant_id AS assignment_grant_id
           FROM task_run t
           JOIN runtime_instance ri ON ri.id = t.runtime_instance_id
           JOIN node n ON n.id = ri.node_id
           LEFT JOIN runtime_assignments a ON a.id = t.assignment_id
          WHERE t.id = $1
          FOR UPDATE OF t`,
        [taskRunId],
      );
      const row = rows[0];
      if (!row) throw failure(404, 'RUN_NOT_FOUND', 'task run not found');
      const nodeTenant = isNonEmptyString(row.node_tenant_id) ? row.node_tenant_id.trim() : null;
      if (effectiveTenant && nodeTenant && nodeTenant !== effectiveTenant) {
        throw failure(403, 'TENANT_ACCESS_DENIED', 'task run or authorization decision belongs to another tenant');
      }
      if (!isNonEmptyString(row.assignment_id) || row.assignment_grant_id !== evidence.grantId) {
        throw failure(409, 'AUTHORIZATION_DECISION_GRANT_MISMATCH',
          'task run Assignment grant_id does not match the Decision grantId; no TaskRun was changed', {
            taskRunId,
            decisionGrantId: evidence.grantId,
            assignmentGrantId: row.assignment_grant_id ?? null,
          });
      }
      targets = [row];
    } else {
      const { rows } = await client.query(
        `SELECT t.*, n.tenant_id AS node_tenant_id, a.grant_id AS assignment_grant_id
           FROM task_run t
           JOIN runtime_instance ri ON ri.id = t.runtime_instance_id
           JOIN node n ON n.id = ri.node_id
           JOIN runtime_assignments a ON a.id = t.assignment_id
          WHERE a.grant_id = $1
            AND ($2::text IS NULL OR n.tenant_id = $2)
            AND t.status = ANY($3::text[])
          ORDER BY t.id
          FOR UPDATE OF t`,
        [evidence.grantId, effectiveTenant, GRANT_DECISION_IN_FLIGHT_STATUSES],
      );
      targets = rows;
    }

    // ACX-RUN-LEASE-M3：STOP Decision 新鲜度（旧 epoch / 旧 DENY 不重放）。
    // 只对**将要变更的在途目标**复核：Decision 的 grantId/revocationEpoch 必须等于当前权威
    // market_grant 行，且该 Grant 当前确实无效（非有效 ACTIVE / 未过期）；Grant 读取失败失败关闭。
    // 与 B session-api 的新鲜度判定同口径，但 RUN 直连入口不依赖调用方已做预检（fail-closed）。
    const mutableTargets = targets.filter((row) => GRANT_DECISION_IN_FLIGHT_STATUSES
      .includes(String(row.status) as (typeof GRANT_DECISION_IN_FLIGHT_STATUSES)[number]));
    if (mutableTargets.length) {
      const tenants = new Set<string>();
      for (const row of mutableTargets) {
        const tenantId = String(row.node_tenant_id ?? effectiveTenant ?? evidence.tenantId ?? '').trim();
        if (tenantId) tenants.add(tenantId);
      }
      if (!tenants.size) {
        throw failure(409, 'AUTHORIZATION_DECISION_GRANT_MISMATCH',
          'tenant cannot be resolved for the authoritative grant freshness check; no TaskRun was changed');
      }
      for (const tenantId of tenants) {
        let currentGrant;
        try {
          currentGrant = await readAuthoritativeGrant(client, { grantId: evidence.grantId, tenantId, now });
        } catch {
          throw failure(503, 'AUTHORIZATION_DECISION_UNAVAILABLE',
            'authoritative grant storage is unavailable; no TaskRun was changed', { reason: 'GRANT_STORE_UNAVAILABLE' });
        }
        if (!currentGrant) {
          throw failure(409, 'AUTHORIZATION_DECISION_GRANT_MISMATCH',
            'authoritative grant row was not found for the Decision grantId in the target tenant; no TaskRun was changed', {
              decisionGrantId: evidence.grantId,
              tenantId,
            });
        }
        if (currentGrant.revocationEpoch !== evidence.revocationEpoch) {
          const stale = currentGrant.revocationEpoch > (evidence.revocationEpoch ?? -1);
          throw failure(409, stale ? 'AUTHORIZATION_DECISION_EPOCH_STALE' : 'AUTHORIZATION_DECISION_EPOCH_MISMATCH',
            'Decision revocationEpoch does not match the current authoritative grant epoch; a fresh Decision is required', {
              decisionGrantId: evidence.grantId,
              decisionRevocationEpoch: evidence.revocationEpoch,
              currentGrantRevocationEpoch: currentGrant.revocationEpoch,
            });
        }
        const evaluation = evaluateGrantAuthority(currentGrant, { expectedTenantId: tenantId, now });
        if (evaluation.valid) {
          throw failure(409, 'AUTHORIZATION_DECISION_STALE',
            'authoritative grant is currently valid again; a stale DENY Decision cannot terminate TaskRuns', {
              decisionGrantId: evidence.grantId,
              currentGrantStatus: currentGrant.effectiveStatus,
              decisionPolicyId: policy.policyId,
            });
        }
      }
    }

    for (const row of targets) {
      const fromStatus = String(row.status);
      const tenantId = String(row.node_tenant_id ?? effectiveTenant ?? '');
      if (['TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED', 'TERMINATED_UNCERTAIN'].includes(fromStatus)) {
        results.push({ taskRunId: String(row.id), fromStatus, toStatus: fromStatus, changed: false, skippedReason: 'ALREADY_TERMINATING_OR_FINAL' });
        continue;
      }
      if (fromStatus === 'RUNNING' || fromStatus === 'DISPATCHING') {
        assertTaskRunTransition(fromStatus, 'TERMINATION_REQUESTED');
        const chain = [fromStatus, 'TERMINATION_REQUESTED'];
        const termination = {
          requestedAt: iso(now),
          requestedBy: actor,
          reason: policy.reasonCode,
          status: 'TERMINATION_REQUESTED',
          chain,
          requestedSafePoint: 'SP1_AFTER_CURRENT_TOOL',
          ...evidenceFields,
        };
        const updated = await client.query(
          `UPDATE task_run SET status='TERMINATION_REQUESTED', termination=$2::jsonb, updated_at=now()
            WHERE id=$1 AND status=$3 RETURNING id`,
          [row.id, JSON.stringify(termination), fromStatus],
        );
        if (!updated.rows[0]) {
          results.push({ taskRunId: String(row.id), fromStatus, toStatus: fromStatus, changed: false, skippedReason: 'CONCURRENT_UPDATE' });
          continue;
        }
        await writeTerminationAudit(client, {
          tenantId, taskRunId: String(row.id), fromStatus, reason: policy.reasonCode, actor, evidenceFields, chain,
        });
        results.push({ taskRunId: String(row.id), fromStatus, toStatus: 'TERMINATION_REQUESTED', changed: true });
        continue;
      }
      if (fromStatus === 'AWAITING_REVIEW') {
        const pending = (await client.query(
          "SELECT * FROM review_task WHERE task_run_id=$1 AND status='PENDING' ORDER BY created_at DESC LIMIT 1",
          [row.id],
        )).rows[0];
        if (pending) {
          await client.query(
            `UPDATE review_task SET status='CANCELLED', decided_by=$2, decided_at=$3,
               decision_note='grant decision stop; result not effective (P0-07)', updated_at=now() WHERE id=$1`,
            [pending.id, actor, iso(now)],
          );
          await client.query("UPDATE review_gate SET status='VOID', updated_at=now() WHERE id=$1", [pending.gate_id]);
        }
        await client.query(
          "UPDATE review_hold SET status='VOID', release_reason=$2, released_at=$3 WHERE task_run_id=$1 AND status='HELD'",
          [row.id, policy.reasonCode, iso(now)],
        );
        assertTaskRunTransition('AWAITING_REVIEW', 'TERMINATION_REQUESTED');
        await client.query(
          "UPDATE task_run SET status='TERMINATION_REQUESTED', review_state='CANCELLED', output_status='DENIED', updated_at=now() WHERE id=$1",
          [row.id],
        );
        assertTaskRunTransition('TERMINATION_REQUESTED', 'TERMINATING');
        await client.query("UPDATE task_run SET status='TERMINATING', updated_at=now() WHERE id=$1", [row.id]);
        assertTaskRunTransition('TERMINATING', 'TERMINATED');
        const chain = ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED'];
        const termination = {
          requestedAt: iso(now),
          requestedBy: actor,
          reason: policy.reasonCode,
          status: 'TERMINATED',
          chain,
          requestedSafePoint: 'SP1_AFTER_CURRENT_TOOL',
          effectiveSafePoint: 'SP1_AFTER_CURRENT_TOOL',
          terminatedAt: iso(now),
          ...evidenceFields,
        };
        const terminated = await client.query(
          `UPDATE task_run SET status='TERMINATED', review_state='CANCELLED', output_status='DENIED',
             termination=$2::jsonb, updated_at=now()
           WHERE id=$1 AND status='TERMINATING' RETURNING id`,
          [row.id, JSON.stringify(termination)],
        );
        if (!terminated.rows[0]) {
          results.push({ taskRunId: String(row.id), fromStatus, toStatus: fromStatus, changed: false, skippedReason: 'CONCURRENT_UPDATE' });
          continue;
        }
        await releaseTaskRunLeaseBinding(client, String(row.id), TASK_TERMINAL_RELEASE_REASONS.TERMINATED!, {});
        await writeTerminationAudit(client, {
          tenantId, taskRunId: String(row.id), fromStatus, reason: policy.reasonCode, actor, evidenceFields, chain,
        });
        results.push({ taskRunId: String(row.id), fromStatus, toStatus: 'TERMINATED', changed: true });
        continue;
      }
      results.push({ taskRunId: String(row.id), fromStatus, toStatus: fromStatus, changed: false, skippedReason: 'STATUS_NOT_IN_FLIGHT' });
    }
    await client.query('COMMIT');
    return {
      ...baseResult,
      applied: results.some((item) => item.changed),
      action: 'TERMINATE_TASKRUNS',
      consumerGuidance: policy.consumerGuidance,
      taskRuns: results,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (isFailure(error)) throw error;
    throw error;
  } finally {
    client.release();
  }
}
