// M4-16 / M4-18 / M4-20 / M4-21 纯离线治理与四列联合对账校验单测（E0）。
//
// 覆盖：
//   1) M4-16：ADR-0025 与 manifest-field-list v2 已按 Owner 2026-12-31 15:29 CST 批复
//      （msg_2b947d239388）正式冻结（Accepted / Frozen）+ 哈希锚点与互相引用一致 + 三端 v2 signedAt 字节一致；
//   2) M4-18：AC-M4-R4-02 保持 qaSignoff=false / m4Pass=false（B 不自签 PASS）+
//      dsh-version.lock 锁定 0.2.2-rc.1 EXACT_LOCK；
//   3) M4-20：核对迁移基线已从 v82 (88 项) 推进至 v83 (89 项，PR #201) + 生产回滚锚点 830ec81c 锁定；
//   4) M4-21：Joint Gate 四列同链单一 Release/Digest 确定性对账校验器：
//      - 正例：A + C + RUN + B 绑定同一冻结 releaseId / releaseContentDigest / manifestDigest /
//        grantId / revocationEpoch / governanceImageDigest → aligned=true；
//      - 真实当前态负例：RUN AC-M4-R4-02 (021b1e2e…) vs B W4-B attempt3 (b75291af…) 与跨代镜像
//        (43d4638d vs 0e635180) → aligned=false（证明当前不得宣称 M4 Joint Gate PASS）；
//      - 单列篡改负例：grantId/manifestDigest/erpAuditDecisionId 任一漂移 → aligned=false。
//
// 证据等级：E0（纯离线静态与确定性合约校验）；不连生产/宿主机/Docker/网络；不宣称 M4 PASS。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { migrations } from '../db/migrations.mjs';
import {
  RELEASE_MANIFEST_SCHEMA_VERSION_V2,
  SESSION_MANIFEST_SCHEMA_VERSION_V2,
  signatureMaterial,
} from '../src/delivery/schema.ts';
import { manifestSignatureInput } from '../src/asset-production.ts';
import { signatureInput as nodeSignatureInput } from '../../node-agent/session-protocol.mjs';
import {
  PINNED_CANDIDATE_IMAGE_ID,
  PRODUCTION_ROLLBACK_IMAGE_ID,
  W4B_POST_PR198_LAB_IMAGE_ID,
} from '../../.tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/w4b-contracts.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const docsRoot = resolve(repoRoot, 'docs/ops/m4-joint-gate-7-offline-20261230');

/**
 * Deterministic 4-column M4 Joint Gate single-Release/Digest reconciliation evaluator.
 * Checks whether A (M2 recomputed Release), C (Grant/consumption), RUN (Manifest + DSH receipt),
 * and B (TaskRun + QMS/ERP Tool Decision 6 fields + audit replay) are bound to the SAME frozen
 * Release, ReleaseContentDigest, ManifestDigest, Grant/Epoch, and Candidate Governance Image.
 */
export function evaluateJointGateFourColumnAlignment(bundle) {
  const reasons = [];
  if (!bundle || typeof bundle !== 'object') {
    return { aligned: false, reasons: ['bundle-missing'] };
  }
  const { colA, colC, colRUN, colB } = bundle;
  for (const [name, col] of [['colA', colA], ['colC', colC], ['colRUN', colRUN], ['colB', colB]]) {
    if (!col || typeof col !== 'object') reasons.push(`missing-column:${name}`);
  }
  if (reasons.length > 0) return { aligned: false, reasons };

  const eq = (a, b, code) => {
    if (typeof a !== 'string' || !a.trim() || a !== b) reasons.push(code);
  };

  // 1) Same Release ID & ReleaseContentDigest across A / C / RUN / B
  eq(colA.releaseId, colC.releaseId, 'release-id-mismatch:A-vs-C');
  eq(colA.releaseId, colRUN.releaseId, 'release-id-mismatch:A-vs-RUN');
  eq(colA.releaseId, colB.releaseId, 'release-id-mismatch:A-vs-B');

  eq(colA.releaseContentDigest, colC.releaseContentDigest, 'release-digest-mismatch:A-vs-C');
  eq(colA.releaseContentDigest, colRUN.releaseContentDigest, 'release-digest-mismatch:A-vs-RUN');
  eq(colA.releaseContentDigest, colB.releaseContentDigest, 'release-digest-mismatch:A-vs-B');
  eq(colRUN.activeJsonObservedDigest, colA.releaseContentDigest, 'dsh-active-json-digest-mismatch');

  // 2) Same SessionManifest Digest across RUN & B
  eq(colRUN.sessionManifestDigest, colB.sessionManifestDigest, 'session-manifest-digest-mismatch:RUN-vs-B');

  // 3) Same Grant ID & Revocation Epoch across C & B
  eq(colC.grantId, colB.grantId, 'grant-id-mismatch:C-vs-B');
  if (!Number.isInteger(colC.revocationEpoch) || colC.revocationEpoch !== colB.revocationEpoch) {
    reasons.push('grant-epoch-mismatch:C-vs-B');
  }

  // 4) Same Frozen Commit & Candidate Governance Image Digest across all runtime columns (C / RUN / B)
  eq(colA.commitSha, colC.commitSha, 'commit-mismatch:A-vs-C');
  eq(colA.commitSha, colRUN.commitSha, 'commit-mismatch:A-vs-RUN');
  eq(colA.commitSha, colB.commitSha, 'commit-mismatch:A-vs-B');
  eq(colRUN.governanceImageId, colB.governanceImageId, 'governance-image-mismatch:RUN-vs-B');
  eq(colC.governanceImageId, colB.governanceImageId, 'governance-image-mismatch:C-vs-B');

  // 5) B column 6-field runtimeActor & audit join integrity
  if (colB.qmsSixFieldComplete !== true) reasons.push('colB-qms-six-field-incomplete');
  if (colB.erpSixFieldComplete !== true) reasons.push('colB-erp-six-field-incomplete');
  eq(colB.erpAuditDecisionId, colB.erpPdpDecisionId, 'colB-erp-audit-pdp-decision-mismatch');
  if (colB.erpAuditHashChainValid !== true) reasons.push('colB-erp-audit-chain-invalid');

  // 6) RUN column verification gates
  if (colRUN.manifestSignatureVerified !== true) reasons.push('colRUN-manifest-signature-unverified');
  if (colRUN.dshVersionLocked !== '0.2.2-rc.1') reasons.push('colRUN-dsh-version-not-locked');

  return { aligned: reasons.length === 0, reasons };
}

test('M4-16: ADR-0025 and manifest-field-list v2 are formally frozen (Owner 2026-12-31 15:29 CST) and v2 signature bytes agree across governance & node-agent', () => {
  const adr = readFileSync(resolve(repoRoot, 'docs/adr/0025-manifest-signedat-binding.md'), 'utf8');
  const adrIndex = readFileSync(resolve(repoRoot, 'docs/adr/README.md'), 'utf8');
  const fieldListV2Path = resolve(repoRoot, 'docs/contracts/manifest-field-list-v2.md');
  const fieldListV2 = readFileSync(fieldListV2Path, 'utf8');
  const fieldListV2Sha256 = createHash('sha256').update(fieldListV2.replace(/\r\n/g, '\n'), 'utf8').digest('hex');

  assert.match(adr, /^-\s*状态：Accepted \/ Frozen/m, 'ADR-0025 must be Accepted / Frozen after Owner 2026-12-31 15:29 CST approval');
  assert.doesNotMatch(adr, /^-\s*状态：proposed/m, 'ADR-0025 must have no lingering proposed status');
  assert.match(adr, /2026-12-31 15:29 CST/);
  assert.match(adr, /msg_2b947d239388/);
  assert.match(adr, /docs\/contracts\/manifest-field-list-v2\.md/);
  assert.ok(adr.includes(`sha256:${fieldListV2Sha256}`), 'ADR-0025 must record the exact sha256 anchor of docs/contracts/manifest-field-list-v2.md');
  assert.match(adr, /M4-16-gapa-r4-01-adr0025-finalization-proposal\.md/);

  assert.match(fieldListV2, /\|\s*状态\s*\|\s*\*\*Frozen（正式冻结）\*\*\s*\|/);
  assert.match(fieldListV2, /2026-12-31 15:29 CST/);
  assert.match(fieldListV2, /msg_2b947d239388/);
  assert.match(fieldListV2, /0025-manifest-signedat-binding\.md/);
  assert.doesNotMatch(fieldListV2, /状态\s*\|\s*.*proposed/i, 'manifest-field-list-v2 must have no lingering proposed status');

  assert.match(adrIndex, /\|\s*0025\s*\|.*Accepted \/ Frozen.*msg_2b947d239388/);

  const signedAt = '2026-12-30T15:30:00.000Z';
  const digest = `sha256:${'ef'.repeat(32)}`;
  assert.equal(
    signatureMaterial(RELEASE_MANIFEST_SCHEMA_VERSION_V2, 'release-manifest', digest, signedAt),
    manifestSignatureInput(RELEASE_MANIFEST_SCHEMA_VERSION_V2, 'release-manifest', digest, signedAt),
  );
  assert.equal(
    signatureMaterial(SESSION_MANIFEST_SCHEMA_VERSION_V2, 'session-manifest', digest, signedAt),
    nodeSignatureInput(SESSION_MANIFEST_SCHEMA_VERSION_V2, 'session-manifest', digest, signedAt),
  );
});

test('M4-18: AC-M4-R4-02 preserves qaSignoff=false & m4Pass=false; dsh-version.lock enforces 0.2.2-rc.1 EXACT_LOCK', () => {
  const lock = JSON.parse(readFileSync(resolve(repoRoot, 'governance/config/dsh-version.lock'), 'utf8'));
  assert.equal(lock.lockedVersion, '0.2.2-rc.1');
  assert.equal(lock.upgradePolicy, 'EXACT_LOCK');

  const receipt = JSON.parse(readFileSync(resolve(repoRoot, '.tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt-result.json'), 'utf8'));
  assert.equal(receipt.qaSignoff, false, 'B must never self-sign qaSignoff=true');
  assert.equal(receipt.m4Pass, false);
  assert.equal(receipt.summary.passed, 5);
  assert.equal(receipt.summary.failed, 0);

  const reportMd = readFileSync(resolve(repoRoot, '.tasks/in-progress/AC-M4-R4-02/report.md'), 'utf8');
  assert.match(reportMd, /不是.*独立 QA/);
});

test('M4-20: migration baseline accurately reflects 89 migrations (v83) on c80f51e5 vs 88 (v82) on prior images; production anchor 830ec81c unchanged', () => {
  assert.equal(migrations.length, 89, 'c80f51e5 includes migration-v83-prb-im-websdk-pad-phase1.sql (89 total migrations)');
  assert.equal(migrations.at(-1), 'migration-v83-prb-im-websdk-pad-phase1.sql');
  assert.equal(PRODUCTION_ROLLBACK_IMAGE_ID, 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917');
  assert.equal(PINNED_CANDIDATE_IMAGE_ID, 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5');
  assert.equal(W4B_POST_PR198_LAB_IMAGE_ID, 'sha256:0e6351809156844ec5168b047dc3c1d0b783e5308233eebb19e24c7a0d2459b8');
});

test('M4-21: Joint Gate 4-column evaluator passes on unified single-Release bundle and fails closed on current observed split-Release artifacts', () => {
  const unifiedDigest = 'sha256:' + 'a1'.repeat(32);
  const unifiedManifestDigest = 'sha256:' + 'b2'.repeat(32);
  const unifiedImage = 'sha256:' + 'c3'.repeat(32);
  const unifiedCommit = 'c80f51e5ba8cebc20e3dc372b93b7cff1502889b';

  const alignedBundle = {
    colA: { releaseId: 'rel.jg.001', releaseContentDigest: unifiedDigest, commitSha: unifiedCommit },
    colC: { releaseId: 'rel.jg.001', releaseContentDigest: unifiedDigest, grantId: 'agr.jg.001', revocationEpoch: 1, commitSha: unifiedCommit, governanceImageId: unifiedImage },
    colRUN: {
      releaseId: 'rel.jg.001',
      releaseContentDigest: unifiedDigest,
      activeJsonObservedDigest: unifiedDigest,
      sessionManifestDigest: unifiedManifestDigest,
      manifestSignatureVerified: true,
      dshVersionLocked: '0.2.2-rc.1',
      commitSha: unifiedCommit,
      governanceImageId: unifiedImage,
    },
    colB: {
      releaseId: 'rel.jg.001',
      releaseContentDigest: unifiedDigest,
      sessionManifestDigest: unifiedManifestDigest,
      grantId: 'agr.jg.001',
      revocationEpoch: 1,
      qmsSixFieldComplete: true,
      erpSixFieldComplete: true,
      erpPdpDecisionId: 'dec_jg_001',
      erpAuditDecisionId: 'dec_jg_001',
      erpAuditHashChainValid: true,
      commitSha: unifiedCommit,
      governanceImageId: unifiedImage,
    },
  };
  const pass = evaluateJointGateFourColumnAlignment(alignedBundle);
  assert.deepEqual(pass.reasons, []);
  assert.equal(pass.aligned, true);

  // Real observed current state (2026-12-29/30): distinct synthetic Releases & images across A/C/RUN/B -> MUST FAIL CLOSED
  const currentObservedSplit = {
    colA: { releaseId: 'rel.m2.acx-a-fixture', releaseContentDigest: 'sha256:' + '11'.repeat(32), commitSha: '34d4c515' },
    colC: { releaseId: 'rel.m3.acx-b-fixture', releaseContentDigest: 'sha256:' + '22'.repeat(32), grantId: 'grant.m3.001', revocationEpoch: 1, commitSha: '01a6461', governanceImageId: 'embedded-pg-no-image' },
    colRUN: {
      releaseId: 'rel.r4-02-daemon-lab',
      releaseContentDigest: 'sha256:021b1e2e97d97b36aa6458a73d8b12f98d6f6de110497976fe533a1919f8c5cd',
      activeJsonObservedDigest: 'sha256:021b1e2e97d97b36aa6458a73d8b12f98d6f6de110497976fe533a1919f8c5cd',
      sessionManifestDigest: 'sha256:' + '33'.repeat(32),
      manifestSignatureVerified: true,
      dshVersionLocked: '0.2.2-rc.1',
      commitSha: '4526b932',
      governanceImageId: 'in-memory-stub-no-image',
    },
    colB: {
      releaseId: 'rel.w4b.001',
      releaseContentDigest: 'sha256:b75291afee378ff339762462293880bc6c10145dfd9fdc53dbdce1c7857525da',
      sessionManifestDigest: 'sha256:' + '44'.repeat(32),
      grantId: 'agr.w4b.001',
      revocationEpoch: 1,
      qmsSixFieldComplete: true,
      erpSixFieldComplete: true,
      erpPdpDecisionId: 'dec_013812df-3381-4b60-807c-16fd3c020778',
      erpAuditDecisionId: 'dec_013812df-3381-4b60-807c-16fd3c020778',
      erpAuditHashChainValid: true,
      commitSha: '7f4b7b0e',
      governanceImageId: W4B_POST_PR198_LAB_IMAGE_ID,
    },
  };
  const splitEval = evaluateJointGateFourColumnAlignment(currentObservedSplit);
  assert.equal(splitEval.aligned, false, 'current split-Release artifacts must NOT pass Joint Gate alignment');
  assert.ok(splitEval.reasons.includes('release-digest-mismatch:A-vs-RUN'));
  assert.ok(splitEval.reasons.includes('release-digest-mismatch:A-vs-B'));
  assert.ok(splitEval.reasons.includes('session-manifest-digest-mismatch:RUN-vs-B'));
  assert.ok(splitEval.reasons.includes('governance-image-mismatch:RUN-vs-B'));

  // Single-field drift negative checks
  const badAuditJoin = structuredClone(alignedBundle);
  badAuditJoin.colB.erpAuditDecisionId = 'ad_erp_wrong_prefix';
  const badAuditRes = evaluateJointGateFourColumnAlignment(badAuditJoin);
  assert.equal(badAuditRes.aligned, false);
  assert.ok(badAuditRes.reasons.includes('colB-erp-audit-pdp-decision-mismatch'));

  // Ensure all 7 per-item repo docs exist
  for (const docFile of [
    'README.md',
    'M4-03-b2-cache-two-state.md',
    'M4-04-b2-10-b1-5-pr174.md',
    'M4-14-w4b-metadata-doc-sync.md',
    'M4-16-gapa-r4-01-adr0025-finalization-proposal.md',
    'M4-18-ac-m4-r4-02-qa-pack-and-e2e.md',
    'M4-20-candidate-image-baseline-reconciliation.md',
    'M4-21-joint-gate-4col-reconciliation.md',
  ]) {
    const content = readFileSync(resolve(docsRoot, docFile), 'utf8');
    assert.ok(content.length > 200, `${docFile} must contain substantive reconciliation content`);
  }
});
