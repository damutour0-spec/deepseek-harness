import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { keyIdForPublicKey, releaseSigningPayload, signPackageRelease, verifyPackageRelease } from '../src/release-signing.ts';

const pair = generateKeyPairSync('ed25519');
const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const keyId = keyIdForPublicKey(publicKey);
const env = { RELEASE_SIGNING_PRIVATE_KEY: privateKey, RELEASE_SIGNING_PUBLIC_KEY: publicKey };
const release = { id: 'rel.signed', artifact_id: 'ba.signed', content_digest: 'sha256:' + 'a'.repeat(64) };

test('PackageRelease uses full Ed25519 signatures and verifies with a pinned public key', () => {
  const signed = signPackageRelease(release, env);
  assert.equal(signed.algorithm, 'ed25519');
  assert.equal(signed.keyId, keyId);
  assert.match(signed.signature, /^ed25519:key\.[0-9a-f]{16}:[A-Za-z0-9_-]+$/);
  assert.equal(verifyPackageRelease({ ...release, signature: signed.signature }, [{ keyId, publicKey }]), true);
  assert.equal(releaseSigningPayload(release), releaseSigningPayload({ id: release.id, artifactId: release.artifact_id, contentDigest: release.content_digest }));
});

test('tampering, unknown keys and missing signatures fail closed', () => {
  const signed = signPackageRelease(release, env);
  assert.throws(() => verifyPackageRelease({ ...release, content_digest: 'sha256:' + 'b'.repeat(64), signature: signed.signature }, [{ keyId, publicKey }]), /verification failed/);
  assert.throws(() => verifyPackageRelease({ ...release, signature: signed.signature }, []), /not trusted/);
  assert.throws(() => verifyPackageRelease(release, [{ keyId, publicKey }]), /required/);
});
