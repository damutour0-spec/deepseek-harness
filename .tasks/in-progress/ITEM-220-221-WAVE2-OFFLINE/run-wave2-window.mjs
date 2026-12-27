// Wave-2 window entrypoint. With no confirm this prints the command plan and
// exits. It runs the gate steps only after the window authorization checks pass.
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExecutedProof, defaultExecute, defaultProbeTcp, localInterfacesIncludeLab, redactEvidence, runWave2Window } from './wave2-executable-gate.mjs';
import { WAVE2_CONFIRM_ENV } from './wave2-reuse-manifest.mjs';

function parseArgs(argv) {
  const args = {
    understand: false,
    evidenceDir: null,
    envFile: null,
    authorizationPath: '',
    markerPath: '',
    runDir: null,
    imageRef: null,
    expectedImageDigest: null,
    dryRun: false,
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
    else if (token === '--dry-run') args.dryRun = true;
    else if (['--evidence-dir', '--env-file', '--window-authorization', '--lab-marker', '--run-dir', '--image-ref', '--expected-image-digest'].includes(token)) {
      const value = argv[i + 1] ?? '';
      i += 1;
      if (token === '--evidence-dir') args.evidenceDir = value;
      else if (token === '--env-file') args.envFile = value;
      else if (token === '--window-authorization') args.authorizationPath = value;
      else if (token === '--lab-marker') args.markerPath = value;
      else if (token === '--run-dir') args.runDir = value;
      else if (token === '--image-ref') args.imageRef = value;
      else args.expectedImageDigest = value;
    } else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

function labHttps(request) {
  const ca = request.caFile ? readFileSync(request.caFile) : undefined;
  const url = new URL(request.url);
  return new Promise((resolveResponse, reject) => {
    const req = https.request({
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: request.method ?? 'GET',
      servername: request.servername ?? 'localhost',
      rejectUnauthorized: request.rejectUnauthorized !== false,
      ca,
      headers: { accept: 'application/json' },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolveResponse({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function watchNodeAgent(command) {
  const logPath = resolve(command.cwd ?? '.', 'node-agent-wave2.log');
  const fd = openSync(logPath, 'a');
  const child = spawn(command.file, command.args, {
    cwd: command.cwd ?? '.',
    env: { ...process.env, ...(command.env ?? {}) },
    stdio: ['ignore', fd, fd],
    windowsHide: true,
  });
  const deadline = Date.now() + 15000;
  let log = '';
  while (Date.now() < deadline) {
    await new Promise((wait) => setTimeout(wait, 250));
    log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
    const enrolled = /已 enrolled|已注册/.test(log);
    const started = /启动完成/.test(log);
    const degraded = /进入降级状态/.test(log) || /\b421\b/.test(log) || /\b401\b/.test(log);
    if (degraded || (enrolled && started)) break;
  }
  const enrolled = /已 enrolled|已注册/.test(log);
  const started = /启动完成/.test(log);
  const degraded = /进入降级状态/.test(log);
  const agent = {
    pid: child.pid,
    ritReady: enrolled && started && !degraded,
    mtlsEnrolled: enrolled,
    heartbeat: started,
    degraded,
    status421: /\b421\b/.test(log),
    status401: /\b401\b/.test(log),
  };
  if (!agent.ritReady || agent.degraded || agent.status421 || agent.status401) child.kill();
  return {
    status: 0,
    pid: child.pid,
    agent,
    stop() { child.kill(); },
    stdout: buildExecutedProof('07-step4b-node-agent.json', { pid: child.pid, logPath, enrolled, started }, { agent }),
  };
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
  const wants = args.understand && !args.dryRun && process.env[WAVE2_CONFIRM_ENV] === 'WAVE2-ISOLATED-LAB-WINDOW';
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
    understand: args.understand && !args.dryRun,
    confirm: process.env[WAVE2_CONFIRM_ENV],
    authorization,
    labMarker,
    onIsolatedLab: wants ? localInterfacesIncludeLab() : false,
    evidenceDir: args.evidenceDir,
    evidenceExists: args.evidenceDir ? existsSync(args.evidenceDir) : false,
    persistEvidence: wants,
    envFile: args.envFile ?? undefined,
    runDir: args.runDir,
    imageRef: args.imageRef ?? undefined,
    expectedImageDigest: args.expectedImageDigest ?? undefined,
    argv: [],
  }, {
    async execute(command) { return defaultExecute(command); },
    async spawnBackground(command) { return watchNodeAgent(command); },
    async probeTcp(spec) { return defaultProbeTcp(spec); },
    async http(request) { return labHttps(request); },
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
