import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SecApprovalPage } from '../SecApprovalPages'
import { approvalDetail, approvalRoutes, installFetch, APPROVER, OTHER_APPROVER } from './sec-approval-fixtures'

const notify = vi.fn()

describe('SecApprovalPage：PENDING 列表 / 类型过滤 / 详情进度', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
  beforeEach(() => { notify.mockReset() })

  it('渲染 PENDING 列表行（含进度与申请人），并按类型筛选重新请求', async () => {
    const listing = approvalDetail()
    const grant = approvalDetail({
      approvalId: 'apr.grant0001', kind: 'market-agent-grant', subjectRef: 'agr_0001',
      approvalsReceived: 1, approvalsRemaining: 1, distinctApproverCount: 1,
      decisions: [{ decisionId: 'ad_2', approverId: OTHER_APPROVER, decision: 'APPROVE', reason: null, decidedAt: null }],
    })
    const stub = installFetch(approvalRoutes({ items: [listing, grant], detail: listing }))
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getAllByText('apr.test0001').length).toBeGreaterThan(0))
    expect(screen.getByRole('heading', { name: 'SEC 双票审批' })).toBeInTheDocument()
    expect(screen.getAllByText('apr.grant0001').length).toBeGreaterThan(0)
    // 列表行展示 已收/需要 与 不同主体
    expect(screen.getAllByText(/进度 1\/2（不同主体 1\/2）/).length).toBeGreaterThan(0)
    // 当前身份只读展示
    expect(screen.getAllByText(new RegExp(APPROVER)).length).toBeGreaterThan(0)

    fireEvent.change(screen.getByLabelText('审批类型筛选'), { target: { value: 'market-agent-grant' } })
    await waitFor(() => expect(stub.gets().some((call) => call.url.includes('kind=market-agent-grant'))).toBe(true))
    expect(stub.gets().some((call) => call.url.includes('status=PENDING'))).toBe(true)
  })

  it('详情展示 approvalsReceived / required / distinctApproverCount / pendingCode 与决策记录', async () => {
    const detail = approvalDetail({
      approvalsReceived: 1, approvalsRemaining: 1, distinctApproverCount: 1, secondApproverRequired: true,
      pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED',
      decisions: [{ decisionId: 'ad_1', approverId: OTHER_APPROVER, decision: 'APPROVE', reason: 'FOUR_EYE', decidedAt: '2026-12-01T02:00:00.000Z' }],
    })
    installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getByTestId('pending-code')).toHaveTextContent('APPROVAL_SECOND_APPROVER_REQUIRED'))
    // 1/2 在详情多处出现（列表行 + 进度卡 + 决策表）
    expect(screen.getAllByText('1/2').length).toBeGreaterThan(0)
    expect(screen.getAllByText(OTHER_APPROVER).length).toBeGreaterThan(0)
    expect(screen.getByText(/已通过 1 票，仍需 1 票/)).toBeInTheDocument()
    expect(screen.getByText('FOUR_EYE')).toBeInTheDocument()
    // payloadHash 以“期望值 / 当前值 / 校验结果”展示，不把 hash 当授权凭据
    expect(screen.getByText('payloadHashExpected')).toBeInTheDocument()
    expect(screen.getByText('payloadHashResult MATCH')).toBeInTheDocument()
  })

  it('读取失败展示真实错误码（不是演示数据）', async () => {
    const routes = approvalRoutes({ items: [], detail: approvalDetail() })
    // 覆盖列表路由为 403
    installFetch([
      { method: 'GET', test: (url) => url.startsWith('/api/v1/approvals?'), respond: () => ({ status: 403, body: { error: { code: 'AUTHZ_DENIED', message: 'sec.approval.read is required' } } }) },
      ...routes,
    ])
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByText('真实 API 读取失败')).toBeInTheDocument())
    expect(screen.getByText(/AUTHZ_DENIED/)).toBeInTheDocument()
  })
})

describe('SecApprovalPage：审批资格（前端只收窄）', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  beforeEach(() => { notify.mockReset() })

  it('申请人自批：投票入口禁用并给出 APPROVAL_SOD_VIOLATION，点击不产生任何请求', async () => {
    const detail = approvalDetail({ requester: { principalId: APPROVER, displayName: '本人' } })
    const stub = installFetch(approvalRoutes({ items: [detail], detail, identity: { userId: APPROVER, roles: ['mkt-listing-reviewer'], tenantIds: ['tenant-a'] } }))
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getAllByText(/APPROVAL_SOD_VIOLATION/).length).toBeGreaterThan(0))
    const approve = screen.getByRole('button', { name: /投 APPROVE/ })
    expect(approve).toBeDisabled()
    expect(screen.getByText('不可投票')).toBeInTheDocument()
    fireEvent.click(approve)
    expect(stub.posts()).toHaveLength(0)
  })

  it('同一人已投 APPROVE：给出 APPROVAL_SECOND_APPROVER_REQUIRED 并禁用', async () => {
    const detail = approvalDetail({
      approvalsReceived: 1, approvalsRemaining: 1, distinctApproverCount: 1,
      decisions: [{ decisionId: 'ad_1', approverId: APPROVER, decision: 'APPROVE', reason: null, decidedAt: null }],
    })
    installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getAllByText(/APPROVAL_SECOND_APPROVER_REQUIRED/).length).toBeGreaterThan(0))
    expect(screen.getByRole('button', { name: /投 APPROVE/ })).toBeDisabled()
    // 后端 canDecide 仍为 true，但前端只会更严格
    expect(screen.getByText(/后端 capabilities.canDecide/)).toBeInTheDocument()
  })

  it('后端 canDecide=false：即使前端看不出原因也不放开入口（AUTHZ_DENIED）', async () => {
    const detail = approvalDetail({ capabilities: { canDecide: false, canWithdraw: false, requiresNonce: true } })
    installFetch(approvalRoutes({
      items: [detail], detail,
      identity: { userId: OTHER_APPROVER, roles: [], tenantIds: ['tenant-a'] },
    }))
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getAllByText(/AUTHZ_DENIED/).length).toBeGreaterThan(0))
    expect(screen.getByRole('button', { name: /投 APPROVE/ })).toBeDisabled()
  })
})

describe('SecApprovalPage：APPROVE 二次确认 → decision-nonce → decide', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  beforeEach(() => { notify.mockReset() })

  it('点击「投 APPROVE」只打开确认面板；确认后才按 nonce → decide 顺序请求', async () => {
    const detail = approvalDetail()
    const stub = installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getByRole('button', { name: /投 APPROVE/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /投 APPROVE/ }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/approvalId/)).toBeInTheDocument()
    expect(within(dialog).getByText('apr.test0001')).toBeInTheDocument()
    expect(within(dialog).getByText('sha256:EXPECTED0001')).toBeInTheDocument()
    expect(within(dialog).getByText(/不缓存/)).toBeInTheDocument()
    // 未确认前不得申请 nonce / 决策
    expect(stub.posts()).toHaveLength(0)

    fireEvent.click(within(dialog).getByRole('button', { name: /确认投出 APPROVE/ }))
    await waitFor(() => expect(stub.posts()).toHaveLength(2))

    const [nonceCall, decideCall] = stub.posts()
    expect(nonceCall.url).toBe('/api/v1/approvals/apr.test0001/decision-nonce')
    expect(decideCall.url).toBe('/api/v1/approvals/apr.test0001/decide')
    expect(decideCall.body).toEqual({ decision: 'APPROVE', expectedPayloadHash: 'sha256:EXPECTED0001', nonce: 'NONCE_ABC' })

    await waitFor(() => expect(document.querySelector('[data-decision-result]')).not.toBeNull())
    expect(document.querySelector('[data-decision-result]')?.getAttribute('data-decision-result')).toBe('PENDING')
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('仍缺一票'))
  })

  it('取消确认面板不发任何写请求', async () => {
    const detail = approvalDetail()
    const stub = installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /投 APPROVE/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /投 APPROVE/ }))
    fireEvent.click(await screen.findByRole('button', { name: /取消/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(stub.posts()).toHaveLength(0)
  })

  it('REJECT 必须先填 ≥4 字符理由，且 decide 带上 reason', async () => {
    const detail = approvalDetail()
    const stub = installFetch(approvalRoutes({
      items: [detail], detail,
      decide: { body: { approvalId: 'apr.test0001', status: 'REJECTED', decision: 'REJECT', decidedAt: null, activationState: 'N/A', approvalsReceived: 0, requiredApproverCount: 2, approvalsRemaining: 2, distinctApprovers: 0, secondApproverRequired: false } },
    }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /投 REJECT/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /投 REJECT/ }))

    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /确认驳回/ }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('至少 4 个字符')))
    expect(stub.posts()).toHaveLength(0) // 理由不足不消耗 nonce

    fireEvent.change(within(dialog).getByLabelText('驳回理由'), { target: { value: '不符合发布标准' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /确认驳回/ }))
    await waitFor(() => expect(stub.posts()).toHaveLength(2))
    expect(stub.posts()[1].body).toMatchObject({ decision: 'REJECT', reason: '不符合发布标准', nonce: 'NONCE_ABC' })
  })
})

describe('SecApprovalPage：错误码展示（403 SoD / 409 同人第二票 / payloadHash / nonce）', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  beforeEach(() => { notify.mockReset() })

  const errorCodeOf = () => document.querySelector('[data-error-code]')?.getAttribute('data-error-code')

  async function decideWith(
    detail = approvalDetail(),
    decide: { status: number; body: unknown } = { status: 409, body: { error: { code: 'UNKNOWN', message: 'x' } } },
    nonce?: { status: number; body: unknown },
  ) {
    const stub = installFetch(approvalRoutes({ items: [detail], detail, decide, ...(nonce ? { nonce } : {}) }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /投 APPROVE/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /投 APPROVE/ }))
    fireEvent.click(await screen.findByRole('button', { name: /确认投出 APPROVE/ }))
    return stub
  }

  it('403 APPROVAL_SOD_VIOLATION：展示错误码与 SoD 指引（申请人自批）', async () => {
    await decideWith(approvalDetail(), { status: 403, body: { error: { code: 'APPROVAL_SOD_VIOLATION', message: 'requester cannot decide this approval' } } })
    await waitFor(() => expect(errorCodeOf()).toBe('APPROVAL_SOD_VIOLATION'))
    expect(screen.getByText(/403 职责分离（SoD）拒绝/)).toBeInTheDocument()
    expect(screen.getByText(/请由另一位具备该类型审批角色的审批人投票/)).toBeInTheDocument()
  })

  it('409 APPROVAL_SECOND_APPROVER_REQUIRED：展示换人指引且 nonce 未被消费', async () => {
    await decideWith(approvalDetail(), {
      status: 409,
      body: { error: { code: 'APPROVAL_SECOND_APPROVER_REQUIRED', message: 'this approver already approved', details: { requiredApproverCount: 2, reason: 'SAME_APPROVER' } } },
    })
    await waitFor(() => expect(errorCodeOf()).toBe('APPROVAL_SECOND_APPROVER_REQUIRED'))
    expect(screen.getByText(/需要不同的第二审批人/)).toBeInTheDocument()
    expect(screen.getByText(/"reason": "SAME_APPROVER"/)).toBeInTheDocument()
  })

  it('409 payloadHash 不匹配：请求体使用后端 payloadHashExpected，展示刷新指引', async () => {
    const stub = await decideWith(approvalDetail(), {
      status: 409,
      body: { error: { code: 'APPROVAL_PAYLOAD_MISMATCH', message: 'expectedPayloadHash does not match the approval', details: { payloadHashResult: 'MISMATCH' } } },
    })
    await waitFor(() => expect(errorCodeOf()).toBe('APPROVAL_PAYLOAD_MISMATCH'))
    const decideCall = stub.posts().find((call) => call.url.endsWith('/decide'))
    expect((decideCall?.body as { expectedPayloadHash?: string }).expectedPayloadHash).toBe('sha256:EXPECTED0001')
    expect(screen.getByText(/payloadHash 不匹配/)).toBeInTheDocument()
  })

  it('409 APPROVAL_NONCE_EXPIRED：关闭确认面板并要求重新申请 nonce', async () => {
    await decideWith(approvalDetail(), { status: 409, body: { error: { code: 'APPROVAL_NONCE_EXPIRED', message: 'nonce expired; request a new one' } } })
    await waitFor(() => expect(errorCodeOf()).toBe('APPROVAL_NONCE_EXPIRED'))
    expect(screen.getByText(/decision-nonce 已过期/)).toBeInTheDocument()
    // retryWithNewNonce → 确认面板收起（下次确认会申请新 nonce）
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('nonce 下发失败（403 无资格）时不打 decide', async () => {
    const stub = await decideWith(
      approvalDetail(),
      { status: 500, body: { error: { code: 'SHOULD_NOT_HAPPEN', message: 'decide must not be called' } } },
      { status: 403, body: { error: { code: 'AUTHZ_DENIED', message: 'an approver role is required' } } },
    )
    await waitFor(() => expect(errorCodeOf()).toBe('AUTHZ_DENIED'))
    expect(stub.posts().some((call) => call.url.endsWith('/decide'))).toBe(false)
  })
})

describe('SecApprovalPage：并发 / nonce 一次性', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  beforeEach(() => { notify.mockReset() })

  it('确认按钮连点只申请一次 nonce、只决策一次（单飞）', async () => {
    const detail = approvalDetail()
    const stub = installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /投 APPROVE/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /投 APPROVE/ }))
    const confirm = await screen.findByRole('button', { name: /确认投出 APPROVE/ })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(stub.posts()).toHaveLength(2))
    // 再点一次也不能重复提交
    fireEvent.click(confirm)
    await waitFor(() => expect(stub.posts()).toHaveLength(2))
    expect(stub.posts().filter((call) => call.url.endsWith('/decision-nonce'))).toHaveLength(1)
  })

  it('409 APPROVAL_NONCE_CONSUMED（并发重复提交）展示指引并刷新权威状态', async () => {
    const detail = approvalDetail()
    const stub = installFetch(approvalRoutes({
      items: [detail], detail,
      decide: { status: 409, body: { error: { code: 'APPROVAL_NONCE_CONSUMED', message: 'nonce was already consumed' } } },
    }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /投 APPROVE/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /投 APPROVE/ }))
    fireEvent.click(await screen.findByRole('button', { name: /确认投出 APPROVE/ }))

    await waitFor(() => expect(document.querySelector('[data-error-code]')?.getAttribute('data-error-code')).toBe('APPROVAL_NONCE_CONSUMED'))
    expect(screen.getByText(/已被消费/)).toBeInTheDocument()
    expect(screen.getByText(/并发\/重复提交/)).toBeInTheDocument()
    // refreshFirst：详情被重新读取（并发后不要拿旧进度继续操作）
    await waitFor(() => expect(stub.gets().filter((call) => call.url === '/api/v1/approvals/apr.test0001').length).toBeGreaterThanOrEqual(2))
  })
})
