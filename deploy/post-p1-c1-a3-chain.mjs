// A3 continuation (from existing IN_REVIEW listing): decide+publish → grant → policy → session.
// TEST FIXTURE ONLY. Runs inside deploy-governance-1.
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ADMIN = '00002018';
const APPROVER = process.env.APPROVER_SUB || 'test.approver.c1';
const TENANT = 'tenant-a';
const LISTING = process.env.LISTING_ID;
const APPROVAL = process.env.APPROVAL_ID;
const PAYLOAD_HASH = process.env.PAYLOAD_HASH;
const PURPOSE = 'TEST_FIXTURE Post-P1 C1/A3: role.quality@1.0.0 knowledge-bound session (controlled window)';
const KNOWLEDGE = 'knowledge.mfg-quality@1.0.0';

if (!SECRET || !LISTING || !APPROVAL || !PAYLOAD_HASH) { console.error('missing env'); process.exit(2); }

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
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 800) }; }
  return { status: res.status, data };
}
const out = (step, payload) => console.log(JSON.stringify({ step, ...payload }));
const codeOf = (r) => r.data?.error?.code ?? r.data?.code ?? null;
const msgOf = (r) => r.data?.error?.message ?? r.data?.message ?? null;

// ---------- 2. decide + publish ----------
const nonce = await call('POST', `/api/v1/approvals/${APPROVAL}/decision-nonce`, {}, APPROVER);
out('2.approval.nonce', { httpStatus: nonce.status, expiresAt: nonce.data?.expiresAt ?? null, code: codeOf(nonce) });
const decided = await call('POST', `/api/v1/approvals/${APPROVAL}/decide`, {
  decision: 'APPROVE', expectedPayloadHash: PAYLOAD_HASH, nonce: nonce.data?.nonce, reason: PURPOSE,
}, APPROVER);
out('2.approval.decide', {
  httpStatus: decided.status, approvalId: APPROVAL,
  status: decided.data?.status, activationState: decided.data?.activationState ?? decided.data?.activation_state,
  decidedBy: decided.data?.decidedBy ?? decided.data?.decided_by ?? null,
  code: codeOf(decided), message: msgOf(decided),
});

const published = await call('POST', `/api/v1/market/listings/${LISTING}/publish`, {}, ADMIN);
out('2.listing.publish', {
  httpStatus: published.status, status: published.data?.status,
  approvalId: published.data?.approvalId ?? null,
  code: codeOf(published), message: msgOf(published),
});
if (published.status >= 300) process.exit(5);

const listing = await call('GET', `/api/v1/market/listings/${LISTING}`, undefined, ADMIN);
const pubRev = listing.data?.currentRevisionNo;
const pubDigest = listing.data?.currentRevisionDigest;
out('2.listing.read', { httpStatus: listing.status, status: listing.data?.status, revisionNo: pubRev, revisionDigest: pubDigest });

// ---------- 3. grant ----------
const grant = await call('POST', '/api/v1/market/agent-grants', {
  tenantId: TENANT, listingId: LISTING, revisionNo: pubRev, revisionDigest: pubDigest,
  subject: { orgPositionIds: ['pos.e37.quality'] },
  allowedCapabilities: { tools: [], skills: [], contexts: [], dataScopes: [], knowledge: [KNOWLEDGE] },
  purpose: PURPOSE,
}, ADMIN, { 'idempotency-key': `c1-a3-grant-${Date.now()}` });
const grantId = grant.data?.grantId;
out('3.grant.create', {
  httpStatus: grant.status, grantId, status: grant.data?.status,
  releaseId: grant.data?.source?.releaseId ?? null,
  knowledgeRequested: [KNOWLEDGE],
  allowedCapabilitiesReturned: grant.data?.allowedCapabilities ?? null,
  capabilityDigest: grant.data?.capabilityDigest ?? null,
  code: codeOf(grant), message: msgOf(grant),
});
if (!grantId) process.exit(6);

const gsub = await call('POST', `/api/v1/market/agent-grants/${grantId}/submit`, { tenantId: TENANT }, ADMIN, { 'idempotency-key': `c1-a3-grant-sub-${Date.now()}` });
const gApproval = gsub.data?.approvalId;
const gHash = gsub.data?.payloadHash;
out('3.grant.submit', { httpStatus: gsub.status, approvalId: gApproval, payloadHash: gHash, status: gsub.data?.status, code: codeOf(gsub), message: msgOf(gsub) });
if (!gApproval) process.exit(7);

const nonce2 = await call('POST', `/api/v1/approvals/${gApproval}/decision-nonce`, {}, APPROVER);
const decided2 = await call('POST', `/api/v1/approvals/${gApproval}/decide`, {
  decision: 'APPROVE', expectedPayloadHash: gHash, nonce: nonce2.data?.nonce, reason: PURPOSE,
}, APPROVER);
out('3.grant.decide', {
  httpStatus: decided2.status, status: decided2.data?.status,
  activationState: decided2.data?.activationState ?? decided2.data?.activation_state,
  code: codeOf(decided2), message: msgOf(decided2),
});

const activated = await call('POST', `/api/v1/market/agent-grants/${grantId}/activate`, { tenantId: TENANT }, ADMIN);
const grantView = activated.data?.grant ?? activated.data;
out('3.grant.activate', {
  httpStatus: activated.status, status: grantView?.status,
  releaseId: grantView?.source?.releaseId ?? null,
  allowedCapabilities: grantView?.allowedCapabilities ?? null,
  capabilityDigest: grantView?.capabilityDigest ?? null,
  code: codeOf(activated), message: msgOf(activated),
});

// ---------- 4. PDP policy ----------
const policy = await call('POST', '/policy', {
  subject: 'node.win.1', resource: `knowledge:${KNOWLEDGE}`, action: 'knowledge.retrieve',
  dataScope: TENANT, effect: 'allow',
});
out('4.policy.register', {
  httpStatus: policy.status, policyId: policy.data?.id, subject: policy.data?.subject,
  resource: policy.data?.resource, action: policy.data?.action,
  dataScope: policy.data?.data_scope, effect: policy.data?.effect,
  code: codeOf(policy), message: msgOf(policy),
});

// ---------- 5. session ----------
const session = await call('POST', '/api/v1/market/sessions', {
  tenantId: TENANT, orgPositionId: 'pos.e37.quality', grantId, purpose: PURPOSE,
  resourceId: 'dshres.tenant-a.node.win.1.dsh.win.1',
}, ADMIN, { 'idempotency-key': `c1-a3-session-${Date.now()}` });
const sessionId = session.data?.sessionId ?? null;
out('5.session.create', {
  httpStatus: session.status, sessionId, status: session.data?.status,
  code: codeOf(session), message: msgOf(session),
  details: session.data?.error?.details ?? null,
  resolvedVersion: session.data?.resolvedVersion ?? null,
});
if (sessionId) {
  const manifest = await call('GET', `/api/v1/market/sessions/${sessionId}/manifest`, undefined, ADMIN);
  const entries = manifest.data?.manifest?.entries ?? [];
  out('5.session.manifest', {
    httpStatus: manifest.status, manifestDigest: manifest.data?.manifestDigest ?? null,
    entryTypes: entries.map((e) => e.type),
    knowledgeEntries: entries.filter((e) => e.type === 'KNOWLEDGE'),
    limitations: manifest.data?.manifest?.limitations ?? null,
  });
} else {
  out('5.session.manifest', { skipped: true, reason: 'session not created' });
}
out('SUMMARY', { listingId: LISTING, grantId, sessionCreated: Boolean(sessionId), sessionErrorCode: codeOf(session) });
