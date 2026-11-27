// P1-21 E2E: cancel stale TaskRun + create fresh session for QMS test.
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const GRANT = process.env.GRANT_ID || 'agr.mwyf5p77c73664ee1514';
function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub: '00002018', iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, extraHeaders = {}) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(), 'content-type': 'application/json', ...extraHeaders }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  return { status: res.status, data };
}
const cancel = await call('POST', '/api/v1/task-runs/run.1795751221138/cancel', { reason: 'MANUAL' });
console.log('cancel', cancel.status, JSON.stringify(cancel.data).slice(0, 300));
const session = await call('POST', '/api/v1/market/sessions', {
  tenantId: 'tenant-a', orgPositionId: 'pos.e37.quality', grantId: GRANT,
  purpose: 'P1-9 场景 B：QMS 质量记录检索（P1-21 修复验证）',
  resourceId: 'dshres.tenant-a.node.win.1.dsh.win.1',
}, { 'idempotency-key': 'p1-21-e2e-' + Date.now() });
console.log('session', session.status, JSON.stringify(session.data).slice(0, 500));
console.log('SESSION_ID=' + (session.data?.sessionId ?? ''));
