/**
 * P1-7 Runtime Identity：域内错误码（契约 §7）。
 *
 * 重要边界：这些码**不进入** `TARGET_ERROR_CODES`（`governance/src/error-codes.ts`
 * 只承载 §6.2 的 17 个目标码，硬约束禁止修改）。它们是 runtime-identity 域内新增码，
 * 由 HTTP 边界直接返回，不改既有 legacy/target 映射。
 *
 * `AUTHORIZATION_UNAVAILABLE` 复用既有语义（PDP / 撤销存储 / 审计不可用 → 503 fail-closed）。
 */

export const RUNTIME_IDENTITY_ERROR_CODES = Object.freeze({
  RUNTIME_IDENTITY_REQUIRED: 'RUNTIME_IDENTITY_REQUIRED',
  RUNTIME_IDENTITY_INVALID: 'RUNTIME_IDENTITY_INVALID',
  RUNTIME_KEY_UNKNOWN: 'RUNTIME_KEY_UNKNOWN',
  RUNTIME_IDENTITY_EXPIRED: 'RUNTIME_IDENTITY_EXPIRED',
  RUNTIME_IDENTITY_NOT_YET_VALID: 'RUNTIME_IDENTITY_NOT_YET_VALID',
  RUNTIME_IDENTITY_AUDIENCE_MISMATCH: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH',
  RUNTIME_IDENTITY_TENANT_MISMATCH: 'RUNTIME_IDENTITY_TENANT_MISMATCH',
  RUNTIME_IDENTITY_REVOKED: 'RUNTIME_IDENTITY_REVOKED',
  RUNTIME_IDENTITY_EPOCH_STALE: 'RUNTIME_IDENTITY_EPOCH_STALE',
  RUNTIME_IDENTITY_SCOPE_DENIED: 'RUNTIME_IDENTITY_SCOPE_DENIED',
  RUNTIME_IDENTITY_TTL_INVALID: 'RUNTIME_IDENTITY_TTL_INVALID',
  RUNTIME_IDENTITY_NOT_NODE: 'RUNTIME_IDENTITY_NOT_NODE',
  RUNTIME_DELEGATION_MISMATCH: 'RUNTIME_DELEGATION_MISMATCH',
  RUNTIME_LEGACY_JWT_FORBIDDEN: 'RUNTIME_LEGACY_JWT_FORBIDDEN',
  RUNTIME_NODE_NOT_ENROLLED: 'RUNTIME_NODE_NOT_ENROLLED',
  RUNTIME_AUDIT_UNAVAILABLE: 'RUNTIME_AUDIT_UNAVAILABLE',
  RUNTIME_IDENTITY_KEY_REQUIRED: 'RUNTIME_IDENTITY_KEY_REQUIRED',
  RUNTIME_IDENTITY_KEY_REUSED: 'RUNTIME_IDENTITY_KEY_REUSED',
  RUNTIME_IDENTITY_CONFLICT: 'RUNTIME_IDENTITY_CONFLICT',
  AUTHORIZATION_UNAVAILABLE: 'AUTHORIZATION_UNAVAILABLE',
} as const);

export type RuntimeIdentityErrorCode =
  (typeof RUNTIME_IDENTITY_ERROR_CODES)[keyof typeof RUNTIME_IDENTITY_ERROR_CODES];

/** 契约 §7 的 HTTP 状态（成功码以外的固定映射；可按调用场景收窄为 401/403/409/422/503）。 */
export const RUNTIME_IDENTITY_ERROR_STATUS: Readonly<Record<RuntimeIdentityErrorCode, number>> = Object.freeze({
  RUNTIME_IDENTITY_REQUIRED: 401,
  RUNTIME_IDENTITY_INVALID: 401,
  RUNTIME_KEY_UNKNOWN: 401,
  RUNTIME_IDENTITY_EXPIRED: 401,
  RUNTIME_IDENTITY_NOT_YET_VALID: 401,
  RUNTIME_IDENTITY_AUDIENCE_MISMATCH: 401,
  RUNTIME_IDENTITY_TENANT_MISMATCH: 403,
  RUNTIME_IDENTITY_REVOKED: 401,
  RUNTIME_IDENTITY_EPOCH_STALE: 401,
  RUNTIME_IDENTITY_SCOPE_DENIED: 403,
  RUNTIME_IDENTITY_TTL_INVALID: 422,
  RUNTIME_IDENTITY_NOT_NODE: 403,
  RUNTIME_DELEGATION_MISMATCH: 409,
  RUNTIME_LEGACY_JWT_FORBIDDEN: 401,
  RUNTIME_NODE_NOT_ENROLLED: 403,
  RUNTIME_AUDIT_UNAVAILABLE: 503,
  RUNTIME_IDENTITY_KEY_REQUIRED: 503,
  RUNTIME_IDENTITY_KEY_REUSED: 503,
  RUNTIME_IDENTITY_CONFLICT: 409,
  AUTHORIZATION_UNAVAILABLE: 503,
});

export interface RuntimeIdentityErrorOptions {
  details?: Record<string, unknown>;
  cause?: unknown;
  /** 覆盖默认状态（仅限同一错误语义的场景收窄，例如「签发时 TTL 非法」仍是 422）。 */
  status?: number;
}

/** 域内受控错误：`code`/`status` 由契约固定，`message` 不泄漏 token/密钥明文。 */
export class RuntimeIdentityError extends Error {
  readonly code: RuntimeIdentityErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | null;

  constructor(code: RuntimeIdentityErrorCode, message: string, options: RuntimeIdentityErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'RuntimeIdentityError';
    this.code = code;
    this.status = options.status ?? RUNTIME_IDENTITY_ERROR_STATUS[code];
    this.details = options.details ?? null;
  }

  toJSON(): { code: RuntimeIdentityErrorCode; message: string; details?: Record<string, unknown> } {
    return { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) };
  }
}

export function isRuntimeIdentityError(error: unknown): error is RuntimeIdentityError {
  return error instanceof RuntimeIdentityError;
}

export function ritError(
  code: RuntimeIdentityErrorCode,
  message: string,
  options: RuntimeIdentityErrorOptions = {},
): RuntimeIdentityError {
  return new RuntimeIdentityError(code, message, options);
}

/** 收敛任意异常为域内错误：未知异常 → `AUTHORIZATION_UNAVAILABLE`（fail-closed，不外显堆栈）。 */
export function toRuntimeIdentityError(
  error: unknown,
  fallback: RuntimeIdentityErrorCode = 'AUTHORIZATION_UNAVAILABLE',
): RuntimeIdentityError {
  if (isRuntimeIdentityError(error)) return error;
  return new RuntimeIdentityError(fallback, 'runtime identity processing is unavailable', { cause: error });
}
