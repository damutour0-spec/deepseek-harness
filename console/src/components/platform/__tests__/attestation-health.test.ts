import { describe, expect, it } from 'vitest'
import {
  describeAttestationHealth,
  isAttestationNotRecordedMissing,
} from '@/types/attestationHealth'

const EXPIRES_AT = '2026-12-31T00:00:00.000Z'

describe('P11-140/153 attestation health 展示映射', () => {
  it.each([
    ['VALID', '有效', 'success', true],
    ['EXPIRING', '即将过期（仍有效）', 'warning', true],
    ['EXPIRED', '已过期', 'danger', false],
    ['UNKNOWN', '未知（不显示有效）', 'warning', false],
    ['REVOKED', '已吊销/安全失效', 'danger', false],
  ] as const)('映射 %s 文案/tone 并原样传递服务端 valid', (state, label, tone, valid) => {
    const view = describeAttestationHealth({ state, expiresAt: EXPIRES_AT, valid })
    expect(view).toMatchObject({
      recorded: true,
      rawState: state,
      stateLabel: label,
      tone,
      expiresAt: EXPIRES_AT,
      expiresAtLabel: EXPIRES_AT,
      valid,
      validLabel: String(valid),
    })
  })

  it('state=null 显示未记录（tone neutral），不推断有效', () => {
    const view = describeAttestationHealth({ state: null, expiresAt: null, valid: false })
    expect(view.recorded).toBe(false)
    expect(view.rawState).toBeNull()
    expect(view.stateLabel).toBe('未记录')
    expect(view.tone).toBe('neutral')
    expect(view.expiresAtLabel).toBe('未记录')
    expect(view.validLabel).toBe('false')
  })

  it('attestation 字段缺失（旧 DTO）显示未记录，valid 不伪造', () => {
    const view = describeAttestationHealth(undefined)
    expect(view).toMatchObject({
      recorded: false,
      rawState: null,
      stateLabel: '未记录',
      tone: 'neutral',
      expiresAt: null,
      expiresAtLabel: '未记录',
      valid: null,
      validLabel: '未记录',
    })
  })

  it('missing[] 含 node.attestation ATTESTATION_NOT_RECORDED 时强制按未记录', () => {
    expect(isAttestationNotRecordedMissing([{ field: 'node.attestation', reason: 'ATTESTATION_NOT_RECORDED' }])).toBe(true)
    expect(isAttestationNotRecordedMissing([{ field: 'node', reason: 'ATTESTATION_NOT_RECORDED' }])).toBe(false)
    expect(isAttestationNotRecordedMissing([{ field: 'node.attestation', reason: 'OTHER' }])).toBe(false)
    const view = describeAttestationHealth(
      { state: 'VALID', expiresAt: EXPIRES_AT, valid: true },
      { forceUnrecorded: true },
    )
    expect(view).toMatchObject({
      recorded: false,
      rawState: null,
      stateLabel: '未记录',
      tone: 'neutral',
      expiresAt: null,
      expiresAtLabel: '未记录',
      valid: null,
      validLabel: '未记录',
    })
  })

  it('valid/expiresAt 缺失时显示未记录，不由 state 或时间推算', () => {
    const view = describeAttestationHealth({ state: 'VALID', expiresAt: null, valid: null })
    expect(view.stateLabel).toBe('有效')
    expect(view.expiresAtLabel).toBe('未记录')
    expect(view.validLabel).toBe('未记录')
  })

  it('非法/未知 state 不显示有效且不给 success tone', () => {
    const view = describeAttestationHealth({ state: 'MISSING', expiresAt: EXPIRES_AT, valid: true })
    expect(view.stateLabel).toBe('未知（不显示有效）')
    expect(view.tone).not.toBe('success')
    const weird = describeAttestationHealth({ state: 'EXPIRED_TIMELINESS', expiresAt: EXPIRES_AT, valid: false })
    expect(weird.tone).not.toBe('success')
    expect(weird.stateLabel).toBe('未知（不显示有效）')
  })
})
