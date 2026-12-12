// EAAGP-C2-LEASE / C2-3（task-14）：node-agent 执行期 Lease 续租（单飞 / 失败不退出 / 宽限重试）。
//
// 真实性边界：本文件用注入的 request/now 夹具验证节点侧编排（单飞、退避、终止类停止、
// fire-and-forget），不连接治理面、不验证 mTLS 或真实签名；生产传输由
// node-agent.mjs → transport.mjs（mTLS）提供。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createLeaseRenewalManager,
  LEASE_RENEW_TERMINAL_CODES,
  shouldRenewLease,
} from '../node-agent.mjs';
import { RESOURCE_ID, TENANT_ID, createSessionFixture } from './session-fixtures.mjs';

const quietLogger = { log() {}, warn() {}, error() {} };
const BASE = 1_700_000_000_000;
const iso = (ms) => new Date(ms).toISOString();
const fixture = createSessionFixture();

function signedLeaseManifest(sessionId = 'ses.node.1', overrides = {}) {
  return fixture.signManifest({
    ...fixture.manifest,
    sessionId,
    lease: {
      ...fixture.manifest.lease,
      leaseId: 'lease.node.1',
      issuedAt: iso(BASE - 240_000),
      expiresAt: iso(BASE + 60_000),
      renewAfter: iso(BASE - 60_000),
      sequence: 1,
      ...(overrides.lease ?? {}),
    },
    ...overrides.body,
  });
}

const verifiedBinding = () => ({
  trustedKeys: fixture.trustedSessionKeys,
  resourceId: RESOURCE_ID,
  tenantId: TENANT_ID,
});

function leaseInput(overrides = {}) {
  return {
    leaseId: 'lease.node.1',
    sessionId: 'ses.node.1',
    sequence: 1,
    leaseGeneration: 7,
    status: 'ACTIVE',
    issuedAt: iso(BASE - 240_000),
    expiresAt: iso(BASE + 60_000),
    renewAfter: iso(BASE - 60_000),
    lastRenewedAt: null,
    renewalGraceUntil: null,
    ...overrides,
  };
}

function successPayload(sequence = 2) {
  return {
    leaseId: 'lease.node.1',
    sessionId: 'ses.node.1',
    status: 'ACTIVE',
    sequence,
    leaseGeneration: 7,
    issuedAt: iso(BASE),
    renewAfter: iso(BASE + 200_000),
    leaseExpiresAt: iso(BASE + 300_000),
    lastRenewedAt: iso(BASE),
    renewalGraceUntil: null,
  };
}

test('renew_after 达到才续租；未知 renewAfter 立即检查一次', () => {
  assert.equal(shouldRenewLease({ now: BASE, renewAfterMs: BASE + 1 }), false);
  assert.equal(shouldRenewLease({ now: BASE, renewAfterMs: BASE }), true);
  assert.equal(shouldRenewLease({ now: BASE, renewAfterMs: BASE - 1 }), true);
  assert.equal(shouldRenewLease({ now: BASE, renewAfterMs: NaN }), true);
  assert.equal(shouldRenewLease({ now: NaN, renewAfterMs: BASE }), false);
});

test('单飞：并发触发同一 Lease 只发一次续租请求，且不重复递增 sequence', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const request = async () => {
    calls += 1;
    await gate;
    return { ok: true, status: 200, json: async () => successPayload() };
  };
  const manager = createLeaseRenewalManager({ request, control: 'http://control/api/v1', now: () => BASE, logger: quietLogger });
  manager.track(leaseInput(), 'ses.node.1');

  const first = manager.renew('lease.node.1');
  const second = manager.renew('lease.node.1');
  const ticking = manager.tick();
  assert.equal(calls, 1, 'concurrent renew/tick must be coalesced into one in-flight request');
  release();

  const [a, b] = await Promise.all([first, second]);
  const ticked = await ticking;
  assert.equal(calls, 1, 'single-flight must issue exactly one HTTP request');
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(ticked.renewed, 1);
  const state = manager.stateOf('lease.node.1');
  assert.equal(state.sequence, 2);
  assert.equal(state.leaseGeneration, 7, 'normal renewal must NOT increment generation');
  assert.equal(state.retries, 0);
  assert.equal(state.lastError, null);
  assert.ok(state.renewAfterMs > BASE);

  // 续租成功后的下一个 tick 未到 renew_after：不得重复请求。
  await manager.tick();
  assert.equal(calls, 1);
});

test('失败不退出：网络失败只进入退避 + 本地宽限，tick 正常 resolve', async () => {
  let calls = 0;
  const request = async () => {
    calls += 1;
    const error = new Error('control plane unreachable');
    error.code = 'ECONNRESET';
    throw error;
  };
  const manager = createLeaseRenewalManager({ request, control: 'http://control/api/v1', now: () => BASE, logger: quietLogger, graceMs: 60_000 });
  manager.track(leaseInput(), 'ses.node.1');

  const result = await manager.tick();
  assert.equal(result.checked, 1);
  assert.equal(calls, 1);
  const state = manager.stateOf('lease.node.1');
  assert.equal(state.stopped, false, 'a transient failure must not stop renewal permanently');
  assert.equal(state.retries, 1);
  assert.ok(state.localGraceUntilMs >= BASE, 'local grace must be recorded');
  assert.ok(state.nextAttemptAtMs > BASE, 'retry must be scheduled with backoff');

  // 退避窗口内不再发请求（避免每个周期都打控制面）。
  await manager.tick();
  assert.equal(calls, 1);
});

test('503 LEASE_RENEW_UNAVAILABLE 视为可重试：继续宽限重试，不停止', async () => {
  let calls = 0;
  const request = async () => {
    calls += 1;
    return { ok: false, status: 503, json: async () => ({ error: { code: 'LEASE_RENEW_UNAVAILABLE' } }) };
  };
  const manager = createLeaseRenewalManager({ request, control: 'http://control/api/v1', now: () => BASE, logger: quietLogger });
  manager.track(leaseInput(), 'ses.node.1');

  await manager.tick();
  const state = manager.stateOf('lease.node.1');
  assert.equal(calls, 1);
  assert.equal(state.stopped, false);
  assert.equal(state.lastError, 'LEASE_RENEW_UNAVAILABLE');
  assert.ok(state.localGraceUntilMs !== null);
});

test('终止类错误（LEASE_GENERATION_STALE）停止续租且不抛错；后续 tick 不再请求', async () => {
  let calls = 0;
  const request = async () => {
    calls += 1;
    return { ok: false, status: 409, json: async () => ({ error: { code: 'LEASE_GENERATION_STALE' } }) };
  };
  const manager = createLeaseRenewalManager({ request, control: 'http://control/api/v1', now: () => BASE, logger: quietLogger });
  manager.track(leaseInput(), 'ses.node.1');

  const result = await manager.tick();
  assert.deepEqual(result, { checked: 1, renewed: 1 });
  assert.equal(calls, 1);
  const state = manager.stateOf('lease.node.1');
  assert.equal(state.stopped, true);
  assert.equal(state.lastError, 'LEASE_GENERATION_STALE');
  assert.ok(LEASE_RENEW_TERMINAL_CODES.includes('LEASE_GENERATION_STALE'));

  await manager.tick();
  assert.equal(calls, 1, 'stopped lease must never be renewed again');
});

test('pulse：RUNNING 任务发现失败也不 reject（fire-and-forget）', async () => {
  const request = async (url) => {
    if (String(url).includes('/task-runs')) {
      const error = new Error('task list unavailable');
      error.code = 'ETIMEDOUT';
      throw error;
    }
    throw new Error(`unexpected ${url}`);
  };
  const manager = createLeaseRenewalManager({ request, control: 'http://control/api/v1', instanceId: 'dsh.node.1', now: () => BASE, logger: quietLogger });
  const result = await manager.pulse();
  assert.deepEqual(result, { checked: 0, renewed: 0 });
});

test('pulse：从 RUNNING 任务所属会话经 E-02 发现 Lease（外层 lease 绑定已验签 Manifest）并按 generation 续租', async () => {
  const requested = [];
  const manifest = signedLeaseManifest();
  const request = async (url, init = {}) => {
    requested.push({ url: String(url), method: init.method });
    if (String(url).includes('/task-runs')) {
      return {
        ok: true, status: 200,
        json: async () => ({ items: [{ id: 'run.node.1', status: 'RUNNING', session_id: 'ses.node.1' }] }),
      };
    }
    if (String(url).includes('/manifest')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          manifest,
          session: {
            sessionId: 'ses.node.1',
            lease: {
              leaseId: 'lease.node.1', nonce: manifest.lease.nonce, sequence: 1, leaseGeneration: 7, status: 'ACTIVE',
              issuedAt: iso(BASE - 240_000), expiresAt: iso(BASE + 60_000), renewAfter: iso(BASE - 60_000),
            },
          },
        }),
      };
    }
    return { ok: true, status: 200, json: async () => successPayload() };
  };
  const manager = createLeaseRenewalManager({
    request, control: 'http://control/api/v1', instanceId: 'dsh.node.1', now: () => BASE, logger: quietLogger,
    ...verifiedBinding(),
  });
  const result = await manager.pulse();
  assert.deepEqual(result, { checked: 1, renewed: 1 });
  assert.equal(manager.stateOf('lease.node.1').sequence, 2);
  assert.equal(manager.stateOf('lease.node.1').leaseGeneration, 7);
  const renewalCall = requested.find((item) => item.method === 'POST');
  assert.match(renewalCall.url, /\/market\/sessions\/ses\.node\.1\/lease\/renew$/);
});

test('E-02 签名 Manifest 的 lease 窗口是签发快照：活 Lease 已续租时仍可绑定并续租', async () => {
  const requested = [];
  // 签名里记录的是首次签发窗口（相对 BASE 已过期），活 Lease 已由服务端续租。
  const manifest = fixture.signManifest({
    ...fixture.manifest,
    sessionId: 'ses.node.1',
    lease: {
      ...fixture.manifest.lease,
      leaseId: 'lease.node.1',
      issuedAt: iso(BASE - 600_000),
      expiresAt: iso(BASE - 300_000),
      renewAfter: iso(BASE - 480_000),
      sequence: 1,
    },
  });
  const request = async (url, init = {}) => {
    requested.push({ url: String(url), method: init.method });
    if (String(url).includes('/task-runs')) {
      return {
        ok: true, status: 200,
        json: async () => ({ items: [{ id: 'run.node.1', status: 'RUNNING', session_id: 'ses.node.1' }] }),
      };
    }
    if (String(url).includes('/manifest')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          manifest,
          session: {
            sessionId: 'ses.node.1',
            lease: {
              leaseId: 'lease.node.1', nonce: manifest.lease.nonce, sequence: 4, leaseGeneration: 7, status: 'ACTIVE',
              issuedAt: iso(BASE - 240_000), expiresAt: iso(BASE + 60_000), renewAfter: iso(BASE - 60_000),
            },
          },
        }),
      };
    }
    return { ok: true, status: 200, json: async () => successPayload(5) };
  };
  const manager = createLeaseRenewalManager({
    request, control: 'http://control/api/v1', instanceId: 'dsh.node.1', now: () => BASE, logger: quietLogger,
    ...verifiedBinding(),
  });
  const result = await manager.pulse();
  assert.deepEqual(result, { checked: 1, renewed: 1 });
  assert.equal(manager.stateOf('lease.node.1').sequence, 5);
});

test('E-02 外层 lease 与签名 Manifest 不一致：不登记、不续租（fail-closed）', async () => {
  const warnings = [];
  const requested = [];
  const manifest = signedLeaseManifest();
  const request = async (url, init = {}) => {
    requested.push({ url: String(url), method: init.method });
    if (String(url).includes('/task-runs')) {
      return {
        ok: true, status: 200,
        json: async () => ({ items: [{ id: 'run.node.1', status: 'RUNNING', session_id: 'ses.node.1' }] }),
      };
    }
    if (String(url).includes('/manifest')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          manifest,
          session: {
            sessionId: 'ses.node.1',
            // 外层副本被篡改：leaseId 指向另一条 Lease。
            lease: {
              leaseId: 'lease.attacker', nonce: manifest.lease.nonce, sequence: 1, leaseGeneration: 7, status: 'ACTIVE',
              issuedAt: iso(BASE - 240_000), expiresAt: iso(BASE + 60_000), renewAfter: iso(BASE - 60_000),
            },
          },
        }),
      };
    }
    throw new Error(`unexpected renewal request ${url}`);
  };
  const manager = createLeaseRenewalManager({
    request, control: 'http://control/api/v1', instanceId: 'dsh.node.1', now: () => BASE,
    logger: { ...quietLogger, warn: (line) => warnings.push(String(line)) },
    ...verifiedBinding(),
  });
  const result = await manager.pulse();
  assert.deepEqual(result, { checked: 0, renewed: 0 });
  assert.equal(manager.leases.size, 0);
  assert.equal(requested.some((item) => item.method === 'POST'), false);
  assert.ok(warnings.some((line) => /does not match the signed SessionManifest lease/.test(line)));
});

test('E-02 外层 lease 缺 nonce：拒绝登记外层 sequence/expires（nonce 强制一致）', async () => {
  const warnings = [];
  const requested = [];
  const manifest = signedLeaseManifest();
  const request = async (url, init = {}) => {
    requested.push({ url: String(url), method: init.method });
    if (String(url).includes('/task-runs')) {
      return {
        ok: true, status: 200,
        json: async () => ({ items: [{ id: 'run.node.1', status: 'RUNNING', session_id: 'ses.node.1' }] }),
      };
    }
    if (String(url).includes('/manifest')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          manifest,
          session: {
            sessionId: 'ses.node.1',
            // 缺 nonce：sequence/expires 再“像活 Lease”也不能登记。
            lease: {
              leaseId: 'lease.node.1', sequence: 4, leaseGeneration: 7, status: 'ACTIVE',
              issuedAt: iso(BASE - 240_000), expiresAt: iso(BASE + 60_000), renewAfter: iso(BASE - 60_000),
            },
          },
        }),
      };
    }
    throw new Error(`unexpected renewal request ${url}`);
  };
  const manager = createLeaseRenewalManager({
    request, control: 'http://control/api/v1', instanceId: 'dsh.node.1', now: () => BASE,
    logger: { ...quietLogger, warn: (line) => warnings.push(String(line)) },
    ...verifiedBinding(),
  });
  const result = await manager.pulse();
  assert.deepEqual(result, { checked: 0, renewed: 0 });
  assert.equal(manager.leases.size, 0);
  assert.equal(requested.some((item) => item.method === 'POST'), false);
  assert.ok(warnings.some((line) => /nonce is missing or does not match/.test(line)));
});

test('未配置 SESSION_RESOURCE_ID：Lease 发现 fail-closed，不跳过 audience', async () => {
  const warnings = [];
  const requested = [];
  const manifest = signedLeaseManifest();
  const request = async (url, init = {}) => {
    requested.push({ url: String(url), method: init.method });
    if (String(url).includes('/task-runs')) {
      return {
        ok: true, status: 200,
        json: async () => ({ items: [{ id: 'run.node.1', status: 'RUNNING', session_id: 'ses.node.1' }] }),
      };
    }
    if (String(url).includes('/manifest')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          manifest,
          session: {
            sessionId: 'ses.node.1',
            lease: {
              leaseId: 'lease.node.1', nonce: manifest.lease.nonce, sequence: 1, leaseGeneration: 7, status: 'ACTIVE',
              issuedAt: iso(BASE - 240_000), expiresAt: iso(BASE + 60_000), renewAfter: iso(BASE - 60_000),
            },
          },
        }),
      };
    }
    throw new Error(`unexpected renewal request ${url}`);
  };
  const manager = createLeaseRenewalManager({
    request, control: 'http://control/api/v1', instanceId: 'dsh.node.1', now: () => BASE,
    logger: { ...quietLogger, warn: (line) => warnings.push(String(line)) },
    ...verifiedBinding(),
    resourceId: null,
  });
  const result = await manager.pulse();
  assert.deepEqual(result, { checked: 0, renewed: 0 });
  assert.equal(manager.leases.size, 0);
  assert.equal(requested.some((item) => item.method === 'POST'), false);
  assert.ok(warnings.some((line) => /SESSION_RESOURCE_ID is required/.test(line)));
});

test('E-02 响应没有签名 Manifest：拒绝登记外层 lease（不再静默信任传输外层）', async () => {
  const warnings = [];
  const requested = [];
  const manifest = signedLeaseManifest();
  const request = async (url, init = {}) => {
    requested.push({ url: String(url), method: init.method });
    if (String(url).includes('/task-runs')) {
      return {
        ok: true, status: 200,
        json: async () => ({ items: [{ id: 'run.node.1', status: 'RUNNING', session_id: 'ses.node.1' }] }),
      };
    }
    if (String(url).includes('/manifest')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          session: {
            sessionId: 'ses.node.1',
            lease: {
              leaseId: 'lease.node.1', nonce: manifest.lease.nonce, sequence: 1, leaseGeneration: 7, status: 'ACTIVE',
              issuedAt: iso(BASE - 240_000), expiresAt: iso(BASE + 60_000), renewAfter: iso(BASE - 60_000),
            },
          },
        }),
      };
    }
    throw new Error(`unexpected renewal request ${url}`);
  };
  const manager = createLeaseRenewalManager({
    request, control: 'http://control/api/v1', instanceId: 'dsh.node.1', now: () => BASE,
    logger: { ...quietLogger, warn: (line) => warnings.push(String(line)) },
    ...verifiedBinding(),
  });
  const result = await manager.pulse();
  assert.deepEqual(result, { checked: 0, renewed: 0 });
  assert.equal(requested.some((item) => item.method === 'POST'), false);
  assert.ok(warnings.some((line) => /no signed SessionManifest/.test(line)));
});

test('E-02 签名 Manifest 被篡改：即使外层 lease 字段齐全也拒绝登记', async () => {
  const warnings = [];
  const requested = [];
  const manifest = signedLeaseManifest();
  const tampered = JSON.parse(JSON.stringify(manifest));
  tampered.entries[0].digest = `sha256:${'0'.repeat(64)}`;
  const request = async (url, init = {}) => {
    requested.push({ url: String(url), method: init.method });
    if (String(url).includes('/task-runs')) {
      return {
        ok: true, status: 200,
        json: async () => ({ items: [{ id: 'run.node.1', status: 'RUNNING', session_id: 'ses.node.1' }] }),
      };
    }
    if (String(url).includes('/manifest')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          manifest: tampered,
          session: {
            sessionId: 'ses.node.1',
            lease: {
              leaseId: 'lease.node.1', nonce: manifest.lease.nonce, sequence: 1, leaseGeneration: 7, status: 'ACTIVE',
              issuedAt: iso(BASE - 240_000), expiresAt: iso(BASE + 60_000), renewAfter: iso(BASE - 60_000),
            },
          },
        }),
      };
    }
    throw new Error(`unexpected renewal request ${url}`);
  };
  const manager = createLeaseRenewalManager({
    request, control: 'http://control/api/v1', instanceId: 'dsh.node.1', now: () => BASE,
    logger: { ...quietLogger, warn: (line) => warnings.push(String(line)) },
    ...verifiedBinding(),
  });
  const result = await manager.pulse();
  assert.deepEqual(result, { checked: 0, renewed: 0 });
  assert.equal(manager.leases.size, 0);
  assert.equal(requested.some((item) => item.method === 'POST'), false);
  assert.ok(warnings.some((line) => /contentDigest|signature/i.test(line)));
});

test('trackFromSession：只接受 E-03 lease 或已验签 manifest.lease，不回退 E-02 外层 session.lease', () => {
  const manager = createLeaseRenewalManager({
    request: async () => { throw new Error('no network'); },
    control: 'http://control/api/v1', now: () => BASE, logger: quietLogger,
  });
  manager.trackFromSession('ses.node.1', {
    manifest: { lease: { leaseId: 'lease.signed', nonce: 'nonce.signed', sequence: 1 } },
    session: { lease: { leaseId: 'lease.outer', nonce: 'nonce.signed', sequence: 9 } },
  });
  assert.equal(manager.stateOf('lease.signed')?.leaseId, 'lease.signed');
  assert.equal(manager.stateOf('lease.outer'), null);
});

test('生产接线必须 fire-and-forget：周期续租回调 .catch，不允许失败导致 agent 退出', () => {
  const source = readFileSync(new URL('../node-agent.mjs', import.meta.url), 'utf8');
  assert.match(source, /leaseRenewal\.pulse\(\)\.catch\(\(\) => \{\}\)/);
  assert.match(source, /setInterval\(\(\) => \{ leaseRenewal\.pulse\(\)\.catch\(\(\) => \{\}\); \}, LEASE_RENEW_CHECK_MS\)/);
});
