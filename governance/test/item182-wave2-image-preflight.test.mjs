import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  REQUIRED_IMAGE_ID,
  REQUIRED_IMAGE_TAG,
  resolveExpectedGovernanceImage,
  runPreflight,
} from '../../.tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const NEW_TAG = 'deploy-governance:wave2-lab-2c60f8d-20261227';
const NEW_ID = `sha256:${'ab'.repeat(32)}`;
const BAD_ID = 'sha256:abcd';

function check(result, id) {
  return result.checks.find((item) => item.id === id);
}

function dockerStub(ids) {
  const seen = [];
  const spawnImpl = (bin, args) => {
    assert.equal(bin, 'docker');
    seen.push(args);
    if (args[0] === 'compose') return { status: 0, stdout: '', stderr: '' };
    if (args[0] === 'image') {
      const id = ids[args.at(-1)];
      return id ? { status: 0, stdout: `${id}\n`, stderr: '' } : { status: 1, stdout: '', stderr: 'missing' };
    }
    return { status: 1, stdout: '', stderr: 'unexpected' };
  };
  return { spawnImpl, seen };
}

async function preflight(lines, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'eaagp-lab182-img-'));
  const envFile = join(dir, '.env.lab182');
  writeFileSync(envFile, `${lines.join('\n')}\n`);
  try {
    return await runPreflight({
      envFile,
      composeFile: join(root, '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/compose.lab182.yml'),
      caddyFile: join(root, '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/Caddyfile.lab182'),
      evidenceDir: dir,
      processEnv: {},
      ...options,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('wave2 image expectation accepts only a paired isolated tag and id', () => {
  assert.equal(resolveExpectedGovernanceImage().wave2NewImage, false);
  assert.equal(resolveExpectedGovernanceImage().id, REQUIRED_IMAGE_ID);
  const accepted = resolveExpectedGovernanceImage({ env: { WAVE2_EXPECTED_IMAGE_TAG: NEW_TAG, WAVE2_EXPECTED_IMAGE_ID: NEW_ID } });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.wave2NewImage, true);
  assert.equal(accepted.tag, NEW_TAG);
  const productionTag = resolveExpectedGovernanceImage({ env: { WAVE2_EXPECTED_IMAGE_TAG: REQUIRED_IMAGE_TAG, WAVE2_EXPECTED_IMAGE_ID: NEW_ID } });
  assert.equal(productionTag.ok, false);
  assert.equal(productionTag.reasons.includes('production-tag'), true);
  const productionId = resolveExpectedGovernanceImage({ env: { WAVE2_EXPECTED_IMAGE_TAG: NEW_TAG, WAVE2_EXPECTED_IMAGE_ID: REQUIRED_IMAGE_ID } });
  assert.equal(productionId.ok, false);
  assert.equal(productionId.reasons.includes('production-image-id'), true);
  const badDigest = resolveExpectedGovernanceImage({ env: { WAVE2_EXPECTED_IMAGE_TAG: NEW_TAG, WAVE2_EXPECTED_IMAGE_ID: BAD_ID } });
  assert.equal(badDigest.reasons.includes('wave2-id-shape'), true);
  const half = resolveExpectedGovernanceImage({ env: { WAVE2_EXPECTED_IMAGE_TAG: NEW_TAG } });
  assert.equal(half.reasons.includes('wave2-expected-incomplete'), true);
  const otherTag = resolveExpectedGovernanceImage({ env: { WAVE2_EXPECTED_IMAGE_TAG: 'deploy-governance:other', WAVE2_EXPECTED_IMAGE_ID: NEW_ID } });
  assert.equal(otherTag.reasons.includes('wave2-tag-shape'), true);
  const cli = resolveExpectedGovernanceImage({
    env: { WAVE2_EXPECTED_IMAGE_TAG: REQUIRED_IMAGE_TAG, WAVE2_EXPECTED_IMAGE_ID: REQUIRED_IMAGE_ID },
    cliTag: NEW_TAG,
    cliId: NEW_ID,
  });
  assert.equal(cli.ok, true);
  assert.equal(cli.tag, NEW_TAG);
  assert.equal(cli.id, NEW_ID);
});

test('preflight accepts the wave2 image and keeps the legacy image when the pair is absent', async () => {
  const wave = dockerStub({ [NEW_TAG]: NEW_ID });
  const accepted = await preflight([
    'COMPOSE_PROJECT_NAME=eaagp-lab182',
    `LAB_GOVERNANCE_IMAGE_TAG=${NEW_TAG}`,
    `LAB_GOVERNANCE_IMAGE_ID=${NEW_ID}`,
    `WAVE2_EXPECTED_IMAGE_TAG=${NEW_TAG}`,
    `WAVE2_EXPECTED_IMAGE_ID=${NEW_ID}`,
  ], { spawnImpl: wave.spawnImpl });
  assert.equal(check(accepted, 'compose-image-tag-matches').ok, true);
  assert.equal(check(accepted, 'image-id-recorded').ok, true);
  assert.equal(check(accepted, 'image-id-inspected').ok, true);
  assert.equal(check(accepted, 'image-not-production').ok, true);
  assert.equal(check(accepted, 'wave2-expected-image').ok, true);
  assert.equal(accepted.fingerprint.wave2NewImage, true);
  assert.equal(accepted.fingerprint.expectedTag, NEW_TAG);
  assert.equal(accepted.fingerprint.expectedId, NEW_ID);
  assert.equal(accepted.fingerprint.image.requiredId, NEW_ID);
  assert.equal(accepted.fingerprint.compose.requiredImageId, NEW_ID);
  assert.equal(wave.seen.some((args) => args.at(-1) === NEW_TAG), true);
  assert.equal(wave.seen.some((args) => args.at(-1) === REQUIRED_IMAGE_TAG), false);
  assert.equal(JSON.stringify(accepted.fingerprint.image).includes(NEW_ID), true);

  const legacy = dockerStub({ [REQUIRED_IMAGE_TAG]: REQUIRED_IMAGE_ID });
  const old = await preflight([
    'COMPOSE_PROJECT_NAME=eaagp-lab182',
    `LAB_GOVERNANCE_IMAGE_TAG=${REQUIRED_IMAGE_TAG}`,
    `LAB_GOVERNANCE_IMAGE_ID=${REQUIRED_IMAGE_ID}`,
  ], { spawnImpl: legacy.spawnImpl });
  assert.equal(check(old, 'image-id-recorded').ok, true);
  assert.equal(check(old, 'image-id-inspected').ok, true);
  assert.equal(check(old, 'compose-image-tag-matches').ok, true);
  assert.equal(check(old, 'wave2-expected-image'), undefined);
  assert.equal(check(old, 'image-not-production'), undefined);
  assert.equal(old.fingerprint.wave2NewImage, false);
  assert.equal(old.fingerprint.image.requiredId, REQUIRED_IMAGE_ID);
  assert.equal(old.fingerprint.knownImageLimitations.imageId, REQUIRED_IMAGE_ID);

  const rejected = await preflight([
    'COMPOSE_PROJECT_NAME=eaagp-lab182',
    `LAB_GOVERNANCE_IMAGE_TAG=${NEW_TAG}`,
    `LAB_GOVERNANCE_IMAGE_ID=${REQUIRED_IMAGE_ID}`,
    `WAVE2_EXPECTED_IMAGE_TAG=${NEW_TAG}`,
    `WAVE2_EXPECTED_IMAGE_ID=${REQUIRED_IMAGE_ID}`,
  ], { spawnImpl: dockerStub({}).spawnImpl });
  assert.equal(check(rejected, 'wave2-expected-image').ok, false);
  assert.equal(check(rejected, 'image-not-production').ok, false);
  assert.equal(check(rejected, 'image-id-recorded').ok, false);
  assert.equal(check(rejected, 'image-id-inspected').ok, false);
  assert.equal(rejected.fingerprint.wave2NewImage, false);
  assert.equal(rejected.fingerprint.knownImageLimitations.imageId, REQUIRED_IMAGE_ID);
});
