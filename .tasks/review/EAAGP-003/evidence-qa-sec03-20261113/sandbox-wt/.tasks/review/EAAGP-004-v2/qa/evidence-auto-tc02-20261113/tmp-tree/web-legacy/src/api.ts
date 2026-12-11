import { getToken, clearToken } from './auth';

export async function api<T = unknown>(path: string, opts?: RequestInit): Promise<T> {
  const token = getToken();
  const headers = new Headers(opts?.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401) {
    clearToken();
    window.location.href = '/login';
    throw new Error('401 未授权，请重新登录');
  }
  const text = await res.text();
  let data: unknown;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
  return data as T;
}

export const get = <T = unknown>(p: string) => api<T>(p);
export const post = <T = unknown>(p: string, body?: unknown) =>
  api<T>(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
