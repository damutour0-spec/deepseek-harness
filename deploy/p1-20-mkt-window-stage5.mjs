// P1-20 stage 5: publish listing + create grant (admin JWT).
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const LISTING = process.env.LISTING_ID || 'lst_3e73aa65652b469e';
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, sub, headers = {}) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(sub), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 700) }; }
  return { status: res.status, data };
}
const pub = await call('POST', `/api/v1/market/listings/${LISTING}/publish`, {}, '00002018');
console.log('publish', pub.status, JSON.stringify(pub.data).slice(0, 700));
const got = await call('GET', `/api/v1/market/listings/${LISTING}`, undefined, '00002018');
const rev = got.data?.currentRevisionNo ?? got.data?.currentRevision?.revisionNo;
const digest = got.data?.currentRevisionDigest ?? got.data?.currentRevision?.revisionDigest;
console.log('listing', JSON.stringify({ status: got.data?.status, rev, digest }));
if (!digest) process.exit(2);
const grant = await call('POST', '/api/v1/market/agent-grants', {
  tenantId: 'tenant-a',
  listingId: LISTING,
  revisionNo: rev,
  revisionDigest: digest,
  subject: { orgPositionIds: ['pos.e37.quality'] },
  allowedCapabilities: {
    tools: [{ toolId: 'tool.qms.search_quality_records', version: '1.0.1', schemaDigest: 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4', executionMode: 'GATEWAY' }],
    skills: [], contexts: [], dataScopes: ['QMS-READ'],
  },
  purpose: 'P1-9 场景 B：QMS 质量记录检索',
}, '00002018', { 'idempotency-key': 'p1-20-grant-' + Date.now() });
console.log('grant', grant.status, JSON.stringify(grant.data).slice(0, 900));
