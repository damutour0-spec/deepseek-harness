import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertDshVersion,
  evaluateDshVersion,
  loadDshVersionLock,
  parseDshVersionLock,
} from '../src/dsh-version-policy.ts';
import { registerGateway } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const loadedLock = loadDshVersionLock();

function makePool({ failAudit = false } = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, args = []) => {
      calls.push({ sql, args });
      if (sql.startsWith('INSERT INTO authz_log') && failAudit) throw new Error('audit unavailable');
      return { rows: [] };
    },
  };
}

async function makeApp(pool) {
  const app = Fastify({ logger: false });
  registerGateway(app, pool, {
    policy: normalizePolicy({ egress: { default: 'deny' }, mcp: { default: 'deny' } }),
    dshVersionLock: loadedLock,
  });
  await app.ready();
  return app;
}

test('version lock allows only the exact locked version', () => {
  assert.equal(evaluateDshVersion(loadedLock, loadedLock.lockedVersion).allowed, true);
  const other = loadedLock.lockedVersion === '0.2.1-rc.3' ? '0.2.2-rc.1' : '0.2.1-rc.3';
  const mismatch = evaluateDshVersion(loadedLock, other);
  assert.equal(mismatch.allowed, false);
  assert.equal(mismatch.reason, 'DSH_VERSION_MISMATCH');
  assert.equal(evaluateDshVersion(loadedLock, undefined).reason, 'DSH_VERSION_UNKNOWN');
  assert.throws(() => assertDshVersion(loadedLock, other), /DSH_VERSION_MISMATCH/);
  assert.doesNotThrow(() => assertDshVersion(loadedLock, loadedLock.lockedVersion));
});

test('lock file is the single source of truth and a lock change is picked up', () => {
  const loaded = loadDshVersionLock();
  assert.match(loaded.lockedVersion, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  assert.equal(loaded.upgradePolicy, 'EXACT_LOCK');
  assert.equal(evaluateDshVersion(loaded, loaded.lockedVersion).allowed, true);

  const dir = mkdtempSync(join(tmpdir(), 'dsh-version-lock-'));
  const file = join(dir, 'dsh-version.lock');
  try {
    writeFileSync(file, JSON.stringify({
      lockedVersion: '0.2.2-rc.1',
      upgradePolicy: 'EXACT_LOCK',
      regressionRequired: true,
      note: 'test only',
    }));
    const changed = loadDshVersionLock({ DSH_VERSION_LOCK_FILE: file });
    assert.equal(changed.lockedVersion, '0.2.2-rc.1');
    assert.equal(evaluateDshVersion(changed, '0.2.1-rc.3').allowed, false);
    assert.equal(evaluateDshVersion(changed, '0.2.2-rc.1').allowed, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('node-agent locked runtime versions match the GW lock file', () => {
  const loaded = loadDshVersionLock();
  // config.env / resident.env are gitignored runtime files; CI must assert the tracked examples.
  for (const file of ['../../node-agent/config.env.example', '../../node-agent/resident.env.example']) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    const match = /^DSH_RUNTIME_VERSION=(.+)$/m.exec(text);
    assert.ok(match, `${file} must declare DSH_RUNTIME_VERSION`);
    assert.equal(
      match[1].trim(),
      loaded.lockedVersion,
      `${file} DSH_RUNTIME_VERSION must equal governance/config/dsh-version.lock (${loaded.lockedVersion}); ` +
        'update both only with explicit TC-SEC-03 approval and rerun upgrade regression',
    );
  }
});

test('Docker runtime stage includes the version lock config (P1-2)', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  const stages = dockerfile.split(/^FROM /m);
  const runtimeStage = stages[stages.length - 1];
  assert.match(
    runtimeStage,
    /COPY\s+--from=build\s+\/app\/config\s+\.\/config/,
    'runtime Docker stage must COPY --from=build /app/config ./config so dsh-version.lock is readable at startup',
  );
});

test('gateway version policy exposes lock and rejects mismatched DSH with audit', async () => {
  const pool = makePool();
  const app = await makeApp(pool);
  const locked = loadedLock.lockedVersion;
  const other = locked === '0.2.1-rc.3' ? '0.2.2-rc.1' : '0.2.1-rc.3';
  try {
    const policy = await app.inject({ method: 'GET', url: '/gateway/version-policy' });
    assert.equal(policy.statusCode, 200);
    assert.equal(policy.json().lockedVersion, locked);

    const allowed = await app.inject({
      method: 'POST', url: '/gateway/version/check',
      payload: { version: locked, resourceId: 'dsh_qms_01' },
    });
    assert.equal(allowed.statusCode, 200, allowed.body);
    assert.equal(allowed.json().allowed, true);

    const mismatch = await app.inject({
      method: 'POST', url: '/gateway/version/check',
      payload: { version: other, resourceId: 'dsh_qms_01' },
    });
    assert.equal(mismatch.statusCode, 409);
    assert.equal(mismatch.json().error.code, 'DSH_VERSION_MISMATCH');
    assert.equal(mismatch.json().lockedVersion, locked);

    const missing = await app.inject({ method: 'POST', url: '/gateway/version/check', payload: {} });
    assert.equal(missing.statusCode, 400);
    assert.equal(missing.json().error.code, 'DSH_VERSION_UNKNOWN');

    const audits = pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authz_log'));
    assert.equal(audits.length, 3);
    assert.equal(audits[0].args[2], 'gateway.dsh-version');
    assert.equal(audits[0].args[4], true);
    assert.equal(audits[1].args[4], false);
  } finally { await app.close(); }
});

test('version check fails closed when audit persistence fails', async () => {
  const pool = makePool({ failAudit: true });
  const app = await makeApp(pool);
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/version/check',
      payload: { version: loadedLock.lockedVersion },
    });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().error.code, 'GATEWAY_AUDIT_UNAVAILABLE');
  } finally { await app.close(); }
});
