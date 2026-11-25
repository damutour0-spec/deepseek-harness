/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP Adapter 配置解析（mock 默认 + real 显式）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §2（模式/配置）、§6.2（SecretRef）、§8（NOT RUN）。
 *
 * 硬约束：
 *   - **默认 mock**：`ERP_ADAPTER_MODE=mock`（未设置也是 mock）；mock 输出必须带 `adapterMode:'mock'`
 *     + `fixture`，不得冒充真机；
 *   - 生产环境（`NODE_ENV=production`）默认禁止 mock：需显式 `ERP_ALLOW_MOCK_IN_PRODUCTION=true`
 *     （防止把 fixture 当真实 ERP 验收）；
 *   - real 模式必须显式配置 `ERP_BASE_URL` + 认证 SecretRef；凭证明文环境变量直接拒绝；
 *   - 配置对象只保存 SecretRef 引用，不保存解析后的值。
 *   - `apiKeyHeader` 是请求头**名**（非密钥），允许普通 env 字符串（task-74 修正）。
 */
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import { assertNoPlaintextCredentialField, parseSecretRef, secretRefToString } from './erp-secret.js';
import type {
  ErpAdapterMode,
  ErpAuthConfig,
  ErpEndpointConfig,
  ErpEnvSettings,
  ErpRateLimitConfig,
  ErpRetryConfig,
} from './erp-types.js';

export const ERP_ADAPTER_MODE_ENV = 'ERP_ADAPTER_MODE';
/** P0-7 QA F-01：生产 mock 的**显式**豁免开关（缺省 false；只有 true 放行）。 */
export const ERP_ALLOW_MOCK_IN_PRODUCTION_ENV = 'ERP_ALLOW_MOCK_IN_PRODUCTION';
export const ERP_NODE_ENV = 'NODE_ENV';
/** 本仓库既有的生产标记（`assertProductionConfig` 使用）；与 `NODE_ENV` 任一为 production 即按生产处理。 */
export const ERP_DEPLOYMENT_ENV = 'DEPLOYMENT_ENV';

/** 模式来源：显式 `ERP_ADAPTER_MODE` / 未设置时的默认 mock。 */
export type ErpAdapterModeSource = 'explicit' | 'default';

/** mock 守卫状态（可安全写日志/只读端点）。 */
export type ErpMockGuardState = 'real' | 'mock_allowed' | 'mock_exception' | 'mock_forbidden';

export type ErpProductionSource = 'NODE_ENV' | 'DEPLOYMENT_ENV' | null;

export interface ErpAdapterModeStatus {
  adapterMode: ErpAdapterMode;
  modeSource: ErpAdapterModeSource;
  /** 是否按生产环境处理（NODE_ENV 或 DEPLOYMENT_ENV = production）。 */
  production: boolean;
  productionSource: ErpProductionSource;
  nodeEnv: string | null;
  deploymentEnv: string | null;
  /** 当前模式下 mock 是否被允许（real 恒 true；生产 mock 需显式豁免）。 */
  mockAllowed: boolean;
  allowMockInProduction: boolean;
  guardState: ErpMockGuardState;
}

/** 默认端点路径（真实 ERP 接口形态待 Human/ERP 侧提供，见 P0-7 接口准备清单 A2；当前为占位）。 */
export const ERP_DEFAULT_ENDPOINTS: Readonly<ErpEndpointConfig> = Object.freeze({
  workOrder: '/api/erp/work-orders/{workOrderNo}',
  materials: '/api/erp/work-orders/{workOrderNo}/materials',
  inventory: '/api/erp/inventory/availability',
  updateStatus: '/api/erp/work-orders/{workOrderNo}/status',
});

export const ERP_DEFAULT_TIMEOUT_MS = 15_000;
export const ERP_DEFAULT_MAX_RETRIES = 2;
export const ERP_DEFAULT_RETRY_BASE_DELAY_MS = 200;
export const ERP_DEFAULT_RATE_LIMIT_MAX = 20;
export const ERP_DEFAULT_RATE_LIMIT_WINDOW_MS = 1_000;

/** 禁止在载荷/日志中出现的字段名（real 响应里的凭证字段一律忽略，不透传）。 */
export const ERP_FORBIDDEN_CREDENTIAL_KEYS: readonly string[] = Object.freeze([
  'apiKey', 'api_key', 'password', 'passwd', 'token', 'secret', 'authorization',
]);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const intInRange = (raw: string | undefined, fallback: number, min: number, max: number, field: string): number => {
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `${field} must be an integer in [${min}, ${max}]`);
  }
  return value;
};

const boolValue = (raw: string | undefined, fallback: boolean): boolean => {
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'enabled'].includes(value)) return true;
  if (['0', 'false', 'no', 'off', 'disabled'].includes(value)) return false;
  throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `boolean flag has an unsupported value: ${value}`);
};

function parseMode(raw: string | undefined): ErpAdapterMode {
  const value = String(raw ?? 'mock').trim().toLowerCase();
  if (value === 'mock' || value === 'real') return value;
  // 拼写错误不能静默变 real（会碰真实 ERP），也不能静默变 mock（会假装成功）→ fail-closed。
  throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `${ERP_ADAPTER_MODE_ENV} must be 'mock' or 'real'`);
}

const envString = (raw: string | undefined): string | null => {
  const value = String(raw ?? '').trim();
  return value ? value : null;
};

/**
 * 生产判定（fail-closed）：`NODE_ENV=production` 或既有生产标记 `DEPLOYMENT_ENV=production`。
 * 只认显式 production；大小写不敏感，空串按未设置。
 */
function resolveProductionEnv(env: NodeJS.ProcessEnv): {
  production: boolean;
  productionSource: ErpProductionSource;
  nodeEnv: string | null;
  deploymentEnv: string | null;
} {
  const nodeEnv = envString(env[ERP_NODE_ENV]);
  const deploymentEnv = envString(env[ERP_DEPLOYMENT_ENV]);
  if (nodeEnv?.toLowerCase() === 'production') {
    return { production: true, productionSource: 'NODE_ENV', nodeEnv, deploymentEnv };
  }
  if (deploymentEnv?.toLowerCase() === 'production') {
    return { production: true, productionSource: 'DEPLOYMENT_ENV', nodeEnv, deploymentEnv };
  }
  return { production: false, productionSource: null, nodeEnv, deploymentEnv };
}

/**
 * 解析适配器模式与 mock 守卫状态（纯函数，不抛“守卫拒绝”错误；配置非法才抛 CONFIG_INVALID）。
 *
 * 判定顺序（P0-7 QA F-01 显式化）：
 *   1. 显式 `ERP_ADAPTER_MODE=mock|real` 优先；未设置 → 默认 mock（`modeSource='default'`）；
 *   2. 生产（`NODE_ENV=production` 或 `DEPLOYMENT_ENV=production`）下 mock **必须**显式
 *      `ERP_ALLOW_MOCK_IN_PRODUCTION=true`，否则 `assertMockAllowedInEnvironment` 抛
 *      `ERP_MOCK_FORBIDDEN_IN_PRODUCTION`（fail-closed）；
 *   3. real 模式不受 mock 守卫影响（其配置由 `assertErpModeConfiguration` 校验）。
 *
 * `modeOverride` 只给“调用方已解析出 settings.mode”的场景用（不重新解析 env 模式），
 * 避免 settings 覆盖与 env 模式不一致时改变守卫语义。
 */
export function resolveErpAdapterMode(
  env: NodeJS.ProcessEnv = process.env,
  modeOverride?: ErpAdapterMode,
): ErpAdapterModeStatus {
  const declaredMode = envString(env[ERP_ADAPTER_MODE_ENV]);
  const mode = modeOverride ?? parseMode(env[ERP_ADAPTER_MODE_ENV]);
  const { production, productionSource, nodeEnv, deploymentEnv } = resolveProductionEnv(env);
  const allowMockInProduction = boolValue(env[ERP_ALLOW_MOCK_IN_PRODUCTION_ENV], false);
  const mockAllowed = mode === 'real' || !production || allowMockInProduction;
  const guardState: ErpMockGuardState = mode === 'real'
    ? 'real'
    : !production
      ? 'mock_allowed'
      : allowMockInProduction
        ? 'mock_exception'
        : 'mock_forbidden';
  return {
    adapterMode: mode,
    modeSource: declaredMode ? 'explicit' : 'default',
    production,
    productionSource,
    nodeEnv,
    deploymentEnv,
    mockAllowed,
    allowMockInProduction,
    guardState,
  };
}

function parseBaseUrl(raw: string | undefined): string | null {
  if (!isNonEmptyString(raw)) return null;
  const value = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'ERP_BASE_URL must be an absolute http(s) URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'ERP_BASE_URL must use http or https');
  }
  return value;
}

function pathSetting(raw: string | undefined, fallback: string, field: string): string {
  if (!isNonEmptyString(raw)) return fallback;
  const value = raw.trim();
  if (!value.startsWith('/') || value.includes(' ')) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `${field} must be an absolute path starting with '/'`);
  }
  return value;
}

/**
 * API Key 请求头**名**（RFC 9110 token）：不是密钥本身，允许 env 明文配置。
 * 写成 SecretRef（`env:...` / `file:...`）会被下方字符校验拒绝，避免把引用名当头发送。
 */
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function parseApiKeyHeader(raw: string | undefined): string {
  if (!isNonEmptyString(raw)) return 'x-api-key';
  const header = raw.trim();
  if (!HEADER_NAME_PATTERN.test(header)) {
    throw new ErpError(
      ERP_ERROR_CODES.CONFIG_INVALID,
      'ERP_API_KEY_HEADER must be a valid HTTP header name (plain string such as x-api-key, not a SecretRef)',
    );
  }
  return header;
}

/**
 * 认证配置：密钥字段只接受 SecretRef（`apiKey`/`password`/`token`）。
 * 明文变量（`ERP_API_KEY`/`ERP_PASSWORD`/`ERP_OAUTH_TOKEN`）出现即拒绝，并提示改用 `*_SECRET`。
 * `ERP_API_KEY_HEADER` 是请求头名（默认 `x-api-key`），不是凭证，按普通字符串解析（task-74）。
 */
function parseAuth(env: NodeJS.ProcessEnv): ErpAuthConfig | null {
  const type = String(env.ERP_AUTH_TYPE ?? '').trim().toLowerCase();
  const plaintextFlags: Array<[string, string]> = [
    ['ERP_API_KEY', 'ERP_API_KEY_SECRET'],
    ['ERP_PASSWORD', 'ERP_BASIC_PASSWORD_SECRET'],
    ['ERP_OAUTH_TOKEN', 'ERP_OAUTH_TOKEN_SECRET'],
  ];
  const plaintext = plaintextFlags.filter(([name]) => isNonEmptyString(env[name]));
  if (plaintext.length > 0) {
    throw new ErpError(
      ERP_ERROR_CODES.CONFIG_INVALID,
      `plaintext ERP credentials are not accepted (${plaintext.map(([name]) => name).join(', ')}); use SecretRef variables (${plaintext.map(([, ref]) => ref).join(', ')})`,
    );
  }
  if (!type) return null;
  if (type === 'apikey' || type === 'api-key' || type === 'api_key') {
    const apiKey = parseSecretRef(env.ERP_API_KEY_SECRET, 'ERP_API_KEY_SECRET');
    return { type: 'apiKey', apiKey, apiKeyHeader: parseApiKeyHeader(env.ERP_API_KEY_HEADER) };
  }
  if (type === 'basic') {
    if (!isNonEmptyString(env.ERP_BASIC_USERNAME)) {
      throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'ERP_BASIC_USERNAME is required for basic auth');
    }
    return {
      type: 'basic',
      username: env.ERP_BASIC_USERNAME.trim(),
      password: parseSecretRef(env.ERP_BASIC_PASSWORD_SECRET, 'ERP_BASIC_PASSWORD_SECRET'),
    };
  }
  if (type === 'oauth2' || type === 'oauth') {
    // OAuth2 只预留“静态 bearer token”形态：refresh/authorization code 流程 NOT RUN（见契约 §8）。
    return { type: 'oauth2', token: parseSecretRef(env.ERP_OAUTH_TOKEN_SECRET, 'ERP_OAUTH_TOKEN_SECRET') };
  }
  throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'ERP_AUTH_TYPE must be one of apikey/basic/oauth2');
}

function endpointsFromEnv(env: NodeJS.ProcessEnv): ErpEndpointConfig {
  return {
    workOrder: pathSetting(env.ERP_WORK_ORDER_PATH, ERP_DEFAULT_ENDPOINTS.workOrder, 'ERP_WORK_ORDER_PATH'),
    materials: pathSetting(env.ERP_WORK_ORDER_MATERIALS_PATH, ERP_DEFAULT_ENDPOINTS.materials, 'ERP_WORK_ORDER_MATERIALS_PATH'),
    inventory: pathSetting(env.ERP_INVENTORY_AVAILABILITY_PATH, ERP_DEFAULT_ENDPOINTS.inventory, 'ERP_INVENTORY_AVAILABILITY_PATH'),
    updateStatus: pathSetting(env.ERP_UPDATE_WORK_ORDER_STATUS_PATH, ERP_DEFAULT_ENDPOINTS.updateStatus, 'ERP_UPDATE_WORK_ORDER_STATUS_PATH'),
  };
}

/** 解析环境变量 → 纯设置（不解析凭证；不创建端口）。 */
export function loadErpEnvSettings(env: NodeJS.ProcessEnv = process.env): ErpEnvSettings {
  const mode = parseMode(env.ERP_ADAPTER_MODE);
  const settings: ErpEnvSettings = {
    mode,
    tenantId: isNonEmptyString(env.ERP_TENANT_ID) ? env.ERP_TENANT_ID.trim() : '',
    baseUrl: parseBaseUrl(env.ERP_BASE_URL),
    auth: parseAuth(env),
    endpoints: endpointsFromEnv(env),
    timeoutMs: intInRange(env.ERP_TIMEOUT_MS, ERP_DEFAULT_TIMEOUT_MS, 100, 120_000, 'ERP_TIMEOUT_MS'),
    retry: {
      maxRetries: intInRange(env.ERP_MAX_RETRIES, ERP_DEFAULT_MAX_RETRIES, 0, 5, 'ERP_MAX_RETRIES'),
      baseDelayMs: intInRange(env.ERP_RETRY_BASE_DELAY_MS, ERP_DEFAULT_RETRY_BASE_DELAY_MS, 0, 60_000, 'ERP_RETRY_BASE_DELAY_MS'),
    } satisfies ErpRetryConfig,
    rateLimit: {
      maxRequests: intInRange(env.ERP_RATE_LIMIT_MAX, ERP_DEFAULT_RATE_LIMIT_MAX, 1, 1_000, 'ERP_RATE_LIMIT_MAX'),
      windowMs: intInRange(env.ERP_RATE_LIMIT_WINDOW_MS, ERP_DEFAULT_RATE_LIMIT_WINDOW_MS, 1, 600_000, 'ERP_RATE_LIMIT_WINDOW_MS'),
    } satisfies ErpRateLimitConfig,
    // 默认要求审批（P0-7 场景 §8：写操作默认需要 EAAGP 审批）；测试环境可显式关闭。
    requireWriteApproval: boolValue(env.ERP_REQUIRE_WRITE_APPROVAL, true),
  };
  assertNoPlaintextCredentialField({ auth: settings.auth }, 'erpConfig');
  return settings;
}

/**
 * real 模式可用性校验；mock 模式不需要 baseUrl/认证。
 * 返回的视图只含引用名（可安全写日志/审计）。
 *
 * task-76：`oracle-db` 后端不使用 HTTP baseUrl/认证，DB 连接参数由
 * `erp-db-config.ts#assertErpDbConfiguration` 单独校验（这里直接放行）。
 */
export function assertErpModeConfiguration(settings: ErpEnvSettings, backend: 'mock' | 'http' | 'oracle-db' = 'http'): void {
  if (settings.mode !== 'real') return;
  if (backend === 'oracle-db') return;
  if (!settings.baseUrl) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'ERP_ADAPTER_MODE=real requires ERP_BASE_URL');
  }
  if (!settings.auth) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'ERP_ADAPTER_MODE=real requires ERP_AUTH_TYPE and its SecretRef credentials');
  }
  const auth = settings.auth;
  const missing = auth.type === 'apiKey'
    ? (!auth.apiKey ? 'ERP_API_KEY_SECRET' : null)
    : auth.type === 'basic'
      ? (!auth.password ? 'ERP_BASIC_PASSWORD_SECRET' : null)
      : (!auth.token ? 'ERP_OAUTH_TOKEN_SECRET' : null);
  if (missing) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `ERP_ADAPTER_MODE=real requires ${missing}`);
  }
}

/**
 * 生产环境禁止默认 mock（防止 fixture 冒充真机验收）。
 *
 * P0-7 QA F-01：判定显式化 —— 生产下 mock **只有**显式 `ERP_ALLOW_MOCK_IN_PRODUCTION=true`
 * 才放行（默认/缺省/空串/false 一律拒绝）。显式 `ERP_ADAPTER_MODE=mock` 也不例外：
 * “显式选择 mock”不等于“允许在生产使用 mock”，两者必须同时满足才构成可审计例外。
 * 这里只看 `settings.mode`（settings 可被调用方覆盖），生产/豁免从环境读取，避免相互串味。
 */
export function assertMockAllowedInEnvironment(settings: ErpEnvSettings, env: NodeJS.ProcessEnv = process.env): void {
  if (settings.mode !== 'mock') return;
  const { production, productionSource, nodeEnv, deploymentEnv } = resolveProductionEnv(env);
  if (!production) return;
  const allowMockInProduction = boolValue(env[ERP_ALLOW_MOCK_IN_PRODUCTION_ENV], false);
  if (allowMockInProduction) return;
  const declaredMode = envString(env[ERP_ADAPTER_MODE_ENV]);
  throw new ErpError(
    ERP_ERROR_CODES.MOCK_FORBIDDEN_IN_PRODUCTION,
    `ERP mock mode is forbidden in production (${productionSource}=production, `
      + `${ERP_ADAPTER_MODE_ENV}=${declaredMode ?? 'unset (default mock)'}); `
      + `set ${ERP_ADAPTER_MODE_ENV}=real with ERP_BASE_URL + a SecretRef credential, `
      + `or set ${ERP_ALLOW_MOCK_IN_PRODUCTION_ENV}=true as an explicit, audited mock E2E exception`,
    {
      details: {
        adapterMode: 'mock',
        mockAllowed: false,
        productionSource,
        nodeEnv,
        deploymentEnv,
        allowMockInProduction,
      },
    },
  );
}

/** 可安全输出到日志/审计的配置视图：只有模式/主机/引用名，没有凭证值。 */
export function erpConfigView(settings: ErpEnvSettings): Record<string, unknown> {
  const auth = settings.auth;
  const baseHost = settings.baseUrl ? new URL(settings.baseUrl).host : null;
  return {
    mode: settings.mode,
    tenantId: settings.tenantId || null,
    baseHost,
    authType: auth?.type ?? null,
    apiKeyRef: auth?.apiKey ? secretRefToString(auth.apiKey) : null,
    passwordRef: auth?.password ? secretRefToString(auth.password) : null,
    tokenRef: auth?.token ? secretRefToString(auth.token) : null,
    timeoutMs: settings.timeoutMs,
    maxRetries: settings.retry.maxRetries,
    rateLimit: settings.rateLimit,
    requireWriteApproval: settings.requireWriteApproval,
  };
}
