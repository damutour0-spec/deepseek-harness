/**
 * EAAGP-001 S5 术语映射状态机与追加评审。
 *
 * 规则：
 *   - 新建 mapping 永远 PENDING；只有 `ast.ontology.reviewmapping` 能推进为 REVIEWED／REJECTED；
 *   - 评审事件追加不覆盖，绑定 mappingRevision 做乐观锁（并发评审 409）；
 *   - 未 REVIEWED 的 mapping 不允许作为生产 hard 依赖（`assertMappingReviewed`）；
 *   - 自动候选只在 candidate-service 中形成建议，绝不自动创建 REVIEWED mapping。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, principalIdOf, requireHumanActor,
} from '../assets/identity.js';
import {
  asString, auditSuccess, bodyOf, iso, newId, queryOf, withTransaction,
} from '../slices/shared.js';
import { loadOntology, ontologyVisibleTo } from './ontology-service.js';

export const MAPPING_RELATION_TYPES = Object.freeze(['exactMatch', 'closeMatch', 'broadMatch', 'narrowMatch', 'relatedMatch'] as const);

export function mappingView(row: any): Record<string, unknown> {
  return {
    mappingId: row.id,
    tenantId: row.tenant_id,
    ontologyId: row.ontology_id,
    sourceTermId: row.source_term_id,
    targetTermId: row.target_term_id,
    relationType: row.relation_type,
    reviewStatus: row.review_status,
    mappingRevision: Number(row.mapping_revision ?? 1),
    inputDigest: row.input_digest,
    evidence: row.evidence ?? [],
    required: row.required,
    candidate: row.candidate,
    hardReferenceAllowed: row.review_status === 'REVIEWED',
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
    reviewedBy: row.reviewed_by ?? null,
    reviewedAt: iso(row.reviewed_at),
  };
}

function reviewView(row: any): Record<string, unknown> {
  return {
    reviewId: row.id,
    mappingId: row.mapping_id,
    mappingRevision: Number(row.mapping_revision),
    decision: row.decision,
    reviewerId: row.reviewer_id,
    reasonCode: row.reason_code ?? null,
    inputDigest: row.input_digest,
    createdAt: iso(row.created_at),
  };
}

/** `POST /api/v1/ontologies/:id/mappings` */
export async function createMapping(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.ontologyReviewMapping, resourceType: 'ontology_mapping', resourceId: ontologyId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const sourceTermId = asString(body.sourceTermId, 'ONTOLOGY_MAPPING_SOURCE_REQUIRED', 'sourceTermId');
  const targetTermId = asString(body.targetTermId, 'ONTOLOGY_MAPPING_TARGET_REQUIRED', 'targetTermId');
  if (sourceTermId === targetTermId) throw assetError(422, 'ONTOLOGY_MAPPING_SELF', 'a mapping cannot target the same term');
  const relationType = typeof body.relationType === 'string' && body.relationType.trim() ? body.relationType.trim() : 'exactMatch';
  if (!(MAPPING_RELATION_TYPES as readonly string[]).includes(relationType)) throw assetError(422, 'ONTOLOGY_MAPPING_RELATION_INVALID', `relationType must be one of ${MAPPING_RELATION_TYPES.join('/')}`);
  const source = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [sourceTermId])).rows[0];
  const target = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [targetTermId])).rows[0];
  if (!source || !target) throw assetError(422, 'ONTOLOGY_MAPPING_TERM_NOT_FOUND', 'source and target terms must exist');
  if (source.ontology_id !== asset.id) throw assetError(422, 'ONTOLOGY_MAPPING_SOURCE_INVALID', 'source term must belong to this ontology');
  const targetAsset = (await pool.query('SELECT tenant_id FROM asset_definition WHERE id=$1', [target.ontology_id])).rows[0];
  if (!targetAsset) throw assetError(422, 'ONTOLOGY_MAPPING_TARGET_INVALID', 'target ontology not found');
  if (targetAsset.tenant_id !== asset.tenant_id) {
    const visible = await ontologyVisibleTo(pool, { ontologyId: target.ontology_id, scope, principalId: principalIdOf(req) });
    if (!visible) throw assetError(403, 'ONTOLOGY_MAPPING_TARGET_SHARE_REQUIRED', 'cross-tenant mapping target requires a valid ShareGrant');
  }
  const evidence = Array.isArray(body.evidence) ? body.evidence : [];
  const required = Boolean(body.required);
  const inputDigest = digestContent({ sourceTermId, targetTermId, relationType, evidence, required });
  return withTransaction(pool, async (client) => {
    const existing = (await client.query(
      'SELECT * FROM ontology_mappings WHERE source_term_id=$1 AND target_term_id=$2 AND relation_type=$3',
      [sourceTermId, targetTermId, relationType],
    )).rows[0];
    if (existing) throw assetError(409, 'ONTOLOGY_MAPPING_EXISTS', 'a mapping for this term pair already exists', { mappingId: existing.id, reviewStatus: existing.review_status });
    const inserted = (await client.query(
      `INSERT INTO ontology_mappings
         (id, tenant_id, ontology_id, source_term_id, target_term_id, relation_type, review_status,
          mapping_revision, input_digest, evidence, required, candidate, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,'PENDING',1,$7,$8::jsonb,$9,false,$10) RETURNING *`,
      [newId('omap_'), asset.tenant_id, asset.id, sourceTermId, targetTermId, relationType, inputDigest, JSON.stringify(evidence), required, req?.auth?.userId ?? 'dev'],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.ontologyReviewMapping,
      resourceType: 'ontology_mapping',
      resourceId: inserted.id,
      reasonCode: 'ONTOLOGY_MAPPING_CREATED',
      payload: { mappingId: inserted.id, sourceTermId, targetTermId, relationType, inputDigest },
    });
    return mappingView(inserted);
  });
}

/** `POST /api/v1/ontology-mappings/:mappingId/reviews` */
export async function reviewMapping(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const mappingId = String(req.params.mappingId);
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.ontologyReviewMapping, resourceType: 'ontology_mapping', resourceId: mappingId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const mapping = (await pool.query('SELECT * FROM ontology_mappings WHERE id=$1', [mappingId])).rows[0];
  if (!mapping) throw assetError(404, 'ONTOLOGY_MAPPING_NOT_FOUND', 'ontology mapping not found');
  const { asset } = await loadOntology(pool, mapping.ontology_id, scope, ctx);
  const decision = asString(body.decision, 'ONTOLOGY_MAPPING_DECISION_REQUIRED', 'decision').toUpperCase();
  if (!['REVIEWED', 'REJECTED'].includes(decision)) throw assetError(422, 'ONTOLOGY_MAPPING_DECISION_INVALID', 'decision must be REVIEWED or REJECTED');
  const mappingRevision = Number(body.mappingRevision ?? mapping.mapping_revision);
  if (!Number.isInteger(mappingRevision) || mappingRevision < 1) throw assetError(400, 'ONTOLOGY_MAPPING_REVISION_REQUIRED', 'mappingRevision is required');
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const current = (await client.query('SELECT * FROM ontology_mappings WHERE id=$1 FOR UPDATE', [mappingId])).rows[0];
    if (Number(current.mapping_revision) !== mappingRevision) {
      throw assetError(409, 'ONTOLOGY_MAPPING_REVISION_CONFLICT', 'the mapping changed while reviewing; reload and retry', { currentRevision: Number(current.mapping_revision), requestedRevision: mappingRevision });
    }
    if (current.review_status === decision) {
      const previous = (await client.query('SELECT * FROM ontology_mapping_reviews WHERE mapping_id=$1 ORDER BY created_at DESC LIMIT 1', [mappingId])).rows[0];
      return { ...mappingView(current), review: previous ? reviewView(previous) : null, idempotentReplay: true };
    }
    const review = (await client.query(
      `INSERT INTO ontology_mapping_reviews (id, mapping_id, mapping_revision, decision, reviewer_id, reason_code, input_digest)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [newId('orev_'), mappingId, current.mapping_revision, decision, actor, typeof body.reasonCode === 'string' ? body.reasonCode.slice(0, 100) : null, current.input_digest],
    )).rows[0];
    const updated = (await client.query(
      `UPDATE ontology_mappings
          SET review_status=$2, mapping_revision=mapping_revision+1, reviewed_by=$3, reviewed_at=now()
        WHERE id=$1 AND mapping_revision=$4 RETURNING *`,
      [mappingId, decision, actor, current.mapping_revision],
    )).rows[0];
    if (!updated) throw assetError(409, 'ONTOLOGY_MAPPING_REVISION_CONFLICT', 'the mapping changed while reviewing; reload and retry');
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.ontologyReviewMapping,
      resourceType: 'ontology_mapping',
      resourceId: mappingId,
      reasonCode: decision === 'REVIEWED' ? 'ONTOLOGY_MAPPING_APPROVED' : 'ONTOLOGY_MAPPING_REJECTED',
      payload: { mappingId, decision, mappingRevision: Number(current.mapping_revision), inputDigest: current.input_digest, reasonCode: review.reason_code },
    });
    return { ...mappingView(updated), review: reviewView(review) };
  });
}

/** `GET /api/v1/ontologies/:id/mappings` */
export async function listMappings(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const ontologyId = String(req.params.id);
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology_mapping', resourceId: ontologyId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const args: unknown[] = [asset.id];
  let where = 'ontology_id=$1';
  if (typeof query.reviewStatus === 'string' && query.reviewStatus.trim()) {
    const status = query.reviewStatus.trim().toUpperCase();
    if (!['PENDING', 'REVIEWED', 'REJECTED'].includes(status)) throw assetError(400, 'ONTOLOGY_MAPPING_STATUS_INVALID', 'reviewStatus must be PENDING/REVIEWED/REJECTED');
    args.push(status);
    where += ` AND review_status=$${args.length}`;
  }
  const rows = (await pool.query(`SELECT * FROM ontology_mappings WHERE ${where} ORDER BY created_at`, args)).rows;
  return { items: rows.map(mappingView), total: rows.length };
}

/** `GET /api/v1/ontology-mappings/:mappingId` */
export async function getMapping(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const mappingId = String(req.params.mappingId);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology_mapping', resourceId: mappingId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const row = (await pool.query('SELECT * FROM ontology_mappings WHERE id=$1', [mappingId])).rows[0];
  if (!row) throw assetError(404, 'ONTOLOGY_MAPPING_NOT_FOUND', 'ontology mapping not found');
  await loadOntology(pool, row.ontology_id, scope, ctx);
  const reviews = (await pool.query('SELECT * FROM ontology_mapping_reviews WHERE mapping_id=$1 ORDER BY created_at', [mappingId])).rows;
  return { ...mappingView(row), reviews: reviews.map(reviewView) };
}

/** 生产 hard 依赖门禁：只有 REVIEWED mapping 才允许。 */
export async function assertMappingReviewed(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  mappingId: string,
): Promise<any> {
  const row = (await db.query('SELECT * FROM ontology_mappings WHERE id=$1', [mappingId])).rows[0];
  if (!row) throw assetError(404, 'ONTOLOGY_MAPPING_NOT_FOUND', 'ontology mapping not found');
  if (row.review_status !== 'REVIEWED') {
    throw assetError(409, 'ONTOLOGY_MAPPING_NOT_REVIEWED', `mapping ${mappingId} is ${row.review_status}; hard dependencies require REVIEWED`, { mappingId, reviewStatus: row.review_status });
  }
  return row;
}

/** `POST /api/v1/ontology-mappings/:mappingId/hard-reference-check`：供下游硬依赖前置校验。 */
export async function checkHardReference(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const mappingId = String(req.params.mappingId);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.ontologyReviewMapping, resourceType: 'ontology_mapping', resourceId: mappingId };
  const body = bodyOf(req);
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const row = (await pool.query('SELECT * FROM ontology_mappings WHERE id=$1', [mappingId])).rows[0];
  if (!row) throw assetError(404, 'ONTOLOGY_MAPPING_NOT_FOUND', 'ontology mapping not found');
  await loadOntology(pool, row.ontology_id, scope, ctx);
  const approved = await assertMappingReviewed(pool, mappingId);
  return { mappingId, hardReferenceAllowed: true, reviewStatus: approved.review_status, inputDigest: approved.input_digest };
}
