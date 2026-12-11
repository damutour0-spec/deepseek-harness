/**
 * MKT Subscription（订阅）领域服务 —— P1-6。
 *
 * 依据：
 *   - docs/contracts/phase2-p1-mkt-sec-run.md §2.5（状态机/字段/不变量）、§2.6（Session 检查点 S2）、§6、§7
 *   - docs/adr/0017-mkt-sec-run-authority.md 决策 4/5（Subscription 不授予能力；Session 实时校验）
 *
 * 三权边界（本模块只做第 2 层，且**不**授予能力）：
 *   Grant（能用什么）= 能力与范围的唯一权威；Subscription 只固定「主体 ↔ ListingRevision ↔ ACTIVE Grant」关系。
 *   PDP（这一次能不能执行）= 每次调用实时决策；Subscription 不能替代 PDP。
 *   AssetPermission（能不能看/改这份资产内容）= ASSET 域，不参与运行判定。
 *
 * 状态机（P1 冻结；契约 §2.5 推荐 REVOKED 而非 SUSPENDED 作为 Grant 撤销后果）：
 *   PENDING → ACTIVE ⇄ SUSPENDED
 *   ACTIVE/SUSPENDED → EXPIRED（到期；Grant 到期时由 market/grant.ts 级联落库）
 *   PENDING/ACTIVE/SUSPENDED → CANCELLED（用户/管理员取消）
 *   ACTIVE/SUSPENDED → REVOKED（源 Grant 撤销；由 market/grant.ts 撤销事务级联写入）
 *
 * 灰度开关：market.subscription.required（env MARKET_SUBSCRIPTION_REQUIRED），**默认 false**。
 *   - false（默认）：Session 创建不查 Subscription，P0 会话回归零变化；
 *   - true：Session 创建在 Grant 检查之后强制 Subscription ACTIVE（S2 检查点，fail-closed）；
 *   - 可按租户收窄：MARKET_SUBSCRIPTION_REQUIRED_TENANTS=tenant-a,tenant-b。
 *   不得把开关当作长期绕过 Grant/PDP 的旁路（契约 §2.6 灰度条款）。
 *
 * D3 租户级覆盖（docs/adr/0022-tenant-config-override.md）：
 *   生效值 = 租户覆盖（`tenant_config` 行，优先）→ 全局层（上面的 env 语义）→ 内置默认 false。
 *   因此全局 false 不再阻止「验收租户 tenant-a required=true」；无覆盖行时与引入覆盖前逐字一致。
 *   覆盖值损坏/覆盖表不可读 → 回落全局层（fail-safe），并在 gate/错误详情暴露 `configIgnoredReason`。
 *
 * 不在本切片（NOT RUN）：
 *   - 自动到期扫描器（读路径已按 effectiveStatus 派生 EXPIRED；落库由 Grant 到期级联或显式命令触发）；
 *   - 计费/续费（auto_renew 在 P1 固定 false，DB CHECK 强制）；
 *   - 到期/取消事件消费者。
 */
import type { Pool } from 'pg';
import { resolveTenantConfig, type TenantConfigIgnoredReason, type TenantConfigSource } from '../config/tenant-config.js';
import { enqueueOutbox } from '../outbox.js';
import type { ApprovalCallerContext } from '../sec-approvals.js';
import { effectiveGrantStatus } from './grant.js';
import { markApplicationConverted } from './application.js';
import { isMarketFailure, marketAudit, marketFail, newMarketId, withMarketTransaction, type MarketTx } from './tx.js';

// ============================ 常量 / 开关 ============================

export type SubscriptionStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'CANCELLED' | 'REVOKED';

export const SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = Object.freeze([
  'PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CANCELLED', 'REVOKED',
]);

export const SUBSCRIPTION_TERMINAL_STATUSES: readonly SubscriptionStatus[] = Object.freeze(['EXPIRED', 'CANCELLED', 'REVOKED']);

/** 审计动作：复用已登记的 mkt.grant.*（P2 前不新增 kind，决议见 impl-notes §4 D-2）。 */
export const SUBSCRIPTION_AUDIT_ACTIONS = Object.freeze({
  request: 'mkt.grant.request',
  read: 'mkt.grant.read',
  manage: 'mkt.grant.manage',
});

const fail = marketFail;
const isObj = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const toIso = (value: unknown): string | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const ms = (value: unknown): number => {
  if (value == null) return Number.NaN;
  const date = value instanceof Date ? value : new Date(String(value));
  return date.getTime();
};

/** 可选 ISO-8601 入参（空 → null；非法 → 400）。用于请求摘要与窗口计算共用同一口径。 */
function optionalIso(raw: unknown, field: string): string | null {
  if (!nonEmpty(raw)) return null;
  const parsed = new Date(String(raw));
  if (Number.isNaN(parsed.getTime())) throw fail(400, 'SUBSCRIPTION_STATE_INVALID', `${field} must be an ISO-8601 timestamp`);
  return parsed.toISOString();
}

/** 回滚开关 market.subscription.enabled（env MARKET_SUBSCRIPTION_ENABLED）。默认开启写 API。 */
export function isMarketSubscriptionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MARKET_SUBSCRIPTION_ENABLED ?? env['market.subscription.enabled'] ?? '').trim().toLowerCase();
  if (raw === 'false' || raw === '0' || raw === 'off' || raw === 'no') return false;
  return true;
}

function csv(value: string | undefined): string[] {
  return String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
}

export type SubscriptionRequiredConfig = {
  /** 全局默认值（默认 false）。 */
  required: boolean;
  /** 收窄到这些租户；空数组 = 全局生效。 */
  tenants: string[];
};

export function subscriptionRequiredConfig(env: NodeJS.ProcessEnv = process.env): SubscriptionRequiredConfig {
  const raw = (env.MARKET_SUBSCRIPTION_REQUIRED ?? env['market.subscription.required'] ?? '').trim().toLowerCase();
  const required = raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes';
  return {
    required,
    tenants: csv(env.MARKET_SUBSCRIPTION_REQUIRED_TENANTS ?? env['market.subscription.required.tenants']),
  };
}

/** Session 是否必须持有 ACTIVE Subscription（租户级灰度；默认 false）。 */
export function isSubscriptionRequired(tenantId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const config = subscriptionRequiredConfig(env);
  if (!config.required) return false;
  if (!config.tenants.length) return true;
  return config.tenants.includes(tenantId);
}

/**
 * D3：解析某租户的最终生效值（租户覆盖 > 全局 env > 内置默认 false）。
 *
 * `globalRequired` 是既有 env 语义（`isSubscriptionRequired`）的原始结果，仅作诊断；
 * `required` 才是最终生效值。覆盖值非法/表不可读时回落到 `globalRequired`（fail-safe）。
 */
export type SubscriptionRequiredResolution = {
  required: boolean;
  source: TenantConfigSource;
  globalRequired: boolean;
  /** 覆盖行存在但被忽略的原因（非法值/覆盖表不可读）；正常为 null。 */
  ignoredReason: TenantConfigIgnoredReason | null;
};

export async function resolveSubscriptionRequired(
  db: SubscriptionDb,
  tenantId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SubscriptionRequiredResolution> {
  const globalRequired = isSubscriptionRequired(tenantId, env);
  const resolution = await resolveTenantConfig<boolean>({
    db,
    tenantId,
    key: 'market.subscription.required',
    globalValue: globalRequired,
  });
  return {
    required: resolution.value,
    source: resolution.source,
    globalRequired,
    ignoredReason: resolution.ignoredReason,
  };
}

// ============================ 读模型 ============================

export type SubscriptionView = {
  subscriptionId: string;
  tenantId: string;
  status: SubscriptionStatus;
  effectiveStatus: SubscriptionStatus;
  listing: { listingId: string; revisionNo: string; revisionDigest: string };
  subject: { type: 'ORG_POSITION'; orgPositionIds: string[]; subjectDigest: string };
  grant: { grantId: string; status: string | null; effectiveStatus: string | null; requestedByUserId: string | null };
  applicationId: string | null;
  effectiveAt: string;
  expiresAt: string | null;
  autoRenew: boolean;
  suspendedAt: string | null;
  suspendedBy: string | null;
  suspendReason: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  requestedBy: Record<string, unknown>;
  idempotencyKey: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** Subscription 永不携带能力清单：能力以 Grant 为准（显式字段，防止 UI/调用方误用）。 */
  capabilitiesBearing: false;
};

type GrantFacts = {
  grant_id: string;
  status: string;
  expires_at: unknown;
  subject_json: unknown;
  subject_digest: string;
  requested_by: unknown;
};

export type SubscriptionDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** 读路径派生：窗口已过 → EXPIRED（不写库，语义与 Grant 一致）。 */
export function effectiveSubscriptionStatus(
  row: { status: string; expires_at: unknown },
  now: Date = new Date(),
): SubscriptionStatus {
  const status = row.status as SubscriptionStatus;
  if ((status === 'ACTIVE' || status === 'SUSPENDED') && row.expires_at != null && ms(row.expires_at) <= now.getTime()) {
    return 'EXPIRED';
  }
  return status;
}

function mapSubscription(row: any, grant: GrantFacts | null, now: Date): SubscriptionView {
  const subject = isObj(row.subject_json) ? row.subject_json : {};
  const requestedBy = isObj(grant?.requested_by) ? (grant!.requested_by as Record<string, any>) : {};
  return {
    subscriptionId: row.subscription_id,
    tenantId: row.tenant_id,
    status: row.status as SubscriptionStatus,
    effectiveStatus: effectiveSubscriptionStatus(row, now),
    listing: {
      listingId: row.listing_id,
      revisionNo: row.revision_no,
      revisionDigest: row.revision_digest,
    },
    subject: {
      type: 'ORG_POSITION',
      orgPositionIds: asArray(subject.orgPositionIds).filter(nonEmpty),
      subjectDigest: row.subject_digest,
    },
    grant: {
      grantId: row.grant_id,
      status: grant?.status ?? null,
      effectiveStatus: grant ? effectiveGrantStatus(grant, now) : null,
      requestedByUserId: typeof requestedBy.userId === 'string' ? requestedBy.userId : null,
    },
    applicationId: row.application_id ?? null,
    effectiveAt: toIso(row.effective_at)!,
    expiresAt: toIso(row.expires_at),
    autoRenew: Boolean(row.auto_renew),
    suspendedAt: toIso(row.suspended_at),
    suspendedBy: row.suspended_by ?? null,
    suspendReason: row.suspend_reason ?? null,
    cancelledAt: toIso(row.cancelled_at),
    cancelledBy: row.cancelled_by ?? null,
    cancelReason: row.cancel_reason ?? null,
    revokedAt: toIso(row.revoked_at),
    revokedBy: row.revoked_by ?? null,
    revokeReason: row.revoke_reason ?? null,
    requestedBy: isObj(row.requested_by) ? row.requested_by : {},
    idempotencyKey: row.idempotency_key,
    revision: Number(row.revision ?? 1),
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
    capabilitiesBearing: false,
  };
}

async function loadGrant(db: SubscriptionDb, tenantId: string, grantId: string): Promise<GrantFacts | null> {
  const { rows } = await db.query(
    'SELECT grant_id, status, expires_at, subject_json, subject_digest, requested_by FROM market_grant WHERE tenant_id=$1 AND grant_id=$2',
    [tenantId, grantId],
  );
  return (rows[0] as GrantFacts | undefined) ?? null;
}

// ============================ 创建 ============================

export type CreateSubscriptionInput = {
  tenantId: string;
  grantId: string;
  /** 可选：绑定派生该 Grant 的 Application（APPROVED → CONVERTED 回填）。 */
  applicationId?: string | null;
  effectiveAt?: string | null;
  expiresAt?: string | null;
  idempotencyKey: string;
  requestedBy: { userId: string; displayName?: string | null };
};

export async function createSubscription(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: CreateSubscriptionInput,
): Promise<{ subscription: SubscriptionView; idempotentReplay: boolean }> {
  if (!nonEmpty(input.idempotencyKey)) throw fail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required to create a Subscription');
  if (!nonEmpty(input.grantId)) throw fail(422, 'SUBSCRIPTION_GRANT_NOT_ACTIVE', 'grantId is required: a Subscription always references an ACTIVE UsageGrant');

  // 请求摘要只取**客户端可见输入**（不含 now / Grant expires_at 等派生值），否则同一 key 的重放永远摘要不一致。
  const requestedEffectiveAt = optionalIso(input.effectiveAt, 'effectiveAt');
  const requestedExpiresAt = optionalIso(input.expiresAt, 'expiresAt');
  const createRequestDigest = JSON.stringify({
    tenantId: input.tenantId,
    grantId: input.grantId.trim(),
    applicationId: input.applicationId ?? null,
    effectiveAt: requestedEffectiveAt,
    expiresAt: requestedExpiresAt,
  });

  return withMarketTransaction(pool, async (tx) => {
    // 幂等重放先于一切状态校验：同 key 同载荷返回首次结果（与 Grant 创建幂等同口径）。
    const previous = (await tx.query(
      'SELECT * FROM market_subscription WHERE tenant_id=$1 AND idempotency_key=$2',
      [input.tenantId, input.idempotencyKey],
    )).rows[0];
    if (previous) {
      if (previous.create_request_digest !== createRequestDigest) {
        throw fail(409, 'IDEMPOTENT_CONFLICT', 'Idempotency-Key was already used with a different create request', {
          subscriptionId: previous.subscription_id,
        });
      }
      const replayGrant = await loadGrant(tx as SubscriptionDb, input.tenantId, String(previous.grant_id));
      return { subscription: mapSubscription(previous, replayGrant, new Date()), idempotentReplay: true };
    }

    const grant = (await tx.query(
      'SELECT * FROM market_grant WHERE tenant_id=$1 AND grant_id=$2 FOR UPDATE',
      [input.tenantId, input.grantId],
    )).rows[0];
    if (!grant) throw fail(404, 'SUBSCRIPTION_GRANT_NOT_ACTIVE', 'the referenced UsageGrant does not exist in this tenant');

    const now = new Date();
    const grantStatus = effectiveGrantStatus(grant, now);
    if (grantStatus !== 'ACTIVE') {
      throw fail(409, 'SUBSCRIPTION_GRANT_NOT_ACTIVE', `the referenced UsageGrant is ${grantStatus}; only an ACTIVE Grant can be subscribed`, {
        grantId: input.grantId, grantStatus,
      });
    }
    // Grant 固定值 → Subscription 固定值（服务端读取，不接受客户端值）。
    const listing = (await tx.query(
      'SELECT status, current_revision_no, current_revision_digest FROM market_listing WHERE tenant_id=$1 AND id=$2',
      [input.tenantId, grant.listing_id],
    )).rows[0];
    if (!listing || listing.status !== 'PUBLISHED') {
      throw fail(409, 'SUBSCRIPTION_GRANT_MISMATCH', 'the Grant-pinned Listing is not PUBLISHED anymore', {
        listingId: grant.listing_id, listingStatus: listing?.status ?? null,
      });
    }
    if (listing.current_revision_no !== grant.revision_no || listing.current_revision_digest !== grant.revision_digest) {
      throw fail(409, 'SUBSCRIPTION_GRANT_MISMATCH', 'the Grant-pinned revision is not the current published revision', {
        grantRevisionNo: grant.revision_no, currentRevisionNo: listing.current_revision_no,
      });
    }

    // 窗口：客户端未指定时，effectiveAt=now、expiresAt 跟随 Grant（服务端固定值）。
    const effectiveAt = requestedEffectiveAt ? new Date(requestedEffectiveAt) : now;
    const expiresAt: Date | null = requestedExpiresAt
      ? new Date(requestedExpiresAt)
      : grant.expires_at == null ? null : new Date(String(grant.expires_at));
    // 已关闭窗口优先报 SUBSCRIPTION_EXPIRED（契约 §7），再做窗口合法性校验。
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      throw fail(403, 'SUBSCRIPTION_EXPIRED', 'the Subscription window is already closed', { expiresAt: expiresAt.toISOString() });
    }
    if (expiresAt && expiresAt.getTime() <= effectiveAt.getTime()) {
      throw fail(400, 'SUBSCRIPTION_STATE_INVALID', 'expiresAt must be after effectiveAt');
    }

    const subjectJson = isObj(grant.subject_json) ? grant.subject_json : {};
    const subjectDigest = String(grant.subject_digest);

    const duplicate = (await tx.query(
      `SELECT subscription_id FROM market_subscription
        WHERE tenant_id=$1 AND grant_id=$2 AND subject_digest=$3 AND status='ACTIVE'`,
      [input.tenantId, grant.grant_id, subjectDigest],
    )).rows[0];
    if (duplicate) {
      throw fail(409, 'SUBSCRIPTION_STATE_INVALID', 'an ACTIVE Subscription already exists for this Grant and subject; cancel it instead of creating a second one', {
        reason: 'ALREADY_ACTIVE', subscriptionId: duplicate.subscription_id,
      });
    }

    const requestedBy = { userId: input.requestedBy.userId, displayName: input.requestedBy.displayName ?? null };
    const subscriptionId = newMarketId('sub');
    const status: SubscriptionStatus = effectiveAt.getTime() > now.getTime() ? 'PENDING' : 'ACTIVE';
    const inserted = await tx.query(
      `INSERT INTO market_subscription (
         subscription_id, tenant_id, status, listing_id, revision_no, revision_digest,
         subject_json, subject_digest, grant_id, application_id, effective_at, expires_at,
         auto_renew, requested_by, idempotency_key, create_request_digest
       ) VALUES (
         $1,$2,$3,$4,$5,$6,
         $7::jsonb,$8,$9,$10,$11,$12,
         false,$13::jsonb,$14,$15
       )
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING *`,
      [
        subscriptionId, input.tenantId, status, grant.listing_id, grant.revision_no, grant.revision_digest,
        JSON.stringify({
          type: 'ORG_POSITION',
          orgPositionIds: asArray(subjectJson.orgPositionIds).filter(nonEmpty),
          orgPositionSource: subjectJson.orgPositionSource ?? 'MKT_PROJECTION',
        }), subjectDigest, grant.grant_id, input.applicationId ?? null,
        effectiveAt.toISOString(), expiresAt ? expiresAt.toISOString() : null,
        JSON.stringify(requestedBy), input.idempotencyKey, createRequestDigest,
      ],
    );

    const insertedRow = inserted.rows[0];
    if (!insertedRow) {
      const replay = (await tx.query(
        'SELECT * FROM market_subscription WHERE tenant_id=$1 AND idempotency_key=$2',
        [input.tenantId, input.idempotencyKey],
      )).rows[0];
      if (!replay || replay.create_request_digest !== createRequestDigest) {
        throw fail(409, 'IDEMPOTENT_CONFLICT', 'Idempotency-Key was already used with a different create request', {
          subscriptionId: replay?.subscription_id ?? null,
        });
      }
      const replayGrant = await loadGrant(tx as SubscriptionDb, input.tenantId, String(replay.grant_id));
      return { subscription: mapSubscription(replay, replayGrant, now), idempotentReplay: true };
    }

    // Application APPROVED → CONVERTED（同事务回填 subscriptionId）。
    const boundApplicationId = input.applicationId ?? (nonEmpty(grant.application_id) ? String(grant.application_id) : null);
    if (boundApplicationId) {
      await markApplicationConverted(tx, ctx, {
        tenantId: input.tenantId,
        applicationId: boundApplicationId,
        subscriptionId,
        grantId: grant.grant_id,
        now,
      });
    }

    // 反向投影：Grant.subscription_id（不 bump grant.revision：订阅关系不是 Grant 状态迁移）。
    await tx.query(
      'UPDATE market_grant SET subscription_id=$3, updated_at=now() WHERE tenant_id=$1 AND grant_id=$2',
      [input.tenantId, grant.grant_id, subscriptionId],
    );

    await marketAudit(tx, {
      actor: ctx.principalId,
      action: SUBSCRIPTION_AUDIT_ACTIONS.manage,
      resource: `market:subscription:${subscriptionId}`,
      requestId: ctx.requestId ?? 'market-subscription',
      reason: 'SUBSCRIPTION_CREATED',
      dataScope: {
        subscriptionId, tenantId: input.tenantId, grantId: grant.grant_id,
        applicationId: boundApplicationId,
        status, effectiveAt: effectiveAt.toISOString(), expiresAt: expiresAt?.toISOString() ?? null,
      },
    });
    await enqueueOutbox(tx, 'market_subscription', subscriptionId, 'market.subscription.created.v1', {
      subscriptionId, tenantId: input.tenantId, grantId: grant.grant_id,
      listingId: grant.listing_id, revisionNo: grant.revision_no, revisionDigest: grant.revision_digest,
      subjectDigest, status, expiresAt: expiresAt?.toISOString() ?? null,
    });

    return { subscription: mapSubscription(insertedRow, grant, now), idempotentReplay: false };
  });
}

// ============================ 状态命令 ============================

export type SuspendSubscriptionInput = { tenantId: string; subscriptionId: string; reason: string };
export type ResumeSubscriptionInput = { tenantId: string; subscriptionId: string };
export type CancelSubscriptionInput = { tenantId: string; subscriptionId: string; reason: string };

async function lockSubscription(tx: MarketTx, tenantId: string, subscriptionId: string): Promise<any> {
  const row = (await tx.query(
    'SELECT * FROM market_subscription WHERE tenant_id=$1 AND subscription_id=$2 FOR UPDATE',
    [tenantId, subscriptionId],
  )).rows[0];
  if (!row) throw fail(404, 'SUBSCRIPTION_NOT_FOUND', 'subscription not found');
  return row;
}

async function viewOf(tx: MarketTx, row: any, now: Date): Promise<SubscriptionView> {
  return mapSubscription(row, await loadGrant(tx as SubscriptionDb, row.tenant_id, String(row.grant_id)), now);
}

export async function suspendSubscription(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: SuspendSubscriptionInput,
): Promise<{ subscription: SubscriptionView; idempotentReplay: boolean }> {
  if (!nonEmpty(input.reason) || input.reason.trim().length < 2) {
    throw fail(400, 'SUBSCRIPTION_STATE_INVALID', 'a suspend reason is required', { field: 'reason' });
  }
  return withMarketTransaction(pool, async (tx) => {
    const row = await lockSubscription(tx, input.tenantId, input.subscriptionId);
    const now = new Date();
    if (row.status === 'SUSPENDED') {
      return { subscription: await viewOf(tx, row, now), idempotentReplay: true };
    }
    if (row.status !== 'ACTIVE') {
      throw fail(409, 'SUBSCRIPTION_STATE_INVALID', `subscription status ${row.status} cannot be suspended`, { status: row.status });
    }
    const updated = await tx.query(
      `UPDATE market_subscription SET
         status='SUSPENDED', suspended_at=now(), suspended_by=$3, suspend_reason=$4,
         revision=revision+1, updated_at=now()
       WHERE tenant_id=$1 AND subscription_id=$2 AND status='ACTIVE' AND revision=$5
       RETURNING *`,
      [input.tenantId, input.subscriptionId, ctx.principalId, input.reason.trim(), row.revision],
    );
    const next = updated.rows[0];
    if (!next) throw fail(409, 'SUBSCRIPTION_STATE_INVALID', 'subscription changed concurrently during suspend');
    await marketAudit(tx, {
      actor: ctx.principalId, action: SUBSCRIPTION_AUDIT_ACTIONS.manage,
      resource: `market:subscription:${input.subscriptionId}`,
      requestId: ctx.requestId ?? 'market-subscription', reason: 'SUBSCRIPTION_SUSPENDED',
      dataScope: { subscriptionId: input.subscriptionId, tenantId: input.tenantId, reason: input.reason.trim() },
    });
    await enqueueOutbox(tx, 'market_subscription', input.subscriptionId, 'market.subscription.suspended.v1', {
      subscriptionId: input.subscriptionId, tenantId: input.tenantId, reason: input.reason.trim(),
    });
    return { subscription: await viewOf(tx, next, now), idempotentReplay: false };
  });
}

export async function resumeSubscription(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: ResumeSubscriptionInput,
): Promise<{ subscription: SubscriptionView; idempotentReplay: boolean }> {
  return withMarketTransaction(pool, async (tx) => {
    const row = await lockSubscription(tx, input.tenantId, input.subscriptionId);
    const now = new Date();
    if (row.status === 'ACTIVE') {
      return { subscription: await viewOf(tx, row, now), idempotentReplay: true };
    }
    if (row.status !== 'SUSPENDED') {
      throw fail(409, 'SUBSCRIPTION_STATE_INVALID', `subscription status ${row.status} cannot be resumed`, { status: row.status });
    }
    const grant = await loadGrant(tx as SubscriptionDb, row.tenant_id, String(row.grant_id));
    if (!grant || effectiveGrantStatus(grant, now) !== 'ACTIVE') {
      throw fail(409, 'SUBSCRIPTION_GRANT_NOT_ACTIVE', 'the referenced UsageGrant is no longer ACTIVE; the Subscription cannot be resumed', {
        grantId: row.grant_id, grantStatus: grant ? effectiveGrantStatus(grant, now) : null,
      });
    }
    if (row.expires_at != null && ms(row.expires_at) <= now.getTime()) {
      throw fail(403, 'SUBSCRIPTION_EXPIRED', 'the Subscription window is closed', { expiresAt: toIso(row.expires_at) });
    }
    const updated = await tx.query(
      `UPDATE market_subscription SET
         status='ACTIVE', suspended_at=NULL, suspended_by=NULL, suspend_reason=NULL,
         revision=revision+1, updated_at=now()
       WHERE tenant_id=$1 AND subscription_id=$2 AND status='SUSPENDED' AND revision=$3
       RETURNING *`,
      [input.tenantId, input.subscriptionId, row.revision],
    );
    const next = updated.rows[0];
    if (!next) throw fail(409, 'SUBSCRIPTION_STATE_INVALID', 'subscription changed concurrently during resume');
    await marketAudit(tx, {
      actor: ctx.principalId, action: SUBSCRIPTION_AUDIT_ACTIONS.manage,
      resource: `market:subscription:${input.subscriptionId}`,
      requestId: ctx.requestId ?? 'market-subscription', reason: 'SUBSCRIPTION_RESUMED',
      dataScope: { subscriptionId: input.subscriptionId, tenantId: input.tenantId, grantId: row.grant_id },
    });
    await enqueueOutbox(tx, 'market_subscription', input.subscriptionId, 'market.subscription.resumed.v1', {
      subscriptionId: input.subscriptionId, tenantId: input.tenantId, grantId: row.grant_id,
    });
    return { subscription: await viewOf(tx, next, now), idempotentReplay: false };
  });
}

export async function cancelSubscription(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: CancelSubscriptionInput,
): Promise<{ subscription: SubscriptionView; idempotentReplay: boolean }> {
  if (!nonEmpty(input.reason) || input.reason.trim().length < 2) {
    throw fail(400, 'SUBSCRIPTION_STATE_INVALID', 'a cancel reason is required', { field: 'reason' });
  }
  return withMarketTransaction(pool, async (tx) => {
    const row = await lockSubscription(tx, input.tenantId, input.subscriptionId);
    const now = new Date();
    if (row.status === 'CANCELLED') {
      return { subscription: await viewOf(tx, row, now), idempotentReplay: true };
    }
    if (!['PENDING', 'ACTIVE', 'SUSPENDED'].includes(row.status)) {
      throw fail(409, 'SUBSCRIPTION_STATE_INVALID', `subscription status ${row.status} cannot be cancelled`, { status: row.status });
    }
    const updated = await tx.query(
      `UPDATE market_subscription SET
         status='CANCELLED', cancelled_at=now(), cancelled_by=$3, cancel_reason=$4,
         revision=revision+1, updated_at=now()
       WHERE tenant_id=$1 AND subscription_id=$2 AND status IN ('PENDING','ACTIVE','SUSPENDED') AND revision=$5
       RETURNING *`,
      [input.tenantId, input.subscriptionId, ctx.principalId, input.reason.trim(), row.revision],
    );
    const next = updated.rows[0];
    if (!next) throw fail(409, 'SUBSCRIPTION_STATE_INVALID', 'subscription changed concurrently during cancel');
    await marketAudit(tx, {
      actor: ctx.principalId, action: SUBSCRIPTION_AUDIT_ACTIONS.manage,
      resource: `market:subscription:${input.subscriptionId}`,
      requestId: ctx.requestId ?? 'market-subscription', reason: 'SUBSCRIPTION_CANCELLED',
      dataScope: { subscriptionId: input.subscriptionId, tenantId: input.tenantId, reason: input.reason.trim() },
    });
    await enqueueOutbox(tx, 'market_subscription', input.subscriptionId, 'market.subscription.cancelled.v1', {
      subscriptionId: input.subscriptionId, tenantId: input.tenantId, reason: input.reason.trim(),
    });
    return { subscription: await viewOf(tx, next, now), idempotentReplay: false };
  });
}

// ============================ Session 检查点（S2，契约 §2.6） ============================

export type SubscriptionGate = {
  required: boolean;
  /** required=false 时恒为 null。 */
  subscription: {
    subscriptionId: string;
    status: SubscriptionStatus;
    effectiveStatus: SubscriptionStatus;
    grantId: string;
  } | null;
  /** D3：本次生效值来自租户覆盖（tenant）还是全局层（global）。 */
  configSource: TenantConfigSource;
  /** D3：覆盖行存在但被忽略的原因（非法值/覆盖表不可读）；正常为 null。 */
  configIgnoredReason: TenantConfigIgnoredReason | null;
};

/**
 * S2 检查点：`market.subscription.required=true` 时要求该 Grant 上有 ACTIVE 且在窗口内的 Subscription。
 *
 * 顺序固定（ADR-0017 决策 5）：身份 → 会话/Manifest → **Grant** → **Subscription** → PDP → Provider。
 * 因此调用方必须先通过 Grant 校验（grantSnapshotForSession）再调用本函数；
 * 开关解析见 `resolveSubscriptionRequired`：租户覆盖 > 全局 env > 内置默认 false。
 * 未命中覆盖行且全局 false 时，仅多一次 `tenant_config` 主键查询，不查订阅表，P0 语义不变。
 */
export async function assertSubscriptionForSession(
  db: SubscriptionDb,
  input: { tenantId: string; grantId: string; now?: Date; env?: NodeJS.ProcessEnv },
): Promise<SubscriptionGate> {
  const env = input.env ?? process.env;
  const resolved = await resolveSubscriptionRequired(db, input.tenantId, env);
  if (!resolved.required) {
    return {
      required: false,
      subscription: null,
      configSource: resolved.source,
      configIgnoredReason: resolved.ignoredReason,
    };
  }
  const configDiagnostics = {
    configSource: resolved.source,
    configGlobalRequired: resolved.globalRequired,
    ...(resolved.ignoredReason ? { configIgnoredReason: resolved.ignoredReason } : {}),
  };
  const now = input.now ?? new Date();
  const { rows } = await db.query(
    `SELECT subscription_id, grant_id, status, expires_at, effective_at
       FROM market_subscription
      WHERE tenant_id=$1 AND grant_id=$2
      ORDER BY created_at DESC`,
    [input.tenantId, input.grantId],
  );
  if (!rows.length) {
    throw fail(403, 'SESSION_SUBSCRIPTION_REQUIRED', 'market.subscription.required is on for this tenant but the Grant has no Subscription', {
      grantId: input.grantId, tenantId: input.tenantId, ...configDiagnostics,
    });
  }
  const live = rows.find((row: any) => effectiveSubscriptionStatus(row, now) === 'ACTIVE');
  if (!live) {
    const latest = rows[0];
    throw fail(403, 'SESSION_SUBSCRIPTION_INACTIVE', 'the Subscription for this Grant is not ACTIVE', {
      subscriptionId: latest.subscription_id,
      status: latest.status,
      effectiveStatus: effectiveSubscriptionStatus(latest, now),
      ...configDiagnostics,
    });
  }
  // 防御：Grant 不匹配的订阅永远不能放行（grant_id 不可变，正常不会出现）。
  if (String(live.grant_id) !== input.grantId) {
    throw fail(409, 'SUBSCRIPTION_GRANT_MISMATCH', 'the Subscription references a different Grant', {
      subscriptionId: live.subscription_id, subscriptionGrantId: live.grant_id, grantId: input.grantId,
      ...configDiagnostics,
    });
  }
  return {
    required: true,
    subscription: {
      subscriptionId: String(live.subscription_id),
      status: live.status as SubscriptionStatus,
      effectiveStatus: effectiveSubscriptionStatus(live, now),
      grantId: String(live.grant_id),
    },
    configSource: resolved.source,
    configIgnoredReason: resolved.ignoredReason,
  };
}

/** 只读判定（不抛错），供 PDP/观测复用；与 assertSubscriptionForSession 同一口径。 */
export async function evaluateSubscriptionGate(
  db: SubscriptionDb,
  input: { tenantId: string; grantId: string; now?: Date; env?: NodeJS.ProcessEnv },
): Promise<{ allowed: boolean; code: string | null; reason: string; subscriptionId: string | null }> {
  try {
    const gate = await assertSubscriptionForSession(db, input);
    return {
      allowed: true,
      code: null,
      reason: gate.required ? 'SUBSCRIPTION_ACTIVE' : 'SUBSCRIPTION_NOT_REQUIRED',
      subscriptionId: gate.subscription?.subscriptionId ?? null,
    };
  } catch (error) {
    if (isMarketFailure(error)) {
      return {
        allowed: false,
        code: error.code,
        reason: error.message,
        subscriptionId: (error.details as any)?.subscriptionId ?? null,
      };
    }
    throw error;
  }
}

// ============================ 读模型 ============================

export async function getSubscription(
  db: SubscriptionDb,
  input: { tenantId: string; subscriptionId: string; now?: Date },
): Promise<SubscriptionView | null> {
  const row = (await db.query(
    'SELECT * FROM market_subscription WHERE tenant_id=$1 AND subscription_id=$2',
    [input.tenantId, input.subscriptionId],
  )).rows[0];
  if (!row) return null;
  return mapSubscription(row, await loadGrant(db, input.tenantId, String(row.grant_id)), input.now ?? new Date());
}

export async function listSubscriptions(
  db: SubscriptionDb,
  input: {
    tenantId: string;
    status?: string | null;
    grantId?: string | null;
    listingId?: string | null;
    subjectOrgPositionId?: string | null;
    /** 只看某个申请人（Grant.requestedBy.userId）名下的订阅；无 mkt.grant.read 时由 API 强制本人。 */
    requestedByUserId?: string | null;
    cursor?: string | null;
    limit: number;
    now?: Date;
  },
): Promise<{ items: SubscriptionView[]; nextCursor: string | null }> {
  if (input.status && !(SUBSCRIPTION_STATUSES as readonly string[]).includes(input.status)) {
    throw fail(400, 'SUBSCRIPTION_STATE_INVALID', `status must be one of ${SUBSCRIPTION_STATUSES.join(', ')}`);
  }
  const args: unknown[] = [input.tenantId, input.limit + 1];
  let sql = 'SELECT * FROM market_subscription WHERE tenant_id=$1';
  if (input.status === 'EXPIRED') {
    sql += " AND (status='EXPIRED' OR (status IN ('ACTIVE','SUSPENDED') AND expires_at IS NOT NULL AND expires_at <= now()))";
  } else if (input.status) {
    args.push(input.status);
    sql += ` AND status=$${args.length}`;
  }
  if (input.grantId) {
    args.push(input.grantId);
    sql += ` AND grant_id=$${args.length}`;
  }
  if (input.listingId) {
    args.push(input.listingId);
    sql += ` AND listing_id=$${args.length}`;
  }
  if (input.subjectOrgPositionId) {
    args.push(input.subjectOrgPositionId);
    sql += ` AND subject_json->'orgPositionIds' ? $${args.length}`;
  }
  if (input.requestedByUserId) {
    args.push(input.requestedByUserId);
    sql += ` AND grant_id IN (SELECT grant_id FROM market_grant WHERE tenant_id=$1 AND requested_by->>'userId' = $${args.length})`;
  }
  if (input.cursor) {
    args.push(input.cursor);
    sql += ` AND subscription_id > $${args.length}`;
  }
  sql += ' ORDER BY subscription_id LIMIT $2';
  const { rows } = await db.query(sql, args);
  const page = rows.slice(0, input.limit);
  const now = input.now ?? new Date();
  const grantIds = [...new Set(page.map((row: any) => String(row.grant_id)).filter(Boolean))];
  const grants = new Map<string, GrantFacts>();
  if (grantIds.length) {
    const { rows: grantRows } = await db.query(
      'SELECT grant_id, status, expires_at, subject_json, subject_digest, requested_by FROM market_grant WHERE tenant_id=$1 AND grant_id = ANY($2::text[])',
      [input.tenantId, grantIds],
    );
    for (const grant of grantRows) grants.set(String(grant.grant_id), grant as GrantFacts);
  }
  return {
    items: page.map((row: any) => mapSubscription(row, grants.get(String(row.grant_id)) ?? null, now)),
    nextCursor: rows.length > input.limit ? page[page.length - 1].subscription_id : null,
  };
}
