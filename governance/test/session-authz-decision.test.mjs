// EAAGP-P1-STABILITY / task-42：E-01 会话级授权决策持久化（OBS 第 4 项收口）测试。
//
// 真实性边界：
//   - embedded-postgres 真实实例 + `governance/db/migrations.mjs` 全量迁移；
//   - 真实 Fastify 路由：`registerDeliverySessions`（E-01）与 `registerSessionObservability`（OBS 详情）；
//   - 人类身份用请求头注入（生产为 SSO/JWT；全局 onRequest 在 index.ts 完成 token 校验）；
//   - ReleaseManifest/Grant/岗位投影/DSHResource 为真实表写入；签名密钥为测试生成
//     （`deliv-fixture.mjs`），不代表生产 KMS。
//
// 覆盖：
//   AC-4：成功建会话 → `authorization_decisions` 有 `mkt.session.create` 行且按 session 可查；
//   AC-5：OBS 详情第 4 项返回真实决策（不再 PDP_DECISION_NOT_RECORDED）；
//   AC-6：未授权建会话 → 403 + deny 决策行（不泄漏 purpose/dataScope 等敏感原文）；
//   幂等：同 Idempotency-Key 重放 allow/deny 都只写一行；无决策行时保持 null + reason。
//   task-47：早期 403 deny 行与 allow 行写同一算法/同一覆盖字段的完整 requestDigest；
//            无 body（无 E-01 字段）时保持 NULL；部分参数兜底摘要已删除（grep 无引用）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import { registerSessionObservability } from '../src/delivery/session-observability.ts';
import { digestContent } from '../src/compiler.ts';
import { createDeliveryFixture } from './deliv-fixture.mjs';

const TENANT = 'tenant-a';
const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const DB = 'mfg_session_authz_decision_test';
const POSITION_ID = 'pos.quality.analyst';
const GRANT_ID = 'agr_authz_decision_001';
const RELEASE_ID = 'rel_001';
const RESOURCE_ID = 'dshres.tenant-a.node-authz.dsh-authz';
const PRINCIPAL = 'zhangsan';

const D = (char) => `sha256:${char.repeat(64)}`;
const fixture = createDeliveryFixture();

let epg;
let port;
let dataDir;
let pool;
let app;
let releaseManifest;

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
    listingId: 'lst_authz_decision_001',
    grantId: GRANT_ID,
    purpose: '质量异常分析（E-01 授权决策测试）',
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

async function createSessionHttp({ key, overrides = {}, h = headers() } = {}) {
  return request('POST', '/api/v1/market/sessions', {
    headers: { ...h, ...(key ? { 'idempotency-key': key } : {}) },
    payload: createBody(overrides),
  });
}

async function sessionDecisionRows(sessionId) {
  const { rows } = await pool.query(
    `SELECT * FROM authorization_decisions
      WHERE action='mkt.session.create'
        AND (resource=$1 OR resource=$2 OR (environment->>'sessionId')=$3)
      ORDER BY decided_at ASC, id ASC`,
    [`market-session:${sessionId}`, sessionId, sessionId],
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
       VALUES ($1,$2,'ACTIVE','ORG_POSITION',$3,$4,'lst_authz_decision_001','PUBLISHED','lrev_002',$5,
          'rpkg_001',$6,$7,$8,$9,$10,$11,NULL,1,'apv.test',$12,$13,'授权决策测试 Grant','grant-fixture-authz',$14,3)`,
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
       VALUES ($1,$2,'node-authz','dsh-authz','授权决策测试资源',ARRAY['plant-shanghai'],
          '{"type":"dsh","version":"0.2.2-rc.1"}'::jsonb,'REGISTERED',$2,'key.authz','test-node-public-key','fp-node-authz',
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
  dataDir = `.pgdata-test-session-authz-${process.pid}-${Date.now().toString(36)}`;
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
        fingerprint: typeof h['x-fingerprint'] === 'string' ? h['x-fingerprint'] : 'fp-node-authz',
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
  registerDeliverySessions(app, pool);
  registerSessionObservability(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) rmSync(fileURLToPath(new URL(`../${dataDir}`, import.meta.url)), { recursive: true, force: true });
});

test('AC-4/AC-5：成功建会话落 allow 决策并可被 OBS 详情读为真实决策', async (t) => {
  const created = await createSessionHttp({ key: 'authz-allow-1' });
  assert.equal(created.status, 202, created.text);
  const sessionId = created.json.sessionId;
  assert.ok(sessionId);

  const rows = await sessionDecisionRows(sessionId);
  assert.equal(rows.length, 1, `应恰好一条 E-01 决策行，实际 ${rows.length}`);
  const row = rows[0];
  assert.equal(row.action, 'mkt.session.create');
  assert.equal(row.decision, 'ALLOW');
  assert.equal(row.reason, 'SESSION_CREATE_ALLOWED');
  assert.equal(row.subject, PRINCIPAL);
  assert.equal(row.subject_kind, 'human');
  assert.equal(row.tenant_id, TENANT);
  assert.equal(row.resource, `market-session:${sessionId}`);
  assert.match(String(row.policy_version), /^pol_[0-9a-f]{16}$/);
  assert.match(String(row.policy_digest), /^sha256:[0-9a-f]{64}$/);
  assert.ok(row.request_id, 'request_id 必须落库');
  assert.ok(row.request_hash, 'request_hash 必须落库');
  const environment = typeof row.environment === 'string' ? JSON.parse(row.environment) : row.environment;
  assert.equal(environment.sessionId, sessionId);
  assert.equal(environment.grantId, GRANT_ID);
  assert.equal(environment.orgPositionId, POSITION_ID);
  assert.equal(environment.resourceId, RESOURCE_ID);
  assert.equal(environment.sessionCreated, true);

  const detail = await request('GET', `/api/v1/tenants/${TENANT}/sessions/${sessionId}`, { headers: headers() });
  assert.equal(detail.status, 200, detail.text);
  const decision = detail.json.authorization.decision;
  assert.ok(decision, 'OBS 详情必须返回真实决策，不再是 null');
  assert.equal(decision.decision, 'ALLOW');
  assert.equal(decision.reason, 'SESSION_CREATE_ALLOWED');
  assert.equal(decision.reasonCode, 'SESSION_CREATE_ALLOWED');
  assert.equal(decision.decisionId, row.id);
  assert.equal(decision.policyVersion, row.policy_version);
  assert.ok(Number.isFinite(Date.parse(decision.decidedAt)), `decidedAt 必须可解析: ${decision.decidedAt}`);
  assert.equal(detail.json.authorization.decisionMissingReason, null);
  assert.equal(
    detail.json.missing.some((item) => item.field === 'authorization.decision' && item.reason === 'PDP_DECISION_NOT_RECORDED'),
    false,
    '有决策行时不得再标 PDP_DECISION_NOT_RECORDED',
  );
  t.diagnostic(`session=${sessionId} decisionId=${decision.decisionId} policy=${decision.policyVersion}`);
  t.diagnostic(`decision-row=${JSON.stringify({
    id: row.id,
    subject: row.subject,
    resource: row.resource,
    action: row.action,
    decision: row.decision,
    reason: row.reason,
    tenant_id: row.tenant_id,
    subject_kind: row.subject_kind,
    request_id: row.request_id,
    policy_version: row.policy_version,
    policy_digest: row.policy_digest,
    environment,
  })}`);
  t.diagnostic(`OBS authorization=${JSON.stringify(detail.json.authorization.decision)}`);
});

test('幂等：同 Idempotency-Key 重放 allow 只写一条决策', async (t) => {
  const key = 'authz-allow-replay-1';
  const first = await createSessionHttp({ key });
  assert.equal(first.status, 202, first.text);
  const sessionId = first.json.sessionId;
  const rowsBefore = await sessionDecisionRows(sessionId);
  assert.equal(rowsBefore.length, 1);

  const replay = await createSessionHttp({ key });
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.equal(replay.json.sessionId, sessionId);

  const rowsAfter = await sessionDecisionRows(sessionId);
  assert.equal(rowsAfter.length, 1, '重放不得重复写决策行');
  assert.equal(rowsAfter[0].id, rowsBefore[0].id, '重放必须命中同一决策 id');
  t.diagnostic(`replay session=${sessionId} decisions=${rowsAfter.length} decisionId=${rowsAfter[0].id}`);
});

test('AC-6：未授权建会话被拒并写 deny 决策（不泄漏敏感上下文）', async (t) => {
  const deniedHeaders = headers({ 'x-principal': 'eve', 'x-roles': 'viewer' });
  const denied = await createSessionHttp({ key: 'authz-deny-1', h: deniedHeaders });
  assert.equal(denied.status, 403, denied.text);
  assert.equal(denied.json.error.code, 'AUTHZ_DENIED');
  assert.ok(denied.json.error.requestId, '拒绝响应必须带 requestId');

  const { rows } = await pool.query(
    `SELECT * FROM authorization_decisions
      WHERE action='mkt.session.create' AND decision='DENY' AND subject='eve'
      ORDER BY decided_at DESC, id DESC`,
  );
  assert.equal(rows.length, 1, `应恰好一条 deny 决策行，实际 ${rows.length}`);
  const row = rows[0];
  assert.equal(row.reason, 'AUTHZ_DENIED');
  assert.equal(row.tenant_id, TENANT);
  assert.equal(row.request_id, denied.json.error.requestId);
  assert.match(String(row.resource), /^market-session-request:[0-9a-f]{24}$/);
  const environment = typeof row.environment === 'string' ? JSON.parse(row.environment) : row.environment;
  assert.equal(environment.sessionId, null);
  assert.equal(environment.sessionCreated, false);
  assert.equal(environment.grantId, GRANT_ID);
  assert.equal(environment.orgPositionId, POSITION_ID);
  assert.ok(row.policy_version, 'deny 决策也记录 policy_version');
  assert.equal(
    row.request_hash,
    fullRequestDigestOf(createBody()),
    '动作缺失的早期 403 也写与 allow 行同一算法/同一字段的完整 requestDigest（task-47 前移）',
  );

  const serialized = JSON.stringify(row);
  assert.equal(serialized.includes('质量异常'), false, '不得把 purpose 原文写入决策审计');
  assert.equal(serialized.includes('QMS-READ'), false, '不得把 dataScope 原文写入决策审计');

  // deny 重放（同 Idempotency-Key）不得重复写：内容寻址 id + ON CONFLICT (id) 去重。
  const replay = await createSessionHttp({ key: 'authz-deny-1', h: deniedHeaders });
  assert.equal(replay.status, 403, replay.text);
  const after = await pool.query(
    `SELECT count(*)::int AS count FROM authorization_decisions
      WHERE action='mkt.session.create' AND decision='DENY' AND subject='eve'`,
  );
  assert.equal(Number(after.rows[0].count), 1, 'deny 重放不得重复写决策行');
  t.diagnostic(`deny resource=${row.resource} requestId=${row.request_id} decisions=${after.rows[0].count}`);
  t.diagnostic(`deny-row=${JSON.stringify({
    id: row.id,
    subject: row.subject,
    resource: row.resource,
    action: row.action,
    decision: row.decision,
    reason: row.reason,
    tenant_id: row.tenant_id,
    request_id: row.request_id,
    policy_version: row.policy_version,
    environment,
  })}`);
});

test('AC-6 补充：node 系统身份被 HUMAN_ONLY 拒绝并写 deny（subject_kind=node）', async (t) => {
  const denied = await request('POST', '/api/v1/market/sessions', {
    headers: {
      'x-node': 'node-x',
      'x-tenant': TENANT,
      'x-actions': 'mkt.session.create',
      'content-type': 'application/json',
      'idempotency-key': 'authz-node-deny-1',
    },
    payload: createBody(),
  });
  assert.equal(denied.status, 403, denied.text);
  assert.equal(denied.json.error.code, 'HUMAN_ONLY');

  const { rows } = await pool.query(
    `SELECT * FROM authorization_decisions
      WHERE action='mkt.session.create' AND subject='node-x'`,
  );
  assert.equal(rows.length, 1, 'node 身份拒绝也必须留下 deny 决策');
  assert.equal(rows[0].decision, 'DENY');
  assert.equal(rows[0].reason, 'HUMAN_ONLY');
  assert.equal(rows[0].subject_kind, 'node');
  assert.equal(rows[0].tenant_id, TENANT);
  const environment = typeof rows[0].environment === 'string' ? JSON.parse(rows[0].environment) : rows[0].environment;
  assert.equal(environment.sessionId, null);
  assert.equal(environment.sessionCreated, false);
  t.diagnostic(`node-deny subject=${rows[0].subject} kind=${rows[0].subject_kind} reason=${rows[0].reason}`);
});

test('缺失语义：无决策行的会话仍返回 decision:null + PDP_DECISION_NOT_RECORDED', async (t) => {
  const created = await createSessionHttp({ key: 'authz-missing-1' });
  assert.equal(created.status, 202, created.text);
  const sessionId = created.json.sessionId;
  await pool.query(
    `DELETE FROM authorization_decisions
      WHERE action='mkt.session.create' AND (resource=$1 OR (environment->>'sessionId')=$2)`,
    [`market-session:${sessionId}`, sessionId],
  );

  const detail = await request('GET', `/api/v1/tenants/${TENANT}/sessions/${sessionId}`, { headers: headers() });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.authorization.decision, null);
  assert.equal(detail.json.authorization.decisionMissingReason, 'PDP_DECISION_NOT_RECORDED');
  assert.ok(detail.json.missing.some(
    (item) => item.field === 'authorization.decision' && item.reason === 'PDP_DECISION_NOT_RECORDED',
  ));
  t.diagnostic(`missing session=${sessionId} reason=${detail.json.authorization.decisionMissingReason}`);
});

// ---------------------------------------------------------------------------------------------
// EAAGP-PHASE1-CLOSURE / task-47（承接 task-45 / P1-STABILITY QA N-1）：统一 request_hash 口径
// ---------------------------------------------------------------------------------------------
//
// 契约 `session-observability.md` §4.3.1：request_hash 是请求级追溯手段；可计算 E-01 请求摘要时
// 必须写，连 E-01 关键字段都拿不到的早期 403 允许 NULL（替代追溯键：request_id + 请求级 resource）。
//
// task-47：完整 requestDigest 前移到 `assertResourceGate` 之前（handler 入口 / body 解析后），
// 早期 403 deny 行与 allow 行写**同一算法、同一覆盖字段**的摘要；部分参数兜底摘要函数
// 已删除（grep 无引用），不再存在「部分参数摘要」。下面的 `fullRequestDigestOf` 独立复算
// 同一字段集合（tenant / orgPosition / listing / grant / purpose / requestedRelease / dataScope / resource）。

const UNREGISTERED_RESOURCE_ID = 'dshres.tenant-a.node-authz.dsh-unregistered';
const REQUEST_HASH_RE = /^sha256:[0-9a-f]{64}$/;

function trimmedOrNull(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function fullRequestDigestOf(body) {
  // 与 `session-api.ts#e01RequestDigestOf` 同字段（digestContent 内部按 key 排序，顺序无关）；
  // 缺失/空串按 null 归一（production 的 `trimmedString` 同样返回 null）。
  return digestContent({
    tenantId: body.tenantId ?? null,
    orgPositionId: trimmedOrNull(body.orgPositionId),
    listingId: trimmedOrNull(body.listingId),
    grantId: trimmedOrNull(body.grantId),
    purpose: trimmedOrNull(body.purpose),
    requestedReleaseId: trimmedOrNull(body.requestedReleaseId),
    dataScopeRequests: Array.isArray(body.dataScopeRequests)
      ? body.dataScopeRequests.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
      : [],
    resourceId: trimmedOrNull(body.resourceId),
  });
}

async function denyRowsForSubject(subject) {
  const { rows } = await pool.query(
    `SELECT * FROM authorization_decisions
      WHERE action='mkt.session.create' AND decision='DENY' AND subject=$1
      ORDER BY decided_at ASC, id ASC`,
    [subject],
  );
  return rows;
}

test('task-47：未注册资源早期 403 的 deny 行写入完整 requestDigest，且同请求重放/换幂等键摘要稳定', async (t) => {
  const principal = 'n1-unregistered';
  const h = headers({ 'x-principal': principal });
  const overrides = { resourceId: UNREGISTERED_RESOURCE_ID };
  const expected = fullRequestDigestOf(createBody(overrides));

  const denied = await createSessionHttp({ key: 'authz-n1-unregistered-1', h, overrides });
  assert.equal(denied.status, 403, denied.text);
  assert.equal(denied.json.error.code, 'SHR_RESOURCE_NOT_REGISTERED');

  const rows = await denyRowsForSubject(principal);
  assert.equal(rows.length, 1, `应恰好一条 deny 决策行，实际 ${rows.length}`);
  const row = rows[0];
  assert.equal(row.reason, 'SHR_RESOURCE_NOT_REGISTERED');
  assert.equal(row.request_id, denied.json.error.requestId);
  assert.match(String(row.resource), /^market-session-request:[0-9a-f]{24}$/);
  assert.match(String(row.request_hash), REQUEST_HASH_RE, '早期 403 deny 行的 request_hash 必须非空（N-1）');
  assert.equal(row.request_hash, expected, '早期 403 必须写与 allow 行同一算法/同一覆盖字段的完整摘要');

  // 同请求重放（同 Idempotency-Key）：内容寻址 id 命中原行，不新增、不改写。
  const replay = await createSessionHttp({ key: 'authz-n1-unregistered-1', h, overrides });
  assert.equal(replay.status, 403, replay.text);
  assert.equal(replay.json.error.code, 'SHR_RESOURCE_NOT_REGISTERED');
  const afterReplay = await denyRowsForSubject(principal);
  assert.equal(afterReplay.length, 1, 'deny 重放不得重复写决策行');
  assert.equal(afterReplay[0].id, row.id, '重放必须命中同一决策 id');
  assert.equal(afterReplay[0].request_hash, row.request_hash);

  // 同请求、不同幂等键：request_hash 只由请求参数决定（不含 requestId / 幂等键），故仍一致；
  // 决策行按既有语义各自成行（每次拒绝是独立审计事件）。
  const otherKey = await createSessionHttp({ key: 'authz-n1-unregistered-2', h, overrides });
  assert.equal(otherKey.status, 403, otherKey.text);
  const afterOtherKey = await denyRowsForSubject(principal);
  assert.equal(afterOtherKey.length, 2, '不同幂等键的拒绝按既有语义各自成行');
  assert.ok(afterOtherKey.every((item) => item.request_hash === expected), 'request_hash 不得随 requestId/幂等键变化');
  t.diagnostic(`unregistered requestId=${row.request_id} request_hash=${row.request_hash} rows=${afterOtherKey.length}`);
});

test('task-47：跨租户早期 403 的 deny 行写入完整 requestDigest，且同请求重放/换幂等键摘要稳定', async (t) => {
  const principal = 'n1-cross-tenant';
  // 调用者只有 tenant-b 成员资格，却请求 tenant-a → resolveTenant 在任何资源门禁前 403。
  const h = headers({ 'x-principal': principal, 'x-tenants': 'tenant-b' });

  const denied = await createSessionHttp({ key: 'authz-n1-cross-tenant-1', h });
  assert.equal(denied.status, 403, denied.text);
  assert.equal(denied.json.error.code, 'AUTHZ_DENIED');

  const rows = await denyRowsForSubject(principal);
  assert.equal(rows.length, 1, `应恰好一条 deny 决策行，实际 ${rows.length}`);
  const row = rows[0];
  assert.equal(row.reason, 'AUTHZ_DENIED');
  assert.equal(row.tenant_id, 'tenant-b', '审计租户取调用者自身租户（不伪造请求租户）');
  assert.equal(row.request_id, denied.json.error.requestId);
  assert.match(String(row.request_hash), REQUEST_HASH_RE, '跨租户 403 deny 行的 request_hash 必须非空（N-1）');
  // 摘要覆盖请求声明的 tenant（tenant-a），与同一 payload 的 allow 行一致；审计 tenant_id 仍是调用者租户。
  const expected = fullRequestDigestOf(createBody());
  assert.equal(row.request_hash, expected);

  const replay = await createSessionHttp({ key: 'authz-n1-cross-tenant-1', h });
  assert.equal(replay.status, 403, replay.text);
  const afterReplay = await denyRowsForSubject(principal);
  assert.equal(afterReplay.length, 1, 'deny 重放不得重复写决策行');
  assert.equal(afterReplay[0].id, row.id);
  assert.equal(afterReplay[0].request_hash, row.request_hash);

  const otherKey = await createSessionHttp({ key: 'authz-n1-cross-tenant-2', h });
  assert.equal(otherKey.status, 403, otherKey.text);
  const afterOtherKey = await denyRowsForSubject(principal);
  assert.equal(afterOtherKey.length, 2);
  assert.ok(afterOtherKey.every((item) => item.request_hash === expected));
  t.diagnostic(`cross-tenant requestId=${row.request_id} request_hash=${row.request_hash} rows=${afterOtherKey.length}`);
});

test('task-47 同口径：同一 E-01 请求的 allow 行与跨租户 deny 行写相同 request_hash', async (t) => {
  const body = createBody();
  const created = await createSessionHttp({ key: 'authz-n1-same-caliber-allow-1' });
  assert.equal(created.status, 202, created.text);
  const allowRows = await sessionDecisionRows(created.json.sessionId);
  assert.equal(allowRows.length, 1);
  const allowRow = allowRows[0];
  assert.equal(allowRow.decision, 'ALLOW');
  assert.equal(allowRow.request_hash, fullRequestDigestOf(body), 'allow 行写完整 requestDigest');

  const principal = 'n1-same-caliber';
  const denied = await createSessionHttp({
    key: 'authz-n1-same-caliber-deny-1',
    h: headers({ 'x-principal': principal, 'x-tenants': 'tenant-b' }),
  });
  assert.equal(denied.status, 403, denied.text);
  const denyRows = await denyRowsForSubject(principal);
  assert.equal(denyRows.length, 1);
  const denyRow = denyRows[0];
  assert.equal(denyRow.reason, 'AUTHZ_DENIED');
  assert.equal(
    denyRow.request_hash,
    allowRow.request_hash,
    '同一请求 payload 的早期 403 deny 行与 allow 行必须同口径（可直接跨行比较）',
  );
  assert.equal(denyRow.tenant_id, 'tenant-b');
  assert.equal(allowRow.tenant_id, TENANT);
  t.diagnostic(`same-payload allow_hash=${allowRow.request_hash} deny_hash=${denyRow.request_hash} allow_session=${created.json.sessionId}`);
});

test('task-47：业务字段缺失的早期 403（SES_ORG_POSITION_INVALID）写完整口径摘要而非 NULL', async (t) => {
  const principal = 'n1-orgpos';
  const h = headers({ 'x-principal': principal });
  const denied = await createSessionHttp({ key: 'authz-n1-orgpos-1', h, overrides: { orgPositionId: undefined } });
  assert.equal(denied.status, 403, denied.text);
  assert.equal(denied.json.error.code, 'SES_ORG_POSITION_INVALID');

  const rows = await denyRowsForSubject(principal);
  assert.equal(rows.length, 1, `应恰好一条 deny 决策行，实际 ${rows.length}`);
  const row = rows[0];
  const expected = fullRequestDigestOf(createBody({ orgPositionId: undefined }));
  assert.match(String(row.request_hash), REQUEST_HASH_RE, '字段缺失的早期 403 在 body 已解析时也必须写摘要');
  assert.equal(row.request_hash, expected, '缺失字段按 null 归一，字段集合仍与 allow 行一致');
  assert.equal(row.tenant_id, TENANT);
  t.diagnostic(`orgpos-invalid requestId=${row.request_id} request_hash=${row.request_hash}`);
});

test('task-47 最小保证：无任何 E-01 字段的早期 403 仍写 NULL（契约 §4.3.1 允许）', async (t) => {
  // 无请求体：动作/主体校验在 bodyOf 之前就 403，入口拿不到任何 E-01 关键字段，
  // 无法计算可复算的请求摘要；按契约最小保证保持 request_hash=NULL，用 request_id +
  // 请求级 resource（market-session-request:*）追溯，不得写占位/部分摘要。
  const denied = await request('POST', '/api/v1/market/sessions', {
    headers: {
      'x-node': 'node-n1-no-body',
      'x-tenant': TENANT,
      'x-actions': 'mkt.session.create',
    },
  });
  assert.equal(denied.status, 403, denied.text);
  assert.equal(denied.json.error.code, 'HUMAN_ONLY');

  const rows = await denyRowsForSubject('node-n1-no-body');
  assert.equal(rows.length, 1, `应恰好一条 deny 决策行，实际 ${rows.length}`);
  const row = rows[0];
  assert.equal(row.subject_kind, 'node');
  assert.equal(row.request_hash, null, '无 E-01 关键字段时必须保持 NULL（契约 §4.3.1）');
  assert.ok(row.request_id, 'NULL 场景必须仍写 request_id 作为追溯键');
  assert.match(String(row.resource), /^market-session-request:[0-9a-f]{24}$/);
  t.diagnostic(`no-body deny requestId=${row.request_id} request_hash=${row.request_hash} resource=${row.resource}`);
});

test('task-47：allow 行写完整 E-01 requestDigest（与 create_request_digest 同值）', async (t) => {
  const body = createBody();
  const created = await createSessionHttp({ key: 'authz-n1-allow-digest-1' });
  assert.equal(created.status, 202, created.text);
  const rows = await sessionDecisionRows(created.json.sessionId);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.decision, 'ALLOW');
  const expected = fullRequestDigestOf(body);
  assert.equal(row.request_hash, expected, 'allow 行必须写完整 requestDigest');
  const { rows: sessionRows } = await pool.query(
    'SELECT create_request_digest FROM market_session WHERE session_id=$1',
    [created.json.sessionId],
  );
  assert.equal(sessionRows[0].create_request_digest, expected, 'allow 行与 create_request_digest 必须同值');
  t.diagnostic(`allow request_hash=${row.request_hash} create_request_digest=${sessionRows[0].create_request_digest}`);
});
