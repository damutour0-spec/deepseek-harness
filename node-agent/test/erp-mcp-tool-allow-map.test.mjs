// task-78 / P0-7 B2：治理面 toolAllow 逻辑名 → DSH runtime 公共名映射（permission-pep）。
//
// 证据边界：本文件是纯单测（DSH tools 以最小替身实现），不启动 DSH、不连接真实 ERP/MCP；
// 真实 DSH 行为的端到端断言见 test/erp-mcp.e2e.test.mjs（task-78 用例）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { apply as applyPep } from '../../bundles/permission-pep/index.js';
import {
  isGovernedMcpToolName,
  isMcpToolName,
  mcpPublicToolName,
  mcpServerNames,
  resolveGovernedToolNames,
} from '../../bundles/permission-pep/mcp-tool-name.js';
import {
  ERP_MCP_PUBLIC_TOOL_NAMES,
  ERP_MCP_TOOL_NAMES,
  mcpPublicToolName as nodeMcpPublicToolName,
} from '../erp-mcp.mjs';

const EXTRA_TOOL = 'erp.drop_work_order';
const EXTRA_PUBLIC = mcpPublicToolName('erp', EXTRA_TOOL);
const BASE_TOOLS = ['read', 'write', 'edit'];
const VISIBLE = [...BASE_TOOLS, ...ERP_MCP_PUBLIC_TOOL_NAMES, EXTRA_PUBLIC];

function harness({ visible = VISIBLE, restrictImpl, config = {} } = {}) {
  const events = [];
  const restrictions = [];
  const guards = [];
  const listeners = new Map();
  const agent = { session: { id: 'session.erp.toolallow' } };
  // 模拟 DSH 的 scope 掩码：allow 只保留名单内工具，deny 移除名单内工具（两者取交集）。
  let visibleNames = [...visible];
  let restrictionCalls = 0;
  const ctx = {
    tools: {
      schemas: (scope) => {
        assert.equal(scope, agent);
        return visibleNames.map((name) => ({ name }));
      },
      restrict: (filter) => {
        restrictionCalls += 1;
        if (restrictImpl) restrictImpl(filter, restrictionCalls);
        restrictions.push(filter);
        if (Array.isArray(filter?.allow)) {
          visibleNames = visibleNames.filter((name) => filter.allow.includes(name));
        }
        if (Array.isArray(filter?.deny)) {
          visibleNames = visibleNames.filter((name) => !filter.deny.includes(name));
        }
        return () => {};
      },
      guard: (guard) => { guards.push(guard); return () => {}; },
    },
    on: (type, listener) => { listeners.set(type, listener); return () => listeners.delete(type); },
  };
  agent.ctx = ctx;
  applyPep(ctx, { presetId: 'role.task78', recordWriter: (event) => events.push(event), ...config });
  listeners.get('sdk-preset/bound')(agent, 'role.task78');
  return { agent, events, restrictions, guards, listeners };
}

test('task-78：公共名算法与 node-agent/erp-mcp.mjs 逐字节一致（5 个 ERP 工具 + 边界输入）', () => {
  for (const [index, raw] of ERP_MCP_TOOL_NAMES.entries()) {
    assert.equal(mcpPublicToolName('erp', raw), ERP_MCP_PUBLIC_TOOL_NAMES[index]);
    assert.equal(mcpPublicToolName('erp', raw), nodeMcpPublicToolName('erp', raw));
  }
  const edgeCases = [
    ['erp', 'query_work_order'], // 无需归一化/哈希
    ['erp', 'erp.query_work_order'],
    ['eaagp', 'eaagp.check_kitting'],
    ['github', 'read_file'],
    ['a'.repeat(40), 'b'.repeat(40)], // 超 64 字符截断 + 哈希
    ['erp', 'name with spaces'],
  ];
  for (const [server, raw] of edgeCases) {
    assert.equal(mcpPublicToolName(server, raw), nodeMcpPublicToolName(server, raw), `${server}/${raw}`);
  }
  // 观测基线（P0-7 E2E-1 实际注册名）锁定，防止算法与 DSH 真实实现脱节。
  assert.equal(ERP_MCP_PUBLIC_TOOL_NAMES[0], 'mcp__erp__erp_query_work_order_0a27ca4f842a');
  assert.equal(ERP_MCP_PUBLIC_TOOL_NAMES[2], 'mcp__erp__erp_query_inventory_availability_a17f6abd1da2');
  assert.equal(ERP_MCP_PUBLIC_TOOL_NAMES[3], 'mcp__erp__eaagp_check_kitting_e7949f4fc124');
});

test('task-78：5 个逻辑名全部解析为已注册公共名（跨 server，含 eaagp 逻辑名）', () => {
  const resolution = resolveGovernedToolNames(ERP_MCP_TOOL_NAMES, VISIBLE);
  assert.deepEqual(resolution.resolved, [...ERP_MCP_PUBLIC_TOOL_NAMES]);
  assert.deepEqual(resolution.unresolved, []);
  assert.deepEqual(resolution.ambiguous, []);
  for (const [index, raw] of ERP_MCP_TOOL_NAMES.entries()) {
    assert.equal(resolution.mappings[raw], ERP_MCP_PUBLIC_TOOL_NAMES[index]);
  }
  // `eaagp.check_kitting` 的 namespace 不是注册 server 名（真实 server=erp），只能靠公共名规则解析。
  assert.equal(resolution.mappings['eaagp.check_kitting'], ERP_MCP_PUBLIC_TOOL_NAMES[3]);
});

test('task-78：已注册名/原生名保持原样；未知名进入 unresolved（不猜测）', () => {
  const resolution = resolveGovernedToolNames(
    ['read', ERP_MCP_PUBLIC_TOOL_NAMES[0], 'erp.unknown_tool', EXTRA_PUBLIC],
    VISIBLE,
  );
  assert.deepEqual(resolution.resolved, ['read', ERP_MCP_PUBLIC_TOOL_NAMES[0], EXTRA_PUBLIC]);
  assert.deepEqual(resolution.unresolved, ['erp.unknown_tool']);
  assert.equal(resolution.mappings['read'], 'read');
  assert.equal(isGovernedMcpToolName('erp.query_work_order'), true);
  assert.equal(isGovernedMcpToolName('read'), false);
  assert.equal(isGovernedMcpToolName(ERP_MCP_PUBLIC_TOOL_NAMES[0]), true);
  assert.equal(isMcpToolName('read'), false);
  assert.deepEqual(mcpServerNames(VISIBLE), ['erp']);
});

test('task-78：纯 MCP toolAllow 用 deny 收窄（不隐藏基础工具），guard 拒绝未授权 MCP', () => {
  // guardWrites:false 只用于隔离本用例（写门禁由其他测试覆盖），不影响 toolAllow 语义。
  const h = harness({ config: { toolAllow: [...ERP_MCP_TOOL_NAMES], guardWrites: false } });
  const activation = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  assert.ok(activation);

  // 关键回归：allow 掩码会连 read/write 一起隐藏；纯 MCP 授权必须用 deny。
  for (const restriction of h.restrictions) assert.equal(restriction.allow, undefined);
  assert.deepEqual(h.restrictions[0].deny.filter((name) => name.startsWith('mcp__')), [EXTRA_PUBLIC]);

  assert.deepEqual(activation.data.toolAllowResolved, [...ERP_MCP_PUBLIC_TOOL_NAMES]);
  assert.deepEqual(activation.data.toolAllowUnresolved, []);
  assert.deepEqual(activation.data.toolAllowAmbiguous, []);
  assert.equal(activation.data.toolAllowMode, 'mcp-narrowing');
  assert.equal(activation.data.restrictApplied, true);
  assert.deepEqual(activation.data.restrictFilter.deny.filter((name) => name.startsWith('mcp__')), [EXTRA_PUBLIC]);
  assert.deepEqual(activation.data.toolAllowMappings[ERP_MCP_TOOL_NAMES[0]], ERP_MCP_PUBLIC_TOOL_NAMES[0]);
  // 基础工具仍在可见集：否则 P0-7 的 read（读取 Ontology）会被 allow 掩码一并隐藏。
  for (const base of BASE_TOOLS) assert.ok(activation.data.visibleTools.includes(base), `${base} must stay visible`);
  for (const name of ERP_MCP_PUBLIC_TOOL_NAMES) assert.ok(activation.data.visibleTools.includes(name));
  assert.ok(!activation.data.visibleTools.includes(EXTRA_PUBLIC));

  const guard = h.guards[0];
  for (const name of [...ERP_MCP_PUBLIC_TOOL_NAMES, ...BASE_TOOLS]) {
    assert.equal(guard({ name, agent: h.agent }), undefined, `${name} must be allowed`);
  }
  assert.match(guard({ name: EXTRA_PUBLIC, agent: h.agent }), /not in the role toolAllow/);
  const decision = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/decision');
  assert.equal(decision.data.policy, 'toolAllow');
  assert.equal(decision.data.decision, 'deny');
});

test('task-78：未映射名字 warn（不静默 skip）+ fail-closed（隐藏/拒绝未解析 MCP）', () => {
  const h = harness({ config: { toolAllow: ['erp.query_work_order', 'erp.unknown_tool'] } });
  const warning = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/toolallow-unresolved');
  assert.ok(warning, 'unresolved toolAllow must emit evidence');
  assert.deepEqual(warning.data.unresolved, ['erp.unknown_tool']);
  assert.equal(warning.data.failClosed, true);

  const activation = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  assert.deepEqual(activation.data.toolAllowResolved, [ERP_MCP_PUBLIC_TOOL_NAMES[0]]);
  assert.deepEqual(activation.data.toolAllowUnresolved, ['erp.unknown_tool']);
  // 未授权的其余 5 个 MCP 工具全部 deny（含未知逻辑名对应的第 6 个、以及未声明的 4 个）。
  const deniedMcp = (activation.data.restrictFilter.deny ?? []).filter((name) => name.startsWith('mcp__')).sort();
  assert.deepEqual(deniedMcp, [...ERP_MCP_PUBLIC_TOOL_NAMES.slice(1), EXTRA_PUBLIC].sort());
  // 运行期 guard 对任何不在允许集的 mcp__* 一律拒绝。
  const guard = h.guards[0];
  assert.equal(guard({ name: ERP_MCP_PUBLIC_TOOL_NAMES[0], agent: h.agent }), undefined);
  assert.match(guard({ name: EXTRA_PUBLIC, agent: h.agent }), /not in the role toolAllow/);
  assert.equal(guard({ name: 'read', agent: h.agent }), undefined);
});

test('task-78：toolAllow 为空不改变基线（不做 MCP 收窄、不装 toolAllow guard）', () => {
  const h = harness({ config: { toolAllow: [] } });
  const activation = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  assert.equal(activation.data.toolAllowMode, 'none');
  assert.equal(activation.data.toolAllowResolved.length, 0);
  assert.deepEqual((activation.data.restrictFilter?.deny ?? []).filter((name) => name.startsWith('mcp__')), []);
  // guard 仍存在（禁止触发器/写门禁），但不会因 toolAllow 拒绝 MCP 工具。
  assert.equal(h.guards[0]({ name: EXTRA_PUBLIC, agent: h.agent }), undefined);
});

test('task-78：原生 allow 语义保持不变（toolAllow 含原生名时仍用 allow 掩码）', () => {
  const h = harness({ visible: ['read', 'write', ERP_MCP_PUBLIC_TOOL_NAMES[0]], config: { toolAllow: ['read'] } });
  const activation = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  assert.equal(activation.data.toolAllowMode, 'allow-mask');
  assert.deepEqual(h.restrictions[0].allow, ['read']);
  assert.equal(h.restrictions[0].deny.filter((name) => name.startsWith('mcp__')).length, 0);
});

test('task-78：restrict 失败不静默（restrict-failed），MCP guard 仍 fail-closed', () => {
  const h = harness({
    config: { toolAllow: [...ERP_MCP_TOOL_NAMES] },
    restrictImpl: () => { throw new Error('tools.restrict() names unknown global tools'); },
  });
  const failed = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/restrict-failed');
  assert.ok(failed, 'restrict failure must be reported');
  assert.match(failed.data.note, /guards still deny/);
  const guard = h.guards[0];
  assert.equal(guard({ name: ERP_MCP_PUBLIC_TOOL_NAMES[0], agent: h.agent }), undefined);
  assert.match(guard({ name: EXTRA_PUBLIC, agent: h.agent }), /not in the role toolAllow/);
});
