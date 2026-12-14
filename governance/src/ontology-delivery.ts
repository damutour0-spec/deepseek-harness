/**
 * EAAGP-PHASE2-P0 / P0-4：Ontology 冻结到交付（AssetVersion / BuildArtifact / Manifest ONTOLOGY / loadReport）。
 *
 * 依据（FROZEN 输入）：
 *   docs/planning/P0-4-Ontology-交付设计输入.md §1（ONTOLOGY Entry / compiled JSON 字节 / loadReport / capability gate）、
 *     §2（RolePackage 精确版本 + Tool 绑定 / BuildArtifact dependency_manifest / ReleaseManifest）、
 *     §3（注入 ≠ 授权）、§7（实施清单）。
 *   docs/contracts/phase2-ontology-contract.md §5/§6（compiled JSON、sourceDigest/compiledDigest/contentDigest）、
 *     §9（dependencyClosure）、§11.4（freeze adapter 输入）。
 *   docs/planning/P0-1-对象边界与契约冻结.md §9.3（P0-4 可做/禁止）。
 *   docs/contracts/phase2-ontology-artifact-delivery.md（本卡新增契约：Entry/字节/loadReport/错误码/偏差）。
 *
 * 语义：
 *   - 冻结 = 编译（P0-3 纯函数）→ 不可变 AssetVersion（`content_digest = compiled_digest`）+
 *     `ontology_spec` 类型快照 + `asset_artifact(kind=COMPILED)` 内容寻址字节；
 *     生命周期事件与 `asset_audit_event` 在**同一事务**内写入（不再依赖 P0-2 的 onSend 观察器）。
 *   - 依赖：Ontology 的 `toolRef` 闭合必须绑定到 RolePackage 中 Tool 的精确 AssetVersion；
 *     RolePackage 的 `assets.ontologies` 只允许精确 `assetVersionId`，并在写入时固定 compiledDigest。
 *   - BuildArtifact `dependency_manifest` 固定 ontology + tool 的 version/digest/executionMode，并做闭包校验。
 *   - ReleaseManifest 在既有 `issueReleaseManifest` 之上追加 `ONTOLOGY`（ARTIFACT）Entry；Entry 不是授权。
 *   - capability gate：`delivery/session-manifest.ts` 默认不下发 ONTOLOGY（v1 additive，P0-5 负责节点能力）。
 *
 * 明确不做（P0-5/P0-6/P0-7）：
 *   - 不实现节点装载/ONTOLOGY provider/loadReport 上报（P0-5）；不接 ERP/MCP；不做 UI；
 *   - 不改 P0-2/P0-3 已冻结契约语义、不改 `TARGET_ERROR_CODES`、不新增 PDP/PEP。
 */
import { randomUUID, createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { canonicalJson, compileDshPackage, digestContent, loadDshKnowledgeBindings, loadDshToolBindings } from './compiler.js';
import { assetRouteHandler } from './assets/audit-service.js';
import { actorOf, assetError, requestIdOf } from './assets/identity.js';
import { requireAssetPermission } from './asset-permission.js';
import { assertNoHardCycleInDependencyClosure, recordLifecycleEvent, writeLifecycleAudit } from './asset-lifecycle.js';
import { compileOntology } from './ontology-compiler.js';
import { ONTOLOGY_ERROR_CODES, firstError, type OntologyDiagnostic } from './ontology-diagnostics.js';
import {
  ONTOLOGY_COMPILED_BYTES_LIMIT,
  ONTOLOGY_COMPILER_VERSION,
  ONTOLOGY_SCHEMA_VERSION,
  ONTOLOGY_SOURCE_BYTES_LIMIT,
} from './ontology-schema.js';
import type {
  OntologyCompiledDocument,
  OntologyDependencyClosure,
  OntologyDependencySnapshot,
} from './ontology-types.js';
import {
  RELEASE_MANIFEST_SCHEMA_VERSION,
  RELEASE_MANIFEST_SCHEMA_VERSION_V2,
  computeManifestContentDigest,
  getActiveReleaseManifest,
  issueReleaseManifest,
  requireReleaseManagementAccess,
  signManifestBody,
  verifyReleaseManifest,
} from './asset-production.js';
import { loadReleaseSigningConfig } from './release-signing.js';
import { listOntologyLoads } from './delivery/ontology-load-report.js';
import { bindOntologyReleaseEntry, rejectCompiledFileAsRelease } from './ontology-release-closure.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** P0-4 ONTOLOGY Entry 常量（与 delivery/session-manifest.ts 的 EntryType 对齐）。 */
export const ONTOLOGY_ENTRY_TYPE = 'ONTOLOGY';
export const ONTOLOGY_ENTRY_DELIVERY = 'ARTIFACT';
export const ONTOLOGY_ARTIFACT_MEDIA_TYPE = 'application/vnd.eaagp.ontology+json';
export const ONTOLOGY_ROLE_PACKAGE_USAGE_TYPE = 'ontologies';
export const ONTOLOGY_BUILD_DEPENDENCY_MANIFEST_VERSION = 'eaagp.build-dependency-manifest/v1';

/** P0-4 新增域内错误码（登记于 docs/contracts/phase2-ontology-artifact-delivery.md §7）。 */
export const ONTOLOGY_DELIVERY_ERROR_CODES = Object.freeze({
  FREEZE_NOT_READY: 'ONT_FREEZE_NOT_READY',
  FREEZE_ASSET_TYPE_MISMATCH: 'ONT_FREEZE_ASSET_TYPE_MISMATCH',
  ROLE_PACKAGE_ONTOLOGY_REQUIRED: 'ONT_ROLE_PACKAGE_ONTOLOGY_REQUIRED',
  ROLE_PACKAGE_ALREADY_BUILT: 'ONT_ROLE_PACKAGE_ALREADY_BUILT',
  ROLE_PACKAGE_DIGEST_MISMATCH: 'ONT_ROLE_PACKAGE_DIGEST_MISMATCH',
  BUILD_CLOSURE_INVALID: 'ONT_BUILD_CLOSURE_INVALID',
  BUILD_DEPENDENCY_UNRESOLVED: 'ONT_BUILD_DEPENDENCY_UNRESOLVED',
  MANIFEST_ENTRY_INVALID: 'ONT_MANIFEST_ENTRY_INVALID',
  ARTIFACT_CONTENT_MISMATCH: 'ONT_ARTIFACT_CONTENT_MISMATCH',
  // ACX-A-TYPE-ONTOLOGY.RELEASE-CLOSURE：编译 JSON 文件不是 Release 条目。
  COMPILED_FILE_NOT_RELEASE: 'ONT_COMPILED_FILE_NOT_RELEASE',
} as const);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const EXACT_VERSION_FORBIDDEN = new Set(['latest', 'stable', 'current', 'head', 'main', '*', 'any', '']);
const P0_3_EXACT_VERSION_PATTERN = /^assetv[._-][A-Za-z0-9][A-Za-z0-9._-]{2,127}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * P0-4b 原生 RolePackage 的严格精确版本形态（与 P0-3 L3 对齐）：
 * 只接受 `assetv...` 或 UUID，**不接受** `assetId@version` 历史形态。
 * P0-4 additive 绑定路由仍用 `isExactOntologyAssetVersionId`（兼容既有 @ 夹具）。
 */
export function isNativeExactOntologyVersionId(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;
  const trimmed = value.trim();
  return P0_3_EXACT_VERSION_PATTERN.test(trimmed) || UUID_PATTERN.test(trimmed);
}

function sha256Hex(payload: string | Buffer): string {
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

/** 精确 AssetVersion：本仓库既有 `assetId@version`；同时兼容 P0-3 契约的 `assetv...` 形态。 */
export function isExactOntologyAssetVersionId(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;
  const trimmed = value.trim();
  if (P0_3_EXACT_VERSION_PATTERN.test(trimmed)) return true;
  if (!trimmed.includes('@')) return false;
  const suffix = trimmed.split('@').at(-1) ?? '';
  if (EXACT_VERSION_FORBIDDEN.has(suffix.trim().toLowerCase())) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._+~-]*$/.test(trimmed);
}

function typeCodeOf(row: any): string {
  return String(row?.asset_type_code ?? row?.canonical_kind ?? row?.kind ?? '').trim().toLowerCase();
}

function callerTenantId(req: any): string {
  const auth = req?.auth ?? {};
  if (isNonEmptyString(auth.defaultTenantId)) return auth.defaultTenantId.trim();
  if (Array.isArray(auth.tenantIds) && isNonEmptyString(auth.tenantIds[0])) return auth.tenantIds[0].trim();
  if (isNonEmptyString(auth.tenantId)) return auth.tenantId.trim();
  if (isNonEmptyString(auth.serviceTenantId)) return auth.serviceTenantId.trim();
  return '';
}

function requireTenantAccess(req: any, tenantId: string): void {
  if (process.env.AUTH_DISABLED === 'true') return;
  const caller = callerTenantId(req);
  if (!caller || caller !== tenantId) {
    throw assetError(403, 'TENANT_FORBIDDEN', `principal has no access to tenant ${tenantId}`);
  }
}

async function withTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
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

async function ontologyRegistryLimits(db: Db): Promise<{ sourceBytes: number; compiledBytes: number; maxObjects?: number; maxRules?: number }> {
  const registry = await import('./asset-type-registry.js');
  await registry.assertAssetTypeRegistered(db, 'ontology');
  const resolved = await registry.resolveTypeSchemaVersion(db, 'ontology', ONTOLOGY_SCHEMA_VERSION);
  const limits = resolved.type?.limits ?? {};
  return {
    sourceBytes: Number.isFinite(Number(limits.sourceBytes)) && Number(limits.sourceBytes) > 0
      ? Number(limits.sourceBytes)
      : ONTOLOGY_SOURCE_BYTES_LIMIT,
    compiledBytes: Number.isFinite(Number(limits.compiledBytes)) && Number(limits.compiledBytes) > 0
      ? Number(limits.compiledBytes)
      : ONTOLOGY_COMPILED_BYTES_LIMIT,
    maxObjects: Number.isFinite(Number(limits.maxObjects)) ? Number(limits.maxObjects) : undefined,
    maxRules: Number.isFinite(Number(limits.maxRules)) ? Number(limits.maxRules) : undefined,
  };
}

export interface OntologyCompiledArtifact {
  compiledJson: string;
  bytes: Buffer;
  compiledDigest: string;
  sourceDigest: string | null;
  compilerVersion: string;
  compiled: OntologyCompiledDocument;
  toolRefs: string[];
  counts: Record<string, number>;
  layers: Record<string, string>;
  dependencyClosure: OntologyDependencyClosure;
}

function reportSummary(report: any): Record<string, unknown> {
  return {
    valid: report.valid,
    readyForBuild: report.readyForBuild,
    layers: report.layers,
    counts: report.counts,
    sourceDigest: report.sourceDigest,
    compiledDigest: report.compiledDigest,
    contentDigest: report.contentDigest,
    compilerVersion: report.compilerVersion,
    toolRefs: report.toolRefs,
    dependencyClosure: report.dependencyClosure,
    diagnostics: Array.isArray(report.diagnostics) ? report.diagnostics.slice(0, 200) : [],
  };
}

function compileFailure(report: any): never {
  const first: OntologyDiagnostic | null = firstError(report.diagnostics ?? []);
  throw assetError(
    422,
    first?.code ?? ONTOLOGY_ERROR_CODES.COMPILE_NOT_READY,
    first?.message ?? 'ontology is not ready for build',
    { report: reportSummary(report), firstError: first },
  );
}

// ==================== 1. Freeze adapter ====================

export interface OntologyFreezeInput {
  assetId: string;
  version: string;
  /**
   * P0-4b：可选的不可变 AssetVersion ID（`assetv...` 或 UUID）。
   * 不传时保持 P0-4 既有语义 `assetId@version`（历史/测试兼容）。
   * 传入时必须已是 P0-3 L3 精确形态，用于让原生 RolePackage 能引用（其拒绝 @ 形态）。
   */
  assetVersionId?: string;
  source?: string;
  draftId?: string;
  dependencies?: OntologyDependencySnapshot;
  tenantId: string;
  actorType: string;
  actorId: string;
  requestId: string;
  reason?: string | null;
  sourceRef?: string | null;
  toolRefAllowlist?: readonly string[];
}

export interface OntologyFreezeResult {
  assetVersionId: string;
  assetId: string;
  version: string;
  assetTypeCode: 'ontology';
  schemaVersion: string;
  compilerVersion: string;
  sourceDigest: string;
  compiledDigest: string;
  contentDigest: string;
  lifecycleState: 'FROZEN';
  lifecycleEventId: string;
  auditAction: 'ast.version.freeze';
  counts: Record<string, number>;
  toolRefs: string[];
  dependencyClosure: OntologyDependencyClosure;
  artifact: { artifactId: string; digest: string; sizeBytes: number; mediaType: string };
  report: Record<string, unknown>;
  idempotentReplay: false;
}

function normalizeFreezeDependencies(snapshot: OntologyDependencySnapshot | undefined): Array<{
  versionId: string; relationType: string; sourcePath: string; reviewStatus: string;
}> {
  if (!snapshot) return [];
  const deps: Array<{ versionId: string; relationType: string; sourcePath: string; reviewStatus: string }> = [];
  const seen = new Set<string>();
  for (const tool of Array.isArray(snapshot.tools) ? snapshot.tools : []) {
    if (!tool || typeof tool !== 'object') continue;
    const versionId = String((tool as any).versionId ?? '').trim();
    const toolRef = String((tool as any).toolRef ?? '').trim();
    const key = `tool|${versionId}|${toolRef}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deps.push({ versionId, relationType: 'uses_tool', sourcePath: toolRef, reviewStatus: 'confirmed' });
  }
  for (const ontology of Array.isArray(snapshot.ontologies) ? snapshot.ontologies : []) {
    if (!ontology || typeof ontology !== 'object') continue;
    const versionId = String((ontology as any).versionId ?? '').trim();
    const assetId = String((ontology as any).assetId ?? '').trim();
    const key = `ontology|${versionId}|${assetId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deps.push({ versionId, relationType: 'imports', sourcePath: assetId, reviewStatus: 'confirmed' });
  }
  return deps;
}

/** 新写入 version。与资产侧 C-2 相同：`^\d+\.\d+\.\d+$`。读路径不使用本正则。 */
const NEW_ONTOLOGY_VERSION_SEMVER = /^\d+\.\d+\.\d+$/;

/**
 * 冻结 Ontology：编译 → AssetVersion + ontology_spec + asset_artifact + 生命周期事件/审计（同一事务）。
 *
 * 失败语义：
 *   - 编译未达 READY_FOR_BUILD → 422（P0-3 域内码 + report）；
 *   - digest 自洽失败 → `ONT_COMPILED_DIGEST_MISMATCH`（有产物但不可冻结）；
 *   - 依赖非精确/不存在/跨租户/已废弃 → 422/409（复用既有依赖码）；
 *   - 版本已冻结 → 409 `ASSET_VERSION_ALREADY_EXISTS`（不可变）；
 *   - 新写入 version 不是 `^\d+\.\d+\.\d+$` → 400 `VERSION_NOT_SEMVER`（空串 / latest / stable 仍是 `IMMUTABLE_VERSION_REQUIRED`）；
 *   - 新写入的唯一 id 或 assetId 以 `av_` 开头 → 400 `LEGACY_VERSION_ID`。已存 av_ 与非 semver 行不经本函数改写。
 */
export async function freezeOntologyVersion(pool: Pool, input: OntologyFreezeInput): Promise<OntologyFreezeResult> {
  const assetId = String(input.assetId ?? '').trim();
  const version = String(input.version ?? '').trim();
  if (!assetId) throw assetError(422, 'ASSET_ID_REQUIRED', 'assetId is required');
  if (!version || /^(latest|stable)$/i.test(version)) {
    throw assetError(400, 'IMMUTABLE_VERSION_REQUIRED', 'an explicit immutable version is required');
  }
  // C-2：与 freezeAssetVersion 同口径。读路径不走这里，已存非 semver 行不改写。
  if (!NEW_ONTOLOGY_VERSION_SEMVER.test(version)) {
    throw assetError(400, 'VERSION_NOT_SEMVER', 'new versions must match ^\\d+\\.\\d+\\.\\d+$');
  }
  const requestedVersionId = isNonEmptyString(input.assetVersionId) ? input.assetVersionId.trim() : '';
  // C-1：唯一 id 是调用方传入的 assetVersionId，否则是 assetId@version。av_ 前缀不能作为新主键。
  const versionIdCandidate = requestedVersionId || `${assetId}@${version}`;
  if (/^av_/.test(assetId) || /^av_/.test(versionIdCandidate)) {
    throw assetError(400, 'LEGACY_VERSION_ID', 'new version ids must be ${assetId}@${version}; av_ is not accepted for new writes');
  }
  if (requestedVersionId && !isNativeExactOntologyVersionId(requestedVersionId)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.EXACT_DEPENDENCY_REQUIRED, 'assetVersionId must be an exact P0-3 AssetVersion ID (assetv.../UUID)', {
      assetVersionId: requestedVersionId,
    });
  }

  const definition = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [assetId])).rows[0];
  if (!definition || definition.tenant_id !== input.tenantId) {
    throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
  }
  if (definition.status === 'deprecated') throw assetError(409, 'ASSET_DEPRECATED', 'deprecated assets cannot create new versions');
  if (typeCodeOf(definition) !== 'ontology') {
    throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.FREEZE_ASSET_TYPE_MISMATCH, `asset ${assetId} is not an ontology asset`, {
      assetId, assetTypeCode: typeCodeOf(definition), expected: 'ontology',
    });
  }

  const limits = await ontologyRegistryLimits(pool);
  let source = input.source;
  let dependencies = input.dependencies;
  let draftId: string | null = null;
  if (!isNonEmptyString(source) && isNonEmptyString(input.draftId)) {
    const draft = (await pool.query('SELECT * FROM asset_drafts WHERE id=$1 AND asset_id=$2', [input.draftId.trim(), assetId])).rows[0];
    if (!draft) throw assetError(404, ONTOLOGY_ERROR_CODES.DRAFT_NOT_FOUND, `ontology draft ${input.draftId} not found`, { draftId: input.draftId });
    const content = (draft.content && typeof draft.content === 'object') ? draft.content as Record<string, any> : {};
    if (!isNonEmptyString(content.source?.yaml)) {
      throw assetError(422, ONTOLOGY_ERROR_CODES.DRAFT_SOURCE_REQUIRED, 'draft has no saved YAML source; save the source before freezing', { draftId: draft.id });
    }
    source = content.source.yaml;
    dependencies = dependencies ?? (content.dependencies ?? undefined);
    draftId = String(draft.id);
  }
  if (!isNonEmptyString(source)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DRAFT_SOURCE_REQUIRED, 'freeze requires the YAML source (or a draft with saved source)');
  }

  const compiled = compileOntology({ source }, {
    compilerVersion: ONTOLOGY_COMPILER_VERSION,
    tenantId: input.tenantId,
    assetId,
    dependencySnapshot: dependencies,
    toolRefAllowlist: input.toolRefAllowlist,
    sourceBytesLimit: limits.sourceBytes,
    compiledBytesLimit: limits.compiledBytes,
    maxObjects: limits.maxObjects,
    maxRules: limits.maxRules,
  });
  if (!compiled.report.readyForBuild || !compiled.compiled || !compiled.compiledJson) compileFailure(compiled.report);

  const compiledJson = compiled.compiledJson;
  const bytes = Buffer.from(compiledJson, 'utf8');
  const compiledDigest = compiled.report.compiledDigest;
  const sourceDigest = compiled.report.sourceDigest;
  if (!compiledDigest || !sourceDigest) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.COMPILED_DIGEST_MISMATCH, 'compiler did not produce source/compiled digests');
  }
  if (sha256Hex(bytes) !== compiledDigest) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.COMPILED_DIGEST_MISMATCH, 'compiled JSON bytes do not hash to compiledDigest', {
      expected: compiledDigest, computed: sha256Hex(bytes),
    });
  }
  if (compiled.report.contentDigest !== compiledDigest) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.COMPILED_DIGEST_MISMATCH, 'contentDigest must equal compiledDigest (P0-3 §6)');
  }

  const freezeDeps = normalizeFreezeDependencies(dependencies);
  // 依赖闭包必须绑定到本租户、未废弃的精确版本；Tool 依赖还必须指向 tool 类型资产。
  for (const dep of freezeDeps) {
    if (!isExactOntologyAssetVersionId(dep.versionId)) {
      throw assetError(422, ONTOLOGY_ERROR_CODES.EXACT_DEPENDENCY_REQUIRED, 'dependencies must use exact AssetVersion IDs, not latest/stable', {
        versionId: dep.versionId || null,
      });
    }
    const target = (await pool.query(
      'SELECT av.id, av.asset_id, av.version, av.content_digest, av.status AS version_status, ad.tenant_id, ad.status, ad.asset_type_code, ad.canonical_kind, ad.kind FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1',
      [dep.versionId],
    )).rows[0];
    if (!target) {
      throw assetError(422, 'DEPENDENCY_VERSION_NOT_FOUND', `dependency ${dep.versionId} not found`, { versionId: dep.versionId });
    }
    if (target.tenant_id !== input.tenantId) {
      throw assetError(422, ONTOLOGY_ERROR_CODES.CROSS_TENANT_DEPENDENCY, 'cross-tenant dependencies require an explicit governed contract', {
        versionId: dep.versionId, tenantId: target.tenant_id,
      });
    }
    if (target.status === 'deprecated' || target.version_status === 'DEPRECATED') {
      throw assetError(422, 'DEPENDENCY_VERSION_DEPRECATED', `dependency ${dep.versionId} is deprecated`, { versionId: dep.versionId });
    }
    const targetType = typeCodeOf(target);
    if (dep.relationType === 'uses_tool' && targetType !== 'tool') {
      throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, `tool dependency ${dep.versionId} is not a tool asset (${targetType || 'unknown'})`, {
        versionId: dep.versionId, toolRef: dep.sourcePath, assetTypeCode: targetType,
      });
    }
    if (dep.relationType === 'imports' && targetType !== 'ontology') {
      throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, `ontology dependency ${dep.versionId} is not an ontology asset (${targetType || 'unknown'})`, {
        versionId: dep.versionId, assetId: dep.sourcePath, assetTypeCode: targetType,
      });
    }
  }

  const versionId = requestedVersionId || `${assetId}@${version}`;
  const descriptor = buildOntologyDescriptor({
    assetId,
    versionId,
    version,
    sourceDigest,
    compiledDigest,
    compilerVersion: compiled.report.compilerVersion,
    compiled: compiled.compiled,
    dependencyClosure: compiled.report.dependencyClosure,
    dependencies: freezeDeps,
    layers: compiled.report.layers,
  });
  const artifactId = `art.${sha256Hex(`${versionId}|${compiledDigest}`).slice(7, 39)}`;

  const result = await withTransaction(pool, async (client) => {
    const locked = (await client.query('SELECT * FROM asset_definition WHERE id=$1 FOR UPDATE', [assetId])).rows[0];
    if (!locked) throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
    if (locked.status === 'deprecated') throw assetError(409, 'ASSET_DEPRECATED', 'deprecated assets cannot create new versions');
    const existing = (await client.query('SELECT id FROM asset_version WHERE id=$1', [versionId])).rows[0];
    if (existing) {
      throw assetError(409, 'ASSET_VERSION_ALREADY_EXISTS', `asset version ${versionId} is already frozen`);
    }

    const sourceMeta = {
      kind: 'ontology',
      sourceRef: input.sourceRef ?? (draftId ? `draft:${draftId}` : null),
      contentType: 'application/yaml',
      sourceBytes: Buffer.byteLength(String(source), 'utf8'),
      compiledBytes: bytes.length,
      compilerVersion: compiled.report.compilerVersion,
      schemaVersion: ONTOLOGY_SCHEMA_VERSION,
      counts: compiled.report.counts,
      layers: compiled.report.layers,
      toolRefs: compiled.report.toolRefs,
    };
    try {
      await client.query(
        `INSERT INTO asset_version
           (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source, draft_id,
            asset_type_code, type_schema_version, source_digest, compiled_digest, compiler_version)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,'{}'::jsonb,'unevaluated',$7,$8::jsonb,$9,'ontology',$10,$11,$12,$13)`,
        [
          versionId, assetId, version, compiledDigest, JSON.stringify(compiled.compiled), JSON.stringify(freezeDeps),
          input.actorId, JSON.stringify(sourceMeta), draftId, ONTOLOGY_SCHEMA_VERSION, sourceDigest, compiledDigest,
          compiled.report.compilerVersion,
        ],
      );
    } catch (error: any) {
      if (error?.code === '23505') {
        throw assetError(409, 'ASSET_VERSION_ALREADY_EXISTS', `asset version ${versionId} is already frozen`);
      }
      throw error;
    }

    await client.query(
      `INSERT INTO ontology_spec
         (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest,
          media_type, source_ref, compiled_json, counts, tool_refs, dependency_closure, descriptor, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15)`,
      [
        versionId, input.tenantId, ONTOLOGY_SCHEMA_VERSION, compiled.report.compilerVersion, sourceDigest,
        compiledDigest, compiledDigest, ONTOLOGY_ARTIFACT_MEDIA_TYPE,
        input.sourceRef ?? (draftId ? `draft:${draftId}` : null),
        JSON.stringify(compiled.compiled), JSON.stringify(compiled.report.counts),
        JSON.stringify(compiled.report.toolRefs), JSON.stringify(compiled.report.dependencyClosure),
        JSON.stringify(descriptor), input.actorId,
      ],
    );

    await client.query(
      `INSERT INTO asset_artifact
         (artifact_id, asset_version_id, tenant_id, kind, media_type, digest, size_bytes, inline_json, meta, created_by)
       VALUES ($1,$2,$3,'COMPILED',$4,$5,$6,$7::jsonb,$8::jsonb,$9)
       ON CONFLICT (asset_version_id, kind, digest) DO NOTHING`,
      [
        artifactId, versionId, input.tenantId, ONTOLOGY_ARTIFACT_MEDIA_TYPE, compiledDigest, bytes.length,
        JSON.stringify(compiled.compiled),
        JSON.stringify({
          schemaVersion: ONTOLOGY_SCHEMA_VERSION,
          compilerVersion: compiled.report.compilerVersion,
          sourceDigest,
          compiledDigest,
          contentDigest: compiledDigest,
          toolRefs: compiled.report.toolRefs,
          counts: compiled.report.counts,
        }),
        input.actorId,
      ],
    );

    for (const [index, dep] of freezeDeps.entries()) {
      await client.query(
        `INSERT INTO asset_dependencies
           (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, source_path, required,
            review_status, dependency_digest, provenance, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,true,$7,$8,$9::jsonb,$10)`,
        [
          `dep.${digestContent([versionId, dep.versionId, dep.relationType, dep.sourcePath, index]).slice(7)}`,
          input.tenantId, versionId, dep.versionId, dep.relationType, dep.sourcePath || null,
          dep.reviewStatus, digestContent(dep), JSON.stringify({ frozenFrom: versionId, contract: 'phase2-ontology-contract/v1' }),
          input.actorId,
        ],
      );
    }

    // GAPA-R3-03：本冻结事务在写生命周期事件与 definition 指针之前，先复查新版本的 hard 依赖闭包。
    // Ontology 的 `uses_tool` / `imports` 边按 normalizeRelationType（unknown + required=true）归一为 hard，
    // 因此与资产冻结同一口径；命中 hard 环抛 422，整笔回滚（版本/spec/artifact/边/事件/指针都不留）。
    await assertNoHardCycleInDependencyClosure(client, versionId);

    // 事务内生命周期事实 + 审计（P0-4：不再依赖 onSend 观察器；观察器按幂等键不会重复记账）。
    const lifecycle = await recordLifecycleEvent(client, {
      assetId,
      versionId,
      toState: 'FROZEN',
      fromState: null,
      eventType: 'ASSET_VERSION_FROZEN',
      action: 'ast.version.freeze',
      actorType: input.actorType,
      actorId: input.actorId,
      requestId: input.requestId,
      tenantId: input.tenantId,
      reason: input.reason ?? 'ontology compiled and frozen (P0-4 freeze adapter)',
      contentDigest: compiledDigest,
      idempotencyKey: `asset-lifecycle:freeze:${versionId}:${compiledDigest}`,
      safeReasonCode: 'ASSET_VERSION_FROZEN',
    });

    await client.query('UPDATE asset_definition SET current_version=$2, updated_at=now() WHERE id=$1', [assetId, version]);
    return { lifecycleEventId: lifecycle.event?.event_id ?? null };
  });

  return {
    assetVersionId: versionId,
    assetId,
    version,
    assetTypeCode: 'ontology',
    schemaVersion: ONTOLOGY_SCHEMA_VERSION,
    compilerVersion: compiled.report.compilerVersion,
    sourceDigest,
    compiledDigest,
    contentDigest: compiledDigest,
    lifecycleState: 'FROZEN',
    lifecycleEventId: String(result.lifecycleEventId),
    auditAction: 'ast.version.freeze',
    counts: compiled.report.counts as unknown as Record<string, number>,
    toolRefs: [...compiled.report.toolRefs],
    dependencyClosure: compiled.report.dependencyClosure,
    artifact: { artifactId, digest: compiledDigest, sizeBytes: bytes.length, mediaType: ONTOLOGY_ARTIFACT_MEDIA_TYPE },
    report: reportSummary(compiled.report),
    idempotentReplay: false,
  };
}

function buildOntologyDescriptor(input: {
  assetId: string;
  versionId: string;
  version: string;
  sourceDigest: string;
  compiledDigest: string;
  compilerVersion: string;
  compiled: OntologyCompiledDocument;
  dependencyClosure: OntologyDependencyClosure;
  dependencies: Array<{ versionId: string; relationType: string; sourcePath: string }>;
  layers: Record<string, string>;
}): Record<string, unknown> {
  return {
    descriptorVersion: 'eaagp.ontology-spec/v1',
    assetId: input.assetId,
    assetVersionId: input.versionId,
    version: input.version,
    schemaVersion: ONTOLOGY_SCHEMA_VERSION,
    compilerVersion: input.compilerVersion,
    sourceDigest: input.sourceDigest,
    compiledDigest: input.compiledDigest,
    contentDigest: input.compiledDigest,
    mediaType: ONTOLOGY_ARTIFACT_MEDIA_TYPE,
    domain: { id: (input.compiled.domain as any)?.id ?? null, name: (input.compiled.domain as any)?.name ?? null },
    counts: input.compiled.counts,
    toolRefs: [...input.compiled.toolRefs],
    dependencyClosure: input.dependencyClosure,
    dependencies: input.dependencies.map((dep) => ({ ...dep })),
    layers: input.layers,
  };
}

// ==================== 2. 评估门（ONTOLOGY content_digest = compiledDigest） ====================

export interface OntologyEvaluateInput {
  versionId: string;
  tenantId: string;
  actorType: string;
  actorId: string;
  requestId: string;
  datasetVersion?: string;
  gateVersion?: string;
  reason?: string | null;
}

/**
 * Ontology 技术评估门。
 *
 * 为什么不能复用 `POST /api/v1/asset-evaluation-runs`：既有 `runAssetEvaluation` 以
 * `digestContent({schema,deps,acl,source})` 作为 `content_digest`，而 P0-3 契约要求
 * `content_digest = compiledDigest = sha256(canonicalJson(compiled))`。两者口径不同，
 * 直接复用会把合法 Ontology 版本判为未通过。本门只复核 compilation/artifact 自洽性，
 * 不执行 Rule、不接 ERP（P0-7），并通过既有 `asset_evaluation_runs` 表落库。
 */
export async function evaluateOntologyVersion(pool: Pool, input: OntologyEvaluateInput): Promise<Record<string, unknown>> {
  const versionId = String(input.versionId ?? '').trim();
  const datasetVersion = input.datasetVersion?.trim() || 'ontology-readiness-dataset/v1';
  const gateVersion = input.gateVersion?.trim() || 'ontology-technical-gate-v1';

  return withTransaction(pool, async (client) => {
    const row = (await client.query(
      `SELECT av.*, ad.status AS definition_status, ad.current_version, ad.tenant_id AS definition_tenant_id,
              ad.asset_type_code AS definition_asset_type_code, ad.canonical_kind, ad.kind
         FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
        WHERE av.id=$1 FOR UPDATE`,
      [versionId],
    )).rows[0];
    if (!row || row.definition_tenant_id !== input.tenantId) {
      throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    }
    if (typeCodeOf({ asset_type_code: row.asset_type_code, canonical_kind: row.definition_asset_type_code ?? row.canonical_kind, kind: row.kind }) !== 'ontology') {
      throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.FREEZE_ASSET_TYPE_MISMATCH, `asset version ${versionId} is not an ontology version`);
    }
    if (row.status === 'DEPRECATED') throw assetError(409, 'ASSET_VERSION_DEPRECATED', `version ${versionId} is deprecated`);

    const spec = (await client.query('SELECT * FROM ontology_spec WHERE asset_version_id=$1', [versionId])).rows[0];
    if (!spec) {
      throw assetError(422, ONTOLOGY_ERROR_CODES.COMPILED_NOT_FOUND, `ontology version ${versionId} has no ontology_spec (not frozen by the P0-4 freeze adapter)`);
    }
    const specBytes = Buffer.from(canonicalJson(spec.compiled_json), 'utf8');
    const specDigest = sha256Hex(specBytes);
    const artifact = (await client.query(
      "SELECT digest, inline_json, size_bytes FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED'",
      [versionId],
    )).rows[0];
    const artifactDigest = artifact ? sha256Hex(Buffer.from(canonicalJson(artifact.inline_json), 'utf8')) : null;
    const dependencyRows = (await client.query(
      'SELECT target_version_id, relation_type, source_path FROM asset_dependencies WHERE source_version_id=$1',
      [versionId],
    )).rows;
    const boundToolRefs = new Set(
      dependencyRows.filter((dep: any) => dep.relation_type === 'uses_tool').map((dep: any) => String(dep.source_path ?? '')),
    );
    const compiled = spec.compiled_json as OntologyCompiledDocument;
    const missingToolRefs = [...new Set((compiled.toolRefs ?? []).filter((ref) => !boundToolRefs.has(ref)))];

    const checks: Array<{ key: string; passed: boolean; evidence?: unknown; missing?: unknown }> = [
      { key: 'contentDigest', passed: specDigest === row.content_digest && specDigest === spec.compiled_digest, evidence: specDigest },
      { key: 'compiledDigest', passed: row.compiled_digest === row.content_digest && spec.compiled_digest === row.content_digest, evidence: row.compiled_digest },
      { key: 'sourceDigest', passed: isNonEmptyString(row.source_digest) && /^sha256:[0-9a-f]{64}$/.test(String(row.source_digest)) },
      { key: 'artifactBinding', passed: Boolean(artifact) && artifactDigest === spec.compiled_digest && artifact.digest === spec.compiled_digest, evidence: artifactDigest },
      { key: 'schemaVersion', passed: spec.schema_version === ONTOLOGY_SCHEMA_VERSION, evidence: spec.schema_version },
      { key: 'toolRefClosure', passed: missingToolRefs.length === 0, missing: missingToolRefs },
      { key: 'counts', passed: digestContent(spec.counts ?? {}) === digestContent(compiled.counts ?? {}), evidence: spec.counts },
    ];
    const passed = checks.every((check) => check.passed);
    const evaluationId = `aer.${randomUUID()}`;
    const evaluation = (await client.query(
      `INSERT INTO asset_evaluation_runs
         (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,now()) RETURNING *`,
      [evaluationId, input.tenantId, versionId, spec.compiled_digest, datasetVersion, gateVersion, passed ? 'passed' : 'failed', JSON.stringify(checks), input.actorId],
    )).rows[0];
    await client.query('UPDATE asset_version SET eval_status=$2 WHERE id=$1', [versionId, passed ? 'passed' : 'failed']);

    let lifecycleEventId: string | null = null;
    if (passed && row.lifecycle_state !== 'EVALUATED' && row.lifecycle_state !== 'APPROVED' && row.lifecycle_state !== 'PUBLISHED') {
      const lifecycle = await recordLifecycleEvent(client, {
        assetId: row.asset_id,
        versionId,
        toState: 'EVALUATED',
        fromState: 'FROZEN',
        eventType: 'ASSET_VERSION_EVALUATED',
        action: 'ast.version.evaluate',
        actorType: input.actorType,
        actorId: input.actorId,
        requestId: input.requestId,
        tenantId: input.tenantId,
        reason: input.reason ?? 'ontology technical gate passed (compiledDigest bound)',
        contentDigest: spec.compiled_digest,
        idempotencyKey: `asset-lifecycle:evaluate:${versionId}:${spec.compiled_digest}:${evaluationId}`,
        safeReasonCode: 'ASSET_EVALUATION_PASSED',
      });
      lifecycleEventId = lifecycle.event?.event_id ?? null;
    } else if (!passed) {
      await writeLifecycleAudit(client, {
        tenantId: input.tenantId,
        action: 'ast.version.evaluate',
        resourceId: versionId,
        actorType: input.actorType,
        actorId: input.actorId,
        requestId: input.requestId,
        safeReasonCode: 'ASSET_EVALUATION_FAILED',
        payload: { evaluationId, checks },
      });
    }
    const fresh = (await client.query('SELECT lifecycle_state, eval_status FROM asset_version WHERE id=$1', [versionId])).rows[0];
    return {
      evaluation: { ...evaluation, checks },
      status: passed ? 'passed' : 'failed',
      checks,
      lifecycle: { state: fresh?.lifecycle_state ?? null, eventId: lifecycleEventId },
      contentDigest: spec.compiled_digest,
      schemaVersion: spec.schema_version,
    };
  });
}

// ==================== 3. RolePackage：ontologies 精确版本 + Tool 绑定 ====================

export interface RolePackageOntologyRef {
  assetId: string;
  versionId: string;
  compiledDigest: string;
  schemaVersion: string;
  sourceDigest: string;
  version: string;
  toolRefs: string[];
  lifecycleState: string | null;
}

function toolRefsOfToolSchema(assetId: string, schema: any): string[] {
  const refs = new Set<string>();
  if (isNonEmptyString(schema?.toolRef)) refs.add(schema.toolRef.trim());
  if (isNonEmptyString(schema?.runtimeToolName)) refs.add(schema.runtimeToolName.trim());
  if (isNonEmptyString(schema?.logicalName)) refs.add(schema.logicalName.trim());
  if (assetId.startsWith('tool.')) refs.add(assetId.slice('tool.'.length));
  if (isNonEmptyString(schema?.namespace) && isNonEmptyString(schema?.name)) refs.add(`${schema.namespace}.${schema.name}`);
  return [...refs];
}

async function loadRolePackageContext(db: Db, rolePackageId: string): Promise<{ rolePackage: any; tenantId: string; assets: Record<string, any> }> {
  const rolePackage = (await db.query('SELECT * FROM role_package WHERE id=$1', [rolePackageId])).rows[0];
  if (!rolePackage) throw assetError(404, 'ROLE_PACKAGE_NOT_FOUND', `role package ${rolePackageId} not found`);
  const role = (await db.query('SELECT tenant_id FROM role_definition WHERE id=$1', [rolePackage.role_id])).rows[0];
  if (!role?.tenant_id) throw assetError(422, 'ROLE_TENANT_UNRESOLVED', `role ${rolePackage.role_id} has no tenant_id`);
  const assets = rolePackage.assets && typeof rolePackage.assets === 'object' ? rolePackage.assets as Record<string, any> : {};
  return { rolePackage, tenantId: String(role.tenant_id), assets };
}

export async function loadToolBindingsForRolePackage(db: Db, assets: Record<string, any>): Promise<{
  tools: Array<{ assetId: string; versionId: string; version: string; digest: string; executionMode: string; runtimeToolName: string | null; toolRefs: string[] }>;
  boundToolRefs: Set<string>;
}> {
  const tools: Array<{ assetId: string; versionId: string; version: string; digest: string; executionMode: string; runtimeToolName: string | null; toolRefs: string[] }> = [];
  const boundToolRefs = new Set<string>();
  const refs = Array.isArray(assets.tools) ? assets.tools : [];
  for (const ref of refs) {
    const versionId = typeof ref === 'string' ? ref : String(ref?.versionId ?? '');
    if (!isExactOntologyAssetVersionId(versionId)) {
      throw assetError(422, 'EXACT_ASSET_VERSION_REQUIRED', 'RolePackage tool references must use exact AssetVersion IDs', { versionId: versionId || null });
    }
    const row = (await db.query(
      `SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema, av.status AS version_status,
              ad.status AS definition_status, ad.tenant_id, ad.asset_type_code, ad.canonical_kind, ad.kind
         FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
      [versionId],
    )).rows[0];
    if (!row) throw assetError(422, 'ASSET_VERSION_NOT_FOUND', `${versionId} not found`, { versionId });
    if (row.version_status === 'DEPRECATED') throw assetError(409, 'ASSET_VERSION_DEPRECATED', `${versionId} is deprecated`, { versionId });
    if (typeCodeOf(row) !== 'tool') {
      throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, `RolePackage tool reference ${versionId} is not a tool asset`, { versionId });
    }
    const logicalRefs = toolRefsOfToolSchema(String(row.asset_id), row.schema);
    for (const logicalRef of logicalRefs) boundToolRefs.add(logicalRef);
    tools.push({
      assetId: String(row.asset_id),
      versionId: String(row.id),
      version: String(row.version),
      digest: String(row.content_digest),
      executionMode: String(row.schema?.executionMode ?? 'gateway').toLowerCase(),
      runtimeToolName: isNonEmptyString(row.schema?.runtimeToolName) ? row.schema.runtimeToolName.trim() : null,
      toolRefs: logicalRefs,
    });
  }
  return { tools, boundToolRefs };
}

export async function loadOntologyVersionForPackage(db: Db, ref: any, tenantId: string): Promise<RolePackageOntologyRef> {
  const versionId = typeof ref === 'string' ? ref : String(ref?.versionId ?? '');
  const declaredDigest = typeof ref === 'object' && ref ? (ref.compiledDigest ?? ref.digest ?? null) : null;
  if (!isExactOntologyAssetVersionId(versionId)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.EXACT_DEPENDENCY_REQUIRED, 'RolePackage ontology references must use exact AssetVersion IDs', { versionId: versionId || null });
  }
  const row = (await db.query(
    `SELECT av.id, av.asset_id, av.version, av.content_digest, av.compiled_digest, av.eval_status,
            av.status AS version_status, av.lifecycle_state,
            ad.status AS definition_status, ad.tenant_id, ad.asset_type_code, ad.canonical_kind, ad.kind
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
    [versionId],
  )).rows[0];
  if (!row || row.tenant_id !== tenantId) {
    throw assetError(422, 'ASSET_VERSION_NOT_FOUND', `${versionId} not found`, { versionId });
  }
  if (typeof ref === 'object' && ref && ref.assetId && ref.assetId !== row.asset_id) {
    throw assetError(422, 'ASSET_VERSION_MISMATCH', `${versionId} does not belong to ${ref.assetId}`, { versionId, expected: ref.assetId, actual: row.asset_id });
  }
  if (typeCodeOf(row) !== 'ontology') {
    throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.FREEZE_ASSET_TYPE_MISMATCH, `${versionId} is not an ontology version`, { versionId });
  }
  if (row.version_status === 'DEPRECATED' || row.status === 'DEPRECATED') {
    throw assetError(409, 'ASSET_VERSION_DEPRECATED', `${versionId} is deprecated`, { versionId });
  }
  // 未冻结：没有 ontology_spec / compiled_digest 即视为未走 P0-4 freeze adapter。
  if (!row.compiled_digest) {
    throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.BUILD_DEPENDENCY_UNRESOLVED, `${versionId} is not a frozen ontology version (compiled_digest missing)`, { versionId });
  }
  const spec = (await db.query('SELECT * FROM ontology_spec WHERE asset_version_id=$1', [versionId])).rows[0];
  if (!spec) {
    throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.BUILD_DEPENDENCY_UNRESOLVED, `${versionId} has no ontology_spec (not frozen by the P0-4 freeze adapter)`, { versionId });
  }
  const specDigest = sha256Hex(Buffer.from(canonicalJson(spec.compiled_json), 'utf8'));
  if (specDigest !== spec.compiled_digest || specDigest !== row.compiled_digest || specDigest !== row.content_digest) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.COMPILED_DIGEST_MISMATCH, `${versionId} compiled content does not match its frozen digests`, {
      versionId, recomputed: specDigest, compiledDigest: spec.compiled_digest, contentDigest: row.content_digest,
    });
  }
  if (declaredDigest && declaredDigest !== specDigest) {
    throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.ROLE_PACKAGE_DIGEST_MISMATCH, `${versionId} declared digest does not match the frozen compiledDigest`, {
      versionId, declared: declaredDigest, frozen: specDigest,
    });
  }
  // 未评估 / 未发布 的版本不得进入生产组包（与既有 RolePackage 门禁一致）。
  if (row.eval_status !== 'passed') {
    throw assetError(409, 'ASSET_VERSION_NOT_PUBLISHED', `${versionId} must pass evaluation before production composition`, { versionId, evalStatus: row.eval_status });
  }
  if (row.definition_status !== 'active') {
    throw assetError(409, 'ASSET_VERSION_NOT_PUBLISHED', `${versionId} must be published before production composition`, { versionId, definitionStatus: row.definition_status });
  }
  const compiled = spec.compiled_json as OntologyCompiledDocument;
  return {
    assetId: String(row.asset_id),
    versionId: String(row.id),
    compiledDigest: specDigest,
    schemaVersion: String(spec.schema_version),
    sourceDigest: String(spec.source_digest),
    version: String(row.version),
    toolRefs: [...(compiled.toolRefs ?? [])].sort(),
    lifecycleState: row.lifecycle_state == null ? null : String(row.lifecycle_state),
  };
}

export interface BindOntologyRolePackageInput {
  rolePackageId: string;
  tenantId: string;
  ontologies: any[];
  actorType: string;
  actorId: string;
  requestId: string;
}

/**
 * 把 Ontology 精确版本绑定进 RolePackage 的 `assets.ontologies`。
 *
 * 约束：
 *   - 只允许精确 `assetVersionId`（禁止 latest/stable）；跨租户/未冻结/未评估/未发布一律拒绝；
 *   - 编译后的 `toolRefs` 必须逐一绑定到本 RolePackage 已声明的 Tool 精确版本（`ONT_TOOL_REF_UNBOUND`）；
 *   - RolePackage 已有 BuildArtifact 时拒绝（组包内容不可变；请新建 RolePackage 版本）；
 *   - 写入后重算 `content_digest = digestContent({assets, policies, evaluation})`，保持“组包 digest 固定内容”语义。
 */
export async function bindOntologyRolePackageAssets(pool: Pool, input: BindOntologyRolePackageInput): Promise<Record<string, unknown>> {
  const contexts = await loadRolePackageContext(pool, input.rolePackageId);
  const references = Array.isArray(input.ontologies) ? input.ontologies : [];
  if (!references.length) {
    throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.ROLE_PACKAGE_ONTOLOGY_REQUIRED, 'at least one ontology reference is required');
  }
  const built = (await pool.query('SELECT id FROM build_artifact WHERE role_package_id=$1 LIMIT 1', [input.rolePackageId])).rows[0];
  if (built) {
    throw assetError(409, ONTOLOGY_DELIVERY_ERROR_CODES.ROLE_PACKAGE_ALREADY_BUILT, `role package ${input.rolePackageId} already has build artifact ${built.id}; create a new role package version instead`, {
      rolePackageId: input.rolePackageId, buildArtifactId: built.id,
    });
  }

  const { tools, boundToolRefs } = await loadToolBindingsForRolePackage(pool, contexts.assets);
  const resolved: RolePackageOntologyRef[] = [];
  const seen = new Set<string>();
  for (const reference of references) {
    const ontology = await loadOntologyVersionForPackage(pool, reference, contexts.tenantId);
    if (seen.has(ontology.versionId)) {
      throw assetError(422, 'ASSET_VERSION_MISMATCH', `duplicate ontology reference ${ontology.versionId}`, { versionId: ontology.versionId });
    }
    seen.add(ontology.versionId);
    const unbound = ontology.toolRefs.filter((toolRef) => !boundToolRefs.has(toolRef));
    if (unbound.length) {
      throw assetError(422, ONTOLOGY_ERROR_CODES.TOOL_REF_UNBOUND, `ontology ${ontology.versionId} declares toolRefs not bound by RolePackage tools: ${unbound.join(', ')}`, {
        versionId: ontology.versionId, toolRefs: unbound, boundToolRefs: [...boundToolRefs].sort(),
      });
    }
    resolved.push(ontology);
  }
  resolved.sort((left, right) => left.assetId.localeCompare(right.assetId));

  const nextAssets: Record<string, any> = {
    ...contexts.assets,
    [ONTOLOGY_ROLE_PACKAGE_USAGE_TYPE]: resolved.map((item) => ({
      assetId: item.assetId,
      versionId: item.versionId,
      compiledDigest: item.compiledDigest,
      schemaVersion: item.schemaVersion,
    })),
  };
  const nextDigest = digestContent({ assets: nextAssets, policies: contexts.rolePackage.policies ?? {}, evaluation: contexts.rolePackage.evaluation ?? {} });
  await pool.query(
    'UPDATE role_package SET assets=$2::jsonb, content_digest=$3 WHERE id=$1',
    [input.rolePackageId, JSON.stringify(nextAssets), nextDigest],
  );
  return {
    rolePackageId: input.rolePackageId,
    roleId: contexts.rolePackage.role_id,
    versionLabel: contexts.rolePackage.version_label,
    contentDigest: nextDigest,
    previousContentDigest: contexts.rolePackage.content_digest ?? null,
    ontologies: resolved,
    tools,
    toolRefs: [...boundToolRefs].sort(),
    lifecycle: { idempotentReplay: false },
  };
}

// ==================== 4. BuildArtifact：ontology + tool dependency_manifest ====================

export interface CreateOntologyBuildArtifactInput {
  rolePackageId: string;
  tenantId: string;
  buildArtifactId?: string;
  compilerVersion?: string;
  runtimeVersion?: string;
  actorId: string;
}

export interface RolePackageToolDependency {
  assetId: string;
  assetVersionId: string;
  version: string;
  digest: string;
  executionMode: string;
  runtimeToolName: string | null;
}

export interface RolePackageDependencyManifest {
  schemaVersion: string;
  rolePackageId: string;
  ontologies: Array<Record<string, unknown>>;
  tools: RolePackageToolDependency[];
  closureDigest: string;
}

export interface RolePackageDependencyClosure {
  rolePackage: any;
  tenantId: string;
  assets: Record<string, any>;
  ontologies: Array<Record<string, unknown>>;
  toolDependencies: RolePackageToolDependency[];
  toolRefs: string[];
  dependencyManifest: RolePackageDependencyManifest;
}

/**
 * P0-4b：解析 RolePackage 的 ontology + tool 精确依赖闭包（不写库）。
 *
 * 供两条路径共用：
 *   - P0-4 additive `createOntologyBuildArtifact`（自己插 build_artifact）；
 *   - 原生 `POST /api/v1/build-artifacts`（v1.ts；插入由既有路由完成）。
 * 闭包校验口径与 P0-4 契约 §6.2 一致：未声明/未冻结/未评估/未发布/ToolRef 未绑定 → 失败。
 */
export async function resolveRolePackageDependencyClosure(db: Db, rolePackageId: string): Promise<RolePackageDependencyClosure> {
  const contexts = await loadRolePackageContext(db, rolePackageId);
  const declared = Array.isArray(contexts.assets[ONTOLOGY_ROLE_PACKAGE_USAGE_TYPE]) ? contexts.assets[ONTOLOGY_ROLE_PACKAGE_USAGE_TYPE] : [];
  if (!declared.length) {
    throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.ROLE_PACKAGE_ONTOLOGY_REQUIRED, `role package ${rolePackageId} declares no ontologies; bind exact ontology versions first`, {
      rolePackageId,
    });
  }
  const { tools, boundToolRefs } = await loadToolBindingsForRolePackage(db, contexts.assets);

  const ontologies: Array<Record<string, unknown>> = [];
  const failures: string[] = [];
  for (const reference of declared) {
    try {
      const ontology = await loadOntologyVersionForPackage(db, reference, contexts.tenantId);
      const unbound = ontology.toolRefs.filter((toolRef) => !boundToolRefs.has(toolRef));
      if (unbound.length) {
        failures.push(`${ontology.versionId}:TOOL_REF_UNBOUND(${unbound.join(',')})`);
        continue;
      }
      const spec = (await db.query('SELECT dependency_closure, counts FROM ontology_spec WHERE asset_version_id=$1', [ontology.versionId])).rows[0];
      ontologies.push({
        assetId: ontology.assetId,
        assetVersionId: ontology.versionId,
        version: ontology.version,
        compiledDigest: ontology.compiledDigest,
        contentDigest: ontology.compiledDigest,
        schemaVersion: ontology.schemaVersion,
        sourceDigest: ontology.sourceDigest,
        toolRefs: ontology.toolRefs,
        dependencyClosure: spec?.dependency_closure ?? {},
        counts: spec?.counts ?? {},
      });
    } catch (error: any) {
      failures.push(`${String(reference?.versionId ?? reference)}:${error?.code ?? 'UNRESOLVED'}`);
    }
  }
  if (failures.length) {
    throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.BUILD_CLOSURE_INVALID, 'BuildArtifact dependency closure is invalid', {
      rolePackageId, failures,
    });
  }
  ontologies.sort((left, right) => String(left.assetId).localeCompare(String(right.assetId)));

  const toolDependencies: RolePackageToolDependency[] = tools
    .map((tool) => ({
      assetId: tool.assetId,
      assetVersionId: tool.versionId,
      version: tool.version,
      digest: tool.digest,
      executionMode: tool.executionMode,
      runtimeToolName: tool.runtimeToolName,
    }))
    .sort((left, right) => left.assetId.localeCompare(right.assetId));

  return {
    rolePackage: contexts.rolePackage,
    tenantId: contexts.tenantId,
    assets: contexts.assets,
    ontologies,
    toolDependencies,
    toolRefs: [...boundToolRefs].sort(),
    dependencyManifest: {
      schemaVersion: ONTOLOGY_BUILD_DEPENDENCY_MANIFEST_VERSION,
      rolePackageId,
      ontologies,
      tools: toolDependencies,
      closureDigest: digestContent({ ontologies, tools: toolDependencies }),
    },
  };
}

/** 原生 BuildArtifact 使用：只计算/校验 `dependency_manifest`，不写 `build_artifact`。 */
export async function buildOntologyDependencyManifest(pool: Pool, rolePackageId: string): Promise<RolePackageDependencyManifest> {
  return (await resolveRolePackageDependencyClosure(pool, rolePackageId)).dependencyManifest;
}

/**
 * P1-C2：无 ontology 岗位包的 Tool 依赖闭包（同一 `dependency_manifest.tools` 形状）。
 * 契约（Architect 冻结口径）：`dependency_manifest.tools` 不依赖是否声明 ontology；
 * 岗位包声明 `assets.tools` 即必须写入精确闭包（assetId/assetVersionId/version/digest/executionMode/runtimeToolName），
 * 与 ontology 场景共用 `RolePackageToolDependency` 形状；`ontologies` 为空数组、closureDigest 覆盖空 ontologies+tools。
 * 未声明 tools 时返回 null，保持既有 `{patch}` 行为不变（避免无意义摘要漂移）。
 */
export async function buildToolOnlyDependencyManifest(
  pool: Pool,
  rolePackageId: string,
): Promise<RolePackageDependencyManifest | null> {
  const rolePackage = (await pool.query('SELECT * FROM role_package WHERE id=$1', [rolePackageId])).rows[0];
  if (!rolePackage) return null;
  const assets = rolePackage.assets && typeof rolePackage.assets === 'object' ? rolePackage.assets as Record<string, any> : {};
  const declared = Array.isArray(assets.tools) ? assets.tools : [];
  if (!declared.length) return null;
  const { tools } = await loadToolBindingsForRolePackage(pool, assets);
  const toolDependencies: RolePackageToolDependency[] = tools
    .map((tool) => ({
      assetId: tool.assetId,
      assetVersionId: tool.versionId,
      version: tool.version,
      digest: tool.digest,
      executionMode: tool.executionMode,
      runtimeToolName: tool.runtimeToolName,
    }))
    .sort((left, right) => left.assetId.localeCompare(right.assetId));
  const ontologies: Array<Record<string, unknown>> = [];
  return {
    schemaVersion: ONTOLOGY_BUILD_DEPENDENCY_MANIFEST_VERSION,
    rolePackageId,
    ontologies,
    tools: toolDependencies,
    closureDigest: digestContent({ ontologies, tools: toolDependencies }),
  };
}

export async function createOntologyBuildArtifact(pool: Pool, input: CreateOntologyBuildArtifactInput): Promise<Record<string, unknown>> {
  const closure = await resolveRolePackageDependencyClosure(pool, input.rolePackageId);
  const compilerVersion = input.compilerVersion?.trim() || 'dsh-compiler-0.3.0';
  const runtimeVersion = input.runtimeVersion?.trim() || '0.2.2-rc.1';
  const toolBindings = await loadDshToolBindings(pool, input.rolePackageId);
  // P1-BA-KD：与原生构建入口一致的 knowledge 依赖固定 + v2 contentDigest（无 knowledge 时保持历史口径）。
  const knowledgeDependencies = await loadDshKnowledgeBindings(pool, input.rolePackageId);
  // ADR-0024：ontology 闭包同时作为 v3 摘要投影与 dependency_manifest 的同一份事实。
  const ontologyDependencies = closure.dependencyManifest.ontologies;
  const compiled = compileDshPackage(closure.rolePackage, compilerVersion, runtimeVersion, toolBindings, knowledgeDependencies, ontologyDependencies);
  const dependencyManifest = {
    ...closure.dependencyManifest,
    ...(knowledgeDependencies.length ? { knowledge: knowledgeDependencies } : {}),
    ...(compiled.contentDigestSchema ? { contentDigestSchema: compiled.contentDigestSchema } : {}),
  };

  const artifactId = input.buildArtifactId?.trim() || `ba.ont.${randomUUID()}`;
  const rows = await pool.query(
    `INSERT INTO build_artifact
       (id, role_package_id, runtime_type, runtime_version, compiler_version, profile_bundle_refs, dependency_manifest, content_digest)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8) RETURNING *`,
    [
      artifactId, input.rolePackageId, compiled.runtimeType, runtimeVersion, compilerVersion,
      JSON.stringify(compiled.profileBundleRefs),
      JSON.stringify({ patch: compiled.patch, ...dependencyManifest }),
      compiled.contentDigest,
    ],
  );
  return {
    artifact: rows.rows[0],
    dependencyManifest,
    compilerVersion,
    runtimeVersion,
    ontologyCount: closure.ontologies.length,
    toolCount: closure.toolDependencies.length,
    toolRefs: closure.toolRefs,
  };
}

// ==================== 5. ReleaseManifest：ONTOLOGY Entry（ARTIFACT） ====================

function isOntologyEntry(entry: any): boolean {
  return entry && entry.type === ONTOLOGY_ENTRY_TYPE;
}

export async function collectOntologyManifestEntries(
  db: Db,
  rolePackage: any,
  tenantId: string,
): Promise<any[]> {
  const assets = rolePackage?.assets && typeof rolePackage.assets === 'object' ? rolePackage.assets as Record<string, any> : {};
  const declared = Array.isArray(assets[ONTOLOGY_ROLE_PACKAGE_USAGE_TYPE]) ? assets[ONTOLOGY_ROLE_PACKAGE_USAGE_TYPE] : [];
  const entries: any[] = [];
  for (const reference of declared) {
    // 编译 JSON / 文件路径 / artifact id 本身不能成为 Release 条目。
    rejectCompiledFileAsRelease(reference);
    // 精确版本但尚未 PUBLISHED：在组包门禁的 409 之前拒绝，不落 Release。
    const declaredVersionId = typeof reference === 'string'
      ? reference.trim()
      : String(reference?.versionId ?? reference?.assetVersionId ?? '').trim();
    if (isExactOntologyAssetVersionId(declaredVersionId)) {
      const preview = (await db.query(
        `SELECT av.lifecycle_state
           FROM asset_version av
           JOIN asset_definition ad ON ad.id = av.asset_id
          WHERE av.id = $1 AND ad.tenant_id = $2`,
        [declaredVersionId, tenantId],
      )).rows[0];
      if (preview && String(preview.lifecycle_state ?? '') !== 'PUBLISHED') {
        throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.MANIFEST_ENTRY_INVALID, `${declaredVersionId} must be a published ontology version before it can enter a consumable Release`, {
          assetVersionId: declaredVersionId,
          lifecycleState: preview.lifecycle_state ?? null,
        });
      }
    }
    const ontology = await loadOntologyVersionForPackage(db, reference, tenantId);
    const binding = bindOntologyReleaseEntry({
      assetId: ontology.assetId,
      assetVersionId: ontology.versionId,
      version: ontology.version,
      digest: ontology.compiledDigest,
      lifecycleState: ontology.lifecycleState,
    });
    const spec = (await db.query('SELECT * FROM ontology_spec WHERE asset_version_id=$1', [binding.assetVersionId])).rows[0];
    if (!spec) {
      throw assetError(422, ONTOLOGY_DELIVERY_ERROR_CODES.BUILD_DEPENDENCY_UNRESOLVED, `${binding.assetVersionId} has no ontology_spec`, { versionId: binding.assetVersionId });
    }
    const compiled = spec.compiled_json as OntologyCompiledDocument;
    const counts = (compiled.counts ?? {}) as any;
    const artifact = (await db.query(
      "SELECT size_bytes FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED' AND digest=$2",
      [binding.assetVersionId, binding.digest],
    )).rows[0];
    // 条目只带版本与 Digest。compiled_json 留在类型快照里，不进入 Release。
    entries.push({
      type: ONTOLOGY_ENTRY_TYPE,
      ref: binding.assetId,
      assetVersionId: binding.assetVersionId,
      version: binding.version,
      digest: binding.digest,
      delivery: ONTOLOGY_ENTRY_DELIVERY,
      mandatory: true,
      metadata: {
        schemaVersion: ontology.schemaVersion,
        compilerVersion: String(spec.compiler_version),
        domain: (compiled.domain as any)?.id ?? null,
        sourceDigest: ontology.sourceDigest,
        contentDigest: binding.digest,
        objectCount: Number(counts.objects ?? 0),
        propertyCount: Number(counts.properties ?? 0),
        relationCount: Number(counts.relations ?? 0),
        actionCount: Number(counts.actions ?? 0),
        ruleCount: Number(counts.rules ?? 0),
        toolRefs: ontology.toolRefs,
        mediaType: ONTOLOGY_ARTIFACT_MEDIA_TYPE,
        size: artifact ? Number(artifact.size_bytes) : null,
        descriptorVersion: 'eaagp.ontology-spec/v1',
      },
    });
  }
  return entries;
}

export interface IssueOntologyReleaseManifestInput {
  releaseId: string;
  createdBy: string | null;
  manifestId?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * 在既有 `issueReleaseManifest` 之上追加 ONTOLOGY Entry（ARTIFACT）。
 *
 * 偏差（已登记 docs/contracts/phase2-ontology-artifact-delivery.md §8）：
 *   `collectManifestEntries`/`USAGE_TYPE_TO_ENTRY` 位于 `asset-production.ts`，该文件当前含他人未提交改动
 *   （禁止把他人改动一并提交）。因此本卡以 additive 方式：先调用既有签发（复用全部门禁/签名/幂等），
 *   再在同一 DB 事务内把 ONTOLOGY Entry 追加进 body、复算 contentDigest 并重签，旧 ACTIVE 置 SUPERSEDED。
 *   `asset-production.ts` 可改后，应改为 `collectManifestEntries` 原生分支，删除本包装。
 */
export async function issueOntologyAwareReleaseManifest(pool: Pool, input: IssueOntologyReleaseManifestInput): Promise<Record<string, any>> {
  const env = input.env ?? process.env;
  const { rolePackage, tenantId } = await (async () => {
    const release = (await pool.query('SELECT * FROM package_release WHERE id=$1', [input.releaseId])).rows[0];
    if (!release) throw assetError(404, 'RELEASE_NOT_FOUND', `release ${input.releaseId} not found`);
    const artifact = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', [release.artifact_id])).rows[0];
    if (!artifact) throw assetError(422, 'MF_ARTIFACT_UNRESOLVED', `artifact ${release.artifact_id} missing`);
    const rp = (await pool.query('SELECT * FROM role_package WHERE id=$1', [artifact.role_package_id])).rows[0];
    if (!rp) throw assetError(422, 'MF_ROLE_PACKAGE_UNRESOLVED', `role package ${artifact.role_package_id} missing`);
    const rd = (await pool.query('SELECT tenant_id FROM role_definition WHERE id=$1', [rp.role_id])).rows[0];
    return { rolePackage: rp, tenantId: String(rd?.tenant_id ?? 'default') };
  })();

  // 幂等：当前 ACTIVE Manifest 已含 ONTOLOGY 且 digest/签名自洽 → 原样返回。
  const active = await getActiveReleaseManifest(pool, input.releaseId);
  if (active?.manifest && Array.isArray(active.manifest.entries) && active.manifest.entries.some(isOntologyEntry)) {
    const config = loadReleaseSigningConfig(env);
    try {
      const verified = verifyReleaseManifest(active.manifest, [{ keyId: config.keyId, publicKey: config.publicKey }]);
      if (verified.digestBound && verified.signatureValid) {
        return { ...active, ontologyEntries: active.manifest.entries.filter(isOntologyEntry), unchanged: true };
      }
    } catch {
      // 验签失败则走重新签发（fail-closed，不返回不可信 Manifest）。
    }
  }

  // 基础 Manifest 是追加 ONTOLOGY 之前的中间签发；用派生 id 避免与最终 Manifest 主键冲突。
  // base + 追加 + 旧行 SUPERSEDED 全部在同一 DB 事务内完成（失败不会留下半程 ACTIVE Manifest）。
  const augmentedManifestId = input.manifestId ?? `rmf.${randomUUID()}`;
  const outcome = await withTransaction(pool, async (client) => {
    // 传无 connect 的 runner：既有 issueReleaseManifest 在 `db.connect` 存在时会自行开事务，
    // 这里必须复用外层事务，不能二次 BEGIN。
    const runner: Db = { query: (text: string, values?: unknown[]) => client.query(text, values) as any };
    const base = await issueReleaseManifest(runner, {
      releaseId: input.releaseId,
      createdBy: input.createdBy,
      manifestId: input.manifestId ? `${input.manifestId}.base` : undefined,
      env,
    });
    const baseManifest = base?.manifest;
    if (!baseManifest || (baseManifest.schemaVersion !== RELEASE_MANIFEST_SCHEMA_VERSION && baseManifest.schemaVersion !== RELEASE_MANIFEST_SCHEMA_VERSION_V2)) {
      throw assetError(422, 'MF_UNSUPPORTED_VERSION', `unsupported ReleaseManifest schemaVersion ${String(baseManifest?.schemaVersion)}`);
    }
    const ontologyEntries = await collectOntologyManifestEntries(client, rolePackage, tenantId);
    if (!ontologyEntries.length) return { base, ontologyEntries, augmented: null as null | Record<string, any>, contentDigest: null as string | null, supersededId: null as string | null };
    // 已含 ONTOLOGY（并发/重放）→ 不重复追加。
    const existingOntology = (baseManifest.entries ?? []).filter(isOntologyEntry);
    const entries = existingOntology.length
      ? baseManifest.entries
      : [...baseManifest.entries, ...ontologyEntries];

    const { contentDigest: _omitDigest, signature: _omitSignature, ...baseBody } = baseManifest;
    const body: Record<string, any> = { ...baseBody, entries };
    const contentDigest = computeManifestContentDigest(body);
    const signedAt = new Date().toISOString();
    const signature = signManifestBody(contentDigest, env, { schemaVersion: baseManifest.schemaVersion, signedAt });
    const augmented: Record<string, any> = { ...body, contentDigest, signature };
    if (Buffer.byteLength(JSON.stringify(augmented), 'utf8') > 256 * 1024) {
      throw assetError(422, 'MF_TOO_LARGE', 'serialized ReleaseManifest exceeds 256 KiB');
    }
    const supersededId = baseManifest.releaseManifestId;
    await client.query(
      "UPDATE release_manifest SET status='SUPERSEDED', superseded_by=$2 WHERE id=$1 AND status='ACTIVE'",
      [supersededId, augmentedManifestId],
    );
    await client.query(
      `INSERT INTO release_manifest
         (id, schema_version, tenant_id, release_id, role_id, role_package_id, role_package_digest, release_content_digest,
          artifact_id, compiler_version, runtime_requirements, entries, evaluation_run_id, evaluation_digest,
          content_digest, manifest, signature, signing_key_id, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15,$16::jsonb,$17::jsonb,$18,'ACTIVE',$19)`,
      [
        augmentedManifestId, baseManifest.schemaVersion, tenantId, input.releaseId, rolePackage.role_id, rolePackage.id,
        rolePackage.content_digest, baseManifest.releaseContentDigest, baseManifest.artifactId,
        baseManifest.compilerVersion ?? null, JSON.stringify(baseManifest.runtimeRequirements ?? {}),
        JSON.stringify(entries), baseManifest.evaluationRunId ?? null, baseManifest.evaluationDigest ?? null,
        contentDigest, JSON.stringify(augmented), JSON.stringify(signature), (signature as any).keyId, input.createdBy,
      ],
    );
    return { base, ontologyEntries, augmented, contentDigest, supersededId };
  });

  if (!outcome.augmented) return { ...outcome.base, ontologyEntries: [] };
  return {
    manifest: outcome.augmented,
    contentDigest: outcome.contentDigest,
    status: 'ACTIVE',
    supersededBy: null,
    supersededManifestId: outcome.supersededId,
    createdAt: outcome.augmented.createdAt,
    createdBy: input.createdBy,
    ontologyEntries: outcome.ontologyEntries,
    unchanged: false,
  };
}

// ==================== 6. 路由（additive，P0-4） ====================

export function registerOntologyDelivery(app: FastifyInstance, pool: Pool): void {
  const handle = (work: (req: any) => Promise<unknown>) => assetRouteHandler(pool, (req) => work(req));

  // P0-4 freeze adapter：YAML source（或已保存草稿）→ 编译 → 不可变 AssetVersion + spec + artifact + 事件/审计。
  app.post('/api/v1/assets/:assetId/ontology-versions', handle(async (req) => {
    const assetId = String((req.params as any).assetId);
    const body = (req.body ?? {}) as Record<string, any>;
    const access = await requireAssetPermission(pool, req, {
      assetId,
      level: 'EDIT',
      action: 'ast.version.freeze',
      resourceType: 'asset_definition',
      resourceId: assetId,
    });
    const actor = actorOf(req);
    return freezeOntologyVersion(pool, {
      assetId,
      version: String(body.version ?? ''),
      assetVersionId: isNonEmptyString(body.assetVersionId) ? body.assetVersionId.trim() : undefined,
      source: typeof body.source === 'string' ? body.source : undefined,
      draftId: isNonEmptyString(body.draftId) ? body.draftId.trim() : undefined,
      dependencies: body.dependencies ?? body.dependencySnapshot ?? undefined,
      tenantId: access.tenantId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      reason: isNonEmptyString(body.reason) ? body.reason.trim().slice(0, 500) : null,
      sourceRef: isNonEmptyString(body.sourceRef) ? body.sourceRef.trim() : null,
      toolRefAllowlist: Array.isArray(body.toolRefAllowlist) ? body.toolRefAllowlist.filter(isNonEmptyString) : undefined,
    });
  }));

  // Ontology 技术评估门（content_digest = compiledDigest；与既有 runAssetEvaluation 口径不同）。
  app.post('/api/v1/ontology-versions/:versionId/evaluate', handle(async (req) => {
    const versionId = String((req.params as any).versionId);
    const row = (await pool.query(
      `SELECT av.asset_id, ad.tenant_id AS definition_tenant_id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
      [versionId],
    )).rows[0];
    if (!row) throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    const access = await requireAssetPermission(pool, req, {
      assetId: row.asset_id,
      versionId,
      level: 'EDIT',
      action: 'ast.version.evaluate',
      resourceType: 'asset_version',
      resourceId: versionId,
    });
    const body = (req.body ?? {}) as Record<string, any>;
    const actor = actorOf(req);
    return evaluateOntologyVersion(pool, {
      versionId,
      tenantId: access.tenantId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      datasetVersion: isNonEmptyString(body.datasetVersion) ? body.datasetVersion.trim() : undefined,
      gateVersion: isNonEmptyString(body.gateVersion) ? body.gateVersion.trim() : undefined,
      reason: isNonEmptyString(body.reason) ? body.reason.trim().slice(0, 500) : null,
    });
  }));

  // 读取类型快照（compiled JSON + descriptor；给 P0-5/P0-6 与审计取证用）。
  app.get('/api/v1/ontology-versions/:versionId/ontology-spec', handle(async (req) => {
    const versionId = String((req.params as any).versionId);
    const row = (await pool.query(
      `SELECT av.asset_id, ad.tenant_id AS definition_tenant_id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
      [versionId],
    )).rows[0];
    if (!row) throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    await requireAssetPermission(pool, req, {
      assetId: row.asset_id,
      versionId,
      level: 'VIEW',
      action: 'ast.version.read',
      resourceType: 'asset_version',
      resourceId: versionId,
    });
    const spec = (await pool.query('SELECT * FROM ontology_spec WHERE asset_version_id=$1', [versionId])).rows[0];
    if (!spec) throw assetError(404, ONTOLOGY_ERROR_CODES.COMPILED_NOT_FOUND, `ontology version ${versionId} has no ontology_spec`);
    return {
      assetVersionId: spec.asset_version_id,
      schemaVersion: spec.schema_version,
      compilerVersion: spec.compiler_version,
      sourceDigest: spec.source_digest,
      compiledDigest: spec.compiled_digest,
      contentDigest: spec.content_digest,
      mediaType: spec.media_type,
      counts: spec.counts,
      toolRefs: spec.tool_refs,
      dependencyClosure: spec.dependency_closure,
      descriptor: spec.descriptor,
      compiled: spec.compiled_json,
      bytesDigest: sha256Hex(Buffer.from(canonicalJson(spec.compiled_json), 'utf8')),
    };
  }));

  // RolePackage：ontologies（精确版本）+ Tool 精确版本绑定，写入即固定 compiledDigest。
  app.post('/api/v1/role-packages/:rolePackageId/ontology-bindings', handle(async (req) => {
    const rolePackageId = String((req.params as any).rolePackageId);
    const { rolePackage, tenantId } = await loadRolePackageContext(pool, rolePackageId);
    requireTenantAccess(req, tenantId);
    const body = (req.body ?? {}) as Record<string, any>;
    const actor = actorOf(req);
    return bindOntologyRolePackageAssets(pool, {
      rolePackageId,
      tenantId,
      ontologies: Array.isArray(body.ontologies) ? body.ontologies : [],
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
    });
  }));

  // BuildArtifact：dependency_manifest 固定 ontology + tool 的 version/digest/executionMode。
  app.post('/api/v1/role-packages/:rolePackageId/ontology-build-artifacts', handle(async (req) => {
    const rolePackageId = String((req.params as any).rolePackageId);
    const { tenantId } = await loadRolePackageContext(pool, rolePackageId);
    requireTenantAccess(req, tenantId);
    const body = (req.body ?? {}) as Record<string, any>;
    const actor = actorOf(req);
    return createOntologyBuildArtifact(pool, {
      rolePackageId,
      tenantId,
      buildArtifactId: isNonEmptyString(body.id) ? body.id.trim() : undefined,
      compilerVersion: isNonEmptyString(body.compilerVersion) ? body.compilerVersion.trim() : undefined,
      runtimeVersion: isNonEmptyString(body.runtimeVersion) ? body.runtimeVersion.trim() : undefined,
      actorId: actor.actorId,
    });
  }));

  // ReleaseManifest：既有签发 + ONTOLOGY Entry（ARTIFACT）。
  app.post('/api/v1/releases/:releaseId/ontology-release-manifests', handle(async (req) => {
    const releaseId = String((req.params as any).releaseId);
    const release = (await pool.query('SELECT id FROM package_release WHERE id=$1', [releaseId])).rows[0];
    if (!release) throw assetError(404, 'RELEASE_NOT_FOUND', `release ${releaseId} not found`);
    const rd = (await pool.query(
      'SELECT rd.tenant_id FROM role_definition rd JOIN role_package rp ON rp.role_id=rd.id JOIN build_artifact ba ON ba.role_package_id=rp.id JOIN package_release pr ON pr.artifact_id=ba.id WHERE pr.id=$1',
      [releaseId],
    )).rows[0];
    const createdBy = requireReleaseManagementAccess(req, String(rd?.tenant_id ?? 'default'));
    const body = (req.body ?? {}) as Record<string, any>;
    return issueOntologyAwareReleaseManifest(pool, {
      releaseId,
      createdBy,
      manifestId: isNonEmptyString(body.manifestId) ? body.manifestId.trim() : undefined,
    });
  }));

  // loadReport 的 ONTOLOGY 装载事实（治理面只读；节点上报由 P0-5 的 Ready 证据路径接入）。
  app.get('/api/v1/sessions/:sessionId/ontology-loads', handle(async (req) => {
    const sessionId = String((req.params as any).sessionId);
    const session = (await pool.query('SELECT tenant_id, resource_tenant_id FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
    if (!session || session.tenant_id !== session.resource_tenant_id) throw assetError(404, 'SESSION_NOT_FOUND', 'session not found');
    requireTenantAccess(req, String(session.tenant_id));
    const query = (req.query ?? {}) as Record<string, any>;
    return {
      sessionId,
      items: await listOntologyLoads(pool, {
        tenantId: String(session.tenant_id),
        sessionId,
        sessionManifestDigest: isNonEmptyString(query.sessionManifestDigest) ? query.sessionManifestDigest.trim() : null,
        limit: Number(query.limit ?? 50),
      }),
    };
  }));
}

export type { OntologyCompiledDocument, OntologyDependencySnapshot };
