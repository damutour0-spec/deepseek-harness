import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  ERP_AUDIT_GENESIS_HASH,
  ERP_FOUR_NULL_PRODUCT_GAP,
  ERP_FOUR_NULL_PRODUCT_GAP_RESOLVED,
  F4_LOCKED_RUNTIME,
  OLD_RUN_PREP_TRIPLE_ANCHORS,
  PINNED_CANDIDATE_IMAGE_ID,
  PINNED_CANDIDATE_IMAGE_TAG,
  PRODUCTION_ROLLBACK_IMAGE_ID,
  PRODUCTION_ROLLBACK_IMAGE_TAG,
  STAGE1_FINAL_AUTHORITATIVE_HASHES,
  W4B_APPROVAL_REF,
  W4B_ASSESSMENT_REPORT_BYTES,
  W4B_ASSESSMENT_REPORT_SHA256,
  W4B_F6_ATTEMPT3_OWNER_ACCEPTANCE_REF,
  W4B_F6_ATTEMPT3_RUNNER_COMMIT,
  W4B_POST_PR198_LAB_IMAGE_COMMIT,
  W4B_POST_PR198_LAB_IMAGE_ID,
  W4B_POST_PR198_LAB_IMAGE_TAG,
  evaluateAc1OperationalHardening,
  evaluateDualQmsErpClosedLoop,
  evaluateErpAuditEventChain,
  evaluateF1BackendConfig,
  evaluateF2ImagePin,
  evaluateF4RuntimeProvenance,
  evaluateNoSecretArgvInScripts,
  evaluateNoSecretArgvInText,
  evaluateOldRunPrepTripleAnchors,
  evaluateRedLinesAndNotRun,
  evaluateStrictSixFieldRuntimeActor,
  resolveW4bGovernanceImageMetadata,
  resolveW4bProductGapDisclosure,
  validateMandatoryDisclosureEncoding,
  validateW4bRepositoryScaffold,
} from '../../.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/w4b-contracts.mjs';
import {
  W4B_LLM_DRIVER,
  startDeterministicOpenAiStub,
} from '../../.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/scripts/w4b-openai-stub.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const taskRoot = resolve(repoRoot, '.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE');

const validSixFieldActor = Object.freeze({
  runtimeIdentity: 'runtime:node:node.w4b.formal',
  tenantId: 'tenant-w4b',
  sessionId: 'ses.w4b.001',
  taskId: 'run.w4b.001',
  grantId: 'agr.w4b.001',
  delegatedBy: 'u.w4b.admin',
});

test('repository W4-B scaffold & ops documentation satisfy all F1-F7 and AC-1 anchors offline', () => {
  const result = validateW4bRepositoryScaffold(repoRoot);
  assert.deepEqual(result.reasons, []);
  assert.equal(result.ok, true);
  assert.equal(result.execution, 'NOT_RUN');
  assert.equal(result.approvalRef, W4B_APPROVAL_REF);
  assert.equal(W4B_ASSESSMENT_REPORT_BYTES, 80408);
  assert.equal(W4B_ASSESSMENT_REPORT_SHA256, '161705eb6ed12d51c1cbde602abfa45ae17d19d1a532ab15dedce5541611cf61');
});

test('verify-w4b-offline CLI succeeds with NOT_RUN and refuses execution/freeze/build/merge flags', () => {
  const verifier = resolve(taskRoot, 'verify-w4b-offline.mjs');
  const ok = spawnSync(process.execPath, [verifier], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(parsed.marker, 'W4B_OFFLINE_SCAFFOLD_NOT_RUN');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.findings, []);

  for (const forbidden of ['--run', '--execute', '--host', '--ssh', '--build', '--pull', '--push', '--freeze', '--merge']) {
    const refused = spawnSync(process.execPath, [verifier, forbidden], { encoding: 'utf8' });
    assert.equal(refused.status, 2, `expected exit 2 for ${forbidden}`);
    assert.match(refused.stderr, /W4B_OFFLINE_SCAFFOLD_REFUSED/);
  }
});

test('F1=OptionA enforces real read-only QMS MySQL + ERP Oracle, forbids erp-ssh.json and cross-system eaagp_ro password reuse', () => {
  const valid = evaluateF1BackendConfig({
    qmsDbMode: 'mysql',
    erpAdapterMode: 'real',
    erpBackend: 'oracle-db',
    erpWriteBackend: 'ssh-program',
    erpSshJsonPresent: false,
    erpSshEnvPresent: false,
    qmsMysqlSecretRef: 'file:/run/secrets/qms-mysql.json',
    erpDbPasswordSecretRef: 'file:/run/secrets/erp-oracle-ro.json',
    reusesW3PostgresRo1PasswordForQmsMysql: false,
    claimsRealExternalAcceptance: true,
  });
  assert.deepEqual(valid.reasons, []);
  assert.equal(valid.ok, true);

  const badMockAndReuse = evaluateF1BackendConfig({
    qmsDbMode: 'mock',
    erpAdapterMode: 'mock',
    erpBackend: 'mock',
    erpWriteBackend: 'ssh-program',
    erpSshJsonPresent: true,
    erpSshEnvPresent: true,
    qmsMysqlPasswordPlaintext: 'leaked',
    erpDbPasswordPlaintext: 'leaked',
    qmsMysqlSecretRef: 'plaintext',
    erpDbPasswordSecretRef: 'plaintext',
    reusesW3PostgresRo1PasswordForQmsMysql: true,
    claimsRealExternalAcceptance: true,
  });
  assert.equal(badMockAndReuse.ok, false);
  assert.ok(badMockAndReuse.reasons.includes('erp-ssh-json-forbidden'));
  assert.ok(badMockAndReuse.reasons.includes('cross-system-eaagp-ro-password-reuse-forbidden'));
  assert.ok(badMockAndReuse.reasons.includes('mock-masquerading-as-real-external-backend'));
  assert.ok(badMockAndReuse.reasons.includes('plaintext-qms-mysql-password-forbidden'));
  assert.ok(badMockAndReuse.reasons.includes('plaintext-erp-db-password-forbidden'));
});

test('F2=OptionA pins 43d4638d and preserves 830ec81c rollback anchor untouched', () => {
  const ok = evaluateF2ImagePin({
    labGovernanceTag: PINNED_CANDIDATE_IMAGE_TAG,
    labGovernanceId: PINNED_CANDIDATE_IMAGE_ID,
    productionRollbackTag: PRODUCTION_ROLLBACK_IMAGE_TAG,
    productionRollbackId: PRODUCTION_ROLLBACK_IMAGE_ID,
    replacesProductionImage830ec81c: false,
    imageBuiltOrPulledOrPushed: false,
  });
  assert.equal(ok.ok, true);

  const bad = evaluateF2ImagePin({
    labGovernanceTag: PRODUCTION_ROLLBACK_IMAGE_TAG,
    labGovernanceId: PRODUCTION_ROLLBACK_IMAGE_ID,
    productionRollbackTag: PRODUCTION_ROLLBACK_IMAGE_TAG,
    productionRollbackId: PRODUCTION_ROLLBACK_IMAGE_ID,
    replacesProductionImage830ec81c: true,
    imageBuiltOrPulledOrPushed: true,
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.reasons.includes('lab-governance-id-mismatch'));
  assert.ok(bad.reasons.includes('must-not-replace-830ec81c'));
  assert.ok(bad.reasons.includes('build-pull-push-forbidden'));
});

test('F3=OptionA strictly requires non-null 6-field runtimeActor AND valid erp_audit_event hash chain linked to environment.pdpDecisionId', () => {
  const erpDecId = 'ad_erp_541accd4d5226c462849a48fc985ba98';
  const erpPdpDecId = 'dec_216ceeda-be7b-432a-a96b-9400dfdd2c49';
  const qmsDecId = 'ad_tool_2691cbd32be192e78a9a3ad5305f59fd';
  const h1 = `sha256:${'1'.repeat(64)}`;
  const p1 = `sha256:${'a'.repeat(64)}`;

  const passingSamples = {
    authorizationDecisions: [
      { id: qmsDecId, action: 'qms.tool.invoke', decision: 'PERMIT', pdpDecisionId: 'dec_qms_001', runtimeActor: validSixFieldActor },
      { id: erpDecId, action: 'erp.tool.invoke', decision: 'PERMIT', pdpDecisionId: erpPdpDecId, runtimeActor: validSixFieldActor },
    ],
    toolInvocationsForTaskRun: [
      { id: 'tinv_001', task_run_id: validSixFieldActor.taskId, result_status: 'SUCCEEDED', authz_decision_id: qmsDecId },
    ],
    runtimeAuditOutcomes: [
      { action: 'qms.tool.invoke', outcome: 'PERMIT', ...validSixFieldActor },
    ],
    erpAuditEvents: [
      {
        event_id: 'ea_001',
        chain_id: 'audit-erp',
        sequence: 1,
        tenant_id: validSixFieldActor.tenantId,
        outcome: 'SUCCEEDED',
        decision_id: erpPdpDecId,
        payload_hash: p1,
        prev_chain_hash: ERP_AUDIT_GENESIS_HASH,
        chain_hash: h1,
        hash_version: 2,
        runtime_identity: validSixFieldActor.runtimeIdentity,
        session_id: validSixFieldActor.sessionId,
        task_id: validSixFieldActor.taskId,
        grant_id: validSixFieldActor.grantId,
        delegated_by: validSixFieldActor.delegatedBy,
      },
    ],
  };

  const pass = evaluateDualQmsErpClosedLoop(passingSamples, validSixFieldActor);
  assert.deepEqual(pass.reasons, []);
  assert.equal(pass.ok, true);
  assert.equal(pass.productGapBlocked, false);
  assert.equal(pass.qmsDecisionId, qmsDecId);
  assert.equal(pass.erpDecisionId, erpDecId);
  assert.equal(pass.erpPdpDecisionId, erpPdpDecId);

  // Raw DB environment.pdpDecisionId shape (without top-level projected pdpDecisionId) also PASSES strictly
  const rawEnvSamples = {
    ...passingSamples,
    authorizationDecisions: [
      { id: qmsDecId, action: 'qms.tool.invoke', decision: 'PERMIT', environment: { pdpDecisionId: 'dec_qms_001', runtimeActor: validSixFieldActor } },
      { id: erpDecId, action: 'erp.tool.invoke', decision: 'PERMIT', environment: { pdpDecisionId: erpPdpDecId, runtimeActor: validSixFieldActor } },
    ],
  };
  const passRawEnv = evaluateDualQmsErpClosedLoop(rawEnvSamples, validSixFieldActor);
  assert.deepEqual(passRawEnv.reasons, []);
  assert.equal(passRawEnv.ok, true);
  assert.equal(passRawEnv.erpPdpDecisionId, erpPdpDecId);

  // Stage 1 observed ERP runtimeActor with 4 null fields MUST FAIL STRICTLY (no silent null allowed!)
  const stage1ErpNullSamples = {
    ...passingSamples,
    authorizationDecisions: [
      passingSamples.authorizationDecisions[0],
      {
        id: erpDecId,
        action: 'erp.tool.invoke',
        decision: 'PERMIT',
        pdpDecisionId: erpPdpDecId,
        runtimeActor: {
          runtimeIdentity: validSixFieldActor.runtimeIdentity,
          tenantId: validSixFieldActor.tenantId,
          sessionId: null,
          taskId: null,
          grantId: null,
          delegatedBy: null,
        },
      },
    ],
    erpAuditEvents: [
      {
        ...passingSamples.erpAuditEvents[0],
        session_id: null,
        task_id: null,
        grant_id: null,
        delegated_by: null,
      },
    ],
  };

  const blocked = evaluateDualQmsErpClosedLoop(stage1ErpNullSamples, validSixFieldActor);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.productGapBlocked, true);
  assert.ok(blocked.reasons.includes('erp-decision:null-or-empty:sessionId'));
  assert.ok(blocked.reasons.includes('erp-decision:null-or-empty:taskId'));
  assert.ok(blocked.reasons.includes('erp-decision:null-or-empty:grantId'));
  assert.ok(blocked.reasons.includes('erp-decision:null-or-empty:delegatedBy'));
  assert.ok(blocked.reasons.includes('erp-audit-actor:null-or-empty:sessionId'));
  assert.equal(ERP_FOUR_NULL_PRODUCT_GAP.classification, 'CONFIRMED_PRODUCT_CODE_GAP');
  assert.equal(ERP_FOUR_NULL_PRODUCT_GAP.assertionsRelaxed, false);

  // Broken erp_audit_event hash chain or wrong decision_id must fail
  const brokenChain = evaluateErpAuditEventChain([
    { ...passingSamples.erpAuditEvents[0], prev_chain_hash: 'sha256:broken', decision_id: 'dec_other', hash_version: 1 },
  ], { expectedDecisionId: erpPdpDecId, requireExpectedDecisionId: true, expectedRuntimeActor: validSixFieldActor });
  assert.equal(brokenChain.ok, false);
  assert.ok(brokenChain.reasons.includes('prev-chain-hash-mismatch:seq-1'));
  assert.ok(brokenChain.reasons.includes('hash-version-not-2:seq-1'));
  assert.ok(brokenChain.reasons.includes(`decision-id-not-linked:${erpPdpDecId}`));

  // Strict 6-field helper rejects missing keys
  const missingKey = evaluateStrictSixFieldRuntimeActor({ runtimeIdentity: 'a', tenantId: 'b' });
  assert.equal(missingKey.ok, false);
  assert.equal(missingKey.nullFields.length, 4);
});

test('ERP decision_id linkage fail-closed matrix: missing pdpDecisionId, ad_erp_* old bug, unknown/cross-task, hash chain v2 & 6-field failures', () => {
  const erpDecId = 'ad_erp_1a5b500aea3ffd851a0e0660771b8712';
  const erpPdpDecId = 'dec_216ceeda-be7b-432a-a96b-9400dfdd2c49';
  const qmsDecId = 'ad_tool_d118935420c2b77291d35efcc568fc2d';
  const h1 = `sha256:${'2'.repeat(64)}`;
  const h2 = `sha256:${'3'.repeat(64)}`;
  const p1 = `sha256:${'b'.repeat(64)}`;

  const makeBase = () => ({
    authorizationDecisions: [
      { id: qmsDecId, action: 'qms.tool.invoke', decision: 'PERMIT', pdpDecisionId: 'dec_e86d12d7-6644-41ce-8b0d-859bfc9664c9', runtimeActor: { ...validSixFieldActor } },
      { id: erpDecId, action: 'erp.tool.invoke', decision: 'PERMIT', pdpDecisionId: erpPdpDecId, runtimeActor: { ...validSixFieldActor } },
    ],
    toolInvocationsForTaskRun: [
      { id: 'tinv_0a44', task_run_id: validSixFieldActor.taskId, result_status: 'SUCCEEDED', authz_decision_id: qmsDecId },
    ],
    runtimeAuditOutcomes: [
      { action: 'qms.tool.invoke', outcome: 'PERMIT', ...validSixFieldActor },
    ],
    erpAuditEvents: [
      {
        event_id: 'erp_audit_001',
        chain_id: 'audit-erp',
        sequence: 1,
        tenant_id: validSixFieldActor.tenantId,
        outcome: 'SUCCEEDED',
        decision_id: erpPdpDecId,
        payload_hash: p1,
        prev_chain_hash: ERP_AUDIT_GENESIS_HASH,
        chain_hash: h1,
        hash_version: 2,
        runtime_identity: validSixFieldActor.runtimeIdentity,
        session_id: validSixFieldActor.sessionId,
        task_id: validSixFieldActor.taskId,
        grant_id: validSixFieldActor.grantId,
        delegated_by: validSixFieldActor.delegatedBy,
      },
    ],
  });

  // 1) Missing / null / empty / whitespace pdpDecisionId -> FAIL closed (never falls back to erpPermit.id)
  for (const missingVal of [undefined, null, '', '   ']) {
    const sample = makeBase();
    sample.authorizationDecisions[1] = {
      id: erpDecId,
      action: 'erp.tool.invoke',
      decision: 'PERMIT',
      ...(missingVal !== undefined ? { pdpDecisionId: missingVal } : {}),
      runtimeActor: { ...validSixFieldActor },
    };
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false, `expected fail-closed for missing pdpDecisionId=${JSON.stringify(missingVal)}`);
    assert.ok(res.reasons.includes('erp-decision-environment-pdpDecisionId-missing'));
    assert.equal(res.erpPdpDecisionId, null);
  }

  // 2) Old PR #197 bug: erp_audit_event.decision_id equals authorization_decisions.id (ad_erp_*) instead of dec_* -> FAIL
  {
    const sample = makeBase();
    sample.erpAuditEvents[0].decision_id = erpDecId;
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false);
    assert.ok(res.reasons.includes(`decision-id-not-linked:${erpPdpDecId}`));
  }

  // 3) Spoofing pdpDecisionId equal to ad_erp_* row id -> FAIL closed
  {
    const sample = makeBase();
    sample.authorizationDecisions[1].pdpDecisionId = erpDecId;
    sample.erpAuditEvents[0].decision_id = erpDecId;
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false);
    assert.ok(res.reasons.includes('erp-decision-pdpDecisionId-equals-row-id'));
  }

  // 4) Conflicting projected pdpDecisionId vs environment.pdpDecisionId -> FAIL closed
  {
    const sample = makeBase();
    sample.authorizationDecisions[1].environment = { pdpDecisionId: 'dec_conflicting_other', runtimeActor: { ...validSixFieldActor } };
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false);
    assert.ok(res.reasons.includes('erp-decision-pdpDecisionId-projection-mismatch'));
  }

  // 5) Unknown / mismatched / null decision_id in erp_audit_event -> FAIL
  for (const unknownId of ['dec_unknown_9999', null, '']) {
    const sample = makeBase();
    sample.erpAuditEvents[0].decision_id = unknownId;
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false);
    assert.ok(res.reasons.includes(`decision-id-not-linked:${erpPdpDecId}`));
  }

  // 6) Cross-task mismatch (both with expectedActor AND without expectedActor) -> FAIL
  {
    const sample = makeBase();
    sample.erpAuditEvents[0].task_id = 'run.w4b.other-task';
    const resWithExpected = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(resWithExpected.ok, false);
    assert.ok(resWithExpected.reasons.includes('erp-audit-actor:mismatch:taskId'));

    const resWithoutExpected = evaluateDualQmsErpClosedLoop(sample, null);
    assert.equal(resWithoutExpected.ok, false);
    assert.ok(resWithoutExpected.reasons.includes('erp-audit-actor:mismatch:taskId'));
  }
  {
    const sample = makeBase();
    sample.toolInvocationsForTaskRun[0].task_run_id = 'run.w4b.other-task';
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false);
    assert.ok(res.reasons.includes('qms-tool-invocation-succeeded-unlinked'));
  }
  {
    const sample = makeBase();
    sample.runtimeAuditOutcomes[0].taskId = 'run.w4b.other-task';
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false);
    assert.ok(res.reasons.includes('qms-runtime-audit:mismatch:taskId'));
  }

  // 7) Hash chain v2 / sequence gap / prev_chain_hash / invalid hash failures -> FAIL
  {
    const sample = makeBase();
    sample.erpAuditEvents.push({
      ...sample.erpAuditEvents[0],
      event_id: 'erp_audit_002',
      sequence: 3, // sequence gap (expected 2)
      prev_chain_hash: `sha256:${'9'.repeat(64)}`, // broken prev link (expected h1)
      chain_hash: h2,
      hash_version: 1, // non-v2
    });
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false);
    assert.ok(res.reasons.includes('sequence-gap:expected-2-got-3'));
    assert.ok(res.reasons.includes('prev-chain-hash-mismatch:seq-3'));
    assert.ok(res.reasons.includes('hash-version-not-2:seq-3'));
  }

  // 8) Six-field actor missing/empty on QMS runtime_audit_event -> FAIL
  {
    const sample = makeBase();
    sample.runtimeAuditOutcomes[0].grantId = '';
    delete sample.runtimeAuditOutcomes[0].delegatedBy;
    const res = evaluateDualQmsErpClosedLoop(sample, validSixFieldActor);
    assert.equal(res.ok, false);
    assert.ok(res.reasons.includes('qms-runtime-audit:null-or-empty:grantId'));
    assert.ok(res.reasons.includes('qms-runtime-audit:missing-key:delegatedBy'));
  }

  // 9) evaluateErpAuditEventChain with requireExpectedDecisionId:true rejects null/empty and never matches sentinel strings
  {
    const sentinelRow = { ...makeBase().erpAuditEvents[0], decision_id: '__MISSING_ERP_PDP_DECISION_ID__' };
    const resNull = evaluateErpAuditEventChain([sentinelRow], {
      expectedDecisionId: null,
      requireExpectedDecisionId: true,
      expectedRuntimeActor: validSixFieldActor,
    });
    assert.equal(resNull.ok, false);
    assert.equal(resNull.matchedDecisionRows, 0);
    assert.ok(resNull.reasons.includes('erp-decision-environment-pdpDecisionId-missing'));

    const resEmpty = evaluateErpAuditEventChain([sentinelRow], {
      expectedDecisionId: '',
      expectedRuntimeActor: validSixFieldActor,
    });
    assert.equal(resEmpty.ok, false);
    assert.equal(resEmpty.matchedDecisionRows, 0);
    assert.ok(resEmpty.reasons.includes('erp-decision-environment-pdpDecisionId-missing'));
  }
});

test('Stage A attempt2 09c-governance-db-samples.json shape regression (ad_erp_* vs dec_* pdpDecisionId) passes strictly and fails if mutated to ad_erp_*', () => {
  // Sanitized regression fixture matching exact Stage A sandbox attempt2 09c-governance-db-samples.json DB shape (zero secrets)
  const attempt2Actor = Object.freeze({
    runtimeIdentity: 'runtime:node:node.w4b.sandbox',
    tenantId: 'tenant-w4b-sandbox',
    sessionId: 'ses.1798512830811.4ff45b44',
    taskId: 'run.w4b.sandbox.1798512832844',
    grantId: 'agr.w4b.sandbox.001',
    delegatedBy: 'u.w4b.sandbox.admin',
  });
  const attempt2DbSamples = {
    authorizationDecisions: [
      {
        id: 'dec_e43f0792-48b5-4e8a-a704-2fc59a0eaaa6',
        action: 'mkt.session.read',
        resource: 'market-session:ses.1798512830811.4ff45b44',
        decision: 'PERMIT',
        reason: 'EXPLICIT_ALLOW',
        pdpDecisionId: null,
        requestId: 'd791b68f-2166-4204-8e55-3365fcb4d330',
        runtimeActorKeys: [],
        runtimeActor: null,
      },
      {
        id: 'ad_tool_d118935420c2b77291d35efcc568fc2d',
        action: 'qms.tool.invoke',
        resource: 'qms-tool:qms.search_quality_records',
        decision: 'PERMIT',
        reason: 'EXPLICIT_ALLOW',
        pdpDecisionId: 'dec_e86d12d7-6644-41ce-8b0d-859bfc9664c9',
        requestId: 'de32d72b-6fbc-4263-9b20-488780e58453',
        runtimeActorKeys: ['taskId', 'grantId', 'tenantId', 'sessionId', 'delegatedBy', 'runtimeIdentity'],
        runtimeActor: { ...attempt2Actor },
      },
      {
        id: 'ad_erp_1a5b500aea3ffd851a0e0660771b8712',
        action: 'erp.tool.invoke',
        resource: 'erp-tool:erp.query_work_order',
        decision: 'PERMIT',
        reason: 'EXPLICIT_ALLOW',
        pdpDecisionId: 'dec_216ceeda-be7b-432a-a96b-9400dfdd2c49',
        requestId: 'bc202cd8-3d28-4056-ae09-1ee9beef158d',
        runtimeActorKeys: ['taskId', 'grantId', 'tenantId', 'sessionId', 'delegatedBy', 'runtimeIdentity'],
        runtimeActor: { ...attempt2Actor },
      },
    ],
    toolInvocationsForTaskRun: [
      {
        id: 'tinv_0a44b7092dcb99c3707963ed102ae03c',
        task_run_id: attempt2Actor.taskId,
        runtime_tool_name: 'qms.search_quality_records',
        result_status: 'SUCCEEDED',
        authz_decision_id: 'ad_tool_d118935420c2b77291d35efcc568fc2d',
      },
    ],
    runtimeAuditOutcomes: [
      {
        action: 'gateway.mcp',
        outcome: 'PERMIT',
        runtimeIdentity: attempt2Actor.runtimeIdentity,
        tenantId: attempt2Actor.tenantId,
        sessionId: null,
        taskId: null,
        grantId: null,
        delegatedBy: null,
      },
      {
        action: 'qms.tool.invoke',
        outcome: 'PERMIT',
        ...attempt2Actor,
      },
    ],
    erpAuditEvents: [
      {
        event_id: 'erp_audit_2d64394669a7bd9904dd138e225fd98b',
        chain_id: 'audit-erp',
        sequence: 1,
        tenant_id: attempt2Actor.tenantId,
        event_type: 'erp.query_work_order',
        outcome: 'SUCCEEDED',
        reason_code: 'OK',
        decision_id: 'dec_216ceeda-be7b-432a-a96b-9400dfdd2c49',
        payload_hash: 'sha256:2d437f7d3b78a978dcd855a7927818c212ceb50124136714dae787aee2af3526',
        prev_chain_hash: ERP_AUDIT_GENESIS_HASH,
        chain_hash: 'sha256:f52dbbb9ac1114223ccb8f4c80a81e1a946855cf9d9176bec00302f2398fc81d',
        hash_version: 2,
        runtime_identity: attempt2Actor.runtimeIdentity,
        session_id: attempt2Actor.sessionId,
        task_id: attempt2Actor.taskId,
        grant_id: attempt2Actor.grantId,
        delegated_by: attempt2Actor.delegatedBy,
      },
    ],
  };

  const pass = evaluateDualQmsErpClosedLoop(attempt2DbSamples, attempt2Actor);
  assert.deepEqual(pass.reasons, []);
  assert.equal(pass.ok, true);
  assert.equal(pass.productGapBlocked, false);
  assert.equal(pass.qmsDecisionId, 'ad_tool_d118935420c2b77291d35efcc568fc2d');
  assert.equal(pass.erpDecisionId, 'ad_erp_1a5b500aea3ffd851a0e0660771b8712');
  assert.equal(pass.erpPdpDecisionId, 'dec_216ceeda-be7b-432a-a96b-9400dfdd2c49');

  // Mutating erp_audit_event.decision_id to ad_erp_* (the old PR #197 bug) MUST FAIL
  const mutatedOldBug = {
    ...attempt2DbSamples,
    erpAuditEvents: [
      { ...attempt2DbSamples.erpAuditEvents[0], decision_id: 'ad_erp_1a5b500aea3ffd851a0e0660771b8712' },
    ],
  };
  const failOldBug = evaluateDualQmsErpClosedLoop(mutatedOldBug, attempt2Actor);
  assert.equal(failOldBug.ok, false);
  assert.ok(failOldBug.reasons.includes('decision-id-not-linked:dec_216ceeda-be7b-432a-a96b-9400dfdd2c49'));

  // Harness static alignment check: projects pdpDecisionId, passes dualEval.erpPdpDecisionId with requireExpectedDecisionId:true, preserves transparency note
  const harnessSrc = readFileSync(resolve(taskRoot, 'scripts/w4b-dsh-harness.mjs'), 'utf8');
  assert.match(harnessSrc, /pdpDecisionId:\s*r\.environment\?\.pdpDecisionId\s*\?\?\s*null/);
  assert.match(harnessSrc, /expectedDecisionId:\s*dualEval\.erpPdpDecisionId/);
  assert.match(harnessSrc, /requireExpectedDecisionId:\s*true/);
  assert.doesNotMatch(harnessSrc, /expectedDecisionId:\s*dualEval\.erpDecisionId/);
  assert.match(harnessSrc, /pr197RawContractsBugObserved/);
  assert.match(harnessSrc, /decisionIdLinkageSemantics/);
});

test('F4=OptionB locks Node v22.23.5, DSH 0.2.2-rc.1, 3 Linux native addons, mandatory disclosure, and NODE_EXTRA_CA_CERTS', () => {
  const ok = evaluateF4RuntimeProvenance({
    nodeVersion: F4_LOCKED_RUNTIME.nodeVersion,
    dshVersion: F4_LOCKED_RUNTIME.dshVersion,
    dshTarballSha256: F4_LOCKED_RUNTIME.dshTarballSha256,
    landlockInLsm: false,
    bwrapFunctional: false,
    dshBuiltInFallback: true,
    nodeExtraCaCertsVerified: true,
    nodeTlsRejectUnauthorizedUnset: true,
    disclosure: F4_LOCKED_RUNTIME.mandatoryDisclosure,
    nativeAddons: F4_LOCKED_RUNTIME.nativeAddons,
  });
  assert.deepEqual(ok.reasons, []);
  assert.equal(ok.ok, true);

  const missingAddonAndDisclosure = evaluateF4RuntimeProvenance({
    nodeVersion: 'v22.23.5',
    dshVersion: '0.2.2-rc.1',
    dshTarballSha256: F4_LOCKED_RUNTIME.dshTarballSha256,
    landlockInLsm: false,
    bwrapFunctional: false,
    dshBuiltInFallback: true,
    nodeExtraCaCertsVerified: false,
    nodeTlsRejectUnauthorizedUnset: false,
    disclosure: 'omitted',
    nativeAddons: [{ name: 'node-addon-require-builtin-linux-x64-gnu', version: '0.1.10' }],
  });
  assert.equal(missingAddonAndDisclosure.ok, false);
  assert.ok(missingAddonAndDisclosure.reasons.includes('missing-f4-mandatory-non-production-disclosure'));
  assert.ok(missingAddonAndDisclosure.reasons.includes('missing-native-addon:@img/sharp-linux-x64@0.35.5'));
  assert.ok(missingAddonAndDisclosure.reasons.includes('missing-native-addon:@img/sharp-libvips-linux-x64@1.3.4'));
  assert.ok(missingAddonAndDisclosure.reasons.includes('node-tls-reject-unauthorized-must-be-unset'));
});

test('AC-1 triple old RUN/PREP anchors, Stage 1 superseded index, operational hardening, and exact 3 NOT RUN guards', () => {
  const tripleOk = evaluateOldRunPrepTripleAnchors({
    oldRunMetadataTree: OLD_RUN_PREP_TRIPLE_ANCHORS.metadataTree.oldRun,
    oldPrepMetadataTree: OLD_RUN_PREP_TRIPLE_ANCHORS.metadataTree.oldPrep,
    oldRunNulSafeContent: OLD_RUN_PREP_TRIPLE_ANCHORS.nulSafeContent.oldRun,
    oldPrepNulSafeContent: OLD_RUN_PREP_TRIPLE_ANCHORS.nulSafeContent.oldPrep,
    oldRunLegacyCompat: OLD_RUN_PREP_TRIPLE_ANCHORS.legacyCompatContent.oldRun,
    oldPrepLegacyCompat: OLD_RUN_PREP_TRIPLE_ANCHORS.legacyCompatContent.oldPrep,
  });
  assert.equal(tripleOk.ok, true);

  const tripleDrift = evaluateOldRunPrepTripleAnchors({
    oldRunMetadataTree: OLD_RUN_PREP_TRIPLE_ANCHORS.metadataTree.oldRun,
    oldPrepMetadataTree: OLD_RUN_PREP_TRIPLE_ANCHORS.metadataTree.oldPrep,
    oldRunNulSafeContent: '0'.repeat(64),
    oldPrepNulSafeContent: OLD_RUN_PREP_TRIPLE_ANCHORS.nulSafeContent.oldPrep,
    oldRunLegacyCompat: '1'.repeat(64),
    oldPrepLegacyCompat: OLD_RUN_PREP_TRIPLE_ANCHORS.legacyCompatContent.oldPrep,
  });
  assert.equal(tripleDrift.ok, false);
  assert.ok(tripleDrift.reasons.includes('old-run-nul-safe-content-mismatch'));
  assert.ok(tripleDrift.reasons.includes('old-run-legacy-compat-mismatch'));

  assert.equal(STAGE1_FINAL_AUTHORITATIVE_HASHES['scripts/stage1-dsh-harness.mjs'], '9e5141ba4f51c3ab5e5cba752eaa14e0a4614263c107c69592d1e72b4ad4e95f');
  assert.equal(STAGE1_FINAL_AUTHORITATIVE_HASHES['MANIFEST-SHA256.txt'], '0659a2a2132efbbf03a6a2d825a12fd759627fbba6ec95437e46c2380f0be951');

  const hardeningOk = evaluateAc1OperationalHardening({
    hostScanFindings: 0,
    hostActualSecretPatternsLoaded: 6,
    localScanFindings: 0,
    acIndependentScanFindings: 0,
    stage1OperatorWitnessStatus: 'PENDING',
    stage1OperatorWitnessOverwritten: false,
    innerSha256FileList: ['00-w4b-summary.json', '09-step6-dsh.json'],
    pinnedPrestartEnvUsed: true,
  });
  assert.equal(hardeningOk.ok, true);

  const hardeningFail = evaluateAc1OperationalHardening({
    hostScanFindings: 0,
    hostActualSecretPatternsLoaded: 0,
    localScanFindings: 0,
    acIndependentScanFindings: 0,
    stage1OperatorWitnessStatus: 'PASS',
    stage1OperatorWitnessOverwritten: true,
    innerSha256FileList: ['00-w4b-summary.json', 'operator-console.log'],
    pinnedPrestartEnvUsed: false,
  });
  assert.equal(hardeningFail.ok, false);
  assert.ok(hardeningFail.reasons.includes('host-actual-secret-patterns-must-be-positive'));
  assert.ok(hardeningFail.reasons.includes('stage1-operator-witness-must-stay-pending-and-untouched'));
  assert.ok(hardeningFail.reasons.includes('wrapper-log-leaked-into-inner-sha:operator-console.log'));

  const redLinesOk = evaluateRedLinesAndNotRun({
    exactThreeOwnerNotRun: {
      n6NodeCachedOldAllowReplay: 'NOT RUN (Owner-accepted Plan A)',
      n6OldEpochDecision409: 'NOT RUN (Owner-accepted Plan A)',
      dshFullTaskFormalWindow: 'NOT RUN (formal window unauthorized)',
    },
    m4Pass: false,
    admissionGranted: false,
    fullVerificationClaimed: false,
    realLlmAccepted: false,
    dshLabMockAbsent: true,
    nodeTlsRejectUnauthorizedUnset: true,
    marketFlagsClosed: true,
    authzPepModeUnset: true,
  });
  assert.equal(redLinesOk.ok, true);
});

test('w4b-redaction-scan passes on W4-B scaffold (0 findings) and fails on leaked secret or missing actual patterns', () => {
  const scanner = resolve(taskRoot, 'scripts/w4b-redaction-scan.mjs');
  const cleanRes = spawnSync(process.execPath, [scanner, '--dir', taskRoot, '--scope', 'ci-scaffold-check'], { encoding: 'utf8' });
  assert.equal(cleanRes.status, 0, cleanRes.stderr || cleanRes.stdout);
  const cleanReport = JSON.parse(cleanRes.stdout);
  assert.equal(cleanReport.findingsCount, 0);

  const tmp = mkdtempSync(join(tmpdir(), 'w4b-scan-test-'));
  try {
    writeFileSync(join(tmp, 'clean.txt'), 'safe placeholder content\n', 'utf8');
    // Host scan requiring actual secret patterns must fail when none are loaded
    const missingPat = spawnSync(process.execPath, [scanner, '--dir', tmp, '--scope', 'host', '--require-actual-patterns', 'true'], { encoding: 'utf8' });
    assert.equal(missingPat.status, 1);

    // Host scan succeeds when actual secret patterns are loaded and absent from files
    const withPat = spawnSync(process.execPath, [scanner, '--dir', tmp, '--scope', 'host', '--require-actual-patterns', 'true'], {
      encoding: 'utf8',
      env: { ...process.env, W4B_SCAN_SECRET_1: 'dummy-runtime-secret-xyz123' },
    });
    assert.equal(withPat.status, 0, withPat.stdout);

    // Host scan fails if the secret appears in any evidence file
    writeFileSync(join(tmp, 'leak.txt'), 'oops dummy-runtime-secret-xyz123 leaked\n', 'utf8');
    const leaked = spawnSync(process.execPath, [scanner, '--dir', tmp, '--scope', 'host', '--require-actual-patterns', 'true'], {
      encoding: 'utf8',
      env: { ...process.env, W4B_SCAN_SECRET_1: 'dummy-runtime-secret-xyz123' },
    });
    assert.equal(leaked.status, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('w4b-openai-stub binds loopback 127.0.0.1 only and emits configured QMS + ERP read-only tool calls', async () => {
  const stub = await startDeterministicOpenAiStub({
    qmsProductNo: 'P-REAL-SAMPLE-01',
    erpWorkOrderNo: 'WO-REAL-SAMPLE-01',
  });
  try {
    assert.equal(stub.host, '127.0.0.1');
    assert.equal(stub.llmDriver, W4B_LLM_DRIVER);
    const health = await fetch(`${stub.baseURL}/healthz`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.loopbackOnly, true);

    const t1 = await fetch(`${stub.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        stream: false,
        messages: [{ role: 'user', content: 'test' }],
        tools: [
          { type: 'function', function: { name: 'mcp__qms__qms_search_quality_records_1fd2ccbc2400' } },
          { type: 'function', function: { name: 'mcp__erp__erp_query_work_order_0a27ca4f842a' } },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(t1.choices[0].message.tool_calls[0].function.name, 'mcp__qms__qms_search_quality_records_1fd2ccbc2400');
    assert.deepEqual(JSON.parse(t1.choices[0].message.tool_calls[0].function.arguments), { productNo: 'P-REAL-SAMPLE-01' });

    const t2 = await fetch(`${stub.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        stream: false,
        messages: [
          { role: 'user', content: 'test' },
          t1.choices[0].message,
          { role: 'tool', tool_call_id: t1.choices[0].message.tool_calls[0].id, content: '{}' },
        ],
        tools: [
          { type: 'function', function: { name: 'mcp__qms__qms_search_quality_records_1fd2ccbc2400' } },
          { type: 'function', function: { name: 'mcp__erp__erp_query_work_order_0a27ca4f842a' } },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(t2.choices[0].message.tool_calls[0].function.name, 'mcp__erp__erp_query_work_order_0a27ca4f842a');
    assert.deepEqual(JSON.parse(t2.choices[0].message.tool_calls[0].function.arguments), { workOrderNo: 'WO-REAL-SAMPLE-01' });
  } finally {
    await stub.close();
  }
});

test('templates and scripts contain zero real secrets, zero erp-ssh.json references as allowed, pin 43d4638d, and set PG log_statement=none', () => {
  const compose = readFileSync(resolve(taskRoot, 'templates/docker-compose.w4b.yml'), 'utf8');
  assert.match(compose, /deploy-governance:wave2-lab-ad240d5-20261227/);
  assert.match(compose, /log_statement=none/);
  assert.doesNotMatch(compose, /POSTGRES_PASSWORD:\s*\$\{POSTGRES_PASSWORD/);

  const envTmpl = readFileSync(resolve(taskRoot, 'templates/env.w4b.placeholder.template'), 'utf8');
  assert.match(envTmpl, /QMS_MYSQL_SECRET=file:\/run\/secrets\/qms-mysql\.json/);
  assert.match(envTmpl, /ERP_DB_PASSWORD_SECRET=file:\/run\/secrets\/erp-oracle-ro\.json/);
  assert.match(envTmpl, /ERP_WRITE_BACKEND=ssh-program/);
  assert.match(envTmpl, /MARKET_LISTING_ENABLED=false/);
  assert.doesNotMatch(envTmpl, /^AUTHZ_PEP_MODE=/m);
  assert.doesNotMatch(envTmpl, /^QMS_MYSQL_PASSWORD=/m);
  assert.doesNotMatch(envTmpl, /^ERP_DB_PASSWORD=/m);
});

test('AC-2 static guard forbids secret/key/URL/conn interpolation in docker/CLI argv and requires 0600 --env-file cleanup', () => {
  const repoGuard = evaluateNoSecretArgvInScripts(taskRoot);
  assert.deepEqual(repoGuard.reasons, []);
  assert.equal(repoGuard.ok, true);

  const forbiddenSamples = [
    ['-e "W4B_SCAN_SECRET_1=${GEN_PG_PASS}"', 'argv-scan-secret'],
    ['-e "DATABASE_URL=postgres://mfg:${GEN_PG_PASS}@postgres:5432/mfg_governance_w4b"', 'argv-database-url-interp'],
    ['-e "W4B_PG_ADMIN_URL=postgres://mfg:${GEN_PG_PASS}@postgres:5432/mfg_governance_w4b"', 'argv-pg-admin-url'],
    ['-e "W4B_JWT_SECRET=${GEN_JWT_SECRET}"', 'argv-jwt-secret'],
    ['-e "W4B_APP_PASS=${GEN_APP_PASS}"', 'argv-app-pass'],
    ['-e "W4B_NODE_TOK=${GEN_NODE_TOKEN}"', 'argv-node-tok'],
    ['-e "W4B_SM_PRIV=${DELIV_SESSION_MANIFEST_PRIVATE_KEY_ESC}"', 'argv-session-key'],
    ['-e "W4B_ERP_CONN=${W4B_ERP_DB_CONNECT_STRING}"', 'argv-erp-conn'],
  ];

  for (const [snippet, expectedRule] of forbiddenSamples) {
    const res = evaluateNoSecretArgvInText(`docker run --rm \\\n  ${snippet} \\\n  img`, 'synthetic.sh');
    assert.equal(res.ok, false, `expected static guard to reject: ${snippet}`);
    assert.ok(
      res.reasons.some((r) => r.includes(expectedRule)),
      `expected rule ${expectedRule} in ${JSON.stringify(res.reasons)}`,
    );
  }

  // Non-secret static path env var (no secret key / no variable interpolation) remains allowed
  const safeRes = evaluateNoSecretArgvInText(
    'docker exec -e NODE_EXTRA_CA_CERTS=/run/certs/ca.pem "$GOV_CID" node -e "1"\n',
    'safe.sh',
  );
  assert.deepEqual(safeRes.reasons, []);
  assert.equal(safeRes.ok, true);
});

test('M4-14: W4-B harness metadata resolves post-PR#198 image & dynamic productGapDisclosure, enforces clean UTF-8 mandatoryDisclosure, and syncs ops doc §8', () => {
  // 1) Default post-PR#198 governance image metadata preserves 830ec81c rollback anchor & 43d4638d historical baseline
  const defaultImg = resolveW4bGovernanceImageMetadata();
  assert.equal(defaultImg.tag, W4B_POST_PR198_LAB_IMAGE_TAG);
  assert.equal(defaultImg.id, W4B_POST_PR198_LAB_IMAGE_ID);
  assert.equal(defaultImg.commit, W4B_POST_PR198_LAB_IMAGE_COMMIT);
  assert.equal(defaultImg.historicalF2BaselineId, PINNED_CANDIDATE_IMAGE_ID);
  assert.equal(defaultImg.productionRollbackId, PRODUCTION_ROLLBACK_IMAGE_ID);

  // Explicit override (e.g. unified future candidate image or legacy 43d4638d) works without static drift
  const legacyImg = resolveW4bGovernanceImageMetadata({ tag: PINNED_CANDIDATE_IMAGE_TAG, id: PINNED_CANDIDATE_IMAGE_ID });
  assert.equal(legacyImg.id, PINNED_CANDIDATE_IMAGE_ID);
  assert.equal(legacyImg.productionRollbackId, PRODUCTION_ROLLBACK_IMAGE_ID);

  // 2) Dynamic productGapDisclosure: PASS -> RESOLVED_BY_PR198; blocked -> CONFIRMED_PRODUCT_CODE_GAP
  const resolved = resolveW4bProductGapDisclosure({
    dualEval: { ok: true, productGapBlocked: false },
    governanceImageId: W4B_POST_PR198_LAB_IMAGE_ID,
    erpStrictSixCount: 1,
  });
  assert.equal(resolved.classification, ERP_FOUR_NULL_PRODUCT_GAP_RESOLVED.classification);
  assert.equal(resolved.resolvedInPr, 198);
  assert.equal(resolved.resolvedInCommit, W4B_POST_PR198_LAB_IMAGE_COMMIT);
  assert.equal(resolved.independentProductPrRequired, false);
  assert.equal(resolved.assertionsRelaxed, false);

  const blocked = resolveW4bProductGapDisclosure({
    dualEval: { ok: false, productGapBlocked: true },
    governanceImageId: PINNED_CANDIDATE_IMAGE_ID,
    erpStrictSixCount: 0,
  });
  assert.equal(blocked.classification, ERP_FOUR_NULL_PRODUCT_GAP.classification);
  assert.equal(blocked.independentProductPrRequired, true);
  assert.equal(blocked.assertionsRelaxed, false);

  // 3) Clean UTF-8 mandatoryDisclosure validation + ASCII fallback (prevents CP936 mojibake ambiguity)
  const encOk = validateMandatoryDisclosureEncoding(F4_LOCKED_RUNTIME.mandatoryDisclosure);
  assert.equal(encOk.ok, true, JSON.stringify(encOk));
  assert.equal(F4_LOCKED_RUNTIME.mandatoryDisclosureEncoding, 'utf-8');
  assert.match(F4_LOCKED_RUNTIME.mandatoryDisclosureAscii, /Frozen LAB/);
  assert.equal(validateMandatoryDisclosureEncoding('garbled \uFFFD mojibake').ok, false);
  assert.equal(validateMandatoryDisclosureEncoding(`\uFEFF${F4_LOCKED_RUNTIME.mandatoryDisclosure}`).ok, false);

  // 4) Harness script, schema, provenance lock, and ops doc §8 sync alignment
  const harnessSrc = readFileSync(resolve(taskRoot, 'scripts/w4b-dsh-harness.mjs'), 'utf8');
  assert.match(harnessSrc, /resolveW4bGovernanceImageMetadata/);
  assert.match(harnessSrc, /resolveW4bProductGapDisclosure/);
  assert.match(harnessSrc, /governance-image-tag/);
  assert.match(harnessSrc, /mandatoryDisclosureAscii/);

  const schema = JSON.parse(readFileSync(resolve(taskRoot, 'evidence-schema/09-step6-dsh-w4b.schema.json'), 'utf8'));
  assert.equal(schema.properties.governanceImage.properties.productionRollbackId.const, PRODUCTION_ROLLBACK_IMAGE_ID);
  assert.equal(schema.properties.governanceImage.properties.id.pattern, '^sha256:[0-9a-f]{64}$');
  assert.equal(schema.properties.f4RuntimeDisclosure.properties.mandatoryDisclosureEncoding.const, 'utf-8');

  const lock = JSON.parse(readFileSync(resolve(taskRoot, 'w4b-provenance-lock.json'), 'utf8'));
  assert.equal(lock.postPr197AuditSync.mergedPrs.pr198, W4B_POST_PR198_LAB_IMAGE_COMMIT);
  assert.equal(lock.postPr197AuditSync.mergedPrs.pr199, W4B_F6_ATTEMPT3_RUNNER_COMMIT);
  assert.equal(lock.postPr197AuditSync.w4bFormalF6Attempt3.ownerAcceptanceRef, W4B_F6_ATTEMPT3_OWNER_ACCEPTANCE_REF);
  assert.equal(lock.postPr197AuditSync.w4bFormalF6Attempt3.archivedEvidenceUntouched, true);

  const opsDoc = readFileSync(resolve(repoRoot, 'docs/ops/item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md'), 'utf8');
  for (const token of [
    '## 8. 后续审计事实同步',
    'bb36cd09',
    W4B_POST_PR198_LAB_IMAGE_COMMIT,
    W4B_F6_ATTEMPT3_RUNNER_COMMIT,
    '0e6351809156844ec5168b047dc3c1d0b783e5308233eebb19e24c7a0d2459b8',
    W4B_F6_ATTEMPT3_OWNER_ACCEPTANCE_REF,
    'RESOLVED_BY_PR198',
  ]) {
    assert.ok(opsDoc.includes(token), `ops doc §8 missing token: ${token}`);
  }
});
