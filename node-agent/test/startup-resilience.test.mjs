// task-51：节点启动期异常不得退出（真机证据：ENROLLMENT_TOKEN 无效值 + DSH 启动失败 → exit code=0）。
//
// 断言矩阵：
//   1. 纯函数：NODE_AGENT_DEBUG 默认关闭；诊断白名单不含令牌/证书内容；
//   2. 终止链：shutdown 应答永不返回时不得无界等待（真机 exit 0 的直接触发点）；
//   3. 全局兜底：uncaughtException / unhandledRejection 记录脱敏日志并保持进程存活；
//   4. 集成（真实子进程 + mock 控制面）：DSH 启动即退出 / spawn ENOENT → 进程不退出、
//      进入 drift 降级、周期收敛重试、日志含 command/cwd/exit code/stderr 摘要；
//   5. 集成：故障持续 30s 后进程仍存活且心跳继续（不会因 await 不落地而 exit 0）；
//   6. 集成：NODE_AGENT_DEBUG=1 才输出 spawn 诊断，默认无噪声，且不泄露令牌。
//
// 说明：真机节点复测需 Human 窗口，本文件用本地 stub 控制面 + fake DSH 启动器模拟；真机标 NOT RUN。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import {
  artifactPayload,
  debugSafeEnv,
  digestOf,
  installProcessGuards,
  nodeAgentDebugEnabled,
  startProcessKeepalive,
  stopProcessKeepalive,
  terminateClient,
} from '../node-agent.mjs';

const AGENT_PATH = fileURLToPath(new URL('../node-agent.mjs', import.meta.url));
const AGENT_DIR = dirname(AGENT_PATH);
const NODE_ID = 'node-task51-1';
const INSTANCE_ID = 'inst-task51-1';
const RELEASE_ID = 'rel-task51';
const ARTIFACT_ID = 'art-task51';
const ASSIGNMENT_ID = 'asg-task51';
const PRESET_ID = 'preset-task51';

const sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));

// 子进程只继承启动 Node/cmd 所需的系统变量。全量 CI 会把 DSH_TERMINATION_GRACE_MS、
// RUNTIME_IDENTITY_ENABLED、ERP/QMS 端点等带进 process.env；克隆整份环境会把收敛重试
// 拖过本文件原来的 5s/10s 窗口（hosted runner 上即偶发失败）。
const CHILD_ENV_ALLOW = [
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'ComSpec', 'COMSPEC',
  'windir', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE',
  'HOMEDRIVE', 'HOMEPATH', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'ProgramData', 'PROGRAMDATA', 'APPDATA', 'LOCALAPPDATA',
];

function sanitizedEnv(overrides = {}) {
  const env = {};
  for (const key of CHILD_ENV_ALLOW) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  Object.assign(env, overrides);
  return env;
}

// ==================== 纯函数 / 终止链 / 全局兜底（进程内） ====================
test('task-51：NODE_AGENT_DEBUG 默认关闭，诊断白名单不含令牌/证书内容', () => {
  assert.equal(nodeAgentDebugEnabled({}), false);
  assert.equal(nodeAgentDebugEnabled({ NODE_AGENT_DEBUG: '0' }), false);
  assert.equal(nodeAgentDebugEnabled({ NODE_AGENT_DEBUG: '1' }), true);
  const env = {
    ENROLLMENT_TOKEN: 'TOPSECRET-ENROLLMENT-token51',
    DSH_MCP_GATEWAY_TOKEN: 'TOPSECRET-GATEWAY-token51',
    MTLS_CLIENT_CERT_FILE: 'C:/secrets/client-cert.pem',
    MTLS_CLIENT_KEY_FILE: 'C:/secrets/client-key.pem',
    MTLS_CA_FILE: 'C:/secrets/ca.pem',
    DSH_TELEMETRY_MODE: 'DISABLED',
    DSH_STOP_FLAG_DIR: 'C:/artifacts/stopflags',
    MFG_ARTIFACT_SKILLS_DIR: 'C:/artifacts/sessions',
  };
  const safe = debugSafeEnv(env);
  assert.deepEqual(
    Object.keys(safe).sort(),
    ['DSH_MCP_GATEWAY_TOKEN', 'DSH_STOP_FLAG_DIR', 'DSH_TELEMETRY_MODE', 'MFG_ARTIFACT_SKILLS_DIR', 'MFG_ONTOLOGY_DIR'],
  );
  assert.equal(safe.DSH_MCP_GATEWAY_TOKEN, '<configured>', 'gateway token 只报告已配置，不输出明文');
  const serialized = JSON.stringify(safe);
  assert.doesNotMatch(serialized, /TOPSECRET-ENROLLMENT-token51|TOPSECRET-GATEWAY-token51|client-key|client-cert|ca\.pem|C:\/secrets/i);
  assert.match(serialized, /DISABLED/);
});

test('task-51：shutdown 应答永不返回时终止链必须有界，并按宽限升级 SP3', async () => {
  let killed = 0;
  const started = Date.now();
  const exited = await terminateClient({
    requestShutdown: () => new Promise(() => {}),
    waitExited: async () => false,
    kill: () => { killed += 1; },
    graceMs: 120,
    ackTimeoutMs: 60,
    label: 'test.ack.hang',
  });
  const elapsed = Date.now() - started;
  assert.equal(exited, false);
  assert.equal(killed, 1, '宽限内未退必须升级 SP3 强杀');
  // 应答最多等待 ackTimeoutMs；waitExited 由调用方实现（真实实现负责宽限计时）。
  assert.ok(elapsed >= 50 && elapsed < 3000, `终止链必须在有限时间内返回，实际 ${elapsed}ms`);
});

test('task-51：shutdown 应答抛错或正常返回都不改变终止链结果', async () => {
  let killed = 0;
  const exited = await terminateClient({
    requestShutdown: async () => { throw new Error('pipe closed'); },
    waitExited: async () => true,
    kill: () => { killed += 1; },
    graceMs: 30,
    label: 'test.ack.reject',
  });
  assert.equal(exited, true);
  assert.equal(killed, 0);
});

test('task-51：保底定时器可重复调用但只注册一次，并能被停止', () => {
  assert.equal(startProcessKeepalive(), true);
  assert.equal(startProcessKeepalive(), false, '重复调用不得重复注册');
  assert.equal(stopProcessKeepalive(), true);
  assert.equal(stopProcessKeepalive(), false);
});

test('task-51：uncaughtException / unhandledRejection 兜底日志脱敏且进程保持存活', async () => {
  // 用独立子进程验证：真实未捕获异常/未处理拒绝不会杀死进程，令牌被脱敏。
  const base = process.env.ProgramData || tmpdir();
  const dir = mkdtempSync(join(base, 'task51-guards-'));
  const fixture = join(dir, 'guards-fixture.mjs');
  const token = 'TOPSECRET-TOKEN-task51-guard';
  writeFileSync(fixture, [
    `import { installProcessGuards } from ${JSON.stringify(pathToFileURL(AGENT_PATH).href)};`,
    'installProcessGuards();',
    `setTimeout(() => { throw new Error('boom token ${token}'); }, 30);`,
    `Promise.reject(new Error('rejected token ${token}'));`,
    "setTimeout(() => { console.log('GUARDS_STILL_ALIVE'); process.exit(0); }, 900);",
    '',
  ].join('\n'));
  const env = sanitizedEnv({
    DEPLOYMENT_ENV: 'test',
    ENROLLMENT_TOKEN: token,
    ARTIFACT_ROOT: join(dir, 'artifacts'),
  });
  const child = spawn(process.execPath, [fixture], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const code = await new Promise((resolveExit) => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolveExit('timeout'); }, 15000);
    child.once('exit', (exitCode) => { clearTimeout(timer); resolveExit(exitCode); });
  });
  try {
    assert.equal(code, 0, `兜底处理器必须保持进程存活并允许正常退出，实际 exit=${code}\n${stderr}`);
    assert.match(stdout, /GUARDS_STILL_ALIVE/, '未被异常打断，后续定时器仍执行');
    assert.match(stderr, /未捕获异常（uncaughtException）/);
    assert.match(stderr, /未处理的 Promise 拒绝（unhandledRejection）/);
    assert.match(stderr, /保持进程存活/);
    assert.doesNotMatch(stderr, new RegExp(token), '日志不得输出令牌明文');
    assert.match(stderr, /\[REDACTED_CONTEXT\]/, '令牌应被替换为脱敏占位');
  } finally {
    try { child.kill('SIGKILL'); } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

// ==================== 集成辅助 ====================
function buildArtifact() {
  const full = {
    compiler_version: '0.0.0-task51',
    runtime_version: '0.0.0-task51',
    dependency_manifest: { patch: [{ name: '@deepseek-ai/dsh-agent-preset-registry', config: { default: PRESET_ID } }] },
    profile_bundle_refs: [],
  };
  full.content_digest = digestOf(artifactPayload(full));
  return full;
}

function json(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function startControlPlane() {
  const artifact = buildArtifact();
  const release = { id: RELEASE_ID, artifact_id: ARTIFACT_ID, content_digest: artifact.content_digest, status: 'ACTIVE' };
  const assignment = {
    id: ASSIGNMENT_ID,
    state: 'ready',
    accept_new_tasks: true,
    observed_accept_new_tasks: true,
    desired_release_id: RELEASE_ID,
    desired_artifact_id: ARTIFACT_ID,
    desired_content_digest: release.content_digest,
  };
  const node = { id: NODE_ID, enrollment_status: 'enrolled', certificate_fingerprint: 'sha256:TASK51' };
  const requests = [];
  const runtimeHeartbeats = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://control.local');
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = null;
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch {}
      requests.push({ method: req.method, path: url.pathname, search: url.search, body });
      if (req.method === 'GET' && url.pathname === '/api/v1/nodes') return json(res, 200, { items: [node] });
      if (req.method === 'POST' && url.pathname === '/api/v1/nodes') return json(res, 401, { error: { code: 'TOKEN_EXPIRED' } });
      if (req.method === 'POST' && url.pathname === '/api/v1/runtime-instances') return json(res, 200, { id: INSTANCE_ID });
      if (req.method === 'POST' && url.pathname === `/api/v1/nodes/${NODE_ID}/heartbeat`) return json(res, 200, { id: NODE_ID });
      if (req.method === 'POST' && url.pathname === `/api/v1/runtime-instances/${INSTANCE_ID}/heartbeat`) {
        runtimeHeartbeats.push(body);
        return json(res, 200, { id: INSTANCE_ID });
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/runtime-assignments') return json(res, 200, { items: [assignment] });
      if (req.method === 'POST' && url.pathname === `/api/v1/runtime-assignments/${ASSIGNMENT_ID}/heartbeat`) return json(res, 200, { id: ASSIGNMENT_ID });
      if (req.method === 'GET' && url.pathname === '/api/v1/runtime-instances') return json(res, 200, { items: [] });
      if (req.method === 'GET' && url.pathname === '/api/v1/task-runs') return json(res, 200, { items: [] });
      if (req.method === 'GET' && url.pathname === `/api/v1/package-releases/${RELEASE_ID}`) return json(res, 200, release);
      if (req.method === 'GET' && url.pathname === `/api/v1/build-artifacts/${ARTIFACT_ID}`) return json(res, 200, artifact);
      return json(res, 404, { error: { code: 'NOT_FOUND', message: `${req.method} ${url.pathname}` } });
    });
  });
  server.on('clientError', (_error, socket) => { try { socket.destroy(); } catch {} });
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  return { server, port: server.address().port, requests, runtimeHeartbeats, release, artifact };
}

const countRequests = (control, predicate) => control.requests.filter(predicate).length;
const artifactDownloads = (control) => countRequests(control, (entry) => entry.method === 'GET' && entry.path === `/api/v1/build-artifacts/${ARTIFACT_ID}`);
const driftHeartbeats = (control) => control.runtimeHeartbeats.filter((body) => body?.status === 'drift');

const shellQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

/** 不可用的 DSH 启动器：文件存在，但进程把说明写到 stderr 后以 code 3 退出。
 *  用 writeSync 在 exit 之前把字节送进管道，避免 shell echo 与子进程 exit 抢在父进程读到 stderr 之前。
 *  spawnError：路径不存在，复刻 spawn ENOENT。 */
function createBadLauncher(dir, { spawnError = false } = {}) {
  const isWin = process.platform === 'win32';
  if (spawnError) return join(dir, isWin ? 'missing-dsh-command.exe' : 'missing-dsh-command');
  const program = join(dir, 'bad-dsh-exit.cjs');
  writeFileSync(program, [
    "const fs = require('node:fs');",
    "fs.writeSync(2, 'bad dsh launcher: internal runtime path missing\\n');",
    'process.exit(3);',
    '',
  ].join('\n'));
  const launcher = join(dir, isWin ? 'bad-dsh.cmd' : 'bad-dsh.sh');
  if (isWin) {
    writeFileSync(launcher, `@echo off\r\n"${process.execPath}" "${program}"\r\n`);
  } else {
    writeFileSync(launcher, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(program)}\n`);
    chmodSync(launcher, 0o755);
  }
  return launcher;
}

function spawnAgent(port, dshCli, overrides = {}) {
  const base = process.env.ProgramData || tmpdir();
  const root = mkdtempSync(join(base, 'task51-agent-'));
  const artifactRoot = join(root, 'artifacts');
  const env = sanitizedEnv({
    CONTROL_PLANE: `http://127.0.0.1:${port}`,
    NODE_ID,
    INSTANCE_ID,
    DEPLOYMENT_ENV: 'test',
    ARTIFACT_ROOT: artifactRoot,
    // 复刻真机：节点已 enrolled，ENROLLMENT_TOKEN 是无关的无效值。
    ENROLLMENT_TOKEN: 'enr.invalid-task51',
    HEARTBEAT_MS: '150',
    RECONCILE_MS: '400',
    POLL_MS: '60000',
    REQUIRE_RELEASE_SIGNATURE: 'false',
    DSH_CLI: dshCli,
    ATTEST_RENEW_MS: '600000',
    LEASE_RENEW_CHECK_MS: '600000',
    ENROLLMENT_RETRY_MS: '60000',
    ENROLLMENT_RETRY_MAX_MS: '60000',
    // 默认 10s 宽限会占满原来的重试等待；本文件测的是「已退出之后的周期重试」，宽限显式收短。
    DSH_TERMINATION_GRACE_MS: '400',
    ...overrides,
  });
  const child = spawn(process.execPath, [AGENT_PATH], {
    cwd: AGENT_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const output = { stdout: '', stderr: '' };
  child.stdout.on('data', (chunk) => { output.stdout += chunk; });
  child.stderr.on('data', (chunk) => { output.stderr += chunk; });
  return { child, output, artifactRoot, root };
}

async function waitFor(predicate, { timeoutMs = 15000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return Boolean(predicate());
}

async function stopAgent(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  // SIGTERM 会走进产品的优雅退出（最长约宽限+2s）。这些用例断言的是故障期间不退出，
  // 清理若先发 SIGTERM，finally 会占满测试超时，hosted CI 上表现为偶发超时。
  await new Promise((resolveExit) => {
    const timer = setTimeout(resolveExit, 3000);
    child.once('exit', () => { clearTimeout(timer); resolveExit(); });
    try { child.kill('SIGKILL'); } catch { clearTimeout(timer); resolveExit(); }
  });
}

async function closeControl(control) {
  const server = control?.server;
  if (!server) return;
  await new Promise((resolveClose) => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolveClose(); } };
    const timer = setTimeout(finish, 1000);
    try { server.closeAllConnections?.(); } catch {}
    try {
      server.close(() => { clearTimeout(timer); finish(); });
    } catch {
      clearTimeout(timer);
      finish();
    }
  });
}

async function removeDir(dir) {
  if (!dir) return;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 4) throw error;
      await sleep(40);
    }
  }
}

function openFixture(options = {}) {
  const launcherDir = mkdtempSync(join(process.env.ProgramData || tmpdir(), 'task51-launcher-'));
  const launcher = createBadLauncher(launcherDir, options.launcher);
  return { launcherDir, launcher };
}

const detailed = (agent) => `\n--- stdout ---\n${agent.output.stdout}\n--- stderr ---\n${agent.output.stderr}`;

// 同一条用例里的条件共用一个截止时间，而不是 15s+5s+10s+5s 叠在 30s 测试超时上。
// 谓词不变；慢的只是轮询还能等到，快路径仍然马上返回。
function budget(ms) {
  const deadline = Date.now() + ms;
  return () => Math.max(0, deadline - Date.now());
}

// ==================== 集成：DSH 启动即退出 → 降级 + 重试 + 不退出 ====================
test('task-51：DSH 启动即退出 → 进程不退出、收敛降级并周期重试、日志含可解释原因', { timeout: 45000 }, async () => {
  const control = await startControlPlane();
  const fixture = openFixture();
  const agent = spawnAgent(control.port, fixture.launcher);
  const left = budget(25000);
  try {
    // 启动即退出的日志在子进程 exit 上写出；stderr 摘要偶发晚于第一行。
    // 等到摘要和 code=3 都出现再断言，不把「第一行已经打印」当成摘要已经齐。
    const logged = await waitFor(() => {
      const text = agent.output.stderr;
      return /DSH 子进程启动即退出/.test(text)
        && /command=.*bad-dsh\.(cmd|sh)/.test(text)
        && /cwd=/.test(text)
        && /code=3/.test(text)
        && /stderr 摘要:.*internal runtime path missing/.test(text)
        && /进程保持存活并等待收敛重试/.test(text);
    }, { timeoutMs: left(), intervalMs: 25 });
    assert.ok(logged, `DSH 启动即退出必须显式记录${detailed(agent)}`);
    assert.match(agent.output.stderr, /command=.*bad-dsh\.(cmd|sh)/);
    assert.match(agent.output.stderr, /cwd=/);
    assert.match(agent.output.stderr, /code=3/, '必须记录子进程 exit code');
    assert.match(agent.output.stderr, /stderr 摘要:.*internal runtime path missing/, '必须记录脱敏后的 stderr 摘要');
    assert.match(agent.output.stderr, /进程保持存活并等待收敛重试/);

    assert.equal(agent.child.exitCode, null, `DSH 启动失败不得退出进程${detailed(agent)}`);
    // 两行是连续的 console.error，但管道可能先只送到「收敛失败」。
    // 等到降级句也在缓冲区里再断言，避免把半行当成失败。
    const degraded = await waitFor(() => /收敛失败/.test(agent.output.stderr)
      && /保持降级（不接新任务、不退出进程）/.test(agent.output.stderr), { timeoutMs: left(), intervalMs: 25 });
    assert.ok(degraded, `收敛失败必须显式记录${detailed(agent)}`);
    assert.match(agent.output.stderr, /保持降级（不接新任务、不退出进程）/, `必须显式降级${detailed(agent)}`);

    // 周期收敛重试：同一 Artifact 被再次下载/尝试激活，而不是进程退出后由 supervisor 重启。
    const retried = await waitFor(() => artifactDownloads(control) >= 2, { timeoutMs: left(), intervalMs: 25 });
    assert.ok(retried, `应按收敛周期重试激活（downloads=${artifactDownloads(control)}）${detailed(agent)}`);

    const drifted = await waitFor(() => driftHeartbeats(control).length >= 1, { timeoutMs: left(), intervalMs: 25 });
    assert.ok(drifted, `降级必须上报 observed.status=drift${detailed(agent)}`);
    assert.equal(driftHeartbeats(control).at(-1).acceptNewTasks, false, '降级期间不得接新任务');
    assert.equal(agent.child.exitCode, null, `重试期间进程必须存活${detailed(agent)}`);
    assert.doesNotMatch(agent.output.stderr, /\[node-agent\]\[debug\]/, '默认不得输出诊断噪声');
  } finally {
    await stopAgent(agent.child);
    await closeControl(control);
    await removeDir(agent.root);
    await removeDir(fixture.launcherDir);
  }
});

test('task-51：DSH_CLI 指向不存在的路径（spawn ENOENT）→ 进程不退出且日志定位到 spawn 失败', { timeout: 45000 }, async () => {
  const control = await startControlPlane();
  const fixture = openFixture({ launcher: { spawnError: true } });
  const agent = spawnAgent(control.port, fixture.launcher);
  const left = budget(25000);
  try {
    const logged = await waitFor(() => /DSH 子进程启动失败/.test(agent.output.stderr)
      && /code=ENOENT/.test(agent.output.stderr)
      && /进程保持存活并等待收敛重试/.test(agent.output.stderr), { timeoutMs: left(), intervalMs: 25 });
    assert.ok(logged, `spawn 失败必须显式记录${detailed(agent)}`);
    assert.match(agent.output.stderr, /command=.*missing-dsh-command/);
    assert.match(agent.output.stderr, /code=ENOENT/);
    assert.match(agent.output.stderr, /进程保持存活并等待收敛重试/);
    assert.equal(agent.child.exitCode, null, `spawn 失败不得退出进程${detailed(agent)}`);

    const retried = await waitFor(() => artifactDownloads(control) >= 2, { timeoutMs: left(), intervalMs: 25 });
    assert.ok(retried, `spawn 失败后应收敛重试（downloads=${artifactDownloads(control)}）${detailed(agent)}`);
    assert.equal(agent.child.exitCode, null, `重试期间进程必须存活${detailed(agent)}`);
  } finally {
    await stopAgent(agent.child);
    await closeControl(control);
    await removeDir(fixture.launcherDir);
    await removeDir(agent.root);
  }
});

// ==================== 集成：故障持续 30s 仍存活 ====================
test('task-51：启动期故障持续 30s → 进程仍存活且心跳继续（不复现 exit 0）', { timeout: 75000 }, async () => {
  const control = await startControlPlane();
  const fixture = openFixture();
  // 拉长收敛周期：30s 内多次重试但不刷屏。
  const agent = spawnAgent(control.port, fixture.launcher, { RECONCILE_MS: '2000', HEARTBEAT_MS: '300' });
  try {
    const firstFailure = await waitFor(() => /DSH 子进程启动即退出/.test(agent.output.stderr), { timeoutMs: 20000, intervalMs: 25 });
    assert.ok(firstFailure, `应先生成可解释的启动失败日志${detailed(agent)}`);
    const heartbeatsAtStart = control.runtimeHeartbeats.length;
    const downloadsAtStart = artifactDownloads(control);

    const watchStarted = Date.now();
    const died = await waitFor(
      () => agent.child.exitCode !== null || agent.child.signalCode !== null,
      { timeoutMs: 30000, intervalMs: 50 },
    );
    const elapsed = Date.now() - watchStarted;
    assert.equal(died, false, `故障持续期间进程退出了（${elapsed}ms）${detailed(agent)}`);
    assert.ok(elapsed >= 30000, `必须观察满 30s，实际 ${elapsed}ms`);

    assert.equal(agent.child.exitCode, null, `故障持续 30s 后进程仍必须存活${detailed(agent)}`);
    assert.equal(agent.child.signalCode, null);
    assert.ok(
      control.runtimeHeartbeats.length - heartbeatsAtStart >= 20,
      `30s 内心跳必须持续（新增 ${control.runtimeHeartbeats.length - heartbeatsAtStart} 次）${detailed(agent)}`,
    );
    assert.ok(driftHeartbeats(control).length >= 1, '30s 内应已上报 drift 降级');
    assert.ok(
      artifactDownloads(control) > downloadsAtStart,
      `30s 内应收敛重试（downloads ${downloadsAtStart}→${artifactDownloads(control)}）${detailed(agent)}`,
    );
  } finally {
    await stopAgent(agent.child);
    await closeControl(control);
    await removeDir(agent.root);
    await removeDir(fixture.launcherDir);
  }
});

// ==================== 集成：诊断日志 gated 且不泄露令牌 ====================
test('task-51：NODE_AGENT_DEBUG=1 输出 spawn 诊断（command/cwd/白名单 env），不泄露令牌', { timeout: 45000 }, async () => {
  const control = await startControlPlane();
  const fixture = openFixture();
  const token = 'TOPSECRET-DEBUG-token51';
  const agent = spawnAgent(control.port, fixture.launcher, { NODE_AGENT_DEBUG: '1', ENROLLMENT_TOKEN: token });
  const left = budget(25000);
  try {
    const debugged = await waitFor(() => {
      const text = agent.output.stderr;
      return /\[node-agent\]\[debug\] spawn DSH key=__activation__/.test(text)
        && /command=.*bad-dsh\.(cmd|sh)/.test(text)
        && /cwd=/.test(text)
        && /DSH_STOP_FLAG_DIR/.test(text);
    }, { timeoutMs: left(), intervalMs: 25 });
    assert.ok(debugged, `NODE_AGENT_DEBUG=1 必须输出 spawn 诊断${detailed(agent)}`);
    assert.match(agent.output.stderr, /command=.*bad-dsh\.(cmd|sh)/);
    assert.match(agent.output.stderr, /cwd=/);
    assert.match(agent.output.stderr, /DSH_STOP_FLAG_DIR/);
    assert.doesNotMatch(agent.output.stderr, new RegExp(token), '诊断不得输出 ENROLLMENT_TOKEN');
    const logged = await waitFor(() => /DSH 子进程启动即退出/.test(agent.output.stderr), { timeoutMs: left(), intervalMs: 25 });
    assert.ok(logged, `应有可解释的启动失败日志${detailed(agent)}`);
    assert.equal(agent.child.exitCode, null, `进程必须存活${detailed(agent)}`);
  } finally {
    await stopAgent(agent.child);
    await closeControl(control);
    await removeDir(agent.root);
    await removeDir(fixture.launcherDir);
  }
});
