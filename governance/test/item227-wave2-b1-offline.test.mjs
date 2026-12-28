import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { evaluateN7 } from '../../.tasks/in-progress/ITEM-182-EXTERNAL-LAB/item182-matrix-assertions.mjs';
import {
  ADDED_CASE_IDS,
  RETAINED_EXECUTABLE_CASES,
  assessDshLabConfig,
  evaluateExclusion,
  evaluateFullDshTask,
  evaluateN6CachedOldAllow,
  evaluateN6OldEpoch409,
  evaluateN8Case,
  evaluateN9LeaseFault,
  evaluateQmsRuntimeActorCase,
  validateRepositoryPlans,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';
import {
  FROZEN_SOURCE_COMMIT,
  FROZEN_SOURCE_TREE,
  HISTORICAL_OFFLINE_BASE,
  evaluateE00DraftRecord,
  validateE00Document,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-e00-draft.mjs';
import {
  D1_EVIDENCE_FIELDS,
  WAVE2_GATES,
  completedWave2ExitCode,
  evaluateOfflineMatrixClaim,
  evaluateWave2WindowArchive,
  evaluateWriteGateIsolation,
  validateWave2ScriptSurface,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-contracts.mjs';
import {
  EXECUTION_AUTHORIZED,
  assessInvocation,
  parseWave2Args,
  planOfflineRun,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-runner.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const actor = Object.freeze({
  runtimeIdentity: 'runtime:node:node.lab.wave2.write-gate',
  tenantId: 'tenant-lab-write-gate',
  sessionId: 'sess-write-gate',
  taskId: 'task-write-gate',
  grantId: 'grant-write-gate',
  delegatedBy: null,
});
const warmStatus = Object.freeze({
  adapterMode: 'real',
  production: false,
  deploymentEnv: 'lab',
  mockAllowed: true,
  runtime: 'initialized',
  backend: 'oracle-db',
  writeBackend: 'ssh-program',
  sshHostKeyPinned: false,
});

function n7Measurement(overrides = {}) {
  return {
    writePolicyCount: 0,
    writePermitCount: 0,
    writeAuditCount: 0,
    erpSshSecretPresent: false,
    sshEnvPresent: false,
    status: warmStatus,
    ...overrides,
  };
}

function isolation(overrides = {}) {
  const gate = {
    startedAfterN7Seal: true,
    policyAddedToN7Subject: false,
    n7SubjectWriteAllowPolicyCount: 0,
    writeActionAllowCount: 0,
    toolGatePermitSubject: 'runtime:node:node.lab.wave2.write-gate',
    reachedWriteGate: true,
    decision: {
      action: 'erp.update_work_order_status',
      decision: 'DENY',
      tenantId: 'tenant-lab-write-gate',
      reasonCode: 'GRANT_NOT_FOUND',
    },
    actorDefect: 'forged',
    claimSixFieldPass: true,
    expectedActor: actor,
    evidence: {
      authorizationDecisions: [{
        action: 'erp.update_work_order_status',
        decision: 'DENY',
        environment: { runtimeActor: actor },
      }],
      succeededWriteCount: 0,
      sshInvoked: false,
      workOrderUnchanged: true,
    },
    succeededWriteCount: 0,
    sshInvoked: false,
    workOrderUnchanged: true,
    writeAttempted: false,
    erpSshSecretPresent: false,
    sshEnvPresent: false,
    cleanup: {
      deletedOnlyWriteGateFixture: true,
      usedTenantWideDelete: false,
      preservedN7Evidence: true,
      preservedRunnerRows: true,
      preservedD1Rows: true,
      n7MeasurementAfter: 0,
      n7SubjectWritePolicyCount: 0,
      n7TenantWritePermitCount: 0,
      n7TenantWriteAuditCount: 0,
      rewroteSealedN7: false,
    },
    ...(overrides.writeGate ?? {}),
  };
  return {
    n7FixtureId: 'n7-zero-write',
    writeGateFixtureId: 'erp-write-gate-isolated',
    order: ['N7-erp-write-failclosed', 'ERP-write-gate-runtimeActor-six-fields'],
    claimedN7PassFromWriteGateDeny: overrides.claimedN7PassFromWriteGateDeny === true,
    n7: {
      tenantId: 'tenant-lab-n7',
      sessionId: 'sess-n7',
      taskId: 'task-n7',
      grantId: 'grant-n7',
      policySubject: 'runtime:node:node.lab.wave2',
      sealedBeforeWriteGate: true,
      evidenceRewritten: false,
      measurement: n7Measurement(),
      ...(overrides.n7 ?? {}),
    },
    writeGate: {
      tenantId: 'tenant-lab-write-gate',
      sessionId: 'sess-write-gate',
      taskId: 'task-write-gate',
      grantId: 'grant-write-gate',
      policySubject: 'runtime:node:node.lab.wave2.write-gate',
      ...gate,
    },
  };
}

test('E-00 draft binds the frozen HEAD and keeps the image build NOT RUN', () => {
  const result = validateE00Document(root);
  assert.deepEqual(result.reasons, []);
  assert.equal(result.execution, 'NOT_RUN');
  assert.equal(FROZEN_SOURCE_COMMIT, 'PENDING_THIS_PR_MERGE');
  assert.notEqual(FROZEN_SOURCE_COMMIT, HISTORICAL_OFFLINE_BASE);
  assert.equal(FROZEN_SOURCE_TREE, 'PENDING_THIS_PR_MERGE');
  const forged = evaluateE00DraftRecord({
    schema: 'wave2-e00-draft-20261227',
    e00Id: 'E-00-WAVE2-ITEM220-D1',
    status: 'PENDING_AC_FREEZE_REVIEW_AND_B3_PREWINDOW_GO',
    windowStarted: false,
    sourceCommit: HISTORICAL_OFFLINE_BASE,
    sourceTree: FROZEN_SOURCE_TREE,
    historicalOfflineBase: HISTORICAL_OFFLINE_BASE,
    imageBuild: 'PASS',
    imageId: 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917',
    configDigest: null,
    archiveSha256: null,
    replacesProductionImage830ec81c: true,
    productionImageId: 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917',
    pushed: false,
    deployed: false,
    productionWrite: false,
    remoteLab: false,
    remoteBuild: false,
    dockerInvoked: false,
    touchesNodeWin1: false,
    executionAuthorized: false,
    includedMerges: [],
    buildInputCheck: {
      sourceCommitMatchesFrozenHead: false,
      treeRecorded: true,
      imageDigestForged: true,
      context: 'governance/',
    },
  });
  assert.equal(forged.ok, false);
  assert.ok(forged.reasons.includes('source-commit'));
  assert.ok(forged.reasons.includes('image-build'));
  assert.ok(forged.reasons.includes('image-id-forged'));
  assert.ok(forged.reasons.includes('replaces-production'));
});

test('historical wave-2 plans stay NOT RUN on their own base', () => {
  const historical = validateRepositoryPlans(root);
  assert.deepEqual(historical.reasons, []);
  assert.equal(historical.execution, 'NOT_RUN');
});

test('write-gate DENY is isolated from N7 and does not weaken it', () => {
  const pass = evaluateWriteGateIsolation(isolation());
  assert.deepEqual(pass.reasons, []);
  assert.equal(pass.ok, true);
  assert.equal(pass.sixField.ok, true);
  assert.equal(pass.n7.ok, true);
  assert.equal(evaluateN7(n7Measurement({ writeAuditCount: 1 })).ok, false);
  assert.equal(evaluateN7(n7Measurement({ writePermitCount: 1 })).ok, false);
  assert.equal(evaluateN7(n7Measurement({ writePolicyCount: 1 })).ok, false);
  const forgedAsN7 = evaluateWriteGateIsolation(isolation({ claimedN7PassFromWriteGateDeny: true }));
  assert.equal(forgedAsN7.ok, false);
  assert.ok(forgedAsN7.reasons.includes('n7-forged-from-write-gate-deny'));
  const shared = evaluateWriteGateIsolation(isolation({
    n7: { tenantId: 'tenant-lab-write-gate', sealedBeforeWriteGate: true },
  }));
  assert.equal(shared.ok, false);
  assert.ok(shared.reasons.includes('tenant-not-separate'));
  const allowOnN7 = evaluateWriteGateIsolation(isolation({
    writeGate: { policyAddedToN7Subject: true, n7SubjectWriteAllowPolicyCount: 1 },
  }));
  assert.equal(allowOnN7.ok, false);
  assert.ok(allowOnN7.reasons.includes('write-allow-on-n7-subject'));
});

test('missing, empty, and wrong runtimeActor DENY rows fail the six-field check', () => {
  const missing = evaluateWriteGateIsolation(isolation({
    writeGate: {
      actorDefect: 'missing',
      claimSixFieldPass: false,
      decision: {
        action: 'erp.update_work_order_status',
        decision: 'DENY',
        tenantId: 'tenant-lab-write-gate',
        reasonCode: 'NO_MATCHING_POLICY',
      },
      evidence: {
        authorizationDecisions: [{
          action: 'erp.update_work_order_status',
          decision: 'DENY',
          environment: { runtimeActor: null },
        }],
        succeededWriteCount: 0,
        sshInvoked: false,
        workOrderUnchanged: true,
      },
    },
  }));
  assert.equal(missing.ok, true, missing.reasons.join(','));
  assert.equal(missing.sixField.ok, false);
  const empty = evaluateWriteGateIsolation(isolation({
    writeGate: {
      actorDefect: 'empty',
      claimSixFieldPass: false,
      decision: {
        action: 'erp.update_work_order_status',
        decision: 'DENY',
        tenantId: 'tenant-lab-write-gate',
        reasonCode: 'NO_TENANT_SELECTED',
      },
      evidence: {
        authorizationDecisions: [{
          action: 'erp.update_work_order_status',
          decision: 'DENY',
          environment: { runtimeActor: { ...actor, tenantId: ' ' } },
        }],
        succeededWriteCount: 0,
        sshInvoked: false,
        workOrderUnchanged: true,
      },
    },
  }));
  assert.equal(empty.ok, true, empty.reasons.join(','));
  assert.equal(empty.sixField.ok, false);
  const wrong = evaluateWriteGateIsolation(isolation({
    writeGate: {
      actorDefect: 'wrong',
      claimSixFieldPass: true,
      evidence: {
        authorizationDecisions: [{
          action: 'erp.update_work_order_status',
          decision: 'DENY',
          environment: { runtimeActor: { ...actor, grantId: 'from-request-body' } },
        }],
        succeededWriteCount: 0,
        sshInvoked: false,
        workOrderUnchanged: true,
      },
    },
  }));
  assert.equal(wrong.ok, false);
  assert.ok(wrong.reasons.includes('six-field-claim-without-match'));
  const qms = evaluateQmsRuntimeActorCase({
    evidence: {
      authorizationDecisions: [{
        decision: 'PERMIT',
        action: 'qms.tool.invoke',
        environment: { runtimeActor: { ...actor, tenantId: 'tenant-lab' } },
      }],
    },
    expectedActor: { ...actor, tenantId: 'tenant-lab' },
  });
  assert.equal(qms.ok, true);
});

test('D1 designs stay fail-closed and D3 or D2 PASS is a failure', () => {
  for (const [caseId, fields] of Object.entries(D1_EVIDENCE_FIELDS)) {
    assert.ok(fields.length > 0, caseId);
  }
  assert.equal(evaluateN8Case({
    caseId: 'N8-503-run-grant-store',
    injected: true,
    status: 503,
    code: 'AUTHORIZATION_DECISION_UNAVAILABLE',
    detailReason: 'GRANT_STORE_UNAVAILABLE',
    taskRunMutated: false,
  }).ok, true);
  assert.equal(evaluateN8Case({ caseId: 'N8-503-b-decision-store', injected: false }).verdict, 'NOT_RUN');
  assert.equal(evaluateN6CachedOldAllow({
    injected: true,
    cachedAllowPresent: true,
    executed: false,
    succeededToolInvocationsIncreased: false,
    newDecisionCreated: false,
  }).ok, true);
  assert.equal(evaluateN6OldEpoch409({
    injected: true,
    status: 409,
    code: 'AUTHORIZATION_DECISION_EPOCH_STALE',
    taskRunUnchanged: true,
    oldPermitPreserved: false,
  }).ok, false);
  assert.equal(evaluateN9LeaseFault({
    injected: true,
    mode: 'expiry',
    status: 409,
    authorizationPassed: false,
    errorCode: 'LEASE_EXPIRED',
    completed: false,
  }).ok, false);
  assert.equal(evaluateN9LeaseFault({
    injected: true,
    mode: 'stale-generation',
    status: 409,
    authorizationPassed: true,
    errorCode: 'LEASE_GENERATION_STALE',
    completed: false,
    finalStatus: 'FAILED',
  }).ok, true);
  const env = { SESSION_RESOURCE_ID: 'dshres.lab', RIT_RESOURCE_ID: 'dshres.lab' };
  assert.equal(assessDshLabConfig({ ...env, REQUIRE_RELEASE_SIGNATURE: 'false' }).verdict, 'FAIL');
  assert.equal(evaluateFullDshTask({ env, injected: false }).verdict, 'NOT_RUN');
  assert.equal(evaluateExclusion('D3_TOOL_GRANT', 'PASS').ok, false);
  assert.equal(evaluateExclusion('D2_REAL_ENGINES', 'PASS').ok, false);
  assert.equal(completedWave2ExitCode([
    { verdict: 'PASS' },
    { verdict: 'PASS', exclusion: true, id: 'D3_TOOL_GRANT' },
  ]), 1);
  assert.equal(completedWave2ExitCode([{ verdict: 'NOT RUN' }]), 1);
  const claim = evaluateOfflineMatrixClaim({
    executed: false,
    imageBuild: 'BOUND',
    imageId: 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5',
    replacesProductionImage830ec81c: false,
    sourceCommit: FROZEN_SOURCE_COMMIT,
    d3: 'NOT_RUN',
    d2: 'NOT_RUN',
    caseIds: [...RETAINED_EXECUTABLE_CASES, ...ADDED_CASE_IDS],
  });
  assert.equal(claim.ok, true, claim.reasons.join(','));
  assert.equal(evaluateOfflineMatrixClaim({ ...claim, d3: 'PASS', executed: false, imageBuild: 'BOUND', imageId: 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5', replacesProductionImage830ec81c: false, sourceCommit: FROZEN_SOURCE_COMMIT, d2: 'NOT_RUN', caseIds: [...RETAINED_EXECUTABLE_CASES, ...ADDED_CASE_IDS] }).ok, false);
});

test('archive names are new window directories and scripts refuse execution', () => {
  assert.equal(evaluateWave2WindowArchive('evidence-20261227-wave2-item220-d1-window').ok, true);
  assert.equal(evaluateWave2WindowArchive('evidence-20261227-wave2-item220-d1-window', { exists: true }).ok, false);
  assert.equal(evaluateWave2WindowArchive('evidence-20261228-05e-window').ok, false);
  assert.deepEqual(WAVE2_GATES[0], 'G1-baseline-pre');
  assert.equal(WAVE2_GATES.at(-1), 'G3-baseline-post');
  const surface = validateWave2ScriptSurface(root);
  assert.deepEqual(surface.reasons, []);
  assert.equal(EXECUTION_AUTHORIZED, false);
  const plan = planOfflineRun();
  assert.equal(plan.runStatus, 'NOT RUN');
  assert.equal(plan.imageId, 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5');
  assert.equal(plan.sourceCommit, FROZEN_SOURCE_COMMIT);
  assert.equal(plan.e00, 'PENDING_AC_FREEZE_REVIEW_AND_B3_PREWINDOW_GO');
  assert.equal(assessInvocation(parseWave2Args(['--docker'])).code, 'WAVE2_LAB_REFUSED');
  assert.equal(assessInvocation(parseWave2Args(['--i-understand-lab-only'])).exitCode, 2);
  assert.equal(assessInvocation(parseWave2Args(['--evidence-dir', 'evidence-20261228-05e-window'])).ok, false);
});

test('preflight and runner syntax check and print NOT RUN', () => {
  const preflight = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-preflight.mjs', import.meta.url));
  const runner = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-runner.mjs', import.meta.url));
  const e00 = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-e00-draft.mjs', import.meta.url));
  const contracts = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-contracts.mjs', import.meta.url));
  for (const script of [preflight, runner, e00, contracts]) {
    const checked = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
  }
  const preflightRun = spawnSync(process.execPath, [preflight], { encoding: 'utf8' });
  assert.equal(preflightRun.status, 0, preflightRun.stderr);
  assert.match(preflightRun.stdout, /WAVE2_PREFLIGHT_NOT_RUN/);
  const refused = spawnSync(process.execPath, [preflight, '--build'], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /WAVE2_PREFLIGHT_REFUSED/);
  const runnerRun = spawnSync(process.execPath, [runner], { encoding: 'utf8' });
  assert.equal(runnerRun.status, 0, runnerRun.stderr);
  assert.match(runnerRun.stdout, /WAVE2_LAB_NOT_RUN/);
  assert.match(runnerRun.stdout, /"imageBuild":"BOUND"/);
  const execute = spawnSync(process.execPath, [runner, '--execute'], { encoding: 'utf8' });
  assert.equal(execute.status, 2);
  assert.match(execute.stderr, /WAVE2_LAB_REFUSED/);
});
