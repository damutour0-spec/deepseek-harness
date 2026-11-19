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
  runtimeBinding: null;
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
  policyVersion: string;
  policyDigest: string;
  evaluatedAt: string;
  resourceDigest: string;
  requestHash: string;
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
 * Decision 缓存的最小结构化接口（`decision-cache.ts` 实现）。放在 pdp 侧以避免
 * pdp ⇄ decision-cache 的运行时循环依赖；默认不启用，PEP 显式传入时才缓存。
 */
export interface DecisionCacheLike {
  lookup(input: { principal: AuthzPrincipal; input: EvaluateInput; policyDigest: string }): AuthzDecision | null;
  store(input: {
    principal: AuthzPrincipal;
    input: EvaluateInput;
    policyDigest: string;
    decision: AuthzDecision;
  }): { cacheKey: string; cacheExpiresAt: string } | null;
}

export interface EvaluateDecisionOptions {
  /** 缺省／null：一期口径，不缓存（Decision.cacheKey 恒 null）。 */
  cache?: DecisionCacheLike | null;
}

type PolicyDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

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

  const method: AuthnMethod = kind === 'node' || kind === 'service'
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
    runtimeBinding: null,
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
  const digest = digestContent(rows.map((row: any) => ({
    id: typeof row.id === 'bigint' ? String(row.id) : row.id,
    subject: row.subject,
    resource: row.resource,
    action: row.action,
    dataScope: row.data_scope ?? null,
    effect: row.effect,
  })));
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
};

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

  if (cache && !listEvaluation) {
    const cached = cache.lookup({ principal, input, policyDigest: snapshot.digest });
    if (cached) {
      // 复用策略结论，但每次请求都是独立 Decision 证据。
      const reused: AuthzDecision = {
        ...cached,
        decisionId: `dec_${randomUUID()}`,
        evaluatedAt: new Date().toISOString(),
        requestHash: input.requestHash,
        cacheKey: cached.cacheKey ?? null,
        cacheExpiresAt: cached.cacheExpiresAt ?? null,
      };
      return { decision: reused, filterScope: null, cache: { hit: true, key: reused.cacheKey } };
    }
  }

  let matched: any[] = [];
  if (principal.roles.length > 0) {
    const { rows } = await db.query(
      `SELECT id, effect, data_scope FROM policy
       WHERE subject = ANY($1)
         AND $2 LIKE replace(resource, '*', '%')
         AND (action = '*' OR action = $3)
         AND (data_scope IS NULL OR data_scope = '*' OR data_scope = $4)`,
      [principal.roles, resource, action, scope],
    );
    matched = rows;
  }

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
    reasonCode = principal.roles.length > 0 ? 'NO_MATCHING_POLICY' : 'NO_ROLE_ASSIGNMENT';
  }

  const selectedTenantId = input.selectedTenantId ?? principal.selectedTenantId;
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
    policyVersion: snapshot.version,
    policyDigest: snapshot.digest,
    evaluatedAt: new Date().toISOString(),
    resourceDigest: digestContent({
      resource,
      action,
      scope,
      selectedTenantId,
      context: input.context ?? null,
    }),
    requestHash: input.requestHash,
    cacheKey: null,
    cacheExpiresAt: null,
    obligations: { ...OBLIGATIONS_PHASE_1 },
  };

  // 只写缓存，不改判定：不可缓存的决定（DENY／R2/R3／列表／有义务）即使传了 cache 也保持 cacheKey=null。
  const stored = cache && !listEvaluation
    ? cache.store({ principal, input, policyDigest: snapshot.digest, decision })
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
