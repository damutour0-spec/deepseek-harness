/**
 * EAAGP-001 S5 本体（Ontology）定义与 URI 命名空间。
 *
 * 复用 `asset_definition`（kind=ontology）作为资产身份，`ontology_details` 只承载命名空间／
 * 版本标签／状态。术语精确版本在 term-service，关系在 relation-service，import 闭包在
 * import-closure，映射评审在 mapping-service。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, actorOf,
} from '../assets/identity.js';
import { assetView } from '../assets/access.js';
import {
  asString, auditSuccess, bodyOf, iso, ownedAsset, queryOf, withTransaction,
} from '../slices/shared.js';

export const ONTOLOGY_NAMESPACE_PATTERN = /^urn:[a-z0-9][a-z0-9:._-]*$/;

export function ontologyView(details: any, extras: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ontologyId: details.asset_id,
    tenantId: details.tenant_id,
    name: details.name,
    namespace: details.namespace,
    version: details.version,
    status: details.status,
    revision: Number(details.revision ?? 1),
    createdBy: details.created_by ?? null,
    createdAt: iso(details.created_at),
    updatedAt: iso(details.updated_at),
    ...extras,
  };
}

/** 本体读取/写入的归属校验：必须是 ontology kind 且属于调用者租户 scope。 */
export async function loadOntology(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  ontologyId: string,
  scope: string[] | null,
  ctx: AssetRouteContext,
): Promise<{ asset: any; details: any }> {
  const asset = await ownedAsset(db, ontologyId, scope, ctx, ['ontology']);
  const details = (await db.query('SELECT * FROM ontology_details WHERE asset_id=$1', [ontologyId])).rows[0];
  if (!details) throw assetError(404, 'ONTOLOGY_DETAILS_NOT_FOUND', `ontology ${ontologyId} has no governance details`, { ontologyId });
  return { asset, details };
}

/** 跨租户引用（import / mapping target）可见性：同租户，或该本体任一版本存在有效 ShareGrant。 */
export async function ontologyVisibleTo(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  input: { ontologyId: string; scope: string[] | null; principalId: string },
): Promise<boolean> {
  const row = (await db.query(
    `SELECT ad.tenant_id FROM asset_definition ad WHERE ad.id=$1`,
    [input.ontologyId],
  )).rows[0];
  if (!row) return false;
  if (input.scope === null || input.scope.includes(row.tenant_id)) return true;
  if (!input.scope.length) return false;
  const granted = (await db.query(
    `SELECT 1 FROM share_grant sg JOIN asset_version av ON av.id=sg.version_id
      WHERE av.asset_id=$1 AND sg.revoked_at IS NULL AND sg.expires_at > now()
        AND sg.actions ? 'ast.version.read'
        AND (sg.grantee_tenant_id = ANY($2::text[]) OR sg.grantee_subject_id=$3)
      LIMIT 1`,
    [input.ontologyId, input.scope, input.principalId],
  )).rows[0];
  return Boolean(granted);
}

/** `POST /api/v1/ontologies` */
export async function createOntology(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.definitionCreate, resourceType: 'ontology', resourceId: typeof body.id === 'string' ? body.id : undefined };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const id = asString(body.id, 'ONTOLOGY_ID_REQUIRED', 'id', { max: 128 });
  const name = asString(body.name, 'ONTOLOGY_NAME_REQUIRED', 'name', { max: 200 });
  const namespace = asString(body.namespace ?? id, 'ONTOLOGY_NAMESPACE_REQUIRED', 'namespace', { max: 128 });
  if (!ONTOLOGY_NAMESPACE_PATTERN.test(namespace)) throw assetError(422, 'ONTOLOGY_NAMESPACE_INVALID', 'namespace must be a lower-case urn such as urn:ontology-a');
  const version = typeof body.version === 'string' && body.version.trim() ? body.version.trim() : 'v1.0';
  if (!/^v?\d+\.\d+(?:\.\d+)?$/.test(version)) throw assetError(422, 'ONTOLOGY_VERSION_INVALID', 'version must look like v1.0');
  const tenantId = scope === null ? (typeof body.tenantId === 'string' && body.tenantId.trim() ? body.tenantId.trim() : 'default') : scope[0];
  if (scope !== null && !scope.length) throw assetError(403, 'TENANT_MEMBERSHIP_REQUIRED', 'the caller has no tenant membership');
  const actor = actorOf(req);
  return withTransaction(pool, async (client) => {
    const existing = (await client.query('SELECT id, kind FROM asset_definition WHERE id=$1', [id])).rows[0];
    if (existing) throw assetError(409, 'ONTOLOGY_ALREADY_EXISTS', `asset ${id} already exists`, { assetId: id, kind: existing.kind });
    const asset = (await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license, revision)
       VALUES ($1,'Ontology',$2,$3,$4,'active','ontology','[]','{}',NULL,1) RETURNING *`,
      [id, name, actor.actorId, tenantId],
    )).rows[0];
    const details = (await client.query(
      `INSERT INTO ontology_details (asset_id, tenant_id, name, namespace, version, status, revision, created_by)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',1,$6) RETURNING *`,
      [id, tenantId, name, namespace, version, actor.actorId],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId,
      action: ASSET_ACTIONS.definitionCreate,
      resourceType: 'ontology',
      resourceId: id,
      reasonCode: 'ONTOLOGY_CREATED',
      payload: { ontologyId: id, namespace, version },
    });
    return ontologyView(details, { asset: assetView(asset, { accessSource: 'OWNER' }) });
  });
}

/** `GET /api/v1/ontologies/:id` */
export async function getOntology(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const { asset, details } = await loadOntology(pool, String(req.params.id), scope, ctx);
  const counts = (await pool.query(
    `SELECT
       (SELECT count(*)::int FROM ontology_terms WHERE ontology_id=$1) AS term_count,
       (SELECT count(*)::int FROM ontology_relations WHERE ontology_id=$1) AS relation_count,
       (SELECT count(*)::int FROM ontology_imports WHERE ontology_id=$1) AS import_count,
       (SELECT count(*)::int FROM ontology_mappings WHERE ontology_id=$1 AND review_status='REVIEWED') AS reviewed_mapping_count`,
    [asset.id],
  )).rows[0];
  return ontologyView(details, {
    asset: assetView(asset, { accessSource: 'OWNER' }),
    counts: {
      terms: Number(counts?.term_count ?? 0),
      relations: Number(counts?.relation_count ?? 0),
      imports: Number(counts?.import_count ?? 0),
      reviewedMappings: Number(counts?.reviewed_mapping_count ?? 0),
    },
  });
}

/** `GET /api/v1/ontologies` */
export async function listOntologies(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetList, resourceType: 'ontology' };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const args: unknown[] = [];
  const where: string[] = [];
  if (scope !== null) {
    if (!scope.length) return { items: [], nextCursor: null };
    args.push(scope);
    where.push(`od.tenant_id = ANY($${args.length}::text[])`);
  }
  if (typeof query.q === 'string' && query.q.trim()) {
    args.push(`%${query.q.trim().replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
    where.push(`od.name ILIKE $${args.length} ESCAPE '\\'`);
  }
  const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 100);
  args.push(limit + 1);
  const rows = (await pool.query(
    `SELECT od.* FROM ontology_details od ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY od.asset_id LIMIT $${args.length}`,
    args,
  )).rows;
  return {
    items: rows.slice(0, limit).map((row) => ontologyView(row)),
    nextCursor: rows.length > limit ? String(rows[limit - 1]?.asset_id ?? '') : null,
  };
}
