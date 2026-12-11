/**
 * D1-3-OBS-MON：把 `runtime_audit_event` 中的 D1-3 元数据转成**只读**指标与告警信号。
 *
 * 目的：补齐生产评审包 §7.2/§7.5 的「拒答率 / top score 分布 / invalidConfig 监控」接线。
 * 数据源固定为审计（`action='knowledge.retrieve'`），不新增采集端点、不改 gate 默认值、
 * 不读取查询原文或 chunk 正文：
 *   - `reason_code` / `data_complete` / `details.relevance` / `details.refusal` / `details.sources`；
 *   - `details.sources` 只在审计侧保留来源元数据，本模块不读取其正文（字段本就不存在）。
 *
 * 输出：
 *   - `summarizeKnowledgeRelevanceAudit(rows)`：纯函数汇总（拒答率、按原因/租户、top score 分位数、
 *     过滤比、invalidConfig 计数、limitations 计数）；
 *   - `evaluateKnowledgeRelevanceAlerts(summary)`：纯函数告警规则，`MIN_SCORE_NOT_IN_0_1`
 *     为立即 critical（fail-open 风险），不受最小样本数限制；
 *   - `renderKnowledgeRelevanceMetrics(summary)`：Prometheus 文本格式，供 cron/textfile 或面板采集。
 *
 * 边界：
 *   - 本模块不连数据库；查询与输出由 `scripts/knowledge-relevance-metrics.mjs` 负责；
 *   - Provider/PDP/ACL 错误（`PROVIDER_DENIED`/`KNOWLEDGE_PROVIDER_UNAVAILABLE`）不计入拒答率；
 *   - 没有样本时比率输出 0、分位数输出 `NaN`，不伪造基线。
 */

export const KNOWLEDGE_RELEVANCE_SUMMARY_SCHEMA_VERSION = 'eaagp.knowledge-relevance-summary/v1';

/** 审计动作名（runtime-resolve 的 KNOWLEDGE_SEARCH 写入值）。 */
export const KNOWLEDGE_RETRIEVE_AUDIT_ACTION = 'knowledge.retrieve';

/** 生产告警默认阈值（初始值；需按首日 canary 基线调整，见 docs/ops/d1-3-production-readiness.md）。 */
export const DEFAULT_KNOWLEDGE_RELEVANCE_ALERT_RULES = Object.freeze({
  minSamples: 20,
  refusalRateHigh: 0.3,
  providerDeniedRateHigh: 0.1,
  topScoreP50Drop: 0.1,
});

export interface KnowledgeRelevanceAuditRow {
  tenant_id?: string | null;
  asset_version_id?: string | null;
  reason_code?: string | null;
  data_complete?: boolean | null;
  item_count?: number | null;
  denied_count?: number | null;
  occurred_at?: string | Date | null;
  /** pg 的 jsonb 通常是对象；兼容驱动返回 JSON 字符串。 */
  details?: unknown;
}

export interface KnowledgeRelevanceQuantiles {
  samples: number;
  min: number | null;
  max: number | null;
  p50: number | null;
  p90: number | null;
  p95: number | null;
}

export interface KnowledgeRelevanceTenantSummary {
  tenantId: string;
  resolve: number;
  answered: number;
  refused: number;
  incomplete: number;
  refusalRate: number;
  providerDenied: number;
  providerUnavailable: number;
  topScore: KnowledgeRelevanceQuantiles;
  invalidConfigCounts: Record<string, number>;
}

export interface KnowledgeRelevanceSummary {
  schemaVersion: typeof KNOWLEDGE_RELEVANCE_SUMMARY_SCHEMA_VERSION;
  window: { from: string | null; to: string | null };
  totals: {
    resolve: number;
    answered: number;
    refused: number;
    incomplete: number;
    refusalRate: number;
    providerDenied: number;
    providerUnavailable: number;
  };
  byReason: Record<string, number>;
  byTenant: KnowledgeRelevanceTenantSummary[];
  topScore: KnowledgeRelevanceQuantiles;
  filtered: {
    candidateCount: number;
    filteredCount: number;
    returnedCount: number;
    /** `filteredCount / candidateCount`；无候选时为 0。 */
    filterRate: number;
  };
  invalidConfig: {
    affectedRows: number;
    byCode: Record<string, number>;
    tenants: string[];
  };
  limitations: Record<string, number>;
}

export type KnowledgeRelevanceAlertSeverity = 'critical' | 'warning' | 'info';

export type KnowledgeRelevanceAlertCode =
  | 'MIN_SCORE_INVALID'
  | 'CONFIG_INVALID'
  | 'SCORE_UNAVAILABLE'
  | 'REFUSAL_RATE_HIGH'
  | 'PROVIDER_DENIED_RATE_HIGH'
  | 'TOP_SCORE_P50_DROP';

export interface KnowledgeRelevanceAlertSignal {
  code: KnowledgeRelevanceAlertCode;
  severity: KnowledgeRelevanceAlertSeverity;
  fired: boolean;
  /** 面向值班人的一句话说明（英文，便于日志检索；不含正文）。 */
  summary: string;
  value: number | string | null;
  threshold: number | string | null;
}

export interface KnowledgeRelevanceAlertOptions {
  /** 统计类规则的最小样本数；配置类告警不受此限制。 */
  minSamples?: number;
  refusalRateHigh?: number;
  providerDeniedRateHigh?: number;
  /** 上一窗口 p50；为空则不做漂移判断。 */
  topScoreP50Baseline?: number | null;
  topScoreP50Drop?: number;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

const asNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const asString = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0) : [];

const asBoolean = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

const ratio = (part: number, total: number): number => (total > 0 ? Number((part / total).toFixed(6)) : 0);

/** 最近秩百分位；空样本返回 null（不用 0 伪造）。 */
export function knowledgeRelevancePercentile(sortedAscending: readonly number[], quantile: number): number | null {
  if (sortedAscending.length === 0) return null;
  const bounded = Math.min(1, Math.max(0, quantile));
  const rank = Math.max(1, Math.ceil(bounded * sortedAscending.length));
  return sortedAscending[Math.min(sortedAscending.length - 1, rank - 1)] ?? null;
}

function quantilesOf(values: readonly number[]): KnowledgeRelevanceQuantiles {
  const sorted = [...values].sort((left, right) => left - right);
  return {
    samples: sorted.length,
    min: sorted.length ? sorted[0] : null,
    max: sorted.length ? sorted[sorted.length - 1] : null,
    p50: knowledgeRelevancePercentile(sorted, 0.5),
    p90: knowledgeRelevancePercentile(sorted, 0.9),
    p95: knowledgeRelevancePercentile(sorted, 0.95),
  };
}

function countInto(target: Record<string, number>, key: string | null | undefined): void {
  const normalized = (key ?? '').trim();
  if (!normalized) return;
  target[normalized] = (target[normalized] ?? 0) + 1;
}

function detailsRecordOf(row: KnowledgeRelevanceAuditRow): Record<string, unknown> {
  const raw = row.details;
  if (typeof raw === 'string') {
    try {
      return asRecord(JSON.parse(raw)) ?? {};
    } catch {
      return {};
    }
  }
  return asRecord(raw) ?? {};
}

interface NormalizedAuditRow {
  tenantId: string;
  refused: boolean;
  answered: boolean;
  reason: string | null;
  topScore: number | null;
  candidateCount: number;
  filteredCount: number;
  returnedCount: number;
  invalidConfig: string[];
  limitations: string[];
  providerDenied: boolean;
  providerUnavailable: boolean;
}

function normalizeRow(row: KnowledgeRelevanceAuditRow): NormalizedAuditRow {
  const details = detailsRecordOf(row);
  const relevance = asRecord(details.relevance) ?? {};
  const refusal = asRecord(details.refusal) ?? {};
  const limitations = asStringArray(details.limitations);

  const reasonCode = asString(row.reason_code);
  const refusalCode = asString(refusal.code);
  const refusalReason = asString(refusal.reason);
  const refused = reasonCode === 'EVIDENCE_INSUFFICIENT' || refusalCode === 'EVIDENCE_INSUFFICIENT';
  const dataComplete = asBoolean(row.data_complete);

  const providerDenied = limitations.includes('PROVIDER_DENIED')
    || reasonCode === 'KNOWLEDGE_PROVIDER_DENIED'
    || refusalCode === 'KNOWLEDGE_PROVIDER_DENIED';
  const providerUnavailable = limitations.includes('KNOWLEDGE_PROVIDER_UNAVAILABLE')
    || reasonCode === 'KNOWLEDGE_PROVIDER_UNAVAILABLE';

  return {
    tenantId: asString(row.tenant_id) ?? '(unknown)',
    refused,
    answered: dataComplete === true && !refused,
    reason: refused ? (refusalReason ?? reasonCode ?? 'UNKNOWN') : null,
    topScore: asNumber(relevance.topScore) ?? asNumber(refusal.score),
    candidateCount: asNumber(relevance.candidateCount) ?? 0,
    filteredCount: asNumber(relevance.filteredCount) ?? 0,
    returnedCount: asNumber(relevance.returnedCount) ?? asNumber(row.item_count) ?? 0,
    invalidConfig: asStringArray(relevance.invalidConfig),
    limitations,
    providerDenied,
    providerUnavailable,
  };
}

interface TenantAccumulator {
  tenantId: string;
  resolve: number;
  answered: number;
  refused: number;
  incomplete: number;
  providerDenied: number;
  providerUnavailable: number;
  topScores: number[];
  invalidConfigCounts: Record<string, number>;
}

function newTenantAccumulator(tenantId: string): TenantAccumulator {
  return {
    tenantId,
    resolve: 0,
    answered: 0,
    refused: 0,
    incomplete: 0,
    providerDenied: 0,
    providerUnavailable: 0,
    topScores: [],
    invalidConfigCounts: {},
  };
}

function finalizeTenant(accumulator: TenantAccumulator): KnowledgeRelevanceTenantSummary {
  return {
    tenantId: accumulator.tenantId,
    resolve: accumulator.resolve,
    answered: accumulator.answered,
    refused: accumulator.refused,
    incomplete: accumulator.incomplete,
    refusalRate: ratio(accumulator.refused, accumulator.resolve),
    providerDenied: accumulator.providerDenied,
    providerUnavailable: accumulator.providerUnavailable,
    topScore: quantilesOf(accumulator.topScores),
    invalidConfigCounts: sortRecord(accumulator.invalidConfigCounts),
  };
}

function sortRecord(value: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
}

/**
 * 汇总审计行。纯函数、无副作用；不读取 `details.sources` 中的来源字段，更不读取正文。
 */
export function summarizeKnowledgeRelevanceAudit(
  rows: readonly KnowledgeRelevanceAuditRow[],
  options: { from?: string | null; to?: string | null } = {},
): KnowledgeRelevanceSummary {
  const tenants = new Map<string, TenantAccumulator>();
  const topScores: number[] = [];
  const byReason: Record<string, number> = {};
  const limitations: Record<string, number> = {};
  const invalidConfigByCode: Record<string, number> = {};
  const invalidConfigTenants = new Set<string>();

  let resolve = 0;
  let answered = 0;
  let refused = 0;
  let providerDenied = 0;
  let providerUnavailable = 0;
  let invalidConfigRows = 0;
  let filteredCount = 0;
  let returnedCount = 0;
  let candidateCount = 0;

  for (const row of rows) {
    const normalized = normalizeRow(row);
    const tenant = tenants.get(normalized.tenantId) ?? newTenantAccumulator(normalized.tenantId);
    tenants.set(normalized.tenantId, tenant);

    resolve += 1;
    tenant.resolve += 1;
    if (normalized.answered) {
      answered += 1;
      tenant.answered += 1;
    }
    if (normalized.refused) {
      refused += 1;
      tenant.refused += 1;
      countInto(byReason, normalized.reason);
    }
    if (!normalized.answered && !normalized.refused) tenant.incomplete += 1;
    if (normalized.providerDenied) {
      providerDenied += 1;
      tenant.providerDenied += 1;
    }
    if (normalized.providerUnavailable) {
      providerUnavailable += 1;
      tenant.providerUnavailable += 1;
    }
    if (normalized.topScore !== null) {
      topScores.push(normalized.topScore);
      tenant.topScores.push(normalized.topScore);
    }
    filteredCount += normalized.filteredCount;
    returnedCount += normalized.returnedCount;
    candidateCount += normalized.candidateCount;
    for (const limitation of normalized.limitations) countInto(limitations, limitation);
    if (normalized.invalidConfig.length > 0) {
      invalidConfigRows += 1;
      invalidConfigTenants.add(normalized.tenantId);
    }
    for (const code of normalized.invalidConfig) {
      countInto(invalidConfigByCode, code);
      countInto(tenant.invalidConfigCounts, code);
    }
  }

  return {
    schemaVersion: KNOWLEDGE_RELEVANCE_SUMMARY_SCHEMA_VERSION,
    window: {
      from: options.from ?? null,
      to: options.to ?? null,
    },
    totals: {
      resolve,
      answered,
      refused,
      incomplete: resolve - answered - refused,
      refusalRate: ratio(refused, resolve),
      providerDenied,
      providerUnavailable,
    },
    byReason: sortRecord(byReason),
    byTenant: [...tenants.values()]
      .map(finalizeTenant)
      .sort((left, right) => left.tenantId.localeCompare(right.tenantId)),
    topScore: quantilesOf(topScores),
    filtered: {
      candidateCount,
      filteredCount,
      returnedCount,
      filterRate: ratio(filteredCount, candidateCount),
    },
    invalidConfig: {
      affectedRows: invalidConfigRows,
      byCode: sortRecord(invalidConfigByCode),
      tenants: [...invalidConfigTenants].sort((left, right) => left.localeCompare(right)),
    },
    limitations: sortRecord(limitations),
  };
}

function alertSignal(
  code: KnowledgeRelevanceAlertCode,
  severity: KnowledgeRelevanceAlertSeverity,
  fired: boolean,
  summary: string,
  value: number | string | null,
  threshold: number | string | null,
): KnowledgeRelevanceAlertSignal {
  return { code, severity, fired, summary, value, threshold };
}

/**
 * 告警规则。`MIN_SCORE_NOT_IN_0_1` 是立即 critical：非法值会让阈值回退 0、阈值过滤失效
 * （fail-open），不能等样本数；其余统计规则要求 `minSamples`，避免低流量误报。
 */
export function evaluateKnowledgeRelevanceAlerts(
  summary: KnowledgeRelevanceSummary,
  options: KnowledgeRelevanceAlertOptions = {},
): KnowledgeRelevanceAlertSignal[] {
  const minSamples = options.minSamples ?? DEFAULT_KNOWLEDGE_RELEVANCE_ALERT_RULES.minSamples;
  const refusalRateHigh = options.refusalRateHigh ?? DEFAULT_KNOWLEDGE_RELEVANCE_ALERT_RULES.refusalRateHigh;
  const providerDeniedRateHigh = options.providerDeniedRateHigh ?? DEFAULT_KNOWLEDGE_RELEVANCE_ALERT_RULES.providerDeniedRateHigh;
  const topScoreP50Drop = options.topScoreP50Drop ?? DEFAULT_KNOWLEDGE_RELEVANCE_ALERT_RULES.topScoreP50Drop;
  const baseline = options.topScoreP50Baseline ?? null;

  const minScoreInvalid = summary.invalidConfig.byCode.MIN_SCORE_NOT_IN_0_1 ?? 0;
  const otherConfigInvalid = Object.entries(summary.invalidConfig.byCode)
    .filter(([code]) => code !== 'MIN_SCORE_NOT_IN_0_1')
    .reduce((sum, [, count]) => sum + count, 0);
  const scoreUnavailable = summary.byReason.SCORE_UNAVAILABLE ?? 0;
  const enoughSamples = summary.totals.resolve >= minSamples;
  const providerDeniedRate = ratio(summary.totals.providerDenied, summary.totals.resolve);
  const p50 = summary.topScore.p50;
  const p50DropFired = baseline !== null
    && summary.topScore.samples >= minSamples
    && p50 !== null
    && p50 <= baseline - topScoreP50Drop;

  return [
    alertSignal(
      'MIN_SCORE_INVALID',
      'critical',
      minScoreInvalid > 0,
      minScoreInvalid > 0
        ? 'KNOWLEDGE_RELEVANCE_MIN_SCORE is invalid; the threshold fell back to 0 and threshold filtering is NOT applied (fail-open). Fix or unset the env value before enabling production.'
        : 'KNOWLEDGE_RELEVANCE_MIN_SCORE is not invalid in this window.',
      minScoreInvalid,
      0,
    ),
    alertSignal(
      'CONFIG_INVALID',
      'warning',
      otherConfigInvalid > 0,
      otherConfigInvalid > 0
        ? 'One or more knowledge relevance config values are invalid; the gate failed safe (off/asset threshold ignored).'
        : 'No other relevance config invalidity in this window.',
      otherConfigInvalid,
      0,
    ),
    alertSignal(
      'SCORE_UNAVAILABLE',
      'critical',
      scoreUnavailable > 0,
      scoreUnavailable > 0
        ? 'The knowledge provider returned candidates without usable relevance scores while the threshold was enforced; answers were refused fail-closed. Treat as a provider contract regression.'
        : 'No SCORE_UNAVAILABLE refusal in this window.',
      scoreUnavailable,
      0,
    ),
    alertSignal(
      'REFUSAL_RATE_HIGH',
      'warning',
      enoughSamples && summary.totals.refusalRate > refusalRateHigh,
      enoughSamples
        ? `Refusal rate ${summary.totals.refusalRate} vs threshold ${refusalRateHigh}.`
        : `Not enough samples (${summary.totals.resolve}/${minSamples}) to evaluate the refusal-rate rule.`,
      summary.totals.refusalRate,
      refusalRateHigh,
    ),
    alertSignal(
      'PROVIDER_DENIED_RATE_HIGH',
      'warning',
      enoughSamples && providerDeniedRate > providerDeniedRateHigh,
      enoughSamples
        ? `Provider ACL denial rate ${providerDeniedRate} vs threshold ${providerDeniedRateHigh}.`
        : `Not enough samples (${summary.totals.resolve}/${minSamples}) to evaluate the provider-denied rule.`,
      providerDeniedRate,
      providerDeniedRateHigh,
    ),
    alertSignal(
      'TOP_SCORE_P50_DROP',
      'warning',
      p50DropFired,
      baseline === null
        ? 'No baseline top-score p50 supplied; drift rule not evaluated.'
        : `Top-score p50 ${p50 ?? 'n/a'} vs baseline ${baseline} (allowed drop ${topScoreP50Drop}).`,
      p50,
      baseline === null ? null : Number((baseline - topScoreP50Drop).toFixed(6)),
    ),
  ];
}

const prometheusLabelValue = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

const prometheusNumber = (value: number | null): string => {
  if (value === null || !Number.isFinite(value)) return 'NaN';
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
};

/**
 * Prometheus 文本格式。指标名固定为 `eaagp_knowledge_*`；标签只有 tenant/reason/code，
 * 不含查询、会话或来源信息。
 */
export function renderKnowledgeRelevanceMetrics(summary: KnowledgeRelevanceSummary): string {
  const lines: string[] = [];
  const header = (name: string, type: 'counter' | 'gauge', help: string): void => {
    lines.push(`# HELP ${name} ${help}`);
    lines.push(`# TYPE ${name} ${type}`);
  };

  header('eaagp_knowledge_resolve_total', 'counter', 'Knowledge resolve audit rows observed in the window.');
  lines.push(`eaagp_knowledge_resolve_total ${prometheusNumber(summary.totals.resolve)}`);
  for (const tenant of summary.byTenant) {
    lines.push(`eaagp_knowledge_resolve_total{tenant_id="${prometheusLabelValue(tenant.tenantId)}"} ${prometheusNumber(tenant.resolve)}`);
  }

  header('eaagp_knowledge_refusal_total', 'counter', 'Terminal EVIDENCE_INSUFFICIENT refusals (provider/ACL errors excluded).');
  lines.push(`eaagp_knowledge_refusal_total ${prometheusNumber(summary.totals.refused)}`);
  for (const tenant of summary.byTenant) {
    lines.push(`eaagp_knowledge_refusal_total{tenant_id="${prometheusLabelValue(tenant.tenantId)}"} ${prometheusNumber(tenant.refused)}`);
  }
  for (const [reason, count] of Object.entries(summary.byReason)) {
    lines.push(`eaagp_knowledge_refusal_total{reason="${prometheusLabelValue(reason)}"} ${prometheusNumber(count)}`);
  }

  header('eaagp_knowledge_refusal_ratio', 'gauge', 'refused / resolve over the window (provider/ACL errors excluded).');
  lines.push(`eaagp_knowledge_refusal_ratio ${prometheusNumber(summary.totals.refusalRate)}`);
  for (const tenant of summary.byTenant) {
    lines.push(`eaagp_knowledge_refusal_ratio{tenant_id="${prometheusLabelValue(tenant.tenantId)}"} ${prometheusNumber(tenant.refusalRate)}`);
  }

  header('eaagp_knowledge_top_score', 'gauge', 'Quantiles of details.relevance.topScore for resolved rows.');
  for (const quantile of ['0.5', '0.9', '0.95'] as const) {
    const key = quantile === '0.5' ? 'p50' : quantile === '0.9' ? 'p90' : 'p95';
    lines.push(`eaagp_knowledge_top_score{quantile="${quantile}"} ${prometheusNumber(summary.topScore[key])}`);
  }
  for (const tenant of summary.byTenant) {
    lines.push(`eaagp_knowledge_top_score{tenant_id="${prometheusLabelValue(tenant.tenantId)}",quantile="0.5"} ${prometheusNumber(tenant.topScore.p50)}`);
  }

  header('eaagp_knowledge_filtered_total', 'counter', 'Candidates filtered by the relevance threshold.');
  lines.push(`eaagp_knowledge_filtered_total ${prometheusNumber(summary.filtered.filteredCount)}`);
  header('eaagp_knowledge_returned_total', 'counter', 'Candidates returned after threshold filtering.');
  lines.push(`eaagp_knowledge_returned_total ${prometheusNumber(summary.filtered.returnedCount)}`);
  header('eaagp_knowledge_filter_ratio', 'gauge', 'filteredCount / candidateCount over the window.');
  lines.push(`eaagp_knowledge_filter_ratio ${prometheusNumber(summary.filtered.filterRate)}`);

  header('eaagp_knowledge_provider_denied_total', 'counter', 'Resolve rows whose limitations/reason report a provider ACL denial.');
  lines.push(`eaagp_knowledge_provider_denied_total ${prometheusNumber(summary.totals.providerDenied)}`);
  header('eaagp_knowledge_provider_unavailable_total', 'counter', 'Resolve rows whose limitations report the knowledge provider unavailable.');
  lines.push(`eaagp_knowledge_provider_unavailable_total ${prometheusNumber(summary.totals.providerUnavailable)}`);

  header('eaagp_knowledge_invalid_config_total', 'counter', 'Rows whose response/audit relevance.invalidConfig reported invalid configuration.');
  const invalidTotal = Object.values(summary.invalidConfig.byCode).reduce((sum, count) => sum + count, 0);
  lines.push(`eaagp_knowledge_invalid_config_total ${prometheusNumber(invalidTotal)}`);
  for (const [code, count] of Object.entries(summary.invalidConfig.byCode)) {
    lines.push(`eaagp_knowledge_invalid_config_total{code="${prometheusLabelValue(code)}"} ${prometheusNumber(count)}`);
  }

  return `${lines.join('\n')}\n`;
}
