// TC-GW-02：出站代理强制点（deploy/egress-proxy/gw-egress-proxy.mjs）的 E0/E1 级测试。
// 全部服务用动态端口（listen 0）：治理面网关（registerGateway + 内存 pool）、代理、本地目标夹具。
// pinnedIp 通过测试注入的 dial() 映射到本地夹具；真实网络 / 宿主防火墙为 NOT RUN（见 D-15 方案）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import http from 'node:http';
import net from 'node:net';
import Fastify from 'fastify';
import { registerGateway } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';
import { createEgressProxy } from '../../deploy/egress-proxy/gw-egress-proxy.mjs';

const PUBLIC_IP = '93.184.216.34';
const TOKEN = 'proxy-token';
const previousAuthDisabled = process.env.AUTH_DISABLED;

const policy = normalizePolicy({
  egress: { default: 'deny', allow: ['allowed.test', 'rebind.test', 'private.test'], deny: ['*.blocked.test'] },
  mcp: { default: 'deny', allow: [] },
});

const dnsTable = new Map([
  ['allowed.test', [PUBLIC_IP]],
  ['rebind.test', [PUBLIC_IP]],
  ['private.test', ['10.0.0.5']],
]);
const state = { dnsCalls: [], dials: [], targetHits: [], failAudit: false, events: [] };

const pool = { calls: [] };
pool.query = async (sql, args = []) => {
  pool.calls.push({ sql, args });
  if (sql.startsWith('INSERT INTO authz_log') && state.failAudit) throw new Error('audit unavailable');
  return { rows: [] };
};
const audits = () => pool.calls.filter((c) => c.sql.startsWith('INSERT INTO authz_log'));

const servers = [];
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
let gatewayPort; let httpTargetPort; let tcpTargetPort; let proxyPort; let gatewayApp;

function makeProxy(overrides = {}) {
  return createEgressProxy({
    gatewayUrl: `http://127.0.0.1:${gatewayPort}`,
    token: TOKEN,
    timeoutMs: 1500,
    onDecision: (e) => state.events.push(e),
    dial: (ip, port) => {
      state.dials.push({ ip, port });
      return { host: '127.0.0.1', port: port === 443 ? tcpTargetPort : httpTargetPort };
    },
    ...overrides,
  });
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  gatewayApp = Fastify({ logger: false });
  gatewayApp.addHook('onRequest', async (req, reply) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return reply.code(401).send({ error: 'unauthorized' });
    req.auth = { serviceId: 'flt', serviceTenantId: 'plant-a' };
  });
  registerGateway(gatewayApp, pool, {
    policy,
    dnsLookup: async (host) => {
      state.dnsCalls.push(host);
      return (dnsTable.get(host) ?? []).map((address) => ({ address, family: net.isIP(address) }));
    },
  });
  await gatewayApp.listen({ port: 0, host: '127.0.0.1' });
  gatewayPort = gatewayApp.server.address().port;

  const httpTarget = http.createServer((req, res) => {
    state.targetHits.push({ host: req.headers.host, url: req.url, proxyAuth: req.headers['proxy-authorization'] ?? null, session: req.headers['x-eaagp-session-id'] ?? null });
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`hello ${req.headers.host}${req.url}`);
  });
  servers.push(httpTarget);
  httpTargetPort = await listen(httpTarget);

  const tcpTarget = net.createServer((socket) => { state.targetHits.push({ tcp: true }); socket.pipe(socket); });
  servers.push(tcpTarget);
  tcpTargetPort = await listen(tcpTarget);

  const proxy = makeProxy();
  servers.push(proxy);
  proxyPort = await listen(proxy);
});

after(async () => {
  for (const s of servers) await new Promise((r) => s.close(() => r()));
  await gatewayApp.close();
  process.env.AUTH_DISABLED = previousAuthDisabled;
});

function reset() {
  pool.calls.length = 0;
  state.dnsCalls.length = 0;
  state.dials.length = 0;
  state.targetHits.length = 0;
  state.events.length = 0;
}

function proxyGet(url, { port = proxyPort, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: url, headers: { host: u.host, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

function proxyConnect(target, { port = proxyPort, payload = 'ping', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'CONNECT', path: target, headers });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); resolve({ status: res.statusCode, headers: res.headers }); return; }
      socket.once('data', (d) => { socket.destroy(); resolve({ status: 200, echoed: d.toString() }); });
      socket.write(payload);
    });
    req.on('error', reject);
    req.end();
  });
}

test('allowed HTTP: proxy calls /gateway/egress/check, dials only pinnedIp, preserves Host, strips proxy headers', async () => {
  reset();
  const res = await proxyGet('http://allowed.test/hello?x=1', { headers: { 'proxy-authorization': 'Basic abc', 'x-eaagp-session-id': 'ses_p' } });
  assert.equal(res.status, 200, res.body);
  assert.equal(res.body, 'hello allowed.test/hello?x=1');
  assert.deepEqual(state.dials, [{ ip: PUBLIC_IP, port: 80 }]);
  assert.equal(state.targetHits[0].host, 'allowed.test');
  assert.equal(state.targetHits[0].proxyAuth, null);
  assert.equal(state.targetHits[0].session, null);
  const logs = audits();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].args[0], 'flt');
  assert.equal(logs[0].args[2], 'gateway.egress');
  assert.equal(logs[0].args[4], true);
  const scope = JSON.parse(JSON.parse(logs[0].args[3]).dataScope);
  assert.equal(scope.tenantId, 'plant-a');
  assert.equal(scope.claimedSessionId, 'ses_p');
  assert.equal(scope.pinnedIp, PUBLIC_IP);
});

test('unauthorized domain is refused 403 by the proxy, never dialed, audited deny', async () => {
  reset();
  for (const url of ['http://evil.test/', 'http://x.blocked.test/']) {
    const res = await proxyGet(url);
    assert.equal(res.status, 403);
    assert.equal(res.headers['x-eaagp-egress'], 'EGRESS_DOMAIN_DENIED');
  }
  assert.equal(state.dials.length, 0);
  assert.equal(state.targetHits.length, 0);
  assert.equal(audits().length, 2);
  assert.ok(audits().every((l) => l.args[4] === false));
});

test('domain resolving to a private IP is refused (EGRESS_DNS_PRIVATE_IP_DENIED), never dialed', async () => {
  reset();
  const res = await proxyGet('http://private.test/');
  assert.equal(res.status, 403);
  assert.equal(res.headers['x-eaagp-egress'], 'EGRESS_DNS_PRIVATE_IP_DENIED');
  assert.equal(state.dials.length, 0);
  assert.equal(audits()[0].args[4], false);
});

test('DNS rebinding after check cannot redirect the connection: proxy uses the checked pinnedIp and never resolves itself', async () => {
  reset();
  let flips = 0;
  const proxy = makeProxy({
    onDecision: (e) => { state.events.push(e); dnsTable.set('rebind.test', ['10.0.0.9']); flips += 1; },
  });
  servers.push(proxy);
  const port = await listen(proxy);
  try {
    const res = await proxyGet('http://rebind.test/r', { port });
    assert.equal(res.status, 200);
    assert.equal(flips, 1, 'DNS flipped to private between check and connect');
    assert.deepEqual(state.dials, [{ ip: PUBLIC_IP, port: 80 }], 'connected to the checked public IP only');
    assert.deepEqual(state.dnsCalls, ['rebind.test'], 'only the gateway resolved, once');
    const again = await proxyGet('http://rebind.test/r', { port });
    assert.equal(again.status, 403, 'next request sees the private answer and is refused');
    assert.equal(again.headers['x-eaagp-egress'], 'EGRESS_DNS_PRIVATE_IP_DENIED');
  } finally {
    dnsTable.set('rebind.test', [PUBLIC_IP]);
  }
});

test('CONNECT to allowed host:443 tunnels to pinnedIp', async () => {
  reset();
  const res = await proxyConnect('allowed.test:443');
  assert.equal(res.status, 200);
  assert.equal(res.echoed, 'ping');
  assert.deepEqual(state.dials, [{ ip: PUBLIC_IP, port: 443 }]);
  assert.equal(audits()[0].args[4], true);
});

test('CONNECT to denied host or non-443 port is refused; port check happens before any gateway call', async () => {
  reset();
  let res = await proxyConnect('evil.test:443');
  assert.equal(res.status, 403);
  res = await proxyConnect('allowed.test:8443');
  assert.equal(res.status, 403);
  assert.equal(res.headers['x-eaagp-egress'], 'GW_EGRESS_PORT_DENIED');
  assert.equal(audits().length, 1, 'only the evil.test check reached the gateway');
  assert.equal(state.dials.length, 0);
});

test('plain HTTP to non-80 port is refused without a gateway call', async () => {
  reset();
  const res = await proxyGet('http://allowed.test:8080/');
  assert.equal(res.status, 403);
  assert.equal(audits().length, 0);
});

test('fail-closed: gateway audit failure (503) → proxy 503, not dialed', async () => {
  reset();
  state.failAudit = true;
  try {
    const res = await proxyGet('http://allowed.test/');
    assert.equal(res.status, 503);
    assert.equal(res.headers['x-eaagp-egress'], 'GATEWAY_AUDIT_UNAVAILABLE');
    assert.equal(state.dials.length, 0);
  } finally { state.failAudit = false; }
});

test('fail-closed: proxy without gateway credentials is refused (gateway 401 → proxy 503)', async () => {
  reset();
  const proxy = makeProxy({ token: null });
  servers.push(proxy);
  const port = await listen(proxy);
  const res = await proxyGet('http://allowed.test/', { port });
  assert.equal(res.status, 503);
  assert.equal(res.headers['x-eaagp-egress'], 'GATEWAY_HTTP_401');
  assert.equal(state.dials.length, 0);
});

test('fail-closed: gateway unreachable → proxy 503 for HTTP and CONNECT', async () => {
  reset();
  const closed = net.createServer();
  const deadPort = await listen(closed);
  await new Promise((r) => closed.close(() => r()));
  const proxy = makeProxy({ gatewayUrl: `http://127.0.0.1:${deadPort}` });
  servers.push(proxy);
  const port = await listen(proxy);
  const res = await proxyGet('http://allowed.test/', { port });
  assert.equal(res.status, 503);
  assert.equal(res.headers['x-eaagp-egress'], 'GW_EGRESS_GATEWAY_UNAVAILABLE');
  const tunnel = await proxyConnect('allowed.test:443', { port });
  assert.equal(tunnel.status, 503);
  assert.equal(state.dials.length, 0);
});

test('non-absolute request line is rejected (proxy is not an open reverse proxy)', async () => {
  reset();
  const res = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'GET', path: '/hello' }, (r) => { r.resume(); r.on('end', () => resolve(r)); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(res.statusCode, 400);
  assert.equal(audits().length, 0);
});

test('createEgressProxy refuses to start without a gateway URL', () => {
  assert.throws(() => createEgressProxy({}), /gatewayUrl is required/);
});
