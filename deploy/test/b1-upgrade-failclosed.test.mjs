// Behavioral fail-closed preflight tests for the controlled node upgrade script.
//
// These tests only invoke the script in DRY-RUN mode (never -Apply) against
// isolated temporary fixture directories. They never touch a node, scheduled
// task, service, backup directory or production path. The approved LF1 target
// zip is supplied through ITEM117_APPROVED_TARGET_ZIP (CI rebuilds it from the
// frozen ed05033 source; local runs can point at the frozen evidence zip).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readZip } from '../pkg/lib/zip.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'node', 'b-1-node-upgrade.ps1');
const APPROVED_ZIP = process.env.ITEM117_APPROVED_TARGET_ZIP || '';
const TARGET_VERSION = '1.0.0-p1-26-item117-lf1';
const TARGET_SHA = '782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0';
const PS = process.env.ITEM117_PS || (process.platform === 'win32' ? 'powershell.exe' : 'pwsh');
const PS_BASE_ARGS = process.platform === 'win32'
  ? ['-NoProfile', '-ExecutionPolicy', 'Bypass']
  : ['-NoProfile'];

const tempDirs = [];
function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const HAS_PS = (() => {
  const probe = spawnSync(PS, [...PS_BASE_ARGS, '-Command', 'exit 0'], { encoding: 'utf8' });
  return probe.status === 0 && !probe.error;
})();
const skipReason = !HAS_PS
  ? `${PS} not available`
  : (!APPROVED_ZIP || !existsSync(APPROVED_ZIP) ? 'ITEM117_APPROVED_TARGET_ZIP not set/not found' : false);

function extractApprovedZip(dest) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readZip(readFileSync(APPROVED_ZIP))) {
    const abs = join(dest, ...entry.name.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, entry.data);
  }
}

function makeInstallRoot() {
  const root = makeTempDir('b1-upgrade-install-');
  mkdirSync(join(root, 'node-agent'), { recursive: true });
  mkdirSync(join(root, 'bundles'), { recursive: true });
  mkdirSync(join(root, 'secrets'), { recursive: true });
  return root;
}

function baseArgs(extractRoot, installRoot, zipPath) {
  return [
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-ExtractRoot', extractRoot,
    '-ZipPath', zipPath,
    '-InstallRoot', installRoot,
    '-ResidentEnv', join(installRoot, 'secrets', 'resident.env'),
    '-ExpectedVersion', TARGET_VERSION,
    '-ExpectedFileCount', '72',
    '-ExpectedZipSha256', TARGET_SHA,
  ];
}

function runScript(args) {
  return spawnSync(PS, args, { encoding: 'utf8', timeout: 120000 });
}

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

test('approved LF1 zip + extracted payload passes dry-run preflight without writes', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-extract-ok-');
  extractApprovedZip(extract);
  const install = makeInstallRoot();
  const result = runScript(baseArgs(extract, install, APPROVED_ZIP));
  const out = outputOf(result);
  assert.equal(result.status, 0, out);
  assert.match(out, /FROZEN_IDENTITY_OK version=1\.0\.0-p1-26-item117-lf1 fileCount=72/);
  assert.match(out, /ZIP_PAYLOAD_RAW_MATCH=72\/72/);
  assert.match(out, /EXTRACT_MANIFEST_RAW_MATCH=72\/72/);
  assert.match(out, /EOL_STATS crlf=0 loneCr=0 binaryFiles=0/);
  assert.match(out, /DRY-RUN: preflight passed/);
  assert.equal(existsSync(join(install, 'backups')), false);
});

test('missing frozen identity inputs fail closed before any action', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-extract-missing-id-');
  extractApprovedZip(extract);
  const install = makeInstallRoot();
  const result = runScript([
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-ExtractRoot', extract,
    '-InstallRoot', install,
    '-ResidentEnv', join(install, 'secrets', 'resident.env'),
  ]);
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /MISSING_FROZEN_IDENTITY_INPUTS/);
  assert.equal(existsSync(join(install, 'backups')), false);
});

test('tampered zip sha fails closed', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-extract-bad-zip-');
  extractApprovedZip(extract);
  const install = makeInstallRoot();
  const badZip = join(makeTempDir('b1-bad-zip-'), 'target.zip');
  const bytes = Buffer.from(readFileSync(APPROVED_ZIP));
  bytes[bytes.length - 1] ^= 0xFF;
  writeFileSync(badZip, bytes);
  const result = runScript(baseArgs(extract, install, badZip));
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /ZIP_SHA256_MISMATCH/);
});

test('tampered ExtractRoot payload file fails closed', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-extract-bad-file-');
  extractApprovedZip(extract);
  const install = makeInstallRoot();
  const targetFile = join(extract, 'node-agent', 'README.md');
  const original = readFileSync(targetFile);
  const tampered = Buffer.from(original);
  tampered[0] = tampered[0] === 0x2F ? 0x21 : 0x2F;
  writeFileSync(targetFile, tampered);
  const result = runScript(baseArgs(extract, install, APPROVED_ZIP));
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /PAYLOAD_SHA256_MISMATCH node-agent\/README\.md/);
});

test('tampered manifest payloadDigest fails closed', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-extract-bad-digest-');
  extractApprovedZip(extract);
  const install = makeInstallRoot();
  const manifestPath = join(extract, 'MANIFEST.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.payloadDigest = `sha256:${'0'.repeat(64)}`;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const result = runScript(baseArgs(extract, install, APPROVED_ZIP));
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /MANIFEST_PAYLOAD_DIGEST_MISMATCH/);
});

test('decoupled ExtractRoot manifest (different bytes from approved zip) fails closed', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-extract-bad-manifest-');
  extractApprovedZip(extract);
  const install = makeInstallRoot();
  const manifestPath = join(extract, 'MANIFEST.json');
  const text = readFileSync(manifestPath, 'utf8');
  writeFileSync(manifestPath, text.replace(/\n/g, '\r\n'));
  const result = runScript(baseArgs(extract, install, APPROVED_ZIP));
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /EXTRACT_MANIFEST_(SIZE_MISMATCH|SHA256_MISMATCH|MISMATCH_ZIP_INTERNAL)/);
});

test('AllowCrlf requires an explicit approval reference', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-extract-allow-crlf-');
  extractApprovedZip(extract);
  const install = makeInstallRoot();
  const args = baseArgs(extract, install, APPROVED_ZIP);
  args.push('-AllowCrlf');
  const result = runScript(args);
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /ALLOW_CRLF_REQUIRES_APPROVAL_REF/);
});
