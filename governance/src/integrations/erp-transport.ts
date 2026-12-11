/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP HTTP Transport（真实模式；**联调 NOT RUN**）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §5（超时/重试/限流/错误映射/凭证）。
 *
 * 语义：
 *   - **只读重试**：仅 `idempotent:true`（GET）请求按可重试码退避重试；写请求（POST）**永不自动重试**
 *     （P0-7 场景 §5：写失败人工介入）。
 *   - 超时：每次尝试独立 `AbortController`，超时 → `ERP_TIMEOUT`。
 *   - 限流：令牌窗口（`maxRequests / windowMs`），等待由可注入 `sleep` 实现（测试可用假时钟）。
 *   - 错误映射：401/403 → `ERP_AUTH_FAILED`；404 → `ERP_NOT_FOUND`；409 → `ERP_WRITE_CONFLICT`；
 *     429 → `ERP_RATE_LIMITED`；5xx → `ERP_UPSTREAM_ERROR`；非 JSON → `ERP_INVALID_RESPONSE`；
 *     网络错误 → `ERP_UNAVAILABLE`。
 *   - 安全：凭证只在请求头构造时从 SecretRef 解析，不进入 URL、错误 message/details、重试日志。
 *   - 反 SSRF/越权：路径必须由配置产生且以 `/` 开头；不接受任意 URL；查询参数转义。
 */
import { ERP_ERROR_CODES, ErpError, isErpError } from './erp-errors.js';
import { secretRefToString } from './erp-secret.js';
import type {
  ErpAuthConfig,
  ErpEndpointConfig,
  ErpRateLimitConfig,
  ErpRetryConfig,
  SecretRef,
  SecretResolver,
} from './erp-types.js';

export interface ErpHttpRequest {
  /** 逻辑操作名（只用于错误/审计定位，不含秘密） */
  operation: string;
  method: 'GET' | 'POST';
  /** 以 `/` 开头的路径（不含 baseUrl/query） */
  path: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
  /** true = 可安全重试（只读） */
  idempotent: boolean;
}

export interface ErpHttpResponse {
  status: number;
  body: unknown;
}

export interface ErpHttpTransport {
  request(request: ErpHttpRequest): Promise<ErpHttpResponse>;
}

export interface ErpFetchResponseLike {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export type ErpFetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<ErpFetchResponseLike>;

export interface ErpTransportOptions {
  baseUrl: string;
  auth: ErpAuthConfig;
  timeoutMs: number;
  retry: ErpRetryConfig;
  rateLimit: ErpRateLimitConfig;
  secretResolver: SecretResolver;
  fetchImpl?: ErpFetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const defaultNow = (): number => Date.now();

/** 令牌窗口限流器：窗口内最多 `maxRequests` 次；超出时等待最早一次过期。 */
export interface ErpRateLimiter {
  acquire(): Promise<void>;
  /** 已用令牌数（测试/观测用） */
  used(): number;
}

export function createErpRateLimiter(
  config: ErpRateLimitConfig,
  deps: { now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): ErpRateLimiter {
  const now = deps.now ?? defaultNow;
  const sleep = deps.sleep ?? defaultSleep;
  const maxRequests = Math.max(1, Math.trunc(config.maxRequests));
  const windowMs = Math.max(1, Math.trunc(config.windowMs));
  const timestamps: number[] = [];
  return {
    used() {
      return timestamps.length;
    },
    async acquire() {
      // 循环处理“等待后又被其它调用抢占”的情况。
      for (;;) {
        const current = now();
        while (timestamps.length > 0 && current - timestamps[0] >= windowMs) timestamps.shift();
        if (timestamps.length < maxRequests) {
          timestamps.push(current);
          return;
        }
        const waitMs = Math.max(1, windowMs - (current - timestamps[0]));
        await sleep(waitMs);
      }
    },
  };
}

/** 只读退避重试：最多 `maxRetries` 次；仅对可重试的 ErpError 生效。 */
export async function retryErpRead<T>(
  operation: () => Promise<T>,
  options: { retry: ErpRetryConfig; sleep?: (ms: number) => Promise<void> },
): Promise<T> {
  const sleep = options.sleep ?? defaultSleep;
  const maxRetries = Math.max(0, Math.trunc(options.retry.maxRetries));
  let attempt = 0;
  for (;;) {
    try {
      return await operation();
    } catch (error) {
      const retryable = isErpError(error) && error.retryable;
      if (!retryable || attempt >= maxRetries) throw error;
      attempt += 1;
      await sleep(Math.max(0, options.retry.baseDelayMs) * attempt);
    }
  }
}

function normalizeHeaderValue(name: string): string {
  return name.trim().toLowerCase();
}

/** 构造认证头；SecretRef 解析失败 → `ERP_SECRET_UNRESOLVED`（由 resolver 抛出）。 */
async function authHeaders(auth: ErpAuthConfig, resolver: SecretResolver): Promise<Record<string, string>> {
  const resolve = async (ref: SecretRef): Promise<string> => {
    try {
      return await resolver.resolve(ref);
    } catch (error) {
      if (isErpError(error)) throw error;
      throw new ErpError(ERP_ERROR_CODES.SECRET_UNRESOLVED, `secret ${secretRefToString(ref)} could not be resolved`, { cause: error });
    }
  };
  if (auth.type === 'apiKey') {
    if (!auth.apiKey) throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'apiKey auth requires apiKey SecretRef');
    const value = await resolve(auth.apiKey);
    return { [normalizeHeaderValue(auth.apiKeyHeader ?? 'x-api-key')]: value };
  }
  if (auth.type === 'basic') {
    if (!auth.password) throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'basic auth requires password SecretRef');
    const password = await resolve(auth.password);
    const encoded = Buffer.from(`${auth.username ?? ''}:${password}`, 'utf8').toString('base64');
    return { authorization: `Basic ${encoded}` };
  }
  if (!auth.token) throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'oauth2 auth requires token SecretRef');
  return { authorization: `Bearer ${await resolve(auth.token)}` };
}

function buildUrl(baseUrl: string, path: string, query: Record<string, string | undefined> | undefined): string {
  const url = new URL(`${baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, value);
  }
  return url.toString();
}

/** 上游 HTTP 状态 → 域内错误（不含任何响应正文，避免凭证/内部信息外泄）。 */
function errorForStatus(status: number, idempotent: boolean, operation: string): ErpError {
  const details = { operation, upstreamStatus: status };
  if (status === 401 || status === 403) {
    return new ErpError(ERP_ERROR_CODES.AUTH_FAILED, `ERP rejected the request credential (HTTP ${status})`, { details });
  }
  if (status === 404) {
    return new ErpError(ERP_ERROR_CODES.NOT_FOUND, 'ERP resource was not found (HTTP 404)', { details });
  }
  if (status === 409) {
    return new ErpError(ERP_ERROR_CODES.WRITE_CONFLICT, 'ERP reported a conflicting work order status (HTTP 409)', { details });
  }
  if (status === 429) {
    return new ErpError(ERP_ERROR_CODES.RATE_LIMITED, 'ERP rate limit was exceeded (HTTP 429)', { details, retryable: idempotent });
  }
  if (status >= 500) {
    return new ErpError(ERP_ERROR_CODES.UPSTREAM_ERROR, `ERP upstream failure (HTTP ${status})`, { details, retryable: idempotent });
  }
  return new ErpError(ERP_ERROR_CODES.UPSTREAM_ERROR, `ERP request was rejected (HTTP ${status})`, { details });
}

/**
 * 基于 fetch 的 transport。测试可注入 `fetchImpl` 以模拟超时/鉴权失败/5xx，
 * 无需真实 ERP（真实联调 NOT RUN）。
 */
export function createErpHttpTransport(options: ErpTransportOptions): ErpHttpTransport {
  const fetchImpl: ErpFetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init) as unknown as Promise<ErpFetchResponseLike>);
  const sleep = options.sleep ?? defaultSleep;
  const limiter = createErpRateLimiter(options.rateLimit, { now: options.now, sleep });

  async function attemptOnce(request: ErpHttpRequest): Promise<ErpHttpResponse> {
    const headers = await authHeaders(options.auth, options.secretResolver);
    headers.accept = 'application/json';
    if (request.body !== undefined) headers['content-type'] = 'application/json';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, options.timeoutMs));
    try {
      const response = await fetchImpl(buildUrl(options.baseUrl, request.path, request.query), {
        method: request.method,
        headers,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        signal: controller.signal,
      });
      if (response.status < 200 || response.status >= 300) throw errorForStatus(response.status, request.idempotent, request.operation);
      const text = await response.text();
      if (!text.trim()) return { status: response.status, body: null };
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'ERP response was not valid JSON', {
          details: { operation: request.operation, upstreamStatus: response.status },
        });
      }
      return { status: response.status, body };
    } catch (error) {
      if (isErpError(error)) throw error;
      const aborted = controller.signal.aborted || (error as { name?: string })?.name === 'AbortError';
      if (aborted) {
        throw new ErpError(ERP_ERROR_CODES.TIMEOUT, `ERP request timed out after ${options.timeoutMs}ms`, {
          details: { operation: request.operation },
          retryable: request.idempotent,
        });
      }
      throw new ErpError(ERP_ERROR_CODES.UNAVAILABLE, 'ERP endpoint is unreachable', {
        details: { operation: request.operation },
        retryable: request.idempotent,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async request(request: ErpHttpRequest): Promise<ErpHttpResponse> {
      await limiter.acquire();
      if (!request.idempotent) return attemptOnce(request);
      return retryErpRead(() => attemptOnce(request), { retry: options.retry, sleep });
    },
  };
}

/** 从配置端点模板构造路径（占位替换 + 编码，防路径注入）。 */
export function endpointPath(template: string, params: Record<string, string> = {}): string {
  let path = template;
  for (const [key, value] of Object.entries(params)) {
    path = path.split(`{${key}}`).join(encodeURIComponent(value));
  }
  if (path.includes('{')) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `endpoint template ${template} has an unresolved placeholder`);
  }
  return path;
}

/** 端点配置转可安全展示的视图（无凭证）。 */
export function endpointsView(endpoints: ErpEndpointConfig): ErpEndpointConfig {
  return { ...endpoints };
}
