// SEC PEP/PDP 补齐（Dev 评审 P1-16 / §7）+ X-5 幂等收敛（P0-2 / U-02）。
// 覆盖：
//   1) /authz/check 只取认证上下文构建 Principal；返回 Decision（policyDigest/decisionId）与 filterScope；
//      显式 deny 优先、默认拒绝、tenant 选择器越权 403、审计落 authz_log + authorization_decisions；
//      PDP 存储故障 fail-closed 503。
//   2) filterScope SQL 下推真实过滤 tenant。
//   3) 001 资产前缀使用 SEC-ADR-09 六段键 idempotency_record（重放/异载荷/进行中/跨 actor/跨 tenant/
//      legacy 隔离/4xx 重试/路由模板归一）；非资产路由继续走旧 request_idempotency 钩子（不被替换）。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；端口动态，数据目录按 pid 独立。
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerPolicy } from '../src/policy.ts';
import { registerV1 } from '../src/v1.ts';
import { canonicalRequestHash } from '../src/canonical-request.ts';
import { pushdownFilterScope } from '../src/pdp.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_sec_pdp_idem_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;
const previousActionRegistryShadow = process.env.AUTHZ_ACTION_REGISTRY_SHADOW;

let epg;
let rawPool;
let app;
let baseUrl;
let extraApps = [];

const authA = { userId: 'u.owner', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const authOther = { userId: 'u.other', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const authB = { userId: 'u.owner', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const authNoRole = { userId: 'u.nobody', roles: [], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

function authHeaders(auth) {
  return { 'x-test-auth': JSON.stringify(auth) };
}

async function getAuthz(query, auth = authA) {
  const res = await fetch(`${baseUrl}/authz/check?${query}`, { headers: authHeaders(auth) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function postAuthz(body, auth = authA) {
  const res = await fetch(`${baseUrl}/authz/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(auth) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function postAsset(auth, key, body) {
  const headers = { 'content-type': 'application/json', ...authHeaders(auth) };
  if (key) headers['idempotency-key'] = key;
  const res = await fetch(`${baseUrl}/api/v1/assets`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

async function addPolicy(subject, resource, action, effect = 'allow', dataScope = null) {
  await rawPool.query('INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,$4,$5)', [subject, resource, action, dataScope, effect]);
}

const idemRows = async (key) => (await rawPool.query('SELECT * FROM idempotency_record WHERE idempotency_key=$1 ORDER BY id', [key])).rows;
const legacyRows = async (key) => (await rawPool.query('SELECT * FROM request_idempotency WHERE key=$1', [key])).rows;
const assetCount = async (id) => (await rawPool.query('SELECT count(*)::int AS n FROM asset_definition WHERE id=$1', [id])).rows[0].n;

before(async () => {
  try {
    process.env.AUTH_DISABLED = 'false';
    // 本文件验证 PDP／幂等机制，历史用例使用未注册 Action（'read'）模拟通用策略；
    // D-05 自 S2 起默认 enforce，故这里显式回退 shadow，文件内两个 D-05 用例分别验证
    // 「显式 shadow」与「默认 enforce」（后者临时清除开关）。
    process.env.AUTHZ_ACTION_REGISTRY_SHADOW = 'true';
    const port = await freePort();
    epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-sec-pdp-idem-${process.pid}`), user: USER, password: PASS, port, persistent: false });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
    await client.connect();
    await runMigrations(client);
    await client.end();
    rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });

    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      const raw = req.headers['x-test-auth'];
      if (typeof raw === 'string') req.auth = JSON.parse(raw);
    });
    registerPolicy(app, rawPool);
    registerV1(app, rawPool);
    await app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  } catch (error) {
    process.exitCode = 1;
    throw error;
  }
});

after(async () => {
  for (const extra of extraApps) await extra.close().catch(() => {});
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (previousActionRegistryShadow === undefined) delete process.env.AUTHZ_ACTION_REGISTRY_SHADOW;
  else process.env.AUTHZ_ACTION_REGISTRY_SHADOW = previousActionRegistryShadow;
  try { rmSync(join(HERE, `../.pgdata-test-sec-pdp-idem-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

beforeEach(async () => {
  process.env.AUTH_DISABLED = 'false';
  await rawPool.query('DELETE FROM policy');
  await rawPool.query('DELETE FROM authz_log');
  await rawPool.query('DELETE FROM authorization_decisions');
});

// ============================== PEP / PDP ==============================

test('PDP：只信认证上下文，返回 Principal + Decision + filterScope 并落两类审计', async () => {
  await addPolicy('operator', 'asset:*', 'read');
  const res = await getAuthz('resource=asset:*&action=read&list=true');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.allowed, true);
  assert.equal(res.body.user, 'u.owner', '响应投影 user 只来自 Principal，不来自 query.user');
  assert.equal(res.body.roles[0], 'operator');

  const principal = res.body.principal;
  assert.equal(principal.schemaVersion, 'principal-v1');
  assert.equal(principal.kind, 'human');
  assert.equal(principal.subjectId, 'u.owner');
  assert.deepEqual(principal.tenantIds, ['tenant-a']);
  assert.equal(principal.selectedTenantId, 'tenant-a');
  assert.deepEqual(principal.roles, ['operator']);
  assert.equal(principal.statusVersion, 1);
  assert.equal(principal.membershipVersion, 1);
  assert.equal(principal.roleVersion, 1);
  assert.equal(principal.authn.method, 'sso');
  assert.equal(principal.runtimeBinding, null);

  const decision = res.body.decision;
  assert.equal(decision.schemaVersion, 'decision-v1');
  assert.equal(decision.effect, 'PERMIT');
  assert.equal(decision.reasonCode, 'EXPLICIT_ALLOW');
  assert.match(decision.decisionId, /^dec_[0-9a-f-]{36}$/);
  assert.match(decision.policyDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(decision.policyVersion, /^pol_[0-9a-f]{16}$/);
  assert.match(decision.requestHash, /^sha256:[0-9a-f]{64}$/);
  assert.match(decision.resourceDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(decision.cacheKey, null);
  assert.equal(decision.cacheExpiresAt, null);
  assert.deepEqual(Object.keys(decision.obligations).sort(), [
    'approvalRequired', 'auditProfile', 'leaseRequired', 'mfaRequired', 'onlineRequired', 'redactionProfile',
  ]);
  assert.equal(res.body.decisionId, decision.decisionId);
  assert.equal(res.body.policyDigest, decision.policyDigest);

  assert.deepEqual(res.body.filterScope.tenantIds, ['tenant-a']);
  assert.equal(res.body.filterScope.selectedTenantId, 'tenant-a');
  assert.equal(res.body.filterScope.dataScopes, '*');
  assert.equal(res.body.filterScope.resourcePattern, 'asset:*');
  assert.equal(res.body.filterScope.action, 'read');

  const audit = (await rawPool.query("SELECT * FROM authz_log WHERE user_id='u.owner' AND resource='asset:*' AND action='read' ORDER BY id DESC LIMIT 1")).rows[0];
  assert.ok(audit);
  assert.equal(audit.allowed, true);
  const scope = JSON.parse(audit.data_scope);
  assert.equal(scope.decisionId, decision.decisionId);
  assert.equal(scope.reasonCode, 'EXPLICIT_ALLOW');
  assert.equal(scope.policyDigest, decision.policyDigest);

  const stored = (await rawPool.query('SELECT * FROM authorization_decisions WHERE id=$1', [decision.decisionId])).rows[0];
  assert.ok(stored, 'authorization_decisions must persist the decision');
  assert.equal(stored.tenant_id, 'tenant-a');
  assert.equal(stored.subject_kind, 'human');
  assert.equal(stored.request_id, res.body.requestId);
  assert.equal(stored.decision, 'PERMIT');
  assert.equal(stored.reason, 'EXPLICIT_ALLOW');
  assert.equal(stored.policy_digest, decision.policyDigest);
  assert.equal(stored.request_hash, decision.requestHash);
  assert.ok(stored.filter_scope);
});

test('PDP：拒绝 caller 自报身份（query.user / body.principal）', async () => {
  await addPolicy('operator', 'asset:*', 'read');
  const viaQuery = await getAuthz('user=u.owner&resource=asset:*&action=read');
  assert.equal(viaQuery.status, 400);
  assert.equal(viaQuery.body.error.code, 'PRINCIPAL_OVERRIDE_FORBIDDEN');
  assert.ok(viaQuery.body.error.requestId);
  const denyAudit = (await rawPool.query("SELECT * FROM authz_log WHERE resource='asset:*' AND action='read' AND allowed=false ORDER BY id DESC LIMIT 1")).rows[0];
  assert.ok(denyAudit, 'override attempt must be audited');

  const viaBody = await postAuthz({ principal: authA, action: 'read', resource: 'asset:*' });
  assert.equal(viaBody.status, 400);
  assert.equal(viaBody.body.error.code, 'PRINCIPAL_OVERRIDE_FORBIDDEN');
});

test('PDP：显式 deny 优先于 allow；policyDigest 随策略内容变化', async () => {
  await addPolicy('operator', 'asset:*', 'read');
  const permit = await getAuthz('resource=asset:public&action=read');
  assert.equal(permit.body.decision.effect, 'PERMIT');
  assert.equal(permit.body.filterScope, null, 'non-list decision must not expose filterScope');

  await addPolicy('operator', 'asset:secret', 'read', 'deny');
  const denied = await getAuthz('resource=asset:secret&action=read');
  assert.equal(denied.status, 200);
  assert.equal(denied.body.allowed, false);
  assert.equal(denied.body.decision.effect, 'DENY');
  assert.equal(denied.body.decision.reasonCode, 'EXPLICIT_DENY');
  assert.notEqual(denied.body.decision.policyDigest, permit.body.decision.policyDigest, 'policy content change must change digest');
});

test('PDP：无匹配 / 无角色均默认拒绝', async () => {
  const noPolicy = await getAuthz('resource=asset:*&action=read');
  assert.equal(noPolicy.body.decision.effect, 'DENY');
  assert.equal(noPolicy.body.decision.reasonCode, 'NO_MATCHING_POLICY');

  const noRole = await getAuthz('resource=asset:*&action=read', authNoRole);
  assert.equal(noRole.body.decision.effect, 'DENY');
  assert.equal(noRole.body.decision.reasonCode, 'NO_ROLE_ASSIGNMENT');
});

test('PDP：非成员 tenant 选择器 403，且不发放 Decision', async () => {
  await addPolicy('operator', 'asset:*', 'read');
  const res = await getAuthz('resource=asset:*&action=read&tenantId=tenant-b');
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'TENANT_ACCESS_DENIED');
  const audit = (await rawPool.query("SELECT * FROM authz_log WHERE action='read' AND allowed=false ORDER BY id DESC LIMIT 1")).rows[0];
  assert.ok(audit);
  assert.equal(JSON.parse(audit.data_scope).reasonCode, 'TENANT_ACCESS_DENIED');
});

test('PDP：POST /authz/check 支持 PEP 请求（resource 对象），身份仍取认证上下文', async () => {
  await addPolicy('operator', 'asset:*', 'read');
  const res = await postAuthz({ action: 'read', resource: { type: 'asset', id: 'asset.object' }, list: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.decision.effect, 'PERMIT');
  assert.equal(res.body.principal.subjectId, 'u.owner');
  assert.ok(res.body.filterScope);
});

test('PDP：filterScope 真实下推到 SQL 后再过滤 tenant', async () => {
  await addPolicy('operator', 'asset:*', 'read');
  const res = await getAuthz('resource=asset:*&action=read&list=true');
  assert.equal(res.status, 200);
  await rawPool.query("INSERT INTO asset_definition (id, kind, name, tenant_id) VALUES ('asset.pd.a','skill','A','tenant-a'),('asset.pd.b','skill','B','tenant-b') ON CONFLICT (id) DO NOTHING");
  const pushdown = pushdownFilterScope(res.body.filterScope);
  const { rows } = await rawPool.query(`SELECT id FROM asset_definition WHERE ${pushdown.where} ORDER BY id`, pushdown.params);
  const ids = rows.map((row) => row.id);
  assert.ok(ids.includes('asset.pd.a'));
  assert.ok(!ids.includes('asset.pd.b'));
  assert.deepEqual(pushdownFilterScope(null), { where: '1=0', params: [] });
});

test('PDP：策略存储故障 fail-closed 503 AUTHORIZATION_UNAVAILABLE', async () => {
  const failingPool = {
    query: async (sql, args) => {
      if (/FROM policy/.test(sql)) throw new Error('policy storage down');
      return rawPool.query(sql, args);
    },
  };
  const failingApp = Fastify({ logger: false });
  failingApp.addHook('onRequest', async (req) => { req.auth = authA; });
  registerPolicy(failingApp, failingPool);
  await failingApp.listen({ port: 0, host: '127.0.0.1' });
  extraApps.push(failingApp);
  const res = await fetch(`http://127.0.0.1:${failingApp.server.address().port}/authz/check?resource=asset:*&action=read`);
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error.code, 'AUTHORIZATION_UNAVAILABLE');
});

// ============================== D-01 / D-05 / D-07（EAAGP-003 S0 拍板） ==============================

test('D-01：authorizationRequest 只含 action/selector/environment/scope/context/tenant，身份与 tenant 由 Principal 派生', async () => {
  await addPolicy('operator', 'asset:*', 'ast.asset.read');
  const res = await postAuthz({
    action: 'ast.asset.read',
    selector: { resourceType: 'asset', resourceId: 'asset.object' },
    environment: 'test',
    scope: 'QMS-READ',
    context: { purpose: 'demo' },
    tenant: 'tenant-a',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const request = res.body.authorizationRequest;
  assert.ok(request, 'response must project authorizationRequest');
  assert.deepEqual(Object.keys(request).sort(), ['action', 'context', 'environment', 'schemaVersion', 'scope', 'selector', 'tenant']);
  assert.equal(request.schemaVersion, 'authorization-request-v1');
  assert.equal(request.action, 'ast.asset.read');
  assert.deepEqual(request.selector, { resourceType: 'asset', resourceId: 'asset.object' });
  assert.equal(request.environment, 'test');
  assert.deepEqual(request.scope, ['QMS-READ']);
  assert.deepEqual(request.context, { purpose: 'demo' });
  assert.equal(request.tenant, 'tenant-a', 'tenant 来自 Principal.selectedTenantId，不是调用方自报');
  for (const field of ['principal', 'actor', 'user', 'subject', 'requester', 'approver', 'roles', 'tenantIds']) {
    assert.ok(!(field in request), `authorizationRequest must not carry identity field ${field}`);
  }
  // 自报 tenant 不是成员时仍是 403，且不发放请求投影
  const cross = await getAuthz('action=ast.asset.read&resource=asset:asset.object&tenant=tenant-b');
  assert.equal(cross.status, 403);
  assert.equal(cross.body.error.code, 'TENANT_ACCESS_DENIED');
});

test('D-01：一期 resource／tenantId 仍被接受；非法 environment 400 AUTHORIZATION_INPUT_INVALID', async () => {
  await addPolicy('operator', 'asset:*', 'ast.asset.read');
  const legacy = await getAuthz('action=ast.asset.read&resource=asset:asset.object&tenantId=tenant-a&environment=dev');
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.equal(legacy.body.authorizationRequest.selector.resourceType, 'asset');
  assert.equal(legacy.body.authorizationRequest.selector.resourceId, 'asset.object');
  assert.equal(legacy.body.authorizationRequest.environment, 'dev');

  const invalid = await getAuthz('action=ast.asset.read&resource=asset:asset.object&environment=staging');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'AUTHORIZATION_INPUT_INVALID');
  assert.equal(invalid.body.error.message, 'environment must be dev, test or prod');
});

test('D-05 shadow（显式回退）：AUTHZ_ACTION_REGISTRY_SHADOW=true 时未注册 Action 只记录不拦截', async () => {
  const previousShadow = process.env.AUTHZ_ACTION_REGISTRY_SHADOW;
  process.env.AUTHZ_ACTION_REGISTRY_SHADOW = 'true';
  try {
    await addPolicy('operator', 'asset:*', 'read');
    const res = await getAuthz('resource=asset:*&action=read');
    assert.equal(res.status, 200);
    assert.equal(res.body.allowed, true, 'shadow 期不拦截未注册 Action');
    assert.equal(res.body.actionRegistry.state, 'unregistered');
    assert.equal(res.body.canonicalAction, null);
    assert.equal(res.body.authorizationRequest, null, '未注册 Action 不构造契约投影');
    const audit = (await rawPool.query("SELECT * FROM authz_log WHERE action='read' ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(JSON.parse(audit.data_scope).actionRegistry.state, 'unregistered');
  } finally {
    if (previousShadow === undefined) delete process.env.AUTHZ_ACTION_REGISTRY_SHADOW;
    else process.env.AUTHZ_ACTION_REGISTRY_SHADOW = previousShadow;
  }
});

test('D-05 enforce（S2 起默认）：未注册 403 ACTION_NOT_REGISTERED；歧义别名 403 ACTION_ALIAS_AMBIGUOUS（审计写真实原因）', async () => {
  // 本文件 before() 为历史机制用例显式回退 shadow；此处清除开关，验证 S2 的默认 enforce。
  delete process.env.AUTHZ_ACTION_REGISTRY_SHADOW;
  delete process.env.AUTHZ_ACTION_REGISTRY_ENFORCE;
  try {
    await addPolicy('operator', 'asset:*', 'read');
    const unregistered = await getAuthz('resource=asset:*&action=read');
    assert.equal(unregistered.status, 403);
    assert.equal(unregistered.body.error.code, 'ACTION_NOT_REGISTERED');
    const denyAudit = (await rawPool.query("SELECT * FROM authz_log WHERE action='read' AND allowed=false ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(JSON.parse(denyAudit.data_scope).reasonCode, 'ACTION_NOT_REGISTERED');

    const ambiguous = await postAuthz({ action: 'execute', resource: 'asset:*' });
    assert.equal(ambiguous.status, 403);
    assert.equal(ambiguous.body.error.code, 'ACTION_ALIAS_AMBIGUOUS');
    assert.deepEqual([...ambiguous.body.error.candidates].sort(), ['rbr.role.execute', 'run.tool.invoke']);
  } finally {
    process.env.AUTHZ_ACTION_REGISTRY_SHADOW = 'true';
  }
});

test('D-07：唯一别名在边界归一到 canonical 后求值，审计只写 canonical', async () => {
  await addPolicy('operator', 'asset:*', 'ast.asset.read');
  // asset.metadata.read 是 ast.asset.read 的别名（aliases-v2）。
  const res = await postAuthz({ action: 'asset.metadata.read', resource: 'asset:asset.object' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.action, 'asset.metadata.read', '旧响应字段保留调用方原值');
  assert.equal(res.body.canonicalAction, 'ast.asset.read');
  assert.equal(res.body.actionRegistry.state, 'alias');
  assert.equal(res.body.actionRegistry.alias, 'asset.metadata.read');
  assert.equal(res.body.authorizationRequest.action, 'ast.asset.read');
  const audit = (await rawPool.query("SELECT * FROM authz_log WHERE resource='asset:asset.object' ORDER BY id DESC LIMIT 1")).rows[0];
  assert.equal(audit.action, 'ast.asset.read', 'authz_log.action 只能写 canonical');
  const stored = (await rawPool.query('SELECT action FROM authorization_decisions WHERE id=$1', [res.body.decisionId])).rows[0];
  assert.equal(stored.action, 'ast.asset.read');
});

// ============================== Idempotency ==============================

test('资产前缀：同键同载荷返回首响应，写 canonical IdempotencyRecord，不使用旧全局表', async () => {
  const body = { id: 'asset.idem.replay', kind: 'skill', name: 'Replay Asset' };
  const first = await postAsset(authA, 'key-replay', body);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.id, body.id);

  const second = await postAsset(authA, 'key-replay', body);
  assert.equal(second.status, 200);
  assert.equal(second.headers.get('x-idempotency-replayed'), 'true');
  assert.deepEqual(second.body, first.body);
  assert.equal(await assetCount(body.id), 1);

  const rows = await idemRows('key-replay');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tenant_id, 'tenant-a');
  assert.equal(rows[0].actor_kind, 'human');
  assert.equal(rows[0].actor_id, 'u.owner');
  assert.equal(rows[0].method, 'POST');
  assert.equal(rows[0].route_template, '/api/v1/assets');
  assert.equal(rows[0].state, 'SUCCEEDED');
  assert.equal(rows[0].response_status, 200);
  assert.match(rows[0].request_hash, /^sha256:/);
  assert.match(rows[0].response_digest, /^sha256:/);
  // D-06（expand）：legacy_state 不再允许 NULL；expiresAt 必须有写入；responseBodyRef 与正文同步。
  assert.equal(rows[0].legacy_state, 'NOT_LEGACY');
  assert.ok(rows[0].expires_at, 'idempotency_record.expires_at must be written');
  assert.equal(rows[0].response_body_ref, `idempotency_record:${rows[0].id}`);
  assert.deepEqual(await legacyRows('key-replay'), [], 'asset routes must not write the legacy global key table');
});

test('资产前缀：同键异载荷 409 且不执行第二次写入', async () => {
  const a = await postAsset(authA, 'key-diff', { id: 'asset.idem.diff.a', kind: 'skill', name: 'A' });
  assert.equal(a.status, 200);
  const b = await postAsset(authA, 'key-diff', { id: 'asset.idem.diff.b', kind: 'skill', name: 'B' });
  assert.equal(b.status, 409);
  assert.equal(b.body.error.code, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
  assert.equal(await assetCount('asset.idem.diff.b'), 0);
  assert.equal((await idemRows('key-diff')).length, 1);
});

test('资产前缀：不同 actor / tenant 各自成键，不共享首响应', async () => {
  const a = await postAsset(authA, 'key-scope', { id: 'asset.idem.scope.a', kind: 'skill', name: 'A' });
  const b = await postAsset(authOther, 'key-scope', { id: 'asset.idem.scope.b', kind: 'skill', name: 'B' });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(b.headers.get('x-idempotency-replayed'), null);
  const rows = await idemRows('key-scope');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.actor_id).sort(), ['u.other', 'u.owner']);

  const tenantB = await postAsset(authB, 'key-scope-tenant', { id: 'asset.idem.scope.t', kind: 'skill', name: 'T', tenantId: 'tenant-b' });
  const tenantA = await postAsset(authA, 'key-scope-tenant', { id: 'asset.idem.scope.t2', kind: 'skill', name: 'T2' });
  assert.equal(tenantB.status, 200);
  assert.equal(tenantA.status, 200);
  const tenantRows = await idemRows('key-scope-tenant');
  assert.equal(tenantRows.length, 2);
  assert.deepEqual(tenantRows.map((row) => row.tenant_id).sort(), ['tenant-a', 'tenant-b']);
});

test('资产前缀：历史全局 key 标 LEGACY_QUARANTINED，不回放旧响应', async () => {
  await rawPool.query("INSERT INTO request_idempotency (key, response) VALUES ('legacy-asset-key', $1)", [JSON.stringify({ status: 200, body: { legacy: true } })]);
  const res = await postAsset(authA, 'legacy-asset-key', { id: 'asset.idem.legacy', kind: 'skill', name: 'Legacy' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
  assert.equal(res.body.error.legacyState, 'LEGACY_QUARANTINED');
  assert.equal(await assetCount('asset.idem.legacy'), 0);
  const rows = await idemRows('legacy-asset-key');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].legacy_state, 'LEGACY_QUARANTINED');
  // D-06：历史键隔离是终态失败（FAILED_FINAL），一期 FAILED 只作只读兼容值。
  assert.equal(rows[0].state, 'FAILED_FINAL');
});

test('资产前缀：同键 IN_PROGRESS → 409，不第二次执行', async () => {
  const body = { id: 'asset.idem.inprogress', kind: 'skill', name: 'In Progress' };
  const requestHash = canonicalRequestHash({ method: 'POST', routeTemplate: '/api/v1/assets', pathParameters: {}, query: {}, body });
  await rawPool.query(
    `INSERT INTO idempotency_record (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state)
     VALUES ('tenant-a','human','u.owner','POST','/api/v1/assets','key-in-progress',$1,'IN_PROGRESS')`,
    [requestHash],
  );
  const res = await postAsset(authA, 'key-in-progress', body);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'IDEMPOTENCY_IN_PROGRESS');
  assert.equal(await assetCount(body.id), 0);
});

test('资产前缀：4xx 不缓存，修正请求后可用同键重试', async () => {
  const invalid = await postAsset(authA, 'key-retry', { kind: 'skill', name: 'Missing id' });
  assert.equal(invalid.status, 400);
  assert.equal((await idemRows('key-retry')).length, 0, 'failed attempt must not leave an IN_PROGRESS record');

  const valid = await postAsset(authA, 'key-retry', { id: 'asset.idem.retry', kind: 'skill', name: 'Retry' });
  assert.equal(valid.status, 200);
  const rows = await idemRows('key-retry');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'SUCCEEDED');
});

test('资产前缀：route_template 使用注册模板而非真实 URL（path 参数归一）', async () => {
  await addPolicy('operator', 'asset-version:*', 'ast.version.deprecate');
  const created = await postAsset(authA, 'key-template', { id: 'asset.idem.template', kind: 'skill', name: 'Template' });
  assert.equal(created.status, 200);
  const deprecate = await fetch(`${baseUrl}/api/v1/assets/asset.idem.template/deprecate`, {
    method: 'POST',
    headers: { ...authHeaders(authA), 'idempotency-key': 'key-template' },
  });
  assert.equal(deprecate.status, 200, await deprecate.text());
  const rows = await idemRows('key-template');
  assert.deepEqual(rows.map((row) => row.route_template).sort(), ['/api/v1/assets', '/api/v1/assets/:id/deprecate']);
  assert.ok(rows.some((row) => row.actor_id === 'u.owner' && row.method === 'POST'));
});

test('非资产路由：旧 request_idempotency 钩子保持生效（不被替换）', async () => {
  const body = { id: 'role.idem.legacy', name: 'Legacy Hook Role' };
  const headers = { 'content-type': 'application/json', ...authHeaders(authA), 'idempotency-key': 'role-legacy-key' };
  const first = await fetch(`${baseUrl}/api/v1/roles`, { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal(first.status, 200, await first.text());
  const second = await fetch(`${baseUrl}/api/v1/roles`, { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal(second.status, 200);
  assert.equal((await legacyRows('role-legacy-key')).length, 1);
  assert.deepEqual(await idemRows('role-legacy-key'), [], 'non-asset routes must keep the legacy key space');
});

test('B9：重复 POST /api/v1/roles 唯一约束冲突返回 409 ROLE_ALREADY_EXISTS', async () => {
  const body = { id: 'role.b9.dup', name: 'B9 Duplicate Role' };
  const headers = { 'content-type': 'application/json', ...authHeaders(authA) };
  const first = await fetch(`${baseUrl}/api/v1/roles`, { method: 'POST', headers, body: JSON.stringify(body) });
  const firstText = await first.text();
  assert.equal(first.status, 200, firstText);
  const second = await fetch(`${baseUrl}/api/v1/roles`, { method: 'POST', headers, body: JSON.stringify(body) });
  const secondText = await second.text();
  assert.equal(second.status, 409, secondText);
  const payload = JSON.parse(secondText);
  assert.equal(payload.error.code, 'ROLE_ALREADY_EXISTS');
  assert.notEqual(payload.code, '23505');
});

// ============================== D-06 状态词表 expand ==============================

const idemRequestHash = (body) => canonicalRequestHash({ method: 'POST', routeTemplate: '/api/v1/assets', pathParameters: {}, query: {}, body });

test('D-06：FAILED_FINAL 不重新执行（无首响应 409 IDEMPOTENCY_FINAL_FAILURE）', async () => {
  const body = { id: 'asset.idem.final', kind: 'skill', name: 'Final Failure' };
  await rawPool.query(
    `INSERT INTO idempotency_record (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state, legacy_state)
     VALUES ('tenant-a','human','u.owner','POST','/api/v1/assets','key-final-failure',$1,'FAILED_FINAL','NOT_LEGACY')`,
    [idemRequestHash(body)],
  );
  const res = await postAsset(authA, 'key-final-failure', body);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'IDEMPOTENCY_FINAL_FAILURE');
  assert.equal(await assetCount(body.id), 0, '终态失败不得重新执行业务写');
  const rows = await idemRows('key-final-failure');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'FAILED_FINAL');
});

test('D-06：一期 FAILED（只读兼容值）仍按可重试处理，重试成功后记 SUCCEEDED', async () => {
  const body = { id: 'asset.idem.legacy-failed', kind: 'skill', name: 'Legacy Failed' };
  await rawPool.query(
    `INSERT INTO idempotency_record (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state, legacy_state)
     VALUES ('tenant-a','human','u.owner','POST','/api/v1/assets','key-legacy-failed',$1,'FAILED','NOT_LEGACY')`,
    [idemRequestHash(body)],
  );
  const res = await postAsset(authA, 'key-legacy-failed', body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = await idemRows('key-legacy-failed');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'SUCCEEDED');
  assert.ok(rows[0].expires_at);
});

test('D-06：FAILED_FINAL 有首响应时按首响应回放，不重新执行', async () => {
  const body = { id: 'asset.idem.final-replay', kind: 'skill', name: 'Final Replay' };
  await rawPool.query(
    `INSERT INTO idempotency_record (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state,
       response_status, response_body, response_digest, legacy_state)
     VALUES ('tenant-a','human','u.owner','POST','/api/v1/assets','key-final-replay',$1,'FAILED_FINAL',409,$2::jsonb,$3,'NOT_LEGACY')`,
    [idemRequestHash(body), JSON.stringify({ error: { code: 'UPSTREAM_REJECTED' } }), 'sha256:' + 'a'.repeat(64)],
  );
  const res = await postAsset(authA, 'key-final-replay', body);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'UPSTREAM_REJECTED');
  assert.equal(await assetCount(body.id), 0);
});
