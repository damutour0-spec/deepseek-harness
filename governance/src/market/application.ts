/**
 * MKT Application（使用申请）领域服务 —— P1-6。
 *
 * 依据：
 *   - docs/contracts/phase2-p1-mkt-sec-run.md §2.2（状态机/字段/不变量）、§6（API）、§7（错误码）
 *   - docs/adr/0017-mkt-sec-run-authority.md（Application 是 MKT 业务对象；不新增 SEC kind；审批通过不直接 ACTIVE）
 *   - P0 实现：market/grant.ts（createGrantInTx / submitGrantInTx / loadPinnedRevision / assertOrgPositions /
 *     resolveRequestedCapabilities / normalizeEnvironmentConstraints）、market/listing.ts（Listing/Revision 权威）
 *
 * 状态机（P1 冻结）：
 *   DRAFT → SUBMITTED → APPROVED → CONVERTED
 *      ↘ WITHDRAWN（终态）      ↘ REJECTED（终态）
 *                             ↘ EXPIRED（终态：审批 EXPIRED/STALE 或 Grant 未激活即终止）
 *
 * 权责边界（三条不可越过）：
 *   1. Application 本身不产生任何运行授权；能力/范围/时效以 Grant 为准；
 *   2. 申请能力必须是 ListingRevision capabilityManifest 的精确子集（复用 GRANT_CAPABILITY_NOT_IN_REVISION 解析器）；
 *   3. 审批复用 P0 `market-agent-grant`（不新增 SEC kind）；本模块**不写** approvals*（只经 sec-approvals.ts 导出函数）。
 *
 * 事务：#submit 在**同一事务**内完成 Application 状态、Grant(DRAFT) 与 Grant 提交（SEC 审批 PENDING）三件事；
 *   `activateGrant` 之后的 Application(APPROVED) 投影为**幂等补偿**（projectApplicationFromGrant），
 *   读模型始终按 Grant/Approval 事实派生 effectiveStatus，因此投影延迟不会导致「已批准被读成未批准」。
 *   G-F2（2026-12-02）：#submit 在开事务前检查 `isMarketGrantEnabled()`，未显式开启 Grant 写口时 403 FEATURE_DISABLED。
 *
 * 不在本切片（NOT RUN，见交付报告）：
 *   - approval.decided.v1 / invalidated.v1 事件消费者：仍由 API 调用后同步投影；
 *   - Application 独立到期扫描器：EXPIRED 由 Grant/审批事实投影驱动；
 *   - 申请人 = USER（个人）：P1 Grant 主体只能是组织岗位，故仅接受 ORG_POSITION（偏差登记）。
 */
import { digestContent } from '../compiler.js';
import { enqueueOutbox } from '../outbox.js';
import { invalidateApproval, type ApprovalCallerContext } from '../sec-approvals.js';
import type { Pool } from 'pg';
import {
  assertOrgPositions,
  canonicalCapabilities,
  capabilityDigestOf,
  capabilityRefsOf,
  createGrantInTx,
  effectiveGrantStatus,
  getGrant,
  isMarketGrantEnabled,
  loadPinnedRevision,
  normalizeCapabilityManifest,
  normalizeEnvironmentConstraints,
  resolveRequestedCapabilities,
  submitGrantInTx,
  type AllowedCapabilities,
  type CreateGrantInput,
  type EnvironmentConstraints,
  type GrantView,
} from './grant.js';
import { isMarketFailure, marketAudit, marketFail, newMarketId, withMarketTransaction, type MarketTx } from './tx.js';

// ============================ 常量 / 开关 ============================

export type ApplicationStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'CONVERTED' | 'WITHDRAWN' | 'REJECTED' | 'EXPIRED';

export const APPLICATION_STATUSES: readonly ApplicationStatus[] = Object.freeze([
  'DRAFT', 'SUBMITTED', 'APPROVED', 'CONVERTED', 'WITHDRAWN', 'REJECTED', 'EXPIRED',
]);

/** 终态：不再允许迁移。 */
export const APPLICATION_TERMINAL_STATUSES: readonly ApplicationStatus[] = Object.freeze([
  'CONVERTED', 'WITHDRAWN', 'REJECTED', 'EXPIRED',
]);

/** 审计动作：复用已登记的 mkt.grant.*（P2 前不新增 kind，决议见 impl-notes §4 D-2）。 */
export const APPLICATION_AUDIT_ACTIONS = Object.freeze({
  request: 'mkt.grant.request',
  read: 'mkt.grant.read',
  manage: 'mkt.grant.manage',
});

/**
 * 回滚开关 market.application.enabled（env MARKET_APPLICATION_ENABLED）。
 * 申请草稿不构成授权，本开关默认**开启**：设为 false/0/off/no 可整体关闭 Application 写 API（读仍可用）。
 *
 * G-F2（2026-12-02）：Application **提交**会在同一事务内创建并提交 UsageGrant，因此 `submitApplication`
 * 额外要求 `MARKET_GRANT_ENABLED` 显式开启（与 Grant 写 API 同口径 fail-closed）；本开关不替代 Grant gate。
 * 草稿创建/撤回/投影等不产生运行授权的路径仍只受本开关约束。
 */
export function isMarketApplicationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MARKET_APPLICATION_ENABLED ?? env['market.application.enabled'] ?? '').trim().toLowerCase();
  if (raw === 'false' || raw === '0' || raw === 'off' || raw === 'no') return false;
  return true;
}

const isObj = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const toIso = (value: unknown): string | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const fail = marketFail;

export const PURPOSE_MAX = 512;

// ============================ 事实查询 ============================

type GrantFacts = {
  grant_id: string;
  status: string;
  expires_at: unknown;
  capability_digest: string;
  subscription_id: string | null;
  approval_payload_hash: string | null;
};
type ApprovalFacts = { status: string | null };
type MarketDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

async function loadGrantFacts(db: MarketDb, tenantId: string, grantId: string | null): Promise<GrantFacts | null> {
  if (!grantId) return null;
  const { rows } = await db.query(
    `SELECT grant_id, status, expires_at, capability_digest, subscription_id, approval_payload_hash
       FROM market_grant WHERE tenant_id=$1 AND grant_id=$2`,
    [tenantId, grantId],
  );
  return (rows[0] as GrantFacts | undefined) ?? null;
}

async function loadApprovalFacts(db: MarketDb, tenantId: string, approvalId: string | null): Promise<ApprovalFacts | null> {
  if (!approvalId) return null;
  const { rows } = await db.query('SELECT status FROM approvals WHERE tenant_id=$1 AND id=$2', [tenantId, approvalId]);
  if (!rows[0]) return null;
  return { status: rows[0].status ?? null };
}

// ============================ 读模型 ============================

export type ApplicationView = {
  applicationId: string;
  tenantId: string;
  status: ApplicationStatus;
  /** 由 Grant + Approval 事实派生的有效状态（可能领先于落库 status；不写库）。 */
  effectiveStatus: ApplicationStatus;
  listing: { listingId: string; revisionNo: string; revisionDigest: string };
  applicant: { type: 'ORG_POSITION'; orgPositionIds: string[]; applicantDigest: string };
  requestedCapabilities: AllowedCapabilities;
  capabilityDigest: string;
  environmentConstraints: EnvironmentConstraints;
  purpose: string;
  expiresAt: string | null;
  grantId: string | null;
  approvalId: string | null;
  subscriptionId: string | null;
  grant: { grantId: string; status: string; effectiveStatus: string; capabilityDigest: string } | null;
  approval: { approvalId: string; status: string | null; pending: boolean } | null;
  requestedBy: Record<string, unknown>;
  idempotencyKey: string;
  submitIdempotencyKey: string | null;
  revision: number;
  submittedAt: string | null;
  decidedAt: string | null;
  withdrawnAt: string | null;
  withdrawnBy: string | null;
  withdrawReason: string | null;
  createdAt: string;
  updatedAt: string;
  /** Application 永不携带运行授权：显式声明，避免客户端把申请当成凭据。 */
  authorizationBearing: false;
};

/**
 * 由 Grant + Approval 事实现算有效状态（纯函数，不写库）。
 * 落库 status 只在 #submit / #withdraw / projectApplicationFromGrant 里变化；
 * 读路径一律以本函数为准，避免「审批已通过但投影未跑」被误判为未授权。
 */
export function effectiveApplicationStatus(
  stored: string,
  grant: GrantFacts | null,
  approval: ApprovalFacts | null,
  now: Date = new Date(),
): ApplicationStatus {
  const status = stored as ApplicationStatus;
  if (status !== 'SUBMITTED') return status;
  if (!grant) return status;
  const grantStatus = effectiveGrantStatus({ status: grant.status, expires_at: grant.expires_at }, now);
  if (grantStatus === 'ACTIVE') return 'APPROVED';
  if (grantStatus === 'REJECTED') return 'REJECTED';
  if (grantStatus === 'EXPIRED' || grantStatus === 'REVOKED' || grantStatus === 'SUPERSEDED') return 'EXPIRED';
  const approvalStatus = approval?.status ?? null;
  if (approvalStatus === 'REJECTED') return 'REJECTED';
  if (approvalStatus === 'EXPIRED' || approvalStatus === 'STALE' || approvalStatus === 'REVOKED') return 'EXPIRED';
  return status;
}

function mapApplication(row: any, grant: GrantFacts | null, approval: ApprovalFacts | null, now: Date): ApplicationView {
  const applicant = isObj(row.applicant_json) ? row.applicant_json : {};
  return {
    applicationId: row.application_id,
    tenantId: row.tenant_id,
    status: row.status as ApplicationStatus,
    effectiveStatus: effectiveApplicationStatus(row.status, grant, approval, now),
    listing: {
      listingId: row.listing_id,
      revisionNo: row.revision_no,
      revisionDigest: row.revision_digest,
    },
    applicant: {
      type: 'ORG_POSITION',
      orgPositionIds: asArray(applicant.orgPositionIds).filter(nonEmpty),
      applicantDigest: row.applicant_digest,
    },
    requestedCapabilities: canonicalCapabilities(
      isObj(row.requested_capabilities) ? (row.requested_capabilities as AllowedCapabilities) : {},
    ),
    capabilityDigest: row.capability_digest,
    environmentConstraints: row.environment_constraints as EnvironmentConstraints,
    purpose: row.purpose,
    expiresAt: toIso(row.expires_at),
    grantId: row.grant_id ?? null,
    approvalId: row.approval_id ?? null,
    subscriptionId: row.subscription_id ?? null,
    grant: grant
      ? {
        grantId: grant.grant_id,
        status: grant.status,
        effectiveStatus: effectiveGrantStatus({ status: grant.status, expires_at: grant.expires_at }, now),
        capabilityDigest: grant.capability_digest,
      }
      : null,
    approval: row.approval_id
      ? { approvalId: row.approval_id, status: approval?.status ?? null, pending: (approval?.status ?? null) === 'PENDING' }
      : null,
    requestedBy: isObj(row.requested_by) ? row.requested_by : {},
    idempotencyKey: row.idempotency_key,
    submitIdempotencyKey: row.submit_idempotency_key ?? null,
    revision: Number(row.revision ?? 1),
    submittedAt: toIso(row.submitted_at),
    decidedAt: toIso(row.decided_at),
    withdrawnAt: toIso(row.withdrawn_at),
    withdrawnBy: row.withdrawn_by ?? null,
    withdrawReason: row.withdraw_reason ?? null,
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
    authorizationBearing: false,
  };
}

// ============================ 校验 ============================

type Applicant = { type: 'ORG_POSITION'; orgPositionIds: string[]; digest: string };

/**
 * 申请人只能是组织岗位（P1）：Grant 主体固定 ORG_POSITION，Application 不能申请个人授权。
 * 岗位必须存在于 `market_org_position_projection` 且 ACTIVE（OQ-28 方案 A，fail-closed）。
 */
async function assertApplicant(tx: MarketTx, tenantId: string, raw: unknown): Promise<Applicant> {
  const input = isObj(raw) ? raw : {};
  const declaredType = input.type === undefined || input.type === null ? 'ORG_POSITION' : String(input.type).toUpperCase();
  if (declaredType !== 'ORG_POSITION') {
    throw fail(403, 'APPLICATION_APPLICANT_INVALID', 'P1 only supports ORG_POSITION applicants: a UsageGrant subject is never an individual', {
      applicantType: declaredType,
      reason: 'P1_APPLICANT_TYPE_ORG_POSITION_ONLY',
    });
  }
  const fromArray = asArray(input.orgPositionIds).filter(nonEmpty).map((item) => String(item).trim());
  const ids = fromArray.length ? fromArray : nonEmpty(input.id) ? [String(input.id).trim()] : [];
  if (!ids.length) {
    throw fail(422, 'APPLICATION_FIELDS_REQUIRED', 'applicant.orgPositionIds (or applicant.id) is required', {
      field: 'applicant.orgPositionIds',
    });
  }
  try {
    const resolved = await assertOrgPositions(tx, tenantId, ids);
    return { type: 'ORG_POSITION', orgPositionIds: resolved.positionIds, digest: resolved.digest };
  } catch (error) {
    if (isMarketFailure(error)) {
      throw fail(403, 'APPLICATION_APPLICANT_INVALID', 'applicant org positions must exist in the tenant projection and be ACTIVE', {
        invalidOrgPositionIds: (error.details as any)?.invalidOrgPositionIds ?? ids,
        orgPositionSource: 'MKT_PROJECTION',
      });
    }
    throw error;
  }
}

async function resolveCapabilities(
  requested: unknown,
  manifestJson: unknown,
): Promise<{ capabilities: AllowedCapabilities; digest: string }> {
  const manifest = normalizeCapabilityManifest(manifestJson);
  try {
    const capabilities = resolveRequestedCapabilities(requested ?? {}, manifest);
    return { capabilities, digest: capabilityDigestOf(capabilities) };
  } catch (error) {
    if (isMarketFailure(error)) {
      // 契约 §7：申请侧用 APPLICATION_CAPABILITY_INVALID 表达同一事实（保留 GRANT_* 的详情）。
      throw fail(409, 'APPLICATION_CAPABILITY_INVALID', 'requestedCapabilities must be an exact subset of the ListingRevision capabilityManifest', {
        ...(isObj(error.details) ? error.details : {}),
        grantCode: error.code,
      });
    }
    throw error;
  }
}

function normalizePurpose(raw: unknown): string {
  if (!nonEmpty(raw)) throw fail(422, 'APPLICATION_FIELDS_REQUIRED', 'purpose is required', { field: 'purpose' });
  const purpose = raw.trim();
  if (purpose.length > PURPOSE_MAX) {
    throw fail(422, 'APPLICATION_FIELDS_REQUIRED', `purpose must be at most ${PURPOSE_MAX} characters`, { field: 'purpose', length: purpose.length });
  }
  return purpose;
}

function normalizeExpiry(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = new Date(String(raw));
  if (Number.isNaN(parsed.getTime())) throw fail(400, 'GRANT_EXPIRY_INVALID', 'expiresAt must be an ISO-8601 timestamp or null');
  if (parsed.getTime() <= Date.now()) throw fail(400, 'GRANT_EXPIRY_INVALID', 'expiresAt must be in the future');
  return parsed.toISOString();
}

/** 同一主体对同一 revision 已有 ACTIVE/PENDING_APPROVAL Grant → 409（除非显式 extend=true）。 */
async function findActiveGrantForSubject(
  tx: MarketTx,
  tenantId: string,
  listingId: string,
  revisionDigest: string,
  orgPositionIds: string[],
): Promise<{ grant_id: string } | null> {
  const { rows } = await tx.query(
    `SELECT grant_id, subject_json, status, expires_at FROM market_grant
      WHERE tenant_id=$1 AND listing_id=$2 AND revision_digest=$3 AND status IN ('ACTIVE','PENDING_APPROVAL')
      ORDER BY created_at DESC`,
    [tenantId, listingId, revisionDigest],
  );
  const wanted = new Set(orgPositionIds);
  for (const row of rows) {
    const positions = asArray((isObj(row.subject_json) ? row.subject_json : {}).orgPositionIds).filter(nonEmpty) as string[];
    if (positions.length === wanted.size && positions.every((position) => wanted.has(position))) {
      return { grant_id: String(row.grant_id) };
    }
  }
  return null;
}

// ============================ 创建（DRAFT） ============================

export type CreateApplicationInput = {
  tenantId: string;
  listingId: string;
  revisionNo: string;
  revisionDigest?: string | null;
  applicant: unknown;
  requestedCapabilities?: unknown;
  environmentConstraints?: unknown;
  purpose: string;
  expiresAt?: string | null;
  /** 显式扩展：已有 ACTIVE Grant 时仍允许新申请（走新审批），默认 false。 */
  extend?: boolean;
  idempotencyKey: string;
  requestedBy: { userId: string; displayName?: string | null };
};

export async function createApplication(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: CreateApplicationInput,
): Promise<{ application: ApplicationView; idempotentReplay: boolean }> {
  if (!nonEmpty(input.idempotencyKey)) throw fail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required to create an Application');
  if (!nonEmpty(input.listingId)) throw fail(422, 'APPLICATION_FIELDS_REQUIRED', 'listingId is required', { field: 'listingId' });
  if (!nonEmpty(input.revisionNo)) throw fail(422, 'APPLICATION_FIELDS_REQUIRED', 'revisionNo is required (latest is never accepted)', { field: 'revisionNo' });
  const purpose = normalizePurpose(input.purpose);
  const expiresAt = normalizeExpiry(input.expiresAt);

  return withMarketTransaction(pool, async (tx) => {
    const pinned = await loadPinnedRevision(tx, input.tenantId, input.listingId, input.revisionNo, input.revisionDigest);
    const applicant = await assertApplicant(tx, input.tenantId, input.applicant);
    const { capabilities, digest: capabilityDigest } = await resolveCapabilities(input.requestedCapabilities, pinned.capability_manifest);
    const environmentConstraints = normalizeEnvironmentConstraints(input.environmentConstraints, input.tenantId);

    const createRequestDigest = digestContent({
      tenantId: input.tenantId,
      listingId: input.listingId,
      revisionNo: input.revisionNo,
      applicant: { type: 'ORG_POSITION', orgPositionIds: applicant.orgPositionIds },
      requestedCapabilities: capabilities,
      environmentConstraints,
      purpose,
      expiresAt,
    });

    if (!input.extend) {
      const existingActive = await findActiveGrantForSubject(
        tx, input.tenantId, input.listingId, pinned.revision_digest, applicant.orgPositionIds,
      );
      if (existingActive) {
        throw fail(409, 'APPLICATION_ALREADY_GRANTED', 'an ACTIVE/PENDING UsageGrant already exists for this subject and revision; pass extend=true for a new approval', {
          grantId: existingActive.grant_id,
        });
      }
    }

    const applicationId = newMarketId('appl');
    const requestedBy = { userId: input.requestedBy.userId, displayName: input.requestedBy.displayName ?? null };
    const inserted = await tx.query(
      `INSERT INTO market_application (
         application_id, tenant_id, status, listing_id, revision_no, revision_digest,
         applicant_json, applicant_digest, requested_capabilities, capability_digest, environment_constraints,
         purpose, expires_at, requested_by, idempotency_key, create_request_digest
       ) VALUES (
         $1,$2,'DRAFT',$3,$4,$5,
         $6::jsonb,$7,$8::jsonb,$9,$10::jsonb,
         $11,$12,$13::jsonb,$14,$15
       )
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING *`,
      [
        applicationId, input.tenantId, input.listingId, pinned.revision_no, pinned.revision_digest,
        JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: applicant.orgPositionIds }), applicant.digest,
        JSON.stringify(capabilities), capabilityDigest, JSON.stringify(environmentConstraints),
        purpose, expiresAt, JSON.stringify(requestedBy), input.idempotencyKey, createRequestDigest,
      ],
    );

    const insertedRow = inserted.rows[0];
    if (!insertedRow) {
      const replay = (await tx.query(
        'SELECT * FROM market_application WHERE tenant_id=$1 AND idempotency_key=$2',
        [input.tenantId, input.idempotencyKey],
      )).rows[0];
      if (!replay || replay.create_request_digest !== createRequestDigest) {
        throw fail(409, 'IDEMPOTENT_CONFLICT', 'Idempotency-Key was already used with a different create request', {
          applicationId: replay?.application_id ?? null,
        });
      }
      return { application: mapApplication(replay, null, null, new Date()), idempotentReplay: true };
    }

    await marketAudit(tx, {
      actor: ctx.principalId,
      action: APPLICATION_AUDIT_ACTIONS.request,
      resource: `market:application:${applicationId}`,
      requestId: ctx.requestId ?? 'market-application',
      reason: 'APPLICATION_DRAFT_CREATED',
      dataScope: {
        applicationId, tenantId: input.tenantId, listingId: input.listingId, revisionNo: pinned.revision_no,
        applicantDigest: applicant.digest, capabilityDigest, expiresAt,
      },
    });
    await enqueueOutbox(tx, 'market_application', applicationId, 'market.application.draft-created.v1', {
      applicationId, tenantId: input.tenantId, listingId: input.listingId,
      revisionNo: pinned.revision_no, revisionDigest: pinned.revision_digest,
      applicantDigest: applicant.digest, capabilityDigest, requestedBy: requestedBy.userId,
    });

    return { application: mapApplication(insertedRow, null, null, new Date()), idempotentReplay: false };
  });
}

// ============================ 提交（同事务建 Grant + 审批） ============================

export type SubmitApplicationInput = {
  tenantId: string;
  applicationId: string;
  idempotencyKey: string;
  actorIsManager?: boolean;
};

export type SubmitApplicationResult = {
  application: ApplicationView;
  grant: GrantView;
  approvalId: string;
  payloadHash: string;
  idempotentReplay: boolean;
};

export async function submitApplication(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: SubmitApplicationInput,
): Promise<SubmitApplicationResult> {
  // G-F2（2026-12-02）：提交会在同一事务内 createGrantInTx + submitGrantInTx（真实写 market_grant + SEC 审批），
  // 因此必须与 Grant 写 API 同口径受 `MARKET_GRANT_ENABLED` 约束，否则「关窗冻结 Grant 写口」可被本入口绕过
  // （见 `docs/ops/sec-g-f1-review.md` §6 / `docs/ops/g-f2-application-submit-grant-gate.md`）。
  // fail-closed：未设置、空值、空白或任何无法识别的值（isMarketGrantEnabled 同口径）一律 403，先于请求体校验与开事务；
  // Application 草稿创建（createApplication）不写 Grant，不受本 gate 影响。
  if (!isMarketGrantEnabled()) {
    throw fail(403, 'FEATURE_DISABLED', 'market.grant.enabled is off; Application submit creates a UsageGrant and is unavailable', {
      gate: 'market.grant.enabled',
      operation: 'market.application.submit',
    });
  }
  if (!nonEmpty(input.idempotencyKey)) {
    // K2（与 Grant 提交同口径）：每次提交必须带新的 Idempotency-Key。
    throw fail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required on every submit (K2); reuse it only to retry the same submit');
  }
  return withMarketTransaction(pool, async (tx) => {
    const row = (await tx.query(
      'SELECT * FROM market_application WHERE tenant_id=$1 AND application_id=$2 FOR UPDATE',
      [input.tenantId, input.applicationId],
    )).rows[0];
    if (!row) throw fail(404, 'APPLICATION_NOT_FOUND', 'application not found');
    if (!input.actorIsManager && row.requested_by?.userId !== ctx.principalId) {
      throw fail(403, 'AUTHZ_DENIED', 'only the applicant (or a mkt.grant.manage holder) can submit this application');
    }
    if (row.status === 'SUBMITTED') {
      if (row.submit_idempotency_key === input.idempotencyKey) {
        const grantFacts = await loadGrantFacts(tx, input.tenantId, row.grant_id);
        const grant = (await getGrant(tx as MarketDb, { tenantId: input.tenantId, grantId: String(row.grant_id) })) as GrantView;
        return {
          application: mapApplication(
            row,
            grantFacts,
            await loadApprovalFacts(tx, input.tenantId, row.approval_id),
            new Date(),
          ),
          grant,
          approvalId: String(row.approval_id),
          payloadHash: String(grantFacts?.approval_payload_hash ?? ''),
          idempotentReplay: true,
        };
      }
      throw fail(409, 'APPLICATION_STATE_INVALID', 'application is already submitted; retry with the same Idempotency-Key or wait for the decision', {
        status: row.status, approvalId: row.approval_id,
      });
    }
    if (row.status !== 'DRAFT') {
      throw fail(409, 'APPLICATION_STATE_INVALID', `application status ${row.status} cannot be submitted`, { status: row.status });
    }

    const applicant = isObj(row.applicant_json) ? row.applicant_json : {};
    const applicantPositions = asArray(applicant.orgPositionIds).filter(nonEmpty).map(String);
    if (!applicantPositions.length) {
      throw fail(409, 'APPLICATION_FIELDS_REQUIRED', 'stored applicant has no org positions');
    }
    // 提交前重新固定版本/岗位/能力（防止签发到已下架 revision 或已失效岗位）。
    const pinned = await loadPinnedRevision(tx, input.tenantId, row.listing_id, row.revision_no, row.revision_digest);
    await assertOrgPositions(tx, input.tenantId, applicantPositions);
    const manifest = normalizeCapabilityManifest(pinned.capability_manifest);
    const storedCapabilities = canonicalCapabilities(
      isObj(row.requested_capabilities) ? (row.requested_capabilities as AllowedCapabilities) : {},
    );
    if (capabilityDigestOf(storedCapabilities) !== row.capability_digest) {
      throw fail(409, 'APPLICATION_CAPABILITY_INVALID', 'stored capabilityDigest no longer matches stored requestedCapabilities');
    }
    // 能力只减不增：落库能力必须仍是当前 revision 清单的子集（任何一项漂移都整体拒绝）。
    const drifted: Array<{ dimension: string; ref: string }> = [];
    for (const skill of storedCapabilities.skills) {
      if (!manifest.skills.some((item) => item.skillId === skill.skillId && item.version === skill.version)) {
        drifted.push({ dimension: 'skills', ref: `${skill.skillId}@${skill.version}` });
      }
    }
    for (const tool of storedCapabilities.tools) {
      if (!manifest.tools.some((item) => item.toolId === tool.toolId && item.version === tool.version)) {
        drifted.push({ dimension: 'tools', ref: `${tool.toolId}@${tool.version}` });
      }
    }
    for (const context of storedCapabilities.contexts) {
      if (!manifest.contexts.some((item) => item.contextRef === context.contextRef && item.version === context.version)) {
        drifted.push({ dimension: 'contexts', ref: `${context.contextRef}@${context.version}` });
      }
    }
    // P1-5 第五维：knowledge 同样必须仍是当前 revision 清单的精确子集（不允许静默保留过期能力）。
    for (const knowledge of storedCapabilities.knowledge ?? []) {
      if (!(manifest.knowledge ?? []).some((item) => item.knowledgeId === knowledge.knowledgeId && item.version === knowledge.version)) {
        drifted.push({ dimension: 'knowledge', ref: `${knowledge.knowledgeId}@${knowledge.version}` });
      }
    }
    for (const scope of storedCapabilities.dataScopes) {
      if (!manifest.dataScopes.includes(scope)) drifted.push({ dimension: 'dataScopes', ref: scope });
    }
    if (drifted.length) {
      throw fail(409, 'APPLICATION_CAPABILITY_INVALID', 'stored capabilities are no longer in the current revision capabilityManifest', { drifted });
    }

    const grantInput: CreateGrantInput = {
      tenantId: input.tenantId,
      listingId: row.listing_id,
      revisionNo: row.revision_no,
      revisionDigest: row.revision_digest,
      subject: { type: 'ORG_POSITION', orgPositionIds: applicantPositions },
      // 落库的是规范化对象；Grant 创建入口只接受精确 `ref@version`，必须还原后再传（否则会静默丢能力）。
      allowedCapabilities: capabilityRefsOf(storedCapabilities),
      environmentConstraints: row.environment_constraints,
      purpose: row.purpose,
      expiresAt: toIso(row.expires_at),
      idempotencyKey: `appl-grant:${input.applicationId}:${input.idempotencyKey}`,
      requestedBy: {
        userId: String(row.requested_by?.userId ?? ctx.principalId),
        displayName: row.requested_by?.displayName ?? null,
        orgPositionIds: applicantPositions,
      },
      applicationId: input.applicationId,
    };
    const created = await createGrantInTx(tx, ctx, grantInput);
    const submitted = await submitGrantInTx(tx, ctx, {
      tenantId: input.tenantId,
      grantId: created.grant.grantId,
      idempotencyKey: `appl-grant-submit:${input.applicationId}:${input.idempotencyKey}`,
      actorIsManager: true,
    });

    const updated = await tx.query(
      `UPDATE market_application SET
         status='SUBMITTED', grant_id=$3, approval_id=$4, submit_idempotency_key=$5,
         submitted_at=now(), revision=revision+1, updated_at=now()
       WHERE tenant_id=$1 AND application_id=$2 AND status='DRAFT' AND revision=$6
       RETURNING *`,
      [input.tenantId, input.applicationId, created.grant.grantId, submitted.approvalId, input.idempotencyKey, row.revision],
    );
    const next = updated.rows[0];
    if (!next) throw fail(409, 'APPLICATION_STATE_INVALID', 'application changed concurrently during submit');

    await marketAudit(tx, {
      actor: ctx.principalId,
      action: APPLICATION_AUDIT_ACTIONS.request,
      resource: `market:application:${input.applicationId}`,
      requestId: ctx.requestId ?? 'market-application',
      reason: 'APPLICATION_SUBMITTED',
      dataScope: {
        applicationId: input.applicationId, tenantId: input.tenantId,
        grantId: created.grant.grantId, approvalId: submitted.approvalId,
        payloadHash: submitted.payloadHash, capabilityDigest: next.capability_digest,
      },
    });
    await enqueueOutbox(tx, 'market_application', input.applicationId, 'market.application.submitted.v1', {
      applicationId: input.applicationId, tenantId: input.tenantId,
      grantId: created.grant.grantId, approvalId: submitted.approvalId,
      approvalKind: 'market-agent-grant', payloadHash: submitted.payloadHash,
      revisionNo: next.revision_no, revisionDigest: next.revision_digest,
      applicantDigest: next.applicant_digest, capabilityDigest: next.capability_digest,
    });

    return {
      application: mapApplication(
        next,
        await loadGrantFacts(tx, input.tenantId, created.grant.grantId),
        await loadApprovalFacts(tx, input.tenantId, submitted.approvalId),
        new Date(),
      ),
      grant: submitted.grant,
      approvalId: String(submitted.approvalId),
      payloadHash: String(submitted.payloadHash),
      idempotentReplay: false,
    };
  });
}

// ============================ 撤回 ============================

export type WithdrawApplicationInput = {
  tenantId: string;
  applicationId: string;
  reason: string;
  actorIsManager?: boolean;
};

export async function withdrawApplication(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: WithdrawApplicationInput,
): Promise<{ application: ApplicationView; idempotentReplay: boolean }> {
  if (!nonEmpty(input.reason) || input.reason.trim().length < 2) {
    throw fail(400, 'APPLICATION_FIELDS_REQUIRED', 'a withdraw reason is required', { field: 'reason' });
  }
  return withMarketTransaction(pool, async (tx) => {
    const row = (await tx.query(
      'SELECT * FROM market_application WHERE tenant_id=$1 AND application_id=$2 FOR UPDATE',
      [input.tenantId, input.applicationId],
    )).rows[0];
    if (!row) throw fail(404, 'APPLICATION_NOT_FOUND', 'application not found');
    if (!input.actorIsManager && row.requested_by?.userId !== ctx.principalId) {
      throw fail(403, 'AUTHZ_DENIED', 'only the applicant (or a mkt.grant.manage holder) can withdraw this application');
    }
    if (row.status === 'WITHDRAWN') {
      return {
        application: mapApplication(
          row,
          await loadGrantFacts(tx, input.tenantId, row.grant_id),
          await loadApprovalFacts(tx, input.tenantId, row.approval_id),
          new Date(),
        ),
        idempotentReplay: true,
      };
    }
    if (!['DRAFT', 'SUBMITTED'].includes(row.status)) {
      throw fail(409, 'APPLICATION_STATE_INVALID', `application status ${row.status} cannot be withdrawn; revoke the Grant instead`, {
        status: row.status, grantId: row.grant_id ?? null,
      });
    }

    // SUBMITTED：同一事务撤掉未激活的 Grant 与待决审批（不产生任何可用授权）。
    if (row.grant_id) {
      const grant = (await tx.query(
        'SELECT grant_id, status, revision FROM market_grant WHERE tenant_id=$1 AND grant_id=$2 FOR UPDATE',
        [input.tenantId, row.grant_id],
      )).rows[0];
      if (grant && grant.status === 'ACTIVE') {
        throw fail(409, 'APPLICATION_STATE_INVALID', 'application already produced an ACTIVE Grant; revoke the Grant instead of withdrawing', {
          status: row.status, grantId: row.grant_id,
        });
      }
      if (grant && grant.status === 'PENDING_APPROVAL') {
        const rejected = await tx.query(
          `UPDATE market_grant SET status='REJECTED', revision=revision+1, updated_at=now()
            WHERE tenant_id=$1 AND grant_id=$2 AND status='PENDING_APPROVAL' AND revision=$3
            RETURNING grant_id`,
          [input.tenantId, row.grant_id, grant.revision],
        );
        if (rejected.rows[0]) {
          await enqueueOutbox(tx, 'market_grant', row.grant_id, 'market.grant.rejected.v1', {
            grantId: row.grant_id, tenantId: input.tenantId, approvalId: row.approval_id,
            reason: 'APPLICATION_WITHDRAWN',
          });
        }
      }
      if (row.approval_id) {
        // SEC 权威写路径：只经 sec-approvals.ts 导出的进程内函数（契约 E-8；MKT 不写 approvals*）。
        // PENDING → STALE（D-02 词表）：STALE 即「不再可作为激活依据」，与 REVOKED 同效。
        try {
          await invalidateApproval(tx, ctx, { approvalId: row.approval_id, reason: 'APPLICATION_WITHDRAWN' });
        } catch (error) {
          // 审批已被决策（APPROVED/REJECTED）时不再作废；Grant 事实仍是唯一授权依据（fail-closed）。
          if ((error as any)?.code !== 'APPROVAL_NOT_PENDING') throw error;
        }
      }
    }

    const updated = await tx.query(
      `UPDATE market_application SET
         status='WITHDRAWN', withdrawn_at=now(), withdrawn_by=$3, withdraw_reason=$4,
         revision=revision+1, updated_at=now()
       WHERE tenant_id=$1 AND application_id=$2 AND status IN ('DRAFT','SUBMITTED') AND revision=$5
       RETURNING *`,
      [input.tenantId, input.applicationId, ctx.principalId, input.reason.trim(), row.revision],
    );
    const next = updated.rows[0];
    if (!next) throw fail(409, 'APPLICATION_STATE_INVALID', 'application changed concurrently during withdraw');

    await marketAudit(tx, {
      actor: ctx.principalId,
      action: APPLICATION_AUDIT_ACTIONS.request,
      resource: `market:application:${input.applicationId}`,
      requestId: ctx.requestId ?? 'market-application',
      reason: 'APPLICATION_WITHDRAWN',
      dataScope: {
        applicationId: input.applicationId, tenantId: input.tenantId,
        grantId: row.grant_id ?? null, approvalId: row.approval_id ?? null, reason: input.reason.trim(),
      },
    });
    await enqueueOutbox(tx, 'market_application', input.applicationId, 'market.application.withdrawn.v1', {
      applicationId: input.applicationId, tenantId: input.tenantId,
      grantId: row.grant_id ?? null, approvalId: row.approval_id ?? null, reason: input.reason.trim(),
    });
    return {
      application: mapApplication(
        next,
        await loadGrantFacts(tx, input.tenantId, next.grant_id),
        await loadApprovalFacts(tx, input.tenantId, next.approval_id),
        new Date(),
      ),
      idempotentReplay: false,
    };
  });
}

// ============================ 投影（幂等补偿） ============================

/**
 * 由 Grant/Approval 事实把 SUBMITTED 的 Application 推进到 APPROVED/REJECTED/EXPIRED。
 * 幂等：只对 SUBMITTED 做 CAS，重复调用返回 `{changed:false}`。
 * 调用点：Grant activate/revoke/expire 的 API 之后（同步补偿）；读路径不依赖它（effectiveStatus 实时派生）。
 */
export async function projectApplicationFromGrant(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: { tenantId: string; grantId: string; now?: Date },
): Promise<{ applicationId: string | null; status: ApplicationStatus | null; changed: boolean }> {
  return withMarketTransaction(pool, async (tx) => {
    const row = (await tx.query(
      "SELECT * FROM market_application WHERE tenant_id=$1 AND grant_id=$2 AND status='SUBMITTED' FOR UPDATE",
      [input.tenantId, input.grantId],
    )).rows[0];
    if (!row) return { applicationId: null, status: null, changed: false };
    const now = input.now ?? new Date();
    const grant = await loadGrantFacts(tx, input.tenantId, input.grantId);
    const approval = await loadApprovalFacts(tx, input.tenantId, row.approval_id);
    const target = effectiveApplicationStatus('SUBMITTED', grant, approval, now);
    if (target === 'SUBMITTED') return { applicationId: row.application_id, status: null, changed: false };
    const updated = await tx.query(
      `UPDATE market_application SET
         status=$3, decided_at=CASE WHEN $4 THEN now() ELSE decided_at END,
         revision=revision+1, updated_at=now()
       WHERE tenant_id=$1 AND application_id=$2 AND status='SUBMITTED'
       RETURNING *`,
      [input.tenantId, row.application_id, target, target === 'APPROVED'],
    );
    if (!updated.rows[0]) return { applicationId: row.application_id, status: null, changed: false };
    await marketAudit(tx, {
      actor: ctx.principalId,
      action: APPLICATION_AUDIT_ACTIONS.manage,
      resource: `market:application:${row.application_id}`,
      requestId: ctx.requestId ?? 'market-application',
      reason: 'APPLICATION_STATUS_PROJECTED',
      dataScope: { applicationId: row.application_id, tenantId: input.tenantId, grantId: input.grantId, before: 'SUBMITTED', after: target },
    });
    await enqueueOutbox(tx, 'market_application', row.application_id, 'market.application.status-changed.v1', {
      applicationId: row.application_id, tenantId: input.tenantId, grantId: input.grantId,
      before: 'SUBMITTED', after: target,
    });
    return { applicationId: row.application_id, status: target, changed: true };
  });
}

/** Subscription 创建成功后回填：APPROVED → CONVERTED（调用方事务内，避免与订阅写入分叉）。 */
export async function markApplicationConverted(
  tx: MarketTx,
  ctx: ApprovalCallerContext,
  input: { tenantId: string; applicationId: string; subscriptionId: string; grantId: string; now?: Date },
): Promise<ApplicationView> {
  const row = (await tx.query(
    'SELECT * FROM market_application WHERE tenant_id=$1 AND application_id=$2 FOR UPDATE',
    [input.tenantId, input.applicationId],
  )).rows[0];
  if (!row) throw fail(404, 'APPLICATION_NOT_FOUND', 'application not found');
  if (row.grant_id !== input.grantId) {
    throw fail(409, 'SUBSCRIPTION_GRANT_MISMATCH', 'application.grantId does not match the subscription Grant', {
      applicationGrantId: row.grant_id, grantId: input.grantId,
    });
  }
  const grant = await loadGrantFacts(tx, input.tenantId, input.grantId);
  const approval = await loadApprovalFacts(tx, input.tenantId, row.approval_id);
  const effective = effectiveApplicationStatus(row.status, grant, approval, input.now ?? new Date());
  if (effective !== 'APPROVED' && effective !== 'CONVERTED') {
    throw fail(409, 'APPLICATION_STATE_INVALID', 'only an APPROVED application can be converted into a Subscription', {
      status: row.status, effectiveStatus: effective,
    });
  }
  if (row.subscription_id && row.subscription_id !== input.subscriptionId) {
    throw fail(409, 'APPLICATION_STATE_INVALID', 'application already converted to another Subscription', {
      subscriptionId: row.subscription_id,
    });
  }
  const updated = await tx.query(
    `UPDATE market_application SET
       status='CONVERTED', subscription_id=$3, decided_at=COALESCE(decided_at, now()),
       revision=revision+1, updated_at=now()
     WHERE tenant_id=$1 AND application_id=$2 AND status IN ('SUBMITTED','APPROVED','CONVERTED')
     RETURNING *`,
    [input.tenantId, input.applicationId, input.subscriptionId],
  );
  const next = updated.rows[0] ?? row;
  if (updated.rows[0]) {
    await marketAudit(tx, {
      actor: ctx.principalId,
      action: APPLICATION_AUDIT_ACTIONS.manage,
      resource: `market:application:${input.applicationId}`,
      requestId: ctx.requestId ?? 'market-application',
      reason: 'APPLICATION_CONVERTED',
      dataScope: { applicationId: input.applicationId, tenantId: input.tenantId, grantId: input.grantId, subscriptionId: input.subscriptionId },
    });
    await enqueueOutbox(tx, 'market_application', input.applicationId, 'market.application.converted.v1', {
      applicationId: input.applicationId, tenantId: input.tenantId,
      grantId: input.grantId, subscriptionId: input.subscriptionId,
    });
  }
  return mapApplication(next, grant, approval, input.now ?? new Date());
}

// ============================ 读模型 ============================

export async function getApplication(
  db: MarketDb,
  input: { tenantId: string; applicationId: string; now?: Date },
): Promise<ApplicationView | null> {
  const row = (await db.query(
    'SELECT * FROM market_application WHERE tenant_id=$1 AND application_id=$2',
    [input.tenantId, input.applicationId],
  )).rows[0];
  if (!row) return null;
  const now = input.now ?? new Date();
  return mapApplication(
    row,
    await loadGrantFacts(db, input.tenantId, row.grant_id),
    await loadApprovalFacts(db, input.tenantId, row.approval_id),
    now,
  );
}

export async function listApplications(
  db: MarketDb,
  input: {
    tenantId: string;
    status?: string | null;
    listingId?: string | null;
    applicantOrgPositionId?: string | null;
    submittedBy?: string | null;
    cursor?: string | null;
    limit: number;
    now?: Date;
  },
): Promise<{ items: ApplicationView[]; nextCursor: string | null }> {
  if (input.status && !(APPLICATION_STATUSES as readonly string[]).includes(input.status)) {
    throw fail(400, 'APPLICATION_STATE_INVALID', `status must be one of ${APPLICATION_STATUSES.join(', ')}`);
  }
  const args: unknown[] = [input.tenantId, input.limit + 1];
  let sql = 'SELECT * FROM market_application WHERE tenant_id=$1';
  if (input.status) {
    args.push(input.status);
    sql += ` AND status=$${args.length}`;
  }
  if (input.listingId) {
    args.push(input.listingId);
    sql += ` AND listing_id=$${args.length}`;
  }
  if (input.applicantOrgPositionId) {
    args.push(input.applicantOrgPositionId);
    sql += ` AND applicant_json->'orgPositionIds' ? $${args.length}`;
  }
  if (input.submittedBy) {
    args.push(input.submittedBy);
    sql += ` AND requested_by->>'userId' = $${args.length}`;
  }
  if (input.cursor) {
    args.push(input.cursor);
    sql += ` AND application_id > $${args.length}`;
  }
  sql += ' ORDER BY application_id LIMIT $2';
  const { rows } = await db.query(sql, args);
  const page = rows.slice(0, input.limit);
  const now = input.now ?? new Date();

  const grantIds = page.map((row: any) => row.grant_id).filter(nonEmpty);
  const approvalIds = page.map((row: any) => row.approval_id).filter(nonEmpty);
  const grants = new Map<string, GrantFacts>();
  if (grantIds.length) {
    const { rows: grantRows } = await db.query(
      `SELECT grant_id, status, expires_at, capability_digest, subscription_id, approval_payload_hash
         FROM market_grant WHERE tenant_id=$1 AND grant_id = ANY($2::text[])`,
      [input.tenantId, grantIds],
    );
    for (const grant of grantRows) grants.set(String(grant.grant_id), grant as GrantFacts);
  }
  const approvals = new Map<string, ApprovalFacts>();
  if (approvalIds.length) {
    const { rows: approvalRows } = await db.query(
      'SELECT id, status FROM approvals WHERE tenant_id=$1 AND id = ANY($2::text[])',
      [input.tenantId, approvalIds],
    );
    for (const approval of approvalRows) approvals.set(String(approval.id), { status: approval.status ?? null });
  }
  return {
    items: page.map((row: any) => mapApplication(
      row,
      row.grant_id ? grants.get(String(row.grant_id)) ?? null : null,
      row.approval_id ? approvals.get(String(row.approval_id)) ?? null : null,
      now,
    )),
    nextCursor: rows.length > input.limit ? page[page.length - 1].application_id : null,
  };
}
