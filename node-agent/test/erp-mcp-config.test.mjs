// task-75：ERP MCP 注册配置生成单测（URL 校验 / token 脱敏 / 5 工具白名单）。
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import test from 'node:test';
import {
  ERP_CLIENT_ROW_ID,
  ERP_MCP_CONTEXT_MISSING_ENV,
  ERP_MCP_PUBLIC_TOOL_NAMES,
  ERP_MCP_SESSION_ID_ENV,
  ERP_MCP_TASK_ID_ENV,
  ERP_MCP_TOOL_NAMES,
  ERP_SCOPE_ROW_ID,
  ERP_SESSION_ID_HEADER,
  ERP_TASK_ID_HEADER,
  describeErpMcpRegistration,
  describeErpTaskContext,
  erpMcpPatchRows,
  erpMcpTaskContextEnv,
  mcpPublicToolName,
  patchWithErpContext,
  patchWithoutErpRows,
  probeErpMcpEndpoint,
  resolveErpMcpRegistration,
  resolveErpMcpToken,
  resolveErpMcpUrl,
} from '../erp-mcp.mjs';
import { runtimePatch } from '../node-agent.mjs';

const BUNDLE_ROOT = fileURLToPath(new URL('../../bundles/', import.meta.url));
const TOKEN = 'super-secret-token-value';
const baseEnv = () => ({
  ERP_MCP_ENABLED: 'true',
  CONTROL_PLANE: 'http://localhost:3000',
  ERP_MCP_TOKEN: TOKEN,
  DEPLOYMENT_ENV: 'development',
});

// 本机 DSH 0.2.2-rc.1 真实会话中观察到的公共名（与 `@deepseek-ai/dsh-mcp-client` 一致）。
const OBSERVED_PUBLIC_NAMES = Object.freeze([
  'mcp__erp__erp_query_work_order_0a27ca4f842a',
  'mcp__erp__erp_query_work_order_materials_0dfc59a3d7fb',
  'mcp__erp__erp_query_inventory_availability_a17f6abd1da2',
  'mcp__erp__eaagp_check_kitting_e7949f4fc124',
  'mcp__erp__erp_update_work_order_status_1881142eaa1f',
]);

test('task-75：5 个 ERP 工具名与 DSH 公共名契约一致', () => {
  assert.equal(ERP_MCP_TOOL_NAMES.length, 5);
  assert.deepEqual([...ERP_MCP_PUBLIC_TOOL_NAMES], OBSERVED_PUBLIC_NAMES);
  for (let i = 0; i < ERP_MCP_TOOL_NAMES.length; i += 1) {
    assert.equal(mcpPublicToolName('erp', ERP_MCP_TOOL_NAMES[i]), OBSERVED_PUBLIC_NAMES[i]);
  }
  // 已符合函数名契约的名字不追加哈希。
  assert.equal(mcpPublicToolName('erp', 'read_work_order'), 'mcp__erp__read_work_order');
});

test('task-75：未开启 ERP_MCP_ENABLED 时不生成任何 patch 行', () => {
  const registration = resolveErpMcpRegistration({});
  assert.equal(registration.enabled, false);
  assert.equal(registration.state, 'disabled');
  assert.equal(registration.row, null);
  assert.deepEqual(erpMcpPatchRows(registration), []);
  assert.match(describeErpMcpRegistration(registration), /disabled/);
});

test('task-75：已开启但缺 token → skipped，不阻塞部署且不生成行', () => {
  const env = baseEnv();
  delete env.ERP_MCP_TOKEN;
  const registration = resolveErpMcpRegistration(env);
  assert.equal(registration.enabled, true);
  assert.equal(registration.state, 'skipped');
  assert.match(registration.reason, /ERP_MCP_TOKEN/);
  assert.deepEqual(erpMcpPatchRows(registration), []);
});

test('task-75：token 从受控 env 读取，patch/日志/摘要均不含明文', () => {
  const registration = resolveErpMcpRegistration(baseEnv());
  assert.equal(registration.state, 'registered');
  assert.equal(registration.tokenSource, 'env');
  assert.equal(registration.dshEnv.ERP_MCP_TOKEN, TOKEN);
  assert.equal(registration.row.config.serverName, 'erp');
  assert.equal(registration.row.config.transport, 'streamable-http');
  assert.equal(registration.row.config.url, 'http://localhost:3000/api/v1/integrations/erp/mcp');
  assert.deepEqual(registration.row.config.headers, {
    Authorization: { __jsExpr: '`Bearer ${process.env.ERP_MCP_TOKEN}`' },
    [ERP_SESSION_ID_HEADER]: { __jsExpr: '`${process.env.ERP_MCP_SESSION_ID ?? ""}`' },
    [ERP_TASK_ID_HEADER]: { __jsExpr: '`${process.env.ERP_MCP_TASK_ID ?? ""}`' },
  });
  // token 只能出现在 DSH 子进程 env，不进入 patch 行或日志摘要。
  const serialized = JSON.stringify(registration.row) + JSON.stringify(registration.scopeRow);
  assert.equal(serialized.includes(TOKEN), false);
  assert.equal(describeErpMcpRegistration(registration).includes(TOKEN), false);
  assert.equal(registration.row.config.headers.Authorization.__jsExpr.includes(TOKEN), false);
  assert.match(describeErpMcpRegistration(registration), /tokenSource=env/);
  assert.match(describeErpMcpRegistration(registration), /tools=5/);
});

test('task-75：token 可从 SecretRef 文件读取；读取失败只报告错误码', () => {
  const env = baseEnv();
  delete env.ERP_MCP_TOKEN;
  env.ERP_MCP_TOKEN_FILE = '/run/secrets/erp-mcp-token';
  const fromFile = resolveErpMcpToken(env, { readFile: () => `${TOKEN}\n` });
  assert.deepEqual(fromFile, { token: TOKEN, source: 'file', error: null });
  const missing = resolveErpMcpToken(env, {
    readFile: () => { const error = new Error('nope'); error.code = 'ENOENT'; throw error; },
  });
  assert.equal(missing.token, null);
  assert.match(missing.error, /ENOENT/);
  assert.equal(missing.error.includes(TOKEN), false);
  const unreadable = resolveErpMcpRegistration(env, {
    readFile: () => { const error = new Error('denied'); error.code = 'EACCES'; throw error; },
  });
  assert.equal(unreadable.state, 'skipped');
  assert.match(unreadable.reason, /EACCES/);
});

test('task-75：URL 校验拒绝相对地址/内嵌凭证/query/错误 path', () => {
  const cases = [
    ['/relative/path', /absolute URL/],
    ['ftp://example.com/api/v1/integrations/erp/mcp', /http or https/],
    ['https://user:pass@example.com/api/v1/integrations/erp/mcp', /embed credentials/],
    ['https://example.com/api/v1/integrations/erp/mcp?token=leak', /query or fragment/],
    ['https://example.com/api/v1/integrations/erp/mcp#frag', /query or fragment/],
    ['https://example.com/api/v1/integrations/other', /path must end with/],
  ];
  for (const [value, matcher] of cases) {
    const result = resolveErpMcpUrl({ ERP_MCP_URL: value });
    assert.equal(result.url, null, value);
    assert.match(result.error, matcher, value);
  }
});

test('task-75：production 下非 loopback 必须 HTTPS，loopback 允许 HTTP', () => {
  const remote = resolveErpMcpUrl({
    ERP_MCP_URL: 'http://governance.example.com/api/v1/integrations/erp/mcp',
    DEPLOYMENT_ENV: 'production',
  });
  assert.equal(remote.url, null);
  assert.match(remote.error, /https/);
  const secure = resolveErpMcpUrl({
    ERP_MCP_URL: 'https://governance.example.com/api/v1/integrations/erp/mcp',
    DEPLOYMENT_ENV: 'production',
  });
  assert.equal(secure.error, null);
  const loopback = resolveErpMcpUrl({
    ERP_MCP_URL: 'http://127.0.0.1:3000/api/v1/integrations/erp/mcp',
    DEPLOYMENT_ENV: 'production',
  });
  assert.equal(loopback.error, null);
});

test('task-75：URL 默认取 CONTROL_PLANE，允许反代前缀且去掉尾部斜杠', () => {
  const fromControlPlane = resolveErpMcpUrl({ CONTROL_PLANE: 'https://gov.example.com/base/' });
  assert.equal(fromControlPlane.url, 'https://gov.example.com/base/api/v1/integrations/erp/mcp');
  const proxied = resolveErpMcpUrl({ ERP_MCP_URL: 'https://gov.example.com/erp/api/v1/integrations/erp/mcp/' });
  assert.equal(proxied.url, 'https://gov.example.com/erp/api/v1/integrations/erp/mcp');
});

test('task-75：runtimePatch 追加 mcp-client 与白名单行，token 不落 patch', () => {
  const erpMcp = resolveErpMcpRegistration(baseEnv());
  const document = runtimePatch({
    patch: [{
      id: 'preset-role',
      name: '@deepseek-ai/dsh-agent-preset',
      config: { id: 'role.test', plugins: [{ id: 'pep', name: '@mfg/permission-pep', config: {} }] },
    }],
  }, BUNDLE_ROOT, { erpMcp });
  const rows = document[0].insert;
  const mcpRow = rows.find((row) => row.id === 'erp-mcp-client');
  const scopeRow = rows.find((row) => row.id === 'erp-mcp-tool-scope');
  assert.ok(mcpRow, 'mcp-client row is inserted');
  assert.equal(mcpRow.config.transport, 'streamable-http');
  assert.deepEqual(mcpRow.config.headers.Authorization, { __jsExpr: '`Bearer ${process.env.ERP_MCP_TOKEN}`' });
  assert.ok(scopeRow, 'allowlist scope row is inserted');
  assert.equal(scopeRow.name, pathToFileURL(join(BUNDLE_ROOT, 'erp-mcp-tool-scope', 'index.js')).href);
  assert.deepEqual(scopeRow.config.toolAllow, [...ERP_MCP_TOOL_NAMES]);
  assert.deepEqual(scopeRow.config.allowedTools, OBSERVED_PUBLIC_NAMES);
  // 节点安全覆盖仍然在最后（行序：artifact → security → ERP）。
  assert.ok(rows.findIndex((row) => row.id === 'session-log-deepseek') < rows.findIndex((row) => row.id === 'erp-mcp-client'));
  assert.equal(JSON.stringify(document).includes(TOKEN), false);
});

test('task-75：未注册时不改变既有 patch 逐字节形状', () => {
  const payload = { patch: [{ id: 'session-log-deepseek', name: '@deepseek-ai/dsh-session-log-deepseek' }] };
  const without = runtimePatch(payload, BUNDLE_ROOT);
  assert.equal(without[0].insert.some((row) => String(row.id).startsWith('erp-mcp')), false);
  assert.deepEqual(runtimePatch(payload, BUNDLE_ROOT, { erpMcp: resolveErpMcpRegistration({}) }), without);
});

test('task-75：部署期端点探测校验 tools/list 与 5 工具白名单', async () => {
  const registration = resolveErpMcpRegistration(baseEnv());
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return calls.length === 1
      ? { ok: true, status: 200, json: async () => ({ result: { capabilities: {} } }) }
      : { ok: true, status: 200, json: async () => ({ result: { tools: ERP_MCP_TOOL_NAMES.map((name) => ({ name })) } }) };
  };
  const probe = await probeErpMcpEndpoint(registration, { fetchImpl });
  assert.equal(probe.ok, true);
  assert.equal(probe.toolSetMatches, true);
  assert.deepEqual(probe.toolNames, [...ERP_MCP_TOOL_NAMES]);
  assert.deepEqual(probe.missing, []);
  assert.deepEqual(probe.extra, []);
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(JSON.stringify(probe).includes(TOKEN), false);
});

test('task-75：端点探测发现工具集漂移时给出 missing/extra（不因漂移跳过注册）', async () => {
  const registration = resolveErpMcpRegistration(baseEnv());
  const tools = [
    ERP_MCP_TOOL_NAMES[0],
    ERP_MCP_TOOL_NAMES[1],
    'erp.export_all_work_orders',
  ];
  const fetchImpl = async (_url, init) => (
    JSON.parse(init.body).method === 'initialize'
      ? { ok: true, status: 200, json: async () => ({ result: {} }) }
      : { ok: true, status: 200, json: async () => ({ result: { tools: tools.map((name) => ({ name })) } }) }
  );
  const probe = await probeErpMcpEndpoint(registration, { fetchImpl });
  assert.equal(probe.ok, true);
  assert.equal(probe.toolSetMatches, false);
  assert.deepEqual(probe.extra, ['erp.export_all_work_orders']);
  assert.equal(probe.missing.length, 3);
});

test('task-75：端点探测失败只报告状态/错误码，不泄露 token', async () => {
  const registration = resolveErpMcpRegistration(baseEnv());
  const unauthorized = await probeErpMcpEndpoint(registration, {
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }),
  });
  assert.equal(unauthorized.ok, false);
  assert.match(unauthorized.reason, /HTTP 401/);
  assert.equal(JSON.stringify(unauthorized).includes(TOKEN), false);

  const refused = await probeErpMcpEndpoint(registration, {
    fetchImpl: async () => { const error = new Error('connect ECONNREFUSED'); error.code = 'ECONNREFUSED'; throw error; },
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'ECONNREFUSED');
  assert.equal(JSON.stringify(refused).includes(TOKEN), false);

  const disabled = await probeErpMcpEndpoint(resolveErpMcpRegistration({}));
  assert.equal(disabled.ok, false);
  assert.match(disabled.reason, /not registered/);
});

test('W4B-F7：ERP 每任务上下文 env、字面头 patch 与缺上下文 fail-closed 移除', () => {
  const registration = resolveErpMcpRegistration(baseEnv());
  assert.deepEqual(erpMcpTaskContextEnv(registration, { sessionId: 'ses.erp.1', taskId: 'run.erp.1' }), {
    [ERP_MCP_SESSION_ID_ENV]: 'ses.erp.1',
    [ERP_MCP_TASK_ID_ENV]: 'run.erp.1',
    [ERP_MCP_CONTEXT_MISSING_ENV]: '',
  });
  assert.deepEqual(erpMcpTaskContextEnv(resolveErpMcpRegistration({}), { sessionId: 's', taskId: 't' }), {});
  assert.deepEqual(erpMcpTaskContextEnv(registration, { sessionId: '', taskId: 'run.erp.1' }), {
    [ERP_MCP_SESSION_ID_ENV]: '',
    [ERP_MCP_TASK_ID_ENV]: 'run.erp.1',
    [ERP_MCP_CONTEXT_MISSING_ENV]: 'sessionId',
  });

  const baseDoc = runtimePatch({ patch: [{ id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: {} }] }, BUNDLE_ROOT, {
    erpMcp: registration,
  });
  const literal = patchWithErpContext(baseDoc, { sessionId: 'ses.erp.1', taskId: 'run.erp.1' });
  assert.ok(literal);
  const clientRow = literal[0].insert.find((row) => row.id === ERP_CLIENT_ROW_ID);
  assert.equal(clientRow.config.headers[ERP_SESSION_ID_HEADER], 'ses.erp.1');
  assert.equal(clientRow.config.headers[ERP_TASK_ID_HEADER], 'run.erp.1');
  assert.deepEqual(clientRow.config.headers.Authorization, { __jsExpr: '`Bearer ${process.env.ERP_MCP_TOKEN}`' });
  assert.equal(JSON.stringify(literal).includes(TOKEN), false);

  // 缺上下文 → patchWithErpContext 返回 null，patchWithoutErpRows 整行移除 ERP client + scope（fail-closed）。
  assert.equal(patchWithErpContext(baseDoc, { sessionId: '', taskId: 'run.erp.1' }), null);
  assert.equal(patchWithErpContext(baseDoc, { sessionId: 'ses.erp.1', taskId: '' }), null);
  const stripped = patchWithoutErpRows(baseDoc);
  assert.ok(stripped);
  assert.equal(stripped[0].insert.some((row) => row.id === ERP_CLIENT_ROW_ID), false);
  assert.equal(stripped[0].insert.some((row) => row.id === ERP_SCOPE_ROW_ID), false);
  assert.equal(stripped[0].insert.some((row) => row.id === 'sdk-preset-binding'), true);
  assert.equal(patchWithoutErpRows([{ insert: [{ id: 'sdk-preset-binding' }] }]), null);

  assert.match(describeErpTaskContext({ sessionId: 'ses.erp.1', taskId: 'run.erp.1', sessionSource: 'task.session_id' }), /ERP 上下文完整/);
  assert.match(describeErpTaskContext({ sessionId: '', taskId: 'run.erp.1', reason: 'SESSION_ID_UNAVAILABLE', tried: ['task'] }), /fail-closed/);
});
