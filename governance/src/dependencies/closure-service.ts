/**
 * EAAGP-001 S7 授权依赖闭包（closure）与依赖图快照。
 *
 * 规则（adr-contract-drafts.md D-AST-05 决策 2/3/5）：
 *   - 图先授权再返回：每一跳只沿可见节点扩展，隐藏节点既不返回也不计入可推断计数；
 *   - depth／nodes／edges 预算触发显式 partial／truncated，不静默截断；
 *   - 快照摘要（snapshotAt + dependencySnapshotDigest）证明分析时刻，读取本身无副作用。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope, principalIdOf,
} from '../assets/identity.js';
import {
  auditSuccess, bodyOf, iso, newId, parseLimit, queryOf, withTransaction,
} from '../slices/shared.js';
import { loadEdgeRows, normalizeRelationType, visibleVersionIds } from './dependency-service.js';

export const GRAPH_ALGORITHM_VERSION = 'dependency-graph-v1';
export const DEFAULT_MAX_NODES = 500;
export const DEFAULT_MAX_EDGES = 5000;
export const DEFAULT_DEPTH = 6;

export interface GraphNode {
  versionId: string;
  assetId: string;
  name: string;
  canonicalKind: string;
  contentDigest: string;
  lifecycleStatus: string;
  ownerTenantId: string;
  distance: number;
}

export interface GraphEdge {
  sourceVersionId: string;
  targetVersionId: string;
  relationType: string;
  required: boolean;
  sourcePath: string | null;
}

export interface AuthorizedGraph {
  rootVersionId: string;
  direction: 'both' | 'upstream' | 'downstream';
  nodes: GraphNode[];
  edges: GraphEdge[];
  snapshotAt: string;
  dependencySnapshotDigest: string;
  partial: boolean;
  truncated: boolean;
  truncationReasons: string[];
  algorithmVersion: string;
}

function nodeFromRow(row: any, distance: number): GraphNode {
  return {
    versionId: row.id,
    assetId: row.asset_id,
    name: row.name ?? row.asset_id,
    canonicalKind: String(row.canonical_kind ?? row.kind ?? 'unknown').toLowerCase(),
    contentDigest: row.content_digest ?? '',
    lifecycleStatus: row.status ?? 'ACTIVE',
    ownerTenantId: row.tenant_id,
    distance,
  };
}

export async function buildAuthorizedGraph(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  input: {
    rootVersionId: string;
    scope: string[] | null;
    principalId: string;
    direction?: 'both' | 'upstream' | 'downstream';
    depth?: number;
    maxNodes?: number;
    maxEdges?: number;
  },
): Promise<AuthorizedGraph> {
  const direction = input.direction ?? 'both';
  const depth = Math.min(Math.max(input.depth ?? DEFAULT_DEPTH, 1), 12);
  const maxNodes = Math.min(Math.max(input.maxNodes ?? DEFAULT_MAX_NODES, 1), 5000);
  const maxEdges = Math.min(Math.max(input.maxEdges ?? DEFAULT_MAX_EDGES, 1), 20000);
  const truncationReasons: string[] = [];
  const allEdges = await loadEdgeRows(db, maxEdges);
  let edges = allEdges;
  if (allEdges.length > maxEdges) {
    edges = allEdges.slice(0, maxEdges);
    truncationReasons.push('EDGE_LIMIT');
  }
  const rootVisible = await visibleVersionIds(db, [input.rootVersionId], input.scope, input.principalId);
  if (!rootVisible.has(input.rootVersionId)) return { rootVersionId: input.rootVersionId, direction, nodes: [], edges: [], snapshotAt: new Date().toISOString(), dependencySnapshotDigest: digestContent({ root: input.rootVersionId, hidden: true }), partial: true, truncated: Boolean(truncationReasons.length), truncationReasons: [...truncationReasons, 'ROOT_NOT_VISIBLE'], algorithmVersion: GRAPH_ALGORITHM_VERSION };
  const nodes = new Map<string, GraphNode>();
  let partial = false;
  let truncated = Boolean(truncationReasons.length);
  const loadNodeRows = async (ids: string[]): Promise<any[]> => ids.length ? (await db.query(
    `SELECT av.id, av.asset_id, av.content_digest, av.status, ad.name, ad.kind, ad.canonical_kind, ad.tenant_id
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id = ANY($1::text[])`,
    [ids],
  )).rows : [];
  const rootRows = await loadNodeRows([input.rootVersionId]);
  if (!rootRows[0]) return { rootVersionId: input.rootVersionId, direction, nodes: [], edges: [], snapshotAt: new Date().toISOString(), dependencySnapshotDigest: digestContent({ root: input.rootVersionId, missing: true }), partial: true, truncated, truncationReasons: [...truncationReasons, 'ROOT_VERSION_MISSING'], algorithmVersion: GRAPH_ALGORITHM_VERSION };
  nodes.set(input.rootVersionId, nodeFromRow(rootRows[0], 0));
  let frontier: string[] = [input.rootVersionId];
  for (let distance = 1; distance <= depth && frontier.length; distance += 1) {
    const candidates = new Set<string>();
    for (const edge of edges) {
      if (direction !== 'upstream' && frontier.includes(edge.target_version_id) && !nodes.has(edge.source_version_id)) candidates.add(edge.source_version_id);
      if (direction !== 'downstream' && frontier.includes(edge.source_version_id) && !nodes.has(edge.target_version_id)) candidates.add(edge.target_version_id);
    }
    if (!candidates.size) break;
    const ids = [...candidates];
    const visible = await visibleVersionIds(db, ids, input.scope, input.principalId);
    if (visible.size < ids.length) partial = true;
    const rows = await loadNodeRows([...visible]);
    const rowById = new Map(rows.map((row) => [row.id, row]));
    const next: string[] = [];
    for (const id of visible) {
      if (nodes.size >= maxNodes) { truncated = true; truncationReasons.push('NODE_LIMIT'); break; }
      const row = rowById.get(id);
      if (!row) { partial = true; continue; }
      nodes.set(id, nodeFromRow(row, distance));
      next.push(id);
    }
    frontier = next;
  }
  const visibleIds = new Set(nodes.keys());
  const graphEdges: GraphEdge[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    if (!visibleIds.has(edge.source_version_id) || !visibleIds.has(edge.target_version_id)) continue;
    const key = `${edge.source_version_id}->${edge.target_version_id}:${edge.relation_type}:${edge.source_path ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    graphEdges.push({
      sourceVersionId: edge.source_version_id,
      targetVersionId: edge.target_version_id,
      relationType: normalizeRelationType(edge),
      required: edge.required !== false,
      sourcePath: edge.source_path ?? null,
    });
  }
  const nodesArray = [...nodes.values()].sort((left, right) => left.distance - right.distance || left.versionId.localeCompare(right.versionId));
  const snapshotAt = new Date().toISOString();
  return {
    rootVersionId: input.rootVersionId,
    direction,
    nodes: nodesArray,
    edges: graphEdges,
    snapshotAt,
    dependencySnapshotDigest: digestContent({ rootVersionId: input.rootVersionId, nodes: nodesArray.map((node) => ({ id: node.versionId, digest: node.contentDigest })), edges: graphEdges, snapshotAt }),
    partial,
    truncated,
    truncationReasons: [...new Set(truncationReasons)],
    algorithmVersion: GRAPH_ALGORITHM_VERSION,
  };
}

function graphBody(req: any): Record<string, any> {
  return bodyOf(req);
}

function closureView(row: any): Record<string, unknown> {
  return {
    closureSnapshotId: row.id,
    tenantId: row.tenant_id,
    ownerVersionId: row.owner_version_id,
    closureSchemaVersion: row.closure_schema_version,
    resolvedAt: iso(row.resolved_at),
    dependencyDigest: row.dependency_digest,
    closureDigest: row.closure_digest,
    nodes: row.nodes ?? [],
    edges: row.edges ?? [],
    compatibilityResults: row.compatibility_results ?? [],
    aclDecisions: row.acl_decisions ?? [],
    knowledgeSnapshots: row.knowledge_snapshots ?? [],
    algorithmVersion: row.algorithm_version,
    partial: Boolean(row.partial),
    truncated: Boolean(row.truncated),
  };
}

async function persistClosure(pool: Pool, req: any, graph: AuthorizedGraph, ownerTenantId: string): Promise<Record<string, unknown>> {
  const id = newId('dcs_');
  return withTransaction(pool, async (client) => {
    const inserted = (await client.query(
      `INSERT INTO dependency_closures
         (id, tenant_id, owner_version_id, closure_schema_version, dependency_digest, closure_digest, nodes, edges,
          compatibility_results, acl_decisions, knowledge_snapshots, algorithm_version, partial, truncated, created_by)
       VALUES ($1,$2,$3,'closure-v1',$4,$5,$6::jsonb,$7::jsonb,'[]'::jsonb,'[]'::jsonb,'[]'::jsonb,$8,$9,$10,$11)
       RETURNING *`,
      [id, ownerTenantId, graph.rootVersionId, graph.dependencySnapshotDigest,
        digestContent({ nodes: graph.nodes, edges: graph.edges, algorithmVersion: graph.algorithmVersion }),
        JSON.stringify(graph.nodes), JSON.stringify(graph.edges), graph.algorithmVersion, graph.partial, graph.truncated, req?.auth?.userId ?? 'dev'],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: ownerTenantId,
      action: ASSET_ACTIONS.dependencyReadGraph,
      resourceType: 'dependency_closure',
      resourceId: id,
      reasonCode: 'DEPENDENCY_GRAPH_SNAPSHOT',
      payload: { rootVersionId: graph.rootVersionId, nodeCount: graph.nodes.length, edgeCount: graph.edges.length, partial: graph.partial, truncated: graph.truncated, digest: graph.dependencySnapshotDigest },
    });
    return closureView(inserted);
  });
}

function graphInput(req: any): { rootVersionId: string; direction: 'both' | 'upstream' | 'downstream'; depth: number; maxNodes: number; maxEdges: number } {
  const body = graphBody(req);
  const query = queryOf(req);
  const rootVersionId = typeof body.rootVersionId === 'string' && body.rootVersionId.trim() ? body.rootVersionId.trim()
    : typeof query.rootVersionId === 'string' && query.rootVersionId.trim() ? query.rootVersionId.trim() : null;
  if (!rootVersionId) throw assetError(422, 'DEPENDENCY_ROOT_REQUIRED', 'rootVersionId is required');
  const directionRaw = typeof body.direction === 'string' ? body.direction : typeof query.direction === 'string' ? query.direction : 'both';
  if (!['both', 'upstream', 'downstream'].includes(directionRaw)) throw assetError(422, 'DEPENDENCY_DIRECTION_INVALID', 'direction must be both/upstream/downstream');
  const depth = Number(body.depth ?? query.depth ?? DEFAULT_DEPTH);
  if (!Number.isInteger(depth) || depth < 1 || depth > 12) throw assetError(422, 'DEPENDENCY_DEPTH_INVALID', 'depth must be an integer between 1 and 12');
  return {
    rootVersionId,
    direction: directionRaw as 'both' | 'upstream' | 'downstream',
    depth,
    maxNodes: body.maxNodes !== undefined ? Number(body.maxNodes) : parseLimit(query.maxNodes, DEFAULT_MAX_NODES, 5000),
    maxEdges: body.maxEdges !== undefined ? Number(body.maxEdges) : parseLimit(query.maxEdges, DEFAULT_MAX_EDGES, 20000),
  };
}

/** `POST /api/v1/dependency-graph`：计算并持久化闭包快照。 */
export async function createDependencyClosure(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const input = graphInput(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.dependencyReadGraph, resourceType: 'dependency_graph', resourceId: input.rootVersionId };
  const scope = assetTenantScope(req, graphBody(req).tenantId, ctx);
  const root = (await pool.query(
    `SELECT ad.tenant_id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
    [input.rootVersionId],
  )).rows[0];
  if (!root) throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'root version not found', ctx, scope?.[0] ?? 'unknown');
  const graph = await buildAuthorizedGraph(pool, { ...input, scope, principalId: principalIdOf(req) });
  if (!graph.nodes.length) throw assetDenialError(404, 'DEPENDENCY_ROOT_NOT_VISIBLE', 'root version is not visible', ctx, root.tenant_id);
  if (graphBody(req).persist === false) return { ...graph, persisted: false };
  const closure = await persistClosure(pool, req, graph, root.tenant_id);
  return { ...graph, ...closure, persisted: true, snapshotAt: graph.snapshotAt };
}

/** `GET /api/v1/dependency-graph`：只读计算（不写快照）。 */
export async function getDependencyGraph(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const input = graphInput(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.dependencyReadGraph, resourceType: 'dependency_graph', resourceId: input.rootVersionId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const graph = await buildAuthorizedGraph(pool, { ...input, scope, principalId: principalIdOf(req) });
  if (!graph.nodes.length) throw assetDenialError(404, 'DEPENDENCY_ROOT_NOT_VISIBLE', 'root version is not visible', ctx, scope?.[0] ?? 'unknown');
  return { ...graph };
}

/** `GET /api/v1/dependency-closures/:id` */
export async function getDependencyClosure(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const id = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.dependencyReadGraph, resourceType: 'dependency_closure', resourceId: id };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const row = (await pool.query('SELECT * FROM dependency_closures WHERE id=$1', [id])).rows[0];
  if (!row) throw assetError(404, 'DEPENDENCY_CLOSURE_NOT_FOUND', 'dependency closure not found');
  if (scope !== null && !scope.includes(row.tenant_id)) throw assetDenialError(404, 'DEPENDENCY_CLOSURE_NOT_FOUND', 'dependency closure not found', ctx, row.tenant_id);
  const visible = await visibleVersionIds(pool, (row.nodes ?? []).map((node: any) => node.versionId), scope, principalIdOf(req));
  const nodes = (row.nodes ?? []).filter((node: any) => visible.has(node.versionId));
  const nodeIds = new Set(nodes.map((node: any) => node.versionId));
  const edges = (row.edges ?? []).filter((edge: any) => nodeIds.has(edge.sourceVersionId) && nodeIds.has(edge.targetVersionId));
  return { ...closureView(row), nodes, edges, partial: Boolean(row.partial) || nodes.length !== (row.nodes ?? []).length };
}
