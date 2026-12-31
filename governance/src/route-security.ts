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

export type RouteFamily =
  | 'auth' | 'roles' | 'audit' | 'policy' | 'approvals' | 'resource-revocation'
  /** EAAGP-003 S3：KCX／MKT／Connector 数据面。 */
  | 'kcx' | 'market' | 'connector' | 'run'
  /** PR-B Phase 1：IM 模式 A、WebSDK 只读嵌入与 /pad 工位扫码页（独立族，不改变 approvals/resource-revocation 计数）。 */
  | 'im' | 'embed' | 'pad';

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

  // ---- P1-8a：legacy 移动审批迁移（`approvals-v1.ts`；写 `approval` 单表，与 SEC v2 的
  // `/api/v1/approvals` 同前缀共存——static `/legacy` 优先于 SEC 的 `/:approvalId`，实测不冲突）。
  // 调用者口径：仅人类身份（节点/服务 403）；租户 = 整表绑定 `LEGACY_APPROVAL_TENANT_ID`；
  // 决策额外要求 admin／tenant-admin／tenant-gateway-admin；SoD 在 handler 内判定（403 APPROVAL_SOD_VIOLATION）。
  approvalsLegacyList: defineRoute({
    id: 'approvals.legacy.list', family: 'approvals', method: 'GET', path: '/api/v1/approvals/legacy',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.read', resourceResolver: 'approval.collection', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'legacy tenant membership (approvals-v1)' },
  }),
  approvalsLegacyCreate: defineRoute({
    id: 'approvals.legacy.create', family: 'approvals', method: 'POST', path: '/api/v1/approvals/legacy',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.request', resourceResolver: 'approval.new', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'route-guard', pep: 'legacy tenant membership + requester validation (approvals-v1)' },
  }),
  approvalsLegacyDetail: defineRoute({
    id: 'approvals.legacy.detail', family: 'approvals', method: 'GET', path: '/api/v1/approvals/legacy/:id',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.read', resourceResolver: 'approval.legacy-item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'legacy tenant membership + 跨租户 404 (approvals-v1)' },
  }),
  approvalsLegacyDecide: defineRoute({
    id: 'approvals.legacy.decide', family: 'approvals', method: 'POST', path: '/api/v1/approvals/legacy/:id/decide',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.decide', resourceResolver: 'approval.legacy-item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'tenant membership + decider role + SoD (approvals-v1)' },
  }),
  approvalsLegacyApprove: defineRoute({
    id: 'approvals.legacy.approve', family: 'approvals', method: 'POST', path: '/api/v1/approvals/legacy/:id/approve',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.decide', resourceResolver: 'approval.legacy-item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'tenant membership + decider role + SoD (approvals-v1)' },
  }),
  approvalsLegacyReject: defineRoute({
    id: 'approvals.legacy.reject', family: 'approvals', method: 'POST', path: '/api/v1/approvals/legacy/:id/reject',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.decide', resourceResolver: 'approval.legacy-item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'tenant membership + decider role + SoD (approvals-v1)' },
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

  // ============================================================================================
  // EAAGP-003 S3：KCX／MKT／Connector 数据权限（registry 登记即进入统一 route PEP；
  // 默认 shadow 只记录 Decision，逐域 enforce 由 AUTHZ_PEP_ENFORCE_ROUTES／全局开关控制）。
  // Action 必须已注册（启动门禁 assertRouteSecurityRegistry 会校验），字段口径同 §4.2。
  // ============================================================================================

  // ---------------- KCX：知识源／快照／文档／检索 ----------------
  kcxUploadDocument: defineRoute({
    id: 'kcx.draft.upload', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/upload-document',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxImportUrl: defineRoute({
    id: 'kcx.draft.import-url', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/import-url',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxBatchImport: defineRoute({
    id: 'kcx.draft.batch-import', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/batch-import',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxParserConfigCreate: defineRoute({
    id: 'kcx.parser-config.create', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/parser-configs',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxParserConfigUpdate: defineRoute({
    id: 'kcx.parser-config.update', family: 'kcx', method: 'PUT', path: '/api/v1/knowledge-studio/drafts/:draftId/parser-configs/:configId',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxParserConfigDelete: defineRoute({
    id: 'kcx.parser-config.delete', family: 'kcx', method: 'DELETE', path: '/api/v1/knowledge-studio/drafts/:draftId/parser-configs/:configId',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxTestParser: defineRoute({
    id: 'kcx.parser.test', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/test-parser',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxSnapshotCreate: defineRoute({
    id: 'kcx.snapshot.create', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/snapshots',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxSnapshotList: defineRoute({
    id: 'kcx.snapshot.list', family: 'kcx', method: 'GET', path: '/api/v1/knowledge-studio/drafts/:draftId/snapshots',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.snapshot.read', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxSnapshotDiff: defineRoute({
    id: 'kcx.snapshot.diff', family: 'kcx', method: 'GET', path: '/api/v1/knowledge-studio/snapshots/:snapshotId/diff',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.snapshot.read', resourceResolver: 'kcx.snapshot', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxRollback: defineRoute({
    id: 'kcx.draft.rollback', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/rollback',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxAclList: defineRoute({
    id: 'kcx.acl.list', family: 'kcx', method: 'GET', path: '/api/v1/knowledge-studio/drafts/:draftId/acl-rules',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxAclCreate: defineRoute({
    id: 'kcx.acl.create', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/acl-rules',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxAclUpdate: defineRoute({
    id: 'kcx.acl.update', family: 'kcx', method: 'PUT', path: '/api/v1/knowledge-studio/drafts/:draftId/acl-rules/:ruleId',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxAclDelete: defineRoute({
    id: 'kcx.acl.delete', family: 'kcx', method: 'DELETE', path: '/api/v1/knowledge-studio/drafts/:draftId/acl-rules/:ruleId',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxTestPermission: defineRoute({
    id: 'kcx.permission.test', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/test-permission',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxSearch: defineRoute({
    id: 'kcx.knowledge.search', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/search',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.knowledge.search', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxSearchFeedback: defineRoute({
    id: 'kcx.search.feedback', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/search-feedback',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.knowledge.search', resourceResolver: 'kcx.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxSearchStatistics: defineRoute({
    id: 'kcx.search.statistics', family: 'kcx', method: 'GET', path: '/api/v1/knowledge-studio/drafts/:draftId/search-statistics',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.knowledge.search', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxDocumentChunks: defineRoute({
    id: 'kcx.document.chunks', family: 'kcx', method: 'GET', path: '/api/v1/knowledge-studio/documents/:documentId/chunks',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.knowledgeraw.read', resourceResolver: 'kcx.document', tenantScope: 'resource', audit: 'export', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxDocumentPreview: defineRoute({
    id: 'kcx.document.preview', family: 'kcx', method: 'GET', path: '/api/v1/knowledge-studio/documents/:documentId/preview',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.knowledgeraw.read', resourceResolver: 'kcx.document', tenantScope: 'resource', audit: 'export', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxDocumentList: defineRoute({
    id: 'kcx.document.list', family: 'kcx', method: 'GET', path: '/api/v1/knowledge-studio/drafts/:draftId/documents',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.snapshot.read', resourceResolver: 'kcx.draft', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxDocumentRead: defineRoute({
    id: 'kcx.document.read', family: 'kcx', method: 'GET', path: '/api/v1/knowledge-studio/drafts/:draftId/documents/:documentId',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.snapshot.read', resourceResolver: 'kcx.document', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxDocumentAclUpdate: defineRoute({
    id: 'kcx.document.acl.update', family: 'kcx', method: 'PUT', path: '/api/v1/knowledge-studio/drafts/:draftId/documents/:documentId/acl',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.document', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  kcxDocumentReparse: defineRoute({
    id: 'kcx.document.reparse', family: 'kcx', method: 'POST', path: '/api/v1/knowledge-studio/drafts/:draftId/documents/:documentId/reparse',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'kcx.document', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),

  // ---------------- KCX：Context provider／preview（resolve 与 raw 分权） ----------------
  contextProviderList: defineRoute({
    id: 'kcx.context-provider.list', family: 'kcx', method: 'GET', path: '/api/v1/context-providers',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.snapshot.read', resourceResolver: 'context.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  contextProviderCreate: defineRoute({
    id: 'kcx.context-provider.create', family: 'kcx', method: 'POST', path: '/api/v1/context-providers',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'context.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  contextProviderDescribe: defineRoute({
    id: 'kcx.context-provider.describe', family: 'kcx', method: 'GET', path: '/api/v1/context-providers/:id/describe',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.snapshot.read', resourceResolver: 'context.provider', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  contextProviderCheckAccess: defineRoute({
    id: 'kcx.context-provider.check-access', family: 'kcx', method: 'POST', path: '/api/v1/context-providers/:id/check-access',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.context.preview', resourceResolver: 'context.provider', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  contextProviderResolve: defineRoute({
    id: 'kcx.context-provider.resolve', family: 'kcx', method: 'POST', path: '/api/v1/context-providers/:id/resolve',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.context.resolve', resourceResolver: 'context.provider', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  // P1-4：Context Provider 资产化（追加版本 / 历史 provider 受控回填绑定）。两者只改资产与注册投影，不解析内容。
  contextProviderVersionCreate: defineRoute({
    id: 'kcx.context-provider.version.create', family: 'kcx', method: 'POST', path: '/api/v1/context-providers/:id/versions',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'context.provider', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  contextProviderBindAsset: defineRoute({
    id: 'kcx.context-provider.bind-asset', family: 'kcx', method: 'POST', path: '/api/v1/context-providers/:id/bind-asset',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.source.manage', resourceResolver: 'context.provider', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  contextPreviewList: defineRoute({
    id: 'kcx.context-preview.list', family: 'kcx', method: 'GET', path: '/api/v1/context-previews',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.context.preview', resourceResolver: 'context.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  contextPreviewRead: defineRoute({
    id: 'kcx.context-preview.read', family: 'kcx', method: 'GET', path: '/api/v1/context-previews/:id',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.context.preview', resourceResolver: 'context.preview', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  contextPreviewCreate: defineRoute({
    id: 'kcx.context-preview.create', family: 'kcx', method: 'POST', path: '/api/v1/context-previews',
    security: { principal: 'human', caller: 'authenticated', action: 'kcx.context.preview', resourceResolver: 'context.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),

  // ---------------- MKT：listing／grant／session（可见→申请→审批→执行分离） ----------------
  marketListingCreate: defineRoute({
    id: 'mkt.listing.create', family: 'market', method: 'POST', path: '/api/v1/market/listings',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.listing.create', resourceResolver: 'market.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.listing.create) + PEP(shadow)', idempotency: 'optional' },
  }),
  marketListingList: defineRoute({
    id: 'mkt.listing.list', family: 'market', method: 'GET', path: '/api/v1/market/listings',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.listing.read', resourceResolver: 'market.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'requireAction(mkt.listing.read) + PEP(shadow)' },
  }),
  marketListingDetail: defineRoute({
    id: 'mkt.listing.detail', family: 'market', method: 'GET', path: '/api/v1/market/listings/:id',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.listing.read', resourceResolver: 'market.listing', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'PEP(shadow) + 详情 404 防枚举' },
  }),
  marketListingRevisionUpdate: defineRoute({
    id: 'mkt.listing.revision.update', family: 'market', method: 'PUT', path: '/api/v1/market/listings/:id/revisions/:no',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.listing.update', resourceResolver: 'market.listing', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.listing.update) + PEP(shadow)' },
  }),
  marketListingSubmit: defineRoute({
    id: 'mkt.listing.revision.submit', family: 'market', method: 'POST', path: '/api/v1/market/listings/:id/revisions/:no/submit',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.listing.submit', resourceResolver: 'market.listing', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.listing.submit) + PEP(shadow)' },
  }),
  marketListingPublish: defineRoute({
    id: 'mkt.listing.publish', family: 'market', method: 'POST', path: '/api/v1/market/listings/:id/publish',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.listing.submit', resourceResolver: 'market.listing', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.listing.submit) + PEP(shadow)' },
  }),
  marketListingUnlist: defineRoute({
    id: 'mkt.listing.unlist', family: 'market', method: 'POST', path: '/api/v1/market/listings/:id/unlist',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.listing.unlist', resourceResolver: 'market.listing', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.listing.unlist) + PEP(shadow)' },
  }),
  marketGrantRequest: defineRoute({
    id: 'mkt.grant.request', family: 'market', method: 'POST', path: '/api/v1/market/agent-grants',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.request', resourceResolver: 'market.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.request) + PEP(shadow)', idempotency: 'optional' },
  }),
  marketGrantList: defineRoute({
    id: 'mkt.grant.list', family: 'market', method: 'GET', path: '/api/v1/market/agent-grants',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.read', resourceResolver: 'market.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.read) + PEP(shadow)' },
  }),
  marketGrantDetail: defineRoute({
    id: 'mkt.grant.detail', family: 'market', method: 'GET', path: '/api/v1/market/agent-grants/:grantId',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.read', resourceResolver: 'market.grant', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'PEP(shadow) + 详情 404 防枚举' },
  }),
  marketGrantSubmit: defineRoute({
    id: 'mkt.grant.submit', family: 'market', method: 'POST', path: '/api/v1/market/agent-grants/:grantId/submit',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.request', resourceResolver: 'market.grant', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.request) + PEP(shadow)' },
  }),
  marketGrantRevoke: defineRoute({
    id: 'mkt.grant.revoke', family: 'market', method: 'POST', path: '/api/v1/market/agent-grants/:grantId/revoke',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.revoke', resourceResolver: 'market.grant', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.revoke) + PEP(shadow)' },
  }),
  marketGrantExpire: defineRoute({
    id: 'mkt.grant.expire', family: 'market', method: 'POST', path: '/api/v1/market/agent-grants/:grantId/expire',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.manage', resourceResolver: 'market.grant', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.manage) + PEP(shadow)' },
  }),
  marketGrantActivate: defineRoute({
    id: 'mkt.grant.activate', family: 'market', method: 'POST', path: '/api/v1/market/agent-grants/:grantId/activate',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.manage', resourceResolver: 'market.grant', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.manage) + PEP(shadow)' },
  }),
  // ---------------- MKT：P1-6 Application／Subscription（task-94 登记） ----------------
  // Action 决议：**复用**已登记的 mkt.grant.request / mkt.grant.read / mkt.grant.manage，
  // P2 前不新增 `mkt.application.*` / `mkt.subscription.*` kind（见 impl-notes §4 D-2）。
  // 因此这里的 route id 是**路由身份**（端点语义），不是 canonical Action；审计只写 Action 字段。
  marketApplicationCreate: defineRoute({
    id: 'mkt.application.create', family: 'market', method: 'POST', path: '/api/v1/market/applications',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.request', resourceResolver: 'market.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.request) + PEP(shadow)', idempotency: 'required' },
  }),
  marketApplicationList: defineRoute({
    id: 'mkt.application.list', family: 'market', method: 'GET', path: '/api/v1/market/applications',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.read', resourceResolver: 'market.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.read) + PEP(shadow)' },
  }),
  marketApplicationDetail: defineRoute({
    id: 'mkt.application.detail', family: 'market', method: 'GET', path: '/api/v1/market/applications/:applicationId',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.read', resourceResolver: 'market.application', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'PEP(shadow) + 详情 404 防枚举' },
  }),
  marketApplicationSubmit: defineRoute({
    id: 'mkt.application.submit', family: 'market', method: 'POST', path: '/api/v1/market/applications/:applicationId/submit',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.request', resourceResolver: 'market.application', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.request) + PEP(shadow)', idempotency: 'required' },
  }),
  marketApplicationWithdraw: defineRoute({
    id: 'mkt.application.withdraw', family: 'market', method: 'POST', path: '/api/v1/market/applications/:applicationId/withdraw',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.request', resourceResolver: 'market.application', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.request) + PEP(shadow)' },
  }),
  marketApplicationProject: defineRoute({
    id: 'mkt.application.project', family: 'market', method: 'POST', path: '/api/v1/market/applications/:applicationId/project',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.manage', resourceResolver: 'market.application', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.manage) + PEP(shadow)' },
  }),
  marketSubscriptionCreate: defineRoute({
    id: 'mkt.subscription.create', family: 'market', method: 'POST', path: '/api/v1/market/subscriptions',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.manage', resourceResolver: 'market.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.manage) + PEP(shadow)', idempotency: 'required' },
  }),
  marketSubscriptionList: defineRoute({
    id: 'mkt.subscription.list', family: 'market', method: 'GET', path: '/api/v1/market/subscriptions',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.read', resourceResolver: 'market.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.read) + PEP(shadow)' },
  }),
  marketSubscriptionDetail: defineRoute({
    id: 'mkt.subscription.detail', family: 'market', method: 'GET', path: '/api/v1/market/subscriptions/:subscriptionId',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.read', resourceResolver: 'market.subscription', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'PEP(shadow) + 详情 404 防枚举' },
  }),
  marketSubscriptionSuspend: defineRoute({
    id: 'mkt.subscription.suspend', family: 'market', method: 'POST', path: '/api/v1/market/subscriptions/:subscriptionId/suspend',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.manage', resourceResolver: 'market.subscription', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.manage) + PEP(shadow)' },
  }),
  marketSubscriptionResume: defineRoute({
    id: 'mkt.subscription.resume', family: 'market', method: 'POST', path: '/api/v1/market/subscriptions/:subscriptionId/resume',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.manage', resourceResolver: 'market.subscription', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.manage) + PEP(shadow)' },
  }),
  marketSubscriptionCancel: defineRoute({
    id: 'mkt.subscription.cancel', family: 'market', method: 'POST', path: '/api/v1/market/subscriptions/:subscriptionId/cancel',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.grant.manage', resourceResolver: 'market.subscription', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.grant.manage) + PEP(shadow)' },
  }),
  marketSessionCreate: defineRoute({
    id: 'mkt.session.create', family: 'market', method: 'POST', path: '/api/v1/market/sessions',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.session.create', resourceResolver: 'market.collection', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.session.create) + PEP(shadow)', idempotency: 'optional' },
  }),
  marketSessionList: defineRoute({
    id: 'mkt.session.list', family: 'market', method: 'GET', path: '/api/v1/market/sessions',
    // item 160（P11-B-HUMAN-READ）：本路由登记为 human + `mkt.session.read`（resource=`market:*`，
    // tenantScope=caller）。handler 对 human 执行 handler 级 PDP 门 + 租户成员校验 + 资源门禁，
    // 返回 UI-A 摘要六字段，不再以 403 NODE_IDENTITY_REQUIRED 拒绝 human；节点/服务的 legacy 资源
    // 身份分支保留（兼容 B-1 前轮询），节点发现专用路由仍是 `mkt.session.node.list`。
    // 不新增/放宽 Action、角色或租户；普通成员仍需 DB policy 显式 allow（PDP 基线只覆盖管理员）。
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.session.read', resourceResolver: 'market.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'route-guard', pep: 'handler PDP(mkt.session.read on market:*) + tenant membership + resource gate for human; legacy node/service resource identity kept' },
  }),
  // B-1（docs/ops/b-1-get-sessions-pdp-issue.md）：节点会话发现专用路由。
  // 背景：上面的 `mkt.session.list` 按 human 主体登记，节点 mTLS 在 legacy 门禁被拒、PDP 匹配面也不含
  // 节点主体，shadow 下的 200 只是“拒绝未执行”；`AUTHZ_PEP_MODE=enforce` 后节点每 15s 轮询会 403。
  // 本路由把「节点读会话」变成可授权的独立 (身份, 资源, 动作)：node mTLS + 路径 nodeId 绑定 +
  // handler 级 `mkt.session.read` PDP 显式 allow + 既有会话资源门禁。human 列表路由语义由
  // item 160 单独对齐（human 走 PDP + 租户成员；节点 legacy 分支不接管）。
  marketNodeSessionList: defineRoute({
    id: 'mkt.session.node.list', family: 'market', method: 'GET', path: '/api/v1/nodes/:nodeId/sessions',
    security: {
      principal: 'node',
      caller: 'authenticated',
      action: 'mkt.session.read',
      resourceResolver: 'market.node-session-list',
      tenantScope: 'resource',
      audit: 'metadata',
      enforcement: 'route-guard',
      pep: 'requireAction(mkt.session.read) in handler (PDP explicit allow) + node mTLS path binding + session resource gate',
    },
  }),
  marketSessionManifest: defineRoute({
    id: 'mkt.session.manifest', family: 'market', method: 'GET', path: '/api/v1/market/sessions/:sessionId/manifest',
    // item 160（P11-B-HUMAN-READ）：humanRead 分支只认 PDP `mkt.session.read`（market-session:<id>）+
    // 会话所属租户成员资格（跨租户/无成员资格 → 404 防枚举），且不触发 markSessionLoading；
    // 节点/服务仍走会话绑定资源身份 + 资源门禁（既有 E-02 语义）。
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.session.read', resourceResolver: 'market.session', tenantScope: 'resource', audit: 'metadata', enforcement: 'route-guard', pep: 'humanRead: handler PDP(mkt.session.read on market-session:<id>) + tenant membership + 404 anti-enumeration; node/service: session-bound resource gate' },
  }),
  marketSessionReady: defineRoute({
    id: 'mkt.session.ready', family: 'market', method: 'POST', path: '/api/v1/market/sessions/:sessionId/ready',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.session.ready', resourceResolver: 'market.session', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'requireAction(mkt.session.ready) + PEP(shadow)' },
  }),
  // GAPC-P0-07 B 侧：消费新的 DENY Decision（STOP_SESSION_AND_REVOKE_LEASE）→ 终止 Session/释放
  // Lease，并把同一 Decision ID 提交给 RUN 收尾。复用既有 `mkt.session.terminate`（不新增 Action/
  // 不新增目标错误码）；handler 对 node/service 校验会话绑定资源门禁、对 human 校验 Action + 租户
  // 成员；Decision effect=DENY + `pol.grant.*` + STOP 策略的校验在消费逻辑内失败关闭。
  marketSessionAuthorizationDecision: defineRoute({
    id: 'mkt.session.authorization-decision', family: 'market', method: 'POST',
    path: '/api/v1/market/sessions/:sessionId/authorization-decision',
    security: {
      principal: 'any',
      caller: 'authenticated',
      action: 'mkt.session.terminate',
      resourceResolver: 'market.session',
      tenantScope: 'resource',
      audit: 'sensitive',
      enforcement: 'route-guard',
      pep: 'handler: node/service session-bound resource gate; human mkt.session.terminate + tenant membership; Decision effect/policy STOP validated fail-closed; B→RUN helper submission',
    },
  }),
  // EAAGP-C2-LEASE / C2-3（task-14）：执行期 Lease 续租。节点身份 mTLS + 会话绑定资源门禁；
  // 复用已注册 action `mkt.session.heartbeat`（不新增 SEC 注册表批次），审计以
  // data_scope.operation='lease.renew' 与既有 heartbeat 区分（Task Order §9 前置条件 1）。
  marketSessionLeaseRenew: defineRoute({
    id: 'mkt.session.lease.renew', family: 'market', method: 'POST', path: '/api/v1/market/sessions/:sessionId/lease/renew',
    security: {
      principal: 'node',
      caller: 'authenticated',
      action: 'mkt.session.heartbeat',
      resourceResolver: 'market.session',
      tenantScope: 'resource',
      audit: 'sensitive',
      enforcement: 'route-guard',
      pep: 'node mTLS identity + session-bound resource gate (evaluateSessionResourceAccess)',
      idempotency: 'required',
      lease: 'renew',
    },
  }),
  // EAAGP-P1E305-OBSERVABILITY / OBS-3（task-22）：租户级会话可观测性只读接口。
  // 人类只读复用 `mkt.session.read`（不新增 Action）；tenantId 成员校验与只读语义由 handler 执行。
  // OBS-7（task-35）／QA N-2：两条路由的 PDP 判定由 `pdp.ts` 的**内置基线显式 allow**
  // （`BUILTIN_POLICY_ROWS`：human + JWT 租户成员 + 管理员角色 → `mkt.session.read` 允许读
  // `market:*` / `market-session:*`）提供，不再依赖 handler 的 admin 捷径；
  // 普通成员仍需 DB `policy` 显式 allow，跨租户 403 仍由 handler 的 tenantId 成员校验保证。
  marketTenantSessionList: defineRoute({
    id: 'mkt.tenant.session.list', family: 'market', method: 'GET', path: '/api/v1/tenants/:tenantId/sessions',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.session.read', resourceResolver: 'market.collection', tenantScope: 'resource', audit: 'metadata', enforcement: 'route-guard', pep: 'requireAction(mkt.session.read) + tenant membership + PDP baseline allow (human tenant member, shadow/enforce)' },
  }),
  marketTenantSessionDetail: defineRoute({
    id: 'mkt.tenant.session.detail', family: 'market', method: 'GET', path: '/api/v1/tenants/:tenantId/sessions/:sessionId',
    security: { principal: 'human', caller: 'authenticated', action: 'mkt.session.read', resourceResolver: 'market.session', tenantScope: 'resource', audit: 'metadata', enforcement: 'route-guard', pep: 'requireAction(mkt.session.read) + tenant membership + 404 anti-enumeration + PDP baseline allow (human tenant member, shadow/enforce)' },
  }),

  // ---------------- Connector：元数据发现／健康检查／变更提议（主体由 envelope 传播） ----------------
  connectorTest: defineRoute({
    id: 'connector.test-connection', family: 'connector', method: 'POST', path: '/api/v1/connectors/:id/test-connection',
    security: { principal: 'human', caller: 'authenticated', action: 'ast.connector.discover', resourceResolver: 'connector.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow) + connector envelope' },
  }),
  connectorMetadataSync: defineRoute({
    id: 'connector.metadata-sync', family: 'connector', method: 'POST', path: '/api/v1/connectors/:id/metadata-sync',
    security: { principal: 'human', caller: 'authenticated', action: 'ast.connector.discover', resourceResolver: 'connector.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow) + connector envelope' },
  }),
  connectorHealthCheck: defineRoute({
    id: 'connector.health-check', family: 'connector', method: 'POST', path: '/api/v1/connectors/:id/health-check',
    security: { principal: 'human', caller: 'authenticated', action: 'ast.connector.discover', resourceResolver: 'connector.item', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow) + connector envelope' },
  }),
  connectorProposalList: defineRoute({
    id: 'connector.proposal.list', family: 'connector', method: 'GET', path: '/api/v1/connectors/:id/change-proposals',
    security: { principal: 'human', caller: 'authenticated', action: 'ast.connector.discover', resourceResolver: 'connector.item', tenantScope: 'resource', audit: 'metadata', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  connectorProposalApprove: defineRoute({
    id: 'connector.proposal.approve', family: 'connector', method: 'POST', path: '/api/v1/connectors/:id/change-proposals/:proposalId/approve',
    security: { principal: 'human', caller: 'authenticated', action: 'ast.connector.acceptproposal', resourceResolver: 'connector.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),
  connectorProposalReject: defineRoute({
    id: 'connector.proposal.reject', family: 'connector', method: 'POST', path: '/api/v1/connectors/:id/change-proposals/:proposalId/reject',
    security: { principal: 'human', caller: 'authenticated', action: 'ast.connector.acceptproposal', resourceResolver: 'connector.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'global-auth', pep: 'global onRequest auth + PEP(shadow)' },
  }),

  // U-11：run.task.read 只读 TaskRun 产物元数据。ref 与产物字节不在本动作内
  // （提案 run.artifact.read 未登记，本路由不调用它）。撤权走已登记的 run.task.control。
  taskRunArtifactRead: defineRoute({
    id: 'run.task.artifact.read', family: 'run', method: 'GET', path: '/api/v1/task-runs/:id/artifacts',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.read', resourceResolver: 'task-run.item', tenantScope: 'resource', audit: 'metadata', enforcement: 'route-guard', pep: 'authorizeRouteOrDeny + tenant/operator scope + evaluateDecision(run.task.read); bytes 403' },
  }),
  taskRunSourceRevoke: defineRoute({
    id: 'run.task.source.revoke', family: 'run', method: 'POST', path: '/api/v1/task-runs/:id/source-revocation',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.control', resourceResolver: 'task-run.item', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeRouteOrDeny + operator scope + evaluateDecision(run.task.control); blocks S8 candidates' },
  }),

  // PR-A Phase 2：DAG 控制面触发 / 确定性定时调度 / Kill-Switch / 只读可观测（均默认 Feature Flag OFF）
  dagTriggerCreate: defineRoute({
    id: 'run.dag.trigger.create', family: 'run', method: 'POST', path: '/api/v1/dag/triggers',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.create', resourceResolver: 'dag.trigger', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeDagControlPdp + frozen TD + live Grant + Lease + ExecutionPool <= 16', idempotency: 'optional' },
  }),
  dagScheduleList: defineRoute({
    id: 'run.dag.schedule.list', family: 'run', method: 'GET', path: '/api/v1/dag/schedules',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.read', resourceResolver: 'dag.schedule', tenantScope: 'caller', audit: 'metadata', enforcement: 'route-guard', pep: 'DAG_CONTROL_PLANE_ENABLED + resolveAuthorizedDagTenants(per-tenant PDP)' },
  }),
  dagScheduleCreate: defineRoute({
    id: 'run.dag.schedule.create', family: 'run', method: 'POST', path: '/api/v1/dag/schedules',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.create', resourceResolver: 'dag.schedule', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeDagControlPdp + DAG_SCHEDULER_ENABLED + __dagPlan fail-closed + schedule cap' },
  }),
  dagSchedulePause: defineRoute({
    id: 'run.dag.schedule.pause', family: 'run', method: 'POST', path: '/api/v1/dag/schedules/:id/pause',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.control', resourceResolver: 'dag.schedule', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeDagControlPdp + DAG_CONTROL_PLANE_ENABLED + tenant isolation' },
  }),
  dagScheduleResume: defineRoute({
    id: 'run.dag.schedule.resume', family: 'run', method: 'POST', path: '/api/v1/dag/schedules/:id/resume',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.control', resourceResolver: 'dag.schedule', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeDagControlPdp + DAG_CONTROL_PLANE_ENABLED + kill-switch check' },
  }),
  dagScheduleFire: defineRoute({
    id: 'run.dag.schedule.fire', family: 'run', method: 'POST', path: '/api/v1/dag/schedules/:id/fire',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.create', resourceResolver: 'dag.schedule', tenantScope: 'resource', audit: 'sensitive', enforcement: 'route-guard', pep: 'authorizeDagControlPdp + DAG_CONTROL_PLANE_ENABLED + bucket idempotency + frozen TD + Lease' },
  }),
  dagKillSwitchControl: defineRoute({
    id: 'run.dag.kill-switch.control', family: 'run', method: 'POST', path: '/api/v1/dag/kill-switch',
    security: { principal: 'human', caller: 'authenticated', action: 'run.task.control', resourceResolver: 'dag.observability', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'DAG_CONTROL_PLANE_ENABLED(503) + tenant-scoped PDP OR platform-admin-only global scope' },
  }),
  dagObservabilityRead: defineRoute({
    id: 'run.dag.observability.read', family: 'run', method: 'GET', path: '/api/v1/dag/observability',
    security: { principal: 'human', caller: 'authenticated', action: 'run.evidence.read', resourceResolver: 'dag.observability', tenantScope: 'caller', audit: 'metadata', enforcement: 'route-guard', pep: 'DAG_CONTROL_PLANE_ENABLED(503) + resolveAuthorizedDagTenants(per-tenant PDP)' },
  }),

  // ---------------- PR-B Phase 1：IM（仅模式 A，零公网回调） / WebSDK / /pad ----------------
  imDeepLinkVerify: defineRoute({
    id: 'im.deep-link.verify', family: 'im', method: 'GET', path: '/api/v1/im/deep-links/verify',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.read', resourceResolver: 'im.deep-link', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'IM_ADAPTER_ENABLED + timingSafeEqual HMAC/uidMac + active approver + jti audit' },
  }),
  imDeepLinkRevoke: defineRoute({
    id: 'im.deep-link.revoke', family: 'im', method: 'POST', path: '/api/v1/im/deep-links/:jti/revoke',
    security: { principal: 'human', caller: 'platform-admin', action: 'sec.lease.revoke', resourceResolver: 'im.link-jti', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'IM_ADAPTER_ENABLED + authorizeRouteOrDeny + im_link_revocation' },
  }),
  embedTicketsIssue: defineRoute({
    id: 'embed.tickets.issue', family: 'embed', method: 'POST', path: '/api/v1/embed/tickets',
    security: { principal: 'service', caller: 'authenticated', action: 'sec.lease.issue', resourceResolver: 'embed.ticket', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'route-guard', pep: 'EMBED_ENABLED + mTLS portal service tenant allowlist + per-tenant Origin' },
  }),
  embedSessionExchange: defineRoute({
    id: 'embed.session.exchange', family: 'embed', method: 'POST', path: '/api/v1/embed/session/exchange',
    security: { principal: 'any', caller: 'public', tenantScope: 'none', audit: 'sensitive', enforcement: 'declared', pep: 'EMBED_ENABLED + atomic one-time ticket + per-tenant Origin' },
  }),
  embedSessionFromSso: defineRoute({
    id: 'embed.session.from-sso', family: 'embed', method: 'POST', path: '/api/v1/embed/session/from-sso',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.membership.read', resourceResolver: 'embed.session', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'EMBED_ENABLED + SSO downgrade + per-tenant Origin' },
  }),
  embedWidgetKitting: defineRoute({
    id: 'embed.widget.kitting', family: 'embed', method: 'GET', path: '/api/v1/embed/v1/widgets/kitting-summary',
    security: { principal: 'human', caller: 'authenticated', action: 'run.tool.invoke', resourceResolver: 'embed.widget', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'EMBED_ENABLED + aud=mfg-embed-ro + per-tenant Origin + in-process readonly facade' },
  }),
  embedWidgetQuality: defineRoute({
    id: 'embed.widget.quality', family: 'embed', method: 'GET', path: '/api/v1/embed/v1/widgets/quality-records',
    security: { principal: 'human', caller: 'authenticated', action: 'run.tool.invoke', resourceResolver: 'embed.widget', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'EMBED_ENABLED + aud=mfg-embed-ro + per-tenant Origin + in-process readonly facade' },
  }),
  embedWidgetApprovalBadge: defineRoute({
    id: 'embed.widget.approval-badge', family: 'embed', method: 'GET', path: '/api/v1/embed/v1/widgets/my-approval-badge',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.approval.read', resourceResolver: 'approval.collection', tenantScope: 'caller', audit: 'metadata', enforcement: 'route-guard', pep: 'EMBED_ENABLED + aud=mfg-embed-ro + strict per-tenant Origin (read-only count)' },
  }),
  embedWidgetTaskResultCard: defineRoute({
    id: 'embed.widget.task-result-card', family: 'embed', method: 'GET', path: '/api/v1/embed/v1/widgets/task-result-card',
    security: { principal: 'human', caller: 'authenticated', action: 'run.tool.invoke', resourceResolver: 'embed.widget', tenantScope: 'caller', audit: 'metadata', enforcement: 'route-guard', pep: 'EMBED_ENABLED + aud=mfg-embed-ro + strict per-tenant Origin (read-only task summary)' },
  }),
  padSessionCreate: defineRoute({
    id: 'pad.session.create', family: 'pad', method: 'POST', path: '/api/v1/pad/session',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.membership.read', resourceResolver: 'pad.session', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'PAD_ENABLED + registered stationId + downgrade mfg-pad-ro + clear mfg_token' },
  }),
  padSessionRead: defineRoute({
    id: 'pad.session.read', family: 'pad', method: 'GET', path: '/api/v1/pad/session',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.membership.read', resourceResolver: 'pad.session', tenantScope: 'caller', audit: 'metadata', enforcement: 'route-guard', pep: 'PAD_ENABLED + aud=mfg-pad-ro + 8h/30m session check' },
  }),
  padSessionLogout: defineRoute({
    id: 'pad.session.logout', family: 'pad', method: 'POST', path: '/api/v1/pad/logout',
    security: { principal: 'human', caller: 'authenticated', action: 'sec.membership.read', resourceResolver: 'pad.session', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'PAD_ENABLED + aud=mfg-pad-ro + CSRF + revoke pad_session' },
  }),
  padQrIssue: defineRoute({
    id: 'pad.qr.issue', family: 'pad', method: 'POST', path: '/api/v1/pad/qr-tokens',
    security: { principal: 'any', caller: 'authenticated', action: 'sec.lease.issue', resourceResolver: 'pad.qr', tenantScope: 'selected-for-create', audit: 'sensitive', enforcement: 'route-guard', pep: 'PAD_ENABLED + admin/tenant-admin/line-supervisor/mTLS MES + Ed25519 oneTime=true' },
  }),
  padStationQueryExecute: defineRoute({
    id: 'pad.station-query.execute', family: 'pad', method: 'POST', path: '/api/v1/pad/station-queries/execute',
    security: { principal: 'human', caller: 'authenticated', action: 'run.tool.invoke', resourceResolver: 'pad.station-query', tenantScope: 'caller', audit: 'sensitive', enforcement: 'route-guard', pep: 'PAD_ENABLED + aud=mfg-pad-ro + CSRF + stationId + QR oneTime + readonly facade', idempotency: 'optional' },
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
  /** P1-8a：legacy 移动审批条目（路径参数是 `:id`，不是 SEC 的 `:approvalId`，故单列 resolver）。 */
  'approval.legacy-item': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.id);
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
  // ---- EAAGP-003 S3：KCX／MKT／Connector（一期字符串投影；目标态由域 Resolver 返回 ResourceRef）----
  'kcx.collection': () => 'knowledge:*',
  'kcx.draft': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.draftId);
    return id ? `knowledge-draft:${id}` : null;
  },
  'kcx.document': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.documentId);
    return id ? `knowledge-document:${id}` : null;
  },
  'kcx.snapshot': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.snapshotId);
    return id ? `knowledge-snapshot:${id}` : null;
  },
  'context.collection': () => 'context-provider:*',
  'context.provider': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.id);
    return id ? `context-provider:${id}` : null;
  },
  'context.preview': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.id);
    return id ? `context-preview:${id}` : null;
  },
  'market.collection': () => 'market:*',
  'market.listing': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.id);
    return id ? `market-listing:${id}` : 'market-listing:*';
  },
  'market.grant': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.grantId);
    return id ? `market-grant:${id}` : 'market-grant:*';
  },
  // P1-6（task-94）：Application／Subscription 的资源标识（RouteResourceResolver 的字符串投影）。
  'market.application': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.applicationId);
    return id ? `market-application:${id}` : 'market-application:*';
  },
  'market.subscription': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.subscriptionId);
    return id ? `market-subscription:${id}` : 'market-subscription:*';
  },
  'market.session': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.sessionId);
    return id ? `market-session:${id}` : 'market-session:*';
  },
  /**
   * B-1：节点会话发现的资源投影（会话集合，不是 `market:*` 宽资源）。
   * 节点身份/租户/具体 DSHResource 的绑定不在 resolver 里伪造：由 handler 校验路径 `nodeId` 与
   * mTLS 节点一致，再由 `evaluateSessionResourceAccess` 校验资源归属/租户/证明。
   */
  'market.node-session-list': () => 'market-session:*',
  'connector.item': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.id);
    return id ? `connector:${id}` : null;
  },
  'task-run.item': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.id);
    return id ? `task-run:${id}` : null;
  },
  // PR-A Phase 2 resource resolvers
  'dag.trigger': (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = stringParam(body.assignmentId);
    return id ? `dag-trigger:${id}` : 'dag-trigger:*';
  },
  'dag.schedule': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const id = stringParam(params.id);
    return id ? `dag-schedule:${id}` : 'dag-schedule:*';
  },
  'dag.observability': () => 'dag-observability:*',
  // PR-B Phase 1 resource resolvers
  'im.deep-link': (req) => {
    const query = (req.query ?? {}) as Record<string, unknown>;
    const id = stringParam(query.approvalId);
    return id ? `approval:${id}` : 'approval:*';
  },
  'im.link-jti': (req) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    const jti = stringParam(params.jti);
    return jti ? `im-link:${jti}` : 'im-link:*';
  },
  'embed.ticket': (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const tid = stringParam(body.tenantId);
    return tid ? `embed-ticket:${tid}` : 'embed-ticket:*';
  },
  'embed.session': (req) => {
    const auth = (req as any).auth ?? {};
    return typeof auth.userId === 'string' && auth.userId ? `embed-session:${auth.userId}` : 'embed-session:*';
  },
  'embed.widget': (req) => {
    const auth = (req as any).auth ?? {};
    const tid = typeof auth.defaultTenantId === 'string' && auth.defaultTenantId ? auth.defaultTenantId : '*';
    return `embed-widget:${tid}`;
  },
  'pad.session': (req) => {
    const auth = (req as any).auth ?? {};
    return typeof auth.padSessionId === 'string' && auth.padSessionId ? `pad-session:${auth.padSessionId}` : 'pad-session:*';
  },
  'pad.qr': (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sid = stringParam(body.stationId);
    return sid ? `pad-qr:${sid}` : 'pad-qr:*';
  },
  'pad.station-query': (req) => {
    const auth = (req as any).auth ?? {};
    const sid = typeof auth.stationId === 'string' && auth.stationId ? auth.stationId : '*';
    return `pad-station:${sid}`;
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
