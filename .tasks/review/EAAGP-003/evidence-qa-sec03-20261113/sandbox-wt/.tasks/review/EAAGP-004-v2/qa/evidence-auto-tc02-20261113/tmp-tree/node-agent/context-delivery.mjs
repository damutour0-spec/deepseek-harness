import {
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const CONTEXT_DELIVERY_ALGORITHM = 'x25519-hkdf-sha256-aes-256-gcm';

export function contextDeliveryAad(binding) {
  return Buffer.from(JSON.stringify({
    schemaVersion: 1,
    taskId: binding.taskId,
    assignmentId: binding.assignmentId,
    snapshotId: binding.snapshotId,
    runtimeContextHash: binding.runtimeContextHash,
    expiresAt: binding.expiresAt,
  }));
}

function deriveKey(sharedSecret, salt, binding) {
  return Buffer.from(hkdfSync('sha256', sharedSecret, salt, Buffer.concat([Buffer.from('dsh-context-delivery/v1\0'), contextDeliveryAad(binding)]), 32));
}

export function loadOrCreateContextIdentity(artifactRoot, instanceId) {
  if (!instanceId) throw new Error('INSTANCE_ID is required for context delivery');
  const file = join(artifactRoot, instanceId, 'context-key.pkcs8');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  let encoded;
  if (existsSync(file)) {
    encoded = readFileSync(file, 'utf8').trim();
  } else {
    const pair = generateKeyPairSync('x25519');
    encoded = pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
    writeFileSync(file, encoded, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  }
  try { chmodSync(file, 0o600); } catch { /* Windows ACLs are managed by the host. */ }
  const privateKey = createPrivateKey({ key: Buffer.from(encoded, 'base64url'), format: 'der', type: 'pkcs8' });
  if (privateKey.asymmetricKeyType !== 'x25519') throw new Error('context delivery private key must be X25519');
  const publicKeyObject = createPublicKey(privateKey);
  const publicDer = publicKeyObject.export({ format: 'der', type: 'spki' });
  return {
    privateKey,
    publicKey: publicDer.toString('base64url'),
    keyId: 'sha256:' + createHash('sha256').update(publicDer).digest('hex'),
  };
}

export function assertContextPayload(payload, binding, now = Date.now()) {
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
    if (!item || typeof item.key !== 'string' || typeof item.text !== 'string' || !['enterprise', 'domain', 'role', 'work', 'realtime'].includes(item.section)) throw new Error('invalid governed context item');
  }
  return payload;
}

export function decryptContextDelivery(delivery, identity, binding, now = Date.now()) {
  const envelope = delivery?.envelope;
  if (!envelope || envelope.algorithm !== CONTEXT_DELIVERY_ALGORITHM || envelope.keyId !== identity.keyId) throw new Error('context delivery key or algorithm mismatch');
  const ephemeralPublicKey = createPublicKey({ key: Buffer.from(envelope.ephemeralPublicKey, 'base64url'), format: 'der', type: 'spki' });
  const sharedSecret = diffieHellman({ privateKey: identity.privateKey, publicKey: ephemeralPublicKey });
  const salt = Buffer.from(envelope.salt, 'base64url');
  const key = deriveKey(sharedSecret, salt, binding);
  let plaintext;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
    decipher.setAAD(contextDeliveryAad(binding));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
    plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]);
    const payload = JSON.parse(plaintext.toString('utf8'));
    return assertContextPayload(payload, binding, now);
  } finally {
    sharedSecret.fill(0);
    key.fill(0);
    plaintext?.fill(0);
  }
}

export function contextSecrets(contexts) {
  const secrets = [];
  for (const item of contexts ?? []) {
    if (typeof item.text !== 'string' || !item.text) continue;
    secrets.push(item.text);
    // 模型可能在过程事件中只复述动态事实里的工单号、设备号或验收标识，而非整段正文。
    if (!item.stable && ['work', 'realtime'].includes(item.section)) {
      secrets.push(...(item.text.match(/[A-Za-z0-9][A-Za-z0-9_-]{7,}/g) ?? []));
    }
  }
  return [...new Set(secrets)].sort((left, right) => right.length - left.length);
}

export function redactContextSecrets(value, secrets) {
  const replacements = [...new Set((secrets ?? []).filter((secret) => typeof secret === 'string' && secret.length > 0))].sort((left, right) => right.length - left.length);
  const redactString = (input) => {
    let output = input;
    for (const secret of replacements) {
      output = output.split(secret).join('[REDACTED_CONTEXT]');
      const escaped = JSON.stringify(secret).slice(1, -1);
      if (escaped !== secret) output = output.split(escaped).join('[REDACTED_CONTEXT]');
    }
    return output;
  };
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map((item) => redactContextSecrets(item, replacements));
  if (value instanceof Error) return redactString(value.message);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactContextSecrets(item, replacements)]));
  return value;
}
