// Tool v1.0.1 freeze/publish (QMS) — runs inside governance container.
import fs from 'node:fs';
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ASSET_ID = 'tool.qms.search_quality_records';
const VERSION = process.env.VERSION || '1.0.1';
const TENANT = process.env.TENANT_ID || 'tenant-a';
const content = JSON.parse(fs.readFileSync(process.env.TOOL_CONTENT || '/tmp/qms-tool-v1.0.1.json', 'utf8'));

function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub: '00002018', iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, extra = {}) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(), 'content-type': 'application/json', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 400) }; }
  return { status: res.status, data };
}
function log(l, r, pick) { console.log(l, r.status, JSON.stringify(pick ? pick(r.data) : r.data).slice(0, 600)); }

const a = await call('POST', '/api/v1/assets', { id: ASSET_ID, kind: 'tool', name: 'QMS 质量记录查询（真实后端）', tenantId: TENANT });
log('asset', a, (d) => ({ id: d.id, kind: d.kind, status: d.status }));

const v = await call('POST', `/api/v1/assets/${ASSET_ID}/versions`, { version: VERSION, schema: content });
log('version', v, (d) => ({ versionId: d.versionId || d.id, digest: d.contentDigest || d.compiledDigest, lifecycle: d.lifecycleState || d.lifecycle }));
if (![200, 201, 409].includes(v.status)) process.exit(2);

const p = await call('POST', `/api/v1/assets/${ASSET_ID}/versions/${VERSION}/publish`, {});
log('publish', p, (d) => ({ status: d.status || d.lifecycleState || d.lifecycle, digest: d.contentDigest }));
const list = await call('GET', `/api/v1/assets/${ASSET_ID}/versions`);
log('versions', list, (d) => (d.items || []).map((x) => ({ version: x.version, lifecycle: x.lifecycleState || x.lifecycle, digest: (x.contentDigest || '').slice(0, 30) })));
console.log('RESULT', JSON.stringify({ assetId: ASSET_ID, version: VERSION, contentDigest: v.data?.contentDigest || null }));
