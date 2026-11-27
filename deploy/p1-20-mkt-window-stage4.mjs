// P1-20 stage 4 (test approver seed): decide listing approval + publish.
// Runs inside governance container. Admin JWT for publish; approver JWT (test seed) for decide.
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const APPROVER = process.env.APPROVER_USER || 'test.approver.p1-20';
const APPROVAL = process.env.APPROVAL_ID || 'apr.mwyex4t1.e3dd016ab98947f6';
const LISTING = process.env.LISTING_ID || 'lst_3e73aa65652b469e';
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, sub, headers = {}) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(sub), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 600) }; }
  return { status: res.status, data };
}
// read approval via db? use API as admin
const ap = await call('GET', `/api/v1/approvals/${APPROVAL}`, undefined, '00002018');
console.log('approval', ap.status, JSON.stringify({ status: ap.data?.status, hash: ap.data?.payloadHash, type: ap.data?.approvalType }).slice(0, 400));
const payloadHash = ap.data?.payloadHash;
if (!payloadHash) process.exit(2);
const nonce = await call('POST', `/api/v1/approvals/${APPROVAL}/decision-nonce`, {}, APPROVER);
console.log('nonce', nonce.status, JSON.stringify(nonce.data).slice(0, 300));
const n = nonce.data?.nonce ?? nonce.data?.data?.nonce;
if (!n) process.exit(3);
const decide = await call('POST', `/api/v1/approvals/${APPROVAL}/decide`, { decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: n, reason: 'P1-20 controlled test window (test approver seed)' }, APPROVER);
console.log('decide', decide.status, JSON.stringify(decide.data).slice(0, 500));
const publish = await call('POST', `/api/v1/market/listings/${LISTING}/publish`, {}, '00002018');
console.log('publish', publish.status, JSON.stringify({ id: publish.data?.id ?? publish.data?.listingId, status: publish.data?.status, rev: publish.data?.currentRevisionNo, digest: publish.data?.currentRevisionDigest }).slice(0, 500));
