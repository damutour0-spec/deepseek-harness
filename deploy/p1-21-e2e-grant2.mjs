// P1-21 C: create grant for Listing v4 with configurable dataScopes/approver.
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const APPROVER = process.env.APPROVER_SUB || '00002018';
const REQUESTER = process.env.REQUESTER_SUB || '00001509';
const LISTING = process.env.LISTING_ID;
const REV = process.env.REVISION_NO || 'lrev_002';
const DIGEST = process.env.REVISION_DIGEST;
const SCOPES = (process.env.DATA_SCOPES || 'qms.quality.read').split(',').map((s) => s.trim()).filter(Boolean);
const LABEL = process.env.LABEL || 'positive';
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, sub = REQUESTER, headers = {}) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(sub), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  return { status: res.status, data };
}
const created = await call('POST', '/api/v1/market/agent-grants', {
  tenantId: 'tenant-a', listingId: LISTING, revisionNo: REV, revisionDigest: DIGEST,
  subject: { orgPositionIds: ['pos.e37.quality'] },
  allowedCapabilities: { tools: ['tool.qms.search_quality_records@1.0.1'], skills: [], contexts: [], dataScopes: SCOPES },
  purpose: `P1-21 C ${LABEL}: QMS quality records (controlled E2E)`,
}, REQUESTER, { 'idempotency-key': `p1-21-c-${LABEL}-${Date.now()}` });
console.log('grant', created.status, JSON.stringify(created.data).slice(0, 400));
const gid = created.data?.grantId; if (!gid) process.exit(2);
const submitted = await call('POST', `/api/v1/market/agent-grants/${gid}/submit`, { tenantId: 'tenant-a' }, REQUESTER, { 'idempotency-key': `p1-21-c-${LABEL}-submit-${Date.now()}` });
console.log('submit', submitted.status, JSON.stringify(submitted.data).slice(0, 220));
const apId = submitted.data?.approvalId; const hash = submitted.data?.payloadHash;
const nonce = await call('POST', `/api/v1/approvals/${apId}/decision-nonce`, {}, APPROVER);
const decide = await call('POST', `/api/v1/approvals/${apId}/decide`, { decision: 'APPROVE', expectedPayloadHash: hash, nonce: nonce.data?.nonce, reason: `P1-21 C ${LABEL} controlled E2E` }, APPROVER);
console.log('decide', decide.status, JSON.stringify(decide.data).slice(0, 220));
const act = await call('POST', `/api/v1/market/agent-grants/${gid}/activate`, { tenantId: 'tenant-a' }, REQUESTER);
console.log('activate', act.status, JSON.stringify(act.data).slice(0, 220));
console.log('GRANT_ID=' + gid);
