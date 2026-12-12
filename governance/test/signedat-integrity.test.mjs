// R4-01 signedAt：三处签名输入字节必须一致，且 v2 不得回退到 v1。
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { keyIdForPublicKey } from '../src/release-signing.ts';
import {
  RELEASE_MANIFEST_SCHEMA_VERSION,
  RELEASE_MANIFEST_SCHEMA_VERSION_V2,
  SESSION_LEASE_SCHEMA_VERSION,
  SESSION_MANIFEST_SCHEMA_VERSION,
  SESSION_MANIFEST_SCHEMA_VERSION_V2,
  signDetached,
  signatureMaterial,
  verifyDetached,
} from '../src/delivery/schema.ts';
import {
  RELEASE_MANIFEST_SCHEMA_VERSION as ASSET_V1,
  RELEASE_MANIFEST_SCHEMA_VERSION_V2 as ASSET_V2,
  manifestSignatureInput,
} from '../src/asset-production.ts';
import {
  SESSION_MANIFEST_SCHEMA_VERSION as NODE_V1,
  SESSION_MANIFEST_SCHEMA_VERSION_V2 as NODE_V2,
  signatureInput as nodeSignatureInput,
} from '../../node-agent/session-protocol.mjs';

const AT = '2026-12-12T04:27:00.000Z';
const DIGEST = `sha256:${'ab'.repeat(32)}`;

test('signedAt signature bytes agree across release, session and the node', () => {
  assert.equal(ASSET_V1, RELEASE_MANIFEST_SCHEMA_VERSION);
  assert.equal(ASSET_V2, RELEASE_MANIFEST_SCHEMA_VERSION_V2);
  assert.equal(NODE_V1, SESSION_MANIFEST_SCHEMA_VERSION);
  assert.equal(NODE_V2, SESSION_MANIFEST_SCHEMA_VERSION_V2);

  const sessionV1 = `EAAGP/${SESSION_MANIFEST_SCHEMA_VERSION}/session-manifest\n${DIGEST}`;
  assert.equal(signatureMaterial(SESSION_MANIFEST_SCHEMA_VERSION, 'session-manifest', DIGEST, AT), sessionV1);
  assert.equal(nodeSignatureInput(SESSION_MANIFEST_SCHEMA_VERSION, 'session-manifest', DIGEST, AT), sessionV1);

  const sessionV2 = `EAAGP/${SESSION_MANIFEST_SCHEMA_VERSION_V2}/session-manifest\n${DIGEST}\n${AT}`;
  assert.equal(signatureMaterial(SESSION_MANIFEST_SCHEMA_VERSION_V2, 'session-manifest', DIGEST, AT), sessionV2);
  assert.equal(nodeSignatureInput(SESSION_MANIFEST_SCHEMA_VERSION_V2, 'session-manifest', DIGEST, AT), sessionV2);

  const releaseV1 = `EAAGP/${RELEASE_MANIFEST_SCHEMA_VERSION}/release-manifest\n${DIGEST}`;
  assert.equal(signatureMaterial(RELEASE_MANIFEST_SCHEMA_VERSION, 'release-manifest', DIGEST, AT), releaseV1);
  assert.equal(manifestSignatureInput(RELEASE_MANIFEST_SCHEMA_VERSION, 'release-manifest', DIGEST, AT), releaseV1);

  const releaseV2 = `EAAGP/${RELEASE_MANIFEST_SCHEMA_VERSION_V2}/release-manifest\n${DIGEST}\n${AT}`;
  assert.equal(signatureMaterial(RELEASE_MANIFEST_SCHEMA_VERSION_V2, 'release-manifest', DIGEST, AT), releaseV2);
  assert.equal(manifestSignatureInput(RELEASE_MANIFEST_SCHEMA_VERSION_V2, 'release-manifest', DIGEST, AT), releaseV2);
});

test('v2 signedAt tamper fails closed; v1 and lease signedAt stay outside the signature', () => {
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const config = {
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey,
    keyId: keyIdForPublicKey(publicKey),
  };
  const keys = [{ keyId: config.keyId, publicKey }];
  const moved = '2020-01-01T00:00:00.000Z';

  const v2 = signDetached('session-manifest', SESSION_MANIFEST_SCHEMA_VERSION_V2, DIGEST, config, AT);
  assert.equal(v2.signedAt, AT);
  assert.equal(verifyDetached(v2, 'session-manifest', SESSION_MANIFEST_SCHEMA_VERSION_V2, DIGEST, keys), true);
  assert.equal(verifyDetached({ ...v2, signedAt: moved }, 'session-manifest', SESSION_MANIFEST_SCHEMA_VERSION_V2, DIGEST, keys), false);
  assert.equal(verifyDetached(v2, 'session-manifest', SESSION_MANIFEST_SCHEMA_VERSION, DIGEST, keys), false);
  assert.throws(
    () => verifyDetached({ ...v2, signedAt: '2026-12-12T04:27:00Z' }, 'session-manifest', SESSION_MANIFEST_SCHEMA_VERSION_V2, DIGEST, keys),
    (error) => error.code === 'SIG_SIGNED_AT_INVALID',
  );

  const v1 = signDetached('session-manifest', SESSION_MANIFEST_SCHEMA_VERSION, DIGEST, config, AT);
  assert.equal(verifyDetached({ ...v1, signedAt: moved }, 'session-manifest', SESSION_MANIFEST_SCHEMA_VERSION, DIGEST, keys), true);

  const lease = signDetached('session-lease', SESSION_LEASE_SCHEMA_VERSION, DIGEST, config, AT);
  assert.equal(verifyDetached({ ...lease, signedAt: moved }, 'session-lease', SESSION_LEASE_SCHEMA_VERSION, DIGEST, keys), true);
});
