/**
 * EAAGP-PHASE2-P0 / P0-7（task-76）：ERP 后端选择与 Oracle 直连配置（SecretRef，无明文凭证）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §2 / §5.3 / §7。
 *
 * 语义：
 *   - `ERP_BACKEND=mock|http|oracle-db` 选择 real 后端实现；
 *   - 未显式设置时保持 task-67 兼容：mock 模式 → mock，real 模式 → http（legacy）；
 *   - `oracle-db`（Oracle 11g 11.2.0.3 / SERVICE_NAME=topprod）必须显式 `ERP_ADAPTER_MODE=real`，
 *     且必须 thick + Instant Client（thin 不支持 11.2）；
 *   - 密码只允许 SecretRef（`env:<NAME>` / `file:<path>`）；`ERP_DB_PASSWORD` 明文变量出现即拒绝；
 *   - SecretRef 文件可以是纯密码，也可以是 `{"user":"...","password":"..."}`（服务器 SecretRef 形态）；
 *     user 以 `ERP_DB_USER` 为准，若文件也给出 user 则必须一致（防止配置串味）。
 */
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import { parseSecretRef } from './erp-secret.js';
import type { ErpAdapterMode, SecretRef } from './erp-types.js';

export type ErpBackend = 'mock' | 'http' | 'oracle-db';

export const ERP_BACKENDS: readonly ErpBackend[] = Object.freeze(['mock', 'http', 'oracle-db']);

export const ERP_BACKEND_ENV = 'ERP_BACKEND';
export const ERP_DB_CONNECT_STRING_ENV = 'ERP_DB_CONNECT_STRING';
export const ERP_DB_USER_ENV = 'ERP_DB_USER';
export const ERP_DB_PASSWORD_SECRET_ENV = 'ERP_DB_PASSWORD_SECRET';
/** 明文密码哨兵：出现即拒绝（不得把密码放进普通 env）。 */
export const ERP_DB_PASSWORD_ENV = 'ERP_DB_PASSWORD';
export const ERP_DB_CLIENT_LIB_DIR_ENV = 'ERP_DB_CLIENT_LIB_DIR';
export const ERP_DB_POOL_MIN_ENV = 'ERP_DB_POOL_MIN';
export const ERP_DB_POOL_MAX_ENV = 'ERP_DB_POOL_MAX';
export const ERP_DB_POOL_TIMEOUT_ENV = 'ERP_DB_POOL_TIMEOUT_S';
export const ERP_DB_QUEUE_TIMEOUT_ENV = 'ERP_DB_QUEUE_TIMEOUT_MS';
export const ERP_DB_QUERY_TIMEOUT_ENV = 'ERP_DB_QUERY_TIMEOUT_MS';

/** 服务器实测已安装的 Instant Client（thick 模式；19.28 可连 11.2）。 */
export const ERP_DB_DEFAULT_CLIENT_LIB_DIR = '/opt/oracle/instantclient_19_28';
export const ERP_DB_DEFAULT_POOL_MIN = 1;
export const ERP_DB_DEFAULT_POOL_MAX = 4;
export const ERP_DB_DEFAULT_POOL_TIMEOUT_S = 60;
export const ERP_DB_DEFAULT_QUEUE_TIMEOUT_MS = 15_000;
export const ERP_DB_DEFAULT_QUERY_TIMEOUT_MS = 15_000;

/** 解析后的纯设置（不含口令明文；口令只保留 SecretRef）。 */
export interface ErpDbSettings {
  connectString: string | null;
  user: string | null;
  password: SecretRef | null;
  clientLibDir: string | null;
  poolMin: number;
  poolMax: number;
  poolTimeoutSeconds: number;
  queueTimeoutMs: number;
  queryTimeoutMs: number;
}

export interface ErpBackendSettings {
  backend: ErpBackend;
  /** `explicit` = ERP_BACKEND 显式设置；`default` = 按 adapter mode 取兼容默认。 */
  source: 'explicit' | 'default';
  db: ErpDbSettings;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const envString = (raw: string | undefined): string | null => {
  const value = String(raw ?? '').trim();
  return value ? value : null;
};

function dbConfigError(message: string, details: Record<string, unknown> = {}): ErpError {
  return new ErpError(ERP_ERROR_CODES.DB_CONFIG_INVALID, message, { details });
}

function intInRange(raw: string | undefined, fallback: number, min: number, max: number, field: string): number {
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw dbConfigError(`${field} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

/**
 * Oracle connect string 校验：EZConnect（`host:port/service`）或 TNS 别名。
 * 拒绝 `@`/空白/控制字符：凭证必须走独立 SecretRef，避免 `user/pass@host` 混入配置视图/日志。
 */
function parseConnectString(raw: string | undefined): string | null {
  const value = envString(raw);
  if (!value) return null;
  if (value.length > 256) throw dbConfigError('ERP_DB_CONNECT_STRING is too long (max 256)');
  if (value.includes('@') || /\s/.test(value)) {
    throw dbConfigError('ERP_DB_CONNECT_STRING must be an EZConnect/TNS alias without embedded credentials or whitespace');
  }
  return value;
}

function parseClientLibDir(raw: string | undefined): string | null {
  const value = envString(raw);
  if (!value) return null;
  if (value.length > 512 || /\s/.test(value)) {
    throw dbConfigError('ERP_DB_CLIENT_LIB_DIR must be a single path without whitespace');
  }
  return value;
}

/** SecretRef 解析：任何非 `env:`/`file:` 的值（明文口令）→ ERP_DB_CONFIG_INVALID。 */
function parseDbPasswordSecret(raw: string | undefined): SecretRef | null {
  const value = envString(raw);
  if (!value) return null;
  try {
    return parseSecretRef(value, ERP_DB_PASSWORD_SECRET_ENV);
  } catch {
    // 不转发原错误 message（其中不含值，但统一收敛到 DB 配置语义）。
    throw dbConfigError(
      `${ERP_DB_PASSWORD_SECRET_ENV} must be a SecretRef (env:<NAME> or file:<path>); plaintext passwords are rejected`,
    );
  }
}

/**
 * 解析 ERP_BACKEND / Oracle 连接设置。
 * `ERP_DB_PASSWORD` 无论是否使用 oracle-db 后端都拒绝（先于任何连接尝试）。
 */
export function loadErpDbSettings(env: NodeJS.ProcessEnv = process.env): ErpDbSettings {
  if (isNonEmptyString(env[ERP_DB_PASSWORD_ENV])) {
    throw dbConfigError(
      `plaintext ${ERP_DB_PASSWORD_ENV} is not accepted; use ${ERP_DB_PASSWORD_SECRET_ENV}=env:<NAME> or file:<path>`,
    );
  }
  const poolMin = intInRange(env[ERP_DB_POOL_MIN_ENV], ERP_DB_DEFAULT_POOL_MIN, 0, 8, ERP_DB_POOL_MIN_ENV);
  const poolMax = intInRange(env[ERP_DB_POOL_MAX_ENV], ERP_DB_DEFAULT_POOL_MAX, 1, 32, ERP_DB_POOL_MAX_ENV);
  if (poolMin > poolMax) {
    throw dbConfigError(`${ERP_DB_POOL_MIN_ENV} must be <= ${ERP_DB_POOL_MAX_ENV}`);
  }
  return {
    connectString: parseConnectString(env[ERP_DB_CONNECT_STRING_ENV]),
    user: envString(env[ERP_DB_USER_ENV]),
    password: parseDbPasswordSecret(env[ERP_DB_PASSWORD_SECRET_ENV]),
    clientLibDir: parseClientLibDir(env[ERP_DB_CLIENT_LIB_DIR_ENV]) ?? ERP_DB_DEFAULT_CLIENT_LIB_DIR,
    poolMin,
    poolMax,
    poolTimeoutSeconds: intInRange(env[ERP_DB_POOL_TIMEOUT_ENV], ERP_DB_DEFAULT_POOL_TIMEOUT_S, 1, 3600, ERP_DB_POOL_TIMEOUT_ENV),
    queueTimeoutMs: intInRange(env[ERP_DB_QUEUE_TIMEOUT_ENV], ERP_DB_DEFAULT_QUEUE_TIMEOUT_MS, 1, 120_000, ERP_DB_QUEUE_TIMEOUT_ENV),
    queryTimeoutMs: intInRange(env[ERP_DB_QUERY_TIMEOUT_ENV], ERP_DB_DEFAULT_QUERY_TIMEOUT_MS, 100, 120_000, ERP_DB_QUERY_TIMEOUT_ENV),
  };
}

/** ERP_BACKEND 显式值（拼写错误 fail-closed，不静默回落）。 */
export function parseErpBackend(raw: string | undefined): ErpBackend | null {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return null;
  if ((ERP_BACKENDS as readonly string[]).includes(value)) return value as ErpBackend;
  throw new ErpError(
    ERP_ERROR_CODES.CONFIG_INVALID,
    `${ERP_BACKEND_ENV} must be one of ${ERP_BACKENDS.join('/')}; got an unsupported value`,
  );
}

/** 加载后端选择（未设置 → `default`，由 adapter 按最终 mode 取兼容默认）。 */
export function loadErpBackendSettings(env: NodeJS.ProcessEnv = process.env): ErpBackendSettings {
  const explicit = parseErpBackend(env[ERP_BACKEND_ENV]);
  return {
    backend: explicit ?? 'mock',
    source: explicit ? 'explicit' : 'default',
    db: loadErpDbSettings(env),
  };
}

/**
 * 未显式指定后端时的兼容默认：mock 模式 → mock fixtures；real 模式 → legacy HTTP。
 * 显式 `oracle-db` 才启用 Oracle 直连（避免 real 模式被静默重定向）。
 */
export function defaultBackendForMode(mode: ErpAdapterMode): ErpBackend {
  return mode === 'real' ? 'http' : 'mock';
}

/** 后端与 adapter 模式必须自洽：mock↔mock、http/oracle-db↔real（fail-closed）。 */
export function assertErpBackendMode(backend: ErpBackend, mode: ErpAdapterMode): void {
  if (mode === 'mock' && backend !== 'mock') {
    throw new ErpError(
      ERP_ERROR_CODES.CONFIG_INVALID,
      `${ERP_BACKEND_ENV}=${backend} requires ${'ERP_ADAPTER_MODE'}=real (mock mode must never touch a real backend)`,
      { details: { backend, mode } },
    );
  }
  if (mode === 'real' && backend === 'mock') {
    throw new ErpError(
      ERP_ERROR_CODES.CONFIG_INVALID,
      `${ERP_BACKEND_ENV}=mock cannot run in real mode (fixtures must not be presented as real ERP)`,
      { details: { backend, mode } },
    );
  }
}

/** oracle-db 后端必填项校验（仅该后端；mock/http 不校验 DB 参数）。 */
export function assertErpDbConfiguration(settings: ErpDbSettings): void {
  const connectString = settings.connectString;
  if (!connectString) {
    throw dbConfigError(`oracle-db backend requires ${ERP_DB_CONNECT_STRING_ENV} (e.g. 192.168.1.246:1521/topprod)`);
  }
  if (!settings.user) {
    throw dbConfigError(`oracle-db backend requires ${ERP_DB_USER_ENV}`);
  }
  if (!settings.password) {
    throw dbConfigError(
      `oracle-db backend requires ${ERP_DB_PASSWORD_SECRET_ENV} (SecretRef: env:<NAME> or file:<path>)`,
    );
  }
  if (!settings.clientLibDir) {
    throw dbConfigError(`oracle-db backend requires ${ERP_DB_CLIENT_LIB_DIR_ENV} (Instant Client directory)`);
  }
  if (settings.poolMin < 0 || settings.poolMax < 1 || settings.poolMin > settings.poolMax) {
    throw dbConfigError('Oracle pool bounds are invalid');
  }
}

/**
 * 把 SecretRef 解析结果规范化为 `{user, password}`：
 *   - 纯文本 → password；
 *   - JSON `{"user","password"}` → 两者（user 必须与 ERP_DB_USER 一致，若两者都有）。
 * 错误信息绝不包含解析出的值。
 */
export function parseOracleCredentialPayload(
  raw: string,
  configuredUser: string | null,
): { user: string; password: string } {
  const text = String(raw ?? '').trim();
  if (!text) throw dbConfigError('Oracle SecretRef resolved to an empty value');
  let payloadUser: string | null = null;
  let password = text;
  if (text.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw dbConfigError('Oracle SecretRef JSON is not valid JSON');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw dbConfigError('Oracle SecretRef JSON must be an object');
    }
    const record = parsed as Record<string, unknown>;
    password = typeof record.password === 'string' ? record.password : '';
    payloadUser = typeof record.user === 'string' && record.user.trim() ? record.user.trim() : null;
    if (!password) throw dbConfigError('Oracle SecretRef JSON must contain a non-empty "password" field');
  }
  const user = configuredUser?.trim() || payloadUser;
  if (!user) {
    throw dbConfigError(`Oracle user is missing: set ${ERP_DB_USER_ENV} or include "user" in the SecretRef payload`);
  }
  if (configuredUser && payloadUser && configuredUser.trim() !== payloadUser) {
    throw dbConfigError(`Oracle SecretRef "user" does not match ${ERP_DB_USER_ENV}`);
  }
  return { user, password };
}

/** 可安全写日志/端点/审计的 DB 配置视图（只有引用名与主机，无口令）。 */
export function erpDbConfigView(settings: ErpDbSettings): Record<string, unknown> {
  return {
    connectString: settings.connectString,
    user: settings.user,
    passwordRef: settings.password ? `${settings.password.scheme}:${settings.password.name}` : null,
    clientLibDir: settings.clientLibDir,
    poolMin: settings.poolMin,
    poolMax: settings.poolMax,
    poolTimeoutSeconds: settings.poolTimeoutSeconds,
    queueTimeoutMs: settings.queueTimeoutMs,
    queryTimeoutMs: settings.queryTimeoutMs,
    thick: true,
  };
}
