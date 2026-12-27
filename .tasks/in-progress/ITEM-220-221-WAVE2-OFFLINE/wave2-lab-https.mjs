// Lab HTTPS client. Trust comes from the window CA file. SNI stays localhost.
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { assertCaPem, assertLabHttpUrl } from './wave2-executable-gate.mjs';

export function assertStrictTls(request) {
  assertLabHttpUrl(request?.url);
  if (request?.servername !== 'localhost') throw Object.assign(new Error('sni'), { code: 'sni' });
  if (request?.rejectUnauthorized !== true) throw Object.assign(new Error('tls-verify'), { code: 'tls-verify' });
  if (!request?.caFile || String(request.caFile).includes('__')) {
    throw Object.assign(new Error('ca-file'), { code: 'ca-file' });
  }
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

export async function governedHttps(request, { ritToken, readFile = readFileSync, requestHttps = defaultNodeHttps } = {}) {
  assertStrictTls(request);
  assertAuthContext(request.headers, ritToken);
  const loaded = readFile(request.caFile);
  const ca = Buffer.isBuffer(loaded) ? loaded.toString('utf8') : String(loaded ?? '');
  assertCaPem(ca);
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
    ca,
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
    tls: { servername: 'localhost', rejectUnauthorized: true, caChecked: true },
  };
}
