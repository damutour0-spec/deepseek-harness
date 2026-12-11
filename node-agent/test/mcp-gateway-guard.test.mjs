// GW-02：MCP 工具强制调用 /gateway/mcp/check 的 PEP hook 测试（无真实 DSH 也可运行）
import assert from 'node:assert/strict';
import test from 'node:test';
import { apply as applyPep } from '../../bundles/permission-pep/index.js';
import {
  createMcpGatewayGuard,
  parseMcpToolName,
} from '../../bundles/permission-pep/mcp-gateway-guard.js';

test('parses MCP runtime tool names', () => {
  assert.deepEqual(parseMcpToolName('mcp__github__read_file'), { server: 'github', tool: 'read_file' });
  assert.deepEqual(parseMcpToolName('mcp__warehouse__query_sales.v2'), { server: 'warehouse', tool: 'query_sales.v2' });
  assert.equal(parseMcpToolName('read'), null);
  assert.equal(parseMcpToolName('mcp__missingtool'), null);
});

test('non-MCP tools pass without calling the gateway', async () => {
  let calls = 0;
  const guard = createMcpGatewayGuard({
    gatewayUrl: 'http://gw.test',
    fetchImpl: async () => { calls += 1; throw new Error('must not be called'); },
  });
  let nextCalled = false;
  const result = await guard({ name: 'tool.mes.read_workorder' }, () => { nextCalled = true; return { kind: 'allow' }; });
  assert.deepEqual(result, { kind: 'allow' });
  assert.equal(nextCalled, true);
  assert.equal(calls, 0);
});

test('allowed MCP tool calls gateway with server/tool/session and proceeds', async () => {
  let captured;
  const guard = createMcpGatewayGuard({
    gatewayUrl: 'http://gw.test/',
    token: 'test-token',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return { ok: true, status: 200, json: async () => ({ allowed: true, requestId: 'req_allow' }) };
    },
  });
  let nextCalled = false;
  const result = await guard(
    { name: 'mcp__github__read_file', agent: { session: { id: 'ses_mcp' } } },
    () => { nextCalled = true; return { kind: 'allow' }; },
  );
  assert.deepEqual(result, { kind: 'allow' });
  assert.equal(nextCalled, true);
  assert.equal(captured.url, 'http://gw.test/gateway/mcp/check');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.headers.authorization, 'Bearer test-token');
  const body = JSON.parse(captured.options.body);
  assert.deepEqual(body, {
    server: 'github',
    tool: 'read_file',
    runtimeToolName: 'mcp__github__read_file',
    sessionId: 'ses_mcp',
  });
});

test('denied MCP tool returns deny and records policy evidence', async () => {
  const events = [];
  const guard = createMcpGatewayGuard({
    gatewayUrl: 'http://gw.test',
    fetchImpl: async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { code: 'MCP_TOOL_DENIED', message: 'MCP tool github:delete_repo denied by gateway policy', requestId: 'req_deny' } }),
    }),
    emit: (data) => events.push(data),
  });
  let nextCalled = false;
  const result = await guard(
    { name: 'mcp__github__delete_repo', agent: { session: { id: 'ses_mcp' } } },
    () => { nextCalled = true; return { kind: 'allow' }; },
  );
  assert.equal(result.kind, 'deny');
  assert.match(result.reason, /MCP tool github:delete_repo denied/);
  assert.equal(nextCalled, false);
  assert.equal(events.length, 1);
  assert.equal(events[0].decision, 'deny');
  assert.equal(events[0].policy, 'mcpGateway');
  assert.equal(events[0].requestId, 'req_deny');
});

test('gateway unreachable fails closed', async () => {
  const guard = createMcpGatewayGuard({
    gatewayUrl: 'http://gw.test',
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
  });
  let nextCalled = false;
  const result = await guard(
    { name: 'mcp__github__read_file', agent: { session: { id: 'ses_mcp' } } },
    () => { nextCalled = true; return { kind: 'allow' }; },
  );
  assert.equal(result.kind, 'deny');
  assert.match(result.reason, /fail-closed.*ECONNREFUSED/);
  assert.equal(nextCalled, false);
});

test('enforcement enabled without URL denies MCP tools', async () => {
  const guard = createMcpGatewayGuard({ gatewayUrl: null, fetchImpl: async () => ({ ok: true }) });
  const result = await guard(
    { name: 'mcp__github__read_file', agent: { session: { id: 'ses_mcp' } } },
    () => ({ kind: 'allow' }),
  );
  assert.equal(result.kind, 'deny');
  assert.match(result.reason, /no gateway URL/);
});

test('permission-pep applies the MCP pre-execute hook when configured', async () => {
  const listeners = new Map();
  const restrictions = [];
  const guards = [];
  const events = [];
  let fetched = 0;
  const agent = { session: { id: 'ses_apply' } };
  const ctx = {
    tools: {
      restrict: (filter) => { restrictions.push(filter); return () => {}; },
      guard: (guard) => { guards.push(guard); return () => {}; },
      schemas: () => [{ name: 'read' }, { name: 'mcp__github__read_file' }],
    },
    on: (type, listener) => { listeners.set(type, listener); return () => {}; },
  };
  agent.ctx = ctx;
  applyPep(ctx, {
    presetId: 'role.mcp',
    guardWrites: false,
    mcpGateway: {
      url: 'http://gw.test',
      enforce: true,
      fetchImpl: async () => {
        fetched += 1;
        return { ok: true, status: 200, json: async () => ({ allowed: true, requestId: 'req_apply' }) };
      },
    },
    recordWriter: (event) => events.push(event),
  });
  listeners.get('sdk-preset/bound')(agent, 'role.mcp');
  const preExecute = listeners.get('tools/pre-execute');
  assert.equal(typeof preExecute, 'function');

  let nextCalled = 0;
  const next = () => { nextCalled += 1; return { kind: 'allow' }; };
  const allowed = await preExecute({ name: 'mcp__github__read_file', agent }, next);
  assert.deepEqual(allowed, { kind: 'allow' });
  assert.equal(nextCalled, 1);
  assert.equal(fetched, 1);

  await preExecute({ name: 'read', agent }, next);
  assert.equal(fetched, 1, 'non-MCP tool must not call gateway');

  const activation = events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  assert.equal(activation.data.mcpGatewayEnforcement, true);
});
