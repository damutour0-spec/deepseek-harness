// P1-16：QMS MCP 注册配置生成单测（URL 校验 / token 脱敏 / 单工具白名单 / 每任务会话上下文）。
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import test from 'node:test';
import {
  QMS_MCP_PUBLIC_TOOL_NAMES,
  QMS_MCP_SESSION_ID_ENV,
  QMS_MCP_CONTEXT_MISSING_ENV,
  QMS_MCP_TASK_ID_ENV,
  QMS_MCP_TOOL_NAMES,
  QMS_SESSION_ID_HEADER,
  QMS_TASK_ID_HEADER,
  describeQmsMcpRegistration,
  mcpPublicToolName,
  probeQmsMcpEndpoint,
  qmsMcpPatchRows,
  qmsMcpTaskContextEnv,
  resolveQmsMcpRegistration,
  resolveQmsMcpToken,
  resolveQmsMcpUrl,
} from '../qms-mcp.mjs';
import { runtimePatch } from '../node-agent.mjs';

const BUNDLE_ROOT = fileURLToPath(new URL('../../bundles/', import.meta.url));
const TOKEN = 'super-secret-qms-token-value';
const baseEnv = () => ({
  QMS_MCP_ENABLED: 'true',
  CONTROL_PLANE: 'http://localhost:3000',
  QMS_MCP_TOKEN: TOKEN,
  DEPLOYMENT_ENV: 'development',
});

// 与 `bundles/qms-mcp-tool-scope`、`bundles/permission-pep` 交叉锁定的公共名。
const QMS_PUBLIC_NAME = 'mcp__qms__qms_search_quality_records_1fd2ccbc2400';

test('P1-16：单工具与 DSH 公共名契约一致（与 permission-pep / qms-mcp-tool-scope 相同算法）', () => {
  assert.deepEqual([...QMS_MCP_TOOL_NAMES], ['qms.search_quality_records']);
  assert.deepEqual([...QMS_MCP_PUBLIC_TOOL_NAMES], [QMS_PUBLIC_NAME]);
  assert.equal(mcpPublicToolName('qms', 'qms.search_quality_records'), QMS_PUBLIC_NAME);
  // 已符合函数名契约的名字不追加哈希。
  assert.equal(mcpPublicToolName('qms', 'search_quality_records'), 'mcp__qms__search_quality_records');
});

test('P1-16：未开启 QMS_MCP_ENABLED 时不生成任何 patch 行', () => {
  const registration = resolveQmsMcpRegistration({});
  assert.equal(registration.enabled, false);
  assert.equal(registration.state, 'disabled');
  assert.equal(registration.row, null);
  assert.deepEqual(qmsMcpPatchRows(registration), []);
  assert.match(describeQmsMcpRegistration(registration), /disabled/);
});

test('P1-16：已开启但缺 token → skipped，不阻塞部署且不生成行', () => {
  const env = baseEnv();
  delete env.QMS_MCP_TOKEN;
  const registration = resolveQmsMcpRegistration(env);
  assert.equal(registration.enabled, true);
  assert.equal(registration.state, 'skipped');
  assert.match(registration.reason, /QMS_MCP_TOKEN/);
  assert.deepEqual(qmsMcpPatchRows(registration), []);
});

test('P1-16：token 从受控 env 读取；patch/摘要不含明文，会话/任务走 env 表达式', () => {
  const registration = resolveQmsMcpRegistration(baseEnv());
  assert.equal(registration.state, 'registered');
  assert.equal(registration.tokenSource, 'env');
  assert.equal(registration.dshEnv.QMS_MCP_TOKEN, TOKEN);
  assert.equal(registration.row.config.serverName, 'qms');
  assert.equal(registration.row.config.transport, 'streamable-http');
  assert.equal(registration.row.config.url, 'http://localhost:3000/api/v1/integrations/qms/mcp');
  assert.deepEqual(registration.row.config.headers.Authorization, {
    __jsExpr: '`Bearer ${process.env.QMS_MCP_TOKEN}`',
  });
  // 会话/任务只在 DSH 子进程 env 中；patch 里保留表达式（不含值）。
  assert.deepEqual(registration.row.config.headers[QMS_SESSION_ID_HEADER], {
    __jsExpr: '`${process.env.QMS_MCP_SESSION_ID ?? ""}`',
  });
  assert.deepEqual(registration.row.config.headers[QMS_TASK_ID_HEADER], {
    __jsExpr: '`${process.env.QMS_MCP_TASK_ID ?? ""}`',
  });
  const serialized = JSON.stringify(registration.row) + JSON.stringify(registration.scopeRow);
  assert.equal(serialized.includes(TOKEN), false);
  assert.equal(describeQmsMcpRegistration(registration).includes(TOKEN), false);
  assert.match(describeQmsMcpRegistration(registration), /tokenSource=env/);
  assert.match(describeQmsMcpRegistration(registration), /tools=1/);
});

test('P1-16：工作流每任务只注入 session/task 引用（未注册时不注入）', () => {
  const registration = resolveQmsMcpRegistration(baseEnv());
  assert.deepEqual(qmsMcpTaskContextEnv(registration, { sessionId: 'ses.qms.1', taskId: 'run.qms.1' }), {
    [QMS_MCP_SESSION_ID_ENV]: 'ses.qms.1',
    [QMS_MCP_TASK_ID_ENV]: 'run.qms.1',
    [QMS_MCP_CONTEXT_MISSING_ENV]: '',
  });
  assert.deepEqual(qmsMcpTaskContextEnv(resolveQmsMcpRegistration({}), { sessionId: 's', taskId: 't' }), {});
  // 缺失值保持空串（治理面按「无声明」处理 → DENY，不会伪造归属）。
  assert.deepEqual(qmsMcpTaskContextEnv(registration), {
    [QMS_MCP_SESSION_ID_ENV]: '',
    [QMS_MCP_TASK_ID_ENV]: '',
    [QMS_MCP_CONTEXT_MISSING_ENV]: 'sessionId,taskId',
  });
});

test('P1-16：token 可从 SecretRef 文件读取；读取失败只报告错误码', () => {
  const env = baseEnv();
  delete env.QMS_MCP_TOKEN;
  env.QMS_MCP_TOKEN_FILE = '/run/secrets/qms-mcp-token';
  const fromFile = resolveQmsMcpToken(env, { readFile: () => `${TOKEN}\n` });
  assert.deepEqual(fromFile, { token: TOKEN, source: 'file', error: null });
  const missing = resolveQmsMcpToken(env, {
    readFile: () => { const error = new Error('nope'); error.code = 'ENOENT'; throw error; },
  });
  assert.equal(missing.token, null);
  assert.match(missing.error, /ENOENT/);
  assert.equal(missing.error.includes(TOKEN), false);
  const unreadable = resolveQmsMcpRegistration(env, {
    readFile: () => { const error = new Error('denied'); error.code = 'EACCES'; throw error; },
  });
  assert.equal(unreadable.state, 'skipped');
  assert.match(unreadable.reason, /EACCES/);
});

test('P1-16：URL 校验拒绝相对地址/内嵌凭证/query/错误 path', () => {
  const cases = [
    ['/relative/path', /absolute URL/],
    ['ftp://example.com/api/v1/integrations/qms/mcp', /http or https/],
    ['https://user:pass@example.com/api/v1/integrations/qms/mcp', /embed credentials/],
    ['https://example.com/api/v1/integrations/qms/mcp?token=leak', /query or fragment/],
    ['https://example.com/api/v1/integrations/qms/mcp#frag', /query or fragment/],
    ['https://example.com/api/v1/integrations/erp/mcp', /path must end with/],
  ];
  for (const [value, matcher] of cases) {
    const result = resolveQmsMcpUrl({ QMS_MCP_URL: value });
    assert.equal(result.url, null, value);
    assert.match(result.error, matcher, value);
  }
});

test('P1-16：production 下非 loopback 必须 HTTPS；默认取 CONTROL_PLANE 且去尾斜杠', () => {
  const remote = resolveQmsMcpUrl({
    QMS_MCP_URL: 'http://governance.example.com/api/v1/integrations/qms/mcp',
    DEPLOYMENT_ENV: 'production',
  });
  assert.equal(remote.url, null);
  assert.match(remote.error, /https/);
  const secure = resolveQmsMcpUrl({
    QMS_MCP_URL: 'https://governance.example.com/api/v1/integrations/qms/mcp',
    DEPLOYMENT_ENV: 'production',
  });
  assert.equal(secure.error, null);
  const loopback = resolveQmsMcpUrl({
    QMS_MCP_URL: 'http://127.0.0.1:3000/api/v1/integrations/qms/mcp',
    DEPLOYMENT_ENV: 'production',
  });
  assert.equal(loopback.error, null);
  const fromControlPlane = resolveQmsMcpUrl({ CONTROL_PLANE: 'https://gov.example.com/base/' });
  assert.equal(fromControlPlane.url, 'https://gov.example.com/base/api/v1/integrations/qms/mcp');
});

test('P1-16：runtimePatch 追加 QMS mcp-client 与白名单行（ERP 行不出现，token 不落 patch）', () => {
  const qmsMcp = resolveQmsMcpRegistration(baseEnv());
  const document = runtimePatch({
    patch: [{
      id: 'preset-role',
      name: '@deepseek-ai/dsh-agent-preset',
      config: { id: 'role.qms', plugins: [{ id: 'pep', name: '@mfg/permission-pep', config: {} }] },
    }],
  }, BUNDLE_ROOT, { qmsMcp });
  const rows = document[0].insert;
  const mcpRow = rows.find((row) => row.id === 'qms-mcp-client');
  const scopeRow = rows.find((row) => row.id === 'qms-mcp-tool-scope');
  assert.ok(mcpRow, 'qms mcp-client row is inserted');
  assert.equal(rows.some((row) => String(row.id).startsWith('erp-mcp')), false);
  assert.ok(scopeRow, 'qms allowlist scope row is inserted');
  assert.equal(scopeRow.name, pathToFileURL(join(BUNDLE_ROOT, 'qms-mcp-tool-scope', 'index.js')).href);
  assert.deepEqual(scopeRow.config.toolAllow, ['qms.search_quality_records']);
  assert.deepEqual(scopeRow.config.allowedTools, [QMS_PUBLIC_NAME]);
  // 行序：artifact → 节点安全覆盖 → QMS。
  assert.ok(rows.findIndex((row) => row.id === 'session-log-deepseek') < rows.findIndex((row) => row.id === 'qms-mcp-client'));
  assert.equal(JSON.stringify(document).includes(TOKEN), false);
});

test('P1-16：未注册时不改变既有 patch 逐字节形状（ERP 仍在时只追加 ERP）', () => {
  const payload = { patch: [{ id: 'session-log-deepseek', name: '@deepseek-ai/dsh-session-log-deepseek' }] };
  const without = runtimePatch(payload, BUNDLE_ROOT);
  assert.deepEqual(runtimePatch(payload, BUNDLE_ROOT, { qmsMcp: resolveQmsMcpRegistration({}) }), without);
});

test('P1-16：部署期端点探测校验 tools/list 与单工具白名单', async () => {
  const registration = resolveQmsMcpRegistration(baseEnv());
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return calls.length === 1
      ? { ok: true, status: 200, json: async () => ({ result: { capabilities: {} } }) }
      : { ok: true, status: 200, json: async () => ({ result: { tools: QMS_MCP_TOOL_NAMES.map((name) => ({ name })) } }) };
  };
  const probe = await probeQmsMcpEndpoint(registration, { fetchImpl });
  assert.equal(probe.ok, true);
  assert.equal(probe.toolSetMatches, true);
  assert.deepEqual(probe.toolNames, [...QMS_MCP_TOOL_NAMES]);
  assert.deepEqual(probe.missing, []);
  assert.deepEqual(probe.extra, []);
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(JSON.stringify(probe).includes(TOKEN), false);
});

test('P1-16：端点探测发现工具集漂移时给出 missing/extra（不因漂移跳过注册）', async () => {
  const registration = resolveQmsMcpRegistration(baseEnv());
  const tools = ['qms.search_quality_records', 'qms.delete_all_records'];
  const fetchImpl = async (_url, init) => (
    JSON.parse(init.body).method === 'initialize'
      ? { ok: true, status: 200, json: async () => ({ result: {} }) }
      : { ok: true, status: 200, json: async () => ({ result: { tools: tools.map((name) => ({ name })) } }) }
  );
  const probe = await probeQmsMcpEndpoint(registration, { fetchImpl });
  assert.equal(probe.ok, true);
  assert.equal(probe.toolSetMatches, false);
  assert.deepEqual(probe.extra, ['qms.delete_all_records']);
});

test('P1-16：端点探测失败只报告状态/错误码，不泄露 token', async () => {
  const registration = resolveQmsMcpRegistration(baseEnv());
  const unauthorized = await probeQmsMcpEndpoint(registration, {
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }),
  });
  assert.equal(unauthorized.ok, false);
  assert.match(unauthorized.reason, /HTTP 401/);
  assert.equal(JSON.stringify(unauthorized).includes(TOKEN), false);

  const refused = await probeQmsMcpEndpoint(registration, {
    fetchImpl: async () => { const error = new Error('connect ECONNREFUSED'); error.code = 'ECONNREFUSED'; throw error; },
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'ECONNREFUSED');
  assert.equal(JSON.stringify(refused).includes(TOKEN), false);

  const disabled = await probeQmsMcpEndpoint(resolveQmsMcpRegistration({}));
  assert.equal(disabled.ok, false);
  assert.match(disabled.reason, /not registered/);
});
