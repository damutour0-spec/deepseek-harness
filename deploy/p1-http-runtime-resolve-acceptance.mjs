// P1 HTTP Runtime Resolve shadow acceptance - in-container fixture/evidence helper.
//
// Run INSIDE deploy-governance-1. Modes (env MODE):
//   prepare              create tenant-a TEST FIXTURE Listing -> Grant -> Session READY,
//                        write /tmp/p1-http-runtime-resolve-state.json (no secrets), print facts.
//   issue-cross-tenant   print ONE service RIT (tenant-b negative fixture) to stdout; nothing else.
//   print-admin-jwt      print ONE human admin JWT to stdout; nothing else.
//   evidence             read DECISION_ID / AUDIT_ID env and assert decision/audit facts in DB.
//   direct-probe         record the no-mTLS global-gate behavior (known wiring gap), no 200 assertion.
//   cleanup              unlist listing, revoke grant, wait session TERMINATED.
//
// The actual HTTP matrix runs on the host through Caddy 4433 with the enrolled node
// client certificate (`deploy/p1-http-runtime-resolve-matrix.sh`), because the resolve
// audience (`eaagp-runtime-resolve`) is rejected by the global Bearer gate (which only
// accepts `eaagp-gateway`) unless the request also carries node mTLS.
//
// Tokens are never written to disk or logged: token-printing modes emit exactly one line.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire('/app/package.json');
const { Pool } = require('pg');

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const TENANT = 'tenant-a';
const TENANT_B = 'tenant-b';
const ADMIN = '00002018';
const REVIEWER = '00001509';
const POSITION = 'pos.e37.quality';
const RESOURCE_ID = 'dshres.tenant-a.node.win.1.dsh.win.1';
const NODE_ID = 'node.win.1';
const RELEASE = process.env.RELEASE_ID || 'rel.1796015493206';
const ARTIFACT = process.env.ARTIFACT_ID || 'ba.1796015493177';
const EVAL_RUN = process.env.EVAL_RUN_ID || 'evr.1796015493193';
const MANIFEST_ID = process.env.MANIFEST_ID || 'rmf.1796015493296.85ada0c5';
const TOOL_ID = 'tool.qms.search_quality_records';
const TOOL = 'tool.qms.search_quality_records@1.0.1';
const TOOL_DIGEST = 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4';
const KNOWLEDGE_ID = 'knowledge.mfg-quality';
const KNOWLEDGE = 'knowledge.mfg-quality@1.0.0';
const KNOWLEDGE_DIGEST = 'sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61';
const STATE_FILE = '/tmp/p1-http-runtime-resolve-state.json';
const MARKER = 'TEST_FIXTURE_P1_HTTP_RUNTIME_RESOLVE';
const PURPOSE = `${MARKER}: HTTP runtime resolve shadow acceptance (tenant-a; not production admission)`;
const RESOLVE_PATH = '/api/v1/runtime/resolve';
const MODE = String(process.env.MODE || 'prepare');

if (!SECRET) { console.error(JSON.stringify({ step: 'fatal', code: 'JWT_SECRET_MISSING' })); process.exit(2); }

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const out = (step, payload = {}) => console.log(JSON.stringify({ step, ts: new Date().toISOString(), ...payload }));
const codeOf = (r) => r.data?.error?.code ?? r.data?.code ?? null;
const msgOf = (r) => r.data?.error?.message ?? r.data?.message ?? null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function saveState(patch) {
  let state = {};
  try { state = JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { /* first write */ }
  const next = { ...state, ...patch, marker: MARKER, updatedAt: new Date().toISOString() };
  writeFileSync(STATE_FILE, JSON.stringify(next));
  return next;
}
function stateOf() {
  try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, sub = ADMIN, headers = {}) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + jwt(sub), 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 900) }; }
  return { status: res.status, data };
}

// ---------- fixture chain ----------
async function createListing() {
  const title = `${MARKER}_${Date.now()}`;
  const created = await call('POST', '/api/v1/market/listings', {
    title,
    edition: '1.0',
    summary: `${MARKER}: HTTP runtime resolve shadow acceptance (not production admission)`,
    domain: 'quality',
    source: {
      rolePackageId: 'role.qms-e2e@2.0.0',
      packageDigest: 'sha256:7a8e8a79739c3485e9d0dafba34993a8bc0cfeded6561a30675d6bfe79f61abc',
      releaseId: RELEASE,
      releaseContentDigest: 'sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c',
      evaluationRunId: EVAL_RUN,
      evaluationDigest: 'sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c',
      screenshotRefs: [], frozen: true, dependenciesClosed: true, evaluationStatus: 'PASSED',
    },
    executionModes: 'SESSION',
    capabilityManifest: {
      skills: [],
      tools: [{ toolId: TOOL_ID, version: '1.0.1', schemaDigest: TOOL_DIGEST, executionMode: 'GATEWAY' }],
      knowledge: [{ knowledgeId: KNOWLEDGE_ID, version: '1.0.0', contentDigest: KNOWLEDGE_DIGEST }],
      contexts: [], dataScopes: ['qms.quality.read'],
    },
    dataScopes: ['qms.quality.read'],
  });
  const listingId = created.data?.listingId ?? null;
  const revisionNo = created.data?.currentRevisionNo ?? created.data?.currentRevision?.revisionNo ?? null;
  const revisionDigest = created.data?.currentRevision?.revisionDigest ?? null;
  out('fixture.listing.create', { httpStatus: created.status, listingId, revisionNo, revisionDigest, code: codeOf(created), message: msgOf(created) });
  if (!listingId || !revisionNo || !revisionDigest) throw new Error('listing create did not return revision facts');
  saveState({ listingId, revisionNo, revisionDigest, listingTitle: title });
  return { listingId, revisionNo, revisionDigest };
}

async function submitAndPublishListing(listingId, revisionNo, revisionDigest) {
  const submitted = await call('POST', `/api/v1/market/listings/${listingId}/revisions/${revisionNo}/submit`, { expectedRevisionDigest: revisionDigest }, ADMIN);
  const approvalId = submitted.data?.currentRevision?.approvalId ?? submitted.data?.approvalId ?? null;
  out('fixture.listing.submit', { httpStatus: submitted.status, approvalId, code: codeOf(submitted), message: msgOf(submitted) });
  if (!approvalId) throw new Error('listing submit did not create an approval');
  const payloadHash = (await pool.query('SELECT payload_hash FROM approvals WHERE id=$1', [approvalId])).rows[0]?.payload_hash ?? null;
  const nonce = await call('POST', `/api/v1/approvals/${approvalId}/decision-nonce`, {}, REVIEWER);
  const decided = await call('POST', `/api/v1/approvals/${approvalId}/decide`, {
    decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonce.data?.nonce, reason: PURPOSE,
  }, REVIEWER);
  out('fixture.listing.decide', { httpStatus: decided.status, approvalId, status: decided.data?.status, code: codeOf(decided), message: msgOf(decided) });
  if (decided.status >= 300) throw new Error('listing approval failed: ' + (codeOf(decided) ?? decided.status));
  const published = await call('POST', `/api/v1/market/listings/${listingId}/publish`, {}, ADMIN);
  out('fixture.listing.publish', { httpStatus: published.status, status: published.data?.status, code: codeOf(published), message: msgOf(published) });
  if (published.status >= 300) throw new Error('listing publish failed: ' + (codeOf(published) ?? published.status));
  const view = await call('GET', `/api/v1/market/listings/${listingId}`, undefined, ADMIN);
  out('fixture.listing.read', { httpStatus: view.status, status: view.data?.status, revisionNo: view.data?.currentRevisionNo, revisionDigest: view.data?.currentRevisionDigest });
  if (view.data?.status !== 'PUBLISHED') throw new Error('listing is not PUBLISHED after publish call');
  return { approvalId, revisionNo: view.data?.currentRevisionNo, revisionDigest: view.data?.currentRevisionDigest };
}

async function createGrant(listingId, revisionNo, revisionDigest) {
  const res = await call('POST', '/api/v1/market/agent-grants', {
    tenantId: TENANT, listingId, revisionNo, revisionDigest,
    subject: { type: 'ORG_POSITION', orgPositionIds: [POSITION] },
    allowedCapabilities: { skills: [], tools: [TOOL], contexts: [], dataScopes: ['qms.quality.read'], knowledge: [KNOWLEDGE] },
    purpose: PURPOSE, expiresAt: null,
    requestedCapabilities: [TOOL, KNOWLEDGE, 'qms.quality.read'],
  }, REVIEWER, { 'idempotency-key': `p1-http-resolve-grant-${Date.now()}` });
  const grantId = res.data?.grantId ?? null;
  out('fixture.grant.create', { httpStatus: res.status, grantId, status: res.data?.status, capabilityDigest: res.data?.capabilityDigest ?? null, code: codeOf(res), message: msgOf(res) });
  if (!grantId) throw new Error('grant creation failed: ' + (codeOf(res) ?? res.status));
  const submitted = await call('POST', `/api/v1/market/agent-grants/${grantId}/submit`, { tenantId: TENANT }, REVIEWER, {
    'idempotency-key': `p1-http-resolve-grant-submit-${Date.now()}`,
  });
  const approvalId = submitted.data?.approvalId ?? null;
  const payloadHash = submitted.data?.payloadHash ?? null;
  out('fixture.grant.submit', { httpStatus: submitted.status, approvalId, payloadHash, status: submitted.data?.status, code: codeOf(submitted), message: msgOf(submitted) });
  if (!approvalId) throw new Error('grant submit did not create an approval');
  const nonce = await call('POST', `/api/v1/approvals/${approvalId}/decision-nonce`, {}, ADMIN);
  const decided = await call('POST', `/api/v1/approvals/${approvalId}/decide`, {
    decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonce.data?.nonce, reason: PURPOSE,
  }, ADMIN);
  out('fixture.grant.decide', { httpStatus: decided.status, approvalId, status: decided.data?.status, code: codeOf(decided), message: msgOf(decided) });
  if (decided.status >= 300) throw new Error('grant approval failed: ' + (codeOf(decided) ?? decided.status));
  const activated = await call('POST', `/api/v1/market/agent-grants/${grantId}/activate`, { tenantId: TENANT }, ADMIN);
  const view = activated.data?.grant ?? activated.data;
  out('fixture.grant.activate', { httpStatus: activated.status, grantId, status: view?.status, code: codeOf(activated), message: msgOf(activated) });
  if (activated.status >= 300) throw new Error('grant activation failed: ' + (codeOf(activated) ?? activated.status));
  saveState({ grantId, grantApprovalId: approvalId });
  return { grantId, approvalId };
}

async function createSessionAndWait(grantId) {
  const res = await call('POST', '/api/v1/market/sessions', {
    tenantId: TENANT, orgPositionId: POSITION, grantId, purpose: PURPOSE, resourceId: RESOURCE_ID,
  }, ADMIN, { 'idempotency-key': `p1-http-resolve-session-${Date.now()}` });
  const sessionId = res.data?.sessionId ?? null;
  out('fixture.session.create', {
    httpStatus: res.status, sessionId, status: res.data?.status,
    leaseId: res.data?.leaseId ?? res.data?.lease?.leaseId ?? null, code: codeOf(res), message: msgOf(res),
    details: res.data?.error?.details ?? null,
  });
  if (!sessionId) throw new Error('session creation failed: ' + (codeOf(res) ?? res.status));
  saveState({ sessionId });
  const started = Date.now();
  let row;
  while (Date.now() - started < 120000) {
    row = (await pool.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
    if (row && ['READY', 'TERMINATED', 'FAILED'].includes(row.status)) break;
    await sleep(2000);
  }
  out('fixture.session.status', {
    sessionId, status: row?.status, leaseId: row?.lease_id, sessionManifestId: row?.session_manifest_id,
    manifestDigest: row?.manifest_digest, releaseManifestId: row?.release_manifest_id, elapsedMs: Date.now() - started,
  });
  if (row?.status !== 'READY') throw new Error(`session did not reach READY: ${row?.status ?? 'missing'}`);
  saveState({ leaseId: row.lease_id, sessionManifestId: row.session_manifest_id });
  return { sessionId, leaseId: row.lease_id, sessionManifestId: row.session_manifest_id };
}

async function knowledgeEntryOf(sessionId) {
  const res = await call('GET', `/api/v1/market/sessions/${sessionId}/manifest`, undefined, ADMIN);
  const manifest = res.data?.manifest ?? {};
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  const entry = entries.find((e) => e.type === 'KNOWLEDGE' && String(e.assetVersionId) === KNOWLEDGE) ?? null;
  out('fixture.session.manifest', {
    httpStatus: res.status, manifestDigest: res.data?.manifestDigest ?? manifest.contentDigest ?? null,
    entryTypes: entries.map((e) => e.type), knowledgeEntry: entry,
  });
  if (!entry) throw new Error('SessionManifest missing the KNOWLEDGE entry');
  if (entry.delivery !== 'REFERENCE') throw new Error('KNOWLEDGE entry is not REFERENCE delivery');
  saveState({ entry: { ref: entry.ref, assetVersionId: entry.assetVersionId, indexBuildId: entry.indexBuildId, digest: entry.digest } });
  return entry;
}

// ---------- token helpers ----------
async function issueCrossTenantServiceRit() {
  const { issueRuntimeIdentity } = await import('/app/dist/runtime-identity/authority.js');
  return issueRuntimeIdentity(pool, {
    kind: 'service', serviceId: 'p1-http-resolve-negative-fixture', tenantId: TENANT_B, resourceId: RESOURCE_ID,
    requestedScope: ['knowledge.retrieve'], audience: 'eaagp-runtime-resolve', ttlSeconds: 180, env: process.env,
  });
}

async function directProbe(sessionId, entry) {
  const { issueRuntimeIdentity } = await import('/app/dist/runtime-identity/authority.js');
  const positive = await issueRuntimeIdentity(pool, {
    kind: 'node', nodeId: NODE_ID, tenantId: TENANT, resourceId: RESOURCE_ID,
    requestedScope: ['knowledge.retrieve'], audience: 'eaagp-runtime-resolve', ttlSeconds: 180, env: process.env,
  });
  const wrongAud = await issueRuntimeIdentity(pool, {
    kind: 'node', nodeId: NODE_ID, tenantId: TENANT, resourceId: RESOURCE_ID,
    requestedScope: ['knowledge.retrieve'], audience: 'eaagp-gateway', ttlSeconds: 180, env: process.env,
  });
  const body = {
    schemaVersion: 'eaagp.runtime-resolve/v1', sessionId, taskId: null,
    entryRef: entry.ref, assetVersionId: entry.assetVersionId, indexBuildId: entry.indexBuildId,
    kind: 'KNOWLEDGE_SEARCH', request: { query: 'x', topK: 3 },
  };
  async function hit(label, token) {
    const res = await fetch(GOV + RESOLVE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
    const codeValue = typeof data?.error === 'string' ? data.error : (data?.error?.code ?? null);
    const details = typeof data?.error === 'object' ? (data.error.details ?? null) : null;
    out('direct_probe', { label, httpStatus: res.status, code: codeValue, details });
    return { label, status: res.status, code: codeValue, details };
  }
  const noAuth = await hit('no-credential', null);
  const gateAudience = await hit('resolve-audience-rit-without-mtls', positive.token);
  const routeAudience = await hit('gateway-audience-rit-without-mtls', wrongAud.token);
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.code, 'unauthorized');
  assert.equal(gateAudience.status, 401);
  assert.equal(gateAudience.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  assert.equal(gateAudience.details?.expectedAudience, 'eaagp-gateway');
  assert.equal(routeAudience.status, 401);
  assert.equal(routeAudience.code, 'RUNTIME_IDENTITY_REQUIRED');
  out('direct_probe.summary', {
    note: 'pure-Bearer path (no node mTLS) is blocked by the global gate: it only accepts aud=eaagp-gateway, while the resolve route requires aud=eaagp-runtime-resolve. mTLS is therefore mandatory for the HTTP entry.',
  });
}

// ---------- evidence ----------
async function collectEvidence() {
  const decisionId = process.env.DECISION_ID;
  const auditId = process.env.AUDIT_ID;
  const state = stateOf();
  assert.ok(decisionId?.startsWith('dec_'), 'DECISION_ID is required');
  assert.ok(auditId?.startsWith('ra_'), 'AUDIT_ID is required');
  const decision = (await pool.query('SELECT * FROM authorization_decisions WHERE id=$1', [decisionId])).rows[0] ?? null;
  const audit = (await pool.query('SELECT * FROM runtime_audit_event WHERE event_id=$1', [auditId])).rows[0] ?? null;
  const legacy = (await pool.query(
    "SELECT event_id, outcome, reason_code, action, runtime_identity, occurred_at FROM runtime_audit_event WHERE reason_code='RUNTIME_LEGACY_JWT_FORBIDDEN' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0] ?? null;
  const denyAuditsSince = (await pool.query(
    "SELECT reason_code, count(*)::int AS n FROM runtime_audit_event WHERE outcome='DENY' AND occurred_at >= $1 GROUP BY reason_code ORDER BY reason_code",
    [state.startedAt ?? new Date(Date.now() - 3600_000).toISOString()],
  )).rows;
  const identityIssues = (await pool.query(
    "SELECT event_id, runtime_identity, outcome, action, details, occurred_at FROM runtime_audit_event WHERE action='runtime.identity.issue' AND occurred_at >= $1 ORDER BY occurred_at DESC LIMIT 10",
    [state.startedAt ?? new Date(Date.now() - 3600_000).toISOString()],
  )).rows;

  const environment = decision?.environment && typeof decision.environment === 'string'
    ? JSON.parse(decision.environment)
    : decision?.environment ?? null;
  out('db.positive.decision', {
    decisionId: decision?.id, subject: decision?.subject, resource: decision?.resource, action: decision?.action,
    decision: decision?.decision, reason: decision?.reason, tenantId: decision?.tenant_id, requestId: decision?.request_id,
    runtimeActor: environment?.runtimeActor ?? null, pdp: environment?.pdp ?? null,
  });
  out('db.positive.audit', {
    eventId: audit?.event_id, outcome: audit?.outcome, reasonCode: audit?.reason_code, action: audit?.action,
    resource: audit?.resource, runtimeIdentity: audit?.runtime_identity, tenantId: audit?.tenant_id,
    sessionId: audit?.session_id, taskId: audit?.task_id, grantId: audit?.grant_id, delegatedBy: audit?.delegated_by,
    assetVersionId: audit?.asset_version_id, indexBuildId: audit?.index_build_id, providerRef: audit?.provider_ref,
    itemCount: audit?.item_count, dataComplete: audit?.data_complete, decisionId: audit?.decision_id, occurredAt: audit?.occurred_at,
  });
  out('db.legacy_jwt.deny_audit', {
    eventId: legacy?.event_id, outcome: legacy?.outcome, reasonCode: legacy?.reason_code,
    action: legacy?.action, runtimeIdentity: legacy?.runtime_identity, occurredAt: legacy?.occurred_at,
  });
  out('db.deny_audits_since_start', denyAuditsSince);
  out('db.identity_issue_audits_since_start', identityIssues.map((r) => ({
    eventId: r.event_id, runtimeIdentity: r.runtime_identity, outcome: r.outcome,
    jti: r.details?.jti ?? null, scope: r.details?.scope ?? null, audience: r.details?.audience ?? null,
    exp: r.details?.exp ?? null, occurredAt: r.occurred_at,
  })));

  assert.equal(decision?.decision, 'PERMIT');
  assert.equal(decision?.action, 'knowledge.retrieve');
  assert.equal(decision?.resource, `knowledge:${KNOWLEDGE_ID}@1.0.0`);
  assert.equal(audit?.outcome, 'PERMIT');
  assert.equal(audit?.action, 'knowledge.retrieve');
  assert.equal(audit?.tenant_id, TENANT);
  assert.equal(audit?.asset_version_id, KNOWLEDGE);
  assert.equal(audit?.provider_ref, 'ragflow-provider@1.0.0');
  assert.equal(environment?.runtimeActor?.runtimeIdentity, `runtime:node:${NODE_ID}`);
  assert.equal(environment?.runtimeActor?.tenantId, TENANT);
  assert.ok(environment?.runtimeActor?.sessionId, 'sessionId must be server-derived');
  assert.ok(environment?.runtimeActor?.grantId, 'grantId must be server-derived');
  assert.equal(environment?.runtimeActor?.delegatedBy, ADMIN);
  assert.equal(legacy?.outcome, 'DENY');
  assert.equal(legacy?.reason_code, 'RUNTIME_LEGACY_JWT_FORBIDDEN');
  saveState({ runtimeActor: environment?.runtimeActor ?? null });
  out('db.evidence.OK', { decisionId, auditId, legacyEventId: legacy?.event_id ?? null });
}

// ---------- cleanup ----------
async function cleanup() {
  const state = stateOf();
  const listingId = process.env.LISTING_ID || state.listingId;
  const grantId = process.env.GRANT_ID || state.grantId;
  const sessionId = process.env.SESSION_ID || state.sessionId;
  out('cleanup.start', { listingId, grantId, sessionId });
  if (listingId) {
    const res = await call('POST', `/api/v1/market/listings/${listingId}/unlist`, { reason: 'TEST_FIXTURE_P1_HTTP_RESOLVE_CLEANUP' });
    out('cleanup.listing', { listingId, httpStatus: res.status, status: res.data?.status, code: codeOf(res), message: msgOf(res) });
  }
  if (grantId) {
    const res = await call('POST', `/api/v1/market/agent-grants/${grantId}/revoke`, { reason: 'TEST_FIXTURE_P1_HTTP_RESOLVE_CLEANUP' });
    out('cleanup.grant', { grantId, httpStatus: res.status, status: res.data?.status, revocationEpoch: res.data?.revocationEpoch ?? null, code: codeOf(res), message: msgOf(res) });
  }
  let row = null;
  if (sessionId) {
    for (let i = 0; i < 30; i += 1) {
      row = (await pool.query('SELECT status, revocation_epoch FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
      if (row?.status === 'TERMINATED') break;
      await sleep(1000);
    }
    out('cleanup.session', { sessionId, status: row?.status ?? null, revocationEpoch: row?.revocation_epoch ?? null });
  }
  const listing = listingId ? (await pool.query('SELECT status FROM market_listing WHERE id=$1', [listingId])).rows[0] : null;
  const grant = grantId ? (await pool.query('SELECT status, revocation_epoch FROM market_grant WHERE grant_id=$1', [grantId])).rows[0] : null;
  const session = sessionId ? (await pool.query('SELECT status FROM market_session WHERE session_id=$1', [sessionId])).rows[0] : null;
  out('cleanup.final', { listing: listing ?? null, grant: grant ?? null, session: session ?? null });
}

async function main() {
  if (MODE === 'issue-cross-tenant') {
    const issued = await issueCrossTenantServiceRit();
    console.log(issued.token);
    await pool.end();
    return;
  }
  if (MODE === 'print-admin-jwt') {
    console.log(jwt(ADMIN));
    await pool.end();
    return;
  }
  if (MODE === 'evidence') {
    await collectEvidence();
    await pool.end();
    return;
  }
  if (MODE === 'cleanup') {
    await cleanup();
    await pool.end();
    return;
  }
  if (MODE === 'direct-probe') {
    const state = stateOf();
    if (!state.sessionId || !state.entry) throw new Error('direct-probe requires a prepared state file');
    await directProbe(state.sessionId, state.entry);
    await pool.end();
    return;
  }

  // MODE=prepare
  const startedAt = new Date().toISOString();
  saveState({ startedAt });
  out('preflight', {
    gov: GOV, tenant: TENANT, node: NODE_ID, release: RELEASE, artifact: ARTIFACT, evalRun: EVAL_RUN,
    manifestId: MANIFEST_ID, knowledge: KNOWLEDGE, tool: TOOL, marker: MARKER, startedAt,
    mode: String(process.env.RUNTIME_IDENTITY_MODE ?? 'shadow').trim().toLowerCase(),
    allowAdminIssue: String(process.env.RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE ?? ''),
  });
  const release = await call('GET', `/api/v1/releases/${RELEASE}`);
  const endpoint = release.status === 404 ? `/api/v1/package-releases/${RELEASE}` : `/api/v1/releases/${RELEASE}`;
  const releaseView = release.status === 404 ? await call('GET', endpoint) : release;
  out('fixture.release.read', { endpoint, httpStatus: releaseView.status, status: releaseView.data?.status });
  if (releaseView.data?.status !== 'ACTIVE') throw new Error('fixture release is not ACTIVE');
  const verify = await call('POST', `/api/v1/release-manifests/${MANIFEST_ID}/verify`, {});
  out('fixture.manifest.verify', { httpStatus: verify.status, digestBound: verify.data?.digestBound, signatureValid: verify.data?.signatureValid });
  if (verify.data?.digestBound !== true || verify.data?.signatureValid !== true) throw new Error('fixture manifest verify failed');

  const listing = await createListing();
  const published = await submitAndPublishListing(listing.listingId, listing.revisionNo, listing.revisionDigest);
  const grant = await createGrant(listing.listingId, published.revisionNo, published.revisionDigest);
  const session = await createSessionAndWait(grant.grantId);
  const entry = await knowledgeEntryOf(session.sessionId);
  out('prepare.SUMMARY', {
    ok: true, listingId: listing.listingId, grantId: grant.grantId, sessionId: session.sessionId,
    sessionManifestId: session.sessionManifestId, entry,
  });
  await pool.end();
}

main().catch(async (error) => {
  out('fatal', { message: error?.message ?? String(error), code: error?.code ?? null, status: error?.status ?? null });
  await pool.end().catch(() => {});
  process.exit(1);
});
