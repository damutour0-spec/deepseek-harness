// P1-21 E2E: create grant with exact tool ref, approve via test approver, activate.
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const APPROVER = 'test.approver.p1-20';
const LISTING = 'lst_a10ebe2026544280';
const REV = 'lrev_002';
const DIGEST = 'sha256:14bd8ec153bd0ab15e078371226e7dfd12d566c31455e5c077aa52fa2ce583e5';
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, sub = '00002018', headers = {}) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(sub), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  return { status: res.status, data };
}
const created = await call('POST', '/api/v1/market/agent-grants', {
  tenantId: 'tenant-a', listingId: LISTING, revisionNo: REV, revisionDigest: DIGEST,
  subject: { orgPositionIds: ['pos.e37.quality'] },
  allowedCapabilities: { tools: ['tool.qms.search_quality_records@1.0.1'], skills: [], contexts: [], dataScopes: ['qms.quality.read'] },
  purpose: 'P1-9 场景 B：QMS 质量记录检索（P1-21 修复验证）',
}, '00002018', { 'idempotency-key': 'p1-21-grant5-' + Date.now() });
console.log('grant', created.status, JSON.stringify(created.data).slice(0, 500));
const gid = created.data?.grantId; if (!gid) process.exit(2);
const submitted = await call('POST', `/api/v1/market/agent-grants/${gid}/submit`, { tenantId: 'tenant-a' }, '00002018', { 'idempotency-key': 'p1-21-grant5-submit-' + Date.now() });
console.log('submit', submitted.status, JSON.stringify(submitted.data).slice(0, 300));
const apId = submitted.data?.approvalId; const hash = submitted.data?.payloadHash;
const nonce = await call('POST', `/api/v1/approvals/${apId}/decision-nonce`, {}, APPROVER);
const decide = await call('POST', `/api/v1/approvals/${apId}/decide`, { decision: 'APPROVE', expectedPayloadHash: hash, nonce: nonce.data?.nonce, reason: 'P1-21 controlled E2E' }, APPROVER);
console.log('decide', decide.status, JSON.stringify(decide.data).slice(0, 300));
const act = await call('POST', `/api/v1/market/agent-grants/${gid}/activate`, { tenantId: 'tenant-a' }, '00002018');
console.log('activate', act.status, JSON.stringify(act.data).slice(0, 300));
console.log('GRANT_ID=' + gid);
