// Offline record for the wave-2 E-00 draft. It checks a document. It does not build an image.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { extractJsonBySchema, OWNER_ACCEPTED_NOT_RUN_CASES, OWNER_NOT_RUN_DECISION, PRODUCTION_IMAGE_ID } from './wave2-offline-contracts.mjs';

export const PR_BASE_COMMIT = 'ad240d5fbbf9b6ca0e3d93848b4b5629879ab1c1';
export const HISTORICAL_B1_SOURCE_COMMIT = 'b96c18b36b073eb22d7cdac7721e7cb776e0384b';
export const HISTORICAL_B1_SOURCE_TREE = '713dab8afba86ae12e962b113471d6e2ef3a2588';
export const FROZEN_SOURCE_COMMIT = 'PENDING_THIS_PR_MERGE';
export const FROZEN_SOURCE_TREE = 'PENDING_THIS_PR_MERGE';
export const HISTORICAL_OFFLINE_BASE = '4c46b0ff410e92254201a975cd42f9afff9176ca';
export const BOUND_IMAGE_ID = 'sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5';
export const CONTEXT_ARCHIVE_PREFIX = '7ab03c75';
export const E00_ID = 'E-00-WAVE2-ITEM220-D1';
export const E00_STATUS = 'PENDING_AC_FREEZE_REVIEW_AND_B3_PREWINDOW_GO';
export const E00_SCHEMA = 'wave2-e00-draft-20261227';
export const E00_DOC = 'docs/ops/item227-wave2-e00-draft-20261227.md';

export const INCLUDED_MERGES = Object.freeze([
  { pr: 170, merge: '14c1f79ad994a59a1a4d39d83b58e52e1a7bf8e4' },
  { pr: 172, merge: 'bbc2ba68b8e9fd212c5c89da069f130fbc01778e' },
  { pr: 174, merge: '25375c6d5d345d696af9c78729819bcbf8476ea8' },
  { pr: 180, merge: 'f7587116dda29ced70f62ddf4bc078a1bc8bfcee' },
  { pr: 185, merge: '6d6382b1d3ad15c9ebf293c61d48372d4385633c' },
  { pr: 186, merge: '1aff758564a9f97e6ca53b291181d87ed3c3b85e' },
  { pr: 187, merge: 'b96c18b36b073eb22d7cdac7721e7cb776e0384b' },
]);

export const E00_REQUIRED_PHRASES = Object.freeze([
  'item 225',
  'e3293',
  '19:34',
  '方案 1',
  'item 227',
  FROZEN_SOURCE_COMMIT,
  FROZEN_SOURCE_TREE,
  PR_BASE_COMMIT,
  HISTORICAL_B1_SOURCE_COMMIT,
  BOUND_IMAGE_ID,
  CONTEXT_ARCHIVE_PREFIX,
  HISTORICAL_OFFLINE_BASE,
  E00_ID,
  E00_STATUS,
  'NOT RUN',
  PRODUCTION_IMAGE_ID,
  '不替换',
  '不伪造',
  'B-2',
  'B-3',
  '10.0.6.185',
  'node.win.1',
  'RBK-ITEM117-NODE-20261227-121738',
  '72h',
  'N7',
  'NO_MATCHING_POLICY',
  'GRANT_NOT_FOUND',
  'erp-ssh.json',
  'ERP_SSH_',
  'SESSION_RESOURCE_ID',
  'REQUIRE_RELEASE_SIGNATURE',
  'audience',
  'ToolGrant',
  'RAGFlow',
  'ContextForge',
  'evidence-',
  '不弱化',
  '零生产写入',
  'item 229',
  '22:22',
  'e3362',
  'item 234',
  'e3456',
  '2026-12-28',
  '07:48',
  '选项 A',
  'N6-node-cached-old-allow-replay',
  'DSH-full-task',
  'N6-old-epoch-decision-409',
  '__wave2_n8_fault',
  'wave2_n8502_block_termination',
  'market_lease',
  'wave2-b3-d1-n502c',
  'fleet-v1.ts:1419-1440',
  'task-run-revocation.ts:360-395',
  'qms-mcp-server.ts:479-492',
  'grant.ts:1329-1331',
  '不再作为 B-2 冻结前置',
  'auth/rit.token',
  '3600',
  'LAB_ERP_DB_CONNECT_STRING',
  '波次3',
  '192.168.1.246:1521/topprod',
  '没有 connectString',
  '不改写只读副本',
]);

export const FORBIDDEN_STALE_PHRASES = Object.freeze([
  '本文件不授权 B-2',
  'B-2 在冻结前仍需交付',
  '仍待 Owner item 234',
  '也不把 N6-old-epoch 放进白名单',
  '当前仍保持 Owner-accepted NOT RUN 的只剩',
  '`N6-node-cached-old-allow-replay`、`N8-502-b-run-helper`、`DSH-full-task` 是本轮 Owner 接受的 NOT RUN',
  '`N6-node-cached-old-allow-replay`、`N8-502-b-run-helper`、`DSH-full-task` 不再作为 B-2 冻结前置',
  'N6 旧 epoch 先捕获真实 PERMIT',
  'N8-503 的 ACL、N6 旧 epoch',
  '构建本身仍是 B-2，imageBuild 保持 NOT RUN',
  '镜像构建保持 NOT RUN',
]);

export function boundE00Record() {
  return unboundE00Record();
}

function unboundE00Record() {
  return {
    schema: E00_SCHEMA,
    e00Id: E00_ID,
    status: E00_STATUS,
    windowStarted: false,
    sourceCommit: FROZEN_SOURCE_COMMIT,
    sourceTree: FROZEN_SOURCE_TREE,
    prBase: PR_BASE_COMMIT,
    historicalB1SourceCommit: HISTORICAL_B1_SOURCE_COMMIT,
    historicalB1SourceTree: HISTORICAL_B1_SOURCE_TREE,
    historicalOfflineBase: HISTORICAL_OFFLINE_BASE,
    includedMerges: INCLUDED_MERGES.map((row) => ({ ...row })),
    imageBuild: 'BOUND',
    imageId: BOUND_IMAGE_ID,
    imageRef: 'PENDING_B_REFILL_AFTER_MERGE',
    contextArchivePrefix: CONTEXT_ARCHIVE_PREFIX,
    contextArchiveSha256: 'PENDING_B_REFILL_AFTER_MERGE',
    configDigest: 'PENDING_B_REFILL_AFTER_MERGE',
    replacesProductionImage830ec81c: false,
    productionImageId: PRODUCTION_IMAGE_ID,
    pushed: false,
    deployed: false,
    productionWrite: false,
    remoteLab: false,
    remoteBuild: false,
    dockerInvoked: false,
    touchesNodeWin1: false,
    executionAuthorized: false,
    ownerNotRunDecision: {
      item: OWNER_NOT_RUN_DECISION.item,
      event: OWNER_NOT_RUN_DECISION.event,
      decidedAt: OWNER_NOT_RUN_DECISION.decidedAt,
      option: OWNER_NOT_RUN_DECISION.option,
      n8502DecisionItem: OWNER_NOT_RUN_DECISION.n8502Decision.item,
      n8502DecisionEvent: OWNER_NOT_RUN_DECISION.n8502Decision.event,
      n8502RealGovernanceRequired: true,
      n8503ReversibleTableRenameApproved: true,
      acceptedNotRunCases: [...OWNER_ACCEPTED_NOT_RUN_CASES],
      d1Complete: false,
    },
    buildInputCheck: {
      sourceCommitMatchesFrozenHead: false,
      frozenHeadPendingMerge: true,
      treeRecorded: true,
      imageDigestForged: false,
      boundImageId: BOUND_IMAGE_ID,
      context: 'governance/',
    },
  };
}

export function resolveBoundE00(input = {}) {
  const base = unboundE00Record();
  const supplied = input?.boundE00 && typeof input.boundE00 === 'object' ? input.boundE00 : null;
  if (!supplied) return base;
  return {
    ...base,
    sourceCommit: Object.hasOwn(supplied, 'sourceCommit') ? supplied.sourceCommit : base.sourceCommit,
    sourceTree: Object.hasOwn(supplied, 'sourceTree') ? supplied.sourceTree : base.sourceTree,
    imageRef: Object.hasOwn(supplied, 'imageRef') ? supplied.imageRef : base.imageRef,
    imageId: Object.hasOwn(supplied, 'imageId') ? supplied.imageId : base.imageId,
    contextArchiveSha256: Object.hasOwn(supplied, 'contextArchiveSha256') ? supplied.contextArchiveSha256 : base.contextArchiveSha256,
    configDigest: Object.hasOwn(supplied, 'configDigest') ? supplied.configDigest : base.configDigest,
    imageBuild: Object.hasOwn(supplied, 'imageBuild') ? supplied.imageBuild : base.imageBuild,
    ownerNotRunDecision: Object.hasOwn(supplied, 'ownerNotRunDecision') ? supplied.ownerNotRunDecision : base.ownerNotRunDecision,
    status: E00_STATUS,
    e00Id: E00_ID,
    windowStarted: false,
    executionAuthorized: false,
    replacesProductionImage830ec81c: false,
    productionImageId: PRODUCTION_IMAGE_ID,
    historicalB1SourceCommit: HISTORICAL_B1_SOURCE_COMMIT,
    historicalB1SourceTree: HISTORICAL_B1_SOURCE_TREE,
  };
}

function ownerNotRunDecisionReasons(record) {
  const reasons = [];
  const decision = record?.ownerNotRunDecision;
  if (!decision || typeof decision !== 'object') return ['owner-not-run-decision'];
  if (decision.item !== OWNER_NOT_RUN_DECISION.item) reasons.push('owner-decision-item');
  if (decision.event !== OWNER_NOT_RUN_DECISION.event) reasons.push('owner-decision-event');
  if (decision.decidedAt !== OWNER_NOT_RUN_DECISION.decidedAt) reasons.push('owner-decision-time');
  if (decision.option !== OWNER_NOT_RUN_DECISION.option) reasons.push('owner-decision-option');
  if (decision.n8502DecisionItem !== 229 || decision.n8502DecisionEvent !== 'e3362' || decision.n8502RealGovernanceRequired !== true) {
    reasons.push('owner-n8502');
  }
  if (decision.n8503ReversibleTableRenameApproved !== true) reasons.push('owner-n8503');
  if (decision.d1Complete !== false) reasons.push('d1-complete-claimed');
  const cases = Array.isArray(decision.acceptedNotRunCases) ? decision.acceptedNotRunCases : [];
  if (cases.length !== OWNER_ACCEPTED_NOT_RUN_CASES.length || OWNER_ACCEPTED_NOT_RUN_CASES.some((id, idx) => cases[idx] !== id)) {
    reasons.push('owner-accepted-cases');
  }
  return reasons;
}

export function evaluateBoundWindowE00(record) {
  const reasons = [];
  const commit = String(record?.sourceCommit ?? '');
  if (!/^[0-9a-f]{40}$/.test(commit)) reasons.push('frozen-head');
  if (commit === HISTORICAL_B1_SOURCE_COMMIT || commit === HISTORICAL_OFFLINE_BASE || commit === PR_BASE_COMMIT) reasons.push('stale-frozen-head');
  if (record?.e00Id !== E00_ID) reasons.push('e00-id');
  if (record?.status !== E00_STATUS) reasons.push('status');
  if (record?.windowStarted !== false) reasons.push('window-started');
  if (record?.imageBuild !== 'BOUND' || record?.imageBuild === 'NOT_RUN') reasons.push('image-build');
  if (record?.imageId == null || record?.imageId !== BOUND_IMAGE_ID) reasons.push('image-id');
  const digest = BOUND_IMAGE_ID.slice('sha256:'.length);
  if (!String(record?.imageRef ?? '').includes(digest) || /PENDING|NOT_RUN|NOTRUN|null/.test(String(record?.imageRef ?? ''))) reasons.push('image-ref');
  if (!/^sha256:[0-9a-f]{64}$/.test(String(record?.contextArchiveSha256 ?? ''))) reasons.push('archive');
  if (!/^sha256:[0-9a-f]{64}$/.test(String(record?.configDigest ?? ''))) reasons.push('config');
  if (record?.productionImageId !== PRODUCTION_IMAGE_ID) reasons.push('production-image');
  if (record?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (record?.executionAuthorized !== false) reasons.push('execution-authorized');
  reasons.push(...ownerNotRunDecisionReasons(record));
  return { ok: reasons.length === 0, reasons };
}

export function evaluateE00DraftRecord(record) {
  const reasons = [];
  if (!record || record.schema !== E00_SCHEMA) reasons.push('schema');
  if (record?.e00Id !== E00_ID) reasons.push('e00-id');
  if (record?.status !== E00_STATUS) reasons.push('status');
  if (record?.windowStarted !== false) reasons.push('window-started');
  if (record?.sourceCommit !== FROZEN_SOURCE_COMMIT) reasons.push('source-commit');
  if (record?.sourceTree !== FROZEN_SOURCE_TREE) reasons.push('source-tree');
  if (record?.sourceCommit === HISTORICAL_OFFLINE_BASE || record?.sourceCommit === HISTORICAL_B1_SOURCE_COMMIT) {
    reasons.push('stale-frozen-head');
  }
  if (record?.prBase !== PR_BASE_COMMIT) reasons.push('pr-base');
  if (record?.historicalB1SourceCommit !== HISTORICAL_B1_SOURCE_COMMIT) reasons.push('historical-b1');
  if (record?.historicalOfflineBase !== HISTORICAL_OFFLINE_BASE) reasons.push('historical-base-note');
  if (record?.imageBuild !== 'BOUND') reasons.push('image-build');
  if (record?.imageId !== BOUND_IMAGE_ID) reasons.push('image-id-forged');
  if (record?.contextArchivePrefix !== CONTEXT_ARCHIVE_PREFIX) reasons.push('context-archive');
  if (record?.imageRef !== 'PENDING_B_REFILL_AFTER_MERGE') reasons.push('image-ref');
  if (record?.configDigest !== 'PENDING_B_REFILL_AFTER_MERGE') reasons.push('config-digest-forged');
  if (record?.contextArchiveSha256 !== 'PENDING_B_REFILL_AFTER_MERGE') reasons.push('archive-sha-forged');
  if (record?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (record?.productionImageId !== PRODUCTION_IMAGE_ID) reasons.push('production-image');
  if (record?.pushed !== false) reasons.push('pushed');
  if (record?.deployed !== false) reasons.push('deployed');
  if (record?.productionWrite !== false) reasons.push('production-write');
  if (record?.remoteLab !== false) reasons.push('remote-lab');
  if (record?.remoteBuild !== false) reasons.push('remote-build');
  if (record?.dockerInvoked !== false) reasons.push('docker');
  if (record?.touchesNodeWin1 !== false) reasons.push('node-win-1');
  if (record?.executionAuthorized !== false) reasons.push('execution-authorized');
  reasons.push(...ownerNotRunDecisionReasons(record));
  const merges = Array.isArray(record?.includedMerges) ? record.includedMerges : [];
  for (const expected of INCLUDED_MERGES) {
    const found = merges.some((row) => row?.pr === expected.pr && row?.merge === expected.merge);
    if (!found) reasons.push(`merge:${expected.pr}`);
  }
  const build = record?.buildInputCheck ?? {};
  if (build.frozenHeadPendingMerge !== true || build.sourceCommitMatchesFrozenHead !== false) reasons.push('build-input-commit');
  if (build.boundImageId !== BOUND_IMAGE_ID) reasons.push('build-input-image');
  if (build.treeRecorded !== true) reasons.push('build-input-tree');
  if (build.imageDigestForged !== false) reasons.push('build-input-digest');
  if (build.context !== 'governance/') reasons.push('build-input-context');
  const ok = reasons.length === 0;
  return { ok, verdict: ok ? 'NOT_RUN' : 'FAIL', reasons };
}

export function validateItem228OwnerAlignment(rootDir) {
  const text = readFileSync(resolve(rootDir, 'docs/ops/item228-wave2-b2-deliverables-20261227.md'), 'utf8');
  const reasons = [];
  for (const phrase of [
    '2026-12-27T22:22:00+08:00',
    '2026-12-28T07:48:00+08:00',
    'item 234',
    'e3456',
    '选项 A',
    'e3362',
    'N6-node-cached-old-allow-replay',
    'DSH-full-task',
    'N6-old-epoch-decision-409',
    '__wave2_n8_fault',
    'wave2_n8502_block_termination',
    'market_lease',
    'wave2-b3-d1-n502c',
    'fleet-v1.ts:1419-1440',
    'task-run-revocation.ts:360-395',
    'qms-mcp-server.ts:479-492',
    'grant.ts:1329-1331',
    '不再作为 B-2 冻结前置',
    'item 221',
    'auth/rit.token',
    '3600',
    'LAB_ERP_DB_CONNECT_STRING',
    'LCCS',
    '.invalid',
    'erp-ssh.json',
    '波次3',
    'prewindow',
    '192.168.1.246:1521/topprod',
    '没有 connectString',
    '不改写只读副本',
  ]) {
    if (!text.includes(phrase)) reasons.push(`item228:${phrase}`);
  }
  if (!text.includes('未授权')) reasons.push('item228:wave3');
  if (text.includes('B-2 若要接通还缺什么')) reasons.push('item228:b2-prerequisite-column');
  for (const stale of FORBIDDEN_STALE_PHRASES) {
    if (text.includes(stale)) reasons.push(`item228-stale:${stale}`);
  }
  return { ok: reasons.length === 0, reasons };
}

export function validateDocsOwnerAlignment(rootDir) {
  const readme = readFileSync(resolve(rootDir, 'docs/ops/README.md'), 'utf8');
  const plan = readFileSync(resolve(rootDir, 'docs/ops/item220-221-wave2-isolated-lab-window-plan-20261227.md'), 'utf8');
  const reasons = [];
  for (const phrase of ['item 234', 'e3456', '07:48', '选项 A', 'e3362', 'N6-old-epoch-decision-409', 'wave2_n8502_block_termination', '__wave2_n8_fault']) {
    if (!readme.includes(phrase)) reasons.push(`readme:${phrase}`);
    if (!plan.includes(phrase)) reasons.push(`plan:${phrase}`);
  }
  for (const stale of FORBIDDEN_STALE_PHRASES) {
    if (readme.includes(stale)) reasons.push(`readme-stale:${stale}`);
    if (plan.includes(stale)) reasons.push(`plan-stale:${stale}`);
  }
  return { ok: reasons.length === 0, reasons };
}

export function validateE00Document(rootDir) {
  const text = readFileSync(resolve(rootDir, E00_DOC), 'utf8');
  const record = extractJsonBySchema(text, E00_SCHEMA);
  const result = evaluateE00DraftRecord(record);
  const reasons = [...result.reasons];
  for (const phrase of E00_REQUIRED_PHRASES) {
    if (!text.includes(phrase)) reasons.push(`phrase:${phrase}`);
  }
  if (/imageBuild"\s*:\s*"PASS"/.test(text)) reasons.push('forged-image-pass');
  if (/已替换\s*`?830ec81c/.test(text)) reasons.push('claims-image-replaced');
  for (const stale of FORBIDDEN_STALE_PHRASES) {
    if (text.includes(stale)) reasons.push(`stale:${stale}`);
  }
  const item228 = validateItem228OwnerAlignment(rootDir);
  reasons.push(...item228.reasons);
  const docs = validateDocsOwnerAlignment(rootDir);
  reasons.push(...docs.reasons);
  return {
    ok: reasons.length === 0,
    reasons,
    record: result,
    execution: 'NOT_RUN',
  };
}
