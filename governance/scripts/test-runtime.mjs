// Isolated runtime regression: embedded Postgres + all migrations + governance + smoke suites.
// No Docker, existing database, NATS, or long-lived process is required.
import './assert-node-runtime.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres, { freePort } from '../test/embedded-pg-lifecycle.mjs';
import { Client } from 'pg';

let PG_PORT = Number(process.env.TEST_PG_PORT ?? 0);
const GOV_PORT = Number(process.env.TEST_GOV_PORT ?? 3100);
const DB = 'mfg_governance_test';
const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const BASE_URL = `http://localhost:${GOV_PORT}`;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealthz(child, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`governance exited before healthz (code=${child.exitCode}, signal=${child.signalCode}); see the startup error above`);
    }
    try {
      const response = await fetch(`${BASE_URL}/healthz`);
      if (response.ok) return;
    } catch {
      // Service is still starting.
    }
    await wait(300);
  }
  throw new Error('governance healthz timeout');
}

function runScript(path) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path], {
      env: {
        ...process.env,
        BASE_URL,
        DATABASE_URL: `postgres://${DB_USER}:${DB_PASS}@127.0.0.1:${PG_PORT}/${DB}`,
      },
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

async function main() {
  if (!PG_PORT) PG_PORT = await freePort();
  const epg = new EmbeddedPostgres({
    databaseDir: `./.pgdata-test-runtime-${process.pid}`,
    user: DB_USER,
    password: DB_PASS,
    port: PG_PORT,
    persistent: false,
  });
  let governance;

  try {
    console.log('[1/4] Starting isolated PostgreSQL...');
    await epg.initialise();
    await epg.start();
    PG_PORT = epg.options.port;
    await epg.createDatabase(DB);

    console.log('[2/4] Applying all database migrations...');
    const client = epg.track(new Client({ host: 'localhost', port: PG_PORT, user: DB_USER, password: DB_PASS, database: DB }));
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

    console.log('[3/4] Starting governance service...');
    governance = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/index.ts'], {
      env: {
        ...process.env,
        DATABASE_URL: `postgres://${DB_USER}:${DB_PASS}@localhost:${PG_PORT}/${DB}`,
        PORT: String(GOV_PORT),
        AUTH_DISABLED: 'true',
        NATS_URL: 'nats://localhost:54222',
      },
      stdio: 'inherit',
    });
    await waitForHealthz(governance);

    console.log('[4/4] Running runtime regression suites...');
    for (const script of ['scripts/asset-production-smoke.mjs', 'scripts/domain-studios-smoke.mjs', 'scripts/context-studio-smoke.mjs', 'scripts/chain-smoke.mjs', 'scripts/fleet-smoke.mjs']) {
      const code = await runScript(script);
      if (code !== 0) throw new Error(`${script} failed with exit code ${code}`);
    }
    return 0;
  } finally {
    if (governance && governance.exitCode === null && !governance.killed) {
      const exited = once(governance, 'exit');
      governance.kill();
      await Promise.race([exited, wait(5000)]);
    }
    await epg.stop().catch(() => {});
  }
}

main()
  .then((code) => {
    console.log('\n✓ Runtime regression suites passed');
    process.exit(code);
  })
  .catch((error) => {
    console.error('\n✗ Runtime regression failed:', error instanceof Error ? error.stack : error);
    process.exit(1);
  });
