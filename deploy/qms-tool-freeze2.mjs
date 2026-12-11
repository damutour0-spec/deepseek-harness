// QMS MCP server + Tool v1.0.1 freeze/publish — runs inside governance container.
import fs from 'node:fs';
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const TENANT = process.env.TENANT_ID || 'tenant-a';
const providerContent = JSON.parse(fs.readFileSync('/tmp/qms-mcp-server-v1.json', 'utf8'));
const toolContent = JSON.parse(fs.readFileSync('/tmp/qms-tool-v1.0.1.json', 'utf8'));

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
function log(l, r) { console.log(l, r.status, JSON.stringify(r.data).slice(0, 800)); }

// 1) provider asset + version 1.0.0
log('provider-asset', await call('POST', '/api/v1/assets', { id: 'mcp-server-qms', kind: 'mcp-server', name: 'QMS MCP Server (MySQL read-only)', tenantId: TENANT }));
log('provider-version', await call('POST', '/api/v1/assets/mcp-server-qms/versions', { version: '1.0.0', schema: providerContent }));
const provList = await call('GET', '/api/v1/assets/mcp-server-qms/versions');
log('provider-list', provList);

// 2) tool asset + version 1.0.1
log('tool-asset', await call('POST', '/api/v1/assets', { id: 'tool.qms.search_quality_records', kind: 'tool', name: 'QMS 质量记录查询（真实后端）', tenantId: TENANT }));
const toolV = await call('POST', '/api/v1/assets/tool.qms.search_quality_records/versions', { version: '1.0.1', schema: toolContent });
log('tool-version', toolV);
const tollList = await call('GET', '/api/v1/assets/tool.qms.search_quality_records/versions');
log('tool-list', tollList);

// 3) publish tool version
if (toolV.status === 200 || toolV.status === 201) {
  log('tool-publish', await call('POST', '/api/v1/assets/tool.qms.search_quality_records/versions/1.0.1/publish', {}));
}
log('tool-list-final', await call('GET', '/api/v1/assets/tool.qms.search_quality_records/versions'));
