/**
 * EAAGP-001 S5 本体术语精确版本与生命周期。
 *
 * URI 策略（adr-contract-drafts.md D-AST-03 决策 5）：
 *   - stableUri 在同一本体跨版本不变；versionUri = `${stableUri}:${version}` 全局唯一；
 *   - deprecated 必须有 replacedByTermId，且同本体、非自身、未废弃、无环；
 *   - 废弃不删除历史映射，响应带 replacementSuggested 与受影响映射数量。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope,
} from '../assets/identity.js';
import {
  asString, auditSuccess, bodyOf, iso, newId, queryOf, withTransaction,
} from '../slices/shared.js';
import { loadOntology } from './ontology-service.js';

export const TERM_STABLE_URI_PATTERN = /^urn:[a-z0-9][a-z0-9:._-]*$/;

export function normalizeTermVersion(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw assetError(422, 'ONTOLOGY_TERM_VERSION_REQUIRED', 'version is required');
  const value = raw.trim();
  if (!/^v?\d+\.\d+(?:\.\d+)?$/.test(value)) throw assetError(422, 'ONTOLOGY_TERM_VERSION_INVALID', 'version must look like v1.0');
  return value.startsWith('v') ? value : `v${value}`;
}

export function termView(row: any): Record<string, unknown> {
  return {
    termId: row.id,
    tenantId: row.tenant_id,
    ontologyId: row.ontology_id,
    stableUri: row.stable_uri,
    version: row.version,
    versionUri: row.version_uri,
    termVersionId: row.version_uri,
    label: row.label,
    description: row.description ?? null,
    dataType: row.data_type ?? null,
    status: row.status,
    replacedByTermId: row.replaced_by_term_id ?? null,
    replacementSuggested: row.status === 'DEPRECATED',
    revision: Number(row.revision ?? 1),
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** `POST /api/v1/ontologies/:id/terms` */
export async function createTerm(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.ontologyCreateTerm, resourceType: 'ontology_term', resourceId: ontologyId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const stableUri = asString(body.uri ?? body.stableUri, 'ONTOLOGY_TERM_URI_REQUIRED', 'uri', { max: 400 });
  if (!TERM_STABLE_URI_PATTERN.test(stableUri)) throw assetError(422, 'ONTOLOGY_TERM_URI_INVALID', 'uri must be a lower-case urn such as urn:ontology-a:term-a1');
  const version = normalizeTermVersion(body.version);
  const versionUri = `${stableUri}:${version}`;
  const label = asString(body.label ?? body.name, 'ONTOLOGY_TERM_LABEL_REQUIRED', 'label', { max: 200 });
  const description = typeof body.description === 'string' ? body.description.slice(0, 1000) : null;
  const dataType = typeof body.dataType === 'string' && body.dataType.trim() ? body.dataType.trim().slice(0, 100) : null;
  return withTransaction(pool, async (client) => {
    const existing = (await client.query(
      'SELECT id, version_uri FROM ontology_terms WHERE ontology_id=$1 AND stable_uri=$2 AND version=$3',
      [asset.id, stableUri, version],
    )).rows[0];
    if (existing) throw assetError(409, 'ONTOLOGY_TERM_EXISTS', `term ${versionUri} already exists`, { termId: existing.id, versionUri });
    const duplicateUri = (await client.query('SELECT id FROM ontology_terms WHERE version_uri=$1', [versionUri])).rows[0];
    if (duplicateUri) throw assetError(409, 'ONTOLOGY_TERM_VERSION_URI_EXISTS', `version URI ${versionUri} already exists`, { termId: duplicateUri.id, versionUri });
    const inserted = (await client.query(
      `INSERT INTO ontology_terms
         (id, tenant_id, ontology_id, stable_uri, version, version_uri, label, description, data_type, status, revision, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ACTIVE',1,$10) RETURNING *`,
      [newId('oterm_'), asset.tenant_id, asset.id, stableUri, version, versionUri, label, description, dataType, req?.auth?.userId ?? 'dev'],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.ontologyCreateTerm,
      resourceType: 'ontology_term',
      resourceId: inserted.id,
      reasonCode: 'ONTOLOGY_TERM_CREATED',
      payload: { ontologyId: asset.id, termVersionId: versionUri, stableUri, version },
    });
    return termView(inserted);
  });
}

/** `GET /api/v1/ontologies/:id/terms` */
export async function listTerms(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const ontologyId = String(req.params.id);
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology_term', resourceId: ontologyId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const args: unknown[] = [asset.id];
  let where = 'ontology_id=$1';
  if (typeof query.status === 'string' && query.status.trim()) {
    const status = query.status.trim().toUpperCase();
    if (!['ACTIVE', 'DEPRECATED'].includes(status)) throw assetError(400, 'ONTOLOGY_TERM_STATUS_INVALID', 'status must be ACTIVE or DEPRECATED');
    args.push(status);
    where += ` AND status=$${args.length}`;
  }
  const rows = (await pool.query(`SELECT * FROM ontology_terms WHERE ${where} ORDER BY stable_uri, version`, args)).rows;
  return { items: rows.map(termView), total: rows.length };
}

/** `GET /api/v1/ontology-terms/:termId` */
export async function getTerm(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const termId = String(req.params.termId);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology_term', resourceId: termId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const row = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [termId])).rows[0];
  if (!row) throw assetError(404, 'ONTOLOGY_TERM_NOT_FOUND', 'ontology term not found');
  await loadOntology(pool, row.ontology_id, scope, ctx);
  const mappings = (await pool.query(
    `SELECT count(*)::int AS n FROM ontology_mappings WHERE source_term_id=$1 OR target_term_id=$1`,
    [termId],
  )).rows[0];
  return { ...termView(row), affectedMappingCount: Number(mappings?.n ?? 0) };
}

/** 沿 replacedBy 链前进，命中 termId 即成环。 */
async function replacementWouldCycle(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  termId: string,
  replacementId: string,
): Promise<boolean> {
  const seen = new Set<string>();
  let cursor: string | null = replacementId;
  for (let step = 0; cursor && step < 64; step += 1) {
    if (cursor === termId) return true;
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    const next: any = (await db.query('SELECT replaced_by_term_id FROM ontology_terms WHERE id=$1', [cursor])).rows[0];
    cursor = typeof next?.replaced_by_term_id === 'string' ? next.replaced_by_term_id : null;
  }
  return false;
}

/** `POST /api/v1/ontology-terms/:termId/deprecate` */
export async function deprecateTerm(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const termId = String(req.params.termId);
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.ontologyDeprecateTerm, resourceType: 'ontology_term', resourceId: termId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const row = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [termId])).rows[0];
  if (!row) throw assetError(404, 'ONTOLOGY_TERM_NOT_FOUND', 'ontology term not found');
  await loadOntology(pool, row.ontology_id, scope, ctx);
  if (row.status === 'DEPRECATED') {
    const requested = typeof body.replacedByTermId === 'string' ? body.replacedByTermId : null;
    if (requested && requested !== row.replaced_by_term_id) throw assetError(409, 'ONTOLOGY_TERM_DEPRECATION_CONFLICT', 'the term is already deprecated with a different replacement');
    return { ...termView(row), idempotentReplay: true };
  }
  const replacementId = asString(body.replacedByTermId ?? body.replacedBy, 'ONTOLOGY_TERM_REPLACEMENT_REQUIRED', 'replacedByTermId');
  if (replacementId === termId) throw assetError(422, 'ONTOLOGY_TERM_REPLACEMENT_SELF', 'a term cannot replace itself');
  const replacement = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [replacementId])).rows[0];
  if (!replacement) throw assetError(422, 'ONTOLOGY_TERM_REPLACEMENT_NOT_FOUND', `replacement term ${replacementId} not found`);
  if (replacement.ontology_id !== row.ontology_id) throw assetError(422, 'ONTOLOGY_TERM_REPLACEMENT_INVALID', 'replacement term must belong to the same ontology');
  if (replacement.status === 'DEPRECATED') throw assetError(422, 'ONTOLOGY_TERM_REPLACEMENT_DEPRECATED', 'replacement term is already deprecated');
  if (await replacementWouldCycle(pool, termId, replacementId)) throw assetError(409, 'ONTOLOGY_TERM_REPLACEMENT_CYCLE', 'the replacement chain would form a cycle', { termId, replacedByTermId: replacementId });
  return withTransaction(pool, async (client) => {
    const updated = (await client.query(
      `UPDATE ontology_terms
          SET status='DEPRECATED', replaced_by_term_id=$2, revision=revision+1, updated_at=now()
        WHERE id=$1 AND status='ACTIVE' RETURNING *`,
      [termId, replacementId],
    )).rows[0];
    if (!updated) {
      const current = (await client.query('SELECT * FROM ontology_terms WHERE id=$1', [termId])).rows[0];
      return { ...termView(current), idempotentReplay: true };
    }
    const affected = (await client.query(
      'SELECT count(*)::int AS n FROM ontology_mappings WHERE source_term_id=$1 OR target_term_id=$1',
      [termId],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: row.tenant_id,
      action: ASSET_ACTIONS.ontologyDeprecateTerm,
      resourceType: 'ontology_term',
      resourceId: termId,
      reasonCode: 'ONTOLOGY_TERM_DEPRECATED',
      payload: { termId, replacedByTermId: replacementId, affectedMappingCount: Number(affected?.n ?? 0), reason: typeof body.reason === 'string' ? body.reason.slice(0, 500) : null },
    });
    return {
      ...termView(updated),
      affectedMappingCount: Number(affected?.n ?? 0),
      replacementSuggested: true,
      replacementTermVersionId: replacement.version_uri,
    };
  });
}

/** 供 S4 字段绑定解析精确术语版本：接受 versionUri（termVersionId）或内部 termId。 */
export async function resolveTermVersion(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  ref: string,
): Promise<any | null> {
  const rows = (await db.query(
    'SELECT * FROM ontology_terms WHERE version_uri=$1 OR id=$1 ORDER BY created_at DESC LIMIT 1',
    [ref],
  )).rows;
  return rows[0] ?? null;
}
