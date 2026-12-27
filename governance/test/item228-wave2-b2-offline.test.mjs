import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createD1CliAdapters, runD1Cases } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs';
import { generateLabMaterials, opensslAvailable } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-materials.mjs';
import { buildB2FreezeManifest, evaluateB2FreezeManifest, lfBlob } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-freeze.mjs';
import { buildB2HostPlan, evaluateB2HostPlan } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-host-plan.mjs';
import { provisionRunTree, scanPublicRunFiles, teardownRunTree } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-run-tree.mjs';
import { governedHttps } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-https.mjs';
import { preflightN9TimestampSamples, quoteTimestamp } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-n9-timestamp.mjs';
import { runWave2Preflight } from '../../.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-preflight.mjs';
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
  assert.equal(proxy.cases[0].ownerAccepted, false);
  assert.equal(proxy.cases[0].governanceCalled, false);
  assert.equal(proxyCalls, 0);
  const n6 = await runD1Cases(gateInput({ only: ['N6-node-cached-old-allow-replay'], tenantId: 'tenant.lab' }), {
    async query() { throw new Error('sql'); },
    async http() { throw new Error('http'); },
  });
  assert.equal(n6.cases[0].verdict, 'NOT RUN');
  assert.equal(n6.cases[0].nodeAgentCache, false);
  assert.equal(n6.cases[0].ownerAccepted, false);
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
  assert.equal(dsh.cases[0].ownerAccepted, false);
  assert.ok(dsh.cases[0].requires.includes('real DSH CLI'));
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
  assert.equal(evaluateB2FreezeManifest(manifest).ok, true);
  assert.equal(manifest.imageId, null);
  assert.equal(manifest.frozenHead, null);
  assert.equal(manifest.ownerAcceptedNotRun, false);
  const sample = manifest.files.find((item) => item.path.endsWith('wave2-n9-timestamp.mjs'));
  const disk = lfBlob(readFileSync(join(root, sample.path), 'utf8'));
  assert.equal(sample.sha256, disk.sha256);
  assert.equal(sample.bytes, disk.bytes);
  const forged = { ...manifest, imageId: 'sha256:forged', replacesProductionImage830ec81c: true };
  assert.equal(evaluateB2FreezeManifest(forged).ok, false);
  const plan = buildB2HostPlan();
  assert.equal(evaluateB2HostPlan(plan).ok, true);
  assert.equal(plan.steps.every((step) => step.status === 'NOT_RUN'), true);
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

test('material generator refuses a path outside the run directory', () => {
  const outside = mkdtempSync(join(tmpdir(), 'wave2-outside-'));
  const refused = generateLabMaterials(outside);
  assert.equal(refused.ok, false);
  rmSync(outside, { recursive: true, force: true });
});
