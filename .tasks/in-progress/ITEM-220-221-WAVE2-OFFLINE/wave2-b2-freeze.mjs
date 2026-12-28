// Offline freeze manifest for the B-2 image. It records placeholders and does not build.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWNER_ACCEPTED_NOT_RUN_CASES, OWNER_NOT_RUN_DECISION, PRODUCTION_IMAGE_ID } from './wave2-offline-contracts.mjs';

export const B2_CANDIDATE_BASE = '38abbeef17d6b88427234990a0e54659a308c911';
export const B2_SCHEMA = 'wave2-b2-freeze-manifest-20261227';
export const B2_E00_ID = 'E-00-WAVE2-ITEM220-D1';
export const EXPECTED_DUMP_SHA256 = 'ab3c16b95d68c322867166f47ddcedfc2f8f3ea6f4813bbd76c34c634ebaed10';

export const OWNER_DECISION_CASES = OWNER_ACCEPTED_NOT_RUN_CASES;

export const B2_FREEZE_ANCHORS = Object.freeze([
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-materials.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-run-tree.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-freeze.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-host-plan.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/node-agent.config.env.example',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/compose.lab182.yml',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/Caddyfile.lab182',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/env.lab182.example',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs',
  '.tasks/in-progress/ITEM-182-EXTERNAL-LAB/run-item182-external-lab.mjs',
  'docs/ops/item227-wave2-e00-draft-20261227.md',
  'docs/ops/item228-wave2-b2-deliverables-20261227.md',
  'docs/ops/item220-221-wave2-isolated-lab-window-plan-20261227.md',
  'governance/test/item228-wave2-b2-offline.test.mjs',
  'node-agent/node-agent.mjs',
  'node-agent/rit.mjs',
  'node-agent/transport.mjs',
  'node-agent/session-client.mjs',
  'node-agent/package.json',
]);

const EXTRA_CONTROLLED = Object.freeze([
  'docs/ops/item227-wave2-e00-draft-20261227.md',
  'docs/ops/item228-wave2-b2-deliverables-20261227.md',
  'docs/ops/item220-221-wave2-isolated-lab-window-plan-20261227.md',
  'governance/test/item228-wave2-b2-offline.test.mjs',
  'governance/test/item227-wave2-executable.test.mjs',
  'governance/test/item227-wave2-repair.test.mjs',
  'governance/test/item227-wave2-b1-offline.test.mjs',
  'governance/test/item220-d1-wave2-offline.test.mjs',
]);

export function lfBlob(text) {
  const lf = String(text ?? '').replace(/\r\n/g, '\n');
  return {
    sha256: createHash('sha256').update(lf).digest('hex'),
    bytes: Buffer.byteLength(lf),
  };
}

function listFiles(rootDir, relativeDir) {
  const absolute = resolve(rootDir, relativeDir);
  return readdirSync(absolute)
    .filter((name) => statSync(resolve(absolute, name)).isFile())
    .map((name) => `${relativeDir}/${name}`);
}

export function listB2ControlledFiles(rootDir) {
  const files = [
    ...listFiles(rootDir, '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE'),
    ...listFiles(rootDir, '.tasks/in-progress/ITEM-182-EXTERNAL-LAB'),
    ...listFiles(rootDir, 'node-agent').filter((relative) => !relative.endsWith('/test')),
    ...EXTRA_CONTROLLED,
  ];
  return [...new Set(files)].sort();
}

export const B2_CONTROLLED_FILES = B2_FREEZE_ANCHORS;

function pendingRemoteFreeze() {
  return {
    status: 'PENDING',
    prepTree: { status: 'PENDING', files: null, hashes: null, closure: null },
    runTree: { status: 'PENDING', files: null, hashes: null, closure: null },
    closure: { status: 'PENDING', digest: null },
    prewindow04: { status: 'PENDING', path: '04-prewindow', sha256: null, bytes: null },
    safety: {
      status: 'PENDING',
      touchesNodeWin1: false,
      replacesProduction: false,
      historicalEvidenceOverwrite: false,
      forbiddenEvidence: ['evidence-20261226', 'evidence-20261227', 'evidence-20261228'],
    },
    sha256sums: { status: 'PENDING', path: 'SHA256SUMS.txt', sha256: null, bytes: null },
    filelist: { status: 'PENDING', path: 'FILELIST.txt', sha256: null, bytes: null },
    redactionScan: { status: 'PENDING', path: 'redaction-scan.txt', findings: null },
    operatorWitness: { status: 'PENDING', signed: false },
    imageBuild: 'NOT_RUN',
    imageId: null,
    replacesProductionImage830ec81c: false,
  };
}

export function resolveFrozenHead(value) {
  if (value == null || value === '') return null;
  const head = String(value).trim();
  if (!/^[0-9a-f]{40}$/.test(head) || /^0+$/.test(head)) {
    throw Object.assign(new Error('frozen-head'), { code: 'frozen-head-invalid' });
  }
  if (head === B2_CANDIDATE_BASE) {
    throw Object.assign(new Error('frozen-head'), { code: 'frozen-head-placeholder' });
  }
  return head;
}

export function buildB2FreezeManifest(rootDir, files = null, options = {}) {
  if (options.build || options.push || options.up || options.ssh || options.docker) {
    throw Object.assign(new Error('refused'), { code: 'refused' });
  }
  const frozenHead = resolveFrozenHead(options.frozenHead);
  const selected = files ?? listB2ControlledFiles(rootDir);
  const listed = [];
  for (const relative of selected) {
    let text;
    try {
      text = readFileSync(resolve(rootDir, relative));
    } catch {
      throw Object.assign(new Error('missing-controlled-file'), { code: 'missing-controlled-file', path: relative });
    }
    const blob = lfBlob(text.toString('utf8'));
    if (!/^[0-9a-f]{64}$/.test(blob.sha256) || /^0+$/.test(blob.sha256)) {
      throw Object.assign(new Error('placeholder-hash'), { code: 'placeholder-hash', path: relative });
    }
    listed.push({ path: relative, sha256: blob.sha256, bytes: blob.bytes });
  }
  return {
    schema: B2_SCHEMA,
    scope: 'isolated-lab-only',
    e00Id: B2_E00_ID,
    candidateBase: B2_CANDIDATE_BASE,
    frozenHead,
    mergeCommit: null,
    imageBuild: 'NOT_RUN',
    imageRef: null,
    imageDigest: null,
    imageId: null,
    archiveSha256: null,
    configDigest: null,
    replacesProductionImage830ec81c: false,
    productionImageId: PRODUCTION_IMAGE_ID,
    pushed: false,
    deployed: false,
    productionWrite: false,
    remoteLab: false,
    touchesNodeWin1: false,
    ownerAcceptedNotRun: false,
    rit: {
      tokenIncluded: false,
      records: ['kid', 'publicKey', 'metadata'],
      initialTtlSeconds: 300,
      maxTtlSeconds: 3600,
      refreshBeforeWindow: true,
    },
    ownerDecisionCases: [...OWNER_DECISION_CASES],
    ownerDecision: {
      ...OWNER_NOT_RUN_DECISION,
      cases: OWNER_ACCEPTED_NOT_RUN_CASES.map((caseId) => ({
        caseId,
        verdict: 'NOT RUN',
        ownerAccepted: true,
        ownerAcceptedNotRun: true,
        passForbidden: true,
        b2FreezePrerequisite: false,
      })),
    },
    expectedDumpSha256: EXPECTED_DUMP_SHA256,
    dumpPresent: false,
    buildInput: {
      context: 'governance/',
      dockerfile: 'governance/Dockerfile',
      baseImage: 'node:22-slim',
      pull: false,
      npmCi: 'host-registry-or-stop',
      fallback: 'stop without retagging production',
    },
    remoteFreeze: pendingRemoteFreeze(),
    files: listed,
  };
}

function hashPlaceholder(value) {
  return value === '0'.repeat(64) || value === 'PENDING' || value === 'sha256:forged';
}

function ownerDecisionProblems(record) {
  const reasons = [];
  const decisionCases = record?.ownerDecision?.cases ?? [];
  if (record?.ownerDecision?.item !== OWNER_NOT_RUN_DECISION.item) reasons.push('owner-decision-item');
  if (record?.ownerDecision?.event !== OWNER_NOT_RUN_DECISION.event) reasons.push('owner-decision-event');
  if (record?.ownerDecision?.decidedAt !== OWNER_NOT_RUN_DECISION.decidedAt) reasons.push('owner-decision-time');
  if (record?.ownerDecision?.option !== OWNER_NOT_RUN_DECISION.option) reasons.push('owner-decision-option');
  if (decisionCases.length !== OWNER_ACCEPTED_NOT_RUN_CASES.length) reasons.push('owner-decision-count');
  for (const id of OWNER_ACCEPTED_NOT_RUN_CASES) {
    const row = decisionCases.find((item) => item.caseId === id);
    if (!row || row.verdict !== 'NOT RUN' || row.ownerAccepted !== true || row.ownerAcceptedNotRun !== true || row.passForbidden !== true) {
      reasons.push(`owner-decision:${id}`);
    }
  }
  for (const row of decisionCases) {
    if (!OWNER_ACCEPTED_NOT_RUN_CASES.includes(row?.caseId)) reasons.push('owner-decision-extra');
    if (row?.verdict === 'PASS') reasons.push('owner-decision-pass');
  }
  return reasons;
}

export function evaluateB2FreezeManifest(record) {
  const reasons = [];
  if (record?.schema !== B2_SCHEMA) reasons.push('schema');
  if (record?.scope !== 'isolated-lab-only') reasons.push('scope');
  if (record?.e00Id !== B2_E00_ID) reasons.push('e00');
  if (record?.candidateBase !== B2_CANDIDATE_BASE) reasons.push('candidate-base');
  if (record?.frozenHead != null) reasons.push('frozen-head-filled');
  if (record?.mergeCommit != null) reasons.push('merge-filled');
  if (record?.imageBuild !== 'NOT_RUN') reasons.push('image-build');
  for (const key of ['imageRef', 'imageDigest', 'imageId', 'archiveSha256', 'configDigest']) {
    if (record?.[key] != null) reasons.push(`${key}-filled`);
    if (hashPlaceholder(record?.[key])) reasons.push(`${key}-placeholder`);
  }
  if (record?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (record?.productionImageId !== PRODUCTION_IMAGE_ID) reasons.push('production-image');
  if (record?.pushed !== false || record?.deployed !== false || record?.productionWrite !== false) reasons.push('production-action');
  if (record?.remoteLab !== false || record?.touchesNodeWin1 !== false) reasons.push('remote');
  if (record?.ownerAcceptedNotRun !== false) reasons.push('owner-accepted-claimed');
  if (record?.rit?.tokenIncluded !== false || record?.rit?.maxTtlSeconds !== 3600 || record?.rit?.refreshBeforeWindow !== true) reasons.push('rit-freeze');
  const ritRecords = record?.rit?.records ?? [];
  if (!ritRecords.includes('kid') || !ritRecords.includes('publicKey') || !ritRecords.includes('metadata')) reasons.push('rit-records');
  reasons.push(...ownerDecisionProblems(record));
  if (record?.dumpPresent !== false) reasons.push('dump-claimed');
  const cases = record?.ownerDecisionCases ?? [];
  for (const id of OWNER_DECISION_CASES) {
    if (!cases.includes(id)) reasons.push(`owner-case:${id}`);
  }
  if (record?.buildInput?.context !== 'governance/') reasons.push('context');
  if (record?.buildInput?.baseImage !== 'node:22-slim') reasons.push('base-image');
  if (record?.buildInput?.pull !== false) reasons.push('pull');
  const files = Array.isArray(record?.files) ? record.files : [];
  if (files.length <= 11) reasons.push('files-incomplete');
  for (const anchor of B2_FREEZE_ANCHORS) {
    if (!files.some((item) => item.path === anchor)) reasons.push(`anchor:${anchor}`);
  }
  for (const item of files) {
    if (!/^[0-9a-f]{64}$/.test(String(item?.sha256 ?? '')) || /^0+$/.test(String(item?.sha256 ?? ''))) reasons.push(`hash:${item?.path ?? 'unknown'}`);
    if (!Number.isInteger(item?.bytes) || item.bytes < 0) reasons.push(`bytes:${item?.path ?? 'unknown'}`);
  }
  reasons.push(...remoteFreezeReasons(record?.remoteFreeze));
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN' };
}

function remoteFreezeReasons(remote) {
  const reasons = [];
  if (remote?.status !== 'PENDING') reasons.push('remote-status');
  if (remote?.imageBuild !== 'NOT_RUN') reasons.push('remote-image-build');
  if (remote?.imageId != null) reasons.push('remote-image-id');
  if (remote?.replacesProductionImage830ec81c !== false) reasons.push('remote-replaces');
  if (remote?.prepTree?.status !== 'PENDING' || remote?.prepTree?.hashes != null || remote?.prepTree?.closure != null) reasons.push('prep-tree');
  if (remote?.runTree?.status !== 'PENDING' || remote?.runTree?.hashes != null || remote?.runTree?.closure != null) reasons.push('run-tree');
  if (remote?.closure?.status !== 'PENDING' || remote?.closure?.digest != null) reasons.push('closure');
  if (remote?.prewindow04?.status !== 'PENDING' || remote?.prewindow04?.sha256 != null) reasons.push('prewindow');
  if (remote?.safety?.touchesNodeWin1 !== false || remote?.safety?.replacesProduction !== false) reasons.push('safety');
  if (remote?.safety?.historicalEvidenceOverwrite !== false) reasons.push('historical-evidence');
  if (remote?.sha256sums?.status !== 'PENDING' || remote?.sha256sums?.sha256 != null) reasons.push('sha256sums');
  if (remote?.filelist?.status !== 'PENDING' || remote?.filelist?.sha256 != null) reasons.push('filelist');
  if (remote?.redactionScan?.status !== 'PENDING' || remote?.redactionScan?.findings != null) reasons.push('redaction');
  if (remote?.operatorWitness?.status !== 'PENDING' || remote?.operatorWitness?.signed !== false) reasons.push('witness');
  return reasons;
}

export function evaluateB2SealedFreeze(record, expectedHead) {
  const head = resolveFrozenHead(expectedHead);
  const reasons = [];
  if (record?.frozenHead !== head) reasons.push('frozen-head');
  if (record?.candidateBase !== B2_CANDIDATE_BASE) reasons.push('candidate-base');
  if (record?.imageBuild !== 'NOT_RUN') reasons.push('image-build');
  for (const key of ['imageRef', 'imageDigest', 'imageId', 'archiveSha256', 'configDigest']) {
    if (record?.[key] != null || hashPlaceholder(record?.[key])) reasons.push(`${key}-filled`);
  }
  if (record?.replacesProductionImage830ec81c !== false || record?.touchesNodeWin1 !== false) reasons.push('dangerous');
  if (record?.remoteFreeze?.operatorWitness?.signed !== false) reasons.push('witness');
  if (record?.remoteFreeze?.safety?.historicalEvidenceOverwrite !== false) reasons.push('historical-evidence');
  if (!Array.isArray(record?.files) || record.files.length <= 11) reasons.push('files-incomplete');
  reasons.push(...ownerDecisionProblems(record));
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN' };
}

function main() {
  const refused = process.argv.slice(2).find((token) => ['--build', '--push', '--up', '--ssh', '--docker'].includes(token));
  if (refused) {
    console.error(`WAVE2_B2_FREEZE_REFUSED ${refused}`);
    process.exit(2);
  }
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const manifest = buildB2FreezeManifest(root);
  const judged = evaluateB2FreezeManifest(manifest);
  if (!judged.ok) {
    console.error('WAVE2_B2_FREEZE_FAIL');
    for (const reason of judged.reasons) console.error(reason);
    process.exit(1);
  }
  console.log(JSON.stringify(manifest, null, 2));
  console.log('WAVE2_B2_FREEZE_NOT_RUN');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
