import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { classifyRuntimeResolveResponse } from '@/lib/runtimeRefusal'
import KnowledgeRefusalNotice from './KnowledgeRefusalNotice'

const refusalResponse = {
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
    invalidConfig: ['MIN_SCORE_NOT_IN_0_1'],
  },
  auditId: 'ra_1',
  decisionId: 'dec_1',
}

describe('KnowledgeRefusalNotice', () => {
  it('renders an independent evidence-insufficient state with dataComplete/limitations/refusal', () => {
    const { container } = render(<KnowledgeRefusalNotice classification={classifyRuntimeResolveResponse(refusalResponse)} />)

    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'REFUSED')
    expect(screen.getByRole('status')).toHaveAttribute('data-complete', 'false')
    expect(screen.getByText('当前知识库没有足够证据回答这个问题')).toBeInTheDocument()
    expect(screen.getByText('最高相关性得分低于阈值')).toBeInTheDocument()
    expect(screen.getByText('dataComplete=false（证据不完整）')).toBeInTheDocument()
    expect(screen.getAllByText('EVIDENCE_INSUFFICIENT').length).toBeGreaterThan(0)
    expect(screen.getByText('BELOW_RELEVANCE_THRESHOLD')).toBeInTheDocument()
    expect(screen.getByText('d1-3-relevance-gate-v1')).toBeInTheDocument()
    expect(screen.getByText('0.35')).toBeInTheDocument()
    expect(screen.getByText('0.21')).toBeInTheDocument()
    expect(screen.getByText('ra_1')).toBeInTheDocument()
    expect(screen.getByText('dec_1')).toBeInTheDocument()

    // 不提供自动重试按钮；不展示候选来源/正文；invalidConfig 只进日志/监控。
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(container.textContent).not.toContain('secret-source.pdf')
    expect(container.textContent).not.toContain('MIN_SCORE_NOT_IN_0_1')
    expect(container.textContent).toContain('不会自动重试')
  })

  it('distinguishes provider denial and provider unavailability from evidence-insufficient', () => {
    const denied = classifyRuntimeResolveResponse({ dataComplete: false, limitations: ['PROVIDER_DENIED'], refusal: null, items: [] })
    const deniedRender = render(<KnowledgeRefusalNotice classification={denied} />)
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'PROVIDER_DENIED')
    expect(screen.getByText('当前主体无权访问所需知识证据')).toBeInTheDocument()
    deniedRender.unmount()

    const unavailable = classifyRuntimeResolveResponse({ dataComplete: false, limitations: ['KNOWLEDGE_PROVIDER_UNAVAILABLE'], refusal: null, items: [] })
    render(<KnowledgeRefusalNotice classification={unavailable} />)
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'PROVIDER_UNAVAILABLE')
    expect(screen.getByText('知识服务暂时不可用，证据不完整')).toBeInTheDocument()
  })

  it('renders nothing for a complete answer', () => {
    const { container } = render(
      <KnowledgeRefusalNotice classification={classifyRuntimeResolveResponse({ dataComplete: true, items: [], limitations: [], refusal: null })} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
