// Evaluate + publish QMS Tool v1.0.1 — inside governance container.
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub: '00002018', iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 400) }; }
  return { status: res.status, data };
}
function log(l, r) { console.log(l, r.status, JSON.stringify(r.data).slice(0, 900)); }

log('evaluate', await call('POST', '/api/v1/asset-evaluation-runs', { assetVersionId: 'tool.qms.search_quality_records@1.0.1', datasetVersion: 'qms-tool-v1.0.1+mysql-readonly' }));
log('publish', await call('POST', '/api/v1/assets/tool.qms.search_quality_records/versions/1.0.1/publish', {}));
const list = await call('GET', '/api/v1/assets/tool.qms.search_quality_records/versions');
log('versions', { status: list.status, data: (list.data.items || []).map((x) => ({ version: x.version, lifecycle: x.lifecycle_state || x.lifecycle, eval: x.eval_status, digest: x.content_digest })) });
