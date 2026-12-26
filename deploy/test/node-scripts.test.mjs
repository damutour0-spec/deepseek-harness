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
  assert.match(system, /schtasks \/Create \/TN "%TASK_NAME%" \/XML "%XML%" \/F/);
  assert.match(system, /tasks\\MfgDshNodeAgentSystem\.xml/);
  assert.match(system, /set TASK_NAME=MfgDshNodeAgentSystem/);
  assert.equal(/set TASK_NAME=MfgDshNodeAgentResident/.test(system), false);
});

test('deploy/node/README.md documents status and rollback', () => {
  const readme = read('README.md');
  assert.match(readme, /NOT EXECUTED/);
  assert.match(readme, /b-1-node-upgrade\.ps1/);
  assert.match(readme, /Rollback/);
});
