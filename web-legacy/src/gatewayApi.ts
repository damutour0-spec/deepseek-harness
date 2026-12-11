// TC-GW-FE-01：网关页面专用的请求与错误解析工具（P1-01/P1-02 新错误体）。
// 新格式：{ error: { code, message, requestId } }；兼容旧格式：{ error: 'resource_required' } / { code, message } / 纯文本。
// 前端校验只做提示，最终以后端判定为准。
import { getToken, clearToken } from './auth';

export class GatewayApiError extends Error {
  status: number;
  code: string | null;
  requestId: string | null;
  detail: string;

  constructor(status: number, code: string | null, detail: string, requestId: string | null) {
    super(formatGatewayError(status, code, detail, requestId));
    this.name = 'GatewayApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.requestId = requestId;
  }
}

const CODE_HINTS: Record<string, string> = {
  HUMAN_IDENTITY_REQUIRED: '需要登录的用户身份',
  unauthorized: '未登录或登录已过期',
  AUTHZ_DENIED: '没有网关规则管理权限（需要平台管理员或本租户的 tenant-gateway-admin）',
  GATEWAY_RULES_HUMAN_ONLY: '节点或服务身份不能写网关规则',
  GATEWAY_RULES_PLATFORM_SCOPE: '全局规则只有平台管理员可写；租户管理员请用 tenant:<租户>:<资源>',
  GATEWAY_RULE_TENANT_INVALID: '资源名格式不合法，租户规则应为 tenant:<租户>:<资源>',
  TENANT_ACCESS_DENIED: '你不属于该租户，无权访问',
  TENANT_SELECTION_REQUIRED: '你属于多个租户且没有默认租户，请先选择租户',
  TENANT_MEMBERSHIP_REQUIRED: '当前账号没有任何租户成员资格',
  TENANT_ID_INVALID: 'tenantId 不合法',
  GATEWAY_AUDIT_UNAVAILABLE: '审计写入失败，请求已按安全策略拒绝，请稍后重试或联系管理员',
  resource_required: '请填写 resource',
  resource_payload_required: '请填写 resource 和 payload',
};

const STATUS_HINTS: Record<number, string> = {
  400: '请求参数有误',
  401: '未登录或登录已过期',
  403: '无权限',
  503: '服务暂不可用',
};

export function formatGatewayError(status: number, code: string | null, detail: string, requestId: string | null): string {
  const hint = (code && CODE_HINTS[code]) || STATUS_HINTS[status] || '请求失败';
  const parts = [`${status} ${hint}`];
  if (code) parts.push(`code=${code}`);
  if (detail && detail !== code && detail !== hint) parts.push(detail);
  if (requestId) parts.push(`requestId=${requestId}`);
  return parts.join('；');
}

/** 解析错误响应体（新格式优先，兼容旧格式与纯文本）。 */
export function parseGatewayErrorBody(status: number, text: string): GatewayApiError {
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  let code: string | null = null;
  let message = '';
  let requestId: string | null = null;
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const err = obj.error;
    if (err && typeof err === 'object') {
      const e = err as Record<string, unknown>;
      code = typeof e.code === 'string' ? e.code : null;
      message = typeof e.message === 'string' ? e.message : '';
      requestId = typeof e.requestId === 'string' ? e.requestId : null;
    } else if (typeof err === 'string') {
      code = err;
      message = typeof obj.message === 'string' ? obj.message : '';
    } else {
      code = typeof obj.code === 'string' ? obj.code : null;
      message = typeof obj.message === 'string' ? obj.message : '';
    }
    if (!requestId && typeof obj.requestId === 'string') requestId = obj.requestId;
  } else if (text) {
    message = text.slice(0, 200);
  }
  return new GatewayApiError(status, code, message, requestId);
}

/** 把任意异常转成可读提示；兼容 api.ts 抛出的旧格式 "<status> <body>" 文本。 */
export function describeError(err: unknown): string {
  if (err instanceof GatewayApiError) return err.message;
  const msg = err instanceof Error ? err.message : String(err);
  const m = /^(\d{3}) ([\s\S]*)$/.exec(msg);
  if (m) return parseGatewayErrorBody(Number(m[1]), m[2]).message;
  return msg;
}

/** 网关请求：与 api.ts 相同的鉴权方式，但保留错误体中的 code/requestId。 */
export async function gatewayRequest<T = unknown>(path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const headers = new Headers();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const init: RequestInit = { headers };
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
    init.method = 'POST';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  const text = await res.text();
  if (!res.ok) {
    const error = parseGatewayErrorBody(res.status, text);
    if (res.status === 401) {
      // 与 api.ts 一致：401 清除令牌并回到登录页；稍作延迟，让提示可见。
      clearToken();
      setTimeout(() => { window.location.href = '/login'; }, 1500);
    }
    throw error;
  }
  try { return (text ? JSON.parse(text) : null) as T; } catch { return text as unknown as T; }
}

export const TENANT_RULE_PREFIX = 'tenant:';
const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export type RuleResourceCheck =
  | { ok: true; kind: 'global' | 'tenant'; tenantId?: string }
  | { ok: false; reason: string };

/** 前端基本校验，规则与后端 parseRuleResource 一致（一期 tenant: 前缀约定）；以后端为准。 */
export function checkRuleResource(resource: string): RuleResourceCheck {
  if (!resource) return { ok: false, reason: '请填写 resource' };
  if (/[\s\u0000-\u001f\u007f]/.test(resource)) return { ok: false, reason: 'resource 不能包含空白或控制字符' };
  const lower = resource.toLowerCase();
  if (!lower.startsWith(TENANT_RULE_PREFIX)) {
    if (lower.includes(TENANT_RULE_PREFIX)) return { ok: false, reason: '全局规则名不能包含保留前缀 tenant:' };
    return { ok: true, kind: 'global' };
  }
  if (!resource.startsWith(TENANT_RULE_PREFIX)) return { ok: false, reason: '租户前缀必须是小写 tenant:' };
  const rest = resource.slice(TENANT_RULE_PREFIX.length);
  const idx = rest.indexOf(':');
  if (idx <= 0) return { ok: false, reason: '租户规则格式应为 tenant:<租户>:<资源>' };
  const tenantId = rest.slice(0, idx);
  const name = rest.slice(idx + 1);
  if (!TENANT_ID_PATTERN.test(tenantId)) return { ok: false, reason: '租户 ID 只能包含字母、数字、. _ -，且以字母或数字开头' };
  if (!name) return { ok: false, reason: '租户规则格式应为 tenant:<租户>:<资源>' };
  if (name.toLowerCase().includes(TENANT_RULE_PREFIX)) return { ok: false, reason: '不允许嵌套 tenant: 前缀' };
  return { ok: true, kind: 'tenant', tenantId };
}

export interface TenantOption {
  tenantId: string;
  isDefault: boolean;
  label: string;
}

/** 当前用户的租户列表：优先 GET /auth/tenants（含名称），失败时回退 GET /auth/me 的 tenantIds/defaultTenantId。均为已有接口。 */
export async function loadMyTenants(): Promise<TenantOption[]> {
  try {
    const r = await gatewayGetQuiet<{ items?: Array<{ tenantId?: string; isDefault?: boolean; code?: string; name?: string }> }>('/auth/tenants');
    const items = Array.isArray(r?.items) ? r.items : [];
    const list = items
      .filter((t) => typeof t.tenantId === 'string' && t.tenantId)
      .map((t) => ({
        tenantId: String(t.tenantId),
        isDefault: Boolean(t.isDefault),
        label: t.name ? `${t.name}（${t.tenantId}）` : String(t.tenantId),
      }));
    if (list.length) return list;
  } catch {
    // 回退到 /auth/me
  }
  const me = await gatewayGetQuiet<{ tenantIds?: string[]; defaultTenantId?: string | null }>('/auth/me');
  const ids = Array.isArray(me?.tenantIds) ? me.tenantIds.filter((t) => typeof t === 'string' && t) : [];
  return ids.map((id) => ({ tenantId: id, isDefault: id === me?.defaultTenantId, label: id }));
}

/** 读取类请求：不触发 401 跳转（租户列表加载失败只影响选择器，不打断页面）。 */
async function gatewayGetQuiet<T>(path: string): Promise<T> {
  const token = getToken();
  const headers = new Headers();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const res = await fetch(path, { headers });
  const text = await res.text();
  if (!res.ok) throw parseGatewayErrorBody(res.status, text);
  return (text ? JSON.parse(text) : null) as T;
}
