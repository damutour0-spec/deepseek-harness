/**
 * EAAGP-001 生产端：`resolveRoleClosure` + `POST /api/v1/asset-versions/batch-consume-check`。
 *
 * 依据：`.tasks/review/EAAGP-002/s0-c06-ast-closure.md` §2、`.tasks/review/EAAGP-001/role-closure-contract.json`。
 * 本模块是在既有 S7 `buildAuthorizedGraph` / `dependency_closures` 之上的可调用封装，
 * **不改** `POST /api/v1/dependency-graph` 的请求/响应形状。
 *
 * 2026-11-19 li 裁定（Manager 转达）：
 *   - 多根实现 `rootVersionIds[]`，禁止把 `ownerVersionId` 静默写成 `versionIds[0]`；
 *   - 没有验证证据保持 422 `CLOSURE_INCOMPATIBLE`，失败关闭、不写快照；
 *   - 下列 5 项按现封装接受为残余，不在本轮补齐：复用 `dependency_closures`
 *     （不新建表／migration）、weak 只记录不递归、知识 `aclDigest` 由内容派生、
 *     预算 500/5000 且不进 digest、`closureDigest` 用 C-06 `{nodes, edges}` 形状。
 * C-06 仍为 CHANGES_REQUIRED；本模块不写 002 C。
 *
 * RS-4（2026-12-21）闭包与许可分离（U-08、C-9、C-10）：
 *   - 本模块只解析闭包、计算摘要并持久化不可变快照，**不签发任何本地授权决定**
 *     （旧的本地 guard 消费许可分支已移除）；
 *   - `ast.version.consume` 的许可只由 SEC PEP/PDP 逐根版本决定：PEP 见
 *     `role-closure-pep.ts`，Principal 由服务端从认证上下文派生 12 字段，
 *     真实 Decision 写入 `authorization_decisions`；PDP DENY → 403 `CONSUME_DENIED`，
 *     PDP 不可用 → 503 `AUTHORIZATION_UNAVAILABLE`，均不写快照；
 *   - 请求体里的 5 字段 Principal 摘要（`principalSummary`）、`aclDecision`／
 *     `decisionSummary` 投影与 `decisionId` 等一律在 PEP 之前拒绝；它们只是证据投影，
 *     不能作为授权请求，也不会提交给 PEP；
 *   - `consumeDecisions`／`aclDecisions` 只投影真实 PDP Decision（五字段摘要）；
 *   - 002 仍只调用现有 `POST /api/v1/asset-versions/batch-consume-check`；
 *   - 不新建闭包表、不改 `share_grant` 写入点、不做 U-09 主键切换、不重做 B-1 路由。
 */
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { canonicalJson, digestContent } from '../compiler.js';
import { canonicalRequestHash } from '../canonical-request.js';
import {
  ASSET_ACTIONS,
  AssetRouteContext,
  assetError,
  assetTenantScope,
  authOf,
  principalIdOf,
  requestIdOf,
} from '../assets/identity.js';
import { auditSuccess, bodyOf, iso, withTransaction } from '../slices/shared.js';
import { loadEdgeRows, normalizeRelationType, visibleVersionIds } from './dependency-service.js';
import { detectCycles } from './cycle-detector.js';
import { aggregateCompatibility } from './compatibility-aggregator.js';
import { DEFAULT_MAX_EDGES, DEFAULT_MAX_NODES } from './closure-service.js';
import {
  authorizeClosureConsume,
  deriveClosureConsumePrincipal,
  rejectCallerSuppliedAuthorizationInput,
  type ClosureConsumeDecisionProjection,
} from './role-closure-pep.js';

export const ROLE_CLOSURE_HTTP_PATH = '/api/v1/asset-versions/batch-consume-check';
export const ROLE_CLOSURE_SNAPSHOT_PATH = '/api/v1/asset-closure-snapshots';
export const ROLE_CLOSURE_REQUEST_SCHEMA_VERSION = 'role-closure-request-v1';
export const ROLE_CLOSURE_RESPONSE_SCHEMA_VERSION = 'role-closure-response-v1';
export const ROLE_CLOSURE_SCHEMA_VERSION = 'closure-v1';
export const ROLE_CLOSURE_ALGORITHM_VERSION = 'closure-v1';
export const ROLE_CLOSURE_PURPOSES = Object.freeze(['role_package_create', 'role_package_build_recheck'] as const);
export const ROLE_CLOSURE_MAX_ROOTS = 200;
export const ROLE_CLOSURE_MAX_NODES = DEFAULT_MAX_NODES;
export const ROLE_CLOSURE_MAX_EDGES = DEFAULT_MAX_EDGES;

type QueryDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

type ClosureNode = {
  versionId: string;
  contentDigest: string;
  canonicalKind: string;
  lifecycleStatus: string;
  ownerTenantId: string;
};

type ClosureEdge = {
  sourceVersionId: string;
  targetVersionId: string;
  relationType: string;
};

type VersionRow = {
  id: string;
  asset_id: string;
  content_digest: string;
  status: string;
  eval_status: string | null;
  name: string | null;
  kind: string | null;
  canonical_kind: string | null;
  tenant_id: string;
};

function sha256Canonical(value: unknown): string {
  return 'sha256:' + createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

function sortBy<T>(items: T[], keys: (item: T) => string[]): T[] {
  return [...items].sort((left, right) => {
    const a = keys(left);
    const b = keys(right);
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      const cmp = String(a[index] ?? '').localeCompare(String(b[index] ?? ''));
      if (cmp !== 0) return cmp;
    }
    return 0;
  });
}

export function computeDependencyDigest(input: {
  nodes: ClosureNode[];
  edges: ClosureEdge[];
  knowledgeSnapshots: Array<Record<string, unknown>>;
  compatibilityResults: Array<Record<string, unknown>>;
  aclDecisions: Array<Record<string, unknown>>;
  algorithmVersion?: string;
}): string {
  return sha256Canonical({
    aclDecisions: sortBy(input.aclDecisions, (item) => [String(item.versionId ?? ''), String(item.action ?? '')]),
    algorithmVersion: input.algorithmVersion ?? ROLE_CLOSURE_ALGORITHM_VERSION,
    compatibilityResults: sortBy(input.compatibilityResults, (item) => [String(item.subjectVersionId ?? '')]),
    edges: sortBy(input.edges, (item) => [item.sourceVersionId, item.targetVersionId]),
    knowledgeSnapshots: sortBy(input.knowledgeSnapshots, (item) => [String(item.snapshotId ?? '')]),
    nodes: sortBy(input.nodes, (item) => [item.versionId]),
  });
}

export function computeClosureDigest(nodes: ClosureNode[], edges: ClosureEdge[]): string {
  return sha256Canonical({
    edges: sortBy(edges, (item) => [item.sourceVersionId, item.targetVersionId]),
    nodes: sortBy(nodes, (item) => [item.versionId]),
  });
}

/** 复用表无 root 数组列：把请求根的次序标注在持久化 nodes 上，读回时剥掉，不进入响应或 digest。 */
const ROOT_INDEX_KEY = '__roleClosureRootIndex';

type PersistedClosureNode = ClosureNode & { [ROOT_INDEX_KEY]?: number };

function persistNodesForStorage(nodes: ClosureNode[], rootVersionIds: string[]): PersistedClosureNode[] {
  const indexById = new Map(rootVersionIds.map((id, index) => [id, index]));
  return nodes.map((node) => {
    if (!indexById.has(node.versionId)) return { ...node };
    return { ...node, [ROOT_INDEX_KEY]: indexById.get(node.versionId) as number };
  });
}

function loadPersistedNodes(raw: unknown, fallbackOwnerVersionId?: string): { nodes: ClosureNode[]; rootVersionIds: string[] } {
  const items = Array.isArray(raw) ? raw : [];
  const roots: Array<{ id: string; index: number }> = [];
  const nodes: ClosureNode[] = items.map((item) => {
    const record = item && typeof item === 'object' ? { ...(item as Record<string, unknown>) } : {};
    const index = record[ROOT_INDEX_KEY];
    delete record[ROOT_INDEX_KEY];
    const node = {
      versionId: String(record.versionId ?? ''),
      contentDigest: String(record.contentDigest ?? ''),
      canonicalKind: String(record.canonicalKind ?? ''),
      lifecycleStatus: String(record.lifecycleStatus ?? ''),
      ownerTenantId: String(record.ownerTenantId ?? ''),
    };
    if (typeof index === 'number' && Number.isInteger(index) && node.versionId) {
      roots.push({ id: node.versionId, index });
    }
    return node;
  });
  roots.sort((left, right) => (left.index - right.index) || left.id.localeCompare(right.id));
  const rootVersionIds = roots.map((item) => item.id);
  if (!rootVersionIds.length && fallbackOwnerVersionId) {
    return { nodes, rootVersionIds: [fallbackOwnerVersionId] };
  }
  return { nodes, rootVersionIds };
}

function ownerVersionIdOf(rootVersionIds: string[]): string | undefined {
  return rootVersionIds.length === 1 ? rootVersionIds[0] : undefined;
}


export function closureSnapshotIdOf(dependencyDigest: string): string {
  const hex = dependencyDigest.startsWith('sha256:') ? dependencyDigest.slice('sha256:'.length) : dependencyDigest;
  return `dcs_${hex.slice(0, 16)}`;
}

function isExactVersionId(value: string): boolean {
  if (!value || /[\*\?]/.test(value)) return false;
  if (/(^|@)(latest|stable)$/i.test(value)) return false;
  return true;
}

function requireAuthentication(req: any): void {
  if (process.env.AUTH_DISABLED === 'true') return;
  const auth = authOf(req);
  const hasActor = Boolean(auth.userId || auth.nodeId || auth.serviceId);
  if (!hasActor) throw assetError(401, 'AUTHENTICATION_REQUIRED', 'authentication is required to resolve a role closure');
}

function selectedTenantOf(req: any, scope: string[] | null): string {
  const auth = authOf(req);
  const selected = typeof auth.defaultTenantId === 'string' && auth.defaultTenantId.trim()
    ? auth.defaultTenantId.trim()
    : (Array.isArray(auth.tenantIds) && typeof auth.tenantIds[0] === 'string' ? String(auth.tenantIds[0]).trim() : '');
  if (scope !== null && scope.length && selected && !scope.includes(selected)) {
    throw assetError(400, 'PRINCIPAL_TENANT_SELECTION_INVALID', 'selectedTenantId must be a member of tenantIds');
  }
  return selected || scope?.[0] || 'default';
}

async function loadVersionRows(db: QueryDb, ids: string[]): Promise<Map<string, VersionRow>> {
  if (!ids.length) return new Map();
  const rows = (await db.query(
    `SELECT av.id, av.asset_id, av.content_digest, av.status, av.eval_status, ad.name, ad.kind, ad.canonical_kind, ad.tenant_id
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
      WHERE av.id = ANY($1::text[])`,
    [ids],
  )).rows as VersionRow[];
  return new Map(rows.map((row) => [row.id, row]));
}

function nodeFromRow(row: VersionRow): ClosureNode {
  return {
    versionId: row.id,
    contentDigest: row.content_digest ?? '',
    canonicalKind: String(row.canonical_kind ?? row.kind ?? 'unknown').toLowerCase(),
    lifecycleStatus: row.status ?? 'ACTIVE',
    ownerTenantId: row.tenant_id,
  };
}

async function loadKnowledgeSnapshots(db: QueryDb, ids: string[]): Promise<Array<{ snapshotId: string; contentDigest: string; aclDigest: string }>> {
  if (!ids.length) return [];
  const rows = (await db.query(
    `SELECT id, content_digest FROM knowledge_studio_snapshots WHERE id = ANY($1::text[])`,
    [ids],
  )).rows;
  const byId = new Map(rows.map((row: any) => [row.id, row]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) {
    throw assetError(422, 'CLOSURE_MISSING_TARGET', 'one or more knowledgeSnapshotIds do not exist', { missing });
  }
  return ids.map((id) => {
    const row = byId.get(id);
    const contentDigest = String(row.content_digest ?? '');
    return {
      snapshotId: id,
      contentDigest,
      // 知识 ACL 摘要尚无独立列：用内容摘要派生（li 2026-11-19 接受为残余，本轮不改算法）。
      aclDigest: digestContent({ snapshotId: id, contentDigest }),
    };
  });
}

function parseRequest(req: any): {
  schemaVersion: string;
  versionIds: string[];
  knowledgeSnapshotIds: string[];
  consumerContext: { rolePackageId: string; purpose: string };
  requestId: string;
  reported: { closureDigest?: string; dependencyDigest?: string; closureSnapshotId?: string };
} {
  const body = bodyOf(req);
  if (!body || typeof body !== 'object') {
    throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'a JSON object body is required');
  }
  // RS-4：自报身份／5 字段 Principal 投影与 Decision 投影在 PEP 之前拒绝。
  rejectCallerSuppliedAuthorizationInput(body);
  const schemaVersion = typeof body.schemaVersion === 'string' ? body.schemaVersion.trim() : '';
  if (!schemaVersion) throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'schemaVersion is required');
  if (schemaVersion !== ROLE_CLOSURE_REQUEST_SCHEMA_VERSION) {
    throw assetError(422, 'CLOSURE_SCHEMA_UNSUPPORTED', `unsupported schemaVersion ${schemaVersion}`);
  }

  const rawIds = Array.isArray(body.versionIds) ? body.versionIds : null;
  if (!rawIds || !rawIds.length) throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'versionIds must contain at least one exact AssetVersion id');
  if (rawIds.length > ROLE_CLOSURE_MAX_ROOTS) {
    throw assetError(422, 'CLOSURE_REQUEST_INVALID', `versionIds exceed the limit ${ROLE_CLOSURE_MAX_ROOTS}`);
  }
  const versionIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawIds) {
    if (typeof raw !== 'string' || !raw.trim()) {
      throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'versionIds must be non-empty strings');
    }
    const id = raw.trim();
    if (!isExactVersionId(id)) throw assetError(422, 'EXACT_VERSION_REQUIRED', `version id ${id} must be an exact frozen AssetVersion`);
    if (seen.has(id)) continue;
    seen.add(id);
    versionIds.push(id);
  }

  const knowledgeRaw = body.knowledgeSnapshotIds === undefined || body.knowledgeSnapshotIds === null
    ? []
    : body.knowledgeSnapshotIds;
  if (!Array.isArray(knowledgeRaw) || knowledgeRaw.some((item) => typeof item !== 'string' || !item.trim())) {
    throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'knowledgeSnapshotIds must be an array of strings');
  }
  const knowledgeSnapshotIds = [...new Set(knowledgeRaw.map((item: string) => item.trim()))];

  const consumerContext = body.consumerContext;
  if (!consumerContext || typeof consumerContext !== 'object') {
    throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'consumerContext is required');
  }
  const rolePackageId = typeof consumerContext.rolePackageId === 'string' ? consumerContext.rolePackageId.trim() : '';
  const purpose = typeof consumerContext.purpose === 'string' ? consumerContext.purpose.trim() : '';
  if (!rolePackageId) throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'consumerContext.rolePackageId is required');
  if (!(ROLE_CLOSURE_PURPOSES as readonly string[]).includes(purpose)) {
    throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'consumerContext.purpose must be role_package_create or role_package_build_recheck');
  }

  const requestId = typeof body.requestId === 'string' && body.requestId.trim()
    ? body.requestId.trim()
    : requestIdOf(req);
  if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
    throw assetError(422, 'CLOSURE_REQUEST_INVALID', 'requestId is required');
  }

  const reported: { closureDigest?: string; dependencyDigest?: string; closureSnapshotId?: string } = {};
  if (typeof body.closureDigest === 'string') reported.closureDigest = body.closureDigest;
  if (typeof body.dependencyDigest === 'string') reported.dependencyDigest = body.dependencyDigest;
  if (typeof body.closureSnapshotId === 'string') reported.closureSnapshotId = body.closureSnapshotId;
  if (body.dependencyClosure && typeof body.dependencyClosure === 'object') {
    const self = body.dependencyClosure as Record<string, unknown>;
    if (typeof self.dependencyDigest === 'string' && !reported.dependencyDigest) reported.dependencyDigest = self.dependencyDigest;
    if (typeof self.closureDigest === 'string' && !reported.closureDigest) reported.closureDigest = self.closureDigest;
    if (typeof self.closureSnapshotId === 'string' && !reported.closureSnapshotId) reported.closureSnapshotId = self.closureSnapshotId;
  }

  return {
    schemaVersion,
    versionIds,
    knowledgeSnapshotIds,
    consumerContext: { rolePackageId, purpose },
    requestId,
    reported,
  };
}

async function walkClosure(
  db: QueryDb,
  roots: string[],
  scope: string[] | null,
  principalId: string,
): Promise<{ nodes: ClosureNode[]; edges: ClosureEdge[] }> {
  const allEdges = await loadEdgeRows(db, ROLE_CLOSURE_MAX_EDGES);
  if (allEdges.length > ROLE_CLOSURE_MAX_EDGES) {
    throw assetError(422, 'CLOSURE_INCOMPLETE', 'dependency edge budget exhausted', { maxEdges: ROLE_CLOSURE_MAX_EDGES });
  }

  const outgoing = new Map<string, Array<{ target: string; relationType: string }>>();
  for (const row of allEdges) {
    const relationType = normalizeRelationType(row);
    const list = outgoing.get(row.source_version_id) ?? [];
    list.push({ target: row.target_version_id, relationType });
    outgoing.set(row.source_version_id, list);
  }

  const rootRows = await loadVersionRows(db, roots);
  for (const root of roots) {
    if (!rootRows.has(root)) throw assetError(422, 'CLOSURE_MISSING_TARGET', `root version ${root} was not found`);
  }
  const rootVisible = await visibleVersionIds(db, roots, scope, principalId);
  const hiddenRoots = roots.filter((id) => !rootVisible.has(id));
  if (hiddenRoots.length) {
    throw assetError(422, 'CLOSURE_INCOMPLETE', 'one or more root versions are not visible to the caller', { hiddenRoots });
  }

  const nodes = new Map<string, ClosureNode>();
  const edges: ClosureEdge[] = [];
  const seenEdges = new Set<string>();

  const addNode = (row: VersionRow): void => {
    if (nodes.has(row.id)) return;
    if (nodes.size >= ROLE_CLOSURE_MAX_NODES) {
      throw assetError(422, 'CLOSURE_INCOMPLETE', 'dependency node budget exhausted', { maxNodes: ROLE_CLOSURE_MAX_NODES });
    }
    nodes.set(row.id, nodeFromRow(row));
  };

  for (const root of roots) addNode(rootRows.get(root)!);

  const queue = [...roots];
  const queued = new Set(queue);
  while (queue.length) {
    const current = queue.shift()!;
    for (const edge of outgoing.get(current) ?? []) {
      const relationType = edge.relationType;
      const recurse = relationType === 'hard' || relationType === 'derived';
      if (!recurse && relationType !== 'weak') continue;

      const targetRows = await loadVersionRows(db, [edge.target]);
      const targetRow = targetRows.get(edge.target);
      if (!targetRow) {
        if (recurse) throw assetError(422, 'CLOSURE_MISSING_TARGET', `dependency target ${edge.target} was not found`);
        continue;
      }
      const visible = await visibleVersionIds(db, [edge.target], scope, principalId);
      if (!visible.has(edge.target)) {
        if (recurse) {
          throw assetError(422, 'CLOSURE_INCOMPLETE', `dependency ${edge.target} is not visible to the caller`);
        }
        continue;
      }

      const key = `${current}->${edge.target}:${relationType}`;
      if (!seenEdges.has(key)) {
        seenEdges.add(key);
        edges.push({ sourceVersionId: current, targetVersionId: edge.target, relationType });
      }
      addNode(targetRow);
      if (recurse && !queued.has(edge.target)) {
        queued.add(edge.target);
        queue.push(edge.target);
      }
    }
  }

  const hardEdges = edges.filter((edge) => edge.relationType === 'hard');
  const hardCycles = detectCycles(hardEdges, roots).filter((cycle) => cycle.cycleType === 'hard');
  if (hardCycles.length) {
    throw assetError(422, 'CLOSURE_CYCLE', 'hard dependency cycle is not allowed', { cyclePath: hardCycles[0].path });
  }

  return {
    nodes: sortBy([...nodes.values()], (item) => [item.versionId]),
    edges: sortBy(edges, (item) => [item.sourceVersionId, item.targetVersionId, item.relationType]),
  };
}

/**
 * 生产函数：从认证上下文解析授权依赖闭包并持久化不可变快照。
 * HTTP 入口为 `POST /api/v1/asset-versions/batch-consume-check`。
 * 闭包解析不签发许可；`ast.version.consume` 由 `role-closure-pep.ts` 里的 SEC PEP/PDP 逐根决定。
 */
export async function resolveRoleClosure(pool: Pool, req: any): Promise<Record<string, unknown>> {
  requireAuthentication(req);
  const input = parseRequest(req);
  const rootVersionIds = [...input.versionIds];
  const ctx: AssetRouteContext = {
    action: ASSET_ACTIONS.versionConsume,
    resourceType: 'role_closure',
    resourceId: rootVersionIds.join(','),
  };
  const scope = assetTenantScope(req, bodyOf(req).tenantId, ctx);
  const selectedTenantId = selectedTenantOf(req, scope);
  const principalId = principalIdOf(req);
  const authDisabled = process.env.AUTH_DISABLED === 'true';
  // 服务端从认证上下文派生 12 字段 Principal；请求体自报身份已在 parseRequest 拒绝。
  const principal = deriveClosureConsumePrincipal(req, selectedTenantId);
  if (!authDisabled && !principal) {
    throw assetError(401, 'AUTHENTICATION_REQUIRED', 'authentication is required to resolve a role closure');
  }

  const { nodes, edges } = await walkClosure(pool, input.versionIds, scope, principalId);
  const nodeRows = await loadVersionRows(pool, nodes.map((node) => node.versionId));

  for (const node of nodes) {
    const row = nodeRows.get(node.versionId);
    if (!row) throw assetError(422, 'CLOSURE_MISSING_TARGET', `version ${node.versionId} disappeared during resolution`);
    if (String(row.status ?? 'ACTIVE') === 'DEPRECATED') {
      throw assetError(422, 'DEPRECATED_VERSION', `version ${node.versionId} is deprecated`);
    }
    if (String(row.eval_status ?? '') !== 'passed') {
      throw assetError(422, 'EVALUATION_INVALID', `version ${node.versionId} does not have valid evaluation evidence`);
    }
  }

  const compatibility = await aggregateCompatibility(pool, nodes.map((node) => node.versionId));
  const compatibilityResults = nodes.map((node) => {
    const item = compatibility.get(node.versionId);
    const result = item?.compatibility === 'COMPATIBLE'
      ? 'compatible'
      : item?.compatibility === 'INCOMPATIBLE'
        ? 'incompatible'
        : 'unknown';
    return {
      subjectVersionId: node.versionId,
      validationId: item?.validationId ?? null,
      result,
      validatorVersion: item?.validatorVersion ?? null,
    };
  });
  const blocking = compatibilityResults.filter((item) => item.result !== 'compatible');
  if (blocking.length) {
    throw assetError(422, 'CLOSURE_INCOMPATIBLE', 'closure contains incompatible or unknown compatibility results', {
      subjects: blocking.map((item) => item.subjectVersionId),
    });
  }

  const knowledgeSnapshots = await loadKnowledgeSnapshots(pool, input.knowledgeSnapshotIds);

  // RS-4：消费许可只由 SEC PEP/PDP 对 ast.version.consume 逐根决定；
  // 解析器不再生成本地许可。AUTH_DISABLED 仅本地开发放行（生产配置禁止），不伪造 PDP Decision。
  const routeTemplate = (() => {
    const template = (req as any)?.routeOptions?.url ?? (req as any)?.routerPath;
    return typeof template === 'string' && template.startsWith('/') ? template : ROLE_CLOSURE_HTTP_PATH;
  })();
  let consumeDecisions: ClosureConsumeDecisionProjection[] = [];
  let aclDecisions: Array<Record<string, unknown>> = [];
  if (!authDisabled && principal) {
    const targets = input.versionIds.map((versionId) => ({
      versionId,
      ownerTenantId: String(nodeRows.get(versionId)?.tenant_id ?? ''),
    }));
    const requestHash = canonicalRequestHash({
      method: 'POST',
      routeTemplate,
      pathParameters: (req?.params as Record<string, unknown>) ?? {},
      query: (req?.query as Record<string, unknown>) ?? {},
      body: {
        schemaVersion: input.schemaVersion,
        versionIds: input.versionIds,
        knowledgeSnapshotIds: input.knowledgeSnapshotIds,
        consumerContext: input.consumerContext,
        requestId: input.requestId,
        selectedTenantId,
      },
    });
    const pep = await authorizeClosureConsume(pool, req, { principal, targets, requestHash, scopeTenants: scope });
    consumeDecisions = pep.consumeDecisions;
    aclDecisions = pep.aclDecisions as unknown as Array<Record<string, unknown>>;
  }

  const evaluationEvidence = nodes.map((node) => {
    const row = nodeRows.get(node.versionId)!;
    return {
      versionId: node.versionId,
      evaluationId: null,
      status: row.eval_status ?? 'unknown',
      digest: digestContent({ versionId: node.versionId, evalStatus: row.eval_status ?? null, contentDigest: node.contentDigest }),
    };
  });

  const dependencyDigest = computeDependencyDigest({
    nodes,
    edges,
    knowledgeSnapshots,
    compatibilityResults,
    aclDecisions,
    algorithmVersion: ROLE_CLOSURE_ALGORITHM_VERSION,
  });
  const closureDigest = computeClosureDigest(nodes, edges);
  const closureSnapshotId = closureSnapshotIdOf(dependencyDigest);

  const reported = input.reported;
  if (
    (reported.dependencyDigest && reported.dependencyDigest !== dependencyDigest)
    || (reported.closureDigest && reported.closureDigest !== closureDigest)
    || (reported.closureSnapshotId && reported.closureSnapshotId !== closureSnapshotId)
  ) {
    throw assetError(409, 'CLOSURE_MISMATCH', 'client-reported closure does not match the authoritative snapshot');
  }

  const resolvedAt = new Date();
  const ownerVersionId = ownerVersionIdOf(rootVersionIds);
  const snapshot: Record<string, unknown> = {
    closureSnapshotId,
    closureSchemaVersion: ROLE_CLOSURE_SCHEMA_VERSION,
    resolvedAt: resolvedAt.toISOString(),
    dependencyDigest,
    rootVersionIds,
    closureDigest,
    nodes,
    edges,
    knowledgeSnapshots,
    compatibilityResults,
    aclDecisions,
    evaluationEvidence,
    algorithmVersion: ROLE_CLOSURE_ALGORITHM_VERSION,
    partial: false,
    truncated: false,
  };
  if (ownerVersionId !== undefined) snapshot.ownerVersionId = ownerVersionId;

  try {
    await withTransaction(pool, async (client) => {
      const existing = (await client.query('SELECT * FROM dependency_closures WHERE id=$1', [closureSnapshotId])).rows[0];
      if (existing) {
        if (existing.dependency_digest !== dependencyDigest) {
          throw assetError(500, 'CLOSURE_SNAPSHOT_PERSIST_FAILED', 'closureSnapshotId collided with a different digest');
        }
        return;
      }
      await client.query(
        `INSERT INTO dependency_closures
           (id, tenant_id, owner_version_id, closure_schema_version, resolved_at, dependency_digest, closure_digest,
            knowledge_snapshots, compatibility_results, acl_decisions, nodes, edges, algorithm_version, partial, truncated, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13,false,false,$14)
         ON CONFLICT (id) DO NOTHING`,
        [
          closureSnapshotId,
          selectedTenantId,
          rootVersionIds[0],
          ROLE_CLOSURE_SCHEMA_VERSION,
          resolvedAt.toISOString(),
          dependencyDigest,
          closureDigest,
          JSON.stringify(knowledgeSnapshots),
          JSON.stringify(compatibilityResults),
          JSON.stringify(aclDecisions),
          JSON.stringify(persistNodesForStorage(nodes, rootVersionIds)),
          JSON.stringify(edges),
          ROLE_CLOSURE_ALGORITHM_VERSION,
          principalId,
        ],
      );
      await auditSuccess(client, req, {
        tenantId: selectedTenantId,
        action: ASSET_ACTIONS.versionConsume,
        resourceType: 'role_closure',
        resourceId: closureSnapshotId,
        reasonCode: 'ROLE_CLOSURE_RESOLVED',
        ...(consumeDecisions[0]
          ? {
              decisionId: consumeDecisions[0].decisionId,
              policyVersion: consumeDecisions[0].policyVersion,
              policyDigest: consumeDecisions[0].policyDigest,
            }
          : {}),
        payload: {
          requestId: input.requestId,
          rolePackageId: input.consumerContext.rolePackageId,
          purpose: input.consumerContext.purpose,
          rootVersionIds,
          dependencyDigest,
          closureSnapshotId,
          nodeCount: nodes.length,
          edgeCount: edges.length,
          consumeDecisionIds: consumeDecisions.map((item) => item.decisionId),
        },
      });
    });
  } catch (error: any) {
    if (error?.code === 'CLOSURE_SNAPSHOT_PERSIST_FAILED' || error?.status) throw error;
    throw assetError(500, 'CLOSURE_SNAPSHOT_PERSIST_FAILED', 'failed to persist the role closure snapshot', {
      cause: error?.code ?? error?.message,
    });
  }

  return {
    schemaVersion: ROLE_CLOSURE_RESPONSE_SCHEMA_VERSION,
    allowed: true,
    closureSnapshot: snapshot,
    consumeDecisions,
    requestId: input.requestId,
  };
}

/** `GET /api/v1/asset-closure-snapshots/:id`：回查已持久化的权威快照并允许复算 digest。 */
export async function getRoleClosureSnapshot(pool: Pool, req: any): Promise<Record<string, unknown>> {
  requireAuthentication(req);
  const id = String(req.params.id ?? '');
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.dependencyReadGraph, resourceType: 'role_closure', resourceId: id };
  const scope = assetTenantScope(req, (req.query as any)?.tenantId, ctx);
  const row = (await pool.query('SELECT * FROM dependency_closures WHERE id=$1', [id])).rows[0];
  if (!row) throw assetError(404, 'DEPENDENCY_CLOSURE_NOT_FOUND', 'role closure snapshot not found');
  if (scope !== null && !scope.includes(row.tenant_id)) {
    throw assetError(404, 'DEPENDENCY_CLOSURE_NOT_FOUND', 'role closure snapshot not found');
  }
  const loaded = loadPersistedNodes(row.nodes, row.owner_version_id);
  const nodes = loaded.nodes;
  const visible = await visibleVersionIds(pool, nodes.map((node) => node.versionId), scope, principalIdOf(req));
  const visibleNodes = nodes.filter((node) => visible.has(node.versionId));
  const visibleIds = new Set(visibleNodes.map((node) => node.versionId));
  const visibleRootVersionIds = loaded.rootVersionIds.filter((id) => visibleIds.has(id));
  const edges = ((row.edges ?? []) as ClosureEdge[]).filter((edge) => visibleIds.has(edge.sourceVersionId) && visibleIds.has(edge.targetVersionId));
  const recomputed = computeDependencyDigest({
    nodes: visibleNodes,
    edges,
    knowledgeSnapshots: row.knowledge_snapshots ?? [],
    compatibilityResults: row.compatibility_results ?? [],
    aclDecisions: row.acl_decisions ?? [],
    algorithmVersion: row.algorithm_version ?? ROLE_CLOSURE_ALGORITHM_VERSION,
  });
  const closureSnapshot: Record<string, unknown> = {
    closureSnapshotId: row.id,
    closureSchemaVersion: row.closure_schema_version,
    resolvedAt: iso(row.resolved_at),
    dependencyDigest: row.dependency_digest,
    rootVersionIds: visibleRootVersionIds,
    closureDigest: row.closure_digest,
    nodes: visibleNodes,
    edges,
    knowledgeSnapshots: row.knowledge_snapshots ?? [],
    compatibilityResults: row.compatibility_results ?? [],
    aclDecisions: row.acl_decisions ?? [],
    algorithmVersion: row.algorithm_version,
    partial: Boolean(row.partial) || visibleNodes.length !== nodes.length,
    truncated: Boolean(row.truncated),
  };
  // 多根时不以列上的单个 owner_version_id 冒充唯一根；仅当持久化根集合本身是单根时回写。
  const ownerVersionId = ownerVersionIdOf(loaded.rootVersionIds);
  if (ownerVersionId !== undefined && visibleIds.has(ownerVersionId)) {
    closureSnapshot.ownerVersionId = ownerVersionId;
  }
  return {
    schemaVersion: ROLE_CLOSURE_RESPONSE_SCHEMA_VERSION,
    closureSnapshot,
    recomputedDependencyDigest: recomputed,
    requestId: requestIdOf(req),
  };
}

export const __testing = { sha256Canonical, isExactVersionId };
