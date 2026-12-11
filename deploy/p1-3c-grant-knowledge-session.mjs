// P1-3c 生产复验脚本（TEST FIXTURE，仅受控窗口内使用）。运行在 deploy-governance-1 容器内。
//
// 目的：验证 Grant 第五维 `knowledge` 接线（B2）在生产代码上的真实效果：
//   1) 创建 TEST_FIXTURE Listing（capabilityManifest 含 knowledge 精确版本）→ SEC 审核 → 发布；
//   2) 创建 / 提交 / 审批 / 激活含 `knowledge` 的 UsageGrant；
//   3) 校验 DB `allowed_capabilities.knowledge`、`capability_digest` 与 dist 代码复算一致；
//   4) 真实 `POST /api/v1/market/sessions`（预期仍被 B1 节点能力门 409 SM_REQUIRED_ENTRY_UNAVAILABLE 拦截）；
//   5) **只读诊断**：用真实 DB 快照 + 真实 ReleaseManifest 调 `buildSessionManifest`，显式注入
//      SIMULATED nodeCapabilities=['knowledge.reference.v1'] 以把 B1 与 B2 隔离开；不写会话、不改节点能力、
//      不设置任何环境开关。反面对照：去掉 knowledge 的快照 → SM_KNOWLEDGE_NOT_GRANTED。
//
// 清理模式：CLEANUP=1 LISTING_ID=... GRANT_ID=... node p1-3c-grant-knowledge-session.mjs
//
// 用法（宿主机）：
//   sudo docker cp p1-3c-grant-knowledge-session.mjs deploy-governance-1:/tmp/
//   sudo docker exec deploy-governance-1 node /tmp/p1-3c-grant-knowledge-session.mjs
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire('/app/package.json');
const { Pool } = require('pg');

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const TENANT = 'tenant-a';
const ADMIN = '00002018'; // mkt-grant-approver + admin + DSHResource owner
const REVIEWER = '00001509'; // mkt-listing-reviewer + admin（与 Grant 申请人 / 审批人分离，满足 SoD）
const RESOURCE_ID = 'dshres.tenant-a.node.win.1.dsh.win.1';
const POSITION = 'pos.e37.quality';
const KNOWLEDGE_ID = 'knowledge.mfg-quality';
const KNOWLEDGE_VERSION = '1.0.0';
const KNOWLEDGE_REF = `${KNOWLEDGE_ID}@${KNOWLEDGE_VERSION}`;
const KNOWLEDGE_DIGEST = 'sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61';
const TITLE = 'TEST_FIXTURE_P1_3C_KNOWLEDGE_GRANT';
const PURPOSE = 'TEST_FIXTURE P1-3c B2: Grant knowledge 第五维接线复验（受控窗口）';
const SOURCE = {
  rolePackageId: 'role.quality@1.0.0',
  packageDigest: 'sha256:7c35667a939f0bd98b39ec1efb246dd5d411b304a806bf5c3abd1a593404e7e7',
  releaseId: 'rel.1795787077495',
  // ReleaseManifest body 的 releaseContentDigest（= artifact content digest），不是 manifest 的 content_digest。
  releaseContentDigest: 'sha256:b9e22db827c2cec49f284fd8dec558157b9a2751bb24e8870e61e90f280e5904',
  evaluationRunId: 'evr.1795787077473',
  evaluationDigest: 'sha256:47809c3ff8ffa57af31ccb9dd4b26d4ff990ae98a12be0dc3d9e6d723e958628',
  screenshotRefs: [],
  frozen: true,
  dependenciesClosed: true,
  evaluationStatus: 'PASSED',
};

if (!SECRET) {
  console.error(JSON.stringify({ step: 'fatal', reason: 'JWT_SECRET missing' }));
  process.exit(2);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const out = (step, payload = {}) => console.log(JSON.stringify({ step, ...payload }));
const codeOf = (response) => response.data?.error?.code ?? response.data?.code ?? null;
const messageOf = (response) => response.data?.error?.message ?? response.data?.message ?? null;

function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}

async function call(method, path, body, sub = ADMIN, headers = {}) {
  const response = await fetch(GOV + path, {
    method,
    headers: { authorization: `Bearer ${jwt(sub)}`, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 800) }; }
  return { status: response.status, data };
}

// ---------------------------- 受控窗口关闭后的清理 ----------------------------
async function cleanup() {
  const listingId = process.env.LISTING_ID;
  const grantId = process.env.GRANT_ID;
  if (listingId) {
    const unlisted = await call('POST', `/api/v1/market/listings/${listingId}/unlist`, { reason: 'TEST_FIXTURE_P1_3C_CLEANUP' });
    out('cleanup.listing.unlist', { httpStatus: unlisted.status, status: unlisted.data?.status, code: codeOf(unlisted) });
  }
  if (grantId) {
    const revoked = await call('POST', `/api/v1/market/agent-grants/${grantId}/revoke`, { reason: 'TEST_FIXTURE_P1_3C_CLEANUP' });
    out('cleanup.grant.revoke', { httpStatus: revoked.status, status: revoked.data?.status, code: codeOf(revoked) });
  }
  await pool.end();
}

// ---------------------------- 主流程 ----------------------------
async function main() {
  const auditBefore = (await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n;

  // 1) Listing（含 knowledge 的 revision capabilityManifest）
  const created = await call('POST', '/api/v1/market/listings', {
    title: TITLE,
    edition: '1.0',
    summary: 'P1-3c：Grant 第五维 knowledge 接线复验（TEST FIXTURE）',
    domain: 'quality',
    source: SOURCE,
    executionModes: 'SESSION',
    capabilityManifest: {
      skills: [],
      tools: [],
      knowledge: [{ knowledgeId: KNOWLEDGE_ID, version: KNOWLEDGE_VERSION, contentDigest: KNOWLEDGE_DIGEST }],
      contexts: [],
      dataScopes: [],
    },
    dataScopes: [],
  });
  const listingId = created.data?.listingId ?? null;
  const revisionNo = created.data?.currentRevisionNo ?? created.data?.currentRevision?.revisionNo ?? null;
  const revisionDigest = created.data?.currentRevision?.revisionDigest ?? null;
  out('1.listing.create', {
    httpStatus: created.status, listingId, revisionNo, revisionDigest,
    capabilityManifestKnowledge: created.data?.currentRevision?.capabilityManifest?.knowledge ?? null,
    code: codeOf(created), message: messageOf(created),
  });
  if (!listingId || !revisionNo || !revisionDigest) throw new Error('listing creation did not return revision facts');

  // 2) 提交 Listing 审核（ADMIN）→ 审批（REVIEWER）
  const submittedRevision = await call('POST', `/api/v1/market/listings/${listingId}/revisions/${revisionNo}/submit`, {
    expectedRevisionDigest: revisionDigest,
  }, ADMIN);
  const listingApprovalId = submittedRevision.data?.currentRevision?.approvalId ?? submittedRevision.data?.approvalId ?? null;
  out('2.listing.submit', { httpStatus: submittedRevision.status, approvalId: listingApprovalId, code: codeOf(submittedRevision), message: messageOf(submittedRevision) });
  if (!listingApprovalId) throw new Error('listing submit did not create an approval');
  const listingHash = (await pool.query('SELECT payload_hash FROM approvals WHERE id=$1', [listingApprovalId])).rows[0]?.payload_hash ?? null;

  const listingNonce = await call('POST', `/api/v1/approvals/${listingApprovalId}/decision-nonce`, {}, REVIEWER);
  const listingDecided = await call('POST', `/api/v1/approvals/${listingApprovalId}/decide`, {
    decision: 'APPROVE', expectedPayloadHash: listingHash, nonce: listingNonce.data?.nonce, reason: PURPOSE,
  }, REVIEWER);
  out('2.listing.decide', {
    httpStatus: listingDecided.status, status: listingDecided.data?.status,
    activationState: listingDecided.data?.activationState ?? listingDecided.data?.activation_state,
    decidedBy: listingDecided.data?.decidedBy ?? null, payloadHash: listingHash, code: codeOf(listingDecided), message: messageOf(listingDecided),
  });

  const published = await call('POST', `/api/v1/market/listings/${listingId}/publish`, {}, ADMIN);
  out('3.listing.publish', { httpStatus: published.status, status: published.data?.status, code: codeOf(published), message: messageOf(published) });
  const publishedView = await call('GET', `/api/v1/market/listings/${listingId}`, undefined, ADMIN);
  const publishedRevisionNo = publishedView.data?.currentRevisionNo ?? revisionNo;
  const publishedRevisionDigest = publishedView.data?.currentRevisionDigest ?? revisionDigest;
  out('3.listing.read', {
    httpStatus: publishedView.status, status: publishedView.data?.status,
    revisionNo: publishedRevisionNo, revisionDigest: publishedRevisionDigest,
    capabilityManifestKnowledge: publishedView.data?.currentRevision?.capabilityManifest?.knowledge ?? null,
  });

  // 4) Grant（申请人 REVIEWER ≠ 审批人 ADMIN）
  const grantCreated = await call('POST', '/api/v1/market/agent-grants', {
    tenantId: TENANT,
    listingId,
    revisionNo: publishedRevisionNo,
    revisionDigest: publishedRevisionDigest,
    subject: { type: 'ORG_POSITION', orgPositionIds: [POSITION] },
    allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [], knowledge: [KNOWLEDGE_REF] },
    purpose: PURPOSE,
    expiresAt: null,
  }, REVIEWER, { 'idempotency-key': `p1-3c-grant-${Date.now()}` });
  const grantId = grantCreated.data?.grantId ?? null;
  out('4.grant.create', {
    httpStatus: grantCreated.status, grantId, status: grantCreated.data?.status,
    knowledgeRequested: [KNOWLEDGE_REF],
    allowedCapabilitiesReturned: grantCreated.data?.allowedCapabilities ?? null,
    capabilityDigest: grantCreated.data?.capabilityDigest ?? null,
    code: codeOf(grantCreated), message: messageOf(grantCreated),
  });
  if (!grantId) throw new Error('grant creation failed');

  const grantSubmitted = await call('POST', `/api/v1/market/agent-grants/${grantId}/submit`, { tenantId: TENANT }, REVIEWER, {
    'idempotency-key': `p1-3c-grant-submit-${Date.now()}`,
  });
  const grantApprovalId = grantSubmitted.data?.approvalId ?? null;
  const grantPayloadHash = grantSubmitted.data?.payloadHash ?? null;
  out('4.grant.submit', { httpStatus: grantSubmitted.status, approvalId: grantApprovalId, payloadHash: grantPayloadHash, code: codeOf(grantSubmitted), message: messageOf(grantSubmitted) });
  if (!grantApprovalId) throw new Error('grant submit did not create an approval');

  const grantNonce = await call('POST', `/api/v1/approvals/${grantApprovalId}/decision-nonce`, {}, ADMIN);
  const grantDecided = await call('POST', `/api/v1/approvals/${grantApprovalId}/decide`, {
    decision: 'APPROVE', expectedPayloadHash: grantPayloadHash, nonce: grantNonce.data?.nonce, reason: PURPOSE,
  }, ADMIN);
  out('4.grant.decide', {
    httpStatus: grantDecided.status, status: grantDecided.data?.status,
    activationState: grantDecided.data?.activationState ?? grantDecided.data?.activation_state,
    decidedBy: grantDecided.data?.decidedBy ?? null, code: codeOf(grantDecided), message: messageOf(grantDecided),
  });

  const activated = await call('POST', `/api/v1/market/agent-grants/${grantId}/activate`, { tenantId: TENANT }, ADMIN);
  const grantView = activated.data?.grant ?? activated.data;
  out('4.grant.activate', {
    httpStatus: activated.status, status: grantView?.status,
    releaseId: grantView?.source?.releaseId ?? null,
    allowedCapabilities: grantView?.allowedCapabilities ?? null,
    capabilityDigest: grantView?.capabilityDigest ?? null,
    code: codeOf(activated), message: messageOf(activated),
  });

  // 5) DB + dist 代码复算（权威事实）
  const approvalPayload = (await pool.query('SELECT payload FROM approvals WHERE id=$1', [grantApprovalId])).rows[0]?.payload ?? null;
  const grantRow = (await pool.query('SELECT allowed_capabilities, capability_digest FROM market_grant WHERE grant_id=$1', [grantId])).rows[0];
  const { capabilityDigestOf, grantSnapshotForSession } = await import('/app/dist/market/grant.js');
  out('5.grant.stored', {
    storedAllowedCapabilities: grantRow?.allowed_capabilities ?? null,
    storedCapabilityDigest: grantRow?.capability_digest ?? null,
    recomputedByDist: capabilityDigestOf(grantRow?.allowed_capabilities ?? {}),
    digestMatches: capabilityDigestOf(grantRow?.allowed_capabilities ?? {}) === grantRow?.capability_digest,
    approvalPayloadKnowledge: approvalPayload?.allowedCapabilities?.knowledge ?? null,
    approvalPayloadDigest: approvalPayload?.capabilityDigest ?? null,
  });

  const snapshot = await grantSnapshotForSession(pool, { tenantId: TENANT, grantId });
  out('5.snapshot', {
    allowedCapabilities: snapshot.allowedCapabilities,
    hasKnowledgeKey: Object.prototype.hasOwnProperty.call(snapshot.allowedCapabilities, 'knowledge'),
  });

  // 6) 真实 Session API（预期仍被 B1：节点未上报 knowledge.reference.v1 拦截）
  const session = await call('POST', '/api/v1/market/sessions', {
    tenantId: TENANT, orgPositionId: POSITION, grantId, purpose: PURPOSE, resourceId: RESOURCE_ID,
  }, ADMIN, { 'idempotency-key': `p1-3c-session-${Date.now()}` });
  out('6.session.create', {
    httpStatus: session.status, sessionId: session.data?.sessionId ?? null, status: session.data?.status ?? null,
    code: codeOf(session), message: messageOf(session), details: session.data?.error?.details ?? null,
  });

  // 7) 只读诊断：真实快照 + 真实 ReleaseManifest + SIMULATED 节点能力，隔离 B1 与 B2
  const { getActiveReleaseManifest } = await import('/app/dist/asset-production.js');
  const { getDshResourceSnapshot } = await import('/app/dist/flt-dsh-resource.js');
  const { loadDeliverySigningConfig, loadReleaseTrustedKeys } = await import('/app/dist/delivery/schema.js');
  const { buildSessionManifest } = await import('/app/dist/delivery/session-manifest.js');
  const releaseEnvelope = await getActiveReleaseManifest(pool, grantView?.source?.releaseId ?? SOURCE.releaseId);
  const releaseManifest = releaseEnvelope?.manifest ?? null;
  const resource = await getDshResourceSnapshot(pool, { tenantId: TENANT, resourceId: RESOURCE_ID });
  const simulatedNodeCapabilities = ['knowledge.reference.v1'];
  const build = (grantSnapshot) => {
    try {
      const built = buildSessionManifest({
        principal: { userId: ADMIN, orgPositionIds: [POSITION] },
        grant: grantSnapshot,
        resource,
        releaseManifest,
        releaseTrustedKeys: loadReleaseTrustedKeys(),
        policyVersion: releaseManifest?.policyRef?.policyVersion ?? undefined,
        nodeCapabilities: simulatedNodeCapabilities,
        now: new Date(),
        signing: loadDeliverySigningConfig('session-manifest'),
        leaseSigning: loadDeliverySigningConfig('session-lease'),
      });
      return {
        ok: true,
        knowledgeCapabilities: built.capabilities.knowledge ?? null,
        authorizationKnowledge: built.manifest?.authorization?.allowedCapabilities?.knowledge ?? null,
        entryTypes: (built.manifest?.entries ?? []).map((entry) => entry.type),
        limitations: built.limitations ?? [],
      };
    } catch (error) {
      return { ok: false, code: error?.code ?? null, status: error?.status ?? null, message: error?.message ?? String(error) };
    }
  };
  out('7.diagnostic.granted', {
    note: 'SIMULATED nodeCapabilities only for B1/B2 isolation; no session row written, no env switch, node capability untouched',
    releaseManifestId: releaseManifest?.releaseManifestId ?? null,
    releaseManifestContentDigest: releaseEnvelope?.contentDigest ?? null,
    nodeCapabilitiesSimulated: simulatedNodeCapabilities,
    ...build(snapshot),
  });
  out('7.diagnostic.control', {
    note: 'control: same release/grant without knowledge → required KNOWLEDGE must still fail closed',
    ...build({ ...snapshot, allowedCapabilities: { ...snapshot.allowedCapabilities, knowledge: [] } }),
  });

  // 8) 审计链（窗口内新增）
  const audit = (await pool.query(
    `SELECT action, resource, allowed FROM authz_log ORDER BY id DESC LIMIT 40`,
  )).rows;
  out('8.audit', {
    auditCountBefore: auditBefore,
    relevant: audit.filter((row) => String(row.resource).includes(grantId) || String(row.resource).includes(listingId)).reverse(),
  });

  out('SUMMARY', {
    listingId, grantId, grantApprovalId, grantPayloadHash,
    knowledgeStored: Boolean(grantRow?.allowed_capabilities?.knowledge?.length),
    sessionHttpStatus: session.status,
    sessionCode: codeOf(session),
    cleanup: `CLEANUP=1 LISTING_ID=${listingId} GRANT_ID=${grantId} node /tmp/p1-3c-grant-knowledge-session.mjs`,
  });
}

try {
  if (process.env.CLEANUP === '1') {
    await cleanup();
  } else {
    await main();
  }
} catch (error) {
  out('fatal', { message: error?.message ?? String(error), code: error?.code ?? null, status: error?.status ?? null });
  process.exitCode = 1;
} finally {
  await pool.end().catch(() => {});
}
