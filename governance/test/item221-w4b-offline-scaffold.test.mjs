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

test('F3=OptionA strictly requires non-null 6-field runtimeActor AND valid erp_audit_event hash chain linked to decision_id', () => {
  const erpDecId = 'ad_erp_strict_001';
  const qmsDecId = 'ad_qms_strict_001';
  const h1 = `sha256:${'1'.repeat(64)}`;
  const p1 = `sha256:${'a'.repeat(64)}`;

  const passingSamples = {
    authorizationDecisions: [
      { id: qmsDecId, action: 'qms.tool.invoke', decision: 'PERMIT', runtimeActor: validSixFieldActor },
      { id: erpDecId, action: 'erp.tool.invoke', decision: 'PERMIT', runtimeActor: validSixFieldActor },
    ],
    toolInvocationsForTaskRun: [
      { id: 'tinv_001', task_run_id: validSixFieldActor.taskId, result_status: 'SUCCEEDED', authz_decision_id: qmsDecId },
    ],
    runtimeAuditOutcomes: [
      { action: 'qms.tool.invoke', outcome: 'PERMIT', sessionId: validSixFieldActor.sessionId, taskId: validSixFieldActor.taskId },
    ],
    erpAuditEvents: [
      {
        event_id: 'ea_001',
        chain_id: 'audit-erp',
        sequence: 1,
        tenant_id: validSixFieldActor.tenantId,
        outcome: 'SUCCEEDED',
        decision_id: erpDecId,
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

  // Stage 1 observed ERP runtimeActor with 4 null fields MUST FAIL STRICTLY (no silent null allowed!)
  const stage1ErpNullSamples = {
    ...passingSamples,
    authorizationDecisions: [
      passingSamples.authorizationDecisions[0],
      {
        id: erpDecId,
        action: 'erp.tool.invoke',
        decision: 'PERMIT',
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
    { ...passingSamples.erpAuditEvents[0], prev_chain_hash: 'sha256:broken', decision_id: 'ad_other' },
  ], { expectedDecisionId: erpDecId, expectedRuntimeActor: validSixFieldActor });
  assert.equal(brokenChain.ok, false);
  assert.ok(brokenChain.reasons.includes('prev-chain-hash-mismatch:seq-1'));
  assert.ok(brokenChain.reasons.includes(`decision-id-not-linked:${erpDecId}`));

  // Strict 6-field helper rejects missing keys
  const missingKey = evaluateStrictSixFieldRuntimeActor({ runtimeIdentity: 'a', tenantId: 'b' });
  assert.equal(missingKey.ok, false);
  assert.equal(missingKey.nullFields.length, 4);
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
