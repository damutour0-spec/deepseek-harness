/**
 * EAAGP-PHASE2-P0 / P0-3：Ontology Compiler/Validator 最小 API。
 *
 * 范围（Task Order P0-3 交付 5）：
 *   - 编译 / 校验（纯计算，不落库）；
 *   - 保存 Ontology 草稿（asset_drafts）、编译草稿并持久化 compiled JSON、读取草稿/compiled JSON。
 * 复用 P0-2：
 *   - `asset_type`/`asset_type_schema` 注册状态与 limits（`assertAssetTypeRegistered` /
 *     `resolveTypeSchemaVersion`，fail-closed；不覆盖已注册 schema）；
 *   - `requireAssetPermission`（VIEW/EDIT + 租户隔离 + 拒绝审计）。
 *
 * 明确不做：
 *   - 不接 ERP/MCP、不执行 Action/Rule、不写 asset_version/Manifest/节点/UI（P0-4/P0-5/P0-7）；
 *   - 本卡 API 不是冻结入口：冻结由 P0-4 的 freeze adapter 基于 compiled JSON/digest 实现；
 *   - 不写 `asset_audit_event` 的 ontology 业务审计（P0-4 冻结/发布路径补；本卡只复用权限拒绝审计）。
 *
 * 契约：docs/contracts/phase2-ontology-contract.md §11。
 */
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler } from './assets/audit-service.js';
import { assetError } from './assets/identity.js';
import { requireAssetPermission } from './asset-permission.js';
import { compileOntology, type OntologyValidationReport } from './ontology-compiler.js';
import {
  ONTOLOGY_ERROR_CODES,
  firstError,
  type OntologyDiagnostic,
} from './ontology-diagnostics.js';
import {
  ONTOLOGY_COMPILED_BYTES_LIMIT,
  ONTOLOGY_COMPILER_VERSION,
  ONTOLOGY_SCHEMA_VERSION,
  ONTOLOGY_SOURCE_BYTES_LIMIT,
} from './ontology-schema.js';
import type { OntologyCompiledDocument, OntologyDependencySnapshot } from './ontology-types.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

interface OntologyTypeLimits {
  sourceBytes: number;
  compiledBytes: number;
  maxObjects?: number;
  maxRules?: number;
}

const DRAFT_CONTENT_VERSION = 'eaagp.ontology.draft/v1';

function sha256Hex(payload: string | Buffer): string {
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function callerTenantId(req: any): string {
  const auth = req?.auth ?? {};
  if (isNonEmptyString(auth.defaultTenantId)) return auth.defaultTenantId.trim();
  if (Array.isArray(auth.tenantIds) && isNonEmptyString(auth.tenantIds[0])) return auth.tenantIds[0].trim();
  if (isNonEmptyString(auth.tenantId)) return auth.tenantId.trim();
  if (isNonEmptyString(auth.serviceTenantId)) return auth.serviceTenantId.trim();
  return 'platform';
}

function actorId(req: any): string {
  const auth = req?.auth ?? {};
  for (const key of ['userId', 'serviceId', 'nodeId'] as const) {
    if (isNonEmptyString(auth[key])) return auth[key].trim();
  }
  return process.env.AUTH_DISABLED === 'true' ? 'dev' : 'anonymous';
}

/** 复用 P0-2 Registry：类型必须已注册/启用、schemaVersion 必须显式存在；返回 limits。 */
async function resolveOntologyRegistryEntry(db: Db): Promise<OntologyTypeLimits> {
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

function normalizeDependencySnapshot(value: unknown): OntologyDependencySnapshot | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, 'dependencies must be an object');
  }
  const snapshot = value as Record<string, unknown>;
  if (snapshot.tools !== undefined && !Array.isArray(snapshot.tools)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, 'dependencies.tools must be an array');
  }
  if (snapshot.ontologies !== undefined && !Array.isArray(snapshot.ontologies)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, 'dependencies.ontologies must be an array');
  }
  return {
    tenantId: isNonEmptyString(snapshot.tenantId) ? snapshot.tenantId.trim() : undefined,
    tools: Array.isArray(snapshot.tools) ? snapshot.tools as any : [],
    ontologies: Array.isArray(snapshot.ontologies) ? snapshot.ontologies as any : [],
  };
}

function normalizeSource(value: unknown, limit: number): string {
  if (!isNonEmptyString(value)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DRAFT_SOURCE_REQUIRED, 'source must be a non-empty YAML string', { field: 'source' });
  }
  const bytes = Buffer.byteLength(value, 'utf8');
  if (bytes > limit) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DRAFT_SOURCE_TOO_LARGE, `source is ${bytes} bytes, exceeding the limit of ${limit} bytes`, { bytes, limit });
  }
  return value;
}

function compileOptions(input: {
  tenantId: string;
  assetId?: string;
  dependencies?: OntologyDependencySnapshot;
  limits: OntologyTypeLimits;
  toolRefAllowlist?: readonly string[];
}) {
  return {
    compilerVersion: ONTOLOGY_COMPILER_VERSION,
    tenantId: input.tenantId,
    assetId: input.assetId,
    dependencySnapshot: input.dependencies,
    toolRefAllowlist: input.toolRefAllowlist,
    sourceBytesLimit: input.limits.sourceBytes,
    compiledBytesLimit: input.limits.compiledBytes,
    maxObjects: input.limits.maxObjects,
    maxRules: input.limits.maxRules,
  };
}

function reportView(report: OntologyValidationReport): Record<string, unknown> {
  return {
    apiVersion: report.apiVersion,
    kind: report.kind,
    schemaVersion: report.schemaVersion,
    validatorId: report.validatorId,
    compilerId: report.compilerId,
    compilerVersion: report.compilerVersion,
    valid: report.valid,
    readyForBuild: report.readyForBuild,
    layers: report.layers,
    diagnostics: report.diagnostics,
    counts: report.counts,
    sourceDigest: report.sourceDigest,
    compiledDigest: report.compiledDigest,
    contentDigest: report.contentDigest,
    toolRefs: report.toolRefs,
    dependencyClosure: report.dependencyClosure,
  };
}

function compileFailure(report: OntologyValidationReport): never {
  const first = firstError(report.diagnostics);
  const error = assetError(
    422,
    first?.code ?? ONTOLOGY_ERROR_CODES.COMPILE_NOT_READY,
    first?.message ?? 'ontology is not ready for build',
    { report: reportView(report), firstError: first },
  );
  throw error;
}

/** 编译/校验（纯计算）：不要求资产上下文，但要求已认证租户（用于跨租户依赖判定）。 */
async function statelessCompile(db: Db, req: any, mode: 'compile' | 'validate'): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const registry = await resolveOntologyRegistryEntry(db);
  const source = normalizeSource(body.source, registry.sourceBytes);
  const dependencies = normalizeDependencySnapshot(body.dependencies ?? body.dependencySnapshot);
  const allowlist = Array.isArray(body.toolRefAllowlist)
    ? body.toolRefAllowlist.filter(isNonEmptyString).map((item) => item.trim())
    : undefined;
  const result = compileOntology({ source }, compileOptions({
    tenantId: callerTenantId(req),
    assetId: isNonEmptyString(body.assetId) ? body.assetId.trim() : undefined,
    dependencies,
    limits: registry,
    toolRefAllowlist: allowlist,
  }));

  if (mode === 'validate') {
    return { valid: result.report.valid, readyForBuild: result.report.readyForBuild, report: reportView(result.report) };
  }
  if (!result.report.readyForBuild) compileFailure(result.report);
  return {
    report: reportView(result.report),
    compiled: result.compiled,
    compiledJson: result.compiledJson,
  };
}

/** 校验资产是 Ontology 类型（不在非 ontology 资产上写 ontology 草稿）。 */
async function loadOntologyAsset(pool: Pool, req: any, action: string, level: 'VIEW' | 'EDIT'): Promise<{ asset: any; tenantId: string }> {
  const assetId = String(req.params.assetId);
  const access = await requireAssetPermission(pool, req, {
    assetId,
    level,
    action,
    resourceType: 'asset_definition',
    resourceId: assetId,
  });
  const typeCode = String(
    access.asset?.asset_type_code ?? access.asset?.canonical_kind ?? access.asset?.effective_canonical_kind ?? '',
  ).trim().toLowerCase();
  if (typeCode !== 'ontology') {
    throw assetError(422, ONTOLOGY_ERROR_CODES.ASSET_TYPE_MISMATCH, `asset ${assetId} is not an ontology asset`, {
      assetId,
      assetTypeCode: typeCode,
      expected: 'ontology',
    });
  }
  return { asset: access.asset, tenantId: access.tenantId };
}

function draftIdOf(value: unknown): string {
  return isNonEmptyString(value) ? value.trim() : `ontdraft.${randomUUID()}`;
}

function draftContent(source: string, dependencies: OntologyDependencySnapshot | undefined, message?: string): Record<string, unknown> {
  return {
    contentVersion: DRAFT_CONTENT_VERSION,
    schemaVersion: ONTOLOGY_SCHEMA_VERSION,
    source: { yaml: source, contentType: 'application/yaml' },
    dependencies: dependencies ?? null,
    sourceDigest: sha256Hex(Buffer.from(source, 'utf8')),
    compiled: null,
    compiledDigest: null,
    contentDigest: null,
    compilerVersion: null,
    report: null,
    message: message ?? null,
    updatedAt: new Date().toISOString(),
  };
}

function draftView(row: any, options: { includeCompiled?: boolean } = {}): Record<string, unknown> {
  const content = (row?.content && typeof row.content === 'object') ? row.content as Record<string, any> : {};
  const view: Record<string, unknown> = {
    draftId: row.id,
    assetId: row.asset_id,
    revision: row.revision,
    schemaVersion: content.schemaVersion ?? row.schema_version ?? ONTOLOGY_SCHEMA_VERSION,
    source: content.source ?? null,
    sourceDigest: content.sourceDigest ?? null,
    compiledDigest: content.compiledDigest ?? null,
    contentDigest: content.contentDigest ?? null,
    compilerVersion: content.compilerVersion ?? null,
    hasCompiled: Boolean(content.compiled),
    layers: content.report?.layers ?? null,
    diagnostics: Array.isArray(content.report?.diagnostics) ? content.report.diagnostics.slice(0, 200) : [],
    message: content.message ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
    updatedBy: row.updated_by ?? null,
  };
  if (options.includeCompiled) view.compiled = content.compiled ?? null;
  return view;
}

async function createDraft(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const { tenantId } = await loadOntologyAsset(pool, req, 'ast.draft.create', 'EDIT');
  const registry = await resolveOntologyRegistryEntry(pool);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const source = normalizeSource(body.source, registry.sourceBytes);
  const dependencies = normalizeDependencySnapshot(body.dependencies);
  const draftId = draftIdOf(body.draftId);
  const content = draftContent(source, dependencies, isNonEmptyString(body.message) ? body.message.trim() : undefined);
  const result = await pool.query(
    `INSERT INTO asset_drafts (id, asset_id, base_version_id, content, revision, updated_by, asset_type_code, schema_version)
     VALUES ($1,$2,$3,$4::jsonb,1,$5,'ontology',$6)
     ON CONFLICT (id) DO NOTHING
     RETURNING *`,
    [draftId, String(req.params.assetId), null, JSON.stringify(content), actorId(req), ONTOLOGY_SCHEMA_VERSION],
  );
  if (!result.rows[0]) {
    throw assetError(409, ONTOLOGY_ERROR_CODES.DRAFT_CONFLICT, `ontology draft ${draftId} already exists`, { draftId });
  }
  return { draft: draftView(result.rows[0]), tenantId };
}

async function updateDraft(pool: Pool, req: any): Promise<Record<string, unknown>> {
  await loadOntologyAsset(pool, req, 'ast.draft.update', 'EDIT');
  const registry = await resolveOntologyRegistryEntry(pool);
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(body.revision)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DRAFT_REVISION_REQUIRED, 'revision (integer) is required for optimistic locking', { field: 'revision' });
  }
  const source = normalizeSource(body.source, registry.sourceBytes);
  const dependencies = normalizeDependencySnapshot(body.dependencies);
  const content = draftContent(source, dependencies, isNonEmptyString(body.message) ? body.message.trim() : undefined);
  const result = await pool.query(
    `UPDATE asset_drafts SET content=$3::jsonb, revision=revision+1, updated_at=now(), updated_by=$4
      WHERE id=$1 AND asset_id=$2 AND revision=$5 RETURNING *`,
    [String(req.params.draftId), String(req.params.assetId), JSON.stringify(content), actorId(req), body.revision],
  );
  if (!result.rows[0]) {
    throw assetError(409, ONTOLOGY_ERROR_CODES.DRAFT_REVISION_CONFLICT, 'draft was modified by another writer or does not exist', {
      draftId: String(req.params.draftId),
      revision: body.revision,
    });
  }
  return { draft: draftView(result.rows[0]) };
}

async function compileDraft(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const { asset, tenantId } = await loadOntologyAsset(pool, req, 'ast.draft.update', 'EDIT');
  const registry = await resolveOntologyRegistryEntry(pool);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const draftId = String(req.params.draftId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const draft = (await client.query('SELECT * FROM asset_drafts WHERE id=$1 AND asset_id=$2 FOR UPDATE', [draftId, asset.id])).rows[0];
    if (!draft) throw assetError(404, ONTOLOGY_ERROR_CODES.DRAFT_NOT_FOUND, `ontology draft ${draftId} not found`, { draftId });
    const content = (draft.content && typeof draft.content === 'object') ? draft.content as Record<string, any> : {};
    const source = content.source?.yaml;
    if (!isNonEmptyString(source)) {
      throw assetError(422, ONTOLOGY_ERROR_CODES.DRAFT_SOURCE_REQUIRED, 'draft has no saved YAML source; save the source before compiling', { draftId });
    }
    const dependencies = normalizeDependencySnapshot(body.dependencies ?? content.dependencies);
    const result = compileOntology({ source }, compileOptions({
      tenantId,
      assetId: asset.id,
      dependencies,
      limits: registry,
    }));
    if (!result.report.readyForBuild) compileFailure(result.report);

    if (content.compiledDigest === result.report.compiledDigest && content.compiled) {
      await client.query('COMMIT');
      return {
        draft: draftView(draft),
        idempotentReplay: true,
        report: reportView(result.report),
        compiled: content.compiled,
        compiledDigest: content.compiledDigest,
      };
    }

    const nextContent: Record<string, unknown> = {
      ...content,
      schemaVersion: ONTOLOGY_SCHEMA_VERSION,
      source: { yaml: source, contentType: 'application/yaml' },
      dependencies: dependencies ?? null,
      sourceDigest: result.report.sourceDigest,
      compiledDigest: result.report.compiledDigest,
      contentDigest: result.report.compiledDigest,
      compilerVersion: result.report.compilerVersion,
      compiled: result.compiled,
      report: reportView(result.report),
      updatedAt: new Date().toISOString(),
    };
    const updated = (await client.query(
      'UPDATE asset_drafts SET content=$3::jsonb, revision=revision+1, updated_at=now(), updated_by=$4 WHERE id=$1 AND asset_id=$2 RETURNING *',
      [draftId, asset.id, JSON.stringify(nextContent), actorId(req)],
    )).rows[0];
    await client.query('COMMIT');
    return {
      draft: draftView(updated),
      idempotentReplay: false,
      report: reportView(result.report),
      compiled: result.compiled,
      compiledJson: result.compiledJson,
      compiledDigest: result.report.compiledDigest,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function readDraft(pool: Pool, req: any): Promise<Record<string, unknown>> {
  await loadOntologyAsset(pool, req, 'ast.asset.read', 'VIEW');
  const row = (await pool.query('SELECT * FROM asset_drafts WHERE id=$1 AND asset_id=$2', [String(req.params.draftId), String(req.params.assetId)])).rows[0];
  if (!row) throw assetError(404, ONTOLOGY_ERROR_CODES.DRAFT_NOT_FOUND, `ontology draft ${String(req.params.draftId)} not found`);
  return { draft: draftView(row) };
}

async function readCompiled(pool: Pool, req: any): Promise<Record<string, unknown>> {
  await loadOntologyAsset(pool, req, 'ast.asset.read', 'VIEW');
  const row = (await pool.query('SELECT * FROM asset_drafts WHERE id=$1 AND asset_id=$2', [String(req.params.draftId), String(req.params.assetId)])).rows[0];
  if (!row) throw assetError(404, ONTOLOGY_ERROR_CODES.DRAFT_NOT_FOUND, `ontology draft ${String(req.params.draftId)} not found`);
  const content = (row.content && typeof row.content === 'object') ? row.content as Record<string, any> : {};
  if (!content.compiled) {
    throw assetError(404, ONTOLOGY_ERROR_CODES.COMPILED_NOT_FOUND, `ontology draft ${String(req.params.draftId)} has no compiled JSON yet; compile it first`, {
      draftId: String(req.params.draftId),
      revision: row.revision,
    });
  }
  return {
    assetId: row.asset_id,
    draftId: row.id,
    revision: row.revision,
    schemaVersion: content.schemaVersion ?? ONTOLOGY_SCHEMA_VERSION,
    compilerVersion: content.compilerVersion ?? null,
    sourceDigest: content.sourceDigest ?? null,
    compiledDigest: content.compiledDigest ?? null,
    contentDigest: content.contentDigest ?? content.compiledDigest ?? null,
    layers: content.report?.layers ?? null,
    compiled: content.compiled as OntologyCompiledDocument,
  };
}

export function registerOntologyRoutes(app: FastifyInstance, pool: Pool): void {
  // 纯计算：校验/编译（不落库）。需要已认证会话（全局 onRequest）与已注册的 ontology 类型/schema。
  app.post('/api/v1/ontologies/validate', assetRouteHandler(pool, (req) => statelessCompile(pool, req, 'validate')));
  app.post('/api/v1/ontologies/compile', assetRouteHandler(pool, (req) => statelessCompile(pool, req, 'compile')));

  // 草稿（authoring 当前态；不是 AssetVersion，不产生可冻结版本）。
  app.post('/api/v1/assets/:assetId/ontology-drafts', assetRouteHandler(pool, (req) => createDraft(pool, req)));
  app.put('/api/v1/assets/:assetId/ontology-drafts/:draftId', assetRouteHandler(pool, (req) => updateDraft(pool, req)));
  app.post('/api/v1/assets/:assetId/ontology-drafts/:draftId/compile', assetRouteHandler(pool, (req) => compileDraft(pool, req)));
  app.get('/api/v1/assets/:assetId/ontology-drafts/:draftId', assetRouteHandler(pool, (req) => readDraft(pool, req)));
  app.get('/api/v1/assets/:assetId/ontology-drafts/:draftId/compiled', assetRouteHandler(pool, (req) => readCompiled(pool, req)));
}

export type { OntologyDiagnostic };
