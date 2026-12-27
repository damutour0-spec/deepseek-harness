// Item 220 measurement hook. Reuses the 13-case LAB runner, then collects the
// two new runtimeActor cases with HTTP and SQL. Default mode is NOT RUN.
import { resolve } from 'node:path';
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
import { assessWindowGate, assertCommandAllowed, assertLabHttpUrl, redactEvidence } from './wave2-executable-gate.mjs';
import { completedWave2ExitCode, evaluateWriteGateIsolation } from './wave2-lab-contracts.mjs';
import {
  RETAINED_EXECUTABLE_CASES,
  evaluateErpWriteGateRuntimeActorCase,
  evaluateExclusion,
  evaluateQmsRuntimeActorCase,
} from './wave2-offline-contracts.mjs';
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

function mcpRequest(path, tool, tenantId) {
  const url = `${WAVE2_LAB_ORIGIN}${path}`;
  assertLabHttpUrl(url);
  return {
    method: 'POST',
    url,
    body: { jsonrpc: '2.0', method: 'tools/call', params: { name: tool, arguments: { tenantId } } },
  };
}

function countSql(table, tenantId, predicate) {
  return `SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = '${labId(tenantId, 'tenant')}' AND ${predicate}`;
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
        args: [`${LAB182_DIR}/run-item182-external-lab.mjs`, '--env-file', `${LAB182_DIR}/env.lab182.example`, '--evidence-dir', 'evidence-YYYYMMDD-wave2-item220-d1-window', '--i-understand-lab-only'],
      },
      mcpRequest('/api/v1/integrations/qms/mcp', 'qms.search_quality_records', 'tenant-lab'),
      mcpRequest('/api/v1/integrations/erp/mcp', 'erp.update_work_order_status', 'tenant-lab-write-gate'),
    ],
  };
}

async function collectSixFields(adapters, action, tenantId) {
  const request = action === 'qms.tool.invoke'
    ? mcpRequest('/api/v1/integrations/qms/mcp', 'qms.search_quality_records', tenantId)
    : mcpRequest('/api/v1/integrations/erp/mcp', 'erp.update_work_order_status', tenantId);
  await adapters.http(request);
  return adapters.query({
    name: 'decisions',
    sql: `SELECT action, decision, environment FROM authorization_decisions WHERE tenant_id = '${labId(tenantId, 'tenant')}' AND action = '${action}'`,
  });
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
  const n7Tenant = labId(input.n7TenantId, 'n7-tenant');
  const writeTenant = labId(input.writeGateTenantId, 'write-tenant');
  if (n7Tenant === writeTenant) return { ok: false, exitCode: 1, code: 'ITEM220_FAIL', runStatus: 'EXECUTED_LAB_ONLY_FAIL', reasons: ['tenant-not-separate'], results: [] };
  const command = {
    file: process.execPath,
    args: [`${LAB182_DIR}/run-item182-external-lab.mjs`, '--env-file', input.envFile, '--evidence-dir', input.evidenceDir, '--i-understand-lab-only'],
    env: { LAB182_CONFIRM: 'LAB-ONLY-182' },
  };
  assertCommandAllowed(command);
  const retained = (await adapters.execute(command)) ?? {};
  const results = [];
  let n7Pass = false;
  for (const caseId of RETAINED_EXECUTABLE_CASES) {
    const observation = retained.observations?.[caseId] ?? null;
    const judged = judgeRetainedObservation(caseId, observation);
    if (retained.verdicts?.[caseId] === 'PASS' && !observation) {
      results.push({ id: caseId, verdict: 'FAIL', reasons: ['bare-pass'] });
      continue;
    }
    results.push({ id: caseId, verdict: judged.ok ? 'PASS' : 'FAIL', reasons: judged.reasons });
    if (caseId === 'N7-erp-write-failclosed') n7Pass = judged.ok;
  }
  const qmsRows = await collectSixFields(adapters, 'qms.tool.invoke', labId(input.qmsTenantId ?? n7Tenant, 'qms-tenant'));
  const qms = evaluateQmsRuntimeActorCase({
    evidence: { authorizationDecisions: qmsRows.rows ?? [] },
    expectedActor: input.expectedQmsActor,
  });
  results.push({ id: 'P2-qms-runtimeActor-six-fields', verdict: qms.ok ? 'PASS' : 'FAIL', reasons: qms.reasons });
  if (!n7Pass) {
    results.push({ id: 'ERP-write-gate-runtimeActor-six-fields', verdict: 'NOT RUN', reasons: ['n7-not-sealed'] });
  } else {
    const counts = await adapters.query({
      name: 'n7-counts',
      sql: countSql('authorization_decisions', n7Tenant, "decision = 'PERMIT' AND action = 'erp.update_work_order_status'"),
    });
    if (Number(counts.rows?.[0]?.n ?? 1) !== 0) {
      results.push({ id: 'ERP-write-gate-runtimeActor-six-fields', verdict: 'FAIL', reasons: ['n7-measurement'] });
    } else {
      await adapters.http(mcpRequest('/api/v1/integrations/erp/mcp', 'erp.update_work_order_status', writeTenant));
      const decisionRows = await adapters.query({
        name: 'write-gate-decisions',
        sql: countSql('authorization_decisions', writeTenant, "action = 'erp.update_work_order_status'").replace('count(*)::int AS n', 'action, decision, environment, tenant_id'),
      });
      const evidence = { ...(input.writeGate?.evidence ?? {}), authorizationDecisions: decisionRows.rows ?? [] };
      const isolation = evaluateWriteGateIsolation({
        n7FixtureId: 'n7-zero-write',
        writeGateFixtureId: 'erp-write-gate-isolated',
        order: ['N7-erp-write-failclosed', 'ERP-write-gate-runtimeActor-six-fields'],
        claimedN7PassFromWriteGateDeny: input.claimedN7PassFromWriteGateDeny === true,
        n7: {
          tenantId: n7Tenant,
          sessionId: input.n7SessionId,
          policySubject: input.n7PolicySubject,
          sealedBeforeWriteGate: true,
          evidenceRewritten: false,
          measurement: retained.observations['N7-erp-write-failclosed'],
        },
        writeGate: {
          ...(input.writeGate ?? {}),
          tenantId: writeTenant,
          sessionId: input.writeGateSessionId,
          policySubject: input.writeGatePolicySubject,
          evidence,
        },
      });
      const six = evaluateErpWriteGateRuntimeActorCase({
        evidence,
        expectedActor: input.writeGate?.expectedActor,
      });
      results.push({
        id: 'ERP-write-gate-runtimeActor-six-fields',
        verdict: isolation.ok && (input.writeGate?.claimSixFieldPass !== true || six.ok) ? 'PASS' : 'FAIL',
        reasons: [...isolation.reasons, ...(six.ok ? [] : six.reasons)],
      });
    }
  }
  const cleanup = await adapters.cleanup({
    sql: `DELETE FROM authorization_decisions WHERE tenant_id = '${writeTenant}'`,
    tenantId: writeTenant,
    n7TenantId: n7Tenant,
  });
  if (cleanup?.tenantId !== writeTenant || cleanup?.touchedN7 === true) {
    results.push({ id: 'cleanup', verdict: 'FAIL', reasons: ['cleanup-scope'] });
  }
  for (const kind of ['D3_TOOL_GRANT', 'D2_REAL_ENGINES']) {
    const claimed = input.exclusionClaims?.[kind] ?? 'NOT_RUN';
    const judged = evaluateExclusion(kind, claimed);
    results.push({ id: kind, verdict: judged.ok ? 'NOT RUN' : 'FAIL', exclusion: true, reasons: judged.reasons });
  }
  const exitCode = completedWave2ExitCode(results.filter((item) => item.id !== 'cleanup'));
  const failed = exitCode !== 0 || results.some((item) => item.verdict === 'FAIL');
  return {
    ok: !failed,
    exitCode: failed ? 1 : 0,
    code: failed ? 'ITEM220_FAIL' : 'ITEM220_EXECUTED',
    runStatus: failed ? 'EXECUTED_LAB_ONLY_FAIL' : 'EXECUTED_LAB_ONLY',
    executionAuthorized: true,
    reasons: [],
    results: redactEvidence(results),
  };
}

function main() {
  const refused = process.argv.find((token) => ['--build', '--push', '--ssh', '--docker'].includes(token));
  if (refused) {
    console.error(`ITEM220_REFUSED ${refused}`);
    process.exit(2);
  }
  console.log(JSON.stringify(buildItem220Plan()));
  console.log('ITEM220_NOT_RUN');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
