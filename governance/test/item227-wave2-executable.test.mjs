import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildD1Plan, n8SnapshotSql, n9InjectSql, parsePsqlTuples, psqlCommand, runD1Cases } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import {
  assertCleanupPath,
  assertCommandAllowed,
  buildExecutedProof,
  buildWindowPlan,
  runWave2Window,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';
import { judgeRetainedObservation, runItem220Hook } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/item220-matrix-hook.mjs';
import { WAVE2_GATES } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-contracts.mjs';
import { RETAINED_EXECUTABLE_CASES } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';
import { d1WindowFields } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs';
import { WAVE2_CONFIRM_VALUE, WAVE2_LAB_DB, WAVE2_LAB_MARKER } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-reuse-manifest.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const actor = Object.freeze({
  runtimeIdentity: 'runtime:node:node.lab.wave2',
  tenantId: 'tenant-n7',
  sessionId: 'sess-n7',
  taskId: 'task-n7',
  grantId: 'grant-n7',
  delegatedBy: 'wave2-b3-principal',
});
const writeActor = Object.freeze({ ...actor, runtimeIdentity: 'runtime:node:node.lab.wave2.write-gate', tenantId: 'tenant-write', sessionId: 'sess-write', taskId: 'task-write', grantId: 'grant-write' });
const warm = Object.freeze({
  adapterMode: 'real', production: false, deploymentEnv: 'lab', mockAllowed: true, runtime: 'initialized',
  backend: 'oracle-db', writeBackend: 'ssh-program', sshHostKeyPinned: false,
});
const authorization = Object.freeze({
  schema: 'wave2-window-authorization-20261227',
  e00Id: 'E-00-WAVE2-ITEM220-D1',
  status: 'AUTHORIZED_WINDOW',
  labHost: '10.0.6.185',
  zeroProductionWrite: true,
  executionAuthorized: true,
  replacesProductionImage830ec81c: false,
});

function gateInput(extra = {}) {
  return {
    understand: true,
    confirm: WAVE2_CONFIRM_VALUE,
    authorization,
    labMarker: WAVE2_LAB_MARKER,
    onIsolatedLab: true,
    evidenceDir: 'evidence-20261227-wave2-item220-d1-window',
    sessionResourceId: 'dshres.lab',
    runDir: '/tmp/eaagp-wave2-20261227-lab182-run',
    authorizationPath: 'window-authorization.json',
    markerPath: 'lab-marker.txt',
    caFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/ca.pem',
    nodeCertFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.pem',
    nodeKeyFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.key',
    sessionKeysFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/session.pub',
    releaseKeysFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/release.pub',
    caddyPort: '14433',
    // Compatibility fixture. The window default is node.lab.182; these actor names stay explicit.
    nodeId: 'node.lab.wave2',
    instanceId: 'dsh.lab.wave2.node',
    n7TenantId: 'tenant-n7',
    writeGateTenantId: 'tenant-write',
    qmsTenantId: 'tenant-n7',
    n7SessionId: 'sess-n7',
    n7TaskId: 'task-n7',
    n7GrantId: 'grant-n7',
    n7PolicySubject: 'runtime:node:node.lab.wave2',
    qmsSessionId: 'sess-n7',
    qmsTaskId: 'task-n7',
    qmsGrantId: 'grant-n7',
    qmsDelegatedBy: 'wave2-b3-principal',
    qmsCallId: 'wave2-qms-call',
    writeGateSessionId: 'sess-write',
    writeGateTaskId: 'task-write',
    writeGateGrantId: 'grant-write',
    writeGateDelegatedBy: 'wave2-b3-principal',
    writeGateCallId: 'wave2-write-call',
    writeGatePolicySubject: 'runtime:node:node.lab.wave2.write-gate',
    fixtureSeedScript: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs',
    ...d1WindowFields(),
    boundE00: {
      sourceCommit: 'c'.repeat(40),
      sourceTree: 'd'.repeat(40),
      imageRef: 'deploy-governance:wave2-lab@sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5',
      imageId: 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5',
      imageBuild: 'BOUND',
      contextArchiveSha256: `sha256:${'e'.repeat(64)}`,
      configDigest: `sha256:${'f'.repeat(64)}`,
    },
    expectedQmsActor: actor,
    writeGate: {
      expectedActor: writeActor,
      evidence: { succeededWriteCount: 0, sshInvoked: false, workOrderUnchanged: true },
    },
    ...extra,
  };
}

function evidenceName(command) {
  const args = command.args.map(String);
  const script = args[0] ?? '';
  if (script.endsWith('baseline-prod-readonly.mjs')) {
    const phase = args[args.indexOf('--phase') + 1];
    if (phase === 'pre') return '01-g1-baseline-pre.json';
    if (phase === 'mid') return '05-g2-baseline-mid.json';
    if (phase === 'post') return '11-g3-baseline-post.json';
  }
  if (script.endsWith('preregister-lab182-node.mjs')) return '06-step4a-preregister.json';
  if (script.endsWith('preflight-item182.mjs')) return '05-g2-preflight.json';
  if (script.endsWith('item220-matrix-hook.mjs')) return '08-step5-matrix.json';
  if (script.endsWith('d1-injection.mjs')) return '09-step6-dsh.json';
  if (script.endsWith('wave2-b3-fixtures.mjs')) return args[args.indexOf('--evidence') + 1];
  if (script.endsWith('node-agent.mjs')) return '07-step4b-node-agent.json';
  return 'evidence.json';
}

function executedChild(command) {
  const args = command.args.map(String);
  if (args[0] === 'image' || args[1] === 'inspect') return null;
  if (args[0] === 'compose') return { status: 0, stdout: 'ok\n' };
  const evidence = evidenceName(command);
  const agent = args[0].endsWith('node-agent.mjs')
    ? { pid: 42, ritReady: true, mtlsEnrolled: true, heartbeat: true, degraded: false, status421: false, status401: false }
    : undefined;
  return { status: 0, stdout: buildExecutedProof(evidence, { evidence, ok: true }, agent ? { agent } : {}) };
}

function windowDeps(execute) {
  return {
    async execute(command) { return execute(command); },
    async probeTcp(spec) {
      if (spec.expect === 'closed') return { ok: true, open: false };
      return { ok: true, open: true };
    },
    async http(request) { return { status: 200, body: '', request }; },
    async readText() { return 'SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n'; },
    async readTextFiles(files) { return files.map((file) => ({ path: file, text: 'ok\n' })); },
    async writeEvidence() { return null; },
    async writeConfig() { return { mode: 0o600 }; },
  };
}

test('dry-run prints the real command plan and does not execute it', async () => {
  let spawned = false;
  const result = await runWave2Window({ evidenceDir: 'evidence-20261227-wave2-item220-d1-window' }, windowDeps(() => { spawned = true; return { status: 0, stdout: '' }; }));
  assert.equal(spawned, false);
  assert.equal(result.runStatus, 'NOT RUN');
  assert.equal(result.executionAuthorized, false);
  assert.equal(result.exitCode, 0);
  const ids = result.plan.steps.map((step) => step.id);
  let previous = -1;
  for (const gate of WAVE2_GATES) {
    const at = ids.indexOf(gate);
    assert.ok(at > previous, gate);
    previous = at;
  }
  assert.ok(ids.includes('G2-baseline-mid'));
  const blob = JSON.stringify(result.plan.steps);
  assert.match(blob, /preregister-lab182-node\.mjs/);
  assert.match(blob, /https:\/\/localhost:14433\/healthz/);
  assert.equal(blob.includes('10.0.6.185'), false);
  assert.equal(/\bssh\b/.test(blob), false);
  assert.equal(result.plan.imageBuild, 'BOUND');
  assert.equal(result.plan.imageId, 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5');
  assert.equal(result.results.some((item) => item.verdict === 'PASS'), false);
  assert.match(blob, /lab-postgres/);
  assert.match(blob, /lab-governance/);
  assert.match(blob, /--i-understand-lab-only/);
  assert.match(blob, /--window-authorization/);
});

test('confirm without the lab host or a bad command is refused before execution', async () => {
  let spawned = false;
  const deps = windowDeps(() => { spawned = true; return { status: 0, stdout: '' }; });
  const missing = await runWave2Window(gateInput({ authorization: null }), { ...deps, listInterfaces() { return { eth0: [{ address: '10.0.6.185' }] }; } });
  assert.equal(missing.exitCode, 2);
  assert.equal(spawned, false);
  const remote = await runWave2Window(gateInput(), { ...deps, listInterfaces() { return { eth0: [{ address: '127.0.0.1' }] }; } });
  assert.deepEqual(remote.reasons, ['not-on-isolated-lab']);
  assert.equal(spawned, false);
  assert.equal(assertCleanupPath('/tmp/eaagp-lab182-old').ok, false);
  assert.equal(assertCleanupPath('/tmp/eaagp-wave2-20261227-run').ok, true);
  assert.throws(() => assertCommandAllowed({ file: 'ssh', args: ['root@lab'] }), /forbidden-target/);
  assert.throws(() => assertCommandAllowed({ file: 'docker', args: ['build', '.'] }), /docker-mutation/);
  assert.throws(() => assertCommandAllowed({ file: 'docker', args: ['compose', '-p', 'deploy', 'up'] }), /docker-project/);
  const inspect = assertCommandAllowed({ file: 'docker', args: ['image', 'inspect', 'deploy-governance:wave2-lab-NOTRUN'] });
  assert.equal(inspect.ok, true);
  const psql = psqlCommand(WAVE2_LAB_DB, "SELECT status FROM task_run WHERE id = 'task.lab'");
  assert.equal(assertCommandAllowed(psql).kind, 'psql');
  assert.throws(() => psqlCommand({ ...WAVE2_LAB_DB, database: 'mfg_governance' }, 'SELECT 1 FROM task_run'), /db-name/);
});

test('an authorized window runs steps in order and a failed step still cleans up', async () => {
  const seen = [];
  const digest = `sha256:${'a'.repeat(64)}`;
  const ok = await runWave2Window(gateInput({ imageRef: 'deploy-governance:wave2-lab', expectedImageDigest: digest }), windowDeps((command) => {
    seen.push(command.args[0]);
    if (command.args[0] === 'image' || command.args[1] === 'inspect') return { status: 0, stdout: `${digest}\n` };
    return executedChild(command);
  }));
  assert.equal(ok.exitCode, 0, JSON.stringify(ok.results));
  assert.equal(ok.executionAuthorized, true);
  const step5 = ok.plan.steps.find((step) => step.id === 'Step5-matrix');
  assert.ok(step5.command.args.includes('window-authorization.json'));
  assert.ok(step5.command.args.includes('lab-marker.txt'));
  const step4 = ok.plan.steps.find((step) => step.id === 'Step4b-node-agent').actions[1].command;
  assert.equal(step4.env.SESSION_RESOURCE_ID, 'dshres.lab');
  assert.equal(step4.env.RIT_RESOURCE_ID, 'dshres.lab');
  assert.equal(step4.env.MTLS_CA_FILE, gateInput().caFile);
  assert.equal(step4.logPath, '/tmp/eaagp-wave2-20261227-lab182-run/node-agent/node-agent.log');
  assert.equal(ok.plan.steps.find((step) => step.id === 'Step3a-d6-localhost').actions[1].request.caFile, gateInput().caFile);
  assert.equal(ok.plan.windowConfig.n7TenantId, 'tenant-n7');
  assert.deepEqual(ok.results.map((item) => item.verdict), ok.results.map(() => 'PASS'));
  assert.ok(seen.some((item) => String(item).endsWith('preregister-lab182-node.mjs')));
  const calls = [];
  const failed = await runWave2Window(gateInput(), windowDeps((command) => {
    calls.push(command.args.at(-1));
    if (calls.length === 1) return { status: 1, stdout: '' };
    return executedChild(command) ?? { status: 0, stdout: 'ok\n' };
  }));
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.results[0].verdict, 'FAIL');
  assert.ok(failed.results.some((item) => item.id === 'teardown' && item.execution === 'EXECUTED'));
  assert.ok(failed.results.some((item) => item.id === 'Step5-matrix' && item.execution === 'SKIPPED'));
});

function n502Catalog(armed) {
  const taskConstraints = armed ? 'task_run_pkey,wave2_n8502_block_termination' : 'task_run_pkey';
  return [
    { table_name: 'authz_log', owner: 'mfg', columns: '5', constraints: 'authz_log_pkey', indexes: 'authz_log_pkey', acl: 'SELECT:eaagp_app' },
    { table_name: 'authorization_decisions', owner: 'mfg', columns: '8', constraints: 'authorization_decisions_pkey', indexes: 'authorization_decisions_pkey', acl: 'SELECT:eaagp_app' },
    { table_name: 'market_grant', owner: 'mfg', columns: '8', constraints: 'market_grant_pkey', indexes: 'market_grant_pkey', acl: 'SELECT:eaagp_app' },
    { table_name: 'market_lease', owner: 'mfg', columns: '8', constraints: 'market_lease_pkey', indexes: 'market_lease_pkey', acl: 'SELECT:eaagp_app' },
    { table_name: 'market_session', owner: 'mfg', columns: '8', constraints: 'market_session_pkey', indexes: 'market_session_pkey', acl: 'SELECT:eaagp_app' },
    { table_name: 'outbox_events', owner: 'mfg', columns: '5', constraints: 'outbox_events_pkey', indexes: 'outbox_events_pkey', acl: 'SELECT:eaagp_app' },
    { table_name: 'task_run', owner: 'mfg', columns: '20', constraints: taskConstraints, indexes: 'task_run_pkey', acl: 'SELECT:eaagp_app' },
  ];
}

function n502Body(decisionId) {
  return {
    code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
    details: {
      decisionId,
      sessionId: 'wave2-b3-d1-n502-session',
      retryable: true,
      sessionTerminated: true,
      leaseRevoked: true,
      runSubmission: { transport: 'in_process_helper', submitted: [], failed: [{ code: '23514', message: 'new row violates check constraint "wave2_n8502_block_termination"' }] },
    },
  };
}

function n502ControlBody() {
  return { ok: true, session: { afterStatus: 'TERMINATED', changed: true }, leases: [{ afterStatus: 'REVOKED', changed: true }], runSubmission: { ok: true, transport: 'in_process_helper', submitted: [{ toStatus: 'TERMINATION_REQUESTED', changed: true }], failed: [] } };
}

function n502RetryBody() {
  return { ok: true, session: { afterStatus: 'TERMINATED', changed: false }, leases: [{ afterStatus: 'REVOKED', changed: false }], runSubmission: { ok: true, transport: 'in_process_helper', submitted: [{ toStatus: 'TERMINATION_REQUESTED', changed: true }], failed: [] } };
}

function queryByName(names) {
  const calls = [];
  return {
    calls,
    async query(spec) {
      calls.push(spec.name);
      if (spec.name === 'n8-rename-back' && names.failCleanup) throw Object.assign(new Error('cleanup'), { code: 'cleanup' });
      if (spec.name === 'n502-catalog-before') return { rows: n502Catalog(false) };
      if (spec.name === 'n502-catalog-fault') return { rows: names.noConstraint ? n502Catalog(false) : n502Catalog(true) };
      if (spec.name === 'n502-catalog-after') return { rows: names.badRestore ? n502Catalog(false).map((row) => ({ ...row, owner: 'postgres' })) : n502Catalog(false) };
      if (spec.name === 'n502-neighbors-before' || spec.name === 'n502-neighbors-after') {
        return { rows: [{ rel: 'task_run', n: '6', digest: names.damage && spec.name === 'n502-neighbors-after' ? 'changed' : 'stable' }] };
      }
      if (spec.name === 'n502c-session') return { rows: [{ status: 'TERMINATED' }] };
      if (spec.name === 'n502c-lease') return { rows: [{ status: 'REVOKED' }] };
      if (spec.name === 'n502c-task') return { rows: [{ status: 'TERMINATION_REQUESTED' }] };
      if (spec.name === 'n502-audit-before' || spec.name === 'n502-outbox-before') return { rows: [{ n: '0', event: '', event_type: '' }] };
      if (spec.name === 'n502-audit-after') return { rows: [{ n: '1', event: 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED' }] };
      if (spec.name === 'n502-audit-retry') return { rows: [{ n: names.duplicateAudit ? '2' : '1', event: 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED' }] };
      if (spec.name === 'n502-outbox-after' || spec.name === 'n502-outbox-retry') return { rows: [{ n: '1', event_type: 'market.session.terminated.v1' }] };
      if (spec.name === 'n502-grant') return { rows: [{ status: 'REVOKED' }] };
      if (spec.name === 'n502-decision') return { rows: [{ id: 'deny.real' }] };
      if (spec.name === 'n502-session' || spec.name === 'n502-session-retry') return { rows: [{ status: names.sessionOpen ? 'READY' : 'TERMINATED' }] };
      if (spec.name === 'n502-lease' || spec.name === 'n502-lease-retry') return { rows: [{ status: 'REVOKED' }] };
      if (spec.name === 'n502-task-retry') return { rows: [{ status: 'TERMINATION_REQUESTED' }] };
      if (spec.name === 'n6-before') return { rows: [{ id: 'permit.old', decision: 'PERMIT' }], succeeded: 1 };
      if (spec.name === 'n6-after') return { rows: [{ id: 'permit.old', decision: 'PERMIT' }], succeeded: 1 };
      if (spec.name === 'decision-before') return { rows: [] };
      if (spec.name === 'decision-after') {
        if (names.denyAuth) return { rows: [] };
        const deny = spec.sql.includes("decision = 'DENY'");
        const sessionId = /environment->>'sessionId' = '([^']+)'/.exec(spec.sql)?.[1] ?? 'wave2-b3-d1-n8-session';
        const taskRunId = /environment->>'taskRunId' = '([^']+)'/.exec(spec.sql)?.[1] ?? 'wave2-b3-d1-n8-task';
        const grantId = /environment->>'grantId' = '([^']+)'/.exec(spec.sql)?.[1] ?? 'wave2-b3-d1-n8-grant';
        return {
          rows: [{
            id: deny ? 'deny.real' : 'permit.real',
            action: 'qms.tool.invoke',
            decision: deny ? 'DENY' : 'PERMIT',
            reason: deny ? 'GRANT_REVOKED' : 'EXPLICIT_ALLOW',
            request_id: 'server-uuid',
            environment: {
              policyId: deny ? 'pol.grant.revoked.stop' : null,
              reasonCode: deny ? 'GRANT_REVOKED' : 'EXPLICIT_ALLOW',
              sessionId,
              taskRunId,
              grantId,
              runtimeActor: { runtimeIdentity: 'runtime:node:node.lab.182', tenantId: 'tenant-a', sessionId, taskId: taskRunId, grantId, delegatedBy: 'wave2-b3-principal' },
            },
          }],
        };
      }
      if (spec.name === 'stop-defer-snapshot-before' || spec.name === 'stop-defer-snapshot-after') {
        return { rows: [{ table_name: 'market_session', owner: 'mfg', columns: '8', rowcount: '1', constraints: 'market_session_pkey' }] };
      }
      if (spec.name === 'n502-lease-snapshot-before' || spec.name === 'n502-lease-snapshot-after') {
        return { rows: [{ table_name: 'market_lease', owner: 'mfg', columns: '8', rowcount: '1' }] };
      }
      if (spec.name === 'n502-session') return { rows: [{ status: 'TERMINATED' }] };
      if (spec.name === 'n502-lease') return { rows: [{ status: 'REVOKED' }] };
      if (spec.name === 'n502-audit') return { rows: [{ event: 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED' }] };
      if (spec.name === 'n502-task-before' || spec.name === 'n502-task-after') return { rows: [{ status: names.taskCompleted ? 'COMPLETED' : 'RUNNING' }] };
      if (spec.name === 'n8-snapshot-before' || spec.name === 'n8-snapshot-after') {
        const table = spec.sql.includes("relname = 'authorization_decisions'") ? 'authorization_decisions' : 'market_grant';
        const acl = names.n8AclDrift && spec.name === 'n8-snapshot-after' ? 'eaagp_app:DELETE' : 'eaagp_app:SELECT';
        return { rows: [{ table_name: table, owner: 'mfg', columns: '8', rowcount: '1', constraints: `${table}_pkey`, indexes: `${table}_pkey`, acl }] };
      }
      if (spec.name === 'permit-before' || spec.name === 'permit-after') return { rows: [{ id: 'permit.old', decision: 'PERMIT' }] };
      if (spec.name === 'n9-auth') return { rows: names.denyAuth ? [] : [{ decision: 'PERMIT' }] };
      if (spec.name === 'n9-save') return { rows: [{ expires_at: '2026-12-27T00:00:00Z', generation: 4, lease_generation: 4 }] };
      if (spec.name === 'n9-restore-verify') return { rows: [{ expires_at: names.n9BadRestore ? '2020-01-01T00:00:00Z' : '2026-12-27T00:00:00Z', lease_generation: names.n9BadRestore ? 99 : 4 }] };
      if (spec.name === 'n9-binding-before' || spec.name === 'n9-binding-after') {
        return { rows: [{ status: names.bindingReleased && spec.name === 'n9-binding-after' ? 'RELEASED' : 'ACTIVE', lease_generation: '4' }] };
      }
      if (spec.name === 'n9-audit-before' || spec.name === 'n9-audit-after') return { rows: [{ n: '0' }] };
      if (spec.name === 'n9-status') return { rows: [{ status: names.completed ? 'COMPLETED' : 'RUNNING' }] };
      return { rows: [{ status: 'RUNNING' }] };
    },
  };
}

test('D1 injection covers pass, fail, cleanup, and non-lab refusal', async () => {
  const quiet = queryByName({});
  let httpCalls = 0;
  const dry = await runD1Cases({}, { query() { throw new Error('called'); } });
  assert.equal(dry.runStatus, 'NOT RUN');
  assert.equal(dry.executionAuthorized, false);
  const refused = await runD1Cases({ db: { ...WAVE2_LAB_DB, host: '10.0.6.185' } }, { query() { throw new Error('called'); } });
  assert.equal(refused.exitCode, 2);
  assert.ok(refused.reasons.includes('db-host'));
  const secret = await runD1Cases(gateInput({ values: { KEY: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----' } }), { query() { throw new Error('called'); } });
  assert.equal(secret.reasons.includes('secret-material'), true);
  const n8 = await runD1Cases(gateInput({ only: ['N8-503-run-grant-store'] }), {
    query: quiet.query,
    async http(request) {
      httpCalls += 1;
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 503, body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n8.cases[0].ok, true, JSON.stringify(n8.cases));
  assert.match(n8.cases[0].requestUrl, /^https:\/\/localhost:14433\/api\/v1\/task-runs\/wave2-b3-d1-n8-task\/authorization-decision$/);
  assert.equal(n8.cases[0].decisionSource, 'real-governance-call');
  assert.equal(n8.cases[0].responseSource, 'governance');
  assert.equal(n8.cases[0].faultMethod, 'owner-safe-reversible-table-rename');
  assert.equal(n8.cases[0].snapshotRestored, true);
  assert.ok(quiet.calls.includes('n8-rename-away'));
  assert.ok(quiet.calls.includes('n8-rename-back'));
  const n8SnapParsed = parsePsqlTuples('market_grant|mfg|29|1|market_grant_pkey|market_grant_pkey|eaagp_app:SELECT\n', ['table_name', 'owner', 'columns', 'rowcount', 'constraints', 'indexes', 'acl']);
  assert.equal(n8SnapParsed.rows[0].acl, 'eaagp_app:SELECT');
  assert.match(n8SnapshotSql('market_grant'), /role_table_grants/);
  const n8Drift = await runD1Cases(gateInput({ only: ['N8-503-run-grant-store'] }), {
    query: queryByName({ n8AclDrift: true }).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 503, body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n8Drift.cases[0].ok, false);
  assert.equal(n8Drift.cases[0].verdict, 'FAIL');
  assert.equal(n8Drift.cases[0].snapshotRestored, false);
  assert.ok(n8Drift.cases[0].reasons.includes('schema-not-restored'));
  const n8DecisionOk = await runD1Cases(gateInput({ only: ['N8-503-b-decision-store'] }), {
    query: queryByName({}).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 503, body: { error: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', message: 'authorization decision store is unavailable', details: { reason: 'DECISION_STORE_UNAVAILABLE' } } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n8DecisionOk.cases[0].ok, true, JSON.stringify(n8DecisionOk.cases[0]));
  assert.equal(n8DecisionOk.cases[0].detailReason, 'DECISION_STORE_UNAVAILABLE');
  const n8DecisionMissingReason = await runD1Cases(gateInput({ only: ['N8-503-b-decision-store'] }), {
    query: queryByName({}).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 503, body: { error: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE' } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n8DecisionMissingReason.cases[0].ok, false);
  assert.ok(n8DecisionMissingReason.cases[0].reasons.includes('detailReason'));
  const wrong = queryByName({});
  const n8Fail = await runD1Cases(gateInput({ only: ['N8-503-b-decision-store'] }), {
    query: wrong.query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 500, body: { code: 'NO' }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n8Fail.cases[0].ok, false);
  assert.ok(wrong.calls.includes('n8-rename-back'));
  const cleanup = queryByName({ failCleanup: true });
  const cleaned = await runD1Cases(gateInput({ only: ['N8-503-run-grant-store'] }), {
    query: cleanup.query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 503, body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(cleaned.cases[0].ok, false);
  assert.ok(cleaned.cases[0].reasons.includes('cleanup'));
  let n502Posts = 0;
  const n502 = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), {
    query: queryByName({}).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      if (request.url.includes('d1-n502c')) return { status: 200, body: n502ControlBody(), requestUrl: request.url, responseSource: 'governance' };
      n502Posts += 1;
      if (n502Posts === 1) return { status: 502, body: n502Body('deny.real'), requestUrl: request.url, responseSource: 'governance' };
      return { status: 200, body: n502RetryBody(), requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n502.cases[0].ok, true, JSON.stringify(n502.cases[0]));
  assert.equal(n502.cases[0].responseSource, 'governance');
  assert.equal(n502.cases[0].ownerAccepted, undefined);
  assert.equal(n502.cases[0].retryStatus, 200);
  assert.equal(n502.cases[0].retryTaskStatus, 'TERMINATION_REQUESTED');
  assert.equal(n502.cases[0].auditCount, '1');
  assert.equal(n502.cases[0].controlStatus, 200);
  assert.equal(n502.cases[0].controlSessionId, 'wave2-b3-d1-n502c-session');
  assert.match(n502.cases[0].leaseHideReason, /market_lease/);
  const proxyCase = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), {
    query: queryByName({}).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      if (request.url.includes('d1-n502c')) return { status: 200, body: n502ControlBody(), requestUrl: request.url, responseSource: 'governance' };
      return { status: 502, body: { code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED' }, requestUrl: request.url, responseSource: 'fault-proxy' };
    },
  });
  assert.equal(proxyCase.cases[0].verdict, 'FAIL');
  assert.ok(proxyCase.cases[0].reasons.includes('proxy-is-not-governance'));
  assert.equal(proxyCase.lifecycle.faultProxy.stopped, true);
  assert.equal(proxyCase.lifecycle.decisionReplay.stopped, true);
  const negativeHttp = async (request, faultBody) => {
    if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
    if (request.url.includes('d1-n502c')) return { status: 200, body: n502ControlBody(), requestUrl: request.url, responseSource: 'governance' };
    if (request.url.includes('d1-n502-session') && faultBody) return { status: 502, body: faultBody, requestUrl: request.url, responseSource: 'governance' };
    return { status: 200, body: n502RetryBody(), requestUrl: request.url, responseSource: 'governance' };
  };
  const canned = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), {
    query: queryByName({}).query,
    http: (request) => negativeHttp(request, { code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED', details: { decisionId: 'deny.real', sessionId: 'wave2-b3-d1-n502-session', retryable: true, sessionTerminated: true, leaseRevoked: true, runSubmission: { transport: 'in_process_helper', submitted: [], failed: [{ message: 'canned' }] } } }),
  });
  assert.ok(canned.cases[0].reasons.includes('fault-evidence'));
  const unarmed = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), { query: queryByName({ noConstraint: true }).query, http: (request) => negativeHttp(request, n502Body('deny.real')) });
  assert.ok(unarmed.cases[0].reasons.includes('fault-not-armed'));
  const duplicate = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), { query: queryByName({ duplicateAudit: true }).query, http: (request) => negativeHttp(request, n502Body('deny.real')) });
  assert.ok(duplicate.cases[0].reasons.includes('retry-audit'));
  const unrestored = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), { query: queryByName({ badRestore: true }).query, http: (request) => negativeHttp(request, n502Body('deny.real')) });
  assert.ok(unrestored.cases[0].reasons.includes('schema-not-restored'));
  const damaged = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), { query: queryByName({ damage: true }).query, http: (request) => negativeHttp(request, n502Body('deny.real')) });
  assert.ok(damaged.cases[0].reasons.includes('fixture-damaged'));
  const wrongId = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), { query: queryByName({}).query, http: (request) => negativeHttp(request, n502Body('other-decision')) });
  assert.ok(wrongId.cases[0].reasons.includes('decision-id'));
  const openSession = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), { query: queryByName({ sessionOpen: true }).query, http: (request) => negativeHttp(request, n502Body('deny.real')) });
  assert.ok(openSession.cases[0].reasons.includes('session-terminated'));
  const completed = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), { query: queryByName({ taskCompleted: true }).query, http: (request) => negativeHttp(request, n502Body('deny.real')) });
  assert.ok(completed.cases[0].reasons.includes('task-completed'));
  let retryPosts = 0;
  const stillFaulted = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), {
    query: queryByName({}).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      if (request.url.includes('d1-n502c')) return { status: 200, body: n502ControlBody(), requestUrl: request.url, responseSource: 'governance' };
      retryPosts += 1;
      if (retryPosts === 1) return { status: 502, body: n502Body('deny.real'), requestUrl: request.url, responseSource: 'governance' };
      return { status: 502, body: n502Body('deny.real'), requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.ok(stillFaulted.cases[0].reasons.includes('retry-still-faulted'));
  const n6db = queryByName({});
  const removed = [];
  const n6 = await runD1Cases(gateInput({ only: ['N6-node-cached-old-allow-replay'], tenantId: 'tenant.lab', oldPermitId: 'permit.old', cachePath: '/tmp/eaagp-wave2-cache.json' }), {
    query: n6db.query,
    async http() { throw new Error('governance-http'); },
    async writeFile() { throw new Error('write'); },
    async removeFile(path) { removed.push(path); },
  });
  assert.equal(n6.cases[0].ok, false, JSON.stringify(n6.cases));
  assert.equal(n6.cases[0].verdict, 'NOT RUN');
  assert.equal(n6.cases[0].nodeAgentCache, false);
  assert.equal(n6db.calls.includes('n6-before'), false);
  assert.deepEqual(removed, []);
  const d1Plan = buildD1Plan();
  assert.equal(d1Plan.d1Complete, false);
  assert.deepEqual(d1Plan.ownerAcceptedNotRunCases, ['N6-node-cached-old-allow-replay', 'DSH-full-task', 'N6-old-epoch-decision-409']);
  const planEpoch = d1Plan.cases.find((item) => item.caseId === 'N6-old-epoch-decision-409');
  assert.equal(planEpoch.blockedByFrozenProduct, true);
  assert.equal(planEpoch.ownerAccepted, true);
  assert.equal(planEpoch.request, undefined);
  const planN9Expiry = d1Plan.cases.find((item) => item.caseId === 'N9-lease-expiry-while-authorized');
  const planN9Gen = d1Plan.cases.find((item) => item.caseId === 'N9-lease-stale-generation-while-authorized');
  assert.equal(planN9Expiry.sql, n9InjectSql('expiry', 'wave2-b3-d1-n9-task', 'wave2-b3-d1-n9-session'));
  assert.equal(planN9Gen.sql, n9InjectSql('stale-generation', 'wave2-b3-d1-n9-task', 'wave2-b3-d1-n9-session'));
  assert.equal(planN9Expiry.fault.table, 'market_lease');
  assert.equal(planN9Expiry.fault.scopeTable, 'task_run_lease_binding');
  assert.equal(/UPDATE\s+task_run_lease_binding/i.test(planN9Expiry.sql + planN9Gen.sql), false);
  const epoch = await runD1Cases(gateInput({ only: ['N6-old-epoch-decision-409'] }), {
    async query() { throw new Error('sql-must-not-run'); },
    async http() { throw new Error('http-must-not-run'); },
  });
  assert.equal(epoch.ok, true);
  assert.equal(epoch.exitCode, 0);
  assert.equal(epoch.d1Complete, false);
  assert.equal(epoch.cases[0].ok, false, JSON.stringify(epoch.cases));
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
  const denied = queryByName({ denyAuth: true });
  const n9deny = await runD1Cases(gateInput({ only: ['N9-lease-expiry-while-authorized'] }), {
    query: denied.query,
    async http() { throw new Error('http'); },
  });
  assert.equal(n9deny.cases[0].ok, false);
  assert.equal(denied.calls.includes('n9-inject'), false);
  const restored = [];
  const n9 = await runD1Cases(gateInput({ only: ['N9-lease-stale-generation-while-authorized'] }), {
    async query(spec) {
      restored.push(spec.sql);
      return queryByName({}).query(spec);
    },
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 409, body: { error: { code: 'LEASE_GENERATION_STALE', details: { leaseId: 'wave2-b3-d1-n9-lease', bindingGeneration: 4, currentGeneration: 5 } } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n9.cases[0].ok, true, JSON.stringify(n9.cases));
  assert.equal(n9.cases[0].status, 409);
  assert.equal(n9.cases[0].bindingActive, true);
  assert.equal(n9.cases[0].leaseRestored, true);
  assert.equal(n9.cases[0].faultTable, 'market_lease');
  assert.equal(n9.cases[0].auditEvidence.permitDecisionId, 'permit.real');
  assert.equal(n9.cases[0].auditEvidence.permitVerified, true);
  assert.equal(n9.cases[0].auditEvidence.complete409WritesAuthzLog, false);
  assert.ok(restored.includes(planN9Gen.sql));
  assert.ok(restored.some((sql) => sql.includes('lease_generation = 4')));
  const n9Not409 = await runD1Cases(gateInput({ only: ['N9-lease-expiry-while-authorized'] }), {
    query: queryByName({}).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 200, body: { error: { code: 'LEASE_EXPIRED' } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n9Not409.cases[0].ok, false);
  assert.ok(n9Not409.cases[0].reasons.includes('status'));
  const n9BindingMutated = await runD1Cases(gateInput({ only: ['N9-lease-expiry-while-authorized'] }), {
    query: queryByName({ bindingReleased: true }).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 409, body: { error: { code: 'LEASE_EXPIRED' } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n9BindingMutated.cases[0].ok, false);
  assert.ok(n9BindingMutated.cases[0].reasons.includes('binding-mutated'));
  const n9BadRestore = await runD1Cases(gateInput({ only: ['N9-lease-stale-generation-while-authorized'] }), {
    query: queryByName({ n9BadRestore: true }).query,
    async http(request) {
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 409, body: { error: { code: 'LEASE_GENERATION_STALE' } }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n9BadRestore.cases[0].ok, false);
  assert.equal(n9BadRestore.cases[0].leaseRestored, false);
  assert.ok(n9BadRestore.cases[0].reasons.includes('lease-not-restored'));
  let dshSpawned = false;
  const dsh = await runD1Cases(gateInput({
    only: ['DSH-full-task'],
    tenantId: 'tenant.lab',
    sessionId: 'session.lab',
    template: 'SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\nRIT_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n',
    values: { LAB_SESSION_RESOURCE_ID: 'dshres.lab' },
    configPath: '/tmp/eaagp-wave2-config.env',
  }), {
    query() { throw new Error('sql'); },
    async execute() { dshSpawned = true; return { status: 0 }; },
    async http() { dshSpawned = true; return { status: 200, body: { taskCompleted: true } }; },
  });
  assert.equal(dsh.cases[0].verdict, 'NOT RUN', JSON.stringify(dsh.cases));
  assert.equal(dsh.cases[0].ok, false);
  assert.ok(dsh.cases[0].reasons.includes('dsh-harness-not-connected'));
  assert.equal(dshSpawned, false);
  assert.equal(httpCalls, 2);
});

function retainedObservations() {
  const run = { status: 'RUNNING', result: null, role_package_digest: 'a', artifact_digest: 'b', assembly_digest: 'c' };
  const old = { id: 'dec-old', decision: 'PERMIT', reason: 'ALLOW' };
  return {
    'P0-lab-stack-isolation': { healthStatus: 200, erpHttpStatus: 200, qmsHttpStatus: 200, erpBody: warm, qmsBody: { adapterMode: 'mysql', fixture: null } },
    'P1-rit-mtls-node': { ritOk: true, claims: { scope: ['qms.tool.invoke', 'erp.tool.invoke', 'mkt.session.read'], tenantId: 't', nodeId: 'n' }, tenantId: 't', nodeId: 'n', ritIssueAudit: { id: 1 }, ritHeartbeatAudit: { id: 1 }, heartbeatStatus: 200 },
    'P2-qms-real-read': { listStatus: 200, listContainsQmsTool: true, summary: { httpStatus: 200, isError: false, adapterMode: 'mysql', fixture: null, itemCount: 1 }, evidence: { authorizationDecisions: [{ decision: 'PERMIT' }], session: { status: 'READY' }, lease: { status: 'ACTIVE' }, counts: { succeededToolInvocations: 1 } } },
    'P3-erp-real-read': { summaries: { queryWorkOrder: { httpStatus: 200, isError: false, adapterMode: 'real', fixture: null }, queryWorkOrderMaterials: { isError: false }, queryInventoryAvailability: { isError: false }, checkKitting: { isError: false, adapterMode: 'real' } }, evidence: { authorizationDecisions: [{ decision: 'PERMIT', action: 'erp.tool.invoke', environment: { runtimeActor: actor } }], erpAuditEvents: [{ event_type: 'erp.query_work_order', outcome: 'SUCCEEDED', adapter_mode: 'real' }] } },
    'P4-erp-not-found': { summary: { httpStatus: 200, isError: true, errorCode: 'ERP_NOT_FOUND', adapterMode: 'real' }, evidence: { authorizationDecisions: [{ decision: 'PERMIT' }], erpAuditEvents: [{ event_type: 'erp.query_work_order', outcome: 'FAILED', reason_code: 'ERP_NOT_FOUND' }] } },
    'N1-cross-tenant': { qmsStatus: 403, qmsSummary: { isError: true }, erpStatus: 403, erpSummary: { isError: true }, evidence: { counts: { succeededToolInvocations: 0 }, session: { status: 'READY' }, lease: { status: 'ACTIVE' }, runs: [{ status: 'RUNNING' }] } },
    'N2-no-policy': { removedCount: 5, qmsSummary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' }, erpSummary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' }, evidence: { authorizationDecisions: [{ decision: 'DENY', reason: 'NO_MATCHING_POLICY', action: 'qms.tool.invoke' }, { decision: 'DENY', reason: 'NO_MATCHING_POLICY', action: 'erp.tool.invoke' }], counts: { succeededToolInvocations: 0 }, session: { status: 'READY' }, lease: { status: 'ACTIVE' }, runs: [{ status: 'RUNNING' }] } },
    'N3-non-grant-position': { summary: { isError: true }, evidence: { authorizationDecisions: [{ decision: 'DENY', reason: 'GRANT_SUBJECT_MISMATCH' }], counts: { succeededToolInvocations: 0 }, session: { status: 'READY' }, runs: [{ status: 'RUNNING' }] } },
    'N4-grant-revoked-stop': { revoked: { id: 1 }, summary: { isError: true }, after: { authorizationDecisions: [{ decision: 'DENY', reason: 'GRANT_REVOKED', policy_id: 'pol.grant.x' }], session: { status: 'TERMINATED' }, lease: { status: 'REVOKED' }, runs: [{ status: 'TERMINATION_REQUESTED' }], counts: { succeededToolInvocations: 0 }, authzLog: ['SESSION_GRANT_DECISION_TERMINATED'], outboxEvents: [{ event_type: 'market.session.terminated.v1' }] } },
    'N5-grant-expired-stop': { summary: { isError: true }, after: { authorizationDecisions: [{ decision: 'DENY', reason: 'GRANT_EXPIRED' }], session: { status: 'TERMINATED' }, lease: { status: 'REVOKED' }, runs: [{ status: 'TERMINATION_REQUESTED' }], counts: { succeededToolInvocations: 0 } } },
    'N6-old-rit-epoch-replay': { firstSummary: { isError: false }, firstEvidence: { authorizationDecisions: [old], runs: [run], counts: { succeededToolInvocations: 1 } }, replayStatus: 409, replaySummary: { isError: true }, after: { counts: { succeededToolInvocations: 1 } }, freshSummary: { isError: true }, freshRespStatus: 409, afterFresh: { counts: { succeededToolInvocations: 1 }, authorizationDecisions: [old], runs: [run] }, epochDenyAudits: [{ id: 1 }] },
    'N7-erp-write-failclosed': { writePolicyCount: 0, writePermitCount: 0, writeAuditCount: 0, erpSshSecretPresent: false, sshEnvPresent: false, status: warm },
    'N9-lease-vs-decision': { removedCount: 1, summary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' }, evidence: { counts: { succeededToolInvocations: 0 }, authorizationDecisions: [{ decision: 'DENY', reason: 'NO_MATCHING_POLICY' }], session: { status: 'READY' }, lease: { status: 'ACTIVE' }, runs: [{ status: 'RUNNING' }] } },
  };
}

function retainedFiles(observations, entries = null) {
  const results = entries ?? RETAINED_EXECUTABLE_CASES.map((id) => ({
    id,
    title: id,
    verdict: 'PASS',
    observation: observations[id],
  }));
  const summary = { schema: 'eaagp.item182.lab-run/v1', results };
  const report = ['# report', '', 'Redacted results: see `results.json`.', ...results.map((item) => `| ${item.id} | ${item.verdict} | ${item.title} |`)].join('\n');
  return { resultsText: JSON.stringify(summary), reportText: report };
}

function hookAdapters(observations, extras = {}) {
  const calls = [];
  const files = retainedFiles(observations, extras.entries);
  return {
    calls,
    async execute() { calls.push('runner'); return { status: 0 }; },
    async readText(file) { return String(file).endsWith('report.md') ? files.reportText : files.resultsText; },
    async http(request) { calls.push(request.body.params.name); return { status: 200 }; },
    async query(spec) {
      calls.push(spec.name);
      if (spec.name === 'n7-baseline-permits' || spec.name === 'n7-counts' || spec.name === 'n7-counts-after') return { rows: [] };
      if (spec.name === 'qms-decisions-before' || spec.name === 'write-decisions-before') return { rows: [] };
      if (spec.name === 'qms-decisions-after') {
        const qmsActor = extras.qmsActor ?? actor;
        return { rows: [{ action: 'qms.tool.invoke', decision: 'PERMIT', request_id: 'server-uuid-qms', environment: { runtimeActor: qmsActor, requestId: 'server-uuid-qms', sessionId: qmsActor.sessionId, taskRunId: qmsActor.taskId, grantId: qmsActor.grantId } }] };
      }
      if (spec.name === 'write-decisions-after') {
        const rowActor = extras.writeActor ?? writeActor;
        return { rows: [{ action: 'erp.update_work_order_status', decision: 'DENY', request_id: 'server-uuid-write', tenant_id: 'tenant-write', environment: { runtimeActor: rowActor, requestId: 'server-uuid-write', sessionId: rowActor.sessionId, taskRunId: rowActor.taskId, grantId: rowActor.grantId } }] };
      }
      return { rows: [] };
    },
    async cleanup(spec) { calls.push(spec.sql); return { tenantId: spec.tenantId, touchedN7: extras.touchedN7 === true }; },
  };
}

function hookInput(extra = {}) {
  return gateInput({
    envFile: '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/env.lab182.example',
    n7TenantId: 'tenant-n7',
    n7SessionId: 'sess-n7',
    n7PolicySubject: 'runtime:node:node.lab.wave2',
    writeGateTenantId: 'tenant-write',
    writeGateSessionId: 'sess-write',
    writeGatePolicySubject: 'runtime:node:node.lab.wave2.write-gate',
    expectedQmsActor: actor,
    writeGate: {
      startedAfterN7Seal: true,
      policyAddedToN7Subject: false,
      n7SubjectWriteAllowPolicyCount: 0,
      writeActionAllowCount: 0,
      toolGatePermitSubject: 'runtime:node:node.lab.wave2.write-gate',
      reachedWriteGate: true,
      decision: { action: 'erp.update_work_order_status', decision: 'DENY', tenantId: 'tenant-write', reasonCode: 'GRANT_NOT_FOUND' },
      actorDefect: 'forged',
      claimSixFieldPass: true,
      expectedActor: writeActor,
      evidence: { succeededWriteCount: 0, sshInvoked: false, workOrderUnchanged: true },
      succeededWriteCount: 0,
      sshInvoked: false,
      workOrderUnchanged: true,
      writeAttempted: false,
      erpSshSecretPresent: false,
      sshEnvPresent: false,
      cleanup: { deletedOnlyIsolatedTenant: true, n7SubjectWritePolicyCount: 0, n7TenantWritePermitCount: 0, n7TenantWriteAuditCount: 0, rewroteSealedN7: false },
    },
    ...extra,
  });
}

test('item220 hook rejudges the 13 cases and the new actor cases', async () => {
  let called = false;
  const dry = await runItem220Hook({}, { execute() { called = true; } });
  assert.equal(dry.runStatus, 'NOT RUN');
  assert.equal(called, false);
  assert.equal(judgeRetainedObservation('P0-lab-stack-isolation', {}).ok, false);
  const adapters = hookAdapters(retainedObservations());
  const pass = await runItem220Hook(hookInput(), adapters);
  assert.equal(pass.exitCode, 0, JSON.stringify(pass.results));
  assert.equal(pass.results.filter((item) => item.verdict === 'PASS').length, RETAINED_EXECUTABLE_CASES.length + 2);
  const qmsResult = pass.results.find((item) => item.id === 'P2-qms-runtimeActor-six-fields');
  assert.equal(qmsResult.before, 0);
  assert.equal(qmsResult.after, 1);
  assert.equal(qmsResult.requestIdCorrelation, 'server-generated; selector not callId');
  const writeResult = pass.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields');
  assert.equal(writeResult.before, 0);
  assert.equal(writeResult.after, 1);
  assert.ok(adapters.calls.includes('qms.search_quality_records'));
  assert.ok(adapters.calls.includes('erp.update_work_order_status'));
  const missing = hookAdapters(retainedObservations(), { qmsActor: { ...actor, grantId: '' } });
  const missingResult = await runItem220Hook(hookInput({ writeGate: { ...hookInput().writeGate, claimSixFieldPass: false, actorDefect: 'missing' } }), missing);
  assert.equal(missingResult.results.find((item) => item.id === 'P2-qms-runtimeActor-six-fields').verdict, 'FAIL');
  assert.equal(missingResult.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields').verdict, 'FAIL');
  const claimFalseOnValid = await runItem220Hook(hookInput({ writeGate: { ...hookInput().writeGate, claimSixFieldPass: false } }), hookAdapters(retainedObservations()));
  const claimFalseRow = claimFalseOnValid.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields');
  assert.equal(claimFalseRow.verdict, 'FAIL');
  assert.ok(claimFalseRow.reasons.includes('claim-six-field-false'));
  const omittedClaimPass = await runItem220Hook(hookInput({ writeGate: { ...hookInput().writeGate, claimSixFieldPass: undefined } }), hookAdapters(retainedObservations()));
  assert.equal(omittedClaimPass.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields').verdict, 'PASS');
  const omittedClaimBadActor = await runItem220Hook(hookInput({ writeGate: { ...hookInput().writeGate, claimSixFieldPass: undefined } }), hookAdapters(retainedObservations(), { writeActor: { ...writeActor, runtimeIdentity: 'runtime:node:wrong-actor' } }));
  const omittedBadRow = omittedClaimBadActor.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields');
  assert.equal(omittedBadRow.verdict, 'FAIL');
  assert.ok(omittedBadRow.reasons.includes('mismatch:runtimeIdentity'));
  const omittedClaimMissingField = await runItem220Hook(hookInput({ writeGate: { ...hookInput().writeGate, claimSixFieldPass: undefined } }), hookAdapters(retainedObservations(), { writeActor: { ...writeActor, delegatedBy: null } }));
  const omittedMissingRow = omittedClaimMissingField.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields');
  assert.equal(omittedMissingRow.verdict, 'FAIL');
  assert.ok(omittedMissingRow.reasons.includes('mismatch:delegatedBy'));
  const forged = hookAdapters(retainedObservations(), { writeActor: { ...writeActor, grantId: 'from-request-body' } });
  const forgedResult = await runItem220Hook(hookInput(), forged);
  assert.equal(forgedResult.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields').verdict, 'FAIL');
  const brokenN7 = retainedObservations();
  brokenN7['N7-erp-write-failclosed'] = { ...brokenN7['N7-erp-write-failclosed'], writePermitCount: 1 };
  const sealed = hookAdapters(brokenN7);
  const sealedResult = await runItem220Hook(hookInput(), sealed);
  assert.equal(sealedResult.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields').verdict, 'NOT RUN');
  assert.equal(sealed.calls.includes('erp.update_work_order_status'), false);
  const claimed = await runItem220Hook(hookInput({ claimedN7PassFromWriteGateDeny: true }), hookAdapters(retainedObservations()));
  assert.equal(claimed.results.find((item) => item.id === 'ERP-write-gate-runtimeActor-six-fields').verdict, 'FAIL');
  const bareEntries = RETAINED_EXECUTABLE_CASES.map((id) => ({ id, title: id, verdict: 'PASS' }));
  const bare = await runItem220Hook(hookInput(), { ...hookAdapters({}, { entries: bareEntries }), async execute() { return { status: 0 }; } });
  assert.equal(bare.results.find((item) => item.id === 'P0-lab-stack-isolation').reasons.includes('bare-pass'), true);
  const excluded = await runItem220Hook(hookInput({ exclusionClaims: { D3_TOOL_GRANT: 'PASS', D2_REAL_ENGINES: 'PASS' } }), hookAdapters(retainedObservations()));
  assert.equal(excluded.results.find((item) => item.id === 'D3_TOOL_GRANT').verdict, 'FAIL');
  assert.equal(excluded.results.find((item) => item.id === 'D2_REAL_ENGINES').verdict, 'FAIL');
  const dirty = hookAdapters(retainedObservations(), { touchedN7: true });
  const dirtyResult = await runItem220Hook(hookInput(), dirty);
  assert.equal(dirtyResult.results.find((item) => item.id === 'cleanup').verdict, 'FAIL');
  const remote = await runItem220Hook({ origin: 'https://10.0.6.185:14433' }, { execute() { throw new Error('called'); } });
  assert.equal(remote.exitCode, 2);
  const parent = mkdtempSync(join(tmpdir(), 'wave2-retained-'));
  const dir = join(parent, 'evidence-20261227-wave2-item220-d1-window');
  mkdirSync(dir);
  const files = retainedFiles(retainedObservations());
  writeFileSync(join(dir, 'results.json'), files.resultsText);
  writeFileSync(join(dir, 'report.md'), files.reportText);
  const disk = hookAdapters(retainedObservations());
  disk.readText = async (file) => readFileSync(file, 'utf8');
  const fromDisk = await runItem220Hook(hookInput({ evidenceDir: dir.replace(/\\/g, '/') }), disk);
  assert.equal(fromDisk.exitCode, 0, JSON.stringify(fromDisk.results));
  assert.equal(fromDisk.results.filter((item) => item.verdict === 'PASS').length, RETAINED_EXECUTABLE_CASES.length + 2);
  rmSync(parent, { recursive: true, force: true });
});

test('entrypoint syntax check and CLI dry-run stay offline', () => {
  const dir = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/', import.meta.url));
  const scripts = ['run-wave2-window.mjs', 'd1-injection.mjs', 'item220-matrix-hook.mjs', 'wave2-executable-gate.mjs', 'wave2-reuse-manifest.mjs', 'wave2-fault-proxy.mjs', 'wave2-decision-replay.mjs', 'wave2-n9-timestamp.mjs', 'wave2-lab-https.mjs', 'wave2-b2-materials.mjs', 'wave2-b2-run-tree.mjs', 'wave2-b2-freeze.mjs', 'wave2-b2-host-plan.mjs'];
  for (const name of scripts) {
    const checked = spawnSync(process.execPath, ['--check', `${dir}${name}`], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
  }
  const window = spawnSync(process.execPath, [`${dir}run-wave2-window.mjs`], { encoding: 'utf8' });
  assert.equal(window.status, 0, window.stderr);
  assert.match(window.stdout, /WAVE2_WINDOW_NOT_RUN/);
  assert.match(window.stdout, /preregister-lab182-node\.mjs/);
  const d1 = spawnSync(process.execPath, [`${dir}d1-injection.mjs`], { encoding: 'utf8' });
  assert.equal(d1.status, 0, d1.stderr);
  assert.match(d1.stdout, /WAVE2_D1_NOT_RUN/);
  assert.match(d1.stdout, /ALTER TABLE market_grant RENAME TO market_grant__wave2_n8_fault/);
  const hook = spawnSync(process.execPath, [`${dir}item220-matrix-hook.mjs`], { encoding: 'utf8' });
  assert.equal(hook.status, 0, hook.stderr);
  assert.match(hook.stdout, /ITEM220_NOT_RUN/);
  const doc = readFileSync(`${root}/docs/ops/item227-wave2-e00-draft-20261227.md`, 'utf8');
  assert.match(doc, /run-wave2-window\.mjs/);
  assert.match(doc, /d1-injection\.mjs/);
  assert.match(doc, /item220-matrix-hook\.mjs/);
  for (const id of buildWindowPlan().steps.map((step) => step.id)) assert.match(doc, new RegExp(id));
});
