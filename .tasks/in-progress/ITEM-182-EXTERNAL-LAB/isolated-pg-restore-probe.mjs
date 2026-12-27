// Isolated D4 probe for lab-pg-restore. This is NOT the item 182 LAB stack and NOT a production check.
// Default is dry-run (NOT RUN, no docker). --execute requires LAB182_D4_PROBE_CONFIRM and a local
// Docker daemon. It creates only eaagp-lab182-d4probe-* resources, restores a tiny custom dump,
// then removes those resources. It does not read production, 10.0.6.185, RUN_DIR, or PREP.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PROBE_CONFIRM_ENV = 'LAB182_D4_PROBE_CONFIRM';
export const PROBE_CONFIRM_VALUE = 'ISOLATED-PG-RESTORE-PROBE';
export const PROBE_NETWORK = 'eaagp-lab182-d4probe-net';
export const PROBE_CONTAINER = 'eaagp-lab182-d4probe-pg';
export const PROBE_IMAGE = 'postgres:16';
export const PROBE_DB = 'lab182_probe';
export const PROBE_USER = 'postgres';
export const RESTORE_SHELL = 'exec /usr/bin/pg_restore --no-owner --no-privileges --exit-on-error -d "$PGDATABASE" /tmp/probe.dump';
export const NEGATIVE_ARGV = ['/usr/bin/pg_restore', '--no-owner', '--no-privileges', '--exit-on-error', '/tmp/probe.dump'];

const HERE = dirname(fileURLToPath(import.meta.url));
const BLOCKED_EVIDENCE = ['evidence-20261226', 'evidence-20261227'];
const BLOCKED_HOST = /10\.0\.6\.185|eaagp\.lcetron\.com/;

function parseArgs(argv) {
  const args = { execute: false, evidenceDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--execute') args.execute = true;
    else if (token === '--evidence-dir') {
      args.evidenceDir = argv[i + 1] ?? null;
      i += 1;
    } else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

function redact(text, secret) {
  let out = String(text ?? '');
  if (secret) out = out.split(secret).join('[REDACTED]');
  return out
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_TOKEN]');
}

function docker(args, env) {
  return spawnSync('docker', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
    env: env ? { ...process.env, ...env } : process.env,
  });
}

function sleep(ms) {
  spawnSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`], { windowsHide: true });
}

function plan() {
  return {
    image: PROBE_IMAGE,
    network: PROBE_NETWORK,
    container: PROBE_CONTAINER,
    database: PROBE_DB,
    user: PROBE_USER,
    negativeArgv: NEGATIVE_ARGV,
    restoreShell: RESTORE_SHELL,
    libpqEnvNames: ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'],
    note: 'PGPASSWORD is passed through the docker client environment and is not printed.',
  };
}

function blockedReason() {
  const dockerHost = String(process.env.DOCKER_HOST ?? '');
  const databaseUrl = String(process.env.DATABASE_URL ?? '');
  if (BLOCKED_HOST.test(dockerHost) || BLOCKED_HOST.test(databaseUrl)) {
    return 'refusing: Docker host or DATABASE_URL points at a production address';
  }
  return null;
}

function evidenceAllowed(dir) {
  const text = resolve(dir).replace(/\\/g, '/');
  return !BLOCKED_EVIDENCE.some((name) => text.includes(name));
}

function emit(payload, evidenceDir) {
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (evidenceDir) {
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(resolve(evidenceDir, 'd4-isolated-pg-restore-probe.json'), text, 'utf8');
  }
  process.stdout.write(text);
}

function finish(payload, evidenceDir, code) {
  emit(payload, evidenceDir);
  process.exitCode = code;
}

function cleanup() {
  docker(['rm', '-f', PROBE_CONTAINER]);
  docker(['network', 'rm', PROBE_NETWORK]);
}

function assertOk(result, step, secret) {
  if (result.status === 0) return;
  const message = redact(`${result.stderr ?? ''}\n${result.stdout ?? ''}`, secret).slice(0, 500);
  throw new Error(`${step} failed status=${result.status ?? 'null'} ${message}`);
}

function executeProbe(evidenceDir) {
  const secret = randomBytes(18).toString('base64url');
  cleanup();
  try {
    assertOk(docker(['network', 'create', PROBE_NETWORK]), 'network create', secret);
    assertOk(docker([
      'run', '-d', '--name', PROBE_CONTAINER, '--network', PROBE_NETWORK,
      '--label', 'eaagp.lab182.d4probe=isolated',
      '-e', 'POSTGRES_PASSWORD', '-e', `POSTGRES_DB=${PROBE_DB}`,
      PROBE_IMAGE,
    ], { POSTGRES_PASSWORD: secret }), 'postgres run', secret);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const probe = docker(['exec', PROBE_CONTAINER, 'pg_isready', '-U', PROBE_USER, '-d', PROBE_DB]);
      if (probe.status === 0) {
        ready = true;
        break;
      }
      sleep(2000);
    }
    if (!ready) throw new Error('postgres did not become ready');
    assertOk(docker([
      'exec', PROBE_CONTAINER, 'psql', '-U', PROBE_USER, '-d', PROBE_DB, '-v', 'ON_ERROR_STOP=1',
      '-c', 'CREATE TABLE d4_probe(id integer primary key); INSERT INTO d4_probe(id) VALUES (1);',
    ]), 'seed', secret);
    assertOk(docker([
      'exec', PROBE_CONTAINER, 'pg_dump', '-U', PROBE_USER, '-d', PROBE_DB, '-Fc', '-f', '/tmp/probe.dump',
    ]), 'pg_dump', secret);
    assertOk(docker([
      'exec', PROBE_CONTAINER, 'psql', '-U', PROBE_USER, '-d', PROBE_DB, '-v', 'ON_ERROR_STOP=1',
      '-c', 'DROP TABLE d4_probe;',
    ]), 'drop table', secret);
    const negative = docker(['exec', PROBE_CONTAINER, ...NEGATIVE_ARGV]);
    const negativeText = redact(`${negative.stderr ?? ''}\n${negative.stdout ?? ''}`, secret);
    if (negative.status === 0 || !negativeText.includes('one of -d/--dbname and -f/--file must be specified')) {
      throw new Error(`negative pg_restore without -d did not fail closed status=${negative.status}`);
    }
    const restored = docker([
      'exec', '-e', 'PGHOST', '-e', 'PGPORT', '-e', 'PGUSER', '-e', 'PGPASSWORD', '-e', 'PGDATABASE',
      PROBE_CONTAINER, '/bin/sh', '-eu', '-c', RESTORE_SHELL,
    ], {
      PGHOST: '127.0.0.1',
      PGPORT: '5432',
      PGUSER: PROBE_USER,
      PGPASSWORD: secret,
      PGDATABASE: PROBE_DB,
    });
    if (restored.status !== 0) {
      throw new Error(`pg_restore failed status=${restored.status} ${redact(restored.stderr, secret).slice(0, 400)}`);
    }
    const count = docker([
      'exec', PROBE_CONTAINER, 'psql', '-U', PROBE_USER, '-d', PROBE_DB, '-tA',
      '-c', 'SELECT count(*) FROM d4_probe;',
    ]);
    assertOk(count, 'count', secret);
    const rows = String(count.stdout ?? '').trim();
    if (rows !== '1') throw new Error(`restored row count ${rows} != 1`);
    return {
      measured: true,
      runStatus: 'ISOLATED_PROBE_PASS',
      negativeExitNonZero: true,
      restoreExitCode: 0,
      restoredRowCount: 1,
      claim: { notItem182Verified: true, notProduction: true, notM4Pass: true, notAdmission: true },
    };
  } finally {
    cleanup();
  }
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    finish({ runStatus: 'NOT RUN', measured: false, error: error.message }, null, 2);
    return;
  }
  if (args.evidenceDir && !evidenceAllowed(args.evidenceDir)) {
    finish({
      runStatus: 'NOT RUN',
      measured: false,
      error: 'refusing to write evidence into a historical evidence directory',
    }, null, 2);
    return;
  }
  const base = {
    label: 'LAB182-D4-ISOLATED-PROBE',
    measured: false,
    plan: plan(),
    script: HERE.replace(/\\/g, '/'),
    claim: { notItem182Verified: true, notProduction: true, notM4Pass: true, notAdmission: true },
  };
  if (!args.execute) {
    finish({ ...base, runStatus: 'NOT RUN', mode: 'dry-run' }, args.evidenceDir, 0);
    return;
  }
  if (String(process.env[PROBE_CONFIRM_ENV] ?? '') !== PROBE_CONFIRM_VALUE) {
    finish({ ...base, runStatus: 'NOT RUN', error: `refusing: set ${PROBE_CONFIRM_ENV}` }, args.evidenceDir, 2);
    return;
  }
  const blocked = blockedReason();
  if (blocked) {
    finish({ ...base, runStatus: 'NOT RUN', error: blocked }, args.evidenceDir, 2);
    return;
  }
  const version = docker(['version', '--format', '{{.Server.Version}}']);
  if (version.status !== 0 || !String(version.stdout ?? '').trim()) {
    finish({
      ...base,
      runStatus: 'NOT RUN',
      error: 'docker daemon is not available; isolated pg_restore was not measured',
    }, args.evidenceDir, 2);
    return;
  }
  try {
    const result = executeProbe(args.evidenceDir);
    finish({ ...base, ...result, dockerServerPresent: true }, args.evidenceDir, 0);
  } catch (error) {
    finish({
      ...base,
      runStatus: 'ISOLATED_PROBE_FAIL',
      measured: true,
      error: redact(error.message, null).slice(0, 500),
    }, args.evidenceDir, 1);
  }
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
