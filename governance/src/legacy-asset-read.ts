/**
 * GAPA-R2-04：`GET /assets` 的只读投影。
 *
 * 已映射对象和只存在于权威表的对象从 `asset_definition` / `asset_version` 读取。
 * 未映射历史行仍从旧表 `asset` 返回，并带 `mappingStatus: 'UNMAPPED'` 与 `readOnly: true`。
 * 本模块只 SELECT。不写对照表，不改旧表，不写删除或退出日期。
 *
 * 字段说明见 docs/assets/legacy-asset-read-projection.md。
 */
type Db = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;
};

const PROJECTION_COLUMNS = `
  ad.id,
  ad.kind,
  ad.name,
  ad.owner,
  ad.tenant_id,
  ad.status,
  ad.tags,
  ad.created_at,
  ad.updated_at,
  av.id AS version_id,
  av.version,
  av.content_digest,
  av.schema,
  av.deps,
  av.acl
`;

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function rolesOf(acl: unknown): unknown[] {
  if (acl && typeof acl === 'object' && Array.isArray((acl as { roles?: unknown }).roles)) {
    return (acl as { roles: unknown[] }).roles;
  }
  return [];
}

function scopesOf(acl: unknown): unknown[] {
  if (!acl || typeof acl !== 'object') return [];
  const record = acl as { dataScopes?: unknown; scopes?: unknown };
  if (Array.isArray(record.dataScopes)) return record.dataScopes;
  if (Array.isArray(record.scopes)) return record.scopes;
  return [];
}

function kindParam(kind: string | undefined): string | null {
  return typeof kind === 'string' && kind.length > 0 ? kind : null;
}

function versionParam(version: string | undefined): string | null {
  return typeof version === 'string' && version.length > 0 ? version : null;
}

/** 权威行投影。`id` 保持资产 ID，与旧列表契约一致；版本 ID 放在 `authoritativeVersionId`。 */
export function projectAuthoritativeRow(row: any): Record<string, unknown> {
  const digest = textOrNull(row.content_digest);
  const tenant = textOrNull(row.tenant_id);
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    version: row.version,
    status: row.status,
    updated_at: row.updated_at,
    owner: row.owner ?? null,
    tags: row.tags ?? [],
    schema: row.schema ?? null,
    deps: row.deps ?? [],
    acl_roles: rolesOf(row.acl),
    acl_scopes: scopesOf(row.acl),
    created_at: row.created_at,
    content_digest: digest,
    contentDigest: digest,
    tenant_id: tenant,
    tenantId: tenant,
    authoritativeAssetId: row.id,
    authoritativeVersionId: row.version_id,
  };
}

/** 未映射历史行。标记名沿用对照表的 `mapping_status` 词表。 */
export function projectUnmappedRow(row: any): Record<string, unknown> {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    version: row.version,
    status: row.status,
    updated_at: row.updated_at,
    owner: row.owner ?? null,
    tags: row.tags ?? [],
    schema: row.schema ?? null,
    deps: row.deps ?? [],
    acl_roles: row.acl_roles ?? [],
    acl_scopes: row.acl_scopes ?? [],
    created_at: row.created_at,
    content_digest: null,
    contentDigest: null,
    tenant_id: null,
    tenantId: null,
    authoritativeAssetId: null,
    authoritativeVersionId: null,
    mappingStatus: 'UNMAPPED',
    readOnly: true,
  };
}

function byIdThenVersion(left: Record<string, unknown>, right: Record<string, unknown>): number {
  const idOrder = String(left.id).localeCompare(String(right.id));
  if (idOrder !== 0) return idOrder;
  return String(left.version).localeCompare(String(right.version));
}

async function loadAuthoritative(
  db: Db,
  id: string,
  version: string | null,
): Promise<Record<string, unknown> | null> {
  const row = (await db.query(
    `SELECT ${PROJECTION_COLUMNS}
       FROM asset_definition ad
       JOIN asset_version av ON av.asset_id = ad.id
      WHERE ad.id = $1
        AND av.version = COALESCE($2::text, ad.current_version)`,
    [id, version],
  )).rows[0];
  return row ? projectAuthoritativeRow(row) : null;
}

async function loadMapped(
  db: Db,
  legacyAssetId: string,
  version: string | null,
): Promise<Record<string, unknown> | null> {
  const entry = (await db.query(
    `SELECT authoritative_version_id
       FROM legacy_asset_version_map_current
      WHERE legacy_asset_id = $1
        AND mapping_status = 'MAPPED'
        AND ($2::text IS NULL OR legacy_version = $2)
      ORDER BY legacy_version
      LIMIT 1`,
    [legacyAssetId, version],
  )).rows[0];
  if (!entry?.authoritative_version_id) return null;
  const row = (await db.query(
    `SELECT ${PROJECTION_COLUMNS}
       FROM asset_version av
       JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.id = $1`,
    [entry.authoritative_version_id],
  )).rows[0];
  // 对照指向的权威行不在时失败关闭，不把旧行冒充成已映射投影。
  return row ? projectAuthoritativeRow(row) : null;
}

async function loadUnmapped(
  db: Db,
  id: string,
  version: string | null,
): Promise<Record<string, unknown> | null> {
  const row = (await db.query(
    `SELECT a.id, a.kind, a.name, a.version, a.owner, a.tags, a.schema, a.deps,
            a.acl_roles, a.acl_scopes, a.status, a.created_at, a.updated_at
       FROM asset a
       LEFT JOIN legacy_asset_version_map_current m
         ON m.legacy_asset_id = a.id AND m.legacy_version = a.version
      WHERE a.id = $1
        AND ($2::text IS NULL OR a.version = $2)
        AND (m.legacy_asset_id IS NULL OR m.mapping_status <> 'MAPPED')
      ORDER BY a.version DESC
      LIMIT 1`,
    [id, version],
  )).rows[0];
  return row ? projectUnmappedRow(row) : null;
}

/** 列表：每个权威资产的当前版本一行，再加上未映射历史行。 */
export async function listLegacyAssetProjection(
  db: Db,
  kind?: string,
): Promise<Record<string, unknown>[]> {
  const filter = kindParam(kind);
  const authoritative = (await db.query(
    `SELECT ${PROJECTION_COLUMNS}
       FROM asset_definition ad
       JOIN asset_version av
         ON av.asset_id = ad.id AND av.version = ad.current_version
      WHERE ($1::text IS NULL OR ad.kind = $1)`,
    [filter],
  )).rows.map(projectAuthoritativeRow);
  const unmapped = (await db.query(
    `SELECT a.id, a.kind, a.name, a.version, a.owner, a.tags, a.schema, a.deps,
            a.acl_roles, a.acl_scopes, a.status, a.created_at, a.updated_at
       FROM asset a
       LEFT JOIN legacy_asset_version_map_current m
         ON m.legacy_asset_id = a.id AND m.legacy_version = a.version
      WHERE (m.legacy_asset_id IS NULL OR m.mapping_status <> 'MAPPED')
        AND ($1::text IS NULL OR a.kind = $1)
      ORDER BY a.id, a.version`,
    [filter],
  )).rows.map(projectUnmappedRow);
  return [...authoritative, ...unmapped].sort(byIdThenVersion);
}

/**
 * 单条读取。权威 ID 命中权威当前版本（或 `?version=` 指定的版本）。
 * 旧 ID 若已映射，返回对照指向的权威版本，响应里的 `id` 是权威资产 ID。
 * 未映射历史行原样返回并带未映射标记。都没有则 null。
 */
export async function getLegacyAssetProjection(
  db: Db,
  id: string,
  version?: string,
): Promise<Record<string, unknown> | null> {
  const selected = versionParam(version);
  const authoritative = await loadAuthoritative(db, id, selected);
  if (authoritative) return authoritative;
  const mapped = await loadMapped(db, id, selected);
  if (mapped) return mapped;
  return loadUnmapped(db, id, selected);
}
