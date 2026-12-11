#!/usr/bin/env node
// B-1 policy SQL self-test (LAB only; never connects to production).
//
// Starts an isolated embedded PostgreSQL (dependency already present in
// governance/node_modules), creates a minimal `policy` + `node` schema, then
// exercises deploy/b-1-apply-policy.sql:
//   apply → re-apply (idempotent) → rollback DELETE → re-apply
//   + negative guards: market:*, explicit deny, non-NULL data_scope,
//     duplicate exact rows, wrong node tenant, missing node.
//
// Usage (repo root):
//   node deploy/b-1-policy-selftest.mjs
//
// Exit code 0 = all checks passed. The script removes its temp cluster on exit.
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const SQL_PATH = join(REPO, 'deploy', 'b-1-apply-policy.sql');
const PGDATA = join(REPO, 'governance', '.tmp', 'pgdata-b1-policy-selftest');
const USER = 'mfg';
const PASS = 'mfg';
const DB = 'b1_policy_test';

const { default: EmbeddedPostgres } = await import(
  pathToFileURL(join(REPO, 'governance', 'node_modules', 'embedded-postgres', 'dist', 'index.js')).href
);
const pgModule = await import(pathToFileURL(join(REPO, 'governance', 'node_modules', 'pg', 'lib', 'index.js')).href);
const Client = pgModule.default?.Client ?? pgModule.Client;

const rawSql = readFileSync(SQL_PATH, 'utf8');
const sql = rawSql
  .split(/\r?\n/)
  .filter((line) => !line.trimStart().startsWith('\\')) // drop psql meta-commands (\set, \echo)
  .join('\n');
const sqlSha = createHash('sha256').update(rawSql, 'utf8').digest('hex');
console.log(`B-1 policy SQL selftest`);
console.log(`  sql   = deploy/b-1-apply-policy.sql`);
console.log(`  sha256= ${sqlSha}`);
console.log(`  pg    = embedded-postgres (isolated temp cluster)`);
console.log('');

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

const port = await freePort();
mkdirSync(join(REPO, 'governance', '.tmp'), { recursive: true });
rmSync(PGDATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
const epg = new EmbeddedPostgres({ databaseDir: PGDATA, user: USER, password: PASS, port, persistent: false });

await epg.initialise();
await epg.start();
await epg.createDatabase(DB);
const client = new Client({ host: '127.0.0.1', port, user: USER, password: PASS, database: DB });
await client.connect();

await client.query(`
  CREATE TABLE policy (
    id BIGSERIAL PRIMARY KEY,
    subject TEXT NOT NULL,
    resource TEXT NOT NULL,
    action TEXT NOT NULL,
    data_scope TEXT,
    effect TEXT NOT NULL DEFAULT 'allow'
  );
  CREATE TABLE node (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'registered'
  );
  INSERT INTO node (id, tenant_id, status) VALUES ('node.win.1', 'tenant-a', 'registered');
`);

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function reset() {
  await client.query('ROLLBACK').catch(() => {});
  await client.query('TRUNCATE policy RESTART IDENTITY');
  await client.query("UPDATE node SET tenant_id='tenant-a', status='registered' WHERE id='node.win.1'");
}
async function apply() {
  try {
    await client.query(sql);
    return { ok: true };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return { ok: false, message: error?.message ?? String(error) };
  }
}
async function rows() {
  const result = await client.query(
    "SELECT id, subject, resource, action, data_scope, effect FROM policy WHERE subject='node.win.1' ORDER BY id",
  );
  return result.rows;
}

try {
  // 1) apply
  await reset();
  let r = await apply();
  let current = await rows();
  record(
    'apply inserts exactly one exact allow row',
    r.ok && current.length === 1 && current[0].resource === 'market-session:*'
      && current[0].action === 'mkt.session.read' && current[0].data_scope === null
      && current[0].effect === 'allow',
    JSON.stringify(current[0] ?? null),
  );

  // 2) re-apply (idempotent)
  r = await apply();
  current = await rows();
  record('re-apply is a no-op (still 1 row)', r.ok && current.length === 1, `rows=${current.length}`);

  // 3) rollback DELETE (same predicates as the SQL file's rollback section)
  const rollback = `DELETE FROM policy
    WHERE subject='node.win.1' AND resource='market-session:*' AND action='mkt.session.read'
      AND effect='allow' AND data_scope IS NULL`;
  await client.query(rollback);
  record('rollback DELETE removes the row', (await rows()).length === 0);
  await client.query(rollback);
  record('rollback DELETE is idempotent on an empty set', (await rows()).length === 0);

  // 4) re-apply after rollback
  r = await apply();
  record('re-apply after rollback restores 1 row', r.ok && (await rows()).length === 1);

  // 5) negative: broad market:* allow
  await reset();
  await client.query("INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('node.win.1','market:*','mkt.session.read',NULL,'allow')");
  r = await apply();
  current = await rows();
  record('broad market:* allow is rejected without write', !r.ok && /other allow row/.test(r.message ?? '')
    && current.length === 1 && current[0].resource === 'market:*', r.message);

  // 6) negative: explicit deny (deny wins over allow)
  await reset();
  await client.query("INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('node.win.1','market-session:*','mkt.session.read',NULL,'deny')");
  r = await apply();
  record('explicit deny is rejected', !r.ok && /deny row/.test(r.message ?? ''), r.message);
  record('explicit deny leaves no allow row', (await rows()).length === 1);

  // 7) negative: non-NULL data_scope on the target resource
  await reset();
  await client.query("INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('node.win.1','market-session:*','mkt.session.read','tenant-a','allow')");
  r = await apply();
  record('non-NULL data_scope on target row is rejected', !r.ok && /other allow row/.test(r.message ?? ''), r.message);

  // 8) negative: duplicate exact rows
  await reset();
  await client.query(`INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES
    ('node.win.1','market-session:*','mkt.session.read',NULL,'allow'),
    ('node.win.1','market-session:*','mkt.session.read',NULL,'allow')`);
  r = await apply();
  record('duplicate exact rows are rejected', !r.ok && /duplicate exact allow rows/.test(r.message ?? ''), r.message);

  // 9) negative: wrong node tenant
  await reset();
  await client.query("UPDATE node SET tenant_id='tenant-b' WHERE id='node.win.1'");
  r = await apply();
  record('wrong node tenant is rejected', !r.ok && /tenant_id=tenant-b/.test(r.message ?? ''), r.message);
  await client.query("UPDATE node SET tenant_id='tenant-a' WHERE id='node.win.1'");

  // 10) negative: node missing
  await reset();
  await client.query("DELETE FROM node WHERE id='node.win.1'");
  r = await apply();
  record('missing node is rejected', !r.ok && /not registered/.test(r.message ?? ''), r.message);
  await client.query("INSERT INTO node (id,tenant_id,status) VALUES ('node.win.1','tenant-a','registered')");

  // 11) final clean apply
  await reset();
  r = await apply();
  record('final clean apply yields exactly 1 row', r.ok && (await rows()).length === 1);
} finally {
  await client.end().catch(() => {});
  await epg.stop().catch(() => {});
  try {
    rmSync(PGDATA, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch {
    /* Windows may keep handles briefly; the dir is under ignored governance/.tmp */
  }
}

const failed = results.filter((item) => !item.ok);
console.log('');
console.log(`SUMMARY: ${results.length - failed.length}/${results.length} PASS, ${failed.length} FAIL`);
process.exitCode = failed.length === 0 ? 0 : 1;
