import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

export const CONTEXT_DELIVERY_ALGORITHM = 'x25519-hkdf-sha256-aes-256-gcm';

export type ContextDeliveryBinding = {
  taskId: string;
  assignmentId: string;
  snapshotId: string;
  runtimeContextHash: string;
  expiresAt: string;
};

export type ContextDeliveryEnvelope = {
  algorithm: typeof CONTEXT_DELIVERY_ALGORITHM;
  keyId: string;
  ephemeralPublicKey: string;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
};

export function contextKeyId(publicKey: string): string {
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'x25519') throw new Error('context delivery public key must be X25519');
  return 'sha256:' + createHash('sha256').update(key.export({ format: 'der', type: 'spki' })).digest('hex');
}

export function validateContextPublicKey(publicKey: unknown, keyId: unknown): { publicKey: string; keyId: string } {
  if (typeof publicKey !== 'string' || typeof keyId !== 'string') throw new Error('contextPublicKey/contextKeyId are required together');
  const actual = contextKeyId(publicKey);
  if (actual !== keyId) throw new Error('contextKeyId does not match contextPublicKey');
  return { publicKey, keyId: actual };
}

export function deliveryAad(binding: ContextDeliveryBinding): Buffer {
  return Buffer.from(JSON.stringify({
    schemaVersion: 1,
    taskId: binding.taskId,
    assignmentId: binding.assignmentId,
    snapshotId: binding.snapshotId,
    runtimeContextHash: binding.runtimeContextHash,
    expiresAt: binding.expiresAt,
  }));
}

export function deriveContextKey(sharedSecret: Buffer, salt: Buffer, binding: ContextDeliveryBinding): Buffer {
  return Buffer.from(hkdfSync('sha256', sharedSecret, salt, Buffer.concat([Buffer.from('dsh-context-delivery/v1\0'), deliveryAad(binding)]), 32));
}

export function sealContextDelivery(payload: unknown, recipientPublicKey: string, keyId: string, binding: ContextDeliveryBinding): ContextDeliveryEnvelope {
  validateContextPublicKey(recipientPublicKey, keyId);
  const ephemeral = generateKeyPairSync('x25519');
  const recipient = createPublicKey({ key: Buffer.from(recipientPublicKey, 'base64url'), format: 'der', type: 'spki' });
  const sharedSecret = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
  const salt = randomBytes(32);
  const iv = randomBytes(12);
  const key = deriveContextKey(sharedSecret, salt, binding);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(deliveryAad(binding));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  sharedSecret.fill(0);
  key.fill(0);
  return {
    algorithm: CONTEXT_DELIVERY_ALGORITHM,
    keyId,
    ephemeralPublicKey: ephemeral.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    salt: salt.toString('base64url'),
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
  };
}

export function assertContextDeliveryPayload(payload: any, binding: ContextDeliveryBinding, now = Date.now()) {
  if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.contexts)) throw new Error('invalid context delivery payload');
  for (const [field, value] of Object.entries({
    taskId: binding.taskId,
    assignmentId: binding.assignmentId,
    snapshotId: binding.snapshotId,
    runtimeContextHash: binding.runtimeContextHash,
    expiresAt: binding.expiresAt,
  })) {
    if (payload[field] !== value) throw new Error(`context delivery binding mismatch: ${field}`);
  }
  if (!Number.isFinite(Date.parse(binding.expiresAt)) || Date.parse(binding.expiresAt) <= now) throw new Error('context delivery expired');
  for (const item of payload.contexts) {
    if (!item || typeof item.key !== 'string' || typeof item.text !== 'string' || typeof item.section !== 'string' || !['enterprise', 'domain', 'role', 'work', 'realtime'].includes(item.section)) {
      throw new Error('invalid governed context item');
    }
  }
  return payload;
}

// Used by contract tests and local verification; production decryption lives in the self-contained node agent.
export function openContextDelivery(envelope: ContextDeliveryEnvelope, privatePkcs8: string, keyId: string, binding: ContextDeliveryBinding, now = Date.now()) {
  if (envelope.algorithm !== CONTEXT_DELIVERY_ALGORITHM || envelope.keyId !== keyId) throw new Error('context delivery key or algorithm mismatch');
  const privateKey = createPrivateKey({ key: Buffer.from(privatePkcs8, 'base64url'), format: 'der', type: 'pkcs8' });
  const ephemeralPublicKey = createPublicKey({ key: Buffer.from(envelope.ephemeralPublicKey, 'base64url'), format: 'der', type: 'spki' });
  const sharedSecret = diffieHellman({ privateKey, publicKey: ephemeralPublicKey });
  const salt = Buffer.from(envelope.salt, 'base64url');
  const key = deriveContextKey(sharedSecret, salt, binding);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
  decipher.setAAD(deliveryAad(binding));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]);
  sharedSecret.fill(0);
  key.fill(0);
  const payload = JSON.parse(plaintext.toString('utf8'));
  plaintext.fill(0);
  return assertContextDeliveryPayload(payload, binding, now);
}
