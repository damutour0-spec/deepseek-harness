// R4-01 E-02 整改：外层 session/lease 副本隔离。
//
// 断言口径：
//   - 授权/装载只消费已验签的 L2 SessionManifest；外层副本缺失时行为不变；
//   - 外层副本与签名 Manifest 冲突时 fail-closed（不装载、不回传 Ready）；
//   - 外层副本不能放宽本地预检（status/manifestStatus/grant），也不能覆盖 signed 字段。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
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
      const manifest = options.manifest ?? fixture.manifest;
      const payload = { manifest };
      if (options.session !== undefined) payload.session = options.session;
      if (options.lease !== undefined) payload.lease = options.lease;
      if (options.serverTime !== undefined) payload.serverTime = options.serverTime;
      return respond(200, payload, { 'x-eaagp-manifest-digest': manifest.contentDigest });
    }
    if (method === 'POST' && path.endsWith('/ready')) {
      return respond(200, {
        status: 'READY',
        lease: { leaseId: fixture.manifest.lease.leaseId, sequence: 1, status: 'ACTIVE' },
      });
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

function consistentSession(overrides = {}) {
  return {
    sessionId: SESSION_ID,
    tenantId: fixture.manifest.tenantId,
    status: 'MANIFEST_READY',
    sessionManifestDigest: fixture.manifest.contentDigest,
    revocationEpoch: fixture.manifest.revocationEpoch,
    manifestStatus: 'ACTIVE',
    lease: {
      leaseId: fixture.manifest.lease.leaseId,
      nonce: fixture.manifest.lease.nonce,
      sequence: fixture.manifest.lease.sequence,
      status: 'ISSUED',
    },
    grant: fixture.grant,
    resource: fixture.resource,
    ...overrides,
  };
}

test('E-02 外层副本缺失：装载与 Ready 仍只依赖已验签 Manifest', async () => {
  const transport = createTransport();
  const result = await createProtocol(transport).runSession(SESSION_ID);
  assert.equal(result.ok, true, JSON.stringify(result.preflight?.steps ?? result));
  assert.equal(result.phase, 'submitted');
  assert.equal(transport.calls.length, 2);
  const posted = JSON.parse(transport.calls[1].init.body);
  assert.equal(posted.sessionManifestDigest, fixture.manifest.contentDigest);
  // 装载集合来自签名 entries，不来自外层副本。
  assert.deepEqual(
    posted.loaded.map((item) => `${item.type}|${item.ref}`).sort(),
    fixture.entries.map((entry) => `${entry.type}|${entry.ref}`).sort(),
  );
});

test('E-02 外层副本与签名 Manifest 一致：行为不变', async () => {
  const transport = createTransport({ session: consistentSession() });
  const result = await createProtocol(transport).runSession(SESSION_ID);
  assert.equal(result.ok, true, JSON.stringify(result.preflight?.steps ?? result));
  assert.equal(result.phase, 'submitted');
  // 外层 resource 只补充指纹等运行态；Ready 证据的资源绑定仍取签名 Manifest。
  const posted = JSON.parse(transport.calls[1].init.body);
  assert.equal(posted.resource.resourceId, fixture.manifest.resource.resourceId);
  assert.equal(posted.resource.attestationDigest, fixture.manifest.resource.attestationDigest);
});

test('E-02 外层 lease 被篡改：装载前 fail-closed，不发送 Ready', async () => {
  const cases = [
    ['leaseId', { lease: { ...consistentSession().lease, leaseId: 'lease.attacker' } }],
    ['nonce', { lease: { ...consistentSession().lease, nonce: 'nonce.attacker' } }],
  ];
  for (const [field, patch] of cases) {
    const transport = createTransport({ session: consistentSession(patch) });
    await assert.rejects(
      () => createProtocol(transport).runSession(SESSION_ID),
      (error) => {
        assert.equal(error?.code, 'SES_OUTER_COPY_MISMATCH', `${field}: ${error?.message}`);
        return true;
      },
    );
    assert.equal(transport.calls.length, 1, `${field}: must stop before loading/Ready`);
  }
});

test('E-02 外层 signed 字段被篡改：装载前 fail-closed', async () => {
  const cases = [
    ['tenantId', { tenantId: 'tenant-b' }],
    ['sessionManifestDigest', { sessionManifestDigest: D('0') }],
    ['revocationEpoch', { revocationEpoch: fixture.manifest.revocationEpoch + 1 }],
    ['sessionId', { sessionId: 'ses.other' }],
  ];
  for (const [field, patch] of cases) {
    const transport = createTransport({ session: consistentSession(patch) });
    await assert.rejects(
      () => createProtocol(transport).runSession(SESSION_ID),
      (error) => {
        assert.equal(error?.code, 'SES_OUTER_COPY_MISMATCH', `${field}: ${error?.message}`);
        return true;
      },
    );
    assert.equal(transport.calls.length, 1, `${field}: must stop before loading/Ready`);
  }
});

test('E-02 外层运行态字段不能放宽本地预检：status/manifestStatus/grant', async () => {
  const cases = [
    ['status', { status: 'TERMINATED' }, 'SESSION_TERMINATED'],
    ['manifestStatus', { manifestStatus: 'SUPERSEDED' }, 'SM_SUPERSEDED'],
    ['grant', { grant: { ...fixture.grant, status: 'REVOKED' } }, 'GRANT_NOT_ACTIVE'],
  ];
  for (const [field, patch, errorCode] of cases) {
    const transport = createTransport({ session: consistentSession(patch) });
    const result = await createProtocol(transport).runSession(SESSION_ID);
    assert.equal(result.ok, false, field);
    assert.equal(result.phase, 'preflight', field);
    assert.equal(result.errorCode, errorCode, field);
    assert.equal(transport.calls.length, 1, `${field}: must not submit Ready`);
  }
});

test('E-02 外层 resource 只能阻止不能放行', async () => {
  const cases = [
    ['status', { status: 'SUSPENDED' }],
    ['resourceId', { resourceId: 'dshres.attacker' }],
    ['tenantId', { tenantId: 'tenant-b' }],
    ['attestationDigest', { attestationDigest: D('0') }],
    ['attestationExpiresAt', { attestationExpiresAt: '2020-01-01T00:00:00.000Z' }],
  ];
  for (const [field, patch] of cases) {
    const transport = createTransport({
      session: consistentSession({ resource: { ...fixture.resource, ...patch } }),
    });
    const result = await createProtocol(transport).runSession(SESSION_ID);
    assert.equal(result.ok, false, field);
    assert.equal(result.phase, 'preflight', field);
    assert.equal(result.errorCode, 'READY_RESOURCE_NOT_ELIGIBLE', field);
    assert.equal(transport.calls.length, 1, `${field}: must not submit Ready`);
  }
});

test('E-02 外层 top-level lease 与 session.lease 同样受绑定校验', async () => {
  const transport = createTransport({
    session: consistentSession({ lease: undefined }),
    lease: {
      leaseId: fixture.manifest.lease.leaseId,
      nonce: 'nonce.attacker',
      sequence: fixture.manifest.lease.sequence,
      status: 'ISSUED',
    },
  });
  await assert.rejects(
    () => createProtocol(transport).runSession(SESSION_ID),
    (error) => {
      assert.equal(error?.code, 'SES_OUTER_COPY_MISMATCH');
      return true;
    },
  );
  assert.equal(transport.calls.length, 1);
});

test('E-02 签名 Manifest 本身被篡改：外层副本字段再一致也不放行', async () => {
  const tampered = JSON.parse(JSON.stringify(fixture.manifest));
  tampered.entries[0].digest = D('0');
  const transport = createTransport({ manifest: tampered, session: consistentSession() });
  await assert.rejects(
    () => createProtocol(transport).runSession(SESSION_ID),
    (error) => {
      assert.ok(['MF_DIGEST_MISMATCH', 'SM_SIGNATURE_INVALID'].includes(error?.code), error?.message);
      return true;
    },
  );
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0].init.method, 'GET');
});

test('静态边界：装载路径不得关闭 lease 窗口/nonce 校验', () => {
  // enforceLeaseWindow/enforceNonce=false 只允许 C2-3 Lease 生命周期发现使用；
  // 装载/Ready 路径必须保持默认 true（签名内 lease 窗口与 nonce 仍强制）。
  const loaderSource = readFileSync(new URL('../session-client.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(loaderSource, /enforceLeaseWindow|enforceNonce/);
});
