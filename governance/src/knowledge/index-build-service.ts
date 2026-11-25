/**
 * EAAGP-PHASE2-P1 / P1-3：Knowledge Index Build 服务（Version 1:N Build 的派生投影）。
 *
 * 依据（FROZEN 输入）：
 *   docs/contracts/phase2-p1-knowledge-model.md §5（表/字段）、§6（状态机 build/verify/publish/deprecate）、
 *     §7（与 Manifest 的绑定规则）、§8（API/审计/幂等）
 *   docs/adr/0015-knowledge-version-index-build-separation.md
 *
 * 核心不变量：
 *   1. 一个 Index Build 只属于一个不可变 Knowledge Version；**重建索引不产生新版本**；
 *   2. content_digest / document_manifest_digest 是构建时快照，必须等于 Version 的权威值；
 *   3. 状态机 PENDING→BUILDING→BUILT→VERIFYING→VERIFIED→PUBLISHED→DEPRECATED（+ FAILED/VERIFY_FAILED 终态），
 *      非法迁移 409，状态更新带 revision 乐观锁（冲突 409）；
 *   4. verify/publish/deprecate 每次真实迁移与 knowledge_index_build_event 同事务写，并写 asset_audit_event；
 *   5. 同 Version + provider + buildSpec 的重复创建**幂等返回同一 indexBuildId**（KC-04 冻结选择，不是 409）；
 *      同 Idempotency-Key 但异事实 → 409 KNOWLEDGE_INDEX_BUILD_CONFLICT；
 *   6. 失败构建不删除、不覆盖；重试必须新建 indexBuildId（失败行的 spec 唯一约束已释放）。
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import { auditAssetAllow } from '../assets/audit-service.js';
import { actorOf, assetError, requestIdOf } from '../assets/identity.js';
import { requireAssetPermission } from '../asset-permission.js';
import { idempotencyKeyOf } from '../idempotency.js';
import {
  evaluateKnowledgeVerification,
  manifestLinesFromArtifact,
  normalizeVerificationProbe,
  recomputeKnowledgeContentDigest,
  type KnowledgeManifestLine,
  type KnowledgeVerificationProbe,
} from './knowledge-contract.js';
import {
  KNOWLEDGE_PROVIDER_REF_PATTERN,
  KNOWLEDGE_ERROR_CODES,
  KNOWLEDGE_SCHEMA_VERSION,
} from './knowledge-contract.js';
import { defaultRagFlowAdapter } from '../integrations/ragflow-adapter.js';
import {
  RagFlowError,
  RAGFLOW_ERROR_CODES,
  type RagflowAdapter,
} from '../integrations/ragflow-types.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

export const KNOWLEDGE_INDEX_BUILD_STATUSES = Object.freeze([
  'PENDING', 'BUILDING', 'BUILT', 'VERIFYING', 'VERIFIED', 'PUBLISHED', 'DEPRECATED', 'FAILED', 'VERIFY_FAILED',
] as const);
export type KnowledgeIndexBuildStatus = (typeof KNOWLEDGE_INDEX_BUILD_STATUSES)[number];

/** 契约 §6.1 合法迁移表；其余一律 409 KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID。 */
export const KNOWLEDGE_INDEX_BUILD_TRANSITIONS: Record<KnowledgeIndexBuildStatus, readonly KnowledgeIndexBuildStatus[]> = Object.freeze({
  PENDING: Object.freeze(['BUILDING'] as const),
  BUILDING: Object.freeze(['BUILT', 'FAILED'] as const),
  BUILT: Object.freeze(['VERIFYING'] as const),
  VERIFYING: Object.freeze(['VERIFIED', 'VERIFY_FAILED'] as const),
  VERIFIED: Object.freeze(['PUBLISHED'] as const),
  PUBLISHED: Object.freeze(['DEPRECATED'] as const),
  DEPRECATED: Object.freeze([] as const),
  FAILED: Object.freeze([] as const),
  VERIFY_FAILED: Object.freeze([] as const),
});

export const KNOWLEDGE_INDEX_BUILD_TERMINAL_STATUSES = Object.freeze(['DEPRECATED', 'FAILED', 'VERIFY_FAILED'] as const);
/** 建索引允许的版本生命周期（契约 §5 / §7）。 */
export const KNOWLEDGE_BUILD_ELIGIBLE_VERSION_STATES = Object.freeze(['FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED'] as const);
/** 发布 Index Build 允许的版本生命周期（契约 §6.4）。 */
export const KNOWLEDGE_PUBLISH_ELIGIBLE_VERSION_STATES = Object.freeze(['EVALUATED', 'APPROVED', 'PUBLISHED'] as const);
export const KNOWLEDGE_REBUILD_ELIGIBLE_VERSION_STATES = KNOWLEDGE_BUILD_ELIGIBLE_VERSION_STATES;

export const KNOWLEDGE_INDEX_BUILD_ACTIONS = Object.freeze({
  build: 'ast.knowledge.index.build',
  verify: 'ast.knowledge.index.verify',
  publish: 'ast.knowledge.index.publish',
  deprecate: 'ast.knowledge.index.deprecate',
  read: 'ast.version.read',
} as const);

const STATUS_SET = new Set<string>(KNOWLEDGE_INDEX_BUILD_STATUSES);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const iso = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' && value ? value : null;

export function isKnowledgeIndexBuildStatus(value: unknown): value is KnowledgeIndexBuildStatus {
  return typeof value === 'string' && STATUS_SET.has(value);
}

export function isLegalKnowledgeIndexBuildTransition(from: unknown, to: unknown): boolean {
  if (!isKnowledgeIndexBuildStatus(from) || !isKnowledgeIndexBuildStatus(to)) return false;
  return KNOWLEDGE_INDEX_BUILD_TRANSITIONS[from].includes(to);
}

/** 版本生命周期（兼容历史行：未投影时按 FROZEN/DEPRECATED 推导，不臆造更强状态）。 */
function versionLifecycleOf(version: any): string {
  if (isNonEmptyString(version?.lifecycle_state)) return version.lifecycle_state!;
  return version?.status === 'DEPRECATED' ? 'DEPRECATED' : 'FROZEN';
}

interface BuildContext {
  build: any;
  version: any;
  asset: any;
  content: any;
  lines: KnowledgeManifestLine[];
  artifact: any;
  tenantId: string;
}

function buildAssetRow(version: any): Record<string, unknown> {
  return {
    id: version.asset_id,
    tenant_id: version.definition_tenant_id,
    owner: version.owner,
    status: version.definition_status,
    asset_type_code: version.definition_asset_type_code,
    canonical_kind: version.definition_canonical_kind,
    kind: version.kind ?? version.definition_kind,
  };
}

async function loadBuildContext(db: Db, indexBuildId: string): Promise<BuildContext | null> {
  const build = (await db.query(
    `SELECT kib.*,
            av.asset_id AS version_asset_id, av.version AS version_label, av.schema AS version_schema,
            av.lifecycle_state AS version_lifecycle_state, av.status AS version_status,
            av.content_digest AS version_content_digest, av.asset_type_code AS version_asset_type_code,
            ad.tenant_id AS definition_tenant_id, ad.owner, ad.status AS definition_status,
            ad.canonical_kind AS definition_canonical_kind, ad.asset_type_code AS definition_asset_type_code,
            ad.kind AS definition_kind
       FROM knowledge_index_build kib
       JOIN asset_version av ON av.id = kib.asset_version_id
       JOIN asset_definition ad ON ad.id = kib.asset_id
      WHERE kib.index_build_id = $1`,
    [indexBuildId],
  )).rows[0];
  if (!build) return null;
  const version = {
    ...build,
    id: build.asset_version_id,
    asset_id: build.version_asset_id,
    version: build.version_label,
    schema: build.version_schema,
    lifecycle_state: build.version_lifecycle_state,
    status: build.version_status,
    content_digest: build.version_content_digest,
    asset_type_code: build.version_asset_type_code,
  };
  const artifact = (await db.query(
    `SELECT * FROM asset_artifact
      WHERE asset_version_id=$1 AND kind='COMPILED' AND digest=$2
      ORDER BY created_at DESC LIMIT 1`,
    [build.asset_version_id, build.document_manifest_digest],
  )).rows[0] ?? null;
  let lines: KnowledgeManifestLine[] = [];
  if (artifact) lines = manifestLinesFromArtifact(artifact);
  return { build, version, asset: buildAssetRow(build), content: build.version_schema, lines, artifact, tenantId: build.tenant_id };
}

async function requireBuildPermission(
  pool: Pool,
  req: any,
  ctx: BuildContext,
  input: { level: 'VIEW' | 'MAINTAIN'; action: string; requireHuman?: boolean; requestedTenant?: unknown },
): Promise<void> {
  await requireAssetPermission(pool, req, {
    assetId: ctx.build.asset_id,
    versionId: ctx.build.asset_version_id,
    level: input.level,
    action: input.action,
    resourceType: 'knowledge_index_build',
    resourceId: ctx.build.index_build_id,
    requestedTenant: input.requestedTenant ?? (req.query as any)?.tenantId,
    assetRow: ctx.asset,
    requireHuman: input.requireHuman,
  });
}

export function knowledgeIndexBuildView(ctx: BuildContext, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const build = ctx.build;
  const evidence = build.build_evidence && typeof build.build_evidence === 'object' ? build.build_evidence : {};
  return {
    indexBuildId: build.index_build_id,
    tenantId: build.tenant_id,
    assetId: build.asset_id,
    assetVersionId: build.asset_version_id,
    version: ctx.version?.version ?? null,
    versionLifecycleState: ctx.version ? versionLifecycleOf(ctx.version) : null,
    contentDigest: build.content_digest,
    documentManifestDigest: build.document_manifest_digest,
    buildSpecDigest: build.build_spec_digest,
    engineConfigDigest: build.engine_config_digest,
    indexBuildDigest: build.verification_digest ?? build.build_spec_digest,
    providerRef: build.provider_ref,
    engine: build.engine,
    engineVersion: build.engine_version ?? null,
    engineConfig: evidence.engineConfig ?? null,
    engineDatasetId: build.engine_dataset_id ?? null,
    engineIndexVersion: build.engine_index_version ?? null,
    status: build.status,
    statusReason: build.status_reason ?? null,
    terminal: (KNOWLEDGE_INDEX_BUILD_TERMINAL_STATUSES as readonly string[]).includes(build.status),
    documentCount: Number(build.document_count ?? 0),
    chunkCount: Number(build.chunk_count ?? 0),
    verificationDigest: build.verification_digest ?? null,
    verificationProbe: build.verification_probe ?? {},
    buildEvidence: evidence,
    adapterMode: evidence.adapterMode ?? null,
    idempotencyKey: build.idempotency_key,
    requestedBy: build.requested_by ?? null,
    requestedAt: iso(build.requested_at),
    builtAt: iso(build.built_at),
    verifiedAt: iso(build.verified_at),
    publishedAt: iso(build.published_at),
    deprecatedAt: iso(build.deprecated_at),
    deprecatedBy: build.deprecated_by ?? null,
    deprecateReason: build.deprecate_reason ?? null,
    revision: Number(build.revision ?? 1),
    createdAt: iso(build.created_at),
    updatedAt: iso(build.updated_at),
    ...extra,
  };
}

// ==================== engineConfig / providerRef ====================

const ENGINE_CONFIG_KEYS = ['engine', 'engineVersion', 'embeddingModelRef', 'indexParams', 'similarityMetric', 'chunkTableSchemaVersion'];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function fieldError(field: string, message: string): never {
  throw assetError(422, 'ASSET_TYPE_CONTENT_INVALID', `knowledge index build spec field ${field} is invalid: ${message}`, {
    domainCode: 'KNOWLEDGE_INDEX_BUILD_SPEC_INVALID', field,
  });
}

export function normalizeEngineConfig(raw: unknown): Record<string, unknown> {
  if (!isPlainObject(raw)) fieldError('engineConfig', 'must be a JSON object');
  const unknown = Object.keys(raw).filter((key) => !ENGINE_CONFIG_KEYS.includes(key));
  if (unknown.length) fieldError('engineConfig', `unknown keys ${unknown.join(',')}`);
  const engine = isNonEmptyString(raw.engine) ? raw.engine.trim() : '';
  if (!engine || engine.length > 64) fieldError('engineConfig.engine', 'must be a non-empty string (<=64 chars)');
  const embeddingModelRef = isNonEmptyString(raw.embeddingModelRef) ? raw.embeddingModelRef.trim() : '';
  if (!embeddingModelRef || embeddingModelRef.length > 200) {
    fieldError('engineConfig.embeddingModelRef', 'must be a non-empty string (<=200 chars)');
  }
  const indexParams = raw.indexParams === undefined ? {} : raw.indexParams;
  if (!isPlainObject(indexParams)) fieldError('engineConfig.indexParams', 'must be a JSON object');
  if (Buffer.byteLength(JSON.stringify(indexParams), 'utf8') > 8192) fieldError('engineConfig.indexParams', 'exceeds 8192 bytes');
  const similarityMetric = isNonEmptyString(raw.similarityMetric) ? raw.similarityMetric.trim() : 'cosine';
  const chunkTableSchemaVersion = isNonEmptyString(raw.chunkTableSchemaVersion) ? raw.chunkTableSchemaVersion.trim() : 'v1';
  const engineVersion = isNonEmptyString(raw.engineVersion) ? raw.engineVersion.trim() : undefined;
  return {
    engine,
    ...(engineVersion ? { engineVersion } : {}),
    embeddingModelRef,
    indexParams,
    similarityMetric,
    chunkTableSchemaVersion,
  };
}

export function normalizeProviderRef(raw: unknown): string {
  const value = isNonEmptyString(raw) ? raw.trim() : 'ragflow-provider@1.0.0';
  if (!KNOWLEDGE_PROVIDER_REF_PATTERN.test(value)) {
    throw assetError(422, 'ASSET_TYPE_CONTENT_INVALID',
      'providerRef must match ^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+[.][0-9]+[.][0-9]+$', {
        domainCode: 'KNOWLEDGE_PROVIDER_REF_INVALID', providerRef: value,
      });
  }
  return value;
}

// ==================== 事务与状态迁移 ====================

async function withTransaction<T>(pool: Pool, work: (client: any) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const PATCH_COLUMNS = new Set([
  'engine_dataset_id', 'engine_index_version', 'status_reason', 'document_count', 'chunk_count',
  'verification_digest', 'verification_probe', 'build_evidence',
  'built_at', 'verified_at', 'published_at', 'deprecated_at', 'deprecated_by', 'deprecate_reason',
]);
const JSONB_COLUMNS = new Set(['verification_probe', 'build_evidence']);

interface TransitionInput {
  indexBuildId: string;
  from: KnowledgeIndexBuildStatus;
  to: KnowledgeIndexBuildStatus;
  /** 若提供则做 revision 乐观锁；否则用读取到的 revision。 */
  revision?: number;
  eventKey: string;
  tenantId: string;
  actor: { actorType: string; actorId: string };
  requestId: string;
  reason?: string | null;
  patch?: Record<string, unknown>;
  audit?: { action: string; reasonCode: string; payload: Record<string, unknown> };
}

/** 状态迁移 + 事件（+ 可选审计）同事务；幂等键已存在同事实 → replayed。 */
async function transitionIndexBuild(pool: Pool, input: TransitionInput): Promise<{ build: any; replayed: boolean }> {
  return withTransaction(pool, async (client) => {
    const current = (await client.query('SELECT * FROM knowledge_index_build WHERE index_build_id=$1 FOR UPDATE', [input.indexBuildId])).rows[0];
    if (!current) throw assetError(404, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_FOUND, 'knowledge index build not found');

    const existingEvent = (await client.query(
      'SELECT * FROM knowledge_index_build_event WHERE idempotency_key=$1',
      [input.eventKey],
    )).rows[0];
    if (existingEvent) {
      if (existingEvent.index_build_id !== input.indexBuildId
        || existingEvent.from_status !== input.from
        || existingEvent.to_status !== input.to) {
        throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_CONFLICT,
          'the build event idempotency key was used for a different transition', {
            idempotencyKey: input.eventKey,
            existing: { from: existingEvent.from_status, to: existingEvent.to_status },
          });
      }
      return { build: current, replayed: true };
    }
    if (current.status !== input.from) {
      throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_TRANSITION_INVALID,
        `illegal knowledge index build transition ${current.status} -> ${input.to}`, {
          from: current.status, to: input.to,
          allowed: [...(KNOWLEDGE_INDEX_BUILD_TRANSITIONS[current.status as KnowledgeIndexBuildStatus] ?? [])],
        });
    }
    if (input.revision !== undefined && Number(current.revision) !== Number(input.revision)) {
      throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_CONFLICT,
        'knowledge index build revision conflict', {
          indexBuildId: input.indexBuildId, expectedRevision: input.revision, actualRevision: current.revision,
        });
    }

    const assignments = ['status=$2', 'updated_at=now()', 'revision=revision+1'];
    const values: unknown[] = [input.indexBuildId, input.to];
    for (const [column, value] of Object.entries(input.patch ?? {})) {
      if (!PATCH_COLUMNS.has(column)) continue;
      values.push(JSONB_COLUMNS.has(column) ? JSON.stringify(value ?? {}) : value ?? null);
      assignments.push(`${column}=$${values.length}${JSONB_COLUMNS.has(column) ? '::jsonb' : ''}`);
    }
    const updated = (await client.query(
      `UPDATE knowledge_index_build SET ${assignments.join(', ')}
        WHERE index_build_id=$1 AND revision=$${values.length + 1}
        RETURNING *`,
      [...values, current.revision],
    )).rows[0];
    if (!updated) {
      throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_CONFLICT,
        'knowledge index build revision conflict', { indexBuildId: input.indexBuildId });
    }

    await client.query(
      `INSERT INTO knowledge_index_build_event
         (event_id, idempotency_key, tenant_id, index_build_id, from_status, to_status, actor_type, actor, reason, occurred_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        `kibe.${randomUUID()}`, input.eventKey, input.tenantId, input.indexBuildId, input.from, input.to,
        input.actor.actorType, input.actor.actorId, input.reason ?? null,
      ],
    );

    if (input.audit) {
      await auditAssetAllow(client, {
        tenantId: input.tenantId,
        action: input.audit.action,
        resourceType: 'knowledge_index_build',
        resourceId: input.indexBuildId,
        safeReasonCode: input.audit.reasonCode,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        requestId: input.requestId,
        payload: input.audit.payload,
        payloadHash: digestContent(input.audit.payload),
        classification: 'internal',
      });
    }
    return { build: updated, replayed: false };
  });
}

async function recordCreationEvent(client: any, input: {
  indexBuildId: string; tenantId: string; actor: { actorType: string; actorId: string }; reason: string;
}): Promise<void> {
  await client.query(
    `INSERT INTO knowledge_index_build_event
       (event_id, idempotency_key, tenant_id, index_build_id, from_status, to_status, actor_type, actor, reason, occurred_at)
     VALUES ($1,$2,$3,$4,NULL,'PENDING',$5,$6,$7,now())
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [
      `kibe.${randomUUID()}`, `kib:create:${input.indexBuildId}`, input.tenantId, input.indexBuildId,
      input.actor.actorType, input.actor.actorId, input.reason,
    ],
  );
}

function truncateReason(value: unknown, max = 500): string | null {
  if (!isNonEmptyString(value)) return null;
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

// ==================== 创建 ====================

export interface IndexBuildServiceOptions {
  /** 测试/灰度可注入；默认按 RAGFLOW_* 环境变量构造（mock 默认）。 */
  adapter?: RagflowAdapter;
  providerRef?: string;
}

function buildIdempotencyKey(req: any, body: Record<string, unknown>): string {
  const header = idempotencyKeyOf(req);
  if (header) return header;
  if (isNonEmptyString(body.idempotencyKey)) return body.idempotencyKey.trim();
  throw assetError(400, KNOWLEDGE_ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED,
    'Idempotency-Key header is required for knowledge index build writes', { field: 'Idempotency-Key' });
}

interface LoadedVersionRow extends Record<string, any> {}

async function loadKnowledgeVersionRow(pool: Pool, versionId: string): Promise<LoadedVersionRow | null> {
  return (await pool.query(
    `SELECT av.*, ad.tenant_id AS definition_tenant_id, ad.owner, ad.status AS definition_status,
            ad.canonical_kind AS definition_canonical_kind, ad.asset_type_code AS definition_asset_type_code,
            ad.kind AS definition_kind
       FROM asset_version av JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.id=$1`,
    [versionId],
  )).rows[0] ?? null;
}

function versionAssetRow(version: any): Record<string, unknown> {
  return {
    id: version.asset_id,
    tenant_id: version.definition_tenant_id,
    owner: version.owner,
    status: version.definition_status,
    asset_type_code: version.definition_asset_type_code ?? version.asset_type_code,
    canonical_kind: version.definition_canonical_kind,
    kind: version.definition_kind,
  };
}

/**
 * `POST /api/v1/knowledge/versions/:versionId/index-builds`
 * 幂等：同 Version + provider + buildSpec → 返回既有 indexBuildId（200）；同 Idempotency-Key 异事实 → 409。
 */
export async function createKnowledgeIndexBuild(
  pool: Pool,
  req: any,
  options: IndexBuildServiceOptions = {},
): Promise<{ build: Record<string, unknown>; created: boolean; replayed: boolean }> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const versionId = String(req.params.versionId ?? '').trim();
  const version = await loadKnowledgeVersionRow(pool, versionId);
  if (!version) throw assetError(404, KNOWLEDGE_ERROR_CODES.VERSION_NOT_FOUND, `knowledge version ${versionId} not found`);

  await requireAssetPermission(pool, req, {
    assetId: version.asset_id,
    versionId,
    level: 'MAINTAIN',
    action: KNOWLEDGE_INDEX_BUILD_ACTIONS.build,
    resourceType: 'asset_version',
    resourceId: versionId,
    requestedTenant: body.tenantId,
    assetRow: versionAssetRow(version),
    requireHuman: true,
  });

  const typeCode = String(version.asset_type_code ?? version.definition_asset_type_code ?? version.definition_canonical_kind ?? '').toLowerCase();
  if (typeCode !== 'knowledge') {
    throw assetError(404, KNOWLEDGE_ERROR_CODES.VERSION_NOT_FOUND, `version ${versionId} is not a knowledge version`);
  }
  const lifecycle = versionLifecycleOf(version);
  if (lifecycle === 'DEPRECATED') {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.VERSION_DEPRECATED, `knowledge version ${versionId} is deprecated`);
  }
  if (!(KNOWLEDGE_BUILD_ELIGIBLE_VERSION_STATES as readonly string[]).includes(lifecycle)) {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.VERSION_NOT_FROZEN,
      `knowledge version must be FROZEN/EVALUATED/APPROVED/PUBLISHED before indexing (current ${lifecycle})`, {
        assetVersionId: versionId, lifecycleState: lifecycle, allowed: [...KNOWLEDGE_BUILD_ELIGIBLE_VERSION_STATES],
      });
  }

  // 旧 P0 骨架（eaagp.knowledge/v1）资产必须先升级为 v2 新版本才可建索引（资产统一契约 §8）。
  const declaredSchemaVersion = String((version.schema as any)?.schemaVersion ?? '');
  if (declaredSchemaVersion === 'eaagp.knowledge/v1') {
    throw assetError(409, 'ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED',
      `knowledge version ${versionId} uses legacy eaagp.knowledge/v1; create an eaagp.knowledge/v2 version first`, {
        assetVersionId: versionId, schemaVersion: declaredSchemaVersion, requiredSchemaVersion: KNOWLEDGE_SCHEMA_VERSION,
      });
  }

  let contentDigest: string;
  try {
    contentDigest = recomputeKnowledgeContentDigest(version.schema);
  } catch (error: any) {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.DIGEST_MISMATCH,
      'knowledge version content is not a valid eaagp.knowledge/v2 document, cannot index', {
        assetVersionId: versionId, reason: String(error?.message ?? error),
      });
  }
  if (!version.content_digest || contentDigest !== version.content_digest) {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.DIGEST_MISMATCH,
      'asset_version.content_digest does not match the recomputed eaagp.knowledge/v2 digest', {
        assetVersionId: versionId, stored: version.content_digest ?? null, computed: contentDigest,
      });
  }
  const content = version.schema as Record<string, any>;
  const documentManifestDigest = String(content?.documentManifest?.artifactDigest ?? '');
  const artifact = (await pool.query(
    `SELECT * FROM asset_artifact
      WHERE asset_version_id=$1 AND kind='COMPILED' AND digest=$2
      ORDER BY created_at DESC LIMIT 1`,
    [versionId, documentManifestDigest],
  )).rows[0];
  if (!artifact) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      'document manifest artifact (kind=COMPILED) is missing or its digest does not match the version', {
        assetVersionId: versionId, expectedDigest: documentManifestDigest || null,
      });
  }
  const lines = manifestLinesFromArtifact(artifact);

  const engineConfig = normalizeEngineConfig(body.engineConfig ?? body.build);
  const engineConfigDigest = digestContent(engineConfig);
  const providerRef = normalizeProviderRef(body.providerRef ?? options.providerRef);
  const buildSpecDigest = digestContent({
    assetVersionId: versionId,
    contentDigest,
    documentManifestDigest,
    providerRef,
    engineConfigDigest,
  });
  const idempotencyKey = buildIdempotencyKey(req, body);
  const probe = normalizeVerificationProbe(body.verificationProbe, {
    documentIds: lines.map((line) => line.documentId),
    topK: Number(content?.retrieval?.topK ?? 5),
  });

  const existingByKey = (await pool.query(
    'SELECT * FROM knowledge_index_build WHERE tenant_id=$1 AND idempotency_key=$2',
    [version.definition_tenant_id, idempotencyKey],
  )).rows[0];
  if (existingByKey) {
    if (existingByKey.asset_version_id !== versionId || existingByKey.build_spec_digest !== buildSpecDigest) {
      throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_CONFLICT,
        'the Idempotency-Key was already used for a different knowledge index build fact', {
          idempotencyKey,
          existing: { assetVersionId: existingByKey.asset_version_id, buildSpecDigest: existingByKey.build_spec_digest },
          requested: { assetVersionId: versionId, buildSpecDigest },
        });
    }
    return {
      build: knowledgeIndexBuildView(
        { build: existingByKey, version, asset: versionAssetRow(version), content, lines, artifact, tenantId: existingByKey.tenant_id },
        { idempotentReplay: true },
      ),
      created: false,
      replayed: true,
    };
  }

  // KC-04 冻结选择：同 spec 的重复创建幂等返回同一 indexBuildId。
  const existingBySpec = (await pool.query(
    `SELECT * FROM knowledge_index_build
      WHERE asset_version_id=$1 AND provider_ref=$2 AND build_spec_digest=$3
        AND status NOT IN ('FAILED','VERIFY_FAILED')
      ORDER BY created_at DESC LIMIT 1`,
    [versionId, providerRef, buildSpecDigest],
  )).rows[0];
  if (existingBySpec) {
    // 同 spec 已有非失败 build → 幂等返回；已 DEPRECATED 的终态 build 不得被静默复用（契约 §6.1）。
    if (existingBySpec.status === 'DEPRECATED') {
      throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_DUPLICATE,
        'the identical build spec is already DEPRECATED; a rebuild must use a new build spec (engine config)', {
          existingIndexBuildId: existingBySpec.index_build_id,
          assetVersionId: versionId,
          buildSpecDigest,
          status: existingBySpec.status,
        });
    }
    return {
      build: knowledgeIndexBuildView(
        { build: existingBySpec, version, asset: versionAssetRow(version), content, lines, artifact, tenantId: existingBySpec.tenant_id },
        { idempotentReplay: true },
      ),
      created: false,
      replayed: true,
    };
  }

  const actor = actorOf(req);
  const requestId = requestIdOf(req);
  const tenantId = String(version.definition_tenant_id);
  const indexBuildId = `kib.${randomUUID()}`;
  const engineConfigEvidence = { ...engineConfig };
  let inserted: any;
  try {
    inserted = await withTransaction(pool, async (client) => {
      const row = (await client.query(
        `INSERT INTO knowledge_index_build
           (index_build_id, tenant_id, asset_id, asset_version_id, content_digest, document_manifest_digest,
            build_spec_digest, provider_ref, engine, engine_version, engine_dataset_id, engine_index_version,
            engine_config_digest, status, status_reason, document_count, chunk_count, idempotency_key,
            requested_by, verification_probe, build_evidence, revision)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULL,NULL,$11,'PENDING',NULL,$12,$13,$14,$15,$16::jsonb,$17::jsonb,1)
         RETURNING *`,
        [
          indexBuildId, tenantId, version.asset_id, versionId, contentDigest, documentManifestDigest,
          buildSpecDigest, providerRef, engineConfig.engine, engineConfig.engineVersion ?? null,
          engineConfigDigest, lines.length, lines.reduce((sum, line) => sum + line.chunkCount, 0),
          idempotencyKey, actor.actorId, JSON.stringify(probe),
          JSON.stringify({ engineConfig: engineConfigEvidence, providerRef, requestedAt: new Date().toISOString() }),
        ],
      )).rows[0];
      await recordCreationEvent(client, {
        indexBuildId, tenantId, actor, reason: 'knowledge index build requested (PENDING)',
      });
      const payload = {
        indexBuildId,
        assetId: version.asset_id,
        assetVersionId: versionId,
        contentDigest,
        documentManifestDigest,
        buildSpecDigest,
        engineConfigDigest,
        providerRef,
        engine: engineConfig.engine,
      };
      await auditAssetAllow(client, {
        tenantId,
        action: KNOWLEDGE_INDEX_BUILD_ACTIONS.build,
        resourceType: 'knowledge_index_build',
        resourceId: indexBuildId,
        safeReasonCode: 'KNOWLEDGE_INDEX_BUILD_REQUESTED',
        actorType: actor.actorType,
        actorId: actor.actorId,
        requestId,
        payload,
        payloadHash: digestContent(payload),
        classification: 'internal',
      });
      return row;
    });
  } catch (error: any) {
    if (error?.code === '23505') {
      // 并发重复创建：按 spec 或幂等键回读既有事实（幂等），否则 409。
      const raced = (await pool.query(
        `SELECT * FROM knowledge_index_build
          WHERE (tenant_id=$1 AND idempotency_key=$2)
             OR (asset_version_id=$3 AND provider_ref=$4 AND build_spec_digest=$5 AND status NOT IN ('FAILED','VERIFY_FAILED'))
          ORDER BY created_at DESC LIMIT 1`,
        [tenantId, idempotencyKey, versionId, providerRef, buildSpecDigest],
      )).rows[0];
      if (raced) {
        return {
          build: knowledgeIndexBuildView(
            { build: raced, version, asset: versionAssetRow(version), content, lines, artifact, tenantId: raced.tenant_id },
            { idempotentReplay: true },
          ),
          created: false,
          replayed: true,
        };
      }
      throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_CONFLICT,
        'concurrent knowledge index build creation conflicted', { assetVersionId: versionId, buildSpecDigest });
    }
    throw error;
  }

  const run = await runAdapterBuild(pool, {
    build: inserted, version, asset: versionAssetRow(version), content, lines, artifact, tenantId,
  }, { adapter: options.adapter ?? defaultRagFlowAdapter(process.env), engineConfig, contentDigest, documentManifestDigest, actor, requestId });
  return { build: run, created: true, replayed: false };
}

/** 执行引擎侧构建：PENDING→BUILDING → Adapter（dataset/documents/index/poll）→ BUILT/FAILED。 */
async function runAdapterBuild(
  pool: Pool,
  ctx: BuildContext,
  input: {
    adapter: RagflowAdapter;
    engineConfig: Record<string, unknown>;
    contentDigest: string;
    documentManifestDigest: string;
    actor: { actorType: string; actorId: string };
    requestId: string;
  },
): Promise<Record<string, unknown>> {
  const buildId = ctx.build.index_build_id;
  const startedAt = new Date().toISOString();
  const building = await transitionIndexBuild(pool, {
    indexBuildId: buildId,
    from: 'PENDING',
    to: 'BUILDING',
    revision: Number(ctx.build.revision),
    eventKey: `kib:build:${buildId}`,
    tenantId: ctx.tenantId,
    actor: input.actor,
    requestId: input.requestId,
    reason: 'adapter accepted the knowledge index build',
  });
  ctx = { ...ctx, build: building.build };

  try {
    const dataset = await input.adapter.createDataset({
      tenantId: ctx.tenantId,
      assetId: ctx.build.asset_id,
      assetVersionId: ctx.build.asset_version_id,
      contentDigest: input.contentDigest,
      buildSpecDigest: ctx.build.build_spec_digest,
      engineConfig: input.engineConfig as any,
    });
    for (const line of ctx.lines) {
      await input.adapter.uploadDocument({
        engineDatasetId: dataset.engineDatasetId,
        document: {
          documentId: line.documentId,
          sourceId: line.sourceId,
          sourceGeneration: line.sourceGeneration,
          mimeType: line.mimeType,
          contentDigest: line.contentDigest,
          chunkingDigest: line.chunkingDigest,
          chunkCount: line.chunkCount,
          aclRef: line.aclRef,
        },
      });
    }
    const started = await input.adapter.startIndexBuild({
      engineDatasetId: dataset.engineDatasetId,
      assetVersionId: ctx.build.asset_version_id,
      buildSpecDigest: ctx.build.build_spec_digest,
      documents: ctx.lines.map((line) => ({
        documentId: line.documentId,
        sourceId: line.sourceId,
        sourceGeneration: line.sourceGeneration,
        mimeType: line.mimeType,
        contentDigest: line.contentDigest,
        chunkingDigest: line.chunkingDigest,
        chunkCount: line.chunkCount,
        aclRef: line.aclRef,
      })),
      chunking: (ctx.content as any)?.chunking ?? {},
    });
    const polled = await input.adapter.pollStatus({
      engineDatasetId: dataset.engineDatasetId,
      engineIndexVersion: started.engineIndexVersion,
    });
    const evidence = {
      adapterMode: input.adapter.mode,
      providerRef: input.adapter.providerRef,
      engineConfig: input.engineConfig,
      startedAt,
      finishedAt: new Date().toISOString(),
      documentCount: started.documentCount,
      chunkCount: started.chunkCount,
      engineIndexVersion: polled.engineIndexVersion ?? started.engineIndexVersion,
      pollStatus: polled.status,
    };
    if (polled.status === 'FAILED') {
      const failed = await transitionIndexBuild(pool, {
        indexBuildId: buildId,
        from: 'BUILDING',
        to: 'FAILED',
        revision: Number(ctx.build.revision),
        eventKey: `kib:built:${buildId}:failed`,
        tenantId: ctx.tenantId,
        actor: input.actor,
        requestId: input.requestId,
        reason: polled.reason ?? 'engine reported FAILED',
        patch: {
          engine_dataset_id: dataset.engineDatasetId,
          status_reason: truncateReason(polled.reason ?? 'engine reported FAILED'),
          build_evidence: evidence,
        },
      });
      return knowledgeIndexBuildView({ ...ctx, build: failed.build });
    }
    if (polled.status === 'BUILDING') {
      // 真实引擎异步构建：保持 BUILDING，由 GET 轮询（mock 不会走这里）。
      const pending = await withTransaction(pool, async (client) => (await client.query(
        `UPDATE knowledge_index_build
            SET engine_dataset_id=$2, engine_index_version=$3, build_evidence=$4::jsonb, updated_at=now(), revision=revision+1
          WHERE index_build_id=$1 RETURNING *`,
        [buildId, dataset.engineDatasetId, polled.engineIndexVersion ?? started.engineIndexVersion, JSON.stringify(evidence)],
      )).rows[0]);
      return knowledgeIndexBuildView({ ...ctx, build: pending });
    }
    const built = await transitionIndexBuild(pool, {
      indexBuildId: buildId,
      from: 'BUILDING',
      to: 'BUILT',
      revision: Number(ctx.build.revision),
      eventKey: `kib:built:${buildId}:${polled.engineIndexVersion ?? started.engineIndexVersion}`,
      tenantId: ctx.tenantId,
      actor: input.actor,
      requestId: input.requestId,
      reason: 'engine returned dataset/index version',
      patch: {
        engine_dataset_id: dataset.engineDatasetId,
        engine_index_version: polled.engineIndexVersion ?? started.engineIndexVersion,
        document_count: started.documentCount,
        chunk_count: started.chunkCount,
        built_at: started.builtAt ?? new Date().toISOString(),
        status_reason: null,
        build_evidence: evidence,
      },
    });
    return knowledgeIndexBuildView({ ...ctx, build: built.build });
  } catch (error: any) {
    const reason = truncateReason(error?.message ?? String(error)) ?? 'engine build failed';
    const failed = await transitionIndexBuild(pool, {
      indexBuildId: buildId,
      from: 'BUILDING',
      to: 'FAILED',
      revision: Number(ctx.build.revision),
      eventKey: `kib:built:${buildId}:failed:${digestContent(reason).slice(7, 19)}`,
      tenantId: ctx.tenantId,
      actor: input.actor,
      requestId: input.requestId,
      reason,
      patch: {
        status_reason: reason,
        build_evidence: {
          adapterMode: input.adapter.mode,
          providerRef: input.adapter.providerRef,
          engineConfig: input.engineConfig,
          startedAt,
          finishedAt: new Date().toISOString(),
          errorCode: error instanceof RagFlowError ? error.code : (error?.code ?? 'RAGFLOW_INDEX_BUILD_FAILED'),
        },
      },
    }).catch(() => null);
    if (!failed) throw error;
    return knowledgeIndexBuildView({ ...ctx, build: failed.build });
  }
}

// ==================== 查询 ====================

export async function listKnowledgeIndexBuilds(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const versionId = String(req.params.versionId ?? '').trim();
  const version = await loadKnowledgeVersionRow(pool, versionId);
  if (!version) throw assetError(404, KNOWLEDGE_ERROR_CODES.VERSION_NOT_FOUND, `knowledge version ${versionId} not found`);
  await requireAssetPermission(pool, req, {
    assetId: version.asset_id,
    versionId,
    level: 'VIEW',
    action: KNOWLEDGE_INDEX_BUILD_ACTIONS.read,
    resourceType: 'asset_version',
    resourceId: versionId,
    requestedTenant: (req.query as any)?.tenantId,
    assetRow: versionAssetRow(version),
  });
  const rows = (await pool.query(
    `SELECT * FROM knowledge_index_build WHERE asset_version_id=$1 ORDER BY created_at DESC, index_build_id`,
    [versionId],
  )).rows;
  return {
    assetVersionId: versionId,
    contentDigest: version.content_digest ?? null,
    items: rows.map((row: any) => knowledgeIndexBuildView({
      build: row,
      version,
      asset: versionAssetRow(version),
      content: version.schema,
      lines: [],
      artifact: null,
      tenantId: row.tenant_id,
    })),
    nextCursor: null,
  };
}

export async function getKnowledgeIndexBuild(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const indexBuildId = String(req.params.indexBuildId ?? '').trim();
  const ctx = await loadBuildContext(pool, indexBuildId);
  if (!ctx) throw assetError(404, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_FOUND, `knowledge index build ${indexBuildId} not found`);
  await requireBuildPermission(pool, req, ctx, { level: 'VIEW', action: KNOWLEDGE_INDEX_BUILD_ACTIONS.read });
  return knowledgeIndexBuildView(ctx);
}

// ==================== 验证 ====================

function probeFromBuild(ctx: BuildContext): KnowledgeVerificationProbe {
  return normalizeVerificationProbe(ctx.build.verification_probe, {
    documentIds: ctx.lines.map((line) => line.documentId),
    topK: Number((ctx.content as any)?.retrieval?.topK ?? 5),
  });
}

/**
 * `POST /api/v1/knowledge/index-builds/:indexBuildId/verify`
 * BUILT→VERIFYING→VERIFIED/VERIFY_FAILED；探针可复现，失败写 verification_probe.failures[]。
 */
export async function verifyKnowledgeIndexBuild(
  pool: Pool,
  req: any,
  options: IndexBuildServiceOptions = {},
): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const indexBuildId = String(req.params.indexBuildId ?? '').trim();
  let ctx = await loadBuildContext(pool, indexBuildId);
  if (!ctx) throw assetError(404, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_FOUND, `knowledge index build ${indexBuildId} not found`);
  await requireBuildPermission(pool, req, ctx, {
    level: 'MAINTAIN', action: KNOWLEDGE_INDEX_BUILD_ACTIONS.verify, requestedTenant: body.tenantId,
  });
  const actor = actorOf(req);
  const requestId = requestIdOf(req);

  if (ctx.build.status === 'VERIFIED' || ctx.build.status === 'PUBLISHED' || ctx.build.status === 'DEPRECATED') {
    return knowledgeIndexBuildView(ctx, { idempotentReplay: true });
  }
  if (ctx.build.status !== 'BUILT') {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_TRANSITION_INVALID,
      `illegal knowledge index build transition ${ctx.build.status} -> VERIFYING`, {
        from: ctx.build.status, to: 'VERIFYING', allowed: [...(KNOWLEDGE_INDEX_BUILD_TRANSITIONS[ctx.build.status as KnowledgeIndexBuildStatus] ?? [])],
      });
  }
  if (!ctx.artifact || !ctx.lines.length) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      'document manifest artifact is not readable; cannot run the verification probe', { indexBuildId });
  }
  const probe = probeFromBuild(ctx);
  const verifying = await transitionIndexBuild(pool, {
    indexBuildId,
    from: 'BUILT',
    to: 'VERIFYING',
    revision: Number(ctx.build.revision),
    eventKey: `kib:verify:${indexBuildId}`,
    tenantId: ctx.tenantId,
    actor,
    requestId,
    reason: 'verification probe started',
  });
  ctx = { ...ctx, build: verifying.build };

  const adapter = options.adapter ?? defaultRagFlowAdapter(process.env);
  const aclRefs = [String((ctx.content as any)?.acl?.aclRef ?? ''), String((ctx.content as any)?.sourceSnapshot?.aclRef ?? '')]
    .filter(Boolean);
  let outcome: ReturnType<typeof evaluateKnowledgeVerification>;
  try {
    const result = await adapter.retrieve({
      tenantId: ctx.tenantId,
      assetVersionId: ctx.build.asset_version_id,
      indexBuildId,
      engineDatasetId: String(ctx.build.engine_dataset_id),
      engineIndexVersion: ctx.build.engine_index_version ?? null,
      query: probe.query,
      topK: probe.topK,
      aclRefs,
    });
    outcome = evaluateKnowledgeVerification({
      probe,
      items: result.items.map((item) => ({
        chunkId: item.chunkId,
        documentId: item.documentId,
        sourceId: item.sourceId,
        sourceGeneration: item.sourceGeneration,
        contentDigest: item.contentDigest,
        score: item.score,
      })),
      engineIndexVersion: result.engineIndexVersion,
      buildEngineIndexVersion: ctx.build.engine_index_version ?? null,
      manifestLines: ctx.lines,
      deniedCount: result.deniedCount,
    });
  } catch (error: any) {
    const code = error instanceof RagFlowError ? error.code : (error?.code ?? RAGFLOW_ERROR_CODES.PROVIDER_UNAVAILABLE);
    const message = truncateReason(error?.message ?? String(error)) ?? 'verification probe failed';
    const verificationDigest = digestContent({
      probe,
      observed: { error: { code, message }, itemCount: 0, documentIds: [], chunkCount: 0 },
    });
    const failed = await transitionIndexBuild(pool, {
      indexBuildId,
      from: 'VERIFYING',
      to: 'VERIFY_FAILED',
      revision: Number(ctx.build.revision),
      eventKey: `kib:verified-failed:${indexBuildId}:${verificationDigest}`,
      tenantId: ctx.tenantId,
      actor,
      requestId,
      reason: message,
      patch: {
        verification_digest: verificationDigest,
        verification_probe: { ...probe, failures: [{ code, detail: message }], observed: { itemCount: 0, documentIds: [], chunkCount: 0 } },
        status_reason: message,
      },
      audit: {
        action: KNOWLEDGE_INDEX_BUILD_ACTIONS.verify,
        reasonCode: 'KNOWLEDGE_INDEX_BUILD_VERIFY_FAILED',
        payload: { indexBuildId, verificationDigest, failureCode: code },
      },
    });
    return knowledgeIndexBuildView({ ...ctx, build: failed.build });
  }

  const failures = outcome.failures;
  const statusReason = failures.length ? failures.map((failure) => `${failure.code}: ${failure.detail}`).join(' | ').slice(0, 500) : null;
  const verified = await transitionIndexBuild(pool, {
    indexBuildId,
    from: 'VERIFYING',
    to: outcome.passed ? 'VERIFIED' : 'VERIFY_FAILED',
    revision: Number(ctx.build.revision),
    eventKey: `kib:verified:${indexBuildId}:${outcome.verificationDigest}`,
    tenantId: ctx.tenantId,
    actor,
    requestId,
    reason: outcome.passed ? 'verification probe passed' : statusReason,
    patch: {
      verification_digest: outcome.verificationDigest,
      verification_probe: { ...probe, failures, observed: outcome.observed },
      verified_at: outcome.passed ? new Date().toISOString() : null,
      status_reason: statusReason,
    },
    audit: {
      action: KNOWLEDGE_INDEX_BUILD_ACTIONS.verify,
      reasonCode: outcome.passed ? 'KNOWLEDGE_INDEX_BUILD_VERIFIED' : 'KNOWLEDGE_INDEX_BUILD_VERIFY_FAILED',
      payload: {
        indexBuildId,
        verificationDigest: outcome.verificationDigest,
        passed: outcome.passed,
        itemCount: outcome.observed.itemCount,
        documentIds: outcome.observed.documentIds,
        failureCodes: failures.map((failure) => failure.code),
      },
    },
  });
  return knowledgeIndexBuildView({ ...ctx, build: verified.build });
}

// ==================== 发布 / 废弃 ====================

/** `POST /api/v1/knowledge/index-builds/:indexBuildId/publish`（VERIFIED→PUBLISHED，MAINTAIN+human）。 */
export async function publishKnowledgeIndexBuild(
  pool: Pool,
  req: any,
): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const indexBuildId = String(req.params.indexBuildId ?? '').trim();
  const ctx = await loadBuildContext(pool, indexBuildId);
  if (!ctx) throw assetError(404, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_FOUND, `knowledge index build ${indexBuildId} not found`);
  await requireBuildPermission(pool, req, ctx, {
    level: 'MAINTAIN', action: KNOWLEDGE_INDEX_BUILD_ACTIONS.publish, requireHuman: true, requestedTenant: body.tenantId,
  });
  if (ctx.build.status === 'PUBLISHED') return knowledgeIndexBuildView(ctx, { idempotentReplay: true });
  if (ctx.build.status !== 'VERIFIED') {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_VERIFIED,
      `knowledge index build must be VERIFIED before publish (current ${ctx.build.status})`, {
        indexBuildId, status: ctx.build.status, verifiedAt: iso(ctx.build.verified_at),
      });
  }
  if (!ctx.build.verified_at || !ctx.build.engine_index_version) {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_VERIFIED,
      'knowledge index build has no verified_at/engine_index_version evidence', { indexBuildId });
  }
  const lifecycle = versionLifecycleOf(ctx.version);
  if (!(KNOWLEDGE_PUBLISH_ELIGIBLE_VERSION_STATES as readonly string[]).includes(lifecycle)) {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_TRANSITION_INVALID,
      `knowledge version lifecycle ${lifecycle} is not eligible for publishing an index build`, {
        indexBuildId, assetVersionId: ctx.build.asset_version_id, lifecycleState: lifecycle,
        allowedVersionStates: [...KNOWLEDGE_PUBLISH_ELIGIBLE_VERSION_STATES],
      });
  }
  const actor = actorOf(req);
  const requestId = requestIdOf(req);
  const published = await transitionIndexBuild(pool, {
    indexBuildId,
    from: 'VERIFIED',
    to: 'PUBLISHED',
    revision: Number(ctx.build.revision),
    eventKey: `kib:publish:${indexBuildId}:${ctx.build.verification_digest ?? 'no-verification'}`,
    tenantId: ctx.tenantId,
    actor,
    requestId,
    reason: 'knowledge index build published',
    patch: { published_at: new Date().toISOString() },
    audit: {
      action: KNOWLEDGE_INDEX_BUILD_ACTIONS.publish,
      reasonCode: 'KNOWLEDGE_INDEX_BUILD_PUBLISHED',
      payload: {
        indexBuildId,
        assetId: ctx.build.asset_id,
        assetVersionId: ctx.build.asset_version_id,
        contentDigest: ctx.build.content_digest,
        buildSpecDigest: ctx.build.build_spec_digest,
        engineIndexVersion: ctx.build.engine_index_version,
        verificationDigest: ctx.build.verification_digest,
      },
    },
  });
  return knowledgeIndexBuildView({ ...ctx, build: published.build });
}

/** `POST /api/v1/knowledge/index-builds/:indexBuildId/deprecate`（仅 PUBLISHED，MAINTAIN+human，必须给 reason）。 */
export async function deprecateKnowledgeIndexBuild(
  pool: Pool,
  req: any,
): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const indexBuildId = String(req.params.indexBuildId ?? '').trim();
  const ctx = await loadBuildContext(pool, indexBuildId);
  if (!ctx) throw assetError(404, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_FOUND, `knowledge index build ${indexBuildId} not found`);
  await requireBuildPermission(pool, req, ctx, {
    level: 'MAINTAIN', action: KNOWLEDGE_INDEX_BUILD_ACTIONS.deprecate, requireHuman: true, requestedTenant: body.tenantId,
  });
  const reason = truncateReason(body.reason ?? body.deprecateReason);
  if (!reason) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_REASON_REQUIRED,
      'deprecating a knowledge index build requires a reason (<=500 chars)', { field: 'reason' });
  }
  if (ctx.build.status === 'DEPRECATED') return knowledgeIndexBuildView(ctx, { idempotentReplay: true });
  if (ctx.build.status !== 'PUBLISHED') {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_TRANSITION_INVALID,
      `only a PUBLISHED knowledge index build can be deprecated (current ${ctx.build.status})`, {
        from: ctx.build.status, to: 'DEPRECATED', allowed: [...(KNOWLEDGE_INDEX_BUILD_TRANSITIONS[ctx.build.status as KnowledgeIndexBuildStatus] ?? [])],
      });
  }
  const actor = actorOf(req);
  const requestId = requestIdOf(req);
  const deprecated = await transitionIndexBuild(pool, {
    indexBuildId,
    from: 'PUBLISHED',
    to: 'DEPRECATED',
    revision: Number(ctx.build.revision),
    eventKey: `kib:deprecate:${indexBuildId}:${digestContent(reason).slice(7, 19)}`,
    tenantId: ctx.tenantId,
    actor,
    requestId,
    reason,
    patch: {
      deprecated_at: new Date().toISOString(),
      deprecated_by: actor.actorId,
      deprecate_reason: reason,
    },
    audit: {
      action: KNOWLEDGE_INDEX_BUILD_ACTIONS.deprecate,
      reasonCode: 'KNOWLEDGE_INDEX_BUILD_DEPRECATED',
      payload: {
        indexBuildId,
        assetId: ctx.build.asset_id,
        assetVersionId: ctx.build.asset_version_id,
        contentDigest: ctx.build.content_digest,
        reason,
      },
    },
  });
  return knowledgeIndexBuildView({ ...ctx, build: deprecated.build });
}

// ==================== 检索（仅 Adapter/内部；P1-5 统一走 Runtime Resolve） ====================

export interface KnowledgeRetrieveResult {
  result: Record<string, unknown>;
}

/**
 * `POST /api/v1/knowledge/index-builds/:indexBuildId/retrieve`
 * 仅供 Adapter/内部/测试使用：要求 build 已 PUBLISHED、租户一致、调用方有资产 VIEW；
 * 不绕过 PDP——P1-5 的 Runtime Resolve 会在上层追加 PDP `knowledge.retrieve` 与 runtime_audit_event。
 */
export async function retrieveKnowledgeIndexBuild(
  pool: Pool,
  req: any,
  options: IndexBuildServiceOptions = {},
): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const indexBuildId = String(req.params.indexBuildId ?? '').trim();
  const ctx = await loadBuildContext(pool, indexBuildId);
  if (!ctx) throw assetError(404, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_FOUND, `knowledge index build ${indexBuildId} not found`);
  await requireBuildPermission(pool, req, ctx, {
    level: 'VIEW', action: 'knowledge.retrieve', requestedTenant: body.tenantId,
  });
  if (ctx.build.status === 'DEPRECATED') {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_DEPRECATED,
      `knowledge index build ${indexBuildId} is deprecated and must not be resolved`, { indexBuildId });
  }
  if (ctx.build.status !== 'PUBLISHED') {
    throw assetError(404, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_NOT_FOUND,
      `knowledge index build ${indexBuildId} is not published`);
  }
  const query = isNonEmptyString(body.query) ? body.query.trim() : '';
  if (!query || query.length > 1000) {
    throw assetError(422, 'ASSET_TYPE_CONTENT_INVALID', 'retrieve query must be a non-empty string (<=1000 chars)', {
      domainCode: 'KNOWLEDGE_QUERY_INVALID', field: 'query',
    });
  }
  const topK = body.topK === undefined ? Number((ctx.content as any)?.retrieval?.topK ?? 8) : Number(body.topK);
  if (!Number.isInteger(topK) || topK < 1 || topK > 50) {
    throw assetError(422, 'ASSET_TYPE_CONTENT_INVALID', 'topK must be an integer between 1 and 50', {
      domainCode: 'KNOWLEDGE_QUERY_INVALID', field: 'topK',
    });
  }
  const filterDocumentIds = Array.isArray(body.filterDocumentIds)
    ? body.filterDocumentIds.filter(isNonEmptyString).map((value) => value.trim())
    : undefined;
  const adapter = options.adapter ?? defaultRagFlowAdapter(process.env);
  const result = await adapter.retrieve({
    tenantId: ctx.tenantId,
    assetVersionId: ctx.build.asset_version_id,
    indexBuildId,
    engineDatasetId: String(ctx.build.engine_dataset_id ?? ''),
    engineIndexVersion: ctx.build.engine_index_version ?? null,
    query,
    topK,
    aclRefs: [String((ctx.content as any)?.acl?.aclRef ?? ''), String((ctx.content as any)?.sourceSnapshot?.aclRef ?? '')].filter(Boolean),
    filterDocumentIds,
  });
  if (ctx.build.engine_index_version && result.engineIndexVersion && result.engineIndexVersion !== ctx.build.engine_index_version) {
    throw assetError(502, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_SPEC_MISMATCH,
      'provider returned a different engine index version than the build record', {
        indexBuildId, expected: ctx.build.engine_index_version, actual: result.engineIndexVersion,
      });
  }
  const manifestByDocument = new Map(ctx.lines.map((line) => [line.documentId, line]));
  const items = result.items.map((item) => {
    const line = manifestByDocument.get(item.documentId);
    if (!line || line.chunkingDigest !== item.contentDigest) {
      throw assetError(502, KNOWLEDGE_ERROR_CODES.INDEX_BUILD_SPEC_MISMATCH,
        'provider returned a chunk that does not match the document manifest', {
          documentId: item.documentId, chunkId: item.chunkId,
        });
    }
    return {
      chunkId: item.chunkId,
      source: item.sourceId,
      sourceVersion: item.sourceGeneration,
      documentId: item.documentId,
      version: item.sourceGeneration,
      digest: item.contentDigest,
      score: item.score,
      assetVersionId: ctx.build.asset_version_id,
      indexBuildId,
      text: item.text,
      textKind: adapter.mode === 'mock' ? 'FIXTURE' : 'PROVIDER',
    };
  });
  return {
    schemaVersion: 'eaagp.knowledge-retrieve/v1',
    indexBuildId,
    assetId: ctx.build.asset_id,
    assetVersionId: ctx.build.asset_version_id,
    version: ctx.version.version,
    providerRef: ctx.build.provider_ref,
    delivery: 'REFERENCE',
    dataComplete: true,
    engineDatasetId: ctx.build.engine_dataset_id ?? null,
    engineIndexVersion: result.engineIndexVersion,
    items,
    deniedCount: result.deniedCount,
    limitations: [],
    adapterMode: adapter.mode,
    // P1-5 才接 PDP Decision 与 runtime_audit_event；本路由只服务于 Adapter/内部/测试。
    decisionId: null,
    auditId: null,
  };
}
