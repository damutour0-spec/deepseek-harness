// Item 117 A/C isolated lab driver. Starts throwaway databases, then a governance
// process and a node-agent process. Does not touch port 5432 or production.

import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const GOV = join(ROOT, 'governance');
const NODE = process.env.NODE24 || 'C:\\Program Files\\nodejs\\node.exe';
const RUNS = join(HERE, 'runs');
mkdirSync(RUNS, { recursive: true });

function redactText(text, secret) {
  let out = String(text ?? '');
  if (secret) out = out.split(secret).join('[redacted]');
  return out.replace(/postgres:\/\/[^:\s]+:[^@\s]+@/g, 'postgres://[redacted]@');
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(child, ready, timeoutMs) {
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk.toString(); });
  child.stderr.on('data', (chunk) => { log += chunk.toString(); });
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (ready(log)) return log;
    if (child.exitCode !== null) throw new Error(`process exited ${child.exitCode}\n${log.slice(-4000)}`);
    await wait(250);
  }
  throw new Error(`timeout\n${log.slice(-4000)}`);
}

function kill(child) {
  if (!child || child.exitCode !== null) return;
  spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
}

async function tryEmbedded(password) {
  const logs = [];
  const dir = 'C:\\temp\\item117-ac-embedded';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let db;
  try {
    const mod = await import(pathToFileURL(join(GOV, 'node_modules/embedded-postgres/dist/index.js')).href);
    const EmbeddedPostgres = mod.default;
    db = new EmbeddedPostgres({
      databaseDir: dir,
      user: 'mfg',
      password,
      port: 55433,
      persistent: false,
      initdbFlags: ['--encoding=UTF8', '--locale=C', '--lc-messages=C'],
      onLog: (message) => logs.push(String(message)),
      onError: (message) => logs.push(message instanceof Error ? message.stack || message.message : String(message)),
    });
    await db.initialise();
    await db.start();
    await db.createDatabase('item117_ac');
    return {
      ok: true,
      label: 'embedded-postgres-18.4.0-beta.17',
      port: 55433,
      url: `postgres://mfg:${encodeURIComponent(password)}@127.0.0.1:55433/item117_ac`,
      logs: redactText(logs.join('\n'), password),
      stop: async () => { try { await db.stop(); } catch { /* already stopped */ } rmSync(dir, { recursive: true, force: true }); },
    };
  } catch (error) {
    logs.push(error?.stack || String(error));
    try { await db?.stop(); } catch { /* init failed before start */ }
    rmSync(dir, { recursive: true, force: true });
    return { ok: false, label: 'embedded-postgres-18.4.0-beta.17', logs: redactText(logs.join('\n'), password) };
  }
}

function startDocker(name, image, port, password) {
  spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
  const created = spawnSync('docker', [
    'run', '-d', '--name', name,
    '-e', 'POSTGRES_USER=mfg',
    '-e', `POSTGRES_PASSWORD=${password}`,
    '-e', 'POSTGRES_DB=item117_ac',
    '-p', `127.0.0.1:${port}:5432`,
    image,
  ], { encoding: 'utf8' });
  if (created.status !== 0) {
    return { ok: false, label: image, logs: redactText(`${created.stdout}\n${created.stderr}`, password) };
  }
  return {
    ok: true,
    label: image,
    port,
    url: `postgres://mfg:${encodeURIComponent(password)}@127.0.0.1:${port}/item117_ac`,
    container: name,
    logs: '',
    stop: async () => {
      const version = spawnSync('docker', ['exec', name, 'postgres', '--version'], { encoding: 'utf8' });
      const text = redactText(`${version.stdout}\n${version.stderr}`, password);
      spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
      return text;
    },
  };
}

async function waitDocker(name, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ready = spawnSync('docker', ['exec', name, 'pg_isready', '-U', 'mfg', '-d', 'item117_ac'], { encoding: 'utf8' });
    if (ready.status === 0) return ready.stdout.trim();
    await wait(500);
  }
  throw new Error(`postgres ${name} was not ready`);
}

function childEnv(databaseUrl, extra = {}) {
  const env = { ...process.env, ...extra };
  env.AUTH_DISABLED = 'false';
  env.RUNTIME_IDENTITY_MODE = 'enforce';
  env.NODE_ENV = 'test';
  env.DATABASE_URL = databaseUrl;
  delete env.AUTHZ_PEP_MODE;
  delete env.DEPLOYMENT_ENV;
  for (const key of Object.keys(env)) {
    if (key.startsWith('MARKET_')) delete env[key];
  }
  return env;
}

async function runSuite(database, secret) {
  const outDir = join(RUNS, database.label.replace(/[^A-Za-z0-9._-]+/g, '-'));
  mkdirSync(outDir, { recursive: true });
  const runId = `item117-${database.port}-${Date.now()}`;
  const port = 18117;
  const gov = spawn(NODE, ['--import', 'tsx', join(HERE, 'governance-http.mjs')], {
    cwd: GOV,
    env: childEnv(database.url, { PORT: String(port), LAB_RUN_ID: runId }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let govLog = '';
  try {
    govLog = await waitFor(gov, (log) => log.includes('READY port='), 180000);
  } catch (error) {
    kill(gov);
    const failure = { label: database.label, status: 'FAIL', error: redactText(String(error), secret) };
    writeFileSync(join(outDir, 'results.json'), `${JSON.stringify(failure, null, 2)}\n`);
    return failure;
  }
  writeFileSync(join(outDir, 'governance-http.log'), redactText(govLog, secret));

  const nodeOut = join(outDir, 'node-agent-results.json');
  const node = spawn(NODE, [join(HERE, 'node-agent-proc.mjs'), nodeOut], {
    cwd: ROOT,
    env: childEnv(database.url, { GOV_URL: `http://127.0.0.1:${port}`, LAB_RUN_ID: runId }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let nodeLog = '';
  try {
    nodeLog = await waitFor(node, (log) => log.includes('NODE_AGENT_DONE'), 120000);
  } catch (error) {
    nodeLog += `\n${error}`;
  }
  writeFileSync(join(outDir, 'node-agent.log'), redactText(nodeLog, secret));
  const nodeResults = JSON.parse(readFileSync(nodeOut, 'utf8'));

  const fullPort = 18118;
  const full = spawn(NODE, ['--import', 'tsx', join(HERE, 'governance-full.mjs')], {
    cwd: GOV,
    env: childEnv(database.url, { FULL_PORT: String(fullPort) }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let fullProbe = { status: 'NOT RUN', detail: null };
  let fullLog = '';
  try {
    fullLog = await waitFor(full, (log) => log.includes('FULL_READY'), 180000);
    const health = await fetch(`http://127.0.0.1:${fullPort}/healthz`);
    const healthBody = await health.text();
    const sessionId = nodeResults.positiveSessionId;
    const manifestResponse = await fetch(`http://127.0.0.1:${fullPort}/api/v1/market/sessions/${sessionId}/manifest`);
    const manifestBody = await manifestResponse.text();
    const leaked = /verificationDigest|evaluationRunId|aer\.item117/.test(manifestBody);
    fullProbe = {
      status: health.ok && manifestResponse.status === 401 && !leaked ? 'PASS' : 'FAIL',
      healthStatus: health.status,
      manifestStatus: manifestResponse.status,
      manifestBodyLeaksContextMetadata: leaked,
      manifestBodyBytes: manifestBody.length,
    };
    writeFileSync(join(outDir, 'full-app-manifest-probe.txt'), redactText(manifestBody, secret));
    writeFileSync(join(outDir, 'full-app-healthz.txt'), healthBody);
  } catch (error) {
    fullProbe = { status: 'FAIL', detail: redactText(String(error).slice(0, 2000), secret) };
  } finally {
    kill(full);
  }
  writeFileSync(join(outDir, 'governance-full.log'), redactText(fullLog, secret));
  kill(gov);

  const summary = {
    label: database.label,
    port: database.port,
    nodeAgentExit: node.exitCode,
    postgresVersion: nodeResults.environment?.postgresVersion ?? null,
    migrations: nodeResults.environment?.migrations ?? null,
    nodeResults,
    fullApp: fullProbe,
    items: [
      ...(nodeResults.items ?? []),
      { id: 'full-governance-app-auth-does-not-echo-manifest', status: fullProbe.status, evidence: fullProbe },
    ],
  };
  writeFileSync(join(outDir, 'results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}

const password = randomBytes(18).toString('hex');
const engines = [];
const embedded = await tryEmbedded(password);
writeFileSync(join(RUNS, 'embedded-attempt.log'), embedded.logs || '');
if (embedded.ok) engines.push(embedded);
else engines.push({ ok: false, label: embedded.label, error: 'NOT RUN', logs: embedded.logs });

const docker16 = startDocker('item117-ac-pg16', 'postgres:16', 55432, password);
if (docker16.ok) {
  try {
    docker16.ready = await waitDocker(docker16.container, 60000);
    const inspected = spawnSync('docker', ['inspect', '--format', '{{.Config.Image}}', docker16.container], { encoding: 'utf8' });
    docker16.image = inspected.stdout.trim();
    engines.push(docker16);
  } catch (error) {
    await docker16.stop();
    engines.push({ ok: false, label: 'postgres:16', error: String(error) });
  }
} else engines.push(docker16);

const suites = [];
for (const engine of engines) {
  if (!engine.ok) {
    suites.push({ label: engine.label, status: 'NOT RUN', error: engine.error ?? 'unavailable', logs: (engine.logs || '').slice(-2000) });
    continue;
  }
  try {
    const summary = await runSuite(engine, password);
    const failed = (summary.items ?? []).filter((item) => item.status !== 'PASS');
    suites.push({ ...summary, status: failed.length === 0 ? 'PASS' : 'FAIL' });
  } catch (error) {
    suites.push({ label: engine.label, status: 'FAIL', error: redactText(String(error).slice(0, 2000), password) });
  } finally {
    const stopped = await engine.stop();
    if (typeof stopped === 'string') suites.at(-1).serverVersion = stopped.trim();
  }
}

const embeddedFailed = suites.find((suite) => String(suite.label).includes('embedded') && suite.status === 'NOT RUN');
if (embeddedFailed) {
  const docker18 = startDocker('item117-ac-pg18', 'postgres:18', 55434, password);
  if (docker18.ok) {
    try {
      docker18.ready = await waitDocker(docker18.container, 60000);
      const summary = await runSuite(docker18, password);
      const failed = (summary.items ?? []).filter((item) => item.status !== 'PASS');
      const stopped = await docker18.stop();
      suites.push({ ...summary, status: failed.length === 0 ? 'PASS' : 'FAIL', serverVersion: String(stopped).trim(), note: 'Docker postgres:18 is not the embedded-postgres 18.4 package.' });
    } catch (error) {
      try { await docker18.stop(); } catch { /* container may already be gone */ }
      suites.push({ label: 'postgres:18', status: 'FAIL', error: redactText(String(error).slice(0, 2000), password), note: 'Docker postgres:18 is not the embedded-postgres 18.4 package.' });
    }
  } else {
    suites.push({ label: 'postgres:18', status: 'NOT RUN', error: docker18.logs || 'unavailable' });
  }
}

writeFileSync(join(RUNS, 'summary.json'), `${JSON.stringify(suites.map((suite) => ({
  label: suite.label,
  status: suite.status,
  port: suite.port ?? null,
  serverVersion: suite.serverVersion ?? suite.postgresVersion ?? null,
  migrations: suite.migrations ?? null,
  error: suite.error ?? null,
  note: suite.note ?? null,
  items: (suite.items ?? []).map((item) => ({ id: item.id, status: item.status })),
})), null, 2)}\n`);
console.log(JSON.stringify(suites.map((suite) => ({ label: suite.label, status: suite.status, items: (suite.items ?? []).map((item) => `${item.status} ${item.id}`) })), null, 2));
process.exit(suites.some((suite) => suite.status === 'FAIL') ? 2 : 0);
