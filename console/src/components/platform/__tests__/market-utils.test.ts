import { describe, it, expect } from 'vitest'
import {
  applicationCommands,
  capabilityManifestRefs,
  dispatchReplayBlocker,
  dispatchRetryBlocker,
  formatSeconds,
  newIdempotencyKey,
  shortDigest,
  splitList,
} from '../market-utils'

describe('applicationCommands（P1-6 申请页命令矩阵）', () => {
  it('DRAFT 可提交/撤回，SUBMITTED 只能撤回，APPROVED/CONVERTED/终态无命令', () => {
    expect(applicationCommands({ status: 'DRAFT', effectiveStatus: 'DRAFT' })).toEqual(['submit', 'withdraw'])
    expect(applicationCommands({ status: 'SUBMITTED', effectiveStatus: 'SUBMITTED' })).toEqual(['withdraw'])
    expect(applicationCommands({ status: 'SUBMITTED', effectiveStatus: 'APPROVED' })).toEqual([])
    expect(applicationCommands({ status: 'CONVERTED', effectiveStatus: 'CONVERTED' })).toEqual([])
    expect(applicationCommands({ status: 'WITHDRAWN', effectiveStatus: 'WITHDRAWN' })).toEqual([])
    expect(applicationCommands({})).toEqual([])
  })
})

describe('splitList', () => {
  it('splits comma / full-width comma / semicolon / newline and trims', () => {
    expect(splitList(' a , b，c; d \n e ')).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
  it('drops empty entries', () => {
    expect(splitList(' , , ')).toEqual([])
  })
})

describe('capabilityManifestRefs', () => {
  it('normalizes object capabilities into ref@version strings', () => {
    const refs = capabilityManifestRefs({
      skills: [{ skillId: 'skill.q', version: '1.4.0' }, 'skill.raw@2.0.0'],
      tools: [{ toolId: 'tool.mes', version: '2.1.0', executionMode: 'CONNECTOR' }],
      contexts: [{ contextRef: 'ctx.quality', version: '1.0.0' }],
      dataScopes: ['QMS-READ', ''],
    })
    expect(refs.skills).toEqual(['skill.q@1.4.0', 'skill.raw@2.0.0'])
    expect(refs.tools).toEqual(['tool.mes@2.1.0'])
    expect(refs.contexts).toEqual(['ctx.quality@1.0.0'])
    expect(refs.dataScopes).toEqual(['QMS-READ'])
  })

  it('fails closed on unknown shapes', () => {
    expect(capabilityManifestRefs(null)).toEqual({ skills: [], tools: [], contexts: [], dataScopes: [] })
    expect(capabilityManifestRefs({ skills: [1, null, {}] }).skills).toEqual([])
  })
})

describe('dispatchRetryBlocker（与 classifyRetry 同口径）', () => {
  const base = { status: 'REJECTED', tool_state: 'NOT_INVOKED', result_verification: 'NOT_VERIFIED', dead_letter_id: null, last_error: null, attempt_no: 1 }
  it('allows retry for REJECTED with tool not invoked', () => {
    expect(dispatchRetryBlocker(base)).toBeNull()
  })
  it('blocks retry when result is unverified', () => {
    expect(dispatchRetryBlocker({ ...base, tool_state: 'INVOKED_RESULT_UNKNOWN' })).toContain('结果待核实')
  })
  it('blocks retry for dead letters and non-REJECTED rows', () => {
    expect(dispatchRetryBlocker({ ...base, dead_letter_id: 'dl_1' })).toContain('死信仅可重放')
    expect(dispatchRetryBlocker({ ...base, status: 'QUEUED' })).toContain('仅 REJECTED')
  })
  it('blocks retry when attempt limit is reached', () => {
    expect(dispatchRetryBlocker({ ...base, attempt_no: 4 })).toContain('自动重试已达上限')
  })
  it('blocks retry for pool-state rejections', () => {
    expect(dispatchRetryBlocker({ ...base, last_error: 'EVT_POOL_DRAINING' })).toContain('池状态拒绝不可重试')
  })
})

describe('dispatchReplayBlocker', () => {
  const deadLetter = { dead_letter_id: 'dl_1', tool_state: 'NOT_INVOKED', result_verification: 'NOT_VERIFIED', dead_letter_replayed_at: null }
  it('allows replay for a fresh dead letter', () => {
    expect(dispatchReplayBlocker(deadLetter)).toBeNull()
  })
  it('blocks replay when not a dead letter / already replayed', () => {
    expect(dispatchReplayBlocker({ ...deadLetter, dead_letter_id: null })).toContain('仅死信可重放')
    expect(dispatchReplayBlocker({ ...deadLetter, dead_letter_replayed_at: '2026-11-17T00:00:00Z' })).toContain('已重放')
  })
  it('never replays INVOKED or unverified results', () => {
    expect(dispatchReplayBlocker({ ...deadLetter, tool_state: 'INVOKED' })).toContain('工具已执行')
    expect(dispatchReplayBlocker({ ...deadLetter, result_verification: 'UNKNOWN' })).toContain('结果待核实')
  })
})

describe('format helpers', () => {
  it('shortDigest truncates with ellipsis but keeps short values', () => {
    expect(shortDigest('sha256:abc')).toBe('sha256:abc')
    expect(shortDigest('sha256:0123456789abcdef', 8)).toBe('sha256:0…')
    expect(shortDigest(null)).toBe('—')
  })
  it('formatSeconds renders hours/minutes and expiry', () => {
    expect(formatSeconds(42363)).toBe('11小时46分')
    expect(formatSeconds(0)).toBe('已到期')
    expect(formatSeconds(null)).toBe('—')
  })
  it('newIdempotencyKey prefixes and stays unique', () => {
    const a = newIdempotencyKey('grant')
    const b = newIdempotencyKey('grant')
    expect(a.startsWith('grant-')).toBe(true)
    expect(a).not.toBe(b)
  })
})
