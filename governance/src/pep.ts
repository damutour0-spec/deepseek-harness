/**
 * EAAGP-003 S2：路由级 PEP（Policy Enforcement Point）——把 `route-security.ts` 的 registry
 * 接到 `pdp.ts` 的 Principal／Decision。
 *
 * 设计依据：`.tasks/review/EAAGP-003/implementation-slices.md` §4 S2
 * （路由 security、Action 注册、版本化 PDP、deny／env／context／obligations、Decision 缓存与审计）
 * 与 `architecture-design-package.md` §4.2／§4.3、§6.3（shadow → enforce）。
 *
 * 当前阶段（S2）：
 *   1. registry 中每个带 canonical `action` 的敏感路由都可被本 PEP 求值：Principal 只取
 *      `req.auth`（`buildPrincipal`），资源由 registry 的 `resourceResolver` 解析，Decision 由
 *      `evaluateDecision` 产出；
 *   2. 默认 `shadow`：同时计算旧调用者策略（`checkRouteCaller`）与新 PDP Decision，**只记录**
 *      allow／deny 差异到 `authorization_decisions.environment`，不以 shadow PERMIT 放行；
 *   3. `enforce`（全局或按路由白名单）：PDP DENY → 403 拒绝（写拒绝审计）；PERMIT → 继续执行
 *      既有 handler 守卫（本阶段保留 legacy 守卫作为第二道 fail-closed，移除属 S7 旧写禁用）；
 *      Decision 落库失败 → 503 fail-closed；
 *   4. `AUTH_DISABLED=true` 只跳过调用者／PDP（dev 身份由 index.ts 注入，production-config 禁止生产启用），
 *      与 `route-security.ts` 的既有口径一致。
 *
 * 缓存：一期 Decision.cacheKey／cacheExpiresAt 仍为 null（pdp.ts 边界）；本模块不新增跨请求缓存，
 * 避免撤权后读到旧 Decision（H-SEC-06 未拍板前不做缓存）。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { canonicalRequestHash } from './canonical-request.js';
import { actionEntry } from './action-registry.js';
import { routeDecisionCacheForMode } from './decision-cache.js';
import { buildPrincipal, evaluateDecision, type AuthzDecision, type AuthzPrincipal, type DecisionCacheLike } from './pdp.js';
import {
  ROUTE_RESOURCE_RESOLVERS, ROUTE_SECURITY_REGISTRY, checkRouteCaller, denyRoute, findRouteSecurity,
  resolveRouteResource, routeSecurityKey, type RouteGuardOptions, type RouteSecurityDb,
  type RouteSecurityDenial, type RouteSecurityEntry,
} from './route-security.js';

export const PEP_MODE_ENV = 'AUTHZ_PEP_MODE';
export const PEP_ENFORCE_ROUTES_ENV = 'AUTHZ_PEP_ENFORCE_ROUTES';
export const PEP_SHADOW_ROUTES_ENV = 'AUTHZ_PEP_SHADOW_ROUTES';
export const AUTHZ_PEP_SHADOW_DIFF_EVENT = 'pep_shadow_diff';
export const AUTHORIZATION_UNAVAILABLE_CODE = 'AUTHORIZATION_UNAVAILABLE';

export type PepMode = 'off' | 'shadow' | 'enforce';
export type EffectivePepMode = Exclude<PepMode, 'off'>;
export type PepDiff = 'MATCH' | 'PDP_STRICTER' | 'PDP_LOOSER' | 'UNKNOWN';

export interface RoutePepResult {
  routeId: string;
  action: string;
  mode: EffectivePepMode;
  enforced: boolean;
  resource: string | null;
  principal: AuthzPrincipal | null;
  decision: AuthzDecision | null;
  legacy: { allowed: boolean; code: string | null; status: number | null };
  diff: PepDiff;
  /** D-03／H-SEC-06：本次 Decision 是否复用缓存（仅 R0/R1 普通只读 PERMIT 可命中）。 */
  cacheHit: boolean;
  failure: { code: string; message: string } | null;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** 路由白名单（逗号分隔 route id）；为空表示沿用全局模式。 */
function routeIdList(env: string | undefined): Set<string> {
  return new Set(
    String(env ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

/** 全局 PEP 模式；非法值回退 shadow（fail-safe：拼写错误不能静默关闭 PEP 记录）。 */
export function pepMode(): PepMode {
  const raw = String(process.env[PEP_MODE_ENV] ?? 'shadow').trim().toLowerCase();
  return raw === 'off' || raw === 'enforce' || raw === 'shadow' ? raw : 'shadow';
}

/** 单路由模式：SHADOW 白名单优先；ENFORCE 白名单非空时只对白名单 enforce（逐域 rollout）。 */
export function pepModeForRoute(routeId: string): PepMode {
  const global = pepMode();
  if (global === 'off') return 'off';
  if (routeIdList(process.env[PEP_SHADOW_ROUTES_ENV]).has(routeId)) return 'shadow';
  const enforceRoutes = routeIdList(process.env[PEP_ENFORCE_ROUTES_ENV]);
  if (enforceRoutes.size > 0) return enforceRoutes.has(routeId) ? 'enforce' : 'shadow';
  return global;
}

export function routeTemplateOf(req: FastifyRequest): string | null {
  const template = (req as any).routeOptions?.url ?? (req as any).routerPath;
  return isNonEmptyString(template) && template.startsWith('/') ? template : null;
}

function requestedTenantOf(req: FastifyRequest, entry: RouteSecurityEntry): string | null {
  // 只对 caller-scope（列表/自身）把 tenant 选择器交给 Principal；resource-scope 的 tenantId
  // 是目标对象，不是调用者选择，不能用来改写 Principal.selectedTenantId。
  if (entry.security.tenantScope !== 'caller') return null;
  const query = (req.query ?? {}) as Record<string, unknown>;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const raw = query.tenantId ?? query.tenant ?? (req.method === 'GET' ? undefined : body.tenantId ?? body.tenant);
  return isNonEmptyString(raw) ? raw.trim() : null;
}

function legacyOptionsOf(req: FastifyRequest): RouteGuardOptions {
  const params = (req.params ?? {}) as Record<string, unknown>;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const targetUserId = isNonEmptyString(params.userId) ? params.userId.trim()
    : isNonEmptyString(params.user) ? params.user.trim()
      : isNonEmptyString(body.userId) ? body.userId.trim()
        : undefined;
  const targetTenantId = isNonEmptyString(params.tenantId) ? params.tenantId.trim()
    : isNonEmptyString(body.tenantId) ? body.tenantId.trim()
      : undefined;
  return { targetUserId, targetTenantId };
}

/** hash 只覆盖服务端业务输入；身份、Idempotency-Key 与自报 actor 不进入。 */
function sanitizedRequestInput(req: FastifyRequest): { query: Record<string, unknown>; body: unknown } {
  const query = { ...((req.query as Record<string, unknown>) ?? {}) };
  for (const key of ['tenantId', 'tenant', 'user', 'actor', 'principal', 'subject', 'requester', 'approver']) delete query[key];
  const rawBody = (req as any).body;
  let body: unknown = rawBody ?? null;
  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    const copy: Record<string, unknown> = { ...(rawBody as Record<string, unknown>) };
    for (const key of ['idempotencyKey', 'idempotency_key', 'principal', 'actor', 'user', 'subject', 'requester', 'approver']) delete copy[key];
    body = copy;
  }
  return { query, body };
}

function diffOf(pdpAllowed: boolean | null, legacyAllowed: boolean): PepDiff {
  if (pdpAllowed === null) return 'UNKNOWN';
  if (pdpAllowed === legacyAllowed) return 'MATCH';
  return pdpAllowed ? 'PDP_LOOSER' : 'PDP_STRICTER';
}

/**
 * 计算一次路由 PEP 结果（不发送响应、不写库）。任何 PDP 存储失败都收敛为 failure，
 * 由调用方按模式决定是否 503（enforce fail-closed）。
 */
export async function evaluateRoutePep(
  db: RouteSecurityDb,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  options: {
    mode?: EffectivePepMode;
    resource?: string;
    cache?: DecisionCacheLike | null;
    /**
     * GAPC-P0-05：本路由调用的权威 Grant id（由调用方从服务端会话/RIT 派生）。提供时 PDP 每次
     * 读取 `market_grant` 权威行并把 grant_id + 当前 revocation_epoch 写入 Decision。
     */
    grantId?: string | null;
  } = {},
): Promise<RoutePepResult> {
  const action = String(entry.security.action ?? '');
  const mode: EffectivePepMode = options.mode ?? (pepModeForRoute(entry.id) === 'enforce' ? 'enforce' : 'shadow');
  const legacyDenial: RouteSecurityDenial | null = checkRouteCaller(entry.security, (req as any).auth, legacyOptionsOf(req));
  const legacy = {
    allowed: legacyDenial === null,
    code: legacyDenial?.code ?? null,
    status: legacyDenial?.status ?? null,
  };
  const resource = options.resource ?? resolveRouteResource(entry, req);
  const principal = buildPrincipal((req as any).auth, { requestedTenantId: requestedTenantOf(req, entry) });
  const base: Omit<RoutePepResult, 'decision' | 'diff' | 'failure' | 'enforced' | 'cacheHit'> = {
    routeId: entry.id, action, mode, resource, principal, legacy,
  };

  if (!principal) {
    return { ...base, enforced: mode === 'enforce', decision: null, diff: 'UNKNOWN', cacheHit: false, failure: { code: 'AUTHENTICATION_REQUIRED', message: 'an authenticated principal is required' } };
  }
  if (!resource) {
    return { ...base, enforced: mode === 'enforce', decision: null, diff: 'UNKNOWN', cacheHit: false, failure: { code: 'RESOURCE_UNRESOLVED', message: 'the route resource cannot be resolved for authorization' } };
  }

  const template = routeTemplateOf(req) ?? entry.path;
  const { query, body } = sanitizedRequestInput(req);
  const requestHash = canonicalRequestHash({
    method: req.method,
    routeTemplate: template,
    pathParameters: (req.params as Record<string, unknown>) ?? {},
    query,
    body,
  });
  try {
    const cache = options.cache !== undefined ? options.cache : routeDecisionCacheForMode();
    const evaluated = await evaluateDecision(db, principal, {
      action,
      resource,
      requestHash,
      selectedTenantId: principal.selectedTenantId,
      grantId: options.grantId ?? null,
    }, { cache });
    return {
      ...base,
      enforced: mode === 'enforce',
      decision: evaluated.decision,
      diff: diffOf(evaluated.decision.effect === 'PERMIT', legacy.allowed),
      cacheHit: evaluated.cache?.hit === true,
      failure: null,
    };
  } catch (error: any) {
    return {
      ...base,
      enforced: mode === 'enforce',
      decision: null,
      diff: 'UNKNOWN',
      cacheHit: false,
      failure: { code: AUTHORIZATION_UNAVAILABLE_CODE, message: 'authorization policy storage is unavailable; decision not issued' },
    };
  }
}

const AUTHORIZATION_DECISION_INSERT = `INSERT INTO authorization_decisions
  (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
   tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,$15,$16)`;

/**
 * 持久化 Decision 证据（shadow 与 enforce 都写，便于逐路由对比）。
 * `environment` 存 PEP 运行信息：mode／routeId／旧调用者结果／差异；不覆盖真实 reasonCode。
 *
 * P1-7（契约 §5）：`environment.runtimeActor` 记录审计 actor 六字段 + `requestId`。
 *   - 运行侧请求（RIT 认证）由调用点把 `req.runtimeIdentity.runtimeActor` 挂到请求上；
 *   - 纯 human 控制台路由没有 runtime identity，此时 runtimeActor 为 null（不是缺字段，
 *     而是该决策本来就不属于运行侧）。
 */
export async function recordRouteDecision(db: RouteSecurityDb, req: FastifyRequest, result: RoutePepResult): Promise<void> {
  const decision = result.decision;
  if (!decision) return;
  const attached = (req as any).runtimeIdentity?.runtimeActor ?? null;
  const runtimeActor = attached ?? runtimeActorOfPrincipal(result.principal);
  const environment = {
    pepMode: result.mode,
    routeId: result.routeId,
    enforced: result.enforced,
    legacy: result.legacy,
    diff: result.diff,
    cacheHit: result.cacheHit,
    cacheKey: decision.cacheKey,
    requestId: routeRequestIdSafe(req),
    runtimeActor,
    // GAPC-P0-05：Decision 证据的可查询 Grant / Policy 路径（无 Grant 上下文时为 null）。
    grantId: decision.grantId ?? null,
    revocationEpoch: decision.revocationEpoch ?? null,
    grantStatus: decision.grantStatus ?? null,
    grantRevision: decision.grantRevision ?? null,
    policyId: decision.policyId ?? null,
  };
  await db.query(AUTHORIZATION_DECISION_INSERT, [
    decision.decisionId,
    result.principal?.subjectId ?? '',
    result.resource,
    result.action,
    JSON.stringify(environment),
    decision.policyVersion,
    decision.effect,
    decision.reasonCode,
    result.principal?.selectedTenantId ?? null,
    result.principal?.kind ?? 'human',
    routeRequestIdSafe(req),
    decision.policyDigest,
    decision.requestHash,
    decision.resourceDigest,
    null,
    JSON.stringify(decision.obligations),
  ]);
}

function routeRequestIdSafe(req: FastifyRequest): string {
  const id = (req as any).id;
  return typeof id === 'string' && id ? id : 'route-pep';
}

/**
 * 从 PDP Principal 投影审计 actor（六字段）。只有带 `runtimeBinding` 的 node/service 才有
 * 运行时身份；human 控制台决策返回 null（运行侧审计不适用）。
 */
function runtimeActorOfPrincipal(principal: AuthzPrincipal | null): {
  runtimeIdentity: string;
  tenantId: string;
  sessionId: string | null;
  taskId: string | null;
  grantId: string | null;
  delegatedBy: string | null;
} | null {
  if (!principal || !principal.runtimeBinding) return null;
  const identity = typeof principal.attributes?.runtimeIdentity === 'string'
    ? principal.attributes.runtimeIdentity
    : `${principal.kind}:${principal.subjectId}`;
  return {
    runtimeIdentity: identity,
    tenantId: principal.selectedTenantId ?? principal.tenantIds[0] ?? '',
    sessionId: principal.runtimeBinding.sessionId,
    taskId: null,
    grantId: null,
    delegatedBy: null,
  };
}

/** 把 PEP 失败／DENY 投影为统一拒绝（沿用 route-security 的错误码与拒绝审计）。 */
export function denialFromPep(result: RoutePepResult): RouteSecurityDenial {
  if (result.failure?.code === 'AUTHENTICATION_REQUIRED') {
    return { status: 401, code: 'AUTHENTICATION_REQUIRED', message: result.failure.message };
  }
  if (result.failure?.code === AUTHORIZATION_UNAVAILABLE_CODE) {
    return { status: 503, code: AUTHORIZATION_UNAVAILABLE_CODE, message: result.failure.message };
  }
  if (result.failure) {
    return { status: 403, code: 'ACTION_DENIED', message: result.failure.message };
  }
  const reason = result.decision?.reasonCode ?? 'PDP_DENY';
  return { status: 403, code: 'ACTION_DENIED', message: `the policy decision point denied this request (${reason})` };
}

/**
 * 启动门禁（architecture-design-package.md §4.2）：敏感路由漏配 security／Action 未注册／
 * Resolver 不存在时直接启动失败。生产漏配 security 的默认拒绝由 `registerRoutePep` 的
 * 「无 action 不入 PEP」+ 本门禁共同保证。
 */
export function assertRouteSecurityRegistry(registry: readonly RouteSecurityEntry[] = ROUTE_SECURITY_REGISTRY): void {
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();
  const problems: string[] = [];
  for (const entry of registry) {
    if (!entry.id || !entry.path) problems.push('registry entry without id/path');
    if (seenIds.has(entry.id)) problems.push(`duplicate route id ${entry.id}`);
    if (seenPaths.has(routeSecurityKey(entry.method, entry.path))) problems.push(`duplicate route ${routeSecurityKey(entry.method, entry.path)}`);
    seenIds.add(entry.id);
    seenPaths.add(routeSecurityKey(entry.method, entry.path));
    const action = entry.security.action;
    if (!action) continue;
    const resolved = actionEntry(action);
    if (!resolved) problems.push(`${entry.id} references unregistered action ${action}`);
    else if (resolved.status === 'deprecated') problems.push(`${entry.id} references deprecated action ${action}`);
    if (!entry.security.resourceResolver) problems.push(`${entry.id} declares action ${action} without a resourceResolver`);
    else if (!ROUTE_RESOURCE_RESOLVERS[entry.security.resourceResolver]) problems.push(`${entry.id} has unknown resourceResolver ${entry.security.resourceResolver}`);
  }
  if (problems.length) throw new Error(`route security registry is not enforceable: ${problems.join('; ')}`);
}

/**
 * 全局路由 PEP：`index.ts` 在模块挂载后注册一次。识别路由模板 → registry entry → PDP。
 * 只处理带 canonical Action 的敏感路由；`/authz/check`（无 action）由 policy.ts 自身 PEP 处理。
 */
export function registerRoutePep(
  app: FastifyInstance,
  pool: RouteSecurityDb,
  options: {
    mode?: () => PepMode;
    /**
     * GAPC-P0-05：按请求派生本次路由调用的权威 Grant id（服务端会话/RIT 派生；不得取请求体自报）。
     * 缺省/返回 null → 既有非 Grant 路由行为不变。
     */
    grantIdOf?: (req: FastifyRequest, entry: RouteSecurityEntry) => string | null | Promise<string | null>;
  } = {},
): void {
  const modeOf = options.mode ?? pepMode;

  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    if (process.env.AUTH_DISABLED === 'true') return;
    const template = routeTemplateOf(req);
    if (!template) return;
    const entry = findRouteSecurity(req.method, template);
    if (!entry || !entry.security.action) return;
    const global = modeOf();
    if (global === 'off') return;
    const perRoute = pepModeForRoute(entry.id);
    if (perRoute === 'off') return;

    let result: RoutePepResult;
    try {
      const grantId = options.grantIdOf ? await options.grantIdOf(req, entry) : null;
      result = await evaluateRoutePep(pool, entry, req, { mode: perRoute, grantId });
    } catch {
      // evaluateRoutePep 已把 PDP 失败收敛为 failure；这里只兜底非预期错误。
      result = {
        routeId: entry.id, action: entry.security.action, mode: perRoute, enforced: perRoute === 'enforce',
        resource: null, principal: null, decision: null,
        legacy: { allowed: false, code: null, status: null }, diff: 'UNKNOWN', cacheHit: false,
        failure: { code: AUTHORIZATION_UNAVAILABLE_CODE, message: 'route PEP failed before issuing a decision' },
      };
    }
    (req as any).routePep = result;

    if (perRoute === 'enforce') {
      if (result.failure || result.decision?.effect !== 'PERMIT') {
        // GAPC-P0-05：Grant 绑定的 DENY 留下可查询的 Decision 证据（含 grant_id/epoch/Policy ID）。
        // M4-B2（A/C 2026-12-25）：非 Grant 的 enforce DENY 在 PDP 已给出 Decision 时同样落库；
        // environment 仍由 recordRouteDecision 统一生成（grant 字段为 null）。
        // failure／无 Decision 路径不写 authorization_decisions（只走 denyRoute 的 authz_log best-effort）。
        // M4-04（PR #174 观察 2）：防御性要求 `!result.failure && result.decision`，即使未来引入
        // failure 与 decision 共存也不误落 Decision 行。
        if (!result.failure && result.decision) {
          try {
            await recordRouteDecision(pool, req, result);
          } catch (error: any) {
            // M4-04（PR #174 观察 1）：Decision 审计写失败时 fail-closed 返回 503 并早于 denyRoute
            // 退出（不写 authz_log），在结构化错误日志中补充 decisionId/effect/reasonCode 供排障。
            (req as any).log?.error?.({
              err: error?.message ?? String(error),
              requestId: routeRequestIdSafe(req),
              routeId: entry.id,
              decisionId: result.decision.decisionId,
              effect: result.decision.effect,
              reasonCode: result.decision.reasonCode,
            }, 'route PEP denial decision audit failed; request failed closed');
            return reply.code(503).send({
              error: {
                code: AUTHORIZATION_UNAVAILABLE_CODE,
                message: 'authorization decision audit storage is unavailable; request was not executed',
                requestId: routeRequestIdSafe(req),
              },
            });
          }
        }
        const denial = denialFromPep(result);
        await denyRoute(pool, entry, req, reply, denial, {
          dataScope: {
            pepMode: result.mode,
            routeId: result.routeId,
            reasonCode: result.decision?.reasonCode ?? result.failure?.code ?? null,
            diff: result.diff,
            policyId: result.decision?.policyId ?? null,
            decisionId: result.decision?.decisionId ?? null,
            grantId: result.decision?.grantId ?? null,
            revocationEpoch: result.decision?.revocationEpoch ?? null,
          },
        });
        return reply;
      }
      try {
        await recordRouteDecision(pool, req, result);
      } catch (error: any) {
        (req as any).log?.error?.({ err: error?.message ?? String(error), requestId: routeRequestIdSafe(req), routeId: entry.id }, 'route PEP decision audit failed; request failed closed');
        return reply.code(503).send({
          error: {
            code: AUTHORIZATION_UNAVAILABLE_CODE,
            message: 'authorization decision audit storage is unavailable; request was not executed',
            requestId: routeRequestIdSafe(req),
          },
        });
      }
      return;
    }

    // shadow：旧守卫继续决定准入；PDP 只记录，不以 shadow PERMIT 放行。
    try {
      await recordRouteDecision(pool, req, result);
    } catch (error: any) {
      (req as any).log?.warn?.({ err: error?.message ?? String(error), requestId: routeRequestIdSafe(req), routeId: entry.id }, 'route PEP shadow decision audit failed');
    }
    if (result.diff !== 'MATCH') {
      (req as any).log?.info?.({
        event: AUTHZ_PEP_SHADOW_DIFF_EVENT,
        routeId: result.routeId,
        action: result.action,
        diff: result.diff,
        legacy: result.legacy,
        pdp: result.decision ? { effect: result.decision.effect, reasonCode: result.decision.reasonCode } : null,
        failure: result.failure,
      }, 'route PEP shadow decision differs from the legacy caller policy (not enforced)');
    }
  });
}
