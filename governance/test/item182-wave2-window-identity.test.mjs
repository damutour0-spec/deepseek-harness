import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertPreregTarget, labNodeIds } from '../../.tasks/in-progress/ITEM-182-EXTERNAL-LAB/lab182-node-prereg.mjs';
import { REQUIRED_IMAGE_ID, REQUIRED_IMAGE_TAG, runPreflight } from '../../.tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs';
import { opensslAvailable, verifyLabRit } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-materials.mjs';
import { provisionRunTree } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-run-tree.mjs';
import {
  buildWindowPlan,
  configValuesFromInput,
  loadWindowConfig,
  materializeNodeConfig,
  nodeAgentEnv,
  parseEnvAssignments,
  resolveWindowGovernanceImage,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const runDir = `/tmp/eaagp-wave2-20261228-win-lab182-${process.pid}`;
const FAKE_TAG = 'deploy-governance:wave2-lab-7da6fee-20261227';
const FAKE_ID = `sha256:${'cd'.repeat(32)}`;
const OLD_NODE = 'node.lab.wave2';
const OLD_INSTANCE = 'dsh.lab.wave2.node';

function check(result, id) {
  return result.checks.find((item) => item.id === id);
}

function replaceAssignment(text, key, value) {
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  assert.match(text, pattern, key);
  return text.replace(pattern, `${key}=${value}`);
}

function withoutOldNames(label, text) {
  assert.equal(String(text).includes(OLD_NODE), false, label);
  assert.equal(String(text).includes(OLD_INSTANCE), false, label);
}

test('window plan and backfilled image use the provisioned run tree', async (t) => {
  if (!opensslAvailable()) {
    t.skip('openssl is not available');
    return;
  }
  const built = provisionRunTree({ runDir, repoRoot: root });
  assert.equal(built.ok, true, JSON.stringify(built.reasons ?? built));
  t.after(() => rmSync(runDir, { recursive: true, force: true }));
  const envText = readFileSync(join(runDir, '.env.lab182'), 'utf8');
  const labEnv = readFileSync(join(runDir, 'lab.env'), 'utf8');
  const configOnDisk = readFileSync(join(runDir, 'node-agent', 'config.env'), 'utf8');
  const context = JSON.parse(readFileSync(join(runDir, 'auth', 'context.json'), 'utf8'));
  const loaded = loadWindowConfig(envText);
  assert.equal(loaded.config.nodeId, 'node.lab.182');
  assert.equal(loaded.config.instanceId, 'dsh.lab182.node.lab.182');
  assert.equal(loaded.config.sessionResourceId, 'dshres.lab182.node.lab.182');
  const agentEnv = nodeAgentEnv(loaded.config);
  assert.equal(agentEnv.NODE_ID, 'node.lab.182');
  assert.equal(agentEnv.INSTANCE_ID, 'dsh.lab182.node.lab.182');
  assert.equal(agentEnv.RIT_RESOURCE_ID, 'dshres.lab182.node.lab.182');
  assert.equal(agentEnv.SESSION_RESOURCE_ID, 'dshres.lab182.node.lab.182');
  const plan = buildWindowPlan({ ...loaded.config, runDir, envFile: join(runDir, '.env.lab182') });
  const step = plan.steps.find((item) => item.id === 'Step4b-node-agent');
  const command = step.actions.find((item) => item.kind === 'spawn-background').command;
  assert.equal(command.env.NODE_ID, 'node.lab.182');
  assert.equal(command.env.INSTANCE_ID, 'dsh.lab182.node.lab.182');
  assert.equal(command.env.RIT_RESOURCE_ID, 'dshres.lab182.node.lab.182');
  assert.equal(command.env.SESSION_RESOURCE_ID, 'dshres.lab182.node.lab.182');
  assert.equal(plan.windowConfig.nodeId, 'node.lab.182');
  assert.equal(plan.windowConfig.instanceId, 'dsh.lab182.node.lab.182');
  const template = readFileSync(join(root, '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/node-agent.config.env.example'), 'utf8');
  const materialized = materializeNodeConfig(template, configValuesFromInput(loaded.config));
  assert.match(materialized, /^NODE_ID=node\.lab\.182$/m);
  assert.match(materialized, /^INSTANCE_ID=dsh\.lab182\.node\.lab\.182$/m);
  assert.match(materialized, /^RIT_RESOURCE_ID=dshres\.lab182\.node\.lab\.182$/m);
  assert.match(materialized, /^SESSION_RESOURCE_ID=dshres\.lab182\.node\.lab\.182$/m);
  for (const [label, text] of [['env', envText], ['lab', labEnv], ['config', configOnDisk], ['materialized', materialized], ['agent', JSON.stringify(agentEnv)]]) {
    withoutOldNames(label, text);
  }
  assert.equal(context.resourceId, 'dshres.lab182.node.lab.182');
  const cert = new X509Certificate(readFileSync(join(runDir, 'certs', 'node.lab.182.pem')));
  assert.match(cert.subject, /node\.lab\.182/);
  assert.match(cert.subjectAltName, /DNS:node\.lab\.182/);
  const token = readFileSync(join(runDir, 'auth', 'rit.token'), 'utf8').trim();
  const verified = verifyLabRit(token, readFileSync(join(runDir, 'keys', 'rit-public.pem'), 'utf8'), {
    nodeId: 'node.lab.182',
    resourceId: 'dshres.lab182.node.lab.182',
    tenantId: 'tenant-a',
  });
  assert.equal(verified.ok, true, verified.reasons.join(','));
  assert.equal(verified.nodeId, 'node.lab.182');
  assert.equal(verified.resourceId, 'dshres.lab182.node.lab.182');
  const ids = labNodeIds(parseEnvAssignments(envText));
  assert.equal(ids.nodeId, 'node.lab.182');
  assert.equal(ids.instanceId, 'dsh.lab182.node.lab.182');
  assert.equal(ids.resourceId, 'dshres.lab182.node.lab.182');
  assertPreregTarget({
    nodeId: ids.nodeId,
    instanceId: ids.instanceId,
    resourceId: ids.resourceId,
    tenantId: 'tenant-a',
    nodeFingerprint: `${'AA:'.repeat(31)}AA`,
    host: '127.0.0.1',
    port: 15432,
    database: 'mfg_governance_lab',
    env: parseEnvAssignments(envText),
  });
  assert.equal(nodeAgentEnv().NODE_ID, 'node.lab.182');
  assert.equal(nodeAgentEnv().INSTANCE_ID, 'dsh.lab182.node.lab.182');
  const source = envText;
  assert.notEqual(FAKE_ID, REQUIRED_IMAGE_ID);
  assert.equal(FAKE_ID.startsWith('sha256:'), true);
  let paired = replaceAssignment(source, 'LAB_GOVERNANCE_IMAGE_TAG', FAKE_TAG);
  paired = replaceAssignment(paired, 'LAB_GOVERNANCE_IMAGE_ID', FAKE_ID);
  paired += `WAVE2_EXPECTED_IMAGE_TAG=${FAKE_TAG}\nWAVE2_EXPECTED_IMAGE_ID=${FAKE_ID}\n`;
  const resolved = resolveWindowGovernanceImage({
    env: parseEnvAssignments(paired),
    imageRef: FAKE_TAG,
    expectedImageDigest: FAKE_ID,
  });
  assert.equal(resolved.ok, true, resolved.reasons.join(','));
  assert.equal(resolved.wave2NewImage, true);
  assert.equal(resolved.imageRef, FAKE_TAG);
  assert.equal(resolved.expectedImageDigest, FAKE_ID);
  const inspect = buildWindowPlan({ imageRef: resolved.imageRef, expectedImageDigest: resolved.expectedImageDigest })
    .steps.find((item) => item.id === 'Step1-run-base')
    .actions.find((item) => item.kind === 'image-inspect');
  assert.equal(inspect.command.args.at(-1), FAKE_TAG);
  const half = paired.replace(/^WAVE2_EXPECTED_IMAGE_ID=.*\n/m, '');
  assert.equal(resolveWindowGovernanceImage({ env: parseEnvAssignments(half) }).ok, false);
  const productionId = replaceAssignment(replaceAssignment(paired, 'LAB_GOVERNANCE_IMAGE_ID', REQUIRED_IMAGE_ID), 'WAVE2_EXPECTED_IMAGE_ID', REQUIRED_IMAGE_ID);
  assert.equal(resolveWindowGovernanceImage({ env: parseEnvAssignments(productionId) }).reasons.includes('production-image-id'), true);
  const productionTag = replaceAssignment(replaceAssignment(paired, 'LAB_GOVERNANCE_IMAGE_TAG', REQUIRED_IMAGE_TAG), 'WAVE2_EXPECTED_IMAGE_TAG', REQUIRED_IMAGE_TAG);
  assert.equal(resolveWindowGovernanceImage({ env: parseEnvAssignments(productionTag) }).ok, false);
  const absent = source;
  assert.equal(resolveWindowGovernanceImage({ env: parseEnvAssignments(absent) }).requested, false);
  const evidenceDir = mkdtempSync(join(tmpdir(), 'eaagp-lab182-img-'));
  const envFile = join(evidenceDir, '.env.lab182');
  writeFileSync(envFile, paired);
  t.after(() => rmSync(evidenceDir, { recursive: true, force: true }));
  const result = await runPreflight({
    envFile,
    composeFile: join(root, '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/compose.lab182.yml'),
    caddyFile: join(root, '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/Caddyfile.lab182'),
    evidenceDir,
    processEnv: {},
    spawnImpl(bin, args) {
      assert.equal(bin, 'docker');
      if (args[0] === 'compose') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'image' && args.at(-1) === FAKE_TAG) return { status: 0, stdout: `${FAKE_ID}\n`, stderr: '' };
      return { status: 1, stdout: '', stderr: 'unexpected' };
    },
  });
  assert.equal(check(result, 'compose-image-tag-matches').ok, true);
  assert.equal(check(result, 'image-id-recorded').ok, true);
  assert.equal(check(result, 'image-id-inspected').ok, true);
  assert.equal(check(result, 'image-not-production').ok, true);
  assert.equal(check(result, 'wave2-expected-image').ok, true);
  assert.equal(result.fingerprint.wave2NewImage, true);
  assert.equal(result.fingerprint.expectedTag, FAKE_TAG);
  assert.equal(result.fingerprint.expectedId, FAKE_ID);
  assert.notEqual(result.fingerprint.expectedId, REQUIRED_IMAGE_ID);
  const imageFailures = (result.failedChecks ?? []).filter((id) => /image|wave2-expected/.test(id));
  assert.deepEqual(imageFailures, []);
});
