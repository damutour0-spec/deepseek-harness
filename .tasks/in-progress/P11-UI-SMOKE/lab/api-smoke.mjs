// P11-139 API smoke against the local lab. GET only. Nonces are redacted before write.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import https from 'node:https';
import { evidenceRoot, labTmp, redact, repoRoot } from './lib.mjs';

const require = createRequire(resolve(repoRoot, 'governance/package.json'));
const { Client } = require('pg');
const state = JSON.parse(readFileSync(resolve(labTmp, 'state.json'), 'utf8'));
const ids = state.ids;
const ca = readFileSync(state.caCert);
const nodeCert = readFileSync(state.nodeCert);
const nodeKey = readFileSync(state.nodeKey);
const outDir = resolve(evidenceRoot, 'api');
const runDir = resolve(evidenceRoot, 'runs');
mkdirSync(outDir, { recursive: true });
mkdirSync(runDir, { recursive: true });

const results = [];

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
        resolveResult({ status: res.statusCode, headers: res.headers, data });
      });
    });
    req.on('error', rejectResult);
    req.end();
  });
}

function save(name, payload) {
  const file = resolve(outDir, name);
  writeFileSync(file, `${JSON.stringify(redact(payload), null, 2)}\n`);
  return file;
}

function errorCode(data) {
  return data?.error?.code ?? data?.error ?? null;
}

async function sessionStatus(client, sessionId) {
  const { rows } = await client.query('SELECT status FROM market_session WHERE session_id=$1', [sessionId]);
  return rows[0]?.status ?? null;
}

function listKeysOk(item) {
  const allowed = ['sessionId', 'status', 'tenantId', 'manifestRef', 'expiresAt', 'resourceId'];
  const keys = Object.keys(item).sort();
  return keys.every((key) => allowed.includes(key)) && allowed.every((key) => keys.includes(key));
}

async function main() {
  const base = state.governanceUrl;
  const health = await httpsGet(`${base}/healthz`);
  record('E-02', health.status === 200 ? 'PASS' : 'FAIL', { note: `healthz ${health.status}` });

  const nodeTls = { cert: nodeCert, key: nodeKey };
  const admin = { token: state.adminToken };
  const before = {};
  const client = new Client({ connectionString: state.databaseUrl });
  await client.connect();
  for (const sessionId of Object.values(ids.sessions)) before[sessionId] = await sessionStatus(client, sessionId);

  const listUrl = `${base}/api/v1/market/sessions?resourceId=${encodeURIComponent(ids.resourceMain)}&limit=100`;
  const pending = await httpsGet(listUrl, nodeTls);
  save('a02-node-pending-list.sanitized.json', { status: pending.status, body: pending.data });
  const pendingItems = pending.data?.items ?? [];
  const pendingStatuses = new Set(pendingItems.map((item) => item.status));
  const pendingIds = new Set(pendingItems.map((item) => item.sessionId));
  const a02ok = pending.status === 200
    && pendingItems.every(listKeysOk)
    && pendingIds.has(ids.sessions.manifestReady)
    && pendingIds.has(ids.sessions.loadFailed)
    && !pendingIds.has(ids.sessions.ready)
    && !pendingIds.has(ids.sessions.degraded)
    && [...pendingStatuses].every((status) => ['MANIFEST_READY', 'LOADING', 'LOAD_FAILED'].includes(status))
    && pending.data?.nextCursor === null
    && !JSON.stringify(pending.data).includes('assignmentId')
    && !JSON.stringify(pending.data).includes('skillLoad');
  record('A-02', a02ok ? 'PASS' : 'FAIL', { note: `status ${pending.status} items ${pendingItems.length}` });

  const ready = await httpsGet(`${listUrl}&status=READY`, nodeTls);
  const degraded = await httpsGet(`${listUrl}&status=DEGRADED_READY`, nodeTls);
  save('a03-node-ready.sanitized.json', { status: ready.status, body: ready.data });
  save('a03-node-degraded.sanitized.json', { status: degraded.status, body: degraded.data });
  const a03ok = ready.status === 200 && degraded.status === 200
    && (ready.data?.items ?? []).some((item) => item.sessionId === ids.sessions.ready && item.status === 'READY' && listKeysOk(item))
    && (degraded.data?.items ?? []).some((item) => item.sessionId === ids.sessions.degraded && item.status === 'DEGRADED_READY' && listKeysOk(item));
  record('A-03', a03ok ? 'PASS' : 'FAIL', { note: `ready ${ready.status} degraded ${degraded.status}` });

  const failed = await httpsGet(`${listUrl}&status=LOAD_FAILED`, nodeTls);
  save('a04-node-load-failed.sanitized.json', { status: failed.status, body: failed.data });
  const failedText = JSON.stringify(failed.data ?? {});
  const a04ok = failed.status === 200
    && (failed.data?.items ?? []).some((item) => item.sessionId === ids.sessions.loadFailed)
    && !/failure|error|loadFailure/i.test(failedText);
  record('A-04', a04ok ? 'PASS' : 'FAIL', { note: `status ${failed.status}` });

  const empty = await httpsGet(`${base}/api/v1/market/sessions?resourceId=${encodeURIComponent(ids.resourceEmpty)}&limit=100`, nodeTls);
  save('a07-node-empty.sanitized.json', { status: empty.status, body: empty.data });
  record('A-07', empty.status === 200 && Array.isArray(empty.data?.items) && empty.data.items.length === 0 && empty.data.nextCursor === null ? 'PASS' : 'FAIL', { note: `status ${empty.status}` });

  const humanList = await httpsGet(listUrl, admin);
  save('a08-human-list.sanitized.json', { status: humanList.status, body: humanList.data });
  record('A-08-human', humanList.status === 403 && errorCode(humanList.data) === 'NODE_IDENTITY_REQUIRED' ? 'BLOCKED' : 'FAIL', {
    note: 'human list 403 NODE_IDENTITY_REQUIRED is the known P11-B-HUMAN-READ block, not an environment fault',
    http: humanList.status,
    code: errorCode(humanList.data),
  });

  const suspended = await httpsGet(`${base}/api/v1/market/sessions?resourceId=${encodeURIComponent(ids.resourceSuspended)}&limit=100`, nodeTls);
  const noAttest = await httpsGet(`${base}/api/v1/market/sessions?resourceId=${encodeURIComponent(ids.resourceNoAttest)}&limit=100`, nodeTls);
  const cross = await httpsGet(`${base}/api/v1/market/sessions?resourceId=${encodeURIComponent(ids.resourceTenantB)}&limit=100`, nodeTls);
  save('a08-node-suspended.sanitized.json', { status: suspended.status, body: suspended.data });
  save('a08-node-no-attest.sanitized.json', { status: noAttest.status, body: noAttest.data });
  save('a09-node-cross-tenant.sanitized.json', { status: cross.status, body: cross.data });
  record('A-08-node-suspended', suspended.status === 403 && String(errorCode(suspended.data)).startsWith('SHR_') ? 'PASS' : 'FAIL', { note: `${suspended.status} ${errorCode(suspended.data)}` });
  record('A-08-node-no-attest', noAttest.status === 403 && String(errorCode(noAttest.data)).startsWith('SHR_') ? 'PASS' : 'FAIL', { note: `${noAttest.status} ${errorCode(noAttest.data)}` });
  record('A-09', cross.status === 403 && String(errorCode(cross.data)).startsWith('SHR_') ? 'PASS' : 'FAIL', {
    note: `node tenant binding rejected ${ids.resourceTenantB}: ${cross.status} ${errorCode(cross.data)}`,
  });

  const manifestTargets = [
    ['F-04', ids.sessions.ready, 'READY'],
    ['F-05', ids.sessions.degraded, 'DEGRADED_READY'],
    ['F-06', ids.sessions.loadFailed, 'LOAD_FAILED'],
    ['F-07', ids.sessions.noReport, 'READY'],
    ['F-10-revoked', ids.sessions.grantRevoked, 'READY'],
    ['F-10-expired', ids.sessions.grantExpired, 'LOAD_FAILED'],
  ];
  for (const [label, sessionId, expectedStatus] of manifestTargets) {
    const statusBefore = await sessionStatus(client, sessionId);
    const response = await httpsGet(`${base}/api/v1/market/sessions/${encodeURIComponent(sessionId)}/manifest`, nodeTls);
    const statusAfter = await sessionStatus(client, sessionId);
    const noncePresent = JSON.stringify(response.data ?? {}).includes(state.nonceSentinel);
    const saved = redact(response.data);
    const headerDigest = response.headers['x-eaagp-manifest-digest'];
    const cacheControl = response.headers['cache-control'];
    const grant = response.data?.session?.grant;
    const grantKeys = grant ? Object.keys(grant).sort() : [];
    const bodyText = JSON.stringify(response.data ?? {});
    const shapeOk = response.status === 200
      && response.data?.manifest
      && response.data?.session
      && response.data?.lease
      && response.data?.serverTime
      && response.data.session.sessionManifestDigest
      && headerDigest
      && String(cacheControl || '').includes('no-store')
      && grantKeys.join(',') === 'expiresAt,grantId,status'
      && !('effectiveStatus' in (grant || {}))
      && response.data.session.resource
      && !bodyText.includes('assignmentId')
      && !bodyText.includes('buildArtifactId')
      && statusBefore === expectedStatus
      && statusAfter === expectedStatus
      && statusAfter !== 'LOADING'
      && noncePresent;
    save(`a05-${label}.sanitized.json`, {
      status: response.status,
      headers: { 'x-eaagp-manifest-digest': headerDigest ?? null, 'cache-control': cacheControl ?? null },
      noncePresent,
      statusBefore,
      statusAfter,
      body: saved,
    });
    record(`A-05 ${label}`, shapeOk ? 'PASS' : 'FAIL', { note: `http ${response.status} ${statusBefore}->${statusAfter} grant ${grant?.status}` });
  }
  record('A-05 F-03 manifest', 'NOT RUN', { note: 'MANIFEST_READY manifest is humanRead only; node mTLS did not call it' });
  record('A-06', results.some((item) => item.id === 'A-05 F-10-revoked' && item.outcome === 'PASS') && results.some((item) => item.id === 'A-05 F-10-expired' && item.outcome === 'PASS') ? 'PASS' : 'FAIL', { note: 'REVOKED and EXPIRED grants were read on non-MANIFEST_READY sessions' });
  record('A-10', 'NOT RUN', { note: 'no TERMINATED fixture was constructed' });

  const resources = await httpsGet(`${base}/api/v1/market/dsh/resources?limit=100`, admin);
  save('a01-human-resources.sanitized.json', { status: resources.status, body: resources.data });
  record('A-01', resources.status === 200 ? 'PASS' : 'FAIL', { note: `human resource catalog ${resources.status} ${errorCode(resources.data) || ''}` });

  const me = await httpsGet(`${base}/auth/me`, admin);
  const tenants = await httpsGet(`${base}/auth/tenants`, admin);
  save('b01-auth-me.sanitized.json', { status: me.status, body: me.data });
  save('b01-auth-tenants.sanitized.json', { status: tenants.status, body: tenants.data });
  const obs = await httpsGet(`${base}/api/v1/tenants/${ids.tenantA}/sessions?limit=100`, admin);
  save('b01-human-sessions.sanitized.json', { status: obs.status, body: obs.data });
  const obsItems = obs.data?.items ?? [];
  const b01ok = me.status === 200 && me.data?.userId === ids.adminUserId && (me.data?.roles ?? []).includes('admin')
    && (me.data?.tenantIds ?? []).includes(ids.tenantA) && !(me.data?.tenantIds ?? []).includes(ids.tenantB)
    && tenants.status === 200
    && obs.status === 200
    && obsItems.some((item) => item.sessionId === ids.sessions.ready)
    && !JSON.stringify(obs.data).includes('skillLoad');
  record('B-01', b01ok ? 'PASS' : 'FAIL', { note: `me ${me.status} list ${obs.status} count ${obsItems.length}` });

  async function detail(sessionId, name) {
    const response = await httpsGet(`${base}/api/v1/tenants/${ids.tenantA}/sessions/${encodeURIComponent(sessionId)}`, admin);
    save(name, { status: response.status, body: response.data });
    return response;
  }
  const readyDetail = await detail(ids.sessions.ready, 'b02-ready.sanitized.json');
  const noReportDetail = await detail(ids.sessions.noReport, 'b02-no-report.sanitized.json');
  const b02ok = readyDetail.status === 200
    && (readyDetail.data?.skillLoad?.loaded?.length ?? 0) > 0
    && (readyDetail.data?.skillLoad?.degraded?.length ?? 0) === 0
    && (readyDetail.data?.skillLoad?.failures?.length ?? 0) === 0
    && readyDetail.data?.node?.assignment?.assignmentId === ids.assignmentId
    && noReportDetail.status === 200
    && (noReportDetail.data?.skillLoad?.loaded?.length ?? 0) === 0
    && noReportDetail.data?.skillLoad?.missingReason === 'READY_EVIDENCE_NOT_RECORDED';
  record('B-02', b02ok ? 'PASS' : 'FAIL', { note: `ready ${readyDetail.status} no-report ${noReportDetail.status}` });

  const degradedDetail = await detail(ids.sessions.degraded, 'b03-degraded.sanitized.json');
  const failedDetail = await detail(ids.sessions.loadFailed, 'b03-load-failed.sanitized.json');
  const degradedItem = degradedDetail.data?.skillLoad?.degraded?.[0];
  const failureItem = failedDetail.data?.skillLoad?.failures?.[0];
  const b03ok = degradedDetail.status === 200 && degradedItem?.code === 'SKILL_DEGRADED' && degradedItem?.message === 'lab degraded message'
    && failedDetail.status === 200 && failureItem?.code === 'SKILL_LOAD_FAILED' && failureItem?.message === 'lab failure message';
  record('B-03', b03ok ? 'PASS' : 'FAIL', { note: `degraded ${degradedDetail.status} failed ${failedDetail.status}` });
  record('B-04', 'NOT RUN', { note: 'UNKNOWN and DRIFT are rejected by market_session and market_ready_evidence checks; console unit tests cover the UI' });

  const noDigest = await detail(ids.sessions.noDigest, 'b05-no-digest.sanitized.json');
  const withDigest = readyDetail.data?.node?.attestationDigest;
  const b05ok = Boolean(withDigest) && noDigest.status === 200 && noDigest.data?.node?.attestationDigest == null;
  record('B-05', b05ok ? 'PASS' : 'FAIL', { note: `digest present on F-04 node=${Boolean(withDigest)} F-09 null=${noDigest.data?.node?.attestationDigest == null}` });

  const legacy = await detail(ids.sessions.legacy, 'b06-legacy.sanitized.json');
  record('B-06', legacy.status === 200 && Array.isArray(legacy.data?.missing) && legacy.data.missing.length > 0 ? 'PASS' : 'FAIL', { note: `legacy ${legacy.status} missing ${legacy.data?.missing?.length ?? 0}` });

  const anon = await httpsGet(`${base}/api/v1/tenants/${ids.tenantA}/sessions?limit=100`);
  const crossTenant = await httpsGet(`${base}/api/v1/tenants/${ids.tenantB}/sessions?limit=100`, admin);
  const hidden = await httpsGet(`${base}/api/v1/tenants/${ids.tenantA}/sessions/${encodeURIComponent(ids.sessions.tenantB)}`, admin);
  const emptyFilter = await httpsGet(`${base}/api/v1/tenants/${ids.tenantA}/sessions?resourceId=${encodeURIComponent(ids.resourceEmpty)}&limit=100`, admin);
  save('b07-anon.sanitized.json', { status: anon.status, body: anon.data });
  save('b07-cross-tenant.sanitized.json', { status: crossTenant.status, body: crossTenant.data });
  save('b07-hidden-session.sanitized.json', { status: hidden.status, body: hidden.data });
  save('b07-empty.sanitized.json', { status: emptyFilter.status, body: emptyFilter.data });
  const b07ok = anon.status === 401
    && crossTenant.status === 403 && errorCode(crossTenant.data) === 'AUTHZ_DENIED'
    && hidden.status === 404 && errorCode(hidden.data) === 'RESOURCE_NOT_FOUND'
    && emptyFilter.status === 200 && (emptyFilter.data?.items?.length ?? -1) === 0;
  record('B-07', b07ok ? 'PASS' : 'FAIL', { note: `anon ${anon.status} cross ${crossTenant.status} ${errorCode(crossTenant.data)} hidden ${hidden.status} ${errorCode(hidden.data)} empty ${emptyFilter.status}` });

  const nodeObs = await httpsGet(`${base}/api/v1/tenants/${ids.tenantA}/sessions?limit=100`, nodeTls);
  save('b07-node-observability.sanitized.json', { status: nodeObs.status, body: nodeObs.data });
  record('B-07-node', nodeObs.status === 403 && errorCode(nodeObs.data) === 'HUMAN_ONLY' ? 'PASS' : 'FAIL', { note: `${nodeObs.status} ${errorCode(nodeObs.data)}` });

  const after = {};
  for (const sessionId of Object.values(ids.sessions)) after[sessionId] = await sessionStatus(client, sessionId);
  const unchanged = Object.keys(before).every((sessionId) => before[sessionId] === after[sessionId]);
  const manifestReadyStill = after[ids.sessions.manifestReady] === 'MANIFEST_READY';
  writeFileSync(resolve(runDir, 'status-before-after.json'), `${JSON.stringify({ before, after, unchanged, manifestReadyStill }, null, 2)}\n`);
  record('B-08', unchanged && manifestReadyStill ? 'PASS' : 'FAIL', { note: `statuses unchanged=${unchanged} F-03 still MANIFEST_READY=${manifestReadyStill}` });

  const ignored = await httpsGet(`${base}/api/v1/tenants/${ids.tenantA}/sessions?status=NOT_A_STATUS&limit=100`, admin);
  save('b09-ignored-filter.sanitized.json', { status: ignored.status, body: ignored.data });
  record('B-09', ignored.status === 200 && (ignored.data?.ignoredFilters ?? []).includes('status') ? 'PASS' : 'FAIL', { note: `status ${ignored.status} ignored ${JSON.stringify(ignored.data?.ignoredFilters ?? null)}` });

  await client.end();
  const summary = {
    label: 'local-lab',
    syntheticHumanAdmin: true,
    notWeComSso: true,
    notProduction: true,
    authDisabled: false,
    governanceUrl: state.governanceUrl,
    migrations: state.migrations,
    ids: state.ids,
    results,
  };
  writeFileSync(resolve(runDir, 'api-smoke-results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  const failedCases = results.filter((item) => item.outcome === 'FAIL');
  console.log(`API_SMOKE_DONE fail=${failedCases.length}`);
  if (failedCases.length) process.exitCode = 2;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
