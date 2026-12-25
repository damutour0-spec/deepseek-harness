import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';
import {
  BUILD_CONTENT_DIGEST_SCHEMA_V2,
  BUILD_CONTENT_DIGEST_SCHEMA_V3,
  assertArtifactOntologyProjection,
  compileDshPackage,
  digestContent,
  loadDshKnowledgeBindings,
  loadDshToolBindings,
} from './compiler.js';
import { freezeSkillBundle, skillContentPayloadFromSchema, buildSkillBundle, stageVerifiedSkillBundle, SKILL_REGRESSION_FIXTURE_KIND, type VerifiedSkillBundle } from './skill-studio.js';
import { keyIdForPublicKey, loadReleaseSigningConfig } from './release-signing.js';
import { nowId } from './studio-helpers.js';
import { ASSET_ACTIONS, assetError } from './assets/identity.js';
import {
  assertRelatedVersionsInTenant,
  authorizeSubresource, isAssetAuthDisabled, principalTenantIds, relatedVersionIdsFrom,
} from './assets/subresource-boundary.js';
import {
  assertReleaseManifestAction, authorizeReleaseManifest,
} from './assets/release-manifest-authz.js';
import { materializeVariant } from './variants/materialization-service.js';
import {
  collectKnowledgeContextManifestEntries,
  entryTypeForUsageType,
} from './delivery/knowledge-context-entry.js';
import { SCHEMA_SEED_CODE, collectSchemaReleaseManifestEntries } from './schemas/schema-release-closure.js';
import { protectedColumnsForToolSchema } from './tools/tool-lifecycle.js';
import { assertNoHardCycleInDependencyClosure, recordAssetEvaluationFacts, recordFrozenAssetVersionFacts } from './asset-lifecycle.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>; connect?: () => Promise<{ query: Db['query']; release?: () => void }> };
type DependencyInput = { versionId: string; relationType?: string; sourcePath?: string; required?: boolean; reviewStatus?: string };
type VersionContent = { schema: unknown; deps: DependencyInput[]; acl: Record<string, unknown>; source?: Record<string, unknown> };

function fail(reply: any, status: number, code: string, message: string, decisionId?: string, details?: Record<string, unknown>) {
  const error: Record<string, unknown> = { code, message };
  if (decisionId) error.decisionId = decisionId;
  if (details) error.details = details;
  return reply.code(status).send({ error });
}
function actor(req: any, body?: any) {
  return process.env.AUTH_DISABLED === 'true' ? (body?.createdBy ?? 'dev') : req.auth?.userId;
}
/** 新写入的 version 文本。已存非 semver 不走这条。 */
export const NEW_VERSION_SEMVER = /^\d+\.\d+\.\d+$/;

/**
 * 读路径：canonical `assetId@version`、已存非 semver 文本、以及旧 `av_` 主键都可读。
 * `latest` / `stable` 不是精确版本。新写入不使用本函数放行 `av_`。
 */
export function exactVersionId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const id = value.trim();
  if (!id || /^(latest|stable)$/i.test(id)) return false;
  if (/^av_/.test(id) && !id.includes('@')) return true;
  if (!id.includes('@')) return false;
  return !/^(latest|stable)$/i.test(id.split('@').at(-1) ?? '');
}

function integerOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

/** `asset_definition.status` 小写存储 → API canonical。draft 等其他存储值不升成 ACTIVE。 */
export function definitionStatusToApi(stored: unknown): 'ACTIVE' | 'DEPRECATED' | null {
  const value = typeof stored === 'string' ? stored.trim().toLowerCase() : '';
  if (value === 'active') return 'ACTIVE';
  if (value === 'deprecated') return 'DEPRECATED';
  return null;
}

/** API canonical → `asset_definition.status` 小写。不把版本表改成小写。 */
export function apiStatusToDefinition(api: unknown): 'active' | 'deprecated' | null {
  if (typeof api !== 'string') return null;
  const value = api.trim().toUpperCase();
  if (value === 'ACTIVE') return 'active';
  if (value === 'DEPRECATED') return 'deprecated';
  return null;
}

/** `asset_version.status` 保持大写比较。 */
export function versionStatusToApi(stored: unknown): 'ACTIVE' | 'DEPRECATED' {
  return typeof stored === 'string' && stored.trim().toUpperCase() === 'DEPRECATED' ? 'DEPRECATED' : 'ACTIVE';
}
function normalizeDependencies(input: unknown): DependencyInput[] {
  if (!Array.isArray(input)) return [];
  return input.map((item) => typeof item === 'string' ? { versionId: item } : item as DependencyInput);
}
function secretFindings(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => secretFindings(item, `${path}[${index}]`));
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string' && /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(value)) return [path];
    return [];
  }
  return Object.entries(value).flatMap(([key, item]) => {
    const next = `${path}.${key}`;
    if (/(?:password|api[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key)/i.test(key)
      && !/secretRef/i.test(key) && typeof item === 'string' && item.trim()) return [next];
    return secretFindings(item, next);
  });
}
async function wouldCycle(db: Db, source: string, target: string) {
  const { rows } = await db.query('SELECT source_version_id, target_version_id FROM asset_dependencies');
  const adjacency = new Map<string, string[]>();
  for (const edge of rows) adjacency.set(edge.target_version_id, [...(adjacency.get(edge.target_version_id) ?? []), edge.source_version_id]);
  const pending = [target];
  const visited = new Set<string>();
  while (pending.length) {
    const current = pending.pop()!;
    if (current === source) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    pending.push(...(adjacency.get(current) ?? []));
  }
  return false;
}

/** 冻结 INSERT 时一次写完的版本内容列。未给出的列保持空，不在 INSERT 之后补 UPDATE。 */
export type FreezeProtectedColumns = {
  contentDigest?: string;
  compiledDigest?: string | null;
  sourceDigest?: string | null;
  assetTypeCode?: string | null;
  typeSchemaVersion?: string | null;
  /** 投影列。Tool 冻结在同一条 INSERT 里写成 FROZEN，避免响应之后再改版本行。 */
  lifecycleState?: string | null;
};

function storedKind(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/** Tool / MCP Server 才按内容 schemaVersion 填受保护列。判断与原先一致：canonical 或 kind 为 tool。 */
function isToolCanonicalAsset(asset: { kind?: unknown; canonical_kind?: unknown } | null | undefined): boolean {
  return storedKind(asset?.canonical_kind) === 'tool' || storedKind(asset?.kind) === 'tool';
}

const SKILL_SEED_CODE = 'skill';

/** Schema 从 `asset_type` 种子投影。Tool 优先，Skill 走自己的种子函数，Knowledge / Context / Ontology 不进入。 */
function isSchemaCanonicalAsset(asset: { kind?: unknown; canonical_kind?: unknown } | null | undefined): boolean {
  if (isToolCanonicalAsset(asset)) return false;
  return storedKind(asset?.canonical_kind) === 'schema' || storedKind(asset?.kind) === 'schema';
}

/** Skill 从 `asset_type.code=skill` 投影。Tool 与 Schema 保持各自的路径。 */
function isSkillCanonicalAsset(asset: { kind?: unknown; canonical_kind?: unknown } | null | undefined): boolean {
  if (isToolCanonicalAsset(asset) || isSchemaCanonicalAsset(asset)) return false;
  return storedKind(asset?.canonical_kind) === SKILL_SEED_CODE || storedKind(asset?.kind) === SKILL_SEED_CODE;
}

/**
 * Schema 冻结列来自 `asset_type.code=schema` 的种子行，不来自正文 schemaVersion。
 * 缺种子时拒绝冻结，不把空类型列写成已投影。其它类型返回 null，调用方保持原样。
 */
async function protectedColumnsForSchemaSeed(db: Db, asset: { kind?: unknown; canonical_kind?: unknown } | null | undefined): Promise<FreezeProtectedColumns | null> {
  if (!isSchemaCanonicalAsset(asset)) return null;
  const row = (await db.query(
    `SELECT code, schema_version FROM asset_type WHERE code = $1 AND status = 'active'`,
    [SCHEMA_SEED_CODE],
  )).rows[0];
  if (!row?.code || !row?.schema_version) {
    throw {
      status: 409,
      code: 'SCHEMA_SEED_MISSING',
      message: `asset_type seed code=${SCHEMA_SEED_CODE} is required before a schema version can be frozen`,
    };
  }
  return {
    assetTypeCode: String(row.code),
    typeSchemaVersion: String(row.schema_version),
    lifecycleState: 'FROZEN',
  };
}

/**
 * Skill 冻结列来自 `asset_type.code=skill` 的种子行，不把 schemaVersion 写死在代码里。
 * 缺种子时拒绝冻结，不把空类型列写成已投影。Schema / Tool / 其它类型返回 null。
 */
async function protectedColumnsForSkillSeed(db: Db, asset: { kind?: unknown; canonical_kind?: unknown } | null | undefined): Promise<FreezeProtectedColumns | null> {
  if (!isSkillCanonicalAsset(asset)) return null;
  const row = (await db.query(
    `SELECT code, schema_version FROM asset_type WHERE code = $1 AND status = 'active'`,
    [SKILL_SEED_CODE],
  )).rows[0];
  if (!row?.code || !row?.schema_version) {
    throw {
      status: 409,
      code: 'SKILL_SEED_MISSING',
      message: `asset_type seed code=${SKILL_SEED_CODE} is required before a skill version can be frozen`,
    };
  }
  return {
    assetTypeCode: String(row.code),
    typeSchemaVersion: String(row.schema_version),
    lifecycleState: 'FROZEN',
  };
}

function resolveProtectedColumns(asset: { kind?: unknown; canonical_kind?: unknown } | null | undefined, schema: unknown, explicit?: FreezeProtectedColumns): FreezeProtectedColumns {
  const detected = isToolCanonicalAsset(asset) ? protectedColumnsForToolSchema(schema) : null;
  if (!detected && !explicit) return {};
  return { ...(detected ?? {}), ...(explicit ?? {}) };
}

export async function freezeAssetVersion(db: Db, input: { assetId: string; version: string; content: VersionContent; createdBy: string | null; draftId?: string; draftRevision?: number; variantId?: string; variantRevision?: number; protectedColumns?: FreezeProtectedColumns; verifiedSkillBundle?: VerifiedSkillBundle }) {
  const definition = await db.query('SELECT * FROM asset_definition WHERE id=$1', [input.assetId]);
  const asset = definition.rows[0];
  if (!asset) throw { status: 404, code: 'ASSET_NOT_FOUND', message: 'asset not found' };
  if (definitionStatusToApi(asset.status) === 'DEPRECATED') throw { status: 409, code: 'ASSET_DEPRECATED', message: 'deprecated assets cannot create new versions' };
  const version = typeof input.version === 'string' ? input.version.trim() : '';
  if (!version || /^(latest|stable)$/i.test(version)) throw { status: 400, code: 'IMMUTABLE_VERSION_REQUIRED', message: 'an explicit immutable version is required' };
  if (!NEW_VERSION_SEMVER.test(version)) throw { status: 400, code: 'VERSION_NOT_SEMVER', message: 'new versions must match ^\\d+\\.\\d+\\.\\d+$' };
  if (typeof input.assetId !== 'string' || /^av_/.test(input.assetId)) {
    throw { status: 400, code: 'LEGACY_VERSION_ID', message: 'new version ids must be ${assetId}@${version}; av_ is not accepted for new writes' };
  }
  if (asset.kind === 'schema' && (!input.content.schema || typeof input.content.schema !== 'object')) throw { status: 422, code: 'SCHEMA_CONTENT_REQUIRED', message: 'schema assets require a JSON object schema' };
  const secrets = secretFindings(input.content);
  if (secrets.length) throw { status: 422, code: 'SECRET_CONTENT_DETECTED', message: `plaintext secret-like content at ${secrets.join(', ')}; use secretRef` };
  const dependencies = normalizeDependencies(input.content.deps);
  for (const dependency of dependencies) {
    if (!exactVersionId(dependency.versionId)) throw { status: 422, code: 'EXACT_DEPENDENCY_VERSION_REQUIRED', message: 'dependencies must use exact AssetVersion IDs, not latest/stable' };
    const target = await db.query(`SELECT av.id, av.asset_id, av.status AS version_status, ad.tenant_id, ad.status FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`, [dependency.versionId]);
    if (!target.rows[0]) throw { status: 422, code: 'DEPENDENCY_VERSION_NOT_FOUND', message: `dependency ${dependency.versionId} not found` };
    if (target.rows[0].tenant_id !== asset.tenant_id) throw { status: 422, code: 'CROSS_TENANT_DEPENDENCY', message: 'cross-tenant dependencies require an explicit governed contract' };
    if (definitionStatusToApi(target.rows[0].status) === 'DEPRECATED') throw { status: 422, code: 'DEPENDENCY_DEPRECATED', message: `dependency ${dependency.versionId} is deprecated` };
    // EAAGP-001 S2 引用保护：新冻结不能引用已废弃的精确版本（历史版本仍可读取原 digest）。
    if (versionStatusToApi(target.rows[0].version_status) === 'DEPRECATED') throw { status: 422, code: 'DEPENDENCY_VERSION_DEPRECATED', message: `dependency ${dependency.versionId} is deprecated; new versions must reference its replacement` };
    if (await wouldCycle(db, `${input.assetId}@${version}`, dependency.versionId)) throw { status: 422, code: 'DEPENDENCY_CYCLE', message: `dependency cycle through ${dependency.versionId}` };
  }
  const versionId = `${input.assetId}@${version}`;
  if (/^av_/.test(versionId)) throw { status: 400, code: 'LEGACY_VERSION_ID', message: 'new version ids must be ${assetId}@${version}; av_ is not accepted for new writes' };
  const existingVersion = await db.query('SELECT id, content_digest FROM asset_version WHERE id=$1', [versionId]);
  if (existingVersion.rows[0]) {
    throw { status: 409, code: 'ASSET_VERSION_ALREADY_EXISTS', message: `asset version ${versionId} is already frozen` };
  }
  const digest = digestContent({ schema: input.content.schema ?? null, deps: dependencies, acl: input.content.acl ?? {}, source: input.content.source ?? {} });
  const schemaSeedColumns = await protectedColumnsForSchemaSeed(db, asset);
  const skillSeedColumns = schemaSeedColumns ? null : await protectedColumnsForSkillSeed(db, asset);
  const explicitColumns = { ...(schemaSeedColumns ?? {}), ...(skillSeedColumns ?? {}), ...(input.protectedColumns ?? {}) };
  const protectedColumns = resolveProtectedColumns(asset, input.content.schema, Object.keys(explicitColumns).length ? explicitColumns : undefined);
  const contentDigest = protectedColumns.contentDigest ?? digest;
  let inserted;
  try {
    inserted = await db.query(
      `INSERT INTO asset_version
         (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source, draft_id, source_variant_id, source_variant_revision,
          compiled_digest, source_digest, asset_type_code, type_schema_version, lifecycle_state, lifecycle_state_at, draft_revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'unevaluated',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
               CASE WHEN $17::text IS NULL THEN NULL ELSE now() END, $18)
       RETURNING *`,
      [
        versionId, input.assetId, version, contentDigest, input.content.schema ?? null, JSON.stringify(dependencies), input.content.acl ?? {}, input.createdBy, input.content.source ?? {}, input.draftId ?? null, input.variantId ?? null, input.variantRevision ?? null,
        protectedColumns.compiledDigest ?? null, protectedColumns.sourceDigest ?? null, protectedColumns.assetTypeCode ?? null, protectedColumns.typeSchemaVersion ?? null, protectedColumns.lifecycleState ?? null,
        integerOrNull(input.draftRevision),
      ],
    );
  } catch (error: any) {
    if (error?.code === '23505') {
      throw { status: 409, code: 'ASSET_VERSION_ALREADY_EXISTS', message: `asset version ${versionId} is already frozen` };
    }
    throw error;
  }
  for (const [index, dependency] of dependencies.entries()) {
    await db.query(
      `INSERT INTO asset_dependencies (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, source_path, required, review_status, dependency_digest, provenance, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [`dep.${digestContent([versionId, dependency.versionId, dependency.relationType ?? 'uses', dependency.sourcePath ?? '', index]).slice(7)}`, asset.tenant_id, versionId, dependency.versionId, dependency.relationType ?? 'uses', dependency.sourcePath ?? null, dependency.required ?? true, dependency.reviewStatus ?? 'confirmed', digestContent(dependency), { frozenFrom: versionId }, input.createdBy],
    );
  }
  // GAPA-R3-03：冻结落版入口的 hard 环兜底复查。版本行与依赖边刚在本事务内写入，这里立刻用
  // 同一事务的视图复查 hard 环闭包；有环抛 422，由调用方整笔回滚，不落版本/边，也不进入 skill 物化
  // 与 definition 指针更新。Studio 冻结、Variant 物化等不经过 recordFrozenAssetVersionFacts 的
  // 落版路径同样经过本函数，因此共享这一道兜底。
  await assertNoHardCycleInDependencyClosure(db, versionId);
  // AC-1：skill 的对象字节必须已在事务外暂存并回读。本事务只写入核对过的 object_uri。
  if (asset.kind === 'skill') {
    if (!input.verifiedSkillBundle) throw { status: 409, code: 'ARTIFACT_VERIFY_FAILED', message: 'skill bytes must be staged and verified before the freeze transaction' };
    await freezeSkillBundle(db, { assetVersionId: versionId, skill: skillContentPayloadFromSchema(input.content.schema), createdBy: input.createdBy, verified: input.verifiedSkillBundle });
  }
  await db.query('UPDATE asset_definition SET current_version=$2, updated_at=now() WHERE id=$1', [input.assetId, version]);
  if (protectedColumns.assetTypeCode) {
    await db.query(
      'UPDATE asset_definition SET asset_type_code=$2, updated_at=now() WHERE id=$1 AND (asset_type_code IS DISTINCT FROM $2)',
      [input.assetId, protectedColumns.assetTypeCode],
    );
  }
  return inserted.rows[0];
}

export async function runAssetEvaluation(pool: Pool, req: any, reply: any) {
  const body = req.body as any;
  if (!exactVersionId(body?.assetVersionId) || !body?.datasetVersion) return fail(reply, 400, 'ASSET_EVALUATION_FIELDS_REQUIRED', 'assetVersionId/datasetVersion are required');
  const client = await pool.connect();
  try {
    // GAPA-R3-01.TXN：评估行、eval_status、生命周期投影/事件、业务审计与 Outbox 同一事务提交。
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT av.*, ad.kind, ad.tenant_id, ad.status AS asset_status FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`, [body.assetVersionId]);
    const version = rows[0];
    if (!version) throw { status: 404, code: 'VERSION_NOT_FOUND', message: 'asset version not found' };
    if (!isAssetAuthDisabled()) {
      const asset = (await client.query('SELECT * FROM asset_definition WHERE id=$1', [version.asset_id])).rows[0];
      // 授权 Decision/拒绝审计保持独立连接，不随业务事务回滚；业务四类事实才进本事务。
      await authorizeSubresource(pool, req, {
        action: 'ast.evaluation.append',
        effect: 'write',
        resourceType: 'asset_evaluation',
        resourceId: version.id,
        routeTemplate: '/api/v1/asset-evaluation-runs',
        pdpResource: `asset-evaluation:${version.id}`,
        objectTenantId: version.tenant_id,
        assetId: version.asset_id,
        assetRow: asset,
        versionId: version.id,
        permissionLevel: 'MAINTAIN',
        notFoundCode: 'VERSION_NOT_FOUND',
        notFoundMessage: 'asset version not found',
      });
    }
    const expected = digestContent({ schema: version.schema, deps: version.deps ?? [], acl: version.acl ?? {}, source: version.source ?? {} });
    const dependencyRows = (await client.query('SELECT * FROM asset_dependencies WHERE source_version_id=$1', [version.id])).rows;
    const missing: string[] = [];
    for (const dependency of dependencyRows) {
      const target = await client.query('SELECT 1 FROM asset_version WHERE id=$1', [dependency.target_version_id]);
      if (!target.rows[0]) missing.push(dependency.target_version_id);
    }
    const studioValidation = version.source?.studioValidationRequired
      ? (await client.query(`SELECT id FROM studio_validation_runs WHERE draft_id=$1 AND content_digest=$2 AND status='passed' ORDER BY created_at DESC LIMIT 1`, [version.draft_id, version.content_digest])).rows[0]
      : { id: 'not-required' };
    // studio_test_runs 没有 content_digest 列，夹具输入/输出里也没有冻结摘要。
    // 因此不能把某次 passed 按内容摘要绑到这个版本。source_variant_revision 是 Variant 修订，不是草稿修订。
    // 这里只接受：冻结时写入的 asset_version.draft_revision、test_kind=skill-regression-fixture、status=passed。
    // 已披露限制：同一 draft_revision 上如果有人绕过修订号改草稿正文，旧的 passed 仍可能被当成当前夹具证据。
    const frozenDraftRevision = integerOrNull(version.draft_revision);
    const studioFixture = version.kind === 'skill' && version.source?.studioValidationRequired
      ? (frozenDraftRevision === null
        ? undefined
        : (await client.query(
          `SELECT id FROM studio_test_runs
           WHERE draft_id=$1 AND test_kind=$2 AND draft_revision=$3 AND status='passed'
           ORDER BY created_at DESC LIMIT 1`,
          [version.draft_id, SKILL_REGRESSION_FIXTURE_KIND, frozenDraftRevision],
        )).rows[0])
      : { id: 'not-required' };
    const checks = [
      { key: 'contentDigest', passed: expected === version.content_digest, evidence: expected },
      { key: 'plaintextSecretScan', passed: secretFindings({ schema: version.schema, deps: version.deps, acl: version.acl, source: version.source }).length === 0 },
      { key: 'dependencyClosure', passed: missing.length === 0, missing },
      { key: 'schemaContent', passed: version.kind !== 'schema' || Boolean(version.schema && typeof version.schema === 'object') },
      { key: 'studioSpecializedValidation', passed: Boolean(studioValidation), evidence: studioValidation?.id ?? 'missing' },
      { key: 'studioFixedRegression', passed: Boolean(studioFixture), evidence: studioFixture?.id ?? 'missing' },
      { key: 'sourceDeclared', passed: Boolean(version.source && Object.keys(version.source).length > 0), warning: true },
    ];
    const passed = checks.every((check) => check.passed || check.warning);
    const id = body.id ?? `aer.${Date.now()}`;
    const evaluation = await client.query(
      `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()) RETURNING *`,
      [id, version.tenant_id, version.id, version.content_digest, body.datasetVersion, body.gateVersion ?? 'asset-technical-gate-v1', passed ? 'passed' : 'failed', JSON.stringify(checks), actor(req, body)],
    );
    await projectAssetEvaluationStatus(client, { versionId: version.id, status: passed ? 'passed' : 'failed' });
    await recordAssetEvaluationFacts(client, req, evaluation.rows[0]);
    await client.query('COMMIT');
    return evaluation.rows[0];
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    return fail(reply, error?.status ?? 500, error?.code ?? 'INTERNAL', error?.message ?? 'error', error?.decisionId);
  } finally {
    client.release();
  }
}

/**
 * 评估结果投影：把评估状态写回既有兼容列 `asset_version.eval_status`。
 * 调用方负责事务边界（评估行、生命周期、审计、Outbox 与投影同事务）。
 * Context 发布等类型专用评估门复用此函数，避免在冻结/发布源码里内联 UPDATE asset_version。
 */
export async function projectAssetEvaluationStatus(
  db: Db,
  input: { versionId: string; status: 'passed' | 'failed'; contentDigest?: string | null },
): Promise<void> {
  if (input.contentDigest !== undefined) {
    await db.query(
      'UPDATE asset_version SET eval_status=$2 WHERE id=$1 AND content_digest=$3',
      [input.versionId, input.status, input.contentDigest],
    );
    return;
  }
  await db.query('UPDATE asset_version SET eval_status=$2 WHERE id=$1', [input.versionId, input.status]);
}

// ==================== E3-7 #2：结构化资产闭包 ====================

/** 岗位包声明的资产总数（skills/tools/contexts/knowledge 四个数组长度之和）。 */
export function declaredAssetTotal(assets: unknown): number {
  const record = assets && typeof assets === 'object' ? assets as Record<string, unknown> : {};
  return ['skills', 'tools', 'contexts', 'knowledge'].reduce((sum, key) => {
    const value = record[key];
    return sum + (Array.isArray(value) ? value.length : 0);
  }, 0);
}

export interface AssetClosureRef {
  assetVersionId: string;
  usageType?: string | null;
  assetId?: string | null;
  version?: string | null;
  contentDigest?: string | null;
  evalStatus?: string | null;
  evaluationId?: string | null;
}

/**
 * 构建结构化资产闭包（E3-7 #2）。
 *
 * 与旧实现的区别：不再只存 `{id, passed}`，而是固定
 * 「精确 assetVersionId + version + contentDigest + 资产评估 id」，
 * 并校验「声明数量 == 引用行数」，避免声明的资产没被真正引用却照样通过。
 *
 * 纯函数，便于单测；DB 读取在调用侧完成。
 */
export function buildAssetEvaluationClosure(input: {
  declaredTotal: number;
  artifactDigest: string;
  evaluatedAt: string;
  refs: AssetClosureRef[];
}): { closure: Record<string, any>; failures: string[] } {
  const failures: string[] = [];
  const assets = input.refs.map((ref) => {
    if (!ref.assetVersionId || !ref.version || !ref.contentDigest) failures.push('CLOSURE_ASSET_UNRESOLVED');
    if (ref.evalStatus !== 'passed' || !ref.evaluationId) failures.push('CLOSURE_ASSET_EVALUATION_MISSING');
    return {
      assetId: ref.assetId ?? null,
      assetVersionId: ref.assetVersionId,
      version: ref.version ?? null,
      contentDigest: ref.contentDigest ?? null,
      digest: ref.contentDigest ?? null,
      usageType: ref.usageType ?? null,
      evaluationId: ref.evaluationId ?? null,
      evaluationStatus: ref.evalStatus ?? null,
    };
  });
  if (input.refs.length !== input.declaredTotal) failures.push('CLOSURE_DECLARED_ASSETS_MISMATCH');
  const unique = [...new Set(failures)];
  const status = unique.length ? 'failed' : 'passed';
  return {
    closure: {
      key: 'assetEvaluationClosure',
      passed: unique.length === 0,
      status,
      evaluatedAt: input.evaluatedAt,
      artifactDigest: input.artifactDigest,
      declaredTotal: input.declaredTotal,
      referencedTotal: input.refs.length,
      assets,
      failures: unique,
    },
    failures: unique,
  };
}

export async function runArtifactEvaluation(pool: Pool, req: any, reply: any) {
  const body = req.body as any;
  if (!body?.artifactId || !body?.datasetVersion) return fail(reply, 400, 'ARTIFACT_EVALUATION_FIELDS_REQUIRED', 'artifactId/datasetVersion are required');
  const artifact = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', [body.artifactId])).rows[0];
  if (!artifact) return fail(reply, 404, 'ARTIFACT_NOT_FOUND', 'artifact not found');
  const rolePackage = (await pool.query('SELECT * FROM role_package WHERE id=$1', [artifact.role_package_id])).rows[0];
  if (!isAssetAuthDisabled()) {
    const role = rolePackage
      ? (await pool.query('SELECT tenant_id FROM role_definition WHERE id=$1', [rolePackage.role_id])).rows[0]
      : null;
    if (!role?.tenant_id) return fail(reply, 404, 'ARTIFACT_NOT_FOUND', 'artifact not found');
    await authorizeSubresource(pool, req, {
      action: 'rbr.evaluation.create',
      effect: 'write',
      resourceType: 'evaluation_run',
      resourceId: artifact.id,
      routeTemplate: '/api/v1/evaluation-runs',
      pdpResource: `release-evaluation:${artifact.id}`,
      objectTenantId: role.tenant_id,
      permissionLevel: 'MAINTAIN',
      notFoundCode: 'ARTIFACT_NOT_FOUND',
      notFoundMessage: 'artifact not found',
    });
  }
  const toolBindings = await loadDshToolBindings(pool, rolePackage.id);
  // P1-BA-KD / ADR-0024：只有 v2/v3 工件把 knowledge 复算进 digest。历史工件（无 marker）继续按 v1 复算，
  // 因此既有 knowledge+tool 工件仍 reproducibleBuild=true，不因新口径被判失败/改写。
  const digestSchema = artifact.dependency_manifest?.contentDigestSchema;
  const knowledgeDependencies = digestSchema === BUILD_CONTENT_DIGEST_SCHEMA_V2 || digestSchema === BUILD_CONTENT_DIGEST_SCHEMA_V3
    ? await loadDshKnowledgeBindings(pool, rolePackage.id)
    : [];
  // ADR-0024：只有 v3 工件把 ontology 投影复算进 digest；历史工件按旧口径复算，
  // 但其非空投影不得 Ready（见下方 ontologyProjectionBound 检查）。
  const ontologyDependencies = digestSchema === BUILD_CONTENT_DIGEST_SCHEMA_V3
    ? artifact.dependency_manifest?.ontologies
    : [];
  let ontologyProjection: { passed: boolean; evidence: string; error?: string };
  try {
    const bound = assertArtifactOntologyProjection(artifact);
    ontologyProjection = { passed: true, evidence: bound.map((item) => item.assetVersionId).join(',') || 'none' };
  } catch (error: any) {
    ontologyProjection = { passed: false, evidence: error?.code ?? 'invalid', error: error?.message ?? String(error) };
  }
  const compiled = compileDshPackage(rolePackage, artifact.compiler_version, artifact.runtime_version, toolBindings, knowledgeDependencies, ontologyDependencies);
  // E3-7 #2：结构化资产闭包。逐项固定精确版本/摘要/资产评估 id，并校验声明与引用一致。
  const closureRefs = (await pool.query(
    `SELECT rpa.asset_version_id, rpa.usage_type, av.asset_id, av.version, av.content_digest, av.eval_status,
            (SELECT aer.id FROM asset_evaluation_runs aer
              WHERE aer.asset_version_id = av.id AND aer.status = 'passed' AND aer.content_digest = av.content_digest
              ORDER BY aer.created_at DESC LIMIT 1) AS evaluation_id
       FROM role_package_assets rpa
       JOIN asset_version av ON av.id = rpa.asset_version_id
      WHERE rpa.role_package_id = $1
      ORDER BY rpa.asset_version_id`,
    [rolePackage.id],
  )).rows;
  const { closure } = buildAssetEvaluationClosure({
    declaredTotal: declaredAssetTotal(rolePackage.assets),
    artifactDigest: artifact.content_digest,
    evaluatedAt: new Date().toISOString(),
    refs: closureRefs.map((row: any) => ({
      assetVersionId: row.asset_version_id,
      usageType: row.usage_type,
      assetId: row.asset_id,
      version: row.version,
      contentDigest: row.content_digest,
      evalStatus: row.eval_status,
      evaluationId: row.evaluation_id,
    })),
  });
  const closureDigest = digestContent(closure);
  const checks = [
    { key: 'reproducibleBuild', passed: compiled.contentDigest === artifact.content_digest, evidence: compiled.contentDigest },
    { key: 'runtimePinned', passed: Boolean(artifact.runtime_version && artifact.compiler_version) },
    { key: 'dependencyManifest', passed: Boolean(artifact.dependency_manifest) },
    { key: 'ontologyProjectionBound', ...ontologyProjection },
    closure,
    { key: 'plaintextSecretScan', passed: secretFindings(artifact.dependency_manifest).length === 0 },
  ];
  const passed = checks.every((check) => check.passed);
  // AC-3：评估绑定 release —— 固定 release 的精确 content_digest（INV-02 版本固定，digest 不符即拒绝记录绑定）。
  let releaseBinding: { id: string; content_digest: string } | null = null;
  if (body.releaseId) {
    const release = (await pool.query('SELECT * FROM package_release WHERE id=$1', [body.releaseId])).rows[0];
    if (!release) return fail(reply, 404, 'RELEASE_NOT_FOUND', 'release not found');
    // P2-2：release 绑定评估同样按租户治理动作鉴权，防止跨租户写入绑定评估记录。
    const releaseTenant = (await pool.query('SELECT rd.tenant_id FROM role_definition rd JOIN role_package rp ON rp.role_id=rd.id WHERE rp.id=$1', [rolePackage.id])).rows[0];
    requireReleaseManagementAccess(req, releaseTenant?.tenant_id ?? 'default');
    if (release.artifact_id !== artifact.id) return fail(reply, 409, 'RELEASE_ARTIFACT_MISMATCH', `release ${release.id} points at artifact ${release.artifact_id}`);
    if (release.content_digest !== artifact.content_digest) return fail(reply, 409, 'RELEASE_DIGEST_MISMATCH', 'release digest differs from artifact digest; publish the release from this artifact before evaluating');
    releaseBinding = release;
  }
  // TC-P1-IMPL-RBR-03（002 S2）：评估创建时固定完整 evaluationBindingDigest（Artifact/Dataset/Gate/Runtime/Baseline），
  // 运行时间与结果不参与绑定；历史行没有该列时读取侧回算，不改写历史。
  const gateVersion = body.gateVersion ?? 'artifact-technical-gate-v1';
  const runtimeVersion = artifact.runtime_version ?? null;
  const baselineArtifactId = body.baselineArtifactId ?? null;
  const bindingDigest = computeEvaluationBindingDigest({ artifactId: artifact.id, contentDigest: artifact.content_digest, datasetVersion: body.datasetVersion, gateVersion, runtimeVersion, baselineArtifactId });
  // 产物评估必须写入岗位所属租户；有无 releaseId 都要解析，禁止回退 default。
  const roleTenant = (await pool.query('SELECT tenant_id FROM role_definition WHERE id=$1', [rolePackage.role_id])).rows[0];
  const tenantId = roleTenant?.tenant_id;
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    return fail(reply, 422, 'ROLE_TENANT_UNRESOLVED', `role ${rolePackage.role_id} has no tenant_id`);
  }
  const evaluation = (await pool.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, runtime_version, baseline_artifact_id, evaluation_binding_digest, status, checks, started_at, finished_at, release_id, release_content_digest, closure, closure_digest)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now(),now(),$12,$13,$14,$15) RETURNING *`,
    [body.id ?? `evr.${Date.now()}`, tenantId, artifact.id, artifact.content_digest, body.datasetVersion, gateVersion, runtimeVersion, baselineArtifactId, bindingDigest, passed ? 'passed' : 'failed', JSON.stringify(checks), releaseBinding?.id ?? null, releaseBinding?.content_digest ?? null, JSON.stringify(closure), closureDigest],
  )).rows[0];
  await pool.query('INSERT INTO gate_decisions (id, evaluation_run_id, decision, reasons) VALUES ($1,$2,$3,$4)', [`gate.${Date.now()}`, evaluation.id, passed ? 'passed' : 'failed', { checks }]);
  // 刚创建的评估按定义就是当前绑定的最新一条；applicability 为查询时结论，此处显式给出 CURRENT。
  return { ...evaluation, closureDigest, gateDecision: passed ? 'passed' : 'failed', applicability: 'CURRENT' as EvaluationApplicability, staleReasons: [] as string[] };
}

// ==================== TC-P1-IMPL-RBR-03：评估绑定 digest 与适用性（EAAGP-002 S2） ====================

export type EvaluationApplicability = 'CURRENT' | 'STALE' | 'UNRESOLVED';

export interface EvaluationBindingInput {
  artifactId?: string | null;
  contentDigest?: string | null;
  datasetVersion?: string | null;
  gateVersion?: string | null;
  runtimeVersion?: string | null;
  baselineArtifactId?: string | null;
}

// 002 architecture-design-package.md:187：evaluationBindingDigest 覆盖 Artifact/Dataset/InputSnapshot/Gate/Runtime/Baseline
// 的精确绑定，不覆盖执行时间和结果。canonical JSON 保证内存、DB JSONB 往返与节点复算一致。
export function computeEvaluationBindingDigest(input: EvaluationBindingInput): string {
  return digestContent({
    artifactId: input.artifactId ?? null,
    contentDigest: input.contentDigest ?? null,
    datasetVersion: input.datasetVersion ?? null,
    gateVersion: input.gateVersion ?? null,
    runtimeVersion: input.runtimeVersion ?? null,
    baselineArtifactId: input.baselineArtifactId ?? null,
  });
}

// 迁移前的历史行没有 evaluation_binding_digest：按存储字段回算，不改写历史；缺核心字段时返回 null（UNRESOLVED）。
export function evaluationBindingDigestForRun(run: any): string | null {
  if (!run) return null;
  if (typeof run.evaluation_binding_digest === 'string' && run.evaluation_binding_digest) return run.evaluation_binding_digest;
  if (!run.artifact_id || !run.content_digest) return null;
  return computeEvaluationBindingDigest({
    artifactId: run.artifact_id,
    contentDigest: run.content_digest,
    datasetVersion: run.dataset_version,
    gateVersion: run.gate_version,
    runtimeVersion: run.runtime_version,
    baselineArtifactId: run.baseline_artifact_id,
  });
}

function evaluationGatePassed(run: any): boolean {
  return run?.status === 'passed';
}

// applicability 是查询时计算的 CURRENT/STALE/UNRESOLVED，带结构化 staleReasons，不改写历史 Run。
// STALE 的三类原因：release 侧绑定不符（artifact/digest/release）、绑定输入变化（BINDING_CHANGED）、
// ARC-03 过渡期缺口（同绑定补跑失败 NEWER_FAILED_EVALUATION）。
export function evaluateEvaluationApplicability(
  run: any,
  release: { id: string; content_digest?: string | null; artifact_id?: string | null } | null,
  latest?: any | null,
): { applicability: EvaluationApplicability; staleReasons: string[] } {
  const staleReasons: string[] = [];
  const bindingDigest = evaluationBindingDigestForRun(run);
  if (!bindingDigest) return { applicability: 'UNRESOLVED', staleReasons: ['BINDING_INCOMPLETE'] };
  if (release) {
    if (release.artifact_id && run.artifact_id !== release.artifact_id) staleReasons.push('ARTIFACT_MISMATCH');
    if (run.content_digest !== release.content_digest) staleReasons.push('CONTENT_DIGEST_MISMATCH');
    if (run.release_id != null && run.release_id !== release.id) staleReasons.push('RELEASE_MISMATCH');
  }
  if (latest && latest.id !== run.id) {
    const latestDigest = evaluationBindingDigestForRun(latest);
    if (latestDigest !== bindingDigest) {
      // 任何绑定输入（dataset/gate/runtime/artifact）变化都让旧评估失效，但不改写历史 Run。
      staleReasons.push('BINDING_CHANGED');
    } else if (!evaluationGatePassed(latest)) {
      // ARC-03 过渡期缺口：审批后同绑定的补跑失败不再被静默忽略，恢复 fail-closed（签发被挡）。
      staleReasons.push('NEWER_FAILED_EVALUATION');
    }
  }
  return { applicability: staleReasons.length ? 'STALE' : 'CURRENT', staleReasons };
}

async function latestEvaluationForArtifact(db: Db, artifactId: string | null | undefined): Promise<any | null> {
  if (!artifactId) return null;
  const rows = (await db.query(
    'SELECT * FROM evaluation_runs WHERE artifact_id=$1 ORDER BY finished_at DESC NULLS LAST, created_at DESC NULLS LAST LIMIT 1',
    [artifactId],
  )).rows;
  return rows[0] ?? null;
}

export async function assertArtifactApprovedEvaluation(db: Db, artifactId: string, digest: string) {
  // pin 选择（RBR-03）：候选 = 精确 artifact+digest 且 gate 通过的评估；按最新优先，只固定 applicability=CURRENT 的一条。
  // 若同 artifact 更新的一条评估已改变绑定或同绑定补跑失败，旧评估一律 fail-closed，不再把过期证据固定进审批。
  const candidates = (await db.query(
    `SELECT er.* FROM evaluation_runs er
      WHERE er.artifact_id=$1 AND er.content_digest=$2 AND er.status='passed'
        AND EXISTS (SELECT 1 FROM gate_decisions gd WHERE gd.evaluation_run_id=er.id AND gd.decision='passed')
      ORDER BY er.finished_at DESC NULLS LAST, er.created_at DESC NULLS LAST`, [artifactId, digest],
  )).rows;
  if (!candidates.length) throw { status: 409, code: 'ARTIFACT_EVALUATION_REQUIRED', message: 'a passed technical evaluation and gate for this exact artifact digest is required before approval' };
  const latest = await latestEvaluationForArtifact(db, artifactId);
  for (const candidate of candidates) {
    if (evaluateEvaluationApplicability(candidate, null, latest).applicability === 'CURRENT') return candidate.id as string;
  }
  throw { status: 409, code: 'EVALUATION_STALE', message: `no CURRENT evaluation for artifact ${artifactId} at digest ${digest}: binding changed or a newer evaluation superseded it` };
}

async function graph(pool: Pool, req: any, reply: any) {
  const versionId = (req.query as any).versionId as string;
  if (!exactVersionId(versionId)) return fail(reply, 400, 'EXACT_VERSION_REQUIRED', 'exact versionId is required');
  if (!isAssetAuthDisabled()) {
    const root = (await pool.query(
      `SELECT av.id, av.asset_id, ad.tenant_id, ad.owner FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
      [versionId],
    )).rows[0];
    if (!root) return fail(reply, 404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [root.asset_id])).rows[0];
    await authorizeSubresource(pool, req, {
      action: ASSET_ACTIONS.dependencyReadGraph,
      effect: 'read',
      resourceType: 'asset_dependency',
      resourceId: versionId,
      routeTemplate: '/api/v1/asset-dependencies',
      pdpResource: `asset-dependency:${versionId}`,
      objectTenantId: root.tenant_id,
      assetId: root.asset_id,
      assetRow: asset,
      versionId,
      permissionLevel: 'VIEW',
      notFoundCode: 'ASSET_VERSION_NOT_FOUND',
      notFoundMessage: 'asset version not found',
    });
  }
  const depth = Math.min(Math.max(Number((req.query as any).depth ?? 1), 1), 6);
  const direction = (req.query as any).direction ?? 'both';
  const allEdges = (await pool.query('SELECT * FROM asset_dependencies ORDER BY created_at LIMIT 5000')).rows;
  const ids = new Set([versionId]);
  let frontier = [versionId];
  for (let level = 0; level < depth; level++) {
    const next: string[] = [];
    for (const edge of allEdges) {
      if (direction !== 'upstream' && frontier.includes(edge.source_version_id) && !ids.has(edge.target_version_id)) { ids.add(edge.target_version_id); next.push(edge.target_version_id); }
      if (direction !== 'downstream' && frontier.includes(edge.target_version_id) && !ids.has(edge.source_version_id)) { ids.add(edge.source_version_id); next.push(edge.source_version_id); }
    }
    frontier = next;
  }
  const loaded = (await pool.query(`SELECT av.id, av.version, av.content_digest, av.eval_status, ad.id AS asset_id, ad.name, ad.kind, ad.owner, ad.status, ad.tenant_id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=ANY($1)`, [[...ids]])).rows
    .map((node) => ({ ...node, definitionLifecycleStatus: definitionStatusToApi(node.status) }));
  const tenants = principalTenantIds(req);
  const nodes = tenants ? loaded.filter((node) => tenants.includes(node.tenant_id)) : loaded;
  const present = new Set(nodes.map((node) => node.id));
  const edges = allEdges.filter((edge) => present.has(edge.source_version_id) && present.has(edge.target_version_id));
  const missingVersionIds = tenants ? [] : [...ids].filter((id) => !loaded.some((node) => node.id === id));
  return { rootVersionId: versionId, snapshotAt: new Date().toISOString(), nodes, edges, missingVersionIds };
}

async function impact(pool: Pool, req: any, reply: any) {
  const assetId = req.params.id as string;
  const versionId = exactVersionId((req.query as any).versionId) ? (req.query as any).versionId : `${assetId}@${(await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [assetId])).rows[0]?.current_version}`;
  if (!exactVersionId(versionId)) return fail(reply, 400, 'EXACT_VERSION_REQUIRED', 'asset has no exact current version');
  if (!isAssetAuthDisabled()) {
    const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [assetId])).rows[0];
    if (!asset) return fail(reply, 404, 'ASSET_NOT_FOUND', 'asset not found');
    await authorizeSubresource(pool, req, {
      action: ASSET_ACTIONS.impactRead,
      effect: 'read',
      resourceType: 'impact_analysis',
      resourceId: versionId,
      routeTemplate: '/api/v1/assets/:id/impact',
      pdpResource: `asset-impact:${assetId}`,
      objectTenantId: asset.tenant_id,
      assetId: asset.id,
      assetRow: asset,
      versionId,
      permissionLevel: 'VIEW',
      notFoundCode: 'ASSET_NOT_FOUND',
      notFoundMessage: 'asset not found',
    });
  }
  const allEdges = (await pool.query('SELECT * FROM asset_dependencies ORDER BY created_at')).rows;
  const impacted = new Map<string, { distance: number; via: string[] }>();
  let frontier = [versionId];
  for (let distance = 1; distance <= 6 && frontier.length; distance++) {
    const next: string[] = [];
    for (const edge of allEdges.filter((item) => frontier.includes(item.target_version_id))) {
      if (edge.source_version_id === versionId) continue;
      const existing = impacted.get(edge.source_version_id);
      if (existing) existing.via.push(edge.target_version_id);
      else { impacted.set(edge.source_version_id, { distance, via: [edge.target_version_id] }); next.push(edge.source_version_id); }
    }
    frontier = next;
  }
  const ids = [...impacted.keys()];
  const tenants = principalTenantIds(req);
  const assets = ids.length ? (await pool.query(
    `SELECT av.id AS version_id, av.version, ad.id, ad.name, ad.kind, ad.owner, ad.status
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
      WHERE av.id=ANY($1) AND ($2::text[] IS NULL OR ad.tenant_id = ANY($2::text[]))`,
    [ids, tenants],
  )).rows : [];
  const packageRows = (await pool.query('SELECT role_package_id FROM role_package_assets WHERE asset_version_id=ANY($1)', [[versionId, ...ids]])).rows;
  const packageIds = packageRows.map((row) => row.role_package_id);
  const packages = packageIds.length ? (await pool.query('SELECT id, role_id, version_label, content_digest, created_at FROM role_package WHERE id=ANY($1)', [packageIds])).rows : [];
  const artifacts = packageIds.length ? (await pool.query('SELECT id, role_package_id, content_digest, runtime_version, created_at FROM build_artifact WHERE role_package_id=ANY($1)', [packageIds])).rows : [];
  const artifactIds = artifacts.map((row) => row.id);
  const releases = artifactIds.length ? (await pool.query('SELECT id, artifact_id, status, content_digest, created_at FROM package_release WHERE artifact_id=ANY($1)', [artifactIds])).rows : [];
  const releaseIds = releases.map((row) => row.id);
  const assignments = releaseIds.length ? (await pool.query(
    `SELECT a.id, a.runtime_instance_id, a.role_id, a.desired_release_id, a.state,
       (a.observed_artifact_id IS DISTINCT FROM pr.artifact_id OR a.observed_digest IS DISTINCT FROM pr.content_digest) AS drift
     FROM runtime_assignments a JOIN package_release pr ON pr.id=a.desired_release_id
     WHERE a.desired_release_id=ANY($1)`, [releaseIds],
  )).rows : [];
  return { rootVersionId: versionId, snapshotAt: new Date().toISOString(), assets: assets.map((asset) => ({ ...asset, definitionLifecycleStatus: definitionStatusToApi(asset.status), ...impacted.get(asset.version_id) })), packages, artifacts, releases, assignments };
}

// ==================== T4-ASSET：ReleaseManifest（契约 §2.1/§2.2/§3）与评估绑定 ====================

export const RELEASE_MANIFEST_SCHEMA_VERSION = 'eaagp.release-manifest/v1';
export const RELEASE_MANIFEST_SCHEMA_VERSION_V2 = 'eaagp.release-manifest/v2';
const SIGNED_AT_CANONICAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * GAPA-R1-03-MANIFEST-LIFECYCLE：ReleaseManifest 管理动作（canonical Action Registry 已登记）。
 * 不复用 rbr.release.create：它表示创建 PackageRelease，不是签发 Manifest。
 */
export const RELEASE_MANIFEST_ACTIONS = Object.freeze({
  issue: 'rbr.manifest.issue',
  read: 'rbr.manifest.read',
  verify: 'rbr.manifest.verify',
} as const);
const PUBLISHABLE_RELEASE_STATUSES = new Set(['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE']);
const MANIFEST_ENTRY_LIMIT = 512;
const MANIFEST_SIZE_LIMIT_BYTES = 256 * 1024;

// P1-10（O-03 解除后接线）：usage_type → EntryType 的权威映射在 DELIV 的
// delivery/knowledge-context-entry.ts（契约 §3：knowledge→KNOWLEDGE / contexts→CONTEXT）。
// KB/MEMORY 仅历史只读，新构建禁止产出（entryTypeForUsageType fail-closed）。
// 该映射函数与 `collectKnowledgeContextManifestEntries` 在同模块，生产/签发同源，避免出现第二套规则。

// 域分隔签名输入，防跨用途重放（契约 §2.2）。
// v1 止于 contentDigest。v2 追加 canonical signedAt，且不得回退到 v1 输入。
// 字节必须与 delivery/schema.ts 的 signatureMaterial 一致。
export function manifestSignatureInput(schemaVersion: string, purpose: string, bodyDigest: string, signedAt?: string): string {
  const base = `EAAGP/${schemaVersion}/${purpose}\n${bodyDigest}`;
  if (schemaVersion !== RELEASE_MANIFEST_SCHEMA_VERSION_V2) return base;
  if (typeof signedAt !== 'string' || !SIGNED_AT_CANONICAL.test(signedAt)) {
    throw { status: 422, code: 'SIG_SIGNED_AT_INVALID', message: 'release manifest v2 signature requires signedAt as UTC ISO-8601 with milliseconds' };
  }
  return `${base}\n${signedAt}`;
}

export function signManifestBody(
  bodyDigest: string,
  env: NodeJS.ProcessEnv = process.env,
  options?: { schemaVersion?: string; signedAt?: string },
): Record<string, unknown> {
  const config = loadReleaseSigningConfig(env);
  const schemaVersion = options?.schemaVersion ?? RELEASE_MANIFEST_SCHEMA_VERSION;
  const signedAt = options?.signedAt ?? new Date().toISOString();
  const value = edSign(null, Buffer.from(manifestSignatureInput(schemaVersion, 'release-manifest', bodyDigest, signedAt), 'utf8'), config.privateKey).toString('base64url');
  return { alg: 'ed25519', keyId: config.keyId, purpose: 'release-manifest', signedAt, value };
}

// 两级绑定：contentDigest 覆盖 body（排除 digest/signature 自身）。
// Ed25519：v1 只覆盖 contentDigest；v2 同时覆盖信封上的 canonical signedAt。
export function computeManifestContentDigest(manifestBody: Record<string, unknown>): string {
  const { contentDigest: _omit, signature: _omitSignature, ...body } = manifestBody;
  return digestContent(body);
}

export function verifyReleaseManifest(manifest: Record<string, any>, trustedKeys: Array<{ keyId: string; publicKey: string }>): { digestBound: boolean; signatureValid: boolean } {
  const digestBound = computeManifestContentDigest(manifest) === manifest.contentDigest;
  const envelope = manifest.signature;
  if (!envelope || envelope.purpose !== 'release-manifest') throw { status: 422, code: 'MF_SIGNATURE_MISSING', message: 'release manifest signature envelope is missing or mis-purposed' };
  // R4-01：body 的 signingKeyId 与信封 keyId 必须是同一把密钥。只按信封查信任库会让审计主体和轮换对象指向另一把密钥。
  if (typeof manifest.signingKeyId !== 'string' || manifest.signingKeyId.length === 0 || manifest.signingKeyId !== envelope.keyId) {
    throw { status: 422, code: 'MF_SIGNING_KEY_MISMATCH', message: 'release manifest signingKeyId does not match signature.keyId' };
  }
  const trusted = trustedKeys.find((key) => key.keyId === envelope.keyId);
  if (!trusted) throw { status: 401, code: 'MF_KEY_UNTRUSTED', message: `unknown release-manifest signing key ${envelope.keyId}` };
  const signatureValid = edVerify(null, Buffer.from(manifestSignatureInput(manifest.schemaVersion, 'release-manifest', manifest.contentDigest, envelope.signedAt), 'utf8'), createPublicKey(trusted.publicKey), Buffer.from(envelope.value, 'base64url'));
  return { digestBound, signatureValid };
}

export async function loadBoundEvaluation(
  db: Db,
  release: { id: string; content_digest: string; artifact_id?: string | null; evaluation_run_id?: string | null },
): Promise<{ run: any; bound: boolean; bindingDigest: string | null; applicability: EvaluationApplicability; staleReasons: string[] } | null> {
  // R-2（TC-P1-IMPL-RBR-00，架构口径 A+）：只认审批时固定的 package_release.evaluation_run_id；带 releaseId 的补跑评估只作记录，不参与 pin 选择。
  if (!release.evaluation_run_id) return null;
  const run = (await db.query('SELECT * FROM evaluation_runs WHERE id=$1', [release.evaluation_run_id])).rows[0];
  if (!run) return null;
  // TC-P1-IMPL-RBR-03：被固定的评估按绑定 digest 与 applicability 复核；返回适用的原因码，供签发与只读接口共用。
  const latest = await latestEvaluationForArtifact(db, run.artifact_id);
  const verdict = evaluateEvaluationApplicability(run, release, latest);
  return {
    run,
    bound: verdict.applicability === 'CURRENT' && evaluationGatePassed(run),
    bindingDigest: evaluationBindingDigestForRun(run),
    applicability: verdict.applicability,
    staleReasons: verdict.staleReasons,
  };
}

async function collectManifestEntries(db: Db, rolePackage: any, artifact: any, tenantId: string): Promise<any[]> {
  const entries: any[] = [];
  entries.push({
    type: 'ROLE', ref: rolePackage.role_id, version: rolePackage.version_label, digest: rolePackage.content_digest,
    delivery: 'CONFIG', mandatory: true,
    metadata: {
      roleSpecDigest: digestContent({ roleId: rolePackage.role_id, versionLabel: rolePackage.version_label, runtimeRequirements: rolePackage.runtime_requirements ?? {} }),
      behaviorRulesDigest: digestContent(rolePackage.policies ?? {}),
      ioConstraintsDigest: digestContent(rolePackage.assets ?? {}),
    },
  });
  const refs = (await db.query('SELECT asset_version_id, usage_type FROM role_package_assets WHERE role_package_id=$1', [rolePackage.id])).rows;
  const seen = new Set<string>();
  const toolBindings = await loadDshToolBindings(db, rolePackage.id);
  for (const ref of refs) {
    if (seen.has(ref.asset_version_id)) continue;
    seen.add(ref.asset_version_id);
    const av = (await db.query(
      `SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema,
              av.asset_type_code AS version_asset_type_code,
              ad.kind, ad.canonical_kind, ad.asset_type_code AS definition_asset_type_code,
              atype.manifest_type AS asset_type_manifest_type
         FROM asset_version av
         JOIN asset_definition ad ON ad.id=av.asset_id
         LEFT JOIN asset_type atype ON atype.code = lower(COALESCE(
           NULLIF(av.asset_type_code, ''),
           NULLIF(ad.asset_type_code, ''),
           NULLIF(ad.canonical_kind, ''),
           NULLIF(ad.kind, '')
         ))
        WHERE av.id=$1`,
      [ref.asset_version_id],
    )).rows[0];
    if (!av) throw { status: 422, code: 'MF_ENTRY_UNRESOLVED', message: `${ref.asset_version_id} cannot be resolved` };
    // ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE：Schema 走 schema-release-closure 的 Release 引用闭包
    // （种子行 + content_digest + schema_imports 校验），不经过 SessionManifest EntryType 映射。
    if (typeof ref.usage_type === 'string' && ref.usage_type.trim().toLowerCase() === 'schemas') continue;
    const entryType = entryTypeForUsageType(ref.usage_type);
    // P1-10：KNOWLEDGE/CONTEXT 走专用采集（版本/构建/provider 绑定/required/accessScope 由 DB 事实冻结），
    // 在循环后一次性追加；这里不产出 KB/MEMORY。
    if (entryType === 'KNOWLEDGE' || entryType === 'CONTEXT') continue;
    if (entryType === 'ONTOLOGY') {
      // P0-4b 起 ontologies 只固定进 role_package.assets（不写 role_package_assets 行）；
      // 历史行没有 P0-4 闭包数据时不可在此猜测，保持 P0 的 fail-closed 行为。
      throw { status: 422, code: 'MF_ENTRY_TYPE_UNSUPPORTED', message: `usage_type ${ref.usage_type} must be bound through the ontology delivery closure (role_package.assets.ontologies), not role_package_assets` };
    }
    if (entryType === 'SKILL') {
      const bundle = buildSkillBundle(skillContentPayloadFromSchema(av.schema));
      entries.push({ type: 'SKILL', ref: av.asset_id, assetVersionId: av.id, version: av.version, digest: bundle.contentDigest, delivery: 'ARTIFACT', mandatory: true, metadata: { contentDigest: bundle.contentDigest, entry: bundle.entry, filesDigest: bundle.filesDigest, mediaType: bundle.mediaType, size: bundle.size } });
    } else if (entryType === 'TOOL') {
      // ACX-A-TYPE-TOOL.RELEASE-CLOSURE：可消费 Release 的 TOOL 条目只绑定
      // `asset_type.manifest_type='TOOL'` 的不可变版本与 Digest。
      // `mcp-server` 的 manifest_type 为空，不是可消费 Release 条目，必须 fail-closed。
      const manifestType = typeof av.asset_type_manifest_type === 'string'
        ? av.asset_type_manifest_type.trim().toUpperCase()
        : '';
      if (manifestType !== 'TOOL') {
        throw {
          status: 422,
          code: 'MF_ENTRY_TYPE_UNSUPPORTED',
          message: `asset version ${av.id} cannot enter a consumable TOOL entry: asset_type.manifest_type is ${manifestType || 'NULL'}`,
          details: {
            assetVersionId: av.id,
            assetTypeCode: av.version_asset_type_code ?? av.definition_asset_type_code ?? av.canonical_kind ?? av.kind ?? null,
            manifestType: manifestType || null,
          },
        };
      }
      const exactVersion = typeof av.version === 'string' ? av.version.trim() : '';
      const digest = typeof av.content_digest === 'string' ? av.content_digest.trim() : '';
      if (!exactVersion || /^(latest|stable)$/i.test(exactVersion) || !digest) {
        throw {
          status: 422,
          code: 'MF_ENTRY_UNRESOLVED',
          message: `asset version ${av.id} must carry an immutable version and digest to enter a TOOL entry`,
          details: { assetVersionId: av.id, version: exactVersion || null, digest: digest || null },
        };
      }
      entries.push({ type: 'TOOL', ref: av.asset_id, assetVersionId: av.id, version: exactVersion, digest, delivery: av.schema?.executionMode === 'connector' ? 'CONNECTOR' : 'GATEWAY', mandatory: true, metadata: { runtimeToolName: toolBindings[av.id] ?? null, schemaDigest: digest, executionMode: av.schema?.executionMode ?? 'gateway', riskClass: av.schema?.riskClass ?? 'unknown', namespace: av.schema?.namespace ?? 'mfg', paramConstraintsDigest: digestContent(av.schema?.paramConstraints ?? {}) } });
    }
  }
  // P1-10：KNOWLEDGE → KNOWLEDGE / CONTEXT → CONTEXT（契约 §3）。采集器已包含：
  // 显式 indexBuildId / 多 build 歧义 / required 缺省 / digest=asset_version.content_digest /
  // accessScope 只能收窄 / CONTEXT provider 绑定与 indexBuildId=null。
  entries.push(...await collectKnowledgeContextManifestEntries(db, rolePackage, tenantId));
  // Schema 的 Release 闭包引用是治理面条目（非 SessionManifest 下发条目）。
  entries.push(...await collectSchemaReleaseManifestEntries(db, rolePackage, tenantId));
  const policies = rolePackage.policies ?? {};
  entries.push({ type: 'POLICY', ref: `policy.${rolePackage.role_id}`, version: policies.policyVersion ?? null, digest: digestContent(policies), delivery: 'CONFIG', mandatory: true, metadata: { policyRef: `policy.${rolePackage.role_id}`, policyVersion: policies.policyVersion ?? null, grantId: null, pdpPoints: policies.pdpPoints ?? ['*'] } });
  const runtimeRequirements = rolePackage.runtime_requirements ?? {};
  entries.push({ type: 'RUNTIME', ref: artifact.runtime_type, version: artifact.runtime_version, digest: digestContent({ runtimeType: artifact.runtime_type, runtimeVersion: artifact.runtime_version, runtimeRequirements }), delivery: 'CONFIG', mandatory: true, metadata: { runtimeConfigDigest: digestContent(runtimeRequirements), timeoutMs: runtimeRequirements.timeoutMs ?? null, maxConcurrency: runtimeRequirements.maxConcurrency ?? null, resourceLimits: runtimeRequirements.resourceLimits ?? null, offlinePolicy: runtimeRequirements.offlinePolicy ?? null } });
  if (entries.length > MANIFEST_ENTRY_LIMIT) throw { status: 422, code: 'MF_TOO_MANY_ENTRIES', message: `${entries.length} entries exceed the ${MANIFEST_ENTRY_LIMIT} limit` };
  return entries;
}

async function loadReleaseGraph(db: Db, releaseId: string): Promise<{ release: any; artifact: any; rolePackage: any; tenantId: string }> {
  const release = (await db.query('SELECT * FROM package_release WHERE id=$1', [releaseId])).rows[0];
  if (!release) throw { status: 404, code: 'RELEASE_NOT_FOUND', message: 'release not found' };
  const artifact = (await db.query('SELECT * FROM build_artifact WHERE id=$1', [release.artifact_id])).rows[0];
  if (!artifact) throw { status: 422, code: 'MF_ARTIFACT_UNRESOLVED', message: `artifact ${release.artifact_id} missing` };
  const rolePackage = (await db.query('SELECT * FROM role_package WHERE id=$1', [artifact.role_package_id])).rows[0];
  if (!rolePackage) throw { status: 422, code: 'MF_ROLE_PACKAGE_UNRESOLVED', message: `role package ${artifact.role_package_id} missing` };
  const roleDefinition = (await db.query('SELECT tenant_id FROM role_definition WHERE id=$1', [rolePackage.role_id])).rows[0];
  return { release, artifact, rolePackage, tenantId: roleDefinition?.tenant_id ?? 'default' };
}

// P2-2：ReleaseManifest 签发/读取/校验属治理面管理动作——节点证书主体一律拒绝；
// 人侧主体必须是 manifest 归属租户的显式成员；admin 角色不替代 membership（item 62 ③ T1）；
// AUTH_DISABLED 隔离开发环境放行。
export function requireReleaseManagementAccess(req: any, tenantId: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.AUTH_DISABLED === 'true') return req.auth?.userId ?? 'dev';
  const auth = req.auth;
  if (!auth || (!auth.userId && !auth.nodeId)) throw { status: 401, code: 'AUTH_REQUIRED', message: 'authenticated principal is required' };
  if (auth.nodeId) throw { status: 403, code: 'NODE_PRINCIPAL_FORBIDDEN', message: 'node certificates cannot manage release manifests' };
  if (!Array.isArray(auth.tenantIds) || !auth.tenantIds.includes(tenantId)) {
    throw { status: 403, code: 'TENANT_FORBIDDEN', message: `principal has no access to tenant ${tenantId}` };
  }
  return auth.userId;
}

export async function issueReleaseManifest(db: Db, input: { releaseId: string; createdBy: string | null; manifestId?: string; env?: NodeJS.ProcessEnv }): Promise<any> {
  const env = input.env ?? process.env;
  const { release, artifact, rolePackage, tenantId } = await loadReleaseGraph(db, input.releaseId);
  if (!PUBLISHABLE_RELEASE_STATUSES.has(release.status)) throw { status: 409, code: 'RELEASE_NOT_PUBLISHABLE', message: `release status ${release.status} is not publishable; ReleaseManifest issues only from ${[...PUBLISHABLE_RELEASE_STATUSES].join('/')}` };
  // INV-06 fail-closed：无通过且 digest 精确绑定的评估，不签发（AC-3）。
  const binding = await loadBoundEvaluation(db, release);
  if (!binding) throw { status: 409, code: 'EVALUATION_NOT_BOUND', message: 'release has no evaluation run; run the evaluation bound to this release first' };
  if (!binding.bound) throw { status: 409, code: 'EVALUATION_STALE', message: `evaluation ${binding.run.id} cannot be bound to release ${release.id} (status=${binding.run.status}, applicability=${binding.applicability}, reasons=${binding.staleReasons.join(',') || 'NONE'})` };
  const entries = await collectManifestEntries(db, rolePackage, artifact, tenantId);
  const buildBody = (releaseManifestId: string, createdAt: string, createdBy: string | null, signingKeyId: string): Record<string, unknown> => ({
    schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION_V2,
    releaseManifestId,
    tenantId,
    roleId: rolePackage.role_id,
    roleRevision: rolePackage.version_label,
    rolePackageId: rolePackage.id,
    rolePackageDigest: rolePackage.content_digest,
    releaseId: release.id,
    releaseContentDigest: release.content_digest,
    artifactId: artifact.id,
    artifactDigest: artifact.content_digest,
    compilerVersion: artifact.compiler_version,
    runtimeRequirements: rolePackage.runtime_requirements ?? {},
    entries,
    policyRef: { policyVersion: rolePackage.policies?.policyVersion ?? null, digest: digestContent(rolePackage.policies ?? {}) },
    evaluationRunId: binding.run.id,
    evaluationDigest: digestContent({ id: binding.run.id, contentDigest: binding.run.content_digest, datasetVersion: binding.run.dataset_version, gateVersion: binding.run.gate_version, status: binding.run.status, checks: binding.run.checks ?? [] }),
    createdAt,
    createdBy,
    signingKeyId,
  });
  const active = (await db.query("SELECT * FROM release_manifest WHERE tenant_id=$1 AND release_id=$2 AND status='ACTIVE'", [tenantId, release.id])).rows[0];
  // P1-1：幂等分支必须可达——复用现存 ACTIVE 的身份字段（releaseManifestId/createdAt/createdBy/signingKeyId）
  // 重建 body 后比对 digest；语义等价则原样返回，不产生新行（随机 id/时间戳不再破坏幂等）。
  if (active) {
    const reused = buildBody(active.manifest.releaseManifestId, active.manifest.createdAt, active.manifest.createdBy, active.manifest.signingKeyId);
    // 重建体是 v2。已存 v1 的 schemaVersion 不同，digest 对不上，下次签发 SUPERSEDE，不改写历史行。
    if (digestContent(reused) === active.content_digest) return manifestEnvelope(active, { unchanged: true });
  }
  const signingKeyId = loadReleaseSigningConfig(env).keyId;
  const body = buildBody(input.manifestId ?? nowId('rmf'), new Date().toISOString(), input.createdBy, signingKeyId);
  const contentDigest = digestContent(body);
  const signedAt = new Date().toISOString();
  const signature = signManifestBody(contentDigest, env, { schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION_V2, signedAt });
  const manifest: Record<string, any> = { ...body, contentDigest, signature };
  if (Buffer.byteLength(JSON.stringify(manifest), 'utf8') > MANIFEST_SIZE_LIMIT_BYTES) throw { status: 422, code: 'MF_TOO_LARGE', message: 'serialized ReleaseManifest exceeds 256 KiB' };
  const demoteActive = async (runner: Pick<Db, 'query'>) => {
    if (active) await runner.query('UPDATE release_manifest SET status=$2, superseded_by=$3 WHERE id=$1 AND status=$4', [active.id, 'SUPERSEDED', manifest.releaseManifestId, 'ACTIVE']);
  };
  const insertSql = `INSERT INTO release_manifest (id, schema_version, tenant_id, release_id, role_id, role_package_id, role_package_digest, release_content_digest, artifact_id, compiler_version, runtime_requirements, entries, evaluation_run_id, evaluation_digest, content_digest, manifest, signature, signing_key_id, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'ACTIVE',$19)`;
  const insertParams = [
    manifest.releaseManifestId, RELEASE_MANIFEST_SCHEMA_VERSION_V2, tenantId, release.id, rolePackage.role_id, rolePackage.id, rolePackage.content_digest,
    release.content_digest, artifact.id, artifact.compiler_version, rolePackage.runtime_requirements ?? {}, JSON.stringify(entries), binding.run.id, manifest.evaluationDigest,
    contentDigest, JSON.stringify(manifest), JSON.stringify(signature), (signature as any).keyId, input.createdBy,
  ];
  // P1-1：部分唯一索引 (tenant_id, release_id) WHERE status='ACTIVE' 要求先 UPDATE 旧 ACTIVE 再 INSERT；
  // 有连接池时置于事务内，避免唯一索引冲突与半程状态。
  if (db.connect) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await demoteActive(client);
      await client.query(insertSql, insertParams);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release?.(); }
  } else {
    await demoteActive(db);
    await db.query(insertSql, insertParams);
  }
  return manifestEnvelope({ manifest, content_digest: contentDigest, status: 'ACTIVE', superseded_by: null, created_by: input.createdBy, created_at: manifest.createdAt }, { supersededManifestId: active?.id ?? null });
}

// P2-1：v1 严格模式下签名对象不得掺入未签名字段——签名 manifest 原样置于 manifest 字段，
// status/supersededBy 等存储元数据放信封外层，下游复算 contentDigest 不会 mismatch。
function manifestEnvelope(stored: any, extra: Record<string, unknown> = {}): any {
  return {
    manifest: stored.manifest,
    contentDigest: stored.content_digest,
    status: stored.status,
    supersededBy: stored.superseded_by ?? null,
    createdAt: stored.created_at ? new Date(stored.created_at).toISOString() : null,
    createdBy: stored.created_by ?? null,
    ...extra,
  };
}

export async function getActiveReleaseManifest(db: Db, releaseId: string): Promise<any> {
  const row = (await db.query("SELECT * FROM release_manifest WHERE release_id=$1 AND status='ACTIVE' ORDER BY created_at DESC LIMIT 1", [releaseId])).rows[0];
  return row ? manifestEnvelope(row) : null;
}

function evaluationCursor(raw: unknown): { createdAt: string; id: string } | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw assetError(400, 'CURSOR_INVALID', 'cursor must be an opaque string');
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed?.createdAt !== 'string' || typeof parsed?.id !== 'string' || Number.isNaN(Date.parse(parsed.createdAt))) {
      throw new Error('shape');
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch (error: any) {
    if (error?.code === 'CURSOR_INVALID') throw error;
    throw assetError(400, 'CURSOR_INVALID', 'cursor is not valid');
  }
}

function encodeEvaluationCursor(row: any): string {
  const createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at);
  return Buffer.from(JSON.stringify({ createdAt, id: row.id }), 'utf8').toString('base64url');
}

async function listAssetEvaluations(pool: Pool, req: any) {
  const tenants = principalTenantIds(req);
  if (!isAssetAuthDisabled()) {
    await authorizeSubresource(pool, req, {
      action: ASSET_ACTIONS.evaluationRead,
      effect: 'read',
      resourceType: 'asset_evaluation',
      resourceId: '*',
      routeTemplate: '/api/v1/asset-evaluation-runs',
      pdpResource: 'asset-evaluation:*',
      objectTenantId: tenants?.[0] ?? 'unknown',
      permissionLevel: 'VIEW',
      notFoundCode: 'ASSET_EVALUATION_NOT_FOUND',
      notFoundMessage: 'asset evaluation not found',
    });
  }
  const versionId = typeof req.query?.assetVersionId === 'string' && req.query.assetVersionId.trim() ? req.query.assetVersionId.trim() : null;
  const cursor = evaluationCursor(req.query?.cursor);
  const limit = Math.min(Math.max(Number(req.query?.limit ?? 50) || 50, 1), 100);
  const args: unknown[] = [tenants, versionId, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1];
  const rows = (await pool.query(
    `SELECT r.* FROM asset_evaluation_runs r
       JOIN asset_version av ON av.id = r.asset_version_id
       JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE ($1::text[] IS NULL OR ad.tenant_id = ANY($1::text[]))
        AND ($2::text IS NULL OR r.asset_version_id = $2)
        AND ($3::timestamptz IS NULL OR (r.created_at, r.id) < ($3::timestamptz, $4))
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT $5`,
    args,
  )).rows;
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? encodeEvaluationCursor(items[items.length - 1]) : null };
}

async function listReleaseEvaluations(pool: Pool, req: any) {
  const tenants = principalTenantIds(req);
  if (!isAssetAuthDisabled()) {
    await authorizeSubresource(pool, req, {
      action: 'rbr.evaluation.read',
      effect: 'read',
      resourceType: 'evaluation_run',
      resourceId: '*',
      routeTemplate: '/api/v1/evaluation-runs',
      pdpResource: 'release-evaluation:*',
      objectTenantId: tenants?.[0] ?? 'unknown',
      permissionLevel: 'VIEW',
      notFoundCode: 'EVALUATION_NOT_FOUND',
      notFoundMessage: 'evaluation not found',
    });
  }
  const cursor = evaluationCursor(req.query?.cursor);
  const limit = Math.min(Math.max(Number(req.query?.limit ?? 50) || 50, 1), 100);
  const rows = (await pool.query(
    `SELECT * FROM evaluation_runs
      WHERE ($1::text[] IS NULL OR tenant_id = ANY($1::text[]))
        AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3))
      ORDER BY created_at DESC, id DESC
      LIMIT $4`,
    [tenants, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1],
  )).rows;
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? encodeEvaluationCursor(items[items.length - 1]) : null };
}

export function registerAssetProduction(app: FastifyInstance, pool: Pool) {
  const wrap = (handler: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
    try { return await handler(req, reply); } catch (error: any) {
      // ITEM-126：带 missingField 的域错误（目前仅 KNOWLEDGE_REFERENCE_INCOMPLETE）把内部 details 投影到
      // HTTP 错误信封（{ error: { code, message, details: { missingField, ... } } }）；其余错误码信封不变。
      const details = typeof error?.details?.missingField === 'string' ? error.details : undefined;
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId, details);
    }
  };
  app.get('/api/v1/assets/:id/drafts', wrap(async (req) => {
    // GAPA-R1-03：ast.draft.read 已登记。先确认资产存在，再取 Principal 与真实 Decision；
    // 允许与拒绝都落 authorization_decisions + asset_audit_event。跨租户与不存在同一 404 正文。
    const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [req.params.id])).rows[0];
    if (!asset) throw { status: 404, code: 'ASSET_NOT_FOUND', message: 'asset not found' };
    if (!isAssetAuthDisabled()) {
      await authorizeSubresource(pool, req, {
        action: ASSET_ACTIONS.draftRead,
        effect: 'read',
        resourceType: 'asset_draft',
        resourceId: asset.id,
        routeTemplate: '/api/v1/assets/:id/drafts',
        pdpResource: `asset-draft:${asset.id}`,
        objectTenantId: asset.tenant_id,
        assetId: asset.id,
        assetRow: asset,
        permissionLevel: 'VIEW',
        notFoundCode: 'ASSET_NOT_FOUND',
        notFoundMessage: 'asset not found',
      });
    }
    return { items: (await pool.query('SELECT * FROM asset_drafts WHERE asset_id=$1 ORDER BY updated_at DESC', [asset.id])).rows, nextCursor: null };
  }));
  app.post('/api/v1/assets/:id/drafts', wrap(async (req) => {
    const body = req.body as any;
    const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [req.params.id])).rows[0];
    if (!asset) throw { status: 404, code: 'ASSET_NOT_FOUND', message: 'asset not found' };
    if (!isAssetAuthDisabled()) {
      await authorizeSubresource(pool, req, {
        action: ASSET_ACTIONS.draftCreate,
        effect: 'write',
        resourceType: 'asset_draft',
        resourceId: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : asset.id,
        routeTemplate: '/api/v1/assets/:id/drafts',
        pdpResource: `asset-draft:${asset.id}`,
        objectTenantId: asset.tenant_id,
        assetId: asset.id,
        assetRow: asset,
        permissionLevel: 'EDIT',
        notFoundCode: 'ASSET_NOT_FOUND',
        notFoundMessage: 'asset not found',
      });
    }
    const content = body.content ?? { schema: body.schema ?? null, deps: body.deps ?? [], acl: body.acl ?? {}, source: body.source ?? {} };
    const baseVersionId = typeof body.baseVersionId === 'string' && body.baseVersionId.trim() ? body.baseVersionId.trim() : null;
    await assertRelatedVersionsInTenant(pool, asset.tenant_id, [...(baseVersionId ? [baseVersionId] : []), ...relatedVersionIdsFrom(content.deps)]);
    const draftId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `draft.${Date.now()}`;
    const existing = (await pool.query('SELECT * FROM asset_drafts WHERE id=$1', [draftId])).rows[0];
    if (existing) {
      if (existing.asset_id !== asset.id) throw { status: 409, code: 'DRAFT_ID_REUSED', message: 'draft id was already used' };
      const same = digestContent(existing.content ?? {}) === digestContent(content);
      if (!same) throw { status: 409, code: 'DRAFT_ID_REUSED', message: 'draft id was already used with a different payload' };
      return existing;
    }
    return (await pool.query(`INSERT INTO asset_drafts (id, asset_id, base_version_id, content, revision, updated_by) VALUES ($1,$2,$3,$4,1,$5) RETURNING *`, [draftId, asset.id, baseVersionId, content, actor(req, body)])).rows[0];
  }));
  app.put('/api/v1/assets/:id/drafts/:draftId', wrap(async (req) => {
    const body = req.body as any;
    if (!Number.isInteger(body.revision)) throw { status: 400, code: 'DRAFT_REVISION_REQUIRED', message: 'revision is required' };
    const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [req.params.id])).rows[0];
    if (!asset) throw { status: 404, code: 'ASSET_NOT_FOUND', message: 'asset not found' };
    if (!isAssetAuthDisabled()) {
      await authorizeSubresource(pool, req, {
        action: 'ast.draft.update',
        effect: 'write',
        resourceType: 'asset_draft',
        resourceId: String(req.params.draftId),
        routeTemplate: '/api/v1/assets/:id/drafts/:draftId',
        pdpResource: `asset-draft:${asset.id}`,
        objectTenantId: asset.tenant_id,
        assetId: asset.id,
        assetRow: asset,
        permissionLevel: 'EDIT',
        notFoundCode: 'ASSET_NOT_FOUND',
        notFoundMessage: 'asset not found',
      });
    }
    const content = body.content ?? {};
    await assertRelatedVersionsInTenant(pool, asset.tenant_id, relatedVersionIdsFrom(content.deps));
    const result = await pool.query(`UPDATE asset_drafts SET content=$3, revision=revision+1, updated_by=$4, updated_at=now() WHERE id=$1 AND asset_id=$2 AND revision=$5 RETURNING *`, [req.params.draftId, req.params.id, content, actor(req, body), body.revision]);
    if (!result.rows[0]) throw { status: 409, code: 'DRAFT_REVISION_CONFLICT', message: 'draft was modified by another writer' };
    return result.rows[0];
  }));
  app.post('/api/v1/assets/:id/drafts/:draftId/freeze', wrap(async (req) => {
    const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [req.params.id])).rows[0];
    if (!asset) throw { status: 404, code: 'ASSET_NOT_FOUND', message: 'asset not found' };
    if (!isAssetAuthDisabled()) {
      await authorizeSubresource(pool, req, {
        action: ASSET_ACTIONS.versionFreeze,
        effect: 'write',
        resourceType: 'asset_version',
        resourceId: String(req.params.draftId),
        routeTemplate: '/api/v1/assets/:id/drafts/:draftId/freeze',
        pdpResource: `asset-version:${asset.id}`,
        objectTenantId: asset.tenant_id,
        assetId: asset.id,
        assetRow: asset,
        permissionLevel: 'MAINTAIN',
        notFoundCode: 'ASSET_NOT_FOUND',
        notFoundMessage: 'asset not found',
      });
    }
    const draftPreview = (await pool.query('SELECT content FROM asset_drafts WHERE id=$1 AND asset_id=$2', [req.params.draftId, req.params.id])).rows[0];
    const verifiedSkillBundle = asset.kind === 'skill' && draftPreview
      ? stageVerifiedSkillBundle(skillContentPayloadFromSchema(draftPreview.content?.schema))
      : undefined;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const draft = (await client.query('SELECT * FROM asset_drafts WHERE id=$1 AND asset_id=$2 FOR UPDATE', [req.params.draftId, req.params.id])).rows[0];
      if (!draft) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'draft not found' };
      if (req.body?.revision !== draft.revision) throw { status: 409, code: 'DRAFT_REVISION_CONFLICT', message: 'freeze requires the latest draft revision' };
      await assertRelatedVersionsInTenant(client, asset.tenant_id, relatedVersionIdsFrom(draft.content?.deps));
      const version = await freezeAssetVersion(client, { assetId: req.params.id, version: req.body?.version, content: draft.content, createdBy: actor(req, req.body), draftId: draft.id, draftRevision: draft.revision, verifiedSkillBundle });
      // GAPA-R3-01.TXN：冻结投影 + 生命周期事件 + 业务审计 + Outbox 与版本行同一事务提交。
      await recordFrozenAssetVersionFacts(client, req, version.id);
      await client.query('COMMIT');
      return version;
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
  }));
  app.post('/api/v1/asset-evaluation-runs', wrap((req, reply) => runAssetEvaluation(pool, req, reply)));
  app.get('/api/v1/asset-evaluation-runs', wrap(async (req) => listAssetEvaluations(pool, req)));
  app.post('/api/v1/evaluation-runs', wrap((req, reply) => runArtifactEvaluation(pool, req, reply)));
  app.get('/api/v1/evaluation-runs', wrap(async (req) => listReleaseEvaluations(pool, req)));
  app.get('/api/v1/asset-dependencies', wrap((req, reply) => graph(pool, req, reply)));
  app.get('/api/v1/assets/:id/impact', wrap((req, reply) => impact(pool, req, reply)));
  // EAAGP-001 S6：确定性物化（materializationKey 唯一 + 同输入同 outputVersion）。
  // 冻结仍走本文件的 freezeAssetVersion，保持秘密扫描、精确依赖与 digest 语义不变。
  app.post('/api/v1/variants/:id/materialize', wrap(async (req) => {
    if (!isAssetAuthDisabled()) {
      const variant = (await pool.query(
        `SELECT v.id, ad.id AS asset_id, ad.tenant_id, ad.owner FROM variant v JOIN asset_definition ad ON ad.id=v.asset_id WHERE v.id=$1`,
        [req.params.id],
      )).rows[0];
      if (!variant) throw { status: 404, code: 'VARIANT_NOT_FOUND', message: 'variant not found' };
      const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [variant.asset_id])).rows[0];
      await authorizeSubresource(pool, req, {
        action: ASSET_ACTIONS.variantMaterialize,
        effect: 'write',
        resourceType: 'variant',
        resourceId: variant.id,
        routeTemplate: '/api/v1/variants/:id/materialize',
        pdpResource: `asset-variant:${variant.id}`,
        objectTenantId: variant.tenant_id,
        assetId: variant.asset_id,
        assetRow: asset,
        permissionLevel: 'MAINTAIN',
        notFoundCode: 'VARIANT_NOT_FOUND',
        notFoundMessage: 'variant not found',
      });
    }
    return materializeVariant(pool, req, { freezeVersion: freezeAssetVersion });
  }));

  // ==================== ReleaseManifest 签发与评估绑定（AC-2/AC-3）====================

  // GAPA-R1-03-MANIFEST-LIFECYCLE：四个管理路由在保留 Release 管理守卫的同时接入真实 PDP。
  // 未登记动作在读取对象前 403；跨租户按不可见对象 404；PDP 不可达 503；允许/拒绝都写 Decision + 审计。
  app.post('/api/v1/releases/:releaseId/release-manifests', wrap(async (req) => {
    assertReleaseManifestAction(RELEASE_MANIFEST_ACTIONS.issue);
    const graph = await loadReleaseGraph(pool, req.params.releaseId);
    await authorizeReleaseManifest(pool, req, {
      action: RELEASE_MANIFEST_ACTIONS.issue,
      effect: 'write',
      resourceType: 'release_manifest',
      resourceId: req.params.releaseId,
      routeTemplate: '/api/v1/releases/:releaseId/release-manifests',
      pdpResource: `release:${req.params.releaseId}`,
      objectTenantId: graph.tenantId,
      notFoundCode: 'RELEASE_NOT_FOUND',
      notFoundMessage: 'release not found',
    });
    return issueReleaseManifest(pool, { releaseId: req.params.releaseId, createdBy: actor(req, req.body), manifestId: (req.body as any)?.manifestId });
  }));
  app.get('/api/v1/releases/:releaseId/release-manifest', wrap(async (req) => {
    assertReleaseManifestAction(RELEASE_MANIFEST_ACTIONS.read);
    const graph = await loadReleaseGraph(pool, req.params.releaseId);
    await authorizeReleaseManifest(pool, req, {
      action: RELEASE_MANIFEST_ACTIONS.read,
      effect: 'read',
      resourceType: 'release_manifest',
      resourceId: req.params.releaseId,
      routeTemplate: '/api/v1/releases/:releaseId/release-manifest',
      pdpResource: `release:${req.params.releaseId}`,
      objectTenantId: graph.tenantId,
      notFoundCode: 'RELEASE_NOT_FOUND',
      notFoundMessage: 'release not found',
    });
    const row = await getActiveReleaseManifest(pool, req.params.releaseId);
    if (!row) throw { status: 404, code: 'RELEASE_MANIFEST_NOT_FOUND', message: 'no ACTIVE ReleaseManifest for this release' };
    return row;
  }));
  app.get('/api/v1/release-manifests/:id', wrap(async (req) => {
    assertReleaseManifestAction(RELEASE_MANIFEST_ACTIONS.read);
    const row = (await pool.query('SELECT * FROM release_manifest WHERE id=$1', [req.params.id])).rows[0];
    if (!row) throw { status: 404, code: 'RELEASE_MANIFEST_NOT_FOUND', message: 'release manifest not found' };
    await authorizeReleaseManifest(pool, req, {
      action: RELEASE_MANIFEST_ACTIONS.read,
      effect: 'read',
      resourceType: 'release_manifest',
      resourceId: row.id,
      routeTemplate: '/api/v1/release-manifests/:id',
      pdpResource: `release-manifest:${row.id}`,
      objectTenantId: row.tenant_id,
      notFoundCode: 'RELEASE_MANIFEST_NOT_FOUND',
      notFoundMessage: 'release manifest not found',
    });
    return manifestEnvelope(row);
  }));
  app.post('/api/v1/release-manifests/:id/verify', wrap(async (req) => {
    assertReleaseManifestAction(RELEASE_MANIFEST_ACTIONS.verify);
    const row = (await pool.query('SELECT * FROM release_manifest WHERE id=$1', [req.params.id])).rows[0];
    if (!row) throw { status: 404, code: 'RELEASE_MANIFEST_NOT_FOUND', message: 'release manifest not found' };
    await authorizeReleaseManifest(pool, req, {
      action: RELEASE_MANIFEST_ACTIONS.verify,
      effect: 'read',
      resourceType: 'release_manifest',
      resourceId: row.id,
      routeTemplate: '/api/v1/release-manifests/:id/verify',
      pdpResource: `release-manifest:${row.id}`,
      objectTenantId: row.tenant_id,
      notFoundCode: 'RELEASE_MANIFEST_NOT_FOUND',
      notFoundMessage: 'release manifest not found',
    });
    const config = loadReleaseSigningConfig(process.env);
    const trusted = [{ keyId: keyIdForPublicKey(config.publicKey), publicKey: config.publicKey }];
    return { manifestId: row.id, status: row.status, ...verifyReleaseManifest(row.manifest, trusted) };
  }));
  app.get('/api/v1/releases/:releaseId/evaluation', wrap(async (req) => {
    const graph = await loadReleaseGraph(pool, req.params.releaseId);
    requireReleaseManagementAccess(req, graph.tenantId);
    const release = graph.release;
    const binding = await loadBoundEvaluation(pool, release);
    if (!binding) return { releaseId: release.id, releaseContentDigest: release.content_digest, binding: 'unevaluated', applicability: 'UNRESOLVED', evaluationBindingDigest: null, staleReasons: ['EVALUATION_NOT_PINNED'], evaluationRun: null };
    // QA-RBR00 N1：标签按适用性区分——绑定不符/输入变化是 stale，只有“绑定当前但门禁未通过”才是 failed。
    const label = binding.bound ? 'bound'
      : binding.applicability === 'STALE' ? 'stale'
      : binding.applicability === 'UNRESOLVED' ? 'unresolved'
      : 'failed';
    return {
      releaseId: release.id,
      releaseContentDigest: release.content_digest,
      binding: label,
      applicability: binding.applicability,
      evaluationBindingDigest: binding.bindingDigest,
      staleReasons: binding.staleReasons,
      evaluationRun: binding.run,
    };
  }));
}
