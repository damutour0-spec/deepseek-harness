// P1-20 MKT window stage 2: freeze source on revision + submit (inside governance container).
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const LISTING = process.env.LISTING_ID || 'lst_3e73aa65652b469e';
const REV = 'lrev_001';
function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub: '00002018', iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, headers = {}) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 700) }; }
  return { status: res.status, data };
}
const get = await call('GET', `/api/v1/market/listings/${LISTING}`);
const cur = get.data?.currentRevision ?? get.data;
console.log('current', get.status, JSON.stringify({ rev: cur?.revisionNo, digest: cur?.revisionDigest }).slice(0, 300));
const oldDigest = cur?.revisionDigest;
const source = {
  rolePackageId: 'role.qms-e2e@1.0.0',
  packageDigest: 'sha256:60d86a472dc998e2cf1b5dfaa82a426d47805c4c156f89df42f248dfb4b379b0',
  releaseId: 'rel.1795746714033',
  releaseContentDigest: 'sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c',
  evaluationRunId: 'evr.1795746714020',
  frozen: true,
  dependenciesClosed: true,
  evaluationStatus: 'VALID',
};
const put = await call('PUT', `/api/v1/market/listings/${LISTING}/revisions/${REV}`, { expectedRevisionDigest: oldDigest, source }, { 'if-match': oldDigest });
console.log('put', put.status, JSON.stringify(put.data).slice(0, 700));
const newDigest = put.data?.revisionDigest ?? put.data?.currentRevisionDigest ?? put.data?.currentRevision?.revisionDigest;
console.log('newDigest', newDigest);
if (!newDigest) process.exit(2);
const submit = await call('POST', `/api/v1/market/listings/${LISTING}/revisions/${REV}/submit`, {}, { 'if-match': newDigest });
console.log('submit', submit.status, JSON.stringify(submit.data).slice(0, 900));
