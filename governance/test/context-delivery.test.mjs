import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  assertContextDeliveryPayload,
  contextKeyId,
  openContextDelivery,
  sealContextDelivery,
  validateContextPublicKey,
} from '../src/context-delivery.ts';

function identity() {
  const pair = generateKeyPairSync('x25519');
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
  return {
    publicKey,
    keyId: contextKeyId(publicKey),
    privateKey: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
  };
}

const recipient = identity();
const binding = {
  taskId: 'run.context', assignmentId: 'asg.context', snapshotId: 'ctx.run.context',
  runtimeContextHash: 'sha256:' + 'a'.repeat(64), expiresAt: new Date(Date.now() + 60_000).toISOString(),
};
const payload = {
  schemaVersion: 1, ...binding,
  contexts: [
    { key: 'enterprise', section: 'enterprise', name: '企业规则', text: '不可覆盖', stable: true },
    { key: 'work', section: 'work', name: '工单', text: '敏感工单正文-1842', stable: false },
  ],
};

test('X25519 context delivery round-trips stable and dynamic context without exposing plaintext in envelope', () => {
  const validated = validateContextPublicKey(recipient.publicKey, recipient.keyId);
  assert.deepEqual(validated, { publicKey: recipient.publicKey, keyId: recipient.keyId });
  const envelope = sealContextDelivery(payload, recipient.publicKey, recipient.keyId, binding);
  assert.equal(envelope.algorithm, 'x25519-hkdf-sha256-aes-256-gcm');
  assert.equal(JSON.stringify(envelope).includes('敏感工单正文-1842'), false);
  const opened = openContextDelivery(envelope, recipient.privateKey, recipient.keyId, binding);
  assert.deepEqual(opened.contexts.map((item) => item.text), ['不可覆盖', '敏感工单正文-1842']);
});

test('context delivery authentication rejects ciphertext and AAD binding tampering', () => {
  const envelope = sealContextDelivery(payload, recipient.publicKey, recipient.keyId, binding);
  const tampered = { ...envelope, ciphertext: (envelope.ciphertext[0] === 'A' ? 'B' : 'A') + envelope.ciphertext.slice(1) };
  assert.throws(() => openContextDelivery(tampered, recipient.privateKey, recipient.keyId, binding));
  assert.throws(() => openContextDelivery(envelope, recipient.privateKey, recipient.keyId, { ...binding, assignmentId: 'asg.other' }));
});

test('context delivery rejects the wrong recipient key and expired payloads', () => {
  const envelope = sealContextDelivery(payload, recipient.publicKey, recipient.keyId, binding);
  const other = identity();
  assert.throws(() => openContextDelivery(envelope, other.privateKey, other.keyId, binding), /key or algorithm mismatch/);
  const expired = { ...binding, expiresAt: new Date(Date.now() - 1000).toISOString() };
  const expiredEnvelope = sealContextDelivery({ ...payload, expiresAt: expired.expiresAt }, recipient.publicKey, recipient.keyId, expired);
  assert.throws(() => openContextDelivery(expiredEnvelope, recipient.privateKey, recipient.keyId, expired), /expired/);
});

test('context payload validation fails closed on malformed context items and binding changes', () => {
  assert.throws(() => assertContextDeliveryPayload({ ...payload, taskId: 'run.other' }, binding), /binding mismatch/);
  assert.throws(() => assertContextDeliveryPayload({ ...payload, contexts: [{ key: 'bad', section: 'work' }] }, binding), /invalid governed context item/);
  assert.throws(() => validateContextPublicKey(recipient.publicKey, 'sha256:wrong'), /does not match/);
});
