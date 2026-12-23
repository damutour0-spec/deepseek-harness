// EAAGP-P1E305-OBSERVABILITY / OBS-4（task-23）：治理会话列表页 + 详情页（人类只读）。
//
// 数据来源：OBS-3 只读端点（HEAD 8f963ce）
//   GET /api/v1/tenants/:tenantId/sessions
//   GET /api/v1/tenants/:tenantId/sessions/:sessionId
// 契约：docs/contracts/session-observability.md
//   §3 列表 DTO / §4 详情 DTO / §4.2 9 类信息 / §5 执行证据 / §6 缺失语义（null + reason）
//
// 硬约束：
//   1. 只读：页面不提供任何创建/装载/终止/写操作入口。
//   2. 不伪造：缺失字段显示「未记录」+ 后端 reason；无数据不补默认值。
//   3. 装载报告（现网 evidence.loaded，兼容历史 evidence.loadReport）中的节点本地路径只折叠为
//      「证据附注」（localPathNote），不作为数据来源或主字段。
//   4. 执行证据只渲染 task_run.result.events 的摘要，不请求原始事件全量；DSH runtime session
//      不从 events.sessionId 推断（实测该值为 taskId）。
//   5. P11：Assigned ≠ Loaded。绿色 Ready 只由 skillLoad 装载报告（evidence.loaded，
//      兼容历史 evidence.loadReport）支撑；列表 DTO 没有该报告，不把 session.status 计为 Ready。
//   6. 展开的签名 Manifest 原文在渲染前深度替换装载密钥（nonce / leaseNonce），不回显原值。
import { Fragment, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, Link2, LogIn, RefreshCw, ShieldAlert, TerminalSquare } from 'lucide-react'
import { Metrics, PageHeading } from './PlatformCommon'
import { EmptyBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { AttestationHealthBadge } from './AttestationHealthBadge'
import { describeAttestationHealth, isAttestationNotRecordedMissing } from '@/types/attestationHealth'
import { formatDateTime, REDACTED_NONCE, redactManifestNonce, shortDigest } from './market-utils'
import { get } from '@/api'
import {
  SESSION_STATUS_OPTIONS,
  SessionApiError,
  requestSessionApi,
  sessionDetailPath,
  sessionListPath,
} from './sessionObservabilityApi'
import type {
  MissingEntry,
  SessionAsset,
  SessionAssetDependency,
  SessionAuthorization,
  SessionDetail,
  SessionExecutionEvidence,
  SessionLifecycleEntry,
  SessionListResponse,
  SessionLoadFailure,
  SessionLoadItem,
  SessionNode,
  SessionSkillLoad,
  SessionTask,
  SessionTraceability,
} from '@/types/sessionObservability'
import { deliveryProjection, failureReasonText, missingReasonLabel, resourceAvailabilityGaps, statusTone } from '@/types/sessionObservability'
import type { DeliveryProjection, StatusDomain } from '@/types/sessionObservability'
import '@/session-observability.css'

const NOT_RECORDED = '未记录'
const LIST_LIMIT = 100

type TenantOption = { tenantId: string; isDefault?: boolean; code?: string | null; name?: string | null }
type TenantListResponse = { items?: TenantOption[] }
type MeResponse = { userId?: string; defaultTenantId?: string | null; tenantIds?: string[] }

type SessionQueryState<T> = {
  data: T | null
  loading: boolean
  error: SessionApiError | null
  reload: () => void
}

type QueryResult<T> = { key: string; path: string; data: T | null; error: SessionApiError | null }

/** 本地只读请求 hook：保留 SessionApiError（含 401/403/404/5xx），页面自行渲染错误态。
 *  状态按 path+tick 键控派生，避免在 effect 内同步 setState；重载时保留旧数据直到新响应返回。 */
function useSessionQuery<T>(path: string | null): SessionQueryState<T> {
  const [result, setResult] = useState<QueryResult<T> | null>(null)
  const [tick, setTick] = useState(0)
  const key = path ? `${tick}:${path}` : null

  useEffect(() => {
    if (!path || !key) return
    let cancelled = false
    requestSessionApi<T>(path)
      .then((value) => {
        if (!cancelled) setResult({ key, path, data: value, error: null })
      })
      .catch((reason: unknown) => {
        if (cancelled) return
        setResult({
          key,
          path,
          data: null,
          error: reason instanceof SessionApiError
            ? reason
            : new SessionApiError('client', null, 'UNKNOWN', reason instanceof Error ? reason.message : String(reason)),
        })
      })
    return () => { cancelled = true }
  }, [path, key])

  const data = path && result?.path === path ? result.data : null
  const error = key && result?.key === key ? result.error : null
  const loading = Boolean(path) && (!result || result.key !== key)

  return { data, loading, error, reload: () => setTick((value) => value + 1) }
}

function loginHref(): string {
  if (typeof window === 'undefined') return '/auth/wecom/login'
  const back = encodeURIComponent(window.location.pathname + window.location.search)
  return `/auth/wecom/login?redirect=${back}`
}

function orMissing(value: string | null | undefined): string {
  return value && value.trim() ? value : NOT_RECORDED
}

function jsonText(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2)
    return typeof text === 'string' ? text : String(value)
  } catch {
    return String(value)
  }
}

/**
 * 渲染签名 Manifest 原文前深度脱敏装载密钥，返回新值，不修改 DTO。
 * `nonce`（含 lease.nonce 与嵌套条目）走 UI-A 的 redactManifestNonce。
 * `leaseNonce` 是同一类装载密钥的等价键，按同一替换文案处理。空值保持原样。
 */
function redactObservabilityManifest(value: unknown): unknown {
  return redactLeaseNonceKey(redactManifestNonce(value))
}

function redactLeaseNonceKey(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactLeaseNonceKey(item))
  if (!value || typeof value !== 'object') return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key.toLowerCase() === 'leasenonce') {
      result[key] = item === undefined || item === null || item === '' ? item : REDACTED_NONCE
    } else {
      result[key] = redactLeaseNonceKey(item)
    }
  }
  return result
}

function reasonOf(missing: MissingEntry[], field: string, fallback: string): string {
  return missing.find((entry) => entry.field === field)?.reason ?? fallback
}

function ObsBadge({ value, domain = 'generic' }: { value: string | null | undefined; domain?: StatusDomain }) {
  const text = value && value.trim() ? value : NOT_RECORDED
  return <span className={`platform-status platform-status--${statusTone(value, domain)}`}><i />{text}</span>
}

function ProjectionBadge({ projection }: { projection: DeliveryProjection }) {
  return <span className="obs-projection" data-projection={projection.kind} data-load-report={projection.supportedByLoadReport ? 'yes' : 'no'}>
    <span className={`platform-status platform-status--${projection.tone}`}><i />{projection.label}</span>
  </span>
}

/** 缺失项统一展示：后端 reason 原文 + 中文说明（不把 HTTP 错误码当 reason）。 */
function MissingNote({ reason }: { reason?: string | null }) {
  if (!reason) return null
  return <p className="obs-missing-note"><ShieldAlert size={12} /><strong>{NOT_RECORDED}</strong><code>{reason}</code><span>{missingReasonLabel(reason)}</span></p>
}

function NullSection({ label, reason }: { label: string; reason: string }) {
  return <div className="obs-null"><span>{label}</span><MissingNote reason={reason} /></div>
}

function ObsSection({ number, eyebrow, title, aside, children }: { number: number; eyebrow: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return <section className="obs-section" data-info={number}>
    <div className="section-heading">
      <div><span className="eyebrow">{eyebrow}</span><h3>{number}. {title}</h3></div>
      <code>{aside ?? `9 类信息 #${number}`}</code>
    </div>
    <div className="obs-section__body">{children}</div>
  </section>
}

function SessionErrorState({ error, onRetry, onBack }: { error: SessionApiError; onRetry?: () => void; onBack?: () => void }) {
  const config: Record<SessionApiError['kind'], { title: string; description: string }> = {
    unauthenticated: { title: '未登录或登录已过期（401）', description: '治理面要求人类身份（SSO / 企业微信会话）。重新登录后回到本页。' },
    forbidden: { title: '无权访问该租户（403）', description: '当前账号不是该租户成员，或缺少 mkt.session.read。跨租户访问会被拒绝；节点/服务身份不能访问本页面。' },
    not_found: { title: '会话不存在（404）', description: '会话不存在，或不属于当前租户。后端不会泄露其他租户会话的存在性。' },
    server: { title: '治理服务内部错误（5xx）', description: '缺数据不会返回 5xx；5xx 表示基础设施故障（DB 不可用、查询超时或内部异常），可稍后重试。' },
    client: { title: '请求被拒绝（4xx）', description: '请求参数或游标无效；请清除筛选后重试。' },
    network: { title: '治理服务不可达', description: '无法连接治理 API；请检查控制台代理、网络与登录态。' },
  }
  const meta = config[error.kind]
  return <div className="platform-error obs-error" role="alert">
    <AlertTriangle size={17} />
    <div>
      <strong>{meta.title}</strong>
      <p>{meta.description}</p>
      <p className="obs-error__meta">
        <code>{error.code}</code>
        {error.status !== null && <span>HTTP {error.status}</span>}
        {error.requestId && <span>requestId {error.requestId}</span>}
      </p>
      <p className="obs-error__message">{error.message}</p>
      <div className="obs-error__actions">
        {onRetry && <button className="button button--secondary button--small" onClick={onRetry}><RefreshCw size={13} />重试</button>}
        {onBack && <button className="button button--secondary button--small" onClick={onBack}><ArrowLeft size={13} />返回会话列表</button>}
        {error.kind === 'unauthenticated' && <a className="button button--primary button--small" href={loginHref()}><LogIn size={13} />重新登录</a>}
      </div>
    </div>
  </div>
}

function CapabilityGroups({ authorization }: { authorization: SessionAuthorization }) {
  const groups: Array<{ label: string; values: string[] }> = [
    { label: 'skills', values: authorization.allowedCapabilities.skills },
    { label: 'tools', values: authorization.allowedCapabilities.tools },
    { label: 'contexts', values: authorization.allowedCapabilities.contexts },
    { label: 'dataScopes', values: authorization.allowedCapabilities.dataScopes },
  ]
  return <div className="obs-capabilities">
    {groups.map((group) => <div key={group.label}>
      <span className="eyebrow">{group.label}</span>
      <div className="chip-row">
        {group.values.length
          ? group.values.map((value) => <code key={value} className="ref-chip">{value}</code>)
          : <span className="hint">未声明</span>}
      </div>
    </div>)}
  </div>
}

function AssetTables({ assets, dependencies }: { assets: SessionAsset[]; dependencies: SessionAssetDependency[] }) {
  return <>
    {assets.length ? <div className="data-table-wrap obs-table-wrap">
      <table className="data-table obs-table">
        <thead><tr><th>assetId</th><th>assetVersionId</th><th>version</th><th>usageType</th><th>evaluationStatus</th><th>contentDigest</th></tr></thead>
        <tbody>
          {assets.map((asset) => <tr key={asset.assetVersionId}>
            <td className="mono" title={asset.assetId}>
              <span className="obs-cell-stack"><span>{orMissing(asset.name ?? asset.assetId)}</span><code>{asset.kind ?? asset.assetId}</code></span>
            </td>
            <td className="mono" title={asset.assetVersionId}>{shortDigest(asset.assetVersionId, 38)}</td>
            <td className="mono">{orMissing(asset.version)}</td>
            <td>{orMissing(asset.usageType)}</td>
            <td>{asset.evaluationStatus ? <ObsBadge value={asset.evaluationStatus} /> : <span className="hint">未记录</span>}</td>
            <td className="mono" title={asset.contentDigest ?? undefined}>{shortDigest(asset.contentDigest, 28)}</td>
          </tr>)}
        </tbody>
      </table>
    </div> : <p className="hint">assets 段存在但 asset 列表为空；不推断缺失 AssetVersion。</p>}
    <div className="obs-subhead">Capability Plugin 依赖（asset_dependencies）</div>
    {dependencies.length ? <div className="data-table-wrap obs-table-wrap">
      <table className="data-table obs-table">
        <thead><tr><th>sourceVersionId</th><th /><th>targetVersionId</th><th>relationType</th><th>required</th></tr></thead>
        <tbody>
          {dependencies.map((dependency, index) => <tr key={`${dependency.sourceVersionId}-${dependency.targetVersionId}-${index}`}>
            <td className="mono" title={dependency.sourceVersionId}>{shortDigest(dependency.sourceVersionId, 34)}</td>
            <td className="obs-arrow-cell"><ArrowRight size={13} /></td>
            <td className="mono" title={dependency.targetVersionId}>{shortDigest(dependency.targetVersionId, 34)}</td>
            <td className="mono">{dependency.relationType}</td>
            <td>{dependency.required ? '是' : '否'}</td>
          </tr>)}
        </tbody>
      </table>
    </div> : <p className="hint">无 asset_dependencies 行（后端 assets.dependencies 为空数组）。</p>}
  </>
}

function LoadFailureTable({ title, items }: { title: string; items: SessionLoadFailure[] }) {
  if (!items.length) return null
  return <div className="obs-subhead-block">
    <div className="obs-subhead">{title}（{items.length}）</div>
    <div className="data-table-wrap obs-table-wrap">
      <table className="data-table obs-table">
        <thead><tr><th>type</th><th>ref</th><th>version</th><th>status</th><th>code</th><th>失败原因（code · message）</th></tr></thead>
        <tbody>
          {items.map((item, index) => <tr key={`${item.ref ?? 'unknown'}-${index}`}>
            <td>{orMissing(item.type)}</td>
            <td className="mono">{orMissing(item.ref)}</td>
            <td className="mono">{orMissing(item.version)}</td>
            <td><ObsBadge value={item.status} domain="load" /></td>
            <td className="mono" data-field="code">{orMissing(item.code)}</td>
            <td className="obs-cell-wrap obs-failure-reason" data-field="failure-reason">{failureReasonText(item)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>
}

function SkillLoadSection({ skillLoad, missing }: { skillLoad: SessionSkillLoad; missing: MissingEntry[] }) {
  // 节点本地路径只作为「证据附注」折叠显示（契约 §2.1 #3）。这里只收集 localPathNote，
  // 不读取任何节点文件、不拼接 URL，也不把该字段放进装载表格的主列。
  const pathNotes = skillLoad.loaded.filter((item) => Boolean(item.localPathNote))
  const hasReport = skillLoad.loaded.length + skillLoad.degraded.length + skillLoad.failures.length > 0
  return <>
    <div className="obs-inline-status">
      <span>skillLoad.status <code>{orMissing(skillLoad.status)}</code></span>
      <span>errorCode <code>{orMissing(skillLoad.errorCode)}</code></span>
      <span>receivedAt <code>{formatDateTime(skillLoad.receivedAt)}</code></span>
      <span>missingReason <code>{skillLoad.missingReason ?? '—'}</code></span>
    </div>
    {skillLoad.missingReason && <MissingNote reason={skillLoad.missingReason} />}
    {!hasReport && <p className="hint">装载报告为空：后端 Ready 证据的 evidence.loaded（兼容历史 evidence.loadReport）没有 loaded / degraded / failures 条目。</p>}
    {skillLoad.loaded.length > 0 && <div className="data-table-wrap obs-table-wrap">
      <table className="data-table obs-table">
        <thead><tr><th>type</th><th>ref</th><th>version</th><th>delivery（DTO 未返回）</th><th>status</th><th>materialized</th><th>contentDigest</th></tr></thead>
        <tbody>
          {skillLoad.loaded.map((item, index) => <tr key={`${item.ref ?? 'unknown'}-${index}`}>
            <td>{orMissing(item.type)}</td>
            <td className="mono">{orMissing(item.ref)}</td>
            <td className="mono">{orMissing(item.version)}</td>
            <td title="OBS-3 DTO 未返回 delivery 字段；按缺失显示，不推断">{deliveryOf(item)}</td>
            <td><ObsBadge value={item.status} domain="load" /></td>
            <td>{item.materialized ? '是' : '否'}</td>
            <td className="mono" title={item.contentDigest ?? undefined}>{shortDigest(item.contentDigest, 28)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
    {pathNotes.length > 0 && <details className="obs-fold obs-evidence-note">
      <summary>证据附注：{pathNotes.length} 条节点本地路径（仅附注，不读取、不可访问、不拼接 URL）</summary>
      <ul>
        {pathNotes.map((item, index) => <li key={`${item.ref ?? 'unknown'}-note-${index}`}>
          <code>{orMissing(item.ref)}</code>
          <span>{item.localPathNote}</span>
        </li>)}
      </ul>
    </details>}
    <LoadFailureTable title="degraded" items={skillLoad.degraded} />
    <LoadFailureTable title="failures" items={skillLoad.failures} />
    {!pathNotes.length && missing.some((entry) => entry.reason === 'NODE_LOCAL_PATH_NOT_SERVED') && <p className="hint">后端记录了节点本地路径，但本次响应未附 localPathNote；控制台不读取节点文件。</p>}
  </>
}

function deliveryOf(item: SessionLoadItem): string {
  // delivery 为页面示意中的期望列；OBS-3 DTO 未返回该字段，按缺失显示（不推断为 materialized）。
  return item.delivery && item.delivery.trim() ? item.delivery : '未记录'
}

function TaskEvidenceCard({ task }: { task: SessionTask }) {
  const evidence = task.executionEvidence
  return <article className="obs-task">
    <div className="obs-task__head">
      <div><span className="eyebrow">TASK RUN</span><code>{task.taskRunId}</code></div>
      <ObsBadge value={task.status} domain="task" />
    </div>
    <FieldGrid>
      <Field label="createdAt" value={formatDateTime(task.createdAt)} />
      <Field label="updatedAt" value={formatDateTime(task.updatedAt)} />
      <Field label="leaseBinding" value={task.leaseBinding
        ? `${task.leaseBinding.leaseId} · generation ${task.leaseBinding.leaseGeneration} · ${orMissing(task.leaseBinding.status)}`
        : NOT_RECORDED} mono />
      <Field label="executionEvidence.source" value={evidence.source} mono />
    </FieldGrid>
    <ExecutionEvidence evidence={evidence} />
  </article>
}

function ExecutionEvidence({ evidence }: { evidence: SessionExecutionEvidence }) {
  if (!evidence.available) {
    return <div className="obs-evidence">
      <div className="obs-evidence__head"><TerminalSquare size={14} /><strong>执行证据</strong><span>available=false</span></div>
      <MissingNote reason={evidence.reason ?? 'EXECUTION_EVENTS_NOT_RECORDED'} />
      <p className="hint">任务仍返回；执行摘要不伪造、不按时间关联其他事件流。</p>
    </div>
  }
  return <div className="obs-evidence">
    <div className="obs-evidence__head">
      <TerminalSquare size={14} />
      <strong>执行日志摘要（taskRunExecutions）</strong>
      <span>{evidence.eventCount} events</span>
      {evidence.truncated && <span className="obs-truncated">已截断</span>}
    </div>
    <div className="obs-counts">
      <div><span>assistantMessage</span><strong>{evidence.counts.assistantMessage}</strong></div>
      <div><span>toolCall</span><strong>{evidence.counts.toolCall}</strong></div>
      <div><span>toolResult</span><strong>{evidence.counts.toolResult}</strong></div>
      <div><span>other</span><strong>{evidence.counts.other}</strong></div>
    </div>
    {evidence.errors.length > 0 && <div className="obs-errors">
      <div className="obs-subhead">errors（{evidence.errors.length}）</div>
      <ul>{evidence.errors.map((error, index) => <li key={`${error.type}-${index}`}>
        <code>{error.type}</code>
        <span>{error.message}</span>
        <time>{formatDateTime(error.at)}</time>
      </li>)}</ul>
    </div>}
    <div className="obs-subhead">Skill / Tool 调用证据（参数与结果摘要已由后端脱敏，单条 ≤ 500 字符）</div>
    {evidence.toolCalls.length ? <div className="data-table-wrap obs-table-wrap">
      <table className="data-table obs-table">
        <thead><tr><th>name</th><th>success</th><th>argsSummary</th><th>resultSummary</th></tr></thead>
        <tbody>
          {evidence.toolCalls.map((call, index) => <tr key={`${call.name ?? 'call'}-${index}`}>
            <td className="mono">{orMissing(call.name)}</td>
            <td>{call.success === null ? <span className="hint">未记录</span> : call.success ? <ObsBadge value="SUCCESS" /> : <ObsBadge value="FAILED" />}</td>
            <td className="obs-cell-wrap mono" title={call.argsSummary ?? undefined}>{orMissing(call.argsSummary)}</td>
            <td className="obs-cell-wrap mono" title={call.resultSummary ?? undefined}>{orMissing(call.resultSummary)}</td>
          </tr>)}
        </tbody>
      </table>
    </div> : <p className="hint">执行事件中没有 tool/call 或 tool/result；不推断 Skill 调用。</p>}
    <details className="obs-fold">
      <summary>最终输出（finalOutput，截断至 2000 字符）</summary>
      {evidence.finalOutput
        ? <><div className="obs-subhead">messageId <code>{orMissing(evidence.finalOutput.messageId)}</code></div><pre className="json-view obs-output">{evidence.finalOutput.text}</pre></>
        : <p className="hint">无最终 assistant 消息（finalOutput=null，不视为错误）。</p>}
    </details>
    <p className="hint">来源 task_run.result.events 的只读摘要；控制台不请求原始事件全量。</p>
  </div>
}

function NodeSection({ node, missing }: { node: SessionNode; missing: MissingEntry[] }) {
  const forceUnrecorded = isAttestationNotRecordedMissing(missing)
  const attestation = describeAttestationHealth(node.attestation, { forceUnrecorded })
  return <>
    <FieldGrid>
      <Field label="resourceId" value={orMissing(node.resourceId)} mono />
      <Field label="nodeId" value={orMissing(node.nodeId)} mono />
      <Field label="runtimeInstanceId" value={orMissing(node.runtimeInstanceId)} mono />
      <Field label="registrationStatus" value={orMissing(node.registrationStatus)} />
      <Field label="attestationDigest" value={shortDigest(node.attestationDigest, 30)} mono />
    </FieldGrid>
    <div className="obs-subhead">attestation（P11-140/153 服务端健康；registrationStatus 单独展示，SUSPENDED 不映射 REVOKED）</div>
    <FieldGrid>
      <Field label="attestation.state" value={<AttestationHealthBadge health={attestation} />} />
      <Field label="attestation.expiresAt" value={attestation.expiresAtLabel} mono />
      <Field label="attestation.valid" value={attestation.validLabel} mono />
    </FieldGrid>
    {forceUnrecorded && <MissingNote reason="ATTESTATION_NOT_RECORDED" />}
    <p className="hint">attestation 健康只按服务端返回的 state/expiresAt/valid 展示：attestationDigest 非空不代表有效，不从 digest 或 expiresAt 自行推断；state=null 或字段缺失（旧环境）显示「未记录」。registrationStatus=SUSPENDED 只表达暂停，不等同于 REVOKED。</p>
    <div className="obs-subhead">runtime（runtime_instance observed）</div>
    {node.runtime ? <FieldGrid>
      <Field label="runtimeVersion" value={orMissing(node.runtime.runtimeVersion)} mono />
      <Field label="observedArtifactId" value={orMissing(node.runtime.observedArtifactId)} mono />
      <Field label="observedDigest" value={shortDigest(node.runtime.observedDigest, 30)} mono />
      <Field label="status" value={orMissing(node.runtime.status)} />
      <Field label="acceptNewTasks" value={node.runtime.acceptNewTasks ? '是' : '否'} />
      <Field label="lastHeartbeat" value={formatDateTime(node.runtime.lastHeartbeat)} />
    </FieldGrid> : <p className="hint">无 runtime_instance 观测行（节点可能未注册实例或从未上报）；不推断在线状态。</p>}
    <div className="obs-subhead">assignment（runtime_assignments）</div>
    {node.assignment ? <FieldGrid>
      <Field label="assignmentId" value={orMissing(node.assignment.assignmentId)} mono />
      <Field label="state（Assigned，不是 Loaded）" value={orMissing(node.assignment.state)} />
      <Field label="desiredReleaseId / observedArtifactId" value={`${orMissing(node.assignment.desiredReleaseId)} / ${orMissing(node.assignment.observedArtifactId)}`} mono />
      <Field label="observedDigest" value={shortDigest(node.assignment.observedDigest, 30)} mono />
      <Field label="acceptNewTasks" value={node.assignment.acceptNewTasks ? '是' : '否'} />
      <Field label="lastHeartbeat" value={formatDateTime(node.assignment.lastHeartbeat)} />
    </FieldGrid> : <MissingNote reason={reasonOf(missing, 'node.assignment', 'ASSIGNMENT_NOT_RECORDED')} />}
  </>
}

function LifecycleTimeline({ items }: { items: SessionLifecycleEntry[] }) {
  return <ol className="obs-timeline">
    {items.map((item, index) => <li key={`${item.event}-${index}`}>
      <time>{formatDateTime(item.at)}</time>
      <strong>{item.event}</strong>
      <code>{item.source}</code>
    </li>)}
  </ol>
}

function TraceChain({ traceability }: { traceability: SessionTraceability }) {
  const assetVersions = traceability.assetVersionIds ?? []
  const steps: Array<{ label: string; value: string | null; full: string | null }> = [
    { label: 'TaskRun', value: traceability.taskRunId, full: traceability.taskRunId },
    { label: 'Session', value: traceability.sessionId, full: traceability.sessionId },
    { label: 'SessionManifest', value: traceability.sessionManifestId ?? traceability.manifestDigest, full: traceability.sessionManifestId },
    { label: 'Release', value: traceability.releaseId, full: `${traceability.releaseId ?? ''} ${traceability.releaseContentDigest ?? ''}`.trim() || null },
    { label: 'Artifact', value: traceability.artifactId, full: traceability.artifactDigest },
    { label: `AssetVersion${assetVersions.length > 1 ? ` ×${assetVersions.length}` : ''}`, value: assetVersions[0] ?? null, full: assetVersions.join(', ') || null },
  ]
  return <>
    <div className="obs-chain">
      {steps.map((step, index) => <Fragment key={step.label}>
        <div className={`obs-chain__step ${step.value ? '' : 'is-missing'}`}>
          <span>{step.label}</span>
          <code title={step.full ?? undefined}>{step.value ? shortDigest(step.value, 26) : NOT_RECORDED}</code>
        </div>
        {index < steps.length - 1 && <ArrowRight className="obs-chain__arrow" size={13} />}
      </Fragment>)}
    </div>
    <FieldGrid>
      <Field label="releaseManifestId" value={orMissing(traceability.releaseManifestId)} mono />
      <Field label="releaseManifestDigest" value={shortDigest(traceability.releaseManifestDigest, 34)} mono />
      <Field label="manifestDigest" value={shortDigest(traceability.manifestDigest, 34)} mono />
      <Field label="artifactDigest" value={shortDigest(traceability.artifactDigest, 34)} mono />
      <Field label="roleId / rolePackageId" value={`${orMissing(traceability.roleId)} / ${orMissing(traceability.rolePackageId)}`} mono />
      <Field label="assetIds" value={traceability.assetIds.length ? traceability.assetIds.join(', ') : NOT_RECORDED} mono />
    </FieldGrid>
  </>
}

function SessionDetailView({ sessionId, tenantId, detail, onBack, onReload }: {
  sessionId: string
  tenantId: string
  detail: SessionQueryState<SessionDetail>
  onBack: () => void
  onReload: () => void
}) {
  const data = detail.data && detail.data.sessionId === sessionId ? detail.data : null
  return <section className="platform-page obs-detail" data-view="sessions" data-session-id={sessionId}>
    <div className="obs-detail-bar">
      <button className="button button--secondary button--small" onClick={onBack}><ArrowLeft size={13} />返回会话列表</button>
      <span className="obs-detail-bar__scope">只读 · <code>{tenantId}</code> / <code>{sessionId}</code></span>
      <button className="button button--secondary button--small" onClick={onReload}><RefreshCw size={13} />刷新详情</button>
    </div>

    {detail.error && <SessionErrorState error={detail.error} onRetry={onReload} onBack={onBack} />}
    {detail.loading && !data && !detail.error && <LoadingBlock label="正在读取会话详情（9 类信息）…" />}
    {!detail.loading && !data && !detail.error && <EmptyBlock title="未读取到会话详情" description="请返回列表重新选择会话；本页不展示模拟详情。" action={<button className="button button--secondary" onClick={onBack}>返回会话列表</button>} />}

    {data && <SessionDetailBody data={data} />}
  </section>
}

function DeliveryProjectionPanel({ projection, gaps, showTroubleshoot }: {
  projection: DeliveryProjection
  gaps: ReturnType<typeof resourceAvailabilityGaps>
  showTroubleshoot: boolean
}) {
  return <section className="obs-projection-panel" data-testid="delivery-projection" data-projection={projection.kind} data-load-report={projection.supportedByLoadReport ? 'yes' : 'no'}>
    <div className="section-heading">
      <div><span className="eyebrow">DELIVERY PROJECTION</span><h3>交付投影 · Assigned ≠ Loaded</h3></div>
      <code>Loaded 只认 loadReport / evidence.loaded</code>
    </div>
    <div className="obs-projection-panel__body">
      <ProjectionBadge projection={projection} />
      <p className="obs-projection__note">{projection.note}</p>
      <p className="hint">Ready 计数：{projection.kind === 'loaded' ? '1（本会话有 loadReport 支撑的 Ready）' : '0（没有 loadReport 支撑的 Ready）'}</p>
      {gaps.length > 0 && <ul className="obs-gap-list">
        {gaps.map((gap) => <li key={gap.code}><code>{gap.code}</code><span>{gap.message}</span></li>)}
      </ul>}
      {showTroubleshoot && <aside className="obs-troubleshoot" data-readonly="troubleshoot">
        <strong>只读排查</strong>
        <p>刷新详情只重新读取治理库里已经持久化的装载证据和失败原因。资源是否可用，到运行中心的节点资源页核对 resourceId、注册状态和 attestation。本页不创建会话、不提交装载、不终止会话，也不代节点重装。</p>
      </aside>}
    </div>
  </section>
}

function SessionDetailBody({ data }: { data: SessionDetail }) {
  const role = data.role
  const release = data.release
  const node = data.node
  const authorization = data.authorization
  const skillLoad = data.skillLoad
  const runtimeSession = data.runtimeSession
  const traceability = data.traceability
  const tasks = data.tasks
  const runtimeProfile = node?.runtime?.runtimeVersion ?? release?.runtimeVersion ?? null
  const taskStatuses = tasks.map((task) => task.status).filter((status): status is string => Boolean(status))
  const projection = deliveryProjection({
    sessionStatus: data.status,
    skillLoad,
    hasManifest: data.manifest !== null,
    hasAssignment: Boolean(node?.assignment),
  })
  const resourceGaps = resourceAvailabilityGaps(node, data.missing)
  const showTroubleshoot = projection.kind !== 'loaded' || resourceGaps.length > 0 || skillLoad.degraded.length > 0 || skillLoad.failures.length > 0

  return <>
    <div className="obs-title">
      <div className="obs-title__main">
        <span className="eyebrow">SESSION OBSERVABILITY / READ-ONLY</span>
        <h1>{data.sessionId}</h1>
        <div className="obs-title__meta">
          <ProjectionBadge projection={projection} />
          <span>会话状态 <code>{data.status}</code></span>
          <span>tenant <code>{data.tenantId}</code></span>
          <span>创建 {formatDateTime(data.createdAt)}</span>
          <span>更新 {formatDateTime(data.updatedAt)}</span>
        </div>
      </div>
      <div className="obs-title__aside">
        <span className="eyebrow">MISSING</span>
        <strong>{data.missing.length}</strong>
        <small>项 null + reason</small>
      </div>
    </div>

    <DeliveryProjectionPanel projection={projection} gaps={resourceGaps} showTroubleshoot={showTroubleshoot} />

    <div className="section-heading obs-section-heading">
      <div><span className="eyebrow">BASIC INFO</span><h3>基本信息</h3></div>
      <code>全部字段来自 EAAGP DB</code>
    </div>
    <FieldGrid>
      <Field label="RoleDefinition" value={role ? `${role.roleId}${role.roleName ? ` · ${role.roleName}` : ''}` : NOT_RECORDED} mono />
      <Field label="RolePackage" value={role ? `${orMissing(role.rolePackageId)}${role.versionLabel ? ` · v${role.versionLabel}` : ''}` : NOT_RECORDED} mono />
      <Field label="Release" value={release ? `${release.releaseId} · ${orMissing(release.status)}` : NOT_RECORDED} mono />
      <Field label="Node" value={node ? `${orMissing(node.nodeId)} · ${orMissing(node.runtimeInstanceId)}` : NOT_RECORDED} mono />
      <Field label="Runtime Profile" value={runtimeProfile ? `${runtimeProfile}（runtimeVersion）` : NOT_RECORDED} mono />
      <Field label="Task" value={tasks.length ? `${tasks.length} 条${tasks.length >= 20 ? '（最多展示最近 20 条）' : ''}${taskStatuses.length ? ` · ${taskStatuses.join(' / ')}` : ''}` : NOT_RECORDED} />
    </FieldGrid>

    <ObsSection number={1} eyebrow="ROLE / RELEASE" title="RoleDefinition / RolePackage / Release" aside="market_session · package_release · role_package">
      {role ? <FieldGrid>
        <Field label="roleId / roleName" value={`${role.roleId} / ${orMissing(role.roleName)}`} mono />
        <Field label="rolePackageId" value={orMissing(role.rolePackageId)} mono />
        <Field label="packageDigest" value={shortDigest(role.packageDigest, 34)} mono />
        <Field label="versionLabel" value={orMissing(role.versionLabel)} mono />
      </FieldGrid> : <NullSection label="Role 基线" reason={reasonOf(data.missing, 'role', 'ROLE_BASELINE_NOT_RECORDED')} />}
      {release ? <FieldGrid>
        <Field label="releaseId / status" value={`${release.releaseId} / ${orMissing(release.status)}`} mono />
        <Field label="contentDigest" value={shortDigest(release.contentDigest, 34)} mono />
        <Field label="artifactId" value={orMissing(release.artifactId)} mono />
        <Field label="artifactDigest" value={shortDigest(release.artifactDigest, 34)} mono />
        <Field label="compilerVersion / runtimeVersion" value={`${orMissing(release.compilerVersion)} / ${orMissing(release.runtimeVersion)}`} mono />
      </FieldGrid> : <NullSection label="Release" reason={reasonOf(data.missing, 'release', 'RELEASE_NOT_RECORDED')} />}
    </ObsSection>

    <ObsSection number={2} eyebrow="ASSET VERSION & DEPENDENCIES" title="AssetVersion 与 Capability Plugin 依赖" aside="role_package_assets · asset_dependencies">
      {data.assets
        ? <AssetTables assets={data.assets.assets} dependencies={data.assets.dependencies} />
        : <NullSection label="AssetVersion / 依赖" reason={reasonOf(data.missing, 'assets', 'ASSET_DEPENDENCIES_NOT_RECORDED')} />}
    </ObsSection>

    <ObsSection number={3} eyebrow="SESSION MANIFEST" title="SessionManifest 完整内容 + digest" aside="market_session_manifest">
      {data.manifest ? <>
        <FieldGrid>
          <Field label="sessionManifestId" value={orMissing(data.manifest.sessionManifestId)} mono />
          <Field label="digest" value={shortDigest(data.manifest.digest, 40)} mono />
          <Field label="schemaVersion" value={orMissing(data.manifest.schemaVersion)} mono />
          <Field label="status" value={orMissing(data.manifest.status)} />
          <Field label="signingKeyId" value={orMissing(data.manifest.signingKeyId)} mono />
          <Field label="issuedAt" value={formatDateTime(data.manifest.issuedAt)} />
        </FieldGrid>
        <details className="obs-fold">
          <summary>展开签名 Manifest 原文（只读，密钥值已替换）</summary>
          <pre className="json-view obs-manifest">{jsonText(redactObservabilityManifest(data.manifest.manifest))}</pre>
        </details>
      </> : <NullSection label="SessionManifest" reason={reasonOf(data.missing, 'manifest', 'MANIFEST_NOT_RECORDED')} />}
    </ObsSection>

    <ObsSection number={4} eyebrow="PDP AUTHORIZATION" title="PDP 授权结果" aside="manifest.authorization + market_grant">
      {authorization ? <>
        <FieldGrid>
          <Field label="grantId / grantStatus" value={`${orMissing(authorization.grantId)} / ${orMissing(authorization.grantStatus)}`} mono />
          <Field label="orgPositionId" value={orMissing(authorization.orgPositionId)} mono />
          <Field label="capabilityDigest" value={shortDigest(authorization.capabilityDigest, 34)} mono />
          <Field label="policyVersion" value={orMissing(authorization.policyVersion)} mono />
          <Field label="toolExecutionModes" value={authorization.toolExecutionModes.length ? authorization.toolExecutionModes.join(' / ') : NOT_RECORDED} />
          <Field label="decision" value={authorization.decision?.decision ?? NOT_RECORDED} />
        </FieldGrid>
        <CapabilityGroups authorization={authorization} />
        <div className="obs-subhead">独立 PDP 决策记录</div>
        {authorization.decision ? <FieldGrid>
          <Field label="decision / reason" value={`${orMissing(authorization.decision.decision)} / ${orMissing(authorization.decision.reason)}`} />
          <Field label="decisionId" value={orMissing(authorization.decision.decisionId)} mono />
          <Field label="policyVersion" value={orMissing(authorization.decision.policyVersion)} mono />
          <Field label="decidedAt" value={formatDateTime(authorization.decision.decidedAt)} />
        </FieldGrid> : <MissingNote reason={authorization.decisionMissingReason ?? 'PDP_DECISION_NOT_RECORDED'} />}
        <details className="obs-fold">
          <summary>展开 environmentConstraints / dataFlowPolicy 快照</summary>
          <div className="obs-json-pair">
            <div><span className="eyebrow">environmentConstraints</span><pre className="json-view">{jsonText(authorization.environmentConstraints)}</pre></div>
            <div><span className="eyebrow">dataFlowPolicy</span><pre className="json-view">{jsonText(authorization.dataFlowPolicy)}</pre></div>
          </div>
        </details>
      </> : <NullSection label="授权快照" reason={reasonOf(data.missing, 'authorization', 'MANIFEST_NOT_RECORDED')} />}
    </ObsSection>

    <ObsSection number={5} eyebrow="NODE & ASSIGNMENT" title="节点部署与激活状态" aside="flt_dsh_resource · runtime_instance · runtime_assignments">
      {node
        ? <NodeSection node={node} missing={data.missing} />
        : <NullSection label="节点绑定" reason={reasonOf(data.missing, 'node', 'NODE_BINDING_NOT_RECORDED')} />}
    </ObsSection>

    <ObsSection number={6} eyebrow="SKILL LOAD REPORT" title="Skill 装载结果与失败原因" aside="market_ready_evidence.evidence.loaded（现网顶层，兼容历史 evidence.loadReport）">
      <SkillLoadSection skillLoad={skillLoad} missing={data.missing} />
    </ObsSection>

    <ObsSection number={7} eyebrow="DSH RUNTIME SESSION" title="DSH Runtime Session 关联" aside="task_run runtime_session_*（v51）">
      {runtimeSession.runtimeSessionRef ? <>
        <FieldGrid>
          <Field label="runtimeSessionRef" value={runtimeSession.runtimeSessionRef} mono />
          <Field label="status" value={orMissing(runtimeSession.status)} />
          <Field label="startedAt / endedAt" value={`${formatDateTime(runtimeSession.startedAt)} / ${formatDateTime(runtimeSession.endedAt)}`} />
          <Field label="关联 TaskRun" value={orMissing(runtimeSession.taskRunId)} mono />
        </FieldGrid>
      </> : <NullSection label="Runtime Session" reason={runtimeSession.missingReason ?? 'RUNTIME_SESSION_NOT_RECORDED'} />}
      <p className="hint">只读取 task_run 的显式列；不从 result.events.sessionId 推断（实测该值为 taskId）。历史任务不回填。</p>
    </ObsSection>

    <ObsSection number={8} eyebrow="TASKS & EXECUTION EVIDENCE" title="关联 Task 与执行日志摘要" aside="task_run · task_run_lease_binding · task_run.result.events">
      {tasks.length ? <>
        <p className="hint">共 {tasks.length} 条 session 绑定任务；执行证据为 result.events 摘要，参数/结果已由后端脱敏并截断。</p>
        {tasks.map((task) => <TaskEvidenceCard key={task.taskRunId} task={task} />)}
      </> : <>
        <NullSection label="关联 Task" reason={reasonOf(data.missing, 'tasks', 'TASK_NOT_RECORDED')} />
        {data.missing.some((entry) => entry.reason === 'LEGACY_TASK_WITHOUT_SESSION_BINDING') && <MissingNote reason="LEGACY_TASK_WITHOUT_SESSION_BINDING" />}
      </>}
    </ObsSection>

    <ObsSection number={9} eyebrow="LIFECYCLE" title="生命周期时间线" aside="market_session / manifest / lease / ready / task_run">
      {data.lifecycle.length
        ? <LifecycleTimeline items={data.lifecycle} />
        : <p className="hint">后端 lifecycle[] 为空。</p>}
      {data.missing.some((entry) => entry.reason === 'TIMELINE_PARTIAL') && <MissingNote reason="TIMELINE_PARTIAL" />}
    </ObsSection>

    <section className="obs-section obs-trace-section">
      <div className="section-heading">
        <div><span className="eyebrow">TRACEABILITY</span><h3><Link2 size={14} /> 追溯链路</h3></div>
        <code>task → session → manifest → release → artifact → assetVersion</code>
      </div>
      <div className="obs-section__body">
        <TraceChain traceability={traceability} />
      </div>
    </section>

    <section className="obs-section obs-missing-section">
      <div className="section-heading">
        <div><span className="eyebrow">MISSING SEMANTICS</span><h3>缺失项（null + reason）</h3></div>
        <code>{data.missing.length} 项</code>
      </div>
      <div className="obs-section__body">
        {data.missing.length ? <div className="data-table-wrap obs-table-wrap">
          <table className="data-table obs-table">
            <thead><tr><th>field</th><th>reason</th><th>说明</th></tr></thead>
            <tbody>
              {data.missing.map((entry, index) => <tr key={`${entry.field}-${entry.reason}-${index}`}>
                <td className="mono">{entry.field}</td>
                <td className="mono"><code>{entry.reason}</code></td>
                <td>{missingReasonLabel(entry.reason)}</td>
              </tr>)}
            </tbody>
          </table>
        </div> : <p className="hint">后端 missing[] 为空：本会话 9 类信息均可由 EAAGP DB 返回。</p>}
        <p className="hint">缺数据一律 200 + null + reason；5xx 只表示基础设施故障。页面不把缺失伪装成正常值。</p>
      </div>
    </section>

    <p className="obs-footer-note">本页只读：不提供创建、装载、终止或任何写操作。数据源为 EAAGP DB（market_session / market_session_manifest / task_run / market_ready_evidence 等）；节点回报仅作已持久化证据，节点本地路径只作为折叠的「证据附注」，不读取、不拼接 URL。</p>
  </>
}

export function SessionObservabilityPage({ onNotify }: { onNotify: (message: string) => void }) {
  const [tenantId, setTenantId] = useState('')
  const [tenantReady, setTenantReady] = useState(false)
  const [tenants, setTenants] = useState<TenantOption[]>([])
  const [status, setStatus] = useState('')
  const [roleId, setRoleId] = useState('')
  const [resourceId, setResourceId] = useState('')
  const [cursor, setCursor] = useState<string | null>(null)
  const [cursorHistory, setCursorHistory] = useState<Array<string | null>>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // 当前租户取登录态（GET /auth/me 的 defaultTenantId / tenantIds），并可用 /auth/tenants 的成员列表切换。
  useEffect(() => {
    let cancelled = false
    const bootstrap = async () => {
      let me: MeResponse | null = null
      let options: TenantOption[] = []
      try { me = await get<MeResponse>('/auth/me') } catch { /* 401 由全局 api 跳登录；本页保持空租户 */ }
      try {
        const response = await get<TenantListResponse>('/auth/tenants')
        options = Array.isArray(response?.items) ? response.items : []
      } catch { /* 成员列表不可用时退回手填租户 */ }
      if (cancelled) return
      setTenants(options)
      const defaultTenant = typeof me?.defaultTenantId === 'string' && me.defaultTenantId.trim() ? me.defaultTenantId.trim() : ''
      const preferred = (defaultTenant && (options.length === 0 || options.some((item) => item.tenantId === defaultTenant)))
        ? defaultTenant
        : options.find((item) => item.isDefault)?.tenantId
          ?? options[0]?.tenantId
          ?? defaultTenant
          ?? me?.tenantIds?.[0]
          ?? ''
      setTenantId((current) => current || preferred)
      setTenantReady(true)
    }
    void bootstrap()
    return () => { cancelled = true }
  }, [])

  const resetCursor = () => { setCursor(null); setCursorHistory([]) }
  const changeTenant = (value: string) => { setTenantId(value); resetCursor(); setSelectedId(null) }

  const listPath = useMemo(() => {
    if (!tenantReady || !tenantId.trim()) return null
    return sessionListPath(tenantId.trim(), {
      status: status || undefined,
      roleId: roleId.trim() || undefined,
      resourceId: resourceId.trim() || undefined,
      cursor: cursor ?? undefined,
      limit: LIST_LIMIT,
    })
  }, [tenantReady, tenantId, status, roleId, resourceId, cursor])

  const list = useSessionQuery<SessionListResponse>(listPath)
  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const detailPath = useMemo(
    () => (tenantReady && tenantId.trim() && selectedId ? sessionDetailPath(tenantId.trim(), selectedId) : null),
    [tenantReady, tenantId, selectedId],
  )
  const detail = useSessionQuery<SessionDetail>(detailPath)

  const listProjections = items.map((item) => deliveryProjection({ sessionStatus: item.status }))
  const assignedCount = listProjections.filter((item) => item.kind === 'assigned').length
  const failedCount = listProjections.filter((item) => item.kind === 'load_failed' || item.kind === 'drift').length
  const taskTotal = items.reduce((total, item) => total + (Number.isFinite(item.taskCount) ? item.taskCount : 0), 0)
  const currentTenantLabel = tenants.find((item) => item.tenantId === tenantId)

  if (selectedId) {
    return <SessionDetailView
      sessionId={selectedId}
      tenantId={tenantId}
      detail={detail}
      onBack={() => setSelectedId(null)}
      onReload={detail.reload}
    />
  }

  return <section className="platform-page" data-view="sessions">
    <PageHeading
      workspace="运行中心"
      eyebrow="SESSION OBSERVABILITY / READ-ONLY"
      title="会话可观测性"
      description="人类只读查看租户治理会话。Assigned（待装载）不等于 Loaded：绿色 Ready 只在详情的 loadReport（evidence.loaded，兼容历史 evidence.loadReport）支撑时出现。列表没有装载报告，不把 session.status=READY 计为已装载。缺失字段显示「未记录」+ reason。"
      secondary="刷新会话"
      onSecondary={() => { list.reload(); onNotify('会话列表已刷新') }}
    />

    <Metrics items={[
      { label: '本页会话', value: String(items.length), note: cursor ? '已使用游标翻页' : `GET /api/v1/tenants/${tenantId || '…'}/sessions` },
      { label: 'Loaded/Ready', value: '未记录', note: '列表 DTO 不含 loadReport；不把 session.status=READY 计为已装载' },
      { label: '待装载', value: String(assignedCount), note: 'MANIFEST_READY / LOADING / SESSION_CREATING' },
      { label: '加载失败', value: String(failedCount), note: 'LOAD_FAILED / OFFLINE_HALTED / DRIFT', alert: failedCount > 0 },
      { label: 'Task 总数', value: String(taskTotal), note: 'count(task_run where session_id=?)' },
    ]} />

    <div className="filter-bar">
      <label>租户（当前登录态）
        {tenants.length > 0
          ? <select value={tenantId} onChange={(event) => changeTenant(event.target.value)} aria-label="当前租户">
              {tenants.map((item) => <option key={item.tenantId} value={item.tenantId}>
                {item.name ?? item.code ?? item.tenantId} · {item.tenantId}{item.isDefault ? '（默认）' : ''}
              </option>)}
            </select>
          : <input value={tenantId} onChange={(event) => changeTenant(event.target.value)} placeholder="default" aria-label="当前租户" />}
      </label>
      <label>会话状态
        <select value={status} onChange={(event) => { setStatus(event.target.value); resetCursor() }} aria-label="会话状态筛选">
          <option value="">全部</option>
          {SESSION_STATUS_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label>roleId
        <input value={roleId} onChange={(event) => { setRoleId(event.target.value); resetCursor() }} placeholder="role.quality-analysis" aria-label="roleId 筛选" />
      </label>
      <label>resourceId
        <input value={resourceId} onChange={(event) => { setResourceId(event.target.value); resetCursor() }} placeholder="dshres.tenant-a.node-01.dsh-01" aria-label="resourceId 筛选" />
      </label>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={() => { resetCursor(); setStatus(''); setRoleId(''); setResourceId('') }}>清除筛选</button>
        <button className="button button--secondary" onClick={list.reload}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {currentTenantLabel && <p className="hint">当前租户 {currentTenantLabel.name ?? currentTenantLabel.code ?? currentTenantLabel.tenantId}（{currentTenantLabel.tenantId}）来自登录态成员关系；跨租户访问由后端返回 403。</p>}
    {list.data?.ignoredFilters?.length ? <p className="hint">后端忽略了不支持的过滤参数：{list.data.ignoredFilters.join('、')}（不 500）。</p> : null}

    {!tenantReady && <LoadingBlock label="正在读取登录态与租户成员…" />}
    {tenantReady && !tenantId.trim() && <EmptyBlock title="未确定当前租户" description="登录态未返回默认租户且没有租户成员列表；请在筛选栏填写租户，列表按租户强制隔离。" />}
    {tenantReady && Boolean(tenantId.trim()) && list.loading && !list.data && <LoadingBlock label="正在读取租户会话…" />}
    {tenantReady && Boolean(tenantId.trim()) && list.error && <SessionErrorState error={list.error} onRetry={list.reload} />}
    {tenantReady && Boolean(tenantId.trim()) && !list.loading && !list.error && !items.length && <EmptyBlock title="该租户暂无匹配会话" description="当前筛选下没有会话记录。会话由人类以 Grant + 资源门禁创建，控制台不代节点创建会话，也不展示模拟记录。" />}

    {!!items.length && !list.error && <div className="table-frame obs-list-frame">
      <div className="table-caption"><span>显示 {items.length} 条真实会话（created_at DESC）· marketSessionId = DTO sessionId</span><span>只读 · 点击行查看 9 类信息</span></div>
      <div className="data-table-wrap">
        <table className="data-table obs-session-table">
          <thead><tr>
            <th>状态</th><th>marketSessionId</th><th>Role</th><th>Release</th><th>Node</th><th>Attestation</th><th>Task 数</th><th>创建时间</th><th>缺失</th>
          </tr></thead>
          <tbody>
            {items.map((item) => {
              const projection = deliveryProjection({ sessionStatus: item.status })
              const attestation = describeAttestationHealth(item.node?.attestation, {
                forceUnrecorded: isAttestationNotRecordedMissing(item.missing),
              })
              return <tr
              key={item.sessionId}
              tabIndex={0}
              onClick={() => setSelectedId(item.sessionId)}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedId(item.sessionId) } }}
            >
              <td data-projection={projection.kind}>
                <ProjectionBadge projection={projection} />
                <code className="obs-projection__raw">{item.status}</code>
              </td>
              <td className="mono obs-session-id" title={item.sessionId}>{item.sessionId}</td>
              <td>{item.role ? <span className="obs-cell-stack"><span>{item.role.roleName ?? item.role.roleId}</span><code>{item.role.roleId}{item.role.versionLabel ? ` · v${item.role.versionLabel}` : ''}</code></span> : <span className="obs-missing-inline">未记录 <code>ROLE_BASELINE_NOT_RECORDED</code></span>}</td>
              <td>{item.release ? <span className="obs-cell-stack"><span>{item.release.releaseId}</span><code>{item.release.status ?? '状态未记录'}</code></span> : <span className="obs-missing-inline">未记录 <code>RELEASE_NOT_RECORDED</code></span>}</td>
              <td>{item.node ? <span className="obs-cell-stack"><span>{item.node.nodeId ?? item.node.resourceId}</span><code>{item.node.runtimeInstanceId ?? item.node.resourceId}</code></span> : <span className="obs-missing-inline">未记录 <code>NODE_BINDING_NOT_RECORDED</code></span>}</td>
              <td>{item.node ? <AttestationHealthBadge health={attestation} /> : <span className="hint">—</span>}</td>
              <td className="mono">{item.taskCount}</td>
              <td className="mono">{formatDateTime(item.createdAt)}</td>
              <td>{item.missing.length ? <span className="obs-missing-count" title={item.missing.map((entry) => `${entry.field}: ${entry.reason}`).join('\n')}>{item.missing.length} 项</span> : <span className="hint">—</span>}</td>
            </tr>
            })}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span>排序 created_at DESC, session_id DESC · limit {LIST_LIMIT}（上限 100）</span>
        <div>
          {cursorHistory.length > 0 && <button className="button button--secondary button--small" onClick={() => {
            const previous = cursorHistory[cursorHistory.length - 1]
            setCursorHistory((history) => history.slice(0, -1))
            setCursor(previous)
          }}>上一页</button>}
          {cursor && <button className="button button--secondary button--small" onClick={resetCursor}>第一页</button>}
          {list.data?.nextCursor && <button className="button button--primary button--small" onClick={() => {
            setCursorHistory((history) => [...history, cursor])
            setCursor(list.data?.nextCursor ?? null)
          }}>下一页</button>}
        </div>
      </div>
    </div>}
  </section>
}
