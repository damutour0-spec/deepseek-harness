/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP MCP Adapter 域内错误码与错误类型。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §7。
 *
 * 边界（硬约束）：
 *   - 本模块**不修改** `TARGET_ERROR_CODES` / `LEGACY_ERROR_CODE_MAP`（P0-7 只新增 ERP 域内码）；
 *   - `status` 是 ERP Adapter 对调用方（MCP tool result / 后续路由）的建议 HTTP 语义，
 *     不是 Fastify 响应；真正对外映射由接入方决定；
 *   - `message`/`details` 永不含凭证；上游错误只保留安全摘要（见 `erp-transport.ts`）。
 */

export const ERP_ERROR_CODES = Object.freeze({
  CONFIG_INVALID: 'ERP_CONFIG_INVALID',
  MOCK_FORBIDDEN_IN_PRODUCTION: 'ERP_MOCK_FORBIDDEN_IN_PRODUCTION',
  SECRET_UNRESOLVED: 'ERP_SECRET_UNRESOLVED',
  INVALID_ARGUMENT: 'ERP_INVALID_ARGUMENT',
  TOOL_NOT_FOUND: 'ERP_TOOL_NOT_FOUND',
  NOT_FOUND: 'ERP_NOT_FOUND',
  VALIDITY_INVALID: 'ERP_VALIDITY_INVALID',
  MATERIAL_LIST_NOT_GENERATED: 'ERP_MATERIAL_LIST_NOT_GENERATED',
  QUANTITY_INVALID: 'ERP_QUANTITY_INVALID',
  WORK_ORDER_STATUS_NOT_CHECKABLE: 'ERP_WORK_ORDER_STATUS_NOT_CHECKABLE',
  AUTH_FAILED: 'ERP_AUTH_FAILED',
  TIMEOUT: 'ERP_TIMEOUT',
  UNAVAILABLE: 'ERP_UNAVAILABLE',
  RATE_LIMITED: 'ERP_RATE_LIMITED',
  UPSTREAM_ERROR: 'ERP_UPSTREAM_ERROR',
  INVALID_RESPONSE: 'ERP_INVALID_RESPONSE',
  WRITE_CONFLICT: 'ERP_WRITE_CONFLICT',
  WRITE_FAILED: 'ERP_WRITE_FAILED',
  WRITE_DENIED: 'ERP_WRITE_DENIED',
  /** task-68：工具级 PDP 拒绝（读/写工具共用；写门拒绝仍是 ERP_WRITE_DENIED）。 */
  TOOL_DENIED: 'ERP_TOOL_DENIED',
  WRITE_APPROVAL_REQUIRED: 'ERP_WRITE_APPROVAL_REQUIRED',
  /** task-81：审批单存在但未通过写门校验（不存在/非 approved/tool 不符/自审/无审批存储）。 */
  WRITE_APPROVAL_INVALID: 'ERP_WRITE_APPROVAL_INVALID',
  AUTHORIZATION_UNAVAILABLE: 'ERP_AUTHORIZATION_UNAVAILABLE',
  TARGET_STATUS_INVALID: 'ERP_TARGET_STATUS_INVALID',
  STATUS_TRANSITION_DENIED: 'ERP_STATUS_TRANSITION_DENIED',
  IDEMPOTENCY_KEY_REQUIRED: 'ERP_IDEMPOTENCY_KEY_REQUIRED',
  IDEMPOTENCY_KEY_REUSED: 'ERP_IDEMPOTENCY_KEY_REUSED',
  IDEMPOTENCY_IN_PROGRESS: 'ERP_IDEMPOTENCY_IN_PROGRESS',
  IDEMPOTENCY_FAILED: 'ERP_IDEMPOTENCY_FAILED',
  AUDIT_UNAVAILABLE: 'ERP_AUDIT_UNAVAILABLE',
  ONTOLOGY_MISMATCH: 'ERP_ONTOLOGY_MISMATCH',
  KITTING_INPUT_INVALID: 'ERP_KITTING_INPUT_INVALID',
  /** task-76：Oracle 直连后端（ERP_BACKEND=oracle-db）域内错误。 */
  DB_CONFIG_INVALID: 'ERP_DB_CONFIG_INVALID',
  DB_DRIVER_UNAVAILABLE: 'ERP_DB_DRIVER_UNAVAILABLE',
  DB_CLIENT_UNAVAILABLE: 'ERP_DB_CLIENT_UNAVAILABLE',
  DB_CONNECT_FAILED: 'ERP_DB_CONNECT_FAILED',
  DB_QUERY_FAILED: 'ERP_DB_QUERY_FAILED',
  DB_WRITE_FAILED: 'ERP_DB_WRITE_FAILED',
  DB_WRITE_ROWCOUNT_ANOMALY: 'ERP_DB_WRITE_ROWCOUNT_ANOMALY',
  /** task-83：SSH 程序写（czzp003）失败/未知输出码/超时/SSH 故障（不报成功）。 */
  PROGRAM_FAILED: 'ERP_PROGRAM_FAILED',
  /** task-83：程序命令返回 rc=0，但回读 Oracle 未达目标状态 `sfb04='4'`（fail-closed）。 */
  PROGRAM_VERIFY_FAILED: 'ERP_PROGRAM_VERIFY_FAILED',
} as const);

export type ErpErrorCode = (typeof ERP_ERROR_CODES)[keyof typeof ERP_ERROR_CODES];

/** 稳定错误码清单（测试/契约文档防漂移：顺序固定）。 */
export const ERP_ERROR_CODE_LIST: readonly ErpErrorCode[] = Object.freeze(
  Object.values(ERP_ERROR_CODES).slice().sort() as ErpErrorCode[],
);

/** 建议 HTTP 语义（Adapter → 调用方；不是 Fastify 响应）。 */
export const ERP_ERROR_STATUS: Readonly<Record<ErpErrorCode, number>> = Object.freeze({
  ERP_CONFIG_INVALID: 500,
  ERP_MOCK_FORBIDDEN_IN_PRODUCTION: 500,
  ERP_SECRET_UNRESOLVED: 503,
  ERP_INVALID_ARGUMENT: 422,
  ERP_TOOL_NOT_FOUND: 404,
  ERP_NOT_FOUND: 404,
  ERP_VALIDITY_INVALID: 422,
  ERP_MATERIAL_LIST_NOT_GENERATED: 409,
  ERP_QUANTITY_INVALID: 422,
  ERP_WORK_ORDER_STATUS_NOT_CHECKABLE: 409,
  ERP_AUTH_FAILED: 502,
  ERP_TIMEOUT: 504,
  ERP_UNAVAILABLE: 503,
  ERP_RATE_LIMITED: 429,
  ERP_UPSTREAM_ERROR: 502,
  ERP_INVALID_RESPONSE: 502,
  ERP_WRITE_CONFLICT: 409,
  ERP_WRITE_FAILED: 502,
  ERP_WRITE_DENIED: 403,
  ERP_TOOL_DENIED: 403,
  ERP_WRITE_APPROVAL_REQUIRED: 403,
  ERP_WRITE_APPROVAL_INVALID: 403,
  ERP_AUTHORIZATION_UNAVAILABLE: 503,
  ERP_TARGET_STATUS_INVALID: 422,
  ERP_STATUS_TRANSITION_DENIED: 409,
  ERP_IDEMPOTENCY_KEY_REQUIRED: 422,
  ERP_IDEMPOTENCY_KEY_REUSED: 409,
  ERP_IDEMPOTENCY_IN_PROGRESS: 409,
  ERP_IDEMPOTENCY_FAILED: 409,
  ERP_AUDIT_UNAVAILABLE: 503,
  ERP_ONTOLOGY_MISMATCH: 422,
  ERP_KITTING_INPUT_INVALID: 422,
  ERP_DB_CONFIG_INVALID: 500,
  ERP_DB_DRIVER_UNAVAILABLE: 500,
  ERP_DB_CLIENT_UNAVAILABLE: 500,
  ERP_DB_CONNECT_FAILED: 503,
  ERP_DB_QUERY_FAILED: 502,
  ERP_DB_WRITE_FAILED: 502,
  ERP_DB_WRITE_ROWCOUNT_ANOMALY: 502,
  ERP_PROGRAM_FAILED: 502,
  ERP_PROGRAM_VERIFY_FAILED: 502,
});

/**
 * 可重试码（仅只读工具；写操作永不自动重试，见 `erp-transport.ts` 与契约 §5.3）。
 * `ERP_RATE_LIMITED` 对只读可退避重试，对写操作仍不重试。
 */
const RETRYABLE_CODES: ReadonlySet<ErpErrorCode> = new Set<ErpErrorCode>([
  'ERP_TIMEOUT',
  'ERP_UNAVAILABLE',
  'ERP_RATE_LIMITED',
  'ERP_UPSTREAM_ERROR',
]);

export function isRetryableErpError(error: unknown): boolean {
  return error instanceof ErpError && error.retryable;
}

export interface ErpErrorJson {
  domain: 'erp';
  code: ErpErrorCode;
  message: string;
  status: number;
  retryable: boolean;
  details: Record<string, unknown>;
}

/** 统一错误类型：code/status/retryable 稳定，details 只放安全事实。 */
export class ErpError extends Error {
  readonly code: ErpErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly details: Record<string, unknown>;

  constructor(
    code: ErpErrorCode,
    message: string,
    options: { details?: Record<string, unknown>; cause?: unknown; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'ErpError';
    this.code = code;
    this.status = ERP_ERROR_STATUS[code];
    this.retryable = options.retryable ?? RETRYABLE_CODES.has(code);
    this.details = options.details ?? {};
    if (options.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
  }

  toJSON(): ErpErrorJson {
    return {
      domain: 'erp',
      code: this.code,
      message: this.message,
      status: this.status,
      retryable: this.retryable,
      details: this.details,
    };
  }
}

export function isErpError(error: unknown): error is ErpError {
  return error instanceof ErpError;
}

/** 非 ErpError 一律收敛为安全失败（不把上游原始 message/堆栈外泄）。 */
export function toErpError(error: unknown, fallback: ErpErrorCode = 'ERP_UPSTREAM_ERROR'): ErpError {
  if (error instanceof ErpError) return error;
  return new ErpError(fallback, 'unexpected ERP adapter failure', { cause: error });
}

/** 断言错误码集合未与契约漂移（测试用；不在生产路径调用）。 */
export function erpErrorCodesForContract(): readonly ErpErrorCode[] {
  return ERP_ERROR_CODE_LIST;
}
