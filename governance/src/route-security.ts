/**
 * 路由安全元数据注册表（Route Security Metadata Registry）与调用者 PEP。
 *
 * 背景：EAAGP-003 S0（`.tasks/review/EAAGP-003/s0-contract-route-decision.md` §2）实测
 * 357 条业务路由中 0 条携带 `security` 元数据、341 条仅靠全局 `onRequest` 认证，且
 * `/auth/sync`、`/auth/revoke`、`/roles/:user`、`/auth/sync-runs`、`/audit/*` 无调用者校验。
 * 本文件是该发现的独立安全硬化卡（不归 S1）：
 *   1. 提供可枚举的路由 security registry（`ROUTE_SECURITY` / `ROUTE_SECURITY_REGISTRY`）；
 *   2. 提供统一的调用者校验 helper（`checkRouteCaller` / `authorizeRouteOrDeny`）与审计 helper；
 *   3. 先覆盖 6 条高危路由，并登记 auth / roles / audit / policy / approvals /
 *      resource-revocation 等敏感路由，供后续切片（S2 PDP）逐条接线。
 *
 * 元数据结构对齐 `architecture-design-package.md` §4.2：
 *   `security: { principal, action?, resourceResolver?, tenantScope, audit, ... }`
 * 本文件额外记录 `caller`（一期可执行的调用者策略）、`enforcement`（当前执行点）与
 * `pep`（既有专用守卫名），避免把「登记」误当成「已接入 PDP」。
 *
 * AUTH_DISABLED 口径（与 `auth.ts` 的 requireTenantAdmin、`policy.ts` / `sec-approvals.ts` 一致）：
 *   - `AUTH_DISABLED=true` 只跳过调用者身份 / 角色校验（该模式由 index.ts 注入 dev admin，
 *     且 `production-config.ts` 禁止生产启用）；
 *   - 目标对象校验、参数校验、审计与 fail-closed 仍生效，因此仍可拒绝请求；
 *   - 未拍板事项一律按「批准前的保守边界」fail-closed，不因缺配置而放行。
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { boundaryErrorCode } from './error-codes.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type RoutePrincipalKind = 'human' | 'node' | 'service' | 'runtime' | 'human-or-node' | 'any';

/** 一期可执行的调用者策略；目标态由 S2 PDP + Domain ResourceResolver 取代。 */
export type RouteCallerPolicy =
  | 'public'
  | 'authenticated'
  | 'platform-admin'
  | 'audit-reader'
  | 'self-or-platform-admin'
  | 'tenant-admin'
  | 'sec-service';

export type RouteTenantScope = 'none' | 'caller' | 'resource' | 'selected-for-create';

export type RouteAuditClass = 'none' | 'metadata' | 'sensitive' | 'export';

/** 当前执行点。`route-guard` = 路由内专用守卫；`global-auth` = 仅全局 onRequest 认证；`declared` = 仅登记、无专用 PEP。 */
export type RouteEnforcement = 'route-guard' | 'global-auth' | 'declared';

export type RouteFamily = 'auth' | 'roles' | 'audit' | 'policy' | 'approvals' | 'resource-revocation';

export interface RouteSecurity {
  principal: RoutePrincipalKind;
  caller: RouteCallerPolicy;
  /** canonical Action（action-registry.json）；`/authz/check` 等由调用方自报动作的路由不填。 */
  action?: string;
  /** `ROUTE_RESOURCE_RESOLVERS` 的键；目标态由域 Resolver 返回 ResourceRef。 */
  resourceResolver?: string;
  tenantScope: RouteTenantScope;
  audit: RouteAuditClass;
  enforcement: RouteEnforcement;
  /** 既有专用守卫名，便于后续接统一 PDP 时逐条替换。 */
  pep?: string;
  idempotency?: 'required' | 'optional' | 'none';
  approval?: string;
  lease?: string;
}

export interface RouteSecurityEntry {
  id: string;
  family: RouteFamily;
  method: HttpMethod;
  /** Fastify 路由模板（与 routeOptions.url 一致）。 */
  path: string;
  security: RouteSecurity;
}

export const PLATFORM_ADMIN_ROLES: readonly string[] = Object.freeze(['admin']);
/** 与 `policy.ts` 的 SINGLE_TENANT_GRANT_ROLES 同值（registry 测试会校验，避免两处漂移）。 */
export const TENANT_ADMIN_ROLES: readonly string[] = Object.freeze(['tenant-gateway-admin', 'tenant-admin']);
/** 审计读取角色：平台管理员或审计员（flt-dsh-resource.ts READ_ROLES 已使用 `auditor`）。 */
export const AUDIT_READER_ROLES: readonly string[] = Object.freeze(['admin', 'auditor']);

export const SEC_IDENTITY_SYNC_ACTION = 'sec.identity.sync';
export const SEC_MEMBERSHIP_READ_ACTION = 'sec.membership.read';
export const SEC_MEMBERSHIP_MANAGE_ACTION = 'sec.membership.manage';
export const SEC_AUDIT_READ_ACTION = 'sec.audit.read';

const AUTHZ_LOG_INSERT = 'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)';

function defineRoute(entry: RouteSecurityEntry): RouteSecurityEntry {
  return entry;
}

/**
 * 敏感路由安全元数据。键名稳定，路由 handler 与测试都按此引用；新增敏感路由必须在此登记
 * （S2 起由启动门禁要求「漏配 security 启动失败或默认拒绝」，见 architecture-design-package.md §4.2）。
 */
export const ROUTE_SECURITY = {
  // ---------------- auth ----------------
  wecomLogin: defineRoute({
    id: 'auth.wecom.login', family: 'auth', method: 'GET', path: '/auth/wecom/login',
    security: { principal: 'any', caller: 'public', tenantScope: 'none', audit: 'none', enforcement: 'declared', pep: 'PUBLIC_PREFIXES' },
  }),
  wecomCallback: defineRoute({
    id: 'auth.wecom.callback', family: 'auth', method: 'GET', path: '/auth/wecom/callback',
    security: { principal: 'any', caller: 'public', tenantScope: 'none', audit: 'none', enforcement: 'declared', pep: 'PUBLIC_PREFIXES' },
  }),
  me: defineRoute({
    id: 'auth.me', family: 'auth', method: 'GET', path: '/auth/me',
    security: { principal: 'human', caller: 'authenticated', action: SEC_MEMBERSHIP_READ_ACTION, resourceResolver: 'identity.caller', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth' },
  }),
  tenants: defineRoute({
    id: 'auth.tenants', family: 'auth', method: 'GET', path: '/auth/tenants',
    security: { principal: 'human', caller: 'authenticated', action: SEC_MEMBERSHIP_READ_ACTION, resourceResolver: 'identity.caller', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth' },
  }),
  membershipPut: defineRoute({
    id: 'auth.membership.put', family: 'auth', method: 'PUT', path: '/auth/users/:userId/tenants/:tenantId',
    security: { principal: 'human', caller: 'tenant-admin', action: SEC_MEMBERSHIP_MANAGE_ACTION, resourceResolver: 'identity.membership', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'requireTenantAdmin (target tenant validated)' },
  }),
  membershipDelete: defineRoute({
    id: 'auth.membership.delete', family: 'auth', method: 'DELETE', path: '/auth/users/:userId/tenants/:tenantId',
    security: { principal: 'human', caller: 'tenant-admin', action: SEC_MEMBERSHIP_MANAGE_ACTION, resourceResolver: 'identity.membership', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'requireTenantAdmin (target tenant validated)' },
  }),
  authSync: defineRoute({
    id: 'auth.sync', family: 'auth', method: 'POST', path: '/auth/sync',
    security: { principal: 'human', caller: 'platform-admin', action: SEC_IDENTITY_SYNC_ACTION, resourceResolver: 'identity.organization', tenantScope: 'none', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeRouteOrDeny + auditRouteAllow', idempotency: 'optional' },
  }),
  authRevoke: defineRoute({
    id: 'auth.revoke', family: 'auth', method: 'POST', path: '/auth/revoke',
    security: { principal: 'human', caller: 'platform-admin', action: SEC_IDENTITY_SYNC_ACTION, resourceResolver: 'identity.target-user', tenantScope: 'none', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeRouteOrDeny + target user validation + auditRouteAllow' },
  }),
  syncRuns: defineRoute({
    id: 'auth.sync-runs', family: 'auth', method: 'GET', path: '/auth/sync-runs',
    security: { principal: 'human', caller: 'platform-admin', action: SEC_AUDIT_READ_ACTION, resourceResolver: 'identity.sync-run-collection', tenantScope: 'none', audit: 'metadata', enforcement: 'route-guard', pep: 'authorizeRouteOrDeny' },
  }),

  // ---------------- roles ----------------
  rolesAssign: defineRoute({
    id: 'roles.assign', family: 'roles', method: 'POST', path: '/roles/assign',
    security: { principal: 'human', caller: 'platform-admin', action: 'sec.role.grant', resourceResolver: 'identity.target-user', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'TC-SEC-06 caller/self-grant/target checks' },
  }),
  rolesRead: defineRoute({
    id: 'roles.read', family: 'roles', method: 'GET', path: '/roles/:user',
    security: { principal: 'human', caller: 'self-or-platform-admin', action: SEC_MEMBERSHIP_READ_ACTION, resourceResolver: 'identity.target-user', tenantScope: 'none', audit: 'metadata', enforcement: 'route-guard', pep: 'authorizeRouteOrDeny' },
  }),

  // ---------------- audit ----------------
  auditEvents: defineRoute({
    id: 'audit.events', family: 'audit', method: 'GET', path: '/audit/events',
    security: { principal: 'human', caller: 'audit-reader', action: SEC_AUDIT_READ_ACTION, resourceResolver: 'audit.run-ledger', tenantScope: 'none', audit: 'export', enforcement: 'route-guard', pep: 'authorizeRouteOrDeny' },
  }),
  auditAuthz: defineRoute({
    id: 'audit.authz', family: 'audit', method: 'GET', path: '/audit/authz',
    security: { principal: 'human', caller: 'audit-reader', action: SEC_AUDIT_READ_ACTION, resourceResolver: 'audit.authz-log', tenantScope: 'none', audit: 'export', enforcement: 'route-guard', pep: 'authorizeRouteOrDeny' },
  }),

  // ---------------- policy ----------------
  policyWrite: defineRoute({
    id: 'policy.write', family: 'policy', method: 'POST', path: '/policy',
    security: { principal: 'human', caller: 'platform-admin', action: 'sec.policy.write', resourceResolver: 'policy', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'TC-SEC-07 platform admin check' },
  }),
  authzCheckGet: defineRoute({
    id: 'authz.check.get', family: 'policy', method: 'GET', path: '/authz/check',
    security: { principal: 'any', caller: 'authenticated', resourceResolver: 'caller', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'buildPrincipal + evaluateDecision' },
  }),
  authzCheckPost: defineRoute({
    id: 'authz.check.post', family: 'policy', method: 'POST', path: '/authz/check',
    security: { principal: 'any', caller: 'authenticated', resourceResolver: 'caller', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'buildPrincipal + evaluateDecision' },
  }),

  // ---------------- approvals（既有 SEC 专用守卫；registry 仅登记，待 S4 接 PDP） ----------------
  approvalsCreate: defineRoute({
    id: 'approvals.create', family: 'approvals', method: 'POST', path: '/api/v1/approvals',
    security: { principal: 'service', caller: 'sec-service', action: 'sec.approval.request', resourceResolver: 'approval.new', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'route-guard', pep: 'requireSecService', idempotency: 'optional' },
  }),
  approvalsList: defineRoute({
    id: 'approvals.list', family: 'approvals', method: 'GET', path: '/api/v1/approvals',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.read', resourceResolver: 'approval.collection', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'requireReader + tenantScope' },
  }),
  approvalsSweep: defineRoute({
    id: 'approvals.sweep', family: 'approvals', method: 'POST', path: '/api/v1/approvals/expiry/sweep',
    // D-03／D-08：独立 canonical Action；调用者仍为 admin／automation-operator（requireSweepOperator）。
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.sweep', resourceResolver: 'approval.collection', tenantScope: 'none', audit: 'sensitive', enforcement: 'route-guard', pep: 'requireSweepOperator' },
  }),
  approvalsDetail: defineRoute({
    id: 'approvals.detail', family: 'approvals', method: 'GET', path: '/api/v1/approvals/:approvalId',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.read', resourceResolver: 'approval.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'requireReader + preRead' },
  }),
  approvalsNonce: defineRoute({
    id: 'approvals.nonce', family: 'approvals', method: 'POST', path: '/api/v1/approvals/:approvalId/decision-nonce',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.decide', resourceResolver: 'approval.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'requireKindDecider + SoD' },
  }),
  approvalsDecide: defineRoute({
    id: 'approvals.decide', family: 'approvals', method: 'POST', path: '/api/v1/approvals/:approvalId/decide',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.decide', resourceResolver: 'approval.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'nonce + payloadHash + SoD' },
  }),
  approvalsWithdraw: defineRoute({
    id: 'approvals.withdraw', family: 'approvals', method: 'POST', path: '/api/v1/approvals/:approvalId/withdraw',
    // D-03：独立 canonical Action（申请人本人／同租户 mkt.*.manage 代撤由 authorizeWithdraw 判定）。
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.withdraw', resourceResolver: 'approval.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeWithdraw' },
  }),

  // ---------------- resource revocation（既有专用守卫；registry 仅登记，待 S4 接 PDP） ----------------
  revocationRequest: defineRoute({
    id: 'resource-revocation.request', family: 'resource-revocation', method: 'POST', path: '/api/v1/market/dsh/resources/:resourceId/revoke',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.resource.revoke', resourceResolver: 'dsh-resource.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'requirePermission(revocation-request)' },
  }),
  revocationList: defineRoute({
    id: 'resource-revocation.list', family: 'resource-revocation', method: 'GET', path: '/api/v1/sec/resource-revocations',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.resourcerevocation.read', resourceResolver: 'resourcerevocation.collection', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'requireAuth + tenantScope' },
  }),
  revocationDetail: defineRoute({
    id: 'resource-revocation.detail', family: 'resource-revocation', method: 'GET', path: '/api/v1/sec/resource-revocations/:id',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.resourcerevocation.read', resourceResolver: 'resourcerevocation.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'resolveRevocationTenant (cross-tenant 404)' },
  }),
  revocationDecide: defineRoute({
    id: 'resource-revocation.decide', family: 'resource-revocation', method: 'POST', path: '/api/v1/sec/resource-revocations/:id/decide',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.resourcerevocation.approve', resourceResolver: 'resourcerevocation.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'requirePermission(approve) + SoD' },
  }),
  revocationBreakGlass: defineRoute({
    id: 'resource-revocation.break-glass', family: 'resource-revocation', method: 'POST', path: '/api/v1/sec/resource-revocations/break-glass',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.resourcerevocation.breakglass', resourceResolver: 'resourcerevocation.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'route-guard', pep: 'requirePermission(break-glass)' },
  }),
  revocationPostReview: defineRoute({
    id: 'resource-revocation.post-review', family: 'resource-revocation', method: 'POST', path: '/api/v1/sec/resource-revocations/:id/post-review',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.resourcerevocation.review', resourceResolver: 'resourcerevocation.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'requirePermission(approve)' },
  }),
  securityIncidentCreate: defineRoute({
    id: 'security-incident.create', family: 'resource-revocation', method: 'POST', path: '/api/v1/sec/security-incidents',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.securityincident.create', resourceResolver: 'resourcerevocation.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'route-guard', pep: 'requirePermission(any responder role)' },
  }),
} satisfies Record<string, RouteSecurityEntry>;

/** 可枚举注册表（保持声明顺序；重复键由 registry 测试拦截）。 */
export const ROUTE_SECURITY_REGISTRY: readonly RouteSecurityEntry[] = Object.freeze(Object.values(ROUTE_SECURITY));

export function routeSecurityKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`;
}

export function findRouteSecurity(method: string, path: string): RouteSecurityEntry | undefined {
  return ROUTE_SECURITY_REGISTRY.find((entry) => entry.method === method.toUpperCase() && entry.path === path);
}

/** 按 Fastify 模板匹配实际请求路径；用于后续中间件 / 启动门禁，当前测试可直接用 findRouteSecurity。 */
export function matchRouteSecurity(method: string, actualPath: string): RouteSecurityEntry | undefined {
  const escaped = (segment: string) => segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return ROUTE_SECURITY_REGISTRY.find((entry) => {
    if (entry.method !== method.toUpperCase()) return false;
    const pattern = entry.path.split('/').map((segment) => (segment.startsWith(':') ? '[^/]+' : escaped(segment))).join('/');
    return new RegExp(`^${pattern}$`).test(actualPath);
  });
}

export type RouteResourceResolver = (req: FastifyRequest) => string | null;

const stringParam = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** 一期资源标识解析（字符串投影）；目标态返回 ResourceRef，由域 Resolver 提供权威 tenant / digest。 */
export const ROUTE_RESOURCE_RESOLVERS: Record<string, RouteResourceResolver> = Object.freeze({
  'identity.caller': (req) => {
    const auth = (req as any).auth ?? {};
    return typeof auth.userId === 'string' && auth.userId ? `user:${auth.userId}` : null;
  },
  'identity.membership': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const userId = stringParam(params.userId);
    const tenantId = stringParam(params.tenantId);
    return userId && tenantId ? `user_tenants:${userId}:${tenantId}` : null;
  },
  'identity.organization': () => 'org_sync_run:*',
  'identity.target-user': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = stringParam(params.user) ?? stringParam(body.userId);
    return id ? `user:${id}` : null;
  },
  'identity.sync-run-collection': () => 'org_sync_run:*',
  'audit.run-ledger': () => 'audit:run_ledger',
  'audit.authz-log': () => 'audit:authz_log',
  policy: () => 'policy',
  caller: (req) => {
    const auth = (req as any).auth ?? {};
    return typeof auth.userId === 'string' && auth.userId ? `user:${auth.userId}` : null;
  },
  'approval.new': () => 'approval:new',
  'approval.collection': () => 'approval:*',
  'approval.item': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.approvalId);
    return id ? `approval:${id}` : 'approval:*';
  },
  'dsh-resource.item': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.resourceId);
    return id ? `dsh-resource:${id}` : null;
  },
  'resourcerevocation.collection': () => 'resource-revocation:*',
  'resourcerevocation.item': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.id);
    return id ? `resource-revocation:${id}` : 'resource-revocation:*';
  },
});

export interface RouteCallerIdentity {
  userId?: string;
  roles?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  serviceId?: string;
  serviceTenantId?: string;
  nodeId?: string;
  tenantId?: string;
  nodeEnrollment?: boolean;
  fingerprint?: string;
}

export interface RouteGuardOptions {
  targetUserId?: string;
  targetTenantId?: string;
  /** 覆盖审计 / 错误上下文中的资源标识；缺省走 resourceResolver。 */
  resource?: string;
  dataScope?: Record<string, unknown>;
}

export interface RouteSecurityDenial {
  /** 503 仅用于授权存储不可用（AUTHORIZATION_UNAVAILABLE）的 fail-closed 投影。 */
  status: 400 | 401 | 403 | 404 | 409 | 503;
  code: string;
  message: string;
}

export interface RouteSecurityAuditRecord {
  actor: string;
  resource: string;
  action: string;
  requestId: string;
  reason: string;
  allowed: boolean;
  dataScope?: Record<string, unknown>;
}

export interface RouteSecurityDb {
  query(sql: string, args?: any[]): Promise<{ rows: any[] }>;
}

const disabled = () => process.env.AUTH_DISABLED === 'true';

export function hasAnyRole(auth: RouteCallerIdentity | undefined, roles: readonly string[]): boolean {
  const set = new Set((Array.isArray(auth?.roles) ? auth!.roles : []).map((role) => String(role).trim().toLowerCase()));
  return roles.some((role) => set.has(role));
}

export function routeActor(auth: RouteCallerIdentity | undefined): string {
  if (typeof auth?.userId === 'string' && auth.userId) return auth.userId;
  if (typeof auth?.serviceId === 'string' && auth.serviceId) return `service:${auth.serviceId}`;
  if (typeof auth?.nodeId === 'string' && auth.nodeId) return `node:${auth.nodeId}`;
  return disabled() ? 'dev' : 'anonymous';
}

export function routeRequestId(req: FastifyRequest): string {
  const id = (req as any).id;
  return typeof id === 'string' && id ? id : 'route-security';
}

export function resolveRouteResource(entry: RouteSecurityEntry, req: FastifyRequest): string | null {
  const key = entry.security.resourceResolver;
  const resolver = key ? ROUTE_RESOURCE_RESOLVERS[key] : undefined;
  return resolver ? resolver(req) : null;
}

export function parseBoundedLimit(raw: unknown, options: { defaultValue: number; max: number }): number | null {
  if (raw === undefined) return options.defaultValue;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 1 || value > options.max) return null;
  return value;
}

function principalKindAllowed(required: RoutePrincipalKind, actual: Exclude<RoutePrincipalKind, 'any' | 'human-or-node'>): boolean {
  if (required === 'any') return true;
  if (required === 'human-or-node') return actual === 'human' || actual === 'node';
  return required === actual;
}

const actionDenied = (message: string): RouteSecurityDenial => ({ status: 403, code: 'ACTION_DENIED', message });

/**
 * 一期调用者校验（fail-closed）。
 * - 身份只取 `req.auth`；node / service 身份不能冒用 human 路由；
 * - `self-or-platform-admin` 仅平台管理员或目标用户本人；
 * - `tenant-admin` 仅平台管理员，或「持租户管理角色且是目标租户 active 成员」的调用者；
 * - `AUTH_DISABLED=true` 跳过调用者校验（目标对象与参数校验由 handler 继续执行）。
 */
export function checkRouteCaller(  security: RouteSecurity,
  auth: RouteCallerIdentity | undefined,
  options: RouteGuardOptions = {},
): RouteSecurityDenial | null {
  if (disabled()) return null;
  const identity = auth ?? {};
  const kind: 'human' | 'node' | 'service' | null = identity.nodeId || identity.nodeEnrollment
    ? 'node'
    : identity.serviceId
      ? 'service'
      : identity.userId
        ? 'human'
        : null;
  if (!kind) {
    return { status: 401, code: 'AUTHENTICATION_REQUIRED', message: 'an authenticated principal is required' };
  }
  if (!principalKindAllowed(security.principal, kind)) {
    return actionDenied(`this route requires a ${security.principal} principal`);
  }
  switch (security.caller) {
    case 'public':
    case 'authenticated':
      return null;
    case 'platform-admin':
      return hasAnyRole(identity, PLATFORM_ADMIN_ROLES)
        ? null
        : actionDenied('a platform administrator role is required');
    case 'audit-reader':
      return hasAnyRole(identity, AUDIT_READER_ROLES)
        ? null
        : actionDenied('a platform administrator or auditor role is required');
    case 'self-or-platform-admin': {
      if (hasAnyRole(identity, PLATFORM_ADMIN_ROLES)) return null;
      const target = typeof options.targetUserId === 'string' ? options.targetUserId.trim().toLowerCase() : '';
      const caller = typeof identity.userId === 'string' ? identity.userId.trim().toLowerCase() : '';
      return target && caller && target === caller
        ? null
        : actionDenied('only the subject user or a platform administrator may access this resource');
    }
    case 'tenant-admin': {
      if (hasAnyRole(identity, PLATFORM_ADMIN_ROLES)) return null;
      if (!hasAnyRole(identity, TENANT_ADMIN_ROLES)) return actionDenied('a tenant administrator role is required');
      const targetTenant = typeof options.targetTenantId === 'string' ? options.targetTenantId.trim() : '';
      const tenantIds = Array.isArray(identity.tenantIds)
        ? identity.tenantIds.filter((id): id is string => typeof id === 'string' && Boolean(id))
        : [];
      return targetTenant && tenantIds.includes(targetTenant)
        ? null
        : { status: 403, code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'the caller is not an active member of the target tenant' };
    }
    case 'sec-service':
      return identity.serviceId === 'sec' ? null : actionDenied('the sec service identity is required');
    default:
      return actionDenied('route caller policy is not enforceable');
  }
}

/** 写 authz_log；返回 false 表示审计不可用（allow 路径由调用方 fail-closed 503）。 */
export async function writeRouteAudit(db: RouteSecurityDb, record: RouteSecurityAuditRecord): Promise<boolean> {
  try {
    await db.query(AUTHZ_LOG_INSERT, [
      record.actor,
      record.resource,
      record.action,
      JSON.stringify({ requestId: record.requestId, reason: record.reason, dataScope: record.dataScope ?? {} }),
      record.allowed,
    ]);
    return true;
  } catch {
    return false;
  }
}

/** 拒绝审计 best-effort + 统一错误响应；不吞掉原始拒绝（审计写失败仍返回 denial）。 */
export async function denyRoute(
  db: RouteSecurityDb,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  reply: FastifyReply,
  denial: RouteSecurityDenial,
  options: RouteGuardOptions = {},
): Promise<void> {
  const action = entry.security.action;
  if (action) {
    await writeRouteAudit(db, {
      actor: routeActor((req as any).auth),
      resource: options.resource ?? resolveRouteResource(entry, req) ?? entry.path,
      action,
      requestId: routeRequestId(req),
      reason: denial.code,
      allowed: false,
      dataScope: options.dataScope,
    });
  }
  // D-04：对外错误码在 HTTP 边界统一投影（默认 legacy；SEC_ERROR_CODE_CONTRACT=target 时返回目标码）。
  const boundary = boundaryErrorCode(denial.code);
  reply.code(denial.status).send({
    error: {
      code: boundary.code,
      message: denial.message,
      requestId: routeRequestId(req),
      ...(boundary.legacyCode !== undefined ? { legacyCode: boundary.legacyCode } : {}),
      ...(boundary.targetCode !== undefined ? { targetCode: boundary.targetCode } : {}),
    },
  });
}

/** allow 审计（fail-closed：返回 false 时调用方必须 503 且不得执行高风险副作用）。 */
export async function auditRouteAllow(
  db: RouteSecurityDb,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  options: { reason: string; resource?: string; dataScope?: Record<string, unknown> },
): Promise<boolean> {
  const action = entry.security.action;
  if (!action) return true;
  return writeRouteAudit(db, {
    actor: routeActor((req as any).auth),
    resource: options.resource ?? resolveRouteResource(entry, req) ?? entry.path,
    action,
    requestId: routeRequestId(req),
    reason: options.reason,
    allowed: true,
    dataScope: options.dataScope,
  });
}

/**
 * 路由内统一调用者校验：返回 false 时已发送 401/403 响应并写拒绝审计，handler 直接 return。
 * 用法：`if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.authSync, req, reply))) return;`
 */
export async function authorizeRouteOrDeny(
  db: RouteSecurityDb,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  reply: FastifyReply,
  options: RouteGuardOptions = {},
): Promise<boolean> {
  const denial = checkRouteCaller(entry.security, (req as any).auth, options);
  if (!denial) return true;
  await denyRoute(db, entry, req, reply, denial, options);
  return false;
}
