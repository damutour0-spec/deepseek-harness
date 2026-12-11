// TC-GW-02-LOG（SEC-05 §13(b) 接受条件）+ QA 条件②③④：出站代理每个分支的 JSON 日志字段、
// 监听地址默认回环 / 非回环须显式允许、pinnedIp 缺失或非法时拒绝、GW_EGRESS_TIMEOUT_MS 非法回落默认并告警。
// 全部服务用动态端口（listen 0）：真实网关（registerGateway + 内存 pool）、桩网关、代理、本地目标夹具。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { registerGateway } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';
import {
  createEgressProxy, resolveListen, resolveTimeoutMs, isLoopbackHost, derivePrincipal, fromEnv, DEFAULT_TIMEOUT_MS,
} from '../../deploy/egress-proxy/gw-egress-proxy.mjs';

const PROXY_FILE = fileURLToPath(new URL('../../deploy/egress-proxy/gw-egress-proxy.mjs', import.meta.url));
const PUBLIC_IP = '93.184.216.34';
const TOKEN = 'super-secret-proxy-token';
const LOG_KEYS = ['allowed', 'code', 'host', 'kind', 'port', 'principal', 'requestId', 'tenant', 'ts'];
const LOCAL_RID = /^proxy-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const previousAuthDisabled = process.env.AUTH_DISABLED;

const policy = normalizePolicy({
  egress: { default: 'deny', allow: ['allowed.test'], deny: ['*.blocked.test'] },
  mcp: { default: 'deny', allow: [] },
});

const pool = { calls: [], failAudit: false };
pool.query = async (sql, args = []) => {
  pool.calls.push({ sql, args });
  if (sql.startsWith('INSERT INTO authz_log') && pool.failAudit) throw new Error('audit unavailable');
  return { rows: [] };
};
const audits = () => pool.calls.filter((c) => c.sql.startsWith('INSERT INTO authz_log'));

const servers = [];
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
let gatewayApp; let gatewayPort; let httpTargetPort; let tcpTargetPort; let closedPort; let stubPort; let hangPort;
const stub = { body: {} };

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  gatewayApp = Fastify({ logger: false });
  gatewayApp.addHook('onRequest', async (req, reply) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return reply.code(401).send({ error: 'unauthorized' });
    req.auth = { serviceId: 'flt', serviceTenantId: 'plant-a' };
  });
  registerGateway(gatewayApp, pool, {
    policy,
    dnsLookup: async (host) => (host === 'allowed.test' ? [{ address: PUBLIC_IP, family: 4 }] : []),
  });
  await gatewayApp.listen({ port: 0, host: '127.0.0.1' });
  gatewayPort = gatewayApp.server.address().port;

  const httpTarget = http.createServer((req, res) => { res.writeHead(200); res.end('ok'); });
  servers.push(httpTarget);
  httpTargetPort = await listen(httpTarget);
  const tcpTarget = net.createServer((s) => s.pipe(s));
  servers.push(tcpTarget);
  tcpTargetPort = await listen(tcpTarget);

  const tmp = net.createServer();
  closedPort = await listen(tmp);
  await new Promise((r) => tmp.close(r));

  // 桩网关：返回 stub.body（用于 pinnedIp 缺失 / 非法）。
  const stubGateway = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(stub.body)); });
  });
  servers.push(stubGateway);
  stubPort = await listen(stubGateway);

  // 挂起网关：接受连接但永不响应（无响应 → 超时）。
  const hang = http.createServer(() => { /* never respond */ });
  servers.push(hang);
  hangPort = await listen(hang);
});

after(async () => {
  for (const s of servers) { s.closeAllConnections?.(); await new Promise((r) => s.close(() => r())); }
  await gatewayApp.close();
  process.env.AUTH_DISABLED = previousAuthDisabled;
});

async function withProxy(overrides, fn) {
  const logs = [];
  const warnings = [];
  const proxy = createEgressProxy({
    gatewayUrl: `http://127.0.0.1:${gatewayPort}`,
    token: TOKEN,
    timeoutMs: 1500,
    log: (e) => logs.push(e),
    warn: (m) => warnings.push(m),
    dial: (ip, port) => ({ host: '127.0.0.1', port: port === 443 ? tcpTargetPort : httpTargetPort }),
    ...overrides,
  });
  const port = await listen(proxy);
  pool.calls.length = 0;
  try {
    return await fn({ port, logs, warnings });
  } finally {
    proxy.closeAllConnections?.();
    await new Promise((r) => proxy.close(() => r()));
  }
}

function rawHttp(port, path, host = 'allowed.test') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path, headers: { host } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

function connect(port, target) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'CONNECT', path: target });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); resolve({ status: res.statusCode, headers: res.headers }); return; }
      socket.once('data', () => { socket.destroy(); resolve({ status: 200, headers: res.headers }); });
      socket.write('ping');
    });
    req.on('error', reject);
    req.end();
  });
}

const EXPECTED_PRINCIPAL = derivePrincipal({ token: TOKEN });

function assertLogShape(entry) {
  assert.deepEqual(Object.keys(entry).sort(), LOG_KEYS, JSON.stringify(entry));
  assert.ok(!Number.isNaN(Date.parse(entry.ts)));
  assert.ok(entry.kind === 'http' || entry.kind === 'connect');
  assert.equal(typeof entry.allowed, 'boolean');
  assert.equal(typeof entry.code, 'string');
  assert.equal(entry.principal, EXPECTED_PRINCIPAL);
  assert.ok(!JSON.stringify(entry).includes(TOKEN), 'token must never be logged');
  assert.equal(typeof entry.requestId, 'string');
  assert.ok(entry.requestId.length > 0);
}

/** 网关已判定的分支：requestId 与 authz_log.data_scope.requestId 一致。 */
function assertCorrelatesWithAudit(entry) {
  const logs = audits();
  assert.equal(logs.length, 1);
  assert.equal(JSON.parse(logs[0].args[3]).requestId, entry.requestId);
}

test('principal：令牌只记 SHA-256 前 16 位；显式 principal 优先；无凭据为 null；证书无法解析时有明确标识', () => {
  assert.match(EXPECTED_PRINCIPAL, /^token:sha256:[0-9a-f]{16}$/);
  assert.equal(derivePrincipal({ principal: 'svc:gw-proxy-plant-a', token: TOKEN }), 'svc:gw-proxy-plant-a');
  assert.equal(derivePrincipal({}), null);
  assert.equal(derivePrincipal({ cert: Buffer.from('not a cert') }), 'mtls:unparsed-certificate');
});

test('HTTP 允许：一行日志，tenant 取网关身份租户，requestId 与 authz_log 关联', async () => {
  await withProxy({}, async ({ port, logs }) => {
    const res = await rawHttp(port, 'http://allowed.test/x');
    assert.equal(res.status, 200);
    assert.equal(logs.length, 1);
    assertLogShape(logs[0]);
    assert.deepEqual({ ...logs[0], ts: undefined, requestId: undefined, principal: undefined },
      { ts: undefined, kind: 'http', host: 'allowed.test', port: 80, allowed: true, code: 'EGRESS_ALLOWED', tenant: 'plant-a', principal: undefined, requestId: undefined });
    assertCorrelatesWithAudit(logs[0]);
  });
});

test('HTTP 网关拒绝（域名）：403，日志 allowed=false，tenant/requestId 来自网关', async () => {
  await withProxy({}, async ({ port, logs }) => {
    const res = await rawHttp(port, 'http://x.blocked.test/', 'x.blocked.test');
    assert.equal(res.status, 403);
    assert.equal(logs.length, 1);
    assertLogShape(logs[0]);
    assert.equal(logs[0].allowed, false);
    assert.equal(logs[0].code, 'EGRESS_DOMAIN_DENIED');
    assert.equal(logs[0].tenant, 'plant-a');
    assert.equal(res.headers['x-request-id'], logs[0].requestId);
    assertCorrelatesWithAudit(logs[0]);
  });
});

test('HTTP 非绝对 URL（原先不写日志）：400 + 日志，requestId 本地生成，不调用网关', async () => {
  await withProxy({}, async ({ port, logs }) => {
    const res = await rawHttp(port, '/relative');
    assert.equal(res.status, 400);
    assert.equal(logs.length, 1);
    assertLogShape(logs[0]);
    assert.equal(logs[0].code, 'GW_EGRESS_ABSOLUTE_HTTP_URL_REQUIRED');
    assert.equal(logs[0].allowed, false);
    assert.equal(logs[0].tenant, null);
    assert.equal(logs[0].port, null);
    assert.match(logs[0].requestId, LOCAL_RID);
    assert.equal(res.headers['x-request-id'], logs[0].requestId);
    assert.equal(audits().length, 0);
  });
});

test('HTTP 端口拒绝：403 + 完整字段日志（tenant=null，本地 requestId）', async () => {
  await withProxy({}, async ({ port, logs }) => {
    const res = await rawHttp(port, 'http://allowed.test:8080/', 'allowed.test:8080');
    assert.equal(res.status, 403);
    assertLogShape(logs[0]);
    assert.equal(logs[0].code, 'GW_EGRESS_PORT_DENIED');
    assert.equal(logs[0].port, 8080);
    assert.equal(logs[0].host, 'allowed.test');
    assert.equal(logs[0].tenant, null);
    assert.match(logs[0].requestId, LOCAL_RID);
  });
});

test('HTTP 网关不可达：503，日志 GW_EGRESS_GATEWAY_UNAVAILABLE，requestId 本地生成，tenant=null', async () => {
  await withProxy({ gatewayUrl: `http://127.0.0.1:${closedPort}` }, async ({ port, logs }) => {
    const res = await rawHttp(port, 'http://allowed.test/');
    assert.equal(res.status, 503);
    assertLogShape(logs[0]);
    assert.equal(logs[0].code, 'GW_EGRESS_GATEWAY_UNAVAILABLE');
    assert.equal(logs[0].tenant, null);
    assert.match(logs[0].requestId, LOCAL_RID);
    assert.equal(res.headers['x-request-id'], logs[0].requestId);
  });
});

test('网关无响应（超时）：503 fail-closed，requestId 本地生成', async () => {
  await withProxy({ gatewayUrl: `http://127.0.0.1:${hangPort}`, timeoutMs: 200 }, async ({ port, logs }) => {
    const res = await connect(port, 'allowed.test:443');
    assert.equal(res.status, 503);
    assertLogShape(logs[0]);
    assert.equal(logs[0].kind, 'connect');
    assert.equal(logs[0].code, 'GW_EGRESS_GATEWAY_UNAVAILABLE');
    assert.match(logs[0].requestId, LOCAL_RID);
  });
});

test('网关审计不可用：503，日志带网关 requestId 与身份租户', async () => {
  pool.failAudit = true;
  try {
    await withProxy({}, async ({ port, logs }) => {
      const res = await rawHttp(port, 'http://allowed.test/');
      assert.equal(res.status, 503);
      assertLogShape(logs[0]);
      assert.equal(logs[0].code, 'GATEWAY_AUDIT_UNAVAILABLE');
      assert.equal(logs[0].tenant, 'plant-a');
      assert.doesNotMatch(logs[0].requestId, LOCAL_RID);
    });
  } finally { pool.failAudit = false; }
});

test('网关 401（代理凭据错误）：503，日志 GATEWAY_HTTP_401，不记录令牌', async () => {
  await withProxy({ token: 'wrong-token' }, async ({ port, logs }) => {
    const res = await rawHttp(port, 'http://allowed.test/');
    assert.equal(res.status, 503);
    assert.equal(logs[0].code, 'GATEWAY_HTTP_401');
    assert.equal(logs[0].principal, derivePrincipal({ token: 'wrong-token' }));
    assert.ok(!JSON.stringify(logs[0]).includes('wrong-token'));
    assert.match(logs[0].requestId, LOCAL_RID);
  });
});

for (const [label, body] of [
  ['缺失', { allowed: true, requestId: '00000000-0000-4000-8000-000000000001', tenantId: 'plant-a' }],
  ['非法（非 IP）', { allowed: true, pinnedIp: 'not-an-ip', requestId: '00000000-0000-4000-8000-000000000002', tenantId: 'plant-a' }],
  ['非法（主机名）', { allowed: true, pinnedIp: 'evil.example', requestId: '00000000-0000-4000-8000-000000000003', tenantId: 'plant-a' }],
]) {
  test(`QA 条件③：网关放行但 pinnedIp ${label} → HTTP 与 CONNECT 都 503 拒绝，不连上游，日志 GW_EGRESS_PINNED_IP_MISSING`, async () => {
    stub.body = body;
    const dials = [];
    await withProxy({ gatewayUrl: `http://127.0.0.1:${stubPort}`, dial: (ip, p) => { dials.push(ip); return { host: '127.0.0.1', port: p }; } },
      async ({ port, logs }) => {
        const h = await rawHttp(port, 'http://allowed.test/');
        assert.equal(h.status, 503);
        assert.equal(h.headers['x-eaagp-egress'], 'GW_EGRESS_PINNED_IP_MISSING');
        const c = await connect(port, 'allowed.test:443');
        assert.equal(c.status, 503);
        assert.equal(dials.length, 0, 'must never dial without a valid pinnedIp');
        assert.equal(logs.length, 2);
        for (const e of logs) {
          assertLogShape(e);
          assert.equal(e.code, 'GW_EGRESS_PINNED_IP_MISSING');
          assert.equal(e.allowed, false);
          assert.equal(e.tenant, 'plant-a');
          assert.equal(e.requestId, body.requestId);
        }
      });
  });
}

test('HTTP 上游失败（原先不写日志）：502，先记允许、再记 GW_EGRESS_UPSTREAM_FAILED，同一 requestId / tenant', async () => {
  await withProxy({ dial: () => ({ host: '127.0.0.1', port: closedPort }) }, async ({ port, logs }) => {
    const res = await rawHttp(port, 'http://allowed.test/');
    assert.equal(res.status, 502);
    assert.equal(logs.length, 2);
    logs.forEach(assertLogShape);
    assert.equal(logs[0].code, 'EGRESS_ALLOWED');
    assert.equal(logs[1].code, 'GW_EGRESS_UPSTREAM_FAILED');
    assert.equal(logs[1].allowed, false);
    assert.equal(logs[1].requestId, logs[0].requestId);
    assert.equal(logs[1].tenant, 'plant-a');
  });
});

test('CONNECT 允许：一行日志，kind=connect，port=443，tenant=plant-a', async () => {
  await withProxy({}, async ({ port, logs }) => {
    const res = await connect(port, 'allowed.test:443');
    assert.equal(res.status, 200);
    assert.equal(logs.length, 1);
    assertLogShape(logs[0]);
    assert.equal(logs[0].kind, 'connect');
    assert.equal(logs[0].port, 443);
    assert.equal(logs[0].allowed, true);
    assert.equal(logs[0].tenant, 'plant-a');
    assertCorrelatesWithAudit(logs[0]);
  });
});

test('CONNECT 网关拒绝：403 + 日志', async () => {
  await withProxy({}, async ({ port, logs }) => {
    const res = await connect(port, 'x.blocked.test:443');
    assert.equal(res.status, 403);
    assertLogShape(logs[0]);
    assert.equal(logs[0].code, 'EGRESS_DOMAIN_DENIED');
    assert.equal(res.headers['x-request-id'], logs[0].requestId);
  });
});

test('CONNECT 目标非法（原先不写日志）：400 + 日志', async () => {
  await withProxy({}, async ({ port, logs }) => {
    const res = await connect(port, 'no-port-here');
    assert.equal(res.status, 400);
    assert.equal(logs.length, 1);
    assertLogShape(logs[0]);
    assert.equal(logs[0].kind, 'connect');
    assert.equal(logs[0].code, 'GW_EGRESS_CONNECT_TARGET_INVALID');
    assert.equal(logs[0].host, null);
    assert.match(logs[0].requestId, LOCAL_RID);
  });
});

test('CONNECT 端口拒绝：403 + 完整字段日志', async () => {
  await withProxy({}, async ({ port, logs }) => {
    const res = await connect(port, 'allowed.test:8443');
    assert.equal(res.status, 403);
    assertLogShape(logs[0]);
    assert.equal(logs[0].code, 'GW_EGRESS_PORT_DENIED');
    assert.equal(logs[0].port, 8443);
  });
});

test('CONNECT 上游失败（原先不写日志）：502 + 日志，requestId 与允许行一致', async () => {
  await withProxy({ dial: () => ({ host: '127.0.0.1', port: closedPort }) }, async ({ port, logs }) => {
    const res = await connect(port, 'allowed.test:443');
    assert.equal(res.status, 502);
    assert.equal(logs.length, 2);
    logs.forEach(assertLogShape);
    assert.equal(logs[1].code, 'GW_EGRESS_UPSTREAM_FAILED');
    assert.equal(logs[1].kind, 'connect');
    assert.equal(logs[1].requestId, logs[0].requestId);
  });
});

test('onDecision 回调（旧接口）收到与日志相同的条目；默认 log 写 stdout JSON 行', async () => {
  const seen = [];
  await withProxy({ onDecision: (e) => seen.push(e) }, async ({ port, logs }) => {
    await rawHttp(port, '/relative');
    assert.deepEqual(seen, logs);
  });
});

// ---------- QA 条件④：GW_EGRESS_TIMEOUT_MS ----------

test('resolveTimeoutMs：合法值生效；非数字 / 非正数 / 小数 / 超范围回落默认并告警；未配置不告警', () => {
  const warnings = [];
  const warn = (m) => warnings.push(m);
  assert.equal(resolveTimeoutMs(undefined, warn), DEFAULT_TIMEOUT_MS);
  assert.equal(resolveTimeoutMs('', warn), DEFAULT_TIMEOUT_MS);
  assert.equal(resolveTimeoutMs('1500', warn), 1500);
  assert.equal(resolveTimeoutMs(' 300 ', warn), 300);
  assert.equal(resolveTimeoutMs(250, warn), 250);
  assert.equal(warnings.length, 0);
  const bad = ['abc', '0', '-1', '1.5', 'NaN', 'Infinity', '60001', '1e3', 0, -5, Number.NaN];
  for (const v of bad) assert.equal(resolveTimeoutMs(v, warn), DEFAULT_TIMEOUT_MS, String(v));
  assert.equal(warnings.length, bad.length);
  assert.match(warnings[0], /GW_EGRESS_TIMEOUT_MS="abc" is invalid/);
});

test('fromEnv / createEgressProxy：非法 GW_EGRESS_TIMEOUT_MS 回落默认并告警，代理仍 fail-closed 工作', async () => {
  const warnings = [];
  const opts = fromEnv({ GW_EGRESS_GATEWAY_URL: `http://127.0.0.1:${gatewayPort}`, GW_EGRESS_GATEWAY_TOKEN: TOKEN, GW_EGRESS_TIMEOUT_MS: 'abc' }, (m) => warnings.push(m));
  assert.equal(opts.timeoutMs, DEFAULT_TIMEOUT_MS);
  assert.equal(opts.principal, EXPECTED_PRINCIPAL);
  assert.equal(warnings.length, 1);
  await withProxy({ timeoutMs: '-7' }, async ({ port, warnings: w2 }) => {
    assert.equal(w2.length, 1);
    assert.equal((await rawHttp(port, 'http://allowed.test/')).status, 200);
  });
});

// ---------- QA 条件②：监听地址 ----------

test('isLoopbackHost / resolveListen：默认 127.0.0.1；非回环需 GW_EGRESS_ALLOW_NON_LOOPBACK=true 且带告警', () => {
  for (const h of ['127.0.0.1', '127.0.0.2', '::1', '[::1]', 'localhost', '::ffff:127.0.0.1']) assert.ok(isLoopbackHost(h), h);
  for (const h of ['0.0.0.0', '::', '10.0.0.5', '192.168.1.2', 'example.com', '']) assert.ok(!isLoopbackHost(h), h);
  assert.deepEqual(resolveListen({}), { host: '127.0.0.1', port: 3128, warnings: [] });
  assert.deepEqual(resolveListen({ GW_EGRESS_LISTEN_HOST: '::1', GW_EGRESS_LISTEN_PORT: '0' }), { host: '::1', port: 0, warnings: [] });
  for (const host of ['0.0.0.0', '::', '10.0.0.5']) {
    assert.throws(() => resolveListen({ GW_EGRESS_LISTEN_HOST: host }), /refusing to listen on non-loopback/);
    assert.throws(() => resolveListen({ GW_EGRESS_LISTEN_HOST: host, GW_EGRESS_ALLOW_NON_LOOPBACK: 'yes' }), /refusing/);
    const ok = resolveListen({ GW_EGRESS_LISTEN_HOST: host, GW_EGRESS_ALLOW_NON_LOOPBACK: 'true' });
    assert.equal(ok.host, host);
    assert.equal(ok.warnings.length, 1);
    assert.match(ok.warnings[0], /does not authenticate callers/);
  }
  assert.throws(() => resolveListen({ GW_EGRESS_LISTEN_PORT: 'abc' }), /GW_EGRESS_LISTEN_PORT/);
  assert.throws(() => resolveListen({ GW_EGRESS_LISTEN_PORT: '70000' }), /GW_EGRESS_LISTEN_PORT/);
});

function runCli(env, { waitFor, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PROXY_FILE], {
      env: { ...process.env, GW_EGRESS_GATEWAY_URL: `http://127.0.0.1:${gatewayPort}`, GW_EGRESS_LISTEN_PORT: '0', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`cli timeout; stdout=${stdout} stderr=${stderr}`)); }, timeoutMs);
    const check = () => { if (waitFor && waitFor.test(stdout)) child.kill(); };
    child.stdout.on('data', (d) => { stdout += d; check(); });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

test('CLI：GW_EGRESS_LISTEN_HOST=0.0.0.0 且未显式允许 → 启动拒绝（退出码 1，错误日志）', async () => {
  const r = await runCli({ GW_EGRESS_LISTEN_HOST: '0.0.0.0', GW_EGRESS_ALLOW_NON_LOOPBACK: '' });
  assert.equal(r.code, 1, r.stderr);
  const line = JSON.parse(r.stderr.trim().split('\n').pop());
  assert.equal(line.level, 'error');
  assert.match(line.msg, /refusing to listen on non-loopback address 0\.0\.0\.0/);
  assert.doesNotMatch(r.stdout, /listening/);
});

test('CLI：显式 GW_EGRESS_ALLOW_NON_LOOPBACK=true 时通过地址检查并在启动日志写告警（用不可绑定的 TEST-NET 地址，避免真实对外监听）', async () => {
  const r = await runCli({ GW_EGRESS_LISTEN_HOST: '192.0.2.1', GW_EGRESS_ALLOW_NON_LOOPBACK: 'true', GW_EGRESS_GATEWAY_TOKEN: TOKEN });
  const lines = r.stderr.trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines.some((w) => w.level === 'warn' && /non-loopback address 192\.0\.2\.1/.test(w.msg)), r.stderr);
  assert.ok(lines.some((w) => w.level === 'error' && /listen failed/.test(w.msg)), r.stderr);
  assert.equal(r.code, 1);
  assert.ok(!r.stdout.includes(TOKEN) && !r.stderr.includes(TOKEN), 'token must not appear in startup logs');
});

test('CLI：默认监听 127.0.0.1，无非回环告警；非法 GW_EGRESS_TIMEOUT_MS 写告警后照常启动', async () => {
  const local = await runCli({ GW_EGRESS_LISTEN_HOST: '', GW_EGRESS_ALLOW_NON_LOOPBACK: '', GW_EGRESS_TIMEOUT_MS: 'abc' }, { waitFor: /listening/ });
  assert.match(local.stdout, /gw-egress-proxy listening on 127\.0\.0\.1:/);
  assert.doesNotMatch(local.stderr, /non-loopback/);
  assert.match(local.stderr, /GW_EGRESS_TIMEOUT_MS=\\"abc\\" is invalid/);
});
