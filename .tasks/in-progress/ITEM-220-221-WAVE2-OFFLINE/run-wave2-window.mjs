// Wave-2 window entrypoint. With no confirm this prints the command plan and
// exits. It runs the gate steps only after the window authorization checks pass.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertCaPem, buildExecutedProof, defaultExecute, defaultProbeTcp, loadWindowConfig, localInterfacesIncludeLab, nodeAgentLogPath, parseEnvAssignments, redactEvidence, resolveWindowGovernanceImage, runWave2Window, writeControlledConfig } from './wave2-executable-gate.mjs';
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
  if (!request.caFile) throw Object.assign(new Error('ca-file'), { code: 'ca-file' });
  const ca = readFileSync(request.caFile);
  assertCaPem(ca.toString('utf8'));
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

export function resolveAgentLogPath(command) {
  const runDir = String(command?.runDir ?? '').replace(/\\/g, '/');
  const logPath = String(command?.logPath ?? '').replace(/\\/g, '/');
  if (!/^\/tmp\/eaagp-wave2-\d{8}-[A-Za-z0-9._-]+$/.test(runDir)) {
    throw Object.assign(new Error('log-path'), { code: 'log-path' });
  }
  if (logPath !== nodeAgentLogPath(runDir)) throw Object.assign(new Error('log-path'), { code: 'log-path' });
  return { runDir, logPath };
}

export async function watchNodeAgent(command) {
  const { logPath } = resolveAgentLogPath(command);
  mkdirSync(dirname(logPath), { recursive: true });
  const fd = openSync(logPath, 'a', 0o600);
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
    logPath,
    stop() {
      child.kill();
      rmSync(logPath, { force: true });
    },
    stdout: buildExecutedProof('07-step4b-node-agent.json', {
      ok: agent.ritReady === true && agent.degraded !== true && agent.status421 !== true && agent.status401 !== true,
      pid: child.pid,
      logPath,
      enrolled,
      started,
    }, { agent }),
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
  if (args.authorizationPath) {
    try {
      authorization = JSON.parse(readFileSync(args.authorizationPath, 'utf8'));
    } catch {
      if (wants) {
        console.error('WAVE2_WINDOW_REFUSED window-authorization');
        process.exit(2);
      }
    }
  }
  if (wants) {
    try {
      labMarker = readFileSync(args.markerPath, 'utf8').trim();
    } catch {
      console.error('WAVE2_WINDOW_REFUSED window-authorization');
      process.exit(2);
    }
  }
  const envText = args.envFile ? readFileSync(args.envFile, 'utf8') : '';
  const image = resolveWindowGovernanceImage({
    env: parseEnvAssignments(envText),
    imageRef: args.imageRef,
    expectedImageDigest: args.expectedImageDigest,
  });
  if (!image.ok) {
    console.error(`WAVE2_WINDOW_REFUSED ${image.reasons.join(',')}`);
    process.exit(2);
  }
  const loaded = loadWindowConfig(envText, authorization);
  const runDir = args.runDir ?? loaded.config.runDir ?? null;
  const result = await runWave2Window({
    ...loaded.config,
    understand: args.understand && !args.dryRun,
    confirm: process.env[WAVE2_CONFIRM_ENV],
    authorization,
    labMarker,
    authorizationPath: args.authorizationPath,
    markerPath: args.markerPath,
    onIsolatedLab: wants ? localInterfacesIncludeLab() : false,
    evidenceDir: args.evidenceDir,
    evidenceExists: args.evidenceDir ? existsSync(args.evidenceDir) : false,
    persistEvidence: wants,
    envFile: args.envFile ?? undefined,
    runDir,
    imageRef: image.imageRef || undefined,
    expectedImageDigest: image.expectedImageDigest || undefined,
    argv: [],
  }, {
    async execute(command) { return defaultExecute(command); },
    async spawnBackground(command) { return watchNodeAgent(command); },
    async probeTcp(spec) { return defaultProbeTcp(spec); },
    async http(request) { return labHttps(request); },
    async readText(file) { return readFileSync(file, 'utf8'); },
    async readTextFiles(files) { return files.map((file) => ({ path: file, text: readFileSync(file, 'utf8') })); },
    async writeConfig(outputPath, text) { return writeControlledConfig(outputPath, text, runDir); },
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
