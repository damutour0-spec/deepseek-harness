import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runD1Cases } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import {
  D1_FIXTURE_IDS,
  D1_N6_FIXTURE,
  D1_N8_FIXTURE,
  D1_N9_FIXTURE,
  D1_UNRESOLVED,
  QMS_FIXTURE,
  WRITE_GATE_FIXTURE,
  assertFixtureSql,
  buildFixturePlan,
  fixtureDeleteStatements,
  fixturePsqlCommand,
  seedStatements,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs';
import { boundE00Record, validateE00Document } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-e00-draft.mjs';
import { evaluateQmsRuntimeActorCase, evaluateErpWriteGateRuntimeActorCase } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';
import { WAVE2_CONFIRM_VALUE, WAVE2_LAB_DB, WAVE2_LAB_MARKER } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-reuse-manifest.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('fixture seed is idempotent, scoped, and does not forge decisions', () => {
  const plan = buildFixturePlan();
  assert.equal(plan.runStatus, 'NOT RUN');
  assert.equal(plan.db.host, '127.0.0.1');
  assert.equal(plan.db.database, 'mfg_governance_lab');
  assert.equal(plan.ok, true, plan.reasons.join(','));
  const seed = seedStatements();
  assert.equal(assertFixtureSql(seed).ok, true);
  assert.equal(seed.some((sql) => /INSERT\s+INTO\s+authorization_decisions/i.test(sql)), false);
  const writeDeletes = fixtureDeleteStatements(WRITE_GATE_FIXTURE);
  for (const id of [...D1_FIXTURE_IDS, QMS_FIXTURE.sessionId, QMS_FIXTURE.taskId, QMS_FIXTURE.grantId]) {
    assert.equal(writeDeletes.some((sql) => sql.includes(`'${id}'`)), false, id);
  }
  assert.equal(writeDeletes.some((sql) => /^DELETE\s+FROM\s+[a-z_]+\s+WHERE\s+tenant_id\s*=\s*'tenant-a'\s*$/i.test(sql.trim())), false);
  assert.throws(() => fixturePsqlCommand({ ...WAVE2_LAB_DB, host: '10.0.6.185' }, 'SELECT 1'), /db-host/);
  assert.throws(() => fixturePsqlCommand({ ...WAVE2_LAB_DB, role: 'postgres' }, 'SELECT 1'), /db-role/);
  assert.ok(D1_UNRESOLVED.length >= 3);
});

test('QMS six fields select the deterministic permit and reject the runner row', () => {
  const expected = QMS_FIXTURE.expectedActor;
  const selector = { sessionId: QMS_FIXTURE.sessionId, taskId: QMS_FIXTURE.taskId, grantId: QMS_FIXTURE.grantId, callId: QMS_FIXTURE.callId };
  const fixtureRow = {
    action: 'qms.tool.invoke',
    decision: 'PERMIT',
    request_id: QMS_FIXTURE.callId,
    environment: { runtimeActor: expected, requestId: QMS_FIXTURE.callId, sessionId: expected.sessionId, taskRunId: expected.taskId, grantId: expected.grantId },
  };
  const randomRow = {
    action: 'qms.tool.invoke',
    decision: 'PERMIT',
    request_id: 'runner-random',
    environment: { runtimeActor: { ...expected, sessionId: 'runner-session', taskId: 'runner-task', grantId: 'runner-grant' }, requestId: 'runner-random' },
  };
  const pass = evaluateQmsRuntimeActorCase({ evidence: { authorizationDecisions: [randomRow, fixtureRow] }, expectedActor: expected, selector });
  assert.equal(pass.ok, true, pass.reasons.join(','));
  const ambiguous = evaluateQmsRuntimeActorCase({ evidence: { authorizationDecisions: [randomRow, fixtureRow] }, expectedActor: expected });
  assert.equal(ambiguous.ok, false);
  assert.ok(ambiguous.reasons.includes('ambiguous-permit'));
  for (const row of [
    { ...fixtureRow, source: 'sql-insert' },
    { ...fixtureRow, realCall: false },
    { ...fixtureRow, environment: { ...fixtureRow.environment, runtimeActor: { ...expected, grantId: '' } } },
    { ...fixtureRow, request_id: 'old-call', environment: { ...fixtureRow.environment, requestId: 'old-call' } },
  ]) {
    const failed = evaluateQmsRuntimeActorCase({ evidence: { authorizationDecisions: [randomRow, row] }, expectedActor: expected, selector });
    assert.equal(failed.ok, false);
  }
  const tampered = evaluateQmsRuntimeActorCase({
    evidence: { authorizationDecisions: [randomRow] },
    expectedActor: randomRow.environment.runtimeActor,
    selector,
  });
  assert.equal(tampered.ok, false);
});

test('write-gate selector keeps a random deny from becoming the fixture result', () => {
  const expected = WRITE_GATE_FIXTURE.expectedActor;
  const selector = { sessionId: expected.sessionId, taskId: expected.taskId, grantId: expected.grantId, callId: WRITE_GATE_FIXTURE.callId };
  const row = {
    action: 'erp.update_work_order_status',
    decision: 'DENY',
    request_id: WRITE_GATE_FIXTURE.callId,
    environment: { runtimeActor: expected, requestId: WRITE_GATE_FIXTURE.callId },
  };
  const other = { ...row, request_id: 'other', environment: { runtimeActor: { ...expected, sessionId: 'other-session' }, requestId: 'other' } };
  const pass = evaluateErpWriteGateRuntimeActorCase({
    evidence: { authorizationDecisions: [other, row], succeededWriteCount: 0, sshInvoked: false, workOrderUnchanged: true },
    expectedActor: expected,
    selector,
  });
  assert.equal(pass.ok, true, pass.reasons.join(','));
  const permit = evaluateErpWriteGateRuntimeActorCase({
    evidence: { authorizationDecisions: [{ ...row, decision: 'PERMIT' }], succeededWriteCount: 0, sshInvoked: false, workOrderUnchanged: true },
    expectedActor: expected,
    selector,
  });
  assert.equal(permit.ok, false);
});

test('bound E-00 and the draft document describe the same head and image', () => {
  const record = boundE00Record();
  const doc = validateE00Document(root);
  assert.equal(doc.ok, true, doc.reasons.join(','));
  assert.equal(doc.record.ok, true, doc.record.reasons.join(','));
  const text = readFileSync(new URL('../../docs/ops/item227-wave2-e00-draft-20261227.md', import.meta.url), 'utf8');
  assert.equal(text.includes(record.sourceCommit), true);
  assert.equal(text.includes(record.imageId), true);
  assert.equal(text.includes(record.status), true);
  assert.notEqual(record.sourceCommit, record.historicalB1SourceCommit);
});

function queryByName() {
  return async (spec) => {
    if (spec.name === 'task-run-before' || spec.name === 'task-run-after' || spec.name === 'epoch-before' || spec.name === 'epoch-after' || spec.name === 'n9-status') {
      return { rows: [{ status: 'RUNNING' }] };
    }
    if (spec.name === 'acl-before' || spec.name === 'acl-after') return { rows: [{ grantee: 'eaagp_app', privilege_type: 'SELECT' }] };
    if (spec.name === 'permit-before' || spec.name === 'permit-after') return { rows: [{ id: 'permit.real', decision: 'PERMIT' }] };
    if (spec.name === 'n9-auth') return { rows: [{ decision: 'PERMIT' }] };
    if (spec.name === 'n9-save') return { rows: [{ generation: 4, expires_at: '2026-12-27T13:48:55Z' }] };
    return { rows: [] };
  };
}

test('connected D1 cases fail closed without a real captured permit or when cleanup would remove them', async () => {
  const authorization = {
    schema: 'wave2-window-authorization-20261227',
    e00Id: 'E-00-WAVE2-ITEM220-D1',
    status: 'AUTHORIZED_WINDOW',
    labHost: '10.0.6.185',
    zeroProductionWrite: true,
    executionAuthorized: true,
    replacesProductionImage830ec81c: false,
  };
  const base = {
    understand: true,
    confirm: WAVE2_CONFIRM_VALUE,
    authorization,
    labMarker: WAVE2_LAB_MARKER,
    onIsolatedLab: true,
    evidenceDir: 'evidence-20261228-wave2-item220-d1-window',
    db: WAVE2_LAB_DB,
  };
  const n8 = await runD1Cases({
    ...base,
    only: ['N8-503-run-grant-store'],
    taskRunId: D1_N8_FIXTURE.taskId,
    sessionId: D1_N8_FIXTURE.sessionId,
    tenantId: D1_N8_FIXTURE.tenantId,
    decisionId: 'decision.n8',
  }, {
    query: queryByName(),
    async http(request) {
      assert.equal(request.url.includes(D1_N8_FIXTURE.taskId), true);
      return { status: 503, body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n8.cases[0].ok, true, JSON.stringify(n8.cases[0]));
  const epoch = await runD1Cases({
    ...base,
    only: ['N6-old-epoch-decision-409'],
    taskRunId: D1_N6_FIXTURE.taskId,
    sessionId: D1_N6_FIXTURE.sessionId,
    tenantId: D1_N6_FIXTURE.tenantId,
    oldPermitId: 'permit.real',
    oldDecisionId: 'decision.real',
    currentEpoch: 3,
  }, {
    query: queryByName(),
    async http() { return { status: 409, body: { code: 'AUTHORIZATION_DECISION_EPOCH_STALE' }, requestUrl: 'https://localhost:14433/api/v1/task-runs/x/authorization-decision', responseSource: 'governance' }; },
  });
  assert.equal(epoch.cases[0].ok, true, JSON.stringify(epoch.cases[0]));
  assert.equal(D1_N6_FIXTURE.oldPermitSource, 'real-governance-call');
  assert.equal(seedStatements().some((sql) => /INSERT\s+INTO\s+authorization_decisions/i.test(sql)), false);
  const n9 = await runD1Cases({
    ...base,
    only: ['N9-lease-expiry-while-authorized'],
    taskRunId: D1_N9_FIXTURE.taskId,
    sessionId: D1_N9_FIXTURE.sessionId,
    tenantId: D1_N9_FIXTURE.tenantId,
  }, {
    query: queryByName(),
    async http() { return { status: 409, body: { code: 'LEASE_EXPIRED' }, requestUrl: 'https://localhost:14433/api/v1/task-runs/x/complete', responseSource: 'governance' }; },
  });
  assert.equal(n9.cases[0].ok, true, JSON.stringify(n9.cases[0]));
  const step6 = [...fixtureDeleteStatements(D1_N8_FIXTURE), ...fixtureDeleteStatements(D1_N6_FIXTURE), ...fixtureDeleteStatements(D1_N9_FIXTURE)];
  assert.equal(step6.some((sql) => sql.includes(`'${WRITE_GATE_FIXTURE.sessionId}'`) || sql.includes(`'${QMS_FIXTURE.sessionId}'`)), false);
});
