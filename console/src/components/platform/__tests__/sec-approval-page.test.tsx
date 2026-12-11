import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SecApprovalPage } from '../SecApprovalPages'
import {
  approvalDetail,
  approvalListPage,
  approvalListRows,
  approvalRoutes,
  installFetch,
  APPROVER,
  OTHER_APPROVER,
} from './sec-approval-fixtures'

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

// ---------------------------------------------------------------------------
// B-full-P2：审批列表 >100 条（后端 limit + nextCursor；没有 offset）
// ---------------------------------------------------------------------------
describe('SecApprovalPage：审批列表 >100 条分页（cursor 加载更多）', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  beforeEach(() => { notify.mockReset() })

  const pageOne = approvalListRows(100, 'apr.p1-')
  const pageTwo = [
    approvalDetail({ approvalId: 'apr.p2-0001', subjectRef: 'lst_p2_0001' }),
    // 与第 1 页重复的行：必须去重，不能出现两次
    approvalDetail({ approvalId: 'apr.p1-0050', subjectRef: 'lst_dup_0050' }),
  ]

  const paginatedRoutes = () => approvalRoutes({
    list: (url) => new URL(url, 'http://stub').searchParams.get('cursor') === 'CURSOR_P1'
      ? { body: approvalListPage(pageTwo, null) }
      : { body: approvalListPage(pageOne, 'CURSOR_P1') },
    detail: (url) => {
      const id = decodeURIComponent(url.split('/').pop() ?? '')
      return pageOne.find((row) => row.approvalId === id) ?? approvalDetail({ approvalId: id })
    },
  })

  it('首屏 limit=100 展示「加载更多」；点击后用 cursor 追加下一页、去重并保持过滤', async () => {
    const stub = installFetch(paginatedRoutes())
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getByTestId('load-more')).toBeInTheDocument())
    expect(screen.getByTestId('approval-list-progress')).toHaveTextContent('已加载 100 条')
    const firstCall = stub.gets().find((call) => call.url.startsWith('/api/v1/approvals?'))
    const firstParams = new URLSearchParams(String(firstCall?.url).split('?')[1])
    expect(firstParams.get('limit')).toBe('100')
    expect(firstParams.get('status')).toBe('PENDING')
    expect(firstParams.get('cursor')).toBeNull()

    fireEvent.click(screen.getByTestId('load-more'))
    await waitFor(() => expect(screen.getByTestId('approval-list-progress')).toHaveTextContent('已加载 101 条'))

    const moreCalls = stub.gets().filter((call) => call.url.includes('cursor='))
    expect(moreCalls).toHaveLength(1)
    const moreParams = new URLSearchParams(moreCalls[0].url.split('?')[1])
    expect(moreParams.get('cursor')).toBe('CURSOR_P1')
    // 保持过滤与排序参数不变
    expect(moreParams.get('limit')).toBe('100')
    expect(moreParams.get('status')).toBe('PENDING')
    // 去重：第 2 页重复的 apr.p1-0050 不再追加
    expect(screen.queryAllByText('apr.p1-0050')).toHaveLength(1)
    expect(screen.queryByTestId('load-more')).toBeNull()
    expect(screen.getByTestId('approval-list-progress')).toHaveTextContent('没有更多了')
  })

  it('切换筛选后重置分页：首屏请求不带旧 cursor，列表回到第 1 页', async () => {
    const stub = installFetch(paginatedRoutes())
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByTestId('load-more')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('load-more'))
    await waitFor(() => expect(screen.getByTestId('approval-list-progress')).toHaveTextContent('已加载 101 条'))

    fireEvent.change(screen.getByLabelText('审批类型筛选'), { target: { value: 'market-agent-grant' } })
    await waitFor(() => expect(stub.gets().some((call) => call.url.includes('kind=market-agent-grant'))).toBe(true))
    const filtered = stub.gets().filter((call) => call.url.includes('kind=market-agent-grant')).at(-1)
    expect(filtered?.url).not.toContain('cursor=')
    await waitFor(() => expect(screen.getByTestId('approval-list-progress')).toHaveTextContent('已加载 100 条'))
  })

  it('加载更多失败：保留已加载行并原样展示错误码（不清空列表）', async () => {
    let failNext = false
    installFetch(approvalRoutes({
      list: (url) => {
        if (url.includes('cursor=') && failNext) {
          return { status: 400, body: { error: { code: 'APPROVAL_QUERY_INVALID', message: 'cursor is invalid' } } }
        }
        return url.includes('cursor=')
          ? { body: approvalListPage([], null) }
          : { body: approvalListPage(approvalListRows(3), 'CUR_BAD') }
      },
    }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByTestId('load-more')).toBeInTheDocument())
    failNext = true
    fireEvent.click(screen.getByTestId('load-more'))
    await waitFor(() => expect(document.querySelector('[data-load-more-error]')?.getAttribute('data-load-more-error')).toBe('APPROVAL_QUERY_INVALID'))
    expect(screen.getByTestId('approval-list-progress')).toHaveTextContent('已加载 3 条')
    expect(screen.getAllByText('apr.page0001').length).toBeGreaterThan(0)
    expect(screen.getByText(/400 列表查询参数不合法/)).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// B-full-P2：withdraw 入口（仅后端能力开启时可用；默认关禁用并提示）
// ---------------------------------------------------------------------------
describe('SecApprovalPage：withdraw 入口（后端能力门禁，不绕过开关）', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  beforeEach(() => { notify.mockReset() })

  const withdrawEnabledDetail = () => approvalDetail({
    capabilities: { canDecide: true, canWithdraw: true, requiresNonce: true },
  })

  it('默认 canWithdraw=false：入口禁用、提示开关默认关、点击不发送任何请求', async () => {
    const detail = approvalDetail()
    const stub = installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getByTestId('withdraw-button')).toBeInTheDocument())
    expect(screen.getByTestId('withdraw-button')).toBeDisabled()
    expect(screen.getByTestId('withdraw-disabled-hint')).toHaveTextContent('APPROVAL_WITHDRAWAL_DISABLED')
    expect(screen.getByTestId('withdraw-disabled-hint')).toHaveTextContent(/默认关/)
    expect(document.querySelector('[data-withdraw-state]')?.getAttribute('data-withdraw-state')).toBe('disabled')
    fireEvent.click(screen.getByTestId('withdraw-button'))
    expect(stub.posts().filter((call) => call.url.endsWith('/withdraw'))).toHaveLength(0)
  })

  it('后端 canWithdraw=true：二次确认后才 POST withdraw，body 带 trim 后的可选理由', async () => {
    const detail = withdrawEnabledDetail()
    const stub = installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)

    await waitFor(() => expect(screen.getByTestId('withdraw-button')).toBeEnabled())
    expect(document.querySelector('[data-withdraw-state]')?.getAttribute('data-withdraw-state')).toBe('enabled')
    fireEvent.click(screen.getByTestId('withdraw-button'))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('apr.test0001')).toBeInTheDocument()
    expect(within(dialog).getAllByText(/REVOKED/).length).toBeGreaterThan(0)
    expect(stub.posts()).toHaveLength(0) // 未确认前 0 写请求

    fireEvent.change(within(dialog).getByLabelText('撤回理由'), { target: { value: '  内容被新版本取代  ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /确认撤回/ }))

    await waitFor(() => expect(stub.posts()).toHaveLength(1))
    expect(stub.posts()[0].url).toBe('/api/v1/approvals/apr.test0001/withdraw')
    expect(stub.posts()[0].body).toEqual({ reason: '内容被新版本取代' })
    await waitFor(() => expect(document.querySelector('[data-withdraw-result]')).not.toBeNull())
    expect(document.querySelector('[data-withdraw-result]')?.getAttribute('data-withdraw-result')).toBe('REVOKED')
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('已撤回'))
  })

  it('canWithdraw=true 且理由留空：请求体为 {}（后端 reason 可选）', async () => {
    const detail = withdrawEnabledDetail()
    const stub = installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByTestId('withdraw-button')).toBeEnabled())
    fireEvent.click(screen.getByTestId('withdraw-button'))
    fireEvent.click(await screen.findByRole('button', { name: /确认撤回/ }))
    await waitFor(() => expect(stub.posts()).toHaveLength(1))
    expect(stub.posts()[0].body).toEqual({})
  })

  it('非 PENDING 审批不显示撤回入口（即使后端能力字段为 true）', async () => {
    const detail = approvalDetail({ status: 'APPROVED', capabilities: { canDecide: false, canWithdraw: true, requiresNonce: true } })
    installFetch(approvalRoutes({ items: [detail], detail }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getAllByText('APPROVED').length).toBeGreaterThan(0))
    expect(screen.queryByTestId('withdraw-button')).toBeNull()
  })

  it('409 APPROVAL_WITHDRAWAL_DISABLED（运行中开关被关）：展示指引、关闭面板并刷新权威状态', async () => {
    const detail = withdrawEnabledDetail()
    const stub = installFetch(approvalRoutes({
      items: [detail], detail,
      withdraw: { status: 409, body: { error: { code: 'APPROVAL_WITHDRAWAL_DISABLED', message: 'approval withdrawal is disabled (sec.approval.withdraw)' } } },
    }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByTestId('withdraw-button')).toBeEnabled())
    fireEvent.click(screen.getByTestId('withdraw-button'))
    fireEvent.click(await screen.findByRole('button', { name: /确认撤回/ }))

    await waitFor(() => expect(document.querySelector('[data-withdraw-error-code]')?.getAttribute('data-withdraw-error-code')).toBe('APPROVAL_WITHDRAWAL_DISABLED'))
    expect(screen.getByText(/409 撤回入口未开启/)).toBeInTheDocument()
    expect(screen.getByText(/默认关闭/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(stub.gets().filter((call) => call.url === '/api/v1/approvals/apr.test0001').length).toBeGreaterThanOrEqual(2))
  })

  it('403 AUTHZ_DENIED（非申请人/无 mkt.*.manage）：展示错误码，不重试', async () => {
    const detail = withdrawEnabledDetail()
    const stub = installFetch(approvalRoutes({
      items: [detail], detail,
      withdraw: { status: 403, body: { error: { code: 'AUTHZ_DENIED', message: 'only the requester or a same-tenant holder of mkt.*.manage can withdraw this approval' } } },
    }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByTestId('withdraw-button')).toBeEnabled())
    fireEvent.click(screen.getByTestId('withdraw-button'))
    fireEvent.click(await screen.findByRole('button', { name: /确认撤回/ }))
    await waitFor(() => expect(document.querySelector('[data-withdraw-error-code]')?.getAttribute('data-withdraw-error-code')).toBe('AUTHZ_DENIED'))
    expect(stub.posts().filter((call) => call.url.endsWith('/withdraw'))).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// B-full-P2：REJECT 对真实后端的请求体 / 错误处理（组件层，不真实投票）
// ---------------------------------------------------------------------------
describe('SecApprovalPage：REJECT 真实后端请求体与错误处理', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  beforeEach(() => { notify.mockReset() })

  const errorCodeOf = () => document.querySelector('[data-error-code]')?.getAttribute('data-error-code')

  async function rejectWith(decide?: { status: number; body: unknown }) {
    const detail = approvalDetail()
    const stub = installFetch(approvalRoutes({
      items: [detail], detail,
      ...(decide ? { decide } : {}),
    }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /投 REJECT/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /投 REJECT/ }))
    return stub
  }

  it('REJECT 正常路径：nonce → decide 顺序，请求体只含后端字段且理由 trim', async () => {
    const stub = await rejectWith({
      status: 200,
      body: {
        approvalId: 'apr.test0001', status: 'REJECTED', decision: 'REJECT', decidedAt: '2026-12-01T02:05:00.000Z',
        activationState: 'N/A', approvalsReceived: 0, requiredApproverCount: 2, approvalsRemaining: 2,
        distinctApprovers: 0, secondApproverRequired: false,
      },
    })
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('驳回理由'), { target: { value: '  发布内容不符合准入标准  ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /确认驳回/ }))

    await waitFor(() => expect(stub.posts()).toHaveLength(2))
    expect(stub.posts()[0].url).toBe('/api/v1/approvals/apr.test0001/decision-nonce')
    expect(stub.posts()[1].url).toBe('/api/v1/approvals/apr.test0001/decide')
    expect(stub.posts()[1].body).toEqual({
      decision: 'REJECT',
      expectedPayloadHash: 'sha256:EXPECTED0001',
      nonce: 'NONCE_ABC',
      reason: '发布内容不符合准入标准',
    })
    expect(document.querySelector('[data-decision-result]')?.getAttribute('data-decision-result')).toBe('REJECTED')
  })

  it('400 APPROVAL_DECISION_INVALID：展示理由指引；补正后再确认会申请新 nonce（不复用旧 nonce）', async () => {
    const stub = await rejectWith({
      status: 400,
      body: { error: { code: 'APPROVAL_DECISION_INVALID', message: 'reason of at least 4 characters is required to reject' } },
    })
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('驳回理由'), { target: { value: '理由太短' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /确认驳回/ }))

    await waitFor(() => expect(errorCodeOf()).toBe('APPROVAL_DECISION_INVALID'))
    expect(screen.getByText(/400 决策请求不合法/)).toBeInTheDocument()
    expect(screen.getAllByText(/至少 4 个字符/).length).toBeGreaterThan(0)
    // 非终态：面板仍在；再次确认必须重新申请 nonce
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: /确认驳回/ }))
    await waitFor(() => expect(stub.posts().filter((call) => call.url.endsWith('/decision-nonce'))).toHaveLength(2))
  })

  it('409 GRANT_APPROVAL_PAYLOAD_MISMATCH：Grant 审批原样展示 grant 指引', async () => {
    const detail = approvalDetail({ kind: 'market-agent-grant', subjectRef: 'agr_0001' })
    const stub = installFetch(approvalRoutes({
      items: [detail], detail,
      decide: { status: 409, body: { error: { code: 'GRANT_APPROVAL_PAYLOAD_MISMATCH', message: 'grant payloadHash mismatch', details: { payloadHashResult: 'MISMATCH' } } } },
    }))
    render(<SecApprovalPage onNotify={notify} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /投 REJECT/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /投 REJECT/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('驳回理由'), { target: { value: 'Grant 已失效' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /确认驳回/ }))

    await waitFor(() => expect(errorCodeOf()).toBe('GRANT_APPROVAL_PAYLOAD_MISMATCH'))
    expect(screen.getByText(/409 Grant payloadHash 不匹配/)).toBeInTheDocument()
    expect(stub.posts().some((call) => call.url.endsWith('/decide'))).toBe(true)
  })

  it('409 APPROVAL_NOT_PENDING：展示终态指引并刷新权威详情（不再重试同一票）', async () => {
    const stub = await rejectWith({
      status: 409,
      body: { error: { code: 'APPROVAL_NOT_PENDING', message: 'status APPROVED cannot be decided' } },
    })
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('驳回理由'), { target: { value: '状态已被并发改变' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /确认驳回/ }))

    await waitFor(() => expect(errorCodeOf()).toBe('APPROVAL_NOT_PENDING'))
    expect(screen.getByText(/409 审批已不在 PENDING/)).toBeInTheDocument()
    await waitFor(() => expect(stub.gets().filter((call) => call.url === '/api/v1/approvals/apr.test0001').length).toBeGreaterThanOrEqual(2))
  })
})
