/**
 * EAAGP-PHASE2-P1 / P1-14：QMS 真实后端（MySQL 8.0 只读）+ MCP 工具后端接线。
 *
 * 已验证事实（Manager 提供，2026-11-26）：
 *   - MySQL `10.0.6.179:3306`，库 `lcmysql`，只读账号 `eaagp_ro`（仅 SELECT）；
 *   - SecretRef `file:/run/secrets/qms-mysql.json`（宿主
 *     `/opt/eaagp/.runtime/security/qms-mysql.json`，容器只读挂载）；
 *   - 主表 `qpm_incoming_material_problem`（29,263 行），字段见 §SQL。
 *
 * 设计约束（任务硬约束）：
 *   - 只读：只构造/执行单条 `SELECT`；`multipleStatements:false`；`LIMIT` 强制
 *     （默认 20，上限 50）；任何非 SELECT 语句在触达驱动前拒绝；
 *   - 参数化：所有用户输入只进 `values[]`（mysql2 客户端转义），**不拼 SQL 文本**；
 *   - 超时：单次查询（含取连接）≤ `QMS_DB_QUERY_TIMEOUT_MS`，默认 8000ms，
 *     配置上限 10000ms；超时 `destroy()` 连接，不返回伪造结果；
 *   - 连接池：懒创建（构造 adapter 不联网/不读盘），首次查询才解析 SecretRef 并建池；
 *   - 凭证：只允许 SecretRef（`env:`/`file:`），SecretRef 文件是 JSON
 *     `{host,port,database,user,password}`；密码只出现在 `createPool` 的局部变量，
 *     不写入日志/错误/审计/配置视图；
 *   - 错误收敛：驱动原始 message 不外泄（可能含 `user@host`/连接串），只暴露稳定
 *     域内码 + 脱敏 details（stage/mysqlCode）。
 *
 * 契约：docs/contracts/phase2-p1-tool-implementation-notes.md §10（P1-14）、
 *       docs/ops/p1-tool-qms-runbook.md。
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, resolve as resolvePath } from 'node:path';
import { QMS_ERROR_CODES, QmsAdapterError, QMS_RESULT_SCHEMA_VERSION } from './qms-core.js';
import type {
  QmsQualityRecord,
  QmsQualityRecordAdapter,
  QmsSearchQuery,
  QmsSearchResult,
} from './qms-tool-adapter.js';

/* ==================== 环境变量与默认值 ==================== */

export const QMS_DB_MODE_ENV = 'QMS_DB_MODE';
export const QMS_MYSQL_SECRET_ENV = 'QMS_MYSQL_SECRET';
/** 明文密码哨兵：出现即拒绝（不得把密码放进普通 env）。 */
export const QMS_MYSQL_PASSWORD_ENV = 'QMS_MYSQL_PASSWORD';
export const QMS_MYSQL_HOST_ENV = 'QMS_MYSQL_HOST';
export const QMS_MYSQL_PORT_ENV = 'QMS_MYSQL_PORT';
export const QMS_MYSQL_DATABASE_ENV = 'QMS_MYSQL_DATABASE';
export const QMS_DB_POOL_MAX_ENV = 'QMS_DB_POOL_MAX';
export const QMS_DB_CONNECT_TIMEOUT_MS_ENV = 'QMS_DB_CONNECT_TIMEOUT_MS';
export const QMS_DB_QUERY_TIMEOUT_MS_ENV = 'QMS_DB_QUERY_TIMEOUT_MS';

/** 生产容器内挂载路径（宿主 /opt/eaagp/.runtime/security/qms-mysql.json）。 */
export const QMS_MYSQL_DEFAULT_SECRET_REF = 'file:/run/secrets/qms-mysql.json';

export const QMS_DB_DEFAULT_POOL_MAX = 4;
export const QMS_DB_DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
export const QMS_DB_DEFAULT_QUERY_TIMEOUT_MS = 8_000;
/** 查询超时硬上限：任务要求 ≤10s。 */
export const QMS_DB_MAX_QUERY_TIMEOUT_MS = 10_000;
export const QMS_DB_DEFAULT_LIMIT = 20;
export const QMS_DB_MAX_LIMIT = 50;

export const QMS_MYSQL_TABLE = 'qpm_incoming_material_problem';

/* ==================== SecretRef（本域自包含，避免与 ERP 配置耦合） ==================== */

export type QmsSecretScheme = 'env' | 'file';

export interface QmsSecretRef {
  scheme: QmsSecretScheme;
  name: string;
}

export interface QmsSecretResolver {
  resolve(ref: QmsSecretRef): Promise<string>;
}

const SECRET_REF_PATTERN = /^(env|file):(.+)$/;

function dbConfigError(message: string, details: Record<string, unknown> = {}): QmsAdapterError {
  return new QmsAdapterError(QMS_ERROR_CODES.DB_CONFIG_INVALID, message, 503, details);
}

/** 解析 SecretRef；明文（含 `user:pass@host`）直接拒绝，不回显原值。 */
export function parseQmsSecretRef(value: unknown, field = QMS_MYSQL_SECRET_ENV): QmsSecretRef {
  if (typeof value !== 'string' || !value.trim()) {
    throw dbConfigError(`${field} must be a SecretRef string (env:<NAME> or file:<path>)`, { field });
  }
  const match = SECRET_REF_PATTERN.exec(value.trim());
  if (!match) {
    throw dbConfigError(
      `${field} must use a supported SecretRef scheme (env:<NAME> or file:<path>); plaintext credentials are rejected`,
      { field },
    );
  }
  const name = match[2].trim();
  if (!name) throw dbConfigError(`${field} SecretRef is missing its target name/path`, { field });
  return { scheme: match[1] as QmsSecretScheme, name };
}

export function qmsSecretRefToString(ref: QmsSecretRef): string {
  return `${ref.scheme}:${ref.name}`;
}

export interface QmsSecretResolverOptions {
  env?: NodeJS.ProcessEnv;
  baseDir?: string;
}

/**
 * 默认解析器：`env:` 读进程环境、`file:` 读受控凭证文件（去尾换行）。
 * 错误只报引用名，不报值；文件内容（可能含密码）永不进入错误 message。
 */
export function createQmsSecretResolver(options: QmsSecretResolverOptions = {}): QmsSecretResolver {
  const env = options.env ?? process.env;
  const baseDir = options.baseDir ?? process.cwd();
  return {
    async resolve(ref: QmsSecretRef): Promise<string> {
      if (ref.scheme === 'env') {
        const value = env[ref.name];
        if (typeof value !== 'string' || !value.length) {
          throw dbConfigError(`QMS secret env:${ref.name} is not set`, { secretRef: qmsSecretRefToString(ref) });
        }
        return value;
      }
      const target = isAbsolute(ref.name) ? ref.name : resolvePath(baseDir, ref.name);
      let raw: string;
      try {
        raw = await readFile(target, 'utf8');
      } catch {
        throw dbConfigError(`QMS secret file:${ref.name} cannot be read`, { secretRef: qmsSecretRefToString(ref) });
      }
      const value = raw.replace(/\r?\n$/, '');
      if (!value.trim()) {
        throw dbConfigError(`QMS secret file:${ref.name} is empty`, { secretRef: qmsSecretRefToString(ref) });
      }
      return value;
    },
  };
}

/* ==================== 配置（只存 SecretRef，不存口令） ==================== */

export interface QmsMysqlSettings {
  secretRef: QmsSecretRef;
  /** 非敏感路由覆盖（可选，优先于 SecretRef payload 中的同名字段）。 */
  hostOverride: string | null;
  portOverride: number | null;
  databaseOverride: string | null;
  poolMax: number;
  connectTimeoutMs: number;
  queryTimeoutMs: number;
  defaultLimit: number;
  maxLimit: number;
}

const envString = (raw: string | undefined): string | null => {
  const value = String(raw ?? '').trim();
  return value ? value : null;
};

function intInRange(raw: string | undefined, fallback: number, min: number, max: number, field: string): number {
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw dbConfigError(`${field} must be an integer in [${min}, ${max}]`, { field });
  }
  return value;
}

function parseHost(raw: string | null, field: string): string | null {
  if (!raw) return null;
  if (raw.length > 255) throw dbConfigError(`${field} is too long (max 255)`, { field });
  // 拒绝空白/控制字符与连接串形态（`user:pass@host`、socket 路径）。
  if (/[\s\x00-\x1f\x7f]/.test(raw) || raw.includes('@') || raw.includes('/')) {
    throw dbConfigError(`${field} must be a bare hostname/IP (no credentials, no path)`, { field });
  }
  return raw;
}

function parsePort(raw: string | null, field: string): number | null {
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw dbConfigError(`${field} must be an integer in [1, 65535]`, { field });
  }
  return value;
}

/**
 * 解析 MySQL 连接设置。构造期只做**纯校验**（不读 secret 文件、不联网）。
 * `QMS_MYSQL_PASSWORD` 明文变量出现即拒绝（先于任何连接尝试）。
 */
export function loadQmsMysqlSettings(env: NodeJS.ProcessEnv = process.env): QmsMysqlSettings {
  if (envString(env[QMS_MYSQL_PASSWORD_ENV])) {
    throw dbConfigError(
      `plaintext ${QMS_MYSQL_PASSWORD_ENV} is not accepted; use ${QMS_MYSQL_SECRET_ENV}=env:<NAME> or file:<path>`,
      { field: QMS_MYSQL_PASSWORD_ENV },
    );
  }
  const secretRef = parseQmsSecretRef(
    envString(env[QMS_MYSQL_SECRET_ENV]) ?? QMS_MYSQL_DEFAULT_SECRET_REF,
    QMS_MYSQL_SECRET_ENV,
  );
  return {
    secretRef,
    hostOverride: parseHost(envString(env[QMS_MYSQL_HOST_ENV]), QMS_MYSQL_HOST_ENV),
    portOverride: parsePort(envString(env[QMS_MYSQL_PORT_ENV]), QMS_MYSQL_PORT_ENV),
    databaseOverride: (() => {
      const raw = envString(env[QMS_MYSQL_DATABASE_ENV]);
      if (!raw) return null;
      if (!/^[A-Za-z0-9_$-]{1,64}$/.test(raw)) {
        throw dbConfigError(`${QMS_MYSQL_DATABASE_ENV} must match ^[A-Za-z0-9_$-]{1,64}$`, {
          field: QMS_MYSQL_DATABASE_ENV,
        });
      }
      return raw;
    })(),
    poolMax: intInRange(env[QMS_DB_POOL_MAX_ENV], QMS_DB_DEFAULT_POOL_MAX, 1, 10, QMS_DB_POOL_MAX_ENV),
    connectTimeoutMs: intInRange(
      env[QMS_DB_CONNECT_TIMEOUT_MS_ENV],
      QMS_DB_DEFAULT_CONNECT_TIMEOUT_MS,
      100,
      QMS_DB_MAX_QUERY_TIMEOUT_MS,
      QMS_DB_CONNECT_TIMEOUT_MS_ENV,
    ),
    queryTimeoutMs: intInRange(
      env[QMS_DB_QUERY_TIMEOUT_MS_ENV],
      QMS_DB_DEFAULT_QUERY_TIMEOUT_MS,
      100,
      QMS_DB_MAX_QUERY_TIMEOUT_MS,
      QMS_DB_QUERY_TIMEOUT_MS_ENV,
    ),
    defaultLimit: QMS_DB_DEFAULT_LIMIT,
    maxLimit: QMS_DB_MAX_LIMIT,
  };
}

/** 可安全写日志/审计的配置视图（只有引用名与超时，无口令/连接串）。 */
export function qmsMysqlConfigView(settings: QmsMysqlSettings): Record<string, unknown> {
  return {
    mode: 'mysql',
    driver: 'mysql2',
    table: QMS_MYSQL_TABLE,
    secretRef: qmsSecretRefToString(settings.secretRef),
    hostOverride: settings.hostOverride,
    portOverride: settings.portOverride,
    databaseOverride: settings.databaseOverride,
    poolMax: settings.poolMax,
    connectTimeoutMs: settings.connectTimeoutMs,
    queryTimeoutMs: settings.queryTimeoutMs,
    defaultLimit: settings.defaultLimit,
    maxLimit: settings.maxLimit,
    readOnly: true,
    statements: ['SELECT'],
  };
}

/* ==================== SecretRef payload（host/port/database/user/password） ==================== */

export interface QmsMysqlCredential {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

function nonEmptyCredentialString(record: Record<string, unknown>, key: string, maxLength: number): string {
  const value = record[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw dbConfigError(`QMS MySQL SecretRef JSON must contain a non-empty "${key}" field`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw dbConfigError(`QMS MySQL SecretRef JSON "${key}" is invalid`);
  }
  return trimmed;
}

/**
 * 解析 SecretRef 文件内容：JSON `{host,port,database,user,password}`。
 * 错误 message 只含字段名，不含任何值（尤其 password）。
 */
export function parseQmsMysqlCredential(
  raw: string,
  settings?: Pick<QmsMysqlSettings, 'hostOverride' | 'portOverride' | 'databaseOverride'>,
): QmsMysqlCredential {
  const text = String(raw ?? '').trim();
  if (!text) throw dbConfigError('QMS MySQL SecretRef resolved to an empty value');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw dbConfigError('QMS MySQL SecretRef JSON is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw dbConfigError('QMS MySQL SecretRef JSON must be an object');
  }
  const record = parsed as Record<string, unknown>;
  const host = parseHost(
    typeof record.host === 'string' ? record.host.trim() : null,
    'QMS MySQL SecretRef "host"',
  );
  if (!host) throw dbConfigError('QMS MySQL SecretRef JSON must contain a non-empty "host" field');
  const rawPort = record.port;
  const port = parsePort(
    typeof rawPort === 'number' && Number.isInteger(rawPort) ? String(rawPort)
      : typeof rawPort === 'string' ? rawPort.trim()
        : null,
    'QMS MySQL SecretRef "port"',
  );
  if (port === null) throw dbConfigError('QMS MySQL SecretRef JSON must contain a "port" field');
  const databaseRaw = nonEmptyCredentialString(record, 'database', 64);
  if (!/^[A-Za-z0-9_$-]{1,64}$/.test(databaseRaw)) {
    throw dbConfigError('QMS MySQL SecretRef JSON "database" is invalid');
  }
  const user = nonEmptyCredentialString(record, 'user', 128);
  const password = typeof record.password === 'string' ? record.password : '';
  if (!password || password.length > 1024) {
    throw dbConfigError('QMS MySQL SecretRef JSON must contain a non-empty "password" field');
  }
  return {
    host: settings?.hostOverride ?? host,
    port: settings?.portOverride ?? port,
    database: settings?.databaseOverride ?? databaseRaw,
    user,
    password,
  };
}

/* ==================== 驱动端口（测试注入 fake；生产懒加载 mysql2/promise） ==================== */

export interface QmsMysqlConnection {
  query(sql: string, values?: unknown[]): Promise<unknown>;
  release?(): void;
  destroy?(): void;
}

export interface QmsMysqlPool {
  getConnection(): Promise<QmsMysqlConnection>;
  close?(): Promise<void>;
  end?(): Promise<void>;
}

export interface QmsMysqlDriver {
  createPool(options: Record<string, unknown>): QmsMysqlPool | Promise<QmsMysqlPool>;
}

let cachedRealDriver: QmsMysqlDriver | null = null;

/**
 * 生产驱动加载：`require('mysql2/promise')`（CJS；避免 tsc 依赖 mysql2 类型，
 * 包已在 governance/package.json dependencies 固定）。
 */
export function loadMysqlDriver(): QmsMysqlDriver {
  if (cachedRealDriver) return cachedRealDriver;
  try {
    const require = createRequire(import.meta.url);
    const loaded = require('mysql2/promise') as Record<string, unknown>;
    if (typeof loaded.createPool !== 'function') {
      throw new Error('mysql2/promise does not expose createPool');
    }
    cachedRealDriver = loaded as unknown as QmsMysqlDriver;
    return cachedRealDriver;
  } catch {
    throw new QmsAdapterError(
      QMS_ERROR_CODES.DB_DRIVER_UNAVAILABLE,
      'the mysql2 driver module is not available (dependency mysql2/promise missing)',
      503,
    );
  }
}

/** 测试注入 fake 驱动时清理缓存（生产无调用方）。 */
export function resetMysqlDriverCache(): void {
  cachedRealDriver = null;
}

/* ==================== 错误收敛（原始 message 一律不外泄） ==================== */

/** 驱动错误码（`ER_*`/`ECONNREFUSED` 等）只保留安全字符集；未知 → null。 */
export function mysqlErrorCodeOf(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    const trimmed = code.trim();
    if (/^[A-Z][A-Z0-9_]{1,60}$/.test(trimmed)) return trimmed;
  }
  const errno = (error as { errno?: unknown }).errno;
  if (typeof errno === 'number' && Number.isInteger(errno) && errno > 0) return `ERRNO_${errno}`;
  return null;
}

const AUTH_ERROR_CODES: ReadonlySet<string> = new Set([
  'ER_ACCESS_DENIED_ERROR',
  'ER_DBACCESS_DENIED_ERROR',
  'ER_TABLEACCESS_DENIED_ERROR',
  'ER_COLUMNACCESS_DENIED_ERROR',
  'ER_PROCACCESS_DENIED_ERROR',
  'ER_SPECIFIC_ACCESS_DENIED_ERROR',
  'ER_HOST_NOT_PRIVILEGED',
  'ER_CANT_CREATE_USER_WITH_GRANT',
  'ERRNO_1045',
  'ERRNO_1044',
  'ERRNO_1142',
]);

const CONFIG_ERROR_CODES: ReadonlySet<string> = new Set(['ER_BAD_DB_ERROR', 'ER_BAD_HOST_ERROR']);

type QmsMysqlErrorStage = 'connect' | 'read';

/**
 * 驱动/连接/查询错误 → 稳定 QMS 域内码。
 * message 只含阶段 + 错误码，**不转发**驱动 `message`/`sqlMessage`（可能含账号/连接串）。
 */
export function mapMysqlError(error: unknown, stage: QmsMysqlErrorStage): QmsAdapterError {
  if (error instanceof QmsAdapterError) return error;
  const mysqlCode = mysqlErrorCodeOf(error);
  const suffix = mysqlCode ? ` (${mysqlCode})` : '';
  if (mysqlCode && CONFIG_ERROR_CODES.has(mysqlCode)) {
    return new QmsAdapterError(
      QMS_ERROR_CODES.DB_CONFIG_INVALID,
      `QMS MySQL configuration rejected by server${suffix}`,
      503,
      { stage, mysqlCode },
    );
  }
  if (mysqlCode && AUTH_ERROR_CODES.has(mysqlCode)) {
    return new QmsAdapterError(
      QMS_ERROR_CODES.SOURCE_AUTH_FAILED,
      `QMS MySQL authentication failed${suffix}`,
      502,
      { stage, mysqlCode },
    );
  }
  if (stage === 'connect') {
    return new QmsAdapterError(
      QMS_ERROR_CODES.DB_CONNECT_FAILED,
      `QMS MySQL connection failed${suffix}`,
      503,
      { stage, mysqlCode },
    );
  }
  return new QmsAdapterError(
    QMS_ERROR_CODES.DB_QUERY_FAILED,
    `QMS MySQL read failed${suffix}`,
    502,
    { stage, mysqlCode },
  );
}

/* ==================== SQL（唯一语句 + 强制 LIMIT + 全参数化） ==================== */

export interface QmsMysqlQueryPlan {
  sql: string;
  values: unknown[];
  limit: number;
}

const SELECT_COLUMNS = Object.freeze([
  'ID AS recordId',
  'CREATED_TIME AS createdAt',
  'PART_NO AS productNo',
  'BATCH AS batch',
  'FAILURE_MODE AS defectType',
  'COALESCE(UNQUALIFIED_DESCRIPTION, ERROR_DESCRIPTION) AS description',
  'INSPECTION_RESULT AS inspectionResult',
  'SUPPLIER_NAME AS supplier',
  'RELEVANCE_8D_FORM_NO AS eightDFormNo',
  'RELEVANCE_REDRESS_FORM_NO AS redressFormNo',
  'BAD_AMOUNT AS badAmount',
]);

/** 取查询用产品号：`productNo` 为 P1-14 规范名；`productCode` 是 P1-2 旧名（兼容）。 */
export function qmsQueryProductNo(query: QmsSearchQuery): string {
  const productNo = typeof query.productNo === 'string' ? query.productNo.trim() : '';
  if (productNo) return productNo;
  return typeof query.productCode === 'string' ? query.productCode.trim() : '';
}

function clampLimit(raw: unknown, defaultLimit: number, maxLimit: number): number {
  // 只接受真正的整数（数字字符串由 normalize 拒绝；Adapter 直接调用时兜底默认值）。
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) return defaultLimit;
  return Math.min(raw, maxLimit);
}

/**
 * 构造只读查询计划：**SQL 文本是常量**，用户输入只进入 `values[]`。
 * 强制 `LIMIT ?`（默认 20 / 上限 50），`ORDER BY CREATED_TIME DESC, ID DESC`。
 */
export function buildQmsMysqlQuery(
  query: QmsSearchQuery,
  bounds: { defaultLimit?: number; maxLimit?: number } = {},
): QmsMysqlQueryPlan {
  const defaultLimit = bounds.defaultLimit ?? QMS_DB_DEFAULT_LIMIT;
  const maxLimit = bounds.maxLimit ?? QMS_DB_MAX_LIMIT;
  const productNo = qmsQueryProductNo(query);
  if (!productNo) {
    throw new QmsAdapterError(QMS_ERROR_CODES.QUERY_INVALID, 'productNo is required (1..64 chars)', 422);
  }
  const values: unknown[] = [productNo];
  const conditions: string[] = ['PART_NO = ?'];
  const defectType = typeof query.defectType === 'string' ? query.defectType.trim() : '';
  if (defectType) {
    conditions.push('FAILURE_MODE = ?');
    values.push(defectType);
  }
  const batch = typeof query.batch === 'string' ? query.batch.trim() : '';
  if (batch) {
    conditions.push('BATCH = ?');
    values.push(batch);
  }
  const from = typeof query.from === 'string' ? query.from.trim() : '';
  if (from) {
    conditions.push('CREATED_TIME >= ?');
    values.push(from);
  }
  const to = typeof query.to === 'string' ? query.to.trim() : '';
  if (to) {
    conditions.push('CREATED_TIME <= ?');
    values.push(to);
  }
  const limit = clampLimit(query.limit, defaultLimit, maxLimit);
  const sql = [
    `SELECT ${SELECT_COLUMNS.join(', ')}`,
    `FROM ${QMS_MYSQL_TABLE}`,
    `WHERE ${conditions.join(' AND ')}`,
    'ORDER BY CREATED_TIME DESC, ID DESC',
    'LIMIT ?',
  ].join(' ');
  return { sql, values: [...values, limit], limit };
}

/** 只读守卫：任何非 SELECT 语句在触达驱动前拒绝（防御性，正常路径不会触发）。 */
export function assertReadOnlySql(sql: string): void {
  const trimmed = String(sql ?? '').trim();
  // 单语句 + 无注释：即使调用方误把用户输入拼进 SQL，也不允许追加语句/注释。
  if (!/^SELECT\b/i.test(trimmed) || trimmed.includes(';') || /(--|\/\*)/.test(trimmed)) {
    throw new QmsAdapterError(QMS_ERROR_CODES.WRITE_NOT_SUPPORTED, 'only SELECT statements are allowed (QMS is read-only)', 405);
  }
}

/* ==================== 行映射 ==================== */

const nullableString = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const text = typeof value === 'string' ? value : String(value);
  return text.length ? text : null;
};

const nullableNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const isoTimestamp = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const text = String(value).trim();
  if (!text) return null;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString();
};

/** 单行 → 对外契约；缺 `recordId` 视为响应非法（整批拒绝，不静默丢行）。 */
export function mapQmsMysqlRow(row: unknown): QmsQualityRecord {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new QmsAdapterError(QMS_ERROR_CODES.RESPONSE_INVALID, 'QMS MySQL returned a non-object row', 502);
  }
  const record = row as Record<string, unknown>;
  const recordId = nullableString(record.recordId);
  if (!recordId) {
    throw new QmsAdapterError(QMS_ERROR_CODES.RESPONSE_INVALID, 'QMS MySQL row is missing recordId', 502);
  }
  return {
    recordId,
    defectType: nullableString(record.defectType),
    description: nullableString(record.description) ?? '',
    productNo: nullableString(record.productNo) ?? '',
    batch: nullableString(record.batch),
    inspectionResult: nullableString(record.inspectionResult),
    supplier: nullableString(record.supplier),
    eightDFormNo: nullableString(record.eightDFormNo),
    redressFormNo: nullableString(record.redressFormNo),
    badAmount: nullableNumber(record.badAmount),
    createdAt: isoTimestamp(record.createdAt),
  };
}

function extractRows(result: unknown): unknown[] {
  if (Array.isArray(result)) {
    // mysql2/promise: [rows, fields]；fake 也可能直接返回 rows。
    if (result.length === 2 && Array.isArray(result[0])) return result[0] as unknown[];
    return result;
  }
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown }).rows)) {
    return (result as { rows: unknown[] }).rows;
  }
  throw new QmsAdapterError(QMS_ERROR_CODES.RESPONSE_INVALID, 'QMS MySQL returned an unexpected result shape', 502);
}

/* ==================== 连接池（懒创建 + 查询超时） ==================== */

export type QmsMysqlPoolState = 'uninitialized' | 'initializing' | 'ready' | 'failed' | 'closed';

interface QmsMysqlPoolPort {
  state(): QmsMysqlPoolState;
  queryRead(sql: string, values: unknown[], timeoutMs: number): Promise<unknown[]>;
  close(): Promise<void>;
}

interface QmsMysqlPoolPortOptions {
  settings: QmsMysqlSettings;
  secretResolver: QmsSecretResolver;
  driver?: QmsMysqlDriver;
}

function isThenable(value: unknown): value is Promise<unknown> {
  return Boolean(value) && typeof (value as { then?: unknown }).then === 'function';
}

/**
 * 超时包装：到 deadline 拒绝 `QMS_DB_QUERY_TIMEOUT`，并执行 `onTimeout`（destroy 连接）。
 * 迟到的 settle 被吞掉（避免 unhandledRejection），不会产生第二次结果。
 */
function raceDeadline<T>(
  promise: Promise<T>,
  deadline: number,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    // 定时器必须保持 ref。unref 在事件循环没有其它活跃句柄时（Node 22 的测试运行器、
    // 空闲进程）不会触发 deadline，查询 Promise 一直挂起，运行器随即取消同文件后续用例。
    // settle 时 clearTimeout，不会在查询结束后把进程留住。
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        onTimeout();
      } catch {
        // destroy 失败不改变超时语义。
      }
      reject(new QmsAdapterError(
        QMS_ERROR_CODES.DB_QUERY_TIMEOUT,
        `QMS MySQL query exceeded ${timeoutMs} ms`,
        504,
        { timeoutMs },
      ));
    }, Math.max(0, deadline - Date.now()));
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function createQmsMysqlPool(options: QmsMysqlPoolPortOptions): QmsMysqlPoolPort {
  const { settings, secretResolver } = options;
  let driver: QmsMysqlDriver | null = options.driver ?? null;
  let pool: QmsMysqlPool | null = null;
  let creating: Promise<QmsMysqlPool> | null = null;
  let state: QmsMysqlPoolState = 'uninitialized';
  let closed = false;

  async function create(): Promise<QmsMysqlPool> {
    if (closed) throw new QmsAdapterError(QMS_ERROR_CODES.DB_CONNECT_FAILED, 'QMS MySQL pool is closed', 503);
    const activeDriver = driver ?? (driver = loadMysqlDriver());
    // SecretRef 解析失败 → QMS_DB_CONFIG_INVALID（只报引用名，不回显值）。
    const raw = await secretResolver.resolve(settings.secretRef);
    const credential = parseQmsMysqlCredential(raw, settings);
    let created: QmsMysqlPool | Promise<QmsMysqlPool>;
    try {
      created = activeDriver.createPool({
        host: credential.host,
        port: credential.port,
        database: credential.database,
        user: credential.user,
        password: credential.password,
        connectionLimit: settings.poolMax,
        connectTimeout: settings.connectTimeoutMs,
        waitForConnections: true,
        queueLimit: 0,
        multipleStatements: false,
        namedPlaceholders: false,
        dateStrings: false,
        // DATETIME 按 UTC 解释并输出 ISO；避免随宿主时区漂移。
        timezone: 'Z',
        charset: 'utf8mb4',
        supportBigNumbers: true,
        bigNumberStrings: false,
        decimalNumbers: false,
        enableKeepAlive: true,
      });
      if (isThenable(created)) created = await created;
    } catch (error) {
      throw mapMysqlError(error, 'connect');
    }
    const createdPool = created as QmsMysqlPool;
    if (closed) {
      if (typeof createdPool.close === 'function') await createdPool.close().catch(() => {});
      else if (typeof createdPool.end === 'function') await createdPool.end().catch(() => {});
      throw new QmsAdapterError(QMS_ERROR_CODES.DB_CONNECT_FAILED, 'QMS MySQL pool was closed during initialization', 503);
    }
    pool = createdPool;
    state = 'ready';
    return createdPool;
  }

  async function getPool(): Promise<QmsMysqlPool> {
    if (pool) return pool;
    if (creating) return creating;
    state = 'initializing';
    const pending = create();
    creating = pending;
    try {
      return await pending;
    } catch (error) {
      state = 'failed';
      throw error;
    } finally {
      if (creating === pending) creating = null;
    }
  }

  return {
    state: () => state,
    async queryRead(sql, values, timeoutMs) {
      assertReadOnlySql(sql);
      const activePool = await getPool();
      const deadline = Date.now() + timeoutMs;

      // 1) 取连接（池满排队也纳入同一超时预算）。
      const pendingConnection = activePool.getConnection();
      let connection: QmsMysqlConnection;
      try {
        connection = await raceDeadline(pendingConnection, deadline, timeoutMs, () => {
          // 超时后连接可能稍后才到手：拿到即归还，避免泄漏。
          pendingConnection.then((late) => {
            try {
              late.release?.();
            } catch {
              // ignore
            }
          }).catch(() => {});
        });
      } catch (error) {
        throw mapMysqlError(error, 'connect');
      }

      // 2) 执行查询（超时 destroy 连接）。
      let destroyed = false;
      try {
        const result = await raceDeadline(
          Promise.resolve(connection.query(sql, values)),
          deadline,
          timeoutMs,
          () => {
            destroyed = true;
            try {
              connection.destroy?.();
            } catch {
              // destroy 失败不影响超时错误。
            }
          },
        );
        return extractRows(result);
      } catch (error) {
        throw mapMysqlError(error, 'read');
      } finally {
        if (!destroyed) {
          try {
            connection.release?.();
          } catch {
            // 归还失败由池回收。
          }
        }
      }
    },
    async close() {
      closed = true;
      state = 'closed';
      const activePool = pool;
      pool = null;
      creating = null;
      if (activePool) {
        if (typeof activePool.close === 'function') await activePool.close();
        else if (typeof activePool.end === 'function') await activePool.end();
      }
    },
  };
}

/* ==================== Adapter ==================== */

export interface QmsMysqlAdapter extends QmsQualityRecordAdapter {
  readonly mode: 'mysql';
  readonly settings: QmsMysqlSettings;
  configView(): Record<string, unknown>;
  state(): QmsMysqlPoolState;
}

export interface QmsMysqlAdapterOptions extends QmsMysqlPoolPortOptions {}

/**
 * 真实 QMS 只读 Adapter（MySQL 8.0）。
 * 构造期不读 secret、不联网；首次 `searchRecords` 才解析 SecretRef 并建池。
 */
export function createMysqlQmsAdapter(options: QmsMysqlAdapterOptions): QmsMysqlAdapter {
  const { settings, secretResolver, driver } = options;
  const pool = createQmsMysqlPool({ settings, secretResolver, driver });
  return {
    mode: 'mysql',
    settings,
    configView: () => qmsMysqlConfigView(settings),
    state: () => pool.state(),
    async searchRecords(query: QmsSearchQuery): Promise<QmsSearchResult> {
      const plan = buildQmsMysqlQuery(query, {
        defaultLimit: settings.defaultLimit,
        maxLimit: settings.maxLimit,
      });
      const rows = await pool.queryRead(plan.sql, plan.values, settings.queryTimeoutMs);
      const items = rows.map(mapQmsMysqlRow);
      return {
        schemaVersion: QMS_RESULT_SCHEMA_VERSION,
        items,
        total: items.length,
      };
    },
    async close(): Promise<void> {
      await pool.close();
    },
  };
}
