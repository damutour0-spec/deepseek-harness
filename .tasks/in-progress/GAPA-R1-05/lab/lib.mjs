// GAPA-R1-05 LAB shared helpers: real HTTPS client (bearer human token or
// mTLS sec service cert), real PostgreSQL access, and evidence collection.
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import https from 'node:https';
import { randomUUID } from 'node:crypto';

const ROOT = process.cwd();
const require = createRequire(pathToFileURL(join(ROOT, 'governance', 'package.json')));
const { Pool } = require('pg');
const { issueToken } = await import(pathToFileURL(join(ROOT, 'governance', 'dist', 'auth-tokens.js')).href);

export const RUNTIME = process.env.R105_RUNTIME || join(process.env.LOCALAPPDATA || process.env.TEMP || '.', 'Temp', 'r105-lab');

export function loadEnv() {
  return JSON.parse(readFileSync(join(RUNTIME, 'lab-env.json'), 'utf8'));
}

export function poolOf(env) {
  return new Pool({ connectionString: env.dbUrl, max: 6 });
}

export function tokenFor(env, userId) {
  return issueToken(userId, { env: { JWT_SECRET: env.jwtSecret } });
}

function requestOnce(env, opts) {
  const { method = 'GET', path, userId, service = false, body, headers = {}, tenantId, timeoutMs = 15000 } = opts;
  const ca = readFileSync(join(env.certsDir, 'ca.crt'));
  const tls = { ca, rejectUnauthorized: false, servername: 'localhost' };
  if (service) {
    tls.cert = readFileSync(join(env.certsDir, 'sec-client.crt'));
    tls.key = readFileSync(join(env.certsDir, 'sec-client.key'));
  }
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const h = { ...headers };
  if (payload !== undefined) h['content-type'] = 'application/json';
  if (payload !== undefined) h['content-length'] = Buffer.byteLength(payload);
  if (userId) h.authorization = `Bearer ${tokenFor(env, userId)}`;
  if (tenantId) h['x-request-tenant'] = tenantId; // diagnostic only; server ignores it
  const url = new URL(env.baseUrl + path);
  return new Promise((resolve) => {
    const req = https.request({
      host: url.hostname, port: url.port, path: url.pathname + url.search, method, headers: h, ...tls, timeout: timeoutMs,
    }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ status: 0, error: String(e && e.message || e), text: '', json: null }));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

export function makeHttp(env) {
  return {
    env,
    async call(opts) { return requestOnce(env, opts); },
    human(userId, method, path, body, extra = {}) { return requestOnce(env, { method, path, body, userId, ...extra }); },
    service(method, path, body, extra = {}) { return requestOnce(env, { method, path, body, service: true, ...extra }); },
  };
}

export class Evidence {
  constructor(name) {
    this.name = name;
    this.startedAt = new Date().toISOString();
    this.checks = [];
    this.ids = {};
    this.counters = { pass: 0, fail: 0, notRun: 0 };
  }
  check(id, condition, details = {}) {
    const ok = Boolean(condition);
    this.checks.push({ id, result: ok ? 'PASS' : 'FAIL', details });
    this.counters[ok ? 'pass' : 'fail'] += 1;
    return ok;
  }
  notRun(id, reason) {
    this.checks.push({ id, result: 'NOT RUN', details: { reason } });
    this.counters.notRun += 1;
  }
  id(key, value) { this.ids[key] = value; return value; }
  summary() {
    return { name: this.name, startedAt: this.startedAt, finishedAt: new Date().toISOString(), ...this.counters, checks: this.checks, ids: this.ids };
  }
}

export function writeEvidence(dir, runId, ev, extra = {}) {
  const out = join(dir, runId);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${ev.name}.json`), JSON.stringify({ ...ev.summary(), ...extra }, null, 2));
  return out;
}

export const rid = (prefix = 'r105') => `${prefix}.${Date.now().toString(36)}.${randomUUID().slice(0, 8)}`;
export const DIGEST = (ch) => `sha256:${String(ch).repeat(64)}`;
export function assert(cond, msg) { if (!cond) throw new Error(msg); }
