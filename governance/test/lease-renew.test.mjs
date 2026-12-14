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
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import { verifySessionLease } from '../src/delivery/session-lease.ts';
import { registerV1 } from '../src/v1.ts';
import {
  beginLeaseRenewalIdempotency,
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
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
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

// ==================== EAAGP-C2-LEASE / C2-11（QA N-1/N-2）回归 ====================
//
// N-1（阻塞缺陷）：`v1.ts` 的 legacy 全局幂等钩子（`request_idempotency`，key 全局非租户隔离）
// 曾抢先截获续租端点，导致「首响应 2xx 后同键异载荷」被 200 回放、跨会话同键返回他会话租约、
// 会话创建 Key 回放 202 会话 body。以下用例在**同时注册 registerV1（旧钩子）+ registerDeliverySessions**
// 的真实组合应用上执行（既有用例的 app 只注册 delivery，无法复现该缺陷）。
//
// N-2：续租必须保留原始 issuedAt（不可变），只推进 lastRenewedAt/expiresAt/renewAfter/sequence。

const D1 = {
  payload: { sessionId: 'ses.c23.d1.payload', leaseId: 'lease.c23.d1.payload' },
  sessionKey: { sessionId: 'ses.c23.d1.session-key', leaseId: 'lease.c23.d1.session-key' },
  crossA: { sessionId: 'ses.c23.d1.cross-a', leaseId: 'lease.c23.d1.cross-a' },
  crossB: { sessionId: 'ses.c23.d1.cross-b', leaseId: 'lease.c23.d1.cross-b' },
  issuedAt: { sessionId: 'ses.c23.d1.issued-at', leaseId: 'lease.c23.d1.issued-at' },
};

/** 组合应用：先装 v1.ts 旧全局钩子，再装 delivery 续租路由（与 index.ts 注册顺序一致）。 */
function makeLegacyV1App(instancePool) {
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
  registerV1(instance, instancePool);
  registerDeliverySessions(instance, instancePool);
  return instance;
}

const renewUrl = (sessionId) => `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/lease/renew`;

function renewOn(instance, sessionId, payload, { nodeId = NODE_ID, key, tenant = TENANT } = {}) {
  return instance.inject({
    method: 'POST',
    url: renewUrl(sessionId),
    headers: { ...nodeHeaders(nodeId, tenant), 'idempotency-key': key },
    payload,
  });
}

async function seedLeaseFixture(fixture, options = {}) {
  const client = await pool.connect();
  try {
    await insertSessionAndLease(client, { ...fixture, ...options });
  } finally {
    client.release();
  }
}

const legacyRows = async (key) => (await pool.query('SELECT * FROM request_idempotency WHERE key=$1', [key])).rows;

test('C2-11 D1：首响应 2xx 后同键异载荷 → 409（legacy 钩子不得回放 200）', async (t) => {
  await seedLeaseFixture(D1.payload);
  const instance = makeLegacyV1App(pool);
  await instance.ready();
  try {
    const key = 'idem.c23.d1.reused-after-2xx';
    const firstPayload = { leaseId: D1.payload.leaseId, presentedSequence: 1, leaseGeneration: 1, ttlSeconds: 300 };
    const first = await renewOn(instance, D1.payload.sessionId, firstPayload, { key });
    t.diagnostic(`D1 first ${first.statusCode} ${first.body}`);
    assert.equal(first.statusCode, 200, first.body);
    const firstBody = first.json();
    assert.equal(firstBody.sequence, 2);

    // 关键回归（QA Q9）：首响应是 2xx，同键异载荷必须由路由级会话作用域幂等判 409，
    // 而不是被 legacy 全局钩子 200 回放首次响应。
    const conflictPayload = { ...firstPayload, presentedSequence: 2 };
    const conflict = await renewOn(instance, D1.payload.sessionId, conflictPayload, { key });
    t.diagnostic(`D1 conflict ${conflict.statusCode} ${conflict.body}`);
    assert.equal(conflict.statusCode, 409, conflict.body);
    assert.equal(errorCodeOf(conflict), 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
    assert.equal(conflict.json().leaseId, undefined, 'a 409 conflict body must not carry a replayed lease');

    // 旧全局键空间不得再记录续租 Key（否则同键重放/跨会话会被旧钩子再次污染）。
    assert.equal((await legacyRows(key)).length, 0, 'legacy request_idempotency must not store renewal keys');

    // 同键同载荷仍须重放首响应，且带路由级幂等头（证明续租回归 canonical 幂等）。
    const replay = await renewOn(instance, D1.payload.sessionId, firstPayload, { key });
    t.diagnostic(`D1 replay ${replay.statusCode} ${replay.body}`);
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.headers['idempotent-replay'], 'true');
    assert.deepEqual(replay.json(), firstBody);
    const after = await leaseRow(D1.payload.leaseId);
    assert.equal(after.sequence, 2, 'replay/conflict must not renew again');
  } finally {
    await instance.close();
  }
});

test('C2-11 D1：用「会话创建」的 Idempotency-Key 调续租 → 409，不得回放会话 body', async () => {
  await seedLeaseFixture(D1.sessionKey);
  // 生产缺陷现场：会话创建经旧钩子在其全局表写入 202 + 会话创建 body（QA Q10）。
  const key = 'idem.c23.d1.session-create';
  const sessionCreateBody = {
    sessionId: 'ses.c23.d1.session-created',
    taskId: null,
    status: 'MANIFEST_READY',
    lease: null,
  };
  await pool.query('INSERT INTO request_idempotency (key, response) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [
    key, { status: 202, body: sessionCreateBody },
  ]);
  const instance = makeLegacyV1App(pool);
  await instance.ready();
  try {
    const response = await renewOn(instance, D1.sessionKey.sessionId, {
      leaseId: D1.sessionKey.leaseId, presentedSequence: 1, leaseGeneration: 1,
    }, { key });
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(errorCodeOf(response), 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
    assert.notEqual(response.statusCode, 202, 'must not replay the session-creation response');
    assert.notEqual(response.json().sessionId, sessionCreateBody.sessionId);
    // 未执行续租：不得产生任何副作用。
    const after = await leaseRow(D1.sessionKey.leaseId);
    assert.equal(after.sequence, 1);
  } finally {
    await instance.close();
  }
});

test('C2-11 D1：用会话 A 的续租 Key 对会话 B 的 lease 续租 → 409，不得 200 返回 A 的租约', async (t) => {
  await seedLeaseFixture(D1.crossA);
  await seedLeaseFixture(D1.crossB);
  const instance = makeLegacyV1App(pool);
  await instance.ready();
  try {
    const key = 'idem.c23.d1.cross-session';
    const first = await renewOn(instance, D1.crossA.sessionId, {
      leaseId: D1.crossA.leaseId, presentedSequence: 1, leaseGeneration: 1,
    }, { key });
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(first.json().leaseId, D1.crossA.leaseId);

    // QA Q11：同 Key 跨会话 → 必须 409，不得 200 回放 A 的租约（旧钩子缺陷）。
    const crossed = await renewOn(instance, D1.crossB.sessionId, {
      leaseId: D1.crossB.leaseId, presentedSequence: 1, leaseGeneration: 1,
    }, { key });
    t.diagnostic(`D1 cross ${crossed.statusCode} ${crossed.body}`);
    assert.equal(crossed.statusCode, 409, crossed.body);
    assert.equal(errorCodeOf(crossed), 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
    assert.notEqual(crossed.json().leaseId, D1.crossA.leaseId);

    // 拒绝必须发生在副作用之前：A 保持首次续租结果，B 的 sequence 不得推进。
    const aAfter = await leaseRow(D1.crossA.leaseId);
    const bAfter = await leaseRow(D1.crossB.leaseId);
    assert.equal(aAfter.sequence, 2);
    assert.equal(bAfter.sequence, 1, 'cross-session key reuse must not renew session B');
    assert.notEqual(aAfter.lease_id, bAfter.lease_id);
  } finally {
    await instance.close();
  }
});

test('C2-11 D2：续租保留 issuedAt（不可变），推进 lastRenewedAt/sequence，generation 不变', async (t) => {
  await seedLeaseFixture(D1.issuedAt);
  const before = await leaseRow(D1.issuedAt.leaseId);
  const startedAt = Date.now();
  const response = await renew(D1.issuedAt.sessionId, {
    leaseId: D1.issuedAt.leaseId,
    presentedSequence: Number(before.sequence),
    leaseGeneration: Number(before.lease_generation),
    ttlSeconds: 300,
  }, { key: 'idem.c23.d1.issued-at' });
  t.diagnostic(`D2 ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json();
  const after = await leaseRow(D1.issuedAt.leaseId);
  const issuedBefore = before.issued_at.toISOString();

  // issuedAt 是首次签发时刻：续租不得覆写（QA N-2）；列与签名体必须一致。
  assert.equal(after.issued_at.toISOString(), issuedBefore, 'issued_at must be immutable across renewal');
  assert.equal(body.issuedAt, issuedBefore);
  assert.equal(after.lease.issuedAt, issuedBefore);
  // 续租时刻改由 lastRenewedAt 表达。
  assert.ok(after.last_renewed_at, 'last_renewed_at must advance');
  assert.ok(after.last_renewed_at.getTime() >= startedAt - 2_000);
  assert.equal(body.lastRenewedAt, after.last_renewed_at.toISOString());
  assert.equal(after.lease.lastRenewedAt, after.last_renewed_at.toISOString());
  assert.notEqual(body.issuedAt, body.lastRenewedAt);
  // 其余推进项与 generation 规则保持。
  assert.equal(after.sequence, Number(before.sequence) + 1);
  assert.equal(body.sequence, Number(before.sequence) + 1);
  assert.equal(Number(after.lease_generation), Number(before.lease_generation));
  assert.equal(after.lease.leaseGeneration, Number(before.lease_generation));
  assert.ok(after.expires_at.getTime() > before.expires_at.getTime());
  assert.ok(Date.parse(after.renew_after) > before.renew_after.getTime());
  assert.equal(verifySessionLease(after.lease, {
    trustedKeys: [{ keyId: after.lease.signature?.keyId, publicKey: leasePublicPem }],
    now: new Date(),
    requireActive: true,
  }).ok, true);
});

// ==================== EAAGP-PHASE1-CLOSURE / task-33（C2-13 / QA O-3） ====================
//
// 缺陷：v1.ts preHandler 的跨会话 guard 是「先读后判」。两个会话用同一 Idempotency-Key
// 并发续租时，两个请求都可能读到“无记录”，随后各自写入含自己 sessionId 的 canonical 作用域
// （六段唯一键互不冲突）→ 两边都成功，违反「同一 key 全局唯一」。
//
// 修复：delivery/lease-renewal.ts 的 beginLeaseRenewalIdempotency 在键级
// `pg_advisory_xact_lock` 内完成「跨会话判定 + canonical 首记录写入」。
// 以下两条证据：
//   1) 准入层：两个作用域（不同 session、同 key）并发 → 恰好一个 NEW、一个 REUSED（确定性，
//      不依赖 HTTP 调度；去掉锁/判定即会双双 NEW）。
//   2) HTTP 层：真实 embedded-postgres + 组合应用（registerV1 guard + delivery 路由）上两请求
//      同时发起 → 恰好一个 200，另一个 409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD，
//      且失败会话的 lease 未被续租、无跨会话响应回放。
const C13 = {
  a: { sessionId: 'ses.c23.c13.a', leaseId: 'lease.c23.c13.a' },
  b: { sessionId: 'ses.c23.c13.b', leaseId: 'lease.c23.c13.b' },
};

const admissionScope = (sessionId, key) => ({
  tenantId: TENANT,
  actorKind: 'node',
  actorId: NODE_ID,
  method: 'POST',
  routeTemplate: `/api/v1/market/sessions/${sessionId}/lease/renew`,
  idempotencyKey: key,
  requestHash: `sha256:${sessionId}`,
});

test('C2-13：同一 Key 跨会话并发准入 → 恰好一个 NEW、另一个 REUSED（键级锁内判定+写入）', async (t) => {
  const key = 'idem.c23.c13.admission';
  const results = await Promise.all([
    beginLeaseRenewalIdempotency(pool, admissionScope(C13.a.sessionId, key)),
    beginLeaseRenewalIdempotency(pool, admissionScope(C13.b.sessionId, key)),
  ]);
  const outcomes = results.map((result) => result.outcome).sort();
  t.diagnostic(`C2-13 admission outcomes=${outcomes.join(',')}`);
  assert.deepEqual(outcomes, ['NEW', 'REUSED'], 'exactly one admission may create the key');

  // 失败方不写 canonical 记录：该 Key 全局只有一条续租作用域记录。
  const rows = (await pool.query(
    "SELECT route_template FROM idempotency_record WHERE idempotency_key=$1 AND route_template LIKE '/api/v1/market/sessions/%/lease/renew'",
    [key],
  )).rows;
  assert.equal(rows.length, 1, 'the rejected session must not create a canonical record');
});

test('C2-13：两连接并发同 Key 跨会话续租 → 恰好一个 200，另一个 409 且无续租副作用', async (t) => {
  await seedLeaseFixture(C13.a);
  await seedLeaseFixture(C13.b);
  const instance = makeLegacyV1App(pool);
  await instance.ready();
  try {
    const key = 'idem.c23.c13.concurrent';
    const payloadFor = (fixture) => ({ leaseId: fixture.leaseId, presentedSequence: 1, leaseGeneration: 1 });
    // 两个请求同时发起（各自取一条真实 pg 连接），不 await 第一个完成再发第二个。
    const [first, second] = await Promise.all([
      renewOn(instance, C13.a.sessionId, payloadFor(C13.a), { key }),
      renewOn(instance, C13.b.sessionId, payloadFor(C13.b), { key }),
    ]);
    t.diagnostic(`C2-13 HTTP A=${first.statusCode} ${first.body}; B=${second.statusCode} ${second.body}`);

    const responses = [first, second];
    const successes = responses.filter((response) => response.statusCode === 200);
    const conflicts = responses.filter((response) => response.statusCode === 409);
    assert.equal(successes.length, 1, `exactly one renewal may succeed, got ${responses.map((r) => r.statusCode).join(',')}`);
    assert.equal(conflicts.length, 1);

    const conflict = conflicts[0];
    assert.equal(errorCodeOf(conflict), 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
    assert.equal(conflict.headers['idempotent-replay'], undefined, 'a cross-session conflict must not be a replay');
    assert.equal(conflict.json()?.leaseId, undefined, 'a 409 must not carry another session lease');
    assert.equal(successes[0].headers['idempotent-replay'], undefined);

    const winnerBody = successes[0].json();
    const winner = winnerBody.sessionId === C13.a.sessionId ? C13.a : C13.b;
    const loser = winner === C13.a ? C13.b : C13.a;
    assert.equal(winnerBody.leaseId, winner.leaseId);

    const winnerLease = await leaseRow(winner.leaseId);
    const loserLease = await leaseRow(loser.leaseId);
    assert.equal(winnerLease.sequence, 2, 'the winner must be renewed exactly once');
    assert.equal(loserLease.sequence, 1, 'the rejected session lease must not be renewed');
    assert.equal(loserLease.status, 'ACTIVE');

    // canonical：该 Key 只有一条记录（失败方在准入阶段被拒，不写记录）；胜者为 SUCCEEDED。
    const records = (await pool.query(
      "SELECT state,response_status FROM idempotency_record WHERE idempotency_key=$1 AND route_template LIKE '/api/v1/market/sessions/%/lease/renew'",
      [key],
    )).rows;
    assert.equal(records.length, 1);
    assert.equal(records[0].state, 'SUCCEEDED');
    assert.equal(records[0].response_status, 200);

    // 既有幂等语义不回归：胜者同键同载荷重放 → 200 + Idempotent-Replay，且不重复递增。
    const replay = await renewOn(instance, winner.sessionId, payloadFor(winner), { key });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.headers['idempotent-replay'], 'true');
    assert.deepEqual(replay.json(), winnerBody);
    assert.equal((await leaseRow(winner.leaseId)).sequence, 2);

    // 跨会话顺序复用仍 409（preHandler 快速失败路径保持），且不产生副作用。
    const sequential = await renewOn(instance, loser.sessionId, payloadFor(loser), { key });
    assert.equal(sequential.statusCode, 409, sequential.body);
    assert.equal(errorCodeOf(sequential), 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
    assert.equal((await leaseRow(loser.leaseId)).sequence, 1);
  } finally {
    await instance.close();
  }
});

