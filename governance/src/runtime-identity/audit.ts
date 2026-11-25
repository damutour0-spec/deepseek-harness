/**
 * P1-7 运行侧审计（契约 §5）：actor 六字段 + `runtime_audit_event`。
 *
 * 六字段冻结：`runtimeIdentity / tenantId / sessionId / taskId / grantId / delegatedBy`。
 *   - `runtimeIdentity` / `tenantId` 缺失 → 拒绝执行（`AUTHORIZATION_UNAVAILABLE`）；
 *   - `sessionId` / `taskId` / `grantId` 条件必填（非会话操作可 null，但 action 必须标明）；
 *   - `delegatedBy` **只能**由服务端从已验签的 SessionManifest.principal 派生；调用方传入的
 *     值不参与决策（见 `authority.ts` 的 `RUNTIME_DELEGATION_MISMATCH`）。
 *
 * 存储分工（契约 §5）：
 *   - ERP 工具 → `erp_audit_event` expand-only 补列（`integrations/erp-audit.ts`）；
 *   - 知识/上下文/QMS/网关/PEP 拒绝 → 新表 `runtime_audit_event`（本文件）；
 *   - PDP 决策 → `authorization_decisions.environment.runtimeActor`（`pep.ts` / `erp-decisions.ts`）。
 *
 * 审计写入失败 → `RUNTIME_AUDIT_UNAVAILABLE`（503 fail-closed），调用方不得继续执行。
 */
import { randomUUID } from 'node:crypto';
import { digestContent } from '../compiler.js';
import { RUNTIME_IDENTITY_ERROR_CODES as CODES, ritError } from './errors.js';

export const RUNTIME_AUDIT_EVENT_TABLE = 'runtime_audit_event';

export type RuntimeAuditOutcome = 'PERMIT' | 'DENY' | 'ERROR';

export const RUNTIME_AUDIT_OUTCOMES: readonly RuntimeAuditOutcome[] = Object.freeze(['PERMIT', 'DENY', 'ERROR']);

/** 审计 actor 六字段（契约 §5 冻结）。 */
export interface RuntimeActor {
  runtimeIdentity: string;
  tenantId: string;
  sessionId: string | null;
  taskId: string | null;
  grantId: string | null;
  delegatedBy: string | null;
}

export interface RuntimeAuditDb {
  query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
}

export interface RuntimeAuditEventInput {
  runtimeActor: RuntimeActor;
  action: string;
  resource: string;
  outcome: RuntimeAuditOutcome;
  reasonCode?: string | null;
  decisionId?: string | null;
  assetVersionId?: string | null;
  indexBuildId?: string | null;
  providerRef?: string | null;
  dataComplete?: boolean | null;
  itemCount?: number | null;
  deniedCount?: number | null;
  details?: Record<string, unknown>;
  /** 幂等身份（同 requestId/decisionId 重放不重复写行）；缺省随机 event_id。 */
  requestId?: string | null;
  /** 会话内操作：要求 sessionId/grantId（契约 §5「会话内操作必填」）。 */
  sessionScoped?: boolean;
  /** 任务内操作：额外要求 taskId。 */
  taskScoped?: boolean;
  occurredAt?: Date | string | number;
  /** 显式 event_id（迁移/回放场景）；缺省按 requestId 内容寻址或随机。 */
  eventId?: string | null;
}

export interface RuntimeAuditRecord {
  eventId: string;
  inserted: boolean;
}

const RUNTIME_AUDIT_INSERT = `INSERT INTO ${RUNTIME_AUDIT_EVENT_TABLE}
  (event_id, tenant_id, runtime_identity, session_id, task_id, grant_id, delegated_by,
   action, resource, asset_version_id, index_build_id, provider_ref, decision_id,
   outcome, reason_code, data_complete, item_count, denied_count, details, occurred_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
  ON CONFLICT (event_id) DO NOTHING`;

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

function isoOf(value: Date | string | number | undefined): string {
  if (value === undefined) return new Date().toISOString();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'runtime audit occurredAt is not a valid timestamp');
  return date.toISOString();
}

/**
 * 六字段完整性校验。`sessionScoped=true` 时要求 sessionId/grantId（契约 §5「会话内操作必填」）；
 * `taskScoped=true` 时要求 taskId。P1 只做 node-level，调用方可显式声明任务范围。
 */
export function assertRuntimeActorComplete(
  actor: RuntimeActor | null | undefined,
  options: { sessionScoped?: boolean; taskScoped?: boolean } = {},
): RuntimeActor {
  if (!actor || typeof actor !== 'object') {
    throw ritError(CODES.AUTHORIZATION_UNAVAILABLE, 'runtime actor is required to execute a runtime-side operation', {
      details: { reasonCode: 'RUNTIME_ACTOR_MISSING' },
    });
  }
  if (!nonEmpty(actor.runtimeIdentity) || !nonEmpty(actor.tenantId)) {
    throw ritError(CODES.AUTHORIZATION_UNAVAILABLE, 'runtime actor must carry runtimeIdentity and tenantId', {
      details: { reasonCode: 'RUNTIME_ACTOR_INCOMPLETE' },
    });
  }
  if (options.sessionScoped) {
    if (!nonEmpty(actor.sessionId)) {
      throw ritError(CODES.AUTHORIZATION_UNAVAILABLE, 'session-scoped runtime audit requires a server-derived sessionId', {
        details: { reasonCode: 'RUNTIME_AUDIT_SESSION_REQUIRED' },
      });
    }
    if (!nonEmpty(actor.grantId)) {
      throw ritError(CODES.AUTHORIZATION_UNAVAILABLE, 'session-scoped runtime audit requires a grantId from the SessionManifest', {
        details: { reasonCode: 'RUNTIME_AUDIT_GRANT_REQUIRED' },
      });
    }
    if (options.taskScoped && !nonEmpty(actor.taskId)) {
      throw ritError(CODES.AUTHORIZATION_UNAVAILABLE, 'task-scoped runtime audit requires a taskId', {
        details: { reasonCode: 'RUNTIME_AUDIT_TASK_REQUIRED' },
      });
    }
  }
  return {
    runtimeIdentity: String(actor.runtimeIdentity).trim(),
    tenantId: String(actor.tenantId).trim(),
    sessionId: nonEmpty(actor.sessionId),
    taskId: nonEmpty(actor.taskId),
    grantId: nonEmpty(actor.grantId),
    delegatedBy: nonEmpty(actor.delegatedBy),
  };
}

/** 幂等 event_id：同 requestId/decisionId 的内容寻址；两者都无 → 随机（不静默合并不同事件）。 */
export function runtimeAuditEventIdOf(input: RuntimeAuditEventInput): string {
  const explicit = nonEmpty(input.eventId);
  if (explicit) return explicit;
  const scope = nonEmpty(input.requestId) ?? nonEmpty(input.decisionId);
  if (!scope) return `ra_${randomUUID().replace(/-/g, '')}`;
  const digest = digestContent({
    scope,
    tenantId: input.runtimeActor.tenantId,
    runtimeIdentity: input.runtimeActor.runtimeIdentity,
    action: input.action,
    resource: input.resource,
    outcome: input.outcome,
  });
  return `ra_${digest.slice('sha256:'.length, 'sha256:'.length + 32)}`;
}

/**
 * 写入一条运行侧审计。DB 失败 → `RUNTIME_AUDIT_UNAVAILABLE`（fail-closed）。
 * 返回值 `inserted=false` 表示幂等命中（同 requestId 重放）。
 */
export async function recordRuntimeAuditEvent(
  db: RuntimeAuditDb,
  input: RuntimeAuditEventInput,
): Promise<RuntimeAuditRecord> {
  const action = nonEmpty(input.action);
  const resource = nonEmpty(input.resource);
  if (!action || !resource) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'runtime audit action/resource are required');
  }
  if (!RUNTIME_AUDIT_OUTCOMES.includes(input.outcome)) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, `runtime audit outcome must be one of ${RUNTIME_AUDIT_OUTCOMES.join('/')}`);
  }
  const actor = assertRuntimeActorComplete(input.runtimeActor, {
    sessionScoped: input.sessionScoped === true,
    taskScoped: input.taskScoped === true,
  });
  const eventId = runtimeAuditEventIdOf(input);
  try {
    const result = await db.query(RUNTIME_AUDIT_INSERT, [
      eventId,
      actor.tenantId,
      actor.runtimeIdentity,
      actor.sessionId,
      actor.taskId,
      actor.grantId,
      actor.delegatedBy,
      action,
      resource,
      nonEmpty(input.assetVersionId),
      nonEmpty(input.indexBuildId),
      nonEmpty(input.providerRef),
      nonEmpty(input.decisionId),
      input.outcome,
      nonEmpty(input.reasonCode),
      input.dataComplete === undefined ? null : input.dataComplete,
      input.itemCount === undefined ? null : input.itemCount,
      input.deniedCount === undefined ? null : input.deniedCount,
      JSON.stringify(input.details ?? {}),
      isoOf(input.occurredAt),
    ]);
    const rowCount = typeof result.rowCount === 'number' ? result.rowCount : null;
    return { eventId, inserted: rowCount === null ? true : rowCount > 0 };
  } catch (error) {
    if (error instanceof Error && error.name === 'RuntimeIdentityError') throw error;
    throw ritError(CODES.RUNTIME_AUDIT_UNAVAILABLE, 'runtime audit record could not be persisted; the operation was not executed', {
      cause: error,
      details: { reasonCode: 'RUNTIME_AUDIT_STORE_UNAVAILABLE' },
    });
  }}

/**
 * 从认证上下文构造「拒绝证据」actor（legacy/未认证路径用）。
 * 只用于**拒绝**审计：这些请求没有可采信的 runtime identity，不能用于执行路径。
 */
export function legacyRuntimeActorOf(
  auth: unknown,
  options: { tenantId?: string | null; label?: string } = {},
): RuntimeActor {
  const context = (auth && typeof auth === 'object' ? auth : {}) as Record<string, unknown>;
  const readString = (key: string): string | null => (typeof context[key] === 'string' && String(context[key]).trim() ? String(context[key]).trim() : null);
  const userId = readString('userId');
  const nodeId = readString('nodeId');
  const serviceId = readString('serviceId');
  const tenantId = nonEmpty(options.tenantId)
    ?? readString('tenantId')
    ?? readString('serviceTenantId')
    ?? readString('defaultTenantId')
    ?? (Array.isArray(context.tenantIds) && typeof context.tenantIds[0] === 'string' ? String(context.tenantIds[0]) : null)
    ?? '(unattributed)';
  const label = options.label ?? 'legacy';
  const identity = nodeId
    ? `${label}:node:${nodeId}`
    : serviceId
      ? `${label}:service:${serviceId}`
      : userId
        ? `${label}:human:${userId}`
        : `${label}:anonymous`;
  // legacy/未认证路径没有「服务端派生的代办」：delegatedBy 保持 null（不把本人当代办）。
  return { runtimeIdentity: identity, tenantId, sessionId: null, taskId: null, grantId: null, delegatedBy: null };
}
