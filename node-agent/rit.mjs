// P1-19：节点 Runtime Identity Token（RIT）客户端。
//
// 背景（P1-7 已实现治理侧，契约 docs/contracts/phase2-p1-runtime-identity-audit.md）：
//   - `POST /api/v1/runtime/identity/token` 接受**已 enrolled 节点 mTLS**（治理面
//     `index.ts` 的全局 onRequest 用证书指纹映射 `req.auth.nodeId`，`routes.ts` 的
//     `resolveIssuer` 据此限定节点只能为自己签发）；
//   - 节点 RIT：`kind=node`、`nodeId=self`、`resourceId=DSH 资源`、`scope ⊆ 已登记 scope`、
//     TTL 1..3600s；签发写 `runtime_audit_event`，审计失败不返回 token（fail-closed）；
//   - 消费侧（ERP/QMS MCP 工具门、`/gateway/mcp/check`、心跳）在
//     `RUNTIME_IDENTITY_LEGACY_JWT=deny` 下只接受 RIT，human/admin JWT 一律 401
//     `RUNTIME_LEGACY_JWT_FORBIDDEN`。
//
// 本模块只做「取 token / 缓存 / 到期前刷新 / 失败退避 / scope 白名单过滤」：
//   - 令牌**只存在内存**（并在需要时进入 DSH 子进程 env），绝不落盘、绝不写日志；
//   - 刷新失败 fail-closed：不续用过期 token、不降级为 legacy JWT（除非显式
//     `RIT_LEGACY_FALLBACK=true`，默认关闭）；
//   - 对外只暴露安全摘要（`describeRitState`），token 仅通过 `token` 字段交还调用方。
//
// 纯函数 + 可注入 `fetchToken`/`now`，便于单测；生产接线见 node-agent.mjs / resident.mjs。
export const RUNTIME_IDENTITY_ENABLED_ENV = 'RUNTIME_IDENTITY_ENABLED';
export const RIT_SCOPES_ENV = 'RIT_SCOPES';
export const RIT_RESOURCE_ID_ENV = 'RIT_RESOURCE_ID';
export const RIT_TTL_SECONDS_ENV = 'RIT_TTL_SECONDS';
export const RIT_REFRESH_BEFORE_SECONDS_ENV = 'RIT_REFRESH_BEFORE_SECONDS';
export const RIT_REFRESH_CHECK_MS_ENV = 'RIT_REFRESH_CHECK_MS';
export const RIT_FAILURE_BACKOFF_MS_ENV = 'RIT_FAILURE_BACKOFF_MS';
export const RIT_FAILURE_BACKOFF_MAX_MS_ENV = 'RIT_FAILURE_BACKOFF_MAX_MS';
export const RIT_SPAWN_MIN_REMAINING_SECONDS_ENV = 'RIT_SPAWN_MIN_REMAINING_SECONDS';
export const RIT_LEGACY_FALLBACK_ENV = 'RIT_LEGACY_FALLBACK';
export const RIT_AUDIENCE_ENV = 'RIT_AUDIENCE';

/** 治理签发端点（相对 `CONTROL_PLANE`，其本身已含 `/api/v1`）。 */
export const RUNTIME_IDENTITY_TOKEN_PATH = '/runtime/identity/token';
export const RIT_DEFAULT_AUDIENCE = 'eaagp-gateway';
export const RIT_MAX_TTL_SECONDS = 3600;
export const RIT_DEFAULT_TTL_SECONDS = 300;
export const RIT_DEFAULT_REFRESH_BEFORE_SECONDS = 60;
export const RIT_DEFAULT_REFRESH_CHECK_MS = 30_000;
export const RIT_DEFAULT_FAILURE_BACKOFF_MS = 5_000;
export const RIT_DEFAULT_FAILURE_BACKOFF_MAX_MS = 60_000;
export const RIT_DEFAULT_SPAWN_MIN_REMAINING_SECONDS = 120;

/**
 * P1 允许的 RIT scope（与 `governance/src/runtime-identity/claims.ts` 的
 * `RUNTIME_IDENTITY_SCOPES` 保持一致；节点包不依赖治理面代码，故此处重复声明并在单测锁定）。
 */
export const RIT_ALLOWED_SCOPES = Object.freeze([
  'erp.tool.invoke',
  'qms.tool.invoke',
  'knowledge.retrieve',
  'context.resolve',
  'mkt.session.read',
  'session.manifest.read',
]);

/** 未启用任何 MCP 集成时的最小低权 scope（心跳/会话读取类；签发要求 scope 非空）。 */
export const RIT_FALLBACK_SCOPES = Object.freeze(['mkt.session.read']);

/**
 * DSH 子进程 token env（与 erp-mcp.mjs / qms-mcp.mjs / gateway-token.mjs 的常量一致）。
 * RIT 在 spawn 时注入，子进程内不再刷新（已知边界，见 README / runbook）。
 */
export const RIT_TOKEN_ENV_TARGETS = Object.freeze([
  'ERP_MCP_TOKEN',
  'QMS_MCP_TOKEN',
  'DSH_MCP_GATEWAY_TOKEN',
]);

/** compact JWS（三段）形状：缓存前做基本校验，避免把错误响应当 token 使用。 */
const RIT_TOKEN_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const TRUTHY = new Set(['1', 'true', 'on', 'yes']);
const isTruthy = (value) => TRUTHY.has(String(value ?? '').trim().toLowerCase());

export const isRuntimeIdentityEnabled = (env = process.env) => isTruthy(env?.[RUNTIME_IDENTITY_ENABLED_ENV]);

/** legacy JWT/file 回退：默认关闭，只有显式 `RIT_LEGACY_FALLBACK=true` 才允许。 */
export const isRitLegacyFallbackEnabled = (env = process.env) => isTruthy(env?.[RIT_LEGACY_FALLBACK_ENV]);

const toInteger = (value, fallback) => {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : fallback;
};

/**
 * scope 规范化：接受数组或逗号/空白分隔字符串；去重、去空，并过滤到 P1 允许集。
 * 未知/非法 scope 不进入请求（避免治理面 403），由调用方以 warning 记录。
 *
 * @param {string[]|string} input
 * @returns {{scopes: string[], rejected: string[]}}
 */
export function normalizeRitScopes(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[\s,]+/);
  const scopes = [];
  const rejected = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const value = item.trim();
    if (!value) continue;
    if (!RIT_ALLOWED_SCOPES.includes(value)) {
      if (!rejected.includes(value)) rejected.push(value);
      continue;
    }
    if (!scopes.includes(value)) scopes.push(value);
  }
  return { scopes, rejected };
}

/**
 * 默认最小 scope 集：按启用的集成派生（ERP → erp.tool.invoke，QMS → qms.tool.invoke）；
 * 都不启用时取低权 `mkt.session.read`（心跳/会话类机器身份的最小可签发集）。
 * 环境变量名与 erp-mcp.mjs / qms-mcp.mjs 一致（单测交叉锁定）。
 */
export function defaultRitScopes(env = process.env) {
  const scopes = [];
  if (isTruthy(env?.ERP_MCP_ENABLED)) scopes.push('erp.tool.invoke');
  if (isTruthy(env?.QMS_MCP_ENABLED)) scopes.push('qms.tool.invoke');
  if (scopes.length === 0) scopes.push(...RIT_FALLBACK_SCOPES);
  return scopes;
}

/**
 * 解析节点 RIT 配置。所有数值参数都有显式上限/下限；非法值进入 `errors`（fail-closed，
 * provider 不会发起签发请求），可忽略项进入 `warnings`（如未知 scope）。
 *
 * @returns {{
 *   enabled: boolean, nodeId: string, resourceId: string, audience: string,
 *   scopes: string[], rejectedScopes: string[], errors: string[], warnings: string[],
 *   ttlSeconds: number, refreshBeforeSeconds: number, checkIntervalMs: number,
 *   failureBackoffMs: number, failureBackoffMaxMs: number, spawnMinRemainingSeconds: number,
 *   legacyFallback: boolean
 * }}
 */
export function resolveRitConfig(env = process.env, options = {}) {
  const enabled = isRuntimeIdentityEnabled(env);
  const errors = [];
  const warnings = [];

  const nodeId = String(options.nodeId ?? env.NODE_ID ?? '').trim();
  // resourceId 绑定 DSH 资源：优先专用 RIT_RESOURCE_ID，其次既有 SESSION_RESOURCE_ID。
  const resourceId = String(options.resourceId ?? env[RIT_RESOURCE_ID_ENV] ?? env.SESSION_RESOURCE_ID ?? '').trim();
  const audience = String(env[RIT_AUDIENCE_ENV] ?? RIT_DEFAULT_AUDIENCE).trim() || RIT_DEFAULT_AUDIENCE;

  const rawScopes = env[RIT_SCOPES_ENV];
  let scopes;
  let rejectedScopes = [];
  if (rawScopes === undefined || String(rawScopes).trim() === '') {
    scopes = defaultRitScopes(env);
  } else {
    ({ scopes, rejected: rejectedScopes } = normalizeRitScopes(rawScopes));
  }
  if (rejectedScopes.length > 0) {
    warnings.push(`ignored unsupported RIT scope(s): ${rejectedScopes.join(', ')}（只允许 ${RIT_ALLOWED_SCOPES.join(', ')})`);
  }

  const rawTtl = toInteger(env[RIT_TTL_SECONDS_ENV], RIT_DEFAULT_TTL_SECONDS);
  let ttlSeconds = rawTtl;
  if (rawTtl <= 0 || rawTtl > RIT_MAX_TTL_SECONDS) {
    errors.push(`RIT_TTL_SECONDS must be an integer between 1 and ${RIT_MAX_TTL_SECONDS} (received ${String(env[RIT_TTL_SECONDS_ENV])})`);
    ttlSeconds = RIT_DEFAULT_TTL_SECONDS;
  }

  let refreshBeforeSeconds = toInteger(env[RIT_REFRESH_BEFORE_SECONDS_ENV], RIT_DEFAULT_REFRESH_BEFORE_SECONDS);
  if (refreshBeforeSeconds < 0) {
    errors.push('RIT_REFRESH_BEFORE_SECONDS must be >= 0');
    refreshBeforeSeconds = RIT_DEFAULT_REFRESH_BEFORE_SECONDS;
  }
  if (refreshBeforeSeconds >= ttlSeconds) {
    warnings.push(`RIT_REFRESH_BEFORE_SECONDS (${refreshBeforeSeconds}) >= RIT_TTL_SECONDS (${ttlSeconds}); clamped to ${Math.max(0, ttlSeconds - 1)}`);
    refreshBeforeSeconds = Math.max(0, ttlSeconds - 1);
  }

  const checkIntervalMs = Math.max(1000, toInteger(env[RIT_REFRESH_CHECK_MS_ENV], RIT_DEFAULT_REFRESH_CHECK_MS));
  const failureBackoffMs = Math.max(1, toInteger(env[RIT_FAILURE_BACKOFF_MS_ENV], RIT_DEFAULT_FAILURE_BACKOFF_MS));
  const failureBackoffMaxMs = Math.max(failureBackoffMs, toInteger(env[RIT_FAILURE_BACKOFF_MAX_MS_ENV], RIT_DEFAULT_FAILURE_BACKOFF_MAX_MS));
  const spawnMinRemainingSeconds = Math.max(0, toInteger(env[RIT_SPAWN_MIN_REMAINING_SECONDS_ENV], RIT_DEFAULT_SPAWN_MIN_REMAINING_SECONDS));

  if (enabled) {
    if (!nodeId) errors.push('RIT nodeId is required: set NODE_ID on the node agent');
    if (!resourceId) {
      errors.push('RIT resourceId is required: set SESSION_RESOURCE_ID (DSH resource) or RIT_RESOURCE_ID');
    }
    if (scopes.length === 0) {
      errors.push('RIT scope set is empty: set RIT_SCOPES to a non-empty subset of ' + RIT_ALLOWED_SCOPES.join(', '));
    }
  }

  return {
    enabled,
    nodeId,
    resourceId,
    audience,
    scopes,
    rejectedScopes,
    errors,
    warnings,
    ttlSeconds,
    refreshBeforeSeconds,
    checkIntervalMs,
    failureBackoffMs,
    failureBackoffMaxMs,
    spawnMinRemainingSeconds,
    legacyFallback: isRitLegacyFallbackEnabled(env),
  };
}

/**
 * 构造只含 `code (HTTP status)` 的失败原因；任何形似 compact JWS 的片段都会被抹除，
 * 保证错误/日志里**绝不出现 token**（即使上游错误消息不可控）。
 */
export function describeRitError(error) {
  const code = typeof error?.code === 'string' && error.code.trim()
    ? error.code.trim()
    : (typeof error?.name === 'string' && error.name !== 'Error' ? error.name : 'RIT_ACQUISITION_FAILED');
  const status = Number(error?.status);
  const base = Number.isFinite(status) && status > 0 ? `${code} (HTTP ${status})` : code;
  const message = typeof error?.message === 'string'
    ? error.message.replace(/[A-Za-z0-9_-]{16,}(?:\.[A-Za-z0-9_-]{8,}){1,2}/g, '<redacted>').slice(0, 160)
    : '';
  return message && !base.includes(message) ? `${base}: ${message}` : base;
}

function parseExpiresAtMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

function ritClientError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * 治理端点 fetcher：`POST <controlPlane>/api/v1/runtime/identity/token`（mTLS 由调用方注入）。
 * 非 2xx 只提取错误码/状态，不返回/记录响应体（响应体可能含敏感诊断信息）。
 *
 * @param {{url: string, request: (url: string, init?: object) => Promise<any>}} options
 * @returns {(input: {nodeId: string, resourceId: string, scopes: string[], ttlSeconds: number, audience: string}) => Promise<any>}
 */
export function createRitTokenFetcher(options = {}) {
  const url = String(options.url ?? '').trim();
  const request = options.request;
  if (!url) throw new Error('createRitTokenFetcher requires url');
  if (typeof request !== 'function') throw new Error('createRitTokenFetcher requires a request function');
  return async function fetchRitToken(input) {
    const response = await request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        nodeId: input.nodeId,
        resourceId: input.resourceId,
        requestedScope: [...input.scopes],
        ttlSeconds: input.ttlSeconds,
        audience: input.audience,
      }),
    });
    if (!response?.ok) {
      let code = 'RIT_ENDPOINT_REJECTED';
      try {
        const text = await response.text();
        const parsed = JSON.parse(text || 'null');
        const candidate = parsed?.error?.code ?? parsed?.error?.error?.code ?? parsed?.code;
        if (typeof candidate === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(candidate)) code = candidate;
      } catch {}
      const error = new Error(code);
      error.code = code;
      error.status = Number(response?.status) || null;
      throw error;
    }
    try {
      return await response.json();
    } catch {
      throw ritClientError('RIT_RESPONSE_INVALID', 'runtime identity endpoint returned invalid JSON');
    }
  };
}

/**
 * 内存 RIT 提供者（单飞刷新 + 到期前续期 + 失败指数退避 + fail-closed）。
 *
 * 设计要点：
 *   - 缓存命中（剩余 > `refreshBeforeSeconds`）不发网络请求；
 *   - 剩余不足时先尝试刷新；刷新失败但 token 仍有效 → 继续用有效 token 到到期（不 fallback）；
 *   - token 过期后刷新失败 → `ok:false, failClosed:true`，调用方不得再调用工具；
 *   - 退避期内不重复请求（除非 `force` 或 spawn 需要），避免治理面故障时打爆签发端点；
 *   - 并发调用合并为一个 in-flight Promise。
 *
 * @param {{
 *   config: ReturnType<typeof resolveRitConfig>,
 *   fetchToken: (input: {nodeId: string, resourceId: string, scopes: string[], ttlSeconds: number, audience: string}) => Promise<any>,
 *   now?: () => number,
 *   onStateChange?: (state: ReturnType<createRitProvider>['status']) => void
 * }} options
 */
export function createRitProvider(options = {}) {
  const config = options.config ?? resolveRitConfig(options.env ?? process.env);
  const fetchToken = options.fetchToken;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const onStateChange = typeof options.onStateChange === 'function' ? options.onStateChange : null;
  if (config?.enabled && typeof fetchToken !== 'function') {
    throw new Error('createRitProvider requires a fetchToken function when runtime identity is enabled');
  }

  let token = null;
  let scope = [];
  let expiresAtMs = NaN;
  let fetchedAtMs = null;
  let failures = 0;
  let backoffUntilMs = 0;
  let lastError = null;
  let lastErrorAtMs = null;
  let inFlight = null;
  let notifiedKey = null;

  const remainingSeconds = () => (
    token && Number.isFinite(expiresAtMs) ? Math.floor((expiresAtMs - now()) / 1000) : 0
  );

  function state() {
    const remaining = remainingSeconds();
    const hasValidToken = remaining > 0;
    let phase = 'disabled';
    if (config?.enabled) {
      if (config.errors?.length) phase = 'misconfigured';
      else if (hasValidToken) phase = lastError ? 'renewing' : 'ready';
      else if (lastError) phase = 'degraded';
      else phase = 'pending';
    }
    return {
      enabled: Boolean(config?.enabled),
      phase,
      hasToken: Boolean(token),
      hasValidToken,
      scope: [...scope],
      expiresAt: Number.isFinite(expiresAtMs) ? new Date(expiresAtMs).toISOString() : null,
      remainingSeconds: remaining,
      failures,
      retryAfterMs: Math.max(0, backoffUntilMs - now()),
      lastError,
      lastErrorAt: Number.isFinite(lastErrorAtMs) ? new Date(lastErrorAtMs).toISOString() : null,
    };
  }

  function notify() {
    if (!onStateChange) return;
    const current = state();
    const key = `${current.phase}|${current.hasValidToken}|${current.failures}`;
    if (key === notifiedKey) return;
    notifiedKey = key;
    try { onStateChange(current); } catch {}
  }

  function failureResult(reason, { retryAfterMs = Math.max(0, backoffUntilMs - now()), degraded = false } = {}) {
    return {
      ok: false,
      failClosed: true,
      degraded,
      reason,
      status: null,
      retryAfterMs,
      failures,
      lastError,
    };
  }

  function acceptResponse(response) {
    if (!response || typeof response !== 'object') {
      throw ritClientError('RIT_RESPONSE_INVALID', 'runtime identity endpoint returned no token payload');
    }
    const value = typeof response.token === 'string' ? response.token.trim() : '';
    if (!RIT_TOKEN_PATTERN.test(value)) {
      throw ritClientError('RIT_TOKEN_INVALID', 'runtime identity endpoint returned an invalid token');
    }
    const expires = parseExpiresAtMs(response.expiresAt);
    if (!Number.isFinite(expires)) {
      throw ritClientError('RIT_EXPIRES_AT_INVALID', 'runtime identity response has no valid expiresAt');
    }
    if (expires <= now()) {
      throw ritClientError('RIT_TOKEN_EXPIRED', 'runtime identity endpoint returned an already-expired token');
    }
    let responseScope = [];
    if (Array.isArray(response.scope)) {
      const normalized = normalizeRitScopes(response.scope);
      if (normalized.rejected.length > 0) {
        // 服务端签发了客户端不认识/未登记的 scope：视为协议漂移，fail-closed。
        throw ritClientError('RIT_SCOPE_INVALID', `runtime identity response carries unsupported scope: ${normalized.rejected.join(', ')}`);
      }
      responseScope = normalized.scopes;
    }
    if (responseScope.length === 0) {
      throw ritClientError('RIT_SCOPE_MISSING', 'runtime identity response carries no scope');
    }
    const unexpected = responseScope.filter((item) => !config.scopes.includes(item));
    if (unexpected.length > 0) {
      // 服务端返回了未申请的 scope：不缓存、不放行（fail-closed），避免客户端请求集与服务端签发集漂移。
      throw ritClientError('RIT_SCOPE_UNEXPECTED', `runtime identity response exceeds the requested scope: ${unexpected.join(', ')}`);
    }
    return { token: value, scope: responseScope, expiresAtMs: expires };
  }

  function recordFailure(error) {
    failures += 1;
    const exponent = Math.min(Math.max(0, failures - 1), 10);
    const delay = Math.min(config.failureBackoffMaxMs, config.failureBackoffMs * (2 ** exponent));
    backoffUntilMs = now() + Math.max(1, delay);
    lastError = describeRitError(error);
    lastErrorAtMs = now();
  }

  function okResult() {
    return {
      ok: true,
      token,
      scope: [...scope],
      expiresAt: new Date(expiresAtMs).toISOString(),
      remainingSeconds: remainingSeconds(),
      fetchedAt: Number.isFinite(fetchedAtMs) ? new Date(fetchedAtMs).toISOString() : null,
      degraded: false,
      warning: null,
    };
  }

  async function refresh({ force = false } = {}) {
    if (!config?.enabled) return failureResult('runtime identity is disabled');
    if (config.errors?.length) {
      lastError = `RIT configuration invalid: ${config.errors.join('; ')}`;
      lastErrorAtMs = now();
      notify();
      return failureResult(lastError);
    }
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const response = await fetchToken({
          nodeId: config.nodeId,
          resourceId: config.resourceId,
          scopes: [...config.scopes],
          ttlSeconds: config.ttlSeconds,
          audience: config.audience,
        });
        const accepted = acceptResponse(response);
        token = accepted.token;
        scope = accepted.scope;
        expiresAtMs = accepted.expiresAtMs;
        fetchedAtMs = now();
        failures = 0;
        backoffUntilMs = 0;
        lastError = null;
        lastErrorAtMs = null;
        notify();
        return okResult();
      } catch (error) {
        recordFailure(error);
        notify();
        return {
          ok: false,
          failClosed: true,
          degraded: false,
          reason: lastError,
          status: Number(error?.status) || null,
          retryAfterMs: Math.max(0, backoffUntilMs - now()),
          failures,
          lastError,
        };
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  /**
   * 取一个可用 token。
   *   - 默认只需「未过期」；续期窗口内会自动刷新，刷新失败但未过期时返回 `degraded:true` 的有效 token；
   *   - 传 `minRemainingSeconds`（DSH spawn 场景）时要求剩余寿命严格大于该值，否则 `ok:false`（fail-closed）；
   *   - `force:true` 跳过缓存与退避（仍记录失败）。
   */
  async function getToken(options = {}) {
    if (!config?.enabled) return failureResult('runtime identity is disabled');
    if (config.errors?.length) {
      lastError = `RIT configuration invalid: ${config.errors.join('; ')}`;
      lastErrorAtMs = now();
      notify();
      return failureResult(lastError);
    }
    const hasMin = options.minRemainingSeconds !== undefined && options.minRemainingSeconds !== null;
    const minRemaining = hasMin ? Math.max(0, Number(options.minRemainingSeconds) || 0) : config.refreshBeforeSeconds;
    const force = options.force === true;

    if (!force && remainingSeconds() > minRemaining) return okResult();

    // 退避期内不重复请求签发端点：仍有有效 token 时继续用（标记 degraded），过期则 fail-closed。
    if (!force && now() < backoffUntilMs) {
      if (remainingSeconds() > 0) {
        if (hasMin && remainingSeconds() <= minRemaining) {
          return failureResult(lastError ?? 'RIT acquisition is in backoff', { retryAfterMs: Math.max(0, backoffUntilMs - now()), degraded: true });
        }
        return { ...okResult(), degraded: true, warning: lastError ?? 'RIT acquisition is in backoff' };
      }
      return failureResult(lastError ?? 'RIT acquisition is in backoff');
    }

    const refreshed = await refresh({ force });
    if (refreshed.ok) {
      if (hasMin && refreshed.remainingSeconds <= minRemaining) {
        return failureResult(
          `RIT issued with ${refreshed.remainingSeconds}s remaining, below the required ${minRemaining}s`,
          { retryAfterMs: 0, degraded: false },
        );
      }
      return refreshed;
    }
    // 刷新失败但仍有未过期的 token：默认继续用（不 fallback、不延长），spawn 场景按 minRemaining 严格失败。
    if (remainingSeconds() > 0) {
      if (hasMin && remainingSeconds() <= minRemaining) {
        return failureResult(refreshed.reason, { retryAfterMs: refreshed.retryAfterMs, degraded: true });
      }
      return { ...okResult(), degraded: true, warning: refreshed.reason };
    }
    return refreshed;
  }

  /** 周期巡检：仅在续期窗口内触发刷新；失败不抛出。 */
  async function pulse() {
    if (!config?.enabled) return { ok: false, reason: 'runtime identity is disabled', retryAfterMs: 0 };
    if (remainingSeconds() > config.refreshBeforeSeconds) return okResult();
    return getToken();
  }

  /** 仅供 node-agent 的脱敏列表使用（绝不写日志/证据）。 */
  function currentToken() {
    return token;
  }

  return { config, getToken, refresh, pulse, status: state, currentToken };
}

/** `Authorization: Bearer <RIT>`；无可用 token 时返回 null（不伪造空 Bearer）。 */
export function ritAuthorizationHeader(stateOrToken) {
  const value = typeof stateOrToken === 'string'
    ? stateOrToken
    : (stateOrToken?.ok && typeof stateOrToken.token === 'string' ? stateOrToken.token : '');
  const token = value.trim();
  return token ? `Bearer ${token}` : null;
}

/** 从调用方传入的 `{token?, reason?}` 抽象中取 RIT 明文（只用于 env/内存，绝不写日志）。 */
export function ritTokenOf(rit) {
  return typeof rit?.token === 'string' ? rit.token.trim() : '';
}

/**
 * DSH 子进程 token env 片段：同一 RIT 填入 ERP/QMS/gateway 三个槽位。
 * 只应在 spawn 时调用；token 不进入 patch、不进入日志。
 */
export function ritSpawnEnv(state) {
  const token = state?.ok && typeof state.token === 'string' ? state.token.trim() : '';
  if (!token) return {};
  return Object.fromEntries(RIT_TOKEN_ENV_TARGETS.map((name) => [name, token]));
}

/**
 * 可安全写入日志的一行状态摘要：只含 phase/scope/到期时间/错误码，**绝不含 token**。
 */
export function describeRitState(state) {
  if (!state || !state.enabled) return 'RIT disabled (RUNTIME_IDENTITY_ENABLED!=true); node keeps legacy mTLS identity only';
  if (state.phase === 'misconfigured') return 'RIT misconfigured: ' + (state.lastError ?? 'check RUNTIME_IDENTITY_* configuration');
  if (!state.hasValidToken) {
    const retry = Number(state.retryAfterMs) > 0 ? ` nextAttemptIn=${Math.ceil(state.retryAfterMs / 1000)}s` : '';
    return `RIT unavailable (phase=${state.phase} failures=${state.failures}${retry})${state.lastError ? `: ${state.lastError}` : ''}; tools fail-closed`;
  }
  return `RIT ready: scope=${state.scope.join(',')} expires=${state.expiresAt} remaining=${state.remainingSeconds}s`
    + (state.phase === 'renewing' ? `; renewal failing (${state.lastError ?? 'unknown'}) — using valid token until expiry` : '');
}
