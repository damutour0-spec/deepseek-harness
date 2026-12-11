/**
 * D1-3：Knowledge 检索「证据充分性」门（最低相关性阈值 + 明确拒答信号）。
 *
 * 背景：P1 C1 验收（`docs/ops/post-p1-execution-evidence.md` §9.4/§11.5）确认
 * `Runtime Resolve` 对无关问题仍返回低分 chunk 且 `dataComplete=true`，不会表达「不知道」。
 * 本模块只做一件事：在**已验签来源/版本/digest 的候选 chunk**之上，判断证据是否足够；
 * 不足时返回 `EVIDENCE_INSUFFICIENT`，**不编造、不降级成低分内容**。
 *
 * 配置（全部可选；缺省 = 关闭 / 阈值 0）：
 *   | key | 默认 | 语义 |
 *   |---|---|---|
 *   | `KNOWLEDGE_RELEVANCE_GATE_ENABLED` | `false` | 仅 `true` 打开；其他值 fail-safe 关闭 |
 *   | `KNOWLEDGE_RELEVANCE_MIN_SCORE` | 未设置 | `0..1`；显式设置时优先于资产声明 |
 *   | `KNOWLEDGE_RELEVANCE_TENANTS` | 空 | 逗号分隔租户白名单；**空 = 不对任何租户生效**（不提供全局开关） |
 *   | `KNOWLEDGE_RELEVANCE_POLICY_VERSION` | `d1-3-relevance-gate-v1` | 写入响应/审计的策略版本 |
 *
 * 阈值来源优先级：
 *   1. 环境 `KNOWLEDGE_RELEVANCE_MIN_SCORE`（显式覆盖，含 `0` = 关闭阈值过滤但保留无证据拒答）；
 *   2. 已签名的 Knowledge 内容 `retrieval.scoreThreshold`（资产声明的检索阈值，默认 0）；
 *   3. `0`。
 *
 * 边界：
 *   - 本模块不访问 Provider、不读数据库、不改变 chunk 正文/来源/版本/digest；
 *   - 低分过滤只作用于**已通过 P9 反伪造校验**的条目；refusal 只携带来源元数据，不携带正文；
 *   - `score` 缺失的条目在阈值生效时视为不可判定，fail-closed（`SCORE_UNAVAILABLE`）；
 *   - 无证据（Provider 返回 0 条）即使门关闭也返回 `NO_EVIDENCE`，避免把「空结果」伪装成完整答案。
 *
 * 可观测性（D1-3-OBS）：
 *   - 配置校验失败原因不再只留在进程内 `policy.invalidConfig`，而是回显到
 *     `evaluateKnowledgeEvidence().relevance.invalidConfig`（响应 `relevance` 与审计
 *     `details.relevance` 同源）；同时由 `warnInvalidKnowledgeRelevanceConfig()` 输出结构化
 *     WARN 日志（同签名每进程只告警一次，避免按请求刷屏）。
 *   - 非法配置仍然是 fail-safe（不抛异常、不 5xx），但**不再静默**：可被日志/审计/告警消费，
 *     其中 `MIN_SCORE_NOT_IN_0_1` 会明确提示「阈值回退 0、阈值过滤未生效」。
 */

export const KNOWLEDGE_RELEVANCE_GATE_ENV = Object.freeze({
  ENABLED: 'KNOWLEDGE_RELEVANCE_GATE_ENABLED',
  MIN_SCORE: 'KNOWLEDGE_RELEVANCE_MIN_SCORE',
  TENANTS: 'KNOWLEDGE_RELEVANCE_TENANTS',
  POLICY_VERSION: 'KNOWLEDGE_RELEVANCE_POLICY_VERSION',
} as const);

export const DEFAULT_KNOWLEDGE_RELEVANCE_POLICY_VERSION = 'd1-3-relevance-gate-v1';
export const EVIDENCE_INSUFFICIENT = 'EVIDENCE_INSUFFICIENT';

export type KnowledgeRelevanceReason =
  | 'NO_EVIDENCE'
  | 'BELOW_RELEVANCE_THRESHOLD'
  | 'SCORE_UNAVAILABLE';

export type KnowledgeRelevanceThresholdSource = 'env' | 'asset' | 'none';

export interface KnowledgeRelevancePolicy {
  /** 配置是否声明开启（不包含租户/阈值判定）。 */
  enabled: boolean;
  /** 对本租户、本资产是否真正生效。 */
  applied: boolean;
  gate: 'off' | 'enforce';
  policyVersion: string;
  threshold: number;
  thresholdSource: KnowledgeRelevanceThresholdSource;
  /** 生效阈值（= threshold；保留字段便于审计直读）。 */
  minScore: number;
  tenantScope: string[];
  tenantMatched: boolean;
  invalidConfig: string[];
}

export interface KnowledgeEvidenceCandidate {
  chunkId: string;
  sourceRef: string;
  sourceVersion: string | null;
  contentDigest: string;
  score: number | null;
}

export interface KnowledgeEvidenceRefusal {
  code: typeof EVIDENCE_INSUFFICIENT;
  reason: KnowledgeRelevanceReason;
  policyVersion: string;
  threshold: number;
  /** 最高候选得分；无候选或全部无分数时为 null。 */
  score: number | null;
  candidateCount: number;
  returnedCount: 0;
  message: string;
  /** 只含来源/版本/digest/得分，不含正文（拒答不泄露内容）。 */
  candidates: KnowledgeEvidenceCandidate[];
}

export interface KnowledgeRelevanceEcho {
  gate: 'off' | 'enforce';
  applied: boolean;
  policyVersion: string;
  threshold: number;
  thresholdSource: KnowledgeRelevanceThresholdSource;
  enabled: boolean;
  tenantMatched: boolean;
  candidateCount: number;
  returnedCount: number;
  filteredCount: number;
  topScore: number | null;
  /**
   * D1-3-OBS：配置校验失败原因（空数组 = 配置合法）。
   * 与 `KnowledgeRelevancePolicy.invalidConfig` 同源，随响应 `relevance` 和审计
   * `details.relevance` 落库，避免非法配置静默 fail-open。
   */
  invalidConfig: string[];
}

export interface KnowledgeEvidenceItem {
  chunkId: string;
  sourceRef: string;
  sourceVersion: string | null;
  contentDigest: string;
  score?: number | null;
}

export interface KnowledgeEvidenceDecision<T extends KnowledgeEvidenceItem> {
  items: T[];
  refusal: KnowledgeEvidenceRefusal | null;
  relevance: KnowledgeRelevanceEcho;
  dataComplete: boolean;
  limitations: string[];
}

const MAX_ECHO_CANDIDATES = 50;

const readNumber = (value: unknown): number | null => {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
};

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const normalizeTenants = (value: unknown): string[] => {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 100);
};

const normalizePolicyVersion = (value: unknown): string => {
  const text = String(value ?? '').trim();
  if (!text || text.length > 128) return DEFAULT_KNOWLEDGE_RELEVANCE_POLICY_VERSION;
  return text;
};

/** 告警去重签名（`invalidConfig` + 租户）；进程重启即清空，避免同一笔误按请求刷屏。 */
const warnedConfigSignatures = new Set<string>();

/** 运维/测试用：清空告警去重状态（例如配置热修复后重新开始告警）。 */
export function resetKnowledgeRelevanceConfigWarnings(): void {
  warnedConfigSignatures.clear();
}

export interface KnowledgeRelevanceConfigAlert {
  surface: 'startup' | 'runtime-resolve' | string;
  tenantId?: string | null;
}

const INVALID_CONFIG_HINTS: Record<string, string> = {
  MIN_SCORE_NOT_IN_0_1:
    'KNOWLEDGE_RELEVANCE_MIN_SCORE is not a number in [0,1]; the threshold fell back to 0 and threshold filtering is NOT applied (fail-safe). Fix the env value or unset it.',
  ENABLED_NOT_BOOLEAN:
    'KNOWLEDGE_RELEVANCE_GATE_ENABLED is neither true nor false; the gate is treated as disabled (fail-safe).',
  ASSET_SCORE_THRESHOLD_NOT_IN_0_1:
    'the signed asset retrieval.scoreThreshold is not in [0,1]; the asset threshold was ignored (fail-safe).',
};

/**
 * D1-3-OBS：配置非法时输出结构化 WARN 日志（stderr/console.warn），返回本次输出的行（重复/合法 → null）。
 *
 * 只做可观测性，不改变 fail-safe 语义、不抛异常；同一 `invalidConfig + 租户` 在进程内只告警一次。
 * 调用点：运行时策略解析后（`runtime-resolve.ts`）与进程启动时（`index.ts`）。
 */
export function warnInvalidKnowledgeRelevanceConfig(
  policy: Pick<KnowledgeRelevancePolicy, 'invalidConfig' | 'policyVersion'>,
  context: KnowledgeRelevanceConfigAlert = { surface: 'runtime-resolve' },
): string | null {
  const invalidConfig = policy?.invalidConfig ?? [];
  if (invalidConfig.length === 0) return null;
  const signature = `${[...invalidConfig].sort().join(',')}|${context.tenantId ?? ''}`;
  if (warnedConfigSignatures.has(signature)) return null;
  warnedConfigSignatures.add(signature);
  const hints = invalidConfig.map((code) => INVALID_CONFIG_HINTS[code]).filter(Boolean);
  const payload = {
    event: 'KNOWLEDGE_RELEVANCE_CONFIG_INVALID',
    level: 'WARN',
    surface: context.surface,
    tenantId: context.tenantId ?? null,
    policyVersion: policy.policyVersion,
    invalidConfig: [...invalidConfig],
    impact: 'relevance gate falls back to fail-safe (gate off or threshold 0); low-score evidence may be returned without threshold filtering, and refusals may be suppressed',
    ...(hints.length ? { hints } : {}),
  };
  const line = `[knowledge-relevance-gate] ${JSON.stringify(payload)}`;
  console.warn(line);
  return line;
}

/**
 * 解析运行时策略。无效数值 fail-safe：阈值回退到资产声明/0，开关回退 false，
 * 并在 `invalidConfig` 中留下可审计的原因（不抛异常，避免把配置笔误变成 500）。
 */
export function resolveKnowledgeRelevancePolicy(input: {
  env?: Record<string, string | undefined>;
  tenantId: string;
  /** 已签名 Knowledge 内容的 `retrieval.scoreThreshold`（可选）。 */
  assetScoreThreshold?: unknown;
}): KnowledgeRelevancePolicy {
  const env = input.env ?? {};
  const invalidConfig: string[] = [];

  const rawEnabled = String(env[KNOWLEDGE_RELEVANCE_GATE_ENV.ENABLED] ?? '').trim().toLowerCase();
  let enabled = false;
  if (rawEnabled === 'true') enabled = true;
  else if (rawEnabled && rawEnabled !== 'false') invalidConfig.push('ENABLED_NOT_BOOLEAN');

  const envThresholdRaw = String(env[KNOWLEDGE_RELEVANCE_GATE_ENV.MIN_SCORE] ?? '').trim();
  const assetThresholdRaw = readNumber(input.assetScoreThreshold);
  let threshold = 0;
  let thresholdSource: KnowledgeRelevanceThresholdSource = 'none';
  if (envThresholdRaw) {
    const parsed = readNumber(envThresholdRaw);
    if (parsed === null || parsed < 0 || parsed > 1) invalidConfig.push('MIN_SCORE_NOT_IN_0_1');
    else {
      threshold = clamp01(parsed);
      thresholdSource = 'env';
    }
  } else if (assetThresholdRaw !== null && assetThresholdRaw >= 0 && assetThresholdRaw <= 1 && assetThresholdRaw > 0) {
    threshold = clamp01(assetThresholdRaw);
    thresholdSource = 'asset';
  } else if (assetThresholdRaw !== null && (assetThresholdRaw < 0 || assetThresholdRaw > 1)) {
    invalidConfig.push('ASSET_SCORE_THRESHOLD_NOT_IN_0_1');
  }

  const tenantScope = normalizeTenants(env[KNOWLEDGE_RELEVANCE_GATE_ENV.TENANTS]);
  const tenantMatched = tenantScope.includes(String(input.tenantId ?? '').trim());
  const applied = enabled && tenantMatched && threshold > 0;

  return {
    enabled,
    applied,
    gate: applied ? 'enforce' : 'off',
    policyVersion: normalizePolicyVersion(env[KNOWLEDGE_RELEVANCE_GATE_ENV.POLICY_VERSION]),
    threshold,
    thresholdSource,
    minScore: threshold,
    tenantScope,
    tenantMatched,
    invalidConfig,
  };
}

const scoreOf = (item: KnowledgeEvidenceItem): number | null => {
  const value = readNumber(item.score);
  return value === null ? null : clamp01(value);
};

const candidateOf = (item: KnowledgeEvidenceItem): KnowledgeEvidenceCandidate => ({
  chunkId: item.chunkId,
  sourceRef: item.sourceRef,
  sourceVersion: item.sourceVersion,
  contentDigest: item.contentDigest,
  score: scoreOf(item),
});

function refusalOf(
  policy: KnowledgeRelevancePolicy,
  reason: KnowledgeRelevanceReason,
  candidates: KnowledgeEvidenceCandidate[],
  message: string,
): KnowledgeEvidenceRefusal {
  const topScore = candidates.reduce<number | null>(
    (best, candidate) => (candidate.score !== null && (best === null || candidate.score > best) ? candidate.score : best),
    null,
  );
  return {
    code: EVIDENCE_INSUFFICIENT,
    reason,
    policyVersion: policy.policyVersion,
    threshold: policy.threshold,
    score: topScore,
    candidateCount: candidates.length,
    returnedCount: 0,
    message,
    candidates: candidates.slice(0, MAX_ECHO_CANDIDATES),
  };
}

/**
 * 证据充分性判定（纯函数）。返回的 `items` 已按阈值过滤；`refusal` 非空时 `items=[]`。
 * `relevance` 无论门开关都会回显候选/得分，便于验收校准与审计（不改变返回内容）。
 */
export function evaluateKnowledgeEvidence<T extends KnowledgeEvidenceItem>(
  items: T[],
  policy: KnowledgeRelevancePolicy,
): KnowledgeEvidenceDecision<T> {
  const candidates = items.map(candidateOf);
  const topScore = candidates.reduce<number | null>(
    (best, candidate) => (candidate.score !== null && (best === null || candidate.score > best) ? candidate.score : best),
    null,
  );
  const baseRelevance: KnowledgeRelevanceEcho = {
    gate: policy.gate,
    applied: policy.applied,
    policyVersion: policy.policyVersion,
    threshold: policy.threshold,
    thresholdSource: policy.thresholdSource,
    enabled: policy.enabled,
    tenantMatched: policy.tenantMatched,
    candidateCount: candidates.length,
    returnedCount: items.length,
    filteredCount: 0,
    topScore,
    invalidConfig: [...policy.invalidConfig],
  };

  if (items.length === 0) {
    const refusal = refusalOf(policy, 'NO_EVIDENCE', candidates,
      'no evidence was returned by the knowledge provider; refusing to answer without sources');
    return {
      items: [],
      refusal,
      relevance: { ...baseRelevance, returnedCount: 0 },
      dataComplete: false,
      limitations: [EVIDENCE_INSUFFICIENT],
    };
  }

  if (!policy.applied) {
    return {
      items,
      refusal: null,
      relevance: baseRelevance,
      dataComplete: true,
      limitations: [],
    };
  }

  const scored = items.filter((item) => scoreOf(item) !== null);
  if (scored.length === 0) {
    const refusal = refusalOf(policy, 'SCORE_UNAVAILABLE', candidates,
      'the knowledge provider returned candidates without a usable relevance score; refusing to answer (fail-closed)');
    return {
      items: [],
      refusal,
      relevance: { ...baseRelevance, returnedCount: 0 },
      dataComplete: false,
      limitations: [EVIDENCE_INSUFFICIENT],
    };
  }

  const eligible = scored.filter((item) => (scoreOf(item) as number) >= policy.threshold);
  if (eligible.length === 0) {
    const refusal = refusalOf(policy, 'BELOW_RELEVANCE_THRESHOLD', candidates,
      `the best evidence score ${topScore ?? 'n/a'} is below the relevance threshold ${policy.threshold}; refusing to answer without sufficient evidence`);
    return {
      items: [],
      refusal,
      relevance: { ...baseRelevance, returnedCount: 0, filteredCount: items.length },
      dataComplete: false,
      limitations: [EVIDENCE_INSUFFICIENT],
    };
  }

  return {
    items: eligible,
    refusal: null,
    relevance: {
      ...baseRelevance,
      returnedCount: eligible.length,
      filteredCount: items.length - eligible.length,
      topScore: eligible.reduce<number | null>(
        (best, item) => {
          const score = scoreOf(item) as number;
          return best === null || score > best ? score : best;
        },
        null,
      ),
    },
    dataComplete: true,
    limitations: [],
  };
}
