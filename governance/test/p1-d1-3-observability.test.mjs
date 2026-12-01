// D1-3-OBS：相关性门「配置非法」可观测性测试（无 DB / 无 Provider）。
//
// 覆盖：
//   - 非法 MIN_SCORE / ENABLED / 资产阈值 → `invalidConfig` 进入 relevance 回显（响应/审计同源）；
//   - MIN_SCORE 非法时阈值回退 0、门不生效（fail-safe），但不再是静默失败；
//   - 结构化 WARN 日志（含「阈值回退 0」提示）与同签名去重、reset 行为；
//   - 默认/合法配置：invalidConfig=[] 且不产生告警（gate 默认关闭不变）。
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EVIDENCE_INSUFFICIENT,
  evaluateKnowledgeEvidence,
  resetKnowledgeRelevanceConfigWarnings,
  resolveKnowledgeRelevancePolicy,
  warnInvalidKnowledgeRelevanceConfig,
} from '../src/knowledge/relevance-gate.ts';

const D = (char) => `sha256:${char.repeat(64)}`;

const item = (chunkId, score) => ({
  chunkId,
  sourceRef: `source-${chunkId}`,
  sourceVersion: 'gen-2026-12-01',
  contentDigest: D('b'),
  score,
});

const invalidMinScorePolicy = () => resolveKnowledgeRelevancePolicy({
  tenantId: 'tenant-a',
  env: {
    KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true',
    KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a',
    KNOWLEDGE_RELEVANCE_MIN_SCORE: '1.5',
    KNOWLEDGE_RELEVANCE_POLICY_VERSION: 'd1-3-obs-test-v1',
  },
});

test('MIN_SCORE 非法：invalidConfig 回显到 relevance（响应/审计同源），阈值回退 0 且门不生效', () => {
  const policy = invalidMinScorePolicy();
  assert.deepEqual(policy.invalidConfig, ['MIN_SCORE_NOT_IN_0_1']);
  assert.equal(policy.threshold, 0, '非法 MIN_SCORE 不得回退资产阈值');
  assert.equal(policy.thresholdSource, 'none');
  assert.equal(policy.applied, false);

  const decision = evaluateKnowledgeEvidence([item('c1', 0.01)], policy);
  assert.equal(decision.dataComplete, true);
  assert.equal(decision.refusal, null, 'fail-safe：门不生效时仍返回原有内容');
  assert.equal(decision.relevance.gate, 'off');
  assert.equal(decision.relevance.threshold, 0);
  assert.deepEqual(decision.relevance.invalidConfig, ['MIN_SCORE_NOT_IN_0_1']);
  assert.equal(decision.relevance.policyVersion, 'd1-3-obs-test-v1');
  assert.equal(decision.relevance.topScore, 0.01);
});

test('ENABLED 非法：invalidConfig 回显，enabled/applied 均 fail-safe 关闭', () => {
  const policy = resolveKnowledgeRelevancePolicy({
    tenantId: 'tenant-a',
    env: { KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'yes', KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a' },
  });
  assert.deepEqual(policy.invalidConfig, ['ENABLED_NOT_BOOLEAN']);
  assert.equal(policy.enabled, false);
  assert.equal(policy.applied, false);
  const decision = evaluateKnowledgeEvidence([item('c1', 0.2)], policy);
  assert.deepEqual(decision.relevance.invalidConfig, ['ENABLED_NOT_BOOLEAN']);
  assert.equal(decision.refusal, null);
});

test('资产阈值非法：invalidConfig 回显，资产阈值被忽略（threshold=0/来源 none）', () => {
  const policy = resolveKnowledgeRelevancePolicy({
    tenantId: 'tenant-a',
    assetScoreThreshold: 1.5,
    env: {},
  });
  assert.deepEqual(policy.invalidConfig, ['ASSET_SCORE_THRESHOLD_NOT_IN_0_1']);
  assert.equal(policy.threshold, 0);
  assert.equal(policy.thresholdSource, 'none');
  assert.deepEqual(evaluateKnowledgeEvidence([], policy).relevance.invalidConfig, ['ASSET_SCORE_THRESHOLD_NOT_IN_0_1']);
});

test('MIN_SCORE 非法告警：结构化 WARN 含回退 0 提示；同签名去重，reset 后可再次告警', () => {
  const lines = [];
  const originalWarn = console.warn;
  console.warn = (...args) => lines.push(args.join(' '));
  try {
    resetKnowledgeRelevanceConfigWarnings();
    const policy = invalidMinScorePolicy();
    const first = warnInvalidKnowledgeRelevanceConfig(policy, { surface: 'runtime-resolve', tenantId: 'tenant-a' });
    assert.equal(lines.length, 1);
    assert.ok(first.includes('KNOWLEDGE_RELEVANCE_CONFIG_INVALID'));
    assert.ok(first.includes('MIN_SCORE_NOT_IN_0_1'));
    assert.ok(first.includes('threshold filtering is NOT applied'), '必须说明回退 0 导致阈值过滤未生效');
    assert.ok(first.includes('runtime-resolve'));

    const duplicate = warnInvalidKnowledgeRelevanceConfig(policy, { surface: 'runtime-resolve', tenantId: 'tenant-a' });
    assert.equal(duplicate, null, '同签名（同租户同原因）每进程只告警一次');
    assert.equal(lines.length, 1);

    resetKnowledgeRelevanceConfigWarnings();
    assert.ok(warnInvalidKnowledgeRelevanceConfig(policy, { surface: 'startup' }));
    assert.equal(lines.length, 2);
  } finally {
    console.warn = originalWarn;
    resetKnowledgeRelevanceConfigWarnings();
  }
});

test('默认/合法配置：invalidConfig=[] 且不产生告警（gate 默认关闭不变）', () => {
  const lines = [];
  const originalWarn = console.warn;
  console.warn = (...args) => lines.push(args.join(' '));
  try {
    resetKnowledgeRelevanceConfigWarnings();
    const defaultPolicy = resolveKnowledgeRelevancePolicy({ tenantId: 'tenant-a', assetScoreThreshold: 0.35 });
    assert.deepEqual(defaultPolicy.invalidConfig, []);
    assert.equal(defaultPolicy.enabled, false);
    assert.equal(defaultPolicy.applied, false);
    assert.equal(defaultPolicy.gate, 'off');
    assert.deepEqual(evaluateKnowledgeEvidence([item('c1', 0.1)], defaultPolicy).relevance.invalidConfig, []);
    assert.equal(warnInvalidKnowledgeRelevanceConfig(defaultPolicy), null);

    const validPolicy = resolveKnowledgeRelevancePolicy({
      tenantId: 'tenant-a',
      env: {
        KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true',
        KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a',
        KNOWLEDGE_RELEVANCE_MIN_SCORE: '0.35',
      },
    });
    assert.deepEqual(validPolicy.invalidConfig, []);
    assert.equal(warnInvalidKnowledgeRelevanceConfig(validPolicy), null);
    assert.equal(lines.length, 0, '合法配置不得产生告警日志');
  } finally {
    console.warn = originalWarn;
    resetKnowledgeRelevanceConfigWarnings();
  }
});

test('拒答路径仍保留策略版本/阈值/得分/来源元数据，并带 invalidConfig=[]', () => {
  resetKnowledgeRelevanceConfigWarnings();
  const policy = resolveKnowledgeRelevancePolicy({
    tenantId: 'tenant-a',
    env: {
      KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true',
      KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a',
      KNOWLEDGE_RELEVANCE_MIN_SCORE: '0.35',
      KNOWLEDGE_RELEVANCE_POLICY_VERSION: 'd1-3-obs-refusal-v1',
    },
  });
  const decision = evaluateKnowledgeEvidence([item('c1', 0.2)], policy);
  assert.equal(decision.refusal.code, EVIDENCE_INSUFFICIENT);
  assert.equal(decision.refusal.policyVersion, 'd1-3-obs-refusal-v1');
  assert.equal(decision.refusal.threshold, 0.35);
  assert.equal(decision.refusal.score, 0.2);
  assert.equal(decision.refusal.candidates[0].sourceRef, 'source-c1');
  assert.equal(decision.refusal.candidates[0].contentDigest, D('b'));
  assert.deepEqual(decision.relevance.invalidConfig, []);
});
