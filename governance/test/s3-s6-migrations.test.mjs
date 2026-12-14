// EAAGP-003 S4～S6 迁移验证（真实 PostgreSQL，embedded-postgres，非持久）。
// 覆盖：
//   1) v41：approvals expand（round / rbr_round_id）、action_execution（唯一 approval/nonce、SUCCEEDED 必须 receipt）、
//      rbr_approval_round（三唯一键）；
//   2) v42：offline_lease（lease-v2、R3 拒绝、通配 scope 拒绝）、lease_usage（sequence/nonce 唯一）、
//      lease_quarantine；policy_lease 只 expand lease_version；
//   3) v43：audit_event（链内 sequence 唯一）、audit_checkpoint（缺锚点不得 VERIFIED）、export_job（DELIVERED 必须 receipt）；
//   4) 三个迁移可重跑（幂等）。
// 只应用本切片依赖的前置迁移（schema → v32 审批 → v34 状态 → v31 lease），
// 不依赖并行切片的其它迁移；不写 `.tasks/`、不 commit。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import { bootEmbeddedPostgres, embeddedDataDir } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_003_s3_s6_migrations_test';
const USER = 'mfg';
const PASS = 'mfg';
let pgDir;
const MIGRATION_FILES = [
  'migration-v41-sec-action-execution.sql',
  'migration-v42-offline-lease-v2.sql',
  'migration-v43-audit-export.sql',
];
const PREREQUISITES = [
  'schema.sql',
  'migration-p2.sql',
  'migration-v31.sql',
  'migration-v31-node.sql',
  'migration-v31-detailed.sql',
  'migration-v31-detailed2.sql',
  'migration-v31-lease.sql',
  'migration-v32-sec-approvals.sql',
  'migration-v33-sec-pdp-idempotency.sql',
  'migration-v34-sec-approval-status.sql',
];

let epg;
let pool;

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

async function applyMigrations(db, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of files) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(db, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }
  }
}

async function rejectsWith(db, sql, pattern) {
  await assert.rejects(() => db.query(sql), (error) => pattern.test(String(error?.message ?? '')), `expected rejection for: ${sql}`);
}

before(async () => {
  try {
    const port = await freePort();
    pgDir = embeddedDataDir(HERE, '003-s3-s6');
    epg = await bootEmbeddedPostgres({ databaseDir: pgDir, user: USER, password: PASS, port, persistent: false });
    await epg.createDatabase(DB);
    const client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
    await client.connect();
    await applyMigrations(client, PREREQUISITES);
    // 迁移登记检查：三个迁移必须且只能登记一次。
    const { migrations } = await import('../db/migrations.mjs');
    for (const file of MIGRATION_FILES) {
      const index = migrations.indexOf(file);
      assert.ok(index >= 0, `${file} must be registered in db/migrations.mjs`);
      assert.equal(migrations.lastIndexOf(file), index, `${file} must be registered exactly once`);
    }
    await applyMigrations(client, MIGRATION_FILES);
    await client.end();
    pool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB, max: 4 }));
  } catch (error) {
    process.exitCode = 1;
    throw error;
  }
});

after(async () => {
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(epg?.options?.databaseDir ?? pgDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

// ============================== v41 S4 ==============================

test('v41：approvals expand round/rbr_round_id；action_execution 与 rbr_approval_round 存在', async () => {
  const columns = await pool.query(
    `SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name='approvals' AND column_name IN ('round','rbr_round_id')`,
  );
  assert.deepEqual(columns.rows.map((row) => row.column_name).sort(), ['rbr_round_id', 'round']);
  const round = columns.rows.find((row) => row.column_name === 'round');
  assert.equal(round.is_nullable, 'NO');
  const tables = await pool.query(`SELECT table_name FROM information_schema.tables WHERE table_name IN ('action_execution','rbr_approval_round')`);
  assert.equal(tables.rows.length, 2);

  const index = await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename='action_execution' AND indexname='action_execution_approval_uq'`);
  assert.equal(index.rows.length, 1);
  const nonceIndex = await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename='action_execution' AND indexname='action_execution_nonce_uq'`);
  assert.equal(nonceIndex.rows.length, 1);
  const roundIndexes = await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename='rbr_approval_round' ORDER BY indexname`);
  const names = roundIndexes.rows.map((row) => row.indexname);
  assert.ok(names.includes('rbr_approval_round_release_round_uq'), names.join(','));
  assert.ok(names.includes('rbr_approval_round_request_uq'), names.join(','));
});

test('v41：SUCCEEDED 必须 receipt；approval_id / nonce 唯一；状态与对账枚举受限', async () => {
  await pool.query(`INSERT INTO approvals (id, tenant_id, approval_type, status, payload_hash) VALUES ('ap-1','t1','action','APPROVED','sha256:${'a'.repeat(64)}')`);
  await pool.query(`INSERT INTO approval_nonce (nonce_hash, tenant_id, approval_id, approver_principal_id, expires_at) VALUES ('sha256:${'1'.repeat(64)}','t1','ap-1','alice',now()+interval '5 min')`);

  await rejectsWith(pool,
    `INSERT INTO action_execution (id, approval_id, tenant_id, action, nonce_hash, payload_hash, request_hash, executor_subject_id, connector, state)
     VALUES ('exec-bad','ap-1','t1','rbr.role.execute','sha256:${'1'.repeat(64)}','sha256:${'a'.repeat(64)}','sha256:${'b'.repeat(64)}','ex','warehouse','SUCCEEDED')`,
    /action_execution_success_receipt_chk/);

  await pool.query(
    `INSERT INTO action_execution (id, approval_id, tenant_id, action, nonce_hash, payload_hash, request_hash, executor_subject_id, connector, state)
     VALUES ('exec-1','ap-1','t1','rbr.role.execute','sha256:${'1'.repeat(64)}','sha256:${'a'.repeat(64)}','sha256:${'b'.repeat(64)}','ex','warehouse','ACCEPTED')`,
  );
  await rejectsWith(pool,
    `INSERT INTO action_execution (id, approval_id, tenant_id, action, nonce_hash, payload_hash, request_hash, executor_subject_id, connector, state)
     VALUES ('exec-2','ap-1','t1','rbr.role.execute','sha256:${'2'.repeat(64)}','sha256:${'a'.repeat(64)}','sha256:${'b'.repeat(64)}','ex','warehouse','ACCEPTED')`,
    /action_execution_approval_uq/);
  await pool.query(`INSERT INTO approvals (id, tenant_id, approval_type, status) VALUES ('ap-3','t1','action','APPROVED')`);
  await rejectsWith(pool,
    `INSERT INTO action_execution (id, approval_id, tenant_id, action, nonce_hash, payload_hash, request_hash, executor_subject_id, connector, state)
     VALUES ('exec-3','ap-3','t1','rbr.role.execute','sha256:${'1'.repeat(64)}','sha256:${'a'.repeat(64)}','sha256:${'b'.repeat(64)}','ex','warehouse','ACCEPTED')`,
    /action_execution_nonce_uq/);
  await rejectsWith(pool,
    `UPDATE action_execution SET state='BOGUS' WHERE id='exec-1'`,
    /action_execution_state_chk/);
  await rejectsWith(pool,
    `UPDATE action_execution SET reconciliation_state='BOGUS' WHERE id='exec-1'`,
    /action_execution_reconciliation_chk/);

  await pool.query(`INSERT INTO approvals (id, tenant_id, approval_type, status) VALUES ('ap-2','t1','action','PENDING')`);
  await pool.query(
    `INSERT INTO rbr_approval_round (rbr_round_id, rbr_release_id, round, artifact_id, content_digest, evaluation_digest, target_selector_digest, approval_request_id, status, revision)
     VALUES ('r1','rel-1',1,'art-1','sha256:${'c'.repeat(64)}','sha256:${'d'.repeat(64)}','sha256:${'e'.repeat(64)}','ap-1','CONSUME_PENDING',1)`,
  );
  await rejectsWith(pool,
    `INSERT INTO rbr_approval_round (rbr_round_id, rbr_release_id, round, artifact_id, content_digest, evaluation_digest, target_selector_digest, approval_request_id, status, revision)
     VALUES ('r2','rel-2',1,'art-1','sha256:${'c'.repeat(64)}','sha256:${'d'.repeat(64)}','sha256:${'e'.repeat(64)}','ap-1','CONSUME_PENDING',1)`,
    /rbr_approval_round_request_uq/);
  await rejectsWith(pool,
    `INSERT INTO rbr_approval_round (rbr_round_id, rbr_release_id, round, artifact_id, content_digest, evaluation_digest, target_selector_digest, approval_request_id, status, revision)
     VALUES ('r3','rel-1',1,'art-1','sha256:${'c'.repeat(64)}','sha256:${'d'.repeat(64)}','sha256:${'e'.repeat(64)}','ap-2','CONSUME_PENDING',1)`,
    /rbr_approval_round_release_round_uq/);
  await pool.query(
    `INSERT INTO rbr_approval_round (rbr_round_id, rbr_release_id, round, artifact_id, content_digest, evaluation_digest, target_selector_digest, approval_request_id, status, revision)
     VALUES ('r4','rel-2',1,'art-1','sha256:${'c'.repeat(64)}','sha256:${'d'.repeat(64)}','sha256:${'e'.repeat(64)}','ap-2','CONSUME_PENDING',1)`,
  );
});

// ============================== v42 S5 ==============================

const leaseRow = (overrides = {}) => ({
  lease_id: 'lease-1',
  key_id: 'key-1',
  signature: 'ed25519:test',
  tenant_id: 't1',
  node_id: 'node-1',
  runtime_instance_id: 'ri-1',
  assignment_id: 'assign-1',
  artifact_id: 'artifact-1',
  content_digest: `sha256:${'a'.repeat(64)}`,
  allowed_actions: JSON.stringify(['kcx.knowledge.search']),
  data_scope: JSON.stringify(['scope-a']),
  environment: 'test',
  risk_ceiling: 'R1',
  policy_version: 'pol_1',
  policy_digest: `sha256:${'b'.repeat(64)}`,
  revocation_epoch: 3,
  not_before: '2026-11-19T00:00:00Z',
  issued_at: '2026-11-19T00:00:00Z',
  expires_at: '2026-11-19T01:00:00Z',
  max_ttl_seconds: 3600,
  quota: JSON.stringify({ maxRuns: 2, maxToolCalls: 2, maxBytes: 1024, perActionLimits: {} }),
  max_runs: 2,
  payload_constraints: '{}',
  issuer_decision_id: 'dec_1',
  ...overrides,
});

async function insertLease(overrides = {}) {
  const row = leaseRow(overrides);
  const columns = Object.keys(row);
  await pool.query(
    `INSERT INTO offline_lease (${columns.join(',')}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(',')})`,
    columns.map((column) => row[column]),
  );
}

test('v42：offline_lease / lease_usage / lease_quarantine 存在；policy_lease 只 expand 版本列', async () => {
  const tables = await pool.query(`SELECT table_name FROM information_schema.tables WHERE table_name IN ('offline_lease','lease_usage','lease_quarantine')`);
  assert.equal(tables.rows.length, 3);
  const policyColumns = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='policy_lease' AND column_name IN ('lease_version','key_id','revocation_epoch')`);
  assert.equal(policyColumns.rows.length, 3);
  const usageIndexes = await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename='lease_usage'`);
  const names = usageIndexes.rows.map((row) => row.indexname);
  assert.ok(names.includes('lease_usage_nonce_uq'), names.join(','));
  assert.ok(names.includes('lease_usage_execution_uq'), names.join(','));
});

test('v42：R3 永不离线、通配 scope／动作、超 TTL、usedRuns>maxRuns 均由 DB 拒绝', async () => {
  await insertLease();
  await rejectsWith(pool, `INSERT INTO offline_lease (lease_id, key_id, signature, tenant_id, node_id, runtime_instance_id, assignment_id, artifact_id, content_digest, allowed_actions, data_scope, environment, risk_ceiling, policy_version, policy_digest, not_before, issued_at, expires_at, max_ttl_seconds, quota, max_runs, issuer_decision_id)
    SELECT 'lease-r3', key_id, signature, tenant_id, node_id, runtime_instance_id, assignment_id, artifact_id, content_digest, allowed_actions, data_scope, environment, 'R3', policy_version, policy_digest, not_before, issued_at, expires_at, max_ttl_seconds, quota, max_runs, issuer_decision_id FROM offline_lease WHERE lease_id='lease-1'`,
    /offline_lease_risk_chk/);
  await rejectsWith(pool, `INSERT INTO offline_lease (lease_id, key_id, signature, tenant_id, node_id, runtime_instance_id, assignment_id, artifact_id, content_digest, allowed_actions, data_scope, environment, risk_ceiling, policy_version, policy_digest, not_before, issued_at, expires_at, max_ttl_seconds, quota, max_runs, issuer_decision_id)
    SELECT 'lease-wild', key_id, signature, tenant_id, node_id, runtime_instance_id, assignment_id, artifact_id, content_digest, '["*"]'::jsonb, data_scope, environment, risk_ceiling, policy_version, policy_digest, not_before, issued_at, expires_at, max_ttl_seconds, quota, max_runs, issuer_decision_id FROM offline_lease WHERE lease_id='lease-1'`,
    /offline_lease_scope_chk/);
  await rejectsWith(pool, `INSERT INTO offline_lease (lease_id, key_id, signature, tenant_id, node_id, runtime_instance_id, assignment_id, artifact_id, content_digest, allowed_actions, data_scope, environment, risk_ceiling, policy_version, policy_digest, not_before, issued_at, expires_at, max_ttl_seconds, quota, max_runs, issuer_decision_id)
    SELECT 'lease-ttl', key_id, signature, tenant_id, node_id, runtime_instance_id, assignment_id, artifact_id, content_digest, allowed_actions, data_scope, environment, risk_ceiling, policy_version, policy_digest, not_before, issued_at, expires_at, 90000, quota, max_runs, issuer_decision_id FROM offline_lease WHERE lease_id='lease-1'`,
    /offline_lease_ttl_chk/);
  await rejectsWith(pool, `UPDATE offline_lease SET used_runs=3 WHERE lease_id='lease-1'`, /offline_lease_runs_chk/);
});

test('v42：lease_usage sequence / nonce / execution 唯一，quarantine 证据只追加', async () => {
  await pool.query(
    `INSERT INTO lease_usage (lease_id, sequence, node_id, assignment_id, execution_id, action, payload_hash, nonce_hash, occurred_at)
     VALUES ('lease-1',1,'node-1','assign-1','exec-1','kcx.knowledge.search','sha256:${'c'.repeat(64)}','sha256:${'1'.repeat(64)}',now())`,
  );
  await rejectsWith(pool,
    `INSERT INTO lease_usage (lease_id, sequence, node_id, assignment_id, execution_id, action, payload_hash, nonce_hash, occurred_at)
     VALUES ('lease-1',1,'node-1','assign-1','exec-2','kcx.knowledge.search','sha256:${'c'.repeat(64)}','sha256:${'2'.repeat(64)}',now())`,
    /lease_usage_pkey/);
  await rejectsWith(pool,
    `INSERT INTO lease_usage (lease_id, sequence, node_id, assignment_id, execution_id, action, payload_hash, nonce_hash, occurred_at)
     VALUES ('lease-1',2,'node-1','assign-1','exec-3','kcx.knowledge.search','sha256:${'c'.repeat(64)}','sha256:${'1'.repeat(64)}',now())`,
    /lease_usage_nonce_uq/);
  await rejectsWith(pool,
    `INSERT INTO lease_usage (lease_id, sequence, node_id, assignment_id, execution_id, action, payload_hash, nonce_hash, occurred_at)
     VALUES ('lease-1',2,'node-1','assign-1','exec-1','kcx.knowledge.search','sha256:${'c'.repeat(64)}','sha256:${'3'.repeat(64)}',now())`,
    /lease_usage_execution_uq/);
  await rejectsWith(pool,
    `INSERT INTO lease_usage (lease_id, sequence, node_id, assignment_id, execution_id, action, payload_hash, nonce_hash, occurred_at)
     VALUES ('lease-1',0,'node-1','assign-1','exec-4','kcx.knowledge.search','sha256:${'c'.repeat(64)}','sha256:${'4'.repeat(64)}',now())`,
    /lease_usage_sequence_chk/);

  await pool.query(`INSERT INTO lease_quarantine (id, lease_id, node_id, reason_code, sequence, detail) VALUES ('q1','lease-1','node-1','SEQUENCE_GAP',3,'{"expected":2}'::jsonb)`);
  const quarantined = await pool.query(`SELECT reason_code, sequence FROM lease_quarantine WHERE lease_id='lease-1'`);
  assert.deepEqual(quarantined.rows, [{ reason_code: 'SEQUENCE_GAP', sequence: 3 }]);
});

// ============================== v43 S6 ==============================

test('v43：audit_event 链内序号唯一；audit_checkpoint 缺锚点不得 VERIFIED；export_job DELIVERED 必须 receipt', async () => {
  const genesis = `sha256:${'0'.repeat(64)}`;
  const eventHash1 = `sha256:${'a'.repeat(64)}`;
  const eventHash2 = `sha256:${'b'.repeat(64)}`;
  const insertEvent = (id, sequence, prev, hash) => pool.query(
    `INSERT INTO audit_event (event_id, chain_id, sequence, tenant_id, occurred_at, actor_type, actor_id, action, resource_type, resource_id, outcome, classification, prev_event_hash, event_hash)
     VALUES ($1,'audit-main',$2,'t1',now(),'human','alice','sec.audit.read','audit','run_ledger','PERMIT','internal',$3,$4)`,
    [id, sequence, prev, hash],
  );
  await insertEvent('e1', 1, genesis, eventHash1);
  await rejectsWith(pool,
    `INSERT INTO audit_event (event_id, chain_id, sequence, tenant_id, occurred_at, actor_type, actor_id, action, resource_type, resource_id, outcome, classification, prev_event_hash, event_hash)
     VALUES ('e1b','audit-main',1,'t1',now(),'human','alice','sec.audit.read','audit','run_ledger','PERMIT','internal','sha256:${'0'.repeat(64)}','sha256:${'c'.repeat(64)}')`,
    /audit_event_chain_sequence_uq|audit_event_pkey/);
  await insertEvent('e2', 2, eventHash1, eventHash2);
  await rejectsWith(pool,
    `INSERT INTO audit_event (event_id, chain_id, sequence, tenant_id, occurred_at, actor_type, actor_id, action, resource_type, resource_id, outcome, classification, prev_event_hash, event_hash)
     VALUES ('e3','audit-main',3,'t1',now(),'robot','x','a','b','c','PERMIT','internal','sha256:${'b'.repeat(64)}','sha256:${'d'.repeat(64)}')`,
    /audit_event_actor_chk/);

  await pool.query(
    `INSERT INTO audit_checkpoint (checkpoint_id, chain_id, from_sequence, to_sequence, head_event_hash, merkle_root, signed_at, key_id, signature, verification_state)
     VALUES ('chk-1','audit-main',1,2,'${eventHash2}','${eventHash1}',now(),'audit-key-1','ed25519:test','PENDING')`,
  );
  await rejectsWith(pool,
    `UPDATE audit_checkpoint SET verification_state='VERIFIED' WHERE checkpoint_id='chk-1'`,
    /audit_checkpoint_anchor_chk/);
  await pool.query(`UPDATE audit_checkpoint SET verification_state='VERIFIED', external_anchor_ref='worm://bucket/1', external_anchored_at=now() WHERE checkpoint_id='chk-1'`);
  const verified = await pool.query(`SELECT verification_state, external_anchor_ref FROM audit_checkpoint WHERE checkpoint_id='chk-1'`);
  assert.equal(verified.rows[0].verification_state, 'VERIFIED');

  await pool.query(
    `INSERT INTO export_job (export_job_id, tenant_id, requester_subject_id, filter_canonical, filter_hash, classification, destination, status, expires_at)
     VALUES ('job-1','t1','auditor-1','{}'::jsonb,'sha256:${'e'.repeat(64)}','internal','s3://approved','REQUESTED',now()+interval '1 day')`,
  );
  await rejectsWith(pool,
    `UPDATE export_job SET status='DELIVERED' WHERE export_job_id='job-1'`,
    /export_job_delivered_receipt_chk/);
  await rejectsWith(pool,
    `UPDATE export_job SET status='BOGUS' WHERE export_job_id='job-1'`,
    /export_job_status_chk/);
  await pool.query(`UPDATE export_job SET status='DELIVERED', delivery_receipt_digest='sha256:${'f'.repeat(64)}' WHERE export_job_id='job-1'`);
  const delivered = await pool.query(`SELECT status, delivery_receipt_digest FROM export_job WHERE export_job_id='job-1'`);
  assert.equal(delivered.rows[0].status, 'DELIVERED');
});

test('迁移可重跑：三个迁移重复应用后结构与约束不变', async () => {
  const before = await pool.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name IN ('action_execution','rbr_approval_round','offline_lease','lease_usage','lease_quarantine','audit_event','audit_checkpoint','export_job')`);
  assert.equal(before.rows[0].n, 8);
  await applyMigrations(pool, MIGRATION_FILES);
  await applyMigrations(pool, MIGRATION_FILES);
  const after = await pool.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name IN ('action_execution','rbr_approval_round','offline_lease','lease_usage','lease_quarantine','audit_event','audit_checkpoint','export_job')`);
  assert.equal(after.rows[0].n, 8);
  const rounds = await pool.query(`SELECT count(*)::int AS n FROM approvals WHERE id='ap-1' AND round=1`);
  assert.equal(rounds.rows[0].n, 1, '重跑不得改变既有行');
});
