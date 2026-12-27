// Isolated LAB fault proxy. It binds loopback only and returns the N8 503/502
// bodies. It does not forward to governance and it does not implement a route
// on the lab Caddy origin.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FAULT_PROXY_HOST = '127.0.0.1';
export const FAULT_PROXY_PORT = 18099;
export const FAULT_PROXY_PATH = '/wave2-fault';

const FAULTS = Object.freeze({
  GRANT_STORE_UNAVAILABLE: Object.freeze({
    status: 503,
    body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'GRANT_STORE_UNAVAILABLE' } },
  }),
  DECISION_STORE_UNAVAILABLE: Object.freeze({
    status: 503,
    body: { code: 'AUTHORIZATION_DECISION_UNAVAILABLE', details: { reason: 'DECISION_STORE_UNAVAILABLE' } },
  }),
  RUN_SUBMIT_FAIL: Object.freeze({
    status: 502,
    body: {
      code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
      details: { retryable: true },
      audits: ['SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED'],
    },
  }),
});

export function faultProxyUrl(port = FAULT_PROXY_PORT) {
  return `http://${FAULT_PROXY_HOST}:${port}${FAULT_PROXY_PATH}`;
}

export function assertFaultProxyUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw Object.assign(new Error('fault-proxy-url'), { code: 'fault-proxy-url' });
  }
  if (parsed.protocol !== 'http:' || parsed.hostname !== FAULT_PROXY_HOST || parsed.pathname !== FAULT_PROXY_PATH) {
    throw Object.assign(new Error('fault-proxy-url'), { code: 'fault-proxy-url' });
  }
  if (parsed.port === '14433' || parsed.port === '443') {
    throw Object.assign(new Error('fault-proxy-url'), { code: 'fault-proxy-url' });
  }
  return parsed;
}

export function applyFault(fault, enabled = true) {
  if (enabled !== true) return { ok: true, enabled: false, status: 409, body: { enabled: false, fault } };
  const spec = FAULTS[fault];
  if (!spec) throw Object.assign(new Error('fault'), { code: 'fault' });
  return { ok: true, enabled: true, fault, status: spec.status, body: spec.body };
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolveBody({});
      try {
        resolveBody(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('fault-body'), { code: 'fault-body' }));
      }
    });
    req.on('error', reject);
  });
}

export function startFaultProxy({ host = FAULT_PROXY_HOST, port = 0 } = {}) {
  if (host !== FAULT_PROXY_HOST) throw Object.assign(new Error('fault-proxy-host'), { code: 'fault-proxy-host' });
  const events = [];
  let enabledFault = null;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${FAULT_PROXY_HOST}`);
      if (url.pathname !== FAULT_PROXY_PATH) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'NOT_FOUND' }));
        return;
      }
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ enabledFault, events }));
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'METHOD' }));
        return;
      }
      const body = await readBody(req);
      if (body.scope !== 'isolated-lab') {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'SCOPE' }));
        return;
      }
      if (body.enabled === false) {
        enabledFault = null;
        events.push({ fault: body.fault ?? null, enabled: false });
        const cleared = applyFault(body.fault ?? 'RUN_SUBMIT_FAIL', false);
        res.writeHead(cleared.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(cleared.body));
        return;
      }
      const applied = applyFault(body.fault, true);
      enabledFault = body.fault;
      events.push({ fault: body.fault, enabled: true, status: applied.status });
      res.writeHead(applied.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(applied.body));
    } catch (error) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: error.code || 'fault' }));
    }
  });
  return new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      const bound = typeof address === 'object' && address ? address.port : port;
      resolveListen({
        host,
        port: bound,
        url: faultProxyUrl(bound),
        events,
        stop() {
          return new Promise((resolveStop, rejectStop) => {
            server.close((error) => (error ? rejectStop(error) : resolveStop({ ok: true, events })));
          });
        },
      });
    });
  });
}

function main() {
  const dryRun = !process.argv.includes('--listen');
  if (dryRun || process.argv.includes('--dry-run')) {
    console.log(JSON.stringify({
      schema: 'wave2-fault-proxy-plan-20261227',
      execution: 'NOT_RUN',
      runStatus: 'NOT RUN',
      url: faultProxyUrl(),
      faults: Object.keys(FAULTS),
    }));
    console.log('WAVE2_FAULT_PROXY_NOT_RUN');
    return;
  }
  startFaultProxy({ port: FAULT_PROXY_PORT }).then((proxy) => {
    console.log(JSON.stringify({ execution: 'EXECUTED', url: proxy.url }));
    process.on('SIGINT', () => proxy.stop().finally(() => process.exit(0)));
  }).catch((error) => {
    console.error(`WAVE2_FAULT_PROXY_REFUSED ${error.code || error.message}`);
    process.exit(2);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
