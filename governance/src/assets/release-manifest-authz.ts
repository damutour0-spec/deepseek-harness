/**
 * GAPA-R1-03-MANIFEST-LIFECYCLE：ReleaseManifest 路由的 canonical Action + 真实 PDP 边界。
 *
 * 范围（只服务以下四个管理路由）：
 *   POST /api/v1/releases/:releaseId/release-manifests
 *   GET  /api/v1/releases/:releaseId/release-manifest
 *   GET  /api/v1/release-manifests/:id
 *   POST /api/v1/release-manifests/:id/verify
 *
 * 语义：
 *   - 动作必须先在 canonical Action Registry 登记；未登记在读取对象与求值之前 403 ACTION_NOT_REGISTERED，
 *     不写 authorization_decisions。
 *   - 每次允许/拒绝都调用现有 evaluateDecision，并把同一条 Decision 写入 authorization_decisions；
 *     同时写 asset_audit_event，decision_id 与 Decision 一一对应。成功审计不再使用 dec_local_none。
 *   - 保留既有 Release 管理守卫：匿名 401 AUTH_REQUIRED；节点证书主体 403 NODE_PRINCIPAL_FORBIDDEN；
 *     admin 或对象租户成员才可见对象。非 admin 跨租户按不可见对象 404 投影，正文与不存在完全一致。
 *   - 历史兼容（owner 已决策，语义收紧另开卡）：平台 admin 的 `tenantIds: []` 仍租户无关。
 *     求值前只补回 `admin` 角色，使既有 admin allow 策略仍能命中；非 admin 的空租户仍拒绝。
 *   - PDP 策略存储不可达时 503 AUTHORIZATION_UNAVAILABLE，且不求值出本地 Decision。
 *   - AUTH_DISABLED=true 只保留本地开发放行（production-config 禁止该模式），不伪造 PDP Decision。
 */
import type { FastifyRequest } from 'fastify';
import { canonicalRequestHash } from '../canonical-request.js';
import { buildPrincipal, evaluateDecision, type AuthzDecision, type AuthzPrincipal } from '../pdp.js';
import { recordRouteDecision, type RoutePepResult } from '../pep.js';
import { auditAssetAllow, type AssetAuditDb } from './audit-service.js';
import { actorOf, assetError, requestIdOf } from './identity.js';
import {
  assertRegisteredSubresourceAction, isAssetAuthDisabled, principalRetainingLegacyPlatformAdmin,
} from './subresource-boundary.js';

type Db = AssetAuditDb & { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> };

export interface ReleaseManifestAuthzInput {
  action: string;
  effect: 'read' | 'write';
  resourceType: string;
  resourceId: string;
  routeTemplate: string;
  pdpResource: string;
  objectTenantId: string;
  notFoundCode: string;
  notFoundMessage: string;
}

export interface ReleaseManifestDecision {
  decisionId: string;
  policyVersion: string;
  policyDigest: string;
}

/** 路由入口先过注册表：未登记与已废弃动作在读取对象之前失败关闭。 */
export function assertReleaseManifestAction(action: string): string {
  return assertRegisteredSubresourceAction(action);
}

function hidden(code: string, message: string): Error & { status: number; code: string } {
  return assetError(404, code, message);
}

function denied(status: number, code: string, message: string, decisionId: string): Error & {
  status: number;
  code: string;
  decisionId: string;
} {
  const error = assetError(status, code, message);
  error.decisionId = decisionId;
  return error as Error & { status: number; code: string; decisionId: string };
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
    routeId: `asset.manifest.${action}`,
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
  input: ReleaseManifestAuthzInput,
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
 * 已登记动作的对象级边界。调用方必须已经确认对象存在；不存在由调用方先返回稳定 404。
 * 返回 null 表示 AUTH_DISABLED 本地开发放行（不伪造 Decision）。
 */
export async function authorizeReleaseManifest(
  db: Db,
  req: any,
  input: ReleaseManifestAuthzInput,
): Promise<ReleaseManifestDecision | null> {
  if (isAssetAuthDisabled()) return null;
  const action = assertReleaseManifestAction(input.action);
  const auth = req?.auth ?? {};
  const built = buildPrincipal(auth);
  if (!built) throw assetError(401, 'AUTH_REQUIRED', 'authenticated principal is required');
  // 空 tenantIds 时 buildPrincipal 会丢掉 admin 角色，PDP 因此 NO_ROLE_ASSIGNMENT。
  // 补回后，既有 admin allow 策略仍能 PERMIT；下面的 admin 可见性判定保持租户无关。
  const principal = principalRetainingLegacyPlatformAdmin(auth, built);
  // P2-2：节点证书主体不能管理 ReleaseManifest；这是保留的本地守卫，不产生 PDP Decision。
  if (typeof auth.nodeId === 'string' && auth.nodeId) {
    throw assetError(403, 'NODE_PRINCIPAL_FORBIDDEN', 'node certificates cannot manage release manifests');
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

  const admin = Array.isArray(auth.roles) && auth.roles.includes('admin');
  const sameTenant = admin || principal.tenantIds.includes(input.objectTenantId);
  if (decision.effect !== 'PERMIT') {
    await auditOutcome(db, req, input, decision, 'DENY', decision.reasonCode);
    if (!sameTenant) throw hidden(input.notFoundCode, input.notFoundMessage);
    throw denied(403, 'ACTION_DENIED', 'the authorization decision denied this action', decision.decisionId);
  }
  if (!sameTenant) {
    await auditOutcome(db, req, input, decision, 'DENY', input.effect === 'write' ? 'CROSS_TENANT_WRITE_DENIED' : 'CROSS_TENANT_READ_DENIED');
    throw hidden(input.notFoundCode, input.notFoundMessage);
  }
  await auditOutcome(db, req, input, decision, 'SUCCEEDED', 'RELEASE_MANIFEST_PERMIT');
  return {
    decisionId: decision.decisionId,
    policyVersion: decision.policyVersion,
    policyDigest: decision.policyDigest,
  };
}
