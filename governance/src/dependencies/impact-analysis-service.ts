/**
 * EAAGP-001 S7 只读影响分析（ImpactAnalysis）。
 *
 * 规则（adr-contract-drafts.md D-AST-05 决策 3/4/5）：
 *   - 分析只读：只写 impact_analyses / impact_analysis_items，绝不修改资产、版本或依赖边；
 *   - 结果区分 direct / indirect / runtime，并关联 validationId 与 suggestedAction；
 *   - 达到深度/节点/边预算时显式 partial/truncated；结果再次读取时按当前授权过滤；
 *   - 不自动升级、rebase 或发布；suggestedAction 不是审批决定。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, hasActionGrant, principalIdOf,
} from '../assets/identity.js';
import { bodyOf, iso, newId, parseLimit, queryOf, visibleVersion, withTransaction } from '../slices/shared.js';
import { buildAuthorizedGraph } from './closure-service.js';
import { visibleVersionIds } from './dependency-service.js';
import { aggregateCompatibility } from './compatibility-aggregator.js';
import { suggestAction } from './recommendation-engine.js';

export const IMPACT_ALGORITHM_VERSION = 'impact-analysis-v1';
const DEFAULT_DEPTH = 6;
const DEFAULT_MAX_NODES = 500;
const DEFAULT_MAX_EDGES = 5000;

export function impactAnalysisView(row: any, extras: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    analysisId: row.id,
    tenantId: row.tenant_id,
    rootVersionId: row.root_version_id,
    requesterId: row.requester_id ?? null,
    status: row.status,
    snapshotAt: iso(row.snapshot_at),
    dependencySnapshotDigest: row.dependency_snapshot_digest ?? null,
    algorithmVersion: row.algorithm_version,
    progress: Number(row.progress ?? 0),
    partial: Boolean(row.partial),
    truncated: Boolean(row.truncated),
    truncationReason: row.truncation_reason ?? null,
    safeToProceed: Boolean(row.safe_to_proceed),
    limits: { edges: Number(row.edge_limit), nodes: Number(row.node_limit), depth: Number(row.depth_limit) },
    createdAt: iso(row.created_at),
    finishedAt: iso(row.finished_at),
    ...extras,
  };
}

function itemView(row: any): Record<string, unknown> {
  return {
    itemId: row.id,
    affectedType: row.affected_type,
    affectedId: row.affected_id,
    affectedVersionId: row.affected_version_id ?? null,
    directness: row.directness,
    path: row.path ?? [],
    compatibility: row.compatibility,
    validationId: row.validation_id ?? null,
    suggestedAction: row.suggested_action,
    reason: row.reason ?? null,
    pinnedDigest: row.pinned_digest ?? null,
  };
}

async function analysisItems(pool: Pool, analysisId: string): Promise<any[]> {
  return (await pool.query('SELECT * FROM impact_analysis_items WHERE analysis_id=$1 ORDER BY directness, affected_type, affected_id', [analysisId])).rows;
}

/** `POST /api/v1/impact-analyses` */
export async function createImpactAnalysis(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const rootVersionId = typeof body.rootVersionId === 'string' && body.rootVersionId.trim() ? body.rootVersionId.trim() : null;
  if (!rootVersionId) throw assetError(422, 'IMPACT_ROOT_REQUIRED', 'rootVersionId is required');
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.impactAnalyze, resourceType: 'impact_analysis', resourceId: rootVersionId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const root = await visibleVersion(pool, { versionId: rootVersionId, scope, principalId: principalIdOf(req), ctx });
  const depth = Math.min(Math.max(Number(body.depth ?? DEFAULT_DEPTH), 1), 12);
  const maxNodes = Math.min(Math.max(Number(body.maxNodes ?? DEFAULT_MAX_NODES), 1), 5000);
  const maxEdges = Math.min(Math.max(Number(body.maxEdges ?? DEFAULT_MAX_EDGES), 1), 20000);
  const analysisId = newId('impact_');
  const inserted = (await pool.query(
    `INSERT INTO impact_analyses
       (id, tenant_id, root_version_id, requester_id, request_id, status, algorithm_version, edge_limit, node_limit, depth_limit)
     VALUES ($1,$2,$3,$4,$5,'PENDING',$6,$7,$8,$9) RETURNING *`,
    [analysisId, root.row.tenant_id, rootVersionId, req?.auth?.userId ?? 'dev', String(req?.id ?? 'impact'), IMPACT_ALGORITHM_VERSION, maxEdges, maxNodes, depth],
  )).rows[0];
  setTimeout(() => { void runImpactAnalysis(pool, analysisId); }, 0);
  return { ...impactAnalysisView(inserted), items: [], affectedAssets: [], suggestions: [], async: true };
}

/** 后台计算（只读资产，写分析表）。 */
export async function runImpactAnalysis(pool: Pool, analysisId: string): Promise<void> {
  const analysis = (await pool.query('SELECT * FROM impact_analyses WHERE id=$1', [analysisId])).rows[0];
  if (!analysis) return;
  try {
    await pool.query("UPDATE impact_analyses SET status='RUNNING', progress=25 WHERE id=$1", [analysisId]);
    const tenant = (await pool.query('SELECT tenant_id FROM asset_definition WHERE id=(SELECT asset_id FROM asset_version WHERE id=$1)', [analysis.root_version_id])).rows[0]?.tenant_id;
    const graph = await buildAuthorizedGraph(pool, {
      rootVersionId: analysis.root_version_id,
      scope: tenant ? [tenant] : null,
      principalId: analysis.requester_id ?? 'analysis',
      direction: 'downstream',
      depth: Number(analysis.depth_limit),
      maxNodes: Number(analysis.node_limit),
      maxEdges: Number(analysis.edge_limit),
    });
    const adjacency = new Map<string, Array<{ target: string; relationType: string }>>();
    for (const edge of graph.edges) adjacency.set(edge.sourceVersionId, [...(adjacency.get(edge.sourceVersionId) ?? []), { target: edge.targetVersionId, relationType: edge.relationType }]);
    const paths = new Map<string, string[]>([[graph.rootVersionId, [graph.rootVersionId]]]);
    const queue = [graph.rootVersionId];
    while (queue.length) {
      const id = queue.shift()!;
      for (const edge of adjacency.get(id) ?? []) {
        if (paths.has(edge.target)) continue;
        paths.set(edge.target, [...(paths.get(id) ?? [id]), edge.target]);
        queue.push(edge.target);
      }
    }
    const assetNodes = graph.nodes.filter((node) => node.versionId !== graph.rootVersionId);
    const compatibility = await aggregateCompatibility(pool, assetNodes.map((node) => node.versionId));
    const items: Array<Record<string, unknown>> = [];
    for (const node of assetNodes) {
      const evidence = compatibility.get(node.versionId) ?? { compatibility: 'UNKNOWN', validationId: null, reason: 'no validation available' };
      const directness = node.distance === 1 ? 'direct' : 'indirect';
      const recommendation = suggestAction({ compatibility: evidence.compatibility as any, affectedType: 'asset_version', directness });
      items.push({
        affectedType: 'asset_version', affectedId: node.versionId, affectedVersionId: node.versionId,
        directness,
        path: (paths.get(node.versionId) ?? [node.versionId]).map((id) => ({ type: 'asset_version', id })),
        compatibility: evidence.compatibility, validationId: evidence.validationId,
        suggestedAction: recommendation.action, reason: recommendation.reason, pinnedDigest: node.contentDigest,
      });
    }
    // Runtime 链路：RolePackage → BuildArtifact → PackageRelease → RuntimeAssignment。
    const versionIds = [graph.rootVersionId, ...assetNodes.map((node) => node.versionId)];
    const packages = (await pool.query(
      `SELECT rp.id, rp.role_id, rp.version_label, rp.content_digest
         FROM role_package_assets rpa
         JOIN role_package rp ON rp.id=rpa.role_package_id
         JOIN role_definition rd ON rd.id=rp.role_id
        WHERE rpa.asset_version_id = ANY($1::text[]) AND rd.tenant_id=$2
        ORDER BY rp.id`,
      [versionIds, analysis.tenant_id],
    )).rows;
    const packageIds = packages.map((row) => row.id);
    const artifacts = packageIds.length ? (await pool.query(
      `SELECT id, role_package_id, content_digest FROM build_artifact WHERE role_package_id = ANY($1::text[]) ORDER BY id`,
      [packageIds],
    )).rows : [];
    const artifactIds = artifacts.map((row) => row.id);
    const releases = artifactIds.length ? (await pool.query(
      `SELECT id, artifact_id, status, content_digest FROM package_release WHERE artifact_id = ANY($1::text[]) ORDER BY id`,
      [artifactIds],
    )).rows : [];
    const releaseIds = releases.map((row) => row.id);
    const assignments = releaseIds.length ? (await pool.query(
      `SELECT a.id, a.runtime_instance_id, a.role_id, a.desired_release_id, a.state FROM runtime_assignments a
        WHERE a.desired_release_id = ANY($1::text[]) ORDER BY a.id`,
      [releaseIds],
    )).rows : [];
    for (const pkg of packages) {
      const recommendation = suggestAction({ compatibility: 'UNKNOWN', affectedType: 'role_package', directness: 'runtime' });
      items.push({
        affectedType: 'role_package', affectedId: pkg.id, affectedVersionId: null, directness: 'runtime',
        path: [{ type: 'role_package', id: pkg.id }], compatibility: 'UNKNOWN', validationId: null,
        suggestedAction: recommendation.action, reason: recommendation.reason, pinnedDigest: pkg.content_digest ?? null,
      });
    }
    for (const artifact of artifacts) {
      const recommendation = suggestAction({ compatibility: 'UNKNOWN', affectedType: 'artifact', directness: 'runtime' });
      items.push({
        affectedType: 'artifact', affectedId: artifact.id, affectedVersionId: null, directness: 'runtime',
        path: [{ type: 'role_package', id: artifact.role_package_id }, { type: 'artifact', id: artifact.id }],
        compatibility: 'UNKNOWN', validationId: null, suggestedAction: recommendation.action, reason: recommendation.reason, pinnedDigest: artifact.content_digest ?? null,
      });
    }
    for (const release of releases) {
      const artifact = artifacts.find((row) => row.id === release.artifact_id);
      const recommendation = suggestAction({ compatibility: 'UNKNOWN', affectedType: 'release', directness: 'runtime' });
      items.push({
        affectedType: 'release', affectedId: release.id, affectedVersionId: null, directness: 'runtime',
        path: [{ type: 'role_package', id: artifact?.role_package_id ?? null }, { type: 'artifact', id: release.artifact_id }, { type: 'release', id: release.id }],
        compatibility: 'UNKNOWN', validationId: null, suggestedAction: recommendation.action, reason: recommendation.reason, pinnedDigest: release.content_digest ?? null,
      });
    }
    for (const assignment of assignments) {
      const release = releases.find((row) => row.id === assignment.desired_release_id);
      const artifact = release ? artifacts.find((row) => row.id === release.artifact_id) : undefined;
      const recommendation = suggestAction({ compatibility: 'UNKNOWN', affectedType: 'assignment', directness: 'runtime' });
      items.push({
        affectedType: 'assignment', affectedId: assignment.id, affectedVersionId: null, directness: 'runtime',
        path: [
          ...(artifact ? [{ type: 'role_package', id: artifact.role_package_id }] : []),
          ...(release ? [{ type: 'artifact', id: release.artifact_id }, { type: 'release', id: release.id }] : []),
          { type: 'assignment', id: assignment.id },
        ],
        compatibility: 'UNKNOWN', validationId: null, suggestedAction: recommendation.action, reason: recommendation.reason, pinnedDigest: null,
      });
    }
    const partial = graph.partial;
    const truncated = graph.truncated;
    const truncationReason = graph.truncationReasons.join(',') || null;
    const safeToProceed = !partial && !truncated && !items.some((item) => item.compatibility === 'INCOMPATIBLE');
    await withTransaction(pool, async (client) => {
      await client.query('DELETE FROM impact_analysis_items WHERE analysis_id=$1', [analysisId]);
      for (const item of items) {
        await client.query(
          `INSERT INTO impact_analysis_items
             (id, analysis_id, tenant_id, affected_type, affected_id, affected_version_id, directness, path,
              compatibility, validation_id, suggested_action, reason, pinned_digest)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)`,
          [newId('iai_'), analysisId, analysis.tenant_id, item.affectedType, item.affectedId, item.affectedVersionId,
            item.directness, JSON.stringify(item.path), item.compatibility, item.validationId, item.suggestedAction,
            item.reason, item.pinnedDigest],
        );
      }
      await client.query(
        `UPDATE impact_analyses
            SET status='COMPLETED', snapshot_at=$2, dependency_snapshot_digest=$3, progress=100,
                partial=$4, truncated=$5, truncation_reason=$6, safe_to_proceed=$7, finished_at=now()
          WHERE id=$1`,
        [analysisId, graph.snapshotAt, graph.dependencySnapshotDigest, partial, truncated, truncationReason, safeToProceed],
      );
    });
  } catch (error: any) {
    await pool.query(
      "UPDATE impact_analyses SET status='FAILED', progress=100, finished_at=now(), truncation_reason=$2 WHERE id=$1",
      [analysisId, error?.code ?? 'IMPACT_ANALYSIS_FAILED'],
    ).catch(() => {});
  }
}

async function loadAnalysis(pool: Pool, analysisId: string): Promise<any> {
  const row = (await pool.query('SELECT * FROM impact_analyses WHERE id=$1', [analysisId])).rows[0];
  if (!row) throw assetError(404, 'IMPACT_ANALYSIS_NOT_FOUND', 'impact analysis not found');
  return row;
}

/** `GET /api/v1/impact-analyses/:id`：读取时再次按当前授权过滤 items。 */
export async function getImpactAnalysis(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const analysisId = String(req.params.id);
  const row = await loadAnalysis(pool, analysisId);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.impactRead, resourceType: 'impact_analysis', resourceId: analysisId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  await visibleVersion(pool, { versionId: row.root_version_id, scope, principalId: principalIdOf(req), ctx });
  const all = await analysisItems(pool, analysisId);
  const assetVersionIds = all.filter((item) => item.affected_type === 'asset_version').map((item) => item.affected_version_id ?? item.affected_id);
  const visible = await visibleVersionIds(pool, assetVersionIds, scope, principalIdOf(req));
  const canSeeRuntime = (scope === null || scope.includes(row.tenant_id)) && hasActionGrant(req, ASSET_ACTIONS.impactReadRuntimeReference);
  const items = all.filter((item) => item.affected_type === 'asset_version'
    ? visible.has(item.affected_version_id ?? item.affected_id)
    : canSeeRuntime);
  const affectedAssets = items.filter((item) => item.affected_type === 'asset_version').map((item) => ({
    assetId: item.affected_id,
    versionId: item.affected_version_id,
    directness: item.directness,
    compatibility: item.compatibility,
    validationId: item.validation_id,
    suggestedAction: item.suggested_action,
    reason: item.reason,
    pinnedDigest: item.pinned_digest,
  }));
  const suggestions = items.filter((item) => item.suggested_action !== 'none').map((item) => ({
    assetId: item.affected_id,
    affectedType: item.affected_type,
    suggestion: item.suggested_action,
    validationId: item.validation_id,
    reason: item.reason,
  }));
  return impactAnalysisView(row, {
    items: items.map(itemView),
    affectedAssets,
    suggestions,
    visibleItemCount: items.length,
    authorizationFiltered: items.length !== all.length,
  });
}

/** `GET /api/v1/impact-analyses` */
export async function listImpactAnalyses(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.impactRead, resourceType: 'impact_analysis' };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  if (scope !== null && !scope.length) return { items: [], nextCursor: null };
  const args: unknown[] = [];
  let where = '';
  if (scope !== null) { args.push(scope); where = `WHERE tenant_id = ANY($${args.length}::text[])`; }
  const limit = parseLimit(query.limit, 50, 200) + 1;
  args.push(limit);
  const rows = (await pool.query(`SELECT * FROM impact_analyses ${where} ORDER BY created_at DESC LIMIT $${args.length}`, args)).rows;
  return {
    items: rows.slice(0, limit - 1).map((row) => impactAnalysisView(row)),
    nextCursor: rows.length > limit - 1 ? String(rows[limit - 2]?.id ?? '') : null,
  };
}
