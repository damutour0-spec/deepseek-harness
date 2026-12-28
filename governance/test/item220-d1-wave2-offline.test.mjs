import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  ADDED_CASE_IDS,
  PRODUCTION_IMAGE_ID,
  RETAINED_EXECUTABLE_CASES,
  assessDshLabConfig,
  assessDshTemplate,
  evaluateArchiveDir,
  evaluateErpWriteGateRuntimeActorCase,
  evaluateExclusion,
  evaluateFullDshTask,
  evaluateImagePlanRecord,
  evaluateN6CachedOldAllow,
  evaluateN6OldEpoch409,
  evaluateN8Case,
  evaluateN9LeaseFault,
  evaluateP2,
  evaluateQmsRuntimeActorCase,
  evaluateRuntimeActorSixFields,
  expectedImageBuildCommands,
  validateRepositoryPlans,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const actor = Object.freeze({
  runtimeIdentity: 'runtime:node:node.lab.wave2',
  tenantId: 'tenant-lab',
  sessionId: 'sess-lab',
  taskId: 'task-lab',
  grantId: 'grant-lab',
  delegatedBy: null,
});

function qmsEvidence(runtimeActor) {
  return {
    authorizationDecisions: [{
      decision: 'PERMIT',
      action: 'qms.tool.invoke',
      environment: { runtimeActor },
    }],
  };
}

test('repository plans stay NOT RUN and name the required scope', () => {
  const result = validateRepositoryPlans(root);
  assert.deepEqual(result.reasons, []);
  assert.equal(result.ok, true);
  assert.equal(result.execution, 'NOT_RUN');
  assert.equal(result.image.verdict, 'NOT_RUN');
  assert.equal(result.window.verdict, 'NOT_RUN');
});

test('checker refuses build flags and prints NOT RUN', () => {
  const script = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/check-wave2-offline-plan.mjs', import.meta.url));
  const ok = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const refused = spawnSync(process.execPath, [script, '--build'], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /WAVE2_OFFLINE_PLAN_REFUSED/);
  const ran = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /WAVE2_OFFLINE_PLAN_NOT_RUN/);
});

test('image record rejects a forged PASS and the production image id', () => {
  const forged = evaluateImagePlanRecord({
    schema: 'wave2-offline-image-plan-20261227',
    imageBuild: 'PASS',
    imageId: null,
    configDigest: null,
    archiveSha256: null,
    sourceCommit: '4c46b0ff410e92254201a975cd42f9afff9176ca',
    replacesProductionImage830ec81c: false,
    pushed: false,
    deployed: false,
    productionWrite: false,
    remoteLab: false,
    remoteBuild: false,
    touchesNodeWin1: false,
    windowStarted: false,
  });
  assert.equal(forged.ok, false);
  const replaced = evaluateImagePlanRecord({
    schema: 'wave2-offline-image-plan-20261227',
    imageBuild: 'NOT_RUN',
    imageId: PRODUCTION_IMAGE_ID,
    configDigest: null,
    archiveSha256: null,
    sourceCommit: '4c46b0ff410e92254201a975cd42f9afff9176ca',
    replacesProductionImage830ec81c: true,
    pushed: true,
    deployed: false,
    productionWrite: false,
    remoteLab: false,
    remoteBuild: false,
    touchesNodeWin1: false,
    windowStarted: false,
  });
  assert.equal(replaced.ok, false);
  assert.equal(expectedImageBuildCommands().status, 'NOT_RUN');
});

test('archive names stay off historical seals', () => {
  assert.equal(evaluateArchiveDir('evidence-wave2-item220-d1-20261227').ok, true);
  for (const name of ['evidence-20261228-05e-window', 'evidence-20261228-05e', 'evidence-20261226']) {
    assert.equal(evaluateArchiveDir(name).ok, false, name);
  }
});

test('QMS runtimeActor six fields pass, and missing or wrong values fail', () => {
  assert.equal(evaluateQmsRuntimeActorCase({ evidence: qmsEvidence(actor), expectedActor: actor }).ok, true);
  const missing = { ...actor };
  delete missing.grantId;
  const missingResult = evaluateRuntimeActorSixFields({ actor: missing, expected: actor });
  assert.equal(missingResult.ok, false);
  assert.ok(missingResult.reasons.includes('missing:grantId'));
  const wrong = evaluateQmsRuntimeActorCase({
    evidence: qmsEvidence({ ...actor, tenantId: 'other-tenant' }),
    expectedActor: actor,
  });
  assert.equal(wrong.ok, false);
  assert.ok(wrong.reasons.includes('mismatch:tenantId'));
  const empty = evaluateRuntimeActorSixFields({ actor: { ...actor, runtimeIdentity: '  ' }, expected: actor });
  assert.ok(empty.reasons.includes('empty:runtimeIdentity'));
});

test('existing P2 helper still passes without runtimeActor', () => {
  const legacy = evaluateP2({
    listStatus: 200,
    listContainsQmsTool: true,
    summary: { httpStatus: 200, isError: false, adapterMode: 'mysql', fixture: null, itemCount: 1 },
    evidence: {
      authorizationDecisions: [{ decision: 'PERMIT', action: 'qms.tool.invoke' }],
      session: { status: 'READY' },
      lease: { status: 'ACTIVE' },
      counts: { succeededToolInvocations: 1 },
    },
  });
  assert.equal(legacy.ok, true);
  assert.equal(evaluateQmsRuntimeActorCase({
    evidence: legacy.latest ? { authorizationDecisions: [legacy.latest] } : { authorizationDecisions: [] },
    expectedActor: actor,
  }).ok, false);
});

test('ERP write-gate actor passes only on deny without a write', () => {
  const evidence = {
    authorizationDecisions: [{
      action: 'erp.update_work_order_status',
      decision: 'DENY',
      environment: { runtimeActor: actor },
    }],
    succeededWriteCount: 0,
    sshInvoked: false,
    workOrderUnchanged: true,
  };
  assert.equal(evaluateErpWriteGateRuntimeActorCase({ evidence, expectedActor: actor }).ok, true);
  assert.equal(evaluateErpWriteGateRuntimeActorCase({
    evidence: { ...evidence, authorizationDecisions: [{ ...evidence.authorizationDecisions[0], decision: 'PERMIT' }] },
    expectedActor: actor,
  }).ok, false);
  assert.equal(evaluateErpWriteGateRuntimeActorCase({
    evidence: { ...evidence, sshInvoked: true },
    expectedActor: actor,
  }).ok, false);
  const mismatched = {
    ...evidence,
    authorizationDecisions: [{
      ...evidence.authorizationDecisions[0],
      environment: { runtimeActor: { ...actor, grantId: 'from-request-body' } },
    }],
  };
  assert.equal(evaluateErpWriteGateRuntimeActorCase({ evidence: mismatched, expectedActor: actor }).ok, false);
  assert.equal(evaluateErpWriteGateRuntimeActorCase({ evidence, expectedActor: null }).reasons.includes('missing-expected-actor'), true);
  assert.equal(evaluateQmsRuntimeActorCase({ evidence: qmsEvidence(actor), expectedActor: null }).reasons.includes('missing-expected-actor'), true);
});

test('N8 stays NOT RUN until injection and then checks the status map', () => {
  assert.equal(evaluateN8Case({ caseId: 'N8-503-run-grant-store', injected: false }).verdict, 'NOT_RUN');
  assert.equal(evaluateN8Case({
    caseId: 'N8-503-run-grant-store',
    injected: true,
    status: 503,
    code: 'AUTHORIZATION_DECISION_UNAVAILABLE',
    detailReason: 'GRANT_STORE_UNAVAILABLE',
    taskRunMutated: false,
  }).ok, true);
  assert.equal(evaluateN8Case({
    caseId: 'N8-503-b-grant-store',
    injected: true,
    status: 503,
    code: 'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE',
    detailReason: 'GRANT_STORE_UNAVAILABLE',
  }).ok, true);
  assert.equal(evaluateN8Case({
    caseId: 'N8-503-b-grant-store',
    injected: true,
    status: 503,
    code: 'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE',
  }).reasons.includes('detailReason'), true);
  assert.equal(evaluateN8Case({
    caseId: 'N8-503-b-decision-store',
    injected: true,
    status: 503,
    code: 'AUTHORIZATION_DECISION_UNAVAILABLE',
    detailReason: 'DECISION_STORE_UNAVAILABLE',
  }).ok, true);
  assert.equal(evaluateN8Case({
    caseId: 'N8-503-b-decision-store',
    injected: true,
    status: 503,
    code: 'AUTHORIZATION_DECISION_UNAVAILABLE',
  }).reasons.includes('detailReason'), true);
  assert.equal(evaluateN8Case({
    caseId: 'N8-503-b-decision-store',
    injected: true,
    status: 503,
    code: 'AUTHORIZATION_DECISION_UNAVAILABLE',
    detailReason: 'WRONG_REASON',
  }).reasons.includes('detailReason'), true);
  assert.equal(evaluateN8Case({
    caseId: 'N8-503-b-decision-store',
    injected: true,
    status: 500,
    code: 'AUTHORIZATION_DECISION_UNAVAILABLE',
    detailReason: 'DECISION_STORE_UNAVAILABLE',
  }).ok, false);
  assert.equal(evaluateN8Case({
    caseId: 'N8-502-b-run-helper',
    injected: true,
    status: 502,
    code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
    retryable: true,
    audits: ['SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED'],
    taskRunMutated: false,
  }).ok, true);
});

test('N6 cached old ALLOW and old epoch stay fail-closed', () => {
  assert.equal(evaluateN6CachedOldAllow({ injected: false, status: 409 }).verdict, 'NOT_RUN');
  assert.equal(evaluateN6CachedOldAllow({
    injected: true,
    cachedAllowPresent: true,
    executed: false,
    newDecisionCreated: false,
  }).ok, true);
  assert.equal(evaluateN6CachedOldAllow({
    injected: true,
    cachedAllowPresent: true,
    executed: true,
    newDecisionCreated: false,
  }).ok, false);
  assert.equal(evaluateN6OldEpoch409({
    injected: true,
    status: 409,
    code: 'AUTHORIZATION_DECISION_EPOCH_STALE',
    taskRunUnchanged: true,
    oldPermitPreserved: true,
  }).ok, true);
  assert.equal(evaluateN6OldEpoch409({
    injected: true,
    status: 200,
    code: 'AUTHORIZATION_DECISION_EPOCH_STALE',
    taskRunUnchanged: true,
    oldPermitPreserved: true,
  }).ok, false);
});

test('N9 lease faults require authorization to have passed and HTTP 409', () => {
  assert.equal(evaluateN9LeaseFault({ injected: false }).verdict, 'NOT_RUN');
  assert.equal(evaluateN9LeaseFault({
    injected: true,
    mode: 'expiry',
    status: 409,
    authorizationPassed: true,
    errorCode: 'LEASE_EXPIRED',
    completed: false,
    finalStatus: 'FAILED',
  }).ok, true);
  assert.equal(evaluateN9LeaseFault({
    injected: true,
    mode: 'stale-generation',
    status: 409,
    authorizationPassed: true,
    errorCode: 'LEASE_GENERATION_STALE',
    completed: false,
    finalStatus: 'FAILED',
  }).ok, true);
  assert.equal(evaluateN9LeaseFault({
    injected: true,
    mode: 'expiry',
    status: 200,
    authorizationPassed: true,
    errorCode: 'LEASE_EXPIRED',
    completed: false,
    finalStatus: 'RUNNING',
  }).reasons.includes('status'), true);
  assert.equal(evaluateN9LeaseFault({
    injected: true,
    mode: 'expiry',
    authorizationPassed: true,
    errorCode: 'LEASE_EXPIRED',
    completed: false,
    finalStatus: 'RUNNING',
  }).reasons.includes('status'), true);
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
    mode: 'expiry',
    status: 409,
    authorizationPassed: true,
    errorCode: 'LEASE_EXPIRED',
    completed: true,
    finalStatus: 'COMPLETED',
  }).ok, false);
  assert.equal(evaluateN9LeaseFault({
    injected: true,
    mode: 'expiry',
    status: 409,
    authorizationPassed: true,
    errorCode: 'LEASE_EXPIRED',
    completed: false,
    finalStatus: 'RUNNING',
    bindingActive: false,
  }).reasons.includes('binding-mutated'), true);
  assert.equal(evaluateN9LeaseFault({
    injected: true,
    mode: 'expiry',
    status: 409,
    authorizationPassed: true,
    errorCode: 'LEASE_EXPIRED',
    completed: false,
    finalStatus: 'RUNNING',
    leaseRestored: false,
  }).reasons.includes('lease-not-restored'), true);
});

test('full DSH task does not weaken audience or release signature', () => {
  const template = assessDshTemplate(`SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n`);
  assert.equal(template.ok, true);
  assert.equal(assessDshTemplate('SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\nREQUIRE_RELEASE_SIGNATURE=false\n').ok, false);
  const missing = assessDshLabConfig({ RIT_RESOURCE_ID: 'dshres.lab', REQUIRE_RELEASE_SIGNATURE: undefined });
  assert.equal(missing.weakened, false);
  assert.equal(missing.readyForLabConfig, false);
  assert.equal(missing.verdict, 'NOT_RUN');
  const weakened = assessDshLabConfig({
    SESSION_RESOURCE_ID: 'dshres.lab',
    RIT_RESOURCE_ID: 'dshres.lab',
    REQUIRE_RELEASE_SIGNATURE: 'false',
  });
  assert.equal(weakened.verdict, 'FAIL');
  const ready = {
    SESSION_RESOURCE_ID: 'dshres.lab',
    RIT_RESOURCE_ID: 'dshres.lab',
  };
  assert.equal(evaluateFullDshTask({ env: ready, injected: false }).verdict, 'NOT_RUN');
  assert.equal(evaluateFullDshTask({
    env: ready,
    injected: true,
    taskCompleted: true,
    audienceChecked: true,
    releaseSignatureVerified: true,
    epochCheckDisabled: false,
  }).ok, true);
  assert.equal(evaluateFullDshTask({
    env: ready,
    injected: true,
    taskCompleted: true,
    audienceChecked: false,
    releaseSignatureVerified: true,
  }).ok, false);
  assert.equal(evaluateFullDshTask({
    env: { ...ready, audienceCheck: 'skip' },
    injected: true,
    taskCompleted: true,
    audienceChecked: true,
    releaseSignatureVerified: true,
  }).verdict, 'FAIL');
});

test('D3 and D2 cannot be marked PASS, and new cases do not replace the 13', () => {
  assert.equal(evaluateExclusion('D3_TOOL_GRANT', 'NOT_RUN').verdict, 'NOT_RUN');
  assert.equal(evaluateExclusion('D2_REAL_ENGINES', 'PASS').ok, false);
  assert.equal(RETAINED_EXECUTABLE_CASES.length, 13);
  assert.equal(ADDED_CASE_IDS.some((id) => RETAINED_EXECUTABLE_CASES.includes(id)), false);
});
