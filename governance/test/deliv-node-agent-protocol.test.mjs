// DELIV 跨层对接：治理面纯函数层 ↔ node-agent 会话协议。
//
// 用真实 Ed25519（测试密钥，非生产信任库）验证两端 wire 契约一致：
//   1. 治理面 buildSessionManifest 签发 → node-agent 验签/装载 → node-agent 签名 Ready
//      → 治理面 validateReadyEvidence 11 步通过并激活 Lease；
//   2. DEGRADED 证据在两端的判定一致；
//   3. 篡改/错误密钥/重放被双方拒绝。
// 该用例是节点侧协议移植的漂移哨兵：任一端 canonical JSON / 签名输入 / 证据字段
// 与契约不一致，测试会失败。
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateReadyEvidence } from '../src/delivery/ready-evidence.ts';
import {
  bodyDigest,
  createNonceStore,
  digestOfBytes,
  keyIdForPublicKey,
  signEnvelope,
  verifySessionManifest,
} from '../../node-agent/session-protocol.mjs';
import { createSessionProtocol } from '../../node-agent/session-client.mjs';
import { buildPepEvidence } from '../../node-agent/session-ready.mjs';
import { createDeliveryFixture } from './deliv-fixture.mjs';

const fixture = createDeliveryFixture();
const NOW = '2026-11-16T00:00:20.000Z';
const ARTIFACT = Buffer.from('# SKILL.md\n治理面签发并由节点装载的技能内容\n', 'utf8');
const ARTIFACT_DIGEST = digestOfBytes(ARTIFACT);

function respond(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    json: async () => body,
    text: async () => JSON.stringify(body ?? null),
  };
}

function buildSession() {
  // 把 release 里 SKILL 的 digest 改成节点实际能复算的内容摘要；其余条目保持契约形状。
  const baseRelease = fixture.buildReleaseManifest();
  const entries = baseRelease.entries.map((entry) => (
    entry.type === 'SKILL'
      ? { ...entry, digest: ARTIFACT_DIGEST, metadata: { ...entry.metadata, contentDigest: ARTIFACT_DIGEST } }
      : entry
  ));
  const releaseManifest = fixture.buildReleaseManifest({ entries });
  return { releaseManifest, session: fixture.buildSession({ releaseManifest }) };
}

function createNodeHarness(session, options = {}) {
  const posted = [];
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init });
    const method = init.method ?? 'GET';
    if (method === 'GET' && path.endsWith('/manifest')) {
      if (options.manifestBody) return respond(200, { manifest: options.manifestBody, session: options.sessionMeta }, {
        'x-eaagp-manifest-digest': options.manifestBody.contentDigest,
      });
      return respond(200, {
        manifest: session.manifest,
        session: options.sessionMeta ?? null,
        serverTime: NOW,
      }, { 'x-eaagp-manifest-digest': session.manifest.contentDigest });
    }
    if (method === 'POST' && path.endsWith('/ready')) {
      posted.push(JSON.parse(init.body));
      return respond(200, { status: 'READY' });
    }
    return respond(404, { error: { code: 'NOT_FOUND' } });
  };
  const protocol = createSessionProtocol({
    request,
    identity: fixture.resourceConfig,
    trustedKeys: options.trustedSessionKeys ?? fixture.trustedSessionKeys,
    nonceStore: createNonceStore(),
    resourceId: fixture.resource().resourceId,
    tenantId: fixture.resource().tenantId,
    artifactRoot: options.artifactRoot ?? null,
    fetchArtifact: options.fetchArtifact ?? (async () => ARTIFACT),
    probeConnector: options.probeConnector ?? (async () => ({ status: 'CONNECTED', version: '2.0.0' })),
    applyConfig: async ({ entry }) => (
      entry.type === 'RUNTIME' ? { applied: true, digest: entry.metadata.runtimeConfigDigest } : { applied: true }
    ),
    pep: buildPepEvidence({
      presetId: 'preset.quality',
      toolAllow: ['read'],
      toolDeny: ['write'],
      guardWrites: true,
      mcpGatewayEnforcement: true,
      visibleTools: ['read'],
    }, { policyVersion: 'pol_20261101' }),
    executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
    now: NOW,
  });
  return { protocol, posted, calls };
}

function governanceValidate({ session, releaseManifest, evidence, overrides = {} }) {
  return validateReadyEvidence({
    evidence,
    session: {
      sessionId: session.manifest.sessionId,
      tenantId: session.manifest.tenantId,
      status: 'MANIFEST_READY',
      sessionManifestDigest: session.manifest.contentDigest,
      revocationEpoch: session.manifest.revocationEpoch,
      lease: session.lease,
    },
    manifest: session.manifest,
    resource: fixture.resource(),
    grant: fixture.grant(),
    trustedKeys: fixture.trustedResourceKeys,
    now: NOW,
    runtimeRequirements: releaseManifest.runtimeRequirements,
    signing: fixture.leaseConfig,
    ...overrides,
  });
}

test('跨层对接：治理面签发 Manifest → 节点验签/装载/签名 Ready → 治理面 11 步通过并激活 Lease', async () => {
  const { releaseManifest, session } = buildSession();
  const root = mkdtempSync(join(tmpdir(), 'dsh-deliv-node-'));
  try {
    const { protocol, posted } = createNodeHarness(session, { artifactRoot: root });
    const result = await protocol.runSession(session.manifest.sessionId);
    assert.equal(result.ok, true, JSON.stringify(result.preflight?.steps ?? result));
    assert.equal(result.phase, 'submitted');
    assert.equal(posted.length, 1);

    const evidence = posted[0];
    const validation = governanceValidate({ session, releaseManifest, evidence });
    assert.equal(validation.ok, true, JSON.stringify(validation.steps));
    assert.equal(validation.status, 'READY');
    assert.equal(validation.computedResult, 'READY');
    assert.equal(validation.declaredResult, 'READY');
    assert.equal(validation.errorCode, null);
    assert.deepEqual(validation.steps.map((step) => step.step), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    assert.ok(validation.steps.every((step) => step.passed === true), JSON.stringify(validation.steps));
    assert.equal(validation.lease.status, 'ACTIVE');
    assert.equal(validation.lease.sequence, session.lease.sequence);
    assert.equal(validation.lease.sessionManifestDigest, session.manifest.contentDigest);
    // 节点装载事实与治理面看到的一致：ARTIFACT 摘要、PEP 执行点、runtimeConfig applied。
    assert.equal(evidence.loaded.find((entry) => entry.type === 'SKILL').digest, ARTIFACT_DIGEST);
    assert.deepEqual(evidence.pep.enforcementPoints, ['LOCAL_PEP', 'GATEWAY_PEP']);
    assert.equal(evidence.runtimeConfigApplied.digest, session.manifest.runtimeConfig.digest);
    assert.equal(result.preflight.delegatedSteps.includes(11), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('跨层对接：可选 connector 不可用时两端一致判定 DEGRADED（DD-31 可切换）', async () => {
  const { releaseManifest, session } = buildSession();
  const { protocol, posted } = createNodeHarness(session, {
    probeConnector: async () => ({ status: 'DISCONNECTED' }),
  });
  const result = await protocol.runSession(session.manifest.sessionId);
  assert.equal(result.ok, true);
  const evidence = posted[0];
  assert.equal(evidence.result, 'DEGRADED');
  assert.equal(evidence.degraded.length, 1);

  const allowed = governanceValidate({ session, releaseManifest, evidence });
  assert.equal(allowed.ok, true, JSON.stringify(allowed.steps));
  assert.equal(allowed.status, 'DEGRADED_READY');
  assert.equal(allowed.lease.status, 'ACTIVE');

  const forbidden = governanceValidate({
    session,
    releaseManifest,
    evidence,
    overrides: { allowDegradedReady: false },
  });
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.errorCode, 'READY_DEGRADED_FORBIDDEN');
});

test('跨层对接：节点拒绝被篡改的治理面 Manifest（digest/签名）', async () => {
  const { session } = buildSession();
  const tampered = JSON.parse(JSON.stringify(session.manifest));
  tampered.entries[1].digest = 'sha256:' + '0'.repeat(64);
  const { protocol, calls } = createNodeHarness(session, { manifestBody: tampered });
  await assert.rejects(
    () => protocol.runSession(session.manifest.sessionId),
    (error) => {
      assert.equal(error?.code, 'MF_DIGEST_MISMATCH');
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test('跨层对接：治理面拒绝非资源身份密钥签名的 Ready 证据与重放 nonce', async () => {
  const { releaseManifest, session } = buildSession();
  const { protocol, posted } = createNodeHarness(session);
  const result = await protocol.runSession(session.manifest.sessionId);
  assert.equal(result.ok, true);
  const evidence = posted[0];

  // 换一把密钥重新签名：签名格式有效，但不是该 resource 的注册密钥。
  const pair = generateKeyPairSync('ed25519');
  const foreignPublicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
  const foreign = {
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: foreignPublicKey,
    keyId: keyIdForPublicKey(foreignPublicKey),
  };
  const { signature: _signature, ...body } = evidence;
  const forged = {
    ...body,
    signature: signEnvelope('ready-evidence', 'eaagp.ready-evidence/v1', bodyDigest(body), foreign),
  };
  const rejected = governanceValidate({ session, releaseManifest, evidence: forged });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.errorCode, 'READY_SIGNATURE_INVALID');

  const replayed = governanceValidate({
    session,
    releaseManifest,
    evidence,
    overrides: { usedNonces: [evidence.lease.nonce] },
  });
  assert.equal(replayed.ok, false);
  assert.equal(replayed.errorCode, 'READY_REPLAY');
});

test('跨层对接：节点侧验签规则与治理面一致（schema/audience/tenant/lease/nonce/entries）', async () => {
  const { session } = buildSession();
  const trust = fixture.trustedSessionKeys;
  const options = {
    trustedKeys: trust,
    now: NOW,
    expectedResourceId: session.manifest.resource.resourceId,
    expectedTenantId: session.manifest.tenantId,
  };

  assert.equal(verifySessionManifest(session.manifest, options).ok, true);
  assert.equal(verifySessionManifest(session.manifest, { ...options, expectedResourceId: 'dshres.other' }).ok, false);
  assert.equal(verifySessionManifest(session.manifest, { ...options, expectedTenantId: 'tenant-b' }).ok, false);
  assert.equal(verifySessionManifest(session.manifest, { ...options, now: '2030-01-01T00:00:00.000Z' }).ok, false);
  assert.equal(
    verifySessionManifest(session.manifest, { ...options, usedNonces: [session.manifest.lease.nonce] }).ok,
    false,
  );
  assert.equal(verifySessionManifest(session.manifest, { ...options, trustedKeys: [] }).checks.signatureValid, false);
});
