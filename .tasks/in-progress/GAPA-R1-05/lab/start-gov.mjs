// Deterministic LAB governance launcher (GAPA-R1-05).
// Starts the built governance process detached with AUTH_DISABLED=false and
// real TLS/mTLS, then writes a non-secret pointer into the evidence folder.
import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import https from 'node:https';

const runtime = process.env.R105_RUNTIME || join(process.env.TEMP || process.env.TMP, 'r105-lab');
const certs = join(runtime, 'certs');
const govDir = process.argv[2] || 'governance';
const pgPort = process.argv[3] || '15450';
const govPort = process.argv[4] || '18085';
mkdirSync(runtime, { recursive: true });

const secFp = new X509Certificate(readFileSync(join(certs, 'sec-client.crt'))).fingerprint256;
const jwtSecret = (await import('node:crypto')).randomBytes(48).toString('hex');
const pgPass = process.env.R105_PG_PASS;
if (!process.env.R105_DATABASE_URL && !pgPass) {
  throw new Error('R105_DATABASE_URL or R105_PG_PASS is required; no default LAB password is committed');
}
const dbUrl = process.env.R105_DATABASE_URL || `postgres://mfg:${pgPass}@127.0.0.1:${pgPort}/mfg_r105`;

const vars = {
  DEPLOYMENT_ENV: 'lab',
  AUTH_DISABLED: 'false',
  AUTH_COOKIE_SECURE: 'false',
  JWT_SECRET: jwtSecret,
  PORT: govPort,
  DATABASE_URL: dbUrl,
  TLS_CERT_FILE: join(certs, 'server.crt'),
  TLS_KEY_FILE: join(certs, 'server.key'),
  MTLS_CA_FILE: join(certs, 'ca.crt'),
  MTLS_REQUIRE_CLIENT_CERT: 'false',
  SERVICE_PRINCIPALS: JSON.stringify({ [secFp]: 'sec' }),
  SERVICE_TENANT_ID: 'tenant-a',
  AUTHZ_PEP_MODE: 'shadow',
  // LAB-only: exercise the real withdraw negative path (default is off in production).
  SEC_APPROVAL_WITHDRAW_ENABLED: 'true',
  NATS_URL: 'nats://127.0.0.1:1',
};

const child = spawn(process.execPath, ['dist/index.js'], {
  cwd: govDir,
  env: { ...process.env, ...vars },
  detached: true,
  stdio: 'ignore',
  windowsHide: true,
});
child.unref();
writeFileSync(join(runtime, 'governance.pid'), String(child.pid));

function probe() {
  return new Promise((resolve) => {
    const req = https.get({ host: '127.0.0.1', port: Number(govPort), path: '/healthz', rejectUnauthorized: false, timeout: 2000 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve(d));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

let ready = false;
for (let i = 0; i < 120; i++) {
  const body = await probe();
  if (body && body.includes('"status":"ok"')) { ready = true; break; }
  await new Promise((r) => setTimeout(r, 500));
}

const info = {
  generatedAt: new Date().toISOString(),
  commit: process.env.R105_COMMIT || null,
  baseUrl: `https://127.0.0.1:${govPort}`,
  governancePid: child.pid,
  pgContainer: 'r105-lab-pg',
  pgPort,
  dbUrl,
  jwtSecret,
  servicePrincipalFingerprint: secFp,
  certsDir: certs,
  authDisabled: 'false',
  pepMode: 'shadow',
  secApprovalWithdrawEnabled: 'true',
};
writeFileSync(join(runtime, 'lab-env.json'), JSON.stringify(info, null, 2));
const evidenceEnv = join(process.cwd(), '.tasks', 'in-progress', 'GAPA-R1-05', 'evidence', 'lab-env.json');
try {
  writeFileSync(evidenceEnv, JSON.stringify({
    ...info,
    jwtSecret: '<redacted: LAB runtime only>',
    dbUrl: info.dbUrl.replace(/:\/\/mfg:[^@]+@/, '://mfg:<redacted>@'),
    certsDir: '<LAB temp dir; not committed>',
    governancePid: '<runtime; not committed>',
  }, null, 2));
} catch {}
if (!ready) {
  console.error('governance did not become ready; pid=' + child.pid);
  process.exit(1);
}
console.log(JSON.stringify({ ready: true, pid: child.pid, baseUrl: info.baseUrl, dbUrl }));
