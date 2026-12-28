// Deterministic tenant-a fixtures for the B-3 prewindow.
// Seed writes session, grant, policy, lease, manifest, and task_run rows only.
// It does not insert authorization_decisions. Decisions come from a real governance call.
// Default mode prints the plan and does not connect. PGPASSWORD stays in the process env.
import { fileURLToPath } from 'node:url';
import { assertLabDbTarget } from './d1-injection.mjs';
import { buildExecutedProof } from './wave2-executable-gate.mjs';
import { WAVE2_LAB_DB, WAVE2_LAB_RUNTIME_ROLE } from './wave2-reuse-manifest.mjs';

export const ACTOR_TENANT = 'tenant-a';
export const LAB_NODE_ID = 'node.lab.182';
export const LAB_INSTANCE_ID = 'dsh.lab182.node.lab.182';
export const LAB_RESOURCE_ID = 'dshres.lab182.node.lab.182';
export const FIXTURE_DELEGATED_BY = 'wave2-b3-principal';
export const FIXTURE_RUNTIME_IDENTITY = `runtime:node:${LAB_NODE_ID}`;
export const QMS_TOOL_ASSET = Object.freeze({
  assetId: 'tool.qms.search_quality_records',
  version: '1.0.1',
  assetVersionId: 'tool.qms.search_quality_records@1.0.1',
  contentDigest: 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4',
  runtimeToolName: 'qms.search_quality_records',
});
export const LAB_SAMPLE_QMS_PRODUCT_NO = '3000042352';
export const LAB_SAMPLE_ERP_WORK_ORDER = 'AEMF-21120001';
const ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;
const DIGEST = Object.freeze({
  subject: `sha256:${'1'.repeat(64)}`,
  revision: `sha256:${'2'.repeat(64)}`,
  package: `sha256:${'3'.repeat(64)}`,
  release: `sha256:${'4'.repeat(64)}`,
  capability: `sha256:${'5'.repeat(64)}`,
  request: `sha256:${'6'.repeat(64)}`,
  approval: `sha256:${'7'.repeat(64)}`,
  scope: `sha256:${'8'.repeat(64)}`,
  policy: `sha256:${'9'.repeat(64)}`,
  authz: `sha256:${'a'.repeat(64)}`,
  content: `sha256:${'b'.repeat(64)}`,
  attest: `sha256:${'c'.repeat(64)}`,
  role: `sha256:${'d'.repeat(64)}`,
  assembly: `sha256:${'f'.repeat(64)}`,
});

function actor(sessionId, taskId, grantId) {
  return Object.freeze({
    runtimeIdentity: FIXTURE_RUNTIME_IDENTITY,
    tenantId: ACTOR_TENANT,
    sessionId,
    taskId,
    grantId,
    delegatedBy: FIXTURE_DELEGATED_BY,
  });
}

function spec(id, action) {
  const sessionId = `wave2-b3-${id}-session`;
  const taskId = `wave2-b3-${id}-task`;
  const grantId = `wave2-b3-${id}-grant`;
  return Object.freeze({
    id: `wave2-b3-${id}`,
    tenantId: ACTOR_TENANT,
    sessionId,
    taskId,
    grantId,
    policySubject: FIXTURE_RUNTIME_IDENTITY,
    policyResource: `${action}.wave2-b3-${id}`,
    policyAction: action,
    leaseId: `wave2-b3-${id}-lease`,
    manifestId: `wave2-b3-${id}-manifest`,
    assignmentId: `wave2-b3-${id}-assignment`,
    resourceId: LAB_RESOURCE_ID,
    delegatedBy: FIXTURE_DELEGATED_BY,
    callId: `wave2-b3-${id}-call`,
    expectedActor: actor(sessionId, taskId, grantId),
  });
}

export const QMS_FIXTURE = spec('qms', 'qms.tool.invoke');
export const WRITE_GATE_FIXTURE = Object.freeze({
  ...spec('write', 'erp.update_work_order_status'),
  id: 'erp-write-gate-isolated',
  insertPolicy: false,
});
export const D1_N8_FIXTURE = spec('d1-n8', 'mkt.session.read');
export const D1_N502_FIXTURE = spec('d1-n502', 'qms.tool.invoke');
export const D1_N502_CONTROL_FIXTURE = spec('d1-n502c', 'qms.tool.invoke');
export const D1_N6_FIXTURE = Object.freeze({
  ...spec('d1-n6', 'mkt.session.read'),
  oldPermitSource: 'real-governance-call',
  oldPermitId: null,
});
export const D1_N9_FIXTURE = spec('d1-n9', 'mkt.session.read');

export const D1_FIXTURE_IDS = Object.freeze([
  D1_N8_FIXTURE.sessionId,
  D1_N8_FIXTURE.taskId,
  D1_N8_FIXTURE.grantId,
  D1_N502_FIXTURE.sessionId,
  D1_N502_FIXTURE.taskId,
  D1_N502_FIXTURE.grantId,
  D1_N502_CONTROL_FIXTURE.sessionId,
  D1_N502_CONTROL_FIXTURE.taskId,
  D1_N502_CONTROL_FIXTURE.grantId,
  D1_N6_FIXTURE.sessionId,
  D1_N6_FIXTURE.taskId,
  D1_N6_FIXTURE.grantId,
  D1_N9_FIXTURE.sessionId,
  D1_N9_FIXTURE.taskId,
  D1_N9_FIXTURE.grantId,
]);

export const D1_UNRESOLVED = Object.freeze([
  'Owner 2026-12-28 07:48 CST (item 234 e3456 Option A) finalized the exact 3 Owner-accepted NOT RUN cases (N6-node-cached-old-allow-replay, DSH-full-task, N6-old-epoch-decision-409; passForbidden, tracked in item 221, D1 not complete). N8-502 stays real governance 502 (item 229 e3362) and N8-503 uses approved owner-safe reversible table rename.',
  'flt_dsh_resource stays the existing lab resource dshres.lab182.node.lab.182. Cleanup does not delete that shared row.',
  'Shared world rows wave2-b3-role, wave2-b3-role-package, wave2-b3-artifact, and wave2-b3-release stay in place. Fixture cleanup does not delete them.',
]);

const WORLD = Object.freeze({
  roleId: 'wave2-b3-role',
  rolePackageId: 'wave2-b3-role-package',
  artifactId: 'wave2-b3-artifact',
  releaseId: 'wave2-b3-release',
});

function assertId(value) {
  if (!ID_RE.test(String(value ?? ''))) throw Object.assign(new Error('fixture-id'), { code: 'fixture-id' });
  return String(value);
}

function q(value) {
  return `'${assertId(value).replace(/'/g, "''")}'`;
}

function jsonLiteral(value) {
  return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
}

export function sharedWorldStatements() {
  return [
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES (${q(WORLD.roleId)},'wave2-b3 role',${q(ACTOR_TENANT)},'active') ON CONFLICT (id) DO NOTHING`,
    `INSERT INTO role_package (id, role_id, version_label, assets, policies) VALUES (${q(WORLD.rolePackageId)},${q(WORLD.roleId)},'1.0.0','{}'::jsonb,'{}'::jsonb) ON CONFLICT (id) DO NOTHING`,
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest) VALUES (${q(WORLD.artifactId)},${q(WORLD.rolePackageId)},'dsh','0.2.2-lab',${q(DIGEST.content)}) ON CONFLICT (id) DO NOTHING`,
    `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES (${q(WORLD.releaseId)},${q(WORLD.artifactId)},${q(DIGEST.content)},'APPROVED') ON CONFLICT (id) DO NOTHING`,
  ];
}

function manifestFor(fixture) {
  return {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: fixture.manifestId,
    sessionId: fixture.sessionId,
    tenantId: fixture.tenantId,
    principal: { userId: fixture.delegatedBy, orgPositionIds: ['wave2-b3-position'], subjectType: 'ORG_POSITION' },
    resource: { resourceId: fixture.resourceId, attestationDigest: DIGEST.attest, runtimeVersion: '0.2.2-lab' },
    revocationEpoch: 1,
    entries: [
      {
        type: 'TOOL',
        ref: QMS_TOOL_ASSET.assetId,
        version: QMS_TOOL_ASSET.version,
        digest: QMS_TOOL_ASSET.contentDigest,
        delivery: 'GATEWAY',
        mandatory: true,
        metadata: {
          runtimeToolName: QMS_TOOL_ASSET.runtimeToolName,
          namespace: 'qms',
          executionMode: 'gateway',
          riskClass: 'READ',
        },
      },
    ],
    authorization: {
      grantId: fixture.grantId,
      allowedCapabilities: {
        skills: [],
        tools: [QMS_TOOL_ASSET.assetVersionId],
        contexts: [],
        dataScopes: ['qms.quality.read'],
        knowledge: [],
      },
    },
  };
}

export function fixtureInsertStatements(fixture) {
  const manifest = manifestFor(fixture);
  const rows = [];
  if (fixture.insertPolicy !== false) {
    rows.push(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES (${q(fixture.policySubject)},${q(fixture.policyResource)},${q(fixture.policyAction)},${q(fixture.sessionId)},'allow')`);
  }
  rows.push(
    `INSERT INTO market_grant (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, revision_no, revision_digest, role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest, environment_constraints, requested_by, purpose, idempotency_key, create_request_digest, approval_id, approval_payload_hash, effective_at, expires_at, revoked_at, revoked_by, revoke_reason, revocation_epoch, revision) VALUES (${q(fixture.grantId)},${q(fixture.tenantId)},'ACTIVE','ORG_POSITION',${jsonLiteral({ orgPositionIds: ['wave2-b3-position'] })},${q(DIGEST.subject)},${q(`${fixture.id}.listing`)},'1',${q(DIGEST.revision)},${q(WORLD.rolePackageId)},${q(DIGEST.package)},${q(WORLD.releaseId)},${q(DIGEST.content)},${jsonLiteral({ skills: [], tools: [QMS_TOOL_ASSET.assetVersionId], contexts: [], dataScopes: ['qms.quality.read'], knowledge: [] })},${q(DIGEST.capability)},'{}'::jsonb,${jsonLiteral({ userId: fixture.delegatedBy })},'wave2-b3 isolated fixture',${q(`${fixture.id}.idem`)},${q(DIGEST.request)},${q(`${fixture.id}.approval`)},${q(DIGEST.approval)},now() - interval '1 hour',now() + interval '3 hours',NULL,NULL,NULL,1,1)`,
    `INSERT INTO runtime_assignments (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks, grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id, subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch) VALUES (${q(fixture.assignmentId)},${q(LAB_INSTANCE_ID)},${q(WORLD.roleId)},${q(WORLD.releaseId)},${q(WORLD.artifactId)},${q(DIGEST.content)},'ready',true,true,${q(fixture.grantId)},1,1,${q(WORLD.releaseId)},${q(DIGEST.content)},${q(fixture.tenantId)},'ORG_POSITION',${q('wave2-b3-position')},${q(DIGEST.subject)},${q(DIGEST.scope)},'ACTIVE',1)`,
    `INSERT INTO market_session (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,session_manifest_id,manifest_digest,lease_id,revocation_epoch) VALUES (${q(fixture.sessionId)},${q(fixture.tenantId)},'READY',${q(fixture.delegatedBy)},${q('wave2-b3-position')},NULL,${q(fixture.grantId)},${q(WORLD.releaseId)},'rm.wave2-b3',${q(DIGEST.release)},'{}'::jsonb,'{}'::jsonb,${q(fixture.resourceId)},${q(fixture.tenantId)},${q(DIGEST.attest)},'wave2-b3 isolated fixture',${q(`idem.${fixture.sessionId}`)},${q(DIGEST.request)},${q(fixture.manifestId)},${q(DIGEST.content)},${q(fixture.leaseId)},1)`,
    `INSERT INTO market_session_manifest (session_manifest_id,tenant_id,session_id,digest,schema_version,status,manifest,signing_key_id,issued_at,created_at) VALUES (${q(fixture.manifestId)},${q(fixture.tenantId)},${q(fixture.sessionId)},${q(DIGEST.content)},'eaagp.session-manifest/v1','ACTIVE',${jsonLiteral(manifest)},'key.lab',now(),now())`,
    `INSERT INTO market_lease (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation) VALUES (${q(fixture.leaseId)},${q(fixture.tenantId)},${q(fixture.sessionId)},${q(DIGEST.content)},${q(fixture.resourceId)},1,${q(`nonce.${fixture.sessionId}`)},'ACTIVE',1,1800,now(),now() + interval '30 minutes',now(),'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","labFixture":true}'::jsonb,1)`,
    `INSERT INTO task_run (id, runtime_instance_id, assignment_id, package_release_id, role_package_id, artifact_id, runtime_type, runtime_version, input, status, session_id, result, role_package_release_digest, role_package_digest, artifact_digest, policy_snapshot_digest, authorization_snapshot_digest, assembly_digest) VALUES (${q(fixture.taskId)},${q(LAB_INSTANCE_ID)},${q(fixture.assignmentId)},${q(WORLD.releaseId)},${q(WORLD.rolePackageId)},${q(WORLD.artifactId)},'dsh','0.2.2-lab','{"prompt":"wave2-b3"}'::jsonb,'RUNNING',${q(fixture.sessionId)},'{"labFixture":true}'::jsonb,${q(DIGEST.content)},${q(DIGEST.role)},${q(DIGEST.content)},${q(DIGEST.policy)},${q(DIGEST.authz)},${q(DIGEST.assembly)})`,
    `INSERT INTO task_run_lease_binding (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status) VALUES (${q(`trlb.${fixture.taskId}`)},${q(fixture.taskId)},${q(fixture.leaseId)},${q(fixture.tenantId)},${q(fixture.sessionId)},1,'ACTIVE')`,
  );
  return rows;
}

export function fixtureDeleteStatements(fixture) {
  const tenant = q(fixture.tenantId);
  const session = q(fixture.sessionId);
  const task = q(fixture.taskId);
  const grant = q(fixture.grantId);
  const call = q(fixture.callId);
  return [
    `DELETE FROM authorization_decisions WHERE tenant_id = ${tenant} AND environment->>'sessionId' = ${session} AND environment->>'taskRunId' = ${task} AND environment->>'grantId' = ${grant}`,
    `DELETE FROM runtime_audit_event WHERE tenant_id = ${tenant} AND session_id = ${session} AND task_id = ${task} AND grant_id = ${grant}`,
    `DELETE FROM erp_audit_event WHERE tenant_id = ${tenant} AND session_id = ${session} AND task_id = ${task} AND grant_id = ${grant}`,
    `DELETE FROM audit_event WHERE tenant_id = ${tenant} AND request_id = ${call} AND resource_id = ${task}`,
    `DELETE FROM tool_invocations WHERE tenant_id = ${tenant} AND session_id = ${session} AND task_run_id = ${task}`,
    `DELETE FROM task_run_lease_binding WHERE task_run_id = ${task} AND session_id = ${session} AND tenant_id = ${tenant} AND lease_id = ${q(fixture.leaseId)}`,
    `DELETE FROM task_run WHERE id = ${task} AND session_id = ${session}`,
    `DELETE FROM market_lease WHERE lease_id = ${q(fixture.leaseId)} AND session_id = ${session} AND tenant_id = ${tenant}`,
    `DELETE FROM market_session_manifest WHERE session_manifest_id = ${q(fixture.manifestId)} AND session_id = ${session} AND tenant_id = ${tenant}`,
    `DELETE FROM market_session WHERE session_id = ${session} AND tenant_id = ${tenant} AND grant_id = ${grant}`,
    `DELETE FROM runtime_assignments WHERE id = ${q(fixture.assignmentId)} AND grant_id = ${grant} AND tenant_id = ${tenant}`,
    `DELETE FROM authz_log WHERE resource = ${q(`market_session:${fixture.sessionId}`)}`,
    `DELETE FROM outbox_events WHERE aggregate_type = 'market_session' AND aggregate_id = ${session}`,
    `DELETE FROM market_grant WHERE grant_id = ${grant} AND tenant_id = ${tenant}`,
    `DELETE FROM policy WHERE subject = ${q(fixture.policySubject)} AND resource = ${q(fixture.policyResource)} AND data_scope = ${session}`,
  ];
}

export function fixtureCleanupStatements() {
  return [
    ...fixtureDeleteStatements(QMS_FIXTURE),
    ...fixtureDeleteStatements(WRITE_GATE_FIXTURE),
    ...fixtureDeleteStatements(D1_N8_FIXTURE),
    ...fixtureDeleteStatements(D1_N502_FIXTURE),
    ...fixtureDeleteStatements(D1_N502_CONTROL_FIXTURE),
    ...fixtureDeleteStatements(D1_N6_FIXTURE),
    ...fixtureDeleteStatements(D1_N9_FIXTURE),
  ];
}

export function residueStatements() {
  return [QMS_FIXTURE, WRITE_GATE_FIXTURE, D1_N8_FIXTURE, D1_N502_FIXTURE, D1_N502_CONTROL_FIXTURE, D1_N6_FIXTURE, D1_N9_FIXTURE].flatMap((fixture) => [
    `SELECT count(*) FROM tool_invocations WHERE tenant_id = ${q(fixture.tenantId)} AND session_id = ${q(fixture.sessionId)} AND task_run_id = ${q(fixture.taskId)}`,
    `SELECT count(*) FROM task_run WHERE id = ${q(fixture.taskId)} AND session_id = ${q(fixture.sessionId)}`,
    `SELECT count(*) FROM market_session WHERE session_id = ${q(fixture.sessionId)} AND tenant_id = ${q(fixture.tenantId)} AND grant_id = ${q(fixture.grantId)}`,
    `SELECT count(*) FROM authorization_decisions WHERE tenant_id = ${q(fixture.tenantId)} AND environment->>'sessionId' = ${q(fixture.sessionId)} AND environment->>'taskRunId' = ${q(fixture.taskId)} AND environment->>'grantId' = ${q(fixture.grantId)}`,
    `SELECT count(*) FROM audit_event WHERE tenant_id = ${q(fixture.tenantId)} AND request_id = ${q(fixture.callId)} AND resource_id = ${q(fixture.taskId)}`,
    `SELECT count(*) FROM erp_audit_event WHERE tenant_id = ${q(fixture.tenantId)} AND session_id = ${q(fixture.sessionId)} AND task_id = ${q(fixture.taskId)} AND grant_id = ${q(fixture.grantId)}`,
    `SELECT count(*) FROM authz_log WHERE resource = ${q(`market_session:${fixture.sessionId}`)}`,
    `SELECT count(*) FROM outbox_events WHERE aggregate_type = 'market_session' AND aggregate_id = ${q(fixture.sessionId)}`,
  ]);
}

export function assertResidueClear(stdout) {
  const lines = String(stdout ?? '').replace(/\r\n/g, '\n').trim().split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return { ok: false, reasons: ['residue-empty'] };
  if (lines.some((line) => line !== '0')) return { ok: false, reasons: ['residue'] };
  return { ok: true, reasons: [], rows: lines.length };
}

export const QMS_TOOL_ALLOW_SQL = `INSERT INTO policy (subject, resource, action, data_scope, effect) SELECT 'runtime:node:node.lab.182', 'qms-tool:qms.search_quality_records', 'qms.tool.invoke', 'tenant-a', 'allow' WHERE NOT EXISTS (SELECT 1 FROM policy WHERE subject = 'runtime:node:node.lab.182' AND resource = 'qms-tool:qms.search_quality_records' AND action = 'qms.tool.invoke' AND effect = 'allow')`;

// Post-N7 temporary tool-gate allow ONLY (action='erp.tool.invoke', never write action
// 'erp.update_work_order_status'). Inserted strictly after N7 is sealed and deleted in finally.
export const WRITE_GATE_TOOL_ALLOW_SQL = `INSERT INTO policy (subject, resource, action, data_scope, effect) SELECT 'runtime:node:node.lab.182', 'erp-tool:erp.update_work_order_status', 'erp.tool.invoke', 'tenant-a', 'allow' WHERE NOT EXISTS (SELECT 1 FROM policy WHERE subject = 'runtime:node:node.lab.182' AND resource = 'erp-tool:erp.update_work_order_status' AND action = 'erp.tool.invoke' AND data_scope = 'tenant-a' AND effect = 'allow')`;
export const WRITE_GATE_TOOL_ALLOW_DELETE_SQL = `DELETE FROM policy WHERE subject = 'runtime:node:node.lab.182' AND resource = 'erp-tool:erp.update_work_order_status' AND action = 'erp.tool.invoke' AND data_scope = 'tenant-a'`;

// Unexecuted fixtures allowed for monotonic post-N6 epoch sync (explicitly excludes D1_N6_FIXTURE).
export const POST_N6_SYNC_FIXTURES = Object.freeze([
  QMS_FIXTURE,
  WRITE_GATE_FIXTURE,
  D1_N8_FIXTURE,
  D1_N502_FIXTURE,
  D1_N502_CONTROL_FIXTURE,
  D1_N9_FIXTURE,
]);

const POST_N6_SYNC_SESSION_IDS = new Set(POST_N6_SYNC_FIXTURES.map((fixture) => fixture.sessionId));

export function syncFixtureEpochStatements(fixtures = POST_N6_SYNC_FIXTURES, epoch = 1) {
  if (!Number.isInteger(epoch) || epoch < 1) {
    throw Object.assign(new Error('epoch'), { code: 'epoch' });
  }
  const list = Array.isArray(fixtures) ? fixtures : [];
  if (list.length === 0) throw Object.assign(new Error('sync-scope'), { code: 'sync-scope' });
  const statements = [];
  for (const fixture of list) {
    if (!fixture || fixture.sessionId === D1_N6_FIXTURE.sessionId || !POST_N6_SYNC_SESSION_IDS.has(fixture.sessionId)) {
      throw Object.assign(new Error('sync-scope'), { code: 'sync-scope' });
    }
    const tenant = q(fixture.tenantId);
    const session = q(fixture.sessionId);
    const grant = q(fixture.grantId);
    const manifest = q(fixture.manifestId);
    const lease = q(fixture.leaseId);
    statements.push(
      `UPDATE market_session SET revocation_epoch = ${epoch} WHERE session_id = ${session} AND tenant_id = ${tenant} AND grant_id = ${grant} AND revocation_epoch < ${epoch}`,
      `UPDATE market_session_manifest SET manifest = jsonb_set(manifest, '{revocationEpoch}', to_jsonb(${epoch}::int), true) WHERE session_manifest_id = ${manifest} AND session_id = ${session} AND tenant_id = ${tenant} AND COALESCE((manifest->>'revocationEpoch')::int, 1) < ${epoch}`,
      `UPDATE market_lease SET revocation_epoch = ${epoch} WHERE lease_id = ${lease} AND session_id = ${session} AND tenant_id = ${tenant} AND revocation_epoch < ${epoch}`,
    );
  }
  return statements;
}

export function fixtureSyncPsqlCommand(target, sql) {
  const role = target?.role ?? WAVE2_LAB_RUNTIME_ROLE;
  const checked = assertLabDbTarget({ ...WAVE2_LAB_DB, ...target, role });
  if (!checked.ok) throw Object.assign(new Error(checked.reasons[0]), { code: checked.reasons[0] });
  if (role !== WAVE2_LAB_RUNTIME_ROLE) throw Object.assign(new Error('db-role'), { code: 'db-role' });
  const text = String(sql ?? '').trim();
  const validTable = /^UPDATE\s+(market_session|market_session_manifest|market_lease)\s+SET\b/i.test(text);
  const validScope = /session_id\s*=\s*'wave2-b3-[A-Za-z0-9._-]+'/.test(text) && !text.includes(D1_N6_FIXTURE.sessionId);
  if (!validTable || !validScope || /\bnode\b|authorization_decisions|lab182\./i.test(text)) {
    throw Object.assign(new Error('sync-scope'), { code: 'sync-scope' });
  }
  return {
    file: 'psql',
    args: ['-h', WAVE2_LAB_DB.host, '-p', String(WAVE2_LAB_DB.port), '-d', WAVE2_LAB_DB.database, '-U', WAVE2_LAB_RUNTIME_ROLE, '--no-password', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', text],
  };
}

export function seedStatements() {
  return [
    QMS_TOOL_ALLOW_SQL,
    ...sharedWorldStatements(),
    ...fixtureInsertStatements(QMS_FIXTURE),
    ...fixtureInsertStatements(WRITE_GATE_FIXTURE),
    ...fixtureInsertStatements(D1_N8_FIXTURE),
    ...fixtureInsertStatements(D1_N502_FIXTURE),
    ...fixtureInsertStatements(D1_N502_CONTROL_FIXTURE),
    ...fixtureInsertStatements(D1_N6_FIXTURE),
    ...fixtureInsertStatements(D1_N9_FIXTURE),
  ];
}

export function assertFixtureSql(statements) {
  const reasons = [];
  const text = statements.join('\n');
  if (/INSERT\s+INTO\s+authorization_decisions/i.test(text)) reasons.push('forged-decision');
  for (const statement of statements) {
    if (/^DELETE\s+FROM\s+[a-z_]+\s+WHERE\s+tenant_id\s*=\s*'[^']+'\s*;?\s*$/i.test(statement.trim())) {
      reasons.push('tenant-wide-delete');
    }
  }
  const writeDeletes = fixtureDeleteStatements(WRITE_GATE_FIXTURE).join('\n');
  for (const id of D1_FIXTURE_IDS) {
    if (writeDeletes.includes(id)) reasons.push('write-cleanup-touches-d1');
  }
  if (writeDeletes.includes(QMS_FIXTURE.sessionId) || writeDeletes.includes(QMS_FIXTURE.taskId)) {
    reasons.push('write-cleanup-touches-qms');
  }
  return { ok: reasons.length === 0, reasons };
}

export function redactedFixtureIds() {
  return {
    tenantId: ACTOR_TENANT,
    qms: { ...QMS_FIXTURE.expectedActor, callId: QMS_FIXTURE.callId, policyResource: QMS_FIXTURE.policyResource },
    writeGate: { ...WRITE_GATE_FIXTURE.expectedActor, callId: WRITE_GATE_FIXTURE.callId, policyResource: WRITE_GATE_FIXTURE.policyResource },
    d1: {
      n8: D1_N8_FIXTURE.sessionId,
      n502: D1_N502_FIXTURE.sessionId,
      n502Control: D1_N502_CONTROL_FIXTURE.sessionId,
      n6: D1_N6_FIXTURE.sessionId,
      n9: D1_N9_FIXTURE.sessionId,
      oldPermitSource: D1_N6_FIXTURE.oldPermitSource,
    },
    unresolved: D1_UNRESOLVED,
  };
}

export function windowFixtureConfig() {
  return {
    qmsTenantId: ACTOR_TENANT,
    qmsSessionId: QMS_FIXTURE.sessionId,
    qmsTaskId: QMS_FIXTURE.taskId,
    qmsGrantId: QMS_FIXTURE.grantId,
    qmsDelegatedBy: QMS_FIXTURE.delegatedBy,
    qmsCallId: QMS_FIXTURE.callId,
    expectedQmsActor: QMS_FIXTURE.expectedActor,
    writeGateTenantId: ACTOR_TENANT,
    writeGateSessionId: WRITE_GATE_FIXTURE.sessionId,
    writeGateTaskId: WRITE_GATE_FIXTURE.taskId,
    writeGateGrantId: WRITE_GATE_FIXTURE.grantId,
    writeGateDelegatedBy: WRITE_GATE_FIXTURE.delegatedBy,
    writeGateCallId: WRITE_GATE_FIXTURE.callId,
    writeGateLeaseId: WRITE_GATE_FIXTURE.leaseId,
    writeGateManifestId: WRITE_GATE_FIXTURE.manifestId,
    writeGateAssignmentId: WRITE_GATE_FIXTURE.assignmentId,
    writeGatePolicyResource: WRITE_GATE_FIXTURE.policyResource,
    writeGatePolicySubject: WRITE_GATE_FIXTURE.policyResource,
    fixtureSeedScript: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b3-fixtures.mjs',
    ...d1WindowFields(),
  };
}

export function d1WindowFields() {
  return {
    d1N8SessionId: D1_N8_FIXTURE.sessionId,
    d1N8TaskId: D1_N8_FIXTURE.taskId,
    d1N8GrantId: D1_N8_FIXTURE.grantId,
    d1N8CallId: D1_N8_FIXTURE.callId,
    d1N8DelegatedBy: D1_N8_FIXTURE.delegatedBy,
    d1N502SessionId: D1_N502_FIXTURE.sessionId,
    d1N502TaskId: D1_N502_FIXTURE.taskId,
    d1N502GrantId: D1_N502_FIXTURE.grantId,
    d1N502CallId: D1_N502_FIXTURE.callId,
    d1N502DelegatedBy: D1_N502_FIXTURE.delegatedBy,
    d1N502ControlSessionId: D1_N502_CONTROL_FIXTURE.sessionId,
    d1N502ControlTaskId: D1_N502_CONTROL_FIXTURE.taskId,
    d1N502ControlGrantId: D1_N502_CONTROL_FIXTURE.grantId,
    d1N502ControlCallId: D1_N502_CONTROL_FIXTURE.callId,
    d1N502ControlDelegatedBy: D1_N502_CONTROL_FIXTURE.delegatedBy,
    d1N6SessionId: D1_N6_FIXTURE.sessionId,
    d1N6TaskId: D1_N6_FIXTURE.taskId,
    d1N6GrantId: D1_N6_FIXTURE.grantId,
    d1N6CallId: D1_N6_FIXTURE.callId,
    d1N6DelegatedBy: D1_N6_FIXTURE.delegatedBy,
    d1N9SessionId: D1_N9_FIXTURE.sessionId,
    d1N9TaskId: D1_N9_FIXTURE.taskId,
    d1N9GrantId: D1_N9_FIXTURE.grantId,
    d1N9CallId: D1_N9_FIXTURE.callId,
    d1N9DelegatedBy: D1_N9_FIXTURE.delegatedBy,
  };
}

export function assertWindowD1Fields(input = {}) {
  const expected = d1WindowFields();
  const reasons = [];
  for (const [key, value] of Object.entries(expected)) {
    if (input[key] !== value) reasons.push(`fixture:${key}`);
  }
  return { ok: reasons.length === 0, reasons };
}

export function fixturePsqlCommand(target, sql) {
  const role = target?.role ?? WAVE2_LAB_RUNTIME_ROLE;
  const checked = assertLabDbTarget({ ...WAVE2_LAB_DB, ...target, role });
  if (!checked.ok) throw Object.assign(new Error(checked.reasons[0]), { code: checked.reasons[0] });
  if (role !== WAVE2_LAB_RUNTIME_ROLE) throw Object.assign(new Error('db-role'), { code: 'db-role' });
  if (!/^(SELECT|INSERT|DELETE)\b/i.test(sql)) throw Object.assign(new Error('sql'), { code: 'sql' });
  if (/INSERT\s+INTO\s+authorization_decisions/i.test(sql)) throw Object.assign(new Error('forged-decision'), { code: 'forged-decision' });
  if (/^DELETE\s+FROM\s+[a-z_]+\s+WHERE\s+tenant_id\s*=\s*'[^']+'\s*;?\s*$/i.test(String(sql).trim())) {
    throw Object.assign(new Error('cleanup-scope'), { code: 'cleanup-scope' });
  }
  return {
    file: 'psql',
    args: ['-h', WAVE2_LAB_DB.host, '-p', String(WAVE2_LAB_DB.port), '-d', WAVE2_LAB_DB.database, '-U', WAVE2_LAB_RUNTIME_ROLE, '--no-password', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
  };
}

export function buildFixturePlan() {
  const statements = [...fixtureDeleteStatements(QMS_FIXTURE), ...fixtureDeleteStatements(WRITE_GATE_FIXTURE), ...fixtureDeleteStatements(D1_N8_FIXTURE), ...fixtureDeleteStatements(D1_N502_FIXTURE), ...fixtureDeleteStatements(D1_N502_CONTROL_FIXTURE), ...fixtureDeleteStatements(D1_N6_FIXTURE), ...fixtureDeleteStatements(D1_N9_FIXTURE), ...seedStatements()];
  const checked = assertFixtureSql(statements);
  return {
    schema: 'wave2-b3-fixture-plan-20261228',
    runStatus: 'NOT RUN',
    executionAuthorized: false,
    db: { host: WAVE2_LAB_DB.host, port: WAVE2_LAB_DB.port, database: WAVE2_LAB_DB.database, role: WAVE2_LAB_RUNTIME_ROLE },
    ids: redactedFixtureIds(),
    statementCount: statements.length,
    forgedDecision: false,
    ok: checked.ok,
    reasons: checked.reasons,
  };
}

function parseArgs(argv) {
  const args = { apply: false, cleanup: null, understand: false, verify: false, evidence: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--apply') args.apply = true;
    else if (token === '--cleanup-write-gate') args.cleanup = 'write-gate';
    else if (token === '--cleanup-step6') args.cleanup = 'step6';
    else if (token === '--cleanup-all') args.cleanup = 'all';
    else if (token === '--verify-residue') args.verify = true;
    else if (token === '--i-understand-lab-only') args.understand = true;
    else if (token === '--evidence') {
      args.evidence = argv[i + 1] ?? '';
      i += 1;
    } else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

export async function applyFixtureStatements(statements, { execute, dbPassword } = {}) {
  if (typeof dbPassword !== 'string' || dbPassword === '' || dbPassword.includes('__')) {
    throw Object.assign(new Error('db-password'), { code: 'db-password' });
  }
  const checked = assertFixtureSql(statements);
  if (!checked.ok) throw Object.assign(new Error(checked.reasons[0]), { code: checked.reasons[0] });
  for (const sql of statements) {
    const command = fixturePsqlCommand(WAVE2_LAB_DB, sql);
    if (command.args.some((arg) => String(arg).includes(dbPassword))) {
      throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
    }
    const ran = await execute({ ...command, env: { PGPASSWORD: dbPassword } });
    if (ran.status !== 0) throw Object.assign(new Error('psql'), { code: 'psql' });
    if (String(ran.stdout ?? '').includes(dbPassword) || String(ran.stderr ?? '').includes(dbPassword)) {
      throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
    }
  }
  return { ok: true, statementCount: statements.length, ids: redactedFixtureIds(), role: WAVE2_LAB_RUNTIME_ROLE };
}

export async function verifyFixtureResidue({ execute, dbPassword } = {}) {
  if (typeof dbPassword !== 'string' || dbPassword === '' || dbPassword.includes('__')) {
    throw Object.assign(new Error('db-password'), { code: 'db-password' });
  }
  const statements = residueStatements();
  const checked = assertFixtureSql(statements);
  if (!checked.ok) throw Object.assign(new Error(checked.reasons[0]), { code: checked.reasons[0] });
  const chunks = [];
  for (const sql of statements) {
    const command = fixturePsqlCommand(WAVE2_LAB_DB, sql);
    const ran = await execute({ ...command, env: { PGPASSWORD: dbPassword } });
    if (ran.status !== 0) throw Object.assign(new Error('psql'), { code: 'psql' });
    chunks.push(String(ran.stdout ?? '').trim());
  }
  const residue = assertResidueClear(chunks.filter(Boolean).join('\n'));
  if (!residue.ok) throw Object.assign(new Error(residue.reasons[0]), { code: residue.reasons[0] });
  return { ok: true, residue, ids: redactedFixtureIds(), role: WAVE2_LAB_RUNTIME_ROLE };
}

export function evaluateFixtureExecutionMode(argv, env = {}) {
  const args = parseArgs(argv);
  const mode = args.verify ? 'verify-residue' : args.cleanup ? `cleanup-${args.cleanup}` : 'seed';
  const wants = args.apply === true
    && args.understand === true
    && env?.WAVE2_WINDOW_CONFIRM === 'WAVE2-ISOLATED-LAB-WINDOW';
  const evidence = args.evidence || (args.verify ? '09b-fixtures-residue.json' : args.cleanup ? '09a-fixtures-cleanup.json' : '07a-fixtures-seed.json');
  const id = args.verify ? 'fixtures-residue' : args.cleanup ? 'fixtures-cleanup' : 'fixtures-seed';
  return { args, mode, wants, evidence, id };
}

async function main() {
  const { args, wants, evidence, id } = evaluateFixtureExecutionMode(process.argv.slice(2), process.env);
  const plan = buildFixturePlan();
  if (!wants) {
    console.log(JSON.stringify(plan));
    console.log('WAVE2_B3_FIXTURE_NOT_RUN');
    return;
  }
  const password = process.env.LAB_PG_PASSWORD ?? process.env.PGPASSWORD ?? '';
  let statements = seedStatements();
  if (args.cleanup === 'write-gate') statements = fixtureDeleteStatements(WRITE_GATE_FIXTURE);
  if (args.cleanup === 'step6') {
    statements = [...fixtureDeleteStatements(D1_N8_FIXTURE), ...fixtureDeleteStatements(D1_N502_FIXTURE), ...fixtureDeleteStatements(D1_N502_CONTROL_FIXTURE), ...fixtureDeleteStatements(D1_N6_FIXTURE), ...fixtureDeleteStatements(D1_N9_FIXTURE)];
  }
  if (args.cleanup === 'all') statements = fixtureCleanupStatements();
  const { spawnSync } = await import('node:child_process');
  const execute = (command) => {
    const ran = spawnSync(command.file, command.args, { env: { ...process.env, ...command.env }, encoding: 'utf8' });
    return { status: ran.status ?? 1, stdout: ran.stdout ?? '', stderr: ran.stderr ?? '' };
  };
  const applied = args.verify
    ? await verifyFixtureResidue({ dbPassword: password, execute })
    : await applyFixtureStatements(statements, { dbPassword: password, execute });
  console.log(buildExecutedProof(evidence, {
    id,
    ok: applied.ok === true,
    role: WAVE2_LAB_RUNTIME_ROLE,
    ids: applied.ids,
    residue: applied.residue ?? null,
    unresolved: D1_UNRESOLVED,
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(`WAVE2_B3_FIXTURE_REFUSED ${error.code || error.message}`);
    process.exit(2);
  });
}
