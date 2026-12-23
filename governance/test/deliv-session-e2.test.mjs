// DELIV S3.2/S3.3 E2 联调：隔离 PostgreSQL + 真实 HTTP + node-agent 会话协议（E-01 → E-02 → 装载 → E-03）。
//
// 证据级别：E2（真实 PG 迁移、真实 Fastify HTTP 监听、真实 Ed25519 签名/验签、node-agent
// `session-client.mjs` 真实协议客户端）。夹具说明：
//   - ReleaseManifest / Grant / 岗位投影 / DSHResource 通过真实表写入或真实 FLT 注册 API 建立；
//   - Ed25519 密钥是测试生成、信任库为测试数组（不代表生产 KMS / 企业 CA / DSH 信任链）；
//   - 节点身份用 HTTP 头 `x-node` 注入（等价于生产 mTLS peer certificate 的测试替身），
//     服务端 resourceId 仍由会话记录解析，头值只做一致性校验。
//
// 运行（在 governance/）：
//   & "C:\Program Files\nodejs\node.exe" --import tsx --test test/deliv-session-e2.test.mjs
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { generateKeyPairSync, sign as edSign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import { verifySessionLease } from '../src/delivery/session-lease.ts';
import { registerFltDshResources, deriveResourceId } from '../src/flt-dsh-resource.ts';
import {
  bodyDigest,
  createNonceStore,
  digestOf,
  digestOfBytes,
  keyIdForPublicKey,
  verifyEnvelope,
} from '../../node-agent/session-protocol.mjs';
import { createDeliveryFixture } from './deliv-fixture.mjs';

const TENANT = 'tenant-a';
const USER = 'mfg';
const PASS = 'mfg';
const DB = 'mfg_deliv_session_test';
const NODE_ID = 'node-1';
const INSTANCE_ID = 'dsh-1';
const RESOURCE_ID = deriveResourceId(TENANT, NODE_ID, INSTANCE_ID);
const POSITION_ID = 'pos.quality.analyst';
const GRANT_ID = 'agr_deliv_001';
const RELEASE_ID = 'rel_001';

const D = (char) => `sha256:${char.repeat(64)}`;
const fixture = createDeliveryFixture();
const SKILL_BYTES = Buffer.from('# SKILL.md\nE2 会话装载内容（由节点按 sha256 复算）\n', 'utf8');
const SKILL_DIGEST = digestOfBytes(SKILL_BYTES);

let epg;
let port;
let pool;
let app;
let baseUrl;
let dataDir;
let artifactRoot;
let releaseManifest;
let createNodeSessionProtocol;
let nodeClient;
let connectorReachable = true;
let tamperNextReady = false;
let tamperedEvidence = null;
let seq = 0;
let resourceRevision = 1;

const resourcePair = generateKeyPairSync('ed25519');
const resourcePublic = resourcePair.publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
const resourcePrivate = resourcePair.privateKey;
const resourceKeyId = keyIdForPublicKey(resourcePublic);

function newKey(prefix = 'e2') {
  return `${prefix}-${process.pid}-${seq++}`;
}

function userHeaders(extra = {}) {
  return {
    'x-principal': 'zhangsan',
    'x-tenants': TENANT,
    'x-roles': 'admin',
    'content-type': 'application/json',
    ...extra,
  };
}

function adminHeaders(extra = {}) {
  return { 'x-principal': 'u.admin', 'x-tenants': TENANT, 'x-roles': 'admin', 'content-type': 'application/json', ...extra };
}

function nodeHeaders(extra = {}) {
  return { 'x-node': NODE_ID, 'x-tenant': TENANT, 'x-fingerprint': 'fp-node-1', 'content-type': 'application/json', ...extra };
}



async function http(method, path, { headers = {}, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: response.status, headers: response.headers, json, text };
}

/** node-agent 的 request(path, init) 传输契约；生产由 mTLS transport.mjs 提供。 */
async function nodeTransport(path, init = {}) {
  const url = new URL(`/api/v1${path}`, baseUrl);
  url.searchParams.set('tenantId', TENANT);
  if (tamperNextReady && path.endsWith('/ready') && init.body) {
    tamperedEvidence = JSON.parse(init.body);
    const mutated = JSON.parse(init.body);
    mutated.loaded[0] = { ...mutated.loaded[0], status: 'FAILED' };
    init = { ...init, body: JSON.stringify(mutated) };
    tamperNextReady = false;
  }
  const response = await fetch(url, {
    method: init.method ?? 'GET',
    headers: { ...(init.headers ?? {}), ...nodeHeaders() },
    ...(init.body === undefined ? {} : { body: init.body }),
  });
  return response;
}

function e01Body(overrides = {}) {
  return {
    tenantId: TENANT,
    orgPositionId: POSITION_ID,
    listingId: 'lst_deliv_001',
    grantId: GRANT_ID,
    purpose: '质量异常分析（E2 会话）',
    requestedReleaseId: null,
    dataScopeRequests: ['QMS-READ'],
    resourceId: RESOURCE_ID,
    ...overrides,
  };
}

async function createSessionHttp(overrides = {}, idempotencyKey = newKey('e01')) {
  return http('POST', '/api/v1/market/sessions', {
    headers: userHeaders({ 'idempotency-key': idempotencyKey }),
    body: e01Body(overrides),
  });
}

async function registrationChallenge() {
  return http('POST', '/api/v1/market/dsh/resources/register/challenge', {
    headers: nodeHeaders(),
    body: { tenantId: TENANT, nodeId: NODE_ID, runtimeInstanceId: INSTANCE_ID, nodePublicKey: resourcePublic },
  });
}

async function registerResource() {
  const challenge = await registrationChallenge();
  assert.equal(challenge.status, 200, challenge.text);
  const c = challenge.json;
  const signature = edSign(null, Buffer.from(c.signatureInput, 'utf8'), resourcePrivate).toString('base64url');
  const registered = await http('POST', '/api/v1/market/dsh/resources/register', {
    headers: nodeHeaders(),
    body: {
      tenantId: TENANT,
      nodeId: NODE_ID,
      runtimeInstanceId: INSTANCE_ID,
      displayName: '质量部-上海-01（E2）',
      fleetTags: ['plant-shanghai', 'quality-desk'],
      runtime: { type: 'dsh', version: '0.2.2-rc.1', capabilities: ['executable', 'observable', 'governable'] },
      nodePublicKey: resourcePublic,
      challengeId: c.challengeId,
      signature,
      capacity: { maxConcurrentRuns: 4, sessionReserved: 1 },
    },
  });
  assert.equal(registered.status, 200, registered.text);
  assert.equal(registered.json.resourceId, RESOURCE_ID);
  assert.equal(registered.json.nodeKeyId, resourceKeyId);
  resourceRevision = Number(registered.json.revision ?? 1);
  // T2：资源归属请求用户（zhangsan），否则 E-01 会 fail-closed 拒绝。
  await pool.query('UPDATE flt_dsh_resource SET owner_user_id=$2 WHERE resource_id=$1', [RESOURCE_ID, 'zhangsan']);
}

async function seedAuthority() {
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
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

  // 节点/运行时：DSHResource 注册的 FLT 权威前置。
  await client.query(
    `INSERT INTO node (id,name,tenant_id,status,certificate_fingerprint,enrollment_status)
     VALUES ($1,$1,$2,'registered','fp-node-1','enrolled')`,
    [NODE_ID, TENANT],
  );
  await client.query(
    `INSERT INTO runtime_instance (id,node_id,status,accept_new_tasks,runtime_version)
     VALUES ($1,$2,'ready',true,'0.2.2-rc.1')`,
    [INSTANCE_ID, NODE_ID],
  );

  // T4-ASSET ReleaseManifest 依赖链（只造 FK 前置；Manifest 本身是真实签名的契约对象）。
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
     VALUES ($1,$2,$3,$4,$5,'rpkg_001',$6,$7,'art_001','dsh-compiler-0.3.0',$8,$9,'evr_001',$10,$11,$12,$13,$14,'ACTIVE','svc.e2')`,
    [
      releaseManifest.releaseManifestId, releaseManifest.schemaVersion, TENANT, RELEASE_ID,
      releaseManifest.roleId, D('7'), releaseManifest.releaseContentDigest,
      JSON.stringify(releaseManifest.runtimeRequirements ?? {}), JSON.stringify(releaseManifest.entries),
      D('9'), releaseManifest.contentDigest, JSON.stringify(releaseManifest),
      JSON.stringify(releaseManifest.signature), releaseManifest.signingKeyId,
    ],
  );

  // MKT S2 UsageGrant（ACTIVE）+ 组织岗位只读投影。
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
     VALUES ($1,$2,'ACTIVE','ORG_POSITION',$3,$4,'lst_deliv_001','PUBLISHED','lrev_002',$5,
        'rpkg_001',$6,$7,$8,$9,$10,$11,NULL,1,'apv.e2',$12,$13,'E2 夹具 Grant','grant-fixture-1',$14,3)`,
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
      JSON.stringify({ userId: 'zhangsan', orgPositionIds: [POSITION_ID] }),
      D('4'),
    ],
  );
  // T2 夹具：E-01 要求请求用户是租户 active 成员，且资源归属于该用户。
  await client.query(
    `INSERT INTO tenants (id,code,name,status) VALUES ($1,'tenant-a','试点租户','active')
     ON CONFLICT (id) DO NOTHING`,
    [TENANT],
  );
  await client.query(
    `INSERT INTO users (id,name,status) VALUES ('zhangsan','张三','active')
     ON CONFLICT (id) DO UPDATE SET status='active'`,
  );
  await client.query(
    `INSERT INTO user_tenants (user_id,tenant_id,is_default) VALUES ('zhangsan',$1,true)
     ON CONFLICT DO NOTHING`,
    [TENANT],
  );
  await client.end();
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.SESSION_PROTOCOL_ENABLED = 'true';
  process.env.DELIV_SESSION_MANIFEST_PRIVATE_KEY = fixture.sessionConfig.privateKey;
  process.env.DELIV_SESSION_MANIFEST_PUBLIC_KEY = fixture.sessionConfig.publicKey;
  process.env.DELIV_SESSION_LEASE_PRIVATE_KEY = fixture.leaseConfig.privateKey;
  process.env.DELIV_SESSION_LEASE_PUBLIC_KEY = fixture.leaseConfig.publicKey;
  process.env.RELEASE_TRUSTED_PUBLIC_KEYS = JSON.stringify([
    { keyId: fixture.releaseConfig.keyId, publicKey: fixture.releaseConfig.publicKey },
  ]);
  process.env.DELIV_READY_TIMEOUT_SECONDS = '120';
  process.env.DELIV_ALLOW_DEGRADED_READY = 'true';
  delete process.env.DELIV_RESOURCE_TRUSTED_PUBLIC_KEYS;
  artifactRoot = mkdtempSync(join(tmpdir(), 'deliv-e2-artifacts-'));

  // 真实内容摘要：SKILL entry 的 digest 必须是节点能复算出的字节摘要。
  const baseRelease = fixture.buildReleaseManifest();
  const entries = baseRelease.entries.map((entry) => (
    entry.type === 'SKILL'
      ? {
        ...entry,
        digest: SKILL_DIGEST,
        metadata: { ...entry.metadata, contentDigest: SKILL_DIGEST, size: SKILL_BYTES.length },
      }
      : entry
  ));
  releaseManifest = fixture.buildReleaseManifest({ entries });

  port = await freePort();
  dataDir = `.pgdata-test-deliv-session-${process.pid}-${Date.now().toString(36)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
  await epg.createDatabase(DB);
  await seedAuthority();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });

  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const headers = req.headers;
    const auth = {};
    if (headers['x-node']) {
      auth.nodeId = String(headers['x-node']);
      auth.tenantId = String(headers['x-tenant'] ?? TENANT);
      auth.fingerprint = String(headers['x-fingerprint'] ?? 'fp-node-1');
    } else if (headers['x-principal']) {
      auth.userId = String(headers['x-principal']);
      auth.roles = String(headers['x-roles'] ?? '').split(',').map((item) => item.trim()).filter(Boolean);
      const tenants = String(headers['x-tenants'] ?? '').split(',').map((item) => item.trim()).filter(Boolean);
      auth.tenantIds = tenants;
      auth.defaultTenantId = tenants[0] ?? null;
    }
    req.auth = auth;
  });
  registerFltDshResources(app, pool);
  registerDeliverySessions(app, pool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  await registerResource();

  // 动态导入：先设置 SESSION_PROTOCOL_ENABLED，再加载 node-agent（与真实节点侧同一装配函数）。
  ({ createNodeSessionProtocol } = await import('../../node-agent/node-agent.mjs'));
  nodeClient = createNodeSessionProtocol({
    instanceId: INSTANCE_ID,
    artifactRoot,
    request: nodeTransport,
    identity: { privateKey: resourcePrivate, publicKey: resourcePublic, keyId: resourceKeyId },
    trustedKeys: [{ keyId: fixture.sessionConfig.keyId, publicKey: fixture.sessionConfig.publicKey }],
    nonceStore: createNonceStore(),
    resourceId: RESOURCE_ID,
    tenantId: TENANT,
    sessionBase: '/market/sessions',
    readyTimeoutSeconds: 120,
    allowDegradedReady: true,
    runtimeRequirements: { minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' },
    pep: () => ({
      guardInstalled: true,
      enforcementPoints: ['GATEWAY_PEP'],
      policyVersion: 'pol_20261101',
      toolGrantVerifierVersion: '1.0.0',
      sessionOverlayVersion: '1.0.0',
      evidenceRef: D('d'),
    }),
    executorVersions: () => ({ dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' }),
    fetchArtifact: ({ entry }) => (entry.type === 'SKILL' ? SKILL_BYTES : null),
    probeTool: async () => ({ registered: true, registration: 'gateway' }),
    probeConnector: async ({ connectorRef }) => (connectorReachable
      ? { ref: connectorRef, status: 'CONNECTED', version: '2.0.0', endpointScope: 'qms.internal' }
      : { ref: connectorRef, status: 'UNREACHABLE' }),
    applyConfig: async ({ entry }) => ({
      applied: true,
      digest: entry.type === 'RUNTIME' ? D('f') : entry.digest,
      source: 'e2-test-runtime-hook',
    }),
    loadDurationMs: 0,
  });
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) rmSync(fileURLToPath(new URL(`../${dataDir}`, import.meta.url)), { recursive: true, force: true });
  if (artifactRoot) rmSync(artifactRoot, { recursive: true, force: true });
});

test('E2 session protocol flag is on and node-agent wiring loads', () => {
  assert.equal(process.env.SESSION_PROTOCOL_ENABLED, 'true');
  assert.equal(typeof createNodeSessionProtocol, 'function');
  assert.equal(nodeClient.resourceId, RESOURCE_ID);
});

test('E2-MSG: E-01 → E-02 → node-agent 装载 → E-03 全链路', async () => {
  const created = await createSessionHttp();
  assert.equal(created.status, 202, created.text);
  assert.equal(created.json.status, 'MANIFEST_READY');
  assert.equal(created.json.taskId, null);
  assert.match(created.json.manifestRef, /\/manifest$/);
  const sessionId = created.json.sessionId;

  // 节点侧发现：listPending 只返回本资源的 MANIFEST_READY 会话。
  const pending = await nodeClient.listPending();
  assert.ok(pending.some((item) => item.sessionId === sessionId), JSON.stringify(pending));

  const run = await nodeClient.runSession(sessionId);
  assert.equal(run.ok, true, JSON.stringify(run.submission));
  assert.equal(run.preflight.ok, true, JSON.stringify(run.preflight));
  assert.equal(run.submission.httpStatus, 200);
  assert.equal(run.submission.status, 'READY');
  assert.equal(run.submission.lease?.status, 'ACTIVE');

  const sessionRow = (await pool.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(sessionRow.status, 'READY');
  assert.equal(sessionRow.manifest_digest, run.evidence.sessionManifestDigest);

  const manifestRow = (await pool.query('SELECT * FROM market_session_manifest WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(manifestRow.status, 'ACTIVE');
  assert.equal(manifestRow.digest, manifestRow.manifest.contentDigest);
  assert.equal(bodyDigest(manifestRow.manifest), manifestRow.digest);

  const leaseRow = (await pool.query('SELECT * FROM market_lease WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(leaseRow.status, 'ACTIVE');
  assert.equal(leaseRow.nonce, run.evidence.lease.nonce);
  const leaseCheck = verifySessionLease(leaseRow.lease, {
    trustedKeys: fixture.trustedLeaseKeys,
    expectedSessionId: sessionId,
    expectedResourceId: RESOURCE_ID,
    expectedManifestDigest: manifestRow.digest,
    requireActive: true,
  });
  assert.equal(leaseCheck.ok, true, JSON.stringify(leaseCheck.checks));

  const evidenceRows = (await pool.query('SELECT * FROM market_ready_evidence WHERE session_id=$1', [sessionId])).rows;
  assert.equal(evidenceRows.length, 1);
  assert.equal(evidenceRows[0].status, 'READY');
  assert.equal(evidenceRows[0].nonce, run.evidence.lease.nonce);
  // 证据签名由资源身份密钥签发，可由 FLT 登记公钥验签。
  assert.equal(verifyEnvelope(
    run.evidence.signature,
    'ready-evidence',
    'eaagp.ready-evidence/v1',
    bodyDigest(run.evidence),
    [{ keyId: resourceKeyId, publicKey: resourcePublic }],
  ), true);
});

test('E2-MANIFEST: E-02 返回完整签名 Manifest + X-EAAGP-Manifest-Digest', async () => {
  const created = await createSessionHttp();
  assert.equal(created.status, 202, created.text);
  const sessionId = created.json.sessionId;

  const response = await http('GET', `/api/v1/market/sessions/${sessionId}/manifest`, { headers: nodeHeaders() });
  assert.equal(response.status, 200, response.text);
  const manifest = response.json.manifest;
  assert.equal(response.headers.get('x-eaagp-manifest-digest'), manifest.contentDigest);
  assert.equal(bodyDigest(manifest), manifest.contentDigest);
  assert.equal(manifest.tenantId, TENANT);
  assert.equal(manifest.resource.resourceId, RESOURCE_ID);
  // P11-140/153：签名 Manifest 正文不增加字段；响应 session.resource 增加嵌套 attestation health。
  assert.equal(Object.prototype.hasOwnProperty.call(manifest.resource, 'attestation'), false, '签名正文不得改变');
  const resourceSnapshot = response.json.session.resource;
  assert.ok(resourceSnapshot, 'E-02 响应应包含 session.resource 快照');
  assert.equal(resourceSnapshot.resourceId, RESOURCE_ID);
  assert.ok(resourceSnapshot.attestationDigest, '既有 attestationDigest 保留');
  // 既有扁平字段保留（canonical FLT 状态），供旧消费方兼容。
  assert.ok(['VALID', 'EXPIRING'].includes(resourceSnapshot.attestationState));
  assert.equal(resourceSnapshot.attestationExpiresAt, resourceSnapshot.attestation.expiresAt);
  // 新嵌套对象：item-153 枚举；当前资源 attestation 有效。
  assert.deepEqual(Object.keys(resourceSnapshot.attestation).sort(), ['expiresAt', 'state', 'valid']);
  assert.ok(['VALID', 'EXPIRING'].includes(resourceSnapshot.attestation.state));
  assert.equal(resourceSnapshot.attestation.valid, true);
  assert.ok(Date.parse(resourceSnapshot.attestation.expiresAt) > Date.now());
  assert.equal(response.json.session.sessionManifestDigest, manifest.contentDigest);
  assert.equal(response.json.session.lease.status, 'ISSUED');
  // 首次资源取 Manifest 触发 MANIFEST_READY → LOADING。
  assert.equal(response.json.session.status, 'LOADING');

  const row = (await pool.query('SELECT status FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(row.status, 'LOADING');

  // 客户端自报 resourceId 只作一致性校验：不一致 409，不采信。
  const mismatch = await http('GET', `/api/v1/market/sessions/${sessionId}/manifest`, {
    headers: nodeHeaders({ 'x-dsh-resource-id': 'dshres.tenant-a.node-9.dsh-9' }),
  });
  assert.equal(mismatch.status, 409, mismatch.text);
  assert.equal(mismatch.json.error.code, 'SES_RESOURCE_MISMATCH');

  // 节点绑定不符 → 资源门禁 403。
  const wrongNode = await http('GET', `/api/v1/market/sessions/${sessionId}/manifest`, {
    headers: { 'x-node': 'node-2', 'x-tenant': TENANT, 'x-fingerprint': 'fp-node-1' },
  });
  assert.equal(wrongNode.status, 403, wrongNode.text);
  assert.equal(wrongNode.json.error.code, 'SHR_ATTESTATION_INVALID');
});

test('E2-DEGRADED: 可选 KB 未连通 → DEGRADED_READY 且 Lease ACTIVE（DD-31 显式降级）', async () => {
  const created = await createSessionHttp();
  assert.equal(created.status, 202, created.text);
  const sessionId = created.json.sessionId;

  connectorReachable = false;
  let run;
  try {
    run = await nodeClient.runSession(sessionId);
  } finally {
    connectorReachable = true;
  }
  assert.equal(run.loadReport.status, 'DEGRADED', JSON.stringify(run.loadReport));
  assert.equal(run.evidence.result, 'DEGRADED');
  assert.equal(run.ok, true, JSON.stringify(run.submission));
  assert.equal(run.submission.status, 'DEGRADED_READY');

  const sessionRow = (await pool.query('SELECT status FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(sessionRow.status, 'DEGRADED_READY');
  const leaseRow = (await pool.query('SELECT status FROM market_lease WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(leaseRow.status, 'ACTIVE');
  const evidenceRow = (await pool.query('SELECT status FROM market_ready_evidence WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(evidenceRow.status, 'DEGRADED_READY');
});

test('E2-IDEM: E-01 同键同载荷重放、同键异载荷 409', async () => {
  const key = newKey('e01-idem');
  const first = await http('POST', '/api/v1/market/sessions', {
    headers: userHeaders({ 'idempotency-key': key }),
    body: e01Body(),
  });
  assert.equal(first.status, 202, first.text);
  const sessionId = first.json.sessionId;

  const replay = await http('POST', '/api/v1/market/sessions', {
    headers: userHeaders({ 'idempotency-key': key }),
    body: e01Body(),
  });
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.headers.get('idempotent-replay'), 'true');
  assert.equal(replay.json.sessionId, sessionId);

  const conflict = await http('POST', '/api/v1/market/sessions', {
    headers: userHeaders({ 'idempotency-key': key }),
    body: e01Body({ purpose: '不同载荷必须冲突' }),
  });
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.json.error.code, 'IDEMPOTENT_CONFLICT');
});

test('E2-READY-REPLAY: E-03 同键重放返回首次结果；换键重放 409', async () => {
  const created = await createSessionHttp();
  assert.equal(created.status, 202, created.text);
  const sessionId = created.json.sessionId;
  const run = await nodeClient.runSession(sessionId);
  assert.equal(run.ok, true, JSON.stringify(run.submission));

  const idempotencyKey = digestOf({
    sessionId,
    manifestDigest: run.evidence.sessionManifestDigest,
    nonce: run.evidence.lease.nonce,
  });
  const replay = await http('POST', `/api/v1/market/sessions/${sessionId}/ready`, {
    headers: nodeHeaders({ 'content-type': 'application/json', 'idempotency-key': idempotencyKey }),
    body: run.evidence,
  });
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.headers.get('idempotent-replay'), 'true');
  assert.equal(replay.json.status, 'READY');
  assert.equal(replay.json.lease.status, 'ACTIVE');

  const otherKey = await http('POST', `/api/v1/market/sessions/${sessionId}/ready`, {
    headers: nodeHeaders({ 'content-type': 'application/json', 'idempotency-key': newKey('other') }),
    body: run.evidence,
  });
  assert.equal(otherKey.status, 409, otherKey.text);
  assert.ok(['READY_REPLAY', 'READY_NONCE_INVALID'].includes(otherKey.json.error.code), otherKey.text);
});

test('E2-TAMPER: 篡改 Ready 证据被签名校验拒绝；LOAD_FAILED 后可用新键重试成功', async () => {
  const created = await createSessionHttp();
  assert.equal(created.status, 202, created.text);
  const sessionId = created.json.sessionId;

  tamperNextReady = true;
  const badRun = await nodeClient.runSession(sessionId);
  assert.equal(badRun.ok, false);
  assert.equal(badRun.phase, 'submitted');
  assert.equal(badRun.submission.httpStatus, 422, JSON.stringify(badRun.submission));
  assert.equal(badRun.submission.errorCode, 'READY_SIGNATURE_INVALID');
  assert.ok(tamperedEvidence, 'node transport captured the original evidence');

  let sessionRow = (await pool.query('SELECT status FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(sessionRow.status, 'LOAD_FAILED');
  const leaseBefore = (await pool.query('SELECT status FROM market_lease WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(leaseBefore.status, 'ISSUED');

  // 契约：LOAD_FAILED 可重试，Lease 仍 ISSUED；失败记录不占用 nonce。
  const retry = await http('POST', `/api/v1/market/sessions/${sessionId}/ready`, {
    headers: nodeHeaders({ 'content-type': 'application/json', 'idempotency-key': newKey('retry') }),
    body: tamperedEvidence,
  });
  assert.equal(retry.status, 200, retry.text);
  assert.equal(retry.json.status, 'READY');
  assert.equal(retry.json.lease.status, 'ACTIVE');

  sessionRow = (await pool.query('SELECT status FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
  assert.equal(sessionRow.status, 'READY');
  const evidenceRows = (await pool.query('SELECT status FROM market_ready_evidence WHERE session_id=$1 ORDER BY received_at', [sessionId])).rows;
  assert.deepEqual(evidenceRows.map((row) => row.status), ['FAILED', 'READY']);
});

test('E2-OPEN: READY / DEGRADED_READY / ACTIVE 再 GET manifest 返回 200；TERMINATED 仍 409', async () => {
  const created = await createSessionHttp({}, newKey('open-manifest'));
  assert.equal(created.status, 202, created.text);
  const sessionId = created.json.sessionId;
  const path = `/api/v1/market/sessions/${sessionId}/manifest`;

  const initial = await http('GET', path, { headers: nodeHeaders() });
  assert.equal(initial.status, 200, initial.text);
  assert.ok(initial.json?.manifest);

  for (const status of ['READY', 'DEGRADED_READY', 'ACTIVE']) {
    const updated = await pool.query(
      'UPDATE market_session SET status=$2, updated_at=now() WHERE session_id=$1 RETURNING status',
      [sessionId, status],
    );
    assert.equal(updated.rows[0].status, status);
    const response = await http('GET', path, { headers: nodeHeaders() });
    assert.equal(response.status, 200, `${status}: ${response.text}`);
    assert.ok(response.json?.manifest, `${status} must still receive a SessionManifest`);
    assert.notEqual(response.json?.error?.code, 'SESSION_NOT_OPEN');
    assert.notEqual(response.json?.error?.code, 'SESSION_TERMINATED');
  }

  await pool.query(
    "UPDATE market_session SET status='TERMINATED', updated_at=now() WHERE session_id=$1",
    [sessionId],
  );
  const terminated = await http('GET', path, { headers: nodeHeaders() });
  assert.equal(terminated.status, 409, terminated.text);
  assert.equal(terminated.json?.error?.code, 'SESSION_TERMINATED');
  assert.equal(terminated.json?.manifest, undefined);
});

test('E2-TERMINATED: E-02 对已 TERMINATED 会话返回 409 SESSION_TERMINATED，不下发 Manifest', async () => {
  const created = await createSessionHttp({}, newKey('terminated-manifest'));
  assert.equal(created.status, 202, created.text);
  const sessionId = created.json.sessionId;
  const updated = await pool.query(
    "UPDATE market_session SET status='TERMINATED', updated_at=now() WHERE session_id=$1 RETURNING status",
    [sessionId],
  );
  assert.equal(updated.rows[0].status, 'TERMINATED');

  const response = await http('GET', `/api/v1/market/sessions/${sessionId}/manifest`, { headers: nodeHeaders() });
  assert.equal(response.status, 409, response.text);
  assert.equal(response.json?.error?.code, 'SESSION_TERMINATED');
  assert.equal(response.json?.manifest, undefined);
});

// P11-B-HUMAN-READ（item 160）：真实迁移库 + 真实 handler/PDP（本测试 app 未挂 route-PEP → 走 handler 兜底
// 求值，仍用 production `evaluateRoutePep`/`evaluateDecision`）。不启用 AUTH_DISABLED，不改生产策略。
test('E2-HUMAN-READ: human admin 读本租户列表与 MANIFEST_READY Manifest；不触发 LOADING；DTO 与 UI-A 一致', async () => {
  const created = await createSessionHttp({}, newKey('human-read'));
  assert.equal(created.status, 202, created.text);
  const pendingId = created.json.sessionId;

  const listUrl = `/api/v1/market/sessions?resourceId=${encodeURIComponent(RESOURCE_ID)}&tenantId=${TENANT}&limit=100`;
  const list = await http('GET', listUrl, { headers: adminHeaders() });
  assert.equal(list.status, 200, list.text);
  assert.ok(Array.isArray(list.json.items));
  assert.equal(list.json.nextCursor, null);
  assert.ok(
    list.json.items.some((item) => item.sessionId === pendingId && item.status === 'MANIFEST_READY'),
    '默认待装载列表必须包含刚创建的 MANIFEST_READY 会话',
  );
  for (const item of list.json.items) {
    assert.deepEqual(
      Object.keys(item).sort(),
      ['expiresAt', 'manifestRef', 'resourceId', 'sessionId', 'status', 'tenantId'],
      'UI-A 列表摘要必须只有六字段',
    );
    assert.equal(item.tenantId, TENANT);
    assert.equal(item.resourceId, RESOURCE_ID);
    assert.equal(item.manifestRef, `/api/v1/market/sessions/${encodeURIComponent(item.sessionId)}/manifest`);
    assert.ok(['MANIFEST_READY', 'LOADING', 'LOAD_FAILED'].includes(item.status), `默认待装载状态集，实际 ${item.status}`);
  }
  assert.equal(JSON.stringify(list.json).includes('assignmentId'), false);
  assert.equal(JSON.stringify(list.json).includes('skillLoad'), false);

  // 状态筛选必须显式带 status=READY。
  const ready = await http('GET', `${listUrl}&status=READY`, { headers: adminHeaders() });
  assert.equal(ready.status, 200, ready.text);
  assert.ok(ready.json.items.length >= 1, '前面 E2 用例已产生 READY 会话');
  assert.ok(ready.json.items.every((item) => item.status === 'READY'));

  // humanRead Manifest：200，形状不变，且 MANIFEST_READY 不被置为 LOADING。
  const manifest = await http('GET', `/api/v1/market/sessions/${encodeURIComponent(pendingId)}/manifest`, { headers: adminHeaders() });
  assert.equal(manifest.status, 200, manifest.text);
  assert.equal(manifest.json.session.sessionId, pendingId);
  assert.equal(manifest.json.session.status, 'MANIFEST_READY');
  assert.equal(manifest.json.session.tenantId, TENANT);
  assert.ok(manifest.json.manifest);
  assert.deepEqual(Object.keys(manifest.json).sort(), ['lease', 'manifest', 'serverTime', 'session']);
  const row = (await pool.query('SELECT status FROM market_session WHERE session_id=$1', [pendingId])).rows[0];
  assert.equal(row.status, 'MANIFEST_READY', 'humanRead 不得触发 markSessionLoading');
});

test('E2-HUMAN-READ 负向：未认证 401；普通成员无 policy 403；跨租户 403/404', async () => {
  const listUrl = `/api/v1/market/sessions?resourceId=${encodeURIComponent(RESOURCE_ID)}&tenantId=${TENANT}&limit=100`;

  // 未认证：本测试 app 未挂全局身份门，handler 返回 401 AUTHENTICATION_REQUIRED（生产全局门更早 401 unauthorized）。
  const unauth = await http('GET', listUrl, { headers: {} });
  assert.equal(unauth.status, 401, unauth.text);
  assert.equal(unauth.json.error.code, 'AUTHENTICATION_REQUIRED');

  // 同租户普通成员（operator）无 DB policy → PDP DENY，不因「是租户成员」隐式放行。
  const member = await http('GET', listUrl, {
    headers: { 'x-principal': 'u.member', 'x-tenants': TENANT, 'x-roles': 'operator', 'content-type': 'application/json' },
  });
  assert.equal(member.status, 403, member.text);
  assert.equal(member.json.error.code, 'AUTHZ_DENIED');
  assert.match(member.json.error.message, /NO_MATCHING_POLICY/);

  // 跨租户 admin（仅 tenant-b）：显式 tenant-a → 403 租户成员；不指定 tenantId → 资源门禁 SHR_TENANT_MISMATCH。
  const crossAdminHeaders = { 'x-principal': 'u.admin.b', 'x-tenants': 'tenant-b', 'x-roles': 'admin', 'content-type': 'application/json' };
  const crossExplicit = await http('GET', listUrl, { headers: crossAdminHeaders });
  assert.equal(crossExplicit.status, 403, crossExplicit.text);
  assert.equal(crossExplicit.json.error.code, 'AUTHZ_DENIED');
  const crossDefault = await http('GET', `/api/v1/market/sessions?resourceId=${encodeURIComponent(RESOURCE_ID)}&limit=100`, {
    headers: crossAdminHeaders,
  });
  assert.equal(crossDefault.status, 403, crossDefault.text);
  assert.equal(crossDefault.json.error.code, 'SHR_TENANT_MISMATCH');

  // 跨租户 Manifest：admin-b 读 tenant-a 会话 → 404 SESSION_NOT_FOUND（不泄露存在性）；未认证 → 401。
  const target = (await pool.query(
    `SELECT s.session_id FROM market_session s
       JOIN market_session_manifest m ON m.session_id = s.session_id
      WHERE s.tenant_id=$1 LIMIT 1`,
    [TENANT],
  )).rows[0]?.session_id;
  assert.ok(target, '需要至少一条有 Manifest 的 tenant-a 会话');
  const crossManifest = await http('GET', `/api/v1/market/sessions/${encodeURIComponent(target)}/manifest`, {
    headers: crossAdminHeaders,
  });
  assert.equal(crossManifest.status, 404, crossManifest.text);
  assert.equal(crossManifest.json.error.code, 'SESSION_NOT_FOUND');
  assert.equal(crossManifest.json.manifest, undefined);
  const unauthManifest = await http('GET', `/api/v1/market/sessions/${encodeURIComponent(target)}/manifest`, { headers: {} });
  assert.equal(unauthManifest.status, 401, unauthManifest.text);
  assert.equal(unauthManifest.json.error.code, 'AUTHENTICATION_REQUIRED');
});

test('E2-GATE: 资源暂停后 E-01 被资源门禁拒绝（SHR_RESOURCE_SUSPENDED）', async () => {
  const suspended = await http('POST', `/api/v1/market/dsh/resources/${RESOURCE_ID}/suspend`, {
    headers: adminHeaders(),
    body: { tenantId: TENANT, reason: 'E2 资源门禁验证', reasonClass: 'MAINTENANCE', expectedRevision: resourceRevision },
  });
  assert.equal(suspended.status, 200, suspended.text);

  const denied = await createSessionHttp({}, newKey('after-suspend'));
  assert.equal(denied.status, 403, denied.text);
  assert.equal(denied.json.error.code, 'SHR_RESOURCE_SUSPENDED');
});

test('E2-HUMAN-READ 资源门禁：资源暂停后 human admin 列表 → 403 SHR_RESOURCE_SUSPENDED（不再是 NODE_IDENTITY_REQUIRED）', async () => {
  const response = await http(
    'GET',
    `/api/v1/market/sessions?resourceId=${encodeURIComponent(RESOURCE_ID)}&tenantId=${TENANT}&limit=100`,
    { headers: adminHeaders() },
  );
  assert.equal(response.status, 403, response.text);
  assert.equal(response.json.error.code, 'SHR_RESOURCE_SUSPENDED');
  assert.equal(response.json.items, undefined);
});
