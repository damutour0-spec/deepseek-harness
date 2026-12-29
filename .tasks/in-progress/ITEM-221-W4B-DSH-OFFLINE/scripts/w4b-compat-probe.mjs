#!/usr/bin/env node
// ============================================================================
// Wave 4 W4-B — Linux / Node v22.23.5 / Landlock / bwrap / DSH 0.2.2-rc.1 /
//               3 Linux Native Optional Addons / NODE_EXTRA_CA_CERTS Probe
// ============================================================================
// Enforces F4 = Option B:
//   - Locks Node v22.23.5 + @deepseek-ai/dsh@0.2.2-rc.1 (tarball ad21968a...)
//   - Verifies all 3 Linux x64 native optional addons inside offline prefix:
//       1) node-addon-require-builtin-linux-x64-gnu@0.1.10
//       2) @img/sharp-linux-x64@0.35.5
//       3) @img/sharp-libvips-linux-x64@1.3.4
//   - Explicitly records Landlock=false, bwrap=false, DSH built-in fallback,
//     and mandatory non-production-support disclosure (NEVER hidden).
//   - Verifies strict NODE_EXTRA_CA_CERTS TLS propagation and forbids
//     NODE_TLS_REJECT_UNAUTHORIZED=0.
// ============================================================================
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, platform, release } from 'node:os';
import { join } from 'node:path';

const EXPECTED_NODE_VERSION = 'v22.23.5';
const EXPECTED_DSH_VERSION = '0.2.2-rc.1';
const EXPECTED_TARBALL_SHA256 = 'ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6';
const REQUIRED_LINUX_NATIVE_ADDONS = Object.freeze([
  { name: 'node-addon-require-builtin-linux-x64-gnu', version: '0.1.10', relPkgJson: ['node_modules', 'node-addon-require-builtin-linux-x64-gnu', 'package.json'] },
  { name: '@img/sharp-linux-x64', version: '0.35.5', relPkgJson: ['node_modules', '@img', 'sharp-linux-x64', 'package.json'] },
  { name: '@img/sharp-libvips-linux-x64', version: '1.3.4', relPkgJson: ['node_modules', '@img', 'sharp-libvips-linux-x64', 'package.json'] },
]);
const MANDATORY_F4_DISCLOSURE = '仅 Frozen 组合观测通过、不代表生产支持非标准 Node/无 Landlock/bwrap';

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const k = argv[i];
    if (k.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[k.slice(2)] = next;
        i += 1;
      } else {
        out[k.slice(2)] = 'true';
      }
    }
  }
  return out;
}

function sha256File(path) {
  const h = createHash('sha256');
  h.update(readFileSync(path));
  return h.digest('hex');
}

function readTextSafe(path) {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
}

function probeCommand(cmd, args = [], extraEnv = {}, timeout = 20000) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    timeout,
    env: { ...process.env, ...extraEnv },
  });
  return {
    found: !(res.error && res.error.code === 'ENOENT'),
    exitCode: res.status ?? null,
    signal: res.signal ?? null,
    errorCode: res.error?.code ?? null,
    stdout: String(res.stdout ?? '').trim().slice(0, 1000),
    stderr: String(res.stderr ?? '').trim().slice(0, 1000),
  };
}

const args = parseArgs(process.argv);
const dshTarball = args['dsh-tarball'] || '';
const dshCli = args['dsh-cli'] || '';
const dshPrefix = args['dsh-prefix'] || '';
const labCaFile = args['lab-ca-file'] || '';
const govHealthzUrl = args['gov-healthz-url'] || 'https://governance:3000/healthz';
const isolatedTmpRoot = args['isolated-tmp-root'] || '/tmp/w4b-probe-iso';
const outJson = args['out-json'];

if (!outJson) {
  console.error('--out-json is required');
  process.exit(2);
}

if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
  console.error('FATAL RED LINE: NODE_TLS_REJECT_UNAUTHORIZED=0 is strictly forbidden');
  process.exit(1);
}

const lsmList = readTextSafe('/sys/kernel/security/lsm');
const usernsClone = readTextSafe('/proc/sys/kernel/unprivileged_userns_clone');
const maxUserNamespaces = readTextSafe('/proc/sys/user/max_user_namespaces');
const osRelease = readTextSafe('/etc/os-release');
const idInfo = probeCommand('id');

const landlockInLsm = Boolean(lsmList && lsmList.split(',').includes('landlock'));
const bwrapVer = probeCommand('bwrap', ['--version']);
let bwrapFunctional = false;
let bwrapProbeDetail = 'not_installed';
if (bwrapVer.found && bwrapVer.exitCode === 0) {
  const bwrapTest = probeCommand('bwrap', ['--ro-bind', '/', '/', '--', '/bin/true']);
  bwrapFunctional = bwrapTest.exitCode === 0;
  bwrapProbeDetail = bwrapFunctional ? 'ok' : `failed(exit=${bwrapTest.exitCode})`;
}

let tarballPresent = false;
let tarballSha256Actual = null;
let tarballSha256Matched = false;
if (dshTarball && existsSync(dshTarball)) {
  tarballPresent = true;
  tarballSha256Actual = sha256File(dshTarball);
  tarballSha256Matched = tarballSha256Actual === EXPECTED_TARBALL_SHA256;
}

let dshPkgJson = null;
const dshPkgPath = dshPrefix ? join(dshPrefix, 'node_modules', '@deepseek-ai', 'dsh', 'package.json') : '';
if (dshPkgPath && existsSync(dshPkgPath)) {
  try {
    dshPkgJson = JSON.parse(readFileSync(dshPkgPath, 'utf8'));
  } catch { /* ignore */ }
}

const nativeAddonChecks = REQUIRED_LINUX_NATIVE_ADDONS.map((spec) => {
  const pkgPath = dshPrefix ? join(dshPrefix, ...spec.relPkgJson) : '';
  let present = false;
  let observedVersion = null;
  let pkgJsonSha256 = null;
  if (pkgPath && existsSync(pkgPath)) {
    present = true;
    pkgJsonSha256 = sha256File(pkgPath);
    try {
      observedVersion = JSON.parse(readFileSync(pkgPath, 'utf8')).version ?? null;
    } catch { /* ignore */ }
  }
  return {
    name: spec.name,
    expectedVersion: spec.version,
    observedVersion,
    present,
    versionMatched: present && observedVersion === spec.version,
    pkgJsonSha256,
  };
});

const isoHome = join(isolatedTmpRoot, 'home');
const isoDshHome = join(isolatedTmpRoot, 'dsh-home');
const isoAgents = join(isolatedTmpRoot, 'agents-home');
const isoTmp = join(isolatedTmpRoot, 'tmp');
for (const d of [isoHome, isoDshHome, isoAgents, isoTmp]) mkdirSync(d, { recursive: true, mode: 0o700 });

let dshVersionProbe = {
  cliExists: Boolean(dshCli && existsSync(dshCli)),
  exitCode: null,
  observedVersion: null,
  matchesLock: false,
  stderrTail: null,
};

if (dshVersionProbe.cliExists) {
  const res = probeCommand(dshCli, ['--version'], {
    HOME: isoHome,
    DSH_HOME: isoDshHome,
    DSH_AGENTS_HOME: isoAgents,
    TMPDIR: isoTmp,
    TEMP: isoTmp,
    DSH_TELEMETRY_MODE: 'DISABLED',
  }, 30000);
  const lastLine = res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).at(-1) ?? null;
  dshVersionProbe = {
    cliExists: true,
    exitCode: res.exitCode,
    observedVersion: lastLine,
    matchesLock: res.exitCode === 0 && lastLine === EXPECTED_DSH_VERSION,
    stderrTail: res.stderr ? res.stderr.split(/\r?\n/).slice(-5).join('\n') : null,
  };
}

function runTlsFetchChild(withExtraCa) {
  const env = { ...process.env };
  delete env.NODE_TLS_REJECT_UNAUTHORIZED;
  if (withExtraCa) env.NODE_EXTRA_CA_CERTS = labCaFile;
  else delete env.NODE_EXTRA_CA_CERTS;
  const script = `
    (async () => {
      try {
        const r = await fetch(${JSON.stringify(govHealthzUrl)});
        console.log(JSON.stringify({ ok: r.ok, status: r.status, tlsError: null }));
        process.exit(r.ok ? 0 : 1);
      } catch (e) {
        const cause = e?.cause ?? e;
        console.log(JSON.stringify({ ok: false, status: null, tlsError: cause?.code ?? e?.message ?? String(e) }));
        process.exit(2);
      }
    })();
  `;
  const res = spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf8', timeout: 15000 });
  let parsed = null;
  try {
    parsed = JSON.parse(String(res.stdout ?? '').trim().split(/\r?\n/).at(-1) ?? '{}');
  } catch {
    parsed = { ok: false, status: null, tlsError: String(res.stderr ?? res.stdout ?? 'parse_error').slice(0, 300) };
  }
  return { exitCode: res.status, ...parsed };
}

let tlsProbe = {
  checked: false,
  labCaFileExists: Boolean(labCaFile && existsSync(labCaFile)),
  nodeTlsRejectUnauthorizedUnset: process.env.NODE_TLS_REJECT_UNAUTHORIZED === undefined,
  withNodeExtraCaCerts: null,
  withoutNodeExtraCaCerts: null,
  passed: false,
};

if (tlsProbe.labCaFileExists) {
  const positive = runTlsFetchChild(true);
  const negative = runTlsFetchChild(false);
  tlsProbe = {
    checked: true,
    labCaFileExists: true,
    nodeTlsRejectUnauthorizedUnset: process.env.NODE_TLS_REJECT_UNAUTHORIZED === undefined,
    withNodeExtraCaCerts: positive,
    withoutNodeExtraCaCerts: negative,
    passed: positive.ok === true && positive.status === 200 && negative.ok === false && Boolean(negative.tlsError),
  };
}

const blockers = [];
const warnings = [];
if (process.version !== EXPECTED_NODE_VERSION) {
  blockers.push(`BLOCKED_NODE_LOCK_DRIFT: expected locked F4=OptionB runtime ${EXPECTED_NODE_VERSION}, got ${process.version}`);
}
if (!tarballPresent || !tarballSha256Matched) {
  blockers.push(`BLOCKED_DSH_PROVENANCE: @deepseek-ai/dsh@0.2.2-rc.1 tarball missing or SHA256 mismatch (expected=${EXPECTED_TARBALL_SHA256}, actual=${tarballSha256Actual ?? 'MISSING'})`);
}
if (!dshVersionProbe.cliExists || !dshVersionProbe.matchesLock) {
  blockers.push(`BLOCKED_DSH_VERSION_PROBE: cliExists=${dshVersionProbe.cliExists}, observed=${dshVersionProbe.observedVersion ?? 'null'}`);
}
for (const addon of nativeAddonChecks) {
  if (!addon.versionMatched) {
    blockers.push(`BLOCKED_NATIVE_ADDON_LOCK: ${addon.name}@${addon.expectedVersion} missing or version mismatch (observed=${addon.observedVersion ?? 'MISSING'})`);
  }
}
if (tlsProbe.checked && !tlsProbe.passed) {
  blockers.push('BLOCKED_TLS_CA_PROPAGATION: NODE_EXTRA_CA_CERTS verification failed (refusing NODE_TLS_REJECT_UNAUTHORIZED=0)');
}

warnings.push(`F4=OptionB mandatory disclosure: ${MANDATORY_F4_DISCLOSURE}`);
if (!landlockInLsm) warnings.push('Landlock LSM absent/unreadable (observed F4=OptionB fallback boundary)');
if (!bwrapFunctional) warnings.push(`bwrap unavailable (${bwrapProbeDetail}; observed F4=OptionB fallback boundary)`);

const status = blockers.length === 0 ? 'PASS' : 'BLOCKED';
const report = {
  schema: 'eaagp.wave4.w4b-compat-probe/v1',
  recordedAtUtc: new Date().toISOString(),
  status,
  blockers,
  warnings,
  f4OptionBDisclosure: {
    lockedNodeVersion: EXPECTED_NODE_VERSION,
    observedNodeVersion: process.version,
    landlockInLsm,
    bwrapFunctional,
    dshBuiltInFallbackAcceptedForFrozenLabOnly: true,
    mandatoryDisclosure: MANDATORY_F4_DISCLOSURE,
  },
  runtime: {
    platform: platform(),
    arch: arch(),
    kernelRelease: release(),
    nodeVersion: process.version,
    uidGid: idInfo.stdout || null,
    osPrettyName: osRelease ? (osRelease.split(/\r?\n/).find((l) => l.startsWith('PRETTY_NAME=')) ?? null) : null,
  },
  sandboxCapabilities: {
    lsmList,
    landlockInLsm,
    bwrapInstalled: bwrapVer.found,
    bwrapVersion: bwrapVer.stdout || null,
    bwrapFunctional,
    bwrapProbeDetail,
    unprivilegedUsernsClone: usernsClone,
    maxUserNamespaces,
  },
  dshProvenance: {
    package: '@deepseek-ai/dsh@0.2.2-rc.1',
    lockedVersion: EXPECTED_DSH_VERSION,
    declaredEnginesNode: dshPkgJson?.engines?.node ?? '>=24.9.0',
    expectedTarballSha256: EXPECTED_TARBALL_SHA256,
    tarballPresent,
    tarballSha256Actual,
    tarballSha256Matched,
    versionProbe: dshVersionProbe,
    linuxNativeOptionalAddons: nativeAddonChecks,
    allNativeAddonsLocked: nativeAddonChecks.every((a) => a.versionMatched),
  },
  tlsExtraCaProbe: tlsProbe,
};

writeFileSync(outJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  status,
  nodeVersion: process.version,
  tarballSha256Matched,
  dshMatchesLock: dshVersionProbe.matchesLock,
  allNativeAddonsLocked: report.dshProvenance.allNativeAddonsLocked,
  tlsPassed: tlsProbe.passed,
  blockersCount: blockers.length,
}));
process.exit(status === 'PASS' ? 0 : 10);
