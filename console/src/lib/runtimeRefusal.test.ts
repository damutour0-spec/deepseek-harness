import { describe, expect, it, vi } from 'vitest'

import {
  RefusalTerminalError,
  buildRuntimeIncompleteView,
  classifyRuntimeResolveResponse,
  createRuntimeResolveSession,
  isRetryableRuntimeResolveError,
  refusalTelemetryOf,
} from './runtimeRefusal'

const REFUSAL = {
  schemaVersion: 'eaagp.runtime-resolve-result/v1',
  dataComplete: false,
  items: [],
  limitations: ['EVIDENCE_INSUFFICIENT'],
  refusal: {
    code: 'EVIDENCE_INSUFFICIENT',
    reason: 'BELOW_RELEVANCE_THRESHOLD',
    policyVersion: 'd1-3-relevance-gate-v1',
    threshold: 0.35,
    score: 0.21,
    candidateCount: 2,
    returnedCount: 0,
    message: 'below threshold',
    candidates: [{ chunkId: 'c1', sourceRef: 'secret-source.pdf', score: 0.21 }],
  },
  relevance: {
    gate: 'enforce',
    applied: true,
    policyVersion: 'd1-3-relevance-gate-v1',
    threshold: 0.35,
    topScore: 0.21,
    candidateCount: 2,
    returnedCount: 0,
    filteredCount: 2,
    invalidConfig: [],
  },
  auditId: 'ra_1',
  decisionId: 'dec_1',
}

const ANSWER = {
  dataComplete: true,
  items: [{ chunkId: 'c1', sourceRef: 'ok.pdf', score: 0.9, text: 'evidence body' }],
  limitations: [],
  refusal: null,
  relevance: { gate: 'enforce', applied: true, policyVersion: 'v1', threshold: 0.35, topScore: 0.9, candidateCount: 1, returnedCount: 1, filteredCount: 0, invalidConfig: [] },
  auditId: 'ra_2',
  decisionId: 'dec_2',
}

describe('runtime refusal consumer contract', () => {
  it('classifies a terminal refusal only when all three contract conditions hold', () => {
    const refusal = classifyRuntimeResolveResponse(REFUSAL)
    expect(refusal).toMatchObject({ state: 'REFUSED', terminal: true, dataComplete: false })
    expect(refusal.limitations).toEqual(['EVIDENCE_INSUFFICIENT'])
    expect(refusal.auditId).toBe('ra_1')

    expect(classifyRuntimeResolveResponse(ANSWER)).toMatchObject({ state: 'ANSWERED', terminal: false, dataComplete: true })
    expect(classifyRuntimeResolveResponse(null)).toMatchObject({ state: 'INVALID', terminal: false })
    expect(classifyRuntimeResolveResponse({ dataComplete: true, refusal: REFUSAL.refusal })).toMatchObject({ state: 'ANSWERED' })
  })

  it('keeps PROVIDER_DENIED and PROVIDER_UNAVAILABLE separate from evidence-insufficient refusal', () => {
    const denied = classifyRuntimeResolveResponse({ dataComplete: false, limitations: ['PROVIDER_DENIED'], refusal: null, items: [] })
    expect(denied).toMatchObject({ state: 'PROVIDER_DENIED', terminal: false })
    expect(buildRuntimeIncompleteView(denied)?.title).toContain('无权访问')

    const unavailable = classifyRuntimeResolveResponse({ dataComplete: false, limitations: ['KNOWLEDGE_PROVIDER_UNAVAILABLE'], refusal: null, items: [] })
    expect(unavailable).toMatchObject({ state: 'PROVIDER_UNAVAILABLE', terminal: false })
    expect(buildRuntimeIncompleteView(unavailable)?.title).toContain('暂时不可用')
  })

  it('blocks same-parameter and changed-parameter retries after REFUSED, and blocks answer synthesis', async () => {
    const session = createRuntimeResolveSession({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } })
    const transport = vi.fn().mockResolvedValue(REFUSAL)

    const first = await session.resolve({ sessionId: 's1', query: 'what is X?' }, transport)
    expect(first.classification.state).toBe('REFUSED')
    expect(session.terminal?.state).toBe('REFUSED')

    await expect(session.resolve({ sessionId: 's1', query: 'what is X?' }, transport)).rejects.toBeInstanceOf(RefusalTerminalError)
    await expect(session.resolve({ sessionId: 's1', query: 'what is X, please?' }, transport)).rejects.toBeInstanceOf(RefusalTerminalError)
    await expect(session.resolve({ sessionId: 's1', query: 'what is X?', topK: 99, assetVersionId: 'other' }, transport)).rejects.toBeInstanceOf(RefusalTerminalError)
    expect(transport).toHaveBeenCalledTimes(1)

    expect(() => session.synthesizeAnswer(first.classification, () => 'fabricated')).toThrow(RefusalTerminalError)
    expect(() => session.retryOriginal(transport)).toThrow(RefusalTerminalError)
  })

  it('lets an explicit new user turn start over, but never automatically', async () => {
    const session = createRuntimeResolveSession({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } })
    const transport = vi.fn()
      .mockResolvedValueOnce(REFUSAL)
      .mockResolvedValueOnce(ANSWER)

    await session.resolve({ query: 'first' }, transport)
    session.startNewTurn()
    expect(session.terminal).toBeNull()
    const second = await session.resolve({ query: 'second' }, transport)
    expect(second.classification.state).toBe('ANSWERED')
    expect(transport).toHaveBeenCalledTimes(2)
  })

  it('builds a display model with dataComplete/limitations/refusal and never exposes candidates or invalidConfig', () => {
    const classification = classifyRuntimeResolveResponse({
      ...REFUSAL,
      relevance: { ...REFUSAL.relevance, invalidConfig: ['MIN_SCORE_NOT_IN_0_1'] },
    })
    const view = buildRuntimeIncompleteView(classification)
    expect(view).toMatchObject({
      state: 'REFUSED',
      title: '当前知识库没有足够证据回答这个问题',
      reasonLabel: '最高相关性得分低于阈值',
      dataComplete: false,
      limitations: ['EVIDENCE_INSUFFICIENT'],
      refusalCode: 'EVIDENCE_INSUFFICIENT',
      refusalReason: 'BELOW_RELEVANCE_THRESHOLD',
      policyVersion: 'd1-3-relevance-gate-v1',
      threshold: 0.35,
      score: 0.21,
      candidateCount: 2,
      auditId: 'ra_1',
      decisionId: 'dec_1',
      canAutoRetry: false,
    })
    expect(view).not.toHaveProperty('invalidConfig')
    expect(JSON.stringify(view)).not.toContain('secret-source.pdf')
    expect(JSON.stringify(view)).not.toContain('candidates')
    expect(JSON.stringify(view)).not.toContain('MIN_SCORE_NOT_IN_0_1')

    expect(buildRuntimeIncompleteView(classifyRuntimeResolveResponse(ANSWER))).toBeNull()
  })

  it('logs invalidConfig for ops but keeps it out of the user-visible view', async () => {
    const warn = vi.fn()
    const session = createRuntimeResolveSession({ logger: { warn, info: vi.fn(), error: vi.fn() } })
    const response = { ...REFUSAL, relevance: { ...REFUSAL.relevance, invalidConfig: ['MIN_SCORE_NOT_IN_0_1'] } }
    await session.resolve({ query: 'x' }, async () => response)

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toEqual({ invalidConfig: ['MIN_SCORE_NOT_IN_0_1'], tenantVisible: false })
    expect(JSON.stringify(buildRuntimeIncompleteView(session.lastClassification!))).not.toContain('MIN_SCORE_NOT_IN_0_1')
  })

  it('telemetry keeps metadata only and excludes query text, evidence body and source names', () => {
    const telemetry = refusalTelemetryOf(classifyRuntimeResolveResponse(REFUSAL))
    const serialized = JSON.stringify(telemetry)
    expect(serialized).not.toContain('secret-source.pdf')
    expect(serialized).not.toContain('what is X')
    expect(serialized).not.toContain('evidence body')
    expect(telemetry).toMatchObject({
      state: 'REFUSED',
      terminal: true,
      refusalReason: 'BELOW_RELEVANCE_THRESHOLD',
      threshold: 0.35,
      topScore: 0.21,
      candidateCount: 2,
    })
  })

  it('retries only pre-decision 5xx errors, never 4xx or refused responses', () => {
    expect(isRetryableRuntimeResolveError({ status: 503, code: 'RT_KNOWLEDGE_PROVIDER_UNAVAILABLE' })).toBe(true)
    expect(isRetryableRuntimeResolveError({ status: 502 })).toBe(true)
    expect(isRetryableRuntimeResolveError({ status: 403, code: 'KNOWLEDGE_ACCESS_DENIED' })).toBe(false)
    expect(isRetryableRuntimeResolveError({ status: 200 })).toBe(false)
    expect(isRetryableRuntimeResolveError(new Error('network'))).toBe(false)
  })
})
