// task-77：DSH gateway token 解析/注入/不泄露单测。
// 覆盖：env 直接注入、file 注入（正常/换行/不存在/空/读失败）、env 优先、缺失不注入、
// 日志与调试安全摘要不含 token、node-agent 只把 token 放进 DSH 子进程 env。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DSH_MCP_GATEWAY_TOKEN_ENV,
  DSH_MCP_GATEWAY_TOKEN_FILE_ENV,
  describeGatewayTokenState,
  gatewayTokenSpawnEnv,
  resolveGatewayToken,
} from '../gateway-token.mjs';

const TOKEN = 'gw-super-secret-token-value';
const missingFile = () => {
  const error = new Error('not found');
  error.code = 'ENOENT';
  throw error;
};

test('task-77：env 直接注入（含首尾空白/换行，trim 后注入）', () => {
  const resolution = resolveGatewayToken({ [DSH_MCP_GATEWAY_TOKEN_ENV]: `  ${TOKEN}\n` });
  assert.equal(resolution.token, TOKEN);
  assert.equal(resolution.source, 'env');
  assert.equal(resolution.error, null);
  assert.deepEqual(gatewayTokenSpawnEnv(resolution), { [DSH_MCP_GATEWAY_TOKEN_ENV]: TOKEN });
});

test('task-77：env 优先于 file，且不读取文件', () => {
  let reads = 0;
  const resolution = resolveGatewayToken(
    {
      [DSH_MCP_GATEWAY_TOKEN_ENV]: TOKEN,
      [DSH_MCP_GATEWAY_TOKEN_FILE_ENV]: 'C:\\mfg\\secrets\\dsh-gateway.jwt',
    },
    { readFile: () => { reads += 1; return 'file-token'; } },
  );
  assert.equal(resolution.token, TOKEN);
  assert.equal(resolution.source, 'env');
  assert.equal(reads, 0);
});

test('task-77：file 注入（SecretRef 常见行尾换行 trim）', () => {
  const file = 'C:\\mfg\\secrets\\dsh-gateway.jwt';
  const resolution = resolveGatewayToken(
    { [DSH_MCP_GATEWAY_TOKEN_FILE_ENV]: file },
    { readFile: (path, encoding) => { assert.equal(path, file); assert.equal(encoding, 'utf8'); return `${TOKEN}\r\n`; } },
  );
  assert.equal(resolution.token, TOKEN);
  assert.equal(resolution.source, 'file');
  assert.equal(resolution.error, null);
  assert.deepEqual(gatewayTokenSpawnEnv(resolution), { [DSH_MCP_GATEWAY_TOKEN_ENV]: TOKEN });
});

test('task-77：file 不存在/不可读 → 不注入 + 可解释 error（不含 token）', () => {
  const resolution = resolveGatewayToken(
    { [DSH_MCP_GATEWAY_TOKEN_FILE_ENV]: 'C:\\mfg\\secrets\\missing.jwt' },
    { readFile: missingFile },
  );
  assert.equal(resolution.token, null);
  assert.equal(resolution.source, 'file');
  assert.match(resolution.error, /DSH_MCP_GATEWAY_TOKEN_FILE cannot be read \(ENOENT\)/);
  assert.deepEqual(gatewayTokenSpawnEnv(resolution), {});
  assert.equal(describeGatewayTokenState(resolution).includes(TOKEN), false);
});

test('task-77：file 为空（仅空白）→ 不注入 + 可解释 error', () => {
  const resolution = resolveGatewayToken(
    { [DSH_MCP_GATEWAY_TOKEN_FILE_ENV]: 'C:\\mfg\\secrets\\empty.jwt' },
    { readFile: () => '  \r\n\t' },
  );
  assert.equal(resolution.token, null);
  assert.equal(resolution.source, 'file');
  assert.match(resolution.error, /DSH_MCP_GATEWAY_TOKEN_FILE is empty/);
  assert.deepEqual(gatewayTokenSpawnEnv(resolution), {});
});

test('task-77：env/file 均未配置 → 不注入 + 明确列出两个变量', () => {
  const resolution = resolveGatewayToken({});
  assert.equal(resolution.token, null);
  assert.equal(resolution.source, null);
  assert.match(resolution.error, /DSH_MCP_GATEWAY_TOKEN or DSH_MCP_GATEWAY_TOKEN_FILE is required/);
  assert.deepEqual(gatewayTokenSpawnEnv(resolution), {});
  assert.deepEqual(gatewayTokenSpawnEnv(null), {});
});

test('task-77：状态摘要只报告来源/原因，绝不包含 token', () => {
  const envState = resolveGatewayToken({ [DSH_MCP_GATEWAY_TOKEN_ENV]: TOKEN });
  const fileState = resolveGatewayToken(
    { [DSH_MCP_GATEWAY_TOKEN_FILE_ENV]: 'C:\\mfg\\secrets\\dsh-gateway.jwt' },
    { readFile: () => TOKEN },
  );
  const missing = resolveGatewayToken({});
  for (const line of [
    describeGatewayTokenState(envState),
    describeGatewayTokenState(fileState),
    describeGatewayTokenState(missing),
  ]) {
    assert.equal(line.includes(TOKEN), false);
  }
  assert.match(describeGatewayTokenState(envState), /source=env/);
  assert.match(describeGatewayTokenState(fileState), /source=file/);
  assert.match(describeGatewayTokenState(missing), /not injected/);
  assert.match(describeGatewayTokenState(missing), /fail-closed/);
});

test('task-77：node-agent 只向 DSH 子进程注入，调试安全摘要/日志不含 token', async () => {
  const previous = process.env[DSH_MCP_GATEWAY_TOKEN_ENV];
  const previousFile = process.env[DSH_MCP_GATEWAY_TOKEN_FILE_ENV];
  process.env[DSH_MCP_GATEWAY_TOKEN_ENV] = TOKEN;
  delete process.env[DSH_MCP_GATEWAY_TOKEN_FILE_ENV];
  try {
    const agent = await import('../node-agent.mjs');
    // 注入点：spawn extraEnv 只含这一个 key。
    assert.deepEqual(agent.dshGatewayTokenEnv(), { [DSH_MCP_GATEWAY_TOKEN_ENV]: TOKEN });
    const spawnOptions = agent.dshSpawnOptions('dsh', 'linux', agent.dshGatewayTokenEnv());
    assert.equal(spawnOptions.env[DSH_MCP_GATEWAY_TOKEN_ENV], TOKEN);

    // 一次性日志：ready 状态只输出一次，且不含 token。
    const logs = [];
    const originalLog = console.log;
    const originalWarn = console.warn;
    console.log = (...args) => logs.push(args.join(' '));
    console.warn = (...args) => logs.push(args.join(' '));
    try {
      agent.reportGatewayTokenOnce();
      agent.reportGatewayTokenOnce();
    } finally {
      console.log = originalLog;
      console.warn = originalWarn;
    }
    assert.equal(logs.length, 1);
    assert.equal(logs[0].includes(TOKEN), false);
    assert.match(logs[0], /DSH gateway token ready/);

    // 调试安全摘要只显示 <configured>，无论输入 process.env 还是实际 spawn env。
    for (const env of [process.env, spawnOptions.env]) {
      const safe = agent.debugSafeEnv(env);
      assert.equal(safe[DSH_MCP_GATEWAY_TOKEN_ENV], '<configured>');
      assert.equal(JSON.stringify(safe).includes(TOKEN), false);
    }
  } finally {
    if (previous === undefined) delete process.env[DSH_MCP_GATEWAY_TOKEN_ENV];
    else process.env[DSH_MCP_GATEWAY_TOKEN_ENV] = previous;
    if (previousFile === undefined) delete process.env[DSH_MCP_GATEWAY_TOKEN_FILE_ENV];
    else process.env[DSH_MCP_GATEWAY_TOKEN_FILE_ENV] = previousFile;
  }
});
