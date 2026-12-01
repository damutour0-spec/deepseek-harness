import { describe, it, expect } from 'vitest'
import {
  APPROVAL_LIST_MAX_LIMIT,
  APPROVAL_LIST_PAGE_SIZE,
  approvalBlockers,
  approvalEligibility,
  approvalListLimit,
  approvalProgress,
  buildApprovalListPath,
  confirmFacts,
  decideRequestBody,
  decisionResultFacts,
  describeApprovalError,
  mergeApprovalPages,
  principalKey,
  samePrincipal,
  validateDecisionInput,
  withdrawEligibility,
  withdrawFacts,
  withdrawPath,
  withdrawRequestBody,
  withdrawResultFacts,
} from '../sec-approval-logic'
import { approvalDetail, APPROVER, OTHER_APPROVER, REQUESTER } from './sec-approval-fixtures'

describe('principalKey / samePrincipal（与后端 trim+lower 同口径）', () => {
  it('归一化空白与大小写；空值返回 null', () => {
    expect(principalKey('  00001509 ')).toBe('00001509')
    expect(principalKey('Chen.Yu')).toBe('chen.yu')
    expect(principalKey('   ')).toBeNull()
    expect(principalKey(null)).toBeNull()
    expect(samePrincipal('00001509 ', '00001509')).toBe(true)
    expect(samePrincipal('00001509', '00001481')).toBe(false)
    expect(samePrincipal(null, null)).toBe(false)
  })
})

describe('approvalProgress（四眼进度派生）', () => {
  it('第一票后 PENDING：1/2、不同主体 1/2、带 pendingCode', () => {
    const progress = approvalProgress(approvalDetail({
      status: 'PENDING', approvalsReceived: 1, approvalsRemaining: 1, distinctApproverCount: 1,
      decisions: [{ decisionId: 'ad_1', approverId: OTHER_APPROVER, decision: 'APPROVE', reason: null, decidedAt: '2026-12-01T02:00:00.000Z' }],
    }))
    expect(progress).toMatchObject({
      required: 2, received: 1, distinct: 1, remaining: 1,
      secondApproverRequired: true, pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED',
      label: '1/2', distinctLabel: '1/2',
    })
  })

  it('双票通过后不再带 pendingCode；一票制（required=1）也不带', () => {
    const approved = approvalProgress(approvalDetail({ status: 'APPROVED', approvalsReceived: 2, approvalsRemaining: 0, distinctApproverCount: 2 }))
    expect(approved).toMatchObject({ remaining: 0, secondApproverRequired: false, pendingCode: null, label: '2/2' })
    const single = approvalProgress(approvalDetail({ kind: 'market-automation-subscribe', requiredApproverCount: 1, approvalsReceived: 0, approvalsRemaining: 1 }))
    expect(single.secondApproverRequired).toBe(false)
    expect(single.pendingCode).toBeNull()
  })

  it('后端已给 pendingCode 时原样沿用（不自行降级/覆盖）', () => {
    const progress = approvalProgress(approvalDetail({ approvalsReceived: 1, approvalsRemaining: 1, pendingCode: 'SOMETHING_ELSE' }))
    expect(progress.pendingCode).toBe('SOMETHING_ELSE')
  })
})

describe('approvalBlockers（前端只收窄，不替代后端）', () => {
  it('申请人自批：前端即给出 APPROVAL_SOD_VIOLATION 阻塞', () => {
    const blockers = approvalBlockers(approvalDetail({ requester: { principalId: REQUESTER } }), REQUESTER)
    expect(blockers.map((blocker) => blocker.code)).toContain('APPROVAL_SOD_VIOLATION')
    expect(approvalEligibility(approvalDetail({ requester: { principalId: REQUESTER } }), REQUESTER).canDecide).toBe(false)
  })

  it('同一人第二票：已 APPROVE 且 required>=2 → APPROVAL_SECOND_APPROVER_REQUIRED', () => {
    const detail = approvalDetail({
      approvalsReceived: 1, approvalsRemaining: 1, distinctApproverCount: 1,
      decisions: [{ decisionId: 'ad_1', approverId: APPROVER, decision: 'APPROVE', reason: null, decidedAt: '2026-12-01T02:00:00.000Z' }],
    })
    const eligibility = approvalEligibility(detail, APPROVER)
    expect(eligibility.canDecide).toBe(false)
    expect(eligibility.blockers.map((blocker) => blocker.code)).toContain('APPROVAL_SECOND_APPROVER_REQUIRED')
  })

  it('已投 REJECT（或非四眼）→ APPROVAL_ALREADY_DECIDED', () => {
    const detail = approvalDetail({
      decisions: [{ decisionId: 'ad_1', approverId: APPROVER, decision: 'REJECT', reason: '不合规', decidedAt: null }],
    })
    expect(approvalBlockers(detail, APPROVER).map((blocker) => blocker.code)).toContain('APPROVAL_ALREADY_DECIDED')
  })

  it('payloadHash 非 MATCH → APPROVAL_PAYLOAD_MISMATCH 阻塞', () => {
    const detail = approvalDetail({ payloadHashResult: 'MISMATCH' })
    const codes = approvalBlockers(detail, APPROVER).map((blocker) => blocker.code)
    expect(codes).toContain('APPROVAL_PAYLOAD_MISMATCH')
    expect(approvalEligibility(detail, APPROVER).canDecide).toBe(false)
  })

  it('非 PENDING 一律阻塞（APPROVED/EXPIRED/STALE）', () => {
    for (const status of ['APPROVED', 'EXPIRED', 'STALE', 'REJECTED']) {
      const codes = approvalBlockers(approvalDetail({ status }), APPROVER).map((blocker) => blocker.code)
      expect(codes).toContain('APPROVAL_NOT_PENDING')
    }
  })

  it('后端 canDecide=false 且无其它阻塞 → AUTHZ_DENIED（前端不放大权限）', () => {
    const detail = approvalDetail({ capabilities: { canDecide: false, canWithdraw: false, requiresNonce: true } })
    const eligibility = approvalEligibility(detail, APPROVER)
    expect(eligibility.backendCanDecide).toBe(false)
    expect(eligibility.canDecide).toBe(false)
    expect(eligibility.blockers.map((blocker) => blocker.code)).toEqual(['AUTHZ_DENIED'])
  })

  it('后端 canDecide=true 且无阻塞 → 仅此时放开', () => {
    const eligibility = approvalEligibility(approvalDetail(), OTHER_APPROVER)
    expect(eligibility.backendCanDecide).toBe(true)
    expect(eligibility.blockers).toEqual([])
    expect(eligibility.canDecide).toBe(true)
  })

  it('后端 canDecide=true 但前端发现阻塞 → 仍然拒绝（只收窄）', () => {
    const detail = approvalDetail({ requester: { principalId: APPROVER }, capabilities: { canDecide: true, canWithdraw: false, requiresNonce: true } })
    expect(approvalEligibility(detail, APPROVER).canDecide).toBe(false)
  })
})

describe('decideRequestBody / validateDecisionInput', () => {
  it('expectedPayloadHash 只来自后端 detail，不接受手填；nonce 去空白', () => {
    const body = decideRequestBody(approvalDetail(), 'APPROVE', '  NONCE_ABC  ')
    expect(body).toEqual({ decision: 'APPROVE', expectedPayloadHash: 'sha256:EXPECTED0001', nonce: 'NONCE_ABC' })
  })

  it('缺少 payloadHashExpected 时拒绝构造（不发送空 hash）', () => {
    const detail = approvalDetail({ payloadHashExpected: null })
    expect(() => decideRequestBody(detail, 'APPROVE', 'NONCE_ABC')).toThrow(/payloadHashExpected/)
    expect(() => validateDecisionInput(detail, 'APPROVE')).toThrow(/payloadHashExpected/)
  })

  it('REJECT 理由不足 4 字符时拒绝（不消耗 nonce）', () => {
    expect(() => decideRequestBody(approvalDetail(), 'REJECT', 'N', '不行')).toThrow(/至少 4 个字符/)
    const body = decideRequestBody(approvalDetail(), 'REJECT', 'N', ' 不符合发布标准 ')
    expect(body.reason).toBe('不符合发布标准')
  })

  it('APPROVE 不强制 reason，但带上时保留', () => {
    expect(decideRequestBody(approvalDetail(), 'APPROVE', 'N').reason).toBeUndefined()
    expect(decideRequestBody(approvalDetail(), 'APPROVE', 'N', '四眼验收').reason).toBe('四眼验收')
  })

  it('缺少 nonce 时拒绝', () => {
    expect(() => decideRequestBody(approvalDetail(), 'APPROVE', '   ')).toThrow(/decision-nonce/)
  })
})

describe('describeApprovalError（错误码 → 处置指引）', () => {
  it('403 SOD：终态，提示换审批人，不需新 nonce', () => {
    const info = describeApprovalError({ code: 'APPROVAL_SOD_VIOLATION', message: 'requester cannot decide' })
    expect(info.title).toContain('403')
    expect(info.terminal).toBe(true)
    expect(info.guidance).toMatch(/职责分离|不能投自己/)
  })

  it('409 SECOND_APPROVER_REQUIRED：换人，不消耗 nonce', () => {
    const info = describeApprovalError({ code: 'APPROVAL_SECOND_APPROVER_REQUIRED' })
    expect(info.title).toContain('409')
    expect(info.guidance).toMatch(/不同真实主体/)
    expect(info.retryWithNewNonce).toBe(false)
  })

  it('nonce 过期 → 需要新 nonce；nonce 已消费 → 先刷新（并发）', () => {
    const expired = describeApprovalError({ code: 'APPROVAL_NONCE_EXPIRED' })
    expect(expired.retryWithNewNonce).toBe(true)
    expect(expired.refreshFirst).toBe(false)
    expect(expired.guidance).toMatch(/5 分钟/)
    const consumed = describeApprovalError({ code: 'APPROVAL_NONCE_CONSUMED' })
    expect(consumed.retryWithNewNonce).toBe(true)
    expect(consumed.refreshFirst).toBe(true)
    expect(consumed.guidance).toMatch(/并发|重复提交/)
  })

  it('payloadHash 不匹配（listing / grant 两种 mismatchCode）都给刷新指引', () => {
    for (const code of ['APPROVAL_PAYLOAD_MISMATCH', 'GRANT_APPROVAL_PAYLOAD_MISMATCH']) {
      const info = describeApprovalError({ code })
      expect(info.title).toContain('409')
      expect(info.refreshFirst).toBe(true)
      expect(info.guidance).toMatch(/payloadHash/)
    }
  })

  it('未知码保留后端 code 与 message，未被吞掉', () => {
    const info = describeApprovalError({ code: 'SOMETHING_NEW', message: 'backend says no' })
    expect(info.code).toBe('SOMETHING_NEW')
    expect(info.guidance).toContain('backend says no')
    expect(describeApprovalError({ code: 'HTTP_502', message: 'bad gateway' }).title).toContain('502')
  })
})

describe('buildApprovalListPath（查询参数契约）', () => {
  it('默认 PENDING 只带 status；ALL 时不带该参数', () => {
    const pending = buildApprovalListPath({ status: 'PENDING', kind: 'ALL' })
    expect(pending).toContain('/api/v1/approvals?')
    expect(pending).toContain('status=PENDING')
    expect(pending).not.toContain('kind=')
    expect(pending).toContain('limit=100')
    const all = buildApprovalListPath({ status: 'ALL', kind: 'ALL' })
    expect(all).not.toContain('status=')
  })

  it('kind / tenantId / subjectRef 按需带上并做编码', () => {
    const path = buildApprovalListPath({ status: 'PENDING', kind: 'market-agent-grant', tenantId: 'tenant-a', subjectRef: 'agr_1 /x' })
    expect(path).toContain('kind=market-agent-grant')
    expect(path).toContain('tenantId=tenant-a')
    expect(path).toContain('subjectRef=agr_1+%2Fx')
  })
})

describe('confirmFacts / decisionResultFacts（二次确认与结果事实）', () => {
  it('确认面板包含 approvalId、申请人、进度与 payloadHash，不包含 nonce', () => {
    const facts = confirmFacts(approvalDetail())
    const labels = facts.map((fact) => fact.label)
    expect(labels).toContain('approvalId')
    expect(labels).toContain('申请人')
    expect(labels).toContain('payloadHashExpected')
    expect(facts.find((fact) => fact.label === 'payloadHashExpected')?.value).toBe('sha256:EXPECTED0001')
    expect(JSON.stringify(facts)).not.toMatch(/NONCE/)
  })

  it('决策结果事实展示 1/2 与 pendingCode，并标注幂等重放', () => {
    const facts = decisionResultFacts({
      approvalId: 'apr.test0001', status: 'PENDING', decision: 'APPROVE', decidedAt: null, activationState: 'N/A',
      approvalsReceived: 1, requiredApproverCount: 2, approvalsRemaining: 1, distinctApprovers: 1,
      secondApproverRequired: true, pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED', idempotentReplay: true,
    })
    const map = Object.fromEntries(facts.map((fact) => [fact.label, fact.value]))
    expect(map['进度']).toBe('1/2')
    expect(map['pendingCode']).toBe('APPROVAL_SECOND_APPROVER_REQUIRED')
    expect(map['幂等重放']).toContain('是')
  })
})

// ---------------------------------------------------------------------------
// B-full-P2：REJECT 对真实后端的请求体/错误处理（walk-through 真实契约，不真实投票）
// 契约：governance/src/sec-approvals.ts decideApproval
//   body { decision, expectedPayloadHash, nonce, reason? }；REJECT 理由 ≥ SEC_APPROVAL_REJECT_REASON_MIN(4)
//   400 APPROVAL_DECISION_INVALID / APPROVAL_PAYLOAD_HASH_REQUIRED / APPROVAL_NONCE_REQUIRED
// ---------------------------------------------------------------------------
describe('REJECT 请求体（真实后端 decide 契约）', () => {
  it('REJECT 请求体只含后端接受的字段，reason 去空白后保留', () => {
    const body = decideRequestBody(approvalDetail(), 'REJECT', 'NONCE_REJECT_1', '  发布内容不符合准入标准  ')
    expect(body).toEqual({
      decision: 'REJECT',
      expectedPayloadHash: 'sha256:EXPECTED0001',
      nonce: 'NONCE_REJECT_1',
      reason: '发布内容不符合准入标准',
    })
    // 不多带字段：不给后端塞 UI 自己的状态（如 actorId/canDecide）
    expect(Object.keys(body).sort()).toEqual(['decision', 'expectedPayloadHash', 'nonce', 'reason'])
  })

  it('理由长度边界与后端一致：4 字符通过、3 字符/纯空白拒绝', () => {
    expect(() => decideRequestBody(approvalDetail(), 'REJECT', 'N', '不合规')).toThrow(/至少 4 个字符/)
    expect(() => decideRequestBody(approvalDetail(), 'REJECT', 'N', '   ')).toThrow(/至少 4 个字符/)
    expect(decideRequestBody(approvalDetail(), 'REJECT', 'N', '不合规!').reason).toBe('不合规!')
    expect(() => validateDecisionInput(approvalDetail(), 'REJECT')).toThrow(/至少 4 个字符/)
    // APPROVE 不要求理由（后端 reason 可选）
    expect(() => validateDecisionInput(approvalDetail(), 'APPROVE')).not.toThrow()
  })

  it('缺 payloadHash / nonce 时不构造请求（避免消耗 nonce）', () => {
    expect(() => decideRequestBody(approvalDetail({ payloadHashExpected: null }), 'REJECT', 'N', '理由充分')).toThrow(/payloadHashExpected/)
    expect(() => decideRequestBody(approvalDetail(), 'REJECT', '  ', '理由充分')).toThrow(/decision-nonce/)
  })

  it('400 APPROVAL_DECISION_INVALID → 补正理由可重试且 nonce 未消费', () => {
    const info = describeApprovalError({ code: 'APPROVAL_DECISION_INVALID', message: 'reason of at least 4 characters is required to reject' })
    expect(info.title).toContain('400')
    expect(info.guidance).toMatch(/4 个字符/)
    expect(info.retryWithNewNonce).toBe(false)
    expect(info.terminal).toBe(false)
    expect(info.refreshFirst).toBe(false)
  })

  it('400 APPROVAL_NONCE_REQUIRED → 需要重新申请 nonce', () => {
    const info = describeApprovalError({ code: 'APPROVAL_NONCE_REQUIRED' })
    expect(info.retryWithNewNonce).toBe(true)
    expect(info.guidance).toMatch(/nonce/)
  })
})

// ---------------------------------------------------------------------------
// B-full-P2：列表 >100 条分页（后端只有 limit + cursor，没有 offset）
// ---------------------------------------------------------------------------
describe('列表分页（limit + cursor；后端无 offset）', () => {
  it('默认 limit=100；自定义 limit 保留；非法值回落到默认', () => {
    expect(APPROVAL_LIST_PAGE_SIZE).toBe(100)
    expect(APPROVAL_LIST_MAX_LIMIT).toBe(200)
    expect(buildApprovalListPath({ status: 'PENDING', kind: 'ALL' })).toContain('limit=100')
    expect(buildApprovalListPath({ status: 'PENDING', kind: 'ALL', limit: 50 })).toContain('limit=50')
    expect(buildApprovalListPath({ status: 'PENDING', kind: 'ALL', limit: 200 })).toContain('limit=200')
    for (const bad of [0, -1, 201, 1000, 2.5]) {
      expect(buildApprovalListPath({ status: 'PENDING', kind: 'ALL', limit: bad })).toContain('limit=100')
    }
    expect(approvalListLimit(undefined)).toBe(100)
    expect(approvalListLimit(200)).toBe(200)
    expect(approvalListLimit(300)).toBe(100)
  })

  it('cursor 原样回传且与过滤条件共存（不解析、不改写）', () => {
    const cursor = 'eyJjIjoiMjAyNi0xMi0wMVQwMTo0NToyMC42OTZaIiwiaSI6ImFwci4xIn0'
    const path = buildApprovalListPath({
      status: 'PENDING', kind: 'market-listing-review', tenantId: 'tenant-a', subjectRef: 'lst_1', cursor,
    })
    const params = new URLSearchParams(path.split('?')[1])
    expect(params.get('cursor')).toBe(cursor)
    expect(params.get('status')).toBe('PENDING')
    expect(params.get('kind')).toBe('market-listing-review')
    expect(params.get('tenantId')).toBe('tenant-a')
    expect(params.get('subjectRef')).toBe('lst_1')
    expect(params.get('limit')).toBe('100')
  })

  it('mergeApprovalPages：按 approvalId 去重并保持服务端顺序（不按 createdAt 重排）', () => {
    const first = approvalDetail({ approvalId: 'apr.a', createdAt: '2026-12-01T00:00:00.000Z' })
    const second = approvalDetail({ approvalId: 'apr.b', createdAt: '2026-11-30T00:00:00.000Z' })
    const duplicate = approvalDetail({ approvalId: 'apr.a', createdAt: '2026-12-02T00:00:00.000Z' })
    const merged = mergeApprovalPages([first], [second, duplicate])
    expect(merged.map((row) => row.approvalId)).toEqual(['apr.a', 'apr.b'])
    expect(merged[0]).toBe(first) // 已加载行不被后页重复行覆盖
    expect(mergeApprovalPages([], [])).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// B-full-P2：withdraw（后端开关 sec.approval.withdraw 默认关；前端只收窄）
// ---------------------------------------------------------------------------
describe('withdrawEligibility（开关默认关，前端只收窄）', () => {
  it('后端 canWithdraw=false（默认关）→ 入口禁用 + APPROVAL_WITHDRAWAL_DISABLED', () => {
    const detail = approvalDetail({ capabilities: { canDecide: true, canWithdraw: false, requiresNonce: true } })
    const state = withdrawEligibility(detail)
    expect(state.backendCanWithdraw).toBe(false)
    expect(state.canWithdraw).toBe(false)
    expect(state.blocker?.code).toBe('APPROVAL_WITHDRAWAL_DISABLED')
    expect(state.blocker?.message).toMatch(/默认关/)
  })

  it('只有后端 canWithdraw=true 且 PENDING 才放开', () => {
    const enabled = approvalDetail({ capabilities: { canDecide: true, canWithdraw: true, requiresNonce: true } })
    expect(withdrawEligibility(enabled)).toMatchObject({ backendCanWithdraw: true, canWithdraw: true, blocker: null })
  })

  it('非 PENDING 即使后端能力为 true 也不放开（APPROVAL_NOT_PENDING）', () => {
    for (const status of ['APPROVED', 'REJECTED', 'REVOKED', 'EXPIRED']) {
      const state = withdrawEligibility(approvalDetail({ status, capabilities: { canDecide: false, canWithdraw: true, requiresNonce: true } }))
      expect(state.canWithdraw).toBe(false)
      expect(state.blocker?.code).toBe('APPROVAL_NOT_PENDING')
    }
  })
})

describe('withdrawRequestBody / withdrawFacts（不绕过开关）', () => {
  const enabled = approvalDetail({ capabilities: { canDecide: true, canWithdraw: true, requiresNonce: true } })

  it('能力为 false 时拒绝构造请求（即使 UI 误放行也不发请求）', () => {
    expect(() => withdrawRequestBody(approvalDetail(), '理由')).toThrow(/禁止绕过开关/)
  })

  it('理由可选：空/空白 → {}；有值 → trim 后写入', () => {
    expect(withdrawRequestBody(enabled)).toEqual({})
    expect(withdrawRequestBody(enabled, '   ')).toEqual({})
    expect(withdrawRequestBody(enabled, '  内容被新版本取代  ')).toEqual({ reason: '内容被新版本取代' })
  })

  it('withdrawPath 编码 approvalId', () => {
    expect(withdrawPath('apr.1/2')).toBe('/api/v1/approvals/apr.1%2F2/withdraw')
  })

  it('确认事实包含 REVOKED 与审计事件，不含 nonce', () => {
    const facts = withdrawFacts(enabled)
    const map = Object.fromEntries(facts.map((fact) => [fact.label, fact.value]))
    expect(map['撤回后状态']).toMatch(/REVOKED/)
    expect(map['撤回后状态']).toMatch(/approval\.withdrawn\.v1/)
    expect(JSON.stringify(facts)).not.toMatch(/nonce/i)
  })

  it('结果事实展示撤回人与代撤模式，幂等重放标注清楚', () => {
    const facts = withdrawResultFacts({
      approvalId: 'apr.1', status: 'REVOKED', idempotentReplay: true,
      withdrawnBy: '00001509', onBehalfOf: '00002018', withdrawMode: 'DELEGATED',
    })
    const map = Object.fromEntries(facts.map((fact) => [fact.label, fact.value]))
    expect(map.status).toBe('REVOKED')
    expect(map.withdrawMode).toBe('DELEGATED')
    expect(map['幂等重放']).toContain('是')
  })

  it('409 APPROVAL_WITHDRAWAL_DISABLED 映射为终态并提示开关默认关', () => {
    const info = describeApprovalError({ code: 'APPROVAL_WITHDRAWAL_DISABLED' })
    expect(info.title).toContain('409')
    expect(info.terminal).toBe(true)
    expect(info.guidance).toMatch(/默认关闭/)
  })
})
