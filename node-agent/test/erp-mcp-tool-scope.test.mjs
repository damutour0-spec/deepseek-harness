// task-75：ERP MCP 工具白名单执行插件单测（可见性 restrict + 调用期 guard）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, mcpPublicToolName, ERP_TOOL_ALLOWLIST } from '../../bundles/erp-mcp-tool-scope/index.js';
import {
  ERP_MCP_PUBLIC_TOOL_NAMES,
  ERP_MCP_TOOL_NAMES,
} from '../erp-mcp.mjs';

const ALLOWED = [...ERP_MCP_PUBLIC_TOOL_NAMES];
const EXTRA = 'mcp__erp__erp_drop_work_order_0123456789ab';

function harness({ visible = [...ALLOWED, EXTRA, 'read'], config = {} } = {}) {
  const events = [];
  const restrictions = [];
  const guards = [];
  const tools = {
    schemas: (scope) => {
      assert.equal(scope, agent);
      return visible.map((name) => ({ name }));
    },
    restrict: (filter) => { restrictions.push(filter); return () => {}; },
    guard: (fn) => { guards.push(fn); return () => {}; },
  };
  const agent = { session: { id: 'session.erp.mcp' }, ctx: { tools } };
  const listeners = new Map();
  const originalCreate = async (options = {}) => ({ agent: options.agent ?? agent });
  const ctx = {
    agents: { create: originalCreate },
    on: (type, listener) => { listeners.set(type, listener); return () => listeners.delete(type); },
  };
  const dispose = apply(ctx, {
    serverName: 'erp',
    allowedTools: ALLOWED,
    recordWriter: (event) => events.push(event),
    ...config,
  });
  return { agent, ctx, originalCreate, listeners, events, restrictions, guards, dispose };
}

test('task-75：白名单插件只隐藏非白名单 ERP 工具，不影响原生工具', async () => {
  const h = harness();
  const handle = await h.ctx.agents.create({ agent: h.agent });
  assert.equal(handle.agent, h.agent);
  assert.deepEqual(h.restrictions, [{ deny: [EXTRA] }]);
  const activation = h.events.find((event) => event.type === 'plugin:mfg/erp-mcp-tool-scope/activated');
  assert.ok(activation);
  assert.equal(activation.sessionId, 'session.erp.mcp');
  assert.equal(activation.data.serverName, 'erp');
  assert.deepEqual(activation.data.visibleErpTools, [...ALLOWED, EXTRA]);
  assert.deepEqual(activation.data.deniedErpTools, [EXTRA]);
  assert.deepEqual(activation.data.allowedTools, ALLOWED);
  // 5 个 ERP 工具 + 原生 read 工具仍可见；只有 EXTRA 被 deny。
  assert.equal(h.guards.length, 1);
  for (const name of ALLOWED) assert.equal(h.guards[0]({ name }), undefined);
  assert.equal(h.guards[0]({ name: 'read' }), undefined);
  assert.match(h.guards[0]({ name: EXTRA }), /not in the node allowlist/);
  const decision = h.events.find((event) => event.type === 'plugin:mfg/erp-mcp-tool-scope/decision');
  assert.equal(decision.data.decision, 'deny');
  assert.equal(decision.data.tool, EXTRA);
});

test('task-75：缺少 allowedTools 时按 toolAllow 本地推导公共名', async () => {
  const h = harness({ config: { allowedTools: [], toolAllow: [...ERP_MCP_TOOL_NAMES] } });
  await h.ctx.agents.create({ agent: h.agent });
  const activation = h.events.find((event) => event.type === 'plugin:mfg/erp-mcp-tool-scope/activated');
  assert.deepEqual(activation.data.allowedTools, ALLOWED);
  assert.deepEqual(h.restrictions, [{ deny: [EXTRA] }]);
});

test('task-75：空 toolAllow 为 fail-closed（拒绝全部 ERP MCP 工具）', async () => {
  const h = harness({ config: { allowedTools: [], toolAllow: [] } });
  await h.ctx.agents.create({ agent: h.agent });
  assert.deepEqual(h.restrictions, [{ deny: [...ALLOWED, EXTRA] }]);
  for (const name of ALLOWED) assert.match(h.guards[0]({ name }), /not in the node allowlist/);
});

test('task-75：同一 Agent 只安装一次（create + agent/status 不重复 guard）', async () => {
  const h = harness();
  await h.ctx.agents.create({ agent: h.agent });
  h.listeners.get('agent/status')({ agent: h.agent });
  assert.equal(h.guards.length, 1);
  assert.equal(h.events.filter((event) => event.type.endsWith('/activated')).length, 1);
});

test('task-75：dispose 恢复 agents.create 与 agent/status 监听', async () => {
  const h = harness();
  h.dispose();
  assert.equal(h.ctx.agents.create, h.originalCreate);
});

test('task-75：插件内公共名算法与 node-agent 配置生成一致', () => {
  for (const raw of ERP_MCP_TOOL_NAMES) {
    assert.equal(mcpPublicToolName('erp', raw), ERP_MCP_PUBLIC_TOOL_NAMES[ERP_MCP_TOOL_NAMES.indexOf(raw)]);
  }
  assert.deepEqual([...ALLOWED], [...ERP_MCP_PUBLIC_TOOL_NAMES]);
  assert.deepEqual([...ERP_TOOL_ALLOWLIST], [...ERP_MCP_TOOL_NAMES]);
});
