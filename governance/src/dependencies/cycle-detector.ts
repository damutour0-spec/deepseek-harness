/**
 * EAAGP-001 S7 环检测（hard／weak／derived 分类）。
 *
 * 规则（adr-contract-drafts.md D-AST-05 决策 1）：
 *   - 环只在授权可见子图内检测；不可见节点不会出现在路径里；
 *   - 环类型按路径上的边类型分类：含 hard → hard；否则含 weak → weak；否则 derived；
 *   - 返回完整路径（首尾同节点），供 UI 展示与人工处置；不自动删除/改写边。
 */
import type { Pool } from 'pg';
import { ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, principalIdOf } from '../assets/identity.js';
import { queryOf, bodyOf } from '../slices/shared.js';
import { buildAuthorizedGraph, GRAPH_ALGORITHM_VERSION } from './closure-service.js';

export interface CycleEdge {
  sourceVersionId: string;
  targetVersionId: string;
  relationType: string;
}

export interface DetectedCycle {
  path: string[];
  edgeTypes: string[];
  cycleType: 'hard' | 'weak' | 'derived';
}

function canonicalCycle(path: string[]): string {
  const ids = path.slice(0, -1);
  if (!ids.length) return path.join('>');
  const rotations = ids.map((_, index) => [...ids.slice(index), ...ids.slice(0, index)].join('>'));
  return rotations.sort()[0];
}

export function classifyCycle(path: string[], edges: CycleEdge[]): DetectedCycle {
  const edgeTypes: string[] = [];
  for (let index = 0; index < path.length - 1; index += 1) {
    const edge = edges.find((item) => item.sourceVersionId === path[index] && item.targetVersionId === path[index + 1]);
    edgeTypes.push(edge?.relationType ?? 'hard');
  }
  const cycleType = edgeTypes.includes('hard') ? 'hard' : edgeTypes.includes('weak') ? 'weak' : 'derived';
  return { path, edgeTypes, cycleType };
}

export function detectCycles(edges: CycleEdge[], startIds?: string[]): DetectedCycle[] {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) adjacency.set(edge.sourceVersionId, [...(adjacency.get(edge.sourceVersionId) ?? []), edge.targetVersionId]);
  const found = new Map<string, DetectedCycle>();
  const starts = startIds ?? [...adjacency.keys()];
  for (const start of starts) {
    if (found.size >= 50) break;
    const stack: Array<{ id: string; path: string[] }> = [{ id: start, path: [start] }];
    const visited = new Set<string>();
    while (stack.length) {
      const current = stack.pop()!;
      if (current.path.length > 32) continue;
      for (const next of adjacency.get(current.id) ?? []) {
        if (next === start) {
          const path = [...current.path, start];
          const key = canonicalCycle(path);
          if (!found.has(key)) found.set(key, classifyCycle(path, edges));
          continue;
        }
        if (visited.has(next)) continue;
        visited.add(next);
        stack.push({ id: next, path: [...current.path, next] });
      }
    }
  }
  return [...found.values()].slice(0, 50);
}

/** `GET /api/v1/dependency-graph/cycle-detection?rootVersionId=` */
export async function detectGraphCycles(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const query = queryOf(req);
  const body = bodyOf(req);
  const rootVersionId = typeof query.rootVersionId === 'string' && query.rootVersionId.trim() ? query.rootVersionId.trim()
    : typeof body.rootVersionId === 'string' && body.rootVersionId.trim() ? body.rootVersionId.trim() : null;
  if (!rootVersionId) throw assetError(422, 'DEPENDENCY_ROOT_REQUIRED', 'rootVersionId is required');
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.dependencyReadGraph, resourceType: 'dependency_graph', resourceId: rootVersionId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const graph = await buildAuthorizedGraph(pool, {
    rootVersionId, scope, principalId: principalIdOf(req), direction: 'both', depth: 12, maxNodes: 5000, maxEdges: 20000,
  });
  const cycles = detectCycles(graph.edges.map((edge) => ({ sourceVersionId: edge.sourceVersionId, targetVersionId: edge.targetVersionId, relationType: edge.relationType })), [rootVersionId]);
  const primary = cycles.find((cycle) => cycle.path[0] === rootVersionId) ?? cycles[0] ?? null;
  return {
    rootVersionId,
    hasCycle: cycles.length > 0,
    cyclePath: primary?.path ?? [],
    cycleType: primary?.cycleType ?? null,
    cycles,
    partial: graph.partial,
    truncated: graph.truncated,
    snapshotAt: graph.snapshotAt,
    dependencySnapshotDigest: graph.dependencySnapshotDigest,
    algorithmVersion: GRAPH_ALGORITHM_VERSION,
  };
}
