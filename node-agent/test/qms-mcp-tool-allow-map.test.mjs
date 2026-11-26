// P1-16：permission-pep 的 QMS 节点最小权限基线（只允许 1 个只读工具）+ 逻辑名映射。
//
// 证据边界：纯单测（DSH tools 以最小替身实现），不启动 DSH、不连接真实 QMS。
import assert from 'node:assert/strict';
import test from 'node:test';
import { apply as applyPep } from '../../bundles/permission-pep/index.js';
import {
  QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES,
  QMS_MCP_SERVER_NAME,
  QMS_LOGICAL_READ_TOOLS,
  isQmsMcpToolName,
  mcpPublicToolName,
  resolveGovernedToolNames,
} from '../../bundles/permission-pep/mcp-tool-name.js';
import { QMS_MCP_PUBLIC_TOOL_NAMES, QMS_MCP_TOOL_NAMES } from '../qms-mcp.mjs';

const QMS_ALLOWED = [...QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES];
const QMS_EXTRA = mcpPublicToolName('qms', 'qms.delete_all_records');
const BASE_TOOLS = ['read', 'write', 'edit'];
const VISIBLE = [...BASE_TOOLS, ...QMS_ALLOWED, QMS_EXTRA];

function harness({ visible = VISIBLE, config = {} } = {}) {
  const events = [];
  const restrictions = [];
  const guards = [];
  const listeners = new Map();
  const agent = { session: { id: 'session.qms.baseline' } };
  let visibleNames = [...visible];
  const ctx = {
    tools: {
      schemas: (scope) => {
        assert.equal(scope, agent);
        return visibleNames.map((name) => ({ name }));
      },
      restrict: (filter) => {
        restrictions.push(filter);
        if (Array.isArray(filter?.allow)) visibleNames = visibleNames.filter((name) => filter.allow.includes(name));
        if (Array.isArray(filter?.deny)) visibleNames = visibleNames.filter((name) => !filter.deny.includes(name));
        return () => {};
      },
      guard: (guard) => { guards.push(guard); return () => {}; },
    },
    on: (type, listener) => { listeners.set(type, listener); return () => listeners.delete(type); },
  };
  agent.ctx = ctx;
  applyPep(ctx, { presetId: 'role.qms', recordWriter: (event) => events.push(event), guardWrites: false, ...config });
  listeners.get('sdk-preset/bound')(agent, 'role.qms');
  return { agent, events, restrictions, guards, listeners };
}

test('P1-16：QMS 逻辑名 → DSH 公共名（与 node-agent / qms-mcp-tool-scope 逐字节一致）', () => {
  assert.deepEqual([...QMS_MCP_TOOL_NAMES], [...QMS_LOGICAL_READ_TOOLS]);
  assert.deepEqual([...QMS_MCP_PUBLIC_TOOL_NAMES], [...QMS_ALLOWED]);
  assert.equal(QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES[0], 'mcp__qms__qms_search_quality_records_1fd2ccbc2400');
  assert.equal(isQmsMcpToolName(QMS_ALLOWED[0]), true);
  assert.equal(isQmsMcpToolName(QMS_EXTRA), true);
  assert.equal(isQmsMcpToolName('mcp__erp__erp_query_work_order_0a27ca4f842a'), false);
  assert.equal(QMS_MCP_SERVER_NAME, 'qms');

  const resolution = resolveGovernedToolNames([...QMS_LOGICAL_READ_TOOLS], VISIBLE);
  assert.deepEqual(resolution.resolved, [...QMS_ALLOWED]);
  assert.deepEqual(resolution.unresolved, []);
  assert.deepEqual(resolution.ambiguous, []);
});

test('P1-16：即使岗位 toolAllow 为空，节点基线也隐藏/拒绝非白名单 QMS 工具', () => {
  const h = harness({ config: { toolAllow: [] } });
  const activation = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  // 空 toolAllow 不做「角色收窄」，但 QMS 基线仍然生效（节点级 least privilege）。
  assert.equal(activation.data.toolAllowMode, 'none');
  const deniedMcp = (activation.data.restrictFilter?.deny ?? []).filter((name) => name.startsWith('mcp__qms__'));
  assert.deepEqual(deniedMcp, [QMS_EXTRA]);
  assert.deepEqual(activation.data.qmsMcpBaseline.allowedTools, [...QMS_ALLOWED]);
  assert.deepEqual(activation.data.qmsMcpBaseline.deniedTools, [QMS_EXTRA]);
  // 基础工具与只读 QMS 工具保持可见；越权 QMS 工具不可见。
  for (const base of BASE_TOOLS) assert.ok(activation.data.visibleTools.includes(base));
  assert.ok(activation.data.visibleTools.includes(QMS_ALLOWED[0]));
  assert.equal(activation.data.visibleTools.includes(QMS_EXTRA), false);

  const guard = h.guards[0];
  assert.equal(guard({ name: QMS_ALLOWED[0], agent: h.agent }), undefined);
  const deniedReason = guard({ name: QMS_EXTRA, agent: h.agent });
  assert.match(deniedReason, /node baseline allowlist/);
  const decision = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/decision');
  assert.equal(decision.data.policy, 'qmsToolBaseline');
  assert.equal(decision.data.decision, 'deny');
  assert.equal(decision.data.tool, QMS_EXTRA);
});

test('P1-16：角色 toolAllow 声明 QMS 只读工具 → MCP 收窄 + 基线同时成立', () => {
  const h = harness({ config: { toolAllow: [...QMS_LOGICAL_READ_TOOLS] } });
  const activation = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  assert.deepEqual(activation.data.toolAllowResolved, [...QMS_ALLOWED]);
  assert.equal(activation.data.toolAllowMode, 'mcp-narrowing');
  const deniedMcp = (activation.data.restrictFilter?.deny ?? []).filter((name) => name.startsWith('mcp__qms__'));
  // 未在 toolAllow 的 QMS 工具被隐藏一次（去重后只有 EXTRA）。
  assert.deepEqual(deniedMcp, [QMS_EXTRA]);
  assert.equal(h.guards[0]({ name: QMS_ALLOWED[0], agent: h.agent }), undefined);
  assert.equal(h.guards[0]({ name: QMS_EXTRA, agent: h.agent })?.includes('node baseline'), true);
});

test('P1-16：未注册 QMS MCP 时不产生任何 QMS 相关 deny（基线为空操作，activation 形状不变）', () => {
  const h = harness({ visible: [...BASE_TOOLS, 'mcp__erp__erp_query_work_order_0a27ca4f842a'] });
  const activation = h.events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  assert.deepEqual((activation.data.restrictFilter?.deny ?? []).filter((name) => name.startsWith('mcp__qms__')), []);
  // 只有在会话真的注册了 QMS 工具时才输出基线证据（未启用节点 activation 逐字节不变）。
  assert.equal(Object.hasOwn(activation.data, 'qmsMcpBaseline'), false);
  assert.equal(h.guards[0]({ name: 'mcp__erp__erp_query_work_order_0a27ca4f842a', agent: h.agent }), undefined);
});
