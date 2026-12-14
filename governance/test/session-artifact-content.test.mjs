// E3-7 P0 #3：ARTIFACT 条目内容下载路由。
//
// 真实性边界（与 deliv-session-e2.test.mjs 同口径）：
//   - 使用 embedded-postgres 真实实例，按 db/migrations.mjs 全量迁移；
//   - 会话经真实 E-01 创建，SessionManifest / SessionLease 由真实 Ed25519 测试密钥签发；
//   - ReleaseManifest / UsageGrant / DSHResource 写入真实表（测试签名/测试 CA 替身，不代表生产）；
//   - 节点身份用 HTTP 头 `x-node` 注入（生产为 mTLS peer certificate），resourceId 仍由会话记录解析，
//     头值只做一致性校验；请求通过真实 Fastify 路由 + app.inject 发出；
//   - 本路由按设计不做 blob 读写：返回字节由 asset_version.schema 复算。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { canonicalJson } from '../src/compiler.ts';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import {
  ARTIFACT_CONTENT_HEADERS,
  loadArtifactAssetVersion,
  registerSessionArtifactContent,
} from '../src/delivery/session-artifact-content.ts';
import { buildSkillBundle, skillContentPayloadFromSchema } from '../src/skill-studio.ts';
import { createDeliveryFixture } from './deliv-fixture.mjs';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const PRINCIPAL = 'zhangsan';
const NODE_ID = 'node-1';
const INSTANCE_ID = 'dsh-1';
const RESOURCE_ID = 'dshres.tenant-a.node-1.dsh-1';
const POSITION_ID = 'pos.quality.analyst';
const GRANT_ID = 'agr_deliv_001';
const RELEASE_ID = 'rel_001';
const ASSET_ID = 'skill.e37.content';
const AV_ID = 'av.e37.content.1';
const SKILL_REF = 'skill.quality.anomaly-analysis';
const SKILL_VERSION = '1.4.0';
const D = (char) => `sha256:${char.repeat(64)}`;

const fixture = createDeliveryFixture();
const skillSchema = {
  description: 'E3-7 内容下载夹具',
  whenToUse: '当需要在会话内装载 artifact 内容时',
  skillMarkdown: '# E3-7 SKILL\n\n按 Manifest 摘要复算并装载。\n',
  outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } } },
};
const bundle = buildSkillBundle(skillContentPayloadFromSchema(skillSchema));
const CONTENT_BYTES = Buffer.from(canonicalJson(skillContentPayloadFromSchema(skillSchema)), 'utf8');
const CONTENT_DIGEST = 'sha256:' + createHash('sha256').update(CONTENT_BYTES).digest('hex');

let epg;
let pool;
let app;
let dataDir;
let database;
let sessionId;
let skillEntry;
let toolEntry;

function freePort() {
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

async function startDb() {
  const port = await freePort();
  dataDir = `.pgdata-test-e37-content-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_e37_content_${randomUUID().slice(0, 8)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: DB_USER, password: DB_PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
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
  return { client, port };
}

function releaseManifestForContent() {
  const base = fixture.buildReleaseManifest();
  const entries = base.entries.map((entry) => (entry.type === 'SKILL'
    ? {
      ...entry,
      ref: SKILL_REF,
      assetVersionId: AV_ID,
      version: SKILL_VERSION,
      digest: CONTENT_DIGEST,
      metadata: {
        ...entry.metadata,
        contentDigest: CONTENT_DIGEST,
        entry: bundle.entry,
        filesDigest: bundle.filesDigest,
        mediaType: bundle.mediaType,
        size: bundle.size,
      },
    }
    : entry));
  return fixture.buildReleaseManifest({ entries });
}

const releaseManifest = releaseManifestForContent();

async function seed(client) {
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
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id,tenant_id,node_id,runtime_instance_id,display_name,fleet_tags,runtime,registration_status,
        tenant_binding,node_key_id,node_public_key,certificate_fingerprint,attestation_digest,attested_at,
        attestation_expires_at,attestation_version,attestation_state,compliance_claims,capacity,
        last_seen,last_heartbeat_at,owner_user_id)
     VALUES ($1,$2,$3,$4,'E3-7 内容下载资源','{plant-shanghai}'::text[],'{"type":"dsh","version":"0.2.2-rc.1"}'::jsonb,
        'REGISTERED',$2,'key.e37','test-node-public-key','fp-node-1',$5,now(),now() + interval '1 day',1,'VALID',
        '[]'::jsonb,'{"maxConcurrentRuns":4}'::jsonb,now(),now(),$6)`,
    [RESOURCE_ID, TENANT, NODE_ID, INSTANCE_ID, D('5'), PRINCIPAL],
  );

  // T4-ASSET ReleaseManifest 依赖链（只造 FK 前置；Manifest 本身是真实签名对象）。
  await client.query(
    `INSERT INTO role_definition (id,name,tenant_id) VALUES ('role.quality-analysis','质量异常分析',$1)`,
    [TENANT],
  );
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
     VALUES ($1,$2,$3,$4,$5,'rpkg_001',$6,$7,'art_001','dsh-compiler-0.3.0',$8,$9,'evr_001',$10,$11,$12,$13,$14,'ACTIVE','svc.e37')`,
    [
      releaseManifest.releaseManifestId, releaseManifest.schemaVersion, TENANT, RELEASE_ID,
      releaseManifest.roleId, D('7'), releaseManifest.releaseContentDigest,
      JSON.stringify(releaseManifest.runtimeRequirements ?? {}), JSON.stringify(releaseManifest.entries),
      D('9'), releaseManifest.contentDigest, JSON.stringify(releaseManifest),
      JSON.stringify(releaseManifest.signature), releaseManifest.signingKeyId,
    ],
  );

  // MKT：组织岗位投影 + ACTIVE UsageGrant（E-01 的真实上游）。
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
        'rpkg_001',$6,$7,$8,$9,$10,$11,NULL,1,'apv.e37',$12,$13,'E3-7 内容下载夹具 Grant','grant-fixture-e37',$14,3)`,
    [
      GRANT_ID, TENANT,
      JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POSITION_ID] }), D('1'), D('2'), D('7'), RELEASE_ID, D('8'),
      JSON.stringify({
        skills: [{ skillId: SKILL_REF, version: SKILL_VERSION, contentDigest: CONTENT_DIGEST }],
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

  // ARTIFACT 条目的内容源：不可变 AssetVersion（不建 blob；字节由 schema 复算）。
  await client.query(
    `INSERT INTO asset_definition (id,kind,name,tenant_id) VALUES ($1,'skill','E3-7 Content Skill',$2)`,
    [ASSET_ID, TENANT],
  );
  await client.query(
    `INSERT INTO asset_version (id,asset_id,version,content_digest,schema)
     VALUES ($1,$2,$3,$4,$5)`,
    [AV_ID, ASSET_ID, SKILL_VERSION, D('e'), JSON.stringify(skillSchema)],
  );
}

function userHeaders(extra = {}) {
  return {
    'x-principal': PRINCIPAL,
    'x-tenants': TENANT,
    'x-roles': 'admin',
    ...extra,
  };
}

function nodeHeaders(extra = {}) {
  return {
    'x-node': NODE_ID,
    'x-tenant': TENANT,
    'x-fingerprint': 'fp-node-1',
    ...extra,
  };
}

function e01Body() {
  return {
    tenantId: TENANT,
    orgPositionId: POSITION_ID,
    listingId: 'lst_deliv_001',
    grantId: GRANT_ID,
    purpose: 'E3-7 内容下载测试',
    resourceId: RESOURCE_ID,
    dataScopeRequests: ['QMS-READ'],
  };
}

async function createSession(idempotencyKey) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/market/sessions',
    headers: userHeaders({ 'idempotency-key': idempotencyKey }),
    payload: e01Body(),
  });
}

function contentUrl(entryRef, sid = sessionId) {
  return `/api/v1/market/sessions/${encodeURIComponent(sid)}/entries/${encodeURIComponent(entryRef)}/content`;
}

function errorCodeOf(response) {
  return response.json()?.error?.code ?? null;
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

  const { client, port } = await startDb();
  try {
    await seed(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database, max: 4 });

  // 与生产 index.ts:80-101 同口径：节点身份来自已验证证书；这里用 x-node 头做测试替身。
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const headers = req.headers;
    if (headers['x-node']) {
      req.auth = {
        nodeId: String(headers['x-node']),
        tenantId: String(headers['x-tenant'] ?? TENANT),
        fingerprint: String(headers['x-fingerprint'] ?? 'fp-node-1'),
      };
      return;
    }
    if (headers['x-principal']) {
      const tenants = String(headers['x-tenants'] ?? '').split(',').map((item) => item.trim()).filter(Boolean);
      req.auth = {
        userId: String(headers['x-principal']),
        roles: String(headers['x-roles'] ?? '').split(',').map((item) => item.trim()).filter(Boolean),
        tenantIds: tenants,
        defaultTenantId: tenants[0] ?? null,
      };
      return;
    }
    req.auth = {};
  });
  registerDeliverySessions(app, pool);
  registerSessionArtifactContent(app, pool);
  await app.ready();

  assert.equal(bundle.contentDigest, CONTENT_DIGEST, 'fixture bytes must hash to buildSkillBundle().contentDigest');

  const created = await createSession('e37-content-main');
  assert.equal(created.statusCode, 202, created.body);
  sessionId = created.json().sessionId;

  // 通过真实 E-02 取签名 SessionManifest；这一步同时把 SOURCE 会话推进到 LOADING。
  const manifestResponse = await app.inject({
    method: 'GET',
    url: `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/manifest`,
    headers: nodeHeaders(),
  });
  assert.equal(manifestResponse.statusCode, 200, manifestResponse.body);
  const manifest = manifestResponse.json().manifest;
  skillEntry = manifest.entries.find((entry) => entry.type === 'SKILL' && entry.delivery === 'ARTIFACT');
  toolEntry = manifest.entries.find((entry) => entry.type === 'TOOL');
  assert.ok(skillEntry, 'session manifest must contain an ARTIFACT SKILL entry');
  assert.ok(toolEntry, 'session manifest must contain a TOOL entry');
  assert.equal(skillEntry.digest, CONTENT_DIGEST);
  // 代码事实：SessionManifest 归一化会丢弃 assetVersionId；路由必须从 pinned ReleaseManifest 还原。
  const releaseSkillEntry = releaseManifest.entries.find((entry) => entry.type === 'SKILL');
  assert.equal(releaseSkillEntry?.assetVersionId, AV_ID);
  assert.equal(skillEntry.assetVersionId, undefined);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[e37-content] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

test('ARTIFACT 条目：200 + application/octet-stream + digest/version 头与 Manifest 一致', async () => {
  const response = await app.inject({
    method: 'GET',
    url: contentUrl(skillEntry.ref),
    headers: nodeHeaders({ accept: 'application/octet-stream' }),
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers[ARTIFACT_CONTENT_HEADERS.digest.toLowerCase()], CONTENT_DIGEST);
  assert.equal(response.headers[ARTIFACT_CONTENT_HEADERS.version.toLowerCase()], SKILL_VERSION);
  assert.equal(response.headers['content-type']?.split(';')[0], 'application/octet-stream');
  assert.equal(response.headers['cache-control'], 'no-store');

  const bytes = response.rawPayload;
  assert.deepEqual(bytes, CONTENT_BYTES);
  const recomputed = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  assert.equal(recomputed, skillEntry.digest, '节点按字节复算的 sha256 必须等于 Manifest entry.digest');
  // 与 Manifest 生成使用同一函数：buildSkillBundle(...).contentDigest。
  assert.equal(skillEntry.digest, bundle.contentDigest);

  // 客户端自报的 resourceId 与会话一致时放行（仍以会话记录为权威）。
  const withClaim = await app.inject({
    method: 'GET',
    url: contentUrl(skillEntry.ref),
    headers: nodeHeaders({ 'x-dsh-resource-id': RESOURCE_ID }),
  });
  assert.equal(withClaim.statusCode, 200, withClaim.body);

  // entryRef 兼容 assetVersionId：映射回会话 Manifest 条目后仍做同一套门禁。
  const byAssetVersion = await app.inject({
    method: 'GET',
    url: contentUrl(AV_ID),
    headers: nodeHeaders(),
  });
  assert.equal(byAssetVersion.statusCode, 200, byAssetVersion.body);
  assert.deepEqual(byAssetVersion.rawPayload, CONTENT_BYTES);
});

test('SessionManifest 丢弃 assetVersionId 时，从 pinned ReleaseManifest 还原 AssetVersion', async () => {
  // 代码事实：normalizeEntry 只保留 7 个字段；这里直接验证路由的解析辅助函数。
  const row = (await pool.query(
    'SELECT release_manifest_id FROM market_session WHERE session_id=$1',
    [sessionId],
  )).rows[0];
  assert.equal(row.release_manifest_id, releaseManifest.releaseManifestId);
  const assetVersion = await loadArtifactAssetVersion(pool, { releaseManifestId: row.release_manifest_id }, skillEntry);
  assert.equal(assetVersion?.id, AV_ID);
  assert.equal(assetVersion?.schema?.description, skillSchema.description);
});

test('下载不产生 blob/DB 副作用（skill_bundle 行数不变）', async () => {
  const beforeCount = (await pool.query('SELECT count(*)::int AS count FROM skill_bundle')).rows[0].count;
  const response = await app.inject({ method: 'GET', url: contentUrl(skillEntry.ref), headers: nodeHeaders() });
  assert.equal(response.statusCode, 200, response.body);
  const afterCount = (await pool.query('SELECT count(*)::int AS count FROM skill_bundle')).rows[0].count;
  assert.equal(afterCount, beforeCount);
});

test('非 ARTIFACT 条目 → 409 ENTRY_NOT_DELIVERABLE', async () => {
  const response = await app.inject({
    method: 'GET',
    url: contentUrl(toolEntry.ref),
    headers: nodeHeaders(),
  });
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'ENTRY_NOT_DELIVERABLE');
});

test('未知条目 → 404 ENTRY_NOT_FOUND', async () => {
  const response = await app.inject({
    method: 'GET',
    url: contentUrl('skill.does.not.exist'),
    headers: nodeHeaders(),
  });
  assert.equal(response.statusCode, 404, response.body);
  assert.equal(errorCodeOf(response), 'ENTRY_NOT_FOUND');
});

test('未知会话 → 404 SESSION_NOT_FOUND', async () => {
  const response = await app.inject({
    method: 'GET',
    url: contentUrl(skillEntry.ref, 'ses.does.not.exist'),
    headers: nodeHeaders(),
  });
  assert.equal(response.statusCode, 404, response.body);
  assert.equal(errorCodeOf(response), 'SESSION_NOT_FOUND');
});

test('已终止会话 → 409 SESSION_TERMINATED', async () => {
  const created = await createSession('e37-content-terminated');
  assert.equal(created.statusCode, 202, created.body);
  const terminatedId = created.json().sessionId;
  await pool.query("UPDATE market_session SET status='TERMINATED', updated_at=now() WHERE session_id=$1", [terminatedId]);
  const response = await app.inject({
    method: 'GET',
    url: contentUrl(skillEntry.ref, terminatedId),
    headers: nodeHeaders(),
  });
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'SESSION_TERMINATED');
});

test('非绑定资源 → 403 SES_RESOURCE_MISMATCH（自报 resourceId 不一致 / 其他节点身份）', async () => {
  const claimed = await app.inject({
    method: 'GET',
    url: contentUrl(skillEntry.ref),
    headers: nodeHeaders({ 'x-dsh-resource-id': 'dshres.tenant-a.node-9.dsh-9' }),
  });
  assert.equal(claimed.statusCode, 403, claimed.body);
  assert.equal(errorCodeOf(claimed), 'SES_RESOURCE_MISMATCH');

  const otherNode = await app.inject({
    method: 'GET',
    url: contentUrl(skillEntry.ref),
    headers: { 'x-node': 'node-2', 'x-tenant': TENANT, 'x-fingerprint': 'fp-node-2' },
  });
  assert.equal(otherNode.statusCode, 403, otherNode.body);
  assert.equal(errorCodeOf(otherNode), 'SES_RESOURCE_MISMATCH');
});

test('缺少节点身份（人类 SSO）→ 403 NODE_IDENTITY_REQUIRED', async () => {
  const response = await app.inject({
    method: 'GET',
    url: contentUrl(skillEntry.ref),
    headers: userHeaders(),
  });
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(errorCodeOf(response), 'NODE_IDENTITY_REQUIRED');
});

test('AssetVersion schema 不可解析 → 422 ENTRY_CONTENT_UNRESOLVED', async () => {
  await pool.query('UPDATE asset_version SET schema=NULL WHERE id=$1', [AV_ID]);
  try {
    const response = await app.inject({
      method: 'GET',
      url: contentUrl(skillEntry.ref),
      headers: nodeHeaders(),
    });
    assert.equal(response.statusCode, 422, response.body);
    assert.equal(errorCodeOf(response), 'ENTRY_CONTENT_UNRESOLVED');
  } finally {
    await pool.query('UPDATE asset_version SET schema=$2 WHERE id=$1', [AV_ID, JSON.stringify(skillSchema)]);
  }
  // 恢复后仍可下载，证明失败路径未破坏内容源。
  const restored = await app.inject({ method: 'GET', url: contentUrl(skillEntry.ref), headers: nodeHeaders() });
  assert.equal(restored.statusCode, 200, restored.body);
});
