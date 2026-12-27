// Local dry-run record for the D4 probe. This file does not start containers.
// The measured path is isolated-pg-restore-remote-probe.sh, and only after B forwards an A/C Go.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RESTORE_SHELL = 'exec /usr/bin/pg_restore --no-owner --no-privileges --exit-on-error -d "$PGDATABASE" /backup/current-20261225.dump';

const HERE = dirname(fileURLToPath(import.meta.url));
const BLOCKED_EVIDENCE = ['evidence-20261226', 'evidence-20261227'];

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

function plan() {
  return {
    remoteScript: 'isolated-pg-restore-remote-probe.sh',
    project: 'eaagp-pgrestore-test-20261227',
    root: '/tmp/eaagp-pgrestore-test-20261227',
    restoreShell: RESTORE_SHELL,
    note: 'This process does not start containers. B/ops runs the remote compose script after an explicit A/C Go.',
  };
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
  finish({
    ...base,
    runStatus: 'NOT RUN',
    error: 'measured restore is isolated-pg-restore-remote-probe.sh and waits for an explicit A/C Go',
  }, args.evidenceDir, 2);
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
