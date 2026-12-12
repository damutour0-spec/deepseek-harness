// 节点侧 SessionManifest 装载前校验（resource-manifest-contract §6.1 第 1～6 步）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SessionProtocolError,
  assertManifestDigestHeader,
  assertSessionManifest,
  bodyDigest,
  createNonceStore,
  keyIdForPublicKey,
  loadOrCreateResourceIdentity,
  loadSessionTrustedKeys,
  normalizeSessionEntries,
  signEnvelope,
  verifyEnvelope,
  verifySessionManifest,
} from '../session-protocol.mjs';
import { D, createKey, createSessionFixture } from './session-fixtures.mjs';

const fixture = createSessionFixture();

function verify(manifest = fixture.manifest, options = {}) {
  return verifySessionManifest(manifest, {
    trustedKeys: fixture.trustedSessionKeys,
    now: fixture.now,
    expectedResourceId: fixture.resource.resourceId,
    expectedTenantId: fixture.resource.tenantId,
    ...options,
  });
}

function failureCodes(result) {
  return result.failures.map((failure) => failure.code);
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error?.code, code);
    return true;
  });
}

test('SessionManifest: 治理面签发的 manifest 通过 schema/digest/签名/audience/tenant/lease/nonce/entries 全部校验', () => {
  const result = verify();
  assert.equal(result.ok, true, JSON.stringify(result.failures));
  assert.deepEqual(Object.keys(result.checks).sort(), [
    'audience', 'contentDigest', 'entriesValid', 'leaseActive', 'leaseSequence',
    'nonceUnused', 'schemaVersion', 'signatureValid', 'signingKeyBound', 'tenant',
  ]);
  assert.equal(result.checks.signingKeyBound, true);
  assert.deepEqual(result.failures, []);
  assert.equal(result.checks.contentDigest, true);
  assert.equal(result.checks.signatureValid, true);
});

test('SessionManifest: 篡改 body（entry digest）后 contentDigest 与签名同时失败', () => {
  const tampered = JSON.parse(JSON.stringify(fixture.manifest));
  tampered.entries[1].digest = D('0');
  const result = verify(tampered);
  assert.equal(result.ok, false);
  assert.ok(failureCodes(result).includes('MF_DIGEST_MISMATCH'));
  assert.ok(failureCodes(result).includes('SM_SIGNATURE_INVALID'));
});

test('SessionManifest: 拒绝未知 schemaVersion，不降级解析', () => {
  const tampered = { ...fixture.manifest, schemaVersion: 'eaagp.session-manifest/v0' };
  const result = verify(tampered);
  assert.equal(result.ok, false);
  assert.ok(failureCodes(result).includes('MF_UNSUPPORTED_VERSION'));
});

test('SessionManifest: 伪造签名/未受信密钥一律 SM_SIGNATURE_INVALID', () => {
  const forged = JSON.parse(JSON.stringify(fixture.manifest));
  forged.signature = { ...forged.signature, value: 'AAAA' + forged.signature.value.slice(4) };
  assert.ok(failureCodes(verify(forged)).includes('SM_SIGNATURE_INVALID'));

  const otherKey = createKey();
  const foreign = fixture.signManifest({ ...fixture.manifest, signingKeyId: otherKey.keyId });
  // 用另一把密钥重新签名：digest 正确，但 keyId 不在本节点信任库。
  const signedByOther = (() => {
    const digest = bodyDigest(foreign);
    return {
      ...foreign,
      contentDigest: digest,
      signature: signEnvelope('session-manifest', 'eaagp.session-manifest/v1', digest, otherKey),
    };
  })();
  const result = verify(signedByOther);
  assert.equal(result.ok, false);
  assert.ok(failureCodes(result).includes('SM_SIGNATURE_INVALID'));
});

test('SessionManifest: body signingKeyId 与信封 keyId 不一致时拒绝，一致时通过', () => {
  const matched = verify();
  assert.equal(matched.ok, true, JSON.stringify(matched.failures));
  assert.equal(matched.checks.signingKeyBound, true);
  assert.equal(matched.checks.signatureValid, true);

  const otherKey = createKey();
  const mismatched = {
    ...fixture.manifest,
    signature: signEnvelope(
      'session-manifest',
      fixture.manifest.schemaVersion,
      fixture.manifest.contentDigest,
      otherKey,
    ),
  };
  const trustedKeys = [
    ...fixture.trustedSessionKeys,
    { keyId: otherKey.keyId, publicKey: otherKey.publicKey },
  ];
  const result = verify(mismatched, { trustedKeys });
  assert.equal(result.checks.signatureValid, true);
  assert.equal(result.checks.contentDigest, true);
  assert.equal(result.checks.signingKeyBound, false);
  assert.equal(result.ok, false);
  assert.ok(failureCodes(result).includes('SM_SIGNING_KEY_MISMATCH'));
  expectCode(() => assertSessionManifest(mismatched, {
    trustedKeys,
    now: fixture.now,
    expectedResourceId: fixture.resource.resourceId,
    expectedTenantId: fixture.resource.tenantId,
  }), 'SM_SIGNING_KEY_MISMATCH');
});

test('SessionManifest v2: 替换 signedAt 破坏签名；v1 的 signedAt 仍不在签名内 (R4-01)', () => {
  const v2 = fixture.signManifest({ ...fixture.manifest, schemaVersion: 'eaagp.session-manifest/v2' });
  const signed = verify(v2);
  assert.equal(signed.ok, true, JSON.stringify(signed.failures));
  const tampered = { ...v2, signature: { ...v2.signature, signedAt: '2020-01-01T00:00:00.000Z' } };
  assert.equal(bodyDigest(tampered), v2.contentDigest);
  assert.ok(failureCodes(verify(tampered)).includes('SM_SIGNATURE_INVALID'));

  const v1 = { ...fixture.manifest, signature: { ...fixture.manifest.signature, signedAt: '2020-01-01T00:00:00.000Z' } };
  assert.equal(verify(v1).checks.signatureValid, true);
});

test('SessionManifest: audience 与 tenant 必须绑定本资源', () => {
  const wrongAudience = fixture.signManifest({
    ...fixture.manifest,
    lease: { ...fixture.manifest.lease, audience: 'dshres.tenant-a.node-99.dsh-01' },
  });
  assert.ok(failureCodes(verify(wrongAudience)).includes('SM_AUDIENCE_MISMATCH'));

  const wrongTenant = fixture.signManifest({ ...fixture.manifest, tenantId: 'tenant-b' });
  assert.ok(failureCodes(verify(wrongTenant)).includes('SM_TENANT_MISMATCH'));
  // 资源侧 tenant 绑定不一致同样拒绝（expectedTenantId 来自节点注册绑定）。
  assert.ok(failureCodes(verify(fixture.manifest, { expectedTenantId: 'tenant-b' })).includes('SM_TENANT_MISMATCH'));
});

test('SessionManifest: 过期 Lease 与已用 nonce 拒绝装载', () => {
  assert.ok(failureCodes(verify(fixture.manifest, { now: '2026-11-16T00:10:00.000Z' })).includes('LEASE_EXPIRED'));
  const replayed = verify(fixture.manifest, { usedNonces: [fixture.manifest.lease.nonce] });
  assert.equal(replayed.ok, false);
  assert.ok(failureCodes(replayed).includes('SM_NONCE_REPLAYED'));
  assert.equal(replayed.checks.leaseActive, true);
});

test('SessionManifest: entries 类型/摘要/重复/delivery/TOOL 模式逐项 fail-closed', () => {
  const base = () => JSON.parse(JSON.stringify(fixture.entries));

  const unknownType = base();
  unknownType[0].type = 'PLUGIN';
  expectCode(() => normalizeSessionEntries(unknownType), 'MF_ENTRY_TYPE_UNSUPPORTED');

  const badDigest = base();
  badDigest[1].digest = 'sha256:xyz';
  expectCode(() => normalizeSessionEntries(badDigest), 'MF_BAD_DIGEST');

  const duplicate = base();
  duplicate.push({ ...duplicate[0] });
  expectCode(() => normalizeSessionEntries(duplicate), 'MF_DUPLICATE_ENTRY');

  const badDelivery = base();
  badDelivery[0].delivery = 'ARTIFACT';
  expectCode(() => normalizeSessionEntries(badDelivery), 'MF_INVALID_DELIVERY');

  const badToolMode = base();
  badToolMode[2].metadata = { executionMode: 'INLINE' };
  expectCode(() => normalizeSessionEntries(badToolMode), 'SM_MODE_MISMATCH');

  const latest = base();
  latest[1].version = 'latest';
  expectCode(() => normalizeSessionEntries(latest), 'SM_VERSION_NOT_PINNED');

  const invalidManifest = fixture.signManifest({ ...fixture.manifest, entries: unknownType });
  const result = verify(invalidManifest);
  assert.equal(result.ok, false);
  assert.ok(failureCodes(result).includes('MF_ENTRY_TYPE_UNSUPPORTED'));
});

test('SessionManifest: assert 版本抛结构化错误，响应头 digest 必须与复算一致', () => {
  expectCode(() => assertSessionManifest({ ...fixture.manifest, schemaVersion: 'x' }, {
    trustedKeys: fixture.trustedSessionKeys,
    now: fixture.now,
  }), 'MF_UNSUPPORTED_VERSION');

  const digest = bodyDigest(fixture.manifest);
  assert.equal(assertManifestDigestHeader(fixture.manifest, digest), digest);
  assert.equal(assertManifestDigestHeader(fixture.manifest, null), null);
  expectCode(() => assertManifestDigestHeader(fixture.manifest, D('0')), 'MF_DIGEST_MISMATCH');
});

test('nonce store: 内存与文件存储都拒绝第二次使用，重启后仍能识别已用 nonce', () => {
  const memory = createNonceStore();
  assert.equal(memory.has('nonce-1'), false);
  memory.remember('nonce-1', { sessionId: 'ses.a' });
  assert.equal(memory.has('nonce-1'), true);
  expectCode(() => memory.remember('nonce-1'), 'SM_NONCE_REPLAYED');
  assert.deepEqual(memory.all(), ['nonce-1']);

  const root = mkdtempSync(join(tmpdir(), 'dsh-session-nonce-'));
  try {
    const directory = join(root, 'nonces');
    const store = createNonceStore({ directory });
    store.remember('nonce-2', { sessionId: 'ses.b', manifestDigest: D('a') });
    expectCode(() => store.remember('nonce-2'), 'SM_NONCE_REPLAYED');
    const reopened = createNonceStore({ directory });
    assert.equal(reopened.has('nonce-2'), true);
    assert.deepEqual(reopened.all(), ['nonce-2']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('resource identity: Ed25519 密钥持久化复用，签名/验签与 keyId 规则一致', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-session-identity-'));
  try {
    const first = loadOrCreateResourceIdentity(root, 'instance.test');
    const second = loadOrCreateResourceIdentity(root, 'instance.test');
    assert.equal(first.publicKey, second.publicKey);
    assert.equal(first.keyId, second.keyId);
    assert.equal(first.keyId, keyIdForPublicKey(first.publicKey));
    assert.match(first.keyId, /^key\.[0-9a-f]{16}$/);

    const digest = D('e');
    const envelope = signEnvelope('ready-evidence', 'eaagp.ready-evidence/v1', digest, first);
    const trusted = [{ keyId: first.keyId, publicKey: first.publicKey }];
    assert.equal(verifyEnvelope(envelope, 'ready-evidence', 'eaagp.ready-evidence/v1', digest, trusted), true);
    assert.equal(verifyEnvelope(envelope, 'ready-evidence', 'eaagp.ready-evidence/v1', D('f'), trusted), false);
    assert.equal(verifyEnvelope(envelope, 'session-manifest', 'eaagp.ready-evidence/v1', digest, trusted), false);
    assert.equal(verifyEnvelope(envelope, 'ready-evidence', 'eaagp.ready-evidence/v1', digest, []), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  const injected = loadOrCreateResourceIdentity(null, null, {
    env: { SESSION_RESOURCE_PRIVATE_KEY: fixture.resourceKey.privateKey },
  });
  assert.equal(injected.keyId, fixture.resourceKey.keyId);
});

test('trusted keys: 未配置信任库返回空数组（装载侧必须 fail-closed）', () => {
  assert.deepEqual(loadSessionTrustedKeys({}), []);
  const parsed = loadSessionTrustedKeys({ SESSION_TRUSTED_PUBLIC_KEYS: JSON.stringify(fixture.trustedSessionKeys) });
  assert.deepEqual(parsed, fixture.trustedSessionKeys);
  assert.ok(new SessionProtocolError('X', 'y') instanceof Error);
});
