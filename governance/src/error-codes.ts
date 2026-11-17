/**
 * 错误码对外口径（EAAGP-003 S0 D-04）。
 *
 * 拍板（li 2026-11-17，见 `s0-contract-route-decision.md` §3.3 D-04）：
 *   对外以目标码为契约；旧码在 HTTP 边界映射；**不删除**现有测试依赖的旧码。
 *
 * 落地方式（expand / shadow，不改既有验收口径）：
 *   - `TARGET_ERROR_CODES` 是设计正文 `architecture-design-package.md` §6.2 的 17 个具名码
 *     （第 18 类是 202 + `execution.state=UNKNOWN`，不是错误码）；
 *   - `LEGACY_ERROR_CODE_MAP` 只登记设计正文点名的 3 组「命名不同」；
 *     其余历史码（如 `APPROVAL_NOT_FOUND`、`APPROVAL_NOT_PENDING`）不在本次拍板范围内，
 *     继续原样返回，不做猜测性重命名；
 *   - `boundaryErrorCode()` 是唯一映射点：默认 `SEC_ERROR_CODE_CONTRACT=legacy` 保持现有响应，
 *     切到 `target` 后返回目标码并把旧码放进 `legacyCode`（审计仍写真实内部原因，不因映射丢失）。
 *
 * 目标码只做边界投影，不改变内部错误分类：审计 `safeReasonCode`／`reason` 仍是服务内部码。
 */

/** §6.2 的 17 个具名目标错误码（顺序与设计正文一致）。 */
export const TARGET_ERROR_CODES = [
  'AUTHENTICATION_REQUIRED',
  'TENANT_MEMBERSHIP_REQUIRED',
  'ACTION_DENIED',
  'ACTION_NOT_REGISTERED',
  'ACTION_ALIAS_AMBIGUOUS',
  'RESOURCE_NOT_FOUND',
  'AUTHORIZATION_UNAVAILABLE',
  'APPROVAL_PAYLOAD_MISMATCH',
  'APPROVAL_REPLAYED',
  'APPROVAL_STALE',
  'RESOURCE_CONFLICT',
  'IDEMPOTENCY_IN_PROGRESS',
  'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
  'LEASE_INVALID',
  'LEASE_QUOTA_EXCEEDED',
  'LEASE_RECONCILIATION_REQUIRED',
  'EGRESS_DENIED',
] as const;

export type TargetErrorCode = (typeof TARGET_ERROR_CODES)[number];

/** 目标码的 HTTP 状态（与 §6.2 一致；仅用于边界自检，不覆盖服务内部判定）。 */
export const TARGET_ERROR_STATUS: Readonly<Record<TargetErrorCode, 401 | 403 | 404 | 409 | 503>> = Object.freeze({
  AUTHENTICATION_REQUIRED: 401,
  TENANT_MEMBERSHIP_REQUIRED: 403,
  ACTION_DENIED: 403,
  ACTION_NOT_REGISTERED: 403,
  ACTION_ALIAS_AMBIGUOUS: 403,
  RESOURCE_NOT_FOUND: 404,
  AUTHORIZATION_UNAVAILABLE: 503,
  APPROVAL_PAYLOAD_MISMATCH: 409,
  APPROVAL_REPLAYED: 409,
  APPROVAL_STALE: 409,
  RESOURCE_CONFLICT: 409,
  IDEMPOTENCY_IN_PROGRESS: 409,
  IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD: 409,
  LEASE_INVALID: 403,
  LEASE_QUOTA_EXCEEDED: 409,
  LEASE_RECONCILIATION_REQUIRED: 409,
  EGRESS_DENIED: 403,
});

/**
 * 设计正文点名的 3 组「命名不同」：旧码（代码）→ 目标码（对外契约）。
 * `ACTION_DENIED` 在 S0 硬化中已作为目标码直接使用；`AUTHZ_DENIED` 仍是大量既有测试
 * 断言的旧码，因此保留映射但默认不切换（见 `errorCodeContract`）。
 */
export const LEGACY_ERROR_CODE_MAP: Readonly<Record<string, TargetErrorCode>> = Object.freeze({
  AUTHZ_DENIED: 'ACTION_DENIED',
  APPROVAL_PAYLOAD_HASH_MISMATCH: 'APPROVAL_PAYLOAD_MISMATCH',
  APPROVAL_NONCE_CONSUMED: 'APPROVAL_REPLAYED',
});

export type ErrorCodeContract = 'legacy' | 'target';

/**
 * 对外错误码契约模式。默认 `legacy`：现有测试与 001／MKT 调用方断言的旧码不变。
 * S2 验收（D-05 enforce 同批）把 `SEC_ERROR_CODE_CONTRACT` 置为 `target` 即切换；
 * 非法值一律回退 `legacy`（fail-safe：不能让拼写错误静默改变对外契约）。
 */
export function errorCodeContract(): ErrorCodeContract {
  return String(process.env.SEC_ERROR_CODE_CONTRACT ?? '').trim().toLowerCase() === 'target' ? 'target' : 'legacy';
}

export function isTargetErrorCode(code: unknown): code is TargetErrorCode {
  return typeof code === 'string' && (TARGET_ERROR_CODES as readonly string[]).includes(code);
}

export interface BoundaryErrorCode {
  /** 对外返回的 code。 */
  code: string;
  /** target 模式下被替换掉的旧码（仅当旧码 ≠ 目标码时出现）。 */
  legacyCode?: string;
  /** legacy 模式下对应的目标码（仅当有映射时出现，便于调用方提前适配）。 */
  targetCode?: string;
}

/**
 * HTTP 边界映射（D-04）。对未登记映射的码原样返回，不猜测、不改写。
 * `legacy` 模式不追加任何字段，保证既有响应逐字节兼容。
 */
export function boundaryErrorCode(code: unknown, contract: ErrorCodeContract = errorCodeContract()): BoundaryErrorCode {
  const original = typeof code === 'string' ? code : '';
  const target = LEGACY_ERROR_CODE_MAP[original];
  if (!target) return { code: original };
  if (contract === 'target') return original === target ? { code: target } : { code: target, legacyCode: original };
  return original === target ? { code: original } : { code: original, targetCode: target };
}
