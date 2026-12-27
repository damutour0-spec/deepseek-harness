import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import {
  ABORTED_EXIT_CODE,
  completedMatrixExitCode,
  dryRunExitCode,
} from './run-item182-external-lab.mjs';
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
