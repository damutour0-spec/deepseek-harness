/**
 * EAAGP-PHASE2-P0 / P0-7（task-76）：Oracle 11g 直连驱动（node-oracledb thick + Instant Client 19.28）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §5.3 / §7。
 *
 * 为什么必须是 thick：
 *   - 目标库是 Oracle **11.2.0.3**；node-oracledb thin 模式不支持 11.2 → 必须 `initOracleClient({libDir})`
 *     使用服务器 `/opt/oracle/instantclient_19_28`（19.28 客户端可连 11.2 服务端）。
 *
 * 设计：
 *   - 驱动对象可注入（测试用 fake oracledb；生产用 `require('oracledb')` 懒加载）；
 *   - 连接池**懒创建**：adapter 构造是同步的，首次工具调用才 init thick + createPool（配置非法仍 fail-closed）；
 *   - 凭证只在建池瞬间从 SecretRef 解析，不进入配置视图/审计/错误/日志；
 *   - 任何驱动/连接/执行失败都收敛为 `ERP_DB_*` 错误，原始 message 不外泄（可能含连接串/值）。
 */
import { createRequire } from 'node:module';
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import { parseOracleCredentialPayload, type ErpDbSettings } from './erp-db-config.js';
import type { SecretResolver } from './erp-types.js';

/* ==================== 驱动端口（只声明本卡用到的子集） ==================== */

export interface OracleExecuteOptions {
  outFormat?: number | string;
  autoCommit?: boolean;
  maxRows?: number;
}

export interface OracleResult {
  rows?: unknown;
  rowsAffected?: number;
}

export interface OracleConnection {
  callTimeout?: number;
  execute(sql: string, binds?: Record<string, unknown>, options?: OracleExecuteOptions): Promise<OracleResult>;
  close(): Promise<void>;
}

export interface OraclePool {
  getConnection(): Promise<OracleConnection>;
  close(drainTime?: number): Promise<void>;
}

/** node-oracledb 的真实形状（仅本卡用到的部分）。 */
export interface OracleDriver {
  initOracleClient(options?: { libDir?: string }): void;
  createPool(options: Record<string, unknown>): Promise<OraclePool>;
  OUT_FORMAT_OBJECT: number | string;
}

let cachedRealDriver: OracleDriver | null = null;

/**
 * 生产驱动加载：`require('oracledb')`（CJS，避免 tsc 依赖 `@types/oracledb`；
 * 包已在 governance/package.json dependencies 固定，容器 `npm ci --omit=dev` 安装）。
 */
export function loadOracleDriver(): OracleDriver {
  if (cachedRealDriver) return cachedRealDriver;
  try {
    const require = createRequire(import.meta.url);
    const loaded = require('oracledb') as Record<string, unknown>;
    if (typeof loaded.initOracleClient !== 'function' || typeof loaded.createPool !== 'function') {
      throw new Error('oracledb module does not expose the expected API');
    }
    cachedRealDriver = loaded as unknown as OracleDriver;
    return cachedRealDriver;
  } catch (error) {
    throw new ErpError(ERP_ERROR_CODES.DB_DRIVER_UNAVAILABLE, 'the oracledb driver module is not available', {
      cause: error,
    });
  }
}

/** 测试注入 fake 驱动时清理缓存（生产无调用方）。 */
export function resetOracleDriverCache(): void {
  cachedRealDriver = null;
}

/* ==================== 错误收敛 ==================== */

/** Oracle 驱动错误的稳定码（ORA-xxxxx / NJS-xxx / DPI-xxxx）；未知 → null。 */
export function oracleErrorCodeOf(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    const match = /^(ORA|NJS|DPI)-\d+/.exec(code.trim());
    if (match) return match[0];
  }
  const errorNum = (error as { errorNum?: unknown }).errorNum;
  if (typeof errorNum === 'number' && Number.isInteger(errorNum) && errorNum >= 0) {
    return `ORA-${String(errorNum).padStart(5, '0')}`;
  }
  return null;
}

function mapOracleError(error: unknown, stage: 'client' | 'connect' | 'read' | 'write'): ErpError {
  if (error instanceof ErpError) return error;
  const oracleCode = oracleErrorCodeOf(error);
  if (stage === 'client') {
    return new ErpError(ERP_ERROR_CODES.DB_CLIENT_UNAVAILABLE, `Oracle Instant Client thick init failed${oracleCode ? ` (${oracleCode})` : ''}`, {
      details: { stage, oracleCode },
      cause: error,
    });
  }
  if (stage === 'connect') {
    return new ErpError(ERP_ERROR_CODES.DB_CONNECT_FAILED, `Oracle connection failed${oracleCode ? ` (${oracleCode})` : ''}`, {
      details: { stage, oracleCode },
      cause: error,
    });
  }
  if (stage === 'write') {
    return new ErpError(ERP_ERROR_CODES.DB_WRITE_FAILED, `Oracle write failed${oracleCode ? ` (${oracleCode})` : ''}`, {
      details: { stage, oracleCode },
      cause: error,
    });
  }
  return new ErpError(ERP_ERROR_CODES.DB_QUERY_FAILED, `Oracle read failed${oracleCode ? ` (${oracleCode})` : ''}`, {
    details: { stage, oracleCode },
    cause: error,
  });
}

/* ==================== 连接池（懒初始化） ==================== */

const initializedDrivers = new WeakSet<object>();

export type OraclePoolState = 'uninitialized' | 'initializing' | 'ready' | 'closed' | 'failed';

export interface OraclePoolManager {
  readonly source: string;
  state(): OraclePoolState;
  execute(
    sql: string,
    binds: Record<string, unknown>,
    options: { operation: 'read' | 'write'; maxRows?: number },
  ): Promise<OracleResult>;
  close(): Promise<void>;
}

export interface OraclePoolManagerOptions {
  settings: ErpDbSettings;
  secretResolver: SecretResolver;
  /** 测试注入 fake oracledb；缺省懒加载真实 `oracledb`。 */
  driver?: OracleDriver;
}

/**
 * 创建连接池管理器：首次 `execute` 时解析 SecretRef → init thick → createPool。
 * 失败不缓存成功态、不降级 mock；下一次调用重新尝试（仍失败仍 fail-closed）。
 */
export function createOraclePoolManager(options: OraclePoolManagerOptions): OraclePoolManager {
  const { settings, secretResolver } = options;
  let driver: OracleDriver | null = options.driver ?? null;
  let pool: OraclePool | null = null;
  let creating: Promise<OraclePool> | null = null;
  let state: OraclePoolState = 'uninitialized';
  let closed = false;

  const source = `oracle-db:${settings.connectString ?? '(unconfigured)'}`;

  async function create(): Promise<OraclePool> {
    const resolve = async (): Promise<OraclePool> => {
      if (closed) {
        throw new ErpError(ERP_ERROR_CODES.DB_CONNECT_FAILED, 'Oracle pool is closed');
      }
      if (pool) return pool;
      const activeDriver = driver ?? (driver = loadOracleDriver());
      if (!settings.password) {
        throw new ErpError(ERP_ERROR_CODES.DB_CONFIG_INVALID, 'Oracle SecretRef is required');
      }
      // 解析失败 → ERP_SECRET_UNRESOLVED（既有语义：只报引用名，不回显值）。
      const raw = await secretResolver.resolve(settings.password);
      const credential = parseOracleCredentialPayload(raw, settings.user);
      if (!initializedDrivers.has(activeDriver)) {
        try {
          activeDriver.initOracleClient({ libDir: settings.clientLibDir ?? undefined });
        } catch (error) {
          throw mapOracleError(error, 'client');
        }
        initializedDrivers.add(activeDriver);
      }
      let createdPool: OraclePool;
      try {
        createdPool = await activeDriver.createPool({
          user: credential.user,
          password: credential.password,
          connectString: settings.connectString,
          poolMin: settings.poolMin,
          poolMax: settings.poolMax,
          poolTimeout: settings.poolTimeoutSeconds,
          queueTimeout: settings.queueTimeoutMs,
        });
      } catch (error) {
        throw mapOracleError(error, 'connect');
      }
      // close() 与首次建池并发：不要泄漏已建好的池。
      if (closed) {
        await createdPool.close(0).catch(() => {});
        throw new ErpError(ERP_ERROR_CODES.DB_CONNECT_FAILED, 'Oracle pool was closed during initialization');
      }
      // SQL 执行的读超时（OCI callTimeout；19c 客户端对 11.2 服务端生效）。
      pool = createdPool;
      state = 'ready';
      return createdPool;
    };

    state = 'initializing';
    const pending = resolve();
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
    source,
    state: () => state,
    async execute(sql, binds, execOptions) {
      const activePool = await (pool ?? (creating ?? create()));
      let connection: OracleConnection;
      try {
        connection = await activePool.getConnection();
      } catch (error) {
        throw mapOracleError(error, 'connect');
      }
      try {
        try {
          if (settings.queryTimeoutMs > 0) connection.callTimeout = settings.queryTimeoutMs;
        } catch {
          // 客户端不支持 callTimeout 时忽略（不改变 fail-closed 语义）。
        }
        return await connection.execute(sql, binds, {
          outFormat: (driver ?? loadOracleDriver()).OUT_FORMAT_OBJECT,
          autoCommit: execOptions.operation === 'write',
          ...(execOptions.maxRows === undefined ? {} : { maxRows: execOptions.maxRows }),
        });
      } catch (error) {
        throw mapOracleError(error, execOptions.operation === 'write' ? 'write' : 'read');
      } finally {
        try {
          await connection.close();
        } catch {
          // 关闭失败不影响已取到的结果；连接由池回收。
        }
      }
    },
    async close() {
      closed = true;
      state = 'closed';
      const activePool = pool;
      pool = null;
      creating = null;
      if (activePool) await activePool.close(0);
    },
  };
}
