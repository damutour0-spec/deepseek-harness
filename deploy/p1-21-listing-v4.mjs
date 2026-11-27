// P1-20 stage 6: correct listing with capabilityManifest → approve/publish → grant → session.
// MODE: create | publish | grant | grant-decide | session
import { createHmac } from 'node:crypto';
const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const APPROVER = process.env.APPROVER_SUB || '00001509';
const TOOL = { toolId: 'tool.qms.search_quality_records', version: '1.0.1', schemaDigest: 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4', executionMode: 'GATEWAY' };
const SOURCE = {
  rolePackageId: 'role.qms-e2e@1.0.0',
  packageDigest: 'sha256:60d86a472dc998e2cf1b5dfaa82a426d47805c4c156f89df42f248dfb4b379b0',
  releaseId: 'rel.1795746714033',
  releaseContentDigest: 'sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c',
  evaluationRunId: 'evr.1795746714020',
  frozen: true, dependenciesClosed: true, evaluationStatus: 'PASSED',
};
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
const mode = process.env.MODE;
if (mode === 'create') {
  const c = await call('POST', '/api/v1/market/listings', {
    tenantId: 'tenant-a', title: 'EAAGP P1-21 QMS E2E Listing v4', edition: '1.0.0',
    summary: 'P1-20 controlled window: QMS quality records tool (capability manifest)',
    domain: 'quality',
    capabilityManifest: { tools: [TOOL], skills: [], contexts: [], dataScopes: ['qms.quality.read', 'qms.quality.read.metadata'] },
    source: SOURCE,
  }, '00002018');
  console.log('create', c.status, JSON.stringify(c.data).slice(0, 500));
  const id = c.data?.listingId, rev = c.data?.currentRevisionNo, digest = c.data?.currentRevisionDigest;
  if (!id) process.exit(2);
  const s = await call('POST', `/api/v1/market/listings/${id}/revisions/${rev}/submit`, {}, '00002018', { 'if-match': digest });
  console.log('submit', s.status, JSON.stringify(s.data).slice(0, 400));
  console.log('RESULT', JSON.stringify({ listingId: id, rev, digest }));
} else if (mode === 'publish') {
  const id = process.env.LISTING_ID, approval = process.env.APPROVAL_ID, hash = process.env.PAYLOAD_HASH;
  const n = await call('POST', `/api/v1/approvals/${approval}/decision-nonce`, {}, APPROVER);
  const nonce = n.data?.nonce;
  const d = await call('POST', `/api/v1/approvals/${approval}/decide`, { decision: 'APPROVE', expectedPayloadHash: hash, nonce, reason: 'P1-20 test window' }, APPROVER);
  console.log('decide', d.status, JSON.stringify(d.data).slice(0, 300));
  const p = await call('POST', `/api/v1/market/listings/${id}/publish`, {}, '00002018');
  console.log('publish', p.status, JSON.stringify({ status: p.data?.status }).slice(0, 200));
} else if (mode === 'grant') {
  const id = process.env.LISTING_ID;
  const g = await call('GET', `/api/v1/market/listings/${id}`, undefined, '00002018');
  const rev = g.data?.currentRevisionNo, digest = g.data?.currentRevisionDigest;
  console.log('listing', JSON.stringify({ status: g.data?.status, rev, digest }));
  const r = await call('POST', '/api/v1/market/agent-grants', {
    tenantId: 'tenant-a', listingId: id, revisionNo: rev, revisionDigest: digest,
    subject: { orgPositionIds: ['pos.e37.quality'] },
    allowedCapabilities: { tools: [TOOL], skills: [], contexts: [], dataScopes: ['qms.quality.read', 'qms.quality.read.metadata'] },
    purpose: 'P1-9 场景 B：QMS 质量记录检索',
  }, '00002018', { 'idempotency-key': 'p1-20-grant2-' + Date.now() });
  console.log('grant', r.status, JSON.stringify(r.data).slice(0, 900));
} else if (mode === 'grant-decide') {
  const grantId = process.env.GRANT_ID, approval = process.env.APPROVAL_ID, hash = process.env.PAYLOAD_HASH;
  const n = await call('POST', `/api/v1/approvals/${approval}/decision-nonce`, {}, APPROVER);
  const d = await call('POST', `/api/v1/approvals/${approval}/decide`, { decision: 'APPROVE', expectedPayloadHash: hash, nonce: n.data?.nonce, reason: 'P1-20 test window' }, APPROVER);
  console.log('decide', d.status, JSON.stringify(d.data).slice(0, 400));
  const a = await call('POST', `/api/v1/market/agent-grants/${grantId}/activate`, { tenantId: 'tenant-a' }, '00002018');
  console.log('activate', a.status, JSON.stringify(a.data).slice(0, 500));
} else if (mode === 'session') {
  const grantId = process.env.GRANT_ID;
  const s = await call('POST', '/api/v1/market/sessions', {
    tenantId: 'tenant-a', orgPositionId: 'pos.e37.quality', grantId,
    purpose: 'P1-9 场景 B：QMS 质量记录检索',
    resourceId: 'dshres.tenant-a.node.win.1.dsh.win.1',
  }, '00002018', { 'idempotency-key': 'p1-20-session-' + Date.now() });
  console.log('session', s.status, JSON.stringify(s.data).slice(0, 600));
  const sid = s.data?.sessionId;
  if (!sid) process.exit(3);
  const m = await call('GET', `/api/v1/market/sessions/${sid}/manifest`, undefined, '00002018');
  const entries = m.data?.manifest?.entries ?? [];
  console.log('manifest', m.status, JSON.stringify({ digest: m.data?.manifestDigest, toolEntries: entries.filter((e) => e.type === 'TOOL') }).slice(0, 900));
  console.log('RESULT', JSON.stringify({ sessionId: sid }));
}
