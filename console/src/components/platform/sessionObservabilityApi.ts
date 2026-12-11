// EAAGP-P1E305-OBSERVABILITY / OBS-4：两个只读端点的 API 封装。
// 契约：docs/contracts/session-observability.md §3/§4/§7
//   GET /api/v1/tenants/:tenantId/sessions
//   GET /api/v1/tenants/:tenantId/sessions/:sessionId
//
// 与通用 @/api 的差异：本模块保留 HTTP 状态码，页面必须区分 401/403/404/500；
// 因此 401 不在 fetch 层直接跳登录，而由页面渲染「未登录/登录过期」并提供登录入口。
import type { SessionDetail, SessionListResponse } from '@/types/sessionObservability';

export type SessionErrorKind = 'unauthenticated' | 'forbidden' | 'not_found' | 'server' | 'client' | 'network';

/** 治理面错误包络 { error: { code, message, requestId } } 或 { error: 'code' }。 */
export class SessionApiError extends Error {
  readonly kind: SessionErrorKind;
  readonly status: number | null;
  readonly code: string;
  readonly requestId: string | null;
  readonly details: unknown;

  constructor(kind: SessionErrorKind, status: number | null, code: string, message: string, requestId: string | null = null, details?: unknown) {
    super(message);
    this.name = 'SessionApiError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export function kindOfStatus(status: number): SessionErrorKind {
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status >= 500) return 'server';
  return 'client';
}

type ErrorBody = { error?: unknown };

function parseFailureBody(body: ErrorBody | null): { code: string | null; message: string | null; requestId: string | null } {
  const raw = body?.error;
  if (typeof raw === 'string' && raw.trim()) {
    return { code: raw.trim(), message: null, requestId: null };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    const code = typeof record.code === 'string' && record.code.trim() ? record.code.trim() : null;
    const message = typeof record.message === 'string' && record.message.trim() ? record.message.trim() : null;
    const requestId = typeof record.requestId === 'string' && record.requestId.trim() ? record.requestId.trim() : null;
    return { code, message, requestId };
  }
  return { code: null, message: null, requestId: null };
}

/** 通用 GET：抛 SessionApiError（保留 status/kind/code/requestId），不吞错、不重定向。 */
export async function requestSessionApi<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { headers: { accept: 'application/json' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new SessionApiError('network', null, 'NETWORK_ERROR', `治理服务不可达：${message}`);
  }

  if (!response.ok) {
    let body: ErrorBody | null = null;
    try {
      body = (await response.json()) as ErrorBody;
    } catch {
      // 非 JSON（如网关 HTML 错误页）时保留 HTTP 状态，页面仍能区分 401/403/404/5xx。
    }
    const parsed = parseFailureBody(body);
    const status = response.status;
    const code = parsed.code ?? `HTTP_${status}`;
    const message = parsed.message ?? `HTTP ${status}`;
    throw new SessionApiError(kindOfStatus(status), status, code, message, parsed.requestId);
  }

  return (await response.json()) as T;
}

export type SessionListFilters = {
  status?: string;
  roleId?: string;
  resourceId?: string;
  cursor?: string;
  limit?: number;
};

export function sessionListPath(tenantId: string, filters: SessionListFilters = {}): string {
  const params = new URLSearchParams();
  if (filters.status) params.set('status', filters.status);
  if (filters.roleId) params.set('roleId', filters.roleId);
  if (filters.resourceId) params.set('resourceId', filters.resourceId);
  if (filters.cursor) params.set('cursor', filters.cursor);
  if (filters.limit) params.set('limit', String(filters.limit));
  const query = params.toString();
  return `/api/v1/tenants/${encodeURIComponent(tenantId)}/sessions${query ? `?${query}` : ''}`;
}

export function sessionDetailPath(tenantId: string, sessionId: string): string {
  return `/api/v1/tenants/${encodeURIComponent(tenantId)}/sessions/${encodeURIComponent(sessionId)}`;
}

export function fetchSessionList(tenantId: string, filters: SessionListFilters = {}): Promise<SessionListResponse> {
  return requestSessionApi<SessionListResponse>(sessionListPath(tenantId, filters));
}

export function fetchSessionDetail(tenantId: string, sessionId: string): Promise<SessionDetail> {
  return requestSessionApi<SessionDetail>(sessionDetailPath(tenantId, sessionId));
}

/** 会话状态枚举（与后端 SESSION_STATUS_SET / market_session.status 一致）。 */
export const SESSION_STATUS_OPTIONS = [
  'SESSION_CREATING',
  'MANIFEST_READY',
  'LOADING',
  'READY',
  'DEGRADED_READY',
  'LOAD_FAILED',
  'ACTIVE',
  'TERMINATION_REQUESTED',
  'TERMINATING',
  'TERMINATED',
  'OFFLINE_HALTED',
] as const;
