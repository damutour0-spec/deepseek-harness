/**
 * EAAGP-001 S8 Candidate CRUD 与门禁状态机。
 *
 * 数据契约（data-contracts.schema.json $defs.candidate）是状态词表唯一权威：
 *   COLLECTED / SANITIZATION_PENDING / GENERALIZATION_PENDING / REVIEW_PENDING /
 *   REGRESSION_PENDING / APPROVED / HANDED_OFF / REJECTED / BLOCKED / EXPIRED。
 *
 * 来源无权、撤权或 digest 变化 → BLOCKED；其余转换由 transformation/review/evidence/handoff
 * 服务推进。Candidate 不等于 Draft，更不等于已发布资产。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assertActionGrant, assetDenialError, assetError, assetTenantScope, requireHumanActor,
} from '../assets/identity.js';
import {
  asObject, auditSuccess, bodyOf, iso, newId, parseLimit, queryOf, withTransaction,
} from '../slices/shared.js';
import {
  reverifyCandidateSource, resolveTaskRunSource, sourceTenantVisible, sourceVerificationView,
} from './source-verification.js';

export const CANDIDATE_STATUSES = Object.freeze([
  'COLLECTED', 'SANITIZATION_PENDING', 'GENERALIZATION_PENDING', 'REVIEW_PENDING',
  'REGRESSION_PENDING', 'APPROVED', 'HANDED_OFF', 'REJECTED', 'BLOCKED', 'EXPIRED',
] as const);
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

export interface CandidateGates {
  sanitized: boolean;
  generalized: boolean;
  reviewed: boolean;
  regressed: boolean;
  sourceAuthorized: boolean;
}

export const EMPTY_GATES: CandidateGates = Object.freeze({
  sanitized: false, generalized: false, reviewed: false, regressed: false, sourceAuthorized: true,
} as CandidateGates);

export function normalizeGates(raw: unknown): CandidateGates {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  return {
    sanitized: value.sanitized === true,
    generalized: value.generalized === true,
    reviewed: value.reviewed === true,
    regressed: value.regressed === true,
    sourceAuthorized: value.sourceAuthorized !== false,
  };
}

export function gateSummary(gates: CandidateGates): { gatesComplete: boolean; missingGates: string[] } {
  const missing = (['sanitized', 'generalized', 'reviewed', 'regressed', 'sourceAuthorized'] as const).filter((key) => !gates[key]);
  return { gatesComplete: missing.length === 0, missingGates: missing };
}

export function candidateView(row: any, extras: Record<string, unknown> = {}): Record<string, unknown> {
  const gates = normalizeGates(row.gates);
  const summary = gateSummary(gates);
  return {
    candidateId: row.id,
    tenantId: row.tenant_id,
    sourceTaskRunId: row.source_task_run_id,
    sourceDigest: row.source_digest,
    candidateKind: row.candidate_kind,
    candidateRevision: Number(row.candidate_revision ?? 1),
    status: row.status,
    gates,
    gatesComplete: summary.gatesComplete,
    missingGates: summary.missingGates,
    sourceAuthority: row.source_authority,
    sourceVerification: row.source_verification ?? {},
    sourceContentDigest: row.source_content_digest ?? null,
    sanitizedContent: row.sanitized_content ?? null,
    generalizedContent: row.generalized_content ?? null,
    blockedReason: row.blocked_reason ?? null,
    legacySource: Boolean(row.legacy_source),
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    ...extras,
  };
}

export async function loadOwnedCandidate(
  pool: Pool,
  candidateId: string,
  scope: string[] | null,
  ctx: AssetRouteContext,
): Promise<any> {
  const row = (await pool.query('SELECT * FROM asset_candidates WHERE id=$1', [candidateId])).rows[0];
  if (!row) throw assetDenialError(404, 'CANDIDATE_NOT_FOUND', 'candidate not found', ctx, scope?.[0] ?? 'unknown');
  if (!sourceTenantVisible(scope, row.tenant_id)) throw assetDenialError(404, 'CANDIDATE_NOT_FOUND', 'candidate not found', ctx, row.tenant_id);
  return row;
}

export async function blockCandidate(db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }, candidateId: string, reasonCode: string): Promise<void> {
  await db.query(
    `UPDATE asset_candidates
        SET status='BLOCKED', blocked_reason=$2,
            gates = jsonb_set(gates, '{sourceAuthorized}', 'false'::jsonb),
            candidate_revision=candidate_revision+1, updated_at=now()
      WHERE id=$1 AND status <> 'HANDED_OFF'`,
    [candidateId, reasonCode],
  );
}

/** 每次变更前刷新来源门禁；来源失效时 BLOCKED 并拒绝。 */
export async function requireSourceGate(
  pool: Pool,
  candidate: any,
  scope: string[] | null,
  ctx: AssetRouteContext,
  req?: any,
): Promise<{ source: any; verification: Record<string, unknown> }> {
  if (candidate.status === 'HANDED_OFF') return { source: null, verification: candidate.source_verification ?? {} };
  if (req) assertActionGrant(req, ASSET_ACTIONS.sourceTaskRead);
  const check = await reverifyCandidateSource(pool, candidate, scope);
  if (!check.authorized) {
    await blockCandidate(pool, candidate.id, check.reasonCode ?? 'SOURCE_UNAUTHORIZED');
    throw assetError(409, 'CANDIDATE_SOURCE_REVOKED', `candidate source is no longer authorized: ${check.reasonCode}`, {
      candidateId: candidate.id, reasonCode: check.reasonCode, status: 'BLOCKED',
    });
  }
  return { source: check.source, verification: check.verification ?? {} };
}

/** `POST /api/v1/candidates` */
export async function createCandidate(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const sourceTaskRunId = typeof body.sourceTaskRunId === 'string' && body.sourceTaskRunId.trim() ? body.sourceTaskRunId.trim() : null;
  if (!sourceTaskRunId) throw assetError(422, 'CANDIDATE_SOURCE_REQUIRED', 'sourceTaskRunId is required');
  const candidateKind = typeof body.candidateKind === 'string' && body.candidateKind.trim() ? body.candidateKind.trim() : 'skill';
  if (!/^[a-z][a-z0-9_-]{1,31}$/.test(candidateKind)) throw assetError(422, 'CANDIDATE_KIND_INVALID', 'candidateKind must be a lower-case kind');
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.candidateCreate, resourceType: 'asset_candidate' };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  assertActionGrant(req, ASSET_ACTIONS.sourceTaskRead);
  const source = await resolveTaskRunSource(pool, sourceTaskRunId);
  if (!sourceTenantVisible(scope, source.tenantId)) throw assetError(403, 'CANDIDATE_SOURCE_FORBIDDEN', 'the caller cannot read this TaskRun source');
  const sourceSnapshot = asObject(body.sourceSnapshot ?? {}, 'CANDIDATE_SOURCE_SNAPSHOT_INVALID', 'sourceSnapshot');
  const sourceContentDigest = Object.keys(sourceSnapshot).length ? digestContent(sourceSnapshot) : null;
  const verification = sourceVerificationView(source);
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const inserted = (await client.query(
      `INSERT INTO asset_candidates
         (id, tenant_id, source_task_run_id, source_digest, candidate_kind, candidate_revision, status, gates,
          source_authority, source_verification, source_snapshot, source_content_digest, legacy_source, created_by)
       VALUES ($1,$2,$3,$4,$5,1,'SANITIZATION_PENDING',$6::jsonb,'TASK_RUN_CHAIN',$7::jsonb,$8::jsonb,$9,false,$10)
       ON CONFLICT (tenant_id, source_task_run_id, source_digest, candidate_kind) DO NOTHING
       RETURNING *`,
      [newId('cand_'), source.tenantId, source.taskRunId, source.sourceDigest, candidateKind,
        JSON.stringify({ ...EMPTY_GATES }), JSON.stringify(verification), JSON.stringify(sourceSnapshot), sourceContentDigest, actor],
    )).rows[0];
    if (!inserted) {
      const existing = (await client.query(
        `SELECT * FROM asset_candidates WHERE tenant_id=$1 AND source_task_run_id=$2 AND source_digest=$3 AND candidate_kind=$4`,
        [source.tenantId, source.taskRunId, source.sourceDigest, candidateKind],
      )).rows[0];
      return { ...candidateView(existing), idempotentReplay: true };
    }
    await auditSuccess(client, req, {
      tenantId: source.tenantId,
      action: ASSET_ACTIONS.candidateCreate,
      resourceType: 'asset_candidate',
      resourceId: inserted.id,
      reasonCode: 'CANDIDATE_CREATED',
      payload: { candidateId: inserted.id, sourceTaskRunId: source.taskRunId, sourceDigest: source.sourceDigest, candidateKind, sourceContentDigest },
    });
    return candidateView(inserted);
  });
}

async function candidateChildren(pool: Pool, candidateId: string): Promise<Record<string, unknown>> {
  const transformations = (await pool.query('SELECT * FROM candidate_transformations WHERE candidate_id=$1 ORDER BY created_at', [candidateId])).rows;
  const reviews = (await pool.query('SELECT * FROM candidate_reviews WHERE candidate_id=$1 ORDER BY created_at', [candidateId])).rows;
  const evidence = (await pool.query('SELECT * FROM candidate_regression_evidence WHERE candidate_id=$1 ORDER BY created_at', [candidateId])).rows;
  const handoffs = (await pool.query('SELECT * FROM candidate_handoffs WHERE candidate_id=$1 ORDER BY created_at', [candidateId])).rows;
  return {
    transformations: transformations.map((row) => ({
      transformationId: row.id, transformationType: row.transformation_type, rules: row.rules,
      inputDigest: row.input_digest, outputDigest: row.output_digest, output: row.output,
      redactedPaths: row.redacted_paths, createdBy: row.created_by, createdAt: iso(row.created_at),
    })),
    reviews: reviews.map((row) => ({
      reviewId: row.id, candidateRevision: Number(row.candidate_revision), decision: row.decision,
      comments: row.comments ?? null, reviewerId: row.reviewer_id, inputDigest: row.input_digest, createdAt: iso(row.created_at),
    })),
    regressionEvidence: evidence.map((row) => ({
      evidenceId: row.id, environmentLevel: row.environment_level, evidenceDigest: row.evidence_digest,
      testResults: row.test_results, externalSystemCalled: row.external_system_called, modelInvoked: row.model_invoked,
      createdBy: row.created_by, createdAt: iso(row.created_at),
    })),
    handoffs: handoffs.map((row) => ({
      handoffId: row.id, candidateRevision: Number(row.candidate_revision), assetDraftId: row.asset_draft_id,
      handoffDigest: row.handoff_digest, sourceDigest: row.source_digest, createdBy: row.created_by, createdAt: iso(row.created_at),
    })),
  };
}

/** `GET /api/v1/candidates/:id`：读取时刷新来源门禁；原文内容永不返回。 */
export async function getCandidate(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'asset_candidate', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  let candidate = await loadOwnedCandidate(pool, String(req.params.id), scope, ctx);
  if (candidate.status !== 'HANDED_OFF') {
    const check = await reverifyCandidateSource(pool, candidate, scope);
    if (!check.authorized) {
      await blockCandidate(pool, candidate.id, check.reasonCode ?? 'SOURCE_UNAUTHORIZED');
      candidate = (await pool.query('SELECT * FROM asset_candidates WHERE id=$1', [candidate.id])).rows[0];
    }
  }
  const children = await candidateChildren(pool, candidate.id);
  return candidateView(candidate, {
    ...children,
    sourceVerificationCurrent: candidate.source_verification ?? {},
    rawSourceReturned: false,
    productionReleased: false,
  });
}

/** `GET /api/v1/candidates` */
export async function listCandidates(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetList, resourceType: 'asset_candidate' };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  if (scope !== null && !scope.length) return { items: [], nextCursor: null };
  const args: unknown[] = [];
  const where: string[] = [];
  if (scope !== null) { args.push(scope); where.push(`tenant_id = ANY($${args.length}::text[])`); }
  if (typeof query.status === 'string' && query.status.trim()) {
    const status = query.status.trim().toUpperCase();
    if (!(CANDIDATE_STATUSES as readonly string[]).includes(status)) throw assetError(400, 'CANDIDATE_STATUS_INVALID', 'unknown candidate status');
    args.push(status); where.push(`status=$${args.length}`);
  }
  const limit = parseLimit(query.limit, 50, 200) + 1;
  args.push(limit);
  const rows = (await pool.query(`SELECT * FROM asset_candidates ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT $${args.length}`, args)).rows;
  return {
    items: rows.slice(0, limit - 1).map((row) => candidateView(row)),
    nextCursor: rows.length > limit - 1 ? String(rows[limit - 2]?.id ?? '') : null,
  };
}

/** `POST /api/v1/candidates/:id/reverify`：显式重新校验来源。 */
export async function reverifyCandidate(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.candidateCreate, resourceType: 'asset_candidate', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, bodyOf(req).tenantId, ctx);
  const candidate = await loadOwnedCandidate(pool, String(req.params.id), scope, ctx);
  const check = await reverifyCandidateSource(pool, candidate, scope);
  if (!check.authorized) {
    await blockCandidate(pool, candidate.id, check.reasonCode ?? 'SOURCE_UNAUTHORIZED');
    return { ...candidateView((await pool.query('SELECT * FROM asset_candidates WHERE id=$1', [candidate.id])).rows[0]), sourceAuthorized: false, reasonCode: check.reasonCode };
  }
  const refreshed = (await pool.query(
    `UPDATE asset_candidates SET source_verification=$2::jsonb, updated_at=now() WHERE id=$1 RETURNING *`,
    [candidate.id, JSON.stringify(check.verification ?? {})],
  )).rows[0];
  return { ...candidateView(refreshed), sourceAuthorized: true, reasonCode: null };
}
