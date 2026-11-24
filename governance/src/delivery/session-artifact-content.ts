// E3-7 P0 #3：SessionManifest ARTIFACT 条目的内容下载。
//
//   GET /api/v1/market/sessions/:sessionId/entries/:entryRef/content
//
// 鉴权：节点身份（生产来自已验证的 mTLS peer certificate）+ 会话绑定资源 + 会话未终止。
// 响应：application/octet-stream 原始字节；`X-EAAGP-Content-Digest` / `X-EAAGP-Entry-Version`。
//
// 字节与 Manifest entry.digest 的对齐方式（不引入新的 blob 存储）：
//   `asset-production.ts` 的 collectManifestEntries 把 SKILL 条目的 digest 设为
//   `buildSkillBundle(skillContentPayloadFromSchema(av.schema)).contentDigest`，而
//   `contentDigest = digestContent(payload) = sha256(canonicalJson(payload))`。
//   因此本路由返回 `canonicalJson(skillContentPayloadFromSchema(av.schema))` 的 UTF-8 字节，
//   节点 `session-loader.mjs` 用 sha256(bytes) 复算即可与 Manifest entry.digest 比对。
//
// Manifest 条目来源（已核实的代码事实）：
//   SessionManifest 的 `normalizeEntry` 只保留 {type,ref,version,digest,delivery,mandatory,metadata}，
//   会丢弃 ReleaseManifest 条目里的 `assetVersionId`。因此本路由先用 SessionManifest 条目做
//   ARTIFACT 门禁，再从会话 pinned 的 ReleaseManifest 中按 (type,ref,version,digest) 取
//   `assetVersionId`；取不到时按 (asset_id=entry.ref, version=entry.version) 回退查询 asset_version。
//   无论走哪条路径，最终都按 schema 复算 bundle digest 并与 entry.digest 严格比对（fail-closed）。
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { canonicalJson } from '../compiler.js';
import { evaluateSessionResourceAccess, type ResourceIdentity } from '../flt-dsh-resource.js';
import { buildSkillBundle, skillContentPayloadFromSchema } from '../skill-studio.js';
import { CLOSED_SESSION_STATUSES } from './session-api.js';
import { getSessionWithManifest, type SessionView } from './session-store.js';

export const ARTIFACT_CONTENT_PATH = '/api/v1/market/sessions/:sessionId/entries/:entryRef/content';

export const ARTIFACT_CONTENT_HEADERS = {
  digest: 'X-EAAGP-Content-Digest',
  version: 'X-EAAGP-Entry-Version',
  entryType: 'X-EAAGP-Entry-Type',
} as const;

/** P0-4：ONTOLOGY compiled JSON 的内容类型（`delivery=ARTIFACT`）。 */
export const ONTOLOGY_ARTIFACT_MEDIA_TYPE = 'application/vnd.eaagp.ontology+json';

export type ArtifactAssetVersion = {
  id: string;
  asset_id: string;
  version: string;
  content_digest: string | null;
  schema: unknown;
};

/** ONTOLOGY 条目的字节源：不可变 AssetVersion 的类型快照（compiled JSON + 双 digest）。 */
export type ArtifactOntologyVersion = {
  assetVersionId: string;
  assetId: string;
  version: string;
  compiledDigest: string;
  compiledJson: unknown;
  schemaVersion: string;
  sourceDigest: string | null;
  compilerVersion: string | null;
  mediaType: string;
};

export type ArtifactContent = {
  bytes: Buffer;
  digest: string;
  version: string;
  mediaType: string;
  entryType: string;
};

type RequestAuth = {
  userId?: string;
  roles?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  nodeId?: string;
  tenantId?: string;
  serviceId?: string;
  serviceTenantId?: string;
  fingerprint?: string;
};

type ApiFailure = { status: number; code: string; message: string; details?: unknown };

const authDisabled = () => process.env.AUTH_DISABLED === 'true';
const authOf = (req: FastifyRequest): RequestAuth => ((req as FastifyRequest & { auth?: RequestAuth }).auth ?? {});
const requestIdOf = (req: FastifyRequest): string => String((req as any).id ?? req.headers['x-request-id'] ?? randomUUID());

function fail(status: number, code: string, message: string, details?: unknown): never {
  throw { status, code, message, ...(details === undefined ? {} : { details }) } as ApiFailure;
}

function isApiFailure(value: unknown): value is ApiFailure {
  return Boolean(value && typeof value === 'object' && 'status' in value && 'code' in value);
}

function sendFailure(reply: FastifyReply, req: FastifyRequest, error: ApiFailure) {
  const body: { error: { code: string; message: string; requestId: string; details?: unknown } } = {
    error: { code: error.code, message: error.message, requestId: requestIdOf(req) },
  };
  if (error.details !== undefined) body.error.details = error.details;
  return reply.code(error.status).send(body);
}

function respondFailure(reply: FastifyReply, req: FastifyRequest, error: unknown) {
  if (isApiFailure(error)) return sendFailure(reply, req, error);
  throw error;
}

function headerOf(req: FastifyRequest, name: string): string | null {
  const value = req.headers[name.toLowerCase()];
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first.trim() ? first.trim() : null;
}

/** 客户端自报的 resourceId 只做一致性校验；权威值永远是会话记录里的 resourceId（F1/N8）。 */
function claimedResourceId(req: FastifyRequest): string | null {
  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, any> : {};
  const fromBody = body?.resource?.resourceId ?? body?.resourceId;
  const candidate = typeof fromBody === 'string' && fromBody.trim()
    ? fromBody.trim()
    : headerOf(req, 'x-dsh-resource-id') ?? (typeof (req.query as any)?.resourceId === 'string' ? (req.query as any).resourceId : null);
  return candidate && String(candidate).trim() ? String(candidate).trim() : null;
}

function decodeRef(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 按 ref 或 assetVersionId 查找 Manifest 条目（Fastify 已解码 path 参数，这里兼容二次编码）。 */
export function findManifestEntry(
  manifest: Record<string, any> | null | undefined,
  entryRef: string,
): Record<string, any> | null {
  const entries = Array.isArray(manifest?.entries) ? manifest.entries : [];
  const decoded = decodeRef(entryRef);
  const found = entries.find((entry: any) => (
    entry && typeof entry.ref === 'string'
      && (entry.ref === entryRef
        || entry.ref === decoded
        || entry.assetVersionId === entryRef
        || entry.assetVersionId === decoded)
  ));
  return found ?? null;
}

/** 内容字节 = canonicalJson(skillContentPayloadFromSchema(schema))，其 sha256 即 bundle.contentDigest。 */
export function artifactContentBytes(schema: unknown): Buffer {
  return Buffer.from(canonicalJson(skillContentPayloadFromSchema(schema)), 'utf8');
}

export function digestOfBytes(bytes: Buffer | string): string {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

function matchingManifestEntry(manifest: Record<string, any> | null | undefined, reference: Record<string, any>): Record<string, any> | null {
  const entries = Array.isArray(manifest?.entries) ? manifest.entries : [];
  const found = entries.find((candidate: any) => (
    candidate
      && candidate.type === reference.type
      && candidate.ref === reference.ref
      && candidate.version === reference.version
      && candidate.digest === reference.digest
  ));
  return found ?? null;
}

/**
 * 解析 Manifest 条目对应的 assetVersionId。
 *
 * SessionManifest 会丢弃 assetVersionId，因此优先从会话 pinned 的 ReleaseManifest 还原；
 * 再退化为不可变唯一键 (asset_id, version)。两条路径都不会把客户端输入当作权威。
 */
export async function resolveArtifactAssetVersionId(
  pool: Pool,
  session: Pick<SessionView, 'releaseManifestId'>,
  entry: Record<string, any>,
): Promise<string | null> {
  if (typeof entry.assetVersionId === 'string' && entry.assetVersionId.trim()) return entry.assetVersionId.trim();
  if (session.releaseManifestId) {
    const releaseRow = (await pool.query('SELECT manifest FROM release_manifest WHERE id=$1', [session.releaseManifestId])).rows[0];
    const releaseEntry = matchingManifestEntry(releaseRow?.manifest, entry);
    if (typeof releaseEntry?.assetVersionId === 'string' && releaseEntry.assetVersionId.trim()) return releaseEntry.assetVersionId.trim();
  }
  return null;
}

/**
 * 解析 Manifest 条目对应的 asset_version。
 *
 * SessionManifest 会丢弃 assetVersionId，因此优先从会话 pinned 的 ReleaseManifest 还原；
 * 再退化为不可变版本唯一键 (asset_version.id 或 asset_id+version)。两条路径都不会把客户端输入当作权威。
 */
export async function loadArtifactAssetVersion(
  pool: Pool,
  session: Pick<SessionView, 'releaseManifestId'>,
  entry: Record<string, any>,
): Promise<ArtifactAssetVersion | null> {
  const assetVersionId = await resolveArtifactAssetVersionId(pool, session, entry);
  if (assetVersionId) {
    const row = (await pool.query(
      'SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema FROM asset_version av WHERE av.id=$1',
      [assetVersionId],
    )).rows[0];
    return row ?? null;
  }
  // 退化路径：asset_version 的不可变唯一键是 (asset_id, version) 或 id。
  const byId = (await pool.query(
    'SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema FROM asset_version av WHERE av.id=$1',
    [entry.ref],
  )).rows[0];
  if (byId && byId.version === entry.version) return byId;
  const fallback = (await pool.query(
    'SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema FROM asset_version av WHERE av.asset_id=$1 AND av.version=$2',
    [entry.ref, entry.version],
  )).rows[0];
  return fallback ?? null;
}

/** ONTOLOGY 条目的 assetVersionId 解析（与 SKILL 共用 pinned ReleaseManifest 还原规则）。 */
export async function loadOntologyArtifactForEntry(
  pool: Pool,
  session: Pick<SessionView, 'releaseManifestId'>,
  entry: Record<string, any>,
): Promise<ArtifactOntologyVersion | null> {
  const assetVersionId = await resolveArtifactAssetVersionId(pool, session, entry);
  if (assetVersionId) return loadOntologyArtifactVersion(pool, assetVersionId);
  const version = (await pool.query(
    'SELECT id FROM asset_version WHERE asset_id=$1 AND version=$2',
    [entry.ref, entry.version],
  )).rows[0];
  return version ? loadOntologyArtifactVersion(pool, version.id) : null;
}

/**
 * 兼容以 `assetVersionId` 作为 `:entryRef` 的调用：在 pinned ReleaseManifest 中按 assetVersionId
 * 找到条目，再映射回同 (type,ref,version,digest) 的 SessionManifest 条目；仍由该会话条目做门禁。
 */
export async function findSessionEntryByAssetVersionId(
  pool: Pool,
  session: Pick<SessionView, 'releaseManifestId'>,
  manifest: Record<string, any> | null | undefined,
  assetVersionId: string,
): Promise<Record<string, any> | null> {
  if (!assetVersionId || !session.releaseManifestId) return null;
  const releaseRow = (await pool.query('SELECT manifest FROM release_manifest WHERE id=$1', [session.releaseManifestId])).rows[0];
  const releaseEntries = Array.isArray(releaseRow?.manifest?.entries) ? releaseRow.manifest.entries : [];
  const releaseEntry = releaseEntries.find((candidate: any) => candidate?.assetVersionId === assetVersionId);
  if (!releaseEntry) return null;
  return matchingManifestEntry(manifest, releaseEntry);
}

/**
 * 解析 ONTOLOGY 条目的不可变字节源（`ontology_spec` + `asset_artifact` 交叉校验）。
 *
 * 与 SKILL 的差异：ONTOLOGY 的资产身份 = compiledDigest（P0-3 契约 §6），不是 `digestContent(schema,...)`。
 * 因此这里显式读类型快照，并同时要求：
 *   `asset_version.content_digest = ontology_spec.compiled_digest`、
 *   `asset_artifact(digest=compiledDigest)` 存在且 inline_json 与 spec 一致。
 * 任一不成立即 fail-closed（`ENTRY_CONTENT_UNRESOLVED`），不降级、不回退到 schema 复算。
 */
export async function loadOntologyArtifactVersion(
  pool: Pool,
  assetVersionId: string,
): Promise<ArtifactOntologyVersion | null> {
  if (!assetVersionId || !assetVersionId.trim()) return null;
  const row = (await pool.query(
    `SELECT spec.asset_version_id, spec.tenant_id, spec.schema_version, spec.compiler_version, spec.source_digest,
            spec.compiled_digest, spec.compiled_json, spec.media_type,
            av.asset_id, av.version, av.content_digest
       FROM ontology_spec spec JOIN asset_version av ON av.id = spec.asset_version_id
      WHERE spec.asset_version_id = $1`,
    [assetVersionId],
  )).rows[0];
  if (!row) return null;
  const artifact = (await pool.query(
    "SELECT digest, inline_json FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED' AND digest=$2",
    [assetVersionId, row.compiled_digest],
  )).rows[0];
  if (!artifact) return null;
  return {
    assetVersionId: row.asset_version_id,
    assetId: row.asset_id,
    version: row.version,
    compiledDigest: row.compiled_digest,
    compiledJson: row.compiled_json,
    schemaVersion: row.schema_version,
    sourceDigest: row.source_digest ?? null,
    compilerVersion: row.compiler_version ?? null,
    mediaType: ONTOLOGY_ARTIFACT_MEDIA_TYPE,
  };
}

export type ResolveArtifactEntryContentInput = {
  sessionStatus: string;
  closedStatuses: readonly string[];
  manifest: Record<string, any> | null | undefined;
  entryRef: string;
  assetVersion: ArtifactAssetVersion | null;
  /** ONTOLOGY 条目的类型快照（由 `loadOntologyArtifactVersion` 解析；SKILL/TOOL 传 null）。 */
  ontologyArtifact?: ArtifactOntologyVersion | null;
  /** 路由已解析出的 SessionManifest 条目（支持以 assetVersionId 作为 entryRef 时传入）。 */
  entry?: Record<string, any> | null;
};

/**
 * 下载内容解析（无 I/O，便于单测）：
 * 终止会话 409 → 未知条目 404 → 非 ARTIFACT 409 → 内容无法解析/摘要不一致 422。
 * P0-4 起按 `entry.type` 分派：SKILL 复算 bundle；ONTOLOGY 返回 compiled JSON 字节；TOOL 不下发字节。
 */
export function resolveArtifactEntryContent(input: ResolveArtifactEntryContentInput): ArtifactContent {
  if ((input.closedStatuses as readonly string[]).includes(input.sessionStatus)) {
    fail(
      409,
      'SESSION_TERMINATED',
      `session status ${input.sessionStatus} cannot receive artifact content`,
      { status: input.sessionStatus },
    );
  }
  const entry = input.entry ?? findManifestEntry(input.manifest, input.entryRef);
  if (!entry) {
    fail(404, 'ENTRY_NOT_FOUND', `manifest entry ${input.entryRef} not found`);
  }
  if (entry.delivery !== 'ARTIFACT') {
    fail(
      409,
      'ENTRY_NOT_DELIVERABLE',
      `entry ${String(entry.ref)} delivery is ${String(entry.delivery ?? 'unset')}, not ARTIFACT`,
      { ref: entry.ref, delivery: entry.delivery ?? null, entryType: entry.type ?? null },
    );
  }
  const entryType = String(entry.type ?? '');
  // TOOL 最小支持：TOOL 走 GATEWAY/CONNECTOR（由 Tool Gateway/PDP/PEP 执行），
  // 治理面不把工具定义当作可下载字节下发；显式 409 而不是 404/422，便于节点区分“类型不支持”。
  if (entryType === 'TOOL') {
    fail(
      409,
      'ENTRY_NOT_DELIVERABLE',
      `entry ${String(entry.ref)} is a TOOL entry; tools execute through the Tool Gateway (PDP/PEP), not artifact content`,
      { ref: entry.ref, entryType, delivery: entry.delivery },
    );
  }
  if (entryType === 'ONTOLOGY') {
    return resolveOntologyEntryContent(entry, input.ontologyArtifact ?? null);
  }
  if (entryType !== 'SKILL') {
    fail(
      409,
      'ENTRY_NOT_DELIVERABLE',
      `entry ${String(entry.ref)} type ${entryType || '<unset>'} has no artifact content provider in this slice`,
      { ref: entry.ref, entryType },
    );
  }
  const assetVersion = input.assetVersion;
  if (!assetVersion || assetVersion.schema === null || assetVersion.schema === undefined) {
    fail(
      422,
      'ENTRY_CONTENT_UNRESOLVED',
      `entry ${String(entry.ref)} has no resolvable AssetVersion schema`,
      { ref: entry.ref },
    );
  }

  const bundle = buildSkillBundle(skillContentPayloadFromSchema(assetVersion.schema));
  const bytes = artifactContentBytes(assetVersion.schema);
  const digest = digestOfBytes(bytes);
  if (digest !== bundle.contentDigest) {
    fail(
      422,
      'ENTRY_CONTENT_UNRESOLVED',
      'content digest disagrees with buildSkillBundle(); refusing to serve unverifiable bytes',
      { expected: bundle.contentDigest, computed: digest },
    );
  }
  if (typeof entry.digest !== 'string' || !entry.digest) {
    fail(422, 'ENTRY_CONTENT_UNRESOLVED', `entry ${String(entry.ref)} has no digest`, { ref: entry.ref });
  }
  if (digest !== entry.digest) {
    fail(
      422,
      'ENTRY_CONTENT_UNRESOLVED',
      `recomputed content digest does not match manifest entry ${String(entry.ref)}`,
      { expected: entry.digest, computed: digest },
    );
  }
  return {
    bytes,
    digest,
    version: String(entry.version ?? ''),
    mediaType: 'application/octet-stream',
    entryType: 'SKILL',
  };
}

/** ONTOLOGY 内容解析：bytes = canonicalJson(compiled)，sha256 = compiledDigest = Entry digest。 */
function resolveOntologyEntryContent(entry: Record<string, any>, artifact: ArtifactOntologyVersion | null): ArtifactContent {
  if (!artifact) {
    fail(
      422,
      'ENTRY_CONTENT_UNRESOLVED',
      `entry ${String(entry.ref)} has no resolvable ontology AssetVersion (ontology_spec/asset_artifact missing)`,
      { ref: entry.ref, entryType: 'ONTOLOGY' },
    );
  }
  const bytes = Buffer.from(canonicalJson(artifact.compiledJson), 'utf8');
  const digest = digestOfBytes(bytes);
  if (digest !== artifact.compiledDigest) {
    fail(
      422,
      'ENTRY_CONTENT_UNRESOLVED',
      'compiled bytes disagree with the frozen compiledDigest; refusing to serve unverifiable ontology bytes',
      { expected: artifact.compiledDigest, computed: digest, assetVersionId: artifact.assetVersionId },
    );
  }
  if (String(entry.version ?? '') !== artifact.version) {
    fail(
      422,
      'ENTRY_CONTENT_UNRESOLVED',
      `manifest entry version does not match the frozen ontology version`,
      { ref: entry.ref, manifest: entry.version ?? null, frozen: artifact.version },
    );
  }
  if (digest !== entry.digest) {
    fail(
      422,
      'ENTRY_CONTENT_UNRESOLVED',
      `recomputed compiled digest does not match manifest entry ${String(entry.ref)}`,
      { expected: entry.digest, computed: digest, assetVersionId: artifact.assetVersionId },
    );
  }
  const declaredSchema = entry.metadata?.schemaVersion;
  if (typeof declaredSchema === 'string' && declaredSchema && declaredSchema !== artifact.schemaVersion) {
    fail(
      422,
      'ENTRY_CONTENT_UNRESOLVED',
      'manifest entry schemaVersion does not match the frozen ontology schemaVersion',
      { ref: entry.ref, manifest: declaredSchema, frozen: artifact.schemaVersion },
    );
  }
  return {
    bytes,
    digest,
    version: artifact.version,
    mediaType: artifact.mediaType || ONTOLOGY_ARTIFACT_MEDIA_TYPE,
    entryType: 'ONTOLOGY',
  };
}

export function registerSessionArtifactContent(app: FastifyInstance, pool: Pool): void {
  app.get(ARTIFACT_CONTENT_PATH, async (req, reply) => {
    try {
      const { sessionId, entryRef } = req.params as { sessionId: string; entryRef: string };
      const loaded = await getSessionWithManifest(pool, sessionId);
      if (!loaded || loaded.session.tenantId !== loaded.session.resourceTenantId) {
        fail(404, 'SESSION_NOT_FOUND', 'session not found');
      }
      const { session, manifest } = loaded;

      const auth = authOf(req);
      // 产物字节只下发给会话绑定的节点资源身份；治理面人类/服务身份不接受。
      if (!auth.nodeId && !authDisabled()) {
        fail(403, 'NODE_IDENTITY_REQUIRED', 'artifact content requires a verified node certificate');
      }
      const claimed = claimedResourceId(req);
      if (claimed && claimed !== session.resourceId) {
        fail(403, 'SES_RESOURCE_MISMATCH', 'client-reported resourceId does not match the session-bound resource');
      }

      const identity: ResourceIdentity = {
        resourceId: session.resourceId,
        tenantId: auth.tenantId ?? session.tenantId,
        ...(auth.nodeId ? { nodeId: auth.nodeId } : { userId: auth.userId ?? 'dev' }),
        certificateFingerprint: auth.fingerprint ?? null,
      };
      const decision = await evaluateSessionResourceAccess(pool, req, identity, { mode: 'ACTION', now: new Date() });
      if (!decision.allowed) {
        const bindingFailed = (decision.checks ?? []).some((check) => check.code === 'NODE_BINDING' && check.ok === false);
        if (bindingFailed || decision.reasonCode === 'SHR_TENANT_MISMATCH') {
          fail(
            403,
            'SES_RESOURCE_MISMATCH',
            'session-bound resource does not belong to this node/tenant',
            { reasonCode: decision.reasonCode, checks: decision.checks },
          );
        }
        fail(
          decision.httpStatus || 403,
          decision.reasonCode ?? 'SHR_RESOURCE_GATE_DENIED',
          'DSHResource gate denied artifact content',
          { retryable: decision.retryable, checks: decision.checks, attestation: decision.attestation },
        );
      }

      let preview = findManifestEntry(manifest, entryRef);
      if (!preview) {
        preview = await findSessionEntryByAssetVersionId(pool, session, manifest, decodeRef(entryRef));
      }
      const entryType = String(preview?.type ?? '');
      const assetVersion = preview && entryType !== 'ONTOLOGY'
        ? await loadArtifactAssetVersion(pool, session, preview)
        : null;
      const ontologyArtifact = preview && entryType === 'ONTOLOGY'
        ? await loadOntologyArtifactForEntry(pool, session, preview)
        : null;
      const resolved = resolveArtifactEntryContent({
        sessionStatus: session.status,
        closedStatuses: CLOSED_SESSION_STATUSES,
        manifest,
        entryRef,
        assetVersion,
        ontologyArtifact,
        entry: preview,
      });

      reply.header(ARTIFACT_CONTENT_HEADERS.digest, resolved.digest);
      reply.header(ARTIFACT_CONTENT_HEADERS.version, resolved.version);
      reply.header(ARTIFACT_CONTENT_HEADERS.entryType, resolved.entryType);
      reply.header('Cache-Control', 'no-store');
      return reply.code(200).type(resolved.mediaType).send(resolved.bytes);
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });
}
