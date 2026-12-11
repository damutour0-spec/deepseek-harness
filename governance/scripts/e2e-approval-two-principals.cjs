const { createHmac } = require('crypto');
const BASE = 'http://localhost:3002';
const SECRET = 'local-e2e-secret-2026';

function issueToken(userId) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: userId, iat: now, nbf: now, exp: now + 3600, iss: 'mfg-governance', aud: 'mfg-console' };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

const tokDemo = issueToken('u.demo');
const tokApprover = issueToken('u.approver');
const h = (tok) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` });
const h64 = (c) => `sha256:${c.repeat(64)}`;

async function call(label, path, { method = 'GET', tok, body } = {}) {
  const res = await fetch(`${BASE}${path}`, { method, headers: h(tok), body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  console.log(`${label}: ${res.status} ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return null; }
}

async function main() {
  const payload = {
    schemaVersion: 'eaagp.listing-review-proposal/v1', tenantId: 'tenant-a',
    listingId: 'lst_demo1', revisionNo: 1, revisionDigest: h64('1'),
    source: {
      rolePackageId: 'rp_demo1', packageDigest: h64('2'), releaseId: 'rel_demo1',
      releaseContentDigest: h64('3'), evaluationRunId: null, evaluationDigest: null,
      evaluationStatus: 'PASSED',
    },
    capabilityManifestDigest: null, riskProfileDigest: null, dataScopes: [], purpose: 'demo',
  };
  const apr = await call('创建审批(u.demo)', '/api/v1/approvals', {
    method: 'POST', tok: tokDemo,
    body: { kind: 'market-listing-review', tenantId: 'tenant-a', subjectType: 'LISTING', subjectRef: 'lst_demo1', payload, requester: { principalId: 'u.demo' } },
  });
  if (!apr?.approvalId) { console.log('审批创建失败，停止'); return; }
  const id = apr.approvalId;
  const nonceRes = await call('取 nonce(u.approver)', `/api/v1/approvals/${id}/decision-nonce`, { method: 'POST', tok: tokApprover });
  const nonce = nonceRes?.nonce ?? nonceRes?.decisionNonce;
  if (!nonce) { console.log('nonce 获取失败，停止'); return; }
  await call('决策 APPORVE(u.approver)', `/api/v1/approvals/${id}/decide`, {
    method: 'POST', tok: tokApprover,
    body: { decision: 'APPROVE', reason: 'e2e demo', expectedPayloadHash: apr.payloadHash, nonce },
  });
  await call('审批详情', `/api/v1/approvals/${id}`, { tok: tokDemo });
  await call('取 nonce 再决策(重复)', `/api/v1/approvals/${id}/decision-nonce`, { method: 'POST', tok: tokApprover });
}

main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
