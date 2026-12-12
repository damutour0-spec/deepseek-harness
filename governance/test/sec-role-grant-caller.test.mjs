// TC-SEC-06（P0，SEC，2026-11-13，按 Manager 19:18 / 19:23 / 19:26 裁定）：POST /roles/assign 只允许平台 admin 授予、禁止自授、
// 目标用户校验与 allow 审计同事务 fail-closed + PUT /auth/users/:userId/tenants/:tenantId 成员侧方案 C
// + 授予 / 加入成员对同一 userId 的 pg_advisory_xact_lock 串行化。
// AUTH_DISABLED 下跳过调用者身份检查（跟随 requireTenantAdmin），单租户 / 自授 / 目标有效性 / 审计与事务仍生效。
// 真实 PostgreSQL（embedded-postgres），数据库端口和 HTTP 端口均为动态端口，数据目录按 pid 独立、非持久。
// 只建本测试需要的表（结构取自 db/schema.sql、migration-v31-detailed2、migration-v31-tenant-authz），不执行 db/migrations.mjs。
// 全量运行请加 --test-concurrency=1。
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Pool } from 'pg';
import { registerPolicy, SINGLE_TENANT_GRANT_CODE } from '../src/policy.ts';
import { registerAuth } from '../src/auth.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_sec_role_grant_caller_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;
const faults = { allowAudit: false, denyAudit: false, membershipRead: false, delayAfterMembershipReadMs: 0 };
const serverLogs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close((e) => (e ? reject(e) : resolve(port))); });
  });
}

const MEMBERSHIP_READ = /FROM user_tenants ut\s+JOIN tenants t/;
const wrap = (target) => async (sql, args) => {
  if (faults.allowAudit && /^INSERT INTO authz_log/.test(sql) && Array.isArray(args) && args[4] === true) throw new Error('audit down');
  if (faults.denyAudit && /^INSERT INTO authz_log/.test(sql) && Array.isArray(args) && args[4] === false) throw new Error('deny audit down');
  if (faults.membershipRead && MEMBERSHIP_READ.test(sql)) throw new Error('membership lookup down');
  const result = await target.query(sql, args);
  if (faults.delayAfterMembershipReadMs && MEMBERSHIP_READ.test(sql)) await sleep(faults.delayAfterMembershipReadMs);
  return result;
};

before(async () => {
  try {
    process.env.AUTH_DISABLED = 'false';
    const port = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: join(HERE, `../.pgdata-test-sec-role-grant-caller-${process.pid}`),
      user: USER, password: PASS, port, persistent: false,
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
    await rawPool.query(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, status TEXT NOT NULL DEFAULT 'active')`);
    await rawPool.query(`CREATE TABLE tenants (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT, status TEXT NOT NULL DEFAULT 'active')`);
    await rawPool.query(`CREATE TABLE user_tenants (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      is_default BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, tenant_id))`);
    await rawPool.query(`CREATE UNIQUE INDEX idx_user_tenants_default ON user_tenants(user_id) WHERE is_default`);
    await rawPool.query(`CREATE TABLE role_assignment (user_id TEXT NOT NULL, role TEXT NOT NULL, tenant_id TEXT, PRIMARY KEY (user_id, role))`);
    await rawPool.query(`CREATE TABLE authz_log (
      id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, resource TEXT NOT NULL, action TEXT NOT NULL,
      data_scope TEXT, allowed BOOLEAN NOT NULL, when_ts TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await rawPool.query(`INSERT INTO tenants (id, code) VALUES ('t1','t1'), ('t2','t2')`);
    const pool = {
      query: wrap(rawPool),
      connect: async () => {
        const client = await rawPool.connect();
        return { query: wrap(client), release: () => client.release() };
      },
    };
    app = Fastify({ logger: { level: 'error', stream: { write: (line) => serverLogs.push(JSON.parse(line)) } } });
    app.addHook('onRequest', async (req) => {
      const raw = req.headers['x-test-auth'];
      if (typeof raw === 'string') req.auth = JSON.parse(raw);
    });
    registerPolicy(app, pool);
    registerAuth(app, pool);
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
  faults.denyAudit = false;
  faults.membershipRead = false;
  faults.delayAfterMembershipReadMs = 0;
});

let seq = 0;
/** 新建用户，并加入给定租户（第一个为默认租户）。 */
async function user(tenants, roles = []) {
  seq += 1;
  const id = `u${seq}`;
  await rawPool.query('INSERT INTO users (id, name) VALUES ($1,$1)', [id]);
  for (const [i, t] of tenants.entries()) {
    await rawPool.query('INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ($1,$2,$3)', [id, t, i === 0]);
  }
  for (const r of roles) await rawPool.query('INSERT INTO role_assignment (user_id, role) VALUES ($1,$2)', [id, r]);
  return id;
}

async function http(method, path, auth, body) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) headers['x-test-auth'] = JSON.stringify(auth);
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const assign = (auth, userId, role) => http('POST', '/roles/assign', auth, { userId, role });
const join_ = (auth, userId, tenantId) => http('PUT', `/auth/users/${userId}/tenants/${tenantId}`, auth, {});

async function rolesOf(id) {
  return (await rawPool.query('SELECT role FROM role_assignment WHERE user_id=$1 ORDER BY role', [id])).rows.map((r) => r.role);
}
async function tenantsOf(id) {
  return (await rawPool.query('SELECT tenant_id FROM user_tenants WHERE user_id=$1 ORDER BY tenant_id', [id])).rows.map((r) => r.tenant_id);
}
async function logsFor(resource) {
  return (await rawPool.query('SELECT * FROM authz_log WHERE resource=$1 ORDER BY id', [resource])).rows;
}

const platform = { userId: 'root', roles: ['admin'], tenantIds: ['t1'] };

async function assertDeny(res, status, code, resource, action = 'sec.role.grant') {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.requestId);
  const logs = await logsFor(resource);
  const last = logs.at(-1);
  assert.ok(last, 'deny must write authz_log');
  assert.equal(last.allowed, false);
  assert.equal(last.action, action);
  assert.equal(JSON.parse(last.data_scope).reason, code);
  return last;
}

async function assertAllowAudit(resource, reason, actor) {
  const logs = await logsFor(resource);
  const last = logs.at(-1);
  assert.ok(last, 'allow must write authz_log');
  assert.equal(last.allowed, true);
  assert.equal(last.action, 'sec.role.grant');
  assert.equal(last.user_id, actor);
  assert.equal(JSON.parse(last.data_scope).reason, reason);
  return last;
}

// ---------- 允许分支 ----------

test('平台管理员：可给他人授予任意角色（含 admin），写 allow 审计；重复授予同样写审计', async () => {
  const target = await user(['t1']);
  for (const role of ['operator', 'admin', 'sec-breakglass']) {
    const res = await assign(platform, target, role);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await assertAllowAudit(`role_assignment:${target}`, 'PLATFORM_ADMIN', 'root');
  }
  assert.deepEqual(await rolesOf(target), ['admin', 'operator', 'sec-breakglass']);
  const again = await assign(platform, target, 'operator');
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, { note: 'already-assigned' });
  const last = await assertAllowAudit(`role_assignment:${target}`, 'PLATFORM_ADMIN', 'root');
  assert.equal(JSON.parse(last.data_scope).dataScope.alreadyAssigned, true);
});

test('角色名归一化：INSERT 用与校验一致的去首尾空白后的值；不转小写（下游角色匹配区分大小写）', async () => {
  const target = await user(['t1']);
  const res = await assign(platform, target, '  operator\t ');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.role, 'operator');
  const mixed = await assign(platform, target, ' Sec-Responder ');
  assert.equal(mixed.status, 200, JSON.stringify(mixed.body));
  assert.equal(mixed.body.role, 'Sec-Responder');
  // 不依赖数据库排序规则（Windows 默认排序与 Linux C locale 对大小写顺序不同）
  const held = await rolesOf(target);
  assert.equal(held.length, 2);
  assert.ok(held.includes('operator') && held.includes('Sec-Responder'), JSON.stringify(held));
  const scoped = await user(['t1']);
  assert.equal((await assign(platform, scoped, ' tenant-gateway-admin ')).status, 200);
  assert.deepEqual(await rolesOf(scoped), ['tenant-gateway-admin']);
  const blank = await user(['t1']);
  await assertDeny(await assign(platform, blank, '   '), 400, 'ROLE_GRANT_INVALID', `role_assignment:${blank}`);
});

test('AUTHZ_AUDIT_UNAVAILABLE：allow 审计写失败 → 503，整体回滚，role_assignment 无残留（含方案 C 角色）', async () => {
  for (const role of ['operator', 'tenant-gateway-admin']) {
    const target = await user(['t1']);
    const before = (await rawPool.query('SELECT count(*)::int AS n FROM role_assignment')).rows[0].n;
    faults.allowAudit = true;
    const res = await assign(platform, target, role);
    faults.allowAudit = false;
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHZ_AUDIT_UNAVAILABLE');
    const rows = (await rawPool.query('SELECT * FROM role_assignment WHERE user_id=$1', [target])).rows;
    assert.deepEqual(rows, [], 'role_assignment must not keep the grant');
    assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM role_assignment')).rows[0].n, before);
    assert.equal((await logsFor(`role_assignment:${target}`)).filter((l) => l.allowed).length, 0, 'no allow audit without grant');
  }
});

// ---------- 拒绝分支 ----------

test('tenant-admin / tenant-gateway-admin 不具备授予权（一期只允许平台 admin）：403 AUTHZ_DENIED 并写审计', async () => {
  const target = await user(['t1']);
  for (const granterRole of ['tenant-admin', 'tenant-gateway-admin']) {
    for (const role of ['operator', 'sec-responder', 'automation-operator', 'admin']) {
      await assertDeny(await assign({ userId: `g-${granterRole}`, roles: [granterRole], tenantIds: ['t1'] }, target, role), 403, 'AUTHZ_DENIED', `role_assignment:${target}`);
    }
  }
  assert.deepEqual(await rolesOf(target), []);
});

test('普通用户、无角色用户、未认证、节点 / 服务身份：拒绝并写审计', async () => {
  const target = await user(['t1']);
  const resource = `role_assignment:${target}`;
  await assertDeny(await assign({ userId: 'op', roles: ['operator', 'security-approver', 'sec-breakglass'], tenantIds: ['t1'] }, target, 'operator'), 403, 'AUTHZ_DENIED', resource);
  await assertDeny(await assign({ userId: 'nobody', roles: [], tenantIds: [] }, target, 'operator'), 403, 'AUTHZ_DENIED', resource);
  await assertDeny(await assign(null, target, 'operator'), 401, 'HUMAN_IDENTITY_REQUIRED', resource);
  await assertDeny(await assign({ nodeId: 'n1', tenantId: 't1' }, target, 'operator'), 403, 'ROLE_GRANT_HUMAN_ONLY', resource);
  await assertDeny(await assign({ serviceId: 'sec', serviceTenantId: 't1' }, target, 'operator'), 403, 'ROLE_GRANT_HUMAN_ONLY', resource);
  assert.deepEqual(await rolesOf(target), []);
});

test('任何角色都不能自授：平台管理员也不例外（大小写 / 空白变体同样）', async () => {
  await rawPool.query("INSERT INTO users (id, name) VALUES ('root','root') ON CONFLICT DO NOTHING");
  await rawPool.query("INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ('root','t1',true) ON CONFLICT DO NOTHING");
  for (const role of ['admin', 'operator', 'tenant-gateway-admin', 'sec-approver', 'custom-role']) {
    await assertDeny(await assign(platform, 'root', role), 403, 'ROLE_SELF_GRANT_FORBIDDEN', 'role_assignment:root');
  }
  await assertDeny(await assign(platform, ' ROOT ', 'operator'), 403, 'ROLE_SELF_GRANT_FORBIDDEN', 'role_assignment: ROOT ');
  await assertDeny(await assign({ userId: 'Root', roles: ['admin'] }, 'root', 'operator'), 403, 'ROLE_SELF_GRANT_FORBIDDEN', 'role_assignment:root');
  assert.deepEqual(await rolesOf('root'), []);
});

test('ROLE_GRANT_INVALID：目标用户不存在 / 非 active / 缺 userId 或 role → 400 并写拒绝审计', async () => {
  await assertDeny(await assign(platform, 'ghost', 'operator'), 400, 'ROLE_GRANT_INVALID', 'role_assignment:ghost');
  const left = await user(['t1']);
  await rawPool.query("UPDATE users SET status='left' WHERE id=$1", [left]);
  const log = await assertDeny(await assign(platform, left, 'operator'), 400, 'ROLE_GRANT_INVALID', `role_assignment:${left}`);
  assert.equal(JSON.parse(log.data_scope).dataScope.userStatus, 'left');
  await assertDeny(await assign(platform, undefined, 'operator'), 400, 'ROLE_GRANT_INVALID', 'role_assignment:unknown');
  // Manager 19:23：方案 C 角色缺 userId 也统一为 400（返回码变更，原为 403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED）。
  await assertDeny(await assign(platform, undefined, 'tenant-gateway-admin'), 400, 'ROLE_GRANT_INVALID', 'role_assignment:unknown');
  // 判定顺序：先调用者后参数——非平台 admin 即使参数缺失也先得 403。
  await assertDeny(await assign({ userId: 'op', roles: ['operator'] }, undefined, 'tenant-gateway-admin'), 403, 'AUTHZ_DENIED', 'role_assignment:unknown');
  await assertDeny(await assign(null, undefined, undefined), 401, 'HUMAN_IDENTITY_REQUIRED', 'role_assignment:unknown');
  const ok = await user(['t1']);
  await assertDeny(await http('POST', '/roles/assign', platform, { userId: ok }), 400, 'ROLE_GRANT_INVALID', `role_assignment:${ok}`);
  assert.deepEqual([...(await rolesOf('ghost')), ...(await rolesOf(left)), ...(await rolesOf(ok))], []);
});

test('读取成员资格失败：fail-closed 403 AUTHZ_DENIED，服务端日志带原因与 requestId，审计可写时写拒绝审计', async () => {
  for (const role of ['operator', 'tenant-gateway-admin']) {
    const target = await user(['t1']);
    serverLogs.length = 0;
    faults.membershipRead = true;
    const res = await assign(platform, target, role);
    faults.membershipRead = false;
    const log = await assertDeny(res, 403, 'AUTHZ_DENIED', `role_assignment:${target}`);
    assert.match(res.body.error.message, /lookup failed/);
    assert.equal(JSON.parse(log.data_scope).dataScope.lookupFailed, 'lookup');
    const entry = serverLogs.find((l) => l.reason === 'ROLE_GRANT_LOOKUP_FAILED');
    assert.ok(entry, JSON.stringify(serverLogs));
    assert.equal(entry.requestId, res.body.error.requestId);
    assert.equal(entry.targetUserId, target);
    assert.match(entry.err, /membership lookup down/);
    assert.deepEqual(await rolesOf(target), []);
  }
  // 审计也写不进去时：仍是 403 AUTHZ_DENIED（不吞掉拒绝），日志照写，role_assignment 无记录。
  const target = await user(['t1']);
  serverLogs.length = 0;
  faults.membershipRead = true;
  faults.denyAudit = true;
  const res = await assign(platform, target, 'tenant-gateway-admin');
  faults.membershipRead = false;
  faults.denyAudit = false;
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'AUTHZ_DENIED');
  assert.ok(serverLogs.some((l) => l.reason === 'ROLE_GRANT_LOOKUP_FAILED' && l.requestId === res.body.error.requestId));
  assert.equal((await logsFor(`role_assignment:${target}`)).length, 0);
  assert.deepEqual(await rolesOf(target), []);
});

test('方案 C 仍生效：平台管理员给多租户用户授予 tenant-gateway-admin 被拒（错误码沿用 TENANT_ADMIN_SINGLE_TENANT_REQUIRED）', async () => {
  const multi = await user(['t1', 't2']);
  await assertDeny(await assign(platform, multi, 'tenant-gateway-admin'), 403, SINGLE_TENANT_GRANT_CODE, `role_assignment:${multi}`);
  assert.deepEqual(await rolesOf(multi), []);
});

// ---------- 成员侧（auth.ts PUT） ----------

test('成员侧：持 tenant-gateway-admin / tenant-admin 的用户加入第二个 active 租户被拒，写审计（sec.membership.manage）', async () => {
  for (const role of ['tenant-gateway-admin', 'tenant-admin']) {
    const holder = await user(['t1'], [role]);
    const res = await join_(platform, holder, 't2');
    const log = await assertDeny(res, 403, SINGLE_TENANT_GRANT_CODE, `user_tenants:${holder}:t2`, 'sec.membership.manage');
    assert.equal(JSON.parse(log.data_scope).dataScope.activeTenantCountAfter, 2);
    assert.deepEqual(await tenantsOf(holder), ['t1']);
    // 重复加入本租户（只改 isDefault）不受影响
    const same = await join_(platform, holder, 't1');
    assert.equal(same.status, 200, JSON.stringify(same.body));
  }
  // 不持有租户级管理角色的用户照常加入
  const plain = await user(['t1'], ['operator']);
  const ok = await join_(platform, plain, 't2');
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(await tenantsOf(plain), ['t1', 't2']);
});

test('AUTH_DISABLED=true：调用者身份检查被跳过（跟随 requireTenantAdmin），非平台 admin / 未认证也可给他人授予', async () => {
  process.env.AUTH_DISABLED = 'true';
  const target = await user(['t1']);
  const asOperator = await assign({ userId: 'op', roles: ['operator'] }, target, 'operator');
  assert.equal(asOperator.status, 200, JSON.stringify(asOperator.body));
  const target2 = await user(['t1']);
  const asAnon = await assign(null, target2, 'operator');
  assert.equal(asAnon.status, 200, JSON.stringify(asAnon.body));
  assert.deepEqual(await rolesOf(target), ['operator']);
  assert.deepEqual(await rolesOf(target2), ['operator']);
  process.env.AUTH_DISABLED = 'false';
  const target3 = await user(['t1']);
  await assertDeny(await assign({ userId: 'op', roles: ['operator'] }, target3, 'operator'), 403, 'AUTHZ_DENIED', `role_assignment:${target3}`);
});

test('AUTH_DISABLED=true：禁止自授（含 dev 身份）仍然生效', async () => {
  process.env.AUTH_DISABLED = 'true';
  const dev = { userId: 'dev', roles: ['admin'] }; // 同 index.ts:72 注入的身份
  await assertDeny(await assign(dev, 'dev', 'admin'), 403, 'ROLE_SELF_GRANT_FORBIDDEN', 'role_assignment:dev');
  await assertDeny(await assign(dev, 'dev', 'operator'), 403, 'ROLE_SELF_GRANT_FORBIDDEN', 'role_assignment:dev');
  assert.deepEqual(await rolesOf('dev'), []);
});

test('AUTH_DISABLED=true：目标用户有效性仍然生效（不存在 / 非 active → 400）', async () => {
  process.env.AUTH_DISABLED = 'true';
  const dev = { userId: 'dev', roles: ['admin'] };
  await assertDeny(await assign(dev, 'ghost-ad', 'operator'), 400, 'ROLE_GRANT_INVALID', 'role_assignment:ghost-ad');
  const left = await user(['t1']);
  await rawPool.query("UPDATE users SET status='left' WHERE id=$1", [left]);
  // 身份检查已跳过，非平台 admin 调用时目标有效性仍生效
  await assertDeny(await assign({ userId: 'op', roles: ['operator'] }, left, 'operator'), 400, 'ROLE_GRANT_INVALID', `role_assignment:${left}`);
  assert.deepEqual([...(await rolesOf('ghost-ad')), ...(await rolesOf(left))], []);
});

test('AUTH_DISABLED=true：审计与事务仍然生效（allow 审计失败 → 503，role_assignment 无残留）', async () => {
  process.env.AUTH_DISABLED = 'true';
  const target = await user(['t1']);
  const before = (await rawPool.query('SELECT count(*)::int AS n FROM role_assignment')).rows[0].n;
  faults.allowAudit = true;
  const res = await assign({ userId: 'op', roles: ['operator'] }, target, 'operator');
  faults.allowAudit = false;
  assert.equal(res.status, 503, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'AUTHZ_AUDIT_UNAVAILABLE');
  assert.deepEqual(await rolesOf(target), []);
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM role_assignment')).rows[0].n, before);
});

test('AUTH_DISABLED=true：单租户校验仍然生效（与已提交独立测试文件口径一致；本卡不改该文件）', async () => {
  process.env.AUTH_DISABLED = 'true';
  const multi = await user(['t1', 't2']);
  await assertDeny(await assign({ userId: 'op', roles: ['operator'] }, multi, 'tenant-gateway-admin'), 403, SINGLE_TENANT_GRANT_CODE, `role_assignment:${multi}`);
  assert.deepEqual(await rolesOf(multi), []);
});

test('AUTH_DISABLED=true：成员侧拦截仍然生效', async () => {
  process.env.AUTH_DISABLED = 'true';
  const holder = await user(['t1'], ['tenant-gateway-admin']);
  await assertDeny(await join_(null, holder, 't2'), 403, SINGLE_TENANT_GRANT_CODE, `user_tenants:${holder}:t2`, 'sec.membership.manage');
  assert.deepEqual(await tenantsOf(holder), ['t1']);
});

// ---------- 并发竞态 ----------

test('并发：同一用户同时「授予 tenant-gateway-admin」与「加入第二个租户」，只成功一个', async () => {
  // 在读取成员资格后人为延迟，放大竞态窗口；若没有 advisory lock，两个请求都会成功。
  faults.delayAfterMembershipReadMs = 150;
  const rounds = 6;
  for (let i = 0; i < rounds; i += 1) {
    const target = await user(['t1']);
    const [g, m] = await Promise.all([
      assign(platform, target, 'tenant-gateway-admin'),
      join_(platform, target, 't2'),
    ]);
    const successes = [g, m].filter((r) => r.status === 200).length;
    assert.equal(successes, 1, `round ${i}: grant=${g.status} ${JSON.stringify(g.body)} join=${m.status} ${JSON.stringify(m.body)}`);
    const roles = await rolesOf(target);
    const tenants = await tenantsOf(target);
    assert.ok(!(roles.includes('tenant-gateway-admin') && tenants.length >= 2), `round ${i}: invariant broken`);
    for (const r of [g, m].filter((x) => x.status !== 200)) {
      assert.equal(r.status, 403);
      assert.equal(r.body.error.code, SINGLE_TENANT_GRANT_CODE);
    }
  }
});
