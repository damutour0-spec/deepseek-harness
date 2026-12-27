// Read-only checker for the wave-2 offline plan. It does not build, push, or start a LAB.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRepositoryPlans } from './wave2-offline-contracts.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));

export function checkWave2OfflinePlan(rootDir = root) {
  return validateRepositoryPlans(rootDir);
}

function main() {
  if (process.argv.includes('--build') || process.argv.includes('--push') || process.argv.includes('--up')) {
    console.error('WAVE2_OFFLINE_PLAN_REFUSED');
    process.exit(2);
  }
  const result = checkWave2OfflinePlan(root);
  if (!result.ok) {
    console.error('WAVE2_OFFLINE_PLAN_FAIL');
    for (const reason of result.reasons) console.error(reason);
    process.exit(1);
  }
  console.log('WAVE2_OFFLINE_PLAN_NOT_RUN');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
