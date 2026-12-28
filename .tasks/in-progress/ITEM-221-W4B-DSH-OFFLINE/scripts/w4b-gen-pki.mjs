#!/usr/bin/env node
// ============================================================================
// Wave 4 W4-B — Ephemeral Purpose-Isolated Ed25519 Key Generator
// ============================================================================
// Generates 5 distinct Ed25519 keypairs strictly for one isolated /tmp LAB run:
//   1. runtime-identity  (RIT signing; mounted /run/secrets/rit-private.pem, 0600)
//   2. release-signing   (package_release & ReleaseManifest signing + trust JSON)
//   3. session-manifest  (DELIV_SESSION_MANIFEST_* + session trust JSON)
//   4. session-lease     (DELIV_SESSION_LEASE_*)
//   5. resource-identity (node E-03 ReadyEvidence signing; public key in flt_dsh_resource)
// Private keys are written ONLY to work/secrets (0600), NEVER printed or archived.
// ============================================================================
import { createHash, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const k = argv[i];
    if (k.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[k.slice(2)] = next;
        i += 1;
      } else {
        out[k.slice(2)] = 'true';
      }
    }
  }
  return out;
}

function spkiDerSha256Hex(publicKeyPem) {
  const b64 = publicKeyPem
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  return createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');
}

function releaseStyleKeyId(publicKeyPem) {
  const digest = createHash('sha256').update(publicKeyPem.trim(), 'utf8').digest('hex');
  return `ed25519-${digest.slice(0, 16)}`;
}

function ritStyleKeyId(publicKeyPem) {
  return `rit_${spkiDerSha256Hex(publicKeyPem).slice(0, 16)}`;
}

function genEd25519(purpose) {
  const pair = generateKeyPairSync('ed25519');
  const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim() + '\n';
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString().trim() + '\n';
  const spkiSha256 = spkiDerSha256Hex(publicKey);
  const keyId = purpose === 'runtime-identity' ? ritStyleKeyId(publicKey) : releaseStyleKeyId(publicKey);
  return { purpose, privateKey, publicKey, keyId, spkiSha256 };
}

function writeSecretFile(path, content) {
  writeFileSync(path, content, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* ignore on non-POSIX */ }
}

function writePublicFile(path, content) {
  writeFileSync(path, content, { encoding: 'utf8', mode: 0o644 });
  try { chmodSync(path, 0o644); } catch { /* ignore on non-POSIX */ }
}

function escapeEnvPem(pem) {
  return pem.trim().replace(/\r?\n/g, '\\n');
}

const args = parseArgs(process.argv);
const secretsDir = args['secrets-dir'];
const certsDir = args['certs-dir'];
const envOut = args['env-fragment'];
const metaOut = args['out-meta-json'];

if (!secretsDir || !certsDir || !envOut || !metaOut) {
  console.error('Usage: w4b-gen-pki.mjs --secrets-dir <dir> --certs-dir <dir> --env-fragment <file> --out-meta-json <file>');
  process.exit(2);
}

mkdirSync(secretsDir, { recursive: true, mode: 0o700 });

const rit = genEd25519('runtime-identity');
const rel = genEd25519('release-signing');
const sm = genEd25519('session-manifest');
const sl = genEd25519('session-lease');
const res = genEd25519('resource-identity');

const fps = new Set([rit.spkiSha256, rel.spkiSha256, sm.spkiSha256, sl.spkiSha256, res.spkiSha256]);
if (fps.size !== 5) {
  console.error('FATAL: generated Ed25519 keys failed purpose-isolation uniqueness check');
  process.exit(1);
}

writeSecretFile(join(secretsDir, 'rit-private.pem'), rit.privateKey);
writeSecretFile(join(secretsDir, 'release-signing-private.pem'), rel.privateKey);
writeSecretFile(join(secretsDir, 'session-manifest-private.pem'), sm.privateKey);
writeSecretFile(join(secretsDir, 'session-lease-private.pem'), sl.privateKey);
writeSecretFile(join(secretsDir, 'resource-identity-private.pem'), res.privateKey);

writePublicFile(
  join(secretsDir, 'release-trusted-public-keys.json'),
  `${JSON.stringify({ items: [{ keyId: rel.keyId, publicKey: rel.publicKey.trim(), algorithm: 'ed25519' }] }, null, 2)}\n`,
);
writePublicFile(
  join(secretsDir, 'session-trusted-public-keys.json'),
  `${JSON.stringify({ items: [{ keyId: sm.keyId, publicKey: sm.publicKey.trim(), algorithm: 'ed25519' }] }, null, 2)}\n`,
);
writePublicFile(
  join(secretsDir, 'resource-identity-public.json'),
  `${JSON.stringify({ keyId: res.keyId, publicKey: res.publicKey.trim(), spkiSha256: res.spkiSha256 }, null, 2)}\n`,
);

const envLines = [
  `DELIV_SESSION_MANIFEST_PRIVATE_KEY_ESC='${escapeEnvPem(sm.privateKey)}'`,
  `DELIV_SESSION_MANIFEST_PUBLIC_KEY_ESC='${escapeEnvPem(sm.publicKey)}'`,
  `DELIV_SESSION_LEASE_PRIVATE_KEY_ESC='${escapeEnvPem(sl.privateKey)}'`,
  `DELIV_SESSION_LEASE_PUBLIC_KEY_ESC='${escapeEnvPem(sl.publicKey)}'`,
];
writeSecretFile(envOut, `${envLines.join('\n')}\n`);

const readCertMeta = (fileName) => {
  const pem = readFileSync(join(certsDir, fileName), 'utf8');
  const cert = new X509Certificate(pem);
  return {
    file: fileName,
    subject: cert.subject,
    issuer: cert.issuer,
    fingerprint256: cert.fingerprint256,
    validFrom: cert.validFrom,
    validTo: cert.validTo,
    subjectAltName: cert.subjectAltName ?? null,
  };
};

const metadata = {
  schema: 'eaagp.wave4.w4b-pki-metadata/v1',
  generatedAtUtc: new Date().toISOString(),
  ephemeralLabOnly: true,
  privateKeysArchived: false,
  privateKeysPrinted: false,
  purposeIsolationVerified: true,
  distinctEd25519KeypairCount: 5,
  x509: {
    ca: readCertMeta('ca.pem'),
    server: readCertMeta('server.pem'),
    nodeClient: readCertMeta('node.w4b.pem'),
  },
  ed25519PublicKeys: {
    runtimeIdentity: { purpose: rit.purpose, keyId: rit.keyId, spkiSha256: rit.spkiSha256 },
    releaseSigning: { purpose: rel.purpose, keyId: rel.keyId, spkiSha256: rel.spkiSha256 },
    sessionManifest: { purpose: sm.purpose, keyId: sm.keyId, spkiSha256: sm.spkiSha256 },
    sessionLease: { purpose: sl.purpose, keyId: sl.keyId, spkiSha256: sl.spkiSha256 },
    resourceIdentity: { purpose: res.purpose, keyId: res.keyId, spkiSha256: res.spkiSha256 },
  },
};

writeFileSync(metaOut, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  ok: true,
  purposeIsolationVerified: true,
  ritKeyId: rit.keyId,
  releaseKeyId: rel.keyId,
  sessionManifestKeyId: sm.keyId,
  resourceKeyId: res.keyId,
  nodeCertFingerprint256: metadata.x509.nodeClient.fingerprint256,
}));
