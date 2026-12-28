// Lab HTTPS mTLS client. Trust comes from the window CA file and the node
// client cert/key pair inside the isolated lab182 RUN tree. SNI stays localhost.
import { X509Certificate } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { dirname } from 'node:path';
import { assertCaPem, assertLabHttpUrl, assertLabMtlsFilePath } from './wave2-executable-gate.mjs';
import { WAVE2_LAB_ORIGIN } from './wave2-reuse-manifest.mjs';

const PRIVATE_KEY_RE = /BEGIN [A-Z0-9 ]*PRIVATE KEY/;
const RIT_TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const DEFAULT_RIT_SCOPES = Object.freeze(['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read']);

function codeForKind(kind) {
  if (kind === 'ca') return 'ca-file';
  if (kind === 'cert') return 'node-cert-file';
  if (kind === 'key') return 'node-key-file';
  if (kind === 'token') return 'rit-token-file';
  return 'mtls-file';
}

function normalizePath(value) {
  return String(value ?? '').trim().replace(/\\/g, '/');
}

export const assertMtlsFilePath = assertLabMtlsFilePath;

export function assertPemCertificate(text, code = 'node-cert-file') {
  const body = String(text ?? '');
  if (!body.includes('BEGIN CERTIFICATE') || PRIVATE_KEY_RE.test(body)) {
    throw Object.assign(new Error(code), { code });
  }
  return { ok: true };
}

export function assertPemPrivateKey(text, code = 'node-key-file') {
  const body = String(text ?? '');
  if (!PRIVATE_KEY_RE.test(body) || body.includes('BEGIN CERTIFICATE')) {
    throw Object.assign(new Error(code), { code });
  }
  return { ok: true };
}

export function assertMtlsFileMode(filePath, kind, statFile = statSync, { realpath = realpathSync, runDir = null, enforceRootUid = false } = {}) {
  const code = codeForKind(kind);
  let st;
  try {
    st = statFile(filePath);
  } catch {
    throw Object.assign(new Error(code), { code });
  }
  if (!st || (typeof st.isFile === 'function' && !st.isFile())) {
    throw Object.assign(new Error(code), { code });
  }
  if (statFile === statSync) {
    let real;
    try {
      real = normalizePath(realpath(filePath));
    } catch {
      throw Object.assign(new Error(code), { code });
    }
    assertMtlsFilePath(real, kind, { runDir });
  }
  const checkPosixMode = process.platform !== 'win32' || statFile !== statSync;
  if (checkPosixMode && typeof st.mode === 'number') {
    const mode = st.mode & 0o777;
    if (kind === 'key') {
      if ((mode & 0o077) !== 0 || (mode & 0o111) !== 0) {
        throw Object.assign(new Error('node-key-mode'), { code: 'node-key-mode' });
      }
      const runningAsRoot = typeof process.getuid === 'function' && process.getuid() === 0;
      if ((enforceRootUid || runningAsRoot) && typeof st.uid === 'number' && st.uid !== 0) {
        throw Object.assign(new Error('node-key-owner'), { code: 'node-key-owner' });
      }
    } else if (kind === 'cert' || kind === 'ca') {
      if ((mode & 0o133) !== 0) {
        const modeCode = kind === 'cert' ? 'node-cert-mode' : 'ca-mode';
        throw Object.assign(new Error(modeCode), { code: modeCode });
      }
    }
  }
  return { ok: true };
}

function redactedCertFingerprint(certPem) {
  try {
    const parsed = new X509Certificate(certPem);
    const hex = String(parsed.fingerprint256 ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    if (hex.length < 12) return null;
    const prefix = hex.match(/.{2}/g)?.slice(0, 6).join(':') ?? '';
    return prefix ? `${prefix}…[redacted]` : null;
  } catch {
    return null;
  }
}

export function assertStrictTls(request) {
  assertLabHttpUrl(request?.url);
  if (request?.servername !== 'localhost') throw Object.assign(new Error('sni'), { code: 'sni' });
  if (request?.rejectUnauthorized !== true) throw Object.assign(new Error('tls-verify'), { code: 'tls-verify' });
  const runDir = request?.runDir ?? null;
  assertMtlsFilePath(request?.caFile, 'ca', { runDir });
  assertMtlsFilePath(request?.nodeCertFile, 'cert', { runDir });
  assertMtlsFilePath(request?.nodeKeyFile, 'key', { runDir });
}

export function assertAuthContext(headers, ritToken) {
  const missing = [];
  for (const key of ['x-dsh-resource-id', 'x-eaagp-session-id', 'x-eaagp-resource-id']) {
    const value = headers?.[key];
    if (typeof value !== 'string' || value.trim() === '' || value.includes('__')) missing.push(key);
  }
  if (typeof ritToken !== 'string' || ritToken.trim() === '' || ritToken.includes('__')) missing.push('rit');
  if (missing.length > 0) throw Object.assign(new Error('auth-context'), { code: 'auth-context', missing });
}

export function defaultNodeHttps(options) {
  assertLabHttpUrl(options?.url);
  if (options?.servername !== 'localhost') throw Object.assign(new Error('sni'), { code: 'sni' });
  if (options?.rejectUnauthorized !== true) throw Object.assign(new Error('tls-verify'), { code: 'tls-verify' });
  assertCaPem(options?.ca);
  assertPemCertificate(options?.cert, 'node-cert-file');
  assertPemPrivateKey(options?.key, 'node-key-file');
  const url = new URL(options.url);
  return new Promise((resolveResponse, reject) => {
    const req = https.request({
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: options.method ?? 'POST',
      servername: 'localhost',
      rejectUnauthorized: true,
      ca: options.ca,
      cert: options.cert,
      key: options.key,
      headers: options.headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolveResponse({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('error', reject);
    if (options.body != null) req.write(options.body);
    req.end();
  });
}

function loadMtlsMaterial(request, { readFile = readFileSync, statFile, realpath = realpathSync, enforceRootUid = false } = {}) {
  const effectiveStat = statFile ?? (readFile === readFileSync ? statSync : null);
  const runDir = request?.runDir ?? null;
  if (effectiveStat) {
    assertMtlsFileMode(request.caFile, 'ca', effectiveStat, { realpath, runDir, enforceRootUid });
    assertMtlsFileMode(request.nodeCertFile, 'cert', effectiveStat, { realpath, runDir, enforceRootUid });
    assertMtlsFileMode(request.nodeKeyFile, 'key', effectiveStat, { realpath, runDir, enforceRootUid });
  }
  const readUtf8 = (file) => {
    const raw = readFile(file);
    return Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '');
  };
  const ca = readUtf8(request.caFile);
  const cert = readUtf8(request.nodeCertFile);
  const key = readUtf8(request.nodeKeyFile);
  assertCaPem(ca);
  assertPemCertificate(cert, 'node-cert-file');
  assertPemPrivateKey(key, 'node-key-file');
  return {
    ca,
    cert,
    key,
    tlsMetadata: {
      servername: 'localhost',
      rejectUnauthorized: true,
      caChecked: true,
      mtlsClientCert: true,
      caFile: normalizePath(request.caFile),
      nodeCertFile: normalizePath(request.nodeCertFile),
      nodeKeyFile: normalizePath(request.nodeKeyFile),
      clientCertFingerprintPrefix: redactedCertFingerprint(cert),
    },
  };
}

export async function governedHttps(request, { ritToken, readFile = readFileSync, statFile, realpath = realpathSync, enforceRootUid = false, requestHttps = defaultNodeHttps } = {}) {
  assertStrictTls(request);
  assertAuthContext(request.headers, ritToken);
  const material = loadMtlsMaterial(request, { readFile, statFile, realpath, enforceRootUid });
  const headers = {
    ...request.headers,
    authorization: `Bearer ${ritToken}`,
  };
  const body = request.body == null ? undefined : (typeof request.body === 'string' ? request.body : JSON.stringify(request.body));
  const response = await requestHttps({
    url: request.url,
    method: request.method ?? 'POST',
    headers,
    body,
    ca: material.ca,
    cert: material.cert,
    key: material.key,
    servername: 'localhost',
    rejectUnauthorized: true,
  });
  const text = typeof response?.text === 'function' ? await response.text() : String(response?.body ?? '');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('http-json'), { code: 'http-json' });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('http-json'), { code: 'http-json' });
  }
  return {
    status: response.status,
    body: parsed,
    requestUrl: request.url,
    responseSource: 'governance',
    tls: material.tlsMetadata,
  };
}

function decodeRitMetadata(token) {
  const value = String(token ?? '').trim();
  if (!RIT_TOKEN_RE.test(value)) {
    throw Object.assign(new Error('rit-mint-invalid'), { code: 'rit-mint-invalid' });
  }
  const [headerPart, payloadPart] = value.split('.');
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    throw Object.assign(new Error('rit-mint-invalid'), { code: 'rit-mint-invalid' });
  }
  if (!header?.kid || !Number.isInteger(payload?.revocationEpoch) || !Number.isInteger(payload?.exp) || !Number.isInteger(payload?.iat)) {
    throw Object.assign(new Error('rit-mint-invalid'), { code: 'rit-mint-invalid' });
  }
  return {
    kid: String(header.kid),
    iat: payload.iat,
    exp: payload.exp,
    revocationEpoch: payload.revocationEpoch,
    scope: Array.isArray(payload.scope) ? [...payload.scope] : [],
    aud: payload.aud ?? null,
    nodeId: payload.nodeId ?? null,
    resourceId: payload.resourceId ?? null,
    tenantId: payload.tenantId ?? null,
  };
}

export async function mintRitOverMtls({
  caFile,
  nodeCertFile,
  nodeKeyFile,
  runDir = null,
  nodeId = 'node.lab.182',
  resourceId = 'dshres.lab182.node.lab.182',
  requestedScope = DEFAULT_RIT_SCOPES,
  ttlSeconds = 600,
  audience = 'eaagp-gateway',
  ritTokenFile = null,
  readFile = readFileSync,
  statFile,
  realpath = realpathSync,
  enforceRootUid = false,
  writeTokenFile = null,
  requestHttps = defaultNodeHttps,
} = {}) {
  const url = `${WAVE2_LAB_ORIGIN}/api/v1/runtime/identity/token`;
  const request = {
    method: 'POST',
    url,
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile,
    nodeCertFile,
    nodeKeyFile,
    runDir,
  };
  assertStrictTls(request);
  if (ritTokenFile) assertMtlsFilePath(ritTokenFile, 'token', { runDir });
  const material = loadMtlsMaterial(request, { readFile, statFile, realpath, enforceRootUid });
  const payload = {
    nodeId,
    resourceId,
    requestedScope: Array.isArray(requestedScope) ? [...requestedScope] : [...DEFAULT_RIT_SCOPES],
    ttlSeconds,
    audience,
  };
  const response = await requestHttps({
    url,
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
    ca: material.ca,
    cert: material.cert,
    key: material.key,
    servername: 'localhost',
    rejectUnauthorized: true,
  });
  if (Number(response?.status) !== 200) {
    throw Object.assign(new Error('rit-mint-failed'), { code: 'rit-mint-failed', status: response?.status ?? null });
  }
  const text = typeof response?.text === 'function' ? await response.text() : String(response?.body ?? '');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('rit-mint-json'), { code: 'rit-mint-json' });
  }
  const token = typeof parsed?.token === 'string' ? parsed.token.trim() : '';
  const metadata = decodeRitMetadata(token);
  if (ritTokenFile) {
    if (writeTokenFile) {
      await writeTokenFile(ritTokenFile, `${token}\n`, { mode: 0o600 });
    } else {
      mkdirSync(dirname(ritTokenFile), { recursive: true });
      writeFileSync(ritTokenFile, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
      try { chmodSync(ritTokenFile, 0o600); } catch { /* Windows ACL */ }
    }
  }
  return {
    token,
    metadata: {
      ...metadata,
      ritTokenFile: ritTokenFile ? normalizePath(ritTokenFile) : null,
      tls: material.tlsMetadata,
    },
  };
}
