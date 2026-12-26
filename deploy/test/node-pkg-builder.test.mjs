// Item 117 C1: deterministic LF re-freeze tests for the node package builder.
//
// Covers:
//   - text EOL normalization (CRLF / CR -> LF) and binary preservation;
//   - deterministic output across repeated builds and across CRLF/LF checkouts;
//   - MANIFEST raw size/sha256/payloadDigest consistency with ZIP entry bytes;
//   - verify-node-pkg 15/15 checks on the produced package.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BUNDLE_DIRS,
  NODE_AGENT_FILES,
  buildNodePackage,
} from '../pkg/build-node-pkg.mjs';
import { normalizePayloadBuffer } from '../pkg/lib/eol.mjs';
import { readZip, sha256Hex } from '../pkg/lib/zip.mjs';
import { verifyNodePackage } from '../pkg/verify-node-pkg.mjs';

const tempDirs = [];
const BUILDER_CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'pkg', 'build-node-pkg.mjs');
function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function writeTree(root, entries) {
  for (const [rel, data] of Object.entries(entries)) {
    const abs = join(root, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, data);
  }
}

function makeFixture(root, eol) {
  const nl = eol === 'crlf' ? '\r\n' : '\n';
  const entries = {};
  for (const rel of NODE_AGENT_FILES) {
    const content = rel === 'package.json'
      ? `${JSON.stringify({ name: '@mfg/node-agent', version: '9.9.9-fixture', engines: { node: '>=18' } }, null, 2)}${nl}`
      : `// synthetic fixture ${rel}${nl}second line${nl}`;
    entries[`node-agent/${rel}`] = Buffer.from(content, 'utf8');
  }
  for (const dir of BUNDLE_DIRS) {
    entries[`bundles/${dir}/package.json`] = Buffer.from(`{"name":"@mfg/${dir}","version":"1.0.0"}${nl}`, 'utf8');
  }
  entries['bundles/permission-pep/README.md'] = Buffer.from(`# permission-pep${nl}line two${nl}`, 'utf8');
  const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x0d, 0x0a, 0xff, 0xfe, 0x41]);
  entries['bundles/permission-pep/blob.bin'] = binary;
  writeTree(root, entries);
  return binary;
}

test('normalizePayloadBuffer converts CRLF/CR text to LF and preserves UTF-8', () => {
  const crlf = normalizePayloadBuffer(Buffer.from('line1\r\n中文\r\nline3', 'utf8'));
  assert.equal(crlf.kind, 'text');
  assert.equal(crlf.changed, true);
  assert.equal(crlf.crlf, 2);
  assert.equal(crlf.data.toString('utf8'), 'line1\n中文\nline3');

  const mixed = normalizePayloadBuffer(Buffer.from('a\rb\r\nc\n', 'utf8'));
  assert.equal(mixed.kind, 'text');
  assert.equal(mixed.crlf, 1);
  assert.equal(mixed.loneCr, 1);
  assert.equal(mixed.data.toString('utf8'), 'a\nb\nc\n');

  const lfOnly = normalizePayloadBuffer(Buffer.from('already\nlf\n', 'utf8'));
  assert.equal(lfOnly.kind, 'text');
  assert.equal(lfOnly.changed, false);
  assert.equal(lfOnly.data.toString('utf8'), 'already\nlf\n');

  const twice = normalizePayloadBuffer(crlf.data);
  assert.equal(twice.kind, 'text');
  assert.equal(twice.changed, false);
  assert.equal(twice.data.toString('utf8'), crlf.data.toString('utf8'));
});

test('normalizePayloadBuffer preserves binary buffers byte-for-byte', () => {
  const withNul = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x00, 0x0d, 0x0a]);
  const resultNul = normalizePayloadBuffer(withNul);
  assert.equal(resultNul.kind, 'binary');
  assert.equal(resultNul.changed, false);
  assert.equal(Buffer.compare(resultNul.data, withNul), 0);

  const invalidUtf8 = Buffer.from([0xff, 0x0d, 0x0a, 0xfe, 0x0d, 0x0a]);
  const resultInvalid = normalizePayloadBuffer(invalidUtf8);
  assert.equal(resultInvalid.kind, 'binary');
  assert.equal(resultInvalid.changed, false);
  assert.equal(Buffer.compare(resultInvalid.data, invalidUtf8), 0);
});

test('builder normalizes text to LF, preserves binary, and keeps MANIFEST raw-consistent', () => {
  const sourceRoot = makeTempDir('node-pkg-src-');
  const outDir = makeTempDir('node-pkg-out-');
  const binary = makeFixture(sourceRoot, 'crlf');
  const result = buildNodePackage({
    sourceDir: sourceRoot,
    outDir,
    version: '9.9.9-fixture-lf1',
  });

  assert.equal(result.summary.ok, true);
  assert.equal(result.summary.secretFindings, 0);
  assert.equal(result.summary.eol.binaryFiles, 1);
  assert.ok(result.summary.eol.normalizedFiles > 0);
  assert.equal(result.manifest.build.eolNormalization, 'utf8-text-lf-binary-preserved');

  const entries = readZip(result.zipBuffer);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const embeddedManifest = JSON.parse(byName.get('MANIFEST.json').data.toString('utf8'));
  assert.deepEqual(embeddedManifest, JSON.parse(JSON.stringify(result.manifest)));
  assert.equal(byName.get('MANIFEST.json').data.includes(13), false);
  assert.equal(byName.get('INSTALL.txt').data.includes(13), false);

  const readmeEntry = byName.get('node-agent/README.md');
  assert.equal(readmeEntry.data.includes(13), false);
  assert.match(readmeEntry.data.toString('utf8'), /^\/\/ synthetic fixture README\.md\nsecond line\n$/);
  const blobEntry = byName.get('bundles/permission-pep/blob.bin');
  assert.equal(Buffer.compare(blobEntry.data, binary), 0);

  for (const file of embeddedManifest.files) {
    const entry = byName.get(file.path);
    assert.ok(entry, `missing zip entry ${file.path}`);
    assert.equal(file.size, entry.data.length, `size ${file.path}`);
    assert.equal(file.sha256, sha256Hex(entry.data), `sha256 ${file.path}`);
  }
  const digestText = embeddedManifest.files
    .map((file) => `${file.path}\t${file.size}\t${file.sha256}\n`)
    .join('');
  const recomputed = `sha256:${sha256Hex(Buffer.from(digestText, 'utf8'))}`;
  assert.equal(recomputed, embeddedManifest.payloadDigest);
  assert.equal(recomputed, result.summary.payloadDigest);

  const verified = verifyNodePackage({ zip: result.zipPath });
  assert.equal(verified.ok, true);
  assert.equal(verified.checks.length, 15);
  assert.equal(verified.checks.every((check) => check.ok), true);
  assert.equal(verified.zipSha256, result.summary.zipSha256);
});

test('builder output is deterministic and independent of CRLF vs LF checkout', () => {
  const crlfRoot = makeTempDir('node-pkg-crlf-');
  const lfRoot = makeTempDir('node-pkg-lf-');
  makeFixture(crlfRoot, 'crlf');
  makeFixture(lfRoot, 'lf');
  const buildCrlfA = buildNodePackage({ sourceDir: crlfRoot, outDir: makeTempDir('node-pkg-a-'), version: '9.9.9-det-lf1' });
  const buildCrlfB = buildNodePackage({ sourceDir: crlfRoot, outDir: makeTempDir('node-pkg-b-'), version: '9.9.9-det-lf1' });
  const buildLf = buildNodePackage({ sourceDir: lfRoot, outDir: makeTempDir('node-pkg-c-'), version: '9.9.9-det-lf1' });

  assert.equal(buildCrlfA.summary.zipSha256, buildCrlfB.summary.zipSha256);
  assert.equal(buildCrlfA.summary.zipSha256, buildLf.summary.zipSha256);
  assert.equal(buildCrlfA.summary.zipSize, buildCrlfB.summary.zipSize);
  assert.equal(buildCrlfA.summary.payloadDigest, buildLf.summary.payloadDigest);
  assert.equal(Buffer.compare(buildCrlfA.zipBuffer, buildCrlfB.zipBuffer), 0);
  assert.equal(Buffer.compare(buildCrlfA.zipBuffer, buildLf.zipBuffer), 0);
  assert.equal(
    Buffer.compare(
      Buffer.from(JSON.stringify(buildCrlfA.archiveManifest, null, 2)),
      Buffer.from(JSON.stringify(buildLf.archiveManifest, null, 2)),
    ),
    0,
  );
});

test('builder ships the repository payload with LF text and verified raw MANIFEST', () => {
  const outA = makeTempDir('node-pkg-repo-a-');
  const outB = makeTempDir('node-pkg-repo-b-');
  const version = '1.0.0-test-repo-lf1';
  const a = buildNodePackage({ outDir: outA, version });
  const b = buildNodePackage({ outDir: outB, version });
  assert.equal(a.summary.fileCount, 72);
  assert.equal(a.summary.zipSha256, b.summary.zipSha256);
  assert.equal(a.summary.payloadDigest, b.summary.payloadDigest);
  assert.equal(a.summary.eol.binaryFiles, 0);
  assert.equal(a.summary.secretFindings, 0);

  const entries = readZip(a.zipBuffer);
  for (const entry of entries) {
    if (!entry.name.startsWith('node-agent/') && !entry.name.startsWith('bundles/')) continue;
    assert.equal(entry.data.includes(13), false, `CR byte in ${entry.name}`);
  }
  const verified = verifyNodePackage({ zip: a.zipPath });
  assert.equal(verified.ok, true);
  assert.equal(verified.checks.length, 15);
});

test('non-json CLI exits 0 and prints the build summary', () => {
  const sourceRoot = makeTempDir('node-pkg-cli-src-');
  const outDir = makeTempDir('node-pkg-cli-out-');
  makeFixture(sourceRoot, 'crlf');
  const result = spawnSync(process.execPath, [
    BUILDER_CLI,
    '--source-dir', sourceRoot,
    '--out-dir', outDir,
    '--version', '9.9.9-cli-lf1',
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /node package built: /);
  assert.match(result.stdout, /version\s+= 9\.9\.9-cli-lf1/);
  assert.match(result.stdout, /files\s+= 43 \(2252 bytes payload\)/);
  assert.match(result.stdout, /payloadDigest\s+= sha256:[0-9a-f]{64}/);
  assert.match(result.stdout, /zip sha256\s+= [0-9a-f]{64}/);
  assert.match(result.stdout, /secret scan\s+= 0 findings \(43 files\)/);
  assert.match(result.stdout, /eol\s+= text=\d+ binary=1 normalized=\d+ crlfRemoved=\d+ loneCrRemoved=0/);
  const zipPath = join(outDir, 'eaagp-node-pkg-9.9.9-cli-lf1.zip');
  assert.equal(existsSync(zipPath), true);
  const summary = JSON.parse(readFileSync(join(outDir, 'eaagp-node-pkg-9.9.9-cli-lf1.manifest.json'), 'utf8'));
  assert.equal(summary.package.version, '9.9.9-cli-lf1');
  assert.equal(summary.fileCount, 43);
});
