// Demo 测试专用常驻环境（不影响 Docker 栈）：嵌入式 PG(:5433) + 全量迁移 + 当前源码 governance(:3001, AUTH_DISABLED)。
// 用法（governance 目录）：node scripts/dev-demo-test.mjs
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { Client } from 'pg';

const PG_PORT = 5433;
const GOV_PORT = 3001;
const DB = 'mfg_demo';
const DB_USER = 'mfg';
const DB_PASS = 'mfg';

const epg = new EmbeddedPostgres({ databaseDir: './.pgdata-demo-test', user: DB_USER, password: DB_PASS, port: PG_PORT, persistent: true });
function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitForHealthz(timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch(`http://localhost:${GOV_PORT}/healthz`); if (r.ok) return true; } catch { /* not yet */ }
    await wait(500);
  }
  return false;
}

async function main() {
  console.log('[1/4] Starting embedded PostgreSQL on :' + PG_PORT + ' ...');
  try { await epg.initialise(); } catch { /* already initialised */ }
  await epg.start();
  try { await epg.createDatabase(DB); } catch { /* may exist */ }

  console.log('[2/4] Applying all migrations from current source...');
  const client = new Client({ host: 'localhost', port: PG_PORT, user: DB_USER, password: DB_PASS, database: DB });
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
  await client.end();
  console.log('     migrations applied: ' + migrations.length + ' files');

  console.log('[3/4] Starting governance from source on :' + GOV_PORT + ' (AUTH_DISABLED)...');
  const governance = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/index.ts'], {
    env: { ...process.env, DATABASE_URL: `postgres://${DB_USER}:${DB_PASS}@localhost:${PG_PORT}/${DB}`, PORT: String(GOV_PORT), AUTH_DISABLED: 'true', NATS_URL: 'nats://localhost:54222' },
    stdio: 'inherit',
  });

  console.log('[4/4] Waiting for healthz...');
  if (await waitForHealthz()) console.log(`\n✓ DEMO TEST ENV READY  governance=http://localhost:${GOV_PORT}  set GOVERNANCE_API_URL=this for vite`);
  else console.log('\n✗ healthz not ready within 60s');

  process.on('SIGINT', () => { governance.kill(); epg.stop().then(() => process.exit(0)); });
  governance.on('exit', (code) => { console.log(`governance exited code=${code}`); epg.stop().finally(() => process.exit(code ?? 0)); });
}

main().catch((e) => { console.error('✗ dev-demo-test failed:', e?.message ?? e, e); process.exit(1); });
