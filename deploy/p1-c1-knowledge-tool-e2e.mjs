// P1-C1 knowledge+tool E2E — in-window execution (TEST FIXTURE, tenant-a acceptance only).
//
// Preconditions (created by prepare/assign phases):
//   - RolePackage role.qms-e2e@2.0.0 pins knowledge.mfg-quality@1.0.0 + tool.qms.search_quality_records@1.0.1
//   - BuildArtifact ba.1796015493177, passed artifact evaluation, Release rel.1796015493206 ACTIVE
//   - ReleaseManifest rmf.1796015493296.85ada0c5 (ROLE/TOOL/KNOWLEDGE/POLICY/RUNTIME) digestBound+signatureValid
//   - runtime assignment asg.1795750681335 repointed and ready on the new Artifact
//   - MARKET_LISTING_ENABLED / MARKET_GRANT_ENABLED are ON for this controlled window
//
// Flow: tool PDP policy probe -> Listing -> review/publish -> Grant -> activate -> Session READY ->
//       real RIT/runtime-resolve knowledge retrieval -> TaskRun on node -> tool_invocations/audit checks.
//
// Run INSIDE deploy-governance-1. MODE=cleanup needs the state file written by MODE=run.
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';

const require = createRequire('/app/package.json');
const { Pool } = require('pg');

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const TENANT = 'tenant-a';
const ADMIN = '00002018';
const REVIEWER = '00001509';
const POSITION = 'pos.e37.quality';
const RESOURCE_ID = 'dshres.tenant-a.node.win.1.dsh.win.1';
const ASG = 'asg.1795750681335';
const ROLE = 'role.qms-e2e';
const ROLE_PACKAGE = 'role.qms-e2e@2.0.0';
const RELEASE = process.env.RELEASE_ID || 'rel.1796015493206';
const ARTIFACT = process.env.ARTIFACT_ID || 'ba.1796015493177';
const EVAL_RUN = process.env.EVAL_RUN_ID || 'evr.1796015493193';
const MANIFEST_ID = process.env.MANIFEST_ID || 'rmf.1796015493296.85ada0c5';
const TOOL_ID = 'tool.qms.search_quality_records';
const TOOL = 'tool.qms.search_quality_records@1.0.1';
const TOOL_DIGEST = 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4';
const KNOWLEDGE = 'knowledge.mfg-quality@1.0.0';
const KNOWLEDGE_ID = 'knowledge.mfg-quality';
const KNOWLEDGE_DIGEST = 'sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61';
const STATE_FILE = '/tmp/p1-c1-knowledge-tool-state.json';
const PURPOSE = 'TEST_FIXTURE P1-C1 acceptance: knowledge+tool same-task E2E (tenant-a; not production admission)';
const TITLE = 'TEST_FIXTURE_P1_C1_KNOWLEDGE_TOOL_E2E';
const TOOL_POLICY_RESOURCE = `qms-tool:qms.search_quality_records`;

if (!SECRET) { console.error(JSON.stringify({ step: 'fatal', code: 'JWT_SECRET_MISSING' })); process.exit(2); }

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const out = (step, payload = {}) => console.log(JSON.stringify({ step, ts: new Date().toISOString(), ...payload }));
const codeOf = (r) => r.data?.error?.code ?? r.data?.code ?? null;
const msgOf = (r) => r.data?.error?.message ?? r.data?.message ?? null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

// ---------- tool PDP policy (test fixture; removed by cleanup) ----------
async function ensureToolPolicy() {
  const existing = (await pool.query(
    `SELECT id, subject, resource, action, data_scope, effect FROM policy
      WHERE subject='node.win.1' AND resource=$1 AND action='qms.tool.invoke' AND effect='allow' ORDER BY id`,
    [TOOL_POLICY_RESOURCE],
  )).rows;
  const created = existing.map((row) => row.id);
  if (!existing.length) {
    const res = await call('POST', '/policy', {
      subject: 'node.win.1', resource: TOOL_POLICY_RESOURCE, action: 'qms.tool.invoke', dataScope: TENANT, effect: 'allow',
    });
    out('1.policy.create', {
      httpStatus: res.status, policyId: res.data?.id, subject: res.data?.subject, resource: res.data?.resource,
      action: res.data?.action, dataScope: res.data?.data_scope, effect: res.data?.effect, code: codeOf(res), message: msgOf(res),
    });
    if (res.status >= 300) throw new Error('tool policy creation failed: ' + (codeOf(res) ?? res.status));
    created.push(res.data.id);
  } else {
    out('1.policy.existing', { rows: existing });
  }

  const { evaluateToolDecision } = await import('/app/dist/tools/tool-invocation.js');
  const actor = {
    kind: 'node', subjectId: 'node.win.1', tenantId: TENANT, roles: [],
    runtimeBinding: { nodeId: 'node.win.1', resourceId: RESOURCE_ID, sessionId: null, manifestDigest: null, revocationEpoch: 1 },
    runtimeIdentity: 'runtime:node:node.win.1',
  };
  let decision = await evaluateToolDecision(pool, {
    actor, action: 'qms.tool.invoke', resource: TOOL_POLICY_RESOURCE, requestHash: 'sha256:' + '0'.repeat(64),
  });
  if (decision.effect !== 'PERMIT' && decision.reasonCode === 'NO_MATCHING_POLICY') {
    const res = await call('POST', '/policy', {
      subject: 'node.win.1', resource: TOOL_POLICY_RESOURCE, action: 'qms.tool.invoke', dataScope: 'qms.quality.read', effect: 'allow',
    });
    out('1.policy.create.datascope', { httpStatus: res.status, policyId: res.data?.id, dataScope: res.data?.data_scope, code: codeOf(res) });
    if (res.status < 300) created.push(res.data.id);
    decision = await evaluateToolDecision(pool, {
      actor, action: 'qms.tool.invoke', resource: TOOL_POLICY_RESOURCE, requestHash: 'sha256:' + '0'.repeat(64),
    });
  }
  out('1.policy.probe', { effect: decision.effect, reasonCode: decision.reasonCode, decisionId: decision.decisionId, policyVersion: decision.policyVersion });
  if (decision.effect !== 'PERMIT') throw new Error(`tool PDP probe is not PERMIT: ${decision.effect}/${decision.reasonCode}`);
  return created;
}

// ---------- Listing ----------
async function createListing() {
  const created = await call('POST', '/api/v1/market/listings', {
    title: TITLE,
    edition: '1.0',
    summary: 'TEST_FIXTURE tenant-a: knowledge+tool combined RolePackage/Release acceptance (not production admission)',
    domain: 'quality',
    source: {
      rolePackageId: ROLE_PACKAGE,
      packageDigest: 'sha256:7a8e8a79739c3485e9d0dafba34993a8bc0cfeded6561a30675d6bfe79f61abc',
      releaseId: RELEASE,
      releaseContentDigest: 'sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c',
      evaluationRunId: EVAL_RUN,
      evaluationDigest: 'sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c',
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
  out('2.listing.create', {
    httpStatus: created.status, listingId, revisionNo, revisionDigest,
    capabilityManifest: created.data?.currentRevision?.capabilityManifest ?? null,
    code: codeOf(created), message: msgOf(created),
  });
  if (!listingId || !revisionNo || !revisionDigest) throw new Error('listing create did not return revision facts');
  return { listingId, revisionNo, revisionDigest };
}

async function submitAndPublishListing(listingId, revisionNo, revisionDigest) {
  const submitted = await call('POST', `/api/v1/market/listings/${listingId}/revisions/${revisionNo}/submit`, {
    expectedRevisionDigest: revisionDigest,
  }, ADMIN);
  const approvalId = submitted.data?.currentRevision?.approvalId ?? submitted.data?.approvalId ?? null;
  out('2.listing.submit', { httpStatus: submitted.status, approvalId, code: codeOf(submitted), message: msgOf(submitted) });
  if (!approvalId) throw new Error('listing submit did not create an approval');
  const payloadHash = (await pool.query('SELECT payload_hash FROM approvals WHERE id=$1', [approvalId])).rows[0]?.payload_hash ?? null;
  const nonce = await call('POST', `/api/v1/approvals/${approvalId}/decision-nonce`, {}, REVIEWER);
  const decided = await call('POST', `/api/v1/approvals/${approvalId}/decide`, {
    decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonce.data?.nonce, reason: PURPOSE,
  }, REVIEWER);
  out('2.listing.decide', {
    httpStatus: decided.status, approvalId, payloadHash, status: decided.data?.status,
    activationState: decided.data?.activationState ?? decided.data?.activation_state,
    decidedBy: decided.data?.decidedBy ?? null, code: codeOf(decided), message: msgOf(decided),
  });
  if (decided.status >= 300) throw new Error('listing approval failed: ' + (codeOf(decided) ?? decided.status));
  const published = await call('POST', `/api/v1/market/listings/${listingId}/publish`, {}, ADMIN);
  out('2.listing.publish', { httpStatus: published.status, status: published.data?.status, code: codeOf(published), message: msgOf(published) });
  if (published.status >= 300) throw new Error('listing publish failed: ' + (codeOf(published) ?? published.status));
  const view = await call('GET', `/api/v1/market/listings/${listingId}`, undefined, ADMIN);
  out('2.listing.read', {
    httpStatus: view.status, status: view.data?.status,
    revisionNo: view.data?.currentRevisionNo, revisionDigest: view.data?.currentRevisionDigest,
    capabilityManifest: view.data?.currentRevision?.capabilityManifest ?? null,
  });
  if (view.data?.status !== 'PUBLISHED') throw new Error('listing is not PUBLISHED after publish call');
  return { approvalId, revisionNo: view.data?.currentRevisionNo, revisionDigest: view.data?.currentRevisionDigest };
}

// ---------- Grant ----------
async function createGrant(listingId, revisionNo, revisionDigest) {
  const required = [TOOL, KNOWLEDGE, 'qms.quality.read'];
  const res = await call('POST', '/api/v1/market/agent-grants', {
    tenantId: TENANT,
    listingId,
    revisionNo,
    revisionDigest,
    subject: { type: 'ORG_POSITION', orgPositionIds: [POSITION] },
    allowedCapabilities: {
      skills: [], tools: [TOOL], contexts: [], dataScopes: ['qms.quality.read'], knowledge: [KNOWLEDGE],
    },
    purpose: PURPOSE,
    expiresAt: null,
    requestedCapabilities: required,
  }, REVIEWER, { 'idempotency-key': `p1-c1-grant-${Date.now()}` });
  const grantId = res.data?.grantId ?? null;
  out('3.grant.create', {
    httpStatus: res.status, grantId, status: res.data?.status,
    allowedCapabilitiesReturned: res.data?.allowedCapabilities ?? null,
    capabilityDigest: res.data?.capabilityDigest ?? null,
    code: codeOf(res), message: msgOf(res),
  });
  if (!grantId) throw new Error('grant creation failed: ' + (codeOf(res) ?? res.status));
  const submitted = await call('POST', `/api/v1/market/agent-grants/${grantId}/submit`, { tenantId: TENANT }, REVIEWER, {
    'idempotency-key': `p1-c1-grant-submit-${Date.now()}`,
  });
  const approvalId = submitted.data?.approvalId ?? null;
  const payloadHash = submitted.data?.payloadHash ?? null;
  out('3.grant.submit', { httpStatus: submitted.status, approvalId, payloadHash, status: submitted.data?.status, code: codeOf(submitted), message: msgOf(submitted) });
  if (!approvalId) throw new Error('grant submit did not create an approval');
  const nonce = await call('POST', `/api/v1/approvals/${approvalId}/decision-nonce`, {}, ADMIN);
  const decided = await call('POST', `/api/v1/approvals/${approvalId}/decide`, {
    decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonce.data?.nonce, reason: PURPOSE,
  }, ADMIN);
  out('3.grant.decide', {
    httpStatus: decided.status, approvalId, status: decided.data?.status,
    activationState: decided.data?.activationState ?? decided.data?.activation_state,
    decidedBy: decided.data?.decidedBy ?? null, code: codeOf(decided), message: msgOf(decided),
  });
  if (decided.status >= 300) throw new Error('grant approval failed: ' + (codeOf(decided) ?? decided.status));
  const activated = await call('POST', `/api/v1/market/agent-grants/${grantId}/activate`, { tenantId: TENANT }, ADMIN);
  const view = activated.data?.grant ?? activated.data;
  const stored = (await pool.query('SELECT allowed_capabilities, capability_digest FROM market_grant WHERE grant_id=$1', [grantId])).rows[0];
  out('3.grant.activate', {
    httpStatus: activated.status, grantId, status: view?.status,
    releaseId: view?.source?.releaseId ?? null,
    allowedCapabilities: view?.allowedCapabilities ?? stored?.allowed_capabilities ?? null,
    capabilityDigest: view?.capabilityDigest ?? stored?.capability_digest ?? null,
    stored: stored ? { allowedCapabilities: stored.allowed_capabilities, capabilityDigest: stored.capability_digest } : null,
    code: codeOf(activated), message: msgOf(activated),
  });
  if (activated.status >= 300) throw new Error('grant activation failed: ' + (codeOf(activated) ?? activated.status));
  return { grantId, approvalId };
}

// ---------- Session ----------
async function createSessionAndWait(grantId) {
  const res = await call('POST', '/api/v1/market/sessions', {
    tenantId: TENANT, orgPositionId: POSITION, grantId, purpose: PURPOSE, resourceId: RESOURCE_ID,
  }, ADMIN, { 'idempotency-key': `p1-c1-session-${Date.now()}` });
  const sessionId = res.data?.sessionId ?? null;
  out('4.session.create', {
    httpStatus: res.status, sessionId, status: res.data?.status, leaseId: res.data?.leaseId ?? res.data?.lease?.leaseId ?? null,
    code: codeOf(res), message: msgOf(res), details: res.data?.error?.details ?? null,
  });
  if (!sessionId) throw new Error('session creation failed: ' + (codeOf(res) ?? res.status));
  const started = Date.now();
  let row;
  while (Date.now() - started < 120000) {
    row = (await pool.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
    if (row && ['READY', 'TERMINATED', 'FAILED'].includes(row.status)) break;
    await sleep(2000);
  }
  out('4.session.status', {
    sessionId, status: row?.status, leaseId: row?.lease_id, sessionManifestId: row?.session_manifest_id,
    manifestDigest: row?.manifest_digest, releaseManifestId: row?.release_manifest_id, elapsedMs: Date.now() - started,
    evidenceSummary: row?.evidence_summary ?? null,
  });
  if (row?.status !== 'READY') throw new Error(`session did not reach READY: ${row?.status ?? 'missing'}`);
  return { sessionId, leaseId: row.lease_id, sessionManifestId: row.session_manifest_id, manifestDigest: row.manifest_digest };
}

async function verifySessionManifest(sessionId) {
  const res = await call('GET', `/api/v1/market/sessions/${sessionId}/manifest`, undefined, ADMIN);
  const manifest = res.data?.manifest ?? {};
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  const knowledge = entries.find((e) => e.type === 'KNOWLEDGE' && e.assetVersionId === KNOWLEDGE) ?? null;
  const tool = entries.find((e) => e.type === 'TOOL' && e.ref === TOOL_ID && String(e.version) === '1.0.1') ?? null;
  const auth = manifest.authorization?.allowedCapabilities ?? {};
  out('4.session.manifest', {
    httpStatus: res.status, manifestDigest: res.data?.manifestDigest ?? manifest.contentDigest ?? null,
    entryTypes: entries.map((e) => e.type),
    knowledgeEntry: knowledge, toolEntry: tool,
    allowedCapabilities: auth,
    knowledgeGranted: Array.isArray(auth.knowledge) && auth.knowledge.includes(KNOWLEDGE),
    toolGranted: Array.isArray(auth.tools) && auth.tools.includes(TOOL),
    dataScopes: auth.dataScopes ?? null,
    limitations: manifest.limitations ?? null,
  });
  if (!knowledge) throw new Error('SessionManifest missing KNOWLEDGE entry');
  if (!tool) throw new Error('SessionManifest missing TOOL entry');
  if (!Array.isArray(auth.tools) || !auth.tools.includes(TOOL)) throw new Error('SessionManifest tools capability missing');
  if (!Array.isArray(auth.knowledge) || !auth.knowledge.includes(KNOWLEDGE)) throw new Error('SessionManifest knowledge capability missing');
  if (!Array.isArray(auth.dataScopes) || !auth.dataScopes.includes('qms.quality.read')) throw new Error('SessionManifest dataScope missing');
  return { knowledge, tool, manifest, manifestDigest: res.data?.manifestDigest ?? manifest.contentDigest };
}

// ---------- real RIT + knowledge retrieval ----------
async function resolveKnowledge(sessionId, knowledgeEntry) {
  const { issueRuntimeIdentity } = await import('/app/dist/runtime-identity/authority.js');
  const { resolveRuntimeReference } = await import('/app/dist/delivery/runtime-resolve.js');
  const issued = await issueRuntimeIdentity(pool, {
    kind: 'node', nodeId: 'node.win.1', tenantId: TENANT, resourceId: RESOURCE_ID,
    requestedScope: ['knowledge.retrieve'], audience: 'eaagp-runtime-resolve', ttlSeconds: 300,
  });
  out('5.rit.issue', {
    sub: issued.claims.sub, aud: issued.claims.aud, tenantId: issued.claims.tenantId, resourceId: issued.claims.resourceId,
    scope: issued.scope, revocationEpoch: issued.claims.revocationEpoch, expiresAt: issued.expiresAt, kid: issued.kid,
  });
  const body = {
    schemaVersion: 'eaagp.runtime-resolve/v1',
    kind: 'KNOWLEDGE_SEARCH',
    sessionId,
    entryRef: knowledgeEntry.ref,
    assetVersionId: knowledgeEntry.assetVersionId,
    indexBuildId: knowledgeEntry.indexBuildId,
    request: { query: '不合格品 宽度不良 划伤 位置度 返工 处置 质量流程', topK: 3 },
  };
  const result = await resolveRuntimeReference({
    pool,
    req: { id: `p1-c1-resolve-${Date.now()}`, headers: { authorization: `Bearer ${issued.token}` }, body },
    env: process.env,
  });
  out('5.knowledge.resolve', {
    ok: true, providerRef: result.provider?.providerRef ?? result.binding?.providerRef ?? null,
    assetDigest: result.binding?.assetDigest ?? null, dataComplete: result.dataComplete, limitations: result.limitations,
    itemCount: result.items.length,
    items: result.items.map((item) => ({
      chunkId: item.chunkId, title: item.title, sourceRef: item.sourceRef, sourceVersion: item.sourceVersion,
      contentDigest: item.contentDigest, assetVersionId: item.assetVersionId,
      text: String(item.text ?? '').slice(0, 500),
    })),
  });
  const audits = (await pool.query(
    `SELECT event_id, action, outcome, reason_code, session_id, item_count, data_complete
       FROM runtime_audit_event WHERE session_id=$1 AND action='knowledge.retrieve' ORDER BY occurred_at DESC LIMIT 3`,
    [sessionId],
  )).rows;
  out('5.knowledge.audit', { rows: audits });
  if (!result.items.length) throw new Error('knowledge resolve returned no items');
  return result;
}

// ---------- TaskRun ----------
function taskPrompt(knowledgeItems) {
  const context = knowledgeItems.map((item, index) => [
    `[知识片段 ${index + 1}]`,
    `sourceRef=${item.sourceRef}`,
    `sourceVersion=${item.sourceVersion ?? 'null'}`,
    `assetVersionId=${item.assetVersionId}`,
    `contentDigest=${item.contentDigest}`,
    `text=${String(item.text ?? '').replace(/\s+/g, ' ').slice(0, 700)}`,
  ].join('\n')).join('\n\n');
  return [
    `本次会话已授权 KNOWLEDGE 上下文 ${KNOWLEDGE}（版本 1.0.0，asset digest ${KNOWLEDGE_DIGEST}）。`,
    '以下是治理面 runtime resolve（RIT + PDP）为该会话检索到的知识片段，是本次任务唯一可引用的知识来源：',
    '',
    context,
    '',
    '任务：',
    '1) 调用 QMS 工具 qms.search_quality_records，参数 productNo=3000042352、batch=26092204、limit=3；',
    '2) 报告返回记录数，以及每条记录的 recordId/defectType/description；',
    '3) 结合上面的知识上下文，说明这些不合格记录与质量流程/处置要求的关系；',
    '4) 在回答末尾单独列出你实际使用的知识来源：sourceRef、sourceVersion、assetVersionId、contentDigest；',
    '5) 若工具被拒绝，原样报告 code/reasonCode，不编造任何记录。',
  ].join('\n');
}

async function runTask(sessionId, leaseId, knowledgeItems) {
  const res = await call('POST', '/api/v1/task-runs', {
    assignmentId: ASG,
    marketSessionId: sessionId,
    leaseId,
    input: { prompt: taskPrompt(knowledgeItems) },
    outputTarget: { kind: 'none' },
  }, ADMIN);
  const runId = res.data?.id ?? null;
  out('6.taskrun.create', {
    httpStatus: res.status, taskRunId: runId, status: res.data?.status,
    packageReleaseId: res.data?.package_release_id, rolePackageId: res.data?.role_package_id,
    sessionId: res.data?.session_id, code: codeOf(res), message: msgOf(res),
  });
  if (!runId) throw new Error('task run creation failed: ' + (codeOf(res) ?? res.status));
  const dispatched = await call('POST', `/api/v1/task-runs/${runId}/dispatch`, {}, ADMIN);
  out('6.taskrun.dispatch', { httpStatus: dispatched.status, status: dispatched.data?.status, code: codeOf(dispatched), message: msgOf(dispatched) });
  if (dispatched.status >= 300) throw new Error('task dispatch failed: ' + (codeOf(dispatched) ?? dispatched.status));

  const started = Date.now();
  let row;
  let invocation;
  while (Date.now() - started < 240000) {
    row = (await pool.query('SELECT * FROM task_run WHERE id=$1', [runId])).rows[0];
    invocation = (await pool.query(
      `SELECT * FROM tool_invocations WHERE task_run_id=$1 ORDER BY occurred_at DESC LIMIT 1`, [runId],
    )).rows[0];
    if (row && ['AWAITING_REVIEW', 'COMPLETED', 'TERMINATED', 'FAILED'].includes(row.status) && invocation) break;
    if (row && ['TERMINATED', 'FAILED'].includes(row.status)) break;
    await sleep(3000);
  }
  out('6.taskrun.status', {
    taskRunId: runId, status: row?.status, outputStatus: row?.output_status, termination: row?.termination,
    runtimeInstanceId: row?.runtime_instance_id, packageReleaseId: row?.package_release_id,
    rolePackageId: row?.role_package_id, sessionId: row?.session_id, elapsedMs: Date.now() - started,
  });
  return { runId, row, invocation };
}

async function verifyEvidence(runId, sessionId, knowledgeResult) {
  const inv = (await pool.query(
    `SELECT id, task_run_id, tool_version_id, status, result_status, result_json, session_id,
            session_manifest_id, tool_asset_id, tool_content_digest, authz_decision_id, occurred_at
       FROM tool_invocations WHERE task_run_id=$1 ORDER BY occurred_at DESC LIMIT 5`, [runId],
  )).rows;
  const decisions = (await pool.query(
    `SELECT id, subject, resource, action, decision, reason, decided_at FROM authorization_decisions
      WHERE action='qms.tool.invoke' AND resource=$1 ORDER BY decided_at DESC LIMIT 5`, [TOOL_POLICY_RESOURCE],
  )).rows;
  const audits = (await pool.query(
    `SELECT event_id, action, outcome, reason_code, decision_id, task_id, session_id, asset_version_id,
            provider_ref, item_count, data_complete, occurred_at
       FROM runtime_audit_event WHERE session_id=$1 ORDER BY occurred_at DESC LIMIT 20`, [sessionId],
  )).rows;
  const success = inv.find((row) => row.status === 'SUCCEEDED' && row.result_status === 'SUCCEEDED') ?? null;
  out('7.tool.evidence', {
    invocations: inv.map((row) => ({
      id: row.id, status: row.status, resultStatus: row.result_status, toolVersionId: row.tool_version_id,
      toolAssetId: row.tool_asset_id, toolContentDigest: row.tool_content_digest,
      sessionId: row.session_id, sessionManifestId: row.session_manifest_id,
      authzDecisionId: row.authz_decision_id, occurredAt: row.occurred_at,
      total: row.result_json?.total ?? null,
      itemCount: Array.isArray(row.result_json?.items) ? row.result_json.items.length : null,
      recordIds: Array.isArray(row.result_json?.items) ? row.result_json.items.map((i) => i.recordId) : null,
      code: row.result_json?.code ?? null, reasonCode: row.result_json?.reasonCode ?? null,
    })),
    decisions: decisions.map((row) => ({
      id: row.id, subject: row.subject, resource: row.resource, action: row.action,
      decision: row.decision, reason: row.reason, decidedAt: row.decided_at,
    })),
    audits: audits.map((row) => ({
      eventId: row.event_id, action: row.action, outcome: row.outcome, reasonCode: row.reason_code,
      decisionId: row.decision_id, assetVersionId: row.asset_version_id, providerRef: row.provider_ref,
      itemCount: row.item_count, dataComplete: row.data_complete, occurredAt: row.occurred_at,
    })),
  });
  if (!success) throw new Error('no SUCCEEDED tool_invocation for task');
  const toolDecision = decisions.find((row) => row.decision === 'PERMIT') ?? null;
  const toolAudit = audits.find((row) => row.action === 'qms.tool.invoke') ?? null;
  if (!toolDecision) throw new Error('no PERMIT authorization_decision for qms.tool.invoke');
  if (!toolAudit || toolAudit.outcome !== 'PERMIT') throw new Error('no PERMIT runtime_audit_event for qms.tool.invoke');

  // final assistant text from node-returned event log
  const task = (await pool.query('SELECT result FROM task_run WHERE id=$1', [runId])).rows[0];
  const events = Array.isArray(task?.result?.events) ? task.result.events : [];
  const assistantTexts = [];
  for (const envelope of events) {
    const event = envelope?.event ?? envelope;
    if (event?.type !== 'assistant/message') continue;
    const content = event?.data?.message?.content;
    if (!Array.isArray(content)) continue;
    const text = content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('');
    if (text.trim()) assistantTexts.push(text);
  }
  const finalText = assistantTexts.at(-1) ?? '';
  out('7.task.answer', {
    assistantMessageCount: assistantTexts.length,
    finalText,
    mentionsRecordIds: ['29274', '29273', '29272'].filter((id) => finalText.includes(id)),
    mentionsSourceRef: finalText.includes(String(knowledgeResult.items[0]?.sourceRef ?? '\u0000')),
    mentionsSourceVersion: knowledgeResult.items.some((i) => i.sourceVersion && finalText.includes(String(i.sourceVersion))),
    mentionsKnowledgeVersion: finalText.includes(KNOWLEDGE),
    mentionsKnowledgeDigest: finalText.includes(KNOWLEDGE_DIGEST),
    mentionsAssetVersionId: finalText.includes(KNOWLEDGE),
    knowledgeItemCount: knowledgeResult.items.length,
  });
  return { success, toolDecision, toolAudit, finalText };
}

function stateFrom(ids) { try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return null; } }

// ---------- cleanup ----------
async function cleanup() {
  const state = stateFrom({}) ?? {};
  const listingId = process.env.LISTING_ID || state.listingId;
  const extraListings = String(process.env.EXTRA_LISTING_IDS || '').split(',').map((v) => v.trim()).filter(Boolean);
  const listingIds = [...new Set([listingId, ...extraListings].filter(Boolean))];
  const grantId = process.env.GRANT_ID || state.grantId;
  const sessionId = process.env.SESSION_ID || state.sessionId;
  const policies = Array.isArray(state.policies) ? state.policies : [];
  for (const id of listingIds) {
    const res = await call('POST', `/api/v1/market/listings/${id}/unlist`, { reason: 'TEST_FIXTURE_P1_C1_CLEANUP' });
    out('8.cleanup.listing', { listingId: id, httpStatus: res.status, status: res.data?.status, unlistReason: res.data?.unlistReason ?? res.data?.unlist_reason ?? null, code: codeOf(res), message: msgOf(res) });
  }
  if (grantId) {
    const res = await call('POST', `/api/v1/market/agent-grants/${grantId}/revoke`, { reason: 'TEST_FIXTURE_P1_C1_CLEANUP' });
    out('8.cleanup.grant', { grantId, httpStatus: res.status, status: res.data?.status, revocationEpoch: res.data?.revocationEpoch ?? res.data?.revocation_epoch ?? null, code: codeOf(res), message: msgOf(res) });
  }
  if (sessionId) {
    let row;
    for (let i = 0; i < 20; i += 1) {
      row = (await pool.query('SELECT status, revocation_epoch FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
      if (row?.status === 'TERMINATED') break;
      await sleep(1000);
    }
    out('8.cleanup.session', { sessionId, status: row?.status ?? null, revocationEpoch: row?.revocation_epoch ?? null });
  }
  if (policies.length) {
    const deleted = await pool.query('DELETE FROM policy WHERE id = ANY($1::int[]) RETURNING id, subject, resource, action, data_scope', [policies]);
    out('8.cleanup.policies', { requested: policies, deleted: deleted.rows });
  }
  const { evaluateToolDecision } = await import('/app/dist/tools/tool-invocation.js');
  const decision = await evaluateToolDecision(pool, {
    actor: {
      kind: 'node', subjectId: 'node.win.1', tenantId: TENANT, roles: [],
      runtimeBinding: { nodeId: 'node.win.1', resourceId: RESOURCE_ID, sessionId: null, manifestDigest: null, revocationEpoch: 1 },
      runtimeIdentity: 'runtime:node:node.win.1',
    },
    action: 'qms.tool.invoke', resource: TOOL_POLICY_RESOURCE, requestHash: 'sha256:' + '1'.repeat(64),
  });
  out('8.cleanup.default_deny', { effect: decision.effect, reasonCode: decision.reasonCode });
  out('8.cleanup.SUMMARY', {
    listingId, grantId, sessionId, policiesDeleted: deletedCount(policies),
  });
}
function deletedCount(ids) { return Array.isArray(ids) ? ids.length : 0; }

async function resume() {
  const listingId = process.env.LISTING_ID;
  const grantId = process.env.GRANT_ID;
  const sessionId = process.env.SESSION_ID;
  if (!listingId || !grantId || !sessionId) throw new Error('resume requires LISTING_ID/GRANT_ID/SESSION_ID');
  const sessionRow = (await pool.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
  out('R.session', {
    sessionId, status: sessionRow?.status, leaseId: sessionRow?.lease_id,
    sessionManifestId: sessionRow?.session_manifest_id, releaseManifestId: sessionRow?.release_manifest_id,
  });
  if (sessionRow?.status !== 'READY') throw new Error(`session is not READY: ${sessionRow?.status ?? 'missing'}`);
  await ensureToolPolicy();
  const manifest = await verifySessionManifest(sessionId);
  const knowledge = await resolveKnowledge(sessionId, manifest.knowledge);
  const task = await runTask(sessionId, sessionRow.lease_id, knowledge.items);
  const evidence = await verifyEvidence(task.runId, sessionId, knowledge);
  const policies = (await pool.query(
    `SELECT id FROM policy WHERE subject='node.win.1' AND resource=$1 AND action='qms.tool.invoke' AND effect='allow' ORDER BY id`,
    [TOOL_POLICY_RESOURCE],
  )).rows.map((row) => row.id);
  const state = { listingId, grantId, sessionId, taskRunId: task.runId, policies };
  writeFileSync(STATE_FILE, JSON.stringify(state));
  out('STATE', state);
  out('SUMMARY', {
    ok: true,
    listingId, grantId, sessionId,
    sessionManifestId: sessionRow.session_manifest_id,
    sessionStatus: 'READY',
    taskRunId: task.runId,
    taskStatus: task.row?.status,
    toolInvocationId: evidence.success.id,
    toolInvocationStatus: evidence.success.status,
    toolContentDigest: evidence.success.tool_content_digest,
    toolDecision: evidence.toolDecision.decision,
    toolAudit: evidence.toolAudit.outcome,
    knowledgeItemCount: knowledge.items.length,
    knowledgeProviderRef: knowledge.provider?.providerRef ?? null,
    knowledgeDigest: KNOWLEDGE_DIGEST,
    finalAnswerMentions: {
      recordIds: evidence.finalText.includes('29274') && evidence.finalText.includes('29273') && evidence.finalText.includes('29272'),
      sourceRef: evidence.finalText.includes(String(knowledge.items[0]?.sourceRef ?? '\u0000')),
      sourceVersion: knowledge.items.some((i) => i.sourceVersion && evidence.finalText.includes(String(i.sourceVersion))),
      knowledgeDigest: evidence.finalText.includes(KNOWLEDGE_DIGEST),
    },
  });
}

async function main() {
  if (process.env.MODE === 'cleanup') { await cleanup(); await pool.end(); return; }
  if (process.env.MODE === 'resume') { await resume(); await pool.end(); return; }
  out('preflight', {
    govBase: GOV, tenant: TENANT, role: ROLE, rolePackage: ROLE_PACKAGE, release: RELEASE, artifact: ARTIFACT,
    manifestId: MANIFEST_ID, tool: TOOL, knowledge: KNOWLEDGE,
  });
  let release = await call('GET', `/api/v1/releases/${RELEASE}`);
  let releaseEndpoint = `/api/v1/releases/${RELEASE}`;
  if (release.status === 404) {
    release = await call('GET', `/api/v1/package-releases/${RELEASE}`);
    releaseEndpoint = `/api/v1/package-releases/${RELEASE}`;
  }
  out('0.release.read', { endpoint: releaseEndpoint, httpStatus: release.status, status: release.data?.status, contentDigest: release.data?.content_digest, artifactId: release.data?.artifact_id });
  if (release.data?.status !== 'ACTIVE') throw new Error('release is not ACTIVE');
  const verify = await call('POST', `/api/v1/release-manifests/${MANIFEST_ID}/verify`, {});
  out('0.manifest.verify', { httpStatus: verify.status, digestBound: verify.data?.digestBound, signatureValid: verify.data?.signatureValid });
  if (verify.data?.digestBound !== true || verify.data?.signatureValid !== true) throw new Error('manifest verify failed');

  const policies = await ensureToolPolicy();
  const listing = await createListing();
  const published = await submitAndPublishListing(listing.listingId, listing.revisionNo, listing.revisionDigest);
  const grant = await createGrant(listing.listingId, published.revisionNo, published.revisionDigest);
  const session = await createSessionAndWait(grant.grantId);
  const manifest = await verifySessionManifest(session.sessionId);
  const knowledge = await resolveKnowledge(session.sessionId, manifest.knowledge);
  const task = await runTask(session.sessionId, session.leaseId, knowledge.items);
  const evidence = await verifyEvidence(task.runId, session.sessionId, knowledge);

  const state = {
    listingId: listing.listingId, grantId: grant.grantId, sessionId: session.sessionId,
    taskRunId: task.runId, policies,
  };
  writeFileSync(STATE_FILE, JSON.stringify(state));
  out('STATE', state);
  out('SUMMARY', {
    ok: true,
    listingId: listing.listingId,
    grantId: grant.grantId,
    sessionId: session.sessionId,
    sessionManifestId: session.sessionManifestId,
    sessionStatus: 'READY',
    taskRunId: task.runId,
    taskStatus: task.row?.status,
    toolInvocationId: evidence.success.id,
    toolInvocationStatus: evidence.success.status,
    toolContentDigest: evidence.success.tool_content_digest,
    toolDecision: evidence.toolDecision.decision,
    toolAudit: evidence.toolAudit.outcome,
    knowledgeItemCount: knowledge.items.length,
    knowledgeProviderRef: knowledge.provider?.providerRef ?? null,
    knowledgeDigest: KNOWLEDGE_DIGEST,
    finalAnswerMentions: {
      recordIds: evidence.finalText.includes('29274') && evidence.finalText.includes('29273') && evidence.finalText.includes('29272'),
      sourceRef: evidence.finalText.includes(String(knowledge.items[0]?.sourceRef ?? '\u0000')),
      sourceVersion: knowledge.items.some((i) => i.sourceVersion && evidence.finalText.includes(String(i.sourceVersion))),
      knowledgeDigest: evidence.finalText.includes(KNOWLEDGE_DIGEST),
    },
  });
  await pool.end();
}

main().catch(async (error) => {
  out('fatal', { message: error?.message ?? String(error), code: error?.code ?? null, status: error?.status ?? null });
  await pool.end().catch(() => {});
  process.exit(1);
});
