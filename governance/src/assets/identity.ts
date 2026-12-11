/**
 * EAAGP-001 S1 资产身份上下文（Identity context）。
 *
 * 设计依据：`.tasks/review/EAAGP-001/implementation-slices.md` S1（身份上下文／授权 scope）
 * 与 `architecture-design-package.md` §6.1：
 *   - 租户只从认证上下文派生；`tenantId` 仅是选择器，必须属于权威成员集合；
 *   - AUTH_DISABLED=true 时允许未限定 scope（仅本地开发，production-config 禁止生产启用）；
 *   - 未授权对象按 404 投影，拒绝仍写审计（decisionId 由本地 scope 守卫生成，不冒充 003 PDP Decision）。
 *
 * P0-1：本文件只服务 `/api/v1/assets*`、`/api/v1/asset-shares`、`/api/v1/asset-audit-events`，
 * 不注册任何无前缀 `/assets` 路由（legacy 族见 legacy-assets-deprecate-card.md）。
 */
import { digestContent } from '../compiler.js';
import { permissionGrantsAction, resolveAction } from '../action-registry.js';

/** 本切片使用的 canonical Action（action-registry-v2 已登记）。 */
export const ASSET_ACTIONS = {
  definitionCreate: 'ast.definition.create',
  definitionRead: 'ast.definition.read',
  definitionUpdate: 'ast.definition.update',
  assetList: 'ast.asset.list',
  assetRead: 'ast.asset.read',
  versionRead: 'ast.version.read',
  versionFreeze: 'ast.version.freeze',
  versionPublish: 'ast.version.publish',
  versionDeprecate: 'ast.version.deprecate',
  versionConsume: 'ast.version.consume',
  contentRead: 'ast.content.read',
  readReferences: 'ast.version.readreferences',
  shareCreate: 'ast.share.create',
  shareRead: 'ast.share.read',
  shareRevoke: 'ast.share.revoke',
  auditRead: 'ast.audit.read',
  // EAAGP-001 S3～S8：action-registry-v2 已登记的专业动作（不新增动作、不改契约方向）。
  draftCreate: 'ast.draft.create',
  // GAPA-R1-03：已登记读动作。认证开启时读路径必须先取得真实 Decision，不能无 Decision 读。
  draftRead: 'ast.draft.read',
  dependencyUpdate: 'ast.dependency.update',
  dependencyReadGraph: 'ast.dependency.readgraph',
  variantCreate: 'ast.variant.create',
  variantRead: 'ast.variant.read',
  variantUpdate: 'ast.variant.update',
  variantRebase: 'ast.variant.rebase',
  variantMaterialize: 'ast.variant.materialize',
  variantReadDiff: 'ast.variant.readdiff',
  candidateCreate: 'ast.candidate.create',
  candidateTransform: 'ast.candidate.transform',
  candidateReview: 'ast.candidate.review',
  candidateHandoff: 'ast.candidate.handoff',
  schemaValidate: 'ast.schema.validate',
  schemaBindTerm: 'ast.schema.bindterm',
  ontologyCreateTerm: 'ast.ontology.createterm',
  ontologyDeprecateTerm: 'ast.ontology.deprecateterm',
  ontologyReviewMapping: 'ast.ontology.reviewmapping',
  impactAnalyze: 'ast.impact.analyze',
  impactRead: 'ast.impact.read',
  toolEvaluate: 'ast.tool.evaluate',
  connectorDiscover: 'ast.connector.discover',
  connectorAcceptProposal: 'ast.connector.acceptproposal',
  // U-12：切片短名对齐到注册表。独立权限用新 canonical；其余改用已登记动作。
  // readMetadata → assetRead（别名 asset.metadata.read），不是新动作。
  // readGraph → dependencyReadGraph。短名 readGraph 不是别名。
  // readSecretRef → secretRefRead（sec.secretref.read）。解析原文是 sec.secret.resolve，本域不调用。
  // readSourceTaskRun → sourceTaskRead（run.task.read）。
  evaluationRead: 'ast.evaluation.read',
  connectorReadEndpoint: 'ast.connector.readendpoint',
  highRiskApprove: 'ast.highrisk.approve',
  impactReadRuntimeReference: 'ast.impact.readruntimereference',
  candidateAttachEvidence: 'ast.candidate.attachevidence',
  secretRefRead: 'sec.secretref.read',
  sourceTaskRead: 'run.task.read',
} as const;

/** 本地 scope 守卫的 policy 版本；不是 EAAGP-003 PDP 的 policyVersion。 */
export const ASSET_LOCAL_GUARD_POLICY_VERSION = 'asset-local-scope-guard-v1';
export const ASSET_AUDIT_READER_ROLES = Object.freeze(['admin', 'auditor']);

export type AssetActorType = 'human' | 'node' | 'service' | 'runtime' | 'org-position' | 'dsh-resource';

export interface AssetRouteContext {
  action: string;
  resourceType: string;
  resourceId?: string | null;
}

/** 拒绝审计素材：由路由包一层写 asset_audit_event；decisionId 只用于服务端对账，404 不投影。 */
export interface AssetDenialAudit {
  action: string;
  resourceType: string;
  resourceId: string;
  reasonCode: string;
  tenantId: string;
}

export interface AssetRouteError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  decisionId?: string;
  auditDenial?: AssetDenialAudit;
}

export function assetError(status: number, code: string, message: string, details?: Record<string, unknown>): AssetRouteError {
  const error = new Error(message) as AssetRouteError;
  error.status = status;
  error.code = code;
  if (details) error.details = details;
  return error;
}

/** 不可见对象的统一 404 投影 + 拒绝审计素材（防存在性泄露）。 */
export function assetDenialError(status: number, code: string, message: string, ctx: AssetRouteContext, tenantId: string): AssetRouteError {
  const error = assetError(status, code, message);
  error.auditDenial = {
    action: ctx.action,
    resourceType: ctx.resourceType,
    resourceId: ctx.resourceId ?? '*',
    reasonCode: code,
    tenantId,
  };
  return error;
}

export function requestIdOf(req: any): string {
  const id = req?.id;
  return typeof id === 'string' && id ? id : 'asset-route';
}

export function authOf(req: any): any {
  return req?.auth ?? {};
}

export function actorOf(req: any): { actorType: AssetActorType; actorId: string } {
  const auth = authOf(req);
  if (typeof auth.nodeId === 'string' && auth.nodeId) return { actorType: 'node', actorId: auth.nodeId };
  if (typeof auth.serviceId === 'string' && auth.serviceId) return { actorType: 'service', actorId: auth.serviceId };
  if (typeof auth.userId === 'string' && auth.userId) return { actorType: 'human', actorId: auth.userId };
  if (process.env.AUTH_DISABLED === 'true') return { actorType: 'human', actorId: 'dev' };
  return { actorType: 'human', actorId: 'anonymous' };
}

export function principalIdOf(req: any): string {
  return actorOf(req).actorId;
}

export function isAuditReader(req: any): boolean {
  if (process.env.AUTH_DISABLED === 'true') return true;
  const roles = Array.isArray(authOf(req).roles) ? authOf(req).roles : [];
  const normalized = new Set(roles.map((role: unknown) => String(role).trim().toLowerCase()));
  return ASSET_AUDIT_READER_ROLES.some((role) => normalized.has(role));
}

function membershipTenants(req: any): string[] {
  const auth = authOf(req);
  const raw: unknown[] = Array.isArray(auth.tenantIds) ? (auth.tenantIds as unknown[]) : [];
  const tenants = raw
    .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    .map((item) => item.trim());
  return [...new Set(tenants)];
}

function denial(status: number, code: string, message: string, ctx: AssetRouteContext | undefined, tenantId: string): AssetRouteError {
  const error = assetError(status, code, message);
  if (ctx) {
    error.auditDenial = {
      action: ctx.action,
      resourceType: ctx.resourceType,
      resourceId: ctx.resourceId ?? '*',
      reasonCode: code,
      tenantId,
    };
  }
  return error;
}

/**
 * 推导资产租户 scope。
 * 返回 `null` 仅在 AUTH_DISABLED=true 且未选择 tenant 时出现（本地开发不受限，生产禁止该模式）。
 * 返回 `[]` 表示已认证但没有可用租户：调用方必须按 fail-closed 处理（视为不可见）。
 */
export function assetTenantScope(req: any, requested?: unknown, ctx?: AssetRouteContext): string[] | null {
  const auth = authOf(req);
  const requestedTenant = typeof requested === 'string' && requested.trim() ? requested.trim() : undefined;
  if (requested !== undefined && requested !== null && typeof requested !== 'string') {
    throw assetError(400, 'TENANT_ID_INVALID', 'tenantId must be a non-empty string', { field: 'tenantId' });
  }
  if (process.env.AUTH_DISABLED === 'true') {
    return requestedTenant ? [requestedTenant] : null;
  }
  // 拒绝审计落在调用者自己的权威租户链上，不接受“用 tenantId 选择器把审计写进别的租户”。
  const ownTenant = (typeof auth.defaultTenantId === 'string' && auth.defaultTenantId ? auth.defaultTenantId : null)
    ?? membershipTenants(req)[0]
    ?? (typeof auth.tenantId === 'string' && auth.tenantId ? auth.tenantId : null)
    ?? (typeof auth.serviceTenantId === 'string' && auth.serviceTenantId ? auth.serviceTenantId : null)
    ?? 'unknown';
  if (auth.serviceId) {
    const serviceTenant = typeof auth.serviceTenantId === 'string' && auth.serviceTenantId ? auth.serviceTenantId : (process.env.SERVICE_TENANT_ID ?? 'default');
    if (requestedTenant && requestedTenant !== serviceTenant) throw denial(403, 'TENANT_ACCESS_DENIED', 'service principal cannot select another tenant', ctx, ownTenant);
    return [serviceTenant];
  }
  if (auth.nodeId) {
    const nodeTenant = typeof auth.tenantId === 'string' && auth.tenantId ? auth.tenantId : null;
    if (!nodeTenant) throw denial(403, 'NODE_TENANT_REQUIRED', 'enrolled node has no authoritative tenant', ctx, ownTenant);
    if (requestedTenant && requestedTenant !== nodeTenant) throw denial(403, 'TENANT_ACCESS_DENIED', 'node cannot select another tenant', ctx, ownTenant);
    return [nodeTenant];
  }
  if (typeof auth.userId !== 'string' || !auth.userId) {
    throw denial(401, 'HUMAN_IDENTITY_REQUIRED', 'an authenticated human principal is required', ctx, ownTenant);
  }
  const tenants = membershipTenants(req);
  if (!tenants.length) throw denial(403, 'TENANT_MEMBERSHIP_REQUIRED', 'SSO user has no tenant membership', ctx, ownTenant);
  if (requestedTenant && !tenants.includes(requestedTenant)) throw denial(403, 'TENANT_ACCESS_DENIED', 'SSO user is not a member of the requested tenant', ctx, ownTenant);
  return requestedTenant ? [requestedTenant] : tenants;
}

/**
 * 调用点必须先过注册表。未登记或歧义 → 403 ACTION_NOT_REGISTERED。
 * 已登记但主体 permissions 未显式授予 → 403 ACTION_DENIED。
 * 角色名不是授权。AUTH_DISABLED 只跳过授予检查，不把未登记动作变成已登记。
 */
export function assertActionGrant(req: any, action: string): void {
  const resolved = resolveAction(action);
  if (resolved.kind !== 'canonical' && resolved.kind !== 'alias') {
    throw assetError(403, 'ACTION_NOT_REGISTERED', 'action is not registered in the canonical action registry', { action: typeof action === 'string' ? action : '' });
  }
  if (resolved.entry.status === 'deprecated') {
    throw assetError(403, 'ACTION_DENIED', 'deprecated actions cannot authorize new calls', { action: resolved.action });
  }
  if (process.env.AUTH_DISABLED === 'true') return;
  const permissions = Array.isArray(req?.auth?.permissions) ? req.auth.permissions : [];
  if (!permissionGrantsAction(permissions, resolved.action)) {
    throw assetError(403, 'ACTION_DENIED', `principal is not granted ${resolved.action}`, { action: resolved.action });
  }
}

/** 字段投影用：未登记仍 403；未授予返回 false，由调用方省略字段。 */
export function hasActionGrant(req: any, action: string): boolean {
  const resolved = resolveAction(action);
  if (resolved.kind !== 'canonical' && resolved.kind !== 'alias') {
    throw assetError(403, 'ACTION_NOT_REGISTERED', 'action is not registered in the canonical action registry', { action: typeof action === 'string' ? action : '' });
  }
  if (resolved.entry.status === 'deprecated') return false;
  if (process.env.AUTH_DISABLED === 'true') return true;
  const permissions = Array.isArray(req?.auth?.permissions) ? req.auth.permissions : [];
  return permissionGrantsAction(permissions, resolved.action);
}

/** 写入类动作（PATCH / share / revoke）必须来自 human 主体；AUTH_DISABLED 由 index 注入 dev admin。 */
export function requireHumanActor(req: any, ctx?: AssetRouteContext): void {
  if (process.env.AUTH_DISABLED === 'true') return;
  const auth = authOf(req);
  if (typeof auth.userId !== 'string' || !auth.userId) {
    throw denial(401, 'HUMAN_IDENTITY_REQUIRED', 'this operation requires an authenticated human principal', ctx, typeof auth.tenantId === 'string' ? auth.tenantId : 'unknown');
  }
}

/** 状态值只做小写归一；未知状态仍可查询，不在此处臆造枚举。 */
export function normalizeStatusFilter(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw assetError(400, 'ASSET_STATUS_INVALID', 'status must be a non-empty string');
  return value.trim().toLowerCase();
}

/** 存储侧 kind → canonicalKind 归一（宽松，保留历史值可读）。 */
export function canonicalizeKind(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const normalized = raw.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return normalized || 'unknown';
}

/** 资产 canonicalKind。prompt 只属于 variant.kind，不在此列。 */
export const CANONICAL_ASSET_KINDS = Object.freeze([
  'skill', 'tool', 'ontology', 'knowledge', 'preset', 'agent', 'dataProduct', 'schema', 'context',
] as const);

/** 新写入的资产 kind。历史行仍走 canonicalizeKind，不在这里改写。 */
export function normalizeCanonicalAssetKind(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw assetError(422, 'ASSET_KIND_INVALID', 'canonicalKind must be a non-empty string');
  const trimmed = value.trim();
  if ((CANONICAL_ASSET_KINDS as readonly string[]).includes(trimmed)) return trimmed;
  const folded = trimmed.toLowerCase();
  const match = CANONICAL_ASSET_KINDS.find((kind) => kind.toLowerCase() === folded);
  if (!match) {
    throw assetError(422, 'ASSET_KIND_INVALID', `canonicalKind must be one of ${CANONICAL_ASSET_KINDS.join(', ')}`, { canonicalKind: value });
  }
  return match;
}

/** 过滤参数侧 canonicalKind 校验（严格小写 slug）。已存 kind 的筛选不收紧到写入枚举。 */
export function normalizeCanonicalKindFilter(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw assetError(422, 'ASSET_KIND_INVALID', 'canonicalKind must be a non-empty string');
  const normalized = value.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(normalized)) {
    throw assetError(422, 'ASSET_KIND_INVALID', 'canonicalKind must match ^[a-z][a-z0-9_-]{0,31}$', { canonicalKind: value });
  }
  return normalized;
}

export function parseLimit(value: unknown, fallback = 50, max = 100): number {
  if (value === undefined || value === null || value === '') return fallback;
  const raw = String(value).trim();
  if (!/^\d+$/.test(raw)) throw assetError(400, 'LIMIT_INVALID', 'limit must be an integer between 1 and ' + max);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) throw assetError(400, 'LIMIT_INVALID', 'limit must be an integer between 1 and ' + max);
  return parsed;
}

/**
 * 本地 scope 守卫的“决策标识”。它只证明本次 403/404 由资产 scope 守卫产生，
 * 不冒充 EAAGP-003 PDP 的 Decision；PEP/PDP 接线属 EAAGP-003 S2 波次（本卡 NOT RUN）。
 */
export function localGuardDecision(input: { action: string; resourceId: string; requestId: string; reasonCode: string }): {
  decisionId: string;
  policyVersion: string;
  policyDigest: string;
} {
  const policyDigest = digestContent({ guard: 'asset-local-scope', version: ASSET_LOCAL_GUARD_POLICY_VERSION, action: input.action });
  const decisionId = `dec_local_${digestContent(input).slice('sha256:'.length, 'sha256:'.length + 24)}`;
  return { decisionId, policyVersion: ASSET_LOCAL_GUARD_POLICY_VERSION, policyDigest };
}
