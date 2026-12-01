/**
 * G1-B：端点受众注册表（Endpoint Audience Registry）。
 *
 * 背景（评审卡 G1，决策 = 方案 B）：
 *   - 全局 `onRequest` 纯 Bearer RIT 门原先固定只接受 `aud=eaagp-gateway`；
 *   - `POST /api/v1/runtime/resolve` 路由要求 `aud=eaagp-runtime-resolve`；
 *   - 两步互斥 → 纯 Bearer（无 mTLS）永远无法使用 HTTP resolve。
 *
 * 本模块把「哪个端点要求哪个受众」变成**显式注册表**：
 *   1. `RUNTIME_AUDIENCE_REGISTRY` 是唯一事实来源：`{id, method, path, audience}`；
 *   2. 每个消费 RIT 的路由在注册时（`declareEndpointAudience`）声明自己要的受众；
 *   3. `buildGovernanceApp` 启动时调用 `assertEndpointAudienceRegistry(app)`：
 *      注册表与真实路由声明**缺失 / 多余 / 受众不一致即启动失败**；
 *   4. 全局门只按注册表选择**唯一**受众（`resolveEndpointAudience`），
 *      绝不把 `RUNTIME_IDENTITY_AUDIENCES` 整个允许集交出去（RI-03：跨受众重放仍 401）。
 *
 * 默认策略（明确选择并记录，见 docs/ops/g1-b-endpoint-audience-registry.md §4.2）：
 *   **未登记端点一律 `eaagp-gateway`（fail-closed 方向的默认，不是放宽）**。
 *   理由：修复前全局门对所有端点都要求 gateway，默认 gateway 使所有非 resolve 端点行为
 *   逐字不变；新增端点不会自动继承任何「更宽」的受众。未登记端点若将来需要别的受众，
 *   必须显式登记，否则启动期不会报错但运行期仍按 gateway 校验（错误方向是拒绝）。
 *   唯一非默认受众（resolve）必须在注册表里显式登记，并由启动断言保证它存在。
 *
 * 路径规范化（R2，防匹配漂移）：
 *   - 受众选择以 **Fastify 路由模板**（`req.routeOptions.url`，post-routing 已解码/归一）
 *     为权威键：`/api/v1/runtime/%72esolve` 会被路由器匹配到 `/api/v1/runtime/resolve`，
 *     原始 URL 逐字比较会漏判，因此不能用 `req.url` 选受众；
 *   - 未匹配到路由（404）的请求拿到默认 gateway，绝不获得 resolve 受众；
 *   - `normalizeEndpointPath` 只做**严格**规范化（去 query/fragment，拒绝尾斜杠、`//`、
 *     百分号编码、反斜杠、控制字符）；尾斜杠变体在 Fastify 默认 `ignoreTrailingSlash=false`
 *     下是 404，因此不归一到同一端点 —— 方向是 fail-closed（resolve 受众 token 被拒），
 *     不会把 resolve 受众错误地发给另一个路径；
 *   - 前缀/方法不匹配：注册表按 `METHOD + 模板` 精确键匹配，`/api/v1/runtime/resolve/x`、
 *     `GET /api/v1/runtime/resolve` 都不会命中 resolve 条目。
 *
 * 纯函数：本模块不做 IO、不读环境变量、不连库，便于单测与启动断言复用。
 */
import {
  RUNTIME_IDENTITY_AUDIENCES,
  RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
  RUNTIME_IDENTITY_RESOLVE_AUDIENCE,
  type RuntimeIdentityAudience,
} from './claims.js';

export type EndpointAudienceMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export const ENDPOINT_AUDIENCE_METHODS: readonly EndpointAudienceMethod[] = Object.freeze([
  'GET', 'POST', 'PUT', 'PATCH', 'DELETE',
]);

/** 未登记端点的默认受众（全局门修复前的既有行为，逐字保留）。 */
export const ENDPOINT_AUDIENCE_DEFAULT: RuntimeIdentityAudience = RUNTIME_IDENTITY_GATEWAY_AUDIENCE;

export interface EndpointAudienceEntry {
  /** 稳定端点 id（路由安全/审计/文档共用；同一 app 内唯一）。 */
  id: string;
  method: EndpointAudienceMethod;
  /** Fastify 路由模板（与 `req.routeOptions.url` 逐字一致；不含 query/尾斜杠/编码）。 */
  path: string;
  audience: RuntimeIdentityAudience;
  /** 声明该端点的模块（漂移诊断用，不参与判定）。 */
  module: string;
  /** 注册该路由的函数（漂移诊断用，不参与判定）。 */
  registrar: string;
}

/** 端点 → 受众注册表（G1-B 唯一事实来源）。 */
export const RUNTIME_AUDIENCE_REGISTRY: readonly EndpointAudienceEntry[] = Object.freeze([
  Object.freeze({
    id: 'runtime.resolve',
    method: 'POST' as const,
    path: '/api/v1/runtime/resolve',
    audience: RUNTIME_IDENTITY_RESOLVE_AUDIENCE,
    module: 'delivery/runtime-resolve.ts',
    registrar: 'registerRuntimeResolve',
  }),
  Object.freeze({
    id: 'gateway.mcp.check',
    method: 'POST' as const,
    path: '/gateway/mcp/check',
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'gateway.ts',
    registrar: 'registerGateway',
  }),
  Object.freeze({
    id: 'erp.mcp',
    method: 'POST' as const,
    path: '/api/v1/integrations/erp/mcp',
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'integrations/erp-mcp-http.ts',
    registrar: 'registerErpMcpRoutes',
  }),
  Object.freeze({
    id: 'qms.mcp',
    method: 'POST' as const,
    path: '/api/v1/integrations/qms/mcp',
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'integrations/qms-mcp-http.ts',
    registrar: 'registerQmsMcpRoutes',
  }),
  Object.freeze({
    id: 'fleet.node.heartbeat',
    method: 'POST' as const,
    path: '/api/v1/nodes/:id/heartbeat',
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'fleet-v1.ts',
    registrar: 'registerFleetV1',
  }),
  Object.freeze({
    id: 'fleet.runtime-instance.heartbeat',
    method: 'POST' as const,
    path: '/api/v1/runtime-instances/:id/heartbeat',
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'fleet-v1.ts',
    registrar: 'registerFleetV1',
  }),
]);

export type EndpointAudienceResolutionReason =
  /** 路由模板命中注册表（唯一正常路径）。 */
  | 'REGISTERED'
  /** 路由存在但未登记 → 默认 gateway。 */
  | 'ROUTE_NOT_REGISTERED'
  /** 没有匹配到任何路由（Fastify 将 404）→ 默认 gateway。 */
  | 'UNROUTED'
  /** URL 形态不可规范化（编码/尾斜杠/`//`/控制字符等）且无路由模板 → 默认 gateway。 */
  | 'NON_CANONICAL_PATH';

export interface EndpointAudienceResolution {
  /** 本次请求**唯一**使用的受众（绝不返回数组/允许集）。 */
  audience: RuntimeIdentityAudience;
  /** true = 路由模板命中注册表；false = 落到默认策略。 */
  matched: boolean;
  endpointId: string | null;
  /** 判定依据：命中时是路由模板；否则是诊断用的路径。 */
  path: string | null;
  reason: EndpointAudienceResolutionReason;
  /** 原始 URL 的严格规范化结果（仅诊断/审计；不参与选受众）。 */
  normalizedUrlPath: string | null;
  method: string;
}

export function endpointAudienceKey(method: string, path: string): string {
  return `${String(method ?? '').trim().toUpperCase()} ${String(path ?? '').trim()}`;
}

export function findEndpointAudience(
  method: string,
  path: string,
  registry: readonly EndpointAudienceEntry[] = RUNTIME_AUDIENCE_REGISTRY,
): EndpointAudienceEntry | undefined {
  const key = endpointAudienceKey(method, path);
  return registry.find((entry) => endpointAudienceKey(entry.method, entry.path) === key);
}

const CONTROL_OR_SPACE = /[\u0000-\u001f\u007f\s]/;

/**
 * 严格路径规范化（只用于诊断/注册表声明校验，**不**用于把变体归一到已登记端点）。
 *
 * 返回 `null` 表示「不规范化」：调用方必须落到默认 gateway，不得尝试模糊匹配。
 *   - 非字符串 / 空 / 不以 `/` 开头（含代理 absolute-form）→ null；
 *   - 去 query / fragment 后仍含 `%`（编码变体）→ null；
 *   - 含反斜杠、`//`、控制字符/空白 → null；
 *   - 非根路径尾斜杠 → null（Fastify 默认 `ignoreTrailingSlash=false`，尾斜杠是另一个 404 路径）。
 */
export function normalizeEndpointPath(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  let path = rawUrl.trim();
  if (!path) return null;
  const boundary = path.search(/[?#]/);
  if (boundary >= 0) path = path.slice(0, boundary);
  if (!path.startsWith('/')) return null;
  if (path === '/') return path;
  if (path.includes('\\')) return null;
  if (path.includes('//')) return null;
  if (path.includes('%')) return null;
  if (CONTROL_OR_SPACE.test(path)) return null;
  if (path.endsWith('/')) return null;
  return path;
}

export interface ResolveEndpointAudienceInput {
  method: string;
  /**
   * Fastify 已匹配路由的模板（`req.routeOptions?.url`）。onRequest 在路由之后执行，
   * 命中路由时一定有值；这是**权威**键。
   */
  routeTemplate?: string | null;
  /** 原始 `req.url`（含 query）；仅用于未命中路由时的诊断。 */
  url?: string | null;
  registry?: readonly EndpointAudienceEntry[];
}

/**
 * 选择本次请求的**唯一**受众。
 *
 * 安全不变量：
 *   1. 返回值永远是单个受众（不接受上界集合），跨受众 token 会在
 *      `authenticateRuntimeIdentity` 里得到 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`；
 *   2. 只有「Fastify 路由模板精确命中注册表」才会得到非默认受众；
 *      未匹配路由、方法不匹配、前缀/尾斜杠/编码变体一律默认 gateway。
 */
export function resolveEndpointAudience(input: ResolveEndpointAudienceInput): EndpointAudienceResolution {
  const method = String(input.method ?? '').trim().toUpperCase();
  const normalizedUrlPath = normalizeEndpointPath(input.url);
  const template = typeof input.routeTemplate === 'string' && input.routeTemplate.trim()
    ? input.routeTemplate.trim()
    : '';
  const registry = input.registry ?? RUNTIME_AUDIENCE_REGISTRY;
  if (template) {
    const entry = findEndpointAudience(method, template, registry);
    if (entry) {
      return {
        audience: entry.audience,
        matched: true,
        endpointId: entry.id,
        path: template,
        reason: 'REGISTERED',
        normalizedUrlPath,
        method,
      };
    }
    return {
      audience: ENDPOINT_AUDIENCE_DEFAULT,
      matched: false,
      endpointId: null,
      path: template,
      reason: 'ROUTE_NOT_REGISTERED',
      normalizedUrlPath,
      method,
    };
  }
  return {
    audience: ENDPOINT_AUDIENCE_DEFAULT,
    matched: false,
    endpointId: null,
    path: normalizedUrlPath,
    reason: normalizedUrlPath ? 'UNROUTED' : 'NON_CANONICAL_PATH',
    normalizedUrlPath,
    method,
  };
}

/* ==================== 路由声明（app-scoped，防跨测试污染） ==================== */

const DECLARATIONS = Symbol.for('eaagp.endpoint-audience.declarations.v1');

interface DeclaringApp {
  [DECLARATIONS]?: Map<string, EndpointAudienceEntry>;
}

function declarationProblem(entry: EndpointAudienceEntry): string | null {
  if (!entry || typeof entry !== 'object') return 'declaration must be an object';
  if (!entry.id || !String(entry.id).trim()) return 'declaration.id is required';
  if (!ENDPOINT_AUDIENCE_METHODS.includes(entry.method)) return `declaration.method ${String(entry.method)} is not a supported HTTP method`;
  if (!(RUNTIME_IDENTITY_AUDIENCES as readonly string[]).includes(entry.audience)) {
    return `declaration.audience ${String(entry.audience)} is not a registered RIT audience`;
  }
  return canonicalPathProblem(entry.path);
}

function canonicalPathProblem(path: unknown): string | null {
  if (typeof path !== 'string' || !path) return 'path is required';
  if (!path.startsWith('/')) return 'path must start with /';
  if (path !== '/' && path.endsWith('/')) return 'path must not end with / (Fastify routes are exact, ignoreTrailingSlash defaults to false)';
  if (path.includes('//')) return 'path must not contain //';
  if (path.includes('\\')) return 'path must not contain backslashes';
  if (path.includes('%')) return 'path must not contain percent-encoding (register the decoded Fastify template)';
  if (/[?#]/.test(path)) return 'path must not contain a query string or fragment';
  if (CONTROL_OR_SPACE.test(path)) return 'path must not contain whitespace or control characters';
  return null;
}

/**
 * 路由注册时声明自己的受众。同一 app 内以 `METHOD + 模板` 为键；同一 id 不得声明两次，
 * 同一端点不得声明两个受众（冲突直接抛错，属启动期缺陷）。
 */
export function declareEndpointAudience(app: object, declaration: EndpointAudienceEntry): void {
  if (!app || typeof app !== 'object') throw new Error('declareEndpointAudience requires the Fastify instance');
  const problem = declarationProblem(declaration);
  if (problem) throw new Error(`endpoint audience declaration ${String(declaration?.id ?? '<unknown>')} is invalid: ${problem}`);
  const target = app as DeclaringApp;
  const map = target[DECLARATIONS] ?? new Map<string, EndpointAudienceEntry>();
  target[DECLARATIONS] = map;
  const key = endpointAudienceKey(declaration.method, declaration.path);
  const existing = map.get(key);
  if (existing) {
    if (existing.id !== declaration.id || existing.audience !== declaration.audience) {
      throw new Error(
        `endpoint audience declaration conflict at ${key}: ${existing.id}/${existing.audience} vs ${declaration.id}/${declaration.audience}`,
      );
    }
    return;
  }
  for (const other of map.values()) {
    if (other.id === declaration.id) {
      throw new Error(
        `endpoint audience id ${declaration.id} declared twice: ${endpointAudienceKey(other.method, other.path)} vs ${key}`,
      );
    }
  }
  map.set(key, Object.freeze({ ...declaration }));
}

export function declaredEndpointAudiences(app: object): readonly EndpointAudienceEntry[] {
  const map = (app as DeclaringApp)?.[DECLARATIONS];
  return map ? Object.freeze([...map.values()]) : Object.freeze([]);
}

/** 仅测试用：清空某个 app 上的声明（生产装配不需要）。 */
export function resetEndpointAudienceDeclarations(app: object): void {
  delete (app as DeclaringApp)?.[DECLARATIONS];
}

export interface AssertEndpointAudienceRegistryOptions {
  /** 测试/私域部署可注入替代注册表；缺省 `RUNTIME_AUDIENCE_REGISTRY`。 */
  registry?: readonly EndpointAudienceEntry[];
}

/**
 * 启动门禁：注册表与实际路由声明必须逐条一致。
 *
 * 任一情况都抛错（`buildGovernanceApp` 因此启动失败）：
 *   - 端点声明了受众但注册表缺失（缺失 / 路径改了点没改表）；
 *   - 注册表有条目但没有路由声明（多余 / 路由删了表没删）；
 *   - 同一端点声明与注册表受众不一致；
 *   - 注册表内重复键、非法路径、受众不在允许集；
 *   - app 上不存在对应的 Fastify 路由（路由根本没注册）；
 *   - app 不提供 `hasRoute()`（无法验证路由是否注册）→ 同样启动失败（SEC C5：断言层 fail-closed）；
 *   - 注册表没有任何非默认受众（resolve 端点会静默退回 gateway 受众）。
 */
export function assertEndpointAudienceRegistry(
  app: object,
  options: AssertEndpointAudienceRegistryOptions = {},
): void {
  const registry = options.registry ?? RUNTIME_AUDIENCE_REGISTRY;
  const declared = declaredEndpointAudiences(app);
  const problems: string[] = [];

  const registryByKey = new Map<string, EndpointAudienceEntry>();
  // SEC C5 / I1：`hasRoute` 不可用时必须 fail-closed。不能因为测试替身/未来 Fastify 主版本
  // 缺少该 API 就静默跳过「路由是否真的注册」的校验（断言层 fail-open）。
  const hasRoute = (app as { hasRoute?: unknown })?.hasRoute;
  const checkRoute = typeof hasRoute === 'function'
    ? (hasRoute as (route: { method: string; url: string }) => boolean)
    : null;
  if (!checkRoute) {
    problems.push('the Fastify app does not expose hasRoute(); registered endpoints cannot be verified (fail-closed)');
  }
  for (const entry of registry) {
    const pathProblem = canonicalPathProblem(entry.path);
    if (!entry.id || !String(entry.id).trim()) problems.push('registry entry without id');
    if (!ENDPOINT_AUDIENCE_METHODS.includes(entry.method)) {
      problems.push(`registry ${entry.id}: unsupported method ${String(entry.method)}`);
    }
    if (!(RUNTIME_IDENTITY_AUDIENCES as readonly string[]).includes(entry.audience)) {
      problems.push(`registry ${entry.id}: audience ${String(entry.audience)} is not a registered RIT audience`);
    }
    if (pathProblem) problems.push(`registry ${entry.id}: path ${String(entry.path)} ${pathProblem}`);
    const key = endpointAudienceKey(entry.method, entry.path);
    if (registryByKey.has(key)) problems.push(`duplicate registry endpoint ${key}`);
    registryByKey.set(key, entry);
    if (checkRoute && !checkRoute.call(app, { method: entry.method, url: entry.path })) {
      problems.push(`registry endpoint ${entry.id} (${key}) has no registered Fastify route`);
    }
  }

  const declaredByKey = new Map<string, EndpointAudienceEntry>();
  for (const entry of declared) {
    const key = endpointAudienceKey(entry.method, entry.path);
    declaredByKey.set(key, entry);
    const registered = registryByKey.get(key);
    if (!registered) {
      problems.push(`route ${key} declares audience ${entry.audience} but the endpoint is missing from the audience registry`);
      continue;
    }
    if (registered.audience !== entry.audience) {
      problems.push(`route ${key} declares audience ${entry.audience} but the registry says ${registered.audience}`);
    }
    if (registered.id !== entry.id) {
      problems.push(`route ${key} declares id ${entry.id} but the registry says ${registered.id}`);
    }
  }

  for (const entry of registry) {
    const key = endpointAudienceKey(entry.method, entry.path);
    if (!declaredByKey.has(key)) {
      problems.push(`registry endpoint ${entry.id} (${key}) has no route declaration (missing/stale registry entry)`);
    }
  }

  if (!registry.some((entry) => entry.audience !== ENDPOINT_AUDIENCE_DEFAULT)) {
    problems.push('the audience registry has no non-default endpoint; runtime resolve would silently fall back to the gateway audience');
  }

  if (problems.length) {
    throw new Error(`endpoint audience registry is not consistent with registered routes: ${problems.join('; ')}`);
  }
}
