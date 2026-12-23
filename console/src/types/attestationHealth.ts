// P11-140/153 attestation health（item-153 DTO 枚举）展示映射。
// 权威契约：docs/contracts/p11-140-153-attestation-health.md §2–§4。
// 约束：只展示服务端返回的 state / expiresAt / valid；不根据 attestationDigest、
// expiresAt 或 registrationStatus 推断有效；SUSPENDED 不映射为 REVOKED。

export type AttestationHealthState = 'VALID' | 'EXPIRING' | 'EXPIRED' | 'UNKNOWN' | 'REVOKED'

export type AttestationHealth = {
  state: AttestationHealthState | null
  expiresAt: string | null
  valid: boolean
}

/** 旧环境/旧 DTO 可能没有嵌套 attestation 字段；展示层按「未记录」处理，不做推断。 */
export type AttestationHealthInput = {
  state?: string | null
  expiresAt?: string | null
  valid?: boolean | null
} | null | undefined

export type AttestationTone = 'success' | 'warning' | 'danger' | 'neutral'

export type AttestationHealthView = {
  recorded: boolean
  rawState: string | null
  stateLabel: string
  tone: AttestationTone
  expiresAt: string | null
  expiresAtLabel: string
  valid: boolean | null
  validLabel: string
}

const NOT_RECORDED = '未记录'

const STATE_META: Record<string, { label: string; tone: AttestationTone }> = {
  VALID: { label: '有效', tone: 'success' },
  EXPIRING: { label: '即将过期（仍有效）', tone: 'warning' },
  EXPIRED: { label: '已过期', tone: 'danger' },
  UNKNOWN: { label: '未知（不显示有效）', tone: 'warning' },
  REVOKED: { label: '已吊销/安全失效', tone: 'danger' },
}

export const ATTESTATION_NOT_RECORDED_REASON = 'ATTESTATION_NOT_RECORDED'

/** OBS missing[] 明确标记 node.attestation 未记录时，强制按未记录展示（fail-closed）。 */
export function isAttestationNotRecordedMissing(
  missing?: Array<{ field?: string | null; reason?: string | null }> | null,
): boolean {
  return Boolean(missing?.some((entry) => entry.field === 'node.attestation' && entry.reason === ATTESTATION_NOT_RECORDED_REASON))
}

/**
 * 将服务端 attestation 投影为展示文案。`valid` 严格读取服务端布尔值，不自行推算；
 * 缺失字段或 state=null 显示「未记录」；未知/非法 state 按「未知（不显示有效）」处理。
 */
export function describeAttestationHealth(
  attestation: AttestationHealthInput,
  options?: { forceUnrecorded?: boolean },
): AttestationHealthView {
  if (options?.forceUnrecorded) {
    return {
      recorded: false,
      rawState: null,
      stateLabel: NOT_RECORDED,
      tone: 'neutral',
      expiresAt: null,
      expiresAtLabel: NOT_RECORDED,
      valid: null,
      validLabel: NOT_RECORDED,
    }
  }

  const rawState = typeof attestation?.state === 'string' && attestation.state.trim()
    ? attestation.state.trim().toUpperCase()
    : null
  const expiresAt = typeof attestation?.expiresAt === 'string' && attestation.expiresAt.trim()
    ? attestation.expiresAt.trim()
    : null
  const valid = typeof attestation?.valid === 'boolean' ? attestation.valid : null
  const expiresAtLabel = expiresAt ?? NOT_RECORDED
  const validLabel = valid === null ? NOT_RECORDED : String(valid)

  if (rawState === null) {
    return {
      recorded: false,
      rawState: null,
      stateLabel: NOT_RECORDED,
      tone: 'neutral',
      expiresAt,
      expiresAtLabel,
      valid,
      validLabel,
    }
  }

  const meta = STATE_META[rawState]
  if (!meta) {
    return {
      recorded: true,
      rawState,
      stateLabel: '未知（不显示有效）',
      tone: 'warning',
      expiresAt,
      expiresAtLabel,
      valid,
      validLabel,
    }
  }

  return {
    recorded: true,
    rawState,
    stateLabel: meta.label,
    tone: meta.tone,
    expiresAt,
    expiresAtLabel,
    valid,
    validLabel,
  }
}
