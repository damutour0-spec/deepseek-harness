// TC-P1-IMPL-SEC-01 + EAAGP-003 S0 D-02：migration-v32/v34 —— DB CHECK 与代码枚举一致、
// approval_type 9 值（架构师 Q-03 的 8 值 + package-release-approve）、NOT VALID + VALIDATE、可重跑；
// D-02 起 approvals.status 目标 8 态（INVALIDATED→STALE、WITHDRAWN→REVOKED、新增 CONSUMED），
// 只读历史态 UNKNOWN 保留，旧值经 migration-v34 回填后退出 CHECK。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { APPROVAL_KIND, APPROVAL_STATUS, APPROVAL_STATUS_DB_VALUES, APPROVAL_STATUS_LEGACY_MAP, APPROVAL_STATUS_READ_ONLY_LEGACY, ACTIVATION_STATE, APPROVAL_TYPE_DB_VALUES, PAYLOAD_HASH_RESULT, SUBJECT_TYPE, APPROVAL_DECISION, APPROVAL_DECISION_SOURCE, normalizeApprovalStatus } from '../src/sec-approvals.ts';
import { runMigrations, startDb } from './sec-approvals-fixture.mjs';

/**
 * 写死的期望 approval_type 值（共 9 个）：
 * - 5 个市场 kind：.tasks/review/EAAGP-004-v2/architect/contract-rework/approvals-schema-migration.md:230（APPROVAL_KIND 草案）；
 * - package-release-approve：PackageRelease 专用 kind，不把历史值 release 提升为注册 kind；
 * - 3 个历史值 action / release / break-glass：.tasks/review/EAAGP-003/data-contracts.schema.json（kind enum）。
 * 运行时不读 .tasks（Q-03）。
 */
const EXPECTED_APPROVAL_TYPES = [
  'market-listing-review', 'market-agent-grant', 'market-automation-subscribe', 'market-grant-bulk-revoke', 'market-install',
  'package-release-approve',
  'action', 'release', 'break-glass',
];
/** D-02 目标词表（data-contracts.schema.json `$defs.approvalRequest.status` 同值）。 */
const EXPECTED_STATUS = ['PENDING', 'APPROVED', 'CONSUMED', 'REJECTED', 'EXPIRED', 'REVOKED', 'STALE', 'SUPERSEDED'];
const EXPECTED_ACTIVATION = ['N/A', 'ACTIVATION_PENDING', 'ACTIVE', 'ACTIVATION_FAILED', 'RECEIPT_LOST', 'PARAM_CHANGED'];
const EXPECTED_KINDS = ['market-listing-review', 'market-agent-grant', 'market-automation-subscribe', 'market-grant-bulk-revoke', 'market-install', 'package-release-approve'];

let env;
before(async () => { env = await startDb('migration'); });
after(async () => { await env?.stop(); });

async function checkValues(table, name) {
  const { rows } = await env.pool.query(
    `SELECT pg_get_constraintdef(c.oid) AS def, c.convalidated FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE t.relname=$1 AND c.conname=$2`,
    [table, name],
  );
  assert.equal(rows.length, 1, `${table}.${name} missing`);
  assert.equal(rows[0].convalidated, true, `${name} must be validated`);
  return [...rows[0].def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]);
}
const same = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());

test('代码枚举 = 写死期望（出处见上）', () => {
  same(APPROVAL_TYPE_DB_VALUES, EXPECTED_APPROVAL_TYPES);
  assert.equal(APPROVAL_TYPE_DB_VALUES.length, 9);
  same(APPROVAL_KIND, EXPECTED_KINDS);
  same(APPROVAL_STATUS, EXPECTED_STATUS);
  same(ACTIVATION_STATE, EXPECTED_ACTIVATION);
});

test('D-02 词表映射：INVALIDATED→STALE、WITHDRAWN→REVOKED；UNKNOWN 只读；其他值 fail-closed', () => {
  assert.deepEqual(APPROVAL_STATUS_LEGACY_MAP, { INVALIDATED: 'STALE', WITHDRAWN: 'REVOKED' });
  assert.deepEqual([...APPROVAL_STATUS_READ_ONLY_LEGACY], ['UNKNOWN']);
  assert.equal(normalizeApprovalStatus('INVALIDATED'), 'STALE');
  assert.equal(normalizeApprovalStatus('withdrawn'), 'REVOKED');
  assert.equal(normalizeApprovalStatus('CONSUMED'), 'CONSUMED');
  assert.equal(normalizeApprovalStatus('UNKNOWN'), null, 'UNKNOWN 是只读隔离态，不是可写目标态');
  assert.equal(normalizeApprovalStatus('NOT_A_STATUS'), null);
  // DB CHECK 允许值 = 目标 8 态 + 只读 UNKNOWN。
  same(APPROVAL_STATUS_DB_VALUES, [...EXPECTED_STATUS, 'UNKNOWN']);
});

test('DB CHECK = 代码枚举，且均已 VALIDATE', async () => {
  same(await checkValues('approvals', 'approvals_approval_type_chk'), EXPECTED_APPROVAL_TYPES);
  same(await checkValues('approvals', 'approvals_status_chk'), APPROVAL_STATUS_DB_VALUES);
  same(await checkValues('approvals', 'approvals_activation_state_chk'), ACTIVATION_STATE);
  same(await checkValues('approvals', 'approvals_payload_hash_result_chk'), PAYLOAD_HASH_RESULT);
  same(await checkValues('approvals', 'approvals_subject_type_chk'), SUBJECT_TYPE);
  same(await checkValues('approval_decisions', 'approval_decisions_decision_chk'), APPROVAL_DECISION);
  same(await checkValues('approval_decisions', 'approval_decisions_source_chk'), APPROVAL_DECISION_SOURCE);
  same(await checkValues('idempotency_record', 'idempotency_record_state_check'), ['IN_PROGRESS', 'SUCCEEDED', 'FAILED_RETRYABLE', 'FAILED_FINAL', 'UNKNOWN', 'FAILED']);
  same(await checkValues('idempotency_record', 'idempotency_record_legacy_check'), ['NOT_LEGACY', 'LEGACY_QUARANTINED']);
});

test('migration 文本：每个 CHECK 先 NOT VALID 再单独 VALIDATE CONSTRAINT', () => {
  const sql = readFileSync(new URL('../db/migration-v32-sec-approvals.sql', import.meta.url), 'utf8').replace(/--[^\n]*/g, '');
  const added = [...sql.matchAll(/ADD CONSTRAINT (\w+) CHECK[^;]*NOT VALID;/g)].map((m) => m[1]);
  assert.ok(added.includes('approvals_approval_type_chk'));
  const all = [...sql.matchAll(/ADD CONSTRAINT (\w+)/g)].map((m) => m[1]);
  same(all, added);
  for (const name of added) assert.match(sql, new RegExp(`VALIDATE CONSTRAINT ${name};`));
  // D-02 迁移同样遵守 NOT VALID + VALIDATE，并先 expand 后 shrink。
  const v34 = readFileSync(new URL('../db/migration-v34-sec-approval-status.sql', import.meta.url), 'utf8').replace(/--[^\n]*/g, '');
  assert.match(v34, /ADD CONSTRAINT approvals_status_chk CHECK[^;]*NOT VALID;/);
  assert.match(v34, /VALIDATE CONSTRAINT approvals_status_chk;/);
  assert.match(v34, /SET status = 'STALE' WHERE status = 'INVALIDATED';/);
  assert.match(v34, /SET status = 'REVOKED' WHERE status = 'WITHDRAWN';/);
  const EXPANDED = "status IN ('PENDING','APPROVED','CONSUMED','REJECTED','EXPIRED','REVOKED','STALE','SUPERSEDED','UNKNOWN','INVALIDATED','WITHDRAWN')";
  const SHRUNK = "status IN ('PENDING','APPROVED','CONSUMED','REJECTED','EXPIRED','REVOKED','STALE','SUPERSEDED','UNKNOWN')";
  assert.ok(v34.includes(EXPANDED), '迁移必须先 expand（允许旧值），否则回填会被 CHECK 打断');
  assert.ok(v34.includes(SHRUNK), '迁移必须 shrink 到目标 9 值（8 目标态 + 只读 UNKNOWN）');
  assert.ok(v34.indexOf("SET status = 'WITHDRAWN'") < v34.indexOf(SHRUNK), 'backfill 必须早于 shrink');
});

test('v32 保持历史 CHECK；v68 才扩展 type 与 subject，不改历史审批', () => {
  const v32 = readFileSync(new URL('../db/migration-v32-sec-approvals.sql', import.meta.url), 'utf8').replace(/--[^\n]*/g, '');
  assert.equal(v32.includes('package-release-approve'), false);
  assert.equal(v32.includes('PACKAGE_RELEASE'), false);
  assert.match(v32, /approval_type IN \('market-listing-review','market-agent-grant','market-automation-subscribe','market-grant-bulk-revoke','market-install','action','release','break-glass'\)/);
  assert.match(v32, /subject_type IN \('USAGE_GRANT','AUTOMATION_SUBSCRIPTION','LISTING','BULK_REVOCATION','TOOL_ACTION'\)/);
  const sql = readFileSync(new URL('../db/migration-v68-package-release-approval-kind.sql', import.meta.url), 'utf8').replace(/--[^\n]*/g, '');
  assert.match(sql, /package-release-approve/);
  assert.match(sql, /PACKAGE_RELEASE/);
  assert.match(sql, /ADD CONSTRAINT approvals_approval_type_chk CHECK[^;]*NOT VALID;/);
  assert.match(sql, /VALIDATE CONSTRAINT approvals_approval_type_chk;/);
  assert.match(sql, /ADD CONSTRAINT approvals_subject_type_chk CHECK[^;]*NOT VALID;/);
  assert.match(sql, /VALIDATE CONSTRAINT approvals_subject_type_chk;/);
  assert.equal(/UPDATE\s+approvals/i.test(sql), false);
  assert.match(sql, /'action'/);
  assert.match(sql, /'release'/);
  assert.match(sql, /'break-glass'/);
});

test('approval_type CHECK 拒绝未登记值；历史值 action / release / break-glass 与新 kind 可写入', async () => {
  await assert.rejects(env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.bad','tenant-a','automation-subscription')"), (e) => e.code === '23514');
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.legacy','tenant-a','action')");
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.relhist','tenant-a','release')");
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.bg','tenant-a','break-glass')");
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type, subject_type) VALUES ('apr.pkgkind','tenant-a','package-release-approve','PACKAGE_RELEASE')");
  await assert.rejects(env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type, subject_type) VALUES ('apr.badsub','tenant-a','action','PACKAGE')"), (e) => e.code === '23514');
  const r = (await env.pool.query("SELECT status, activation_state FROM approvals WHERE id='apr.legacy'")).rows[0];
  assert.equal(r.status, 'PENDING');
  assert.equal(r.activation_state, 'N/A');
});

test('D-02 DB：旧值 INVALIDATED／WITHDRAWN 被 CHECK 拒绝（回填后新写 fail-closed）；CONSUMED 可写', async () => {
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.status','tenant-a','action')");
  await assert.rejects(env.pool.query("UPDATE approvals SET status='INVALIDATED' WHERE id='apr.status'"), (e) => e.code === '23514');
  await assert.rejects(env.pool.query("UPDATE approvals SET status='WITHDRAWN' WHERE id='apr.status'"), (e) => e.code === '23514');
  await env.pool.query("UPDATE approvals SET status='CONSUMED', consumed_at=now(), action_execution_id='axe.1' WHERE id='apr.status'");
  const r = (await env.pool.query("SELECT status, consumed_at, action_execution_id FROM approvals WHERE id='apr.status'")).rows[0];
  assert.equal(r.status, 'CONSUMED');
  assert.ok(r.consumed_at);
  assert.equal(r.action_execution_id, 'axe.1');
  // 一个 ActionExecution 只能消费一条审批。
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.status2','tenant-a','action')");
  await assert.rejects(env.pool.query("UPDATE approvals SET action_execution_id='axe.1' WHERE id='apr.status2'"), (e) => e.code === '23505');
});

test('ARC-04 §2.2 requester_present_chk：decision_source=API 且 requester_principal_id 为 NULL 被拒（23514）；非 API 来源放行', async () => {
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.rp','tenant-a','action')");
  same(await checkValues('approval_decisions', 'approval_decisions_requester_present_chk'), ['API']);
  await assert.rejects(env.pool.query("INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decision_source) VALUES ('ad.rp1','apr.rp','u.a','APPROVE','API')"), (e) => e.code === '23514');
  await env.pool.query("INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decision_source) VALUES ('ad.rp2','apr.rp','u.b','APPROVE','MIGRATION')");
  await env.pool.query("INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decision_source, requester_principal_id) VALUES ('ad.rp3','apr.rp','u.c','APPROVE','API','u.req')");
});

test('可重跑：旧 v32 不放宽 CHECK；去掉仅 v68 允许的行后整套 migrations 仍可再执行', async () => {
  // 历史 v32 的 VALIDATE 只接受当时的 CHECK。重放前拿掉后来才合法的行，不改 v32 语义。
  const laterOnly = `SELECT id FROM approvals WHERE approval_type = 'package-release-approve' OR subject_type = 'PACKAGE_RELEASE'`;
  await env.pool.query(`DELETE FROM action_execution WHERE approval_id IN (${laterOnly})`);
  await env.pool.query(`DELETE FROM rbr_approval_round WHERE approval_request_id IN (${laterOnly})`);
  await env.pool.query(`DELETE FROM approval_decisions WHERE approval_id IN (${laterOnly})`);
  await env.pool.query(`DELETE FROM approval_nonce WHERE approval_id IN (${laterOnly})`);
  await env.pool.query(`DELETE FROM approvals WHERE approval_type = 'package-release-approve' OR subject_type = 'PACKAGE_RELEASE'`);
  const c = env.connect();
  await c.connect();
  try { await runMigrations(c); } finally { await c.end(); }
  same(await checkValues('approvals', 'approvals_approval_type_chk'), EXPECTED_APPROVAL_TYPES);
  same(await checkValues('approvals', 'approvals_subject_type_chk'), SUBJECT_TYPE);
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type, subject_type) VALUES ('apr.pkgkind.replay','tenant-a','package-release-approve','PACKAGE_RELEASE')");
});
