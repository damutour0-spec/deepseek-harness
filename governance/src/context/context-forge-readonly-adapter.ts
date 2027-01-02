/**
 * EAAGP M5 预热：ContextForge 只读治理适配器（默认 OFF，纯离线契约与单测基线）。
 *
 * 设计边界与安全红线：
 *   - ADR-0019（docs/adr/0019-context-provider-vs-context-forge.md）：
 *     1) ContextForge 仅为可选只读集成适配器，不替代 EAAGP PDP/PEP，不将外部 ACL 视为 EAAGP 授权；
 *     2) 所有返回描述符显式标注 `readOnly: true`、`authoritativePdp: 'eaagp'`、`externalAclIgnored: true`；
 *     3) 默认严格 OFF（`CONTEXTFORGE_ADAPTER_ENABLED` 必须严格等于 `'true'`，且支持独立 Kill-Switch 强制关闭），
 *        关闭状态下在触达 `fetch` 之前即 fail-closed 拒绝（`fetchCalls === 0`），对 P1 与 M4 路径零影响。
 *   - 只读传输面（参考 `ghcr.io/ibm/mcp-context-forge:v1.1.4` HTTP 只读端点 `GET /health`、`GET /tools`、`GET /servers`）：
 *     1) 底层仅允许 `GET` 方法，显式拒绝任何非 `GET`（`POST`/`PUT`/`PATCH`/`DELETE` 等）；
 *     2) 强制出站 origin allowlist（`CONTEXTFORGE_ALLOWED_ORIGINS` / `allowedOrigins`）+ `redirect: 'error'` 防 SSRF；
 *     3) 强制 `AbortController` 超时、响应字节与条数上限、租户隔离 fail-closed 与零凭据回显脱敏。
 */

export const CONTEXTFORGE_ADAPTER_ENABLED_ENV = 'CONTEXTFORGE_ADAPTER_ENABLED';
export const CONTEXTFORGE_ADAPTER_KILL_SWITCH_ENV = 'CONTEXTFORGE_ADAPTER_KILL_SWITCH';
export const CONTEXTFORGE_ALLOWED_ORIGINS_ENV = 'CONTEXTFORGE_ALLOWED_ORIGINS';
export const CONTEXTFORGE_BASE_URL_ENV = 'CONTEXTFORGE_BASE_URL';
export const CONTEXTFORGE_TIMEOUT_MS_ENV = 'CONTEXTFORGE_TIMEOUT_MS';

export const CONTEXTFORGE_READONLY_ALLOWED_METHODS = Object.freeze(['GET'] as const);
export type ContextForgeReadOnlyHttpMethod = (typeof CONTEXTFORGE_READONLY_ALLOWED_METHODS)[number];

export const CONTEXTFORGE_READONLY_ENDPOINTS = Object.freeze({
  HEALTH: '/health',
  TOOLS: '/tools',
  SERVERS: '/servers',
} as const);

export const CONTEXTFORGE_READONLY_DEFAULTS = Object.freeze({
  providerRef: 'context-forge@1.1.4',
  timeoutMs: 5000,
  minTimeoutMs: 10,
  maxTimeoutMs: 30000,
  defaultLimit: 50,
  maxLimit: 200,
  maxResponseBytes: 262144,
  minResponseBytes: 1024,
  maxAllowedResponseBytes: 1048576,
  maxRawItems: 500,
  maxBaseUrlLength: 2048,
  maxPathLength: 256,
  maxIdLength: 128,
  maxNameLength: 128,
  maxDescriptionLength: 512,
  maxVersionLength: 64,
  maxTagCount: 16,
  maxTagLength: 64,
  maxServerToolIds: 64,
  maxSanitizedMessageLength: 200,
} as const);

export const CONTEXTFORGE_READONLY_ERROR_CODES = Object.freeze({
  ADAPTER_DISABLED: 'CONTEXTFORGE_ADAPTER_DISABLED',
  KILL_SWITCH_ACTIVE: 'CONTEXTFORGE_ADAPTER_KILL_SWITCH_ACTIVE',
  INVALID_INPUT: 'CONTEXTFORGE_INVALID_INPUT',
  ALLOWLIST_REQUIRED: 'CONTEXTFORGE_ALLOWLIST_REQUIRED',
  ORIGIN_NOT_ALLOWED: 'CONTEXTFORGE_ORIGIN_NOT_ALLOWED',
  METHOD_NOT_ALLOWED: 'CONTEXTFORGE_METHOD_NOT_ALLOWED',
  TENANT_ISOLATION_VIOLATION: 'CONTEXTFORGE_TENANT_ISOLATION_VIOLATION',
  UPSTREAM_TIMEOUT: 'CONTEXTFORGE_UPSTREAM_TIMEOUT',
  UPSTREAM_HTTP_ERROR: 'CONTEXTFORGE_UPSTREAM_HTTP_ERROR',
  UPSTREAM_NETWORK_ERROR: 'CONTEXTFORGE_UPSTREAM_NETWORK_ERROR',
  UPSTREAM_INVALID_PAYLOAD: 'CONTEXTFORGE_UPSTREAM_INVALID_PAYLOAD',
  UPSTREAM_UNHEALTHY: 'CONTEXTFORGE_UPSTREAM_UNHEALTHY',
  AUTH_TOKEN_ERROR: 'CONTEXTFORGE_AUTH_TOKEN_ERROR',
} as const);

export type ContextForgeReadOnlyErrorCode =
  (typeof CONTEXTFORGE_READONLY_ERROR_CODES)[keyof typeof CONTEXTFORGE_READONLY_ERROR_CODES];

export interface ContextForgeFeatureGateStatus {
  enabled: boolean;
  killSwitchActive: boolean;
  rawEnabledFlagPresent: boolean;
  reasonCode:
    | 'CONTEXTFORGE_ADAPTER_ENABLED'
    | 'CONTEXTFORGE_ADAPTER_DISABLED'
    | 'CONTEXTFORGE_ADAPTER_KILL_SWITCH_ACTIVE';
  defaultOff: true;
  authoritativePdp: 'eaagp';
}

export interface ContextForgeSanitizedLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  component: 'context-forge-readonly-adapter';
  action: 'gate' | 'health' | 'discover_tools' | 'discover_servers' | 'discover_catalog' | 'request';
  tenantId: string | null;
  endpointPath: string | null;
  httpStatus: number | null;
  latencyMs: number | null;
  outcome: 'ok' | 'degraded' | 'rejected' | 'error';
  errorCode: string | null;
  message: string;
  readOnly: true;
  authoritativePdp: 'eaagp';
}

export interface ContextForgeLogEventInput {
  level: 'info' | 'warn' | 'error';
  action: ContextForgeSanitizedLogEntry['action'];
  tenantId?: string | null;
  endpointPath?: string | null;
  httpStatus?: number | null;
  latencyMs?: number | null;
  outcome: ContextForgeSanitizedLogEntry['outcome'];
  errorCode?: string | null;
  message: string;
  timestamp?: string;
}

export interface ContextForgeReadOnlyAdapterOptions {
  /** 环境变量来源（默认 `process.env`，测试可注入隔离对象）。 */
  env?: Record<string, string | undefined>;
  /** 可选默认基地址（未提供时可由 `CONTEXTFORGE_BASE_URL` 或单次调用参数提供）。 */
  baseUrl?: string;
  /** 显式出站 origin allowlist（未提供时读取 `CONTEXTFORGE_ALLOWED_ORIGINS`）。 */
  allowedOrigins?: readonly string[] | string;
  /** 默认单次请求超时（毫秒，合法范围 10..30000）。 */
  timeoutMs?: number;
  /** 单次响应最大允许字节数（默认 256 KiB，合法范围 1 KiB..1 MiB）。 */
  maxResponseBytes?: number;
  /** 上游原始目录最大允许条数（默认 500）。 */
  maxRawItems?: number;
  /** 可选 providerRef 标识（默认 `context-forge@1.1.4`）。 */
  providerRef?: string;
  /** 可选调用方安全注入的 Bearer token 回调；绝不硬编码明文或默认读本机真实凭据路径。 */
  getAuthToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /** 可选测试/自定义 fetch 注入（默认使用 `globalThis.fetch`）。 */
  fetchImpl?: typeof fetch;
  /** 可选脱敏结构化日志回调。 */
  onLog?: (entry: ContextForgeSanitizedLogEntry) => void;
}

export interface ContextForgeReadOnlyAdapterInfo {
  kind: 'context-forge-readonly';
  providerRef: string;
  gate: ContextForgeFeatureGateStatus;
  readOnly: true;
  allowedMethods: readonly ContextForgeReadOnlyHttpMethod[];
  externalSystemCalled: false;
  failClosed: true;
  authoritativePdp: 'eaagp';
  externalAclIgnored: true;
  allowedOriginsConfigured: boolean;
  allowedOriginsCount: number;
}

export interface ContextForgeHealthInput {
  tenantId: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface ContextForgeHealthResult {
  healthy: boolean;
  httpStatus: number | null;
  upstreamVersion?: string;
  latencyMs: number;
  errorCode?: ContextForgeReadOnlyErrorCode;
  sanitizedMessage?: string;
  checkedAt: string;
  endpointPath: typeof CONTEXTFORGE_READONLY_ENDPOINTS.HEALTH;
  tenantId: string;
  providerRef: string;
  readOnly: true;
  externalSystemCalled: boolean;
  authoritativePdp: 'eaagp';
  externalAclIgnored: true;
}

export interface ContextForgeDiscoverInput {
  tenantId: string;
  baseUrl?: string;
  timeoutMs?: number;
  limit?: number;
}

export interface ContextForgeRequestInput {
  method?: string;
  path: string;
  tenantId: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface ContextForgeInputSchemaSummary {
  type: string;
  propertyCount: number;
  requiredCount: number;
}

export interface ContextForgeToolDescriptor {
  kind: 'tool';
  id: string;
  name: string;
  description: string;
  version?: string;
  gatewayId?: string;
  enabled: boolean;
  tags: string[];
  inputSchemaSummary?: ContextForgeInputSchemaSummary;
  tenantId: string;
  readOnly: true;
  authoritativePdp: 'eaagp';
  externalAclIgnored: true;
}

export interface ContextForgeServerDescriptor {
  kind: 'server';
  id: string;
  name: string;
  description: string;
  version?: string;
  enabled: boolean;
  tags: string[];
  toolIds: string[];
  tenantId: string;
  readOnly: true;
  authoritativePdp: 'eaagp';
  externalAclIgnored: true;
}

export interface ContextForgeDiscoverToolsResult {
  tenantId: string;
  providerRef: string;
  endpointPath: typeof CONTEXTFORGE_READONLY_ENDPOINTS.TOOLS;
  items: ContextForgeToolDescriptor[];
  totalUpstreamCount: number;
  truncated: boolean;
  latencyMs: number;
  fetchedAt: string;
  readOnly: true;
  externalSystemCalled: true;
  authoritativePdp: 'eaagp';
  externalAclIgnored: true;
}

export interface ContextForgeDiscoverServersResult {
  tenantId: string;
  providerRef: string;
  endpointPath: typeof CONTEXTFORGE_READONLY_ENDPOINTS.SERVERS;
  items: ContextForgeServerDescriptor[];
  totalUpstreamCount: number;
  truncated: boolean;
  latencyMs: number;
  fetchedAt: string;
  readOnly: true;
  externalSystemCalled: true;
  authoritativePdp: 'eaagp';
  externalAclIgnored: true;
}

export interface ContextForgeCatalogResult {
  tenantId: string;
  providerRef: string;
  tools: ContextForgeToolDescriptor[];
  servers: ContextForgeServerDescriptor[];
  totalCount: number;
  truncated: boolean;
  fetchedAt: string;
  readOnly: true;
  externalSystemCalled: true;
  authoritativePdp: 'eaagp';
  externalAclIgnored: true;
}

export interface ContextForgeReadOnlyAdapter {
  readonly providerRef: string;
  describe(): ContextForgeReadOnlyAdapterInfo;
  checkHealth(input: ContextForgeHealthInput): Promise<ContextForgeHealthResult>;
  discoverTools(input: ContextForgeDiscoverInput): Promise<ContextForgeDiscoverToolsResult>;
  discoverServers(input: ContextForgeDiscoverInput): Promise<ContextForgeDiscoverServersResult>;
  discoverCatalog(input: ContextForgeDiscoverInput): Promise<ContextForgeCatalogResult>;
  requestReadOnly(input: ContextForgeRequestInput): Promise<{
    httpStatus: number;
    latencyMs: number;
    payload: unknown;
    endpointPath: string;
    readOnly: true;
    externalSystemCalled: true;
    authoritativePdp: 'eaagp';
  }>;
}

const TENANT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const ASCII_CONTROL_OR_WS_PATTERN = /[\u0000-\u001f\u007f\s]/;
const ASCII_CONTROL_PATTERN = /[\u0000-\u001f\u007f]/g;
const HEALTHY_STATUS_VALUES = new Set(['ok', 'healthy', 'pass', 'up', 'ready']);
const UNHEALTHY_STATUS_VALUES = new Set(['fail', 'failed', 'unhealthy', 'down', 'error', 'degraded']);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 对任意文本执行严格凭据脱敏：移除运行时注入的哨兵 token、Bearer/Basic、
 * `Authorization` 头明文、URL 内嵌凭据、JWT 与常见 key=value 秘密片段。
 */
export function sanitizeContextForgeText(
  input: unknown,
  extraSecrets: readonly string[] = [],
  maxLength: number = CONTEXTFORGE_READONLY_DEFAULTS.maxSanitizedMessageLength,
): string {
  let text = typeof input === 'string' ? input : String(input ?? '');
  text = text.replace(ASCII_CONTROL_PATTERN, ' ');

  for (const rawSecret of extraSecrets) {
    if (typeof rawSecret !== 'string') continue;
    const trimmed = rawSecret.trim();
    if (!trimmed) continue;
    const variants = new Set<string>([rawSecret, trimmed]);
    try {
      variants.add(encodeURIComponent(trimmed));
    } catch {
      // ignore invalid surrogate sequences
    }
    for (const variant of variants) {
      if (variant.length >= 3) {
        text = text.replace(new RegExp(escapeRegExp(variant), 'g'), '[REDACTED]');
      }
    }
  }

  // 先清除含 Authorization 头名称及值的片段，保证不出现 Authorization 明文
  text = text.replace(/authorization\s*[:=]\s*(?:bearer\s+|basic\s+)?[^\r\n,;}"']+/gi, '[REDACTED_AUTH_HEADER]');
  text = text.replace(/\bauthorization\b/gi, '[REDACTED_AUTH_HEADER]');
  text = text.replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 [REDACTED]');
  text = text.replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_JWT]');
  text = text.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s@]+)@/g, '$1[REDACTED]@');
  text = text.replace(
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|credential|jwt)\s*[:=]\s*["']?[^\s,"'&;}\]]+/gi,
    '$1=[REDACTED]',
  );

  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > maxLength) {
    return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
  }
  return text;
}

function sanitizeDetails(
  details: Record<string, unknown> | undefined,
  extraSecrets: readonly string[] = [],
): Readonly<Record<string, unknown>> | undefined {
  if (!details) return undefined;
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    if (/^(authorization|token|secret|password|passwd|apikey|api_key|credential|headers|body|rawBody)$/i.test(key)) {
      continue;
    }
    if (typeof value === 'string') {
      sanitized[key] = sanitizeContextForgeText(value, extraSecrets);
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      sanitized[key] = value;
    }
  }
  return Object.freeze(sanitized);
}

/** 统一脱敏错误类型（不回显任何 token / Authorization / 上游敏感 body）。 */
export class ContextForgeReadOnlyError extends Error {
  readonly status: number;
  readonly code: ContextForgeReadOnlyErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly externalSystemCalled: boolean;
  readonly readOnly = true as const;
  readonly authoritativePdp = 'eaagp' as const;

  constructor(
    status: number,
    code: ContextForgeReadOnlyErrorCode,
    message: string,
    options: {
      details?: Record<string, unknown>;
      externalSystemCalled?: boolean;
      extraSecrets?: readonly string[];
    } = {},
  ) {
    super(sanitizeContextForgeText(message, options.extraSecrets));
    this.name = 'ContextForgeReadOnlyError';
    this.status = status;
    this.code = code;
    this.details = sanitizeDetails(options.details, options.extraSecrets);
    this.externalSystemCalled = options.externalSystemCalled === true;
  }
}

/** 生成严格脱敏的结构化日志条目（供上层统一日志器消费）。 */
export function formatContextForgeLogEntry(
  input: ContextForgeLogEventInput,
  extraSecrets: readonly string[] = [],
): ContextForgeSanitizedLogEntry {
  return Object.freeze({
    timestamp: input.timestamp ?? new Date().toISOString(),
    level: input.level,
    component: 'context-forge-readonly-adapter' as const,
    action: input.action,
    tenantId: input.tenantId ? sanitizeContextForgeText(input.tenantId, extraSecrets, 128) : null,
    endpointPath: input.endpointPath ? sanitizeContextForgeText(input.endpointPath, extraSecrets, 256) : null,
    httpStatus: typeof input.httpStatus === 'number' && Number.isFinite(input.httpStatus) ? input.httpStatus : null,
    latencyMs: typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs) ? Math.max(0, Math.round(input.latencyMs)) : null,
    outcome: input.outcome,
    errorCode: input.errorCode ? sanitizeContextForgeText(input.errorCode, extraSecrets, 96) : null,
    message: sanitizeContextForgeText(input.message, extraSecrets),
    readOnly: true as const,
    authoritativePdp: 'eaagp' as const,
  });
}

/**
 * 评估默认 OFF 开关与独立 Kill-Switch（严格 fail-closed）：
 *   1) `CONTEXTFORGE_ADAPTER_KILL_SWITCH` 为 `'true'`（忽略大小写与首尾空白）时优先强制关闭；
 *   2) `CONTEXTFORGE_ADAPTER_ENABLED` 必须严格等于 `'true'` 才允许启用；
 *      未设置、空串、`'false'`、`'1'`、`'yes'`、`'TRUE'`、`' true '` 一律视为关闭。
 */
export function evaluateContextForgeFeatureGate(
  env: Record<string, string | undefined> = process.env,
): ContextForgeFeatureGateStatus {
  const rawKillSwitch = env[CONTEXTFORGE_ADAPTER_KILL_SWITCH_ENV];
  const killSwitchActive = String(rawKillSwitch ?? '').trim().toLowerCase() === 'true';
  const rawEnabled = env[CONTEXTFORGE_ADAPTER_ENABLED_ENV];
  const rawEnabledFlagPresent = rawEnabled !== undefined && rawEnabled !== '';

  if (killSwitchActive) {
    return Object.freeze({
      enabled: false,
      killSwitchActive: true,
      rawEnabledFlagPresent,
      reasonCode: CONTEXTFORGE_READONLY_ERROR_CODES.KILL_SWITCH_ACTIVE,
      defaultOff: true as const,
      authoritativePdp: 'eaagp' as const,
    });
  }

  if (rawEnabled === 'true') {
    return Object.freeze({
      enabled: true,
      killSwitchActive: false,
      rawEnabledFlagPresent: true,
      reasonCode: 'CONTEXTFORGE_ADAPTER_ENABLED' as const,
      defaultOff: true as const,
      authoritativePdp: 'eaagp' as const,
    });
  }

  return Object.freeze({
    enabled: false,
    killSwitchActive: false,
    rawEnabledFlagPresent,
    reasonCode: CONTEXTFORGE_READONLY_ERROR_CODES.ADAPTER_DISABLED,
    defaultOff: true as const,
    authoritativePdp: 'eaagp' as const,
  });
}

/** 底层传输方法白名单守卫：仅允许精确 `'GET'`。 */
export function assertReadOnlyHttpMethod(method: unknown): ContextForgeReadOnlyHttpMethod {
  if (method !== 'GET') {
    throw new ContextForgeReadOnlyError(
      405,
      CONTEXTFORGE_READONLY_ERROR_CODES.METHOD_NOT_ALLOWED,
      'ContextForge read-only adapter only permits HTTP GET requests',
      {
        details: {
          allowedMethods: 'GET',
          rejectedMethod: typeof method === 'string' ? method.slice(0, 16) : 'invalid',
        },
        externalSystemCalled: false,
      },
    );
  }
  return 'GET';
}

/** 严格校验 `tenantId`（非空且满足安全标识符正则，禁止路径穿越）。 */
export function validateTenantId(tenantId: unknown): string {
  if (typeof tenantId !== 'string') {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'tenantId is required and must be a non-empty string',
      { details: { field: 'tenantId' }, externalSystemCalled: false },
    );
  }
  const trimmed = tenantId.trim();
  if (!trimmed || !TENANT_ID_PATTERN.test(trimmed) || trimmed.includes('..')) {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'tenantId does not match the allowed safe identifier pattern',
      { details: { field: 'tenantId' }, externalSystemCalled: false },
    );
  }
  return trimmed;
}

/** 严格校验 `baseUrl`：仅 `http:`/`https:`，禁止内嵌凭据、查询串、fragment 与路径穿越。 */
export function validateBaseUrl(baseUrl: unknown): URL {
  if (typeof baseUrl !== 'string') {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'baseUrl is required and must be a valid http(s) URL',
      { details: { field: 'baseUrl' }, externalSystemCalled: false },
    );
  }
  const trimmed = baseUrl.trim();
  if (
    !trimmed
    || trimmed.length > CONTEXTFORGE_READONLY_DEFAULTS.maxBaseUrlLength
    || ASCII_CONTROL_OR_WS_PATTERN.test(trimmed)
  ) {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'baseUrl must be a non-empty URL without whitespace or control characters',
      { details: { field: 'baseUrl' }, externalSystemCalled: false },
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'baseUrl is not a valid URL',
      { details: { field: 'baseUrl' }, externalSystemCalled: false },
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'baseUrl must use http: or https: scheme',
      { details: { field: 'baseUrl', protocol: parsed.protocol }, externalSystemCalled: false },
    );
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'baseUrl must not embed username or password credentials',
      { details: { field: 'baseUrl' }, externalSystemCalled: false },
    );
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'baseUrl must not contain query string or fragment',
      { details: { field: 'baseUrl' }, externalSystemCalled: false },
    );
  }
  const authorityEnd = trimmed.indexOf('://');
  const rawAfterScheme = authorityEnd >= 0 ? trimmed.slice(authorityEnd + 3) : trimmed;
  const rawPathStart = rawAfterScheme.indexOf('/');
  const rawPath = rawPathStart >= 0 ? rawAfterScheme.slice(rawPathStart) : '';
  if (
    parsed.pathname.split('/').includes('..')
    || rawPath.split('/').some((seg) => seg === '..' || /^%2e%2e$/i.test(seg))
  ) {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'baseUrl pathname must not contain path traversal segments',
      { details: { field: 'baseUrl' }, externalSystemCalled: false },
    );
  }
  return parsed;
}

/** 解析并严格校验出站 origin allowlist（每项必须为纯 `http(s)://host[:port]` origin）。 */
export function parseAllowedOrigins(input: readonly string[] | string | undefined): Set<string> {
  const result = new Set<string>();
  if (input === undefined) return result;
  const entries = typeof input === 'string'
    ? input.split(',').map((item) => item.trim()).filter(Boolean)
    : Array.isArray(input)
      ? input.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
      : null;

  if (entries === null) {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'allowedOrigins must be a comma-separated string or string array',
      { details: { field: 'allowedOrigins' }, externalSystemCalled: false },
    );
  }

  for (const entry of entries) {
    const parsed = validateBaseUrl(entry);
    if (parsed.pathname !== '/' && parsed.pathname !== '') {
      throw new ContextForgeReadOnlyError(
        422,
        CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
        'allowedOrigins entries must specify origin only without path segments',
        { details: { field: 'allowedOrigins' }, externalSystemCalled: false },
      );
    }
    result.add(parsed.origin);
  }
  return result;
}

/** 校验目标 `baseUrl` 的 origin 精确命中出站 allowlist（未配置或未命中一律 fail-closed 403）。 */
export function assertOutboundOriginAllowed(
  baseUrl: unknown,
  allowedOrigins: readonly string[] | string | ReadonlySet<string> | undefined,
): URL {
  const parsedBase = validateBaseUrl(baseUrl);
  const allowSet = allowedOrigins instanceof Set
    ? allowedOrigins
    : parseAllowedOrigins(allowedOrigins as readonly string[] | string | undefined);

  if (allowSet.size === 0) {
    throw new ContextForgeReadOnlyError(
      403,
      CONTEXTFORGE_READONLY_ERROR_CODES.ALLOWLIST_REQUIRED,
      'ContextForge outbound allowlist (CONTEXTFORGE_ALLOWED_ORIGINS) is required and must not be empty',
      { details: { field: 'allowedOrigins' }, externalSystemCalled: false },
    );
  }
  if (!allowSet.has(parsedBase.origin)) {
    throw new ContextForgeReadOnlyError(
      403,
      CONTEXTFORGE_READONLY_ERROR_CODES.ORIGIN_NOT_ALLOWED,
      'ContextForge target origin is not permitted by outbound allowlist',
      { details: { origin: parsedBase.origin }, externalSystemCalled: false },
    );
  }
  return parsedBase;
}

function validateTimeoutMs(value: unknown, fallbackMs: number): number {
  const candidate = value === undefined ? fallbackMs : value;
  if (
    typeof candidate !== 'number'
    || !Number.isInteger(candidate)
    || candidate < CONTEXTFORGE_READONLY_DEFAULTS.minTimeoutMs
    || candidate > CONTEXTFORGE_READONLY_DEFAULTS.maxTimeoutMs
  ) {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      `timeoutMs must be an integer between ${CONTEXTFORGE_READONLY_DEFAULTS.minTimeoutMs} and ${CONTEXTFORGE_READONLY_DEFAULTS.maxTimeoutMs}`,
      { details: { field: 'timeoutMs' }, externalSystemCalled: false },
    );
  }
  return candidate;
}

function validateLimit(value: unknown): number {
  const candidate = value === undefined ? CONTEXTFORGE_READONLY_DEFAULTS.defaultLimit : value;
  if (
    typeof candidate !== 'number'
    || !Number.isInteger(candidate)
    || candidate < 1
    || candidate > CONTEXTFORGE_READONLY_DEFAULTS.maxLimit
  ) {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      `limit must be an integer between 1 and ${CONTEXTFORGE_READONLY_DEFAULTS.maxLimit}`,
      { details: { field: 'limit' }, externalSystemCalled: false },
    );
  }
  return candidate;
}

function validateEndpointPath(path: unknown): string {
  if (typeof path !== 'string') {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'endpoint path must be a relative path starting with /',
      { details: { field: 'path' }, externalSystemCalled: false },
    );
  }
  const trimmed = path.trim();
  if (
    !trimmed.startsWith('/')
    || trimmed.startsWith('//')
    || trimmed.length > CONTEXTFORGE_READONLY_DEFAULTS.maxPathLength
    || trimmed.includes('..')
    || /%2e%2e/i.test(trimmed)
    || trimmed.includes('://')
    || trimmed.includes('\\')
    || trimmed.includes('#')
    || ASCII_CONTROL_OR_WS_PATTERN.test(trimmed)
  ) {
    throw new ContextForgeReadOnlyError(
      422,
      CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      'endpoint path is invalid or contains forbidden traversal/scheme characters',
      { details: { field: 'path' }, externalSystemCalled: false },
    );
  }
  return trimmed;
}

function buildTargetUrl(base: URL, endpointPath: string): URL {
  const basePath = base.pathname.endsWith('/') ? base.pathname.slice(0, -1) : base.pathname;
  const combined = `${base.origin}${basePath}${endpointPath}`;
  const target = new URL(combined);
  if (target.origin !== base.origin) {
    throw new ContextForgeReadOnlyError(
      403,
      CONTEXTFORGE_READONLY_ERROR_CODES.ORIGIN_NOT_ALLOWED,
      'resolved endpoint URL escaped allowed origin',
      { externalSystemCalled: false },
    );
  }
  return target;
}

function parseEnvTimeoutMs(env: Record<string, string | undefined>): number {
  const raw = env[CONTEXTFORGE_TIMEOUT_MS_ENV];
  if (raw === undefined || raw.trim() === '') return CONTEXTFORGE_READONLY_DEFAULTS.timeoutMs;
  const parsed = Number(raw.trim());
  return validateTimeoutMs(parsed, CONTEXTFORGE_READONLY_DEFAULTS.timeoutMs);
}

function normalizeBoundedString(
  raw: unknown,
  maxLength: number,
  extraSecrets: readonly string[],
): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = sanitizeContextForgeText(raw, extraSecrets, maxLength);
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeStringArray(
  raw: unknown,
  maxCount: number,
  maxItemLength: number,
  extraSecrets: readonly string[],
): string[] {
  if (!Array.isArray(raw)) return [];
  const items: string[] = [];
  for (const entry of raw) {
    if (items.length >= maxCount) break;
    if (typeof entry !== 'string' && typeof entry !== 'number') continue;
    const cleaned = sanitizeContextForgeText(String(entry), extraSecrets, maxItemLength);
    if (cleaned) items.push(cleaned);
  }
  return items;
}

function extractExplicitTenant(record: Record<string, unknown>): { present: boolean; value: string | null } {
  const candidates: unknown[] = [];
  if ('tenantId' in record && record.tenantId !== undefined && record.tenantId !== null) {
    candidates.push(record.tenantId);
  }
  if ('tenant_id' in record && record.tenant_id !== undefined && record.tenant_id !== null) {
    candidates.push(record.tenant_id);
  }
  if (isPlainObject(record.metadata)) {
    if ('tenantId' in record.metadata && record.metadata.tenantId !== undefined && record.metadata.tenantId !== null) {
      candidates.push(record.metadata.tenantId);
    }
    if ('tenant_id' in record.metadata && record.metadata.tenant_id !== undefined && record.metadata.tenant_id !== null) {
      candidates.push(record.metadata.tenant_id);
    }
  }
  if (candidates.length === 0) return { present: false, value: null };
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate.trim().length === 0) {
      return { present: true, value: null };
    }
  }
  const normalized = (candidates as string[]).map((item) => item.trim());
  const first = normalized[0];
  if (normalized.some((item) => item !== first)) {
    return { present: true, value: null };
  }
  return { present: true, value: first };
}

function assertTenantMatch(
  record: Record<string, unknown>,
  expectedTenantId: string,
  contextLabel: string,
  onViolation: () => void,
): void {
  const tenant = extractExplicitTenant(record);
  if (!tenant.present) return;
  if (tenant.value !== expectedTenantId) {
    onViolation();
    throw new ContextForgeReadOnlyError(
      403,
      CONTEXTFORGE_READONLY_ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      `ContextForge ${contextLabel} contains metadata belonging to a different or invalid tenant; rejected fail-closed`,
      {
        details: { expectedTenantId },
        externalSystemCalled: true,
      },
    );
  }
}

function extractUpstreamArray(
  payload: unknown,
  primaryKey: 'tools' | 'servers',
  expectedTenantId: string,
  onTenantViolation: () => void,
): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!isPlainObject(payload)) {
    throw new ContextForgeReadOnlyError(
      502,
      CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
      `ContextForge ${primaryKey} payload must be a JSON array or envelope object`,
      { externalSystemCalled: true },
    );
  }
  assertTenantMatch(payload, expectedTenantId, `${primaryKey} envelope`, onTenantViolation);
  const candidate = payload[primaryKey] ?? payload.items ?? payload.data;
  if (!Array.isArray(candidate)) {
    throw new ContextForgeReadOnlyError(
      502,
      CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
      `ContextForge ${primaryKey} envelope is missing a valid array field`,
      { externalSystemCalled: true },
    );
  }
  return candidate;
}

function summarizeInputSchema(rawSchema: unknown): ContextForgeInputSchemaSummary | undefined {
  if (!isPlainObject(rawSchema)) return undefined;
  const schemaType = typeof rawSchema.type === 'string' ? rawSchema.type.slice(0, 32) : 'object';
  const properties = isPlainObject(rawSchema.properties) ? Object.keys(rawSchema.properties).length : 0;
  const required = Array.isArray(rawSchema.required) ? rawSchema.required.length : 0;
  return {
    type: schemaType,
    propertyCount: properties,
    requiredCount: required,
  };
}

function normalizeToolDescriptor(
  rawItem: unknown,
  tenantId: string,
  extraSecrets: readonly string[],
  onTenantViolation: () => void,
): ContextForgeToolDescriptor {
  if (!isPlainObject(rawItem)) {
    throw new ContextForgeReadOnlyError(
      502,
      CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
      'ContextForge tool catalog item must be a JSON object',
      { externalSystemCalled: true, extraSecrets },
    );
  }
  assertTenantMatch(rawItem, tenantId, 'tool item', onTenantViolation);

  const rawId = typeof rawItem.id === 'number' ? String(rawItem.id) : rawItem.id;
  const id = normalizeBoundedString(rawId, CONTEXTFORGE_READONLY_DEFAULTS.maxIdLength, extraSecrets);
  const name = normalizeBoundedString(rawItem.name, CONTEXTFORGE_READONLY_DEFAULTS.maxNameLength, extraSecrets);
  if (!id || !name) {
    throw new ContextForgeReadOnlyError(
      502,
      CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
      'ContextForge tool catalog item is missing required id or name',
      { externalSystemCalled: true, extraSecrets },
    );
  }

  const description = normalizeBoundedString(
    rawItem.description,
    CONTEXTFORGE_READONLY_DEFAULTS.maxDescriptionLength,
    extraSecrets,
  ) ?? '';
  const version = normalizeBoundedString(rawItem.version, CONTEXTFORGE_READONLY_DEFAULTS.maxVersionLength, extraSecrets);
  const gatewayId = normalizeBoundedString(
    rawItem.gatewayId ?? rawItem.gateway_id,
    CONTEXTFORGE_READONLY_DEFAULTS.maxIdLength,
    extraSecrets,
  );
  const enabled = rawItem.enabled !== false && rawItem.isActive !== false && rawItem.is_active !== false;
  const tags = normalizeStringArray(
    rawItem.tags,
    CONTEXTFORGE_READONLY_DEFAULTS.maxTagCount,
    CONTEXTFORGE_READONLY_DEFAULTS.maxTagLength,
    extraSecrets,
  );
  const inputSchemaSummary = summarizeInputSchema(rawItem.inputSchema ?? rawItem.input_schema);

  return {
    kind: 'tool',
    id,
    name,
    description,
    ...(version ? { version } : {}),
    ...(gatewayId ? { gatewayId } : {}),
    enabled,
    tags,
    ...(inputSchemaSummary ? { inputSchemaSummary } : {}),
    tenantId,
    readOnly: true,
    authoritativePdp: 'eaagp',
    externalAclIgnored: true,
  };
}

function normalizeServerDescriptor(
  rawItem: unknown,
  tenantId: string,
  extraSecrets: readonly string[],
  onTenantViolation: () => void,
): ContextForgeServerDescriptor {
  if (!isPlainObject(rawItem)) {
    throw new ContextForgeReadOnlyError(
      502,
      CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
      'ContextForge server catalog item must be a JSON object',
      { externalSystemCalled: true, extraSecrets },
    );
  }
  assertTenantMatch(rawItem, tenantId, 'server item', onTenantViolation);

  const rawId = typeof rawItem.id === 'number' ? String(rawItem.id) : rawItem.id;
  const id = normalizeBoundedString(rawId, CONTEXTFORGE_READONLY_DEFAULTS.maxIdLength, extraSecrets);
  const name = normalizeBoundedString(rawItem.name, CONTEXTFORGE_READONLY_DEFAULTS.maxNameLength, extraSecrets);
  if (!id || !name) {
    throw new ContextForgeReadOnlyError(
      502,
      CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
      'ContextForge server catalog item is missing required id or name',
      { externalSystemCalled: true, extraSecrets },
    );
  }

  const description = normalizeBoundedString(
    rawItem.description,
    CONTEXTFORGE_READONLY_DEFAULTS.maxDescriptionLength,
    extraSecrets,
  ) ?? '';
  const version = normalizeBoundedString(rawItem.version, CONTEXTFORGE_READONLY_DEFAULTS.maxVersionLength, extraSecrets);
  const enabled = rawItem.enabled !== false && rawItem.isActive !== false && rawItem.is_active !== false;
  const tags = normalizeStringArray(
    rawItem.tags,
    CONTEXTFORGE_READONLY_DEFAULTS.maxTagCount,
    CONTEXTFORGE_READONLY_DEFAULTS.maxTagLength,
    extraSecrets,
  );
  const toolIds = normalizeStringArray(
    rawItem.associatedTools ?? rawItem.associated_tools ?? rawItem.toolIds ?? rawItem.tool_ids,
    CONTEXTFORGE_READONLY_DEFAULTS.maxServerToolIds,
    CONTEXTFORGE_READONLY_DEFAULTS.maxIdLength,
    extraSecrets,
  );

  return {
    kind: 'server',
    id,
    name,
    description,
    ...(version ? { version } : {}),
    enabled,
    tags,
    toolIds,
    tenantId,
    readOnly: true,
    authoritativePdp: 'eaagp',
    externalAclIgnored: true,
  };
}

class DefaultContextForgeReadOnlyAdapter implements ContextForgeReadOnlyAdapter {
  readonly providerRef: string;
  readonly #env: Record<string, string | undefined>;
  readonly #defaultBaseUrl?: string;
  readonly #allowedOriginsOption?: readonly string[] | string;
  readonly #defaultTimeoutMsOption?: number;
  readonly #maxResponseBytes: number;
  readonly #maxRawItems: number;
  readonly #getAuthToken?: () => string | null | undefined | Promise<string | null | undefined>;
  readonly #fetchImpl?: typeof fetch;
  readonly #onLog?: (entry: ContextForgeSanitizedLogEntry) => void;

  constructor(options: ContextForgeReadOnlyAdapterOptions = {}) {
    this.providerRef = (options.providerRef ?? CONTEXTFORGE_READONLY_DEFAULTS.providerRef).trim()
      || CONTEXTFORGE_READONLY_DEFAULTS.providerRef;
    this.#env = options.env ?? process.env;
    this.#defaultBaseUrl = options.baseUrl;
    this.#allowedOriginsOption = options.allowedOrigins;
    this.#defaultTimeoutMsOption = options.timeoutMs;
    this.#maxResponseBytes = options.maxResponseBytes ?? CONTEXTFORGE_READONLY_DEFAULTS.maxResponseBytes;
    if (
      !Number.isInteger(this.#maxResponseBytes)
      || this.#maxResponseBytes < CONTEXTFORGE_READONLY_DEFAULTS.minResponseBytes
      || this.#maxResponseBytes > CONTEXTFORGE_READONLY_DEFAULTS.maxAllowedResponseBytes
    ) {
      throw new ContextForgeReadOnlyError(
        422,
        CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
        `maxResponseBytes must be an integer between ${CONTEXTFORGE_READONLY_DEFAULTS.minResponseBytes} and ${CONTEXTFORGE_READONLY_DEFAULTS.maxAllowedResponseBytes}`,
        { details: { field: 'maxResponseBytes' }, externalSystemCalled: false },
      );
    }
    this.#maxRawItems = options.maxRawItems ?? CONTEXTFORGE_READONLY_DEFAULTS.maxRawItems;
    if (!Number.isInteger(this.#maxRawItems) || this.#maxRawItems < 1 || this.#maxRawItems > 5000) {
      throw new ContextForgeReadOnlyError(
        422,
        CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
        'maxRawItems must be an integer between 1 and 5000',
        { details: { field: 'maxRawItems' }, externalSystemCalled: false },
      );
    }
    this.#getAuthToken = options.getAuthToken;
    this.#fetchImpl = options.fetchImpl;
    this.#onLog = options.onLog;
  }

  #emitLog(input: ContextForgeLogEventInput, extraSecrets: readonly string[] = []): void {
    if (!this.#onLog) return;
    try {
      this.#onLog(formatContextForgeLogEntry(input, extraSecrets));
    } catch {
      // 日志回调异常不得影响主流程或泄露凭据
    }
  }

  #resolveAllowedOriginsRaw(): readonly string[] | string | undefined {
    if (this.#allowedOriginsOption !== undefined) return this.#allowedOriginsOption;
    return this.#env[CONTEXTFORGE_ALLOWED_ORIGINS_ENV];
  }

  #assertEnabledGate(action: ContextForgeSanitizedLogEntry['action'], tenantId: string | null): void {
    const gate = evaluateContextForgeFeatureGate(this.#env);
    if (!gate.enabled) {
      const code = gate.killSwitchActive
        ? CONTEXTFORGE_READONLY_ERROR_CODES.KILL_SWITCH_ACTIVE
        : CONTEXTFORGE_READONLY_ERROR_CODES.ADAPTER_DISABLED;
      const message = gate.killSwitchActive
        ? 'ContextForge read-only adapter is force-disabled by CONTEXTFORGE_ADAPTER_KILL_SWITCH'
        : 'ContextForge read-only adapter is disabled by default (CONTEXTFORGE_ADAPTER_ENABLED must strictly equal true)';
      this.#emitLog({
        level: 'warn',
        action,
        tenantId,
        outcome: 'rejected',
        errorCode: code,
        message,
      });
      throw new ContextForgeReadOnlyError(503, code, message, { externalSystemCalled: false });
    }
  }

  #resolveDefaultTimeoutMs(): number {
    if (this.#defaultTimeoutMsOption !== undefined) {
      return validateTimeoutMs(this.#defaultTimeoutMsOption, CONTEXTFORGE_READONLY_DEFAULTS.timeoutMs);
    }
    return parseEnvTimeoutMs(this.#env);
  }

  async #resolveAuthToken(): Promise<string | null> {
    if (!this.#getAuthToken) return null;
    try {
      const token = await this.#getAuthToken();
      if (token === null || token === undefined || token === '') return null;
      if (typeof token !== 'string' || ASCII_CONTROL_OR_WS_PATTERN.test(token)) {
        throw new Error('invalid token shape');
      }
      return token;
    } catch {
      throw new ContextForgeReadOnlyError(
        503,
        CONTEXTFORGE_READONLY_ERROR_CODES.AUTH_TOKEN_ERROR,
        'failed to resolve ContextForge authentication token',
        { externalSystemCalled: false },
      );
    }
  }

  describe(): ContextForgeReadOnlyAdapterInfo {
    const gate = evaluateContextForgeFeatureGate(this.#env);
    let allowedOriginsCount = 0;
    try {
      allowedOriginsCount = parseAllowedOrigins(this.#resolveAllowedOriginsRaw()).size;
    } catch {
      allowedOriginsCount = 0;
    }
    return Object.freeze({
      kind: 'context-forge-readonly' as const,
      providerRef: this.providerRef,
      gate,
      readOnly: true as const,
      allowedMethods: CONTEXTFORGE_READONLY_ALLOWED_METHODS,
      externalSystemCalled: false as const,
      failClosed: true as const,
      authoritativePdp: 'eaagp' as const,
      externalAclIgnored: true as const,
      allowedOriginsConfigured: allowedOriginsCount > 0,
      allowedOriginsCount,
    });
  }

  async #executeReadOnlyGet(
    action: ContextForgeSanitizedLogEntry['action'],
    input: {
      method?: string;
      path: string;
      tenantId: string;
      baseUrl?: string;
      timeoutMs?: number;
    },
  ): Promise<{
    httpStatus: number;
    latencyMs: number;
    payload: unknown;
    endpointPath: string;
    tenantId: string;
    activeSecrets: string[];
  }> {
    // 1) 开关与 Kill-Switch 永远最先执行（保证关闭时零网络）
    this.#assertEnabledGate(action, typeof input?.tenantId === 'string' ? input.tenantId.slice(0, 128) : null);

    // 2) 传输层方法白名单：严禁任何非 GET
    const method = assertReadOnlyHttpMethod(input.method ?? 'GET');

    // 3) 严格入参校验（先于网络调用）
    const tenantId = validateTenantId(input.tenantId);
    const endpointPath = validateEndpointPath(input.path);
    const timeoutMs = validateTimeoutMs(input.timeoutMs, this.#resolveDefaultTimeoutMs());
    const effectiveBaseUrl = input.baseUrl ?? this.#defaultBaseUrl ?? this.#env[CONTEXTFORGE_BASE_URL_ENV];

    // 4) 出站 origin allowlist 与 SSRF 守卫（先于网络调用）
    const parsedBaseUrl = assertOutboundOriginAllowed(effectiveBaseUrl, this.#resolveAllowedOriginsRaw());
    const targetUrl = buildTargetUrl(parsedBaseUrl, endpointPath);

    // 5) 可选认证 token（仅通过调用方回调安全注入，不硬编码、不默认读本地路径）
    const authToken = await this.#resolveAuthToken();
    const activeSecrets = authToken ? [authToken] : [];

    const fetchFn = this.#fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new ContextForgeReadOnlyError(
        503,
        CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_NETWORK_ERROR,
        'fetch implementation is unavailable in current runtime',
        { externalSystemCalled: false, extraSecrets: activeSecrets },
      );
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('ContextForge read-only request timeout'));
    }, timeoutMs);

    const startedAt = Date.now();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-EAAGP-Tenant-Id': tenantId,
      'X-EAAGP-ReadOnly': 'true',
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    let response: Response;
    try {
      response = await fetchFn(targetUrl.toString(), {
        method,
        redirect: 'error',
        signal: controller.signal,
        headers,
      });
    } catch (error: unknown) {
      clearTimeout(timer);
      const latencyMs = Math.max(0, Date.now() - startedAt);
      const isTimeout = timedOut
        || controller.signal.aborted
        || (error instanceof Error && error.name === 'AbortError');
      if (isTimeout) {
        this.#emitLog({
          level: 'warn',
          action,
          tenantId,
          endpointPath,
          httpStatus: null,
          latencyMs,
          outcome: 'error',
          errorCode: CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_TIMEOUT,
          message: `ContextForge ${endpointPath} request timed out after ${timeoutMs}ms`,
        }, activeSecrets);
        throw new ContextForgeReadOnlyError(
          504,
          CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_TIMEOUT,
          `ContextForge ${endpointPath} request timed out after ${timeoutMs}ms`,
          { details: { endpointPath, timeoutMs }, externalSystemCalled: true, extraSecrets: activeSecrets },
        );
      }
      const rawMsg = error instanceof Error ? error.message : String(error ?? 'network error');
      const safeMsg = sanitizeContextForgeText(rawMsg, activeSecrets);
      this.#emitLog({
        level: 'error',
        action,
        tenantId,
        endpointPath,
        httpStatus: null,
        latencyMs,
        outcome: 'error',
        errorCode: CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_NETWORK_ERROR,
        message: `ContextForge ${endpointPath} request failed: ${safeMsg}`,
      }, activeSecrets);
      throw new ContextForgeReadOnlyError(
        503,
        CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_NETWORK_ERROR,
        `ContextForge ${endpointPath} request failed: ${safeMsg}`,
        { details: { endpointPath }, externalSystemCalled: true, extraSecrets: activeSecrets },
      );
    }

    try {
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (response.status < 200 || response.status >= 300) {
        // 严禁把非 2xx 上游原始响应 body 回显到错误或日志中
        this.#emitLog({
          level: 'warn',
          action,
          tenantId,
          endpointPath,
          httpStatus: response.status,
          latencyMs,
          outcome: 'error',
          errorCode: CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_HTTP_ERROR,
          message: `ContextForge ${endpointPath} returned HTTP ${response.status}`,
        }, activeSecrets);
        throw new ContextForgeReadOnlyError(
          502,
          CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_HTTP_ERROR,
          `ContextForge ${endpointPath} returned non-2xx HTTP status ${response.status}`,
          {
            details: { endpointPath, httpStatus: response.status },
            externalSystemCalled: true,
            extraSecrets: activeSecrets,
          },
        );
      }

      const contentLengthHeader = response.headers?.get?.('content-length');
      if (contentLengthHeader) {
        const declaredBytes = Number(contentLengthHeader);
        if (Number.isFinite(declaredBytes) && declaredBytes > this.#maxResponseBytes) {
          throw new ContextForgeReadOnlyError(
            502,
            CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
            `ContextForge ${endpointPath} response exceeds maximum allowed size`,
            {
              details: { endpointPath, maxResponseBytes: this.#maxResponseBytes },
              externalSystemCalled: true,
              extraSecrets: activeSecrets,
            },
          );
        }
      }

      const rawText = await response.text();
      if (Buffer.byteLength(rawText, 'utf8') > this.#maxResponseBytes) {
        throw new ContextForgeReadOnlyError(
          502,
          CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
          `ContextForge ${endpointPath} response exceeds maximum allowed size`,
          {
            details: { endpointPath, maxResponseBytes: this.#maxResponseBytes },
            externalSystemCalled: true,
            extraSecrets: activeSecrets,
          },
        );
      }

      let payload: unknown;
      try {
        payload = JSON.parse(rawText);
      } catch {
        throw new ContextForgeReadOnlyError(
          502,
          CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
          `ContextForge ${endpointPath} returned malformed non-JSON response`,
          {
            details: { endpointPath, httpStatus: response.status },
            externalSystemCalled: true,
            extraSecrets: activeSecrets,
          },
        );
      }

      return {
        httpStatus: response.status,
        latencyMs: Math.max(0, Date.now() - startedAt),
        payload,
        endpointPath,
        tenantId,
        activeSecrets,
      };
    } catch (error: unknown) {
      if (error instanceof ContextForgeReadOnlyError) throw error;
      const isTimeout = timedOut
        || controller.signal.aborted
        || (error instanceof Error && error.name === 'AbortError');
      if (isTimeout) {
        throw new ContextForgeReadOnlyError(
          504,
          CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_TIMEOUT,
          `ContextForge ${endpointPath} response timed out after ${timeoutMs}ms`,
          { details: { endpointPath, timeoutMs }, externalSystemCalled: true, extraSecrets: activeSecrets },
        );
      }
      const rawMsg = error instanceof Error ? error.message : String(error ?? 'response read error');
      throw new ContextForgeReadOnlyError(
        503,
        CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_NETWORK_ERROR,
        `ContextForge ${endpointPath} failed while reading response: ${sanitizeContextForgeText(rawMsg, activeSecrets)}`,
        { details: { endpointPath }, externalSystemCalled: true, extraSecrets: activeSecrets },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async requestReadOnly(input: ContextForgeRequestInput): Promise<{
    httpStatus: number;
    latencyMs: number;
    payload: unknown;
    endpointPath: string;
    readOnly: true;
    externalSystemCalled: true;
    authoritativePdp: 'eaagp';
  }> {
    const response = await this.#executeReadOnlyGet('request', input);
    return {
      httpStatus: response.httpStatus,
      latencyMs: response.latencyMs,
      payload: response.payload,
      endpointPath: response.endpointPath,
      readOnly: true,
      externalSystemCalled: true,
      authoritativePdp: 'eaagp',
    };
  }

  async checkHealth(input: ContextForgeHealthInput): Promise<ContextForgeHealthResult> {
    // 门禁、入参、allowlist 在发起网络请求前 fail-closed 拒绝（fetchCalls === 0）
    this.#assertEnabledGate('health', typeof input?.tenantId === 'string' ? input.tenantId.slice(0, 128) : null);
    const tenantId = validateTenantId(input.tenantId);
    const timeoutMs = validateTimeoutMs(input.timeoutMs, this.#resolveDefaultTimeoutMs());
    const effectiveBaseUrl = input.baseUrl ?? this.#defaultBaseUrl ?? this.#env[CONTEXTFORGE_BASE_URL_ENV];
    assertOutboundOriginAllowed(effectiveBaseUrl, this.#resolveAllowedOriginsRaw());

    const startedAt = Date.now();
    try {
      const response = await this.#executeReadOnlyGet('health', {
        method: 'GET',
        path: CONTEXTFORGE_READONLY_ENDPOINTS.HEALTH,
        tenantId,
        baseUrl: effectiveBaseUrl,
        timeoutMs,
      });

      const checkedAt = new Date().toISOString();
      if (!isPlainObject(response.payload)) {
        const message = 'ContextForge /health returned a non-object JSON payload';
        this.#emitLog({
          level: 'warn',
          action: 'health',
          tenantId,
          endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.HEALTH,
          httpStatus: response.httpStatus,
          latencyMs: response.latencyMs,
          outcome: 'degraded',
          errorCode: CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
          message,
        }, response.activeSecrets);
        return {
          healthy: false,
          httpStatus: response.httpStatus,
          latencyMs: response.latencyMs,
          errorCode: CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
          sanitizedMessage: message,
          checkedAt,
          endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.HEALTH,
          tenantId,
          providerRef: this.providerRef,
          readOnly: true,
          externalSystemCalled: true,
          authoritativePdp: 'eaagp',
          externalAclIgnored: true,
        };
      }

      const upstreamVersion = normalizeBoundedString(
        response.payload.version ?? response.payload.app_version ?? response.payload.service_version,
        CONTEXTFORGE_READONLY_DEFAULTS.maxVersionLength,
        response.activeSecrets,
      );
      const rawStatus = typeof response.payload.status === 'string'
        ? response.payload.status.trim().toLowerCase()
        : null;
      const explicitHealthy = response.payload.healthy === true || response.payload.ok === true;
      const explicitUnhealthy = response.payload.healthy === false || response.payload.ok === false;

      let healthy = false;
      let errorCode: ContextForgeReadOnlyErrorCode | undefined;
      let sanitizedMessage: string | undefined;

      if (explicitUnhealthy || (rawStatus !== null && UNHEALTHY_STATUS_VALUES.has(rawStatus))) {
        healthy = false;
        errorCode = CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_UNHEALTHY;
        sanitizedMessage = 'ContextForge /health reported an unhealthy status';
      } else if (explicitHealthy || (rawStatus !== null && HEALTHY_STATUS_VALUES.has(rawStatus))) {
        healthy = true;
      } else {
        healthy = false;
        errorCode = CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD;
        sanitizedMessage = 'ContextForge /health payload is missing a recognized health status field';
      }

      this.#emitLog({
        level: healthy ? 'info' : 'warn',
        action: 'health',
        tenantId,
        endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.HEALTH,
        httpStatus: response.httpStatus,
        latencyMs: response.latencyMs,
        outcome: healthy ? 'ok' : 'degraded',
        errorCode: errorCode ?? null,
        message: healthy ? 'ContextForge /health probe succeeded' : (sanitizedMessage ?? 'ContextForge /health degraded'),
      }, response.activeSecrets);

      return {
        healthy,
        httpStatus: response.httpStatus,
        ...(upstreamVersion ? { upstreamVersion } : {}),
        latencyMs: response.latencyMs,
        ...(errorCode ? { errorCode } : {}),
        ...(sanitizedMessage ? { sanitizedMessage } : {}),
        checkedAt,
        endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.HEALTH,
        tenantId,
        providerRef: this.providerRef,
        readOnly: true,
        externalSystemCalled: true,
        authoritativePdp: 'eaagp',
        externalAclIgnored: true,
      };
    } catch (error: unknown) {
      if (error instanceof ContextForgeReadOnlyError && !error.externalSystemCalled) {
        throw error;
      }
      const latencyMs = Math.max(0, Date.now() - startedAt);
      const code = error instanceof ContextForgeReadOnlyError
        ? error.code
        : CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_NETWORK_ERROR;
      const httpStatus = error instanceof ContextForgeReadOnlyError && typeof error.details?.httpStatus === 'number'
        ? error.details.httpStatus
        : null;
      const sanitizedMessage = error instanceof ContextForgeReadOnlyError
        ? error.message
        : sanitizeContextForgeText(error instanceof Error ? error.message : String(error ?? 'health check failed'));

      return {
        healthy: false,
        httpStatus,
        latencyMs,
        errorCode: code,
        sanitizedMessage,
        checkedAt: new Date().toISOString(),
        endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.HEALTH,
        tenantId,
        providerRef: this.providerRef,
        readOnly: true,
        externalSystemCalled: true,
        authoritativePdp: 'eaagp',
        externalAclIgnored: true,
      };
    }
  }

  async discoverTools(input: ContextForgeDiscoverInput): Promise<ContextForgeDiscoverToolsResult> {
    this.#assertEnabledGate('discover_tools', typeof input?.tenantId === 'string' ? input.tenantId.slice(0, 128) : null);
    const tenantId = validateTenantId(input.tenantId);
    const limit = validateLimit(input.limit);

    const response = await this.#executeReadOnlyGet('discover_tools', {
      method: 'GET',
      path: CONTEXTFORGE_READONLY_ENDPOINTS.TOOLS,
      tenantId,
      baseUrl: input.baseUrl,
      timeoutMs: input.timeoutMs,
    });

    const onTenantViolation = () => {
      this.#emitLog({
        level: 'warn',
        action: 'discover_tools',
        tenantId,
        endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.TOOLS,
        httpStatus: response.httpStatus,
        latencyMs: response.latencyMs,
        outcome: 'rejected',
        errorCode: CONTEXTFORGE_READONLY_ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        message: 'ContextForge tool discovery rejected cross-tenant metadata fail-closed',
      }, response.activeSecrets);
    };

    const rawItems = extractUpstreamArray(response.payload, 'tools', tenantId, onTenantViolation);
    if (rawItems.length > this.#maxRawItems) {
      throw new ContextForgeReadOnlyError(
        502,
        CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
        `ContextForge tools payload item count (${rawItems.length}) exceeds maximum allowed (${this.#maxRawItems})`,
        {
          details: { maxRawItems: this.#maxRawItems },
          externalSystemCalled: true,
          extraSecrets: response.activeSecrets,
        },
      );
    }

    // 先全量做租户隔离和规范化校验，再按 limit 截断，杜绝越界条目的跨租户泄露
    const normalizedAll = rawItems.map((item) =>
      normalizeToolDescriptor(item, tenantId, response.activeSecrets, onTenantViolation));
    const items = normalizedAll.slice(0, limit);
    const truncated = normalizedAll.length > limit;

    this.#emitLog({
      level: 'info',
      action: 'discover_tools',
      tenantId,
      endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.TOOLS,
      httpStatus: response.httpStatus,
      latencyMs: response.latencyMs,
      outcome: 'ok',
      errorCode: null,
      message: `ContextForge discovered ${items.length} read-only tools (upstream=${normalizedAll.length})`,
    }, response.activeSecrets);

    return {
      tenantId,
      providerRef: this.providerRef,
      endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.TOOLS,
      items,
      totalUpstreamCount: normalizedAll.length,
      truncated,
      latencyMs: response.latencyMs,
      fetchedAt: new Date().toISOString(),
      readOnly: true,
      externalSystemCalled: true,
      authoritativePdp: 'eaagp',
      externalAclIgnored: true,
    };
  }

  async discoverServers(input: ContextForgeDiscoverInput): Promise<ContextForgeDiscoverServersResult> {
    this.#assertEnabledGate('discover_servers', typeof input?.tenantId === 'string' ? input.tenantId.slice(0, 128) : null);
    const tenantId = validateTenantId(input.tenantId);
    const limit = validateLimit(input.limit);

    const response = await this.#executeReadOnlyGet('discover_servers', {
      method: 'GET',
      path: CONTEXTFORGE_READONLY_ENDPOINTS.SERVERS,
      tenantId,
      baseUrl: input.baseUrl,
      timeoutMs: input.timeoutMs,
    });

    const onTenantViolation = () => {
      this.#emitLog({
        level: 'warn',
        action: 'discover_servers',
        tenantId,
        endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.SERVERS,
        httpStatus: response.httpStatus,
        latencyMs: response.latencyMs,
        outcome: 'rejected',
        errorCode: CONTEXTFORGE_READONLY_ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        message: 'ContextForge server discovery rejected cross-tenant metadata fail-closed',
      }, response.activeSecrets);
    };

    const rawItems = extractUpstreamArray(response.payload, 'servers', tenantId, onTenantViolation);
    if (rawItems.length > this.#maxRawItems) {
      throw new ContextForgeReadOnlyError(
        502,
        CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
        `ContextForge servers payload item count (${rawItems.length}) exceeds maximum allowed (${this.#maxRawItems})`,
        {
          details: { maxRawItems: this.#maxRawItems },
          externalSystemCalled: true,
          extraSecrets: response.activeSecrets,
        },
      );
    }

    const normalizedAll = rawItems.map((item) =>
      normalizeServerDescriptor(item, tenantId, response.activeSecrets, onTenantViolation));
    const items = normalizedAll.slice(0, limit);
    const truncated = normalizedAll.length > limit;

    this.#emitLog({
      level: 'info',
      action: 'discover_servers',
      tenantId,
      endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.SERVERS,
      httpStatus: response.httpStatus,
      latencyMs: response.latencyMs,
      outcome: 'ok',
      errorCode: null,
      message: `ContextForge discovered ${items.length} read-only servers (upstream=${normalizedAll.length})`,
    }, response.activeSecrets);

    return {
      tenantId,
      providerRef: this.providerRef,
      endpointPath: CONTEXTFORGE_READONLY_ENDPOINTS.SERVERS,
      items,
      totalUpstreamCount: normalizedAll.length,
      truncated,
      latencyMs: response.latencyMs,
      fetchedAt: new Date().toISOString(),
      readOnly: true,
      externalSystemCalled: true,
      authoritativePdp: 'eaagp',
      externalAclIgnored: true,
    };
  }

  async discoverCatalog(input: ContextForgeDiscoverInput): Promise<ContextForgeCatalogResult> {
    this.#assertEnabledGate('discover_catalog', typeof input?.tenantId === 'string' ? input.tenantId.slice(0, 128) : null);
    const [toolsResult, serversResult] = await Promise.all([
      this.discoverTools(input),
      this.discoverServers(input),
    ]);
    return {
      tenantId: toolsResult.tenantId,
      providerRef: this.providerRef,
      tools: toolsResult.items,
      servers: serversResult.items,
      totalCount: toolsResult.items.length + serversResult.items.length,
      truncated: toolsResult.truncated || serversResult.truncated,
      fetchedAt: new Date().toISOString(),
      readOnly: true,
      externalSystemCalled: true,
      authoritativePdp: 'eaagp',
      externalAclIgnored: true,
    };
  }
}

/** 构造 M5 ContextForge 只读治理适配器（默认 OFF，全层 fail-closed）。 */
export function createContextForgeReadOnlyAdapter(
  options: ContextForgeReadOnlyAdapterOptions = {},
): ContextForgeReadOnlyAdapter {
  return new DefaultContextForgeReadOnlyAdapter(options);
}
