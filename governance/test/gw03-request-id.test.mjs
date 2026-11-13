// TC-GW-03：网关 requestId 改用 crypto.randomUUID()，进程重启后不再重复。
// index.ts 有副作用（连库、listen、outbox），不能在测试里直接 import；本测试从 index.ts 源码中取出 Fastify 的 genReqId 配置，
// 用同一表达式构造网关 app（registerGateway + 内存 pool），经真实 HTTP 调用验证：
//   UUID 格式；多次请求互不相同；两次独立启动的 app 实例（及两个独立子进程）之间不撞号；
//   authz_log.data_scope.requestId 与响应 requestId 一致；egress/check 各分支返回新格式；请求头不能透传 requestId。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import Fastify from 'fastify';
import { registerGateway } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INDEX_SRC = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const PUBLIC_IP = '93.184.216.34';
const previousAuthDisabled = process.env.AUTH_DISABLED;

const policy = normalizePolicy({
  egress: { default: 'deny', allow: [PUBLIC_IP], deny: ['*.blocked.test'] },
  mcp: { default: 'deny', allow: [] },
});

/** 从 index.ts 的 Fastify({...}) 调用中取出 genReqId 表达式（只认 `() => randomUUID()`）。 */
function genReqIdFromIndex() {
  const call = INDEX_SRC.match(/const app = Fastify\(\{([^\n]*)\}\);/);
  assert.ok(call, 'index.ts must create the app with Fastify({ ... }) on one line');
  const m = call[1].match(/genReqId:\s*(\(\)\s*=>\s*randomUUID\(\))/);
  assert.ok(m, 'index.ts Fastify options must set genReqId: () => randomUUID()');
  return { expr: m[1], options: call[1], fn: new Function('randomUUID', `return (${m[1]});`)(randomUUID) };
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

let genReqId;
let main;
before(async () => {
  process.env.AUTH_DISABLED = 'false';
  genReqId = genReqIdFromIndex().fn;
  main = await startApp({ genReqId });
});
after(async () => {
  await main.app.close();
  if (previousAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previousAuthDisabled;
});

test('index.ts：genReqId 为 randomUUID，未配置 requestIdHeader（不从请求头取值）', () => {
  const { options } = genReqIdFromIndex();
  assert.match(INDEX_SRC, /^import \{ randomUUID \} from 'node:crypto';$/m);
  assert.doesNotMatch(options, /requestIdHeader/);
  assert.doesNotMatch(INDEX_SRC, /requestIdHeader\s*:/);
  const ids = Array.from({ length: 1000 }, () => genReqId());
  ids.forEach((id) => assert.match(id, UUID_RE));
  assert.equal(new Set(ids).size, ids.length);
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
  const first = await runInstance({ genReqId: genReqIdFromIndex().fn });
  const second = await runInstance({ genReqId: genReqIdFromIndex().fn });
  [...first, ...second].forEach((id) => assert.match(id, UUID_RE));
  assert.equal(new Set([...first, ...second]).size, 40, 'no requestId may repeat across restarts');

  // 对照：不配置 genReqId（改动前的 index.ts）时，两个实例都从 req-1 开始，必然撞号。
  const oldFirst = await runInstance({});
  const oldSecond = await runInstance({});
  assert.equal(oldFirst[0], 'req-1');
  assert.deepEqual(oldFirst, oldSecond);
});

test('模拟进程重启：两个独立 node 子进程用同一 genReqId 表达式生成的 requestId 不相交', () => {
  const { expr } = genReqIdFromIndex();
  const script = `const { randomUUID } = require('node:crypto'); const g = ${expr}; `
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
