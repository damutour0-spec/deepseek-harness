// LAB ONLY. Non-production R1 rollback drill for C1-AC8.
// Isolated Postgres + test Ed25519 key + test certificates. Never reads .env.prod,
// never contacts 10.0.6.185, never drops data.
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const gov = path.join(repo, 'governance');
const logDir = path.join(repo, '.tasks/in-progress/C1-AC8-DRILL/logs');
const runtime = path.join(here, 'runtime');
const openssl = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
const nodeBin = process.execPath;
const PG_NAME = 'c1-ac8-lab-pg';
const PG_USER = 'mfg';
const PG_PASSWORD = 'lab-c1-ac8-not-prod';
const PG_DB = 'mfg_governance_lab';
const NODE_ID = 'lab-node-c1-ac8';
const TENANT_ID = 'lab-tenant-c1-ac8';
const RESOURCE_ID = 'lab-resource-c1-ac8';
const PORT = 18080;

mkdirSync(logDir, { recursive: true });
mkdirSync(runtime, { recursive: true });

const require = createRequire(path.join(gov, 'package.json'));
const { Client } = require('pg');

const transcript = [];
function note(line) {
  const stamped = `${new Date().toISOString()} ${line}`;
  transcript.push(stamped);
  console.log(stamped);
}
function redact(text) {
  return String(text)
    .replace(PG_PASSWORD, '<lab-pg-password>')
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, '<pem-redacted>')
    .replace(/EAAGP-RIT\/v1\.[A-Za-z0-9._~+/-]+=*/g, '<rit-redacted>');
}
function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, ...opts });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(cmd)} exited ${code}\n${redact(stderr || stdout).slice(0, 2000)}`));
    });
  });
}

let server = null;
let serverLog = '';
let pgMode = null;
let embedded = null;

async function stopServer() {
  if (!server || server.exitCode !== null) {
    server = null;
    return;
  }
  const pid = server.pid;
  await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(), 8000);
    server.once('close', () => { clearTimeout(timer); resolve(); });
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
  });
  server = null;
}

function startServer(envFile) {
  serverLog = '';
  const child = spawn(nodeBin, ['--import', 'tsx', path.join(here, 'serve.mjs'), envFile], {
    cwd: gov,
    env: { ...process.env, PATH: `C:\\Program Files\\nodejs;${process.env.PATH ?? ''}` },
    windowsHide: true,
  });
  delete child.env;
  child.stdout.on('data', (chunk) => { serverLog += chunk; });
  child.stderr.on('data', (chunk) => { serverLog += chunk; });
  server = child;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`serve did not become ready\n${redact(serverLog).slice(-3000)}`));
    }, 60000);
    const onData = () => {
      if (serverLog.includes('LAB_SERVE_READY')) {
        clearTimeout(timer);
        resolve(serverLog);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => {
      clearTimeout(timer);
      reject(new Error(`serve exited ${code} before ready\n${redact(serverLog).slice(-3000)}`));
    });
  });
}

function printenvBlock(log) {
  return log.split(/\r?\n/).filter((line) => line.startsWith('PRINTENV ') || line.startsWith('ENV_FILE_') || line.startsWith('PROCESS_PID=') || line.startsWith('LAB_SERVE_READY'));
}

function httpsRequest({ method, urlPath, body, cert, key, ca, headers }) {
  const payload = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: '127.0.0.1',
      port: PORT,
      method,
      path: urlPath,
      ca,
      cert,
      key,
      rejectUnauthorized: true,
      servername: '127.0.0.1',
      headers: {
        ...(headers ?? {}),
        ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
      },
      timeout: 15000,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function errorCode(body) {
  try {
    const parsed = JSON.parse(body);
    if (typeof parsed.error === 'string') return parsed.error;
    if (parsed.error && typeof parsed.error.code === 'string') return parsed.error.code;
  } catch { /* non-json */ }
  return null;
}

async function generateCerts() {
  const caKey = path.join(runtime, 'ca.key');
  const caCrt = path.join(runtime, 'ca.crt');
  const serverKey = path.join(runtime, 'server.key');
  const serverCsr = path.join(runtime, 'server.csr');
  const serverCrt = path.join(runtime, 'server.crt');
  const clientKey = path.join(runtime, 'client.key');
  const clientCsr = path.join(runtime, 'client.csr');
  const clientCrt = path.join(runtime, 'client.crt');
  const ext = path.join(runtime, 'openssl.cnf');
  writeFileSync(ext, [
    '[v3_server]',
    'subjectAltName=IP:127.0.0.1,DNS:localhost',
    'basicConstraints=CA:FALSE',
    'keyUsage=digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    '[v3_client]',
    'basicConstraints=CA:FALSE',
    'keyUsage=digitalSignature',
    'extendedKeyUsage=clientAuth',
    '',
  ].join('\n'));
  const env = { ...process.env, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' };
  await run(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', caKey, '-out', caCrt, '-days', '2', '-nodes', '-subj', '/CN=c1-ac8-lab-ca', '-addext', 'basicConstraints=critical,CA:TRUE'], { env });
  await run(openssl, ['req', '-newkey', 'rsa:2048', '-keyout', serverKey, '-out', serverCsr, '-nodes', '-subj', '/CN=127.0.0.1'], { env });
  await run(openssl, ['x509', '-req', '-in', serverCsr, '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial', '-out', serverCrt, '-days', '2', '-extfile', ext, '-extensions', 'v3_server'], { env });
  await run(openssl, ['req', '-newkey', 'rsa:2048', '-keyout', clientKey, '-out', clientCsr, '-nodes', '-subj', '/CN=lab-node-c1-ac8'], { env });
  await run(openssl, ['x509', '-req', '-in', clientCsr, '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial', '-out', clientCrt, '-days', '2', '-extfile', ext, '-extensions', 'v3_client'], { env });
  const pair = generateKeyPairSync('ed25519');
  const ritKey = path.join(runtime, 'rit-private.pem');
  const ritPub = path.join(runtime, 'rit-public.pem');
  writeFileSync(ritKey, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  writeFileSync(ritPub, pair.publicKey.export({ type: 'spki', format: 'pem' }));
  const fingerprint = new X509Certificate(readFileSync(clientCrt)).fingerprint256;
  return { caCrt, serverCrt, serverKey, clientCrt, clientKey, ritKey, ritPub, fingerprint };
}

async function startDockerPg(port) {
  await run('docker', ['rm', '-f', PG_NAME]).catch(() => {});
  await run('docker', [
    'run', '-d', '--name', PG_NAME,
    '--label', 'c1-ac8-drill=lab',
    '-e', `POSTGRES_USER=${PG_USER}`,
    '-e', `POSTGRES_PASSWORD=${PG_PASSWORD}`,
    '-e', `POSTGRES_DB=${PG_DB}`,
    '-p', `127.0.0.1:${port}:5432`,
    'postgres:16',
  ]);
  const deadline = Date.now() + 90000;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const ready = await run('docker', ['exec', PG_NAME, 'pg_isready', '-U', PG_USER, '-d', PG_DB]);
      last = ready.stdout.trim();
      if (last.includes('accepting')) return;
    } catch (error) {
      last = error.message;
    }
    await sleep(1500);
  }
  throw new Error(`postgres not ready: ${redact(last)}`);
}

async function startEmbeddedPg(port) {
  const EmbeddedPostgres = (await import(pathToFileUrl(path.join(gov, 'node_modules/embedded-postgres/dist/index.js')))).default;
  const databaseDir = path.join(gov, `.pgdata-c1-ac8-lab-${process.pid}`);
  rmSync(databaseDir, { recursive: true, force: true });
  embedded = new EmbeddedPostgres({
    databaseDir, user: PG_USER, password: PG_PASSWORD, port, persistent: false,
  });
  await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase(PG_DB);
  return databaseDir;
}

function pathToFileUrl(file) {
  return new URL(`file:///${file.replace(/\\/g, '/')}`);
}

async function connectDb(databaseUrl) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  return client;
}

async function migrate(databaseUrl) {
  const childEnv = { ...process.env, DATABASE_URL: databaseUrl, PATH: `C:\\Program Files\\nodejs;${process.env.PATH ?? ''}` };
  const result = await run(nodeBin, [path.join(gov, 'scripts/migrate-up.mjs')], { cwd: gov, env: childEnv });
  return redact(result.stdout + result.stderr);
}

function writeEnv(file, fields) {
  const lines = Object.entries(fields).map(([key, value]) => `${key}=${value}`);
  writeFileSync(file, `${lines.join('\n')}\n`);
}

function envStats(file) {
  const raw = readFileSync(file);
  const text = raw.toString('utf8');
  const lines = text.split(/\n/).filter((line) => line.length > 0);
  const count = (pattern) => lines.filter((line) => pattern.test(line)).length;
  return {
    sha256: sha256(raw),
    bytes: raw.length,
    lineCount: lines.length,
    runtimeIdentityMode: count(/^RUNTIME_IDENTITY_MODE=/),
    legacyJwt: count(/^RUNTIME_IDENTITY_LEGACY_JWT=/),
    allowAdminIssue: count(/^RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=/),
    authDisabled: count(/^AUTH_DISABLED=/),
    market: count(/^MARKET_/),
    knowledge: count(/^KNOWLEDGE_RELEVANCE_/),
  };
}

async function snapshot(client) {
  const migrations = await client.query('SELECT filename FROM schema_migrations ORDER BY filename');
  const names = migrations.rows.map((row) => row.filename);
  const v64 = names.filter((name) => name === 'migration-v64-p1-tenant-config.sql').length;
  const reg = await client.query("SELECT to_regclass('public.tenant_config') AS tenant_config, to_regclass('public.runtime_audit_event') AS runtime_audit_event, to_regclass('public.node') AS node");
  const tenantConfig = reg.rows[0].tenant_config
    ? Number((await client.query('SELECT count(*)::int AS n FROM tenant_config')).rows[0].n)
    : null;
  const audit = reg.rows[0].runtime_audit_event
    ? Number((await client.query('SELECT count(*)::int AS n FROM runtime_audit_event')).rows[0].n)
    : null;
  const nodes = reg.rows[0].node
    ? Number((await client.query('SELECT count(*)::int AS n FROM node')).rows[0].n)
    : null;
  return {
    schema_migrations: names.length,
    schema_sha256: sha256(Buffer.from(names.join('\n'))),
    max_filename: names[names.length - 1] ?? null,
    v64_rows: v64,
    tenant_config_rows: tenantConfig,
    runtime_audit_event_rows: audit,
    node_rows: nodes,
  };
}

async function latestAudits(client) {
  const { rows } = await client.query(`
    SELECT action, outcome, reason_code,
           details->>'shadowFolded' AS shadow_folded,
           details->>'audienceGate' AS audience_gate,
           details->>'runtimeIdentityMode' AS mode
      FROM runtime_audit_event
     ORDER BY occurred_at DESC
     LIMIT 12`);
  return rows;
}

async function healthz(ca, times, gapMs) {
  const samples = [];
  for (let i = 0; i < times; i += 1) {
    if (i > 0 && gapMs) await sleep(gapMs);
    const started = Date.now();
    const response = await httpsRequest({ method: 'GET', urlPath: '/healthz', ca });
    samples.push({ status: response.status, ms: Date.now() - started, body: response.body.slice(0, 120) });
  }
  return samples;
}

async function probeSet(label, ca, clientCrt, clientKey, tokens) {
  const mtls = { ca, cert: readFileSync(clientCrt), key: readFileSync(clientKey) };
  const cases = [
    { id: 'B0-1', method: 'POST', urlPath: `/api/v1/nodes/${NODE_ID}/heartbeat`, body: {}, ...{ ca }, expect: '401 unauthorized' },
    { id: 'B0-2', method: 'POST', urlPath: `/api/v1/nodes/${NODE_ID}/heartbeat`, body: {}, ca, headers: { authorization: 'Bearer not-a-jwt' }, expect: '401 unauthorized' },
    { id: 'B0-3', method: 'POST', urlPath: '/gateway/mcp/check', body: { server: 'lab-qms', tool: 'ping' }, ca, headers: { authorization: `Bearer ${tokens.resolve}` }, expect: '401 AUDIENCE_MISMATCH' },
    { id: 'B1', method: 'POST', urlPath: `/api/v1/nodes/${NODE_ID}/heartbeat`, body: {}, ...mtls, expect: 'mode-dependent' },
    { id: 'B2', method: 'POST', urlPath: '/gateway/mcp/check', body: { server: 'lab-qms', tool: 'ping' }, ...mtls, expect: 'mode-dependent' },
    { id: 'A1', method: 'POST', urlPath: `/api/v1/nodes/${NODE_ID}/heartbeat`, body: {}, ...mtls, headers: { authorization: `Bearer ${tokens.gateway}` }, expect: '200' },
    { id: 'B7', method: 'POST', urlPath: '/gateway/mcp/check', body: { server: 'lab-qms', tool: 'ping' }, ...mtls, headers: { authorization: `Bearer ${tokens.resolve}` }, expect: 'mode-dependent audience' },
  ];
  const results = [];
  for (const item of cases) {
    const response = await httpsRequest(item);
    results.push({
      phase: label,
      id: item.id,
      path: item.urlPath,
      status: response.status,
      code: errorCode(response.body),
      body: redact(response.body).slice(0, 400),
    });
    note(`${label} ${item.id} status=${response.status} code=${errorCode(response.body)}`);
  }
  return results;
}

async function issueTokens(ca, clientCrt, clientKey) {
  const common = { ca, cert: readFileSync(clientCrt), key: readFileSync(clientKey) };
  async function issue(audience) {
    const response = await httpsRequest({
      method: 'POST',
      urlPath: '/api/v1/runtime/identity/token',
      body: {
        nodeId: NODE_ID,
        resourceId: RESOURCE_ID,
        requestedScope: ['qms.tool.invoke'],
        audience,
        ttlSeconds: 900,
      },
      ...common,
    });
    let parsed = null;
    try { parsed = JSON.parse(response.body); } catch { parsed = null; }
    if (response.status !== 200 || !parsed?.token) {
      throw new Error(`issue ${audience} failed status=${response.status} body=${redact(response.body).slice(0, 500)}`);
    }
    note(`issued audience=${audience} status=200 jti=${parsed.jti} token_sha256=${sha256(Buffer.from(parsed.token)).slice(0, 16)} token_len=${parsed.token.length}`);
    return parsed.token;
  }
  return { gateway: await issue('eaagp-gateway'), resolve: await issue('eaagp-runtime-resolve') };
}

async function main() {
  const report = { lab: true, production: false, startedAt: new Date().toISOString() };
  let client = null;
  try {
    note('phase=certs');
    const certs = await generateCerts();
    report.clientCertFingerprint = certs.fingerprint;
    note(`client_cert_fingerprint=${certs.fingerprint}`);

    let port = 55432;
    note('phase=postgres');
    try {
      await startDockerPg(port);
      pgMode = 'docker';
      const inspect = await run('docker', ['inspect', '-f', '{{.State.Status}} restart={{.RestartCount}} image={{.Config.Image}}', PG_NAME]);
      report.postgres = { mode: 'docker', name: PG_NAME, port, inspect: inspect.stdout.trim() };
      note(`postgres=docker ${inspect.stdout.trim()}`);
    } catch (error) {
      note(`docker postgres unavailable: ${redact(error.message).slice(0, 500)}`);
      port = 55433;
      const databaseDir = await startEmbeddedPg(port);
      pgMode = 'embedded';
      report.postgres = { mode: 'embedded-postgres', port, databaseDir };
      note(`postgres=embedded port=${port}`);
    }

    const databaseUrl = `postgres://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${port}/${PG_DB}`;
    note('phase=migrate');
    report.migrateTail = (await migrate(databaseUrl)).split(/\n/).slice(-8);
    client = await connectDb(databaseUrl);
    await client.query(
      `INSERT INTO tenants (id, code, name, status) VALUES ($1, $2, $3, 'active')
       ON CONFLICT (id) DO NOTHING`,
      [TENANT_ID, 'lab-c1-ac8', 'C1 AC8 lab'],
    );
    await client.query(
      `INSERT INTO node (id, name, tenant_id, status, certificate_fingerprint, enrollment_status, revocation_epoch)
       VALUES ($1, $2, $3, 'active', $4, 'enrolled', 1)
       ON CONFLICT (id) DO UPDATE SET certificate_fingerprint=EXCLUDED.certificate_fingerprint,
         enrollment_status='enrolled', status='active', tenant_id=EXCLUDED.tenant_id`,
      [NODE_ID, 'lab node', TENANT_ID, certs.fingerprint],
    );
    report.baselineDb = await snapshot(client);
    note(`baseline schema_migrations=${report.baselineDb.schema_migrations} v64=${report.baselineDb.v64_rows} tenant_config=${report.baselineDb.tenant_config_rows}`);

    const envPath = path.join(runtime, 'lab.env');
    const backupPath = path.join(runtime, `lab.env.bak-c1-enforce-${new Date().toISOString().replace(/[:.]/g, '')}`);
    const fields = {
      DATABASE_URL: databaseUrl,
      PORT: String(PORT),
      JWT_SECRET: 'lab-c1-ac8-drill-jwt-not-for-production-32',
      TLS_CERT_FILE: certs.serverCrt,
      TLS_KEY_FILE: certs.serverKey,
      MTLS_CA_FILE: certs.caCrt,
      RUNTIME_IDENTITY_PRIVATE_KEY_FILE: certs.ritKey,
      RUNTIME_IDENTITY_PUBLIC_KEY_FILE: certs.ritPub,
      RUNTIME_IDENTITY_KEY_PURPOSE: 'runtime-identity',
      RUNTIME_IDENTITY_KEY_ID: 'lab-c1-ac8',
      GATEWAY_MCP_ALLOW: 'lab-qms:ping',
    };
    writeEnv(envPath, fields);
    writeFileSync(backupPath, readFileSync(envPath));
    report.baselineEnv = envStats(envPath);
    report.backup = { file: path.basename(backupPath), ...envStats(backupPath), byteIdenticalToBaseline: readFileSync(envPath).equals(readFileSync(backupPath)) };
    note(`baseline env sha256=${report.baselineEnv.sha256} lines=${report.baselineEnv.lineCount} MODE_COUNT=${report.baselineEnv.runtimeIdentityMode}`);

    note('phase=shadow-start');
    const shadowLog = await startServer(envPath);
    report.shadowPrintenv = printenvBlock(shadowLog);
    writeFileSync(path.join(logDir, 'serve-shadow.txt'), redact(shadowLog));
    report.shadowHealthz = await healthz(readFileSync(certs.caCrt), 3, 5000);
    note(`shadow healthz=${report.shadowHealthz.map((item) => item.status).join(',')}`);
    const tokens = await issueTokens(readFileSync(certs.caCrt), certs.clientCrt, certs.clientKey);
    report.shadowProbes = await probeSet('shadow', readFileSync(certs.caCrt), certs.clientCrt, certs.clientKey, tokens);
    report.shadowAudits = await latestAudits(client);
    await stopServer();

    note('phase=enforce');
    const enforceStarted = new Date().toISOString();
    writeEnv(envPath, { ...fields, RUNTIME_IDENTITY_MODE: 'enforce' });
    report.enforceEnv = envStats(envPath);
    report.enforceAddedLine = 'RUNTIME_IDENTITY_MODE=enforce';
    const enforceBytes = readFileSync(envPath);
    const baselineBytes = readFileSync(backupPath);
    report.enforceDiffersByModeLine = enforceBytes.equals(Buffer.concat([baselineBytes, Buffer.from('RUNTIME_IDENTITY_MODE=enforce\n')]));
    note(`enforce sha256=${report.enforceEnv.sha256} MODE_COUNT=${report.enforceEnv.runtimeIdentityMode} byte_append=${report.enforceDiffersByModeLine}`);
    const enforceLog = await startServer(envPath);
    report.enforcePrintenv = printenvBlock(enforceLog);
    writeFileSync(path.join(logDir, 'serve-enforce.txt'), redact(enforceLog));
    report.enforceHealthz = await healthz(readFileSync(certs.caCrt), 3, 5000);
    report.enforceProbes = await probeSet('enforce', readFileSync(certs.caCrt), certs.clientCrt, certs.clientKey, tokens);
    report.preRollbackDb = await snapshot(client);
    report.preRollbackAudits = await latestAudits(client);
    report.ac8_02 = {
      at: new Date().toISOString(),
      envSha256: report.enforceEnv.sha256,
      printenv: report.enforcePrintenv,
      healthz: report.enforceHealthz,
      auditRows: report.preRollbackDb.runtime_audit_event_rows,
      note: 'LAB env file, not .env.prod',
    };
    await stopServer();

    note('phase=rollback');
    const rollbackStart = Date.now();
    report.rollbackStart = new Date(rollbackStart).toISOString();
    writeFileSync(envPath, baselineBytes);
    const restored = readFileSync(envPath);
    report.rollbackEnv = envStats(envPath);
    report.byteIdentical = restored.equals(baselineBytes) && restored.equals(readFileSync(backupPath));
    note(`rollback BYTE_IDENTICAL=${report.byteIdentical} sha256=${report.rollbackEnv.sha256}`);
    const rollbackLog = await startServer(envPath);
    report.rollbackPrintenv = printenvBlock(rollbackLog);
    writeFileSync(path.join(logDir, 'serve-rollback.txt'), redact(rollbackLog));
    const firstHealthAt = Date.now();
    report.rollbackHealthz = await healthz(readFileSync(certs.caCrt), 3, 5000);
    report.rollbackToFirstHealthMs = firstHealthAt - rollbackStart;
    note(`rollback healthz=${report.rollbackHealthz.map((item) => item.status).join(',')} to_first_health_ms=${report.rollbackToFirstHealthMs}`);
    report.rollbackProbes = await probeSet('rollback', readFileSync(certs.caCrt), certs.clientCrt, certs.clientKey, tokens);
    report.rollbackToProbesMs = Date.now() - rollbackStart;
    report.postRollbackDb = await snapshot(client);
    report.postRollbackAudits = await latestAudits(client);
    note('phase=healthz-5min');
    const samples = [];
    const watchStart = Date.now();
    while (Date.now() - watchStart <= 5 * 60 * 1000) {
      const response = await httpsRequest({ method: 'GET', urlPath: '/healthz', ca: readFileSync(certs.caCrt) });
      samples.push({ t: new Date().toISOString(), status: response.status });
      note(`watch healthz=${response.status} n=${samples.length}`);
      if (Date.now() - watchStart > 5 * 60 * 1000) break;
      await sleep(30000);
    }
    report.healthzWatch = {
      window: '5min',
      samples: samples.length,
      non200: samples.filter((item) => item.status !== 200).length,
      productionErrorRate: 'NOT RUN',
    };
    report.rollbackToWatchEndMs = Date.now() - rollbackStart;
    report.enforceStarted = enforceStarted;
    report.finishedAt = new Date().toISOString();
    writeFileSync(path.join(logDir, 'drill-result.json'), JSON.stringify(report, null, 2));
    writeFileSync(path.join(logDir, 'drill-transcript.txt'), `${transcript.join('\n')}\n`);
    note(`wrote drill-result.json rollback_to_probes_ms=${report.rollbackToProbesMs}`);
  } finally {
    await stopServer();
    await client?.end().catch(() => {});
    if (pgMode === 'docker') {
      await run('docker', ['rm', '-f', '-v', PG_NAME]).catch((error) => note(`docker cleanup: ${error.message}`));
    }
    if (embedded) await embedded.stop().catch(() => {});
    if (existsSync(path.join(logDir, 'drill-result.json')) === false && transcript.length) {
      writeFileSync(path.join(logDir, 'drill-transcript.txt'), `${transcript.join('\n')}\n`);
    }
  }
}

main().catch((error) => {
  note(`DRILL_FAILED ${redact(error.stack || error.message)}`);
  writeFileSync(path.join(logDir, 'drill-transcript.txt'), `${transcript.join('\n')}\n`);
  process.exit(1);
});
