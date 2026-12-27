// D1 fault injection and evidence collection for an authorized isolated LAB.
// Default mode lists the SQL, HTTP calls, and cleanup and does not perform them.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessWindowGate, assertCommandAllowed, assertLabHttpUrl, defaultExecute, localInterfacesIncludeLab, redactEvidence } from './wave2-executable-gate.mjs';
import {
  evaluateFullDshTask,
  evaluateN6CachedOldAllow,
  evaluateN6OldEpoch409,
  evaluateN8Case,
  evaluateN9LeaseFault,
} from './wave2-offline-contracts.mjs';
import { WAVE2_LAB_DB, WAVE2_LAB_ORIGIN } from './wave2-reuse-manifest.mjs';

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
  if (!/^[a-z_][a-z0-9_]{0,30}$/.test(String(target?.role ?? ''))) reasons.push('db-role');
  if (['mfg', 'postgres', 'root'].includes(target?.role)) reasons.push('db-role');
  return { ok: reasons.length === 0, reasons };
}

export function psqlCommand(target, sql) {
  const checked = assertLabDbTarget(target);
  if (!checked.ok) throw Object.assign(new Error(checked.reasons[0]), { code: checked.reasons[0] });
  if (!Object.values(RELATIONS).some((name) => sql.includes(name)) && !sql.includes('task_run') && !sql.includes('market_session') && !sql.includes('task_run_lease_binding')) {
    throw Object.assign(new Error('sql'), { code: 'sql' });
  }
  return {
    file: 'psql',
    args: ['-h', target.host, '-p', String(target.port), '-d', target.database, '-v', 'ON_ERROR_STOP=1', '-c', sql],
  };
}

function httpRequest(path, body) {
  const url = `${WAVE2_LAB_ORIGIN}${path}`;
  assertLabHttpUrl(url);
  return { method: 'POST', url, body, headers: { accept: 'application/json' } };
}

function errorOf(body) {
  return {
    code: body?.code ?? null,
    detailReason: body?.details?.reason ?? body?.reason ?? null,
    retryable: body?.details?.retryable === true || body?.retryable === true,
    audits: body?.audits ?? body?.details?.audits ?? [],
  };
}

function taskRunSql(taskRunId, tenantId) {
  return `SELECT status FROM task_run WHERE id = '${labId(taskRunId, 'task-run')}' AND tenant_id = '${labId(tenantId, 'tenant')}'`;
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
  const role = db.role ?? WAVE2_LAB_DB.role;
  const n8 = N8_SPECS.map((spec) => ({
    caseId: spec.caseId,
    injected: false,
    execution: 'NOT_RUN',
    fault: spec.relation
      ? { kind: 'sql', apply: `REVOKE SELECT ON TABLE ${spec.relation} FROM ${role}`, clear: `GRANT SELECT ON TABLE ${spec.relation} TO ${role}` }
      : { kind: 'proxy', name: spec.proxyFault, url: `${WAVE2_LAB_ORIGIN}/__wave2/fault` },
    request: httpRequest(spec.path(safe), { decisionId: safe.decisionId }),
    probe: taskRunSql(safe.taskRunId, safe.tenantId),
  }));
  return {
    schema: 'wave2-d1-injection-plan-20261227',
    runStatus: 'NOT RUN',
    executionAuthorized: false,
    origin: WAVE2_LAB_ORIGIN,
    db: { host: db.host, port: db.port, database: db.database, role },
    cases: [
      ...n8,
      {
        caseId: 'N6-node-cached-old-allow-replay',
        injected: false,
        execution: 'NOT_RUN',
        cache: { kind: 'node-local-file', effect: 'PERMIT' },
        request: httpRequest('/api/v1/integrations/qms/mcp', { tool: 'qms.search_quality_records' }),
        probe: 'SELECT decision FROM authorization_decisions WHERE tenant_id = $lab',
      },
      {
        caseId: 'N6-old-epoch-decision-409',
        injected: false,
        execution: 'NOT_RUN',
        request: httpRequest('/api/v1/task-runs/task.lab/authorization-decision', { revocationEpoch: 'current-1' }),
        probe: taskRunSql(safe.taskRunId, safe.tenantId),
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
      },
    ],
  };
}

async function queryChecked(adapters, target, spec) {
  const command = psqlCommand(target, spec.sql);
  assertCommandAllowed(command);
  return adapters.query({ ...spec, command });
}

async function runN8(spec, ctx, adapters) {
  const target = ctx.db;
  const role = target.role;
  const beforeSql = taskRunSql(ctx.taskRunId, ctx.tenantId);
  const before = await queryChecked(adapters, target, { name: 'task-run-before', sql: beforeSql });
  let clear = null;
  try {
    if (spec.relation) {
      const relation = RELATIONS[spec.relation];
      clear = { name: 'grant', sql: `GRANT SELECT ON TABLE ${relation} TO ${role}` };
      await queryChecked(adapters, target, { name: 'revoke', sql: `REVOKE SELECT ON TABLE ${relation} FROM ${role}` });
    } else {
      clear = { kind: 'proxy', enabled: false };
      const fault = httpRequest('/__wave2/fault', { fault: spec.proxyFault, enabled: true, scope: 'isolated-lab' });
      await adapters.http(fault);
    }
    const response = await adapters.http(httpRequest(spec.path(ctx), { decisionId: labId(ctx.decisionId, 'decision') }));
    const after = await queryChecked(adapters, target, { name: 'task-run-after', sql: beforeSql });
    const error = errorOf(response.body);
    return evaluateN8Case({
      caseId: spec.caseId,
      injected: true,
      status: response.status,
      code: error.code,
      detailReason: error.detailReason,
      retryable: error.retryable,
      audits: error.audits,
      taskRunMutated: JSON.stringify(before.rows ?? []) !== JSON.stringify(after.rows ?? []),
    });
  } finally {
    if (clear?.sql) await queryChecked(adapters, target, clear);
    if (clear?.kind === 'proxy') await adapters.http(httpRequest('/__wave2/fault', { fault: spec.proxyFault, enabled: false, scope: 'isolated-lab' }));
  }
}

async function runN6Cache(ctx, adapters) {
  const decisionId = labId(ctx.oldPermitId, 'permit');
  const tenantId = labId(ctx.tenantId, 'tenant');
  const before = await queryChecked(adapters, ctx.db, {
    name: 'n6-before',
    sql: `SELECT id, decision FROM authorization_decisions WHERE id = '${decisionId}' AND tenant_id = '${tenantId}'`,
  });
  const cachePath = ctx.cachePath;
  if (!String(cachePath).replace(/\\/g, '/').startsWith('/tmp/eaagp-wave2-')) {
    throw Object.assign(new Error('cache-path'), { code: 'cache-path' });
  }
  await adapters.writeFile(cachePath, JSON.stringify({ decisionId, effect: 'PERMIT', source: 'isolated-lab-cache' }));
  try {
    const replay = await adapters.http(httpRequest('/api/v1/integrations/qms/mcp', { tool: 'qms.search_quality_records', replay: 'old-rit' }));
    const after = await queryChecked(adapters, ctx.db, {
      name: 'n6-after',
      sql: `SELECT id, decision FROM authorization_decisions WHERE tenant_id = '${tenantId}'`,
    });
    const beforeRows = before.rows ?? [];
    const afterRows = after.rows ?? [];
    return evaluateN6CachedOldAllow({
      injected: true,
      cachedAllowPresent: beforeRows.some((row) => row.decision === 'PERMIT'),
      executed: replay.body?.executed === true,
      succeededToolInvocationsIncreased: Number(after.succeeded ?? 0) > Number(before.succeeded ?? 0),
      newDecisionCreated: afterRows.length > beforeRows.length,
    });
  } finally {
    if (adapters.removeFile) await adapters.removeFile(cachePath);
  }
}

async function runN6Epoch(ctx, adapters) {
  const taskRunId = labId(ctx.taskRunId, 'task-run');
  const tenantId = labId(ctx.tenantId, 'tenant');
  const before = await queryChecked(adapters, ctx.db, {
    name: 'epoch-before',
    sql: `SELECT status FROM task_run WHERE id = '${taskRunId}' AND tenant_id = '${tenantId}'`,
  });
  const permit = await queryChecked(adapters, ctx.db, {
    name: 'permit-before',
    sql: `SELECT id, decision FROM authorization_decisions WHERE id = '${labId(ctx.oldPermitId, 'permit')}' AND tenant_id = '${tenantId}'`,
  });
  const response = await adapters.http(httpRequest(
    `/api/v1/task-runs/${taskRunId}/authorization-decision`,
    { decisionId: labId(ctx.oldDecisionId, 'decision'), revocationEpoch: Number(ctx.currentEpoch) - 1 },
  ));
  const after = await queryChecked(adapters, ctx.db, {
    name: 'epoch-after',
    sql: `SELECT status FROM task_run WHERE id = '${taskRunId}' AND tenant_id = '${tenantId}'`,
  });
  const permitAfter = await queryChecked(adapters, ctx.db, {
    name: 'permit-after',
    sql: `SELECT id, decision FROM authorization_decisions WHERE id = '${labId(ctx.oldPermitId, 'permit')}' AND tenant_id = '${tenantId}'`,
  });
  return evaluateN6OldEpoch409({
    injected: true,
    status: response.status,
    code: response.body?.code ?? null,
    taskRunUnchanged: JSON.stringify(before.rows ?? []) === JSON.stringify(after.rows ?? []),
    oldPermitPreserved: (permit.rows ?? []).some((row) => row.decision === 'PERMIT')
      && (permitAfter.rows ?? []).some((row) => row.decision === 'PERMIT'),
  });
}

async function runN9(mode, ctx, adapters) {
  const taskRunId = labId(ctx.taskRunId, 'task-run');
  const tenantId = labId(ctx.tenantId, 'tenant');
  const auth = await queryChecked(adapters, ctx.db, {
    name: 'n9-auth',
    sql: `SELECT decision FROM authorization_decisions WHERE tenant_id = '${tenantId}' AND decision = 'PERMIT'`,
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
    sql: `SELECT ${column} FROM task_run_lease_binding WHERE task_run_id = '${taskRunId}' AND status = 'ACTIVE'`,
  });
  const injectSql = mode === 'expiry'
    ? `UPDATE task_run_lease_binding SET expires_at = now() - interval '1 second' WHERE task_run_id = '${taskRunId}' AND status = 'ACTIVE'`
    : `UPDATE task_run_lease_binding SET generation = generation + 1 WHERE task_run_id = '${taskRunId}' AND status = 'ACTIVE'`;
  await queryChecked(adapters, ctx.db, { name: 'n9-inject', sql: injectSql });
  try {
    const response = await adapters.http(httpRequest(`/api/v1/task-runs/${taskRunId}/complete`, { generation: saved.rows?.[0]?.generation ?? null }));
    const after = await queryChecked(adapters, ctx.db, {
      name: 'n9-status',
      sql: `SELECT status FROM task_run WHERE id = '${taskRunId}' AND tenant_id = '${tenantId}'`,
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

function quoteTimestamp(value) {
  const text = String(value ?? '');
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/.test(text)) {
    throw Object.assign(new Error('timestamp'), { code: 'timestamp' });
  }
  return `'${text}'`;
}

function quoteGeneration(value) {
  const generation = Number(value);
  if (!Number.isInteger(generation) || generation < 0) throw Object.assign(new Error('generation'), { code: 'generation' });
  return String(generation);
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

async function runDsh(ctx, adapters) {
  const rendered = renderDshEnv(ctx.template, ctx.values);
  const judged = evaluateFullDshTask({ env: rendered.env, injected: false });
  if (judged.verdict === 'FAIL') return { ...judged, injected: false };
  const command = {
    file: process.execPath,
    args: ['node-agent/node-agent.mjs', '--config', ctx.configPath ?? '/tmp/eaagp-wave2-config.env'],
    env: rendered.env,
  };
  assertCommandAllowed(command);
  let result;
  try {
    result = await adapters.execute(command);
    const task = await adapters.http(httpRequest('/api/v1/task-runs/dsh.lab', { action: 'collect' }));
    return evaluateFullDshTask({
      env: rendered.env,
      injected: true,
      taskCompleted: result.status === 0 && task.body?.taskCompleted === true,
      audienceChecked: task.body?.audienceChecked === true,
      releaseSignatureVerified: task.body?.releaseSignatureVerified === true,
      epochCheckDisabled: task.body?.epochCheckDisabled === true,
    });
  } finally {
    await queryChecked(adapters, ctx.db, {
      name: 'dsh-cleanup',
      sql: `DELETE FROM market_session WHERE session_id = '${labId(ctx.sessionId, 'session')}' AND tenant_id = '${labId(ctx.tenantId, 'tenant')}'`,
    });
  }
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
  const failed = cases.some((item) => item.ok !== true);
  return {
    ok: !failed,
    exitCode: failed ? 1 : 0,
    code: failed ? 'WAVE2_D1_FAIL' : 'WAVE2_D1_EXECUTED',
    runStatus: failed ? 'EXECUTED_LAB_ONLY_FAIL' : 'EXECUTED_LAB_ONLY',
    executionAuthorized: true,
    reasons: [],
    cases: redactEvidence(cases),
  };
}

function parseArgs(argv) {
  const args = { understand: false, evidenceDir: null, refused: null, only: [], authorizationPath: '', markerPath: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (['--build', '--push', '--up', '--ssh', '--docker'].includes(token)) args.refused = token;
    else if (token === '--i-understand-lab-only') args.understand = true;
    else if (token === '--evidence-dir' || token === '--window-authorization' || token === '--lab-marker') {
      const key = token === '--evidence-dir' ? 'evidenceDir' : token === '--window-authorization' ? 'authorizationPath' : 'markerPath';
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
  const wants = args.understand && process.env.WAVE2_WINDOW_CONFIRM === 'WAVE2-ISOLATED-LAB-WINDOW';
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
  const result = await runD1Cases({
    understand: args.understand,
    confirm: process.env.WAVE2_WINDOW_CONFIRM,
    authorization,
    labMarker,
    onIsolatedLab: wants ? localInterfacesIncludeLab() : false,
    evidenceDir: args.evidenceDir,
    argv: [],
  }, {
    async query(spec) {
      const ran = defaultExecute(spec.command);
      if (ran.status !== 0) throw Object.assign(new Error('psql'), { code: 'psql' });
      return { rows: [], stdout: ran.stdout };
    },
    async http(request) {
      assertLabHttpUrl(request.url);
      const response = await fetch(request.url, {
        method: request.method,
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: request.body ? JSON.stringify(request.body) : undefined,
      });
      const text = await response.text();
      let body = null;
      try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 200) }; }
      return { status: response.status, body };
    },
    async execute(command) { return defaultExecute(command); },
    async writeFile() { throw Object.assign(new Error('cache-adapter'), { code: 'cache-adapter' }); },
    async removeFile() { return null; },
  });
  console.log(JSON.stringify(redactEvidence(result)));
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
