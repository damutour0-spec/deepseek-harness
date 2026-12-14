// C1-AC7-08 / AC7-09 负向矩阵（LAB，非生产）
//
// 目标：在独立测试进程 + 本地 embedded PostgreSQL 上，用**生产装配** `buildGovernanceApp`
// （与 `src/index.ts` 同一全局 onRequest 身份门、同一路由/Runtime PEP）执行 enforce 负向矩阵：
//   - 无凭据 / human JWT / 纯 Bearer 错受众 / 错 tenant；
//   - mTLS-only（无 RIT）→ 心跳、gateway；
//   - mTLS + 错受众 / scope 不足 / RIT 过期 / RIT 撤销；
//   - mTLS + RIT 的 tenant claim 与已登记节点不一致（F1 回归：403 TENANT_MISMATCH，不得放行）；
//   - RIT + Session 绑定失败（resolve 404/终止 → 409 RT_SESSION_NOT_ACTIVE，审计带具体 reason）。
//
// 真实性边界：
//   - 本进程的 mTLS 身份由**受信代理头** `x-client-cert-fingerprint` 模拟（生产由 Caddy 终止
//     mTLS 后注入同名头；代码路径为 `clientCertificateFingerprint`）。**没有做真实 TLS 握手**；
//     真实测试证书握手的证据另见 `docs/ops/evidence/c1-ac7-negative-*` / `scripts/mtls-live-check.mjs`。
//   - RIT 使用进程内 Ed25519 **测试密钥**签发，不是生产密钥；数据库是 embedded-postgres；
//     不连接生产 10.0.6.185，不修改任何生产配置。
//   - 本测试只执行不需要外部 ERP/QMS/知识 Provider 的拒绝路径；正向 200 用例不在本文件。
//
// 证据：设置 `C1_AC7_EVIDENCE_DIR` 时，每个用例的「预期 / 实际 HTTP / 错误码 / 审计行」会
// 递增写入该目录的 `matrix.json`；未设置时只做断言。
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { migrations } from '../db/migrations.mjs';
import { buildGovernanceApp } from '../src/index.ts';
import { issueToken as issueHumanToken } from '../src/auth-tokens.ts';
import {
  issueRuntimeIdentity,
  loadRuntimeIdentityKeyring,
  signRuntimeIdentityToken,
} from '../src/runtime-identity/index.ts';
import { GATEWAY_MCP_CHECK_PATH } from '../src/gateway.ts';
import {
  RUNTIME_RESOLVE_PATH,
  RUNTIME_RESOLVE_SCHEMA_VERSION,
} from '../src/delivery/runtime-resolve.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_c1_ac7_negative_matrix_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-c1-ac7-negative-${process.pid}`);
const EVIDENCE_DIR = process.env.C1_AC7_EVIDENCE_DIR ? String(process.env.C1_AC7_EVIDENCE_DIR) : null;

const HUMAN_USER = 'u.c1-ac7-human';
const NODE_ID = 'node-001';
const NODE_FP_HEX = 'AB'.repeat(32);
const NODE_B_FP_HEX = 'CD'.repeat(32);
const JWT_SECRET = 'c1-ac7-negative-secret-'.padEnd(40, 'x');

const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_PEM = KEY.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const ENV_KEYS = [
  'AUTH_DISABLED', 'JWT_SECRET', 'NODE_ENV', 'DEPLOYMENT_ENV', 'DATABASE_URL',
  'RUNTIME_IDENTITY_PRIVATE_KEY', 'RUNTIME_IDENTITY_PRIVATE_KEY_FILE',
  'RUNTIME_IDENTITY_PUBLIC_KEY', 'RUNTIME_IDENTITY_PUBLIC_KEY_FILE',
  'RUNTIME_IDENTITY_KEY_ID', 'RUNTIME_IDENTITY_KEY_PURPOSE',
  'RUNTIME_IDENTITY_MODE', 'RUNTIME_IDENTITY_LEGACY_JWT', 'RUNTIME_IDENTITY_VERIFICATION_KEYS',
  'RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE', 'RUNTIME_IDENTITY_REGISTERED_SCOPES',
  'AUTHZ_PEP_MODE', 'AUTHZ_PEP_ENFORCE_ROUTES', 'AUTHZ_PEP_SHADOW_ROUTES',
  'SEC_ERROR_CODE_CONTRACT', 'SERVICE_PRINCIPALS', 'SERVICE_TENANT_ID', 'LEGACY_WRITE_GUARD_MODE',
  'TLS_CERT_FILE', 'TLS_KEY_FILE', 'MTLS_CA_FILE', 'MTLS_REQUIRE_CLIENT_CERT',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

const records = [];
let epg;
let client;
let pool;
let app;

function normalizeFingerprint(hex) {
  return String(hex).toUpperCase().match(/.{2}/g)?.join(':') ?? String(hex).toUpperCase();
}

function persistEvidence() {
  if (!EVIDENCE_DIR) return;
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  writeFileSync(join(EVIDENCE_DIR, 'matrix.json'), `${JSON.stringify({
    schemaVersion: 'eaagp.c1-ac7-negative-matrix/v1',
    generatedAt: new Date().toISOString(),
    environment: {
      kind: 'LAB',
      transport: 'app.inject + trusted-proxy mTLS fingerprint header',
      database: 'embedded-postgres',
      productionHostTouched: false,
      runtimeIdentityMode: process.env.RUNTIME_IDENTITY_MODE ?? null,
      legacyJwtPolicy: process.env.RUNTIME_IDENTITY_LEGACY_JWT ?? null,
      node: process.version,
      platform: process.platform,
      pid: process.pid,
      head: process.env.C1_AC7_HEAD ?? null,
    },
    cases: records,
  }, null, 2)}\n`);
}

function recordCase(entry) {
  records.push({ at: new Date().toISOString(), ...entry });
  persistEvidence();
}

async function latestAudit({ reasonCode, action }) {
  const values = [reasonCode];
  let sql = `SELECT event_id, tenant_id, runtime_identity, session_id, task_id, grant_id, delegated_by,
                    action, resource, outcome, reason_code, details
             FROM runtime_audit_event
             WHERE reason_code=$1`;
  if (action) { values.push(action); sql += ` AND action=$${values.length}`; }
  sql += ' ORDER BY occurred_at DESC, event_id DESC LIMIT 1';
  const row = (await pool.query(sql, values)).rows[0];
  if (!row) return null;
  const details = typeof row.details === 'string' ? JSON.parse(row.details) : row.details;
  return { ...row, details };
}

function auditView(audit) {
  if (!audit) return null;
  return {
    eventId: audit.event_id,
    runtimeIdentity: audit.runtime_identity,
    tenantId: audit.tenant_id,
    action: audit.action,
    resource: audit.resource,
    outcome: audit.outcome,
    reasonCode: audit.reason_code,
    detailsReasonCode: audit.details?.reasonCode ?? null,
    shadowFolded: audit.details?.shadowFolded ?? null,
    audienceGate: audit.details?.audienceGate ?? null,
    tokenAudience: audit.details?.tokenAudience ?? null,
    resolvedAudience: audit.details?.resolvedAudience ?? null,
    // F1：证书节点权威 tenant 与 token 自报 tenant 均可从审计区分。
    expectedTenantId: audit.details?.expectedTenantId ?? null,
    tokenTenantId: audit.details?.tokenTenantId ?? null,
    // F3：session 绑定失败的具体原因与被声明的 sessionId（限长）。
    detailsSessionId: audit.details?.sessionId ?? null,
    requestIdTag: audit.details?.requestIdTag ?? null,
    hasTokenPlaintext: JSON.stringify(audit.details ?? {}).includes('EAAGP-RIT/v1'),
  };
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
  process.env.AUTHZ_PEP_MODE = 'shadow';
  delete process.env.RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE;
  delete process.env.RUNTIME_IDENTITY_REGISTERED_SCOPES;
  delete process.env.AUTHZ_PEP_ENFORCE_ROUTES;
  delete process.env.AUTHZ_PEP_SHADOW_ROUTES;
  delete process.env.SEC_ERROR_CODE_CONTRACT;
  delete process.env.SERVICE_PRINCIPALS;
  delete process.env.SERVICE_TENANT_ID;
  delete process.env.RUNTIME_IDENTITY_PUBLIC_KEY;
  delete process.env.RUNTIME_IDENTITY_PRIVATE_KEY_FILE;
  delete process.env.RUNTIME_IDENTITY_VERIFICATION_KEYS;
  delete process.env.DATABASE_URL;
  delete process.env.TLS_CERT_FILE;
  delete process.env.TLS_KEY_FILE;
  delete process.env.MTLS_CA_FILE;
  delete process.env.MTLS_REQUIRE_CLIENT_CERT;
  process.env.LEGACY_WRITE_GUARD_MODE = 'warn';
}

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

function signClaims(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'eaagp-governance',
    sub: `runtime:node:${NODE_ID}`,
    aud: 'eaagp-gateway',
    iat: now,
    nbf: now,
    exp: now + 300,
    jti: `rit_${randomBytes(18).toString('base64url')}`,
    tenantId: 'tenant-a',
    nodeId: NODE_ID,
    resourceId: 'dsh-a1',
    kind: 'node',
    scope: ['mkt.session.read'],
    revocationEpoch: 1,
    ...overrides,
  };
  const keyring = loadRuntimeIdentityKeyring({ env: process.env, nowSeconds: now });
  return signRuntimeIdentityToken(claims, { keyring }).token;
}

function issueNodeRit(overrides = {}) {
  return issueRuntimeIdentity(pool, {
    kind: 'node',
    nodeId: NODE_ID,
    resourceId: 'dsh-a1',
    requestedScope: ['mkt.session.read'],
    ttlSeconds: 300,
    env: process.env,
    ...overrides,
  });
}

function mTlsHeaders(hex = NODE_FP_HEX) {
  return { 'x-client-cert-fingerprint': hex };
}

function bearer(token, hex = null) {
  return {
    ...(hex ? mTlsHeaders(hex) : {}),
    authorization: `Bearer ${token}`,
  };
}

function heartbeat(headers = {}, nodeId = NODE_ID) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/nodes/${nodeId}/heartbeat`,
    headers,
    payload: { status: 'ready' },
  });
}

function gatewayCheck(headers = {}) {
  return app.inject({
    method: 'POST',
    url: GATEWAY_MCP_CHECK_PATH,
    headers,
    payload: { server: 'erp', tool: 'query_work_order' },
  });
}

function resolveRequest(headers = {}, sessionId = 'ses.c1-ac7-does-not-exist') {
  return app.inject({
    method: 'POST',
    url: RUNTIME_RESOLVE_PATH,
    headers,
    payload: {
      schemaVersion: RUNTIME_RESOLVE_SCHEMA_VERSION,
      sessionId,
      taskId: null,
      entryRef: 'ctx.c1-ac7',
      assetVersionId: 'av.c1-ac7',
      indexBuildId: null,
      kind: 'CONTEXT_RESOLVE',
      request: {},
    },
  });
}

function errorCodeOf(response) {
  const body = response.body ? JSON.parse(response.body) : null;
  if (!body) return null;
  if (typeof body.error === 'string') return body.error;
  return body.error?.code ?? body.code ?? null;
}

function assertCase({ id, condition, expected, actual, audit, extra = {} }) {
  const auditReasonCode = audit?.reason_code ?? audit?.reasonCode ?? null;
  const pass = actual.status === expected.status && actual.code === expected.code;
  const auditPass = expected.audit === false
    ? audit === null
    : Boolean(audit) && (expected.auditReasonCode ? auditReasonCode === expected.auditReasonCode : true);
  recordCase({
    id,
    condition,
    expected,
    actual,
    audit: auditView(audit),
    pass,
    auditPass,
    ...extra,
  });
  assert.equal(actual.status, expected.status, `${id}: expected HTTP ${expected.status}, got ${actual.status}: ${actual.rawBody}`);
  assert.equal(actual.code, expected.code, `${id}: expected code ${expected.code}, got ${actual.code}: ${actual.rawBody}`);
  if (expected.audit === false) {
    assert.equal(audit, null, `${id}: expected no runtime audit row`);
  } else {
    assert.ok(audit, `${id}: expected a runtime audit DENY row`);
    assert.equal(audit.outcome, 'DENY', `${id}: audit outcome must be DENY`);
    if (expected.auditReasonCode) assert.equal(auditReasonCode, expected.auditReasonCode, `${id}: audit reason_code`);
    // F2 / AC7-10：enforce 矩阵中每条 DENY 审计都必须显式 shadowFolded=false（字段缺失即失败）。
    assert.equal(audit.details?.shadowFolded, false, `${id}: enforce DENY audit must carry shadowFolded=false`);
  }
}

before(async () => {
  if (EVIDENCE_DIR) mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await applyFiles(client, migrations);
  await client.query(`
    INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch, certificate_fingerprint)
    VALUES ('${NODE_ID}','node one','tenant-a','active','enrolled',1,'${normalizeFingerprint(NODE_FP_HEX)}'),
           ('node-b','node b','tenant-b','active','enrolled',1,'${normalizeFingerprint(NODE_B_FP_HEX)}')
  `);
  await client.query("INSERT INTO tenants (id,code,name) VALUES ('tenant-a','tenant-a','Tenant A') ON CONFLICT (id) DO NOTHING");
  await client.query("INSERT INTO tenants (id,code,name) VALUES ('tenant-b','tenant-b','Tenant B') ON CONFLICT (id) DO NOTHING");
  await client.query("INSERT INTO users (id,name,status) VALUES ($1,'C1 AC7 Human','active')", [HUMAN_USER]);
  await client.query("INSERT INTO user_tenants (user_id,tenant_id,is_default) VALUES ($1,'tenant-a',true)", [HUMAN_USER]);
  await client.query("INSERT INTO role_assignment (user_id,role,tenant_id) VALUES ($1,'viewer','tenant-a')", [HUMAN_USER]);
  // F1：实例心跳与节点心跳共用 runtime PEP；实例归属 node-001（tenant-a）。
  await client.query("INSERT INTO runtime_instance (id,node_id) VALUES ('instance-a1',$1) ON CONFLICT (id) DO NOTHING", [NODE_ID]);

  setEnv();
  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  app = buildGovernanceApp(pool, Fastify({ logger: false }));
  await app.ready();
});

after(async () => {
  persistEvidence();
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

// ============================== AC7-08 全局门 / 路由 PEP ==============================

test('AC7-08 N1：无任何凭据 → 401 unauthorized（全局门，不产生 runtime 审计）', async () => {
  const response = await heartbeat();
  const actual = { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body };
  assertCase({
    id: 'AC7-08-N1',
    condition: 'no Authorization, no mTLS fingerprint -> POST /api/v1/nodes/:id/heartbeat',
    expected: { status: 401, code: 'unauthorized', audit: false, source: 'global onRequest gate' },
    actual,
    audit: null,
  });
});

test('AC7-08 N2：有效 human JWT 作为运行身份 → 401 RUNTIME_LEGACY_JWT_FORBIDDEN + DENY 审计', async () => {
  const human = issueHumanToken(HUMAN_USER, { env: { JWT_SECRET }, now: Date.now() });
  // 心跳路由的 fleet preHandler 先要求节点证书（无 mTLS 时先返回 NODE_IDENTITY_REQUIRED），
  // 因此按 AC7-08 的「human JWT 不得作为运行身份」在 gateway 工具门取证（与 p17-rit-pep RI-08 同路径）。
  const response = await gatewayCheck({ authorization: `Bearer ${human}` });
  const audit = await latestAudit({ reasonCode: 'RUNTIME_LEGACY_JWT_FORBIDDEN', action: 'gateway.mcp' });
  assertCase({
    id: 'AC7-08-N2',
    condition: 'valid human JWT as runtime identity -> POST /gateway/mcp/check',
    expected: { status: 401, code: 'RUNTIME_LEGACY_JWT_FORBIDDEN', auditReasonCode: 'RUNTIME_LEGACY_JWT_FORBIDDEN', source: 'route PEP (legacy policy deny)' },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditActor: audit?.runtime_identity ?? null },
  });
});

test('AC7-08 N3：纯 Bearer resolve 受众 RIT 打 gateway → 401 AUDIENCE_MISMATCH（全局受众门）', async () => {
  const token = signClaims({ aud: 'eaagp-runtime-resolve' });
  const response = await gatewayCheck({ authorization: `Bearer ${token}` });
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH', action: 'runtime.endpoint.audience' });
  assertCase({
    id: 'AC7-08-N3',
    condition: 'pure Bearer aud=eaagp-runtime-resolve -> POST /gateway/mcp/check',
    expected: {
      status: 401, code: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH',
      auditReasonCode: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH', source: 'global endpoint audience gate',
      auditDetails: { audienceGate: 'endpoint-registry', tokenAudience: 'eaagp-runtime-resolve', resolvedAudience: 'eaagp-gateway' },
    },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditDetails: auditView(audit) },
  });
});

test('AC7-08 N4：纯 Bearer gateway 受众 RIT 打 resolve → 401 AUDIENCE_MISMATCH（全局受众门反向隔离）', async () => {
  const token = signClaims({ aud: 'eaagp-gateway' });
  const response = await resolveRequest({ authorization: `Bearer ${token}` });
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH', action: 'runtime.endpoint.audience' });
  assertCase({
    id: 'AC7-08-N4',
    condition: 'pure Bearer aud=eaagp-gateway -> POST /api/v1/runtime/resolve',
    expected: {
      status: 401, code: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH',
      auditReasonCode: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH', source: 'global endpoint audience gate',
      auditDetails: { audienceGate: 'endpoint-registry', tokenAudience: 'eaagp-gateway', resolvedAudience: 'eaagp-runtime-resolve' },
    },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditDetails: auditView(audit) },
  });
});

test('AC7-09 N5：mTLS 节点证书、无 RIT → 心跳 401 RUNTIME_IDENTITY_REQUIRED（不再折叠）', async () => {
  const response = await heartbeat(mTlsHeaders());
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_REQUIRED', action: 'runtime.node.heartbeat' });
  assertCase({
    id: 'AC7-09-N5',
    condition: 'mTLS fingerprint (enrolled node), no RIT -> heartbeat',
    expected: { status: 401, code: 'RUNTIME_IDENTITY_REQUIRED', auditReasonCode: 'RUNTIME_IDENTITY_REQUIRED', source: 'route PEP (mTLS-only is transport identity, not runtime identity)' },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditActor: audit?.runtime_identity ?? null, auditTenant: audit?.tenant_id ?? null },
  });
});

test('AC7-09 N6：mTLS 节点证书、无 RIT → gateway 401 RUNTIME_IDENTITY_REQUIRED', async () => {
  const response = await gatewayCheck(mTlsHeaders());
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_REQUIRED', action: 'gateway.mcp' });
  assertCase({
    id: 'AC7-09-N6',
    condition: 'mTLS fingerprint (enrolled node), no RIT -> POST /gateway/mcp/check',
    expected: { status: 401, code: 'RUNTIME_IDENTITY_REQUIRED', auditReasonCode: 'RUNTIME_IDENTITY_REQUIRED', source: 'route PEP' },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditActor: audit?.runtime_identity ?? null, auditTenant: audit?.tenant_id ?? null },
  });
});

test('AC7-08 N7：mTLS + resolve 受众 RIT 打 gateway → 401 AUDIENCE_MISMATCH（route PEP，shadowFolded=false）', async () => {
  const token = signClaims({ aud: 'eaagp-runtime-resolve' });
  const response = await gatewayCheck(bearer(token, NODE_FP_HEX));
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH', action: 'gateway.mcp' });
  assertCase({
    id: 'AC7-08-N7',
    condition: 'mTLS + RIT aud=eaagp-runtime-resolve -> gateway',
    expected: {
      status: 401, code: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH',
      auditReasonCode: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH', source: 'route PEP (mTLS branch skips global Bearer audience gate)',
      auditDetails: { audienceGate: 'route-pep', shadowFolded: false, tokenAudience: 'eaagp-runtime-resolve' },
    },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditDetails: auditView(audit) },
  });
});

test('AC7-08 N8：mTLS + 缺工具 scope 的 RIT 打 gateway → 403 RUNTIME_IDENTITY_SCOPE_DENIED', async () => {
  const token = (await issueNodeRit({ requestedScope: ['mkt.session.read'] })).token;
  const response = await gatewayCheck(bearer(token, NODE_FP_HEX));
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_SCOPE_DENIED', action: 'gateway.mcp' });
  assertCase({
    id: 'AC7-08-N8',
    condition: 'mTLS + valid gateway RIT scope=[mkt.session.read] -> gateway (requires one tool-invoke scope)',
    expected: { status: 403, code: 'RUNTIME_IDENTITY_SCOPE_DENIED', auditReasonCode: 'RUNTIME_IDENTITY_SCOPE_DENIED', source: 'route PEP scope precheck' },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditActor: audit?.runtime_identity ?? null },
  });
});

test('AC7-08 N9：纯 Bearer 有效 gateway RIT 但无工具 scope → 403 SCOPE_DENIED（shadow 绕过点已关闭）', async () => {
  const token = (await issueNodeRit({ requestedScope: ['mkt.session.read'] })).token;
  const response = await gatewayCheck({ authorization: `Bearer ${token}` });
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_SCOPE_DENIED', action: 'gateway.mcp' });
  assertCase({
    id: 'AC7-08-N9',
    condition: 'pure Bearer valid gateway RIT without tool-invoke scope -> gateway',
    expected: { status: 403, code: 'RUNTIME_IDENTITY_SCOPE_DENIED', auditReasonCode: 'RUNTIME_IDENTITY_SCOPE_DENIED', source: 'route PEP scope precheck (enforce, not folded)' },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditActor: audit?.runtime_identity ?? null },
  });
});

test('AC7-08 N10：mTLS + 过期 RIT → 心跳 401 RUNTIME_IDENTITY_EXPIRED', async () => {
  const now = Math.floor(Date.now() / 1000);
  const token = signClaims({ iat: now - 600, nbf: now - 600, exp: now - 300 });
  const response = await heartbeat(bearer(token, NODE_FP_HEX));
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_EXPIRED', action: 'runtime.node.heartbeat' });
  assertCase({
    id: 'AC7-08-N10',
    condition: 'mTLS + expired (signed) RIT -> heartbeat',
    expected: { status: 401, code: 'RUNTIME_IDENTITY_EXPIRED', auditReasonCode: 'RUNTIME_IDENTITY_EXPIRED', source: 'route PEP (mTLS branch does not verify RIT at the global gate)' },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditActor: audit?.runtime_identity ?? null },
  });
});

test('AC7-08 N11：mTLS + 已撤销 RIT → 心跳 401 RUNTIME_IDENTITY_REVOKED', async () => {
  const issued = await issueNodeRit({ jti: `rit_c1ac7revoked_${randomBytes(8).toString('hex')}` });
  await pool.query(
    `INSERT INTO runtime_identity_revocation (jti, tenant_id, node_id, subject, reason, revoked_by, expires_at)
     VALUES ($1,'tenant-a',$2,$3,'C1 AC7 negative matrix','tester', now() + interval '10 minutes')`,
    [issued.jti, NODE_ID, issued.claims.sub],
  );
  const response = await heartbeat(bearer(issued.token, NODE_FP_HEX));
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_REVOKED', action: 'runtime.node.heartbeat' });
  assertCase({
    id: 'AC7-08-N11',
    condition: 'mTLS + revoked jti -> heartbeat',
    expected: { status: 401, code: 'RUNTIME_IDENTITY_REVOKED', auditReasonCode: 'RUNTIME_IDENTITY_REVOKED', source: 'route PEP jti revocation check' },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditActor: audit?.runtime_identity ?? null, revokedJti: issued.jti },
  });
});

test('AC7-08 N12：RIT + 不存在的 Session → 409 RT_SESSION_NOT_ACTIVE（session 绑定失败，审计带具体 reason）', async () => {
  const token = (await issueNodeRit({
    audience: 'eaagp-runtime-resolve',
    requestedScope: ['context.resolve'],
  })).token;
  const response = await resolveRequest(bearer(token, NODE_FP_HEX), 'ses.c1-ac7-does-not-exist');
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_INVALID', action: 'context.resolve' });
  assertCase({
    id: 'AC7-08-N12',
    condition: 'mTLS + resolve-audience RIT + non-existent sessionId -> POST /api/v1/runtime/resolve',
    expected: {
      status: 409, code: 'RT_SESSION_NOT_ACTIVE',
      auditReasonCode: 'RUNTIME_IDENTITY_INVALID', source: 'route PEP session binding (required), projected by resolve',
      auditDetails: { reasonCode: 'RUNTIME_SESSION_NOT_FOUND' },
    },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditDetails: auditView(audit) },
  });
  // F3：响应码保持 409 RT_SESSION_NOT_ACTIVE；审计 reason_code 仍是 RIT 校验类别（INVALID），
  // 但 details.reasonCode 必须给出服务端具体原因，可按审计区分「会话不存在 / 已终止 / 资源不符」。
  const body = JSON.parse(response.body);
  assert.equal(body.error?.details?.reasonCode, 'RUNTIME_SESSION_NOT_FOUND', 'response details must keep the specific reason code');
  assert.equal(audit.details?.reasonCode, 'RUNTIME_SESSION_NOT_FOUND', 'audit details must carry the specific session reason');
  assert.equal(audit.details?.sessionId, 'ses.c1-ac7-does-not-exist', 'audit details must carry the bounded declared session id');
});

// ============================== tenant 边界（F1 回归） ==============================

test('AC7-08 N13：纯 Bearer RIT tenant claim 与已登记节点不一致 → 403 TENANT_MISMATCH（全局门防御纵深）', async () => {
  const token = signClaims({ tenantId: 'tenant-b' });
  const response = await heartbeat({ authorization: `Bearer ${token}` });
  assertCase({
    id: 'AC7-08-N13',
    condition: 'pure Bearer RIT tenant claim=tenant-b for node-001 (enrolled tenant-a) -> heartbeat',
    expected: { status: 403, code: 'RUNTIME_IDENTITY_TENANT_MISMATCH', audit: false, source: 'global Bearer node-tenant cross-check' },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit: null,
  });
});

test('AC7-08 N14（F1 回归）：mTLS 证书节点 tenant 权威，RIT tenant claim 不一致 → 403 TENANT_MISMATCH + DENY 审计', async () => {
  const before = (await pool.query('SELECT last_seen FROM node WHERE id=$1', [NODE_ID])).rows[0]?.last_seen;
  const token = signClaims({ tenantId: 'tenant-b' });
  const response = await heartbeat(bearer(token, NODE_FP_HEX));
  // F1：mTLS 已登记证书的 tenant 是权威值，作为 expectedTenantId 与 RIT claims.tenantId 交叉校验；
  // 修复前该请求返回 200 并更新节点（KNOWN_GAP），现在必须在 route PEP 拒绝且写 DENY 审计。
  const audit = await latestAudit({ reasonCode: 'RUNTIME_IDENTITY_TENANT_MISMATCH', action: 'runtime.node.heartbeat' });
  assertCase({
    id: 'AC7-08-N14',
    condition: 'mTLS (node-001 cert, tenant-a) + signed RIT tenant claim=tenant-b -> heartbeat',
    expected: {
      status: 403,
      code: 'RUNTIME_IDENTITY_TENANT_MISMATCH',
      auditReasonCode: 'RUNTIME_IDENTITY_TENANT_MISMATCH',
      source: 'route PEP expectedTenantId = mTLS certificate node authoritative tenant (F1)',
    },
    actual: { status: response.statusCode, code: errorCodeOf(response), rawBody: response.body },
    audit,
    extra: { auditDetails: auditView(audit) },
  });
  // 审计必须能区分「证书节点权威 tenant」与「token 自报 tenant」（F1 证据）：
  assert.equal(audit.details?.expectedTenantId, 'tenant-a', 'audit must record the certificate node authoritative tenant');
  assert.equal(audit.details?.tokenTenantId, 'tenant-b', 'audit must record the token self-reported tenant');
  // F1 同一修复覆盖实例心跳与 MCP 工具门（三者共用 authorizeRuntimeOperation，证书 tenant 优先）。
  const instanceResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/runtime-instances/instance-a1/heartbeat',
    headers: bearer(token, NODE_FP_HEX),
    payload: { status: 'ready' },
  });
  assert.equal(instanceResponse.statusCode, 403, instanceResponse.body);
  assert.equal(errorCodeOf(instanceResponse), 'RUNTIME_IDENTITY_TENANT_MISMATCH');
  const mcpToken = signClaims({ tenantId: 'tenant-b', scope: ['erp.tool.invoke'] });
  const mcpResponse = await gatewayCheck(bearer(mcpToken, NODE_FP_HEX));
  assert.equal(mcpResponse.statusCode, 403, mcpResponse.body);
  assert.equal(errorCodeOf(mcpResponse), 'RUNTIME_IDENTITY_TENANT_MISMATCH');
  const after = (await pool.query('SELECT last_seen FROM node WHERE id=$1', [NODE_ID])).rows[0]?.last_seen;
  assert.deepEqual(after, before, 'a cross-tenant heartbeat must not mutate the node row');
});

// ============================== 汇总 ==============================

test('SUMMARY：AC7-08/09 用例无未归类失败；所有 enforce DENY 审计字段与 session reason 达标', async () => {
  const failed = records.filter((entry) => entry.pass === false && entry.classification !== 'KNOWN_GAP');
  const knownGaps = records.filter((entry) => entry.classification === 'KNOWN_GAP');
  // F2 / AC7-10：enforce 下每一条 DENY（受众 + 非受众）都必须显式 shadowFolded=false；
  // 字段缺失（undefined/null）不再接受。
  const auditRows = records.filter((entry) => entry.audit);
  const audienceRows = auditRows.filter((entry) => entry.audit.reasonCode === 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  const nonAudienceRows = auditRows.filter((entry) => entry.audit.reasonCode !== 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  const audienceShadowFoldedFalse = audienceRows.filter((entry) => entry.audit.shadowFolded === false);
  const nonAudienceShadowFoldedFalse = nonAudienceRows.filter((entry) => entry.audit.shadowFolded === false);
  const shadowFoldedMissing = auditRows.filter((entry) => entry.audit.shadowFolded !== false);
  // 非受众拒绝 8 类（N2/N5/N6/N8/N9/N10/N11/N12）+ F1 的 tenant 拒绝（N14）都必须有 DENY 审计。
  const nonAudienceReasons = new Set(nonAudienceRows.map((entry) => entry.audit.reasonCode));
  const requiredNonAudienceReasons = [
    'RUNTIME_LEGACY_JWT_FORBIDDEN',
    'RUNTIME_IDENTITY_REQUIRED',
    'RUNTIME_IDENTITY_SCOPE_DENIED',
    'RUNTIME_IDENTITY_EXPIRED',
    'RUNTIME_IDENTITY_REVOKED',
    'RUNTIME_IDENTITY_INVALID',
    'RUNTIME_IDENTITY_TENANT_MISMATCH',
  ];
  const missingReasons = requiredNonAudienceReasons.filter((reason) => !nonAudienceReasons.has(reason));
  // F3：session 绑定失败（N12）审计 details.reasonCode 必须是服务端具体原因。
  const sessionCase = records.find((entry) => entry.id === 'AC7-08-N12');
  persistEvidence();
  assert.deepEqual(failed, [], `unclassified failures: ${JSON.stringify(failed, null, 2)}`);
  assert.deepEqual(knownGaps, [], `known gaps must be fixed and re-classified: ${JSON.stringify(knownGaps, null, 2)}`);
  assert.deepEqual(shadowFoldedMissing, [], `enforce DENY audits missing shadowFolded=false: ${JSON.stringify(shadowFoldedMissing, null, 2)}`);
  assert.deepEqual(missingReasons, [], `missing non-audience DENY reason classes: ${JSON.stringify(missingReasons)}`);
  assert.equal(sessionCase?.audit?.detailsReasonCode, 'RUNTIME_SESSION_NOT_FOUND', 'N12 audit must carry the specific session reason');
  console.log(JSON.stringify({
    total: records.length,
    pass: records.filter((entry) => entry.pass).length,
    knownGaps: knownGaps.map((entry) => ({ id: entry.id, expected: entry.expected, actual: entry.actual })),
    audit: {
      rows: auditRows.length,
      audienceShadowFoldedFalse: `${audienceShadowFoldedFalse.length}/${audienceRows.length}`,
      nonAudienceShadowFoldedFalse: `${nonAudienceShadowFoldedFalse.length}/${nonAudienceRows.length}`,
      shadowFoldedMissing: shadowFoldedMissing.length,
      nonAudienceReasons: [...nonAudienceReasons].sort(),
      sessionReason: sessionCase?.audit?.detailsReasonCode ?? null,
    },
  }, null, 2));
});
