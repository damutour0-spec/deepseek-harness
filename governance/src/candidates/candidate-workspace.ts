/**
 * EAAGP-001 S8 Candidate Studio 只读工作区视图。
 *
 * 汇总门禁、转换证据、评审时间线、回归环境等级和交接结果；不提供直接发布或写 Skill 的入口。
 */
import type { Pool } from 'pg';
import { ASSET_ACTIONS, AssetRouteContext, assetTenantScope } from '../assets/identity.js';
import { queryOf } from '../slices/shared.js';
import { candidateView, loadOwnedCandidate } from './candidate-service.js';

export async function getCandidateWorkspace(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'asset_candidate', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const candidate = await loadOwnedCandidate(pool, String(req.params.id), scope, ctx);
  const transformations = (await pool.query('SELECT id, transformation_type, input_digest, output_digest, redacted_paths, created_at FROM candidate_transformations WHERE candidate_id=$1 ORDER BY created_at', [candidate.id])).rows;
  const reviews = (await pool.query('SELECT id, candidate_revision, decision, reviewer_id, created_at FROM candidate_reviews WHERE candidate_id=$1 ORDER BY created_at', [candidate.id])).rows;
  const evidence = (await pool.query('SELECT id, environment_level, evidence_digest, external_system_called, model_invoked, created_at FROM candidate_regression_evidence WHERE candidate_id=$1 ORDER BY created_at', [candidate.id])).rows;
  const handoff = (await pool.query('SELECT * FROM candidate_handoffs WHERE candidate_id=$1 ORDER BY created_at DESC LIMIT 1', [candidate.id])).rows[0];
  return {
    ...candidateView(candidate),
    timeline: [
      ...transformations.map((row) => ({ type: 'TRANSFORMATION', at: row.created_at, detail: { transformationId: row.id, transformationType: row.transformation_type, outputDigest: row.output_digest, redactedPaths: row.redacted_paths } })),
      ...reviews.map((row) => ({ type: 'REVIEW', at: row.created_at, detail: { reviewId: row.id, candidateRevision: Number(row.candidate_revision), decision: row.decision, reviewerId: row.reviewer_id } })),
      ...evidence.map((row) => ({ type: 'REGRESSION_EVIDENCE', at: row.created_at, detail: { evidenceId: row.id, environmentLevel: row.environment_level, externalSystemCalled: row.external_system_called, modelInvoked: row.model_invoked } })),
      ...(handoff ? [{ type: 'HANDOFF', at: handoff.created_at, detail: { assetDraftId: handoff.asset_draft_id, handoffDigest: handoff.handoff_digest } }] : []),
    ].sort((left, right) => new Date(String(left.at)).getTime() - new Date(String(right.at)).getTime()),
    environmentLevels: evidence.map((row) => row.environment_level),
    legacyFlywheelEquivalent: false,
    studioWriteRevision: Number(candidate.candidate_revision),
    handoff: handoff ? { assetDraftId: handoff.asset_draft_id, handoffDigest: handoff.handoff_digest, candidateRevision: Number(handoff.candidate_revision) } : null,
  };
}
