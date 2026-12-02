import { buildRuntimeIncompleteView, type RuntimeResolveClassification } from '@/lib/runtimeRefusal'

/**
 * D1-3 消费方展示：独立「证据不足 / 无权限 / 服务不可用」状态。
 *
 * 契约：docs/contracts/d1-3-agent-refusal-termination.md §5。
 * - 展示 `dataComplete=false`、`limitations`、`refusal` 的策略/阈值/得分；
 * - 不展示候选来源/正文，不展示 `invalidConfig`（只进日志/监控），不提供自动重试按钮；
 * - `PROVIDER_DENIED` / `KNOWLEDGE_PROVIDER_UNAVAILABLE` 与「证据不足」分开呈现。
 */
export default function KnowledgeRefusalNotice({ classification }: { classification: RuntimeResolveClassification }) {
  const view = buildRuntimeIncompleteView(classification)
  if (!view) return null

  return (
    <section
      className={`knowledge-refusal knowledge-refusal--${view.state.toLowerCase()}`}
      data-state={view.state}
      data-complete={String(view.dataComplete)}
      role="status"
      aria-live="polite"
    >
      <h3>{view.title}</h3>
      <p>{view.reasonLabel}</p>
      <dl>
        <div>
          <dt>完整性</dt>
          <dd>dataComplete=false（证据不完整）</dd>
        </div>
        <div>
          <dt>limitations</dt>
          <dd>{view.limitations.length > 0 ? view.limitations.join('、') : '无'}</dd>
        </div>
      </dl>
      <details>
        <summary>技术信息</summary>
        <dl>
          {view.refusalCode && (
            <div>
              <dt>refusal.code</dt>
              <dd>{view.refusalCode}</dd>
            </div>
          )}
          {view.refusalReason && (
            <div>
              <dt>refusal.reason</dt>
              <dd>{view.refusalReason}</dd>
            </div>
          )}
          {view.policyVersion && (
            <div>
              <dt>policyVersion</dt>
              <dd>{view.policyVersion}</dd>
            </div>
          )}
          {view.threshold !== null && (
            <div>
              <dt>threshold</dt>
              <dd>{view.threshold}</dd>
            </div>
          )}
          {view.score !== null && (
            <div>
              <dt>topScore</dt>
              <dd>{view.score}</dd>
            </div>
          )}
          {view.candidateCount !== null && (
            <div>
              <dt>candidateCount</dt>
              <dd>{view.candidateCount}</dd>
            </div>
          )}
          {view.auditId && (
            <div>
              <dt>auditId</dt>
              <dd>{view.auditId}</dd>
            </div>
          )}
          {view.decisionId && (
            <div>
              <dt>decisionId</dt>
              <dd>{view.decisionId}</dd>
            </div>
          )}
        </dl>
      </details>
      <p>请补充限定条件或换一种问法后重新提问；系统不会自动重试，也不会改写问题。</p>
    </section>
  )
}
