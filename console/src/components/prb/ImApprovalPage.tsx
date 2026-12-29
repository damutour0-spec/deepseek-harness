import { useCallback, useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react'
import { ApiError, get, post } from '@/api'
import {
  approvalEligibility,
  approvalProgress,
  REJECT_REASON_MIN,
  type ApprovalDetail,
  type DecisionResult,
  type SessionIdentity,
} from '@/components/platform/sec-approval-logic'

export default function ImApprovalPage() {
  const { approvalId = '' } = useParams<{ approvalId: string }>()
  const [searchParams] = useSearchParams()
  const lt = searchParams.get('lt') ?? ''

  const [identity, setIdentity] = useState<SessionIdentity | null>(null)
  const [detail, setDetail] = useState<ApprovalDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [decisionResult, setDecisionResult] = useState<DecisionResult | null>(null)

  const loadApproval = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (lt) {
        await get(`/api/v1/im/deep-links/verify?approvalId=${encodeURIComponent(approvalId)}&lt=${encodeURIComponent(lt)}`)
      }
      const [me, approval] = await Promise.all([
        get<SessionIdentity>('/auth/me'),
        get<ApprovalDetail>(`/api/v1/approvals/${encodeURIComponent(approvalId)}`),
      ])
      setIdentity(me)
      setDetail(approval)
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`)
      } else {
        setError('审批单加载失败或深链校验未通过')
      }
    } finally {
      setLoading(false)
    }
  }, [approvalId, lt])

  useEffect(() => {
    void loadApproval()
  }, [loadApproval])

  const submitDecision = async (decision: 'APPROVE' | 'REJECT') => {
    if (!detail) return
    if (decision === 'REJECT' && reason.trim().length < REJECT_REASON_MIN) {
      setError(`拒绝理由至少需要 ${REJECT_REASON_MIN} 个字符`)
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const nonceRes = await post<{ nonce: string }>(`/api/v1/approvals/${encodeURIComponent(detail.approvalId)}/decision-nonce`, {})
      const res = await post<DecisionResult>(`/api/v1/approvals/${encodeURIComponent(detail.approvalId)}/decide`, {
        decision,
        nonce: nonceRes.nonce,
        expectedPayloadHash: detail.payloadHashExpected,
        reason: reason.trim() || (decision === 'APPROVE' ? 'IM Mode A 内网确认通过' : ''),
      })
      setDecisionResult(res)
      await loadApproval()
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`)
      } else {
        setError('提交审批决策失败')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const progress = detail ? approvalProgress(detail) : null
  const eligibility = detail ? approvalEligibility(detail, identity?.userId) : null

  return (
    <div data-surface="im-approval" style={{ maxWidth: '720px', margin: '24px auto', padding: '20px', fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: '20px', marginBottom: '6px' }}>SEC v2 内网审批确认（Mode A 零旁路）</h1>
      <p style={{ fontSize: '13px', color: '#475569', marginTop: 0 }}>
        审批单号：<code>{approvalId}</code> · 真实 Human SSO + 四眼防自审 + 一次性 Nonce
      </p>

      {error && (
        <div role="alert" style={{ background: '#fee2e2', border: '1px solid #ef4444', color: '#991b1b', padding: '12px', borderRadius: '8px', marginBottom: '12px', display: 'flex', gap: '8px', alignItems: 'center' }}>
          <ShieldAlert size={18} />
          <span>{error}</span>
        </div>
      )}

      {decisionResult && (
        <div role="status" style={{ background: '#dcfce7', border: '1px solid #22c55e', color: '#166534', padding: '12px', borderRadius: '8px', marginBottom: '12px' }}>
          已提交决策：{decisionResult.decision} · 当前状态：{decisionResult.status}（进度 {decisionResult.approvalsReceived}/{decisionResult.requiredApproverCount}）
        </div>
      )}

      {loading ? (
        <div>正在验证深链并加载 SEC v2 审批详情…</div>
      ) : detail && progress && eligibility ? (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '18px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '14px', marginBottom: '14px' }}>
            <div><strong>类型：</strong>{detail.kind}</div>
            <div><strong>状态：</strong>{detail.status}</div>
            <div><strong>四眼进度：</strong>{progress.distinctLabel}（{progress.secondApproverRequired ? '待第二位审批人' : '已满足'}）</div>
            <div><strong>载荷校验：</strong>{detail.payloadHashResult}</div>
            <div style={{ gridColumn: '1 / -1' }}><strong>expectedPayloadHash：</strong><code>{detail.payloadHashExpected ?? '-'}</code></div>
          </div>

          {eligibility.blockers.length > 0 && (
            <div data-testid="approval-blockers" style={{ background: '#fef3c7', border: '1px solid #f59e0b', color: '#92400e', padding: '12px', borderRadius: '8px', marginBottom: '14px' }}>
              <strong>当前无法投票：</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
                {eligibility.blockers.map((b) => (
                  <li key={b.code}>[{b.code}] {b.message}</li>
                ))}
              </ul>
            </div>
          )}

          <div style={{ marginBottom: '14px' }}>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>审批意见（拒绝时必填，至少 {REJECT_REASON_MIN} 字）</label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
            />
          </div>

          <div style={{ display: 'flex', gap: '10px' }}>
            <button
              type="button"
              disabled={!eligibility.canDecide || submitting}
              onClick={() => submitDecision('APPROVE')}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '10px 18px', borderRadius: '8px', border: 'none', background: eligibility.canDecide ? '#16a34a' : '#94a3b8', color: '#fff', fontWeight: 700, cursor: eligibility.canDecide ? 'pointer' : 'not-allowed' }}
            >
              <CheckCircle2 size={16} /> 同意（APPROVE）
            </button>
            <button
              type="button"
              disabled={!eligibility.canDecide || submitting}
              onClick={() => submitDecision('REJECT')}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '10px 18px', borderRadius: '8px', border: 'none', background: eligibility.canDecide ? '#dc2626' : '#94a3b8', color: '#fff', fontWeight: 700, cursor: eligibility.canDecide ? 'pointer' : 'not-allowed' }}
            >
              <XCircle size={16} /> 拒绝（REJECT）
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
