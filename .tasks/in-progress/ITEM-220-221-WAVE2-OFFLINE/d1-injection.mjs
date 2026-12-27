// D1 fault injection and evidence collection for an authorized isolated LAB.
// Default mode lists the SQL, HTTP calls, and cleanup and does not perform them.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertReplayPath, startDecisionReplay } from './wave2-decision-replay.mjs';
import { faultProxyUrl, startFaultProxy } from './wave2-fault-proxy.mjs';
import { assessWindowGate, assertCommandAllowed, assertLabHttpUrl, buildExecutedProof, defaultExecute, loadWindowConfig, localInterfacesIncludeLab, redactEvidence } from './wave2-executable-gate.mjs';
import { governedHttps } from './wave2-lab-https.mjs';
import { n9SelectSql, quoteGeneration, quoteTimestamp } from './wave2-n9-timestamp.mjs';
import {
  evaluateFullDshTask,
  evaluateN6OldEpoch409,
  evaluateN8Case,
  evaluateN9LeaseFault,
  judgeOwnerNotRunCase,
  OWNER_ACCEPTED_NOT_RUN_CASES,
  ownerNotRunStamp,
} from './wave2-offline-contracts.mjs';
import { WAVE2_LAB_APP_ROLE, WAVE2_LAB_DB, WAVE2_LAB_ORIGIN } from './wave2-reuse-manifest.mjs';

const RELATIONS = Object.freeze({
  market_grant: 'market_grant',
  authorization_decisions: 'authorization_decisions',
});

function labId(value, code) {
  const text = String(value ?? '');
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(text)) throw Object.assign(new Error(code), { code });
  return text;
}

export function assertLabDbTarget(target) {
  const reasons = [];
  if (target?.host !== WAVE2_LAB_DB.host) reasons.push('db-host');
  if (Number(target?.port) !== WAVE2_LAB_DB.port) reasons.push('db-port');
  if (target?.database !== WAVE2_LAB_DB.database) reasons.push('db-name');
  if (target?.database === 'mfg_governance') reasons.push('production-db');
  const role = String(target?.role ?? '');
  if (!/^[a-z_][a-z0-9_]{0,30}$/.test(role)) reasons.push('db-role');
  if (role === 'postgres' || role === 'root' || role === WAVE2_LAB_APP_ROLE) reasons.push('db-role');
  if (role !== 'mfg') reasons.push('db-role');
  if (role === 'mfg' && (target?.host !== WAVE2_LAB_DB.host || target?.database !== WAVE2_LAB_DB.database)) reasons.push('db-role');
  return { ok: reasons.length === 0, reasons };
}

export function labOwnerTarget(db) {
  return {
    host: db.host,
    port: db.port,
    database: db.database,
    role: 'mfg',
    ownerInjection: true,
  };
}

export function psqlCommand(target, sql) {
  const checked = assertLabDbTarget(target);
  if (!checked.ok) throw Object.assign(new Error(checked.reasons[0]), { code: checked.reasons[0] });
  if (/^(REVOKE|GRANT)\b/i.test(sql) && target?.ownerInjection !== true) {
    throw Object.assign(new Error('db-role'), { code: 'db-role' });
  }
  const allowedRelation = /(market_grant|authorization_decisions|policy|market_session|task_run_lease_binding|task_run|audit_event|erp_audit_event|information_schema)/;
  if (!/^(SELECT|DELETE|UPDATE|REVOKE|GRANT)\b/i.test(sql) || !allowedRelation.test(sql)) {
    throw Object.assign(new Error('sql'), { code: 'sql' });
  }
  const command = {
    file: 'psql',
    args: ['-h', target.host, '-p', String(target.port), '-d', target.database, '-U', target.role, '--no-password', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-F', '|', '-c', sql],
  };
  if (typeof target.password === 'string' && target.password) command.env = { PGPASSWORD: target.password };
  return command;
}

export function parsePsqlTuples(stdout, columns) {
  if (!Array.isArray(columns) || columns.length === 0) throw Object.assign(new Error('psql-columns'), { code: 'psql-columns' });
  const text = String(stdout ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) throw Object.assign(new Error('psql-empty'), { code: 'psql-empty' });
  const rows = [];
  for (const line of text.split('\n')) {
    if (/^\(\d+ rows?\)$/.test(line)) continue;
    const cells = line.split('|');
    if (cells.length !== columns.length) throw Object.assign(new Error('psql-parse'), { code: 'psql-parse' });
    const row = {};
    columns.forEach((column, index) => { row[column] = cells[index]; });
    rows.push(row);
  }
  if (rows.length === 0) throw Object.assign(new Error('psql-empty'), { code: 'psql-empty' });
  return { rows };
}

export function rowsFromPgResult(result) {
  if (!result || !Array.isArray(result.rows)) throw Object.assign(new Error('pg-rows'), { code: 'pg-rows' });
  return { rows: result.rows };
}

export function assertAdapterRowAgreement(left, right) {
  if (JSON.stringify(left?.rows ?? null) !== JSON.stringify(right?.rows ?? null)) {
    throw Object.assign(new Error('adapter-mismatch'), { code: 'adapter-mismatch' });
  }
  return { ok: true };
}

function httpRequest(path, body, ctx = null) {
  const url = `${WAVE2_LAB_ORIGIN}${path}`;
  assertLabHttpUrl(url);
  const resource = ctx?.sessionResourceId ?? '';
  const session = ctx?.sessionId ?? ctx?.n7SessionId ?? '';
  const task = ctx?.taskRunId ?? ctx?.taskId ?? '';
  const request = {
    method: 'POST',
    url,
    body,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-dsh-resource-id': resource,
      'x-eaagp-session-id': session,
      'x-eaagp-task-id': task,
      'x-eaagp-resource-id': resource,
      ...(ctx?.principal ? { 'x-eaagp-principal': String(ctx.principal) } : {}),
    },
    servername: 'localhost',
    rejectUnauthorized: true,
  };
  if (ctx?.caFile) request.caFile = ctx.caFile;
  return request;
}

function errorOf(body) {
  return {
    code: body?.code ?? null,
    detailReason: body?.details?.reason ?? body?.reason ?? null,
    retryable: body?.details?.retryable === true || body?.retryable === true,
    audits: body?.audits ?? body?.details?.audits ?? [],
  };
}

function taskRunSql(taskRunId, sessionId) {
  const id = labId(taskRunId, 'task-run');
  if (!sessionId) return `SELECT status FROM task_run WHERE id = '${id}'`;
  return `SELECT status FROM task_run WHERE id = '${id}' AND session_id = '${labId(sessionId, 'session')}'`;
}

const N8_SPECS = Object.freeze([
  {
    caseId: 'N8-503-run-grant-store',
    relation: 'market_grant',
    path: (ctx) => `/api/v1/task-runs/${labId(ctx.taskRunId, 'task-run')}/authorization-decision`,
  },
  {
    caseId: 'N8-503-b-grant-store',
    relation: 'market_grant',
    path: (ctx) => `/api/v1/market/sessions/${labId(ctx.sessionId, 'session')}/authorization-decision`,
  },
  {
    caseId: 'N8-503-b-decision-store',
    relation: 'authorization_decisions',
    path: (ctx) => `/api/v1/market/sessions/${labId(ctx.sessionId, 'session')}/authorization-decision`,
  },
  {
    caseId: 'N8-502-b-run-helper',
    proxyFault: 'RUN_SUBMIT_FAIL',
    path: (ctx) => `/api/v1/market/sessions/${labId(ctx.sessionId, 'session')}/authorization-decision`,
  },
]);

export function buildD1Plan(ctx = {}) {
  const safe = {
    taskRunId: ctx.taskRunId ?? 'task.lab',
    sessionId: ctx.sessionId ?? 'session.lab',
    decisionId: ctx.decisionId ?? 'decision.lab',
    tenantId: ctx.tenantId ?? 'tenant.lab',
  };
  const db = ctx.db ?? WAVE2_LAB_DB;
  const n8 = N8_SPECS.map((spec) => ({
    caseId: spec.caseId,
    injected: false,
    execution: 'NOT_RUN',
    fault: spec.relation
      ? { kind: 'sql', apply: `REVOKE SELECT ON TABLE ${spec.relation} FROM ${WAVE2_LAB_APP_ROLE}`, clear: `GRANT SELECT ON TABLE ${spec.relation} TO ${WAVE2_LAB_APP_ROLE}` }
      : { kind: 'proxy', name: spec.proxyFault, component: 'wave2-fault-proxy.mjs', url: faultProxyUrl(), forwardsToGovernance: false, measurement: 'NOT_RUN' },
    request: httpRequest(spec.path(safe), { decisionId: safe.decisionId }),
    probe: taskRunSql(safe.taskRunId, safe.sessionId),
  }));
  return {
    schema: 'wave2-d1-injection-plan-20261227',
    runStatus: 'NOT RUN',
    executionAuthorized: false,
    origin: WAVE2_LAB_ORIGIN,
    db: { host: db.host, port: db.port, database: db.database, role: 'mfg' },
    cases: [
      ...n8,
      {
        caseId: 'N6-node-cached-old-allow-replay',
        injected: false,
        execution: 'NOT_RUN',
        cache: { kind: 'isolated-decision-replay', nodeAgentCache: false, effect: 'PERMIT', measurement: 'NOT_RUN' },
        request: httpRequest('/api/v1/integrations/qms/mcp', { tool: 'qms.search_quality_records' }),
        probe: 'SELECT decision FROM authorization_decisions WHERE tenant_id = $lab',
      },
      {
        caseId: 'N6-old-epoch-decision-409',
        injected: false,
        execution: 'NOT_RUN',
        request: httpRequest('/api/v1/task-runs/task.lab/authorization-decision', { revocationEpoch: 'current-1' }),
        probe: taskRunSql(safe.taskRunId, safe.sessionId),
      },
      {
        caseId: 'N9-lease-expiry-while-authorized',
        injected: false,
        execution: 'NOT_RUN',
        sql: "UPDATE task_run_lease_binding SET expires_at = now() - interval '1 second' WHERE task_run_id = $1 AND status = 'ACTIVE'",
        request: httpRequest('/api/v1/task-runs/task.lab/complete', {}),
        cleanup: 'restore expires_at',
      },
      {
        caseId: 'N9-lease-stale-generation-while-authorized',
        injected: false,
        execution: 'NOT_RUN',
        sql: "UPDATE task_run_lease_binding SET generation = generation + 1 WHERE task_run_id = $1 AND status = 'ACTIVE'",
        request: httpRequest('/api/v1/task-runs/task.lab/complete', {}),
        cleanup: 'restore generation',
      },
      {
        caseId: 'DSH-full-task',
        injected: false,
        execution: 'NOT_RUN',
        command: 'node node-agent/node-agent.mjs',
        controls: ['audience stays enforced', 'release signature stays required', 'epoch check stays enabled'],
        measurement: 'NOT_RUN',
        absentEndpoint: null,
      },
    ],
  };
}

function isSelect(sql) {
  return /^\s*SELECT\b/i.test(String(sql ?? ''));
}

async function queryChecked(adapters, target, spec) {
  if (isSelect(spec.sql) && (!Array.isArray(spec.columns) || spec.columns.length === 0)) {
    throw Object.assign(new Error('psql-columns'), { code: 'psql-columns' });
  }
  const command = psqlCommand(target, spec.sql);
  assertCommandAllowed(command);
  const result = await adapters.query({ ...spec, command, columns: spec.columns ?? null });
  if (isSelect(spec.sql) && result?.stdout != null && !result.rows) return parsePsqlTuples(result.stdout, spec.columns);
  return result;
}

export function notConnectedCase(caseId, reason, extra = {}) {
  return {
    ok: false,
    verdict: 'NOT RUN',
    caseId,
    injected: false,
    execution: 'NOT_RUN',
    reasons: [reason],
    ...extra,
  };
}

const D1_EXCLUSIONS = new Set(['D3_TOOL_GRANT', 'D2_REAL_ENGINES']);

export function isOwnerAcceptedNotRunCase(item) {
  const judged = judgeOwnerNotRunCase(item);
  return judged.whitelisted === true
    && judged.ok === true
    && item?.verdict === 'NOT RUN'
    && item?.ok !== true
    && item?.ownerAccepted === true
    && item?.ownerAcceptedNotRun === true
    && item?.passForbidden === true;
}

export function d1CaseBlocksRun(item) {
  if (isOwnerAcceptedNotRunCase(item)) return false;
  const id = String(item?.caseId ?? item?.id ?? '');
  if (OWNER_ACCEPTED_NOT_RUN_CASES.includes(id)) return true;
  if (item?.exclusion === true || D1_EXCLUSIONS.has(id)) return item?.verdict === 'PASS' || item?.ok === true;
  if (item?.verdict === 'NOT RUN' || item?.verdict === 'NOT_RUN') return true;
  if (item?.ok !== true) return true;
  if (item?.verdict && item.verdict !== 'PASS') return true;
  return false;
}

export function summarizeD1Cases(cases) {
  const list = Array.isArray(cases) ? cases : [];
  const blocking = list.filter((item) => d1CaseBlocksRun(item)).map((item) => String(item?.caseId ?? item?.id ?? 'unknown'));
  const failed = blocking.length > 0;
  return {
    ok: !failed,
    exitCode: failed ? 1 : 0,
    code: failed ? 'WAVE2_D1_FAIL' : 'WAVE2_D1_EXECUTED',
    runStatus: failed ? 'EXECUTED_LAB_ONLY_FAIL' : 'EXECUTED_LAB_ONLY',
    reasons: failed ? blocking.map((id) => `case:${id}`) : [],
  };
}

export const B2_DELIVERY = Object.freeze({
  'N6-node-cached-old-allow-replay': Object.freeze([
    'governance or consumer URL',
    'old PERMIT replay request',
    'tool invocation count readback',
    'authorization_decisions readback',
    'nodeAgentCache false',
  ]),
  'N8-502-b-run-helper': Object.freeze([
    'governance fault on the authorization-decision route',
    'response URL is the governance origin',
    '502 retryable audit from governance',
  ]),
  'DSH-full-task': Object.freeze([
    'node-agent with materialized config',
    'session and release trusted public keys',
    'REQUIRE_RELEASE_SIGNATURE stays required',
    'audience check stays enabled',
    'real DSH task completion evidence in 09-step6-dsh.json',
  ]),
});

const REJECTED_DSH_MOCK = '/api/v1/task-runs/dsh.lab';

export function judgeFaultResponseSource({ requestUrl, responseSource } = {}) {
  const url = String(requestUrl ?? '');
  if (responseSource === 'fault-proxy' || url.includes('/wave2-fault')) {
    return { ok: false, verdict: 'NOT RUN', reasons: ['proxy-is-not-governance'] };
  }
  if (!url.startsWith(WAVE2_LAB_ORIGIN)) return { ok: false, verdict: 'NOT RUN', reasons: ['governance-fault-not-connected'] };
  return { ok: true, reasons: [] };
}

function rowHash(rows) {
  return createHash('sha256').update(JSON.stringify(rows ?? [])).digest('hex');
}

function aclSql(relation) {
  return `SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name = '${relation}' AND grantee = '${WAVE2_LAB_APP_ROLE}'`;
}

async function runN8(spec, ctx, adapters) {
  if (spec.proxyFault) {
    const source = judgeFaultResponseSource({ requestUrl: ctx.faultProxyUrl ?? faultProxyUrl(ctx.faultProxyPort), responseSource: 'fault-proxy' });
    return notConnectedCase(spec.caseId, 'governance-fault-not-connected', {
      faultProxy: { component: 'wave2-fault-proxy.mjs', forwardsToGovernance: false, responseSource: 'fault-proxy' },
      transport: 'in_process_helper',
      governanceCalled: false,
      ownerWrittenDecisionRequired: true,
      ...ownerNotRunStamp(spec.caseId),
      b2: B2_DELIVERY[spec.caseId],
      source,
    });
  }
  const target = ctx.db;
  const owner = labOwnerTarget(target);
  const beforeSql = taskRunSql(ctx.taskRunId, ctx.sessionId);
  const before = await queryChecked(adapters, target, { name: 'task-run-before', sql: beforeSql, columns: ['status'] });
  let clear = null;
  let beforeAcl = null;
  let judged = null;
  try {
    if (spec.relation) {
      const relation = RELATIONS[spec.relation];
      beforeAcl = await queryChecked(adapters, owner, { name: 'acl-before', sql: aclSql(relation), columns: ['grantee', 'privilege_type'] });
      clear = { name: 'grant', sql: `GRANT SELECT ON TABLE ${relation} TO ${WAVE2_LAB_APP_ROLE}` };
      await queryChecked(adapters, owner, { name: 'revoke', sql: `REVOKE SELECT ON TABLE ${relation} FROM ${WAVE2_LAB_APP_ROLE}` });
    }
    const request = httpRequest(spec.path(ctx), { decisionId: labId(ctx.decisionId, 'decision') }, ctx);
    const response = await adapters.http(request);
    const source = judgeFaultResponseSource({ requestUrl: response.requestUrl ?? request.url, responseSource: response.responseSource });
    if (!source.ok) {
      judged = { ok: false, verdict: 'NOT RUN', caseId: spec.caseId, injected: false, execution: 'NOT_RUN', reasons: source.reasons, requestUrl: response.requestUrl ?? request.url };
      return judged;
    }
    const after = await queryChecked(adapters, target, { name: 'task-run-after', sql: beforeSql, columns: ['status'] });
    const error = errorOf(response.body);
    judged = evaluateN8Case({
      caseId: spec.caseId,
      injected: true,
      status: response.status,
      code: error.code,
      detailReason: error.detailReason,
      retryable: error.retryable,
      audits: error.audits,
      taskRunMutated: JSON.stringify(before.rows ?? []) !== JSON.stringify(after.rows ?? []),
    });
    judged.requestUrl = response.requestUrl ?? request.url;
    judged.responseSource = response.responseSource ?? 'governance';
    return judged;
  } finally {
    if (clear?.sql) await queryChecked(adapters, owner, clear);
    if (judged && beforeAcl && clear?.sql) {
      const afterAcl = await queryChecked(adapters, owner, { name: 'acl-after', sql: aclSql(RELATIONS[spec.relation]), columns: ['grantee', 'privilege_type'] });
      if (rowHash(beforeAcl.rows) !== rowHash(afterAcl.rows)) {
        judged.ok = false;
        judged.verdict = 'FAIL';
        judged.reasons = [...(judged.reasons ?? []), 'acl-not-restored'];
      }
    }
  }
}

async function runN6Cache() {
  return notConnectedCase('N6-node-cached-old-allow-replay', 'governance-consumer-not-connected', {
    nodeAgentCache: false,
    nodeAgentHasDecisionCache: false,
    component: 'wave2-decision-replay.mjs',
    ownerWrittenDecisionRequired: true,
    ...ownerNotRunStamp('N6-node-cached-old-allow-replay'),
    b2: B2_DELIVERY['N6-node-cached-old-allow-replay'],
  });
}

async function captureRealPermit(ctx, adapters) {
  const sessionId = labId(ctx.sessionId, 'session');
  const taskRunId = labId(ctx.taskRunId, 'task-run');
  const grantId = labId(ctx.grantId, 'grant');
  const tenantId = labId(ctx.tenantId, 'tenant');
  const callId = labId(ctx.permitCallId ?? ctx.callId, 'call');
  const request = httpRequest(`/api/v1/market/sessions/${sessionId}/authorization-decision`, {
    tenantId,
    sessionId,
    taskId: taskRunId,
    grantId,
    delegatedBy: ctx.delegatedBy ?? 'wave2-b3-principal',
    callId,
  }, ctx);
  const response = await adapters.http(request);
  if (response?.responseSource === 'fault-proxy' || Number(response?.status) !== 200) {
    throw Object.assign(new Error('permit-capture'), { code: 'permit-capture' });
  }
  const found = await queryChecked(adapters, ctx.db, {
    name: 'permit-capture',
    sql: `SELECT id, decision, request_id FROM authorization_decisions WHERE tenant_id = '${tenantId}' AND environment->>'sessionId' = '${sessionId}' AND environment->>'taskRunId' = '${taskRunId}' AND environment->>'grantId' = '${grantId}' AND (request_id = '${callId}' OR environment->>'requestId' = '${callId}')`,
    columns: ['id', 'decision', 'request_id'],
  });
  const rows = (found.rows ?? []).filter((row) => row?.source !== 'sql-insert' && row?.forged !== true && row?.realCall !== false);
  if (rows.length !== 1 || rows[0].decision !== 'PERMIT' || String(rows[0].request_id) !== callId || !rows[0].id) {
    throw Object.assign(new Error('permit-capture'), { code: 'permit-capture' });
  }
  return { id: labId(rows[0].id, 'permit'), callId };
}

async function runN6Epoch(ctx, adapters) {
  const taskRunId = labId(ctx.taskRunId, 'task-run');
  const tenantId = labId(ctx.tenantId, 'tenant');
  const captured = await captureRealPermit(ctx, adapters);
  const before = await queryChecked(adapters, ctx.db, {
    name: 'epoch-before',
    sql: taskRunSql(taskRunId, ctx.sessionId),
    columns: ['status'],
  });
  const permit = await queryChecked(adapters, ctx.db, {
    name: 'permit-before',
    sql: `SELECT id, decision FROM authorization_decisions WHERE id = '${captured.id}' AND tenant_id = '${tenantId}'`,
    columns: ['id', 'decision'],
  });
  const response = await adapters.http(httpRequest(
    `/api/v1/task-runs/${taskRunId}/authorization-decision`,
    { decisionId: captured.id, revocationEpoch: Number(ctx.currentEpoch) - 1 },
    ctx,
  ));
  const after = await queryChecked(adapters, ctx.db, {
    name: 'epoch-after',
    sql: taskRunSql(taskRunId, ctx.sessionId),
    columns: ['status'],
  });
  const permitAfter = await queryChecked(adapters, ctx.db, {
    name: 'permit-after',
    sql: `SELECT id, decision FROM authorization_decisions WHERE id = '${captured.id}' AND tenant_id = '${tenantId}'`,
    columns: ['id', 'decision'],
  });
  const judged = evaluateN6OldEpoch409({
    injected: true,
    status: response.status,
    code: response.body?.code ?? null,
    taskRunUnchanged: JSON.stringify(before.rows ?? []) === JSON.stringify(after.rows ?? []),
    oldPermitPreserved: (permit.rows ?? []).some((row) => row.decision === 'PERMIT')
      && (permitAfter.rows ?? []).some((row) => row.decision === 'PERMIT'),
  });
  return { ...judged, oldPermitId: captured.id, oldPermitSource: 'real-governance-call', permitCallId: captured.callId };
}

async function runN9(mode, ctx, adapters) {
  const taskRunId = labId(ctx.taskRunId, 'task-run');
  const tenantId = labId(ctx.tenantId, 'tenant');
  const auth = await queryChecked(adapters, ctx.db, {
    name: 'n9-auth',
    sql: `SELECT decision FROM authorization_decisions WHERE tenant_id = '${tenantId}' AND decision = 'PERMIT'`,
    columns: ['decision'],
  });
  const authorizationPassed = (auth.rows ?? []).some((row) => row.decision === 'PERMIT');
  if (!authorizationPassed) {
    return evaluateN9LeaseFault({
      injected: true,
      mode,
      authorizationPassed: false,
      errorCode: mode === 'expiry' ? 'LEASE_EXPIRED' : 'LEASE_GENERATION_STALE',
      completed: false,
      finalStatus: 'RUNNING',
    });
  }
  const column = mode === 'expiry' ? 'expires_at' : 'generation';
  const saved = await queryChecked(adapters, ctx.db, {
    name: 'n9-save',
    sql: n9SelectSql(mode, taskRunId),
    columns: [column],
  });
  const injectSql = mode === 'expiry'
    ? `UPDATE task_run_lease_binding SET expires_at = now() - interval '1 second' WHERE task_run_id = '${taskRunId}' AND status = 'ACTIVE'`
    : `UPDATE task_run_lease_binding SET generation = generation + 1 WHERE task_run_id = '${taskRunId}' AND status = 'ACTIVE'`;
  await queryChecked(adapters, ctx.db, { name: 'n9-inject', sql: injectSql });
  try {
    const response = await adapters.http(httpRequest(`/api/v1/task-runs/${taskRunId}/complete`, { generation: saved.rows?.[0]?.generation ?? null }, ctx));
    const after = await queryChecked(adapters, ctx.db, {
      name: 'n9-status',
      sql: taskRunSql(taskRunId, ctx.sessionId),
      columns: ['status'],
    });
    const finalStatus = after.rows?.[0]?.status ?? null;
    return evaluateN9LeaseFault({
      injected: true,
      mode,
      authorizationPassed: true,
      errorCode: response.body?.code ?? null,
      completed: finalStatus === 'COMPLETED',
      finalStatus,
    });
  } finally {
    const previous = saved.rows?.[0]?.[column];
    const literal = mode === 'expiry' ? quoteTimestamp(previous) : quoteGeneration(previous);
    await queryChecked(adapters, ctx.db, {
      name: 'n9-restore',
      sql: `UPDATE task_run_lease_binding SET ${column} = ${literal} WHERE task_run_id = '${taskRunId}' AND status = 'ACTIVE'`,
    });
  }
}

export function renderDshEnv(template, values) {
  let text = String(template ?? '');
  for (const [key, value] of Object.entries(values ?? {})) {
    if (typeof value !== 'string' || value.includes('__') || /BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(value)) {
      throw Object.assign(new Error('placeholder'), { code: 'placeholder' });
    }
    text = text.split(`__${key}__`).join(value);
  }
  if (text.includes('__')) throw Object.assign(new Error('placeholder'), { code: 'placeholder' });
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return { text, env };
}

async function runDsh(ctx) {
  const rendered = ctx.template ? renderDshEnv(ctx.template, ctx.values) : { env: {}, text: '' };
  const judged = evaluateFullDshTask({ env: rendered.env, injected: false });
  if (judged.verdict === 'FAIL') return { ...judged, injected: false, execution: 'NOT_RUN' };
  if (String(judged.caseId) && REJECTED_DSH_MOCK.includes('dsh.lab') && rendered.text.includes(REJECTED_DSH_MOCK)) {
    return { ...judged, ok: false, verdict: 'FAIL', reasons: ['dsh-mock'] };
  }
  return notConnectedCase('DSH-full-task', 'dsh-harness-not-connected', {
    b2: B2_DELIVERY['DSH-full-task'],
    command: 'node node-agent/node-agent.mjs',
    weakened: false,
    absentEndpoint: REJECTED_DSH_MOCK,
    taskCompleted: false,
    ownerWrittenDecisionRequired: true,
    ...ownerNotRunStamp('DSH-full-task'),
    requires: [
      'real DSH CLI',
      'session trusted public keys',
      'release trusted public keys',
      'REQUIRE_RELEASE_SIGNATURE stays required',
      'audience check stays enabled',
      'epoch check stays enabled',
      'completed task evidence in 09-step6-dsh.json',
    ],
  });
}

function finish(result, cleanupError) {
  if (!cleanupError) return result;
  const reasons = [...(result?.reasons ?? []), 'cleanup'];
  return { ...result, ok: false, verdict: 'FAIL', reasons };
}

export async function runD1Cases(input = {}, adapters = {}) {
  const target = { ...WAVE2_LAB_DB, ...(input.db ?? {}) };
  const dbGate = assertLabDbTarget(target);
  if (!dbGate.ok) return { ok: false, exitCode: 2, code: 'WAVE2_D1_REFUSED', runStatus: 'NOT RUN', reasons: dbGate.reasons, cases: [] };
  try {
    if (input.origin && input.origin !== WAVE2_LAB_ORIGIN) assertLabHttpUrl(input.origin);
  } catch (error) {
    return { ok: false, exitCode: 2, code: 'WAVE2_D1_REFUSED', runStatus: 'NOT RUN', reasons: [error.code || 'origin'], cases: [] };
  }
  const gate = assessWindowGate(input);
  const plan = buildD1Plan({ ...input, db: target });
  if (!gate.execute) {
    return { ok: gate.exitCode === 0, exitCode: gate.exitCode, code: gate.code, runStatus: 'NOT RUN', executionAuthorized: false, reasons: gate.reasons, cases: plan.cases };
  }
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(JSON.stringify(input.values ?? {}))) {
    return { ok: false, exitCode: 2, code: 'WAVE2_D1_REFUSED', runStatus: 'NOT RUN', reasons: ['secret-material'], cases: [] };
  }
  const ctx = { ...input, db: target };
  const selected = new Set(input.only ?? plan.cases.map((item) => item.caseId));
  const cases = [];
  const lifecycle = { faultProxy: null, decisionReplay: null, dshHarness: 'NOT_RUN' };
  let proxy = null;
  let replay = null;
  try {
  proxy = await startFaultProxy({ port: 0 });
  replay = await startDecisionReplay({ port: 0 });
  lifecycle.faultProxy = { url: proxy.url, forwardsToGovernance: false, responseSource: 'fault-proxy', stopped: false };
  lifecycle.decisionReplay = { url: replay.url, nodeAgentCache: false, stopped: false };
  ctx.faultProxyUrl = proxy.url;
  ctx.replayUrl = replay.url;
  for (const spec of N8_SPECS) {
    if (!selected.has(spec.caseId)) continue;
    let cleanupError = null;
    try {
      const judged = await runN8(spec, ctx, adapters);
      cases.push(judged);
    } catch (error) {
      if (error.code === 'cleanup' || String(error.message).includes('cleanup')) cleanupError = 'cleanup';
      cases.push({ ok: false, verdict: 'FAIL', caseId: spec.caseId, reasons: [error.code || 'error'] });
    }
    if (cleanupError) cases[cases.length - 1] = finish(cases[cases.length - 1], cleanupError);
  }
  const runners = [
    ['N6-node-cached-old-allow-replay', () => runN6Cache(ctx, adapters)],
    ['N6-old-epoch-decision-409', () => runN6Epoch(ctx, adapters)],
    ['N9-lease-expiry-while-authorized', () => runN9('expiry', ctx, adapters)],
    ['N9-lease-stale-generation-while-authorized', () => runN9('stale-generation', ctx, adapters)],
    ['DSH-full-task', () => runDsh(ctx, adapters)],
  ];
  for (const [caseId, run] of runners) {
    if (!selected.has(caseId)) continue;
    try {
      cases.push(await run());
    } catch (error) {
      cases.push({ ok: false, verdict: 'FAIL', caseId, reasons: [error.code || 'error'] });
    }
  }
  const summary = summarizeD1Cases(cases);
  return {
    ok: summary.ok,
    exitCode: summary.exitCode,
    code: summary.code,
    runStatus: summary.runStatus,
    executionAuthorized: true,
    reasons: summary.reasons,
    cases: redactEvidence(cases),
    lifecycle,
  };
  } finally {
    if (replay) await replay.stop();
    if (proxy) await proxy.stop();
    if (lifecycle.faultProxy) lifecycle.faultProxy.stopped = true;
    if (lifecycle.decisionReplay) lifecycle.decisionReplay.stopped = true;
  }
}

export function createD1CliAdapters({ dbPassword, auth = {}, execute = defaultExecute, readFile, requestHttps } = {}) {
  const passwordOk = typeof dbPassword === 'string' && dbPassword !== '' && !dbPassword.includes('__') && !/PRIVATE KEY/.test(dbPassword);
  return {
    async query(spec) {
      if (!passwordOk) throw Object.assign(new Error('db-password'), { code: 'db-password' });
      const command = spec.command;
      if (!command?.args) throw Object.assign(new Error('psql'), { code: 'psql' });
      if (command.args.some((arg) => /PGPASSWORD|PRIVATE KEY/i.test(String(arg)))) {
        throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
      }
      const ran = execute({ ...command, env: { ...(command.env ?? {}), PGPASSWORD: dbPassword } });
      if (ran.status !== 0) throw Object.assign(new Error('psql'), { code: 'psql' });
      if (!isSelect(spec.sql)) return { rows: [], executed: true };
      if (!Array.isArray(spec.columns) || spec.columns.length === 0) throw Object.assign(new Error('psql-columns'), { code: 'psql-columns' });
      const stdout = String(ran.stdout ?? '');
      if (!stdout.trim()) return { rows: [] };
      return parsePsqlTuples(stdout, spec.columns);
    },
    async http(request) {
      return governedHttps(request, { ritToken: auth.ritToken, readFile, requestHttps });
    },
    async execute(command) { return execute(command); },
    async writeFile(path, text) {
      const safe = assertReplayPath(path);
      if (/PRIVATE KEY/.test(String(text ?? ''))) throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
      mkdirSync(dirname(safe), { recursive: true });
      writeFileSync(safe, String(text), { encoding: 'utf8', mode: 0o600 });
      return safe;
    },
    async removeFile(path) {
      rmSync(assertReplayPath(path), { force: true });
      return path;
    },
  };
}

function parseArgs(argv) {
  const args = { understand: false, evidenceDir: null, envFile: null, dryRun: false, refused: null, only: [], authorizationPath: '', markerPath: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (['--build', '--push', '--up', '--ssh', '--docker'].includes(token)) args.refused = token;
    else if (token === '--i-understand-lab-only') args.understand = true;
    else if (token === '--dry-run') args.dryRun = true;
    else if (token === '--env-file' || token === '--evidence-dir' || token === '--window-authorization' || token === '--lab-marker') {
      const key = token === '--env-file' ? 'envFile' : token === '--evidence-dir' ? 'evidenceDir' : token === '--window-authorization' ? 'authorizationPath' : 'markerPath';
      args[key] = argv[i + 1] ?? '';
      i += 1;
    } else if (token === '--only') { args.only.push(argv[i + 1] ?? ''); i += 1; }
    else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`WAVE2_D1_REFUSED ${error.message}`);
    process.exit(2);
  }
  if (args.refused) {
    console.error(`WAVE2_D1_REFUSED ${args.refused}`);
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
      console.error('WAVE2_D1_REFUSED window-authorization');
      process.exit(2);
    }
  }
  const envText = args.envFile ? readFileSync(args.envFile, 'utf8') : '';
  const loaded = loadWindowConfig(envText, authorization);
  let ritToken = '';
  if (loaded.config.ritTokenFile) {
    try { ritToken = readFileSync(loaded.config.ritTokenFile, 'utf8').trim(); } catch { ritToken = ''; }
  }
  const result = await runD1Cases({
    ...loaded.config,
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
  }, createD1CliAdapters({ dbPassword: loaded.dbPassword, auth: { ritToken } }));
  if (result.executionAuthorized && String(result.runStatus ?? '').startsWith('EXECUTED')) {
    console.log(buildExecutedProof('09-step6-dsh.json', { id: 'Step6-dsh', ok: result.ok === true, cases: result.cases, lifecycle: result.lifecycle }));
  } else {
    console.log(JSON.stringify(redactEvidence(result)));
  }
  const line = result.executionAuthorized ? result.code : (result.exitCode === 0 ? 'WAVE2_D1_NOT_RUN' : result.code);
  console.log(line);
  process.exit(result.exitCode);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`WAVE2_D1_REFUSED ${error.code || error.message}`);
    process.exit(2);
  });
}
