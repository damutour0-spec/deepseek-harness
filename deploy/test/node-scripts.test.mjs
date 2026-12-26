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
  assert.match(script, /MISSING_FROZEN_IDENTITY_INPUTS/);
  assert.match(script, /UNAPPROVED_FROZEN_VERSION/);
  assert.match(script, /FROZEN_FILE_COUNT_MISMATCH/);
  assert.match(script, /FROZEN_ZIP_SHA256_NOT_APPROVED/);
  assert.match(script, /ZIP_SIZE_MISMATCH/);
  assert.match(script, /ZIP_SHA256_MISMATCH/);
  assert.match(script, /FROZEN_IDENTITY_OK/);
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
  assert.match(script, /function Protect-BackupAcl/);
  assert.match(script, /\/inheritance:r/);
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
  assert.match(script, /GetEnvironmentVariable\('RESIDENT_CONFIG', 'Process'\)/);
  assert.match(script, /GetEnvironmentVariable\('RESIDENT_CONFIG', 'Machine'\)/);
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
  assert.match(system, /net session/);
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
  assert.match(readme, /NOT EXECUTED/);
  assert.match(readme, /b-1-node-upgrade\.ps1/);
  assert.match(readme, /Rollback/);
  assert.match(readme, /d09fa08ce9df626505b9e2c6fc98c040f60cdd36ca69e63cbfe1563bf6cbd6ba/);
  assert.match(readme, /901e1271bdaaf80b871341e8e78ac1e9d168c545e9359ae800dd52ce1f41fb10/);
  assert.match(readme, /cc0b064b60c62ed96479897700c270f2c5eee3983454dc866ac2b2ae141f43e7/);
  assert.match(readme, /e53fd67e362d6201513ea7e42bbdd5984e581de8711c622bc58a47f2c291ac3c/);
  assert.match(readme, /Delivery to node/);
  assert.match(readme, /Pre-window isolated dry-run and rollback drill/);
  assert.match(readme, /node-agent\/install-resident-task\.cmd/);
  assert.match(readme, /FORBIDDEN/);
  assert.match(readme, /PSScriptAnalyzer: \*\*NOT AVAILABLE\*\*/);
});
