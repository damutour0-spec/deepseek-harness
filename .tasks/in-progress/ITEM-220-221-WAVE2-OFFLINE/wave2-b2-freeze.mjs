// Offline freeze manifest for the B-2 image. It records placeholders and does not build.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCTION_IMAGE_ID } from './wave2-offline-contracts.mjs';

export const B2_CANDIDATE_BASE = '38abbeef17d6b88427234990a0e54659a308c911';
export const B2_SCHEMA = 'wave2-b2-freeze-manifest-20261227';
export const B2_E00_ID = 'E-00-WAVE2-ITEM220-D1';

export const OWNER_DECISION_CASES = Object.freeze([
  'N6-node-cached-old-allow-replay',
  'N8-502-b-run-helper',
  'DSH-full-task',
]);

export const B2_CONTROLLED_FILES = Object.freeze([
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/d1-injection.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/item220-matrix-hook.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-n9-timestamp.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-lab-https.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-materials.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-run-tree.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-freeze.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-host-plan.mjs',
  '.tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-preflight.mjs',
  'docs/ops/item227-wave2-e00-draft-20261227.md',
  'docs/ops/item228-wave2-b2-deliverables-20261227.md',
]);

export function lfBlob(text) {
  const lf = String(text ?? '').replace(/\r\n/g, '\n');
  return {
    sha256: createHash('sha256').update(lf).digest('hex'),
    bytes: Buffer.byteLength(lf),
  };
}

export function buildB2FreezeManifest(rootDir, files = B2_CONTROLLED_FILES) {
  const listed = [];
  for (const relative of files) {
    const text = readFileSync(resolve(rootDir, relative));
    const blob = lfBlob(text.toString('utf8'));
    listed.push({ path: relative, sha256: blob.sha256, bytes: blob.bytes });
  }
  return {
    schema: B2_SCHEMA,
    scope: 'isolated-lab-only',
    e00Id: B2_E00_ID,
    candidateBase: B2_CANDIDATE_BASE,
    frozenHead: null,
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
    ownerDecisionCases: [...OWNER_DECISION_CASES],
    buildInput: {
      context: 'governance/',
      dockerfile: 'governance/Dockerfile',
      baseImage: 'node:22-slim',
      pull: false,
      npmCi: 'host-registry-or-stop',
      fallback: 'stop without retagging production',
    },
    files: listed,
  };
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
  }
  if (record?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (record?.productionImageId !== PRODUCTION_IMAGE_ID) reasons.push('production-image');
  if (record?.pushed !== false || record?.deployed !== false || record?.productionWrite !== false) reasons.push('production-action');
  if (record?.remoteLab !== false || record?.touchesNodeWin1 !== false) reasons.push('remote');
  if (record?.ownerAcceptedNotRun !== false) reasons.push('owner-accepted-claimed');
  const cases = record?.ownerDecisionCases ?? [];
  for (const id of OWNER_DECISION_CASES) {
    if (!cases.includes(id)) reasons.push(`owner-case:${id}`);
  }
  if (record?.buildInput?.context !== 'governance/') reasons.push('context');
  if (record?.buildInput?.baseImage !== 'node:22-slim') reasons.push('base-image');
  if (record?.buildInput?.pull !== false) reasons.push('pull');
  if (!Array.isArray(record?.files) || record.files.length === 0) reasons.push('files');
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
