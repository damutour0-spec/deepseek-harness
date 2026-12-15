import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DeliverySessionsPage } from '../DeliverySessionPages'
import PlatformPage from '../PlatformPage'
import App from '@/App'
import {
  formatFailureReason,
  REDACTED_NONCE,
  redactManifestNonce,
  sessionDeliveryEvidence,
  sessionDeliveryProjection,
  sessionFailureReason,
} from '../market-utils'

const RESOURCE = {
  resourceId: 'dshres.t1.node1',
  tenantId: 'tenant-a',
  displayName: '节点一',
  runtimeInstanceId: 'rt.node1',
  registrationStatus: 'ACTIVE',
  attestation: { state: 'VALID' },
}

const LEASE = {
  leaseId: 'lease.1',
  nonce: 'secret-nonce',
  sequence: 1,
  status: 'ISSUED',
  issuedAt: '2026-12-01T00:00:00.000Z',
  expiresAt: '2026-12-01T00:05:00.000Z',
  renewAfter: '2026-12-01T00:02:00.000Z',
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

function summary(overrides: Record<string, unknown> = {}) {
  const sessionId = String(overrides.sessionId ?? 'ses.manifest')
  return {
    sessionId,
    status: 'MANIFEST_READY',
    tenantId: 'tenant-a',
    manifestRef: `/api/v1/market/sessions/${sessionId}/manifest`,
    expiresAt: '2026-12-31T00:00:00.000Z',
    resourceId: RESOURCE.resourceId,
    ...overrides,
  }
}

function manifestResponse(
  sessionOverrides: Record<string, unknown> = {},
  manifestOverrides: Record<string, unknown> = {},
  topOverrides: Record<string, unknown> = {},
) {
  const sessionId = String(sessionOverrides.sessionId ?? 'ses.manifest')
  const status = String(sessionOverrides.status ?? 'MANIFEST_READY')
  return {
    manifest: {
      schemaVersion: 'session-manifest.v2',
      sessionId,
      releaseId: 'rel.chain',
      releaseManifestId: 'relman.chain',
      buildArtifactId: 'bld.chain',
      authorization: { grantId: 'agr.chain' },
      resource: { resourceId: RESOURCE.resourceId },
      ...manifestOverrides,
    },
    session: {
      sessionId,
      tenantId: 'tenant-a',
      status,
      sessionManifestDigest: `sha256:${'a'.repeat(64)}`,
      revocationEpoch: 1,
      manifestStatus: 'SIGNED',
      lease: LEASE,
      grant: { grantId: 'agr.chain', status: 'ACTIVE', expiresAt: '2026-12-31T00:00:00.000Z' },
      resource: { resourceId: RESOURCE.resourceId },
      ...sessionOverrides,
    },
    lease: LEASE,
    serverTime: '2026-12-01T00:00:00.000Z',
    ...topOverrides,
  }
}

type FetchOptions = {
  resources?: unknown
  resourcesStatus?: number
  resourcesError?: { code?: string; message?: string }
  sessions?: Array<Record<string, unknown>>
  sessionsStatus?: number
  sessionsError?: { code?: string; message?: string }
  manifestFor?: (sessionId: string, item: Record<string, unknown> | undefined) => unknown
  manifestStatus?: number
  manifestError?: { code?: string; message?: string }
}

function installFetch(options: FetchOptions = {}) {
  const errorBody = (error?: { code?: string; message?: string }) => ({
    error: { code: error?.code ?? 'ERROR', message: error?.message ?? 'failed' },
  })
  const fetchMock = vi.fn(async (input: string) => {
    const url = String(input)
    if (url.startsWith('/api/v1/market/dsh/resources')) {
      if (options.resourcesStatus && options.resourcesStatus >= 400) return jsonResponse(errorBody(options.resourcesError), options.resourcesStatus)
      return jsonResponse(options.resources ?? { items: [RESOURCE] })
    }
    if (url.startsWith('/api/v1/market/sessions?')) {
      if (options.sessionsStatus && options.sessionsStatus >= 400) return jsonResponse(errorBody(options.sessionsError), options.sessionsStatus)
      return jsonResponse({ items: options.sessions ?? [], nextCursor: null })
    }
    const match = /^\/api\/v1\/market\/sessions\/([^/]+)\/manifest$/.exec(url)
    if (match) {
      if (options.manifestStatus && options.manifestStatus >= 400) return jsonResponse(errorBody(options.manifestError), options.manifestStatus)
      const sessionId = decodeURIComponent(match[1])
      const item = (options.sessions ?? []).find((session) => session.sessionId === sessionId)
      if (options.manifestFor) return jsonResponse(options.manifestFor(sessionId, item))
      return jsonResponse(manifestResponse({ sessionId, status: String(item?.status ?? 'MANIFEST_READY') }))
    }
    return jsonResponse({ items: [] })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function selectResource() {
  await waitFor(() => expect(screen.getByRole('option', { name: /节点一/ })).toBeInTheDocument())
  fireEvent.change(screen.getByLabelText('选择 DSHResource'), { target: { value: RESOURCE.resourceId } })
}

function fieldText(label: string, index = 0): string {
  const nodes = screen.getAllByText(label, { selector: 'span' })
  return nodes[index]?.parentElement?.textContent ?? ''
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('DELIV 交付投影纯函数', () => {
  it('MANIFEST_READY/LOADING 只是待装载；READY/DEGRADED_READY/LOAD_FAILED 分别投影', () => {
    const manifestReady = sessionDeliveryProjection('MANIFEST_READY')
    expect(manifestReady.stage).toBe('ASSIGNED')
    expect(manifestReady.badge).toContain('待装载')
    expect(manifestReady.badge).not.toMatch(/已装载|已加载成功|Ready（READY）/)
    expect(manifestReady.meaning).not.toMatch(/Loaded|已装载/)

    const loading = sessionDeliveryProjection('LOADING')
    expect(loading.stage).toBe('ASSIGNED')
    expect(loading.badge).toContain('待装载')
    expect(loading.badge).not.toMatch(/已装载/)

    const creating = sessionDeliveryProjection('SESSION_CREATING')
    expect(creating.stage).toBe('ASSIGNED')
    expect(creating.badge).toContain('待装载')

    const ready = sessionDeliveryProjection('READY')
    expect(ready.stage).toBe('LOADED')
    expect(ready.badge).toContain('Ready')
    expect(ready.badge).not.toContain('降级')

    const degraded = sessionDeliveryProjection('DEGRADED_READY')
    expect(degraded.stage).toBe('DEGRADED')
    expect(degraded.badge).toContain('降级')

    const failed = sessionDeliveryProjection('LOAD_FAILED')
    expect(failed.stage).toBe('FAILED')
    expect(failed.badge).toContain('失败')
  })

  it('失败原因只读真实返回；缺失时为未记录（原因未知）', () => {
    expect(sessionFailureReason({ failureCode: 'READY_MANIFEST_MISMATCH', failureMessage: 'digest mismatch' })).toEqual({
      code: 'READY_MANIFEST_MISMATCH',
      message: 'digest mismatch',
      recorded: true,
    })
    expect(sessionFailureReason({ loadFailure: { code: 'LOAD_CRASH', message: 'runtime unavailable' } })).toEqual({
      code: 'LOAD_CRASH',
      message: 'runtime unavailable',
      recorded: true,
    })
    expect(sessionFailureReason({ error: 'RUNTIME_UNAVAILABLE' })).toEqual({
      code: 'RUNTIME_UNAVAILABLE',
      message: null,
      recorded: true,
    })
    const missing = sessionFailureReason({ status: 'LOAD_FAILED' })
    expect(missing).toEqual({ code: null, message: null, recorded: false })
    expect(formatFailureReason(missing)).toBe('未记录（原因未知）')
  })

  it('redactManifestNonce 脱敏嵌套 nonce 且不修改原对象', () => {
    const original = {
      lease: { leaseId: 'l1', nonce: 'secret-1' },
      entries: [{ nonce: 'secret-2', ref: 'x' }],
      emptyLease: { nonce: null },
    }
    const redacted = redactManifestNonce(original) as typeof original
    expect(redacted.lease.nonce).toBe(REDACTED_NONCE)
    expect(redacted.entries[0].nonce).toBe(REDACTED_NONCE)
    expect(redacted.entries[0].ref).toBe('x')
    expect(redacted.emptyLease.nonce).toBeNull()
    expect(original.lease.nonce).toBe('secret-1')
    expect(JSON.stringify(redacted)).not.toContain('secret-1')
    expect(JSON.stringify(redacted)).not.toContain('secret-2')
  })

  it('证据引用只读取真实字段，缺失返回 null', () => {
    const evidence = sessionDeliveryEvidence({
      summary: { resourceId: 'r1', assignmentId: 'asgn.1' },
      session: { grant: { grantId: 'agr.1' } },
      manifest: { releaseId: 'rel.1', releaseManifestId: 'relman.1', buildArtifactId: 'bld.1' },
    })
    expect(evidence).toEqual({
      grantId: 'agr.1',
      releaseId: 'rel.1',
      releaseManifestId: 'relman.1',
      buildArtifactId: 'bld.1',
      resourceId: 'r1',
      assignmentId: 'asgn.1',
    })
    expect(sessionDeliveryEvidence({})).toEqual({
      grantId: null,
      releaseId: null,
      releaseManifestId: null,
      buildArtifactId: null,
      resourceId: null,
      assignmentId: null,
    })
  })
})

describe('DeliverySessionsPage 交付投影渲染', () => {
  it('区分待装载 / Ready / 降级 / LOAD_FAILED，不把 MANIFEST_READY 显示为已装载或 Ready', async () => {
    const sessions = [
      summary({ sessionId: 'ses.manifest', status: 'MANIFEST_READY' }),
      summary({ sessionId: 'ses.loading', status: 'LOADING' }),
      summary({ sessionId: 'ses.ready', status: 'READY' }),
      summary({ sessionId: 'ses.degraded', status: 'DEGRADED_READY' }),
      summary({ sessionId: 'ses.failed', status: 'LOAD_FAILED' }),
    ]
    installFetch({
      sessions,
      manifestFor: (sessionId, item) => manifestResponse({ sessionId, status: String(item?.status ?? 'MANIFEST_READY') }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()

    await waitFor(() => expect(screen.getAllByText('待装载 · Manifest 就绪（MANIFEST_READY）').length).toBeGreaterThan(0))
    expect(screen.getByText('待装载 · 装载中（LOADING）')).toBeInTheDocument()
    expect(screen.getAllByText('待装载 · Manifest 就绪（MANIFEST_READY）')[0]).toHaveClass('platform-status--warning')

    // READY 只有真正 READY 的会话才显示；MANIFEST_READY 不能显示为已装载。
    const readyBadges = screen.getAllByText('已装载 · Ready（READY）')
    expect(readyBadges).toHaveLength(1)
    expect(readyBadges[0]).toHaveClass('platform-status--success')
    const listButtons = screen.getAllByRole('button')
    const manifestItem = listButtons.find((button) => button.textContent?.includes('ses.manifest'))
    expect(manifestItem?.textContent).toContain('待装载')
    expect(manifestItem?.textContent).not.toMatch(/已装载|Ready（READY）/)

    const degradedBadges = screen.getAllByText('已装载 · 降级就绪（DEGRADED_READY）')
    expect(degradedBadges).toHaveLength(1)
    expect(degradedBadges[0]).toHaveClass('platform-status--danger')
    const failedBadges = screen.getAllByText('装载失败（LOAD_FAILED）')
    expect(failedBadges).toHaveLength(1)
    expect(failedBadges[0]).toHaveClass('platform-status--danger')

    // 指标分开统计：待装载 2、READY 1、降级 1、失败 1。
    expect(screen.getByText('待装载（未就绪）').closest('div')).toHaveTextContent('2')
    expect(screen.getByText('已装载 Ready').closest('div')).toHaveTextContent('1')
    expect(screen.getByText('降级就绪').closest('div')).toHaveTextContent('1')
    expect(screen.getByText('装载失败').closest('div')).toHaveTextContent('1')

    // 详情投影：MANIFEST_READY 仍为待装载，不写 Ready/已装载。
    await waitFor(() => expect(screen.getByText('交付投影：Assigned / 待装载（Manifest 就绪，尚未装载）')).toBeInTheDocument())
    expect(fieldText('装载结论')).toContain('尚未装载/未确认就绪')

    // 切到 DEGRADED_READY 会话，详情明示降级。
    const degradedItem = listButtons.find((button) => button.textContent?.includes('ses.degraded'))
    fireEvent.click(degradedItem!)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'ses.degraded' })).toBeInTheDocument())
    expect(screen.getByText('交付投影：Loaded / 降级就绪（DEGRADED_READY）')).toBeInTheDocument()
    expect(fieldText('装载结论')).toContain('已装载但降级')
  })
})

describe('DeliverySessionsPage 失败原因', () => {
  it('LOAD_FAILED 有 API 原因时显示 code/message', async () => {
    const sessions = [summary({
      sessionId: 'ses.fail.with',
      status: 'LOAD_FAILED',
      failureCode: 'READY_MANIFEST_MISMATCH',
      failureMessage: 'manifest digest does not match lease',
    })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({
        sessionId,
        status: 'LOAD_FAILED',
        failureCode: 'READY_MANIFEST_MISMATCH',
        failureMessage: 'manifest digest does not match lease',
      }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText('装载失败原因')).toBeInTheDocument())
    expect(fieldText('失败 code')).toContain('READY_MANIFEST_MISMATCH')
    expect(fieldText('失败 message')).toContain('manifest digest does not match lease')
    expect(screen.queryByText(/未记录（原因未知）/)).toBeNull()
    expect(screen.getByText(/状态保持 LOAD_FAILED，不冒充 Ready/)).toBeInTheDocument()
  })

  it('LOAD_FAILED 无原因时显示未记录（原因未知），不编造', async () => {
    const sessions = [summary({ sessionId: 'ses.fail.without', status: 'LOAD_FAILED' })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({ sessionId, status: 'LOAD_FAILED' }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText('装载失败原因')).toBeInTheDocument())
    expect(fieldText('失败 code')).toContain('未记录')
    expect(fieldText('失败 message')).toContain('未记录')
    expect(screen.getAllByText(/未记录（原因未知）/).length).toBeGreaterThan(0)
    expect(fieldText('失败 code')).not.toMatch(/READY_|ERROR_/)
  })
})

describe('DeliverySessionsPage Grant 边界、证据引用与只读', () => {
  it('固定显示 Grant 提示、证据 ID 与只读跳转；不提供写按钮', async () => {
    const onNavigate = vi.fn()
    const sessions = [summary({ sessionId: 'ses.chain', status: 'READY', assignmentId: 'asgn.001' })]
    const fetchMock = installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse(
        {
          sessionId,
          status: 'READY',
          grant: {
            grantId: 'agr.chain',
            status: 'ACTIVE',
            effectiveStatus: 'ACTIVE',
            expiresAt: '2026-12-31T00:00:00.000Z',
          },
        },
        {
          releaseId: 'rel.chain',
          releaseManifestId: 'relman.chain',
          buildArtifactId: 'bld.chain',
          authorization: { grantId: 'agr.chain' },
        },
      ),
    })
    render(<DeliverySessionsPage onNotify={() => {}} onNavigate={onNavigate} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText('交付链证据与只读引用')).toBeInTheDocument())
    expect(screen.getByText('Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。')).toBeInTheDocument()
    expect(fieldText('grantId', 0)).toContain('agr.chain')
    expect(fieldText('grantEffectiveStatus')).toContain('ACTIVE')
    expect(fieldText('grantExpiresAt')).not.toContain('未记录')
    expect(fieldText('grantExpiresAt')).toContain('2026')
    expect(fieldText('assignmentId')).toContain('asgn.001')
    expect(fieldText('resourceId')).toContain(RESOURCE.resourceId)
    expect(fieldText('releaseId')).toContain('rel.chain')
    expect(fieldText('releaseManifestId')).toContain('relman.chain')
    expect(fieldText('buildArtifactId')).toContain('bld.chain')

    fireEvent.click(screen.getByRole('button', { name: '查看 Grant（只读）' }))
    fireEvent.click(screen.getByRole('button', { name: '查看 Release（只读）' }))
    fireEvent.click(screen.getByRole('button', { name: '查看 BuildArtifact（只读）' }))
    fireEvent.click(screen.getByRole('button', { name: '查看 DSHResource（只读）' }))
    fireEvent.click(screen.getByRole('button', { name: '查看 Assignment（只读）' }))
    expect(onNavigate.mock.calls.map((call) => call[0])).toEqual(['grants', 'releases', 'builds', 'dsh-resources', 'assignments'])

    // 只读：没有任何创建/装载/终止等写操作按钮。
    for (const button of screen.getAllByRole('button')) {
      expect(button.textContent ?? '').not.toMatch(/创建|终止|启动|删除|提交|写入|装载会话|重试装载/)
    }
    // 只读：所有请求都是 GET（fetch 未携带写方法）。
    for (const call of fetchMock.mock.calls) {
      const init = (call as unknown[])[1] as RequestInit | undefined
      expect(init?.method ?? 'GET').toBe('GET')
    }
  })

  it('Grant 与 Assignment/证据缺失时显示未记录，不推断', async () => {
    const sessions = [summary({
      sessionId: 'ses.missing',
      status: 'LOAD_FAILED',
      resourceId: '',
      tenantId: 'tenant-a',
    })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse(
        { sessionId, status: 'LOAD_FAILED', grant: null, resource: null },
        { releaseId: '', releaseManifestId: undefined, buildArtifactId: undefined, authorization: {}, resource: {} },
      ),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText('交付链证据与只读引用')).toBeInTheDocument())
    expect(screen.getByText('Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。')).toBeInTheDocument()
    expect(fieldText('grantId', 0)).toContain('未记录')
    expect(fieldText('grantEffectiveStatus')).toContain('未记录')
    expect(fieldText('grantExpiresAt')).toContain('未记录')
    expect(fieldText('assignmentId')).toContain('未记录')
    expect(fieldText('resourceId')).toContain('未记录')
    expect(fieldText('releaseId')).toContain('未记录')
    expect(fieldText('buildArtifactId')).toContain('未记录')
    // 没有 onNavigate 时不渲染跳转按钮，仅显示只读 ID/引用。
    expect(screen.queryByRole('button', { name: /查看 Grant（只读）/ })).toBeNull()
    expect(screen.getByText(/当前未提供页面跳转，仅显示只读 ID\/引用/)).toBeInTheDocument()
  })
})

describe('DeliverySessionsPage 签名 Manifest 脱敏', () => {
  it('渲染 Manifest 前脱敏 lease.nonce，页面输出不含 nonce 值', async () => {
    const manifestNonce = 'manifest-super-secret-nonce-123'
    const sessions = [summary({ sessionId: 'ses.nonce', status: 'READY' })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse(
        { sessionId, status: 'READY' },
        { lease: { leaseId: 'lease.manifest', nonce: manifestNonce } },
      ),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText('签名 Manifest 正文')).toBeInTheDocument())
    const pre = document.querySelector('pre.json-view')
    expect(pre?.textContent).toContain(REDACTED_NONCE)
    expect(pre?.textContent).toContain(`"nonce": "${REDACTED_NONCE}"`)
    expect(pre?.textContent).not.toContain(manifestNonce)
    expect(document.body.textContent ?? '').not.toContain(manifestNonce)
    expect(document.body.textContent ?? '').not.toContain(LEASE.nonce)
  })
})

describe('DeliverySessionsPage 状态', () => {
  it('未选资源时显示空状态，不请求会话列表', async () => {
    const fetchMock = installFetch({ resources: { items: [RESOURCE] } })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await waitFor(() => expect(screen.getByRole('option', { name: /节点一/ })).toBeInTheDocument())
    expect(screen.getByText('先选择 DSHResource')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some((call) => String(call[0]).startsWith('/api/v1/market/sessions?'))).toBe(false)
  })

  it('无可用资源时显示空状态', async () => {
    installFetch({ resources: { items: [] } })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await waitFor(() => expect(screen.getByText('暂无已注册 DSHResource')).toBeInTheDocument())
  })

  it('已选资源但无匹配会话时显示空状态', async () => {
    installFetch({ sessions: [] })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()
    await waitFor(() => expect(screen.getByText('该资源暂无匹配会话')).toBeInTheDocument())
  })

  it('加载中显示 LoadingBlock，随后显示真实数据', async () => {
    let release!: (value: unknown) => void
    const gate = new Promise((resolve) => { release = resolve })
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input)
      if (url.startsWith('/api/v1/market/dsh/resources')) return jsonResponse({ items: [RESOURCE] })
      if (url.startsWith('/api/v1/market/sessions?')) return gate
      if (url.endsWith('/manifest')) return jsonResponse(manifestResponse({ sessionId: 'ses.loading', status: 'MANIFEST_READY' }))
      return jsonResponse({ items: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()
    await waitFor(() => expect(screen.getByText('正在读取该资源的会话…')).toBeInTheDocument())
    await act(async () => {
      release(jsonResponse({ items: [summary({ sessionId: 'ses.loading', status: 'MANIFEST_READY' })], nextCursor: null }))
    })
    await waitFor(() => expect(screen.getAllByText('ses.loading').length).toBeGreaterThan(0))
  })

  it('会话 403 透出 API 错误且不伪造数据', async () => {
    installFetch({
      sessionsStatus: 403,
      sessionsError: { code: 'ACTION_DENIED', message: 'mkt.session.read denied by PDP' },
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()
    await waitFor(() => expect(screen.getByText('真实 API 读取失败')).toBeInTheDocument())
    expect(screen.getByText(/HTTP 403 ACTION_DENIED：mkt\.session\.read denied by PDP/)).toBeInTheDocument()
    expect(screen.getByText(/无权限或 PDP\/PEP 拒绝，不伪造数据/)).toBeInTheDocument()
  })

  it('会话 404 透出 API 错误且不伪造数据', async () => {
    installFetch({
      sessionsStatus: 404,
      sessionsError: { code: 'SESSION_NOT_FOUND', message: 'session not found' },
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()
    await waitFor(() => expect(screen.getByText('真实 API 读取失败')).toBeInTheDocument())
    expect(screen.getByText(/HTTP 404 SESSION_NOT_FOUND：session not found/)).toBeInTheDocument()
  })

  it('资源目录错误透出 API 错误', async () => {
    installFetch({
      resourcesStatus: 403,
      resourcesError: { code: 'ACTION_DENIED', message: 'mkt.dsh-resource.read denied by PDP' },
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await waitFor(() => expect(screen.getByText('真实 API 读取失败')).toBeInTheDocument())
    expect(screen.getByText(/资源目录读取失败：HTTP 403 ACTION_DENIED/)).toBeInTheDocument()
  })
})

describe('交付会话导航接入', () => {
  it('PlatformPage 将 delivery-sessions 渲染为 DeliverySessionsPage', async () => {
    installFetch({ resources: { items: [RESOURCE] }, sessions: [] })
    render(<PlatformPage
      view="delivery-sessions"
      onNavigate={() => {}}
      onNotify={() => {}}
      onRegister={() => {}}
      onAssetsCreated={() => {}}
    />)
    expect(screen.getByRole('heading', { name: '交付会话' })).toBeInTheDocument()
    expect(document.querySelector('[data-view="delivery-sessions"]')).toBeTruthy()
    await waitFor(() => expect(screen.getByRole('option', { name: /节点一/ })).toBeInTheDocument())
  })

  it('运行中心导航同时提供「交付会话」与「会话可观测性」，点击交付会话渲染页面', async () => {
    installFetch({
      resources: { items: [RESOURCE] },
      sessions: [summary({ sessionId: 'ses.nav', status: 'MANIFEST_READY' })],
      manifestFor: (sessionId) => manifestResponse({ sessionId, status: 'MANIFEST_READY' }),
    })
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '运行中心' }))
    expect(screen.getByRole('button', { name: '交付会话' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '会话可观测性' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '交付会话' }))
    expect(await screen.findByRole('heading', { name: '交付会话' })).toBeInTheDocument()
    expect(document.querySelector('.main-stage')?.getAttribute('data-current-view')).toBe('delivery-sessions')
    await waitFor(() => expect(screen.getByRole('option', { name: /节点一/ })).toBeInTheDocument())
  })
})
