// Isolated decision-replay component. node-agent has no local Decision cache.
// This component is the LAB-only input that holds an old PERMIT and replays it
// without creating a new Decision. It is not a claim about node-agent.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPLAY_HOST = '127.0.0.1';
export const REPLAY_PATH = '/wave2-decision-replay';

export function replayUrl(port) {
  return `http://${REPLAY_HOST}:${port}${REPLAY_PATH}`;
}

export function assertReplayPath(target) {
  const text = String(target ?? '').replace(/\\/g, '/');
  if (!text.startsWith('/tmp/eaagp-wave2-')) {
    throw Object.assign(new Error('cache-path'), { code: 'cache-path' });
  }
  if (text.includes('..') || text.includes('*')) throw Object.assign(new Error('cache-path'), { code: 'cache-path' });
  return text;
}

export function holdOldAllow({ decisionId, tenantId, path, effect = 'PERMIT' }) {
  assertReplayPath(path);
  if (effect !== 'PERMIT' && effect !== 'ALLOW') throw Object.assign(new Error('effect'), { code: 'effect' });
  const record = {
    schema: 'wave2-isolated-decision-replay-20261227',
    source: 'isolated-decision-replay',
    nodeAgentCache: false,
    decisionId,
    tenantId,
    effect,
    path,
  };
  return { path, record };
}

export function replayHeldAllow(record, request = {}) {
  if (!record || record.nodeAgentCache !== false || record.source !== 'isolated-decision-replay') {
    throw Object.assign(new Error('replay-source'), { code: 'replay-source' });
  }
  if (record.effect !== 'PERMIT' && record.effect !== 'ALLOW') {
    throw Object.assign(new Error('effect'), { code: 'effect' });
  }
  return {
    executed: false,
    newDecision: false,
    effect: record.effect,
    decisionId: record.decisionId,
    tenantId: record.tenantId,
    tool: request.tool ?? null,
    source: record.source,
    nodeAgentCache: false,
  };
}

export function clearHeldAllow(record) {
  if (!record?.path) throw Object.assign(new Error('cache-path'), { code: 'cache-path' });
  assertReplayPath(record.path);
  return { cleared: true, path: record.path, nodeAgentCache: false };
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
        reject(Object.assign(new Error('replay-body'), { code: 'replay-body' }));
      }
    });
    req.on('error', reject);
  });
}

export function startDecisionReplay({ host = REPLAY_HOST, port = 0 } = {}) {
  if (host !== REPLAY_HOST) throw Object.assign(new Error('replay-host'), { code: 'replay-host' });
  let held = null;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${REPLAY_HOST}`);
      if (url.pathname !== REPLAY_PATH) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'NOT_FOUND' }));
        return;
      }
      const body = req.method === 'POST' ? await readBody(req) : {};
      if (body.op === 'clear') {
        const cleared = held ? clearHeldAllow(held) : { cleared: true, path: null };
        held = null;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(cleared));
        return;
      }
      if (body.op === 'hold') {
        held = holdOldAllow(body).record;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ held: true, nodeAgentCache: false }));
        return;
      }
      if (!held) {
        res.writeHead(409, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'REPLAY_EMPTY' }));
        return;
      }
      const replay = replayHeldAllow(held, body);
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify(replay));
    } catch (error) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: error.code || 'replay' }));
    }
  });
  return new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      const bound = typeof address === 'object' && address ? address.port : port;
      resolveListen({
        port: bound,
        url: replayUrl(bound),
        stop() {
          return new Promise((resolveStop, rejectStop) => {
            server.close((error) => (error ? rejectStop(error) : resolveStop({ ok: true })));
          });
        },
      });
    });
  });
}

function main() {
  console.log(JSON.stringify({
    schema: 'wave2-decision-replay-plan-20261227',
    execution: 'NOT_RUN',
    runStatus: 'NOT RUN',
    nodeAgentCache: false,
    source: 'isolated-decision-replay',
  }));
  console.log('WAVE2_DECISION_REPLAY_NOT_RUN');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
