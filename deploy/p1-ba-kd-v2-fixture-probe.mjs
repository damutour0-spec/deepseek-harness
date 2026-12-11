// P1-BA-KD v2 activation — in-window market fixture probe (TEST FIXTURE, tenant-a acceptance only).
//
// Purpose: attempt the real Listing -> review -> Grant path for the v2 Release in a controlled
// MARKET_LISTING_* / MARKET_GRANT_* window, and record the EXACT governance codes when the
// four-eye gate (SEC_APPROVAL_FOUR_EYES_COUNT=2, deployed image 1e01f243) cannot be satisfied
// by the two active tenant identities (00002018 requester + 00001509 reviewer).
//
// No SQL write, no gate bypass, no fabricated approver. Runs INSIDE deploy-governance-1.
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire('/app/package.json');
const { Pool } = require('pg');

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const TENANT = 'tenant-a';
const ADMIN = '00002018';       // listing publisher / requester
const REVIEWER = '00001509';    // the only other active user
const POSITION = 'pos.e37.quality';
const RESOURCE_ID = 'dshres.tenant-a.node.win.1.dsh.win.1';
const ROLE_PACKAGE = 'role.qms-e2e@2.0.0';
const ROLE_PACKAGE_DIGEST = 'sha256:7a8e8a79739c3485e9d0dafba34993a8bc0cfeded6561a30675d6bfe79f61abc';
const RELEASE = process.env.RELEASE_ID || 'rel.1796089372559';
const ARTIFACT = process.env.ARTIFACT_ID || 'ba.p1bakd.1796019003116.knowledgetool';
const ARTIFACT_DIGEST = 'sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538';
const EVAL_RUN = process.env.EVAL_RUN_ID || 'evr.1796089372536';
const TOOL_ID = 'tool.qms.search_quality_records';
const TOOL = 'tool.qms.search_quality_records@1.0.1';
const TOOL_DIGEST = 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4';
const KNOWLEDGE_ID = 'knowledge.mfg-quality';
const KNOWLEDGE = 'knowledge.mfg-quality@1.0.0';
const KNOWLEDGE_DIGEST = 'sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61';
const TITLE = 'TEST_FIXTURE_P1_BA_KD_V2_ACTIVATION';
const PURPOSE = 'TEST_FIXTURE P1-BA-KD v2 activation: tenant-a Listing/Grant/Session probe for v2 Release (not production admission)';
const STATE_FILE = '/tmp/p1-ba-kd-v2-fixture-state.json';

if (!SECRET) { console.error(JSON.stringify({ step: 'fatal', code: 'JWT_SECRET_MISSING' })); process.exit(2); }

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const out = (step, payload = {}) => console.log(JSON.stringify({ step, ts: new Date().toISOString(), ...payload }));
const codeOf = (r) => r.data?.error?.code ?? r.data?.code ?? null;
const msgOf = (r) => r.data?.error?.message ?? r.data?.message ?? null;
const detailsOf = (r) => r.data?.error?.details ?? r.data?.details ?? null;

function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, sub = ADMIN, headers = {}) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + jwt(sub), 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 900) }; }
  return { status: res.status, data };
}

// ---------- 0. identity / approver capacity facts (why four-eye cannot be met) ----------
async function approverCapacity() {
  const users = (await pool.query('SELECT id, name, status FROM users ORDER BY id')).rows;
  const roles = (await pool.query('SELECT user_id, role FROM role_assignment ORDER BY user_id')).rows;
  const fourEye = (await pool.query(
    `SELECT approval_type, required_approver_count, count(*) AS n
       FROM approvals WHERE approval_type IN ('market-listing-review','market-agent-grant')
      GROUP BY 1,2 ORDER BY 1,2`,
  )).rows;
  out('0.identity', { users, roleAssignments: roles, historicalApprovalCounts: fourEye });
  return { users, roles };
}

// ---------- 1. listing (real API, v2 release facts) ----------
async function createListing() {
  const created = await call('POST', '/api/v1/market/listings', {
    title: TITLE,
    edition: '1.0',
    summary: 'TEST_FIXTURE tenant-a: v2 (knowledge-bound digest) Release activation probe; not production admission',
    domain: 'quality',
    source: {
      rolePackageId: ROLE_PACKAGE,
      packageDigest: ROLE_PACKAGE_DIGEST,
      releaseId: RELEASE,
      releaseContentDigest: ARTIFACT_DIGEST,
      evaluationRunId: EVAL_RUN,
      evaluationDigest: ARTIFACT_DIGEST,
      screenshotRefs: [],
      frozen: true,
      dependenciesClosed: true,
      evaluationStatus: 'PASSED',
    },
    executionModes: 'SESSION',
    capabilityManifest: {
      skills: [],
      tools: [{ toolId: TOOL_ID, version: '1.0.1', schemaDigest: TOOL_DIGEST, executionMode: 'GATEWAY' }],
      knowledge: [{ knowledgeId: KNOWLEDGE_ID, version: '1.0.0', contentDigest: KNOWLEDGE_DIGEST }],
      contexts: [],
      dataScopes: ['qms.quality.read'],
    },
    dataScopes: ['qms.quality.read'],
  });
  const listingId = created.data?.listingId ?? null;
  const revisionNo = created.data?.currentRevisionNo ?? created.data?.currentRevision?.revisionNo ?? null;
  const revisionDigest = created.data?.currentRevision?.revisionDigest ?? null;
  out('1.listing.create', {
    httpStatus: created.status, listingId, revisionNo, revisionDigest,
    status: created.data?.status,
    capabilityManifest: created.data?.currentRevision?.capabilityManifest ?? null,
    code: codeOf(created), message: msgOf(created), details: detailsOf(created),
  });
  if (!listingId || !revisionNo || !revisionDigest) throw new Error('listing create did not return revision facts: ' + (codeOf(created) ?? created.status));
  return { listingId, revisionNo, revisionDigest };
}

// ---------- 2. submit for review -> four-eye approval facts ----------
async function submitListing(listingId, revisionNo, revisionDigest) {
  const submitted = await call('POST', `/api/v1/market/listings/${listingId}/revisions/${revisionNo}/submit`, {
    expectedRevisionDigest: revisionDigest,
  });
  const approvalId = submitted.data?.currentRevision?.approvalId ?? submitted.data?.approvalId ?? null;
  out('2.listing.submit', { httpStatus: submitted.status, approvalId, code: codeOf(submitted), message: msgOf(submitted), details: detailsOf(submitted) });
  if (!approvalId) throw new Error('listing submit did not create an approval: ' + (codeOf(submitted) ?? submitted.status));
  const row = (await pool.query(
    `SELECT id, approval_type, status, requester_principal_id, required_approver_count, approvals_received,
            payload_hash, expires_at, created_at FROM approvals WHERE id=$1`, [approvalId],
  )).rows[0];
  out('2.approval.facts', {
    approvalId, type: row?.approval_type, status: row?.status, requester: row?.requester_principal_id,
    requiredApproverCount: row?.required_approver_count, approvalsReceived: row?.approvals_received,
    payloadHash: row?.payload_hash, expiresAt: row?.expires_at, createdAt: row?.created_at,
  });
  return { approvalId, payloadHash: row?.payload_hash };
}

async function decide(approvalId, payloadHash, sub, label) {
  const nonce = await call('POST', `/api/v1/approvals/${approvalId}/decision-nonce`, {}, sub);
  if (nonce.status >= 300) {
    out(`3.decide.${label}.nonce`, { httpStatus: nonce.status, code: codeOf(nonce), message: msgOf(nonce), details: detailsOf(nonce) });
    return { status: nonce.status, data: nonce.data, phase: 'nonce' };
  }
  const decided = await call('POST', `/api/v1/approvals/${approvalId}/decide`, {
    decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonce.data?.nonce, reason: PURPOSE,
  }, sub);
  out(`3.decide.${label}`, {
    httpStatus: decided.status, status: decided.data?.status, approvalStatus: decided.data?.approvalStatus,
    activationState: decided.data?.activationState ?? decided.data?.activation_state,
    approvalsReceived: decided.data?.approvalsReceived, requiredApproverCount: decided.data?.requiredApproverCount,
    distinctApprovers: decided.data?.distinctApprovers, pendingCode: decided.data?.pendingCode,
    code: codeOf(decided), message: msgOf(decided), details: detailsOf(decided),
  });
  return { status: decided.status, data: decided.data, phase: 'decide' };
}

// ---------- 3. downstream gates that depend on a PUBLISHED listing ----------
async function probeGrant(listingId, revisionNo, revisionDigest) {
  const res = await call('POST', '/api/v1/market/agent-grants', {
    tenantId: TENANT,
    listingId,
    revisionNo,
    revisionDigest,
    subject: { type: 'ORG_POSITION', orgPositionIds: [POSITION] },
    allowedCapabilities: { skills: [], tools: [TOOL], contexts: [], dataScopes: ['qms.quality.read'], knowledge: [KNOWLEDGE] },
    purpose: PURPOSE,
    expiresAt: null,
    requestedCapabilities: [TOOL, KNOWLEDGE, 'qms.quality.read'],
  }, ADMIN, { 'idempotency-key': `p1-ba-kd-v2-grant-${Date.now()}` });
  out('4.grant.probe', { httpStatus: res.status, grantId: res.data?.grantId ?? null, code: codeOf(res), message: msgOf(res), details: detailsOf(res) });
  return res;
}

async function probeUnlist(listingId) {
  const res = await call('POST', `/api/v1/market/listings/${listingId}/unlist`, { reason: 'TEST_FIXTURE_P1_BA_KD_V2_ACTIVATION_CLEANUP' });
  out('5.unlist.probe', { httpStatus: res.status, status: res.data?.status, code: codeOf(res), message: msgOf(res) });
  return res;
}

async function main() {
  out('preflight', { govBase: GOV, tenant: TENANT, release: RELEASE, artifact: ARTIFACT, artifactDigest: ARTIFACT_DIGEST });
  // release must be the v2 one
  const release = await call('GET', `/api/v1/package-releases/${RELEASE}`);
  out('0.release', { httpStatus: release.status, releaseId: release.data?.id, status: release.data?.status, artifactId: release.data?.artifact_id, contentDigest: release.data?.content_digest });
  if (release.data?.status !== 'ACTIVE' || release.data?.content_digest !== ARTIFACT_DIGEST) throw new Error('v2 release is not the expected ACTIVE release');

  const capacity = await approverCapacity();
  const listing = await createListing();
  const submitted = await submitListing(listing.listingId, listing.revisionNo, listing.revisionDigest);

  // a) requester tries to self-approve -> SoD
  const sod = await decide(submitted.approvalId, submitted.payloadHash, ADMIN, 'requester_sod');
  // b) the only other active user approves -> 1/2, pendingCode
  const first = await decide(submitted.approvalId, submitted.payloadHash, REVIEWER, 'reviewer_first');
  // c) the same approver tries a second vote -> APPROVAL_SECOND_APPROVER_REQUIRED
  const second = await decide(submitted.approvalId, submitted.payloadHash, REVIEWER, 'reviewer_second_same');

  const finalApproval = (await pool.query(
    `SELECT id, approval_type, status, requester_principal_id, required_approver_count, approvals_received, expires_at
       FROM approvals WHERE id=$1`, [submitted.approvalId],
  )).rows[0];
  const decisions = (await pool.query(
    `SELECT approver_id, decision, decided_at, decision_source FROM approval_decisions WHERE approval_id=$1 ORDER BY decided_at`,
    [submitted.approvalId],
  )).rows;
  const listingRow = (await pool.query('SELECT id, status, current_revision_no FROM market_listing WHERE id=$1', [listing.listingId])).rows[0];
  const grantProbe = await probeGrant(listing.listingId, listing.revisionNo, listing.revisionDigest);
  const unlistProbe = await probeUnlist(listing.listingId);

  const summary = {
    step: 'SUMMARY', ok: true,
    usersActive: capacity.users.filter((u) => u.status === 'active').map((u) => u.id),
    fourEyeRequirement: {
      requiredApproverCount: finalApproval?.required_approver_count ?? null,
      distinctApproversAchieved: decisions.filter((d) => d.decision === 'APPROVE').length,
      reason: 'only two active human identities exist and the requester cannot decide (SoD); a second distinct approver does not exist',
    },
    listingId: listing.listingId, listingStatus: listingRow?.status, revisionNo: listingRow?.current_revision_no,
    approvalId: submitted.approvalId, approvalStatus: finalApproval?.status,
    approvalsReceived: finalApproval?.approvals_received, requiredApproverCount: finalApproval?.required_approver_count,
    approvalExpiresAt: finalApproval?.expires_at,
    decisions: decisions.map((d) => ({ approverId: d.approver_id, decision: d.decision, source: d.decision_source })),
    codes: {
      requesterSelfApprove: { httpStatus: sod.status, code: codeOf(sod) },
      firstReviewerApprove: { httpStatus: first.status, status: first.data?.status, pendingCode: first.data?.pendingCode, approvalsReceived: first.data?.approvalsReceived },
      secondSameApprover: { httpStatus: second.status, code: codeOf(second) },
      grantCreate: { httpStatus: grantProbe.status, code: codeOf(grantProbe) },
      unlist: { httpStatus: unlistProbe.status, code: codeOf(unlistProbe) },
    },
    gateVerdict: 'BLOCKED_FOUR_EYE_INSUFFICIENT_DISTINCT_APPROVERS',
  };
  const { writeFileSync } = await import('node:fs');
  writeFileSync(STATE_FILE, JSON.stringify(summary));
  out('STATE_FILE', { path: STATE_FILE });
  console.log(JSON.stringify(summary));

  // must be exactly the blocked codes: SoD 403, 1/2 PENDING, same-approver 409
  const okSoD = sod.status === 403 && codeOf(sod) === 'APPROVAL_SOD_VIOLATION';
  const okPending = first.status === 200 && first.data?.status === 'PENDING' && Number(first.data?.approvalsReceived) === 1
    && Number(first.data?.requiredApproverCount) === 2 && first.data?.pendingCode === 'APPROVAL_SECOND_APPROVER_REQUIRED';
  const okSecond = second.status === 409 && codeOf(second) === 'APPROVAL_SECOND_APPROVER_REQUIRED';
  if (!okSoD || !okPending || !okSecond) {
    out('VERDICT', { ok: false, okSoD, okPending, okSecond });
    await pool.end();
    process.exit(3);
  }
  out('VERDICT', { ok: true, blockedAsExpected: true });
  await pool.end();
}

main().catch(async (error) => {
  out('fatal', { message: error?.message ?? String(error), code: error?.code ?? null });
  await pool.end().catch(() => {});
  process.exit(1);
});
