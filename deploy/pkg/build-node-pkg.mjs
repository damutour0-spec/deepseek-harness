#!/usr/bin/env node
// EAAGP node package builder (P1-8b).
//
// One command produces a reproducible, credential-free runtime package:
//   node deploy/pkg/build-node-pkg.mjs [--version <ver>] [--out-dir deploy/dist] [--source-dir <dir>] [--include-tests]
//
// Layout inside the archive (matches the existing manual node-pkg-*.zip convention):
//   INSTALL.txt
//   MANIFEST.json
//   bundles/<bundle>/...
//   node-agent/...
//
// Guarantees:
//   - allow-listed payload: no runtime config, no .jwt/.pem/.key/.p12/.pfx, no backups;
//   - content scan fails the build on JWT / enrollment token / private key / API key patterns;
//   - text payload is normalized to LF (CRLF/CR -> LF) before hashing and packing;
//     binary payload (NUL byte or invalid UTF-8) is preserved byte-for-byte;
//   - deterministic archive: sorted entries, fixed 1980-01-01 timestamp, no extra metadata;
//   - MANIFEST.json records every file's size and sha256 plus a payload digest;
//   - sibling <zip>.manifest.json and <zip>.sha256 are written for distribution verification.
// The build never talks to the network and never reads a credential.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePayloadBuffer } from './lib/eol.mjs';
import { buildZip, sha256Hex } from './lib/zip.mjs';
import { isDeniedFileName, looksLikeText, scanText } from './lib/secrets.mjs';

const TOOL = 'deploy/pkg/build-node-pkg.mjs';
const PKG_NAME = 'eaagp-node-pkg';
const SCHEMA = 'eaagp.node-pkg-manifest/v1';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Runtime payload of node-agent. Keep in sync with node-agent/README.md and the install scripts.
export const NODE_AGENT_FILES = [
  'README.md',
  'config.env.example',
  'resident.env.example',
  'node-agent.mjs',
  'resident.mjs',
  'stop-resident.mjs',
  'verify-resident-recovery.mjs',
  'context-delivery.mjs',
  'event-outbox.mjs',
  'tool-events.mjs',
  'transport.mjs',
  'erp-mcp.mjs',
  'qms-mcp.mjs',
  'qms-task-context.mjs',
  'qms-task-patch.mjs',
  'gateway-token.mjs',
  'rit.mjs',
  'ontology-agent-index.mjs',
  'ontology-artifact.mjs',
  'ontology-provider.mjs',
  'session-client.mjs',
  'session-loader.mjs',
  'session-protocol.mjs',
  'session-ready.mjs',
  'package.json',
  'release-trusted-public-keys.json',
  'install.cmd',
  'install-resident-task.cmd',
  'install-system-task.cmd',
  'install-boot-verification-task.cmd',
  'install-system-task-elevated.ps1',
  'verify-system-runtime.ps1',
];

// DSH-side bundles shipped to the node. `sdk-preset-binding` intentionally has no package.json.
export const BUNDLE_DIRS = [
  'artifact-skill-provider',
  'erp-mcp-tool-scope',
  'ontology-provider',
  'permission-pep',
  'preset-pmc-planning',
  'qms-mcp-tool-scope',
  'replay-enable',
  'sdk-preset-binding',
  'skill-registry',
];

const EXCLUDED_DIRS = new Set(['node_modules', 'test', 'tests', 'artifacts', '.runtime', '.tmp']);
const EXCLUDED_FILE = /(?:^|\/)(?:package-lock\.json|npm-debug\.log)$|\.bak-|\.before-|~$/;

function parseArgs(argv) {
  const options = { version: '', outDir: 'deploy/dist', sourceDir: '', includeTests: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version') options.version = argv[++i] ?? '';
    else if (arg === '--out-dir') options.outDir = argv[++i] ?? '';
    else if (arg === '--source-dir') options.sourceDir = argv[++i] ?? '';
    else if (arg === '--include-tests') options.includeTests = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function usage() {
  return [
    'Usage:',
    '  node deploy/pkg/build-node-pkg.mjs [options]',
    '',
    'Options:',
    '  --version <ver>    package version (default: node-agent/package.json version)',
    '  --out-dir <dir>    output directory relative to repo root (default: deploy/dist)',
    '  --source-dir <dir> source tree containing node-agent/ and bundles/ (default: repo root)',
    '  --include-tests    also ship node-agent/test and bundles/*/test',
    '  --json             print a machine-readable summary',
    '  --help',
  ].join('\n');
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function walkFiles(rootAbs, rootRel, options, out) {
  const entries = readdirSync(rootAbs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const abs = join(rootAbs, entry.name);
    const rel = `${rootRel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name) && !(options.includeTests && entry.name === 'test')) continue;
      walkFiles(abs, rel, options, out);
    } else if (entry.isFile()) {
      if (EXCLUDED_FILE.test(rel)) continue;
      out.push({ abs, path: rel });
    }
  }
}

function collectPayload(options, sourceRoot) {
  const files = [];
  for (const rel of NODE_AGENT_FILES) {
    const abs = join(sourceRoot, 'node-agent', ...rel.split('/'));
    if (!existsSync(abs)) throw new Error(`missing required node-agent file: node-agent/${rel}`);
    files.push({ abs, path: `node-agent/${rel}` });
  }

  if (options.includeTests) {
    const testRoot = join(sourceRoot, 'node-agent', 'test');
    if (existsSync(testRoot)) walkFiles(testRoot, 'node-agent/test', options, files);
  }

  for (const bundle of BUNDLE_DIRS) {
    const abs = join(sourceRoot, 'bundles', bundle);
    if (!existsSync(abs)) throw new Error(`missing required bundle: bundles/${bundle}`);
    walkFiles(abs, `bundles/${bundle}`, options, files);
  }

  // Paths in the archive are POSIX-style and sorted, which is also the digest order.
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const seen = new Set();
  for (const file of files) {
    if (seen.has(file.path)) throw new Error(`duplicate payload path: ${file.path}`);
    seen.add(file.path);
  }
  return files;
}

function buildInstallText(version, fileCount) {
  return [
    `EAAGP node package ${version} (offline runtime payload, ${fileCount} files)`,
    '=====================================================================',
    '',
    'This archive contains no credentials. config.env / resident.env / *.jwt / *.pem',
    'are never packaged; keep them in the restricted secrets directory.',
    '',
    '1) verify the archive before touching the node:',
    '   powershell -NoProfile -ExecutionPolicy Bypass -File verify-node-pkg.ps1 -Zip <this zip>',
    '',
    '2) stop the agent:',
    '   cd C:\\eaagp\\node-agent',
    '   npm run resident:stop',
    '',
    '3) back up the current install:',
    '   Copy-Item -Recurse -Force C:\\eaagp\\node-agent C:\\eaagp\\node-agent.bak-<stamp>',
    '   Copy-Item -Recurse -Force C:\\eaagp\\bundles    C:\\eaagp\\bundles.bak-<stamp>',
    '',
    '4) expand next to the install (do not expand over it):',
    '   Expand-Archive -Path <this zip> -DestinationPath C:\\eaagp\\nodepkg-<version> -Force',
    '',
    '5) copy the payload (never overwrite config.env / resident.env):',
    '   Copy-Item -Force C:\\eaagp\\nodepkg-<version>\\node-agent\\* C:\\eaagp\\node-agent',
    '   Copy-Item -Recurse -Force C:\\eaagp\\nodepkg-<version>\\bundles\\* C:\\eaagp\\bundles\\',
    '',
    '6) start and verify:',
    '   npm run resident',
    '   # expect: DSH gateway token ready (source=rit|file) / erp MCP probe ok / heartbeat ready',
    '   # P1-19: set RUNTIME_IDENTITY_ENABLED=true + RIT_SCOPES after the governance RIT key is deployed;',
    '   #        the node obtains/refreshes RIT over its enrolled mTLS certificate (no token on disk).',
    '',
    'See docs/ops/p1-8b-node-pkg-and-token-retirement.md for the full runbook.',
    '',
  ].join('\n');
}

function readComponents(sourceRoot) {
  const nodeAgentPkg = readJson(join(sourceRoot, 'node-agent', 'package.json'));
  const bundles = BUNDLE_DIRS.map((dir) => {
    const pkgPath = join(sourceRoot, 'bundles', dir, 'package.json');
    if (!existsSync(pkgPath)) return { dir, name: `@mfg/${dir}`, version: null };
    const pkg = readJson(pkgPath);
    return { dir, name: pkg.name ?? `@mfg/${dir}`, version: pkg.version ?? null };
  });
  return { nodeAgentPkg, bundles };
}

export function validateVersion(version) {
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/.test(version)) {
    const error = new Error(`invalid version "${version}" (allowed: [0-9A-Za-z._-], max 64)`);
    error.exitCode = 2;
    throw error;
  }
}

export function buildNodePackage(options = {}) {
  const normalized = {
    ...options,
    includeTests: options.includeTests === true,
    outDir: options.outDir || 'deploy/dist',
  };
  const sourceRoot = resolve(options.sourceDir || REPO_ROOT);
  if (!existsSync(sourceRoot)) throw new Error(`source dir not found: ${sourceRoot}`);
  const { nodeAgentPkg, bundles } = readComponents(sourceRoot);
  const version = normalized.version || nodeAgentPkg.version;
  validateVersion(version);

  const payload = collectPayload(normalized, sourceRoot);
  const scanFindings = [];
  const manifestFiles = [];
  const payloadEntries = [];
  const eol = { textFiles: 0, binaryFiles: 0, normalizedFiles: 0, crlfRemoved: 0, loneCrRemoved: 0 };

  for (const file of payload) {
    const rel = file.path;
    if (isDeniedFileName(rel)) throw new Error(`refusing to package credential-like file: ${rel}`);
    const raw = readFileSync(file.abs);
    const stat = statSync(file.abs);
    if (!stat.isFile()) throw new Error(`not a regular file: ${rel}`);
    const normalized = normalizePayloadBuffer(raw);
    const data = normalized.data;
    if (normalized.kind === 'binary') {
      eol.binaryFiles += 1;
    } else {
      eol.textFiles += 1;
      eol.crlfRemoved += normalized.crlf;
      eol.loneCrRemoved += normalized.loneCr;
      if (normalized.changed) eol.normalizedFiles += 1;
    }
    if (looksLikeText(data)) {
      for (const finding of scanText(rel, data.toString('utf8'))) scanFindings.push(finding);
    }
    manifestFiles.push({ path: rel, size: data.length, sha256: sha256Hex(data) });
    payloadEntries.push({ name: rel, data });
  }

  if (scanFindings.length > 0) {
    const error = new Error('secret scan FAILED; archive not written');
    error.secretFindings = scanFindings;
    throw error;
  }

  const totalBytes = manifestFiles.reduce((sum, file) => sum + file.size, 0);
  const nodeAgentFileCount = manifestFiles.filter((file) => file.path.startsWith('node-agent/')).length;
  const digestInput = manifestFiles.map((file) => `${file.path}\t${file.size}\t${file.sha256}\n`).join('');
  const payloadDigest = `sha256:${sha256Hex(Buffer.from(digestInput, 'utf8'))}`;

  const manifest = {
    schemaVersion: SCHEMA,
    package: { name: PKG_NAME, version, nodeEngine: nodeAgentPkg.engines?.node ?? '>=18' },
    components: {
      nodeAgent: { name: nodeAgentPkg.name, version: nodeAgentPkg.version, files: nodeAgentFileCount },
      bundles,
      includeTests: normalized.includeTests,
    },
    build: {
      tool: TOOL,
      deterministic: true,
      zipTimestamp: '1980-01-01T00:00:00Z',
      compression: 'deflate-9-with-store-fallback',
      eolNormalization: 'utf8-text-lf-binary-preserved',
    },
    payloadDigest,
    fileCount: manifestFiles.length,
    totalBytes,
    files: manifestFiles,
  };

  const installText = buildInstallText(version, manifestFiles.length);
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;

  const zipEntries = [...payloadEntries, { name: 'INSTALL.txt', data: Buffer.from(installText, 'utf8') }, { name: 'MANIFEST.json', data: Buffer.from(manifestText, 'utf8') }];
  zipEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const zipBuffer = buildZip(zipEntries);
  const zipSha256 = sha256Hex(zipBuffer);
  const zipName = `${PKG_NAME}-${version}.zip`;
  const manifestName = `${PKG_NAME}-${version}.manifest.json`;

  const outDirAbs = resolve(REPO_ROOT, normalized.outDir);
  mkdirSync(outDirAbs, { recursive: true });
  const zipPath = join(outDirAbs, zipName);
  const manifestPath = join(outDirAbs, manifestName);
  const shaPath = join(outDirAbs, `${PKG_NAME}-${version}.sha256`);

  const archiveManifest = {
    ...manifest,
    archive: {
      file: zipName,
      size: zipBuffer.length,
      sha256: zipSha256,
    },
  };

  writeFileSync(zipPath, zipBuffer);
  writeFileSync(manifestPath, `${JSON.stringify(archiveManifest, null, 2)}\n`);
  writeFileSync(shaPath, `${zipSha256}  ${zipName}\n`);

  const summary = {
    ok: true,
    version,
    zip: relative(REPO_ROOT, zipPath).split(sep).join('/'),
    zipSha256,
    zipSize: zipBuffer.length,
    manifest: relative(REPO_ROOT, manifestPath).split(sep).join('/'),
    fileCount: manifestFiles.length,
    totalBytes,
    payloadDigest,
    secretFindings: scanFindings.length,
    eol,
  };

  return {
    summary,
    manifest,
    archiveManifest,
    zipBuffer,
    zipPath,
    manifestPath,
    shaPath,
    eol,
  };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`build-node-pkg: ${error.message}`);
    console.error(usage());
    process.exit(2);
  }
  if (options.help) {
    console.log(usage());
    return;
  }

  let result;
  try {
    result = buildNodePackage(options);
  } catch (error) {
    if (Array.isArray(error.secretFindings)) {
      console.error('build-node-pkg: secret scan FAILED; archive not written:');
      for (const finding of error.secretFindings) {
        console.error(`  ${finding.file}:${finding.line}  pattern=${finding.pattern}`);
      }
      process.exit(1);
    }
    console.error(`build-node-pkg: ${error.message}`);
    process.exit(error.exitCode ?? 1);
  }
  const { summary } = result;
  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`node package built: ${summary.zip}`);
  console.log(`  version        = ${summary.version}`);
  console.log(`  files          = ${summary.fileCount} (${summary.totalBytes} bytes payload)`);
  console.log(`  payloadDigest  = ${summary.payloadDigest}`);
  console.log(`  zip sha256     = ${summary.zipSha256}`);
  console.log(`  zip size       = ${summary.zipSize}`);
  console.log(`  manifest       = ${summary.manifest}`);
  console.log(`  secret scan    = 0 findings (${summary.fileCount} files)`);
  console.log(`  eol            = text=${summary.eol.textFiles} binary=${summary.eol.binaryFiles} normalized=${summary.eol.normalizedFiles} crlfRemoved=${summary.eol.crlfRemoved} loneCrRemoved=${summary.eol.loneCrRemoved}`);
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
