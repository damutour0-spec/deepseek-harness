// Wave-2 window entrypoint. With no confirm this prints the command plan and
// exits. It runs the gate steps only after the window authorization checks pass.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultExecute, localInterfacesIncludeLab, redactEvidence, runWave2Window } from './wave2-executable-gate.mjs';
import { WAVE2_CONFIRM_ENV } from './wave2-reuse-manifest.mjs';

function parseArgs(argv) {
  const args = {
    understand: false,
    evidenceDir: null,
    envFile: null,
    authorizationPath: '',
    markerPath: '',
    runDir: null,
    refused: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (['--build', '--push', '--up', '--ssh', '--docker'].includes(token)) {
      args.refused = token;
      break;
    } else if (token === '--i-understand-lab-only') args.understand = true;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (['--evidence-dir', '--env-file', '--window-authorization', '--lab-marker', '--run-dir'].includes(token)) {
      const value = argv[i + 1] ?? '';
      i += 1;
      if (token === '--evidence-dir') args.evidenceDir = value;
      else if (token === '--env-file') args.envFile = value;
      else if (token === '--window-authorization') args.authorizationPath = value;
      else if (token === '--lab-marker') args.markerPath = value;
      else args.runDir = value;
    } else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`WAVE2_WINDOW_REFUSED ${error.message}`);
    process.exit(2);
  }
  if (args.help) {
    console.log('usage: node run-wave2-window.mjs [--evidence-dir <new-window-dir>]');
    console.log('default mode prints the command plan and does not execute it.');
    process.exit(0);
  }
  if (args.refused) {
    console.error(`WAVE2_WINDOW_REFUSED ${args.refused}`);
    process.exit(2);
  }
  const wants = args.understand && process.env[WAVE2_CONFIRM_ENV] === 'WAVE2-ISOLATED-LAB-WINDOW';
  let authorization = null;
  let labMarker = '';
  if (wants) {
    try {
      authorization = JSON.parse(readFileSync(args.authorizationPath, 'utf8'));
      labMarker = readFileSync(args.markerPath, 'utf8').trim();
    } catch {
      console.error('WAVE2_WINDOW_REFUSED window-authorization');
      process.exit(2);
    }
  }
  const result = await runWave2Window({
    understand: args.understand,
    confirm: process.env[WAVE2_CONFIRM_ENV],
    authorization,
    labMarker,
    onIsolatedLab: wants ? localInterfacesIncludeLab() : false,
    evidenceDir: args.evidenceDir,
    envFile: args.envFile ?? undefined,
    runDir: args.runDir,
    argv: [],
  }, {
    async execute(command) { return defaultExecute(command); },
    async http(request) {
      const response = await fetch(request.url, { method: request.method, headers: { accept: 'application/json' } });
      return { status: response.status, body: await response.text() };
    },
    async readText(file) { return readFileSync(file, 'utf8'); },
    async readTextFiles(files) { return files.map((file) => ({ path: file, text: readFileSync(file, 'utf8') })); },
  });
  console.log(JSON.stringify(redactEvidence(result)));
  const line = result.executionAuthorized ? result.code : (result.exitCode === 0 ? 'WAVE2_WINDOW_NOT_RUN' : result.code);
  console.log(line);
  process.exit(result.exitCode);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`WAVE2_WINDOW_REFUSED ${error.code || error.message}`);
    process.exit(2);
  });
}
