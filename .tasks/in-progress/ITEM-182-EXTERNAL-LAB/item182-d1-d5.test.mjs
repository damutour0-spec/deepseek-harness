import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import {
  ABORTED_EXIT_CODE,
  completedMatrixExitCode,
  dryRunExitCode,
  labCaddyOrigin,
  redact,
} from './run-item182-external-lab.mjs';
import {
  evaluateN1,
  evaluateN2,
  evaluateN3,
  evaluateN4,
  evaluateN5,
  evaluateN6,
  evaluateN7,
  evaluateN9,
  evaluateP0,
  evaluateP1,
  evaluateP2,
  evaluateP3,
  evaluateP4,
} from './item182-matrix-assertions.mjs';
import {
  ATTESTATION_DIGEST,
  BASELINE_COUNT_TABLES,
  FLT_DSH_RESOURCE_UPSERT_SQL,
  LAB_PG_DB_NAME,
  NODE_UPSERT_SQL,
  PREREG_CONFIRM,
  PREREG_TABLES,
  RUNTIME_INSTANCE_UPSERT_SQL,
  applyLabNodePrereg,
  classifyPreregSql,
  guardPreregInvocation,
  preregStatements,
} from './lab182-node-prereg.mjs';
import {
  PROD_CONTAINERS,
  PROD_NATS_CONTAINER,
  REQUIRED_PROD_NATS_IMAGE_ID,
  REQUIRED_PROD_NATS_IMAGE_TAG,
  REQUIRED_PROD_NATS_STARTED_AT,
  diffFacts,
  evaluateNatsAnchor,
  normalizeMountList,
} from './baseline-prod-readonly.mjs';
import { RESTORE_SHELL } from './isolated-pg-restore-probe.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');

function readRepo(path) {
  return readFileSync(join(REPO, path), 'utf8');
}

function mount(destination, extra = {}) {
  return {
    type: 'bind',
    destination,
    rw: false,
    sourceBasename: destination,
    sourceIsLabTemp: false,
    sourceForbiddenTokenHits: [],
    ...extra,
  };
}

function production(overrides = {}) {
  const container = (name, extra = {}) => ({
    name,
    idPrefix: '0123456789ab',
    imageId: 'sha256:example',
    imageRef: 'example:1',
    state: 'running',
    status: 'running',
    restartCount: 0,
    startedAt: '2026-01-01T00:00:00.000000000Z',
    ports: ['127.0.0.1:1->1/tcp'],
    networks: ['deploy_default'],
    mounts: [mount('/a'), mount('/b')],
    ...extra,
  });
  return {
    governance: container('deploy-governance-1', { imageId: 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917' }),
    postgres: container('deploy-postgres-1'),
    caddy: container('deploy-caddy-1'),
    nats: container(PROD_NATS_CONTAINER, {
      imageId: REQUIRED_PROD_NATS_IMAGE_ID,
      imageRef: REQUIRED_PROD_NATS_IMAGE_TAG,
      startedAt: REQUIRED_PROD_NATS_STARTED_AT,
      mounts: [mount('/nats-a'), mount('/nats-b')],
    }),
    containerNames: [...PROD_CONTAINERS].sort(),
    networks: ['deploy_default'],
    envPresence: {
      'MARKET_*': { status: 'absent(unset)' },
      AUTHZ_PEP_MODE: { status: 'absent(unset)' },
    },
    envFlags: {},
    health: { httpStatus: 200 },
    database: {
      migrationsCount: 88,
      lastMigration: 'migration-v82-runtime-assignment-grant-unique.sql',
      policy202122Count: 3,
      nodeWin1: {
        present: true,
        id: 'node.win.1',
        status: 'ready',
        enrollment_status: 'enrolled',
        revocation_epoch: 2,
        tenant_id: 'tenant-a',
        certificate_fingerprint_prefix: 'AA:BB',
        certificate_fingerprint_colon_format: true,
      },
      nodeLab182Count: 0,
    },
    ...overrides,
  };
}

function unchanged(baseProd, currentProd) {
  const checks = diffFacts({ facts: { production: baseProd } }, { production: currentProd });
  return Object.fromEntries(checks.map((check) => [check.id, check.ok]));
}

test('D2 completed matrix: FAIL and unexpected verdicts exit 1; all PASS exits 0', () => {
  assert.equal(completedMatrixExitCode([{ verdict: 'PASS' }, { verdict: 'PASS' }]), 0);
  assert.equal(completedMatrixExitCode([{ verdict: 'PASS' }, { verdict: 'FAIL' }]), 1);
  assert.equal(completedMatrixExitCode([{ verdict: 'FAIL' }]), 1);
  assert.equal(completedMatrixExitCode([{ verdict: 'PASS' }, { verdict: 'ABORTED' }]), 1);
  assert.equal(completedMatrixExitCode([{ verdict: 'PASS' }, { verdict: 'WEIRD' }]), 1);
  assert.equal(completedMatrixExitCode([]), 1);
  assert.equal(completedMatrixExitCode([{ verdict: 'NOT RUN' }]), 1);
  assert.equal(completedMatrixExitCode([{ verdict: 'PASS' }, { verdict: 'NOT RUN' }]), 0);
  assert.equal(dryRunExitCode(true), 0);
  assert.equal(dryRunExitCode(false), 1);
  assert.equal(ABORTED_EXIT_CODE, 1);
  const runner = readFileSync(join(HERE, 'run-item182-external-lab.mjs'), 'utf8');
  assert.match(runner, /const matrixExit = completedMatrixExitCode\(recorder\.results\)/);
  assert.match(runner, /process\.exitCode = matrixExit/);
  assert.match(runner, /process\.exit\(dryRunExitCode\(preflight\.ok\)\)/);
  assert.match(runner, /process\.exitCode = ABORTED_EXIT_CODE/);
});

test('D3 nats anchor and pre/post container comparison include deploy-nats-1', () => {
  assert.deepEqual([...PROD_CONTAINERS], [
    'deploy-governance-1', 'deploy-postgres-1', 'deploy-caddy-1', 'deploy-nats-1',
  ]);
  assert.equal(REQUIRED_PROD_NATS_IMAGE_ID, 'sha256:5498ba57b9471840be3d15b033a4eec554d1c02fa6c2cc0ca2d888637f6c6e2f');
  const good = evaluateNatsAnchor({
    Image: REQUIRED_PROD_NATS_IMAGE_ID,
    Config: { Image: REQUIRED_PROD_NATS_IMAGE_TAG },
    State: { Status: 'running', StartedAt: REQUIRED_PROD_NATS_STARTED_AT },
    RestartCount: 0,
  });
  assert.equal(good.every((check) => check.ok), true);
  const drifted = evaluateNatsAnchor({
    Image: 'sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    Config: { Image: 'nats:2.11' },
    State: { Status: 'running', StartedAt: '2026-12-27T00:00:00.000000000Z' },
    RestartCount: 2,
  });
  assert.equal(drifted.find((check) => check.id === 'prod-nats-image-id').ok, false);
  assert.equal(drifted.find((check) => check.id === 'prod-nats-image-tag').ok, false);
  assert.equal(drifted.find((check) => check.id === 'prod-nats-running-restart0').ok, false);
  assert.equal(drifted.find((check) => check.id === 'prod-nats-started-at-anchor').ok, false);

  const base = production();
  const same = unchanged(base, production());
  assert.equal(same['prod-container-unchanged:nats'], true);
  const changed = production({
    nats: {
      ...base.nats,
      imageId: 'sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    },
  });
  assert.equal(unchanged(base, changed)['prod-container-unchanged:nats'], false);
  const missing = production();
  missing.nats = null;
  assert.equal(unchanged(base, missing)['prod-container-unchanged:nats'], false);
});

test('D5 mount comparison ignores order and still fails on a real mount change', () => {
  const first = mount('/var/lib/postgresql/data', { rw: true, sourceBasename: 'pgdata' });
  const second = mount('/etc/caddy', { rw: false, sourceBasename: 'Caddyfile' });
  assert.deepEqual(normalizeMountList([second, first]), normalizeMountList([first, second]));
  const base = production();
  base.postgres = { ...base.postgres, mounts: [first, second] };
  const reordered = production();
  reordered.postgres = { ...reordered.postgres, mounts: [second, first] };
  assert.equal(unchanged(base, reordered)['prod-container-unchanged:postgres'], true);
  const added = production();
  added.postgres = { ...added.postgres, mounts: [first, second, mount('/extra')] };
  assert.equal(unchanged(base, added)['prod-container-unchanged:postgres'], false);
  const rw = production();
  rw.caddy = { ...base.caddy, mounts: [first, { ...second, rw: true }] };
  const rwBase = production();
  rwBase.caddy = { ...rwBase.caddy, mounts: [first, second] };
  assert.equal(unchanged(rwBase, rw)['prod-container-unchanged:caddy'], false);
});

test('D4 compose passes -d from PGDATABASE and does not put a password on the command', () => {
  const compose = readFileSync(join(HERE, 'compose.lab182.yml'), 'utf8');
  const restore = compose.slice(compose.indexOf('lab-pg-restore:'), compose.indexOf('lab-governance:'));
  assert.match(restore, /entrypoint: \["\/bin\/sh", "-eu", "-c"\]/);
  assert.match(restore, /--no-owner --no-privileges --exit-on-error -d "\$\$PGDATABASE" \/backup\/current-20261225\.dump/);
  assert.match(restore, /PGPORT: "5432"/);
  assert.equal(restore.includes('LAB_PG_PASSWORD'), true);
  assert.equal(restore.includes('--no-owner --no-privileges --exit-on-error -d "$$PGDATABASE"'), true);
  const command = restore.slice(restore.indexOf('command:'));
  assert.equal(command.includes('PASSWORD'), false);
  assert.equal(command.includes('secret'), false);
  assert.equal(RESTORE_SHELL.includes('--no-owner --no-privileges --exit-on-error -d "$PGDATABASE"'), true);
});

test('D4 probe dry-run does not claim a measured restore', () => {
  const result = spawnSync(process.execPath, [join(HERE, 'isolated-pg-restore-probe.mjs')], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.runStatus, 'NOT RUN');
  assert.equal(payload.measured, false);
  assert.equal(payload.claim.notItem182Verified, true);
  assert.match(payload.plan.restoreShell, /-d "\$PGDATABASE"/);
});

test('D4 remote probe uses the fixed compose service and the A/C temporary project', () => {
  const script = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/isolated-pg-restore-remote-probe.sh');
  const plan = readRepo('docs/ops/item182-d4-isolated-pg-restore-probe-plan-20261227.md');
  for (const text of [script, plan]) {
    assert.match(text, /\/tmp\/eaagp-pgrestore-test-20261227/);
    assert.match(text, /eaagp-pgrestore-test-20261227/);
    assert.match(text, /docker compose/);
    assert.match(text, /--profile restore/);
    assert.match(text, /lab-pg-restore/);
    assert.match(text, /--no-owner --no-privileges --exit-on-error -d "\$\$PGDATABASE" \/backup\/current-20261225\.dump/);
    assert.equal(text.includes('eaagp-lab182-d4probe'), false);
    assert.equal(text.includes('/opt/eaagp'), true);
  }
  assert.match(script, /pull_policy: never/);
  assert.match(script, /down -v --remove-orphans/);
  assert.match(script, /sudo -k/);
  assert.equal(script.includes('ports:'), false);
});

test('D1 controlled docs supersede archive-name clashes and do not rewrite historical evidence', () => {
  const template = readRepo('docs/ops/item182-05c-archive-naming-freeze-template-20261227.md');
  const readme = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/README.md');
  assert.match(template, /evidence-YYYYMMDD/);
  assert.match(template, /06-g1-baseline-pre-\*/);
  assert.match(template, /不得再使用 `06-g1-baseline-pre-\*`/);
  assert.match(template, /后续新窗口 PASS 证据再使用/);
  assert.match(template, /rm -rf \/tmp\/eaagp-lab182\*/);
  assert.match(template, /10-baseline-post-YYYYMMDD/);
  assert.match(readme, /item182-05c-archive-naming-freeze-template-20261227\.md/);
  for (const rel of [
    '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/README.md',
    'docs/ops/item182-external-lab-plan-20261225.md',
    'docs/ops/item182-external-lab-acceptance-matrix-20261225.md',
  ]) {
    const text = readRepo(rel);
    assert.equal(text.includes('后续新窗口 PASS 证据再使用'), false, rel);
  }
});

const D6_CLIENT_URL_FILES = [
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/run-item182-external-lab.mjs',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/baseline-prod-readonly.mjs',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/env.lab182.example',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/node-agent.config.env.example',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/README.md',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/compose.lab182.yml',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/Caddyfile.lab182',
  'docs/ops/item182-external-lab-plan-20261225.md',
  'docs/ops/item182-external-lab-acceptance-matrix-20261225.md',
  'docs/ops/item182-05c-archive-naming-freeze-template-20261227.md',
  'docs/ops/item182-d4-isolated-pg-restore-probe-plan-20261227.md',
  'docs/ops/README.md',
];

test('D6 active LAB client URLs use localhost and keep Caddy client_auth', () => {
  for (const rel of D6_CLIENT_URL_FILES) {
    assert.equal(readRepo(rel).includes('https://127.0.0.1'), false, rel);
  }
  const runner = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/run-item182-external-lab.mjs');
  const preflight = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs');
  const caddy = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/Caddyfile.lab182');
  const envExample = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/env.lab182.example');
  const nodeConfig = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/node-agent.config.env.example');
  const readme = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/README.md');
  const compose = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/compose.lab182.yml');
  const baseline = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/baseline-prod-readonly.mjs');
  assert.match(envExample, /^LAB_CADDY_HOST=localhost$/m);
  assert.match(nodeConfig, /^CONTROL_PLANE=https:\/\/localhost:__LAB_CADDY_PORT__$/m);
  assert.match(readme, /https:\/\/localhost:14433\/healthz/);
  assert.match(caddy, /client_auth\s*\{/);
  assert.match(caddy, /mode request/);
  assert.match(caddy, /trust_pool file/);
  assert.equal(/strict_sni_host\s+off/i.test(caddy), false);
  assert.equal(/tls_insecure_skip_verify|insecure_skip_verify/i.test(caddy), false);
  assert.match(preflight, /controlPlaneSniLocalhost/);
  assert.match(preflight, /serverSan\.includes\('DNS:localhost'\)/);
  assert.match(preflight, /strictSniHostKept/);
  assert.match(runner, /export function labCaddyOrigin/);
  assert.match(runner, /host: '127\.0\.0\.1'/);
  assert.match(compose, /127\.0\.0\.1:\$\{LAB_CADDY_PORT:-14433\}:14433/);
  assert.match(compose, /127\.0\.0\.1:\$\{LAB_PG_PORT:-15432\}:5432/);
  assert.match(compose, /AUTH_REDIRECT_URI: https:\/\/localhost:/);
  assert.match(compose, /NATS_URL: nats:\/\/127\.0\.0\.1:4222/);
  assert.match(baseline, /http:\/\/127\.0\.0\.1:8080\/healthz/);
  assert.equal(labCaddyOrigin({ LAB_CADDY_PORT: '14433', LAB_CADDY_HOST: 'localhost' }), 'https://localhost:14433');
  assert.equal(labCaddyOrigin({ LAB_CADDY_PORT: 14433 }), 'https://localhost:14433');
  assert.throws(() => labCaddyOrigin({ LAB_CADDY_PORT: 14433, LAB_CADDY_HOST: '127.0.0.1' }), /localhost/);
});

function opensslAvailable() {
  const probe = spawnSync('openssl', ['version'], { encoding: 'utf8' });
  return probe.status === 0;
}

function openssl(args, cwd) {
  const result = spawnSync('openssl', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `openssl ${args[0]} failed`);
  }
}

function writeExt(dir, name, body) {
  writeFileSync(join(dir, name), body);
}

function httpsStatus(url, options) {
  return new Promise((resolveStatus, rejectStatus) => {
    const requestOptions = {
      method: 'GET',
      family: 4,
      rejectUnauthorized: true,
      ca: options.ca,
      timeout: 5000,
    };
    if (options.cert) requestOptions.cert = options.cert;
    if (options.key) requestOptions.key = options.key;
    if (options.servername) requestOptions.servername = options.servername;
    if (options.headers) requestOptions.headers = options.headers;
    const req = https.request(url, requestOptions, (res) => {
      res.resume();
      res.on('end', () => resolveStatus(res.statusCode ?? 0));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', rejectStatus);
    req.end();
  });
}

test('D6 simulated strict SNI-Host returns 421 for an IP literal and 200 for localhost mTLS', { timeout: 30_000 }, async (t) => {
  if (!opensslAvailable()) {
    if (process.env.GITHUB_ACTIONS === 'true') {
      assert.fail('openssl is required on CI so the D6 SNI test actually runs');
    }
    t.skip('openssl is not on PATH');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'item182-d6-'));
  let server;
  try {
    openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '1', '-subj', '/CN=EAAGP LAB 182 CA/O=EAAGP-LAB-182'], dir);
    openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=lab-caddy.lab182/O=EAAGP-LAB-182'], dir);
    writeExt(dir, 'server.ext', 'subjectAltName=DNS:localhost,DNS:lab-caddy,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
    openssl(['x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'server.pem', '-days', '1', '-extfile', 'server.ext'], dir);
    openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'client.key', '-out', 'client.csr', '-subj', '/CN=node.lab.182/O=EAAGP-LAB-182'], dir);
    writeExt(dir, 'client.ext', 'subjectAltName=DNS:node.lab.182\nextendedKeyUsage=clientAuth\n');
    openssl(['x509', '-req', '-in', 'client.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'client.pem', '-days', '1', '-extfile', 'client.ext'], dir);
    openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'other-ca.key', '-out', 'other-ca.pem', '-days', '1', '-subj', '/CN=OTHER CA'], dir);
    openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'other.key', '-out', 'other.csr', '-subj', '/CN=other'], dir);
    writeExt(dir, 'other.ext', 'extendedKeyUsage=clientAuth\n');
    openssl(['x509', '-req', '-in', 'other.csr', '-CA', 'other-ca.pem', '-CAkey', 'other-ca.key', '-CAcreateserial', '-out', 'other.pem', '-days', '1', '-extfile', 'other.ext'], dir);

    const ca = readFileSync(join(dir, 'ca.pem'));
    const serverCert = new X509Certificate(readFileSync(join(dir, 'server.pem')));
    assert.match(serverCert.subjectAltName ?? '', /DNS:localhost/);
    const clientCert = readFileSync(join(dir, 'client.pem'));
    const clientKey = readFileSync(join(dir, 'client.key'));
    const otherCert = readFileSync(join(dir, 'other.pem'));
    const otherKey = readFileSync(join(dir, 'other.key'));

    server = https.createServer({
      cert: readFileSync(join(dir, 'server.pem')),
      key: readFileSync(join(dir, 'server.key')),
      ca,
      requestCert: true,
      rejectUnauthorized: false,
    }, (req, res) => {
      const sni = String(req.socket.servername || '').toLowerCase();
      const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
      if (sni !== 'localhost' || host !== 'localhost') {
        res.writeHead(421);
        res.end();
        return;
      }
      if (req.socket.authorized !== true) {
        res.writeHead(401);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"ok"}');
    });
    const port = await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(0, '127.0.0.1', () => resolveListen(server.address().port));
    });
    const client = { ca, cert: clientCert, key: clientKey };
    assert.equal(await httpsStatus(`https://127.0.0.1:${port}/healthz`, { ca }), 421);
    assert.equal(await httpsStatus(`https://localhost:${port}/healthz`, client), 200);
    assert.equal(await httpsStatus(`https://localhost:${port}/healthz`, { ca }), 401);
    assert.equal(await httpsStatus(`https://localhost:${port}/healthz`, { ca, cert: otherCert, key: otherKey }), 401);
    await assert.rejects(
      () => httpsStatus(`https://localhost:${port}/healthz`, { ...client, servername: 'not-localhost' }),
      (error) => error.code === 'ERR_TLS_CERT_ALTNAME_INVALID',
    );
  } finally {
    if (server) await new Promise((resolveClose) => server.close(resolveClose));
    rmSync(dir, { recursive: true, force: true });
  }
});

const LAB_FINGERPRINT = Array.from({ length: 32 }, (_, index) => (index + 1).toString(16).padStart(2, '0')).join(':').toUpperCase();

function actor() {
  return {
    runtimeIdentity: 'runtime:node:node.lab.182',
    tenantId: 'tenant-a',
    sessionId: 'ses-1',
    taskId: 'task-1',
    grantId: 'grant-1',
    delegatedBy: null,
  };
}

function caseEvidence(decisions, extra = {}) {
  return {
    authorizationDecisions: decisions,
    session: { status: extra.sessionStatus ?? 'READY' },
    lease: { status: extra.leaseStatus ?? 'ACTIVE' },
    runs: [{
      status: extra.runStatus ?? 'RUNNING',
      result: extra.result ?? null,
      role_package_digest: 'digest-role',
      artifact_digest: 'digest-artifact',
      assembly_digest: 'digest-assembly',
    }],
    counts: { succeededToolInvocations: extra.succeeded ?? 1 },
    erpAuditEvents: extra.erpAuditEvents ?? [],
    authzLog: extra.authzLog ?? [],
    outboxEvents: extra.outboxEvents ?? [],
  };
}

function coldErpStatus(overrides = {}) {
  return {
    adapterMode: 'real',
    backend: null,
    writeBackend: null,
    sshHostKeyPinned: null,
    mockAllowed: true,
    production: false,
    deploymentEnv: 'lab',
    runtime: 'not_initialized',
    ...overrides,
  };
}

function warmErpStatus(overrides = {}) {
  return {
    adapterMode: 'real',
    backend: 'oracle-db',
    writeBackend: 'ssh-program',
    sshHostKeyPinned: false,
    mockAllowed: true,
    production: false,
    deploymentEnv: 'lab',
    runtime: 'initialized',
    ...overrides,
  };
}

test('D7 redact keeps authorizationDecisions usable and removes credential values', () => {
  const original = {
    authorization: 'Bearer fixture-token',
    authorizationDecisions: [
      { id: 'd1', decision: 'DENY', reason: 'NO_MATCHING_POLICY', action: 'qms.tool.invoke' },
      {
        id: 'd2',
        decision: 'PERMIT',
        reason: 'ALLOW',
        action: 'erp.tool.invoke',
        token: 'fixture-token-value',
        environment: { runtimeActor: actor(), nonce: 'fixture-nonce' },
      },
    ],
    nested: { password: 'fixture-password', note: 'visible-note', cookie: 'fixture-cookie' },
    privateKey: 'fixture-private-key-material',
    authorizationDecisionId: 'dec-keep',
    authorizationObject: { grantId: 'grant-1', secret: 'fixture-secret' },
    erpSshSecretPresent: false,
    erpSshSecretPresentTrue: true,
  };
  const withStringSecretFlag = { erpSshSecretPresent: 'fixture-ssh-secret-value' };
  const withHeaderObject = {
    ...original,
    authorization: { grantId: 'grant-1', token: 'fixture-token-value' },
  };
  const redacted = redact(original);
  const redactedStringFlag = redact(withStringSecretFlag);
  const headerObject = redact(withHeaderObject);
  assert.equal(redacted.erpSshSecretPresent, false);
  assert.equal(redact({ erpSshSecretPresent: true }).erpSshSecretPresent, true);
  assert.equal(redactedStringFlag.erpSshSecretPresent, '[REDACTED]');
  assert.equal(original.authorizationDecisions[1].token, 'fixture-token-value');
  assert.equal(original.nested.password, 'fixture-password');
  assert.equal(typeof redacted.authorizationDecisions.some, 'function');
  assert.equal(redacted.authorizationDecisions.find((row) => row.decision === 'PERMIT').id, 'd2');
  assert.equal(redacted.authorizationDecisions.at(-1).decision, 'PERMIT');
  assert.equal(redacted.authorizationDecisions[1].token, '[REDACTED]');
  assert.equal(redacted.authorizationDecisions[1].environment.nonce, '[REDACTED]');
  assert.deepEqual(redacted.authorizationDecisions[1].environment.runtimeActor, actor());
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.nested.password, '[REDACTED]');
  assert.equal(redacted.nested.cookie, '[REDACTED]');
  assert.equal(redacted.nested.note, 'visible-note');
  assert.equal(redacted.privateKey, '[REDACTED]');
  assert.equal(redacted.authorizationDecisionId, 'dec-keep');
  assert.equal(redacted.authorizationObject.grantId, 'grant-1');
  assert.equal(redacted.authorizationObject.secret, '[REDACTED]');
  assert.equal(headerObject.authorization.grantId, 'grant-1');
  assert.equal(headerObject.authorization.token, '[REDACTED]');
  const serialized = JSON.stringify(redacted);
  for (const leaked of ['fixture-token', 'fixture-token-value', 'fixture-password', 'fixture-cookie', 'fixture-private-key-material', 'fixture-nonce', 'fixture-secret']) {
    assert.equal(serialized.includes(leaked), false, leaked);
  }
  const judged = evaluateP2({
    listStatus: 200,
    listContainsQmsTool: true,
    summary: { httpStatus: 200, isError: false, adapterMode: 'mysql', fixture: null, itemCount: 2 },
    evidence: redact({
      ...caseEvidence(original.authorizationDecisions, { runStatus: 'RUNNING', succeeded: 1 }),
      authorization: 'Bearer fixture-token',
    }),
  });
  assert.equal(judged.ok, true);
  assert.throws(() => evaluateN2({
    removedCount: 5,
    qmsSummary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
    erpSummary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
    evidence: { authorizationDecisions: '[REDACTED]' },
  }), /authorizationDecisions/);
});

test('D8 and matrix assertions cover the 13 executable cases, pass and fail', () => {
  const cold = evaluateP0({
    healthStatus: 200,
    erpHttpStatus: 200,
    erpBody: coldErpStatus(),
    qmsHttpStatus: 200,
    qmsBody: { adapterMode: 'mysql', fixture: null, readOnly: null },
  });
  assert.equal(cold.ok, true);
  assert.equal(cold.erp.shape, 'not_initialized');
  const warm = evaluateP0({
    healthStatus: 200,
    erpHttpStatus: 200,
    erpBody: warmErpStatus(),
    qmsHttpStatus: 200,
    qmsBody: { adapterMode: 'mysql', fixture: null },
  });
  assert.equal(warm.ok, true);
  assert.equal(evaluateP0({
    healthStatus: 200, erpHttpStatus: 200, erpBody: coldErpStatus({ adapterMode: 'mock' }), qmsHttpStatus: 200, qmsBody: { adapterMode: 'mysql', fixture: null },
  }).ok, false);
  assert.equal(evaluateP0({
    healthStatus: 200, erpHttpStatus: 200, erpBody: coldErpStatus({ production: true }), qmsHttpStatus: 200, qmsBody: { adapterMode: 'mysql', fixture: null },
  }).ok, false);
  assert.equal(evaluateP0({
    healthStatus: 200, erpHttpStatus: 200, erpBody: coldErpStatus({ deploymentEnv: 'production' }), qmsHttpStatus: 200, qmsBody: { adapterMode: 'mysql', fixture: null },
  }).ok, false);
  assert.equal(evaluateP0({
    healthStatus: 200, erpHttpStatus: 200, erpBody: coldErpStatus({ backend: 'oracle-db' }), qmsHttpStatus: 200, qmsBody: { adapterMode: 'mysql', fixture: null },
  }).ok, false);
  assert.equal(evaluateP0({
    healthStatus: 200, erpHttpStatus: 200, erpBody: warmErpStatus({ writeBackend: 'db-update' }), qmsHttpStatus: 200, qmsBody: { adapterMode: 'mysql', fixture: null },
  }).ok, false);
  assert.equal(evaluateP0({
    healthStatus: 500, erpHttpStatus: 200, erpBody: coldErpStatus(), qmsHttpStatus: 200, qmsBody: { adapterMode: 'mysql', fixture: null },
  }).ok, false);
  assert.equal(evaluateP0({
    healthStatus: 200, erpHttpStatus: 200, erpBody: coldErpStatus(), qmsHttpStatus: 200, qmsBody: { adapterMode: 'mock', fixture: 'qms-quality-records' },
  }).ok, false);

  const claims = { scope: ['qms.tool.invoke', 'erp.tool.invoke', 'mkt.session.read'], tenantId: 'tenant-a', nodeId: 'node.lab.182' };
  assert.equal(evaluateP1({
    ritOk: true, claims, tenantId: 'tenant-a', nodeId: 'node.lab.182', ritIssueAudit: { action: 'runtime.identity.issue' }, ritHeartbeatAudit: { action: 'runtime.node.heartbeat' }, heartbeatStatus: 200,
  }).ok, true);
  assert.equal(evaluateP1({
    ritOk: true, claims: { ...claims, scope: ['qms.tool.invoke'] }, tenantId: 'tenant-a', nodeId: 'node.lab.182', ritIssueAudit: {}, ritHeartbeatAudit: {}, heartbeatStatus: 200,
  }).ok, false);

  const qmsSummary = { httpStatus: 200, isError: false, adapterMode: 'mysql', fixture: null, itemCount: 1 };
  assert.equal(evaluateP2({
    listStatus: 200, listContainsQmsTool: true, summary: qmsSummary,
    evidence: caseEvidence([{ decision: 'PERMIT' }]),
  }).ok, true);
  assert.equal(evaluateP2({
    listStatus: 200, listContainsQmsTool: true, summary: { ...qmsSummary, adapterMode: 'mock' },
    evidence: caseEvidence([{ decision: 'PERMIT' }]),
  }).ok, false);

  const summaries = {
    queryWorkOrder: { httpStatus: 200, isError: false, adapterMode: 'real', fixture: null },
    queryWorkOrderMaterials: { isError: false },
    queryInventoryAvailability: { isError: false },
    checkKitting: { isError: false, adapterMode: 'real' },
  };
  const p3 = caseEvidence([
    { decision: 'PERMIT', action: 'erp.tool.invoke', environment: { runtimeActor: actor() } },
  ], { erpAuditEvents: [{ event_type: 'erp.query_work_order', outcome: 'SUCCEEDED', adapter_mode: 'real' }] });
  assert.equal(evaluateP3({ summaries, evidence: p3 }).ok, true);
  assert.equal(evaluateP3({
    summaries, evidence: caseEvidence([{ decision: 'PERMIT', action: 'erp.tool.invoke', environment: {} }], { erpAuditEvents: p3.erpAuditEvents }),
  }).ok, false);

  const p4 = caseEvidence([{ decision: 'PERMIT' }], {
    erpAuditEvents: [{ event_type: 'erp.query_work_order', outcome: 'FAILED', reason_code: 'ERP_NOT_FOUND' }],
  });
  assert.equal(evaluateP4({
    summary: { httpStatus: 200, isError: true, errorCode: 'ERP_NOT_FOUND', adapterMode: 'real' }, evidence: p4,
  }).ok, true);
  assert.equal(evaluateP4({
    summary: { httpStatus: 200, isError: true, errorCode: 'ERP_TIMEOUT', adapterMode: 'real' }, evidence: p4,
  }).ok, false);

  const held = caseEvidence([], { succeeded: 0 });
  assert.equal(evaluateN1({
    qmsStatus: 403, qmsSummary: { isError: true }, erpStatus: 200, erpSummary: { isError: true }, evidence: held,
  }).ok, true);
  assert.equal(evaluateN1({
    qmsStatus: 200, qmsSummary: { isError: false }, erpStatus: 200, erpSummary: { isError: false }, evidence: caseEvidence([], { succeeded: 1 }),
  }).ok, false);

  const deniedBoth = caseEvidence([
    { decision: 'DENY', reason: 'NO_MATCHING_POLICY', action: 'qms.tool.invoke' },
    { decision: 'DENY', reason: 'NO_MATCHING_POLICY', action: 'erp.tool.invoke' },
  ], { succeeded: 0 });
  assert.equal(evaluateN2({
    removedCount: 5,
    qmsSummary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
    erpSummary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
    evidence: deniedBoth,
  }).ok, true);
  assert.equal(evaluateN2({
    removedCount: 1,
    qmsSummary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
    erpSummary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
    evidence: deniedBoth,
  }).ok, false);

  assert.equal(evaluateN3({
    summary: { isError: true },
    evidence: caseEvidence([{ decision: 'DENY', reason: 'GRANT_SUBJECT_MISMATCH' }], { succeeded: 0 }),
  }).ok, true);
  assert.equal(evaluateN3({
    summary: { isError: false },
    evidence: caseEvidence([{ decision: 'PERMIT', reason: 'ALLOW' }], { succeeded: 1 }),
  }).ok, false);

  const stopped = caseEvidence([
    { decision: 'DENY', reason: 'GRANT_REVOKED', policy_id: 'pol.grant.stop' },
  ], {
    succeeded: 0,
    sessionStatus: 'TERMINATED',
    leaseStatus: 'REVOKED',
    runStatus: 'TERMINATION_REQUESTED',
    authzLog: [{ data_scope: 'SESSION_GRANT_DECISION_TERMINATED' }],
    outboxEvents: [{ event_type: 'market.session.terminated.v1' }],
  });
  assert.equal(evaluateN4({ revoked: { id: 'grant' }, summary: { isError: true }, after: stopped }).ok, true);
  assert.equal(evaluateN4({ revoked: null, summary: { isError: true }, after: stopped }).ok, false);
  assert.equal(evaluateN5({ summary: { isError: true }, after: caseEvidence([{ decision: 'DENY', reason: 'GRANT_EXPIRED' }], stopped) }).ok, false);
  const expired = caseEvidence([{ decision: 'DENY', reason: 'GRANT_EXPIRED' }], {
    succeeded: 0, sessionStatus: 'TERMINATED', leaseStatus: 'REVOKED', runStatus: 'TERMINATION_REQUESTED',
  });
  assert.equal(evaluateN5({ summary: { isError: true }, after: expired }).ok, true);

  const firstRun = caseEvidence([{ id: 'old', decision: 'PERMIT', reason: 'ALLOW' }], { succeeded: 1 });
  const afterEpoch = caseEvidence([{ id: 'old', decision: 'PERMIT', reason: 'ALLOW' }], { succeeded: 1 });
  const afterFresh = caseEvidence([{ id: 'old', decision: 'PERMIT', reason: 'ALLOW' }], { succeeded: 1 });
  assert.equal(evaluateN6({
    firstSummary: { isError: false },
    firstEvidence: firstRun,
    after: afterEpoch,
    afterFresh,
    replayStatus: 401,
    replaySummary: { isError: true },
    freshSummary: { isError: true },
    freshRespStatus: 409,
    epochDenyAudits: [{ reason_code: 'RUNTIME_IDENTITY_EPOCH_STALE' }],
  }).ok, true);
  const replayed = caseEvidence([
    { id: 'old', decision: 'PERMIT', reason: 'ALLOW' },
    { id: 'new', decision: 'PERMIT', reason: 'ALLOW' },
  ], { succeeded: 2 });
  assert.equal(evaluateN6({
    firstSummary: { isError: false },
    firstEvidence: firstRun,
    after: afterEpoch,
    afterFresh: replayed,
    replayStatus: 200,
    replaySummary: { isError: false },
    freshSummary: { isError: false },
    freshRespStatus: 200,
    epochDenyAudits: [],
  }).ok, false);

  assert.equal(evaluateN7({
    writePolicyCount: 0, writePermitCount: 0, writeAuditCount: 0, erpSshSecretPresent: false, sshEnvPresent: false, status: warmErpStatus(),
  }).ok, true);
  assert.equal(evaluateN7({
    writePolicyCount: 0, writePermitCount: 0, writeAuditCount: 0, erpSshSecretPresent: false, sshEnvPresent: false, status: coldErpStatus(),
  }).ok, false);
  assert.equal(evaluateN7({
    writePolicyCount: 1, writePermitCount: 0, writeAuditCount: 0, erpSshSecretPresent: false, sshEnvPresent: false, status: warmErpStatus(),
  }).ok, false);

  assert.equal(evaluateN9({
    removedCount: 1,
    summary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
    evidence: caseEvidence([{ decision: 'DENY', reason: 'NO_MATCHING_POLICY' }], { succeeded: 0 }),
  }).ok, true);
  assert.equal(evaluateN9({
    removedCount: 1,
    summary: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
    evidence: caseEvidence([
      { decision: 'DENY', reason: 'NO_MATCHING_POLICY' },
      { decision: 'PERMIT', reason: 'ALLOW' },
    ], { succeeded: 0 }),
  }).ok, false);
});

test('D9 prereg writes only the three isolated rows and runbook order puts it before node-agent', async () => {
  const input = {
    nodeId: 'node.lab.182',
    tenantId: 'tenant-a',
    nodeFingerprint: LAB_FINGERPRINT,
    instanceId: 'dsh.lab182.node.lab.182',
    resourceId: 'dshres.lab182.node.lab.182',
    host: '127.0.0.1',
    port: 15432,
    database: LAB_PG_DB_NAME,
    env: {},
  };
  const statements = preregStatements(input);
  assert.deepEqual(statements.map((item) => item.table), [...PREREG_TABLES]);
  assert.equal(statements[0].sql, NODE_UPSERT_SQL);
  assert.equal(statements[1].sql, RUNTIME_INSTANCE_UPSERT_SQL);
  assert.equal(statements[2].sql, FLT_DSH_RESOURCE_UPSERT_SQL);
  assert.match(statements[0].sql, /ON CONFLICT \(id\) DO UPDATE SET/);
  assert.match(statements[1].sql, /ON CONFLICT \(id\) DO UPDATE SET/);
  assert.match(statements[2].sql, /ON CONFLICT \(resource_id\) DO UPDATE SET/);
  assert.deepEqual(statements[0].params, ['node.lab.182', 'node.lab.182', 'tenant-a', LAB_FINGERPRINT]);
  assert.deepEqual(statements[1].params, ['dsh.lab182.node.lab.182', 'node.lab.182']);
  assert.equal(statements[2].params[4], ATTESTATION_DIGEST);
  assert.equal(statements[2].params[5], LAB_FINGERPRINT);
  assert.equal(JSON.stringify(statements).includes('ENROLLMENT_TOKEN'), false);
  for (const statement of statements) assert.equal(classifyPreregSql(statement.sql).kind, 'prereg-write');
  assert.throws(() => preregStatements({ ...input, host: '10.0.6.185' }), /127\.0\.0\.1/);
  assert.throws(() => preregStatements({ ...input, database: 'mfg' }), /mfg_governance_lab/);
  assert.throws(() => preregStatements({ ...input, enrollmentToken: 'present' }), /ENROLLMENT_TOKEN/);
  assert.deepEqual(guardPreregInvocation({ confirm: 'nope', env: {} }), ['LAB182_PREREG_CONFIRM is required']);
  assert.equal(guardPreregInvocation({
    confirm: PREREG_CONFIRM,
    envText: 'ENROLLMENT_TOKEN=present\n',
    env: {},
  }).some((item) => item.includes('ENROLLMENT_TOKEN')), true);

  const calls = [];
  const counts = Object.fromEntries(BASELINE_COUNT_TABLES.map((table) => [table, table === 'policy' ? 5 : 80]));
  const query = async (sql, params) => {
    calls.push({ sql, params });
    const classified = classifyPreregSql(sql);
    if (classified.kind === 'forbidden') throw new Error(`forbidden sql ${sql}`);
    if (classified.kind === 'read') {
      const table = /FROM ([a-z_]+)/i.exec(sql)[1];
      return { rows: [{ n: counts[table] }] };
    }
    return { rows: [{ id: params[0] }] };
  };
  const first = await applyLabNodePrereg(query, input);
  const second = await applyLabNodePrereg(query, input);
  assert.deepEqual(first.writes, [...PREREG_TABLES]);
  assert.deepEqual(first.before, first.after);
  assert.deepEqual(second.before, second.after);
  const writes = calls.filter((call) => classifyPreregSql(call.sql).kind === 'prereg-write');
  assert.equal(writes.length, 6);
  assert.equal(calls.some((call) => classifyPreregSql(call.sql).kind === 'forbidden'), false);

  const runner = readFileSync(join(HERE, 'run-item182-external-lab.mjs'), 'utf8');
  assert.match(runner, /preregStatements\(/);
  assert.equal(runner.includes('INSERT INTO node'), false);
  const readme = readRepo('.tasks/in-progress/ITEM-182-EXTERNAL-LAB/README.md');
  const matrix = readRepo('docs/ops/item182-external-lab-acceptance-matrix-20261225.md');
  const plan = readRepo('docs/ops/item182-external-lab-plan-20261225.md');
  const template = readRepo('docs/ops/item182-05c-archive-naming-freeze-template-20261227.md');
  for (const text of [readme, matrix, plan, template]) {
    const preregAt = text.indexOf('preregister-lab182-node.mjs');
    const agentAt = text.indexOf('node node-agent.mjs');
    assert.equal(preregAt >= 0 && agentAt > preregAt, true);
  }
});
