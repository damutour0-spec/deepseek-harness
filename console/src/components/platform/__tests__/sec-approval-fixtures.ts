// SEC 审批 / 固定夹具 Listing 组件测试共用夹具：只 mock 网络边界，页面与纯逻辑走真实代码。
import { vi } from 'vitest'
import type { ApprovalDetail } from '../sec-approval-logic'

export const APPROVER = '00001509'
export const REQUESTER = '00002018'
export const OTHER_APPROVER = '00001481'

export function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

export function approvalDetail(overrides: Partial<ApprovalDetail> = {}): ApprovalDetail {
  return {
    approvalId: 'apr.test0001',
    tenantId: 'tenant-a',
    kind: 'market-listing-review',
    subjectType: 'LISTING',
    subjectRef: 'lst_test0001',
    status: 'PENDING',
    activationState: 'N/A',
    requester: { principalId: REQUESTER, displayName: '刘国良' },
    payloadHashExpected: 'sha256:EXPECTED0001',
    requiredApproverCount: 2,
    approvalsReceived: 0,
    approvalsRemaining: 2,
    policyVersion: 'eaagp.listing-review-proposal/v1',
    expiresAt: '2026-12-02T01:45:20.696Z',
    createdAt: '2026-12-01T01:45:20.696Z',
    decidedAt: null,
    payload: { listingId: 'lst_test0001' },
    payloadHashCurrent: 'sha256:EXPECTED0001',
    payloadHashResult: 'MATCH',
    invalidReason: null,
    decisions: [],
    distinctApproverCount: 0,
    secondApproverRequired: false,
    capabilities: { canDecide: true, canWithdraw: false, requiresNonce: true },
    ...overrides,
  }
}

export type StubRoute = {
  method: string
  /** 返回 true 表示该路由匹配这个 URL。 */
  test: (url: string) => boolean
  respond: (url: string, init: RequestInit) => { status?: number; body: unknown }
}

export type FetchCall = { method: string; url: string; body: unknown }

/** 一页列表响应（与后端 { items, nextCursor } 同形）。 */
export function approvalListPage(items: ApprovalDetail[], nextCursor: string | null = null) {
  return { items, nextCursor }
}

/** 生成 N 条列表行，approvalId/createdAt 递增（createdAt 越晚越靠前，模拟后端 created_at DESC）。 */
export function approvalListRows(count: number, prefix = 'apr.page'): ApprovalDetail[] {
  return Array.from({ length: count }, (_, index) => {
    const seq = String(index + 1).padStart(4, '0')
    return approvalDetail({
      approvalId: `${prefix}${seq}`,
      subjectRef: `lst_page${seq}`,
      createdAt: new Date(Date.UTC(2026, 10, 30, 23, 59 - index)).toISOString(),
    })
  })
}

/** 安装 fetch stub 并记录每次调用（method/url/解析后的 JSON body）。 */
export function installFetch(routes: StubRoute[]) {
  const calls: FetchCall[] = []
  const fetchMock = vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : String(input)
    const method = String(init.method ?? 'GET').toUpperCase()
    let body: unknown
    if (typeof init.body === 'string' && init.body.length) {
      try { body = JSON.parse(init.body) } catch { body = init.body }
    }
    calls.push({ method, url, body })
    const route = routes.find((candidate) => candidate.method === method && candidate.test(url))
    if (!route) throw new Error(`unstubbed request ${method} ${url}`)
    const result = route.respond(url, init)
    return jsonResponse(result.body, result.status ?? 200)
  })
  vi.stubGlobal('fetch', fetchMock)
  return {
    fetchMock,
    calls,
    posts: () => calls.filter((call) => call.method === 'POST'),
    gets: () => calls.filter((call) => call.method === 'GET'),
  }
}

/** 列表/详情/身份三类读路由的默认桩；测试按需覆盖 respond。 */
export function approvalRoutes(options: {
  items?: ApprovalDetail[]
  detail?: ApprovalDetail | ((url: string) => ApprovalDetail)
  identity?: { userId: string; roles?: string[]; tenantIds?: string[] }
  /** 覆盖列表路由（url 原样，可含 cursor）；用于分页/查询串断言。 */
  list?: (url: string) => { status?: number; body: unknown }
  nonce?: { nonce: string; expiresAt: string } | { status: number; body: unknown }
  decide?: { status?: number; body: unknown }
  withdraw?: { status?: number; body: unknown }
}): StubRoute[] {
  return [
    {
      method: 'GET',
      test: (url) => url.startsWith('/api/v1/approvals?'),
      respond: (url) => options.list
        ? options.list(url)
        : { body: { items: options.items ?? [], nextCursor: null } },
    },
    {
      method: 'GET',
      test: (url) => /^\/api\/v1\/approvals\/[^/?]+$/.test(url),
      respond: (url) => {
        const detail = options.detail ?? approvalDetail()
        return { body: typeof detail === 'function' ? detail(url) : detail }
      },
    },
    {
      method: 'GET',
      test: (url) => url === '/auth/me',
      respond: () => ({ body: options.identity ?? { userId: APPROVER, roles: ['mkt-listing-reviewer'], tenantIds: ['tenant-a'] } }),
    },
    {
      method: 'POST',
      test: (url) => url.endsWith('/decision-nonce'),
      respond: () => {
        const nonce = options.nonce ?? { nonce: 'NONCE_ABC', expiresAt: '2026-12-01T02:00:00.000Z' }
        if ('status' in nonce) return { status: nonce.status, body: nonce.body }
        return { body: { approvalId: (options.detail as ApprovalDetail | undefined)?.approvalId ?? 'apr.test0001', ...nonce } }
      },
    },
    {
      method: 'POST',
      test: (url) => url.endsWith('/decide'),
      respond: () => options.decide ?? {
        body: {
          approvalId: 'apr.test0001',
          status: 'PENDING',
          decision: 'APPROVE',
          decidedAt: '2026-12-01T02:01:00.000Z',
          activationState: 'N/A',
          approvalsReceived: 1,
          requiredApproverCount: 2,
          approvalsRemaining: 1,
          distinctApprovers: 1,
          secondApproverRequired: true,
          pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED',
        },
      },
    },
    {
      method: 'POST',
      test: (url) => url.endsWith('/withdraw'),
      respond: () => options.withdraw ?? {
        body: {
          approvalId: 'apr.test0001',
          status: 'REVOKED',
          idempotentReplay: false,
          withdrawnBy: APPROVER,
          onBehalfOf: REQUESTER,
          withdrawMode: 'SELF',
        },
      },
    },
  ]
}
