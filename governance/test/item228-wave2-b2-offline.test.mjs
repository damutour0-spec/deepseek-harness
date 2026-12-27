import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createD1CliAdapters, runD1Cases, summarizeD1Cases } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import { applyReadonlySecretHandoff, assessLabRitForUse, assessReadonlySecretFile, assertReadonlyCopySource, generateLabMaterials, opensslAvailable, readCertFacts, refreshLabRitToken, ritAuthorizationHeader, validatePrewindowReadonlyEnv, verifyLabRit } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-materials.mjs';
import { B2_CANDIDATE_BASE, buildB2FreezeManifest, evaluateB2FreezeManifest, evaluateB2SealedFreeze, lfBlob } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-freeze.mjs';
import { buildB2HostPlan, evaluateB2HostPlan, probeDockerComposeConfig, validateComposeSources, validateLab182EnvText } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-host-plan.mjs';
import { provisionRunTree, scanPublicRunFiles, teardownRunTree } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-run-tree.mjs';
import { governedHttps } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-https.mjs';
import { preflightN9TimestampSamples, quoteTimestamp } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-n9-timestamp.mjs';
import { runWave2Preflight } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-preflight.mjs';
import { validateE00Document, validateItem228OwnerAlignment } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-e00-draft.mjs';
import { judgeOwnerNotRunCase } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';
import { acceptChildResult, buildExecutedProof } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';
import { WAVE2_CONFIRM_VALUE, WAVE2_LAB_DB, WAVE2_LAB_MARKER } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-reuse-manifest.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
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
    db: WAVE2_LAB_DB,
    sessionResourceId: 'dshres.lab',
    ...extra,
  };
}

test('N9 psql timestamps parse and the preflight can restore them', () => {
  const checked = preflightN9TimestampSamples();
  assert.equal(checked.ok, true, checked.reasons.join(','));
  assert.equal(quoteTimestamp('2026-12-27 13:48:55.123456+00'), "'2026-12-27T13:48:55.123456Z'");
  assert.throws(() => quoteTimestamp('not-a-timestamp'), /timestamp/);
  const preflight = runWave2Preflight(root, []);
  assert.equal(preflight.ok, true, preflight.reasons.join(','));
});

test('N9 expiry restores a PostgreSQL psql timestamp and keeps N6 N8 DSH not run', async () => {
  const restored = [];
  let httpCalls = 0;
  const n9 = await runD1Cases(gateInput({ only: ['N9-lease-expiry-while-authorized'], taskRunId: 'task.lab', tenantId: 'tenant.lab', sessionId: 'session.lab' }), {
    async query(spec) {
      restored.push(spec.sql);
      if (spec.name === 'n9-auth') return { rows: [{ decision: 'PERMIT' }] };
      if (spec.name === 'n9-save') return { stdout: '2026-12-27 13:48:55.123456+00\n' };
      if (spec.name === 'n9-status') return { rows: [{ status: 'RUNNING' }] };
      return { rows: [] };
    },
    async http(request) {
      httpCalls += 1;
      assert.equal(request.servername, 'localhost');
      assert.equal(request.rejectUnauthorized, true);
      assert.equal(request.headers['x-dsh-resource-id'], 'dshres.lab');
      assert.equal(request.headers['x-eaagp-session-id'], 'session.lab');
      assert.equal(request.headers.authorization, undefined);
      return { status: 409, body: { code: 'LEASE_EXPIRED' }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n9.cases[0].ok, true, JSON.stringify(n9.cases));
  assert.ok(restored.some((sql) => sql.includes('to_char(expires_at AT TIME ZONE')));
  assert.ok(restored.some((sql) => sql.includes("'2026-12-27T13:48:55.123456Z'")));
  assert.equal(httpCalls, 1);
  let proxyCalls = 0;
  const proxy = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'], taskRunId: 'task.lab', tenantId: 'tenant.lab', sessionId: 'session.lab' }), {
    async query() { return { rows: [{ status: 'RUNNING' }] }; },
    async http() {
      proxyCalls += 1;
      return { status: 502, body: { code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED', details: { retryable: true }, audits: ['SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED'] }, responseSource: 'governance' };
    },
  });
  assert.equal(proxy.cases[0].verdict, 'NOT RUN');
  assert.equal(proxy.cases[0].ownerAccepted, true);
  assert.equal(proxy.cases[0].ownerAcceptedNotRun, true);
  assert.equal(proxy.cases[0].passForbidden, true);
  assert.notEqual(proxy.cases[0].verdict, 'PASS');
  assert.equal(proxy.cases[0].governanceCalled, false);
  assert.equal(proxyCalls, 0);
  const n6 = await runD1Cases(gateInput({ only: ['N6-node-cached-old-allow-replay'], tenantId: 'tenant.lab' }), {
    async query() { throw new Error('sql'); },
    async http() { throw new Error('http'); },
  });
  assert.equal(n6.cases[0].verdict, 'NOT RUN');
  assert.equal(n6.cases[0].nodeAgentCache, false);
  assert.equal(n6.cases[0].ownerAccepted, true);
  assert.equal(n6.cases[0].ownerAcceptedNotRun, true);
  const dsh = await runD1Cases(gateInput({
    only: ['DSH-full-task'],
    template: 'SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\nRIT_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n',
    values: { LAB_SESSION_RESOURCE_ID: 'dshres.lab' },
  }), {
    async query() { throw new Error('sql'); },
    async execute() { return { status: 0 }; },
    async http() { return { status: 200, body: { taskCompleted: true } }; },
  });
  assert.equal(dsh.cases[0].verdict, 'NOT RUN');
  assert.equal(dsh.cases[0].ownerAccepted, true);
  assert.equal(dsh.cases[0].ownerAcceptedNotRun, true);
  assert.equal(dsh.cases[0].taskCompleted, false);
  assert.ok(dsh.cases[0].requires.includes('real DSH CLI'));
  const accepted = [n6.cases[0], proxy.cases[0], dsh.cases[0]].map((item) => judgeOwnerNotRunCase(item));
  assert.equal(accepted.every((item) => item.ok), true, JSON.stringify(accepted));
  assert.equal(judgeOwnerNotRunCase({ id: 'N6-node-cached-old-allow-replay', verdict: 'PASS', ownerAccepted: true, ownerAcceptedNotRun: true, nodeAgentCache: false }).ok, false);
  assert.equal(judgeOwnerNotRunCase({ id: 'P0-lab-stack-isolation', verdict: 'NOT RUN' }).reasons.includes('unexpected-not-run'), true);
  assert.equal(judgeOwnerNotRunCase({ id: 'D3_TOOL_GRANT', verdict: 'NOT RUN', ownerAccepted: true, exclusion: true }).reasons.includes('exclusion-accepted'), true);
  assert.equal(judgeOwnerNotRunCase({ id: 'D2_REAL_ENGINES', verdict: 'PASS', exclusion: true }).reasons.includes('exclusion-pass'), true);
  const parent = buildExecutedProof('09-step6-dsh.json', {
    ok: true,
    cases: [
      { id: 'N8-503-run-grant-store', verdict: 'PASS' },
      n6.cases[0],
      proxy.cases[0],
      dsh.cases[0],
    ],
  });
  assert.equal(acceptChildResult({ stdout: parent, status: 0, expectedEvidence: '09-step6-dsh.json' }).ok, true);
  const unmarked = buildExecutedProof('09-step6-dsh.json', { ok: true, cases: [{ id: 'DSH-full-task', verdict: 'NOT RUN', taskCompleted: false }] });
  assert.equal(acceptChildResult({ stdout: unmarked, status: 0, expectedEvidence: '09-step6-dsh.json' }).ok, false);
  const flipped = buildExecutedProof('09-step6-dsh.json', { ok: true, cases: [{ id: 'N6-node-cached-old-allow-replay', verdict: 'PASS', ownerAccepted: true, ownerAcceptedNotRun: true, nodeAgentCache: false }] });
  assert.equal(acceptChildResult({ stdout: flipped, status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('whitelist-pass'), true);
  const other = buildExecutedProof('09-step6-dsh.json', { ok: true, cases: [{ id: 'N9-lease-expiry-while-authorized', verdict: 'NOT RUN' }] });
  assert.equal(acceptChildResult({ stdout: other, status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('unexpected-not-run'), true);
  const d3 = buildExecutedProof('08-step5-matrix.json', { ok: true, results: [{ id: 'D3_TOOL_GRANT', verdict: 'NOT RUN', ownerAccepted: true, exclusion: true }] });
  assert.equal(acceptChildResult({ stdout: d3, status: 0, expectedEvidence: '08-step5-matrix.json' }).reasons.includes('exclusion-accepted'), true);
});

test('governed HTTPS requires the CA, localhost SNI, and auth headers', async () => {
  const seen = [];
  const response = await governedHttps({
    method: 'POST',
    url: 'https://localhost:14433/api/v1/market/sessions/session.lab/authorization-decision',
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile: '/tmp/eaagp-wave2-20261227-run/certs/ca.pem',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-dsh-resource-id': 'dshres.lab',
      'x-eaagp-session-id': 'session.lab',
      'x-eaagp-task-id': 'task.lab',
      'x-eaagp-resource-id': 'dshres.lab',
    },
    body: { decisionId: 'decision.lab' },
  }, {
    ritToken: 'rit-token-value',
    readFile() { return '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'; },
    async requestHttps(options) {
      seen.push(options);
      return { status: 200, body: '{"ok":true}' };
    },
  });
  assert.equal(response.responseSource, 'governance');
  assert.equal(response.tls.rejectUnauthorized, true);
  assert.equal(seen[0].servername, 'localhost');
  assert.equal(seen[0].headers.authorization, 'Bearer rit-token-value');
  assert.equal(seen[0].headers['x-dsh-resource-id'], 'dshres.lab');
  await assert.rejects(() => governedHttps({
    url: 'https://localhost:14433/healthz',
    servername: '127.0.0.1',
    rejectUnauthorized: true,
    caFile: '/tmp/eaagp-wave2-ca.pem',
    headers: { 'x-dsh-resource-id': 'dshres.lab', 'x-eaagp-session-id': 'session.lab', 'x-eaagp-resource-id': 'dshres.lab' },
  }, { ritToken: 'rit-token-value', readFile() { return '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'; } }), /sni/);
  await assert.rejects(() => governedHttps({
    url: 'https://localhost:14433/healthz',
    servername: 'localhost',
    rejectUnauthorized: false,
    caFile: '/tmp/eaagp-wave2-ca.pem',
    headers: { 'x-dsh-resource-id': 'dshres.lab', 'x-eaagp-session-id': 'session.lab', 'x-eaagp-resource-id': 'dshres.lab' },
  }, { ritToken: 'rit-token-value' }), /tls-verify/);
  const source = readFileSync(fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-https.mjs', import.meta.url)), 'utf8');
  assert.equal(source.includes('NODE_TLS_REJECT_UNAUTHORIZED'), false);
});

test('freeze manifest and host plan stay unfilled and offline', () => {
  const manifest = buildB2FreezeManifest(root);
  assert.equal(evaluateB2FreezeManifest(manifest).ok, true, evaluateB2FreezeManifest(manifest).reasons.join(','));
  assert.ok(manifest.files.length > 11);
  assert.ok(manifest.files.some((item) => item.path.endsWith('compose.lab182.yml')));
  assert.ok(manifest.files.some((item) => item.path.endsWith('Caddyfile.lab182')));
  assert.ok(manifest.files.some((item) => item.path === 'node-agent/node-agent.mjs'));
  assert.equal(manifest.remoteFreeze.status, 'PENDING');
  assert.equal(manifest.remoteFreeze.operatorWitness.signed, false);
  assert.equal(manifest.imageId, null);
  assert.equal(manifest.frozenHead, null);
  assert.equal(manifest.dumpPresent, false);
  assert.equal(manifest.ownerAcceptedNotRun, false);
  assert.equal(manifest.ownerDecision.decidedAt, '2026-12-27T22:22:00+08:00');
  assert.deepEqual(manifest.ownerDecision.cases.map((item) => item.caseId), ['N6-node-cached-old-allow-replay', 'N8-502-b-run-helper', 'DSH-full-task']);
  assert.equal(manifest.ownerDecision.cases.every((item) => item.verdict === 'NOT RUN' && item.ownerAccepted === true && item.passForbidden === true), true);
  assert.throws(() => buildB2FreezeManifest(root, null, { frozenHead: '0'.repeat(40) }), /frozen-head/);
  assert.throws(() => buildB2FreezeManifest(root, null, { frozenHead: B2_CANDIDATE_BASE }), /frozen-head/);
  assert.throws(() => buildB2FreezeManifest(root, ['missing-controlled.txt']), /missing-controlled-file/);
  const sealedHead = 'a'.repeat(40);
  const sealed = buildB2FreezeManifest(root, null, { frozenHead: sealedHead });
  assert.equal(evaluateB2FreezeManifest(sealed).ok, false);
  assert.equal(evaluateB2SealedFreeze(sealed, sealedHead).ok, true);
  assert.equal(evaluateB2SealedFreeze({ ...sealed, imageDigest: 'sha256:forged' }, sealedHead).ok, false);
  const witness = {
    ...manifest,
    remoteFreeze: { ...manifest.remoteFreeze, operatorWitness: { status: 'SIGNED', signed: true } },
  };
  assert.equal(evaluateB2FreezeManifest(witness).ok, false);
  const sample = manifest.files.find((item) => item.path.endsWith('wave2-n9-timestamp.mjs'));
  const disk = lfBlob(readFileSync(join(root, sample.path), 'utf8'));
  assert.equal(sample.sha256, disk.sha256);
  assert.equal(sample.bytes, disk.bytes);
  const forged = { ...manifest, imageId: 'sha256:forged', replacesProductionImage830ec81c: true };
  assert.equal(evaluateB2FreezeManifest(forged).ok, false);
  const plan = buildB2HostPlan();
  assert.equal(evaluateB2HostPlan(plan).ok, true);
  assert.equal(plan.steps.every((step) => step.status === 'NOT_RUN'), true);
  assert.equal(plan.hostPreflight.every((item) => item.status === 'AUTHORIZED_NOT_RUN' && item.executed === false), true);
  assert.equal(plan.ownerDecisionCases.every((item) => item.verdict === 'NOT RUN' && item.ownerAccepted === true && item.passForbidden === true), true);
  assert.equal(plan.steps.find((step) => step.id === 'runtime-prep').status, 'NOT_RUN');
  assert.equal(plan.hostStarted, false);
  assert.equal(validateComposeSources(root).ok, true, validateComposeSources(root).reasons.join(','));
  const dir = fileURLToPath(new URL('../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/', import.meta.url));
  const refused = spawnSync(process.execPath, [`${dir}wave2-b2-host-plan.mjs`, '--ssh'], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  const dry = spawnSync(process.execPath, [`${dir}wave2-b2-freeze.mjs`], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /WAVE2_B2_FREEZE_NOT_RUN/);
  assert.equal(dry.stdout.includes('sha256:forged'), false);
});

test('RUN tree provisioning writes no placeholders and removes itself', async () => {
  if (!opensslAvailable()) {
    assert.equal(opensslAvailable(), false);
    return;
  }
  const runDir = `/tmp/eaagp-wave2-20261227-b2${process.pid}`;
  try {
    const built = provisionRunTree({ runDir, repoRoot: root });
    assert.equal(built.ok, true, JSON.stringify(built.reasons ?? built.materials ?? built));
    assert.equal(built.labEnv.placeholderFree, true);
    assert.equal(built.config.mode, 0o600);
    assert.equal(scanPublicRunFiles(runDir).ok, true);
    const password = readFileSync(join(runDir, 'auth', 'db.password'), 'utf8').trim();
    const lab = readFileSync(join(runDir, 'lab.env'), 'utf8');
    assert.equal(createHash('sha256').update(lab.match(/LAB_PG_PASSWORD=(\S+)/)[1]).digest('hex'), createHash('sha256').update(password).digest('hex'));
    assert.equal(JSON.stringify(built).includes(password), false);
    assert.ok(built.agent.files.length > 10);
    assert.equal(built.agent.files.includes('node-agent/rit.mjs'), true);
    assert.equal(built.agent.files.includes('node-agent/session-client.mjs'), true);
    assert.equal(built.agent.packageInstall, 'not-required');
    assert.equal(built.smoke.imported, true);
    assert.equal(built.smoke.failClosed, true);
    assert.equal(built.composeEnv.dumpPresent, false);
    assert.equal(built.composeEnv.instantClientReady, false);
    const envText = readFileSync(join(runDir, '.env.lab182'), 'utf8');
    const envCheck = validateLab182EnvText(envText, runDir.replace(/\\/g, '/'));
    assert.equal(envCheck.ok, true, envCheck.reasons.join(','));
    assert.equal(envText.includes(password), true);
    assert.equal(JSON.stringify(built).includes(password), false);
    const modeOf = (relative) => statSync(join(runDir, relative)).mode & 0o777;
    if (process.platform !== 'win32') {
      assert.equal(modeOf('secrets/rit-private.pem'), 0o600);
      assert.equal(modeOf('auth/rit.token'), 0o600);
      assert.equal(modeOf('secrets/qms-mysql.json'), 0o600);
      assert.equal(modeOf('secrets/erp-oracle.json'), 0o600);
      assert.equal(modeOf('certs/server.key'), 0o600);
      assert.equal(modeOf('certs/node.lab.182.key'), 0o600);
    }
    const serverCert = readCertFacts(join(runDir, 'certs', 'server.pem'), join(runDir, 'certs', 'ca.pem'));
    assert.equal(serverCert.issuedByCa, true);
    assert.equal(serverCert.opensslVerify, true);
    assert.equal(serverCert.serverAuth, true);
    assert.equal(serverCert.clientAuth, false);
    assert.match(serverCert.subjectAltName, /DNS:localhost/);
    assert.match(serverCert.subject, /localhost/);
    const nodeCert = readCertFacts(join(runDir, 'certs', 'node.lab.182.pem'), join(runDir, 'certs', 'ca.pem'));
    assert.equal(nodeCert.issuedByCa, true);
    assert.equal(nodeCert.clientAuth, true);
    assert.equal(nodeCert.serverAuth, false);
    assert.match(nodeCert.subjectAltName, /DNS:node\.lab\.wave2/);
    assert.match(nodeCert.subjectAltName, /DNS:node\.lab\.182/);
    const validTo = Date.parse(nodeCert.validTo);
    assert.ok(validTo > Date.now());
    assert.ok(validTo < Date.now() + 40 * 24 * 60 * 60 * 1000);
    const token = readFileSync(join(runDir, 'auth', 'rit.token'), 'utf8').trim();
    const publicKey = readFileSync(join(runDir, 'keys', 'rit-public.pem'), 'utf8');
    const verified = verifyLabRit(token, publicKey, {
      kid: built.materials.publicKeyIds.rit,
      nodeId: 'node.lab.wave2',
      resourceId: 'dshres.lab',
      tenantId: 'tenant-a',
    });
    assert.equal(verified.ok, true, verified.reasons.join(','));
    const header = ritAuthorizationHeader(token);
    assert.equal(header.startsWith('Bearer '), true);
    assert.equal(header.slice('Bearer '.length) === token, true);
    assert.equal(header.split('.').length, 3);
    const qmsText = readFileSync(join(runDir, 'secrets', 'qms-mysql.json'), 'utf8');
    const qms = JSON.parse(qmsText);
    assert.equal(qms.host, 'qms.lab.invalid');
    assert.equal(qms.readOnly, true);
    assert.equal(JSON.stringify(built).includes(qms.password), false);
    const qmsShape = assessReadonlySecretFile('qms-mysql.json', qmsText);
    assert.equal(qmsShape.ok, true, qmsShape.reasons.join(','));
    assert.equal(JSON.stringify(qmsShape).includes(qms.password), false);
    const erpText = readFileSync(join(runDir, 'secrets', 'erp-oracle.json'), 'utf8');
    const erp = JSON.parse(erpText);
    assert.equal(erp.user, 'LCCS');
    const erpShape = assessReadonlySecretFile('erp-oracle.json', erpText);
    assert.equal(erpShape.ok, true, erpShape.reasons.join(','));
    assert.equal(JSON.stringify(erpShape).includes(erp.password), false);
    assert.equal(assessReadonlySecretFile('erp-ssh.json', erpText).reasons.includes('erp-ssh'), true);
    assert.equal(assertReadonlyCopySource('/opt/eaagp/.runtime/security/qms-mysql.json').ok, false);
    assert.match(envText, /LAB_QMS_SAMPLE_PRODUCT_NO=3000042352/);
    assert.match(envText, /LAB_ERP_SAMPLE_WORK_ORDER=AEMF-21120001/);
    assert.match(envText, /LAB_ERP_SAMPLE_MATERIAL_CODE=01-3-001-1157001/);
    assert.match(envText, /LAB_ERP_DB_USER=LCCS/);
    assert.match(envText, /MARKET_LISTING_ENABLED=false/);
    const caddy = readFileSync(join(runDir, 'compose', 'Caddyfile.lab182'), 'utf8');
    assert.match(caddy, /\/etc\/caddy\/certs\/server\.pem/);
    const probed = probeDockerComposeConfig({
      composeFile: join(runDir, 'compose', 'compose.lab182.yml'),
      envFile: join(runDir, '.env.lab182'),
    });
    if (probed.status === 'NOT_RUN') assert.equal(probed.dockerInvoked, false);
    else if (probed.exitCode !== 0 && /daemon|cannot connect|npipe|docker_engine/i.test(probed.stderr ?? '')) {
      assert.equal(probed.dockerInvoked, true);
      assert.notEqual(probed.status, 'CONFIG_OK');
    } else {
      assert.equal(probed.exitCode, 0);
    }
    const injected = probeDockerComposeConfig({
      composeFile: join(runDir, 'compose', 'compose.lab182.yml'),
      envFile: join(runDir, '.env.lab182'),
      spawnImpl(bin, args) {
        assert.equal(bin, 'docker');
        assert.equal(args.includes('up'), false);
        assert.equal(args.at(-1), 'config');
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(injected.status, 'CONFIG_OK');
    assert.equal(injected.stdoutOmitted, true);
    const sessionKeys = JSON.parse(readFileSync(join(runDir, 'keys', 'session-trusted-public-keys.json'), 'utf8'));
    createPublicKey(sessionKeys.items[0].publicKey);
    const copied = readFileSync(join(runDir, 'node-agent', 'node-agent.mjs'));
    const source = readFileSync(join(root, 'node-agent', 'node-agent.mjs'));
    assert.equal(createHash('sha256').update(copied).digest('hex'), createHash('sha256').update(source).digest('hex'));
    const server = https.createServer({
      key: readFileSync(join(runDir, 'certs', 'governance.key')),
      cert: readFileSync(join(runDir, 'certs', 'governance.pem')),
    }, (req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          sni: req.socket.servername ?? null,
          resource: req.headers['x-dsh-resource-id'] ?? null,
          session: req.headers['x-eaagp-session-id'] ?? null,
          hasAuthorization: Boolean(req.headers.authorization),
          body,
        }));
      });
    });
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(14433, '127.0.0.1', resolveListen);
    });
    try {
      const http = await createD1CliAdapters({
        dbPassword: 'lab-only-password',
        auth: { ritToken: 'rit-token-value' },
        readFile: (file) => readFileSync(file),
      }).http({
        method: 'POST',
        url: 'https://localhost:14433/api/v1/market/sessions/session.lab/authorization-decision',
        servername: 'localhost',
        rejectUnauthorized: true,
        caFile: join(runDir, 'certs', 'ca.pem'),
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-dsh-resource-id': 'dshres.lab',
          'x-eaagp-session-id': 'session.lab',
          'x-eaagp-task-id': 'task.lab',
          'x-eaagp-resource-id': 'dshres.lab',
        },
        body: { decisionId: 'decision.lab' },
      });
      assert.equal(http.body.sni, 'localhost');
      assert.equal(http.body.resource, 'dshres.lab');
      assert.equal(http.body.session, 'session.lab');
      assert.equal(http.body.hasAuthorization, true);
      assert.equal(http.body.body.includes('rit-token-value'), false);
      await assert.rejects(() => createD1CliAdapters({
        dbPassword: 'lab-only-password',
        auth: { ritToken: 'rit-token-value' },
        readFile: (file) => readFileSync(file),
      }).http({
        method: 'GET',
        url: 'https://localhost:14433/healthz',
        servername: 'localhost',
        rejectUnauthorized: true,
        caFile: join(runDir, 'certs', 'node.pem'),
        headers: {
          'x-dsh-resource-id': 'dshres.lab',
          'x-eaagp-session-id': 'session.lab',
          'x-eaagp-resource-id': 'dshres.lab',
        },
      }));
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  } finally {
    teardownRunTree(runDir);
    rmSync(runDir, { recursive: true, force: true });
  }
});

function ritPayload(token) {
  const segment = String(token).split('.')[1];
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

function stableClaims(payload) {
  const next = { ...payload };
  for (const key of ['iat', 'nbf', 'exp', 'jti']) delete next[key];
  return next;
}

test('owner-accepted NOT RUN does not fail an otherwise executed D1 run', async () => {
  let sessionCalls = 0;
  const full = await runD1Cases(gateInput({
    taskRunId: 'task.lab',
    tenantId: 'tenant.lab',
    sessionId: 'session.lab',
    decisionId: 'decision.lab',
    oldPermitId: 'permit.old',
    oldDecisionId: 'decision.old',
    currentEpoch: 3,
    template: 'SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\nRIT_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n',
    values: { LAB_SESSION_RESOURCE_ID: 'dshres.lab' },
  }), {
    async query(spec) {
      if (spec.name === 'n9-auth' || spec.name === 'permit-before' || spec.name === 'permit-after') return { rows: [{ id: 'permit.old', decision: 'PERMIT' }] };
      if (spec.name === 'n9-save' && spec.columns?.includes('generation')) return { rows: [{ generation: 4 }] };
      if (spec.name === 'n9-save') return { rows: [{ expires_at: '2026-12-27T13:48:55Z' }] };
      return { rows: [{ status: 'RUNNING', grantee: 'eaagp_app', privilege_type: 'SELECT' }] };
    },
    async http(request) {
      const url = request.url;
      if (url.includes('/complete')) {
        const code = Number.isInteger(request.body?.generation) ? 'LEASE_GENERATION_STALE' : 'LEASE_EXPIRED';
        return { status: 409, body: { code }, requestUrl: url, responseSource: 'governance' };
      }
      if (url.includes('/task-runs/') && request.body?.revocationEpoch != null) {
        return { status: 409, body: { code: 'AUTHORIZATION_DECISION_EPOCH_STALE' }, requestUrl: url, responseSource: 'governance' };
      }
      if (url.includes('/task-runs/')) {
        return { status: 503, body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } }, requestUrl: url, responseSource: 'governance' };
      }
      sessionCalls += 1;
      const code = sessionCalls === 1 ? 'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE' : 'AUTHORIZATION_DECISION_UNAVAILABLE';
      return { status: 503, body: { code }, requestUrl: url, responseSource: 'governance' };
    },
  });
  assert.equal(full.ok, true, JSON.stringify(full.cases.map((item) => ({ id: item.caseId, ok: item.ok, verdict: item.verdict, reasons: item.reasons }))));
  assert.equal(full.exitCode, 0);
  assert.equal(full.runStatus, 'EXECUTED_LAB_ONLY');
  assert.equal(full.code, 'WAVE2_D1_EXECUTED');
  const acceptedIds = ['N6-node-cached-old-allow-replay', 'N8-502-b-run-helper', 'DSH-full-task'];
  for (const id of acceptedIds) {
    const item = full.cases.find((row) => row.caseId === id);
    assert.equal(item.verdict, 'NOT RUN');
    assert.notEqual(item.verdict, 'PASS');
    assert.equal(item.ok, false);
    assert.equal(item.ownerAccepted, true);
    assert.equal(item.ownerAcceptedNotRun, true);
    assert.equal(item.passForbidden, true);
  }
  assert.equal(full.cases.find((row) => row.caseId === 'N6-node-cached-old-allow-replay').nodeAgentCache, false);
  assert.equal(full.cases.find((row) => row.caseId === 'N8-502-b-run-helper').governanceCalled, false);
  assert.notEqual(full.cases.find((row) => row.caseId === 'N8-502-b-run-helper').responseSource, 'fault-proxy');
  assert.equal(full.cases.find((row) => row.caseId === 'DSH-full-task').taskCompleted, false);
  const proof = buildExecutedProof('09-step6-dsh.json', { ok: full.ok, cases: full.cases });
  assert.equal(acceptChildResult({ stdout: proof, status: 0, expectedEvidence: '09-step6-dsh.json' }).ok, true);
  const flipped = full.cases.map((item) => (item.caseId === 'N6-node-cached-old-allow-replay' ? { ...item, ok: true, verdict: 'PASS' } : item));
  assert.equal(summarizeD1Cases(flipped).ok, false);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: flipped }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('whitelist-pass'), true);
  const undisclosed = full.cases.map((item) => (item.caseId === 'N8-502-b-run-helper' ? { ...item, governanceCalled: true } : item));
  assert.equal(summarizeD1Cases(undisclosed).code, 'WAVE2_D1_FAIL');
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: undisclosed }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('n8-disclosure'), true);
  const extra = [...full.cases, { caseId: 'N9-extra-not-run', verdict: 'NOT RUN', ok: false }];
  assert.equal(summarizeD1Cases(extra).ok, false);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: extra }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('unexpected-not-run'), true);
  const failed = full.cases.map((item) => (item.caseId === 'N6-old-epoch-decision-409' ? { ...item, ok: false, verdict: 'FAIL' } : item));
  assert.equal(summarizeD1Cases(failed).exitCode, 1);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: failed }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('case-verdict'), true);
  assert.equal(summarizeD1Cases([{ caseId: 'D3_TOOL_GRANT', verdict: 'PASS', exclusion: true, ok: true }]).ok, false);
  assert.equal(summarizeD1Cases([{ caseId: 'D2_REAL_ENGINES', verdict: 'PASS', exclusion: true, ok: true }]).ok, false);
  const d2 = buildExecutedProof('08-step5-matrix.json', { ok: true, results: [{ id: 'D2_REAL_ENGINES', verdict: 'PASS', exclusion: true }] });
  assert.equal(acceptChildResult({ stdout: d2, status: 0, expectedEvidence: '08-step5-matrix.json' }).reasons.includes('exclusion-pass'), true);
});

test('RIT refresh keeps the key and rejects stale tokens', () => {
  const runDir = `/tmp/eaagp-wave2-20261227-rit${process.pid}`;
  try {
    generateLabMaterials(runDir, { nodeId: 'node.lab.wave2', resourceId: 'dshres.lab', tenantId: 'tenant-a' });
    const privatePath = join(runDir, 'secrets', 'rit-private.pem');
    const publicPath = join(runDir, 'keys', 'rit-public.pem');
    const qmsPath = join(runDir, 'secrets', 'qms-mysql.json');
    assert.equal(existsSync(privatePath), true);
    const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
    const before = { privateKey: hash(privatePath), publicKey: hash(publicPath), qms: hash(qmsPath) };
    const previous = readFileSync(join(runDir, 'auth', 'rit.token'), 'utf8').trim();
    const previousPayload = ritPayload(previous);
    const refreshed = refreshLabRitToken(runDir);
    assert.equal(refreshed.ok, true, refreshed.reasons?.join(','));
    assert.equal(refreshed.ttlSeconds, 3600);
    assert.equal(refreshed.ttlSeconds <= 3600, true);
    assert.equal(refreshed.regeneratedKey, false);
    assert.equal(refreshed.tokenPrinted, false);
    const token = readFileSync(join(runDir, 'auth', 'rit.token'), 'utf8').trim();
    assert.equal(JSON.stringify(refreshed).includes(token), false);
    const publicKey = readFileSync(publicPath, 'utf8');
    const verified = verifyLabRit(token, publicKey, { kid: refreshed.kid, nodeId: 'node.lab.wave2', resourceId: 'dshres.lab', tenantId: 'tenant-a' });
    assert.equal(verified.ok, true, verified.reasons.join(','));
    const payload = ritPayload(token);
    assert.equal(payload.exp - payload.iat, 3600);
    assert.equal(refreshed.kid, ritPayloadHeaderKid(token));
    assert.deepEqual(stableClaims(payload), stableClaims(previousPayload));
    assert.notEqual(payload.jti, previousPayload.jti);
    const usable = assessLabRitForUse(token, publicKey, { kid: refreshed.kid, jti: payload.jti }, payload.iat + 10);
    assert.equal(usable.ok, true, usable.reasons.join(','));
    const stale = assessLabRitForUse(previous, publicKey, { kid: refreshed.kid, jti: payload.jti }, payload.iat + 10);
    assert.equal(stale.ok, false);
    assert.equal(stale.reasons.includes('stale'), true);
    const expired = assessLabRitForUse(previous, publicKey, { kid: refreshed.kid }, previousPayload.exp);
    assert.equal(expired.expired, true);
    assert.equal(expired.ok, false);
    assert.equal(assessLabRitForUse('', publicKey, { kid: refreshed.kid }).reasons.includes('missing'), true);
    const tooLong = refreshLabRitToken(runDir, { ttlSeconds: 3601 });
    assert.equal(tooLong.ok, false);
    assert.equal(readFileSync(join(runDir, 'auth', 'rit.token'), 'utf8').trim(), token);
    assert.equal(hash(privatePath), before.privateKey);
    assert.equal(hash(publicPath), before.publicKey);
    assert.equal(hash(qmsPath), before.qms);
    rmSync(join(runDir, 'auth', 'rit.token'));
    assert.equal(refreshLabRitToken(runDir).reasons.includes('missing'), true);
    assert.equal(hash(privatePath), before.privateKey);
    if (process.platform !== 'win32') assert.equal(statSync(join(runDir, 'secrets', 'rit-private.pem')).mode & 0o777, 0o600);
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
});

function ritPayloadHeaderKid(token) {
  return JSON.parse(Buffer.from(String(token).split('.')[0], 'base64url').toString('utf8')).kid;
}

test('readonly secret handoff rewrites the lab env without printing secrets', () => {
  const placeholder = 'LAB_ERP_DB_CONNECT_STRING=lab-oracle.invalid:1521/LAB\nLAB_ERP_DB_USER=LCCS\n';
  assert.equal(validatePrewindowReadonlyEnv(placeholder).reasons.includes('invalid-placeholder'), true);
  const qms = { host: 'qms.lab.example', port: 3306, database: 'lab_qms', user: 'qms_ro', password: 'fixture-qms-password', readOnly: true };
  const erp = { user: 'LCCS', password: 'fixture-erp-password', connectString: 'lab-oracle.example:1521/LABRO', readOnly: true };
  const handed = applyReadonlySecretHandoff(placeholder, { qmsText: `${JSON.stringify(qms)}\n`, erpText: `${JSON.stringify(erp)}\n`, sourcePath: '/var/lab/readonly/erp-oracle.json' });
  assert.equal(handed.ok, true, handed.reasons?.join(','));
  assert.match(handed.envText, /LAB_ERP_DB_CONNECT_STRING=lab-oracle\.example:1521\/LABRO/);
  assert.match(handed.envText, /LAB_ERP_DB_USER=LCCS/);
  assert.equal(handed.envText.includes('.invalid'), false);
  assert.equal(handed.envText.includes(qms.password), false);
  assert.equal(handed.envText.includes(erp.password), false);
  assert.equal(JSON.stringify(handed.acceptance).includes(qms.password), false);
  assert.equal(handed.acceptance.mode, '0600');
  assert.equal(handed.acceptance.owner, 'root:root');
  const checked = validatePrewindowReadonlyEnv(handed.envText, { qmsText: JSON.stringify(qms), erpText: JSON.stringify(erp) });
  assert.equal(checked.ok, true, checked.reasons.join(','));
  const stillInvalid = applyReadonlySecretHandoff(placeholder, {
    qmsText: JSON.stringify({ ...qms, host: 'qms.lab.invalid' }),
    erpText: JSON.stringify(erp),
  });
  assert.equal(stillInvalid.ok, false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { qmsText: JSON.stringify(qms), erpText: JSON.stringify(erp), sourcePath: '/opt/eaagp/.runtime/security/erp-oracle.json' }).ok, false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { qmsText: JSON.stringify(qms), erpText: JSON.stringify({ ...erp, user: 'root' }) }).ok, false);
});

test('E-00 and item 228 match the Owner 22:22 B-2 decision', () => {
  const e00 = validateE00Document(root);
  assert.equal(e00.ok, true, e00.reasons.join(','));
  const item228 = validateItem228OwnerAlignment(root);
  assert.equal(item228.ok, true, item228.reasons.join(','));
  const text = readFileSync(join(root, 'docs/ops/item227-wave2-e00-draft-20261227.md'), 'utf8');
  assert.equal(text.includes('本文件不授权 B-2'), false);
  assert.match(text, /不再作为 B-2 冻结前置/);
  assert.match(text, /波次3生产未授权/);
});

test('material generator refuses a path outside the run directory', () => {
  const outside = mkdtempSync(join(tmpdir(), 'wave2-outside-'));
  const refused = generateLabMaterials(outside);
  assert.equal(refused.ok, false);
  rmSync(outside, { recursive: true, force: true });
});
