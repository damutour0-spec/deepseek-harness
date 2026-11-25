// P1-E3-08（task-5）：节点启动不再被过期 enrollment token 杀死。
//
// 方案 A：启动时先用治理面按 mTLS 证书指纹映射出的节点身份确认「已 enrolled」，
// 确认后跳过 POST /nodes（一次性令牌注册），直接 upsert 实例 → 心跳/复证。
//
// 断言矩阵：
//   1. 纯函数：已 enrolled 判定 / 失败分类 / 重试退避；
//   2. AC-1 集成：已 enrolled + 过期令牌 → 0 次 POST /nodes，进入心跳，进程不退出；
//   3. AC-2 集成：未 enrolled + 过期令牌 → 只尝试令牌注册并降级，不进入心跳/不伪造身份，进程不退出；
//   4. 安全反例：节点记录存在但 enrollment_status != enrolled（撤销/待审）→ 不得跳过注册；
//   5. 运维收益：已 enrolled 时即使未配置 ENROLLMENT_TOKEN 也能启动并心跳。
//
// 说明：真实节点重启需 Human 窗口，本测试在仓库内用本地 stub 控制面模拟，真机验证标 NOT RUN。
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyEnrollmentFailure,
  enrollmentErrorCode,
  enrollmentRetryDelay,
  findEnrolledNode,
} from '../node-agent.mjs';

const AGENT_DIR = dirname(fileURLToPath(new URL('../node-agent.mjs', import.meta.url)));
const NODE_ID = 'node-e308-1';
const INSTANCE_ID = 'inst-e308-1';

const responseError = (status, body) => Object.assign(new Error(`${status} ${body}`), { status, body });

// ==================== 纯函数 ====================
test('P1-E3-08：只有服务端返回 id 匹配且 enrollment_status=enrolled 才视为已 enrolled', () => {
  const node = { id: NODE_ID, enrollment_status: 'enrolled', certificate_fingerprint: 'sha256:ABC' };
  assert.deepEqual(findEnrolledNode([{ id: 'other', enrollment_status: 'enrolled' }, node], NODE_ID), node);
  assert.equal(findEnrolledNode([{ id: NODE_ID, enrollment_status: 'pending' }], NODE_ID), null);
  assert.equal(findEnrolledNode([{ id: NODE_ID, enrollment_status: 'revoked' }], NODE_ID), null);
  assert.equal(findEnrolledNode([], NODE_ID), null);
  assert.equal(findEnrolledNode(null, NODE_ID), null);
});

test('P1-E3-08：注册失败分类——过期令牌明确 fail-closed，治理面不可达可重试', () => {
  const expired = classifyEnrollmentFailure(responseError(401, '{"error":{"code":"TOKEN_EXPIRED","message":"enrollment token expired"}}'));
  assert.equal(expired.category, 'enrollment_token_rejected');
  assert.equal(expired.code, 'TOKEN_EXPIRED');
  assert.match(expired.hint, /不能作为长期凭据/);
  assert.match(expired.hint, /重新签发 token/);

  const rotation = classifyEnrollmentFailure(responseError(403, '{"error":{"code":"CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN"}}'));
  assert.equal(rotation.category, 'certificate_binding_mismatch');
  assert.match(rotation.hint, /签发新 token/);

  const offline = classifyEnrollmentFailure(new Error('connect ECONNREFUSED 127.0.0.1:3000'));
  assert.equal(offline.category, 'control_plane_unavailable');
  assert.match(offline.hint, /不退出/);

  const serverError = classifyEnrollmentFailure(responseError(503, '{"error":{"code":"UNAVAILABLE"}}'));
  assert.equal(serverError.category, 'control_plane_unavailable');

  // 生产 index.ts 的全局 onRequest 在证书未 enrolled 时返回 {"error":"node_certificate_not_enrolled"}。
  const notEnrolled = classifyEnrollmentFailure(responseError(401, '{"error":"node_certificate_not_enrolled"}'));
  assert.equal(notEnrolled.category, 'identity_rejected');
  assert.equal(notEnrolled.code, 'node_certificate_not_enrolled');

  const missingToken = classifyEnrollmentFailure(Object.assign(new Error('ENROLLMENT_TOKEN 未配置'), { code: 'ENROLLMENT_TOKEN_MISSING' }));
  assert.equal(missingToken.category, 'enrollment_token_missing');
  assert.match(missingToken.hint, /不会无凭证注册/);
});

test('P1-E3-08：错误码解析与重试退避', () => {
  assert.equal(enrollmentErrorCode(responseError(401, '{"error":{"code":"TOKEN_EXPIRED"}}')), 'TOKEN_EXPIRED');
  assert.equal(enrollmentErrorCode(responseError(401, '{"error":"node_certificate_not_enrolled"}')), 'node_certificate_not_enrolled');
  assert.equal(enrollmentErrorCode(new Error('network down')), null);
  assert.equal(enrollmentErrorCode(Object.assign(new Error('x'), { code: 'ENROLLMENT_TOKEN_MISSING' })), 'ENROLLMENT_TOKEN_MISSING');

  assert.equal(enrollmentRetryDelay(1, 1000, 8000), 1000);
  assert.equal(enrollmentRetryDelay(2, 1000, 8000), 2000);
  assert.equal(enrollmentRetryDelay(3, 1000, 8000), 4000);
  assert.equal(enrollmentRetryDelay(4, 1000, 8000), 8000);
  assert.equal(enrollmentRetryDelay(99, 1000, 8000), 8000);
});

// ==================== 集成（真实子进程 + stub 控制面） ====================
function json(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function startControlPlane({ nodes = [], tokenStatus = 401, tokenBody = { error: { code: 'TOKEN_EXPIRED', message: 'enrollment token expired' } } } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://control.local');
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = null;
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch {}
      requests.push({ method: req.method, path: url.pathname, search: url.search, body });
      if (req.method === 'GET' && url.pathname === '/api/v1/nodes') return json(res, 200, { items: nodes, nextCursor: null });
      if (req.method === 'POST' && url.pathname === '/api/v1/nodes') return json(res, tokenStatus, tokenBody);
      if (req.method === 'POST' && url.pathname === '/api/v1/runtime-instances') return json(res, 200, { id: INSTANCE_ID });
      if (req.method === 'POST' && url.pathname === `/api/v1/nodes/${NODE_ID}/heartbeat`) return json(res, 200, { id: NODE_ID });
      if (req.method === 'POST' && url.pathname === `/api/v1/runtime-instances/${INSTANCE_ID}/heartbeat`) return json(res, 200, { id: INSTANCE_ID });
      if (req.method === 'GET' && url.pathname === '/api/v1/runtime-assignments') return json(res, 200, { items: [] });
      if (req.method === 'GET' && url.pathname === '/api/v1/runtime-instances') return json(res, 200, { items: [{ id: INSTANCE_ID, desired_release_id: null }] });
      if (req.method === 'GET' && url.pathname === '/api/v1/task-runs') return json(res, 200, { items: [] });
      return json(res, 404, { error: { code: 'NOT_FOUND', message: `unexpected ${req.method} ${url.pathname}` } });
    });
  });
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  return { server, requests, port: server.address().port };
}

function spawnAgent(port, overrides = {}) {
  const artifactRoot = mkdtempSync(join(tmpdir(), 'node-agent-e308-'));
  const env = { ...process.env };
  for (const key of [
    'SESSION_PROTOCOL_ENABLED', 'SESSION_RESOURCE_ID', 'MTLS_CLIENT_CERT_FILE', 'MTLS_CLIENT_KEY_FILE',
    'MTLS_CA_FILE', 'DEPLOYMENT_ENV', 'NODE_ID', 'INSTANCE_ID', 'ENROLLMENT_TOKEN',
    'ENROLLMENT_RETRY_MS', 'ENROLLMENT_RETRY_MAX_MS', 'HEARTBEAT_MS', 'RECONCILE_MS', 'POLL_MS',
    'ARTIFACT_ROOT', 'CONTROL_PLANE', 'DSH_CLI', 'SESSION_TENANT_ID',
  ]) delete env[key];
  Object.assign(env, {
    CONTROL_PLANE: `http://127.0.0.1:${port}`,
    NODE_ID,
    INSTANCE_ID,
    DEPLOYMENT_ENV: 'test',
    ARTIFACT_ROOT: artifactRoot,
    ENROLLMENT_TOKEN: 'enr.expired-1h',
    HEARTBEAT_MS: '150',
    RECONCILE_MS: '60000',
    POLL_MS: '60000',
    ENROLLMENT_RETRY_MS: '100',
    ENROLLMENT_RETRY_MAX_MS: '200',
  }, overrides);
  const child = spawn(process.execPath, [join(AGENT_DIR, 'node-agent.mjs')], {
    cwd: AGENT_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const output = { stdout: '', stderr: '' };
  child.stdout.on('data', (chunk) => { output.stdout += chunk; });
  child.stderr.on('data', (chunk) => { output.stderr += chunk; });
  return { child, output, artifactRoot };
}

async function waitFor(predicate, { timeoutMs = 8000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolveWait) => setTimeout(resolveWait, intervalMs));
  }
  return false;
}

async function stopAgent(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolveExit) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolveExit();
    }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolveExit(); });
    try { child.kill('SIGTERM'); } catch { clearTimeout(timer); resolveExit(); }
  });
}

const isPost = (entry, path) => entry.method === 'POST' && entry.path === path;
const isGet = (entry, path) => entry.method === 'GET' && entry.path === path;
const detailed = (agent) => `\n--- stdout ---\n${agent.output.stdout}\n--- stderr ---\n${agent.output.stderr}`;

test('P1-E3-08 AC-1：已 enrolled + 过期令牌 → 跳过 /nodes 注册，进入心跳且进程不退出', { timeout: 20000 }, async () => {
  const enrolled = { id: NODE_ID, enrollment_status: 'enrolled', certificate_fingerprint: 'sha256:TEST-FINGERPRINT' };
  const control = await startControlPlane({ nodes: [enrolled] });
  const agent = spawnAgent(control.port);
  try {
    const heartbeated = await waitFor(() => control.requests.some((entry) => isPost(entry, `/api/v1/nodes/${NODE_ID}/heartbeat`)));
    assert.ok(heartbeated, `节点应进入心跳${detailed(agent)}`);
    assert.ok(control.requests.some((entry) => isGet(entry, '/api/v1/nodes')), `应先用 mTLS 身份确认 enrolled${detailed(agent)}`);
    assert.equal(
      control.requests.filter((entry) => isPost(entry, '/api/v1/nodes')).length,
      0,
      `已 enrolled 节点不得再用过期令牌 POST /nodes${detailed(agent)}`,
    );
    assert.ok(control.requests.some((entry) => isPost(entry, '/api/v1/runtime-instances')), '恢复路径仍需幂等 upsert 实例');
    assert.equal(agent.child.exitCode, null, `进程不得退出${detailed(agent)}`);
    assert.match(agent.output.stdout, /已 enrolled/);
    assert.match(agent.output.stdout, /跳过一次性 enrollment token 注册/);
    assert.match(agent.output.stdout, /启动完成/);
  } finally {
    await stopAgent(agent.child);
    control.server.close();
    rmSync(agent.artifactRoot, { recursive: true, force: true });
  }
});

test('P1-E3-08 AC-2：未 enrolled + 过期令牌 → fail-closed（不心跳/不建实例），降级且进程不退出', { timeout: 20000 }, async () => {
  const control = await startControlPlane({ nodes: [] });
  const agent = spawnAgent(control.port);
  try {
    const attempted = await waitFor(() => control.requests.some((entry) => isPost(entry, '/api/v1/nodes')));
    assert.ok(attempted, `未 enrolled 节点应尝试令牌注册${detailed(agent)}`);
    // 给可能的错误恢复留出时间：若实现错误地“恢复成功”，这里会观察到心跳/实例写入。
    await new Promise((resolveWait) => setTimeout(resolveWait, 600));
    assert.equal(
      control.requests.filter((entry) => isPost(entry, `/api/v1/nodes/${NODE_ID}/heartbeat`)).length,
      0,
      `未 enrolled 节点不得进入心跳${detailed(agent)}`,
    );
    assert.equal(
      control.requests.filter((entry) => isPost(entry, '/api/v1/runtime-instances')).length,
      0,
      `未 enrolled 节点不得写入 runtime_instance${detailed(agent)}`,
    );
    assert.equal(agent.child.exitCode, null, `注册失败不得退出进程${detailed(agent)}`);
    assert.match(agent.output.stderr, /TOKEN_EXPIRED/);
    assert.match(agent.output.stderr, /enrollment_token_rejected/);
    assert.match(agent.output.stderr, /进入降级状态/);
    assert.match(agent.output.stderr, /重试注册/);
  } finally {
    await stopAgent(agent.child);
    control.server.close();
    rmSync(agent.artifactRoot, { recursive: true, force: true });
  }
});

test('P1-E3-08 安全反例：节点记录存在但非 enrolled（撤销/待审）→ 不得跳过注册', { timeout: 20000 }, async () => {
  const revoked = { id: NODE_ID, enrollment_status: 'revoked', certificate_fingerprint: 'sha256:TEST-FINGERPRINT' };
  const control = await startControlPlane({ nodes: [revoked] });
  const agent = spawnAgent(control.port);
  try {
    const attempted = await waitFor(() => control.requests.some((entry) => isPost(entry, '/api/v1/nodes')));
    assert.ok(attempted, `非 enrolled 记录不得作为恢复依据${detailed(agent)}`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 400));
    assert.equal(control.requests.filter((entry) => isPost(entry, `/api/v1/nodes/${NODE_ID}/heartbeat`)).length, 0);
    assert.equal(agent.child.exitCode, null);
    assert.match(agent.output.stderr, /进入降级状态/);
  } finally {
    await stopAgent(agent.child);
    control.server.close();
    rmSync(agent.artifactRoot, { recursive: true, force: true });
  }
});

test('P1-E3-08：已 enrolled 且未配置 ENROLLMENT_TOKEN → 仍能恢复并心跳（一次性令牌可移除）', { timeout: 20000 }, async () => {
  const enrolled = { id: NODE_ID, enrollment_status: 'enrolled', certificate_fingerprint: 'sha256:TEST-FINGERPRINT' };
  const control = await startControlPlane({ nodes: [enrolled] });
  const agent = spawnAgent(control.port, { ENROLLMENT_TOKEN: '' });
  try {
    const heartbeated = await waitFor(() => control.requests.some((entry) => isPost(entry, `/api/v1/nodes/${NODE_ID}/heartbeat`)));
    assert.ok(heartbeated, `无令牌但已 enrolled 应恢复${detailed(agent)}`);
    assert.equal(control.requests.filter((entry) => isPost(entry, '/api/v1/nodes')).length, 0);
    assert.equal(agent.child.exitCode, null);
  } finally {
    await stopAgent(agent.child);
    control.server.close();
    rmSync(agent.artifactRoot, { recursive: true, force: true });
  }
});

test('P1-E3-08：治理面不可达 → 注册降级并后台重试，进程不退出', { timeout: 20000 }, async () => {
  // 端口 1 必然无人监听；连接拒绝应立即失败（不是 10s 请求超时）。
  const agent = spawnAgent(1);
  try {
    // task-78：stderr 是管道，`注册未完成` 与 `治理面暂不可达` 两行可能落在不同 chunk；
    // 等两行都出现再断言，避免全量并行时的偶发竞态（单独运行/全量运行语义一致）。
    const degraded = await waitFor(() => /control_plane_unavailable/.test(agent.output.stderr)
      && /治理面暂不可达/.test(agent.output.stderr), { timeoutMs: 8000 });
    assert.ok(degraded, `治理面不可达应进入可解释的降级状态${detailed(agent)}`);
    assert.match(agent.output.stderr, /治理面暂不可达/);
    assert.match(agent.output.stderr, /进入降级状态/);
    assert.equal(agent.child.exitCode, null, `注册失败不得退出进程${detailed(agent)}`);
  } finally {
    await stopAgent(agent.child);
    rmSync(agent.artifactRoot, { recursive: true, force: true });
  }
});
