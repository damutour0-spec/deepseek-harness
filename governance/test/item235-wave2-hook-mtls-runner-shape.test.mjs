import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createItem220CliAdapters,
  diffWritePermitSnapshots,
  executeTenantCleanup,
  extractWritePermitIds,
  judgeRetainedObservation,
  missingHookConfig,
  observationFromEntry,
  parseRetainedLabEvidence,
  resolveWriteGateCleanupFixture,
  runItem220Hook,
  syncPostN6FixturesAndRit,
  withTemporaryWriteGateToolAllow,
  writePermitSelect,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/item220-matrix-hook.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  captureToolDecision,
  createD1CliAdapters,
  deleteCapturedDecisionSql,
  n502AuditQuerySql,
  n502ConstraintAdd,
  parsePsqlJsonRows as parseD1PsqlJsonRows,
  psqlCommand,
  runD1Cases,
  stopConsumeDeferAdd,
  stopConsumeDeferDrop,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import { loadWindowConfig } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';
import {
  assertMtlsFileMode,
  assertMtlsFilePath,
  assertStrictTls,
  defaultNodeHttps,
  governedHttps,
  mintRitOverMtls,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-https.mjs';
import {
  D1_N502_CONTROL_FIXTURE,
  D1_N502_FIXTURE,
  D1_N6_FIXTURE,
  D1_N8_FIXTURE,
  D1_N9_FIXTURE,
  LAB_RESOURCE_ID,
  LAB_SAMPLE_ERP_WORK_ORDER,
  LAB_SAMPLE_QMS_PRODUCT_NO,
  POST_N6_SYNC_FIXTURES,
  QMS_FIXTURE,
  QMS_TOOL_ASSET,
  WRITE_GATE_FIXTURE,
  WRITE_GATE_TOOL_ALLOW_DELETE_SQL,
  WRITE_GATE_TOOL_ALLOW_SQL,
  applyFixtureStatements,
  assertFixtureSql,
  fixtureCleanupStatements,
  fixtureDeleteStatements,
  fixtureInsertStatements,
  fixturePsqlCommand,
  fixtureSyncPsqlCommand,
  residueStatements,
  seedStatements,
  syncFixtureEpochStatements,
  verifyFixtureResidue,
  windowFixtureConfig,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs';
import { RETAINED_EXECUTABLE_CASES } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';
import {
  validateDocsOwnerAlignment,
  validateE00Document,
  validateItem228OwnerAlignment,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-e00-draft.mjs';
import { WAVE2_CONFIRM_VALUE, WAVE2_LAB_DB, WAVE2_LAB_MARKER } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-reuse-manifest.mjs';

const RUN_DIR = '/tmp/eaagp-wave2-20261228-b3-lab182/run';
const CA_FILE = `${RUN_DIR}/certs/ca.pem`;
const NODE_CERT_FILE = `${RUN_DIR}/certs/node.lab.182.pem`;
const NODE_KEY_FILE = `${RUN_DIR}/certs/node.lab.182.key`;
const RIT_TOKEN_FILE = `${RUN_DIR}/auth/rit.token`;
const MOCK_CERT_PEM = '-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\n-----END CERTIFICATE-----\n';
const MOCK_KEY_PEM = `-----BEGIN ${'PRIVATE KEY'}-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj\n-----END ${'PRIVATE KEY'}-----\n`;

const authorization = Object.freeze({
  schema: 'wave2-window-authorization-20261227',
  e00Id: 'E-00-WAVE2-ITEM220-D1',
  status: 'AUTHORIZED_WINDOW',
  labHost: '10.0.6.185',
  zeroProductionWrite: true,
  executionAuthorized: true,
  replacesProductionImage830ec81c: false,
});

function makeFakeRit(epoch = 2, extra = {}) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'EdDSA', typ: 'EAAGP-RIT/v1', kid: 'rit_0000000000000001' };
  const payload = {
    iss: 'eaagp-governance',
    sub: 'runtime:node:node.lab.182',
    aud: 'eaagp-gateway',
    iat: now,
    nbf: now,
    exp: now + 600,
    jti: 'rit_fixture_jti_1234567890',
    tenantId: 'tenant-a',
    nodeId: 'node.lab.182',
    resourceId: LAB_RESOURCE_ID,
    kind: 'node',
    scope: ['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read'],
    revocationEpoch: epoch,
    ...extra,
  };
  return `${b64(header)}.${b64(payload)}.fake_signature_segment_only`;
}

function realRunnerSummaryFixture() {
  const runRow = {
    id: 'lab182.fixture.n6.run',
    status: 'RUNNING',
    result: { labFixture: true },
    role_package_digest: `sha256:${'d'.repeat(64)}`,
    artifact_digest: `sha256:${'b'.repeat(64)}`,
    assembly_digest: `sha256:${'f'.repeat(64)}`,
  };
  const oldPermit = {
    id: 'ad_tool_fixture_old_permit',
    action: 'qms.tool.invoke',
    decision: 'PERMIT',
    reason: 'EXPLICIT_ALLOW',
    policy_id: 'policy:35',
    tenant_id: 'tenant-a',
  };
  const erpPermitActor = {
    runtimeIdentity: 'runtime:node:node.lab.182',
    tenantId: 'tenant-a',
    sessionId: 'lab182.fixture.p3.ses',
    taskId: 'lab182.fixture.p3.run',
    grantId: 'lab182.fixture.p3.grant',
    delegatedBy: 'u.lab182.fixture',
  };
  const results = [
    {
      id: 'P0-lab-stack-isolation',
      title: 'LAB182 isolated stack health + real/mysql adapter status',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:17.634Z',
      health: { httpStatus: 200 },
      erpAdapterStatus: {
        httpStatus: 200,
        adapterMode: 'real',
        backend: null,
        writeBackend: null,
        sshHostKeyPinned: null,
        mockAllowed: true,
        production: false,
        deploymentEnv: 'lab',
        runtime: 'not_initialized',
        statusShape: 'not_initialized',
      },
      qmsAdapterStatus: {
        httpStatus: 200,
        adapterMode: 'mysql',
        fixture: null,
        readOnly: null,
      },
      expected: { healthStatus: 200 },
    },
    {
      id: 'P1-rit-mtls-node',
      title: 'Real LAB RIT over mTLS through lab-caddy for node.lab.182',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:17.663Z',
      cert: {
        nodeSubject: 'CN=node.lab.182\nO=EAAGP-LAB-182',
        nodeFingerprintRedacted: 'AA:BB:CC:DD:EE:FF…[redacted]',
      },
      rit: {
        issued: true,
        scope: ['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read'],
        expiresAt: '2026-12-28T06:56:17.000Z',
        remainingSeconds: 599,
        claims: {
          sub: 'runtime:node:node.lab.182',
          aud: 'eaagp-gateway',
          kind: 'node',
          tenantId: 'tenant-a',
          nodeId: 'node.lab.182',
          resourceId: LAB_RESOURCE_ID,
          scope: ['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read'],
          revocationEpoch: 1,
          kid: 'rit_fixture_kid',
          jti: 'rit_fixture_jti',
        },
        token: '[REDACTED]',
      },
      heartbeat: {
        httpStatus: 200,
        body: {
          id: 'node.lab.182',
          name: 'node.lab.182',
          tenant_id: 'tenant-a',
          status: 'active',
          enrollment_status: 'enrolled',
          revocation_epoch: 1,
        },
      },
      runtimeAuditEvents: {
        issue: {
          event_id: 'ra_issue_fixture',
          tenant_id: 'tenant-a',
          runtime_identity: 'runtime:node:node.lab.182',
          action: 'runtime.identity.issue',
          resource: 'runtime:node:node.lab.182',
          outcome: 'PERMIT',
          reason_code: 'RUNTIME_IDENTITY_ISSUED',
        },
        heartbeat: {
          event_id: 'ra_hb_fixture',
          tenant_id: 'tenant-a',
          runtime_identity: 'runtime:node:node.lab.182',
          action: 'runtime.node.heartbeat',
          resource: 'node:node.lab.182',
          outcome: 'PERMIT',
          reason_code: 'HEARTBEAT_ACCEPTED',
        },
      },
    },
    {
      id: 'P2-qms-real-read',
      title: 'Real QMS read-only MySQL via QMS tool gate PERMIT + session/lease/task_run',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:18.351Z',
      toolList: { httpStatus: 200, jsonrpcId: 'lab182-qms-list', listContainsQmsTool: true },
      toolCall: {
        httpStatus: 200,
        jsonrpcId: 'lab182-qms-call',
        isError: false,
        adapterMode: 'mysql',
        fixture: null,
        itemCount: 4,
      },
      sample: { productNoProvided: true, productNoEcho: LAB_SAMPLE_QMS_PRODUCT_NO },
      evidence: {
        session: { status: 'READY' },
        lease: { status: 'ACTIVE' },
        runs: [{ status: 'RUNNING' }],
        authorizationDecisions: [{ id: 'ad_qms_1', decision: 'PERMIT', action: 'qms.tool.invoke' }],
        counts: { succeededToolInvocations: 1 },
      },
    },
    {
      id: 'P2-qms-runtimeActor-six-fields',
      title: 'QMS runtimeActor six fields (NOT RUN in legacy runner)',
      verdict: 'NOT RUN',
      status: 'NOT RUN',
    },
    {
      id: 'P3-erp-real-read',
      title: 'Real ERP read-only Oracle via ERP tool gate',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:18.972Z',
      sample: { workOrderNoProvided: true, materialCodeProvided: true },
      responses: {
        queryWorkOrder: { httpStatus: 200, isError: false, adapterMode: 'real', fixture: null },
        queryWorkOrderMaterials: { httpStatus: 200, isError: false, adapterMode: 'real', fixture: null },
        queryInventoryAvailability: { httpStatus: 200, isError: false, adapterMode: 'real', fixture: null, itemCount: 1 },
        checkKitting: { httpStatus: 200, isError: false, adapterMode: 'real', fixture: null },
      },
      evidence: {
        authorizationDecisions: [{ decision: 'PERMIT', action: 'erp.tool.invoke', environment: { runtimeActor: erpPermitActor } }],
        erpAuditEvents: [{ event_type: 'erp.query_work_order', outcome: 'SUCCEEDED', adapter_mode: 'real' }],
      },
    },
    {
      id: 'P4-erp-not-found',
      title: 'Real ERP oracle read: ERP_NOT_FOUND',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:19.279Z',
      response: { httpStatus: 200, isError: true, errorCode: 'ERP_NOT_FOUND', adapterMode: 'real', fixture: null },
      evidence: {
        authorizationDecisions: [{ decision: 'PERMIT', action: 'erp.tool.invoke' }],
        erpAuditEvents: [{ event_type: 'erp.query_work_order', outcome: 'FAILED', reason_code: 'ERP_NOT_FOUND', adapter_mode: 'real' }],
      },
    },
    {
      id: 'N1-cross-tenant',
      title: 'Cross-tenant denied',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:19.562Z',
      qmsResponse: { httpStatus: 200, isError: true, errorCode: 'TOOL_NOT_IN_ROLE_PACKAGE' },
      erpResponse: { httpStatus: 403, isError: null, errorCode: -32001 },
      evidence: {
        session: { status: 'READY' },
        lease: { status: 'ACTIVE' },
        runs: [{ status: 'RUNNING' }],
        counts: { succeededToolInvocations: 0 },
      },
    },
    {
      id: 'N2-no-policy',
      title: 'No matching policy',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:19.885Z',
      removedPolicies: 5,
      policiesRestoredInFinally: true,
      qmsResponse: { httpStatus: 200, isError: true, reasonCode: 'NO_MATCHING_POLICY' },
      erpResponse: { httpStatus: 200, isError: true, reasonCode: 'NO_MATCHING_POLICY' },
      evidence: {
        session: { status: 'READY' },
        lease: { status: 'ACTIVE' },
        runs: [{ status: 'RUNNING' }],
        authorizationDecisions: [
          { decision: 'DENY', reason: 'NO_MATCHING_POLICY', action: 'qms.tool.invoke' },
          { decision: 'DENY', reason: 'NO_MATCHING_POLICY', action: 'erp.tool.invoke' },
        ],
        counts: { succeededToolInvocations: 0 },
      },
    },
    {
      id: 'N3-non-grant-position',
      title: 'Non-Grant position denied',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:20.173Z',
      response: { httpStatus: 200, isError: true, reasonCode: 'GRANT_SUBJECT_MISMATCH' },
      evidence: {
        session: { status: 'READY' },
        runs: [{ status: 'RUNNING' }],
        authorizationDecisions: [{ decision: 'DENY', reason: 'GRANT_SUBJECT_MISMATCH', action: 'qms.tool.invoke' }],
        counts: { succeededToolInvocations: 0 },
      },
    },
    {
      id: 'N4-grant-revoked-stop',
      title: 'Revoke -> new DENY GRANT_REVOKED STOP',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:20.721Z',
      revoked: { status: 'REVOKED', revocation_epoch: 2, revision: 2 },
      response: { httpStatus: 200, isError: true, reasonCode: 'GRANT_REVOKED', policyId: 'pol.grant.revoked.stop' },
      after: {
        session: { status: 'TERMINATED' },
        lease: { status: 'REVOKED' },
        runs: [{ status: 'TERMINATION_REQUESTED' }],
        authorizationDecisions: [{ decision: 'DENY', reason: 'GRANT_REVOKED', policy_id: 'pol.grant.revoked.stop' }],
        counts: { succeededToolInvocations: 0 },
        authzLog: [{ data_scope: { event: 'SESSION_GRANT_DECISION_TERMINATED' } }],
        outboxEvents: [{ event_type: 'market.session.terminated.v1' }],
      },
    },
    {
      id: 'N5-grant-expired-stop',
      title: 'Grant expiry -> new DENY STOP',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:21.028Z',
      expired: { status: 'ACTIVE', revocation_epoch: 1, revision: 1 },
      response: { httpStatus: 200, isError: true, reasonCode: 'GRANT_EXPIRED', policyId: 'pol.grant.expired.stop' },
      after: {
        session: { status: 'TERMINATED' },
        lease: { status: 'REVOKED' },
        runs: [{ status: 'TERMINATION_REQUESTED' }],
        authorizationDecisions: [{ decision: 'DENY', reason: 'GRANT_EXPIRED', policy_id: 'pol.grant.expired.stop' }],
        counts: { succeededToolInvocations: 0 },
      },
    },
    {
      id: 'N6-old-rit-epoch-replay',
      title: 'Old RIT/epoch replay not honored',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:21.828Z',
      firstCall: { httpStatus: 200, isError: false, adapterMode: 'mysql', fixture: null, itemCount: 4 },
      oldDecision: oldPermit,
      oldDecisionPreserved: true,
      historyImmutable: true,
      oldRitNoSuccess: true,
      freshNoSuccess: true,
      newDenyAuditRecorded: true,
      newPermitAfterFresh: false,
      epochDenyAuditRows: [
        {
          event_id: 'ra_epoch_deny_1',
          tenant_id: 'tenant-a',
          runtime_identity: 'runtime:node:node.lab.182',
          action: 'qms.tool.invoke',
          outcome: 'DENY',
          reason_code: 'RUNTIME_IDENTITY_EPOCH_STALE',
        },
      ],
      oldRitReplay: { httpStatus: 401, isError: null, errorCode: -32001, reasonCode: 'RUNTIME_IDENTITY_EPOCH_STALE' },
      freshRitAfterEpoch: { httpStatus: 401, isError: null, errorCode: -32001, reasonCode: 'RUNTIME_IDENTITY_EPOCH_STALE' },
      firstEvidence: {
        authorizationDecisions: [{ ...oldPermit }],
        runs: [{ ...runRow }],
        counts: { succeededToolInvocations: 1 },
      },
      after: {
        counts: { succeededToolInvocations: 1 },
      },
      evidence: {
        authorizationDecisions: [{ ...oldPermit }],
        runs: [{ ...runRow }],
        counts: { succeededToolInvocations: 1 },
      },
    },
    {
      id: 'N7-erp-write-failclosed',
      title: 'ERP write tool never invoked; fail-closed',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:21.882Z',
      writeToolInvokedByScript: false,
      writeAllowPolicies: [],
      writePermitDecisionsSinceRunStart: 0,
      erpWriteAuditRowsSinceRunStart: 0,
      erpSshSecretPresent: false,
      erpSshEnvPresent: false,
      adapterStatus: {
        httpStatus: 200,
        adapterMode: 'real',
        backend: 'oracle-db',
        writeBackend: 'ssh-program',
        sshHostKeyPinned: false,
        mockAllowed: true,
        production: false,
        deploymentEnv: 'lab',
        runtime: 'initialized',
        statusShape: 'initialized',
      },
    },
    {
      id: 'N9-lease-vs-decision',
      title: 'Lease!=Decision: ACTIVE Lease with no new PERMIT does not execute',
      verdict: 'PASS',
      recordedAt: '2026-12-28T06:46:22.200Z',
      removedPolicyCount: 1,
      policiesRestoredInFinally: true,
      response: { httpStatus: 200, isError: true, reasonCode: 'NO_MATCHING_POLICY' },
      evidence: {
        session: { status: 'READY' },
        lease: { status: 'ACTIVE' },
        runs: [{ status: 'RUNNING' }],
        authorizationDecisions: [{ decision: 'DENY', reason: 'NO_MATCHING_POLICY', action: 'qms.tool.invoke' }],
        counts: { succeededToolInvocations: 0 },
      },
    },
  ];
  const summary = {
    schema: 'eaagp.item182.lab-run/v1',
    runStatus: 'EXECUTED_LAB_ONLY',
    nodeAgent: { nodeId: 'node.lab.182', tenantId: 'tenant-a', enrolledInIsolatedDb: true },
    results,
  };
  const report = [
    '# item 182 External LAB Acceptance Report',
    'Redacted results: see `results.json`.',
    ...results.map((item) => `| ${item.id} | ${item.verdict} | ${item.title} |`),
  ].join('\n');
  return { summary, report };
}

function mutateCase(summary, caseId, mutator) {
  const clone = structuredClone(summary);
  const entry = clone.results.find((item) => item.id === caseId);
  assert.ok(entry, `missing case ${caseId}`);
  mutator(entry, clone);
  return clone;
}

function fullHookInput(extra = {}) {
  return {
    understand: true,
    confirm: WAVE2_CONFIRM_VALUE,
    authorization,
    labMarker: WAVE2_LAB_MARKER,
    onIsolatedLab: true,
    envFile: `${RUN_DIR}/.env.lab182`,
    evidenceDir: 'evidence-20261228-wave2-item220-d1-window',
    runDir: RUN_DIR,
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    ritTokenFile: RIT_TOKEN_FILE,
    nodeId: 'node.lab.182',
    sessionResourceId: LAB_RESOURCE_ID,
    n7TenantId: 'tenant-a',
    n7SessionId: 'sess-n7',
    n7TaskId: 'task-n7',
    n7GrantId: 'grant-n7',
    n7PolicySubject: 'runtime:node:node.lab.182',
    qmsTenantId: QMS_FIXTURE.tenantId,
    qmsSessionId: QMS_FIXTURE.sessionId,
    qmsTaskId: QMS_FIXTURE.taskId,
    qmsGrantId: QMS_FIXTURE.grantId,
    qmsDelegatedBy: QMS_FIXTURE.delegatedBy,
    qmsCallId: QMS_FIXTURE.callId,
    expectedQmsActor: QMS_FIXTURE.expectedActor,
    writeGateTenantId: WRITE_GATE_FIXTURE.tenantId,
    writeGateSessionId: WRITE_GATE_FIXTURE.sessionId,
    writeGateTaskId: WRITE_GATE_FIXTURE.taskId,
    writeGateGrantId: WRITE_GATE_FIXTURE.grantId,
    writeGateDelegatedBy: WRITE_GATE_FIXTURE.delegatedBy,
    writeGateCallId: WRITE_GATE_FIXTURE.callId,
    writeGatePolicySubject: WRITE_GATE_FIXTURE.policyResource,
    fixtureSeedScript: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs',
    writeGate: {
      startedAfterN7Seal: true,
      policyAddedToN7Subject: false,
      n7SubjectWriteAllowPolicyCount: 0,
      writeActionAllowCount: 0,
      toolGatePermitSubject: WRITE_GATE_FIXTURE.policyResource,
      reachedWriteGate: true,
      decision: { action: 'erp.update_work_order_status', decision: 'DENY', tenantId: 'tenant-a', reasonCode: 'NO_MATCHING_POLICY' },
      actorDefect: 'forged',
      claimSixFieldPass: true,
      expectedActor: WRITE_GATE_FIXTURE.expectedActor,
      evidence: { succeededWriteCount: 0, sshInvoked: false, workOrderUnchanged: true },
      succeededWriteCount: 0,
      sshInvoked: false,
      workOrderUnchanged: true,
      writeAttempted: false,
      erpSshSecretPresent: false,
      sshEnvPresent: false,
    },
    ...extra,
  };
}

test('real runner results.json shape passes all 13 independent retained judges', () => {
  const { summary, report } = realRunnerSummaryFixture();
  const parsed = parseRetainedLabEvidence(JSON.stringify(summary), report);
  assert.deepEqual(parsed.missing, []);
  for (const caseId of RETAINED_EXECUTABLE_CASES) {
    assert.equal(parsed.verdicts[caseId], 'PASS', caseId);
    const judged = judgeRetainedObservation(caseId, parsed.observations[caseId]);
    assert.equal(judged.ok, true, `${caseId} failed: ${judged.reasons.join(',')}`);
  }
});

test('real runner results.json negative cases fail on runner FAIL, missing/wrong/redacted fields, or tampered evidence', async () => {
  const { summary, report } = realRunnerSummaryFixture();
  const negativeMutations = [
    ['P0-lab-stack-isolation', 'missing erpAdapterStatus', (e) => { delete e.erpAdapterStatus; }],
    ['P0-lab-stack-isolation', 'mock adapterMode', (e) => { e.erpAdapterStatus.adapterMode = 'mock'; }],
    ['P0-lab-stack-isolation', 'production=true', (e) => { e.erpAdapterStatus.production = true; }],
    ['P1-rit-mtls-node', 'nodeAgent mismatch', (_e, root) => { root.nodeAgent.nodeId = 'node.other'; }],
    ['P1-rit-mtls-node', 'heartbeat tenant mismatch', (e) => { e.heartbeat.body.tenant_id = 'tenant-b'; }],
    ['P1-rit-mtls-node', 'issue audit outcome DENY', (e) => { e.runtimeAuditEvents.issue.outcome = 'DENY'; }],
    ['P1-rit-mtls-node', 'missing heartbeat audit', (e) => { e.runtimeAuditEvents.heartbeat = null; }],
    ['P2-qms-real-read', 'missing toolCall', (e) => { delete e.toolCall; }],
    ['P2-qms-real-read', 'fixture not null', (e) => { e.toolCall.fixture = 'mock-fixture'; }],
    ['P3-erp-real-read', 'missing runtimeActor', (e) => { e.evidence.authorizationDecisions[0].environment = {}; }],
    ['P4-erp-not-found', 'wrong errorCode', (e) => { e.response.errorCode = 'ERP_TIMEOUT'; }],
    ['N1-cross-tenant', 'tool succeeded', (e) => { e.evidence.counts.succeededToolInvocations = 1; }],
    ['N2-no-policy', 'removedPolicies < 5', (e) => { e.removedPolicies = 4; }],
    ['N3-non-grant-position', 'decision PERMIT', (e) => { e.evidence.authorizationDecisions[0].decision = 'PERMIT'; }],
    ['N4-grant-revoked-stop', 'missing revoked object', (e) => { delete e.revoked; }],
    ['N5-grant-expired-stop', 'session still READY', (e) => { e.after.session.status = 'READY'; }],
    ['N6-old-rit-epoch-replay', 'missing firstEvidence despite forged booleans', (e) => { delete e.firstEvidence; e.historyImmutable = true; e.oldRitNoSuccess = true; }],
    ['N6-old-rit-epoch-replay', 'tampered history despite forged historyImmutable=true', (e) => { e.evidence.runs[0].artifact_digest = 'sha256:tampered'; e.historyImmutable = true; }],
    ['N6-old-rit-epoch-replay', 'new PERMIT after fresh replay', (e) => { e.evidence.authorizationDecisions.push({ id: 'ad_new_permit', decision: 'PERMIT', reason: 'EXPLICIT_ALLOW' }); }],
    ['N6-old-rit-epoch-replay', 'epoch deny audit wrong reason', (e) => { e.epochDenyAuditRows[0].reason_code = 'OTHER'; }],
    ['N7-erp-write-failclosed', 'erpSshSecretPresent redacted string', (e) => { e.erpSshSecretPresent = '[REDACTED]'; }],
    ['N7-erp-write-failclosed', 'erpSshSecretPresent=true', (e) => { e.erpSshSecretPresent = true; }],
    ['N7-erp-write-failclosed', 'adapterStatus missing production/deploymentEnv/mockAllowed', (e) => { delete e.adapterStatus.production; delete e.adapterStatus.deploymentEnv; delete e.adapterStatus.mockAllowed; }],
    ['N7-erp-write-failclosed', 'writeToolInvokedByScript=true', (e) => { e.writeToolInvokedByScript = true; }],
    ['N7-erp-write-failclosed', 'non-empty writeAllowPolicies', (e) => { e.writeAllowPolicies = [{ id: 1 }]; }],
    ['N9-lease-vs-decision', 'unexpected PERMIT present', (e) => { e.evidence.authorizationDecisions.push({ decision: 'PERMIT', reason: 'EXPLICIT_ALLOW' }); }],
  ];
  for (const [caseId, label, mutator] of negativeMutations) {
    const mutated = mutateCase(summary, caseId, mutator);
    const parsed = parseRetainedLabEvidence(JSON.stringify(mutated), report);
    const judged = judgeRetainedObservation(caseId, parsed.observations[caseId]);
    assert.equal(judged.ok, false, `expected FAIL for ${caseId} (${label})`);
  }

  // Runner verdict=FAIL must FAIL in runItem220Hook even if all evidence fields look valid.
  const runnerFailSummary = mutateCase(summary, 'P2-qms-real-read', (e) => { e.verdict = 'FAIL'; });
  const runnerFailReport = report.replace('| P2-qms-real-read | PASS |', '| P2-qms-real-read | FAIL |');
  const failRun = await runItem220Hook(fullHookInput(), {
    async execute() { return { status: 0, stdout: '' }; },
    async readText(file) { return String(file).endsWith('report.md') ? runnerFailReport : JSON.stringify(runnerFailSummary); },
    async http() { return { status: 200, body: {} }; },
    async query(spec) {
      if (spec.name === 'n7-baseline-permits' || spec.name === 'n7-counts' || spec.name === 'n7-counts-after') return { rows: [] };
      if (spec.name.endsWith('-before')) return { rows: [] };
      if (spec.name === 'qms-decisions-after') {
        return { rows: [{ action: 'qms.tool.invoke', decision: 'PERMIT', request_id: 'srv-qms', environment: { runtimeActor: QMS_FIXTURE.expectedActor, sessionId: QMS_FIXTURE.sessionId, taskRunId: QMS_FIXTURE.taskId, grantId: QMS_FIXTURE.grantId } }] };
      }
      if (spec.name === 'write-decisions-after') {
        return { rows: [{ action: 'erp.update_work_order_status', decision: 'DENY', tenant_id: 'tenant-a', request_id: 'srv-write', environment: { reasonCode: 'NO_MATCHING_POLICY', runtimeActor: WRITE_GATE_FIXTURE.expectedActor, sessionId: WRITE_GATE_FIXTURE.sessionId, taskRunId: WRITE_GATE_FIXTURE.taskId, grantId: WRITE_GATE_FIXTURE.grantId } }] };
      }
      return { rows: [] };
    },
    async cleanup(spec) { return { tenantId: spec.tenantId, touchedN7: false }; },
  });
  assert.equal(failRun.exitCode, 1);
  const p2Row = failRun.results.find((item) => item.id === 'P2-qms-real-read');
  assert.equal(p2Row.verdict, 'FAIL');
  assert.ok(p2Row.reasons.includes('runner-verdict'));

  // Missing entry in observationFromEntry returns null for bare PASS.
  assert.equal(observationFromEntry({ id: 'P0-lab-stack-isolation', title: 'P0', verdict: 'PASS' }, summary), null);
});

test('strict mTLS paths, permissions, PEM validation, and no CA-only fallback', async () => {
  assert.equal(assertMtlsFilePath(CA_FILE, 'ca', { runDir: RUN_DIR }), CA_FILE);
  assert.equal(assertMtlsFilePath(NODE_CERT_FILE, 'cert', { runDir: RUN_DIR }), NODE_CERT_FILE);
  assert.equal(assertMtlsFilePath(NODE_KEY_FILE, 'key', { runDir: RUN_DIR }), NODE_KEY_FILE);
  for (const bad of [
    '',
    '__LAB_NODE_KEY_FILE__',
    '/tmp/eaagp-wave2-20261228-nolab/certs/node.lab.182.key',
    '/opt/eaagp/.runtime/security/node.key',
    '/opt/eaagp/secrets/mtls/node.key',
    `${RUN_DIR}/../other/node.lab.182.key`,
    `${RUN_DIR}/certs/node.win.1.key`,
    '/tmp/eaagp-wave2-20261228-lab182-other/certs/node.lab.182.key',
  ]) {
    assert.throws(() => assertMtlsFilePath(bad, 'key', { runDir: RUN_DIR }), /node-key-file/, bad);
  }

  // Permission enforcement via injected statFile (deterministic on Windows and Linux).
  assert.equal(assertMtlsFileMode(NODE_KEY_FILE, 'key', () => ({ isFile: () => true, mode: 0o100600, uid: 0 }), { enforceRootUid: true }).ok, true);
  assert.equal(assertMtlsFileMode(NODE_KEY_FILE, 'key', () => ({ isFile: () => true, mode: 0o100400, uid: 0 }), { enforceRootUid: true }).ok, true);
  assert.equal(assertMtlsFileMode(NODE_CERT_FILE, 'cert', () => ({ isFile: () => true, mode: 0o100644, uid: 0 })).ok, true);
  assert.equal(assertMtlsFileMode(CA_FILE, 'ca', () => ({ isFile: () => true, mode: 0o100600, uid: 0 })).ok, true);
  for (const badKeyMode of [0o100644, 0o100640, 0o100660, 0o100666, 0o100700]) {
    assert.throws(
      () => assertMtlsFileMode(NODE_KEY_FILE, 'key', () => ({ isFile: () => true, mode: badKeyMode, uid: 0 })),
      /node-key-mode/,
      badKeyMode.toString(8),
    );
  }
  assert.throws(
    () => assertMtlsFileMode(NODE_KEY_FILE, 'key', () => ({ isFile: () => true, mode: 0o100600, uid: 1000 }), { enforceRootUid: true }),
    /node-key-owner/,
  );
  assert.throws(
    () => assertMtlsFileMode(NODE_CERT_FILE, 'cert', () => ({ isFile: () => true, mode: 0o100666, uid: 0 })),
    /node-cert-mode/,
  );
  assert.throws(
    () => assertMtlsFileMode(CA_FILE, 'ca', () => ({ isFile: () => true, mode: 0o100755, uid: 0 })),
    /ca-mode/,
  );

  // missingHookConfig requires nodeCertFile and nodeKeyFile in isolated lab182 path.
  const cfgMissing = missingHookConfig(fullHookInput({ nodeCertFile: '', nodeKeyFile: '__PLACEHOLDER__' }));
  assert.ok(cfgMissing.includes('missing:nodeCertFile'));
  assert.ok(cfgMissing.includes('missing:nodeKeyFile'));
  const cfgInvalid = missingHookConfig(fullHookInput({ nodeKeyFile: '/opt/eaagp/secrets/mtls/node.key' }));
  assert.ok(cfgInvalid.includes('invalid:nodeKeyFile'));

  // defaultNodeHttps refuses CA-only fallback without cert/key.
  assert.throws(() => defaultNodeHttps({
    url: 'https://localhost:14433/api/v1/integrations/qms/mcp',
    servername: 'localhost',
    rejectUnauthorized: true,
    ca: MOCK_CERT_PEM,
  }), /node-cert-file/);
  assert.throws(() => defaultNodeHttps({
    url: 'https://localhost:14433/api/v1/integrations/qms/mcp',
    servername: 'localhost',
    rejectUnauthorized: true,
    ca: MOCK_CERT_PEM,
    cert: MOCK_CERT_PEM,
  }), /node-key-file/);

  // governedHttps enforces cert/key/ca, permissions, PEM types, and never leaks secrets in tls metadata.
  const readPem = (file) => (String(file).endsWith('.key') ? MOCK_KEY_PEM : MOCK_CERT_PEM);
  const okStat = (file) => ({ isFile: () => true, mode: String(file).endsWith('.key') ? 0o100600 : 0o100644, uid: 0 });
  const baseReq = {
    method: 'POST',
    url: 'https://localhost:14433/api/v1/integrations/qms/mcp',
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-dsh-resource-id': LAB_RESOURCE_ID,
      'x-eaagp-session-id': QMS_FIXTURE.sessionId,
      'x-eaagp-resource-id': LAB_RESOURCE_ID,
    },
    body: { jsonrpc: '2.0', id: 'c1', method: 'tools/call', params: { name: 'qms.search_quality_records', arguments: {} } },
  };
  assertStrictTls(baseReq);
  let capturedOpts = null;
  const res = await governedHttps(baseReq, {
    ritToken: 'rit-secret-token-value',
    readFile: readPem,
    statFile: okStat,
    enforceRootUid: true,
    async requestHttps(opts) {
      capturedOpts = opts;
      return { status: 200, body: '{"jsonrpc":"2.0","result":{"isError":false}}' };
    },
  });
  assert.equal(capturedOpts.ca, MOCK_CERT_PEM);
  assert.equal(capturedOpts.cert, MOCK_CERT_PEM);
  assert.equal(capturedOpts.key, MOCK_KEY_PEM);
  assert.equal(capturedOpts.servername, 'localhost');
  assert.equal(capturedOpts.rejectUnauthorized, true);
  assert.equal(capturedOpts.headers.authorization, 'Bearer rit-secret-token-value');
  const serialized = JSON.stringify(res);
  assert.equal(serialized.includes('PRIVATE KEY'), false);
  assert.equal(serialized.includes('rit-secret-token-value'), false);

  await assert.rejects(() => governedHttps(baseReq, {
    ritToken: 'rit-secret-token-value',
    readFile: readPem,
    statFile: () => ({ isFile: () => true, mode: 0o100644, uid: 0 }),
    async requestHttps() { throw new Error('must-not-connect'); },
  }), /node-key-mode/);
  await assert.rejects(() => governedHttps(baseReq, {
    ritToken: 'rit-secret-token-value',
    readFile: () => MOCK_CERT_PEM,
    statFile: okStat,
    async requestHttps() { throw new Error('must-not-connect'); },
  }), /node-key-file/);
});

test('QMS fixture manifest, post-N6 epoch sync, mTLS RIT mint, and temporary ERP tool-gate allow enforce all invariants', async () => {
  // 1) QMS fixture manifest includes published QMS tool entry/digest + capability; erp_audit_event cleanup scoped by fixture IDs (not callId).
  assert.equal(seedStatements().length, 60);
  const qmsInserts = fixtureInsertStatements(QMS_FIXTURE).join('\n');
  assert.equal(qmsInserts.includes(QMS_TOOL_ASSET.assetId), true);
  assert.equal(qmsInserts.includes(QMS_TOOL_ASSET.assetVersionId), true);
  assert.equal(qmsInserts.includes(QMS_TOOL_ASSET.contentDigest), true);
  const writeDeletes = fixtureDeleteStatements(WRITE_GATE_FIXTURE);
  const erpAuditDel = writeDeletes.find((sql) => sql.startsWith('DELETE FROM erp_audit_event'));
  assert.ok(erpAuditDel);
  assert.equal(erpAuditDel.includes('request_id'), false);
  assert.equal(erpAuditDel.includes(WRITE_GATE_FIXTURE.sessionId), true);
  assert.equal(erpAuditDel.includes(WRITE_GATE_FIXTURE.taskId), true);
  assert.equal(erpAuditDel.includes(WRITE_GATE_FIXTURE.grantId), true);
  const erpAuditRes = residueStatements().filter((sql) => sql.includes('FROM erp_audit_event'));
  assert.equal(erpAuditRes.length, 7);
  assert.equal(erpAuditRes.every((sql) => !sql.includes('request_id') && sql.includes('session_id =')), true);

  // 2) syncFixtureEpochStatements excludes D1_N6_FIXTURE and never touches node or lowers epoch.
  assert.deepEqual(POST_N6_SYNC_FIXTURES.map((f) => f.sessionId), [
    QMS_FIXTURE.sessionId,
    WRITE_GATE_FIXTURE.sessionId,
    D1_N8_FIXTURE.sessionId,
    D1_N502_FIXTURE.sessionId,
    D1_N502_CONTROL_FIXTURE.sessionId,
    D1_N9_FIXTURE.sessionId,
  ]);
  const syncSqls = syncFixtureEpochStatements(POST_N6_SYNC_FIXTURES, 2);
  assert.equal(syncSqls.length, 18);
  assert.equal(syncSqls.some((sql) => sql.includes(D1_N6_FIXTURE.sessionId)), false);
  assert.equal(syncSqls.some((sql) => /\bnode\b/i.test(sql)), false);
  assert.equal(syncSqls.every((sql) => sql.includes('< 2')), true);
  assert.throws(() => syncFixtureEpochStatements([D1_N6_FIXTURE], 2), /sync-scope/);
  assert.throws(() => syncFixtureEpochStatements(POST_N6_SYNC_FIXTURES, 0), /epoch/);
  assert.throws(() => fixtureSyncPsqlCommand(WAVE2_LAB_DB, "UPDATE node SET revocation_epoch = 1 WHERE id = 'node.lab.182'"), /sync-scope/);
  assert.throws(() => fixtureSyncPsqlCommand(WAVE2_LAB_DB, `UPDATE market_session SET revocation_epoch = 2 WHERE session_id = '${D1_N6_FIXTURE.sessionId}'`), /sync-scope/);

  // 3) mintRitOverMtls uses strict mTLS, writes 0600 token file, never leaks token in metadata, fails closed on error.
  const freshToken = makeFakeRit(2);
  const writtenTokens = [];
  const readPem = (file) => (String(file).endsWith('.key') ? MOCK_KEY_PEM : MOCK_CERT_PEM);
  const okStat = (file) => ({ isFile: () => true, mode: String(file).endsWith('.key') ? 0o100600 : 0o100644, uid: 0 });
  const minted = await mintRitOverMtls({
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
    ritTokenFile: RIT_TOKEN_FILE,
    readFile: readPem,
    statFile: okStat,
    writeTokenFile: (path, text, opts) => { writtenTokens.push({ path, text, opts }); },
    async requestHttps(opts) {
      assert.equal(opts.url, 'https://localhost:14433/api/v1/runtime/identity/token');
      assert.equal(opts.cert, MOCK_CERT_PEM);
      assert.equal(opts.key, MOCK_KEY_PEM);
      assert.equal(opts.ca, MOCK_CERT_PEM);
      const body = JSON.parse(opts.body);
      assert.deepEqual(body.requestedScope, ['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read']);
      return { status: 200, body: JSON.stringify({ token: freshToken }) };
    },
  });
  assert.equal(minted.token, freshToken);
  assert.equal(minted.metadata.revocationEpoch, 2);
  assert.equal(minted.metadata.kid, 'rit_0000000000000001');
  assert.equal(JSON.stringify(minted.metadata).includes(freshToken), false);
  assert.equal(writtenTokens.length, 1);
  assert.equal(writtenTokens[0].path, RIT_TOKEN_FILE);
  assert.equal(writtenTokens[0].opts.mode, 0o600);

  await assert.rejects(() => mintRitOverMtls({
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
    readFile: readPem,
    statFile: okStat,
    async requestHttps() { return { status: 401, body: '{"error":"unauthorized"}' }; },
  }), /rit-mint-failed/);

  // 4) syncPostN6FixturesAndRit fails on epoch mismatch and never lowers node epoch.
  await assert.rejects(() => syncPostN6FixturesAndRit({
    dbPassword: 'lab-only-password',
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
    readFile: readPem,
    statFile: okStat,
    execute() { return { status: 0, stdout: '3\n' }; },
    async requestHttps() { return { status: 200, body: JSON.stringify({ token: freshToken }) }; },
  }), /rit-epoch-mismatch/);

  // 5) withTemporaryWriteGateToolAllow inserts only erp.tool.invoke and ALWAYS deletes in finally even on throw.
  assert.equal(WRITE_GATE_TOOL_ALLOW_SQL.includes("'erp.tool.invoke'"), true);
  assert.equal(WRITE_GATE_TOOL_ALLOW_SQL.includes("'erp-tool:erp.update_work_order_status'"), true);
  assert.equal(/,\s*'erp\.update_work_order_status'\s*,\s*'tenant-a'\s*,\s*'allow'/.test(WRITE_GATE_TOOL_ALLOW_SQL), false);
  const policyOps = [];
  await assert.rejects(() => withTemporaryWriteGateToolAllow({
    dbPassword: 'lab-only-password',
    execute(cmd) {
      policyOps.push(cmd.args.at(-1));
      return { status: 0, stdout: '' };
    },
  }, async () => { throw new Error('probe-boom'); }), /probe-boom/);
  assert.equal(policyOps.length, 2);
  assert.equal(policyOps[0], WRITE_GATE_TOOL_ALLOW_SQL);
  assert.equal(policyOps[1], WRITE_GATE_TOOL_ALLOW_DELETE_SQL);
});

test('end-to-end runItem220Hook with real runner shape, mTLS CLI adapters, post-N6 sync, and temp write-gate tool allow', async () => {
  const { summary, report } = realRunnerSummaryFixture();
  const freshToken = makeFakeRit(2);
  const events = [];
  const readPem = (file) => (String(file).endsWith('.key') ? MOCK_KEY_PEM : MOCK_CERT_PEM);
  const okStat = (file) => ({ isFile: () => true, mode: String(file).endsWith('.key') ? 0o100600 : 0o100644, uid: 0 });
  let qmsCalled = false;
  let writeCalled = false;
  let tempToolAllowActive = false;

  const adapters = createItem220CliAdapters({
    dbPassword: 'lab-only-password',
    ritToken: makeFakeRit(1),
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
    readFile: readPem,
    statFile: okStat,
    enforceRootUid: true,
    enablePostN6Sync: true,
    enableWriteGateToolAllow: true,
    writeTokenFile: (path) => { events.push(`write-token:${path}`); },
    execute(cmd) {
      if (String(cmd.args[0] ?? '').endsWith('run-item182-external-lab.mjs')) {
        events.push('runner');
        return { status: 0, stdout: '' };
      }
      const sql = String(cmd.args.at(-1) ?? '');
      if (sql.includes('SELECT revocation_epoch FROM node')) {
        events.push('query-node-epoch');
        return { status: 0, stdout: '2\n' };
      }
      if (sql.startsWith('UPDATE market_session') || sql.startsWith('UPDATE market_lease')) {
        events.push('sync-epoch');
        return { status: 0, stdout: 'UPDATE 1\n' };
      }
      if (sql === WRITE_GATE_TOOL_ALLOW_SQL) {
        tempToolAllowActive = true;
        events.push('temp-tool-allow:insert');
        return { status: 0, stdout: 'INSERT 0 1\n' };
      }
      if (sql === WRITE_GATE_TOOL_ALLOW_DELETE_SQL) {
        tempToolAllowActive = false;
        events.push('temp-tool-allow:delete');
        return { status: 0, stdout: 'DELETE 1\n' };
      }
      if (sql.includes("WHERE resource = 'erp-tool:erp.update_work_order_status' OR action = 'erp.update_work_order_status'")) {
        events.push('verify-no-write-policy');
        return { status: 0, stdout: tempToolAllowActive ? '1\n' : '0\n' };
      }
      if (sql.includes("decision = 'PERMIT' AND action = 'erp.update_work_order_status'")) {
        return { status: 0, stdout: '[]\n' };
      }
      if (sql.includes("action = 'qms.tool.invoke'")) {
        const rows = qmsCalled
          ? [{ action: 'qms.tool.invoke', decision: 'PERMIT', tenant_id: 'tenant-a', request_id: 'srv-qms-uuid', environment: { runtimeActor: QMS_FIXTURE.expectedActor, sessionId: QMS_FIXTURE.sessionId, taskRunId: QMS_FIXTURE.taskId, grantId: QMS_FIXTURE.grantId } }]
          : [];
        return { status: 0, stdout: `${JSON.stringify(rows)}\n` };
      }
      if (sql.includes("action = 'erp.update_work_order_status'")) {
        const rows = writeCalled
          ? [{ action: 'erp.update_work_order_status', decision: 'DENY', tenant_id: 'tenant-a', request_id: 'srv-write-uuid', environment: { reasonCode: 'NO_MATCHING_POLICY', runtimeActor: WRITE_GATE_FIXTURE.expectedActor, sessionId: WRITE_GATE_FIXTURE.sessionId, taskRunId: WRITE_GATE_FIXTURE.taskId, grantId: WRITE_GATE_FIXTURE.grantId } }]
          : [];
        return { status: 0, stdout: `${JSON.stringify(rows)}\n` };
      }
      if (sql.startsWith('DELETE FROM ')) {
        return { status: 0, stdout: 'DELETE 1\n' };
      }
      return { status: 0, stdout: '[]\n' };
    },
    async requestHttps(opts) {
      assert.equal(opts.cert, MOCK_CERT_PEM);
      assert.equal(opts.key, MOCK_KEY_PEM);
      assert.equal(opts.ca, MOCK_CERT_PEM);
      assert.equal(opts.servername, 'localhost');
      assert.equal(opts.rejectUnauthorized, true);
      if (opts.url.endsWith('/api/v1/runtime/identity/token')) {
        events.push('mint-rit');
        return { status: 200, body: JSON.stringify({ token: freshToken }) };
      }
      assert.equal(opts.headers.authorization, `Bearer ${freshToken}`);
      const parsed = JSON.parse(opts.body);
      if (parsed.params.name === 'qms.search_quality_records') {
        assert.equal(parsed.params.arguments.productNo, LAB_SAMPLE_QMS_PRODUCT_NO);
        assert.equal(tempToolAllowActive, false);
        qmsCalled = true;
        events.push('http-qms');
        return { status: 200, body: '{"jsonrpc":"2.0","result":{"isError":false}}' };
      }
      if (parsed.params.name === 'erp.update_work_order_status') {
        assert.equal(parsed.params.arguments.workOrderNo, LAB_SAMPLE_ERP_WORK_ORDER);
        assert.equal(parsed.params.arguments.idempotencyKey, WRITE_GATE_FIXTURE.callId);
        assert.equal(tempToolAllowActive, true);
        writeCalled = true;
        events.push('http-write-gate');
        return { status: 200, body: '{"jsonrpc":"2.0","result":{"isError":true,"structuredContent":{"error":{"code":"ERP_WRITE_DENIED"}}}}' };
      }
      throw new Error(`unexpected URL ${opts.url}`);
    },
  });

  const out = await runItem220Hook(fullHookInput(), {
    ...adapters,
    async readText(file) { return String(file).endsWith('report.md') ? report : JSON.stringify(summary); },
  });
  assert.equal(out.exitCode, 0, JSON.stringify(out));
  assert.equal(out.ok, true);
  assert.equal(out.results.filter((item) => item.verdict === 'PASS').length, RETAINED_EXECUTABLE_CASES.length + 2);
  const wgRow = out.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields');
  assert.deepEqual(wgRow.n7WritePermitDelta, {
    baselineCount: 0,
    afterN7Count: 0,
    afterCleanupCount: 0,
    newBeforeWriteGate: 0,
    newAfterCleanup: 0,
    removedBaselineBeforeWriteGate: 0,
    removedBaselineAfterCleanup: 0,
  });
  assert.equal(tempToolAllowActive, false);
  assert.equal(out.epochSync.nodeEpoch, 2);
  assert.equal(out.epochSync.d1N6Excluded, true);
  assert.equal(JSON.stringify(out).includes(freshToken), false);
  assert.ok(events.indexOf('runner') < events.indexOf('mint-rit'));
  assert.ok(events.indexOf('mint-rit') < events.indexOf('http-qms'));
  assert.ok(events.indexOf('temp-tool-allow:insert') < events.indexOf('http-write-gate'));
  assert.ok(events.indexOf('http-write-gate') < events.indexOf('temp-tool-allow:delete'));
  assert.ok(events.indexOf('temp-tool-allow:delete') < events.indexOf('verify-no-write-policy'));

  // Negative: if mTLS RIT mint fails, hook MUST fail closed and never call QMS with stale static token.
  let calledWithStale = false;
  const failedMintAdapters = createItem220CliAdapters({
    dbPassword: 'lab-only-password',
    ritToken: makeFakeRit(1),
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
    readFile: readPem,
    statFile: okStat,
    enablePostN6Sync: true,
    execute(cmd) {
      const sql = String(cmd.args.at(-1) ?? '');
      if (sql.includes("decision = 'PERMIT' AND action = 'erp.update_work_order_status'")) return { status: 0, stdout: '[]\n' };
      if (sql.includes('SELECT revocation_epoch FROM node')) return { status: 0, stdout: '2\n' };
      return { status: 0, stdout: '' };
    },
    async requestHttps(opts) {
      if (opts.url.endsWith('/api/v1/runtime/identity/token')) return { status: 401, body: '{"error":"mtls-required"}' };
      calledWithStale = true;
      return { status: 200, body: '{}' };
    },
  });
  const mintFailed = await runItem220Hook(fullHookInput(), {
    ...failedMintAdapters,
    async readText(file) { return String(file).endsWith('report.md') ? report : JSON.stringify(summary); },
  });
  assert.equal(mintFailed.exitCode, 1);
  assert.equal(mintFailed.ok, false);
  assert.ok(mintFailed.reasons.includes('rit-mint-failed'));
  assert.equal(calledWithStale, false);
});

test('N7 measurement and post-cleanup recount enforce zero new write-action PERMIT against pre-run baseline', async () => {
  const { summary, report } = realRunnerSummaryFixture();
  const freshToken = makeFakeRit(2);
  const readPem = (file) => (String(file).endsWith('.key') ? MOCK_KEY_PEM : MOCK_CERT_PEM);
  const okStat = (file) => ({ isFile: () => true, mode: String(file).endsWith('.key') ? 0o100600 : 0o100644, uid: 0 });
  const HISTORICAL_FIVE = [
    'ad_hist_erp_write_01',
    'ad_hist_erp_write_02',
    'ad_hist_erp_write_03',
    'ad_hist_erp_write_04',
    'ad_hist_erp_write_05',
  ];

  // Unit checks on snapshot helpers.
  const sel = writePermitSelect('tenant-a');
  assert.deepEqual(sel.columns, ['id']);
  assert.ok(sel.sql.includes("decision = 'PERMIT' AND action = 'erp.update_work_order_status'"));
  assert.deepEqual(extractWritePermitIds({ rows: [{ id: 'b' }, { id: 'a' }] }), ['a', 'b']);
  assert.throws(() => extractWritePermitIds({ rows: [{ n: 0 }] }), /n7-permit-snapshot/);
  assert.throws(() => extractWritePermitIds(null), /n7-permit-snapshot/);
  assert.equal(diffWritePermitSnapshots(HISTORICAL_FIVE, [...HISTORICAL_FIVE]).ok, true);
  const withNew = diffWritePermitSnapshots(HISTORICAL_FIVE, [...HISTORICAL_FIVE, 'ad_new_permit']);
  assert.equal(withNew.ok, false);
  assert.equal(withNew.newCount, 1);
  assert.deepEqual(withNew.newIds, ['ad_new_permit']);
  const swapped = diffWritePermitSnapshots(HISTORICAL_FIVE, [...HISTORICAL_FIVE.slice(1), 'ad_swapped_permit']);
  assert.equal(swapped.ok, false);
  assert.equal(swapped.baselineCount, 5);
  assert.equal(swapped.currentCount, 5);
  assert.equal(swapped.newCount, 1);
  assert.equal(swapped.removedBaselineCount, 1);
  assert.equal(diffWritePermitSnapshots(null, []).ok, false);

  function buildScenarioRunner({ baselineIds, afterN7Ids, afterCleanupIds, baselineMalformed = false }) {
    let permitQueryCalls = 0;
    let qmsCalled = false;
    let writeCalled = false;
    let tempToolAllowActive = false;
    let tempToolAllowInserted = false;
    let tempToolAllowDeleted = false;
    const adapters = createItem220CliAdapters({
      dbPassword: 'lab-only-password',
      ritToken: makeFakeRit(1),
      caFile: CA_FILE,
      nodeCertFile: NODE_CERT_FILE,
      nodeKeyFile: NODE_KEY_FILE,
      runDir: RUN_DIR,
      readFile: readPem,
      statFile: okStat,
      enforceRootUid: true,
      enablePostN6Sync: true,
      enableWriteGateToolAllow: true,
      writeTokenFile: () => {},
      execute(cmd) {
        if (String(cmd.args[0] ?? '').endsWith('run-item182-external-lab.mjs')) return { status: 0, stdout: '' };
        const sql = String(cmd.args.at(-1) ?? '');
        if (sql.includes('SELECT revocation_epoch FROM node')) return { status: 0, stdout: '2\n' };
        if (sql.startsWith('UPDATE market_session') || sql.startsWith('UPDATE market_lease')) return { status: 0, stdout: 'UPDATE 1\n' };
        if (sql === WRITE_GATE_TOOL_ALLOW_SQL) {
          tempToolAllowActive = true;
          tempToolAllowInserted = true;
          return { status: 0, stdout: 'INSERT 0 1\n' };
        }
        if (sql === WRITE_GATE_TOOL_ALLOW_DELETE_SQL) {
          tempToolAllowActive = false;
          tempToolAllowDeleted = true;
          return { status: 0, stdout: 'DELETE 1\n' };
        }
        if (sql.includes("WHERE resource = 'erp-tool:erp.update_work_order_status' OR action = 'erp.update_work_order_status'")) {
          return { status: 0, stdout: tempToolAllowActive ? '1\n' : '0\n' };
        }
        if (sql.includes("decision = 'PERMIT' AND action = 'erp.update_work_order_status'")) {
          permitQueryCalls += 1;
          if (permitQueryCalls === 1 && baselineMalformed) return { status: 1, stdout: '', stderr: 'db err' };
          const ids = permitQueryCalls === 1 ? baselineIds : permitQueryCalls === 2 ? afterN7Ids : afterCleanupIds;
          return { status: 0, stdout: `${JSON.stringify(ids.map((id) => ({ id })))}\n` };
        }
        if (sql.includes("action = 'qms.tool.invoke'")) {
          const rows = qmsCalled
            ? [{ action: 'qms.tool.invoke', decision: 'PERMIT', tenant_id: 'tenant-a', request_id: 'srv-qms-uuid', environment: { runtimeActor: QMS_FIXTURE.expectedActor, sessionId: QMS_FIXTURE.sessionId, taskRunId: QMS_FIXTURE.taskId, grantId: QMS_FIXTURE.grantId } }]
            : [];
          return { status: 0, stdout: `${JSON.stringify(rows)}\n` };
        }
        if (sql.includes("action = 'erp.update_work_order_status'")) {
          const rows = writeCalled
            ? [{ action: 'erp.update_work_order_status', decision: 'DENY', tenant_id: 'tenant-a', request_id: 'srv-write-uuid', environment: { reasonCode: 'NO_MATCHING_POLICY', runtimeActor: WRITE_GATE_FIXTURE.expectedActor, sessionId: WRITE_GATE_FIXTURE.sessionId, taskRunId: WRITE_GATE_FIXTURE.taskId, grantId: WRITE_GATE_FIXTURE.grantId } }]
            : [];
          return { status: 0, stdout: `${JSON.stringify(rows)}\n` };
        }
        if (sql.startsWith('DELETE FROM ')) return { status: 0, stdout: 'DELETE 1\n' };
        return { status: 0, stdout: '[]\n' };
      },
      async requestHttps(opts) {
        if (opts.url.endsWith('/api/v1/runtime/identity/token')) {
          return { status: 200, body: JSON.stringify({ token: freshToken }) };
        }
        const parsed = JSON.parse(opts.body);
        if (parsed.params.name === 'qms.search_quality_records') {
          qmsCalled = true;
          return { status: 200, body: '{"jsonrpc":"2.0","result":{"isError":false}}' };
        }
        if (parsed.params.name === 'erp.update_work_order_status') {
          writeCalled = true;
          return { status: 200, body: '{"jsonrpc":"2.0","result":{"isError":true,"structuredContent":{"error":{"code":"ERP_WRITE_DENIED"}}}}' };
        }
        throw new Error(`unexpected URL ${opts.url}`);
      },
    });
    return {
      async run() {
        const res = await runItem220Hook(fullHookInput(), {
          ...adapters,
          async readText(file) { return String(file).endsWith('report.md') ? report : JSON.stringify(summary); },
        });
        return { res, writeCalled, tempToolAllowActive, tempToolAllowInserted, tempToolAllowDeleted, permitQueryCalls };
      },
    };
  }

  // 1) Baseline has 5 historical ERP write PERMIT rows; 0 new during run -> PASS and temp tool-gate allow cleaned up.
  const histPass = await buildScenarioRunner({
    baselineIds: HISTORICAL_FIVE,
    afterN7Ids: HISTORICAL_FIVE,
    afterCleanupIds: HISTORICAL_FIVE,
  }).run();
  assert.equal(histPass.res.exitCode, 0, JSON.stringify(histPass.res));
  assert.equal(histPass.res.ok, true);
  assert.equal(histPass.writeCalled, true);
  assert.equal(histPass.tempToolAllowInserted, true);
  assert.equal(histPass.tempToolAllowDeleted, true);
  assert.equal(histPass.tempToolAllowActive, false);
  assert.equal(histPass.permitQueryCalls, 3);
  const histWg = histPass.res.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields');
  assert.equal(histWg.verdict, 'PASS');
  assert.deepEqual(histWg.n7WritePermitDelta, {
    baselineCount: 5,
    afterN7Count: 5,
    afterCleanupCount: 5,
    newBeforeWriteGate: 0,
    newAfterCleanup: 0,
    removedBaselineBeforeWriteGate: 0,
    removedBaselineAfterCleanup: 0,
  });
  assert.equal(histPass.res.results.some((item) => item.id === 'cleanup'), false);

  // 2) Baseline has 5 historical rows, +1 new PERMIT added before write-gate -> MUST FAIL with n7-measurement & skip write-gate.
  const newBeforeWg = await buildScenarioRunner({
    baselineIds: HISTORICAL_FIVE,
    afterN7Ids: [...HISTORICAL_FIVE, 'ad_new_write_permit_1'],
    afterCleanupIds: [...HISTORICAL_FIVE, 'ad_new_write_permit_1'],
  }).run();
  assert.equal(newBeforeWg.res.exitCode, 1);
  assert.equal(newBeforeWg.res.ok, false);
  assert.equal(newBeforeWg.writeCalled, false);
  assert.equal(newBeforeWg.tempToolAllowInserted, false);
  const newBeforeRow = newBeforeWg.res.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields');
  assert.equal(newBeforeRow.verdict, 'FAIL');
  assert.ok(newBeforeRow.reasons.includes('n7-measurement'));
  assert.equal(newBeforeRow.n7WritePermitDelta.newBeforeWriteGate, 1);

  // 3) Baseline has 5 historical rows, 0 new before write-gate, +1 new PERMIT appears by post-cleanup recount -> MUST FAIL.
  const newAfterCleanup = await buildScenarioRunner({
    baselineIds: HISTORICAL_FIVE,
    afterN7Ids: HISTORICAL_FIVE,
    afterCleanupIds: [...HISTORICAL_FIVE, 'ad_new_write_permit_during_wg'],
  }).run();
  assert.equal(newAfterCleanup.res.exitCode, 1);
  assert.equal(newAfterCleanup.res.ok, false);
  const newAfterRow = newAfterCleanup.res.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields');
  assert.equal(newAfterRow.verdict, 'FAIL');
  assert.ok(newAfterRow.reasons.includes('cleanup-n7-permit'));
  assert.equal(newAfterRow.n7WritePermitDelta.newAfterCleanup, 1);
  const cleanupFail = newAfterCleanup.res.results.find((item) => item.id === 'cleanup');
  assert.equal(cleanupFail?.verdict, 'FAIL');

  // 4) Tamper/swap attack: 1 historical row removed & 1 new PERMIT added (total count still 5) -> MUST FAIL.
  const swappedBefore = await buildScenarioRunner({
    baselineIds: HISTORICAL_FIVE,
    afterN7Ids: [...HISTORICAL_FIVE.slice(1), 'ad_swapped_new_permit'],
    afterCleanupIds: [...HISTORICAL_FIVE.slice(1), 'ad_swapped_new_permit'],
  }).run();
  assert.equal(swappedBefore.res.exitCode, 1);
  assert.equal(swappedBefore.writeCalled, false);
  assert.ok(swappedBefore.res.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields').reasons.includes('n7-measurement'));

  // 5) Clean DB (0 historical rows) + 1 new PERMIT -> MUST FAIL.
  const zeroBaseNewPermit = await buildScenarioRunner({
    baselineIds: [],
    afterN7Ids: ['ad_new_on_clean_db'],
    afterCleanupIds: ['ad_new_on_clean_db'],
  }).run();
  assert.equal(zeroBaseNewPermit.res.exitCode, 1);
  assert.equal(zeroBaseNewPermit.writeCalled, false);
  assert.ok(zeroBaseNewPermit.res.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields').reasons.includes('n7-measurement'));

  // 6) Baseline snapshot query fails -> fail closed (never silently assumes 0).
  const malformedBase = await buildScenarioRunner({
    baselineIds: [],
    afterN7Ids: [],
    afterCleanupIds: [],
    baselineMalformed: true,
  }).run();
  assert.equal(malformedBase.res.exitCode, 1);
  assert.equal(malformedBase.writeCalled, false);
  assert.ok(malformedBase.res.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields').reasons.includes('n7-measurement'));
});

test('write-gate cleanup uses exact WRITE_GATE_FIXTURE IDs, satisfies FK order with zero residue, and fails closed on mismatch', async () => {
  // 1) windowFixtureConfig and loadWindowConfig provide & pass through exact WRITE_GATE_FIXTURE IDs.
  const cfg = windowFixtureConfig();
  assert.equal(cfg.writeGateLeaseId, 'wave2-b3-write-lease');
  assert.equal(cfg.writeGateManifestId, 'wave2-b3-write-manifest');
  assert.equal(cfg.writeGateAssignmentId, 'wave2-b3-write-assignment');
  assert.equal(cfg.writeGatePolicyResource, 'erp.update_work_order_status.wave2-b3-write');

  const envLoaded = loadWindowConfig([
    `WRITE_GATE_LEASE_ID=${WRITE_GATE_FIXTURE.leaseId}`,
    `WRITE_GATE_MANIFEST_ID=${WRITE_GATE_FIXTURE.manifestId}`,
    `WRITE_GATE_ASSIGNMENT_ID=${WRITE_GATE_FIXTURE.assignmentId}`,
    `WRITE_GATE_POLICY_RESOURCE=${WRITE_GATE_FIXTURE.policyResource}`,
  ].join('\n'));
  assert.equal(envLoaded.config.writeGateLeaseId, WRITE_GATE_FIXTURE.leaseId);
  assert.equal(envLoaded.config.writeGateManifestId, WRITE_GATE_FIXTURE.manifestId);
  assert.equal(envLoaded.config.writeGateAssignmentId, WRITE_GATE_FIXTURE.assignmentId);
  assert.equal(envLoaded.config.writeGatePolicyResource, WRITE_GATE_FIXTURE.policyResource);

  // 2) resolveWriteGateCleanupFixture resolves exact WRITE_GATE_FIXTURE IDs even when optional fields are omitted.
  const resolvedOmitted = resolveWriteGateCleanupFixture(fullHookInput());
  assert.equal(resolvedOmitted.leaseId, 'wave2-b3-write-lease');
  assert.equal(resolvedOmitted.manifestId, 'wave2-b3-write-manifest');
  assert.equal(resolvedOmitted.assignmentId, 'wave2-b3-write-assignment');
  assert.equal(resolvedOmitted.policyResource, 'erp.update_work_order_status.wave2-b3-write');
  assert.deepEqual(fixtureDeleteStatements(resolvedOmitted), fixtureDeleteStatements(WRITE_GATE_FIXTURE));

  const resolvedExplicit = resolveWriteGateCleanupFixture(fullHookInput({
    writeGateLeaseId: WRITE_GATE_FIXTURE.leaseId,
    writeGateManifestId: WRITE_GATE_FIXTURE.manifestId,
    writeGateAssignmentId: WRITE_GATE_FIXTURE.assignmentId,
    writeGatePolicyResource: WRITE_GATE_FIXTURE.policyResource,
  }));
  assert.deepEqual(resolvedExplicit, resolvedOmitted);

  // 3) Negative fail-closed: synthetic/conflicting/placeholder/partial mismatch must be rejected before runner or cleanup.
  for (const [label, override] of [
    ['wrong synthetic leaseId', { writeGateLeaseId: 'lease.wave2-b3-write-session' }],
    ['wrong manifestId', { writeGateManifestId: 'manifest.wave2-b3-write-session' }],
    ['wrong assignmentId', { writeGateAssignmentId: 'assignment.wave2-b3-write-session' }],
    ['wrong policyResource', { writeGatePolicyResource: 'erp.update_work_order_status.wave2-b3-write-session' }],
    ['placeholder leaseId', { writeGateLeaseId: '__WRITE_GATE_LEASE__' }],
    ['empty leaseId', { writeGateLeaseId: '' }],
    ['partial seeded task mismatch', { writeGateTaskId: 'other-write-task' }],
  ]) {
    const badInput = fullHookInput(override);
    assert.throws(() => resolveWriteGateCleanupFixture(badInput), /write-fixture-mismatch/, label);
    assert.ok(missingHookConfig(badInput).length > 0, `missingHookConfig should reject ${label}`);
    let runnerCalled = false;
    const refused = await runItem220Hook(badInput, {
      async execute() { runnerCalled = true; return { status: 0, stdout: '' }; },
    });
    assert.equal(refused.exitCode, 2, label);
    assert.equal(refused.ok, false, label);
    assert.equal(runnerCalled, false, `runner must not execute on ${label}`);
  }

  // 4) Simulated FK-enforcing DB execution of executeTenantCleanup & runItem220Hook with real WRITE_GATE_FIXTURE rows + QMS neighbor rows.
  const db = {
    authorization_decisions: [
      { tenant_id: 'tenant-a', sessionId: WRITE_GATE_FIXTURE.sessionId, taskRunId: WRITE_GATE_FIXTURE.taskId, grantId: WRITE_GATE_FIXTURE.grantId },
      { tenant_id: 'tenant-a', sessionId: QMS_FIXTURE.sessionId, taskRunId: QMS_FIXTURE.taskId, grantId: QMS_FIXTURE.grantId },
    ],
    runtime_audit_event: [{ tenant_id: 'tenant-a', session_id: WRITE_GATE_FIXTURE.sessionId, task_id: WRITE_GATE_FIXTURE.taskId, grant_id: WRITE_GATE_FIXTURE.grantId }],
    erp_audit_event: [{ tenant_id: 'tenant-a', session_id: WRITE_GATE_FIXTURE.sessionId, task_id: WRITE_GATE_FIXTURE.taskId, grant_id: WRITE_GATE_FIXTURE.grantId }],
    audit_event: [{ tenant_id: 'tenant-a', request_id: WRITE_GATE_FIXTURE.callId, resource_id: WRITE_GATE_FIXTURE.taskId }],
    tool_invocations: [
      { id: 'tinv_write_1', tenant_id: 'tenant-a', session_id: WRITE_GATE_FIXTURE.sessionId, task_run_id: WRITE_GATE_FIXTURE.taskId },
      { id: 'tinv_qms_1', tenant_id: 'tenant-a', session_id: QMS_FIXTURE.sessionId, task_run_id: QMS_FIXTURE.taskId },
    ],
    task_run_lease_binding: [
      { task_run_id: WRITE_GATE_FIXTURE.taskId, session_id: WRITE_GATE_FIXTURE.sessionId, tenant_id: 'tenant-a', lease_id: WRITE_GATE_FIXTURE.leaseId },
      { task_run_id: QMS_FIXTURE.taskId, session_id: QMS_FIXTURE.sessionId, tenant_id: 'tenant-a', lease_id: QMS_FIXTURE.leaseId },
    ],
    task_run: [
      { id: WRITE_GATE_FIXTURE.taskId, session_id: WRITE_GATE_FIXTURE.sessionId },
      { id: QMS_FIXTURE.taskId, session_id: QMS_FIXTURE.sessionId },
    ],
    market_lease: [
      { lease_id: WRITE_GATE_FIXTURE.leaseId, session_id: WRITE_GATE_FIXTURE.sessionId, tenant_id: 'tenant-a' },
      { lease_id: QMS_FIXTURE.leaseId, session_id: QMS_FIXTURE.sessionId, tenant_id: 'tenant-a' },
    ],
    market_session_manifest: [
      { session_manifest_id: WRITE_GATE_FIXTURE.manifestId, session_id: WRITE_GATE_FIXTURE.sessionId, tenant_id: 'tenant-a' },
      { session_manifest_id: QMS_FIXTURE.manifestId, session_id: QMS_FIXTURE.sessionId, tenant_id: 'tenant-a' },
    ],
    market_session: [
      { session_id: WRITE_GATE_FIXTURE.sessionId, tenant_id: 'tenant-a', grant_id: WRITE_GATE_FIXTURE.grantId },
      { session_id: QMS_FIXTURE.sessionId, tenant_id: 'tenant-a', grant_id: QMS_FIXTURE.grantId },
    ],
    runtime_assignments: [
      { id: WRITE_GATE_FIXTURE.assignmentId, grant_id: WRITE_GATE_FIXTURE.grantId, tenant_id: 'tenant-a' },
      { id: QMS_FIXTURE.assignmentId, grant_id: QMS_FIXTURE.grantId, tenant_id: 'tenant-a' },
    ],
    authz_log: [{ resource: `market_session:${WRITE_GATE_FIXTURE.sessionId}` }],
    outbox_events: [{ aggregate_type: 'market_session', aggregate_id: WRITE_GATE_FIXTURE.sessionId }],
    market_grant: [
      { grant_id: WRITE_GATE_FIXTURE.grantId, tenant_id: 'tenant-a' },
      { grant_id: QMS_FIXTURE.grantId, tenant_id: 'tenant-a' },
    ],
    policy: [
      { subject: WRITE_GATE_FIXTURE.policySubject, resource: WRITE_GATE_FIXTURE.policyResource, data_scope: WRITE_GATE_FIXTURE.sessionId },
      { subject: QMS_FIXTURE.policySubject, resource: QMS_FIXTURE.policyResource, data_scope: QMS_FIXTURE.sessionId },
    ],
  };

  function applyFkDelete(sql) {
    const matchEq = (key) => {
      const m = new RegExp(`${key}\\s*=\\s*'([^']+)'`).exec(sql);
      return m ? m[1] : null;
    };
    if (sql.startsWith('DELETE FROM authorization_decisions')) {
      const t = matchEq('tenant_id');
      const s = /environment->>'sessionId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      const r = /environment->>'taskRunId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      const g = /environment->>'grantId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      db.authorization_decisions = db.authorization_decisions.filter((x) => !(x.tenant_id === t && x.sessionId === s && x.taskRunId === r && x.grantId === g));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM runtime_audit_event')) {
      const t = matchEq('tenant_id'); const s = matchEq('session_id'); const k = matchEq('task_id'); const g = matchEq('grant_id');
      db.runtime_audit_event = db.runtime_audit_event.filter((x) => !(x.tenant_id === t && x.session_id === s && x.task_id === k && x.grant_id === g));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM erp_audit_event')) {
      const t = matchEq('tenant_id'); const s = matchEq('session_id'); const k = matchEq('task_id'); const g = matchEq('grant_id');
      db.erp_audit_event = db.erp_audit_event.filter((x) => !(x.tenant_id === t && x.session_id === s && x.task_id === k && x.grant_id === g));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM audit_event')) {
      const t = matchEq('tenant_id'); const r = matchEq('request_id'); const res = matchEq('resource_id');
      db.audit_event = db.audit_event.filter((x) => !(x.tenant_id === t && x.request_id === r && x.resource_id === res));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM tool_invocations')) {
      const t = matchEq('tenant_id'); const s = matchEq('session_id'); const r = matchEq('task_run_id');
      db.tool_invocations = db.tool_invocations.filter((x) => !(x.tenant_id === t && x.session_id === s && x.task_run_id === r));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM task_run_lease_binding')) {
      const r = matchEq('task_run_id'); const s = matchEq('session_id'); const t = matchEq('tenant_id'); const l = matchEq('lease_id');
      db.task_run_lease_binding = db.task_run_lease_binding.filter((x) => !(x.task_run_id === r && x.session_id === s && x.tenant_id === t && x.lease_id === l));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM task_run ')) {
      const id = matchEq('id'); const s = matchEq('session_id');
      if (db.tool_invocations.some((ti) => ti.task_run_id === id)) {
        return { status: 1, stderr: 'ERROR: update or delete on table "task_run" violates foreign key constraint "tool_invocations_task_run_id_fkey"' };
      }
      if (db.task_run_lease_binding.some((b) => b.task_run_id === id)) {
        return { status: 1, stderr: 'ERROR: update or delete on table "task_run" violates foreign key constraint "task_run_lease_binding_task_run_id_fkey"' };
      }
      db.task_run = db.task_run.filter((x) => !(x.id === id && x.session_id === s));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM market_lease')) {
      const l = matchEq('lease_id'); const s = matchEq('session_id'); const t = matchEq('tenant_id');
      if (db.task_run_lease_binding.some((b) => b.lease_id === l)) {
        return { status: 1, stderr: 'ERROR: violates foreign key constraint "task_run_lease_binding_lease_id_fkey"' };
      }
      db.market_lease = db.market_lease.filter((x) => !(x.lease_id === l && x.session_id === s && x.tenant_id === t));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM market_session_manifest')) {
      const m = matchEq('session_manifest_id'); const s = matchEq('session_id'); const t = matchEq('tenant_id');
      db.market_session_manifest = db.market_session_manifest.filter((x) => !(x.session_manifest_id === m && x.session_id === s && x.tenant_id === t));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM market_session ')) {
      const s = matchEq('session_id'); const t = matchEq('tenant_id'); const g = matchEq('grant_id');
      if (db.task_run.some((x) => x.session_id === s) || db.market_lease.some((x) => x.session_id === s) || db.market_session_manifest.some((x) => x.session_id === s)) {
        return { status: 1, stderr: 'ERROR: violates foreign key constraint on market_session' };
      }
      db.market_session = db.market_session.filter((x) => !(x.session_id === s && x.tenant_id === t && x.grant_id === g));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM runtime_assignments')) {
      const id = matchEq('id'); const g = matchEq('grant_id'); const t = matchEq('tenant_id');
      db.runtime_assignments = db.runtime_assignments.filter((x) => !(x.id === id && x.grant_id === g && x.tenant_id === t));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM authz_log')) {
      const r = matchEq('resource');
      db.authz_log = db.authz_log.filter((x) => x.resource !== r);
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM outbox_events')) {
      const a = matchEq('aggregate_id');
      db.outbox_events = db.outbox_events.filter((x) => x.aggregate_id !== a);
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM market_grant')) {
      const g = matchEq('grant_id'); const t = matchEq('tenant_id');
      if (db.market_session.some((x) => x.grant_id === g) || db.runtime_assignments.some((x) => x.grant_id === g)) {
        return { status: 1, stderr: 'ERROR: violates foreign key constraint on market_grant' };
      }
      db.market_grant = db.market_grant.filter((x) => !(x.grant_id === g && x.tenant_id === t));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM policy')) {
      const subj = matchEq('subject'); const res = matchEq('resource'); const scope = matchEq('data_scope');
      db.policy = db.policy.filter((x) => !(x.subject === subj && x.resource === res && x.data_scope === scope));
      return { status: 0, stdout: 'DELETE\n' };
    }
    return { status: 1, stderr: `unexpected SQL: ${sql}` };
  }

  const executedDeleteSqls = [];
  const cleanupResult = await executeTenantCleanup({
    dbPassword: 'lab-only-password',
    fixture: resolvedOmitted,
    n7TenantId: 'tenant-a',
    n7SessionId: 'sess-n7',
    n7TaskId: 'task-n7',
    n7GrantId: 'grant-n7',
    foreignIds: [QMS_FIXTURE.sessionId],
    execute(cmd) {
      const sql = String(cmd.args.at(-1) ?? '');
      executedDeleteSqls.push(sql);
      return applyFkDelete(sql);
    },
  });
  assert.equal(cleanupResult.touchedN7, false);
  assert.equal(executedDeleteSqls.length, 15);
  const idxToolInv = executedDeleteSqls.findIndex((s) => s.startsWith('DELETE FROM tool_invocations'));
  const idxBinding = executedDeleteSqls.findIndex((s) => s.startsWith('DELETE FROM task_run_lease_binding'));
  const idxTaskRun = executedDeleteSqls.findIndex((s) => s.startsWith('DELETE FROM task_run '));
  assert.ok(idxToolInv >= 0 && idxTaskRun > idxToolInv);
  assert.ok(idxBinding >= 0 && idxTaskRun > idxBinding);
  assert.ok(executedDeleteSqls[idxToolInv].includes(`tenant_id = 'tenant-a' AND session_id = '${WRITE_GATE_FIXTURE.sessionId}' AND task_run_id = '${WRITE_GATE_FIXTURE.taskId}'`));
  assert.ok(executedDeleteSqls[idxBinding].includes("lease_id = 'wave2-b3-write-lease'"));
  assert.ok(executedDeleteSqls.some((s) => s.startsWith('DELETE FROM market_lease') && s.includes("lease_id = 'wave2-b3-write-lease'")));
  assert.ok(executedDeleteSqls.some((s) => s.startsWith('DELETE FROM market_session_manifest') && s.includes("session_manifest_id = 'wave2-b3-write-manifest'")));
  assert.ok(executedDeleteSqls.some((s) => s.startsWith('DELETE FROM runtime_assignments') && s.includes("id = 'wave2-b3-write-assignment'")));
  assert.ok(executedDeleteSqls.some((s) => s.startsWith('DELETE FROM policy') && s.includes("resource = 'erp.update_work_order_status.wave2-b3-write'")));
  assert.equal(executedDeleteSqls.some((s) => s.includes('lease.wave2-b3-write-session') || s.includes('manifest.wave2-b3-write-session') || s.includes('assignment.wave2-b3-write-session')), false);

  // Zero write-gate residue across all 14 tables, and neighbor QMS rows stay completely intact.
  assert.equal(db.tool_invocations.filter((x) => x.task_run_id === WRITE_GATE_FIXTURE.taskId).length, 0);
  assert.equal(db.task_run_lease_binding.filter((x) => x.task_run_id === WRITE_GATE_FIXTURE.taskId).length, 0);
  assert.equal(db.task_run.filter((x) => x.id === WRITE_GATE_FIXTURE.taskId).length, 0);
  assert.equal(db.market_lease.filter((x) => x.lease_id === WRITE_GATE_FIXTURE.leaseId).length, 0);
  assert.equal(db.market_session_manifest.filter((x) => x.session_manifest_id === WRITE_GATE_FIXTURE.manifestId).length, 0);
  assert.equal(db.market_session.filter((x) => x.session_id === WRITE_GATE_FIXTURE.sessionId).length, 0);
  assert.equal(db.runtime_assignments.filter((x) => x.id === WRITE_GATE_FIXTURE.assignmentId).length, 0);
  assert.equal(db.market_grant.filter((x) => x.grant_id === WRITE_GATE_FIXTURE.grantId).length, 0);
  assert.equal(db.policy.filter((x) => x.data_scope === WRITE_GATE_FIXTURE.sessionId).length, 0);
  assert.equal(db.authorization_decisions.filter((x) => x.sessionId === WRITE_GATE_FIXTURE.sessionId).length, 0);
  assert.equal(db.runtime_audit_event.length, 0);
  assert.equal(db.erp_audit_event.length, 0);
  assert.equal(db.audit_event.length, 0);
  assert.equal(db.authz_log.length, 0);
  assert.equal(db.outbox_events.length, 0);

  // Neighbor QMS rows preserved.
  assert.equal(db.tool_invocations.length, 1);
  assert.equal(db.task_run_lease_binding.length, 1);
  assert.equal(db.task_run.length, 1);
  assert.equal(db.market_lease.length, 1);
  assert.equal(db.market_session_manifest.length, 1);
  assert.equal(db.market_session.length, 1);
  assert.equal(db.runtime_assignments.length, 1);
  assert.equal(db.market_grant.length, 1);
  assert.equal(db.policy.length, 1);
  assert.equal(db.authorization_decisions.length, 1);
});

test('D1 captureToolDecision parses real psql JSON environment and rejects unrelated/forged/incomplete DENY', async () => {
  const readPem = (file) => (String(file).endsWith('.key') ? MOCK_KEY_PEM : MOCK_CERT_PEM);
  const okStat = (file) => ({ isFile: () => true, mode: String(file).endsWith('.key') ? 0o100600 : 0o100644, uid: 0 });
  const baseCtx = {
    db: WAVE2_LAB_DB,
    tenantId: D1_N8_FIXTURE.tenantId,
    sessionId: D1_N8_FIXTURE.sessionId,
    taskRunId: D1_N8_FIXTURE.taskId,
    grantId: D1_N8_FIXTURE.grantId,
    delegatedBy: D1_N8_FIXTURE.delegatedBy,
    callId: D1_N8_FIXTURE.callId,
    permitCallId: D1_N8_FIXTURE.callId,
    sessionResourceId: LAB_RESOURCE_ID,
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
  };
  const validEnv = {
    source: 'tool-gate',
    policyId: 'pol.grant.revoked.stop',
    reasonCode: 'GRANT_REVOKED',
    sessionId: D1_N8_FIXTURE.sessionId,
    taskRunId: D1_N8_FIXTURE.taskId,
    grantId: D1_N8_FIXTURE.grantId,
    revocationEpoch: 1,
    noteWithPipe: 'a|b|c',
    runtimeActor: D1_N8_FIXTURE.expectedActor,
  };

  // 1) Real psql JSON aggregation via createD1CliAdapters parses environment object even with '|' inside JSON.
  let toolCalled = false;
  const cliAdapters = createD1CliAdapters({
    dbPassword: 'lab-only-password',
    auth: { ritToken: makeFakeRit(2) },
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
    readFile: readPem,
    statFile: okStat,
    execute(cmd) {
      const sql = String(cmd.args.at(-1) ?? '');
      assert.ok(sql.includes('json_agg(json_build_object('));
      if (!toolCalled) return { status: 0, stdout: '[]\n' };
      const row = [{
        id: 'ad_tool_0123456789abcdef0123456789abcdef',
        action: 'qms.tool.invoke',
        decision: 'DENY',
        reason: 'GRANT_REVOKED',
        request_id: '550e8400-e29b-41d4-a716-446655440000',
        environment: validEnv,
      }];
      return { status: 0, stdout: `${JSON.stringify(row)}\n` };
    },
    async requestHttps() {
      toolCalled = true;
      return { status: 200, body: '{"jsonrpc":"2.0","result":{"isError":true,"structuredContent":{"reasonCode":"GRANT_REVOKED","policyId":"pol.grant.revoked.stop"}}}' };
    },
  });
  const captured = await captureToolDecision(baseCtx, cliAdapters, {
    effect: 'DENY',
    policyId: 'pol.grant.revoked.stop',
    reasonCode: 'GRANT_REVOKED',
  });
  assert.equal(captured.id, 'ad_tool_0123456789abcdef0123456789abcdef');
  assert.equal(captured.policyId, 'pol.grant.revoked.stop');
  assert.equal(captured.reasonCode, 'GRANT_REVOKED');
  assert.equal(captured.requestId, '550e8400-e29b-41d4-a716-446655440000');
  assert.equal(captured.before, 0);
  assert.equal(captured.after, 1);

  // Also handles stringified environment JSON safely via parseD1PsqlJsonRows.
  const parsedStr = parseD1PsqlJsonRows(JSON.stringify([{
    id: 'ad_tool_str',
    action: 'qms.tool.invoke',
    decision: 'DENY',
    reason: 'GRANT_REVOKED',
    request_id: 'srv-uuid-1',
    environment: JSON.stringify(validEnv),
  }]), ['id', 'action', 'decision', 'reason', 'request_id', 'environment']);
  assert.equal(parsedStr.rows[0].environment.policyId, 'pol.grant.revoked.stop');

  // 2) Negative cases: unrelated DENY, missing/wrong fields, callId as request_id, proxy, forged, pre-existing.
  const negativeRows = [
    ['NO_MATCHING_POLICY unrelated deny', { id: 'ad_1', action: 'qms.tool.invoke', decision: 'DENY', reason: 'NO_MATCHING_POLICY', request_id: 'srv-1', environment: { ...validEnv, policyId: null, reasonCode: 'NO_MATCHING_POLICY' } }],
    ['GRANT_NOT_FOUND unrelated deny', { id: 'ad_2', action: 'qms.tool.invoke', decision: 'DENY', reason: 'GRANT_NOT_FOUND', request_id: 'srv-2', environment: { ...validEnv, policyId: 'pol.grant.not_found', reasonCode: 'GRANT_NOT_FOUND' } }],
    ['SESSION_REQUIRED unrelated deny', { id: 'ad_3', action: 'qms.tool.invoke', decision: 'DENY', reason: 'SESSION_REQUIRED', request_id: 'srv-3', environment: { ...validEnv, policyId: null, reasonCode: 'SESSION_REQUIRED' } }],
    ['wrong reasonCode with forged policyId', { id: 'ad_4', action: 'qms.tool.invoke', decision: 'DENY', reason: 'NO_MATCHING_POLICY', request_id: 'srv-4', environment: { ...validEnv, reasonCode: 'NO_MATCHING_POLICY' } }],
    ['missing runtimeActor', { id: 'ad_5', action: 'qms.tool.invoke', decision: 'DENY', reason: 'GRANT_REVOKED', request_id: 'srv-5', environment: { ...validEnv, runtimeActor: null } }],
    ['wrong runtimeActor delegatedBy', { id: 'ad_6', action: 'qms.tool.invoke', decision: 'DENY', reason: 'GRANT_REVOKED', request_id: 'srv-6', environment: { ...validEnv, runtimeActor: { ...D1_N8_FIXTURE.expectedActor, delegatedBy: 'other-user' } } }],
    ['wrong environment.sessionId', { id: 'ad_7', action: 'qms.tool.invoke', decision: 'DENY', reason: 'GRANT_REVOKED', request_id: 'srv-7', environment: { ...validEnv, sessionId: 'other-session' } }],
    ['request_id equals callId', { id: 'ad_8', action: 'qms.tool.invoke', decision: 'DENY', reason: 'GRANT_REVOKED', request_id: D1_N8_FIXTURE.callId, environment: validEnv }],
    ['unparseable environment string', { id: 'ad_9', action: 'qms.tool.invoke', decision: 'DENY', reason: 'GRANT_REVOKED', request_id: 'srv-9', environment: '{broken-json' }],
    ['forged sql-insert decision', { id: 'ad_10', action: 'qms.tool.invoke', decision: 'DENY', reason: 'GRANT_REVOKED', request_id: 'srv-10', source: 'sql-insert', environment: validEnv }],
  ];
  for (const [label, badRow] of negativeRows) {
    await assert.rejects(() => captureToolDecision(baseCtx, {
      async query(spec) {
        if (spec.name === 'decision-before') return { rows: [] };
        return { rows: [badRow] };
      },
      async http() { return { status: 200, body: { jsonrpc: '2.0' }, responseSource: 'governance' }; },
    }, { effect: 'DENY', policyId: 'pol.grant.revoked.stop', reasonCode: 'GRANT_REVOKED' }), /permit-capture/, label);
  }

  // Proxy response or HTTP 401 rejected fail-closed.
  await assert.rejects(() => captureToolDecision(baseCtx, {
    async query() { return { rows: [] }; },
    async http() { return { status: 200, body: {}, responseSource: 'fault-proxy' }; },
  }, { effect: 'DENY', policyId: 'pol.grant.revoked.stop', reasonCode: 'GRANT_REVOKED' }), /permit-capture/);
  await assert.rejects(() => captureToolDecision(baseCtx, {
    async query() { return { rows: [] }; },
    async http() { return { status: 401, body: { error: { code: -32001, message: 'runtime identity processing is unavailable' } }, responseSource: 'governance' }; },
  }, { effect: 'DENY', policyId: 'pol.grant.revoked.stop', reasonCode: 'GRANT_REVOKED' }), /permit-capture/);

  // Pre-existing decision -> old-decision (never bypassed).
  await assert.rejects(() => captureToolDecision(baseCtx, {
    async query(spec) {
      if (spec.name === 'decision-before') return { rows: [{ id: 'ad_old', action: 'qms.tool.invoke', decision: 'DENY', reason: 'GRANT_REVOKED', request_id: 'srv-old', environment: validEnv }] };
      return { rows: [] };
    },
    async http() { throw new Error('must-not-call-http'); },
  }, { effect: 'DENY', policyId: 'pol.grant.revoked.stop', reasonCode: 'GRANT_REVOKED' }), /old-decision/);

  // Scoped decision cleanup refuses any non-D1_N8/D1_N9 session (protects N7/QMS/WRITE_GATE/N502/N6).
  for (const forbidden of [QMS_FIXTURE, WRITE_GATE_FIXTURE, D1_N502_FIXTURE, D1_N6_FIXTURE]) {
    assert.throws(
      () => deleteCapturedDecisionSql({ tenantId: forbidden.tenantId, sessionId: forbidden.sessionId, taskRunId: forbidden.taskId, grantId: forbidden.grantId }, 'ad_1', 'qms.tool.invoke', 'PERMIT'),
      /cleanup-scope/,
      forbidden.sessionId,
    );
  }
  assert.throws(() => stopConsumeDeferAdd(QMS_FIXTURE.sessionId), /sql/);
});

test('full stateful runD1Cases runs all 3 N8-503, N8-502 (with pre-existing TERMINATION_REQUESTED), and both N9 sub-cases cleanly with before0/after1', async () => {
  // Stateful simulated DB preserving rows across all 9 D1 cases.
  const decisions = [
    // Historical N7/runner decision that MUST NEVER be touched by D1 cleanup.
    { id: 'ad_hist_n7_keep', tenant_id: 'tenant-a', action: 'qms.tool.invoke', decision: 'PERMIT', reason: 'EXPLICIT_ALLOW', request_id: 'hist-uuid', environment: { sessionId: 'lab182.fixture.p2.ses', taskRunId: 'lab182.fixture.p2.run', grantId: 'lab182.fixture.p2.grant' } },
  ];
  const taskRuns = new Map([
    ['lab182.fixture.n4.run', { id: 'lab182.fixture.n4.run', session_id: 'lab182.fixture.n4.ses', status: 'TERMINATION_REQUESTED' }],
    [D1_N8_FIXTURE.taskId, { id: D1_N8_FIXTURE.taskId, session_id: D1_N8_FIXTURE.sessionId, status: 'RUNNING' }],
    [D1_N502_CONTROL_FIXTURE.taskId, { id: D1_N502_CONTROL_FIXTURE.taskId, session_id: D1_N502_CONTROL_FIXTURE.sessionId, status: 'RUNNING' }],
    [D1_N502_FIXTURE.taskId, { id: D1_N502_FIXTURE.taskId, session_id: D1_N502_FIXTURE.sessionId, status: 'RUNNING' }],
    [D1_N9_FIXTURE.taskId, { id: D1_N9_FIXTURE.taskId, session_id: D1_N9_FIXTURE.sessionId, status: 'RUNNING' }],
  ]);
  const sessions = new Map([
    [D1_N8_FIXTURE.sessionId, { status: 'READY' }],
    [D1_N502_CONTROL_FIXTURE.sessionId, { status: 'READY' }],
    [D1_N502_FIXTURE.sessionId, { status: 'READY' }],
    [D1_N9_FIXTURE.sessionId, { status: 'READY' }],
  ]);
  const leases = new Map([
    [D1_N8_FIXTURE.sessionId, { status: 'ACTIVE', expires_at: '2026-12-28T10:00:00Z', lease_generation: 1 }],
    [D1_N502_CONTROL_FIXTURE.sessionId, { status: 'ACTIVE', expires_at: '2026-12-28T10:00:00Z', lease_generation: 1 }],
    [D1_N502_FIXTURE.sessionId, { status: 'ACTIVE', expires_at: '2026-12-28T10:00:00Z', lease_generation: 1 }],
    [D1_N9_FIXTURE.sessionId, { status: 'ACTIVE', expires_at: '2026-12-28T10:00:00Z', lease_generation: 1 }],
  ]);
  const grants = new Map([
    [D1_N8_FIXTURE.grantId, { status: 'ACTIVE' }],
    [D1_N502_CONTROL_FIXTURE.grantId, { status: 'ACTIVE' }],
    [D1_N502_FIXTURE.grantId, { status: 'ACTIVE' }],
    [D1_N9_FIXTURE.grantId, { status: 'ACTIVE' }],
  ]);
  const authzLog = [];
  const outbox = [];
  let deferStopSession = null;
  let blockN502TaskConstraint = false;
  const renamedTables = new Set();
  let seq = 0;

  assert.equal(n502ConstraintAdd(), `ALTER TABLE task_run ADD CONSTRAINT wave2_n8502_block_termination CHECK (id <> '${D1_N502_FIXTURE.taskId}' OR status <> 'TERMINATION_REQUESTED')`);

  const fixtureBySession = new Map([
    [D1_N8_FIXTURE.sessionId, D1_N8_FIXTURE],
    [D1_N502_CONTROL_FIXTURE.sessionId, D1_N502_CONTROL_FIXTURE],
    [D1_N502_FIXTURE.sessionId, D1_N502_FIXTURE],
    [D1_N9_FIXTURE.sessionId, D1_N9_FIXTURE],
  ]);

  const adapters = {
    async query(spec) {
      const sql = spec.sql;
      if (spec.name === 'stop-defer-snapshot-before' || spec.name === 'stop-defer-snapshot-after') {
        const constraints = deferStopSession ? 'market_session_pkey,wave2_defer_stop_consume' : 'market_session_pkey';
        return { rows: [{ table_name: 'market_session', owner: 'mfg', columns: '24', rowcount: String(sessions.size), constraints }] };
      }
      if (spec.name === 'stop-defer-add') {
        // Must NEVER touch market_lease!
        assert.equal(renamedTables.has('market_lease'), false);
        const m = /session_id <> '([^']+)'/.exec(sql);
        assert.ok(m, sql);
        assert.notEqual(sessions.get(m[1])?.status, 'TERMINATED');
        deferStopSession = m[1];
        return { rows: [], executed: true };
      }
      if (spec.name === 'stop-defer-drop') {
        assert.equal(sql, stopConsumeDeferDrop());
        deferStopSession = null;
        return { rows: [], executed: true };
      }
      if (spec.name === 'n502-constraint-add') {
        // Verify scoped constraint does NOT reject pre-existing TERMINATION_REQUESTED rows (N4 and n502c).
        assert.equal(taskRuns.get('lab182.fixture.n4.run').status, 'TERMINATION_REQUESTED');
        assert.equal(taskRuns.get(D1_N502_CONTROL_FIXTURE.taskId).status, 'TERMINATION_REQUESTED');
        assert.equal(taskRuns.get(D1_N502_FIXTURE.taskId).status, 'RUNNING');
        blockN502TaskConstraint = true;
        return { rows: [], executed: true };
      }
      if (spec.name === 'n502-constraint-drop') {
        blockN502TaskConstraint = false;
        return { rows: [], executed: true };
      }
      if (spec.name === 'n502-catalog-before' || spec.name === 'n502-catalog-fault' || spec.name === 'n502-catalog-after') {
        const taskConstraints = blockN502TaskConstraint ? 'task_run_pkey,wave2_n8502_block_termination' : 'task_run_pkey';
        const sessionConstraints = deferStopSession ? 'market_session_pkey,wave2_defer_stop_consume' : 'market_session_pkey';
        return {
          rows: [
            { table_name: 'market_session', owner: 'mfg', columns: '24', constraints: sessionConstraints, indexes: 'market_session_pkey', acl: 'eaagp_app:SELECT' },
            { table_name: 'task_run', owner: 'mfg', columns: '20', constraints: taskConstraints, indexes: 'task_run_pkey', acl: 'eaagp_app:SELECT' },
          ],
        };
      }
      if (spec.name === 'n502-neighbors-before' || spec.name === 'n502-neighbors-after') {
        const digest = JSON.stringify([taskRuns.get(D1_N8_FIXTURE.taskId).status, taskRuns.get(D1_N9_FIXTURE.taskId).status, taskRuns.get(D1_N502_CONTROL_FIXTURE.taskId).status]);
        return { rows: [{ rel: 'task_run', n: '6', digest }] };
      }
      if (spec.name === 'n8-grant-prepare' || spec.name === 'n502c-grant-prepare' || spec.name === 'n502-grant-prepare') {
        const gid = /grant_id = '([^']+)'/.exec(sql)?.[1];
        if (gid && grants.has(gid)) grants.get(gid).status = 'REVOKED';
        return { rows: [], executed: true };
      }
      if (spec.name === 'decision-before' || spec.name === 'decision-after') {
        const action = /action = '([^']+)'/.exec(sql)?.[1];
        const decision = /decision = '([^']+)'/.exec(sql)?.[1];
        const sessionId = /environment->>'sessionId' = '([^']+)'/.exec(sql)?.[1];
        const taskRunId = /environment->>'taskRunId' = '([^']+)'/.exec(sql)?.[1];
        const grantId = /environment->>'grantId' = '([^']+)'/.exec(sql)?.[1];
        const matched = decisions.filter((d) => d.action === action && d.decision === decision && d.environment.sessionId === sessionId && d.environment.taskRunId === taskRunId && d.environment.grantId === grantId);
        return { rows: matched };
      }
      if (spec.name === 'n8-decision-cleanup' || spec.name === 'n9-decision-cleanup') {
        const id = /id = '([^']+)'/.exec(sql)?.[1];
        const sessionId = /environment->>'sessionId' = '([^']+)'/.exec(sql)?.[1];
        const idx = decisions.findIndex((d) => d.id === id && d.environment.sessionId === sessionId);
        assert.ok(idx >= 0, `expected captured decision ${id} for ${sessionId}`);
        decisions.splice(idx, 1);
        return { rows: [], executed: true };
      }
      if (spec.name === 'n8-snapshot-before' || spec.name === 'n8-snapshot-after') {
        const table = /relname = '([^']+)'/.exec(sql)?.[1];
        return { rows: [{ table_name: table, owner: 'mfg', columns: '12', rowcount: String(decisions.length), constraints: `${table}_pkey`, indexes: `${table}_pkey`, acl: 'eaagp_app:SELECT' }] };
      }
      if (spec.name === 'n8-rename-away') {
        const t = /ALTER TABLE ([a-z_]+) RENAME TO/.exec(sql)?.[1];
        renamedTables.add(t);
        return { rows: [], executed: true };
      }
      if (spec.name === 'n8-rename-back') {
        const t = /RENAME TO ([a-z_]+)$/.exec(sql)?.[1];
        renamedTables.delete(t);
        return { rows: [], executed: true };
      }
      if (spec.name === 'task-run-before' || spec.name === 'task-run-after' || spec.name === 'n502c-task' || spec.name === 'n502-task-before' || spec.name === 'n502-task-after' || spec.name === 'n502-task-retry' || spec.name === 'n9-status') {
        const id = /id = '([^']+)'/.exec(sql)?.[1];
        return { rows: [{ status: taskRuns.get(id)?.status ?? 'RUNNING' }] };
      }
      if (spec.name === 'n502c-session' || spec.name === 'n502-session' || spec.name === 'n502-session-retry') {
        const s = /session_id = '([^']+)'/.exec(sql)?.[1];
        return { rows: [{ status: sessions.get(s)?.status }] };
      }
      if (spec.name === 'n502c-lease' || spec.name === 'n502-lease' || spec.name === 'n502-lease-retry') {
        const s = /session_id = '([^']+)'/.exec(sql)?.[1];
        return { rows: [{ status: leases.get(s)?.status }] };
      }
      if (spec.name === 'n502-grant') {
        const g = /grant_id = '([^']+)'/.exec(sql)?.[1];
        return { rows: [{ status: grants.get(g)?.status }] };
      }
      if (spec.name === 'n502-decision') {
        const id = /id = '([^']+)'/.exec(sql)?.[1];
        return { rows: decisions.filter((d) => d.id === id).map((d) => ({ id: d.id })) };
      }
      if (spec.name === 'n502-audit-before' || spec.name === 'n502-audit-after' || spec.name === 'n502-audit-retry') {
        const res = /resource = '([^']+)'/.exec(sql)?.[1];
        const count = authzLog.filter((a) => a.resource === res && a.event === 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED').length;
        return { rows: [{ n: String(count), event: count ? 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED' : '' }] };
      }
      if (spec.name === 'n502-outbox-before' || spec.name === 'n502-outbox-after' || spec.name === 'n502-outbox-retry') {
        const agg = /aggregate_id = '([^']+)'/.exec(sql)?.[1];
        const count = outbox.filter((o) => o.aggregate_id === agg && o.event_type === 'market.session.terminated.v1').length;
        return { rows: [{ n: String(count), event_type: count ? 'market.session.terminated.v1' : '' }] };
      }
      if (spec.name === 'n9-auth') {
        const id = /id = '([^']+)'/.exec(sql)?.[1];
        return { rows: decisions.filter((d) => d.id === id).map((d) => ({ id: d.id, decision: d.decision })) };
      }
      if (spec.name === 'n9-save' || spec.name === 'n9-restore-verify') {
        const l = leases.get(D1_N9_FIXTURE.sessionId);
        return { rows: [spec.columns.includes('lease_generation') ? { lease_generation: l.lease_generation } : { expires_at: l.expires_at }] };
      }
      if (spec.name === 'n9-inject') {
        const l = leases.get(D1_N9_FIXTURE.sessionId);
        if (sql.includes('expires_at')) l.expires_at = '2020-01-01T00:00:00Z';
        if (sql.includes('lease_generation = lease_generation + 1')) l.lease_generation += 1;
        return { rows: [], executed: true };
      }
      if (spec.name === 'n9-restore') {
        const l = leases.get(D1_N9_FIXTURE.sessionId);
        const ts = /expires_at = '([^']+)'/.exec(sql)?.[1];
        const gen = /lease_generation = (\d+)/.exec(sql)?.[1];
        if (ts) l.expires_at = ts;
        if (gen) l.lease_generation = Number(gen);
        return { rows: [], executed: true };
      }
      if (spec.name === 'n9-binding-before' || spec.name === 'n9-binding-after') {
        return { rows: [{ status: 'ACTIVE', lease_generation: '1' }] };
      }
      if (spec.name === 'n9-audit-before' || spec.name === 'n9-audit-after') {
        return { rows: [{ n: '0' }] };
      }
      throw new Error(`unhandled query ${spec.name}: ${sql}`);
    },
    async http(request) {
      if (request.url.endsWith('/api/v1/integrations/qms/mcp')) {
        // Real governance fails 401 if market_lease is missing during RIT auth.
        assert.equal(renamedTables.has('market_lease'), false, 'market_lease must remain intact during QMS capture');
        const args = request.body.params.arguments;
        const fix = fixtureBySession.get(args.sessionId);
        assert.ok(fix);
        const revoked = grants.get(args.grantId)?.status === 'REVOKED';
        seq += 1;
        const id = `ad_tool_${String(seq).padStart(32, '0')}`;
        const row = {
          id,
          tenant_id: args.tenantId,
          action: 'qms.tool.invoke',
          decision: revoked ? 'DENY' : 'PERMIT',
          reason: revoked ? 'GRANT_REVOKED' : 'EXPLICIT_ALLOW',
          request_id: `server-uuid-${seq}`,
          environment: {
            policyId: revoked ? 'pol.grant.revoked.stop' : null,
            reasonCode: revoked ? 'GRANT_REVOKED' : 'EXPLICIT_ALLOW',
            sessionId: args.sessionId,
            taskRunId: args.taskId,
            grantId: args.grantId,
            runtimeActor: fix.expectedActor,
          },
        };
        decisions.push(row);
        // Simulate QMS stop-hook rolling back when session-scoped defer constraint is armed.
        if (revoked && deferStopSession !== args.sessionId) {
          sessions.get(args.sessionId).status = 'TERMINATED';
          leases.get(args.sessionId).status = 'REVOKED';
          taskRuns.get(args.taskId).status = 'TERMINATION_REQUESTED';
        }
        return { status: 200, body: { jsonrpc: '2.0', result: { isError: revoked } }, requestUrl: request.url, responseSource: 'governance' };
      }
      if (request.url.includes('/api/v1/task-runs/') && request.url.endsWith('/authorization-decision')) {
        // Real task-run-revocation.ts skips readAuthoritativeGrant if task_run is not in-flight!
        const tid = /\/task-runs\/([^/]+)\/authorization-decision$/.exec(request.url)?.[1];
        assert.equal(taskRuns.get(tid)?.status, 'RUNNING', 'N8-503-run-grant-store requires task_run to still be RUNNING');
        if (renamedTables.has('market_grant')) {
          return { status: 503, body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } }, requestUrl: request.url, responseSource: 'governance' };
        }
        return { status: 200, body: { ok: true }, requestUrl: request.url, responseSource: 'governance' };
      }
      if (request.url.includes('/api/v1/market/sessions/') && request.url.endsWith('/authorization-decision')) {
        const sid = /\/sessions\/([^/]+)\/authorization-decision$/.exec(request.url)?.[1];
        if (renamedTables.has('authorization_decisions')) {
          return { status: 503, body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'DECISION_STORE_UNAVAILABLE' } }, requestUrl: request.url, responseSource: 'governance' };
        }
        if (renamedTables.has('market_grant')) {
          return { status: 503, body: { code: 'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } }, requestUrl: request.url, responseSource: 'governance' };
        }
        const fix = fixtureBySession.get(sid);
        const sess = sessions.get(sid);
        const lease = leases.get(sid);
        const task = taskRuns.get(fix.taskId);
        const sessChanged = sess.status !== 'TERMINATED';
        const leaseChanged = lease.status !== 'REVOKED';
        sess.status = 'TERMINATED';
        lease.status = 'REVOKED';
        if (sessChanged) outbox.push({ aggregate_id: sid, event_type: 'market.session.terminated.v1' });
        if (blockN502TaskConstraint && fix.taskId === D1_N502_FIXTURE.taskId) {
          authzLog.push({ resource: `market_session:${sid}`, event: 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED' });
          return {
            status: 502,
            body: {
              code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
              details: {
                decisionId: request.body.decisionId,
                sessionId: sid,
                retryable: true,
                sessionTerminated: true,
                leaseRevoked: true,
                runSubmission: { transport: 'in_process_helper', submitted: [], failed: [{ code: '23514', message: 'new row violates check constraint "wave2_n8502_block_termination"' }] },
              },
            },
            requestUrl: request.url,
            responseSource: 'governance',
          };
        }
        task.status = 'TERMINATION_REQUESTED';
        return {
          status: 200,
          body: {
            ok: true,
            session: { afterStatus: 'TERMINATED', changed: sessChanged },
            leases: [{ afterStatus: 'REVOKED', changed: leaseChanged }],
            runSubmission: { ok: true, transport: 'in_process_helper', submitted: [{ toStatus: 'TERMINATION_REQUESTED', changed: true }], failed: [] },
          },
          requestUrl: request.url,
          responseSource: 'governance',
        };
      }
      if (request.url.endsWith('/complete')) {
        const l = leases.get(D1_N9_FIXTURE.sessionId);
        if (l.expires_at === '2020-01-01T00:00:00Z') {
          return { status: 409, body: { code: 'LEASE_EXPIRED' }, requestUrl: request.url, responseSource: 'governance' };
        }
        if (Number.isInteger(request.body?.leaseGeneration) && request.body.leaseGeneration !== l.lease_generation) {
          return { status: 409, body: { code: 'LEASE_GENERATION_STALE' }, requestUrl: request.url, responseSource: 'governance' };
        }
        return { status: 200, body: { status: 'COMPLETED' }, requestUrl: request.url, responseSource: 'governance' };
      }
      throw new Error(`unexpected HTTP ${request.url}`);
    },
  };

  const out = await runD1Cases({
    understand: true,
    confirm: WAVE2_CONFIRM_VALUE,
    authorization,
    labMarker: WAVE2_LAB_MARKER,
    onIsolatedLab: true,
    evidenceDir: 'evidence-20261228-wave2-item220-d1-window',
    db: WAVE2_LAB_DB,
    sessionResourceId: LAB_RESOURCE_ID,
    caFile: CA_FILE,
    nodeCertFile: NODE_CERT_FILE,
    nodeKeyFile: NODE_KEY_FILE,
    runDir: RUN_DIR,
    template: 'SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\nRIT_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n',
    values: { LAB_SESSION_RESOURCE_ID: LAB_RESOURCE_ID },
  }, adapters);

  assert.equal(out.exitCode, 0, JSON.stringify(out.cases, null, 2));
  assert.equal(out.ok, true);
  assert.equal(out.d1Complete, false);
  assert.equal(out.passedCount, 6);
  assert.equal(out.ownerAcceptedNotRunCount, 3);
  const byId = new Map(out.cases.map((c) => [c.caseId, c]));
  for (const id of [
    'N8-503-run-grant-store',
    'N8-503-b-grant-store',
    'N8-503-b-decision-store',
    'N8-502-b-run-helper',
    'N9-lease-expiry-while-authorized',
    'N9-lease-stale-generation-while-authorized',
  ]) {
    assert.equal(byId.get(id)?.ok, true, `${id}: ${JSON.stringify(byId.get(id))}`);
    assert.equal(byId.get(id)?.verdict, 'PASS', id);
  }
  // Distinct captured decision IDs across all 3 N8-503 cases and both N9 cases (no reused stale decision).
  const n8Ids = new Set([
    byId.get('N8-503-run-grant-store').capturedDecisionId,
    byId.get('N8-503-b-grant-store').capturedDecisionId,
    byId.get('N8-503-b-decision-store').capturedDecisionId,
  ]);
  assert.equal(n8Ids.size, 3);
  assert.notEqual(
    byId.get('N9-lease-expiry-while-authorized').capturedDecisionId,
    byId.get('N9-lease-stale-generation-while-authorized').capturedDecisionId,
  );
  // Owner-accepted 3 cases stay strictly NOT RUN + passForbidden.
  for (const id of ['N6-node-cached-old-allow-replay', 'N6-old-epoch-decision-409', 'DSH-full-task']) {
    assert.equal(byId.get(id)?.verdict, 'NOT RUN', id);
    assert.equal(byId.get(id)?.passForbidden, true, id);
  }
  // Historical N7/runner decision preserved untouched; zero leftover N8/N9 decisions; no constraints/renames left behind.
  assert.equal(decisions.some((d) => d.id === 'ad_hist_n7_keep'), true);
  assert.equal(decisions.some((d) => d.environment.sessionId === D1_N8_FIXTURE.sessionId || d.environment.sessionId === D1_N9_FIXTURE.sessionId), false);
  assert.equal(deferStopSession, null);
  assert.equal(blockN502TaskConstraint, false);
  assert.equal(renamedTables.size, 0);
});

test('N8-502 authz_log text data_scope queries cast to jsonb safely, fail closed on malformed JSON, and reject bad audit counts', async () => {
  // 1) Static & SQL contract checks: zero bare data_scope->> anywhere in d1-injection.mjs.
  const d1Source = readFileSync(
    fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs', import.meta.url)),
    'utf8',
  );
  assert.equal(/\bdata_scope\s*->>/.test(d1Source), false, 'd1-injection.mjs must never use bare text data_scope->>');

  const sqlBefore = n502AuditQuerySql(D1_N502_FIXTURE.sessionId, 'ad_tool_1234', { groupByEvent: false });
  const sqlAfter = n502AuditQuerySql(D1_N502_FIXTURE.sessionId, 'ad_tool_1234', { groupByEvent: true });
  for (const sql of [sqlBefore, sqlAfter]) {
    assert.equal(/\bdata_scope\s*->>/.test(sql), false);
    assert.ok(sql.includes("(data_scope::jsonb)->>'event'"));
    assert.ok(sql.includes("(data_scope::jsonb)->>'decisionId'"));
    assert.ok(sql.includes(`WHERE resource = 'market_session:${D1_N502_FIXTURE.sessionId}' OFFSET 0`));
    const cmd = psqlCommand(WAVE2_LAB_DB, sql);
    assert.equal(cmd.file, 'psql');
  }
  assert.ok(sqlAfter.includes("GROUP BY (data_scope::jsonb)->>'event'"));

  // 2) Simulated PostgreSQL text authz_log.data_scope evaluator: enforces strict JSON parsing ONLY inside the resource-scoped subquery.
  function evalTextAuthzLogQuery(rows, sql) {
    assert.equal(/\bdata_scope\s*->>/.test(sql), false, `unsafe text ->> operator: ${sql}`);
    assert.ok(sql.includes('OFFSET 0'), 'resource filter must fence jsonb cast from unrelated non-JSON rows');
    const res = /WHERE resource = '([^']+)' OFFSET 0/.exec(sql)?.[1];
    const event = /\(data_scope::jsonb\)->>'event' = '([^']+)'/.exec(sql)?.[1];
    const decisionId = /\(data_scope::jsonb\)->>'decisionId' = '([^']+)'/.exec(sql)?.[1];
    assert.ok(res && event && decisionId);
    const scoped = rows.filter((row) => row.resource === res);
    let matches = 0;
    for (const row of scoped) {
      if (typeof row.data_scope !== 'string') {
        throw new Error('invalid input syntax for type json');
      }
      let parsed;
      try {
        parsed = JSON.parse(row.data_scope);
      } catch {
        // Real PostgreSQL fails the entire query on malformed JSON text when casting data_scope::jsonb.
        return { status: 1, stdout: '', stderr: 'ERROR: invalid input syntax for type json' };
      }
      if (!parsed || typeof parsed !== 'object') {
        return { status: 1, stdout: '', stderr: 'ERROR: invalid input syntax for type json' };
      }
      if (parsed.event === event && parsed.decisionId === decisionId) matches += 1;
    }
    if (sql.includes("GROUP BY (data_scope::jsonb)->>'event'")) {
      return { status: 0, stdout: matches > 0 ? `${matches}|${event}\n` : '' };
    }
    return { status: 0, stdout: `${matches}|\n` };
  }

  async function runN502WithTextAuthzLog({ malformedRow = false, extraDuplicateAudit = false, omitAudit = false } = {}) {
    const authzRows = [
      // Unrelated row with plain text data_scope (like task.cancel 'MANUAL') — MUST NOT break jsonb cast on target session!
      { resource: 'task_run:other.cancelled.run', data_scope: 'MANUAL' },
      ...(malformedRow ? [{ resource: `market_session:${D1_N502_FIXTURE.sessionId}`, data_scope: 'NOT-VALID-JSON' }] : []),
    ];
    let n502Posts = 0;
    let deferArmed = false;
    let blockArmed = false;
    const decisions = [];
    const outbox = [];
    const sessions = new Map([
      [D1_N502_CONTROL_FIXTURE.sessionId, 'READY'],
      [D1_N502_FIXTURE.sessionId, 'READY'],
    ]);
    const leases = new Map([
      [D1_N502_CONTROL_FIXTURE.sessionId, 'ACTIVE'],
      [D1_N502_FIXTURE.sessionId, 'ACTIVE'],
    ]);
    const tasks = new Map([
      [D1_N502_CONTROL_FIXTURE.taskId, 'RUNNING'],
      [D1_N502_FIXTURE.taskId, 'RUNNING'],
    ]);
    let seq = 0;
    const readPem = (file) => (String(file).endsWith('.key') ? MOCK_KEY_PEM : MOCK_CERT_PEM);
    const okStat = (file) => ({ isFile: () => true, mode: String(file).endsWith('.key') ? 0o100600 : 0o100644, uid: 0 });
    const cli = createD1CliAdapters({
      dbPassword: 'lab-only-password',
      auth: { ritToken: makeFakeRit(2) },
      caFile: CA_FILE,
      nodeCertFile: NODE_CERT_FILE,
      nodeKeyFile: NODE_KEY_FILE,
      runDir: RUN_DIR,
      readFile: readPem,
      statFile: okStat,
      execute(cmd) {
        const sql = String(cmd.args.at(-1) ?? '');
        if (sql.includes('FROM (SELECT data_scope FROM authz_log')) {
          return evalTextAuthzLogQuery(authzRows, sql);
        }
        if (sql.includes('wave2_defer_stop_consume') && sql.startsWith('ALTER TABLE market_session ADD')) {
          deferArmed = true;
          return { status: 0, stdout: '' };
        }
        if (sql.includes('wave2_defer_stop_consume') && sql.startsWith('ALTER TABLE market_session DROP')) {
          deferArmed = false;
          return { status: 0, stdout: '' };
        }
        if (sql.includes("WHERE c.relname = 'market_session'")) {
          const cons = deferArmed ? 'market_session_pkey,wave2_defer_stop_consume' : 'market_session_pkey';
          return { status: 0, stdout: `market_session|mfg|24|2|${cons}\n` };
        }
        if (sql.includes('wave2_n8502_block_termination') && sql.startsWith('ALTER TABLE task_run ADD')) {
          blockArmed = true;
          return { status: 0, stdout: '' };
        }
        if (sql.includes('wave2_n8502_block_termination') && sql.startsWith('ALTER TABLE task_run DROP')) {
          blockArmed = false;
          return { status: 0, stdout: '' };
        }
        if (sql.includes("c.relname IN ('authz_log'")) {
          const tc = blockArmed ? 'task_run_pkey,wave2_n8502_block_termination' : 'task_run_pkey';
          return { status: 0, stdout: `task_run|mfg|20|${tc}|task_run_pkey|eaagp_app:SELECT\n` };
        }
        if (sql.includes("SELECT 'task_run' AS rel")) {
          return { status: 0, stdout: 'task_run|6|stable\n' };
        }
        if (sql.startsWith('UPDATE market_grant')) return { status: 0, stdout: '' };
        if (sql.includes('json_agg(json_build_object(')) {
          const sid = /environment->>'sessionId' = '([^']+)'/.exec(sql)?.[1];
          const matched = decisions.filter((d) => d.environment.sessionId === sid);
          return { status: 0, stdout: `${JSON.stringify(matched)}\n` };
        }
        if (sql.includes('FROM outbox_events')) {
          const sid = /aggregate_id = '([^']+)'/.exec(sql)?.[1];
          const count = outbox.filter((o) => o === sid).length;
          if (sql.includes('GROUP BY event_type')) {
            return { status: 0, stdout: count > 0 ? `${count}|market.session.terminated.v1\n` : '' };
          }
          return { status: 0, stdout: `${count}|\n` };
        }
        if (sql.startsWith('SELECT status FROM task_run')) {
          const id = /id = '([^']+)'/.exec(sql)?.[1];
          return { status: 0, stdout: `${tasks.get(id)}\n` };
        }
        if (sql.startsWith('SELECT status FROM market_session')) {
          const sid = /session_id = '([^']+)'/.exec(sql)?.[1];
          return { status: 0, stdout: `${sessions.get(sid)}\n` };
        }
        if (sql.startsWith('SELECT status FROM market_lease')) {
          const sid = /session_id = '([^']+)'/.exec(sql)?.[1];
          return { status: 0, stdout: `${leases.get(sid)}\n` };
        }
        if (sql.startsWith('SELECT status FROM market_grant')) return { status: 0, stdout: 'REVOKED\n' };
        if (sql.startsWith('SELECT id FROM authorization_decisions')) {
          const id = /id = '([^']+)'/.exec(sql)?.[1];
          return { status: 0, stdout: decisions.some((d) => d.id === id) ? `${id}\n` : '' };
        }
        return { status: 1, stdout: '', stderr: `unexpected sql: ${sql}` };
      },
      async requestHttps(opts) {
        if (opts.url.endsWith('/api/v1/integrations/qms/mcp')) {
          const body = JSON.parse(opts.body);
          const args = body.params.arguments;
          const fix = args.sessionId === D1_N502_CONTROL_FIXTURE.sessionId ? D1_N502_CONTROL_FIXTURE : D1_N502_FIXTURE;
          seq += 1;
          decisions.push({
            id: `ad_tool_${String(seq).padStart(32, '0')}`,
            action: 'qms.tool.invoke',
            decision: 'DENY',
            reason: 'GRANT_REVOKED',
            request_id: `srv-uuid-${seq}`,
            environment: {
              policyId: 'pol.grant.revoked.stop',
              reasonCode: 'GRANT_REVOKED',
              sessionId: fix.sessionId,
              taskRunId: fix.taskId,
              grantId: fix.grantId,
              runtimeActor: fix.expectedActor,
            },
          });
          return { status: 200, body: '{"jsonrpc":"2.0","result":{"isError":true}}' };
        }
        const reqBody = JSON.parse(opts.body);
        if (opts.url.includes(D1_N502_CONTROL_FIXTURE.sessionId)) {
          sessions.set(D1_N502_CONTROL_FIXTURE.sessionId, 'TERMINATED');
          leases.set(D1_N502_CONTROL_FIXTURE.sessionId, 'REVOKED');
          tasks.set(D1_N502_CONTROL_FIXTURE.taskId, 'TERMINATION_REQUESTED');
          return { status: 200, body: JSON.stringify({ ok: true, session: { afterStatus: 'TERMINATED', changed: true }, leases: [{ afterStatus: 'REVOKED', changed: true }], runSubmission: { ok: true, transport: 'in_process_helper', submitted: [{ toStatus: 'TERMINATION_REQUESTED', changed: true }], failed: [] } }) };
        }
        n502Posts += 1;
        sessions.set(D1_N502_FIXTURE.sessionId, 'TERMINATED');
        leases.set(D1_N502_FIXTURE.sessionId, 'REVOKED');
        if (n502Posts === 1) {
          outbox.push(D1_N502_FIXTURE.sessionId);
          const payload = JSON.stringify({ event: 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED', decisionId: reqBody.decisionId, sessionId: D1_N502_FIXTURE.sessionId });
          if (!omitAudit) authzRows.push({ resource: `market_session:${D1_N502_FIXTURE.sessionId}`, data_scope: payload });
          if (extraDuplicateAudit) authzRows.push({ resource: `market_session:${D1_N502_FIXTURE.sessionId}`, data_scope: payload });
          return {
            status: 502,
            body: JSON.stringify({
              code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
              details: {
                decisionId: reqBody.decisionId,
                sessionId: D1_N502_FIXTURE.sessionId,
                retryable: true,
                sessionTerminated: true,
                leaseRevoked: true,
                runSubmission: { transport: 'in_process_helper', submitted: [], failed: [{ code: '23514', message: 'new row violates check constraint "wave2_n8502_block_termination"' }] },
              },
            }),
          };
        }
        tasks.set(D1_N502_FIXTURE.taskId, 'TERMINATION_REQUESTED');
        authzRows.push({ resource: `market_session:${D1_N502_FIXTURE.sessionId}`, data_scope: JSON.stringify({ event: 'SESSION_GRANT_DECISION_RUN_SUBMITTED', decisionId: reqBody.decisionId }) });
        return { status: 200, body: JSON.stringify({ ok: true, session: { afterStatus: 'TERMINATED', changed: false }, leases: [{ afterStatus: 'REVOKED', changed: false }], runSubmission: { ok: true, transport: 'in_process_helper', submitted: [{ toStatus: 'TERMINATION_REQUESTED', changed: true }], failed: [] } }) };
      },
    });
    return runD1Cases({
      understand: true,
      confirm: WAVE2_CONFIRM_VALUE,
      authorization,
      labMarker: WAVE2_LAB_MARKER,
      onIsolatedLab: true,
      evidenceDir: 'evidence-20261228-wave2-item220-d1-window',
      db: WAVE2_LAB_DB,
      sessionResourceId: LAB_RESOURCE_ID,
      caFile: CA_FILE,
      nodeCertFile: NODE_CERT_FILE,
      nodeKeyFile: NODE_KEY_FILE,
      runDir: RUN_DIR,
      only: ['N8-502-b-run-helper'],
    }, cli);
  }

  // Positive: text data_scope JSON parsed accurately via ::jsonb while unrelated plain-text authz_log row stays fenced.
  const pass = await runN502WithTextAuthzLog();
  assert.equal(pass.exitCode, 0, JSON.stringify(pass.cases));
  assert.equal(pass.cases[0].ok, true);
  assert.equal(pass.cases[0].verdict, 'PASS');
  assert.equal(pass.cases[0].auditCount, '1');
  assert.equal(pass.cases[0].retryStatus, 200);
  assert.equal(pass.cases[0].retryTaskStatus, 'TERMINATION_REQUESTED');

  // Negative 1: malformed non-JSON text on target session fails closed (psql error, never silently 0/PASS).
  const malformed = await runN502WithTextAuthzLog({ malformedRow: true });
  assert.equal(malformed.exitCode, 1);
  assert.equal(malformed.cases[0].verdict, 'FAIL');
  assert.ok(malformed.cases[0].reasons.includes('psql'));

  // Negative 2: missing or duplicate audit row fails strictly on audit-count.
  const missingAudit = await runN502WithTextAuthzLog({ omitAudit: true });
  assert.equal(missingAudit.exitCode, 1);
  assert.ok(missingAudit.cases[0].reasons.includes('audit-count'));
  const dupAudit = await runN502WithTextAuthzLog({ extraDuplicateAudit: true });
  assert.equal(dupAudit.exitCode, 1);
  assert.ok(dupAudit.cases[0].reasons.includes('audit-count'));
});

test('cleanup-all deletes fixture tool_invocations before task_run with zero FK error, residue 0, and preserves non-fixture/cross-tenant rows', async () => {
  const allFixtures = [
    QMS_FIXTURE,
    WRITE_GATE_FIXTURE,
    D1_N8_FIXTURE,
    D1_N502_FIXTURE,
    D1_N502_CONTROL_FIXTURE,
    D1_N6_FIXTURE,
    D1_N9_FIXTURE,
  ];
  const runnerKeep = {
    tenant_id: 'tenant-a',
    session_id: 'lab182.fixture.p2.ses',
    task_run_id: 'lab182.fixture.p2.run',
    grant_id: 'lab182.fixture.p2.grant',
  };
  const crossTenantKeep = {
    tenant_id: 'tenant-b',
    session_id: D1_N8_FIXTURE.sessionId,
    task_run_id: D1_N8_FIXTURE.taskId,
    grant_id: D1_N8_FIXTURE.grantId,
  };
  const db = {
    tool_invocations: [
      // Real Step5 + Step6 D1 tool_invocations across fixtures (including multiple calls on D1_N8 and D1_N9).
      { id: 'tinv_qms', tenant_id: QMS_FIXTURE.tenantId, session_id: QMS_FIXTURE.sessionId, task_run_id: QMS_FIXTURE.taskId },
      { id: 'tinv_n8_1', tenant_id: D1_N8_FIXTURE.tenantId, session_id: D1_N8_FIXTURE.sessionId, task_run_id: D1_N8_FIXTURE.taskId },
      { id: 'tinv_n8_2', tenant_id: D1_N8_FIXTURE.tenantId, session_id: D1_N8_FIXTURE.sessionId, task_run_id: D1_N8_FIXTURE.taskId },
      { id: 'tinv_n502', tenant_id: D1_N502_FIXTURE.tenantId, session_id: D1_N502_FIXTURE.sessionId, task_run_id: D1_N502_FIXTURE.taskId },
      { id: 'tinv_n502c', tenant_id: D1_N502_CONTROL_FIXTURE.tenantId, session_id: D1_N502_CONTROL_FIXTURE.sessionId, task_run_id: D1_N502_CONTROL_FIXTURE.taskId },
      { id: 'tinv_n9_1', tenant_id: D1_N9_FIXTURE.tenantId, session_id: D1_N9_FIXTURE.sessionId, task_run_id: D1_N9_FIXTURE.taskId },
      { id: 'tinv_n9_2', tenant_id: D1_N9_FIXTURE.tenantId, session_id: D1_N9_FIXTURE.sessionId, task_run_id: D1_N9_FIXTURE.taskId },
      // Must be preserved untouched!
      { id: 'tinv_runner_keep', tenant_id: runnerKeep.tenant_id, session_id: runnerKeep.session_id, task_run_id: runnerKeep.task_run_id },
      { id: 'tinv_cross_tenant_keep', tenant_id: crossTenantKeep.tenant_id, session_id: crossTenantKeep.session_id, task_run_id: crossTenantKeep.task_run_id },
    ],
    task_run_lease_binding: allFixtures.map((f) => ({ task_run_id: f.taskId, session_id: f.sessionId, tenant_id: f.tenantId, lease_id: f.leaseId })),
    task_run: [
      ...allFixtures.map((f) => ({ id: f.taskId, session_id: f.sessionId })),
      { id: runnerKeep.task_run_id, session_id: runnerKeep.session_id },
    ],
    market_lease: allFixtures.map((f) => ({ lease_id: f.leaseId, session_id: f.sessionId, tenant_id: f.tenantId })),
    market_session_manifest: allFixtures.map((f) => ({ session_manifest_id: f.manifestId, session_id: f.sessionId, tenant_id: f.tenantId })),
    market_session: allFixtures.map((f) => ({ session_id: f.sessionId, tenant_id: f.tenantId, grant_id: f.grantId })),
    runtime_assignments: allFixtures.map((f) => ({ id: f.assignmentId, grant_id: f.grantId, tenant_id: f.tenantId })),
    market_grant: allFixtures.map((f) => ({ grant_id: f.grantId, tenant_id: f.tenantId })),
    authorization_decisions: [
      { tenant_id: QMS_FIXTURE.tenantId, sessionId: QMS_FIXTURE.sessionId, taskRunId: QMS_FIXTURE.taskId, grantId: QMS_FIXTURE.grantId },
      { tenant_id: D1_N502_FIXTURE.tenantId, sessionId: D1_N502_FIXTURE.sessionId, taskRunId: D1_N502_FIXTURE.taskId, grantId: D1_N502_FIXTURE.grantId },
      { tenant_id: runnerKeep.tenant_id, sessionId: runnerKeep.session_id, taskRunId: runnerKeep.task_run_id, grantId: runnerKeep.grant_id },
    ],
    runtime_audit_event: [{ tenant_id: D1_N8_FIXTURE.tenantId, session_id: D1_N8_FIXTURE.sessionId, task_id: D1_N8_FIXTURE.taskId, grant_id: D1_N8_FIXTURE.grantId }],
    erp_audit_event: [{ tenant_id: WRITE_GATE_FIXTURE.tenantId, session_id: WRITE_GATE_FIXTURE.sessionId, task_id: WRITE_GATE_FIXTURE.taskId, grant_id: WRITE_GATE_FIXTURE.grantId }],
    audit_event: [],
    authz_log: [{ resource: `market_session:${D1_N502_FIXTURE.sessionId}` }],
    outbox_events: [{ aggregate_type: 'market_session', aggregate_id: D1_N502_FIXTURE.sessionId }],
    policy: allFixtures.filter((f) => f.insertPolicy !== false).map((f) => ({ subject: f.policySubject, resource: f.policyResource, data_scope: f.sessionId })),
  };

  function runCleanupOrResidueSql(cmd) {
    const sql = String(cmd.args.at(-1) ?? '');
    const eq = (key) => new RegExp(`${key}\\s*=\\s*'([^']+)'`).exec(sql)?.[1] ?? null;
    if (sql.startsWith('DELETE FROM tool_invocations')) {
      const t = eq('tenant_id'); const s = eq('session_id'); const r = eq('task_run_id');
      assert.ok(t && s && r, `tool_invocations delete must be fully scoped: ${sql}`);
      db.tool_invocations = db.tool_invocations.filter((x) => !(x.tenant_id === t && x.session_id === s && x.task_run_id === r));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM task_run_lease_binding')) {
      const r = eq('task_run_id'); const s = eq('session_id'); const t = eq('tenant_id'); const l = eq('lease_id');
      db.task_run_lease_binding = db.task_run_lease_binding.filter((x) => !(x.task_run_id === r && x.session_id === s && x.tenant_id === t && x.lease_id === l));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM task_run ')) {
      const id = eq('id'); const s = eq('session_id');
      // Enforce real tool_invocations_task_run_id_fkey ONLY for tenant-a fixture rows (cross-tenant row uses a separate fixture DB in real isolation; check same-tenant FK here).
      if (db.tool_invocations.some((ti) => ti.task_run_id === id && ti.tenant_id === 'tenant-a')) {
        return { status: 1, stderr: 'ERROR: update or delete on table "task_run" violates foreign key constraint "tool_invocations_task_run_id_fkey"' };
      }
      if (db.task_run_lease_binding.some((b) => b.task_run_id === id)) {
        return { status: 1, stderr: 'ERROR: update or delete on table "task_run" violates foreign key constraint "task_run_lease_binding_task_run_id_fkey"' };
      }
      db.task_run = db.task_run.filter((x) => !(x.id === id && x.session_id === s));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM market_lease')) {
      const l = eq('lease_id'); const s = eq('session_id'); const t = eq('tenant_id');
      db.market_lease = db.market_lease.filter((x) => !(x.lease_id === l && x.session_id === s && x.tenant_id === t));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM market_session_manifest')) {
      const m = eq('session_manifest_id'); const s = eq('session_id'); const t = eq('tenant_id');
      db.market_session_manifest = db.market_session_manifest.filter((x) => !(x.session_manifest_id === m && x.session_id === s && x.tenant_id === t));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM market_session ')) {
      const s = eq('session_id'); const t = eq('tenant_id'); const g = eq('grant_id');
      if (db.task_run.some((x) => x.session_id === s) || db.market_lease.some((x) => x.session_id === s) || db.market_session_manifest.some((x) => x.session_id === s)) {
        return { status: 1, stderr: 'ERROR: violates market_session FK' };
      }
      db.market_session = db.market_session.filter((x) => !(x.session_id === s && x.tenant_id === t && x.grant_id === g));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM runtime_assignments')) {
      const id = eq('id'); const g = eq('grant_id'); const t = eq('tenant_id');
      db.runtime_assignments = db.runtime_assignments.filter((x) => !(x.id === id && x.grant_id === g && x.tenant_id === t));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM market_grant')) {
      const g = eq('grant_id'); const t = eq('tenant_id');
      if (db.market_session.some((x) => x.grant_id === g) || db.runtime_assignments.some((x) => x.grant_id === g)) {
        return { status: 1, stderr: 'ERROR: violates market_grant FK' };
      }
      db.market_grant = db.market_grant.filter((x) => !(x.grant_id === g && x.tenant_id === t));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM authorization_decisions')) {
      const t = eq('tenant_id');
      const s = /environment->>'sessionId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      const r = /environment->>'taskRunId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      const g = /environment->>'grantId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      db.authorization_decisions = db.authorization_decisions.filter((x) => !(x.tenant_id === t && x.sessionId === s && x.taskRunId === r && x.grantId === g));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM runtime_audit_event')) {
      const t = eq('tenant_id'); const s = eq('session_id'); const k = eq('task_id'); const g = eq('grant_id');
      db.runtime_audit_event = db.runtime_audit_event.filter((x) => !(x.tenant_id === t && x.session_id === s && x.task_id === k && x.grant_id === g));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM erp_audit_event')) {
      const t = eq('tenant_id'); const s = eq('session_id'); const k = eq('task_id'); const g = eq('grant_id');
      db.erp_audit_event = db.erp_audit_event.filter((x) => !(x.tenant_id === t && x.session_id === s && x.task_id === k && x.grant_id === g));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM audit_event')) return { status: 0, stdout: 'DELETE\n' };
    if (sql.startsWith('DELETE FROM authz_log')) {
      const r = eq('resource');
      db.authz_log = db.authz_log.filter((x) => x.resource !== r);
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM outbox_events')) {
      const a = eq('aggregate_id');
      db.outbox_events = db.outbox_events.filter((x) => x.aggregate_id !== a);
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('DELETE FROM policy')) {
      const subj = eq('subject'); const res = eq('resource'); const scope = eq('data_scope');
      db.policy = db.policy.filter((x) => !(x.subject === subj && x.resource === res && x.data_scope === scope));
      return { status: 0, stdout: 'DELETE\n' };
    }
    if (sql.startsWith('SELECT count(*) FROM tool_invocations')) {
      const t = eq('tenant_id'); const s = eq('session_id'); const r = eq('task_run_id');
      return { status: 0, stdout: `${db.tool_invocations.filter((x) => x.tenant_id === t && x.session_id === s && x.task_run_id === r).length}\n` };
    }
    if (sql.startsWith('SELECT count(*) FROM task_run')) {
      const id = eq('id'); const s = eq('session_id');
      return { status: 0, stdout: `${db.task_run.filter((x) => x.id === id && x.session_id === s).length}\n` };
    }
    if (sql.startsWith('SELECT count(*) FROM market_session')) {
      const s = eq('session_id'); const t = eq('tenant_id'); const g = eq('grant_id');
      return { status: 0, stdout: `${db.market_session.filter((x) => x.session_id === s && x.tenant_id === t && x.grant_id === g).length}\n` };
    }
    if (sql.startsWith('SELECT count(*) FROM authorization_decisions')) {
      const t = eq('tenant_id');
      const s = /environment->>'sessionId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      const r = /environment->>'taskRunId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      const g = /environment->>'grantId'\s*=\s*'([^']+)'/.exec(sql)?.[1];
      return { status: 0, stdout: `${db.authorization_decisions.filter((x) => x.tenant_id === t && x.sessionId === s && x.taskRunId === r && x.grantId === g).length}\n` };
    }
    if (sql.startsWith('SELECT count(*) FROM audit_event')) return { status: 0, stdout: '0\n' };
    if (sql.startsWith('SELECT count(*) FROM erp_audit_event')) {
      const t = eq('tenant_id'); const s = eq('session_id'); const k = eq('task_id'); const g = eq('grant_id');
      return { status: 0, stdout: `${db.erp_audit_event.filter((x) => x.tenant_id === t && x.session_id === s && x.task_id === k && x.grant_id === g).length}\n` };
    }
    if (sql.startsWith('SELECT count(*) FROM authz_log')) {
      const r = eq('resource');
      return { status: 0, stdout: `${db.authz_log.filter((x) => x.resource === r).length}\n` };
    }
    if (sql.startsWith('SELECT count(*) FROM outbox_events')) {
      const a = eq('aggregate_id');
      return { status: 0, stdout: `${db.outbox_events.filter((x) => x.aggregate_id === a).length}\n` };
    }
    return { status: 1, stderr: `unexpected SQL: ${sql}` };
  }

  // Positive: cleanup-all succeeds with zero FK violations, residue=0 across all 56 checks, runner & cross-tenant rows preserved.
  const cleaned = await applyFixtureStatements(fixtureCleanupStatements(), { dbPassword: 'lab-only-password', execute: runCleanupOrResidueSql });
  assert.equal(cleaned.ok, true);
  assert.equal(cleaned.statementCount, 105);
  const res = await verifyFixtureResidue({ dbPassword: 'lab-only-password', execute: runCleanupOrResidueSql });
  assert.equal(res.ok, true);
  assert.equal(res.residue.rows, 56);
  assert.deepEqual(db.tool_invocations.map((x) => x.id), ['tinv_runner_keep', 'tinv_cross_tenant_keep']);
  assert.deepEqual(db.task_run.map((x) => x.id), [runnerKeep.task_run_id]);
  assert.equal(db.authorization_decisions.length, 1);
  assert.equal(db.authorization_decisions[0].sessionId, runnerKeep.session_id);

  // Negative 1: leftover fixture tool_invocations row causes verifyFixtureResidue to fail closed.
  db.tool_invocations.push({ id: 'tinv_leftover', tenant_id: D1_N8_FIXTURE.tenantId, session_id: D1_N8_FIXTURE.sessionId, task_run_id: D1_N8_FIXTURE.taskId });
  await assert.rejects(() => verifyFixtureResidue({ dbPassword: 'lab-only-password', execute: runCleanupOrResidueSql }), /residue/);

  // Negative 2: tenant-wide DELETE on tool_invocations is refused by both assertFixtureSql and fixturePsqlCommand.
  assert.equal(assertFixtureSql(["DELETE FROM tool_invocations WHERE tenant_id = 'tenant-a'"]).ok, false);
  assert.throws(() => fixturePsqlCommand(WAVE2_LAB_DB, "DELETE FROM tool_invocations WHERE tenant_id = 'tenant-a'"), /cleanup-scope/);
});

test('Wave-2 E-00, window plan, item 228, and README accurately disclose stop-defer CHECK and reject stale market_lease capture-hide regressions', () => {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const e00Check = validateE00Document(repoRoot);
  assert.equal(e00Check.ok, true, e00Check.reasons.join(','));
  const item228Check = validateItem228OwnerAlignment(repoRoot);
  assert.equal(item228Check.ok, true, item228Check.reasons.join(','));
  const docsCheck = validateDocsOwnerAlignment(repoRoot);
  assert.equal(docsCheck.ok, true, docsCheck.reasons.join(','));

  const WHITELIST_SESSIONS = [
    D1_N8_FIXTURE.sessionId,
    D1_N502_FIXTURE.sessionId,
    D1_N502_CONTROL_FIXTURE.sessionId,
  ];
  const LEASE_HIDE_RE = /(?:(?:临时)?(?:隐藏|改名|重命名|hide|rename)[^。；;\n]{0,24}`?market_lease`?|`?market_lease`?[^。；;\n]{0,24}(?:临时)?(?:隐藏|改名|重命名|hide|rename))/i;
  const HISTORICAL_OR_NEGATED_RE = /(?:superseded|历史方案|历史提案|早期提案|旧\s*capture|未改名|未隐藏|不再(?:改名|隐藏|隐藏或改名|改名或隐藏)|不隐藏\s*`?market_lease`?|not\s+(?:renamed|hidden))/i;
  const FABRICATED_OWNER_APPROVAL_RE = /Owner[^。；;\n]{0,40}书面(?:批准|定案|同意|确认)[^。；;\n]{0,40}(?:wave2_defer_stop_consume|stop-defer)/i;

  function assessStopDeferDisclosure(text, { requireWhitelistIds = true, requireUnusedFallbackNote = false } = {}) {
    const reasons = [];
    const clauses = String(text ?? '').split(/[。；;！!\n]+/);
    for (const clause of clauses) {
      if (LEASE_HIDE_RE.test(clause) && !HISTORICAL_OR_NEGATED_RE.test(clause)) {
        reasons.push(`stale-active-market-lease-hide-claim:${clause.trim().slice(0, 80)}`);
      }
      if (FABRICATED_OWNER_APPROVAL_RE.test(clause)) {
        reasons.push(`fabricated-owner-written-approval:${clause.trim().slice(0, 80)}`);
      }
    }
    if (!text.includes('wave2_defer_stop_consume')) reasons.push('missing-stop-defer-check-name');
    if (!text.includes('market_session')) reasons.push('missing-market-session-target');
    if (!/(?:`?market_lease`?\s*(?:未改名\/未隐藏|未改名|未隐藏)|不再(?:隐藏或改名|改名或隐藏)\s*`?market_lease`?)/.test(text)) {
      reasons.push('missing-market-lease-not-hidden-disclosure');
    }
    if (!text.includes('finally') || !/drop/i.test(text) || !/(?:snapshot|快照)/i.test(text)) {
      reasons.push('missing-finally-drop-and-snapshot-disclosure');
    }
    if (!text.includes('wave2_n8502_block_termination')) reasons.push('missing-n8502-task-run-check');
    if (!/A\/C[^。；;\n]{0,60}(?:复核)?接受[^。；;\n]{0,40}同步\s*Owner\/DA\s*知悉/.test(text)) {
      reasons.push('missing-ac-acceptance-and-owner-da-notice');
    }
    if (!/superseded/i.test(text)) reasons.push('missing-superseded-marker-for-old-lease-hide');
    if (requireWhitelistIds) {
      for (const sid of WHITELIST_SESSIONS) {
        if (!text.includes(sid)) reasons.push(`missing-whitelist-session:${sid}`);
      }
      if (!/cleanly rollback/i.test(text)) reasons.push('missing-clean-rollback-disclosure');
      if (!/(?:authorization-decision|显式\s*POST)/.test(text)) reasons.push('missing-explicit-post-disclosure');
    }
    if (requireUnusedFallbackNote) {
      if (!text.includes('n502LeaseAway') || !text.includes('n502LeaseBack') || !text.includes('未使用历史备选')) {
        reasons.push('missing-unused-lease-fallback-note');
      }
    }
    return { ok: reasons.length === 0, reasons };
  }

  const readDoc = (relPath) => readFileSync(new URL(`../../${relPath}`, import.meta.url), 'utf8');
  const windowPlan = readDoc('docs/ops/item220-221-wave2-isolated-lab-window-plan-20261227.md');
  const e00Draft = readDoc('docs/ops/item227-wave2-e00-draft-20261227.md');
  const item228 = readDoc('docs/ops/item228-wave2-b2-deliverables-20261227.md');
  const opsReadme = readDoc('docs/ops/README.md');

  const rPlan = assessStopDeferDisclosure(windowPlan, { requireWhitelistIds: true });
  assert.equal(rPlan.ok, true, `window plan disclosure failed: ${rPlan.reasons.join('; ')}`);

  const rE00 = assessStopDeferDisclosure(e00Draft, { requireWhitelistIds: true, requireUnusedFallbackNote: true });
  assert.equal(rE00.ok, true, `E-00 draft disclosure failed: ${rE00.reasons.join('; ')}`);

  const rItem228 = assessStopDeferDisclosure(item228, { requireWhitelistIds: true, requireUnusedFallbackNote: true });
  assert.equal(rItem228.ok, true, `item 228 disclosure failed: ${rItem228.reasons.join('; ')}`);

  const readmeItem228Row = opsReadme.split(/\r?\n/).find((line) => line.includes('[item228-wave2-b2-deliverables-20261227.md]'));
  const readmeItem227Row = opsReadme.split(/\r?\n/).find((line) => line.includes('[item227-wave2-e00-draft-20261227.md]'));
  assert.ok(readmeItem228Row && readmeItem227Row, 'README must contain both item 228 and item 227 index rows');
  const rReadme228 = assessStopDeferDisclosure(readmeItem228Row, { requireWhitelistIds: false });
  assert.equal(rReadme228.ok, true, `README item228 row failed: ${rReadme228.reasons.join('; ')}`);
  const rReadme227 = assessStopDeferDisclosure(readmeItem227Row, { requireWhitelistIds: false });
  assert.equal(rReadme227.ok, true, `README item227 row failed: ${rReadme227.reasons.join('; ')}`);

  // Negative 1: regressed active market_lease rename/hide claim MUST fail the guard.
  const staleRename = `${windowPlan}\n补充：捕获阶段临时改名 \`market_lease\` 并立即恢复以防同调用消费。\n`;
  const staleRenameRes = assessStopDeferDisclosure(staleRename, { requireWhitelistIds: true });
  assert.equal(staleRenameRes.ok, false);
  assert.equal(staleRenameRes.reasons.some((r) => r.startsWith('stale-active-market-lease-hide-claim:')), true);

  // Negative 2: regressed README active capture-hide phrasing MUST fail the guard.
  const staleHide = `${readmeItem228Row}；capture 阶段临时隐藏 \`market_lease\` 披露/恢复。`;
  const staleHideRes = assessStopDeferDisclosure(staleHide, { requireWhitelistIds: false });
  assert.equal(staleHideRes.ok, false);
  assert.equal(staleHideRes.reasons.some((r) => r.startsWith('stale-active-market-lease-hide-claim:')), true);

  // Negative 3: fabricated Owner written approval for stop-defer MUST fail the guard.
  const fabricatedApproval = `${e00Draft}\nOwner 书面批准 wave2_defer_stop_consume stop-defer CHECK。\n`;
  const fabricatedRes = assessStopDeferDisclosure(fabricatedApproval, { requireWhitelistIds: true });
  assert.equal(fabricatedRes.ok, false);
  assert.equal(fabricatedRes.reasons.some((r) => r.startsWith('fabricated-owner-written-approval:')), true);

  // Negative 4: omitting stop-defer CHECK name, whitelist session, or not-hidden disclosure MUST fail.
  const stripped = e00Draft
    .replaceAll('wave2_defer_stop_consume', 'removed_check')
    .replaceAll(D1_N502_CONTROL_FIXTURE.sessionId, 'removed_session');
  const strippedRes = assessStopDeferDisclosure(stripped, { requireWhitelistIds: true });
  assert.equal(strippedRes.ok, false);
  assert.equal(strippedRes.reasons.includes('missing-stop-defer-check-name'), true);
  assert.equal(strippedRes.reasons.includes(`missing-whitelist-session:${D1_N502_CONTROL_FIXTURE.sessionId}`), true);
});
