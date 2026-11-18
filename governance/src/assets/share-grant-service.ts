/**
 * EAAGP-001 S1 ShareGrant 服务（`/api/v1/asset-shares`）。
 *
 * 契约：`architecture-design-package.md` §4.9 + H-SEC-02（Human／2026-11-09 已批准）
 *   - 仅允许只读动作 `ast.version.read` / `ast.content.read`；consume/export/write/execute 一律 422；
 *   - expiresAt 必填，最长 90 天，到期自动失效；
 *   - 撤权为逻辑撤销（revokedAt/revokedBy/reason + revision+1），保留审计，下一请求即时生效；
 *   - 只有资产所有者租户成员可创建/撤销；grantee 不能再共享。
 *
 * P0-2：`/api/v1/asset-shares` 的 POST 走 canonical 六段键 IdempotencyRecord（见 idempotency.ts）。
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { isOwnerTenant, loadVersionRow, SHAREABLE_ACTIONS } from './access.js';
import { auditAssetAllow } from './audit-service.js';
import {
  actorOf, ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope, parseLimit, principalIdOf,
  requestIdOf, requireHumanActor,
} from './identity.js';

export const SHARE_GRANT_MAX_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const SHARE_GRANT_STATUSES = Object.freeze(['ACTIVE', 'REVOKED', 'EXPIRED']);

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

export function shareGrantStatus(row: any, now = Date.now()): 'ACTIVE' | 'REVOKED' | 'EXPIRED' {
  if (row.revoked_at) return 'REVOKED';
  const expiresAt = row.expires_at instanceof Date ? row.expires_at.getTime() : Date.parse(String(row.expires_at));
  return Number.isFinite(expiresAt) && expiresAt > now ? 'ACTIVE' : 'EXPIRED';
}

export function shareGrantView(row: any): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    versionId: row.version_id,
    assetId: row.asset_id,
    ownerTenantId: row.owner_tenant_id,
    granteeTenantId: row.grantee_tenant_id ?? null,
    granteeSubjectId: row.grantee_subject_id ?? null,
    actions: Array.isArray(row.actions) ? row.actions : [],
    expiresAt: iso(row.expires_at),
    revokedAt: iso(row.revoked_at),
    revokedBy: row.revoked_by ?? null,
    revocationReason: row.revocation_reason ?? null,
    revision: row.revision,
    status: shareGrantStatus(row),
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function normalizeShareActions(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length) throw assetError(422, 'SHARE_ACTIONS_REQUIRED', `actions must contain at least one of ${SHAREABLE_ACTIONS.join('/')}`);
  const actions = [...new Set(value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean))];
  if (!actions.length) throw assetError(422, 'SHARE_ACTIONS_REQUIRED', `actions must contain at least one of ${SHAREABLE_ACTIONS.join('/')}`);
  const forbidden = actions.filter((action) => !(SHAREABLE_ACTIONS as readonly string[]).includes(action));
  if (forbidden.length) {
    throw assetError(422, 'SHARE_ACTION_NOT_ALLOWED', `ShareGrant only allows read actions: ${SHAREABLE_ACTIONS.join(', ')}`, { forbidden, allowed: [...SHAREABLE_ACTIONS] });
  }
  return actions;
}

function normalizeGrantee(input: { tenantId?: unknown; subjectId?: unknown }): { granteeTenantId: string | null; granteeSubjectId: string | null } {
  const toValue = (value: unknown, field: string): string | null => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') throw assetError(422, 'SHARE_GRANTEE_INVALID', `${field} must be a non-empty string`);
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^(?:\*|any|all|anonymous)$/i.test(trimmed) || trimmed.includes('*')) {
      throw assetError(422, 'SHARE_GRANTEE_INVALID', `${field} must not be a wildcard or anonymous grantee`);
    }
    return trimmed;
  };
  const granteeTenantId = toValue(input.tenantId, 'granteeTenantId');
  const granteeSubjectId = toValue(input.subjectId, 'granteeSubjectId');
  if (!granteeTenantId && !granteeSubjectId) throw assetError(422, 'SHARE_GRANTEE_REQUIRED', 'granteeTenantId or granteeSubjectId is required');
  return { granteeTenantId, granteeSubjectId };
}

function normalizeExpiry(value: unknown, now: Date): string {
  if (typeof value !== 'string' || !value.trim()) throw assetError(422, 'SHARE_EXPIRY_REQUIRED', 'expiresAt is required');
  const expiresAt = Date.parse(value);
  if (Number.isNaN(expiresAt)) throw assetError(422, 'SHARE_EXPIRY_INVALID', 'expiresAt must be an ISO timestamp');
  const delta = expiresAt - now.getTime();
  if (delta <= 0) throw assetError(422, 'SHARE_EXPIRY_INVALID', 'expiresAt must be in the future');
  if (delta > SHARE_GRANT_MAX_TTL_MS) throw assetError(422, 'SHARE_EXPIRY_TOO_LONG', 'ShareGrant lifetime must not exceed 90 days');
  return new Date(expiresAt).toISOString();
}

/** `POST /api/v1/asset-shares`：创建精确版本共享。 */
export async function createShareGrant(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.shareCreate, resourceType: 'share_grant' };
  requireHumanActor(req, ctx);
  const scope = assetTenantScope(req, body.ownerTenantId, ctx);
  if (typeof body.versionId !== 'string' || !body.versionId.trim()) throw assetError(400, 'SHARE_VERSION_REQUIRED', 'versionId is required');
  const versionId = body.versionId.trim();
  const version = await loadVersionRow(pool, versionId);
  if (!version) throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
  if (!isOwnerTenant(scope, version.tenant_id)) {
    throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found', ctx, version.tenant_id);
  }
  const grantee = normalizeGrantee({ tenantId: body.granteeTenantId, subjectId: body.granteeSubjectId });
  const actions = normalizeShareActions(body.actions);
  const now = new Date();
  const expiresAt = normalizeExpiry(body.expiresAt, now);
  const grantId = typeof body.id === 'string' && /^grant_[A-Za-z0-9_.-]+$/.test(body.id) ? body.id : `grant_${randomUUID()}`;
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 512) : null;
  const actor = actorOf(req);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO share_grant
         (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, grantee_subject_id,
          actions, expires_at, revision, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,1,$10) RETURNING *`,
      [grantId, version.tenant_id, versionId, version.asset_id, version.tenant_id, grantee.granteeTenantId, grantee.granteeSubjectId, JSON.stringify(actions), expiresAt, actor.actorId],
    );
    await auditAssetAllow(client, {
      tenantId: version.tenant_id, action: ASSET_ACTIONS.shareCreate, resourceType: 'share_grant', resourceId: grantId,
      safeReasonCode: 'SHARE_GRANT_CREATED', actorType: actor.actorType, actorId: actor.actorId, requestId: requestIdOf(req),
      payload: { grantId, versionId, actions, granteeTenantId: grantee.granteeTenantId, granteeSubjectId: grantee.granteeSubjectId, expiresAt, reason },
    });
    await client.query('COMMIT');
    return shareGrantView(inserted.rows[0]);
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23505' && error?.constraint === 'share_grant_pkey') {
      throw assetError(409, 'SHARE_GRANT_EXISTS', 'a share grant with this id already exists', { grantId });
    }
    throw error;
  } finally {
    client.release();
  }
}

function grantVisible(scope: string[] | null, principalId: string, row: any): boolean {
  if (scope === null) return true;
  if (isOwnerTenant(scope, row.owner_tenant_id)) return true;
  if (typeof row.grantee_tenant_id === 'string' && scope.includes(row.grantee_tenant_id)) return true;
  return typeof row.grantee_subject_id === 'string' && row.grantee_subject_id === principalId;
}

/** `GET /api/v1/asset-shares`：owner／grantee 可见的共享列表。 */
export async function listShareGrants(pool: Db, req: any): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const scope = assetTenantScope(req, query.tenantId, { action: ASSET_ACTIONS.shareRead, resourceType: 'share_grant' });
  if (scope !== null && scope.length === 0) return { items: [], nextCursor: null };
  const principalId = principalIdOf(req);
  const values: unknown[] = [];
  const add = (value: unknown): string => { values.push(value); return `$${values.length}`; };
  const filters: string[] = [];
  if (scope !== null) {
    const tenants = add(scope);
    const principal = add(principalId);
    filters.push(`(owner_tenant_id = ANY(${tenants}::text[]) OR grantee_tenant_id = ANY(${tenants}::text[]) OR grantee_subject_id = ${principal})`);
  }
  if (typeof query.versionId === 'string' && query.versionId.trim()) filters.push(`version_id = ${add(query.versionId.trim())}`);
  if (typeof query.granteeTenantId === 'string' && query.granteeTenantId.trim()) filters.push(`grantee_tenant_id = ${add(query.granteeTenantId.trim())}`);
  if (typeof query.status === 'string' && query.status.trim()) {
    const status = query.status.trim().toUpperCase();
    if (!SHARE_GRANT_STATUSES.includes(status as any)) throw assetError(400, 'SHARE_STATUS_INVALID', `status must be one of ${SHARE_GRANT_STATUSES.join('/')}`);
    if (status === 'ACTIVE') filters.push('revoked_at IS NULL AND expires_at > now()');
    if (status === 'REVOKED') filters.push('revoked_at IS NOT NULL');
    if (status === 'EXPIRED') filters.push('revoked_at IS NULL AND expires_at <= now()');
  }
  const limit = parseLimit(query.limit, 50, 100);
  if (typeof query.cursor === 'string' && query.cursor) filters.push(`id > ${add(query.cursor)}`);
  else if (query.cursor !== undefined && query.cursor !== null && query.cursor !== '') throw assetError(400, 'ASSET_CURSOR_INVALID', 'cursor must be an opaque string');
  values.push(limit + 1);
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const rows = (await pool.query(`SELECT * FROM share_grant ${where} ORDER BY id LIMIT $${values.length}`, values)).rows;
  const page = rows.slice(0, limit);
  return {
    items: page.map(shareGrantView),
    nextCursor: rows.length > limit ? String(page[page.length - 1]?.id ?? '') || null : null,
  };
}

async function loadGrant(pool: Db, grantId: string): Promise<any | null> {
  return (await pool.query('SELECT * FROM share_grant WHERE id=$1', [grantId])).rows[0] ?? null;
}

/** `GET /api/v1/asset-shares/:id`：owner／grantee 可见详情。 */
export async function getShareGrant(pool: Db, req: any): Promise<Record<string, unknown>> {
  const grantId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.shareRead, resourceType: 'share_grant', resourceId: grantId };
  const scope = assetTenantScope(req, (req.query ?? {}).tenantId, ctx);
  const row = await loadGrant(pool, grantId);
  if (!row) throw assetError(404, 'SHARE_GRANT_NOT_FOUND', 'share grant not found');
  if (!grantVisible(scope, principalIdOf(req), row)) throw assetDenialError(404, 'SHARE_GRANT_NOT_FOUND', 'share grant not found', ctx, row.owner_tenant_id);
  return shareGrantView(row);
}

/** `DELETE /api/v1/asset-shares/:id`：逻辑撤销（revision 乐观锁 + reason）。 */
export async function revokeShareGrant(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const grantId = String(req.params.id);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const query = (req.query ?? {}) as Record<string, unknown>;
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.shareRevoke, resourceType: 'share_grant', resourceId: grantId };
  requireHumanActor(req, ctx);
  const scope = assetTenantScope(req, query.tenantId ?? body.tenantId, ctx);
  const row = await loadGrant(pool, grantId);
  if (!row) throw assetError(404, 'SHARE_GRANT_NOT_FOUND', 'share grant not found');
  if (!isOwnerTenant(scope, row.owner_tenant_id)) throw assetDenialError(404, 'SHARE_GRANT_NOT_FOUND', 'share grant not found', ctx, row.owner_tenant_id);
  if (row.revoked_at) throw assetError(409, 'SHARE_ALREADY_REVOKED', 'share grant was already revoked', { grantId, revision: row.revision });
  const rawRevision = body.revision ?? query.revision;
  const revision = typeof rawRevision === 'string' && /^\d+$/.test(rawRevision) ? Number(rawRevision) : rawRevision;
  if (!Number.isInteger(revision) || Number(revision) < 1) throw assetError(400, 'SHARE_REVISION_REQUIRED', 'revision is required to revoke a share grant');
  const rawReason = body.reason ?? query.reason;
  if (typeof rawReason !== 'string' || !rawReason.trim()) throw assetError(400, 'SHARE_REVOCATION_REASON_REQUIRED', 'a revocation reason is required');
  const reason = rawReason.trim().slice(0, 1024);
  const actor = actorOf(req);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE share_grant
          SET revoked_at = now(), revoked_by = $2, revocation_reason = $3, revision = revision + 1, updated_at = now()
        WHERE id = $1 AND revision = $4 AND revoked_at IS NULL
        RETURNING *`,
      [grantId, actor.actorId, reason, revision],
    );
    if (!updated.rows[0]) {
      const current = (await client.query('SELECT revision, revoked_at FROM share_grant WHERE id=$1', [grantId])).rows[0];
      if (!current) throw assetError(404, 'SHARE_GRANT_NOT_FOUND', 'share grant not found');
      if (current.revoked_at) throw assetError(409, 'SHARE_ALREADY_REVOKED', 'share grant was already revoked', { grantId, revision: current.revision });
      throw assetError(409, 'ASSET_REVISION_CONFLICT', 'share grant revision does not match', { expectedRevision: revision, currentRevision: current.revision });
    }
    await auditAssetAllow(client, {
      tenantId: row.owner_tenant_id, action: ASSET_ACTIONS.shareRevoke, resourceType: 'share_grant', resourceId: grantId,
      safeReasonCode: 'SHARE_GRANT_REVOKED', actorType: actor.actorType, actorId: actor.actorId, requestId: requestIdOf(req),
      payload: { grantId, versionId: row.version_id, reason },
    });
    await client.query('COMMIT');
    return shareGrantView(updated.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
