// P1-16：QMS MCP 工具白名单执行插件单测（可见性 restrict + 调用期 guard）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, mcpPublicToolName, QMS_TOOL_ALLOWLIST } from '../../bundles/qms-mcp-tool-scope/index.js';
import {
  QMS_MCP_PUBLIC_TOOL_NAMES,
  QMS_MCP_TOOL_NAMES,
} from '../qms-mcp.mjs';

const ALLOWED = [...QMS_MCP_PUBLIC_TOOL_NAMES];
const EXTRA = 'mcp__qms__qms_delete_all_records_0123456789ab';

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
  const agent = { session: { id: 'session.qms.mcp' }, ctx: { tools } };
  const listeners = new Map();
  const originalCreate = async (options = {}) => ({ agent: options.agent ?? agent });
  const ctx = {
    agents: { create: originalCreate },
    on: (type, listener) => { listeners.set(type, listener); return () => listeners.delete(type); },
  };
  const dispose = apply(ctx, {
    serverName: 'qms',
    allowedTools: ALLOWED,
    recordWriter: (event) => events.push(event),
    ...config,
  });
  return { agent, ctx, originalCreate, listeners, events, restrictions, guards, dispose };
}

test('P1-16：白名单插件只隐藏非白名单 QMS 工具，不影响原生工具', async () => {
  const h = harness();
  const handle = await h.ctx.agents.create({ agent: h.agent });
  assert.equal(handle.agent, h.agent);
  assert.deepEqual(h.restrictions, [{ deny: [EXTRA] }]);
  const activation = h.events.find((event) => event.type === 'plugin:mfg/qms-mcp-tool-scope/activated');
  assert.ok(activation);
  assert.equal(activation.sessionId, 'session.qms.mcp');
  assert.equal(activation.data.serverName, 'qms');
  assert.deepEqual(activation.data.visibleQmsTools, [...ALLOWED, EXTRA]);
  assert.deepEqual(activation.data.deniedQmsTools, [EXTRA]);
  assert.deepEqual(activation.data.allowedTools, ALLOWED);
  // 只读工具 + 原生 read 仍可见；只有 EXTRA 被 deny。
  assert.equal(h.guards.length, 1);
  for (const name of ALLOWED) assert.equal(h.guards[0]({ name }), undefined);
  assert.equal(h.guards[0]({ name: 'read' }), undefined);
  assert.match(h.guards[0]({ name: EXTRA }), /not in the node allowlist/);
  const decision = h.events.find((event) => event.type === 'plugin:mfg/qms-mcp-tool-scope/decision');
  assert.equal(decision.data.decision, 'deny');
  assert.equal(decision.data.tool, EXTRA);
});

test('P1-16：缺少 allowedTools 时按 toolAllow 本地推导公共名', async () => {
  const h = harness({ config: { allowedTools: [], toolAllow: [...QMS_MCP_TOOL_NAMES] } });
  await h.ctx.agents.create({ agent: h.agent });
  const activation = h.events.find((event) => event.type === 'plugin:mfg/qms-mcp-tool-scope/activated');
  assert.deepEqual(activation.data.allowedTools, ALLOWED);
  assert.deepEqual(h.restrictions, [{ deny: [EXTRA] }]);
});

test('P1-16：空 toolAllow 为 fail-closed（拒绝全部 QMS MCP 工具）', async () => {
  const h = harness({ config: { allowedTools: [], toolAllow: [] } });
  await h.ctx.agents.create({ agent: h.agent });
  assert.deepEqual(h.restrictions, [{ deny: [...ALLOWED, EXTRA] }]);
  for (const name of ALLOWED) assert.match(h.guards[0]({ name }), /not in the node allowlist/);
});

test('P1-16：同一 Agent 只安装一次（create + agent/status 不重复 guard）', async () => {
  const h = harness();
  await h.ctx.agents.create({ agent: h.agent });
  h.listeners.get('agent/status')({ agent: h.agent });
  assert.equal(h.guards.length, 1);
  assert.equal(h.events.filter((event) => event.type.endsWith('/activated')).length, 1);
});

test('P1-16：dispose 恢复 agents.create 与 agent/status 监听', () => {
  const h = harness();
  h.dispose();
  assert.equal(h.ctx.agents.create, h.originalCreate);
});

test('P1-16：插件内公共名算法与 node-agent 配置生成一致', () => {
  for (const raw of QMS_MCP_TOOL_NAMES) {
    assert.equal(mcpPublicToolName('qms', raw), QMS_MCP_PUBLIC_TOOL_NAMES[QMS_MCP_TOOL_NAMES.indexOf(raw)]);
  }
  assert.deepEqual([...ALLOWED], [...QMS_MCP_PUBLIC_TOOL_NAMES]);
  assert.deepEqual([...QMS_TOOL_ALLOWLIST], [...QMS_MCP_TOOL_NAMES]);
});
