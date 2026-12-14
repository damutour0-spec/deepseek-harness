// TC-MGR-19（遗留 X1-token）：`POST /api/v1/nodes` 的 enrollment token 消费分支断言。
// 背景：`.tasks/review/EAAGP-004-v2/qa/residual-x4-x6-2026-11-16.md` §5 指出
//   `governance/src/fleet-v1.ts:117`（TOKEN_NODE_MISMATCH）与 `:119`（TOKEN_USED）在测试中 0 断言，
//   且按现文顺序 `:119` 只对 legacy 行（`used=true AND node_id IS NULL`）可达。
// 本文件只补测试，不改生产代码；真实 PostgreSQL，覆盖 117/119 及相邻 token 分支。
//
// 断言矩阵（对应 §5.4 表的 1～8）：
//   1. token 绑定 node A，enroll node B            → 401 TOKEN_NODE_MISMATCH（:117）
//   2. token 已用（node_id=A），enroll node B       → 401 TOKEN_NODE_MISMATCH（:117 先命中，不是 TOKEN_USED）
//   3. legacy `used=true, node_id IS NULL`，enroll B → 401 TOKEN_USED（:119 唯一可达路径）
//   4. 过期 token                                  → 401 TOKEN_EXPIRED（:120）
//   5. 已用 token + 同节点 + 同证书重注册           → 200 幂等（:119 对该场景不生效）
//   6. 已用 token + 同节点 + 不同证书               → 403 CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN（:122-123）
//   7. 缺 token / 未知 token / 缺 id               → 401 ENROLLMENT_TOKEN_REQUIRED / 401 INVALID_ENROLLMENT_TOKEN / 400 NODE_ID_REQUIRED
//   8. MTLS_REQUIRE_CLIENT_CERT=true 且无客户端证书 → 401 CLIENT_CERTIFICATE_REQUIRED（:111）
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerFleetV1 } from '../src/fleet-v1.ts';

const DB = 'mfg_fleet_enrollment_token_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-enroll';

let PORT;
let epg;
let pool;
let app;

/** 模拟已认证的节点身份：enroll 只允许节点为自己注册（fleet-v1 preHandler :49 的对象级授权）。 */
function makeApp(db) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const nodeId = req.headers['x-node-id'];
    if (nodeId) req.auth = { nodeId: String(nodeId), tenantId: TENANT };
  });
  registerFleetV1(instance, db);
  return instance;
}

before(async () => {
  delete process.env.AUTH_DISABLED;
  PORT = process.env.TEST_PG_PORT_FLEET_ENROLL
    ? Number(process.env.TEST_PG_PORT_FLEET_ENROLL)
    : await new Promise((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const port = server.address().port;
          server.close(() => resolve(port));
        });
      });
  epg = new EmbeddedPostgres({ databaseDir: `.pgdata-test-fleet-enroll-${process.pid}`, user: USER, password: PASS, port: PORT, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  await client.end();

  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  app = makeApp(pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

const inject = (options) => app.inject(options);

async function seedToken({ token, nodeId = null, used = false, expiresInMs = 3_600_000, tenantId = TENANT }) {
  await pool.query(
    'INSERT INTO enrollment_tokens (token, tenant_id, node_id, used, expires_at) VALUES ($1,$2,$3,$4,$5)',
    [token, tenantId, nodeId, used, new Date(Date.now() + expiresInMs)],
  );
}

function enroll(id, token) {
  return inject({
    method: 'POST',
    url: '/api/v1/nodes',
    headers: { 'x-node-id': id },
    payload: token === undefined ? { id, name: id } : { id, name: id, enrollmentToken: token },
  });
}

async function tokenRow(token) {
  return (await pool.query('SELECT * FROM enrollment_tokens WHERE token=$1', [token])).rows[0];
}

async function nodeRows(id) {
  return (await pool.query('SELECT * FROM node WHERE id=$1', [id])).rows;
}

test(':117 绑定其它节点的 token → 401 TOKEN_NODE_MISMATCH，节点不落库、token 不被消费', async () => {
  await seedToken({ token: 'enr.bound-to-a', nodeId: 'node-a' });
  const res = await enroll('node-b', 'enr.bound-to-a');
  assert.equal(res.statusCode, 401, res.body);
  assert.equal(res.json().error.code, 'TOKEN_NODE_MISMATCH');
  assert.equal(res.json().error.message, 'enrollment token is bound to another node');
  assert.deepEqual(await nodeRows('node-b'), []);
  const token = await tokenRow('enr.bound-to-a');
  assert.equal(token.used, false);
  assert.equal(token.node_id, 'node-a');
});

test(':117 先于 :119：已用 token 绑定 node A 时注册 node B 返回 TOKEN_NODE_MISMATCH 而不是 TOKEN_USED', async () => {
  await seedToken({ token: 'enr.used-a', nodeId: 'node-a', used: true });
  const res = await enroll('node-c', 'enr.used-a');
  assert.equal(res.statusCode, 401, res.body);
  assert.equal(res.json().error.code, 'TOKEN_NODE_MISMATCH');
  assert.notEqual(res.json().error.code, 'TOKEN_USED');
});

test(':119 唯一可达路径：legacy 行 used=true 且 node_id IS NULL → 401 TOKEN_USED', async () => {
  await seedToken({ token: 'enr.legacy-null-node', nodeId: null, used: true });
  const res = await enroll('node-d', 'enr.legacy-null-node');
  assert.equal(res.statusCode, 401, res.body);
  assert.equal(res.json().error.code, 'TOKEN_USED');
  assert.equal(res.json().error.message, 'enrollment token already used by another node');
  assert.deepEqual(await nodeRows('node-d'), []);
});

test(':119 对合法场景不生效：已用 token + 同节点 + 同证书重注册 200 幂等，且不重复建节点', async () => {
  await seedToken({ token: 'enr.idempotent-e', nodeId: 'node-e' });
  const first = await enroll('node-e', 'enr.idempotent-e');
  assert.equal(first.statusCode, 200, first.body);
  const created = first.json();
  assert.equal(created.id, 'node-e');
  assert.equal(created.tenant_id, TENANT); // 租户取自 token，不接受请求体自报
  assert.equal(created.certificate_fingerprint, null); // 无客户端证书

  const second = await enroll('node-e', 'enr.idempotent-e');
  assert.equal(second.statusCode, 200, second.body); // 幂等：:119 不会误报 TOKEN_USED
  assert.equal(second.json().id, 'node-e');
  assert.equal((await nodeRows('node-e')).length, 1);

  const token = await tokenRow('enr.idempotent-e');
  assert.equal(token.used, true);
  assert.equal(token.node_id, 'node-e');
});

test(':122-123 换证书必须签发新 token：节点已有指纹与本次证书不一致 → 403 CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN', async () => {
  await pool.query(
    `INSERT INTO node (id, name, tenant_id, certificate_fingerprint, enrollment_status)
     VALUES ('node-f','node-f',$1,'sha256:OLD-FINGERPRINT','enrolled')`,
    [TENANT],
  );
  await seedToken({ token: 'enr.rotation-f', nodeId: 'node-f', used: true });
  const res = await enroll('node-f', 'enr.rotation-f');
  assert.equal(res.statusCode, 403, res.body);
  assert.equal(res.json().error.code, 'CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN');
  // 指纹与 enrollment_status 不被改写
  const [row] = await nodeRows('node-f');
  assert.equal(row.certificate_fingerprint, 'sha256:OLD-FINGERPRINT');
  assert.equal(row.enrollment_status, 'enrolled');
});

test(':120 过期 token → 401 TOKEN_EXPIRED（先于节点落库）', async () => {
  await seedToken({ token: 'enr.expired-g', expiresInMs: -60_000 });
  const res = await enroll('node-g', 'enr.expired-g');
  assert.equal(res.statusCode, 401, res.body);
  assert.equal(res.json().error.code, 'TOKEN_EXPIRED');
  assert.deepEqual(await nodeRows('node-g'), []);
});

test(':112/:113/:115 缺 id / 缺 token / 未知 token 的入参分支', async () => {
  const noId = await inject({ method: 'POST', url: '/api/v1/nodes', payload: { enrollmentToken: 'enr.whatever' } });
  assert.equal(noId.statusCode, 400, noId.body);
  assert.equal(noId.json().error.code, 'NODE_ID_REQUIRED');

  const noToken = await inject({ method: 'POST', url: '/api/v1/nodes', headers: { 'x-node-id': 'node-h' }, payload: { id: 'node-h' } });
  assert.equal(noToken.statusCode, 401, noToken.body);
  assert.equal(noToken.json().error.code, 'ENROLLMENT_TOKEN_REQUIRED');

  await seedToken({ token: 'enr.known-i' });
  const unknown = await enroll('node-h', 'enr.unknown-token');
  assert.equal(unknown.statusCode, 401, unknown.body);
  assert.equal(unknown.json().error.code, 'INVALID_ENROLLMENT_TOKEN');
  assert.deepEqual(await nodeRows('node-h'), []);
});

test(':111 强制 mTLS 且无客户端证书 → 401 CLIENT_CERTIFICATE_REQUIRED，token 保持未消费', async () => {
  await seedToken({ token: 'enr.mtls-j' });
  const saved = process.env.MTLS_REQUIRE_CLIENT_CERT;
  try {
    process.env.MTLS_REQUIRE_CLIENT_CERT = 'true';
    const res = await enroll('node-j', 'enr.mtls-j');
    assert.equal(res.statusCode, 401, res.body);
    assert.equal(res.json().error.code, 'CLIENT_CERTIFICATE_REQUIRED');
    assert.deepEqual(await nodeRows('node-j'), []);
    assert.equal((await tokenRow('enr.mtls-j')).used, false);
  } finally {
    if (saved === undefined) delete process.env.MTLS_REQUIRE_CLIENT_CERT;
    else process.env.MTLS_REQUIRE_CLIENT_CERT = saved;
  }
});

// ==================== P1-E3-08（task-5）：节点启动恢复的重注册语义 ====================
// 节点侧改用「mTLS 已 enrolled → 跳过 POST /nodes」。治理端必须保证：
//   1. GET /nodes 在节点身份下只返回本节点（恢复信号按身份收敛，不能枚举/冒用其他节点）；
//   2. 已 enrolled 节点用过期 token 重注册仍 401 TOKEN_EXPIRED（过期令牌不会复活成长期凭据）；
//   3. 已 enrolled 同节点用新签发 token 重注册语义明确（200 幂等，不重复建节点）。

test('P1-E3-08 AC-3：GET /nodes 在节点身份下只返回本节点，其他节点/未知身份不可见', async () => {
  await pool.query(
    `INSERT INTO node (id, name, tenant_id, certificate_fingerprint, enrollment_status)
     VALUES ('node-e308-own','node-e308-own',$1,'sha256:OWN-FP','enrolled'),
            ('node-e308-other','node-e308-other',$1,'sha256:OTHER-FP','enrolled')`,
    [TENANT],
  );
  const own = await inject({ method: 'GET', url: '/api/v1/nodes', headers: { 'x-node-id': 'node-e308-own' } });
  assert.equal(own.statusCode, 200, own.body);
  assert.deepEqual(own.json().items.map((item) => item.id), ['node-e308-own']);
  assert.equal(own.json().items[0].enrollment_status, 'enrolled');

  const unknown = await inject({ method: 'GET', url: '/api/v1/nodes', headers: { 'x-node-id': 'node-e308-unknown' } });
  assert.equal(unknown.statusCode, 200, unknown.body);
  assert.deepEqual(unknown.json().items, []);
});

test('P1-E3-08 AC-3：已 enrolled 节点 + 过期 token → 仍 401 TOKEN_EXPIRED，证书指纹/状态不被改写', async () => {
  await pool.query(
    `INSERT INTO node (id, name, tenant_id, certificate_fingerprint, enrollment_status)
     VALUES ('node-e308-expired','node-e308-expired',$1,'sha256:ENROLLED-FP','enrolled')`,
    [TENANT],
  );
  await seedToken({ token: 'enr.e308-expired', nodeId: 'node-e308-expired', expiresInMs: -60_000 });
  const res = await enroll('node-e308-expired', 'enr.e308-expired');
  assert.equal(res.statusCode, 401, res.body);
  assert.equal(res.json().error.code, 'TOKEN_EXPIRED');

  const [row] = await nodeRows('node-e308-expired');
  assert.equal(row.certificate_fingerprint, 'sha256:ENROLLED-FP');
  assert.equal(row.enrollment_status, 'enrolled');
  // 过期 token 不因节点已 enrolled 而被消费/复活。
  assert.equal((await tokenRow('enr.e308-expired')).used, false);
});

test('P1-E3-08 AC-3：已 enrolled 同节点 + 新签发 token → 200 幂等重注册，不重复建节点', async () => {
  await pool.query(
    `INSERT INTO node (id, name, tenant_id, certificate_fingerprint, enrollment_status)
     VALUES ('node-e308-renew','node-e308-renew',$1,NULL,'enrolled')`,
    [TENANT],
  );
  await seedToken({ token: 'enr.e308-renew', nodeId: 'node-e308-renew' });
  const res = await enroll('node-e308-renew', 'enr.e308-renew');
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().id, 'node-e308-renew');
  assert.equal((await nodeRows('node-e308-renew')).length, 1);
  assert.equal((await tokenRow('enr.e308-renew')).used, true);
});
