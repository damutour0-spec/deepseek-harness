// P11-140/153：attestation health 投影（Session / Observability DTO 共用）。
//
// 契约：docs/contracts/p11-140-153-attestation-health.md
//
// 口径（与 FLT 权威事实对齐）：
//   1. 事实来源是查询时的 `flt_dsh_resource` 当前行（不是会话创建时 pin 的
//      `market_session.attestation_digest`）；两者可能不同，本投影只表达当前资源证明。
//   2. 基础状态复用 FLT 的 `computeAttestationState` + `fltPolicy()`（同一 TTL /
//      renewAhead 阈值与同一 `now`），不复制规则。
//   3. 对外 `state` 采用 item-153 UI 枚举 `VALID`/`EXPIRING`/`EXPIRED`/`UNKNOWN`/`REVOKED`，
//      无记录/记录不完整为 `null`；映射见 `projectAttestationHealth`。
//   4. 等号边界 fail-closed：`expiresAt <= now` 归为 `EXPIRED`（与 session-manifest /
//      ready-evidence 的 `expires <= now` 拒绝口径一致）。除该边界外与
//      `computeAttestationState` 逐值对应；不修改 FLT 既有函数或既有 DTO 语义。
//   5. `valid` 只表示 attestation 当前是否有效（`state` 为 VALID/EXPIRING），不替代 `state`，
//      也不替代 `registrationStatus` / 会话门禁；不得由摘要或到期时间自行推断。
//   6. 输出只含 `state`/`expiresAt`/`valid`，不包含公钥、挑战、签名、指纹、合规声明等敏感信息。
import {
  computeAttestationState,
  fltPolicy,
  toIso,
  type AttestationState,
  type FltPolicy,
} from '../flt-dsh-resource.js';

/** item-153 对外枚举（可空；无记录时 `state=null`）。 */
export const ATTESTATION_HEALTH_STATES = ['VALID', 'EXPIRING', 'EXPIRED', 'UNKNOWN', 'REVOKED'] as const;
export type AttestationHealthState = (typeof ATTESTATION_HEALTH_STATES)[number];

export interface AttestationHealthProjection {
  state: AttestationHealthState | null;
  /** ISO-8601 UTC；无记录/不可解析为 null。 */
  expiresAt: string | null;
  /** attestation 当前是否有效；`state` 为 VALID/EXPIRING 时为 true。 */
  valid: boolean;
}

export interface AttestationHealthInput {
  /** FLT `computeAttestationState` 的结果（MISSING/VALID/EXPIRING/EXPIRED_TIMELINESS/INVALID_SECURITY/UNKNOWN）。 */
  canonicalState: AttestationState;
  expiresAt: string | null;
  registrationStatus?: string | null;
  now: Date;
}

function expiredProjection(expiresAt: string | null): AttestationHealthProjection {
  return { state: 'EXPIRED', expiresAt, valid: false };
}

/**
 * 把 FLT canonical attestation 状态映射为 item-153 DTO 投影。
 *
 * 映射（canonical → 153）：
 *   VALID → VALID；EXPIRING → EXPIRING；EXPIRED_TIMELINESS → EXPIRED；
 *   INVALID_SECURITY → REVOKED；UNKNOWN → UNKNOWN；MISSING → null。
 * 优先级：`registration_status=REVOKED` → REVOKED（资源已吊销时证明不再有效）；
 * 其次 `INVALID_SECURITY` → REVOKED。`SUSPENDED` 不映射为 REVOKED（它由 registrationStatus
 * 单独表达，且可恢复）。
 */
export function projectAttestationHealth(input: AttestationHealthInput): AttestationHealthProjection {
  const nowMs = input.now.getTime();
  const rawExpiresAt = input.expiresAt;
  const expiresAt = rawExpiresAt && Number.isFinite(Date.parse(rawExpiresAt)) ? rawExpiresAt : null;
  const expiresMs = expiresAt ? Date.parse(expiresAt) : NaN;

  if (input.registrationStatus === 'REVOKED') {
    return { state: 'REVOKED', expiresAt, valid: false };
  }

  switch (input.canonicalState) {
    case 'INVALID_SECURITY':
      return { state: 'REVOKED', expiresAt, valid: false };
    case 'UNKNOWN':
      return { state: 'UNKNOWN', expiresAt, valid: false };
    case 'MISSING':
      // 无记录/记录不完整：state 与 expiresAt 均为 null，valid=false；不得伪造 VALID。
      return { state: null, expiresAt: null, valid: false };
    case 'EXPIRED_TIMELINESS':
      return expiredProjection(expiresAt);
    case 'EXPIRING':
      if (!Number.isFinite(expiresMs)) return { state: 'UNKNOWN', expiresAt: null, valid: false };
      if (expiresMs <= nowMs) return expiredProjection(expiresAt);
      return { state: 'EXPIRING', expiresAt, valid: true };
    case 'VALID':
      if (!Number.isFinite(expiresMs)) return { state: 'UNKNOWN', expiresAt: null, valid: false };
      if (expiresMs <= nowMs) return expiredProjection(expiresAt);
      return { state: 'VALID', expiresAt, valid: true };
    default:
      return { state: 'UNKNOWN', expiresAt, valid: false };
  }
}

/** 从 `flt_dsh_resource` 原始行投影（Observability DTO 使用）。 */
export function buildAttestationHealth(
  row: Record<string, any>,
  now: Date,
  policy: FltPolicy = fltPolicy(),
): AttestationHealthProjection {
  const canonicalState = computeAttestationState(row, now, policy);
  return projectAttestationHealth({
    canonicalState,
    expiresAt: toIso(row.attestation_expires_at),
    registrationStatus: typeof row.registration_status === 'string' ? row.registration_status : null,
    now,
  });
}

/**
 * 从 FLT DshResourceSnapshot（E-02 Manifest 响应 `session.resource`）投影（Session DTO 使用）。
 * snapshot 缺失或状态字段不可识别时按 MISSING 处理（fail-closed，不伪造 VALID）。
 */
export function projectSnapshotAttestation(
  snapshot: { attestationState?: unknown; attestationExpiresAt?: unknown; status?: unknown } | null | undefined,
  now: Date,
): AttestationHealthProjection {
  if (!snapshot) return { state: null, expiresAt: null, valid: false };
  const canonicalState = (
    typeof snapshot.attestationState === 'string' ? snapshot.attestationState : 'MISSING'
  ) as AttestationState;
  const rawExpiresAt = typeof snapshot.attestationExpiresAt === 'string' && snapshot.attestationExpiresAt.trim()
    ? toIso(snapshot.attestationExpiresAt)
    : null;
  return projectAttestationHealth({
    canonicalState,
    expiresAt: rawExpiresAt,
    registrationStatus: typeof snapshot.status === 'string' ? snapshot.status : null,
    now,
  });
}
