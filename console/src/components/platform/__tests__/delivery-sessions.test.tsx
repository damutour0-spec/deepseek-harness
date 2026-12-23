import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

const ATTESTATION_DIGEST = `sha256:${'b'.repeat(64)}`
const MANIFEST_DIGEST = `sha256:${'a'.repeat(64)}`
const LEASE_NONCE = 'secret-nonce'

// 真实 wire shape：governance/src/flt-dsh-resource.ts listItem()
const RESOURCE_ATTESTATION = {
  digest: ATTESTATION_DIGEST,
  state: 'VALID',
  version: 3,
  attestedAt: '2026-12-01T00:00:00.000Z',
  expiresAt: '2026-12-31T00:00:00.000Z',
}

const RESOURCE = {
  resourceId: 'dshres.t1.node1',
  tenantId: 'tenant-a',
  nodeId: 'node.1',
  runtimeInstanceId: 'rt.node1',
  displayName: '节点一',
  fleetTags: ['lab'],
  runtime: { version: '0.9.0' },
  registrationStatus: 'REGISTERED',
  attestation: RESOURCE_ATTESTATION,
  health: 'ONLINE',
  capacity: {
    maxConcurrentRuns: 2,
    slots: 2,
    globalActiveRuns: 0,
    queueDepth: null,
    reservedForSession: 1,
    sessionReserved: 1,
    sessionReservedSource: 'DEFAULT_CONSERVATIVE',
    freeGlobal: 1,
  },
  acceptNewTasks: true,
  lastSeen: '2026-12-01T00:00:00.000Z',
  legacyInstance: false,
  revision: 2,
}

// 真实 wire shape：governance/src/flt-dsh-resource.ts DshResourceSnapshot
const RESOURCE_SNAPSHOT = {
  resourceId: RESOURCE.resourceId,
  tenantId: 'tenant-a',
  status: 'REGISTERED',
  registrationStatus: 'REGISTERED',
  attestationDigest: ATTESTATION_DIGEST,
  attestationExpiresAt: '2026-12-31T00:00:00.000Z',
  attestationState: 'VALID',
  runtimeVersion: '0.9.0',
  nodeKeyId: 'nodekey.1',
  ownerUserId: 'user.1',
}

// 真实 wire shape：governance/src/delivery/session-api.ts session.lease / 顶层 lease
const LEASE = {
  leaseId: 'lease.1',
  nonce: LEASE_NONCE,
  sequence: 1,
  status: 'ISSUED',
  issuedAt: '2026-12-01T00:00:00.000Z',
  expiresAt: '2026-12-01T00:05:00.000Z',
  renewAfter: '2026-12-01T00:02:00.000Z',
  leaseGeneration: 1,
  lastRenewedAt: null,
  renewalGraceUntil: null,
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

// 真实 wire shape：session-api.ts manifestSummary() + resourceId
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

// 真实 wire shape：governance/src/delivery/session-manifest.ts 签名 SessionManifest 正文
// 不含 assignmentId / buildArtifactId / artifactId / 失败原因字段。
function manifestBody(sessionId: string, overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 'session-manifest.v2',
    sessionManifestId: 'sesman.chain',
    sessionId,
    tenantId: 'tenant-a',
    principal: { userId: 'user.1', orgPositionIds: ['pos.1'], subjectType: 'ORG_POSITION' },
    resource: {
      resourceId: RESOURCE.resourceId,
      attestationDigest: ATTESTATION_DIGEST,
      runtimeVersion: '0.9.0',
    },
    roleId: 'role.chain',
    roleRevision: 1,
    releaseId: 'rel.chain',
    releaseManifestId: 'relman.chain',
    releaseManifestDigest: `sha256:${'c'.repeat(64)}`,
    resolvedVersion: {
      releaseId: 'rel.chain',
      revision: 1,
      digest: `sha256:${'c'.repeat(64)}`,
      reason: 'GRANT_PINNED',
    },
    entries: [],
    authorization: {
      grantId: 'agr.chain',
      grantDigest: `sha256:${'d'.repeat(64)}`,
      allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
      policyVersion: 'p11',
      toolExecutionModes: {},
      dataFlowPolicy: { mode: 'DENY_BY_DEFAULT', rulesRef: null },
      offlinePolicy: {},
    },
    runtimeConfig: {},
    modelProfile: null,
    memoryRefs: [],
    kbRefs: [],
    lease: {
      leaseId: LEASE.leaseId,
      issuedAt: LEASE.issuedAt,
      expiresAt: LEASE.expiresAt,
      renewAfter: LEASE.renewAfter,
      nonce: LEASE.nonce,
      audience: RESOURCE.resourceId,
      sequence: LEASE.sequence,
    },
    revocationEpoch: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    signingKeyId: 'key.1',
    contentDigest: `sha256:${'e'.repeat(64)}`,
    signature: 'sig',
    ...overrides,
  }
}

// 真实 wire shape：governance/src/delivery/session-api.ts E-02 manifest 响应
// { manifest, session:{..., grant:null|{grantId,status,expiresAt}, resource:null|DshResourceSnapshot}, lease, serverTime }
// 没有顶层 digest/status，没有 assignmentId/buildArtifactId/失败原因字段。
function manifestResponse(
  sessionOverrides: Record<string, unknown> = {},
  manifestOverrides: Record<string, unknown> = {},
  topOverrides: Record<string, unknown> = {},
) {
  const sessionId = String(sessionOverrides.sessionId ?? 'ses.manifest')
  const status = String(sessionOverrides.status ?? 'MANIFEST_READY')
  return {
    manifest: manifestBody(sessionId, manifestOverrides),
    session: {
      sessionId,
      tenantId: 'tenant-a',
      status,
      sessionManifestDigest: MANIFEST_DIGEST,
      revocationEpoch: 1,
      manifestStatus: 'SIGNED',
      lease: LEASE,
      grant: { grantId: 'agr.chain', status: 'ACTIVE', expiresAt: '2026-12-31T00:00:00.000Z' },
      resource: RESOURCE_SNAPSHOT,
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

  it('失败原因只读传入字段（纯函数候选提取）；真实 UI-A DTO 缺字段时 recorded=false', () => {
    // 纯函数保留对其他/未来 DTO 字段的提取；页面级真实 wire shape 断言见下方测试。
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
    expect(formatFailureReason({ code: 'READY_MANIFEST_MISMATCH', message: 'digest mismatch', recorded: true }))
      .toBe('READY_MANIFEST_MISMATCH：digest mismatch')

    const realSummary = summary({ sessionId: 'ses.fail.real', status: 'LOAD_FAILED' })
    const realManifest = manifestResponse({ sessionId: 'ses.fail.real', status: 'LOAD_FAILED' })
    const missing = sessionFailureReason(realManifest.session, realSummary, realManifest.manifest, realManifest)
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

  it('证据引用按真实 wire shape 提取；DTO 不返回的 assignmentId/buildArtifactId 为 null', () => {
    const realManifest = manifestResponse({ sessionId: 'ses.chain', status: 'READY' })
    const evidence = sessionDeliveryEvidence({
      summary: summary({ sessionId: 'ses.chain', status: 'READY' }),
      session: realManifest.session,
      manifest: realManifest.manifest,
    })
    expect(evidence).toEqual({
      grantId: 'agr.chain',
      releaseId: 'rel.chain',
      releaseManifestId: 'relman.chain',
      buildArtifactId: null,
      resourceId: RESOURCE.resourceId,
      assignmentId: null,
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
  it('LOAD_FAILED 真实 DTO 未返回失败字段时列表与详情均显示未记录（原因未知），不编造', async () => {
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
    const listButton = screen.getAllByRole('button').find((button) => button.textContent?.includes('ses.fail.without'))
    expect(listButton?.textContent).toContain('失败原因：未记录（原因未知）')
  })
})

describe('DeliverySessionsPage Grant 边界、证据引用与只读', () => {
  it('固定显示 Grant 提示、真实证据 ID 与只读跳转；DTO 缺失字段不渲染跳转按钮；不提供写按钮', async () => {
    const onNavigate = vi.fn()
    const sessions = [summary({ sessionId: 'ses.chain', status: 'READY' })]
    const fetchMock = installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({ sessionId, status: 'READY' }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} onNavigate={onNavigate} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText('交付链证据与只读引用')).toBeInTheDocument())
    expect(screen.getByText('Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。')).toBeInTheDocument()
    expect(fieldText('grantId', 0)).toContain('agr.chain')
    expect(fieldText('grantEffectiveStatus')).toContain('ACTIVE')
    expect(fieldText('grantExpiresAt')).not.toContain('未记录')
    expect(fieldText('grantExpiresAt')).toContain('2026')
    expect(fieldText('assignmentId')).toContain('未记录')
    expect(fieldText('resourceId')).toContain(RESOURCE.resourceId)
    expect(fieldText('releaseId')).toContain('rel.chain')
    expect(fieldText('releaseManifestId')).toContain('relman.chain')
    expect(fieldText('buildArtifactId')).toContain('未记录')

    // 真实 DTO 不返回 assignmentId/buildArtifactId：对应跳转按钮不得渲染，也不得编造证据 ID。
    expect(screen.queryByRole('button', { name: '查看 BuildArtifact（只读）' })).toBeNull()
    expect(screen.queryByRole('button', { name: '查看 Assignment（只读）' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看 Grant（只读）' }))
    fireEvent.click(screen.getByRole('button', { name: '查看 Release（只读）' }))
    fireEvent.click(screen.getByRole('button', { name: '查看 DSHResource（只读）' }))
    expect(onNavigate.mock.calls.map((call) => call[0])).toEqual(['grants', 'releases', 'dsh-resources'])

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

  it('Grant 与证据缺失时显示未记录，不推断；全部证据为空时不渲染跳转按钮', async () => {
    const onNavigate = vi.fn()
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
        { releaseId: '', resolvedVersion: {}, releaseManifestId: undefined, authorization: {}, resource: {} },
      ),
    })
    render(<DeliverySessionsPage onNotify={() => {}} onNavigate={onNavigate} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText('交付链证据与只读引用')).toBeInTheDocument())
    expect(screen.getByText('Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。')).toBeInTheDocument()
    expect(fieldText('grantId', 0)).toContain('未记录')
    expect(fieldText('grantEffectiveStatus')).toContain('未记录')
    expect(fieldText('grantExpiresAt')).toContain('未记录')
    expect(fieldText('assignmentId')).toContain('未记录')
    expect(fieldText('resourceId')).toContain('未记录')
    expect(fieldText('releaseId')).toContain('未记录')
    expect(fieldText('releaseManifestId')).toContain('未记录')
    expect(fieldText('buildArtifactId')).toContain('未记录')
    expect(screen.queryByRole('button', { name: /查看 .*（只读）/ })).toBeNull()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('未提供 onNavigate 时仅显示只读引用，不渲染跳转按钮', async () => {
    const sessions = [summary({ sessionId: 'ses.no.nav', status: 'READY' })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({ sessionId, status: 'READY' }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText('交付链证据与只读引用')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /查看 .*（只读）/ })).toBeNull()
    expect(screen.getByText(/当前未提供页面跳转，仅显示只读 ID\/引用/)).toBeInTheDocument()
  })
})

describe('DeliverySessionsPage Attestation 字段消费', () => {
  it('展示资源目录与 session.resource 已有的 attestation 字段（状态/有效期/摘要）', async () => {
    const sessions = [summary({ sessionId: 'ses.attest', status: 'READY' })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({ sessionId, status: 'READY' }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText(/资源目录 Attestation/)).toBeInTheDocument())
    expect(fieldText('registry.registrationStatus')).toContain('REGISTERED')
    expect(fieldText('registry.attestation.state')).toContain('VALID')
    expect(fieldText('registry.attestation.expiresAt')).toContain('2026')
    expect(fieldText('registry.attestation.attestedAt')).toContain('2026')
    expect(fieldText('registry.attestation.digest')).toContain(ATTESTATION_DIGEST.slice(0, 40))

    await waitFor(() => expect(screen.getByText('会话资源与 Attestation 快照')).toBeInTheDocument())
    expect(fieldText('session.resource.resourceId')).toContain(RESOURCE.resourceId)
    expect(fieldText('session.resource.tenantId')).toContain('tenant-a')
    expect(fieldText('session.resource.status')).toContain('REGISTERED')
    expect(fieldText('session.resource.registrationStatus')).toContain('REGISTERED')
    expect(fieldText('session.resource.attestationState')).toContain('VALID')
    expect(fieldText('session.resource.attestationExpiresAt')).toContain('2026')
    expect(fieldText('session.resource.attestationDigest')).toContain(ATTESTATION_DIGEST.slice(0, 40))
    expect(fieldText('session.resource.runtimeVersion')).toContain('0.9.0')
    expect(fieldText('session.resource.nodeKeyId')).toContain('nodekey.1')
    expect(fieldText('session.resource.ownerUserId')).toContain('user.1')
  })

  it('attestation 字段缺失或 session.resource 为 null 时显示未记录，不从资源目录推断', async () => {
    const resourceMissingFields = {
      ...RESOURCE,
      registrationStatus: 'PENDING',
      attestation: {
        digest: null,
        state: 'MISSING',
        version: 0,
        attestedAt: null,
        expiresAt: null,
      },
    }
    const sessions = [summary({ sessionId: 'ses.attest.missing', status: 'LOAD_FAILED' })]
    installFetch({
      resources: { items: [resourceMissingFields] },
      sessions,
      manifestFor: (sessionId) => manifestResponse({ sessionId, status: 'LOAD_FAILED', resource: null }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()

    await waitFor(() => expect(screen.getByText(/资源目录 Attestation/)).toBeInTheDocument())
    expect(fieldText('registry.registrationStatus')).toContain('PENDING')
    expect(fieldText('registry.attestation.state')).toContain('MISSING')
    expect(fieldText('registry.attestation.expiresAt')).toContain('未记录')
    expect(fieldText('registry.attestation.attestedAt')).toContain('未记录')
    expect(fieldText('registry.attestation.digest')).toContain('未记录')

    await waitFor(() => expect(screen.getByText('会话资源与 Attestation 快照')).toBeInTheDocument())
    for (const label of [
      'session.resource.resourceId',
      'session.resource.tenantId',
      'session.resource.status',
      'session.resource.registrationStatus',
      'session.resource.attestationState',
      'session.resource.attestationExpiresAt',
      'session.resource.attestationDigest',
      'session.resource.runtimeVersion',
      'session.resource.nodeKeyId',
      'session.resource.ownerUserId',
    ]) {
      expect(fieldText(label)).toContain('未记录')
    }
    expect(fieldText('session.resource.attestationState')).not.toContain('VALID')
    expect(fieldText('session.resource.attestationState')).not.toContain('MISSING')
  })

  it('展示 session.resource.attestation item-153 健康字段（五值/null），valid 以服务端为准', async () => {
    const expiresAt = '2026-12-31T00:00:00.000Z'
    const cases = [
      ['VALID', '有效', 'success', true],
      ['EXPIRING', '即将过期（仍有效）', 'warning', true],
      ['EXPIRED', '已过期', 'danger', false],
      ['UNKNOWN', '未知（不显示有效）', 'warning', false],
      ['REVOKED', '已吊销/安全失效', 'danger', false],
    ] as const
    for (const [state, label, tone, valid] of cases) {
      cleanup()
      vi.unstubAllGlobals()
      const sessions = [summary({ sessionId: `ses.attest.${state}`, status: 'READY' })]
      installFetch({
        sessions,
        manifestFor: (sessionId) => manifestResponse(
          {
            sessionId,
            status: 'READY',
            resource: {
              ...RESOURCE_SNAPSHOT,
              attestation: { state, expiresAt, valid },
            },
          },
        ),
      })
      render(<DeliverySessionsPage onNotify={() => {}} />)
      await selectResource()
      await waitFor(() => expect(screen.getByText('会话资源与 Attestation 快照')).toBeInTheDocument())
      expect(fieldText('session.resource.attestation.state')).toContain(label)
      expect(fieldText('session.resource.attestation.state')).toContain(state)
      expect(fieldText('session.resource.attestation.expiresAt')).toContain(expiresAt)
      expect(fieldText('session.resource.attestation.valid')).toContain(String(valid))
      expect(fieldText('session.resource.attestationDigest')).toContain(ATTESTATION_DIGEST.slice(0, 40))
      expect(fieldText('session.resource.registrationStatus')).toContain('REGISTERED')
      expect(fieldText('session.resource.attestationState')).toContain('VALID')
      const labelNode = screen.getAllByText('session.resource.attestation.state', { selector: 'span' })[0]
      const badge = labelNode?.parentElement?.querySelector('.attestation-health') as HTMLElement | null
      expect(badge).toHaveAttribute('data-attestation-state', state)
      expect(badge).toHaveAttribute('data-attestation-tone', tone)
    }

    cleanup()
    vi.unstubAllGlobals()
    const sessions = [summary({ sessionId: 'ses.attest.null', status: 'READY' })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({
        sessionId,
        status: 'READY',
        resource: {
          ...RESOURCE_SNAPSHOT,
          attestation: { state: null, expiresAt: null, valid: false },
        },
      }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()
    await waitFor(() => expect(screen.getByText('会话资源与 Attestation 快照')).toBeInTheDocument())
    expect(fieldText('session.resource.attestation.state')).toContain('未记录')
    expect(fieldText('session.resource.attestation.expiresAt')).toContain('未记录')
    expect(fieldText('session.resource.attestation.valid')).toContain('false')
    const nullLabel = screen.getAllByText('session.resource.attestation.state', { selector: 'span' })[0]
    const nullBadge = nullLabel?.parentElement?.querySelector('.attestation-health') as HTMLElement | null
    expect(nullBadge).toHaveAttribute('data-attestation-state', 'null')
    expect(nullBadge).toHaveAttribute('data-attestation-tone', 'neutral')
  })

  it('digest 非空但 attestation.state=EXPIRED 时不显示有效/绿色', async () => {
    const sessions = [summary({ sessionId: 'ses.attest.expired.digest', status: 'READY' })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({
        sessionId,
        status: 'READY',
        resource: {
          ...RESOURCE_SNAPSHOT,
          attestationDigest: ATTESTATION_DIGEST,
          attestation: { state: 'EXPIRED', expiresAt: '2026-12-01T00:00:00.000Z', valid: false },
        },
      }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()
    await waitFor(() => expect(screen.getByText('会话资源与 Attestation 快照')).toBeInTheDocument())
    expect(fieldText('session.resource.attestation.state')).toContain('已过期')
    expect(fieldText('session.resource.attestation.valid')).toContain('false')
    expect(fieldText('session.resource.attestationDigest')).toContain(ATTESTATION_DIGEST.slice(0, 40))
    const labelNode = screen.getAllByText('session.resource.attestation.state', { selector: 'span' })[0]
    const badge = labelNode?.parentElement?.querySelector('.attestation-health') as HTMLElement | null
    expect(badge).toHaveAttribute('data-attestation-state', 'EXPIRED')
    expect(badge).toHaveAttribute('data-attestation-tone', 'danger')
    expect(badge?.querySelector('.platform-status--success')).toBeNull()
    expect(badge).not.toHaveTextContent('有效')
  })

  it('旧响应无嵌套 attestation 时回退既有扁平展示，新字段按未记录不推断', async () => {
    const sessions = [summary({ sessionId: 'ses.attest.legacy', status: 'READY' })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({ sessionId, status: 'READY' }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()
    await waitFor(() => expect(screen.getByText('会话资源与 Attestation 快照')).toBeInTheDocument())
    expect(fieldText('session.resource.attestation.state')).toContain('未记录')
    expect(fieldText('session.resource.attestation.expiresAt')).toContain('未记录')
    expect(fieldText('session.resource.attestation.valid')).toContain('未记录')
    const labelNode = screen.getAllByText('session.resource.attestation.state', { selector: 'span' })[0]
    const badge = labelNode?.parentElement?.querySelector('.attestation-health') as HTMLElement | null
    expect(badge).toHaveAttribute('data-attestation-state', 'null')
    expect(badge).toHaveAttribute('data-attestation-tone', 'neutral')
    // 既有扁平字段/摘要保留，向后兼容
    expect(fieldText('session.resource.attestationState')).toContain('VALID')
    expect(fieldText('session.resource.attestationExpiresAt')).toContain('2026')
    expect(fieldText('session.resource.attestationDigest')).toContain(ATTESTATION_DIGEST.slice(0, 40))
  })

  it('registrationStatus=SUSPENDED 单独展示，不映射为 REVOKED', async () => {
    const sessions = [summary({ sessionId: 'ses.attest.suspended', status: 'READY' })]
    installFetch({
      sessions,
      manifestFor: (sessionId) => manifestResponse({
        sessionId,
        status: 'READY',
        resource: {
          ...RESOURCE_SNAPSHOT,
          registrationStatus: 'SUSPENDED',
          attestation: { state: 'VALID', expiresAt: '2026-12-31T00:00:00.000Z', valid: true },
        },
      }),
    })
    render(<DeliverySessionsPage onNotify={() => {}} />)
    await selectResource()
    await waitFor(() => expect(screen.getByText('会话资源与 Attestation 快照')).toBeInTheDocument())
    expect(fieldText('session.resource.registrationStatus')).toContain('SUSPENDED')
    expect(fieldText('session.resource.attestation.state')).toContain('有效')
    expect(fieldText('session.resource.attestation.state')).not.toContain('已吊销')
    const labelNode = screen.getAllByText('session.resource.attestation.state', { selector: 'span' })[0]
    const badge = labelNode?.parentElement?.querySelector('.attestation-health') as HTMLElement | null
    expect(badge).toHaveAttribute('data-attestation-state', 'VALID')
    expect(badge).not.toHaveTextContent('已吊销')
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
        { lease: { ...LEASE, leaseId: 'lease.manifest', nonce: manifestNonce } },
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
    expect(document.body.textContent ?? '').not.toContain(LEASE_NONCE)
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
