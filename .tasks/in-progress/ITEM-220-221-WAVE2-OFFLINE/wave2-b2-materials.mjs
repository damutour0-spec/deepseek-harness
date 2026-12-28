// Generates isolated-lab material into a RUN directory. Nothing here is committed.
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, X509Certificate } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertCleanupPath, assertLab182RunPath } from './wave2-executable-gate.mjs';

const PRIVATE_MARK = `-----BEGIN ${'PRIVATE KEY'}-----`;
const RIT_PREFIX = 'EAAGP/eaagp.runtime-identity/v1\n';
const RIT_TYP = 'EAAGP-RIT/v1';
const RIT_ALG = 'EdDSA';
const RIT_ISS = 'eaagp-governance';
const RIT_AUD = 'eaagp-gateway';
const RIT_SCOPES = Object.freeze(['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read']);
const FORBIDDEN_RIT_CLAIMS = Object.freeze(['sessionId', 'session_id', 'taskId', 'task_id', 'delegatedBy']);
const PRODUCTION_SECRET_HOSTS = Object.freeze(['10.0.6.179', '192.168.1.246']);
const AUTHORIZED_READONLY_ERP_CONNECT = '192.168.1.246:1521/topprod';
const QMS_READONLY_HOST = '10.0.6.179';
const QMS_READONLY_PORT = 3306;
const QMS_READONLY_DATABASE = 'lcmysql';
const QMS_READONLY_USER = 'eaagp_ro';
const AUTHORIZED_READONLY_COPY_SOURCES = new Set([
  '/opt/eaagp/.runtime/security/qms-mysql.json',
  '/opt/eaagp/.runtime/security/erp-oracle.json',
]);
const ERP_CONNECT_SHAPE = /^[^@\s]{1,256}$/;
const RIT_VOLATILE_CLAIMS = new Set(['iat', 'nbf', 'exp', 'jti']);
export const RIT_MAX_TTL_SECONDS = 3600;
export const RIT_REFRESH_DEFAULT_TTL_SECONDS = 3600;

export const READONLY_LAB_SAMPLES = Object.freeze({
  qmsProductNo: '3000042352',
  erpWorkOrder: 'AEMF-21120001',
  erpMaterialCode: '01-3-001-1157001',
  erpReadOnlyUser: 'LCCS',
});

function maskEnvAssignmentOnce(text, key, value) {
  const needle = `${key}=${value}`;
  const source = String(text ?? '');
  const index = source.indexOf(needle);
  if (index < 0) return source;
  return source.slice(0, index) + `${key}=` + source.slice(index + needle.length);
}

function productionHostHits(text, allowedConnectAssignment = false) {
  const scan = allowedConnectAssignment
    ? maskEnvAssignmentOnce(text, 'LAB_ERP_DB_CONNECT_STRING', AUTHORIZED_READONLY_ERP_CONNECT)
    : String(text ?? '');
  const reasons = [];
  for (const host of PRODUCTION_SECRET_HOSTS) {
    if (scan.includes(host)) reasons.push(`production-host:${host}`);
  }
  return reasons;
}

export function assessErpConnectString(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const reasons = [];
  if (!ERP_CONNECT_SHAPE.test(text)) reasons.push('erp-connect-shape');
  if (text.includes('@')) reasons.push('embedded-credential');
  if (text.includes('__') || /placeholder/i.test(text)) reasons.push('placeholder');
  if (/\.invalid\b/i.test(text)) reasons.push('invalid-placeholder');
  if (text.includes('10.0.6.179')) reasons.push('production-host:10.0.6.179');
  if (text.includes('192.168.1.246') && text !== AUTHORIZED_READONLY_ERP_CONNECT) reasons.push('production-host:192.168.1.246');
  return { ok: reasons.length === 0, reasons, value: reasons.length === 0 ? text : null };
}

function optionalSecretConnect(parsed) {
  if (!parsed || typeof parsed !== 'object' || !Object.prototype.hasOwnProperty.call(parsed, 'connectString')) {
    return { present: false, invalid: false, value: '' };
  }
  const value = parsed.connectString;
  if (value == null || value === '') return { present: false, invalid: false, value: '' };
  if (typeof value !== 'string') return { present: true, invalid: true, value: '' };
  return { present: true, invalid: false, value: value.trim() };
}

function explicitConnect(files) {
  const hasErp = Object.prototype.hasOwnProperty.call(files, 'erpConnectString');
  const hasAlias = Object.prototype.hasOwnProperty.call(files, 'connectString');
  if (!hasErp && !hasAlias) return { present: false, mismatch: false, value: '' };
  const erpValue = hasErp ? String(files.erpConnectString ?? '').trim() : null;
  const aliasValue = hasAlias ? String(files.connectString ?? '').trim() : null;
  if (hasErp && hasAlias && erpValue !== aliasValue) return { present: true, mismatch: true, value: '' };
  return { present: true, mismatch: false, value: hasErp ? erpValue : aliasValue };
}

function replaceEnvAssignment(text, key, value) {
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  if (!pattern.test(text)) return `${String(text).replace(/\n?$/, '\n')}${key}=${value}\n`;
  return String(text).replace(pattern, () => `${key}=${value}`);
}

function uniqueReasons(reasons) {
  return [...new Set(reasons)];
}

function qmsExactReadonly(parsed) {
  return Boolean(parsed)
    && typeof parsed === 'object'
    && !Array.isArray(parsed)
    && parsed.host === QMS_READONLY_HOST
    && parsed.port === QMS_READONLY_PORT
    && parsed.database === QMS_READONLY_DATABASE
    && parsed.user === QMS_READONLY_USER
    && typeof parsed.password === 'string'
    && parsed.password.length > 0;
}

function blankedJson(parsed, keys) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return JSON.stringify(parsed ?? null);
  const clone = {};
  for (const [key, value] of Object.entries(parsed)) {
    clone[key] = keys.includes(key) ? '' : value;
  }
  return JSON.stringify(clone);
}

function textHas(value, token) {
  if (typeof value === 'string') return value.includes(token);
  if (value == null || typeof value !== 'object') return false;
  return JSON.stringify(value).includes(token);
}

function tokenOutsideField(parsed, token, field) {
  return blankedJson(parsed, [field]).includes(token);
}

function qmsTokenReasons(parsed) {
  const reasons = [];
  const exact = qmsExactReadonly(parsed);
  const scan = exact ? blankedJson(parsed, ['host', 'database', 'user']) : JSON.stringify(parsed ?? {});
  reasons.push(...productionHostHits(scan, false));
  if (tokenOutsideField(parsed, QMS_READONLY_DATABASE, 'database')) reasons.push('qms-database-position');
  if (tokenOutsideField(parsed, QMS_READONLY_USER, 'user')) reasons.push('qms-user-position');
  const marked = textHas(parsed, QMS_READONLY_HOST) || textHas(parsed, QMS_READONLY_DATABASE) || textHas(parsed, QMS_READONLY_USER);
  const hostText = typeof parsed?.host === 'string' ? parsed.host : '';
  if (!exact && (marked || hostText.includes('10.0.6.'))) {
    if (parsed?.host !== QMS_READONLY_HOST) reasons.push('qms-host');
    if (parsed?.port !== QMS_READONLY_PORT) reasons.push('qms-port');
    if (parsed?.database !== QMS_READONLY_DATABASE) reasons.push('qms-database');
    if (parsed?.user !== QMS_READONLY_USER) reasons.push('qms-user');
    if (/\.invalid\b/i.test(hostText)) reasons.push('invalid-placeholder');
  }
  return reasons;
}

export function assertReadonlyCopySource(sourcePath) {
  const text = String(sourcePath ?? '').replace(/\\/g, '/');
  const reasons = [];
  const base = text.split('/').pop() ?? '';
  const authorized = AUTHORIZED_READONLY_COPY_SOURCES.has(text);
  if (!text) reasons.push('source');
  if (!authorized && (text.includes('.env.prod') || text.includes('/opt/eaagp') || text.includes('node.win.1'))) reasons.push('production-source');
  if (text.endsWith('erp-ssh.json') || text.includes('/erp-ssh.json')) reasons.push('erp-ssh');
  if (!authorized && (base === 'ragflow.json' || base === 'rit-private.pem' || base.startsWith('release-signing-'))) reasons.push('production-source');
  reasons.push(...productionHostHits(text, false));
  return { ok: reasons.length === 0, reasons: uniqueReasons(reasons), copied: false };
}

export function assessReadonlySecretFile(name, text) {
  const raw = String(text ?? '');
  const base = String(name ?? '').replace(/\\/g, '/').split('/').pop();
  if (base === 'erp-ssh.json') return { ok: false, reasons: ['erp-ssh'], copied: false };
  const reasons = [];
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(raw)) reasons.push('private-key');
  if (raw.includes('__')) reasons.push('placeholder');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    reasons.push(...productionHostHits(raw, false));
    reasons.push('json');
    return { ok: false, reasons: uniqueReasons(reasons), copied: false };
  }
  let shape = {};
  if (base === 'qms-mysql.json') {
    for (const key of ['host', 'port', 'database', 'user', 'password']) {
      if (parsed?.[key] == null || parsed[key] === '') reasons.push(`missing:${key}`);
    }
    reasons.push(...qmsTokenReasons(parsed));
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
    reasons.push(...productionHostHits(raw, false));
    if (parsed?.user !== READONLY_LAB_SAMPLES.erpReadOnlyUser) reasons.push('user');
    if (typeof parsed?.password !== 'string' || parsed.password.length === 0) reasons.push('missing:password');
    shape = { file: base, user: parsed?.user === READONLY_LAB_SAMPLES.erpReadOnlyUser ? READONLY_LAB_SAMPLES.erpReadOnlyUser : null, passwordPresent: typeof parsed?.password === 'string' && parsed.password.length > 0, readOnly: parsed.readOnly === true };
  } else {
    reasons.push(...productionHostHits(raw, false));
    reasons.push('name');
  }
  const packed = JSON.stringify(shape);
  if (typeof parsed?.password === 'string' && parsed.password.length > 0 && packed.includes(parsed.password)) reasons.push('printed-secret');
  return { ok: reasons.length === 0, reasons: uniqueReasons(reasons), shape, copied: false };
}

function readEnvValues(text) {
  const values = {};
  for (const line of String(text ?? '').split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    values[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return values;
}

function secretJson(name, text) {
  const judged = assessReadonlySecretFile(name, text);
  if (!judged.ok) return { ok: false, reasons: judged.reasons, parsed: null, shape: judged.shape ?? null };
  try {
    return { ok: true, reasons: [], parsed: JSON.parse(String(text ?? '')), shape: judged.shape };
  } catch {
    return { ok: false, reasons: ['json'], parsed: null, shape: null };
  }
}

export function validatePrewindowReadonlyEnv(envText, files = null) {
  const reasons = [];
  const text = String(envText ?? '');
  const values = readEnvValues(text);
  if (/\.invalid\b/i.test(text)) reasons.push('invalid-placeholder');
  if (text.includes('__')) reasons.push('placeholder');
  if (text.includes('erp-ssh.json')) reasons.push('erp-ssh');
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(text)) reasons.push('private-key');
  if (values.LAB_ERP_DB_USER !== READONLY_LAB_SAMPLES.erpReadOnlyUser) reasons.push('erp-user');
  const connect = assessErpConnectString(values.LAB_ERP_DB_CONNECT_STRING ?? '');
  if (!connect.ok) reasons.push(...connect.reasons);
  reasons.push(...productionHostHits(text, values.LAB_ERP_DB_CONNECT_STRING === AUTHORIZED_READONLY_ERP_CONNECT));
  if (files?.sourcePath != null) {
    const source = assertReadonlyCopySource(files.sourcePath);
    if (!source.ok) reasons.push(...source.reasons.map((item) => `source:${item}`));
  }
  if (files?.qmsText != null) {
    const qms = secretJson('qms-mysql.json', files.qmsText);
    if (!qms.ok) reasons.push(...qms.reasons.map((item) => `qms:${item}`));
    else if (/\.invalid\b/i.test(String(qms.parsed?.host ?? ''))) reasons.push('qms-placeholder');
    else if (qms.parsed?.password && text.includes(String(qms.parsed.password))) reasons.push('printed-secret');
  }
  if (files?.erpText != null) {
    const erp = secretJson('erp-oracle.json', files.erpText);
    if (!erp.ok) reasons.push(...erp.reasons.map((item) => `erp:${item}`));
    else if (values.LAB_ERP_DB_USER !== erp.parsed.user) reasons.push('erp-user-mismatch');
    else if (erp.parsed?.password && text.includes(String(erp.parsed.password))) reasons.push('printed-secret');
    else {
      const secretConnect = optionalSecretConnect(erp.parsed);
      if (secretConnect.present) {
        const judged = assessErpConnectString(secretConnect.value);
        if (!judged.ok) reasons.push('erp-placeholder');
        else if (values.LAB_ERP_DB_CONNECT_STRING !== secretConnect.value) reasons.push('erp-connect-mismatch');
      }
    }
  }
  if (files?.erpConnectString != null && String(files.erpConnectString).trim() !== values.LAB_ERP_DB_CONNECT_STRING) reasons.push('erp-connect-mismatch');
  if (files?.erpConnectString == null && files?.connectString != null && String(files.connectString).trim() !== values.LAB_ERP_DB_CONNECT_STRING) reasons.push('erp-connect-mismatch');
  return {
    ok: reasons.length === 0,
    reasons,
    owner: 'root:root',
    mode: '0600',
    passwordPrinted: false,
    forbids: ['erp-ssh.json', 'production-private-key', '.env.prod'],
  };
}

export function applyReadonlySecretHandoff(envText, files = {}) {
  const source = files.sourcePath == null ? { ok: true, reasons: [] } : assertReadonlyCopySource(files.sourcePath);
  const qms = secretJson('qms-mysql.json', files.qmsText);
  const erp = secretJson('erp-oracle.json', files.erpText);
  const reasons = [];
  if (!source.ok) reasons.push(...source.reasons.map((item) => `source:${item}`));
  if (!qms.ok) reasons.push(...qms.reasons.map((item) => `qms:${item}`));
  if (!erp.ok) reasons.push(...erp.reasons.map((item) => `erp:${item}`));
  if (typeof qms.parsed?.host === 'string' && /\.invalid\b/i.test(qms.parsed.host)) reasons.push('qms:placeholder');
  const current = readEnvValues(envText);
  if (!Object.prototype.hasOwnProperty.call(current, 'LAB_ERP_DB_CONNECT_STRING')) reasons.push('env:LAB_ERP_DB_CONNECT_STRING');
  if (!Object.prototype.hasOwnProperty.call(current, 'LAB_ERP_DB_USER')) reasons.push('env:LAB_ERP_DB_USER');
  const explicit = explicitConnect(files);
  const secretConnect = optionalSecretConnect(erp.parsed);
  let chosen = null;
  if (explicit.mismatch) reasons.push('erp-connect-mismatch');
  else if (explicit.present || secretConnect.present || secretConnect.invalid) {
    if (secretConnect.invalid && !explicit.present) reasons.push('erp-connect-shape');
    else {
      const judged = assessErpConnectString(explicit.present ? explicit.value : secretConnect.value);
      if (!judged.ok) reasons.push(...judged.reasons);
      else chosen = judged.value;
    }
    if (explicit.present && secretConnect.present && !secretConnect.invalid && explicit.value !== secretConnect.value) reasons.push('erp-connect-mismatch');
    if (!explicit.present && secretConnect.present && !secretConnect.invalid) {
      const secretJudged = assessErpConnectString(secretConnect.value);
      if (!secretJudged.ok) reasons.push(...secretJudged.reasons.map((item) => `secret:${item}`));
    }
  } else {
    const existing = assessErpConnectString(current.LAB_ERP_DB_CONNECT_STRING ?? '');
    if (existing.ok) chosen = existing.value;
    else {
      reasons.push(...existing.reasons);
      reasons.push('erp:connect');
    }
  }
  if (reasons.length > 0) return { ok: false, reasons, envText: null, printedSecret: false, passwordPrinted: false };
  const next = replaceEnvAssignment(replaceEnvAssignment(String(envText), 'LAB_ERP_DB_CONNECT_STRING', chosen), 'LAB_ERP_DB_USER', erp.parsed.user);
  if (next.includes(String(qms.parsed.password)) || next.includes(String(erp.parsed.password))) {
    return { ok: false, reasons: ['printed-secret'], envText: null, printedSecret: true, passwordPrinted: false };
  }
  const acceptance = validatePrewindowReadonlyEnv(next, files);
  const summary = {
    ok: acceptance.ok,
    reasons: acceptance.reasons,
    envText: acceptance.ok ? next : null,
    printedSecret: false,
    passwordPrinted: false,
    acceptance: {
      erpUser: acceptance.ok ? READONLY_LAB_SAMPLES.erpReadOnlyUser : null,
      connectStringPresent: acceptance.ok,
      qmsHostPresent: acceptance.ok,
      placeholderInvalid: false,
      passwordPrinted: false,
      owner: 'root:root',
      mode: '0600',
      forbids: acceptance.forbids,
    },
  };
  if (JSON.stringify(summary.acceptance).includes(String(qms.parsed.password)) || JSON.stringify(summary.acceptance).includes(String(erp.parsed.password))) {
    return { ok: false, reasons: ['printed-secret'], envText: null, printedSecret: true, passwordPrinted: false };
  }
  return summary;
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

const LAB_CA_CN = 'EAAGP LAB 182 CA';
const LAB_CA_ORG = 'EAAGP-LAB-182';

function writeReqConfig(path, cn) {
  writeRestricted(path, `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=${cn}\nO=${LAB_CA_ORG}\n`);
}

function writeCaConfig(path) {
  writeRestricted(path, [
    '[req]',
    'distinguished_name=dn',
    'x509_extensions=v3_ca',
    'prompt=no',
    '[dn]',
    `CN=${LAB_CA_CN}`,
    `O=${LAB_CA_ORG}`,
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
  const validNode = typeof payload?.nodeId === 'string' && payload.nodeId.trim() !== '' && payload?.sub === `runtime:node:${payload.nodeId}`;
  if (!validNode || (expected.nodeId && (payload?.nodeId !== expected.nodeId || payload?.sub !== `runtime:node:${expected.nodeId}`))) reasons.push('node');
  if (typeof payload?.resourceId !== 'string' || payload.resourceId.trim() === '' || (expected.resourceId && payload?.resourceId !== expected.resourceId)) reasons.push('resource');
  if (typeof payload?.tenantId !== 'string' || payload.tenantId.trim() === '' || (expected.tenantId && payload?.tenantId !== expected.tenantId)) reasons.push('tenant');
  if (!Array.isArray(payload?.scope) || RIT_SCOPES.some((scope) => !payload.scope.includes(scope))) reasons.push('scope');
  if (!Number.isInteger(payload?.iat) || !Number.isInteger(payload?.exp) || payload.exp <= payload.iat) reasons.push('exp');
  if (Number.isInteger(payload?.iat) && Number.isInteger(payload?.exp) && payload.exp - payload.iat > RIT_MAX_TTL_SECONDS) reasons.push('ttl');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(payload?.jti ?? ''))) reasons.push('jti');
  const epochValid = Number.isSafeInteger(payload?.revocationEpoch) && payload.revocationEpoch >= 1;
  const hasExpectedEpoch = expected != null
    && Object.prototype.hasOwnProperty.call(expected, 'revocationEpoch')
    && expected.revocationEpoch !== undefined;
  const expectedEpochValid = !hasExpectedEpoch
    || (Number.isSafeInteger(expected.revocationEpoch)
      && expected.revocationEpoch >= 1
      && payload?.revocationEpoch === expected.revocationEpoch);
  if (!epochValid || !expectedEpochValid) reasons.push('epoch');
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
    revocationEpoch: epochValid ? payload.revocationEpoch : null,
    resourceId: payload?.resourceId ?? null,
    nodeId: payload?.nodeId ?? null,
    iss: payload?.iss ?? null,
  };
}

function readRitParts(token) {
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3) return null;
  try {
    return {
      header: JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')),
      payload: JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')),
    };
  } catch {
    return null;
  }
}

export function assessLabRitForUse(token, publicKeyPem, expected = {}, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || token.trim() === '') return { ok: false, reasons: ['missing'], expired: false, kid: null };
  const verified = verifyLabRit(token, publicKeyPem, expected);
  const decoded = readRitParts(token);
  const reasons = verified.ok ? [] : [...verified.reasons];
  const exp = decoded?.payload?.exp;
  const iat = decoded?.payload?.iat;
  const now = Number(nowSeconds);
  if (!Number.isInteger(now)) reasons.push('now');
  if (!Number.isInteger(exp) || !Number.isInteger(iat) || exp <= now) reasons.push('expired');
  if (Number.isInteger(exp) && Number.isInteger(iat) && (exp - iat <= 0 || exp - iat > RIT_MAX_TTL_SECONDS)) reasons.push('ttl');
  if (expected.jti && decoded?.payload?.jti !== expected.jti) reasons.push('stale');
  const unique = [...new Set(reasons)];
  return {
    ok: unique.length === 0,
    reasons: unique,
    expired: unique.includes('expired'),
    kid: verified.kid ?? decoded?.header?.kid ?? null,
    aud: verified.aud ?? null,
    scope: verified.scope ?? [],
    revocationEpoch: verified.revocationEpoch ?? null,
    ttlSeconds: Number.isInteger(exp) && Number.isInteger(iat) ? exp - iat : null,
    exp: Number.isInteger(exp) ? exp : null,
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
  const checked = verifyLabRit(token, publicPem, { kid, nodeId, resourceId, tenantId, aud: RIT_AUD, revocationEpoch: 1 });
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

function stableRitClaims(payload) {
  const stable = {};
  for (const [key, value] of Object.entries(payload ?? {})) {
    if (!RIT_VOLATILE_CLAIMS.has(key)) stable[key] = value;
  }
  return stable;
}

export function refreshLabRitToken(runDir, options = {}) {
  const checked = assertCleanupPath(runDir);
  if (!checked.ok) return { ok: false, reasons: checked.reasons, written: false };
  const root = String(runDir).replace(/\\/g, '/');
  const privatePath = join(root, 'secrets', 'rit-private.pem');
  const publicPath = join(root, 'keys', 'rit-public.pem');
  const trustPath = join(root, 'keys', 'rit-verification-keys.json');
  const tokenPath = join(root, 'auth', 'rit.token');
  let privatePem = '';
  let publicPem = '';
  let previous = '';
  let kid = '';
  try {
    privatePem = readFileSync(privatePath, 'utf8');
    publicPem = readFileSync(publicPath, 'utf8').trim();
    const trust = JSON.parse(readFileSync(trustPath, 'utf8'));
    kid = trust?.items?.[0]?.kid ?? '';
  } catch {
    return { ok: false, reasons: ['material'], written: false };
  }
  if (!existsSync(tokenPath)) return { ok: false, reasons: ['missing'], written: false };
  try {
    previous = readFileSync(tokenPath, 'utf8').trim();
  } catch {
    return { ok: false, reasons: ['missing'], written: false };
  }
  if (!previous) return { ok: false, reasons: ['missing'], written: false };
  if (!kid || kid !== runtimeIdentityKid(publicPem)) return { ok: false, reasons: ['kid'], written: false };
  const prevExpected = { kid };
  if (Object.prototype.hasOwnProperty.call(options, 'expectedRevocationEpoch') && options.expectedRevocationEpoch !== undefined) {
    prevExpected.revocationEpoch = options.expectedRevocationEpoch;
  }
  // verifyLabRit validates signature, claims, TTL <= 3600, and positive safe-int revocationEpoch without
  // rejecting an already-expired previous token, so a valid expired epoch-N token can be refreshed safely.
  const verified = verifyLabRit(previous, publicPem, prevExpected);
  if (!verified.ok) return { ok: false, reasons: verified.reasons, written: false };
  const decoded = readRitParts(previous);
  const ttl = options.ttlSeconds ?? RIT_REFRESH_DEFAULT_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl <= 0 || ttl > RIT_MAX_TTL_SECONDS) return { ok: false, reasons: ['ttl'], written: false };
  if (Object.prototype.hasOwnProperty.call(options, 'nowSeconds') && options.nowSeconds !== undefined
    && (!Number.isSafeInteger(options.nowSeconds) || options.nowSeconds <= 0)) {
    return { ok: false, reasons: ['now'], written: false };
  }
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const previousEpoch = decoded.payload.revocationEpoch;
  const payload = { ...decoded.payload, iat: now, nbf: now, exp: now + ttl, jti: randomBytes(18).toString('base64url') };
  if (payload.revocationEpoch !== previousEpoch
    || JSON.stringify(stableRitClaims(payload)) !== JSON.stringify(stableRitClaims(decoded.payload))) {
    return { ok: false, reasons: ['claims'], written: false };
  }
  const token = signLabRit(privatePem, kid, payload);
  const expectedPost = {
    kid,
    nodeId: payload.nodeId,
    resourceId: payload.resourceId,
    tenantId: payload.tenantId,
    aud: payload.aud,
    revocationEpoch: previousEpoch,
  };
  const checkedToken = verifyLabRit(token, publicPem, expectedPost);
  if (!checkedToken.ok) return { ok: false, reasons: checkedToken.reasons, written: false };
  const assessed = assessLabRitForUse(token, publicPem, { ...expectedPost, jti: payload.jti }, now);
  if (!assessed.ok) return { ok: false, reasons: assessed.reasons, written: false };
  const previousExpired = Number.isInteger(decoded.payload.exp) ? decoded.payload.exp <= now : false;
  const summary = {
    ok: true,
    written: true,
    kid,
    revocationEpoch: payload.revocationEpoch,
    previousRevocationEpoch: previousEpoch,
    previousExpired,
    ttlSeconds: ttl,
    iat: payload.iat,
    exp: payload.exp,
    aud: payload.aud,
    scope: [...payload.scope],
    claimsUnchanged: true,
    regeneratedKey: false,
    regeneratedCa: false,
    tokenPrinted: false,
    path: tokenPath.replace(/\\/g, '/'),
    requestedMode: 0o600,
  };
  const packed = JSON.stringify(summary);
  if (packed.includes(token) || packed.includes(previous) || packed.includes(privatePem) || packed.includes(PRIVATE_MARK)) {
    return { ok: false, reasons: ['printed'], written: false };
  }
  writeRestricted(tokenPath, `${token}\n`);
  return summary;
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
  writeRestricted(join(certs, 'server.ext'), 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,DNS:lab-caddy\n');
  const san = [...new Set([nodeId, 'node.lab.182', 'node.lab.wave2'])].map((name) => `DNS:${name}`).join(',');
  writeRestricted(join(certs, 'node.ext'), `basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=${san}\n`);
  runOpenssl(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '30', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-config', 'ca.cnf', '-extensions', 'v3_ca'], certs);
  runOpenssl(bin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-config', 'server.cnf'], certs);
  runOpenssl(bin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'node.lab.182.key', '-out', 'node.csr', '-config', 'node.cnf'], certs);
  runOpenssl(bin, ['x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'server.pem', '-days', '30', '-sha256', '-extfile', 'server.ext'], certs);
  runOpenssl(bin, ['x509', '-req', '-in', 'node.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'node.lab.182.pem', '-days', '30', '-sha256', '-extfile', 'node.ext'], certs);
  copyFileSync(join(certs, 'ca.key'), join(keys, 'ca.key'));
  for (const leftover of ['server.csr', 'node.csr', 'ca.cnf', 'server.cnf', 'node.cnf', 'server.ext', 'node.ext', 'ca.srl', 'ca.key']) {
    rmSync(join(certs, leftover), { force: true });
  }
  for (const key of ['server.key', 'node.lab.182.key']) {
    try { chmodSync(join(certs, key), 0o600); } catch { /* host ACL */ }
  }
  for (const pub of ['ca.pem', 'server.pem', 'node.lab.182.pem']) {
    try { chmodSync(join(certs, pub), 0o644); } catch { /* host ACL */ }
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
  const checked = assertLab182RunPath(runDir);
  if (!checked.ok) return { ok: false, reasons: checked.reasons, tls: 'NOT_GENERATED' };
  // node.lab.wave2 stays only as an extra certificate SAN, or when a caller passes it explicitly.
  const nodeId = options.nodeId ?? 'node.lab.182';
  const resourceId = options.resourceId ?? 'dshres.lab182.node.lab.182';
  const tenantId = options.tenantId ?? 'tenant-a';
  const root = String(runDir).replace(/\\/g, '/');
  mkdirSync(join(root, 'keys'), { recursive: true });
  mkdirSync(join(root, 'auth'), { recursive: true });
  const secretsDir = join(root, 'secrets');
  mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  try { chmodSync(secretsDir, 0o700); } catch { /* Windows ACLs stay with the host. */ }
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
    rit: { kid: rit.kid, fingerprint: rit.fingerprint, aud: RIT_AUD, scope: [...RIT_SCOPES], ttlSeconds: 300, refreshMaxTtlSeconds: RIT_MAX_TTL_SECONDS, tokenFrozen: false },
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
    'LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE=__LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE__',
    'LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE=__LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE__',
    'LAB_SESSION_RESOURCE_ID=__LAB_SESSION_RESOURCE_ID__',
    'LAB_RIT_TOKEN_FILE=__LAB_RIT_TOKEN_FILE__',
    'LAB_RIT_KEY_KID=__LAB_RIT_KEY_KID__',
    'LAB_RIT_KEY_FINGERPRINT=__LAB_RIT_KEY_FINGERPRINT__',
    'LAB_CERTS_DIR=__LAB_CERTS_DIR__',
    'LAB_SECRETS_DIR=__LAB_SECRETS_DIR__',
    'LAB_EVIDENCE_DIR=__LAB_EVIDENCE_DIR__',
    'LAB_NODE_AGENT_DIR=__LAB_NODE_AGENT_DIR__',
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
