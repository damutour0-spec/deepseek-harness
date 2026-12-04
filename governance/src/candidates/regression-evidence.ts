/**
 * EAAGP-001 S8 回归证据（RegressionEvidence）。
 *
 * 规则：
 *   - evidence 必须有 sha256 digest、环境等级（E0/E1/E2）与实际外部调用事实；
 *   - E0 固定夹具必须 externalSystemCalled=false、modelInvoked=false，不得冒充实机；
 *   - 只有 reviewed=true 才能附加证据；附加后状态 APPROVED（仍只是 Draft 前置，不是发布）。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assertActionGrant, assetError, assetTenantScope, requireHumanActor,
} from '../assets/identity.js';
import {
  asHash, auditSuccess, bodyOf, iso, newId, withTransaction,
} from '../slices/shared.js';
import { candidateView, loadOwnedCandidate, requireSourceGate } from './candidate-service.js';

export const EVIDENCE_LEVELS = Object.freeze(['E0', 'E1', 'E2'] as const);

export function evidenceView(row: any): Record<string, unknown> {
  return {
    evidenceId: row.id,
    candidateId: row.candidate_id,
    environmentLevel: row.environment_level,
    evidenceDigest: row.evidence_digest,
    testResults: row.test_results ?? [],
    externalSystemCalled: row.external_system_called,
    modelInvoked: row.model_invoked,
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
    evidenceLabel: row.environment_level === 'E0' ? 'E0_FIXED_FIXTURE' : row.environment_level === 'E1' ? 'E1_SIMULATED_ENVIRONMENT' : 'E2_REAL_SYSTEM',
  };
}

/** `POST /api/v1/candidates/:id/regression-evidence` */
export async function attachRegressionEvidence(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.candidateAttachEvidence, resourceType: 'asset_candidate', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  assertActionGrant(req, ASSET_ACTIONS.candidateAttachEvidence);
  const candidate = await loadOwnedCandidate(pool, String(req.params.id), scope, ctx);
  if (candidate.status === 'HANDED_OFF') throw assetError(409, 'CANDIDATE_HANDED_OFF', 'a handed-off candidate is immutable');
  if (candidate.status === 'REJECTED') throw assetError(409, 'CANDIDATE_REJECTED', 'a rejected candidate cannot attach regression evidence');
  if (candidate.status === 'BLOCKED') throw assetError(409, 'CANDIDATE_BLOCKED', 'a blocked candidate cannot attach regression evidence');
  await requireSourceGate(pool, candidate, scope, ctx, req);
  if ((candidate.gates ?? {}).reviewed !== true) throw assetError(409, 'CANDIDATE_REVIEW_REQUIRED', 'regression evidence requires an approved review');
  const environmentLevel = String(body.environmentLevel ?? '').trim().toUpperCase();
  if (!(EVIDENCE_LEVELS as readonly string[]).includes(environmentLevel)) throw assetError(422, 'CANDIDATE_EVIDENCE_LEVEL_INVALID', 'environmentLevel must be E0/E1/E2');
  const evidenceDigest = asHash(body.evidenceDigest, 'CANDIDATE_EVIDENCE_DIGEST_INVALID', 'evidenceDigest');
  const testResults = Array.isArray(body.testResults) ? body.testResults.slice(0, 500) : [];
  const externalSystemCalled = body.externalSystemCalled === true;
  const modelInvoked = body.modelInvoked === true;
  if (environmentLevel === 'E0' && (externalSystemCalled || modelInvoked)) {
    throw assetError(422, 'EVIDENCE_LABEL_CONFLICT', 'E0 fixture evidence must record externalSystemCalled=false and modelInvoked=false');
  }
  if (environmentLevel === 'E2' && !externalSystemCalled) {
    throw assetError(422, 'EVIDENCE_LABEL_CONFLICT', 'E2 evidence must record a real external system call');
  }
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const existing = (await client.query(
      'SELECT * FROM candidate_regression_evidence WHERE candidate_id=$1 AND evidence_digest=$2',
      [candidate.id, evidenceDigest],
    )).rows[0];
    if (existing) return { ...candidateView(candidate), evidence: evidenceView(existing), idempotentReplay: true };
    const evidence = (await client.query(
      `INSERT INTO candidate_regression_evidence
         (id, candidate_id, environment_level, evidence_digest, test_results, external_system_called, model_invoked, created_by)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8) RETURNING *`,
      [newId('cev_'), candidate.id, environmentLevel, evidenceDigest, JSON.stringify(testResults), externalSystemCalled, modelInvoked, actor],
    )).rows[0];
    const nextGates = { ...(candidate.gates ?? {}), regressed: true };
    const nextRevision = Number(candidate.candidate_revision) + 1;
    const updated = (await client.query(
      `UPDATE asset_candidates SET gates=$2::jsonb, status='APPROVED', candidate_revision=$3, updated_at=now()
        WHERE id=$1 RETURNING *`,
      [candidate.id, JSON.stringify(nextGates), nextRevision],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: candidate.tenant_id,
      action: ASSET_ACTIONS.candidateAttachEvidence,
      resourceType: 'asset_candidate',
      resourceId: candidate.id,
      reasonCode: 'CANDIDATE_REGRESSION_PASSED',
      payload: { candidateId: candidate.id, environmentLevel, evidenceDigest, externalSystemCalled, modelInvoked, candidateRevision: nextRevision },
    });
    return { ...candidateView(updated), evidence: evidenceView(evidence) };
  });
}
