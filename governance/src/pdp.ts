/**
 * SEC PDP（Policy Decision Point）最小实现。
 *
 * 设计依据：EAAGP-003 SEC-ADR-01（PDP 与 Decision）、SEC-ADR-03（实际 PEP 接入）。
 * 与旧 `/authz/check` 的差异（Dev 评审 P1-16 / §7 SEC 部分就绪）：
 *   - 身份只取服务端认证上下文（`req.auth`）构建 Principal，不再信任 `req.query.user`；
 *   - 一次求值产出不可变 Decision（effect／reasonCode／decisionId／policyVersion／policyDigest）；
 *   - 显式 deny 优先，无精确 allow 默认拒绝；策略读取失败由调用方 fail-closed 503；
 *   - 列表类请求返回可下推的 filterScope（tenantIds／dataScopes），并给出 SQL 下推构造器。
 *
 * 一期边界（与契约文档一致，未扩大）：
 *   - Principal 的 statusVersion／membershipVersion／roleVersion 暂由认证上下文投影派生
 *     （1／成员数／角色数），没有独立版本列；撤权即时性依赖 onRequest 每次重建身份。
 *   - Decision 的 cacheKey／cacheExpiresAt 一期为 null（不做跨请求授权缓存）。
 *   - obligations 一期取 deny-safe 默认值；策略级 obligation 来源尚未建表。
 */
import { randomUUID } from 'node:crypto';
import { digestContent } from './compiler.js';
import {
  GRANT_DENY_POLICY_IDS,
  evaluateGrantAuthority,
  readAuthoritativeGrant,
  type GrantAuthoritySnapshot,
  type GrantDenialReason,
} from './grant-authority.js';

export const PRINCIPAL_SCHEMA_VERSION = 'principal-v1';
export const DECISION_SCHEMA_VERSION = 'decision-v1';

export type PrincipalKind = 'human' | 'node' | 'service' | 'runtime';
export type AuthnMethod = 'sso' | 'mtls' | 'service-credential' | 'runtime-attestation' | 'dsh-resource-attestation';

export interface AuthzPrincipal {
  schemaVersion: typeof PRINCIPAL_SCHEMA_VERSION;
  kind: PrincipalKind;
  subjectId: string;
  tenantIds: string[];
  selectedTenantId: string | null;
  roles: string[];
  attributes: Record<string, unknown>;
  statusVersion: number;
  membershipVersion: number;
  roleVersion: number;
  authn: {
    method: AuthnMethod;
    strength: 'NORMAL' | 'STRONG';
    credentialId: string;
    authenticatedAt: string;
  };
  runtimeBinding: AuthzRuntimeBinding | null;
}

/**
 * P1-7（契约 §4）：RIT 认证通过后由服务端填写的运行身份绑定。
 * P0 恒为 `null`；P1-7 起 node/service 的 RIT 路径必须非空（证明「哪个节点/资源/会话在代办」）。
 * 该对象只来自已验签的 RIT + SessionManifest 派生，不接受请求体自报。
 */
export interface AuthzRuntimeBinding {
  nodeId: string | null;
  resourceId: string;
  sessionId: string | null;
  manifestDigest: string | null;
  revocationEpoch: number;
}

const AUTHN_METHODS: readonly AuthnMethod[] = Object.freeze([
  'sso',
  'mtls',
  'service-credential',
  'runtime-attestation',
  'dsh-resource-attestation',
]);

/** 服务端注入的 `auth.runtimeBinding`（P1-7 `runtime-identity/pep.ts` 产出）；形状不合法 → null。 */
function runtimeBindingOfAuth(auth: any): AuthzRuntimeBinding | null {
  const raw = auth?.runtimeBinding;
  if (!raw || typeof raw !== 'object') return null;
  const resourceId = isNonEmptyString(raw.resourceId) ? raw.resourceId.trim() : null;
  const revocationEpoch = positiveInt(raw.revocationEpoch);
  if (!resourceId || revocationEpoch === null) return null;
  return {
    nodeId: isNonEmptyString(raw.nodeId) ? raw.nodeId.trim() : null,
    resourceId,
    sessionId: isNonEmptyString(raw.sessionId) ? raw.sessionId.trim() : null,
    manifestDigest: isNonEmptyString(raw.manifestDigest) ? raw.manifestDigest.trim() : null,
    revocationEpoch,
  };
}

export interface AuthzObligations {
  approvalRequired: boolean;
  onlineRequired: boolean;
  leaseRequired: boolean;
  mfaRequired: boolean;
  auditProfile: 'metadata' | 'sensitive' | 'export';
  redactionProfile: 'none' | 'metadata-only' | 'policy-masked';
}

export interface AuthzDecision {
  schemaVersion: typeof DECISION_SCHEMA_VERSION;
  effect: 'PERMIT' | 'DENY';
  reasonCode: string;
  decisionId: string;
  /**
   * GAPC-P0-05：决定本 Decision 的 B Policy 标识。
   *   - DB `policy` 行：`policy:<id>`；
   *   - 内置 allow 基线：`builtin:<subject>:<action>:<resource>`；
   *   - Grant 授权门 DENY：`pol.grant.*`（见 `GRANT_DENY_POLICY_CATALOG`）；
   *   - 无匹配策略：null。
   * 与 `policyVersion`/`policyDigest`（策略快照）一起构成 Decision 的策略引用。
   */
  policyId: string | null;
  policyVersion: string;
  policyDigest: string;
  evaluatedAt: string;
  resourceDigest: string;
  requestHash: string;
  /**
   * GAPC-P0-05：Decision 输入/证据里的权威 Grant 引用。
   * 仅当本次受保护调用带服务端派生的 `grantId` 时非空；`revocationEpoch` 永远取自
   * 本次读取的 `market_grant.revocation_epoch`（不取 Assignment 快照/观察投影）。
   */
  grantId: string | null;
  revocationEpoch: number | null;
  grantStatus: string | null;
  grantRevision: number | null;
  /** D-03：命中缓存时写入缓存键与到期时间；未缓存（默认）为 null。 */
  cacheKey: string | null;
  cacheExpiresAt: string | null;
  obligations: AuthzObligations;
}

/** 可下推的列表过滤范围；PEP 必须把 tenantIds／dataScopes 下推进 SQL 再分页。 */
export interface FilterScope {
  tenantIds: string[];
  selectedTenantId: string | null;
  dataScopes: string[] | '*';
  resourcePattern: string;
  action: string;
}

export interface EvaluationResult {
  decision: AuthzDecision;
  filterScope: FilterScope | null;
  /** Decision 缓存来源（D-03）：hit=true 表示复用缓存；key 为 cacheKey（未缓存为 null）。 */
  cache?: { hit: boolean; key: string | null };
}

/**
 * GAPC-P0-05：Decision 缓存键里的 Grant 维度（租户/ grant / 当前 epoch / 状态 / revision / 期限）。
 * 撤权使 `revocation_epoch` 递增 → 缓存键变化；过期/非 ACTIVE 在查缓存之前即判 DENY。
 */
export interface DecisionCacheGrantKey {
  tenantId: string;
  grantId: string;
  revocationEpoch: number;
  status: string | null;
  revision: number | null;
  expiresAt: string | null;
}

export interface DecisionCacheLookupInput {
  principal: AuthzPrincipal;
  input: EvaluateInput;
  policyDigest: string;
  /** 策略版本（可由 policyDigest 派生）；参与缓存键。 */
  policyVersion?: string | null;
  /** Grant 维度；无 Grant 上下文为 null。 */
  grant?: DecisionCacheGrantKey | null;
}

/**
 * Decision 缓存的最小结构化接口（`decision-cache.ts` 实现）。放在 pdp 侧以避免
 * pdp ⇄ decision-cache 的运行时循环依赖；默认不启用，PEP 显式传入时才缓存。
 */
export interface DecisionCacheLike {
  lookup(input: DecisionCacheLookupInput): AuthzDecision | null;
  store(input: DecisionCacheLookupInput & { decision: AuthzDecision }): { cacheKey: string; cacheExpiresAt: string } | null;
  /** 观察到权威 Grant 的当前 epoch 时调用：丢弃该 grant 更小 epoch 的快照。 */
  observeGrant?(grant: DecisionCacheGrantKey): unknown;
}

export interface EvaluateDecisionOptions {
  /** 缺省／null：一期口径，不缓存（Decision.cacheKey 恒 null）。 */
  cache?: DecisionCacheLike | null;
}

type PolicyDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/**
 * 内置基线策略（policy-as-code，OBS-7／QA N-2 修复）。
 *
 * 背景（QA N-2）：`pepMode=shadow` 下，两个租户会话只读端点
 * （`mkt.tenant.session.list` / `mkt.tenant.session.detail`）的 PDP 判定为
 * `DENY / NO_MATCHING_POLICY`；当前 200 全靠 `delivery/session-observability.ts` 的
 * handler admin 捷径（`roles.includes('admin')`），与 PDP 分叉 —— 一旦切 `enforce` 即 403。
 *
 * 处置（本卡只做策略侧，不改 handler）：
 *   - 为 `mkt.session.read` 在「市场集合 / 市场会话」资源上登记**显式 allow** 基线行，
 *     主体沿用既有 PDP 角色语义里的管理员角色：平台管理员 `admin` + 租户管理员
 *     `tenant-gateway-admin` / `tenant-admin`（与 `route-security.ts` 的同名常量一致，
 *     测试断言两处不漂移）（Task Order §3「租户管理员可查本租户」）；
 *   - 基线只在 `kind === 'human'`（会话只读 + 工具门）或 `kind === 'service'` 且角色为
 *     `erp-operator`（仅工具门，F-04）时参与匹配；node/runtime 身份、无租户成员资格的主体
 *     都不会命中（契约 §7「人类只读」；service E2E 身份见 §14.3）；
 *   - **普通成员不因本基线获得授权**：他们仍需 DB `policy` 中的显式 allow（既有 PDP 语义），
 *     管理员与普通成员由角色主体区分，不新增「任意已认证即可读」的默认放行；
 *   - **显式 deny 优先不变**：DB `policy` 的 deny 行仍优先于基线 allow；
 *   - 不写 DB、不加迁移：数据库仍是策略的常规来源；基线只覆盖会话只读端点（本节）
 *     与 ERP MCP 工具门（见下方 task-69 追加），不覆盖 ERP 写门/其他动作；
 *     若后续要求把该策略放回 DB 管理，由 Manager 单独安排迁移/种子（见 OBS-7 报告）。
 *
 * P0-7 / task-69 追加（工具门策略基线）：
 *   - ERP MCP 每个 `tools/call` 都走工具门 action `erp.tool.invoke`（resource=`erp-tool:<toolName>`）。
 *     task-68 只落了决策，未登记策略 → 生产默认全拒（`NO_MATCHING_POLICY`），真机 E2E 无法调用；
 *   - 处置与 OBS-7 同口径：为同一组管理员角色登记显式 allow 基线（`erp-tool:*`），
 *     **不引入“任意已认证即可调用”**，也不放宽 `kind !== 'human'` 的身份；
 *   - **写门不变**：`erp.update_work_order_status` 仍按 task-67 语义由 DB `policy` + 审批钩子决定，
 *     本基线只覆盖工具门，不代替写门授权；
 *   - 未命中基线且无 DB allow → 仍 DENY（默认拒绝）；DB 显式 deny 仍优先。
 *
 * 基线行以稳定合成 id 进入 `policyDigest`：基线代码变更会改变 policyVersion，并让 Decision 缓存自然失效。
 */
export const BUILTIN_POLICY_SUBJECTS: readonly string[] = Object.freeze([
  'admin',
  'tenant-gateway-admin',
  'tenant-admin',
]);

/**
 * P0-7 QA F-04：E2E/Agent 运行时专用操作员角色。
 *
 * 背景：工具门基线原先只匹配 `kind=human`，DSH/stdio E2E 若用 node/service 身份会全部
 * `DENY / NO_MATCHING_POLICY`。处置（二选一中的 A）：
 *   - 只新增一个**工具门专用**角色 `erp-operator` → `erp.tool.invoke` / `erp-tool:*` 显式 allow；
 *   - 该角色对 **human 与 service** 均生效（E2E stdio actor 常为 service），但：
 *     · 不进入会话只读基线（`erp-operator` 不会获得 `mkt.session.read`）；
 *     · 不放宽 node/runtime 身份（仍需 DB `policy` 显式 allow）；
 *     · `admin`/`tenant-*` 管理员角色仍只对 human 生效（不因本次改动让 service 继承管理员基线）；
 *   - 租户隔离不变：actor 租户仍是决策租户，`data_scope` 限定的 DB 行仍只在同租户命中。
 */
export const BUILTIN_ERP_SERVICE_SUBJECTS: readonly string[] = Object.freeze(['erp-operator']);

/** ERP 工具门基线主体 = 管理员角色（human）+ `erp-operator`（human/service）。 */
export const BUILTIN_ERP_TOOL_SUBJECTS: readonly string[] = Object.freeze([
  ...BUILTIN_POLICY_SUBJECTS,
  ...BUILTIN_ERP_SERVICE_SUBJECTS,
]);

/** 人类只读复用已注册 Action `mkt.session.read`（契约 §7；不新增 Action）。 */
export const BUILTIN_SESSION_READ_ACTION = 'mkt.session.read';

/** `route-security.ts` 既有 resolver 的资源投影：列表 `market:*`、详情/manifest `market-session:<id>`。 */
export const BUILTIN_SESSION_READ_RESOURCES: readonly string[] = Object.freeze(['market:*', 'market-session:*']);

/** P0-7 工具门 action（与 `integrations/erp-decisions.ts` 的 `ERP_TOOL_ACTION` 同值；测试防漂移）。 */
export const BUILTIN_ERP_TOOL_ACTION = 'erp.tool.invoke';

/** 工具门资源投影：`erp-tool:<toolName>`（读/写工具共用；`*` 与既有 DB 通配语义一致）。 */
export const BUILTIN_ERP_TOOL_RESOURCES: readonly string[] = Object.freeze(['erp-tool:*']);

/** 与 DB `policy` 行同形（snake_case）：便于与 SQL 匹配结果合并，`data_scope` 语义一致。 */
export interface BuiltinPolicyRow {
  subject: string;
  resource: string;
  action: string;
  data_scope: string | null;
  effect: 'allow';
}

const builtinRowsFor = (subjects: readonly string[], resources: readonly string[], action: string): readonly BuiltinPolicyRow[] =>
  Object.freeze(subjects.flatMap((subject) => resources.map((resource) => Object.freeze({
    subject,
    resource,
    action,
    data_scope: null,
    effect: 'allow' as const,
  }))));

/** OBS-7：会话只读基线（保持既有只有 `mkt.session.read` 的语义，供测试单独断言）。 */
export const BUILTIN_SESSION_READ_POLICY_ROWS: readonly BuiltinPolicyRow[] = builtinRowsFor(
  BUILTIN_POLICY_SUBJECTS,
  BUILTIN_SESSION_READ_RESOURCES,
  BUILTIN_SESSION_READ_ACTION,
);

/** P0-7 / task-69：ERP MCP 工具门基线（仅 `erp.tool.invoke`；写门仍由 DB policy 决定）。 */
export const BUILTIN_ERP_TOOL_POLICY_ROWS: readonly BuiltinPolicyRow[] = builtinRowsFor(
  BUILTIN_ERP_TOOL_SUBJECTS,
  BUILTIN_ERP_TOOL_RESOURCES,
  BUILTIN_ERP_TOOL_ACTION,
);

/** 生效基线 = 会话只读 + ERP 工具门；共同参与 `policyDigest` 与 `builtinPolicyRowsFor` 匹配。 */
export const BUILTIN_POLICY_ROWS: readonly BuiltinPolicyRow[] = Object.freeze([
  ...BUILTIN_SESSION_READ_POLICY_ROWS,
  ...BUILTIN_ERP_TOOL_POLICY_ROWS,
]);

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 基线行只用 `*` 通配（与 DB 匹配 SQL 的 `replace(resource,'*','%')` 约定一致），其余字面匹配；
 * 基线行是代码常量、不含 `%`/`_`，因此不会引入第二套通配语义。
 */
const policyResourceMatches = (pattern: string, resource: string): boolean =>
  new RegExp(`^${String(pattern).split('*').map(escapeRegExp).join('.*')}$`).test(resource);

const builtinRowMatches = (row: BuiltinPolicyRow, roles: string[], resource: string, action: string, scope: string | null): boolean => {
  if (!roles.includes(row.subject)) return false;
  if (!policyResourceMatches(row.resource, resource)) return false;
  if (row.action !== '*' && row.action !== action) return false;
  return row.data_scope === null || row.data_scope === '*' || row.data_scope === scope;
};

/**
 * 求本次请求命中的基线 allow 行（只返回 allow；deny 仍只能来自 DB `policy`）。
 *   - human：可命中会话只读 + ERP 工具门基线；
 *   - service：**只**可命中 `erp-operator` 的 ERP 工具门基线（F-04 E2E 身份）；
 *   - node/runtime 或无 JWT/租户成员资格：返回空（基线不放宽；仍可走 DB `policy`）。
 */
export const builtinPolicyRowsFor = (
  principal: AuthzPrincipal,
  input: { resource: string; action: string; scope?: string | null },
): readonly BuiltinPolicyRow[] => {
  if (principal.kind !== 'human' && principal.kind !== 'service') return [];
  if (principal.tenantIds.length === 0) return [];
  const scope = isNonEmptyString(input.scope) ? input.scope.trim() : null;
  return BUILTIN_POLICY_ROWS.filter((row) => {
    if (principal.kind === 'service' && !BUILTIN_ERP_SERVICE_SUBJECTS.includes(row.subject)) return false;
    if (principal.kind !== 'human' && row.action !== BUILTIN_ERP_TOOL_ACTION) return false;
    return builtinRowMatches(row, principal.roles, input.resource, input.action, scope);
  });
};

const uniqueStrings = (values: unknown[]): string[] => [
  ...new Set(values.filter(isNonEmptyString).map((value) => (value as string).trim())),
].sort();

const nonNegativeInt = (value: unknown): number | null =>
  (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);

const positiveInt = (value: unknown): number | null =>
  (typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null);

/**
 * 从认证上下文构建 Principal。返回 null 表示没有可认证主体（路由应 401）。
 * 请求体／query 中自报的 actor、tenant 永远不作为参数传入。
 */
export function buildPrincipal(
  auth: any,
  options: { requestedTenantId?: string | null; authenticatedAt?: string } = {},
): AuthzPrincipal | null {
  const nodeId = isNonEmptyString(auth?.nodeId) ? auth.nodeId.trim() : null;
  const serviceId = isNonEmptyString(auth?.serviceId) ? auth.serviceId.trim() : null;
  const userId = isNonEmptyString(auth?.userId) ? auth.userId.trim() : null;
  const kind: PrincipalKind = nodeId ? 'node' : serviceId ? 'service' : auth?.kind === 'runtime' ? 'runtime' : 'human';
  const subjectId = nodeId ?? serviceId ?? userId;
  if (!subjectId) return null;

  const rawTenantIds = kind === 'node'
    ? [auth?.tenantId]
    : kind === 'service'
      ? [auth?.serviceTenantId]
      : Array.isArray(auth?.tenantIds) ? auth.tenantIds : [];
  const tenantIds = uniqueStrings(rawTenantIds);

  const requested = isNonEmptyString(options.requestedTenantId) ? options.requestedTenantId.trim() : null;
  const defaultTenant = isNonEmptyString(auth?.defaultTenantId) ? auth.defaultTenantId.trim() : null;
  const selectedTenantId = requested && tenantIds.includes(requested)
    ? requested
    : defaultTenant && tenantIds.includes(defaultTenant)
      ? defaultTenant
      : tenantIds[0] ?? null;

  const roles = uniqueStrings(Array.isArray(auth?.roles) ? auth.roles : []);
  /**
   * EAAGP-003 S1：`role_assignment` 已租户化，角色必须绑定一个已选租户。
   * 租户感知的认证上下文（带 `tenantIds` 数组）若解析不出任何 active 租户，
   * 角色不能落到任何租户 → fail-closed 不授予角色（implementation-slices §12.1.4「未选定 tenant 时 fail-closed」）。
   * 不带 `tenantIds` 的旧上下文（如 AUTH_DISABLED 注入的开发身份）保持一期行为，避免非租户路径回归。
   */
  const tenantAwareContext = Array.isArray(auth?.tenantIds);
  const resolvedRoles = kind === 'human' && tenantAwareContext && tenantIds.length === 0 ? [] : roles;
  const attributes: Record<string, unknown> = {};
  if (Array.isArray(auth?.orgPositionIds)) attributes.orgPositionIds = uniqueStrings(auth.orgPositionIds);
  // P1-7：RIT 认证上下文附带 runtimeIdentity（审计/诊断用；授权仍只看 roles/policy）。
  if (isNonEmptyString(auth?.runtimeIdentity)) attributes.runtimeIdentity = auth.runtimeIdentity.trim();

  const requestedMethod = auth?.authnMethod as AuthnMethod | undefined;
  const method: AuthnMethod = requestedMethod && AUTHN_METHODS.includes(requestedMethod)
    ? requestedMethod
    : kind === 'node' || kind === 'service'
      ? 'mtls'
      : kind === 'runtime'
        ? 'runtime-attestation'
        : 'sso';

  return {
    schemaVersion: PRINCIPAL_SCHEMA_VERSION,
    kind,
    subjectId,
    tenantIds,
    selectedTenantId,
    roles: resolvedRoles,
    attributes,
    statusVersion: positiveInt(auth?.statusVersion) ?? 1,
    membershipVersion: nonNegativeInt(auth?.membershipVersion) ?? tenantIds.length,
    roleVersion: nonNegativeInt(auth?.roleVersion) ?? resolvedRoles.length,
    authn: {
      method,
      strength: kind === 'human' ? 'NORMAL' : 'STRONG',
      credentialId: `${method}:${subjectId}`,
      authenticatedAt: isNonEmptyString(options.authenticatedAt) ? options.authenticatedAt : new Date().toISOString(),
    },
    runtimeBinding: runtimeBindingOfAuth(auth),
  };
}

/**
 * 策略快照：policy 表当前没有 tenant 列，一期按全表内容做内容寻址版本。
 * 任一策略写入／删除都会改变 policyDigest，缓存键随之失效；不写 "latest"。
 */
export async function loadPolicySnapshot(db: PolicyDb): Promise<{ digest: string; version: string; rows: any[] }> {
  const { rows } = await db.query(
    'SELECT id, subject, resource, action, data_scope, effect FROM policy ORDER BY id',
  );
  // OBS-7：基线（policy-as-code）与 DB 行共同构成**生效**策略快照，因此基线代码变更会改变
  // policyDigest／policyVersion，并让 Decision 缓存自然失效（见 BUILTIN_POLICY_ROWS 注释）。
  const digest = digestContent([
    ...BUILTIN_POLICY_ROWS.map((row) => ({
      id: `builtin:${row.subject}:${row.action}:${row.resource}`,
      subject: row.subject,
      resource: row.resource,
      action: row.action,
      dataScope: row.data_scope,
      effect: row.effect,
    })),
    ...rows.map((row: any) => ({
      id: typeof row.id === 'bigint' ? String(row.id) : row.id,
      subject: row.subject,
      resource: row.resource,
      action: row.action,
      dataScope: row.data_scope ?? null,
      effect: row.effect,
    })),
  ]);
  return { digest, version: `pol_${digest.slice('sha256:'.length, 'sha256:'.length + 16)}`, rows };
}

const OBLIGATIONS_PHASE_1: AuthzObligations = {
  approvalRequired: false,
  onlineRequired: false,
  leaseRequired: false,
  mfaRequired: false,
  auditProfile: 'metadata',
  redactionProfile: 'none',
};

const isListEvaluation = (resource: string, action: string, requested: boolean): boolean =>
  requested || resource.endsWith('*') || /\.list$/i.test(action);

const dataScopesOf = (allowRows: any[]): string[] | '*' => {
  const values = allowRows.map((row: any) => (typeof row.data_scope === 'string' ? row.data_scope.trim() : row.data_scope));
  if (values.some((value) => value === null || value === undefined || value === '' || value === '*')) return '*';
  return uniqueStrings(values);
};

export type EvaluateInput = {
  action: string;
  resource: string;
  scope?: string | null;
  requestHash: string;
  selectedTenantId?: string | null;
  context?: unknown;
  /** POST 调用方可显式声明这是列表决策；资源通配符或 *.list 动作同样视为列表。 */
  list?: boolean;
  /**
   * GAPC-P0-05：受保护调用所依据的 Grant id（必须由服务端从已验证会话/RIT 派生，不接受请求体自报）。
   * 提供时 PDP 每次重新读取 `market_grant` 权威行（`grant_id` + 调用者租户），并把
   * `grant_id` / 当前 `revocation_epoch` 写入 Decision；撤权/过期/非 ACTIVE → 新 DENY。
   */
  grantId?: string | null;
  /**
   * item 179：服务端已验证的调用者/会话主体岗位集合（会话 principal / runtime identity session）。
   * 提供时（含空数组）Grant 主体必须全部落在该集合内；否则 DENY GRANT_SUBJECT_MISMATCH。
   * 不接受请求体自报；缺省时回退 principal.attributes.orgPositionIds。
   */
  subjectOrgPositionIds?: readonly string[] | null;
};

/** DB `policy` 行 / 内置基线的稳定 Policy ID（Decision.policyId 与 TD-02 bPolicySnapshot.policyIds 同源）。 */
function policyIdOfRow(row: any): string | null {
  if (!row || typeof row !== 'object') return null;
  if (row.id !== undefined && row.id !== null && String(row.id).trim() !== '') return `policy:${String(row.id)}`;
  if (isNonEmptyString(row.subject) && isNonEmptyString(row.action) && isNonEmptyString(row.resource)) {
    return `builtin:${row.subject.trim()}:${row.action.trim()}:${row.resource.trim()}`;
  }
  return null;
}

/**
 * 一次 PDP 求值。deny 优先；读取失败向上抛出，由 PEP 转 503 AUTHORIZATION_UNAVAILABLE。
 *
 * Decision 缓存（D-03／H-SEC-06）：仅在调用方显式传入 `options.cache` 时启用；缓存键与
 * 「哪些决定可缓存」由 `decision-cache.ts` 判定（只缓存 R0/R1 普通只读 PERMIT）。
 * 缓存命中时**仍加载策略快照**（用 policyDigest 参与缓存键，策略一变即 miss），
 * 并重签 decisionId／evaluatedAt，保证 `authorization_decisions` 证据逐请求唯一。
 */
export async function evaluateDecision(
  db: PolicyDb,
  principal: AuthzPrincipal,
  input: EvaluateInput,
  options: EvaluateDecisionOptions = {},
): Promise<EvaluationResult> {
  const action = String(input.action ?? '').trim();
  const resource = String(input.resource ?? '').trim();
  const scope = isNonEmptyString(input.scope) ? input.scope.trim() : null;
  const snapshot = await loadPolicySnapshot(db);
  const listEvaluation = isListEvaluation(resource, action, input.list === true);
  const cache = options.cache ?? null;

  /**
   * GAPC-P0-05：带 Grant 上下文的受保护调用，每次重新读取权威 Grant 行（不信任 Assignment 快照/
   * 观察投影/缓存），并在任何缓存查询之前完成失效判定；读取失败直接抛出（调用方 fail-closed）。
   * 未带 grantId 的既有调用路径（控制台/legacy）行为不变。
   */
  const requestedGrantId = isNonEmptyString(input.grantId) ? input.grantId.trim() : null;
  const expectedTenantId = isNonEmptyString(input.selectedTenantId) ? input.selectedTenantId.trim()
    : isNonEmptyString(principal.selectedTenantId) ? principal.selectedTenantId.trim() : null;
  const now = new Date();
  const callerOrgPositionIds: string[] | undefined = Array.isArray(input.subjectOrgPositionIds)
    ? uniqueStrings(input.subjectOrgPositionIds.filter(isNonEmptyString))
    : Array.isArray((principal.attributes as Record<string, unknown> | undefined)?.orgPositionIds)
      ? uniqueStrings(((principal.attributes as Record<string, unknown>).orgPositionIds as unknown[]).filter(isNonEmptyString))
      : undefined;
  let grantSnapshot: GrantAuthoritySnapshot | null = null;
  let grantDenial: { reasonCode: GrantDenialReason; policyId: string } | null = null;
  if (requestedGrantId) {
    if (!expectedTenantId) {
      grantDenial = { reasonCode: 'GRANT_TENANT_REQUIRED', policyId: GRANT_DENY_POLICY_IDS.GRANT_TENANT_REQUIRED };
    } else {
      grantSnapshot = await readAuthoritativeGrant(db, { grantId: requestedGrantId, tenantId: expectedTenantId, now });
      const grantEvaluation = evaluateGrantAuthority(grantSnapshot, {
        expectedTenantId,
        now,
        ...(callerOrgPositionIds !== undefined ? { callerOrgPositionIds } : {}),
      });
      if (!grantEvaluation.valid) {
        grantDenial = {
          reasonCode: grantEvaluation.reasonCode as GrantDenialReason,
          policyId: grantEvaluation.policyId ?? GRANT_DENY_POLICY_IDS.GRANT_NOT_FOUND,
        };
      }
    }
  }
  const grantKey: DecisionCacheGrantKey | null = grantSnapshot ? {
    tenantId: grantSnapshot.tenantId,
    grantId: grantSnapshot.grantId,
    revocationEpoch: grantSnapshot.revocationEpoch,
    status: grantSnapshot.effectiveStatus,
    revision: grantSnapshot.revision,
    expiresAt: grantSnapshot.expiresAt,
  } : null;

  // C 发布更大 epoch 后先丢弃该 grant 更小 epoch 的快照，避免旧 ALLOW 命中。
  if (cache && grantKey) cache.observeGrant?.(grantKey);

  const selectedTenantId = input.selectedTenantId ?? principal.selectedTenantId;
  const resourceDigestInput: Record<string, unknown> = {
    resource,
    action,
    scope,
    selectedTenantId,
    context: input.context ?? null,
  };
  if (requestedGrantId) {
    resourceDigestInput.grant = {
      grantId: grantSnapshot?.grantId ?? requestedGrantId,
      revocationEpoch: grantSnapshot?.revocationEpoch ?? null,
      status: grantSnapshot?.effectiveStatus ?? null,
      revision: grantSnapshot?.revision ?? null,
    };
  }
  const grantFields = {
    grantId: requestedGrantId ?? null,
    revocationEpoch: grantSnapshot?.revocationEpoch ?? null,
    grantStatus: grantSnapshot?.effectiveStatus ?? null,
    grantRevision: grantSnapshot?.revision ?? null,
  };

  // Grant 失效（撤权/过期/非 ACTIVE/不存在/租户不可确定）→ 新 DENY；不查缓存、不写缓存。
  if (grantDenial) {
    const decision: AuthzDecision = {
      schemaVersion: DECISION_SCHEMA_VERSION,
      effect: 'DENY',
      reasonCode: grantDenial.reasonCode,
      decisionId: `dec_${randomUUID()}`,
      policyId: grantDenial.policyId,
      policyVersion: snapshot.version,
      policyDigest: snapshot.digest,
      evaluatedAt: new Date().toISOString(),
      resourceDigest: digestContent(resourceDigestInput),
      requestHash: input.requestHash,
      ...grantFields,
      cacheKey: null,
      cacheExpiresAt: null,
      obligations: { ...OBLIGATIONS_PHASE_1 },
    };
    return { decision, filterScope: null, cache: { hit: false, key: null } };
  }

  if (cache && !listEvaluation) {
    const cached = cache.lookup({
      principal,
      input,
      policyDigest: snapshot.digest,
      policyVersion: snapshot.version,
      grant: grantKey,
    });
    if (cached) {
      // 复用策略结论，但每次请求都是独立 Decision 证据；Grant 字段始终以本次权威读取为准。
      const reused: AuthzDecision = {
        ...cached,
        decisionId: `dec_${randomUUID()}`,
        evaluatedAt: new Date().toISOString(),
        requestHash: input.requestHash,
        policyId: cached.policyId ?? null,
        ...grantFields,
        cacheKey: cached.cacheKey ?? null,
        cacheExpiresAt: cached.cacheExpiresAt ?? null,
      };
      return { decision: reused, filterScope: null, cache: { hit: true, key: reused.cacheKey } };
    }
  }

  let matched: any[] = [];
  /**
   * P1-7：RIT 身份**不得**自带 roles（claims 禁止 `roles`/`isAdmin`），否则运行侧主体
   * 永远 `NO_ROLE_ASSIGNMENT`，DB policy 无法指向节点/服务。这里把匹配面从「仅角色」
   * 扩到「角色 + runtime identity subject（如 `runtime:node:node-001`）」：
   *   - 只对带 `runtimeBinding`（即 RIT 认证通过）的主体生效，human 路径零变化；
   *   - 内置基线仍只按角色匹配（本函数不把 subjectId 注入 roles）；
   *   - 没有对应 policy 行仍默认 DENY，不引入任何隐式放行。
   *
   * B-1（docs/ops/b-1-get-sessions-pdp-issue.md）：节点 mTLS 身份（`auth.nodeId`）没有 RIT
   * `runtimeBinding`，若匹配面仍只认 runtimeBinding，DB policy 永远无法指向节点主体，
   * `mkt.session.read` 也就无法为节点显式 allow。因此 **node 主体** 即使没有 runtimeBinding
   * 也把 `subjectId`（节点 id）加入匹配面：
   *   - 仍然没有 policy 行即 DENY（不引入隐式放行；`builtinPolicyRowsFor` 对 node 返回空）；
   *   - 只放宽 node，service/human 的匹配面不变；
   *   - 显式 deny 优先、租户隔离与资源门禁不变。
   */
  const policySubjects = [...principal.roles];
  if (principal.runtimeBinding || principal.kind === 'node') {
    // node/service 的 `subjectId` 是节点/服务 id；RIT 的审计身份是 `runtime:<kind>:<id>`。
    // 两种写法都允许被 policy 直接指向（仍然没有对应行即 DENY）。
    for (const candidate of [principal.subjectId, principal.attributes?.runtimeIdentity]) {
      if (isNonEmptyString(candidate) && !policySubjects.includes(candidate)) policySubjects.push(candidate);
    }
  }
  if (policySubjects.length > 0) {
    const { rows } = await db.query(
      `SELECT id, effect, data_scope FROM policy
       WHERE subject = ANY($1)
         AND $2 LIKE replace(resource, '*', '%')
         AND (action = '*' OR action = $3)
         AND (data_scope IS NULL OR data_scope = '*' OR data_scope = $4)`,
      [policySubjects, resource, action, scope],
    );
    matched = rows;
  }
  // OBS-7：内置基线 allow 行与 DB 行同池参与匹配。它们只可能产出 allow，deny 仍只能来自
  // DB `policy`，因此「显式 deny 优先、无匹配默认拒绝」两条既有语义都不变。
  const builtinRows = builtinPolicyRowsFor(principal, { resource, action, scope });
  if (builtinRows.length > 0) matched = [...matched, ...builtinRows];

  // 显式 deny 优先（契约：SEC-ADR-01）。effect 不是 allow 的旧脏值按 deny 处理。
  const denyRows = matched.filter((row) => String(row.effect ?? '').trim().toLowerCase() !== 'allow');
  const allowRows = matched.filter((row) => String(row.effect ?? '').trim().toLowerCase() === 'allow');
  let effect: 'PERMIT' | 'DENY';
  let reasonCode: string;
  if (denyRows.length > 0) {
    effect = 'DENY';
    reasonCode = 'EXPLICIT_DENY';
  } else if (allowRows.length > 0) {
    effect = 'PERMIT';
    reasonCode = 'EXPLICIT_ALLOW';
  } else {
    effect = 'DENY';
    reasonCode = policySubjects.length > 0 ? 'NO_MATCHING_POLICY' : 'NO_ROLE_ASSIGNMENT';
  }
  const decidingRow = denyRows[0] ?? allowRows[0] ?? null;
  const policyId = policyIdOfRow(decidingRow);

  const filterScope: FilterScope | null = effect === 'PERMIT' && listEvaluation
    ? {
        tenantIds: principal.tenantIds,
        selectedTenantId,
        dataScopes: dataScopesOf(allowRows),
        resourcePattern: resource,
        action,
      }
    : null;

  const decision: AuthzDecision = {
    schemaVersion: DECISION_SCHEMA_VERSION,
    effect,
    reasonCode,
    decisionId: `dec_${randomUUID()}`,
    policyId,
    policyVersion: snapshot.version,
    policyDigest: snapshot.digest,
    evaluatedAt: new Date().toISOString(),
    resourceDigest: digestContent(resourceDigestInput),
    requestHash: input.requestHash,
    ...grantFields,
    cacheKey: null,
    cacheExpiresAt: null,
    obligations: { ...OBLIGATIONS_PHASE_1 },
  };

  // 只写缓存，不改判定：不可缓存的决定（DENY／R2/R3／列表／有义务）即使传了 cache 也保持 cacheKey=null。
  const stored = cache && !listEvaluation
    ? cache.store({
        principal,
        input,
        policyDigest: snapshot.digest,
        policyVersion: snapshot.version,
        grant: grantKey,
        decision,
      })
    : null;
  if (stored) {
    decision.cacheKey = stored.cacheKey;
    decision.cacheExpiresAt = stored.cacheExpiresAt;
  }

  return { decision, filterScope, cache: { hit: false, key: decision.cacheKey } };
}

const safeIdentifier = (value: string, fallback: string): string =>
  /^[a-z_][a-z0-9_]*$/.test(value) ? value : fallback;

/**
 * 把 filterScope 下推为 SQL 片段。无 scope（DENY）返回 `1=0`，保证默认拒绝。
 * 调用方必须把 tenant/abac 条件下推到分页与计数之前，不能在内存里先全量读取。
 */
export function pushdownFilterScope(
  scope: FilterScope | null | undefined,
  options: { tenantColumn?: string; dataScopeColumn?: string } = {},
): { where: string; params: unknown[] } {
  if (!scope || !Array.isArray(scope.tenantIds) || scope.tenantIds.length === 0) {
    return { where: '1=0', params: [] };
  }
  const tenantColumn = safeIdentifier(options.tenantColumn ?? 'tenant_id', 'tenant_id');
  const dataScopeColumn = safeIdentifier(options.dataScopeColumn ?? 'data_scope', 'data_scope');
  const params: unknown[] = [scope.tenantIds];
  let where = `${tenantColumn} = ANY($1::text[])`;
  if (scope.dataScopes !== '*') {
    if (scope.dataScopes.length === 0) return { where: '1=0', params: [] };
    params.push(scope.dataScopes);
    where += ` AND (${dataScopeColumn} IS NULL OR ${dataScopeColumn} = '*' OR ${dataScopeColumn} = ANY($${params.length}::text[]))`;
  }
  return { where, params };
}
