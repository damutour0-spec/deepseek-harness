// TC-P1-IMPL-DELIV-01 切片 S3.1：SessionManifest 生成/签发/验签 + 不变量。
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { keyIdForPublicKey } from '../src/release-signing.ts';
import {
  RELEASE_MANIFEST_SCHEMA_VERSION,
  SESSION_MANIFEST_SCHEMA_VERSION_V2,
  bodyDigest,
  signDetached,
  verifyDetached,
} from '../src/delivery/schema.ts';
import { buildSessionManifest, verifySessionManifest } from '../src/delivery/session-manifest.ts';
import { D, T0, createDeliveryFixture } from './deliv-fixture.mjs';

const fixture = createDeliveryFixture();

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error?.code, code);
    return true;
  });
}

test('session manifest: builds a signed, digest-bound manifest with a pinned release and an ISSUED lease', () => {
  const result = fixture.buildSession();
  const { manifest, lease } = result;

  assert.equal(manifest.schemaVersion, SESSION_MANIFEST_SCHEMA_VERSION_V2);
  assert.equal(manifest.tenantId, 'tenant-a');
  assert.equal(manifest.releaseId, 'rel_001');
  assert.equal(manifest.releaseManifestDigest, fixture.buildReleaseManifest().contentDigest);
  assert.deepEqual(manifest.resolvedVersion, {
    releaseId: 'rel_001', revision: 3, digest: D('8'), reason: 'GRANT_PINNED',
  });
  assert.equal(result.contentDigest, bodyDigest(manifest));
  assert.equal(manifest.contentDigest, bodyDigest(manifest));
  assert.equal(manifest.signature.purpose, 'session-manifest');
  assert.equal(verifyDetached(manifest.signature, 'session-manifest', manifest.schemaVersion, result.contentDigest, fixture.trustedSessionKeys), true);

  // 条目必须是 ReleaseManifest 的精确子集，且强制项齐全。
  const releaseEntries = fixture.buildReleaseManifest().entries;
  assert.equal(manifest.entries.length, releaseEntries.length);
  for (const entry of manifest.entries) {
    const source = releaseEntries.find((candidate) => candidate.type === entry.type && candidate.ref === entry.ref);
    assert.ok(source, `${entry.type}/${entry.ref} exists in ReleaseManifest`);
    assert.equal(entry.version, source.version);
    assert.equal(entry.digest, source.digest);
    assert.equal(entry.delivery, source.delivery);
    assert.equal(entry.mandatory, source.mandatory);
  }

  // 能力裁剪只减不增：只保留 Grant 声明的精确版本。
  assert.deepEqual(manifest.authorization.allowedCapabilities.skills, ['skill.quality.anomaly-analysis@1.4.0']);
  assert.deepEqual(manifest.authorization.allowedCapabilities.tools, ['tool.mes.read_workorder@2.1.0']);
  assert.deepEqual(manifest.authorization.allowedCapabilities.dataScopes, ['QMS-READ']);
  assert.deepEqual(manifest.authorization.toolExecutionModes, ['GATEWAY']);

  // Lease：ISSUED 非 ACTIVE，绑定 Manifest digest 与资源 audience。
  assert.equal(lease.status, 'ISSUED');
  assert.equal(lease.sessionManifestDigest, manifest.contentDigest);
  assert.equal(lease.resourceId, manifest.resource.resourceId);
  assert.equal(lease.nonce, manifest.lease.nonce);
  assert.equal(lease.sequence, 1);
  assert.ok(Date.parse(manifest.lease.expiresAt) > Date.parse(manifest.lease.issuedAt));

  const verification = verifySessionManifest(manifest, {
    trustedKeys: fixture.trustedSessionKeys,
    expectedResourceId: manifest.resource.resourceId,
    expectedTenantId: 'tenant-a',
    now: T0,
  });
  assert.equal(verification.ok, true);
  assert.deepEqual(verification.failures, []);
  assert.equal(verification.checks.signatureValid, true);
  assert.equal(verification.checks.contentDigest, true);
  assert.equal(verification.checks.audience, true);
  assert.equal(verification.checks.nonceUnused, true);
});

test('session manifest: tampering, wrong audience, expired lease and nonce replay fail closed', () => {
  const { manifest } = fixture.buildSession();

  const tampered = { ...manifest, roleRevision: '9.9' };
  const tamperedCheck = verifySessionManifest(tampered, {
    trustedKeys: fixture.trustedSessionKeys,
    expectedResourceId: manifest.resource.resourceId,
    now: T0,
  });
  assert.equal(tamperedCheck.ok, false);
  assert.equal(tamperedCheck.checks.contentDigest, false);
  assert.ok(tamperedCheck.failures.some((failure) => failure.code === 'MF_DIGEST_MISMATCH'));

  const wrongAudience = verifySessionManifest(manifest, {
    trustedKeys: fixture.trustedSessionKeys,
    expectedResourceId: 'dshres.tenant-a.node-01.dsh-99',
    now: T0,
  });
  assert.equal(wrongAudience.checks.audience, false);

  const expired = verifySessionManifest(manifest, {
    trustedKeys: fixture.trustedSessionKeys,
    now: '2026-11-16T01:00:00.000Z',
  });
  assert.equal(expired.checks.leaseActive, false);

  const replay = verifySessionManifest(manifest, {
    trustedKeys: fixture.trustedSessionKeys,
    now: T0,
    usedNonces: [manifest.lease.nonce],
  });
  assert.equal(replay.checks.nonceUnused, false);
  assert.ok(replay.failures.some((failure) => failure.code === 'SM_NONCE_REPLAYED'));

  const unknownKey = verifySessionManifest(manifest, {
    trustedKeys: [fixture.trustedLeaseKeys[0]],
    now: T0,
  });
  assert.equal(unknownKey.checks.signatureValid, false);
  assert.ok(unknownKey.failures.some((failure) => failure.code === 'SM_SIGNATURE_INVALID'));
});

test('session manifest: grant, resource and release invariants reject escalation and stale bindings', () => {
  expectCode(() => fixture.buildSession({ grant: fixture.grant({ status: 'REVOKED' }) }), 'GRANT_NOT_ACTIVE');
  expectCode(() => fixture.buildSession({ grant: fixture.grant({ expiresAt: '2026-11-15T00:00:00Z' }) }), 'GRANT_EXPIRED');
  expectCode(
    () => fixture.buildSession({ grant: fixture.grant({ allowedCapabilities: { skills: [], tools: ['tool.mes.delete_workorder@9.9.9'], contexts: [], dataScopes: [] } }) }),
    'SM_CAPABILITY_ESCALATION',
  );
  expectCode(
    () => fixture.buildSession({ grant: fixture.grant({ allowedCapabilities: { skills: ['skill.quality.anomaly-analysis@1.3.0'], tools: [], contexts: [], dataScopes: [] } }) }),
    'SM_CAPABILITY_ESCALATION',
  );
  expectCode(() => fixture.buildSession({ grant: fixture.grant({ releaseContentDigest: D('0') }) }), 'GRANT_VERSION_MISMATCH');
  expectCode(() => fixture.buildSession({ grant: fixture.grant({ subject: { userId: 'lisi', orgPositionIds: [] } }) }), 'GRANT_SUBJECT_MISMATCH');
  expectCode(() => fixture.buildSession({ resource: fixture.resource({ attestationExpiresAt: '2026-11-15T00:00:00Z' }) }), 'SHR_ATTESTATION_EXPIRED');
  expectCode(() => fixture.buildSession({ resource: fixture.resource({ runtimeVersion: '0.1.0' }) }), 'RUNTIME_VERSION_NOT_SUPPORTED');
  expectCode(() => fixture.buildSession({ resource: fixture.resource({ tenantId: 'tenant-b' }) }), 'READY_RESOURCE_NOT_ELIGIBLE');
  expectCode(() => fixture.buildSession({ leaseTtlSeconds: 1000 }), 'LEASE_TTL_INVALID');
});

test('session manifest: release signature/digest and entry schema are fail-closed', () => {
  const releaseManifest = fixture.buildReleaseManifest();
  const tamperedRelease = { ...releaseManifest, roleRevision: '9.9' };
  expectCode(() => fixture.buildSession({ releaseManifest: tamperedRelease }), 'MF_DIGEST_MISMATCH');
  expectCode(
    () => fixture.buildSession({
      releaseManifest,
      releaseTrustedKeys: fixture.trustedSessionKeys,
    }),
    'MF_SIGNATURE_INVALID',
  );

  const duplicate = fixture.buildReleaseManifest({
    entries: [...fixture.buildReleaseManifest().entries, fixture.buildReleaseManifest().entries[0]],
  });
  expectCode(() => fixture.buildSession({ releaseManifest: duplicate }), 'MF_DUPLICATE_ENTRY');

  const badDigest = fixture.buildReleaseManifest({
    entries: fixture.buildReleaseManifest().entries.map((entry) => entry.type === 'ROLE' ? { ...entry, digest: 'sha256:XYZ' } : entry),
  });
  expectCode(() => fixture.buildSession({ releaseManifest: badDigest }), 'MF_BAD_DIGEST');

  const latest = fixture.buildReleaseManifest({
    entries: fixture.buildReleaseManifest().entries.map((entry) => entry.type === 'SKILL' ? { ...entry, version: 'latest' } : entry),
  });
  expectCode(() => fixture.buildSession({ releaseManifest: latest }), 'SM_VERSION_NOT_PINNED');
});

test('session manifest: a signed manifest cannot be forged with a different signing key', () => {
  const result = fixture.buildSession();
  const forged = {
    ...result.manifest,
    signature: signDetached(
      'session-manifest',
      result.manifest.schemaVersion,
      result.contentDigest,
      fixture.leaseConfig,
    ),
  };
  const verification = verifySessionManifest(forged, {
    trustedKeys: fixture.trustedSessionKeys,
    now: T0,
  });
  assert.equal(verification.checks.signatureValid, false);
});

test('session manifest: body signingKeyId must match signature.keyId (R4-01)', () => {
  const consistent = fixture.buildSession();
  const consistentCheck = verifySessionManifest(consistent.manifest, {
    trustedKeys: fixture.trustedSessionKeys,
    now: T0,
  });
  assert.equal(consistentCheck.ok, true, JSON.stringify(consistentCheck.failures));
  assert.equal(consistentCheck.checks.signingKeyBound, true);
  assert.equal(consistent.manifest.signingKeyId, consistent.manifest.signature.keyId);

  const other = generateKeyPairSync('ed25519');
  const otherPublicKey = other.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const otherConfig = {
    privateKey: other.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: otherPublicKey,
    keyId: keyIdForPublicKey(otherPublicKey),
  };
  const bothKeys = [
    { keyId: fixture.releaseConfig.keyId, publicKey: fixture.releaseConfig.publicKey },
    { keyId: otherConfig.keyId, publicKey: otherConfig.publicKey },
  ];
  const release = fixture.buildReleaseManifest();
  const mismatchedRelease = {
    ...release,
    signature: signDetached('release-manifest', RELEASE_MANIFEST_SCHEMA_VERSION, release.contentDigest, otherConfig),
  };
  assert.equal(mismatchedRelease.signingKeyId, fixture.releaseConfig.keyId);
  assert.notEqual(mismatchedRelease.signature.keyId, mismatchedRelease.signingKeyId);
  assert.equal(
    verifyDetached(mismatchedRelease.signature, 'release-manifest', RELEASE_MANIFEST_SCHEMA_VERSION, release.contentDigest, bothKeys),
    true,
  );
  expectCode(() => fixture.buildSession({
    releaseManifest: mismatchedRelease,
    releaseTrustedKeys: bothKeys,
  }), 'MF_SIGNING_KEY_MISMATCH');

  const mismatchedSession = {
    ...consistent.manifest,
    signature: signDetached('session-manifest', consistent.manifest.schemaVersion, consistent.contentDigest, otherConfig),
  };
  const sessionCheck = verifySessionManifest(mismatchedSession, {
    trustedKeys: [
      ...fixture.trustedSessionKeys,
      { keyId: otherConfig.keyId, publicKey: otherConfig.publicKey },
    ],
    now: T0,
  });
  assert.equal(sessionCheck.checks.signatureValid, true);
  assert.equal(sessionCheck.checks.contentDigest, true);
  assert.equal(sessionCheck.checks.signingKeyBound, false);
  assert.equal(sessionCheck.ok, false);
  assert.ok(sessionCheck.failures.some((failure) => failure.code === 'SM_SIGNING_KEY_MISMATCH'));
});

test('session manifest v2: replacing signedAt breaks the signature and leaves contentDigest unchanged (R4-01)', () => {
  const { manifest, contentDigest } = fixture.buildSession();
  assert.equal(manifest.schemaVersion, SESSION_MANIFEST_SCHEMA_VERSION_V2);
  const tampered = {
    ...manifest,
    signature: { ...manifest.signature, signedAt: '2020-01-01T00:00:00.000Z' },
  };
  assert.equal(bodyDigest(tampered), contentDigest);
  const verification = verifySessionManifest(tampered, {
    trustedKeys: fixture.trustedSessionKeys,
    now: T0,
  });
  assert.equal(verification.checks.contentDigest, true);
  assert.equal(verification.checks.signatureValid, false);
  assert.equal(verification.ok, false);
});

test('session manifest: unsupported schemaVersion is rejected without downgrade', () => {
  const verification = verifySessionManifest({ schemaVersion: 'eaagp.session-manifest/v9', entries: [] }, {
    trustedKeys: fixture.trustedSessionKeys,
  });
  assert.equal(verification.checks.schemaVersion, false);
  assert.ok(verification.failures.some((failure) => failure.code === 'MF_UNSUPPORTED_VERSION'));
});

test('session manifest: build rejects an unrestricted optional entry with an invalid delivery', () => {
  const release = fixture.buildReleaseManifest({
    entries: fixture.buildReleaseManifest().entries.map((entry) => entry.type === 'TOOL' ? { ...entry, delivery: 'ARTIFACT' } : entry),
  });
  expectCode(() => fixture.buildSession({ releaseManifest: release }), 'MF_INVALID_DELIVERY');
});

test('session manifest: lease TTL is clamped by the grant expiry', () => {
  const result = fixture.buildSession({
    grant: fixture.grant({ expiresAt: '2026-11-16T00:01:00.000Z' }),
    leaseTtlSeconds: 300,
  });
  assert.equal(result.lease.expiresAt, '2026-11-16T00:01:00.000Z');
  assert.equal(result.lease.ttlSeconds, 60);
});
