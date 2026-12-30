// P1-5：Runtime Provider Resolve（契约 §4 的 10 个检查点，fail-closed）。
//
// 契约依据：docs/contracts/phase2-p1-manifest-knowledge-context.md §4；ADR-0016。
// 一句话语义：Manifest 只固定引用；正文由 Provider 在运行期按**当前 Session/Task 授权**解析，
// **每次**检索都过 RIT（P1）→ Session（P2）→ Lease/纪元（P3）→ Manifest Entry 逐字匹配（P4/P5）
// → Grant（P6）→ Subscription（P7）→ PDP（P8）→ Provider + ACL + 反伪造（P9）→ 审计（P10）。
//
// 边界：
//   - 不写资产/构建/Provider 定义表；只读 Manifest/Session/Grant/知识构建事实，写
//     `authorization_decisions` 与 `runtime_audit_event`；
//   - 不伪造 Provider 事实：返回的 assetVersionId/indexBuildId/providerRef 一律来自**已签名 Manifest**
//     与服务端构建/绑定记录，Provider 只提供 chunk 与来源；
//   - 本端点只服务运行侧（RIT）。**不**接受 human JWT/body.principal 自报身份；shadow 模式不适用于本端点
//     （新端点没有 P0 兼容负担，缺 RIT 直接 401，见 §4.2 P1）。
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import { buildPrincipal, evaluateDecision } from '../pdp.js';
import { grantSnapshotForSession, isGrantFailure, type GrantSessionSnapshot } from '../market/grant.js';
import { assertSubscriptionForSession } from '../market/subscription.js';
import { defaultRagFlowAdapter, RagFlowError, type RagflowAdapter } from '../integrations/ragflow-adapter.js';
import { manifestLinesFromArtifact, KNOWLEDGE_DIGEST_PATTERN } from '../knowledge/knowledge-contract.js';
import { indexBuildModeOf, type KnowledgeIndexBuildMode } from '../knowledge/index-build-service.js';
import {
  evaluateKnowledgeEvidence,
  resolveKnowledgeRelevancePolicy,
  warnInvalidKnowledgeRelevanceConfig,
  type KnowledgeEvidenceRefusal,
  type KnowledgeRelevanceEcho,
} from '../knowledge/relevance-gate.js';
import { assertProviderBindingForSession, loadContextProviderBinding } from '../context/context-provider-version.js';
import { resolveContextProvider } from '../context-service.js';
import { CONTEXT_RESOLVE_ACTION, contextResolveResource } from '../context/context-access.js';
import {
  attachRuntimeIdentityToRequest,
  authorizeRuntimeOperation,
  runtimeIdentityAuthContext,
  type RuntimeRequestLike,
} from '../runtime-identity/pep.js';
import { legacyRuntimeActorOf, recordRuntimeAuditEvent, type RuntimeActor } from '../runtime-identity/audit.js';
import { RUNTIME_IDENTITY_RESOLVE_AUDIENCE, type RuntimeIdentityScope } from '../runtime-identity/claims.js';
import { declareEndpointAudience } from '../runtime-identity/audience-registry.js';
import { RUNTIME_IDENTITY_SCOPE_REQUIRED } from '../runtime-identity/authority.js';
import { getSessionWithManifest, type SessionWithManifest } from './session-store.js';
import { isReferenceEntryType, parseAccessScope, type ManifestEntry } from './session-manifest.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const RUNTIME_RESOLVE_PATH = '/api/v1/runtime/resolve';
export const RUNTIME_RESOLVE_SCHEMA_VERSION = 'eaagp.runtime-resolve/v1';
export const RUNTIME_RESOLVE_RESULT_SCHEMA_VERSION = 'eaagp.runtime-resolve-result/v1';
/** RIT 受众（`RUNTIME_IDENTITY_AUDIENCES` 已登记；G1-B 在端点受众注册表显式登记）。 */
export const RUNTIME_RESOLVE_AUDIENCE = RUNTIME_IDENTITY_RESOLVE_AUDIENCE;

export const KNOWLEDGE_RETRIEVE_ACTION = 'knowledge.retrieve';
export const knowledgeRetrieveResource = (assetId: string, versionLabel: string): string => `knowledge:${assetId}@${versionLabel}`;

/** 契约 §4.2 P2：只有这些会话状态允许解析。 */
export const RUNTIME_RESOLVE_SESSION_STATUSES = Object.freeze([
  'MANIFEST_READY', 'LOADING', 'READY', 'DEGRADED_READY', 'ACTIVE',
] as const);

export const RUNTIME_RESOLVE_ERROR_CODES = Object.freeze({
  REQUEST_INVALID: 'RT_REQUEST_INVALID',
  SESSION_NOT_ACTIVE: 'RT_SESSION_NOT_ACTIVE',
  LEASE_EXPIRED: 'RT_LEASE_EXPIRED',
  REVOCATION_EPOCH_STALE: 'RT_REVOCATION_EPOCH_STALE',
  ENTRY_NOT_IN_SESSION: 'RT_ENTRY_NOT_IN_SESSION',
  ENTRY_VERSION_MISMATCH: 'RT_ENTRY_VERSION_MISMATCH',
  ENTRY_DELIVERY_UNSUPPORTED: 'RT_ENTRY_DELIVERY_UNSUPPORTED',
  PROVIDER_RESULT_MISMATCH: 'RT_PROVIDER_RESULT_MISMATCH',
  PROVIDER_RESULT_INVALID: 'RT_PROVIDER_RESULT_INVALID',
  AUDIT_UNAVAILABLE: 'RT_AUDIT_UNAVAILABLE',
  KNOWLEDGE_ACCESS_DENIED: 'KNOWLEDGE_ACCESS_DENIED',
  CONTEXT_RESOLVE_DENIED: 'CONTEXT_RESOLVE_DENIED',
  KNOWLEDGE_PROVIDER_UNAVAILABLE: 'KNOWLEDGE_PROVIDER_UNAVAILABLE',
  KNOWLEDGE_PROVIDER_DENIED: 'KNOWLEDGE_PROVIDER_DENIED',
  CONTEXT_PROVIDER_DENIED: 'CONTEXT_PROVIDER_ACCESS_DENIED',
  CONTEXT_PROVIDER_UNAVAILABLE: 'CONTEXT_PROVIDER_UNAVAILABLE',
} as const);

export type RuntimeResolveKind = 'KNOWLEDGE_SEARCH' | 'CONTEXT_RESOLVE';

export interface RuntimeResolveRequest {
  schemaVersion: string;
  sessionId: string;
  taskId: string | null;
  entryRef: string;
  assetVersionId: string;
  indexBuildId: string | null;
  kind: RuntimeResolveKind;
  request: {
    query: string | null;
    topK: number | null;
    documentIds: string[] | null;
    section: string | null;
    tokenBudget: number | null;
    facts?: unknown[];
  };
}

export interface RuntimeResolveItem {
  chunkId: string;
  section: string | null;
  title: string | null;
  text: string | null;
  sourceRef: string;
  sourceVersion: string | null;
  contentDigest: string;
  assetVersionId: string;
  indexBuildId: string | null;
  /** 契约 §4.4：Provider 回显逐字匹配（值来自已签名 Entry，不采信 Provider 自报）。 */
  providerRef?: string;
  locator: Record<string, unknown>;
  score?: number | null;
}

export interface RuntimeResolveResult {
  schemaVersion: string;
  entryRef: string;
  assetVersionId: string;
  indexBuildId: string | null;
  providerRef: string;
  delivery: 'REFERENCE';
  assetDigest: string;
  dataComplete: boolean;
  items: RuntimeResolveItem[];
  limitations: string[];
  deniedCount: number;
  contextHash: string;
  decisionId: string;
  auditId: string;
  observedAt: string;
  expiresAt: string | null;
  /**
   * D1-3：证据不足拒答信号（KNOWLEDGE_SEARCH 且拒答时非空）。
   * 只在 `dataComplete=false` / `limitations` 含 `EVIDENCE_INSUFFICIENT` 时出现。
   */
  refusal?: KnowledgeEvidenceRefusal | null;
  /** D1-3：策略版本/阈值/得分回显（KNOWLEDGE_SEARCH 始终回显，便于校准与审计）。 */
  relevance?: KnowledgeRelevanceEcho | null;
}

export interface ResolveRuntimeReferenceDeps {
  pool: Pool | Db;
  req: RuntimeRequestLike & { body?: unknown; params?: unknown; id?: string };
  env?: NodeJS.ProcessEnv;
  now?: Date;
  /** DI：RAGFlow Adapter（缺省按 env 构造；测试注入确定性 mock/故障 mock）。 */
  adapter?: RagflowAdapter;
}

export interface RuntimeResolveDomainError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  /** true = 本错误已完成 DENY 审计（避免重复写行）。 */
  auditRecorded?: boolean;
}

export function runtimeResolveError(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): RuntimeResolveDomainError {
  return Object.assign(new Error(message), { status, code, ...(details ? { details } : {}) }) as RuntimeResolveDomainError;
}

const isNonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const asObject = (value: unknown): Record<string, any> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null;

/** 请求体结构校验（422）。此处失败发生在 P1 之前，不触达任何 Provider。 */
export function normalizeRuntimeResolveRequest(raw: unknown): RuntimeResolveRequest {
  const body = asObject(raw);
  if (!body) throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'request body must be a JSON object');
  if (body.schemaVersion !== RUNTIME_RESOLVE_SCHEMA_VERSION) {
    throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID,
      `schemaVersion must equal ${RUNTIME_RESOLVE_SCHEMA_VERSION}`, { schemaVersion: body.schemaVersion ?? null });
  }
  const kind = body.kind;
  if (kind !== 'KNOWLEDGE_SEARCH' && kind !== 'CONTEXT_RESOLVE') {
    throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID,
      'kind must be KNOWLEDGE_SEARCH or CONTEXT_RESOLVE', { kind: kind ?? null });
  }
  if (!isNonEmpty(body.sessionId)) throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'sessionId is required');
  if (!isNonEmpty(body.entryRef)) throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'entryRef is required');
  if (!isNonEmpty(body.assetVersionId)) throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'assetVersionId is required');
  const taskId = isNonEmpty(body.taskId) ? body.taskId.trim() : null;
  const indexBuildIdRaw = body.indexBuildId;
  if (indexBuildIdRaw !== undefined && indexBuildIdRaw !== null && !isNonEmpty(indexBuildIdRaw)) {
    throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'indexBuildId must be a string or null');
  }
  const indexBuildId = isNonEmpty(indexBuildIdRaw) ? indexBuildIdRaw.trim() : null;
  if (kind === 'KNOWLEDGE_SEARCH' && !indexBuildId) {
    throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'indexBuildId is required for KNOWLEDGE_SEARCH');
  }
  if (kind === 'CONTEXT_RESOLVE' && indexBuildId !== null) {
    throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'indexBuildId must be omitted or null for CONTEXT_RESOLVE');
  }
  const request = asObject(body.request) ?? {};
  const query = isNonEmpty(request.query) ? request.query.trim() : null;
  if (kind === 'KNOWLEDGE_SEARCH') {
    if (!query) throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'request.query is required for KNOWLEDGE_SEARCH');
    if (query.length > 1000) throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'request.query must be <= 1000 chars');
  }
  const topK = request.topK === undefined || request.topK === null ? null : Number(request.topK);
  if (topK !== null && (!Number.isInteger(topK) || topK < 1 || topK > 50)) {
    throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'request.topK must be an integer between 1 and 50');
  }
  const documentIds = Array.isArray(request.filters?.documentIds)
    ? request.filters.documentIds.filter(isNonEmpty).map((value: string) => value.trim())
    : null;
  const section = isNonEmpty(request.section) ? request.section.trim() : null;
  if (section !== null && !['enterprise', 'domain', 'role', 'work', 'realtime'].includes(section)) {
    throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'request.section is not a known context section');
  }
  const tokenBudget = request.tokenBudget === undefined || request.tokenBudget === null ? null : Number(request.tokenBudget);
  if (tokenBudget !== null && (!Number.isInteger(tokenBudget) || tokenBudget < 100 || tokenBudget > 100000)) {
    throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.REQUEST_INVALID, 'request.tokenBudget must be an integer between 100 and 100000');
  }
  return {
    schemaVersion: RUNTIME_RESOLVE_SCHEMA_VERSION,
    sessionId: body.sessionId.trim(),
    taskId,
    entryRef: body.entryRef.trim(),
    assetVersionId: body.assetVersionId.trim(),
    indexBuildId,
    kind,
    request: {
      query,
      topK,
      documentIds,
      section,
      tokenBudget,
      ...(Array.isArray(request.facts) ? { facts: request.facts } : {}),
    },
  };
}

const scopesForKind = (kind: RuntimeResolveKind): RuntimeIdentityScope =>
  kind === 'KNOWLEDGE_SEARCH' ? RUNTIME_IDENTITY_SCOPE_REQUIRED.KNOWLEDGE : RUNTIME_IDENTITY_SCOPE_REQUIRED.CONTEXT;

function requestIdOf(req: RuntimeRequestLike | null | undefined): string {
  return typeof req?.id === 'string' && req.id.trim() ? req.id.trim() : 'runtime-resolve';
}

function errorOf(error: unknown): RuntimeResolveDomainError {
  if (error && typeof error === 'object' && typeof (error as any).status === 'number' && typeof (error as any).code === 'string') {
    return error as RuntimeResolveDomainError;
  }
  if (error instanceof Error && (error as any).name === 'RagFlowError') {
    const rag = error as unknown as { code: string; status: number; details?: Record<string, unknown> };
    return runtimeResolveError(rag.status ?? 503, rag.code, error.message, rag.details);
  }
  return runtimeResolveError(500, 'RUNTIME_RESOLVE_INTERNAL', error instanceof Error ? error.message : 'runtime resolve failed');
}

async function recordDenyAudit(
  pool: Db,
  input: { actor: RuntimeActor; action: string; resource: string; requestId: string; error: RuntimeResolveDomainError; details?: Record<string, unknown> },
): Promise<string> {
  try {
    const record = await recordRuntimeAuditEvent(pool as any, {
      runtimeActor: input.actor,
      action: input.action,
      resource: input.resource,
      outcome: 'DENY',
      reasonCode: input.error.code,
      requestId: input.requestId,
      details: { status: input.error.status, message: input.error.message, ...(input.details ?? {}) },
    });
    return record.eventId;
  } catch {
    throw runtimeResolveError(503, RUNTIME_RESOLVE_ERROR_CODES.AUDIT_UNAVAILABLE,
      'runtime audit could not be persisted; the resolve request was not answered', { originalCode: input.error.code });
  }
}

const AUTHORIZATION_DECISION_INSERT = `INSERT INTO authorization_decisions
  (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
   tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
  VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,NULL,$15)
  ON CONFLICT (id) DO NOTHING`;

async function writeRuntimeDecision(
  pool: Db,
  input: {
    principal: NonNullable<ReturnType<typeof buildPrincipal>>;
    action: string;
    resource: string;
    tenantId: string;
    requestId: string;
    decision: any;
    environment: Record<string, unknown>;
  },
): Promise<void> {
  const decision = input.decision;
  await pool.query(AUTHORIZATION_DECISION_INSERT, [
    decision?.decisionId ?? `dec_${digestContent({ action: input.action, resource: input.resource }).slice(7, 39)}`,
    input.principal.subjectId,
    input.resource,
    input.action,
    JSON.stringify({ ...input.environment, runtimeActor: input.environment.runtimeActor ?? null }),
    decision?.policyVersion ?? 'precheck',
    decision?.effect ?? 'DENY',
    decision?.reasonCode ?? 'DENY',
    input.tenantId,
    input.principal.kind,
    input.requestId,
    decision?.policyDigest ?? null,
    decision?.requestHash ?? null,
    decision?.resourceDigest ?? null,
    JSON.stringify(decision?.obligations ?? { auditProfile: 'metadata', redactionProfile: 'none' }),
  ]);
}

interface KnowledgeBuildContext {
  build: any;
  version: any;
  lines: Array<{ documentId: string; sourceId: string; sourceGeneration: string; chunkingDigest: string; contentDigest: string; aclRef: string }>;
  content: any;
  /** P1-15：build=走 manifest 反伪造；adopt=既有 dataset，chunk 级 sha256(text) 判据。 */
  mode: KnowledgeIndexBuildMode;
}

async function loadKnowledgeBuildContext(db: Db, entry: ManifestEntry): Promise<KnowledgeBuildContext> {
  const build = (await db.query(
    `SELECT kib.*, av.asset_id AS version_asset_id, av.version AS version_label, av.lifecycle_state AS version_lifecycle_state,
            av.content_digest AS version_content_digest, av.schema AS version_schema
       FROM knowledge_index_build kib JOIN asset_version av ON av.id=kib.asset_version_id
      WHERE kib.index_build_id=$1`,
    [entry.indexBuildId],
  )).rows[0];
  if (!build) {
    throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
      `knowledge index build ${String(entry.indexBuildId)} does not exist`, { reasonCode: 'KNOWLEDGE_INDEX_BUILD_NOT_FOUND', indexBuildId: entry.indexBuildId });
  }
  const mismatch = (reasonCode: string, extra: Record<string, unknown> = {}) => runtimeResolveError(
    409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
    `knowledge index build ${build.index_build_id} no longer satisfies the frozen Manifest entry (${reasonCode})`,
    { reasonCode, indexBuildId: build.index_build_id, ...extra },
  );
  if (build.asset_id !== entry.assetId) throw mismatch('KNOWLEDGE_ASSET_MISMATCH', { expectedAssetId: entry.assetId, actualAssetId: build.asset_id });
  if (build.asset_version_id !== entry.assetVersionId) {
    throw mismatch('KNOWLEDGE_ASSET_VERSION_MISMATCH', { expected: entry.assetVersionId, actual: build.asset_version_id });
  }
  if (build.provider_ref !== entry.providerRef) throw mismatch('KNOWLEDGE_PROVIDER_REF_MISMATCH', { expected: entry.providerRef, actual: build.provider_ref });
  if (build.status !== 'PUBLISHED') {
    throw mismatch(build.status === 'DEPRECATED' ? 'KNOWLEDGE_INDEX_BUILD_DEPRECATED' : 'KNOWLEDGE_INDEX_BUILD_NOT_PUBLISHED', { status: build.status });
  }
  if (build.version_lifecycle_state !== 'PUBLISHED') {
    throw mismatch('ASSET_VERSION_NOT_PUBLISHED', { lifecycleState: build.version_lifecycle_state });
  }
  if (build.version_content_digest !== entry.digest) {
    throw mismatch('ASSET_VERSION_DIGEST_MISMATCH', { expectedDigest: entry.digest, actualDigest: build.version_content_digest });
  }
  const artifact = (await db.query(
    `SELECT * FROM asset_artifact
      WHERE asset_version_id=$1 AND kind='COMPILED' AND digest=$2
      ORDER BY created_at DESC LIMIT 1`,
    [build.asset_version_id, build.document_manifest_digest],
  )).rows[0];
  if (!artifact) {
    throw runtimeResolveError(502, RUNTIME_RESOLVE_ERROR_CODES.PROVIDER_RESULT_INVALID,
      'the document manifest for this knowledge build is unavailable; chunk provenance cannot be verified (fail-closed)', {
        indexBuildId: build.index_build_id, documentManifestDigest: build.document_manifest_digest,
      });
  }
  const lines = manifestLinesFromArtifact(artifact);
  return {
    build,
    version: {
      id: build.asset_version_id,
      assetId: build.version_asset_id,
      version: build.version_label,
      lifecycleState: build.version_lifecycle_state,
      contentDigest: build.version_content_digest,
      schema: build.version_schema,
    },
    lines,
    content: build.version_schema ?? {},
    mode: indexBuildModeOf(build),
  };
}

function topKOf(body: RuntimeResolveRequest, content: any): number {
  if (body.request.topK !== null) return body.request.topK;
  const configured = Number(content?.retrieval?.topK ?? 8);
  return Number.isInteger(configured) && configured >= 1 && configured <= 50 ? configured : 8;
}

async function resolveKnowledgeReference(
  deps: { pool: Db; adapter: RagflowAdapter; tenantId: string; requestId: string; env: NodeJS.ProcessEnv },
  entry: ManifestEntry,
  body: RuntimeResolveRequest,
  options: { limitationOnly: boolean },
): Promise<{
  items: RuntimeResolveItem[];
  deniedCount: number;
  dataComplete: boolean;
  limitations: string[];
  indexBuildId: string;
  providerRef: string;
  refusal: KnowledgeEvidenceRefusal | null;
  relevance: KnowledgeRelevanceEcho | null;
}> {
  const context = await loadKnowledgeBuildContext(deps.pool, entry);
  if (context.build.tenant_id !== deps.tenantId) {
    throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
      `knowledge index build ${context.build.index_build_id} belongs to another tenant; cross-tenant resolve is refused`, {
        reasonCode: 'KNOWLEDGE_TENANT_MISMATCH', indexBuildId: context.build.index_build_id,
      });
  }
  const topK = topKOf(body, context.content);
  const adopt = context.mode === 'adopt';
  // D1-3：阈值策略按「租户白名单 + 显式 env / 资产声明阈值」求值；默认关闭、阈值 0。
  // 只影响返回条目的取舍，不改变 Provider 事实与来源/digest 校验。
  const relevancePolicy = resolveKnowledgeRelevancePolicy({
    env: deps.env,
    tenantId: deps.tenantId,
    assetScoreThreshold: (context.content as any)?.retrieval?.scoreThreshold,
  });
  // D1-3-OBS：配置笔误（尤其非法 MIN_SCORE 回退阈值 0）不得静默；先告警，再继续 fail-safe 处理。
  warnInvalidKnowledgeRelevanceConfig(relevancePolicy, {
    surface: 'runtime-resolve',
    tenantId: deps.tenantId,
  });
  const aclRefs = [
    context.content?.acl?.aclRef,
    context.content?.sourceSnapshot?.aclRef,
  ].filter(isNonEmpty);
  let retrieved;
  try {
    retrieved = await deps.adapter.retrieve({
      tenantId: deps.tenantId,
      assetVersionId: entry.assetVersionId as string,
      indexBuildId: entry.indexBuildId as string,
      engineDatasetId: String(context.build.engine_dataset_id ?? ''),
      engineIndexVersion: context.build.engine_index_version ?? null,
      query: String(body.request.query ?? ''),
      topK,
      aclRefs,
      // adopt：dataset 为既有（人工命名）文档，manifest documentId 过滤不适用；授权由 PDP 承担。
      ...(adopt ? { scope: 'adopt' as const } : (body.request.documentIds ? { filterDocumentIds: body.request.documentIds } : {})),
    });
  } catch (error) {
    const code = error instanceof RagFlowError ? error.code : null;
    const providerDenied = code === 'RAGFLOW_PROVIDER_DENIED';
    const providerUnavailable = !providerDenied;
    if (!providerUnavailable && !providerDenied) throw error;
    if (entry.required === true || entry.mandatory === true) {
      throw runtimeResolveError(
        providerDenied ? 403 : 503,
        providerDenied ? RUNTIME_RESOLVE_ERROR_CODES.KNOWLEDGE_PROVIDER_DENIED : RUNTIME_RESOLVE_ERROR_CODES.KNOWLEDGE_PROVIDER_UNAVAILABLE,
        error instanceof Error ? error.message : 'knowledge provider is unavailable',
        { indexBuildId: entry.indexBuildId, providerRef: entry.providerRef },
      );
    }
    return {
      items: [],
      deniedCount: providerDenied ? 1 : 0,
      dataComplete: false,
      limitations: [providerDenied ? 'PROVIDER_DENIED' : 'KNOWLEDGE_PROVIDER_UNAVAILABLE'],
      indexBuildId: entry.indexBuildId as string,
      providerRef: entry.providerRef as string,
      refusal: null,
      relevance: null,
    };
  }
  if (retrieved.items.length > topK) {
    throw runtimeResolveError(502, RUNTIME_RESOLVE_ERROR_CODES.PROVIDER_RESULT_INVALID,
      `provider returned ${retrieved.items.length} items for topK ${topK}`, { itemCount: retrieved.items.length, topK });
  }
  const byDocument = new Map(context.lines.map((line) => [line.documentId, line]));
  const items: RuntimeResolveItem[] = retrieved.items.map((item) => {
    if (adopt) {
      // P1-15 / D14 errata：adopt 的既有 dataset 没有 EAAGP manifest 行可比对。
      // 反伪造改为校验「来源字段非空 + chunk 级 sha256(text) digest」，并校验 dataset 版本未漂移。
      if (!isNonEmpty(item.contentDigest) || !KNOWLEDGE_DIGEST_PATTERN.test(String(item.contentDigest))) {
        throw runtimeResolveError(502, RUNTIME_RESOLVE_ERROR_CODES.PROVIDER_RESULT_INVALID,
          'adopt provider returned a chunk without a valid sha256(text) contentDigest', {
            chunkId: item.chunkId, indexBuildId: entry.indexBuildId,
          });
      }
      if (!isNonEmpty(item.documentId) || !isNonEmpty(item.sourceId)) {
        throw runtimeResolveError(502, RUNTIME_RESOLVE_ERROR_CODES.PROVIDER_RESULT_INVALID,
          'adopt provider returned a chunk without document/source metadata', {
            chunkId: item.chunkId, indexBuildId: entry.indexBuildId,
          });
      }
      return {
        chunkId: item.chunkId,
        section: null,
        title: item.documentName ?? null,
        text: item.text,
        sourceRef: item.sourceId,
        sourceVersion: item.sourceGeneration,
        contentDigest: item.contentDigest,
        assetVersionId: entry.assetVersionId as string,
        indexBuildId: entry.indexBuildId as string,
        providerRef: entry.providerRef as string,
        locator: {
          documentId: item.documentId,
          documentName: item.documentName ?? null,
          chunkId: item.chunkId,
          sourceId: item.sourceId,
          managed: item.managed === true,
          score: item.score,
          engineDatasetId: context.build.engine_dataset_id ?? null,
          engineIndexVersion: retrieved.engineIndexVersion,
        },
        score: item.score,
      };
    }
    const line = byDocument.get(item.documentId);
    // 反向伪造校验：命中条目必须来自 Entry 指定的 build 的 document manifest，且 chunk digest 逐字一致。
    if (!line || line.chunkingDigest !== item.contentDigest) {
      throw runtimeResolveError(502, RUNTIME_RESOLVE_ERROR_CODES.PROVIDER_RESULT_MISMATCH,
        'provider returned a chunk that does not match the manifest of the index build frozen in the session', {
          chunkId: item.chunkId, documentId: item.documentId, indexBuildId: entry.indexBuildId,
        });
    }
    return {
      chunkId: item.chunkId,
      section: null,
      title: null,
      text: item.text,
      sourceRef: line.sourceId,
      sourceVersion: item.sourceGeneration,
      contentDigest: item.contentDigest,
      assetVersionId: entry.assetVersionId as string,
      indexBuildId: entry.indexBuildId as string,
      locator: { documentId: item.documentId, chunkId: item.chunkId, sourceId: line.sourceId, score: item.score },
      score: item.score,
    };
  });
  if (adopt && context.build.engine_index_version && retrieved.engineIndexVersion
    && retrieved.engineIndexVersion !== context.build.engine_index_version) {
    throw runtimeResolveError(502, RUNTIME_RESOLVE_ERROR_CODES.PROVIDER_RESULT_MISMATCH,
      'adopt provider returned a different engine index version than the adopted build (dataset drift)', {
        indexBuildId: entry.indexBuildId,
        expected: context.build.engine_index_version,
        actual: retrieved.engineIndexVersion,
      });
  }
  const providerDeniedAll = retrieved.items.length === 0 && retrieved.deniedCount > 0;
  if (providerDeniedAll && (entry.required === true || entry.mandatory === true)) {
    throw runtimeResolveError(403, RUNTIME_RESOLVE_ERROR_CODES.KNOWLEDGE_PROVIDER_DENIED,
      'the provider ACL denied every candidate chunk for this principal', {
        indexBuildId: entry.indexBuildId, deniedCount: retrieved.deniedCount,
      });
  }
  // D1-3：Provider 结果已通过 P9 的 manifest/digest 反伪造校验后，才做证据充分性判定。
  // `providerDeniedAll` 是 ACL 拒绝，不是「无证据」；不得改写成 EVIDENCE_INSUFFICIENT。
  const evidence = evaluateKnowledgeEvidence(items, relevancePolicy);
  const refusal = providerDeniedAll ? null : evidence.refusal;
  const limitations = providerDeniedAll ? ['PROVIDER_DENIED'] : evidence.limitations;
  return {
    items: providerDeniedAll ? [] : evidence.items,
    deniedCount: retrieved.deniedCount,
    dataComplete: !options.limitationOnly && !providerDeniedAll && evidence.dataComplete,
    limitations,
    indexBuildId: entry.indexBuildId as string,
    providerRef: entry.providerRef as string,
    refusal,
    relevance: evidence.relevance,
  };
}

async function resolveContextReference(
  deps: { pool: Db; tenantId: string; principal: Record<string, unknown> },
  entry: ManifestEntry,
  body: RuntimeResolveRequest,
  session: SessionWithManifest,
): Promise<{ items: RuntimeResolveItem[]; deniedCount: number; dataComplete: boolean; limitations: string[]; provider: any; binding: any; expiresAt: string | null }> {
  const provider = (await deps.pool.query('SELECT * FROM context_provider_definitions WHERE provider_ref=$1', [entry.providerRef])).rows[0];
  if (!provider) {
    throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
      `context provider ${String(entry.providerRef)} no longer exists`, { reasonCode: 'CONTEXT_PROVIDER_NOT_FOUND', providerRef: entry.providerRef });
  }
  if (provider.status !== 'active') {
    throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
      `context provider ${String(provider.id)} is disabled`, { reasonCode: 'CONTEXT_PROVIDER_DISABLED', providerId: provider.id });
  }
  const binding = await loadContextProviderBinding(deps.pool, provider);
  assertProviderBindingForSession(binding, { providerId: provider.id });
  if (binding.providerRef !== entry.providerRef || binding.assetVersionId !== entry.assetVersionId) {
    throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
      'the provider binding no longer matches the assetVersionId/providerRef frozen in the SessionManifest', {
        reasonCode: 'CONTEXT_PROVIDER_BINDING_MISMATCH',
        expected: { assetVersionId: entry.assetVersionId, providerRef: entry.providerRef },
        actual: { assetVersionId: binding.assetVersionId, providerRef: binding.providerRef },
      });
  }
  if (binding.contentDigest !== entry.digest) {
    throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
      'the provider asset content digest changed after the SessionManifest was signed', {
        reasonCode: 'CONTEXT_ASSET_DIGEST_MISMATCH', expectedDigest: entry.digest, actualDigest: binding.contentDigest,
      });
  }
  if (binding.tenantId !== deps.tenantId) {
    throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
      'the provider asset belongs to another tenant; cross-tenant resolve is refused', {
        reasonCode: 'CONTEXT_TENANT_MISMATCH', providerRef: entry.providerRef,
      });
  }
  const requestedFacts = body.request.facts;
  const resolved = await resolveContextProvider(deps.pool as any, provider, {
    principal: deps.principal,
    query: body.request.query ?? undefined,
    ...(body.request.topK !== null ? { topK: body.request.topK } : {}),
    ...(body.request.documentIds ? { filters: { documentIds: body.request.documentIds } } : {}),
    ...(requestedFacts ? { facts: requestedFacts } : {}),
    ...(body.request.section ? { section: body.request.section } : {}),
  }, (body.request.section as any) ?? 'work');
  if (resolved.providerDenied) {
    if (entry.required === true || entry.mandatory === true) {
      throw runtimeResolveError(403, RUNTIME_RESOLVE_ERROR_CODES.CONTEXT_PROVIDER_DENIED,
        'the provider ACL denied this principal', { providerRef: entry.providerRef });
    }
    return {
      items: [], deniedCount: 1, dataComplete: false, limitations: ['PROVIDER_DENIED'], provider, binding,
      expiresAt: null,
    };
  }
  const items: RuntimeResolveItem[] = resolved.items.map((item: any) => {
    if (!isNonEmpty(item.contentDigest) || !KNOWLEDGE_DIGEST_PATTERN.test(String(item.contentDigest))) {
      throw runtimeResolveError(502, RUNTIME_RESOLVE_ERROR_CODES.PROVIDER_RESULT_INVALID,
        'context provider returned an item without a valid contentDigest', { key: item.key ?? null });
    }
    return {
      chunkId: String(item.key),
      section: item.section ?? null,
      title: item.name ?? null,
      text: item.text ?? null,
      sourceRef: String(item.sourceRef ?? ''),
      sourceVersion: item.sourceVersion ?? null,
      contentDigest: String(item.contentDigest),
      assetVersionId: entry.assetVersionId as string,
      indexBuildId: null,
      locator: { ...(item.locator ?? {}), providerRef: entry.providerRef },
    };
  });
  const freshness = Number(provider.freshness_seconds);
  const observedAt = new Date();
  const expiresAt = Number.isFinite(freshness) && freshness > 0
    ? new Date(observedAt.getTime() + freshness * 1000).toISOString()
    : null;
  return {
    items,
    deniedCount: resolved.deniedCount ?? 0,
    dataComplete: true,
    limitations: [],
    provider,
    binding,
    expiresAt,
  };
}

/**
 * 主入口：执行 10 个检查点并返回 REFERENCE 解析结果。
 * 任何 DENY/失败都会先写 `runtime_audit_event`（审计不可用 → 503 RT_AUDIT_UNAVAILABLE），不返回部分内容。
 */
export async function resolveRuntimeReference(deps: ResolveRuntimeReferenceDeps): Promise<RuntimeResolveResult> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? new Date();
  const pool = deps.pool as Db;
  const requestId = requestIdOf(deps.req);
  let body: RuntimeResolveRequest | null = null;
  let action = KNOWLEDGE_RETRIEVE_ACTION;
  let resource = 'runtime-resolve:request';
  let actor: RuntimeActor | null = null;
  let session: SessionWithManifest | null = null;
  let decisionId = '';

  try {
    body = normalizeRuntimeResolveRequest(deps.req?.body);
    action = body.kind === 'KNOWLEDGE_SEARCH' ? KNOWLEDGE_RETRIEVE_ACTION : CONTEXT_RESOLVE_ACTION;

    // ---------- P1：Runtime Identity（RIT 验签 → claims → 节点/纪元 → jti → 会话绑定 → scope） ----------
    // sessionBinding=required：会话不存在/已终止/租约过期/纪元不符/资源不符在认证阶段即拒绝（错误码见 RIT 域）。
    const authorization = await authorizeRuntimeOperation(deps.req, {
      db: pool as any,
      audience: RUNTIME_RESOLVE_AUDIENCE,
      action,
      resource,
      requiredScope: scopesForKind(body.kind),
      sessionId: body.sessionId,
      taskId: body.taskId,
      requireSession: true,
      sessionBinding: 'required',
      requireIdentity: true,
      env,
      nowSeconds: Math.floor(now.getTime() / 1000),
      requestId,
    });
    attachRuntimeIdentityToRequest(deps.req, authorization);
    if (!authorization.allowed) {
      const denial = authorization.error!;
      // RIT 认证阶段也承载 P2/P3 的会话绑定事实（会话不存在/已终止/租约过期/纪元不符）。
      // 这些不是「身份无效」，按契约 §4.2 的检查点错误码投影，避免把 P3 失败误报成 401。
      const reasonCode = String((denial.details as any)?.reasonCode ?? '');
      let status = denial.status;
      let code = denial.code;
      if (denial.code === 'RUNTIME_IDENTITY_EPOCH_STALE') {
        status = 403;
        code = RUNTIME_RESOLVE_ERROR_CODES.REVOCATION_EPOCH_STALE;
      } else if (reasonCode === 'RUNTIME_LEASE_EXPIRED' || reasonCode === 'RUNTIME_LEASE_INACTIVE') {
        status = 403;
        code = RUNTIME_RESOLVE_ERROR_CODES.LEASE_EXPIRED;
      } else if (reasonCode === 'RUNTIME_SESSION_TERMINATED' || reasonCode === 'RUNTIME_SESSION_NOT_FOUND') {
        status = 409;
        code = RUNTIME_RESOLVE_ERROR_CODES.SESSION_NOT_ACTIVE;
      }
      const error = runtimeResolveError(status, code, denial.message, denial.details) as RuntimeResolveDomainError;
      error.auditRecorded = true; // authorizeRuntimeOperation 已写 DENY 审计（actor 归属已验签身份）。
      throw error;
    }
    if (!authorization.identity) {
      // 新端点只接受 RIT；shadow/off 模式的「无身份放行」不适用于运行侧内容解析。
      throw runtimeResolveError(401, 'RUNTIME_IDENTITY_REQUIRED',
        'a runtime identity token (RIT) is required to resolve a Manifest REFERENCE entry',
        { reasonCode: 'RUNTIME_RESOLVE_REQUIRES_RIT' });
    }
    const identity = authorization.identity;

    // ---------- P2：Session 存在且处于开口状态 ----------
    session = await getSessionWithManifest(pool as any, body.sessionId);
    if (!session || !(RUNTIME_RESOLVE_SESSION_STATUSES as readonly string[]).includes(String(session.session.status))) {
      throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.SESSION_NOT_ACTIVE,
        !session ? 'session not found' : `session status ${session.session.status} does not allow runtime resolve`,
        { sessionId: body.sessionId, status: session?.session.status ?? null });
    }
    const tenantId = session.session.tenantId;
    if (identity.tenantId !== tenantId) {
      throw runtimeResolveError(403, 'RUNTIME_IDENTITY_TENANT_MISMATCH',
        'the runtime identity tenant does not match the session tenant', { tokenTenantId: identity.tenantId, sessionTenantId: tenantId });
    }
    // 审计 actor 六字段：runtimeIdentity/tenantId 来自 RIT，其余来自已验签 SessionManifest（服务端派生）。
    actor = {
      runtimeIdentity: identity.runtimeIdentity,
      tenantId,
      sessionId: session.session.sessionId,
      taskId: body.taskId,
      grantId: session.session.grantId,
      delegatedBy: String(session.manifest.principal?.userId ?? '').trim() || null,
    };

    // ---------- P3：Lease 未过期 + revocationEpoch 与 Manifest 一致 ----------
    const leaseExpires = Date.parse(String(session.manifest.lease?.expiresAt ?? ''));
    if (!Number.isFinite(leaseExpires) || leaseExpires <= now.getTime()) {
      throw runtimeResolveError(403, RUNTIME_RESOLVE_ERROR_CODES.LEASE_EXPIRED,
        'the session lease is expired; fail-closed', { sessionId: body.sessionId, expiresAt: session.manifest.lease?.expiresAt ?? null });
    }
    const manifestEpoch = Number(session.manifest.revocationEpoch ?? 1);
    if (Number(identity.revocationEpoch) !== manifestEpoch || Number(session.session.revocationEpoch) !== manifestEpoch) {
      throw runtimeResolveError(403, RUNTIME_RESOLVE_ERROR_CODES.REVOCATION_EPOCH_STALE,
        'revocation epoch is stale relative to the signed SessionManifest', {
          tokenEpoch: identity.revocationEpoch, manifestEpoch, sessionEpoch: session.session.revocationEpoch,
        });
    }

    // ---------- P4：Manifest Entry 存在且 assetVersionId/indexBuildId 逐字一致 ----------
    const expectedType = body.kind === 'KNOWLEDGE_SEARCH' ? 'KNOWLEDGE' : 'CONTEXT';
    resource = body.entryRef; // P1～P3 的拒绝审计用请求声称的 entryRef（此时尚未解析 Entry）
    const entries = Array.isArray(session.manifest.entries) ? session.manifest.entries as ManifestEntry[] : [];
    const entry = entries.find((candidate) => candidate?.type === expectedType && candidate?.ref === body!.entryRef);
    if (!entry) {
      throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_NOT_IN_SESSION,
        `${expectedType} entry ${body.entryRef} is not part of this session manifest`, {
          entryRef: body.entryRef, entryType: expectedType, sessionId: body.sessionId,
        });
    }
    if (!isReferenceEntryType(entry.type)) {
      throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_DELIVERY_UNSUPPORTED,
        `${entry.type} entries are not REFERENCE resolvable`);
    }
    if (entry.assetVersionId !== body.assetVersionId) {
      throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
        `requested assetVersionId ${body.assetVersionId} is not the version frozen in this session`, {
          entryRef: body.entryRef, expected: entry.assetVersionId ?? null, actual: body.assetVersionId,
        });
    }
    if (entry.indexBuildId !== body.indexBuildId) {
      throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
        'requested indexBuildId does not match the session manifest (index builds are immutable inside a session)', {
          entryRef: body.entryRef, expected: entry.indexBuildId ?? null, actual: body.indexBuildId,
        });
    }
    const scope = parseAccessScope(String(entry.accessScope ?? ''));
    if (!scope || (scope.kind === 'tenant' && scope.value !== tenantId)) {
      throw runtimeResolveError(409, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_VERSION_MISMATCH,
        'the manifest entry accessScope is not valid for this session tenant', {
          reasonCode: 'ENTRY_ACCESS_SCOPE_MISMATCH', accessScope: entry.accessScope ?? null,
        });
    }
    // ---------- P5：delivery 必须是 REFERENCE ----------
    if (entry.delivery !== 'REFERENCE') {
      throw runtimeResolveError(422, RUNTIME_RESOLVE_ERROR_CODES.ENTRY_DELIVERY_UNSUPPORTED,
        `entry ${entry.ref} uses delivery ${String(entry.delivery)}; P1 only supports REFERENCE`, { delivery: entry.delivery });
    }
    resource = entry.type === 'KNOWLEDGE'
      ? knowledgeRetrieveResource(String(entry.assetId ?? entry.ref), String(entry.version))
      : contextResolveResource(String(entry.providerRef));

    // ---------- P6：Grant ACTIVE / 未过期 / 未撤销 / tenant+subject 匹配 ----------
    let grant: GrantSessionSnapshot;
    try {
      grant = await grantSnapshotForSession(pool as any, { tenantId, grantId: session.session.grantId, now });
    } catch (error) {
      if (isGrantFailure(error)) {
        throw runtimeResolveError(error.status, error.code, error.message, error.details as Record<string, unknown> | undefined);
      }
      throw error;
    }
    const grantSubject = (grant.subject ?? { orgPositionIds: [] }) as { userId?: string | null; orgPositionIds?: string[] };
    if (grantSubject.userId && grantSubject.userId !== session.session.principalUserId) {
      throw runtimeResolveError(403, 'GRANT_SUBJECT_MISMATCH', 'the session principal is not the grant subject');
    }
    const grantPositions = Array.isArray(grantSubject.orgPositionIds) ? grantSubject.orgPositionIds : [];
    if (grantPositions.length && !grantPositions.includes(session.session.orgPositionId)) {
      throw runtimeResolveError(403, 'GRANT_SUBJECT_MISMATCH', 'the session org position is not bound by the grant');
    }
    if (grant.tenantId !== tenantId) {
      throw runtimeResolveError(403, 'GRANT_TENANT_MISMATCH', 'the grant tenant does not match the session tenant');
    }
    // SessionManifest 用 resolvedVersion.digest 固定 Release 内容摘要（与 E-01 落库的 resolved_version 同源）。
    const pinnedReleaseDigest = String(session.manifest.resolvedVersion?.digest ?? session.session.resolvedVersion?.digest ?? '');
    if (grant.releaseId !== session.manifest.releaseId || grant.releaseContentDigest !== pinnedReleaseDigest) {
      throw runtimeResolveError(409, 'GRANT_VERSION_MISMATCH',
        'the grant no longer pins the release signed into this session manifest', {
          grantReleaseId: grant.releaseId, sessionReleaseId: session.manifest.releaseId ?? null,
          grantReleaseDigest: grant.releaseContentDigest, sessionReleaseDigest: pinnedReleaseDigest || null,
        });
    }

    // ---------- P7：Subscription（若启用）ACTIVE ----------
    try {
      await assertSubscriptionForSession(pool as any, { tenantId, grantId: session.session.grantId, now, env });
    } catch (error) {
      throw errorOf(error);
    }

    // ---------- P8：PDP（每次求值，不启用 Decision 缓存） ----------
    const authContext: Record<string, unknown> = {
      ...runtimeIdentityAuthContext(identity),
      orgPositionIds: Array.isArray(session.manifest.principal?.orgPositionIds) ? session.manifest.principal.orgPositionIds : [session.session.orgPositionId],
      sessionId: session.session.sessionId,
      taskId: body.taskId,
      grantId: session.session.grantId,
    };
    const principal = buildPrincipal(authContext, { requestedTenantId: tenantId });
    if (!principal) {
      throw runtimeResolveError(403, 'AUTHENTICATION_REQUIRED', 'no PDP principal could be derived from the runtime identity');
    }
    const manifestDigest = String(session.manifestRow.digest ?? '');
    let evaluation;
    try {
      evaluation = await evaluateDecision(pool as any, principal, {
        action,
        resource,
        scope: tenantId,
        // GAPC-P0-05：PDP 再次读取权威 Grant 行（与上方 grantSnapshotForSession 预检同源），
        // 把 grant_id + 当前 revocation_epoch 写入 Decision；撤权/过期竞态下 PDP 自身也会 DENY。
        grantId: session.session.grantId,
        requestHash: digestContent({
          action, resource, sessionId: body.sessionId, taskId: body.taskId, grantId: session.session.grantId,
          entryRef: body.entryRef, assetVersionId: body.assetVersionId, indexBuildId: body.indexBuildId,
        }),
        context: {
          sessionId: body.sessionId, taskId: body.taskId, grantId: session.session.grantId,
          entryRef: body.entryRef, assetVersionId: body.assetVersionId, indexBuildId: body.indexBuildId,
          providerRef: entry.providerRef ?? null, manifestDigest,
        },
      });
    } catch (error: any) {
      throw runtimeResolveError(503, 'AUTHORIZATION_UNAVAILABLE', `PDP evaluation failed: ${error?.message ?? 'unknown error'}`);
    }
    const decision = evaluation.decision;
    await writeRuntimeDecision(pool, {
      principal, action, resource, tenantId, requestId, decision,
      environment: {
        source: 'p1.runtime.resolve',
        routeId: action,
        requestId,
        sessionId: body.sessionId,
        taskId: body.taskId,
        grantId: session.session.grantId,
        revocationEpoch: decision.revocationEpoch ?? grant.revocationEpoch ?? null,
        grantStatus: decision.grantStatus ?? grant.status ?? null,
        grantRevision: decision.grantRevision ?? grant.revision ?? null,
        policyId: decision.policyId ?? null,
        entryRef: body.entryRef,
        entryType: entry.type,
        assetVersionId: entry.assetVersionId ?? null,
        indexBuildId: entry.indexBuildId ?? null,
        providerRef: entry.providerRef ?? null,
        manifestDigest,
        runtimeActor: actor,
        pdp: { effect: decision.effect, reasonCode: decision.reasonCode },
      },
    });
    decisionId = String(decision.decisionId ?? '');
    if (decision.effect !== 'PERMIT') {
      throw runtimeResolveError(403,
        entry.type === 'KNOWLEDGE' ? RUNTIME_RESOLVE_ERROR_CODES.KNOWLEDGE_ACCESS_DENIED : RUNTIME_RESOLVE_ERROR_CODES.CONTEXT_RESOLVE_DENIED,
        `${action} denied by PDP (${decision.reasonCode})`, { decisionId, reasonCode: decision.reasonCode, resource });
    }

    // ---------- P9：Provider 解析 + Provider ACL + 反伪造 ----------
    let resolved: {
      items: RuntimeResolveItem[];
      deniedCount: number;
      dataComplete: boolean;
      limitations: string[];
      expiresAt: string | null;
      refusal: KnowledgeEvidenceRefusal | null;
      relevance: KnowledgeRelevanceEcho | null;
    };
    if (entry.type === 'KNOWLEDGE') {
      const adapter = deps.adapter ?? defaultRagFlowAdapter(env);
      const outcome = await resolveKnowledgeReference({ pool, adapter, tenantId, requestId, env }, entry, body, { limitationOnly: false });
      resolved = { ...outcome, expiresAt: null };
    } else {
      const outcome = await resolveContextReference(
        {
          pool,
          tenantId,
          principal: {
            kind: identity.kind,
            subjectId: identity.nodeId ?? identity.runtimeIdentity,
            roles: [],
            scopes: [],
            tenantId,
            runtimeIdentity: identity.runtimeIdentity,
          },
        },
        entry,
        body,
        session,
      );
      if (outcome.items.length === 0 && outcome.limitations.includes('PROVIDER_DENIED') && (entry.required === true || entry.mandatory === true)) {
        throw runtimeResolveError(403, RUNTIME_RESOLVE_ERROR_CODES.CONTEXT_PROVIDER_DENIED,
          'the provider ACL denied every context item', { providerRef: entry.providerRef });
      }
      resolved = {
        items: outcome.items,
        deniedCount: outcome.deniedCount,
        dataComplete: outcome.dataComplete,
        limitations: outcome.limitations,
        expiresAt: outcome.expiresAt,
        refusal: null,
        relevance: null,
      };
    }

    const observedAt = new Date(now.getTime());
    // D1-3-OBS / 契约 §4.5：审计只写来源元数据（chunkId/来源/版本/digest/得分），不写正文或查询原文。
    const sourceMetadata = resolved.items.slice(0, 50).map((item) => ({
      chunkId: item.chunkId,
      sourceRef: item.sourceRef,
      sourceVersion: item.sourceVersion,
      contentDigest: item.contentDigest,
      score: typeof item.score === 'number' ? item.score : null,
    }));
    const contextHash = digestContent({
      entryRef: entry.ref,
      entryType: entry.type,
      assetVersionId: entry.assetVersionId ?? null,
      indexBuildId: entry.indexBuildId ?? null,
      providerRef: entry.providerRef ?? null,
      dataComplete: resolved.dataComplete,
      items: resolved.items.map((item) => ({ chunkId: item.chunkId, contentDigest: item.contentDigest })),
      ...(resolved.refusal ? {
        refusal: {
          code: resolved.refusal.code,
          reason: resolved.refusal.reason,
          policyVersion: resolved.refusal.policyVersion,
          threshold: resolved.refusal.threshold,
          score: resolved.refusal.score,
        },
      } : {}),
    });

    // ---------- P10：审计（先审计后返回；失败 → 503） ----------
    let auditId: string;
    try {
      const record = await recordRuntimeAuditEvent(pool as any, {
        runtimeActor: actor,
        action,
        resource,
        outcome: 'PERMIT',
        reasonCode: resolved.refusal?.code ?? null,
        decisionId,
        assetVersionId: entry.assetVersionId ?? undefined,
        indexBuildId: entry.indexBuildId ?? undefined,
        providerRef: entry.providerRef ?? undefined,
        dataComplete: resolved.dataComplete,
        itemCount: resolved.items.length,
        deniedCount: resolved.deniedCount,
        requestId,
        occurredAt: observedAt,
        details: {
          entryRef: entry.ref,
          entryType: entry.type,
          entryDigest: entry.digest,
          accessScope: entry.accessScope ?? null,
          limitations: resolved.limitations,
          relevance: resolved.relevance,
          refusal: resolved.refusal,
          sources: sourceMetadata,
          sessionManifestDigest: String(session.manifestRow.digest ?? ''),
          contextHash,
          topK: body.request.topK,
          tokenBudget: body.request.tokenBudget,
        },
      });
      auditId = record.eventId;
    } catch (error) {
      throw runtimeResolveError(503, RUNTIME_RESOLVE_ERROR_CODES.AUDIT_UNAVAILABLE,
        'runtime audit could not be persisted; no content is returned (fail-closed)');
    }

    return {
      schemaVersion: RUNTIME_RESOLVE_RESULT_SCHEMA_VERSION,
      entryRef: entry.ref,
      assetVersionId: String(entry.assetVersionId),
      indexBuildId: entry.indexBuildId ?? null,
      providerRef: String(entry.providerRef),
      delivery: 'REFERENCE',
      assetDigest: entry.digest,
      dataComplete: resolved.dataComplete,
      items: resolved.items,
      limitations: resolved.limitations,
      deniedCount: resolved.deniedCount,
      contextHash,
      decisionId,
      auditId,
      observedAt: observedAt.toISOString(),
      expiresAt: resolved.expiresAt,
      refusal: resolved.refusal,
      relevance: resolved.relevance,
    };
  } catch (error) {
    const normalized = errorOf(error);
    if (actor && !normalized.auditRecorded) {
      try {
        await recordDenyAudit(pool, { actor, action, resource, requestId, error: normalized });
      } catch (auditError) {
        throw errorOf(auditError);
      }
    }
    throw normalized;
  }
}

/** 路由注册（由 `registerDeliverySessions` 调用，避免改 `src/index.ts` 的装配顺序）。 */
export function registerRuntimeResolve(app: FastifyInstance, pool: Pool): void {
  // G1-B：向端点受众注册表声明本路由的受众；启动期与 `RUNTIME_AUDIENCE_REGISTRY` 逐条比对。
  // 路由内仍保留独立的受众校验 / 会话绑定 / 租户 / scope / PDP（全局门不是本端点唯一认证）。
  declareEndpointAudience(app, {
    id: 'runtime.resolve',
    method: 'POST',
    path: RUNTIME_RESOLVE_PATH,
    audience: RUNTIME_RESOLVE_AUDIENCE,
    module: 'delivery/runtime-resolve.ts',
    registrar: 'registerRuntimeResolve',
  });
  app.post(RUNTIME_RESOLVE_PATH, async (req, reply) => {
    try {
      const result = await resolveRuntimeReference({ pool, req: req as any, env: process.env });
      return result;
    } catch (error) {
      const normalized = errorOf(error);
      const status = typeof normalized.status === 'number' ? normalized.status : 500;
      return reply.code(status).send({
        error: {
          code: normalized.code,
          message: normalized.message,
          requestId: requestIdOf(req as any),
          ...(normalized.details ? { details: normalized.details } : {}),
        },
      }) as FastifyReply;
    }
  });
}
