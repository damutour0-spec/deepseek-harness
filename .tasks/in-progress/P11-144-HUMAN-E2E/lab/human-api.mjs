// Item 160 lab API rerun. Synthetic human HMAC tokens and a local node cert.
// Not WeCom SSO, not production. AUTH_DISABLED is not used. GET only.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import { labTmp, redact, repoRoot } from '../../P11-UI-SMOKE/lab/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceRoot = resolve(here, '..');
const require = createRequire(resolve(repoRoot, 'governance/package.json'));
const { Client } = require('pg');
const state = JSON.parse(readFileSync(resolve(labTmp, 'state.json'), 'utf8'));
const ids = state.ids;
const ca = readFileSync(state.caCert);
const nodeCert = readFileSync(state.nodeCert);
const nodeKey = readFileSync(state.nodeKey);
const apiDir = resolve(evidenceRoot, 'api');
const runDir = resolve(evidenceRoot, 'runs');
mkdirSync(apiDir, { recursive: true });
mkdirSync(runDir, { recursive: true });

const results = [];
const LIST_KEYS = ['sessionId', 'status', 'tenantId', 'manifestRef', 'expiresAt', 'resourceId'];

function record(id, outcome, detail) {
  results.push({ id, outcome, ...detail });
  console.log(`${outcome} ${id} ${detail.note || ''}`);
}

function httpsGet(url, { cert, key, token } = {}) {
  const target = new URL(url);
  return new Promise((resolveResult, rejectResult) => {
    const req = https.request({
      hostname: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      ca,
      cert,
      key,
      rejectUnauthorized: true,
      servername: 'localhost',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 500) }; }
        resolveResult({
          status: res.statusCode,
          headers: {
            'cache-control': res.headers['cache-control'] ?? null,
            'x-eaagp-manifest-digest': res.headers['x-eaagp-manifest-digest'] ?? null,
          },
          data,
        });
      });
    });
    req.on('error', rejectResult);
    req.end();
  });
}

function save(name, payload) {
  const text = JSON.stringify(redact(payload), null, 2);
  if (text.includes('LAB_NONCE_SENTINEL')) throw new Error(`${name} still contains the lab nonce sentinel`);
  writeFileSync(resolve(apiDir, name), `${text}\n`);
}

function errorCode(data) {
  if (!data) return null;
  if (typeof data.error === 'string') return data.error;
  return data.error?.code ?? data.code ?? null;
}

function containsNodeIdentity(data) {
  return JSON.stringify(data ?? {}).includes('NODE_IDENTITY_REQUIRED');
}

function listKeysOk(item) {
  const keys = Object.keys(item).sort();
  return keys.length === LIST_KEYS.length && LIST_KEYS.every((key) => keys.includes(key));
}

function listUrl(resourceId, tenantId, status) {
  const params = new URLSearchParams({ resourceId, limit: '100' });
  if (tenantId) params.set('tenantId', tenantId);
  if (status) params.set('status', status);
  return `${state.governanceUrl}/api/v1/market/sessions?${params.toString()}`;
}

async function sessionStatus(client, sessionId) {
  const { rows } = await client.query('SELECT status FROM market_session WHERE session_id=$1', [sessionId]);
  return rows[0]?.status ?? null;
}

async function main() {
  if (state.authDisabled !== false || state.syntheticHumanSession !== true || state.notProduction !== true) {
    throw new Error('lab state is not the expected synthetic local lab');
  }
  const client = new Client({ connectionString: state.databaseUrl });
  await client.connect();
  const before = {};
  for (const sessionId of Object.values(ids.sessions)) before[sessionId] = await sessionStatus(client, sessionId);

  const health = await httpsGet(`${state.governanceUrl}/healthz`);
  record('LAB-health', health.status === 200 ? 'PASS' : 'FAIL', { note: `healthz ${health.status}` });

  const admin = { token: state.adminToken };
  const outsider = { token: state.outsiderToken };
  const tenantB = { token: state.tenantBToken };
  const nodeTls = { cert: nodeCert, key: nodeKey };

  const defaultList = await httpsGet(listUrl(ids.resourceMain, ids.tenantA), admin);
  save('h-admin-list-default.sanitized.json', { status: defaultList.status, body: defaultList.data });
  const defaultItems = defaultList.data?.items ?? [];
  const defaultIds = new Set(defaultItems.map((item) => item.sessionId));
  const defaultOk = defaultList.status === 200
    && !containsNodeIdentity(defaultList.data)
    && defaultItems.every((item) => item.tenantId === ids.tenantA && item.resourceId === ids.resourceMain && listKeysOk(item))
    && defaultIds.has(ids.sessions.manifestReady)
    && defaultIds.has(ids.sessions.loadFailed)
    && !defaultIds.has(ids.sessions.ready)
    && !defaultIds.has(ids.sessions.tenantB);
  record('A-08-human-list', defaultOk ? 'PASS' : 'FAIL', {
    note: `human admin default list ${defaultList.status} ${errorCode(defaultList.data) || ''} count=${defaultItems.length} nodeIdentity=${containsNodeIdentity(defaultList.data)}`,
  });

  const readyList = await httpsGet(listUrl(ids.resourceMain, ids.tenantA, 'READY'), admin);
  save('h-admin-list-ready.sanitized.json', { status: readyList.status, body: readyList.data });
  const readyHit = (readyList.data?.items ?? []).find((item) => item.sessionId === ids.sessions.ready);
  record('A-03-human-ready', readyList.status === 200 && readyHit?.status === 'READY' && readyHit.tenantId === ids.tenantA ? 'PASS' : 'FAIL', {
    note: `status=READY ${readyList.status} ${errorCode(readyList.data) || ''}`,
  });

  const beforeManifest = await sessionStatus(client, ids.sessions.manifestReady);
  const manifest = await httpsGet(`${state.governanceUrl}/api/v1/market/sessions/${encodeURIComponent(ids.sessions.manifestReady)}/manifest`, admin);
  const afterManifest = await sessionStatus(client, ids.sessions.manifestReady);
  save('h-admin-manifest-f03.sanitized.json', { status: manifest.status, headers: manifest.headers, body: manifest.data });
  const grantKeys = manifest.data?.session?.grant ? Object.keys(manifest.data.session.grant).sort() : [];
  const manifestOk = manifest.status === 200
    && !containsNodeIdentity(manifest.data)
    && manifest.data?.manifest
    && manifest.data?.session?.sessionId === ids.sessions.manifestReady
    && manifest.data?.lease
    && manifest.data?.serverTime
    && grantKeys.every((key) => ['expiresAt', 'grantId', 'status'].includes(key))
    && beforeManifest === 'MANIFEST_READY'
    && afterManifest === 'MANIFEST_READY';
  record('A-05-human-F03', manifestOk ? 'PASS' : 'FAIL', {
    note: `F-03 human manifest ${manifest.status} ${errorCode(manifest.data) || ''} status ${beforeManifest}->${afterManifest}`,
  });

  const readyManifestBefore = await sessionStatus(client, ids.sessions.ready);
  const readyManifest = await httpsGet(`${state.governanceUrl}/api/v1/market/sessions/${encodeURIComponent(ids.sessions.ready)}/manifest`, admin);
  const readyManifestAfter = await sessionStatus(client, ids.sessions.ready);
  save('h-admin-manifest-ready-session.sanitized.json', { status: readyManifest.status, headers: readyManifest.headers, body: readyManifest.data });
  record('A-05-human-F04', readyManifest.status === 200 && readyManifest.data?.session?.status === 'READY' && readyManifestAfter === readyManifestBefore ? 'PASS' : 'FAIL', {
    note: `F-04 human manifest ${readyManifest.status} db ${readyManifestBefore}->${readyManifestAfter}`,
  });

  const crossSpecified = await httpsGet(listUrl(ids.resourceMain, ids.tenantB), admin);
  save('h-cross-tenant-specified.sanitized.json', { status: crossSpecified.status, body: crossSpecified.data });
  record('A-08-cross-tenant-specified', crossSpecified.status === 403 && errorCode(crossSpecified.data) === 'AUTHZ_DENIED' && !containsNodeIdentity(crossSpecified.data) ? 'PASS' : 'FAIL', {
    note: `admin tenantId=tenant-b ${crossSpecified.status} ${errorCode(crossSpecified.data)}`,
  });

  const crossDefault = await httpsGet(listUrl(ids.resourceTenantB), admin);
  save('h-cross-tenant-default.sanitized.json', { status: crossDefault.status, body: crossDefault.data });
  record('A-08-cross-tenant-resource', crossDefault.status === 403 && !containsNodeIdentity(crossDefault.data) ? 'PASS' : 'FAIL', {
    note: `admin default tenant on tenant-b resource ${crossDefault.status} ${errorCode(crossDefault.data)}`,
  });

  const crossManifest = await httpsGet(`${state.governanceUrl}/api/v1/market/sessions/${encodeURIComponent(ids.sessions.tenantB)}/manifest`, admin);
  save('h-cross-tenant-manifest.sanitized.json', { status: crossManifest.status, body: crossManifest.data });
  record('A-08-cross-tenant-manifest', crossManifest.status === 404 && errorCode(crossManifest.data) === 'SESSION_NOT_FOUND' && !crossManifest.data?.manifest ? 'PASS' : 'FAIL', {
    note: `admin manifest tenant-b session ${crossManifest.status} ${errorCode(crossManifest.data)}`,
  });

  const outsiderList = await httpsGet(listUrl(ids.resourceMain, ids.tenantA), outsider);
  save('h-outsider-list.sanitized.json', { status: outsiderList.status, body: outsiderList.data });
  record('A-08-outsider-list', outsiderList.status === 403 && !containsNodeIdentity(outsiderList.data) ? 'PASS' : 'FAIL', {
    note: `no-membership list ${outsiderList.status} ${errorCode(outsiderList.data)}`,
  });

  const outsiderManifest = await httpsGet(`${state.governanceUrl}/api/v1/market/sessions/${encodeURIComponent(ids.sessions.manifestReady)}/manifest`, outsider);
  save('h-outsider-manifest.sanitized.json', { status: outsiderManifest.status, body: outsiderManifest.data });
  record('A-08-outsider-manifest', outsiderManifest.status === 404 && errorCode(outsiderManifest.data) === 'SESSION_NOT_FOUND' && !outsiderManifest.data?.manifest ? 'PASS' : 'FAIL', {
    note: `no-membership manifest ${outsiderManifest.status} ${errorCode(outsiderManifest.data)}`,
  });

  const memberBOnA = await httpsGet(listUrl(ids.resourceMain, ids.tenantA), tenantB);
  save('h-tenant-b-on-a.sanitized.json', { status: memberBOnA.status, body: memberBOnA.data });
  record('A-08-tenant-b-on-a', memberBOnA.status === 403 && errorCode(memberBOnA.data) === 'AUTHZ_DENIED' ? 'PASS' : 'FAIL', {
    note: `tenant-b admin reads tenant-a ${memberBOnA.status} ${errorCode(memberBOnA.data)}`,
  });

  const memberBOwn = await httpsGet(listUrl(ids.resourceTenantB, ids.tenantB, 'READY'), tenantB);
  save('h-tenant-b-own.sanitized.json', { status: memberBOwn.status, body: memberBOwn.data });
  const ownHit = (memberBOwn.data?.items ?? []).find((item) => item.sessionId === ids.sessions.tenantB);
  record('A-08-tenant-b-own', memberBOwn.status === 200 && ownHit?.tenantId === ids.tenantB ? 'PASS' : 'FAIL', {
    note: `tenant-b admin own list ${memberBOwn.status} ${errorCode(memberBOwn.data) || ''}`,
  });

  const anon = await httpsGet(listUrl(ids.resourceMain, ids.tenantA));
  save('h-anon-list.sanitized.json', { status: anon.status, body: anon.data });
  record('A-08-anon', anon.status === 401 ? 'PASS' : 'FAIL', { note: `no token ${anon.status} ${errorCode(anon.data)}` });

  const humanSuspended = await httpsGet(listUrl(ids.resourceSuspended, ids.tenantA), admin);
  save('h-suspended.sanitized.json', { status: humanSuspended.status, body: humanSuspended.data });
  record('A-08-human-suspended', humanSuspended.status === 403 && errorCode(humanSuspended.data) === 'SHR_RESOURCE_SUSPENDED' && !containsNodeIdentity(humanSuspended.data) ? 'PASS' : 'FAIL', {
    note: `human reaches resource gate ${humanSuspended.status} ${errorCode(humanSuspended.data)}`,
  });

  const nodeList = await httpsGet(listUrl(ids.resourceMain), nodeTls);
  save('n-list-default.sanitized.json', { status: nodeList.status, body: nodeList.data });
  const nodeItems = nodeList.data?.items ?? [];
  const nodeIds = new Set(nodeItems.map((item) => item.sessionId));
  record('A-02-node-list', nodeList.status === 200 && !containsNodeIdentity(nodeList.data) && nodeIds.has(ids.sessions.manifestReady) && nodeIds.has(ids.sessions.loadFailed) && !nodeIds.has(ids.sessions.ready) && nodeItems.every(listKeysOk) ? 'PASS' : 'FAIL', {
    note: `node mTLS default list ${nodeList.status} ${errorCode(nodeList.data) || ''} count=${nodeItems.length}`,
  });

  const nodeReadyBefore = await sessionStatus(client, ids.sessions.ready);
  const nodeManifest = await httpsGet(`${state.governanceUrl}/api/v1/market/sessions/${encodeURIComponent(ids.sessions.ready)}/manifest`, nodeTls);
  const nodeReadyAfter = await sessionStatus(client, ids.sessions.ready);
  save('n-manifest-non-ready.sanitized.json', { status: nodeManifest.status, headers: nodeManifest.headers, body: nodeManifest.data });
  record('A-05-node-non-manifest-ready', nodeManifest.status === 200 && nodeReadyBefore === 'READY' && nodeReadyAfter === 'READY' ? 'PASS' : 'FAIL', {
    note: `node manifest F-04 ${nodeManifest.status} db ${nodeReadyBefore}->${nodeReadyAfter}; F-03 was not requested with the node cert`,
  });

  const nodeSuspended = await httpsGet(listUrl(ids.resourceSuspended), nodeTls);
  const nodeNoAttest = await httpsGet(listUrl(ids.resourceNoAttest), nodeTls);
  const nodeCross = await httpsGet(listUrl(ids.resourceTenantB), nodeTls);
  save('n-suspended.sanitized.json', { status: nodeSuspended.status, body: nodeSuspended.data });
  save('n-no-attest.sanitized.json', { status: nodeNoAttest.status, body: nodeNoAttest.data });
  save('n-cross-tenant.sanitized.json', { status: nodeCross.status, body: nodeCross.data });
  record('A-08-node-negative', nodeSuspended.status === 403 && errorCode(nodeSuspended.data) === 'SHR_RESOURCE_SUSPENDED' && nodeNoAttest.status === 403 && errorCode(nodeNoAttest.data) === 'SHR_ATTESTATION_INVALID' ? 'PASS' : 'FAIL', {
    note: `suspended ${nodeSuspended.status} ${errorCode(nodeSuspended.data)}; no-attest ${nodeNoAttest.status} ${errorCode(nodeNoAttest.data)}`,
  });
  record('A-09-node-cross', nodeCross.status === 403 && errorCode(nodeCross.data) === 'SHR_TENANT_MISMATCH' ? 'PASS' : 'FAIL', {
    note: `node tenant-b resource ${nodeCross.status} ${errorCode(nodeCross.data)}`,
  });

  const after = {};
  for (const sessionId of Object.values(ids.sessions)) after[sessionId] = await sessionStatus(client, sessionId);
  await client.end();
  const unchanged = Object.keys(before).every((sessionId) => before[sessionId] === after[sessionId]);
  writeFileSync(resolve(runDir, 'status-before-after.json'), `${JSON.stringify({ before, after, unchanged, manifestReadyStill: after[ids.sessions.manifestReady] === 'MANIFEST_READY' }, null, 2)}\n`);
  record('status-unchanged', unchanged && after[ids.sessions.manifestReady] === 'MANIFEST_READY' ? 'PASS' : 'FAIL', {
    note: `statuses unchanged=${unchanged} F-03=${after[ids.sessions.manifestReady]}`,
  });

  const failed = results.filter((item) => item.outcome === 'FAIL');
  writeFileSync(resolve(runDir, 'human-api-results.json'), `${JSON.stringify({ label: 'local-lab', syntheticHumanSession: true, notWeComSso: true, notProduction: true, authDisabled: false, results }, null, 2)}\n`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
