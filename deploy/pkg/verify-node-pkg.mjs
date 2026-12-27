#!/usr/bin/env node
// EAAGP node package verifier (P1-8b).
//
// Offline verification of a built package; safe to run on the build host or on a node before
// deployment. It never executes package content and never prints file bodies.
//   node deploy/pkg/verify-node-pkg.mjs <zip> [--manifest <sibling manifest>] [--json]
//
// Checks:
//   1. archive is readable and has no duplicate entries;
//   2. MANIFEST.json exists and its `payloadDigest` matches the file list;
//   3. every payload file is present with the exact size and sha256;
//   4. no unexpected entries, no credential-like file names, no secret patterns in text;
//   5. every entry uses the fixed 1980-01-01 timestamp / no extra fields (reproducibility);
//   6. when the sibling <zip>.manifest.json is present, its archive sha256/size match.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readZip, sha256Hex, FIXED_DOS_DATE, FIXED_DOS_TIME } from './lib/zip.mjs';
import { isDeniedFileName, looksLikeText, scanText } from './lib/secrets.mjs';

function parseArgs(argv) {
  const options = { zip: '', manifest: '', json: false };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--manifest') options.manifest = argv[++i] ?? '';
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else rest.push(arg);
  }
  if (!options.zip && rest.length > 0) options.zip = rest[0];
  return options;
}

export function verifyNodePackage(input = {}) {
  const options = { zip: input.zip || '', manifest: input.manifest || '', json: Boolean(input.json) };
  const zipPath = resolve(options.zip);
  const checks = [];
  const fail = (id, detail) => checks.push({ id, ok: false, detail });
  const pass = (id, detail) => checks.push({ id, ok: true, detail });

  if (!existsSync(zipPath)) {
    fail('archive-exists', `not found: ${zipPath}`);
    return finish(checks, null);
  }

  const buffer = readFileSync(zipPath);
  const zipSha256 = sha256Hex(buffer);
  let entries;
  try {
    entries = readZip(buffer);
    pass('archive-readable', `${entries.length} entries, sha256=${zipSha256}`);
  } catch (error) {
    fail('archive-readable', error.message);
    return finish(checks, { zipSha256 });
  }

  const byName = new Map();
  for (const entry of entries) {
    if (byName.has(entry.name)) fail('no-duplicate-entries', `duplicate: ${entry.name}`);
    byName.set(entry.name, entry);
  }
  if (!checks.some((c) => c.id === 'no-duplicate-entries' && !c.ok)) pass('no-duplicate-entries', `${entries.length} unique entries`);

  const manifestEntry = byName.get('MANIFEST.json');
  if (!manifestEntry) {
    fail('manifest-present', 'MANIFEST.json missing');
    return finish(checks, { zipSha256 });
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.data.toString('utf8'));
    pass('manifest-present', `schemaVersion=${manifest.schemaVersion} version=${manifest.package?.version}`);
  } catch (error) {
    fail('manifest-present', `MANIFEST.json is not valid JSON: ${error.message}`);
    return finish(checks, { zipSha256 });
  }

  const files = Array.isArray(manifest.files) ? manifest.files : [];
  if (manifest.schemaVersion !== 'eaagp.node-pkg-manifest/v1') fail('manifest-schema', `unexpected schemaVersion ${manifest.schemaVersion}`);
  else pass('manifest-schema', manifest.schemaVersion);
  if (manifest.fileCount === files.length) pass('manifest-file-count', `${files.length} files`);
  else fail('manifest-file-count', `manifest.fileCount=${manifest.fileCount} but files.length=${files.length}`);
  if (byName.has('INSTALL.txt')) pass('install-present', 'INSTALL.txt present');
  else fail('install-present', 'INSTALL.txt missing');

  const expected = new Set(files.map((file) => file.path));
  expected.add('INSTALL.txt');
  expected.add('MANIFEST.json');
  const extras = [...byName.keys()].filter((name) => !expected.has(name));
  if (extras.length > 0) fail('no-extra-entries', `unexpected: ${extras.join(', ')}`);
  else pass('no-extra-entries', 'archive contains exactly the manifest payload');

  const missing = [];
  const mismatched = [];
  for (const file of files) {
    const entry = byName.get(file.path);
    if (!entry) { missing.push(file.path); continue; }
    if (entry.size !== file.size || sha256Hex(entry.data) !== file.sha256) mismatched.push(file.path);
  }
  if (missing.length > 0) fail('payload-present', `missing: ${missing.join(', ')}`);
  else pass('payload-present', `${files.length} payload files present`);
  if (mismatched.length > 0) fail('payload-digest', `size/sha256 mismatch: ${mismatched.join(', ')}`);
  else pass('payload-digest', `${files.length} files match size+sha256`);

  const digestInput = files.map((file) => `${file.path}\t${file.size}\t${file.sha256}\n`).join('');
  const recomputed = `sha256:${sha256Hex(Buffer.from(digestInput, 'utf8'))}`;
  if (recomputed !== manifest.payloadDigest) fail('manifest-payload-digest', `expected ${manifest.payloadDigest}, got ${recomputed}`);
  else pass('manifest-payload-digest', recomputed);

  const deterministic = entries.filter((entry) => entry.dosDate !== FIXED_DOS_DATE || entry.dosTime !== FIXED_DOS_TIME || entry.extraLength !== 0);
  if (deterministic.length > 0) fail('deterministic-archive', `non-fixed metadata: ${deterministic.map((e) => e.name).join(', ')}`);
  else pass('deterministic-archive', 'fixed 1980-01-01 timestamp, no extra fields');

  const denied = entries.filter((entry) => isDeniedFileName(entry.name)).map((entry) => entry.name);
  if (denied.length > 0) fail('no-credential-files', denied.join(', '));
  else pass('no-credential-files', 'no .jwt/.pem/.key/.p12/.env/backup entries');

  const findings = [];
  for (const entry of entries) {
    if (entry.name === 'MANIFEST.json' || isDeniedFileName(entry.name)) continue;
    if (!looksLikeText(entry.data)) continue;
    findings.push(...scanText(entry.name, entry.data.toString('utf8')));
  }
  if (findings.length > 0) {
    fail('no-secret-content', findings.map((f) => `${f.file}:${f.line} (${f.pattern})`).join(', '));
  } else {
    pass('no-secret-content', `${entries.length} entries scanned, 0 findings`);
  }

  const sibling = options.manifest ? resolve(options.manifest) : join(dirname(zipPath), `${basename(zipPath, '.zip')}.manifest.json`);
  if (existsSync(sibling)) {
    try {
      const archiveManifest = JSON.parse(readFileSync(sibling, 'utf8'));
      const archive = archiveManifest.archive ?? {};
      if (archive.sha256 === zipSha256 && archive.size === buffer.length) {
        pass('sibling-manifest', `archive sha256/size match ${basename(sibling)}`);
      } else {
        fail('sibling-manifest', 'archive sha256/size do not match sibling manifest');
      }
      const siblingFiles = (archiveManifest.files ?? []).map((file) => `${file.path}\t${file.size}\t${file.sha256}`).join('\n');
      const embeddedFiles = files.map((file) => `${file.path}\t${file.size}\t${file.sha256}`).join('\n');
      if (siblingFiles === embeddedFiles) pass('sibling-manifest-payload', 'file list matches embedded manifest');
      else fail('sibling-manifest-payload', 'file list differs from embedded manifest');
    } catch (error) {
      fail('sibling-manifest', `unreadable sibling manifest: ${error.message}`);
    }
  } else {
    pass('sibling-manifest', 'not present (embedded manifest only)');
  }

  return finish(checks, { zipSha256, zipSize: buffer.length, version: manifest.package?.version, fileCount: manifest.fileCount });
}

function finish(checks, summary) {
  const failed = checks.filter((check) => !check.ok);
  return { ok: failed.length === 0, ...(summary ?? {}), checks };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || !options.zip) {
    console.log('Usage: node deploy/pkg/verify-node-pkg.mjs <zip> [--manifest <sibling manifest>] [--json]');
    process.exit(options.help ? 0 : 2);
  }
  const result = verifyNodePackage(options);
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const check of result.checks) console.log(`  [${check.ok ? 'PASS' : 'FAIL'}] ${check.id}: ${check.detail}`);
    const failed = result.checks.filter((check) => !check.ok).length;
    console.log(failed === 0 ? 'verify-node-pkg: PASS' : `verify-node-pkg: FAIL (${failed} check(s))`);
  }
  process.exit(result.ok ? 0 : 1);
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  const invoked = resolve(process.argv[1]);
  const modulePath = resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32'
    ? invoked.toLowerCase() === modulePath.toLowerCase()
    : invoked === modulePath;
}

if (isDirectInvocation()) main();
