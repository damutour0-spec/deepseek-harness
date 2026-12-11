// 会话协议编排：E-02 取 Manifest → 验签 → 装载 → Ready 证据 → E-03 回传。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNonceStore } from '../session-protocol.mjs';
import { createSessionProtocol } from '../session-client.mjs';
import { D, createSessionFixture } from './session-fixtures.mjs';

const fixture = createSessionFixture();
const SESSION_ID = fixture.manifest.sessionId;

function respond(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    json: async () => body,
    text: async () => JSON.stringify(body ?? null),
  };
}

function createTransport(options = {}) {
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init });
    const method = init.method ?? 'GET';
    if (method === 'GET' && path.endsWith('/manifest')) {
      if (options.manifestError) return respond(options.manifestError.status, options.manifestError.body);
      const headerDigest = options.headerDigest === undefined ? fixture.manifest.contentDigest : options.headerDigest;
      return respond(
        200,
        {
          manifest: fixture.manifest,
          session: options.session,
          serverTime: options.serverTime,
        },
        headerDigest ? { 'x-eaagp-manifest-digest': headerDigest } : {},
      );
    }
    if (method === 'GET' && path.includes('status=MANIFEST_READY')) {
      return respond(200, { items: options.pending ?? [] });
    }
    if (method === 'POST' && path.endsWith('/ready')) {
      const ready = options.ready ?? {
        status: 200,
        body: { status: 'READY', lease: { leaseId: fixture.manifest.lease.leaseId, sequence: 1, status: 'ACTIVE' } },
      };
      return respond(ready.status, ready.body);
    }
    return respond(404, { error: { code: 'NOT_FOUND' } });
  };
  return { request, calls };
}

function createProtocol(transport, overrides = {}) {
  return createSessionProtocol({
    request: transport.request,
    identity: fixture.resourceKey,
    trustedKeys: fixture.trustedSessionKeys,
    nonceStore: createNonceStore(),
    resourceId: fixture.resource.resourceId,
    tenantId: fixture.resource.tenantId,
    artifactRoot: null,
    sessionBase: '/market/sessions',
    fetchArtifact: fixture.fetchArtifact,
    probeConnector: fixture.probeConnector,
    applyConfig: fixture.applyConfig,
    pep: fixture.pep,
    executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
    now: fixture.now,
    ...overrides,
  });
}

test('会话协议：E-02 取 Manifest 验签 → 装载 → 签名 Ready 回传 E-03', async () => {
  const transport = createTransport();
  const protocol = createProtocol(transport);
  const result = await protocol.runSession(SESSION_ID);

  assert.equal(result.ok, true, JSON.stringify(result.preflight?.steps ?? result));
  assert.equal(result.phase, 'submitted');
  assert.equal(result.submission.status, 'READY');
  assert.equal(result.submission.lease.status, 'ACTIVE');
  assert.equal(result.preflight.ok, true);
  assert.equal(result.preflight.delegatedSteps.includes(11), true);

  assert.equal(transport.calls.length, 2);
  assert.equal(transport.calls[0].path, `/market/sessions/${SESSION_ID}/manifest`);
  assert.equal(transport.calls[0].init.method, 'GET');
  assert.equal(transport.calls[1].path, `/market/sessions/${SESSION_ID}/ready`);
  assert.equal(transport.calls[1].init.method, 'POST');

  const posted = JSON.parse(transport.calls[1].init.body);
  assert.equal(posted.sessionId, SESSION_ID);
  assert.equal(posted.result, 'READY');
  assert.equal(posted.sessionManifestDigest, fixture.manifest.contentDigest);
  assert.match(transport.calls[1].init.headers['idempotency-key'], /^sha256:[0-9a-f]{64}$/);
  assert.match(posted.signature.value, /^[A-Za-z0-9_-]+$/);
  assert.equal(protocol.identity.keyId, fixture.resourceKey.keyId);
});

test('会话协议：响应头 digest 不符时停止装载，不发送 Ready', async () => {
  const transport = createTransport({ headerDigest: D('0') });
  const protocol = createProtocol(transport);
  await assert.rejects(
    () => protocol.runSession(SESSION_ID),
    (error) => {
      assert.equal(error?.code, 'MF_DIGEST_MISMATCH');
      return true;
    },
  );
  assert.equal(transport.calls.length, 1);
});

test('会话协议：未受信签名密钥拒绝装载，不消耗 nonce', async () => {
  const transport = createTransport();
  const protocol = createProtocol(transport, { trustedKeys: [] });
  await assert.rejects(
    () => protocol.runSession(SESSION_ID),
    (error) => {
      assert.equal(error?.code, 'SM_SIGNATURE_INVALID');
      return true;
    },
  );
  assert.equal(transport.calls.length, 1);
});

test('会话协议：强制装载失败时回传签名 FAILED 证据并保留逐项失败', async () => {
  const transport = createTransport();
  const protocol = createProtocol(transport, { fetchArtifact: async () => Buffer.from('tampered', 'utf8') });
  const result = await protocol.runSession(SESSION_ID);

  assert.equal(result.ok, false);
  assert.equal(result.phase, 'load');
  assert.equal(result.errorCode, 'LOAD_DIGEST_MISMATCH');
  assert.equal(result.evidence.result, 'FAILED');
  assert.equal(transport.calls.length, 2);
  const posted = JSON.parse(transport.calls[1].init.body);
  assert.equal(posted.result, 'FAILED');
  assert.equal(posted.loaded.find((record) => record.type === 'SKILL').status, 'FAILED');
});

test('会话协议：同一 Manifest nonce 第二次运行被本地拒绝', async () => {
  const transport = createTransport();
  const protocol = createProtocol(transport);
  await protocol.runSession(SESSION_ID);
  await assert.rejects(
    () => protocol.runSession(SESSION_ID),
    (error) => {
      assert.equal(error?.code, 'SM_NONCE_REPLAYED');
      return true;
    },
  );
});

test('会话协议：未配置 SESSION_RESOURCE_ID 时 fail-closed，不发起请求', async () => {
  const transport = createTransport();
  const protocol = createProtocol(transport, { resourceId: null });
  await assert.rejects(
    () => protocol.runSession(SESSION_ID),
    (error) => {
      assert.equal(error?.code, 'SM_RESOURCE_ID_UNCONFIGURED');
      return true;
    },
  );
  assert.equal(transport.calls.length, 0);
});

test('会话协议：E-03 拒绝时返回服务端错误码，不算 Ready', async () => {
  const transport = createTransport({
    ready: { status: 422, body: { error: { code: 'READY_MANDATORY_MISSING' } } },
  });
  const protocol = createProtocol(transport);
  const result = await protocol.runSession(SESSION_ID);
  assert.equal(result.ok, false);
  assert.equal(result.phase, 'submitted');
  assert.equal(result.errorCode, 'READY_MANDATORY_MISSING');
  assert.equal(result.submission.httpStatus, 422);
});

test('会话协议：服务端会话状态为 ACTIVE / 时钟偏差过大时本地预检拦截，不再回传', async () => {
  const activeTransport = createTransport({ session: { status: 'ACTIVE' } });
  const active = await createProtocol(activeTransport).runSession(SESSION_ID);
  assert.equal(active.ok, false);
  assert.equal(active.phase, 'preflight');
  assert.equal(active.errorCode, 'READY_REPLAY');
  assert.equal(activeTransport.calls.length, 1);

  const skewTransport = createTransport({ serverTime: '2026-11-16T00:02:00.000Z' });
  const skewed = await createProtocol(skewTransport).runSession(SESSION_ID);
  assert.equal(skewed.ok, false);
  assert.equal(skewed.phase, 'preflight');
  assert.equal(skewed.errorCode, 'READY_CLOCK_SKEW');
  assert.equal(skewTransport.calls.length, 1);
});

test('会话协议：路径可覆盖，待处理会话列表带 resourceId 过滤', async () => {
  const transport = createTransport({ pending: [{ sessionId: 'ses.a' }] });
  const protocol = createProtocol(transport, {
    paths: {
      manifest: (sessionId) => `/dsh/sessions/${sessionId}/manifest`,
      ready: (sessionId) => `/dsh/sessions/${sessionId}/ready`,
    },
  });
  await protocol.runSession(SESSION_ID);
  assert.equal(transport.calls[0].path, `/dsh/sessions/${SESSION_ID}/manifest`);
  assert.equal(transport.calls[1].path, `/dsh/sessions/${SESSION_ID}/ready`);

  const pending = await protocol.listPending();
  assert.deepEqual(pending, [{ sessionId: 'ses.a' }]);
  assert.match(transport.calls[2].path, /status=MANIFEST_READY/);
  assert.match(transport.calls[2].path, new RegExp(`resourceId=${encodeURIComponent(fixture.resource.resourceId)}`));
});

test('会话发现（B-1）：pendingRoute=nodes 走节点专用路由；legacy 默认不变；缺 nodeId 构造即 fail-closed', async () => {
  const nodeTransport = createTransport({ pending: [{ sessionId: 'ses.node' }] });
  const nodeProtocol = createProtocol(nodeTransport, { pendingRoute: 'nodes', nodeId: 'node.win.1' });
  const pending = await nodeProtocol.listPending();
  assert.deepEqual(pending, [{ sessionId: 'ses.node' }]);
  const path = nodeTransport.calls[0].path;
  assert.match(path, /^\/nodes\/node\.win\.1\/sessions\?status=MANIFEST_READY&resourceId=/);
  assert.ok(path.includes(`resourceId=${encodeURIComponent(fixture.resource.resourceId)}`));

  const legacyTransport = createTransport();
  const legacyProtocol = createProtocol(legacyTransport);
  await legacyProtocol.listPending();
  assert.match(legacyTransport.calls[0].path, /^\/market\/sessions\?status=MANIFEST_READY&resourceId=/);

  assert.throws(() => createProtocol(createTransport(), { pendingRoute: 'nodes' }), /nodeId/i);
  assert.throws(() => createProtocol(createTransport(), { pendingRoute: 'bogus' }), /pendingRoute/i);
});

test('节点 wiring（B-1）：createNodeSessionProtocol 透传 pendingRoute/nodeId 到专用发现路由', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-session-node-discovery-'));
  try {
    const { createNodeSessionProtocol } = await import('../node-agent.mjs');
    const transport = createTransport({ pending: [{ sessionId: 'ses.w1' }] });
    const protocol = createNodeSessionProtocol({
      instanceId: 'instance.test',
      artifactRoot: root,
      identity: fixture.resourceKey,
      trustedKeys: fixture.trustedSessionKeys,
      nonceStore: createNonceStore(),
      resourceId: fixture.resource.resourceId,
      request: transport.request,
      nodeId: 'node.env.1',
      pendingRoute: 'nodes',
      fetchArtifact: fixture.fetchArtifact,
      probeConnector: fixture.probeConnector,
      applyConfig: fixture.applyConfig,
      pep: fixture.pep,
      executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
      now: fixture.now,
    });
    const pending = await protocol.listPending();
    assert.deepEqual(pending, [{ sessionId: 'ses.w1' }]);
    assert.match(transport.calls[0].path, /^\/nodes\/node\.env\.1\/sessions\?status=MANIFEST_READY&resourceId=/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('节点 wiring：createNodeSessionProtocol 用注入的身份/信任库/nonce 存储装配完整协议', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-session-wiring-'));
  try {
    const { createNodeSessionProtocol } = await import('../node-agent.mjs');
    const transport = createTransport();
    const protocol = createNodeSessionProtocol({
      instanceId: 'instance.test',
      artifactRoot: root,
      identity: fixture.resourceKey,
      trustedKeys: fixture.trustedSessionKeys,
      nonceStore: createNonceStore(),
      resourceId: fixture.resource.resourceId,
      request: transport.request,
      fetchArtifact: fixture.fetchArtifact,
      probeConnector: fixture.probeConnector,
      applyConfig: fixture.applyConfig,
      pep: fixture.pep,
      executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
      now: fixture.now,
    });
    const result = await protocol.runSession(SESSION_ID);
    assert.equal(result.ok, true, JSON.stringify(result.preflight?.steps ?? result));
    assert.equal(result.submission.status, 'READY');
    assert.equal(protocol.identity.keyId, fixture.resourceKey.keyId);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
