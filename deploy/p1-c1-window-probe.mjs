// Window close regression probe: market write endpoints must be disabled again.
import { createHmac } from 'node:crypto';
const SECRET = process.env.JWT_SECRET;
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
const res = await fetch(GOV + '/api/v1/market/listings', {
  method: 'POST',
  headers: { authorization: 'Bearer ' + jwt('00002018'), 'content-type': 'application/json' },
  body: JSON.stringify({ title: 'WINDOW_CLOSED_PROBE', edition: '1.0', summary: 'probe', domain: 'quality', executionModes: 'SESSION', capabilityManifest: { skills: [], tools: [], knowledge: [], contexts: [], dataScopes: [] } }),
});
const text = await res.text();
let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 400) }; }
console.log(JSON.stringify({ step: 'window.closed.write_probe', httpStatus: res.status, code: data?.error?.code ?? data?.code ?? null, message: data?.error?.message ?? data?.message ?? null }));
const get = await fetch(GOV + '/api/v1/market/listings', { headers: { authorization: 'Bearer ' + jwt('00002018') } });
console.log(JSON.stringify({ step: 'window.closed.read_probe', httpStatus: get.status }));
if (res.status !== 403 || (data?.error?.code ?? data?.code) !== 'FEATURE_DISABLED') process.exit(1);
