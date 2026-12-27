// Read-only preflight for the wave-2 offline scripts. It does not start a LAB.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRepositoryPlans } from './wave2-offline-contracts.mjs';
import { validateE00Document } from './wave2-e00-draft.mjs';
import { validateWave2ScriptSurface } from './wave2-lab-contracts.mjs';
import { validateExecutableSurface } from './wave2-executable-gate.mjs';
import { preflightN9TimestampSamples } from './wave2-n9-timestamp.mjs';
import { validateComposeSources } from './wave2-b2-host-plan.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const REFUSED = new Set(['--build', '--push', '--up', '--ssh', '--docker']);

export function runWave2Preflight(rootDir = root, argv = []) {
  const refused = argv.find((token) => REFUSED.has(token));
  if (refused) return { ok: false, code: 'WAVE2_PREFLIGHT_REFUSED', reasons: [refused], execution: 'NOT_RUN' };
  const historical = validateRepositoryPlans(rootDir);
  const e00 = validateE00Document(rootDir);
  const surface = validateWave2ScriptSurface(rootDir);
  const executable = validateExecutableSurface(rootDir);
  const n9 = preflightN9TimestampSamples();
  const compose = validateComposeSources(rootDir);
  const reasons = [
    ...historical.reasons.map((item) => `historical:${item}`),
    ...e00.reasons.map((item) => `e00:${item}`),
    ...surface.reasons.map((item) => `surface:${item}`),
    ...executable.reasons.map((item) => `executable:${item}`),
    ...n9.reasons.map((item) => `n9:${item}`),
    ...compose.reasons.map((item) => `compose:${item}`),
  ];
  return {
    ok: reasons.length === 0,
    code: reasons.length === 0 ? 'WAVE2_PREFLIGHT_NOT_RUN' : 'WAVE2_PREFLIGHT_FAIL',
    reasons,
    execution: 'NOT_RUN',
  };
}

function main() {
  const result = runWave2Preflight(root, process.argv.slice(2));
  if (!result.ok) {
    console.error(result.code);
    for (const reason of result.reasons) console.error(reason);
    process.exit(result.code === 'WAVE2_PREFLIGHT_REFUSED' ? 2 : 1);
  }
  console.log(result.code);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
