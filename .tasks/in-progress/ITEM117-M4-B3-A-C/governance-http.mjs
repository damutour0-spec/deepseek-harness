// Isolated item 117 governance process.
// Imports the production session-manifest normalizer/verifier and persists only
// after that verifier accepts the manifest. AUTH_DISABLED stays false.
// This harness is not the product server; drive.mjs also boots buildGovernanceApp.

process.env.AUTH_DISABLED = 'false';
process.env.RUNTIME_IDENTITY_MODE = 'enforce';
delete process.env.AUTHZ_PEP_MODE;
delete process.env.DEPLOYMENT_ENV;
for (const key of Object.keys(process.env)) {
  if (key.startsWith('MARKET_')) delete process.env[key];
}
process.title = 'governance-item117-ac';

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(join(fileURLToPath(new URL('../../../governance/package.json', import.meta.url))));
const Fastify = require('fastify');
const { Pool } = require('pg');

const GOV = fileURLToPath(new URL('../../../governance/', import.meta.url));
const RUN_ID = process.env.LAB_RUN_ID || 'item117-ac';
const PORT = Number(process.env.PORT || 18117);

function assertSafeDatabaseUrl(value) {
  if (!value) throw new Error('DATABASE_URL is required');
  const url = new URL(value);
  const port = Number(url.port || 5432);
  if (port === 5432) throw new Error('refusing the default Postgres port');
  const host = url.hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error(`refusing non-local database host ${host}`);
  return { port, database: url.pathname.replace(/^\//, '') };
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'nonce' || /password|privateKey|secret|token|cookie|connection/i.test(key)) out[key] = '[redacted]';
    else if (key === 'signature' && child && typeof child === 'object') out[key] = { ...redact(child), value: '[redacted]' };
    else out[key] = redact(child);
  }
  return out;
}

function contextMetadata(manifest) {
  const entries = Array.isArray(manifest?.entries) ? manifest.entries : [];
  return entries.filter((entry) => entry?.type === 'CONTEXT').map((entry) => ({
    ref: entry.ref ?? null,
    delivery: entry.delivery ?? null,
    indexBuildId: entry.indexBuildId ?? null,
    metadata: entry.metadata ?? null,
  }));
}

async function migrate(client) {
  const { migrations, ensureEaagpAppRole } = await import(pathToFileURL(join(GOV, 'db/migrations.mjs')).href);
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(join(GOV, 'db', file), 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  return { count: migrations.length, last: migrations.at(-1) };
}

async function counts(pool) {
  const tables = ['market_session', 'market_session_manifest', 'market_lease', 'authorization_decisions', 'market_grant', 'policy', 'node'];
  const out = {};
  for (const table of tables) {
    const result = await pool.query(`SELECT count(*)::int AS n FROM ${table}`);
    out[table] = result.rows[0].n;
  }
  return out;
}

async function seed(pool) {
  await pool.query(
    `INSERT INTO node (id, name, tenant_id, status)
     VALUES ('node.item117.ac.lab', 'item117 isolated lab', 'tenant-a', 'registered')
     ON CONFLICT (id) DO NOTHING`,
  );
  await pool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     SELECT 'node.item117.ac.lab', 'context:item117', 'context.reference.register', 'tenant-a', 'allow'
     WHERE NOT EXISTS (
       SELECT 1 FROM policy
       WHERE subject = 'node.item117.ac.lab' AND resource = 'context:item117' AND action = 'context.reference.register'
     )`,
  );
}

async function persistManifest(pool, manifest) {
  const lease = manifest.lease ?? {};
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO market_session (
         session_id, tenant_id, status, principal_user_id, org_position_id, grant_id,
         release_id, release_manifest_id, release_manifest_digest, resolved_version,
         resource_id, resource_tenant_id, attestation_digest, purpose, idempotency_key,
         create_request_digest, session_manifest_id, manifest_digest, lease_id, revocation_epoch, expires_at)
       VALUES ($1,$2,'MANIFEST_READY',$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$2,$11,'item117-ac-lab',$12,$8,$13,$8,$14,$15,$16)`,
      [
        manifest.sessionId,
        manifest.tenantId,
        manifest.principal?.userId ?? 'lab-user',
        manifest.principal?.orgPositionIds?.[0] ?? 'pos.item117.ac',
        manifest.authorization?.grantId ?? 'agr.item117.ac',
        manifest.releaseId ?? 'rel.item117.ac',
        manifest.releaseManifestId ?? 'rmf.item117.ac',
        manifest.releaseManifestDigest,
        JSON.stringify(manifest.resolvedVersion ?? {}),
        manifest.resource?.resourceId,
        manifest.resource?.attestationDigest,
        `idem.item117.${manifest.sessionId}`,
        manifest.sessionManifestId,
        lease.leaseId,
        manifest.revocationEpoch ?? 1,
        lease.expiresAt,
      ],
    );
    await client.query(
      `INSERT INTO market_session_manifest (
         session_manifest_id, tenant_id, session_id, digest, schema_version, status, manifest, signing_key_id, issued_at)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6::jsonb,$7,$8)`,
      [
        manifest.sessionManifestId,
        manifest.tenantId,
        manifest.sessionId,
        manifest.contentDigest,
        manifest.schemaVersion,
        JSON.stringify(manifest),
        manifest.signingKeyId,
        manifest.createdAt ?? new Date().toISOString(),
      ],
    );
    await client.query(
      `INSERT INTO market_lease (
         lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce,
         status, revocation_epoch, ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'ISSUED',$8,300,$9,$10,$11,$12,$13::jsonb)`,
      [
        lease.leaseId,
        manifest.tenantId,
        manifest.sessionId,
        manifest.contentDigest,
        manifest.resource?.resourceId,
        lease.sequence ?? 1,
        lease.nonce,
        manifest.revocationEpoch ?? 1,
        lease.issuedAt,
        lease.expiresAt,
        lease.renewAfter,
        manifest.signingKeyId,
        JSON.stringify({ leaseId: lease.leaseId, sequence: lease.sequence ?? 1, audience: lease.audience ?? null }),
      ],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const database = assertSafeDatabaseUrl(process.env.DATABASE_URL);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const boot = await pool.connect();
let migrated;
try {
  migrated = await migrate(boot);
  await seed(pool);
} finally {
  boot.release();
}

const sessionManifest = await import(pathToFileURL(join(GOV, 'src/delivery/session-manifest.ts')).href);
const { normalizeManifestEntries, verifySessionManifest } = sessionManifest;
const version = await pool.query('SELECT version() AS version');
const app = Fastify({ logger: false });

app.get('/healthz', async () => ({ status: 'ok', role: 'governance-item117-ac', pid: process.pid }));

app.get('/lab/item117/environment', async () => ({
  pid: process.pid,
  title: process.title,
  node: process.version,
  execPath: process.execPath,
  authDisabled: process.env.AUTH_DISABLED ?? null,
  runtimeIdentityMode: process.env.RUNTIME_IDENTITY_MODE ?? null,
  authzPepMode: Object.prototype.hasOwnProperty.call(process.env, 'AUTHZ_PEP_MODE') ? process.env.AUTHZ_PEP_MODE : null,
  marketKeys: Object.keys(process.env).filter((key) => key.startsWith('MARKET_')),
  deploymentEnv: process.env.DEPLOYMENT_ENV ?? null,
  database: { host: '127.0.0.1', port: database.port, name: database.database },
  postgresVersion: version.rows[0].version,
  migrations: migrated,
  runId: RUN_ID,
}));

function allowed(req, reply) {
  if (req.headers['x-lab-run'] !== RUN_ID) {
    reply.code(403).send({ error: { code: 'LAB_RUN_MISMATCH' } });
    return false;
  }
  return true;
}

app.post('/lab/item117/normalize', async (req, reply) => {
  if (!allowed(req, reply)) return;
  const requestId = randomUUID();
  const before = await counts(pool);
  try {
    const entries = normalizeManifestEntries(req.body?.entries);
    const after = await counts(pool);
    return { ok: true, requestId, entries: redact(entries), before, after, persisted: false };
  } catch (error) {
    const after = await counts(pool);
    return {
      ok: false,
      requestId,
      status: error?.status ?? null,
      code: error?.code ?? null,
      message: String(error?.message ?? error).slice(0, 500),
      before,
      after,
      persisted: false,
    };
  }
});

app.post('/lab/item117/accept-manifest', async (req, reply) => {
  if (!allowed(req, reply)) return;
  const requestId = randomUUID();
  const before = await counts(pool);
  const manifest = req.body?.manifest;
  let verification;
  try {
    verification = verifySessionManifest(manifest, {
      trustedKeys: req.body?.trustedKeys ?? [],
      now: req.body?.now,
      expectedResourceId: manifest?.resource?.resourceId,
      expectedTenantId: manifest?.tenantId,
    });
  } catch (error) {
    const after = await counts(pool);
    return {
      ok: false,
      requestId,
      code: error?.code ?? 'VERIFY_THREW',
      message: String(error?.message ?? error).slice(0, 500),
      before,
      after,
      persisted: false,
    };
  }
  if (!verification.ok || req.body?.persist !== true) {
    const after = await counts(pool);
    return {
      ok: verification.ok,
      requestId,
      failures: verification.failures,
      checks: verification.checks,
      context: redact(contextMetadata(manifest)),
      before,
      after,
      persisted: false,
    };
  }
  try {
    await persistManifest(pool, manifest);
  } catch (error) {
    const after = await counts(pool);
    return {
      ok: false,
      requestId,
      code: 'PERSIST_FAILED',
      message: String(error?.message ?? error).slice(0, 500),
      failures: [],
      before,
      after,
      persisted: false,
    };
  }
  const after = await counts(pool);
  const stored = await pool.query(
    `SELECT session_manifest_id, digest, schema_version, status, manifest
     FROM market_session_manifest WHERE session_id = $1`,
    [manifest.sessionId],
  );
  return {
    ok: true,
    requestId,
    failures: [],
    checks: verification.checks,
    sessionId: manifest.sessionId,
    digest: manifest.contentDigest,
    context: redact(contextMetadata(stored.rows[0]?.manifest)),
    before,
    after,
    persisted: true,
  };
});

app.get('/lab/item117/counts', async (req, reply) => {
  if (!allowed(req, reply)) return;
  return { counts: await counts(pool) };
});

app.get('/market/sessions/:sessionId/manifest', async (req, reply) => {
  if (!allowed(req, reply)) return;
  const loaded = await pool.query(
    `SELECT m.manifest, m.digest, m.status AS manifest_status, s.status, s.revocation_epoch, s.lease_id
     FROM market_session_manifest m
     JOIN market_session s ON s.session_id = m.session_id
     WHERE m.session_id = $1 AND m.status = 'ACTIVE'`,
    [req.params.sessionId],
  );
  if (loaded.rowCount === 0) return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND' } });
  const row = loaded.rows[0];
  const manifest = row.manifest;
  reply.header('X-EAAGP-Manifest-Digest', row.digest);
  reply.header('Cache-Control', 'no-store');
  reply.header('X-Request-Id', randomUUID());
  return {
    manifest,
    session: {
      sessionId: manifest.sessionId,
      tenantId: manifest.tenantId,
      status: row.status,
      sessionManifestDigest: row.digest,
      revocationEpoch: Number(row.revocation_epoch),
      manifestStatus: row.manifest_status,
      lease: {
        leaseId: manifest.lease?.leaseId ?? row.lease_id,
        nonce: manifest.lease?.nonce,
        sequence: manifest.lease?.sequence,
        status: 'ISSUED',
      },
    },
    serverTime: req.query?.now || manifest.createdAt,
  };
});

await app.listen({ port: PORT, host: '127.0.0.1' });
console.log(`READY port=${PORT} migrations=${migrated.count} last=${migrated.last}`);

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
