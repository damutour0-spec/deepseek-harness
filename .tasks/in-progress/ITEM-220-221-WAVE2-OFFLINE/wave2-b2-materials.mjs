// Generates isolated-lab material into a RUN directory. Nothing here is committed.
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, X509Certificate } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertCleanupPath } from './wave2-executable-gate.mjs';

const PRIVATE_MARK = `-----BEGIN ${'PRIVATE KEY'}-----`;
const RIT_PREFIX = 'EAAGP/eaagp.runtime-identity/v1\n';
const RIT_TYP = 'EAAGP-RIT/v1';
const RIT_ALG = 'EdDSA';
const RIT_ISS = 'eaagp-governance';
const RIT_AUD = 'eaagp-gateway';
const RIT_SCOPES = Object.freeze(['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read']);
const FORBIDDEN_RIT_CLAIMS = Object.freeze(['sessionId', 'session_id', 'taskId', 'task_id', 'delegatedBy']);
const PRODUCTION_SECRET_HOSTS = Object.freeze(['10.0.6.179', '192.168.1.246']);

export const READONLY_LAB_SAMPLES = Object.freeze({
  qmsProductNo: '3000042352',
  erpWorkOrder: 'AEMF-21120001',
  erpMaterialCode: '01-3-001-1157001',
  erpReadOnlyUser: 'LCCS',
});

export function assertReadonlyCopySource(sourcePath) {
  const text = String(sourcePath ?? '').replace(/\\/g, '/');
  const reasons = [];
  if (!text) reasons.push('source');
  if (text.includes('.env.prod') || text.includes('/opt/eaagp/.runtime/security') || text.includes('node.win.1')) reasons.push('production-source');
  if (text.endsWith('erp-ssh.json') || text.includes('/erp-ssh.json')) reasons.push('erp-ssh');
  return { ok: reasons.length === 0, reasons, copied: false };
}

export function assessReadonlySecretFile(name, text) {
  const base = String(name ?? '').replace(/\\/g, '/').split('/').pop();
  if (base === 'erp-ssh.json') return { ok: false, reasons: ['erp-ssh'], copied: false };
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(String(text ?? ''))) return { ok: false, reasons: ['private-key'], copied: false };
  let parsed;
  try {
    parsed = JSON.parse(String(text ?? ''));
  } catch {
    return { ok: false, reasons: ['json'], copied: false };
  }
  const reasons = [];
  let shape = {};
  if (base === 'qms-mysql.json') {
    for (const key of ['host', 'port', 'database', 'user', 'password']) {
      if (parsed?.[key] == null || parsed[key] === '') reasons.push(`missing:${key}`);
    }
    shape = {
      file: base,
      hostPresent: typeof parsed.host === 'string' && parsed.host.length > 0,
      port: Number.isInteger(parsed.port) ? parsed.port : null,
      databasePresent: typeof parsed.database === 'string' && parsed.database.length > 0,
      userPresent: typeof parsed.user === 'string' && parsed.user.length > 0,
      passwordPresent: typeof parsed.password === 'string' && parsed.password.length > 0,
      readOnly: parsed.readOnly === true,
    };
  } else if (base === 'erp-oracle.json') {
    if (parsed?.user !== READONLY_LAB_SAMPLES.erpReadOnlyUser) reasons.push('user');
    if (typeof parsed?.password !== 'string' || parsed.password.length === 0) reasons.push('missing:password');
    shape = { file: base, user: parsed?.user === READONLY_LAB_SAMPLES.erpReadOnlyUser ? READONLY_LAB_SAMPLES.erpReadOnlyUser : null, passwordPresent: typeof parsed?.password === 'string' && parsed.password.length > 0, readOnly: parsed.readOnly === true };
  } else reasons.push('name');
  const packed = JSON.stringify(shape);
  if (packed.includes(String(parsed?.password ?? '___none___'))) reasons.push('printed-secret');
  return { ok: reasons.length === 0, reasons, shape, copied: false };
}

function writeRestricted(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* Windows ACLs stay with the host. */ }
  return 0o600;
}

function writePublic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { encoding: 'utf8', mode: 0o644 });
  try { chmodSync(path, 0o644); } catch { /* host ACL */ }
}

function keyIdForPublicKey(publicKey) {
  return `key.${createHash('sha256').update(publicKey.trim()).digest('hex').slice(0, 16)}`;
}

function trustedKeyFile(path) {
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
  const privateDer = pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url');
  const keyId = keyIdForPublicKey(publicKey);
  writePublic(path, `${JSON.stringify({ items: [{ keyId, publicKey, algorithm: 'ed25519' }] }, null, 2)}\n`);
  return { keyId, privateDer, publicKey };
}

export function opensslBinPath() {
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
  return result.stdout ?? '';
}

function writeReqConfig(path, cn) {
  writeRestricted(path, `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=${cn}\n`);
}

function writeCaConfig(path) {
  writeRestricted(path, [
    '[req]',
    'distinguished_name=dn',
    'x509_extensions=v3_ca',
    'prompt=no',
    '[dn]',
    'CN=wave2-lab-ca',
    '[v3_ca]',
    'basicConstraints=critical,CA:TRUE',
    'keyUsage=critical,keyCertSign,cRLSign',
    '',
  ].join('\n'));
}

function runtimeIdentityKid(publicPem) {
  const der = createPublicKey(publicPem).export({ type: 'spki', format: 'der' });
  return `rit_${createHash('sha256').update(der).digest('hex').slice(0, 16)}`;
}

function b64urlJson(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function signLabRit(privatePem, kid, payload) {
  const header = { alg: RIT_ALG, typ: RIT_TYP, kid };
  const headerSegment = b64urlJson(header);
  const payloadSegment = b64urlJson(payload);
  const signingInput = `${RIT_PREFIX}${headerSegment}.${payloadSegment}`;
  const signature = sign(null, Buffer.from(signingInput, 'utf8'), privatePem).toString('base64url');
  return `${headerSegment}.${payloadSegment}.${signature}`;
}

export function ritAuthorizationHeader(token) {
  const value = String(token ?? '').trim();
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) {
    throw Object.assign(new Error('rit'), { code: 'rit' });
  }
  return `Bearer ${value}`;
}

export function verifyLabRit(token, publicKeyPem, expected = {}) {
  const reasons = [];
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3) return { ok: false, reasons: ['segments'] };
  const [headerSegment, payloadSegment, signature] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerSegment, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reasons: ['json'] };
  }
  const signingInput = `${RIT_PREFIX}${headerSegment}.${payloadSegment}`;
  let valid = false;
  try {
    valid = verify(null, Buffer.from(signingInput, 'utf8'), publicKeyPem, Buffer.from(signature, 'base64url'));
  } catch {
    valid = false;
  }
  if (!valid) reasons.push('signature');
  if (header?.alg !== RIT_ALG || header?.typ !== RIT_TYP) reasons.push('header');
  if (expected.kid && header?.kid !== expected.kid) reasons.push('kid');
  if (payload?.iss !== RIT_ISS) reasons.push('iss');
  if (payload?.aud !== (expected.aud ?? RIT_AUD)) reasons.push('aud');
  if (payload?.kind !== 'node') reasons.push('kind');
  if (expected.nodeId && (payload?.nodeId !== expected.nodeId || payload?.sub !== `runtime:node:${expected.nodeId}`)) reasons.push('node');
  if (expected.resourceId && payload?.resourceId !== expected.resourceId) reasons.push('resource');
  if (expected.tenantId && payload?.tenantId !== expected.tenantId) reasons.push('tenant');
  if (!Array.isArray(payload?.scope) || RIT_SCOPES.some((scope) => !payload.scope.includes(scope))) reasons.push('scope');
  if (!Number.isInteger(payload?.iat) || !Number.isInteger(payload?.exp) || payload.exp <= payload.iat) reasons.push('exp');
  if (Number.isInteger(payload?.iat) && Number.isInteger(payload?.exp) && payload.exp - payload.iat > 3600) reasons.push('ttl');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(payload?.jti ?? ''))) reasons.push('jti');
  if (payload?.revocationEpoch !== 1) reasons.push('epoch');
  for (const claim of FORBIDDEN_RIT_CLAIMS) {
    if (Object.prototype.hasOwnProperty.call(payload ?? {}, claim)) reasons.push(`forbidden:${claim}`);
  }
  return {
    ok: reasons.length === 0,
    reasons,
    kid: header?.kid ?? null,
    aud: payload?.aud ?? null,
    scope: Array.isArray(payload?.scope) ? [...payload.scope] : [],
    exp: payload?.exp ?? null,
    resourceId: payload?.resourceId ?? null,
    nodeId: payload?.nodeId ?? null,
    iss: payload?.iss ?? null,
  };
}

function issueRitMaterial(root, { nodeId, resourceId, tenantId }) {
  const pair = generateKeyPairSync('ed25519');
  const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
  if (privatePem.includes('BEGIN OPENSSH') || !privatePem.includes(PRIVATE_MARK)) {
    throw Object.assign(new Error('rit-key'), { code: 'rit-key' });
  }
  const kid = runtimeIdentityKid(publicPem);
  const fingerprint = createHash('sha256').update(createPublicKey(publicPem).export({ type: 'spki', format: 'der' })).digest('hex');
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: RIT_ISS,
    sub: `runtime:node:${nodeId}`,
    aud: RIT_AUD,
    iat: now,
    nbf: now,
    exp: now + 300,
    jti: randomBytes(18).toString('base64url'),
    tenantId,
    nodeId,
    resourceId,
    kind: 'node',
    scope: [...RIT_SCOPES],
    revocationEpoch: 1,
  };
  const token = signLabRit(privatePem, kid, payload);
  const checked = verifyLabRit(token, publicPem, { kid, nodeId, resourceId, tenantId, aud: RIT_AUD });
  if (!checked.ok) throw Object.assign(new Error('rit'), { code: 'rit', detail: checked.reasons.join(',') });
  const privatePath = join(root, 'secrets', 'rit-private.pem');
  const publicPath = join(root, 'keys', 'rit-public.pem');
  const trustPath = join(root, 'keys', 'rit-verification-keys.json');
  const tokenPath = join(root, 'auth', 'rit.token');
  writeRestricted(privatePath, privatePem.endsWith('\n') ? privatePem : `${privatePem}\n`);
  writePublic(publicPath, `${publicPem}\n`);
  writePublic(trustPath, `${JSON.stringify({
    items: [{ kid, alg: RIT_ALG, purpose: 'runtime-identity', publicKey: publicPem }],
  }, null, 2)}\n`);
  writeRestricted(tokenPath, `${token}\n`);
  return {
    kid,
    fingerprint,
    privatePath: privatePath.replace(/\\/g, '/'),
    publicPath: publicPath.replace(/\\/g, '/'),
    trustPath: trustPath.replace(/\\/g, '/'),
    tokenPath: tokenPath.replace(/\\/g, '/'),
    token,
  };
}

function writeIsolationSecrets(root) {
  const qmsPassword = randomBytes(24).toString('hex');
  const erpPassword = randomBytes(24).toString('hex');
  const qmsPath = join(root, 'secrets', 'qms-mysql.json');
  const erpPath = join(root, 'secrets', 'erp-oracle.json');
  const qms = {
    host: 'qms.lab.invalid',
    port: 3306,
    database: 'lab_qms_unset',
    user: 'lab_ro_unset',
    password: qmsPassword,
    readOnly: true,
    source: 'isolated-lab-placeholder',
  };
  const erp = {
    user: READONLY_LAB_SAMPLES.erpReadOnlyUser,
    password: erpPassword,
    readOnly: true,
    source: 'isolated-lab-placeholder',
  };
  writeRestricted(qmsPath, `${JSON.stringify(qms, null, 2)}\n`);
  writeRestricted(erpPath, `${JSON.stringify(erp, null, 2)}\n`);
  return {
    qmsPath: qmsPath.replace(/\\/g, '/'),
    erpPath: erpPath.replace(/\\/g, '/'),
    qmsUser: qms.user,
    erpUser: erp.user,
    qmsPassword,
    erpPassword,
    qmsHost: qms.host,
    erpConnect: 'lab-oracle.invalid:1521/LAB',
  };
}

function generateTls(dir, bin, nodeId) {
  const certs = join(dir, 'certs');
  const keys = join(dir, 'keys');
  mkdirSync(certs, { recursive: true });
  mkdirSync(keys, { recursive: true });
  writeCaConfig(join(certs, 'ca.cnf'));
  writeReqConfig(join(certs, 'server.cnf'), 'localhost');
  writeReqConfig(join(certs, 'node.cnf'), nodeId);
  writeReqConfig(join(certs, 'governance.cnf'), 'localhost');
  writeRestricted(join(certs, 'server.ext'), 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,DNS:lab-caddy\n');
  writeRestricted(join(certs, 'node.ext'), `basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=DNS:${nodeId},DNS:node.lab.182\n`);
  runOpenssl(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '30', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-config', 'ca.cnf', '-extensions', 'v3_ca'], certs);
  runOpenssl(bin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-config', 'server.cnf'], certs);
  runOpenssl(bin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'node.key', '-out', 'node.csr', '-config', 'node.cnf'], certs);
  runOpenssl(bin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'governance.key', '-out', 'governance.csr', '-config', 'governance.cnf'], certs);
  runOpenssl(bin, ['x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'server.pem', '-days', '30', '-sha256', '-extfile', 'server.ext'], certs);
  runOpenssl(bin, ['x509', '-req', '-in', 'node.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'node.pem', '-days', '30', '-sha256', '-extfile', 'node.ext'], certs);
  runOpenssl(bin, ['x509', '-req', '-in', 'governance.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'governance.pem', '-days', '30', '-sha256', '-extfile', 'server.ext'], certs);
  copyFileSync(join(certs, 'node.pem'), join(certs, 'node.lab.182.pem'));
  copyFileSync(join(certs, 'node.key'), join(certs, 'node.lab.182.key'));
  copyFileSync(join(certs, 'ca.key'), join(keys, 'ca.key'));
  for (const leftover of ['server.csr', 'node.csr', 'governance.csr', 'ca.cnf', 'server.cnf', 'node.cnf', 'governance.cnf', 'server.ext', 'node.ext', 'ca.srl', 'ca.key']) {
    rmSync(join(certs, leftover), { force: true });
  }
  for (const key of ['server.key', 'node.key', 'node.lab.182.key', 'governance.key']) {
    try { chmodSync(join(certs, key), 0o600); } catch { /* host ACL */ }
  }
  try { chmodSync(join(keys, 'ca.key'), 0o600); } catch { /* host ACL */ }
  const rel = (name) => join(certs, name).replace(/\\/g, '/');
  return {
    caFile: rel('ca.pem'),
    caKeyFile: join(keys, 'ca.key').replace(/\\/g, '/'),
    serverCertFile: rel('server.pem'),
    serverKeyFile: rel('server.key'),
    nodeCertFile: rel('node.lab.182.pem'),
    nodeKeyFile: rel('node.lab.182.key'),
    nodePemFile: rel('node.pem'),
    nodeKeyAliasFile: rel('node.key'),
    governanceCertFile: rel('governance.pem'),
    governanceKeyFile: rel('governance.key'),
  };
}

export function describeCertificate(pemText, caText = null) {
  const leaf = new X509Certificate(pemText);
  const facts = {
    subject: leaf.subject,
    subjectAltName: leaf.subjectAltName ?? '',
    validFrom: leaf.validFrom,
    validTo: leaf.validTo,
    ca: false,
  };
  if (caText) {
    const ca = new X509Certificate(caText);
    facts.ca = ca.ca === true;
    facts.issuedByCa = leaf.issuer === ca.subject && leaf.verify(ca.publicKey);
  }
  return facts;
}

export function generateLabMaterials(runDir, options = {}) {
  const checked = assertCleanupPath(runDir);
  if (!checked.ok) return { ok: false, reasons: checked.reasons, tls: 'NOT_GENERATED' };
  const nodeId = options.nodeId ?? 'node.lab.wave2';
  const resourceId = options.resourceId ?? 'dshres.lab';
  const tenantId = options.tenantId ?? 'tenant-a';
  const root = String(runDir).replace(/\\/g, '/');
  mkdirSync(join(root, 'keys'), { recursive: true });
  mkdirSync(join(root, 'auth'), { recursive: true });
  mkdirSync(join(root, 'secrets'), { recursive: true });
  const sessionPath = join(root, 'keys', 'session-trusted-public-keys.json');
  const releasePath = join(root, 'keys', 'release-trusted-public-keys.json');
  const session = trustedKeyFile(sessionPath);
  const release = trustedKeyFile(releasePath);
  writeRestricted(join(root, 'keys', 'session-signing.pkcs8'), `${session.privateDer}\n`);
  writeRestricted(join(root, 'keys', 'release-signing.pkcs8'), `${release.privateDer}\n`);
  const password = randomBytes(32).toString('hex');
  const jwtSecret = randomBytes(32).toString('hex');
  const passwordPath = join(root, 'auth', 'db.password');
  writeRestricted(passwordPath, `${password}\n`);
  writeRestricted(join(root, 'auth', 'jwt.secret'), `${jwtSecret}\n`);
  let rit;
  let secrets;
  try {
    secrets = writeIsolationSecrets(root);
    rit = issueRitMaterial(root, { nodeId, resourceId, tenantId });
  } catch (error) {
    return { ok: false, reasons: [error.code || 'rit'], tls: 'NOT_GENERATED' };
  }
  const bin = opensslBinPath();
  let tls = { status: 'NOT_GENERATED', reason: 'openssl-missing' };
  let certs = {};
  if (bin) {
    try {
      certs = generateTls(root, bin, nodeId);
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
    nodeId,
    resourceId,
    tenantId,
    paths: {
      sessionKeysFile: sessionPath.replace(/\\/g, '/'),
      releaseKeysFile: releasePath.replace(/\\/g, '/'),
      dbPasswordFile: passwordPath.replace(/\\/g, '/'),
      jwtSecretFile: join(root, 'auth', 'jwt.secret').replace(/\\/g, '/'),
      ritTokenFile: rit.tokenPath,
      ritPrivateKeyFile: rit.privatePath,
      ritPublicKeyFile: rit.publicPath,
      ritVerificationFile: rit.trustPath,
      qmsSecretFile: secrets.qmsPath,
      erpSecretFile: secrets.erpPath,
      secretsDir: join(root, 'secrets').replace(/\\/g, '/'),
      certsDir: join(root, 'certs').replace(/\\/g, '/'),
      ...certs,
    },
    publicKeyIds: { session: session.keyId, release: release.keyId, rit: rit.kid },
    rit: { kid: rit.kid, fingerprint: rit.fingerprint, aud: RIT_AUD, scope: [...RIT_SCOPES], ttlSeconds: 300 },
    isolation: {
      qmsHost: secrets.qmsHost,
      qmsUser: secrets.qmsUser,
      erpUser: secrets.erpUser,
      erpConnect: secrets.erpConnect,
      source: 'isolated-lab-placeholder',
      productionCredentials: false,
    },
  };
  const packed = JSON.stringify(summary);
  if (packed.includes(PRIVATE_MARK) || packed.includes(password) || packed.includes(jwtSecret) || packed.includes(rit.token) || packed.includes(secrets.qmsPassword) || packed.includes(secrets.erpPassword)) {
    return { ok: false, reasons: ['summary-leaked'], tls: 'NOT_GENERATED' };
  }
  for (const host of PRODUCTION_SECRET_HOSTS) {
    if (packed.includes(host)) return { ok: false, reasons: ['production-host'], tls: 'NOT_GENERATED' };
  }
  return summary;
}

export function labEnvTemplate() {
  return [
    '# Isolated LAB placeholders. Generate values into the RUN directory only.',
    'LAB_PG_PASSWORD=__LAB_PG_PASSWORD__',
    'LAB_JWT_SECRET=__LAB_JWT_SECRET__',
    'LAB_CA_FILE=__LAB_CA_FILE__',
    'LAB_SERVER_CERT_FILE=__LAB_SERVER_CERT_FILE__',
    'LAB_SERVER_KEY_FILE=__LAB_SERVER_KEY_FILE__',
    'LAB_NODE_CERT_FILE=__LAB_NODE_CERT_FILE__',
    'LAB_NODE_KEY_FILE=__LAB_NODE_KEY_FILE__',
    'LAB_GOVERNANCE_CERT_FILE=__LAB_GOVERNANCE_CERT_FILE__',
    'LAB_GOVERNANCE_KEY_FILE=__LAB_GOVERNANCE_KEY_FILE__',
    'LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE=__LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE__',
    'LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE=__LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE__',
    'LAB_SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__',
    'LAB_RIT_TOKEN_FILE=__LAB_RIT_TOKEN_FILE__',
    'LAB_RIT_KEY_KID=__LAB_RIT_KEY_KID__',
    'LAB_CERTS_DIR=__LAB_CERTS_DIR__',
    'LAB_SECRETS_DIR=__LAB_SECRETS_DIR__',
    'LAB_CADDY_HOST=localhost',
    '',
  ].join('\n');
}

export function opensslAvailable() {
  return opensslBinPath() != null;
}

export function materialsLookGenerated(root) {
  const base = String(root).replace(/\\/g, '/');
  return existsSync(join(base, 'keys', 'session-trusted-public-keys.json'))
    && existsSync(join(base, 'secrets', 'rit-private.pem'))
    && existsSync(join(base, 'certs', 'server.pem'))
    && existsSync(join(base, 'auth', 'db.password'));
}

export function readCertFacts(certPath, caPath, bin = opensslBinPath()) {
  const pem = readFileSync(certPath, 'utf8');
  const ca = readFileSync(caPath, 'utf8');
  const facts = describeCertificate(pem, ca);
  let text = '';
  if (bin) text = runOpenssl(bin, ['x509', '-in', certPath, '-noout', '-text'], dirname(certPath));
  const verify = bin ? spawnSync(bin, ['verify', '-CAfile', caPath, certPath], { encoding: 'utf8', windowsHide: true }) : { status: 1 };
  return {
    ...facts,
    opensslVerify: verify.status === 0,
    serverAuth: text.includes('TLS Web Server Authentication'),
    clientAuth: text.includes('TLS Web Client Authentication'),
  };
}
