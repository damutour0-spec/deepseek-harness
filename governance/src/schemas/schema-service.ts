/**
 * EAAGP-001 S4 Schema 定义与版本（精确版本 + import 固定）。
 *
 * Schema 内容仍存放在 `asset_version.schema`（唯一内容事实源）；`schema_details` 只承载方言／
 * validatorVersion 元数据，`schema_imports` 固定精确版本与 digest。创建 Schema 复用冻结链
 * （秘密扫描、精确版本、租户隔离），不在本模块另造一套内容存储。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import { freezeAssetVersion } from '../asset-production.js';
import { recordFrozenAssetVersionFacts } from '../asset-lifecycle.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope,
} from '../assets/identity.js';
import { assetView } from '../assets/access.js';
import {
  asString, auditSuccess, bodyOf, iso, ownedAsset, queryOf, withTransaction,
} from '../slices/shared.js';
import { SCHEMA_DIALECTS, SCHEMA_DIALECT_VERSIONS, CURRENT_SCHEMA_VALIDATOR_VERSION } from './validator.js';
import { computeSchemaImportClosure } from './import-resolver.js';

export function schemaDetailView(row: any): Record<string, unknown> {
  return {
    schemaId: row.asset_id,
    tenantId: row.tenant_id,
    dialect: row.dialect,
    dialectVersion: row.dialect_version,
    validatorVersion: row.validator_version,
    revision: Number(row.revision ?? 1),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** 冻结 Schema 版本，并在同一事务里记下 FROZEN 生命周期事实。类型列由冻结路径按种子写入。 */
async function freezeSchemaAssetVersion(client: Parameters<typeof freezeAssetVersion>[0], req: any, input: Parameters<typeof freezeAssetVersion>[1]) {
  const frozen = await freezeAssetVersion(client, input);
  const facts = await recordFrozenAssetVersionFacts(client, req, frozen.id, 'schema version frozen from the asset_type seed');
  if (!facts) {
    throw assetError(500, 'SCHEMA_LIFECYCLE_UNRECORDED', `schema version ${frozen.id} did not record a FROZEN lifecycle fact`);
  }
  return frozen;
}

function normalizeImportInput(raw: unknown): Array<{ versionId: string; required: boolean; importedDigest?: string }> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw assetError(422, 'SCHEMA_IMPORTS_INVALID', 'imports must be an array');
  if (raw.length > 100) throw assetError(422, 'SCHEMA_IMPORTS_TOO_MANY', 'at most 100 imports are supported');
  return raw.map((item) => {
    if (typeof item === 'string') return { versionId: item.trim(), required: true };
    if (!item || typeof item !== 'object') throw assetError(422, 'SCHEMA_IMPORTS_INVALID', 'each import must be a version id or object');
    const versionId = typeof (item as any).versionId === 'string' ? (item as any).versionId.trim()
      : typeof (item as any).importedVersionId === 'string' ? (item as any).importedVersionId.trim() : '';
    if (!versionId) throw assetError(422, 'SCHEMA_IMPORT_TARGET_REQUIRED', 'each import requires versionId');
    return { versionId, required: (item as any).required !== false, importedDigest: typeof (item as any).importedDigest === 'string' ? (item as any).importedDigest : undefined };
  });
}

/** `POST /api/v1/schemas` */
export async function createSchema(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.schemaValidate, resourceType: 'schema', resourceId: typeof body.id === 'string' ? body.id : undefined };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  if (scope !== null && !scope.length) throw assetError(403, 'TENANT_MEMBERSHIP_REQUIRED', 'the caller has no tenant membership');
  const id = asString(body.id, 'SCHEMA_ID_REQUIRED', 'id', { max: 128 });
  const version = asString(body.version, 'SCHEMA_VERSION_REQUIRED', 'version', { max: 64 });
  if (/^(latest|stable)$/i.test(version)) throw assetError(400, 'IMMUTABLE_VERSION_REQUIRED', 'an explicit immutable version is required');
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : id;
  if (!body.schema || typeof body.schema !== 'object' || Array.isArray(body.schema)) throw assetError(422, 'SCHEMA_CONTENT_REQUIRED', 'schema must be a JSON object');
  const dialect = typeof body.dialect === 'string' && body.dialect.trim() ? body.dialect.trim() : 'json-schema';
  if (!(SCHEMA_DIALECTS as readonly string[]).includes(dialect)) throw assetError(422, 'SCHEMA_DIALECT_INVALID', `dialect must be one of ${SCHEMA_DIALECTS.join('/')}`);
  const dialectVersion = typeof body.dialectVersion === 'string' && body.dialectVersion.trim() ? body.dialectVersion.trim() : '2020-12';
  if (!(SCHEMA_DIALECT_VERSIONS as readonly string[]).includes(dialectVersion)) throw assetError(422, 'SCHEMA_DIALECT_VERSION_INVALID', `dialectVersion must be one of ${SCHEMA_DIALECT_VERSIONS.join('/')}`);
  const imports = normalizeImportInput(body.imports);
  const tenantId = scope === null ? (typeof body.tenantId === 'string' && body.tenantId.trim() ? body.tenantId.trim() : 'default') : scope[0];
  const actor = req?.auth?.userId ?? 'dev';
  const versionId = `${id}@${version}`;

  return withTransaction(pool, async (client) => {
    const existing = (await client.query('SELECT id FROM asset_definition WHERE id=$1', [id])).rows[0];
    if (existing) throw assetError(409, 'SCHEMA_ALREADY_EXISTS', `asset ${id} already exists`);
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license, revision)
       VALUES ($1,'Schema',$2,$3,$4,'active','schema','[]','{}',NULL,1)`,
      [id, name, actor, tenantId],
    );
    const frozen = await freezeSchemaAssetVersion(client, req, {
      assetId: id,
      version,
      content: { schema: body.schema, deps: [], acl: {}, source: { dialect, dialectVersion, governance: 'S4' } },
      createdBy: actor,
    });
    const details = (await client.query(
      `INSERT INTO schema_details (asset_id, tenant_id, dialect, dialect_version, validator_version, revision, created_by)
       VALUES ($1,$2,$3,$4,$5,1,$6) RETURNING *`,
      [id, tenantId, dialect, dialectVersion, CURRENT_SCHEMA_VALIDATOR_VERSION, actor],
    )).rows[0];
    const importViews = [];
    for (const item of imports) {
      if (item.versionId === versionId) throw assetError(422, 'SCHEMA_IMPORT_SELF', 'a schema version cannot import itself');
      const imported = (await client.query(
        `SELECT av.*, ad.kind FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
        [item.versionId],
      )).rows[0];
      if (!imported) throw assetError(422, 'SCHEMA_IMPORT_TARGET_NOT_FOUND', `imported version ${item.versionId} not found`);
      if (String(imported.kind).toLowerCase() !== 'schema') throw assetError(422, 'SCHEMA_IMPORT_TARGET_INVALID', 'importedVersionId must reference a schema asset version');
      if (imported.status === 'DEPRECATED') throw assetError(409, 'ASSET_VERSION_DEPRECATED', `imported version ${item.versionId} is deprecated`);
      const importedDigest = item.importedDigest ?? String(imported.content_digest ?? '');
      if (!importedDigest) throw assetError(422, 'SCHEMA_IMPORT_DIGEST_REQUIRED', 'imported version has no content digest');
      if (importedDigest !== imported.content_digest) throw assetError(409, 'SCHEMA_IMPORT_DIGEST_MISMATCH', 'importedDigest does not match the registered version digest');
      const inserted = (await client.query(
        `INSERT INTO schema_imports (id, tenant_id, schema_version_id, imported_version_id, imported_digest, required, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (schema_version_id, imported_version_id) DO NOTHING
         RETURNING *`,
        [`simp_${digestContent([versionId, item.versionId]).slice(7, 31)}`, tenantId, versionId, item.versionId, importedDigest, item.required, actor],
      )).rows[0];
      if (inserted) importViews.push({ importedVersionId: item.versionId, importedDigest, required: item.required });
    }
    const closure = await computeSchemaImportClosure(client, versionId);
    if (closure.cycles.length) throw assetError(400, 'SCHEMA_IMPORT_CYCLE', 'the initial imports form a cycle', { cyclePath: closure.cycles[0].path });
    await auditSuccess(client, req, {
      tenantId,
      action: ASSET_ACTIONS.schemaValidate,
      resourceType: 'schema',
      resourceId: id,
      reasonCode: 'SCHEMA_CREATED',
      payload: { schemaId: id, version, versionId, dialect, dialectVersion, imports: importViews, contentDigest: frozen.content_digest },
    });
    return {
      ...schemaDetailView(details),
      asset: assetView({ ...frozen, asset_id: id, tenant_id: tenantId, kind: 'Schema', canonical_kind: 'schema' }, { accessSource: 'OWNER' }),
      versionId,
      contentDigest: frozen.content_digest,
      imports: importViews,
      importClosureDigest: closure.closureDigest,
    };
  });
}

/** `POST /api/v1/schemas/:id/versions`：新增精确版本（复用冻结链 + import 固定）。 */
export async function createSchemaVersion(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const schemaAssetId = String(req.params.id);
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.versionFreeze, resourceType: 'schema', resourceId: schemaAssetId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const asset = await ownedAsset(pool, schemaAssetId, scope, ctx, ['schema']);
  const version = asString(body.version, 'SCHEMA_VERSION_REQUIRED', 'version', { max: 64 });
  if (/^(latest|stable)$/i.test(version)) throw assetError(400, 'IMMUTABLE_VERSION_REQUIRED', 'an explicit immutable version is required');
  if (!body.schema || typeof body.schema !== 'object' || Array.isArray(body.schema)) throw assetError(422, 'SCHEMA_CONTENT_REQUIRED', 'schema must be a JSON object');
  const imports = normalizeImportInput(body.imports);
  const versionId = `${asset.id}@${version}`;
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const existing = (await client.query('SELECT id FROM asset_version WHERE id=$1', [versionId])).rows[0];
    if (existing) throw assetError(409, 'SCHEMA_VERSION_ALREADY_EXISTS', `schema version ${versionId} already exists`);
    const frozen = await freezeSchemaAssetVersion(client, req, {
      assetId: asset.id,
      version,
      content: { schema: body.schema, deps: [], acl: {}, source: { governance: 'S4', revision: true } },
      createdBy: actor,
    });
    for (const item of imports) {
      if (item.versionId === versionId) throw assetError(422, 'SCHEMA_IMPORT_SELF', 'a schema version cannot import itself');
      const imported = (await client.query(
        `SELECT av.*, ad.kind FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
        [item.versionId],
      )).rows[0];
      if (!imported) throw assetError(422, 'SCHEMA_IMPORT_TARGET_NOT_FOUND', `imported version ${item.versionId} not found`);
      if (String(imported.kind).toLowerCase() !== 'schema') throw assetError(422, 'SCHEMA_IMPORT_TARGET_INVALID', 'importedVersionId must reference a schema asset version');
      if (imported.status === 'DEPRECATED') throw assetError(409, 'ASSET_VERSION_DEPRECATED', `imported version ${item.versionId} is deprecated`);
      const importedDigest = item.importedDigest ?? String(imported.content_digest ?? '');
      if (!importedDigest || importedDigest !== imported.content_digest) throw assetError(409, 'SCHEMA_IMPORT_DIGEST_MISMATCH', 'importedDigest does not match the registered version digest');
      await client.query(
        `INSERT INTO schema_imports (id, tenant_id, schema_version_id, imported_version_id, imported_digest, required, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (schema_version_id, imported_version_id) DO NOTHING`,
        [`simp_${digestContent([versionId, item.versionId]).slice(7, 31)}`, asset.tenant_id, versionId, item.versionId, importedDigest, item.required, actor],
      );
    }
    const closure = await computeSchemaImportClosure(client, versionId);
    if (closure.cycles.length) throw assetError(400, 'SCHEMA_IMPORT_CYCLE', 'the initial imports form a cycle', { cyclePath: closure.cycles[0].path });
    const details = (await client.query(
      `UPDATE schema_details SET revision=revision+1, updated_at=now() WHERE asset_id=$1 RETURNING *`,
      [asset.id],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.versionFreeze,
      resourceType: 'schema',
      resourceId: asset.id,
      reasonCode: 'SCHEMA_VERSION_CREATED',
      payload: { schemaId: asset.id, version, versionId, contentDigest: frozen.content_digest, imports },
    });
    return {
      ...(details ? schemaDetailView(details) : { schemaId: asset.id }),
      versionId,
      contentDigest: frozen.content_digest,
      importClosureDigest: closure.closureDigest,
      imports,
    };
  });
}

/** `GET /api/v1/schemas/:id` */
export async function getSchema(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const schemaId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'schema', resourceId: schemaId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const asset = await ownedAsset(pool, schemaId, scope, ctx, ['schema']);
  const details = (await pool.query('SELECT * FROM schema_details WHERE asset_id=$1', [schemaId])).rows[0];
  const versions = (await pool.query(
    `SELECT id, version, content_digest, status, created_at FROM asset_version WHERE asset_id=$1 ORDER BY created_at DESC`,
    [schemaId],
  )).rows;
  const validations = (await pool.query(
    'SELECT count(*)::int AS n FROM schema_validations WHERE subject_version_id = ANY($1::text[])',
    [versions.map((row) => row.id)],
  )).rows[0];
  const bindings = (await pool.query(
    'SELECT count(*)::int AS n FROM schema_field_bindings WHERE schema_version_id = ANY($1::text[])',
    [versions.map((row) => row.id)],
  )).rows[0];
  return {
    ...(details ? schemaDetailView(details) : { schemaId, dialect: 'json-schema', dialectVersion: '2020-12', validatorVersion: CURRENT_SCHEMA_VALIDATOR_VERSION }),
    asset: assetView(asset, { accessSource: 'OWNER' }),
    currentVersionId: asset.current_version ? `${asset.id}@${asset.current_version}` : null,
    versions: versions.map((row) => ({
      versionId: row.id, version: row.version, contentDigest: row.content_digest,
      lifecycleStatus: row.status ?? 'ACTIVE', consumable: row.status !== 'DEPRECATED', createdAt: iso(row.created_at),
    })),
    validationCount: Number(validations?.n ?? 0),
    fieldBindingCount: Number(bindings?.n ?? 0),
  };
}

/** `GET /api/v1/schemas` */
export async function listSchemas(pool: Pool, req: any): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetList, resourceType: 'schema' };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const args: unknown[] = [];
  const where: string[] = [];
  if (scope !== null) {
    if (!scope.length) return { items: [], nextCursor: null };
    args.push(scope);
    where.push(`sd.tenant_id = ANY($${args.length}::text[])`);
  }
  if (typeof query.q === 'string' && query.q.trim()) {
    args.push(`%${query.q.trim().replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
    where.push(`ad.name ILIKE $${args.length} ESCAPE '\\'`);
  }
  const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 100);
  args.push(limit + 1);
  const rows = (await pool.query(
    `SELECT sd.*, ad.name, ad.status AS asset_status FROM schema_details sd
       JOIN asset_definition ad ON ad.id = sd.asset_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY sd.asset_id LIMIT $${args.length}`,
    args,
  )).rows;
  return {
    items: rows.slice(0, limit).map((row) => ({ ...schemaDetailView(row), name: row.name, assetStatus: row.asset_status })),
    nextCursor: rows.length > limit ? String(rows[limit - 1]?.asset_id ?? '') : null,
  };
}
