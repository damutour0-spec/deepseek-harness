// Static checks for the controlled node deployment scripts (no execution).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const NODE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'node');

function read(rel) {
  return readFileSync(join(NODE_DIR, rel), 'utf8');
}

test('controlled node upgrade script contains the required S0-3 safeguards', () => {
  const script = read('b-1-node-upgrade.ps1');
  assert.match(script, /\[CmdletBinding\(\)\]/);
  assert.match(script, /# Status: DRAFT \/ OFFLINE PREPARATION ONLY/);
  assert.match(script, /Copy-PayloadFiles \$ExtractRoot \$NodeAgentDir \$BundlesDir \$files/);
  assert.match(script, /config\.env/);
  assert.match(script, /resident\.env/);
  assert.match(script, /Test-InstalledManifest/);
  assert.match(script, /MANIFEST_RAW_MATCH=/);
  assert.match(script, /Get-MetaDigest/);
  assert.match(script, /backup-info\.json/);
  assert.match(script, /ROLLBACK\.txt/);
  assert.match(script, /artifact-skill-provider\/test\/provider\.test\.mjs/);
  assert.match(script, /ontology-provider\/test\/provider\.test\.mjs/);
  assert.match(script, /NodeAgentRuntimeAllowlist/);
  assert.match(script, /AUTO_ROLLBACK/);
  assert.match(script, /if \(-not \$Apply\)/);
});

test('upgrade script enforces frozen LF1 identity inputs and approved hashes', () => {
  const script = read('b-1-node-upgrade.ps1');
  assert.match(script, /\$ApprovedIdentities/);
  assert.match(script, /782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0/);
  assert.match(script, /c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630/);
  assert.match(script, /PayloadDigest = 'sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8'/);
  assert.match(script, /PayloadDigest = 'sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d'/);
  assert.match(script, /EmbeddedManifestSha256 = '6a0afaae1dc3eb8c6e264cd10c8a0ae9395eeaad9c0d0884ed1ec0a1efd62e71'/);
  assert.match(script, /EmbeddedManifestSha256 = '42c6fca1b922aca0adb708b55a28139a82617ea68868cd8f29b85cd75e5feb16'/);
  assert.match(script, /EmbeddedManifestSize = 13909/);
  assert.match(script, /EmbeddedManifestSize = 13904/);
  assert.match(script, /MISSING_FROZEN_IDENTITY_INPUTS/);
  assert.match(script, /UNAPPROVED_FROZEN_VERSION/);
  assert.match(script, /FROZEN_FILE_COUNT_MISMATCH/);
  assert.match(script, /FROZEN_ZIP_SHA256_NOT_APPROVED/);
  assert.match(script, /ZIP_SIZE_MISMATCH/);
  assert.match(script, /ZIP_SHA256_MISMATCH/);
  assert.match(script, /FROZEN_IDENTITY_OK/);
  assert.match(script, /function Test-ZipAndManifestIdentity/);
  assert.match(script, /EXTRACT_MANIFEST_SIZE_MISMATCH/);
  assert.match(script, /EXTRACT_MANIFEST_SHA256_MISMATCH/);
  assert.match(script, /EXTRACT_MANIFEST_MISMATCH_ZIP_INTERNAL/);
  assert.match(script, /PAYLOAD_DIGEST_MISMATCH/);
  assert.match(script, /ZIP_PAYLOAD_RAW_MATCH=/);
  assert.match(script, /ZIP_PAYLOAD_SHA256_MISMATCH/);
  assert.match(script, /ZIP_MANIFEST_MISSING/);
  assert.match(script, /function Resolve-RelativePath/);
});

test('upgrade script stops task before backup and has ACL/rollback hardening', () => {
  const script = read('b-1-node-upgrade.ps1');
  const stopIndex = script.indexOf("Say 'PRE_BACKUP_STOP_BEGIN'");
  const backupIndex = script.indexOf('New-Item -ItemType Directory -Path $backupDir');
  assert.ok(stopIndex > 0, 'missing pre-backup stop marker');
  assert.ok(backupIndex > stopIndex, 'backup creation must follow pre-backup stop');
  assert.match(script, /STOP_BEFORE_BACKUP_FAILED/);
  assert.match(script, /UPGRADE_ABORTED_BEFORE_BACKUP/);
  assert.match(script, /TASK_RESTORE_AFTER_STOP_FAILURE/);
  assert.match(script, /TASK_RESTORE_AFTER_BACKUP_FAILURE/);
  const backupTryIndex = script.indexOf('$backupCreated = $false');
  const preManifestIndex = script.indexOf('$preNodeAgentManifest = @(Get-TreeManifest $NodeAgentDir)');
  const backupCreateIndex = script.indexOf('New-Item -ItemType Directory -Path $backupDir');
  assert.ok(backupTryIndex > 0 && preManifestIndex > backupTryIndex && backupCreateIndex > preManifestIndex,
    'pre-backup tree manifest capture must be inside the guarded backup try block');
  assert.match(script, /function Protect-BackupAcl/);
  assert.match(script, /function Initialize-BackupAclPolicy/);
  assert.match(script, /function Get-AclSids/);
  assert.match(script, /function Assert-BackupAclObject/);
  assert.match(script, /function Remove-FailedBackup/);
  assert.match(script, /function Enable-BackupCleanupAccess/);
  assert.match(script, /SetAccessRuleProtection\(\$true, \$false\)/);
  assert.match(script, /AccessControlSections\]::Access/);
  assert.match(script, /BACKUP_ACL_EMPTY_DACL/);
  assert.match(script, /BACKUP_ACL_ALLOWED_SID_MISSING/);
  assert.match(script, /BACKUP_ACL_DENY_ACE/);
  assert.match(script, /BACKUP_ACL_REPARSE_POINT/);
  assert.match(script, /BACKUP_ACL_ICACLS_NOT_FOUND/);
  assert.match(script, /BACKUP_ACL_NOT_READABLE/);
  assert.match(script, /BACKUP_ACL_SID_SET_MISMATCH/);
  assert.match(script, /ROLE_REQUIRED/);
  assert.match(script, /ROLE_REJECTED/);
  assert.match(script, /BASELINE_ONLY_VERSION_REJECTED/);
  assert.match(script, /BASELINE_ONLY_ROLLBACK_REJECTED/);
  assert.match(script, /TASK_NAME_NOT_ALLOWED MfgDshNodeAgentResident/);
  assert.equal(script.includes('Enable-ScheduledTask'), false);
  assert.match(script, /Get-ChildItem -LiteralPath \$dir -Force/);
  assert.equal(script.includes("/inheritance:r"), false);
  assert.equal(script.includes("Get-ChildItem -LiteralPath $Path -Recurse -Force"), false);
  assert.match(script, /BACKUP_ACL=/);
  assert.match(script, /backup-acl\.txt/);
  assert.match(script, /BACKUP_ACL_UNEXPECTED_PRINCIPAL/);
  assert.match(script, /BACKUP_FAILED_CLEANUP/);
  assert.match(script, /ROLLBACK_CONFIG_SHA256_VERIFIED=True/);
  assert.match(script, /Compare-ConfigState \$Info\.configBefore \$restoredConfig/);
  assert.match(script, /Compare-ConfigState \$Info\.residentEnvBefore \$restoredResident/);
  assert.match(script, /\$PSCommandPath/);
  assert.equal(script.includes(' -File deploy\\node\\b-1-node-upgrade.ps1'), false);
  assert.match(script, /EOL_STATS crlf=/);
  assert.match(script, /loneCr=/);
  assert.match(script, /PACKAGE_OR_INSTALL_HAS_BAD_EOL/);
  assert.match(script, /\$StrictUtf8/);
  assert.match(script, /AUTO_ROLLBACK_WARNING/);
  assert.match(script, /WARNING: SkipTaskStop set/);
  assert.match(script, /ALLOW_CRLF_REQUIRES_APPROVAL_REF/);
  assert.match(script, /AllowCrlfApproval/);
  assert.match(script, /GetEnvironmentVariable\('RESIDENT_CONFIG', 'Process'\)/);
  assert.match(script, /GetEnvironmentVariable\('RESIDENT_CONFIG', 'Machine'\)/);
  assert.match(script, /GetEnvironmentVariable\('RESIDENT_CONFIG', 'User'\)/);
  assert.match(script, /ResidentEnvSource/);
});

test('canonical SYSTEM task XML matches the S0-exported attributes', () => {
  const xmlPath = join(NODE_DIR, 'tasks', 'MfgDshNodeAgentSystem.xml');
  assert.equal(existsSync(xmlPath), true);
  const xml = readFileSync(xmlPath, 'utf8');
  assert.match(xml, /<Task version="1\.3"/);
  assert.match(xml, /<UserId>S-1-5-18<\/UserId>/);
  assert.match(xml, /<RunLevel>HighestAvailable<\/RunLevel>/);
  assert.match(xml, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
  assert.match(xml, /<DisallowStartIfOnBatteries>false<\/DisallowStartIfOnBatteries>/);
  assert.match(xml, /<StopIfGoingOnBatteries>false<\/StopIfGoingOnBatteries>/);
  assert.match(xml, /<Count>3<\/Count>\s*<Interval>PT1M<\/Interval>/);
  assert.match(xml, /<BootTrigger \/>/);
  assert.match(xml, /<WorkingDirectory>C:\\eaagp\\node-agent<\/WorkingDirectory>/);
});

test('installer cmd files enforce legacy retirement and XML-based system registration', () => {
  const legacy = read('install-resident-task.cmd');
  assert.match(legacy, /LEGACY \/ DO NOT RUN/);
  assert.match(legacy, /exit \/b 1/);
  assert.equal(/schtasks\s+\/Create/i.test(legacy), false);

  const system = read('install-system-task.cmd');
  assert.match(system, /PENDING A\/C REVIEW/);
  assert.match(system, /\/INSTALL/);
  assert.match(system, /WindowsPrincipal/);
  assert.match(system, /IsInRole/);
  assert.match(system, /WindowsBuiltInRole\]::Administrator/);
  assert.match(system, /set ELEVATED=0/);
  assert.equal(/net session/.test(system), false);
  assert.match(system, /LEGACY_TASK_CHECK/);
  assert.match(system, /MfgDshNodeAgentResident/);
  assert.match(system, /BLOCKED: legacy task/);
  assert.match(system, /Disabled/);
  assert.match(system, /Export-ScheduledTask/);
  assert.match(system, /BACKUP_ROOT=C:\\eaagp\\backups\\item117-system-task-/);
  assert.match(system, /BACKUP_META/);
  assert.match(system, /backup-status\.txt/);
  assert.match(system, /Refusing \/F overwrite/);
  assert.match(system, /schtasks \/Create \/TN "%TASK_NAME%" \/XML "%XML%" \/F/);
  assert.match(system, /tasks\\MfgDshNodeAgentSystem\.xml/);
  assert.match(system, /set TASK_NAME=MfgDshNodeAgentSystem/);
  assert.equal(/set TASK_NAME=MfgDshNodeAgentResident/.test(system), false);
  const legacyIdx = system.indexOf('LEGACY_TASK_CHECK');
  const backupIdx = system.indexOf('Export-ScheduledTask');
  const createIdx = system.indexOf('schtasks /Create /TN');
  assert.ok(legacyIdx > 0 && backupIdx > legacyIdx && createIdx > backupIdx);
});

test('deploy/node/README.md documents status, hashes, delivery, drills, and legacy risk', () => {
  const readme = read('README.md');
  assert.match(readme, /PENDING A\/C REVIEW/);
  assert.match(readme, /PASS WITH OBSERVATIONS/);
  assert.match(readme, /NOT EXECUTED/);
  assert.match(readme, /b-1-node-upgrade\.ps1/);
  assert.match(readme, /Rollback/);
  assert.match(readme, /e8c910da0e5626c99f8676ac123bc9238076142ae4bda1231fdfd53373453972/);
  assert.match(readme, /aa1a200957b8f49bb291abc0bd79f5698a0bea84e0e50d8acb636134c9dc0c5f/);
  assert.match(readme, /0eac78b24f1e7438c13756b52bd9b0a9c300f803b7ea58a7f6937d5d2ab35796/);
  assert.match(readme, /bfbf59186a41e8a34c8f9ca12839df8a154b7517b809a4f05d36c899c051849a/);
  assert.match(readme, /ec7864001318dd15d3636b13c9eeceee715e697c7721b1481652b52ca7b727c2/);
  assert.match(readme, /cc0b064b60c62ed96479897700c270f2c5eee3983454dc866ac2b2ae141f43e7/);
  assert.match(readme, /e53fd67e362d6201513ea7e42bbdd5984e581de8711c622bc58a47f2c291ac3c/);
  assert.match(readme, /Delivery to node/);
  assert.match(readme, /Pre-window isolated dry-run and rollback drill/);
  assert.match(readme, /Maintenance-window prerequisites/);
  assert.match(readme, /Export-ScheduledTask/);
  assert.match(readme, /MfgDshNodeAgentResident/);
  assert.match(readme, /item117-resident-task/);
  assert.match(readme, /A\/C witness/);
  assert.match(readme, /payloadDigest = sha256:d5c6dc4b/);
  assert.match(readme, /Process, then Machine, then User/);
  assert.match(readme, /node-agent\/install-resident-task\.cmd/);
  assert.match(readme, /FORBIDDEN/);
  assert.match(readme, /PSScriptAnalyzer: \*\*NOT AVAILABLE\*\*/);
});
