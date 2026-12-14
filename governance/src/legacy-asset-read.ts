/**
 * GAPA-R2-04：`GET /assets` 的只读投影。
 *
 * 已映射对象和只存在于权威表的对象从 `asset_definition` / `asset_version` 读取。
 * 调用方是本租户成员时读当前版本。跨租户只投影 ShareGrant 指向的那个版本，
 * 不用 current_version 代替。没有 ast.content.read 时不返回 schema、deps、acl。
 * 未映射历史行仍从旧表 `asset` 返回，并带 `mappingStatus: 'UNMAPPED'` 与 `readOnly: true`。
 * 本模块只 SELECT。不可见的已存在资产抛出拒绝，由路由写入审计。
 *
 * 字段说明见 docs/assets/legacy-asset-read-projection.md。
 */
import { isOwnerTenant } from './assets/access.js';
import { ASSET_ACTIONS, assetDenialError } from './assets/identity.js';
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

export interface VersionProjectionAccess {
  source: 'OWNER' | 'SHARE';
  actions: string[];
}

const OWNER_ACCESS: VersionProjectionAccess = { source: 'OWNER', actions: ['*'] };

function canReadContent(access: VersionProjectionAccess): boolean {
  return access.source === 'OWNER' || access.actions.includes(ASSET_ACTIONS.contentRead);
}

/** 权威行投影。`id` 保持资产 ID。原文只在 OWNER 或持有 `ast.content.read` 时出现。 */
export function projectAuthoritativeRow(row: any, access: VersionProjectionAccess): Record<string, unknown> {
  const digest = textOrNull(row.content_digest);
  const tenant = textOrNull(row.tenant_id);
  const projected: Record<string, unknown> = {
    id: row.id,
    kind: row.kind,
    name: row.name,
    version: row.version,
    status: row.status,
    updated_at: row.updated_at,
    owner: row.owner ?? null,
    tags: row.tags ?? [],
    created_at: row.created_at,
    content_digest: digest,
    contentDigest: digest,
    tenant_id: tenant,
    tenantId: tenant,
    authoritativeAssetId: row.id,
    authoritativeVersionId: row.version_id,
    accessSource: access.source,
    contentRedacted: !canReadContent(access),
  };
  if (canReadContent(access)) {
    projected.schema = row.schema ?? null;
    projected.deps = row.deps ?? [];
    projected.acl_roles = rolesOf(row.acl);
    projected.acl_scopes = scopesOf(row.acl);
  }
  return projected;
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

function grantFilter(tenantsParam: string, principalParam: string): string {
  return `sg.revoked_at IS NULL
        AND sg.expires_at > now()
        AND sg.actions ? 'ast.version.read'
        AND (sg.grantee_tenant_id = ANY(${tenantsParam}::text[]) OR sg.grantee_subject_id = ${principalParam})`;
}

function actionsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function mergeGrantRows(rows: any[]): any[] {
  const order: string[] = [];
  const byVersion = new Map<string, any>();
  for (const row of rows) {
    const versionId = String(row.version_id);
    const actions = actionsOf(row.grant_actions);
    const existing = byVersion.get(versionId);
    if (!existing) {
      order.push(versionId);
      byVersion.set(versionId, { ...row, grant_actions: actions });
      continue;
    }
    for (const action of actions) {
      if (!existing.grant_actions.includes(action)) existing.grant_actions.push(action);
    }
  }
  return order.map((versionId) => byVersion.get(versionId));
}

function hiddenAsset(id: string, tenantId: string): never {
  throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', {
    action: ASSET_ACTIONS.assetRead,
    resourceType: 'asset_definition',
    resourceId: id,
  }, tenantId);
}

async function loadDefinition(db: Db, id: string): Promise<{ id: string; tenant_id: string } | null> {
  const row = (await db.query(
    'SELECT id, tenant_id FROM asset_definition WHERE id = $1',
    [id],
  )).rows[0];
  return row ?? null;
}

async function loadAuthoritative(
  db: Db,
  id: string,
  version: string | null,
  access: VersionProjectionAccess,
): Promise<Record<string, unknown> | null> {
  const row = (await db.query(
    `SELECT ${PROJECTION_COLUMNS}
       FROM asset_definition ad
       JOIN asset_version av ON av.asset_id = ad.id
      WHERE ad.id = $1
        AND av.version = COALESCE($2::text, ad.current_version)`,
    [id, version],
  )).rows[0];
  return row ? projectAuthoritativeRow(row, access) : null;
}

async function loadGrantedVersions(
  db: Db,
  assetId: string,
  scope: LegacyAssetReadScope,
  version: string | null,
): Promise<any[]> {
  if (scope.tenants === null || scope.tenants.length === 0) return [];
  const rows = (await db.query(
    `SELECT ${PROJECTION_COLUMNS}, sg.actions AS grant_actions
       FROM share_grant sg
       JOIN asset_version av ON av.id = sg.version_id
       JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE ad.id = $1
        AND ($2::text IS NULL OR av.version = $2)
        AND ${grantFilter('$3', '$4')}
      ORDER BY ${semverDesc('av.version')}`,
    [assetId, version, scope.tenants, scope.principalId],
  )).rows;
  return mergeGrantRows(rows);
}

function projectGranted(row: any): Record<string, unknown> {
  return projectAuthoritativeRow(row, { source: 'SHARE', actions: actionsOf(row.grant_actions) });
}

const LEGACY_COLUMNS = `a.id, a.kind, a.name, a.version, a.owner, a.tags, a.schema, a.deps,
            a.acl_roles, a.acl_scopes, a.status, a.created_at, a.updated_at`;

async function loadLegacyRow(db: Db, id: string, version: string): Promise<any | null> {
  return (await db.query(
    `SELECT ${LEGACY_COLUMNS} FROM asset a WHERE a.id = $1 AND a.version = $2`,
    [id, version],
  )).rows[0] ?? null;
}

type MappedHit =
  | { kind: 'version'; row: any }
  | { kind: 'missing'; legacy: any };

async function loadMapped(
  db: Db,
  legacyAssetId: string,
  version: string | null,
): Promise<MappedHit | null> {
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
  if (row) return { kind: 'version', row };
  // 选定的最新对照目标不在。不回退到更旧的已映射版本，也不假装这是权威行。
  const legacy = await loadLegacyRow(db, legacyAssetId, entry.legacy_version);
  return legacy ? { kind: 'missing', legacy } : null;
}

async function grantActionsForVersion(db: Db, versionId: string, scope: LegacyAssetReadScope): Promise<string[]> {
  if (scope.tenants === null || scope.tenants.length === 0) return [];
  const rows = (await db.query(
    `SELECT actions FROM share_grant sg
      WHERE sg.version_id = $1
        AND ${grantFilter('$2', '$3')}`,
    [versionId, scope.tenants, scope.principalId],
  )).rows;
  const actions = new Set<string>();
  for (const row of rows) for (const action of actionsOf(row.actions)) actions.add(action);
  return [...actions];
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
 * 列表。本租户读当前版本。跨租户只列出 Grant 指向的版本，不用 current_version。
 * 同 id 的历史行不另列。无租户历史行只在不受限范围内返回。
 */
export async function listLegacyAssetProjection(
  db: Db,
  scope: LegacyAssetReadScope,
  kind?: string,
): Promise<Record<string, unknown>[]> {
  const filter = kindParam(kind);
  const authoritative = await listVisibleAuthoritative(db, scope, filter);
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

async function listVisibleAuthoritative(
  db: Db,
  scope: LegacyAssetReadScope,
  filter: string | null,
): Promise<Record<string, unknown>[]> {
  if (scope.tenants === null) {
    const rows = (await db.query(
      `SELECT ${PROJECTION_COLUMNS}
         FROM asset_definition ad
         JOIN asset_version av ON av.asset_id = ad.id AND av.version = ad.current_version
        WHERE ($1::text IS NULL OR ad.kind = $1)`,
      [filter],
    )).rows;
    return rows.map((row) => projectAuthoritativeRow(row, OWNER_ACCESS));
  }
  if (scope.tenants.length === 0) return [];
  const owned = (await db.query(
    `SELECT ${PROJECTION_COLUMNS}
       FROM asset_definition ad
       JOIN asset_version av ON av.asset_id = ad.id AND av.version = ad.current_version
      WHERE ($1::text IS NULL OR ad.kind = $1)
        AND ad.tenant_id = ANY($2::text[])`,
    [filter, scope.tenants],
  )).rows.map((row) => projectAuthoritativeRow(row, OWNER_ACCESS));
  const shared = mergeGrantRows((await db.query(
    `SELECT ${PROJECTION_COLUMNS}, sg.actions AS grant_actions
       FROM share_grant sg
       JOIN asset_version av ON av.id = sg.version_id
       JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE ($1::text IS NULL OR ad.kind = $1)
        AND NOT (ad.tenant_id = ANY($2::text[]))
        AND ${grantFilter('$2', '$3')}`,
    [filter, scope.tenants, scope.principalId],
  )).rows);
  return [...owned, ...shared.map(projectGranted)];
}

/**
 * 单条读取。本租户读当前版本或 `?version=`。跨租户只返回 Grant 指向的版本。
 * 资产存在但调用方看不见时抛出拒绝，路由按权威 GET 写审计，响应仍是 404。
 * 旧 ID 未指定 version 时，已映射和未映射都取 semver 最大的版本。
 */
export async function getLegacyAssetProjection(
  db: Db,
  id: string,
  scope: LegacyAssetReadScope,
  version?: string,
): Promise<Record<string, unknown> | null> {
  const selected = versionParam(version);
  if (scope.tenants === null) return readUnrestricted(db, id, selected);
  const definition = await loadDefinition(db, id);
  if (definition) {
    if (isOwnerTenant(scope.tenants, definition.tenant_id)) return loadAuthoritative(db, id, selected, OWNER_ACCESS);
    const granted = await loadGrantedVersions(db, id, scope, selected);
    if (granted.length > 0) return projectGranted(granted[0]);
    hiddenAsset(definition.id, definition.tenant_id);
  }
  const mapped = await loadMapped(db, id, selected);
  if (!mapped) return null;
  if (mapped.kind === 'missing') return null;
  if (isOwnerTenant(scope.tenants, mapped.row.tenant_id)) return projectAuthoritativeRow(mapped.row, OWNER_ACCESS);
  const actions = await grantActionsForVersion(db, mapped.row.version_id, scope);
  if (actions.length > 0) return projectAuthoritativeRow(mapped.row, { source: 'SHARE', actions });
  hiddenAsset(mapped.row.id, mapped.row.tenant_id);
}

async function readUnrestricted(db: Db, id: string, selected: string | null): Promise<Record<string, unknown> | null> {
  const authoritative = await loadAuthoritative(db, id, selected, OWNER_ACCESS);
  if (authoritative) return authoritative;
  const mapped = await loadMapped(db, id, selected);
  if (mapped?.kind === 'version') return projectAuthoritativeRow(mapped.row, OWNER_ACCESS);
  if (mapped?.kind === 'missing') return projectMissingTargetRow(mapped.legacy);
  return loadUnmapped(db, id, selected);
}
