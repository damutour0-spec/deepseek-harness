#!/usr/bin/env node
// ============================================================================
// Wave 4 W4-B — Formal Evidence Summary Builder (OFFLINE PREP / NOT RUN)
// ============================================================================
// Aggregates preflight (triple old RUN/PREP anchors), compat probe (F4=OptionB),
// governance startup (F2=OptionA 43d4638d), 09-step6-dsh.json (F1=OptionA + F3=OptionA
// dual QMS+ERP including erp_audit_event and strict non-null 6-field runtimeActor),
// teardown boundary, and host redaction scan (actualSecretPatternsLoaded > 0).
// ============================================================================
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const evDir = process.argv[2];
if (!evDir) {
  console.error('Usage: w4b-build-summary.mjs <evidence-dir>');
  process.exit(2);
}

function readJson(name) {
  const p = join(evDir, name);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

const runMeta = readJson('00-run-meta.json') ?? {};
const preflight = readJson('01-preflight.json');
const pkiMeta = readJson('01b-pki-metadata.json');
const compat = readJson('02-compat-probe.json');
const govStart = readJson('03-governance-startup.json');
const dshResult = readJson('09-step6-dsh.json');
const teardown = readJson('10-teardown-boundary.json');
const redaction = readJson('redaction-scan.json');

const deviations = [];
if (compat?.warnings?.length) {
  for (const w of compat.warnings) deviations.push(`[compat] ${w}`);
}
if (compat?.blockers?.length) {
  for (const b of compat.blockers) deviations.push(`[compat-blocker] ${b}`);
}
if (dshResult?.erpAuditEventEvidence?.failureReasons?.length) {
  for (const r of dshResult.erpAuditEventEvidence.failureReasons) {
    deviations.push(`[erp-audit-or-6field-strict] ${r}`);
  }
}
if (dshResult?.unverifiedItems?.length) {
  for (const u of dshResult.unverifiedItems) deviations.push(`[unverified] ${u}`);
}
if (runMeta.aborted) {
  deviations.push(`[aborted] failedStep=${runMeta.failedStep || 'unknown'} reason=${runMeta.failureReason || 'unknown'}`);
}

let overallStatus = 'FAIL';
const boundaryOk = teardown?.status === 'PASS';
const redactionOk = redaction?.findingsCount === 0 && Number(redaction?.actualSecretPatternsLoaded ?? 0) > 0;
if (
  dshResult?.status === 'PASS_LAB_L2_REAL_RO_STUB' &&
  preflight?.status === 'PASS' &&
  govStart?.status === 'PASS' &&
  boundaryOk &&
  redactionOk &&
  !runMeta.aborted
) {
  overallStatus = 'PASS_LAB_L2_REAL_RO_STUB';
} else if (dshResult?.status === 'BLOCKED_PRODUCT_GAP_ERP_RUNTIME_ACTOR' && boundaryOk && redactionOk) {
  overallStatus = 'BLOCKED_PRODUCT_GAP_ERP_RUNTIME_ACTOR';
} else if ((compat?.status === 'BLOCKED' || dshResult?.status === 'BLOCKED_TIMEBOX_STOP_LOSS') && boundaryOk && redactionOk) {
  overallStatus = 'BLOCKED_TIMEBOX_STOP_LOSS';
}

const summary = {
  schema: 'eaagp.wave4.w4b-summary/v1',
  generatedAtUtc: new Date().toISOString(),
  authorizationRef: runMeta.authorizationRef || 'PENDING_OWNER_F6_APPROVAL',
  overallStatus,
  labels: {
    labOnly: true,
    productionTouched: false,
    llmDriver: 'isolated-deterministic-openai-stub',
    realLlmAcceptance: false,
    productionAcceptance: false,
    m4Pass: false,
    admissionGranted: false,
    fullVerificationClaimed: false,
    marketFlagsOpened: false,
  },
  exactThreeOwnerNotRunStatus: {
    'N6-node-cached-old-allow-replay': 'NOT RUN (Owner-accepted Plan A — no security model change)',
    'N6-old-epoch-decision-409': 'NOT RUN (Owner-accepted Plan A — no security model change)',
    'DSH-full-task': overallStatus === 'PASS_LAB_L2_REAL_RO_STUB'
      ? 'LAB_WINDOW_EXECUTED_PENDING_AC_WITNESS_AND_OWNER_ACCEPTANCE'
      : `NOT RUN / ${overallStatus}`,
  },
  oldRunPrepTripleAnchors: preflight?.oldRunPrepTripleAnchors ?? null,
  runMeta,
  checks: {
    preflight: preflight ? { status: preflight.status, prodHealthzCode: preflight.prodHealthzCode } : null,
    pki: pkiMeta ? { purposeIsolationVerified: pkiMeta.purposeIsolationVerified, distinctEd25519KeypairCount: pkiMeta.distinctEd25519KeypairCount } : null,
    compatProbe: compat ? {
      status: compat.status,
      nodeVersion: compat.runtime?.nodeVersion ?? null,
      tarballSha256Matched: compat.dshProvenance?.tarballSha256Matched ?? false,
      allNativeAddonsLocked: compat.dshProvenance?.allNativeAddonsLocked ?? false,
      tlsExtraCaPassed: compat.tlsExtraCaProbe?.passed ?? false,
      f4MandatoryDisclosure: compat.f4OptionBDisclosure?.mandatoryDisclosure ?? null,
    } : null,
    governanceStartup: govStart ? {
      status: govStart.status,
      imageTag: govStart.imageTag,
      imageId: govStart.imageId,
      dbRole: govStart.dbRole,
      migrationsApplied: govStart.migrationsApplied,
      hasPgPass: govStart.hasPgPass,
      authzPepModeUnset: govStart.authzPepModeUnset,
      marketFlagsClosed: govStart.marketFlagsClosed,
    } : null,
    dshTask: dshResult ? {
      status: dshResult.status,
      verdict: dshResult.verdict,
      taskRunStatus: dshResult.e2eFlow?.taskRunStatus ?? null,
      turnEndWithoutError: dshResult.e2eFlow?.turnEndWithoutError ?? false,
      qmsStrictSixNonNull: dshResult.governanceDbEvidence?.qmsDecisionWithStrictSixNonNullRuntimeActorCount ?? 0,
      erpStrictSixNonNull: dshResult.governanceDbEvidence?.erpDecisionWithStrictSixNonNullRuntimeActorCount ?? 0,
      toolInvocationsSucceededCount: dshResult.governanceDbEvidence?.toolInvocationsSucceededCount ?? 0,
      erpAuditHashChainValid: dshResult.erpAuditEventEvidence?.hashChainValid ?? false,
      erpAuditDecisionIdLinked: dshResult.erpAuditEventEvidence?.decisionIdLinked ?? false,
      erpAuditStrictSixNonNull: dshResult.erpAuditEventEvidence?.strictSixNonNullActorColumnsValid ?? false,
      negativeCasesPassed: (dshResult.negativeCases ?? []).filter((c) => c.passed).length,
      negativeCasesTotal: (dshResult.negativeCases ?? []).length,
    } : null,
  },
  redaction: redaction ? {
    status: redaction.status,
    findingsCount: redaction.findingsCount,
    totalFilesScanned: redaction.totalFilesScanned,
    actualSecretPatternsLoaded: redaction.actualSecretPatternsLoaded,
  } : { status: 'NOT_RUN', findingsCount: -1, actualSecretPatternsLoaded: 0 },
  teardownBoundary: teardown ?? { status: 'NOT_RUN' },
  deviationsAndAcReviewItems: deviations,
  witnessStatus: 'PENDING',
};

writeFileSync(join(evDir, '00-w4b-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

const mdLines = [
  '# Wave 4 W4-B Formal Isolated `/tmp` LAB Window Summary',
  '',
  `- **Authorization**: ${summary.authorizationRef}`,
  `- **Overall Status**: \`${summary.overallStatus}\``,
  `- **LLM Driver**: \`${summary.labels.llmDriver}\` (**realLlmAcceptance=false**, **productionAcceptance=false**)`,
  `- **F4=OptionB Disclosure**: ${compat?.f4OptionBDisclosure?.mandatoryDisclosure ?? '仅 Frozen 组合观测通过、不代表生产支持非标准 Node/无 Landlock/bwrap'}`,
  `- **Strict Disclaimers**: \`labOnly=true\`, \`productionTouched=false\`, \`m4Pass=false\`, \`admissionGranted=false\`, \`fullVerificationClaimed=false\`, \`marketFlagsOpened=false\``,
  `- **Operator Witness**: \`${summary.witnessStatus}\` (awaiting independent A/C witness review; never self-signed)`,
  '',
  '## 1. Exact 3 Owner-Accepted NOT RUN Status',
  `- \`N6-node-cached-old-allow-replay\`: ${summary.exactThreeOwnerNotRunStatus['N6-node-cached-old-allow-replay']}`,
  `- \`N6-old-epoch-decision-409\`: ${summary.exactThreeOwnerNotRunStatus['N6-old-epoch-decision-409']}`,
  `- \`DSH-full-task\`: ${summary.exactThreeOwnerNotRunStatus['DSH-full-task']}`,
  '',
  '## 2. Check Summary',
  `- **Governance Image (F2=OptionA)**: \`${summary.checks.governanceStartup?.imageTag ?? 'n/a'}\` (\`${summary.checks.governanceStartup?.imageId ?? 'n/a'}\`)`,
  `- **DSH Dual QMS+ERP Strict Closure (F3=OptionA)**: status=\`${summary.checks.dshTask?.status ?? 'MISSING'}\`, QMS strict-6=\`${summary.checks.dshTask?.qmsStrictSixNonNull}\`, ERP strict-6=\`${summary.checks.dshTask?.erpStrictSixNonNull}\`, \`erp_audit_event\` chain=\`${summary.checks.dshTask?.erpAuditHashChainValid}\`, decisionLink=\`${summary.checks.dshTask?.erpAuditDecisionIdLinked}\`, audit-6=\`${summary.checks.dshTask?.erpAuditStrictSixNonNull}\`, negatives=\`${summary.checks.dshTask?.negativeCasesPassed}/${summary.checks.dshTask?.negativeCasesTotal}\``,
  `- **Host Redaction Scan**: \`${summary.redaction.status}\` (findings=\`${summary.redaction.findingsCount}\`, actualSecretPatternsLoaded=\`${summary.redaction.actualSecretPatternsLoaded}\`)`,
  `- **Teardown Boundary**: \`${summary.teardownBoundary?.status ?? 'MISSING'}\``,
  '',
  '## 3. Deviations & A/C Review Items',
  ...(deviations.length ? deviations.map((d) => `- ${d}`) : ['- None recorded.']),
  '',
];

writeFileSync(join(evDir, '00-w4b-summary.md'), `${mdLines.join('\n')}\n`, 'utf8');
console.log(JSON.stringify({ overallStatus, deviationsCount: deviations.length }));
