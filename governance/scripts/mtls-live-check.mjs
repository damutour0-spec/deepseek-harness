// Real TLS/mTLS integration against the production entrypoint, isolated PostgreSQL and a temporary test CA.
// This is not an enterprise CA or external WeCom OAuth acceptance test.
import './assert-node-runtime.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import EmbeddedPostgres, { freePort } from '../test/embedded-pg-lifecycle.mjs';
import { Client } from 'pg';
import { issueToken } from '../src/auth-tokens.ts';
import { migrations } from '../db/migrations.mjs';
import { transportRequest } from '../../node-agent/transport.mjs';

let PG_PORT = Number(process.env.TEST_MTLS_PG_PORT ?? 0);
const GOV_PORT = Number(process.env.TEST_MTLS_GOV_PORT ?? 34443);
const DB = 'mfg_governance_mtls_test';
const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const BASE = `https://localhost:${GOV_PORT}`;
const work = resolve(`../.tmp/mtls-live-${process.pid}`);
const reportPath = resolve('../.runtime/mtls-live-verification.json');
const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
const jwtSecret = randomBytes(48).toString('base64url');
mkdirSync(work, { recursive: true });
mkdirSync(resolve('../.runtime'), { recursive: true });
const report = {
  ok: false,
  topology: 'HTTPS for all; verified client certificate for node identity; Bearer SSO for humans',
  testCa: true,
  enterpriseCaVerified: false,
  externalWeComOAuthVerified: false,
  checks: {},
};
const sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));

function openssl(args) {
  const result = spawnSync('openssl', args, { cwd: work, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`openssl ${args[0]} failed: ${result.stderr?.slice(-500)}`);
}
function issueCertificate(name, { server = false } = {}) {
  openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`]);
  const ext = resolve(work, `${name}.ext`);
  writeFileSync(ext, server ? 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' : 'extendedKeyUsage=clientAuth\n');
  openssl(['x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${name}.crt`, '-days', '1', '-extfile', `${name}.ext`]);
}
function identity(name) {
  return { cert: readFileSync(resolve(work, `${name}.crt`)), key: readFileSync(resolve(work, `${name}.key`)), ca: readFileSync(resolve(work, 'ca.crt')) };
}
async function api(path, { method = 'GET', body, tls = { ca: readFileSync(resolve(work, 'ca.crt')) }, token } = {}) {
  const response = await transportRequest(`${BASE}/api/v1${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, tls);
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, data };
}
function expectStatus(result, status, code) {
  assert.equal(result.status, status, JSON.stringify(result.data));
  if (code) assert.equal(result.data?.error?.code ?? result.data?.error, code);
}
async function enrollmentToken(nodeId, tenantId, adminToken) {
  const result = await api('/enrollment-tokens', { method: 'POST', body: { nodeId, tenantId, ttlSeconds: 300 }, token: adminToken });
  expectStatus(result, 200);
  return result.data.token;
}

let epg;
let governance;
let logFd;
try {
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-subj', '/CN=MFG Isolated Test CA', '-days', '1']);
  issueCertificate('server', { server: true });
  for (const name of ['node-a-v1', 'node-a-v2', 'node-b']) issueCertificate(name);
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'rogue.key', '-out', 'rogue.crt', '-subj', '/CN=untrusted-node', '-days', '1']);
  report.checks.certificateMaterialGenerated = true;

  if (!PG_PORT) PG_PORT = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: resolve(`.pgdata-test-mtls-${process.pid}`), user: DB_USER, password: DB_PASS, port: PG_PORT, persistent: false });
  await epg.initialise();
  await epg.start();
  PG_PORT = epg.options.port;
  await epg.createDatabase(DB);
  const client = epg.track(new Client({ host: 'localhost', port: PG_PORT, user: DB_USER, password: DB_PASS, database: DB }));
  await client.connect();
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
  await client.query("INSERT INTO tenants (id,code,name) VALUES ('plant-b','plant-b','Plant B')");
  await client.query("INSERT INTO users (id,name,status) VALUES ('admin','Integration Admin','active')");
  await client.query("INSERT INTO role_assignment (user_id,role) VALUES ('admin','admin')");
  await client.query("INSERT INTO user_tenants (user_id,tenant_id,is_default) VALUES ('admin','default',true),('admin','plant-b',false)");
  await client.end();

  logFd = openSync(resolve(work, 'governance.log'), 'w');
  governance = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/index.ts'], {
    env: {
      ...process.env,
      DEPLOYMENT_ENV: 'production', AUTH_DISABLED: 'false', DATABASE_URL: `postgres://${DB_USER}:${DB_PASS}@localhost:${PG_PORT}/${DB}`,
      PORT: String(GOV_PORT), NATS_URL: 'nats://localhost:54223', JWT_SECRET: jwtSecret,
      TLS_CERT_FILE: resolve(work, 'server.crt'), TLS_KEY_FILE: resolve(work, 'server.key'), MTLS_CA_FILE: resolve(work, 'ca.crt'), MTLS_REQUIRE_CLIENT_CERT: 'true',
      AUTH_COOKIE_SECURE: 'true', WECOM_CORP_ID: 'isolated-lab-no-external-call', WECOM_CORP_SECRET: randomBytes(32).toString('base64url'),
      AUTH_REDIRECT_URI: `${BASE}/auth/wecom/callback`,
    },
    stdio: ['ignore', logFd, logFd],
  });
  const deadline = Date.now() + 45000;
  for (;;) {
    try {
      const response = await transportRequest(`${BASE}/healthz`, {}, { ca: readFileSync(resolve(work, 'ca.crt')) });
      if (response.ok) break;
    } catch {}
    if (governance.exitCode !== null) throw new Error(`governance exited with ${governance.exitCode}; log=${resolve(work, 'governance.log')}`);
    if (Date.now() > deadline) throw new Error(`governance health timeout; log=${resolve(work, 'governance.log')}`);
    await sleep(300);
  }
  report.checks.realHttpsWithoutClientCertificate = true;
  const adminToken = issueToken('admin', { env: { ...process.env, AUTH_DISABLED: 'false', JWT_SECRET: jwtSecret } });
  const me = await api('/../../auth/me', { token: adminToken });
  expectStatus(me, 200);
  assert.deepEqual(me.data.tenantIds.sort(), ['default', 'plant-b']);
  report.checks.bearerSsoWithoutClientCertificate = true;

  const tokenA = await enrollmentToken('node-a', 'default', adminToken);
  const tokenB = await enrollmentToken('node-b', 'plant-b', adminToken);
  const registration = { id: 'node-a', name: 'Node A', enrollmentToken: tokenA };
  expectStatus(await api('/nodes', { method: 'POST', body: registration, tls: identity('node-a-v1') }), 200);
  expectStatus(await api('/nodes', { method: 'POST', body: registration, tls: identity('node-a-v1') }), 200);
  report.checks.sameCertificateRestartIdempotent = true;
  expectStatus(await api('/nodes', { method: 'POST', body: { id: 'node-b', enrollmentToken: tokenB }, tls: identity('node-b') }), 200);
  expectStatus(await api('/nodes/node-a/heartbeat', { method: 'POST', body: {}, tls: identity('node-a-v1') }), 200);
  expectStatus(await api('/nodes/node-a/heartbeat', { method: 'POST', body: {}, tls: identity('rogue') }), 401);
  report.checks.untrustedCertificateRejected = true;
  expectStatus(await api('/nodes/node-a/heartbeat', { method: 'POST', body: {}, tls: identity('node-b') }), 403, 'NODE_OBJECT_ACCESS_DENIED');
  const ownNodes = await api('/nodes', { tls: identity('node-a-v1') });
  expectStatus(ownNodes, 200);
  assert.deepEqual(ownNodes.data.items.map((item) => item.id), ['node-a']);
  report.checks.crossNodeRejectedBeforeMutation = true;

  const instance = { id: 'dsh-a', nodeId: 'node-a', runtimeType: 'dsh', runtimeVersion: 'integration' };
  expectStatus(await api('/runtime-instances', { method: 'POST', body: instance, tls: identity('node-a-v1') }), 200);
  expectStatus(await api('/runtime-instances/dsh-a/heartbeat', { method: 'POST', body: { status: 'ready' }, tls: identity('node-b') }), 403, 'NODE_OBJECT_ACCESS_DENIED');
  expectStatus(await api('/events', { method: 'POST', body: { eventId: 'evt-cross-mtls', eventType: 'task.heartbeat', runtimeInstanceId: 'dsh-a' }, tls: identity('node-b') }), 403, 'NODE_OBJECT_ACCESS_DENIED');
  expectStatus(await api('/events', { method: 'POST', body: { eventId: 'evt-owned-mtls', eventType: 'task.heartbeat', runtimeInstanceId: 'dsh-a' }, tls: identity('node-a-v1') }), 200);
  report.checks.instanceAndEventOwnership = true;

  expectStatus(await api('/nodes', { method: 'POST', body: registration, tls: identity('node-a-v2') }), 403, 'CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN');
  expectStatus(await api('/nodes/node-a/heartbeat', { method: 'POST', body: {}, tls: identity('node-a-v1') }), 200);
  report.checks.usedTokenCannotRotateCertificate = true;
  const crossTenantToken = await api('/enrollment-tokens', { method: 'POST', body: { nodeId: 'node-a', tenantId: 'plant-b' }, token: adminToken });
  expectStatus(crossTenantToken, 403, 'TENANT_ACCESS_DENIED');
  report.checks.crossTenantEnrollmentGuard = true;

  const rotationToken = await enrollmentToken('node-a', 'default', adminToken);
  expectStatus(await api('/nodes', { method: 'POST', body: { ...registration, enrollmentToken: rotationToken }, tls: identity('node-a-v2') }), 200);
  expectStatus(await api('/nodes/node-a/heartbeat', { method: 'POST', body: {}, tls: identity('node-a-v1') }), 401);
  expectStatus(await api('/nodes/node-a/heartbeat', { method: 'POST', body: {}, tls: identity('node-a-v2') }), 200);
  report.checks.newTokenRotatesAndRevokesOldCertificate = true;
  report.ok = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  if (governance && governance.exitCode === null) {
    const exited = once(governance, 'exit');
    governance.kill();
    await Promise.race([exited, sleep(5000)]);
  }
  if (logFd !== undefined) closeSync(logFd);
  await epg?.stop().catch(() => {});
  rmSync(resolve(`.pgdata-test-mtls-${process.pid}`), { recursive: true, force: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}
