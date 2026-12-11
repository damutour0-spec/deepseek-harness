/**
 * EAAGP-001 S5 精确 import 闭包与循环检测。
 *
 * 规则（adr-contract-drafts.md D-AST-03 决策 3）：
 *   - import 只解析到已注册本体 + 明确版本，不发起任意外部 URI 网络请求；
 *   - 跨租户 import 必须存在有效 ShareGrant（`ast.version.read`），否则拒绝；
 *   - 循环 import 拒绝时返回完整路径（root → imported → ... → root）。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, principalIdOf,
} from '../assets/identity.js';
import {
  asString, auditSuccess, bodyOf, iso, newId, queryOf, withTransaction,
} from '../slices/shared.js';
import { loadOntology, ontologyVisibleTo } from './ontology-service.js';

export const IMPORT_CLOSURE_ALGORITHM_VERSION = 'ontology-import-closure-v1';

export function importView(row: any): Record<string, unknown> {
  return {
    importId: row.id,
    tenantId: row.tenant_id,
    ontologyId: row.ontology_id,
    importedOntologyId: row.imported_ontology_id,
    importedVersion: row.imported_version,
    required: row.required,
    createdAt: iso(row.created_at),
  };
}

interface ImportEdge { ontology_id: string; imported_ontology_id: string; imported_version: string }

async function loadEdges(db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }): Promise<ImportEdge[]> {
  return (await db.query('SELECT ontology_id, imported_ontology_id, imported_version FROM ontology_imports')).rows;
}

function adjacencyOf(edges: ImportEdge[]): Map<string, ImportEdge[]> {
  const map = new Map<string, ImportEdge[]>();
  for (const edge of edges) map.set(edge.ontology_id, [...(map.get(edge.ontology_id) ?? []), edge]);
  return map;
}

/** 深度优先闭包（root 在前），并返回检测到的循环路径。 */
export function computeClosureFromEdges(rootId: string, edges: ImportEdge[]): { closure: string[]; cycles: Array<{ path: string[]; type: 'hard' }>; edges: ImportEdge[] } {
  const adjacency = adjacencyOf(edges);
  const closure: string[] = [];
  const cycles: Array<{ path: string[]; type: 'hard' }> = [];
  const visited = new Set<string>();
  const stack: string[] = [];
  const walk = (id: string): void => {
    const index = stack.indexOf(id);
    if (index >= 0) {
      cycles.push({ path: [...stack.slice(index), id], type: 'hard' });
      return;
    }
    if (visited.has(id)) return;
    visited.add(id);
    stack.push(id);
    if (!closure.includes(id)) closure.push(id);
    for (const edge of adjacency.get(id) ?? []) walk(edge.imported_ontology_id);
    stack.pop();
  };
  walk(rootId);
  const reachable = new Set(closure);
  return { closure, cycles, edges: edges.filter((edge) => reachable.has(edge.ontology_id)) };
}

export async function computeImportClosureView(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  rootOntologyId: string,
): Promise<Record<string, unknown>> {
  const edges = await loadEdges(db);
  const result = computeClosureFromEdges(rootOntologyId, edges);
  const importedById = new Map(result.edges.map((edge) => [edge.ontology_id, edge]));
  const nodes = result.closure.map((id) => ({
    ontologyId: id,
    importedVersion: id === rootOntologyId ? null : importedById.get(id)?.imported_version ?? null,
  }));
  return {
    rootOntologyId,
    closure: result.closure,
    nodes,
    edges: result.edges.map((edge) => ({ from: edge.ontology_id, to: edge.imported_ontology_id, importedVersion: edge.imported_version })),
    cycles: result.cycles,
    closureDigest: digestContent({ rootOntologyId, nodes, edges: result.edges }),
    algorithmVersion: IMPORT_CLOSURE_ALGORITHM_VERSION,
    partial: false,
    truncated: false,
    resolvedAt: new Date().toISOString(),
  };
}

async function pathBetween(db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }, from: string, to: string): Promise<string[] | null> {
  const adjacency = adjacencyOf(await loadEdges(db));
  const queue: Array<{ id: string; path: string[] }> = [{ id: from, path: [from] }];
  const visited = new Set<string>();
  while (queue.length) {
    const current = queue.shift()!;
    if (current.id === to) return current.path;
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    for (const edge of adjacency.get(current.id) ?? []) queue.push({ id: edge.imported_ontology_id, path: [...current.path, edge.imported_ontology_id] });
  }
  return null;
}

/** `POST /api/v1/ontologies/:id/imports` */
export async function addImport(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.definitionUpdate, resourceType: 'ontology_import', resourceId: ontologyId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const importedOntologyId = asString(body.importedOntologyId, 'ONTOLOGY_IMPORT_TARGET_REQUIRED', 'importedOntologyId');
  if (importedOntologyId === asset.id) throw assetError(422, 'ONTOLOGY_IMPORT_SELF', 'an ontology cannot import itself');
  const importedAsset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [importedOntologyId])).rows[0];
  if (!importedAsset) throw assetError(422, 'ONTOLOGY_IMPORT_TARGET_NOT_FOUND', `ontology ${importedOntologyId} not found`);
  if (String(importedAsset.kind).toLowerCase() !== 'ontology') throw assetError(422, 'ONTOLOGY_IMPORT_TARGET_INVALID', 'imported target must be an ontology');
  if (importedAsset.tenant_id !== asset.tenant_id) {
    const visible = await ontologyVisibleTo(pool, { ontologyId: importedOntologyId, scope, principalId: principalIdOf(req) });
    if (!visible) throw assetError(403, 'ONTOLOGY_IMPORT_SHARE_REQUIRED', 'cross-tenant ontology import requires a valid ShareGrant');
  }
  const importedDetails = (await pool.query('SELECT * FROM ontology_details WHERE asset_id=$1', [importedOntologyId])).rows[0];
  const importedVersion = typeof body.importedVersion === 'string' && body.importedVersion.trim()
    ? body.importedVersion.trim()
    : (importedDetails?.version ?? 'v1.0');
  const cyclePath = await pathBetween(pool, importedOntologyId, asset.id);
  if (cyclePath) {
    throw assetError(400, 'ONTOLOGY_IMPORT_CYCLE', 'the import would form a cycle', { cyclePath: [asset.id, ...cyclePath] });
  }
  const required = body.required === undefined ? true : Boolean(body.required);
  return withTransaction(pool, async (client) => {
    const inserted = (await client.query(
      `INSERT INTO ontology_imports (id, tenant_id, ontology_id, imported_ontology_id, imported_version, required, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (ontology_id, imported_ontology_id) DO NOTHING
       RETURNING *`,
      [newId('oimp_'), asset.tenant_id, asset.id, importedOntologyId, importedVersion, required, req?.auth?.userId ?? 'dev'],
    )).rows[0];
    if (!inserted) {
      const existing = (await client.query('SELECT * FROM ontology_imports WHERE ontology_id=$1 AND imported_ontology_id=$2', [asset.id, importedOntologyId])).rows[0];
      return { ...importView(existing), idempotentReplay: true };
    }
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.definitionUpdate,
      resourceType: 'ontology_import',
      resourceId: inserted.id,
      reasonCode: 'ONTOLOGY_IMPORT_ADDED',
      payload: { ontologyId: asset.id, importedOntologyId, importedVersion, required },
    });
    return importView(inserted);
  });
}

/** `GET /api/v1/ontologies/:id/import-closure` */
export async function getImportClosure(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology_import', resourceId: ontologyId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  return computeImportClosureView(pool, asset.id);
}

/** `GET /api/v1/ontologies/:id/imports` */
export async function listImports(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const ontologyId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'ontology_import', resourceId: ontologyId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const { asset } = await loadOntology(pool, ontologyId, scope, ctx);
  const rows = (await pool.query('SELECT * FROM ontology_imports WHERE ontology_id=$1 ORDER BY created_at', [asset.id])).rows;
  return { items: rows.map(importView), total: rows.length };
}
