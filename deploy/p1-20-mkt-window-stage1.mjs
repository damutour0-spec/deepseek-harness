// P1-20 MKT window stage 1: create listing + submit (inside governance container).
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub: '00002018', iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, headers = {}) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + jwt(), 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 600) }; }
  return { status: res.status, data };
}
const create = await call('POST', '/api/v1/market/listings', {
  tenantId: 'tenant-a',
  title: 'EAAGP P1-20 QMS E2E Listing',
  edition: '1.0.0',
  summary: 'P1-20 controlled window: QMS quality records tool',
  domain: 'quality',
});
console.log('create', create.status, JSON.stringify(create.data).slice(0, 900));
const id = create.data?.id ?? create.data?.listingId;
const rev = create.data?.currentRevisionNo ?? create.data?.current_revision_no ?? 1;
const digest = create.data?.currentRevisionDigest ?? create.data?.current_revision_digest;
console.log('listing', JSON.stringify({ id, rev, digest }));
if (!id || !digest) process.exit(2);
const submit = await call('POST', `/api/v1/market/listings/${id}/revisions/${rev}/submit`, {}, { 'if-match': digest });
console.log('submit', submit.status, JSON.stringify(submit.data).slice(0, 900));
