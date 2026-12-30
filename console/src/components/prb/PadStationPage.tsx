import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, History, LogOut, QrCode, RefreshCw, Search, ShieldAlert, XCircle } from 'lucide-react'
import { ApiError } from '@/api'

export interface PadSessionInfo {
  sessionId: string
  tenantId: string
  stationId: string
  stationName?: string
  userId: string
  expiresAt: string
  idleTimeoutSeconds?: number
  /** PR-B Phase 2：受服务端 PAD_WORKSTATION_ENHANCED_ENABLED（默认 OFF）控制的工位交互增强开关 */
  enhancedUxEnabled?: boolean
}

interface RecentScanEntry {
  input: string
  queryKind: PadQueryKind
  status: PadStationQueryResult['status']
  at: string
}

const PAD_ERROR_GUIDANCE: Readonly<Record<string, string>> = Object.freeze({
  PAD_DISABLED: '工位查询面已由 Kill-Switch 关闭，请联系管理员确认维护窗口。',
  PAD_WECOM_SSO_REQUIRED: '当前环境要求使用企业微信 SSO 真人登录态换取工位会话，请重新登录后重试。',
  PAD_STATION_NOT_REGISTERED: '该工位号未登记或已停用，请核对工位铭牌或联系班组长登记。',
  PAD_STATION_MISMATCH: '扫码载荷绑定的工位与当前登录工位不一致，请切换对应工位后再试。',
  PAD_SESSION_IDLE_EXPIRED: '工位会话已超过 30 分钟空闲超时并自动清理，请重新绑定工位。',
  PAD_SESSION_EXPIRED: '工位会话已达 8 小时上限，请重新通过企业微信 SSO 绑定工位。',
  PAD_SESSION_REVOKED: '当前工位会话已被吊销，请重新登录。',
})

const QUERY_KIND_OPTIONS: ReadonlyArray<{ value: PadQueryKind; label: string; shortLabel: string }> = Object.freeze([
  { value: 'work_order_kitting_rework', label: '工单查齐套 + 查返修', shortLabel: '齐套 + 返修' },
  { value: 'kitting_check', label: '仅查齐套（ERP 只读）', shortLabel: '仅查齐套' },
  { value: 'rework_history', label: '仅查返修/质量（QMS 只读）', shortLabel: '仅查返修' },
])

export interface PadStationQueryResult {
  schemaVersion: 'eaagp.pad-station-result/v1'
  requestId: string
  stationId: string
  executionEngine: 'builtin-readonly-orchestrator' | 'pr-a-dag-runner'
  durationMs: number
  sources: {
    erp: { adapterMode: 'mock' | 'real' | 'unavailable'; fixture: string | null }
    qms: { adapterMode: 'mock' | 'mysql' | 'unavailable' }
  }
  status: 'OK' | 'PARTIAL_DEGRADED' | 'NOT_FOUND'
  degradedReasons: Array<{ source: 'erp' | 'qms'; code: string; safeMessage: string }>
  kitting: {
    workOrderNo: string
    productCode: string
    workOrderStatus: string
    line: string | null
    qty: number
    materialListGenerated: boolean
    kitted: boolean
    totals: { requiredQty: number; availableQty: number; shortQty: number }
    shortages: Array<{ materialCode: string; requiredQty: number; availableQty: number; shortQty: number }>
  } | null
  rework: {
    productNo: string
    batch: string | null
    total: number
    records: Array<{
      recordId: string
      defectType: string | null
      description: string
      batch: string | null
      inspectionResult: string | null
      eightDFormNo: string | null
      redressFormNo: string | null
      badAmount: number | null
      createdAt: string | null
    }>
  } | null
  auditTrace: {
    requestId: string
    routeDecisionId: string | null
    runtimeActor: null
    toolDecisions: Array<{ source: 'erp' | 'qms'; toolName: string; decisionId: string; effect: 'PERMIT' | 'DENY'; auditEventId: string | null }>
  }
}

export type PadQueryKind = 'work_order_kitting_rework' | 'kitting_check' | 'rework_history'

async function padRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('x-requested-with', 'eaagp-pad')
  if (init.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  const res = await fetch(path, { ...init, headers, credentials: 'same-origin' })
  if (!res.ok) {
    let code = `HTTP_${res.status}`
    let message = `HTTP ${res.status}`
    try {
      const body = await res.json()
      if (body?.error?.code) code = String(body.error.code)
      if (body?.error?.message) message = String(body.error.message)
    } catch {
      /* ignore parse error */
    }
    throw new ApiError(message, code)
  }
  return (await res.json()) as T
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pad-${crypto.randomUUID()}`
  }
  return `pad-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
}

export default function PadStationPage() {
  const [session, setSession] = useState<PadSessionInfo | null>(null)
  const [loadingSession, setLoadingSession] = useState(true)
  const [bindStationInput, setBindStationInput] = useState('')
  const [scanInput, setScanInput] = useState('')
  const [queryKind, setQueryKind] = useState<PadQueryKind>('work_order_kitting_rework')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<PadStationQueryResult | null>(null)
  const [errorState, setErrorState] = useState<{ code: string; message: string } | null>(null)
  const [recentScans, setRecentScans] = useState<RecentScanEntry[]>([])
  const [lastQueryInput, setLastQueryInput] = useState<string | null>(null)
  const scanInputRef = useRef<HTMLInputElement>(null)

  const loadSession = useCallback(async () => {
    setLoadingSession(true)
    try {
      const data = await padRequest<PadSessionInfo>('/api/v1/pad/session', { method: 'GET' })
      setSession(data)
      setErrorState(null)
    } catch (err) {
      setSession(null)
      if (err instanceof ApiError && err.code !== 'PAD_TOKEN_REQUIRED' && err.code !== 'HTTP_401') {
        setErrorState({ code: err.code, message: err.message })
      }
    } finally {
      setLoadingSession(false)
    }
  }, [])

  useEffect(() => {
    void loadSession()
  }, [loadSession])

  const bindStation = async (event: React.FormEvent) => {
    event.preventDefault()
    const stationId = bindStationInput.trim()
    if (!stationId) return
    setErrorState(null)
    try {
      const created = await padRequest<PadSessionInfo>('/api/v1/pad/session', {
        method: 'POST',
        body: JSON.stringify({ stationId }),
      })
      setSession(created)
      setResult(null)
      window.setTimeout(() => scanInputRef.current?.focus(), 50)
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorState({ code: err.code, message: err.message })
      } else {
        setErrorState({ code: 'PAD_BIND_ERROR', message: '工位绑定失败，请检查权限或重试' })
      }
    }
  }

  const runQuery = async (rawInput: string, targetKind: PadQueryKind = queryKind) => {
    const raw = rawInput.trim()
    if (!raw || !session) return
    setSubmitting(true)
    setErrorState(null)
    setLastQueryInput(raw)

    const isSignedQr = raw.startsWith('eaagp://pad/v1?p=')
    const payload = isSignedQr
      ? { queryKind: targetKind, scanSource: 'signed_qr', signedQrToken: raw, stationId: session.stationId }
      : targetKind === 'rework_history'
        ? { queryKind: targetKind, scanSource: 'physical_barcode', productNo: raw, stationId: session.stationId }
        : { queryKind: targetKind, scanSource: 'physical_barcode', workOrderNo: raw, stationId: session.stationId }

    try {
      const data = await padRequest<PadStationQueryResult>('/api/v1/pad/station-queries/execute', {
        method: 'POST',
        headers: { 'Idempotency-Key': makeIdempotencyKey() },
        body: JSON.stringify(payload),
      })
      setResult(data)
      setScanInput('')
      if (!isSignedQr) {
        setRecentScans((prev) => [
          { input: raw, queryKind: targetKind, status: data.status, at: new Date().toLocaleTimeString('zh-CN', { hour12: false }) },
          ...prev.filter((item) => !(item.input === raw && item.queryKind === targetKind)),
        ].slice(0, 5))
      }
    } catch (err) {
      setResult(null)
      if (err instanceof ApiError) {
        if (err.code === 'PAD_SESSION_IDLE_EXPIRED' || err.code === 'PAD_SESSION_EXPIRED' || err.code === 'PAD_SESSION_REVOKED') {
          setSession(null)
          setRecentScans([])
          setLastQueryInput(null)
          try { window.sessionStorage.clear() } catch { /* ignore */ }
        }
        setErrorState({ code: err.code, message: err.message })
      } else {
        setErrorState({ code: 'PAD_QUERY_ERROR', message: '工位查询异常，请重试' })
      }
    } finally {
      setSubmitting(false)
      scanInputRef.current?.focus()
    }
  }

  const executeScan = async (event: React.FormEvent) => {
    event.preventDefault()
    await runQuery(scanInput, queryKind)
  }

  const handleLogout = async () => {
    try {
      await padRequest('/api/v1/pad/logout', { method: 'POST', body: '{}' })
    } catch {
      /* clear local state even if already expired */
    }
    setSession(null)
    setResult(null)
    setScanInput('')
    setRecentScans([])
    setLastQueryInput(null)
    setErrorState(null)
    try { window.sessionStorage.clear() } catch { /* ignore */ }
  }

  const isMock = result
    ? result.sources.erp.adapterMode === 'mock' || result.sources.qms.adapterMode === 'mock'
    : false
  const enhancedUx = session?.enhancedUxEnabled === true
  const errorHint = errorState ? PAD_ERROR_GUIDANCE[errorState.code] ?? null : null

  return (
    <div data-surface="pad" style={{ minHeight: '100vh', background: '#f8fafc', color: '#0f172a', padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', background: '#0f172a', color: '#fff', borderRadius: '10px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <QrCode size={22} />
          <div>
            <strong style={{ fontSize: '18px' }}>产线工位只读扫码查询（/pad）</strong>
            <div style={{ fontSize: '12px', color: '#cbd5e1' }}>
              {session ? `租户：${session.tenantId} · 工位：${session.stationId} · 操作员：${session.userId}` : '最小只读权限 · 无写路径'}
            </div>
          </div>
        </div>
        {session && (
          <button
            type="button"
            onClick={handleLogout}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: '6px', padding: '8px 14px', cursor: 'pointer', fontWeight: 600 }}
          >
            <LogOut size={16} /> 退出登录
          </button>
        )}
      </header>

      {isMock && (
        <div role="status" data-testid="pad-mock-banner" style={{ background: '#fef3c7', border: '2px solid #f59e0b', color: '#92400e', padding: '10px 14px', borderRadius: '8px', marginBottom: '14px', fontWeight: 700 }}>
          MOCK 数据模式提示：当前 ERP/QMS 处于离线模拟夹具模式（fixture: {result?.sources.erp.fixture ?? 'mock'}），非生产实时数据。
        </div>
      )}

      {errorState && (
        <div role="alert" data-testid="pad-error-banner" style={{ background: '#fee2e2', border: '1px solid #ef4444', color: '#991b1b', padding: '12px 16px', borderRadius: '8px', marginBottom: '14px', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
            <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <div><strong>{errorState.code}</strong>：{errorState.message}</div>
              {errorHint && (
                <div data-testid="pad-error-guidance" style={{ fontSize: '13px', marginTop: '4px', color: '#7f1d1d' }}>
                  处理建议：{errorHint}
                </div>
              )}
            </div>
          </div>
          {enhancedUx && session && lastQueryInput && (
            <button
              type="button"
              data-testid="pad-error-retry-btn"
              disabled={submitting}
              onClick={() => void runQuery(lastQueryInput, queryKind)}
              style={{ display: 'flex', alignItems: 'center', gap: '4px', background: '#991b1b', color: '#fff', border: 'none', borderRadius: '6px', padding: '8px 12px', cursor: 'pointer', fontWeight: 600, flexShrink: 0 }}
            >
              <RefreshCw size={14} /> 重试上次查询
            </button>
          )}
        </div>
      )}

      {loadingSession ? (
        <div style={{ padding: '24px', textAlign: 'center' }}>正在检查工位会话…</div>
      ) : !session ? (
        <form onSubmit={bindStation} style={{ maxWidth: '480px', margin: '32px auto', background: '#fff', padding: '24px', borderRadius: '12px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
          <h2 style={{ marginTop: 0, fontSize: '18px' }}>绑定已登记工位并进入只读会话</h2>
          <p style={{ fontSize: '13px', color: '#475569' }}>使用企业微信 SSO 换取独立 <code>mfg-pad-ro</code> 只读工位会话（8 小时上限 / 30 分钟空闲超时）。</p>
          <input
            type="text"
            value={bindStationInput}
            onChange={(e) => setBindStationInput(e.target.value)}
            placeholder="输入已登记工位号（如 LINE1-ST01）"
            aria-label="工位号"
            style={{ width: '100%', padding: '12px', fontSize: '16px', borderRadius: '8px', border: '1px solid #cbd5e1', marginBottom: '12px', boxSizing: 'border-box' }}
          />
          <button
            type="submit"
            style={{ width: '100%', padding: '12px', fontSize: '16px', fontWeight: 700, background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
          >
            绑定工位
          </button>
        </form>
      ) : (
        <div>
          {enhancedUx && (
            <div data-testid="pad-enhanced-bar" style={{ display: 'grid', gap: '10px', marginBottom: '14px' }}>
              <div data-testid="pad-session-meta" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', padding: '10px 14px', borderRadius: '8px', fontSize: '13px' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
                  <Clock size={15} /> 会话有效至：{session.expiresAt} · 空闲超时：{Math.round((session.idleTimeoutSeconds ?? 1800) / 60)} 分钟
                </span>
                <span>只读工位增强态 · 严格遵守 mfg-pad-ro 零写权限边界</span>
              </div>
              <div data-testid="pad-touch-mode-bar" role="group" aria-label="触控快捷模式切换" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {QUERY_KIND_OPTIONS.map((opt) => {
                  const selected = queryKind === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`pad-mode-pill-${opt.value}`}
                      aria-pressed={selected}
                      onClick={() => setQueryKind(opt.value)}
                      style={{
                        minHeight: '48px',
                        padding: '10px 18px',
                        borderRadius: '10px',
                        border: selected ? '2px solid #0f766e' : '1px solid #cbd5e1',
                        background: selected ? '#ccfbf1' : '#fff',
                        color: selected ? '#115e59' : '#334155',
                        fontWeight: 700,
                        fontSize: '15px',
                        cursor: 'pointer',
                      }}
                    >
                      {opt.shortLabel}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <form onSubmit={executeScan} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', background: '#fff', padding: '16px', borderRadius: '10px', marginBottom: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
            <select
              value={queryKind}
              onChange={(e) => setQueryKind(e.target.value as PadQueryKind)}
              aria-label="查询类型"
              style={{ padding: '12px', fontSize: '15px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
            >
              {QUERY_KIND_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <input
              ref={scanInputRef}
              type="text"
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              placeholder="扫描工单条码 / 平台 Signed QR / 输入工单号后回车"
              aria-label="扫码输入"
              autoFocus
              style={{ flex: 1, minWidth: '240px', padding: '12px', fontSize: '16px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
            />
            <button
              type="submit"
              disabled={submitting}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '12px 20px', fontSize: '16px', fontWeight: 700, background: '#0f766e', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', minHeight: '48px' }}
            >
              <Search size={18} /> {submitting ? '查询中…' : '立即查询'}
            </button>
          </form>

          {enhancedUx && recentScans.length > 0 && (
            <div data-testid="pad-recent-scans" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '14px', padding: '10px 14px', background: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '13px', fontWeight: 600, color: '#475569' }}>
                <History size={15} /> 最近扫码（仅内存，退出即清）：
              </span>
              {recentScans.map((entry) => (
                <button
                  key={`${entry.queryKind}-${entry.input}`}
                  type="button"
                  data-testid={`pad-recent-item-${entry.input}`}
                  disabled={submitting}
                  onClick={() => {
                    setQueryKind(entry.queryKind)
                    void runQuery(entry.input, entry.queryKind)
                  }}
                  style={{ padding: '6px 12px', borderRadius: '999px', border: '1px solid #94a3b8', background: '#f8fafc', color: '#0f172a', fontSize: '13px', cursor: 'pointer', fontWeight: 600 }}
                >
                  {entry.input} ({entry.status})
                </button>
              ))}
            </div>
          )}

          {result && (
            <div data-testid="pad-query-result" style={{ display: 'grid', gap: '14px' }}>
              {result.status === 'PARTIAL_DEGRADED' && (
                <div role="alert" data-testid="pad-degraded-banner" style={{ background: '#fef9c3', border: '2px solid #eab308', color: '#854d0e', padding: '14px 16px', borderRadius: '10px', display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                  <AlertTriangle size={22} />
                  <div>
                    <strong>部分数据源降级（PARTIAL_DEGRADED）— 失败区块不可视为 0</strong>
                    <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
                      {result.degradedReasons.map((d, i) => (
                        <li key={i}>[{d.source.toUpperCase()}] {d.code}：{d.safeMessage}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {result.status === 'NOT_FOUND' && (
                <div data-testid="pad-not-found" style={{ background: '#fff', padding: '20px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '16px' }}>
                  未找到对应工单或质量记录（NOT_FOUND）。
                </div>
              )}

              {result.kitting && (
                <section style={{ background: '#fff', padding: '18px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      {result.kitting.kitted
                        ? <CheckCircle2 size={28} color="#16a34a" />
                        : <XCircle size={28} color="#dc2626" />}
                      <strong style={{ fontSize: '22px', color: result.kitting.kitted ? '#15803d' : '#b91c1c' }}>
                        {result.kitting.kitted ? '已齐套' : `缺料（缺口 ${result.kitting.totals.shortQty}）`}
                      </strong>
                    </div>
                    <span style={{ fontSize: '13px', color: '#475569' }}>
                      工单：{result.kitting.workOrderNo} · 料号：{result.kitting.productCode} · 数量：{result.kitting.qty}
                    </span>
                  </div>
                  {result.kitting.shortages.length > 0 && (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
                      <thead>
                        <tr style={{ background: '#f1f5f9', textAlign: 'left' }}>
                          <th style={{ padding: '8px' }}>缺料编码</th>
                          <th style={{ padding: '8px' }}>应发</th>
                          <th style={{ padding: '8px' }}>可用</th>
                          <th style={{ padding: '8px' }}>缺口</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.kitting.shortages.map((s) => (
                          <tr key={s.materialCode} style={{ borderTop: '1px solid #e2e8f0' }}>
                            <td style={{ padding: '8px', fontWeight: 600 }}>{s.materialCode}</td>
                            <td style={{ padding: '8px' }}>{s.requiredQty}</td>
                            <td style={{ padding: '8px' }}>{s.availableQty}</td>
                            <td style={{ padding: '8px', color: '#dc2626', fontWeight: 700 }}>{s.shortQty}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              )}

              {result.rework && (
                <section style={{ background: '#fff', padding: '18px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <h3 style={{ marginTop: 0 }}>QMS 返修与 8D 记录（{result.rework.productNo} · 共 {result.rework.total} 条）</h3>
                  {result.rework.records.length === 0 ? (
                    <div style={{ color: '#475569' }}>该料号暂无历史返修记录。</div>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
                      <thead>
                        <tr style={{ background: '#f1f5f9', textAlign: 'left' }}>
                          <th style={{ padding: '8px' }}>记录号</th>
                          <th style={{ padding: '8px' }}>缺陷类型</th>
                          <th style={{ padding: '8px' }}>描述</th>
                          <th style={{ padding: '8px' }}>8D 单号</th>
                          <th style={{ padding: '8px' }}>不良数</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.rework.records.map((r) => (
                          <tr key={r.recordId} style={{ borderTop: '1px solid #e2e8f0' }}>
                            <td style={{ padding: '8px' }}>{r.recordId}</td>
                            <td style={{ padding: '8px' }}>{r.defectType ?? '-'}</td>
                            <td style={{ padding: '8px' }}>{r.description}</td>
                            <td style={{ padding: '8px' }}>{r.eightDFormNo ?? '-'}</td>
                            <td style={{ padding: '8px' }}>{r.badAmount ?? '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
