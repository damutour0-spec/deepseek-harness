import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { post, put, del, get } from './api'

describe('console api client (A10 / B8)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function lastInit(): RequestInit {
    expect(fetchMock).toHaveBeenCalled()
    return fetchMock.mock.calls[0][1] as RequestInit
  }

  function headerMap(init: RequestInit): Headers {
    return new Headers(init.headers)
  }

  it('A10: custom headers keep Content-Type and Idempotency-Key', async () => {
    await post('/api/v1/market/grants', { listingId: 'lst.1' }, { headers: { 'Idempotency-Key': 'k-1' } })
    const init = lastInit()
    const headers = headerMap(init)
    expect(init.method).toBe('POST')
    expect(headers.get('content-type')).toMatch(/application\/json/i)
    expect(headers.get('Idempotency-Key')).toBe('k-1')
    expect(JSON.parse(String(init.body))).toEqual({ listingId: 'lst.1' })
  })

  it('A10: put with custom headers also keeps Content-Type', async () => {
    await put('/api/v1/market/grants/g1/submit', { action: 'submit' }, { headers: { 'Idempotency-Key': 'k-2' } })
    const init = lastInit()
    const headers = headerMap(init)
    expect(init.method).toBe('PUT')
    expect(headers.get('content-type')).toMatch(/application\/json/i)
    expect(headers.get('Idempotency-Key')).toBe('k-2')
  })

  it('post without custom headers still sends JSON Content-Type', async () => {
    await post('/api/v1/example', { a: 1 })
    const headers = headerMap(lastInit())
    expect(headers.get('content-type')).toMatch(/application\/json/i)
  })

  it('B8: DELETE has no Content-Type and no body', async () => {
    await del('/api/v1/knowledge-studio/drafts/d1/documents/doc1')
    const init = lastInit()
    const headers = headerMap(init)
    expect(init.method).toBe('DELETE')
    expect(init.body).toBeUndefined()
    expect(headers.get('content-type')).toBeNull()
  })

  it('GET without body does not default Content-Type', async () => {
    await get('/api/v1/market/grants')
    const init = lastInit()
    const headers = headerMap(init)
    expect(init.body).toBeUndefined()
    expect(headers.get('content-type')).toBeNull()
  })
})
