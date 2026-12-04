// LAB ONLY. Loads a local test env file into this process, then starts the
// production governance assembly (buildGovernanceApp) on 127.0.0.1.
// Does not read .env.prod, does not open SSH, does not start the NATS outbox.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const envFile = process.argv[2];
if (!envFile) {
  console.error('usage: serve.mjs <env-file>');
  process.exit(2);
}
if (envFile.replace(/\\/g, '/').includes('.env.prod')) {
  console.error('refusing to load a production env file');
  process.exit(2);
}

const MANAGED = [
  'RUNTIME_IDENTITY_MODE',
  'RUNTIME_IDENTITY_LEGACY_JWT',
  'RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE',
  'AUTH_DISABLED',
  'DEPLOYMENT_ENV',
  'DATABASE_URL',
  'PORT',
  'JWT_SECRET',
  'TLS_CERT_FILE',
  'TLS_KEY_FILE',
  'MTLS_CA_FILE',
  'MTLS_REQUIRE_CLIENT_CERT',
  'RUNTIME_IDENTITY_PRIVATE_KEY',
  'RUNTIME_IDENTITY_PRIVATE_KEY_FILE',
  'RUNTIME_IDENTITY_PUBLIC_KEY',
  'RUNTIME_IDENTITY_PUBLIC_KEY_FILE',
  'RUNTIME_IDENTITY_KEY_PURPOSE',
  'RUNTIME_IDENTITY_KEY_ID',
  'RUNTIME_IDENTITY_VERIFICATION_KEYS',
  'GATEWAY_MCP_ALLOW',
  'GATEWAY_MCP_DENY',
];

const raw = readFileSync(envFile);
const sha = createHash('sha256').update(raw).digest('hex');
const text = raw.toString('utf8').replace(/^\uFEFF/, '');
for (const key of MANAGED) delete process.env[key];
for (const line of text.split(/\n/)) {
  const trimmed = line.replace(/\r$/, '');
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eq = trimmed.indexOf('=');
  if (eq < 1) continue;
  process.env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
}

function printenv(name) {
  if (process.env[name] === undefined) console.log(`PRINTENV ${name}=<unset>`);
  else console.log(`PRINTENV ${name}=${JSON.stringify(process.env[name])}`);
}

console.log(`ENV_FILE_SHA256=${sha}`);
console.log(`ENV_FILE_BYTES=${raw.length}`);
console.log(`PROCESS_PID=${process.pid}`);
for (const name of [
  'RUNTIME_IDENTITY_MODE',
  'RUNTIME_IDENTITY_LEGACY_JWT',
  'RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE',
  'AUTH_DISABLED',
  'DEPLOYMENT_ENV',
]) printenv(name);

const govRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../governance');
const require = createRequire(path.join(govRoot, 'package.json'));
const { Pool } = require('pg');
const { buildGovernanceApp } = await import(pathToFileURL(path.join(govRoot, 'src/index.ts')).href);

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const app = buildGovernanceApp(pool);
const port = Number(process.env.PORT ?? 18080);
await app.listen({ port, host: '127.0.0.1' });
console.log(`LAB_SERVE_READY port=${port} pid=${process.pid}`);

async function shutdown() {
  await app.close().catch(() => {});
  await pool.end().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
