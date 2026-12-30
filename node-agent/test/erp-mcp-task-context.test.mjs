// W4B-F7：node-agent ERP 任务级 header patch、多 TaskRun 隔离、双 QMS+ERP 协同、
// 缺上下文 fail-closed 移除 ERP 工具，以及离线真实 DSH 闭环测试（无真实凭据/无真实外部网络）。
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  ERP_CLIENT_ROW_ID,
  ERP_MCP_PUBLIC_TOOL_NAMES,
  ERP_MCP_TOOL_NAMES,
  ERP_SCOPE_ROW_ID,
  ERP_SESSION_ID_HEADER,
  ERP_TASK_ID_HEADER,
  resolveErpMcpRegistration,
} from '../erp-mcp.mjs';
import {
  QMS_SESSION_ID_HEADER,
  QMS_TASK_ID_HEADER,
  resolveQmsMcpRegistration,
} from '../qms-mcp.mjs';
import { QMS_CLIENT_ROW_ID, QMS_SCOPE_ROW_ID, removeTaskPatch } from '../qms-task-patch.mjs';
import {
  dshCommand,
  dshSpawnOptions,
  killProcessTree,
  policyEventFromStderr,
  runtimePatch,
  writeMcpTaskPatch,
} from '../node-agent.mjs';
import { startMockOpenAiServer } from './fixtures/erp-mcp-e2e-fixtures.mjs';

const BUNDLE_ROOT = fileURLToPath(new URL('../../bundles/', import.meta.url));
const ERP_TOKEN = 'w4b-f7-test-erp-token-not-a-secret';
const QMS_TOKEN = 'w4b-f7-test-qms-token-not-a-secret';
const LLM_KEY = 'w4b-f7-mock-llm-key';
const PUBLIC_TOOL = ERP_MCP_PUBLIC_TOOL_NAMES[0];

const withTempDir = async (run) => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-mcp-task-ctx-'));
  try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

test('W4B-F7：writeMcpTaskPatch 同时支持 ERP-only / 双 QMS+ERP 字面头注入，且零 token 落盘', async () => {
  await withTempDir((dir) => {
    const erpMcp = resolveErpMcpRegistration({
      ERP_MCP_ENABLED: 'true',
      CONTROL_PLANE: 'http://127.0.0.1:3000',
      ERP_MCP_TOKEN: ERP_TOKEN,
      DEPLOYMENT_ENV: 'development',
    });
    const qmsMcp = resolveQmsMcpRegistration({
      QMS_MCP_ENABLED: 'true',
      CONTROL_PLANE: 'http://127.0.0.1:3000',
      QMS_MCP_TOKEN: QMS_TOKEN,
      DEPLOYMENT_ENV: 'development',
    });
    const base = runtimePatch(
      { patch: [{ id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: {} }] },
      BUNDLE_ROOT,
      { erpMcp, qmsMcp },
    );
    writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify(base));

    const dual = writeMcpTaskPatch({
      artifactDir: dir,
      taskKey: 'run.dual.1',
      qms: { registered: true, sessionId: 'ses.dual.1', taskId: 'run.dual.1' },
      erp: { registered: true, sessionId: 'ses.dual.1', taskId: 'run.dual.1' },
    });
    assert.ok(dual);
    assert.equal(dual.qmsMode, 'literal');
    assert.equal(dual.erpMode, 'literal');
    const raw = readFileSync(dual.path, 'utf8');
    assert.equal(raw.includes(ERP_TOKEN), false);
    assert.equal(raw.includes(QMS_TOKEN), false);
    if (process.platform !== 'win32') assert.equal(statSync(dual.path).mode & 0o777, 0o600);
    const saved = JSON.parse(raw);
    const erpRow = saved[0].insert.find((row) => row.id === ERP_CLIENT_ROW_ID);
    const qmsRow = saved[0].insert.find((row) => row.id === QMS_CLIENT_ROW_ID);
    assert.equal(erpRow.config.headers[ERP_SESSION_ID_HEADER], 'ses.dual.1');
    assert.equal(erpRow.config.headers[ERP_TASK_ID_HEADER], 'run.dual.1');
    assert.deepEqual(erpRow.config.headers.Authorization, { __jsExpr: '`Bearer ${process.env.ERP_MCP_TOKEN}`' });
    assert.equal(qmsRow.config.headers[QMS_SESSION_ID_HEADER], 'ses.dual.1');
    assert.equal(qmsRow.config.headers[QMS_TASK_ID_HEADER], 'run.dual.1');
    assert.deepEqual(qmsRow.config.headers.Authorization, { __jsExpr: '`Bearer ${process.env.QMS_MCP_TOKEN}`' });
    assert.equal(removeTaskPatch(dual.path), true);
  });
});

test('W4B-F7：不同 TaskRun 隔离独立任务级 patch 文件且互不串号', async () => {
  await withTempDir((dir) => {
    const erpMcp = resolveErpMcpRegistration({
      ERP_MCP_ENABLED: 'true',
      CONTROL_PLANE: 'http://127.0.0.1:3000',
      ERP_MCP_TOKEN: ERP_TOKEN,
      DEPLOYMENT_ENV: 'development',
    });
    const base = runtimePatch(
      { patch: [{ id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: {} }] },
      BUNDLE_ROOT,
      { erpMcp },
    );
    writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify(base));

    const run1 = writeMcpTaskPatch({
      artifactDir: dir,
      taskKey: 'run.iso.1',
      erp: { registered: true, sessionId: 'ses.iso.1', taskId: 'run.iso.1' },
    });
    const run2 = writeMcpTaskPatch({
      artifactDir: dir,
      taskKey: 'run.iso.2',
      erp: { registered: true, sessionId: 'ses.iso.2', taskId: 'run.iso.2' },
    });
    assert.ok(run1 && run2);
    assert.notEqual(run1.path, run2.path);

    const row1 = JSON.parse(readFileSync(run1.path, 'utf8'))[0].insert.find((row) => row.id === ERP_CLIENT_ROW_ID);
    const row2 = JSON.parse(readFileSync(run2.path, 'utf8'))[0].insert.find((row) => row.id === ERP_CLIENT_ROW_ID);
    assert.equal(row1.config.headers[ERP_SESSION_ID_HEADER], 'ses.iso.1');
    assert.equal(row1.config.headers[ERP_TASK_ID_HEADER], 'run.iso.1');
    assert.equal(row2.config.headers[ERP_SESSION_ID_HEADER], 'ses.iso.2');
    assert.equal(row2.config.headers[ERP_TASK_ID_HEADER], 'run.iso.2');

    // 清理 run1 不影响 run2。
    assert.equal(removeTaskPatch(run1.path), true);
    assert.equal(existsSync(run1.path), false);
    assert.equal(existsSync(run2.path), true);
    assert.equal(removeTaskPatch(run2.path), true);
  });
});

test('W4B-F7：缺失上下文 fail-closed 移除 ERP 行（双注册时同时移除 QMS 与 ERP 行，保留基础插件）', async () => {
  await withTempDir((dir) => {
    const erpMcp = resolveErpMcpRegistration({
      ERP_MCP_ENABLED: 'true',
      CONTROL_PLANE: 'http://127.0.0.1:3000',
      ERP_MCP_TOKEN: ERP_TOKEN,
      DEPLOYMENT_ENV: 'development',
    });
    const qmsMcp = resolveQmsMcpRegistration({
      QMS_MCP_ENABLED: 'true',
      CONTROL_PLANE: 'http://127.0.0.1:3000',
      QMS_MCP_TOKEN: QMS_TOKEN,
      DEPLOYMENT_ENV: 'development',
    });
    const base = runtimePatch(
      { patch: [{ id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: {} }] },
      BUNDLE_ROOT,
      { erpMcp, qmsMcp },
    );
    writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify(base));

    const failClosed = writeMcpTaskPatch({
      artifactDir: dir,
      taskKey: 'run.missing.1',
      qms: { registered: true, sessionId: '', taskId: 'run.missing.1' },
      erp: { registered: true, sessionId: '', taskId: 'run.missing.1' },
    });
    assert.ok(failClosed);
    assert.equal(failClosed.qmsMode, 'fail-closed');
    assert.equal(failClosed.erpMode, 'fail-closed');
    const saved = JSON.parse(readFileSync(failClosed.path, 'utf8'));
    const ids = saved[0].insert.map((row) => row.id);
    assert.equal(ids.includes(ERP_CLIENT_ROW_ID), false);
    assert.equal(ids.includes(ERP_SCOPE_ROW_ID), false);
    assert.equal(ids.includes(QMS_CLIENT_ROW_ID), false);
    assert.equal(ids.includes(QMS_SCOPE_ROW_ID), false);
    assert.equal(ids.includes('sdk-preset-binding'), true);
    assert.equal(removeTaskPatch(failClosed.path), true);
  });
});

/* ==================== 离线真实 DSH 路径验证（无 DSH CLI 时显式 skip） ==================== */

// PR #200 QA Obs 4：本文件最后 1 个真实 DSH 路径用例显式要求设置 W4B_F7_REAL_DSH_E2E=1 且本地具备兼容 DSH_CLI，
// 在默认离线单测与无头 CI 中显式 skip（与 DAG Runner 0 DSH 执行无关）。
const findCompatibleDshCli = () => {
  if (process.env.W4B_F7_REAL_DSH_E2E !== '1') {
    return { cli: null, reason: 'SKIP(real-DSH opt-in prerequisite): set W4B_F7_REAL_DSH_E2E=1 with a 0.2.2-rc.1 DSH_CLI to run real-DSH binary e2e (1 case in erp-mcp-task-context.test.mjs)' };
  }
  const candidates = [
    process.env.DSH_CLI,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate)) ?? null;
  if (!found) return { cli: null, reason: 'SKIP(real-DSH prerequisite): DSH CLI binary not found (set DSH_CLI to run real-DSH 0.2.2 verification)' };
  return { cli: found, reason: false };
};

const DSH_DETECTED = findCompatibleDshCli();
const DSH_CLI = DSH_DETECTED.cli;
const skipDsh = DSH_DETECTED.reason;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startHeaderCapturingErpServer({ token, toolNames }) {
  const requests = [];
  const toolCalls = [];
  const tools = toolNames.map((name) => ({
    name,
    description: `mock ${name}`,
    inputSchema: { type: 'object', properties: { workOrderNo: { type: 'string' } }, additionalProperties: false },
    annotations: { readOnlyHint: !name.startsWith('erp.update') },
  }));
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    const record = {
      method: req.method,
      authorization: req.headers.authorization ?? null,
      sessionId: req.headers[ERP_SESSION_ID_HEADER] ?? null,
      taskId: req.headers[ERP_TASK_ID_HEADER] ?? null,
      body,
    };
    requests.push(record);
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' }).end();
      return;
    }
    if (token && req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    const frame = JSON.parse(body);
    const messages = Array.isArray(frame) ? frame : [frame];
    const replies = [];
    for (const msg of messages) {
      if (msg.id === undefined) continue;
      if (msg.method === 'initialize') {
        replies.push({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'mock-w4b-f7-erp', version: '0.0.0' },
          },
        });
      } else if (msg.method === 'tools/list') {
        replies.push({ jsonrpc: '2.0', id: msg.id, result: { tools } });
      } else if (msg.method === 'tools/call') {
        toolCalls.push({
          name: msg.params?.name,
          args: msg.params?.arguments ?? {},
          sessionId: record.sessionId,
          taskId: record.taskId,
          authorization: record.authorization,
        });
        const payload = { adapterMode: 'mock', fixture: 'kitted', workOrder: { workOrderNo: 'WO-MOCK-KITTED-001', status: '2' } };
        replies.push({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload, isError: false },
        });
      } else {
        replies.push({ jsonrpc: '2.0', id: msg.id, result: {} });
      }
    }
    if (replies.length === 0) {
      res.writeHead(202).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(replies.length === 1 ? replies[0] : replies));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}/api/v1/integrations/erp/mcp`,
    requests,
    toolCalls,
    close: () => new Promise((resolve) => {
      try { server.closeAllConnections?.(); } catch { /* ignore */ }
      server.close(() => resolve());
    }),
  };
}

function startDshWithArgs(args, extraEnv) {
  const child = spawn(dshCommand(DSH_CLI), args, dshSpawnOptions(DSH_CLI, process.platform, extraEnv));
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
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) entry.reject(msg.error);
      else entry.resolve(msg.result);
    } else if (msg.method === 'session.event') {
      events.push(msg.params);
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
    try { child.stdin.end(); } catch { /* ignore */ }
    try { killProcessTree(child.pid); } catch { /* ignore */ }
    if (child.exitCode === null) {
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(5000)]);
    }
    readline.close();
  };
  return { child, events, policyEvents, request, close, stderr: () => stderr };
}

const dshPresetRows = (presetId) => [
  { id: 'agent-preset-registry', name: '@deepseek-ai/dsh-agent-preset-registry', config: { default: presetId } },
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
        config: { presetId, toolAllow: [], toolDeny: [], guardWrites: true, mcpGateway: { enforce: false } },
      }],
    },
  },
  { id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: { presetId } },
];

const mockLlmRow = (baseURL) => ({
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

test('W4B-F7 离线子进程闭环：模拟 DSH Loader 消费 0600 任务级 patch 与子进程 env，发送双头并在缺上下文时 fail-closed', async () => {
  await withTempDir(async (workDir) => {
    const mcp = await startHeaderCapturingErpServer({ token: ERP_TOKEN, toolNames: ERP_MCP_TOOL_NAMES });
    let patchOk = null;
    let patchMissing = null;
    try {
      const erpMcp = resolveErpMcpRegistration({
        ERP_MCP_ENABLED: 'true',
        ERP_MCP_URL: mcp.url,
        ERP_MCP_TOKEN: ERP_TOKEN,
        DEPLOYMENT_ENV: 'development',
      });
      const baseDoc = runtimePatch(
        { patch: [{ id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: {} }] },
        BUNDLE_ROOT,
        { erpMcp },
      );
      writeFileSync(join(workDir, 'cordis.patch.yml'), JSON.stringify(baseDoc));

      // 子进程脚本：模拟 DSH Loader 读取 --patch 文件、仅对 __jsExpr 求值 env，并发起 tools/call。
      const runnerScript = join(workDir, 'dsh-loader-sim.mjs');
      writeFileSync(runnerScript, `
        import { readFileSync } from 'node:fs';
        const idx = process.argv.indexOf('--patch');
        const patchPath = idx >= 0 ? process.argv[idx + 1].replace(/^"|"$/g, '') : '';
        const doc = JSON.parse(readFileSync(patchPath, 'utf8'));
        const rows = doc[0]?.insert ?? [];
        const erpRow = rows.find((r) => r.id === '${ERP_CLIENT_ROW_ID}');
        if (!erpRow) {
          process.stdout.write(JSON.stringify({ erpRegistered: false, called: false }));
          process.exit(0);
        }
        const headers = { 'content-type': 'application/json' };
        for (const [k, v] of Object.entries(erpRow.config.headers ?? {})) {
          if (v && typeof v === 'object' && typeof v.__jsExpr === 'string') {
            headers[k] = new Function('process', 'return ' + v.__jsExpr)(process);
          } else {
            headers[k] = String(v ?? '');
          }
        }
        const res = await fetch(erpRow.config.url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'erp.query_work_order', arguments: { workOrderNo: 'WO-MOCK-KITTED-001' } },
          }),
        });
        const body = await res.json();
        process.stdout.write(JSON.stringify({ erpRegistered: true, called: true, status: res.status, isError: body?.result?.isError }));
      `);

      // 1) 上下文完整：任务级 patch 落盘 0600，argv 与 patch 均不含 token，子进程发出 Authorization + 双头。
      patchOk = writeMcpTaskPatch({
        artifactDir: workDir,
        taskKey: 'run.sim.ok',
        cli: 'dsh',
        erp: { registered: true, sessionId: 'ses.sim.ok', taskId: 'run.sim.ok' },
      });
      assert.ok(patchOk);
      assert.equal(patchOk.erpMode, 'literal');
      assert.equal(patchOk.args.join(' ').includes(ERP_TOKEN), false, 'argv must never contain token');
      assert.equal(readFileSync(patchOk.path, 'utf8').includes(ERP_TOKEN), false, 'patch file must never contain token');

      const okRun = await execFileAsync(process.execPath, [runnerScript, ...patchOk.args], {
        env: { ...process.env, ERP_MCP_TOKEN: ERP_TOKEN },
        encoding: 'utf8',
      });
      const okOut = JSON.parse(okRun.stdout);
      assert.deepEqual(okOut, { erpRegistered: true, called: true, status: 200, isError: false });
      assert.equal(mcp.toolCalls.length, 1);
      assert.equal(mcp.toolCalls[0].authorization, `Bearer ${ERP_TOKEN}`);
      assert.equal(mcp.toolCalls[0].sessionId, 'ses.sim.ok');
      assert.equal(mcp.toolCalls[0].taskId, 'run.sim.ok');

      // 2) 缺上下文：fail-closed patch 移除 ERP 注册行 → 子进程未注册 ERP 工具、零 HTTP 请求。
      const reqCountBefore = mcp.requests.length;
      patchMissing = writeMcpTaskPatch({
        artifactDir: workDir,
        taskKey: 'run.sim.missing',
        cli: 'dsh',
        erp: { registered: true, sessionId: '', taskId: 'run.sim.missing' },
      });
      assert.ok(patchMissing);
      assert.equal(patchMissing.erpMode, 'fail-closed');

      const missRun = await execFileAsync(process.execPath, [runnerScript, ...patchMissing.args], {
        env: { ...process.env, ERP_MCP_TOKEN: ERP_TOKEN },
        encoding: 'utf8',
      });
      assert.deepEqual(JSON.parse(missRun.stdout), { erpRegistered: false, called: false });
      assert.equal(mcp.requests.length, reqCountBefore);
    } finally {
      removeTaskPatch(patchOk?.path);
      removeTaskPatch(patchMissing?.path);
      await mcp.close();
    }
  });
});

test('W4B-F7 真实 DSH 路径：任务级 patch 注入 x-eaagp-session-id/x-eaagp-task-id，缺上下文 fail-closed 移除 ERP 工具', { skip: skipDsh, timeout: 180000 }, async () => {
  await withTempDir(async (workDir) => {
    const mcp = await startHeaderCapturingErpServer({ token: ERP_TOKEN, toolNames: ERP_MCP_TOOL_NAMES });
    const llm = await startMockOpenAiServer({ toolName: PUBLIC_TOOL, toolArguments: { workOrderNo: 'WO-MOCK-KITTED-001' } });
    let dshOk = null;
    let dshMissing = null;
    let taskPatchOk = null;
    let taskPatchMissing = null;
    try {
      const erpMcp = resolveErpMcpRegistration({
        ERP_MCP_ENABLED: 'true',
        ERP_MCP_URL: mcp.url,
        ERP_MCP_TOKEN: ERP_TOKEN,
        DEPLOYMENT_ENV: 'development',
      });
      const baseDoc = runtimePatch(
        { patch: [mockLlmRow(llm.url), ...dshPresetRows('w4b-f7-erp-dsh')] },
        BUNDLE_ROOT,
        { erpMcp },
      );
      writeFileSync(join(workDir, 'cordis.patch.yml'), JSON.stringify(baseDoc, null, 2));

      // 1) 上下文完整：任务级 patch 注入字面 sessionId + taskId，真实 DSH 调用 ERP MCP 带齐双头 + Bearer。
      taskPatchOk = writeMcpTaskPatch({
        artifactDir: workDir,
        taskKey: 'run.w4b.dsh.ok',
        cli: DSH_CLI,
        erp: { registered: true, sessionId: 'ses.w4b.dsh.ok', taskId: 'run.w4b.dsh.ok' },
      });
      assert.ok(taskPatchOk);
      assert.equal(taskPatchOk.erpMode, 'literal');
      assert.equal(readFileSync(taskPatchOk.path, 'utf8').includes(ERP_TOKEN), false);

      dshOk = startDshWithArgs(taskPatchOk.args, {
        ERP_MCP_TOKEN: ERP_TOKEN,
        MOCK_LLM_API_KEY: LLM_KEY,
        DSH_TELEMETRY_MODE: 'DISABLED',
      });
      await dshOk.request('initialize', { cwd: workDir, provider: 'mock', model: 'mock-model' });
      const dshSession = 'run.w4b.dsh.ok';
      await dshOk.request('session/working-directory/get', { sessionId: dshSession });
      const actDeadline = Date.now() + 20000;
      while (Date.now() < actDeadline
        && !dshOk.policyEvents.some((e) => e.event?.type === 'plugin:mfg/permission-pep/activated')) {
        await sleep(100);
      }
      await dshOk.request('session/prompt', {
        sessionId: dshSession,
        contentBlocks: [{ type: 'text', text: '查询工单 WO-MOCK-KITTED-001，调用 ERP 工具。' }],
      }, 30000);
      const turnDeadline = Date.now() + 60000;
      while (Date.now() < turnDeadline && !dshOk.events.some((e) => e.event?.type === 'turn/end')) {
        await sleep(100);
      }
      assert.equal(mcp.toolCalls.length, 1, `expected 1 ERP tool call, got ${JSON.stringify(mcp.toolCalls)}`);
      assert.equal(mcp.toolCalls[0].name, 'erp.query_work_order');
      assert.equal(mcp.toolCalls[0].authorization, `Bearer ${ERP_TOKEN}`);
      assert.equal(mcp.toolCalls[0].sessionId, 'ses.w4b.dsh.ok');
      assert.equal(mcp.toolCalls[0].taskId, 'run.w4b.dsh.ok');
      await dshOk.close();
      dshOk = null;

      // 2) 缺上下文：fail-closed patch 移除 ERP 行 → 真实 DSH 看不到任何 mcp__erp__* 工具，零请求发往 ERP MCP。
      const requestsBeforeMissing = mcp.requests.length;
      taskPatchMissing = writeMcpTaskPatch({
        artifactDir: workDir,
        taskKey: 'run.w4b.dsh.missing',
        cli: DSH_CLI,
        erp: { registered: true, sessionId: '', taskId: 'run.w4b.dsh.missing' },
      });
      assert.ok(taskPatchMissing);
      assert.equal(taskPatchMissing.erpMode, 'fail-closed');

      dshMissing = startDshWithArgs(taskPatchMissing.args, {
        ERP_MCP_TOKEN: ERP_TOKEN,
        MOCK_LLM_API_KEY: LLM_KEY,
        DSH_TELEMETRY_MODE: 'DISABLED',
      });
      await dshMissing.request('initialize', { cwd: workDir, provider: 'mock', model: 'mock-model' });
      await dshMissing.request('session/working-directory/get', { sessionId: 'run.w4b.dsh.missing' });
      const missDeadline = Date.now() + 20000;
      while (Date.now() < missDeadline
        && !dshMissing.policyEvents.some((e) => e.event?.type === 'plugin:mfg/permission-pep/activated')) {
        await sleep(100);
      }
      const pepMiss = dshMissing.policyEvents.find((e) => e.event?.type === 'plugin:mfg/permission-pep/activated');
      assert.ok(pepMiss, 'permission-pep activation must be emitted');
      const visibleErp = (pepMiss.event.data.visibleTools ?? []).filter((name) => name.startsWith('mcp__erp__'));
      assert.deepEqual(visibleErp, [], 'missing context must remove all ERP tools from DSH (fail-closed)');
      assert.equal(mcp.requests.length, requestsBeforeMissing, 'fail-closed DSH must send zero requests to ERP MCP');
    } finally {
      if (dshOk) await dshOk.close();
      if (dshMissing) await dshMissing.close();
      removeTaskPatch(taskPatchOk?.path);
      removeTaskPatch(taskPatchMissing?.path);
      await mcp.close();
      await llm.close();
    }
  });
});
