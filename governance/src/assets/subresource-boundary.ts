/**
 * GAPA-R1-01 / R1-02：资产子资源的租户与 ShareGrant 边界。
 *
 * 租户只来自已验证 Principal（`buildPrincipal`），不采用请求体或查询参数里的租户。
 * 允许与拒绝都调用现有 `evaluateDecision`，并把同一条 Decision 写入 `authorization_decisions`。
 * 未注册或已废弃的 Action 在求值之前失败关闭，不造成本地 guard Decision。
 * ShareGrant 的读动作不派生写；跨租户写默认拒绝。不可见对象与不存在使用同一 404 正文。
 *
 * 求值 scope：成员集合包含对象租户时用对象租户，否则用调用方已选租户。
 * 落库 `tenant_id` 始终是对象租户。空 `tenantIds` 的平台 admin 仍按已选租户（空）求值。
 *
 * 历史兼容（owner 已决策，语义收紧另开卡）：平台 admin 且 `tenantIds: []` 仍租户无关。
 * `buildPrincipal` 会清空这类主体的角色；本路径只把 `admin` 补回后再求值，不改全局 PDP。
 * 非 admin 的空租户与跨租户隔离保持拒绝。
 */
import type { FastifyRequest } from 'fastify';
import { resolveAction } from '../action-registry.js';
import { canonicalRequestHash } from '../canonical-request.js';
import { buildPrincipal, evaluateDecision, type AuthzDecision, type AuthzPrincipal } from '../pdp.js';
import { recordRouteDecision, type RoutePepResult } from '../pep.js';
import { requireAssetPermission, resolveAssetPermission, type AssetPermissionLevel } from '../asset-permission.js';
import { activeGrantActions, SHAREABLE_ACTIONS } from './access.js';
import { auditAssetAllow, type AssetAuditDb } from './audit-service.js';
import {
  actorOf, assetError, requestIdOf, type AssetRouteError,
} from './identity.js';

type Db = AssetAuditDb & { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> };

export interface SubresourceAuthzInput {
  action: string;
  effect: 'read' | 'write';
  resourceType: string;
  resourceId: string;
  routeTemplate: string;
  pdpResource: string;
  objectTenantId: string;
  assetId?: string | null;
  assetRow?: any;
  versionId?: string | null;
  permissionLevel: AssetPermissionLevel;
  /** 跨租户读要精确命中的 ShareGrant 动作。不在 SHAREABLE_ACTIONS 中则不能跨租户读。 */
  shareAction?: string | null;
  /**
   * GAPA 后续（GET lifecycle）：成员集合包含对象租户时，`selectedTenantId`/`scope` 都用对象租户，
   * 与 ReleaseManifest 的求值口径对齐；否则仍用调用方已选租户。
   * 默认关闭，避免在本卡把 S1 的求值口径扩散到其他子资源路由。
   */
  /** 调用方显式给出的租户选择器；只用于“该主体是否是所选租户成员”，不替代对象租户。 */
  requestedTenant?: unknown;
  /** 写入/生命周期动作要求 human 主体；在 PDP 求值前失败关闭。 */
  requireHuman?: boolean;
  /** 生命周期等路由由业务事实写成功审计，避免同一请求出现两条 SUCCEEDED 审计。 */
  auditSuccess?: boolean;
  notFoundCode: string;
  notFoundMessage: string;
}

export function isAssetAuthDisabled(): boolean {
  return process.env.AUTH_DISABLED === 'true';
}

/** 路由模板只用于 Decision.requestHash；取不到时用调用方给出的稳定模板，不拼具体路径参数。 */
export function routeTemplateOf(req: any, fallback: string): string {
  const template = req?.routeOptions?.url ?? req?.routerPath;
  return typeof template === 'string' && template.startsWith('/') ? template : fallback;
}

/** 未注册 / 歧义 / 废弃动作失败关闭。不读对象，避免用状态差异泄露存在性。 */
export function assertRegisteredSubresourceAction(action: string): string {
  const resolved = resolveAction(action);
  if (resolved.kind !== 'canonical' && resolved.kind !== 'alias') {
    throw assetError(403, 'ACTION_NOT_REGISTERED', 'action is not registered in the canonical action registry', {
      action: typeof action === 'string' ? action : '',
    });
  }
  if (resolved.entry.status === 'deprecated') {
    throw assetError(403, 'ACTION_DENIED', 'deprecated actions cannot authorize new calls', { action: resolved.action });
  }
  return resolved.action;
}

function hidden(code: string, message: string): AssetRouteError {
  return assetError(404, code, message);
}

function denied(status: number, code: string, message: string, decisionId: string): AssetRouteError {
  const error = assetError(status, code, message);
  error.decisionId = decisionId;
  return error;
}

async function persistDecision(
  db: Db,
  req: any,
  principal: AuthzPrincipal,
  decision: AuthzDecision,
  action: string,
  resource: string,
): Promise<void> {
  const result: RoutePepResult = {
    routeId: `asset.subresource.${action}`,
    action,
    mode: 'enforce',
    enforced: true,
    resource,
    principal,
    decision,
    legacy: { allowed: true, code: null, status: null },
    diff: decision.effect === 'PERMIT' ? 'MATCH' : 'PDP_STRICTER',
    cacheHit: false,
    failure: null,
  };
  try {
    await recordRouteDecision(db, req as FastifyRequest, result);
  } catch {
    throw assetError(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization decision could not be recorded');
  }
}

async function auditOutcome(
  db: Db,
  req: any,
  input: SubresourceAuthzInput,
  decision: AuthzDecision,
  outcome: 'SUCCEEDED' | 'DENY',
  reasonCode: string,
): Promise<void> {
  const actor = actorOf(req);
  try {
    await auditAssetAllow(db, {
      tenantId: input.objectTenantId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      outcome,
      safeReasonCode: reasonCode,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      decisionId: decision.decisionId,
      policyVersion: decision.policyVersion,
      policyDigest: decision.policyDigest,
      payload: { reasonCode, effect: decision.effect },
    });
  } catch {
    throw assetError(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization audit could not be recorded');
  }
}

/**
 * 平台 admin 且认证上下文显式带了空的 `tenantIds`。
 * 未带 `tenantIds` 的旧上下文不在此列，避免把非租户路径改成租户无关。
 */
export function isLegacyEmptyTenantPlatformAdmin(auth: any, principal: AuthzPrincipal): boolean {
  const roles = Array.isArray(auth?.roles) ? auth.roles : [];
  return principal.kind === 'human'
    && Array.isArray(auth?.tenantIds)
    && principal.tenantIds.length === 0
    && roles.includes('admin');
}

/**
 * `buildPrincipal` 对空 `tenantIds` 的人类主体清空角色（EAAGP-003 S1）。
 * Release 管理守卫一直用原始 `auth.roles` 判定平台 admin，因此 admin + `tenantIds: []` 仍可管理任意租户。
 * 这里只把 `admin` 补回求值主体，让既有 admin allow 策略能够命中；其他角色保持清空。
 * 不修改 `buildPrincipal`，也不把该例外扩散到市场等其他 PDP 调用点。语义收紧另开卡。
 */
export function principalRetainingLegacyPlatformAdmin(auth: any, principal: AuthzPrincipal): AuthzPrincipal {
  if (!isLegacyEmptyTenantPlatformAdmin(auth, principal) || principal.roles.includes('admin')) return principal;
  return { ...principal, roles: [...principal.roles, 'admin'] };
}

/**
 * 已注册动作的对象级边界。AUTH_DISABLED 保持既有开发放行（生产配置禁止该模式）。
 * 调用方必须已经确认对象存在；不存在与跨租户不可见都由调用方或本函数返回同一 404 正文。
 */
export async function authorizeSubresource(db: Db, req: any, input: SubresourceAuthzInput): Promise<{ decisionId: string; accessSource: 'OWNER' | 'SHARE'; policyVersion?: string; policyDigest?: string }> {
  if (isAssetAuthDisabled()) return { decisionId: '', accessSource: 'OWNER' };
  const action = assertRegisteredSubresourceAction(input.action);
  const auth = req?.auth ?? {};
  const built = buildPrincipal(auth);
  if (!built) throw assetError(401, 'HUMAN_IDENTITY_REQUIRED', 'an authenticated principal is required');
  const principal = principalRetainingLegacyPlatformAdmin(auth, built);
  const legacyPlatformAdmin = isLegacyEmptyTenantPlatformAdmin(auth, principal);
  if (input.requireHuman && (typeof req?.auth?.userId !== 'string' || !req.auth.userId)) {
    throw assetError(401, 'HUMAN_IDENTITY_REQUIRED', 'this operation requires an authenticated human principal');
  }
  let requestedTenant: string | null = null;
  if (input.requestedTenant !== undefined && input.requestedTenant !== null && input.requestedTenant !== '') {
    if (typeof input.requestedTenant !== 'string') throw assetError(400, 'TENANT_ID_INVALID', 'tenantId must be a non-empty string');
    const trimmed = input.requestedTenant.trim();
    if (!trimmed) throw assetError(400, 'TENANT_ID_INVALID', 'tenantId must be a non-empty string');
    requestedTenant = trimmed;
  }
  const requestHash = canonicalRequestHash({
    method: String(req?.method ?? 'POST'),
    routeTemplate: input.routeTemplate,
    pathParameters: (req?.params as Record<string, unknown>) ?? {},
    query: (req?.query as Record<string, unknown>) ?? {},
    body: req?.body ?? null,
  });
  let decision: AuthzDecision;
  try {
    // 与 authorizeReleaseManifest 相同：成员包含对象租户才按对象租户求值。
    // 非成员（含 tenantIds:[] 的平台 admin）继续用调用方已选租户，不扩大例外。
    const selectedTenantId = principal.tenantIds.includes(input.objectTenantId)
      ? input.objectTenantId
      : principal.selectedTenantId;
    const evaluated = await evaluateDecision(db, principal, {
      action,
      resource: input.pdpResource,
      requestHash,
      selectedTenantId,
      scope: selectedTenantId,
    });
    decision = evaluated.decision;
  } catch {
    throw assetError(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization policy storage is unavailable');
  }
  // #52：Decision 与审计必须同租户落库。recordRouteDecision 用 principal.selectedTenantId 写
  // authorization_decisions.tenant_id；主体默认租户与对象租户不同时会把证据记到错误租户。
  // 落库用对象租户的 scopedPrincipal，与 asset_audit_event.tenant_id 同口径（参照 #51）。
  const scopedPrincipal: AuthzPrincipal = { ...principal, selectedTenantId: input.objectTenantId };
  await persistDecision(db, req, scopedPrincipal, decision, action, input.pdpResource);

  // 显式 tenantId 选择器：只接受主体的权威租户成员集合；与对象租户不一致按不可见对象 404。
  if (requestedTenant) {
    if (!principal.tenantIds.includes(requestedTenant)) {
      await auditOutcome(db, req, input, decision, 'DENY', 'TENANT_ACCESS_DENIED');
      throw denied(403, 'TENANT_ACCESS_DENIED', 'principal is not a member of the requested tenant', decision.decisionId);
    }
    if (requestedTenant !== input.objectTenantId) {
      await auditOutcome(db, req, input, decision, 'DENY', input.effect === 'write' ? 'CROSS_TENANT_WRITE_DENIED' : 'CROSS_TENANT_READ_DENIED');
      throw hidden(input.notFoundCode, input.notFoundMessage);
    }
  }

  // 空租户平台 admin 与 Release 管理守卫一样视为租户无关；有租户成员资格的 admin 仍只看成员集合。
  const sameTenant = legacyPlatformAdmin || principal.tenantIds.includes(input.objectTenantId);
  if (decision.effect !== 'PERMIT') {
    await auditOutcome(db, req, input, decision, 'DENY', decision.reasonCode);
    if (!sameTenant) throw hidden(input.notFoundCode, input.notFoundMessage);
    throw denied(403, 'ACTION_DENIED', 'the authorization decision denied this action', decision.decisionId);
  }
  if (!sameTenant) {
    const shareable = input.effect === 'read'
      && typeof input.shareAction === 'string'
      && (SHAREABLE_ACTIONS as readonly string[]).includes(input.shareAction);
    if (!shareable) {
      await auditOutcome(db, req, input, decision, 'DENY', input.effect === 'write' ? 'CROSS_TENANT_WRITE_DENIED' : 'CROSS_TENANT_READ_DENIED');
      throw hidden(input.notFoundCode, input.notFoundMessage);
    }
    const versionId = input.versionId ?? '';
    const granted = versionId
      ? await activeGrantActions(db, { versionId, scope: principal.tenantIds, principalId: principal.subjectId })
      : [];
    const shareAction = input.shareAction ?? '';
    if (!granted.includes(shareAction)) {
      await auditOutcome(db, req, input, decision, 'DENY', 'SHARE_GRANT_ACTION_MISMATCH');
      throw hidden(input.notFoundCode, input.notFoundMessage);
    }
    await auditOutcome(db, req, input, decision, 'SUCCEEDED', 'SHARE_GRANT_EXACT_ACTION');
    return { decisionId: decision.decisionId, accessSource: 'SHARE', policyVersion: decision.policyVersion, policyDigest: decision.policyDigest };
  }
  if (input.assetId) {
    try {
      if (legacyPlatformAdmin) {
        // assetTenantScope 对空成员资格一律 TENANT_MEMBERSHIP_REQUIRED，不区分 admin。
        // 本路径要保留 admin 租户无关，因此改走只看授权行的判定：admin 默认 MAINTAIN，显式 DENY 仍优先。
        const permission = await resolveAssetPermission(db, req, {
          assetId: input.assetId,
          versionId: input.versionId ?? null,
          tenantId: input.objectTenantId,
          owner: typeof input.assetRow?.owner === 'string' ? input.assetRow.owner : null,
          level: input.permissionLevel,
        });
        if (!permission.allowed) {
          throw assetError(
            403,
            'ASSET_PERMISSION_DENIED',
            `principal requires ${input.permissionLevel} on asset ${input.assetId} (denied by explicit grant or insufficient permission)`,
            { assetId: input.assetId, required: input.permissionLevel, reason: permission.reason, effective: permission.effective },
          );
        }
      } else {
        await requireAssetPermission(db, req, {
          assetId: input.assetId,
          versionId: input.versionId ?? null,
          level: input.permissionLevel,
          action,
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          assetRow: input.assetRow,
        });
      }
    } catch (error: any) {
      await auditOutcome(db, req, input, decision, 'DENY', error?.code ?? 'ASSET_PERMISSION_DENIED');
      const wrapped = assetError(error?.status ?? 403, error?.code ?? 'ASSET_PERMISSION_DENIED', error?.message ?? 'asset permission denied');
      wrapped.decisionId = decision.decisionId;
      if (error?.details) wrapped.details = error.details;
      throw wrapped;
    }
  }
  if (input.auditSuccess !== false) {
    await auditOutcome(db, req, input, decision, 'SUCCEEDED', 'ASSET_SUBRESOURCE_PERMIT');
  }
  return { decisionId: decision.decisionId, accessSource: 'OWNER', policyVersion: decision.policyVersion, policyDigest: decision.policyDigest };
}

/** 关联版本缺失与属于其他租户使用同一 404，并且调用方不得继续写入。 */
export async function assertRelatedVersionsInTenant(db: Db, tenantId: string, versionIds: string[]): Promise<void> {
  const ids = [...new Set(versionIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))];
  if (!ids.length) return;
  const rows = (await db.query(
    `SELECT av.id, ad.tenant_id
       FROM asset_version av JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.id = ANY($1::text[])`,
    [ids],
  )).rows;
  const visible = new Set(rows.filter((row) => row.tenant_id === tenantId).map((row) => row.id));
  if (ids.some((id) => !visible.has(id))) {
    throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
  }
}

export function relatedVersionIdsFrom(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim()) ids.push(item.trim());
    else if (item && typeof item === 'object' && typeof (item as any).versionId === 'string') ids.push((item as any).versionId.trim());
  }
  return ids;
}

export function principalTenantIds(req: any): string[] | null {
  if (isAssetAuthDisabled()) return null;
  const principal = buildPrincipal(req?.auth ?? {});
  if (!principal) throw assetError(401, 'HUMAN_IDENTITY_REQUIRED', 'an authenticated principal is required');
  return principal.tenantIds;
}

/**
 * 未注册动作没有 PDP Decision。审计只记录失败关闭，decisionId 使用 unregistered: 前缀，
 * 不写入 authorization_decisions，也不调用本地 guard。
 */
export async function auditUnregisteredSubresource(db: Db, req: any, action: string, resourceType: string): Promise<void> {
  const principal = buildPrincipal(req?.auth ?? {});
  const actor = actorOf(req);
  try {
    await auditAssetAllow(db, {
      tenantId: principal?.selectedTenantId || principal?.tenantIds[0] || 'unknown',
      action,
      resourceType,
      resourceId: '*',
      outcome: 'DENY',
      safeReasonCode: 'ACTION_NOT_REGISTERED',
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      decisionId: `unregistered:${action}`,
      payload: { reasonCode: 'ACTION_NOT_REGISTERED' },
    });
  } catch {
    throw assetError(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization audit could not be recorded');
  }
}
