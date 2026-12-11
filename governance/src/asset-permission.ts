/**
 * EAAGP-PHASE2-P0 / P0-2：最小 AssetPermission（资产维护权限）。
 *
 * 依据（FROZEN 输入）：
 *   docs/planning/P0-1-对象边界与契约冻结.md §1.2（AssetPermission ≠ Grant）/§6.2（边界规则）/
 *     §9.1（最小 AssetPermission 强制）/§13
 *   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §6（四层权限、拒绝优先、租户隔离、M1 最小实现）
 *
 * 语义（本卡实现的最小闭包，不做深度 ABAC）：
 *   - 层级：VIEW < EDIT < MAINTAIN；高等级蕴含低等级。
 *     VIEW=读资产/版本；EDIT=编辑内容（草稿/依赖）；MAINTAIN=发布、生命周期、授权管理。
 *   - 主体：user / team / role / tenant；M1 的 team/tenant 只按租户成员集合匹配（无组织目录），
 *     这是**最小实现**而非完整组织模型（架构 §6.3 的 P1 才做组织投影）。
 *   - 默认：同租户的人类主体默认 VIEW（只读）；资产 Owner 与 admin 角色默认 MAINTAIN；
 *     **显式 DENY 优先**，可覆盖 Owner/admin 默认（架构 §6.2 规则 5）。
 *   - 租户：资产租户必须命中调用方权威 scope；跨租户统一 404（不泄露存在性）并写拒绝审计。
 *   - 撤销：逻辑撤销（revoked_at），授权事实保留；撤销后下一请求即时失效（每次现查，不缓存）。
 *   - 边界：AssetPermission **不是** MKT Grant、不是 SEC Approval/PolicyDecision；
 *     资产 API 的最小权限只在本模块与 P0-4 的资产 API 内强制，不改既有 PDP/PEP 语义。
 *
 * 审计：授权变更写 `asset_audit_event`（本卡冻结的事件名见 docs/contracts/asset-lifecycle-events.md）：
 *   ast.permission.grant / ast.permission.revoke。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from './compiler.js';
import { auditAssetAllow, assetRouteHandler } from './assets/audit-service.js';
import {
  actorOf, assetDenialError, assetError, assetTenantScope, requestIdOf, requireHumanActor,
} from './assets/identity.js';
import { isOwnerTenant, loadAssetRow } from './assets/access.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** P0-2 新增的域内审计/事件名（不改既有 action-registry 语义；登记在 docs/contracts）。 */
export const ASSET_V2_ACTIONS = Object.freeze({
  typeRegister: 'ast.type.register',
  lifecycleEvaluate: 'ast.version.evaluate',
  lifecycleApprove: 'ast.version.approve',
  permissionGrant: 'ast.permission.grant',
  permissionRevoke: 'ast.permission.revoke',
} as const);

export const ASSET_PERMISSION_LEVELS = Object.freeze(['VIEW', 'EDIT', 'MAINTAIN'] as const);
export type AssetPermissionLevel = (typeof ASSET_PERMISSION_LEVELS)[number];
export const ASSET_PERMISSION_RANK: Record<AssetPermissionLevel, number> = Object.freeze({ VIEW: 1, EDIT: 2, MAINTAIN: 3 });
export const ASSET_SUBJECT_KINDS = Object.freeze(['user', 'team', 'role', 'tenant'] as const);
export type AssetSubjectKind = (typeof ASSET_SUBJECT_KINDS)[number];
export const ASSET_PERMISSION_EFFECTS = Object.freeze(['ALLOW', 'DENY'] as const);
export type AssetPermissionEffect = (typeof ASSET_PERMISSION_EFFECTS)[number];

export const PERMISSION_DENIED_CODE = 'ASSET_PERMISSION_DENIED';
export const PERMISSION_CONFLICT_CODE = 'ASSET_PERMISSION_CONFLICT';
export const PERMISSION_INVALID_CODE = 'ASSET_PERMISSION_INVALID';
export const PERMISSION_TENANT_MISMATCH_CODE = 'ASSET_PERMISSION_TENANT_MISMATCH';
export const PERMISSION_VERSION_INVALID_CODE = 'ASSET_PERMISSION_VERSION_INVALID';

export interface AssetPermissionDecision {
  allowed: boolean;
  reason: 'OWNER' | 'ADMIN' | 'GRANT' | 'BASE_READ' | 'EXPLICIT_DENY' | 'INSUFFICIENT' | 'NO_PRINCIPAL';
  level: AssetPermissionLevel;
  /** 调用方在该资产（可选版本）上的有效权限集合。 */
  effective: Record<AssetPermissionLevel, boolean>;
  rows: any[];
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const iso = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' && value ? value : null;

export function isAssetPermissionLevel(value: unknown): value is AssetPermissionLevel {
  return typeof value === 'string' && (ASSET_PERMISSION_LEVELS as readonly string[]).includes(value);
}

export function isAssetSubjectKind(value: unknown): value is AssetSubjectKind {
  return typeof value === 'string' && (ASSET_SUBJECT_KINDS as readonly string[]).includes(value);
}

function permissionView(row: any): Record<string, unknown> {
  return {
    id: row.id,
    assetId: row.asset_id,
    versionId: row.version_id ?? null,
    tenantId: row.tenant_id,
    subjectKind: row.subject_kind,
    subject: row.subject,
    permission: row.permission,
    effect: row.effect,
    grantedBy: row.granted_by ?? null,
    grantedAt: iso(row.granted_at),
    revokedAt: iso(row.revoked_at),
    revokedBy: row.revoked_by ?? null,
    revocationReason: row.revocation_reason ?? null,
    active: !row.revoked_at,
  };
}

/** 主体匹配谓词：M1 的 team/tenant 按租户成员集合匹配（最小实现）。 */
async function loadPermissionRows(
  db: Db,
  input: { assetId: string; versionId: string | null; tenantId: string; principalId: string; tenantIds: string[]; roles: string[] },
): Promise<any[]> {
  const { assetId, versionId, tenantId, principalId, tenantIds, roles } = input;
  return (await db.query(
    `SELECT * FROM asset_permission
      WHERE asset_id=$1 AND tenant_id=$2 AND revoked_at IS NULL
        AND (version_id IS NULL OR ($3::text IS NOT NULL AND version_id=$3))
        AND (
          (subject_kind='user' AND subject=$4)
          OR (subject_kind='role' AND subject = ANY($5::text[]))
          OR (subject_kind IN ('team','tenant') AND subject = ANY($6::text[]))
        )
      ORDER BY permission, subject_kind, subject`,
    [assetId, tenantId, versionId, principalId, roles, tenantIds],
  )).rows;
}

function decisionFromRows(rows: any[], input: { owner: boolean; admin: boolean; human: boolean; level: AssetPermissionLevel }): AssetPermissionDecision {
  const required = ASSET_PERMISSION_RANK[input.level];
  const effective: Record<AssetPermissionLevel, boolean> = { VIEW: false, EDIT: false, MAINTAIN: false };
  for (const level of ASSET_PERMISSION_LEVELS) {
    const rank = ASSET_PERMISSION_RANK[level];
    const denied = rows.some((row) => row.effect === 'DENY' && ASSET_PERMISSION_RANK[row.permission as AssetPermissionLevel] <= rank);
    const grantedByRow = rows.some((row) => row.effect === 'ALLOW' && ASSET_PERMISSION_RANK[row.permission as AssetPermissionLevel] >= rank);
    const base = input.owner || input.admin || (input.human && level === 'VIEW');
    // DENY 优先：显式 DENY 覆盖 Owner/admin 默认与 ALLOW 授受（架构 §6.2 规则 5）。
    effective[level] = !denied && (grantedByRow || base);
  }
  const allowed = effective[input.level];
  const reason: AssetPermissionDecision['reason'] = allowed
    ? (input.owner ? 'OWNER' : input.admin ? 'ADMIN' : rows.some((row) => row.effect === 'ALLOW' && ASSET_PERMISSION_RANK[row.permission as AssetPermissionLevel] >= required) ? 'GRANT' : 'BASE_READ')
    : rows.some((row) => row.effect === 'DENY' && ASSET_PERMISSION_RANK[row.permission as AssetPermissionLevel] <= required) ? 'EXPLICIT_DENY' : 'INSUFFICIENT';
  return { allowed, reason, level: input.level, effective, rows };
}

function principalFacts(req: any): { principalId: string; tenantIds: string[]; roles: string[]; human: boolean } {
  const auth = req?.auth ?? {};
  const actor = actorOf(req);
  const tenantIds: string[] = [];
  for (const item of (Array.isArray(auth.tenantIds) ? auth.tenantIds : []) as unknown[]) {
    if (!isNonEmptyString(item)) continue;
    const value = item.trim();
    if (!tenantIds.includes(value)) tenantIds.push(value);
  }
  const roles: string[] = [];
  for (const item of (Array.isArray(auth.roles) ? auth.roles : []) as unknown[]) {
    if (!isNonEmptyString(item)) continue;
    const value = item.trim().toLowerCase();
    if (!roles.includes(value)) roles.push(value);
  }
  return { principalId: actor.actorId, tenantIds, roles, human: actor.actorType === 'human' };
}

/**
 * 计算调用方在某资产/版本上的有效 AssetPermission。
 * 纯查询（不写审计）；拒绝审计由 `requireAssetPermission` 抛出带 `auditDenial` 的错误后写。
 */
export async function resolveAssetPermission(
  db: Db,
  req: any,
  input: { assetId: string; versionId?: string | null; tenantId: string; owner?: string | null; level: AssetPermissionLevel },
): Promise<AssetPermissionDecision> {
  const facts = principalFacts(req);
  if (process.env.AUTH_DISABLED === 'true') {
    return { allowed: true, reason: 'ADMIN', level: input.level, effective: { VIEW: true, EDIT: true, MAINTAIN: true }, rows: [] };
  }
  const rows = await loadPermissionRows(db, {
    assetId: input.assetId,
    versionId: input.versionId ?? null,
    tenantId: input.tenantId,
    principalId: facts.principalId,
    tenantIds: facts.tenantIds,
    roles: facts.roles,
  });
  const owner = isNonEmptyString(input.owner) && input.owner === facts.principalId;
  const admin = facts.roles.includes('admin');
  return decisionFromRows(rows, { owner, admin, human: facts.human, level: input.level });
}

/**
 * 资产 API 最小权限守卫：租户隔离（跨租户 404）+ 最小权限（不足 403）。
 * 抛出的错误带 `auditDenial`，由 `assetRouteHandler` 统一写拒绝审计并投影 requestId/decisionId。
 */
export async function requireAssetPermission(
  db: Db,
  req: any,
  input: {
    assetId: string;
    versionId?: string | null;
    level: AssetPermissionLevel;
    action: string;
    resourceType?: string;
    resourceId?: string | null;
    requestedTenant?: unknown;
    assetRow?: any;
    requireHuman?: boolean;
  },
): Promise<{ asset: any; tenantId: string; actor: ReturnType<typeof actorOf>; decision: AssetPermissionDecision }> {
  const ctx = {
    action: input.action,
    resourceType: input.resourceType ?? 'asset_definition',
    resourceId: input.resourceId ?? input.assetId,
  };
  if (input.requireHuman) requireHumanActor(req, ctx);
  const scope = assetTenantScope(req, input.requestedTenant, ctx);
  const asset = input.assetRow ?? await loadAssetRow(db, input.assetId);
  if (!asset) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, scope?.[0] ?? 'unknown');
  if (!isOwnerTenant(scope, asset.tenant_id)) {
    throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, asset.tenant_id);
  }
  const decision = await resolveAssetPermission(db, req, {
    assetId: asset.id,
    versionId: input.versionId ?? null,
    tenantId: asset.tenant_id,
    owner: asset.owner,
    level: input.level,
  });
  if (!decision.allowed) {
    const error = assetDenialError(
      403,
      PERMISSION_DENIED_CODE,
      `principal requires ${input.level} on asset ${asset.id} (denied by explicit grant or insufficient permission)`,
      ctx,
      asset.tenant_id,
    );
    error.details = { assetId: asset.id, required: input.level, reason: decision.reason, effective: decision.effective };
    throw error;
  }
  return { asset, tenantId: asset.tenant_id, actor: actorOf(req), decision };
}

function normalizeSubjectKind(value: unknown): AssetSubjectKind {
  if (!isAssetSubjectKind(value)) {
    throw assetError(422, PERMISSION_INVALID_CODE, `subjectKind must be one of ${ASSET_SUBJECT_KINDS.join('/')}`, { field: 'subjectKind' });
  }
  return value;
}

function normalizeSubject(value: unknown): string {
  if (!isNonEmptyString(value)) throw assetError(422, PERMISSION_INVALID_CODE, 'subject must be a non-empty string', { field: 'subject' });
  const subject = value.trim();
  if (subject.length > 200) throw assetError(422, PERMISSION_INVALID_CODE, 'subject must be at most 200 characters', { field: 'subject' });
  return subject;
}

function normalizeEffect(value: unknown): AssetPermissionEffect {
  if (value === undefined || value === null) return 'ALLOW';
  if (typeof value !== 'string' || !(ASSET_PERMISSION_EFFECTS as readonly string[]).includes(value.trim().toUpperCase())) {
    throw assetError(422, PERMISSION_INVALID_CODE, `effect must be one of ${ASSET_PERMISSION_EFFECTS.join('/')}`, { field: 'effect' });
  }
  return value.trim().toUpperCase() as AssetPermissionEffect;
}

function normalizeLevel(value: unknown): AssetPermissionLevel {
  if (!isAssetPermissionLevel(value)) {
    throw assetError(422, PERMISSION_INVALID_CODE, `permission must be one of ${ASSET_PERMISSION_LEVELS.join('/')}`, { field: 'permission' });
  }
  return value;
}

export function registerAssetPermissionRoutes(app: FastifyInstance, pool: Pool): void {
  // ==================== 授权列表（需要 VIEW） ====================
  app.get('/api/v1/assets/:id/permissions', assetRouteHandler(pool, async (req: any) => {
    const assetId = String(req.params.id);
    const { asset, decision } = await requireAssetPermission(pool, req, {
      assetId,
      level: 'VIEW',
      action: 'ast.permission.read',
      resourceType: 'asset_permission',
    });
    const rows = (await pool.query(
      `SELECT * FROM asset_permission WHERE asset_id=$1 AND tenant_id=$2
        ORDER BY revoked_at NULLS FIRST, granted_at DESC`,
      [asset.id, asset.tenant_id],
    )).rows;
    return {
      assetId: asset.id,
      tenantId: asset.tenant_id,
      items: rows.map(permissionView),
      caller: {
        principalId: actorOf(req).actorId,
        level: decision.level,
        reason: decision.reason,
        effective: decision.effective,
      },
      nextCursor: null,
    };
  }));

  // ==================== 授权（需要 MAINTAIN；写审计） ====================
  app.post('/api/v1/assets/:id/permissions', assetRouteHandler(pool, async (req: any) => {
    const assetId = String(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { asset, tenantId, actor } = await requireAssetPermission(pool, req, {
      assetId,
      level: 'MAINTAIN',
      action: ASSET_V2_ACTIONS.permissionGrant,
      resourceType: 'asset_permission',
      requestedTenant: body.tenantId,
      requireHuman: true,
    });
    const requestedTenant = typeof body.tenantId === 'string' && body.tenantId.trim() ? body.tenantId.trim() : null;
    if (requestedTenant && requestedTenant !== tenantId) {
      throw assetError(422, PERMISSION_TENANT_MISMATCH_CODE, 'permission rows must belong to the asset tenant', { tenantId: requestedTenant });
    }
    const subjectKind = normalizeSubjectKind(body.subjectKind ?? body.subject_kind);
    const subject = normalizeSubject(body.subject ?? body.subjectId);
    const permission = normalizeLevel(body.permission);
    const effect = normalizeEffect(body.effect);
    const versionId = typeof body.versionId === 'string' && body.versionId.trim() ? body.versionId.trim() : null;
    if (versionId) {
      const version = (await pool.query('SELECT id FROM asset_version WHERE id=$1 AND asset_id=$2', [versionId, asset.id])).rows[0];
      if (!version) throw assetError(422, PERMISSION_VERSION_INVALID_CODE, `version ${versionId} does not belong to asset ${asset.id}`, { versionId });
    }
    if (typeof body.reason === 'string' && body.reason.length > 500) throw assetError(422, PERMISSION_INVALID_CODE, 'reason must be at most 500 characters');

    const existing = (await pool.query(
      `SELECT * FROM asset_permission
        WHERE asset_id=$1 AND version_id IS NOT DISTINCT FROM $2 AND subject_kind=$3 AND subject=$4
          AND permission=$5 AND revoked_at IS NULL`,
      [asset.id, versionId, subjectKind, subject, permission],
    )).rows[0];
    if (existing) {
      if (existing.effect === effect) return { permission: permissionView(existing), idempotentReplay: true };
      throw assetError(409, PERMISSION_CONFLICT_CODE, 'an active grant already exists with a different effect; revoke it first', {
        permissionId: existing.id, currentEffect: existing.effect, requestedEffect: effect,
      });
    }

    const id = `perm.${randomUUID()}`;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const row = (await client.query(
        `INSERT INTO asset_permission (id, asset_id, version_id, tenant_id, subject_kind, subject, permission, effect, granted_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [id, asset.id, versionId, tenantId, subjectKind, subject, permission, effect, actor.actorId],
      )).rows[0];
      const payload = {
        permissionId: id,
        assetId: asset.id,
        versionId,
        subjectKind,
        subject,
        permission,
        effect,
        reason: typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null,
      };
      await auditAssetAllow(client, {
        tenantId,
        action: ASSET_V2_ACTIONS.permissionGrant,
        resourceType: 'asset_permission',
        resourceId: id,
        safeReasonCode: 'ASSET_PERMISSION_GRANTED',
        actorType: actor.actorType,
        actorId: actor.actorId,
        requestId: requestIdOf(req),
        payload,
        payloadHash: digestContent(payload),
        classification: 'internal',
      });
      await client.query('COMMIT');
      return { permission: permissionView(row), idempotentReplay: false };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }));

  // ==================== 撤销（需要 MAINTAIN；写审计） ====================
  app.delete('/api/v1/assets/:id/permissions/:permissionId', assetRouteHandler(pool, async (req: any) => {
    const assetId = String(req.params.id);
    const permissionId = String(req.params.permissionId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { asset, tenantId, actor } = await requireAssetPermission(pool, req, {
      assetId,
      level: 'MAINTAIN',
      action: ASSET_V2_ACTIONS.permissionRevoke,
      resourceType: 'asset_permission',
      resourceId: permissionId,
      requestedTenant: body.tenantId ?? (req.query as any)?.tenantId,
      requireHuman: true,
    });
    const row = (await pool.query('SELECT * FROM asset_permission WHERE id=$1 AND asset_id=$2', [permissionId, asset.id])).rows[0];
    if (!row) throw assetDenialError(404, 'ASSET_PERMISSION_NOT_FOUND', 'permission not found', {
      action: ASSET_V2_ACTIONS.permissionRevoke, resourceType: 'asset_permission', resourceId: permissionId,
    }, tenantId);
    if (row.revoked_at) return { permission: permissionView(row), idempotentReplay: true };
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 500) : null;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const updated = (await client.query(
        `UPDATE asset_permission SET revoked_at=now(), revoked_by=$2, revocation_reason=$3
          WHERE id=$1 AND revoked_at IS NULL RETURNING *`,
        [permissionId, actor.actorId, reason],
      )).rows[0];
      if (!updated) {
        await client.query('ROLLBACK');
        const current = (await pool.query('SELECT * FROM asset_permission WHERE id=$1', [permissionId])).rows[0];
        return { permission: permissionView(current), idempotentReplay: true };
      }
      const payload = {
        permissionId,
        assetId: asset.id,
        versionId: updated.version_id ?? null,
        subjectKind: updated.subject_kind,
        subject: updated.subject,
        permission: updated.permission,
        effect: updated.effect,
        reason,
      };
      await auditAssetAllow(client, {
        tenantId,
        action: ASSET_V2_ACTIONS.permissionRevoke,
        resourceType: 'asset_permission',
        resourceId: permissionId,
        safeReasonCode: 'ASSET_PERMISSION_REVOKED',
        actorType: actor.actorType,
        actorId: actor.actorId,
        requestId: requestIdOf(req),
        payload,
        payloadHash: digestContent(payload),
        classification: 'internal',
      });
      await client.query('COMMIT');
      return { permission: permissionView(updated), idempotentReplay: false };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }));
}
