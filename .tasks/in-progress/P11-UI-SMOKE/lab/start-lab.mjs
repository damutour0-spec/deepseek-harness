// P11-139 local lab: disposable Postgres, migrations, fixture seed, HTTPS governance
// with AUTH_DISABLED unset/false, synthetic human JWT, and a local node mTLS cert.
// This is not production and not enterprise WeCom SSO.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import http from 'node:http';
import https from 'node:https';
import { createHash } from 'node:crypto';
import {
  GOV_PORT, LAB_NONCE, PG_PORT, PROXY_PORT, digest, findOpenssl, issueHumanToken,
  labTmp, openssl, randomSecret, repoRoot, assertLocalDatabaseUrl,
} from './lib.mjs';

const require = createRequire(resolve(repoRoot, 'governance/package.json'));
const { Client } = require('pg');
const governanceDir = resolve(repoRoot, 'governance');
const dbDir = resolve(governanceDir, 'db');

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_ID = 'node.win.1';
const ADMIN_ID = 'u.lab.admin';
const OUTSIDER_ID = 'u.lab.outsider';
const MEMBER_B_ID = 'u.lab.tenant-b';

const IDS = {
  tenantA: TENANT_A,
  tenantB: TENANT_B,
  nodeId: NODE_ID,
  adminUserId: ADMIN_ID,
  outsiderUserId: OUTSIDER_ID,
  tenantBUserId: MEMBER_B_ID,
  roleId: 'role.lab.quality',
  rolePackageId: 'rp.lab.quality@1',
  artifactId: 'ba.lab.1',
  releaseId: 'rel.lab.1',
  assignmentId: 'asg.lab.main',
  resourceMain: 'dshres.lab.main',
  resourceSuspended: 'dshres.lab.suspended',
  resourceNoAttest: 'dshres.lab.no-attest',
  resourceEmpty: 'dshres.lab.empty',
  resourceTenantB: 'dshres.lab.tenant-b',
  instanceMain: 'dsh.lab.main',
  instanceSuspended: 'dsh.lab.suspended',
  instanceNoAttest: 'dsh.lab.no-attest',
  instanceEmpty: 'dsh.lab.empty',
  instanceTenantB: 'dsh.lab.tenant-b',
  grantActive: 'grant.lab.active',
  grantRevoked: 'grant.lab.revoked',
  grantExpired: 'grant.lab.expired',
  sessions: {
    manifestReady: 'ses.lab.manifest-ready',
    ready: 'ses.lab.ready',
    degraded: 'ses.lab.degraded',
    loadFailed: 'ses.lab.load-failed',
    noReport: 'ses.lab.no-report',
    legacy: 'ses.lab.legacy',
    grantRevoked: 'ses.lab.grant-revoked',
    grantExpired: 'ses.lab.grant-expired',
    noDigest: 'ses.lab.no-digest',
    tenantB: 'ses.lab.tenant-b',
  },
};

function log(message) {
  console.log(`[p11-139-lab] ${message}`);
}

function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').slice(-800)}`);
  }
  return result.stdout || '';
}

async function sleep(ms) {
  await new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

async function ensurePostgres() {
  const external = process.env.GOVERNANCE_DATABASE_URL || '';
  if (external) {
    assertLocalDatabaseUrl(external);
    log('using GOVERNANCE_DATABASE_URL on localhost');
    return external;
  }
  const databaseUrl = `postgres://mfg:mfg@127.0.0.1:${PG_PORT}/p11_139_lab`;
  assertLocalDatabaseUrl(databaseUrl);
  const existing = docker(['ps', '-a', '--filter', 'name=^p11-139-lab-pg$', '--format', '{{.ID}}']).trim();
  if (!existing) {
    log(`starting disposable postgres:16 on 127.0.0.1:${PG_PORT}`);
    docker([
      'run', '-d', '--name', 'p11-139-lab-pg',
      '-e', 'POSTGRES_USER=mfg', '-e', 'POSTGRES_PASSWORD=mfg', '-e', 'POSTGRES_DB=p11_139_lab',
      '-p', `127.0.0.1:${PG_PORT}:5432`, 'postgres:16',
    ]);
  } else {
    docker(['start', 'p11-139-lab-pg']);
    log('reused disposable container p11-139-lab-pg');
  }
  const deadline = Date.now() + 60000;
  for (;;) {
    const ready = spawnSync('docker', ['exec', 'p11-139-lab-pg', 'pg_isready', '-U', 'mfg', '-d', 'p11_139_lab'], { encoding: 'utf8' });
    if (ready.status === 0) return databaseUrl;
    if (Date.now() > deadline) throw new Error('postgres did not become ready');
    await sleep(500);
  }
}

async function migrate(client) {
  const { migrations, ensureEaagpAppRole } = await import(pathToFileURL(resolve(governanceDir, 'db/migrations.mjs')).href);
  const existing = await client.query(`SELECT to_regclass('public.market_session') AS name`);
  if (existing.rows[0].name) {
    log('schema already present; not replaying migrations');
    return { count: migrations.length, tail: migrations[migrations.length - 1], replayed: false };
  }
  for (const file of migrations) {
    if (ensureEaagpAppRole) await ensureEaagpAppRole(client, file);
    const sql = readFileSync(resolve(dbDir, file), 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      try {
        await client.query(statement);
      } catch (error) {
        throw new Error(`${file}: ${error.message}\nSQL: ${statement.slice(0, 240)}`);
      }
    }
  }
  return { count: migrations.length, tail: migrations[migrations.length - 1], replayed: true };
}

async function q(client, text, params = []) {
  try {
    return await client.query(text, params);
  } catch (error) {
    throw new Error(`${error.message}\nSQL: ${text.slice(0, 240)}`);
  }
}

async function seed(client, fingerprint) {
  await q(client, `DELETE FROM market_ready_evidence WHERE session_id LIKE 'ses.lab.%'`);
  await q(client, `DELETE FROM market_lease WHERE session_id LIKE 'ses.lab.%'`);
  await q(client, `DELETE FROM market_session_manifest WHERE session_id LIKE 'ses.lab.%'`);
  await q(client, `DELETE FROM market_session WHERE session_id LIKE 'ses.lab.%'`);
  await q(client, `DELETE FROM market_grant WHERE grant_id LIKE 'grant.lab.%'`);
  await q(client, `DELETE FROM runtime_assignments WHERE id LIKE 'asg.lab.%'`);
  await q(client, `DELETE FROM flt_dsh_resource WHERE resource_id LIKE 'dshres.lab.%'`);
  await q(client, `DELETE FROM runtime_instance WHERE id LIKE 'dsh.lab.%'`);
  await q(client, `DELETE FROM node WHERE id IN ($1, 'node.lab.b')`, [NODE_ID]);
  await q(client, `DELETE FROM package_release WHERE id = $1`, [IDS.releaseId]);
  await q(client, `DELETE FROM build_artifact WHERE id = $1`, [IDS.artifactId]);
  await q(client, `DELETE FROM role_package WHERE id = $1`, [IDS.rolePackageId]);
  await q(client, `DELETE FROM role_definition WHERE id = $1`, [IDS.roleId]);
  await q(client, `DELETE FROM role_assignment WHERE user_id = ANY($1)`, [[ADMIN_ID, OUTSIDER_ID, MEMBER_B_ID]]);
  await q(client, `DELETE FROM user_tenants WHERE user_id = ANY($1)`, [[ADMIN_ID, OUTSIDER_ID, MEMBER_B_ID]]);
  await q(client, `DELETE FROM users WHERE id = ANY($1)`, [[ADMIN_ID, OUTSIDER_ID, MEMBER_B_ID]]);

  await q(client, `INSERT INTO tenants (id, code, name) VALUES ($1,$1,'Lab tenant A'), ($2,$2,'Lab tenant B')
    ON CONFLICT (id) DO NOTHING`, [TENANT_A, TENANT_B]);
  await q(client, `INSERT INTO users (id, name, status) VALUES ($1,'Lab human admin','active'), ($2,'Lab outsider','active'), ($3,'Lab tenant-b member','active')`, [ADMIN_ID, OUTSIDER_ID, MEMBER_B_ID]);
  await q(client, `INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ($1,$2,true), ($3,$4,true)`, [ADMIN_ID, TENANT_A, MEMBER_B_ID, TENANT_B]);
  await q(client, `INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ($1,'admin',$2), ($3,'admin',$4)`, [ADMIN_ID, TENANT_A, MEMBER_B_ID, TENANT_B]);

  await q(client, `INSERT INTO node (id, name, tenant_id, status, last_seen, certificate_fingerprint, enrollment_status)
    VALUES ($1,'lab node.win.1',$2,'registered',now(),$3,'enrolled')`, [NODE_ID, TENANT_A, fingerprint]);
  await q(client, `INSERT INTO node (id, name, tenant_id, status, last_seen, enrollment_status)
    VALUES ('node.lab.b','lab node b',$1,'registered',now(),'pending')`, [TENANT_B]);

  const instances = [
    [IDS.instanceMain, NODE_ID],
    [IDS.instanceSuspended, NODE_ID],
    [IDS.instanceNoAttest, NODE_ID],
    [IDS.instanceEmpty, NODE_ID],
    [IDS.instanceTenantB, NODE_ID],
  ];
  for (const [id, nodeId] of instances) {
    await q(client, `INSERT INTO runtime_instance
      (id, node_id, runtime_type, runtime_version, desired_release_id, observed_artifact_id, observed_digest, status, accept_new_tasks, last_heartbeat)
      VALUES ($1,$2,'dsh','lab',$3,$4,$5,'ready',true,now())`, [id, nodeId, IDS.releaseId, IDS.artifactId, digest('c')]);
  }

  await q(client, `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,'Lab quality role',$2,'active')`, [IDS.roleId, TENANT_A]);
  await q(client, `INSERT INTO role_package (id, role_id, version_label, assets, policies, content_digest)
    VALUES ($1,$2,'1.0','{}'::jsonb,'{}'::jsonb,$3)`, [IDS.rolePackageId, IDS.roleId, digest('b')]);
  await q(client, `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, compiler_version, content_digest)
    VALUES ($1,$2,'dsh','lab','lab-compiler',$3)`, [IDS.artifactId, IDS.rolePackageId, digest('c')]);
  await q(client, `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,'ACTIVE')`, [IDS.releaseId, IDS.artifactId, digest('d')]);
  await q(client, `INSERT INTO runtime_assignments
    (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks, last_heartbeat)
    VALUES ($1,$2,$3,$4,$5,$6,'ready',true,true,now())`, [IDS.assignmentId, IDS.instanceMain, IDS.roleId, IDS.releaseId, IDS.artifactId, digest('c')]);

  const attestUntil = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const attestPast = new Date(Date.now() - 3600 * 1000);
  async function resource(row) {
    await q(client, `INSERT INTO flt_dsh_resource
      (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status, tenant_binding,
       node_public_key, attestation_digest, attestation_state, attested_at, attestation_expires_at,
       certificate_fingerprint, last_seen, last_heartbeat_at)
      VALUES ($1,$2,$3,$4,$5,$6,$2,'lab-public-key',$7,$8,now(),$9,$10,now(),now())`, [
      row.id, row.tenantId, row.nodeId, row.instanceId, row.name, row.status,
      row.digest, row.state, row.expires, row.fingerprint,
    ]);
  }
  await resource({ id: IDS.resourceMain, tenantId: TENANT_A, nodeId: NODE_ID, instanceId: IDS.instanceMain, name: 'Lab main DSH', status: 'REGISTERED', digest: digest('f'), state: 'VALID', expires: attestUntil, fingerprint });
  await resource({ id: IDS.resourceSuspended, tenantId: TENANT_A, nodeId: NODE_ID, instanceId: IDS.instanceSuspended, name: 'Lab suspended DSH', status: 'SUSPENDED', digest: digest('s'), state: 'VALID', expires: attestUntil, fingerprint });
  await resource({ id: IDS.resourceNoAttest, tenantId: TENANT_A, nodeId: NODE_ID, instanceId: IDS.instanceNoAttest, name: 'Lab missing attestation', status: 'REGISTERED', digest: null, state: 'MISSING', expires: null, fingerprint });
  await resource({ id: IDS.resourceEmpty, tenantId: TENANT_A, nodeId: NODE_ID, instanceId: IDS.instanceEmpty, name: 'Lab empty DSH', status: 'REGISTERED', digest: digest('e'), state: 'VALID', expires: attestUntil, fingerprint });
  await resource({ id: IDS.resourceTenantB, tenantId: TENANT_B, nodeId: NODE_ID, instanceId: IDS.instanceTenantB, name: 'Lab tenant-b DSH', status: 'REGISTERED', digest: digest('t'), state: 'VALID', expires: attestUntil, fingerprint: null });

  async function grant(row) {
    await q(client, `INSERT INTO market_grant
      (grant_id, tenant_id, status, subject_json, subject_digest, listing_id, revision_no, revision_digest,
       role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest,
       environment_constraints, approval_id, approval_payload_hash, requested_by, purpose, idempotency_key,
       create_request_digest, expires_at, revoked_at, revoked_by, revoke_reason)
      VALUES ($1,$2,$3,'{"positionId":"pos.lab"}'::jsonb,$4,'listing.lab','1',$5,
       $6,$7,$8,$9,'{"skills":[],"tools":[],"contexts":[],"dataScopes":[]}'::jsonb,$10,
       '{}'::jsonb,$11,$12,'{"userId":"u.lab.admin"}'::jsonb,'p11-139 lab fixture',$13,$14,$15,$16,$17,$18)`, [
      row.id, row.tenantId, row.status, digest('1'), digest('2'), IDS.rolePackageId, digest('b'), IDS.releaseId, digest('d'), digest('3'),
      `apr.${row.id}`, digest('4'), `idem.${row.id}`, digest('5'), row.expires ?? null, row.revokedAt ?? null, row.revokedBy ?? null, row.revokeReason ?? null,
    ]);
  }
  const future = new Date(Date.now() + 24 * 3600 * 1000);
  await grant({ id: IDS.grantActive, tenantId: TENANT_A, status: 'ACTIVE', expires: future });
  await grant({ id: IDS.grantRevoked, tenantId: TENANT_A, status: 'REVOKED', revokedAt: new Date(), revokedBy: ADMIN_ID, revokeReason: 'lab fixture' });
  await grant({ id: IDS.grantExpired, tenantId: TENANT_A, status: 'EXPIRED', expires: attestPast });
  await grant({ id: 'grant.lab.tenant-b', tenantId: TENANT_B, status: 'ACTIVE', expires: future });

  async function session(row) {
    await q(client, `INSERT INTO market_session
      (session_id, tenant_id, status, principal_user_id, org_position_id, listing_id, grant_id, release_id,
       release_manifest_id, release_manifest_digest, resolved_version, runtime_requirements, resource_id,
       resource_tenant_id, attestation_digest, purpose, idempotency_key, create_request_digest,
       session_manifest_id, manifest_digest, lease_id, revocation_epoch, created_at, updated_at, expires_at)
      VALUES ($1,$2,$3,$4,'pos.lab','listing.lab',$5,$6,'rm.lab',$7,'{"releaseId":"rel.lab.1"}'::jsonb,'{}'::jsonb,$8,
       $2,$9,'p11-139 lab fixture',$10,$11,$12,$13,$14,1,$15,$15,$16)`, [
      row.id, row.tenantId, row.status, ADMIN_ID, row.grantId, IDS.releaseId, digest('6'), row.resourceId,
      row.attestationDigest, `idem.${row.id}`, digest('5'), row.manifestId, row.manifestDigest, row.leaseId,
      row.createdAt, future,
    ]);
  }
  async function lease(row) {
    await q(client, `INSERT INTO market_lease
      (lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce, status,
       revocation_epoch, ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease)
      VALUES ($1,$2,$3,$4,$5,1,$6,'ACTIVE',1,300,now(),$7,now(),'key.lab',
       $8::jsonb)`, [
      row.leaseId, row.tenantId, row.id, row.manifestDigest, row.resourceId, LAB_NONCE, future,
      JSON.stringify({ leaseId: row.leaseId, nonce: LAB_NONCE, sequence: 1, fixture: true }),
    ]);
  }
  async function manifest(row) {
    const body = {
      schemaVersion: 'eaagp.session-manifest/v1',
      sessionId: row.id,
      tenantId: row.tenantId,
      fixture: true,
      lease: { leaseId: row.leaseId, nonce: LAB_NONCE, sequence: 1 },
      contentDigest: row.manifestDigest,
    };
    await q(client, `INSERT INTO market_session_manifest
      (session_manifest_id, tenant_id, session_id, digest, schema_version, status, manifest, signing_key_id, issued_at)
      VALUES ($1,$2,$3,$4,'eaagp.session-manifest/v1','ACTIVE',$5::jsonb,'key.lab',now())`, [
      row.manifestId, row.tenantId, row.id, row.manifestDigest, JSON.stringify(body),
    ]);
  }
  async function evidence(row) {
    const loaded = row.loaded ?? [];
    const degraded = row.degraded ?? [];
    const failures = row.failures ?? [];
    const payload = {
      schemaVersion: 'eaagp.ready-evidence/v1',
      sessionId: row.id,
      loaded,
      degraded,
      failures,
      result: row.evidenceStatus,
      loadReport: { status: row.evidenceStatus, loaded, degraded, failures },
    };
    await q(client, `INSERT INTO market_ready_evidence
      (evidence_row_id, tenant_id, session_id, session_manifest_id, session_manifest_digest, lease_id, nonce,
       idempotency_key, request_digest, evidence_digest, status, declared_result, computed_result, error_code,
       steps, evidence, received_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$11,$12,'[]'::jsonb,$13::jsonb,now())`, [
      `mrev.${row.id}`, row.tenantId, row.id, row.manifestId, row.manifestDigest, row.leaseId, LAB_NONCE,
      `idem.ready.${row.id}`, digest('r'), digest(row.id.slice(-1)), row.evidenceStatus, row.errorCode ?? null,
      JSON.stringify(payload),
    ]);
  }

  const now = Date.now();
  const rows = [
    { key: 'manifestReady', status: 'MANIFEST_READY', resourceId: IDS.resourceMain, grantId: IDS.grantActive, attestationDigest: digest('f'), age: 10 },
    { key: 'ready', status: 'READY', resourceId: IDS.resourceMain, grantId: IDS.grantActive, attestationDigest: digest('f'), age: 20, evidenceStatus: 'READY', loaded: [{ type: 'SKILL', ref: 'skill.lab', version: '1.0.0', status: 'LOADED', materialized: true, contentDigest: digest('e') }] },
    { key: 'degraded', status: 'DEGRADED_READY', resourceId: IDS.resourceMain, grantId: IDS.grantActive, attestationDigest: digest('f'), age: 30, evidenceStatus: 'DEGRADED_READY', degraded: [{ type: 'SKILL', ref: 'skill.lab', version: '1.0.0', status: 'DEGRADED', code: 'SKILL_DEGRADED', message: 'lab degraded message' }] },
    { key: 'loadFailed', status: 'LOAD_FAILED', resourceId: IDS.resourceMain, grantId: IDS.grantActive, attestationDigest: digest('f'), age: 40, evidenceStatus: 'FAILED', failures: [{ type: 'SKILL', ref: 'skill.lab', version: '1.0.0', status: 'FAILED', code: 'SKILL_LOAD_FAILED', message: 'lab failure message' }] },
    { key: 'noReport', status: 'READY', resourceId: IDS.resourceMain, grantId: IDS.grantActive, attestationDigest: digest('f'), age: 50 },
    { key: 'grantRevoked', status: 'READY', resourceId: IDS.resourceMain, grantId: IDS.grantRevoked, attestationDigest: digest('f'), age: 60, evidenceStatus: 'READY', loaded: [{ type: 'SKILL', ref: 'skill.lab', version: '1.0.0', status: 'LOADED' }] },
    { key: 'grantExpired', status: 'LOAD_FAILED', resourceId: IDS.resourceMain, grantId: IDS.grantExpired, attestationDigest: digest('f'), age: 70, evidenceStatus: 'FAILED', failures: [{ code: 'GRANT_WINDOW', message: 'lab expired grant fixture' }] },
    { key: 'noDigest', status: 'READY', resourceId: IDS.resourceNoAttest, grantId: IDS.grantActive, attestationDigest: digest('0'), age: 80, evidenceStatus: 'READY', loaded: [{ type: 'SKILL', ref: 'skill.lab', version: '1.0.0', status: 'LOADED' }] },
    { key: 'tenantB', status: 'READY', tenantId: TENANT_B, resourceId: IDS.resourceTenantB, grantId: 'grant.lab.tenant-b', attestationDigest: digest('t'), age: 15, evidenceStatus: 'READY', loaded: [{ type: 'SKILL', ref: 'skill.lab.b', version: '1.0.0', status: 'LOADED' }] },
  ];
  for (const row of rows) {
    const full = {
      ...row,
      id: IDS.sessions[row.key],
      tenantId: row.tenantId ?? TENANT_A,
      manifestId: `sm.${row.key}`,
      manifestDigest: digest(row.key[0]),
      leaseId: `lease.${row.key}`,
      createdAt: new Date(now - row.age * 60000),
    };
    await session(full);
    if (row.key !== 'legacy') {
      await lease(full);
      await manifest(full);
    }
    if (full.evidenceStatus) await evidence(full);
  }
  // F-11: session row only. Manifest, lease, grant, and task rows are absent on purpose.
  await session({
    id: IDS.sessions.legacy,
    tenantId: TENANT_A,
    status: 'READY',
    grantId: 'grant.lab.missing',
    resourceId: IDS.resourceMain,
    attestationDigest: digest('f'),
    manifestId: 'sm.legacy.missing',
    manifestDigest: digest('l'),
    leaseId: 'lease.legacy.missing',
    createdAt: new Date(now - 90 * 60000),
  });
}

function issueCertificates() {
  mkdirSync(labTmp, { recursive: true });
  const bin = findOpenssl();
  openssl(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-subj', '/CN=P11-139 Lab CA', '-days', '2'], labTmp);
  openssl(bin, ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=localhost'], labTmp);
  writeFileSync(resolve(labTmp, 'server.ext'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
  openssl(bin, ['x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'server.crt', '-days', '2', '-extfile', 'server.ext'], labTmp);
  openssl(bin, ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'node.key', '-out', 'node.csr', '-subj', `/CN=${NODE_ID}`], labTmp);
  writeFileSync(resolve(labTmp, 'node.ext'), 'extendedKeyUsage=clientAuth\n');
  openssl(bin, ['x509', '-req', '-in', 'node.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'node.crt', '-days', '2', '-extfile', 'node.ext'], labTmp);
  const fingerprintText = openssl(bin, ['x509', '-in', 'node.crt', '-noout', '-fingerprint', '-sha256'], labTmp);
  const match = /Fingerprint=([0-9A-F:]+)/i.exec(fingerprintText);
  if (!match) throw new Error(`could not read node certificate fingerprint: ${fingerprintText}`);
  return match[1].toUpperCase();
}

function startProxy(ca) {
  const server = http.createServer((req, res) => {
    const headers = { ...req.headers, host: `127.0.0.1:${GOV_PORT}` };
    const upstream = https.request({
      hostname: '127.0.0.1',
      port: GOV_PORT,
      path: req.url,
      method: req.method,
      headers,
      ca,
      rejectUnauthorized: true,
      servername: 'localhost',
    }, (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    });
    upstream.on('error', (error) => {
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(error.message);
    });
    req.pipe(upstream);
  });
  server.listen(PROXY_PORT, '127.0.0.1');
  return server;
}

async function waitForHealth(ca, governance) {
  const deadline = Date.now() + 45000;
  for (;;) {
    try {
      const status = await new Promise((resolveStatus, rejectStatus) => {
        const req = https.request({
          hostname: '127.0.0.1', port: GOV_PORT, path: '/healthz', method: 'GET', ca, rejectUnauthorized: true, servername: 'localhost',
        }, (res) => {
          res.resume();
          resolveStatus(res.statusCode);
        });
        req.on('error', rejectStatus);
        req.end();
      });
      if (status === 200) return;
    } catch {
      // governance is still starting
    }
    if (governance.exitCode !== null) {
      throw new Error(`governance exited ${governance.exitCode}; see ${resolve(labTmp, 'governance.log')}`);
    }
    if (Date.now() > deadline) throw new Error(`governance health timeout; see ${resolve(labTmp, 'governance.log')}`);
    await sleep(300);
  }
}

async function main() {
  mkdirSync(labTmp, { recursive: true });
  const databaseUrl = await ensurePostgres();
  const fingerprint = issueCertificates();
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const migrated = await migrate(client);
  await seed(client, fingerprint);
  const migrationProbe = await client.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_name='market_session'`);
  await client.end();
  if (migrationProbe.rows[0].n !== 1) throw new Error('market_session was not created');

  const secret = randomSecret();
  const adminToken = issueHumanToken(ADMIN_ID, secret);
  const outsiderToken = issueHumanToken(OUTSIDER_ID, secret);
  const tenantBToken = issueHumanToken(MEMBER_B_ID, secret);
  const logFd = openSync(resolve(labTmp, 'governance.log'), 'w');
  const governance = spawn(process.execPath, ['--import', 'tsx', resolve(repoRoot, '.tasks/in-progress/P11-UI-SMOKE/lab/serve.mjs')], {
    cwd: governanceDir,
    env: {
      ...process.env,
      DEPLOYMENT_ENV: 'production',
      AUTH_DISABLED: 'false',
      DATABASE_URL: databaseUrl,
      PORT: String(GOV_PORT),
      NATS_URL: 'nats://127.0.0.1:54223',
      JWT_SECRET: secret,
      TLS_CERT_FILE: resolve(labTmp, 'server.crt'),
      TLS_KEY_FILE: resolve(labTmp, 'server.key'),
      MTLS_CA_FILE: resolve(labTmp, 'ca.crt'),
      MTLS_REQUIRE_CLIENT_CERT: 'true',
      AUTH_COOKIE_SECURE: 'true',
      WECOM_CORP_ID: 'p11-139-lab-no-external-call',
      WECOM_CORP_SECRET: randomSecret(),
      AUTH_REDIRECT_URI: `https://127.0.0.1:${GOV_PORT}/auth/wecom/callback`,
      OUTBOX_DELIVERY_ENABLED: 'false',
    },
    stdio: ['ignore', logFd, logFd],
  });
  const ca = readFileSync(resolve(labTmp, 'ca.crt'));
  await waitForHealth(ca, governance);
  const proxy = startProxy(ca);
  const state = {
    label: 'local-lab',
    syntheticHumanSession: true,
    notWeComSso: true,
    notProduction: true,
    authDisabled: false,
    databaseUrl,
    governanceUrl: `https://127.0.0.1:${GOV_PORT}`,
    proxyUrl: `http://127.0.0.1:${PROXY_PORT}`,
    nodeCert: resolve(labTmp, 'node.crt'),
    nodeKey: resolve(labTmp, 'node.key'),
    caCert: resolve(labTmp, 'ca.crt'),
    fingerprint,
    adminToken,
    outsiderToken,
    tenantBToken,
    migrations: migrated,
    ids: IDS,
    nonceSentinel: LAB_NONCE,
    startedAt: new Date().toISOString(),
  };
  writeFileSync(resolve(labTmp, 'state.json'), JSON.stringify(state, null, 2));
  log(`ready ${state.governanceUrl} proxy ${state.proxyUrl} migrations ${migrated.count} tail ${migrated.tail}`);
  console.log('LAB_READY');

  const shutdown = async () => {
    log('stopping governance');
    if (governance.exitCode === null) {
      governance.kill();
      await Promise.race([once(governance, 'exit'), sleep(5000)]);
    }
    proxy.close();
    process.exit(0);
  };
  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });
  governance.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`governance exited ${code}`);
      process.exit(code);
    }
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
