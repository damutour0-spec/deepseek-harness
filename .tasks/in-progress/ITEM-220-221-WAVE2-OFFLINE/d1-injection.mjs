// D1 fault injection and evidence collection for an authorized isolated LAB.
// Default mode lists the SQL, HTTP calls, and cleanup and does not perform them.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertReplayPath, startDecisionReplay } from './wave2-decision-replay.mjs';
import { faultProxyUrl, startFaultProxy } from './wave2-fault-proxy.mjs';
import { assessWindowGate, assertCommandAllowed, assertLabHttpUrl, buildExecutedProof, defaultExecute, loadWindowConfig, localInterfacesIncludeLab, redactEvidence } from './wave2-executable-gate.mjs';
import { governedHttps, mintRitOverMtls } from './wave2-lab-https.mjs';
import { n9SelectSql, quoteGeneration, quoteTimestamp } from './wave2-n9-timestamp.mjs';
import {
  evaluateFullDshTask,
  evaluateN8Case,
  evaluateN9LeaseFault,
  judgeOwnerNotRunCase,
  OWNER_ACCEPTED_NOT_RUN_CASES,
  OWNER_NOT_RUN_DECISION,
  ownerNotRunStamp,
} from './wave2-offline-contracts.mjs';
import { D1_N502_CONTROL_FIXTURE, D1_N502_FIXTURE, D1_N6_FIXTURE, D1_N8_FIXTURE, D1_N9_FIXTURE, LAB_SAMPLE_QMS_PRODUCT_NO, QMS_FIXTURE, WRITE_GATE_FIXTURE, windowFixtureConfig } from './wave2-b3-fixtures.mjs';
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

const N8_FAULT_TABLES = Object.freeze(['market_grant', 'authorization_decisions']);

export function n8RenameAway(table) {
  if (!N8_FAULT_TABLES.includes(table)) throw Object.assign(new Error('sql'), { code: 'sql' });
  return `ALTER TABLE ${table} RENAME TO ${table}__wave2_n8_fault`;
}

export function n8RenameBack(table) {
  if (!N8_FAULT_TABLES.includes(table)) throw Object.assign(new Error('sql'), { code: 'sql' });
  return `ALTER TABLE ${table}__wave2_n8_fault RENAME TO ${table}`;
}

const N8_SNAPSHOT_COLUMNS = Object.freeze(['table_name', 'owner', 'columns', 'rowcount', 'constraints', 'indexes', 'acl']);

export function n8SnapshotSql(table) {
  if (!N8_FAULT_TABLES.includes(table)) throw Object.assign(new Error('sql'), { code: 'sql' });
  return `SELECT c.relname AS table_name, r.rolname AS owner, c.relnatts::text AS columns, (SELECT count(*)::text FROM ${table}) AS rowcount, COALESCE((SELECT string_agg(k.conname, ',' ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid = c.oid), '') AS constraints, COALESCE((SELECT string_agg(i.relname, ',' ORDER BY i.relname) FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = c.oid), '') AS indexes, COALESCE((SELECT string_agg(g.grantee || ':' || g.privilege_type, ',' ORDER BY g.grantee, g.privilege_type) FROM information_schema.role_table_grants g WHERE g.table_name = c.relname), '') AS acl FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE c.relname = '${table}' AND r.rolname = 'mfg'`;
}

function deferStopSessions() {
  return [
    D1_N8_FIXTURE.sessionId,
    D1_N502_CONTROL_FIXTURE.sessionId,
    D1_N502_FIXTURE.sessionId,
  ];
}

function scopedDecisionCleanupSessions() {
  return new Set([
    D1_N8_FIXTURE.sessionId,
    D1_N9_FIXTURE.sessionId,
  ]);
}

export function stopConsumeDeferAdd(sessionId) {
  if (!deferStopSessions().includes(sessionId)) throw Object.assign(new Error('sql'), { code: 'sql' });
  return `ALTER TABLE market_session ADD CONSTRAINT wave2_defer_stop_consume CHECK (session_id <> '${sessionId}' OR status <> 'TERMINATED')`;
}

export function stopConsumeDeferDrop() {
  return 'ALTER TABLE market_session DROP CONSTRAINT wave2_defer_stop_consume';
}

export function stopConsumeSessionSnapshotSql() {
  return "SELECT c.relname AS table_name, r.rolname AS owner, c.relnatts::text AS columns, (SELECT count(*)::text FROM market_session) AS rowcount, COALESCE((SELECT string_agg(k.conname, ',' ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid = c.oid), '') AS constraints FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE c.relname = 'market_session' AND r.rolname = 'mfg'";
}

export function n502LeaseAway() {
  return 'ALTER TABLE market_lease RENAME TO market_lease__wave2_n502_fault';
}

export function n502LeaseBack() {
  return 'ALTER TABLE market_lease__wave2_n502_fault RENAME TO market_lease';
}

export function n502LeaseSnapshotSql() {
  return `SELECT c.relname AS table_name, r.rolname AS owner, c.relnatts AS columns, (SELECT count(*) FROM market_lease) AS rowcount FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE c.relname = 'market_lease' AND r.rolname = 'mfg'`;
}

export function n502ConstraintAdd() {
  return `ALTER TABLE task_run ADD CONSTRAINT wave2_n8502_block_termination CHECK (id <> '${D1_N502_FIXTURE.taskId}' OR status <> 'TERMINATION_REQUESTED')`;
}

export function n502ConstraintDrop() {
  return 'ALTER TABLE task_run DROP CONSTRAINT wave2_n8502_block_termination';
}

export function n502CatalogSnapshotSql() {
  return "SELECT c.relname AS table_name, r.rolname AS owner, c.relnatts::text AS columns, COALESCE((SELECT string_agg(k.conname, ',' ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid = c.oid), '') AS constraints, COALESCE((SELECT string_agg(i.relname, ',' ORDER BY i.relname) FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = c.oid), '') AS indexes, COALESCE((SELECT string_agg(g.grantee || ':' || g.privilege_type, ',' ORDER BY g.grantee, g.privilege_type) FROM information_schema.role_table_grants g WHERE g.table_name = c.relname), '') AS acl FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND c.relname IN ('authz_log','authorization_decisions','market_grant','market_lease','market_session','outbox_events','task_run') AND r.rolname = 'mfg' ORDER BY c.relname";
}

function quotedLabIds(ids) {
  return ids.map((id) => `'${labId(id, 'fixture')}'`).join(',');
}

export function n502NeighborSnapshotSql() {
  const tasks = [QMS_FIXTURE.taskId, WRITE_GATE_FIXTURE.taskId, D1_N8_FIXTURE.taskId, D1_N6_FIXTURE.taskId, D1_N9_FIXTURE.taskId, D1_N502_CONTROL_FIXTURE.taskId];
  const sessions = [QMS_FIXTURE.sessionId, WRITE_GATE_FIXTURE.sessionId, D1_N8_FIXTURE.sessionId, D1_N6_FIXTURE.sessionId, D1_N9_FIXTURE.sessionId, D1_N502_CONTROL_FIXTURE.sessionId];
  const grants = [QMS_FIXTURE.grantId, WRITE_GATE_FIXTURE.grantId, D1_N8_FIXTURE.grantId, D1_N6_FIXTURE.grantId, D1_N9_FIXTURE.grantId, D1_N502_CONTROL_FIXTURE.grantId];
  return `SELECT 'task_run' AS rel, count(*)::text AS n, COALESCE(md5(string_agg(id || ':' || status, ',' ORDER BY id)), '') AS digest FROM task_run WHERE id IN (${quotedLabIds(tasks)}) UNION ALL SELECT 'market_session', count(*)::text, COALESCE(md5(string_agg(session_id || ':' || status, ',' ORDER BY session_id)), '') FROM market_session WHERE session_id IN (${quotedLabIds(sessions)}) UNION ALL SELECT 'market_lease', count(*)::text, COALESCE(md5(string_agg(lease_id || ':' || status, ',' ORDER BY lease_id)), '') FROM market_lease WHERE session_id IN (${quotedLabIds(sessions)}) UNION ALL SELECT 'market_grant', count(*)::text, COALESCE(md5(string_agg(grant_id || ':' || status, ',' ORDER BY grant_id)), '') FROM market_grant WHERE grant_id IN (${quotedLabIds(grants)})`;
}

function isN8OwnerSql(sql) {
  return N8_FAULT_TABLES.some((table) => sql === n8RenameAway(table) || sql === n8RenameBack(table) || sql === n8SnapshotSql(table))
    || deferStopSessions().some((sessionId) => sql === stopConsumeDeferAdd(sessionId))
    || sql === stopConsumeDeferDrop()
    || sql === stopConsumeSessionSnapshotSql()
    || sql === n502LeaseAway()
    || sql === n502LeaseBack()
    || sql === n502LeaseSnapshotSql()
    || sql === n502ConstraintAdd()
    || sql === n502ConstraintDrop()
    || sql === n502CatalogSnapshotSql()
    || sql === n502NeighborSnapshotSql();
}

export function psqlCommand(target, sql) {
  const checked = assertLabDbTarget(target);
  if (!checked.ok) throw Object.assign(new Error(checked.reasons[0]), { code: checked.reasons[0] });
  const ownerSql = isN8OwnerSql(sql);
  if ((/^(REVOKE|GRANT)\b/i.test(sql) || ownerSql) && target?.ownerInjection !== true) {
    throw Object.assign(new Error('db-role'), { code: 'db-role' });
  }
  const allowedRelation = /(market_grant|authorization_decisions|policy|market_session|market_lease|task_run_lease_binding|task_run|audit_event|erp_audit_event|runtime_audit_event|authz_log|outbox_events|information_schema|pg_constraint)/;
  if (!ownerSql && (!/^(SELECT|DELETE|UPDATE|REVOKE|GRANT)\b/i.test(sql) || !allowedRelation.test(sql))) {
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
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw Object.assign(new Error('psql-parse'), { code: 'psql-parse' });
      const out = {};
      for (const column of columns) {
        if (!Object.prototype.hasOwnProperty.call(row, column)) throw Object.assign(new Error('psql-parse'), { code: 'psql-parse' });
        let value = row[column];
        if (column === 'environment' && typeof value === 'string') {
          try { value = JSON.parse(value); } catch { /* handled fail-closed by caller */ }
        }
        out[column] = value;
      }
      return out;
    }),
  };
}

function jsonAggregate(innerSelect, columns) {
  if (!Array.isArray(columns) || columns.length === 0) throw Object.assign(new Error('psql-columns'), { code: 'psql-columns' });
  const fields = columns.map((column) => `'${column}', ${column}`).join(', ');
  return `SELECT coalesce(json_agg(json_build_object(${fields})), '[]'::json) FROM (${innerSelect}) AS wave2_rows`;
}

export function deleteCapturedDecisionSql(ctx, decisionId, action, decision) {
  const tenantId = labId(ctx.tenantId, 'tenant');
  const sessionId = labId(ctx.sessionId, 'session');
  const taskRunId = labId(ctx.taskRunId, 'task-run');
  const grantId = labId(ctx.grantId, 'grant');
  const id = labId(decisionId, 'decision-id');
  if (!scopedDecisionCleanupSessions().has(sessionId)) {
    throw Object.assign(new Error('cleanup-scope'), { code: 'cleanup-scope' });
  }
  if (action !== 'qms.tool.invoke' || (decision !== 'PERMIT' && decision !== 'DENY')) {
    throw Object.assign(new Error('cleanup-scope'), { code: 'cleanup-scope' });
  }
  return `DELETE FROM authorization_decisions WHERE id = '${id}' AND tenant_id = '${tenantId}' AND action = '${action}' AND decision = '${decision}' AND environment->>'sessionId' = '${sessionId}' AND environment->>'taskRunId' = '${taskRunId}' AND environment->>'grantId' = '${grantId}'`;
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
      'x-eaagp-grant-id': ctx?.grantId ?? '',
      'x-eaagp-delegated-by': ctx?.delegatedBy ?? '',
      'x-eaagp-resource-id': resource,
      ...(ctx?.principal ? { 'x-eaagp-principal': String(ctx.principal) } : {}),
    },
    servername: 'localhost',
    rejectUnauthorized: true,
  };
  if (ctx?.caFile) request.caFile = ctx.caFile;
  if (ctx?.nodeCertFile) request.nodeCertFile = ctx.nodeCertFile;
  if (ctx?.nodeKeyFile) request.nodeKeyFile = ctx.nodeKeyFile;
  if (ctx?.runDir) request.runDir = ctx.runDir;
  return request;
}

function errorEnvelope(body) {
  return body?.error && typeof body.error === 'object' ? body.error : (body ?? {});
}

function errorOf(body) {
  const err = errorEnvelope(body);
  const details = err?.details && typeof err.details === 'object' ? err.details : {};
  return {
    code: err?.code ?? null,
    detailReason: details.reason ?? err?.reason ?? null,
    retryable: details.retryable === true || err?.retryable === true,
    audits: err?.audits ?? details.audits ?? [],
    details,
  };
}

function taskRunSql(taskRunId, sessionId) {
  const id = labId(taskRunId, 'task-run');
  if (!sessionId) return `SELECT status FROM task_run WHERE id = '${id}'`;
  return `SELECT status FROM task_run WHERE id = '${id}' AND session_id = '${labId(sessionId, 'session')}'`;
}

export function n9LeaseScope(taskRunId, sessionId) {
  return `lease_id IN (SELECT lease_id FROM task_run_lease_binding WHERE task_run_id = '${labId(taskRunId, 'task-run')}' AND session_id = '${labId(sessionId, 'session')}' AND status = 'ACTIVE')`;
}

export function n9InjectSql(mode, taskRunId, sessionId) {
  const scope = n9LeaseScope(taskRunId, sessionId);
  if (mode === 'expiry') return `UPDATE market_lease SET expires_at = now() - interval '1 second' WHERE ${scope} AND status = 'ACTIVE'`;
  if (mode === 'stale-generation') return `UPDATE market_lease SET lease_generation = lease_generation + 1 WHERE ${scope} AND status = 'ACTIVE'`;
  throw Object.assign(new Error('mode'), { code: 'mode' });
}

export function n9RestoreSql(mode, taskRunId, sessionId, literal) {
  const scope = n9LeaseScope(taskRunId, sessionId);
  const column = mode === 'expiry' ? 'expires_at' : mode === 'stale-generation' ? 'lease_generation' : '';
  if (!column) throw Object.assign(new Error('mode'), { code: 'mode' });
  return `UPDATE market_lease SET ${column} = ${literal} WHERE ${scope} AND status = 'ACTIVE'`;
}

export function n9BindingSql(taskRunId, sessionId) {
  return `SELECT status, lease_generation::text AS lease_generation FROM task_run_lease_binding WHERE task_run_id = '${labId(taskRunId, 'task-run')}' AND session_id = '${labId(sessionId, 'session')}'`;
}

export function n9AuditCountSql(taskRunId) {
  return `SELECT count(*)::text AS n FROM authz_log WHERE resource = 'task_run:${labId(taskRunId, 'task-run')}'`;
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
]);

function bindFixture(input, fixture) {
  const pairs = [
    ['tenantId', fixture.tenantId],
    ['sessionId', fixture.sessionId],
    ['taskRunId', fixture.taskId],
    ['grantId', fixture.grantId],
    ['permitCallId', fixture.callId],
    ['callId', fixture.callId],
    ['delegatedBy', fixture.delegatedBy],
  ];
  for (const [key, expected] of pairs) {
    if (input?.[key] != null && input[key] !== expected) {
      throw Object.assign(new Error('fixture-mismatch'), { code: 'fixture-mismatch' });
    }
  }
  return {
    ...input,
    tenantId: fixture.tenantId,
    sessionId: fixture.sessionId,
    taskRunId: fixture.taskId,
    grantId: fixture.grantId,
    permitCallId: fixture.callId,
    callId: fixture.callId,
    delegatedBy: fixture.delegatedBy,
    leaseId: fixture.leaseId,
  };
}

function fixtureStamp(fixture, captured) {
  return {
    fixtureSessionId: fixture.sessionId,
    fixtureTaskId: fixture.taskId,
    fixtureGrantId: fixture.grantId,
    fixtureCallId: fixture.callId,
    capturedDecisionId: captured?.id ?? null,
    decisionSource: captured ? 'real-governance-call' : null,
  };
}

export const N6_EPOCH_FROZEN_PRODUCT_EVIDENCE = Object.freeze({
  routePostsDecisionIdOnly: 'governance/src/fleet-v1.ts:1419-1440',
  epochCheckOnlyForInFlightTargets: 'governance/src/task-run-revocation.ts:360-395',
  qmsStopHookConsumesMatchingEpoch: 'governance/src/integrations/qms-mcp-server.ts:479-492',
  secondRevokeDoesNotBumpEpoch: 'governance/src/market/grant.ts:1329-1331',
});

export function buildD1Plan(ctx = {}) {
  const n8ctx = bindFixture({ db: ctx.db }, D1_N8_FIXTURE);
  const n502ctx = bindFixture({ db: ctx.db }, D1_N502_FIXTURE);
  const n6ctx = bindFixture({ db: ctx.db }, D1_N6_FIXTURE);
  const n9ctx = bindFixture({ db: ctx.db }, D1_N9_FIXTURE);
  const db = ctx.db ?? WAVE2_LAB_DB;
  const n8 = N8_SPECS.map((spec) => ({
    caseId: spec.caseId,
    injected: false,
    execution: 'NOT_RUN',
    fixture: fixtureStamp(D1_N8_FIXTURE, null),
    fault: spec.relation
      ? { kind: 'rename', apply: n8RenameAway(spec.relation), clear: n8RenameBack(spec.relation), snapshot: n8SnapshotSql(spec.relation) }
      : { kind: 'proxy', name: spec.proxyFault, component: 'wave2-fault-proxy.mjs', url: faultProxyUrl(), forwardsToGovernance: false, measurement: 'NOT_RUN' },
    request: httpRequest(spec.path(n8ctx), { decisionId: 'captured-decision' }),
    probe: taskRunSql(n8ctx.taskRunId, n8ctx.sessionId),
  }));
  return {
    schema: 'wave2-d1-injection-plan-20261227',
    runStatus: 'NOT RUN',
    executionAuthorized: false,
    d1Complete: false,
    ownerNotRunDecision: OWNER_NOT_RUN_DECISION,
    ownerAcceptedNotRunCases: [...OWNER_ACCEPTED_NOT_RUN_CASES],
    origin: WAVE2_LAB_ORIGIN,
    db: { host: db.host, port: db.port, database: db.database, role: 'mfg' },
    cases: [
      ...n8,
      {
        caseId: 'N8-502-b-run-helper',
        injected: false,
        execution: 'NOT_RUN',
        fixture: fixtureStamp(D1_N502_FIXTURE, null),
        fault: { kind: 'task-run-check', apply: n502ConstraintAdd(), clear: n502ConstraintDrop(), stopDeferAdd: stopConsumeDeferAdd(D1_N502_FIXTURE.sessionId), stopDeferDrop: stopConsumeDeferDrop(), controlFixture: D1_N502_CONTROL_FIXTURE.sessionId },
        request: httpRequest(`/api/v1/market/sessions/${n502ctx.sessionId}/authorization-decision`, { decisionId: 'captured-decision', taskRunId: n502ctx.taskRunId }),
        probe: taskRunSql(n502ctx.taskRunId, n502ctx.sessionId),
      },
      {
        caseId: 'N6-node-cached-old-allow-replay',
        injected: false,
        execution: 'NOT_RUN',
        nodeAgentCache: false,
        trackedInItem: 221,
        ...ownerNotRunStamp('N6-node-cached-old-allow-replay'),
        cache: { kind: 'isolated-decision-replay', nodeAgentCache: false, effect: 'PERMIT', measurement: 'NOT_RUN' },
        request: httpRequest('/api/v1/integrations/qms/mcp', { tool: 'qms.search_quality_records' }),
        probe: 'SELECT decision FROM authorization_decisions WHERE tenant_id = $lab',
      },
      {
        caseId: 'N6-old-epoch-decision-409',
        injected: false,
        execution: 'NOT_RUN',
        blockedByFrozenProduct: true,
        legallyReproducible: false,
        forged409Forbidden: true,
        directDecisionInsertForbidden: true,
        trackedInItem: 221,
        measurement: 'NOT_RUN',
        reasons: ['epoch-stale-not-legally-reproducible'],
        ...ownerNotRunStamp('N6-old-epoch-decision-409'),
        evidence: N6_EPOCH_FROZEN_PRODUCT_EVIDENCE,
        fixture: fixtureStamp(D1_N6_FIXTURE, null),
      },
      {
        caseId: 'N9-lease-expiry-while-authorized',
        injected: false,
        execution: 'NOT_RUN',
        sql: n9InjectSql('expiry', n9ctx.taskRunId, n9ctx.sessionId),
        fault: {
          table: 'market_lease',
          column: 'expires_at',
          scopeTable: 'task_run_lease_binding',
          save: n9SelectSql('expiry', n9ctx.taskRunId, n9ctx.sessionId),
          apply: n9InjectSql('expiry', n9ctx.taskRunId, n9ctx.sessionId),
          restore: `UPDATE market_lease SET expires_at = <saved_utc_iso> WHERE ${n9LeaseScope(n9ctx.taskRunId, n9ctx.sessionId)} AND status = 'ACTIVE'`,
        },
        probe: taskRunSql(n9ctx.taskRunId, n9ctx.sessionId),
        bindingProbe: n9BindingSql(n9ctx.taskRunId, n9ctx.sessionId),
        auditProbe: n9AuditCountSql(n9ctx.taskRunId),
        request: httpRequest(`/api/v1/task-runs/${n9ctx.taskRunId}/complete`, {}),
        cleanup: 'restore market_lease.expires_at via finally and verify readback',
        fixture: fixtureStamp(D1_N9_FIXTURE, null),
      },
      {
        caseId: 'N9-lease-stale-generation-while-authorized',
        injected: false,
        execution: 'NOT_RUN',
        sql: n9InjectSql('stale-generation', n9ctx.taskRunId, n9ctx.sessionId),
        fault: {
          table: 'market_lease',
          column: 'lease_generation',
          scopeTable: 'task_run_lease_binding',
          save: n9SelectSql('stale-generation', n9ctx.taskRunId, n9ctx.sessionId),
          apply: n9InjectSql('stale-generation', n9ctx.taskRunId, n9ctx.sessionId),
          restore: `UPDATE market_lease SET lease_generation = <saved_generation> WHERE ${n9LeaseScope(n9ctx.taskRunId, n9ctx.sessionId)} AND status = 'ACTIVE'`,
        },
        probe: taskRunSql(n9ctx.taskRunId, n9ctx.sessionId),
        bindingProbe: n9BindingSql(n9ctx.taskRunId, n9ctx.sessionId),
        auditProbe: n9AuditCountSql(n9ctx.taskRunId),
        request: httpRequest(`/api/v1/task-runs/${n9ctx.taskRunId}/complete`, {}),
        cleanup: 'restore market_lease.lease_generation via finally and verify readback',
        fixture: fixtureStamp(D1_N9_FIXTURE, null),
      },
      {
        caseId: 'DSH-full-task',
        injected: false,
        execution: 'NOT_RUN',
        taskCompleted: false,
        trackedInItem: 221,
        ...ownerNotRunStamp('DSH-full-task'),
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
  if (isSelect(spec.sql) && result?.stdout != null && !result.rows) {
    return spec.format === 'json'
      ? parsePsqlJsonRows(result.stdout, spec.columns)
      : parsePsqlTuples(result.stdout, spec.columns);
  }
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
  const passedCount = list.filter((item) => item?.ok === true && item?.verdict === 'PASS' && item?.exclusion !== true && !D1_EXCLUSIONS.has(String(item?.caseId ?? item?.id ?? ''))).length;
  const ownerAcceptedNotRunCount = list.filter((item) => isOwnerAcceptedNotRunCase(item)).length;
  const failed = blocking.length > 0;
  return {
    ok: !failed,
    exitCode: failed ? 1 : 0,
    code: failed ? 'WAVE2_D1_FAIL' : 'WAVE2_D1_EXECUTED',
    runStatus: failed ? 'EXECUTED_LAB_ONLY_FAIL' : 'EXECUTED_LAB_ONLY',
    d1Complete: false,
    passedCount,
    ownerAcceptedNotRunCount,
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
  'N6-old-epoch-decision-409': Object.freeze([
    'tracked in item 221; Owner 2026-12-28 07:48 CST (item 234 e3456 Option A) accepted NOT RUN',
    'blocked by frozen product: fleet-v1.ts:1419-1440 route does not pass revocationEpoch',
    'task-run-revocation.ts:360-395 epoch check applies only to in-flight targets',
    'qms-mcp-server.ts:479-492 matching-epoch STOP is consumed in the same tool call',
    'grant.ts:1329-1331 second revoke does not bump revocation_epoch',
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
    throw Object.assign(new Error('proxy-is-not-governance'), { code: 'proxy-is-not-governance' });
  }
  const bound = bindFixture(ctx, D1_N8_FIXTURE);
  const target = bound.db;
  const owner = labOwnerTarget(target);
  await queryChecked(adapters, target, {
    name: 'n8-grant-prepare',
    sql: `UPDATE market_grant SET status = 'REVOKED', revoked_at = now(), revoked_by = 'wave2-b3', revoke_reason = 'wave2-b3 n8 grant stop' WHERE grant_id = '${labId(bound.grantId, 'grant')}' AND tenant_id = '${labId(bound.tenantId, 'tenant')}' AND status = 'ACTIVE'`,
  });
  const captured = await captureUnconsumedStopDecision(adapters, owner, bound);
  const beforeSql = taskRunSql(bound.taskRunId, bound.sessionId);
  const before = await queryChecked(adapters, target, { name: 'task-run-before', sql: beforeSql, columns: ['status'] });
  const relation = RELATIONS[spec.relation];
  const beforeSnap = await queryChecked(adapters, owner, { name: 'n8-snapshot-before', sql: n8SnapshotSql(relation), columns: N8_SNAPSHOT_COLUMNS });
  if (beforeSnap.rows?.[0]?.table_name !== relation || beforeSnap.rows?.[0]?.owner !== 'mfg') {
    throw Object.assign(new Error('schema-snapshot'), { code: 'schema-snapshot' });
  }
  let renamed = false;
  let judged = null;
  try {
    await queryChecked(adapters, owner, { name: 'n8-rename-away', sql: n8RenameAway(relation) });
    renamed = true;
    const request = httpRequest(spec.path(bound), { decisionId: captured.id }, bound);
    if (request.body.callId || request.body.revocationEpoch != null) {
      throw Object.assign(new Error('decision-body'), { code: 'decision-body' });
    }
    const response = await adapters.http(request);
    const source = judgeFaultResponseSource({ requestUrl: response.requestUrl ?? request.url, responseSource: response.responseSource });
    if (!source.ok) {
      judged = { ok: false, verdict: 'NOT RUN', caseId: spec.caseId, injected: false, execution: 'NOT_RUN', reasons: source.reasons, requestUrl: response.requestUrl ?? request.url, ...fixtureStamp(D1_N8_FIXTURE, captured) };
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
    judged.status = response.status ?? null;
    judged.code = error.code;
    judged.detailReason = error.detailReason;
    judged.requestUrl = response.requestUrl ?? request.url;
    judged.responseSource = response.responseSource ?? 'governance';
    judged.faultMethod = 'owner-safe-reversible-table-rename';
    judged.faultTable = relation;
    judged.snapshotRestored = false;
    Object.assign(judged, fixtureStamp(D1_N8_FIXTURE, captured));
    return judged;
  } finally {
    let restoreFailed = false;
    if (renamed) {
      try {
        await queryChecked(adapters, owner, { name: 'n8-rename-back', sql: n8RenameBack(relation) });
        const afterSnap = await queryChecked(adapters, owner, { name: 'n8-snapshot-after', sql: n8SnapshotSql(relation), columns: N8_SNAPSHOT_COLUMNS });
        if (rowHash(beforeSnap.rows) !== rowHash(afterSnap.rows)) {
          restoreFailed = true;
          if (judged) {
            judged.ok = false;
            judged.verdict = 'FAIL';
            judged.snapshotRestored = false;
            judged.reasons = [...(judged.reasons ?? []), 'schema-not-restored'];
          } else {
            throw Object.assign(new Error('schema-not-restored'), { code: 'schema-not-restored' });
          }
        } else if (judged) {
          judged.snapshotRestored = true;
        }
      } catch (error) {
        restoreFailed = true;
        if (error.code === 'schema-not-restored' || error.code === 'cleanup' || String(error.message ?? '').includes('cleanup')) throw error;
        if (judged) {
          judged.ok = false;
          judged.verdict = 'FAIL';
          judged.snapshotRestored = false;
          judged.reasons = [...(judged.reasons ?? []), 'rename-not-restored'];
        } else {
          throw Object.assign(new Error('rename-not-restored'), { code: 'rename-not-restored' });
        }
      }
    }
    if (!restoreFailed && captured?.id) {
      try {
        await queryChecked(adapters, target, {
          name: 'n8-decision-cleanup',
          sql: deleteCapturedDecisionSql(bound, captured.id, 'qms.tool.invoke', 'DENY'),
        });
      } catch {
        if (judged) {
          judged.ok = false;
          judged.verdict = 'FAIL';
          judged.reasons = [...new Set([...(judged.reasons ?? []), 'decision-cleanup'])];
        }
      }
    }
  }
}

const N502_CATALOG_COLUMNS = ['table_name', 'owner', 'columns', 'constraints', 'indexes', 'acl'];
const N502_NEIGHBOR_COLUMNS = ['rel', 'n', 'digest'];
const N502_STOP_DEFER_REASON = 'The QMS grant-stop hook calls consumeGrantDecisionForSession in the same tool call. A temporary session-scoped CHECK constraint on market_session (session_id <> target OR status <> TERMINATED) leaves market_lease intact for real mTLS+RIT authentication and real PDP STOP DENY capture, while causing the stop-hook transaction to roll back cleanly so the session stays READY, lease stays ACTIVE, and task_run stays RUNNING until the explicit authorization-decision POST.';

export function n502AuditQuerySql(sessionId, decisionId, { groupByEvent = false } = {}) {
  const safeSessionId = labId(sessionId, 'session');
  const safeDecisionId = labId(decisionId, 'decision-id');
  const scoped = `(SELECT data_scope FROM authz_log WHERE resource = 'market_session:${safeSessionId}' OFFSET 0) AS scoped_authz_log`;
  const predicate = `(data_scope::jsonb)->>'event' = 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED' AND (data_scope::jsonb)->>'decisionId' = '${safeDecisionId}'`;
  if (groupByEvent) {
    return `SELECT count(*)::text AS n, (data_scope::jsonb)->>'event' AS event FROM ${scoped} WHERE ${predicate} GROUP BY (data_scope::jsonb)->>'event'`;
  }
  return `SELECT count(*)::text AS n, '' AS event FROM ${scoped} WHERE ${predicate}`;
}

function failCase(reasons, extra = {}) {
  return { ok: false, verdict: 'FAIL', caseId: 'N8-502-b-run-helper', injected: true, reasons, ...extra };
}

async function revokeGrant(adapters, target, fixture, name) {
  await queryChecked(adapters, target, {
    name,
    sql: `UPDATE market_grant SET status = 'REVOKED', revoked_at = now(), revoked_by = 'wave2-b3', revoke_reason = 'wave2-b3 n502 grant stop' WHERE grant_id = '${labId(fixture.grantId, 'grant')}' AND tenant_id = '${labId(fixture.tenantId, 'tenant')}' AND status = 'ACTIVE'`,
  });
}

async function captureUnconsumedStopDecision(adapters, owner, bound) {
  const beforeSnap = await queryChecked(adapters, owner, {
    name: 'stop-defer-snapshot-before',
    sql: stopConsumeSessionSnapshotSql(),
    columns: ['table_name', 'owner', 'columns', 'rowcount', 'constraints'],
  });
  if (beforeSnap.rows?.[0]?.table_name !== 'market_session' || beforeSnap.rows?.[0]?.owner !== 'mfg') {
    throw Object.assign(new Error('schema-snapshot'), { code: 'schema-snapshot' });
  }
  await queryChecked(adapters, owner, { name: 'stop-defer-add', sql: stopConsumeDeferAdd(bound.sessionId) });
  let captured;
  try {
    captured = await captureToolDecision(bound, adapters, {
      effect: 'DENY',
      policyId: 'pol.grant.revoked.stop',
      reasonCode: 'GRANT_REVOKED',
    });
  } finally {
    await queryChecked(adapters, owner, { name: 'stop-defer-drop', sql: stopConsumeDeferDrop() });
    const afterSnap = await queryChecked(adapters, owner, {
      name: 'stop-defer-snapshot-after',
      sql: stopConsumeSessionSnapshotSql(),
      columns: ['table_name', 'owner', 'columns', 'rowcount', 'constraints'],
    });
    if (rowHash(beforeSnap.rows) !== rowHash(afterSnap.rows)) {
      throw Object.assign(new Error('schema-not-restored'), { code: 'schema-not-restored' });
    }
  }
  return captured;
}

async function runN8502Control(ctx, adapters, owner) {
  const bound = bindFixture(ctx, D1_N502_CONTROL_FIXTURE);
  await revokeGrant(adapters, bound.db, bound, 'n502c-grant-prepare');
  const captured = await captureUnconsumedStopDecision(adapters, owner, bound);
  const request = httpRequest(`/api/v1/market/sessions/${bound.sessionId}/authorization-decision`, { decisionId: captured.id, taskRunId: bound.taskRunId }, bound);
  const response = await adapters.http(request);
  const reasons = [];
  const source = judgeFaultResponseSource({ requestUrl: response.requestUrl ?? request.url, responseSource: response.responseSource });
  if (!source.ok || response.responseSource !== 'governance') reasons.push('control-source');
  if (Number(response.status) === 502 || response.body?.ok !== true) reasons.push('control-faulted');
  if (response.body?.session?.afterStatus !== 'TERMINATED') reasons.push('control-session');
  const leases = response.body?.leases ?? [];
  if (!leases.some((lease) => lease.afterStatus === 'REVOKED' && lease.changed === true)) reasons.push('control-lease');
  const submission = response.body?.runSubmission ?? {};
  if (submission.ok !== true || submission.transport !== 'in_process_helper' || (submission.failed ?? []).length !== 0) reasons.push('control-submission');
  const session = await queryChecked(adapters, bound.db, { name: 'n502c-session', sql: `SELECT status FROM market_session WHERE session_id = '${bound.sessionId}' AND tenant_id = '${bound.tenantId}'`, columns: ['status'] });
  const lease = await queryChecked(adapters, bound.db, { name: 'n502c-lease', sql: `SELECT status FROM market_lease WHERE session_id = '${bound.sessionId}' AND tenant_id = '${bound.tenantId}'`, columns: ['status'] });
  const task = await queryChecked(adapters, bound.db, { name: 'n502c-task', sql: taskRunSql(bound.taskRunId, bound.sessionId), columns: ['status'] });
  if (session.rows?.[0]?.status !== 'TERMINATED') reasons.push('control-session');
  if (lease.rows?.[0]?.status !== 'REVOKED') reasons.push('control-lease');
  if (task.rows?.[0]?.status !== 'TERMINATION_REQUESTED') reasons.push('control-task');
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)], status: response.status ?? null, sessionId: bound.sessionId, decisionId: captured.id };
}

async function runN8502(ctx, adapters) {
  const bound = bindFixture(ctx, D1_N502_FIXTURE);
  const target = bound.db;
  const owner = labOwnerTarget(target);
  const catalogBefore = await queryChecked(adapters, owner, { name: 'n502-catalog-before', sql: n502CatalogSnapshotSql(), columns: N502_CATALOG_COLUMNS });
  if (!catalogBefore.rows?.some((row) => row.table_name === 'task_run' && row.owner === 'mfg')) {
    throw Object.assign(new Error('schema-snapshot'), { code: 'schema-snapshot' });
  }
  const control = await runN8502Control(ctx, adapters, owner);
  if (!control.ok) return failCase(['control-path', ...control.reasons], { controlStatus: control.status, leaseHideReason: N502_STOP_DEFER_REASON, stopDeferReason: N502_STOP_DEFER_REASON });
  const neighborsBefore = await queryChecked(adapters, owner, { name: 'n502-neighbors-before', sql: n502NeighborSnapshotSql(), columns: N502_NEIGHBOR_COLUMNS });
  await revokeGrant(adapters, target, bound, 'n502-grant-prepare');
  const captured = await captureUnconsumedStopDecision(adapters, owner, bound);
  const catalogRestored = await queryChecked(adapters, owner, { name: 'n502-catalog-before', sql: n502CatalogSnapshotSql(), columns: N502_CATALOG_COLUMNS });
  if (rowHash(catalogBefore.rows) !== rowHash(catalogRestored.rows)) {
    throw Object.assign(new Error('schema-not-restored'), { code: 'schema-not-restored' });
  }
  await queryChecked(adapters, owner, { name: 'n502-constraint-add', sql: n502ConstraintAdd() });
  let result = null;
  let restoreError = null;
  try {
    const armed = await queryChecked(adapters, owner, { name: 'n502-catalog-fault', sql: n502CatalogSnapshotSql(), columns: N502_CATALOG_COLUMNS });
    const taskCatalog = (armed.rows ?? []).find((row) => row.table_name === 'task_run');
    if (!String(taskCatalog?.constraints ?? '').includes('wave2_n8502_block_termination') || rowHash(armed.rows) === rowHash(catalogBefore.rows)) {
      throw Object.assign(new Error('fault-not-armed'), { code: 'fault-not-armed' });
    }
    const before = await queryChecked(adapters, target, { name: 'n502-task-before', sql: taskRunSql(bound.taskRunId, bound.sessionId), columns: ['status'] });
    const auditBefore = await queryChecked(adapters, target, {
      name: 'n502-audit-before',
      sql: n502AuditQuerySql(bound.sessionId, captured.id, { groupByEvent: false }),
      columns: ['n', 'event'],
    });
    const outboxBefore = await queryChecked(adapters, target, {
      name: 'n502-outbox-before',
      sql: `SELECT count(*)::text AS n, '' AS event_type FROM outbox_events WHERE aggregate_type = 'market_session' AND aggregate_id = '${bound.sessionId}' AND event_type = 'market.session.terminated.v1'`,
      columns: ['n', 'event_type'],
    });
    if (auditBefore.rows?.[0]?.n !== '0') throw Object.assign(new Error('audit-preexisting'), { code: 'audit-preexisting' });
    if (outboxBefore.rows?.[0]?.n !== '0') throw Object.assign(new Error('outbox-preexisting'), { code: 'outbox-preexisting' });
    const request = httpRequest(`/api/v1/market/sessions/${bound.sessionId}/authorization-decision`, { decisionId: captured.id, taskRunId: bound.taskRunId }, bound);
    const response = await adapters.http(request);
    const source = judgeFaultResponseSource({ requestUrl: response.requestUrl ?? request.url, responseSource: response.responseSource });
    if (!source.ok) {
      result = failCase(source.reasons, { responseSource: response.responseSource ?? null, ...fixtureStamp(D1_N502_FIXTURE, captured) });
    } else {
      const after = await queryChecked(adapters, target, { name: 'n502-task-after', sql: taskRunSql(bound.taskRunId, bound.sessionId), columns: ['status'] });
      const session = await queryChecked(adapters, target, { name: 'n502-session', sql: `SELECT status FROM market_session WHERE session_id = '${bound.sessionId}' AND tenant_id = '${bound.tenantId}'`, columns: ['status'] });
      const lease = await queryChecked(adapters, target, { name: 'n502-lease', sql: `SELECT status FROM market_lease WHERE session_id = '${bound.sessionId}' AND tenant_id = '${bound.tenantId}'`, columns: ['status'] });
      const grant = await queryChecked(adapters, target, { name: 'n502-grant', sql: `SELECT status FROM market_grant WHERE grant_id = '${bound.grantId}' AND tenant_id = '${bound.tenantId}'`, columns: ['status'] });
      const decision = await queryChecked(adapters, target, {
        name: 'n502-decision',
        sql: `SELECT id FROM authorization_decisions WHERE id = '${captured.id}' AND tenant_id = '${bound.tenantId}' AND environment->>'sessionId' = '${bound.sessionId}'`,
        columns: ['id'],
      });
      const audit = await queryChecked(adapters, target, {
        name: 'n502-audit-after',
        sql: n502AuditQuerySql(bound.sessionId, captured.id, { groupByEvent: true }),
        columns: ['n', 'event'],
      });
      const outbox = await queryChecked(adapters, target, {
        name: 'n502-outbox-after',
        sql: `SELECT count(*)::text AS n, event_type FROM outbox_events WHERE aggregate_type = 'market_session' AND aggregate_id = '${bound.sessionId}' AND event_type = 'market.session.terminated.v1' GROUP BY event_type`,
        columns: ['n', 'event_type'],
      });
      const error = errorOf(response.body);
      const details = error.details;
      const submission = details.runSubmission ?? {};
      const failedText = JSON.stringify(submission.failed ?? []);
      const reasons = [];
      const judged = evaluateN8Case({
        caseId: 'N8-502-b-run-helper',
        injected: true,
        status: response.status,
        code: error.code,
        retryable: details.retryable === true,
        audits: (audit.rows ?? []).map((row) => row.event),
        taskRunMutated: JSON.stringify(before.rows ?? []) !== JSON.stringify(after.rows ?? []),
      });
      if (details.retryable !== true) reasons.push('retryable');
      if (details.decisionId !== captured.id) reasons.push('decision-id');
      if (details.sessionId !== bound.sessionId) reasons.push('session-id');
      if (session.rows?.[0]?.status !== 'TERMINATED' || details.sessionTerminated !== true) reasons.push('session-terminated');
      if (lease.rows?.[0]?.status !== 'REVOKED' || details.leaseRevoked !== true) reasons.push('lease-revoked');
      if (grant.rows?.[0]?.status !== 'REVOKED') reasons.push('grant-revoked');
      if (decision.rows?.[0]?.id !== captured.id) reasons.push('decision-row');
      if (submission.transport !== 'in_process_helper' || (submission.submitted ?? []).length !== 0 || (submission.failed ?? []).length === 0) reasons.push('run-submission');
      if (!failedText.includes('wave2_n8502_block_termination')) reasons.push('fault-evidence');
      if (audit.rows?.[0]?.n !== '1' || audit.rows?.[0]?.event !== 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED') reasons.push('audit-count');
      if (outbox.rows?.[0]?.n !== '1' || outbox.rows?.[0]?.event_type !== 'market.session.terminated.v1') reasons.push('outbox-count');
      if ((after.rows?.[0]?.status ?? '') !== 'RUNNING') reasons.push('task-mutated');
      if ((after.rows?.[0]?.status ?? '') === 'COMPLETED') reasons.push('task-completed');
      if (response.responseSource !== 'governance' || (response.requestUrl ?? request.url) !== request.url) reasons.push('response-source');
      judged.reasons = [...(judged.reasons ?? []), ...reasons];
      judged.ok = judged.ok && reasons.length === 0;
      judged.verdict = judged.ok ? 'PASS' : 'FAIL';
      judged.requestUrl = response.requestUrl ?? request.url;
      judged.responseSource = response.responseSource ?? null;
      judged.governanceCalled = true;
      judged.auditCount = audit.rows?.[0]?.n ?? null;
      judged.leaseHideReason = N502_STOP_DEFER_REASON;
      judged.stopDeferReason = N502_STOP_DEFER_REASON;
      judged.controlStatus = control.status;
      judged.controlSessionId = control.sessionId;
      Object.assign(judged, fixtureStamp(D1_N502_FIXTURE, captured));
      result = judged;
    }
  } finally {
    try {
      await queryChecked(adapters, owner, { name: 'n502-constraint-drop', sql: n502ConstraintDrop() });
      const catalogAfter = await queryChecked(adapters, owner, { name: 'n502-catalog-after', sql: n502CatalogSnapshotSql(), columns: N502_CATALOG_COLUMNS });
      if (rowHash(catalogBefore.rows) !== rowHash(catalogAfter.rows)) {
        throw Object.assign(new Error('schema-not-restored'), { code: 'schema-not-restored' });
      }
      const neighborsAfter = await queryChecked(adapters, owner, { name: 'n502-neighbors-after', sql: n502NeighborSnapshotSql(), columns: N502_NEIGHBOR_COLUMNS });
      if (rowHash(neighborsBefore.rows) !== rowHash(neighborsAfter.rows)) {
        throw Object.assign(new Error('fixture-damaged'), { code: 'fixture-damaged' });
      }
    } catch (error) {
      restoreError = error;
    }
  }
  if (restoreError) {
    result = result ?? failCase([]);
    result.ok = false;
    result.verdict = 'FAIL';
    result.reasons = [...(result.reasons ?? []), restoreError.code || 'schema-not-restored'];
    return result;
  }
  if (!result?.ok) return result;
  const retry = await adapters.http(httpRequest(`/api/v1/market/sessions/${bound.sessionId}/authorization-decision`, { decisionId: captured.id, taskRunId: bound.taskRunId }, bound));
  const retryReasons = [];
  if (Number(retry?.status) !== 200 || retry?.body?.ok !== true) retryReasons.push(Number(retry?.status) === 502 ? 'retry-still-faulted' : 'retry-status');
  if (retry?.body?.session?.afterStatus !== 'TERMINATED' || retry?.body?.session?.changed !== false) retryReasons.push('retry-session');
  const retryLeases = retry?.body?.leases ?? [];
  if (!retryLeases.length || retryLeases.some((lease) => lease.changed !== false || lease.afterStatus !== 'REVOKED')) retryReasons.push('retry-lease');
  const submitted = retry?.body?.runSubmission?.submitted ?? [];
  if (retry?.body?.runSubmission?.ok !== true || retry?.body?.runSubmission?.transport !== 'in_process_helper' || submitted[0]?.toStatus !== 'TERMINATION_REQUESTED' || (retry?.body?.runSubmission?.failed ?? []).length !== 0) retryReasons.push('retry-submission');
  const taskRetry = await queryChecked(adapters, target, { name: 'n502-task-retry', sql: taskRunSql(bound.taskRunId, bound.sessionId), columns: ['status'] });
  const sessionRetry = await queryChecked(adapters, target, { name: 'n502-session-retry', sql: `SELECT status FROM market_session WHERE session_id = '${bound.sessionId}' AND tenant_id = '${bound.tenantId}'`, columns: ['status'] });
  const leaseRetry = await queryChecked(adapters, target, { name: 'n502-lease-retry', sql: `SELECT status FROM market_lease WHERE session_id = '${bound.sessionId}' AND tenant_id = '${bound.tenantId}'`, columns: ['status'] });
  const auditRetry = await queryChecked(adapters, target, {
    name: 'n502-audit-retry',
    sql: n502AuditQuerySql(bound.sessionId, captured.id, { groupByEvent: true }),
    columns: ['n', 'event'],
  });
  const outboxRetry = await queryChecked(adapters, target, {
    name: 'n502-outbox-retry',
    sql: `SELECT count(*)::text AS n, event_type FROM outbox_events WHERE aggregate_type = 'market_session' AND aggregate_id = '${bound.sessionId}' AND event_type = 'market.session.terminated.v1' GROUP BY event_type`,
    columns: ['n', 'event_type'],
  });
  if (taskRetry.rows?.[0]?.status !== 'TERMINATION_REQUESTED') retryReasons.push('retry-task');
  if (sessionRetry.rows?.[0]?.status !== 'TERMINATED') retryReasons.push('retry-session');
  if (leaseRetry.rows?.[0]?.status !== 'REVOKED') retryReasons.push('retry-lease');
  if (auditRetry.rows?.[0]?.n !== '1') retryReasons.push('retry-audit');
  if (outboxRetry.rows?.[0]?.n !== '1') retryReasons.push('retry-outbox');
  if (retryReasons.length) {
    result.ok = false;
    result.verdict = 'FAIL';
    result.reasons = [...(result.reasons ?? []), ...retryReasons];
  }
  result.retryStatus = retry?.status ?? null;
  result.retryTaskStatus = taskRetry.rows?.[0]?.status ?? null;
  return result;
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

const DECISION_SELECT_COLUMNS = Object.freeze(['id', 'action', 'decision', 'reason', 'request_id', 'environment']);

function decisionSelectorSql(ctx, action, decision) {
  const tenantId = labId(ctx.tenantId, 'tenant');
  const sessionId = labId(ctx.sessionId, 'session');
  const taskRunId = labId(ctx.taskRunId, 'task-run');
  const grantId = labId(ctx.grantId, 'grant');
  const inner = `SELECT ${DECISION_SELECT_COLUMNS.join(', ')} FROM authorization_decisions WHERE tenant_id = '${tenantId}' AND action = '${action}' AND decision = '${decision}' AND environment->>'sessionId' = '${sessionId}' AND environment->>'taskRunId' = '${taskRunId}' AND environment->>'grantId' = '${grantId}'`;
  return jsonAggregate(inner, DECISION_SELECT_COLUMNS);
}

function realDecisionRows(rows) {
  return (rows ?? []).filter((row) => row && row.source !== 'sql-insert' && row.forged !== true && row.realCall !== false);
}

function parseDecisionEnvironment(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

function hasValidRuntimeActor(actor, ctx) {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) return false;
  if (typeof actor.runtimeIdentity !== 'string' || actor.runtimeIdentity.trim() === '') return false;
  if (actor.tenantId !== ctx.tenantId) return false;
  if (actor.sessionId !== ctx.sessionId) return false;
  if (actor.taskId !== ctx.taskRunId) return false;
  if (actor.grantId !== ctx.grantId) return false;
  if (actor.delegatedBy !== ctx.delegatedBy) return false;
  return true;
}

export async function captureToolDecision(ctx, adapters, expected) {
  const callId = labId(ctx.permitCallId ?? ctx.callId, 'call');
  const action = 'qms.tool.invoke';
  const decision = expected.effect;
  const sql = decisionSelectorSql(ctx, action, decision);
  const columns = [...DECISION_SELECT_COLUMNS];
  const before = await queryChecked(adapters, ctx.db, { name: 'decision-before', sql, columns, format: 'json' });
  if (realDecisionRows(before.rows).length !== 0) {
    throw Object.assign(new Error('old-decision'), { code: 'old-decision' });
  }
  const request = httpRequest('/api/v1/integrations/qms/mcp', {
    jsonrpc: '2.0',
    id: callId,
    method: 'tools/call',
    params: {
      name: 'qms.search_quality_records',
      arguments: {
        tenantId: ctx.tenantId,
        sessionId: ctx.sessionId,
        taskId: ctx.taskRunId,
        grantId: ctx.grantId,
        delegatedBy: ctx.delegatedBy,
        callId,
        productNo: ctx.qmsSampleProductNo ?? LAB_SAMPLE_QMS_PRODUCT_NO,
      },
    },
  }, ctx);
  const response = await adapters.http(request);
  if (response?.responseSource === 'fault-proxy' || Number(response?.status) !== 200) {
    throw Object.assign(new Error('permit-capture'), { code: 'permit-capture' });
  }
  const after = await queryChecked(adapters, ctx.db, { name: 'decision-after', sql, columns, format: 'json' });
  const rows = realDecisionRows(after.rows);
  const row = rows.length === 1 ? rows[0] : null;
  const environment = parseDecisionEnvironment(row?.environment);
  const serverRequestId = row?.request_id ? String(row.request_id) : '';
  if (!row?.id || row.decision !== decision || row.action !== action || !serverRequestId || serverRequestId === callId || !environment) {
    throw Object.assign(new Error('permit-capture'), { code: 'permit-capture' });
  }
  if (
    environment.sessionId !== ctx.sessionId
    || environment.taskRunId !== ctx.taskRunId
    || environment.grantId !== ctx.grantId
    || !hasValidRuntimeActor(environment.runtimeActor, ctx)
  ) {
    throw Object.assign(new Error('permit-capture'), { code: 'permit-capture' });
  }
  const observedReasonCode = environment.reasonCode ?? row.reason ?? null;
  if (expected.policyId && environment.policyId !== expected.policyId) {
    throw Object.assign(new Error('permit-capture'), { code: 'permit-capture' });
  }
  if (expected.reasonCode && observedReasonCode !== expected.reasonCode) {
    throw Object.assign(new Error('permit-capture'), { code: 'permit-capture' });
  }
  return {
    id: labId(row.id, 'permit'),
    callId,
    requestId: serverRequestId,
    before: 0,
    after: 1,
    policyId: environment.policyId ?? null,
    reasonCode: observedReasonCode,
    runtimeActor: environment.runtimeActor,
    requestIdCorrelation: 'server-generated; selector not callId',
  };
}

async function captureRealPermit(ctx, adapters) {
  return captureToolDecision(ctx, adapters, { effect: 'PERMIT' });
}

async function runN6Epoch() {
  return notConnectedCase('N6-old-epoch-decision-409', 'epoch-stale-not-legally-reproducible', {
    blockedByFrozenProduct: true,
    legallyReproducible: false,
    forged409Forbidden: true,
    directDecisionInsertForbidden: true,
    trackedInItem: 221,
    d1CompleteClaimed: false,
    ownerWrittenDecisionRequired: true,
    ...ownerNotRunStamp('N6-old-epoch-decision-409'),
    b2: B2_DELIVERY['N6-old-epoch-decision-409'],
    evidence: N6_EPOCH_FROZEN_PRODUCT_EVIDENCE,
    codeReasons: [
      'governance/src/fleet-v1.ts:1419-1440 route posts decisionId only and does not pass revocationEpoch',
      'governance/src/task-run-revocation.ts:360-395 revocationEpoch check runs only for in-flight targets',
      'governance/src/integrations/qms-mcp-server.ts:479-492 matching-epoch STOP is consumed in the same tool call',
      'governance/src/market/grant.ts:1329-1331 second revoke does not bump revocation_epoch',
    ],
  });
}

async function runN9(mode, ctx, adapters) {
  const bound = bindFixture(ctx, D1_N9_FIXTURE);
  const taskRunId = labId(bound.taskRunId, 'task-run');
  const tenantId = labId(bound.tenantId, 'tenant');
  const captured = await captureRealPermit(bound, adapters);
  const auth = await queryChecked(adapters, bound.db, {
    name: 'n9-auth',
    sql: `SELECT id, decision FROM authorization_decisions WHERE id = '${captured.id}' AND tenant_id = '${tenantId}' AND decision = 'PERMIT' AND environment->>'sessionId' = '${bound.sessionId}' AND environment->>'taskRunId' = '${taskRunId}' AND environment->>'grantId' = '${bound.grantId}'`,
    columns: ['id', 'decision'],
  });
  const authorizationPassed = (auth.rows ?? []).some((row) => row.decision === 'PERMIT');
  if (!authorizationPassed) {
    return { ...evaluateN9LeaseFault({
      injected: true,
      mode,
      status: 409,
      authorizationPassed: false,
      errorCode: mode === 'expiry' ? 'LEASE_EXPIRED' : 'LEASE_GENERATION_STALE',
      completed: false,
      finalStatus: 'RUNNING',
    }), ...fixtureStamp(D1_N9_FIXTURE, captured) };
  }
  const column = mode === 'expiry' ? 'expires_at' : 'lease_generation';
  const saved = await queryChecked(adapters, bound.db, {
    name: 'n9-save',
    sql: n9SelectSql(mode, taskRunId, bound.sessionId),
    columns: [column],
  });
  const previous = saved.rows?.[0]?.[column];
  const literal = mode === 'expiry' ? quoteTimestamp(previous) : quoteGeneration(previous);
  const bindingBefore = await queryChecked(adapters, bound.db, {
    name: 'n9-binding-before',
    sql: n9BindingSql(taskRunId, bound.sessionId),
    columns: ['status', 'lease_generation'],
  });
  const auditBefore = await queryChecked(adapters, bound.db, {
    name: 'n9-audit-before',
    sql: n9AuditCountSql(taskRunId),
    columns: ['n'],
  });
  const injectSql = n9InjectSql(mode, taskRunId, bound.sessionId);
  await queryChecked(adapters, bound.db, { name: 'n9-inject', sql: injectSql });
  let judged = null;
  try {
    const presentedGeneration = mode === 'stale-generation' ? Number(saved.rows?.[0]?.lease_generation ?? saved.rows?.[0]?.generation) : null;
    const request = httpRequest(`/api/v1/task-runs/${taskRunId}/complete`, {
      ...(Number.isInteger(presentedGeneration) ? { leaseGeneration: presentedGeneration } : {}),
    }, bound);
    const response = await adapters.http(request);
    const source = judgeFaultResponseSource({ requestUrl: response.requestUrl ?? request.url, responseSource: response.responseSource });
    const after = await queryChecked(adapters, bound.db, {
      name: 'n9-status',
      sql: taskRunSql(taskRunId, bound.sessionId),
      columns: ['status'],
    });
    const bindingAfter = await queryChecked(adapters, bound.db, {
      name: 'n9-binding-after',
      sql: n9BindingSql(taskRunId, bound.sessionId),
      columns: ['status', 'lease_generation'],
    });
    const auditAfter = await queryChecked(adapters, bound.db, {
      name: 'n9-audit-after',
      sql: n9AuditCountSql(taskRunId),
      columns: ['n'],
    });
    const finalStatus = after.rows?.[0]?.status ?? null;
    const bindingStatusAfter = bindingAfter.rows?.[0]?.status ?? null;
    const bindingActive = bindingStatusAfter === 'ACTIVE';
    const error = errorOf(response.body);
    judged = evaluateN9LeaseFault({
      injected: true,
      mode,
      status: response.status,
      authorizationPassed: true,
      errorCode: error.code,
      completed: finalStatus === 'COMPLETED',
      finalStatus,
      bindingActive,
      leaseRestored: true,
    });
    if (!source.ok) {
      judged.ok = false;
      judged.verdict = 'FAIL';
      judged.reasons = [...new Set([...(judged.reasons ?? []), ...source.reasons])];
    }
    judged.status = response.status ?? null;
    judged.errorCode = error.code;
    judged.finalStatus = finalStatus;
    judged.completed = finalStatus === 'COMPLETED';
    judged.bindingActive = bindingActive;
    judged.bindingBefore = bindingBefore.rows?.[0] ?? null;
    judged.bindingAfter = bindingAfter.rows?.[0] ?? null;
    judged.faultTable = 'market_lease';
    judged.faultColumn = column;
    judged.scopeTable = 'task_run_lease_binding';
    judged.requestUrl = response.requestUrl ?? request.url;
    judged.responseSource = response.responseSource ?? 'governance';
    judged.auditEvidence = {
      permitDecisionId: captured.id,
      permitVerified: authorizationPassed,
      authzLogResource: `task_run:${taskRunId}`,
      authzLogBefore: auditBefore.rows?.[0]?.n ?? null,
      authzLogAfter: auditAfter.rows?.[0]?.n ?? null,
      complete409WritesAuthzLog: false,
      sourceNote: 'governance/src/fleet-v1.ts:1214-1225,1327-1337 rolls back on LEASE_EXPIRED/LEASE_GENERATION_STALE and returns 409 without inserting authz_log/outbox_events; authorization PERMIT evidence is recorded in authorization_decisions',
    };
    judged.leaseRestored = false;
    Object.assign(judged, fixtureStamp(D1_N9_FIXTURE, captured));
    return judged;
    } finally {
      let restoreFailed = false;
      try {
        await queryChecked(adapters, bound.db, {
          name: 'n9-restore',
          sql: n9RestoreSql(mode, taskRunId, bound.sessionId, literal),
        });
        const verified = await queryChecked(adapters, bound.db, {
          name: 'n9-restore-verify',
          sql: n9SelectSql(mode, taskRunId, bound.sessionId),
          columns: [column],
        });
        const restoredRaw = verified.rows?.[0]?.[column];
        const restoredLiteral = restoredRaw == null ? null : (mode === 'expiry' ? quoteTimestamp(restoredRaw) : quoteGeneration(restoredRaw));
        if (restoredLiteral !== literal) {
          restoreFailed = true;
          if (judged) {
            judged.ok = false;
            judged.verdict = 'FAIL';
            judged.leaseRestored = false;
            judged.reasons = [...new Set([...(judged.reasons ?? []), 'lease-not-restored'])];
          } else {
            throw Object.assign(new Error('lease-not-restored'), { code: 'lease-not-restored' });
          }
        } else if (judged) {
          judged.leaseRestored = true;
        }
      } catch (error) {
        restoreFailed = true;
        if (error.code === 'lease-not-restored' || error.code === 'cleanup') throw error;
        if (judged) {
          judged.ok = false;
          judged.verdict = 'FAIL';
          judged.leaseRestored = false;
          judged.reasons = [...new Set([...(judged.reasons ?? []), 'lease-not-restored'])];
        } else {
          throw Object.assign(new Error('lease-not-restored'), { code: 'lease-not-restored' });
        }
      }
      if (!restoreFailed && captured?.id) {
        try {
          await queryChecked(adapters, bound.db, {
            name: 'n9-decision-cleanup',
            sql: deleteCapturedDecisionSql(bound, captured.id, 'qms.tool.invoke', 'PERMIT'),
          });
        } catch {
          if (judged) {
            judged.ok = false;
            judged.verdict = 'FAIL';
            judged.reasons = [...new Set([...(judged.reasons ?? []), 'decision-cleanup'])];
          }
        }
      }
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
    ['N8-502-b-run-helper', () => runN8502(ctx, adapters)],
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
    d1Complete: false,
    passedCount: summary.passedCount,
    ownerAcceptedNotRunCount: summary.ownerAcceptedNotRunCount,
    ownerAcceptedNotRunCases: [...OWNER_ACCEPTED_NOT_RUN_CASES],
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

export function createD1CliAdapters({
  dbPassword,
  auth = {},
  caFile = null,
  nodeCertFile = null,
  nodeKeyFile = null,
  runDir = null,
  execute = defaultExecute,
  readFile,
  statFile,
  realpath,
  enforceRootUid = false,
  requestHttps,
} = {}) {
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
      if (spec.format === 'json') return parsePsqlJsonRows(stdout, spec.columns);
      return parsePsqlTuples(stdout, spec.columns);
    },
    async http(request) {
      const enriched = {
        ...request,
        caFile: request.caFile ?? caFile,
        nodeCertFile: request.nodeCertFile ?? nodeCertFile,
        nodeKeyFile: request.nodeKeyFile ?? nodeKeyFile,
        ...(request.runDir || runDir ? { runDir: request.runDir ?? runDir } : {}),
      };
      return governedHttps(enriched, { ritToken: auth.ritToken, readFile, statFile, realpath, enforceRootUid, requestHttps });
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
  const derivedRitTokenFile = loaded.config.ritTokenFile
    ?? (loaded.config.runDir ? `${String(loaded.config.runDir).replace(/\\/g, '/').replace(/\/+$/, '')}/auth/rit.token` : null);
  let ritToken = '';
  if (wants) {
    const minted = await mintRitOverMtls({
      caFile: loaded.config.caFile,
      nodeCertFile: loaded.config.nodeCertFile,
      nodeKeyFile: loaded.config.nodeKeyFile,
      runDir: loaded.config.runDir ?? null,
      nodeId: loaded.config.nodeId ?? 'node.lab.182',
      resourceId: loaded.config.sessionResourceId ?? 'dshres.lab182.node.lab.182',
      ritTokenFile: derivedRitTokenFile,
    });
    ritToken = minted.token;
  } else if (derivedRitTokenFile) {
    try { ritToken = readFileSync(derivedRitTokenFile, 'utf8').trim(); } catch { ritToken = ''; }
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
  }, createD1CliAdapters({
    dbPassword: loaded.dbPassword,
    auth: { ritToken },
    caFile: loaded.config.caFile ?? null,
    nodeCertFile: loaded.config.nodeCertFile ?? null,
    nodeKeyFile: loaded.config.nodeKeyFile ?? null,
    runDir: loaded.config.runDir ?? null,
  }));
  if (result.executionAuthorized && String(result.runStatus ?? '').startsWith('EXECUTED')) {
    console.log(buildExecutedProof('09-step6-dsh.json', {
      id: 'Step6-dsh',
      ok: result.ok === true,
      d1Complete: false,
      ownerAcceptedNotRunCases: [...OWNER_ACCEPTED_NOT_RUN_CASES],
      cases: result.cases,
      lifecycle: result.lifecycle,
    }));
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
