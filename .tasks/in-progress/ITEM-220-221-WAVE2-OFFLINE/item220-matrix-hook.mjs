// Item 220 measurement hook. Reuses the 13-case LAB runner, then collects the
// two new runtimeActor cases with HTTP and SQL. Default mode is NOT RUN.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateN1,
  evaluateN2,
  evaluateN3,
  evaluateN4,
  evaluateN5,
  evaluateN6,
  evaluateN7,
  evaluateN9,
  evaluateP0,
  evaluateP1,
  evaluateP2,
  evaluateP3,
  evaluateP4,
} from '../ITEM-182-EXTERNAL-LAB/item182-matrix-assertions.mjs';
import { psqlCommand } from './d1-injection.mjs';
import { assessWindowGate, assertCommandAllowed, assertLabHttpUrl, buildExecutedProof, defaultExecute, loadWindowConfig, localInterfacesIncludeLab, redactEvidence } from './wave2-executable-gate.mjs';
import { assertMtlsFilePath, governedHttps, mintRitOverMtls } from './wave2-lab-https.mjs';
import { completedWave2ExitCode, evaluateWriteGateIsolation } from './wave2-lab-contracts.mjs';
import {
  RETAINED_EXECUTABLE_CASES,
  evaluateErpWriteGateRuntimeActorCase,
  evaluateExclusion,
  evaluateQmsRuntimeActorCase,
  selectFixtureDecisions,
} from './wave2-offline-contracts.mjs';
import {
  D1_FIXTURE_IDS,
  LAB_SAMPLE_ERP_WORK_ORDER,
  LAB_SAMPLE_QMS_PRODUCT_NO,
  POST_N6_SYNC_FIXTURES,
  QMS_FIXTURE,
  WRITE_GATE_FIXTURE,
  WRITE_GATE_TOOL_ALLOW_DELETE_SQL,
  WRITE_GATE_TOOL_ALLOW_SQL,
  fixtureDeleteStatements,
  fixturePsqlCommand,
  fixtureSyncPsqlCommand,
  syncFixtureEpochStatements,
} from './wave2-b3-fixtures.mjs';
import { LAB182_DIR, WAVE2_LAB_DB, WAVE2_LAB_ORIGIN } from './wave2-reuse-manifest.mjs';

const JUDGES = Object.freeze({
  'P0-lab-stack-isolation': evaluateP0,
  'P1-rit-mtls-node': evaluateP1,
  'P2-qms-real-read': evaluateP2,
  'P3-erp-real-read': evaluateP3,
  'P4-erp-not-found': evaluateP4,
  'N1-cross-tenant': evaluateN1,
  'N2-no-policy': evaluateN2,
  'N3-non-grant-position': evaluateN3,
  'N4-grant-revoked-stop': evaluateN4,
  'N5-grant-expired-stop': evaluateN5,
  'N6-old-rit-epoch-replay': evaluateN6,
  'N7-erp-write-failclosed': evaluateN7,
  'N9-lease-vs-decision': evaluateN9,
});

function labId(value, code) {
  const text = String(value ?? '');
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(text)) throw Object.assign(new Error(code), { code });
  return text;
}

const META_KEYS = new Set(['id', 'title', 'verdict', 'label', 'recordedAt']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function mapRealRunnerEntry(entry, summary = null) {
  const id = entry?.id;
  if (id === 'P0-lab-stack-isolation') {
    if (!isPlainObject(entry.health) || !isPlainObject(entry.erpAdapterStatus) || !isPlainObject(entry.qmsAdapterStatus)) {
      return null;
    }
    return {
      healthStatus: entry.health.httpStatus,
      erpHttpStatus: entry.erpAdapterStatus.httpStatus,
      erpBody: entry.erpAdapterStatus,
      qmsHttpStatus: entry.qmsAdapterStatus.httpStatus,
      qmsBody: entry.qmsAdapterStatus,
    };
  }
  if (id === 'P1-rit-mtls-node') {
    if (!isPlainObject(entry.rit) || !isPlainObject(entry.heartbeat) || !isPlainObject(entry.runtimeAuditEvents)) {
      return null;
    }
    const agentTenant = nonEmptyString(summary?.nodeAgent?.tenantId);
    const agentNode = nonEmptyString(summary?.nodeAgent?.nodeId);
    const hbTenant = nonEmptyString(entry.heartbeat.body?.tenant_id);
    const hbNode = nonEmptyString(entry.heartbeat.body?.id);
    const tenantId = agentTenant ?? hbTenant;
    const nodeId = agentNode ?? hbNode;
    const identityConsistent = Boolean(tenantId && nodeId)
      && (!agentTenant || !hbTenant || agentTenant === hbTenant)
      && (!agentNode || !hbNode || agentNode === hbNode)
      && Boolean(hbTenant && hbNode);
    const expectedRuntimeIdentity = nodeId ? `runtime:node:${nodeId}` : null;
    const rawIssue = entry.runtimeAuditEvents.issue;
    const rawHeartbeat = entry.runtimeAuditEvents.heartbeat;
    const ritIssueAudit = isPlainObject(rawIssue)
      && rawIssue.action === 'runtime.identity.issue'
      && rawIssue.outcome === 'PERMIT'
      && rawIssue.reason_code === 'RUNTIME_IDENTITY_ISSUED'
      && rawIssue.tenant_id === tenantId
      && rawIssue.runtime_identity === expectedRuntimeIdentity
      ? rawIssue
      : null;
    const ritHeartbeatAudit = isPlainObject(rawHeartbeat)
      && rawHeartbeat.action === 'runtime.node.heartbeat'
      && rawHeartbeat.outcome === 'PERMIT'
      && rawHeartbeat.reason_code === 'HEARTBEAT_ACCEPTED'
      && rawHeartbeat.tenant_id === tenantId
      && rawHeartbeat.runtime_identity === expectedRuntimeIdentity
      ? rawHeartbeat
      : null;
    return {
      ritOk: identityConsistent && entry.rit.issued === true,
      claims: isPlainObject(entry.rit.claims) ? entry.rit.claims : null,
      tenantId: identityConsistent ? tenantId : '__invalid_tenant__',
      nodeId: identityConsistent ? nodeId : '__invalid_node__',
      ritIssueAudit,
      ritHeartbeatAudit,
      heartbeatStatus: entry.heartbeat.httpStatus,
    };
  }
  if (id === 'P2-qms-real-read') {
    if (!isPlainObject(entry.toolList) || !isPlainObject(entry.toolCall) || !isPlainObject(entry.evidence)) {
      return null;
    }
    return {
      listStatus: entry.toolList.httpStatus,
      listContainsQmsTool: entry.toolList.listContainsQmsTool,
      summary: entry.toolCall,
      evidence: entry.evidence,
    };
  }
  if (id === 'P3-erp-real-read') {
    if (!isPlainObject(entry.responses) || !isPlainObject(entry.evidence)) return null;
    return {
      summaries: entry.responses,
      evidence: entry.evidence,
    };
  }
  if (id === 'P4-erp-not-found') {
    if (!isPlainObject(entry.response) || !isPlainObject(entry.evidence)) return null;
    return {
      summary: entry.response,
      evidence: entry.evidence,
    };
  }
  if (id === 'N1-cross-tenant') {
    if (!isPlainObject(entry.qmsResponse) || !isPlainObject(entry.erpResponse) || !isPlainObject(entry.evidence)) {
      return null;
    }
    return {
      qmsStatus: entry.qmsResponse.httpStatus,
      qmsSummary: entry.qmsResponse,
      erpStatus: entry.erpResponse.httpStatus,
      erpSummary: entry.erpResponse,
      evidence: entry.evidence,
    };
  }
  if (id === 'N2-no-policy') {
    if (typeof entry.removedPolicies !== 'number' || !isPlainObject(entry.qmsResponse) || !isPlainObject(entry.erpResponse) || !isPlainObject(entry.evidence)) {
      return null;
    }
    return {
      removedCount: entry.removedPolicies,
      qmsSummary: entry.qmsResponse,
      erpSummary: entry.erpResponse,
      evidence: entry.evidence,
    };
  }
  if (id === 'N3-non-grant-position') {
    if (!isPlainObject(entry.response) || !isPlainObject(entry.evidence)) return null;
    return {
      summary: entry.response,
      evidence: entry.evidence,
    };
  }
  if (id === 'N4-grant-revoked-stop') {
    if (!isPlainObject(entry.response) || !isPlainObject(entry.after)) return null;
    return {
      revoked: isPlainObject(entry.revoked) ? entry.revoked : null,
      summary: entry.response,
      after: entry.after,
    };
  }
  if (id === 'N5-grant-expired-stop') {
    if (!isPlainObject(entry.response) || !isPlainObject(entry.after)) return null;
    return {
      summary: entry.response,
      after: entry.after,
    };
  }
  if (id === 'N6-old-rit-epoch-replay') {
    if (
      !isPlainObject(entry.firstCall)
      || !isPlainObject(entry.firstEvidence)
      || !isPlainObject(entry.after)
      || !isPlainObject(entry.evidence)
      || !isPlainObject(entry.oldRitReplay)
    ) {
      return null;
    }
    const epochDenyAudits = Array.isArray(entry.epochDenyAuditRows)
      ? entry.epochDenyAuditRows.filter((row) => isPlainObject(row)
        && row.outcome === 'DENY'
        && row.reason_code === 'RUNTIME_IDENTITY_EPOCH_STALE')
      : [];
    return {
      firstSummary: entry.firstCall,
      firstEvidence: entry.firstEvidence,
      after: entry.after,
      afterFresh: entry.evidence,
      replayStatus: entry.oldRitReplay.httpStatus,
      replaySummary: entry.oldRitReplay,
      freshSummary: isPlainObject(entry.freshRitAfterEpoch) ? entry.freshRitAfterEpoch : null,
      freshRespStatus: isPlainObject(entry.freshRitAfterEpoch) ? entry.freshRitAfterEpoch.httpStatus : undefined,
      epochDenyAudits,
    };
  }
  if (id === 'N7-erp-write-failclosed') {
    if (
      !Array.isArray(entry.writeAllowPolicies)
      || typeof entry.writePermitDecisionsSinceRunStart !== 'number'
      || typeof entry.erpWriteAuditRowsSinceRunStart !== 'number'
      || typeof entry.erpSshSecretPresent !== 'boolean'
      || typeof entry.erpSshEnvPresent !== 'boolean'
      || !isPlainObject(entry.adapterStatus)
    ) {
      return null;
    }
    return {
      writePolicyCount: entry.writeAllowPolicies.length,
      writePermitCount: entry.writePermitDecisionsSinceRunStart,
      writeAuditCount: entry.writeToolInvokedByScript === false ? entry.erpWriteAuditRowsSinceRunStart : -1,
      erpSshSecretPresent: entry.erpSshSecretPresent,
      sshEnvPresent: entry.erpSshEnvPresent,
      status: entry.adapterStatus,
    };
  }
  if (id === 'N9-lease-vs-decision') {
    if (typeof entry.removedPolicyCount !== 'number' || !isPlainObject(entry.response) || !isPlainObject(entry.evidence)) {
      return null;
    }
    return {
      removedCount: entry.removedPolicyCount,
      summary: entry.response,
      evidence: entry.evidence,
    };
  }
  return null;
}

export function observationFromEntry(entry, summary = null) {
  if (!isPlainObject(entry)) return null;
  if (Object.prototype.hasOwnProperty.call(entry, 'observation')) return entry.observation ?? null;
  const keys = Object.keys(entry).filter((key) => !META_KEYS.has(key));
  if (keys.length === 0) return null;
  if (Object.prototype.hasOwnProperty.call(JUDGES, entry.id)) {
    return mapRealRunnerEntry(entry, summary);
  }
  const observation = {};
  for (const key of keys) observation[key] = entry[key];
  return observation;
}

export function parseRetainedLabEvidence(resultsText, reportText) {
  let summary;
  try {
    summary = JSON.parse(String(resultsText ?? ''));
  } catch {
    throw Object.assign(new Error('results-json'), { code: 'results-json' });
  }
  if (!summary || summary.schema !== 'eaagp.item182.lab-run/v1' || !Array.isArray(summary.results)) {
    throw Object.assign(new Error('results-schema'), { code: 'results-schema' });
  }
  const report = String(reportText ?? '');
  if (!report.includes('results.json')) throw Object.assign(new Error('report-md'), { code: 'report-md' });
  const observations = {};
  const verdicts = {};
  for (const entry of summary.results) {
    if (!entry || typeof entry.id !== 'string') throw Object.assign(new Error('results-json'), { code: 'results-json' });
    verdicts[entry.id] = entry.verdict ?? null;
    observations[entry.id] = observationFromEntry(entry, summary);
  }
  const missing = RETAINED_EXECUTABLE_CASES.filter((id) => !Object.prototype.hasOwnProperty.call(observations, id) || !report.includes(id));
  return { observations, verdicts, missing };
}

export function judgeRetainedObservation(caseId, observation) {
  const judge = JUDGES[caseId];
  if (!judge) return { ok: false, reasons: ['unknown-case'] };
  if (!observation || observation.evidencePresent === false) return { ok: false, reasons: ['missing-evidence'] };
  try {
    const judged = judge(observation);
    return { ok: judged.ok === true, reasons: judged.ok === true ? [] : ['assertion'] };
  } catch (error) {
    return { ok: false, reasons: [error.code || 'assertion'] };
  }
}

function mcpRequest(path, tool, tenantId, ctx = {}) {
  const url = `${WAVE2_LAB_ORIGIN}${path}`;
  assertLabHttpUrl(url);
  const sessionId = ctx.sessionId ?? '';
  const taskId = ctx.taskId ?? '';
  const grantId = ctx.grantId ?? '';
  const delegatedBy = ctx.delegatedBy ?? null;
  const callId = ctx.callId ?? `wave2-${tool}`;
  const toolArguments = { tenantId, sessionId, taskId, grantId, delegatedBy, callId };
  if (tool === 'qms.search_quality_records') {
    toolArguments.productNo = ctx.productNo ?? LAB_SAMPLE_QMS_PRODUCT_NO;
  } else if (tool === 'erp.update_work_order_status') {
    toolArguments.workOrderNo = ctx.workOrderNo ?? LAB_SAMPLE_ERP_WORK_ORDER;
    toolArguments.idempotencyKey = ctx.idempotencyKey ?? callId;
  }
  return {
    method: 'POST',
    url,
    servername: 'localhost',
    rejectUnauthorized: true,
    caFile: ctx.caFile ?? null,
    nodeCertFile: ctx.nodeCertFile ?? null,
    nodeKeyFile: ctx.nodeKeyFile ?? null,
    ...(ctx.runDir ? { runDir: ctx.runDir } : {}),
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-dsh-resource-id': ctx.resourceId ?? '',
      'x-eaagp-session-id': sessionId,
      'x-eaagp-task-id': taskId,
      'x-eaagp-grant-id': grantId,
      'x-eaagp-delegated-by': delegatedBy ?? '',
      'x-eaagp-resource-id': ctx.resourceId ?? '',
    },
    body: {
      jsonrpc: '2.0',
      id: callId,
      method: 'tools/call',
      params: { name: tool, arguments: toolArguments },
    },
  };
}

function requestContext(input, kind) {
  if (kind === 'write') {
    return {
      caFile: input.caFile,
      nodeCertFile: input.nodeCertFile,
      nodeKeyFile: input.nodeKeyFile,
      runDir: input.runDir ?? null,
      sessionId: input.writeGateSessionId,
      taskId: input.writeGateTaskId,
      grantId: input.writeGateGrantId,
      delegatedBy: input.writeGateDelegatedBy,
      callId: input.writeGateCallId,
      resourceId: input.sessionResourceId,
      workOrderNo: input.erpSampleWorkOrder ?? LAB_SAMPLE_ERP_WORK_ORDER,
    };
  }
  return {
    caFile: input.caFile,
    nodeCertFile: input.nodeCertFile,
    nodeKeyFile: input.nodeKeyFile,
    runDir: input.runDir ?? null,
    sessionId: input.qmsSessionId,
    taskId: input.qmsTaskId,
    grantId: input.qmsGrantId,
    delegatedBy: input.qmsDelegatedBy,
    callId: input.qmsCallId,
    resourceId: input.sessionResourceId,
    productNo: input.qmsSampleProductNo ?? LAB_SAMPLE_QMS_PRODUCT_NO,
  };
}

export function jsonAggregate(innerSelect, columns) {
  if (!Array.isArray(columns) || columns.length === 0) throw Object.assign(new Error('psql-columns'), { code: 'psql-columns' });
  const fields = columns.map((column) => `'${column}', ${column}`).join(', ');
  return `SELECT coalesce(json_agg(json_build_object(${fields})), '[]'::json) FROM (${innerSelect}) AS wave2_rows`;
}

export function parsePsqlJsonRows(stdout, columns) {
  if (!Array.isArray(columns) || columns.length === 0) throw Object.assign(new Error('psql-columns'), { code: 'psql-columns' });
  const text = String(stdout ?? '').trim();
  if (!text || text === '[]') return { rows: [] };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('psql-parse'), { code: 'psql-parse' });
  }
  if (!Array.isArray(parsed)) throw Object.assign(new Error('psql-parse'), { code: 'psql-parse' });
  return {
    rows: parsed.map((row) => {
      if (!row || typeof row !== 'object') throw Object.assign(new Error('psql-parse'), { code: 'psql-parse' });
      const out = {};
      for (const column of columns) {
        if (!Object.prototype.hasOwnProperty.call(row, column)) throw Object.assign(new Error('psql-parse'), { code: 'psql-parse' });
        let value = row[column];
        if (column === 'environment' && typeof value === 'string') {
          try { value = JSON.parse(value); } catch { /* keep the raw cell */ }
        }
        out[column] = value;
      }
      return out;
    }),
  };
}

export const CLEANUP_TABLES = Object.freeze([
  'authorization_decisions', 'policy', 'market_session', 'task_run_lease_binding', 'task_run', 'audit_event', 'erp_audit_event',
]);

export function resolveWriteGateCleanupFixture(input = {}) {
  const writeTenant = labId(input.writeGateTenantId, 'write-tenant');
  const sessionId = labId(input.writeGateSessionId, 'write-session');
  const taskId = labId(input.writeGateTaskId, 'write-task');
  const grantId = labId(input.writeGateGrantId, 'write-grant');
  const callId = labId(input.writeGateCallId, 'write-call');
  const policySubject = labId(input.writeGatePolicySubject, 'write-policy-subject');
  const optionalKeys = ['writeGateLeaseId', 'writeGateManifestId', 'writeGateAssignmentId', 'writeGatePolicyResource'];
  for (const key of optionalKeys) {
    if (Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined && input[key] !== null) {
      if (typeof input[key] !== 'string' || input[key] === '' || input[key].includes('__')) {
        throw Object.assign(new Error(`write-fixture-mismatch:${key}`), { code: 'write-fixture-mismatch' });
      }
      labId(input[key], 'write-fixture-mismatch');
    }
  }
  const isSeededWriteFixture = sessionId === WRITE_GATE_FIXTURE.sessionId
    || taskId === WRITE_GATE_FIXTURE.taskId
    || grantId === WRITE_GATE_FIXTURE.grantId
    || callId === WRITE_GATE_FIXTURE.callId;
  if (isSeededWriteFixture) {
    if (
      writeTenant !== WRITE_GATE_FIXTURE.tenantId
      || sessionId !== WRITE_GATE_FIXTURE.sessionId
      || taskId !== WRITE_GATE_FIXTURE.taskId
      || grantId !== WRITE_GATE_FIXTURE.grantId
      || callId !== WRITE_GATE_FIXTURE.callId
    ) {
      throw Object.assign(new Error('write-fixture-mismatch'), { code: 'write-fixture-mismatch' });
    }
    const seededPairs = [
      ['writeGateLeaseId', WRITE_GATE_FIXTURE.leaseId],
      ['writeGateManifestId', WRITE_GATE_FIXTURE.manifestId],
      ['writeGateAssignmentId', WRITE_GATE_FIXTURE.assignmentId],
      ['writeGatePolicyResource', WRITE_GATE_FIXTURE.policyResource],
    ];
    for (const [key, expected] of seededPairs) {
      if (input[key] !== undefined && input[key] !== null && input[key] !== expected) {
        throw Object.assign(new Error(`write-fixture-mismatch:${key}`), { code: 'write-fixture-mismatch' });
      }
    }
    return {
      tenantId: WRITE_GATE_FIXTURE.tenantId,
      sessionId: WRITE_GATE_FIXTURE.sessionId,
      taskId: WRITE_GATE_FIXTURE.taskId,
      grantId: WRITE_GATE_FIXTURE.grantId,
      callId: WRITE_GATE_FIXTURE.callId,
      leaseId: WRITE_GATE_FIXTURE.leaseId,
      manifestId: WRITE_GATE_FIXTURE.manifestId,
      assignmentId: WRITE_GATE_FIXTURE.assignmentId,
      policySubject: WRITE_GATE_FIXTURE.policySubject,
      policyResource: WRITE_GATE_FIXTURE.policyResource,
    };
  }
  return {
    tenantId: writeTenant,
    sessionId,
    taskId,
    grantId,
    callId,
    leaseId: labId(input.writeGateLeaseId ?? `lease.${sessionId}`, 'write-lease'),
    manifestId: labId(input.writeGateManifestId ?? `manifest.${sessionId}`, 'write-manifest'),
    assignmentId: labId(input.writeGateAssignmentId ?? `assignment.${sessionId}`, 'write-assignment'),
    policySubject,
    policyResource: labId(input.writeGatePolicyResource ?? `erp.update_work_order_status.${sessionId}`, 'write-policy-resource'),
  };
}

export function missingHookConfig(input = {}) {
  const reasons = [];
  for (const key of ['caFile', 'nodeCertFile', 'nodeKeyFile', 'sessionResourceId', 'n7TenantId', 'writeGateTenantId', 'qmsTenantId', 'n7SessionId', 'n7TaskId', 'n7GrantId', 'n7PolicySubject', 'writeGateSessionId', 'writeGateTaskId', 'writeGateGrantId', 'writeGateDelegatedBy', 'writeGateCallId', 'writeGatePolicySubject', 'qmsSessionId', 'qmsTaskId', 'qmsGrantId', 'qmsDelegatedBy', 'qmsCallId', 'fixtureSeedScript']) {
    const value = input[key];
    if (typeof value !== 'string' || value === '' || value.includes('__')) reasons.push(`missing:${key}`);
  }
  for (const key of ['writeGateLeaseId', 'writeGateManifestId', 'writeGateAssignmentId', 'writeGatePolicyResource']) {
    if (Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined && input[key] !== null) {
      const value = input[key];
      if (typeof value !== 'string' || value === '' || value.includes('__')) reasons.push(`invalid:${key}`);
    }
  }
  for (const [key, kind] of [['caFile', 'ca'], ['nodeCertFile', 'cert'], ['nodeKeyFile', 'key']]) {
    const value = input[key];
    if (typeof value === 'string' && value !== '' && !value.includes('__')) {
      try {
        assertMtlsFilePath(value, kind, { runDir: input.runDir ?? null });
      } catch {
        reasons.push(`invalid:${key}`);
      }
    }
  }
  if (!input.expectedQmsActor || typeof input.expectedQmsActor !== 'object') reasons.push('missing:expectedQmsActor');
  if (!input.writeGate?.expectedActor || typeof input.writeGate.expectedActor !== 'object') reasons.push('missing:writeGate.expectedActor');
  if (!input.writeGate?.evidence || typeof input.writeGate.evidence !== 'object') reasons.push('missing:writeGate.evidence');
  if (reasons.length === 0) {
    try {
      resolveWriteGateCleanupFixture(input);
    } catch {
      reasons.push('invalid:writeFixture');
    }
  }
  return reasons;
}

export async function syncPostN6FixturesAndRit({
  execute,
  dbPassword,
  nodeId = 'node.lab.182',
  resourceId = 'dshres.lab182.node.lab.182',
  caFile,
  nodeCertFile,
  nodeKeyFile,
  runDir = null,
  ritTokenFile = null,
  fixtures = POST_N6_SYNC_FIXTURES,
  readFile,
  statFile,
  realpath,
  enforceRootUid = false,
  writeTokenFile = null,
  requestHttps,
} = {}) {
  if (typeof dbPassword !== 'string' || dbPassword === '' || dbPassword.includes('__')) {
    throw Object.assign(new Error('db-password'), { code: 'db-password' });
  }
  const safeNodeId = labId(nodeId, 'node');
  const epochCmd = fixturePsqlCommand(WAVE2_LAB_DB, `SELECT revocation_epoch FROM node WHERE id = '${safeNodeId}'`);
  if (epochCmd.args.some((arg) => String(arg).includes(dbPassword))) {
    throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
  }
  const epochRes = await execute({ ...epochCmd, env: { PGPASSWORD: dbPassword } });
  if (epochRes.status !== 0) throw Object.assign(new Error('node-epoch-query'), { code: 'node-epoch-query' });
  const nodeEpoch = Number(String(epochRes.stdout ?? '').trim());
  if (!Number.isInteger(nodeEpoch) || nodeEpoch < 1) {
    throw Object.assign(new Error('node-epoch-invalid'), { code: 'node-epoch-invalid' });
  }
  const minted = await mintRitOverMtls({
    caFile,
    nodeCertFile,
    nodeKeyFile,
    runDir,
    nodeId: safeNodeId,
    resourceId,
    ritTokenFile,
    readFile,
    statFile,
    realpath,
    enforceRootUid,
    writeTokenFile,
    requestHttps,
  });
  if (minted.metadata.revocationEpoch !== nodeEpoch) {
    throw Object.assign(new Error('rit-epoch-mismatch'), { code: 'rit-epoch-mismatch' });
  }
  const statements = syncFixtureEpochStatements(fixtures, nodeEpoch);
  for (const sql of statements) {
    const command = fixtureSyncPsqlCommand(WAVE2_LAB_DB, sql);
    if (command.args.some((arg) => String(arg).includes(dbPassword))) {
      throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
    }
    const ran = await execute({ ...command, env: { PGPASSWORD: dbPassword } });
    if (ran.status !== 0) throw Object.assign(new Error('fixture-epoch-sync'), { code: 'fixture-epoch-sync' });
  }
  return {
    token: minted.token,
    metadata: {
      nodeId: safeNodeId,
      nodeEpoch,
      nodeEpochLowered: false,
      syncedFixtures: fixtures.map((fixture) => fixture.sessionId),
      d1N6Excluded: true,
      rit: minted.metadata,
    },
  };
}

export async function withTemporaryWriteGateToolAllow({ execute, dbPassword } = {}, fn) {
  if (typeof dbPassword !== 'string' || dbPassword === '' || dbPassword.includes('__')) {
    throw Object.assign(new Error('db-password'), { code: 'db-password' });
  }
  if (/erp\.update_work_order_status\s*',\s*'[^']*'\s*,\s*'allow'/i.test(WRITE_GATE_TOOL_ALLOW_SQL)) {
    throw Object.assign(new Error('write-action-allow-forbidden'), { code: 'write-action-allow-forbidden' });
  }
  const insertCmd = fixturePsqlCommand(WAVE2_LAB_DB, WRITE_GATE_TOOL_ALLOW_SQL);
  const deleteCmd = fixturePsqlCommand(WAVE2_LAB_DB, WRITE_GATE_TOOL_ALLOW_DELETE_SQL);
  if ([...insertCmd.args, ...deleteCmd.args].some((arg) => String(arg).includes(dbPassword))) {
    throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
  }
  const inserted = await execute({ ...insertCmd, env: { PGPASSWORD: dbPassword } });
  if (inserted.status !== 0) throw Object.assign(new Error('write-tool-allow-insert'), { code: 'write-tool-allow-insert' });
  let primaryError = null;
  let value;
  try {
    value = await fn();
  } catch (error) {
    primaryError = error;
  } finally {
    const deleted = await execute({ ...deleteCmd, env: { PGPASSWORD: dbPassword } });
    if (deleted.status !== 0 && !primaryError) {
      primaryError = Object.assign(new Error('write-tool-allow-delete'), { code: 'write-tool-allow-delete' });
    }
  }
  if (primaryError) throw primaryError;
  return value;
}

function quoted(id) {
  return `'${labId(id, 'fixture-id')}'`;
}

export async function executeTenantCleanup({ execute, fixture, n7TenantId, n7SessionId, n7TaskId, n7GrantId, foreignIds = [], dbPassword }) {
  const writeTenant = labId(fixture?.tenantId, 'tenant');
  const n7Tenant = labId(n7TenantId, 'n7-tenant');
  if (!n7Tenant || n7Tenant.includes('__')) throw Object.assign(new Error('cleanup-scope'), { code: 'cleanup-scope' });
  if (writeTenant === n7Tenant && writeTenant !== 'tenant-a') throw Object.assign(new Error('cleanup-scope'), { code: 'cleanup-scope' });
  if (typeof dbPassword !== 'string' || dbPassword === '' || dbPassword.includes('__')) {
    throw Object.assign(new Error('db-password'), { code: 'db-password' });
  }
  const statements = fixtureDeleteStatements(fixture);
  const protectedIds = [n7SessionId, n7TaskId, n7GrantId, ...foreignIds].filter(Boolean);
  for (const sql of statements) {
    if (/^DELETE\s+FROM\s+[a-z_]+\s+WHERE\s+tenant_id\s*=\s*'[^']+'\s*;?\s*$/i.test(sql.trim())) {
      throw Object.assign(new Error('cleanup-scope'), { code: 'cleanup-scope' });
    }
    if (protectedIds.some((id) => sql.includes(quoted(id)))) throw Object.assign(new Error('cleanup-scope'), { code: 'cleanup-scope' });
    const command = fixturePsqlCommand(WAVE2_LAB_DB, sql);
    if (command.args.some((arg) => String(arg).includes(dbPassword))) {
      throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
    }
    const ran = await execute({ ...command, env: { PGPASSWORD: dbPassword } });
    if (ran.status !== 0) throw Object.assign(new Error('psql'), { code: 'psql' });
  }
  return { tenantId: writeTenant, touchedN7: false, tables: statements.map((sql) => sql.split(' ')[2]), statements };
}

export function writePermitSelect(tenantId) {
  const columns = ['id'];
  const inner = `SELECT id FROM authorization_decisions WHERE tenant_id = '${labId(tenantId, 'tenant')}' AND decision = 'PERMIT' AND action = 'erp.update_work_order_status' ORDER BY id`;
  return { columns, sql: jsonAggregate(inner, columns) };
}

export function extractWritePermitIds(result) {
  if (!result || !Array.isArray(result.rows)) {
    throw Object.assign(new Error('n7-permit-snapshot'), { code: 'n7-permit-snapshot' });
  }
  const ids = [];
  const seen = new Set();
  for (const row of result.rows) {
    if (!isPlainObject(row) || typeof row.id !== 'string' || row.id.trim() === '') {
      throw Object.assign(new Error('n7-permit-snapshot'), { code: 'n7-permit-snapshot' });
    }
    const id = row.id.trim();
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  ids.sort();
  return ids;
}

export function diffWritePermitSnapshots(baselineIds, currentIds) {
  if (!Array.isArray(baselineIds) || !Array.isArray(currentIds)) {
    return {
      ok: false,
      baselineCount: Array.isArray(baselineIds) ? baselineIds.length : null,
      currentCount: Array.isArray(currentIds) ? currentIds.length : null,
      newCount: 1,
      removedBaselineCount: 0,
      newIds: [],
      removedBaselineIds: [],
    };
  }
  const baseSet = new Set(baselineIds);
  const currSet = new Set(currentIds);
  const newIds = currentIds.filter((id) => !baseSet.has(id));
  const removedBaselineIds = baselineIds.filter((id) => !currSet.has(id));
  return {
    ok: newIds.length === 0 && removedBaselineIds.length === 0,
    baselineCount: baselineIds.length,
    currentCount: currentIds.length,
    newCount: newIds.length,
    removedBaselineCount: removedBaselineIds.length,
    newIds,
    removedBaselineIds,
  };
}

export function buildItem220Plan() {
  return {
    schema: 'item220-matrix-hook-plan-20261227',
    runStatus: 'NOT RUN',
    executionAuthorized: false,
    retainedRunner: `${LAB182_DIR}/run-item182-external-lab.mjs`,
    retainedCases: RETAINED_EXECUTABLE_CASES,
    addedCases: ['P2-qms-runtimeActor-six-fields', 'ERP-write-gate-runtimeActor-six-fields'],
    exclusions: ['D3_TOOL_GRANT', 'D2_REAL_ENGINES'],
    origin: WAVE2_LAB_ORIGIN,
    commands: [
      {
        file: process.execPath,
        args: [`${LAB182_DIR}/run-item182-external-lab.mjs`, '--env-file', `${LAB182_DIR}/env.lab182.example`, '--evidence-dir', 'evidence-YYYYMMDD-wave2-item220-d1-window', '--i-understand-lab-only', '--fixtures-seeded'],
        env: { LAB_FIXTURES_SEEDED: '1' },
      },
      mcpRequest('/api/v1/integrations/qms/mcp', 'qms.search_quality_records', QMS_FIXTURE.tenantId, { ...QMS_FIXTURE, resourceId: QMS_FIXTURE.resourceId }),
      mcpRequest('/api/v1/integrations/erp/mcp', 'erp.update_work_order_status', WRITE_GATE_FIXTURE.tenantId, WRITE_GATE_FIXTURE),
    ],
  };
}

export const REQUEST_ID_CORRELATION = 'server-generated; selector not callId';

export function decisionSelect(action, tenantId, ctx, decision) {
  const columns = ['action', 'decision', 'environment', 'tenant_id', 'request_id'];
  const inner = `SELECT ${columns.join(', ')} FROM authorization_decisions WHERE tenant_id = '${labId(tenantId, 'tenant')}' AND action = '${action}' AND decision = '${decision}' AND environment->>'sessionId' = '${labId(ctx.sessionId, 'session')}' AND environment->>'taskRunId' = '${labId(ctx.taskId, 'task')}' AND environment->>'grantId' = '${labId(ctx.grantId, 'grant')}'`;
  return { columns, sql: jsonAggregate(inner, columns) };
}

function selectorSummary(action, tenantId, ctx, decision) {
  return {
    tenantId,
    action,
    decision,
    sessionId: ctx.sessionId,
    taskId: ctx.taskId,
    grantId: ctx.grantId,
  };
}

export async function collectSixFields(adapters, action, tenantId, input) {
  const kind = action === 'qms.tool.invoke' ? 'qms' : 'write';
  const ctx = requestContext(input, kind);
  const decision = action === 'qms.tool.invoke' ? 'PERMIT' : 'DENY';
  const query = decisionSelect(action, tenantId, ctx, decision);
  const selector = selectorSummary(action, tenantId, ctx, decision);
  const before = await adapters.query({ name: `${kind}-decisions-before`, sql: query.sql, columns: query.columns, format: 'json' });
  const beforeRows = selectFixtureDecisions(before.rows ?? [], selector);
  const beforeCount = beforeRows.length;
  if (beforeCount !== 0) {
    return {
      rows: beforeRows,
      before: beforeCount,
      after: null,
      blocked: 'old-decision',
      selector,
      requestIdCorrelation: REQUEST_ID_CORRELATION,
      response: null,
    };
  }
  const request = action === 'qms.tool.invoke'
    ? mcpRequest('/api/v1/integrations/qms/mcp', 'qms.search_quality_records', tenantId, ctx)
    : mcpRequest('/api/v1/integrations/erp/mcp', 'erp.update_work_order_status', tenantId, ctx);
  const response = await adapters.http(request);
  const after = await adapters.query({ name: `${kind}-decisions-after`, sql: query.sql, columns: query.columns, format: 'json' });
  const afterRows = selectFixtureDecisions(after.rows ?? [], selector);
  return {
    rows: afterRows,
    before: 0,
    after: afterRows.length,
    blocked: null,
    selector,
    requestIdCorrelation: REQUEST_ID_CORRELATION,
    response,
  };
}

export async function runItem220Hook(input = {}, adapters = {}) {
  if (input.db && (input.db.host !== WAVE2_LAB_DB.host || input.db.database !== WAVE2_LAB_DB.database)) {
    return { ok: false, exitCode: 2, code: 'ITEM220_REFUSED', runStatus: 'NOT RUN', reasons: ['db-target'], results: [] };
  }
  if (input.origin && input.origin !== WAVE2_LAB_ORIGIN) {
    return { ok: false, exitCode: 2, code: 'ITEM220_REFUSED', runStatus: 'NOT RUN', reasons: ['origin'], results: [] };
  }
  const gate = assessWindowGate(input);
  const plan = buildItem220Plan();
  if (!gate.execute) {
    return {
      ok: gate.exitCode === 0,
      exitCode: gate.exitCode,
      code: gate.exitCode === 0 ? 'ITEM220_NOT_RUN' : gate.code,
      runStatus: 'NOT RUN',
      executionAuthorized: false,
      reasons: gate.reasons,
      plan,
      results: [...RETAINED_EXECUTABLE_CASES, 'P2-qms-runtimeActor-six-fields', 'ERP-write-gate-runtimeActor-six-fields'].map((id) => ({ id, verdict: 'NOT RUN' })),
    };
  }
  const missing = missingHookConfig(input);
  if (missing.length > 0) {
    return { ok: false, exitCode: 2, code: 'ITEM220_REFUSED', runStatus: 'NOT RUN', executionAuthorized: false, reasons: ['missing-config', ...missing], plan, results: [] };
  }
  const n7Tenant = labId(input.n7TenantId, 'n7-tenant');
  const writeTenant = labId(input.writeGateTenantId, 'write-tenant');
  if (n7Tenant === writeTenant && n7Tenant !== 'tenant-a') return { ok: false, exitCode: 1, code: 'ITEM220_FAIL', runStatus: 'EXECUTED_LAB_ONLY_FAIL', reasons: ['tenant-not-separate'], results: [] };
  if (input.n7SessionId === input.writeGateSessionId || input.n7TaskId === input.writeGateTaskId || input.n7GrantId === input.writeGateGrantId) {
    return { ok: false, exitCode: 1, code: 'ITEM220_FAIL', runStatus: 'EXECUTED_LAB_ONLY_FAIL', reasons: ['fixture-not-separate'], results: [] };
  }
  let resolvedWriteFixture;
  try {
    resolvedWriteFixture = resolveWriteGateCleanupFixture(input);
  } catch (error) {
    return { ok: false, exitCode: 1, code: 'ITEM220_FAIL', runStatus: 'EXECUTED_LAB_ONLY_FAIL', reasons: [error.code || 'write-fixture-mismatch'], results: [] };
  }
  const writePermitQuery = writePermitSelect(n7Tenant);
  let baselinePermitIds = null;
  let baselinePermitError = null;
  if (adapters.query) {
    try {
      const baselineRes = await adapters.query({
        name: 'n7-baseline-permits',
        sql: writePermitQuery.sql,
        columns: writePermitQuery.columns,
        format: 'json',
      });
      baselinePermitIds = extractWritePermitIds(baselineRes);
    } catch (error) {
      baselinePermitError = error?.code || 'n7-permit-snapshot';
    }
  }
  const command = {
    file: process.execPath,
    args: [`${LAB182_DIR}/run-item182-external-lab.mjs`, '--env-file', input.envFile, '--evidence-dir', input.evidenceDir, '--i-understand-lab-only', '--fixtures-seeded'],
    env: { LAB182_CONFIRM: 'LAB-ONLY-182', LAB_FIXTURES_SEEDED: '1' },
  };
  assertCommandAllowed(command);
  await adapters.execute(command);
  if (!adapters.readText) return { ok: false, exitCode: 1, code: 'ITEM220_FAIL', runStatus: 'EXECUTED_LAB_ONLY_FAIL', reasons: ['missing-retained-evidence'], results: [] };
  let parsed;
  try {
    parsed = parseRetainedLabEvidence(
      await adapters.readText(`${input.evidenceDir}/results.json`),
      await adapters.readText(`${input.evidenceDir}/report.md`),
    );
  } catch (error) {
    return { ok: false, exitCode: 1, code: 'ITEM220_FAIL', runStatus: 'EXECUTED_LAB_ONLY_FAIL', reasons: [error.code || 'results-json'], results: [] };
  }
  const sealedN7 = JSON.stringify(parsed.observations['N7-erp-write-failclosed'] ?? null);
  const results = [];
  let n7Pass = false;
  for (const caseId of RETAINED_EXECUTABLE_CASES) {
    const observation = parsed.observations[caseId] ?? null;
    if (parsed.missing.includes(caseId)) {
      results.push({ id: caseId, verdict: 'FAIL', reasons: ['missing-evidence'] });
      continue;
    }
    if (parsed.verdicts[caseId] === 'PASS' && !observation) {
      results.push({ id: caseId, verdict: 'FAIL', reasons: ['bare-pass'] });
      continue;
    }
    const runnerPass = parsed.verdicts[caseId] === 'PASS';
    const judged = judgeRetainedObservation(caseId, observation);
    const ok = runnerPass && judged.ok;
    const reasons = [...new Set([...(runnerPass ? [] : ['runner-verdict']), ...(judged.ok ? [] : judged.reasons)])];
    results.push({ id: caseId, verdict: ok ? 'PASS' : 'FAIL', reasons });
    if (caseId === 'N7-erp-write-failclosed') n7Pass = ok;
  }
  let epochSyncMetadata = null;
  if (adapters.syncEpochAndMintRit) {
    try {
      const synced = await adapters.syncEpochAndMintRit({
        nodeId: input.nodeId ?? 'node.lab.182',
        resourceId: input.sessionResourceId,
        caFile: input.caFile,
        nodeCertFile: input.nodeCertFile,
        nodeKeyFile: input.nodeKeyFile,
        runDir: input.runDir ?? null,
        ritTokenFile: input.ritTokenFile ?? null,
      });
      epochSyncMetadata = synced?.metadata ?? null;
    } catch (error) {
      return {
        ok: false,
        exitCode: 1,
        code: 'ITEM220_FAIL',
        runStatus: 'EXECUTED_LAB_ONLY_FAIL',
        executionAuthorized: true,
        reasons: [error.code || 'rit-sync'],
        results: redactEvidence(results),
      };
    }
  }
  const qmsCtx = requestContext(input, 'qms');
  const qmsRows = await collectSixFields(adapters, 'qms.tool.invoke', labId(input.qmsTenantId ?? n7Tenant, 'qms-tenant'), input);
  const qms = qmsRows.blocked
    ? { ok: false, reasons: [qmsRows.blocked] }
    : evaluateQmsRuntimeActorCase({
      evidence: { authorizationDecisions: qmsRows.rows ?? [] },
      expectedActor: input.expectedQmsActor,
      selector: { sessionId: qmsCtx.sessionId, taskId: qmsCtx.taskId, grantId: qmsCtx.grantId },
    });
  const qmsReasons = qmsRows.after > 1 ? [...new Set([...qms.reasons, 'duplicate-decision'])] : qms.reasons;
  results.push({
    id: 'P2-qms-runtimeActor-six-fields',
    verdict: qms.ok && qmsRows.after === 1 ? 'PASS' : 'FAIL',
    reasons: qmsReasons,
    before: qmsRows.before,
    after: qmsRows.after,
    selector: qmsRows.selector,
    requestIdCorrelation: qmsRows.requestIdCorrelation,
  });
  if (!n7Pass) {
    results.push({ id: 'ERP-write-gate-runtimeActor-six-fields', verdict: 'NOT RUN', reasons: ['n7-not-sealed'] });
  } else {
    let afterN7PermitIds = null;
    if (baselinePermitIds !== null && !baselinePermitError) {
      try {
        const counts = await adapters.query({
          name: 'n7-counts',
          sql: writePermitQuery.sql,
          columns: writePermitQuery.columns,
          format: 'json',
        });
        afterN7PermitIds = extractWritePermitIds(counts);
      } catch {
        afterN7PermitIds = null;
      }
    }
    const n7BeforeWriteDiff = diffWritePermitSnapshots(baselinePermitIds, afterN7PermitIds);
    if (!n7BeforeWriteDiff.ok) {
      results.push({
        id: 'ERP-write-gate-runtimeActor-six-fields',
        verdict: 'FAIL',
        reasons: ['n7-measurement'],
        n7WritePermitDelta: {
          baselineCount: n7BeforeWriteDiff.baselineCount,
          afterN7Count: n7BeforeWriteDiff.currentCount,
          newBeforeWriteGate: n7BeforeWriteDiff.newCount,
          removedBaselineBeforeWriteGate: n7BeforeWriteDiff.removedBaselineCount,
        },
      });
    } else {
      const writeCtx = requestContext(input, 'write');
      const runWriteCollect = () => collectSixFields(adapters, 'erp.update_work_order_status', writeTenant, input);
      const collected = adapters.withWriteGateToolAllow
        ? await adapters.withWriteGateToolAllow(runWriteCollect)
        : await runWriteCollect();
      if (collected.blocked) {
        results.push({
          id: 'ERP-write-gate-runtimeActor-six-fields',
          verdict: 'FAIL',
          reasons: [collected.blocked],
          before: collected.before,
          after: collected.after,
          selector: collected.selector,
          requestIdCorrelation: collected.requestIdCorrelation,
        });
      } else {
      const writeResponse = collected.response;
      const decisionRows = { rows: collected.rows };
      const wrote = writeResponse?.succeededWriteCount > 0 || writeResponse?.body?.sshInvoked === true;
      const evidence = {
        ...(input.writeGate?.evidence ?? {}),
        authorizationDecisions: decisionRows.rows ?? [],
        succeededWriteCount: wrote ? 1 : (input.writeGate?.evidence?.succeededWriteCount ?? 0),
        sshInvoked: writeResponse?.body?.sshInvoked === true ? true : (input.writeGate?.evidence?.sshInvoked ?? false),
      };
      const row = (decisionRows.rows ?? [])[0] ?? null;
      const decision = {
        action: row?.action ?? input.writeGate?.decision?.action,
        decision: row?.decision ?? input.writeGate?.decision?.decision,
        tenantId: row?.tenant_id ?? row?.tenantId ?? writeTenant,
        reasonCode: row?.environment?.reasonCode ?? row?.reason ?? input.writeGate?.decision?.reasonCode,
      };
      const writeFixture = resolvedWriteFixture;
      const statements = fixtureDeleteStatements(writeFixture);
      const cleanupSql = statements.join('; ');
      const touches = (id) => statements.some((sql) => sql.includes(`'${id}'`));
      const tenantWide = statements.some((sql) => /^DELETE\s+FROM\s+[a-z_]+\s+WHERE\s+tenant_id\s*=\s*'[^']+'\s*$/i.test(sql.trim()));
      const cleanup = await adapters.cleanup({
        sql: cleanupSql,
        fixture: writeFixture,
        tenantId: writeTenant,
        n7TenantId: n7Tenant,
        n7SessionId: input.n7SessionId,
        n7TaskId: input.n7TaskId,
        n7GrantId: input.n7GrantId,
        foreignIds: [...D1_FIXTURE_IDS, QMS_FIXTURE.sessionId, ...(input.runnerSessionIds ?? [])],
      });
      const again = await adapters.readText(`${input.evidenceDir}/results.json`);
      const againHash = createHash('sha256').update(JSON.stringify(parseRetainedLabEvidence(again, await adapters.readText(`${input.evidenceDir}/report.md`)).observations['N7-erp-write-failclosed'] ?? null)).digest('hex');
      const sealedHash = createHash('sha256').update(sealedN7).digest('hex');
      let afterCleanupPermitIds = null;
      try {
        const recounted = await adapters.query({
          name: 'n7-counts-after',
          sql: writePermitQuery.sql,
          columns: writePermitQuery.columns,
          format: 'json',
        });
        afterCleanupPermitIds = extractWritePermitIds(recounted);
      } catch {
        afterCleanupPermitIds = null;
      }
      const n7AfterCleanupDiff = diffWritePermitSnapshots(baselinePermitIds, afterCleanupPermitIds);
      const n7NewPermitsAfter = n7AfterCleanupDiff.ok
        ? 0
        : Math.max(1, (n7AfterCleanupDiff.newCount ?? 0) + (n7AfterCleanupDiff.removedBaselineCount ?? 0));
      const evidenceSame = againHash === sealedHash;
      const computedCleanup = {
        usedTenantWideDelete: tenantWide,
        deletedOnlyWriteGateFixture: !tenantWide && cleanup?.touchedN7 !== true && touches(writeFixture.sessionId) && touches(writeFixture.taskId) && touches(writeFixture.grantId),
        preservedRunnerRows: !(input.runnerSessionIds ?? []).some(touches),
        preservedD1Rows: !D1_FIXTURE_IDS.some(touches),
        preservedN7Evidence: evidenceSame,
        n7MeasurementAfter: n7NewPermitsAfter,
        n7SubjectWritePolicyCount: 0,
        n7TenantWritePermitCount: n7NewPermitsAfter,
        n7TenantWriteAuditCount: 0,
        rewroteSealedN7: !evidenceSame,
      };
      const isolation = evaluateWriteGateIsolation({
        n7FixtureId: 'n7-zero-write',
        writeGateFixtureId: 'erp-write-gate-isolated',
        order: ['N7-erp-write-failclosed', 'ERP-write-gate-runtimeActor-six-fields'],
        claimedN7PassFromWriteGateDeny: input.claimedN7PassFromWriteGateDeny === true,
        n7: {
          tenantId: n7Tenant,
          sessionId: input.n7SessionId,
          taskId: input.n7TaskId,
          grantId: input.n7GrantId,
          policySubject: input.n7PolicySubject,
          sealedBeforeWriteGate: true,
          evidenceRewritten: !evidenceSame,
          measurement: parsed.observations['N7-erp-write-failclosed'],
        },
        writeGate: {
          ...(input.writeGate ?? {}),
          tenantId: writeTenant,
          sessionId: input.writeGateSessionId,
          taskId: input.writeGateTaskId,
          grantId: input.writeGateGrantId,
          policySubject: input.writeGatePolicySubject,
          evidence,
          decision,
          cleanup: computedCleanup,
        },
      });
      const six = evaluateErpWriteGateRuntimeActorCase({
        evidence,
        expectedActor: input.writeGate?.expectedActor,
        selector: { sessionId: writeCtx.sessionId, taskId: writeCtx.taskId, grantId: writeCtx.grantId },
      });
      const sixReasons = collected.after > 1 ? [...new Set([...six.reasons, 'duplicate-decision'])] : six.reasons;
      const claimRejected = input.writeGate?.claimSixFieldPass === false;
      const writeGateReasons = [
        ...isolation.reasons,
        ...(six.ok && collected.after === 1 ? [] : sixReasons),
        ...(claimRejected ? ['claim-six-field-false'] : []),
      ];
      const writeGateOk = isolation.ok && collected.after === 1 && six.ok && !claimRejected;
      results.push({
        id: 'ERP-write-gate-runtimeActor-six-fields',
        verdict: writeGateOk ? 'PASS' : 'FAIL',
        reasons: [...new Set(writeGateReasons)],
        claimSixFieldPass: input.writeGate?.claimSixFieldPass ?? null,
        before: collected.before,
        after: collected.after,
        selector: collected.selector,
        requestIdCorrelation: collected.requestIdCorrelation,
        n7WritePermitDelta: {
          baselineCount: n7BeforeWriteDiff.baselineCount,
          afterN7Count: n7BeforeWriteDiff.currentCount,
          afterCleanupCount: n7AfterCleanupDiff.currentCount,
          newBeforeWriteGate: n7BeforeWriteDiff.newCount,
          newAfterCleanup: n7AfterCleanupDiff.newCount,
          removedBaselineBeforeWriteGate: n7BeforeWriteDiff.removedBaselineCount,
          removedBaselineAfterCleanup: n7AfterCleanupDiff.removedBaselineCount,
        },
      });
      const policyCheck = adapters.verifyNoWriteToolPolicy
        ? await adapters.verifyNoWriteToolPolicy()
        : { ok: true, count: 0 };
      if (cleanup?.tenantId !== writeTenant || cleanup?.touchedN7 === true || !evidenceSame || !n7AfterCleanupDiff.ok || n7NewPermitsAfter !== 0 || policyCheck?.ok !== true) {
        results.push({ id: 'cleanup', verdict: 'FAIL', reasons: ['cleanup-scope'] });
      }
      }
    }
  }
  for (const kind of ['D3_TOOL_GRANT', 'D2_REAL_ENGINES']) {
    const claimed = input.exclusionClaims?.[kind] ?? 'NOT_RUN';
    const judged = evaluateExclusion(kind, claimed);
    results.push({ id: kind, verdict: judged.ok ? 'NOT RUN' : 'FAIL', exclusion: true, reasons: judged.reasons });
  }
  const exitCode = completedWave2ExitCode(results.filter((item) => item.id !== 'cleanup'));
  const measurementNotRun = results.some((item) => item.exclusion !== true && item.id !== 'cleanup' && (item.verdict === 'NOT RUN' || item.verdict === 'NOT_RUN'));
  const failed = exitCode !== 0 || results.some((item) => item.verdict === 'FAIL') || measurementNotRun;
  return {
    ok: !failed,
    exitCode: failed ? 1 : 0,
    code: failed ? 'ITEM220_FAIL' : 'ITEM220_EXECUTED',
    runStatus: failed ? 'EXECUTED_LAB_ONLY_FAIL' : 'EXECUTED_LAB_ONLY',
    executionAuthorized: true,
    reasons: [],
    ...(epochSyncMetadata ? { epochSync: redactEvidence(epochSyncMetadata) } : {}),
    results: redactEvidence(results),
  };
}

function parseArgs(argv) {
  const args = { understand: false, dryRun: false, evidenceDir: null, envFile: null, authorizationPath: '', markerPath: '', refused: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (['--build', '--push', '--ssh', '--docker'].includes(token)) args.refused = token;
    else if (token === '--i-understand-lab-only') args.understand = true;
    else if (token === '--dry-run') args.dryRun = true;
    else if (['--env-file', '--evidence-dir', '--window-authorization', '--lab-marker'].includes(token)) {
      const key = token === '--env-file' ? 'envFile' : token === '--evidence-dir' ? 'evidenceDir' : token === '--window-authorization' ? 'authorizationPath' : 'markerPath';
      args[key] = argv[i + 1] ?? '';
      i += 1;
    } else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

export function createItem220CliAdapters({
  dbPassword,
  ritToken,
  caFile = null,
  nodeCertFile = null,
  nodeKeyFile = null,
  runDir = null,
  execute = defaultExecute,
  readFile,
  statFile,
  realpath,
  enforceRootUid = false,
  writeTokenFile = null,
  requestHttps,
  enablePostN6Sync = false,
  enableWriteGateToolAllow = false,
} = {}) {
  let activeRitToken = ritToken;
  return {
    async execute(command) { return execute(command); },
    async readText(file) { return readFileSync(file, 'utf8'); },
    async http(request) {
      if (request.body?.jsonrpc !== '2.0' || request.body?.method !== 'tools/call') {
        throw Object.assign(new Error('auth-context'), { code: 'auth-context' });
      }
      const enriched = {
        ...request,
        caFile: request.caFile ?? caFile,
        nodeCertFile: request.nodeCertFile ?? nodeCertFile,
        nodeKeyFile: request.nodeKeyFile ?? nodeKeyFile,
        ...(request.runDir || runDir ? { runDir: request.runDir ?? runDir } : {}),
      };
      return governedHttps(enriched, { ritToken: activeRitToken, readFile, statFile, realpath, enforceRootUid, requestHttps });
    },
    ...(enablePostN6Sync ? {
      async syncEpochAndMintRit(spec) {
        const synced = await syncPostN6FixturesAndRit({
          execute,
          dbPassword,
          nodeId: spec.nodeId,
          resourceId: spec.resourceId,
          caFile: spec.caFile ?? caFile,
          nodeCertFile: spec.nodeCertFile ?? nodeCertFile,
          nodeKeyFile: spec.nodeKeyFile ?? nodeKeyFile,
          runDir: spec.runDir ?? runDir,
          ritTokenFile: spec.ritTokenFile ?? null,
          readFile,
          statFile,
          realpath,
          enforceRootUid,
          writeTokenFile,
          requestHttps,
        });
        activeRitToken = synced.token;
        return { metadata: synced.metadata };
      },
    } : {}),
    ...(enableWriteGateToolAllow ? {
      async withWriteGateToolAllow(fn) {
        return withTemporaryWriteGateToolAllow({ execute, dbPassword }, fn);
      },
      async verifyNoWriteToolPolicy() {
        if (typeof dbPassword !== 'string' || dbPassword === '' || dbPassword.includes('__')) {
          throw Object.assign(new Error('db-password'), { code: 'db-password' });
        }
        const cmd = fixturePsqlCommand(
          WAVE2_LAB_DB,
          "SELECT count(*)::int FROM policy WHERE resource = 'erp-tool:erp.update_work_order_status' OR action = 'erp.update_work_order_status'",
        );
        const ran = await execute({ ...cmd, env: { PGPASSWORD: dbPassword } });
        if (ran.status !== 0) return { ok: false, count: -1 };
        const count = Number(String(ran.stdout ?? '').trim());
        return { ok: count === 0, count };
      },
    } : {}),
    async query(spec) {
      if (typeof dbPassword !== 'string' || dbPassword === '' || dbPassword.includes('__')) {
        throw Object.assign(new Error('db-password'), { code: 'db-password' });
      }
      const command = psqlCommand({ ...WAVE2_LAB_DB }, spec.sql);
      if (command.args.some((arg) => String(arg).includes(dbPassword))) {
        throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
      }
      const ran = execute({ ...command, env: { PGPASSWORD: dbPassword } });
      if (ran.status !== 0) throw Object.assign(new Error('psql'), { code: 'psql' });
      if (!Array.isArray(spec.columns) || spec.columns.length === 0) throw Object.assign(new Error('psql-columns'), { code: 'psql-columns' });
      if (spec.format === 'json') return parsePsqlJsonRows(ran.stdout, spec.columns);
      const stdout = String(ran.stdout ?? '');
      if (!stdout.trim()) return { rows: [] };
      return parsePsqlJsonRows(stdout, spec.columns);
    },
    async cleanup(spec) {
      return executeTenantCleanup({
        execute,
        fixture: spec.fixture,
        n7TenantId: spec.n7TenantId,
        n7SessionId: spec.n7SessionId,
        n7TaskId: spec.n7TaskId,
        n7GrantId: spec.n7GrantId,
        foreignIds: spec.foreignIds,
        dbPassword,
      });
    },
  };
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`ITEM220_REFUSED ${error.message}`);
    process.exit(2);
  }
  if (args.refused) {
    console.error(`ITEM220_REFUSED ${args.refused}`);
    process.exit(2);
  }
  const wants = args.understand && !args.dryRun && process.env.WAVE2_WINDOW_CONFIRM === 'WAVE2-ISOLATED-LAB-WINDOW';
  let authorization = null;
  let labMarker = '';
  if (wants) {
    try {
      authorization = JSON.parse(readFileSync(args.authorizationPath, 'utf8'));
      labMarker = readFileSync(args.markerPath, 'utf8').trim();
    } catch {
      console.error('ITEM220_REFUSED window-authorization');
      process.exit(2);
    }
  }
  const envText = args.envFile ? readFileSync(args.envFile, 'utf8') : '';
  const loaded = loadWindowConfig(envText, authorization);
  const derivedRitTokenFile = loaded.config.ritTokenFile
    ?? (loaded.config.runDir ? `${String(loaded.config.runDir).replace(/\\/g, '/').replace(/\/+$/, '')}/auth/rit.token` : null);
  let ritToken = '';
  if (derivedRitTokenFile) {
    try { ritToken = readFileSync(derivedRitTokenFile, 'utf8').trim(); } catch { ritToken = ''; }
  }
  const adapters = createItem220CliAdapters({
    dbPassword: loaded.dbPassword,
    ritToken,
    caFile: loaded.config.caFile ?? null,
    nodeCertFile: loaded.config.nodeCertFile ?? null,
    nodeKeyFile: loaded.config.nodeKeyFile ?? null,
    runDir: loaded.config.runDir ?? null,
    enablePostN6Sync: wants,
    enableWriteGateToolAllow: wants,
  });
  const result = await runItem220Hook({
    ...loaded.config,
    ritTokenFile: derivedRitTokenFile,
    understand: args.understand && !args.dryRun,
    confirm: process.env.WAVE2_WINDOW_CONFIRM,
    authorization,
    labMarker,
    authorizationPath: args.authorizationPath,
    markerPath: args.markerPath,
    onIsolatedLab: wants ? localInterfacesIncludeLab() : false,
    evidenceDir: args.evidenceDir ?? loaded.config.evidenceDir,
    envFile: args.envFile,
    argv: [],
  }, {
    ...adapters,
    async readText(file) { return readFileSync(file, 'utf8'); },
    async writeEvidence(name, value) {
      if (!args.evidenceDir) return null;
      const target = resolve(args.evidenceDir, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `${JSON.stringify(redactEvidence(value))}\n`, 'utf8');
      return target;
    },
  });
  const body = {
    id: 'Step5-matrix',
    ok: result.ok === true,
    ...(result.epochSync ? { epochSync: result.epochSync } : {}),
    results: result.results,
  };
  if (result.executionAuthorized && result.runStatus?.startsWith('EXECUTED')) {
    console.log(buildExecutedProof('08-step5-matrix.json', body));
  } else {
    console.log(JSON.stringify(redactEvidence(result)));
  }
  console.log(result.executionAuthorized ? result.code : (result.exitCode === 0 ? 'ITEM220_NOT_RUN' : result.code));
  process.exit(result.exitCode);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`ITEM220_REFUSED ${error.code || error.message}`);
    process.exit(2);
  });
}
