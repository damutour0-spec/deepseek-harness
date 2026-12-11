/**
 * EAAGP-001 S7 依赖边（dependency edges）CRUD 与关系类型。
 *
 * 语义（adr-contract-drafts.md D-AST-05 决策 1）：
 *   - relationType 至少 hard / weak / derived；历史 'uses' 不重写，读取时按 required 归一为 hard/weak；
 *   - 写边要求 source 版本属于调用者租户；target 版本必须对调用者可见（同租户或有效共享）；
 *   - 添加 hard 边若形成环，仍记录边但在响应中返回 cycleWarning（生产准入由图分析/冻结门禁阻断）。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, principalIdOf,
} from '../assets/identity.js';
import {
  asString, auditSuccess, bodyOf, iso, ownedAsset, queryOf, visibleVersion, withTransaction,
} from '../slices/shared.js';

export const DEPENDENCY_RELATION_TYPES = Object.freeze(['hard', 'weak', 'derived'] as const);
export type DependencyRelationType = (typeof DEPENDENCY_RELATION_TYPES)[number];

export function normalizeRelationType(row: any): DependencyRelationType {
  const raw = String(row?.relation_type ?? '').toLowerCase();
  if ((DEPENDENCY_RELATION_TYPES as readonly string[]).includes(raw)) return raw as DependencyRelationType;
  if (raw === 'derived') return 'derived';
  return row?.required === false ? 'weak' : 'hard';
}

export function dependencyView(row: any): Record<string, unknown> {
  return {
    dependencyId: row.dependency_id,
    tenantId: row.tenant_id,
    sourceVersionId: row.source_version_id,
    targetVersionId: row.target_version_id,
    relationType: normalizeRelationType(row),
    storedRelationType: row.relation_type,
    sourcePath: row.source_path ?? null,
    required: row.required,
    reviewStatus: row.review_status,
    dependencyDigest: row.dependency_digest ?? null,
    edgeRevision: Number(row.edge_revision ?? 1),
    edgeSource: row.edge_source ?? 'asset',
    createdAt: iso(row.created_at),
  };
}

export async function loadEdgeRows(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  maxEdges = 5000,
): Promise<any[]> {
  return (await db.query('SELECT * FROM asset_dependencies ORDER BY created_at LIMIT $1', [maxEdges + 1])).rows;
}

function cyclePathFor(edges: any[], sourceVersionId: string, targetVersionId: string): string[] | null {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) adjacency.set(edge.source_version_id, [...(adjacency.get(edge.source_version_id) ?? []), edge.target_version_id]);
  const queue: Array<{ id: string; path: string[] }> = [{ id: targetVersionId, path: [targetVersionId] }];
  const visited = new Set<string>();
  while (queue.length) {
    const current = queue.shift()!;
    if (current.id === sourceVersionId) return [...current.path, targetVersionId];
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    for (const next of adjacency.get(current.id) ?? []) queue.push({ id: next, path: [...current.path, next] });
  }
  return null;
}

/** `POST /api/v1/dependencies` */
export async function createDependency(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const sourceVersionId = asString(body.sourceVersionId, 'DEPENDENCY_SOURCE_REQUIRED', 'sourceVersionId');
  const targetVersionId = asString(body.targetVersionId, 'DEPENDENCY_TARGET_REQUIRED', 'targetVersionId');
  if (sourceVersionId === targetVersionId) throw assetError(422, 'DEPENDENCY_SELF', 'a version cannot depend on itself');
  const relationType = (typeof body.relationType === 'string' && body.relationType.trim() ? body.relationType.trim().toLowerCase() : 'hard') as DependencyRelationType;
  if (!(DEPENDENCY_RELATION_TYPES as readonly string[]).includes(relationType)) throw assetError(422, 'DEPENDENCY_RELATION_INVALID', `relationType must be one of ${DEPENDENCY_RELATION_TYPES.join('/')}`);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.dependencyUpdate, resourceType: 'asset_dependency', resourceId: sourceVersionId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const source = (await pool.query(
    `SELECT av.*, ad.tenant_id, ad.kind AS asset_kind FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
    [sourceVersionId],
  )).rows[0];
  if (!source) throw assetError(422, 'DEPENDENCY_SOURCE_NOT_FOUND', `source version ${sourceVersionId} not found`);
  await ownedAsset(pool, source.asset_id, scope, ctx);
  const target = await visibleVersion(pool, { versionId: targetVersionId, scope, principalId: principalIdOf(req), ctx });
  if (target.row.status === 'DEPRECATED') throw assetError(409, 'ASSET_VERSION_DEPRECATED', `target version ${targetVersionId} is deprecated`);
  const required = body.required === undefined ? true : Boolean(body.required);
  const sourcePath = typeof body.sourcePath === 'string' && body.sourcePath.trim() ? body.sourcePath.trim().slice(0, 1000) : null;
  const dependencyId = `dep.${digestContent({ sourceVersionId, targetVersionId, relationType, sourcePath, required }).slice(7, 31)}`;
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const inserted = (await client.query(
      `INSERT INTO asset_dependencies
         (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, source_path, required,
          compatibility_policy, review_status, dependency_digest, provenance, created_by, edge_revision, edge_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10::jsonb,$11,1,'s7')
       ON CONFLICT (source_version_id, target_version_id, relation_type, COALESCE(source_path, '')) DO NOTHING
       RETURNING *`,
      [dependencyId, source.tenant_id, sourceVersionId, targetVersionId, relationType, sourcePath, required,
        'confirmed', digestContent({ sourceVersionId, targetVersionId, relationType, sourcePath, required }),
        JSON.stringify({ governance: 'S7' }), actor],
    )).rows[0];
    const edge = inserted ?? (await client.query(
      `SELECT * FROM asset_dependencies WHERE source_version_id=$1 AND target_version_id=$2 AND relation_type=$3
        AND COALESCE(source_path, '') = COALESCE($4, '')`,
      [sourceVersionId, targetVersionId, relationType, sourcePath],
    )).rows[0];
    const allEdges = await loadEdgeRows(client);
    const cyclePath = cyclePathFor(allEdges, sourceVersionId, targetVersionId);
    if (inserted) {
      await auditSuccess(client, req, {
        tenantId: source.tenant_id,
        action: ASSET_ACTIONS.dependencyUpdate,
        resourceType: 'asset_dependency',
        resourceId: inserted.dependency_id,
        reasonCode: 'DEPENDENCY_EDGE_CREATED',
        payload: { sourceVersionId, targetVersionId, relationType, sourcePath, required, cyclePath },
      });
    }
    return {
      ...dependencyView(edge),
      idempotentReplay: !inserted,
      cycleWarning: cyclePath ? { hasCycle: true, cyclePath } : { hasCycle: false },
    };
  });
}

/** `GET /api/v1/dependencies`：只返回两端都可见的边。 */
export async function listDependencies(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.dependencyReadGraph, resourceType: 'asset_dependency' };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const args: unknown[] = [];
  const where: string[] = [];
  if (typeof query.sourceVersionId === 'string' && query.sourceVersionId.trim()) { args.push(query.sourceVersionId.trim()); where.push(`source_version_id=$${args.length}`); }
  if (typeof query.targetVersionId === 'string' && query.targetVersionId.trim()) { args.push(query.targetVersionId.trim()); where.push(`target_version_id=$${args.length}`); }
  if (typeof query.relationType === 'string' && query.relationType.trim()) {
    const relation = query.relationType.trim().toLowerCase();
    if (!(DEPENDENCY_RELATION_TYPES as readonly string[]).includes(relation)) throw assetError(422, 'DEPENDENCY_RELATION_INVALID', `relationType must be one of ${DEPENDENCY_RELATION_TYPES.join('/')}`);
    args.push(relation);
    where.push(`relation_type=$${args.length}`);
  }
  const rows = (await pool.query(
    `SELECT * FROM asset_dependencies ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at LIMIT 5001`,
    args,
  )).rows;
  const ids = [...new Set(rows.flatMap((row) => [row.source_version_id, row.target_version_id]))];
  const visible = await visibleVersionIds(pool, ids, scope, principalIdOf(req));
  const items = rows.filter((row) => visible.has(row.source_version_id) && visible.has(row.target_version_id)).map(dependencyView);
  return { items, total: items.length };
}

/** 批量可见性（同租户或该版本有效 ShareGrant）。 */
export async function visibleVersionIds(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  versionIds: string[],
  scope: string[] | null,
  principalId: string,
): Promise<Set<string>> {
  const visible = new Set<string>();
  if (!versionIds.length) return visible;
  const rows = (await db.query(
    `SELECT av.id, ad.tenant_id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id = ANY($1::text[])`,
    [versionIds],
  )).rows;
  for (const row of rows) if (scope === null || scope.includes(row.tenant_id)) visible.add(row.id);
  if (scope === null || !scope.length) return visible;
  const remaining = versionIds.filter((id) => !visible.has(id));
  if (!remaining.length) return visible;
  const grants = (await db.query(
    `SELECT version_id, actions FROM share_grant
      WHERE version_id = ANY($1::text[]) AND revoked_at IS NULL AND expires_at > now()
        AND (grantee_tenant_id = ANY($2::text[]) OR grantee_subject_id=$3)`,
    [remaining, scope, principalId],
  )).rows;
  for (const grant of grants) {
    const actions = Array.isArray(grant.actions) ? grant.actions : [];
    if (actions.includes('ast.version.read') || actions.includes('ast.content.read')) visible.add(grant.version_id);
  }
  return visible;
}
