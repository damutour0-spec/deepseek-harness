/**
 * EAAGP-PHASE2-P0 / P0-2：AssetVersion 生命周期投影（事件 → 状态）+ 审计补齐。
 *
 * 依据（FROZEN 输入）：
 *   docs/planning/P0-1-对象边界与契约冻结.md §2.1（目标状态/迁移/与现有实现映射）、
 *     §2.3（交付投影）、§13（Manager 裁定 C1/C4：事件可回放、迁移可重入、投影与旧 status 不互相覆盖写；
 *     冻结/评估/发布/权限变更必须写 asset_audit_event）。
 *   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §2.6（生命周期）、§2.4.3（asset_lifecycle_event）。
 *
 * 语义：
 *   - 权威历史 = `asset_lifecycle_event`（追加写、不更新、幂等键唯一）；
 *     `asset_version.lifecycle_state` 只是**投影**，由事件推导并落库，供 UI/HF-01 查询。
 *   - 旧字段 `asset_version.status`（ACTIVE/DEPRECATED）与 `asset_definition.status`（draft/active/deprecated）
 *     **保留为兼容投影**：生命周期只会在 PUBLISHED/DEPRECATED 两个语义点上把旧字段同步到既有含义，
 *     绝不把 DRAFT/VALIDATED/FROZEN/EVALUATED/APPROVED 写进旧 status（P0-1 C7）。
 *   - 旧行（迁移前创建、无事件）由 `deriveLifecycleState` 按 P0-1 §2.1.2 规则推导，
 *     迁移同时把同一规则回填进 `lifecycle_state`（幂等、只填 NULL）。
 *   - 冻结/评估/发布由既有路由（`/api/v1/assets/:id/versions`、`/assets/:id/drafts/:draftId/freeze`、
 *     `/api/v1/asset-evaluation-runs`、`/versions/:version/publish`）产生。GAPA-R3-01.TXN 起这些路由
 *     在**业务事务内**调用本模块的 `recordFrozenAssetVersionFacts` / `recordAssetEvaluationFacts` /
 *     `publishExistingAssetVersion`，在同一数据库事务里写投影、生命周期事件、业务审计与 Outbox 行；
 *     `onSend` 观察器已退役，不再在响应之后补事实。
 *   - 显式生命周期迁移 API（POST /api/v1/asset-versions/:versionId/lifecycle）也在同一事务内写
 *     事件 + 投影 + 审计 + Outbox，且只接受本文件的合法迁移表。
 *
 * 审计事件名（冻结并登记在 docs/contracts/asset-lifecycle-events.md）：
 *   ast.version.freeze / ast.version.evaluate / ast.version.approve / ast.version.publish /
 *   ast.version.deprecate（既有 S2）/ ast.permission.grant / ast.permission.revoke / ast.type.register。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from './compiler.js';
import { auditAssetAllow, assetRouteHandler } from './assets/audit-service.js';
import { actorOf, assetDenialError, assetError, localGuardDecision, requestIdOf } from './assets/identity.js';
import { ASSET_V2_ACTIONS } from './asset-permission.js';
import { assertRegisteredSubresourceAction, authorizeSubresource, isLegacyEmptyTenantPlatformAdmin } from './assets/subresource-boundary.js';
import { buildPrincipal } from './pdp.js';
import { consumeApprovalForAssetRelease, isApprovalError } from './sec-approvals.js';
import { isUndecidedArchiveRequest, rejectUndecidedAssetArchive } from './assets/retirement.js';
import { normalizeRelationType } from './dependencies/dependency-service.js';
import { enqueueOutbox } from './outbox.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const ASSET_LIFECYCLE_STATES = Object.freeze([
  'DRAFT', 'VALIDATED', 'FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED', 'DEPRECATED',
] as const);
export type AssetLifecycleState = (typeof ASSET_LIFECYCLE_STATES)[number];

/** P0-1 §2.1.1 迁移表：其余迁移一律 409。 */
export const ASSET_LIFECYCLE_TRANSITIONS: Record<AssetLifecycleState, readonly AssetLifecycleState[]> = Object.freeze({
  DRAFT: Object.freeze(['VALIDATED'] as const),
  VALIDATED: Object.freeze(['FROZEN', 'DRAFT'] as const),
  FROZEN: Object.freeze(['EVALUATED', 'DEPRECATED'] as const),
  EVALUATED: Object.freeze(['APPROVED', 'PUBLISHED', 'FROZEN', 'DEPRECATED'] as const),
  APPROVED: Object.freeze(['PUBLISHED', 'EVALUATED', 'DEPRECATED'] as const),
  PUBLISHED: Object.freeze(['DEPRECATED'] as const),
  DEPRECATED: Object.freeze([] as const),
});

/** 版本级 API 允许请求的目标状态（DRAFT/VALIDATED 属于 draft 投影，不由版本 API 设置）。 */
export const VERSION_LIFECYCLE_TARGETS = Object.freeze(['FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED', 'DEPRECATED'] as const);
export type VersionLifecycleTarget = (typeof VERSION_LIFECYCLE_TARGETS)[number];

export const ASSET_LIFECYCLE_EVENT_TYPES: Record<AssetLifecycleState, string> = Object.freeze({
  DRAFT: 'ASSET_VERSION_DRAFT',
  VALIDATED: 'ASSET_VERSION_VALIDATED',
  FROZEN: 'ASSET_VERSION_FROZEN',
  EVALUATED: 'ASSET_VERSION_EVALUATED',
  APPROVED: 'ASSET_VERSION_APPROVED',
  PUBLISHED: 'ASSET_VERSION_PUBLISHED',
  DEPRECATED: 'ASSET_VERSION_DEPRECATED',
});

/** 目标状态 → 审计 action（既有 S2 已冻结的情况复用既有名字，不发明同义事件）。 */
export const ASSET_LIFECYCLE_AUDIT_ACTIONS: Record<AssetLifecycleState, string> = Object.freeze({
  DRAFT: 'ast.version.freeze',
  VALIDATED: 'ast.version.freeze',
  FROZEN: 'ast.version.freeze',
  EVALUATED: ASSET_V2_ACTIONS.lifecycleEvaluate,
  APPROVED: ASSET_V2_ACTIONS.lifecycleApprove,
  PUBLISHED: 'ast.version.publish',
  DEPRECATED: 'ast.version.deprecate',
});

/**
 * 生命周期事实 → Outbox `event_type`（GAPA-R3-01.TXN）。
 * 复用既有 `outbox_events` 表，不新建第二套 Outbox；事件名以生命周期事件名降序化为 `asset.version.*`。
 */
export const ASSET_LIFECYCLE_OUTBOX_EVENT_TYPES: Record<AssetLifecycleState, string> = Object.freeze({
  DRAFT: 'asset.version.drafted.v1',
  VALIDATED: 'asset.version.validated.v1',
  FROZEN: 'asset.version.frozen.v1',
  EVALUATED: 'asset.version.evaluated.v1',
  APPROVED: 'asset.version.approved.v1',
  PUBLISHED: 'asset.version.published.v1',
  DEPRECATED: 'asset.version.deprecated.v1',
});

export const LIFECYCLE_TRANSITION_INVALID_CODE = 'ASSET_LIFECYCLE_TRANSITION_INVALID';
export const LIFECYCLE_TARGET_INVALID_CODE = 'ASSET_LIFECYCLE_TARGET_INVALID';
export const LIFECYCLE_IDEMPOTENCY_CONFLICT_CODE = 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT';
/** 已有目标状态事件，但请求证明不了自己就是那一次事实。 */
export const LIFECYCLE_REPLAY_MISMATCH_CODE = 'ASSET_LIFECYCLE_REPLAY_MISMATCH';
export const LIFECYCLE_APPROVAL_REQUIRED_CODE = 'ASSET_APPROVAL_REQUIRED';
export const LIFECYCLE_APPROVAL_ID_REQUIRED_CODE = 'ASSET_APPROVAL_ID_REQUIRED';
export const LIFECYCLE_EVALUATION_REQUIRED_CODE = 'ASSET_EVALUATION_REQUIRED';
export const LIFECYCLE_VERSION_DEPRECATED_CODE = 'ASSET_VERSION_DEPRECATED';

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const iso = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' && value ? value : null;

export function isAssetLifecycleState(value: unknown): value is AssetLifecycleState {
  return typeof value === 'string' && (ASSET_LIFECYCLE_STATES as readonly string[]).includes(value);
}

export function isLegalLifecycleTransition(from: unknown, to: unknown): boolean {
  if (!isAssetLifecycleState(from) || !isAssetLifecycleState(to)) return false;
  return ASSET_LIFECYCLE_TRANSITIONS[from].includes(to);
}

/**
 * 事件回放：取最后一条事件的 to_state（事件按 occurred_at/event_id 升序传入）。
 * 无事件时返回 null，由调用方回退到兼容投影推导（历史行没有事件，不伪造历史）。
 */
export function projectLifecycleState(events: Array<{ to_state?: unknown; toState?: unknown }>): AssetLifecycleState | null {
  let state: AssetLifecycleState | null = null;
  for (const event of events) {
    const value = event?.to_state ?? event?.toState;
    if (isAssetLifecycleState(value)) state = value;
  }
  return state;
}

/**
 * 兼容投影推导（P0-1 §2.1.2 冻结规则）：
 *   DEPRECATED（旧 status）→ DEPRECATED；definition active+current+eval passed → PUBLISHED；
 *   eval passed → EVALUATED；其余 → FROZEN。
 */
export function deriveLifecycleState(
  version: any,
  definition: any,
): { state: AssetLifecycleState; source: 'PROJECTION' | 'DERIVED' } {
  if (isAssetLifecycleState(version?.lifecycle_state)) return { state: version.lifecycle_state, source: 'PROJECTION' };
  if (version?.status === 'DEPRECATED') return { state: 'DEPRECATED', source: 'DERIVED' };
  if (
    definition?.status === 'active'
    && definition?.current_version === version?.version
    && version?.eval_status === 'passed'
  ) return { state: 'PUBLISHED', source: 'DERIVED' };
  if (version?.eval_status === 'passed') return { state: 'EVALUATED', source: 'DERIVED' };
  return { state: 'FROZEN', source: 'DERIVED' };
}

export function eventView(row: any): Record<string, unknown> {
  return {
    eventId: row.event_id,
    eventType: row.event_type,
    tenantId: row.tenant_id,
    assetId: row.asset_id,
    assetVersionId: row.asset_version_id ?? null,
    fromState: row.from_state ?? null,
    toState: row.to_state,
    actorType: row.actor_type,
    actor: row.actor ?? null,
    reason: row.reason ?? null,
    approvalId: row.approval_id ?? null,
    contentDigest: row.content_digest ?? null,
    idempotencyKey: row.idempotency_key,
    occurredAt: iso(row.occurred_at),
  };
}

export function versionLifecycleView(input: {
  version: any;
  definition: any;
  events: any[];
  effective?: { state: AssetLifecycleState; source: 'PROJECTION' | 'DERIVED' };
}): Record<string, unknown> {
  const effective = input.effective ?? deriveLifecycleState(input.version, input.definition);
  const replayed = projectLifecycleState(input.events);
  return {
    versionId: input.version.id,
    assetId: input.version.asset_id,
    version: input.version.version,
    contentDigest: input.version.content_digest ?? null,
    typeSchemaVersion: input.version.type_schema_version ?? null,
    assetTypeCode: input.version.asset_type_code ?? null,
    state: effective.state,
    stateSource: effective.source,
    replayedFromEvents: replayed,
    allowedTransitions: (ASSET_LIFECYCLE_TRANSITIONS[effective.state] ?? [])
      .filter((state) => (VERSION_LIFECYCLE_TARGETS as readonly string[]).includes(state)),
    terminal: effective.state === 'DEPRECATED',
    approvalId: input.version.approval_id ?? null,
    legacy: {
      versionStatus: input.version.status ?? null,
      definitionStatus: input.definition?.status ?? null,
      currentVersion: input.definition?.current_version ?? null,
      evalStatus: input.version.eval_status ?? null,
    },
    lifecycleRevision: Number(input.version.lifecycle_revision ?? 1),
    lifecycleStateAt: iso(input.version.lifecycle_state_at),
    events: input.events.map(eventView),
  };
}

async function loadLifecycleContext(db: Db, versionId: string): Promise<{ version: any; definition: any } | null> {
  const row = (await db.query(
    `SELECT av.*, ad.id AS definition_id, ad.status AS definition_status, ad.current_version,
            ad.owner AS definition_owner, ad.tenant_id AS definition_tenant_id
       FROM asset_version av JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.id=$1`,
    [versionId],
  )).rows[0];
  if (!row) return null;
  const definition = {
    id: row.definition_id,
    status: row.definition_status,
    current_version: row.current_version,
    owner: row.definition_owner,
    tenant_id: row.definition_tenant_id,
  };
  return { version: row, definition };
}

async function withTransaction<T>(pool: Pool, work: (client: any) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export interface LifecycleTransitionRecord {
  assetId: string;
  versionId: string;
  toState: AssetLifecycleState;
  fromState: AssetLifecycleState | null;
  eventType?: string;
  action?: string;
  actorType: string;
  actorId: string;
  requestId: string;
  tenantId: string;
  reason?: string | null;
  approvalId?: string | null;
  contentDigest?: string | null;
  idempotencyKey: string;
  safeReasonCode?: string;
  decisionId?: string | null;
  policyVersion?: string | null;
  policyDigest?: string | null;
}

/**
 * 写一条生命周期事实（事件 + 投影 + 审计），幂等。
 *
 * 调用方必须已开启事务（`client`）；本函数只做追加写与投影更新，不做迁移合法性判断
 * （合法性由 `transitionAssetVersionLifecycle` 在锁内判定；观察器只记录既有事实）。
 */
export async function recordLifecycleEvent(
  client: any,
  input: LifecycleTransitionRecord,
): Promise<{ event: any; replayed: boolean }> {
  const existing = (await client.query('SELECT * FROM asset_lifecycle_event WHERE idempotency_key=$1', [input.idempotencyKey])).rows[0];
  if (existing) {
    assertSameLifecycleFact(existing, input);
    return { event: existing, replayed: true };
  }

  const eventId = `ale.${randomUUID()}`;
  const occurredAt = new Date().toISOString();
  const inserted = (await client.query(
    `INSERT INTO asset_lifecycle_event
       (event_id, idempotency_key, tenant_id, asset_id, asset_version_id, event_type, from_state, to_state,
        actor_type, actor, reason, approval_id, content_digest, occurred_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING *`,
    [
      eventId, input.idempotencyKey, input.tenantId, input.assetId, input.versionId,
      input.eventType ?? ASSET_LIFECYCLE_EVENT_TYPES[input.toState], input.fromState, input.toState,
      input.actorType, input.actorId, input.reason ?? null, input.approvalId ?? null,
      input.contentDigest ?? null, occurredAt,
    ],
  )).rows[0];
  if (!inserted) {
    const current = (await client.query('SELECT * FROM asset_lifecycle_event WHERE idempotency_key=$1', [input.idempotencyKey])).rows[0];
    if (!current) {
      throw assetError(409, LIFECYCLE_IDEMPOTENCY_CONFLICT_CODE, 'concurrent lifecycle write with a conflicting fact', {
        idempotencyKey: input.idempotencyKey,
      });
    }
    assertSameLifecycleFact(current, input);
    return { event: current, replayed: true };
  }

  // 投影：只写 lifecycle_state，绝不把生命周期词表写进旧 status（P0-1 C7）。
  // DEPRECATED 是唯一需要同步旧 status 的语义点（引用保护继续按 asset_version.status 生效）；
  // 已有 deprecated_by/deprecation_reason 不被覆盖（COALESCE），lifecycle_revision 每笔真实迁移只 +1。
  const legacyDeprecation = input.toState === 'DEPRECATED';
  await client.query(
    `UPDATE asset_version
        SET lifecycle_state=$2,
            lifecycle_state_at=$3::timestamptz,
            lifecycle_revision = lifecycle_revision + CASE
              WHEN lifecycle_state IS DISTINCT FROM $2 OR ($4::boolean AND status <> 'DEPRECATED') THEN 1 ELSE 0 END,
            status = CASE WHEN $4::boolean AND status <> 'DEPRECATED' THEN 'DEPRECATED' ELSE status END,
            deprecated_at = CASE WHEN $4::boolean AND status <> 'DEPRECATED' THEN COALESCE(deprecated_at, now()) ELSE deprecated_at END,
            deprecated_by = CASE WHEN $4::boolean AND status <> 'DEPRECATED' THEN COALESCE(deprecated_by, $5) ELSE deprecated_by END,
            deprecation_reason = CASE WHEN $4::boolean AND status <> 'DEPRECATED' THEN COALESCE(deprecation_reason, $6) ELSE deprecation_reason END
      WHERE id=$1`,
    [input.versionId, input.toState, occurredAt, legacyDeprecation, input.actorId, input.reason ?? null],
  );
  if (input.toState === 'APPROVED' && isNonEmptyString(input.approvalId)) {
    await client.query('UPDATE asset_version SET approval_id=$2 WHERE id=$1', [input.versionId, input.approvalId]);
  }
  // PUBLISHED：definition 的兼容投影（现有 publish 路由同样维护 current_version/status）。
  if (input.toState === 'PUBLISHED') {
    await client.query(
      `UPDATE asset_definition ad
          SET status='active', current_version=av.version, updated_at=now()
         FROM asset_version av
        WHERE av.id=$1 AND ad.id=av.asset_id`,
      [input.versionId],
    );
  }

  const payload = {
    assetId: input.assetId,
    assetVersionId: input.versionId,
    fromState: input.fromState,
    toState: input.toState,
    eventId: inserted.event_id,
    approvalId: input.approvalId ?? null,
    contentDigest: input.contentDigest ?? null,
    reason: input.reason ?? null,
  };
  await auditAssetAllow(client, {
    tenantId: input.tenantId,
    action: input.action ?? ASSET_LIFECYCLE_AUDIT_ACTIONS[input.toState],
    resourceType: 'asset_version',
    resourceId: input.versionId,
    safeReasonCode: input.safeReasonCode ?? `ASSET_VERSION_${input.toState}`,
    actorType: input.actorType,
    actorId: input.actorId,
    requestId: input.requestId,
    payload,
    payloadHash: digestContent(payload),
    classification: 'internal',
    ...(input.decisionId ? {
      decisionId: input.decisionId,
      policyVersion: input.policyVersion ?? undefined,
      policyDigest: input.policyDigest ?? undefined,
    } : {}),
  });
  // GAPA-R3-01.TXN：第四类事实（Outbox 行）与投影/事件/审计同事务写入，复用既有 outbox_events。
  // 投递失败不回滚已提交事实；relay 消费者按 eventId 幂等（R3-01.DELIVER）。
  await enqueueOutbox(
    client,
    'asset_version',
    input.versionId,
    ASSET_LIFECYCLE_OUTBOX_EVENT_TYPES[input.toState],
    {
      eventId: inserted.event_id,
      eventType: inserted.event_type,
      idempotencyKey: inserted.idempotency_key,
      tenantId: input.tenantId,
      assetId: input.assetId,
      assetVersionId: input.versionId,
      fromState: input.fromState,
      toState: input.toState,
      actorType: input.actorType,
      actorId: input.actorId,
      approvalId: input.approvalId ?? null,
      contentDigest: input.contentDigest ?? null,
      reason: input.reason ?? null,
      occurredAt: inserted.occurred_at instanceof Date ? inserted.occurred_at.toISOString() : inserted.occurred_at,
    },
  );
  return { event: inserted, replayed: false };
}

/** 单独的审计写入（用于评估失败等“没有生命周期迁移但必须留痕”的事实）。 */
export async function writeLifecycleAudit(
  client: any,
  input: { tenantId: string; action: string; resourceId: string; actorType: string; actorId: string; requestId: string; safeReasonCode: string; payload: unknown },
): Promise<void> {
  await auditAssetAllow(client, {
    tenantId: input.tenantId,
    action: input.action,
    resourceType: 'asset_version',
    resourceId: input.resourceId,
    safeReasonCode: input.safeReasonCode,
    actorType: input.actorType,
    actorId: input.actorId,
    requestId: input.requestId,
    payload: input.payload,
    payloadHash: digestContent(input.payload),
    classification: 'internal',
  });
}

/** 评估通过且绑定同一 content_digest 才允许 EVALUATED / PUBLISHED（复用一期同 digest 门禁）。 */
async function passedEvaluationForVersion(db: Db, version: any): Promise<any | null> {
  if (!version?.content_digest) return null;
  return (await db.query(
    `SELECT id FROM asset_evaluation_runs
      WHERE asset_version_id=$1 AND content_digest=$2 AND status='passed'
      ORDER BY finished_at DESC NULLS LAST, created_at DESC LIMIT 1`,
    [version.id, version.content_digest],
  )).rows[0] ?? null;
}

function normalizeTarget(value: unknown): VersionLifecycleTarget {
  if (typeof value !== 'string' || !(VERSION_LIFECYCLE_TARGETS as readonly string[]).includes(value.trim().toUpperCase())) {
    throw assetError(422, LIFECYCLE_TARGET_INVALID_CODE, `lifecycle target must be one of ${VERSION_LIFECYCLE_TARGETS.join('/')}`, {
      field: 'to', allowed: [...VERSION_LIFECYCLE_TARGETS],
    });
  }
  return value.trim().toUpperCase() as VersionLifecycleTarget;
}

export async function assetTypeRequiresApproval(db: Db, assetTypeCode: unknown): Promise<boolean> {
  if (!isNonEmptyString(assetTypeCode)) return false;
  const row = (await db.query('SELECT lifecycle_policy FROM asset_type WHERE code=$1', [assetTypeCode.trim()])).rows[0];
  return row?.lifecycle_policy?.requiresApproval === true;
}

function callerTenants(req: any): string[] | 'ANY' {
  if (process.env.AUTH_DISABLED === 'true') return 'ANY';
  const raw = req?.auth?.tenantIds;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0).map((item: string) => item.trim());
}

type LifecycleDecisionMeta = { decisionId: string; policyVersion?: string | null; policyDigest?: string | null };

/**
 * 在调用方事务内消费 SEC 审批。失败抛出带拒绝审计素材的资产错误，消费写入随事务回滚。
 * Decision 使用本路由真实 PDP 求值结果；只有 AUTH_DISABLED 开发模式才回退到本地守卫标识。
 */
async function consumeControlledApproval(
  client: Db,
  pool: Pool,
  req: any,
  input: {
    approvalId: string;
    tenantId: string;
    action: string;
    versionId: string;
    digest: string;
    approverId?: string | null;
    allowReason: string;
    decision?: LifecycleDecisionMeta | null;
  },
): Promise<LifecycleDecisionMeta> {
  const requestId = requestIdOf(req);
  const actor = actorOf(req);
  const fallback = localGuardDecision({
    action: input.action, resourceId: input.versionId, requestId, reasonCode: input.allowReason,
  });
  const decision = input.decision ?? fallback;
  const deniedDecisionId = (reasonCode: string) => input.decision?.decisionId
    ?? localGuardDecision({ action: input.action, resourceId: input.versionId, requestId, reasonCode }).decisionId;
  try {
    await consumeApprovalForAssetRelease(client as any, {
      principalId: actor.actorId,
      tenantIds: callerTenants(req),
      requestId,
      auditPool: pool,
    }, {
      approvalId: input.approvalId,
      tenantId: input.tenantId,
      action: input.action,
      resource: input.versionId,
      assetVersionId: input.versionId,
      digest: input.digest,
      approverId: input.approverId ?? null,
      decisionId: decision.decisionId,
      denyDecisionId: deniedDecisionId,
    });
    return decision;
  } catch (error) {
    if (!isApprovalError(error)) throw error;
    const wrapped = assetDenialError(error.status, error.code, error.message, {
      action: input.action, resourceType: 'asset_version', resourceId: input.versionId,
    }, input.tenantId);
    if (input.decision) {
      // 真实 PDP Decision 已存在：拒绝审计要与它配对，不能让错误回填覆盖成 dec_local_*。
      wrapped.decisionId = input.decision.decisionId;
      // assetDenialError 自带本地 guard 的 auditDenial；这里已写真实 Decision 审计，清掉避免二次覆盖。
      wrapped.auditDenial = undefined;
      try {
        await auditAssetAllow(pool, {
          tenantId: input.tenantId,
          action: input.action,
          resourceType: 'asset_version',
          resourceId: input.versionId,
          outcome: 'DENY',
          safeReasonCode: error.code,
          actorType: actor.actorType,
          actorId: actor.actorId,
          requestId,
          decisionId: input.decision.decisionId,
          policyVersion: input.decision.policyVersion ?? undefined,
          policyDigest: input.decision.policyDigest ?? undefined,
          payload: { reasonCode: error.code },
        });
      } catch {
        // 拒绝路径不能在审计存储故障时变成 200；保留原始拒绝与真实 decisionId。
      }
    } else {
      // AUTH_DISABLED 开发模式：沿用本地守卫拒绝审计。
      const denied = localGuardDecision({
        action: input.action, resourceId: input.versionId, requestId, reasonCode: error.code,
      });
      wrapped.decisionId = denied.decisionId;
      wrapped.auditDenial = {
        action: input.action, resourceType: 'asset_version', resourceId: input.versionId,
        reasonCode: error.code, tenantId: input.tenantId,
      };
    }
    if (error.details && typeof error.details === 'object' && !Array.isArray(error.details)) {
      wrapped.details = error.details as Record<string, unknown>;
    }
    throw wrapped;
  }
}

/**
 * 受控目标（APPROVED，或类型要求审批的 PUBLISHED）在“已经处于该状态且已有事件”时的重放契约。
 * 必须在任何新的审批消费之前调用。不把 CONSUMED 改回 APPROVED。
 *
 * 合法重放（返回，不消费、不写第二个事件或 Outbox）：
 * - 请求的 approvalId、版本、Digest 与建立当前所处状态的那次事件一致，且
 * - 调用方提供的 idempotencyKey 等于该事件的 key，或调用方没有提供 key。
 * 未提供 key 时，默认 key 会因为当前状态已是目标而变成 adopt:键，不能用它否定同一次事实。
 * 原始审批之后过期也不重新进入消费，所以过期不破坏这次回放。
 *
 * 同键异载荷：提供的 key 等于原始事件 key，但 approvalId 或 Digest 不同 → 409
 * ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT。不消费。
 * 同一张原始审批但显式换一把 key → 同样 409，不写第二个事件，也不再消费。
 * 另一张可见审批，且请求键与原始事件键不同、Digest 仍一致 → 409 ASSET_LIFECYCLE_REPLAY_MISMATCH。
 * 另一张可见审批但键相同，或 Digest 对不上 → 409 ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT。
 * 新审批保持原状态，consumed_at 为空。
 * 审批不存在或调用方看不见 → 404 APPROVAL_NOT_FOUND。发布路由始终带上它自己的固定键。
 * 原始事件没有 approval_id 或 Digest，无法证明匹配 → 409 ASSET_LIFECYCLE_REPLAY_MISMATCH，不消费。
 */
/**
 * 建立当前所处状态的那次迁移：该目标状态最新的一条事件，不是全历史最早的一条。
 * PUBLISHED 不能退回再进入，所以最新一条就是唯一一条。再次 APPROVED 则绑到当前这一轮。
 * 同一 occurred_at 再按 created_at、event_id 降序，同一次读取结果稳定。
 * 查询跑在调用方事务里，能看见本事务已写入的行；版本行先 FOR UPDATE，并发迁移会排队。
 */
async function establishingLifecycleEvent(client: Db, versionId: string, target: string): Promise<any | null> {
  return (await client.query(
    `SELECT * FROM asset_lifecycle_event
      WHERE asset_version_id=$1 AND to_state=$2
      ORDER BY occurred_at DESC, created_at DESC, event_id DESC
      LIMIT 1`,
    [versionId, target],
  )).rows[0] ?? null;
}

function defaultLifecycleKey(versionId: string, from: string, target: string): string {
  return from === target
    ? `asset-lifecycle:${versionId}:adopt:${target}`
    : `asset-lifecycle:${versionId}:${from}->${target}`;
}

/** 同一幂等键已经记过账时，审批、Digest 或来源状态不同就不是同一次迁移。 */
function assertSameLifecycleFact(existing: any, input: LifecycleTransitionRecord): void {
  const sameVersion = existing.asset_version_id === input.versionId && existing.to_state === input.toState;
  const requestedApproval = isNonEmptyString(input.approvalId) ? input.approvalId.trim() : null;
  const existingApproval = isNonEmptyString(existing.approval_id) ? existing.approval_id : null;
  const requestedDigest = isNonEmptyString(input.contentDigest) ? input.contentDigest.trim() : null;
  const existingDigest = isNonEmptyString(existing.content_digest) ? existing.content_digest : null;
  const approvalDiffers = !!requestedApproval && requestedApproval !== existingApproval;
  const digestDiffers = !!requestedDigest && !!existingDigest && requestedDigest !== existingDigest;
  const fromDiffers = !!input.fromState && !!existing.from_state && input.fromState !== existing.from_state;
  if (sameVersion && !approvalDiffers && !digestDiffers && !fromDiffers) return;
  throw assetError(409, LIFECYCLE_IDEMPOTENCY_CONFLICT_CODE, 'the lifecycle idempotency key was used for a different transition', {
    idempotencyKey: input.idempotencyKey,
    existing: {
      versionId: existing.asset_version_id, toState: existing.to_state, fromState: existing.from_state ?? null,
      approvalId: existingApproval, digest: existingDigest,
    },
    requested: {
      versionId: input.versionId, toState: input.toState, fromState: input.fromState ?? null,
      approvalId: requestedApproval, digest: requestedDigest,
    },
  });
}

async function assertControlledReplay(client: Db, req: any, input: {
  versionId: string;
  target: string;
  approvalId: string;
  digest: string;
  idempotencyKey: string;
  callerSuppliedKey: boolean;
  tenantId: string;
  action: string;
}): Promise<void> {
  const original = await establishingLifecycleEvent(client, input.versionId, input.target);
  if (!original) return;
  const originalApproval = isNonEmptyString(original.approval_id) ? original.approval_id : null;
  const originalDigest = isNonEmptyString(original.content_digest) ? original.content_digest : null;
  const sameKey = original.idempotency_key === input.idempotencyKey;
  const sameBinding = originalApproval === input.approvalId
    && originalDigest === input.digest
    && original.asset_version_id === input.versionId
    && original.to_state === input.target;
  if (sameBinding && originalApproval && originalDigest && (sameKey || !input.callerSuppliedKey)) return;

  const conflict = (code: string, message: string) => assetError(409, code, message, {
    idempotencyKey: input.idempotencyKey,
    originalKey: original.idempotency_key ?? null,
    existing: { approvalId: originalApproval, digest: originalDigest, versionId: original.asset_version_id, toState: original.to_state },
    requested: { approvalId: input.approvalId, digest: input.digest, versionId: input.versionId, toState: input.target },
  });
  if (!originalApproval || !originalDigest) {
    throw conflict(LIFECYCLE_REPLAY_MISMATCH_CODE, 'the existing lifecycle fact does not record an approval binding that can prove this replay');
  }
  if (input.approvalId !== originalApproval) {
    const row = (await client.query('SELECT id, tenant_id FROM approvals WHERE id=$1', [input.approvalId])).rows[0];
    const tenants = callerTenants(req);
    const visible = !!row && (tenants === 'ANY' || tenants.includes(row.tenant_id));
    if (!visible) {
      throw assetDenialError(404, 'APPROVAL_NOT_FOUND', 'approval not found', {
        action: input.action, resourceType: 'asset_version', resourceId: input.versionId,
      }, input.tenantId);
    }
    if (sameKey || originalDigest !== input.digest) {
      throw conflict(LIFECYCLE_IDEMPOTENCY_CONFLICT_CODE, 'the lifecycle idempotency key was used for a different approval or digest');
    }
    throw conflict(LIFECYCLE_REPLAY_MISMATCH_CODE, 'this version is already in the target state under a different approval');
  }
  throw conflict(LIFECYCLE_IDEMPOTENCY_CONFLICT_CODE, 'the same approval cannot open a second lifecycle fact under a different idempotency key');
}

async function replayLifecycleResult(client: Db, version: any, definition: any): Promise<Record<string, unknown>> {
  const events = (await client.query(
    'SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 ORDER BY occurred_at, event_id',
    [version.id],
  )).rows;
  return {
    ...versionLifecycleView({ version, definition, events }),
    idempotentReplay: true,
  };
}

/**
 * GET /api/v1/asset-versions/:versionId/lifecycle —— 状态投影 + 事件历史（需要 VIEW）。
 *
 * GAPA 后续（A/C 第 1 节）：读路径也经统一的对象级守卫调用 `evaluateDecision`
 * （`ast.version.read` / `effect: 'read'` / `VIEW`，不接 ShareGrant）。跨租户与非成员
 * 继续投影 404 且不返回 decisionId；同租户拒绝 403 并带 decisionId。
 * 本路由**不继承**「空 `tenantIds` 的平台 admin 视为租户无关」例外（T1 未落地）：
 * 该主体在求值前失败关闭为 403 `TENANT_MEMBERSHIP_REQUIRED`，不产生 PDP Decision。
 */
export async function getAssetVersionLifecycle(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const versionId = String(req.params.versionId);
  const action = assertRegisteredSubresourceAction('ast.version.read');
  const ctx = await loadLifecycleContext(pool, versionId);
  if (!ctx) {
    throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found', {
      action, resourceType: 'asset_version', resourceId: versionId,
    }, 'unknown');
  }
  const assetRow = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [ctx.version.asset_id])).rows[0];
  const objectTenantId = assetRow?.tenant_id ?? ctx.definition?.tenant_id;
  if (!isNonEmptyString(objectTenantId)) {
    throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
  }
  // 空 tenantIds 的平台 admin 例外只覆盖历史子资源路径，不扩散到生命周期历史。
  // T1 落地前本路由失败关闭；T1 落地后该分支应随例外一起删除。
  if (process.env.AUTH_DISABLED !== 'true') {
    const built = buildPrincipal(req?.auth ?? {});
    if (built && isLegacyEmptyTenantPlatformAdmin(req?.auth ?? {}, built)) {
      throw assetDenialError(403, 'TENANT_MEMBERSHIP_REQUIRED', 'SSO user has no tenant membership', {
        action, resourceType: 'asset_version', resourceId: versionId,
      }, objectTenantId);
    }
  }
  await authorizeSubresource(pool, req, {
    action,
    effect: 'read',
    resourceType: 'asset_version',
    resourceId: versionId,
    routeTemplate: '/api/v1/asset-versions/:versionId/lifecycle',
    pdpResource: `asset-version:${versionId}`,
    objectTenantId,
    assetId: ctx.version.asset_id,
    assetRow,
    versionId,
    permissionLevel: 'VIEW',
    requestedTenant: (req.query as any)?.tenantId,
    // 成员按对象租户求值（设计第 3 节 S1 的内联口径），避免用默认租户的策略判断别的租户对象。
    // 不传 shareAction：跨租户 ShareGrant 不能打开生命周期历史。
    notFoundCode: 'ASSET_NOT_FOUND',
    notFoundMessage: 'asset not found',
  });
  const events = (await pool.query(
    'SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 ORDER BY occurred_at, event_id',
    [versionId],
  )).rows;
  return versionLifecycleView({ version: ctx.version, definition: ctx.definition, events });
}

/**
 * POST /api/v1/asset-versions/:versionId/lifecycle —— 显式生命周期迁移（需要 MAINTAIN，human）。
 * body：`{ to, reason?, approvalId?, idempotencyKey?, tenantId? }`
 * 同一事务内：锁定版本行 → 校验合法迁移与门禁 → 写事件 → 更新投影 → 写审计。
 */
export async function transitionAssetVersionLifecycle(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const versionId = String(req.params.versionId);
  const body = (req.body ?? {}) as Record<string, unknown>;
  // 归档不是生命周期词。未决关闭前拒绝，且不写事件、投影或审计。
  if (isUndecidedArchiveRequest(body.to ?? body.state ?? body.lifecycleState)) rejectUndecidedAssetArchive();
  const target = normalizeTarget(body.to ?? body.state ?? body.lifecycleState);
  const action = ASSET_LIFECYCLE_AUDIT_ACTIONS[target];
  // 未登记动作在读取对象与求值之前 403 ACTION_NOT_REGISTERED，不产生本地 Decision。
  assertRegisteredSubresourceAction(action);
  const ctx = await loadLifecycleContext(pool, versionId);
  if (!ctx) {
    throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found', {
      action, resourceType: 'asset_version', resourceId: versionId,
    }, 'unknown');
  }
  const assetRow = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [ctx.version.asset_id])).rows[0];
  const objectTenantId = assetRow?.tenant_id ?? ctx.definition?.tenant_id;
  if (!isNonEmptyString(objectTenantId)) {
    throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
  }
  const authz = await authorizeSubresource(pool, req, {
    action,
    effect: 'write',
    resourceType: 'asset_version',
    resourceId: versionId,
    routeTemplate: '/api/v1/asset-versions/:versionId/lifecycle',
    pdpResource: `asset-version:${versionId}`,
    objectTenantId,
    assetId: ctx.version.asset_id,
    assetRow,
    versionId,
    permissionLevel: 'MAINTAIN',
    requestedTenant: body.tenantId,
    requireHuman: true,
    // 成功审计由 recordLifecycleEvent 在业务事务内写，避免同一请求出现两条 SUCCEEDED 审计。
    auditSuccess: false,
    notFoundCode: 'ASSET_NOT_FOUND',
    notFoundMessage: 'asset not found',
  });
  const decision: LifecycleDecisionMeta | null = authz.decisionId
    ? { decisionId: authz.decisionId, policyVersion: authz.policyVersion, policyDigest: authz.policyDigest }
    : null;
  const tenantId = objectTenantId;
  const actor = actorOf(req);
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 500) : null;
  if (body.reason !== undefined && body.reason !== null && typeof body.reason !== 'string') {
    throw assetError(422, 'ASSET_LIFECYCLE_REASON_INVALID', 'reason must be a string');
  }
  const approvalId = isNonEmptyString(body.approvalId) ? body.approvalId.trim() : null;
  let approverId: string | null = null;
  if (body.approverId !== undefined && body.approverId !== null) {
    if (!isNonEmptyString(body.approverId)) throw assetError(422, 'ASSET_APPROVER_ID_INVALID', 'approverId must be a non-empty string', { field: 'approverId' });
    approverId = body.approverId.trim();
  }

  if (target === 'APPROVED' && !approvalId) {
    throw assetError(422, LIFECYCLE_APPROVAL_ID_REQUIRED_CODE, 'APPROVED requires the SEC approvalId bound to this version', { field: 'approvalId' });
  }
  if (target === 'PUBLISHED' && ctx.version.status === 'DEPRECATED') {
    throw assetError(409, LIFECYCLE_VERSION_DEPRECATED_CODE, `version ${versionId} is deprecated and cannot be published`);
  }
  if (target === 'EVALUATED' || target === 'PUBLISHED') {
    if (ctx.version.eval_status !== 'passed' && !(await passedEvaluationForVersion(pool, ctx.version))) {
      throw assetError(409, LIFECYCLE_EVALUATION_REQUIRED_CODE, 'a passed evaluation for this exact asset digest is required before EVALUATED/PUBLISHED');
    }
  }
  const publishNeedsApproval = target === 'PUBLISHED'
    && await assetTypeRequiresApproval(pool, ctx.version.asset_type_code ?? assetRow?.asset_type_code);
  if (publishNeedsApproval && !approvalId) {
    throw assetError(409, LIFECYCLE_APPROVAL_REQUIRED_CODE, 'this asset type requires an approval before PUBLISHED', { field: 'approvalId' });
  }

  const effective = deriveLifecycleState(ctx.version, ctx.definition);
  const transitionKey = effective.state === target
    ? `asset-lifecycle:${versionId}:adopt:${target}`
    : `asset-lifecycle:${versionId}:${effective.state}->${target}`;
  const suppliedKey = isNonEmptyString(body.idempotencyKey) ? body.idempotencyKey.trim() : '';
  const callerSuppliedKey = suppliedKey.length > 0;
  const idempotencyKey = callerSuppliedKey ? suppliedKey : transitionKey;

  const result = await withTransaction(pool, async (client) => {
    // 锁行后重算，避免并发下用过期状态做判定。
    const locked = (await client.query('SELECT * FROM asset_version WHERE id=$1 FOR UPDATE', [versionId])).rows[0];
    if (!locked) throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    const definition = (await client.query('SELECT * FROM asset_definition WHERE id=$1', [locked.asset_id])).rows[0];
    const current = deriveLifecycleState(locked, definition);
    if (current.state !== target && !isLegalLifecycleTransition(current.state, target)) {
      throw assetError(409, LIFECYCLE_TRANSITION_INVALID_CODE, `illegal lifecycle transition ${current.state} -> ${target}`, {
        from: current.state, to: target, allowed: [...(ASSET_LIFECYCLE_TRANSITIONS[current.state] ?? [])],
      });
    }
    // 已处于目标状态且已有事件：免审批类型保持原有回放。
    // 受控 APPROVED / PUBLISHED 在消费之前用同一套重放判定，不能看到事件就直接 200。
    // 没有事件的历史行仍走后面的采纳写入，不伪造迁移。
    const mustConsume = target === 'APPROVED' || (
      target === 'PUBLISHED' && await assetTypeRequiresApproval(client, locked.asset_type_code ?? assetRow?.asset_type_code)
    );
    if (current.state === target) {
      const establishing = await establishingLifecycleEvent(client, versionId, target);
      if (establishing && !mustConsume) return replayLifecycleResult(client, locked, definition);
      if (establishing && mustConsume) {
        if (!approvalId) {
          throw assetError(target === 'APPROVED' ? 422 : 409, target === 'APPROVED' ? LIFECYCLE_APPROVAL_ID_REQUIRED_CODE : LIFECYCLE_APPROVAL_REQUIRED_CODE, 'a real SEC approval is required', { field: 'approvalId' });
        }
        if (!isNonEmptyString(locked.content_digest)) {
          throw assetError(409, LIFECYCLE_EVALUATION_REQUIRED_CODE, 'the asset version has no content digest to bind to the approval');
        }
        await assertControlledReplay(client, req, {
          versionId, target, approvalId, digest: locked.content_digest, idempotencyKey, callerSuppliedKey, tenantId,
          action: ASSET_LIFECYCLE_AUDIT_ACTIONS[target],
        });
        return replayLifecycleResult(client, locked, definition);
      }
    }
    // 第一轮沿用 from->target。退回后再进入是新轮次：键带上锁定行的 lifecycle_revision，
    // 避免再次命中上一轮同一 (version, toState) 的默认键。调用方显式给的键保持原样。
    let writeKey = callerSuppliedKey ? suppliedKey : defaultLifecycleKey(versionId, current.state, target);
    if (!callerSuppliedKey && current.state !== target) {
      const priorEntry = await establishingLifecycleEvent(client, versionId, target);
      if (priorEntry) writeKey = `${writeKey}:rev:${Number(locked.lifecycle_revision ?? 1)}`;
    }
    let guard: LifecycleDecisionMeta | null = null;
    if (mustConsume) {
      if (!approvalId) {
        throw assetError(target === 'APPROVED' ? 422 : 409, target === 'APPROVED' ? LIFECYCLE_APPROVAL_ID_REQUIRED_CODE : LIFECYCLE_APPROVAL_REQUIRED_CODE, 'a real SEC approval is required', { field: 'approvalId' });
      }
      if (!isNonEmptyString(locked.content_digest)) {
        throw assetError(409, LIFECYCLE_EVALUATION_REQUIRED_CODE, 'the asset version has no content digest to bind to the approval');
      }
      guard = await consumeControlledApproval(client, pool, req, {
        approvalId,
        tenantId,
        action: ASSET_LIFECYCLE_AUDIT_ACTIONS[target],
        versionId,
        digest: locked.content_digest,
        approverId,
        allowReason: `ASSET_VERSION_${target}`,
        decision,
      });
    }
    const auditDecision = guard ?? decision;
    const written = await recordLifecycleEvent(client, {
      assetId: locked.asset_id,
      versionId,
      toState: target,
      fromState: current.state === target ? null : current.state,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      tenantId,
      reason,
      approvalId,
      contentDigest: locked.content_digest ?? null,
      idempotencyKey: writeKey,
      safeReasonCode: `ASSET_VERSION_${target}`,
      decisionId: auditDecision?.decisionId ?? null,
      policyVersion: auditDecision?.policyVersion ?? null,
      policyDigest: auditDecision?.policyDigest ?? null,
    });
    const fresh = (await client.query('SELECT * FROM asset_version WHERE id=$1', [versionId])).rows[0];
    const events = (await client.query(
      'SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 ORDER BY occurred_at, event_id',
      [versionId],
    )).rows;
    return {
      ...versionLifecycleView({ version: fresh, definition, events }),
      idempotentReplay: written.replayed,
    };
  });
  return result;
}

/**
 * 类型要求审批的既有发布路由。
 * 已经 PUBLISHED 且已有事件时，先走与生命周期接口相同的重放判定，再决定是否消费。
 * 这条路由的幂等键固定为 asset-lifecycle:publish:{versionId}:{digest}，调用方不能另给一把键。
 * 只有该键与原始事件的审批、版本、Digest 一起对上才回放；对不上就失败，第二张审批保持 APPROVED。
 * 生命周期接口写成的另一把键，在这里不是同一次事实，返回 409，不写第二个事件。
 * 首次发布仍在同一事务里先消费再写事件。写入失败整笔回滚，不把 CONSUMED 改回 APPROVED。
 * 不创建第二套 Release。审批已通过（SEC APPROVED）本身不是 Release。
 */
export async function publishConsumingApproval(
  pool: Pool,
  req: any,
  input: { versionId: string; approvalId: string; approverId?: string | null; evaluationRunId?: string | null },
): Promise<Record<string, unknown>> {
  if (!isNonEmptyString(input.approvalId)) {
    throw assetError(409, LIFECYCLE_APPROVAL_REQUIRED_CODE, 'this asset type requires an approval before publish', { field: 'approvalId' });
  }
  if (input.approverId !== undefined && input.approverId !== null && !isNonEmptyString(input.approverId)) {
    throw assetError(422, 'ASSET_APPROVER_ID_INVALID', 'approverId must be a non-empty string', { field: 'approverId' });
  }
  const approvalId = input.approvalId.trim();
  const approverId = isNonEmptyString(input.approverId) ? input.approverId.trim() : null;
  return withTransaction(pool, async (client) => {
    const locked = (await client.query('SELECT * FROM asset_version WHERE id=$1 FOR UPDATE', [input.versionId])).rows[0];
    if (!locked) throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    if (locked.status === 'DEPRECATED') {
      throw assetError(409, LIFECYCLE_VERSION_DEPRECATED_CODE, `version ${input.versionId} is deprecated and cannot be published`);
    }
    const definition = (await client.query('SELECT * FROM asset_definition WHERE id=$1', [locked.asset_id])).rows[0];
    const evaluation = await passedEvaluationForVersion(client, locked);
    if (locked.eval_status !== 'passed' || !evaluation) {
      throw assetError(409, LIFECYCLE_EVALUATION_REQUIRED_CODE, 'a passed evaluation for this exact asset digest is required before publish');
    }
    if (!isNonEmptyString(locked.content_digest)) {
      throw assetError(409, LIFECYCLE_EVALUATION_REQUIRED_CODE, 'the asset version has no content digest to bind to the approval');
    }
    const tenantId = definition?.tenant_id;
    if (!isNonEmptyString(tenantId)) throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    const actor = actorOf(req);
    const requestId = requestIdOf(req);
    const publishKey = `asset-lifecycle:publish:${locked.id}:${locked.content_digest}`;
    const current = deriveLifecycleState(locked, definition).state;
    if (current === 'PUBLISHED') {
      const establishing = await establishingLifecycleEvent(client, locked.id, 'PUBLISHED');
      if (establishing) {
        await assertControlledReplay(client, req, {
          versionId: locked.id,
          target: 'PUBLISHED',
          approvalId,
          digest: locked.content_digest,
          idempotencyKey: publishKey,
          callerSuppliedKey: true,
          tenantId,
          action: 'ast.version.publish',
        });
        const fresh = (await client.query('SELECT * FROM asset_version WHERE id=$1', [locked.id])).rows[0];
        return { ...fresh, evaluation_run_id: input.evaluationRunId ?? evaluation.id, idempotentReplay: true };
      }
    }
    const guard = await consumeControlledApproval(client, pool, req, {
      approvalId,
      tenantId,
      action: 'ast.version.publish',
      versionId: locked.id,
      digest: locked.content_digest,
      approverId,
      allowReason: 'ASSET_VERSION_PUBLISHED',
    });
    let from = current;
    if (from === 'DEPRECATED') {
      throw assetError(409, LIFECYCLE_VERSION_DEPRECATED_CODE, `version ${input.versionId} is deprecated and cannot be published`);
    }
    if (from === 'FROZEN') {
      await recordLifecycleEvent(client, {
        assetId: locked.asset_id,
        versionId: locked.id,
        toState: 'EVALUATED',
        fromState: 'FROZEN',
        actorType: actor.actorType,
        actorId: actor.actorId,
        requestId,
        tenantId,
        reason: 'evaluation observed while publishing (publish requires a passed digest-bound evaluation)',
        contentDigest: locked.content_digest,
        idempotencyKey: `asset-lifecycle:evaluate:${locked.id}:${locked.content_digest}:publish-observed`,
        safeReasonCode: 'ASSET_EVALUATION_PASSED',
      });
      from = 'EVALUATED';
    }
    if (from !== 'EVALUATED' && from !== 'APPROVED' && from !== 'PUBLISHED') {
      throw assetError(409, LIFECYCLE_TRANSITION_INVALID_CODE, `illegal lifecycle transition ${from} -> PUBLISHED`, { from, to: 'PUBLISHED' });
    }
    await recordLifecycleEvent(client, {
      assetId: locked.asset_id,
      versionId: locked.id,
      toState: 'PUBLISHED',
      fromState: from === 'PUBLISHED' ? null : from,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId,
      tenantId,
      reason: 'asset version published after SEC approval consumption',
      approvalId,
      contentDigest: locked.content_digest,
      idempotencyKey: publishKey,
      safeReasonCode: 'ASSET_VERSION_PUBLISHED',
      decisionId: guard.decisionId,
      policyVersion: guard.policyVersion,
      policyDigest: guard.policyDigest,
    });
    const fresh = (await client.query('SELECT * FROM asset_version WHERE id=$1', [locked.id])).rows[0];
    return { ...fresh, evaluation_run_id: input.evaluationRunId ?? evaluation.id };
  });
}

// ==================== 既有冻结/评估/发布路由的同事务事实 ====================

/**
 * GAPA-R3-03：冻结事务内的 hard 环兜底复查。
 *
 * R3-02 已经在写边事务里拒绝新的 hard 环，但这里不能省略：历史边、写入任务上线前留下的环，
 * 以及写锁没有覆盖到的长环并发，都可能在依赖图里留下 hard 环。复查只看 `relation_type=hard`
 * 的边（含按 required 归一成 hard 的历史 `uses`），Weak/Derived 边不参与，因此弱环/派生环
 * 不会被当成 hard 环阻断。检查在调用方事务内只读，不写表；发现环时抛错，由调用方整笔回滚。
 *
 * 返回从待冻结版本沿 hard 边可达的首个环路径（首尾同节点），无环返回 null。
 */
export async function findHardCycleInDependencyClosure(client: Db, versionId: string): Promise<string[] | null> {
  const rows = (await client.query(
    'SELECT source_version_id, target_version_id, relation_type, required FROM asset_dependencies',
  )).rows;
  const adjacency = new Map<string, string[]>();
  for (const row of rows) {
    if (normalizeRelationType(row) !== 'hard') continue;
    const source = String(row.source_version_id);
    adjacency.set(source, [...(adjacency.get(source) ?? []), String(row.target_version_id)]);
  }
  // 迭代 DFS：state 0=未访问 1=在栈上 2=已完成；parent 用来还原环路径，避免深递归。
  const state = new Map<string, 0 | 1 | 2>();
  const parent = new Map<string, string>();
  const stack: Array<{ id: string; next: number }> = [{ id: versionId, next: 0 }];
  state.set(versionId, 1);
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const nextIds = adjacency.get(frame.id) ?? [];
    if (frame.next >= nextIds.length) {
      state.set(frame.id, 2);
      stack.pop();
      continue;
    }
    const next = nextIds[frame.next];
    frame.next += 1;
    const mark = state.get(next) ?? 0;
    if (mark === 1) {
      // 回边 frame.id → next：沿 parent 把 next..frame.id 的树路径接上，首尾都是 next。
      const chain = [frame.id];
      let cursor: string | undefined = frame.id;
      while (cursor !== next && cursor !== undefined) {
        cursor = parent.get(cursor);
        if (cursor !== undefined) chain.push(cursor);
      }
      return [...chain].reverse().concat(next);
    }
    if (mark === 2) continue;
    state.set(next, 1);
    parent.set(next, frame.id);
    stack.push({ id: next, next: 0 });
  }
  return null;
}

/**
 * GAPA-R3-03：单个版本的 hard 环闭包复查失败即抛 422。返回值不带环的是 `null`，带环时抛错。
 * 供冻结落版（`freezeAssetVersion`）与构建入口（`POST /api/v1/build-artifacts`）共用。
 */
export async function assertNoHardCycleInDependencyClosure(client: Db, versionId: string): Promise<void> {
  const cycle = await findHardCycleInDependencyClosure(client, versionId);
  if (cycle) {
    throw assetError(422, 'DEPENDENCY_HARD_CYCLE', 'the version dependency closure contains a hard cycle', {
      versionId, cyclePath: cycle,
    });
  }
}

/**
 * GAPA-R3-03：对一组目标版本逐个做 hard 环闭包复查；第一个命中的版本直接抛 422。
 * 检查只读、不写表，调用方在 INSERT 构建产物之前调用即可保证失败时没有新行/新事件。
 */
export async function assertNoHardCycleInVersionClosures(client: Db, versionIds: Iterable<string>): Promise<void> {
  const ids = [...new Set([...versionIds].filter(isNonEmptyString))].sort();
  for (const id of ids) await assertNoHardCycleInDependencyClosure(client, id);
}

/**
 * 既有冻结路由（POST /api/v1/assets/:id/versions、.../drafts/:draftId/freeze）在**调用方事务内**
 * 写 FROZEN 事实：投影 + 生命周期事件 + 业务审计 + Outbox。调用方必须已 BEGIN，并在本函数返回后 COMMIT。
 */
export async function recordFrozenAssetVersionFacts(
  client: any,
  req: any,
  versionId: string,
  reason?: string,
): Promise<{ event: any; replayed: boolean } | null> {
  if (!isNonEmptyString(versionId)) return null;
  const ctx = await loadLifecycleContext(client, versionId);
  if (!ctx) return null;
  // 新冻结版本必须是 FROZEN；已有更强事实（历史行/重放）不回调。
  if (deriveLifecycleState(ctx.version, ctx.definition).state !== 'FROZEN') return null;
  // GAPA-R3-03：写任何生命周期事实前，先在本事务内复查 hard 环；有环则抛错，调用方整笔回滚，
  // 版本行/依赖边/投影/事件/审计/Outbox 都不会留下。
  await assertNoHardCycleInDependencyClosure(client, ctx.version.id);
  const actor = actorOf(req);
  return recordLifecycleEvent(client, {
    assetId: ctx.version.asset_id,
    versionId: ctx.version.id,
    toState: 'FROZEN',
    fromState: null,
    actorType: actor.actorType,
    actorId: actor.actorId,
    requestId: requestIdOf(req),
    tenantId: ctx.definition.tenant_id,
    reason: reason ?? 'asset version frozen via existing freeze route',
    contentDigest: ctx.version.content_digest ?? null,
    idempotencyKey: `asset-lifecycle:freeze:${ctx.version.id}:${ctx.version.content_digest ?? 'no-digest'}`,
    safeReasonCode: 'ASSET_VERSION_FROZEN',
  });
}

/**
 * 既有评估路由在**调用方事务内**写评估事实：通过且冻结 → EVALUATED 投影 + 事件 + 审计 + Outbox；
 * 失败/重跑/已废弃 → 审计（不伪造生命周期迁移）。
 */
export async function recordAssetEvaluationFacts(
  client: any,
  req: any,
  run: any,
): Promise<{ event: any; replayed: boolean } | void> {
  if (!isNonEmptyString(run?.asset_version_id)) return;
  const ctx = await loadLifecycleContext(client, run.asset_version_id);
  if (!ctx) return;
  const actor = actorOf(req);
  const passed = run.status === 'passed';
  const effective = deriveLifecycleState(ctx.version, ctx.definition);
  if (passed && effective.state === 'FROZEN') {
    return recordLifecycleEvent(client, {
      assetId: ctx.version.asset_id,
      versionId: ctx.version.id,
      toState: 'EVALUATED',
      fromState: 'FROZEN',
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      tenantId: ctx.definition.tenant_id,
      reason: 'typed evaluation passed and bound to the frozen content digest',
      contentDigest: ctx.version.content_digest ?? null,
      idempotencyKey: `asset-lifecycle:evaluate:${ctx.version.id}:${ctx.version.content_digest ?? 'no-digest'}:${run.id ?? 'latest'}`,
      safeReasonCode: 'ASSET_EVALUATION_PASSED',
    });
  }
  // 评估失败 / 已评估后重跑 / 已废弃：不迁移生命周期，但评估事实必须留痕（Manager C4）。
  await writeLifecycleAudit(client, {
    tenantId: ctx.definition.tenant_id,
    action: ASSET_V2_ACTIONS.lifecycleEvaluate,
    resourceId: ctx.version.id,
    actorType: actor.actorType,
    actorId: actor.actorId,
    requestId: requestIdOf(req),
    safeReasonCode: passed ? 'ASSET_EVALUATION_ALREADY_CURRENT' : 'ASSET_EVALUATION_FAILED',
    payload: {
      evaluationRunId: run.id ?? null,
      assetVersionId: ctx.version.id,
      status: run.status ?? null,
      datasetVersion: run.dataset_version ?? null,
      gateVersion: run.gate_version ?? null,
      contentDigest: run.content_digest ?? null,
    },
  });
}

/**
 * 既有发布路由（非审批类型）的**单事务**写入：
 * 锁版本行 → 复核评估/废弃门禁 →（必要时补记 EVALUATED）→ 写 PUBLISHED 投影 + 事件 + 审计 + Outbox。
 * 审批类型仍走 `publishConsumingApproval`（同样在事务内消费审批并写四类事实）。
 */
export async function publishExistingAssetVersion(
  pool: Pool,
  req: any,
  input: { versionId: string; evaluationRunId?: string | null },
): Promise<Record<string, unknown>> {
  return withTransaction(pool, async (client) => {
    const locked = (await client.query('SELECT * FROM asset_version WHERE id=$1 FOR UPDATE', [input.versionId])).rows[0];
    if (!locked) throw assetError(404, 'VERSION_NOT_FOUND', 'version not found');
    if (locked.status === 'DEPRECATED') {
      throw assetError(409, LIFECYCLE_VERSION_DEPRECATED_CODE, `version ${input.versionId} is deprecated`);
    }
    const definition = (await client.query('SELECT * FROM asset_definition WHERE id=$1', [locked.asset_id])).rows[0];
    const evaluation = await passedEvaluationForVersion(client, locked);
    if (locked.eval_status !== 'passed' || !evaluation) {
      throw assetError(409, LIFECYCLE_EVALUATION_REQUIRED_CODE, 'a passed evaluation for this exact asset digest is required before publish');
    }
    const tenantId = definition?.tenant_id;
    if (!isNonEmptyString(tenantId)) throw assetError(404, 'VERSION_NOT_FOUND', 'version not found');
    const actor = actorOf(req);
    const requestId = requestIdOf(req);
    let from = deriveLifecycleState(locked, definition).state;
    if (from === 'DEPRECATED') {
      throw assetError(409, LIFECYCLE_VERSION_DEPRECATED_CODE, `version ${input.versionId} is deprecated and cannot be published`);
    }
    if (from === 'FROZEN') {
      // 现有 publish 路由要求同 digest 的 passed 评估；把这条既有事实补记为 EVALUATED 事件，
      // 使事件序列保持合法（FROZEN→EVALUATED→PUBLISHED），不伪造评估结果。
      await recordLifecycleEvent(client, {
        assetId: locked.asset_id,
        versionId: locked.id,
        toState: 'EVALUATED',
        fromState: 'FROZEN',
        actorType: actor.actorType,
        actorId: actor.actorId,
        requestId,
        tenantId,
        reason: 'evaluation observed while publishing (publish requires a passed digest-bound evaluation)',
        contentDigest: locked.content_digest ?? null,
        idempotencyKey: `asset-lifecycle:evaluate:${locked.id}:${locked.content_digest ?? 'no-digest'}:publish-observed`,
        safeReasonCode: 'ASSET_EVALUATION_PASSED',
      });
      from = 'EVALUATED';
    }
    if (from !== 'EVALUATED' && from !== 'APPROVED' && from !== 'PUBLISHED') {
      throw assetError(409, LIFECYCLE_TRANSITION_INVALID_CODE, `illegal lifecycle transition ${from} -> PUBLISHED`, { from, to: 'PUBLISHED' });
    }
    await recordLifecycleEvent(client, {
      assetId: locked.asset_id,
      versionId: locked.id,
      toState: 'PUBLISHED',
      fromState: from === 'PUBLISHED' ? null : from,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId,
      tenantId,
      reason: 'asset version published via existing publish route',
      contentDigest: locked.content_digest ?? null,
      idempotencyKey: `asset-lifecycle:publish:${locked.id}:${locked.content_digest ?? 'no-digest'}`,
      safeReasonCode: 'ASSET_VERSION_PUBLISHED',
    });
    const fresh = (await client.query('SELECT * FROM asset_version WHERE id=$1', [locked.id])).rows[0];
    return { ...fresh, evaluation_run_id: input.evaluationRunId ?? evaluation.id };
  });
}

/** 显式生命周期 API（查询 + 迁移）。 */
export function registerAssetLifecycleRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/asset-versions/:versionId/lifecycle', assetRouteHandler(pool, (req) => getAssetVersionLifecycle(pool, req)));
  app.post('/api/v1/asset-versions/:versionId/lifecycle', assetRouteHandler(pool, (req) => transitionAssetVersionLifecycle(pool, req)));
}
