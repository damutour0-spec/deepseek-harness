// D1-3：Knowledge 相关性阈值/拒答策略的纯函数测试（无 DB / 无 Provider）。
//
// 覆盖：默认关闭、env 覆盖、资产阈值回退、租户白名单、无效配置 fail-safe、
//       无证据、低相关、阈值边界（>=）、无分数 fail-closed、部分过滤、来源元数据保留。
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_KNOWLEDGE_RELEVANCE_POLICY_VERSION,
  EVIDENCE_INSUFFICIENT,
  evaluateKnowledgeEvidence,
  resolveKnowledgeRelevancePolicy,
} from '../src/knowledge/relevance-gate.ts';

const D = (char) => `sha256:${char.repeat(64)}`;

function item(chunkId, score, overrides = {}) {
  return {
    chunkId,
    sourceRef: `source-${chunkId}`,
    sourceVersion: 'gen-2026-11-30',
    contentDigest: D('a'),
    score,
    ...overrides,
  };
}

function policy(overrides = {}) {
  return resolveKnowledgeRelevancePolicy({
    tenantId: 'tenant-a',
    assetScoreThreshold: 0.35,
    ...overrides,
  });
}

test('默认关闭：asset 声明阈值也不生效，阈值默认不启用', () => {
  const resolved = policy();
  assert.equal(resolved.enabled, false);
  assert.equal(resolved.applied, false);
  assert.equal(resolved.gate, 'off');
  assert.equal(resolved.threshold, 0.35, '资产声明的阈值仅回显，不自动生效');
  assert.equal(resolved.thresholdSource, 'asset');
  assert.equal(resolved.policyVersion, DEFAULT_KNOWLEDGE_RELEVANCE_POLICY_VERSION);
  const decision = evaluateKnowledgeEvidence([item('c1', 0.1), item('c2', 0.2)], resolved);
  assert.equal(decision.items.length, 2);
  assert.equal(decision.refusal, null);
  assert.equal(decision.dataComplete, true);
  assert.equal(decision.relevance.topScore, 0.2);
});

test('租户白名单：enabled=true 但租户不匹配 → 不生效；env 阈值优先于资产阈值', () => {
  const notMatched = policy({
    env: { KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true', KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-b' },
  });
  assert.equal(notMatched.enabled, true);
  assert.equal(notMatched.tenantMatched, false);
  assert.equal(notMatched.applied, false);
  assert.equal(notMatched.gate, 'off');

  const matched = policy({
    env: {
      KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true',
      KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a',
      KNOWLEDGE_RELEVANCE_MIN_SCORE: '0.42',
      KNOWLEDGE_RELEVANCE_POLICY_VERSION: 'd1-3-calibration-v1',
    },
  });
  assert.equal(matched.applied, true);
  assert.equal(matched.threshold, 0.42);
  assert.equal(matched.thresholdSource, 'env');
  assert.equal(matched.policyVersion, 'd1-3-calibration-v1');
});

test('显式 0：env=0 关闭阈值过滤（即使资产声明 0.35），但无证据仍拒答', () => {
  const resolved = policy({
    env: {
      KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true',
      KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a',
      KNOWLEDGE_RELEVANCE_MIN_SCORE: '0',
    },
  });
  assert.equal(resolved.enabled, true);
  assert.equal(resolved.applied, false);
  assert.equal(resolved.threshold, 0);
  assert.equal(resolved.thresholdSource, 'env');
  assert.equal(evaluateKnowledgeEvidence([item('c1', 0.01)], resolved).refusal, null);
  const empty = evaluateKnowledgeEvidence([], resolved);
  assert.equal(empty.refusal.reason, 'NO_EVIDENCE');
  assert.equal(empty.dataComplete, false);
});

test('空租户白名单：不提供全局开关（enabled=true + 空名单 → 不生效）', () => {
  const resolved = policy({ env: { KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true' } });
  assert.equal(resolved.enabled, true);
  assert.equal(resolved.tenantMatched, false);
  assert.equal(resolved.applied, false);
  assert.equal(evaluateKnowledgeEvidence([item('c1', 0.01)], resolved).refusal, null);
});

test('无效配置 fail-safe：非法 MIN_SCORE/ENABLED 不启用、不抛异常，并记录 invalidConfig', () => {
  const invalidScore = policy({
    env: { KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true', KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a', KNOWLEDGE_RELEVANCE_MIN_SCORE: '1.5' },
  });
  assert.equal(invalidScore.applied, false);
  assert.equal(invalidScore.threshold, 0);
  assert.ok(invalidScore.invalidConfig.includes('MIN_SCORE_NOT_IN_0_1'));

  const invalidEnabled = policy({ env: { KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'yes', KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a' } });
  assert.equal(invalidEnabled.enabled, false);
  assert.ok(invalidEnabled.invalidConfig.includes('ENABLED_NOT_BOOLEAN'));
});

test('低相关拒答：阈值以下返回 EVIDENCE_INSUFFICIENT，含策略版本/阈值/最高分/来源元数据', () => {
  const resolved = policy({
    env: {
      KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true',
      KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a',
      KNOWLEDGE_RELEVANCE_MIN_SCORE: '0.35',
      KNOWLEDGE_RELEVANCE_POLICY_VERSION: 'd1-3-test-v1',
    },
  });
  const decision = evaluateKnowledgeEvidence([item('c1', 0.236), item('c2', 0.227)], resolved);
  assert.equal(decision.dataComplete, false);
  assert.deepEqual(decision.items, []);
  assert.deepEqual(decision.limitations, [EVIDENCE_INSUFFICIENT]);
  assert.equal(decision.refusal.code, EVIDENCE_INSUFFICIENT);
  assert.equal(decision.refusal.reason, 'BELOW_RELEVANCE_THRESHOLD');
  assert.equal(decision.refusal.policyVersion, 'd1-3-test-v1');
  assert.equal(decision.refusal.threshold, 0.35);
  assert.equal(decision.refusal.score, 0.236);
  assert.equal(decision.refusal.candidateCount, 2);
  assert.equal(decision.refusal.candidates[0].sourceRef, 'source-c1');
  assert.equal(decision.refusal.candidates[0].contentDigest, D('a'));
  assert.equal(decision.refusal.candidates[0].sourceVersion, 'gen-2026-11-30');
});

test('阈值边界：score == threshold 通过；低于 0.0001 拒答', () => {
  const resolved = policy({
    env: { KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true', KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a', KNOWLEDGE_RELEVANCE_MIN_SCORE: '0.35' },
  });
  const atBoundary = evaluateKnowledgeEvidence([item('c1', 0.35)], resolved);
  assert.equal(atBoundary.refusal, null);
  assert.equal(atBoundary.items.length, 1);

  const below = evaluateKnowledgeEvidence([item('c1', 0.3499)], resolved);
  assert.equal(below.refusal.reason, 'BELOW_RELEVANCE_THRESHOLD');
  assert.equal(below.refusal.score, 0.3499);
});

test('部分过滤：保留阈值以上条目，低分条目被过滤但计数/得分可审计', () => {
  const resolved = policy({
    env: { KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true', KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a', KNOWLEDGE_RELEVANCE_MIN_SCORE: '0.5' },
  });
  const decision = evaluateKnowledgeEvidence([item('c1', 0.82), item('c2', 0.49), item('c3', 0.5)], resolved);
  assert.equal(decision.refusal, null);
  assert.deepEqual(decision.items.map((entry) => entry.chunkId), ['c1', 'c3']);
  assert.equal(decision.relevance.candidateCount, 3);
  assert.equal(decision.relevance.returnedCount, 2);
  assert.equal(decision.relevance.filteredCount, 1);
  assert.equal(decision.relevance.topScore, 0.82);
});

test('无分数 fail-closed：阈值生效但全部 score 缺失 → SCORE_UNAVAILABLE；门关闭则原样返回', () => {
  const resolved = policy({
    env: { KNOWLEDGE_RELEVANCE_GATE_ENABLED: 'true', KNOWLEDGE_RELEVANCE_TENANTS: 'tenant-a', KNOWLEDGE_RELEVANCE_MIN_SCORE: '0.35' },
  });
  const unscored = [item('c1', undefined), item('c2', null)];
  const decision = evaluateKnowledgeEvidence(unscored, resolved);
  assert.equal(decision.dataComplete, false);
  assert.equal(decision.refusal.reason, 'SCORE_UNAVAILABLE');
  assert.deepEqual(decision.items, []);

  const off = evaluateKnowledgeEvidence(unscored, policy());
  assert.equal(off.refusal, null);
  assert.equal(off.items.length, 2);
});

test('无证据：Provider 0 条 → NO_EVIDENCE（门关闭也拒答，score=null）', () => {
  const decision = evaluateKnowledgeEvidence([], policy());
  assert.equal(decision.dataComplete, false);
  assert.equal(decision.refusal.reason, 'NO_EVIDENCE');
  assert.equal(decision.refusal.score, null);
  assert.equal(decision.refusal.candidateCount, 0);
  assert.deepEqual(decision.items, []);
});
