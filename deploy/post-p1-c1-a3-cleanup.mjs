// A3 cleanup: unlist the test listing and revoke the test grant (window still open).
// Then close the window at the shell layer; this script only uses public APIs.
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ADMIN = '00002018';
const LISTING = process.env.LISTING_ID;
const GRANT = process.env.GRANT_ID;
const REASON = 'TEST_FIXTURE_C1_A3_CLEANUP';
if (!SECRET || !LISTING || !GRANT) { console.error('missing env'); process.exit(2); }
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(ADMIN), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 600) }; }
  return { status: res.status, data };
}
const out = (step, payload) => console.log(JSON.stringify({ step, ...payload }));

const unlist = await call('POST', `/api/v1/market/listings/${LISTING}/unlist`, { tenantId: 'tenant-a', reason: REASON });
out('cleanup.listing.unlist', { httpStatus: unlist.status, status: unlist.data?.status, unlistReason: unlist.data?.unlistReason ?? unlist.data?.unlist_reason, code: unlist.data?.error?.code ?? null, message: unlist.data?.error?.message ?? null });

const revoke = await call('POST', `/api/v1/market/agent-grants/${GRANT}/revoke`, { tenantId: 'tenant-a', reason: REASON });
out('cleanup.grant.revoke', { httpStatus: revoke.status, status: revoke.data?.status ?? revoke.data?.grant?.status, revokedAt: revoke.data?.revokedAt ?? revoke.data?.grant?.revokedAt ?? null, revokeReason: revoke.data?.revokeReason ?? revoke.data?.grant?.revokeReason ?? null, code: revoke.data?.error?.code ?? null, message: revoke.data?.error?.message ?? null });
