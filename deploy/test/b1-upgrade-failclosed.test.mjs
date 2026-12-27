// Behavioral fail-closed preflight tests for the controlled node upgrade script.
//
// These tests only invoke the script in DRY-RUN mode (never -Apply) against
// isolated temporary fixture directories. They never touch a node, scheduled
// task, service, backup directory or production path. The approved LF1 target
// zip is supplied through ITEM117_APPROVED_TARGET_ZIP (CI rebuilds it from the
// frozen ed05033 source; local runs can point at the frozen evidence zip).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readZip } from '../pkg/lib/zip.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'node', 'b-1-node-upgrade.ps1');
const BASELINE_ZIP = process.env.ITEM117_APPROVED_BASELINE_ZIP || '';
const TARGET_ZIP = process.env.ITEM117_APPROVED_TARGET_ZIP || '';
const BASELINE_VERSION = '1.0.0-p1-25-b1-lf1';
const BASELINE_SHA = 'c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630';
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
  for (const dir of tempDirs) {
    if (process.platform === 'win32' && existsSync(dir)) {
      spawnSync('icacls.exe', [dir, '/reset', '/T', '/C'], { encoding: 'utf8' });
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

const HAS_PS = (() => {
  const probe = spawnSync(PS, [...PS_BASE_ARGS, '-Command', 'exit 0'], { encoding: 'utf8' });
  return probe.status === 0 && !probe.error;
})();
const skipReason = !HAS_PS
  ? `${PS} not available`
  : (!BASELINE_ZIP || !existsSync(BASELINE_ZIP) ? 'ITEM117_APPROVED_BASELINE_ZIP not set/not found' : false);

function extractApprovedZip(dest) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readZip(readFileSync(BASELINE_ZIP))) {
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
    '-Role', 'MaintenanceBaselineOnly',
    '-ExpectedVersion', BASELINE_VERSION,
    '-ExpectedFileCount', '72',
    '-ExpectedZipSha256', BASELINE_SHA,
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
  const result = runScript(baseArgs(extract, install, BASELINE_ZIP));
  const out = outputOf(result);
  assert.equal(result.status, 0, out);
  assert.match(out, /ROLE=MaintenanceBaselineOnly/);
  assert.match(out, /FROZEN_IDENTITY_OK version=1\.0\.0-p1-25-b1-lf1 fileCount=72/);
  if (existsSync(BASELINE_ZIP.replace(/\.zip$/i, '.manifest.json'))) {
    assert.match(out, /SIBLING_MANIFEST_OK/);
  }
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
    '-Role', 'MaintenanceBaselineOnly',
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
  const bytes = Buffer.from(readFileSync(BASELINE_ZIP));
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
  const result = runScript(baseArgs(extract, install, BASELINE_ZIP));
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
  const result = runScript(baseArgs(extract, install, BASELINE_ZIP));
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
  const result = runScript(baseArgs(extract, install, BASELINE_ZIP));
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /EXTRACT_MANIFEST_(SIZE_MISMATCH|SHA256_MISMATCH|MISMATCH_ZIP_INTERNAL)/);
});

test('AllowCrlf requires an explicit approval reference', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-extract-allow-crlf-');
  extractApprovedZip(extract);
  const install = makeInstallRoot();
  const args = baseArgs(extract, install, BASELINE_ZIP);
  args.push('-AllowCrlf');
  const result = runScript(args);
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /ALLOW_CRLF_REQUIRES_APPROVAL_REF/);
});

const roleSkip = !HAS_PS ? `${PS} not available` : false;

test('missing role fails closed before upgrade inputs are accepted', { skip: roleSkip }, () => {
  const result = runScript([...PS_BASE_ARGS, '-File', SCRIPT]);
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /ROLE_REQUIRED/);
});

test('unknown role is rejected and does not accept a target-upgrade role', { skip: roleSkip }, () => {
  const result = runScript([...PS_BASE_ARGS, '-File', SCRIPT, '-Role', 'TargetUpgrade']);
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /ROLE_REJECTED TargetUpgrade/);
});

test('MaintenanceBaselineOnly rejects the legacy Resident task name before any task action', { skip: roleSkip }, () => {
  const result = runScript([
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-Role', 'MaintenanceBaselineOnly',
    '-TaskName', 'MfgDshNodeAgentResident',
  ]);
  const out = outputOf(result);
  assert.notEqual(result.status, 0);
  assert.match(out, /TASK_NAME_NOT_ALLOWED MfgDshNodeAgentResident/);
  assert.equal(/TASK_STOPPED|TASK_STARTED|TASK_STATE/.test(out), false);
});

test('MaintenanceBaselineOnly rejects the target LF1 identity even when those arguments are supplied', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-target-rejected-');
  writeFileSync(join(extract, 'MANIFEST.json'), '{}\n');
  const result = runScript([
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-Role', 'MaintenanceBaselineOnly',
    '-InstallRoot', extract,
    '-ExtractRoot', extract,
    '-ZipPath', BASELINE_ZIP,
    '-ExpectedVersion', TARGET_VERSION,
    '-ExpectedFileCount', '72',
    '-ExpectedZipSha256', TARGET_SHA,
  ]);
  const out = outputOf(result);
  assert.notEqual(result.status, 0, out);
  assert.match(out, /BASELINE_ONLY_VERSION_REJECTED/);
  assert.match(out, new RegExp(TARGET_VERSION.replace(/[.]/g, '\\.')));
});

test('rollback of a non-baseline backup is rejected before any task action', { skip: roleSkip }, () => {
  const backup = makeTempDir('b1-rollback-target-');
  writeFileSync(join(backup, 'backup-info.json'), `${JSON.stringify({
    manifestVersion: TARGET_VERSION,
    manifestPayloadDigest: 'sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8',
    taskName: 'MfgDshNodeAgentSystem',
  })}\n`);
  const result = runScript([
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-Role', 'MaintenanceBaselineOnly',
    '-InstallRoot', backup,
    '-Rollback',
    '-BackupDir', backup,
  ]);
  const out = outputOf(result);
  assert.notEqual(result.status, 0, out);
  assert.match(out, /BASELINE_ONLY_ROLLBACK_REJECTED/);
  assert.equal(/TASK_STOPPED|TASK_STARTED/.test(out), false);
});

test('rollback without a payload digest fails closed', { skip: roleSkip }, () => {
  const backup = makeTempDir('b1-rollback-nodigest-');
  writeFileSync(join(backup, 'backup-info.json'), `${JSON.stringify({
    manifestVersion: BASELINE_VERSION,
    taskName: 'MfgDshNodeAgentSystem',
  })}\n`);
  const result = runScript([
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-Role', 'MaintenanceBaselineOnly',
    '-InstallRoot', backup,
    '-Rollback',
    '-BackupDir', backup,
  ]);
  const out = outputOf(result);
  assert.notEqual(result.status, 0, out);
  assert.match(out, /BASELINE_ONLY_ROLLBACK_DIGEST_MISSING/);
});

test('role and expected version comparisons are case-sensitive', { skip: skipReason }, () => {
  const wrongRole = runScript([...PS_BASE_ARGS, '-File', SCRIPT, '-Role', 'maintenancebaselineonly']);
  assert.match(outputOf(wrongRole), /ROLE_REJECTED maintenancebaselineonly/);
  const extract = makeTempDir('b1-version-case-');
  writeFileSync(join(extract, 'MANIFEST.json'), '{}\n');
  const wrongVersion = runScript([
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-Role', 'MaintenanceBaselineOnly',
    '-InstallRoot', extract,
    '-ExtractRoot', extract,
    '-ZipPath', BASELINE_ZIP,
    '-ExpectedVersion', '1.0.0-p1-25-b1-LF1',
    '-ExpectedFileCount', '72',
    '-ExpectedZipSha256', BASELINE_SHA,
  ]);
  const out = outputOf(wrongVersion);
  assert.notEqual(wrongVersion.status, 0, out);
  assert.match(out, /BASELINE_ONLY_VERSION_REJECTED/);
});

test('Resident task name is rejected regardless of case before any task lookup', { skip: roleSkip }, () => {
  for (const name of ['mfgdshnodeagentresident', 'MFGDSHNODEAGENTRESIDENT', 'MfgDshNodeAgentRESIDENT']) {
    const result = runScript([
      ...PS_BASE_ARGS,
      '-File', SCRIPT,
      '-Role', 'MaintenanceBaselineOnly',
      '-TaskName', name,
    ]);
    const out = outputOf(result);
    assert.notEqual(result.status, 0, `${name}\n${out}`);
    assert.match(out, /TASK_NAME_NOT_ALLOWED MfgDshNodeAgentResident/);
    assert.equal(/TASK_STOPPED|TASK_STARTED/.test(out), false, name);
  }
});

test('a wildcard task name is rejected before any task lookup', { skip: roleSkip }, () => {
  const result = runScript([
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-Role', 'MaintenanceBaselineOnly',
    '-TaskName', 'Mfg*',
  ]);
  const out = outputOf(result);
  assert.notEqual(result.status, 0, out);
  assert.match(out, /TASK_NAME_WILDCARD/);
  assert.equal(/TASK_STOPPED|TASK_STARTED|Get-ScheduledTask/.test(out), false);
});

test('a tampered sibling manifest beside the baseline zip fails closed', { skip: skipReason }, () => {
  const extract = makeTempDir('b1-sibling-tamper-');
  const install = makeInstallRoot();
  extractApprovedZip(extract);
  const zipCopy = join(extract, 'input.zip');
  copyFileSync(BASELINE_ZIP, zipCopy);
  const siblingSrc = BASELINE_ZIP.replace(/\.zip$/i, '.manifest.json');
  const sibling = Buffer.from(readFileSync(siblingSrc));
  sibling[sibling.length - 2] ^= 0xff;
  writeFileSync(zipCopy.replace(/\.zip$/i, '.manifest.json'), sibling);
  const result = runScript(baseArgs(extract, install, zipCopy));
  const out = outputOf(result);
  assert.notEqual(result.status, 0, out);
  assert.match(out, /BASELINE_ONLY_SIBLING_MANIFEST_SHA256/);
});

const aclSkip = process.platform !== 'win32'
  ? 'Windows ACL exercise only'
  : (!HAS_PS ? `${PS} not available` : false);

test('exercise ACL mode requires the baseline role and a directory under TEMP', { skip: aclSkip }, () => {
  const isolated = makeTempDir('b1-acl-role-');
  writeFileSync(join(isolated, 'config.env'), 'DRILL_FAKE_CONFIG\n');
  const missingRole = runScript([
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-ExerciseBackupAcl',
    '-ExerciseBackupAclPath', isolated,
    '-ExerciseBackupAclMode', 'rewrite',
  ]);
  assert.match(outputOf(missingRole), /ROLE_REQUIRED/);
  assert.equal(readFileSync(join(isolated, 'config.env'), 'utf8'), 'DRILL_FAKE_CONFIG\n');
  const outside = mkdtempSync(join(resolve('.'), 'tmp-not-isolated-'));
  try {
    const rejected = runScript([
      ...PS_BASE_ARGS,
      '-File', SCRIPT,
      '-Role', 'MaintenanceBaselineOnly',
      '-ExerciseBackupAcl',
      '-ExerciseBackupAclPath', outside,
      '-ExerciseBackupAclMode', 'rewrite',
    ]);
    const out = outputOf(rejected);
    assert.notEqual(rejected.status, 0, out);
    assert.match(out, /EXERCISE_BACKUP_ACL_NOT_ISOLATED/);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
  const tempRoot = process.env.TEMP;
  for (const path of [tempRoot, `${tempRoot}\\`]) {
    const rejectedRoot = runScript([
      ...PS_BASE_ARGS,
      '-File', SCRIPT,
      '-Role', 'MaintenanceBaselineOnly',
      '-ExerciseBackupAcl',
      '-ExerciseBackupAclPath', path,
      '-ExerciseBackupAclMode', 'verify-only',
    ]);
    const rootOut = outputOf(rejectedRoot);
    assert.notEqual(rejectedRoot.status, 0, rootOut);
    assert.match(rootOut, /EXERCISE_BACKUP_ACL_TEMP_ROOT/);
  }
});

function runAcl(dir, mode) {
  const args = [
    ...PS_BASE_ARGS,
    '-File', SCRIPT,
    '-Role', 'MaintenanceBaselineOnly',
    '-ExerciseBackupAcl',
    '-ExerciseBackupAclPath', dir,
    '-ExerciseBackupAclMode', mode,
  ];
  return runScript(args);
}

function writePopulatedBackup(root) {
  const deep = join(root, 'bundles', 'artifact-skill-provider', 'test');
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'provider.test.mjs'), 'fixture\n');
  writeFileSync(join(root, 'config.env'), 'DRILL_FAKE_CONFIG\n');
  writeFileSync(join(root, 'resident.env'), 'DRILL_FAKE_RESIDENT\n');
  writeFileSync(join(root, 'backup-info.json'), '{}\n');
  writeFileSync(join(root, 'ROLLBACK.txt'), 'rollback\n');
}

test('second Protect-BackupAcl on a populated backup tree keeps every object readable', { skip: aclSkip }, () => {
  const root = makeTempDir('b1-acl-populated-');
  writePopulatedBackup(root);
  const result = runAcl(root, 'rewrite');
  const out = outputOf(result);
  assert.equal(result.status, 0, out);
  assert.match(out, /BACKUP_ACL_PASS1=ALLOWED_ONLY inheritance:r /);
  assert.match(out, /BACKUP_ACL=ALLOWED_ONLY inheritance:r /);
  assert.match(out, /verifiedObjects=9/);
  for (const rel of [
    'config.env',
    'resident.env',
    'backup-info.json',
    'ROLLBACK.txt',
    join('bundles', 'artifact-skill-provider', 'test', 'provider.test.mjs'),
  ]) {
    assert.ok(readFileSync(join(root, rel), 'utf8').length > 0, rel);
  }
  const verify = runAcl(root, 'verify-only');
  const verifyOut = outputOf(verify);
  assert.equal(verify.status, 0, verifyOut);
  assert.match(verifyOut, /BACKUP_ACL_VERIFY_OK objects=9/);
});

test('verify-only rejects a protected zero-ACE backup file', { skip: aclSkip }, () => {
  const root = makeTempDir('b1-acl-empty-');
  const file = join(root, 'config.env');
  writeFileSync(file, 'DRILL_FAKE_CONFIG\n');
  const prepared = runAcl(root, 'rewrite');
  assert.equal(prepared.status, 0, outputOf(prepared));
  const broken = spawnSync(PS, [
    ...PS_BASE_ARGS,
    '-Command',
    `$item = Get-Item -LiteralPath '${file.replace(/'/g, "''")}'; $empty = New-Object System.Security.AccessControl.FileSecurity; $empty.SetAccessRuleProtection($true, $false); $item.SetAccessControl($empty)`,
  ], { encoding: 'utf8', timeout: 60000 });
  assert.equal(broken.status, 0, outputOf(broken));
  const result = runAcl(root, 'verify-only');
  const out = outputOf(result);
  assert.notEqual(result.status, 0, out);
  assert.match(out, /BACKUP_ACL_EMPTY_DACL path=/);
});

test('verify-only rejects Deny and unexpected allow SIDs', { skip: aclSkip }, () => {
  const root = makeTempDir('b1-acl-deny-');
  writeFileSync(join(root, 'config.env'), 'DRILL_FAKE_CONFIG\n');
  writeFileSync(join(root, 'resident.env'), 'DRILL_FAKE_RESIDENT\n');
  const prepared = runAcl(root, 'rewrite');
  assert.equal(prepared.status, 0, outputOf(prepared));
  const mutate = spawnSync(PS, [
    ...PS_BASE_ARGS,
    '-Command',
    `$config = Get-Item -LiteralPath '${join(root, 'config.env').replace(/'/g, "''")}'; $resident = Get-Item -LiteralPath '${join(root, 'resident.env').replace(/'/g, "''")}'; $configAcl = $config.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access); $deny = New-Object System.Security.AccessControl.FileSystemAccessRule((New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-546')), 'Read', 'None', 'None', 'Deny'); $configAcl.AddAccessRule($deny); $config.SetAccessControl($configAcl); $residentAcl = $resident.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access); $extra = New-Object System.Security.AccessControl.FileSystemAccessRule((New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-545')), 'FullControl', 'None', 'None', 'Allow'); $residentAcl.AddAccessRule($extra); $resident.SetAccessControl($residentAcl)`,
  ], { encoding: 'utf8', timeout: 60000 });
  assert.equal(mutate.status, 0, outputOf(mutate));
  const denied = runAcl(root, 'verify-only');
  const deniedOut = outputOf(denied);
  assert.notEqual(denied.status, 0, deniedOut);
  assert.match(deniedOut, /BACKUP_ACL_DENY_ACE path=/);
  const repairDeny = spawnSync(PS, [
    ...PS_BASE_ARGS,
    '-Command',
    `$config = Get-Item -LiteralPath '${join(root, 'config.env').replace(/'/g, "''")}'; $acl = $config.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access); foreach ($rule in @($acl.Access)) { if ($rule.AccessControlType -eq 'Deny') { [void]$acl.RemoveAccessRule($rule) } }; $config.SetAccessControl($acl)`,
  ], { encoding: 'utf8', timeout: 60000 });
  assert.equal(repairDeny.status, 0, outputOf(repairDeny));
  const unexpected = runAcl(root, 'verify-only');
  const unexpectedOut = outputOf(unexpected);
  assert.notEqual(unexpected.status, 0, unexpectedOut);
  assert.match(unexpectedOut, /BACKUP_ACL_UNEXPECTED_PRINCIPAL path=/);
});

test('backup ACL failure cleanup removes an unreadable protected tree', { skip: aclSkip }, () => {
  const root = makeTempDir('b1-acl-cleanup-');
  writePopulatedBackup(root);
  const result = runAcl(root, 'fail-cleanup');
  const out = outputOf(result);
  assert.notEqual(result.status, 0, out);
  assert.match(out, /EXERCISE_BACKUP_ACL_FORCED_FAILURE/);
  assert.match(out, /BACKUP_FAILED_CLEANUP=REMOVED/);
  assert.match(out, /UPGRADE_ABORTED_BEFORE_MODIFY backup=/);
  assert.equal(existsSync(root), false);
  assert.equal(/BACKUP_FAILED_CLEANUP=FAILED/.test(out), false);
  assert.equal(/STILL_UNREADABLE/.test(out), false);
});

test('Protect-BackupAcl rejects a junction without following it', { skip: aclSkip }, () => {
  const root = makeTempDir('b1-acl-reparse-');
  const backup = join(root, 'backup');
  const target = join(root, 'target');
  mkdirSync(backup, { recursive: true });
  mkdirSync(target, { recursive: true });
  writeFileSync(join(backup, 'config.env'), 'DRILL_FAKE_CONFIG\n');
  writeFileSync(join(target, 'secret.txt'), 'not-a-secret-fixture\n');
  const link = join(backup, 'link');
  const linked = spawnSync('cmd.exe', ['/c', 'mklink', '/J', link, target], { encoding: 'utf8' });
  assert.equal(linked.status, 0, outputOf(linked));
  try {
    const result = runAcl(backup, 'rewrite');
    const out = outputOf(result);
    assert.notEqual(result.status, 0, out);
    assert.match(out, /BACKUP_ACL_REPARSE_POINT /);
    assert.equal(readFileSync(join(target, 'secret.txt'), 'utf8'), 'not-a-secret-fixture\n');
  } finally {
    spawnSync('cmd.exe', ['/c', 'rmdir', link], { encoding: 'utf8' });
  }
});
