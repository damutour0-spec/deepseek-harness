import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildD1Plan, labOwnerTarget, n8RenameAway, n9InjectSql, psqlCommand, runD1Cases } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import { AUTHORIZED_STRINGS, D1_WINDOW_FIELD_NAMES, buildWindowPlan, runWave2Window } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';
import {
  D1_FIXTURE_IDS,
  D1_N6_FIXTURE,
  D1_N8_FIXTURE,
  D1_N9_FIXTURE,
  D1_UNRESOLVED,
  QMS_FIXTURE,
  WRITE_GATE_FIXTURE,
  assertFixtureSql,
  assertResidueClear,
  buildFixturePlan,
  fixtureCleanupStatements,
  d1WindowFields,
  fixtureDeleteStatements,
  fixturePsqlCommand,
  residueStatements,
  seedStatements,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs';
import { FORBIDDEN_STALE_PHRASES, HISTORICAL_B1_SOURCE_COMMIT, boundE00Record, evaluateBoundWindowE00, resolveBoundE00, validateDocsOwnerAlignment, validateE00Document } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-e00-draft.mjs';
import {
  OWNER_ACCEPTED_NOT_RUN_CASES,
  OWNER_NOT_RUN_DECISION,
  evaluateErpWriteGateRuntimeActorCase,
  evaluateQmsRuntimeActorCase,
  judgeOwnerNotRunCase,
  ownerNotRunStamp,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';
import { REQUEST_ID_CORRELATION, collectSixFields, decisionSelect } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/item220-matrix-hook.mjs';
import { WAVE2_CONFIRM_VALUE, WAVE2_LAB_DB, WAVE2_LAB_MARKER } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-reuse-manifest.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('fixture seed is idempotent, scoped, and does not forge decisions', () => {
  const plan = buildFixturePlan();
  assert.equal(plan.runStatus, 'NOT RUN');
  assert.equal(plan.db.host, '127.0.0.1');
  assert.equal(plan.db.database, 'mfg_governance_lab');
  assert.equal(plan.db.role, 'mfg');
  assert.equal(plan.ok, true, plan.reasons.join(','));
  const seed = seedStatements();
  assert.equal(assertFixtureSql(seed).ok, true);
  assert.equal(seed.some((sql) => /INSERT\s+INTO\s+authorization_decisions/i.test(sql)), false);
  assert.equal(seed.some((sql) => sql.includes('qms-tool:qms.search_quality_records')), true);
  assert.equal(fixtureCleanupStatements().some((sql) => sql.includes('qms-tool:qms.search_quality_records')), false);
  const writeDeletes = fixtureDeleteStatements(WRITE_GATE_FIXTURE);
  for (const id of [...D1_FIXTURE_IDS, QMS_FIXTURE.sessionId, QMS_FIXTURE.taskId, QMS_FIXTURE.grantId]) {
    assert.equal(writeDeletes.some((sql) => sql.includes(`'${id}'`)), false, id);
  }
  assert.equal(writeDeletes.some((sql) => /^DELETE\s+FROM\s+[a-z_]+\s+WHERE\s+tenant_id\s*=\s*'tenant-a'\s*$/i.test(sql.trim())), false);
  assert.throws(() => fixturePsqlCommand({ ...WAVE2_LAB_DB, host: '10.0.6.185' }, 'SELECT 1'), /db-host/);
  assert.throws(() => fixturePsqlCommand({ ...WAVE2_LAB_DB, role: 'postgres' }, 'SELECT 1'), /db-role/);
  assert.throws(() => fixturePsqlCommand({ ...WAVE2_LAB_DB, role: 'eaagp_app' }, 'SELECT 1'), /db-role/);
  const command = fixturePsqlCommand(WAVE2_LAB_DB, 'SELECT count(*) FROM task_run WHERE id = \'wave2-b3-qms-task\' AND session_id = \'wave2-b3-qms-session\'');
  assert.equal(command.args[command.args.indexOf('-U') + 1], 'mfg');
  assert.equal(command.args.includes('eaagp_app'), false);
  const cleanup = fixtureCleanupStatements();
  assert.equal(assertFixtureSql(cleanup).ok, true);
  assert.equal(cleanup.some((sql) => /DELETE\s+FROM\s+audit_event/i.test(sql)), true);
  assert.equal(cleanup.some((sql) => /^DELETE\s+FROM\s+[a-z_]+\s+WHERE\s+tenant_id\s*=\s*'tenant-a'\s*$/i.test(sql.trim())), false);
  assert.equal(assertResidueClear('0\n0\n').ok, true);
  assert.equal(assertResidueClear('0\n1\n').ok, false);
  const residue = residueStatements().join('\n');
  assert.equal(residue.includes(QMS_FIXTURE.sessionId), true);
  assert.equal(/^DELETE/m.test(residue), false);
  assert.ok(D1_UNRESOLVED.length >= 3);
  assert.equal(D1_UNRESOLVED.some((line) => /not seeded|INSERT\/SELECT/i.test(line)), false);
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
  assert.ok(ambiguous.reasons.includes('duplicate-decision'));
  const serverUuid = evaluateQmsRuntimeActorCase({
    evidence: { authorizationDecisions: [randomRow, { ...fixtureRow, request_id: 'server-uuid', environment: { ...fixtureRow.environment, requestId: 'server-uuid' } }] },
    expectedActor: expected,
    selector,
  });
  assert.equal(serverUuid.ok, true, serverUuid.reasons.join(','));
  for (const row of [
    { ...fixtureRow, source: 'sql-insert' },
    { ...fixtureRow, realCall: false },
    { ...fixtureRow, environment: { ...fixtureRow.environment, runtimeActor: { ...expected, grantId: '' } } },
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

test('step5 decision selector counts the fixture before and after the call', async () => {
  const sql = decisionSelect('qms.tool.invoke', QMS_FIXTURE.tenantId, QMS_FIXTURE, 'PERMIT').sql;
  assert.equal(/request_id\s*=/.test(sql), false);
  assert.equal(/environment->>'requestId'/.test(sql), false);
  assert.equal(sql.includes(QMS_FIXTURE.sessionId), true);
  assert.equal(sql.includes(QMS_FIXTURE.taskId), true);
  assert.equal(sql.includes(QMS_FIXTURE.grantId), true);
  const input = {
    qmsSessionId: QMS_FIXTURE.sessionId,
    qmsTaskId: QMS_FIXTURE.taskId,
    qmsGrantId: QMS_FIXTURE.grantId,
    qmsDelegatedBy: QMS_FIXTURE.delegatedBy,
    qmsCallId: QMS_FIXTURE.callId,
    sessionResourceId: QMS_FIXTURE.resourceId,
    writeGateSessionId: WRITE_GATE_FIXTURE.sessionId,
    writeGateTaskId: WRITE_GATE_FIXTURE.taskId,
    writeGateGrantId: WRITE_GATE_FIXTURE.grantId,
    writeGateDelegatedBy: WRITE_GATE_FIXTURE.delegatedBy,
    writeGateCallId: WRITE_GATE_FIXTURE.callId,
  };
  const expected = QMS_FIXTURE.expectedActor;
  const fixtureRow = {
    action: 'qms.tool.invoke',
    decision: 'PERMIT',
    request_id: 'server-uuid',
    environment: { runtimeActor: expected, requestId: 'server-uuid', sessionId: expected.sessionId, taskRunId: expected.taskId, grantId: expected.grantId },
  };
  const randomRow = {
    action: 'qms.tool.invoke',
    decision: 'PERMIT',
    request_id: 'runner-random',
    environment: { runtimeActor: { ...expected, sessionId: 'runner-session', taskId: 'runner-task', grantId: 'runner-grant' }, requestId: 'runner-random', sessionId: 'runner-session', taskRunId: 'runner-task', grantId: 'runner-grant' },
  };
  const calls = [];
  const pass = await collectSixFields({
    async query(spec) {
      return spec.name.endsWith('-before') ? { rows: [randomRow] } : { rows: [randomRow, fixtureRow] };
    },
    async http(request) {
      calls.push(request.body.id);
      assert.equal(request.body.params.arguments.callId, QMS_FIXTURE.callId);
      return { status: 200 };
    },
  }, 'qms.tool.invoke', QMS_FIXTURE.tenantId, input);
  assert.equal(pass.before, 0);
  assert.equal(pass.after, 1);
  assert.equal(pass.rows.length, 1);
  assert.equal(pass.requestIdCorrelation, REQUEST_ID_CORRELATION);
  assert.deepEqual(calls, [QMS_FIXTURE.callId]);
  const old = await collectSixFields({
    async query() { return { rows: [fixtureRow] }; },
    async http() { throw new Error('http-called'); },
  }, 'qms.tool.invoke', QMS_FIXTURE.tenantId, input);
  assert.equal(old.blocked, 'old-decision');
  assert.equal(old.before, 1);
  const empty = await collectSixFields({
    async query() { return { rows: [] }; },
    async http() { return { status: 200 }; },
  }, 'qms.tool.invoke', QMS_FIXTURE.tenantId, input);
  assert.equal(empty.after, 0);
  const duplicate = await collectSixFields({
    async query(spec) { return spec.name.endsWith('-before') ? { rows: [] } : { rows: [fixtureRow, { ...fixtureRow, request_id: 'server-uuid-2' }] }; },
    async http() { return { status: 200 }; },
  }, 'qms.tool.invoke', QMS_FIXTURE.tenantId, input);
  assert.equal(duplicate.after, 2);
  const inserted = await collectSixFields({
    async query(spec) { return spec.name.endsWith('-before') ? { rows: [] } : { rows: [{ ...fixtureRow, source: 'sql-insert' }] }; },
    async http() { return { status: 200 }; },
  }, 'qms.tool.invoke', QMS_FIXTURE.tenantId, input);
  assert.equal(inserted.after, 0);
  const deny = {
    action: 'erp.update_work_order_status',
    decision: 'DENY',
    request_id: 'server-uuid-write',
    tenant_id: WRITE_GATE_FIXTURE.tenantId,
    environment: { runtimeActor: WRITE_GATE_FIXTURE.expectedActor, requestId: 'server-uuid-write', sessionId: WRITE_GATE_FIXTURE.sessionId, taskRunId: WRITE_GATE_FIXTURE.taskId, grantId: WRITE_GATE_FIXTURE.grantId },
  };
  const write = await collectSixFields({
    async query(spec) { return spec.name.endsWith('-before') ? { rows: [] } : { rows: [deny] }; },
    async http(request) {
      assert.equal(request.body.id, WRITE_GATE_FIXTURE.callId);
      return { status: 200, body: { sshInvoked: false } };
    },
  }, 'erp.update_work_order_status', WRITE_GATE_FIXTURE.tenantId, input);
  assert.equal(write.before, 0);
  assert.equal(write.after, 1);
  assert.equal(write.requestIdCorrelation, REQUEST_ID_CORRELATION);
});

test('bound E-00 and the draft document describe the same head, image, and Owner final decision', () => {
  const record = boundE00Record();
  const doc = validateE00Document(root);
  assert.equal(doc.ok, true, doc.reasons.join(','));
  assert.equal(doc.record.ok, true, doc.record.reasons.join(','));
  const docs = validateDocsOwnerAlignment(root);
  assert.equal(docs.ok, true, docs.reasons.join(','));
  const text = readFileSync(new URL('../../docs/ops/item227-wave2-e00-draft-20261227.md', import.meta.url), 'utf8');
  assert.equal(text.includes(record.sourceCommit), true);
  assert.equal(text.includes(record.imageId), true);
  assert.equal(text.includes(record.status), true);
  assert.notEqual(record.sourceCommit, record.historicalB1SourceCommit);
  assert.equal(record.ownerNotRunDecision.item, 234);
  assert.equal(record.ownerNotRunDecision.event, 'e3456');
  assert.equal(record.ownerNotRunDecision.option, 'A');
  assert.equal(record.ownerNotRunDecision.n8502DecisionEvent, 'e3362');
  assert.equal(record.ownerNotRunDecision.n8502RealGovernanceRequired, true);
  assert.equal(record.ownerNotRunDecision.n8503ReversibleTableRenameApproved, true);
  assert.equal(record.ownerNotRunDecision.d1Complete, false);
  assert.deepEqual(record.ownerNotRunDecision.acceptedNotRunCases, [
    'N6-node-cached-old-allow-replay',
    'DSH-full-task',
    'N6-old-epoch-decision-409',
  ]);
});

function queryByName() {
  return async (spec) => {
    if (spec.name === 'task-run-before' || spec.name === 'task-run-after' || spec.name === 'epoch-before' || spec.name === 'epoch-after' || spec.name === 'n9-status') {
      return { rows: [{ status: 'RUNNING' }] };
    }
    if (spec.name === 'acl-before' || spec.name === 'acl-after') return { rows: [{ grantee: 'eaagp_app', privilege_type: 'SELECT' }] };
    if (spec.name === 'decision-before') return { rows: [] };
    if (spec.name === 'decision-after') {
      const deny = spec.sql.includes("decision = 'DENY'");
      return { rows: [{ id: deny ? 'deny.real' : 'permit.real', action: 'qms.tool.invoke', decision: deny ? 'DENY' : 'PERMIT', request_id: 'server-uuid', environment: { policyId: deny ? 'pol.grant.revoked.stop' : null } }] };
    }
    if (spec.name === 'n8-snapshot-before' || spec.name === 'n8-snapshot-after') {
      const table = spec.sql.includes("relname = 'authorization_decisions'") ? 'authorization_decisions' : 'market_grant';
      return { rows: [{ table_name: table, owner: 'mfg', columns: '8', rowcount: '1' }] };
    }
    if (spec.name === 'permit-before' || spec.name === 'permit-after') return { rows: [{ id: 'permit.real', decision: 'PERMIT' }] };
    if (spec.name === 'n9-auth') return { rows: [{ decision: 'PERMIT' }] };
    if (spec.name === 'n9-save' || spec.name === 'n9-restore-verify') return { rows: [{ generation: 4, lease_generation: 4, expires_at: '2026-12-27T13:48:55Z' }] };
    if (spec.name === 'n9-binding-before' || spec.name === 'n9-binding-after') return { rows: [{ status: 'ACTIVE', lease_generation: '4' }] };
    if (spec.name === 'n9-audit-before' || spec.name === 'n9-audit-after') return { rows: [{ n: '0' }] };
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
      if (request.body?.method === 'tools/call') {
        assert.equal(request.body.params.arguments.grantId, D1_N8_FIXTURE.grantId);
        return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      }
      assert.deepEqual(request.body, { decisionId: 'deny.real' });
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
    grantId: D1_N6_FIXTURE.grantId,
    tenantId: D1_N6_FIXTURE.tenantId,
    permitCallId: D1_N6_FIXTURE.callId,
    delegatedBy: D1_N6_FIXTURE.delegatedBy,
  }, {
    async query() { throw new Error('sql-must-not-run'); },
    async http() { throw new Error('http-must-not-run'); },
  });
  assert.equal(epoch.ok, true);
  assert.equal(epoch.exitCode, 0);
  assert.equal(epoch.cases[0].ok, false, JSON.stringify(epoch.cases[0]));
  assert.equal(epoch.cases[0].verdict, 'NOT RUN');
  assert.equal(epoch.cases[0].injected, false);
  assert.equal(epoch.cases[0].execution, 'NOT_RUN');
  assert.equal(epoch.cases[0].blockedByFrozenProduct, true);
  assert.equal(epoch.cases[0].legallyReproducible, false);
  assert.equal(epoch.cases[0].ownerAccepted, true);
  assert.equal(epoch.cases[0].ownerAcceptedNotRun, true);
  assert.equal(epoch.cases[0].passForbidden, true);
  assert.equal(epoch.cases[0].ownerDecisionItem, 234);
  assert.equal(epoch.cases[0].ownerDecisionEvent, 'e3456');
  assert.ok(epoch.cases[0].reasons.includes('epoch-stale-not-legally-reproducible'));
  assert.equal(epoch.cases[0].evidence.routePostsDecisionIdOnly, 'governance/src/fleet-v1.ts:1419-1440');
  assert.equal(epoch.cases[0].evidence.epochCheckOnlyForInFlightTargets, 'governance/src/task-run-revocation.ts:360-395');
  assert.equal(epoch.cases[0].evidence.qmsStopHookConsumesMatchingEpoch, 'governance/src/integrations/qms-mcp-server.ts:479-492');
  assert.equal(epoch.cases[0].evidence.secondRevokeDoesNotBumpEpoch, 'governance/src/market/grant.ts:1329-1331');
  assert.equal(seedStatements().some((sql) => /INSERT\s+INTO\s+authorization_decisions/i.test(sql)), false);
  const forged = await runD1Cases({
    ...base,
    only: ['N9-lease-expiry-while-authorized'],
    taskRunId: D1_N9_FIXTURE.taskId,
    sessionId: D1_N9_FIXTURE.sessionId,
    grantId: D1_N9_FIXTURE.grantId,
    tenantId: D1_N9_FIXTURE.tenantId,
    permitCallId: D1_N9_FIXTURE.callId,
    currentEpoch: 3,
  }, {
    async query(spec) {
      if (spec.name === 'decision-before') return { rows: [] };
      if (spec.name === 'decision-after') return { rows: [{ id: 'permit.fake', action: 'qms.tool.invoke', decision: 'PERMIT', request_id: 'server-uuid', source: 'sql-insert', environment: {} }] };
      return queryByName()(spec);
    },
    async http() { return { status: 200, body: { decision: 'PERMIT' }, responseSource: 'governance' }; },
  });
  assert.equal(forged.cases[0].ok, false);
  assert.ok(forged.cases[0].reasons.includes('permit-capture'));
  const n9 = await runD1Cases({
    ...base,
    only: ['N9-lease-expiry-while-authorized'],
    taskRunId: D1_N9_FIXTURE.taskId,
    sessionId: D1_N9_FIXTURE.sessionId,
    tenantId: D1_N9_FIXTURE.tenantId,
  }, {
    query: queryByName(),
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 409, body: { code: 'LEASE_EXPIRED' }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n9.cases[0].ok, true, JSON.stringify(n9.cases[0]));
  const step6 = [...fixtureDeleteStatements(D1_N8_FIXTURE), ...fixtureDeleteStatements(D1_N6_FIXTURE), ...fixtureDeleteStatements(D1_N9_FIXTURE)];
  assert.equal(step6.some((sql) => sql.includes(`'${WRITE_GATE_FIXTURE.sessionId}'`) || sql.includes(`'${QMS_FIXTURE.sessionId}'`)), false);
  const owner = psqlCommand(labOwnerTarget(WAVE2_LAB_DB), n8RenameAway('market_grant'));
  assert.equal(owner.args[owner.args.indexOf('-U') + 1], 'mfg');
  assert.match(owner.args.at(-1), /ALTER TABLE market_grant RENAME TO market_grant__wave2_n8_fault/);
  assert.throws(() => psqlCommand(WAVE2_LAB_DB, n8RenameAway('market_grant')), /db-role/);
  assert.throws(() => n8RenameAway('users'), /sql/);
  const mismatched = await runD1Cases({ ...base, only: ['N8-503-run-grant-store'], sessionId: 'other-session' }, {
    async query() { throw new Error('query'); },
    async http() { throw new Error('http'); },
  });
  assert.equal(mismatched.cases[0].ok, false);
  assert.ok(mismatched.cases[0].reasons.includes('fixture-mismatch'));
});

test('the window seeds fixtures before Step5 and refuses an unbound frozen head', async () => {
  const plan = buildWindowPlan();
  const ids = plan.steps.map((step) => step.id);
  const at = (id) => ids.indexOf(id);
  assert.ok(at('G2-preflight') < at('fixtures-seed'));
  assert.ok(at('fixtures-seed') < at('Step5-matrix'));
  assert.ok(at('Step5-matrix') < at('Step6-dsh'));
  assert.ok(at('Step6-dsh') < at('fixtures-cleanup'));
  assert.ok(at('fixtures-cleanup') < at('fixtures-residue'));
  assert.ok(at('fixtures-residue') < at('teardown'));
  assert.ok(at('teardown') < at('G3-baseline-post'));
  const seed = plan.steps.find((step) => step.id === 'fixtures-seed');
  assert.ok(seed.command.args.includes('--apply'));
  assert.ok(seed.command.args.includes('--i-understand-lab-only'));
  assert.equal(JSON.stringify(seed.command).includes('PGPASSWORD'), false);
  assert.equal(JSON.stringify(plan.steps).includes('10.0.6.185'), false);
  const unbound = evaluateBoundWindowE00(boundE00Record());
  assert.equal(unbound.ok, false);
  assert.ok(unbound.reasons.includes('frozen-head'));
  const stale = evaluateBoundWindowE00(resolveBoundE00({ boundE00: { sourceCommit: HISTORICAL_B1_SOURCE_COMMIT, imageId: null, imageBuild: 'NOT_RUN' } }));
  assert.equal(stale.ok, false);
  assert.ok(stale.reasons.includes('stale-frozen-head'));
  assert.ok(stale.reasons.includes('image-id'));
  const imageId = 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5';
  const bound = resolveBoundE00({
    boundE00: {
      sourceCommit: 'c'.repeat(40),
      sourceTree: 'd'.repeat(40),
      imageRef: `deploy-governance:wave2-lab@${imageId}`,
      imageId,
      imageBuild: 'BOUND',
      contextArchiveSha256: `sha256:${'e'.repeat(64)}`,
      configDigest: `sha256:${'f'.repeat(64)}`,
    },
  });
  assert.equal(evaluateBoundWindowE00(bound).ok, true, evaluateBoundWindowE00(bound).reasons.join(','));
  assert.equal(bound.e00Id, 'E-00-WAVE2-ITEM220-D1');
  assert.equal(bound.replacesProductionImage830ec81c, false);
  assert.equal(bound.status, 'PENDING_AC_FREEZE_REVIEW_AND_B3_PREWINDOW_GO');
  assert.deepEqual(bound.ownerNotRunDecision.acceptedNotRunCases, [
    'N6-node-cached-old-allow-replay',
    'DSH-full-task',
    'N6-old-epoch-decision-409',
  ]);
  const badWhitelist = evaluateBoundWindowE00(resolveBoundE00({
    boundE00: {
      ...bound,
      ownerNotRunDecision: { ...bound.ownerNotRunDecision, acceptedNotRunCases: ['N6-node-cached-old-allow-replay', 'N8-502-b-run-helper', 'DSH-full-task'] },
    },
  }));
  assert.equal(badWhitelist.ok, false);
  assert.ok(badWhitelist.reasons.includes('owner-accepted-cases'));
  const d1CompleteClaim = evaluateBoundWindowE00(resolveBoundE00({
    boundE00: {
      ...bound,
      ownerNotRunDecision: { ...bound.ownerNotRunDecision, d1Complete: true },
    },
  }));
  assert.equal(d1CompleteClaim.ok, false);
  assert.ok(d1CompleteClaim.reasons.includes('d1-complete-claimed'));
  const refused = await runWave2Window({
    understand: true,
    confirm: WAVE2_CONFIRM_VALUE,
    authorization: {
      schema: 'wave2-window-authorization-20261227',
      e00Id: 'E-00-WAVE2-ITEM220-D1',
      status: 'AUTHORIZED_WINDOW',
      labHost: '10.0.6.185',
      zeroProductionWrite: true,
      executionAuthorized: true,
      replacesProductionImage830ec81c: false,
    },
    labMarker: WAVE2_LAB_MARKER,
    onIsolatedLab: true,
    evidenceDir: 'evidence-20261228-wave2-item220-d1-window',
    sessionResourceId: 'dshres.lab',
    runDir: '/tmp/eaagp-wave2-20261228-run',
    authorizationPath: 'window-authorization.json',
    markerPath: 'lab-marker.txt',
    caFile: '/tmp/eaagp-wave2-20261228-run/certs/ca.pem',
    nodeCertFile: '/tmp/eaagp-wave2-20261228-run/certs/node.pem',
    nodeKeyFile: '/tmp/eaagp-wave2-20261228-run/certs/node.key',
    sessionKeysFile: '/tmp/eaagp-wave2-20261228-run/certs/session.pub',
    releaseKeysFile: '/tmp/eaagp-wave2-20261228-run/certs/release.pub',
    caddyPort: '14433',
    nodeId: 'node.lab.182',
    instanceId: 'dsh.lab182.node.lab.182',
    n7TenantId: 'tenant-a',
    n7SessionId: 'sess-n7',
    n7TaskId: 'task-n7',
    n7GrantId: 'grant-n7',
    n7PolicySubject: 'runtime:node:node.lab.182',
    qmsTenantId: 'tenant-a',
    qmsSessionId: QMS_FIXTURE.sessionId,
    qmsTaskId: QMS_FIXTURE.taskId,
    qmsGrantId: QMS_FIXTURE.grantId,
    qmsDelegatedBy: QMS_FIXTURE.delegatedBy,
    qmsCallId: QMS_FIXTURE.callId,
    writeGateTenantId: 'tenant-a',
    writeGateSessionId: WRITE_GATE_FIXTURE.sessionId,
    writeGateTaskId: WRITE_GATE_FIXTURE.taskId,
    writeGateGrantId: WRITE_GATE_FIXTURE.grantId,
    writeGateDelegatedBy: WRITE_GATE_FIXTURE.delegatedBy,
    writeGateCallId: WRITE_GATE_FIXTURE.callId,
    writeGatePolicySubject: WRITE_GATE_FIXTURE.policyResource,
    fixtureSeedScript: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs',
    ...d1WindowFields(),
    expectedQmsActor: QMS_FIXTURE.expectedActor,
    writeGate: { expectedActor: WRITE_GATE_FIXTURE.expectedActor, evidence: { succeededWriteCount: 0, sshInvoked: false, workOrderUnchanged: true } },
  }, { async execute() { throw new Error('ran'); } });
  assert.equal(refused.exitCode, 2);
  assert.ok(refused.reasons.includes('frozen-head'));
  assert.equal(refused.results.every((item) => item.execution === 'NOT_RUN'), true);
});

test('ownerNotRunStamp and judgeOwnerNotRunCase enforce exact 3-item whitelist and disclosure', () => {
  assert.deepEqual(OWNER_ACCEPTED_NOT_RUN_CASES, [
    'N6-node-cached-old-allow-replay',
    'DSH-full-task',
    'N6-old-epoch-decision-409',
  ]);
  assert.equal(OWNER_NOT_RUN_DECISION.item, 234);
  assert.equal(OWNER_NOT_RUN_DECISION.event, 'e3456');
  assert.equal(OWNER_NOT_RUN_DECISION.decidedAt, '2026-12-28T07:48:00+08:00');
  assert.equal(OWNER_NOT_RUN_DECISION.option, 'A');
  assert.equal(OWNER_NOT_RUN_DECISION.n8502Decision.item, 229);
  assert.equal(OWNER_NOT_RUN_DECISION.n8502Decision.event, 'e3362');
  assert.equal(OWNER_NOT_RUN_DECISION.n8502Decision.removedFromWhitelist, true);
  assert.throws(() => ownerNotRunStamp('N8-502-b-run-helper'), /owner-not-run/);
  assert.throws(() => ownerNotRunStamp('N8-503-run-grant-store'), /owner-not-run/);
  const stamp = ownerNotRunStamp('N6-old-epoch-decision-409');
  assert.equal(stamp.verdict, 'NOT RUN');
  assert.equal(stamp.ownerAccepted, true);
  assert.equal(stamp.ownerAcceptedNotRun, true);
  assert.equal(stamp.passForbidden, true);
  assert.equal(stamp.ownerDecisionItem, 234);
  assert.equal(stamp.ownerDecisionEvent, 'e3456');
  const validEpoch = {
    caseId: 'N6-old-epoch-decision-409',
    ok: false,
    injected: false,
    execution: 'NOT_RUN',
    blockedByFrozenProduct: true,
    legallyReproducible: false,
    reasons: ['epoch-stale-not-legally-reproducible'],
    ...stamp,
  };
  assert.equal(judgeOwnerNotRunCase(validEpoch).ok, true);
  for (const defect of [
    { ...validEpoch, verdict: 'PASS' },
    { ...validEpoch, ok: true },
    { ...validEpoch, injected: true },
    { ...validEpoch, execution: 'EXECUTED' },
    { ...validEpoch, blockedByFrozenProduct: false },
    { ...validEpoch, legallyReproducible: true },
    { ...validEpoch, reasons: [] },
    { ...validEpoch, passForbidden: false },
  ]) {
    assert.equal(judgeOwnerNotRunCase(defect).ok, false, JSON.stringify(defect));
  }
  assert.equal(judgeOwnerNotRunCase({ caseId: 'N8-502-b-run-helper', verdict: 'NOT RUN', ownerAccepted: true, ownerAcceptedNotRun: true, passForbidden: true }).ok, false);
});

test('00-e00.json persisted by runWave2Window matches bound E-00 and Owner final decision', async () => {
  const imageId = 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5';
  const written = new Map();
  const result = await runWave2Window({
    understand: true,
    confirm: WAVE2_CONFIRM_VALUE,
    authorization: {
      schema: 'wave2-window-authorization-20261227',
      e00Id: 'E-00-WAVE2-ITEM220-D1',
      status: 'AUTHORIZED_WINDOW',
      labHost: '10.0.6.185',
      zeroProductionWrite: true,
      executionAuthorized: true,
      replacesProductionImage830ec81c: false,
    },
    labMarker: WAVE2_LAB_MARKER,
    onIsolatedLab: true,
    evidenceDir: 'evidence-20261228-wave2-item220-d1-window',
    sessionResourceId: 'dshres.lab',
    runDir: '/tmp/eaagp-wave2-20261228-e00check',
    imageRef: `deploy-governance:wave2-lab@${imageId}`,
    expectedImageDigest: imageId,
    authorizationPath: 'window-authorization.json',
    markerPath: 'lab-marker.txt',
    caFile: '/tmp/eaagp-wave2-20261228-e00check/certs/ca.pem',
    nodeCertFile: '/tmp/eaagp-wave2-20261228-e00check/certs/node.pem',
    nodeKeyFile: '/tmp/eaagp-wave2-20261228-e00check/certs/node.key',
    sessionKeysFile: '/tmp/eaagp-wave2-20261228-e00check/certs/session.pub',
    releaseKeysFile: '/tmp/eaagp-wave2-20261228-e00check/certs/release.pub',
    caddyPort: '14433',
    nodeId: 'node.lab.182',
    instanceId: 'dsh.lab182.node.lab.182',
    n7TenantId: 'tenant-a',
    n7SessionId: 'sess-n7',
    n7TaskId: 'task-n7',
    n7GrantId: 'grant-n7',
    n7PolicySubject: 'runtime:node:node.lab.182',
    qmsTenantId: 'tenant-a',
    qmsSessionId: QMS_FIXTURE.sessionId,
    qmsTaskId: QMS_FIXTURE.taskId,
    qmsGrantId: QMS_FIXTURE.grantId,
    qmsDelegatedBy: QMS_FIXTURE.delegatedBy,
    qmsCallId: QMS_FIXTURE.callId,
    writeGateTenantId: 'tenant-a',
    writeGateSessionId: WRITE_GATE_FIXTURE.sessionId,
    writeGateTaskId: WRITE_GATE_FIXTURE.taskId,
    writeGateGrantId: WRITE_GATE_FIXTURE.grantId,
    writeGateDelegatedBy: WRITE_GATE_FIXTURE.delegatedBy,
    writeGateCallId: WRITE_GATE_FIXTURE.callId,
    writeGatePolicySubject: WRITE_GATE_FIXTURE.policyResource,
    fixtureSeedScript: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs',
    ...d1WindowFields(),
    boundE00: {
      sourceCommit: 'c'.repeat(40),
      sourceTree: 'd'.repeat(40),
      imageRef: `deploy-governance:wave2-lab@${imageId}`,
      imageId,
      imageBuild: 'BOUND',
      contextArchiveSha256: `sha256:${'e'.repeat(64)}`,
      configDigest: `sha256:${'f'.repeat(64)}`,
    },
    expectedQmsActor: QMS_FIXTURE.expectedActor,
    writeGate: { expectedActor: WRITE_GATE_FIXTURE.expectedActor, evidence: { succeededWriteCount: 0, sshInvoked: false, workOrderUnchanged: true } },
  }, {
    async execute() { return { status: 1, stdout: '' }; },
    async probeTcp() { return { ok: true, open: false }; },
    async http() { return { status: 200, body: '' }; },
    async readText() { return 'SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n'; },
    async readTextFiles(files) { return files.map((file) => ({ path: file, text: 'ok\n' })); },
    async writeConfig() { return { mode: 0o600 }; },
    async cleanupDir() { return { ok: true, removed: true, verifiedAbsent: true }; },
    async writeEvidence(name, text) { written.set(name, text); },
  });
  assert.equal(result.executionAuthorized, true);
  const e00 = JSON.parse(written.get('00-e00.json'));
  assert.equal(evaluateBoundWindowE00(e00).ok, true, evaluateBoundWindowE00(e00).reasons.join(','));
  assert.equal(e00.imageId, imageId);
  assert.equal(e00.contextArchivePrefix, '7ab03c75');
  assert.equal(e00.status, 'PENDING_AC_FREEZE_REVIEW_AND_B3_PREWINDOW_GO');
  assert.equal(e00.windowStarted, false);
  assert.equal(e00.ownerNotRunDecision.item, 234);
  assert.equal(e00.ownerNotRunDecision.event, 'e3456');
  assert.equal(e00.ownerNotRunDecision.option, 'A');
  assert.equal(e00.ownerNotRunDecision.n8502DecisionEvent, 'e3362');
  assert.equal(e00.ownerNotRunDecision.d1Complete, false);
  assert.deepEqual(e00.ownerNotRunDecision.acceptedNotRunCases, [
    'N6-node-cached-old-allow-replay',
    'DSH-full-task',
    'N6-old-epoch-decision-409',
  ]);
});

test('D1 plan N9 SQL matches market_lease execution, governance error envelopes parse, and E-00 has no stale imageBuild NOT RUN text', async () => {
  assert.ok(FORBIDDEN_STALE_PHRASES.includes('构建本身仍是 B-2，imageBuild 保持 NOT RUN'));
  assert.ok(FORBIDDEN_STALE_PHRASES.includes('镜像构建保持 NOT RUN'));
  const plan = buildD1Plan();
  const expiryPlan = plan.cases.find((item) => item.caseId === 'N9-lease-expiry-while-authorized');
  const genPlan = plan.cases.find((item) => item.caseId === 'N9-lease-stale-generation-while-authorized');
  assert.equal(expiryPlan.sql, n9InjectSql('expiry', D1_N9_FIXTURE.taskId, D1_N9_FIXTURE.sessionId));
  assert.equal(genPlan.sql, n9InjectSql('stale-generation', D1_N9_FIXTURE.taskId, D1_N9_FIXTURE.sessionId));
  assert.equal(expiryPlan.fault.table, 'market_lease');
  assert.equal(genPlan.fault.table, 'market_lease');
  assert.equal(/UPDATE\s+task_run_lease_binding/i.test(JSON.stringify(plan.cases)), false);
  const executedSql = [];
  const res = await runD1Cases({
    understand: true,
    confirm: WAVE2_CONFIRM_VALUE,
    authorization: {
      schema: 'wave2-window-authorization-20261227',
      e00Id: 'E-00-WAVE2-ITEM220-D1',
      status: 'AUTHORIZED_WINDOW',
      labHost: '10.0.6.185',
      zeroProductionWrite: true,
      executionAuthorized: true,
      replacesProductionImage830ec81c: false,
    },
    labMarker: WAVE2_LAB_MARKER,
    onIsolatedLab: true,
    evidenceDir: 'evidence-20261228-wave2-item220-d1-window',
    db: WAVE2_LAB_DB,
    only: ['N8-503-b-decision-store', 'N9-lease-expiry-while-authorized'],
  }, {
    async query(spec) {
      executedSql.push(spec.sql);
      return queryByName()(spec);
    },
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      if (request.url.includes('/authorization-decision')) {
        return {
          status: 503,
          body: { error: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', message: 'authorization decision store is unavailable', details: { reason: 'DECISION_STORE_UNAVAILABLE' } } },
          requestUrl: request.url,
          responseSource: 'governance',
        };
      }
      return {
        status: 409,
        body: { error: { code: 'LEASE_EXPIRED', message: 'session lease has expired', details: { leaseId: D1_N9_FIXTURE.leaseId, leaseStatus: 'ACTIVE' } } },
        requestUrl: request.url,
        responseSource: 'governance',
      };
    },
  });
  assert.equal(res.ok, true, JSON.stringify(res.cases));
  const decisionCase = res.cases.find((item) => item.caseId === 'N8-503-b-decision-store');
  assert.equal(decisionCase.ok, true);
  assert.equal(decisionCase.detailReason, 'DECISION_STORE_UNAVAILABLE');
  const n9Case = res.cases.find((item) => item.caseId === 'N9-lease-expiry-while-authorized');
  assert.equal(n9Case.ok, true);
  assert.equal(n9Case.status, 409);
  assert.equal(n9Case.bindingActive, true);
  assert.equal(n9Case.leaseRestored, true);
  assert.ok(executedSql.includes(expiryPlan.sql));
});

function cleanOfflineEnv() {
  const env = { ...process.env };
  delete env.WAVE2_WINDOW_CONFIRM;
  delete env.LAB_PG_PASSWORD;
  delete env.PGPASSWORD;
  return env;
}

function parseLeadingJsonLine(stdout) {
  const line = String(stdout ?? '').split(/\r?\n/).find((item) => item.trim().startsWith('{'));
  assert.ok(line, `expected JSON line in stdout: ${stdout}`);
  return JSON.parse(line);
}

test('wave2-b3-fixtures CLI direct entry runs offline without circular-init ReferenceError', () => {
  const script = '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs';
  const env = cleanOfflineEnv();
  const cases = [
    ['--i-understand-lab-only'],
    ['--cleanup-all', '--i-understand-lab-only'],
    ['--verify-residue', '--i-understand-lab-only'],
    ['--apply', '--i-understand-lab-only'],
  ];
  for (const args of cases) {
    const res = spawnSync(process.execPath, [script, ...args], { cwd: root, env, encoding: 'utf8' });
    assert.equal(res.status, 0, `${args.join(' ')} failed: ${res.stderr}`);
    assert.equal(res.stderr, '', `${args.join(' ')} unexpected stderr: ${res.stderr}`);
    assert.equal(/ReferenceError/.test(`${res.stdout}\n${res.stderr}`), false);
    assert.match(res.stdout, /^WAVE2_B3_FIXTURE_NOT_RUN$/m);
    const plan = parseLeadingJsonLine(res.stdout);
    assert.equal(plan.schema, 'wave2-b3-fixture-plan-20261228');
    assert.equal(plan.runStatus, 'NOT RUN');
    assert.equal(plan.executionAuthorized, false);
    assert.equal(plan.forgedDecision, false);
    assert.equal(plan.ok, true);
  }
  const help = spawnSync(process.execPath, [script, '--help'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(help.status, 2, `expected refusal exit 2 for --help, got ${help.status}`);
  assert.equal(/ReferenceError/.test(`${help.stdout}\n${help.stderr}`), false);
  assert.match(help.stderr, /WAVE2_B3_FIXTURE_REFUSED unknown option --help/);
});

test('AUTHORIZED_STRINGS static D1 field list matches d1WindowFields and fixtures-seed command runs safely offline', () => {
  const runtimeKeys = Object.keys(d1WindowFields());
  assert.deepEqual(D1_WINDOW_FIELD_NAMES, runtimeKeys);
  assert.equal(runtimeKeys.length, 25);
  for (const key of runtimeKeys) {
    assert.ok(AUTHORIZED_STRINGS.includes(key), `missing ${key} in AUTHORIZED_STRINGS`);
  }
  assert.deepEqual(AUTHORIZED_STRINGS.slice(-runtimeKeys.length), runtimeKeys);

  const env = cleanOfflineEnv();
  const importProbe = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      [
        "import * as fixtures from './.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs';",
        "import * as gate from './.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';",
        'console.log(JSON.stringify({ runtime: Object.keys(fixtures.d1WindowFields()), staticList: gate.D1_WINDOW_FIELD_NAMES, authTail: gate.AUTHORIZED_STRINGS.slice(-gate.D1_WINDOW_FIELD_NAMES.length) }));',
      ].join(' '),
    ],
    { cwd: root, env, encoding: 'utf8' },
  );
  assert.equal(importProbe.status, 0, importProbe.stderr);
  assert.equal(/ReferenceError/.test(`${importProbe.stdout}\n${importProbe.stderr}`), false);
  const imported = JSON.parse(importProbe.stdout.trim());
  assert.deepEqual(imported.staticList, imported.runtime);
  assert.deepEqual(imported.authTail, imported.runtime);

  const plan = buildWindowPlan();
  const seed = plan.steps.find((step) => step.id === 'fixtures-seed');
  assert.ok(seed);
  assert.equal(seed.command.file, process.execPath);
  assert.deepEqual(seed.command.args, [
    '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs',
    '--apply',
    '--i-understand-lab-only',
    '--evidence',
    '07a-fixtures-seed.json',
  ]);
  assert.equal(seed.command.env.WAVE2_WINDOW_CONFIRM, '');

  for (const stepId of ['fixtures-seed', 'fixtures-cleanup', 'fixtures-residue']) {
    const step = plan.steps.find((item) => item.id === stepId);
    assert.ok(step, stepId);
    const ran = spawnSync(step.command.file, step.command.args, {
      cwd: root,
      env: { ...env, ...step.command.env },
      encoding: 'utf8',
    });
    assert.equal(ran.status, 0, `${stepId} stderr: ${ran.stderr}`);
    assert.equal(/ReferenceError/.test(`${ran.stdout}\n${ran.stderr}`), false);
    assert.match(ran.stdout, /^WAVE2_B3_FIXTURE_NOT_RUN$/m);
    const parsed = parseLeadingJsonLine(ran.stdout);
    assert.equal(parsed.runStatus, 'NOT RUN');
    assert.equal(parsed.executionAuthorized, false);
  }
});

test('other wave2 CLI entrypoints stay offline safe with exit 0 and no ReferenceError', () => {
  const env = cleanOfflineEnv();
  const entrypoints = [
    { script: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs', args: ['--dry-run'], marker: /^WAVE2_D1_NOT_RUN$/m },
    { script: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/item220-matrix-hook.mjs', args: ['--dry-run'], marker: /^ITEM220_NOT_RUN$/m },
    { script: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/run-wave2-window.mjs', args: ['--dry-run'], marker: /^WAVE2_WINDOW_NOT_RUN$/m },
    { script: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/run-wave2-window.mjs', args: ['--help'], marker: /usage: node run-wave2-window\.mjs/ },
    { script: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-freeze.mjs', args: [], marker: /^WAVE2_B2_FREEZE_NOT_RUN$/m },
    { script: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-host-plan.mjs', args: [], marker: /^WAVE2_B2_HOST_NOT_RUN$/m },
  ];
  for (const item of entrypoints) {
    const res = spawnSync(process.execPath, [item.script, ...item.args], { cwd: root, env, encoding: 'utf8' });
    assert.equal(res.status, 0, `${item.script} ${item.args.join(' ')} failed: ${res.stderr}`);
    assert.equal(res.stderr, '', `${item.script} unexpected stderr: ${res.stderr}`);
    assert.equal(/ReferenceError/.test(`${res.stdout}\n${res.stderr}`), false);
    assert.match(res.stdout, item.marker);
  }
});
