/**
 * EAAGP-001 S4 Schema import 解析与循环检测（import resolver）。
 *
 * 规则（adr-contract-drafts.md D-AST-03 决策 3）：
 *   - import 只解析到已注册资产精确版本（不能 latest/stable），按 content digest 固定；
 *   - 跨租户 import 需要目标版本的有效的 ShareGrant（`ast.version.read`）；
 *   - 循环 import 拒绝并返回完整路径；闭包 unresolved 时明确 partial，不伪造完整结论。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, principalIdOf,
} from '../assets/identity.js';
import {
  asString, assertConsumableVersion, auditSuccess, bodyOf, iso, newId, ownedAsset, queryOf, visibleVersion, withTransaction,
} from '../slices/shared.js';

export const SCHEMA_IMPORT_ALGORITHM_VERSION = 'schema-import-closure-v1';

export function schemaImportView(row: any): Record<string, unknown> {
  return {
    importId: row.id,
    tenantId: row.tenant_id,
    schemaVersionId: row.schema_version_id,
    importedVersionId: row.imported_version_id,
    importedDigest: row.imported_digest,
    required: row.required,
    createdAt: iso(row.created_at),
  };
}

export interface SchemaImportEdge { schemaVersionId: string; importedVersionId: string; importedDigest: string }

async function loadEdges(db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }): Promise<SchemaImportEdge[]> {
  const rows = (await db.query('SELECT schema_version_id, imported_version_id, imported_digest FROM schema_imports')).rows;
  return rows.map((row) => ({ schemaVersionId: row.schema_version_id, importedVersionId: row.imported_version_id, importedDigest: row.imported_digest }));
}

export interface SchemaClosure {
  rootVersionId: string;
  closure: string[];
  edges: SchemaImportEdge[];
  cycles: Array<{ path: string[]; type: 'hard' }>;
  closureDigest: string;
  partial: boolean;
  truncated: boolean;
  unresolved: string[];
  algorithmVersion: string;
}

export function resolveClosureFromEdges(rootVersionId: string, edges: SchemaImportEdge[], maxNodes = 500): SchemaClosure {
  const adjacency = new Map<string, SchemaImportEdge[]>();
  for (const edge of edges) adjacency.set(edge.schemaVersionId, [...(adjacency.get(edge.schemaVersionId) ?? []), edge]);
  const closure: string[] = [];
  const cycles: Array<{ path: string[]; type: 'hard' }> = [];
  const unresolved: string[] = [];
  const visited = new Set<string>();
  const stack: string[] = [];
  let truncated = false;
  const walk = (id: string): void => {
    const index = stack.indexOf(id);
    if (index >= 0) { cycles.push({ path: [...stack.slice(index), id], type: 'hard' }); return; }
    if (visited.has(id)) return;
    if (closure.length >= maxNodes) { truncated = true; return; }
    visited.add(id);
    stack.push(id);
    closure.push(id);
    for (const edge of adjacency.get(id) ?? []) walk(edge.importedVersionId);
    stack.pop();
  };
  walk(rootVersionId);
  const reachable = new Set(closure);
  const relevantEdges = edges.filter((edge) => reachable.has(edge.schemaVersionId));
  for (const edge of relevantEdges) {
    if (!closure.includes(edge.importedVersionId) && !unresolved.includes(edge.importedVersionId)) unresolved.push(edge.importedVersionId);
  }
  return {
    rootVersionId,
    closure,
    edges: relevantEdges,
    cycles,
    closureDigest: digestContent({ rootVersionId, closure, edges: relevantEdges }),
    partial: unresolved.length > 0 || truncated,
    truncated,
    unresolved,
    algorithmVersion: SCHEMA_IMPORT_ALGORITHM_VERSION,
  };
}

export async function computeSchemaImportClosure(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  rootVersionId: string,
): Promise<SchemaClosure> {
  return resolveClosureFromEdges(rootVersionId, await loadEdges(db));
}

async function pathBetween(db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }, from: string, to: string): Promise<string[] | null> {
  const adjacency = new Map<string, string[]>();
  for (const edge of await loadEdges(db)) adjacency.set(edge.schemaVersionId, [...(adjacency.get(edge.schemaVersionId) ?? []), edge.importedVersionId]);
  const queue: Array<{ id: string; path: string[] }> = [{ id: from, path: [from] }];
  const visited = new Set<string>();
  while (queue.length) {
    const current = queue.shift()!;
    if (current.id === to) return current.path;
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    for (const next of adjacency.get(current.id) ?? []) queue.push({ id: next, path: [...current.path, next] });
  }
  return null;
}

/** `GET /api/v1/schemas/:id/imports`：返回指定版本的精确 import 闭包。 */
export async function getSchemaImports(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const schemaAssetId = String(req.params.id);
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'schema', resourceId: schemaAssetId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const asset = await ownedAsset(pool, schemaAssetId, scope, ctx, ['schema']);
  const versionId = typeof query.versionId === 'string' && query.versionId.trim()
    ? query.versionId.trim()
    : (asset.current_version ? `${asset.id}@${asset.current_version}` : null);
  if (!versionId) throw assetError(422, 'SCHEMA_VERSION_REQUIRED', 'schema has no current version; pass versionId');
  const version = await visibleVersion(pool, { versionId, scope, principalId: principalIdOf(req), ctx });
  if (version.row.asset_id !== asset.id) throw assetError(422, 'SCHEMA_VERSION_MISMATCH', 'versionId does not belong to this schema');
  const closure = await computeSchemaImportClosure(pool, versionId);
  return {
    schemaId: asset.id,
    ...closure,
    imports: closure.edges.map((edge) => ({ importedVersionId: edge.importedVersionId, importedDigest: edge.importedDigest })),
    resolvedAt: new Date().toISOString(),
  };
}

/** `POST /api/v1/schemas/:id/imports` */
export async function addSchemaImport(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const schemaAssetId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.schemaValidate, resourceType: 'schema_import', resourceId: schemaAssetId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const asset = await ownedAsset(pool, schemaAssetId, scope, ctx, ['schema']);
  const schemaVersionId = typeof body.schemaVersionId === 'string' && body.schemaVersionId.trim()
    ? body.schemaVersionId.trim()
    : (asset.current_version ? `${asset.id}@${asset.current_version}` : null);
  if (!schemaVersionId) throw assetError(422, 'SCHEMA_VERSION_REQUIRED', 'schemaVersionId is required when the schema has no current version');
  const schemaVersion = await visibleVersion(pool, { versionId: schemaVersionId, scope, principalId: principalIdOf(req), ctx });
  if (schemaVersion.row.asset_id !== asset.id) throw assetError(422, 'SCHEMA_VERSION_MISMATCH', 'schemaVersionId does not belong to this schema');
  assertConsumableVersion(schemaVersion.row);
  const importedVersionId = asString(body.importedVersionId, 'SCHEMA_IMPORT_TARGET_REQUIRED', 'importedVersionId');
  if (importedVersionId === schemaVersionId) throw assetError(422, 'SCHEMA_IMPORT_SELF', 'a schema version cannot import itself');
  const imported = await visibleVersion(pool, { versionId: importedVersionId, scope, principalId: principalIdOf(req), ctx });
  assertConsumableVersion(imported.row);
  if (String(imported.row.kind ?? '').toLowerCase() !== 'schema') throw assetError(422, 'SCHEMA_IMPORT_TARGET_INVALID', 'importedVersionId must reference a schema asset version');
  const importedDigest = typeof body.importedDigest === 'string' && body.importedDigest.trim() ? body.importedDigest.trim() : String(imported.row.content_digest ?? '');
  if (!importedDigest) throw assetError(422, 'SCHEMA_IMPORT_DIGEST_REQUIRED', 'imported version has no content digest');
  if (importedDigest !== imported.row.content_digest) throw assetError(409, 'SCHEMA_IMPORT_DIGEST_MISMATCH', 'importedDigest does not match the registered version digest', { expected: imported.row.content_digest, actual: importedDigest });
  const cyclePath = await pathBetween(pool, importedVersionId, schemaVersionId);
  if (cyclePath) throw assetError(400, 'SCHEMA_IMPORT_CYCLE', 'the import would form a cycle', { cyclePath: [schemaVersionId, ...cyclePath] });
  const required = body.required === undefined ? true : Boolean(body.required);
  return withTransaction(pool, async (client) => {
    const inserted = (await client.query(
      `INSERT INTO schema_imports (id, tenant_id, schema_version_id, imported_version_id, imported_digest, required, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (schema_version_id, imported_version_id) DO NOTHING
       RETURNING *`,
      [newId('simp_'), asset.tenant_id, schemaVersionId, importedVersionId, importedDigest, required, req?.auth?.userId ?? 'dev'],
    )).rows[0];
    if (!inserted) {
      const existing = (await client.query('SELECT * FROM schema_imports WHERE schema_version_id=$1 AND imported_version_id=$2', [schemaVersionId, importedVersionId])).rows[0];
      return { ...schemaImportView(existing), idempotentReplay: true };
    }
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.schemaValidate,
      resourceType: 'schema_import',
      resourceId: inserted.id,
      reasonCode: 'SCHEMA_IMPORT_ADDED',
      payload: { schemaVersionId, importedVersionId, importedDigest, required },
    });
    return schemaImportView(inserted);
  });
}
