// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import App from '@/App'
import {
  EMBED_IFRAME_SANDBOX,
  EMBED_PROTOCOL_VERSION,
  generateChannelNonce,
  mountEaagpEmbed,
  validateIncomingEmbedMessage,
  validateInternalTargetUrl,
} from '../../../../../packages/embed-sdk/src/index'

describe('PR-B Phase 1 WebSDK Protocol & Host Loader (E1-EMB-09 & E1-EMB-10)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('E1-EMB-09: enforces sandbox without allow-forms, exact targetOrigin (no *), CSPRNG channelNonce, and strict origin/source/seq checks', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    // Same-origin deployment (OQ-06 Option B) MUST throw
    expect(() =>
      mountEaagpEmbed({
        container,
        embedOrigin: 'https://eaagp.corp',
        internalConsoleOrigin: 'https://eaagp.corp',
        tenantId: 'tenant-a',
        widgetId: 'kitting-summary',
      }),
    ).toThrow(/EMBED_SAME_ORIGIN_FORBIDDEN/)

    const onStateChange = vi.fn()
    const mounted = mountEaagpEmbed({
      container,
      embedOrigin: 'https://embed.eaagp.corp',
      internalConsoleOrigin: 'https://eaagp.corp',
      tenantId: 'tenant-a',
      widgetId: 'kitting-summary',
      ticket: 'one-time-ticket-123',
      onStateChange,
    })

    // Assert sandbox attribute strictly omits allow-forms & allow-top-navigation
    expect(mounted.iframe.getAttribute('sandbox')).toBe(EMBED_IFRAME_SANDBOX)
    expect(mounted.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin')
    expect(mounted.iframe.getAttribute('sandbox')?.includes('allow-forms')).toBe(false)
    expect(mounted.iframe.getAttribute('referrerpolicy')).toBe('no-referrer')

    // Assert channelNonce is CSPRNG base64url (22 chars for 128-bit)
    expect(mounted.channelNonce).toMatch(/^[A-Za-z0-9_-]{22,64}$/)
    expect(generateChannelNonce()).not.toBe(mounted.channelNonce)

    // Mock iframe contentWindow.postMessage and assert exact targetOrigin (never '*')
    const postSpy = vi.fn()
    Object.defineProperty(mounted.iframe, 'contentWindow', {
      configurable: true,
      value: { postMessage: postSpy },
    })

    mounted.refresh('manual')
    expect(postSpy).toHaveBeenCalledTimes(1)
    expect(postSpy.mock.calls[0][1]).toBe('https://embed.eaagp.corp')
    expect(postSpy.mock.calls[0][1]).not.toBe('*')

    // Strict incoming validation: prefix origin bypass, wrong source, wrong hostOrigin, wrong nonce, regressed seq, extra key
    const fakeWin = {}
    const validInit = {
      protocol: EMBED_PROTOCOL_VERSION,
      channelNonce: mounted.channelNonce,
      seq: 1,
      type: 'host:init',
      payload: { hostOrigin: 'https://oa.corp.com', tenantId: 'tenant-a', widgetId: 'kitting-summary' },
    }
    expect(
      validateIncomingEmbedMessage(validInit, {
        direction: 'host-to-embed',
        expectedOrigin: 'https://oa.corp.com',
        eventOrigin: 'https://oa.corp.com',
        eventSource: fakeWin,
        expectedSource: fakeWin,
        lastSeq: 0,
      }).valid,
    ).toBe(true)

    // Origin prefix spoofing blocked
    expect(
      validateIncomingEmbedMessage(validInit, {
        direction: 'host-to-embed',
        expectedOrigin: 'https://oa.corp.com',
        eventOrigin: 'https://oa.corp.com.evil.com',
        eventSource: fakeWin,
        expectedSource: fakeWin,
        lastSeq: 0,
      }).valid,
    ).toBe(false)

    // payload.hostOrigin !== event.origin blocked (B-01)
    expect(
      validateIncomingEmbedMessage(
        { ...validInit, payload: { ...validInit.payload, hostOrigin: 'https://other.corp.com' } },
        {
          direction: 'host-to-embed',
          expectedOrigin: 'https://oa.corp.com',
          eventOrigin: 'https://oa.corp.com',
          eventSource: fakeWin,
          expectedSource: fakeWin,
          lastSeq: 0,
        },
      ).valid,
    ).toBe(false)

    // Wrong source blocked
    expect(
      validateIncomingEmbedMessage(validInit, {
        direction: 'host-to-embed',
        expectedOrigin: 'https://oa.corp.com',
        eventOrigin: 'https://oa.corp.com',
        eventSource: {},
        expectedSource: fakeWin,
        lastSeq: 0,
      }).valid,
    ).toBe(false)

    // Regressed seq blocked
    expect(
      validateIncomingEmbedMessage(validInit, {
        direction: 'host-to-embed',
        expectedOrigin: 'https://oa.corp.com',
        eventOrigin: 'https://oa.corp.com',
        eventSource: fakeWin,
        expectedSource: fakeWin,
        lastSeq: 1,
      }).valid,
    ).toBe(false)

    // Extra field blocked (additionalProperties: false)
    expect(
      validateIncomingEmbedMessage(
        { ...validInit, extra: 1 },
        {
          direction: 'host-to-embed',
          expectedOrigin: 'https://oa.corp.com',
          eventOrigin: 'https://oa.corp.com',
          eventSource: fakeWin,
          expectedSource: fakeWin,
          lastSeq: 0,
        },
      ).valid,
    ).toBe(false)

    mounted.destroy()
    container.remove()
  })

  it('E1-EMB-10: host loader strictly whitelists embed:open_internal_link targetUrl', () => {
    expect(validateInternalTargetUrl('https://eaagp.corp/approve/apr.1?lt=a.b', 'https://eaagp.corp').valid).toBe(true)
    expect(validateInternalTargetUrl('https://eaagp.corp/pad', 'https://eaagp.corp').valid).toBe(true)

    const attacks = [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://evil.com/approve/apr.1',
      'https://eaagp.corp/api/v1/assets',
      'http://eaagp.corp/approve/apr.1',
      'https://eaagp.corp/approve/../api/v1/assets',
    ]
    for (const url of attacks) {
      expect(validateInternalTargetUrl(url, 'https://eaagp.corp').valid).toBe(false)
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const openWindow = vi.fn()
    const onBlockedLink = vi.fn()
    const mounted = mountEaagpEmbed({
      container,
      embedOrigin: 'https://embed.eaagp.corp',
      internalConsoleOrigin: 'https://eaagp.corp',
      tenantId: 'tenant-a',
      widgetId: 'my-approval-badge',
      openWindow,
      onBlockedLink,
    })
    const fakeIframeWin = {}
    Object.defineProperty(mounted.iframe, 'contentWindow', { configurable: true, value: fakeIframeWin })

    // Legitimate internal link opens with noopener,noreferrer
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://embed.eaagp.corp',
        source: fakeIframeWin as unknown as MessageEventSource,
        data: {
          protocol: EMBED_PROTOCOL_VERSION,
          channelNonce: mounted.channelNonce,
          seq: 1,
          type: 'embed:open_internal_link',
          payload: { linkType: 'approval_detail', targetUrl: 'https://eaagp.corp/approve/apr.9' },
        },
      }),
    )
    expect(openWindow).toHaveBeenCalledWith('https://eaagp.corp/approve/apr.9', '_blank', 'noopener,noreferrer')

    // Malicious link blocked
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://embed.eaagp.corp',
        source: fakeIframeWin as unknown as MessageEventSource,
        data: {
          protocol: EMBED_PROTOCOL_VERSION,
          channelNonce: mounted.channelNonce,
          seq: 2,
          type: 'embed:open_internal_link',
          payload: { linkType: 'approval_detail', targetUrl: 'javascript:alert(1)' },
        },
      }),
    )
    expect(onBlockedLink).toHaveBeenCalledTimes(1)
    expect(openWindow).toHaveBeenCalledTimes(1)

    mounted.destroy()
    container.remove()
  })
})

describe('PR-B Phase 1 UI Surfaces (UI-B-01..04)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(() => {
    cleanup()
  })

  it('UI-B-01: hides governance sidebar and shows /pad guidance when consoleRoleGateEnabled=true and surfaceAccess.console=false', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) === '/auth/me') {
        return new Response(
          JSON.stringify({
            userId: 'pad-op',
            roles: ['pad.station.read'],
            tenantIds: ['tenant-a'],
            defaultTenantId: 'tenant-a',
            consoleRoleGateEnabled: true,
            surfaceAccess: { console: false, consoleRoleGroup: null, pad: true, embed: true },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
    })

    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('goto-pad-link')).toBeInTheDocument()
    })
    expect(document.querySelector('.global-sidebar')).toBeNull()
  })

  it('UI-B-02: /approve/:id renders Mode A approval details and blocks requester self-approval (SoD)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/api/v1/im/deep-links/verify')) {
        return new Response(JSON.stringify({ verified: true, approvalId: 'apr.50', jti: 'jti-1' }), { status: 200 })
      }
      if (url === '/auth/me') {
        return new Response(JSON.stringify({ userId: 'req-alice', roles: ['mkt-grant-approver'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' }), { status: 200 })
      }
      if (url === '/api/v1/approvals/apr.50') {
        return new Response(
          JSON.stringify({
            approvalId: 'apr.50',
            tenantId: 'tenant-a',
            kind: 'market-agent-grant',
            subjectType: 'USAGE_GRANT',
            subjectRef: 'g1',
            status: 'PENDING',
            activationState: 'N/A',
            requester: { principalId: 'req-alice', displayName: 'Alice' },
            payloadHashExpected: 'sha256:' + 'a'.repeat(64),
            payloadHashCurrent: 'sha256:' + 'a'.repeat(64),
            payloadHashResult: 'MATCH',
            requiredApproverCount: 2,
            approvalsReceived: 0,
            approvalsRemaining: 2,
            distinctApproverCount: 0,
            secondApproverRequired: true,
            decisions: [],
            capabilities: { canDecide: true, canWithdraw: false, requiresNonce: true },
          }),
          { status: 200 },
        )
      }
      return new Response('{}', { status: 404 })
    })

    render(
      <MemoryRouter initialEntries={['/approve/apr.50?lt=aaa.bbb']}>
        <App />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('approval-blockers')).toBeInTheDocument()
    })
    expect(screen.getByTestId('approval-blockers').textContent).toContain('APPROVAL_SOD_VIOLATION')
    const approveBtn = screen.getByRole('button', { name: /同意/ })
    expect(approveBtn).toBeDisabled()
  })

  it('UI-B-03 & UI-B-04: /pad renders minimal layout without sidebar, shows MOCK banner, PARTIAL_DEGRADED warning (never 0), and clears state on logout', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/v1/pad/session' && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({ sessionId: 'pads_1', tenantId: 'tenant-a', stationId: 'LINE1-ST01', userId: 'pad-op', expiresAt: '2026-12-30T00:00:00Z' }),
          { status: 200 },
        )
      }
      if (url === '/api/v1/pad/station-queries/execute') {
        return new Response(
          JSON.stringify({
            schemaVersion: 'eaagp.pad-station-result/v1',
            requestId: 'req-pad-1',
            stationId: 'LINE1-ST01',
            executionEngine: 'builtin-readonly-orchestrator',
            durationMs: 12,
            sources: { erp: { adapterMode: 'mock', fixture: 'shortage' }, qms: { adapterMode: 'unavailable' } },
            status: 'PARTIAL_DEGRADED',
            degradedReasons: [{ source: 'qms', code: 'QMS_DB_QUERY_TIMEOUT', safeMessage: 'QMS 质量查询超时，返修数据暂不可用（非 0 条）' }],
            kitting: {
              workOrderNo: 'WO-MOCK-SHORT-002',
              productCode: 'FG-1000',
              workOrderStatus: '1',
              line: 'L1',
              qty: 100,
              materialListGenerated: true,
              kitted: false,
              totals: { requiredQty: 100, availableQty: 40, shortQty: 60 },
              shortages: [{ materialCode: 'MAT-01', requiredQty: 100, availableQty: 40, shortQty: 60 }],
            },
            rework: null,
            auditTrace: { requestId: 'req-pad-1', routeDecisionId: null, runtimeActor: null, toolDecisions: [] },
          }),
          { status: 200 },
        )
      }
      if (url === '/api/v1/pad/logout') {
        return new Response(JSON.stringify({ loggedOut: true }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    })

    render(
      <MemoryRouter initialEntries={['/pad']}>
        <App />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/扫描工单条码/)).toBeInTheDocument()
    })
    expect(document.querySelector('.global-sidebar')).toBeNull()

    const input = screen.getByPlaceholderText(/扫描工单条码/)
    fireEvent.change(input, { target: { value: 'WO-MOCK-SHORT-002' } })
    fireEvent.submit(input.closest('form')!)

    await waitFor(() => {
      expect(screen.getByTestId('pad-degraded-banner')).toBeInTheDocument()
    })
    expect(screen.getByTestId('pad-mock-banner')).toBeInTheDocument()
    expect(screen.getByText(/QMS_DB_QUERY_TIMEOUT/)).toBeInTheDocument()
    expect(screen.queryByText(/共 0 条/)).toBeNull()

    // Logout clears state
    fireEvent.click(screen.getByRole('button', { name: /退出登录/ }))
    await waitFor(() => {
      expect(screen.getByText(/绑定已登记工位/)).toBeInTheDocument()
    })
  })
})
