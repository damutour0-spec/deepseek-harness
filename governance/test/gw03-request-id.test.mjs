// TC-GW-03：网关 requestId 改用 crypto.randomUUID()，进程重启后不再重复。
// index.ts 有副作用（连库、listen、outbox），不能在测试里直接 import 模块顶层；本测试改从它导出的
// `buildGovernanceApp()` 生产装配取得 Fastify 实例的公开属性（`app.genReqId` / `app.initialConfig.requestIdHeader`），
// 不再用正则解析 index.ts 源码文本。拿生产实际使用的 requestId 生成器后，再在轻量 app（registerGateway + 内存 pool）
// 上经真实 HTTP 调用验证：
//   UUID 格式；多次请求互不相同；两次独立启动的 app 实例（及两个独立子进程）之间不撞号；
//   authz_log.data_scope.requestId 与响应 requestId 一致；egress/check 各分支返回新格式；请求头不能透传 requestId。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { spawnSync } from 'node:child_process';
import Fastify from 'fastify';
import { registerGateway } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PUBLIC_IP = '93.184.216.34';
const previousAuthDisabled = process.env.AUTH_DISABLED;

const policy = normalizePolicy({
  egress: { default: 'deny', allow: [PUBLIC_IP], deny: ['*.blocked.test'] },
  mcp: { default: 'deny', allow: [] },
});

/**
 * 从 `buildGovernanceApp()` 生产装配读取 requestId 配置。
 *
 * 不依赖源码文本：`app.genReqId` 是 Fastify 实际使用的生成器（公开 getter），
 * `app.initialConfig.requestIdHeader` 是 Fastify 校验后的只读初始配置。
 * 生产装配自己创建的 Fastify 实例带 logger/TLS 选项，但 server 未 listen，关闭即可；
 * 测试进程里 `isEntryPoint()` 为 false，import index.ts 不会建连接池/监听端口。
 */
async function productionRequestIdConfig() {
  const { buildGovernanceApp } = await import('../src/index.ts');
  const stubPool = {
    query: async () => ({ rows: [] }),
    connect: async () => { throw new Error('gw03-request-id: no database connection in this test'); },
  };
  const app = buildGovernanceApp(stubPool);
  try {
    return { genReqId: app.genReqId, requestIdHeader: app.initialConfig.requestIdHeader };
  } finally {
    await app.close();
  }
}

function makePool() {
  const pool = { calls: [], failAudit: false };
  pool.query = async (sql, args = []) => {
    pool.calls.push({ sql, args });
    if (sql.startsWith('INSERT INTO authz_log') && pool.failAudit) throw new Error('audit unavailable');
    return { rows: [] };
  };
  return pool;
}

async function startApp(fastifyOptions) {
  const pool = makePool();
  const app = Fastify({ logger: false, ...fastifyOptions });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerGateway(app, pool, { policy, dnsLookup: async () => [] });
  await app.listen({ port: 0, host: '127.0.0.1' });
  return { app, pool, baseUrl: `http://127.0.0.1:${app.server.address().port}` };
}

const SERVICE = { serviceId: 'flt', serviceTenantId: 'plant-a' };
async function call(target, path, body, { auth = SERVICE, headers = {} } = {}) {
  target.pool.calls.length = 0;
  const h = { 'content-type': 'application/json', ...headers };
  if (auth) h['x-test-auth'] = JSON.stringify(auth);
  const res = await fetch(`${target.baseUrl}${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const json = await res.json();
  const audits = target.pool.calls.filter((c) => c.sql.startsWith('INSERT INTO authz_log'));
  return { status: res.status, body: json, audits, requestId: json.requestId ?? json.error?.requestId };
}
const auditRid = (a) => JSON.parse(a.args[3]).requestId;

let productionConfig;
let main;
before(async () => {
  process.env.AUTH_DISABLED = 'false';
  productionConfig = await productionRequestIdConfig();
  main = await startApp({ genReqId: productionConfig.genReqId });
});
after(async () => {
  await main.app.close();
  if (previousAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previousAuthDisabled;
});

test('生产装配：genReqId 为 randomUUID，未配置 requestIdHeader（不从请求头取值）', () => {
  assert.equal(typeof productionConfig.genReqId, 'function');
  assert.equal(productionConfig.requestIdHeader, false, 'Fastify requestIdHeader must stay disabled');
  const ids = Array.from({ length: 1000 }, () => productionConfig.genReqId());
  ids.forEach((id) => assert.match(id, UUID_RE));
  assert.equal(new Set(ids).size, ids.length);
  // 请求头不能决定 requestId：带 request-id / x-request-id 也必须是新 UUID（生产未启用 requestIdHeader）。
  const fromHeaders = productionConfig.genReqId({ headers: { 'request-id': 'req-1', 'x-request-id': 'attacker-chosen-id' } });
  assert.match(fromHeaders, UUID_RE);
  assert.notEqual(fromHeaders, 'req-1');
  assert.notEqual(fromHeaders, 'attacker-chosen-id');
});

test('egress/check 放行：requestId 为 UUID，且与 authz_log.data_scope.requestId 一致', async () => {
  const r = await call(main, '/gateway/egress/check', { host: PUBLIC_IP });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.allowed, true);
  assert.match(r.body.requestId, UUID_RE);
  assert.equal(r.audits.length, 1);
  assert.equal(auditRid(r.audits[0]), r.body.requestId);
});

test('egress/check 拒绝 / 审计失败 / 缺目标：requestId 均为 UUID；写审计的分支与 authz_log 一致', async () => {
  const denied = await call(main, '/gateway/egress/check', { host: 'x.blocked.test' });
  assert.equal(denied.status, 403);
  assert.match(denied.requestId, UUID_RE);
  assert.equal(auditRid(denied.audits[0]), denied.requestId);

  const crossTenant = await call(main, '/gateway/egress/check', { host: PUBLIC_IP, tenantId: 'plant-b' });
  assert.equal(crossTenant.status, 403);
  assert.equal(crossTenant.body.error.code, 'TENANT_ACCESS_DENIED');
  assert.match(crossTenant.requestId, UUID_RE);
  assert.equal(auditRid(crossTenant.audits[0]), crossTenant.requestId);

  main.pool.failAudit = true;
  try {
    const unavailable = await call(main, '/gateway/egress/check', { host: PUBLIC_IP });
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.body.error.code, 'GATEWAY_AUDIT_UNAVAILABLE');
    assert.match(unavailable.requestId, UUID_RE);
  } finally { main.pool.failAudit = false; }

  const missing = await call(main, '/gateway/egress/check', {});
  assert.equal(missing.status, 400);
  assert.match(missing.requestId, UUID_RE);
});

test('POST /gateway/rules 拒绝：响应 requestId 与 authz_log 一致', async () => {
  const r = await call(main, '/gateway/rules', { resource: 'tenant:plant-a:x' },
    { auth: { userId: 'bob', roles: ['operator'], tenantIds: ['plant-a'] } });
  assert.equal(r.status, 403);
  assert.match(r.requestId, UUID_RE);
  assert.equal(r.audits.length, 1);
  assert.equal(auditRid(r.audits[0]), r.requestId);
});

test('多次请求的 requestId 各不相同（50 次，混合分支）', async () => {
  const ids = [];
  for (let i = 0; i < 50; i += 1) {
    const body = i % 3 === 0 ? { host: PUBLIC_IP } : i % 3 === 1 ? { host: 'x.blocked.test' } : {};
    const r = await call(main, '/gateway/egress/check', body);
    assert.match(r.requestId, UUID_RE);
    if (r.audits.length) assert.equal(auditRid(r.audits[0]), r.requestId);
    ids.push(r.requestId);
  }
  assert.equal(new Set(ids).size, ids.length);
});

test('模拟进程重启：两次独立启动的 app 实例之间不撞号（对照：Fastify 默认 req-N 会撞号）', async () => {
  const runInstance = async (opts) => {
    const inst = await startApp(opts);
    try {
      const ids = [];
      for (let i = 0; i < 20; i += 1) ids.push((await call(inst, '/gateway/egress/check', { host: PUBLIC_IP })).requestId);
      return ids;
    } finally { await inst.app.close(); }
  };
  const first = await runInstance({ genReqId: productionConfig.genReqId });
  const second = await runInstance({ genReqId: productionConfig.genReqId });
  [...first, ...second].forEach((id) => assert.match(id, UUID_RE));
  assert.equal(new Set([...first, ...second]).size, 40, 'no requestId may repeat across restarts');

  // 对照：不配置 genReqId（改动前的 index.ts）时，两个实例都从 req-1 开始，必然撞号。
  const oldFirst = await runInstance({});
  const oldSecond = await runInstance({});
  assert.equal(oldFirst[0], 'req-1');
  assert.deepEqual(oldFirst, oldSecond);
});

test('模拟进程重启：两个独立 node 子进程用同一生产 genReqId 生成的 requestId 不相交', () => {
  // 用生产实际使用的生成器函数源码构造子进程（未启用 requestIdHeader 时即 `()=>randomUUID()`）。
  const expr = String(productionConfig.genReqId);
  const script = `const { randomUUID } = require('node:crypto'); const g = (${expr}); `
    + 'const out = []; for (let i = 0; i < 2000; i++) out.push(g()); process.stdout.write(JSON.stringify(out));';
  const runs = [0, 1].map(() => {
    const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  });
  const all = [...runs[0], ...runs[1]];
  all.forEach((id) => assert.match(id, UUID_RE));
  assert.equal(new Set(all).size, 4000);
});

test('请求头 request-id / x-request-id 不会被透传为 requestId（requestIdHeader 未启用）', async () => {
  const r = await call(main, '/gateway/egress/check', { host: PUBLIC_IP },
    { headers: { 'request-id': 'req-1', 'x-request-id': 'attacker-chosen-id' } });
  assert.equal(r.status, 200);
  assert.match(r.body.requestId, UUID_RE);
  assert.notEqual(r.body.requestId, 'req-1');
  assert.notEqual(r.body.requestId, 'attacker-chosen-id');
});
