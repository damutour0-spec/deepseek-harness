// Offline contracts and strict evaluators for Wave 4 W4-B (item 221) test scaffold & docs PR.
// Approval Ref: Owner-2026-12-29T01:03CST-DA-item257-e4005-W4B-F5-F7 (F1-F4 per item255 e3957).
// Pure offline module: zero Docker, zero SSH, zero network, zero secrets, zero host execution.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const W4B_APPROVAL_REF = 'Owner-2026-12-29T01:03CST-DA-item257-e4005-W4B-F5-F7';
export const W4B_F1_F4_DECISION_REF = 'Owner-DA-item255-e3957';
export const W4B_PROPOSAL_SHA256 = 'c721550fc19fed67337e3ab90442d4c912e6e48d6533bd8375359a7d7b836192';

export const W4B_ASSESSMENT_REPORT_BYTES = 80408;
export const W4B_ASSESSMENT_REPORT_SHA256 = '161705eb6ed12d51c1cbde602abfa45ae17d19d1a532ab15dedce5541611cf61';

export const PINNED_CANDIDATE_IMAGE_TAG = 'deploy-governance:wave2-lab-ad240d5-20261227';
export const PINNED_CANDIDATE_IMAGE_ID = 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5';
export const PINNED_CANDIDATE_COMMIT = 'ad240d5fbbf9b6ca0e3d93848b4b5629879ab1c1';

// M4-14 audit-fact sync: W4-B Formal F6 attempt3 ran on the post-PR #198 image (0e635180) with
// runner 7f4b7b0e (PR #199) and was Owner-accepted (e4399) as L2 isolated LAB PASS (Stub).
export const W4B_POST_PR198_LAB_IMAGE_TAG = 'deploy-governance:wave4-lab-611b85aa-20261229';
export const W4B_POST_PR198_LAB_IMAGE_ID = 'sha256:0e6351809156844ec5168b047dc3c1d0b783e5308233eebb19e24c7a0d2459b8';
export const W4B_POST_PR198_LAB_IMAGE_COMMIT = '611b85aae8eaa72b1f407e046e01d5b403f53f48';
export const W4B_F6_ATTEMPT3_RUNNER_COMMIT = '7f4b7b0e59c50b8c20ba5f09db5708b5dff889d1';
export const W4B_F6_ATTEMPT3_OWNER_ACCEPTANCE_REF = 'Owner-2026-12-29T16:08CST-DA-item278-e4399-W4B-Accepted-And-W3B-Prep';

export const PRODUCTION_ROLLBACK_IMAGE_TAG = 'deploy-governance:window1-407bc56-20261225';
export const PRODUCTION_ROLLBACK_IMAGE_ID = 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917';
export const PRODUCTION_ROLLBACK_COMMIT = '407bc564aab01c3b046a208ead8c23e9365dca65';

export const SUPPORTING_IMAGES = Object.freeze({
  postgres16: Object.freeze({
    tag: 'postgres:16',
    id: 'sha256:dd2bf3ce2dc83a81674cf7f217fcfd8a5009a4b325dda5b843bfee82a06cff6f',
  }),
  nats210: Object.freeze({
    tag: 'nats:2.10',
    id: 'sha256:5498ba57b9471840be3d15b033a4eec554d1c02fa6c2cc0ca2d888637f6c6e2f',
  }),
});

export const RUNTIME_ACTOR_SIX_FIELDS = Object.freeze([
  'runtimeIdentity',
  'tenantId',
  'sessionId',
  'taskId',
  'grantId',
  'delegatedBy',
]);

export const EXACT_THREE_OWNER_NOT_RUN = Object.freeze([
  'N6-node-cached-old-allow-replay',
  'N6-old-epoch-decision-409',
  'DSH-full-task',
]);

export const F4_LOCKED_RUNTIME = Object.freeze({
  nodeVersion: 'v22.23.5',
  dshPackage: '@deepseek-ai/dsh',
  dshVersion: '0.2.2-rc.1',
  dshTarballSha256: 'ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6',
  landlockInLsm: false,
  bwrapFunctional: false,
  dshBuiltInFallback: true,
  nativeAddons: Object.freeze([
    Object.freeze({ name: 'node-addon-require-builtin-linux-x64-gnu', version: '0.1.10' }),
    Object.freeze({ name: '@img/sharp-linux-x64', version: '0.35.5' }),
    Object.freeze({ name: '@img/sharp-libvips-linux-x64', version: '1.3.4' }),
  ]),
  mandatoryDisclosure: '仅 Frozen 组合观测通过、不代表生产支持非标准 Node/无 Landlock/bwrap',
  mandatoryDisclosureEncoding: 'utf-8',
  mandatoryDisclosureAscii: 'Observed PASS strictly for this Frozen LAB combination only; does not imply production support for non-standard Node or absent Landlock/bwrap.',
});

export const OLD_RUN_PREP_TRIPLE_ANCHORS = Object.freeze({
  oldRunDir: '/tmp/eaagp-wave2-20261227-b2',
  oldPrepDir: '/tmp/eaagp-wave2-20261227-b2-prep',
  metadataTree: Object.freeze({
    oldRun: '7ae3d4f9223a8885e021bbfed6dbd4c351efac604fb96f63e0dc47984982a550',
    oldPrep: '96f8d9f87ae009ffce8ae2f63425c1e23957655010463c505db9c775b5afc341',
  }),
  nulSafeContent: Object.freeze({
    oldRun: 'b1627b382842ace39b633e1a6b7a139cb8fdc180f244baccf762b0c4ac4a2bfa',
    oldPrep: 'b9f52fc12ad306de3e530d147467e715c4a4a35c6537aeee2cfd4547559f8186',
  }),
  legacyCompatContent: Object.freeze({
    oldRun: 'f3f8a747b5d1bf66e7b67bc5b84613ea476bb1edd4acdbf031f19a2577d52d78',
    oldPrep: '2a0fa73b893920dc015dc308dd3f8ae90c1ae82edbe72c6b61a5ef95c8c08d5d',
  }),
});

export const STAGE1_FINAL_AUTHORITATIVE_HASHES = Object.freeze({
  'scripts/stage1-dsh-harness.mjs': '9e5141ba4f51c3ab5e5cba752eaa14e0a4614263c107c69592d1e72b4ad4e95f',
  'stage1-run.sh': '7a2a5cfb3b7560ac37f35898d92db74304faedefe4aa18c6df5a693e51c087b5',
  'stage1-cleanup.sh': '6b3e527eeffd31928a11ffcd52ba8372a654688e4fa0eed982b9b4d01c915991',
  'MANIFEST-SHA256.txt': '0659a2a2132efbbf03a6a2d825a12fd759627fbba6ec95437e46c2380f0be951',
});

export const ERP_AUDIT_GENESIS_HASH = `sha256:${'0'.repeat(64)}`;

export const ERP_FOUR_NULL_PRODUCT_GAP = Object.freeze({
  classification: 'CONFIRMED_PRODUCT_CODE_GAP',
  nullFieldsInRealDshPath: Object.freeze(['sessionId', 'taskId', 'grantId', 'delegatedBy']),
  reasons: Object.freeze([
    'governance/src/integrations/erp-mcp-http.ts:344-359 reads sessionId/taskId/grantId/delegatedBy only from params.arguments, never from x-eaagp-session-id / x-eaagp-task-id HTTP headers or params._meta',
    'governance/src/integrations/erp-adapter.ts:138-153 declares additionalProperties:false on ERP tool inputSchema (business fields only, e.g. workOrderNo)',
    'node-agent/erp-mcp.mjs:153-168 and node-agent/node-agent.mjs inject only Authorization Bearer RIT for erp-mcp-client and have no per-task x-eaagp-session-id/x-eaagp-task-id patch like qms-task-patch.mjs',
    'governance/src/runtime-identity/authority.ts:392-433 intentionally omits sessionId/taskId from RIT JWT claims and leaves context.session=null when options.sessionId is absent',
  ]),
  independentProductPrRequired: true,
  assertionsRelaxed: false,
});

export const ERP_FOUR_NULL_PRODUCT_GAP_RESOLVED = Object.freeze({
  classification: 'RESOLVED_BY_PR198',
  resolvedInPr: 198,
  resolvedInCommit: W4B_POST_PR198_LAB_IMAGE_COMMIT,
  resolvedRunnerContractPr: 199,
  resolvedRunnerContractCommit: W4B_F6_ATTEMPT3_RUNNER_COMMIT,
  nullFieldsInRealDshPath: Object.freeze([]),
  historicalPrePr198GapRef: 'PR #197 (bb36cd09) audited on pre-PR#198 image 43d4638d; resolved by PR #198 (611b85aa) and verified in W4-B F6 attempt3 (0e635180)',
  independentProductPrRequired: false,
  assertionsRelaxed: false,
});

/**
 * M4-14: Resolves runtime governance image metadata for 09-step6-dsh.json so future runs
 * never print stale 43d4638d metadata when running on post-PR#198 (0e635180) or newer images.
 * Production rollback anchor (830ec81c) and historical F2 baseline (43d4638d) remain immutable.
 */
export function resolveW4bGovernanceImageMetadata(input = {}) {
  const tag = isNonEmptyString(input.tag) ? input.tag.trim() : W4B_POST_PR198_LAB_IMAGE_TAG;
  const id = isNonEmptyString(input.id) ? input.id.trim() : W4B_POST_PR198_LAB_IMAGE_ID;
  const commit = isNonEmptyString(input.commit)
    ? input.commit.trim()
    : (id === PINNED_CANDIDATE_IMAGE_ID ? PINNED_CANDIDATE_COMMIT : W4B_POST_PR198_LAB_IMAGE_COMMIT);
  return {
    tag,
    id,
    commit,
    historicalF2BaselineId: PINNED_CANDIDATE_IMAGE_ID,
    productionRollbackId: PRODUCTION_ROLLBACK_IMAGE_ID,
    dbRole: 'eaagp_app',
    optionBEntrypoint: true,
  };
}

/**
 * M4-14: Dynamically resolves productGapDisclosure based on actual observed F3 evaluation.
 * Never prints stale PR #197 CONFIRMED_PRODUCT_CODE_GAP when strict 6-field ERP actor passes.
 */
export function resolveW4bProductGapDisclosure({ dualEval = null, governanceImageId = null, erpStrictSixCount = 0 } = {}) {
  if (dualEval?.productGapBlocked === true) {
    return {
      ...ERP_FOUR_NULL_PRODUCT_GAP,
      observedGovernanceImageId: governanceImageId ?? null,
    };
  }
  if (dualEval?.ok === true || (erpStrictSixCount > 0 && governanceImageId !== PINNED_CANDIDATE_IMAGE_ID)) {
    return {
      ...ERP_FOUR_NULL_PRODUCT_GAP_RESOLVED,
      observedGovernanceImageId: governanceImageId ?? W4B_POST_PR198_LAB_IMAGE_ID,
      observedStrictSixNonNullRuntimeActorCount: erpStrictSixCount,
    };
  }
  return {
    ...ERP_FOUR_NULL_PRODUCT_GAP,
    observedGovernanceImageId: governanceImageId ?? PINNED_CANDIDATE_IMAGE_ID,
  };
}

/**
 * M4-14: Validates that mandatoryDisclosure is clean, valid UTF-8 with zero BOM,
 * zero U+FFFD replacement characters, and exact match to the locked F4 disclosure string.
 */
export function validateMandatoryDisclosureEncoding(value) {
  const reasons = [];
  if (typeof value !== 'string' || value.length === 0) {
    return { ok: false, reasons: ['mandatory-disclosure-missing'] };
  }
  if (value.charCodeAt(0) === 0xfeff) reasons.push('mandatory-disclosure-bom-detected');
  if (value.includes('\uFFFD')) reasons.push('mandatory-disclosure-replacement-char-mojibake');
  if (value !== F4_LOCKED_RUNTIME.mandatoryDisclosure) reasons.push('mandatory-disclosure-text-drift');
  const utf8Hex = Buffer.from(value, 'utf8').toString('hex');
  const expectedHex = Buffer.from(F4_LOCKED_RUNTIME.mandatoryDisclosure, 'utf8').toString('hex');
  if (utf8Hex !== expectedHex) reasons.push('mandatory-disclosure-utf8-bytes-mismatch');
  return { ok: reasons.length === 0, reasons, utf8Sha256: sha256Text(value) };
}

export const WRAPPER_LOGS_EXCLUDED_FROM_INNER_SHA = Object.freeze([
  'operator-console.log',
  'operator-session.typescript',
]);

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

/**
 * Strict F3 evaluator: ALL 6 runtimeActor fields MUST be present AND non-empty strings.
 * Silent null for taskId/grantId/sessionId/delegatedBy is STRICTLY REJECTED.
 */
export function evaluateStrictSixFieldRuntimeActor(actor, expected = null) {
  const reasons = [];
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) {
    return { ok: false, reasons: ['runtimeActor-missing'], nullFields: [...RUNTIME_ACTOR_SIX_FIELDS] };
  }
  const nullFields = [];
  for (const field of RUNTIME_ACTOR_SIX_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(actor, field)) {
      reasons.push(`missing-key:${field}`);
      nullFields.push(field);
    } else if (!isNonEmptyString(actor[field])) {
      reasons.push(`null-or-empty:${field}`);
      nullFields.push(field);
    } else if (expected && expected[field] !== undefined && actor[field] !== expected[field]) {
      reasons.push(`mismatch:${field}`);
    }
  }
  return { ok: reasons.length === 0, reasons, nullFields };
}

/**
 * Verifies an ordered list of erp_audit_event rows:
 *   - non-empty
 *   - contiguous sequence starting at 1 (or prevChainHash linkage)
 *   - genesis prev_chain_hash on sequence 1, prev_chain_hash === previous row's chain_hash
 *   - hash_version === 2 (includes 6-field actor columns in chain hash)
 *   - sha256 format on chain_hash / payload_hash
 *   - links to expected decisionId
 *   - all 6 actor columns non-null and aligned with expectedRuntimeActor (if given)
 */
export function evaluateErpAuditEventChain(
  rows,
  { expectedDecisionId = null, requireExpectedDecisionId = false, expectedRuntimeActor = null } = {},
) {
  const reasons = [];
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, reasons: ['erp-audit-event-empty'], matchedDecisionRows: 0 };
  }
  const shaPattern = /^sha256:[0-9a-f]{64}$/;
  const sorted = [...rows].sort((a, b) => Number(a.sequence) - Number(b.sequence));
  let expectedPrev = ERP_AUDIT_GENESIS_HASH;
  let expectedSeq = 1;

  for (const row of sorted) {
    const seq = Number(row.sequence);
    if (!Number.isInteger(seq) || seq !== expectedSeq) {
      reasons.push(`sequence-gap:expected-${expectedSeq}-got-${row.sequence}`);
    }
    if (row.prev_chain_hash !== expectedPrev) {
      reasons.push(`prev-chain-hash-mismatch:seq-${seq}`);
    }
    if (!shaPattern.test(String(row.chain_hash ?? ''))) {
      reasons.push(`invalid-chain-hash:seq-${seq}`);
    }
    if (!shaPattern.test(String(row.payload_hash ?? ''))) {
      reasons.push(`invalid-payload-hash:seq-${seq}`);
    }
    if (Number(row.hash_version) !== 2) {
      reasons.push(`hash-version-not-2:seq-${seq}`);
    }
    expectedPrev = row.chain_hash;
    expectedSeq = seq + 1;
  }

  let targetRows = sorted;
  if (requireExpectedDecisionId && !isNonEmptyString(expectedDecisionId)) {
    targetRows = [];
    reasons.push('erp-decision-environment-pdpDecisionId-missing');
  } else if (expectedDecisionId !== null && expectedDecisionId !== undefined) {
    if (!isNonEmptyString(expectedDecisionId)) {
      targetRows = [];
      reasons.push('erp-decision-environment-pdpDecisionId-missing');
    } else {
      targetRows = sorted.filter((r) => r.decision_id === expectedDecisionId);
      if (targetRows.length === 0) {
        reasons.push(`decision-id-not-linked:${expectedDecisionId}`);
      }
    }
  }

  for (const row of targetRows) {
    if (row.outcome !== 'SUCCEEDED') {
      reasons.push(`erp-audit-outcome-not-succeeded:${row.outcome ?? 'null'}`);
    }
    const actorView = {
      runtimeIdentity: row.runtime_identity,
      tenantId: row.tenant_id,
      sessionId: row.session_id,
      taskId: row.task_id,
      grantId: row.grant_id,
      delegatedBy: row.delegated_by,
    };
    const actorCheck = evaluateStrictSixFieldRuntimeActor(actorView, expectedRuntimeActor);
    if (!actorCheck.ok) {
      reasons.push(...actorCheck.reasons.map((r) => `erp-audit-actor:${r}`));
    }
  }

  return {
    ok: reasons.length === 0,
    reasons: [...new Set(reasons)],
    matchedDecisionRows: targetRows.length,
    chainLength: sorted.length,
  };
}

/**
 * Evaluates F3=Option A dual QMS + ERP full closed-loop evidence strictly.
 * Zero relaxation:
 *   - QMS: authorization_decisions (6 non-null fields) + tool_invocations (SUCCEEDED, linked
 *     authz_decision_id) + runtime_audit_event (PERMIT, 6 non-null fields).
 *   - ERP: authorization_decisions (6 non-null fields, id=ad_erp_*, environment.pdpDecisionId=dec_*)
 *     + erp_audit_event hash_version=2 chain whose decision_id strictly equals
 *     authorization_decisions.environment.pdpDecisionId (fail-closed if absent/mismatched;
 *     per governance/src/integrations/erp-adapter.ts:266-268, erp-decisions.ts:158,
 *     erp-mcp-server.ts:267,322,356).
 *   - Historical transparency (pr197RawContractsBugObserved): PR #197 (bb36cd09) w4b-contracts.mjs:246
 *     mistakenly passed erpPermit.id (ad_erp_*) as expectedDecisionId instead of
 *     environment.pdpDecisionId (dec_*), observed during Stage A sandbox attempt1/2.
 *   - If ERP runtimeActor has null sessionId/taskId/grantId/delegatedBy, returns ok:false with
 *     explicit productGapBlocked:true.
 */
export function evaluateDualQmsErpClosedLoop(dbSamples, expectedActor = null) {
  const reasons = [];
  const decisions = Array.isArray(dbSamples?.authorizationDecisions) ? dbSamples.authorizationDecisions : [];
  const toolInvocations = Array.isArray(dbSamples?.toolInvocationsForTaskRun) ? dbSamples.toolInvocationsForTaskRun : [];
  const runtimeAudit = Array.isArray(dbSamples?.runtimeAuditOutcomes) ? dbSamples.runtimeAuditOutcomes : [];
  const erpAuditEvents = Array.isArray(dbSamples?.erpAuditEvents) ? dbSamples.erpAuditEvents : [];

  // 1) QMS path: authorization_decisions (6 non-null fields) + tool_invocations (SUCCEEDED, linked) + runtime_audit_event (PERMIT, 6 non-null fields)
  const qmsPermit = decisions.find((d) => d.action === 'qms.tool.invoke' && d.decision === 'PERMIT');
  let qmsEffectiveExpectedActor = expectedActor;
  if (!qmsPermit) {
    reasons.push('qms-permit-decision-missing');
  } else {
    const qmsActor = qmsPermit.runtimeActor ?? qmsPermit.environment?.runtimeActor;
    const qmsActorCheck = evaluateStrictSixFieldRuntimeActor(qmsActor, expectedActor);
    if (!qmsActorCheck.ok) {
      reasons.push(...qmsActorCheck.reasons.map((r) => `qms-decision:${r}`));
    } else if (!qmsEffectiveExpectedActor) {
      qmsEffectiveExpectedActor = qmsActor;
    }
    const linkedInv = toolInvocations.find(
      (inv) =>
        inv.result_status === 'SUCCEEDED' &&
        inv.authz_decision_id === qmsPermit.id &&
        (!qmsEffectiveExpectedActor?.taskId || inv.task_run_id === qmsEffectiveExpectedActor.taskId),
    );
    if (!linkedInv) {
      reasons.push('qms-tool-invocation-succeeded-unlinked');
    }
  }
  const qmsRuntimeAudit = runtimeAudit.find((a) => a.action === 'qms.tool.invoke' && a.outcome === 'PERMIT');
  if (!qmsRuntimeAudit) {
    reasons.push('qms-runtime-audit-permit-missing');
  } else {
    const qmsAuditActorView = {};
    for (const [camel, snake] of [
      ['runtimeIdentity', 'runtime_identity'],
      ['tenantId', 'tenant_id'],
      ['sessionId', 'session_id'],
      ['taskId', 'task_id'],
      ['grantId', 'grant_id'],
      ['delegatedBy', 'delegated_by'],
    ]) {
      if (Object.prototype.hasOwnProperty.call(qmsRuntimeAudit, camel)) {
        qmsAuditActorView[camel] = qmsRuntimeAudit[camel];
      } else if (Object.prototype.hasOwnProperty.call(qmsRuntimeAudit, snake)) {
        qmsAuditActorView[camel] = qmsRuntimeAudit[snake];
      }
    }
    const qmsAuditActorCheck = evaluateStrictSixFieldRuntimeActor(qmsAuditActorView, qmsEffectiveExpectedActor);
    if (!qmsAuditActorCheck.ok) {
      reasons.push(...qmsAuditActorCheck.reasons.map((r) => `qms-runtime-audit:${r}`));
    }
  }

  // 2) ERP path: authorization_decisions (6 non-null fields) + erp_audit_event hash chain strictly linked to environment.pdpDecisionId
  const erpPermit = decisions.find((d) => d.action === 'erp.tool.invoke' && d.decision === 'PERMIT');
  let productGapBlocked = false;
  let erpPdpDecisionId = null;
  if (!erpPermit) {
    reasons.push('erp-permit-decision-missing');
  } else {
    const erpActor = erpPermit.runtimeActor ?? erpPermit.environment?.runtimeActor;
    const erpActorCheck = evaluateStrictSixFieldRuntimeActor(erpActor, expectedActor);
    if (!erpActorCheck.ok) {
      reasons.push(...erpActorCheck.reasons.map((r) => `erp-decision:${r}`));
      const gapSet = new Set(ERP_FOUR_NULL_PRODUCT_GAP.nullFieldsInRealDshPath);
      if (erpActorCheck.nullFields.some((f) => gapSet.has(f))) {
        productGapBlocked = true;
      }
    }
    const projectedPdpId = isNonEmptyString(erpPermit.pdpDecisionId) ? erpPermit.pdpDecisionId.trim() : null;
    const envPdpId = isNonEmptyString(erpPermit.environment?.pdpDecisionId) ? erpPermit.environment.pdpDecisionId.trim() : null;
    if (projectedPdpId && envPdpId && projectedPdpId !== envPdpId) {
      reasons.push('erp-decision-pdpDecisionId-projection-mismatch');
    } else {
      erpPdpDecisionId = projectedPdpId ?? envPdpId;
    }
    if (!erpPdpDecisionId) {
      reasons.push('erp-decision-environment-pdpDecisionId-missing');
    } else if (erpPdpDecisionId === erpPermit.id) {
      reasons.push('erp-decision-pdpDecisionId-equals-row-id');
      erpPdpDecisionId = null;
    }
    const erpEffectiveExpectedActor = expectedActor ?? (erpActorCheck.ok ? erpActor : null);
    const erpAuditCheck = evaluateErpAuditEventChain(erpAuditEvents, {
      expectedDecisionId: erpPdpDecisionId,
      requireExpectedDecisionId: true,
      expectedRuntimeActor: erpEffectiveExpectedActor,
    });
    if (!erpAuditCheck.ok) {
      reasons.push(...erpAuditCheck.reasons);
    }
  }

  return {
    ok: reasons.length === 0,
    reasons: [...new Set(reasons)],
    productGapBlocked,
    qmsDecisionId: qmsPermit?.id ?? null,
    erpDecisionId: erpPermit?.id ?? null,
    erpPdpDecisionId,
  };
}

/**
 * Evaluates F1=Option A backend configuration and credential boundary discipline.
 * Strictly forbids erp-ssh.json, plaintext DB passwords, cross-system Postgres/MySQL password reuse,
 * and claiming mock adapters as real external backend acceptance.
 */
export function evaluateF1BackendConfig(config) {
  const reasons = [];
  if (!config || typeof config !== 'object') return { ok: false, reasons: ['config-missing'] };

  if (config.qmsDbMode !== 'mysql') reasons.push(`qms-mode-must-be-mysql:${config.qmsDbMode ?? 'unset'}`);
  if (config.erpAdapterMode !== 'real') reasons.push(`erp-mode-must-be-real:${config.erpAdapterMode ?? 'unset'}`);
  if (config.erpBackend !== 'oracle-db') reasons.push(`erp-backend-must-be-oracle-db:${config.erpBackend ?? 'unset'}`);
  if (config.erpWriteBackend !== 'ssh-program') reasons.push(`erp-write-backend-must-stay-ssh-program:${config.erpWriteBackend ?? 'unset'}`);
  if (config.erpSshJsonPresent !== false) reasons.push('erp-ssh-json-forbidden');
  if (config.erpSshEnvPresent !== false) reasons.push('erp-ssh-env-forbidden');

  // Plaintext password envs are strictly forbidden; SecretRef only
  if (isNonEmptyString(config.qmsMysqlPasswordPlaintext)) reasons.push('plaintext-qms-mysql-password-forbidden');
  if (isNonEmptyString(config.erpDbPasswordPlaintext)) reasons.push('plaintext-erp-db-password-forbidden');
  if (!/^file:\/|^env:[A-Z0-9_]+$/.test(String(config.qmsMysqlSecretRef ?? ''))) {
    reasons.push('qms-mysql-secret-ref-invalid');
  }
  if (!/^file:\/|^env:[A-Z0-9_]+$/.test(String(config.erpDbPasswordSecretRef ?? ''))) {
    reasons.push('erp-db-password-secret-ref-invalid');
  }

  // Distinct credential boundary between W3 RO-1 Postgres eaagp_ro and QMS MySQL eaagp_ro
  if (config.reusesW3PostgresRo1PasswordForQmsMysql !== false) {
    reasons.push('cross-system-eaagp-ro-password-reuse-forbidden');
  }

  // Real external backend claim guard
  if (config.claimsRealExternalAcceptance === true && (config.qmsDbMode !== 'mysql' || config.erpAdapterMode !== 'real')) {
    reasons.push('mock-masquerading-as-real-external-backend');
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * Evaluates F2=Option A image pinning (43d4638d) & production rollback anchor preservation (830ec81c).
 */
export function evaluateF2ImagePin(record) {
  const reasons = [];
  if (!record || typeof record !== 'object') return { ok: false, reasons: ['image-record-missing'] };
  if (record.labGovernanceTag !== PINNED_CANDIDATE_IMAGE_TAG) reasons.push('lab-governance-tag-mismatch');
  if (record.labGovernanceId !== PINNED_CANDIDATE_IMAGE_ID) reasons.push('lab-governance-id-mismatch');
  if (record.productionRollbackTag !== PRODUCTION_ROLLBACK_IMAGE_TAG) reasons.push('prod-rollback-tag-mismatch');
  if (record.productionRollbackId !== PRODUCTION_ROLLBACK_IMAGE_ID) reasons.push('prod-rollback-id-mismatch');
  if (record.replacesProductionImage830ec81c !== false) reasons.push('must-not-replace-830ec81c');
  if (record.imageBuiltOrPulledOrPushed !== false) reasons.push('build-pull-push-forbidden');
  return { ok: reasons.length === 0, reasons };
}

/**
 * Evaluates F4=Option B runtime provenance, 3 Linux native optional addons, mandatory disclosure,
 * and strict NODE_EXTRA_CA_CERTS TLS discipline.
 */
export function evaluateF4RuntimeProvenance(record) {
  const reasons = [];
  if (!record || typeof record !== 'object') return { ok: false, reasons: ['f4-record-missing'] };
  if (record.nodeVersion !== F4_LOCKED_RUNTIME.nodeVersion) reasons.push(`node-version-mismatch:${record.nodeVersion ?? 'null'}`);
  if (record.dshVersion !== F4_LOCKED_RUNTIME.dshVersion) reasons.push(`dsh-version-mismatch:${record.dshVersion ?? 'null'}`);
  if (record.dshTarballSha256 !== F4_LOCKED_RUNTIME.dshTarballSha256) reasons.push('dsh-tarball-sha-mismatch');
  if (record.landlockInLsm !== false) reasons.push('landlock-state-undisclosed-or-unexpected');
  if (record.bwrapFunctional !== false) reasons.push('bwrap-state-undisclosed-or-unexpected');
  if (record.dshBuiltInFallback !== true) reasons.push('dsh-fallback-not-recorded');
  if (record.nodeExtraCaCertsVerified !== true) reasons.push('node-extra-ca-certs-not-verified');
  if (record.nodeTlsRejectUnauthorizedUnset !== true) reasons.push('node-tls-reject-unauthorized-must-be-unset');

  const disclosure = String(record.disclosure ?? '');
  if (!disclosure.includes('仅 Frozen 组合观测通过') || !disclosure.includes('不代表生产支持非标准 Node/无 Landlock/bwrap')) {
    reasons.push('missing-f4-mandatory-non-production-disclosure');
  }

  const addons = Array.isArray(record.nativeAddons) ? record.nativeAddons : [];
  for (const required of F4_LOCKED_RUNTIME.nativeAddons) {
    const hit = addons.find((a) => a && a.name === required.name && a.version === required.version);
    if (!hit) reasons.push(`missing-native-addon:${required.name}@${required.version}`);
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * Evaluates old RUN/PREP triple-anchor integrity (metadata tree + NUL-safe content + legacy compat).
 */
export function evaluateOldRunPrepTripleAnchors(observed) {
  const reasons = [];
  if (!observed || typeof observed !== 'object') return { ok: false, reasons: ['triple-anchors-missing'] };

  if (observed.oldRunMetadataTree !== OLD_RUN_PREP_TRIPLE_ANCHORS.metadataTree.oldRun) {
    reasons.push('old-run-metadata-tree-mismatch');
  }
  if (observed.oldPrepMetadataTree !== OLD_RUN_PREP_TRIPLE_ANCHORS.metadataTree.oldPrep) {
    reasons.push('old-prep-metadata-tree-mismatch');
  }
  if (observed.oldRunNulSafeContent !== OLD_RUN_PREP_TRIPLE_ANCHORS.nulSafeContent.oldRun) {
    reasons.push('old-run-nul-safe-content-mismatch');
  }
  if (observed.oldPrepNulSafeContent !== OLD_RUN_PREP_TRIPLE_ANCHORS.nulSafeContent.oldPrep) {
    reasons.push('old-prep-nul-safe-content-mismatch');
  }
  if (observed.oldRunLegacyCompat !== OLD_RUN_PREP_TRIPLE_ANCHORS.legacyCompatContent.oldRun) {
    reasons.push('old-run-legacy-compat-mismatch');
  }
  if (observed.oldPrepLegacyCompat !== OLD_RUN_PREP_TRIPLE_ANCHORS.legacyCompatContent.oldPrep) {
    reasons.push('old-prep-legacy-compat-mismatch');
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * Evaluates AC-1 operational hardening: triple-scan-0, operator-witness PENDING preservation,
 * and wrapper logs excluded from inner SHA256SUMS.
 */
export function evaluateAc1OperationalHardening(record) {
  const reasons = [];
  if (!record || typeof record !== 'object') return { ok: false, reasons: ['hardening-record-missing'] };

  if (record.hostScanFindings !== 0) reasons.push('host-scan-not-zero');
  if (!Number.isInteger(record.hostActualSecretPatternsLoaded) || record.hostActualSecretPatternsLoaded <= 0) {
    reasons.push('host-actual-secret-patterns-must-be-positive');
  }
  if (record.localScanFindings !== 0) reasons.push('local-scan-not-zero');
  if (record.acIndependentScanFindings !== 0) reasons.push('ac-independent-scan-not-zero');
  if (record.stage1OperatorWitnessStatus !== 'PENDING' || record.stage1OperatorWitnessOverwritten !== false) {
    reasons.push('stage1-operator-witness-must-stay-pending-and-untouched');
  }
  const innerList = Array.isArray(record.innerSha256FileList) ? record.innerSha256FileList : [];
  for (const wrapperLog of WRAPPER_LOGS_EXCLUDED_FROM_INNER_SHA) {
    if (innerList.includes(wrapperLog)) {
      reasons.push(`wrapper-log-leaked-into-inner-sha:${wrapperLog}`);
    }
  }
  if (record.pinnedPrestartEnvUsed !== true) reasons.push('pinned-prestart-env-required');

  return { ok: reasons.length === 0, reasons };
}

/**
 * Verifies exact 3 Owner-accepted NOT RUN and forbidden over-claim flags.
 */
export function evaluateRedLinesAndNotRun(summary) {
  const reasons = [];
  if (!summary || typeof summary !== 'object') return { ok: false, reasons: ['summary-missing'] };

  const notRun = summary.exactThreeOwnerNotRun;
  if (!notRun || typeof notRun !== 'object') {
    reasons.push('exact-three-not-run-missing');
  } else {
    for (const k of ['n6NodeCachedOldAllowReplay', 'n6OldEpochDecision409', 'dshFullTaskFormalWindow']) {
      const val = String(notRun[k] ?? '');
      if (!val.includes('NOT RUN')) reasons.push(`not-run-missing:${k}`);
    }
  }

  if (summary.m4Pass !== false) reasons.push('m4-pass-claim-forbidden');
  if (summary.admissionGranted !== false) reasons.push('admission-claim-forbidden');
  if (summary.fullVerificationClaimed !== false) reasons.push('full-verification-claim-forbidden');
  if (summary.realLlmAccepted !== false) reasons.push('real-llm-claim-forbidden');
  if (summary.dshLabMockAbsent !== true) reasons.push('dsh-lab-mock-forbidden');
  if (summary.nodeTlsRejectUnauthorizedUnset !== true) reasons.push('node-tls-reject-unauthorized-zero-forbidden');
  if (summary.marketFlagsClosed !== true) reasons.push('market-flags-must-stay-closed');
  if (summary.authzPepModeUnset !== true) reasons.push('authz-pep-mode-must-stay-unset');

  return { ok: reasons.length === 0, reasons };
}

export function sha256Text(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const FORBIDDEN_SECRET_ARGV_PATTERNS = Object.freeze([
  { id: 'argv-scan-secret', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?W4B_SCAN_SECRET_/ },
  { id: 'argv-database-url-interp', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?DATABASE_URL=postgres(?:ql)?:\/\/[^\n"']*\$/ },
  { id: 'argv-pg-admin-url', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?W4B_PG_ADMIN_URL=/ },
  { id: 'argv-jwt-secret', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?W4B_JWT(?:_SECRET)?=/ },
  { id: 'argv-app-pass', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?W4B_APP_PASS=/ },
  { id: 'argv-node-tok', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?W4B_NODE_TOK=/ },
  { id: 'argv-session-key', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?W4B_S[ML]_(?:PRIV|PUB)=/ },
  { id: 'argv-erp-conn', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?W4B_ERP_CONN=/ },
  { id: 'argv-generic-secret-interp', re: /(?:^|\s)(?:-e|--env)(?:\s+|=)["']?[A-Z0-9_]*(?:SECRET|PASS|PASSWORD|TOKEN|TOK|PRIV|KEY|URL|CONN)[A-Z0-9_]*=[^\n"']*\$/ },
]);

/**
 * Static guard ensuring shell runner scripts never interpolate secrets, keys,
 * tokens, password-bearing DB URLs, or ERP connect strings into docker/CLI argv.
 */
export function evaluateNoSecretArgvInText(scriptText, label = 'w4b-run.sh') {
  const reasons = [];
  if (typeof scriptText !== 'string' || scriptText.length === 0) {
    return { ok: false, reasons: [`empty-script:${label}`] };
  }
  const lines = scriptText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    for (const rule of FORBIDDEN_SECRET_ARGV_PATTERNS) {
      if (rule.re.test(lines[i])) {
        reasons.push(`${label}:L${i + 1}:${rule.id}`);
      }
    }
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Validates that W4-B runner & wrapper scripts enforce zero-argv secret handling,
 * 0700/0600 ephemeral --env-file teardown cleanup, and isolated PG log_statement=none.
 */
export function evaluateNoSecretArgvInScripts(taskDir) {
  const reasons = [];
  const runPath = resolve(taskDir, 'w4b-run.sh');
  const wrapperPath = resolve(taskDir, 'w4b-prestart-wrapper.sh');
  const composePath = resolve(taskDir, 'templates/docker-compose.w4b.yml');

  if (!existsSync(runPath)) {
    reasons.push('missing:w4b-run.sh');
  } else {
    const runText = readFileSync(runPath, 'utf8');
    const argvCheck = evaluateNoSecretArgvInText(runText, 'w4b-run.sh');
    reasons.push(...argvCheck.reasons);
    for (const req of [
      '--env-file "$scan_env_file"',
      '--env-file "$RENDER_ENV_FILE"',
      '--env-file "$MIGRATE_ENV_FILE"',
      '--env-file "$HARNESS_ENV_FILE"',
      'chmod 0600 "$scan_env_file"',
      'chmod 0600 "$RENDER_ENV_FILE"',
      'chmod 0600 "$MIGRATE_ENV_FILE"',
      'chmod 0600 "$HARNESS_ENV_FILE"',
      'unset GEN_PG_PASS GEN_APP_PASS GEN_JWT_SECRET GEN_NODE_TOKEN QMS_RO_PASS_MEM ERP_RO_PASS_MEM',
      '"secretsPassedViaArgv": false',
    ]) {
      if (!runText.includes(req)) {
        reasons.push(`w4b-run.sh:missing-hardening:${req}`);
      }
    }
  }

  if (!existsSync(wrapperPath)) {
    reasons.push('missing:w4b-prestart-wrapper.sh');
  } else {
    const wrapperText = readFileSync(wrapperPath, 'utf8');
    const wrapperArgvCheck = evaluateNoSecretArgvInText(wrapperText, 'w4b-prestart-wrapper.sh');
    reasons.push(...wrapperArgvCheck.reasons);
    if (/--erp-connect-string\s+/.test(wrapperText)) {
      reasons.push('w4b-prestart-wrapper.sh:erp-connect-string-passed-in-argv');
    }
  }

  if (!existsSync(composePath)) {
    reasons.push('missing:templates/docker-compose.w4b.yml');
  } else {
    const composeText = readFileSync(composePath, 'utf8');
    if (!composeText.includes('log_statement=none')) {
      reasons.push('docker-compose.w4b.yml:missing-pg-log-statement-none');
    }
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * Pure offline verification of this repository's W4-B scaffold & ops documentation.
 */
export function validateW4bRepositoryScaffold(repoRoot) {
  const reasons = [];
  const taskDir = resolve(repoRoot, '.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE');
  const lockPath = resolve(taskDir, 'w4b-provenance-lock.json');
  const docPath = resolve(repoRoot, 'docs/ops/item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md');

  const scriptSecretGuard = evaluateNoSecretArgvInScripts(taskDir);
  reasons.push(...scriptSecretGuard.reasons);

  if (!existsSync(lockPath)) {
    reasons.push('missing:w4b-provenance-lock.json');
  } else {
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    if (lock.authorization?.testPrApprovalRef !== W4B_APPROVAL_REF) reasons.push('lock-approval-ref-mismatch');
    if (lock.ac1ObservationCloseout?.w4bFeasibilityReportReference?.exactByteSize !== W4B_ASSESSMENT_REPORT_BYTES) {
      reasons.push('lock-assessment-bytes-mismatch');
    }
    if (lock.ac1ObservationCloseout?.w4bFeasibilityReportReference?.sha256 !== W4B_ASSESSMENT_REPORT_SHA256) {
      reasons.push('lock-assessment-sha-mismatch');
    }
    if (lock.ownerDecisions?.F2?.pinnedGovernanceImage?.id !== PINNED_CANDIDATE_IMAGE_ID) {
      reasons.push('lock-f2-image-id-mismatch');
    }
    if (lock.ownerDecisions?.F4?.dshPackage?.tarballSha256 !== F4_LOCKED_RUNTIME.dshTarballSha256) {
      reasons.push('lock-f4-dsh-sha-mismatch');
    }
  }

  if (!existsSync(docPath)) {
    reasons.push('missing:ops-doc');
  } else {
    const doc = readFileSync(docPath, 'utf8');
    const requiredTokens = [
      W4B_APPROVAL_REF,
      '80,408',
      '161705eb6ed12d51c1cbde602abfa45ae17d19d1a532ab15dedce5541611cf61',
      '43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5',
      '830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917',
      'ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6',
      'node-addon-require-builtin-linux-x64-gnu@0.1.10',
      '@img/sharp-linux-x64@0.35.5',
      '@img/sharp-libvips-linux-x64@1.3.4',
      '仅 Frozen 组合观测通过、不代表生产支持非标准 Node/无 Landlock/bwrap',
      '7ae3d4f9223a8885e021bbfed6dbd4c351efac604fb96f63e0dc47984982a550',
      '96f8d9f87ae009ffce8ae2f63425c1e23957655010463c505db9c775b5afc341',
      'b1627b382842ace39b633e1a6b7a139cb8fdc180f244baccf762b0c4ac4a2bfa',
      'b9f52fc12ad306de3e530d147467e715c4a4a35c6537aeee2cfd4547559f8186',
      'f3f8a747b5d1bf66e7b67bc5b84613ea476bb1edd4acdbf031f19a2577d52d78',
      '2a0fa73b893920dc015dc308dd3f8ae90c1ae82edbe72c6b61a5ef95c8c08d5d',
      '9e5141ba4f51c3ab5e5cba752eaa14e0a4614263c107c69592d1e72b4ad4e95f',
      '7a2a5cfb3b7560ac37f35898d92db74304faedefe4aa18c6df5a693e51c087b5',
      '6b3e527eeffd31928a11ffcd52ba8372a654688e4fa0eed982b9b4d01c915991',
      '0659a2a2132efbbf03a6a2d825a12fd759627fbba6ec95437e46c2380f0be951',
      'N6-node-cached-old-allow-replay',
      'N6-old-epoch-decision-409',
      'DSH-full-task',
      'erp_audit_event',
      'erp-mcp-http.ts',
    ];
    for (const token of requiredTokens) {
      if (!doc.includes(token)) reasons.push(`doc-missing:${token}`);
    }
  }

  return {
    ok: reasons.length === 0,
    execution: 'NOT_RUN',
    approvalRef: W4B_APPROVAL_REF,
    reasons,
  };
}
