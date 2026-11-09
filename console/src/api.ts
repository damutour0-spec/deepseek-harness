// 真实后端 API 客户端（走 Vite /api 代理 → 治理面 3000）
// 错误统一提取 { error: { code, message } }

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error?.message) msg = body.error.message;
      else if (body?.error?.code) msg = body.error.code;
    } catch {
      /* ignore parse error */
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const get = <T = unknown>(path: string) => api<T>(path);

export const post = <T = unknown>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', body: body === undefined ? '{}' : JSON.stringify(body) });

export const put = <T = unknown>(path: string, body?: unknown) =>
  api<T>(path, { method: 'PUT', body: body === undefined ? '{}' : JSON.stringify(body) });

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
