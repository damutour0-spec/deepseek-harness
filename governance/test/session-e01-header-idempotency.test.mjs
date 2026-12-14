// EAAGP-PHASE1-CLOSURE / task-46：E-01 建会话端点 `Idempotency-Key`（header）幂等归属回归。
//
// 缺陷（QA N-2，与 C2-11 同类）：
//   `v1.ts` 的 legacy 全局幂等钩子（`request_idempotency`，key 全局、不比较路由/载荷）
//   抢先截获 `POST /api/v1/market/sessions`，导致：
//     · 同 header key 异载荷 → 回放首响应，而不是 E-01 的 409 IDEMPOTENT_CONFLICT；
//     · 跨路由复用同一 key → 回放别的路由首响应；
//     · E-01 响应不带 `Location` / `Idempotent-Replay`（旧钩子直接 send 缓存 body）。
//   既有 `deliv-session-e2.test.mjs` 的应用只注册 delivery 路由、没有装 `registerV1`，
//   因此无法复现该缺陷；本文件按生产装配顺序（index.ts：registerV1 → registerDeliverySessions）
//   同时注册两者，专门覆盖 header key。
//
// 真实性边界：
//   - embedded-postgres 真实实例 + `governance/db/migrations.mjs` 全量迁移；
//   - 真实 Fastify 路由：`registerV1`（旧全局钩子 + 资产钩子）+ `registerDeliverySessions`（E-01）；
//   - 人类身份用请求头注入（生产为 SSO/JWT；全局 onRequest 在 index.ts 完成 token 校验）；
//   - ReleaseManifest/Grant/岗位投影/DSHResource 为真实表写入；签名密钥为测试生成
//     （`deliv-fixture.mjs`），不代表生产 KMS。
//
// 覆盖（只新增用例，不改既有测试）：
//   A. header key 同载荷 → 202 首次 + 200 重放（`Idempotent-Replay`/`Location`），body key 语义一致；
//   B. header key 异载荷 → 409，不得回放首响应；
//   C. 跨路由复用同一 header key → 双向都不命中别的路由响应（E-01 ↔ /api/v1/roles）；
//   D. 其他路由旧钩子 X-5/P0-2 行为不变（含同键异载荷仍回放首响应）；
//   E. header 与 body 都传时的契约：相等即同键，不等 400 IDEMPOTENCY_KEY_CONFLICT；
//   F. E-01 决策行在多次重放后仍只有一行。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerV1 } from '../src/v1.ts';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import { createDeliveryFixture } from './deliv-fixture.mjs';

const TENANT = 'tenant-a';
const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const DB = 'mfg_session_e01_header_idem_test';
const POSITION_ID = 'pos.quality.analyst';
const GRANT_ID = 'agr_e01_header_idem_001';
const RELEASE_ID = 'rel_001';
const RESOURCE_ID = 'dshres.tenant-a.node-hdr-idem.dsh-hdr-idem';
const PRINCIPAL = 'zhangsan';

const D = (char) => `sha256:${char.repeat(64)}`;
const fixture = createDeliveryFixture();

let epg;
let port;
let dataDir;
let pool;
let app;
let releaseManifest;
let seq = 0;

const nextId = (prefix) => `${prefix}-${process.pid}-${seq++}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port: allocated } = server.address();
      server.close(() => resolve(allocated));
    });
  });
}

function headers(overrides = {}) {
  return {
    'x-principal': PRINCIPAL,
    'x-tenants': TENANT,
    'x-roles': 'admin',
    'content-type': 'application/json',
    ...overrides,
  };
}

function createBody(overrides = {}) {
  return {
    tenantId: TENANT,
    orgPositionId: POSITION_ID,
    listingId: 'lst_e01_header_idem_001',
    grantId: GRANT_ID,
    purpose: '质量异常分析（task-46 header 幂等测试）',
    requestedReleaseId: null,
    dataScopeRequests: ['QMS-READ'],
    resourceId: RESOURCE_ID,
    ...overrides,
  };
}

async function request(method, url, { headers: h = {}, payload } = {}) {
  const response = await app.inject({ method, url, headers: h, ...(payload === undefined ? {} : { payload }) });
  const text = response.body;
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: response.statusCode, headers: response.headers, json, text };
}

/**
 * 以 header key 建会话；`bodyKey` 同时把 key 放进 body（用于优先级/语义一致性用例）。
 * 注意：这里刻意让 header 与 body 都走同一个 `idempotency-key` 头或 body 字段，
 * 不在测试侧做任何“猜测优先级”的预处理。
 */
async function createSession({ key, bodyKey, overrides = {}, h = headers() } = {}) {
  const resolvedHeaders = { ...h };
  if (key) resolvedHeaders['idempotency-key'] = key;
  const payload = createBody(overrides);
  if (bodyKey) payload.idempotencyKey = bodyKey;
  return request('POST', '/api/v1/market/sessions', { headers: resolvedHeaders, payload });
}

async function createRole({ key, body }) {
  return request('POST', '/api/v1/roles', {
    headers: { ...headers(), ...(key ? { 'idempotency-key': key } : {}) },
    payload: body,
  });
}

const legacyRows = async (key) => (await pool.query('SELECT * FROM request_idempotency WHERE key=$1', [key])).rows;
const sessionRows = async (key) => (
  await pool.query('SELECT * FROM market_session WHERE tenant_id=$1 AND idempotency_key=$2', [TENANT, key])
).rows;

async function sessionDecisionRows(sessionId) {
  const { rows } = await pool.query(
    `SELECT * FROM authorization_decisions
      WHERE action='mkt.session.create'
        AND (resource=$1 OR (environment->>'sessionId')=$2)
      ORDER BY decided_at ASC, id ASC`,
    [`market-session:${sessionId}`, sessionId],
  );
  return rows;
}

async function seedAuthority() {
  const client = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database: DB });
  await client.connect();
  try {
    const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
    const { migrations } = await import('../db/migrations.mjs');
    for (const file of migrations) {
      await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
      const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
      for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
        await client.query(statement);
      }
    }

    // E-01 归属校验前置：主动成员资格 + 资源 owner。
    await client.query(
      `INSERT INTO tenants (id,code,name,status) VALUES ($1,'tenant-a','试点租户','active')
       ON CONFLICT (id) DO NOTHING`,
      [TENANT],
    );
    await client.query(
      `INSERT INTO users (id,name,status) VALUES ($1,'张三','active')
       ON CONFLICT (id) DO UPDATE SET status='active'`,
      [PRINCIPAL],
    );
    await client.query(
      `INSERT INTO user_tenants (user_id,tenant_id,is_default) VALUES ($1,$2,true)
       ON CONFLICT DO NOTHING`,
      [PRINCIPAL, TENANT],
    );

    // T4-ASSET ReleaseManifest 依赖链（Manifest 本身是真实签名的契约对象）。
    await client.query(`INSERT INTO role_definition (id,name,tenant_id) VALUES ('role.quality-analysis','质量异常分析',$1)`, [TENANT]);
    await client.query(
      `INSERT INTO role_package (id,role_id,version_label,runtime_requirements,content_digest)
       VALUES ('rpkg_001','role.quality-analysis','1.2',$1,$2)`,
      [JSON.stringify(releaseManifest.runtimeRequirements), D('7')],
    );
    await client.query(
      `INSERT INTO build_artifact (id,role_package_id,runtime_type,runtime_version,compiler_version,content_digest)
       VALUES ('art_001','rpkg_001','dsh','0.2.2-rc.1','dsh-compiler-0.3.0',$1)`,
      [D('8')],
    );
    await client.query(
      `INSERT INTO package_release (id,artifact_id,content_digest,status) VALUES ($1,'art_001',$2,'APPROVED')`,
      [RELEASE_ID, D('8')],
    );
    await client.query(
      `INSERT INTO release_manifest
         (id,schema_version,tenant_id,release_id,role_id,role_package_id,role_package_digest,release_content_digest,
          artifact_id,compiler_version,runtime_requirements,entries,evaluation_run_id,evaluation_digest,content_digest,
          manifest,signature,signing_key_id,status,created_by)
       VALUES ($1,$2,$3,$4,$5,'rpkg_001',$6,$7,'art_001','dsh-compiler-0.3.0',$8,$9,'evr_001',$10,$11,$12,$13,$14,'ACTIVE','svc.test')`,
      [
        releaseManifest.releaseManifestId, releaseManifest.schemaVersion, TENANT, RELEASE_ID,
        releaseManifest.roleId, D('7'), releaseManifest.releaseContentDigest,
        JSON.stringify(releaseManifest.runtimeRequirements ?? {}), JSON.stringify(releaseManifest.entries),
        D('9'), releaseManifest.contentDigest, JSON.stringify(releaseManifest),
        JSON.stringify(releaseManifest.signature), releaseManifest.signingKeyId,
      ],
    );

    await client.query(
      `INSERT INTO market_org_position_projection (position_id,tenant_id,status,display_name,position_version,position_digest,source)
       VALUES ($1,$2,'ACTIVE','质量部分析岗','v1',$3,'SEC')`,
      [POSITION_ID, TENANT, D('2')],
    );
    await client.query(
      `INSERT INTO market_grant
         (grant_id,tenant_id,status,subject_type,subject_json,subject_digest,listing_id,listing_status_at_grant,
          revision_no,revision_digest,role_package_id,package_digest,release_id,release_content_digest,
          allowed_capabilities,capability_digest,environment_constraints,expires_at,revocation_epoch,
          approval_id,approval_payload_hash,requested_by,purpose,idempotency_key,create_request_digest,revision)
       VALUES ($1,$2,'ACTIVE','ORG_POSITION',$3,$4,'lst_e01_header_idem_001','PUBLISHED','lrev_002',$5,
          'rpkg_001',$6,$7,$8,$9,$10,$11,NULL,1,'apv.test',$12,$13,'task-46 header 幂等 Grant','grant-fixture-e01-hdr',$14,3)`,
      [
        GRANT_ID, TENANT,
        JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POSITION_ID] }), D('1'), D('2'), D('7'), RELEASE_ID, D('8'),
        JSON.stringify({
          skills: [{ skillId: 'skill.quality.anomaly-analysis', version: '1.4.0', contentDigest: D('b') }],
          tools: [{ toolId: 'tool.mes.read_workorder', version: '2.1.0', schemaDigest: D('c'), executionMode: 'GATEWAY' }],
          contexts: [],
          dataScopes: ['QMS-READ'],
        }),
        D('3'),
        JSON.stringify({ fleetTags: ['plant-shanghai'], allowedExecutionModes: ['GATEWAY', 'CONNECTOR'] }),
        D('9'),
        JSON.stringify({ userId: PRINCIPAL, orgPositionIds: [POSITION_ID] }),
        D('4'),
      ],
    );

    // FLT 资源：直接写权威表（等价于注册完成后的状态），E-01 只读该事实。
    await client.query(
      `INSERT INTO flt_dsh_resource
         (resource_id,tenant_id,node_id,runtime_instance_id,display_name,fleet_tags,runtime,
          registration_status,tenant_binding,node_key_id,node_public_key,certificate_fingerprint,
          attestation_digest,attested_at,attestation_expires_at,attestation_state,owner_user_id)
       VALUES ($1,$2,'node-hdr-idem','dsh-hdr-idem','header 幂等测试资源',ARRAY['plant-shanghai'],
          '{"type":"dsh","version":"0.2.2-rc.1"}'::jsonb,'REGISTERED',$2,'key.hdr-idem','test-node-public-key','fp-node-hdr-idem',
          $3,now(),now()+interval '2 hours','VALID',$4)`,
      [RESOURCE_ID, TENANT, D('5'), PRINCIPAL],
    );
  } finally {
    await client.end();
  }
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.DELIV_SESSION_MANIFEST_PRIVATE_KEY = fixture.sessionConfig.privateKey;
  process.env.DELIV_SESSION_MANIFEST_PUBLIC_KEY = fixture.sessionConfig.publicKey;
  process.env.DELIV_SESSION_LEASE_PRIVATE_KEY = fixture.leaseConfig.privateKey;
  process.env.DELIV_SESSION_LEASE_PUBLIC_KEY = fixture.leaseConfig.publicKey;
  process.env.RELEASE_TRUSTED_PUBLIC_KEYS = JSON.stringify([
    { keyId: fixture.releaseConfig.keyId, publicKey: fixture.releaseConfig.publicKey },
  ]);
  delete process.env.DELIV_RESOURCE_TRUSTED_PUBLIC_KEYS;

  releaseManifest = fixture.buildReleaseManifest();
  port = await freePort();
  dataDir = `.pgdata-test-e01-header-idem-${process.pid}-${Date.now().toString(36)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: DB_USER, password: DB_PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  await seedAuthority();

  pool = new Pool({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const h = req.headers;
    const actions = String(h['x-actions'] ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    if (typeof h['x-node'] === 'string' && h['x-node']) {
      req.auth = {
        nodeId: h['x-node'],
        tenantId: String(h['x-tenant'] ?? TENANT),
        fingerprint: typeof h['x-fingerprint'] === 'string' ? h['x-fingerprint'] : 'fp-node-hdr-idem',
        actions,
      };
      return;
    }
    if (typeof h['x-principal'] !== 'string' || !h['x-principal']) return;
    const tenants = String(h['x-tenants'] ?? TENANT).split(',').map((item) => item.trim()).filter(Boolean);
    req.auth = {
      userId: h['x-principal'],
      roles: String(h['x-roles'] ?? '').split(',').map((item) => item.trim()).filter(Boolean),
      tenantIds: tenants,
      defaultTenantId: tenants[0] ?? null,
      actions,
    };
  });
  // 生产装配顺序（index.ts）：先 registerV1（旧全局钩子 + 资产钩子），再 delivery 路由。
  registerV1(app, pool);
  registerDeliverySessions(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) rmSync(fileURLToPath(new URL(`../${dataDir}`, import.meta.url)), { recursive: true, force: true });
});

test('task-46 A：header key 同载荷 → 202 首次 + 200 重放（Idempotent-Replay/Location），body key 语义一致', async (t) => {
  const key = nextId('task46-header-replay');
  const first = await createSession({ key });
  assert.equal(first.status, 202, first.text);
  const sessionId = first.json.sessionId;
  assert.ok(sessionId, '首次建会话必须返回 sessionId');
  assert.equal(first.headers.location, `/api/v1/market/sessions/${sessionId}`);
  assert.equal(first.headers['idempotent-replay'], undefined, '首次响应不得标记为重放');

  // E-01 的 canonical 幂等在 market_session；旧全局键空间不得记账（否则旧钩子会再次污染）。
  assert.deepEqual(await legacyRows(key), [], 'E-01 不得写入 legacy request_idempotency');

  const replay = await createSession({ key });
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.headers['idempotent-replay'], 'true', '重放必须带 Idempotent-Replay');
  assert.equal(replay.headers.location, `/api/v1/market/sessions/${sessionId}`);
  assert.equal(replay.json.sessionId, sessionId);
  assert.deepEqual(await legacyRows(key), [], '重放也不得写 legacy request_idempotency');

  // body key 与 header key 是同一 canonical 作用域：只用 body 重放同样命中首会话。
  const bodyReplay = await createSession({ bodyKey: key });
  assert.equal(bodyReplay.status, 200, bodyReplay.text);
  assert.equal(bodyReplay.headers['idempotent-replay'], 'true');
  assert.equal(bodyReplay.json.sessionId, sessionId);

  assert.equal((await sessionRows(key)).length, 1, '同键同载荷只允许一条会话');
  t.diagnostic(`A first=202 replay=200 200 body-replay session=${sessionId} legacyRows=0`);
});

test('task-46 B：header key 异载荷 → 409（不得回放首响应），且只有一条会话', async (t) => {
  const key = nextId('task46-header-conflict');
  const first = await createSession({ key });
  assert.equal(first.status, 202, first.text);
  const sessionId = first.json.sessionId;

  const conflict = await createSession({ key, overrides: { purpose: '不同载荷必须冲突（task-46 B）' } });
  t.diagnostic(`B conflict ${conflict.status} ${conflict.text}`);
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.json.error.code, 'IDEMPOTENT_CONFLICT');
  assert.equal(conflict.headers['idempotent-replay'], undefined, '409 不得标记为重放');
  assert.equal(conflict.json.sessionId, undefined, '409 不得回放首会话 body');
  assert.notEqual(conflict.status, 202);

  assert.deepEqual(await legacyRows(key), [], '异载荷冲突不得写 legacy 键空间');
  const rows = await sessionRows(key);
  assert.equal(rows.length, 1, '异载荷不得再创建会话');
  assert.equal(rows[0].session_id, sessionId);
});

test('task-46 C：跨路由复用同一 header key → 双向都不命中别的路由响应', async (t) => {
  // C1：key 先用于 /api/v1/roles（旧钩子记账），再用于 E-01 —— E-01 不得回放 role body。
  const sharedKey = nextId('task46-cross-route');
  const roleId = nextId('role.task46.c1');
  const roleBody = { id: roleId, name: 'task-46 C1 Role' };
  const roleFirst = await createRole({ key: sharedKey, body: roleBody });
  assert.equal(roleFirst.status, 200, roleFirst.text);
  assert.equal(roleFirst.json.id, roleId);
  const storedRole = await legacyRows(sharedKey);
  assert.equal(storedRole.length, 1, 'roles 路由仍由旧钩子记账');
  assert.equal(storedRole[0].response.body.id, roleId);

  const sessionAfterRoleKey = await createSession({ key: sharedKey });
  t.diagnostic(`C1 E-01 with role key ${sessionAfterRoleKey.status} ${sessionAfterRoleKey.text}`);
  assert.equal(sessionAfterRoleKey.status, 202, sessionAfterRoleKey.text);
  assert.ok(sessionAfterRoleKey.json.sessionId, 'E-01 必须正常创建会话');
  assert.equal(sessionAfterRoleKey.json.id, undefined, '不得回放 role body');
  assert.notEqual(sessionAfterRoleKey.json.sessionId, roleId);
  // 旧钩子的 role 记录保持不变，E-01 没有覆盖/新增。
  const roleRowsAfter = await legacyRows(sharedKey);
  assert.equal(roleRowsAfter.length, 1);
  assert.equal(roleRowsAfter[0].response.body.id, roleId);

  // C2：key 先用于 E-01（canonical，不进旧键空间），再用于 /api/v1/roles —— roles 正常执行。
  const e01Key = nextId('task46-cross-route-e01');
  const created = await createSession({ key: e01Key });
  assert.equal(created.status, 202, created.text);
  assert.deepEqual(await legacyRows(e01Key), [], 'E-01 key 不得出现在 legacy 键空间');

  const roleId2 = nextId('role.task46.c2');
  const roleAfterE01 = await createRole({ key: e01Key, body: { id: roleId2, name: 'task-46 C2 Role' } });
  t.diagnostic(`C2 roles with E-01 key ${roleAfterE01.status} ${roleAfterE01.text}`);
  assert.equal(roleAfterE01.status, 200, roleAfterE01.text);
  assert.equal(roleAfterE01.json.id, roleId2);
  assert.equal(roleAfterE01.json.sessionId, undefined, '不得回放 E-01 会话 body');
  const storedAfter = await legacyRows(e01Key);
  assert.equal(storedAfter.length, 1, 'roles 路由仍按旧钩子记账');
  assert.equal(storedAfter[0].response.body.id, roleId2);
});

test('task-46 D：其他路由旧钩子 X-5/P0-2 行为不变（含同键异载荷回放首响应）', async (t) => {
  const key = nextId('task46-legacy-unchanged');
  const roleId = nextId('role.task46.d1');
  const first = await createRole({ key, body: { id: roleId, name: 'task-46 D First' } });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.id, roleId);

  // X-5/P0-2 既有行为：旧全局钩子只按 key 回放首响应，不比较载荷。本卡不得改变它。
  const replayed = await createRole({ key, body: { id: nextId('role.task46.d2'), name: 'task-46 D Other Payload' } });
  assert.equal(replayed.status, first.status, '旧钩子同键重放保持首响应状态');
  assert.deepEqual(replayed.json, first.json, '旧钩子同键异载荷仍回放首响应（X-5/P0-2 保持）');
  assert.equal((await legacyRows(key)).length, 1, '旧钩子只记一条');

  const otherRole = await pool.query('SELECT 1 FROM role_definition WHERE name=$1', ['task-46 D Other Payload']);
  assert.equal(otherRole.rows.length, 0, '被旧钩子短路的异载荷不得落库');
  t.diagnostic(`D roles key replay kept legacy semantics; legacyRows=1`);
});

test('task-46 E：header/body 都传时——相等即同键，不等 400 IDEMPOTENCY_KEY_CONFLICT', async (t) => {
  const sameKey = nextId('task46-both-same');
  const both = await createSession({ key: sameKey, bodyKey: sameKey });
  assert.equal(both.status, 202, both.text);
  const sessionId = both.json.sessionId;
  const replay = await createSession({ key: sameKey });
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.json.sessionId, sessionId);

  const headerKey = nextId('task46-both-header');
  const bodyKey = nextId('task46-both-body');
  const conflict = await createSession({ key: headerKey, bodyKey });
  assert.equal(conflict.status, 400, conflict.text);
  assert.equal(conflict.json.error.code, 'IDEMPOTENCY_KEY_CONFLICT');
  assert.deepEqual(await legacyRows(headerKey), []);
  assert.deepEqual(await legacyRows(bodyKey), []);
  assert.equal((await sessionRows(headerKey)).length, 0, '冲突请求不得创建会话');
  assert.equal((await sessionRows(bodyKey)).length, 0, '冲突请求不得创建会话（body key）');
  t.diagnostic(`E both-same replay=200; differ=400 IDEMPOTENCY_KEY_CONFLICT`);
});

test('task-46 F：header key 多次重放后 E-01 决策行仍只有一行', async (t) => {
  const key = nextId('task46-decision-once');
  const first = await createSession({ key });
  assert.equal(first.status, 202, first.text);
  const sessionId = first.json.sessionId;
  const before = await sessionDecisionRows(sessionId);
  assert.equal(before.length, 1, `首次建会话应恰好一条决策行，实际 ${before.length}`);

  for (let i = 0; i < 2; i += 1) {
    const replay = await createSession({ key });
    assert.equal(replay.status, 200, replay.text);
    assert.equal(replay.json.sessionId, sessionId);
  }

  const after = await sessionDecisionRows(sessionId);
  assert.equal(after.length, 1, '多次重放不得重复写决策行');
  assert.equal(after[0].id, before[0].id, '重放必须命中同一决策 id');
  assert.equal(after[0].decision, 'ALLOW');
  assert.equal(after[0].reason, 'SESSION_CREATE_ALLOWED');
  t.diagnostic(`F session=${sessionId} decisions=1 decisionId=${after[0].id}`);
});
