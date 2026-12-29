#!/usr/bin/env node
// Pure offline verifier for Wave 4 W4-B test scaffold & documentation PR.
// Refuses any execution / host / build / freeze / merge flags (exit code 2).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  W4B_APPROVAL_REF,
  validateW4bRepositoryScaffold,
} from './w4b-contracts.mjs';

const FORBIDDEN_FLAGS = new Set([
  '--run',
  '--execute',
  '--apply',
  '--host',
  '--ssh',
  '--deploy',
  '--build',
  '--pull',
  '--push',
  '--freeze',
  '--open-window',
  '--merge',
]);

for (const arg of process.argv.slice(2)) {
  if (FORBIDDEN_FLAGS.has(arg)) {
    console.error(`W4B_OFFLINE_SCAFFOLD_REFUSED: forbidden flag '${arg}' (offline test/docs PR ONLY; execution/freeze/build/merge unauthorized)`);
    process.exit(2);
  }
}

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '../../..');

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.isFile()) acc.push(full);
  }
  return acc;
}

const findings = [];
const scaffoldFiles = walk(scriptDir).sort();
for (const file of scaffoldFiles) {
  const rel = relative(repoRoot, file).replace(/\\/g, '/');
  const buf = readFileSync(file);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    findings.push(`bom-detected:${rel}`);
  }
  if (buf.includes(0x0d)) {
    findings.push(`crlf-detected:${rel}`);
  }
  const ext = extname(file);
  if (ext === '.json') {
    try {
      JSON.parse(buf.toString('utf8'));
    } catch (err) {
      findings.push(`json-invalid:${rel}:${err.message}`);
    }
  }
  if (ext === '.mjs') {
    const chk = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (chk.status !== 0) {
      findings.push(`node-check-failed:${rel}:${String(chk.stderr).trim()}`);
    }
  }
}

// Check ops doc LF/no-BOM as well
const opsDocPath = resolve(repoRoot, 'docs/ops/item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md');
try {
  const st = statSync(opsDocPath);
  if (st.isFile()) {
    const buf = readFileSync(opsDocPath);
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) findings.push('bom-detected:ops-doc');
    if (buf.includes(0x0d)) findings.push('crlf-detected:ops-doc');
  }
} catch {
  findings.push('missing:ops-doc');
}

const repoCheck = validateW4bRepositoryScaffold(repoRoot);
findings.push(...repoCheck.reasons);

const ok = findings.length === 0;
console.log(JSON.stringify({
  marker: 'W4B_OFFLINE_SCAFFOLD_NOT_RUN',
  approvalRef: W4B_APPROVAL_REF,
  execution: 'NOT_RUN',
  filesChecked: scaffoldFiles.length,
  ok,
  findings,
}, null, 2));

process.exit(ok ? 0 : 1);
