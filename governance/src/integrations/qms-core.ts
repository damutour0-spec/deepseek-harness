/**
 * EAAGP-PHASE2-P1 / P1-14：QMS 域共享契约（错误码 + 结果 schema 版本）。
 *
 * 为什么单独成文件：`qms-tool-adapter.ts`（Tool 内容/契约/mock）与
 * `qms-mysql-adapter.ts`（真实 MySQL 只读后端）都需要错误类型与结果版本；
 * 把共享项放在本文件，避免两者之间出现运行时循环依赖
 * （MySQL Adapter 只 `import type` 回 Tool Adapter，类型在编译期擦除）。
 *
 * 真实性边界：
 *   - 本文件不含任何连接信息/凭证；错误 message 与 details 由调用方按
 *     「不含密码/连接串」规则构造（见 qms-mysql-adapter.ts 的错误收敛）；
 *   - 错误码是域内码，**不进入** `TARGET_ERROR_CODES`（任务硬约束）。
 */

/** QMS 结果 schema 版本：P1-2 起用于 mock 与真实后端（字段集见 P1-14 实施注记）。 */
export const QMS_RESULT_SCHEMA_VERSION = 'eaagp.qms-quality-records/v1';

export const QMS_ERROR_CODES = Object.freeze({
  /** 入参非法（缺 productNo、limit 越界、未知字段、时间格式非法等）。 */
  QUERY_INVALID: 'QMS_QUERY_INVALID',
  /** Adapter 模式/配置不可用（fail-closed，不降级 mock）。 */
  ADAPTER_NOT_CONFIGURED: 'QMS_ADAPTER_NOT_CONFIGURED',
  /** Adapter 调用失败（非数据库特定原因）。 */
  ADAPTER_FAILED: 'QMS_ADAPTER_FAILED',
  /** 运行时/传输层无法解析可消费的 Tool 冻结版本（未 freeze/未 pin/会话 Entry 缺版本）。 */
  TOOL_VERSION_UNAVAILABLE: 'QMS_TOOL_VERSION_UNAVAILABLE',
  /** P1 不做 QMS 写；保留码（任何写语义调用）。 */
  WRITE_NOT_SUPPORTED: 'QMS_WRITE_NOT_SUPPORTED',
  /** MySQL 配置/SecretRef 非法（构造期 fail-closed，不发起连接）。 */
  DB_CONFIG_INVALID: 'QMS_DB_CONFIG_INVALID',
  /** 驱动模块不可用（mysql2 未安装/API 不符）。 */
  DB_DRIVER_UNAVAILABLE: 'QMS_DB_DRIVER_UNAVAILABLE',
  /** 建池/取连接失败（网络不可达、认证失败前的连接错误）。 */
  DB_CONNECT_FAILED: 'QMS_DB_CONNECT_FAILED',
  /** 只读查询执行失败（SQL 错误/结果非法之前）。 */
  DB_QUERY_FAILED: 'QMS_DB_QUERY_FAILED',
  /** 查询超过 `QMS_DB_QUERY_TIMEOUT_MS`（≤10s，连接被 destroy）。 */
  DB_QUERY_TIMEOUT: 'QMS_DB_QUERY_TIMEOUT',
  /** 源系统认证失败（MySQL 1045/1044；不降级 mock）。 */
  SOURCE_AUTH_FAILED: 'QMS_SOURCE_AUTH_FAILED',
  /** 源系统返回不符合结果契约（缺 recordId 等，整批拒绝）。 */
  RESPONSE_INVALID: 'QMS_RESPONSE_INVALID',
} as const);

/**
 * QMS Adapter 错误：`code` 稳定（域内码），`status` 仅作 HTTP 语义提示，
 * `details` 只放脱敏诊断字段（错误码/阶段/主机名），**禁止**放入密码、连接串、
 * SQL 正文或行数据。
 */
export class QmsAdapterError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: string, message: string, status = 503, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'QmsAdapterError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
