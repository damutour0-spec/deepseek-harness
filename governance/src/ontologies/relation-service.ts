/**
 * EAAGP-001 S5 本体关系约束（domain／range／cardinality／无环）。
 *
 * 关系只能连接同一本体内的 ACTIVE 术语；`subClassOf` / `partOf` 等层级关系禁止成环，
 * 环拒绝时返回完整路径，供 UI 直接展示。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope,
} from '../assets/identity.js';
import {
  asString, auditSuccess, bodyOf, iso, newId, queryOf, withTransaction,
} from '../slices/shared.js';
import { loadOntology } from './ontology-service.js';

export const RELATION_TYPES = Object.freeze(['hasOne', 'hasMany', 'belongsTo', 'references', 'subClassOf', 'partOf', 'relatedTo'] as const);
export const HIERARCHICAL_RELATION_TYPES = Object.freeze(['subClassOf', 'partOf'] as const);
export const CARDINALITIES = Object.freeze(['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many'] as const);

export function relationView(row: any): Record<string, unknown> {
  return {
    relationId: row.id,
    tenantId: row.tenant_id,
    ontologyId: row.ontology_id,
    sourceTermId: row.source_term_id,
    targetTermId: row.target_term_id,
    relationType: row.relation_type,
    domain: row.domain ?? null,
    range: row.range ?? null,
    cardinality: row.cardinality,
    status: row.status,
    revision: Number(row.revision ?? 1),
    createdAt: iso(row.created_at),
  };
}

async function hierarchicalPath(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  fromTermId: string,
  toTermId: string,
  ontologyId: string,
): Promise<string[] | null> {
  const rows = (await db.query(
    `SELECT source_term_id, target_term_id FROM ontology_relations
      WHERE ontology_id=$1 AND relation_type = ANY($2::text[]) AND status='ACTIVE'`,
    [ontologyId, HIERARCHICAL_RELATION_TYPES],
  )).rows;
  const adjacency = new Map<string, string[]>();
  for (const row of rows) adjacency.set(row.source_term_id, [...(adjacency.get(row.source_term_id) ?? []), row.target_term_id]);
  const stack: Array<{ id: string; path: string[] }> = [{ id: fromTermId, path: [fromTermId] }];
  const visited = new Set<string>();
  while (stack.length) {
    const current = stack.pop()!;
    if (current.id === toTermId) return current.path;
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    for (const next of adjacency.get(current.id) ?? []) stack.push({ id: next, path: [...current.path, next] });
  }
  return null;
}

/** `POST /api/v1/ontologies/:id/relations` */
export async function createRelation(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.ontologyCreateTerm, resourceType: 'ontology_relation', resourceId: ontologyId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const sourceTermId = asString(body.sourceTermId, 'ONTOLOGY_RELATION_SOURCE_REQUIRED', 'sourceTermId');
  const targetTermId = asString(body.targetTermId, 'ONTOLOGY_RELATION_TARGET_REQUIRED', 'targetTermId');
  if (sourceTermId === targetTermId) throw assetError(422, 'ONTOLOGY_RELATION_SELF', 'a relation cannot target the same term');
  const relationType = asString(body.relationType, 'ONTOLOGY_RELATION_TYPE_REQUIRED', 'relationType');
  if (!(RELATION_TYPES as readonly string[]).includes(relationType)) throw assetError(422, 'ONTOLOGY_RELATION_TYPE_INVALID', `relationType must be one of ${RELATION_TYPES.join('/')}`);
  const cardinality = typeof body.cardinality === 'string' && body.cardinality.trim() ? body.cardinality.trim() : 'many-to-many';
  if (!(CARDINALITIES as readonly string[]).includes(cardinality)) throw assetError(422, 'ONTOLOGY_RELATION_CARDINALITY_INVALID', `cardinality must be one of ${CARDINALITIES.join('/')}`);
  const source = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [sourceTermId])).rows[0];
  const target = (await pool.query('SELECT * FROM ontology_terms WHERE id=$1', [targetTermId])).rows[0];
  if (!source || !target) throw assetError(422, 'ONTOLOGY_RELATION_TERM_NOT_FOUND', 'source and target terms must exist');
  if (source.ontology_id !== asset.id || target.ontology_id !== asset.id) throw assetError(422, 'ONTOLOGY_RELATION_TERM_INVALID', 'relation terms must belong to this ontology');
  if (source.status !== 'ACTIVE' || target.status !== 'ACTIVE') throw assetError(422, 'ONTOLOGY_RELATION_TERM_DEPRECATED', 'relations require ACTIVE terms');
  const domain = body.domain === undefined ? null : asString(body.domain, 'ONTOLOGY_RELATION_DOMAIN_INVALID', 'domain', { max: 400 });
  const range = body.range === undefined ? null : asString(body.range, 'ONTOLOGY_RELATION_RANGE_INVALID', 'range', { max: 400 });
  if (domain && domain !== source.stable_uri) throw assetError(422, 'ONTOLOGY_RELATION_DOMAIN_MISMATCH', 'domain must equal the source term stable URI', { expected: source.stable_uri, actual: domain });
  if (range && range !== target.stable_uri) throw assetError(422, 'ONTOLOGY_RELATION_RANGE_MISMATCH', 'range must equal the target term stable URI', { expected: target.stable_uri, actual: range });
  if ((HIERARCHICAL_RELATION_TYPES as readonly string[]).includes(relationType)) {
    const cycle = await hierarchicalPath(pool, targetTermId, sourceTermId, asset.id);
    if (cycle) throw assetError(409, 'ONTOLOGY_RELATION_CYCLE', 'the relation would form a hierarchy cycle', { cyclePath: [sourceTermId, ...cycle] , relationType });
  }
  return withTransaction(pool, async (client) => {
    const inserted = (await client.query(
      `INSERT INTO ontology_relations
         (id, tenant_id, ontology_id, source_term_id, target_term_id, relation_type, domain, range, cardinality, status, revision, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ACTIVE',1,$10)
       ON CONFLICT (source_term_id, target_term_id, relation_type) DO NOTHING
       RETURNING *`,
      [newId('orel_'), asset.tenant_id, asset.id, sourceTermId, targetTermId, relationType, domain, range, cardinality, req?.auth?.userId ?? 'dev'],
    )).rows[0];
    if (!inserted) {
      const existing = (await client.query(
        'SELECT * FROM ontology_relations WHERE source_term_id=$1 AND target_term_id=$2 AND relation_type=$3',
        [sourceTermId, targetTermId, relationType],
      )).rows[0];
      return { ...relationView(existing), idempotentReplay: true };
    }
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.ontologyCreateTerm,
      resourceType: 'ontology_relation',
      resourceId: inserted.id,
      reasonCode: 'ONTOLOGY_RELATION_CREATED',
      payload: { ontologyId: asset.id, sourceTermId, targetTermId, relationType, cardinality },
    });
    return relationView(inserted);
  });
}

/** `GET /api/v1/ontologies/:id/relations` */
export async function listRelations(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology_relation', resourceId: ontologyId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const rows = (await pool.query('SELECT * FROM ontology_relations WHERE ontology_id=$1 ORDER BY created_at', [asset.id])).rows;
  return { items: rows.map(relationView), total: rows.length };
}
