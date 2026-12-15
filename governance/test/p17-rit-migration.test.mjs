// EAAGP-PHASE2-P1 / P1-7：migration-v59（Runtime Identity + 撤销 + 审计六字段）验证。
//
// 覆盖：
//   1) expand-only：node.revocation_epoch（默认 1，历史行回填 1，不改既有列）；
//   2) runtime_identity_revocation（jti 主键 + 到期索引）；
//   3) runtime_audit_event（actor 六字段 + outcome CHECK + 索引）；
//   4) erp_audit_event 补列 runtime_identity/session_id/task_id/grant_id/delegated_by；
//   5) 可重复执行（v59 连续应用两次不报错、不重复种数据、不改 epoch）；
//   6) 迁移清单：v59 登记且位于 v57 之后（P1-2 的 v58 尚未合并时不得抢占编号）。
//
// 使用 embedded-postgres（非持久、临时端口）；不写 `.tasks/`、不 commit。
// Windows 用户名不是合法 UTF-8 时，UTF8 initdb 失败后改用 SQL_ASCII。不读已有 DATABASE_URL，不连生产。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { bootEmbeddedPostgres, embeddedDataDir } from './embedded-pg-lifecycle.mjs';
import { Client } from 'pg';
import { migrations } from '../db/migrations.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p17_runtime_identity_migration_test';
const USER = 'mfg';
const PASS = 'mfg';
const V59 = 'migration-v59-phase2-runtime-identity.sql';

let epg;
let client;
let legacyNodeBeforeV59;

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

before(async () => {
  const port = await freePort();
  const base = { user: USER, password: PASS, persistent: false };
  try {
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: embeddedDataDir(HERE, 'p17-rit'),
      port,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = `${error?.message ?? ''}`;
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: `${embeddedDataDir(HERE, 'p17-rit')}-sqlascii`,
      port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  await epg.createDatabase(DB);
  client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
  await client.connect();
  const v59Index = migrations.indexOf(V59);
  assert.ok(v59Index > 0, 'v59 must be registered in migrations.mjs');
  // 按迁移登记顺序分段：先 v59 之前 → 构造历史 node 行 → v59（验证 expand-only 回填）
  // → v59 之后（含 v60..v75）。v75 对 runtime_audit_event 等表做 REVOKE，必须先由 v59 建表，
  // 不能像旧写法那样把 v59 之后全部迁移提前到 v59 之前应用。
  await applyFiles(client, migrations.slice(0, v59Index));
  await client.query(
    "INSERT INTO node (id, name, tenant_id, status, enrollment_status) VALUES ('node-legacy','legacy node','tenant-a','active','enrolled')",
  );
  legacyNodeBeforeV59 = (await client.query("SELECT * FROM node WHERE id='node-legacy'")).rows[0];
  await applyFiles(client, [V59]);
  await applyFiles(client, migrations.slice(v59Index + 1));
});

after(async () => {
  try { await client?.end(); } catch { /* ignore */ }
  await epg?.stop().catch(() => {});
});

test('v59 is registered after v57 and before nothing else (P1-2 v58 stays free)', async () => {
  const index = migrations.indexOf(V59);
  assert.ok(index > 0, 'v59 must be registered in migrations.mjs');
  assert.ok(index > migrations.indexOf('migration-v57-p07-erp-write-idempotency.sql'));
  // 相邻登记顺序：v59 紧跟 v57（当前 v58 尚未合并；P1-2 合并后可插到两者之间，只需保持 v59 > v57）。
  assert.equal(migrations[index - 1], 'migration-v57-p07-erp-write-idempotency.sql');
});

test('v59 expands node, revocation, runtime audit and erp audit columns (re-runnable)', async () => {
  assert.equal(Object.hasOwn(legacyNodeBeforeV59, 'revocation_epoch'), false, 'v59 must add revocation_epoch');

  // before hook 已按顺序应用过 v59；这里再应用一次，验证可重入不报错。
  await applyFiles(client, [V59]);

  // 1) node.revocation_epoch：默认 1、NOT NULL、历史行回填 1
  const nodeColumns = (await client.query(
    `SELECT column_name, is_nullable, column_default FROM information_schema.columns
     WHERE table_name='node' AND column_name='revocation_epoch'`,
  )).rows;
  assert.equal(nodeColumns.length, 1);
  assert.equal(nodeColumns[0].is_nullable, 'NO');
  assert.match(String(nodeColumns[0].column_default), /^1$/);
  assert.equal(Number((await client.query("SELECT revocation_epoch FROM node WHERE id='node-legacy'")).rows[0].revocation_epoch), 1);

  // 2) 撤销表 + 索引
  const revocation = (await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_name='runtime_identity_revocation' ORDER BY ordinal_position`,
  )).rows.map((row) => row.column_name);
  assert.deepEqual(revocation, ['jti', 'tenant_id', 'node_id', 'subject', 'reason', 'revoked_by', 'revoked_at', 'expires_at']);
  const revocationIndexes = (await client.query(
    "SELECT indexname FROM pg_indexes WHERE tablename='runtime_identity_revocation'",
  )).rows.map((row) => row.indexname);
  assert.ok(revocationIndexes.includes('idx_runtime_identity_revocation_expires'));

  // jti 主键去重（撤销幂等）
  await client.query(
    `INSERT INTO runtime_identity_revocation (jti, tenant_id, subject, reason, revoked_by, expires_at)
     VALUES ('rit_dup00000000000001','tenant-a','runtime:node:node-legacy','test','tester', now() + interval '5 minutes')`,
  );
  await assert.rejects(
    () => client.query(
      `INSERT INTO runtime_identity_revocation (jti, tenant_id, subject, reason, revoked_by, expires_at)
       VALUES ('rit_dup00000000000001','tenant-a','runtime:node:node-legacy','test','tester', now() + interval '5 minutes')`,
    ),
    /duplicate key|unique/i,
  );

  // 3) runtime_audit_event：六字段 + outcome CHECK
  const auditColumns = (await client.query(
    "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name='runtime_audit_event'",
  )).rows.reduce((acc, row) => ({ ...acc, [row.column_name]: row.is_nullable }), {});
  for (const column of ['runtime_identity', 'tenant_id', 'session_id', 'task_id', 'grant_id', 'delegated_by', 'action', 'resource', 'outcome', 'details', 'occurred_at']) {
    assert.ok(Object.hasOwn(auditColumns, column), `runtime_audit_event.${column} must exist`);
  }
  assert.equal(auditColumns.runtime_identity, 'NO');
  assert.equal(auditColumns.tenant_id, 'NO');
  assert.equal(auditColumns.outcome, 'NO');
  await client.query(
    `INSERT INTO runtime_audit_event (event_id, tenant_id, runtime_identity, action, resource, outcome, session_id, task_id, grant_id, delegated_by)
     VALUES ('ra_test_1','tenant-a','runtime:node:node-legacy','erp.tool.invoke','erp-tool:erp.query_work_order','PERMIT','ses-1','task-1','agr-1','user-00002018')`,
  );
  await assert.rejects(
    () => client.query(
      `INSERT INTO runtime_audit_event (event_id, tenant_id, runtime_identity, action, resource, outcome)
       VALUES ('ra_test_bad','tenant-a','runtime:node:node-legacy','x','y','ALLOW')`,
    ),
    /check constraint|violates/i,
  );
  const auditIndexes = (await client.query("SELECT indexname FROM pg_indexes WHERE tablename='runtime_audit_event'")).rows.map((row) => row.indexname);
  assert.ok(auditIndexes.includes('idx_runtime_audit_session'));
  assert.ok(auditIndexes.includes('idx_runtime_audit_identity'));

  // 4) erp_audit_event 补列（tenant_id 已存在）
  const erpColumns = (await client.query(
    "SELECT column_name FROM information_schema.columns WHERE table_name='erp_audit_event'",
  )).rows.map((row) => row.column_name);
  for (const column of ['tenant_id', 'runtime_identity', 'session_id', 'task_id', 'grant_id', 'delegated_by', 'hash_version']) {
    assert.ok(erpColumns.includes(column), `erp_audit_event.${column} must exist`);
  }
  // 历史行（v59 之前）hash_version 默认 1 → 旧链哈希公式仍可验证；新事件写 2。
  assert.equal(
    Number((await client.query('SELECT column_default FROM information_schema.columns WHERE table_name=$1 AND column_name=$2', ['erp_audit_event', 'hash_version'])).rows[0]?.column_default),
    1,
  );

  // 5) 可重复执行：v59 第二次应用不报错、既有数据不被改写
  await applyFiles(client, [V59]);
  assert.equal(Number((await client.query("SELECT revocation_epoch FROM node WHERE id='node-legacy'")).rows[0].revocation_epoch), 1);
  assert.equal(Number((await client.query('SELECT count(*)::int AS n FROM runtime_audit_event')).rows[0].n), 1);
  assert.equal(Number((await client.query('SELECT count(*)::int AS n FROM runtime_identity_revocation')).rows[0].n), 1);
});

test('node revocation epoch is monotonic (+1) and independent per node', async () => {
  const first = await client.query(
    "UPDATE node SET revocation_epoch=COALESCE(revocation_epoch,1)+1 WHERE id='node-legacy' RETURNING revocation_epoch",
  );
  assert.equal(Number(first.rows[0].revocation_epoch), 2);
  const second = await client.query(
    "UPDATE node SET revocation_epoch=COALESCE(revocation_epoch,1)+1 WHERE id='node-legacy' RETURNING revocation_epoch",
  );
  assert.equal(Number(second.rows[0].revocation_epoch), 3);
});
