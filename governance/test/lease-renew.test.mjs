// EAAGP-C2-LEASE / C2-3（task-14）：执行期 Lease 自动续租 + 宽限 + 终止。
//
// 真实性边界：
//   - embedded-postgres 真实实例 + governance/db/migrations.mjs 全量迁移（含 v50 的 market_lease 新列）；
//   - 真实 Fastify 路由（registerDeliverySessions）+ real Ed25519 重签；节点身份用 HTTP 头注入
//     （等价于生产 mTLS peer certificate 的测试替身）；
//   - market_session / market_lease / market_grant / flt_dsh_resource 为直接写入的测试夹具，
//     不代表生产签发或企业 CA；未验证真机 node-agent 进程。
//
// 覆盖：
//   AC-6  续租成功：expires_at 延长、last_renewed_at 推进、sequence+1、generation **不变**
//         （含反例断言：generation 不得 +1；签名 Lease 覆盖新字段）。
//   AC-6  幂等重放返回首响应（不重复递增）；同键异载荷 409。
//   AC-11 generation 不符 → 409 LEASE_GENERATION_STALE（先于状态/窗口判定）。
//   AC-7  可重试失败 → 写 renewal_grace_until（503 LEASE_RENEW_UNAVAILABLE）；
//         宽限结束 → Lease EXPIRED + generation+1 + 绑定任务 TERMINATED（错误码 LEASE_RENEW_FAILED）。
//   错误码边界：session/tenant/status/sequence/not-found 可区分。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from 'embedded-postgres';
import { Client, Pool } from 'pg';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import { verifySessionLease } from '../src/delivery/session-lease.ts';
import {
  LEASE_RENEW_FAILED,
  LEASE_RENEW_UNAVAILABLE,
  leaseRenewGraceSeconds,
} from '../src/delivery/lease-renewal.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_ID = 'node-c23';
const INSTANCE_ID = 'dsh-c23';
const NODE_B = 'node-c23b';
const INSTANCE_B = 'dsh-c23b';
const RESOURCE_ID = 'dshres.c23';
const RESOURCE_B = 'dshres.c23b';
const GRANT_ID = 'grant.c23';
const GRACE_SECONDS = 60;
const minute = 60_000;

const D = (char) => `sha256:${char.repeat(64)}`;

// 每个场景独立 session/lease（ACTIVE lease 每 session 唯一）。
const OK = { sessionId: 'ses.c23.ok', leaseId: 'lease.c23.ok' };
const IDEM = { sessionId: 'ses.c23.idem', leaseId: 'lease.c23.idem' };
const GEN = { sessionId: 'ses.c23.gen', leaseId: 'lease.c23.gen' };
const SEQ = { sessionId: 'ses.c23.seq', leaseId: 'lease.c23.seq' };
const EXPIRED = { sessionId: 'ses.c23.expired', leaseId: 'lease.c23.expired' };
const REVOKED = { sessionId: 'ses.c23.revoked', leaseId: 'lease.c23.revoked' };
const SIBLING = { sessionId: 'ses.c23.sibling', leaseId: 'lease.c23.sibling' };
const TENANT_B_SIDE = { sessionId: 'ses.c23.tenantb', leaseId: 'lease.c23.tenantb' };
const GRACE_END = { sessionId: 'ses.c23.grace-end', leaseId: 'lease.c23.grace-end' };
const FATAL_GRACE_END = { sessionId: 'ses.c23.fatal-grace-end', leaseId: 'lease.c23.fatal-grace-end' };

const keyPair = generateKeyPairSync('ed25519');
const leasePrivatePem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const leasePublicPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

let epg;
let pool;
let app;
let dataDir;
let database;
let port;
let runSeq = 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port: free } = server.address();
      server.close(() => resolve(free));
    });
  });
}

async function insertSessionAndLease(client, {
  sessionId,
  leaseId,
  tenantId = TENANT,
  resourceId = RESOURCE_ID,
  leaseStatus = 'ACTIVE',
  generation = 1,
  sequence = 1,
  ttlSeconds = 300,
  issuedAt = new Date(Date.now() - 4 * minute),
  expiresAt = new Date(Date.now() + minute),
  renewAfter = new Date(Date.now() - minute),
  renewalGraceUntil = null,
  lastRenewedAt = null,
  grantId = GRANT_ID,
}) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY','u.owner','pos.c23',NULL,$3,'rel.c23','rm.c23',$4,'{}'::jsonb,'{}'::jsonb,
        $5,$2,$6,'C2-3 fixture',$7,$8,'sm.c23',$9,$10,1)`,
    [sessionId, tenantId, grantId, D('4'), resourceId, D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,
        lease_generation,last_renewed_at,renewal_grace_until)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$15,$10,$11,'key.session-lease-test',
        '{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$12,$13,$14)`,
    [
      leaseId, tenantId, sessionId, D('7'), resourceId, sequence, `nonce.${sessionId}`, leaseStatus,
      ttlSeconds, expiresAt, renewAfter, generation, lastRenewedAt, renewalGraceUntil, issuedAt,
    ],
  );
}

async function insertResource(client, {
  resourceId,
  nodeId,
  instanceId,
  attestationExpiresAt = new Date(Date.now() + 60 * minute),
}) {
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id,tenant_id,node_id,runtime_instance_id,display_name,registration_status,tenant_binding,
        node_public_key,certificate_fingerprint,attestation_digest,attested_at,attestation_expires_at,
        attestation_version,attestation_state)
     VALUES ($1,$2,$3,$4,'C2-3 资源','REGISTERED',$2,'test-node-public-key',NULL,$5,now(),$6,1,'VALID')`,
    [resourceId, TENANT, nodeId, instanceId, D('a'), attestationExpiresAt],
  );
}

async function startDb() {
  port = await freePort();
  dataDir = `.pgdata-test-lease-renew-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c23_lease_renew_${randomUUID().slice(0, 8)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: DB_USER, password: DB_PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  return client;
}

async function seed(client) {
  await client.query(`INSERT INTO node (id,name,tenant_id,status) VALUES ($1,$1,$2,'registered')`, [NODE_ID, TENANT]);
  await client.query(`INSERT INTO node (id,name,tenant_id,status) VALUES ($1,$1,$2,'registered')`, [NODE_B, TENANT]);
  await client.query(`INSERT INTO runtime_instance (id,node_id,status,accept_new_tasks) VALUES ($1,$2,'ready',true)`, [INSTANCE_ID, NODE_ID]);
  await client.query(`INSERT INTO runtime_instance (id,node_id,status,accept_new_tasks) VALUES ($1,$2,'ready',true)`, [INSTANCE_B, NODE_B]);

  await insertResource(client, { resourceId: RESOURCE_ID, nodeId: NODE_ID, instanceId: INSTANCE_ID });
  // 可重试失败夹具：attestation 已过期 → 资源门禁 retryable=true（SHR_ATTESTATION_EXPIRED）。
  await insertResource(client, {
    resourceId: RESOURCE_B, nodeId: NODE_B, instanceId: INSTANCE_B,
    attestationExpiresAt: new Date(Date.now() - minute),
  });

  await client.query(
    `INSERT INTO market_grant
       (grant_id,tenant_id,status,subject_type,subject_json,subject_digest,listing_id,listing_status_at_grant,
        revision_no,revision_digest,role_package_id,package_digest,release_id,release_content_digest,
        allowed_capabilities,capability_digest,environment_constraints,expires_at,revocation_epoch,
        approval_id,approval_payload_hash,requested_by,purpose,idempotency_key,create_request_digest,revision)
     VALUES ($1,$2,'ACTIVE','ORG_POSITION',$3,$4,'lst.c23','PUBLISHED','1',$5,
        'rpkg.c23',$6,'rel.c23',$7,$8,$9,'{}'::jsonb,NULL,0,'apv.c23',$10,$11,'C2-3 fixture',$12,$13,1)`,
    [
      GRANT_ID, TENANT,
      JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: ['pos.c23'] }), D('1'), D('2'), D('3'), D('4'),
      JSON.stringify({ skills: [], tools: [], contexts: [], dataScopes: [] }), D('5'), D('7'),
      JSON.stringify({ userId: 'u.owner', orgPositionIds: ['pos.c23'] }), `grant-fixture.${GRANT_ID}`, D('6'),
    ],
  );

  await insertSessionAndLease(client, { ...OK });
  await insertSessionAndLease(client, { ...IDEM });
  await insertSessionAndLease(client, { ...GEN, generation: 5 });
  await insertSessionAndLease(client, { ...SEQ, sequence: 4 });
  await insertSessionAndLease(client, { ...EXPIRED, leaseStatus: 'EXPIRED', generation: 2, expiresAt: new Date(Date.now() - minute) });
  await insertSessionAndLease(client, { ...REVOKED, leaseStatus: 'REVOKED' });
  await insertSessionAndLease(client, { ...SIBLING });
  await insertSessionAndLease(client, { ...TENANT_B_SIDE, tenantId: TENANT_B });
  await insertSessionAndLease(client, { ...GRACE_END });
  await insertSessionAndLease(client, {
    ...FATAL_GRACE_END, resourceId: RESOURCE_B,
  });
}

function makeApp(instancePool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const nodeId = req.headers['x-node'];
    if (nodeId) {
      const tenant = String(req.headers['x-tenant'] ?? TENANT);
      req.auth = { nodeId: String(nodeId), tenantId: tenant };
      return;
    }
    req.auth = {};
  });
  registerDeliverySessions(instance, instancePool);
  return instance;
}

const nodeHeaders = (nodeId = NODE_ID, tenant = TENANT) => ({
  'x-node': nodeId, 'x-tenant': tenant, 'content-type': 'application/json',
});

function renew(sessionId, payload, { nodeId = NODE_ID, key = `idem.${randomUUID()}`, tenant = TENANT, omitNode = false } = {}) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/lease/renew`,
    headers: omitNode
      ? { 'content-type': 'application/json', 'idempotency-key': key }
      : { ...nodeHeaders(nodeId, tenant), 'idempotency-key': key },
    payload,
  });
}

function errorCodeOf(response) {
  return response.json()?.error?.code ?? null;
}

function errorDetailsOf(response) {
  return response.json()?.error?.details ?? null;
}

async function leaseRow(leaseId) {
  return (await pool.query('SELECT * FROM market_lease WHERE lease_id=$1', [leaseId])).rows[0];
}

async function auditEvents(resource) {
  const rows = (await pool.query(
    "SELECT data_scope,allowed FROM authz_log WHERE resource=$1 AND action='mkt.session.heartbeat' ORDER BY id",
    [resource],
  )).rows;
  return rows.map((row) => ({
    ...row,
    data_scope: typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope,
  }));
}

async function statusOf(id) {
  return (await pool.query('SELECT status,termination FROM task_run WHERE id=$1', [id])).rows[0] ?? null;
}

async function insertRunningTask(client, { taskRunId, sessionId, leaseId, generation = 1 }) {
  await client.query(
    "INSERT INTO task_run (id,runtime_instance_id,status,session_id) VALUES ($1,$2,'RUNNING',$3)",
    [taskRunId, INSTANCE_ID, sessionId],
  );
  await client.query(
    `INSERT INTO task_run_lease_binding
       (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status)
     VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE')`,
    [`trlb.${taskRunId}`, taskRunId, leaseId, TENANT, sessionId, generation],
  );
}

before(async () => {
  process.env.LEASE_RENEW_GRACE_SECONDS = String(GRACE_SECONDS);
  process.env.DELIV_SESSION_LEASE_PRIVATE_KEY = leasePrivatePem;
  delete process.env.AUTH_DISABLED;

  const client = await startDb();
  try {
    await seed(client);
    // grace-end 场景：RUNNING 任务 + ACTIVE binding（锁序/终止链）。
    await insertRunningTask(client, { taskRunId: `run.c23.grace.${process.pid}`, sessionId: GRACE_END.sessionId, leaseId: GRACE_END.leaseId, generation: 1 });
    await insertRunningTask(client, { taskRunId: `run.c23.fatal.${process.pid}`, sessionId: FATAL_GRACE_END.sessionId, leaseId: FATAL_GRACE_END.leaseId, generation: 1 });
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database, max: 8 });
  app = makeApp(pool);
  await app.ready();
});

after(async () => {
  delete process.env.LEASE_RENEW_GRACE_SECONDS;
  delete process.env.DELIV_SESSION_LEASE_PRIVATE_KEY;
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[c2-3-lease-renew] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

test('AC-6：续租成功 → expires_at 延长、last_renewed_at 推进、sequence+1、generation 不变', async (t) => {
  const before = await leaseRow(OK.leaseId);
  const startedAt = Date.now();
  const response = await renew(OK.sessionId, {
    leaseId: OK.leaseId,
    presentedSequence: Number(before.sequence),
    leaseGeneration: Number(before.lease_generation),
    ttlSeconds: 300,
  }, { key: 'idem.ac6.success' });

  t.diagnostic(`AC-6 response ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json();
  const after = await leaseRow(OK.leaseId);

  // 响应与持久化列一致。
  assert.equal(body.sequence, Number(before.sequence) + 1);
  assert.equal(body.leaseGeneration, Number(before.lease_generation));
  assert.equal(after.sequence, Number(before.sequence) + 1);
  assert.equal(after.last_renewed_at !== null, true);
  assert.ok(Date.parse(after.last_renewed_at.toISOString()) >= startedAt - 2_000);
  assert.ok(new Date(after.expires_at).getTime() > new Date(before.expires_at).getTime());
  assert.ok(Date.parse(body.leaseExpiresAt) > Date.parse(before.expires_at.toISOString()));
  assert.equal(body.renewalGraceUntil, null);
  assert.equal(after.renewal_grace_until, null);

  // generation 硬规则（反例）：普通续租必须**不递增**——若实现为 +1 本断言必须失败。
  assert.equal(Number(after.lease_generation), Number(before.lease_generation));
  assert.notEqual(Number(after.lease_generation), Number(before.lease_generation) + 1);

  // 签名 Lease 必须覆盖新字段（契约 §2.3：禁止只改列不改签名体）。
  const signed = after.lease;
  assert.equal(Number(signed.leaseGeneration), Number(before.lease_generation));
  assert.equal(signed.lastRenewedAt, after.last_renewed_at.toISOString());
  assert.equal(signed.renewalGraceUntil, null);
  assert.equal(signed.sequence, Number(before.sequence) + 1);
  assert.equal(verifySessionLease(signed, {
    trustedKeys: [{ keyId: signed.signature?.keyId, publicKey: leasePublicPem }],
    now: new Date(),
    requireActive: true,
  }).ok, true);

  // 审计：复用 mkt.session.heartbeat，但 operation='lease.renew' 与心跳区分。
  const events = await auditEvents(`market_lease:${OK.leaseId}`);
  const renewed = events.find((row) => row.data_scope?.event === 'LEASE_RENEWED');
  assert.ok(renewed, 'LEASE_RENEWED audit must be written');
  assert.equal(renewed.data_scope.operation, 'lease.renew');
  assert.equal(renewed.data_scope.leaseGeneration, Number(before.lease_generation));
});

test('AC-6：同 Idempotency-Key 同载荷重放返回首次响应，不重复递增 sequence', async (t) => {
  const before = await leaseRow(IDEM.leaseId);
  const payload = {
    leaseId: IDEM.leaseId,
    presentedSequence: Number(before.sequence),
    leaseGeneration: Number(before.lease_generation),
  };
  const first = await renew(IDEM.sessionId, payload, { key: 'idem.replay.c23' });
  assert.equal(first.statusCode, 200, first.body);
  const firstBody = first.json();
  const afterFirst = await leaseRow(IDEM.leaseId);
  assert.equal(afterFirst.sequence, Number(before.sequence) + 1);

  const replay = await renew(IDEM.sessionId, payload, { key: 'idem.replay.c23' });
  t.diagnostic(`idempotent replay ${replay.statusCode} ${replay.body}; first.sequence=${firstBody.sequence}`);
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.deepEqual(replay.json(), firstBody, 'replay must return the first response verbatim');
  const afterReplay = await leaseRow(IDEM.leaseId);
  assert.equal(afterReplay.sequence, Number(before.sequence) + 1, 'replay must not increment sequence again');

  const conflict = await renew(IDEM.sessionId, {
    ...payload,
    presentedSequence: Number(afterFirst.sequence),
  }, { key: 'idem.replay.c23' });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(errorCodeOf(conflict), 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
});

test('AC-11：generation 不符 → 409 LEASE_GENERATION_STALE，且不先报状态/窗口错误', async (t) => {
  const before = await leaseRow(GEN.leaseId);
  const response = await renew(GEN.sessionId, {
    leaseId: GEN.leaseId,
    presentedSequence: Number(before.sequence),
    leaseGeneration: Number(before.lease_generation) - 1,
  }, { key: 'idem.generation.stale' });
  t.diagnostic(`generation stale ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_GENERATION_STALE');
  assert.deepEqual(errorDetailsOf(response), {
    leaseId: GEN.leaseId,
    presentedGeneration: Number(before.lease_generation) - 1,
    currentGeneration: Number(before.lease_generation),
  });
  const after = await leaseRow(GEN.leaseId);
  assert.equal(after.sequence, before.sequence, 'stale generation must not increment sequence');
  assert.equal(Number(after.lease_generation), Number(before.lease_generation));
  const events = await auditEvents(`market_lease:${GEN.leaseId}`);
  assert.ok(events.some((row) => row.data_scope?.event === 'LEASE_GENERATION_STALE' && row.allowed === false));
});

test('旧 sequence（非幂等重放）→ 409 LEASE_STALE_SEQUENCE', async () => {
  const before = await leaseRow(SEQ.leaseId);
  const response = await renew(SEQ.sessionId, {
    leaseId: SEQ.leaseId,
    presentedSequence: Number(before.sequence) - 1,
    leaseGeneration: Number(before.lease_generation),
  }, { key: 'idem.sequence.stale' });
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_STALE_SEQUENCE');
});

test('lease 存在但已 EXPIRED → 409 LEASE_EXPIRED；REVOKED → 409 LEASE_NOT_ACTIVE', async () => {
  const expired = await renew(EXPIRED.sessionId, {
    leaseId: EXPIRED.leaseId, presentedSequence: 1, leaseGeneration: 2,
  });
  assert.equal(expired.statusCode, 409, expired.body);
  assert.equal(errorCodeOf(expired), 'LEASE_EXPIRED');

  const revoked = await renew(REVOKED.sessionId, {
    leaseId: REVOKED.leaseId, presentedSequence: 1, leaseGeneration: 1,
  });
  assert.equal(revoked.statusCode, 409, revoked.body);
  assert.equal(errorCodeOf(revoked), 'LEASE_NOT_ACTIVE');
});

test('跨 session → 409 LEASE_SESSION_MISMATCH；跨租户 → 403 LEASE_TENANT_MISMATCH；不存在 → 404', async () => {
  const mismatch = await renew(SEQ.sessionId, {
    leaseId: SIBLING.leaseId, presentedSequence: 1, leaseGeneration: 1,
  });
  assert.equal(mismatch.statusCode, 409, mismatch.body);
  assert.equal(errorCodeOf(mismatch), 'LEASE_SESSION_MISMATCH');

  const tenantMismatch = await renew(TENANT_B_SIDE.sessionId, {
    leaseId: TENANT_B_SIDE.leaseId, presentedSequence: 1, leaseGeneration: 1,
  }, { tenant: TENANT });
  assert.equal(tenantMismatch.statusCode, 403, tenantMismatch.body);
  assert.equal(errorCodeOf(tenantMismatch), 'LEASE_TENANT_MISMATCH');

  const notFound = await renew(SEQ.sessionId, {
    leaseId: 'lease.c23.missing', presentedSequence: 1, leaseGeneration: 1,
  });
  assert.equal(notFound.statusCode, 404, notFound.body);
  assert.equal(errorCodeOf(notFound), 'LEASE_NOT_FOUND');

  const noIdentity = await renew(SEQ.sessionId, {
    leaseId: SEQ.leaseId, presentedSequence: 4, leaseGeneration: 1,
  }, { omitNode: true });
  assert.equal(noIdentity.statusCode, 403, noIdentity.body);
  assert.equal(errorCodeOf(noIdentity), 'NODE_IDENTITY_REQUIRED');
});

test('AC-7：可重试续租失败 → 写 renewal_grace_until（503 LEASE_RENEW_UNAVAILABLE）', async (t) => {
  const before = await leaseRow(FATAL_GRACE_END.leaseId);
  const startedAt = Date.now();
  const response = await renew(FATAL_GRACE_END.sessionId, {
    leaseId: FATAL_GRACE_END.leaseId,
    presentedSequence: Number(before.sequence),
    leaseGeneration: Number(before.lease_generation),
  }, { key: 'idem.grace.enter', nodeId: NODE_B, tenant: TENANT });
  t.diagnostic(`grace enter ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 503, response.body);
  assert.equal(errorCodeOf(response), LEASE_RENEW_UNAVAILABLE);
  assert.equal(errorDetailsOf(response)?.retryable, true);
  assert.equal(errorDetailsOf(response)?.cause, 'SHR_ATTESTATION_EXPIRED');

  const after = await leaseRow(FATAL_GRACE_END.leaseId);
  assert.ok(after.renewal_grace_until, 'renewal_grace_until must be written');
  const graceMs = new Date(after.renewal_grace_until).getTime();
  assert.ok(graceMs >= startedAt + (GRACE_SECONDS - 5) * 1000 && graceMs <= startedAt + (GRACE_SECONDS + 5) * 1000,
    `grace window must be ~${GRACE_SECONDS}s, got ${new Date(graceMs).toISOString()}`);
  assert.equal(after.status, 'ACTIVE', 'a retryable failure must not expire the lease immediately');
  assert.equal(Number(after.lease_generation), Number(before.lease_generation), 'grace must not change generation');
  assert.equal(after.sequence, before.sequence, 'grace must not change sequence');
  assert.equal(after.lease.renewalGraceUntil, after.renewal_grace_until.toISOString());
  assert.equal(leaseRenewGraceSeconds({ LEASE_RENEW_GRACE_SECONDS: String(GRACE_SECONDS) }), GRACE_SECONDS);

  const events = await auditEvents(`market_lease:${FATAL_GRACE_END.leaseId}`);
  assert.ok(events.some((row) => row.data_scope?.event === 'LEASE_RENEW_FAILED' && row.data_scope?.operation === 'lease.renew'));
  assert.ok(events.some((row) => row.data_scope?.event === 'LEASE_GRACE_ENTERED'));

  // 宽限结束仍失败：下一次续租尝试触发处置 → Lease EXPIRED、generation+1、任务终止、错误码可区分。
  await pool.query("UPDATE market_lease SET renewal_grace_until=now() - interval '1 second' WHERE lease_id=$1", [FATAL_GRACE_END.leaseId]);
  const taskBefore = await statusOf(`run.c23.fatal.${process.pid}`);
  assert.equal(taskBefore.status, 'RUNNING');
  const failed = await renew(FATAL_GRACE_END.sessionId, {
    leaseId: FATAL_GRACE_END.leaseId,
    presentedSequence: Number(before.sequence),
    leaseGeneration: Number(before.lease_generation),
  }, { key: 'idem.grace.end', nodeId: NODE_B, tenant: TENANT });
  t.diagnostic(`grace end ${failed.statusCode} ${failed.body}`);
  assert.equal(failed.statusCode, 409, failed.body);
  assert.equal(errorCodeOf(failed), LEASE_RENEW_FAILED);
  assert.notEqual(errorCodeOf(failed), 'LEASE_EXPIRED', 'grace exhaustion must be distinguishable from plain expiry');

  const expired = await leaseRow(FATAL_GRACE_END.leaseId);
  assert.equal(expired.status, 'EXPIRED');
  assert.equal(Number(expired.lease_generation), Number(before.lease_generation) + 1);
  const taskAfter = await statusOf(`run.c23.fatal.${process.pid}`);
  assert.equal(taskAfter.status, 'TERMINATED', 'grace exhaustion must terminate the bound TaskRun');
  assert.equal(taskAfter.termination?.error?.code, LEASE_RENEW_FAILED);
  assert.deepEqual(taskAfter.termination?.chain, ['RUNNING', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
  const binding = (await pool.query('SELECT status,release_reason FROM task_run_lease_binding WHERE task_run_id=$1', [`run.c23.fatal.${process.pid}`])).rows[0];
  assert.equal(binding.status, 'REVOKED');
  assert.equal(binding.release_reason, LEASE_RENEW_FAILED);
});

test('AC-7：无绑定任务的宽限结束 → Lease EXPIRED + generation+1（幂等，不误判成功）', async () => {
  await pool.query("UPDATE market_lease SET renewal_grace_until=now() - interval '1 second' WHERE lease_id=$1", [GRACE_END.leaseId]);
  // 先解除该 lease 的 ACTIVE binding，构造“无绑定任务”的宽限结束路径。
  await pool.query("UPDATE task_run_lease_binding SET status='RELEASED',released_at=now(),release_reason='TASK_FAILED' WHERE lease_id=$1 AND status='ACTIVE'", [GRACE_END.leaseId]);
  const before = await leaseRow(GRACE_END.leaseId);
  const response = await renew(GRACE_END.sessionId, {
    leaseId: GRACE_END.leaseId,
    presentedSequence: Number(before.sequence),
    leaseGeneration: Number(before.lease_generation),
  }, { key: 'idem.grace.nobinding' });
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), LEASE_RENEW_FAILED);
  const after = await leaseRow(GRACE_END.leaseId);
  assert.equal(after.status, 'EXPIRED');
  assert.equal(Number(after.lease_generation), Number(before.lease_generation) + 1);

  // 幂等重入：再次运行不重复 +1。
  const again = await renew(GRACE_END.sessionId, {
    leaseId: GRACE_END.leaseId,
    presentedSequence: Number(before.sequence),
    leaseGeneration: Number(after.lease_generation),
  }, { key: 'idem.grace.nobinding2' });
  assert.equal(again.statusCode, 409, again.body);
  assert.equal(errorCodeOf(again), 'LEASE_EXPIRED');
  const afterSecond = await leaseRow(GRACE_END.leaseId);
  assert.equal(Number(afterSecond.lease_generation), Number(after.lease_generation));
});

test('审计口径：续租事件不得与既有 heartbeat 混为一谈（operation=lease.renew）', async () => {
  const rows = await pool.query(
    `SELECT data_scope FROM authz_log
      WHERE action='mkt.session.heartbeat' AND resource LIKE 'market_lease:lease.c23.%'`,
  );
  assert.ok(rows.rows.length > 0);
  for (const row of rows.rows) {
    const scope = typeof row.data_scope === 'string' ? JSON.parse(row.data_scope) : row.data_scope;
    assert.equal(scope?.operation, 'lease.renew');
    assert.ok(['LEASE_RENEWED', 'LEASE_GRACE_ENTERED', 'LEASE_RENEW_FAILED', 'LEASE_EXPIRED', 'LEASE_GRACE_CLEARED', 'LEASE_GENERATION_STALE'].includes(scope?.event));
  }
});
