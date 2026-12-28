// Wave-2 isolated LAB runner. Offline plan only until a later Owner authorization.
// Default mode prints NOT RUN. It does not start Docker, ssh, or a container, and it
// does not write an evidence archive. Archive creation and teardown belong to a
// future authorized window, in a new evidence-YYYYMMDD-wave2-item220-d1-window directory.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOUND_IMAGE_ID, FROZEN_SOURCE_COMMIT, E00_STATUS, validateE00Document } from './wave2-e00-draft.mjs';
import {
  EVIDENCE_MANIFEST,
  PRODUCTION_IMAGE_ID,
  WAVE2_GATES,
  evaluateWave2WindowArchive,
  validateWave2ScriptSurface,
} from './wave2-lab-contracts.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));

// Offline gate order. A later authorized window runs these in this order and
// writes only a new evidence-YYYYMMDD-wave2-item220-d1-window directory.
// G1-baseline-pre, Step1-run-base, Step2-pg16-restore, Step3a-d6-localhost,
// G2-baseline-mid, Step4a-preregister, Step4b-node-agent, G2-preflight,
// Step5-matrix, Step6-dsh, teardown, G3-baseline-post.
// Bound source commit PENDING_THIS_PR_MERGE. Pr base is ad240d5fbbf9b6ca0e3d93848b4b5629879ab1c1.
// E-00 stays PENDING_AC_FREEZE_REVIEW_AND_B3_PREWINDOW_GO.
// Bound image sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5.
// b96c18b36b073eb22d7cdac7721e7cb776e0384b is a historical B-1 commit, not this frozen head.
// The bound image must not replace sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917.
// Deny hosts include 10.0.6.185 and node.win.1. Do not touch RBK-ITEM117-NODE-20261227-121738.

export const EXECUTION_AUTHORIZED = false;
export const DENY_HOSTS = Object.freeze(['10.0.6.185']);
export const DENY_NODES = Object.freeze(['node.win.1']);
export const RETAINED_OBJECT = 'RBK-ITEM117-NODE-20261227-121738';
const REFUSED_FLAGS = Object.freeze(['--build', '--push', '--up', '--ssh', '--docker', '--execute']);

export function planOfflineRun() {
  return {
    schema: 'wave2-lab-runner-plan-20261227',
    runStatus: 'NOT RUN',
    e00: E00_STATUS,
    windowStarted: false,
    executionAuthorized: EXECUTION_AUTHORIZED,
    sourceCommit: FROZEN_SOURCE_COMMIT,
    imageBuild: 'BOUND',
    imageId: BOUND_IMAGE_ID,
    replacesProductionImage830ec81c: false,
    productionImageId: PRODUCTION_IMAGE_ID,
    gates: WAVE2_GATES.map((id) => ({ id, execution: 'NOT_RUN' })),
    evidenceManifest: EVIDENCE_MANIFEST,
    archiveDirPattern: 'evidence-YYYYMMDD-wave2-item220-d1-window',
    retainedObjectUntouched: RETAINED_OBJECT,
    d3ToolGrant: 'EXCLUDED',
    d2Engines: 'NOT_RUN',
    d6Healthz: 'https://localhost only; strict SNI and client_auth stay on; NOT RUN',
  };
}

export function parseWave2Args(argv) {
  const args = { evidenceDir: null, understand: false, refused: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (REFUSED_FLAGS.includes(token)) {
      args.refused = token;
      break;
    }
    if (token === '--i-understand-lab-only') args.understand = true;
    else if (token === '--evidence-dir') {
      args.evidenceDir = argv[i + 1] ?? '';
      i += 1;
    } else if (token === '--help' || token === '-h') args.help = true;
    else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

export function assessInvocation(args, { exists = existsSync } = {}) {
  if (args.refused) return { ok: false, exitCode: 2, code: 'WAVE2_LAB_REFUSED', reason: args.refused };
  if (args.understand || EXECUTION_AUTHORIZED) {
    return {
      ok: false,
      exitCode: 2,
      code: 'WAVE2_LAB_REFUSED',
      reason: `${E00_STATUS}; window execution is not authorized in this offline script`,
    };
  }
  if (args.evidenceDir) {
    const archive = evaluateWave2WindowArchive(args.evidenceDir, { exists: exists(args.evidenceDir) });
    if (!archive.ok) return { ok: false, exitCode: 2, code: 'WAVE2_LAB_REFUSED', reason: archive.reasons.join(',') };
  }
  const blob = JSON.stringify(args);
  if (DENY_HOSTS.some((host) => blob.includes(host)) || DENY_NODES.some((node) => blob.includes(node))) {
    return { ok: false, exitCode: 2, code: 'WAVE2_LAB_REFUSED', reason: 'forbidden-target' };
  }
  return { ok: true, exitCode: 0, code: 'WAVE2_LAB_NOT_RUN', reason: '' };
}

function main() {
  let args;
  try {
    args = parseWave2Args(process.argv.slice(2));
  } catch (error) {
    console.error(`WAVE2_LAB_REFUSED ${error.message}`);
    process.exit(2);
  }
  if (args.help) {
    console.log('usage: node wave2-lab-runner.mjs');
    console.log('default mode is an offline NOT RUN plan. --build --push --up --ssh --docker --execute are refused.');
    process.exit(0);
  }
  const invocation = assessInvocation(args);
  if (!invocation.ok) {
    console.error(`${invocation.code} ${invocation.reason}`);
    process.exit(invocation.exitCode);
  }
  const surface = validateWave2ScriptSurface(root);
  const e00 = validateE00Document(root);
  if (!surface.ok || !e00.ok) {
    console.error('WAVE2_LAB_FAIL');
    for (const reason of [...surface.reasons, ...e00.reasons]) console.error(reason);
    process.exit(1);
  }
  const plan = planOfflineRun();
  console.log(JSON.stringify(plan));
  console.log('WAVE2_LAB_NOT_RUN');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
