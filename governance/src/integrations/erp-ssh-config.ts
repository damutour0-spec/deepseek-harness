/**
 * EAAGP-PHASE2-P0 / task-83：ERP 写后端选择与 SSH 程序更新配置（SecretRef，无明文凭证）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §5.4 / §6.1 / §7。
 *
 * 语义（Human 2026-11-25 决策）：
 *   - 齐套后的工单状态更新改为在 ERP 主机上执行 Tiptop 程序
 *     `fglrun /u1/topprod/topcust/czz/42r/czzp003.42r <工单号>`（等价 `fglrun c czz czzp003`），
 *     不再用 Oracle `UPDATE sfb_file`；
 *   - `ERP_WRITE_BACKEND=ssh-program|db-update`，**默认 ssh-program**；
 *   - `db-update` 是回滚开关（保留 task-76 的 UPDATE 实现），显式设置才启用；
 *   - 读工具仍走 Oracle DB（`ERP_BACKEND=oracle-db`），本模块不改变读路径；
 *   - SSH 口令只允许 SecretRef（`env:<NAME>` / `file:<path>`）；明文 `ERP_SSH_PASSWORD` 出现即拒绝；
 *   - 主机密钥必须 pin（`ERP_SSH_HOST_KEY_SHA256`，OpenSSH `SHA256:<base64>` 或 64 位 hex），
 *     未配置/不匹配一律 fail-closed（不盲目 accept，见 `erp-ssh-program.ts`）；
 *   - **配置缺失不在 adapter 构造期抛错**：读工具必须保持可用；SSH 配置在首次写时校验，
 *     写失败 fail-closed，不会静默回落 DB UPDATE / mock。
 */
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import { parseSecretRef } from './erp-secret.js';
import type { SecretRef } from './erp-types.js';

/** 写后端：SSH 程序更新（默认）或旧 Oracle UPDATE（回滚开关）。 */
export type ErpWriteBackend = 'ssh-program' | 'db-update';

export const ERP_WRITE_BACKENDS: readonly ErpWriteBackend[] = Object.freeze(['ssh-program', 'db-update']);

export const ERP_WRITE_BACKEND_ENV = 'ERP_WRITE_BACKEND';
export const ERP_SSH_HOST_ENV = 'ERP_SSH_HOST';
export const ERP_SSH_PORT_ENV = 'ERP_SSH_PORT';
export const ERP_SSH_USER_ENV = 'ERP_SSH_USER';
export const ERP_SSH_PASSWORD_SECRET_ENV = 'ERP_SSH_PASSWORD_SECRET';
export const ERP_SSH_HOST_KEY_SHA256_ENV = 'ERP_SSH_HOST_KEY_SHA256';
export const ERP_SSH_READY_TIMEOUT_MS_ENV = 'ERP_SSH_READY_TIMEOUT_MS';
export const ERP_SSH_EXEC_TIMEOUT_MS_ENV = 'ERP_SSH_EXEC_TIMEOUT_MS';
/** 明文口令哨兵：出现即拒绝（不得把密码放进普通 env / compose / .env.prod）。 */
export const ERP_SSH_PASSWORD_ENV = 'ERP_SSH_PASSWORD';

/** 目标 ERP 主机（Manager 实测：192.168.1.246 / tiptop / topprod）。 */
export const ERP_SSH_DEFAULT_HOST = '192.168.1.246';
export const ERP_SSH_DEFAULT_PORT = 22;
export const ERP_SSH_DEFAULT_USER = 'tiptop';
/** 服务器 SecretRef 文件（root 0600；容器只读挂载为 /run/secrets/erp-ssh.json）。 */
export const ERP_SSH_DEFAULT_PASSWORD_SECRET = 'file:/run/secrets/erp-ssh.json';
/** 连接/认证就绪超时（ms）。 */
export const ERP_SSH_DEFAULT_READY_TIMEOUT_MS = 60_000;
/** 单次程序执行超时（ms）。 */
export const ERP_SSH_DEFAULT_EXEC_TIMEOUT_MS = 60_000;

const HOST_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,253}[A-Za-z0-9])?$/;
const USER_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;

/** 解析后的 SSH 设置（不含口令明文；口令只保留 SecretRef）。 */
export interface ErpSshSettings {
  host: string;
  port: number;
  user: string;
  password: SecretRef | null;
  /** pin 的 OpenSSH 指纹（`SHA256:<base64>`）或 null（视为未配置，写时 fail-closed）。 */
  hostKeySha256: string | null;
  readyTimeoutMs: number;
  execTimeoutMs: number;
}

export interface ErpWriteBackendSettings {
  writeBackend: ErpWriteBackend;
  /** `explicit` = ERP_WRITE_BACKEND 显式设置；`default` = ssh-program。 */
  source: 'explicit' | 'default';
  ssh: ErpSshSettings;
}

const envString = (raw: string | undefined): string | null => {
  const value = String(raw ?? '').trim();
  return value ? value : null;
};

function sshConfigError(message: string, details: Record<string, unknown> = {}): ErpError {
  return new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, message, { details });
}

function intInRange(raw: string | undefined, fallback: number, min: number, max: number, field: string): number {
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw sshConfigError(`${field} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

/** `ERP_WRITE_BACKEND` 显式值（拼写错误 fail-closed，不静默回落）。 */
export function parseErpWriteBackend(raw: string | undefined): ErpWriteBackend | null {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return null;
  if ((ERP_WRITE_BACKENDS as readonly string[]).includes(value)) return value as ErpWriteBackend;
  throw new ErpError(
    ERP_ERROR_CODES.CONFIG_INVALID,
    `${ERP_WRITE_BACKEND_ENV} must be one of ${ERP_WRITE_BACKENDS.join('/')}; got an unsupported value`,
  );
}

/** OpenSSH SHA256 指纹规范化：`SHA256:<base64>`（去 padding）或 64 位 hex → 统一 SHA256 形式。 */
export function normalizeSshHostKeyFingerprint(raw: string): string {
  const value = String(raw ?? '').trim();
  if (!value) throw sshConfigError(`${ERP_SSH_HOST_KEY_SHA256_ENV} must not be empty`);
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    const base64 = Buffer.from(value, 'hex').toString('base64').replace(/=+$/, '');
    return `SHA256:${base64}`;
  }
  const body = value.startsWith('SHA256:') ? value.slice('SHA256:'.length).trim() : value;
  if (!/^[A-Za-z0-9+/]{43}$/.test(body.replace(/=+$/, ''))) {
    throw sshConfigError(
      `${ERP_SSH_HOST_KEY_SHA256_ENV} must be an OpenSSH SHA256 fingerprint (SHA256:<base64>) or 64 hex chars`,
    );
  }
  return `SHA256:${body.replace(/=+$/, '')}`;
}

function parseHost(raw: string | undefined): string {
  const value = envString(raw) ?? ERP_SSH_DEFAULT_HOST;
  if (value.length > 255 || !HOST_PATTERN.test(value)) {
    throw sshConfigError(`${ERP_SSH_HOST_ENV} must be a hostname or IPv4 address without whitespace or user@ prefix`);
  }
  return value;
}

function parseUser(raw: string | undefined): string {
  const value = envString(raw) ?? ERP_SSH_DEFAULT_USER;
  if (!USER_PATTERN.test(value)) {
    throw sshConfigError(`${ERP_SSH_USER_ENV} must match ${USER_PATTERN.source}`);
  }
  return value;
}

/** SecretRef 解析：任何非 `env:`/`file:` 的值（明文口令）→ ERP_CONFIG_INVALID。 */
function parseSshPasswordSecret(raw: string | undefined): SecretRef {
  const value = envString(raw) ?? ERP_SSH_DEFAULT_PASSWORD_SECRET;
  try {
    return parseSecretRef(value, ERP_SSH_PASSWORD_SECRET_ENV);
  } catch {
    throw sshConfigError(
      `${ERP_SSH_PASSWORD_SECRET_ENV} must be a SecretRef (env:<NAME> or file:<path>); plaintext passwords are rejected`,
    );
  }
}

/**
 * 解析 SSH 设置。`ERP_SSH_PASSWORD` 明文哨兵出现即拒绝（先于任何连接/解析）。
 */
export function loadErpSshSettings(env: NodeJS.ProcessEnv = process.env): ErpSshSettings {
  if (envString(env[ERP_SSH_PASSWORD_ENV])) {
    throw sshConfigError(
      `plaintext ${ERP_SSH_PASSWORD_ENV} is not accepted; use ${ERP_SSH_PASSWORD_SECRET_ENV}=env:<NAME> or file:<path>`,
    );
  }
  const pinRaw = envString(env[ERP_SSH_HOST_KEY_SHA256_ENV]);
  return {
    host: parseHost(env[ERP_SSH_HOST_ENV]),
    port: intInRange(env[ERP_SSH_PORT_ENV], ERP_SSH_DEFAULT_PORT, 1, 65_535, ERP_SSH_PORT_ENV),
    user: parseUser(env[ERP_SSH_USER_ENV]),
    password: parseSshPasswordSecret(env[ERP_SSH_PASSWORD_SECRET_ENV]),
    hostKeySha256: pinRaw ? normalizeSshHostKeyFingerprint(pinRaw) : null,
    readyTimeoutMs: intInRange(
      env[ERP_SSH_READY_TIMEOUT_MS_ENV],
      ERP_SSH_DEFAULT_READY_TIMEOUT_MS,
      1_000,
      300_000,
      ERP_SSH_READY_TIMEOUT_MS_ENV,
    ),
    execTimeoutMs: intInRange(
      env[ERP_SSH_EXEC_TIMEOUT_MS_ENV],
      ERP_SSH_DEFAULT_EXEC_TIMEOUT_MS,
      1_000,
      300_000,
      ERP_SSH_EXEC_TIMEOUT_MS_ENV,
    ),
  };
}

/** 解析写后端选择（未设置 → ssh-program）。 */
export function loadErpWriteBackendSettings(env: NodeJS.ProcessEnv = process.env): ErpWriteBackendSettings {
  const explicit = parseErpWriteBackend(env[ERP_WRITE_BACKEND_ENV]);
  return {
    writeBackend: explicit ?? 'ssh-program',
    source: explicit ? 'explicit' : 'default',
    ssh: loadErpSshSettings(env),
  };
}

/**
 * SSH 程序写配置校验（**懒校验**：仅在首次写时调用，保证读工具不受写配置缺失影响）。
 * 失败 → `ERP_CONFIG_INVALID`（fail-closed，不回落 DB UPDATE / mock）。
 */
export function assertErpSshConfiguration(settings: ErpSshSettings): void {
  if (!settings.host || !HOST_PATTERN.test(settings.host)) {
    throw sshConfigError(`${ERP_SSH_HOST_ENV} is invalid`);
  }
  if (!Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65_535) {
    throw sshConfigError(`${ERP_SSH_PORT_ENV} must be an integer in [1, 65535]`);
  }
  if (!settings.user || !USER_PATTERN.test(settings.user)) {
    throw sshConfigError(`${ERP_SSH_USER_ENV} is invalid`);
  }
  if (!settings.password) {
    throw sshConfigError(`ssh-program write backend requires ${ERP_SSH_PASSWORD_SECRET_ENV} (SecretRef)`);
  }
  if (!settings.hostKeySha256) {
    throw sshConfigError(
      `ssh-program write backend requires ${ERP_SSH_HOST_KEY_SHA256_ENV} (pinned host key; unpinned host keys are rejected)`,
    );
  }
  normalizeSshHostKeyFingerprint(settings.hostKeySha256);
}

/**
 * 把 SecretRef 解析结果规范化为 `{user, password}`：
 *   - 纯文本 → password；
 *   - JSON `{"user","password"}` → 两者（user 必须与 ERP_SSH_USER 一致，若两者都有）。
 * 错误信息绝不包含解析出的值。
 */
export function parseSshCredentialPayload(
  raw: string,
  configuredUser: string | null,
): { user: string; password: string } {
  const text = String(raw ?? '').trim();
  if (!text) throw sshConfigError('ERP SSH SecretRef resolved to an empty value');
  let payloadUser: string | null = null;
  let password = text;
  if (text.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw sshConfigError('ERP SSH SecretRef JSON is not valid JSON');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw sshConfigError('ERP SSH SecretRef JSON must be an object');
    }
    const record = parsed as Record<string, unknown>;
    password = typeof record.password === 'string' ? record.password : '';
    payloadUser = typeof record.user === 'string' && record.user.trim() ? record.user.trim() : null;
    if (!password) throw sshConfigError('ERP SSH SecretRef JSON must contain a non-empty "password" field');
  }
  const user = configuredUser?.trim() || payloadUser;
  if (!user) {
    throw sshConfigError(`ERP SSH user is missing: set ${ERP_SSH_USER_ENV} or include "user" in the SecretRef payload`);
  }
  if (configuredUser && payloadUser && configuredUser.trim() !== payloadUser) {
    throw sshConfigError(`ERP SSH SecretRef "user" does not match ${ERP_SSH_USER_ENV}`);
  }
  return { user, password };
}

/** 可安全写日志/审计/端点的配置视图（只有主机/用户/引用名/指纹，没有口令）。 */
export function erpSshConfigView(settings: ErpSshSettings): Record<string, unknown> {
  return {
    host: settings.host,
    port: settings.port,
    user: settings.user,
    passwordRef: settings.password ? `${settings.password.scheme}:${settings.password.name}` : null,
    hostKeySha256: settings.hostKeySha256,
    hostKeyPinned: Boolean(settings.hostKeySha256),
    readyTimeoutMs: settings.readyTimeoutMs,
    execTimeoutMs: settings.execTimeoutMs,
    legacyHostKeyAlgorithms: ['ssh-rsa', 'rsa-sha2-256', 'rsa-sha2-512'],
    shell: '/bin/ksh',
    loginProfile: '/u1/usr/profile/profile.topprod',
    program: '/u1/topprod/topcust/czz/42r/czzp003.42r',
  };
}
