// 真实后端 API 客户端（走 Vite /api 代理 → 治理面 3000）
// 错误统一提取 { error: { code, message, details } }

/** 后端错误包络 {error:{code,message,requestId,details?}} 的类型化错误，便于页面展示 details。 */
export class ApiError extends Error {
  code: string;
  details?: unknown;
  constructor(message: string, code: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  // A10：先解构 init.headers 再合并，避免 ...init 整体覆盖已合并的默认头。
  // B8：无 body 的请求（如 DELETE）不默认带 Content-Type，以免 Fastify 将空 JSON body 判为 400。
  const { headers: initHeaders, ...rest } = init;
  const headers = new Headers(initHeaders);
  if (rest.body != null && rest.body !== '' && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const res = await fetch(path, {
    ...rest,
    headers,
  });
  if (!res.ok) {
    // B 方案：未登录（401）→ 跳企业微信登录页（cookie 会话，登录后回跳）
    if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('/auth/')) {
      const back = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/auth/wecom/login?redirect=${back}`;
      throw new ApiError('redirecting to login', 'UNAUTHORIZED');
    }
    let msg = `HTTP ${res.status}`;
    let code = `HTTP_${res.status}`;
    let details: unknown;
    try {
      const body = await res.json();
      if (body?.error?.message) msg = body.error.message;
      else if (body?.error?.code) msg = body.error.code;
      if (body?.error?.code) code = String(body.error.code);
      details = body?.error?.details;
    } catch {
      /* ignore parse error */
    }
    throw new ApiError(msg, code, details);
  }
  return (await res.json()) as T;
}

export const get = <T = unknown>(path: string) => api<T>(path);

// 需要额外请求头（如 Idempotency-Key）时传第三参 init。
export const post = <T = unknown>(path: string, body?: unknown, init: RequestInit = {}) =>
  api<T>(path, { method: 'POST', body: body === undefined ? '{}' : JSON.stringify(body), ...init });

export const put = <T = unknown>(path: string, body?: unknown, init: RequestInit = {}) =>
  api<T>(path, { method: 'PUT', body: body === undefined ? '{}' : JSON.stringify(body), ...init });

// 列表端点统一返回 { items, nextCursor }
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export async function list<T>(path: string): Promise<T[]> {
  const data = await get<Page<T>>(path);
  return data?.items ?? [];
}

export const del = <T = unknown>(path: string) =>
  api<T>(path, { method: 'DELETE' });
