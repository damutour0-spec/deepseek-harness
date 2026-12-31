// Hermetic browser regression: isolated PostgreSQL + governance + API fixture + Chrome.
// No existing database, governance process, formal TaskRun, DSH installation or model call is used.
import './assert-node-runtime.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres, { freePort } from '../test/embedded-pg-lifecycle.mjs';
import { Client } from 'pg';
import { migrations } from '../db/migrations.mjs';

const governanceDir = fileURLToPath(new URL('..', import.meta.url));
const rootDir = resolve(governanceDir, '..');
const consoleDir = resolve(rootDir, 'console');
let pgPort = Number(process.env.TEST_UI_PG_PORT ?? 0);
const governancePort = Number(process.env.TEST_UI_GOV_PORT ?? 3000);
const uiPort = Number(process.env.UI_TEST_PORT ?? 7173);
const databaseDir = resolve(governanceDir, `.pgdata-test-ui-${process.pid}`);
const apiOrigin = `http://127.0.0.1:${governancePort}`;
const reportPath = resolve(rootDir, '.runtime', 'ui-asset-production-fixture.json');
const db = { database: 'mfg_governance_ui_test', user: 'mfg', password: 'mfg' };
const sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
let epg;
let governance;

async function stopProcess(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else child.kill('SIGTERM');
  await Promise.race([exited, sleep(5000)]);
}

async function run(script, env = {}) {
  const child = spawn(process.execPath, [script], {
    cwd: consoleDir,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
  const [code] = await once(child, 'exit');
  if (code !== 0) throw new Error(`${script} failed with exit code ${code}`);
}

async function waitForGovernance() {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (governance.exitCode !== null || governance.signalCode !== null) throw new Error(`Governance exited before healthz: code=${governance.exitCode}, signal=${governance.signalCode}`);
    try {
      const response = await fetch(`${apiOrigin}/healthz`);
      if (response.ok) return;
    } catch {}
    await sleep(300);
  }
  throw new Error('Governance healthz timeout');
}

async function main() {
  const occupied = await fetch(`${apiOrigin}/healthz`, { signal: AbortSignal.timeout(1500) }).catch(() => null);
  if (occupied) throw new Error(`TEST_UI_GOV_PORT ${governancePort} is already serving HTTP; choose a free port for isolated UI tests`);

  if (!pgPort) pgPort = await freePort();
  epg = new EmbeddedPostgres({ databaseDir, user: db.user, password: db.password, port: pgPort, persistent: false });
  console.log(`[UI 1/5] Starting isolated PostgreSQL on ${pgPort}...`);
  await epg.initialise();
  await epg.start();
  pgPort = epg.options.port;
  await epg.createDatabase(db.database);

  console.log('[UI 2/5] Applying all migrations...');
  const client = epg.track(new Client({ host: 'localhost', port: pgPort, user: db.user, password: db.password, database: db.database }));
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
  await client.end();

  console.log(`[UI 3/5] Starting isolated governance on ${governancePort}...`);
  governance = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/index.ts'], {
    cwd: governanceDir,
    env: {
      ...process.env,
      DATABASE_URL: `postgres://${db.user}:${db.password}@localhost:${pgPort}/${db.database}`,
      PORT: String(governancePort), AUTH_DISABLED: 'true', NATS_URL: 'nats://localhost:54224',
    },
    stdio: 'inherit',
  });
  await waitForGovernance();

  console.log('[UI 4/5] Creating browser-test lineage through real APIs...');
  const fixture = spawn(process.execPath, ['scripts/ui-fixture.mjs', reportPath], {
    cwd: governanceDir,
    env: {
      ...process.env,
      CONTROL_PLANE: apiOrigin,
      DATABASE_URL: `postgres://${db.user}:${db.password}@127.0.0.1:${pgPort}/${db.database}`,
    },
    stdio: 'inherit',
  });
  const [fixtureCode] = await once(fixture, 'exit');
  if (fixtureCode !== 0) throw new Error(`UI fixture failed with exit code ${fixtureCode}`);
  const fixtureReport = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (!fixtureReport.ok || !fixtureReport.taskRunId) throw new Error('UI fixture report is incomplete');

  console.log('[UI 5/5] Running all browser regression suites...');
  const env = {
    ...process.env,
    API_ORIGIN: apiOrigin,
    GOVERNANCE_API_URL: apiOrigin,
    CONTROL_PLANE: apiOrigin,
    UI_TEST_PORT: String(uiPort),
    ASSET_PRODUCTION_REPORT: reportPath,
    TASK_RUN_ID: fixtureReport.taskRunId,
  };
  for (const script of [
    'scripts/validate-ui.mjs',
    'scripts/validate-assets.mjs',
    'scripts/validate-asset-production.mjs',
    'scripts/validate-role-package-studio.mjs',
    'scripts/validate-studios-ui.mjs',
    'scripts/validate-context-ui.mjs',
    'scripts/validate-context-snapshot-ui.mjs',
  ]) await run(script, env);

  // PR-B Phase 2：真实双 Origin Chrome E2E（UI-B-05..07 + Widget GET Origin 收紧）
  console.log('\n[UI 5b/5] Running PR-B Phase 2 real dual-origin browser suite (UI-B-05..07)...');
  const prbDualOrigin = spawn(process.execPath, ['--import', 'tsx', 'scripts/test-prb-dual-origin-ui.mjs'], {
    cwd: governanceDir,
    env: {
      ...process.env,
      PRB_UI_DATABASE_URL: `postgres://${db.user}:${db.password}@127.0.0.1:${pgPort}/${db.database}`,
    },
    stdio: 'inherit',
  });
  const [prbCode] = await once(prbDualOrigin, 'exit');
  if (prbCode !== 0) throw new Error(`scripts/test-prb-dual-origin-ui.mjs failed with exit code ${prbCode}`);
}

let failed = false;
let failure;
try {
  await main();
} catch (error) {
  failed = true;
  failure = error;
} finally {
  await stopProcess(governance);
  if (epg) await epg.stop().catch(() => {});
  await rm(databaseDir, { recursive: true, force: true }).catch(() => {});
}
if (failed) {
  console.error('\n✗ Hermetic UI regression failed:', failure instanceof Error ? failure.stack : String(failure));
  // embedded-postgres 的 async-exit-hook 会在 beforeExit 中将 exitCode 恢复为 0。
  // 所有清理已完成后显式退出，避免失败被误报为成功。
  process.exit(1);
} else {
  console.log('\n✓ Hermetic UI regression suites passed');
}
