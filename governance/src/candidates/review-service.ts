/**
 * EAAGP-001 S8 评审历史（append-only）与并发控制。
 *
 * 规则（adr-contract-drafts.md D-AST-07 决策 2/3）：
 *   - 评审绑定 candidateRevision；旧 revision 提交 409，不覆盖历史；
 *   - 未脱敏／未通用化不得评审；来源无权时 BLOCKED；
 *   - 评审只追加记录，不修改既有 review。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, requireHumanActor,
} from '../assets/identity.js';
import {
  auditSuccess, bodyOf, iso, newId, withTransaction,
} from '../slices/shared.js';
import { candidateView, loadOwnedCandidate, requireSourceGate } from './candidate-service.js';

export function reviewView(row: any): Record<string, unknown> {
  return {
    reviewId: row.id,
    candidateId: row.candidate_id,
    candidateRevision: Number(row.candidate_revision),
    decision: row.decision,
    comments: row.comments ?? null,
    reviewerId: row.reviewer_id,
    inputDigest: row.input_digest,
    createdAt: iso(row.created_at),
  };
}

/** `POST /api/v1/candidates/:id/review` */
export async function reviewCandidate(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.candidateReview, resourceType: 'asset_candidate', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const candidate = await loadOwnedCandidate(pool, String(req.params.id), scope, ctx);
  if (candidate.status === 'HANDED_OFF') throw assetError(409, 'CANDIDATE_HANDED_OFF', 'a handed-off candidate is immutable');
  if (candidate.status === 'BLOCKED') throw assetError(409, 'CANDIDATE_BLOCKED', 'a blocked candidate cannot be reviewed');
  await requireSourceGate(pool, candidate, scope, ctx, req);
  const gates = candidate.gates ?? {};
  const missing: string[] = [];
  if (gates.sanitized !== true) missing.push('sanitized');
  if (gates.generalized !== true) missing.push('generalized');
  if (missing.length) throw assetError(400, 'CANDIDATE_GATE_INCOMPLETE', `review requires ${missing.join(',')}`, { missingGates: missing, gates });
  const decision = String(body.decision ?? '').trim().toUpperCase();
  if (!['APPROVE', 'REJECT'].includes(decision)) throw assetError(422, 'CANDIDATE_REVIEW_DECISION_INVALID', 'decision must be APPROVE or REJECT');
  const candidateRevision = Number(body.candidateRevision ?? candidate.candidate_revision);
  if (!Number.isInteger(candidateRevision) || candidateRevision < 1) throw assetError(400, 'CANDIDATE_REVISION_REQUIRED', 'candidateRevision is required');
  if (candidateRevision !== Number(candidate.candidate_revision)) {
    throw assetError(409, 'CANDIDATE_REVISION_CONFLICT', 'the candidate changed; reload before reviewing', { currentRevision: Number(candidate.candidate_revision), requestedRevision: candidateRevision });
  }
  const comments = typeof body.comments === 'string' ? body.comments.slice(0, 2000) : null;
  const actor = req?.auth?.userId ?? 'dev';
  const inputDigest = (await pool.query(
    'SELECT output_digest FROM candidate_transformations WHERE candidate_id=$1 ORDER BY created_at DESC LIMIT 1',
    [candidate.id],
  )).rows[0]?.output_digest ?? String(candidate.source_digest);
  return withTransaction(pool, async (client) => {
    const current = (await client.query('SELECT * FROM asset_candidates WHERE id=$1 FOR UPDATE', [candidate.id])).rows[0];
    if (Number(current.candidate_revision) !== candidateRevision) {
      throw assetError(409, 'CANDIDATE_REVISION_CONFLICT', 'the candidate changed; reload before reviewing', { currentRevision: Number(current.candidate_revision), requestedRevision: candidateRevision });
    }
    const review = (await client.query(
      `INSERT INTO candidate_reviews (id, candidate_id, candidate_revision, decision, comments, reviewer_id, input_digest)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [newId('crev_'), candidate.id, candidateRevision, decision, comments, actor, inputDigest],
    )).rows[0];
    const nextGates = { ...(current.gates ?? {}), reviewed: decision === 'APPROVE' };
    const nextStatus = decision === 'APPROVE' ? 'REGRESSION_PENDING' : 'REJECTED';
    const nextRevision = Number(current.candidate_revision) + 1;
    const updated = (await client.query(
      `UPDATE asset_candidates SET gates=$2::jsonb, status=$3, candidate_revision=$4, updated_at=now()
        WHERE id=$1 RETURNING *`,
      [candidate.id, JSON.stringify(nextGates), nextStatus, nextRevision],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: current.tenant_id,
      action: ASSET_ACTIONS.candidateReview,
      resourceType: 'asset_candidate',
      resourceId: candidate.id,
      reasonCode: decision === 'APPROVE' ? 'CANDIDATE_REVIEW_APPROVED' : 'CANDIDATE_REVIEW_REJECTED',
      payload: { candidateId: candidate.id, decision, candidateRevision, inputDigest, comments },
    });
    return { ...candidateView(updated), review: reviewView(review) };
  });
}

/** `GET /api/v1/candidates/:id/reviews` */
export async function listReviews(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'asset_candidate', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, (req.query ?? {}).tenantId, ctx);
  const candidate = await loadOwnedCandidate(pool, String(req.params.id), scope, ctx);
  const rows = (await pool.query('SELECT * FROM candidate_reviews WHERE candidate_id=$1 ORDER BY created_at', [candidate.id])).rows;
  return { items: rows.map(reviewView), total: rows.length };
}
