/**
 * EAAGP-001 S5 自动候选建议（弱引用）。
 *
 * 自动匹配只形成 `ontology_candidate_suggestions`，不创建任何 mapping，更不会成为生产
 * hard 依赖；人工采纳时也只创建 PENDING mapping，仍必须走 review。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope,
} from '../assets/identity.js';
import {
  asString, auditSuccess, bodyOf, iso, newId, queryOf, withTransaction,
} from '../slices/shared.js';
import { loadOntology } from './ontology-service.js';
import { createMapping } from './mapping-service.js';

export const CANDIDATE_SOURCES = Object.freeze(['knowledge-document', 'schema-field', 'manual'] as const);

export function candidateSuggestionView(row: any): Record<string, unknown> {
  return {
    suggestionId: row.id,
    tenantId: row.tenant_id,
    ontologyId: row.ontology_id,
    termId: row.term_id,
    sourceRef: row.source_ref,
    confidence: row.confidence === null || row.confidence === undefined ? null : Number(row.confidence),
    evidence: row.evidence ?? [],
    status: row.status,
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
    reviewedBy: row.reviewed_by ?? null,
    reviewedAt: iso(row.reviewed_at),
    automatic: true,
    createsMappingAutomatically: false,
  };
}

/** `POST /api/v1/ontologies/:id/candidate-suggestions` */
export async function createCandidateSuggestion(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.ontologyCreateTerm, resourceType: 'ontology_candidate_suggestion', resourceId: ontologyId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const termId = asString(body.termId, 'ONTOLOGY_CANDIDATE_TERM_REQUIRED', 'termId');
  const term = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [termId])).rows[0];
  if (!term || term.ontology_id !== asset.id) throw assetError(422, 'ONTOLOGY_CANDIDATE_TERM_INVALID', 'term must belong to this ontology');
  const sourceRef = asString(body.sourceRef, 'ONTOLOGY_CANDIDATE_SOURCE_REQUIRED', 'sourceRef', { max: 500 });
  if (body.sourceType !== undefined && !(CANDIDATE_SOURCES as readonly string[]).includes(String(body.sourceType))) {
    throw assetError(422, 'ONTOLOGY_CANDIDATE_SOURCE_INVALID', `sourceType must be one of ${CANDIDATE_SOURCES.join('/')}`);
  }
  const confidence = body.confidence === undefined || body.confidence === null ? null : Number(body.confidence);
  if (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
    throw assetError(422, 'ONTOLOGY_CANDIDATE_CONFIDENCE_INVALID', 'confidence must be between 0 and 1');
  }
  const evidence = Array.isArray(body.evidence) ? body.evidence : [];
  return withTransaction(pool, async (client) => {
    const inserted = (await client.query(
      `INSERT INTO ontology_candidate_suggestions
         (id, tenant_id, ontology_id, term_id, source_ref, confidence, evidence, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'SUGGESTED',$8)
       ON CONFLICT (ontology_id, term_id, source_ref) DO NOTHING
       RETURNING *`,
      [newId('osug_'), asset.tenant_id, asset.id, termId, sourceRef, confidence, JSON.stringify(evidence), req?.auth?.userId ?? 'dev'],
    )).rows[0];
    if (!inserted) {
      const existing = (await client.query(
        'SELECT * FROM ontology_candidate_suggestions WHERE ontology_id=$1 AND term_id=$2 AND source_ref=$3',
        [asset.id, termId, sourceRef],
      )).rows[0];
      return { ...candidateSuggestionView(existing), idempotentReplay: true };
    }
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.ontologyCreateTerm,
      resourceType: 'ontology_candidate_suggestion',
      resourceId: inserted.id,
      reasonCode: 'ONTOLOGY_CANDIDATE_SUGGESTED',
      payload: { ontologyId: asset.id, termId, sourceRef, confidence, automatic: true },
    });
    return candidateSuggestionView(inserted);
  });
}

/** `GET /api/v1/ontologies/:id/candidate-suggestions` */
export async function listCandidateSuggestions(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology_candidate_suggestion', resourceId: ontologyId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const rows = (await pool.query('SELECT * FROM ontology_candidate_suggestions WHERE ontology_id=$1 ORDER BY created_at DESC', [asset.id])).rows;
  return { items: rows.map(candidateSuggestionView), total: rows.length };
}

/**
 * `POST /api/v1/ontology-candidate-suggestions/:id/accept`
 * 人工采纳：创建 PENDING mapping（仍不可作为 hard 依赖），并把建议标记 ACCEPTED。
 */
export async function acceptCandidateSuggestion(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const suggestionId = String(req.params.id);
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.ontologyReviewMapping, resourceType: 'ontology_candidate_suggestion', resourceId: suggestionId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const suggestion = (await pool.query('SELECT * FROM ontology_candidate_suggestions WHERE id=$1', [suggestionId])).rows[0];
  if (!suggestion) throw assetError(404, 'ONTOLOGY_CANDIDATE_NOT_FOUND', 'candidate suggestion not found');
  const { asset } = await loadOntology(pool, suggestion.ontology_id, scope, ctx);
  if (suggestion.status === 'ACCEPTED') {
    return { ...candidateSuggestionView(suggestion), idempotentReplay: true };
  }
  if (suggestion.status !== 'SUGGESTED') throw assetError(409, 'ONTOLOGY_CANDIDATE_NOT_OPEN', 'only SUGGESTED candidates can be accepted');
  const targetTermId = asString(body.targetTermId, 'ONTOLOGY_CANDIDATE_TARGET_REQUIRED', 'targetTermId');
  const target = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [targetTermId])).rows[0];
  if (!target) throw assetError(422, 'ONTOLOGY_CANDIDATE_TARGET_INVALID', 'target term not found');
  const relationType = typeof body.relationType === 'string' && body.relationType.trim() ? body.relationType.trim() : 'relatedMatch';
  const fakeReq = {
    ...req,
    params: { id: asset.id },
    body: { sourceTermId: suggestion.term_id, targetTermId, relationType, evidence: [{ suggestionId, sourceRef: suggestion.source_ref }], required: false, tenantId: body.tenantId },
  };
  const mapping = await createMapping(pool, fakeReq);
  const updated = (await pool.query(
    `UPDATE ontology_candidate_suggestions SET status='ACCEPTED', reviewed_by=$2, reviewed_at=now()
      WHERE id=$1 AND status='SUGGESTED' RETURNING *`,
    [suggestionId, req?.auth?.userId ?? 'dev'],
  )).rows[0] ?? suggestion;
  await auditSuccess(pool, req, {
    tenantId: asset.tenant_id,
    action: ASSET_ACTIONS.ontologyReviewMapping,
    resourceType: 'ontology_candidate_suggestion',
    resourceId: suggestionId,
    reasonCode: 'ONTOLOGY_CANDIDATE_ACCEPTED',
    payload: { suggestionId, mappingId: mapping.mappingId, reviewStatus: 'PENDING' },
  });
  return {
    ...candidateSuggestionView(updated),
    mapping,
    mappingReviewStatus: mapping.reviewStatus,
    hardReferenceAllowed: false,
    automaticMappingCreated: false,
  };
}
