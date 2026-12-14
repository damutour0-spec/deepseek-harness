// EAAGP-PHASE2-P1 / P1-7b（task-89）：`governance/src/index.ts` 的全局 `onRequest` 支持
// **纯 Bearer RIT（无 mTLS）**：三段 `EAAGP-RIT/v1` 交给 runtime-identity 完整校验
//（验签 → claims → 节点登记/纪元 → jti 撤销 → scope），通过后注入运行身份供 PEP 使用；
// 失败 fail-closed（401/403），human token 路径完全不变。
//
// 本测试走**生产装配**（`buildGovernanceApp`，与 `src/index.ts` 同一 onRequest）与**真实 Postgres**
//（embedded-postgres + 全部 migration），不使用 mTLS 证书、不注入测试身份头：
//   1) 纯 Bearer RIT → onRequest 通过 → stub PEP 看到 runtimeIdentity/runtimeBinding；
//   2) 纯 Bearer RIT → 真实生产路由（`GET /api/v1/nodes`）只返回本节点；
//   3) 真实 route-PEP（shadow）以 RIT 身份求值 → DENY 决策落 `authorization_decisions`（runtimeActor 六字段）；
//   4) 真实 route-PEP（enforce）→ 403，拒绝落 `authz_log`（PEP/权限检查不得被绕过）；
//   5) 非法（篡改签名/篡改 payload 保留原签名/未知 kid/非法 scope）、过期、撤销（jti）、跨租户 claim → 401/403 且不进入 handler；
//   6) human token 行为不变（active → 通过；非法 → 401 `{error:'unauthorized'}`）。
//
// 真实性边界：RIT 用进程内 Ed25519 **测试密钥**签发（非生产密钥）；「真实设备/浏览器走纯 Bearer RIT」
// 的真机验证需部署窗口，NOT RUN。
import assert from 'node:assert/strict';
import { randomBytes, generateKeyPairSync } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { migrations } from '../db/migrations.mjs';
import {
  issueRuntimeIdentity,
  loadRuntimeIdentityKeyring,
  signRuntimeIdentityToken,
} from '../src/runtime-identity/index.ts';
import { issueToken as issueHumanToken } from '../src/auth-tokens.ts';
import { buildGovernanceApp } from '../src/index.ts';
import { RUNTIME_AUDIT_URL_MAX_LENGTH } from '../src/runtime-identity/audit-input.ts';
import {
  RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW,
  resetRuntimeAudienceDenialAuditThrottle,
} from '../src/runtime-identity/audit-throttle.ts';
// G1-B：生产装配的端点受众注册表（RI-03 的生产级回归用真实路径常量，避免测试与路由漂移）。
import { RUNTIME_RESOLVE_PATH } from '../src/delivery/runtime-resolve.ts';
import { GATEWAY_MCP_CHECK_PATH } from '../src/gateway.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p1_7b_bearer_rit_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p1-7b-bearer-rit-${process.pid}`);
const PROBE_URL = '/__p1_7b/rit/probe';
const HUMAN_USER = 'u.human-p17b';

const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_PEM = KEY.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const JWT_SECRET = 'p17b-bearer-rit-secret-'.padEnd(32, 'x');

const ENV_KEYS = [
  'AUTH_DISABLED', 'JWT_SECRET', 'NODE_ENV', 'DEPLOYMENT_ENV', 'DATABASE_URL',
  'RUNTIME_IDENTITY_PRIVATE_KEY', 'RUNTIME_IDENTITY_PRIVATE_KEY_FILE',
  'RUNTIME_IDENTITY_PUBLIC_KEY', 'RUNTIME_IDENTITY_PUBLIC_KEY_FILE',
  'RUNTIME_IDENTITY_KEY_ID', 'RUNTIME_IDENTITY_KEY_PURPOSE',
  'RUNTIME_IDENTITY_MODE', 'RUNTIME_IDENTITY_LEGACY_JWT', 'RUNTIME_IDENTITY_VERIFICATION_KEYS',
  'AUTHZ_PEP_MODE', 'AUTHZ_PEP_ENFORCE_ROUTES', 'AUTHZ_PEP_SHADOW_ROUTES',
  'SEC_ERROR_CODE_CONTRACT', 'SERVICE_PRINCIPALS', 'SERVICE_TENANT_ID', 'LEGACY_WRITE_GUARD_MODE',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

let epg;
let client;
let pool;
let app;
let probeCalls = 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function applyFiles(db, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of files) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(db, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }
  }
}

function setEnv() {
  process.env.AUTH_DISABLED = 'false';
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.NODE_ENV = 'test';
  process.env.DEPLOYMENT_ENV = 'test';
  process.env.RUNTIME_IDENTITY_PRIVATE_KEY = PRIVATE_PEM;
  process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
  process.env.RUNTIME_IDENTITY_MODE = 'enforce';
  process.env.RUNTIME_IDENTITY_LEGACY_JWT = 'deny';
  // route-PEP 默认 shadow：真实 PDP 求值 + 决策落库（enforce 用例内单独切换）。
  process.env.AUTHZ_PEP_MODE = 'shadow';
  delete process.env.AUTHZ_PEP_ENFORCE_ROUTES;
  delete process.env.AUTHZ_PEP_SHADOW_ROUTES;
  delete process.env.SEC_ERROR_CODE_CONTRACT;
  delete process.env.SERVICE_PRINCIPALS;
  delete process.env.SERVICE_TENANT_ID;
  delete process.env.RUNTIME_IDENTITY_PUBLIC_KEY;
  delete process.env.RUNTIME_IDENTITY_PRIVATE_KEY_FILE;
  delete process.env.RUNTIME_IDENTITY_VERIFICATION_KEYS;
  delete process.env.DATABASE_URL;
  process.env.LEGACY_WRITE_GUARD_MODE = 'warn';
}

/** 生产装配（同一 `src/index.ts` onRequest）+ 仅测试用的 stub-PEP 探针路由。 */
function registerProbe(target) {
  target.get(
    PROBE_URL,
    {
      preHandler: async (req, reply) => {
        const auth = req.auth ?? {};
        const isRuntime = typeof auth.runtimeIdentity === 'string';
        const isHuman = typeof auth.userId === 'string';
        if (!isRuntime && !isHuman) return reply.code(401).send({ error: 'probe_authentication_required' });
        if (isRuntime) {
          // stub PEP：运行身份必须已验签并带 PDP 需要的 runtimeBinding；纯 Bearer 不得有 TLS 指纹。
          if (!auth.runtimeBinding || !auth.tenantId) return reply.code(403).send({ error: 'probe_runtime_binding_missing' });
          if (auth.fingerprint) return reply.code(403).send({ error: 'probe_unexpected_mtls_fingerprint' });
          const actor = req.runtimeIdentity?.runtimeActor;
          if (!actor || actor.runtimeIdentity !== auth.runtimeIdentity) return reply.code(403).send({ error: 'probe_runtime_actor_missing' });
        }
        return undefined;
      },
    },
    async (req) => {
      probeCalls += 1;
      const auth = req.auth ?? {};
      return {
        ok: true,
        principalKind: auth.userId ? 'human' : auth.kind ?? (auth.nodeId ? 'node' : auth.serviceId ? 'service' : null),
        userId: auth.userId ?? null,
        runtimeIdentity: auth.runtimeIdentity ?? null,
        tenantId: auth.tenantId ?? null,
        tenantIds: auth.tenantIds ?? [],
        nodeId: auth.nodeId ?? null,
        serviceId: auth.serviceId ?? null,
        scope: auth.scope ?? [],
        runtimeBinding: auth.runtimeBinding ?? null,
        runtimeActor: req.runtimeIdentity?.runtimeActor ?? null,
        runtimeMode: req.runtimeIdentity?.mode ?? null,
        hasFingerprint: typeof auth.fingerprint === 'string',
      };
    },
  );
}

async function issueNodeRit(overrides = {}) {
  return issueRuntimeIdentity(pool, {
    kind: 'node',
    nodeId: 'node-001',
    resourceId: 'dsh-a1',
    requestedScope: ['mkt.session.read'],
    ttlSeconds: 300,
    env: process.env,
    ...overrides,
  });
}

/** 直接用测试密钥签 claims（构造真实签名但语义越界的 token：过期/跨租户/非法 scope）。 */
function signClaims(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'eaagp-governance',
    sub: 'runtime:node:node-001',
    aud: 'eaagp-gateway',
    iat: now,
    nbf: now,
    exp: now + 300,
    jti: `rit_${randomBytes(18).toString('base64url')}`,
    tenantId: 'tenant-a',
    nodeId: 'node-001',
    resourceId: 'dsh-a1',
    kind: 'node',
    scope: ['mkt.session.read'],
    revocationEpoch: 1,
    ...overrides,
  };
  const keyring = loadRuntimeIdentityKeyring({ env: process.env, nowSeconds: now });
  return signRuntimeIdentityToken(claims, { keyring }).token;
}

function inject(url, token, method = 'GET') {
  return app.inject({ method, url, headers: { authorization: `Bearer ${token}` } });
}

function bodyOf(response) {
  return response.body ? JSON.parse(response.body) : null;
}

before(async () => {
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await applyFiles(client, migrations);
  await client.query(`
    INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch) VALUES
      ('node-001','node one','tenant-a','active','enrolled',1),
      ('node-b','node b','tenant-b','active','enrolled',1)
  `);
  await client.query("INSERT INTO tenants (id,code,name) VALUES ('tenant-a','tenant-a','Tenant A') ON CONFLICT (id) DO NOTHING");
  await client.query("INSERT INTO tenants (id,code,name) VALUES ('tenant-b','tenant-b','Tenant B') ON CONFLICT (id) DO NOTHING");
  await client.query("INSERT INTO users (id,name,status) VALUES ($1,'Human P17B','active')", [HUMAN_USER]);
  await client.query("INSERT INTO user_tenants (user_id,tenant_id,is_default) VALUES ($1,'tenant-a',true)", [HUMAN_USER]);
  await client.query("INSERT INTO role_assignment (user_id,role,tenant_id) VALUES ($1,'viewer','tenant-a')", [HUMAN_USER]);

  setEnv();
  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  app = buildGovernanceApp(pool, Fastify({ logger: false }));
  registerProbe(app);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  try { await client?.end(); } catch { /* ignore */ }
  await epg?.stop().catch(() => {});
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('纯 Bearer RIT（无 mTLS）：生产 onRequest 通过，stub PEP 收到 runtimeIdentity + runtimeBinding', async () => {
  const rit = await issueNodeRit();
  const before = probeCalls;
  const response = await inject(PROBE_URL, rit.token);
  assert.equal(response.statusCode, 200, response.body);
  const body = bodyOf(response);
  assert.equal(probeCalls, before + 1);
  assert.equal(body.principalKind, 'node');
  assert.equal(body.runtimeIdentity, 'runtime:node:node-001');
  assert.equal(body.nodeId, 'node-001');
  assert.equal(body.tenantId, 'tenant-a');
  assert.deepEqual(body.tenantIds, ['tenant-a']);
  assert.deepEqual(body.scope, ['mkt.session.read']);
  assert.equal(body.hasFingerprint, false, '纯 Bearer RIT 不应有 mTLS 指纹');
  assert.ok(body.runtimeBinding, 'PDP 需要 runtimeBinding');
  assert.equal(body.runtimeBinding.nodeId, 'node-001');
  assert.equal(body.runtimeBinding.resourceId, 'dsh-a1');
  assert.equal(body.runtimeBinding.revocationEpoch, 1);
  assert.equal(body.runtimeBinding.sessionId, null);
  assert.deepEqual(body.runtimeActor, {
    runtimeIdentity: 'runtime:node:node-001',
    tenantId: 'tenant-a',
    sessionId: null,
    taskId: null,
    grantId: null,
    delegatedBy: null,
  });
});

test('纯 Bearer RIT 可到达真实生产路由（GET /api/v1/nodes 只返回本节点）', async () => {
  const rit = await issueNodeRit();
  const response = await inject('/api/v1/nodes', rit.token);
  assert.equal(response.statusCode, 200, response.body);
  const body = bodyOf(response);
  assert.equal(Array.isArray(body.items), true);
  assert.deepEqual(body.items.map((item) => item.id), ['node-001']);
});

// ============================== G1-B：生产受众门（端点受众注册表） ==============================

test('G1-B/RI-03（生产装配）：aud=eaagp-runtime-resolve 的 RIT 打 /gateway/mcp/check → 受众门 401 AUDIENCE_MISMATCH，不进入路由', async () => {
  const token = signClaims({ aud: 'eaagp-runtime-resolve' });
  const beforeDecisions = Number((await pool.query("SELECT count(*)::int AS n FROM authorization_decisions WHERE action='gateway.mcp'")).rows[0].n);
  const response = await app.inject({
    method: 'POST',
    url: GATEWAY_MCP_CHECK_PATH,
    payload: { server: 'erp', tool: 'query_work_order' },
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  // 请求在 PDP 之前被拒：不产生 gateway.mcp 决策。
  assert.equal(
    Number((await pool.query("SELECT count(*)::int AS n FROM authorization_decisions WHERE action='gateway.mcp'")).rows[0].n),
    beforeDecisions,
  );
  const audit = (await pool.query(
    `SELECT runtime_identity, tenant_id, outcome, action, details FROM runtime_audit_event
     WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'audienceGate'='endpoint-registry'
       AND details->>'endpointId'='gateway.mcp.check'
     ORDER BY occurred_at DESC LIMIT 1`,
  )).rows[0];
  assert.ok(audit, 'AC4: audience denial at the endpoint registry gate must be audited');
  assert.equal(audit.outcome, 'DENY');
  assert.equal(audit.action, 'runtime.endpoint.audience');
  assert.equal(audit.runtime_identity, 'runtime:node:node-001');
  assert.equal(audit.tenant_id, 'tenant-a');
  const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
  assert.equal(details.audienceGate, 'endpoint-registry');
  assert.equal(details.resolvedAudience, 'eaagp-gateway');
  assert.equal(details.tokenAudience, 'eaagp-runtime-resolve');
});

test('G1-B/AC2（生产装配）：aud=eaagp-gateway 的 RIT 打 resolve 端点 → 受众门 401 AUDIENCE_MISMATCH（默认 gateway 反向隔离）', async () => {
  const token = signClaims({ aud: 'eaagp-gateway' });
  const response = await app.inject({
    method: 'POST',
    url: RUNTIME_RESOLVE_PATH,
    payload: { schemaVersion: 'eaagp.runtime-resolve/v1' },
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  const audit = (await pool.query(
    `SELECT details FROM runtime_audit_event
     WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'audienceGate'='endpoint-registry'
       AND details->>'endpointId'='runtime.resolve'
     ORDER BY occurred_at DESC LIMIT 1`,
  )).rows[0];
  assert.ok(audit);
  const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
  assert.equal(details.resolvedAudience, 'eaagp-runtime-resolve');
  assert.equal(details.tokenAudience, 'eaagp-gateway');
});

test('G1-B 默认策略（生产装配）：未登记端点按 eaagp-gateway 校验——resolve 受众 RIT 打 /api/v1/nodes → 401', async () => {
  const token = signClaims({ aud: 'eaagp-runtime-resolve' });
  const response = await inject('/api/v1/nodes', token);
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  const audit = (await pool.query(
    `SELECT details FROM runtime_audit_event
     WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'audienceGate'='endpoint-registry'
       AND details->>'resolutionReason'='ROUTE_NOT_REGISTERED'
     ORDER BY occurred_at DESC LIMIT 1`,
  )).rows[0];
  assert.ok(audit, 'unregistered endpoints must resolve to the gateway audience and be audited');
  const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
  assert.equal(details.resolvedAudience, 'eaagp-gateway');

  // SEC C3/L4（生产装配）：未路由（404）路径的审计输入边界——拒绝语义不变，但
  // resource 只写常量 `GET unrouted`（不含攻击者 URL），requestUrl 截断到固定上限。
  const longUrl = `/__sec-l4/${'a'.repeat(2048)}?q=${'b'.repeat(1024)}`;
  const unrouted = await inject(longUrl, token);
  assert.equal(unrouted.statusCode, 401, unrouted.body);
  assert.equal(bodyOf(unrouted)?.error?.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  const denial = (await pool.query(
    `SELECT action, resource, details FROM runtime_audit_event
     WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'audienceGate'='endpoint-registry'
       AND details->>'resolutionReason'='UNROUTED'
     ORDER BY occurred_at DESC LIMIT 1`,
  )).rows[0];
  assert.ok(denial, 'unrouted audience denial must still be audited (denial semantics unchanged)');
  assert.equal(denial.action, 'runtime.endpoint.audience');
  assert.equal(denial.resource, 'GET unrouted');
  const l4 = typeof denial.details === 'string' ? JSON.parse(denial.details) : denial.details;
  assert.equal(l4.routeTemplate, null, 'unrouted paths must not leak into routeTemplate');
  assert.equal(typeof l4.requestUrl, 'string');
  assert.ok(l4.requestUrl.length <= RUNTIME_AUDIT_URL_MAX_LENGTH, 'requestUrl must be bounded');
  assert.equal(l4.requestUrlTruncated, true);
  // O-2：长度事实与截断后 URL 解耦，生产装配下也应等于原始 req.url 长度。
  assert.equal(l4.requestUrlOriginalLength, longUrl.length);
  // G1-OL / O-1：requestId 明文不落库，但以确定性非明文 tag 可关联。
  assert.match(String(l4.requestIdTag ?? ''), /^rid_[0-9a-f]{32}$/);

  // G1-OL / O-6：query 中的凭据必须先脱敏再落库（不是明文），并留下可查标记。
  const redacted = await inject('/__sec-l4/q?token=super-secret-value&q=visible', token);
  assert.equal(redacted.statusCode, 401, redacted.body);
  const redactedDenial = (await pool.query(
    `SELECT details FROM runtime_audit_event
     WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'audienceGate'='endpoint-registry'
       AND details->>'resolutionReason'='UNROUTED' AND details->>'requestUrlQueryRedacted'='true'
     ORDER BY occurred_at DESC LIMIT 1`,
  )).rows[0];
  assert.ok(redactedDenial, 'O-6: query redaction must be observable in the audit row');
  const o6 = typeof redactedDenial.details === 'string' ? JSON.parse(redactedDenial.details) : redactedDenial.details;
  assert.equal(o6.requestUrl.includes('super-secret-value'), false, 'credentials must never be persisted in plaintext');
  assert.equal(o6.requestUrl.includes('token=[REDACTED]'), true);
});

test('G1-OL/O-5（生产装配）：未路由受众拒绝审计按窗口限速，401 语义/错误形状不变', async () => {
  resetRuntimeAudienceDenialAuditThrottle();
  const token = signClaims({ aud: 'eaagp-runtime-resolve' });
  const countRows = async () => Number((await pool.query(
    `SELECT count(*)::int AS n FROM runtime_audit_event
     WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND details->>'resolutionReason'='UNROUTED'`,
  )).rows[0].n);
  const before = await countRows();
  const attempts = RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW + 7;
  for (let index = 0; index < attempts; index += 1) {
    const response = await inject(`/__g1ol/burst/${index}`, token);
    // O-5 只限制**审计行数**，不改变拒绝：每一条仍然是 401 + 同一错误码。
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  }
  const after = await countRows();
  assert.equal(
    after - before,
    RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW,
    'unrouted denial audit rows must be capped per window (burst %d → %d rows)',
    attempts,
    RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW,
  );
});

test('真实 route-PEP（shadow）以 RIT 身份求值：human-only 路由 DENY 决策落库，请求仍被 handler 守卫 403', async () => {
  const rit = await issueNodeRit();
  const before = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
  const response = await inject('/audit/events', rit.token);
  // shadow 不以 PDP 结果放行；legacy 守卫（非 human 主体）仍拒绝。
  assert.equal(response.statusCode, 403, response.body);

  const rows = (await pool.query(
    `SELECT subject, subject_kind, decision, environment
     FROM authorization_decisions
     WHERE environment->>'routeId' = 'audit.events'
     ORDER BY decided_at DESC LIMIT 1`,
  )).rows;
  assert.ok(rows[0], 'shadow PEP must record a decision for a registry route');
  assert.equal(Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n), before + 1);
  assert.equal(rows[0].decision, 'DENY');
  assert.equal(rows[0].subject_kind, 'node');
  const environment = typeof rows[0].environment === 'string' ? JSON.parse(rows[0].environment) : rows[0].environment;
  assert.deepEqual(environment.runtimeActor, {
    runtimeIdentity: 'runtime:node:node-001',
    tenantId: 'tenant-a',
    sessionId: null,
    taskId: null,
    grantId: null,
    delegatedBy: null,
  });
  assert.equal(environment.legacy.allowed, false, 'a node RIT must not pass a human-only route guard');
});

test('真实 route-PEP（enforce）不因纯 Bearer RIT 放行：403 且拒绝落 authz_log', async () => {
  process.env.AUTHZ_PEP_MODE = 'enforce';
  try {
    const rit = await issueNodeRit();
    const before = Number((await pool.query("SELECT count(*)::int AS n FROM authz_log WHERE action='sec.audit.read'")).rows[0].n);
    const response = await inject('/audit/events', rit.token);
    assert.equal(response.statusCode, 403, response.body);
    assert.equal(bodyOf(response)?.error?.code, 'ACTION_DENIED');
    const rows = (await pool.query(
      "SELECT user_id, resource, allowed FROM authz_log WHERE action='sec.audit.read' ORDER BY id DESC LIMIT 1",
    )).rows;
    assert.equal(Number((await pool.query("SELECT count(*)::int AS n FROM authz_log WHERE action='sec.audit.read'")).rows[0].n), before + 1);
    assert.equal(rows[0].user_id, 'node:node-001');
    assert.equal(rows[0].allowed, false);
  } finally {
    process.env.AUTHZ_PEP_MODE = 'shadow';
  }
});

test('非法 RIT：篡改签名（签名字节真实改变）→ 401 RUNTIME_IDENTITY_INVALID，且不进入 handler', async () => {
  const rit = await issueNodeRit();
  const parts = rit.token.split('.');
  const originalSignature = parts[2];
  // P1-7b 假失败根因：64 字节签名编码为 86 个 base64url 字符，末字符只有 2 个有效位，
  // 翻转末字符会被解码器忽略（解码后字节完全相同 → 签名实际未变 → 服务端 200）。
  // 因此必须翻转**中间字符**，并断言解码后的签名字节确实不同。
  const tamperIndex = 15;
  assert.ok(tamperIndex > 0 && tamperIndex < originalSignature.length - 1, 'tamper index must be within the signature body');
  const originalChar = originalSignature[tamperIndex];
  const replacementChar = originalChar === 'A' ? 'B' : 'A';
  assert.notEqual(replacementChar, originalChar);
  parts[2] = `${originalSignature.slice(0, tamperIndex)}${replacementChar}${originalSignature.slice(tamperIndex + 1)}`;

  const originalBytes = Buffer.from(originalSignature, 'base64url');
  const tamperedBytes = Buffer.from(parts[2], 'base64url');
  assert.equal(originalBytes.length, 64, 'Ed25519 signature must decode to 64 bytes');
  assert.equal(tamperedBytes.length, 64);
  assert.equal(
    originalBytes.equals(tamperedBytes),
    false,
    'tampered signature must decode to different bytes (a last-char flip would be silently ignored)',
  );

  const before = probeCalls;
  const response = await inject(PROBE_URL, parts.join('.'));
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_INVALID');
  assert.equal(probeCalls, before, 'rejected token must not reach the handler');
});

test('非法 RIT：篡改 payload（扩展 exp 与 scope）但保留原签名 → 401 验签失败，且不进入 handler', async () => {
  const rit = await issueNodeRit();
  const parts = rit.token.split('.');
  const originalPayloadSegment = parts[1];
  const originalSignature = parts[2];
  const payload = JSON.parse(Buffer.from(originalPayloadSegment, 'base64url').toString('utf8'));
  const tamperedPayload = {
    ...payload,
    // 提权 + 续期：若验签被绕过，这两项足以让越权 token 进入 handler（scope 为已登记 scope，exp 仍在有效期内）。
    scope: [...payload.scope, 'knowledge.retrieve'],
    exp: payload.exp + 3600,
  };
  parts[1] = Buffer.from(JSON.stringify(tamperedPayload), 'utf8').toString('base64url');
  assert.notEqual(parts[1], originalPayloadSegment, 'payload segment must actually change');
  assert.equal(parts[2], originalSignature, 'signature segment must be preserved');
  assert.equal(
    Buffer.from(parts[1], 'base64url').equals(Buffer.from(originalPayloadSegment, 'base64url')),
    false,
    'tampered payload must decode to different bytes',
  );

  const before = probeCalls;
  const response = await inject(PROBE_URL, parts.join('.'));
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_INVALID', 'payload change must fail signature verification');
  assert.equal(probeCalls, before, 'rejected token must not reach the handler');
});

test('非法 RIT：未知 kid（非本部署密钥签发）→ 401 RUNTIME_KEY_UNKNOWN', async () => {
  const other = generateKeyPairSync('ed25519');
  const otherKey = {
    kid: 'rit_unknown_test_key',
    alg: 'EdDSA',
    purpose: 'runtime-identity',
    publicKey: other.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKey: other.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    notBefore: null,
    retireAt: null,
  };
  const now = Math.floor(Date.now() / 1000);
  const token = signRuntimeIdentityToken({
    iss: 'eaagp-governance', sub: 'runtime:node:node-001', aud: 'eaagp-gateway',
    iat: now, nbf: now, exp: now + 300,
    jti: `rit_${randomBytes(18).toString('base64url')}`,
    tenantId: 'tenant-a', nodeId: 'node-001', resourceId: 'dsh-a1',
    kind: 'node', scope: ['mkt.session.read'], revocationEpoch: 1,
  }, { keyring: { active: otherKey, verification: [otherKey] } }).token;
  const before = probeCalls;
  const response = await inject(PROBE_URL, token);
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_KEY_UNKNOWN');
  assert.equal(probeCalls, before);
});

test('非法 RIT：未登记 scope（签名有效）→ 401 RUNTIME_IDENTITY_INVALID（scope 属完整校验）', async () => {
  const token = signClaims({ scope: ['not-a-registered-scope'] });
  const before = probeCalls;
  const response = await inject(PROBE_URL, token);
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_INVALID');
  assert.equal(probeCalls, before);
});

test('过期 RIT（签名有效）→ 401 RUNTIME_IDENTITY_EXPIRED', async () => {
  const now = Math.floor(Date.now() / 1000);
  const token = signClaims({ iat: now - 600, nbf: now - 600, exp: now - 300 });
  const before = probeCalls;
  const response = await inject(PROBE_URL, token);
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_EXPIRED');
  assert.equal(probeCalls, before);
});

test('已撤销 RIT（jti 黑名单）→ 401 RUNTIME_IDENTITY_REVOKED', async () => {
  const rit = await issueNodeRit();
  await pool.query(
    `INSERT INTO runtime_identity_revocation (jti, tenant_id, node_id, subject, reason, revoked_by, expires_at)
     VALUES ($1,'tenant-a','node-001','runtime:node:node-001','p17b test revocation','tester', now() + interval '10 minutes')`,
    [rit.jti],
  );
  const before = probeCalls;
  const response = await inject(PROBE_URL, rit.token);
  assert.equal(response.statusCode, 401, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_REVOKED');
  assert.equal(probeCalls, before);
});

test('跨租户 RIT（签名有效但 tenant claim 与服务端 node 行不符）→ 403 RUNTIME_IDENTITY_TENANT_MISMATCH', async () => {
  const token = signClaims({ tenantId: 'tenant-b' });
  const before = probeCalls;
  const response = await inject(PROBE_URL, token);
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(bodyOf(response)?.error?.code, 'RUNTIME_IDENTITY_TENANT_MISMATCH');
  assert.equal(probeCalls, before, 'cross-tenant token must not reach the handler');
});

test('human token 行为不变：有效 human token 照旧通过 onRequest', async () => {
  const token = issueHumanToken(HUMAN_USER, { env: { JWT_SECRET }, now: Date.now() });
  const response = await inject(PROBE_URL, token);
  assert.equal(response.statusCode, 200, response.body);
  const body = bodyOf(response);
  assert.equal(body.principalKind, 'human');
  assert.equal(body.userId, HUMAN_USER);
  assert.deepEqual(body.tenantIds, ['tenant-a']);
  assert.equal(body.runtimeIdentity, null);
});

test('human token 行为不变：非法 human token 仍 401 {error:"unauthorized"}', async () => {
  const response = await inject(PROBE_URL, 'not-a-valid-human-token');
  assert.equal(response.statusCode, 401, response.body);
  assert.deepEqual(bodyOf(response), { error: 'unauthorized' });
});
