import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MarketApplyPage, MySubscriptionsPage } from '../MarketLifecyclePages'
import { applicationCommands } from '../market-utils'

/** 只 mock 网络边界；页面的状态派生/命令判定走真实代码。 */
function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

const application = (overrides: Record<string, unknown> = {}) => ({
  applicationId: 'appl.demo001',
  tenantId: 'tenant-a',
  status: 'SUBMITTED',
  effectiveStatus: 'SUBMITTED',
  listing: { listingId: 'lst_001', revisionNo: 'lrev_002', revisionDigest: 'sha256:1' },
  applicant: { type: 'ORG_POSITION', orgPositionIds: ['pos.quality.analyst'], applicantDigest: 'sha256:3' },
  requestedCapabilities: {
    skills: [{ skillId: 'skill.quality.anomaly-analysis', version: '1.4.0' }],
    tools: [{ toolId: 'tool.mes.read_workorder', version: '2.1.0' }],
    contexts: [],
    dataScopes: ['QMS-READ'],
  },
  capabilityDigest: 'sha256:cap',
  purpose: '质量异常分析',
  expiresAt: null,
  grantId: 'agr.demo001',
  approvalId: 'apr.demo001',
  subscriptionId: null,
  grant: { grantId: 'agr.demo001', status: 'PENDING_APPROVAL', effectiveStatus: 'PENDING_APPROVAL', capabilityDigest: 'sha256:cap' },
  approval: { approvalId: 'apr.demo001', status: 'PENDING', pending: true },
  requestedBy: { userId: 'u.applicant' },
  submittedAt: '2026-11-25T10:00:00.000Z',
  withdrawnAt: null,
  withdrawReason: null,
  createdAt: '2026-11-25T09:59:00.000Z',
  authorizationBearing: false,
  ...overrides,
})

const subscription = (overrides: Record<string, unknown> = {}) => ({
  subscriptionId: 'sub.demo001',
  tenantId: 'tenant-a',
  status: 'ACTIVE',
  effectiveStatus: 'ACTIVE',
  listing: { listingId: 'lst_001', revisionNo: 'lrev_002', revisionDigest: 'sha256:1' },
  subject: { orgPositionIds: ['pos.quality.analyst'], subjectDigest: 'sha256:3' },
  grant: { grantId: 'agr.demo001', status: 'ACTIVE', effectiveStatus: 'ACTIVE', requestedByUserId: 'u.manager' },
  applicationId: 'appl.demo001',
  effectiveAt: '2026-11-25T10:00:00.000Z',
  expiresAt: null,
  autoRenew: false,
  suspendedAt: null,
  suspendReason: null,
  cancelledAt: null,
  cancelReason: null,
  revokedAt: null,
  revokeReason: null,
  capabilitiesBearing: false,
  createdAt: '2026-11-25T10:00:00.000Z',
  ...overrides,
})

describe('applicationCommands（申请页状态命令派生）', () => {
  it('DRAFT 可提交/撤回，SUBMITTED 只能撤回，其余终态无命令', () => {
    expect(applicationCommands({ status: 'DRAFT', effectiveStatus: 'DRAFT' })).toEqual(['submit', 'withdraw'])
    expect(applicationCommands({ status: 'SUBMITTED', effectiveStatus: 'SUBMITTED' })).toEqual(['withdraw'])
    expect(applicationCommands({ status: 'SUBMITTED', effectiveStatus: 'APPROVED' })).toEqual([])
    expect(applicationCommands({ status: 'WITHDRAWN', effectiveStatus: 'WITHDRAWN' })).toEqual([])
  })
})

describe('MarketApplyPage', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('渲染真实申请列表与「申请不是凭据」的语义提示', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [application()], nextCursor: null }))
    render(<MarketApplyPage onNotify={() => {}} />)

    await waitFor(() => expect(screen.getAllByText('appl.demo001').length).toBeGreaterThan(0))
    expect(screen.getByRole('heading', { name: '能力申请' })).toBeInTheDocument()
    expect(screen.getByText(/申请不授予任何能力/)).toBeInTheDocument()
    expect(screen.getAllByText('agr.demo001').length).toBeGreaterThan(0)
    expect(screen.getAllByText('apr.demo001').length).toBeGreaterThan(0)
    // 申请不是凭据：详情显式声明 authorizationBearing=否。
    expect(screen.getByText('否（申请不是凭据）')).toBeInTheDocument()
    // SUBMITTED：只显示撤回命令，不显示提交。
    expect(screen.getByRole('button', { name: /撤回申请/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /提交审批/ })).toBeNull()
  })

  it('空列表给出指向「新建申请」的空状态，而不是演示数据', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }))
    render(<MarketApplyPage onNotify={() => {}} />)
    await waitFor(() => expect(screen.getByText('还没有申请记录')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /新建申请/ })).toBeInTheDocument()
  })

  it('读取失败展示真实错误块', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: { code: 'AUTHZ_DENIED', message: 'tenant is not in membership' } }, 403))
    render(<MarketApplyPage onNotify={() => {}} />)
    await waitFor(() => expect(screen.getByText('真实 API 读取失败')).toBeInTheDocument())
    expect(screen.getByText('AUTHZ_DENIED: tenant is not in membership')).toBeInTheDocument()
    expect(document.querySelector('[data-server-code="AUTHZ_DENIED"]')).toBeTruthy()
  })
})

describe('MySubscriptionsPage', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('展示订阅状态、Grant 权威与「订阅不携带能力」', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [subscription()], nextCursor: null }))
    render(<MySubscriptionsPage onNotify={() => {}} />)

    await waitFor(() => expect(screen.getAllByText('sub.demo001').length).toBeGreaterThan(0))
    expect(screen.getByRole('heading', { name: '我的订阅' })).toBeInTheDocument()
    expect(screen.getByText('能力权威：UsageGrant')).toBeInTheDocument()
    expect(screen.getByText('否（能力只看 Grant）')).toBeInTheDocument()
    expect(screen.getAllByText('appl.demo001').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /取消订阅/ })).toBeInTheDocument()
  })

  it('REVOKED 订阅显示撤销证据且不再提供取消命令', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      items: [subscription({
        status: 'REVOKED',
        effectiveStatus: 'REVOKED',
        revokedAt: '2026-11-25T11:00:00.000Z',
        revokeReason: 'GRANT_REVOKED: 岗位调整',
        grant: { grantId: 'agr.demo001', status: 'REVOKED', effectiveStatus: 'REVOKED', requestedByUserId: 'u.manager' },
      })],
      nextCursor: null,
    }))
    render(<MySubscriptionsPage onNotify={() => {}} />)

    await waitFor(() => expect(screen.getAllByText('sub.demo001').length).toBeGreaterThan(0))
    expect(screen.getByText(/已撤销（源 Grant 撤销）/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /取消订阅/ })).toBeNull()
  })
})
