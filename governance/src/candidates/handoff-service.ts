/**
 * EAAGP-001 S8 交接到普通 AssetDraft（Handoff）。
 *
 * 规则（adr-contract-drafts.md D-AST-07 决策 5）：
 *   - 必须同时满足 sourceAuthorized／sanitized／generalized／reviewed／regressed 五个门禁；
 *   - 只创建普通 AssetDraft，不创建 AssetVersion／Release，不设置 productionReleased；
 *   - 重复 Handoff 返回同一 assetDraftId（绑定 candidateRevision 幂等）；
 *   - 来源撤权立即生效：BLOCKED 且拒绝 Handoff。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope, requestIdOf, requireHumanActor,
} from '../assets/identity.js';
import {
  auditSuccess, bodyOf, iso, newId, withTransaction,
} from '../slices/shared.js';
import {
  candidateView, gateSummary, loadOwnedCandidate, normalizeGates, requireSourceGate,
} from './candidate-service.js';

export function handoffView(row: any): Record<string, unknown> {
  return {
    handoffId: row.id,
    candidateId: row.candidate_id,
    candidateRevision: Number(row.candidate_revision),
    assetDraftId: row.asset_draft_id,
    handoffDigest: row.handoff_digest,
    sourceDigest: row.source_digest,
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
  };
}

/** `POST /api/v1/candidates/:id/handoff` */
export async function handoffCandidate(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.candidateHandoff, resourceType: 'asset_candidate', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const candidate = await loadOwnedCandidate(pool, String(req.params.id), scope, ctx);
  if (candidate.status === 'HANDED_OFF') {
    const existing = (await pool.query('SELECT * FROM candidate_handoffs WHERE candidate_id=$1 ORDER BY created_at DESC LIMIT 1', [candidate.id])).rows[0];
    if (existing) {
      return {
        ...handoffView(existing),
        ...candidateView(candidate),
        reusedExistingResult: true,
        productionReleased: false,
        frozenVersionCreated: false,
        requestId: requestIdOf(req),
      };
    }
  }
  if (candidate.status === 'BLOCKED') throw assetError(409, 'CANDIDATE_BLOCKED', 'a blocked candidate cannot be handed off', { blockedReason: candidate.blocked_reason });
  if (candidate.status === 'REJECTED') throw assetError(409, 'CANDIDATE_REJECTED', 'a rejected candidate cannot be handed off');
  const sourceGate = await requireSourceGate(pool, candidate, scope, ctx, req);
  const gates = normalizeGates(candidate.gates);
  const summary = gateSummary(gates);
  if (!summary.gatesComplete) {
    throw assetError(400, 'CANDIDATE_GATE_INCOMPLETE', `handoff requires ${summary.missingGates.join(',')}`, {
      gates, missingGates: summary.missingGates, requiredGates: ['sourceAuthorized', 'sanitized', 'generalized', 'reviewed', 'regressed'],
    });
  }
  if (candidate.status !== 'APPROVED') throw assetError(409, 'CANDIDATE_NOT_APPROVED', `candidate status ${candidate.status} cannot be handed off`);
  if (body.candidateRevision !== undefined && Number(body.candidateRevision) !== Number(candidate.candidate_revision)) {
    throw assetError(409, 'CANDIDATE_REVISION_CONFLICT', 'the candidate changed; reload before handoff', { currentRevision: Number(candidate.candidate_revision), requestedRevision: body.candidateRevision });
  }
  const content = candidate.generalized_content ?? candidate.sanitized_content;
  if (!content || typeof content !== 'object' || !Object.keys(content).length) throw assetError(422, 'CANDIDATE_CONTENT_REQUIRED', 'candidate has no sanitized/generalized content to hand off');
  const assetId = typeof body.assetId === 'string' && body.assetId.trim() ? body.assetId.trim() : null;
  if (!assetId) throw assetError(422, 'CANDIDATE_HANDOFF_ASSET_REQUIRED', 'assetId is required');
  const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [assetId])).rows[0];
  if (!asset) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'target asset not found', ctx, candidate.tenant_id);
  if (asset.tenant_id !== candidate.tenant_id) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'target asset not found', ctx, asset.tenant_id);
  const contentDigest = digestContent(content);
  const handoffDigest = digestContent({
    candidateId: candidate.id,
    candidateRevision: Number(candidate.candidate_revision),
    assetId,
    contentDigest,
    sourceDigest: candidate.source_digest,
  });
  const draftId = typeof body.draftId === 'string' && body.draftId.trim() ? body.draftId.trim() : `draft.${candidate.id}.${Number(candidate.candidate_revision)}`;
  const actor = req?.auth?.userId ?? 'dev';
  const latestEvidence = (await pool.query(
    'SELECT environment_level FROM candidate_regression_evidence WHERE candidate_id=$1 ORDER BY created_at DESC LIMIT 1',
    [candidate.id],
  )).rows[0];
  const evidenceLevel = latestEvidence?.environment_level ?? 'E0';
  return withTransaction(pool, async (client) => {
    const current = (await client.query('SELECT * FROM asset_candidates WHERE id=$1 FOR UPDATE', [candidate.id])).rows[0];
    const existingHandoff = (await client.query('SELECT * FROM candidate_handoffs WHERE candidate_id=$1 ORDER BY created_at DESC LIMIT 1', [candidate.id])).rows[0];
    if (existingHandoff) {
      return {
        ...candidateView(current),
        ...handoffView(existingHandoff),
        reusedExistingResult: true,
        productionReleased: false,
        frozenVersionCreated: false,
        requestId: requestIdOf(req),
      };
    }
    const draft = (await client.query(
      `INSERT INTO asset_drafts (id, asset_id, base_version_id, content, revision, updated_by)
       VALUES ($1,$2,$3,$4::jsonb,1,$5)
       ON CONFLICT (id) DO NOTHING
       RETURNING *`,
      [draftId, assetId, typeof body.baseVersionId === 'string' ? body.baseVersionId : null, JSON.stringify({
        schema: content,
        deps: [],
        acl: {},
        source: {
          candidateId: candidate.id,
          candidateRevision: Number(candidate.candidate_revision),
          sourceTaskRunId: candidate.source_task_run_id,
          sourceDigest: candidate.source_digest,
          handoffDigest,
          contentDigest,
          evidenceLevel,
          frozen: false,
        },
      }), actor],
    )).rows[0] ?? (await client.query('SELECT * FROM asset_drafts WHERE id=$1', [draftId])).rows[0];
    if (!draft || draft.asset_id !== assetId) throw assetError(409, 'CANDIDATE_HANDOFF_DRAFT_CONFLICT', 'draftId already exists for another asset');
    const handoff = (await client.query(
      `INSERT INTO candidate_handoffs (id, candidate_id, candidate_revision, asset_draft_id, handoff_digest, source_digest, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (candidate_id, candidate_revision) DO NOTHING
       RETURNING *`,
      [newId('chof_'), candidate.id, Number(current.candidate_revision), draft.id, handoffDigest, candidate.source_digest, actor],
    )).rows[0];
    if (!handoff) {
      const winner = (await client.query('SELECT * FROM candidate_handoffs WHERE candidate_id=$1 AND candidate_revision=$2', [candidate.id, Number(current.candidate_revision)])).rows[0];
      return {
        ...candidateView(current),
        ...handoffView(winner),
        reusedExistingResult: true,
        productionReleased: false,
        frozenVersionCreated: false,
        requestId: requestIdOf(req),
      };
    }
    const updated = (await client.query(
      `UPDATE asset_candidates SET status='HANDED_OFF', candidate_revision=candidate_revision+1, updated_at=now()
        WHERE id=$1 RETURNING *`,
      [candidate.id],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: candidate.tenant_id,
      action: ASSET_ACTIONS.candidateHandoff,
      resourceType: 'asset_candidate',
      resourceId: candidate.id,
      reasonCode: 'CANDIDATE_HANDED_OFF',
      payload: {
        candidateId: candidate.id, assetDraftId: draft.id, candidateRevision: Number(current.candidate_revision),
        handoffDigest, sourceDigest: candidate.source_digest, contentDigest,
        sourceVerification: sourceGate.verification, frozenVersionCreated: false, productionReleased: false,
      },
    });
    return {
      ...candidateView(updated),
      ...handoffView(handoff),
      assetDraft: draft,
      reusedExistingResult: false,
      productionReleased: false,
      frozenVersionCreated: false,
      requestId: requestIdOf(req),
      sourceVerification: sourceGate.verification,
      status: 'HANDED_OFF',
    };
  });
}
