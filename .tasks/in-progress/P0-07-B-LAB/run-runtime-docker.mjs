// Equivalent of governance/scripts/test-runtime.mjs for this Windows host.
// The official script always calls embedded initdb, which cannot create its
// data directory for the current non-ASCII Windows user. This runner keeps
// the same migrations, governance env, and five smoke scripts, and points
// them at a throwaway Postgres the caller already started.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createWriteStream, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOV = join(HERE, '..', '..', '..', 'governance');
const require = createRequire(join(GOV, 'package.json'));
const { Client } = require('pg');

const DATABASE_URL = process.env.P007B_RUNTIME_DATABASE_URL;
const PORT = process.env.P007B_RUNTIME_PORT || '3217';
const BASE_URL = `http://127.0.0.1:${PORT}`;
if (!DATABASE_URL) {
  console.error('P007B_RUNTIME_DATABASE_URL is required');
  process.exit(1);
}

const SCRIPTS = [
  'scripts/asset-production-smoke.mjs',
  'scripts/domain-studios-smoke.mjs',
  'scripts/context-studio-smoke.mjs',
  'scripts/chain-smoke.mjs',
  'scripts/fleet-smoke.mjs',
];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function applyMigrations() {
  const { migrations, ensureEaagpAppRole } = await import(pathToFileURL(join(GOV, 'db/migrations.mjs')).href);
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(join(GOV, 'db', file), 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  await client.end();
  return migrations.length;
}

async function waitForHealthz(child) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`governance exited before healthz (code=${child.exitCode})`);
    try {
      const response = await fetch(`${BASE_URL}/healthz`);
      if (response.ok) return;
    } catch {
      // still starting
    }
    await wait(300);
  }
  throw new Error('governance healthz timeout');
}

function runScript(path) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path], {
      cwd: GOV,
      env: { ...process.env, BASE_URL, DATABASE_URL },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; process.stdout.write(chunk); });
    child.stderr.on('data', (chunk) => { out += chunk; process.stderr.write(chunk); });
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code: code ?? 1, out }));
  });
}

const summary = { migrations: 0, scripts: [] };
let governance;
try {
  summary.migrations = await applyMigrations();
  const govLog = createWriteStream(join(HERE, 'evidence', 'runtime-governance.log'));
  governance = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/index.ts'], {
    cwd: GOV,
    env: {
      ...process.env,
      DATABASE_URL,
      PORT,
      AUTH_DISABLED: 'true',
      NATS_URL: 'nats://localhost:54222',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  governance.stdout.pipe(govLog);
  governance.stderr.pipe(govLog);
  await waitForHealthz(governance);
  for (const script of SCRIPTS) {
    const result = await runScript(script);
    summary.scripts.push({ script, code: result.code, tail: result.out.trim().split(/\r?\n/).slice(-3) });
    if (result.code !== 0) throw new Error(`${script} failed with exit code ${result.code}`);
  }
  writeFileSync(join(HERE, 'evidence', 'runtime-docker-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log('\nruntime docker equivalent passed');
} finally {
  if (governance && governance.exitCode === null && !governance.killed) {
    const exited = once(governance, 'exit');
    governance.kill();
    await Promise.race([exited, wait(5000)]);
  }
}
