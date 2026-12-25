// R4-02 残留：E-02 七个重叠字段里，实验脚本原先只拒绝了四个。
// 这里补 sessionId、revocationEpoch、audience 的篡改拒绝和合法值放行。
// Manifest 由测试夹具用 Ed25519 真实签名；被改的是未签名外层副本，不是签名体。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createNonceStore } from '../session-protocol.mjs';
import { createSessionProtocol } from '../session-client.mjs';
import { createSessionFixture } from './session-fixtures.mjs';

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

function createTransport(session) {
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init });
    const method = init.method ?? 'GET';
    if (method === 'GET' && path.endsWith('/manifest')) {
      return respond(200, { manifest: fixture.manifest, session }, {
        'x-eaagp-manifest-digest': fixture.manifest.contentDigest,
      });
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

function createProtocol(transport) {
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
  });
}

function assertRealSignature() {
  assert.equal(fixture.manifest.signature.alg, 'ed25519');
  assert.equal(fixture.manifest.signature.keyId, fixture.sessionKey.keyId);
  assert.equal(typeof fixture.manifest.signature.value, 'string');
  assert.ok(fixture.manifest.signature.value.length >= 40);
}

async function expectReady(session) {
  const transport = createTransport(session);
  const result = await createProtocol(transport).runSession(SESSION_ID);
  assert.equal(result.ok, true, JSON.stringify(result.preflight?.steps ?? result));
  assert.equal(result.phase, 'submitted');
  assert.equal(transport.calls.length, 2);
  const posted = JSON.parse(transport.calls[1].init.body);
  assert.equal(posted.sessionId, fixture.manifest.sessionId);
  assert.equal(posted.lease.nonce, fixture.manifest.lease.nonce);
  assert.equal(transport.calls[0].init.method ?? 'GET', 'GET');
  assert.equal(transport.calls[1].init.method, 'POST');
}

async function expectOuterReject(session, field) {
  const transport = createTransport(session);
  await assert.rejects(
    () => createProtocol(transport).runSession(SESSION_ID),
    (error) => {
      assert.equal(error?.code, 'SES_OUTER_COPY_MISMATCH');
      assert.match(error?.message ?? '', new RegExp(field.replace('.', '\\.')));
      return true;
    },
  );
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0].init.method ?? 'GET', 'GET');
}

test('E-02 重叠字段使用真实 Ed25519 SessionManifest', () => {
  assertRealSignature();
  assert.equal(typeof fixture.manifest.sessionId, 'string');
  assert.equal(typeof fixture.manifest.revocationEpoch, 'number');
  assert.equal(fixture.manifest.lease.audience, fixture.resource.resourceId);
});

test('E-02 外层 sessionId 与已签名 Manifest 一致时放行', async () => {
  await expectReady({ sessionId: fixture.manifest.sessionId });
});

test('E-02 外层 sessionId 被篡改时在装载前拒绝', async () => {
  await expectOuterReject({ sessionId: 'ses.other' }, 'session.sessionId');
});

test('E-02 外层 revocationEpoch 与已签名 Manifest 一致时放行', async () => {
  await expectReady({ revocationEpoch: fixture.manifest.revocationEpoch });
});

test('E-02 外层 revocationEpoch 被篡改时在装载前拒绝', async () => {
  await expectOuterReject(
    { revocationEpoch: fixture.manifest.revocationEpoch + 1 },
    'session.revocationEpoch',
  );
});

test('E-02 外层 lease.audience 与已签名 Manifest 一致时放行', async () => {
  await expectReady({
    lease: { audience: fixture.manifest.lease.audience },
  });
});

test('E-02 外层 lease.audience 被篡改时在装载前拒绝', async () => {
  await expectOuterReject(
    { lease: { audience: 'dshres.attacker' } },
    'lease.audience',
  );
});

test('E-02 外层 tenantId 与已签名 Manifest 一致时放行', async () => {
  await expectReady({ tenantId: fixture.manifest.tenantId });
});

test('E-02 外层 tenantId 被篡改时在装载前拒绝', async () => {
  await expectOuterReject({ tenantId: 'tenant.attacker' }, 'session.tenantId');
});

test('E-02 外层 sessionManifestDigest 与已签名 Manifest 一致时放行', async () => {
  await expectReady({ sessionManifestDigest: fixture.manifest.contentDigest });
});

test('E-02 外层 sessionManifestDigest 被篡改时在装载前拒绝', async () => {
  await expectOuterReject(
    { sessionManifestDigest: `sha256:${'0'.repeat(64)}` },
    'session.sessionManifestDigest',
  );
});

test('E-02 外层 lease.leaseId 与已签名 Manifest 一致时放行', async () => {
  await expectReady({ lease: { leaseId: fixture.manifest.lease.leaseId } });
});

test('E-02 外层 lease.leaseId 被篡改时在装载前拒绝', async () => {
  await expectOuterReject(
    { lease: { leaseId: 'lease.attacker' } },
    'lease.leaseId',
  );
});

test('E-02 外层 lease.nonce 与已签名 Manifest 一致时放行', async () => {
  await expectReady({ lease: { nonce: fixture.manifest.lease.nonce } });
});

test('E-02 外层 lease.nonce 被篡改时在装载前拒绝', async () => {
  await expectOuterReject(
    { lease: { nonce: 'nonce.attacker' } },
    'lease.nonce',
  );
});

test('E-02 外层七个重叠字段全部与签名 Manifest 一致时放行', async () => {
  await expectReady({
    sessionId: fixture.manifest.sessionId,
    tenantId: fixture.manifest.tenantId,
    sessionManifestDigest: fixture.manifest.contentDigest,
    revocationEpoch: fixture.manifest.revocationEpoch,
    lease: {
      leaseId: fixture.manifest.lease.leaseId,
      nonce: fixture.manifest.lease.nonce,
      audience: fixture.manifest.lease.audience,
    },
  });
});
