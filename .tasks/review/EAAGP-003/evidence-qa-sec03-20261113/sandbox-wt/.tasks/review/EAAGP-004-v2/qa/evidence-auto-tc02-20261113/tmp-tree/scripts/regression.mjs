import '../governance/scripts/assert-node-runtime.mjs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const coreOnly = process.argv.includes('--core');
const uiOnly = process.argv.includes('--ui');
if (coreOnly && uiOnly) throw new Error('Choose only one of --core or --ui');
const startedAt = Date.now();

function npm(project, script) {
  return new Promise((resolveRun, reject) => {
    const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const child = spawn(command, ['run', script], {
      cwd: resolve(root, project),
      env: process.env,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolveRun() : reject(new Error(`${project}: ${script} failed with exit code ${code ?? 1}`)));
  });
}

const core = [
  ['governance', 'build'],
  ['governance', 'test'],
  ['governance', 'test:dsh-version'],
  ['node-agent', 'test'],
  ['governance', 'test:runtime'],
  ['governance', 'test:mtls'],
  ['console', 'build'],
  ['console', 'lint'],
];

try {
  if (!uiOnly) {
    for (const [project, script] of core) {
      console.log(`\n=== ${project}: npm run ${script} ===`);
      await npm(project, script);
    }
  }
  if (!coreOnly) {
    console.log('\n=== governance + console: isolated browser regression ===');
    await npm('governance', 'test:ui');
  }
  console.log(`\n✓ Requested regression suites passed in ${Math.round((Date.now() - startedAt) / 1000)}s`);
} catch (error) {
  console.error(`\n✗ Regression failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
