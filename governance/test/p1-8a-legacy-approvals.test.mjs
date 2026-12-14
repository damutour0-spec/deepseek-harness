// P1-8a：Legacy Approval 迁移（`/api/v1/approvals/legacy*` + SoD + tenant + enforce）。
//
// 覆盖（真实 PostgreSQL / embedded-postgres；鉴权身份由注入钩子模拟 index.ts 的 req.auth）：
//   1) 新 API 列表/创建/详情/审批/拒绝；错误码；分页上限；
//   2) 双写过渡 = 同一数据源：新 API 写 → legacy 读；legacy 写 → 新 API 读（同一 approval 表）；
//   3) 租户：跨租户读 404 / 写 403，且拒绝审计落库（不泄露存在性）；
//   4) 角色：决策需 admin／tenant-admin／tenant-gateway-admin；主体仅 human（节点/服务 403）；
//   5) SoD：申请人自审、创建人自审 → 403 APPROVAL_SOD_VIOLATION；客户端自报 decidedBy 被忽略；
//   6) 审计：放行审计与业务写入同事务（source=API_V1 / LEGACY），拒绝审计 allowed=false；
//   7) enforce：`LEGACY_WRITE_GUARD_MODE=enforce` → legacy 写 410 LEGACY_APPROVAL_WRITE_DISABLED，
//      读口仍可用、新 API 不受影响；warn 放行 + Deprecation 头；
//   8) 回归：与 SEC v2 的 `/api/v1/approvals*` 同实例共存（不重复路由）；ERP 写门仍能按 id 读到本表。
// 不使用登记册的 route-PEP（route-pep.test.mjs 覆盖）；本文件的 route-security 契约由
// route-security-registry.test.mjs 断言。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerApprovals } from '../src/approvals.ts';
import { registerSecApprovals } from '../src/sec-approvals.ts';
import { registerLegacyWriteGuard } from '../src/legacy-write-guard.ts';
import {
  LEGACY_APPROVAL_V1_PATH, LEGACY_APPROVAL_WRITE_DISABLED_CODE, legacyApprovalTenantId,
} from '../src/approvals-store.ts';
import {
  ERP_WRITE_ACTION, createDbErpApprovalValidator, evaluateApprovalRecord,
} from '../src/integrations/erp-write.ts';

const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';
const ENV_KEYS = ['AUTH_DISABLED', 'LEGACY_WRITE_GUARD_MODE', 'LEGACY_APPROVAL_TENANT_ID'];
const previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

let epg;
let pool;
let dataDir;
let app;

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

/**
 * 与 index.ts 的全局 onRequest 同形：x-noauth 无身份；x-service/x-node 为非人类主体；
 * 其余为人类用户（默认 admin / tenant-a）。
 */
async function makeApp({ globalLegacyGuard = true } = {}) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    if (req.headers['x-noauth']) { req.auth = undefined; return; }
    if (req.headers['x-service']) {
      req.auth = { serviceId: String(req.headers['x-service']), serviceTenantId: String(req.headers['x-service-tenant'] ?? TENANT) };
      return;
    }
    if (req.headers['x-node']) {
      req.auth = { nodeId: String(req.headers['x-node']), tenantId: String(req.headers['x-node-tenant'] ?? TENANT) };
      return;
    }
    const list = (raw, fallback) => String(raw ?? fallback).split(',').map((v) => v.trim()).filter(Boolean);
    const tenantIds = list(req.headers['x-tenants'], TENANT);
    req.auth = {
      userId: String(req.headers['x-principal'] ?? 'u.alice'),
      roles: list(req.headers['x-roles'], 'admin'),
      tenantIds,
      defaultTenantId: tenantIds[0] ?? null,
    };
  });
  // 生产顺序：PEP/legacy guard 先于模块注册；这里刻意保留 app 级 preHandler 以证明
  // approvals 路由级 onRequest 的 410 专用码优先于通用 LEGACY_WRITE_DISABLED。
  if (globalLegacyGuard) registerLegacyWriteGuard(instance);
  registerApprovals(instance, pool);
  // 回归：SEC v2 与新 legacy 审批 API 同实例（若路径冲突会 FST_ERR_DUPLICATED_ROUTE）。
  registerSecApprovals(instance, pool);
  await instance.ready();
  return instance;
}

const user = (principal, roles = 'admin', tenants = TENANT) => ({
  'x-principal': principal,
  'x-roles': roles,
  'x-tenants': tenants,
});

async function call(instance, method, url, headers = {}, payload) {
  const res = await instance.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  return { status: res.statusCode, headers: res.headers, body: res.body ? JSON.parse(res.body) : null };
}

const errorCode = (body) => body?.error?.code;
const newId = async (instance, over = {}, headers = user('u.alice')) => {
  const body = { requester: 'u.alice', tool: ERP_WRITE_ACTION, reason: 'P1-8a fixture', ...over };
  const res = await call(instance, 'POST', LEGACY_APPROVAL_V1_PATH, headers, body);
  assert.equal(res.status, 200, `create should succeed: ${JSON.stringify(res.body)}`);
  assert.equal(typeof res.body.id, 'string');
  return res.body;
};

async function countRows() {
  return Number((await pool.query('SELECT count(*)::int AS n FROM approval')).rows[0].n);
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.LEGACY_APPROVAL_TENANT_ID = TENANT;
  delete process.env.LEGACY_WRITE_GUARD_MODE;

  const port = await freePort();
  dataDir = `.pgdata-test-p1-8a-legacy-approvals-${process.pid}-${randomUUID().slice(0, 8)}`;
  const db = `mfg_p1_8a_${process.pid}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(db);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: db });
  await client.connect();
  await runMigrations(client);
  await client.end();
  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: db, max: 6 });
  app = await makeApp();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch (error) {
    console.warn(`[p1-8a] could not remove ${dataDir}: ${error?.code ?? error}`);
  }
  restoreEnv();
});

/* ============================ 1. 新 API 基本链路 ============================ */

test('新 API：创建 → 详情 → 列表（pending 过滤）', async () => {
  assert.equal(legacyApprovalTenantId(), TENANT);
  const created = await newId(app, { reason: '创建链路' });
  assert.equal(created.status, 'pending');
  assert.equal(created.requester, 'u.alice');
  assert.equal(created.tool, ERP_WRITE_ACTION);
  assert.equal(created.tenantId, TENANT);
  assert.equal(created.decidedBy, null);

  const detail = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}/${created.id}`, user('u.bob', 'tenant-admin'));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.id, created.id);

  const list = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}?status=pending`, user('u.bob', 'tenant-admin'));
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body.items));
  assert.ok(list.body.items.some((item) => item.id === created.id), 'pending 列表应包含新单据');
  assert.equal(list.body.tenantId, TENANT);
});

test('新 API：approve / reject 具名端点与 decide 等价；重复决策 409', async () => {
  const approve = await newId(app, { requester: 'u.requester1' });
  const approved = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${approve.id}/approve`, user('u.approver1'), {});
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, 'approved');
  assert.equal(approved.body.decidedBy, 'u.approver1');

  const reject = await newId(app, { requester: 'u.requester2' });
  const rejected = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${reject.id}/reject`, user('u.approver2'), { reason: '证据不足' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.status, 'rejected');

  const again = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${approve.id}/decide`, user('u.approver1'), { decision: 'rejected' });
  assert.equal(again.status, 409);
  assert.equal(errorCode(again.body), 'APPROVAL_STATE_INVALID');

  // 拒绝理由只进审计（approval 表无该列，schema 不动）
  const audit = await pool.query(`SELECT data_scope FROM authz_log WHERE resource=$1 AND action='sec.approval.decide' AND allowed=true ORDER BY id DESC LIMIT 1`, [`approval:${reject.id}`]);
  assert.match(String(audit.rows[0].data_scope), /证据不足/);
});

test('新 API：入参校验（缺 tool / 非法 decision / 非法 id / 非法 limit）', async () => {
  const missingTool = await call(app, 'POST', LEGACY_APPROVAL_V1_PATH, user('u.alice'), { requester: 'u.alice' });
  assert.equal(missingTool.status, 400);
  assert.equal(errorCode(missingTool.body), 'APPROVAL_PAYLOAD_INVALID');

  const created = await newId(app, { requester: 'u.requester3' });
  const badDecision = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.approver3'), { decision: 'maybe' });
  assert.equal(badDecision.status, 400);
  assert.equal(errorCode(badDecision.body), 'APPROVAL_DECISION_INVALID');

  const badId = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}/not-a-number`, user('u.bob'));
  assert.equal(badId.status, 404);
  assert.equal(errorCode(badId.body), 'APPROVAL_NOT_FOUND');

  const badLimit = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}?limit=9999`, user('u.bob'));
  assert.equal(badLimit.status, 400);
  assert.equal(errorCode(badLimit.body), 'APPROVAL_PAYLOAD_INVALID');
});

/* ============================ 2. 双写过渡：同一数据源 ============================ */

test('双写一致：新 API 写 → legacy 读；legacy 写 → 新 API 读（同一 approval 表）', async () => {
  const viaV1 = await newId(app, { requester: 'u.dualwrite.v1', reason: 'from v1' });
  const legacyList = await call(app, 'GET', '/approvals?status=pending', user('u.bob', 'tenant-admin'));
  assert.equal(legacyList.status, 200);
  const legacyRow = legacyList.body.find((row) => String(row.id) === viaV1.id);
  assert.ok(legacyRow, 'legacy GET 必须读到新 API 创建的行');
  // legacy 响应保持 P0 行形状（snake_case），不因迁移改字段名
  assert.equal(legacyRow.requester, 'u.dualwrite.v1');
  assert.equal(legacyRow.tool, ERP_WRITE_ACTION);
  assert.equal(legacyRow.status, 'pending');
  assert.ok(Object.hasOwn(legacyRow, 'created_at'));

  const legacyCreate = await call(app, 'POST', '/approvals', user('u.dualwrite.legacy'), {
    requester: 'u.dualwrite.legacy', tool: ERP_WRITE_ACTION, reason: 'from legacy',
  });
  assert.equal(legacyCreate.status, 200, JSON.stringify(legacyCreate.body));
  assert.equal(legacyCreate.body.requester, 'u.dualwrite.legacy');
  assert.equal(legacyCreate.body.status, 'pending');

  const v1List = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}?status=pending&limit=200`, user('u.bob', 'tenant-admin'));
  assert.equal(v1List.status, 200);
  const v1Row = v1List.body.items.find((row) => row.id === String(legacyCreate.body.id));
  assert.ok(v1Row, '新 API 必须读到 legacy 创建的行');
  assert.equal(v1Row.requester, 'u.dualwrite.legacy');

  // 同一行：DB 计数与两条入口一致（没有影子表/二次写入）
  const dbRow = await pool.query('SELECT id, requester, status FROM approval WHERE id=$1', [legacyCreate.body.id]);
  assert.equal(dbRow.rows.length, 1);
  assert.equal(dbRow.rows[0].requester, 'u.dualwrite.legacy');
});

test('双写一致：legacy decide 决策的行对新 API 可见（决策状态与 decided_by 同步）', async () => {
  const created = await newId(app, { requester: 'u.dualwrite.decide' });
  const legacyDecide = await call(app, 'POST', `/approvals/${created.id}/decide`, user('u.bob'), {
    decision: 'approved', decidedBy: 'u.legacy.decider',
  });
  assert.equal(legacyDecide.status, 200, JSON.stringify(legacyDecide.body));
  assert.equal(legacyDecide.body.status, 'approved');
  assert.equal(legacyDecide.body.decided_by, 'u.legacy.decider');

  const detail = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}/${created.id}`, user('u.carol', 'tenant-admin'));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.status, 'approved');
  assert.equal(detail.body.decidedBy, 'u.legacy.decider');
});

/* ============================ 3. 租户 ============================ */

test('租户：跨租户读集合/写 → 403 TENANT_ACCESS_DENIED；读条目 → 404（不泄露存在性）', async () => {
  const own = await newId(app, { requester: 'u.tenant.owner' });
  const outsider = user('u.outsider', 'admin', OTHER_TENANT);

  const list = await call(app, 'GET', LEGACY_APPROVAL_V1_PATH, outsider);
  assert.equal(list.status, 403);
  assert.equal(errorCode(list.body), 'TENANT_ACCESS_DENIED');

  const create = await call(app, 'POST', LEGACY_APPROVAL_V1_PATH, outsider, { requester: 'u.outsider', tool: ERP_WRITE_ACTION });
  assert.equal(create.status, 403);
  assert.equal(errorCode(create.body), 'TENANT_ACCESS_DENIED');

  const detail = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}/${own.id}`, outsider);
  assert.equal(detail.status, 404);
  assert.equal(errorCode(detail.body), 'APPROVAL_NOT_FOUND');

  const decide = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${own.id}/decide`, outsider, { decision: 'approved' });
  assert.equal(decide.status, 404);
  assert.equal(errorCode(decide.body), 'APPROVAL_NOT_FOUND');

  // 拒绝审计：allowed=false，且 data_scope 标记目标租户（不写业务行）
  const denied = await pool.query(
    `SELECT action, data_scope FROM authz_log WHERE allowed=false AND user_id='u.outsider' ORDER BY id DESC LIMIT 5`,
  );
  assert.ok(denied.rows.length >= 1, '跨租户拒绝必须写拒绝审计');
  assert.ok(denied.rows.some((row) => /TENANT_ACCESS_DENIED|APPROVAL_NOT_FOUND/.test(String(row.data_scope))));
  const stillPending = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}/${own.id}`, user('u.bob'));
  assert.equal(stillPending.body.status, 'pending', '跨租户决策不得改变状态');
});

/* ============================ 4. 角色与主体 ============================ */

test('角色：决策需审批角色（operator 403）；tenant-admin 可决策', async () => {
  const created = await newId(app, { requester: 'u.role.requester' });
  const operator = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.operator', 'operator'), { decision: 'approved' });
  assert.equal(operator.status, 403);
  assert.equal(errorCode(operator.body), 'ACTION_DENIED');

  const tenantAdmin = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.tadmin', 'tenant-admin'), { decision: 'approved' });
  assert.equal(tenantAdmin.status, 200, JSON.stringify(tenantAdmin.body));
  assert.equal(tenantAdmin.body.decidedBy, 'u.tadmin');

  // 创建不要求角色（同租户成员即可）
  const createdByOperator = await call(app, 'POST', LEGACY_APPROVAL_V1_PATH, user('u.operator', 'operator'), { requester: 'u.operator', tool: ERP_WRITE_ACTION });
  assert.equal(createdByOperator.status, 200);
});

test('主体：无身份 401；服务/节点身份 403（新 API 仅人类）', async () => {
  const anon = await call(app, 'GET', LEGACY_APPROVAL_V1_PATH, { 'x-noauth': '1' });
  assert.equal(anon.status, 401);
  assert.equal(errorCode(anon.body), 'AUTHENTICATION_REQUIRED');

  const service = await call(app, 'GET', LEGACY_APPROVAL_V1_PATH, { 'x-service': 'sec' });
  assert.equal(service.status, 403);
  assert.equal(errorCode(service.body), 'ACTION_DENIED');

  const node = await call(app, 'GET', LEGACY_APPROVAL_V1_PATH, { 'x-node': 'node-1' });
  assert.equal(node.status, 403);
  assert.equal(errorCode(node.body), 'ACTION_DENIED');
});

/* ============================ 5. SoD ============================ */

test('SoD：申请人自审 → 403 APPROVAL_SOD_VIOLATION 且状态不变', async () => {
  const created = await newId(app, { requester: 'u.sod.self' });
  const self = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.sod.self'), { decision: 'approved' });
  assert.equal(self.status, 403);
  assert.equal(errorCode(self.body), 'APPROVAL_SOD_VIOLATION');

  const detail = await call(app, 'GET', `${LEGACY_APPROVAL_V1_PATH}/${created.id}`, user('u.sod.other', 'tenant-admin'));
  assert.equal(detail.body.status, 'pending');
  assert.equal(detail.body.decidedBy, null);
});

test('SoD：创建人替别人代填 requester 后自审 → 403（创建人证据来自放行审计）', async () => {
  // bob（admin）替 dave 创建；bob 再决策必须被拒（否则等于自审）
  const created = await newId(app, { requester: 'u.sod.dave' }, user('u.sod.bob'));
  const selfCreate = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.sod.bob'), { decision: 'approved' });
  assert.equal(selfCreate.status, 403);
  assert.equal(errorCode(selfCreate.body), 'APPROVAL_SOD_VIOLATION');

  const ok = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.sod.erin', 'tenant-admin'), { decision: 'approved' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.decidedBy, 'u.sod.erin');
});

test('SoD：客户端自报 decidedBy 一律忽略（决策人只能取服务端身份）', async () => {
  const created = await newId(app, { requester: 'u.sod.spoof' });
  const spoof = await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.sod.real'), {
    decision: 'approved', decidedBy: 'u.sod.mallory',
  });
  assert.equal(spoof.status, 200, JSON.stringify(spoof.body));
  assert.equal(spoof.body.decidedBy, 'u.sod.real', 'decidedBy 必须是服务端身份');
  const row = await pool.query('SELECT decided_by FROM approval WHERE id=$1', [created.id]);
  assert.equal(row.rows[0].decided_by, 'u.sod.real');
});

test('SoD：legacy decide 传入 decidedBy === requester → 403（P0 会写入自审行）', async () => {
  const created = await newId(app, { requester: 'u.sod.legacy' });
  const legacySelf = await call(app, 'POST', `/approvals/${created.id}/decide`, user('u.bob'), {
    decision: 'approved', decidedBy: 'u.sod.legacy',
  });
  assert.equal(legacySelf.status, 403);
  assert.equal(errorCode(legacySelf.body), 'APPROVAL_SOD_VIOLATION');
  const row = await pool.query('SELECT status FROM approval WHERE id=$1', [created.id]);
  assert.equal(row.rows[0].status, 'pending');
});

/* ============================ 6. 审计 ============================ */

test('审计：创建/决策放行审计与业务写入一致（source、tenantId、action）', async () => {
  const created = await newId(app, { requester: 'u.audit.requester', reason: '审计证据' });
  const creation = await pool.query(
    `SELECT user_id, action, allowed, data_scope FROM authz_log WHERE resource=$1 AND action='sec.approval.request'`,
    [`approval:${created.id}`],
  );
  assert.equal(creation.rows.length, 1);
  assert.equal(creation.rows[0].user_id, 'u.alice');
  assert.equal(creation.rows[0].allowed, true);
  assert.match(String(creation.rows[0].data_scope), /"source":"API_V1"/);
  assert.match(String(creation.rows[0].data_scope), new RegExp(`"tenantId":"${TENANT}"`));

  await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.audit.approver'), { decision: 'approved' });
  const decision = await pool.query(
    `SELECT user_id, allowed, data_scope FROM authz_log WHERE resource=$1 AND action='sec.approval.decide'`,
    [`approval:${created.id}`],
  );
  assert.equal(decision.rows.length, 1);
  assert.equal(decision.rows[0].user_id, 'u.audit.approver');
  assert.equal(decision.rows[0].allowed, true);
  assert.match(String(decision.rows[0].data_scope), /"decision":"approved"/);
});

test('审计：legacy 写口 best-effort 审计（source=LEGACY）且不回写 legacy 响应', async () => {
  const created = await call(app, 'POST', '/approvals', user('u.audit.legacy'), {
    requester: 'u.audit.legacy', tool: ERP_WRITE_ACTION, reason: 'legacy 审计',
  });
  assert.equal(created.status, 200);
  const audit = await pool.query(
    `SELECT user_id, data_scope FROM authz_log WHERE resource=$1 AND action='sec.approval.request'`,
    [`approval:${created.body.id}`],
  );
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].user_id, 'u.audit.legacy');
  assert.match(String(audit.rows[0].data_scope), /"source":"LEGACY"/);
  // legacy 响应仍是 P0 行形状（没有被审计/投影字段污染）
  assert.deepEqual(Object.keys(created.body).sort(), ['created_at', 'decided_at', 'decided_by', 'id', 'reason', 'requester', 'status', 'tool']);
});

/* ============================ 7. enforce / warn ============================ */

test('enforce：legacy 写 410 LEGACY_APPROVAL_WRITE_DISABLED（专用码优先于通用码），读口与新 API 不受影响', async () => {
  const seed = await newId(app, { requester: 'u.enforce.seed' });
  process.env.LEGACY_WRITE_GUARD_MODE = 'enforce';
  try {
    const before = await countRows();
    const createBlocked = await call(app, 'POST', '/approvals', user('u.enforce.writer'), { requester: 'u.enforce.writer', tool: ERP_WRITE_ACTION });
    assert.equal(createBlocked.status, 410);
    assert.equal(errorCode(createBlocked.body), LEGACY_APPROVAL_WRITE_DISABLED_CODE);
    assert.equal(createBlocked.body.error.family, 'approvals');
    assert.equal(createBlocked.body.error.replacement, LEGACY_APPROVAL_V1_PATH);
    assert.equal(createBlocked.headers.deprecation, 'true');

    const decideBlocked = await call(app, 'POST', `/approvals/${seed.id}/decide`, user('u.bob'), { decision: 'approved', decidedBy: 'u.bob' });
    assert.equal(decideBlocked.status, 410);
    assert.equal(errorCode(decideBlocked.body), LEGACY_APPROVAL_WRITE_DISABLED_CODE);
    assert.equal(decideBlocked.body.error.replacement, `${LEGACY_APPROVAL_V1_PATH}/:id/decide`);

    assert.equal(await countRows(), before, 'enforce 下 legacy 写不得落库');
    const stillPending = await pool.query('SELECT status FROM approval WHERE id=$1', [seed.id]);
    assert.equal(stillPending.rows[0].status, 'pending');

    // 读口仍可用（S7 只禁写）且带弃用头
    const legacyRead = await call(app, 'GET', '/approvals', user('u.bob'));
    assert.equal(legacyRead.status, 200);
    assert.equal(legacyRead.headers.deprecation, 'true');

    // 新 API 不受 LEGACY_WRITE_GUARD_MODE 影响
    const v1Write = await newId(app, { requester: 'u.enforce.v1' });
    assert.equal(v1Write.status, 'pending');
  } finally {
    delete process.env.LEGACY_WRITE_GUARD_MODE;
  }
});

test('warn（默认）：legacy 写放行 + Deprecation/Warning/Link 头 + 写审计', async () => {
  delete process.env.LEGACY_WRITE_GUARD_MODE;
  const applied = await call(app, 'POST', '/approvals', user('u.warn.writer'), {
    requester: 'u.warn.writer', tool: ERP_WRITE_ACTION, reason: 'warn 放行',
  });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  assert.equal(applied.headers.deprecation, 'true');
  assert.match(String(applied.headers.warning), /299 - /);
  assert.match(String(applied.headers.link), /rel="successor-version"/);

  const list = await call(app, 'GET', '/approvals', user('u.bob'));
  assert.equal(list.status, 200);
  assert.equal(list.headers.deprecation, 'true');
});

/* ============================ 8. 回归：ERP 写门 / SEC 共存 ============================ */

test('回归：ERP 写门仍按 id join legacy approval 表并接受新 API 审批通过的单据', async () => {
  const created = await newId(app, { requester: 'u.erp.requester' });
  await call(app, 'POST', `${LEGACY_APPROVAL_V1_PATH}/${created.id}/decide`, user('u.erp.approver'), { decision: 'approved' });

  const validator = createDbErpApprovalValidator(pool);
  const accepted = await validator(String(created.id));
  assert.equal(accepted.approved, true, JSON.stringify(accepted));
  assert.equal(accepted.reasonCode, 'APPROVAL_ACCEPTED');

  // 自审行（历史上 P0 可写）仍被 ERP 写门拒绝：SoD 在写门侧不退化
  const selfApproved = evaluateApprovalRecord({
    id: 'x', requester: 'u.same', tool: ERP_WRITE_ACTION, status: 'approved', decidedBy: 'u.same',
  });
  assert.equal(selfApproved.approved, false);
  assert.equal(selfApproved.reasonCode, 'APPROVAL_SOD_VIOLATION');
});

test('回归：SEC v2 的 /api/v1/approvals* 与 legacy 新 API 同实例共存（无 FST_ERR_DUPLICATED_ROUTE）', async () => {
  // 静态子路径优先：/api/v1/approvals/legacy 命中 legacy 新 API（不是 SEC 的 :approvalId 详情）。
  const legacyList = await call(app, 'GET', LEGACY_APPROVAL_V1_PATH, user('u.bob'));
  assert.equal(legacyList.status, 200);
  assert.ok(Array.isArray(legacyList.body.items));
  assert.equal(legacyList.body.tenantId, TENANT);

  // SEC v2 的集合路由仍注册在根路径，行为不变（列表项形状含 SEC 的 approvalId/kind）。
  const secList = await call(app, 'GET', '/api/v1/approvals', user('u.sec.reader'));
  assert.equal(secList.status, 200, JSON.stringify(secList.body));
  assert.ok(Array.isArray(secList.body.items), 'SEC 列表仍返回 {items,nextCursor}');
  assert.ok(Object.hasOwn(secList.body, 'nextCursor'));

  // SEC 的 :approvalId 详情模板没有被静态路由破坏
  const secDetail = await call(app, 'GET', '/api/v1/approvals/apr.does-not-exist', user('u.sec.reader'));
  assert.equal(secDetail.status, 404);
  assert.equal(errorCode(secDetail.body), 'APPROVAL_NOT_FOUND');
});
