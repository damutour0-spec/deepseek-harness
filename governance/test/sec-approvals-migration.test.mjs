// TC-P1-IMPL-SEC-01：migration-v32-sec-approvals.sql —— DB CHECK 与代码枚举一致（approvals-schema-migration.md:221「强制一致」）、
// approval_type 8 值（架构师 Q-03 评审条件）、NOT VALID + VALIDATE、可重跑。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { APPROVAL_KIND, APPROVAL_STATUS, ACTIVATION_STATE, APPROVAL_TYPE_DB_VALUES, PAYLOAD_HASH_RESULT, SUBJECT_TYPE, APPROVAL_DECISION, APPROVAL_DECISION_SOURCE } from '../src/sec-approvals.ts';
import { runMigrations, startDb } from './sec-approvals-fixture.mjs';

/**
 * 写死的期望 approval_type 值（共 8 个）：
 * - 5 个 kind：.tasks/review/EAAGP-004-v2/architect/contract-rework/approvals-schema-migration.md:230（APPROVAL_KIND 草案）；
 * - 3 个历史值 action / release / break-glass：.tasks/review/EAAGP-003/data-contracts.schema.json:126（kind enum）。
 * 运行时不读 .tasks（Q-03）。
 */
const EXPECTED_APPROVAL_TYPES = [
  'market-listing-review', 'market-agent-grant', 'market-automation-subscribe', 'market-grant-bulk-revoke', 'market-install',
  'action', 'release', 'break-glass',
];
/** approvals-schema-migration.md:225-230（状态 / 激活 / hash 结论 / subject_type / kind）。 */
const EXPECTED_STATUS = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'INVALIDATED', 'WITHDRAWN', 'UNKNOWN'];
const EXPECTED_ACTIVATION = ['N/A', 'ACTIVATION_PENDING', 'ACTIVE', 'ACTIVATION_FAILED', 'RECEIPT_LOST', 'PARAM_CHANGED'];
const EXPECTED_KINDS = ['market-listing-review', 'market-agent-grant', 'market-automation-subscribe', 'market-grant-bulk-revoke', 'market-install'];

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
  assert.equal(APPROVAL_TYPE_DB_VALUES.length, 8);
  same(APPROVAL_KIND, EXPECTED_KINDS);
  same(APPROVAL_STATUS, EXPECTED_STATUS);
  same(ACTIVATION_STATE, EXPECTED_ACTIVATION);
});

test('DB CHECK = 代码枚举，且均已 VALIDATE', async () => {
  same(await checkValues('approvals', 'approvals_approval_type_chk'), EXPECTED_APPROVAL_TYPES);
  same(await checkValues('approvals', 'approvals_status_chk'), APPROVAL_STATUS);
  same(await checkValues('approvals', 'approvals_activation_state_chk'), ACTIVATION_STATE);
  same(await checkValues('approvals', 'approvals_payload_hash_result_chk'), PAYLOAD_HASH_RESULT);
  same(await checkValues('approvals', 'approvals_subject_type_chk'), SUBJECT_TYPE);
  same(await checkValues('approval_decisions', 'approval_decisions_decision_chk'), APPROVAL_DECISION);
  same(await checkValues('approval_decisions', 'approval_decisions_source_chk'), APPROVAL_DECISION_SOURCE);
});

test('migration 文本：每个 CHECK 先 NOT VALID 再单独 VALIDATE CONSTRAINT', () => {
  const sql = readFileSync(new URL('../db/migration-v32-sec-approvals.sql', import.meta.url), 'utf8').replace(/--[^\n]*/g, '');
  const added = [...sql.matchAll(/ADD CONSTRAINT (\w+) CHECK[^;]*NOT VALID;/g)].map((m) => m[1]);
  assert.ok(added.includes('approvals_approval_type_chk'));
  const all = [...sql.matchAll(/ADD CONSTRAINT (\w+)/g)].map((m) => m[1]);
  same(all, added);
  for (const name of added) assert.match(sql, new RegExp(`VALIDATE CONSTRAINT ${name};`));
});

test('approval_type CHECK 拒绝未登记值；历史值 action 可写入', async () => {
  await assert.rejects(env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.bad','tenant-a','automation-subscription')"), (e) => e.code === '23514');
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.legacy','tenant-a','action')");
  const r = (await env.pool.query("SELECT status, activation_state FROM approvals WHERE id='apr.legacy'")).rows[0];
  assert.equal(r.status, 'PENDING');
  assert.equal(r.activation_state, 'N/A');
});

test('ARC-04 §2.2 requester_present_chk：decision_source=API 且 requester_principal_id 为 NULL 被拒（23514）；非 API 来源放行', async () => {
  await env.pool.query("INSERT INTO approvals (id, tenant_id, approval_type) VALUES ('apr.rp','tenant-a','action')");
  same(await checkValues('approval_decisions', 'approval_decisions_requester_present_chk'), ['API']);
  await assert.rejects(env.pool.query("INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decision_source) VALUES ('ad.rp1','apr.rp','u.a','APPROVE','API')"), (e) => e.code === '23514');
  await env.pool.query("INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decision_source) VALUES ('ad.rp2','apr.rp','u.b','APPROVE','MIGRATION')");
  await env.pool.query("INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decision_source, requester_principal_id) VALUES ('ad.rp3','apr.rp','u.c','APPROVE','API','u.req')");
});

test('可重跑：整套 migrations 再执行一遍不报错', async () => {
  const c = env.connect();
  await c.connect();
  try { await runMigrations(c); } finally { await c.end(); }
});
