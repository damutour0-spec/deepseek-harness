// P1-21 E2E: create + dispatch TaskRun bound to fresh session/lease.
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const SESSION = process.env.SESSION_ID;
const LEASE = process.env.LEASE_ID;
const ASSIGNMENT = 'asg.1795750681335';
function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub: '00002018', iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body) {
  const res = await fetch(GOV + path, { method, headers: { authorization: 'Bearer ' + jwt(), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  return { status: res.status, data };
}
const created = await call('POST', '/api/v1/task-runs', {
  assignmentId: ASSIGNMENT,
  marketSessionId: SESSION,
  leaseId: LEASE,
  input: { prompt: '请使用 QMS 工具 qms.search_quality_records 查询 productNo=3000042352、batch=26092204、limit=3，并报告返回记录数及 recordId/defectType/description。' },
  outputTarget: { kind: 'none' },
});
console.log('task', created.status, JSON.stringify(created.data).slice(0, 500));
const id = created.data?.id;
if (!id) process.exit(2);
const d = await call('POST', `/api/v1/task-runs/${id}/dispatch`, {});
console.log('dispatch', d.status, JSON.stringify(d.data).slice(0, 200));
console.log('TASK_ID=' + id);
