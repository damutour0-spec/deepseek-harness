import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  SessionApiError,
  kindOfStatus,
  requestSessionApi,
  sessionDetailPath,
  sessionListPath,
} from './sessionObservabilityApi'

function responseOf(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

describe('session observability API wrapper', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('builds the list path with encoded tenant and server-side filters', () => {
    const path = sessionListPath('tenant a', { status: 'READY', roleId: 'role.q', resourceId: 'res/1', cursor: 'c1', limit: 100 })
    expect(path).toBe('/api/v1/tenants/tenant%20a/sessions?status=READY&roleId=role.q&resourceId=res%2F1&cursor=c1&limit=100')
    expect(sessionListPath('tenant-a')).toBe('/api/v1/tenants/tenant-a/sessions')
  })

  it('builds the detail path with encoded tenant and session', () => {
    expect(sessionDetailPath('tenant-a', 'ses.1795407766290.9f6b419d'))
      .toBe('/api/v1/tenants/tenant-a/sessions/ses.1795407766290.9f6b419d')
    expect(sessionDetailPath('tenant a', 'ses/1')).toBe('/api/v1/tenants/tenant%20a/sessions/ses%2F1')
  })

  it('maps HTTP status to the four page error states', () => {
    expect(kindOfStatus(401)).toBe('unauthenticated')
    expect(kindOfStatus(403)).toBe('forbidden')
    expect(kindOfStatus(404)).toBe('not_found')
    expect(kindOfStatus(500)).toBe('server')
    expect(kindOfStatus(400)).toBe('client')
  })

  it('keeps status/code/requestId from the governance error envelope', async () => {
    fetchMock.mockResolvedValue(responseOf(403, {
      error: { code: 'AUTHZ_DENIED', message: 'tenant is missing or not in the caller membership', requestId: 'req-403' },
    }))
    const error = await requestSessionApi('/api/v1/tenants/tenant-a/sessions').then(() => null, (reason: unknown) => reason)
    expect(error).toBeInstanceOf(SessionApiError)
    expect(error).toMatchObject({
      kind: 'forbidden',
      status: 403,
      code: 'AUTHZ_DENIED',
      requestId: 'req-403',
      message: 'tenant is missing or not in the caller membership',
    })
  })

  it('maps 401 / 404 / 500 responses without swallowing the status', async () => {
    fetchMock.mockResolvedValue(responseOf(401, { error: { code: 'AUTHENTICATION_REQUIRED', message: 'login required' } }))
    const unauthorized = await requestSessionApi('/x').then(() => null, (reason: unknown) => reason)
    expect(unauthorized).toMatchObject({ kind: 'unauthenticated', status: 401, code: 'AUTHENTICATION_REQUIRED' })

    fetchMock.mockResolvedValue(responseOf(404, { error: { code: 'RESOURCE_NOT_FOUND', message: 'session not found' } }))
    const missing = await requestSessionApi('/x').then(() => null, (reason: unknown) => reason)
    expect(missing).toMatchObject({ kind: 'not_found', status: 404, code: 'RESOURCE_NOT_FOUND' })

    fetchMock.mockResolvedValue(responseOf(500, { error: { code: 'INTERNAL', message: 'query failed', requestId: 'req-500' } }))
    const internal = await requestSessionApi('/x').then(() => null, (reason: unknown) => reason)
    expect(internal).toMatchObject({ kind: 'server', status: 500, code: 'INTERNAL', requestId: 'req-500' })
  })

  it('keeps the HTTP status when the failure body is not JSON', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error('not json') } })
    const error = await requestSessionApi('/x').then(() => null, (reason: unknown) => reason)
    expect(error).toMatchObject({ kind: 'server', status: 502, code: 'HTTP_502' })
  })
})
