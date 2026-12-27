// Generates isolated-lab material into a RUN directory. Nothing here is committed.
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertCleanupPath } from './wave2-executable-gate.mjs';

const PRIVATE_MARK = `-----BEGIN ${'PRIVATE KEY'}-----`;

function writeRestricted(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* Windows ACLs stay with the host. */ }
  return 0o600;
}

function keyIdForPublicKey(publicKey) {
  return `key.${createHash('sha256').update(publicKey.trim()).digest('hex').slice(0, 16)}`;
}

function trustedKeyFile(path) {
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
  const privateDer = pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url');
  const keyId = keyIdForPublicKey(publicKey);
  writeRestricted(path, `${JSON.stringify({ items: [{ keyId, publicKey }] }, null, 2)}\n`);
  return { keyId, privateDer };
}

function opensslBin() {
  const candidates = process.platform === 'win32'
    ? ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe']
    : ['openssl'];
  for (const bin of candidates) {
    const probe = spawnSync(bin, ['version'], { encoding: 'utf8', windowsHide: true });
    if (probe.status === 0) return bin;
  }
  return null;
}

function runOpenssl(bin, args, cwd) {
  const result = spawnSync(bin, args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) {
    throw Object.assign(new Error('openssl'), { code: 'openssl', detail: String(result.stderr ?? '').slice(0, 200) });
  }
}

function writeReqConfig(path, cn, extensions) {
  const extra = extensions ? `x509_extensions=${extensions}\n` : '';
  const block = extensions
    ? `\n[${extensions}]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n`
    : '';
  writeRestricted(path, `[req]\ndistinguished_name=dn\n${extra}prompt=no\n[dn]\nCN=${cn}\n${block}`);
}

function generateTls(dir, bin) {
  const certs = join(dir, 'certs');
  mkdirSync(certs, { recursive: true });
  const caConf = join(certs, 'ca.cnf');
  const nodeConf = join(certs, 'node.cnf');
  const govConf = join(certs, 'governance.cnf');
  const san = join(certs, 'san.cnf');
  writeReqConfig(caConf, 'wave2-lab-ca', 'v3_ca');
  writeReqConfig(nodeConf, 'node.lab.wave2');
  writeReqConfig(govConf, 'localhost');
  writeRestricted(san, 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost\n');
  const caKey = join(certs, 'ca.key');
  const caPem = join(certs, 'ca.pem');
  const nodeKey = join(certs, 'node.key');
  const nodePem = join(certs, 'node.pem');
  const nodeCsr = join(certs, 'node.csr');
  const govKey = join(certs, 'governance.key');
  const govPem = join(certs, 'governance.pem');
  const govCsr = join(certs, 'governance.csr');
  runOpenssl(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '30', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-config', 'ca.cnf', '-extensions', 'v3_ca'], certs);
  runOpenssl(bin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'node.key', '-out', 'node.csr', '-config', 'node.cnf'], certs);
  runOpenssl(bin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'governance.key', '-out', 'governance.csr', '-config', 'governance.cnf'], certs);
  runOpenssl(bin, ['x509', '-req', '-in', 'node.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'node.pem', '-days', '30', '-sha256'], certs);
  runOpenssl(bin, ['x509', '-req', '-in', 'governance.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'governance.pem', '-days', '30', '-sha256', '-extfile', 'san.cnf'], certs);
  for (const leftover of ['node.csr', 'governance.csr', 'ca.cnf', 'node.cnf', 'governance.cnf', 'san.cnf', 'ca.srl']) {
    rmSync(join(certs, leftover), { force: true });
  }
  for (const key of [caKey, nodeKey, govKey]) {
    try { chmodSync(key, 0o600); } catch { /* host ACL */ }
  }
  return {
    caFile: caPem.replace(/\\/g, '/'),
    nodeCertFile: nodePem.replace(/\\/g, '/'),
    nodeKeyFile: nodeKey.replace(/\\/g, '/'),
    governanceCertFile: govPem.replace(/\\/g, '/'),
    governanceKeyFile: govKey.replace(/\\/g, '/'),
  };
}

export function generateLabMaterials(runDir) {
  const checked = assertCleanupPath(runDir);
  if (!checked.ok) return { ok: false, reasons: checked.reasons, tls: 'NOT_GENERATED' };
  const root = String(runDir).replace(/\\/g, '/');
  mkdirSync(join(root, 'keys'), { recursive: true });
  mkdirSync(join(root, 'auth'), { recursive: true });
  const sessionPath = join(root, 'keys', 'session-trusted-public-keys.json');
  const releasePath = join(root, 'keys', 'release-trusted-public-keys.json');
  const session = trustedKeyFile(sessionPath);
  const release = trustedKeyFile(releasePath);
  writeRestricted(join(root, 'keys', 'session-signing.pkcs8'), `${session.privateDer}\n`);
  writeRestricted(join(root, 'keys', 'release-signing.pkcs8'), `${release.privateDer}\n`);
  const password = randomBytes(32).toString('hex');
  const passwordPath = join(root, 'auth', 'db.password');
  writeRestricted(passwordPath, `${password}\n`);
  const rit = randomBytes(32).toString('hex');
  const ritPath = join(root, 'auth', 'rit.token');
  writeRestricted(ritPath, `${rit}\n`);
  const bin = opensslBin();
  let tls = { status: 'NOT_GENERATED', reason: 'openssl-missing' };
  let certs = {};
  if (bin) {
    try {
      certs = generateTls(root, bin);
      tls = { status: 'GENERATED', reason: null };
    } catch (error) {
      tls = { status: 'NOT_GENERATED', reason: error.code || 'openssl' };
      certs = {};
    }
  }
  const summary = {
    ok: tls.status === 'GENERATED',
    tls: tls.status,
    tlsReason: tls.reason,
    paths: {
      sessionKeysFile: sessionPath.replace(/\\/g, '/'),
      releaseKeysFile: releasePath.replace(/\\/g, '/'),
      dbPasswordFile: passwordPath.replace(/\\/g, '/'),
      ritTokenFile: ritPath.replace(/\\/g, '/'),
      ...certs,
    },
    publicKeyIds: { session: session.keyId, release: release.keyId },
  };
  if (JSON.stringify(summary).includes(PRIVATE_MARK) || JSON.stringify(summary).includes(password) || JSON.stringify(summary).includes(rit)) {
    return { ok: false, reasons: ['summary-leaked'], tls: 'NOT_GENERATED' };
  }
  return summary;
}

export function labEnvTemplate() {
  return [
    '# Isolated LAB placeholders. Generate values into the RUN directory only.',
    'LAB_PG_PASSWORD=__LAB_PG_PASSWORD__',
    'LAB_CA_FILE=__LAB_CA_FILE__',
    'LAB_NODE_CERT_FILE=__LAB_NODE_CERT_FILE__',
    'LAB_NODE_KEY_FILE=__LAB_NODE_KEY_FILE__',
    'LAB_GOVERNANCE_CERT_FILE=__LAB_GOVERNANCE_CERT_FILE__',
    'LAB_GOVERNANCE_KEY_FILE=__LAB_GOVERNANCE_KEY_FILE__',
    'LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE=__LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE__',
    'LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE=__LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE__',
    'LAB_SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__',
    'LAB_RIT_TOKEN_FILE=__LAB_RIT_TOKEN_FILE__',
    '',
  ].join('\n');
}

export function opensslAvailable() {
  return opensslBin() != null;
}

export function materialsLookGenerated(root) {
  const base = String(root).replace(/\\/g, '/');
  return existsSync(join(base, 'keys', 'session-trusted-public-keys.json'))
    && existsSync(join(base, 'auth', 'db.password'));
}
