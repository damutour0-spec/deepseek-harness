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

/** `null` 表示不受限（仅 AUTH_DISABLED 且未选租户）。空数组表示没有可见租户。 */
export interface LegacyAssetReadScope {
  tenants: string[] | null;
  principalId: string;
}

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
  return projectHistoricalRow(row, 'UNMAPPED');
}

/**
 * 对照行仍是 MAPPED，但权威版本行已经不在。
 * 不把旧正文冒充成已映射投影，也不把这一行从列表里悄悄拿掉。
 */
export function projectMissingTargetRow(row: any): Record<string, unknown> {
  return projectHistoricalRow(row, 'MAPPED_TARGET_MISSING');
}

function projectHistoricalRow(row: any, mappingStatus: 'UNMAPPED' | 'MAPPED_TARGET_MISSING'): Record<string, unknown> {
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
    mappingStatus,
    readOnly: true,
  };
}

function semverDesc(column: string): string {
  return `string_to_array(${column}, '.')::int[] DESC`;
}

function byIdThenVersion(left: Record<string, unknown>, right: Record<string, unknown>): number {
  const idOrder = String(left.id).localeCompare(String(right.id));
  if (idOrder !== 0) return idOrder;
  return String(left.version).localeCompare(String(right.version));
}

function tenantPredicate(scope: LegacyAssetReadScope, args: unknown[], assetAlias: string): string {
  if (scope.tenants === null) return 'TRUE';
  if (scope.tenants.length === 0) return 'FALSE';
  args.push(scope.tenants);
  const tenants = `$${args.length}::text[]`;
  args.push(scope.principalId);
  const principal = `$${args.length}`;
  return `(${assetAlias}.tenant_id = ANY(${tenants}) OR EXISTS (
    SELECT 1 FROM share_grant sg
    JOIN asset_version grant_version ON grant_version.id = sg.version_id
    WHERE grant_version.asset_id = ${assetAlias}.id
      AND sg.revoked_at IS NULL
      AND sg.expires_at > now()
      AND sg.actions ? 'ast.version.read'
      AND (sg.grantee_tenant_id = ANY(${tenants}) OR sg.grantee_subject_id = ${principal})
  ))`;
}

async function authoritativeVisible(db: Db, row: Record<string, unknown>, scope: LegacyAssetReadScope): Promise<boolean> {
  if (scope.tenants === null) return true;
  const tenant = row.tenantId;
  if (typeof tenant === 'string' && scope.tenants.includes(tenant)) return true;
  if (scope.tenants.length === 0) return false;
  const visible = (await db.query(
    `SELECT 1 FROM share_grant sg
      JOIN asset_version av ON av.id = sg.version_id
     WHERE av.asset_id = $1
       AND sg.revoked_at IS NULL
       AND sg.expires_at > now()
       AND sg.actions ? 'ast.version.read'
       AND (sg.grantee_tenant_id = ANY($2::text[]) OR sg.grantee_subject_id = $3)
     LIMIT 1`,
    [row.id, scope.tenants, scope.principalId],
  )).rows[0];
  return Boolean(visible);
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

const LEGACY_COLUMNS = `a.id, a.kind, a.name, a.version, a.owner, a.tags, a.schema, a.deps,
            a.acl_roles, a.acl_scopes, a.status, a.created_at, a.updated_at`;

async function loadLegacyRow(db: Db, id: string, version: string): Promise<any | null> {
  return (await db.query(
    `SELECT ${LEGACY_COLUMNS} FROM asset a WHERE a.id = $1 AND a.version = $2`,
    [id, version],
  )).rows[0] ?? null;
}

async function loadMapped(
  db: Db,
  legacyAssetId: string,
  version: string | null,
): Promise<Record<string, unknown> | null> {
  const entry = (await db.query(
    `SELECT legacy_version, authoritative_version_id
       FROM legacy_asset_version_map_current
      WHERE legacy_asset_id = $1
        AND mapping_status = 'MAPPED'
        AND ($2::text IS NULL OR legacy_version = $2)
      ORDER BY ${semverDesc('legacy_version')}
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
  if (row) return projectAuthoritativeRow(row);
  // 选定的最新对照目标不在。不回退到更旧的已映射版本，也不假装这是权威行。
  const legacy = await loadLegacyRow(db, legacyAssetId, entry.legacy_version);
  return legacy ? projectMissingTargetRow(legacy) : null;
}

async function loadUnmapped(
  db: Db,
  id: string,
  version: string | null,
): Promise<Record<string, unknown> | null> {
  const row = (await db.query(
    `SELECT ${LEGACY_COLUMNS}
       FROM asset a
       LEFT JOIN legacy_asset_version_map_current m
         ON m.legacy_asset_id = a.id AND m.legacy_version = a.version
      WHERE a.id = $1
        AND ($2::text IS NULL OR a.version = $2)
        AND (m.legacy_asset_id IS NULL OR m.mapping_status <> 'MAPPED')
      ORDER BY ${semverDesc('a.version')}
      LIMIT 1`,
    [id, version],
  )).rows[0];
  return row ? projectUnmappedRow(row) : null;
}

/**
 * 列表。权威当前版本优先：同 id 的历史行不另列。
 * 未映射历史行和目标缺失的对照行没有租户，只在不受限范围内返回。
 */
export async function listLegacyAssetProjection(
  db: Db,
  scope: LegacyAssetReadScope,
  kind?: string,
): Promise<Record<string, unknown>[]> {
  const filter = kindParam(kind);
  const authoritativeArgs: unknown[] = [filter];
  const visible = tenantPredicate(scope, authoritativeArgs, 'ad');
  const authoritative = (await db.query(
    `SELECT ${PROJECTION_COLUMNS}
       FROM asset_definition ad
       JOIN asset_version av
         ON av.asset_id = ad.id AND av.version = ad.current_version
      WHERE ($1::text IS NULL OR ad.kind = $1)
        AND ${visible}`,
    authoritativeArgs,
  )).rows.map(projectAuthoritativeRow);
  if (scope.tenants !== null) return authoritative.sort(byIdThenVersion);

  const historical = (await db.query(
    `SELECT ${LEGACY_COLUMNS},
            m.mapping_status,
            (target.id IS NOT NULL) AS target_exists
       FROM asset a
       LEFT JOIN legacy_asset_version_map_current m
         ON m.legacy_asset_id = a.id AND m.legacy_version = a.version
       LEFT JOIN asset_version target ON target.id = m.authoritative_version_id
      WHERE ($1::text IS NULL OR a.kind = $1)
        AND (
          m.legacy_asset_id IS NULL
          OR m.mapping_status <> 'MAPPED'
          OR target.id IS NULL
        )`,
    [filter],
  )).rows;
  const authoritativeIds = new Set(authoritative.map((row) => String(row.id)));
  const extras = historical
    .filter((row) => !authoritativeIds.has(String(row.id)))
    .map((row) => row.mapping_status === 'MAPPED' && row.target_exists !== true
      ? projectMissingTargetRow(row)
      : projectUnmappedRow(row));
  return [...authoritative, ...extras].sort(byIdThenVersion);
}

/**
 * 单条读取。不可见的权威对象返回 null，调用方按 404 投影，正文不带对方租户的字段。
 * 旧 ID 未指定 version 时，已映射和未映射都取 semver 最大的版本，与旧 GET 的
 * `string_to_array(version, '.')::int[] DESC` 一致。
 */
export async function getLegacyAssetProjection(
  db: Db,
  id: string,
  scope: LegacyAssetReadScope,
  version?: string,
): Promise<Record<string, unknown> | null> {
  const selected = versionParam(version);
  const authoritative = await loadAuthoritative(db, id, selected);
  if (authoritative) return (await authoritativeVisible(db, authoritative, scope)) ? authoritative : null;
  const mapped = await loadMapped(db, id, selected);
  if (mapped) {
    if (mapped.mappingStatus === 'MAPPED_TARGET_MISSING') return scope.tenants === null ? mapped : null;
    return (await authoritativeVisible(db, mapped, scope)) ? mapped : null;
  }
  if (scope.tenants !== null) return null;
  return loadUnmapped(db, id, selected);
}
