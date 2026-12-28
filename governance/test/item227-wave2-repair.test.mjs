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
  createD1CliAdapters,
  judgeFaultResponseSource,
  runD1Cases,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import { createItem220CliAdapters, executeTenantCleanup, parsePsqlJsonRows } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/item220-matrix-hook.mjs';
import { applyFault, assertFaultProxyUrl, startFaultProxy } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-fault-proxy.mjs';
import { holdOldAllow, replayHeldAllow, startDecisionReplay } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-decision-replay.mjs';
import {
  acceptChildResult,
  assertCaPem,
  assertCleanupPath,
  buildExecutedProof,
  cleanupRunDir,
  loadWindowConfig,
  runWave2Window,
  scanRedactionTexts,
  writeControlledConfig,
} from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';
import { resolveAgentLogPath, watchNodeAgent } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/run-wave2-window.mjs';
import { d1WindowFields } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs';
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
    runDir: '/tmp/eaagp-wave2-20261227-lab182-run',
    imageRef: 'deploy-governance:wave2-lab',
    expectedImageDigest: digest,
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
    expectedQmsActor: { runtimeIdentity: 'runtime:node:node.lab.wave2', tenantId: 'tenant-n7', sessionId: 'sess-n7', taskId: 'task-n7', grantId: 'grant-n7', delegatedBy: 'wave2-b3-principal' },
    writeGate: {
      expectedActor: { runtimeIdentity: 'runtime:node:node.lab.wave2.write-gate', tenantId: 'tenant-write', sessionId: 'sess-write', taskId: 'task-write', grantId: 'grant-write', delegatedBy: 'wave2-b3-principal' },
      evidence: { succeededWriteCount: 0, sshInvoked: false, workOrderUnchanged: true },
    },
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
  else if (script.endsWith('wave2-b3-fixtures.mjs')) evidence = args[args.indexOf('--evidence') + 1];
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
    async writeConfig() { return { mode: 0o600 }; },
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
  const runtime = psqlCommand(WAVE2_LAB_DB, "SELECT status FROM task_run WHERE id = 'task.lab'");
  assert.equal(runtime.args[runtime.args.indexOf('-U') + 1], 'mfg');
  assert.throws(() => psqlCommand({ ...WAVE2_LAB_DB, role: 'eaagp_app' }, 'SELECT status FROM task_run'), /db-role/);
  assert.throws(() => psqlCommand(WAVE2_LAB_DB, 'REVOKE SELECT ON TABLE market_grant FROM eaagp_app'), /db-role/);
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

test('child proof fails closed on body, evidence, hash, and NOT RUN cases', () => {
  const badBody = buildExecutedProof('08-step5-matrix.json', { ok: false, results: [{ id: 'P0-lab-stack-isolation', verdict: 'PASS' }] });
  assert.equal(acceptChildResult({ stdout: badBody, status: 0, expectedEvidence: '08-step5-matrix.json' }).reasons.includes('body-ok'), true);
  assert.equal(acceptChildResult({ stdout: '{"execution":"EXECUTED","evidenceSha256":"abc","body":{"ok":true}}', status: 0, expectedEvidence: '08-step5-matrix.json' }).reasons.includes('evidence-missing'), true);
  const mismatched = JSON.parse(buildExecutedProof('08-step5-matrix.json', { ok: true }));
  mismatched.evidenceSha256 = 'a'.repeat(64);
  assert.equal(acceptChildResult({ stdout: JSON.stringify(mismatched), status: 0, expectedEvidence: '08-step5-matrix.json' }).reasons.includes('evidence-sha'), true);
  const failedCase = buildExecutedProof('09-step6-dsh.json', { ok: true, cases: [{ id: 'N9-lease-expiry-while-authorized', verdict: 'FAIL' }] });
  assert.equal(acceptChildResult({ stdout: failedCase, status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('case-verdict'), true);
  const notRunCase = buildExecutedProof('09-step6-dsh.json', { ok: true, cases: [{ id: 'DSH-full-task', verdict: 'NOT RUN' }] });
  assert.equal(acceptChildResult({ stdout: notRunCase, status: 0, expectedEvidence: '09-step6-dsh.json' }).ok, false);
  const excluded = buildExecutedProof('08-step5-matrix.json', { ok: true, results: [{ id: 'D3_TOOL_GRANT', verdict: 'NOT RUN', exclusion: true }, { id: 'P0-lab-stack-isolation', verdict: 'PASS' }] });
  assert.equal(acceptChildResult({ stdout: excluded, status: 0, expectedEvidence: '08-step5-matrix.json' }).ok, true);
  const excludedPass = buildExecutedProof('08-step5-matrix.json', { ok: true, results: [{ id: 'D2_REAL_ENGINES', verdict: 'PASS', exclusion: true }] });
  assert.equal(acceptChildResult({ stdout: excludedPass, status: 0, expectedEvidence: '08-step5-matrix.json' }).reasons.includes('exclusion-pass'), true);
  const proof = buildExecutedProof('08-step5-matrix.json', { ok: true });
  const parsed = JSON.parse(proof);
  assert.equal(acceptChildResult({ stdout: proof, status: 0, expectedEvidence: '08-step5-matrix.json', storedText: null }).reasons.includes('evidence-file'), true);
  assert.equal(acceptChildResult({ stdout: proof, status: 0, expectedEvidence: '08-step5-matrix.json', storedText: `${JSON.stringify(parsed.body)}\n` }).ok, true);
});

test('window config reaches the plan, the config file, and the agent log path', async () => {
  const runDir = `/tmp/eaagp-wave2-20261227-lab182-cfg${process.pid}`;
  const password = 'wave2-db-secret-do-not-print';
  const parent = mkdtempSync(join(tmpdir(), 'wave2-cfg-'));
  const envFile = join(parent, 'lab.env');
  const authFile = join(parent, 'window-authorization.json');
  const marker = join(parent, 'marker.txt');
  writeFileSync(envFile, `LAB_CA_FILE=${runDir}/certs/ca.pem\nLAB_NODE_CERT_FILE=${runDir}/certs/node.lab.182.pem\nLAB_NODE_KEY_FILE=${runDir}/certs/node.lab.182.key\nLAB_PG_PASSWORD=${password}\nLAB_SESSION_RESOURCE_ID=dshres.lab\n`);
  writeFileSync(authFile, JSON.stringify({ ...authorization, windowConfig: { n7TenantId: 'tenant-n7', writeGateTenantId: 'tenant-write', qmsTenantId: 'tenant-qms' } }));
  writeFileSync(marker, 'isolated-lab-10.0.6.185\n');
  const loaded = loadWindowConfig(readFileSync(envFile, 'utf8'), JSON.parse(readFileSync(authFile, 'utf8')));
  assert.equal(loaded.config.caFile, `${runDir}/certs/ca.pem`);
  assert.equal(loaded.config.nodeCertFile, `${runDir}/certs/node.lab.182.pem`);
  assert.equal(loaded.config.nodeKeyFile, `${runDir}/certs/node.lab.182.key`);
  assert.equal(loaded.config.n7TenantId, 'tenant-n7');
  assert.equal(loaded.dbPassword, password);
  const dry = spawnSync(process.execPath, [`${scriptDir}run-wave2-window.mjs`, '--env-file', envFile, '--window-authorization', authFile, '--lab-marker', marker, '--run-dir', runDir, '--dry-run'], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(dry.stdout.includes(password), false);
  assert.match(dry.stdout, /tenant-n7/);
  assert.match(dry.stdout, /node-agent\/config\.env/);
  assert.match(dry.stdout, /node-agent\/node-agent\.log/);
  assert.match(dry.stdout, /window-authorization\.json/);
  const template = readFileSync(`${scriptDir}node-agent.config.env.example`, 'utf8');
  const written = [];
  const materialized = await runWave2Window(gateInput({
    runDir,
    configPath: `${runDir}/node-agent/config.env`,
    caFile: `${runDir}/certs/ca.pem`,
    nodeCertFile: `${runDir}/certs/node.lab.182.pem`,
    nodeKeyFile: `${runDir}/certs/node.lab.182.key`,
  }), {
    ...deps((command) => proofFor(command)),
    async readText() { return template; },
    async writeConfig(outputPath, text) {
      const saved = writeControlledConfig(outputPath, text, runDir);
      saved.text = readFileSync(outputPath, 'utf8');
      written.push(saved);
    },
  });
  assert.equal(materialized.exitCode, 0, JSON.stringify(materialized.results?.find((item) => item.ok === false) ?? materialized.reasons));
  assert.equal(written.length, 1);
  assert.equal(written[0].path.endsWith('/node-agent/config.env'), true);
  assert.equal(written[0].mode, 0o600);
  assert.equal(written[0].text.includes('__'), false);
  assert.equal(existsSync(runDir), false);
  assert.equal(existsSync('node-agent-wave2.log'), false);
  assertCaPem('-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----');
  assert.throws(() => assertCaPem('plain'), /ca-file/);
  assert.throws(() => resolveAgentLogPath({ runDir: '.', logPath: 'node-agent-wave2.log' }), /log-path/);
  rmSync(runDir, { recursive: true, force: true });
  rmSync(parent, { recursive: true, force: true });
});

test('CLI adapters parse psql and HTTP JSON and fail closed without config', async () => {
  const sample = psqlCommand(WAVE2_LAB_DB, "SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name = 'market_grant'");
  const parsed = await createD1CliAdapters({
    dbPassword: 'lab-only-password',
    execute(command) {
      assert.equal(command.args.includes('lab-only-password'), false);
      assert.equal(command.env.PGPASSWORD, 'lab-only-password');
      assert.equal(command.args[command.args.indexOf('-h') + 1], '127.0.0.1');
      assert.equal(command.args[command.args.indexOf('-d') + 1], 'mfg_governance_lab');
      return { status: 0, stdout: 'eaagp_app|SELECT\n' };
    },
  }).query({ ...sample, sql: sample.args.at(-1), columns: ['grantee', 'privilege_type'], command: sample });
  assert.deepEqual(parsed.rows, [{ grantee: 'eaagp_app', privilege_type: 'SELECT' }]);
  await assert.rejects(() => createD1CliAdapters({ dbPassword: '__GENERATE_AT_WINDOW_64HEX__' }).query({ sql: 'SELECT status FROM task_run', columns: ['status'], command: sample }), /db-password/);
  const sql = "SELECT action, decision, environment FROM authorization_decisions WHERE tenant_id = 'tenant-write'";
  const hook = createItem220CliAdapters({
    dbPassword: 'lab-only-password',
    ritToken: 'rit-token-value',
    execute(command) {
      assert.equal(command.args.includes('lab-only-password'), false);
      return { status: 0, stdout: '[{"action":"qms.tool.invoke","decision":"PERMIT","environment":{"runtimeActor":{"runtimeIdentity":"runtime:node:node.lab.wave2"}}}]' };
    },
    readFile(file) {
      if (String(file).endsWith('.key')) return `-----BEGIN ${'PRIVATE KEY'}-----\nMIIB\n-----END ${'PRIVATE KEY'}-----\n`;
      return '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';
    },
    async requestHttps(options) {
      assert.equal(options.url, 'https://localhost:14433/api/v1/integrations/qms/mcp');
      assert.equal(options.servername, 'localhost');
      assert.equal(options.rejectUnauthorized, true);
      assert.match(String(options.ca), /BEGIN CERTIFICATE/);
      assert.match(String(options.cert), /BEGIN CERTIFICATE/);
      assert.match(String(options.key), /BEGIN PRIVATE KEY/);
      assert.equal(options.headers.authorization, 'Bearer rit-token-value');
      assert.equal(options.headers['x-eaagp-session-id'], 'sess-n7');
      assert.equal(options.headers['x-dsh-resource-id'], 'dshres.lab');
      assert.equal(JSON.parse(options.body).jsonrpc, '2.0');
      return { status: 200, body: '{"jsonrpc":"2.0","result":{"isError":false}}' };
    },
  });
  const rows = await hook.query({ sql, columns: ['action', 'decision', 'environment'], format: 'json' });
  assert.equal(rows.rows[0].environment.runtimeActor.runtimeIdentity, 'runtime:node:node.lab.wave2');
  const http = await hook.http({
    method: 'POST',
    url: 'https://localhost:14433/api/v1/integrations/qms/mcp',
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/ca.pem',
    nodeCertFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.pem',
    nodeKeyFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.key',
    headers: { 'x-dsh-resource-id': 'dshres.lab', 'x-eaagp-session-id': 'sess-n7', 'x-eaagp-task-id': 'sess-n7', 'x-eaagp-resource-id': 'dshres.lab', accept: 'application/json', 'content-type': 'application/json' },
    body: { jsonrpc: '2.0', id: 'wave2', method: 'tools/call', params: { name: 'qms.search_quality_records', arguments: { tenantId: 'tenant-n7' } } },
  });
  assert.equal(http.body.result.isError, false);
  assert.equal(typeof http.body, 'object');
  assert.equal(http.tls.mtlsClientCert, true);
  await assert.rejects(() => hook.http({
    method: 'POST',
    url: 'https://localhost:14433/api/v1/integrations/qms/mcp',
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/ca.pem',
    headers: { 'x-dsh-resource-id': 'dshres.lab', 'x-eaagp-session-id': 'sess-n7', 'x-eaagp-resource-id': 'dshres.lab' },
    body: { jsonrpc: '2.0', method: 'tools/call', params: { name: 'qms.search_quality_records' } },
  }), /node-cert-file/);
  await assert.rejects(() => createItem220CliAdapters({ dbPassword: 'lab-only-password', ritToken: '' }).http({
    url: 'https://localhost:14433/api/v1/integrations/qms/mcp',
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/ca.pem',
    nodeCertFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.pem',
    nodeKeyFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.key',
    headers: { 'x-dsh-resource-id': 'dshres.lab', 'x-eaagp-session-id': 'sess-n7', 'x-eaagp-resource-id': 'dshres.lab' },
    body: { jsonrpc: '2.0', method: 'tools/call', params: { name: 'qms.search_quality_records' } },
  }), /auth-context/);
  const deletes = [];
  const cleaned = await executeTenantCleanup({
    fixture: {
      tenantId: 'tenant-write',
      sessionId: 'sess-write',
      taskId: 'task-write',
      grantId: 'grant-write',
      callId: 'wave2-write-call',
      leaseId: 'lease.sess-write',
      manifestId: 'manifest.sess-write',
      assignmentId: 'assignment.sess-write',
      policySubject: 'runtime:node:node.lab.wave2.write-gate',
      policyResource: 'erp.update_work_order_status.sess-write',
    },
    n7TenantId: 'tenant-n7',
    n7SessionId: 'sess-n7',
    n7TaskId: 'task-n7',
    n7GrantId: 'grant-n7',
    foreignIds: ['wave2-b3-d1-n8-session', 'wave2-b3-qms-session'],
    dbPassword: 'lab-only-password',
    async execute(command) {
      deletes.push(command.args.at(-1));
      assert.equal(command.env.PGPASSWORD, 'lab-only-password');
      assert.equal(command.args.includes('lab-only-password'), false);
      assert.equal(/WHERE tenant_id = 'tenant-write'\s*$/.test(command.args.at(-1)), false);
      return { status: 0, stdout: 'DELETE 0\n' };
    },
  });
  assert.equal(cleaned.tenantId, 'tenant-write');
  assert.equal(cleaned.touchedN7, false);
  assert.ok(deletes.length > 7);
  assert.equal(deletes.some((sql) => sql.includes("'sess-n7'") || sql.includes("'wave2-b3-qms-session'")), false);
  assert.equal(judgeFaultResponseSource({ requestUrl: 'http://127.0.0.1:18099/wave2-fault', responseSource: 'fault-proxy' }).reasons.includes('proxy-is-not-governance'), true);
  const direct = parsePsqlJsonRows('[{"n":0}]', ['n']);
  assert.equal(direct.rows[0].n, 0);
  const cache = `/tmp/eaagp-wave2-20261227-cache${process.pid}.json`;
  const writer = createD1CliAdapters({ dbPassword: 'lab-only-password', execute() { return { status: 0, stdout: '' }; } });
  await writer.writeFile(cache, '{"nodeAgentCache":false}\n');
  assert.equal(existsSync(cache), true);
  await writer.removeFile(cache);
  assert.equal(existsSync(cache), false);
});

test('node-agent log stays under the run dir and is removed on stop', async () => {
  const runDir = `/tmp/eaagp-wave2-20261227-log${process.pid}`;
  const script = join(tmpdir(), `wave2-speak-${process.pid}.mjs`);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(script, "import { writeSync } from 'node:fs'; writeSync(1, '已 enrolled\\n启动完成\\n'); setInterval(() => {}, 1000);\n");
  const watched = await watchNodeAgent({
    file: process.execPath,
    args: [script],
    cwd: tmpdir(),
    runDir,
    logPath: `${runDir}/node-agent/node-agent.log`,
    env: {},
  });
  assert.equal(watched.agent.ritReady, true);
  assert.equal(existsSync(`${runDir}/node-agent/node-agent.log`), true);
  assert.equal(existsSync('node-agent-wave2.log'), false);
  watched.stop();
  await new Promise((wait) => setTimeout(wait, 200));
  assert.equal(existsSync(`${runDir}/node-agent/node-agent.log`), false);
  rmSync(runDir, { recursive: true, force: true });
  rmSync(script, { force: true });
});
