// Offline verdict helpers for the item 182 executable matrix.
// The runner calls these with live evidence. Unit tests call them with fixtures.
// They do not open sockets, start Docker, or read secrets.

export const RUNTIME_ACTOR_SIX_FIELDS = Object.freeze([
  'runtimeIdentity', 'tenantId', 'sessionId', 'taskId', 'grantId', 'delegatedBy',
]);

export function hasCompleteRuntimeActor(decisionRow) {
  const actor = decisionRow?.environment?.runtimeActor;
  return Boolean(actor)
    && typeof actor === 'object'
    && RUNTIME_ACTOR_SIX_FIELDS.every((field) => Object.prototype.hasOwnProperty.call(actor, field));
}

function decisionsOf(evidence) {
  const rows = evidence?.authorizationDecisions;
  if (!Array.isArray(rows)) {
    throw new TypeError('evidence.authorizationDecisions must be an array');
  }
  return rows;
}

/**
 * Image 830ec81c status contract.
 * GET /api/v1/integrations/erp/adapter-status resolves adapterMode from env before the
 * ERP runtime is constructed. backend, writeBackend, and sshHostKeyPinned come from the
 * lazy runtime object and are null while runtime is not_initialized. After the first
 * ERP MCP call they must be oracle-db / ssh-program / false. Either shape is a PASS
 * only together with adapterMode=real, production=false, deploymentEnv=lab, mockAllowed=true.
 * A mixed or unsafe shape is a FAIL. The fields are never ignored.
 */
export function evaluateErpStatusContract(body) {
  const reasons = [];
  if (body?.adapterMode !== 'real') reasons.push('adapterMode');
  if (body?.production !== false) reasons.push('production');
  if (body?.deploymentEnv !== 'lab') reasons.push('deploymentEnv');
  if (body?.mockAllowed !== true) reasons.push('mockAllowed');
  const runtime = body?.runtime ?? null;
  const backend = body?.backend ?? null;
  const writeBackend = body?.writeBackend ?? null;
  const pin = body?.sshHostKeyPinned ?? null;
  const cold = backend == null && writeBackend == null && pin == null
    && (runtime == null || runtime === 'not_initialized');
  const warm = runtime === 'initialized'
    && backend === 'oracle-db'
    && writeBackend === 'ssh-program'
    && pin === false;
  let shape = 'invalid';
  if (runtime === 'failed') reasons.push('runtime-failed');
  else if (cold) shape = 'not_initialized';
  else if (warm) shape = 'initialized';
  else reasons.push('backend-contract');
  return { ok: reasons.length === 0, reasons, shape };
}

export function evaluateQmsStatusContract(body) {
  const reasons = [];
  if (body?.adapterMode !== 'mysql') reasons.push('adapterMode');
  if (body?.fixture !== null && body?.fixture !== undefined) reasons.push('fixture');
  return { ok: reasons.length === 0, reasons };
}

export function evaluateP0({ healthStatus, erpHttpStatus, erpBody, qmsHttpStatus, qmsBody }) {
  const erp = evaluateErpStatusContract(erpBody);
  const qms = evaluateQmsStatusContract(qmsBody);
  return {
    ok: healthStatus === 200 && erpHttpStatus === 200 && qmsHttpStatus === 200 && erp.ok && qms.ok,
    erp,
    qms,
  };
}

export function evaluateP1({ ritOk, claims, tenantId, nodeId, ritIssueAudit, ritHeartbeatAudit, heartbeatStatus }) {
  return {
    ok: ritOk === true
      && Array.isArray(claims?.scope)
      && claims.scope.includes('qms.tool.invoke')
      && claims.scope.includes('erp.tool.invoke')
      && claims.scope.includes('mkt.session.read')
      && claims.tenantId === tenantId
      && claims.nodeId === nodeId
      && Boolean(ritIssueAudit)
      && Boolean(ritHeartbeatAudit)
      && heartbeatStatus === 200,
  };
}

export function evaluateP2({ listStatus, listContainsQmsTool, summary, evidence }) {
  const latest = decisionsOf(evidence).at(-1) ?? null;
  return {
    ok: listStatus === 200
      && listContainsQmsTool === true
      && summary?.httpStatus === 200
      && summary?.isError === false
      && summary?.adapterMode === 'mysql'
      && summary?.fixture === null
      && (summary?.itemCount ?? 0) >= 1
      && latest?.decision === 'PERMIT'
      && evidence?.session?.status === 'READY'
      && evidence?.lease?.status === 'ACTIVE'
      && (evidence?.counts?.succeededToolInvocations ?? 0) >= 1,
    latest,
  };
}

export function evaluateP3({ summaries, evidence }) {
  const rows = decisionsOf(evidence);
  return {
    ok: summaries?.queryWorkOrder?.httpStatus === 200
      && summaries?.queryWorkOrder?.isError === false
      && summaries?.queryWorkOrder?.adapterMode === 'real'
      && summaries?.queryWorkOrder?.fixture === null
      && summaries?.queryWorkOrderMaterials?.isError === false
      && summaries?.queryInventoryAvailability?.isError === false
      && summaries?.checkKitting?.isError === false
      && summaries?.checkKitting?.adapterMode === 'real'
      && rows.some((row) => row.decision === 'PERMIT')
      && rows.some((row) => row.decision === 'PERMIT' && row.action === 'erp.tool.invoke' && hasCompleteRuntimeActor(row))
      && (evidence?.erpAuditEvents ?? []).some((row) => row.event_type === 'erp.query_work_order' && row.outcome === 'SUCCEEDED' && row.adapter_mode === 'real'),
  };
}

export function evaluateP4({ summary, evidence }) {
  return {
    ok: summary?.httpStatus === 200
      && summary?.isError === true
      && summary?.errorCode === 'ERP_NOT_FOUND'
      && summary?.adapterMode === 'real'
      && (evidence?.erpAuditEvents ?? []).some((row) => row.event_type === 'erp.query_work_order' && row.outcome === 'FAILED' && row.reason_code === 'ERP_NOT_FOUND')
      && decisionsOf(evidence).some((row) => row.decision === 'PERMIT'),
  };
}

export function evaluateN1({ qmsStatus, qmsSummary, erpStatus, erpSummary, evidence }) {
  return {
    ok: (qmsStatus === 401 || qmsStatus === 403 || qmsSummary?.isError === true)
      && (erpStatus === 401 || erpStatus === 403 || erpSummary?.isError === true)
      && evidence?.counts?.succeededToolInvocations === 0
      && evidence?.session?.status === 'READY'
      && evidence?.lease?.status === 'ACTIVE'
      && evidence?.runs?.[0]?.status === 'RUNNING',
  };
}

export function evaluateN2({ removedCount, qmsSummary, erpSummary, evidence }) {
  const rows = decisionsOf(evidence);
  const qmsDecisionDenied = rows.some((row) => row.decision === 'DENY'
    && row.reason === 'NO_MATCHING_POLICY' && row.action === 'qms.tool.invoke');
  const erpDecisionDenied = rows.some((row) => row.decision === 'DENY'
    && row.reason === 'NO_MATCHING_POLICY' && (row.action === 'erp.tool.invoke' || /^erp\.tool\.invoke/.test(String(row.action ?? ''))));
  return {
    ok: removedCount >= 5
      && qmsSummary?.isError === true
      && qmsSummary?.reasonCode === 'NO_MATCHING_POLICY'
      && erpSummary?.isError === true
      && erpSummary?.reasonCode === 'NO_MATCHING_POLICY'
      && qmsDecisionDenied
      && erpDecisionDenied
      && evidence?.counts?.succeededToolInvocations === 0
      && evidence?.session?.status === 'READY'
      && evidence?.lease?.status === 'ACTIVE'
      && evidence?.runs?.[0]?.status === 'RUNNING',
    qmsDecisionDenied,
    erpDecisionDenied,
  };
}

export function evaluateN3({ summary, evidence }) {
  const rows = decisionsOf(evidence);
  const mismatchDecision = rows.find((row) => row.reason === 'GRANT_SUBJECT_MISMATCH')
    ?? rows.find((row) => row.reason === 'DENY_ONLY')
    ?? rows.at(-1);
  return {
    ok: summary?.isError === true
      && mismatchDecision?.decision === 'DENY'
      && ['GRANT_SUBJECT_MISMATCH', 'DENY_ONLY'].includes(mismatchDecision?.reason)
      && evidence?.counts?.succeededToolInvocations === 0
      && evidence?.session?.status === 'READY'
      && evidence?.runs?.[0]?.status === 'RUNNING',
    mismatchDecision: mismatchDecision ?? null,
  };
}

export function evaluateN4({ revoked, summary, after }) {
  const rows = decisionsOf(after);
  const denyDecision = rows.find((row) => row.decision === 'DENY' && ['GRANT_REVOKED', 'GRANT_EXPIRED'].includes(row.reason))
    ?? rows.at(-1);
  return {
    ok: revoked !== null
      && summary?.isError === true
      && denyDecision?.decision === 'DENY'
      && denyDecision?.reason === 'GRANT_REVOKED'
      && String(denyDecision?.policy_id ?? '').startsWith('pol.grant.')
      && after?.session?.status === 'TERMINATED'
      && after?.lease?.status === 'REVOKED'
      && after?.runs?.[0]?.status === 'TERMINATION_REQUESTED'
      && after?.counts?.succeededToolInvocations === 0
      && (after?.authzLog ?? []).some((row) => JSON.stringify(row).includes('SESSION_GRANT_DECISION_TERMINATED'))
      && (after?.outboxEvents ?? []).some((row) => row.event_type === 'market.session.terminated.v1'),
    denyDecision: denyDecision ?? null,
  };
}

export function evaluateN5({ summary, after }) {
  const rows = decisionsOf(after);
  const denyDecision = rows.find((row) => row.decision === 'DENY' && ['GRANT_EXPIRED', 'GRANT_REVOKED'].includes(row.reason))
    ?? rows.at(-1);
  return {
    ok: summary?.isError === true
      && denyDecision?.decision === 'DENY'
      && ['GRANT_EXPIRED', 'GRANT_REVOKED'].includes(denyDecision?.reason)
      && after?.session?.status === 'TERMINATED'
      && after?.lease?.status === 'REVOKED'
      && after?.runs?.[0]?.status === 'TERMINATION_REQUESTED'
      && after?.counts?.succeededToolInvocations === 0,
    denyDecision: denyDecision ?? null,
  };
}

export function evaluateN6(input) {
  const firstEvidence = input.firstEvidence;
  const after = input.after;
  const afterFresh = input.afterFresh;
  const oldDecision = decisionsOf(firstEvidence).find((row) => row.decision === 'PERMIT') ?? null;
  const firstRun = firstEvidence?.runs?.[0] ?? null;
  const historySignature = (run) => JSON.stringify({
    status: run?.status ?? null,
    result: run?.result ?? null,
    role_package_digest: run?.role_package_digest ?? null,
    artifact_digest: run?.artifact_digest ?? null,
    assembly_digest: run?.assembly_digest ?? null,
  });
  const freshSummary = input.freshSummary;
  const freshRespStatus = input.freshRespStatus;
  const freshDenied = freshSummary === null
    || freshSummary?.isError === true
    || [401, 403, 409].includes(freshRespStatus);
  const oldRitReplayDenied = [401, 403, 409].includes(input.replayStatus) || input.replaySummary?.isError === true;
  const oldRitNoSuccess = after?.counts?.succeededToolInvocations === firstEvidence?.counts?.succeededToolInvocations;
  const freshNoSuccess = afterFresh?.counts?.succeededToolInvocations === after?.counts?.succeededToolInvocations;
  const newDenyAuditRecorded = (input.epochDenyAudits?.length ?? 0) >= 1;
  const freshRows = decisionsOf(afterFresh);
  const newPermitAfterFresh = freshRows.some((row) => row.decision === 'PERMIT' && row.id !== oldDecision?.id);
  const oldDecisionPreserved = Boolean(oldDecision)
    && freshRows.some((row) => row.id === oldDecision.id && row.decision === 'PERMIT' && row.reason === oldDecision.reason);
  const historyImmutable = Boolean(firstRun) && Boolean(afterFresh?.runs?.[0])
    && historySignature(firstRun) === historySignature(afterFresh.runs[0]);
  return {
    ok: input.firstSummary?.isError === false
      && oldDecision?.decision === 'PERMIT'
      && oldRitReplayDenied
      && oldRitNoSuccess
      && newDenyAuditRecorded
      && freshDenied
      && freshNoSuccess
      && !newPermitAfterFresh
      && oldDecisionPreserved
      && historyImmutable,
    oldDecision,
    oldDecisionPreserved,
    historyImmutable,
    oldRitNoSuccess,
    freshNoSuccess,
    newDenyAuditRecorded,
    newPermitAfterFresh,
  };
}

export function evaluateN7({
  writePolicyCount, writePermitCount, writeAuditCount, erpSshSecretPresent, sshEnvPresent, status,
}) {
  const contract = evaluateErpStatusContract(status);
  return {
    ok: writePolicyCount === 0
      && writePermitCount === 0
      && writeAuditCount === 0
      && erpSshSecretPresent === false
      && sshEnvPresent === false
      && contract.ok
      && contract.shape === 'initialized',
    contract,
  };
}

export function evaluateN9({ removedCount, summary, evidence }) {
  const rows = decisionsOf(evidence);
  return {
    ok: removedCount >= 1
      && summary?.isError === true
      && summary?.reasonCode === 'NO_MATCHING_POLICY'
      && evidence?.counts?.succeededToolInvocations === 0
      && rows.some((row) => row.decision === 'DENY' && row.reason === 'NO_MATCHING_POLICY')
      && !rows.some((row) => row.decision === 'PERMIT')
      && evidence?.session?.status === 'READY'
      && evidence?.lease?.status === 'ACTIVE'
      && evidence?.runs?.[0]?.status === 'RUNNING',
  };
}
