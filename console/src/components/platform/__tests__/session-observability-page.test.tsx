import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SessionObservabilityPage } from '../SessionObservabilityPage'
import { deliveryProjection, failureReasonText, resourceAvailabilityGaps } from '@/types/sessionObservability'
import type {
  SessionDetail,
  SessionListItem,
  SessionLoadFailure,
  SessionLoadItem,
  SessionManifest,
  SessionNode,
  SessionSkillLoad,
} from '@/types/sessionObservability'

const notify = vi.fn()

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

type Route = { status: number; body: unknown } | 'hang'

function install(routes: { me?: unknown; tenants?: unknown; list?: Route; detail?: Route } = {}) {
  const calls: Array<{ url: string; method: string }> = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = (init?.method ?? 'GET').toUpperCase()
    calls.push({ url, method })
    if (url.startsWith('/auth/me')) return jsonResponse(200, routes.me ?? { userId: 'user.1', defaultTenantId: 'tenant-a', tenantIds: ['tenant-a'] })
    if (url.startsWith('/auth/tenants')) {
      return jsonResponse(200, routes.tenants ?? { items: [{ tenantId: 'tenant-a', name: 'Tenant A', isDefault: true }] })
    }
    if (url.includes('/sessions/')) {
      if (routes.detail === 'hang') return new Promise(() => undefined)
      const detail = routes.detail ?? { status: 200, body: {} }
      return jsonResponse(detail.status, detail.body)
    }
    if (url.includes('/sessions')) {
      if (routes.list === 'hang') return new Promise(() => undefined)
      const list = routes.list ?? { status: 200, body: { items: [], nextCursor: null } }
      return jsonResponse(list.status, list.body)
    }
    return jsonResponse(404, { error: { code: 'NOT_STUBBED', message: url } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls }
}

function listItem(overrides: Partial<SessionListItem> = {}): SessionListItem {
  return {
    sessionId: 'ses.list.1',
    tenantId: 'tenant-a',
    status: 'READY',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    role: { roleId: 'role.q', roleName: '质量岗', versionLabel: '1' },
    release: { releaseId: 'rel.1', contentDigest: 'sha256:rel', status: 'ACTIVE' },
    node: { resourceId: 'res.1', nodeId: 'node-01', runtimeInstanceId: 'rt.1' },
    taskCount: 1,
    lease: { leaseId: 'lease.1', status: 'ACTIVE', expiresAt: null },
    missing: [],
    ...overrides,
  }
}

function skillLoad(overrides: Partial<SessionSkillLoad> = {}): SessionSkillLoad {
  return {
    status: null,
    errorCode: null,
    receivedAt: null,
    loaded: [],
    degraded: [],
    failures: [],
    missingReason: 'READY_EVIDENCE_NOT_RECORDED',
    ...overrides,
  }
}

function loadedItem(overrides: Partial<SessionLoadItem> = {}): SessionLoadItem {
  return {
    type: 'SKILL',
    ref: 'skill.quality',
    version: '1.0.0',
    status: 'LOADED',
    materialized: true,
    contentDigest: 'sha256:loaded',
    localPathNote: null,
    ...overrides,
  }
}

function failure(overrides: Partial<SessionLoadFailure> = {}): SessionLoadFailure {
  return { type: 'SKILL', ref: 'skill.quality', version: '1.0.0', status: 'FAILED', code: null, message: null, ...overrides }
}

function manifest(): SessionManifest {
  return {
    sessionManifestId: 'sm.1',
    digest: 'sha256:manifest',
    schemaVersion: 'v1',
    status: 'ACTIVE',
    signingKeyId: 'key.1',
    issuedAt: '2026-12-01T00:00:00.000Z',
    manifest: { roleId: 'role.q' },
  }
}

function node(overrides: Partial<SessionNode> = {}): SessionNode {
  return {
    resourceId: 'res.1',
    nodeId: 'node-01',
    runtimeInstanceId: 'rt.1',
    registrationStatus: 'REGISTERED',
    attestationDigest: 'sha256:attest',
    runtime: null,
    assignment: {
      assignmentId: 'asg.1',
      state: 'assigned',
      desiredReleaseId: 'rel.1',
      observedArtifactId: null,
      observedDigest: null,
      acceptNewTasks: false,
      lastHeartbeat: null,
    },
    ...overrides,
  }
}

function detail(overrides: Partial<SessionDetail> = {}): SessionDetail {
  return {
    sessionId: 'ses.detail.1',
    tenantId: 'tenant-a',
    status: 'READY',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:01:00.000Z',
    role: null,
    release: null,
    assets: null,
    manifest: null,
    authorization: null,
    node: null,
    skillLoad: skillLoad(),
    runtimeSession: { taskRunId: null, runtimeSessionRef: null, status: null, startedAt: null, endedAt: null, missingReason: 'RUNTIME_SESSION_NOT_RECORDED' },
    tasks: [],
    lifecycle: [],
    traceability: {
      taskRunId: null,
      sessionId: 'ses.detail.1',
      releaseManifestId: null,
      releaseManifestDigest: null,
      sessionManifestId: null,
      manifestDigest: null,
      releaseId: null,
      releaseContentDigest: null,
      artifactId: null,
      artifactDigest: null,
      roleId: null,
      rolePackageId: null,
      rolePackageDigest: null,
      assetVersionIds: [],
      assetIds: [],
    },
    missing: [{ field: 'skillLoad', reason: 'READY_EVIDENCE_NOT_RECORDED' }],
    ...overrides,
  }
}

function renderPage() {
  return render(<SessionObservabilityPage onNotify={notify} />)
}

function metricValue(label: string): string {
  const labelNode = screen.getAllByText(label).find((node) => node.parentElement?.querySelector('strong'))
  return labelNode?.parentElement?.querySelector('strong')?.textContent ?? ''
}

function fieldText(label: string, index = 0): string {
  const nodes = screen.getAllByText(label, { selector: 'span' })
  return nodes[index]?.parentElement?.textContent ?? ''
}

function attestationBadge(): HTMLElement | null {
  return document.querySelector('.attestation-health') as HTMLElement | null
}

async function openDetail(session: SessionDetail) {
  cleanup()
  install({
    list: { status: 200, body: { items: [listItem({ sessionId: session.sessionId, status: session.status })], nextCursor: null } },
    detail: { status: 200, body: session },
  })
  renderPage()
  fireEvent.click(await screen.findByText(session.sessionId))
  return screen.findByTestId('delivery-projection')
}

function assertReadOnly() {
  const labels = screen.getAllByRole('button').map((button) => button.textContent ?? '').join('\n')
  expect(labels).not.toMatch(/创建|装载|终止|重装/)
  expect(document.body.textContent ?? '').not.toMatch(/nonce/i)
}

beforeEach(() => {
  notify.mockReset()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('deliveryProjection', () => {
  it('treats loaded entries as Ready and assignment or manifest alone as unrecorded', () => {
    const ready = deliveryProjection({
      sessionStatus: 'READY',
      skillLoad: skillLoad({ status: 'READY', missingReason: null, loaded: [loadedItem()] }),
      hasManifest: true,
      hasAssignment: true,
    })
    expect(ready.kind).toBe('loaded')
    expect(ready.tone).toBe('success')
    expect(ready.supportedByLoadReport).toBe(true)

    const assignedOnly = deliveryProjection({
      sessionStatus: 'READY',
      skillLoad: skillLoad(),
      hasManifest: true,
      hasAssignment: true,
    })
    expect(assignedOnly.kind).toBe('unrecorded')
    expect(assignedOnly.tone).not.toBe('success')
    expect(assignedOnly.supportedByLoadReport).toBe(false)
    expect(assignedOnly.label).toBe('未记录')
    expect(assignedOnly.note).toMatch(/Assignment/)
    expect(assignedOnly.note).toMatch(/SessionManifest/)
    expect(assignedOnly.note).toMatch(/不显示绿色 Ready/)
  })

  it('labels degraded, load failed, unknown, and drift without a green Ready', () => {
    const degraded = deliveryProjection({
      sessionStatus: 'DEGRADED_READY',
      skillLoad: skillLoad({ status: 'DEGRADED_READY', missingReason: null, degraded: [failure({ status: 'DEGRADED', code: 'SKILL_PARTIAL', message: '部分装载' })] }),
    })
    expect(degraded.label).toMatch(/降级/)
    expect(degraded.tone).not.toBe('success')

    const failed = deliveryProjection({
      sessionStatus: 'LOAD_FAILED',
      skillLoad: skillLoad({ status: 'LOAD_FAILED', missingReason: null, failures: [failure({ code: 'DIGEST_MISMATCH', message: 'digest mismatch' })] }),
    })
    expect(failed.label).toMatch(/LOAD_FAILED/)
    expect(failed.tone).toBe('danger')

    const unknown = deliveryProjection({ sessionStatus: 'UNKNOWN', skillLoad: skillLoad({ status: 'UNKNOWN', missingReason: null, failures: [failure({ code: 'UNKNOWN', message: '未知原因' })] }) })
    expect(unknown.label).toMatch(/UNKNOWN/)
    expect(unknown.label).toMatch(/未知/)

    const drift = deliveryProjection({ sessionStatus: 'DRIFT', skillLoad: skillLoad({ status: 'DRIFT', missingReason: null, failures: [failure({ code: 'DRIFT', message: '版本漂移' })] }) })
    expect(drift.label).toMatch(/DRIFT/)
    expect(drift.label).toMatch(/漂移/)
    expect(drift.tone).not.toBe('success')
  })

  it('keeps MANIFEST_READY and LOADING as assigned, not loaded', () => {
    expect(deliveryProjection({ sessionStatus: 'MANIFEST_READY' }).kind).toBe('assigned')
    expect(deliveryProjection({ sessionStatus: 'LOADING' }).label).toBe('待装载')
    expect(deliveryProjection({ sessionStatus: 'READY' }).supportedByLoadReport).toBe(false)
  })

  it('shows 未记录 when a failure has neither code nor message', () => {
    expect(failureReasonText(failure())).toBe('未记录')
    expect(failureReasonText(failure({ code: 'DIGEST_MISMATCH', message: 'digest mismatch' }))).toBe('DIGEST_MISMATCH · digest mismatch')
  })

  it('explains a missing node, resource, registration, or attestation without inventing a Ready', () => {
    expect(resourceAvailabilityGaps(null, [])[0]?.code).toBe('NODE_BINDING_NOT_RECORDED')
    const gaps = resourceAvailabilityGaps(node({
      resourceId: '',
      nodeId: null,
      registrationStatus: 'PENDING',
      attestationDigest: null,
    }))
    expect(gaps.map((gap) => gap.code)).toEqual([
      'RESOURCE_ID_MISSING',
      'NODE_ID_MISSING',
      'NODE_NOT_REGISTERED',
      'ATTESTATION_NOT_RECORDED',
    ])
  })

  it('maps node.attestation health states to gaps without inferring from digest', () => {
    const expired = resourceAvailabilityGaps(node({
      attestationDigest: 'sha256:non-empty-digest',
      attestation: { state: 'EXPIRED', expiresAt: '2026-12-01T00:00:00.000Z', valid: false },
    }))
    expect(expired.map((gap) => gap.code)).toContain('ATTESTATION_EXPIRED')

    const revoked = resourceAvailabilityGaps(node({
      attestationDigest: 'sha256:non-empty-digest',
      attestation: { state: 'REVOKED', expiresAt: null, valid: false },
    }))
    expect(revoked.map((gap) => gap.code)).toContain('ATTESTATION_REVOKED')

    const unknown = resourceAvailabilityGaps(node({
      attestationDigest: 'sha256:non-empty-digest',
      attestation: { state: 'UNKNOWN', expiresAt: null, valid: false },
    }))
    expect(unknown.map((gap) => gap.code)).toContain('ATTESTATION_UNKNOWN')

    const nullState = resourceAvailabilityGaps(node({
      attestationDigest: 'sha256:non-empty-digest',
      attestation: { state: null, expiresAt: null, valid: false },
    }))
    expect(nullState.map((gap) => gap.code)).toContain('ATTESTATION_NOT_RECORDED')

    const missingReason = resourceAvailabilityGaps(
      node({ attestation: { state: 'VALID', expiresAt: '2026-12-31T00:00:00.000Z', valid: true } }),
      [{ field: 'node.attestation', reason: 'ATTESTATION_NOT_RECORDED' }],
    )
    expect(missingReason.map((gap) => gap.code)).toContain('ATTESTATION_NOT_RECORDED')
  })
})

describe('SessionObservabilityPage list', () => {
  it('does not count session.status=READY as Loaded/Ready and does not paint it green', async () => {
    install({
      list: {
        status: 200,
        body: {
          items: [
            listItem({ sessionId: 'ses.ready', status: 'READY' }),
            listItem({ sessionId: 'ses.manifest', status: 'MANIFEST_READY' }),
            listItem({ sessionId: 'ses.failed', status: 'LOAD_FAILED' }),
          ],
          nextCursor: null,
        },
      },
    })
    renderPage()
    expect(await screen.findByText('ses.ready')).toBeInTheDocument()

    const readyMetric = screen.getByText('Loaded/Ready').parentElement
    expect(readyMetric?.querySelector('strong')).toHaveTextContent('未记录')
    expect(readyMetric).toHaveTextContent('不含 loadReport')
    expect(metricValue('待装载')).toBe('1')
    expect(metricValue('加载失败')).toBe('1')

    const readyRow = screen.getByText('ses.ready').closest('tr')
    expect(readyRow?.querySelector('[data-projection="unrecorded"]')).not.toBeNull()
    expect(readyRow?.querySelector('.platform-status--success')).toBeNull()
    expect(readyRow).toHaveTextContent('未记录')

    const assignedRow = screen.getByText('ses.manifest').closest('tr')
    expect(assignedRow?.querySelector('[data-projection="assigned"]')).not.toBeNull()
    expect(assignedRow).toHaveTextContent('待装载')

    const failedRow = screen.getByText('ses.failed').closest('tr')
    expect(failedRow).toHaveTextContent('LOAD_FAILED')
    expect(document.querySelector('.platform-status--success')).toBeNull()
    assertReadOnly()
  })

  it('shows an empty state when the tenant has no sessions', async () => {
    install({ list: { status: 200, body: { items: [], nextCursor: null } } })
    renderPage()
    expect(await screen.findByText('该租户暂无匹配会话')).toBeInTheDocument()
    expect(screen.getByText('Loaded/Ready').parentElement?.querySelector('strong')).toHaveTextContent('未记录')
    assertReadOnly()
  })

  it('shows a loading state before the session list returns', async () => {
    install({ list: 'hang' })
    renderPage()
    expect(await screen.findByText('正在读取租户会话…')).toBeInTheDocument()
  })

  it('shows an empty tenant state when login has no tenant', async () => {
    install({ me: { userId: 'user.1' }, tenants: { items: [] }, list: 'hang' })
    renderPage()
    expect(await screen.findByText('未确定当前租户')).toBeInTheDocument()
  })

  it('renders node.attestation health in the list and keeps old DTO as 未记录', async () => {
    const expiresAt = '2026-12-31T00:00:00.000Z'
    install({
      list: {
        status: 200,
        body: {
          items: [
            listItem({
              sessionId: 'ses.list.attest.valid',
              node: { resourceId: 'res.1', nodeId: 'node-01', runtimeInstanceId: 'rt.1', attestation: { state: 'VALID', expiresAt, valid: true } },
            }),
            listItem({
              sessionId: 'ses.list.attest.expired',
              node: { resourceId: 'res.1', nodeId: 'node-01', runtimeInstanceId: 'rt.1', attestation: { state: 'EXPIRED', expiresAt: '2026-12-01T00:00:00.000Z', valid: false } },
            }),
            listItem({
              sessionId: 'ses.list.attest.legacy',
              node: { resourceId: 'res.1', nodeId: 'node-01', runtimeInstanceId: 'rt.1' },
            }),
            listItem({
              sessionId: 'ses.list.attest.missing',
              node: { resourceId: 'res.1', nodeId: 'node-01', runtimeInstanceId: 'rt.1', attestation: { state: 'VALID', expiresAt, valid: true } },
              missing: [{ field: 'node.attestation', reason: 'ATTESTATION_NOT_RECORDED' }],
            }),
          ],
          nextCursor: null,
        },
      },
    })
    renderPage()
    expect(await screen.findByText('ses.list.attest.valid')).toBeInTheDocument()

    const validRow = screen.getByText('ses.list.attest.valid').closest('tr')
    const validBadge = validRow?.querySelector('.attestation-health') as HTMLElement | null
    expect(validBadge).toHaveAttribute('data-attestation-state', 'VALID')
    expect(validBadge).toHaveAttribute('data-attestation-tone', 'success')
    expect(validBadge).toHaveTextContent('有效')

    const expiredRow = screen.getByText('ses.list.attest.expired').closest('tr')
    const expiredBadge = expiredRow?.querySelector('.attestation-health') as HTMLElement | null
    expect(expiredBadge).toHaveAttribute('data-attestation-state', 'EXPIRED')
    expect(expiredBadge).toHaveAttribute('data-attestation-tone', 'danger')
    expect(expiredBadge).toHaveTextContent('已过期')
    expect(expiredBadge?.querySelector('.platform-status--success')).toBeNull()

    const legacyRow = screen.getByText('ses.list.attest.legacy').closest('tr')
    const legacyBadge = legacyRow?.querySelector('.attestation-health') as HTMLElement | null
    expect(legacyBadge).toHaveAttribute('data-attestation-state', 'null')
    expect(legacyBadge).toHaveAttribute('data-attestation-tone', 'neutral')
    expect(legacyBadge).toHaveTextContent('未记录')

    const missingRow = screen.getByText('ses.list.attest.missing').closest('tr')
    const missingBadge = missingRow?.querySelector('.attestation-health') as HTMLElement | null
    expect(missingBadge).toHaveAttribute('data-attestation-state', 'null')
    expect(missingBadge).toHaveAttribute('data-attestation-tone', 'neutral')
    expect(missingBadge).toHaveTextContent('未记录')
    assertReadOnly()
  })

  it('renders 403 and 5xx as distinct read errors', async () => {
    install({
      list: { status: 403, body: { error: { code: 'AUTHZ_DENIED', message: 'not a member', requestId: 'req-403' } } },
    })
    const view = renderPage()
    expect(await screen.findByText('无权访问该租户（403）')).toBeInTheDocument()
    expect(screen.getByText('AUTHZ_DENIED')).toBeInTheDocument()
    expect(screen.queryByText('会话不存在（404）')).toBeNull()
    expect(screen.queryByText('治理服务内部错误（5xx）')).toBeNull()
    assertReadOnly()
    view.unmount()

    install({
      list: { status: 500, body: { error: { code: 'INTERNAL', message: 'query failed', requestId: 'req-500' } } },
    })
    renderPage()
    expect(await screen.findByText('治理服务内部错误（5xx）')).toBeInTheDocument()
    expect(screen.queryByText('无权访问该租户（403）')).toBeNull()
  })
})

describe('SessionObservabilityPage detail', () => {
  it('shows green Ready only when loadReport loaded entries exist', async () => {
    const panel = await openDetail(detail({
      status: 'READY',
      manifest: manifest(),
      node: node(),
      skillLoad: skillLoad({ status: 'READY', missingReason: null, loaded: [loadedItem()] }),
      missing: [],
    }))
    expect(panel).toHaveAttribute('data-projection', 'loaded')
    expect(panel).toHaveAttribute('data-load-report', 'yes')
    expect(panel.querySelector('.platform-status--success')).not.toBeNull()
    expect(panel).toHaveTextContent('Loaded / Ready')
    expect(panel).toHaveTextContent('Ready 计数：1')
    assertReadOnly()
  })

  it('does not show green Ready when only assignment and manifest exist', async () => {
    const panel = await openDetail(detail({
      status: 'READY',
      manifest: manifest(),
      node: node(),
      skillLoad: skillLoad(),
    }))
    expect(panel).toHaveAttribute('data-projection', 'unrecorded')
    expect(panel).toHaveAttribute('data-load-report', 'no')
    expect(panel.querySelector('.platform-status--success')).toBeNull()
    expect(panel).toHaveTextContent('未记录')
    expect(panel).toHaveTextContent('Assignment')
    expect(panel).toHaveTextContent('不显示绿色 Ready')
    expect(panel).toHaveTextContent('Ready 计数：0')
    expect(document.querySelector('.platform-status--success')).toBeNull()
    expect(screen.getByText('装载报告为空：后端 Ready 证据的 evidence.loaded（兼容历史 evidence.loadReport）没有 loaded / degraded / failures 条目。')).toBeInTheDocument()
    assertReadOnly()
  })

  it('shows 降级, LOAD_FAILED, UNKNOWN, and DRIFT copy from the load report', async () => {
    const degraded = await openDetail(detail({
      sessionId: 'ses.degraded',
      status: 'DEGRADED_READY',
      skillLoad: skillLoad({
        status: 'DEGRADED_READY',
        missingReason: null,
        degraded: [failure({ status: 'DEGRADED', code: 'SKILL_PARTIAL', message: '部分装载' })],
      }),
    }))
    expect(degraded).toHaveTextContent('降级')
    expect(degraded.querySelector('.platform-status--success')).toBeNull()
    expect(screen.getByText('SKILL_PARTIAL · 部分装载')).toBeInTheDocument()

    const failedPanel = await openDetail(detail({
      sessionId: 'ses.failed',
      status: 'LOAD_FAILED',
      skillLoad: skillLoad({
        status: 'LOAD_FAILED',
        missingReason: null,
        failures: [failure({ code: 'DIGEST_MISMATCH', message: 'digest mismatch' })],
      }),
    }))
    expect(failedPanel).toHaveTextContent('LOAD_FAILED')
    expect(screen.getByText('DIGEST_MISMATCH · digest mismatch')).toBeInTheDocument()
    expect(screen.getByText('只读排查')).toBeInTheDocument()

    const unknownPanel = await openDetail(detail({
      sessionId: 'ses.unknown',
      status: 'UNKNOWN',
      skillLoad: skillLoad({ status: 'UNKNOWN', missingReason: null, failures: [failure({ code: null, message: null })] }),
    }))
    expect(unknownPanel).toHaveTextContent('未知')
    expect(unknownPanel).toHaveTextContent('UNKNOWN')
    expect(document.querySelector('[data-field="failure-reason"]')).toHaveTextContent('未记录')

    const driftPanel = await openDetail(detail({
      sessionId: 'ses.drift',
      status: 'DRIFT',
      skillLoad: skillLoad({ status: 'DRIFT', missingReason: null, failures: [failure({ code: 'DRIFT', message: '版本漂移' })] }),
    }))
    expect(driftPanel).toHaveTextContent('漂移')
    expect(driftPanel).toHaveTextContent('DRIFT')
    expect(driftPanel.querySelector('.platform-status--success')).toBeNull()
  })

  it('shows why a node or resource is unavailable', async () => {
    const panel = await openDetail(detail({
      status: 'LOADING',
      node: node({ resourceId: 'res.1', nodeId: null, registrationStatus: 'PENDING', attestationDigest: null, assignment: null }),
      missing: [{ field: 'node.assignment', reason: 'ASSIGNMENT_NOT_RECORDED' }],
    }))
    expect(panel).toHaveTextContent('NODE_ID_MISSING')
    expect(panel).toHaveTextContent('NODE_NOT_REGISTERED')
    expect(panel).toHaveTextContent('ATTESTATION_NOT_RECORDED')
    expect(panel).toHaveTextContent('只读排查')
    expect(panel).toHaveTextContent('不代节点重装')
    expect(panel.querySelector('.platform-status--success')).toBeNull()
  })

  it('renders all node.attestation states with server valid and preserves attestationDigest/registrationStatus', async () => {
    const expiresAt = '2026-12-31T00:00:00.000Z'
    const cases = [
      ['VALID', '有效', 'success', true],
      ['EXPIRING', '即将过期（仍有效）', 'warning', true],
      ['EXPIRED', '已过期', 'danger', false],
      ['UNKNOWN', '未知（不显示有效）', 'warning', false],
      ['REVOKED', '已吊销/安全失效', 'danger', false],
    ] as const
    for (const [state, label, tone, valid] of cases) {
      await openDetail(detail({
        sessionId: `ses.attest.${state}`,
        status: 'READY',
        node: node({
          registrationStatus: 'REGISTERED',
          attestationDigest: `sha256:digest-${state.toLowerCase()}`,
          attestation: { state, expiresAt, valid },
        }),
        missing: [],
      }))
      expect(fieldText('attestation.state')).toContain(label)
      expect(fieldText('attestation.state')).toContain(state)
      expect(fieldText('attestation.expiresAt')).toContain(expiresAt)
      expect(fieldText('attestation.valid')).toContain(String(valid))
      expect(fieldText('attestationDigest')).toContain(`sha256:digest-${state.toLowerCase()}`)
      expect(fieldText('registrationStatus')).toContain('REGISTERED')
      const badge = attestationBadge()
      expect(badge).toHaveAttribute('data-attestation-state', state)
      expect(badge).toHaveAttribute('data-attestation-tone', tone)
      expect(badge?.querySelector(`.platform-status--${tone}`)).not.toBeNull()
      if (tone !== 'success') expect(badge?.querySelector('.platform-status--success')).toBeNull()
    }
  })

  it('does not show valid/green when digest is non-empty but state=EXPIRED', async () => {
    await openDetail(detail({
      sessionId: 'ses.attest.digest-expired',
      status: 'READY',
      node: node({
        attestationDigest: 'sha256:non-empty-digest',
        attestation: { state: 'EXPIRED', expiresAt: '2026-12-01T00:00:00.000Z', valid: false },
      }),
      missing: [],
    }))
    const badge = attestationBadge()
    expect(badge).toHaveAttribute('data-attestation-state', 'EXPIRED')
    expect(badge).toHaveAttribute('data-attestation-tone', 'danger')
    expect(badge?.querySelector('.platform-status--success')).toBeNull()
    expect(fieldText('attestation.state')).toContain('已过期')
    expect(fieldText('attestation.valid')).toContain('false')
    expect(fieldText('attestationDigest')).toContain('sha256:non-empty-digest')
    expect(document.querySelector('.platform-status--success')).toBeNull()
  })

  it('treats missing attestation field (old DTO), state=null, and missing[] reason as 未记录 without inference', async () => {
    await openDetail(detail({
      sessionId: 'ses.attest.legacy',
      status: 'READY',
      node: node({ attestationDigest: 'sha256:legacy-digest' }),
      missing: [],
    }))
    expect(fieldText('attestation.state')).toContain('未记录')
    expect(fieldText('attestation.expiresAt')).toContain('未记录')
    expect(fieldText('attestation.valid')).toContain('未记录')
    expect(fieldText('attestationDigest')).toContain('sha256:legacy-digest')
    expect(attestationBadge()).toHaveAttribute('data-attestation-state', 'null')
    expect(attestationBadge()).toHaveAttribute('data-attestation-tone', 'neutral')

    await openDetail(detail({
      sessionId: 'ses.attest.null-state',
      status: 'READY',
      node: node({
        attestationDigest: 'sha256:digest-without-record',
        attestation: { state: null, expiresAt: null, valid: false },
      }),
      missing: [],
    }))
    expect(fieldText('attestation.state')).toContain('未记录')
    expect(fieldText('attestation.expiresAt')).toContain('未记录')
    expect(fieldText('attestation.valid')).toContain('false')
    expect(attestationBadge()).toHaveAttribute('data-attestation-state', 'null')
    expect(attestationBadge()).toHaveAttribute('data-attestation-tone', 'neutral')

    await openDetail(detail({
      sessionId: 'ses.attest.missing-reason',
      status: 'READY',
      node: node({
        attestation: { state: 'VALID', expiresAt: '2026-12-31T00:00:00.000Z', valid: true },
      }),
      missing: [{ field: 'node.attestation', reason: 'ATTESTATION_NOT_RECORDED' }],
    }))
    expect(fieldText('attestation.state')).toContain('未记录')
    expect(fieldText('attestation.expiresAt')).toContain('未记录')
    expect(fieldText('attestation.valid')).toContain('未记录')
    expect(attestationBadge()).toHaveAttribute('data-attestation-state', 'null')
    expect(screen.getAllByText('ATTESTATION_NOT_RECORDED').length).toBeGreaterThan(0)
  })

  it('shows registrationStatus separately and does not map SUSPENDED to REVOKED', async () => {
    const panel = await openDetail(detail({
      sessionId: 'ses.attest.suspended',
      status: 'LOADING',
      node: node({
        registrationStatus: 'SUSPENDED',
        attestation: { state: 'VALID', expiresAt: '2026-12-31T00:00:00.000Z', valid: true },
      }),
      missing: [],
    }))
    expect(fieldText('registrationStatus')).toContain('SUSPENDED')
    expect(fieldText('attestation.state')).toContain('有效')
    expect(fieldText('attestation.state')).not.toContain('已吊销')
    expect(attestationBadge()).toHaveAttribute('data-attestation-state', 'VALID')
    expect(panel).toHaveTextContent('NODE_NOT_REGISTERED')
    expect(panel).not.toHaveTextContent('ATTESTATION_REVOKED')

    await openDetail(detail({
      sessionId: 'ses.attest.suspended.null',
      status: 'LOADING',
      node: node({
        registrationStatus: 'SUSPENDED',
        attestation: { state: null, expiresAt: null, valid: false },
      }),
      missing: [{ field: 'node.attestation', reason: 'ATTESTATION_NOT_RECORDED' }],
    }))
    expect(fieldText('registrationStatus')).toContain('SUSPENDED')
    expect(fieldText('attestation.state')).toContain('未记录')
    expect(fieldText('attestation.state')).not.toContain('已吊销')
    expect(attestationBadge()).toHaveAttribute('data-attestation-state', 'null')
  })

  it('renders 404 separately from the list and stays read-only', async () => {
    install({
      list: { status: 200, body: { items: [listItem({ sessionId: 'ses.missing', status: 'READY' })], nextCursor: null } },
      detail: { status: 404, body: { error: { code: 'RESOURCE_NOT_FOUND', message: 'session not found', requestId: 'req-404' } } },
    })
    renderPage()
    fireEvent.click(await screen.findByText('ses.missing'))
    expect(await screen.findByText('会话不存在（404）')).toBeInTheDocument()
    expect(screen.getByText('RESOURCE_NOT_FOUND')).toBeInTheDocument()
    expect(screen.queryByText('无权访问该租户（403）')).toBeNull()
    expect(screen.queryByText('secret-nonce-value')).toBeNull()
    assertReadOnly()
  })

  it('does not render a lease nonce that arrives beside the lease binding', async () => {
    const session = detail({
      status: 'READY',
      skillLoad: skillLoad({ status: 'READY', missingReason: null, loaded: [loadedItem()] }),
      tasks: [{
        taskRunId: 'run.1',
        status: 'COMPLETED',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:02:00.000Z',
        leaseBinding: { leaseId: 'lease.1', leaseGeneration: 2, status: 'ACTIVE', nonce: 'secret-nonce-value' } as SessionDetail['tasks'][number]['leaseBinding'],
        executionEvidence: {
          source: 'task_run.result.events',
          available: false,
          reason: 'EXECUTION_EVENTS_NOT_RECORDED',
          eventCount: 0,
          counts: { assistantMessage: 0, toolCall: 0, toolResult: 0, other: 0 },
          finalOutput: null,
          errors: [],
          toolCalls: [],
          truncated: false,
        },
      }],
    })
    await openDetail(session)
    expect(screen.queryByText('secret-nonce-value')).toBeNull()
    expect(document.body.textContent ?? '').not.toMatch(/nonce/i)
    assertReadOnly()
  })

  it('redacts lease nonce values in the manifest original JSON and keeps other fields', async () => {
    const source = {
      roleId: 'role.q',
      audience: 'node.audience',
      nonceHash: 'sha256:not-a-loading-key',
      lease: {
        leaseId: 'lease.keep',
        nonce: 'secret-lease-nonce-value',
        audience: 'lease-audience',
      },
      leaseNonce: 'secret-leaseNonce-value',
      entries: [{ ref: 'skill.quality', nonce: 'secret-entry-nonce', version: '1.2.3' }],
      emptyLease: { nonce: null as string | null },
    }
    await openDetail(detail({
      status: 'READY',
      manifest: { ...manifest(), manifest: source },
      skillLoad: skillLoad({ status: 'READY', missingReason: null, loaded: [loadedItem()] }),
    }))
    const raw = document.querySelector('.obs-manifest')?.textContent ?? ''
    expect(raw).not.toContain('secret-lease-nonce-value')
    expect(raw).not.toContain('secret-leaseNonce-value')
    expect(raw).not.toContain('secret-entry-nonce')
    expect(document.body.textContent ?? '').not.toContain('secret-lease-nonce-value')
    expect(document.body.textContent ?? '').not.toContain('secret-leaseNonce-value')
    expect(document.body.textContent ?? '').not.toContain('secret-entry-nonce')
    expect(raw).toContain('已下发（控制台不回显）')
    expect(raw).toContain('role.q')
    expect(raw).toContain('lease.keep')
    expect(raw).toContain('lease-audience')
    expect(raw).toContain('node.audience')
    expect(raw).toContain('skill.quality')
    expect(raw).toContain('1.2.3')
    expect(raw).toContain('sha256:not-a-loading-key')
    expect(raw).toMatch(/"nonce": null/)
    expect(screen.getByText('sm.1')).toBeInTheDocument()
    expect(source.lease.nonce).toBe('secret-lease-nonce-value')
    expect(source.leaseNonce).toBe('secret-leaseNonce-value')
    const labels = screen.getAllByRole('button').map((button) => button.textContent ?? '').join('\n')
    expect(labels).not.toMatch(/创建|装载|终止|重装/)
  })

  it('does not invent a nonce placeholder when the manifest has no loading key', async () => {
    await openDetail(detail({
      manifest: manifest(),
      skillLoad: skillLoad(),
    }))
    const raw = document.querySelector('.obs-manifest')?.textContent ?? ''
    expect(raw).toContain('role.q')
    expect(raw).not.toContain('已下发（控制台不回显）')
    expect(screen.getByText('sm.1')).toBeInTheDocument()
    assertReadOnly()
  })

  it('shows a missing manifest without a nonce placeholder', async () => {
    await openDetail(detail())
    expect(screen.getAllByText('MANIFEST_NOT_RECORDED').length).toBeGreaterThan(0)
    expect(document.querySelector('.obs-manifest')).toBeNull()
    expect(document.body.textContent ?? '').not.toContain('已下发（控制台不回显）')
    assertReadOnly()
  })

  it('keeps detail loading and 403 as read states without manifest JSON', async () => {
    install({
      list: { status: 200, body: { items: [listItem({ sessionId: 'ses.slow', status: 'READY' })], nextCursor: null } },
      detail: 'hang',
    })
    const loadingView = renderPage()
    fireEvent.click(await screen.findByText('ses.slow'))
    expect(await screen.findByText('正在读取会话详情（9 类信息）…')).toBeInTheDocument()
    expect(document.querySelector('.obs-manifest')).toBeNull()
    loadingView.unmount()

    install({
      list: { status: 200, body: { items: [listItem({ sessionId: 'ses.denied', status: 'READY' })], nextCursor: null } },
      detail: { status: 403, body: { error: { code: 'AUTHZ_DENIED', message: 'missing mkt.session.read', requestId: 'req-detail-403' } } },
    })
    renderPage()
    fireEvent.click(await screen.findByText('ses.denied'))
    expect(await screen.findByText('无权访问该租户（403）')).toBeInTheDocument()
    expect(screen.getByText('AUTHZ_DENIED')).toBeInTheDocument()
    expect(document.querySelector('.obs-manifest')).toBeNull()
    expect(document.body.textContent ?? '').not.toContain('secret-lease-nonce-value')
    const labels = screen.getAllByRole('button').map((button) => button.textContent ?? '').join('\n')
    expect(labels).not.toMatch(/创建|装载|终止|重装/)
  })
})
