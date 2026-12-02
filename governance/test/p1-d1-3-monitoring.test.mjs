// D1-3-OBS-MON：拒答率 / top score / invalidConfig 监控规则测试（无 DB、无 Provider）。
//
// 覆盖：
//   - 审计行 → 拒答率、按原因/租户拆分、top score p50/p90/p95、过滤比；
//   - Provider/ACL 错误不计入拒答率；
//   - `MIN_SCORE_NOT_IN_0_1` 立即 critical（不受最小样本数限制），其他配置非法为 warning；
//   - `SCORE_UNAVAILABLE` 任意出现即 critical；拒答率/Provider 拒绝率/分数漂移按最小样本数判定；
//   - Prometheus 文本包含稳定指标名，且不泄露查询/来源/正文；
//   - 空窗口不伪造基线（比率 0、分位数 NaN）。
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_KNOWLEDGE_RELEVANCE_ALERT_RULES,
  evaluateKnowledgeRelevanceAlerts,
  renderKnowledgeRelevanceMetrics,
  summarizeKnowledgeRelevanceAudit,
} from '../src/knowledge/relevance-observability.ts';

function observed({
  tenantId = 'tenant-a',
  topScore = 0.5,
  threshold = 0.35,
  candidateCount = 1,
  filteredCount = 0,
  returnedCount = 1,
  invalidConfig = [],
  limitations = [],
} = {}) {
  return {
    tenant_id: tenantId,
    asset_version_id: 'knowledge.mfg-quality@1.0.0',
    reason_code: null,
    data_complete: true,
    item_count: returnedCount,
    denied_count: 0,
    details: {
      limitations,
      relevance: {
        gate: 'enforce',
        applied: true,
        topScore,
        threshold,
        candidateCount,
        filteredCount,
        returnedCount,
        invalidConfig,
      },
      refusal: null,
      sources: [{ sourceRef: 'secret-source.pdf', contentDigest: 'sha256:' + 'a'.repeat(64), score: topScore }],
    },
  };
}

function refused({
  tenantId = 'tenant-a',
  reason = 'BELOW_RELEVANCE_THRESHOLD',
  topScore = 0.1,
  threshold = 0.35,
  candidateCount = 2,
  filteredCount = 2,
  invalidConfig = [],
} = {}) {
  return {
    tenant_id: tenantId,
    asset_version_id: 'knowledge.mfg-quality@1.0.0',
    reason_code: 'EVIDENCE_INSUFFICIENT',
    data_complete: false,
    item_count: 0,
    denied_count: 0,
    details: {
      limitations: ['EVIDENCE_INSUFFICIENT'],
      relevance: {
        gate: 'enforce',
        applied: true,
        topScore,
        threshold,
        candidateCount,
        filteredCount,
        returnedCount: 0,
        invalidConfig,
      },
      refusal: {
        code: 'EVIDENCE_INSUFFICIENT',
        reason,
        policyVersion: 'd1-3-relevance-gate-v1',
        threshold,
        score: topScore,
        candidateCount,
        returnedCount: 0,
      },
    },
  };
}

function providerError({ tenantId = 'tenant-a', limitation = 'PROVIDER_DENIED' } = {}) {
  return {
    tenant_id: tenantId,
    asset_version_id: 'knowledge.mfg-quality@1.0.0',
    reason_code: null,
    data_complete: false,
    item_count: 0,
    denied_count: limitation === 'PROVIDER_DENIED' ? 1 : 0,
    details: {
      limitations: [limitation],
      relevance: {
        gate: 'off',
        applied: false,
        topScore: null,
        threshold: 0.35,
        candidateCount: 0,
        filteredCount: 0,
        returnedCount: 0,
        invalidConfig: [],
      },
      refusal: null,
    },
  };
}

test('汇总：拒答率 0.2、按原因拆分、top score p50/p90/p95 与过滤比', () => {
  const summary = summarizeKnowledgeRelevanceAudit([
    observed({ topScore: 0.2 }),
    observed({ topScore: 0.4 }),
    observed({ topScore: 0.6 }),
    observed({ topScore: 0.8 }),
    refused({ topScore: 0.1 }),
  ]);

  assert.equal(summary.schemaVersion, 'eaagp.knowledge-relevance-summary/v1');
  assert.equal(summary.totals.resolve, 5);
  assert.equal(summary.totals.answered, 4);
  assert.equal(summary.totals.refused, 1);
  assert.equal(summary.totals.refusalRate, 0.2);
  assert.deepEqual(summary.byReason, { BELOW_RELEVANCE_THRESHOLD: 1 });

  assert.equal(summary.topScore.samples, 5);
  assert.equal(summary.topScore.min, 0.1);
  assert.equal(summary.topScore.max, 0.8);
  assert.equal(summary.topScore.p50, 0.4);
  assert.equal(summary.topScore.p90, 0.8);
  assert.equal(summary.topScore.p95, 0.8);

  assert.equal(summary.filtered.candidateCount, 6);
  assert.equal(summary.filtered.filteredCount, 2);
  assert.equal(summary.filtered.returnedCount, 4);
  assert.equal(summary.filtered.filterRate, 0.333333);

  assert.equal(summary.byTenant.length, 1);
  assert.equal(summary.byTenant[0].tenantId, 'tenant-a');
  assert.equal(summary.byTenant[0].refusalRate, 0.2);
  assert.equal(summary.byTenant[0].topScore.p50, 0.4);
});

test('MIN_SCORE 非法：1 条样本即触发 critical；其他配置非法仅 warning；合法不告警', () => {
  const invalidMin = summarizeKnowledgeRelevanceAudit([
    observed({ invalidConfig: ['MIN_SCORE_NOT_IN_0_1'] }),
  ]);
  assert.equal(invalidMin.invalidConfig.affectedRows, 1);
  assert.deepEqual(invalidMin.invalidConfig.byCode, { MIN_SCORE_NOT_IN_0_1: 1 });
  assert.deepEqual(invalidMin.invalidConfig.tenants, ['tenant-a']);
  const minAlerts = evaluateKnowledgeRelevanceAlerts(invalidMin);
  const minRule = minAlerts.find((alert) => alert.code === 'MIN_SCORE_INVALID');
  assert.equal(minRule?.fired, true);
  assert.equal(minRule?.severity, 'critical');
  assert.match(minRule?.summary ?? '', /fell back to 0/);
  assert.equal(minAlerts.find((alert) => alert.code === 'CONFIG_INVALID')?.fired, false);

  const otherInvalid = summarizeKnowledgeRelevanceAudit([
    observed({ invalidConfig: ['ENABLED_NOT_BOOLEAN'] }),
  ]);
  const otherAlerts = evaluateKnowledgeRelevanceAlerts(otherInvalid);
  assert.equal(otherAlerts.find((alert) => alert.code === 'CONFIG_INVALID')?.fired, true);
  assert.equal(otherAlerts.find((alert) => alert.code === 'MIN_SCORE_INVALID')?.fired, false);

  const legal = summarizeKnowledgeRelevanceAudit([observed()]);
  const legalAlerts = evaluateKnowledgeRelevanceAlerts(legal);
  assert.equal(legalAlerts.find((alert) => alert.code === 'MIN_SCORE_INVALID')?.fired, false);
  assert.equal(legalAlerts.find((alert) => alert.code === 'CONFIG_INVALID')?.fired, false);
  assert.equal(legal.invalidConfig.affectedRows, 0);
});

test('拒答率规则：低于最小样本数不告警，达到样本数且超过阈值告警', () => {
  const summary = summarizeKnowledgeRelevanceAudit([
    refused({ reason: 'NO_EVIDENCE' }),
    refused({ reason: 'BELOW_RELEVANCE_THRESHOLD' }),
    observed({ topScore: 0.5 }),
    observed({ topScore: 0.6 }),
  ]);
  assert.equal(summary.totals.refusalRate, 0.5);

  const lowTraffic = evaluateKnowledgeRelevanceAlerts(summary, { minSamples: 20 });
  assert.equal(lowTraffic.find((alert) => alert.code === 'REFUSAL_RATE_HIGH')?.fired, false);

  const enoughTraffic = evaluateKnowledgeRelevanceAlerts(summary, { minSamples: 4, refusalRateHigh: 0.3 });
  const rule = enoughTraffic.find((alert) => alert.code === 'REFUSAL_RATE_HIGH');
  assert.equal(rule?.fired, true);
  assert.equal(rule?.value, 0.5);
  assert.equal(rule?.threshold, 0.3);
});

test('SCORE_UNAVAILABLE 任意出现即 critical；Provider/ACL 错误不计入拒答率', () => {
  const summary = summarizeKnowledgeRelevanceAudit([
    refused({ reason: 'SCORE_UNAVAILABLE', topScore: 0.5, candidateCount: 1, filteredCount: 0 }),
    providerError({ limitation: 'PROVIDER_DENIED' }),
  ]);

  assert.equal(summary.totals.resolve, 2);
  assert.equal(summary.totals.refused, 1);
  assert.equal(summary.totals.refusalRate, 0.5);
  assert.equal(summary.totals.providerDenied, 1);
  assert.equal(summary.totals.incomplete, 1);
  assert.deepEqual(summary.byReason, { SCORE_UNAVAILABLE: 1 });
  assert.deepEqual(summary.limitations, { EVIDENCE_INSUFFICIENT: 1, PROVIDER_DENIED: 1 });

  const alerts = evaluateKnowledgeRelevanceAlerts(summary);
  assert.equal(alerts.find((alert) => alert.code === 'SCORE_UNAVAILABLE')?.fired, true);
  assert.equal(alerts.find((alert) => alert.code === 'SCORE_UNAVAILABLE')?.severity, 'critical');
  // 只有 2 条样本，低于默认 20，Provider 拒绝率规则不误报。
  assert.equal(alerts.find((alert) => alert.code === 'PROVIDER_DENIED_RATE_HIGH')?.fired, false);
});

test('top score 分布漂移：给定 baseline 且样本足够时告警', () => {
  const summary = summarizeKnowledgeRelevanceAudit([
    observed({ topScore: 0.2 }),
    observed({ topScore: 0.25 }),
    observed({ topScore: 0.3 }),
    observed({ topScore: 0.35 }),
  ]);
  assert.equal(summary.topScore.p50, 0.25);

  const noBaseline = evaluateKnowledgeRelevanceAlerts(summary, { minSamples: 4 });
  assert.equal(noBaseline.find((alert) => alert.code === 'TOP_SCORE_P50_DROP')?.fired, false);

  const baseline = evaluateKnowledgeRelevanceAlerts(summary, {
    minSamples: 4,
    topScoreP50Baseline: 0.5,
    topScoreP50Drop: 0.1,
  });
  const rule = baseline.find((alert) => alert.code === 'TOP_SCORE_P50_DROP');
  assert.equal(rule?.fired, true);
  assert.equal(rule?.threshold, 0.4);
});

test('按租户拆分：不同租户的拒答率与 invalidConfig 计数互不混算', () => {
  const summary = summarizeKnowledgeRelevanceAudit([
    observed({ tenantId: 'tenant-a', topScore: 0.5 }),
    refused({ tenantId: 'tenant-a', topScore: 0.1 }),
    observed({ tenantId: 'tenant-b', topScore: 0.6, invalidConfig: ['ASSET_SCORE_THRESHOLD_NOT_IN_0_1'] }),
  ]);
  assert.deepEqual(summary.byTenant.map((item) => item.tenantId), ['tenant-a', 'tenant-b']);
  assert.equal(summary.byTenant[0].refusalRate, 0.5);
  assert.equal(summary.byTenant[1].refusalRate, 0);
  assert.deepEqual(summary.byTenant[1].invalidConfigCounts, { ASSET_SCORE_THRESHOLD_NOT_IN_0_1: 1 });
  assert.deepEqual(summary.invalidConfig.tenants, ['tenant-b']);
});

test('details 为 JSON 字符串（驱动差异）时同样可解析，空窗口不伪造基线', () => {
  const stringRow = {
    tenant_id: 'tenant-a',
    reason_code: 'EVIDENCE_INSUFFICIENT',
    data_complete: false,
    item_count: 0,
    details: JSON.stringify({
      limitations: ['EVIDENCE_INSUFFICIENT'],
      relevance: { topScore: 0.2, candidateCount: 1, filteredCount: 1, returnedCount: 0, invalidConfig: [] },
      refusal: { code: 'EVIDENCE_INSUFFICIENT', reason: 'BELOW_RELEVANCE_THRESHOLD', score: 0.2 },
    }),
  };
  const parsed = summarizeKnowledgeRelevanceAudit([stringRow]);
  assert.equal(parsed.totals.refused, 1);
  assert.equal(parsed.topScore.p50, 0.2);

  const empty = summarizeKnowledgeRelevanceAudit([], { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' });
  assert.deepEqual(empty.window, { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' });
  assert.equal(empty.totals.resolve, 0);
  assert.equal(empty.totals.refusalRate, 0);
  assert.equal(empty.topScore.p50, null);
  assert.equal(empty.topScore.samples, 0);
  assert.equal(empty.invalidConfig.affectedRows, 0);

  const alerts = evaluateKnowledgeRelevanceAlerts(empty);
  assert.equal(alerts.find((alert) => alert.code === 'REFUSAL_RATE_HIGH')?.fired, false);
  assert.equal(alerts.find((alert) => alert.code === 'MIN_SCORE_INVALID')?.fired, false);
});

test('Prometheus 文本：稳定指标名、无来源/正文泄露、空窗口 uses NaN', () => {
  const summary = summarizeKnowledgeRelevanceAudit([
    observed({ topScore: 0.5 }),
    refused({ topScore: 0.1, invalidConfig: ['MIN_SCORE_NOT_IN_0_1'] }),
  ]);
  const text = renderKnowledgeRelevanceMetrics(summary);
  for (const metric of [
    'eaagp_knowledge_resolve_total 2',
    'eaagp_knowledge_refusal_total 1',
    'eaagp_knowledge_refusal_ratio 0.5',
    'eaagp_knowledge_top_score{quantile="0.5"} 0.1',
    'eaagp_knowledge_filter_ratio',
    'eaagp_knowledge_invalid_config_total{code="MIN_SCORE_NOT_IN_0_1"} 1',
  ]) {
    assert.ok(text.includes(metric), `missing metric line: ${metric}`);
  }
  assert.equal(text.includes('secret-source.pdf'), false);
  assert.equal(text.includes('sha256:'), false);
  assert.equal(text.includes('contentDigest'), false);

  const emptyText = renderKnowledgeRelevanceMetrics(summarizeKnowledgeRelevanceAudit([]));
  assert.match(emptyText, /eaagp_knowledge_top_score\{quantile="0.5"\} NaN/);
  assert.equal(DEFAULT_KNOWLEDGE_RELEVANCE_ALERT_RULES.minSamples, 20);
});
