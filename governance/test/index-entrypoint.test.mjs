// EAAGP-PHASE2-P0 / P0-4b 生产启动阻塞热修回归（生产 governance 容器重启循环、/healthz 502）。
//
// 根因（已定位）：容器 CMD 是 `node scripts/migrate-and-start.mjs`，迁移完成后该脚本
// `await import('../dist/index.js')`。此时 `process.argv[1]` 是 `.../scripts/migrate-and-start.mjs`，
// `import.meta.url` 是 `.../dist/index.js`，P0-4b 的 `isEntryPoint()`（只比较 URL）恒为 false
// → 主进程（Pool/listen/outbox）不启动 → 容器 exit 0 → 重启循环。
//
// 本测试锁定修复后的判定与启动行为（被测模块与生产同一个 `src/index.ts`）：
//   1) `isEntryPoint(scripts/migrate-and-start.mjs)` 为 true（容器入口），
//      `node dist/index.js` 直接入口语义不变（仍 true）；
//   2) 测试进程普通 `import` 时 `isEntryPoint()` 为 false，且本进程没有监听 TCP；
//   3) 子进程冒烟：真实 argv[1] 为 `migrate-and-start.mjs` 的 fixture 动态 import 生产模块
//      → 进入生产 main（Pool + outbox relay + listen）→ GET /healthz 200；
//   4) 子进程反证：普通 fixture import 生产模块 → 进程立即正常退出（没有被当作入口）。
//
// 真实性边界：子进程用 tsx 转译同一 `src/index.ts`；DATABASE_URL 指向不可达地址（生产启动路径不依赖
// 数据库连接：Pool 惰性连接、outbox relay 失败被吞掉），因此这里只验证"是否进入生产入口"。
// 容器级验证（真实镜像 CMD + migrate-up + 对外 /healthz）需要部署环境：NOT RUN。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOVERNANCE_DIR = join(HERE, '..');
const SRC_INDEX_URL = new URL('../src/index.ts', import.meta.url).href;
const SRC_INDEX_PATH = fileURLToPath(SRC_INDEX_URL);
// 生产容器无法连接的真实 DB 地址：Pool 惰性连接，启动路径不需要数据库在线。
const FAKE_DATABASE_URL = 'postgres://mfg:mfg@127.0.0.1:1/mfg';

// 普通 import：若模块被误判为入口，这里就会 listen 并导致本文件挂死；导入后即可断言 isEntryPoint()。
const { isEntryPoint } = await import('../src/index.ts');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function childEnv(port) {
  const env = {
    ...process.env,
    PORT: String(port),
    DATABASE_URL: FAKE_DATABASE_URL,
    AUTH_DISABLED: 'true',
    // 显式非 production：assertProductionConfig() 不启用 fail-closed 生产校验（本测试不验证生产配置）。
    DEPLOYMENT_ENV: 'test',
  };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

function writeFixture(dir, name, body) {
  const file = join(dir, name);
  writeFileSync(file, body);
  return file;
}

function watchChild(child) {
  const logs = { text: '' };
  const append = (chunk) => { logs.text += chunk.toString(); };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);
  return logs;
}

function spawnFixture(fixture, port) {
  const child = spawn(process.execPath, ['--import', 'tsx', fixture], {
    cwd: GOVERNANCE_DIR,
    env: childEnv(port),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { child, logs: watchChild(child) };
}

function getHealth(port) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 2000 }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => {
        try { resolve({ statusCode: response.statusCode, body: JSON.parse(body) }); }
        catch (error) { reject(error); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('healthz request timeout')));
    request.on('error', reject);
  });
}

async function waitForHealth(port, child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`child exited before listening (code=${child.exitCode})`);
    try {
      const response = await getHealth(port);
      if (response.statusCode === 200 && response.body?.status === 'ok') return response.body;
      lastError = new Error(`unexpected /healthz: ${response.statusCode} ${JSON.stringify(response.body)}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`governance did not listen on :${port} within ${timeoutMs}ms (${lastError?.message})`);
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.kill();
  });
  if (child.exitCode === null) child.kill('SIGKILL');
}

test('isEntryPoint：容器入口 scripts/migrate-and-start.mjs 被视为生产入口', () => {
  assert.equal(isEntryPoint('/app/scripts/migrate-and-start.mjs'), true);
  // Windows 开发机路径同样成立（basename 判定前归一化分隔符）。
  assert.equal(isEntryPoint('C:\\app\\scripts\\migrate-and-start.mjs'), true);
  // 相对路径/裸文件名（argv[1] 在极端启动方式下可能不绝对化）。
  assert.equal(isEntryPoint('scripts/migrate-and-start.mjs'), true);
});

test('isEntryPoint：直接入口 `node dist/index.js` 语义不变，非入口一律 false', () => {
  // import.meta.url 即本模块（测试经 tsx 加载 src/index.ts），直接入口仍按 URL 相等判定。
  assert.equal(isEntryPoint(SRC_INDEX_PATH), true);
  assert.equal(isEntryPoint(fileURLToPath(import.meta.url)), false);
  assert.equal(isEntryPoint('/app/dist/other.js'), false);
  assert.equal(isEntryPoint(undefined), false);
  assert.equal(isEntryPoint(''), false);
});

test('测试进程普通 import：isEntryPoint()=false 且未监听 TCP', () => {
  // 真实 argv[1] 是测试文件/测试运行器，不是生产入口。
  assert.equal(isEntryPoint(), false);
  const listeners = process.getActiveResourcesInfo().filter((name) => name.includes('TCPServer'));
  assert.deepEqual(listeners, [], `测试进程不应创建监听套接字，实际存在：${listeners.join(',')}`);
});

test('生产启动 smoke（子进程真实 argv[1]）：migrate-and-start.mjs 动态 import → /healthz 200', async () => {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'eaagp-entry-smoke-'));
  // fixture 与生产容器入口同名：node 直接把该文件名写入 process.argv[1]。
  const fixture = writeFixture(dir, 'migrate-and-start.mjs', `await import(${JSON.stringify(SRC_INDEX_URL)});\n`);
  const { child, logs } = spawnFixture(fixture, port);
  try {
    const health = await waitForHealth(port, child, 60000);
    assert.equal(health.status, 'ok');
    assert.equal(typeof health.ts, 'number');
    assert.equal(child.exitCode, null, `生产入口启动后不应 exit 0（容器重启循环缺陷）\n--- child logs ---\n${logs.text}`);
  } catch (error) {
    error.message += `\n--- child logs ---\n${logs.text}`;
    throw error;
  } finally {
    await stopChild(child);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('普通 import 反证（子进程）：fixture 动态 import 生产模块后立即退出，不监听', async () => {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'eaagp-entry-plain-'));
  // 文件名不是生产入口：修复后必须保持"只 import 不启动"。
  const fixture = writeFixture(
    dir,
    'plain-import.mjs',
    `await import(${JSON.stringify(SRC_INDEX_URL)});\nconsole.log('PLAIN_IMPORT_DONE');\n`,
  );
  const { child, logs } = spawnFixture(fixture, port);
  const outcome = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ timedOut: true, code: null }), 60000);
    child.once('exit', (code) => { clearTimeout(timer); resolve({ timedOut: false, code }); });
  });
  try {
    assert.equal(outcome.timedOut, false, `普通 import 后进程未退出（疑似启动了监听）\n--- child logs ---\n${logs.text}`);
    assert.equal(outcome.code, 0, `普通 import 应正常退出\n--- child logs ---\n${logs.text}`);
    assert.match(logs.text, /PLAIN_IMPORT_DONE/);
  } finally {
    await stopChild(child);
    rmSync(dir, { recursive: true, force: true });
  }
});
