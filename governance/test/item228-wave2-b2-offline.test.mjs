import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createD1CliAdapters, runD1Cases, summarizeD1Cases } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import { applyReadonlySecretHandoff, assessLabRitForUse, assessReadonlySecretFile, assertReadonlyCopySource, generateLabMaterials, opensslAvailable, readCertFacts, refreshLabRitToken, ritAuthorizationHeader, signLabRit, validatePrewindowReadonlyEnv, verifyLabRit } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-materials.mjs';
import { B2_CANDIDATE_BASE, buildB2FreezeManifest, evaluateB2FreezeManifest, evaluateB2SealedFreeze, lfBlob } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-freeze.mjs';
import { buildB2HostPlan, evaluateB2HostPlan, probeDockerComposeConfig, validateComposeSources, validateLab182EnvText } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-host-plan.mjs';
import { provisionRunTree, scanPublicRunFiles, teardownRunTree } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-run-tree.mjs';
import { assertPreregTarget, labNodeIds } from '../../.tasks/in-progress/ITEM-182-EXTERNAL-LAB/lab182-node-prereg.mjs';
import { governedHttps } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-https.mjs';
import { preflightN9TimestampSamples, quoteTimestamp } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-n9-timestamp.mjs';
import { runWave2Preflight } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-preflight.mjs';
import { validateDocsOwnerAlignment, validateE00Document, validateItem228OwnerAlignment } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-e00-draft.mjs';
import { judgeOwnerNotRunCase, OWNER_ACCEPTED_NOT_RUN_CASES, OWNER_NOT_RUN_DECISION } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-offline-contracts.mjs';
import { acceptChildResult, assertCleanupPath, assertLab182RunPath, buildExecutedProof } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-executable-gate.mjs';
import {
  CERT_FILE_NAMES,
  RAW_RESTORE_BASELINE_COUNTS,
  REQUIRED_DUMP_SHA256,
  REQUIRED_IMAGE_ID,
  REQUIRED_IMAGE_TAG,
  SECRET_FILE_NAMES,
  runPreflight,
} from '../../.tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs';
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
  const n9 = await runD1Cases(gateInput({ only: ['N9-lease-expiry-while-authorized'] }), {
    async query(spec) {
      restored.push(spec.sql);
      if (spec.name === 'decision-before') return { rows: [] };
      if (spec.name === 'decision-after') {
        return {
          rows: [{
            id: 'permit.n9',
            action: 'qms.tool.invoke',
            decision: 'PERMIT',
            reason: 'EXPLICIT_ALLOW',
            request_id: 'server-uuid',
            environment: {
              reasonCode: 'EXPLICIT_ALLOW',
              sessionId: 'wave2-b3-d1-n9-session',
              taskRunId: 'wave2-b3-d1-n9-task',
              grantId: 'wave2-b3-d1-n9-grant',
              runtimeActor: { runtimeIdentity: 'runtime:node:node.lab.182', tenantId: 'tenant-a', sessionId: 'wave2-b3-d1-n9-session', taskId: 'wave2-b3-d1-n9-task', grantId: 'wave2-b3-d1-n9-grant', delegatedBy: 'wave2-b3-principal' },
            },
          }],
        };
      }
      if (spec.name === 'n9-auth') return { rows: [{ id: 'permit.n9', decision: 'PERMIT' }] };
      if (spec.name === 'n9-save' || spec.name === 'n9-restore-verify') return { stdout: '2026-12-27 13:48:55.123456+00\n' };
      if (spec.name === 'n9-binding-before' || spec.name === 'n9-binding-after') return { rows: [{ status: 'ACTIVE', lease_generation: '1' }] };
      if (spec.name === 'n9-audit-before' || spec.name === 'n9-audit-after') return { rows: [{ n: '0' }] };
      if (spec.name === 'n9-status') return { rows: [{ status: 'RUNNING' }] };
      return { rows: [] };
    },
    async http(request) {
      httpCalls += 1;
      assert.equal(request.servername, 'localhost');
      assert.equal(request.rejectUnauthorized, true);
      assert.equal(request.headers['x-dsh-resource-id'], 'dshres.lab');
      assert.equal(request.headers['x-eaagp-session-id'], 'wave2-b3-d1-n9-session');
      assert.equal(request.headers.authorization, undefined);
      if (request.body?.method === 'tools/call') return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: request.url, responseSource: 'governance' };
      return { status: 409, body: { code: 'LEASE_EXPIRED' }, requestUrl: request.url, responseSource: 'governance' };
    },
  });
  assert.equal(n9.cases[0].ok, true, JSON.stringify(n9.cases));
  assert.ok(restored.some((sql) => sql.includes('to_char(expires_at AT TIME ZONE')));
  assert.ok(restored.some((sql) => sql.includes("'2026-12-27T13:48:55.123456Z'")));
  assert.equal(httpCalls, 2);
  let proxyCalls = 0;
  const proxy = await runD1Cases(gateInput({ only: ['N8-502-b-run-helper'] }), {
    async query() { return { rows: [{ status: 'RUNNING' }] }; },
    async http() {
      proxyCalls += 1;
      return { status: 502, body: { code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED', details: { retryable: true }, audits: ['SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED'] }, responseSource: 'governance' };
    },
  });
  assert.equal(proxy.cases[0].verdict, 'FAIL');
  assert.notEqual(proxy.cases[0].verdict, 'PASS');
  assert.equal(proxy.cases[0].ownerAccepted, undefined);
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
  const accepted = [n6.cases[0], dsh.cases[0]].map((item) => judgeOwnerNotRunCase(item));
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

test('governed HTTPS requires the CA, node mTLS cert/key, localhost SNI, and auth headers', async () => {
  const seen = [];
  const readPem = (file) => (String(file).endsWith('.key')
    ? `-----BEGIN ${'PRIVATE KEY'}-----\nMIIB\n-----END ${'PRIVATE KEY'}-----\n`
    : '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n');
  const response = await governedHttps({
    method: 'POST',
    url: 'https://localhost:14433/api/v1/market/sessions/session.lab/authorization-decision',
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/ca.pem',
    nodeCertFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.pem',
    nodeKeyFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.key',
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
    readFile: readPem,
    async requestHttps(options) {
      seen.push(options);
      return { status: 200, body: '{"ok":true}' };
    },
  });
  assert.equal(response.responseSource, 'governance');
  assert.equal(response.tls.rejectUnauthorized, true);
  assert.equal(response.tls.mtlsClientCert, true);
  assert.equal(seen[0].servername, 'localhost');
  assert.match(String(seen[0].ca), /BEGIN CERTIFICATE/);
  assert.match(String(seen[0].cert), /BEGIN CERTIFICATE/);
  assert.match(String(seen[0].key), /BEGIN PRIVATE KEY/);
  assert.equal(seen[0].headers.authorization, 'Bearer rit-token-value');
  assert.equal(seen[0].headers['x-dsh-resource-id'], 'dshres.lab');
  await assert.rejects(() => governedHttps({
    url: 'https://localhost:14433/healthz',
    servername: '127.0.0.1',
    rejectUnauthorized: true,
    caFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/ca.pem',
    nodeCertFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.pem',
    nodeKeyFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.key',
    headers: { 'x-dsh-resource-id': 'dshres.lab', 'x-eaagp-session-id': 'session.lab', 'x-eaagp-resource-id': 'dshres.lab' },
  }, { ritToken: 'rit-token-value', readFile: readPem }), /sni/);
  await assert.rejects(() => governedHttps({
    url: 'https://localhost:14433/healthz',
    servername: 'localhost',
    rejectUnauthorized: false,
    caFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/ca.pem',
    nodeCertFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.pem',
    nodeKeyFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/node.lab.182.key',
    headers: { 'x-dsh-resource-id': 'dshres.lab', 'x-eaagp-session-id': 'session.lab', 'x-eaagp-resource-id': 'dshres.lab' },
  }, { ritToken: 'rit-token-value', readFile: readPem }), /tls-verify/);
  await assert.rejects(() => governedHttps({
    url: 'https://localhost:14433/healthz',
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile: '/tmp/eaagp-wave2-20261227-lab182-run/certs/ca.pem',
    headers: { 'x-dsh-resource-id': 'dshres.lab', 'x-eaagp-session-id': 'session.lab', 'x-eaagp-resource-id': 'dshres.lab' },
  }, { ritToken: 'rit-token-value', readFile: readPem }), /node-cert-file/);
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
  assert.equal(manifest.ownerDecision.item, 234);
  assert.equal(manifest.ownerDecision.event, 'e3456');
  assert.equal(manifest.ownerDecision.option, 'A');
  assert.equal(manifest.ownerDecision.decidedAt, '2026-12-28T07:48:00+08:00');
  assert.deepEqual(manifest.ownerDecision.cases.map((item) => item.caseId), ['N6-node-cached-old-allow-replay', 'DSH-full-task', 'N6-old-epoch-decision-409']);
  assert.equal(manifest.ownerDecision.cases.some((item) => item.caseId === 'N8-502-b-run-helper'), false);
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
  const runDir = `/tmp/eaagp-wave2-20261227-b2-lab182-${process.pid}`;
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
      nodeId: 'node.lab.182',
      resourceId: 'dshres.lab182.node.lab.182',
      tenantId: 'tenant-a',
    });
    assert.equal(verified.ok, true, verified.reasons.join(','));
    assert.equal(built.materials.resourceId, 'dshres.lab182.node.lab.182');
    assert.equal(built.identity.nodeId, 'node.lab.182');
    assert.equal(built.identity.instanceId, 'dsh.lab182.node.lab.182');
    const configEnv = readFileSync(join(runDir, 'node-agent', 'config.env'), 'utf8');
    const labEnv = readFileSync(join(runDir, 'lab.env'), 'utf8');
    const context = JSON.parse(readFileSync(join(runDir, 'auth', 'context.json'), 'utf8'));
    assert.match(configEnv, /^NODE_ID=node\.lab\.182$/m);
    assert.match(configEnv, /^INSTANCE_ID=dsh\.lab182\.node\.lab\.182$/m);
    assert.match(configEnv, /^RIT_RESOURCE_ID=dshres\.lab182\.node\.lab\.182$/m);
    assert.match(configEnv, /^SESSION_RESOURCE_ID=dshres\.lab182\.node\.lab\.182$/m);
    assert.match(labEnv, /^LAB_SESSION_RESOURCE_ID=dshres\.lab182\.node\.lab\.182$/m);
    assert.match(envText, /^LAB_NODE_ID=node\.lab\.182$/m);
    assert.match(envText, /^LAB_NODE_INSTANCE_ID=dsh\.lab182\.node\.lab\.182$/m);
    assert.match(envText, /^LAB_NODE_RESOURCE_ID=dshres\.lab182\.node\.lab\.182$/m);
    assert.match(envText, /^LAB_NODE_TENANT=tenant-a$/m);
    assert.equal(context.resourceId, 'dshres.lab182.node.lab.182');
    const example = readFileSync(join(root, '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/env.lab182.example'), 'utf8');
    for (const line of ['LAB_NODE_ID=node.lab.182', 'LAB_NODE_INSTANCE_ID=dsh.lab182.node.lab.182', 'LAB_NODE_RESOURCE_ID=dshres.lab182.node.lab.182', 'LAB_NODE_TENANT=tenant-a']) {
      assert.equal(example.includes(line), true, line);
      assert.equal(envText.includes(line), true, line);
    }
    const ids = labNodeIds({
      LAB_NODE_INSTANCE_ID: 'dsh.lab182.node.lab.182',
      LAB_NODE_RESOURCE_ID: 'dshres.lab182.node.lab.182',
    });
    assert.equal(ids.nodeId, 'node.lab.182');
    assert.equal(ids.instanceId, 'dsh.lab182.node.lab.182');
    assert.equal(ids.resourceId, 'dshres.lab182.node.lab.182');
    assertPreregTarget({
      nodeId: ids.nodeId,
      instanceId: ids.instanceId,
      resourceId: ids.resourceId,
      tenantId: 'tenant-a',
      nodeFingerprint: `${'AA:'.repeat(31)}AA`,
      host: '127.0.0.1',
      port: 15432,
      database: 'mfg_governance_lab',
      env: {
        LAB_NODE_ID: 'node.lab.182',
        LAB_NODE_INSTANCE_ID: ids.instanceId,
        LAB_NODE_RESOURCE_ID: ids.resourceId,
      },
    });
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
    assert.equal(assertReadonlyCopySource('/opt/eaagp/.runtime/security/qms-mysql.json').ok, true);
    assert.equal(assertReadonlyCopySource('/opt/eaagp/.runtime/security/erp-oracle.json').ok, true);
    assert.equal(assertReadonlyCopySource('/opt/eaagp/.runtime/security/erp-ssh.json').ok, false);
    assert.match(envText, /LAB_QMS_SAMPLE_PRODUCT_NO=3000042352/);
    assert.match(envText, /LAB_ERP_SAMPLE_WORK_ORDER=AEMF-21120001/);
    assert.match(envText, /LAB_ERP_SAMPLE_MATERIAL_CODE=01-3-001-1157001/);
    assert.match(envText, /LAB_ERP_DB_USER=LCCS/);
    assert.equal(/^MARKET_/m.test(envText), false);
    assert.match(envText, /^LAB_ALLOWED_MARKET_FLAGS=$/m);
    assert.match(envText, /^LAB_EVIDENCE_DIR=/m);
    assert.match(envText, /^LAB_NODE_AGENT_DIR=/m);
    assert.match(envText, /^LAB_RIT_KEY_FINGERPRINT=[0-9a-f]{64}$/m);
    assert.match(envText, new RegExp(`^LAB_DUMP_SHA256=${REQUIRED_DUMP_SHA256}$`, 'm'));
    assert.deepEqual(readdirSync(join(runDir, 'certs')).sort(), [...CERT_FILE_NAMES]);
    assert.deepEqual(readdirSync(join(runDir, 'secrets')).sort(), [...SECRET_FILE_NAMES]);
    if (process.platform !== 'win32') {
      assert.equal(modeOf('secrets'), 0o700);
    }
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
      key: readFileSync(join(runDir, 'certs', 'server.key')),
      cert: readFileSync(join(runDir, 'certs', 'server.pem')),
      ca: readFileSync(join(runDir, 'certs', 'ca.pem')),
      requestCert: true,
      rejectUnauthorized: false,
    }, (req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (req.socket.authorized !== true) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'client_cert_required' }));
          return;
        }
        const peer = req.socket.getPeerCertificate();
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          sni: req.socket.servername ?? null,
          clientAuthorized: req.socket.authorized === true,
          peerCn: peer?.subject?.CN ?? null,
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
        nodeCertFile: join(runDir, 'certs', 'node.lab.182.pem'),
        nodeKeyFile: join(runDir, 'certs', 'node.lab.182.key'),
        runDir,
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
      assert.equal(http.body.clientAuthorized, true);
      assert.equal(http.body.peerCn, 'node.lab.182');
      assert.equal(http.body.resource, 'dshres.lab');
      assert.equal(http.body.session, 'session.lab');
      assert.equal(http.body.hasAuthorization, true);
      assert.equal(http.body.body.includes('rit-token-value'), false);
      assert.equal(http.tls.mtlsClientCert, true);
      assert.ok(http.tls.clientCertFingerprintPrefix);
      const noClientCertStatus = await new Promise((resolveStatus, rejectStatus) => {
        const req = https.request({
          hostname: 'localhost',
          port: 14433,
          path: '/api/v1/market/sessions/session.lab/authorization-decision',
          method: 'POST',
          servername: 'localhost',
          rejectUnauthorized: true,
          ca: readFileSync(join(runDir, 'certs', 'ca.pem')),
        }, (res) => {
          res.resume();
          res.on('end', () => resolveStatus(res.statusCode));
        });
        req.on('error', rejectStatus);
        req.end('{}');
      });
      assert.equal(noClientCertStatus, 401);
      await assert.rejects(() => createD1CliAdapters({
        dbPassword: 'lab-only-password',
        auth: { ritToken: 'rit-token-value' },
        readFile: (file) => readFileSync(file),
      }).http({
        method: 'GET',
        url: 'https://localhost:14433/healthz',
        servername: 'localhost',
        rejectUnauthorized: true,
        caFile: join(runDir, 'certs', 'node.lab.182.pem'),
        nodeCertFile: join(runDir, 'certs', 'node.lab.182.pem'),
        nodeKeyFile: join(runDir, 'certs', 'node.lab.182.key'),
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
  let n502Posts = 0;
  const full = await runD1Cases(gateInput({
    currentEpoch: 3,
    template: 'SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\nRIT_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__\n',
    values: { LAB_SESSION_RESOURCE_ID: 'dshres.lab' },
  }), {
    async query(spec) {
      if (spec.name === 'decision-before') return { rows: [] };
      if (spec.name === 'decision-after') {
        const deny = spec.sql.includes("decision = 'DENY'");
        const sessionId = /environment->>'sessionId' = '([^']+)'/.exec(spec.sql)?.[1] ?? 'wave2-b3-d1-n8-session';
        const taskRunId = /environment->>'taskRunId' = '([^']+)'/.exec(spec.sql)?.[1] ?? 'wave2-b3-d1-n8-task';
        const grantId = /environment->>'grantId' = '([^']+)'/.exec(spec.sql)?.[1] ?? 'wave2-b3-d1-n8-grant';
        return {
          rows: [{
            id: deny ? 'deny.real' : 'permit.old',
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
      if (spec.name === 'n502-catalog-fault') {
        return { rows: [{ table_name: 'task_run', owner: 'mfg', columns: '20', constraints: 'task_run_pkey,wave2_n8502_block_termination', indexes: 'task_run_pkey', acl: 'SELECT:eaagp_app' }] };
      }
      if (spec.name === 'n502-catalog-before' || spec.name === 'n502-catalog-after') {
        return { rows: [{ table_name: 'task_run', owner: 'mfg', columns: '20', constraints: 'task_run_pkey', indexes: 'task_run_pkey', acl: 'SELECT:eaagp_app' }] };
      }
      if (spec.name === 'n502-neighbors-before' || spec.name === 'n502-neighbors-after') return { rows: [{ rel: 'task_run', n: '6', digest: 'stable' }] };
      if (spec.name === 'n502c-session' || spec.name === 'n502-session' || spec.name === 'n502-session-retry') return { rows: [{ status: 'TERMINATED' }] };
      if (spec.name === 'n502c-lease' || spec.name === 'n502-lease' || spec.name === 'n502-lease-retry') return { rows: [{ status: 'REVOKED' }] };
      if (spec.name === 'n502c-task' || spec.name === 'n502-task-retry') return { rows: [{ status: 'TERMINATION_REQUESTED' }] };
      if (spec.name === 'n502-audit-before' || spec.name === 'n502-outbox-before') return { rows: [{ n: '0', event: '', event_type: '' }] };
      if (spec.name === 'n502-audit-after' || spec.name === 'n502-audit-retry') return { rows: [{ n: '1', event: 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED' }] };
      if (spec.name === 'n502-outbox-after' || spec.name === 'n502-outbox-retry') return { rows: [{ n: '1', event_type: 'market.session.terminated.v1' }] };
      if (spec.name === 'n502-grant') return { rows: [{ status: 'REVOKED' }] };
      if (spec.name === 'n502-decision') return { rows: [{ id: 'deny.real' }] };
      if (spec.name === 'n502-task-before' || spec.name === 'n502-task-after') return { rows: [{ status: 'RUNNING' }] };
      if (spec.name === 'n8-snapshot-before' || spec.name === 'n8-snapshot-after') {
        const table = spec.sql.includes("relname = 'authorization_decisions'") ? 'authorization_decisions' : 'market_grant';
        return { rows: [{ table_name: table, owner: 'mfg', columns: '8', rowcount: '1' }] };
      }
      if (spec.name === 'n9-auth' || spec.name === 'permit-before' || spec.name === 'permit-after') return { rows: [{ id: 'permit.old', decision: 'PERMIT' }] };
      if ((spec.name === 'n9-save' || spec.name === 'n9-restore-verify') && spec.columns?.includes('lease_generation')) return { rows: [{ lease_generation: 4 }] };
      if (spec.name === 'n9-save' || spec.name === 'n9-restore-verify') return { rows: [{ expires_at: '2026-12-27T13:48:55Z' }] };
      if (spec.name === 'n9-binding-before' || spec.name === 'n9-binding-after') return { rows: [{ status: 'ACTIVE', lease_generation: '4' }] };
      if (spec.name === 'n9-audit-before' || spec.name === 'n9-audit-after') return { rows: [{ n: '0' }] };
      return { rows: [{ status: 'RUNNING', grantee: 'eaagp_app', privilege_type: 'SELECT' }] };
    },
    async http(request) {
      const url = request.url;
      if (request.body?.method === 'tools/call') {
        return { status: 200, body: { jsonrpc: '2.0' }, requestUrl: url, responseSource: 'governance' };
      }
      if (url.includes('d1-n502c')) {
        return { status: 200, body: { ok: true, session: { afterStatus: 'TERMINATED', changed: true }, leases: [{ afterStatus: 'REVOKED', changed: true }], runSubmission: { ok: true, transport: 'in_process_helper', submitted: [{ toStatus: 'TERMINATION_REQUESTED' }], failed: [] } }, requestUrl: url, responseSource: 'governance' };
      }
      if (url.includes('d1-n502')) {
        n502Posts += 1;
        if (n502Posts === 1) {
          return {
            status: 502,
            body: {
              code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
              details: {
                decisionId: 'deny.real',
                sessionId: 'wave2-b3-d1-n502-session',
                retryable: true,
                sessionTerminated: true,
                leaseRevoked: true,
                runSubmission: { transport: 'in_process_helper', submitted: [], failed: [{ code: '23514', message: 'new row violates check constraint "wave2_n8502_block_termination"' }] },
              },
            },
            requestUrl: url,
            responseSource: 'governance',
          };
        }
        return { status: 200, body: { ok: true, session: { afterStatus: 'TERMINATED', changed: false }, leases: [{ afterStatus: 'REVOKED', changed: false }], runSubmission: { ok: true, transport: 'in_process_helper', submitted: [{ toStatus: 'TERMINATION_REQUESTED', changed: true }], failed: [] } }, requestUrl: url, responseSource: 'governance' };
      }
      if (url.includes('/complete')) {
        const code = Number.isInteger(request.body?.leaseGeneration) ? 'LEASE_GENERATION_STALE' : 'LEASE_EXPIRED';
        return { status: 409, body: { code }, requestUrl: url, responseSource: 'governance' };
      }
      if (url.includes('/task-runs/')) {
        return { status: 503, body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } }, requestUrl: url, responseSource: 'governance' };
      }
      sessionCalls += 1;
      const body = sessionCalls === 1
        ? { error: { code: 'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } } }
        : { error: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'DECISION_STORE_UNAVAILABLE' } } };
      return { status: 503, body, requestUrl: url, responseSource: 'governance' };
    },
  });
  assert.equal(full.ok, true, JSON.stringify(full.cases.map((item) => ({ id: item.caseId, ok: item.ok, verdict: item.verdict, reasons: item.reasons }))));
  assert.equal(full.exitCode, 0);
  assert.equal(full.code, 'WAVE2_D1_EXECUTED');
  assert.equal(full.runStatus, 'EXECUTED_LAB_ONLY');
  assert.equal(full.d1Complete, false);
  assert.equal(full.passedCount, 6);
  assert.equal(full.ownerAcceptedNotRunCount, 3);
  assert.deepEqual(OWNER_ACCEPTED_NOT_RUN_CASES, ['N6-node-cached-old-allow-replay', 'DSH-full-task', 'N6-old-epoch-decision-409']);
  assert.equal(OWNER_NOT_RUN_DECISION.item, 234);
  assert.equal(OWNER_NOT_RUN_DECISION.event, 'e3456');
  const epochCase = full.cases.find((row) => row.caseId === 'N6-old-epoch-decision-409');
  assert.equal(epochCase.verdict, 'NOT RUN');
  assert.equal(epochCase.ok, false);
  assert.equal(epochCase.injected, false);
  assert.equal(epochCase.execution, 'NOT_RUN');
  assert.equal(epochCase.blockedByFrozenProduct, true);
  assert.equal(epochCase.legallyReproducible, false);
  assert.equal(epochCase.ownerAccepted, true);
  assert.equal(epochCase.ownerAcceptedNotRun, true);
  assert.equal(epochCase.passForbidden, true);
  assert.equal(epochCase.ownerDecisionItem, 234);
  assert.equal(epochCase.ownerDecisionEvent, 'e3456');
  assert.equal(epochCase.ownerDecisionAt, '2026-12-28T07:48:00+08:00');
  assert.ok(epochCase.reasons.includes('epoch-stale-not-legally-reproducible'));
  assert.equal(epochCase.evidence.routePostsDecisionIdOnly, 'governance/src/fleet-v1.ts:1419-1440');
  assert.equal(epochCase.evidence.epochCheckOnlyForInFlightTargets, 'governance/src/task-run-revocation.ts:360-395');
  assert.equal(epochCase.evidence.qmsStopHookConsumesMatchingEpoch, 'governance/src/integrations/qms-mcp-server.ts:479-492');
  assert.equal(epochCase.evidence.secondRevokeDoesNotBumpEpoch, 'governance/src/market/grant.ts:1329-1331');
  const acceptedIds = ['N6-node-cached-old-allow-replay', 'DSH-full-task', 'N6-old-epoch-decision-409'];
  for (const id of acceptedIds) {
    const item = full.cases.find((row) => row.caseId === id);
    assert.equal(item.verdict, 'NOT RUN');
    assert.notEqual(item.verdict, 'PASS');
    assert.equal(item.ok, false);
    assert.equal(item.ownerAccepted, true);
    assert.equal(item.ownerAcceptedNotRun, true);
    assert.equal(item.passForbidden, true);
    assert.equal(judgeOwnerNotRunCase(item).ok, true, id);
  }
  assert.equal(full.cases.find((row) => row.caseId === 'N6-node-cached-old-allow-replay').nodeAgentCache, false);
  const n502Case = full.cases.find((row) => row.caseId === 'N8-502-b-run-helper');
  assert.equal(n502Case.ok, true, JSON.stringify(n502Case));
  assert.equal(n502Case.responseSource, 'governance');
  assert.equal(n502Case.ownerAccepted, undefined);
  assert.equal(full.cases.find((row) => row.caseId === 'DSH-full-task').taskCompleted, false);
  for (const id of ['N8-503-run-grant-store', 'N8-503-b-grant-store', 'N8-503-b-decision-store', 'N8-502-b-run-helper', 'N9-lease-expiry-while-authorized', 'N9-lease-stale-generation-while-authorized']) {
    const item = full.cases.find((row) => row.caseId === id);
    assert.equal(item.ok, true, JSON.stringify(item));
    assert.equal(item.verdict, 'PASS', id);
  }
  const proof = buildExecutedProof('09-step6-dsh.json', { ok: full.ok, d1Complete: false, cases: full.cases });
  assert.equal(acceptChildResult({ stdout: proof, status: 0, expectedEvidence: '09-step6-dsh.json' }).ok, true);
  const flipped = full.cases.map((item) => (item.caseId === 'N6-node-cached-old-allow-replay' ? { ...item, ok: true, verdict: 'PASS' } : item));
  assert.equal(summarizeD1Cases(flipped).ok, false);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: flipped }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('whitelist-pass'), true);
  const flippedEpoch = full.cases.map((item) => (item.caseId === 'N6-old-epoch-decision-409' ? { ...item, ok: true, verdict: 'PASS' } : item));
  assert.equal(summarizeD1Cases(flippedEpoch).ok, false);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: flippedEpoch }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('whitelist-pass'), true);
  const epochOkNotRun = full.cases.map((item) => (item.caseId === 'N6-old-epoch-decision-409' ? { ...item, ok: true } : item));
  assert.equal(summarizeD1Cases(epochOkNotRun).ok, false);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: epochOkNotRun }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('whitelist-ok'), true);
  const epochNoDisclosure = full.cases.map((item) => (item.caseId === 'N6-old-epoch-decision-409' ? { ...item, blockedByFrozenProduct: false } : item));
  assert.equal(summarizeD1Cases(epochNoDisclosure).ok, false);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: epochNoDisclosure }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('n6-epoch-disclosure'), true);
  const n502NotRun = full.cases.map((item) => (item.caseId === 'N8-502-b-run-helper' ? { caseId: 'N8-502-b-run-helper', verdict: 'NOT RUN', ok: false, ownerAccepted: true, ownerAcceptedNotRun: true, passForbidden: true } : item));
  assert.equal(summarizeD1Cases(n502NotRun).ok, false);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: n502NotRun }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('accept-outside-whitelist'), true);
  const undisclosed = full.cases.map((item) => (item.caseId === 'N6-node-cached-old-allow-replay' ? { ...item, nodeAgentCache: true } : item));
  assert.equal(summarizeD1Cases(undisclosed).code, 'WAVE2_D1_FAIL');
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: undisclosed }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('n6-disclosure'), true);
  const extra = [...full.cases, { caseId: 'N9-extra-not-run', verdict: 'NOT RUN', ok: false }];
  assert.equal(summarizeD1Cases(extra).ok, false);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: extra }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('unexpected-not-run'), true);
  const failedEpoch = full.cases.map((item) => (item.caseId === 'N6-old-epoch-decision-409' ? { ...item, ok: false, verdict: 'FAIL' } : item));
  assert.equal(summarizeD1Cases(failedEpoch).exitCode, 1);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: failedEpoch }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('whitelist-verdict'), true);
  const failedReal = full.cases.map((item) => (item.caseId === 'N8-503-run-grant-store' ? { ...item, ok: false, verdict: 'FAIL' } : item));
  assert.equal(summarizeD1Cases(failedReal).exitCode, 1);
  assert.equal(acceptChildResult({ stdout: buildExecutedProof('09-step6-dsh.json', { ok: true, cases: failedReal }), status: 0, expectedEvidence: '09-step6-dsh.json' }).reasons.includes('case-verdict'), true);
  assert.equal(summarizeD1Cases([{ caseId: 'D3_TOOL_GRANT', verdict: 'PASS', exclusion: true, ok: true }]).ok, false);
  assert.equal(summarizeD1Cases([{ caseId: 'D2_REAL_ENGINES', verdict: 'PASS', exclusion: true, ok: true }]).ok, false);
  const d2 = buildExecutedProof('08-step5-matrix.json', { ok: true, results: [{ id: 'D2_REAL_ENGINES', verdict: 'PASS', exclusion: true }] });
  assert.equal(acceptChildResult({ stdout: d2, status: 0, expectedEvidence: '08-step5-matrix.json' }).reasons.includes('exclusion-pass'), true);
});

test('RIT refresh keeps the key and rejects stale tokens', () => {
  const runDir = `/tmp/eaagp-wave2-20261227-rit-lab182-${process.pid}`;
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
  const authorizedSource = applyReadonlySecretHandoff(placeholder, { qmsText: JSON.stringify(qms), erpText: JSON.stringify(erp), sourcePath: '/opt/eaagp/.runtime/security/erp-oracle.json' });
  assert.equal(authorizedSource.ok, true, (authorizedSource.reasons || []).join(','));
  assert.equal(authorizedSource.envText.includes(qms.password), false);
  assert.equal(authorizedSource.envText.includes(erp.password), false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { qmsText: JSON.stringify(qms), erpText: JSON.stringify(erp), sourcePath: '/opt/eaagp/.runtime/security/erp-ssh.json' }).ok, false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { qmsText: JSON.stringify(qms), erpText: JSON.stringify({ ...erp, user: 'root' }) }).ok, false);
});

test('actual 05e readonly secret shape accepts the authorized connect string', () => {
  const placeholder = 'LAB_ERP_DB_CONNECT_STRING=lab-oracle.invalid:1521/LAB\nLAB_ERP_DB_USER=LCCS\n';
  const qms = { host: 'qms.lab.example', port: 3306, database: 'lab_qms', user: 'qms_ro', password: 'fixture-qms-password', readOnly: true };
  const erp = { user: 'LCCS', password: 'fixture-secret' };
  const shape = assessReadonlySecretFile('erp-oracle.json', JSON.stringify(erp));
  assert.equal(shape.ok, true, shape.reasons.join(','));
  assert.equal(shape.shape.user, 'LCCS');
  assert.equal(JSON.stringify(shape).includes('fixture-secret'), false);
  assert.equal(Object.hasOwn(shape.shape, 'connectString'), false);
  const files = {
    qmsText: JSON.stringify(qms),
    erpText: JSON.stringify(erp),
    erpConnectString: '192.168.1.246:1521/topprod',
    sourcePath: '/var/lab/readonly/erp-oracle.json',
  };
  const handed = applyReadonlySecretHandoff(placeholder, files);
  assert.equal(handed.ok, true, (handed.reasons || []).join(','));
  assert.match(handed.envText, /^LAB_ERP_DB_CONNECT_STRING=192\.168\.1\.246:1521\/topprod$/m);
  assert.match(handed.envText, /^LAB_ERP_DB_USER=LCCS$/m);
  assert.equal(handed.envText.includes('.invalid'), false);
  assert.equal(handed.passwordPrinted, false);
  assert.equal(handed.acceptance.passwordPrinted, false);
  assert.equal(handed.envText.includes('fixture-secret'), false);
  assert.equal(JSON.stringify(handed).includes('fixture-secret'), false);
  assert.equal(JSON.stringify(handed).includes(qms.password), false);
  const checked = validatePrewindowReadonlyEnv(handed.envText, { qmsText: files.qmsText, erpText: files.erpText });
  assert.equal(checked.ok, true, checked.reasons.join(','));
  assert.equal(checked.passwordPrinted, false);
  assert.equal(JSON.stringify(checked).includes('fixture-secret'), false);
  const viaAlias = applyReadonlySecretHandoff(placeholder, { qmsText: files.qmsText, erpText: files.erpText, connectString: '192.168.1.246:1521/topprod' });
  assert.equal(viaAlias.ok, true, (viaAlias.reasons || []).join(','));
  assert.equal(viaAlias.envText.includes('fixture-secret'), false);
  const kept = applyReadonlySecretHandoff('LAB_ERP_DB_CONNECT_STRING=192.168.1.246:1521/topprod\nLAB_ERP_DB_USER=LCCS\n', { qmsText: files.qmsText, erpText: files.erpText });
  assert.equal(kept.ok, true, (kept.reasons || []).join(','));
  assert.match(kept.envText, /^LAB_ERP_DB_CONNECT_STRING=192\.168\.1\.246:1521\/topprod$/m);
  const missing = applyReadonlySecretHandoff(placeholder, { qmsText: files.qmsText, erpText: files.erpText });
  assert.equal(missing.ok, false);
  assert.equal(missing.envText, null);
  assert.equal(missing.reasons.includes('erp:connect'), true);
  assert.equal(JSON.stringify(missing).includes('fixture-secret'), false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { ...files, erpConnectString: 'lab-oracle.invalid:1521/LAB' }).ok, false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { ...files, erpConnectString: '__CONNECT__' }).ok, false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { ...files, erpConnectString: 'LCCS/fixture-secret@192.168.1.246:1521/topprod' }).ok, false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { qmsText: files.qmsText, erpText: JSON.stringify({ user: 'ROOT', password: 'fixture-secret' }), erpConnectString: '192.168.1.246:1521/topprod' }).ok, false);
  const authorizedErpSource = applyReadonlySecretHandoff(placeholder, { ...files, sourcePath: '/opt/eaagp/.runtime/security/erp-oracle.json' });
  assert.equal(authorizedErpSource.ok, true, (authorizedErpSource.reasons || []).join(','));
  assert.equal(JSON.stringify(authorizedErpSource).includes('fixture-secret'), false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { ...files, sourcePath: '/opt/eaagp/.runtime/security/ragflow.json' }).ok, false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { ...files, sourcePath: '/tmp/lab/.env.prod' }).ok, false);
  assert.equal(applyReadonlySecretHandoff(placeholder, { ...files, sourcePath: '/var/lab/readonly/erp-ssh.json' }).ok, false);
  const privateKey = applyReadonlySecretHandoff(placeholder, { qmsText: files.qmsText, erpText: '-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----\n', erpConnectString: '192.168.1.246:1521/topprod' });
  assert.equal(privateKey.ok, false);
  assert.equal(privateKey.reasons.includes('erp:private-key'), true);
  const inSecret = applyReadonlySecretHandoff(placeholder, { qmsText: files.qmsText, erpText: JSON.stringify({ ...erp, note: '192.168.1.246' }), erpConnectString: '192.168.1.246:1521/topprod' });
  assert.equal(inSecret.ok, false);
  assert.equal(inSecret.reasons.some((item) => item.includes('production-host:192.168.1.246')), true);
  assert.equal(JSON.stringify(inSecret).includes('fixture-secret'), false);
  const otherHost = applyReadonlySecretHandoff(placeholder, { ...files, erpConnectString: '10.0.6.179:1521/topprod' });
  assert.equal(otherHost.ok, false);
  assert.equal(otherHost.reasons.includes('production-host:10.0.6.179'), true);
  const otherValue = applyReadonlySecretHandoff(placeholder, { ...files, erpConnectString: '192.168.1.246:1521/other' });
  assert.equal(otherValue.ok, false);
  assert.equal(otherValue.reasons.includes('production-host:192.168.1.246'), true);
  const commented = applyReadonlySecretHandoff('LAB_ERP_DB_CONNECT_STRING=lab-oracle.invalid:1521/LAB\nLAB_ERP_DB_USER=LCCS\nNOTE=10.0.6.179\n', files);
  assert.equal(commented.ok, false);
  assert.equal(commented.reasons.includes('production-host:10.0.6.179'), true);
  const noted = applyReadonlySecretHandoff('LAB_ERP_DB_CONNECT_STRING=lab-oracle.invalid:1521/LAB\nLAB_ERP_DB_USER=LCCS\nNOTE=192.168.1.246\n', files);
  assert.equal(noted.ok, false);
  assert.equal(noted.reasons.some((item) => item.includes('production-host:192.168.1.246')), true);
});

function hostPlanEnv(root, connect, extra = '') {
  const dir = String(root).replace(/\\/g, '/');
  const ritFp = 'a'.repeat(64);
  return [
    'COMPOSE_PROJECT_NAME=eaagp-lab182',
    `LAB_CERTS_DIR=${dir}/certs`,
    `LAB_SECRETS_DIR=${dir}/secrets`,
    `LAB_EVIDENCE_DIR=${dir}/evidence`,
    `LAB_NODE_AGENT_DIR=${dir}/node-agent`,
    `LAB_DUMP_PATH=${dir}/current-20261225.dump`,
    `LAB_DUMP_SHA256=${REQUIRED_DUMP_SHA256}`,
    `LAB_PGDATA=${dir}/pgdata`,
    'LAB_PG_PASSWORD=fixture-pg',
    'LAB_PG_DB_NAME=mfg_governance_lab',
    'LAB_JWT_SECRET=fixture-jwt',
    `LAB_RIT_KEY_KID=rit_${ritFp.slice(0, 16)}`,
    `LAB_RIT_KEY_FINGERPRINT=${ritFp}`,
    `LAB_ERP_DB_CONNECT_STRING=${connect}`,
    'LAB_ERP_DB_USER=LCCS',
    `LAB_ORACLE_INSTANTCLIENT_DIR=${dir}/instantclient`,
    'LAB_CADDY_HOST=localhost',
    'LAB_CADDY_PORT=14433',
    `LAB_NODE_CERT_FILE=${dir}/certs/node.lab.182.pem`,
    `LAB_NODE_KEY_FILE=${dir}/certs/node.lab.182.key`,
    `LAB_CA_FILE=${dir}/certs/ca.pem`,
    `LAB_SERVER_CERT_FILE=${dir}/certs/server.pem`,
    `LAB_SERVER_KEY_FILE=${dir}/certs/server.key`,
    'QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json',
    'ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json',
    'RUNTIME_IDENTITY_PRIVATE_KEY_FILE=/run/secrets/rit-private.pem',
    'LAB_QMS_SAMPLE_PRODUCT_NO=3000042352',
    'LAB_ERP_SAMPLE_WORK_ORDER=AEMF-21120001',
    'LAB_ERP_SAMPLE_MATERIAL_CODE=01-3-001-1157001',
    'LAB_ALLOWED_MARKET_FLAGS=',
    extra,
  ].filter(Boolean).join('\n');
}

test('actual QMS readonly endpoint accepts only the exact secret shape and two copy sources', () => {
  const qmsPassword = 'fixture-qms-secret';
  const erpPassword = 'fixture-erp-secret';
  const qms = { host: '10.0.6.179', port: 3306, database: 'lcmysql', user: 'eaagp_ro', password: qmsPassword };
  const erp = { user: 'LCCS', password: erpPassword };
  const qmsText = JSON.stringify(qms);
  const erpText = JSON.stringify(erp);
  const shape = assessReadonlySecretFile('qms-mysql.json', qmsText);
  assert.equal(shape.ok, true, shape.reasons.join(','));
  assert.equal(shape.shape.passwordPresent, true);
  assert.equal(shape.shape.hostPresent, true);
  assert.equal(shape.shape.port, 3306);
  assert.equal(shape.shape.databasePresent, true);
  assert.equal(shape.shape.userPresent, true);
  assert.equal(JSON.stringify(shape).includes(qmsPassword), false);
  assert.equal(Object.hasOwn(shape.shape, 'password'), false);
  const placeholder = 'LAB_ERP_DB_CONNECT_STRING=lab-oracle.invalid:1521/LAB\nLAB_ERP_DB_USER=LCCS\n';
  const files = {
    qmsText,
    erpText,
    sourcePath: '/opt/eaagp/.runtime/security/erp-oracle.json',
    erpConnectString: '192.168.1.246:1521/topprod',
  };
  const handed = applyReadonlySecretHandoff(placeholder, files);
  assert.equal(handed.ok, true, (handed.reasons || []).join(','));
  assert.match(handed.envText, /^LAB_ERP_DB_CONNECT_STRING=192\.168\.1\.246:1521\/topprod$/m);
  assert.match(handed.envText, /^LAB_ERP_DB_USER=LCCS$/m);
  assert.equal(handed.envText.includes('.invalid'), false);
  assert.equal(handed.envText.includes('10.0.6.179'), false);
  assert.equal(handed.envText.includes('erp-ssh.json'), false);
  assert.equal(handed.passwordPrinted, false);
  assert.equal(JSON.stringify(handed).includes(qmsPassword), false);
  assert.equal(JSON.stringify(handed).includes(erpPassword), false);
  const checked = validatePrewindowReadonlyEnv(handed.envText, {
    qmsText,
    erpText,
    sourcePath: '/opt/eaagp/.runtime/security/qms-mysql.json',
  });
  assert.equal(checked.ok, true, checked.reasons.join(','));
  assert.equal(checked.passwordPrinted, false);
  assert.equal(JSON.stringify(checked).includes(qmsPassword), false);
  assert.equal(JSON.stringify(checked).includes(erpPassword), false);
  const wrongUser = assessReadonlySecretFile('qms-mysql.json', JSON.stringify({ ...qms, user: 'qms_ro' }));
  assert.equal(wrongUser.ok, false);
  assert.equal(wrongUser.reasons.includes('qms-user'), true);
  assert.equal(wrongUser.reasons.includes('production-host:10.0.6.179'), true);
  assert.equal(JSON.stringify(wrongUser).includes(qmsPassword), false);
  const invalidHost = assessReadonlySecretFile('qms-mysql.json', JSON.stringify({ ...qms, host: 'qms.lab.invalid' }));
  assert.equal(invalidHost.ok, false);
  assert.equal(invalidHost.reasons.includes('qms-host'), true);
  assert.equal(invalidHost.reasons.includes('invalid-placeholder'), true);
  const wrongPort = assessReadonlySecretFile('qms-mysql.json', JSON.stringify({ ...qms, port: 3307 }));
  assert.equal(wrongPort.ok, false);
  assert.equal(wrongPort.reasons.includes('qms-port'), true);
  const wrongDb = assessReadonlySecretFile('qms-mysql.json', JSON.stringify({ ...qms, database: 'otherdb' }));
  assert.equal(wrongDb.ok, false);
  assert.equal(wrongDb.reasons.includes('qms-database'), true);
  const otherHost = assessReadonlySecretFile('qms-mysql.json', JSON.stringify({ ...qms, host: '10.0.6.180' }));
  assert.equal(otherHost.ok, false);
  assert.equal(otherHost.reasons.includes('qms-host'), true);
  const noted = assessReadonlySecretFile('qms-mysql.json', JSON.stringify({ ...qms, note: '10.0.6.179' }));
  assert.equal(noted.ok, false);
  assert.equal(noted.reasons.includes('production-host:10.0.6.179'), true);
  const inErp = assessReadonlySecretFile('erp-oracle.json', JSON.stringify({ ...erp, note: '10.0.6.179' }));
  assert.equal(inErp.ok, false);
  assert.equal(inErp.reasons.includes('production-host:10.0.6.179'), true);
  assert.equal(JSON.stringify(inErp).includes(erpPassword), false);
  const envNote = applyReadonlySecretHandoff('LAB_ERP_DB_CONNECT_STRING=lab-oracle.invalid:1521/LAB\nLAB_ERP_DB_USER=LCCS\nNOTE=10.0.6.179\n', files);
  assert.equal(envNote.ok, false);
  assert.equal(envNote.reasons.includes('production-host:10.0.6.179'), true);
  assert.equal(JSON.stringify(envNote).includes(qmsPassword), false);
  const misplacedErpHost = applyReadonlySecretHandoff(placeholder, { ...files, erpConnectString: '192.168.1.246:1521/other' });
  assert.equal(misplacedErpHost.ok, false);
  assert.equal(misplacedErpHost.reasons.includes('production-host:192.168.1.246'), true);
  assert.equal(assessReadonlySecretFile('erp-ssh.json', qmsText).reasons.includes('erp-ssh'), true);
  assert.equal(assessReadonlySecretFile('qms-mysql.json', '{').reasons.includes('json'), true);
  assert.equal(assessReadonlySecretFile('qms-mysql.json', JSON.stringify({ ...qms, password: '' })).reasons.includes('missing:password'), true);
  assert.equal(assessReadonlySecretFile('qms-mysql.json', '{"host":"10.0.6.179","port":3306,"database":"lcmysql","user":"eaagp_ro","password":"__SECRET__"}').reasons.includes('placeholder'), true);
  for (const sourcePath of [
    '/opt/eaagp/.runtime/security/qms-mysql.json',
    '/opt/eaagp/.runtime/security/erp-oracle.json',
  ]) {
    assert.equal(assertReadonlyCopySource(sourcePath).ok, true, sourcePath);
  }
  assert.equal(assertReadonlyCopySource('/var/lab/readonly/erp-oracle.json').ok, true);
  for (const sourcePath of [
    '/opt/eaagp/.runtime/security/erp-ssh.json',
    '/opt/eaagp/.runtime/security/ragflow.json',
    '/opt/eaagp/.runtime/security/rit-private.pem',
    '/opt/eaagp/.runtime/security/release-signing-private.pem',
    '/opt/eaagp/.runtime/security/other.json',
    '/opt/eaagp/qms-mysql.json',
    '/tmp/lab/.env.prod',
    '/var/lab/node.win.1/qms-mysql.json',
  ]) {
    const refused = assertReadonlyCopySource(sourcePath);
    assert.equal(refused.ok, false, sourcePath);
    assert.equal(applyReadonlySecretHandoff(placeholder, { ...files, sourcePath }).ok, false, sourcePath);
  }
  const privateKey = assessReadonlySecretFile('qms-mysql.json', '-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----\n');
  assert.equal(privateKey.ok, false);
  assert.equal(privateKey.reasons.includes('private-key'), true);
});

test('host plan env accepts only the exact readonly ERP connect string', () => {
  const root = '/tmp/eaagp-wave2-20261228-hostplan-lab182';
  const accepted = validateLab182EnvText(hostPlanEnv(root, '192.168.1.246:1521/topprod'), root);
  assert.equal(accepted.ok, true, accepted.reasons.join(','));
  const offlinePlaceholder = validateLab182EnvText(hostPlanEnv(root, 'lab-oracle.invalid:1521/LAB'), root);
  assert.equal(offlinePlaceholder.ok, true, offlinePlaceholder.reasons.join(','));
  const nonLab182 = validateLab182EnvText(hostPlanEnv('/tmp/eaagp-wave2-20261227-b2', 'lab-oracle.invalid:1521/LAB'), '/tmp/eaagp-wave2-20261227-b2');
  assert.equal(nonLab182.ok, false);
  assert.equal(nonLab182.reasons.includes('run-dir-lab182'), true);
  const unallowlistedMarket = validateLab182EnvText(hostPlanEnv(root, '192.168.1.246:1521/topprod', 'MARKET_LISTING_ENABLED=false'), root);
  assert.equal(unallowlistedMarket.ok, false);
  assert.equal(unallowlistedMarket.reasons.includes('market-unallowlisted:MARKET_LISTING_ENABLED'), true);
  const enabledMarket = validateLab182EnvText(hostPlanEnv(root, '192.168.1.246:1521/topprod', 'MARKET_LISTING_ENABLED=true\nLAB_ALLOWED_MARKET_FLAGS=MARKET_LISTING_ENABLED'), root);
  assert.equal(enabledMarket.ok, false);
  assert.equal(enabledMarket.reasons.includes('market-enabled:MARKET_LISTING_ENABLED'), true);
  const otherInvalid = validateLab182EnvText(hostPlanEnv(root, 'other.invalid:1521/LAB'), root);
  assert.equal(otherInvalid.ok, false);
  assert.equal(otherInvalid.reasons.includes('invalid-placeholder'), true);
  const otherValue = validateLab182EnvText(hostPlanEnv(root, '192.168.1.246:1521/other'), root);
  assert.equal(otherValue.ok, false);
  assert.equal(otherValue.reasons.includes('production-host:192.168.1.246'), true);
  const otherField = validateLab182EnvText(hostPlanEnv(root, '192.168.1.246:1521/topprod', 'NOTE=192.168.1.246'), root);
  assert.equal(otherField.ok, false);
  assert.equal(otherField.reasons.includes('production-host:192.168.1.246'), true);
  const otherHost = validateLab182EnvText(hostPlanEnv(root, '192.168.1.246:1521/topprod', 'NOTE=10.0.6.179'), root);
  assert.equal(otherHost.ok, false);
  assert.equal(otherHost.reasons.includes('production-host:10.0.6.179'), true);
  const placeholder = validateLab182EnvText(hostPlanEnv(root, '__CONNECT__'), root);
  assert.equal(placeholder.ok, false);
  assert.equal(placeholder.reasons.includes('placeholder'), true);
});

test('E-00, item 228, window plan, and README match Owner item 234 e3456 final scope', () => {
  const e00 = validateE00Document(root);
  assert.equal(e00.ok, true, e00.reasons.join(','));
  const item228 = validateItem228OwnerAlignment(root);
  assert.equal(item228.ok, true, item228.reasons.join(','));
  const docs = validateDocsOwnerAlignment(root);
  assert.equal(docs.ok, true, docs.reasons.join(','));
  const text = readFileSync(join(root, 'docs/ops/item227-wave2-e00-draft-20261227.md'), 'utf8');
  assert.equal(text.includes('本文件不授权 B-2'), false);
  assert.equal(text.includes('仍待 Owner item 234'), false);
  assert.equal(text.includes('也不把 N6-old-epoch 放进白名单'), false);
  assert.equal(text.includes('构建本身仍是 B-2，imageBuild 保持 NOT RUN'), false);
  assert.equal(text.includes('镜像构建保持 NOT RUN'), false);
  assert.match(text, /item 234/);
  assert.match(text, /e3456/);
  assert.match(text, /e3362/);
  assert.match(text, /不再作为 B-2 冻结前置/);
  assert.match(text, /波次3生产未授权/);
});

test('material generator refuses a path outside the run directory', () => {
  const outside = mkdtempSync(join(tmpdir(), 'wave2-outside-'));
  const refused = generateLabMaterials(outside);
  assert.equal(refused.ok, false);
  rmSync(outside, { recursive: true, force: true });
});

function writeSyntheticRunTree(dir, overrides = {}) {
  mkdirSync(join(dir, 'node-agent'), { recursive: true });
  mkdirSync(join(dir, 'auth'), { recursive: true });
  mkdirSync(join(dir, 'keys'), { recursive: true });
  mkdirSync(join(dir, 'certs'), { recursive: true });
  const pemWithEyJ = (label, salt = 'AAAA') => [
    `-----BEGIN ${label}-----`,
    `MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA${salt}eyJBase64Body1234`,
    '567890+/eyJMoreValidBase64DataWithoutDots9876543210+/==',
    `-----END ${label}-----`,
    '',
  ].join('\n');
  const files = {
    'node-agent/config.env': 'DEPLOYMENT_ENV=lab\nCONTROL_PLANE=https://localhost:14433\nNODE_ID=node.lab.182\n',
    'node-agent/node-agent.mjs': '// runtime script\nexport const ok = true;\n',
    'auth/context.json': `${JSON.stringify({ sessionId: 'session.lab', taskId: 'task.lab', resourceId: 'dshres.lab182.node.lab.182', principal: 'service.wave2-lab', ritTokenFile: '/tmp/eaagp-wave2-20261228-scan/auth/rit.token' }, null, 2)}\n`,
    'certs/server.pem': pemWithEyJ('CERTIFICATE', 'SRV'),
    'certs/ca.pem': pemWithEyJ('CERTIFICATE', 'CA0'),
    'keys/rit-public.pem': pemWithEyJ('PUBLIC KEY', 'RIT'),
    'keys/session-trusted-public-keys.json': `${JSON.stringify({ items: [{ kid: 'session-k1', publicKey: pemWithEyJ('PUBLIC KEY', 'SES') }] }, null, 2)}\n`,
    'keys/release-trusted-public-keys.json': `${JSON.stringify({ items: [{ kid: 'release-k1', publicKey: pemWithEyJ('PUBLIC KEY', 'REL') }] }, null, 2)}\n`,
    ...overrides,
  };
  for (const [rel, content] of Object.entries(files)) {
    writeFileSync(join(dir, rel), content, 'utf8');
  }
}

test('scanPublicRunFiles allows base64 eyJ in PEM/public keys and still catches real JWTs and secrets', () => {
  const sampleJwt = 'eyJhbGciOiJFZERTQSIsInR5cCI6IkVBQUdQLVJJVC92MSJ9.eyJzdWIiOiJub2RlLmxhYi4xODIiLCJ0ZW5hbnRJZCI6InRlbmFudC1hIn0.c2lnbmF0dXJlMTIzNDU2Nzg5MA';
  const samplePrivateKey = `-----BEGIN ${'PRIVATE KEY'}-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC\n-----END ${'PRIVATE KEY'}-----\n`;
  const base = mkdtempSync(join(tmpdir(), 'wave2-scan-'));
  try {
    // A) Deterministic base64 containing 'eyJ' across all certs/public keys/trusted-keys JSON must PASS.
    for (let i = 0; i < 25; i += 1) {
      const iterDir = join(base, `ok-${i}`);
      writeSyntheticRunTree(iterDir, {
        'certs/server.pem': `-----BEGIN CERTIFICATE-----\nMII${i}eyJRandomCertChunk${i}eyJTail==\n-----END CERTIFICATE-----\n`,
      });
      const res = scanPublicRunFiles(iterDir);
      assert.equal(res.ok, true, `iter ${i}: ${res.reasons.join(',')}`);
      assert.deepEqual(res.reasons, []);
    }

    // B) Real 3-segment JWT or Bearer token in config/context/keys/certs must FAIL.
    const jwtInConfig = join(base, 'jwt-config');
    writeSyntheticRunTree(jwtInConfig, { 'node-agent/config.env': `DEPLOYMENT_ENV=lab\nCUSTOM_HEADER=${sampleJwt}\n` });
    const jwtConfigRes = scanPublicRunFiles(jwtInConfig);
    assert.equal(jwtConfigRes.ok, false);
    assert.ok(jwtConfigRes.reasons.some((r) => r.startsWith('token:')));

    const bearerInConfig = join(base, 'bearer-config');
    writeSyntheticRunTree(bearerInConfig, { 'node-agent/config.env': 'DEPLOYMENT_ENV=lab\nAUTH=Bearer AbCdEfGhIjKlMnOpQrStUvWxYz\n' });
    assert.equal(scanPublicRunFiles(bearerInConfig).ok, false);

    const jwtInContext = join(base, 'jwt-context');
    writeSyntheticRunTree(jwtInContext, { 'auth/context.json': JSON.stringify({ sessionId: 's', note: sampleJwt }) });
    const jwtContextRes = scanPublicRunFiles(jwtInContext);
    assert.equal(jwtContextRes.ok, false);
    assert.ok(jwtContextRes.reasons.some((r) => r.startsWith('token:')));

    const jwtInKeys = join(base, 'jwt-keys');
    writeSyntheticRunTree(jwtInKeys, { 'keys/session-trusted-public-keys.json': JSON.stringify({ items: [{ kid: 'k1', publicKey: sampleJwt }] }) });
    const jwtKeysRes = scanPublicRunFiles(jwtInKeys);
    assert.equal(jwtKeysRes.ok, false);
    assert.ok(jwtKeysRes.reasons.some((r) => r.startsWith('token:')));

    const jwtInCert = join(base, 'jwt-cert');
    writeSyntheticRunTree(jwtInCert, { 'certs/server.pem': `-----BEGIN CERTIFICATE-----\n${sampleJwt}\n-----END CERTIFICATE-----\n` });
    const jwtCertRes = scanPublicRunFiles(jwtInCert);
    assert.equal(jwtCertRes.ok, false);
    assert.ok(jwtCertRes.reasons.some((r) => r.startsWith('token:')));

    // C) Private key markers, sensitive fields, and placeholders must FAIL.
    const privInCert = join(base, 'priv-cert');
    writeSyntheticRunTree(privInCert, { 'certs/server.pem': samplePrivateKey });
    assert.ok(scanPublicRunFiles(privInCert).reasons.some((r) => r.startsWith('secret:')));

    const privInKeys = join(base, 'priv-keys');
    writeSyntheticRunTree(privInKeys, { 'keys/release-trusted-public-keys.json': JSON.stringify({ items: [{ kid: 'k1', privateKey: 'leaked' }] }) });
    assert.ok(scanPublicRunFiles(privInKeys).reasons.some((r) => r.startsWith('secret:')));

    const ritInContext = join(base, 'rit-context');
    writeSyntheticRunTree(ritInContext, { 'auth/context.json': JSON.stringify({ sessionId: 's', ritToken: 'raw-token-value' }) });
    assert.ok(scanPublicRunFiles(ritInContext).reasons.includes('context-secret'));

    const passInContext = join(base, 'pass-context');
    writeSyntheticRunTree(passInContext, { 'auth/context.json': JSON.stringify({ sessionId: 's', password: 'raw-password' }) });
    assert.ok(scanPublicRunFiles(passInContext).reasons.includes('context-secret'));

    const passInConfig = join(base, 'pass-config');
    writeSyntheticRunTree(passInConfig, { 'node-agent/config.env': 'DEPLOYMENT_ENV=lab\nLAB_PG_PASSWORD=secret-value\n' });
    assert.ok(scanPublicRunFiles(passInConfig).reasons.some((r) => r.startsWith('secret:')));

    const placeholderInConfig = join(base, 'placeholder-config');
    writeSyntheticRunTree(placeholderInConfig, { 'node-agent/config.env': 'DEPLOYMENT_ENV=lab\nNODE_ID=__LAB_NODE_ID__\n' });
    assert.ok(scanPublicRunFiles(placeholderInConfig).reasons.some((r) => r.startsWith('placeholder:')));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }

  // D) Repeated real material generation + scanPublicRunFiles stays stable across 20 runs.
  if (opensslAvailable()) {
    for (let i = 0; i < 20; i += 1) {
      const runDir = `/tmp/eaagp-wave2-20261228-repeat-lab182-${process.pid}-${i}`;
      try {
        const mat = generateLabMaterials(runDir, { nodeId: 'node.lab.182', resourceId: 'dshres.lab182.node.lab.182', tenantId: 'tenant-a' });
        assert.equal(mat.ok, true, `mat iter ${i}`);
        mkdirSync(join(runDir, 'node-agent'), { recursive: true });
        writeFileSync(join(runDir, 'node-agent', 'config.env'), 'DEPLOYMENT_ENV=lab\nNODE_ID=node.lab.182\n', 'utf8');
        writeFileSync(join(runDir, 'node-agent', 'node-agent.mjs'), 'export const ok = true;\n', 'utf8');
        writeFileSync(join(runDir, 'auth', 'context.json'), JSON.stringify({ sessionId: 's', taskId: 't', resourceId: 'dshres.lab182.node.lab.182', ritTokenFile: mat.paths.ritTokenFile }), 'utf8');
        const scanned = scanPublicRunFiles(runDir);
        assert.equal(scanned.ok, true, `real iter ${i}: ${scanned.reasons.join(',')}`);
      } finally {
        rmSync(runDir, { recursive: true, force: true });
      }
    }
  }
});

function createOfflinePreflightPgClient({ counts = RAW_RESTORE_BASELINE_COUNTS, orphans = {}, seededInventory = null } = {}) {
  return {
    async connect() {},
    async end() {},
    async query(sql) {
      const text = String(sql).trim();
      if (text === 'SELECT version() AS v') return { rows: [{ v: 'PostgreSQL 16.4 on x86_64-pc-linux-gnu' }] };
      if (text === 'SELECT current_database() AS db') return { rows: [{ db: 'mfg_governance_lab' }] };
      if (text === 'SELECT count(*)::int AS n FROM schema_migrations') return { rows: [{ n: 88 }] };
      if (text.startsWith('SELECT filename FROM schema_migrations')) return { rows: [{ filename: 'migration-v82-runtime-assignment-grant-unique.sql' }] };
      if (text.includes("FROM policy WHERE id::text IN ('20','21','22')")) return { rows: [{ n: 3 }] };
      const countMatch = /^SELECT count\(\*\)::int AS n FROM ([a-z_]+)$/.exec(text);
      if (countMatch) return { rows: [{ n: counts[countMatch[1]] ?? 0 }] };
      if (seededInventory) {
        if (text.includes('SELECT grant_id AS id FROM market_grant')) return { rows: seededInventory.grants.map((id) => ({ id })) };
        if (text.includes('SELECT session_id AS id FROM market_session')) return { rows: seededInventory.sessions.map((id) => ({ id })) };
        if (text.includes('SELECT lease_id AS id FROM market_lease')) return { rows: seededInventory.leases.map((id) => ({ id })) };
        if (text.includes('SELECT session_manifest_id AS id FROM market_session_manifest')) return { rows: seededInventory.manifests.map((id) => ({ id })) };
        if (text.includes('SELECT id FROM task_run')) return { rows: seededInventory.tasks.map((id) => ({ id })) };
        if (text.includes('SELECT resource AS id FROM policy')) return { rows: seededInventory.fixturePolicies.map((id) => ({ id })) };
        if (text.includes('WHERE subject = $1 AND resource = $2 AND action = $3')) return { rows: [{ n: seededInventory.qmsToolPolicyCount }] };
        if (text.includes("WHERE subject = $1 OR resource LIKE '%wave2-b3%'")) return { rows: [{ n: seededInventory.allLabNodePolicyCount }] };
        if (text.includes("WHERE action = 'erp.update_work_order_status'")) return { rows: [{ n: seededInventory.writeGatePolicyCount }] };
      }
      if (text.includes('FROM release_manifest rm WHERE NOT EXISTS (SELECT 1 FROM build_artifact')) return { rows: [{ n: orphans['release_manifest->build_artifact'] ?? 0 }] };
      if (text.includes('FROM package_release pr WHERE NOT EXISTS (SELECT 1 FROM build_artifact')) return { rows: [{ n: orphans['package_release->build_artifact'] ?? 0 }] };
      if (text.includes('FROM market_session_manifest msm WHERE NOT EXISTS (SELECT 1 FROM market_session')) return { rows: [{ n: orphans['market_session_manifest->market_session'] ?? 0 }] };
      if (text.includes('FROM release_manifest rm WHERE NOT EXISTS (SELECT 1 FROM package_release')) return { rows: [{ n: orphans['release_manifest->package_release'] ?? 0 }] };
      if (text.includes("current_setting('transaction_read_only')")) return { rows: [{ ro: 'off' }] };
      if (text === 'SELECT current_user AS u') return { rows: [{ u: 'mfg' }] };
      if (text.includes('has_table_privilege')) return { rows: [{ can_select: true }] };
      if (text.includes("FROM pg_roles WHERE rolname='eaagp_app'")) return { rows: [] };
      throw new Error(`unexpected offline pg query: ${text}`);
    },
  };
}

test('provisioned lab182 RUN tree (including /run subdir) is compatible with retained preflight-item182 checks', async (t) => {
  if (!opensslAvailable()) {
    t.skip('openssl is not available');
    return;
  }
  // Path guard: lab182 required; optional /run subdir supported; traversal and non-lab182 rejected.
  assert.equal(assertCleanupPath('/tmp/eaagp-wave2-20261228-b3-lab182/run').ok, true);
  assert.equal(assertLab182RunPath('/tmp/eaagp-wave2-20261228-b3-lab182/run').ok, true);
  assert.equal(assertLab182RunPath('/tmp/eaagp-wave2-20261228-b3-lab182').ok, true);
  assert.equal(assertLab182RunPath('/tmp/eaagp-wave2-20261227-b2').ok, false);
  assert.equal(assertCleanupPath('/tmp/eaagp-wave2-20261228-b3-lab182/..').ok, false);
  assert.equal(assertCleanupPath('/tmp/eaagp-wave2-20261228-b3-lab182/a/b').ok, false);
  assert.equal(provisionRunTree({ runDir: `/tmp/eaagp-wave2-20261227-b2-${process.pid}`, repoRoot: root }).ok, false);
  assert.equal(generateLabMaterials(`/tmp/eaagp-wave2-20261227-b2-${process.pid}`).ok, false);

  const parentDir = `/tmp/eaagp-wave2-20261228-b3-lab182-${process.pid}`;
  const runDir = `${parentDir}/run`;
  t.after(() => rmSync(parentDir, { recursive: true, force: true }));

  const built = provisionRunTree({ runDir, repoRoot: root });
  assert.equal(built.ok, true, JSON.stringify(built.reasons ?? built));

  // Verify exact 5 cert files and exact 3 secret files + permissions.
  assert.deepEqual(readdirSync(join(runDir, 'certs')).sort(), [...CERT_FILE_NAMES]);
  assert.deepEqual(readdirSync(join(runDir, 'secrets')).sort(), [...SECRET_FILE_NAMES]);
  if (process.platform !== 'win32') {
    assert.equal(statSync(join(runDir, 'secrets')).mode & 0o777, 0o700);
    assert.equal(statSync(join(runDir, 'certs', 'server.key')).mode & 0o777, 0o600);
    assert.equal(statSync(join(runDir, 'certs', 'node.lab.182.key')).mode & 0o777, 0o600);
  }

  // Verify CA / server / node X.509 markers, SAN, EKU, and CA signing chain.
  const caFacts = readCertFacts(join(runDir, 'certs', 'ca.pem'), join(runDir, 'certs', 'ca.pem'));
  assert.match(caFacts.subject, /CN=EAAGP LAB 182 CA/);
  assert.match(caFacts.subject, /O=EAAGP-LAB-182/);
  assert.equal(/node\.win\.1|EAAGP Platform CA/i.test(caFacts.subject), false);
  const serverFacts = readCertFacts(join(runDir, 'certs', 'server.pem'), join(runDir, 'certs', 'ca.pem'));
  assert.equal(serverFacts.issuedByCa, true);
  assert.match(serverFacts.subject, /O=EAAGP-LAB-182/);
  assert.match(serverFacts.subjectAltName, /DNS:localhost/);
  assert.match(serverFacts.subjectAltName, /DNS:lab-caddy/);
  assert.equal(serverFacts.serverAuth, true);
  const nodeFacts = readCertFacts(join(runDir, 'certs', 'node.lab.182.pem'), join(runDir, 'certs', 'ca.pem'));
  assert.equal(nodeFacts.issuedByCa, true);
  assert.match(nodeFacts.subject, /CN=node\.lab\.182/);
  assert.match(nodeFacts.subject, /O=EAAGP-LAB-182/);
  assert.match(nodeFacts.subjectAltName, /DNS:node\.lab\.182/);
  assert.equal(nodeFacts.clientAuth, true);

  // Offline fixture setup for preflight-item182: readonly QMS/ERP JSON shapes, instantclient stub, dump stub.
  const qmsOfflineFixture = JSON.stringify({ host: '10.0.6.179', port: 3306, database: 'lcmysql', user: 'eaagp_ro', password: 'offline-qms-fixture-password' });
  const erpOfflineFixture = JSON.stringify({ user: 'LCCS', password: 'offline-erp-fixture-password' });
  writeFileSync(join(runDir, 'secrets', 'qms-mysql.json'), `${qmsOfflineFixture}\n`, { mode: 0o600 });
  writeFileSync(join(runDir, 'secrets', 'erp-oracle.json'), `${erpOfflineFixture}\n`, { mode: 0o600 });
  const rawEnv = readFileSync(join(runDir, '.env.lab182'), 'utf8');
  const handed = applyReadonlySecretHandoff(rawEnv, {
    qmsText: qmsOfflineFixture,
    erpText: erpOfflineFixture,
    erpConnectString: '192.168.1.246:1521/topprod',
  });
  assert.equal(handed.ok, true, (handed.reasons ?? []).join(','));
  writeFileSync(join(runDir, '.env.lab182'), handed.envText, { mode: 0o600 });
  writeFileSync(join(runDir, 'instantclient', 'libclntsh.so.19.1'), 'offline-stub\n');
  writeFileSync(join(runDir, 'current-20261225.dump'), 'offline-dump-placeholder\n');

  const preflightResult = await runPreflight({
    envFile: join(runDir, '.env.lab182'),
    composeFile: join(runDir, 'compose', 'compose.lab182.yml'),
    caddyFile: join(runDir, 'compose', 'Caddyfile.lab182'),
    evidenceDir: join(runDir, 'evidence'),
    processEnv: {},
    spawnImpl(bin, args) {
      assert.equal(bin, 'docker');
      if (args[0] === 'compose') return { status: 0, stdout: '', stderr: '' };
      if (args[0] === 'image' && args.at(-1) === REQUIRED_IMAGE_TAG) return { status: 0, stdout: `${REQUIRED_IMAGE_ID}\n`, stderr: '' };
      return { status: 1, stdout: '', stderr: 'unexpected' };
    },
    dbClientFactory: () => createOfflinePreflightPgClient({ counts: RAW_RESTORE_BASELINE_COUNTS }),
  });

  const byId = Object.fromEntries(preflightResult.checks.map((item) => [item.id, item]));
  for (const id of [
    'evidence-dir-lab-temp-isolated',
    'env-file-exists',
    'env-no-placeholders',
    'lab-caddy-host-sni-localhost',
    'compose-project-distinct',
    'compose-market-flags-pass-through-default-closed',
    'caddy-https-mtls-fingerprint',
    'secrets-dir-exists-isolated',
    'secrets-dir-exact-three-files',
    'qms-secret-shape-readonly',
    'erp-secret-shape',
    'rit-key-ed25519-temp-lab',
    'rit-key-recorded-matches',
    'certs-dir-exists-isolated',
    'certs-dir-exact-five-files',
    'ca-is-lab-issued',
    'server-cert-lab-issued-with-san',
    'node-cert-lab-issued-clientauth',
    'node-cert-fingerprint-colon-format',
    'governance-env-contract',
    'forbidden-env-and-plaintext-absent',
    'env-no-production-references',
    'node-agent-dir-independent',
    'node-agent-config-exists',
    'node-agent-config-contract',
    'dump-copy-isolated',
    'oracle-instantclient-copy-isolated',
    'db-is-isolated-pg16-restored',
    'db-restore-baseline-counts',
    'db-restore-zero-orphans',
  ]) {
    assert.equal(byId[id]?.ok, true, `${id} failed: ${JSON.stringify(byId[id])}`);
  }
  assert.equal(byId['governance-env-contract'].detail.marketFlagsAllowlisted, true);
  assert.equal(byId['governance-env-contract'].detail.marketFlagsWiredToGovernance, true);
  if (process.platform !== 'win32') {
    assert.equal(byId['secrets-dir-root-0700'].detail.mode0700, true);
    for (const secretName of SECRET_FILE_NAMES) {
      assert.equal(byId[`secret-file-0600:${secretName}`].detail.mode0600, true);
    }
  }
  // Only the synthetic offline dump sha256 (plus non-root uid on non-root POSIX runners) may differ from real host.
  const allowedOfflineOnlyFailures = new Set(['dump-sha256-current-20261225']);
  if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
    allowedOfflineOnlyFailures.add('secrets-dir-root-0700');
    for (const secretName of SECRET_FILE_NAMES) allowedOfflineOnlyFailures.add(`secret-file-0600:${secretName}`);
  }
  const unexpectedFailures = preflightResult.failedChecks.filter((id) => !allowedOfflineOnlyFailures.has(id));
  assert.deepEqual(unexpectedFailures, [], `unexpected preflight failures: ${JSON.stringify(preflightResult.checks.filter((c) => unexpectedFailures.includes(c.id)))}`);
});

test('RIT verify/assess/refresh preserve real revocationEpoch >= 1 (including expired epoch 2 previous token) while new provision keeps epoch 1', () => {
  const runDir = `/tmp/eaagp-wave2-20261228-rit-epoch2-lab182-${process.pid}`;
  try {
    generateLabMaterials(runDir, {
      nodeId: 'node.lab.182',
      resourceId: 'dshres.lab182.node.lab.182',
      tenantId: 'tenant-a',
    });
    const privatePath = join(runDir, 'secrets', 'rit-private.pem');
    const publicPath = join(runDir, 'keys', 'rit-public.pem');
    const tokenPath = join(runDir, 'auth', 'rit.token');
    const privatePem = readFileSync(privatePath, 'utf8');
    const publicPem = readFileSync(publicPath, 'utf8').trim();
    const initialToken = readFileSync(tokenPath, 'utf8').trim();
    const initialPayload = ritPayload(initialToken);
    const kid = ritPayloadHeaderKid(initialToken);

    // New provision remains revocationEpoch = 1.
    assert.equal(initialPayload.revocationEpoch, 1);
    const verifiedInitial = verifyLabRit(initialToken, publicPem, {
      kid,
      nodeId: 'node.lab.182',
      resourceId: 'dshres.lab182.node.lab.182',
      tenantId: 'tenant-a',
      revocationEpoch: 1,
    });
    assert.equal(verifiedInitial.ok, true, verifiedInitial.reasons.join(','));
    assert.equal(verifiedInitial.revocationEpoch, 1);

    // 1) Active valid epoch-2 token (post-N6) verifies, assesses fresh, and refreshes preserving epoch=2 + all stable claims.
    const t0 = 1766910000;
    const epoch2Payload = {
      ...initialPayload,
      iat: t0,
      nbf: t0,
      exp: t0 + 600,
      jti: 'probe_epoch2_jti_1234567',
      revocationEpoch: 2,
    };
    const epoch2Token = signLabRit(privatePem, kid, epoch2Payload);
    writeFileSync(tokenPath, `${epoch2Token}\n`, { encoding: 'utf8', mode: 0o600 });
    const rawEpoch2Len = readFileSync(tokenPath).length;
    assert.equal(rawEpoch2Len, 647);

    const verifiedEpoch2 = verifyLabRit(epoch2Token, publicPem, {
      kid,
      nodeId: 'node.lab.182',
      resourceId: 'dshres.lab182.node.lab.182',
      tenantId: 'tenant-a',
      revocationEpoch: 2,
    });
    assert.equal(verifiedEpoch2.ok, true, verifiedEpoch2.reasons.join(','));
    assert.equal(verifiedEpoch2.revocationEpoch, 2);

    const assessedActive = assessLabRitForUse(epoch2Token, publicPem, {
      kid,
      nodeId: 'node.lab.182',
      resourceId: 'dshres.lab182.node.lab.182',
      tenantId: 'tenant-a',
      revocationEpoch: 2,
    }, t0 + 60);
    assert.equal(assessedActive.ok, true, assessedActive.reasons.join(','));
    assert.equal(assessedActive.revocationEpoch, 2);

    const refreshedActive = refreshLabRitToken(runDir, { ttlSeconds: 3600, nowSeconds: t0 + 120 });
    assert.equal(refreshedActive.ok, true, refreshedActive.reasons?.join(','));
    assert.equal(refreshedActive.written, true);
    assert.equal(refreshedActive.kid, kid);
    assert.equal(refreshedActive.revocationEpoch, 2);
    assert.equal(refreshedActive.previousRevocationEpoch, 2);
    assert.equal(refreshedActive.previousExpired, false);
    assert.equal(refreshedActive.ttlSeconds, 3600);
    assert.equal(refreshedActive.claimsUnchanged, true);
    assert.equal(refreshedActive.tokenPrinted, false);
    assert.equal(refreshedActive.regeneratedKey, false);
    assert.equal(refreshedActive.regeneratedCa, false);
    assert.equal(refreshedActive.requestedMode, 0o600);

    const rawAfterActive = readFileSync(tokenPath, 'utf8');
    assert.equal(rawAfterActive.endsWith('\n'), true);
    assert.equal(Buffer.byteLength(rawAfterActive, 'utf8'), 647);
    const activeToken = rawAfterActive.trim();
    const activePayload = ritPayload(activeToken);
    assert.equal(activePayload.revocationEpoch, 2);
    assert.deepEqual(stableClaims(activePayload), stableClaims(epoch2Payload));
    assert.equal(activePayload.iat, t0 + 120);
    assert.equal(activePayload.nbf, t0 + 120);
    assert.equal(activePayload.exp, t0 + 120 + 3600);
    assert.notEqual(activePayload.jti, epoch2Payload.jti);
    const serializedActive = JSON.stringify(refreshedActive);
    assert.equal(serializedActive.includes(activeToken), false);
    assert.equal(serializedActive.includes(epoch2Token), false);
    assert.equal(serializedActive.includes(privatePem.trim()), false);
    if (process.platform !== 'win32') {
      assert.equal(statSync(tokenPath).mode & 0o777, 0o600);
    }
    const postActiveAssess = assessLabRitForUse(activeToken, publicPem, {
      kid,
      nodeId: 'node.lab.182',
      resourceId: 'dshres.lab182.node.lab.182',
      tenantId: 'tenant-a',
      revocationEpoch: 2,
      jti: activePayload.jti,
    }, t0 + 130);
    assert.equal(postActiveAssess.ok, true, postActiveAssess.reasons.join(','));
    assert.equal(postActiveAssess.revocationEpoch, 2);

    // 2) Expired previous epoch-2 token (e.g., probe TTL 600 now expired at t0 + 900) fails assess BEFORE refresh,
    //    then refreshes cleanly preserving epoch=2, and passes assess AFTER refresh.
    writeFileSync(tokenPath, `${epoch2Token}\n`, { encoding: 'utf8', mode: 0o600 });
    const expiredNow = t0 + 900;
    const beforeExpiredAssess = assessLabRitForUse(epoch2Token, publicPem, { kid, revocationEpoch: 2 }, expiredNow);
    assert.equal(beforeExpiredAssess.ok, false);
    assert.equal(beforeExpiredAssess.expired, true);
    assert.equal(beforeExpiredAssess.reasons.includes('expired'), true);

    const refreshedExpired = refreshLabRitToken(runDir, {
      ttlSeconds: 3600,
      nowSeconds: expiredNow,
      expectedRevocationEpoch: 2,
    });
    assert.equal(refreshedExpired.ok, true, refreshedExpired.reasons?.join(','));
    assert.equal(refreshedExpired.written, true);
    assert.equal(refreshedExpired.previousExpired, true);
    assert.equal(refreshedExpired.revocationEpoch, 2);
    assert.equal(refreshedExpired.previousRevocationEpoch, 2);
    assert.equal(refreshedExpired.claimsUnchanged, true);
    assert.equal(refreshedExpired.tokenPrinted, false);
    assert.equal(refreshedExpired.ttlSeconds, 3600);

    const rawAfterExpired = readFileSync(tokenPath, 'utf8');
    assert.equal(Buffer.byteLength(rawAfterExpired, 'utf8'), 647);
    const freshToken = rawAfterExpired.trim();
    const freshPayload = ritPayload(freshToken);
    assert.equal(freshPayload.revocationEpoch, 2);
    assert.deepEqual(stableClaims(freshPayload), stableClaims(epoch2Payload));
    assert.equal(freshPayload.iat, expiredNow);
    assert.equal(freshPayload.exp, expiredNow + 3600);
    assert.equal(JSON.stringify(refreshedExpired).includes(freshToken), false);
    assert.equal(JSON.stringify(refreshedExpired).includes(epoch2Token), false);
    assert.equal(JSON.stringify(refreshedExpired).includes(privatePem.trim()), false);

    const afterExpiredAssess = assessLabRitForUse(freshToken, publicPem, {
      kid,
      nodeId: 'node.lab.182',
      resourceId: 'dshres.lab182.node.lab.182',
      tenantId: 'tenant-a',
      revocationEpoch: 2,
      jti: freshPayload.jti,
    }, expiredNow + 10);
    assert.equal(afterExpiredAssess.ok, true, afterExpiredAssess.reasons.join(','));
    assert.equal(afterExpiredAssess.expired, false);
    assert.equal(afterExpiredAssess.revocationEpoch, 2);
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
});

function flipRitSignatureDeterministically(token) {
  const parts = String(token).split('.');
  assert.equal(parts.length, 3, 'RIT token must have 3 dot-separated segments');
  const sigBytes = Buffer.from(parts[2], 'base64url');
  assert.equal(sigBytes.length, 64, 'Ed25519 RIT signature must decode to 64 bytes');
  sigBytes[0] ^= 0xff;
  const tamperedSig = sigBytes.toString('base64url');
  assert.notEqual(tamperedSig, parts[2], 'deterministic signature flip must never be a no-op');
  return `${parts[0]}.${parts[1]}.${tamperedSig}`;
}

test('RIT verify/assess/refresh fail closed on invalid epoch, mismatch, tampered claims/header/signature, forbidden claims, and bad key/TTL', () => {
  const runDir = `/tmp/eaagp-wave2-20261228-rit-neg-lab182-${process.pid}`;
  try {
    generateLabMaterials(runDir, {
      nodeId: 'node.lab.182',
      resourceId: 'dshres.lab182.node.lab.182',
      tenantId: 'tenant-a',
    });
    const privatePath = join(runDir, 'secrets', 'rit-private.pem');
    const publicPath = join(runDir, 'keys', 'rit-public.pem');
    const tokenPath = join(runDir, 'auth', 'rit.token');
    const privatePem = readFileSync(privatePath, 'utf8');
    const publicPem = readFileSync(publicPath, 'utf8').trim();
    const baseToken = readFileSync(tokenPath, 'utf8').trim();
    const kid = ritPayloadHeaderKid(baseToken);
    const t0 = 1766910000;
    const validEpoch2Payload = {
      ...ritPayload(baseToken),
      iat: t0,
      nbf: t0,
      exp: t0 + 600,
      jti: 'neg_base_epoch2_jti_1234',
      revocationEpoch: 2,
    };
    const validEpoch2 = signLabRit(privatePem, kid, validEpoch2Payload);

    // 1) Invalid revocationEpoch values must fail both verifyLabRit and refreshLabRitToken without overwriting disk.
    for (const badEpoch of [0, -1, 1.5, '2', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
      const payload = { ...validEpoch2Payload };
      if (badEpoch === undefined) delete payload.revocationEpoch;
      else payload.revocationEpoch = badEpoch;
      const badToken = signLabRit(privatePem, kid, payload);
      const v = verifyLabRit(badToken, publicPem, { kid });
      assert.equal(v.ok, false, `expected bad epoch ${String(badEpoch)} to fail verify`);
      assert.equal(v.reasons.includes('epoch'), true, `expected epoch reason for ${String(badEpoch)}: ${v.reasons}`);
      writeFileSync(tokenPath, `${badToken}\n`, { encoding: 'utf8', mode: 0o600 });
      const r = refreshLabRitToken(runDir, { nowSeconds: t0 + 10 });
      assert.equal(r.ok, false);
      assert.equal(r.written, false);
      assert.equal(r.reasons.includes('epoch'), true);
      assert.equal(readFileSync(tokenPath, 'utf8').trim(), badToken);
    }

    // 2) expected.revocationEpoch mismatch (including epoch downgrade check) must fail closed.
    for (const wrongExpected of [1, 3, 0, -1, '2', null]) {
      const v = verifyLabRit(validEpoch2, publicPem, { kid, revocationEpoch: wrongExpected });
      assert.equal(v.ok, false, `expected mismatch ${String(wrongExpected)} to fail`);
      assert.equal(v.reasons.includes('epoch'), true);
      const a = assessLabRitForUse(validEpoch2, publicPem, { kid, revocationEpoch: wrongExpected }, t0 + 10);
      assert.equal(a.ok, false);
      assert.equal(a.reasons.includes('epoch'), true);
    }
    writeFileSync(tokenPath, `${validEpoch2}\n`, { encoding: 'utf8', mode: 0o600 });
    const mismatchRefresh = refreshLabRitToken(runDir, { nowSeconds: t0 + 10, expectedRevocationEpoch: 1 });
    assert.equal(mismatchRefresh.ok, false);
    assert.equal(mismatchRefresh.written, false);
    assert.equal(mismatchRefresh.reasons.includes('epoch'), true);
    assert.equal(readFileSync(tokenPath, 'utf8').trim(), validEpoch2);

    // 3) Tampered signature / header / kid / iss / aud / kind / node / resource / tenant / scope / exp / ttl / jti / forbidden claims.
    const otherKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const parts = validEpoch2.split('.');
    const badHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid }), 'utf8').toString('base64url');
    const badCases = [
      { name: 'signature-flip', token: flipRitSignatureDeterministically(validEpoch2), reason: 'signature' },
      { name: 'wrong-signer', token: signLabRit(otherKey, kid, validEpoch2Payload), reason: 'signature' },
      { name: 'header', token: `${badHeader}.${parts[1]}.${parts[2]}`, reason: 'header' },
      { name: 'kid', token: signLabRit(privatePem, 'rit_wrong_kid_0000', validEpoch2Payload), reason: 'kid' },
      { name: 'iss', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, iss: 'evil-iss' }), reason: 'iss' },
      { name: 'aud', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, aud: 'wrong-aud' }), reason: 'aud' },
      { name: 'kind', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, kind: 'service' }), reason: 'kind' },
      { name: 'node-sub', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, sub: 'runtime:node:other.node' }), reason: 'node' },
      { name: 'node-empty', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, nodeId: '' }), reason: 'node' },
      { name: 'resource-empty', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, resourceId: '' }), reason: 'resource' },
      { name: 'tenant-empty', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, tenantId: '' }), reason: 'tenant' },
      { name: 'scope', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, scope: ['qms.tool.invoke'] }), reason: 'scope' },
      { name: 'exp-le-iat', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, exp: t0 }), reason: 'exp' },
      { name: 'ttl-over-3600', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, exp: t0 + 3601 }), reason: 'ttl' },
      { name: 'jti-short', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, jti: 'short' }), reason: 'jti' },
      { name: 'forbidden-sessionId', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, sessionId: 'ses.bad' }), reason: 'forbidden:sessionId' },
      { name: 'forbidden-taskId', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, taskId: 'task.bad' }), reason: 'forbidden:taskId' },
      { name: 'forbidden-delegatedBy', token: signLabRit(privatePem, kid, { ...validEpoch2Payload, delegatedBy: 'user.bad' }), reason: 'forbidden:delegatedBy' },
    ];
    for (const item of badCases) {
      const v = verifyLabRit(item.token, publicPem, {
        kid,
        nodeId: 'node.lab.182',
        resourceId: 'dshres.lab182.node.lab.182',
        tenantId: 'tenant-a',
        revocationEpoch: 2,
      });
      assert.equal(v.ok, false, `verifyLabRit should reject ${item.name}`);
      assert.equal(v.reasons.includes(item.reason), true, `${item.name}: expected ${item.reason}, got ${v.reasons.join(',')}`);
      writeFileSync(tokenPath, `${item.token}\n`, { encoding: 'utf8', mode: 0o600 });
      const r = refreshLabRitToken(runDir, { nowSeconds: t0 + 10 });
      assert.equal(r.ok, false, `refreshLabRitToken should reject ${item.name}`);
      assert.equal(r.written, false);
      assert.equal(readFileSync(tokenPath, 'utf8').trim(), item.token);
    }

    // 4) Bad refresh options (TTL <= 0, TTL > 3600, bad nowSeconds) and mismatched private key fail closed before writing.
    writeFileSync(tokenPath, `${validEpoch2}\n`, { encoding: 'utf8', mode: 0o600 });
    assert.equal(refreshLabRitToken(runDir, { ttlSeconds: 0, nowSeconds: t0 + 10 }).reasons.includes('ttl'), true);
    assert.equal(refreshLabRitToken(runDir, { ttlSeconds: 3601, nowSeconds: t0 + 10 }).reasons.includes('ttl'), true);
    assert.equal(refreshLabRitToken(runDir, { ttlSeconds: 600, nowSeconds: 0 }).reasons.includes('now'), true);
    assert.equal(readFileSync(tokenPath, 'utf8').trim(), validEpoch2);

    // Mismatched private key fails post-mint signature verify before overwriting disk.
    writeFileSync(privatePath, otherKey, { encoding: 'utf8', mode: 0o600 });
    const badKeyRefresh = refreshLabRitToken(runDir, { ttlSeconds: 600, nowSeconds: t0 + 10 });
    assert.equal(badKeyRefresh.ok, false);
    assert.equal(badKeyRefresh.written, false);
    assert.equal(badKeyRefresh.reasons.includes('signature'), true);
    assert.equal(readFileSync(tokenPath, 'utf8').trim(), validEpoch2);

    // Restore valid private key, refresh once, and confirm post-refresh assess rejects expired/stale/tampered tokens.
    writeFileSync(privatePath, privatePem, { encoding: 'utf8', mode: 0o600 });
    const okRefresh = refreshLabRitToken(runDir, { ttlSeconds: 600, nowSeconds: t0 + 1000 });
    assert.equal(okRefresh.ok, true);
    const refreshed = readFileSync(tokenPath, 'utf8').trim();
    const refreshedPayload = ritPayload(refreshed);
    assert.equal(assessLabRitForUse(refreshed, publicPem, { kid, revocationEpoch: 2 }, refreshedPayload.exp).reasons.includes('expired'), true);
    assert.equal(assessLabRitForUse(validEpoch2, publicPem, { kid, revocationEpoch: 2, jti: refreshedPayload.jti }, t0 + 1010).reasons.includes('stale'), true);
    const tamperedRefreshedAssess = assessLabRitForUse(flipRitSignatureDeterministically(refreshed), publicPem, { kid, revocationEpoch: 2 }, t0 + 1010);
    assert.equal(tamperedRefreshedAssess.ok, false);
    assert.equal(tamperedRefreshedAssess.reasons.includes('signature'), true);
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
});

test('RIT deterministic Ed25519 signature flip never produces a no-op across 1024 consecutive runs and boundary suffixes', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
  const kid = 'rit_det_flip_stress_0001';
  const t0 = 1766910000;
  const basePayload = {
    iss: 'eaagp-governance',
    sub: 'runtime:node:node.lab.182',
    aud: 'eaagp-gateway',
    kind: 'node',
    nodeId: 'node.lab.182',
    resourceId: 'dshres.lab182.node.lab.182',
    tenantId: 'tenant-a',
    scope: ['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read'],
    iat: t0,
    nbf: t0,
    exp: t0 + 600,
    revocationEpoch: 2,
  };

  // Explicit boundary checks for the exact 1/256 trailing-byte patterns:
  // sig[63] === 0x00 -> canonical base64url ends with 'AA' (exact string no-op with slice(0, -2) + 'AA');
  // sig[63] === 0x65 -> canonical base64url ends with 'ZQ', whose decoded 64 bytes equal slice(0, -2) + 'ZZ'
  // (base64url ignores the 4 trailing padding bits of the 86th char).
  for (const lastByte of [0x00, 0x65, 0xff]) {
    const boundarySig = Buffer.alloc(64, 0x11);
    boundarySig[63] = lastByte;
    const b64 = boundarySig.toString('base64url');
    if (lastByte === 0x00) assert.equal(b64.endsWith('AA'), true);
    if (lastByte === 0x65) {
      assert.equal(b64.endsWith('ZQ'), true);
      assert.deepEqual(Buffer.from(`${b64.slice(0, -2)}ZZ`, 'base64url'), boundarySig);
    }
    const syntheticToken = `hdr.pld.${b64}`;
    const flipped = flipRitSignatureDeterministically(syntheticToken);
    assert.notEqual(flipped, syntheticToken);
    const flippedBytes = Buffer.from(flipped.split('.')[2], 'base64url');
    assert.equal(flippedBytes.length, 64);
    assert.equal(flippedBytes[0], boundarySig[0] ^ 0xff);
    assert.notDeepEqual(flippedBytes, boundarySig);
  }

  const iterations = 1024;
  let noOpCount = 0;
  const expected = {
    kid,
    nodeId: 'node.lab.182',
    resourceId: 'dshres.lab182.node.lab.182',
    tenantId: 'tenant-a',
    revocationEpoch: 2,
  };
  for (let i = 0; i < iterations; i += 1) {
    const token = signLabRit(privatePem, kid, {
      ...basePayload,
      jti: `det_flip_stress_${String(i).padStart(4, '0')}_abcd`,
    });
    const origVerify = verifyLabRit(token, publicPem, expected);
    assert.equal(origVerify.ok, true, `iteration ${i}: original token should verify: ${origVerify.reasons.join(',')}`);
    const origAssess = assessLabRitForUse(token, publicPem, expected, t0 + 10);
    assert.equal(origAssess.ok, true, `iteration ${i}: original token should pass assess: ${origAssess.reasons.join(',')}`);

    const tampered = flipRitSignatureDeterministically(token);
    if (tampered === token || tampered.split('.')[2] === token.split('.')[2]) {
      noOpCount += 1;
    }

    const tamperedVerify = verifyLabRit(tampered, publicPem, expected);
    assert.equal(tamperedVerify.ok, false, `iteration ${i}: tampered token must fail verifyLabRit`);
    assert.equal(tamperedVerify.reasons.includes('signature'), true, `iteration ${i}: expected signature reason, got ${tamperedVerify.reasons.join(',')}`);

    const tamperedAssess = assessLabRitForUse(tampered, publicPem, expected, t0 + 10);
    assert.equal(tamperedAssess.ok, false, `iteration ${i}: tampered token must fail assessLabRitForUse`);
    assert.equal(tamperedAssess.reasons.includes('signature'), true, `iteration ${i}: expected signature reason in assess, got ${tamperedAssess.reasons.join(',')}`);
  }
  assert.equal(noOpCount, 0, 'deterministic signature flip must have 0 no-ops across 1024 iterations');
});
