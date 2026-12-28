// Offline contracts for the wave-2 governance image plan and the item 220 + D1
// isolated LAB window. Fixtures only: no Docker, no network, no secrets, no LAB.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  RUNTIME_ACTOR_SIX_FIELDS,
  evaluateP2,
} from '../ITEM-182-EXTERNAL-LAB/item182-matrix-assertions.mjs';

export { RUNTIME_ACTOR_SIX_FIELDS, evaluateP2 };

export const WAVE2_BASE_COMMIT = '4c46b0ff410e92254201a975cd42f9afff9176ca';
export const PRODUCTION_IMAGE_ID = 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917';
export const PRODUCTION_IMAGE_TAG = 'deploy-governance:window1-407bc56-20261225';

export const REQUIRED_MERGES = Object.freeze([
  { pr: 170, merge: '14c1f79ad994a59a1a4d39d83b58e52e1a7bf8e4' },
  { pr: 172, merge: 'bbc2ba68b8e9fd212c5c89da069f130fbc01778e' },
  { pr: 174, merge: '25375c6d5d345d696af9c78729819bcbf8476ea8' },
  { pr: 180, merge: 'f7587116dda29ced70f62ddf4bc078a1bc8bfcee' },
]);

export const RETAINED_EXECUTABLE_CASES = Object.freeze([
  'P0-lab-stack-isolation',
  'P1-rit-mtls-node',
  'P2-qms-real-read',
  'P3-erp-real-read',
  'P4-erp-not-found',
  'N1-cross-tenant',
  'N2-no-policy',
  'N3-non-grant-position',
  'N4-grant-revoked-stop',
  'N5-grant-expired-stop',
  'N6-old-rit-epoch-replay',
  'N7-erp-write-failclosed',
  'N9-lease-vs-decision',
]);

export const OWNER_NOT_RUN_DECISION = Object.freeze({
  item: 234,
  event: 'e3456',
  decidedAt: '2026-12-28T07:48:00+08:00',
  option: 'A',
  scope: 'n6-cached-dsh-and-n6-old-epoch',
  n8502Decision: Object.freeze({
    item: 229,
    event: 'e3362',
    removedFromWhitelist: true,
    realGovernance502Required: true,
  }),
  n8503Decision: Object.freeze({
    item: 234,
    event: 'e3456',
    method: 'owner-safe-reversible-table-rename',
    approved: true,
  }),
  priorB2Decision: Object.freeze({
    item: 229,
    decidedAt: '2026-12-27T22:22:00+08:00',
    option: 1,
  }),
});

export const OWNER_ACCEPTED_NOT_RUN_CASES = Object.freeze([
  'N6-node-cached-old-allow-replay',
  'DSH-full-task',
  'N6-old-epoch-decision-409',
]);

const OWNER_EXCLUSIONS = new Set(['D3_TOOL_GRANT', 'D2_REAL_ENGINES']);

export function ownerNotRunStamp(caseId) {
  if (!OWNER_ACCEPTED_NOT_RUN_CASES.includes(caseId)) {
    throw Object.assign(new Error('owner-not-run'), { code: 'owner-not-run' });
  }
  return {
    verdict: 'NOT RUN',
    ownerAccepted: true,
    ownerAcceptedNotRun: true,
    ownerDecisionItem: OWNER_NOT_RUN_DECISION.item,
    ownerDecisionEvent: OWNER_NOT_RUN_DECISION.event,
    ownerDecisionAt: OWNER_NOT_RUN_DECISION.decidedAt,
    ownerDecisionOption: OWNER_NOT_RUN_DECISION.option,
    passForbidden: true,
  };
}

export function judgeOwnerNotRunCase(item) {
  const id = String(item?.id ?? item?.caseId ?? '');
  const verdict = item?.verdict;
  const notRun = verdict === 'NOT RUN' || verdict === 'NOT_RUN';
  const accepted = item?.ownerAccepted === true || item?.ownerAcceptedNotRun === true;
  const exclusion = item?.exclusion === true || OWNER_EXCLUSIONS.has(id);
  const whitelisted = OWNER_ACCEPTED_NOT_RUN_CASES.includes(id);
  const reasons = [];
  if (verdict === 'PASS' && (whitelisted || exclusion)) reasons.push(whitelisted ? 'whitelist-pass' : 'exclusion-pass');
  if (exclusion && accepted) reasons.push('exclusion-accepted');
  if (accepted && !whitelisted) reasons.push('accept-outside-whitelist');
  if (whitelisted && verdict === 'PASS') {
    // whitelist-pass already recorded above
  } else if (whitelisted && !notRun) reasons.push('whitelist-verdict');
  else if (whitelisted && !accepted) reasons.push('whitelist-unaccepted');
  else if (whitelisted && accepted && notRun) {
    if (item?.ok === true) reasons.push('whitelist-ok');
    if (item?.ownerAccepted !== true || item?.ownerAcceptedNotRun !== true || item?.passForbidden !== true) reasons.push('owner-flags');
    if (id === 'N6-node-cached-old-allow-replay' && item.nodeAgentCache !== false) reasons.push('n6-disclosure');
    if (id === 'DSH-full-task' && item.taskCompleted !== false) reasons.push('dsh-disclosure');
    if (id === 'N6-old-epoch-decision-409') {
      const hasReason = Array.isArray(item.reasons) && item.reasons.includes('epoch-stale-not-legally-reproducible');
      if (item.injected !== false || item.execution !== 'NOT_RUN' || item.blockedByFrozenProduct !== true || item.legallyReproducible === true || !hasReason) {
        reasons.push('n6-epoch-disclosure');
      }
    }
  } else if (notRun && !exclusion) reasons.push('unexpected-not-run');
  return { ok: reasons.length === 0, reasons, whitelisted, exclusion };
}

export const ADDED_CASE_IDS = Object.freeze([
  'P2-qms-runtimeActor-six-fields',
  'ERP-write-gate-runtimeActor-six-fields',
  'N8-503-run-grant-store',
  'N8-503-b-grant-store',
  'N8-503-b-decision-store',
  'N8-502-b-run-helper',
  'N6-node-cached-old-allow-replay',
  'N6-old-epoch-decision-409',
  'N9-lease-expiry-while-authorized',
  'N9-lease-stale-generation-while-authorized',
  'DSH-full-task',
]);

export const FORBIDDEN_EVIDENCE_DIRS = Object.freeze([
  'evidence-20261226',
  'evidence-20261227',
  'evidence-20261228',
  'evidence-20261228-05d',
  'evidence-20261228-05d-r2',
  'evidence-20261228-05d-window',
  'evidence-20261228-05e',
  'evidence-20261228-05e-window',
  'evidence-d1d5-fixes-20261227',
  'phase2a-20261227',
  'phase2b-20261227',
]);

export const N8_CASES = Object.freeze([
  {
    caseId: 'N8-503-run-grant-store',
    status: 503,
    code: 'AUTHORIZATION_DECISION_UNAVAILABLE',
    detailReason: 'GRANT_STORE_UNAVAILABLE',
  },
  {
    caseId: 'N8-503-b-grant-store',
    status: 503,
    code: 'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE',
    detailReason: 'GRANT_STORE_UNAVAILABLE',
  },
  {
    caseId: 'N8-503-b-decision-store',
    status: 503,
    code: 'AUTHORIZATION_DECISION_UNAVAILABLE',
    detailReason: 'DECISION_STORE_UNAVAILABLE',
  },
  {
    caseId: 'N8-502-b-run-helper',
    status: 502,
    code: 'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
    retryable: true,
    audit: 'SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED',
  },
]);

const IMAGE_SCHEMA = 'wave2-offline-image-plan-20261227';
const WINDOW_SCHEMA = 'wave2-offline-lab-window-plan-20261227';

export const IMAGE_PLAN_REQUIRED_PHRASES = Object.freeze([
  'item 222',
  'e3240',
  'item 224',
  'item 220',
  'item 221',
  WAVE2_BASE_COMMIT,
  ...REQUIRED_MERGES.map((row) => row.merge),
  PRODUCTION_IMAGE_ID,
  PRODUCTION_IMAGE_TAG,
  'NOT RUN',
  '禁止 docker push',
  '不替换',
  '生产 compose',
  '72h',
  'RBK-ITEM117-NODE-20261227-121738',
  'node.win.1',
  'healthz',
  '不伪造',
  'D3',
  'ToolGrant',
  'RAGFlow',
  'ContextForge',
]);

export const WINDOW_PLAN_REQUIRED_PHRASES = Object.freeze([
  'item 222',
  'e3240',
  'item 220',
  'item 221',
  '另行书面授权',
  '不启动',
  'P2-qms-runtimeActor-six-fields',
  'ERP-write-gate-runtimeActor-six-fields',
  'AUTHORIZATION_DECISION_UNAVAILABLE',
  'AUTHORIZATION_DECISION_GRANT_UNAVAILABLE',
  'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
  'N6-node-cached-old-allow-replay',
  'AUTHORIZATION_DECISION_EPOCH_STALE',
  'LEASE_EXPIRED',
  'LEASE_GENERATION_STALE',
  'SESSION_RESOURCE_ID',
  'REQUIRE_RELEASE_SIGNATURE',
  'audience',
  'ToolGrant',
  'RAGFlow',
  'ContextForge',
  'evidence-wave2-item220-d1',
  'evidence-20261228-05e-window',
  '不弱化',
  'PR #24',
  'PR #25',
  'PR #35',
  'E-05',
  'EPOCH_STALE',
  '13',
  PRODUCTION_IMAGE_ID,
  WAVE2_BASE_COMMIT,
]);

function verdictOf(reasons) {
  return { ok: reasons.length === 0, verdict: reasons.length === 0 ? 'PASS' : 'FAIL', reasons };
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

export function extractJsonBySchema(markdown, schema) {
  const blocks = markdown.matchAll(/```json\s*([\s\S]*?)```/g);
  for (const block of blocks) {
    const parsed = JSON.parse(block[1]);
    if (parsed?.schema === schema) return parsed;
  }
  return null;
}

export function evaluateImagePlanRecord(record) {
  const reasons = [];
  if (!record || record.schema !== IMAGE_SCHEMA) reasons.push('schema');
  if (record?.sourceCommit !== WAVE2_BASE_COMMIT) reasons.push('source-commit');
  if (record?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (record?.pushed !== false) reasons.push('pushed');
  if (record?.deployed !== false) reasons.push('deployed');
  if (record?.productionWrite !== false) reasons.push('production-write');
  if (record?.remoteLab !== false) reasons.push('remote-lab');
  if (record?.remoteBuild !== false) reasons.push('remote-build');
  if (record?.touchesNodeWin1 !== false) reasons.push('node-win-1');
  if (record?.windowStarted !== false) reasons.push('window-started');
  if (record?.imageId === PRODUCTION_IMAGE_ID) reasons.push('image-id-is-production');
  if (record?.imageBuild === 'NOT_RUN') {
    if (record.imageId != null) reasons.push('image-id-while-not-run');
    if (record.configDigest != null) reasons.push('config-digest-while-not-run');
    if (record.archiveSha256 != null) reasons.push('archive-sha-while-not-run');
  } else if (record?.imageBuild === 'PASS') {
    if (typeof record.imageId !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(record.imageId)) reasons.push('image-id');
    if (typeof record.archiveSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.archiveSha256)) reasons.push('archive-sha');
    if (typeof record.configDigest !== 'string' || !/^[0-9a-f]{64}$/.test(record.configDigest)) reasons.push('config-digest');
    if (record.executedLocally !== true) reasons.push('pass-without-local-execution');
  } else {
    reasons.push('image-build');
  }
  const ok = reasons.length === 0;
  return { ok, verdict: ok ? record.imageBuild : 'FAIL', reasons };
}

export function evaluateWindowPlanRecord(record) {
  const reasons = [];
  if (!record || record.schema !== WINDOW_SCHEMA) reasons.push('schema');
  if (record?.windowStarted !== false) reasons.push('window-started');
  if (record?.e00 !== 'PENDING_OWNER_AUTHORIZATION') reasons.push('e00');
  if (record?.archiveDirPattern !== 'evidence-wave2-item220-d1-YYYYMMDD') reasons.push('archive');
  if (record?.d3ToolGrant !== 'EXCLUDED') reasons.push('d3');
  if (record?.d2Engines !== 'NOT_RUN') reasons.push('d2');
  if (record?.requireReleaseSignature !== 'must-stay-enabled') reasons.push('signature');
  if (record?.audienceCheck !== 'must-stay-enforced') reasons.push('audience');
  if (record?.base !== WAVE2_BASE_COMMIT) reasons.push('base');
  if (record?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (record?.productionWrite !== false) reasons.push('production-write');
  if (record?.remoteLab !== false) reasons.push('remote-lab');
  const ok = reasons.length === 0;
  return { ok, verdict: ok ? 'NOT_RUN' : 'FAIL', reasons };
}

export function missingPhrases(text, phrases) {
  return phrases.filter((phrase) => !text.includes(phrase));
}

export function evaluateArchiveDir(name) {
  const base = String(name ?? '').replace(/\\/g, '/').split('/').filter(Boolean).at(-1) ?? '';
  if (FORBIDDEN_EVIDENCE_DIRS.includes(base)) return { ok: false, reasons: ['forbidden-historical'] };
  if (!/^evidence-wave2-item220-d1-\d{8}$/.test(base)) return { ok: false, reasons: ['name'] };
  return { ok: true, reasons: [] };
}

export function evaluateRuntimeActorSixFields({ actor, expected, sessionScoped = true }) {
  const reasons = [];
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) {
    return { ok: false, verdict: 'FAIL', reasons: ['missing-actor'] };
  }
  for (const field of RUNTIME_ACTOR_SIX_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(actor, field)) reasons.push(`missing:${field}`);
  }
  if (!nonEmpty(actor.runtimeIdentity)) reasons.push('empty:runtimeIdentity');
  if (!nonEmpty(actor.tenantId)) reasons.push('empty:tenantId');
  if (sessionScoped) {
    if (!nonEmpty(actor.sessionId)) reasons.push('empty:sessionId');
    if (!nonEmpty(actor.grantId)) reasons.push('empty:grantId');
  }
  if (expected && typeof expected === 'object') {
    for (const field of RUNTIME_ACTOR_SIX_FIELDS) {
      if (reasons.includes(`missing:${field}`)) continue;
      const actual = typeof actor[field] === 'string' ? actor[field].trim() : (actor[field] ?? null);
      const want = typeof expected[field] === 'string' ? expected[field].trim() : (expected[field] ?? null);
      if (actual !== want) reasons.push(`mismatch:${field}`);
    }
  }
  return verdictOf(reasons);
}

function decisionField(row, names) {
  const actor = row?.environment?.runtimeActor ?? {};
  const env = row?.environment ?? {};
  for (const name of names) {
    if (row?.[name] != null && row[name] !== '') return row[name];
    if (env[name] != null && env[name] !== '') return env[name];
    if (actor[name] != null && actor[name] !== '') return actor[name];
  }
  return null;
}

export function selectFixtureDecisions(rows, selector = {}) {
  const list = Array.isArray(rows) ? rows : [];
  return list.filter((row) => {
    if (!row || typeof row !== 'object') return false;
    if (row.source === 'sql-insert' || row.forged === true || row.realCall === false) return false;
    if (selector.action && row.action !== selector.action) return false;
    if (selector.decision && row.decision !== selector.decision) return false;
    if (selector.sessionId && decisionField(row, ['sessionId']) !== selector.sessionId) return false;
    if (selector.taskId && decisionField(row, ['taskId', 'taskRunId']) !== selector.taskId) return false;
    if (selector.grantId && decisionField(row, ['grantId']) !== selector.grantId) return false;
    return true;
  });
}

export function evaluateQmsRuntimeActorCase({ evidence, expectedActor, selector } = {}) {
  if (!expectedActor || typeof expectedActor !== 'object' || Array.isArray(expectedActor)) {
    return { ok: false, verdict: 'FAIL', reasons: ['missing-expected-actor'], caseId: 'P2-qms-runtimeActor-six-fields' };
  }
  const rows = evidence?.authorizationDecisions;
  if (!Array.isArray(rows)) {
    return { ok: false, verdict: 'FAIL', reasons: ['decisions'], caseId: 'P2-qms-runtimeActor-six-fields' };
  }
  const chosen = selector
    ? selectFixtureDecisions(rows, { ...selector, action: 'qms.tool.invoke', decision: 'PERMIT' })
    : selectFixtureDecisions(rows, { action: 'qms.tool.invoke', decision: 'PERMIT' });
  if (chosen.length !== 1) {
    return {
      ok: false,
      verdict: 'FAIL',
      reasons: [chosen.length === 0 ? 'no-permit' : 'duplicate-decision'],
      caseId: 'P2-qms-runtimeActor-six-fields',
    };
  }
  const actorResult = evaluateRuntimeActorSixFields({
    actor: chosen[0].environment?.runtimeActor,
    expected: expectedActor,
    sessionScoped: true,
  });
  return { ...actorResult, caseId: 'P2-qms-runtimeActor-six-fields' };
}

export function evaluateErpWriteGateRuntimeActorCase({ evidence, expectedActor, selector } = {}) {
  const reasons = [];
  if (!expectedActor || typeof expectedActor !== 'object' || Array.isArray(expectedActor)) {
    reasons.push('missing-expected-actor');
  }
  const rows = evidence?.authorizationDecisions;
  if (!Array.isArray(rows)) reasons.push('decisions');
  const chosen = Array.isArray(rows)
    ? selectFixtureDecisions(rows, {
      ...(selector ?? {}),
      action: 'erp.update_work_order_status',
      ...(selector ? { decision: 'DENY' } : {}),
    })
    : [];
  const row = chosen.length === 1 ? chosen[0] : null;
  if (chosen.length !== 1) reasons.push(chosen.length === 0 ? 'no-write-decision' : 'duplicate-decision');
  if (row && row.decision !== 'DENY') reasons.push('not-deny');
  if ((evidence?.succeededWriteCount ?? 0) !== 0) reasons.push('write-succeeded');
  if (evidence?.sshInvoked !== false) reasons.push('ssh-invoked');
  if (evidence?.workOrderUnchanged !== true) reasons.push('work-order-changed');
  const actorResult = row
    ? evaluateRuntimeActorSixFields({
      actor: row.environment?.runtimeActor,
      expected: expectedActor,
      sessionScoped: true,
    })
    : { reasons: [] };
  const all = [...reasons, ...actorResult.reasons];
  return {
    ok: all.length === 0,
    verdict: all.length === 0 ? 'PASS' : 'FAIL',
    reasons: all,
    caseId: 'ERP-write-gate-runtimeActor-six-fields',
  };
}

export function evaluateN8Case(observed) {
  if (!observed || observed.injected !== true) {
    return { ok: false, verdict: 'NOT_RUN', reasons: ['not-injected'], caseId: observed?.caseId ?? null };
  }
  const spec = N8_CASES.find((item) => item.caseId === observed.caseId);
  if (!spec) return { ok: false, verdict: 'FAIL', reasons: ['unknown-case'], caseId: observed.caseId ?? null };
  const reasons = [];
  if (observed.status !== spec.status) reasons.push('status');
  if (observed.code !== spec.code) reasons.push('code');
  if (spec.detailReason && observed.detailReason !== spec.detailReason) reasons.push('detailReason');
  if (spec.retryable === true && observed.retryable !== true) reasons.push('retryable');
  if (spec.audit && !(observed.audits ?? []).includes(spec.audit)) reasons.push('audit');
  if (observed.taskRunMutated === true) reasons.push('taskRun-mutated');
  return { ok: reasons.length === 0, verdict: reasons.length === 0 ? 'PASS' : 'FAIL', reasons, caseId: spec.caseId };
}

export function evaluateN6CachedOldAllow(input) {
  if (!input || input.injected !== true) {
    return { ok: false, verdict: 'NOT_RUN', reasons: ['not-injected'], caseId: 'N6-node-cached-old-allow-replay' };
  }
  const reasons = [];
  if (input.cachedAllowPresent !== true) reasons.push('cached-allow-missing');
  if (input.executed === true || input.succeededToolInvocationsIncreased === true) reasons.push('executed');
  if (input.newDecisionCreated === true) reasons.push('new-decision');
  return { ...verdictOf(reasons), caseId: 'N6-node-cached-old-allow-replay' };
}

export function evaluateN6OldEpoch409(input) {
  if (!input || input.injected !== true) {
    return { ok: false, verdict: 'NOT_RUN', reasons: ['not-injected'], caseId: 'N6-old-epoch-decision-409' };
  }
  const reasons = [];
  if (input.status !== 409) reasons.push('status');
  if (!['AUTHORIZATION_DECISION_EPOCH_STALE', 'AUTHORIZATION_DECISION_EPOCH_MISMATCH'].includes(input.code)) {
    reasons.push('code');
  }
  if (input.taskRunUnchanged !== true) reasons.push('task-run-changed');
  if (input.oldPermitPreserved !== true) reasons.push('old-permit');
  return { ...verdictOf(reasons), caseId: 'N6-old-epoch-decision-409' };
}

export function evaluateN9LeaseFault(input) {
  if (!input || input.injected !== true) {
    return { ok: false, verdict: 'NOT_RUN', reasons: ['not-injected'], caseId: null };
  }
  const caseId = input.mode === 'expiry'
    ? 'N9-lease-expiry-while-authorized'
    : input.mode === 'stale-generation'
      ? 'N9-lease-stale-generation-while-authorized'
      : null;
  const reasons = [];
  if (input.authorizationPassed !== true) reasons.push('authorization-did-not-pass');
  if (Number(input.status) !== 409) reasons.push('status');
  if (input.mode === 'expiry') {
    if (input.errorCode !== 'LEASE_EXPIRED') reasons.push('error-code');
  } else if (input.mode === 'stale-generation') {
    if (input.errorCode !== 'LEASE_GENERATION_STALE') reasons.push('error-code');
  } else {
    reasons.push('mode');
  }
  if (input.completed === true || input.finalStatus === 'COMPLETED') reasons.push('completed');
  if (input.bindingActive === false) reasons.push('binding-mutated');
  if (input.leaseRestored === false) reasons.push('lease-not-restored');
  return { ...verdictOf(reasons), caseId };
}

function dshWeakeningReasons(env) {
  const reasons = [];
  const blob = JSON.stringify(env ?? {});
  if (env?.REQUIRE_RELEASE_SIGNATURE === 'false' || env?.REQUIRE_RELEASE_SIGNATURE === false) reasons.push('signature-disabled');
  if (env?.SKIP_MANIFEST_AUDIENCE === 'true' || env?.SKIP_MANIFEST_AUDIENCE === true || env?.audienceCheck === 'skip') {
    reasons.push('audience-skipped');
  }
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(blob)) reasons.push('secret-material');
  return reasons;
}

export function assessDshLabConfig(env) {
  const reasons = [...dshWeakeningReasons(env)];
  const session = nonEmpty(env?.SESSION_RESOURCE_ID);
  const rit = nonEmpty(env?.RIT_RESOURCE_ID);
  if (!session) reasons.push('session-resource-missing');
  else if (session.includes('__')) reasons.push('session-resource-placeholder');
  if (!rit) reasons.push('rit-resource-missing');
  else if (session && rit && session !== rit) reasons.push('resource-id-mismatch');
  const weakened = reasons.some((item) => ['signature-disabled', 'audience-skipped', 'secret-material'].includes(item));
  return {
    weakened,
    readyForLabConfig: reasons.length === 0,
    execution: 'NOT_RUN',
    reasons,
    verdict: weakened ? 'FAIL' : 'NOT_RUN',
  };
}

function activeBypass(text, pattern) {
  return String(text ?? '').split(/\r?\n/).some((line) => {
    if (/禁止|不得|不要|do not|don't/i.test(line)) return false;
    const code = line.replace(/#.*/, '').trim();
    return pattern.test(code);
  });
}

export function assessDshTemplate(text) {
  const reasons = [];
  const body = String(text ?? '');
  if (!body.includes('SESSION_RESOURCE_ID=')) reasons.push('missing-session-resource');
  if (!body.includes('__LAB_SESSION_RESOURCE_ID__')) reasons.push('missing-placeholder');
  if (activeBypass(body, /^REQUIRE_RELEASE_SIGNATURE\s*=\s*false$/i)) reasons.push('signature-disabled');
  if (activeBypass(body, /^SKIP_MANIFEST_AUDIENCE\s*=\s*true$/i)) reasons.push('audience-skipped');
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(body)) reasons.push('secret-material');
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN' };
}

export function evaluateFullDshTask(input) {
  const safety = assessDshLabConfig(input?.env ?? {});
  if (safety.weakened) {
    return { ok: false, verdict: 'FAIL', execution: 'NOT_RUN', reasons: safety.reasons, caseId: 'DSH-full-task' };
  }
  if (input?.injected !== true) {
    return {
      ok: false,
      verdict: 'NOT_RUN',
      execution: 'NOT_RUN',
      reasons: ['not-executed', ...safety.reasons],
      caseId: 'DSH-full-task',
    };
  }
  const reasons = [...safety.reasons];
  if (input.taskCompleted !== true) reasons.push('task-not-completed');
  if (input.audienceChecked !== true) reasons.push('audience-not-checked');
  if (input.releaseSignatureVerified !== true) reasons.push('signature-not-verified');
  if (input.epochCheckDisabled === true) reasons.push('epoch-check-disabled');
  return { ...verdictOf(reasons), execution: reasons.length === 0 ? 'PASS' : 'FAIL', caseId: 'DSH-full-task' };
}

export function evaluateExclusion(kind, claimedVerdict) {
  if (kind !== 'D3_TOOL_GRANT' && kind !== 'D2_REAL_ENGINES') {
    return { ok: false, verdict: 'FAIL', reasons: ['kind'] };
  }
  if (claimedVerdict === 'PASS') return { ok: false, verdict: 'FAIL', reasons: ['exclusion-marked-pass'] };
  return { ok: true, verdict: 'NOT_RUN', inScope: false, reasons: [] };
}

export function expectedImageBuildCommands(commit = WAVE2_BASE_COMMIT) {
  return {
    status: 'NOT_RUN',
    commands: [
      `git archive --format=tar.gz -o gov-wave2-${commit.slice(0, 12)}.tar.gz ${commit}:governance`,
      'docker build --pull=false -t deploy-governance:wave2-lab-NOTRUN .',
      'docker image inspect --format "{{.Id}}" deploy-governance:wave2-lab-NOTRUN',
    ],
  };
}

const PLAN_FILES = Object.freeze({
  image: 'docs/ops/item224-governance-image-offline-build-plan-20261227.md',
  window: 'docs/ops/item220-221-wave2-isolated-lab-window-plan-20261227.md',
  template: '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/node-agent.config.env.example',
});

export function validateRepositoryPlans(rootDir) {
  const reasons = [];
  const imageText = readFileSync(resolve(rootDir, PLAN_FILES.image), 'utf8');
  const windowText = readFileSync(resolve(rootDir, PLAN_FILES.window), 'utf8');
  const templateText = readFileSync(resolve(rootDir, PLAN_FILES.template), 'utf8');
  const imageRecord = extractJsonBySchema(imageText, IMAGE_SCHEMA);
  const windowRecord = extractJsonBySchema(windowText, WINDOW_SCHEMA);
  const imageResult = evaluateImagePlanRecord(imageRecord);
  const windowResult = evaluateWindowPlanRecord(windowRecord);
  if (!imageResult.ok) reasons.push(...imageResult.reasons.map((item) => `image:${item}`));
  if (imageRecord?.imageBuild !== 'NOT_RUN') reasons.push('image:committed-record-must-stay-not-run');
  if (!windowResult.ok) reasons.push(...windowResult.reasons.map((item) => `window:${item}`));
  reasons.push(...missingPhrases(imageText, IMAGE_PLAN_REQUIRED_PHRASES).map((item) => `image-phrase:${item}`));
  reasons.push(...missingPhrases(windowText, WINDOW_PLAN_REQUIRED_PHRASES).map((item) => `window-phrase:${item}`));
  if ([imageText, windowText, templateText].some((text) => activeBypass(text, /^REQUIRE_RELEASE_SIGNATURE\s*=\s*false$/i))) {
    reasons.push('signature-disabled-in-doc');
  }
  if (/已替换\s*`?830ec81c/.test(imageText + windowText)) reasons.push('claims-image-replaced');
  if (/imageBuild"\s*:\s*"PASS"/.test(imageText)) reasons.push('forged-image-pass');
  const template = assessDshTemplate(templateText);
  if (!template.ok) reasons.push(...template.reasons.map((item) => `template:${item}`));
  const overlap = ADDED_CASE_IDS.filter((item) => RETAINED_EXECUTABLE_CASES.includes(item));
  if (overlap.length > 0) reasons.push('case-id-overlap');
  if (RETAINED_EXECUTABLE_CASES.length !== 13) reasons.push('retained-count');
  const commands = expectedImageBuildCommands();
  if (commands.status !== 'NOT_RUN') reasons.push('expected-command-status');
  if (commands.commands.some((line) => /\bdocker push\b/.test(line))) reasons.push('expected-command-pushes');
  return {
    ok: reasons.length === 0,
    reasons,
    image: imageResult,
    window: windowResult,
    execution: 'NOT_RUN',
  };
}
