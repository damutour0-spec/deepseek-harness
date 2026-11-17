/**
 * PEP → PDP 授权请求（EAAGP-003 S0 D-01）。
 *
 * 拍板（li 2026-11-17，`s0-contract-route-decision.md` §3.3 D-01）：Schema 增补
 * `$defs.authorizationRequest`；请求**只含** action／selector／environment／scope／context／tenant，
 * 身份与 tenant 由认证上下文（Principal）派生，请求体不得携带身份字段；响应复用 `$defs.decision`。
 *
 * 本模块是该契约的运行时投影：
 *   - `buildAuthorizationRequest()` 只接收非身份字段，`tenant` 一律取 Principal 的
 *     `selectedTenantId`（调用方自报 tenant 仅作选择器，先行校验属于 Principal.tenantIds，
 *     由 policy.ts 的 TENANT_ACCESS_DENIED 分支负责）；
 *   - `parseResourceSelector()` 把一期 `resource` 字符串／`{type,id}` 对象归一为 selector，
 *     供迁移期兼容（旧调用方不用改）；
 *   - 环境（environment）取值 `dev|test|prod`，缺省按部署配置 `EAAGP_ENVIRONMENT` 推断，
 *     非法值 400 `AUTHORIZATION_INPUT_INVALID`（不猜测生产环境）。
 *
 * 边界：本模块不做鉴权、不写库、不解析 Action 注册（那在 action-registry.ts / policy.ts）。
 */
import { ACTION_NAME_PATTERN } from './action-registry.js';

export const AUTHORIZATION_REQUEST_SCHEMA_VERSION = 'authorization-request-v1';
export const AUTHORIZATION_ENVIRONMENTS = ['dev', 'test', 'prod'] as const;
export type AuthorizationEnvironment = (typeof AUTHORIZATION_ENVIRONMENTS)[number];

/** 请求体里永远不允许出现的身份字段（身份只来自 Principal；命中即 400 PRINCIPAL_OVERRIDE_FORBIDDEN）。 */
export const AUTHORIZATION_IDENTITY_FIELDS = ['principal', 'actor', 'user', 'subject', 'requester', 'approver'] as const;

export interface AuthorizationSelectorParentRef {
  type: string;
  id: string;
}

export interface AuthorizationSelector {
  resourceType: string;
  resourceId: string;
  parentRefs?: AuthorizationSelectorParentRef[];
}

export interface AuthorizationRequest {
  schemaVersion: typeof AUTHORIZATION_REQUEST_SCHEMA_VERSION;
  action: string;
  selector: AuthorizationSelector;
  environment: AuthorizationEnvironment;
  scope: string[] | null;
  context: Record<string, unknown>;
  tenant: string | null;
}

export interface AuthorizationRequestInput {
  /** 已解析／已 canonical 化的 Action（注册校验在 policy.ts）。 */
  action: string;
  /** 一期 `resource` 字符串或 `{type,id}` 对象，或新契约的 selector 对象。 */
  selector: unknown;
  environment?: unknown;
  /** 一期 `scope`：单字符串数据范围；目标契约是字符串数组。 */
  scope?: unknown;
  context?: unknown;
  /** 来自 Principal 的 selectedTenantId（不是调用方自报值）。 */
  tenant?: string | null;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isObj = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * selector 归一：
 *   - `'asset:asset.1'` / `'asset:*'`（一期 resource 字符串）→ `{resourceType:'asset', resourceId:'asset.1'}`；
 *   - `{type,id}`（一期 POST resource 对象）→ 同上；
 *   - `{resourceType,resourceId}`（新契约）→ 原样（保留 parentRefs）。
 * 无法解析时返回 null（调用方 400 AUTHORIZATION_INPUT_INVALID，不构造空 selector）。
 */
export function parseResourceSelector(raw: unknown): AuthorizationSelector | null {
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return null;
    const index = text.indexOf(':');
    if (index < 0) return { resourceType: 'resource', resourceId: text };
    const resourceType = text.slice(0, index).trim();
    const resourceId = text.slice(index + 1).trim();
    if (!resourceType || !resourceId) return null;
    return { resourceType, resourceId };
  }
  if (isObj(raw)) {
    const resourceType = isNonEmptyString(raw.resourceType) ? raw.resourceType.trim() : isNonEmptyString(raw.type) ? raw.type.trim() : '';
    const resourceId = isNonEmptyString(raw.resourceId) ? raw.resourceId.trim() : isNonEmptyString(raw.id) ? raw.id.trim() : '';
    if (!resourceType || !resourceId) return null;
    const selector: AuthorizationSelector = { resourceType, resourceId };
    if (Array.isArray(raw.parentRefs)) {
      selector.parentRefs = raw.parentRefs
        .filter((item): item is Record<string, unknown> => isObj(item))
        .map((item) => ({ type: String(item.type ?? ''), id: String(item.id ?? '') }))
        .filter((item) => item.type && item.id);
    }
    return selector;
  }
  return null;
}

/** 部署环境（`EAAGP_ENVIRONMENT`，其次 `NODE_ENV`）；只认 dev/test/prod，其他值不回退猜测。 */
export function configuredAuthorizationEnvironment(): AuthorizationEnvironment {
  const raw = String(process.env.EAAGP_ENVIRONMENT ?? process.env.NODE_ENV ?? '').trim().toLowerCase();
  if (raw === 'production') return 'prod';
  return (AUTHORIZATION_ENVIRONMENTS as readonly string[]).includes(raw) ? (raw as AuthorizationEnvironment) : 'dev';
}

/**
 * 解析请求声明的 environment：缺省取部署配置；显式值必须是 dev/test/prod。
 * 返回 null 表示非法输入（400，不静默改成 dev）。
 */
export function parseAuthorizationEnvironment(raw: unknown): AuthorizationEnvironment | null {
  if (raw === undefined || raw === null || raw === '') return configuredAuthorizationEnvironment();
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  return (AUTHORIZATION_ENVIRONMENTS as readonly string[]).includes(value) ? (value as AuthorizationEnvironment) : null;
}

/** 一期单字符串 scope → 契约字符串数组；空／'*' 保留为 `['*']`（filterScope 语义不变）。 */
export function normalizeAuthorizationScope(raw: unknown): string[] | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') {
    const value = raw.trim();
    return value ? [value] : null;
  }
  if (Array.isArray(raw)) {
    const items = raw.filter(isNonEmptyString).map((item: string) => item.trim());
    return items.length ? items : null;
  }
  return null;
}

/** 上下文必须是对象；null 归一为 `{}`（契约 context 是必填 object）。 */
export function normalizeAuthorizationContext(raw: unknown): Record<string, unknown> {
  return isObj(raw) ? { ...raw } : {};
}

/**
 * 构造 authorizationRequest。只接受非身份字段；`tenant` 由调用方从 Principal 传入。
 * `action` 必须是 canonical 形状（别名已由 action-registry 在边界归一）。
 */
export function buildAuthorizationRequest(input: AuthorizationRequestInput): AuthorizationRequest {
  const selector = parseResourceSelector(input.selector);
  if (!selector) throw new Error('authorization request requires a resolvable resource selector');
  const environment = parseAuthorizationEnvironment(input.environment);
  if (!environment) throw new Error('authorization request environment must be dev, test or prod');
  if (!isNonEmptyString(input.action) || !ACTION_NAME_PATTERN.test(input.action.trim())) {
    throw new Error('authorization request action must be a canonical Action');
  }
  return {
    schemaVersion: AUTHORIZATION_REQUEST_SCHEMA_VERSION,
    action: input.action.trim(),
    selector,
    environment,
    scope: normalizeAuthorizationScope(input.scope),
    context: normalizeAuthorizationContext(input.context),
    tenant: isNonEmptyString(input.tenant) ? input.tenant.trim() : null,
  };
}
