import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { FixtureListingPage } from '../FixtureListingPage'
import { FIXTURE_LISTING_PAYLOAD, fixtureSteps, listingAnchor, type FixtureListingView } from '../fixture-listing'
import type { ApprovalDetail } from '../sec-approval-logic'
import { approvalDetail, installFetch, REQUESTER, type StubRoute } from './sec-approval-fixtures'

const notify = vi.fn()

function listingView(overrides: Partial<FixtureListingView> = {}): FixtureListingView {
  return {
    listingId: 'lst_fixture0001',
    tenantId: 'tenant-a',
    status: 'DRAFT',
    currentRevisionNo: 'lrev_001',
    currentRevisionDigest: 'sha256:REVDIGEST0001',
    publisherId: REQUESTER,
    title: FIXTURE_LISTING_PAYLOAD.title,
    edition: FIXTURE_LISTING_PAYLOAD.edition,
    summary: FIXTURE_LISTING_PAYLOAD.summary,
    domain: FIXTURE_LISTING_PAYLOAD.domain,
    createdAt: '2026-12-01T01:00:00.000Z',
    updatedAt: '2026-12-01T01:00:00.000Z',
    currentRevision: { revisionNo: 'lrev_001', revisionDigest: 'sha256:REVDIGEST0001', status: 'DRAFT', approvalId: null, payloadHash: null },
    ...overrides,
  }
}

const submittedListing = () => listingView({
  status: 'IN_REVIEW',
  currentRevision: { revisionNo: 'lrev_001', revisionDigest: 'sha256:REVDIGEST0001', status: 'SUBMITTED', approvalId: 'apr.fixture0001', payloadHash: 'sha256:PAYLOAD0001' },
  currentRevisionNo: 'lrev_001',
})

function listingRoutes(options: {
  create?: { status: number; body: unknown }
  detail?: FixtureListingView
  submit?: { status: number; body: unknown }
  approval?: ApprovalDetail | null
  publish?: { status: number; body: unknown }
} = {}): StubRoute[] {
  const detail = options.detail ?? listingView()
  return [
    {
      method: 'POST',
      test: (url) => url === '/api/v1/market/listings',
      respond: () => options.create ?? { status: 201, body: detail },
    },
    {
      method: 'GET',
      test: (url) => url.startsWith('/api/v1/market/listings/'),
      respond: () => ({ body: detail }),
    },
    {
      method: 'POST',
      test: (url) => /\/revisions\/[^/]+\/submit$/.test(url),
      respond: () => options.submit ?? { status: 202, body: submittedListing() },
    },
    {
      method: 'GET',
      test: (url) => /^\/api\/v1\/approvals\/[^/?]+$/.test(url),
      respond: () => {
        if (options.approval === null) return { status: 404, body: { error: { code: 'APPROVAL_NOT_FOUND', message: 'approval not found' } } }
        return { body: options.approval ?? approvalDetail({ approvalId: 'apr.fixture0001', subjectRef: 'lst_fixture0001' }) }
      },
    },
    {
      method: 'POST',
      test: (url) => url.endsWith('/publish'),
      respond: () => options.publish ?? { status: 200, body: listingView({ status: 'PUBLISHED' }) },
    },
  ]
}

describe('fixtureSteps / listingAnchor（纯逻辑判定）', () => {
  it('未创建时只能创建；提交/审批/发布都等待前置', () => {
    const steps = fixtureSteps({ listing: null, approvalStatus: null })
    expect(steps.map((step) => [step.id, step.enabled])).toEqual([
      ['create', true], ['submit', false], ['approval', false], ['publish', false],
    ])
    expect(steps.find((step) => step.id === 'submit')?.reason).toMatch(/缺少 listingId/)
  })

  it('DRAFT 且 anchor 完整时可提交；审批未通过时禁止发布', () => {
    const steps = fixtureSteps({ listing: listingView(), approvalStatus: null })
    expect(steps.find((step) => step.id === 'submit')?.enabled).toBe(true)
    const publish = steps.find((step) => step.id === 'publish')
    expect(publish?.enabled).toBe(false)
    expect(publish?.reason).toMatch(/需 APPROVED/)
  })

  it('IN_REVIEW + APPROVED 才可发布；PUBLISHED 后标记完成且不再可发布', () => {
    const approved = fixtureSteps({ listing: submittedListing(), approvalStatus: 'APPROVED' })
    expect(approved.find((step) => step.id === 'publish')?.enabled).toBe(true)
    expect(approved.find((step) => step.id === 'approval')?.done).toBe(true)

    const published = fixtureSteps({ listing: listingView({ status: 'PUBLISHED' }), approvalStatus: 'APPROVED' })
    expect(published.find((step) => step.id === 'publish')?.done).toBe(true)
    expect(published.find((step) => step.id === 'publish')?.enabled).toBe(false)
  })

  it('listingAnchor 缺 revisionDigest 时返回 null（禁止 latest / 猜测）', () => {
    expect(listingAnchor(listingView())).toEqual({ listingId: 'lst_fixture0001', revisionNo: 'lrev_001', revisionDigest: 'sha256:REVDIGEST0001' })
    expect(listingAnchor(listingView({ currentRevision: null, currentRevisionDigest: null }))).toBeNull()
  })

  it('夹具常量与验收卡 A1 的固定事实一致（不可被页面改写）', () => {
    expect(FIXTURE_LISTING_PAYLOAD.title).toBe('TEST_FIXTURE_FOUR_EYE_20261201')
    expect(FIXTURE_LISTING_PAYLOAD.domain).toBe('quality')
    expect(FIXTURE_LISTING_PAYLOAD.executionModes).toBe('SESSION')
    expect(FIXTURE_LISTING_PAYLOAD.source.evaluationStatus).toBe('PASSED')
    expect(FIXTURE_LISTING_PAYLOAD.source.frozen).toBe(true)
    expect(FIXTURE_LISTING_PAYLOAD.source.dependenciesClosed).toBe(true)
    expect(FIXTURE_LISTING_PAYLOAD.capabilityManifest.tools[0]).toMatchObject({ toolId: 'tool.qms.search_quality_records', version: '1.0.1', executionMode: 'GATEWAY' })
    expect(FIXTURE_LISTING_PAYLOAD.capabilityManifest.knowledge[0]).toMatchObject({ knowledgeId: 'knowledge.mfg-quality', version: '1.0.0' })
    expect(FIXTURE_LISTING_PAYLOAD.dataScopes).toEqual(['qms.quality.read'])
  })
})

describe('FixtureListingPage：固定夹具事实与四步链', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
  beforeEach(() => { notify.mockReset() })

  it('只展示夹具常量（无编辑入口），创建可用、提交/审批/发布等待前置', async () => {
    installFetch(listingRoutes())
    render(<FixtureListingPage onNotify={notify} onNavigate={() => {}} />)

    expect(screen.getByRole('heading', { name: 'Listing 固定夹具' })).toBeInTheDocument()
    expect(screen.getAllByText('TEST_FIXTURE_FOUR_EYE_20261201').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/tool.qms.search_quality_records@1.0.1/).length).toBeGreaterThan(0)
    expect(screen.getByText(/E0（固定夹具；非生产准入）/)).toBeInTheDocument()
    // 没有作者编辑输入框：只有“按 listingId 恢复”的恢复输入
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.getByRole('button', { name: /创建夹具 Listing/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /提交审核/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /发布 Listing/ })).toBeDisabled()
  })

  it('创建 → 提交：POST 夹具常量，提交带 expectedRevisionDigest，随后出现 approvalId 与四眼进度', async () => {
    const stub = installFetch(listingRoutes())
    render(<FixtureListingPage onNotify={notify} onNavigate={() => {}} />)

    fireEvent.click(screen.getByRole('button', { name: /创建夹具 Listing/ }))
    await waitFor(() => expect(stub.posts().length).toBe(1))
    const createCall = stub.posts()[0]
    expect(createCall.url).toBe('/api/v1/market/listings')
    expect(createCall.body).toEqual(FIXTURE_LISTING_PAYLOAD)

    await waitFor(() => expect(screen.getByRole('button', { name: /提交审核/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /提交审核/ }))
    await waitFor(() => expect(stub.posts().length).toBe(2))
    const submitCall = stub.posts()[1]
    expect(submitCall.url).toBe('/api/v1/market/listings/lst_fixture0001/revisions/lrev_001/submit')
    expect(submitCall.body).toEqual({ expectedRevisionDigest: 'sha256:REVDIGEST0001' })

    // 审批进度只读展示（本页没有投票按钮）；等审批详情真正渲染出 0/2 进度
    await waitFor(() => expect(screen.getAllByText('0/2').length).toBeGreaterThan(0))
    expect(screen.getAllByText(/apr\.fixture0001/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/APPROVAL_SECOND_APPROVER_REQUIRED/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /投 APPROVE/ })).toBeNull()
    expect(screen.getByRole('button', { name: /去 SEC 双票审批页/ })).toBeInTheDocument()
  })

  it('审批 APPROVED 且 IN_REVIEW 时可发布，发布后状态为 PUBLISHED', async () => {
    const stub = installFetch(listingRoutes({
      detail: listingView(),
      submit: { status: 202, body: submittedListing() },
      approval: approvalDetail({ approvalId: 'apr.fixture0001', subjectRef: 'lst_fixture0001', status: 'APPROVED', approvalsReceived: 2, approvalsRemaining: 0, distinctApproverCount: 2 }),
    }))
    render(<FixtureListingPage onNotify={notify} onNavigate={() => {}} />)

    fireEvent.click(screen.getByRole('button', { name: /创建夹具 Listing/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /提交审核/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /提交审核/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /发布 Listing/ })).toBeEnabled())

    fireEvent.click(screen.getByRole('button', { name: /发布 Listing/ }))
    await waitFor(() => expect(stub.posts().some((call) => call.url.endsWith('/publish'))).toBe(true))
    await waitFor(() => expect(screen.getAllByText('PUBLISHED').length).toBeGreaterThan(0))
    expect(screen.getByRole('button', { name: /发布 Listing/ })).toBeDisabled()
  })

  it('按已有 listingId 恢复：不创建即可载入已 APPROVED 的 listing 并发布', async () => {
    const stub = installFetch(listingRoutes({
      detail: submittedListing(),
      approval: approvalDetail({ approvalId: 'apr.fixture0001', subjectRef: 'lst_fixture0001', status: 'APPROVED', approvalsReceived: 2, approvalsRemaining: 0, distinctApproverCount: 2 }),
      publish: { status: 200, body: listingView({ status: 'PUBLISHED' }) },
    }))
    render(<FixtureListingPage onNotify={notify} onNavigate={() => {}} />)

    const input = screen.getByLabelText('已有 listingId')
    fireEvent.change(input, { target: { value: 'lst_fixture0001' } })
    fireEvent.click(screen.getByRole('button', { name: /载入已有 Listing/ }))

    await waitFor(() => expect(stub.gets().filter((call) => call.url === '/api/v1/market/listings/lst_fixture0001').length).toBeGreaterThan(0))
    await waitFor(() => expect(screen.getByRole('button', { name: /发布 Listing/ })).toBeEnabled())
    expect(stub.posts().filter((call) => call.url === '/api/v1/market/listings')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: /发布 Listing/ }))
    await waitFor(() => expect(stub.posts().some((call) => call.url === '/api/v1/market/listings/lst_fixture0001/publish')).toBe(true))
    await waitFor(() => expect(screen.getAllByText('PUBLISHED').length).toBeGreaterThan(0))
  })

  it('审批未通过时发布按钮禁用并给出原因（前端只收窄）', async () => {
    installFetch(listingRoutes({
      detail: listingView(),
      submit: { status: 202, body: submittedListing() },
      approval: approvalDetail({ approvalId: 'apr.fixture0001', status: 'PENDING', approvalsReceived: 1, approvalsRemaining: 1, distinctApproverCount: 1, pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED' }),
    }))
    render(<FixtureListingPage onNotify={notify} onNavigate={() => {}} />)

    fireEvent.click(screen.getByRole('button', { name: /创建夹具 Listing/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /提交审核/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /提交审核/ }))
    await waitFor(() => expect(screen.getByText(/审批状态 PENDING，需 APPROVED 才能发布/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /发布 Listing/ })).toBeDisabled()
  })

  it('窗口关闭时创建返回 403 FEATURE_DISABLED：展示错误码与开窗指引，不伪造成功', async () => {
    installFetch(listingRoutes({
      create: { status: 403, body: { error: { code: 'FEATURE_DISABLED', message: 'market.listing.enabled is off; write APIs are unavailable' } } },
    }))
    render(<FixtureListingPage onNotify={notify} onNavigate={() => {}} />)

    fireEvent.click(screen.getByRole('button', { name: /创建夹具 Listing/ }))
    await waitFor(() => expect(document.querySelector('[data-feedback-code]')?.getAttribute('data-feedback-code')).toBe('FEATURE_DISABLED'))
    expect(screen.getByText(/写入口未开启/)).toBeInTheDocument()
    expect(screen.getByText(/受控窗口开窗/)).toBeInTheDocument()
    // 未创建成功：提交仍不可用
    expect(screen.getByRole('button', { name: /提交审核/ })).toBeDisabled()
    // 没有把夹具字段当成写入成功的证据
    expect(screen.queryByText(/已创建为/)).toBeNull()
  })

  it('提交返回 409 SOURCE_NOT_FROZEN 等业务码时原样展示并保留 listing 状态', async () => {
    installFetch(listingRoutes({
      submit: { status: 409, body: { error: { code: 'LISTING_EVALUATION_STALE', message: 'submit is rejected when the consumed evaluation status is STALE' } } },
    }))
    render(<FixtureListingPage onNotify={notify} onNavigate={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /创建夹具 Listing/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /提交审核/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /提交审核/ }))
    await waitFor(() => expect(document.querySelector('[data-feedback-code]')?.getAttribute('data-feedback-code')).toBe('LISTING_EVALUATION_STALE'))
    expect(screen.getAllByText(/LISTING_EVALUATION_STALE/).length).toBeGreaterThan(0)
  })
})
