// task-62 / P0-5b：节点 capability 上报（additive）。
// 契约：docs/contracts/phase2-ontology-artifact-delivery.md §2.2/§5。
// P1-5 / node-task-0009：补齐 `knowledge.reference.v1`（KNOWLEDGE REFERENCE 装载声明）。
// item 117 / item 201：补齐 `context.provider.v1`（CONTEXT REFERENCE 装载声明）。
// 契约：docs/contracts/phase2-p1-manifest-knowledge-context.md §5 / §6。
import assert from 'node:assert/strict';
import test from 'node:test';
import { NODE_CAPABILITIES, nodeHeartbeatPayload } from '../node-agent.mjs';

test('NODE_CAPABILITIES：声明 ontology.artifact.v1 + knowledge.reference.v1 + context.provider.v1，且常量不可被原地修改', () => {
  assert.deepEqual(NODE_CAPABILITIES, ['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']);
  assert.equal(Object.isFrozen(NODE_CAPABILITIES), true);
  assert.throws(() => { NODE_CAPABILITIES.push('other.capability.v1'); }, TypeError);
});

test('NODE_CAPABILITIES：包含 context.provider.v1（声明只表示具备代码路径，不授予数据权限）', () => {
  assert.equal(NODE_CAPABILITIES.includes('context.provider.v1'), true);
  assert.equal(NODE_CAPABILITIES.includes('ontology.artifact.v1'), true);
  assert.equal(NODE_CAPABILITIES.includes('knowledge.reference.v1'), true);
  assert.equal(new Set(NODE_CAPABILITIES).size, NODE_CAPABILITIES.length);
});

test('nodeHeartbeatPayload：每次返回新的 capabilities 数组，不泄漏共享常量', () => {
  const first = nodeHeartbeatPayload();
  assert.deepEqual(first, { capabilities: ['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1'] });
  assert.equal(first.capabilities.includes('context.provider.v1'), true);
  first.capabilities.push('mutated.by.caller.v1');
  assert.deepEqual(nodeHeartbeatPayload(), { capabilities: ['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1'] });
  assert.notEqual(nodeHeartbeatPayload().capabilities, NODE_CAPABILITIES);
});
