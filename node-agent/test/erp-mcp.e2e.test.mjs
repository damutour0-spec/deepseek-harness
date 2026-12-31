// task-75：本地端到端（真实 DSH + mock ERP MCP + mock LLM）。
//
// 覆盖：
//   1) 节点生成的 Cordis patch 在真实 `dsh --profile sdk` 中生效：Agent 恰好看到 5 个
//      `mcp__erp__*` 工具（PEP 激活证据 + 白名单插件证据）；
//   2) mock LLM 触发 `erp.query_work_order`：DSH 工具管线 → mcp-client → mock MCP server
//      返回 `adapterMode:"mock"`，tool/result 与 mock 收到的 raw 工具名一致；
//   3) token 只从 DSH 子进程 env 读取（mock 收到的 Authorization 为 Bearer <env token>）；
//   4) MCP 端点不可达时会话初始化仍然成功（fail-open，DSH 只记录连接错误）。
//
// 没有安装 DSH 的机器上显式 skip（真机窗口仍需节点验证；本测试不等于真实 ERP 验收）。
// PR #200 QA Obs 4 标注：本文件包含 3 个真实 DSH CLI e2e 用例（task-75 x2 + task-78 x1），
// 在无本地 DSH CLI 的无头 CI / 纯离线环境下会全部显式 skip，与 DAG Runner（0 DSH）无关。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  ERP_MCP_PUBLIC_TOOL_NAMES,
  ERP_MCP_TOOL_NAMES,
  mcpPublicToolName,
  resolveErpMcpRegistration,
} from '../erp-mcp.mjs';
import {
  dshCommand,
  dshSpawnOptions,
  killProcessTree,
  policyEventFromStderr,
  runtimePatch,
} from '../node-agent.mjs';
import { startMockErpMcpServer, startMockOpenAiServer } from './fixtures/erp-mcp-e2e-fixtures.mjs';

const BUNDLE_ROOT = fileURLToPath(new URL('../../bundles/', import.meta.url));
const TOKEN = 'e2e-erp-mcp-token';
const LLM_KEY = 'e2e-mock-llm-key';
const TOOL = ERP_MCP_TOOL_NAMES[0]; // erp.query_work_order
const PUBLIC_TOOL = ERP_MCP_PUBLIC_TOOL_NAMES[0];

const findDshCli = () => {
  const candidates = [
    process.env.DSH_CLI,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
};

const DSH_CLI = findDshCli();
// PR #200 QA Obs 4：无头 CI / 未安装本地 DSH CLI 时跳过本文件 3 个真实 DSH e2e 用例（前置条件：本地可用 DSH_CLI 0.2.2-rc.1）
const skip = DSH_CLI ? false : 'SKIP(real-DSH prerequisite): DSH CLI binary not found in headless/offline environment (set DSH_CLI to run real-DSH local e2e; 3 cases in erp-mcp.e2e.test.mjs)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function quotePatchArg(patchFile) {
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(DSH_CLI) ? `"${patchFile}"` : patchFile;
}

function startDsh(patchFile, extraEnv) {
  const child = spawn(dshCommand(DSH_CLI), ['--profile', 'sdk', '--patch', quotePatchArg(patchFile)], {
    ...dshSpawnOptions(DSH_CLI, process.platform, extraEnv),
  });
  const events = [];
  const policyEvents = [];
  let stderr = '';
  let stderrPending = '';
  child.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    stderr += text;
    const lines = (stderrPending + text).split(/\r?\n/);
    stderrPending = lines.pop() ?? '';
    for (const line of lines) {
      const event = policyEventFromStderr(line);
      if (event) policyEvents.push(event);
    }
  });
  const pending = new Map();
  let nextId = 0;
  const readline = createInterface({ input: child.stdout });
  readline.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id !== undefined && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry.reject(message.error);
      else entry.resolve(message.result);
    } else if (message.method === 'session.event') {
      events.push(message.params);
    }
  });
  child.on('exit', () => {
    for (const entry of pending.values()) entry.reject(new Error('DSH exited before replying'));
    pending.clear();
  });
  const request = (method, params = {}, timeoutMs = 30000) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`DSH request timeout: ${method}`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const close = async () => {
    try { child.stdin.end(); } catch { /* 已关闭 */ }
    try { killProcessTree(child.pid); } catch { /* 已退出 */ }
    if (child.exitCode === null) {
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(5000)]);
    }
    readline.close();
  };
  return { child, events, policyEvents, request, close, stderr: () => stderr };
}

const presetRows = (presetId, pepConfig = {}) => [
  {
    id: 'agent-preset-registry',
    name: '@deepseek-ai/dsh-agent-preset-registry',
    config: { default: presetId },
  },
  {
    id: `preset-${presetId}`,
    name: '@deepseek-ai/dsh-agent-preset',
    config: {
      id: presetId,
      name: presetId,
      order: 100,
      plugins: [{
        id: 'permission-pep',
        name: '@mfg/permission-pep',
        // 本测试只验证 MCP 注册/调用；网关强制（GW-02）由 permission-pep 单测覆盖，
        // 这里关闭以避免依赖本地治理面。
        config: { presetId, toolAllow: [], toolDeny: [], guardWrites: true, mcpGateway: { enforce: false }, ...pepConfig },
      }],
    },
  },
  { id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: { presetId } },
];

const llmRow = (baseURL) => ({
  id: 'llm-pi-ai',
  name: '@deepseek-ai/dsh-llm-pi-ai',
  config: {
    providers: {
      mock: {
        displayName: 'Mock LLM',
        api: 'openai-completions',
        baseURL,
        apiKeyEnv: 'MOCK_LLM_API_KEY',
        models: [{ id: 'mock-model', name: 'Mock Model', contextWindow: 100000, maxTokens: 4096 }],
      },
    },
  },
});

test('task-75：真实 DSH 会话看到 5 个 ERP 工具并调用 erp.query_work_order', { skip, timeout: 180000 }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'erp-mcp-e2e-'));
  const mcp = await startMockErpMcpServer({ token: TOKEN, toolNames: ERP_MCP_TOOL_NAMES });
  const llm = await startMockOpenAiServer({ toolName: PUBLIC_TOOL, toolArguments: { workOrderNo: 'WO-MOCK-KITTED-001' } });
  let dsh = null;
  try {
    const erpMcp = resolveErpMcpRegistration({
      ERP_MCP_ENABLED: 'true',
      ERP_MCP_URL: mcp.url,
      ERP_MCP_TOKEN: TOKEN,
      DEPLOYMENT_ENV: 'development',
    });
    assert.equal(erpMcp.state, 'registered');
    const presetId = 'e2e-erp-mcp';
    const document = runtimePatch({
      patch: [llmRow(llm.url), ...presetRows(presetId)],
    }, BUNDLE_ROOT, { erpMcp });
    const patchFile = join(workDir, 'cordis.patch.yml');
    writeFileSync(patchFile, JSON.stringify(document, null, 2));

    dsh = startDsh(patchFile, {
      ERP_MCP_TOKEN: TOKEN,
      MOCK_LLM_API_KEY: LLM_KEY,
      DSH_TELEMETRY_MODE: 'DISABLED',
    });
    await dsh.request('initialize', { cwd: workDir, provider: 'mock', model: 'mock-model' });

    const sessionId = `e2e.erp.${Date.now()}`;
    await dsh.request('session/working-directory/get', { sessionId });
    const activationDeadline = Date.now() + 20000;
    while (Date.now() < activationDeadline
      && !dsh.policyEvents.some((entry) => entry.event?.type === 'plugin:mfg/permission-pep/activated')) {
      await sleep(100);
    }
    const pep = dsh.policyEvents.find((entry) => entry.event?.type === 'plugin:mfg/permission-pep/activated');
    assert.ok(pep, `permission-pep activation evidence must be emitted (policy=${JSON.stringify(dsh.policyEvents.map((entry) => entry.event?.type))}; stderr tail=${dsh.stderr().slice(-2000)})`);
    const visibleErpTools = (pep.event.data.visibleTools ?? []).filter((name) => name.startsWith('mcp__erp__')).sort();
    assert.deepEqual(visibleErpTools, [...ERP_MCP_PUBLIC_TOOL_NAMES].sort(), 'agent must see exactly the 5 ERP tools');

    const scope = dsh.policyEvents.find((entry) => entry.event?.type === 'plugin:mfg/erp-mcp-tool-scope/activated');
    assert.ok(scope, 'erp-mcp-tool-scope activation evidence must be emitted');
    assert.deepEqual([...scope.event.data.visibleErpTools].sort(), [...ERP_MCP_PUBLIC_TOOL_NAMES].sort());
    assert.deepEqual(scope.event.data.deniedErpTools, []);

    await dsh.request('session/prompt', {
      sessionId,
      contentBlocks: [{ type: 'text', text: '查询工单 WO-MOCK-KITTED-001 的信息，必须调用 ERP MCP 工具。' }],
    }, 30000);
    const turnDeadline = Date.now() + 60000;
    while (Date.now() < turnDeadline && !dsh.events.some((event) => event.event?.type === 'turn/end')) {
      await sleep(100);
    }

    const toolCall = dsh.events.find((event) => event.event?.type === 'tool/call'
      && event.event?.data?.name === PUBLIC_TOOL);
    assert.ok(toolCall, `tool/call for ${PUBLIC_TOOL} must be recorded`);
    const toolResult = dsh.events.find((event) => event.event?.type === 'tool/result'
      && event.event?.data?.message?.toolCallId === toolCall.event.data.callId);
    assert.ok(toolResult, 'tool/result must be recorded');
    const resultText = (toolResult.event.data.message.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    assert.match(resultText, /"adapterMode":"mock"/);
    assert.match(resultText, /WO-MOCK-KITTED-001/);

    // mock MCP server 收到的是 raw MCP 工具名（不是模型可见公共名）。
    assert.equal(mcp.calls.length, 1);
    assert.equal(mcp.calls[0].name, TOOL);
    assert.deepEqual(mcp.calls[0].args, { workOrderNo: 'WO-MOCK-KITTED-001' });
    // token 只从 DSH 子进程 env 读取。
    assert.ok(mcp.requests.length > 0);
    for (const request of mcp.requests) {
      assert.equal(request.authorization, `Bearer ${TOKEN}`);
    }
    // 两轮模型请求：工具调用轮 + 最终回答轮。
    assert.ok(llm.requests.filter((request) => request.url.includes('/chat/completions')).length >= 2);
    assert.equal(dsh.events.some((event) => event.event?.type === 'turn/end'), true);
  } finally {
    if (dsh) await dsh.close();
    await mcp.close();
    await llm.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('task-75：MCP 端点不可达时 DSH 会话仍然启动（fail-open）', { skip, timeout: 120000 }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'erp-mcp-failopen-'));
  let dsh = null;
  try {
    const erpMcp = resolveErpMcpRegistration({
      ERP_MCP_ENABLED: 'true',
      ERP_MCP_URL: 'http://127.0.0.1:9/api/v1/integrations/erp/mcp',
      ERP_MCP_TOKEN: TOKEN,
      DEPLOYMENT_ENV: 'development',
    });
    assert.equal(erpMcp.state, 'registered');
    const patchFile = join(workDir, 'cordis.patch.yml');
    writeFileSync(
      patchFile,
      JSON.stringify(runtimePatch({ patch: presetRows('e2e-erp-mcp-down') }, BUNDLE_ROOT, { erpMcp }), null, 2),
    );
    dsh = startDsh(patchFile, {
      ERP_MCP_TOKEN: TOKEN,
      DSH_TELEMETRY_MODE: 'DISABLED',
    });
    const initialized = await dsh.request('initialize', {
      cwd: workDir,
      provider: 'deepseek-official',
      model: 'deepseek-flash',
    }, 40000);
    assert.equal(initialized.serverInfo.name, 'deepseek-harness-sdk-runtime');
    // MCP 连接失败不得阻塞会话创建/预设绑定：PEP 激活证据仍必须产生。
    const sessionId = `e2e.erp.down.${Date.now()}`;
    await dsh.request('session/working-directory/get', { sessionId }, 30000);
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline
      && !dsh.policyEvents.some((entry) => entry.event?.type === 'plugin:mfg/permission-pep/activated')) {
      await sleep(100);
    }
    assert.ok(
      dsh.policyEvents.some((entry) => entry.event?.type === 'plugin:mfg/permission-pep/activated'),
      `session startup must not be blocked by MCP failure (stderr tail=${dsh.stderr().slice(-2000)})`,
    );
    assert.equal(dsh.child.exitCode, null, 'DSH must stay alive after the MCP connection failure');
  } finally {
    if (dsh) await dsh.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

// task-78 / P0-7 B2：治理面 toolAllow 是逻辑名（`erp.query_work_order`），DSH 注册名是
// `mcp__erp__erp_query_work_order_<hash>`。本用例用真实 DSH + mock MCP（额外暴露第 6 个 ERP 工具）
// 证明 PEP 先映射再 restrict：模型可见工具 = 基础工具 + 5 个白名单 `mcp__erp__*`，第 6 个不可见。
test('task-78：PEP 把逻辑 toolAllow 映射为 DSH 公共名并收窄 MCP 可见性', { skip, timeout: 180000 }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'erp-mcp-allow-'));
  const EXTRA_TOOL = 'erp.drop_work_order';
  const EXTRA_PUBLIC = mcpPublicToolName('erp', EXTRA_TOOL);
  const mcp = await startMockErpMcpServer({ token: TOKEN, toolNames: [...ERP_MCP_TOOL_NAMES, EXTRA_TOOL] });
  const llm = await startMockOpenAiServer({ toolName: PUBLIC_TOOL, toolArguments: { workOrderNo: 'WO-MOCK-KITTED-001' } });
  let dsh = null;
  try {
    const erpMcp = resolveErpMcpRegistration({
      ERP_MCP_ENABLED: 'true',
      ERP_MCP_URL: mcp.url,
      ERP_MCP_TOKEN: TOKEN,
      DEPLOYMENT_ENV: 'development',
    });
    assert.equal(erpMcp.state, 'registered');
    const presetId = 'e2e-erp-tool-allow';
    // 刻意不追加 erp-mcp-tool-scope 行（scopeRow: null），隔离验证 permission-pep 自身的映射与收窄。
    const document = runtimePatch({
      patch: [llmRow(llm.url), ...presetRows(presetId, { toolAllow: [...ERP_MCP_TOOL_NAMES] })],
    }, BUNDLE_ROOT, { erpMcp: { ...erpMcp, scopeRow: null } });
    const patchFile = join(workDir, 'cordis.patch.yml');
    writeFileSync(patchFile, JSON.stringify(document, null, 2));

    dsh = startDsh(patchFile, {
      ERP_MCP_TOKEN: TOKEN,
      MOCK_LLM_API_KEY: LLM_KEY,
      DSH_TELEMETRY_MODE: 'DISABLED',
    });
    await dsh.request('initialize', { cwd: workDir, provider: 'mock', model: 'mock-model' });
    await dsh.request('session/working-directory/get', { sessionId: `e2e.erp.allow.${Date.now()}` });

    const deadline = Date.now() + 20000;
    while (Date.now() < deadline
      && !dsh.policyEvents.some((entry) => entry.event?.type === 'plugin:mfg/permission-pep/activated')) {
      await sleep(100);
    }
    const pep = dsh.policyEvents.find((entry) => entry.event?.type === 'plugin:mfg/permission-pep/activated');
    assert.ok(pep, `permission-pep activation evidence must be emitted (stderr tail=${dsh.stderr().slice(-2000)})`);
    const data = pep.event.data;

    // 1) 5 个逻辑名全部映射为 DSH 公共名；没有未解析/歧义。
    assert.deepEqual([...data.toolAllowResolved].sort(), [...ERP_MCP_PUBLIC_TOOL_NAMES].sort());
    assert.deepEqual(data.toolAllowUnresolved, []);
    assert.deepEqual(data.toolAllowAmbiguous, []);
    assert.equal(data.toolAllowMode, 'mcp-narrowing');
    assert.equal(data.toolAllowMappings[ERP_MCP_TOOL_NAMES[3]], ERP_MCP_PUBLIC_TOOL_NAMES[3]);

    // 2) restrict 实际生效：未授权的第 6 个 ERP 工具进入 deny（可见性不再被跳过）。
    assert.equal(data.restrictApplied, true);
    assert.deepEqual(data.restrictFilter?.deny ?? [], [EXTRA_PUBLIC]);
    assert.ok(!(data.restrictFilter?.deny ?? []).includes(ERP_MCP_PUBLIC_TOOL_NAMES[0]));

    // 3) 可见工具 = 预期基础工具 + 恰好 5 个 mcp__erp__*；无其他 ERP 工具。
    const visibleErp = (data.visibleTools ?? []).filter((name) => name.startsWith('mcp__erp__')).sort();
    assert.deepEqual(visibleErp, [...ERP_MCP_PUBLIC_TOOL_NAMES].sort(), 'only the 5 allowlisted ERP tools may be visible');
    assert.ok(!(data.visibleTools ?? []).includes(EXTRA_PUBLIC), 'unlisted ERP tool must not be visible');
    assert.ok((data.visibleTools ?? []).includes('read'), 'DSH base tools must stay visible (ontology read path)');
    assert.ok((data.visibleTools ?? []).includes('write'), 'DSH base tools must stay visible; write is still gated by guardWrites/PDP');
  } finally {
    if (dsh) await dsh.close();
    await mcp.close();
    await llm.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});
