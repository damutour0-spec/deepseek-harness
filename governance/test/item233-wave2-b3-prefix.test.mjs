import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { labOwnerTarget, n8RenameAway, psqlCommand, runD1Cases } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import { buildWindowPlan, runWave2Window } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';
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
import { HISTORICAL_B1_SOURCE_COMMIT, boundE00Record, evaluateBoundWindowE00, resolveBoundE00, validateE00Document } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-e00-draft.mjs';
import { evaluateQmsRuntimeActorCase, evaluateErpWriteGateRuntimeActorCase } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';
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
    if (spec.name === 'n9-save') return { rows: [{ generation: 4, lease_generation: 4, expires_at: '2026-12-27T13:48:55Z' }] };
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
  let epochHttp = 0;
  const epoch = await runD1Cases({
    ...base,
    only: ['N6-old-epoch-decision-409'],
    taskRunId: D1_N6_FIXTURE.taskId,
    sessionId: D1_N6_FIXTURE.sessionId,
    grantId: D1_N6_FIXTURE.grantId,
    tenantId: D1_N6_FIXTURE.tenantId,
    permitCallId: D1_N6_FIXTURE.callId,
    delegatedBy: D1_N6_FIXTURE.delegatedBy,
    currentEpoch: 3,
  }, {
    query: queryByName(),
    async http(request) {
      epochHttp += 1;
      assert.equal(String(request.url).startsWith('https://localhost:14433/'), true);
      if (epochHttp === 1) return { status: 200, body: { decision: 'PERMIT' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 409, body: { code: 'AUTHORIZATION_DECISION_EPOCH_STALE' }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(epoch.cases[0].ok, false, JSON.stringify(epoch.cases[0]));
  assert.equal(epoch.cases[0].verdict, 'NOT RUN');
  assert.ok(epoch.cases[0].reasons.includes('epoch-stale-not-legally-reproducible'));
  assert.equal(epochHttp, 0);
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
