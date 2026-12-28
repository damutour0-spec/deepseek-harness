import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CERT_FILE_NAMES,
  RAW_RESTORE_BASELINE_COUNTS,
  REQUIRED_IMAGE_ID,
  REQUIRED_IMAGE_TAG,
  SEEDED_FIXTURE_SPECS,
  SEEDED_QMS_TOOL_POLICY,
  SEEDED_RESTORE_BASELINE_COUNTS,
  evaluateRestoreBaselineCounts,
  resolveBaselineCountMode,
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

function exactSeededInventory() {
  return {
    grants: SEEDED_FIXTURE_SPECS.map((s) => s.grantId),
    sessions: SEEDED_FIXTURE_SPECS.map((s) => s.sessionId),
    leases: SEEDED_FIXTURE_SPECS.map((s) => s.leaseId),
    manifests: SEEDED_FIXTURE_SPECS.map((s) => s.manifestId),
    tasks: SEEDED_FIXTURE_SPECS.map((s) => s.taskId),
    fixturePolicies: SEEDED_FIXTURE_SPECS.filter((s) => s.hasPolicy).map((s) => s.policyResource),
    qmsToolPolicyCount: 1,
    allLabNodePolicyCount: 7,
    writeGatePolicyCount: 0,
  };
}

function fakeBaselinePgClient({ counts, seededInventory = null, orphans = {} }) {
  return {
    async connect() {},
    async end() {},
    async query(sql) {
      const text = String(sql).trim();
      if (text === 'SELECT version() AS v') return { rows: [{ v: 'PostgreSQL 16.4 on x86_64-pc-linux-gnu' }] };
      if (text === 'SELECT current_database() AS db') return { rows: [{ db: 'mfg_governance_lab' }] };
      if (text === 'SELECT count(*)::int AS n FROM schema_migrations') return { rows: [{ n: 88 }] };
      if (text.startsWith('SELECT filename FROM schema_migrations')) return { rows: [{ filename: 'migration-v82-runtime-assignment-grant-unique.sql' }] };
      if (text.includes("FROM policy WHERE id::text IN ('20','21','22')")) return { rows: [{ n: 3 }] };
      const countMatch = /^SELECT count\(\*\)::int AS n FROM ([a-z_]+)$/.exec(text);
      if (countMatch) return { rows: [{ n: counts[countMatch[1]] ?? 0 }] };
      if (seededInventory) {
        if (text.includes('SELECT grant_id AS id FROM market_grant')) return { rows: seededInventory.grants.map((id) => ({ id })) };
        if (text.includes('SELECT session_id AS id FROM market_session')) return { rows: seededInventory.sessions.map((id) => ({ id })) };
        if (text.includes('SELECT lease_id AS id FROM market_lease')) return { rows: seededInventory.leases.map((id) => ({ id })) };
        if (text.includes('SELECT session_manifest_id AS id FROM market_session_manifest')) return { rows: seededInventory.manifests.map((id) => ({ id })) };
        if (text.includes('SELECT id FROM task_run')) return { rows: seededInventory.tasks.map((id) => ({ id })) };
        if (text.includes('SELECT resource AS id FROM policy')) return { rows: seededInventory.fixturePolicies.map((id) => ({ id })) };
        if (text.includes('WHERE subject = $1 AND resource = $2 AND action = $3')) return { rows: [{ n: seededInventory.qmsToolPolicyCount }] };
        if (text.includes("WHERE subject = $1 OR resource LIKE '%wave2-b3%'")) return { rows: [{ n: seededInventory.allLabNodePolicyCount }] };
        if (text.includes("WHERE action = 'erp.update_work_order_status'")) return { rows: [{ n: seededInventory.writeGatePolicyCount }] };
      }
      if (text.includes('FROM release_manifest rm WHERE NOT EXISTS (SELECT 1 FROM build_artifact')) return { rows: [{ n: orphans['release_manifest->build_artifact'] ?? 0 }] };
      if (text.includes('FROM package_release pr WHERE NOT EXISTS (SELECT 1 FROM build_artifact')) return { rows: [{ n: orphans['package_release->build_artifact'] ?? 0 }] };
      if (text.includes('FROM market_session_manifest msm WHERE NOT EXISTS (SELECT 1 FROM market_session')) return { rows: [{ n: orphans['market_session_manifest->market_session'] ?? 0 }] };
      if (text.includes('FROM release_manifest rm WHERE NOT EXISTS (SELECT 1 FROM package_release')) return { rows: [{ n: orphans['release_manifest->package_release'] ?? 0 }] };
      if (text.includes("current_setting('transaction_read_only')")) return { rows: [{ ro: 'off' }] };
      if (text === 'SELECT current_user AS u') return { rows: [{ u: 'mfg' }] };
      if (text.includes('has_table_privilege')) return { rows: [{ can_select: true }] };
      if (text.includes("FROM pg_roles WHERE rolname='eaagp_app'")) return { rows: [] };
      throw new Error(`unexpected fake pg query: ${text}`);
    },
  };
}

test('db-restore-baseline-counts enforces exact raw baseline by default and exact seeded baseline only under explicit seeded mode', async () => {
  // 1) Mode resolution fail-closed checks
  assert.deepEqual(resolveBaselineCountMode({}), { ok: true, mode: 'raw', seeded: false, source: 'default-raw', reasons: [] });
  assert.deepEqual(resolveBaselineCountMode({ processEnv: { LAB_FIXTURES_SEEDED: '1' } }), { ok: true, mode: 'seeded', seeded: true, source: 'processEnv:LAB_FIXTURES_SEEDED=1', reasons: [] });
  assert.deepEqual(resolveBaselineCountMode({ fixturesSeeded: true }), { ok: true, mode: 'seeded', seeded: true, source: 'explicit-flag', reasons: [] });
  assert.deepEqual(resolveBaselineCountMode({ fixturesSeeded: false, processEnv: { LAB_FIXTURES_SEEDED: '1' } }), { ok: true, mode: 'raw', seeded: false, source: 'explicit-raw', reasons: [] });
  const inEnvFile = resolveBaselineCountMode({ env: { LAB_FIXTURES_SEEDED: '1' } });
  assert.equal(inEnvFile.ok, false);
  assert.ok(inEnvFile.reasons.includes('fixtures-seeded-in-env-file'));
  for (const bad of ['0', 'true', 'yes', '2', 'seeded']) {
    const invalid = resolveBaselineCountMode({ processEnv: { LAB_FIXTURES_SEEDED: bad } });
    assert.equal(invalid.ok, false, bad);
    assert.ok(invalid.reasons.includes('invalid-fixtures-seeded-flag'), bad);
  }

  // 2) Pure evaluator checks: exact raw, exact seeded, and every negative drift/tamper case
  const rawMode = resolveBaselineCountMode({});
  const seededMode = resolveBaselineCountMode({ processEnv: { LAB_FIXTURES_SEEDED: '1' } });
  assert.equal(evaluateRestoreBaselineCounts({ modeInfo: rawMode, counts: RAW_RESTORE_BASELINE_COUNTS }).ok, true);
  assert.equal(evaluateRestoreBaselineCounts({ modeInfo: rawMode, counts: SEEDED_RESTORE_BASELINE_COUNTS }).ok, false);
  for (const table of Object.keys(RAW_RESTORE_BASELINE_COUNTS)) {
    const plusOne = { ...RAW_RESTORE_BASELINE_COUNTS, [table]: RAW_RESTORE_BASELINE_COUNTS[table] + 1 };
    assert.equal(evaluateRestoreBaselineCounts({ modeInfo: rawMode, counts: plusOne }).ok, false, `raw +1 ${table}`);
    const minusOne = { ...RAW_RESTORE_BASELINE_COUNTS, [table]: RAW_RESTORE_BASELINE_COUNTS[table] - 1 };
    assert.equal(evaluateRestoreBaselineCounts({ modeInfo: rawMode, counts: minusOne }).ok, false, `raw -1 ${table}`);
  }

  const goodInv = exactSeededInventory();
  assert.equal(evaluateRestoreBaselineCounts({ modeInfo: seededMode, counts: SEEDED_RESTORE_BASELINE_COUNTS, seededFixtures: goodInv }).ok, true);
  assert.equal(evaluateRestoreBaselineCounts({ modeInfo: seededMode, counts: RAW_RESTORE_BASELINE_COUNTS, seededFixtures: goodInv }).ok, false);
  for (const table of Object.keys(SEEDED_RESTORE_BASELINE_COUNTS)) {
    const plusOne = { ...SEEDED_RESTORE_BASELINE_COUNTS, [table]: SEEDED_RESTORE_BASELINE_COUNTS[table] + 1 };
    assert.equal(evaluateRestoreBaselineCounts({ modeInfo: seededMode, counts: plusOne, seededFixtures: goodInv }).ok, false, `seeded +1 ${table}`);
    const minusOne = { ...SEEDED_RESTORE_BASELINE_COUNTS, [table]: SEEDED_RESTORE_BASELINE_COUNTS[table] - 1 };
    assert.equal(evaluateRestoreBaselineCounts({ modeInfo: seededMode, counts: minusOne, seededFixtures: goodInv }).ok, false, `seeded -1 ${table}`);
  }
  // Missing 1 deterministic fixture row (even with total count padded to 29) MUST fail
  assert.equal(evaluateRestoreBaselineCounts({
    modeInfo: seededMode,
    counts: SEEDED_RESTORE_BASELINE_COUNTS,
    seededFixtures: { ...goodInv, grants: goodInv.grants.slice(0, 6) },
  }).ok, false);
  // Wrong fixture ID substituting for a real deterministic ID (total still 29) MUST fail
  assert.equal(evaluateRestoreBaselineCounts({
    modeInfo: seededMode,
    counts: SEEDED_RESTORE_BASELINE_COUNTS,
    seededFixtures: { ...goodInv, sessions: ['wave2-b3-forged-session', ...goodInv.sessions.slice(1)] },
  }).ok, false);
  // Extra unexpected wave2-b3-* fixture row (8 fixture rows + 21 raw = 29) MUST fail
  assert.equal(evaluateRestoreBaselineCounts({
    modeInfo: seededMode,
    counts: SEEDED_RESTORE_BASELINE_COUNTS,
    seededFixtures: { ...goodInv, tasks: [...goodInv.tasks, 'wave2-b3-extra-task'] },
  }).ok, false);
  // Policy integrity in seeded mode: missing QMS allow, extra lab policy, or any write-gate policy MUST fail
  assert.equal(evaluateRestoreBaselineCounts({
    modeInfo: seededMode,
    counts: SEEDED_RESTORE_BASELINE_COUNTS,
    seededFixtures: { ...goodInv, qmsToolPolicyCount: 0 },
  }).ok, false);
  assert.equal(evaluateRestoreBaselineCounts({
    modeInfo: seededMode,
    counts: SEEDED_RESTORE_BASELINE_COUNTS,
    seededFixtures: { ...goodInv, allLabNodePolicyCount: 8 },
  }).ok, false);
  assert.equal(evaluateRestoreBaselineCounts({
    modeInfo: seededMode,
    counts: SEEDED_RESTORE_BASELINE_COUNTS,
    seededFixtures: { ...goodInv, writeGatePolicyCount: 1 },
  }).ok, false);
  assert.equal(SEEDED_QMS_TOOL_POLICY.resource, 'qms-tool:qms.search_quality_records');
  assert.equal(CERT_FILE_NAMES.length, 5);

  // 3) End-to-end runPreflight DB check wiring (offline fake pg client; zero real host/DB access)
  const baseEnvLines = [
    'COMPOSE_PROJECT_NAME=eaagp-lab182',
    'LAB_PG_PORT=15432',
    'LAB_PG_USER=mfg',
    'LAB_PG_DB_NAME=mfg_governance_lab',
    `LAB_PG_PASSWORD=${'a'.repeat(64)}`,
  ];
  const runDbPreflight = (envLines, { processEnv = {}, fixturesSeeded, db }) => preflight(envLines, {
    processEnv,
    fixturesSeeded,
    spawnImpl: dockerStub({}).spawnImpl,
    dbClientFactory: () => fakeBaselinePgClient(db),
  });

  const rawPass = await runDbPreflight(baseEnvLines, { db: { counts: RAW_RESTORE_BASELINE_COUNTS } });
  assert.equal(check(rawPass, 'db-restore-baseline-counts').ok, true);
  assert.equal(check(rawPass, 'db-restore-zero-orphans').ok, true);
  assert.equal(rawPass.fingerprint.database.baselineMode, 'raw');
  assert.equal(rawPass.fingerprint.database.seededFixturesVerified, null);

  const rawWithSeededDbFails = await runDbPreflight(baseEnvLines, { db: { counts: SEEDED_RESTORE_BASELINE_COUNTS } });
  assert.equal(check(rawWithSeededDbFails, 'db-restore-baseline-counts').ok, false);
  assert.equal(rawWithSeededDbFails.fingerprint.database.baselineMode, 'raw');

  const seededPassEnv = await runDbPreflight(baseEnvLines, {
    processEnv: { LAB_FIXTURES_SEEDED: '1' },
    db: { counts: SEEDED_RESTORE_BASELINE_COUNTS, seededInventory: exactSeededInventory() },
  });
  assert.equal(check(seededPassEnv, 'db-restore-baseline-counts').ok, true, JSON.stringify(check(seededPassEnv, 'db-restore-baseline-counts')));
  assert.equal(check(seededPassEnv, 'db-restore-zero-orphans').ok, true);
  assert.equal(seededPassEnv.fingerprint.database.baselineMode, 'seeded');
  assert.equal(seededPassEnv.fingerprint.database.baselineModeSource, 'processEnv:LAB_FIXTURES_SEEDED=1');
  assert.equal(seededPassEnv.fingerprint.database.seededFixturesVerified, true);

  const seededPassFlag = await runDbPreflight(baseEnvLines, {
    fixturesSeeded: true,
    db: { counts: SEEDED_RESTORE_BASELINE_COUNTS, seededInventory: exactSeededInventory() },
  });
  assert.equal(check(seededPassFlag, 'db-restore-baseline-counts').ok, true);
  assert.equal(seededPassFlag.fingerprint.database.baselineModeSource, 'explicit-flag');

  const seededEnvFileForbidden = await runDbPreflight([...baseEnvLines, 'LAB_FIXTURES_SEEDED=1'], {
    db: { counts: SEEDED_RESTORE_BASELINE_COUNTS, seededInventory: exactSeededInventory() },
  });
  assert.equal(check(seededEnvFileForbidden, 'db-restore-baseline-counts').ok, false);
  assert.ok(check(seededEnvFileForbidden, 'db-restore-baseline-counts').detail.reasons.includes('fixtures-seeded-in-env-file'));

  const seededOrphanFails = await runDbPreflight(baseEnvLines, {
    processEnv: { LAB_FIXTURES_SEEDED: '1' },
    db: {
      counts: SEEDED_RESTORE_BASELINE_COUNTS,
      seededInventory: exactSeededInventory(),
      orphans: { 'market_session_manifest->market_session': 1 },
    },
  });
  assert.equal(check(seededOrphanFails, 'db-restore-baseline-counts').ok, true);
  assert.equal(check(seededOrphanFails, 'db-restore-zero-orphans').ok, false);
});
