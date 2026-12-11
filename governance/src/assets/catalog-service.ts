/**
 * EAAGP-001 S1 服务端资产目录（Catalog query service）。
 *
 * 职责：
 *   - `/api/v1/assets` 服务端筛选（canonicalKind／name／tags／owner／status）＋稳定游标；
 *   - 创建资产定义时保留 tags/source/license/canonicalKind（契约方向不变）；
 *   - 详情、PATCH 元数据（revision 乐观锁）、版本列表／详情、授权范围内引用；
 *   - 跨租户仅通过有效 ShareGrant 可见（见 access.ts）；不可见对象对外 404，拒绝写审计。
 *
 * 错误口径（architecture-design-package.md §6.1）：`{ error: { code, message, requestId, details? } }`；
 * 非 404 的显式拒绝额外带本地 scope 守卫的 `decisionId`（不是 003 PDP Decision）；对外隐藏为 404
 * 的拒绝不投影该字段，守卫 Decision 只保留在服务端 `asset_audit_event` 供对账。
 */
import type { Pool } from 'pg';
import {
  accessAllows, assetView, assetVisibleByGrant, grantActionsByVersion, isOwnerTenant, loadAssetRow, loadVersionRow,
  resolveVersionAccess, versionView,
} from './access.js';
import { auditAssetAllow } from './audit-service.js';
import {
  actorOf, ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope, isAuditReader,
  normalizeCanonicalAssetKind, normalizeCanonicalKindFilter, normalizeStatusFilter, parseLimit, principalIdOf, requestIdOf, requireHumanActor,
} from './identity.js';
import { normalizeVersionLifecycleFilter } from './version-lifecycle.js';

const ASSET_LIST_CONTEXT: AssetRouteContext = { action: ASSET_ACTIONS.assetList, resourceType: 'asset_definition' };

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export function normalizeTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : null;
  if (!list) throw assetError(400, 'ASSET_TAGS_INVALID', 'tags must be an array of strings');
  const tags = [...new Set(list.map((item) => String(item).trim()).filter(Boolean))];
  if (tags.length > 32) throw assetError(422, 'ASSET_TAGS_INVALID', 'at most 32 tags are allowed');
  if (tags.some((tag) => tag.length > 64)) throw assetError(422, 'ASSET_TAGS_INVALID', 'each tag must be at most 64 characters');
  return tags;
}

function normalizeSource(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw assetError(400, 'ASSET_SOURCE_INVALID', 'source must be an object');
  return value as Record<string, unknown>;
}

function normalizeLicense(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw assetError(400, 'ASSET_LICENSE_INVALID', 'license must be a string');
  return value.trim();
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/** 写入侧的单一租户选择：body.tenantId 只在权威成员集合内生效。 */
function resolveWriteTenant(req: any, requested: unknown, ctx: AssetRouteContext): string {
  const scope = assetTenantScope(req, requested, ctx);
  const requestedTenant = typeof requested === 'string' && requested.trim() ? requested.trim() : undefined;
  if (scope === null) return requestedTenant ?? 'default';
  if (!scope.length) throw assetDenialError(403, 'TENANT_MEMBERSHIP_REQUIRED', 'SSO user has no tenant membership', ctx, 'unknown');
  if (requestedTenant) return requestedTenant;
  if (scope.length === 1) return scope[0];
  const defaultTenant = typeof req?.auth?.defaultTenantId === 'string' ? req.auth.defaultTenantId : undefined;
  if (defaultTenant && scope.includes(defaultTenant)) return defaultTenant;
  throw assetError(400, 'TENANT_SELECTION_REQUIRED', 'tenantId is required when the identity has multiple tenants and no default', { tenants: scope });
}

/**
 * GAPA-R1-03：正文显式 `owner` 不是授权。
 *
 * - `AUTH_DISABLED=true` 保持既有开发用法（显式字符串或 null），生产配置禁止该模式。
 * - 认证开启时，普通用户只能把 owner 写成当前 Principal；`admin` 角色按现有 MAINTAIN 语义
 *   可以委托给其他 owner。没有新的委托模型，也不把 owner 相等当成租户或 PDP 的替代。
 *   租户仍只来自 `resolveWriteTenant` 的 Principal 成员集合。
 */
function resolveCreatedAssetOwner(req: any, requested: unknown, actorId: string, ctx: AssetRouteContext, tenantId: string): string | null {
  if (process.env.AUTH_DISABLED === 'true') {
    return typeof requested === 'string' ? requested : null;
  }
  if (requested === undefined || requested === null) return actorId;
  if (typeof requested !== 'string' || !requested.trim()) {
    throw assetError(422, 'ASSET_OWNER_INVALID', 'owner must be a non-empty string', { field: 'owner' });
  }
  const owner = requested.trim();
  if (owner === actorId) return owner;
  const roles: unknown[] = Array.isArray(req?.auth?.roles) ? req.auth.roles : [];
  const admin = roles.some((role) => typeof role === 'string' && role.trim().toLowerCase() === 'admin');
  if (admin) return owner;
  throw assetDenialError(403, 'ASSET_OWNER_FORBIDDEN', 'only an administrator may assign another owner', ctx, tenantId);
}

/** `POST /api/v1/assets`：创建 Definition（保留 tags/source/license/canonicalKind）。 */
export async function createAssetDefinition(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.id !== 'string' || !body.id.trim() || typeof body.kind !== 'string' || !body.kind.trim() || typeof body.name !== 'string' || !body.name.trim()) {
    throw assetError(400, 'ASSET_FIELDS_REQUIRED', 'id/kind/name are required');
  }
  const canonicalKind = normalizeCanonicalAssetKind(body.canonicalKind ?? body.kind);
  const tags = normalizeTags(body.tags);
  const source = normalizeSource(body.source);
  const license = normalizeLicense(body.license);
  const status = normalizeStatusFilter(body.status) ?? 'draft';
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.definitionCreate, resourceType: 'asset_definition', resourceId: body.id.trim() };
  const tenantId = resolveWriteTenant(req, body.tenantId, ctx);
  const actor = actorOf(req);
  const owner = resolveCreatedAssetOwner(req, body.owner, actor.actorId, ctx, tenantId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license, revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,1) RETURNING *`,
      [body.id.trim(), body.kind.trim(), String(body.name).trim(), owner, tenantId, status, canonicalKind, JSON.stringify(tags), JSON.stringify(source), license],
    );
    await auditAssetAllow(client, {
      tenantId, action: ASSET_ACTIONS.definitionCreate, resourceType: 'asset_definition', resourceId: inserted.rows[0].id,
      safeReasonCode: 'ASSET_CREATED', actorType: actor?.actorType ?? 'human', actorId: actor?.actorId ?? 'unknown',
      requestId: requestIdOf(req), payload: { assetId: inserted.rows[0].id, canonicalKind, tags },
    });
    await client.query('COMMIT');
    return assetView(inserted.rows[0], { accessSource: 'OWNER' });
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23505' && error?.constraint === 'asset_definition_pkey') {
      throw assetError(409, 'ASSET_ALREADY_EXISTS', 'an asset with this id already exists', { assetId: body.id });
    }
    throw error;
  } finally {
    client.release();
  }
}

interface CatalogFilters {
  scope: string[] | null;
  principalId: string;
  filters: string[];
  values: unknown[];
}

function catalogFilters(req: any): CatalogFilters {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const scope = assetTenantScope(req, query.tenantId, ASSET_LIST_CONTEXT);
  const filters: string[] = [];
  const values: unknown[] = [];
  const add = (value: unknown): string => { values.push(value); return `$${values.length}`; };

  if (scope !== null) {
    if (!scope.length) return { scope, principalId: principalIdOf(req), filters: ['FALSE'], values: [] };
    const tenants = add(scope);
    const principal = add(principalIdOf(req));
    filters.push(`(ad.tenant_id = ANY(${tenants}::text[]) OR EXISTS (
      SELECT 1 FROM share_grant sg JOIN asset_version av ON av.id = sg.version_id
       WHERE av.asset_id = ad.id AND sg.revoked_at IS NULL AND sg.expires_at > now()
         AND sg.actions ? 'ast.version.read'
         AND (sg.grantee_tenant_id = ANY(${tenants}::text[]) OR sg.grantee_subject_id = ${principal})
    ))`);
  }
  const canonicalKind = query.canonicalKind ?? query.kind;
  if (canonicalKind !== undefined && canonicalKind !== null && canonicalKind !== '') {
    filters.push(`COALESCE(ad.canonical_kind, lower(ad.kind)) = ${add(normalizeCanonicalKindFilter(canonicalKind))}`);
  }
  if (typeof query.q === 'string' && query.q.trim()) {
    filters.push(`ad.name ILIKE ${add(`%${escapeLike(query.q.trim())}%`)} ESCAPE '\\'`);
  } else if (typeof query.name === 'string' && query.name.trim()) {
    filters.push(`ad.name ILIKE ${add(`%${escapeLike(query.name.trim())}%`)} ESCAPE '\\'`);
  }
  const owner = query.ownerId ?? query.owner;
  if (typeof owner === 'string' && owner.trim()) filters.push(`ad.owner = ${add(owner.trim())}`);
  const status = normalizeStatusFilter(query.status ?? query.lifecycleStatus);
  if (status) filters.push(`ad.status = ${add(status)}`);
  const tags = normalizeTags(query.tags);
  if (tags.length) filters.push(`ad.tags @> ${add(JSON.stringify(tags))}::jsonb`);
  return { scope, principalId: principalIdOf(req), filters, values };
}

/** `GET /api/v1/assets`：服务端筛选 + keyset（id）游标 + totalCount。 */
export async function queryCatalog(pool: Db, req: any): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null; totalCount: number }> {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const { scope, principalId, filters, values } = catalogFilters(req);
  if (scope !== null && scope.length === 0) return { items: [], nextCursor: null, totalCount: 0 };
  const whereSql = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const totalCount = Number((await pool.query(`SELECT count(*)::int AS n FROM asset_definition ad ${whereSql}`, [...values])).rows[0]?.n ?? 0);

  const pageValues = [...values];
  const pageFilters = [...filters];
  const cursor = query.cursor;
  if (cursor !== undefined && cursor !== null && cursor !== '') {
    if (typeof cursor !== 'string') throw assetError(400, 'ASSET_CURSOR_INVALID', 'cursor must be an opaque string');
    pageValues.push(cursor);
    pageFilters.push(`ad.id > $${pageValues.length}`);
  }
  const limit = parseLimit(query.limit, 50, 100);
  pageValues.push(limit + 1);
  const pageWhere = pageFilters.length ? `WHERE ${pageFilters.join(' AND ')}` : '';
  const rows = (await pool.query(
    `SELECT ad.*, COALESCE(ad.canonical_kind, lower(ad.kind)) AS effective_canonical_kind
       FROM asset_definition ad ${pageWhere}
      ORDER BY ad.id LIMIT $${pageValues.length}`,
    pageValues,
  )).rows;
  const page = rows.slice(0, limit);
  const items = page.map((row) => assetView(row, {
    accessSource: scope === null || scope.includes(row.tenant_id) ? 'OWNER' : 'SHARE',
  }));
  return { items, nextCursor: rows.length > limit ? String(page[page.length - 1]?.id ?? '') || null : null, totalCount };
}

interface ReferenceEdge {
  direction: 'inbound' | 'outbound';
  relationType: string;
  sourceVersionId: string;
  targetVersionId: string;
  sourcePath: string | null;
  required: boolean;
  reviewStatus: string | null;
  refAssetId: string;
  refAssetName: string;
  refVersion: string;
  refCanonicalKind: string;
}

async function referencesForVersions(pool: Db, versionIds: string[], scope: string[] | null): Promise<ReferenceEdge[]> {
  if (!versionIds.length) return [];
  const args: unknown[] = [versionIds];
  let scopeSql = '';
  if (scope !== null) {
    if (!scope.length) return [];
    args.push(scope);
    scopeSql = ` AND ref_ad.tenant_id = ANY($${args.length}::text[])`;
  }
  const inbound = (await pool.query(
    `SELECT dep.*, ref_ad.id AS ref_asset_id, ref_ad.name AS ref_asset_name,
            ref_av.version AS ref_version, COALESCE(ref_ad.canonical_kind, lower(ref_ad.kind)) AS ref_canonical_kind
       FROM asset_dependencies dep
       JOIN asset_version ref_av ON ref_av.id = dep.source_version_id
       JOIN asset_definition ref_ad ON ref_ad.id = ref_av.asset_id
      WHERE dep.target_version_id = ANY($1::text[])${scopeSql}
      ORDER BY dep.created_at DESC, dep.dependency_id`,
    args,
  )).rows;
  const outbound = (await pool.query(
    `SELECT dep.*, ref_ad.id AS ref_asset_id, ref_ad.name AS ref_asset_name,
            ref_av.version AS ref_version, COALESCE(ref_ad.canonical_kind, lower(ref_ad.kind)) AS ref_canonical_kind
       FROM asset_dependencies dep
       JOIN asset_version ref_av ON ref_av.id = dep.target_version_id
       JOIN asset_definition ref_ad ON ref_ad.id = ref_av.asset_id
      WHERE dep.source_version_id = ANY($1::text[])${scopeSql}
      ORDER BY dep.created_at DESC, dep.dependency_id`,
    args,
  )).rows;
  const toEdge = (direction: 'inbound' | 'outbound') => (row: any): ReferenceEdge => ({
    direction,
    relationType: row.relation_type,
    sourceVersionId: row.source_version_id,
    targetVersionId: row.target_version_id,
    sourcePath: row.source_path ?? null,
    required: Boolean(row.required),
    reviewStatus: row.review_status ?? null,
    refAssetId: row.ref_asset_id,
    refAssetName: row.ref_asset_name,
    refVersion: row.ref_version,
    refCanonicalKind: row.ref_canonical_kind,
  });
  return [...inbound.map(toEdge('inbound')), ...outbound.map(toEdge('outbound'))];
}

async function rolePackageReferences(pool: Db, versionIds: string[], scope: string[] | null): Promise<Record<string, unknown>[]> {
  if (!versionIds.length) return [];
  const args: unknown[] = [versionIds];
  let scopeSql = '';
  if (scope !== null) {
    if (!scope.length) return [];
    args.push(scope);
    scopeSql = ` AND rd.tenant_id = ANY($${args.length}::text[])`;
  }
  return (await pool.query(
    `SELECT rpa.asset_version_id, rp.id AS role_package_id, rp.role_id, rp.version_label, rp.content_digest, rd.tenant_id
       FROM role_package_assets rpa
       JOIN role_package rp ON rp.id = rpa.role_package_id
       JOIN role_definition rd ON rd.id = rp.role_id
      WHERE rpa.asset_version_id = ANY($1::text[])${scopeSql}
      ORDER BY rp.id`,
    args,
  )).rows.map((row) => ({
    assetVersionId: row.asset_version_id,
    rolePackageId: row.role_package_id,
    roleId: row.role_id,
    versionLabel: row.version_label,
    contentDigest: row.content_digest,
    tenantId: row.tenant_id,
  }));
}

async function versionViewsForAsset(
  pool: Db,
  input: { rows: any[]; scope: string[] | null; principalId: string },
): Promise<Record<string, unknown>[]> {
  if (input.scope === null) return input.rows.map((row) => versionView({ row, accessSource: 'OWNER', actions: ['*'] }));
  const sharedVersionIds = input.rows
    .filter((row) => !isOwnerTenant(input.scope, row.tenant_id ?? row.asset_tenant_id))
    .map((row) => row.id);
  const grants = await grantActionsByVersion(pool, { versionIds: sharedVersionIds, scope: input.scope, principalId: input.principalId });
  const items: Record<string, unknown>[] = [];
  for (const row of input.rows) {
    if (isOwnerTenant(input.scope, row.tenant_id ?? row.asset_tenant_id)) {
      items.push(versionView({ row, accessSource: 'OWNER', actions: ['*'] }));
      continue;
    }
    const actions = grants.get(row.id) ?? [];
    // 共享资产只暴露实际被授予的精确版本，未共享版本继续不可见。
    if (!actions.length) continue;
    items.push(versionView({ row, accessSource: 'SHARE', actions }));
  }
  return items;
}

/** `GET /api/v1/assets/:id`：详情 + 版本 + 授权范围内引用 + 审计可用性。 */
export async function getAssetDetail(pool: Db, req: any): Promise<Record<string, unknown>> {
  const assetId = String(req.params.id);
  const query = (req.query ?? {}) as Record<string, unknown>;
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'asset_definition', resourceId: assetId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const raw = await loadAssetRow(pool, assetId);
  if (!raw) throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
  const owner = isOwnerTenant(scope, raw.tenant_id);
  const shared = !owner && (await assetVisibleByGrant(pool, { assetId, scope, principalId: principalIdOf(req) }));
  if (!owner && !shared) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, raw.tenant_id);

  const versionRows = (await pool.query(
    'SELECT av.*, ad.tenant_id AS asset_tenant_id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.asset_id=$1 ORDER BY av.created_at DESC, av.id DESC',
    [assetId],
  )).rows;
  const versions = scope === null
    ? versionRows.map((row) => versionView({ row: { ...row, tenant_id: row.asset_tenant_id }, accessSource: 'OWNER', actions: ['*'] }))
    : await versionViewsForAsset(pool, { rows: versionRows.map((row) => ({ ...row, tenant_id: row.asset_tenant_id })), scope, principalId: principalIdOf(req) });
  const versionIds = versionRows.map((row) => row.id);
  const references = await referencesForVersions(pool, versionIds, scope);
  return {
    ...assetView(raw, { accessSource: owner ? 'OWNER' : 'SHARE' }),
    auditAvailable: isAuditReader(req),
    versions,
    references,
  };
}

/** `PATCH /api/v1/assets/:id`：目录元数据修改（revision 乐观锁）。 */
export async function patchAssetMetadata(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const assetId = String(req.params.id);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.definitionUpdate, resourceType: 'asset_definition', resourceId: assetId };
  requireHumanActor(req, ctx);
  const revision = body.revision;
  if (!Number.isInteger(revision) || Number(revision) < 1) throw assetError(400, 'ASSET_REVISION_REQUIRED', 'revision is required');
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const raw = await loadAssetRow(pool, assetId);
  if (!raw) throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
  if (!isOwnerTenant(scope, raw.tenant_id)) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, raw.tenant_id);

  const sets: string[] = [];
  const values: unknown[] = [];
  const add = (value: unknown): string => { values.push(value); return `$${values.length}`; };
  const changed: string[] = [];
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) throw assetError(422, 'ASSET_NAME_INVALID', 'name must be a non-empty string');
    sets.push(`name = ${add(body.name.trim())}`);
    changed.push('name');
  }
  if (body.tags !== undefined) { sets.push(`tags = ${add(JSON.stringify(normalizeTags(body.tags)))}::jsonb`); changed.push('tags'); }
  if (body.source !== undefined) { sets.push(`source = ${add(JSON.stringify(normalizeSource(body.source)))}::jsonb`); changed.push('source'); }
  if (body.license !== undefined) { sets.push(`license = ${add(normalizeLicense(body.license))}`); changed.push('license'); }
  if (body.owner !== undefined) {
    if (body.owner !== null && typeof body.owner !== 'string') throw assetError(422, 'ASSET_OWNER_INVALID', 'owner must be a string or null');
    sets.push(`owner = ${add(body.owner === null ? null : String(body.owner).trim())}`);
    changed.push('owner');
  }
  if (body.canonicalKind !== undefined) { sets.push(`canonical_kind = ${add(normalizeCanonicalAssetKind(body.canonicalKind))}`); changed.push('canonicalKind'); }
  if (body.status !== undefined) {
    const status = normalizeStatusFilter(body.status);
    if (!status) throw assetError(422, 'ASSET_STATUS_INVALID', 'status must be a non-empty string');
    sets.push(`status = ${add(status)}`);
    changed.push('status');
  }
  if (!sets.length) throw assetError(400, 'ASSET_METADATA_EMPTY', 'at least one metadata field must be provided', { allowed: ['name', 'tags', 'source', 'license', 'owner', 'canonicalKind', 'status'] });

  const revisionParam = add(revision);
  const idParam = add(assetId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE asset_definition SET ${sets.join(', ')}, revision = revision + 1, updated_at = now()
        WHERE id = ${idParam} AND revision = ${revisionParam} RETURNING *`,
      values,
    );
    if (!updated.rows[0]) {
      const current = (await client.query('SELECT revision FROM asset_definition WHERE id=$1', [assetId])).rows[0];
      if (!current) throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
      throw assetError(409, 'ASSET_REVISION_CONFLICT', 'asset metadata revision does not match', { expectedRevision: revision, currentRevision: current.revision });
    }
    const actor = actorOf(req);
    await auditAssetAllow(client, {
      tenantId: raw.tenant_id, action: ASSET_ACTIONS.definitionUpdate, resourceType: 'asset_definition', resourceId: assetId,
      safeReasonCode: 'ASSET_METADATA_UPDATED', actorType: actor.actorType, actorId: actor.actorId,
      requestId: requestIdOf(req), payload: { assetId, fields: changed },
    });
    await client.query('COMMIT');
    return assetView(updated.rows[0], { accessSource: 'OWNER' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** `GET /api/v1/assets/:id/versions`：版本列表（同租户或有效共享）。 */
export async function listAssetVersions(pool: Db, req: any): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
  const assetId = String(req.params.id);
  const query = (req.query ?? {}) as Record<string, unknown>;
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.versionRead, resourceType: 'asset_version', resourceId: assetId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const raw = await loadAssetRow(pool, assetId);
  if (!raw) throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
  const owner = isOwnerTenant(scope, raw.tenant_id);
  const shared = !owner && (await assetVisibleByGrant(pool, { assetId, scope, principalId: principalIdOf(req) }));
  if (!owner && !shared) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, raw.tenant_id);

  const filters = ['ad.id = $1'];
  const values: unknown[] = [assetId];
  const add = (value: unknown): string => { values.push(value); return `$${values.length}`; };
  // S1 兼容：`status` 仍是评估状态（eval_status）；S2 的生命周期用独立 `lifecycleStatus`，
  // 避免把 DEPRECATED 误当成 eval_status 过滤（两套词表不混用）。
  const status = normalizeStatusFilter(query.status);
  if (status) filters.push(`av.eval_status = ${add(status)}`);
  const lifecycleStatus = normalizeVersionLifecycleFilter(query.lifecycleStatus);
  if (lifecycleStatus) filters.push(`av.status = ${add(lifecycleStatus)}`);
  const limit = parseLimit(query.limit, 50, 100);
  if (typeof query.cursor === 'string' && query.cursor) filters.push(`av.id > ${add(query.cursor)}`);
  else if (query.cursor !== undefined && query.cursor !== null && query.cursor !== '') throw assetError(400, 'ASSET_CURSOR_INVALID', 'cursor must be an opaque string');
  values.push(limit + 1);
  const rows = (await pool.query(
    `SELECT av.*, ad.tenant_id AS asset_tenant_id
       FROM asset_version av JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE ${filters.join(' AND ')}
      ORDER BY av.id LIMIT $${values.length}`,
    values,
  )).rows;
  const page = rows.slice(0, limit);
  if (scope === null) {
    return {
      items: page.map((row) => versionView({ row: { ...row, tenant_id: row.asset_tenant_id }, accessSource: 'OWNER', actions: ['*'] })),
      nextCursor: rows.length > limit ? String(page[page.length - 1]?.id ?? '') || null : null,
    };
  }
  const items = await versionViewsForAsset(pool, { rows: page.map((row) => ({ ...row, tenant_id: row.asset_tenant_id })), scope, principalId: principalIdOf(req) });
  return { items, nextCursor: rows.length > limit ? String(page[page.length - 1]?.id ?? '') || null : null };
}

/** `GET /api/v1/asset-versions/:versionId`：版本详情（元数据与原文可分离）。 */
export async function getAssetVersionDetail(pool: Db, req: any): Promise<Record<string, unknown>> {
  const versionId = String(req.params.versionId);
  const query = (req.query ?? {}) as Record<string, unknown>;
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.versionRead, resourceType: 'asset_version', resourceId: versionId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const access = await resolveVersionAccess(pool, { versionId, scope, principalId: principalIdOf(req) });
  if (!access) {
    const raw = await loadVersionRow(pool, versionId);
    throw raw
      ? assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found', ctx, raw.tenant_id)
      : assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
  }
  return versionView(access);
}

/** `GET /api/v1/asset-versions/:versionId/references`：授权范围内引用。 */
export async function listAssetVersionReferences(pool: Db, req: any): Promise<Record<string, unknown>> {
  const versionId = String(req.params.versionId);
  const query = (req.query ?? {}) as Record<string, unknown>;
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.readReferences, resourceType: 'asset_version', resourceId: versionId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const access = await resolveVersionAccess(pool, { versionId, scope, principalId: principalIdOf(req) });
  if (!access) {
    const raw = await loadVersionRow(pool, versionId);
    throw raw
      ? assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found', ctx, raw.tenant_id)
      : assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
  }
  if (!accessAllows(access, ASSET_ACTIONS.readReferences) && !accessAllows(access, ASSET_ACTIONS.versionRead)) {
    throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found', ctx, access.row.tenant_id);
  }
  const references = await referencesForVersions(pool, [versionId], scope);
  const rolePackages = await rolePackageReferences(pool, [versionId], scope);
  return {
    versionId,
    accessSource: access.accessSource,
    snapshotAt: new Date().toISOString(),
    references,
    rolePackages,
  };
}
