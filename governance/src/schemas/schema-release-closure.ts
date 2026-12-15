/**
 * ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE：Schema 的 Release 闭包（Release/Manifest 引用事实）。
 *
 * Schema 不是 SessionManifest 条目（种子 `manifest_type=NULL`、`delivery_channels=[]`），
 * 不直接向节点下发。它进入可消费 Release 的方式是 Release 闭包引用：
 *   - seed              ：`asset_type.code='schema'` 与其 `eaagp.schema/v1` 种子行
 *                         （dialect=`json-schema`、dialectVersion=`2020-12`）；
 *   - exactVersion      ：被引用的精确 Schema AssetVersion（`assetVersionId` / `version`，
 *                         拒绝 latest/stable）；
 *   - identity          ：治理身份 `assetId@exactVersion` 与定义租户；
 *   - contentIntegrity  ：`asset_version.content_digest`，并按冻结信封公式复算一致；
 *   - importClosure     ：`schema_imports` 精确边；每条边的 `imported_digest` 必须等于
 *                         被导入版本的 `content_digest`，自导入被拒绝，环被拒绝。
 *
 * 本模块只读 DB 事实并产出/校验引用闭包；不重做种子迁移、不改冻结写入、不改旧 Digest、
 * 不改 node-agent。Release 条目类型是治理面 `SCHEMA`，不进入 SessionManifest。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, principalIdOf,
} from '../assets/identity.js';
import { ownedAsset, queryOf, visibleVersion } from '../slices/shared.js';
import { computeSchemaImportClosure } from './import-resolver.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const SCHEMA_RELEASE_ENTRY_TYPE = 'SCHEMA';
export const SCHEMA_RELEASE_ENTRY_DELIVERY = 'CONFIG';
export const SCHEMA_SEED_CODE = 'schema';
export const SCHEMA_SEED_DIALECT = 'json-schema';
export const SCHEMA_SEED_DIALECT_VERSION = '2020-12';
export const SCHEMA_RELEASE_ALGORITHM_VERSION = 'schema-release-closure-v1';

export const SCHEMA_RELEASE_CLOSURE_FIELDS = Object.freeze([
  'seed',
  'exactVersion',
  'identity',
  'contentIntegrity',
  'importClosure',
] as const);
export type SchemaReleaseClosureField = (typeof SCHEMA_RELEASE_CLOSURE_FIELDS)[number];

export const SCHEMA_RELEASE_ERROR_CODES = Object.freeze({
  CLOSURE_INCOMPLETE: 'SCHEMA_RELEASE_CLOSURE_INCOMPLETE',
  SEED_MISSING: 'SCHEMA_SEED_MISSING',
  SEED_DIALECT_MISMATCH: 'SCHEMA_SEED_DIALECT_MISMATCH',
  SEED_MANIFEST_TYPE_INVALID: 'SCHEMA_SEED_MANIFEST_TYPE_INVALID',
  SEED_DELIVERY_CHANNEL_INVALID: 'SCHEMA_SEED_DELIVERY_CHANNEL_INVALID',
  VERSION_NOT_FOUND: 'SCHEMA_VERSION_NOT_FOUND',
  TARGET_INVALID: 'SCHEMA_RELEASE_TARGET_INVALID',
  TENANT_MISMATCH: 'SCHEMA_RELEASE_TENANT_MISMATCH',
  READ_TARGET_INVALID: 'SCHEMA_RELEASE_READ_TARGET_INVALID',
  CONTENT_INTEGRITY_INVALID: 'SCHEMA_RELEASE_CONTENT_INTEGRITY_INVALID',
  VERSION_CONFLICT: 'SCHEMA_RELEASE_VERSION_CONFLICT',
  IMPORT_SELF: 'SCHEMA_IMPORT_SELF',
  IMPORT_DIGEST_MISMATCH: 'SCHEMA_IMPORT_DIGEST_MISMATCH',
  IMPORT_TARGET_NOT_FOUND: 'SCHEMA_IMPORT_TARGET_NOT_FOUND',
  IMPORT_TARGET_INVALID: 'SCHEMA_IMPORT_TARGET_INVALID',
  IMPORT_CYCLE: 'SCHEMA_IMPORT_CYCLE',
  IMPORT_CLOSURE_PARTIAL: 'SCHEMA_IMPORT_CLOSURE_PARTIAL',
} as const);

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;
const FLOATING_VERSION = /^(latest|stable)$/i;
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isDigest = (value: unknown): value is string => typeof value === 'string' && DIGEST_PATTERN.test(value);
const isPlainObject = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export interface SchemaSeedRow {
  code: 'schema';
  displayName: string;
  typeSchemaVersion: string;
  contentModel: string;
  manifestType: null;
  deliveryChannels: unknown[];
  lifecyclePolicy: unknown;
  status: string;
  dialect: 'json-schema';
  dialectVersion: '2020-12';
  validatorId: string;
  typeSchemaStatus: string;
}

export interface SchemaImportRef {
  schemaVersionId: string;
  importedAssetId: string;
  importedVersionId: string;
  importedVersion: string;
  importedDigest: string;
  contentDigest: string;
  required: boolean;
}

export interface SchemaReleaseClosure {
  seed: SchemaSeedRow;
  exactVersion: { assetId: string; assetVersionId: string; version: string };
  identity: { assetId: string; assetVersionId: string; tenantId: string };
  contentIntegrity: { contentDigest: string; recomputedDigest: string; schemaVersion: string };
  importClosure: {
    algorithmVersion: string;
    closure: string[];
    closureDigest: string;
    imports: SchemaImportRef[];
    partial: boolean;
  };
}

export interface SchemaReleaseEntry {
  type: 'SCHEMA';
  ref: string;
  assetId: string;
  assetVersionId: string;
  version: string;
  digest: string;
  delivery: 'CONFIG';
  mandatory: boolean;
  metadata: Record<string, unknown>;
}

function closureIncomplete(
  missingFields: SchemaReleaseClosureField[] | string[],
  details: Record<string, unknown> = {},
): never {
  const fields = [...new Set(missingFields)];
  throw assetError(
    409,
    SCHEMA_RELEASE_ERROR_CODES.CLOSURE_INCOMPLETE,
    `schema release closure is incomplete: missing ${fields.join(', ')}`,
    { missingFields: fields, field: fields[0] ?? null, ...details },
  );
}

/** 纯函数：校验种子行（`code=schema`、`json-schema`/`2020-12`、非 SessionManifest 条目）。 */
export function assertSchemaSeedRow(seed: unknown): SchemaSeedRow {
  const s = isPlainObject(seed) ? seed : {};
  const missing: string[] = [];
  if (s.code !== SCHEMA_SEED_CODE) missing.push('code');
  if (!nonEmpty(s.typeSchemaVersion)) missing.push('typeSchemaVersion');
  if (s.dialect !== SCHEMA_SEED_DIALECT) missing.push('dialect');
  if (s.dialectVersion !== SCHEMA_SEED_DIALECT_VERSION) missing.push('dialectVersion');
  if (s.manifestType !== null) missing.push('manifestType');
  if (!Array.isArray(s.deliveryChannels) || s.deliveryChannels.length !== 0) missing.push('deliveryChannels');
  if (!nonEmpty(s.status)) missing.push('status');
  if (!nonEmpty(s.validatorId)) missing.push('validatorId');
  if (!nonEmpty(s.typeSchemaStatus)) missing.push('typeSchemaStatus');
  if (missing.length) closureIncomplete(missing.map((field) => `seed.${field}`), { seed: s });
  return {
    code: SCHEMA_SEED_CODE,
    displayName: nonEmpty(s.displayName) ? s.displayName : SCHEMA_SEED_CODE,
    typeSchemaVersion: s.typeSchemaVersion.trim(),
    contentModel: nonEmpty(s.contentModel) ? s.contentModel : 'hybrid',
    manifestType: null,
    deliveryChannels: [],
    lifecyclePolicy: s.lifecyclePolicy ?? {},
    status: s.status.trim(),
    dialect: SCHEMA_SEED_DIALECT,
    dialectVersion: SCHEMA_SEED_DIALECT_VERSION,
    validatorId: s.validatorId.trim(),
    typeSchemaStatus: s.typeSchemaStatus.trim(),
  };
}

/** 从 DB 读取 `asset_type.code=schema` 种子行；缺行或方言不符即 fail-closed。 */
export async function resolveSchemaSeedRow(db: Db): Promise<SchemaSeedRow> {
  const row = (await db.query(
    `SELECT at.code, at.display_name, at.schema_version AS type_schema_version, at.content_model,
            at.manifest_type, at.delivery_channels, at.lifecycle_policy, at.status AS type_status,
            ats.schema_version AS type_schema_row_version, ats.json_schema, ats.validator_id, ats.status AS type_schema_status
       FROM asset_type at
       LEFT JOIN asset_type_schema ats
         ON ats.asset_type_code = at.code AND ats.schema_version = at.schema_version
      WHERE at.code=$1`,
    [SCHEMA_SEED_CODE],
  )).rows[0];
  if (!row) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.SEED_MISSING,
      `schema seed row asset_type.code='${SCHEMA_SEED_CODE}' is missing`, { code: SCHEMA_SEED_CODE });
  }
  if (!nonEmpty(row.type_schema_row_version)) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.SEED_MISSING,
      `schema seed type schema for ${String(row.type_schema_version ?? '')} is missing`, {
        code: SCHEMA_SEED_CODE, typeSchemaVersion: row.type_schema_version ?? null,
      });
  }
  const jsonSchema = isPlainObject(row.json_schema) ? row.json_schema : {};
  const dialect = typeof jsonSchema['x-schema-dialect'] === 'string' ? jsonSchema['x-schema-dialect'].trim() : '';
  const dialectVersion = typeof jsonSchema['x-schema-dialect-version'] === 'string' ? jsonSchema['x-schema-dialect-version'].trim() : '';
  if (dialect !== SCHEMA_SEED_DIALECT || dialectVersion !== SCHEMA_SEED_DIALECT_VERSION) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.SEED_DIALECT_MISMATCH,
      `schema seed dialect must be ${SCHEMA_SEED_DIALECT}/${SCHEMA_SEED_DIALECT_VERSION}`, {
        code: SCHEMA_SEED_CODE, dialect: dialect || null, dialectVersion: dialectVersion || null,
      });
  }
  const manifestType = row.manifest_type === null || row.manifest_type === undefined || row.manifest_type === ''
    ? null : String(row.manifest_type);
  if (manifestType !== null) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.SEED_MANIFEST_TYPE_INVALID,
      'Schema is not a SessionManifest entry; asset_type.manifest_type must stay NULL', {
        code: SCHEMA_SEED_CODE, manifestType,
      });
  }
  const deliveryChannels = Array.isArray(row.delivery_channels) ? row.delivery_channels : [];
  if (deliveryChannels.length !== 0) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.SEED_DELIVERY_CHANNEL_INVALID,
      'Schema is not delivered to nodes; asset_type.delivery_channels must stay empty', {
        code: SCHEMA_SEED_CODE, deliveryChannels,
      });
  }
  return assertSchemaSeedRow({
    code: row.code,
    displayName: row.display_name,
    typeSchemaVersion: row.type_schema_version,
    contentModel: row.content_model,
    manifestType,
    deliveryChannels,
    lifecyclePolicy: row.lifecycle_policy,
    status: row.type_status,
    dialect,
    dialectVersion,
    validatorId: row.validator_id,
    typeSchemaStatus: row.type_schema_status,
  });
}

/**
 * 纯函数：校验 schema_imports 导入图。
 *   - 任一边自导入（schemaVersionId === importedVersionId）→ 422 SCHEMA_IMPORT_SELF；
 *   - 任意链式环（A 导入 B、B 导入 A，或更长的 A→B→C→B）→ 400 SCHEMA_IMPORT_CYCLE。
 * 因此条目层不只检查「根版本自导入」，也覆盖导入链上的自导入/环。
 */
function assertSchemaImportGraph(edges: SchemaImportRef[], rootVersionId?: string): void {
  const adjacency = new Map<string, string[]>();
  const nodes = new Set<string>();
  for (const edge of edges) {
    if (edge.schemaVersionId === edge.importedVersionId) {
      throw assetError(422, SCHEMA_RELEASE_ERROR_CODES.IMPORT_SELF,
        `schema version ${edge.schemaVersionId} cannot import itself`, {
          schemaVersionId: edge.schemaVersionId, importedVersionId: edge.importedVersionId,
        });
    }
    if (!adjacency.has(edge.schemaVersionId)) adjacency.set(edge.schemaVersionId, []);
    adjacency.get(edge.schemaVersionId)!.push(edge.importedVersionId);
    nodes.add(edge.schemaVersionId);
    nodes.add(edge.importedVersionId);
  }
  if (rootVersionId) nodes.add(rootVersionId);
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const walk = (id: string): void => {
    if (visiting.has(id)) {
      const index = stack.indexOf(id);
      throw assetError(400, SCHEMA_RELEASE_ERROR_CODES.IMPORT_CYCLE,
        'the schema import closure contains a cycle', {
          cyclePath: [...stack.slice(index >= 0 ? index : 0), id],
        });
    }
    if (visited.has(id)) return;
    visiting.add(id);
    stack.push(id);
    const next = [...(adjacency.get(id) ?? [])].sort((left, right) => left.localeCompare(right));
    for (const target of next) walk(target);
    stack.pop();
    visiting.delete(id);
    visited.add(id);
  };
  const orderedNodes = [...nodes].filter((node) => node !== rootVersionId).sort((left, right) => left.localeCompare(right));
  const starts = rootVersionId ? [rootVersionId, ...orderedNodes] : orderedNodes;
  for (const node of starts) {
    if (!visited.has(node)) walk(node);
  }
}

/** 纯函数：五项闭包字段缺任一即拒绝。 */
export function assertSchemaReleaseClosureComplete(closure: unknown): SchemaReleaseClosure {
  const c = isPlainObject(closure) ? closure as unknown as SchemaReleaseClosure : null;
  const missing: SchemaReleaseClosureField[] = [];
  let seed: SchemaSeedRow | null = null;
  try {
    seed = assertSchemaSeedRow(c?.seed);
  } catch {
    missing.push('seed');
  }
  const exactVersion = c?.exactVersion ?? null;
  if (!exactVersion
    || !nonEmpty(exactVersion.assetId)
    || !nonEmpty(exactVersion.assetVersionId)
    || !nonEmpty(exactVersion.version)
    || FLOATING_VERSION.test(exactVersion.version)
    || exactVersion.assetVersionId !== `${exactVersion.assetId}@${exactVersion.version}`) {
    missing.push('exactVersion');
  }
  const identity = c?.identity ?? null;
  if (!identity
    || !nonEmpty(identity.assetId)
    || !nonEmpty(identity.assetVersionId)
    || !nonEmpty(identity.tenantId)
    || (exactVersion && nonEmpty(exactVersion.assetId) && identity.assetId !== exactVersion.assetId)
    || (exactVersion && nonEmpty(exactVersion.assetVersionId) && identity.assetVersionId !== exactVersion.assetVersionId)) {
    missing.push('identity');
  }
  const contentIntegrity = c?.contentIntegrity ?? null;
  if (!contentIntegrity
    || !isDigest(contentIntegrity.contentDigest)
    || !isDigest(contentIntegrity.recomputedDigest)
    || contentIntegrity.contentDigest !== contentIntegrity.recomputedDigest
    || !nonEmpty(contentIntegrity.schemaVersion)
    || (seed && contentIntegrity.schemaVersion !== seed.typeSchemaVersion)) {
    missing.push('contentIntegrity');
  }
  const importClosure = c?.importClosure ?? null;
  if (!importClosure
    || !nonEmpty(importClosure.algorithmVersion)
    || !Array.isArray(importClosure.closure)
    || !isDigest(importClosure.closureDigest)
    || !Array.isArray(importClosure.imports)
    || importClosure.partial !== false) {
    missing.push('importClosure');
  } else {
    const graphEdges: SchemaImportRef[] = [];
    for (const edge of importClosure.imports) {
      if (!isPlainObject(edge)
        || !nonEmpty(edge.schemaVersionId)
        || !nonEmpty(edge.importedAssetId)
        || !nonEmpty(edge.importedVersionId)
        || !nonEmpty(edge.importedVersion)
        || !isDigest(edge.importedDigest)
        || !isDigest(edge.contentDigest)) {
        missing.push('importClosure');
        break;
      }
      if (edge.importedDigest !== edge.contentDigest) {
        throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.IMPORT_DIGEST_MISMATCH,
          `schema_imports.imported_digest does not equal imported version content_digest for ${edge.importedVersionId}`, {
            schemaVersionId: edge.schemaVersionId,
            importedVersionId: edge.importedVersionId,
            expected: edge.contentDigest,
            actual: edge.importedDigest,
          });
      }
      graphEdges.push(edge as SchemaImportRef);
    }
    if (graphEdges.length === importClosure.imports.length) {
      assertSchemaImportGraph(graphEdges, exactVersion?.assetVersionId);
    }
  }
  if (missing.length) closureIncomplete([...new Set(missing)], { closure: c ?? null });
  return c as SchemaReleaseClosure;
}

/** 纯函数：校验一个 SCHEMA Release/Manifest Entry 是否带齐种子行与 Digest 引用。 */
export function assertSchemaReleaseEntry(entry: unknown): SchemaReleaseEntry {
  const raw = isPlainObject(entry) ? entry : {};
  const metadata = isPlainObject(raw.metadata) ? raw.metadata : {};
  const missing: SchemaReleaseClosureField[] = [];
  if (raw.type !== SCHEMA_RELEASE_ENTRY_TYPE) missing.push('exactVersion');
  const version = nonEmpty(raw.version) ? raw.version.trim() : '';
  const ref = nonEmpty(raw.ref) ? raw.ref.trim() : '';
  if (!ref || !version || FLOATING_VERSION.test(version) || !nonEmpty(raw.assetVersionId)) missing.push('exactVersion');
  else if (raw.assetVersionId !== `${ref}@${version}`) missing.push('exactVersion');
  if (!nonEmpty(raw.assetId) || raw.assetId !== ref) missing.push('identity');
  if (!isDigest(raw.digest)) missing.push('contentIntegrity');
  if (metadata.contentDigest === undefined || metadata.contentDigest !== raw.digest) missing.push('contentIntegrity');
  const seed = isPlainObject(metadata.seed) ? metadata.seed : null;
  if (!seed
    || seed.code !== SCHEMA_SEED_CODE
    || !nonEmpty(seed.typeSchemaVersion)
    || seed.dialect !== SCHEMA_SEED_DIALECT
    || seed.dialectVersion !== SCHEMA_SEED_DIALECT_VERSION
    || seed.manifestType !== null
    || !nonEmpty(seed.validatorId)) {
    missing.push('seed');
  }
  if (seed && nonEmpty(seed.typeSchemaVersion)) {
    if (metadata.schemaVersion !== undefined && metadata.schemaVersion !== seed.typeSchemaVersion) missing.push('seed');
    if (metadata.dialect !== undefined && metadata.dialect !== seed.dialect) missing.push('seed');
    if (metadata.dialectVersion !== undefined && metadata.dialectVersion !== seed.dialectVersion) missing.push('seed');
  }
  const imports = metadata.imports;
  if (!Array.isArray(imports)) missing.push('importClosure');
  else {
    const graphEdges: SchemaImportRef[] = [];
    for (const edge of imports) {
      if (!isPlainObject(edge)
        || !nonEmpty(edge.schemaVersionId)
        || !nonEmpty(edge.importedAssetId)
        || !nonEmpty(edge.importedVersionId)
        || !nonEmpty(edge.importedVersion)
        || !isDigest(edge.importedDigest)
        || !isDigest(edge.contentDigest)) {
        missing.push('importClosure');
        break;
      }
      if (edge.importedDigest !== edge.contentDigest) {
        throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.IMPORT_DIGEST_MISMATCH,
          `schema entry import ${edge.importedVersionId} digest does not equal imported version content_digest`, {
            assetVersionId: raw.assetVersionId ?? null,
            importedVersionId: edge.importedVersionId,
            expected: edge.contentDigest,
            actual: edge.importedDigest,
          });
      }
      graphEdges.push(edge as SchemaImportRef);
    }
    if (graphEdges.length === imports.length) {
      assertSchemaImportGraph(graphEdges, nonEmpty(raw.assetVersionId) ? raw.assetVersionId : undefined);
    }
  }
  if (missing.length) closureIncomplete([...new Set(missing)], {
    entry: { type: raw.type ?? null, ref: raw.ref ?? null, version: raw.version ?? null },
  });
  return raw as SchemaReleaseEntry;
}

/** 纯函数：把已验证的闭包映射为 Release/Manifest `SCHEMA` 条目。 */
export function releaseEntryFromClosure(closure: SchemaReleaseClosure, options: { required?: boolean } = {}): SchemaReleaseEntry {
  const c = assertSchemaReleaseClosureComplete(closure);
  const entry: SchemaReleaseEntry = {
    type: 'SCHEMA',
    ref: c.exactVersion.assetId,
    assetId: c.exactVersion.assetId,
    assetVersionId: c.exactVersion.assetVersionId,
    version: c.exactVersion.version,
    digest: c.contentIntegrity.contentDigest,
    delivery: SCHEMA_RELEASE_ENTRY_DELIVERY,
    mandatory: options.required ?? true,
    metadata: {
      seed: {
        code: c.seed.code,
        displayName: c.seed.displayName,
        typeSchemaVersion: c.seed.typeSchemaVersion,
        contentModel: c.seed.contentModel,
        manifestType: c.seed.manifestType,
        deliveryChannels: c.seed.deliveryChannels,
        lifecyclePolicy: c.seed.lifecyclePolicy,
        status: c.seed.status,
        dialect: c.seed.dialect,
        dialectVersion: c.seed.dialectVersion,
        validatorId: c.seed.validatorId,
        typeSchemaStatus: c.seed.typeSchemaStatus,
      },
      schemaVersion: c.seed.typeSchemaVersion,
      dialect: c.seed.dialect,
      dialectVersion: c.seed.dialectVersion,
      contentDigest: c.contentIntegrity.contentDigest,
      importClosureDigest: c.importClosure.closureDigest,
      imports: c.importClosure.imports,
    },
  };
  return assertSchemaReleaseEntry(entry);
}

function normalizeKind(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function firstKind(...values: unknown[]): string {
  for (const value of values) {
    const kind = normalizeKind(value);
    if (kind) return kind;
  }
  return '';
}

/**
 * 从 DB 事实解析一个 Schema 版本的 Release 闭包。
 * 缺种子行 / Digest 不符 / 导入边摘要不符 / 自导入 / 环 / 闭包不完整全部 fail-closed。
 */
export async function resolveSchemaReleaseClosure(
  db: Db,
  input: { versionId: string; tenantId?: string | null; seed?: SchemaSeedRow },
): Promise<SchemaReleaseClosure> {
  const versionId = typeof input?.versionId === 'string' ? input.versionId.trim() : '';
  if (!versionId) {
    throw assetError(422, SCHEMA_RELEASE_ERROR_CODES.CLOSURE_INCOMPLETE,
      'schemaVersionId is required to resolve a schema release closure', { missingFields: ['exactVersion'] });
  }
  const seed = input.seed ? assertSchemaSeedRow(input.seed) : await resolveSchemaSeedRow(db);
  const row = (await db.query(
    `SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema, av.deps, av.acl, av.source,
            av.asset_type_code, av.type_schema_version,
            ad.kind, ad.canonical_kind, ad.tenant_id AS definition_tenant_id, ad.asset_type_code AS definition_asset_type_code
       FROM asset_version av
       JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.id=$1`,
    [versionId],
  )).rows[0];
  if (!row) {
    throw assetError(404, SCHEMA_RELEASE_ERROR_CODES.VERSION_NOT_FOUND, `schema version ${versionId} not found`, { versionId });
  }
  const kind = firstKind(row.canonical_kind, row.kind, row.definition_asset_type_code, row.asset_type_code);
  if (kind !== 'schema') {
    throw assetError(422, SCHEMA_RELEASE_ERROR_CODES.TARGET_INVALID,
      `version ${versionId} is not a schema asset version`, { versionId, kind: kind || null });
  }
  const tenantId = typeof input?.tenantId === 'string' && input.tenantId.trim() ? input.tenantId.trim() : null;
  if (tenantId && String(row.definition_tenant_id ?? '') !== tenantId) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.TENANT_MISMATCH,
      `schema version ${versionId} belongs to tenant ${row.definition_tenant_id}, not ${tenantId}`, {
        versionId, assetTenantId: row.definition_tenant_id ?? null, tenantId,
      });
  }
  const assetId = nonEmpty(row.asset_id) ? row.asset_id.trim() : '';
  const version = nonEmpty(row.version) ? row.version.trim() : '';
  if (!assetId || !version || FLOATING_VERSION.test(version) || versionId !== `${assetId}@${version}`) {
    closureIncomplete(['exactVersion'], { versionId, assetId: assetId || null, version: version || null });
  }
  const storedDigest = nonEmpty(row.content_digest) ? row.content_digest.trim() : '';
  const schema = isPlainObject(row.schema) ? row.schema : null;
  if (!schema || !isDigest(storedDigest)) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.CONTENT_INTEGRITY_INVALID,
      `schema version ${versionId} is missing a JSON object schema or a valid content_digest`, {
        versionId, stored: storedDigest || null, hasSchema: Boolean(schema),
      });
  }
  const recomputed = digestContent({
    schema: row.schema ?? null,
    deps: row.deps ?? [],
    acl: row.acl ?? {},
    source: row.source ?? {},
  });
  if (recomputed !== storedDigest) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.CONTENT_INTEGRITY_INVALID,
      `schema version ${versionId} content_digest does not match the frozen envelope`, {
        versionId, stored: storedDigest, recomputed,
      });
  }

  const importClosure = await computeSchemaImportClosure(db, versionId);
  const importRows = importClosure.closure.length
    ? (await db.query(
      `SELECT si.id, si.schema_version_id, si.imported_version_id, si.imported_digest, si."required",
              av.asset_id AS imported_asset_id, av.version AS imported_version, av.content_digest AS imported_content_digest,
              ad.kind AS imported_kind, ad.canonical_kind AS imported_canonical_kind, ad.tenant_id AS imported_tenant_id
         FROM schema_imports si
         LEFT JOIN asset_version av ON av.id = si.imported_version_id
         LEFT JOIN asset_definition ad ON ad.id = av.asset_id
        WHERE si.schema_version_id = ANY($1::text[])
        ORDER BY si.schema_version_id, si.imported_version_id`,
      [importClosure.closure],
    )).rows
    : [];
  for (const importRow of importRows) {
    if (String(importRow.schema_version_id) === String(importRow.imported_version_id)) {
      throw assetError(422, SCHEMA_RELEASE_ERROR_CODES.IMPORT_SELF,
        `schema version ${importRow.schema_version_id} cannot import itself`, {
          schemaVersionId: importRow.schema_version_id, importedVersionId: importRow.imported_version_id,
        });
    }
  }
  if (importClosure.cycles.length) {
    throw assetError(400, SCHEMA_RELEASE_ERROR_CODES.IMPORT_CYCLE,
      'the schema import closure contains a cycle', { cyclePath: importClosure.cycles[0].path });
  }
  if (importClosure.partial || importClosure.truncated) {
    throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.IMPORT_CLOSURE_PARTIAL,
      'the schema import closure is incomplete', {
        unresolved: importClosure.unresolved, truncated: importClosure.truncated,
      });
  }
  const imports: SchemaImportRef[] = [];
  for (const importRow of importRows) {
    const importedVersionId = String(importRow.imported_version_id ?? '');
    if (!importRow.imported_asset_id) {
      throw assetError(422, SCHEMA_RELEASE_ERROR_CODES.IMPORT_TARGET_NOT_FOUND,
        `imported schema version ${importedVersionId} not found`, {
          schemaVersionId: importRow.schema_version_id, importedVersionId,
        });
    }
    const importedKind = firstKind(importRow.imported_canonical_kind, importRow.imported_kind);
    if (importedKind !== 'schema') {
      throw assetError(422, SCHEMA_RELEASE_ERROR_CODES.IMPORT_TARGET_INVALID,
        `imported version ${importedVersionId} must reference a schema asset version`, {
          schemaVersionId: importRow.schema_version_id, importedVersionId, kind: importedKind || null,
        });
    }
    const importedDigest = nonEmpty(importRow.imported_digest) ? importRow.imported_digest.trim() : '';
    const importedContentDigest = nonEmpty(importRow.imported_content_digest) ? importRow.imported_content_digest.trim() : '';
    if (!importedDigest || !importedContentDigest || importedDigest !== importedContentDigest) {
      throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.IMPORT_DIGEST_MISMATCH,
        `schema_imports.imported_digest for ${importedVersionId} does not equal the imported version content_digest`, {
          schemaVersionId: importRow.schema_version_id,
          importedVersionId,
          expected: importedContentDigest || null,
          actual: importedDigest || null,
        });
    }
    imports.push({
      schemaVersionId: String(importRow.schema_version_id),
      importedAssetId: String(importRow.imported_asset_id),
      importedVersionId,
      importedVersion: String(importRow.imported_version ?? ''),
      importedDigest,
      contentDigest: importedContentDigest,
      required: importRow.required !== false,
    });
  }

  const closure: SchemaReleaseClosure = {
    seed,
    exactVersion: { assetId, assetVersionId: versionId, version },
    identity: { assetId, assetVersionId: versionId, tenantId: String(row.definition_tenant_id ?? '') },
    contentIntegrity: { contentDigest: storedDigest, recomputedDigest: recomputed, schemaVersion: seed.typeSchemaVersion },
    importClosure: {
      algorithmVersion: `${SCHEMA_RELEASE_ALGORITHM_VERSION}:${importClosure.algorithmVersion}`,
      closure: importClosure.closure,
      closureDigest: importClosure.closureDigest,
      imports,
      partial: importClosure.partial || importClosure.truncated,
    },
  };
  return assertSchemaReleaseClosureComplete(closure);
}

/** 从 DB 事实构造一个 SCHEMA Release/Manifest 条目。 */
export async function buildSchemaReleaseEntry(
  db: Db,
  input: { versionId: string; tenantId?: string | null; seed?: SchemaSeedRow; required?: boolean },
): Promise<SchemaReleaseEntry> {
  const closure = await resolveSchemaReleaseClosure(db, input);
  return releaseEntryFromClosure(closure, { required: input.required });
}

export interface SchemaDependencyDigest {
  assetId: string;
  assetVersionId: string;
  version: string;
  digest: string;
}

/**
 * RolePackage 引用到的精确 Schema 版本。
 * 来源与 Release 闭包相同：`usage_type='schemas'`，以及 Tool 绑定上的 `schema_version_id`。
 */
async function listReferencedSchemaVersionIds(db: Db, rolePackageId: string): Promise<string[]> {
  const id = nonEmpty(rolePackageId) ? rolePackageId.trim() : '';
  if (!id) return [];
  return (await db.query(
    `SELECT DISTINCT CASE WHEN lower(btrim(COALESCE(rpa.usage_type,''))) = 'schemas'
                           THEN rpa.asset_version_id ELSE trb.schema_version_id END AS schema_version_id
       FROM role_package_assets rpa
       LEFT JOIN tool_runtime_bindings trb
         ON lower(btrim(COALESCE(rpa.usage_type,''))) = 'tools'
        AND trb.tool_version_id = rpa.asset_version_id
      WHERE rpa.role_package_id=$1
        AND (lower(btrim(COALESCE(rpa.usage_type,''))) = 'schemas'
             OR (lower(btrim(COALESCE(rpa.usage_type,''))) = 'tools' AND trb.schema_version_id IS NOT NULL))
      ORDER BY schema_version_id`,
    [id],
  )).rows
    .map((row: any) => (nonEmpty(row.schema_version_id) ? row.schema_version_id.trim() : ''))
    .filter(Boolean);
}

/**
 * 构建时写入 `dependency_manifest.schemas` 的 Schema 版本 digest。
 * 没有引用时返回空数组，调用方不要加键，以免既有 manifest / content_digest 漂移。
 * 同一 Schema 资产出现两个版本时拒绝构建。digest 是该版本的 `content_digest`。
 * 本函数不改 content_digest 公式。
 */
export async function loadReferencedSchemaDigests(db: Db, rolePackageId: string): Promise<SchemaDependencyDigest[]> {
  const versionIds = await listReferencedSchemaVersionIds(db, rolePackageId);
  const entries: SchemaDependencyDigest[] = [];
  const versionByAsset = new Map<string, string>();
  for (const versionId of versionIds) {
    const row = (await db.query(
      `SELECT av.id, av.asset_id, av.version, av.content_digest, lower(btrim(ad.kind)) AS kind
         FROM asset_version av
         JOIN asset_definition ad ON ad.id = av.asset_id
        WHERE av.id=$1`,
      [versionId],
    )).rows[0];
    if (!row) {
      throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.VERSION_NOT_FOUND,
        `referenced schema version ${versionId} was not found`, { schemaVersionId: versionId });
    }
    if (row.kind !== 'schema') {
      throw assetError(422, SCHEMA_RELEASE_ERROR_CODES.TARGET_INVALID,
        `referenced version ${versionId} is not a schema asset`, { schemaVersionId: versionId, kind: row.kind ?? null });
    }
    if (!isDigest(row.content_digest)) {
      throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.CONTENT_INTEGRITY_INVALID,
        `referenced schema version ${versionId} has no content digest`, { schemaVersionId: versionId });
    }
    const assetId = String(row.asset_id);
    const existing = versionByAsset.get(assetId);
    if (existing && existing !== String(row.id)) {
      throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.VERSION_CONFLICT,
        `schema asset ${assetId} is referenced by multiple versions in the same build`, {
          assetId, versions: [existing, String(row.id)],
        });
    }
    versionByAsset.set(assetId, String(row.id));
    if (entries.some((entry) => entry.assetVersionId === String(row.id))) continue;
    entries.push({
      assetId,
      assetVersionId: String(row.id),
      version: String(row.version),
      digest: String(row.content_digest),
    });
  }
  entries.sort((left, right) => left.assetVersionId.localeCompare(right.assetVersionId));
  return entries;
}

/**
 * 采集 RolePackage 的 Schema Release 条目。
 * 引用来源（只读，不写库）：
 *   1) `role_package_assets.usage_type='schemas'`（精确 Schema 版本绑定）；
 *   2) Tool 精确版本在 `tool_runtime_bindings.schema_version_id` 上的 Schema 绑定。
 * 同一 Schema 资产的不同版本同时被引用时 fail-closed（避免 Release Entry 身份冲突）。
 */
export async function collectSchemaReleaseManifestEntries(
  db: Db,
  rolePackage: { id?: string | null } | null | undefined,
  tenantId: string,
): Promise<SchemaReleaseEntry[]> {
  const rolePackageId = nonEmpty(rolePackage?.id) ? rolePackage.id.trim() : '';
  if (!rolePackageId) return [];
  const candidates = await listReferencedSchemaVersionIds(db, rolePackageId);
  if (!candidates.length) return [];
  const seed = await resolveSchemaSeedRow(db);
  const entriesByAsset = new Map<string, SchemaReleaseEntry>();
  const seen = new Set<string>();
  for (const versionId of candidates) {
    if (seen.has(versionId)) continue;
    seen.add(versionId);
    const entry = await buildSchemaReleaseEntry(db, { versionId, tenantId, seed });
    const existing = entriesByAsset.get(entry.assetId);
    if (existing && existing.assetVersionId !== entry.assetVersionId) {
      throw assetError(409, SCHEMA_RELEASE_ERROR_CODES.VERSION_CONFLICT,
        `schema asset ${entry.assetId} is referenced by multiple versions in the same release`, {
          assetId: entry.assetId, versions: [existing.assetVersionId, entry.assetVersionId],
        });
    }
    entriesByAsset.set(entry.assetId, entry);
  }
  return [...entriesByAsset.values()].sort((left, right) => left.ref.localeCompare(right.ref));
}

/** `GET /api/v1/schemas/:id/release-reference`：返回指定版本（缺省 current）的 Release 闭包引用。 */
export async function getSchemaReleaseReference(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const schemaAssetId = String(req.params.id);
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'schema', resourceId: schemaAssetId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const asset = await ownedAsset(pool, schemaAssetId, scope, ctx, ['schema']);
  const versionId = typeof query.versionId === 'string' && query.versionId.trim()
    ? query.versionId.trim()
    : (asset.current_version ? `${asset.id}@${asset.current_version}` : null);
  if (!versionId) throw assetError(422, 'SCHEMA_VERSION_REQUIRED', 'schema has no current version; pass versionId');
  const version = await visibleVersion(pool, { versionId, scope, principalId: principalIdOf(req), ctx });
  if (version.row.asset_id !== asset.id) throw assetError(422, 'SCHEMA_VERSION_MISMATCH', 'versionId does not belong to this schema');
  const closure = await resolveSchemaReleaseClosure(pool, { versionId, tenantId: asset.tenant_id });
  return {
    schemaId: asset.id,
    versionId,
    ...closure,
    releaseEntry: releaseEntryFromClosure(closure),
    resolvedAt: new Date().toISOString(),
  };
}
