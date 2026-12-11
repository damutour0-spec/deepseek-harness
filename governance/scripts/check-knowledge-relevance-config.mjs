#!/usr/bin/env node
/**
 * D1-3-OBS-MON：生产/验收启用前的相关性配置门禁（只读、不改 env）。
 *
 * 检查 `KNOWLEDGE_RELEVANCE_*` 与（可选）资产 `retrieval.scoreThreshold` 的合法性：
 *   - `MIN_SCORE_NOT_IN_0_1` → 退出 1（阈值会回退 0、过滤失效，fail-open）；
 *   - `ENABLED_NOT_BOOLEAN` / `ASSET_SCORE_THRESHOLD_NOT_IN_0_1` → 退出 1；
 *   - 合法 → 输出解析结果并退出 0。
 *
 * 运行（在 governance/ 下）：
 *   node --import tsx scripts/check-knowledge-relevance-config.mjs --tenant=tenant-a
 *   node --import tsx scripts/check-knowledge-relevance-config.mjs --tenant=tenant-a --asset-score-threshold=0.35
 *
 * 这是**告警门禁**：生产 `.env.prod` 是否实际设置由变更单控制，本脚本不写 env、不启 gate。
 */
import { resolveKnowledgeRelevancePolicy } from '../src/knowledge/relevance-gate.ts';

function argValue(name, fallback = null) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const tenantId = argValue('tenant');
if (!tenantId) {
  process.stderr.write('[knowledge-relevance-config] --tenant=<tenantId> is required (scope is explicit, never global)\n');
  process.exit(1);
}

const assetRaw = argValue('asset-score-threshold');
const assetScoreThreshold = assetRaw === null ? undefined : Number(assetRaw);
if (assetRaw !== null && !Number.isFinite(assetScoreThreshold)) {
  process.stderr.write('[knowledge-relevance-config] --asset-score-threshold must be a number\n');
  process.exit(1);
}

const policy = resolveKnowledgeRelevancePolicy({
  env: process.env,
  tenantId,
  assetScoreThreshold,
});

const output = {
  event: 'KNOWLEDGE_RELEVANCE_CONFIG_CHECK',
  tenantId,
  enabled: policy.enabled,
  applied: policy.applied,
  gate: policy.gate,
  tenantMatched: policy.tenantMatched,
  threshold: policy.threshold,
  thresholdSource: policy.thresholdSource,
  policyVersion: policy.policyVersion,
  invalidConfig: policy.invalidConfig,
  ok: policy.invalidConfig.length === 0,
};

process.stdout.write(`${JSON.stringify(output)}\n`);
if (policy.invalidConfig.length > 0) {
  process.stderr.write(`[knowledge-relevance-config] invalid configuration: ${policy.invalidConfig.join(', ')}\n`);
  process.exit(1);
}
