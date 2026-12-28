// Offline contracts for the wave-2 isolated LAB scripts.
// Fixtures and source-backed ordering only. No Docker, network, secrets, or LAB.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evaluateN7 } from '../ITEM-182-EXTERNAL-LAB/item182-matrix-assertions.mjs';
import {
  ADDED_CASE_IDS,
  FORBIDDEN_EVIDENCE_DIRS,
  RETAINED_EXECUTABLE_CASES,
  assessDshTemplate,
  evaluateErpWriteGateRuntimeActorCase,
  evaluateExclusion,
} from './wave2-offline-contracts.mjs';
import { E00_STATUS, FROZEN_SOURCE_COMMIT } from './wave2-e00-draft.mjs';

export const PRODUCTION_IMAGE_ID = 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917';
export const N7_CASE_ID = 'N7-erp-write-failclosed';
export const WRITE_GATE_CASE_ID = 'ERP-write-gate-runtimeActor-six-fields';
export const N7_FIXTURE_ID = 'n7-zero-write';
export const WRITE_GATE_FIXTURE_ID = 'erp-write-gate-isolated';

// Reasons the current write gate can emit without executing the ERP write.
// pdp.ts enters the grant gate only when grantId is non-empty. An empty grantId
// does not by itself deny. erp-write.ts denies AUTHENTICATION_REQUIRED /
// NO_TENANT_SELECTED before evaluateDecision. A matching allow is not required:
// no matching policy is the default deny, and that path still records the row.
export const WRITE_GATE_DENY_REASONS = Object.freeze([
  'NO_MATCHING_POLICY',
  'GRANT_NOT_FOUND',
  'GRANT_SUBJECT_MISMATCH',
  'GRANT_REVOKED',
  'GRANT_EXPIRED',
  'GRANT_NOT_ACTIVE',
  'GRANT_TENANT_REQUIRED',
  'AUTHENTICATION_REQUIRED',
  'NO_TENANT_SELECTED',
]);

export const ACTOR_DEFECTS = Object.freeze(['missing', 'empty', 'wrong', 'forged']);

export const WAVE2_GATES = Object.freeze([
  'G1-baseline-pre',
  'Step1-run-base',
  'Step2-pg16-restore',
  'Step3a-d6-localhost',
  'G2-baseline-mid',
  'Step4a-preregister',
  'Step4b-node-agent',
  'G2-preflight',
  'Step5-matrix',
  'Step6-dsh',
  'teardown',
  'G3-baseline-post',
]);

export const EVIDENCE_MANIFEST = Object.freeze([
  '00-e00.json',
  '01-g1-baseline-pre.json',
  '02-step1-run-base.json',
  '03-step2-pg16.json',
  '04-step3a-d6-localhost.json',
  '05-g2-baseline-mid.json',
  '05-g2-preflight.json',
  '06-step4a-preregister.json',
  '07-step4b-node-agent.json',
  '08-step5-matrix.json',
  '09-step6-dsh.json',
  '10-teardown.json',
  '11-g3-baseline-post.json',
  'SHA256SUMS.txt',
  'FILELIST.txt',
  'redaction-scan.txt',
  'operator-witness.json',
]);

export const D1_EVIDENCE_FIELDS = Object.freeze({
  'N8-503-run-grant-store': ['caseId', 'injected', 'status', 'code', 'detailReason', 'taskRunMutated'],
  'N8-503-b-grant-store': ['caseId', 'injected', 'status', 'code', 'detailReason', 'taskRunMutated'],
  'N8-503-b-decision-store': ['caseId', 'injected', 'status', 'code', 'detailReason', 'taskRunMutated'],
  'N8-502-b-run-helper': ['caseId', 'injected', 'status', 'code', 'retryable', 'audits', 'taskRunMutated'],
  'N6-node-cached-old-allow-replay': ['injected', 'cachedAllowPresent', 'executed', 'succeededToolInvocationsIncreased', 'newDecisionCreated'],
  'N6-old-epoch-decision-409': ['injected', 'status', 'code', 'taskRunUnchanged', 'oldPermitPreserved'],
  'N9-lease-expiry-while-authorized': ['injected', 'mode', 'status', 'authorizationPassed', 'errorCode', 'completed', 'finalStatus', 'bindingActive', 'leaseRestored'],
  'N9-lease-stale-generation-while-authorized': ['injected', 'mode', 'status', 'authorizationPassed', 'errorCode', 'completed', 'finalStatus', 'bindingActive', 'leaseRestored'],
  'DSH-full-task': ['injected', 'env', 'taskCompleted', 'audienceChecked', 'releaseSignatureVerified', 'epochCheckDisabled'],
});

const ARCHIVE_RE = /^evidence-\d{8}-wave2-item220-d1-window$/;
const DENY_HOSTS = Object.freeze(['10.0.6.185', 'node.win.1']);
const RETAINED_72H = 'RBK-ITEM117-NODE-20261227-121738';

function verdictOf(reasons) {
  return { ok: reasons.length === 0, verdict: reasons.length === 0 ? 'PASS' : 'FAIL', reasons };
}

function archiveBase(name) {
  return String(name ?? '').replace(/\\/g, '/').split('/').filter(Boolean).at(-1) ?? '';
}

export function evaluateWave2WindowArchive(name, { exists = false } = {}) {
  const base = archiveBase(name);
  if (FORBIDDEN_EVIDENCE_DIRS.includes(base)) return { ok: false, reasons: ['forbidden-historical'] };
  if (base.includes('05e') || base.includes('node.win.1')) return { ok: false, reasons: ['forbidden-historical'] };
  if (!ARCHIVE_RE.test(base)) return { ok: false, reasons: ['name'] };
  if (exists === true) return { ok: false, reasons: ['overwrite'] };
  return { ok: true, reasons: [] };
}

export function evaluateWriteGateIsolation(input) {
  const reasons = [];
  if (input?.n7FixtureId !== N7_FIXTURE_ID || input?.writeGateFixtureId !== WRITE_GATE_FIXTURE_ID) {
    reasons.push('fixture-id');
  }
  if (input?.order?.[0] !== N7_CASE_ID || input?.order?.[1] !== WRITE_GATE_CASE_ID) reasons.push('order');
  const n7 = input?.n7 ?? {};
  const gate = input?.writeGate ?? {};
  if (!n7.tenantId || !gate.tenantId || n7.tenantId.includes('__') || gate.tenantId.includes('__')) {
    reasons.push('tenant-not-separate');
  } else if (n7.tenantId === gate.tenantId && n7.tenantId !== 'tenant-a') reasons.push('tenant-not-separate');
  if (!n7.sessionId || !gate.sessionId || n7.sessionId === gate.sessionId) reasons.push('session-not-separate');
  if (!n7.taskId || !gate.taskId || n7.taskId === gate.taskId) reasons.push('task-not-separate');
  if (!n7.grantId || !gate.grantId || n7.grantId === gate.grantId) reasons.push('grant-not-separate');
  if (!n7.policySubject || !gate.policySubject || n7.policySubject === gate.policySubject) {
    reasons.push('policy-subject-not-separate');
  }
  if (n7.sealedBeforeWriteGate !== true) reasons.push('n7-not-sealed-first');
  if (gate.startedAfterN7Seal !== true) reasons.push('write-gate-before-seal');
  if (n7.evidenceRewritten === true) reasons.push('n7-evidence-rewritten');
  const n7Result = evaluateN7(n7.measurement ?? {});
  if (!n7Result.ok) reasons.push('n7-measurement');
  if (gate.policyAddedToN7Subject === true) reasons.push('write-allow-on-n7-subject');
  if (gate.n7SubjectWriteAllowPolicyCount !== 0) reasons.push('n7-subject-policy-count');
  if (gate.writeActionAllowCount !== 0) reasons.push('write-action-allow');
  if (gate.toolGatePermitSubject !== gate.policySubject) reasons.push('tool-gate-subject');
  if (input?.claimedN7PassFromWriteGateDeny === true) reasons.push('n7-forged-from-write-gate-deny');
  if (gate.reachedWriteGate !== true) reasons.push('write-gate-not-reached');
  if (gate.decision?.action !== 'erp.update_work_order_status') reasons.push('write-gate-action');
  if (gate.decision?.decision !== 'DENY') reasons.push('write-gate-not-deny');
  if (gate.decision?.tenantId !== gate.tenantId) reasons.push('write-gate-tenant');
  if (!WRITE_GATE_DENY_REASONS.includes(gate.decision?.reasonCode)) reasons.push('deny-reason');
  if (!ACTOR_DEFECTS.includes(gate.actorDefect)) reasons.push('actor-defect');
  if (gate.succeededWriteCount !== 0) reasons.push('succeeded-write');
  if (gate.sshInvoked !== false) reasons.push('ssh-invoked');
  if (gate.workOrderUnchanged !== true) reasons.push('work-order');
  if (gate.writeAttempted !== false) reasons.push('write-attempted');
  if (gate.erpSshSecretPresent !== false) reasons.push('erp-ssh');
  if (gate.sshEnvPresent !== false) reasons.push('erp-ssh-env');
  const six = evaluateErpWriteGateRuntimeActorCase({
    evidence: gate.evidence,
    expectedActor: gate.expectedActor,
  });
  if (gate.claimSixFieldPass === true && !six.ok) reasons.push('six-field-claim-without-match');
  if ((gate.actorDefect === 'missing' || gate.actorDefect === 'empty' || gate.actorDefect === 'wrong') && six.ok) {
    reasons.push('defect-counted-as-six-field-pass');
  }
  const cleanup = gate.cleanup ?? {};
  if (cleanup.usedTenantWideDelete === true || cleanup.deletedOnlyWriteGateFixture !== true) reasons.push('cleanup-scope');
  if (cleanup.preservedRunnerRows !== true || cleanup.preservedD1Rows !== true) reasons.push('cleanup-scope');
  if (cleanup.preservedN7Evidence !== true) reasons.push('cleanup-rewrote-n7');
  if (cleanup.n7MeasurementAfter !== 0) reasons.push('cleanup-n7-permit');
  if (cleanup.n7SubjectWritePolicyCount !== 0) reasons.push('cleanup-n7-policy');
  if (cleanup.n7TenantWritePermitCount !== 0) reasons.push('cleanup-n7-permit');
  if (cleanup.n7TenantWriteAuditCount !== 0) reasons.push('cleanup-n7-audit');
  if (cleanup.rewroteSealedN7 !== false) reasons.push('cleanup-rewrote-n7');
  return {
    ...verdictOf(reasons),
    n7: n7Result,
    sixField: six,
    caseId: WRITE_GATE_CASE_ID,
  };
}

export function evaluateOfflineMatrixClaim(claim) {
  const reasons = [];
  if (!claim || claim.executed === true) reasons.push('executed');
  if (claim?.imageBuild !== 'BOUND') reasons.push('image-build');
  if (claim?.imageId !== 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5') reasons.push('image-id');
  if (claim?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (claim?.sourceCommit !== FROZEN_SOURCE_COMMIT) reasons.push('source-commit');
  const exclusions = [
    ['D3_TOOL_GRANT', claim?.d3],
    ['D2_REAL_ENGINES', claim?.d2],
  ];
  for (const [kind, verdict] of exclusions) {
    const judged = evaluateExclusion(kind, verdict);
    if (!judged.ok) reasons.push(`${kind}:${judged.reasons.join(',')}`);
  }
  const ids = Array.isArray(claim?.caseIds) ? claim.caseIds : [];
  for (const id of ADDED_CASE_IDS) {
    if (!ids.includes(id)) reasons.push(`missing-case:${id}`);
  }
  for (const id of RETAINED_EXECUTABLE_CASES) {
    if (!ids.includes(id)) reasons.push(`missing-retained:${id}`);
  }
  return { ...verdictOf(reasons), execution: 'NOT_RUN' };
}

function strippedCode(text) {
  return String(text ?? '').split(/\r?\n/).map((line) => line.replace(/\/\/.*/, '')).join('\n');
}

export function evaluateRunnerSource(text) {
  const reasons = [];
  const body = String(text ?? '');
  const code = strippedCode(body);
  let cursor = 0;
  for (const gate of WAVE2_GATES) {
    const at = body.indexOf(gate, cursor);
    if (at < 0) reasons.push(`gate-missing:${gate}`);
    else cursor = at;
  }
  if (!body.includes(E00_STATUS)) reasons.push('e00-status');
  if (!body.includes(FROZEN_SOURCE_COMMIT)) reasons.push('source-commit');
  if (!body.includes(PRODUCTION_IMAGE_ID)) reasons.push('production-image');
  if (!body.includes(RETAINED_72H)) reasons.push('retention-object');
  for (const host of DENY_HOSTS) {
    if (!body.includes(host)) reasons.push(`deny-list:${host}`);
  }
  if (/\bfrom\s+['"]node:child_process['"]/.test(code) || /\brequire\(['"]child_process['"]\)/.test(code)) {
    reasons.push('child-process');
  }
  if (/\b(spawn|spawnSync|exec|execSync|execFile|execFileSync)\s*\(/.test(code)) reasons.push('process-spawn');
  if (/\bdocker\s+(build|push|pull|run|compose)\b/.test(code)) reasons.push('docker-invocation');
  if (/^\s*ssh\s+\S+/m.test(code)) reasons.push('ssh-invocation');
  if (/REQUIRE_RELEASE_SIGNATURE\s*=\s*false/.test(code) && !/refuse|禁止|must not|do not/i.test(body)) {
    reasons.push('signature-disabled');
  }
  return { ...verdictOf(reasons), execution: 'NOT_RUN' };
}

export function evaluatePreflightSource(text) {
  const reasons = [];
  const code = strippedCode(text);
  if (/\b(spawn|spawnSync|exec|execSync|execFile)\s*\(/.test(code)) reasons.push('process-spawn');
  if (/\bdocker\s+(build|push|pull|run|compose)\b/.test(code)) reasons.push('docker-invocation');
  if (!String(text ?? '').includes('NOT RUN') && !String(text ?? '').includes('NOT_RUN')) reasons.push('not-run');
  return { ...verdictOf(reasons), execution: 'NOT_RUN' };
}

export function completedWave2ExitCode(results) {
  if (!Array.isArray(results) || results.length === 0) return 1;
  for (const item of results) {
    if (item?.exclusion === true && item?.verdict === 'PASS') return 1;
    const verdict = item?.verdict;
    if (verdict !== 'PASS' && verdict !== 'NOT RUN') return 1;
  }
  const passCount = results.filter((item) => item?.verdict === 'PASS' && item?.exclusion !== true).length;
  return passCount > 0 ? 0 : 1;
}

export function validateWave2ScriptSurface(rootDir) {
  const reasons = [];
  const runnerPath = '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-runner.mjs';
  const preflightPath = '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-preflight.mjs';
  const templatePath = '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/node-agent.config.env.example';
  const runner = readFileSync(resolve(rootDir, runnerPath), 'utf8');
  const preflight = readFileSync(resolve(rootDir, preflightPath), 'utf8');
  const template = readFileSync(resolve(rootDir, templatePath), 'utf8');
  const runnerResult = evaluateRunnerSource(runner);
  const preflightResult = evaluatePreflightSource(preflight);
  const templateResult = assessDshTemplate(template);
  if (!runnerResult.ok) reasons.push(...runnerResult.reasons.map((item) => `runner:${item}`));
  if (!preflightResult.ok) reasons.push(...preflightResult.reasons.map((item) => `preflight:${item}`));
  if (!templateResult.ok) reasons.push(...templateResult.reasons.map((item) => `template:${item}`));
  if (RETAINED_EXECUTABLE_CASES.length !== 13) reasons.push('retained-count');
  const overlap = ADDED_CASE_IDS.filter((item) => RETAINED_EXECUTABLE_CASES.includes(item));
  if (overlap.length > 0) reasons.push('case-overlap');
  return {
    ok: reasons.length === 0,
    reasons,
    execution: 'NOT_RUN',
    gates: WAVE2_GATES,
    manifest: EVIDENCE_MANIFEST,
  };
}
