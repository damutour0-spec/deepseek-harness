/**
 * EAAGP-001 S1 资产访问判定（授权 scope + 有效 ShareGrant）。
 *
 * 一期没有 EAAGP-003 的资产 PEP adapter（PEP/PDP 接线属 003 S2 波次，本卡 NOT RUN），
 * 因此这里实现可验证的最小闭包：
 *   - 同租户成员可读目录/详情；
 *   - 跨租户仅当存在未撤销、未过期、动作匹配的 ShareGrant；
 *   - 敏感原文（schema/deps/acl）需要 `ast.content.read`，元数据读只需要 `ast.version.read`；
 *   - 撤权/到期在下一请求即时生效（每次请求现查，不缓存）。
 */
import type { AssetAuditDb } from './audit-service.js';
import { canonicalizeKind } from './identity.js';

export const SHAREABLE_ACTIONS = Object.freeze(['ast.version.read', 'ast.content.read']);

export interface AssetAccessRow {
  id: string;
  tenant_id: string;
  kind: string;
  canonical_kind?: string | null;
  [key: string]: unknown;
}

export interface VersionAccessRow extends AssetAccessRow {
  asset_id: string;
}

export function isOwnerTenant(scope: string[] | null, tenantId: unknown): boolean {
  if (scope === null) return true;
  return typeof tenantId === 'string' && scope.includes(tenantId);
}

/** 批量版本 → 有效只读动作（目录/详情一次查询，避免逐版本 N+1）。 */
export async function grantActionsByVersion(
  db: AssetAuditDb,
  input: { versionIds: string[]; scope: string[] | null; principalId: string },
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (input.scope === null || input.scope.length === 0 || !input.versionIds.length) return result;
  const rows = (await db.query(
    `SELECT version_id, actions FROM share_grant
      WHERE version_id = ANY($1::text[]) AND revoked_at IS NULL AND expires_at > now()
        AND (grantee_tenant_id = ANY($2::text[]) OR grantee_subject_id = $3)`,
    [input.versionIds, input.scope, input.principalId],
  )).rows;
  for (const row of rows) {
    const actions = new Set(result.get(row.version_id) ?? []);
    for (const action of Array.isArray(row.actions) ? row.actions : []) if (typeof action === 'string') actions.add(action);
    result.set(row.version_id, [...actions]);
  }
  return result;
}

/** 合并调用方在某精确版本上获得的有效只读动作。 */
export async function activeGrantActions(
  db: AssetAuditDb,
  input: { versionId: string; scope: string[] | null; principalId: string },
): Promise<string[]> {
  return (await grantActionsByVersion(db, { versionIds: [input.versionId], scope: input.scope, principalId: input.principalId })).get(input.versionId) ?? [];
}

/** 资产是否通过任一版本的有效 Grant 对调用方可见。 */
export async function assetVisibleByGrant(
  db: AssetAuditDb,
  input: { assetId: string; scope: string[] | null; principalId: string; action?: string },
): Promise<boolean> {
  const { assetId, scope, principalId } = input;
  if (scope === null || scope.length === 0) return false;
  const action = input.action ?? 'ast.version.read';
  const row = (await db.query(
    `SELECT 1 FROM share_grant sg
       JOIN asset_version av ON av.id = sg.version_id
      WHERE av.asset_id=$1 AND sg.revoked_at IS NULL AND sg.expires_at > now()
        AND sg.actions ? $4
        AND (sg.grantee_tenant_id = ANY($2::text[]) OR sg.grantee_subject_id = $3)
      LIMIT 1`,
    [assetId, scope, principalId, action],
  )).rows[0];
  return Boolean(row);
}

export async function loadAssetRow(db: AssetAuditDb, assetId: string): Promise<AssetAccessRow | null> {
  const row = (await db.query(
    `SELECT ad.*, COALESCE(ad.canonical_kind, lower(ad.kind)) AS effective_canonical_kind
       FROM asset_definition ad WHERE ad.id=$1`,
    [assetId],
  )).rows[0];
  return row ?? null;
}

export async function loadVersionRow(db: AssetAuditDb, versionId: string): Promise<any | null> {
  const row = (await db.query(
    `SELECT av.*, ad.tenant_id, ad.kind, COALESCE(ad.canonical_kind, lower(ad.kind)) AS effective_canonical_kind
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
      WHERE av.id=$1`,
    [versionId],
  )).rows[0];
  return row ?? null;
}

export interface ResolvedVersionAccess {
  row: any;
  accessSource: 'OWNER' | 'SHARE';
  actions: string[];
}

/** 版本可见性：同租户 → OWNER；否则有有效 Grant → SHARE；否则 null（对外 404）。 */
export async function resolveVersionAccess(
  db: AssetAuditDb,
  input: { versionId: string; scope: string[] | null; principalId: string },
): Promise<ResolvedVersionAccess | null> {
  const row = await loadVersionRow(db, input.versionId);
  if (!row) return null;
  if (isOwnerTenant(input.scope, row.tenant_id)) return { row, accessSource: 'OWNER', actions: ['*'] };
  const actions = await activeGrantActions(db, { versionId: input.versionId, scope: input.scope, principalId: input.principalId });
  if (!actions.length) return null;
  return { row, accessSource: 'SHARE', actions };
}

export function accessAllows(access: ResolvedVersionAccess, action: string): boolean {
  return access.accessSource === 'OWNER' || access.actions.includes(action);
}

export function assetView(row: AssetAccessRow, extras: Record<string, unknown> = {}): Record<string, unknown> {
  const { effective_canonical_kind: effective, ...rest } = row as any;
  return {
    ...rest,
    canonicalKind: typeof rest.canonical_kind === 'string' && rest.canonical_kind ? rest.canonical_kind : (effective ?? canonicalizeKind(rest.kind)),
    ...extras,
  };
}

/** 版本视图：非 OWNER 且无 `ast.content.read` 时对冻结原文脱敏。 */
export function versionView(access: ResolvedVersionAccess): Record<string, unknown> {
  const {
    tenant_id, kind, effective_canonical_kind,
    status, replaced_by_version_id, deprecated_at, deprecated_by, deprecation_reason, lifecycle_revision,
    ...version
  } = access.row;
  const canReadContent = accessAllows(access, 'ast.content.read');
  const lifecycleStatus = status === 'DEPRECATED' ? 'DEPRECATED' : 'ACTIVE';
  const iso = (value: unknown): string | null =>
    value instanceof Date ? value.toISOString() : typeof value === 'string' && value ? value : null;
  const base: Record<string, unknown> = {
    ...version,
    tenantId: tenant_id,
    assetKind: kind,
    canonicalKind: effective_canonical_kind ?? canonicalizeKind(kind),
    accessSource: access.accessSource,
    contentRedacted: !canReadContent,
    contentDigest: version.content_digest ?? null,
    // EAAGP-001 S2：生命周期字段与冻结正文分离；历史读取仍返回原 content_digest。
    lifecycleStatus,
    consumable: lifecycleStatus === 'ACTIVE',
    replacedBy: replaced_by_version_id ?? null,
    deprecatedAt: iso(deprecated_at),
    deprecatedBy: deprecated_by ?? null,
    deprecationReason: deprecation_reason ?? null,
    lifecycleRevision: Number(lifecycle_revision ?? 1),
  };
  if (!canReadContent) {
    delete base.schema;
    delete base.deps;
    delete base.acl;
    delete base.source;
  }
  return base;
}
