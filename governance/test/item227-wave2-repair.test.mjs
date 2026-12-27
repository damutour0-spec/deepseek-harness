import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  labOwnerTarget,
  parsePsqlTuples,
  psqlCommand,
  rowsFromPgResult,
  assertAdapterRowAgreement,
  runD1Cases,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import { applyFault, assertFaultProxyUrl, startFaultProxy } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-fault-proxy.mjs';
import { holdOldAllow, replayHeldAllow, startDecisionReplay } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-decision-replay.mjs';
import {
  acceptChildResult,
  assertCleanupPath,
  buildExecutedProof,
  cleanupRunDir,
  runWave2Window,
  scanRedactionTexts,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';
import { WAVE2_CONFIRM_VALUE, WAVE2_LAB_DB, WAVE2_LAB_MARKER } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-reuse-manifest.mjs';

const scriptDir = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/', import.meta.url));
const digest = `sha256:${'b'.repeat(64)}`;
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
    runDir: '/tmp/eaagp-wave2-20261227-run',
    imageRef: 'deploy-governance:wave2-lab',
    expectedImageDigest: digest,
    authorizationPath: 'window-authorization.json',
    markerPath: 'lab-marker.txt',
    ...extra,
  };
}

function proofFor(command, body = { ok: true }) {
  const args = command.args.map(String);
  if (args[0] === 'image' || args[1] === 'inspect') return { status: 0, stdout: `${digest}\n` };
  if (args[0] === 'compose') return { status: 0, stdout: 'ok\n' };
  const script = args[0] ?? '';
  let evidence = 'evidence.json';
  if (script.endsWith('baseline-prod-readonly.mjs')) {
    const phase = args[args.indexOf('--phase') + 1];
    evidence = phase === 'pre' ? '01-g1-baseline-pre.json' : phase === 'mid' ? '05-g2-baseline-mid.json' : '11-g3-baseline-post.json';
  } else if (script.endsWith('preregister-lab182-node.mjs')) evidence = '06-step4a-preregister.json';
  else if (script.endsWith('preflight-item182.mjs')) evidence = '05-g2-preflight.json';
  else if (script.endsWith('item220-matrix-hook.mjs')) evidence = '08-step5-matrix.json';
  else if (script.endsWith('d1-injection.mjs')) evidence = '09-step6-dsh.json';
  else if (script.endsWith('node-agent.mjs')) evidence = '07-step4b-node-agent.json';
  const agent = script.endsWith('node-agent.mjs')
    ? { pid: 42, ritReady: true, mtlsEnrolled: true, heartbeat: true, degraded: false, status421: false, status401: false }
    : undefined;
  return { status: 0, stdout: buildExecutedProof(evidence, { ...body, evidence }, agent ? { agent } : {}) };
}

function deps(execute) {
  return {
    async execute(command) { return execute(command); },
    async probeTcp(spec) {
      return spec.expect === 'closed' ? { ok: true, open: false } : { ok: true, open: true };
    },
    async http() { return { status: 200, body: '' }; },
    async readText() { return 'SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n'; },
    async readTextFiles(files) { return files.map((file) => ({ path: file, text: 'ok\n' })); },
  };
}

test('parent rejects NOT_RUN and bare exit 0, and a bad child aborts the window', async () => {
  const seen = [];
  const notRun = await runWave2Window(gateInput(), deps((command) => {
    seen.push(command.args.map(String));
    if (String(command.args[0]).endsWith('item220-matrix-hook.mjs')) return { status: 0, stdout: 'ITEM220_NOT_RUN\n' };
    return proofFor(command);
  }));
  assert.equal(notRun.exitCode, 1);
  assert.equal(notRun.results.find((item) => item.id === 'Step5-matrix').verdict, 'FAIL');
  assert.equal(notRun.results.find((item) => item.id === 'Step6-dsh').execution, 'SKIPPED');
  const step5 = seen.find((args) => String(args[0]).endsWith('item220-matrix-hook.mjs'));
  for (const flag of ['--env-file', '--evidence-dir', '--window-authorization', '--lab-marker', '--i-understand-lab-only']) {
    assert.ok(step5.includes(flag), flag);
  }
  const bare = await runWave2Window(gateInput(), deps((command) => {
    if (String(command.args[0]).endsWith('d1-injection.mjs')) return { status: 0, stdout: '' };
    return proofFor(command);
  }));
  assert.equal(bare.results.find((item) => item.id === 'Step6-dsh').verdict, 'FAIL');
  assert.equal(bare.results.find((item) => item.id === 'teardown').execution, 'EXECUTED');
  const wrong = await runWave2Window(gateInput(), deps((command) => {
    if (String(command.args[0]).endsWith('preflight-item182.mjs')) return { status: 2, stdout: 'boom' };
    return proofFor(command);
  }));
  assert.equal(wrong.results.find((item) => item.id === 'G2-preflight').verdict, 'FAIL');
  assert.equal(wrong.results.find((item) => item.id === 'Step5-matrix').execution, 'SKIPPED');
});

test('real child process proof is accepted and a NOT_RUN script is not', () => {
  const parent = mkdtempSync(join(tmpdir(), 'wave2-child-'));
  const proof = buildExecutedProof('08-step5-matrix.json', { ok: true });
  const okScript = join(parent, 'ok-child.mjs');
  const notScript = join(parent, 'not-child.mjs');
  writeFileSync(okScript, `console.log(${JSON.stringify(proof)});\n`);
  writeFileSync(notScript, 'console.log("ITEM220_NOT_RUN");\n');
  const envFile = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-182-EXTERNAL-LAB/env.lab182.example', import.meta.url));
  const ok = spawnSync(process.execPath, [okScript, '--env-file', envFile, '--evidence-dir', 'evidence', '--window-authorization', 'auth', '--lab-marker', 'marker', '--i-understand-lab-only'], { encoding: 'utf8' });
  const accepted = acceptChildResult({ stdout: ok.stdout, status: ok.status, expectedEvidence: '08-step5-matrix.json' });
  assert.equal(accepted.ok, true, JSON.stringify({ status: ok.status, stderr: ok.stderr, stdout: ok.stdout, reasons: accepted.reasons }));
  const notRun = spawnSync(process.execPath, [notScript], { encoding: 'utf8' });
  assert.equal(acceptChildResult({ stdout: notRun.stdout, status: notRun.status, expectedEvidence: '08-step5-matrix.json' }).ok, false);
  const hook = spawnSync(process.execPath, [`${scriptDir}item220-matrix-hook.mjs`, '--env-file', envFile], { encoding: 'utf8' });
  assert.equal(hook.status, 0, hook.stderr);
  assert.match(hook.stdout, /ITEM220_NOT_RUN/);
  assert.equal(acceptChildResult({ stdout: hook.stdout, status: hook.status, expectedEvidence: '08-step5-matrix.json' }).reasons.includes('not-run'), true);
  const d1 = spawnSync(process.execPath, [`${scriptDir}d1-injection.mjs`, '--env-file', envFile, '--dry-run'], { encoding: 'utf8' });
  assert.equal(d1.status, 0, d1.stderr);
  assert.match(d1.stdout, /WAVE2_D1_NOT_RUN/);
  assert.equal(d1.stdout.includes('/__wave2/fault'), false);
  rmSync(parent, { recursive: true, force: true });
});

test('evidence archive is sealed, a second run refuses overwrite, secrets fail, and cleanup removes the run dir', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'wave2-archive-'));
  const dir = join(parent, 'evidence-20261227-wave2-item220-d1-window');
  const sealed = await runWave2Window(gateInput({ evidenceDir: dir, persistEvidence: true }), deps((command) => proofFor(command)));
  assert.equal(sealed.exitCode, 0, JSON.stringify(sealed.results ?? sealed.reasons));
  for (const name of ['00-e00.json', '08-step5-matrix.json', 'SHA256SUMS.txt', 'FILELIST.txt', 'redaction-scan.txt', 'operator-witness.json']) {
    assert.equal(existsSync(join(dir, name)), true, name);
  }
  assert.match(readFileSync(join(dir, 'operator-witness.json'), 'utf8'), /PENDING/);
  const sums = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
  assert.ok(sums.length > 0);
  for (const line of sums) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    assert.ok(match, line);
    const text = readFileSync(join(dir, match[2]));
    assert.equal(createHash('sha256').update(text).digest('hex'), match[1]);
  }
  await assert.rejects(() => runWave2Window(gateInput({ evidenceDir: dir, persistEvidence: true }), deps((command) => proofFor(command))));
  const secret = `-----BEGIN ${'PRIVATE KEY'}-----\nabc\n-----END ${'PRIVATE KEY'}-----`;
  const leaked = await runWave2Window(gateInput(), deps((command) => {
    if (String(command.args[0]).endsWith('item220-matrix-hook.mjs')) return proofFor(command, { secret });
    return proofFor(command);
  }));
  assert.equal(leaked.exitCode, 1);
  assert.equal(scanRedactionTexts([secret]).ok, false);
  const runDir = `/tmp/eaagp-wave2-20261227-repair${process.pid}`;
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, 'leftover.txt'), 'x\n');
  const removed = cleanupRunDir(runDir);
  assert.equal(removed.ok, true, JSON.stringify(removed));
  assert.equal(existsSync(runDir), false);
  assert.equal(assertCleanupPath(null).ok, false);
  assert.equal(cleanupRunDir(null).ok, false);
  rmSync(parent, { recursive: true, force: true });
});

test('D1 parses tuples, agrees with a pg result, and refuses a non-lab owner', () => {
  const parsed = parsePsqlTuples('RUNNING|1\n', ['status', 'n']);
  const pg = rowsFromPgResult({ rows: [{ status: 'RUNNING', n: '1' }] });
  assert.equal(assertAdapterRowAgreement(parsed, pg).ok, true);
  assert.throws(() => parsePsqlTuples('', ['status']), /psql-empty/);
  assert.throws(() => parsePsqlTuples('only-one', ['status', 'n']), /psql-parse/);
  const revoke = psqlCommand(labOwnerTarget(WAVE2_LAB_DB), 'REVOKE SELECT ON TABLE market_grant FROM eaagp_app');
  assert.equal(revoke.args[revoke.args.indexOf('-U') + 1], 'mfg');
  assert.equal(revoke.args.includes('-t'), true);
  assert.throws(() => psqlCommand({ ...WAVE2_LAB_DB, role: 'mfg' }, 'SELECT status FROM task_run'), /db-role/);
  assert.throws(() => psqlCommand({ ...WAVE2_LAB_DB, host: '10.0.6.185', role: 'mfg', ownerInjection: true }, 'SELECT status FROM task_run'), /db-host/);
  const applied = applyFault('RUN_SUBMIT_FAIL', true);
  assert.equal(applied.status, 502);
  assert.throws(() => assertFaultProxyUrl('https://localhost:14433/__wave2/fault'), /fault-proxy-url/);
  const held = holdOldAllow({ decisionId: 'permit.old', tenantId: 'tenant.lab', path: '/tmp/eaagp-wave2-replay.json', effect: 'PERMIT' });
  const replay = replayHeldAllow(held.record, { tool: 'qms.search_quality_records' });
  assert.equal(replay.executed, false);
  assert.equal(replay.nodeAgentCache, false);
});

test('fault proxy and decision replay bind loopback and then stop', async () => {
  const proxy = await startFaultProxy();
  try {
    const granted = await fetch(proxy.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fault: 'GRANT_STORE_UNAVAILABLE', enabled: true, scope: 'isolated-lab' }),
    });
    assert.equal(granted.status, 503);
    const body = await granted.json();
    assert.equal(body.details.reason, 'GRANT_STORE_UNAVAILABLE');
    const helper = await fetch(proxy.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fault: 'RUN_SUBMIT_FAIL', enabled: true, scope: 'isolated-lab' }),
    });
    assert.equal(helper.status, 502);
  } finally {
    await proxy.stop();
  }
  const replay = await startDecisionReplay();
  try {
    const held = await fetch(replay.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'hold', decisionId: 'permit.old', tenantId: 'tenant.lab', path: '/tmp/eaagp-wave2-replay.json', effect: 'PERMIT' }),
    });
    assert.equal(held.status, 200);
    const played = await fetch(replay.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'qms.search_quality_records' }),
    });
    const body = await played.json();
    assert.equal(played.status, 403);
    assert.equal(body.executed, false);
    assert.equal(body.newDecision, false);
    assert.equal(body.nodeAgentCache, false);
    const cleared = await fetch(replay.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'clear' }),
    });
    assert.equal(cleared.status, 200);
  } finally {
    await replay.stop();
  }
  const remote = await runD1Cases({ db: { ...WAVE2_LAB_DB, host: '10.0.6.185' } }, { query() { throw new Error('called'); } });
  assert.equal(remote.exitCode, 2);
});
