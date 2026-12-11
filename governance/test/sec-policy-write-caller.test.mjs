// TC-SEC-07（P0，SEC，2026-11-13，按 Manager 19:18 裁定）：POST /policy 一期只允许平台 admin 写入，
// 允许和拒绝都写 authz_log（action=sec.policy.write）；允许审计与 INSERT 同一事务，审计失败 503 回滚。
// AUTH_DISABLED 下跳过调用者身份检查（跟随 requireTenantAdmin / TC-SEC-06），审计与 fail-closed 仍然生效。
// 真实 PostgreSQL（embedded-postgres），数据库端口和 HTTP 端口均为动态端口，数据目录按 pid 独立、非持久。
// 全量运行请加 --test-concurrency=1。
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Pool } from 'pg';
import { registerPolicy } from '../src/policy.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_sec_policy_write_caller_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;
const faults = { allowAudit: false, connect: false };
const POLICY_WRITE_ACTION = 'sec.policy.write';

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close((e) => (e ? reject(e) : resolve(port))); });
  });
}

const wrap = (target) => async (sql, args) => {
  if (faults.allowAudit && /^INSERT INTO authz_log/.test(sql) && Array.isArray(args) && args[4] === true) throw new Error('audit down');
  if (faults.denyAudit && /^INSERT INTO authz_log/.test(sql) && Array.isArray(args) && args[4] === false) throw new Error('deny audit down');
  return target.query(sql, args);
};

before(async () => {
  try {
    process.env.AUTH_DISABLED = 'false';
    const port = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: join(HERE, `../.pgdata-test-sec-policy-write-caller-${process.pid}`),
      user: USER, password: PASS, port, persistent: false,
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 4 });
    await rawPool.query(`CREATE TABLE policy (
      id BIGSERIAL PRIMARY KEY, subject TEXT NOT NULL, resource TEXT NOT NULL, action TEXT NOT NULL,
      data_scope TEXT, effect TEXT NOT NULL DEFAULT 'allow')`);
    await rawPool.query(`CREATE TABLE authz_log (
      id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, resource TEXT NOT NULL, action TEXT NOT NULL,
      data_scope TEXT, allowed BOOLEAN NOT NULL, when_ts TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const pool = {
      query: wrap(rawPool),
      connect: async () => {
        if (faults.connect) throw new Error('connect down');
        const client = await rawPool.connect();
        return { query: wrap(client), release: () => client.release() };
      },
    };
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      const raw = req.headers['x-test-auth'];
      if (typeof raw === 'string') req.auth = JSON.parse(raw);
    });
    registerPolicy(app, pool);
    await app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  } catch (error) {
    process.exitCode = 1;
    throw error;
  }
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
});

beforeEach(() => {
  process.env.AUTH_DISABLED = 'false';
  faults.allowAudit = false;
  faults.connect = false;
  faults.denyAudit = false;
});

const platform = { userId: 'root', roles: ['admin'] };
const sample = { subject: 'operator', resource: 'asset:demo', action: 'read' };

async function writePolicy(auth, body = sample) {
  const headers = { 'content-type': 'application/json' };
  if (auth) headers['x-test-auth'] = JSON.stringify(auth);
  const res = await fetch(`${baseUrl}/policy`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function policyCount() {
  return (await rawPool.query('SELECT count(*)::int AS n FROM policy')).rows[0].n;
}

async function logsForPolicy() {
  return (await rawPool.query('SELECT * FROM authz_log WHERE action=$1 ORDER BY id', [POLICY_WRITE_ACTION])).rows;
}

async function assertDeny(res, status, code) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.requestId);
  const logs = await logsForPolicy();
  const last = logs.at(-1);
  assert.ok(last, 'deny must write authz_log');
  assert.equal(last.allowed, false);
  assert.equal(last.action, POLICY_WRITE_ACTION);
  assert.equal(JSON.parse(last.data_scope).reason, code);
  return last;
}

test('平台管理员：允许写入策略，写 allow 审计（sec.policy.write）', async () => {
  const before = await policyCount();
  const res = await writePolicy(platform, { ...sample, dataScope: 't1' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.subject, 'operator');
  assert.equal(res.body.resource, 'asset:demo');
  assert.equal(res.body.action, 'read');
  assert.equal(res.body.effect, 'allow');
  assert.equal(await policyCount(), before + 1);
  const logs = await logsForPolicy();
  const last = logs.at(-1);
  assert.equal(last.allowed, true);
  assert.equal(last.user_id, 'root');
  assert.equal(last.action, POLICY_WRITE_ACTION);
  assert.equal(last.resource, `policy:${res.body.id}`);
  const scope = JSON.parse(last.data_scope);
  assert.equal(scope.reason, 'PLATFORM_ADMIN');
  assert.match(scope.requestId, /^req-[0-9a-z]+$/, 'allow 审计应记录 Fastify 分配的 requestId（非空，且不是兜底值 policy）');
  assert.equal(scope.dataScope.subject, 'operator');
  assert.equal(scope.dataScope.policyId, res.body.id);
});

test('非平台 admin（operator / tenant-admin / 无角色）：403 AUTHZ_DENIED，写拒绝审计，不写策略行', async () => {
  const before = await policyCount();
  for (const auth of [
    { userId: 'op', roles: ['operator'] },
    { userId: 'ta', roles: ['tenant-admin'] },
    { userId: 'nobody', roles: [] },
  ]) {
    await assertDeny(await writePolicy(auth), 403, 'AUTHZ_DENIED');
  }
  assert.equal(await policyCount(), before);
});

test('未认证：401 HUMAN_IDENTITY_REQUIRED，写拒绝审计', async () => {
  const before = await policyCount();
  await assertDeny(await writePolicy(null), 401, 'HUMAN_IDENTITY_REQUIRED');
  assert.equal(await policyCount(), before);
});

test('节点 / 服务身份：403 POLICY_WRITE_HUMAN_ONLY，写拒绝审计', async () => {
  const before = await policyCount();
  await assertDeny(await writePolicy({ nodeId: 'n1', tenantId: 't1' }), 403, 'POLICY_WRITE_HUMAN_ONLY');
  await assertDeny(await writePolicy({ serviceId: 'sec', serviceTenantId: 't1' }), 403, 'POLICY_WRITE_HUMAN_ONLY');
  assert.equal(await policyCount(), before);
});

test('平台 admin 角色名大小写 / 空白变体可以写入', async () => {
  const before = await policyCount();
  for (const roles of [['Admin'], [' ADMIN '], ['AdMiN']]) {
    const res = await writePolicy({ userId: 'root', roles }, { subject: 'op', resource: `r-${roles[0].trim()}`, action: 'read' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  assert.equal(await policyCount(), before + 3);
});

test('缺 subject / resource / action：在通过调用者校验后返回 400 POLICY_WRITE_INVALID，写拒绝审计', async () => {
  const before = await policyCount();
  await assertDeny(await writePolicy(platform, { resource: 'r', action: 'read' }), 400, 'POLICY_WRITE_INVALID');
  await assertDeny(await writePolicy(platform, { subject: 'op', action: 'read' }), 400, 'POLICY_WRITE_INVALID');
  await assertDeny(await writePolicy(platform, { subject: 'op', resource: 'r' }), 400, 'POLICY_WRITE_INVALID');
  // 判定顺序：非平台 admin 即使缺字段也先得 403
  await assertDeny(await writePolicy({ userId: 'op', roles: ['operator'] }, {}), 403, 'AUTHZ_DENIED');
  assert.equal(await policyCount(), before);
});

test('允许审计写失败：503 AUTHZ_AUDIT_UNAVAILABLE，策略表无残留', async () => {
  const before = await policyCount();
  faults.allowAudit = true;
  const res = await writePolicy(platform, { subject: 'op', resource: 'audit-fail', action: 'read' });
  faults.allowAudit = false;
  assert.equal(res.status, 503, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'AUTHZ_AUDIT_UNAVAILABLE');
  assert.ok(res.body.error.requestId);
  assert.equal(await policyCount(), before);
  const allows = (await logsForPolicy()).filter((l) => l.allowed === true && JSON.parse(l.data_scope).dataScope?.resource === 'audit-fail');
  assert.equal(allows.length, 0);
});

test('AUTH_DISABLED=true：调用者身份检查被跳过，非平台 admin / 未认证也可写入，并写 allow 审计', async () => {
  process.env.AUTH_DISABLED = 'true';
  const before = await policyCount();
  const asOp = await writePolicy({ userId: 'op', roles: ['operator'] }, { subject: 'op', resource: 'ad-skip-op', action: 'read' });
  assert.equal(asOp.status, 200, JSON.stringify(asOp.body));
  const asAnon = await writePolicy(null, { subject: 'op', resource: 'ad-skip-anon', action: 'read' });
  assert.equal(asAnon.status, 200, JSON.stringify(asAnon.body));
  assert.equal(await policyCount(), before + 2);
  const logs = await logsForPolicy();
  const lastTwo = logs.slice(-2);
  assert.ok(lastTwo.every((l) => l.allowed === true && l.action === POLICY_WRITE_ACTION));
  process.env.AUTH_DISABLED = 'false';
  await assertDeny(await writePolicy({ userId: 'op', roles: ['operator'] }, { subject: 'op', resource: 'ad-off', action: 'read' }), 403, 'AUTHZ_DENIED');
});

test('AUTH_DISABLED=true：审计与 fail-closed 仍然生效（allow 审计失败 → 503，策略表无残留）', async () => {
  process.env.AUTH_DISABLED = 'true';
  const before = await policyCount();
  faults.allowAudit = true;
  const res = await writePolicy({ userId: 'op', roles: ['operator'] }, { subject: 'op', resource: 'ad-audit-fail', action: 'read' });
  faults.allowAudit = false;
  assert.equal(res.status, 503, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'AUTHZ_AUDIT_UNAVAILABLE');
  assert.equal(await policyCount(), before);
});

// TC-SEC-08（Manager 2026-11-14 00:03）
test('pool.connect() 失败：503 AUTHZ_AUDIT_UNAVAILABLE（fail-closed），不写策略行、不写 allow 审计；AUTH_DISABLED 下同样生效', async () => {
  for (const authDisabled of ['false', 'true']) {
    process.env.AUTH_DISABLED = authDisabled;
    const before = await policyCount();
    const allowsBefore = (await logsForPolicy()).filter((l) => l.allowed === true).length;
    faults.connect = true;
    const res = await writePolicy(platform, { subject: 'op', resource: `connect-fail-${authDisabled}`, action: 'read' });
    faults.connect = false;
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHZ_AUDIT_UNAVAILABLE');
    assert.match(res.body.error.requestId, /^req-[0-9a-z]+$/);
    assert.equal(await policyCount(), before);
    assert.equal((await logsForPolicy()).filter((l) => l.allowed === true).length, allowsBefore);
  }
});

test('effect 只允许 allow / deny（trim 后）；缺省 / null / 空白默认 allow', async () => {
  const cases = [
    [undefined, 'allow'], [null, 'allow'], ['', 'allow'], ['   ', 'allow'],
    ['allow', 'allow'], ['deny', 'deny'], [' deny ', 'deny'], ['\tallow\n', 'allow'],
  ];
  for (const [i, [input, expected]] of cases.entries()) {
    const body = { subject: 'op', resource: `effect-ok-${i}`, action: 'read' };
    if (input !== undefined) body.effect = input;
    const res = await writePolicy(platform, body);
    assert.equal(res.status, 200, `${JSON.stringify(input)} → ${JSON.stringify(res.body)}`);
    assert.equal(res.body.effect, expected);
    const row = (await rawPool.query('SELECT effect FROM policy WHERE id=$1', [res.body.id])).rows[0];
    assert.equal(row.effect, expected);
  }
});

test('effect 非 allow / deny：400 POLICY_WRITE_INVALID，写拒绝审计，不写策略行；调用者校验仍先于参数校验', async () => {
  const before = await policyCount();
  for (const effect of ['maybe', 'ALLOW', 'Deny', 'allow,deny', 0, 1, true, ['allow'], { v: 'allow' }]) {
    const last = await assertDeny(await writePolicy(platform, { subject: 'op', resource: 'effect-bad', action: 'read', effect }), 400, 'POLICY_WRITE_INVALID');
    assert.equal(last.user_id, 'root');
  }
  // 判定顺序：非平台 admin / 未认证 / 节点身份带非法 effect，仍先得调用者错误码
  await assertDeny(await writePolicy({ userId: 'op', roles: ['operator'] }, { subject: 'op', resource: 'r', action: 'read', effect: 'maybe' }), 403, 'AUTHZ_DENIED');
  await assertDeny(await writePolicy(null, { subject: 'op', resource: 'r', action: 'read', effect: 'maybe' }), 401, 'HUMAN_IDENTITY_REQUIRED');
  await assertDeny(await writePolicy({ nodeId: 'n1', tenantId: 't1' }, { subject: 'op', resource: 'r', action: 'read', effect: 'maybe' }), 403, 'POLICY_WRITE_HUMAN_ONLY');
  // AUTH_DISABLED：跳过调用者校验，但参数校验与拒绝审计仍然生效
  process.env.AUTH_DISABLED = 'true';
  await assertDeny(await writePolicy(null, { subject: 'op', resource: 'r', action: 'read', effect: 'maybe' }), 400, 'POLICY_WRITE_INVALID');
  process.env.AUTH_DISABLED = 'false';
  assert.equal(await policyCount(), before);
});

// TC-SEC-08（Manager 2026-11-14 00:19 裁定 A）：拒绝审计在事务外写，写失败不吞掉拒绝，仍返回原拒绝码，且不写策略行。
test('拒绝审计写入失败：仍返回原拒绝码（403 / 401 / 400），不写策略行、不写审计行；AUTH_DISABLED 下参数拒绝同样如此', async () => {
  const cases = [
    [{ nodeId: 'n1', tenantId: 't1' }, { subject: 'op', resource: 'deny-audit-node', action: 'read' }, 403, 'POLICY_WRITE_HUMAN_ONLY', 'false'],
    [{ serviceId: 'sec', serviceTenantId: 't1' }, { subject: 'op', resource: 'deny-audit-svc', action: 'read' }, 403, 'POLICY_WRITE_HUMAN_ONLY', 'false'],
    [{ userId: 'op', roles: ['operator'] }, { subject: 'op', resource: 'deny-audit-op', action: 'read' }, 403, 'AUTHZ_DENIED', 'false'],
    [null, { subject: 'op', resource: 'deny-audit-anon', action: 'read' }, 401, 'HUMAN_IDENTITY_REQUIRED', 'false'],
    [platform, { resource: 'deny-audit-missing', action: 'read' }, 400, 'POLICY_WRITE_INVALID', 'false'],
    [platform, { subject: 'op', resource: 'deny-audit-effect', action: 'read', effect: 'maybe' }, 400, 'POLICY_WRITE_INVALID', 'false'],
    [null, { subject: 'op', resource: 'deny-audit-ad', action: 'read', effect: 'maybe' }, 400, 'POLICY_WRITE_INVALID', 'true'],
  ];
  for (const [auth, body, status, code, authDisabled] of cases) {
    process.env.AUTH_DISABLED = authDisabled;
    const before = await policyCount();
    const logsBefore = (await logsForPolicy()).length;
    faults.denyAudit = true;
    const res = await writePolicy(auth, body);
    faults.denyAudit = false;
    assert.equal(res.status, status, `${code}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, code);
    assert.match(res.body.error.requestId, /^req-[0-9a-z]+$/);
    assert.equal(await policyCount(), before, `${code}: policy 表不得出现新行`);
    assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM policy WHERE resource=$1', [body.resource])).rows[0].n, 0);
    assert.equal((await logsForPolicy()).length, logsBefore, `${code}: 拒绝审计写失败，不应有审计行`);
  }
  process.env.AUTH_DISABLED = 'false';
});
