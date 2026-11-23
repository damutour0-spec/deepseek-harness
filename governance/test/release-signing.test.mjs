import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { keyIdForPublicKey, loadReleaseSigningConfig, RELEASE_SIGNING_KEY_REQUIRED, releaseSigningPayload, signPackageRelease, verifyPackageRelease } from '../src/release-signing.ts';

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

function assertSigningKeyRequired(run, messagePattern) {
  try {
    run();
    assert.fail('expected RELEASE_SIGNING_KEY_REQUIRED');
  } catch (error) {
    assert.equal(error.status, 503);
    assert.equal(error.statusCode, 503);
    assert.equal(error.code, RELEASE_SIGNING_KEY_REQUIRED);
    assert.match(error.message, messagePattern);
    // 与 v1.ts / asset-production.ts 的 wrap/fail 口径一致：有 status/code 时不得回落到 500 INTERNAL。
    assert.equal(error.status ?? 500, 503);
    assert.equal(error.code ?? 'INTERNAL', RELEASE_SIGNING_KEY_REQUIRED);
  }
}

test('missing signing key is 503 RELEASE_SIGNING_KEY_REQUIRED, not 500 INTERNAL', () => {
  assertSigningKeyRequired(() => loadReleaseSigningConfig({}), /RELEASE_SIGNING_PRIVATE_KEY or RELEASE_SIGNING_PRIVATE_KEY_FILE is required/);
  assertSigningKeyRequired(() => loadReleaseSigningConfig({ AUTH_DISABLED: 'false' }), /RELEASE_SIGNING_PRIVATE_KEY or RELEASE_SIGNING_PRIVATE_KEY_FILE is required/);
  assertSigningKeyRequired(() => signPackageRelease(release, { AUTH_DISABLED: 'false' }), /RELEASE_SIGNING_PRIVATE_KEY or RELEASE_SIGNING_PRIVATE_KEY_FILE is required/);
});

test('unreadable signing key file is 503 RELEASE_SIGNING_KEY_REQUIRED', () => {
  const missing = join(mkdtempSync(join(tmpdir(), 'relsign-')), 'missing.pem');
  assertSigningKeyRequired(
    () => loadReleaseSigningConfig({ AUTH_DISABLED: 'false', RELEASE_SIGNING_PRIVATE_KEY_FILE: missing }),
    /RELEASE_SIGNING_PRIVATE_KEY_FILE could not be read/,
  );
});

test('AUTH_DISABLED development fallback still loads a signing config', () => {
  const config = loadReleaseSigningConfig({ AUTH_DISABLED: 'true' });
  assert.equal(typeof config.keyId, 'string');
  assert.match(config.keyId, /^key\.[0-9a-f]{16}$/);
  const signed = signPackageRelease(release, { AUTH_DISABLED: 'true' });
  assert.equal(signed.keyId, config.keyId);
  assert.equal(verifyPackageRelease({ ...release, signature: signed.signature }, [{ keyId: config.keyId, publicKey: config.publicKey }]), true);
});

test('configured key file still signs when AUTH_DISABLED is false', () => {
  const dir = mkdtempSync(join(tmpdir(), 'relsign-'));
  const privFile = join(dir, 'private.pem');
  const pubFile = join(dir, 'public.pem');
  writeFileSync(privFile, privateKey, { encoding: 'utf8' });
  writeFileSync(pubFile, publicKey, { encoding: 'utf8' });
  const signed = signPackageRelease(release, {
    AUTH_DISABLED: 'false',
    RELEASE_SIGNING_PRIVATE_KEY_FILE: privFile,
    RELEASE_SIGNING_PUBLIC_KEY_FILE: pubFile,
  });
  assert.equal(signed.keyId, keyId);
  assert.equal(verifyPackageRelease({ ...release, signature: signed.signature }, [{ keyId, publicKey }]), true);
});
