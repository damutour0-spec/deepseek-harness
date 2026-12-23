// Local-lab fixture overlay for P11-145/153 attestation states.
// Reuses the already-started P11-139 lab database. Does not change product code.
// The human session is the lab's synthetic HMAC admin, not WeCom SSO and not production.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAB_NONCE, assertLocalDatabaseUrl, labTmp, repoRoot } from '../../P11-UI-SMOKE/lab/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceRoot = resolve(here, '..');
const require = createRequire(resolve(repoRoot, 'governance/package.json'));
const { Client } = require('pg');

const RENEW_AHEAD_SECONDS = 7200;
const TENANT = 'tenant-a';
const NODE_ID = 'node.win.1';
const ADMIN_ID = 'u.lab.admin';
const GRANT_ID = 'grant.lab.active';
const RELEASE_ID = 'rel.lab.1';
const ARTIFACT_ID = 'ba.lab.1';

function digest(label) {
  return `sha256:${createHash('sha256').update(`p11-145-153:${label}`).digest('hex')}`;
}

function expectView(spec) {
  return {
    stateAttr: spec.state === null ? 'null' : spec.state,
    label: spec.label,
    tone: spec.tone,
    validText: spec.validText,
    expiresMode: spec.expiresMode,
    forbidSuccess: spec.tone !== 'success',
    registrationStatus: spec.registrationStatus,
    digestPresent: spec.digestPresent,
  };
}

function buildCases(nowMs) {
  const plusDay = new Date(nowMs + 24 * 3600 * 1000).toISOString();
  const plusNinetyMin = new Date(nowMs + 90 * 60 * 1000).toISOString();
  const minusHour = new Date(nowMs - 60 * 60 * 1000).toISOString();
  const base = [
    {
      key: 'valid',
      state: 'VALID',
      label: '有效',
      tone: 'success',
      validText: 'true',
      expiresMode: 'iso',
      registrationStatus: 'REGISTERED',
      storedState: 'VALID',
      digestPresent: true,
      expiresAt: plusDay,
      note: 'expiry is outside the 7200s renewAhead window, so the server projects VALID',
    },
    {
      key: 'expiring',
      state: 'EXPIRING',
      label: '即将过期（仍有效）',
      tone: 'warning',
      validText: 'true',
      expiresMode: 'iso',
      registrationStatus: 'REGISTERED',
      storedState: 'VALID',
      digestPresent: true,
      expiresAt: plusNinetyMin,
      note: 'stored canonical is VALID; 90min remaining is inside renewAhead, so the server projects EXPIRING',
    },
    {
      key: 'expired',
      state: 'EXPIRED',
      label: '已过期',
      tone: 'danger',
      validText: 'false',
      expiresMode: 'iso',
      registrationStatus: 'REGISTERED',
      storedState: 'VALID',
      digestPresent: true,
      expiresAt: minusHour,
      note: 'digest is non-empty and expiresAt is in the past; must not render as valid/green',
    },
    {
      key: 'unknown',
      state: 'UNKNOWN',
      label: '未知（不显示有效）',
      tone: 'warning',
      validText: 'false',
      expiresMode: 'iso',
      registrationStatus: 'REGISTERED',
      storedState: 'UNKNOWN',
      digestPresent: true,
      expiresAt: plusDay,
      note: 'canonical UNKNOWN short-circuits; a future expiry and a digest must not be shown as valid',
    },
    {
      key: 'revoked-security',
      state: 'REVOKED',
      label: '已吊销/安全失效',
      tone: 'danger',
      validText: 'false',
      expiresMode: 'iso',
      registrationStatus: 'REGISTERED',
      storedState: 'INVALID_SECURITY',
      digestPresent: true,
      expiresAt: plusDay,
      note: 'INVALID_SECURITY projects to REVOKED even though expiry is still in the future',
    },
    {
      key: 'revoked-registration',
      state: 'REVOKED',
      label: '已吊销/安全失效',
      tone: 'danger',
      validText: 'false',
      expiresMode: 'iso',
      registrationStatus: 'REVOKED',
      storedState: 'VALID',
      digestPresent: true,
      expiresAt: plusDay,
      note: 'registration_status=REVOKED outranks a still-valid proof; registrationStatus stays REVOKED',
    },
    {
      key: 'missing',
      state: null,
      label: '未记录',
      tone: 'neutral',
      validText: 'false',
      expiresMode: 'unrecorded',
      registrationStatus: 'REGISTERED',
      storedState: 'MISSING',
      digestPresent: false,
      expiresAt: null,
      note: 'no digest and no expiry; item-153 state is null and the UI says 未记录',
    },
    {
      key: 'suspended',
      state: 'VALID',
      label: '有效',
      tone: 'success',
      validText: 'true',
      expiresMode: 'iso',
      registrationStatus: 'SUSPENDED',
      storedState: 'VALID',
      digestPresent: true,
      expiresAt: plusDay,
      note: 'SUSPENDED is not mapped to REVOKED; registrationStatus is shown on its own',
    },
    {
      key: 'legacy',
      state: 'VALID',
      label: '有效',
      tone: 'success',
      validText: 'true',
      expiresMode: 'iso',
      registrationStatus: 'REGISTERED',
      storedState: 'VALID',
      digestPresent: true,
      expiresAt: plusDay,
      note: 'real server DTO includes attestation; the browser stub deletes that field on this session id only',
      uiMode: 'stripped-detail',
    },
  ];
  return base.map((spec) => ({
    key: spec.key,
    sessionId: `ses.lab.attest.${spec.key}`,
    resourceId: `dshres.lab.attest.${spec.key}`,
    instanceId: `dsh.lab.attest.${spec.key}`,
    manifestId: `sm.attest.${spec.key}`,
    leaseId: `lease.attest.${spec.key}`,
    registrationStatus: spec.registrationStatus,
    storedState: spec.storedState,
    digest: spec.digestPresent ? digest(spec.key) : null,
    expiresAt: spec.expiresAt,
    uiMode: spec.uiMode ?? 'server',
    server: expectView(spec),
    note: spec.note,
  }));
}

async function q(client, text, params = []) {
  try {
    return await client.query(text, params);
  } catch (error) {
    throw new Error(`${error.message}\nSQL: ${text.slice(0, 300)}`);
  }
}

async function main() {
  const statePath = resolve(labTmp, 'state.json');
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  if (state.authDisabled !== false || state.notWeComSso !== true || state.notProduction !== true) {
    throw new Error('refusing to seed a lab that is not the synthetic local human session');
  }
  assertLocalDatabaseUrl(state.databaseUrl);
  const client = new Client({ connectionString: state.databaseUrl });
  await client.connect();
  try {
    await q(client, `DELETE FROM market_ready_evidence WHERE session_id LIKE 'ses.lab.attest.%'`);
    await q(client, `DELETE FROM market_lease WHERE session_id LIKE 'ses.lab.attest.%'`);
    await q(client, `DELETE FROM market_session_manifest WHERE session_id LIKE 'ses.lab.attest.%'`);
    await q(client, `DELETE FROM market_session WHERE session_id LIKE 'ses.lab.attest.%'`);
    await q(client, `DELETE FROM flt_dsh_resource WHERE resource_id LIKE 'dshres.lab.attest.%'`);
    await q(client, `DELETE FROM runtime_instance WHERE id LIKE 'dsh.lab.attest.%'`);

    const nowMs = Date.now();
    const cases = buildCases(nowMs);
    const future = new Date(nowMs + 24 * 3600 * 1000);
    for (const row of cases) {
      await q(client, `INSERT INTO runtime_instance
        (id, node_id, runtime_type, runtime_version, desired_release_id, observed_artifact_id, observed_digest, status, accept_new_tasks, last_heartbeat)
        VALUES ($1,$2,'dsh','lab',$3,$4,$5,'ready',true,now())`, [
        row.instanceId, NODE_ID, RELEASE_ID, ARTIFACT_ID, digest(`${row.key}-runtime`),
      ]);
      await q(client, `INSERT INTO flt_dsh_resource
        (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status, tenant_binding,
         node_public_key, attestation_digest, attestation_state, attested_at, attestation_expires_at,
         certificate_fingerprint, last_seen, last_heartbeat_at)
        VALUES ($1,$2,$3,$4,$5,$6,$2,'lab-public-key',$7,$8,now(),$9,$10,now(),now())`, [
        row.resourceId, TENANT, NODE_ID, row.instanceId, `Lab attest ${row.key}`, row.registrationStatus,
        row.digest, row.storedState, row.expiresAt, state.fingerprint,
      ]);
      const manifestDigest = digest(`${row.key}-manifest`);
      const createdAt = new Date(nowMs);
      await q(client, `INSERT INTO market_session
        (session_id, tenant_id, status, principal_user_id, org_position_id, listing_id, grant_id, release_id,
         release_manifest_id, release_manifest_digest, resolved_version, runtime_requirements, resource_id,
         resource_tenant_id, attestation_digest, purpose, idempotency_key, create_request_digest,
         session_manifest_id, manifest_digest, lease_id, revocation_epoch, created_at, updated_at, expires_at)
        VALUES ($1,$2,'READY',$3,'pos.lab','listing.lab',$4,$5,'rm.lab',$6,'{"releaseId":"rel.lab.1"}'::jsonb,'{}'::jsonb,$7,
         $2,$8,'p11-145-153 lab fixture',$9,$10,$11,$12,$13,1,$14,$14,$15)`, [
        row.sessionId, TENANT, ADMIN_ID, GRANT_ID, RELEASE_ID, digest(`${row.key}-release`), row.resourceId,
        row.digest ?? digest(`${row.key}-pin`), `idem.${row.sessionId}`, digest(`${row.key}-create`),
        row.manifestId, manifestDigest, row.leaseId, createdAt, future,
      ]);
      await q(client, `INSERT INTO market_lease
        (lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce, status,
         revocation_epoch, ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease)
        VALUES ($1,$2,$3,$4,$5,1,$6,'ACTIVE',1,300,now(),$7,now(),'key.lab',$8::jsonb)`, [
        row.leaseId, TENANT, row.sessionId, manifestDigest, row.resourceId, LAB_NONCE, future,
        JSON.stringify({ leaseId: row.leaseId, nonce: LAB_NONCE, sequence: 1, fixture: true }),
      ]);
      const manifestBody = {
        schemaVersion: 'eaagp.session-manifest/v1',
        sessionId: row.sessionId,
        tenantId: TENANT,
        fixture: true,
        lease: { leaseId: row.leaseId, nonce: LAB_NONCE, sequence: 1 },
        contentDigest: manifestDigest,
      };
      await q(client, `INSERT INTO market_session_manifest
        (session_manifest_id, tenant_id, session_id, digest, schema_version, status, manifest, signing_key_id, issued_at)
        VALUES ($1,$2,$3,$4,'eaagp.session-manifest/v1','ACTIVE',$5::jsonb,'key.lab',now())`, [
        row.manifestId, TENANT, row.sessionId, manifestDigest, JSON.stringify(manifestBody),
      ]);
      const loaded = [{ type: 'SKILL', ref: 'skill.lab', version: '1.0.0', status: 'LOADED', materialized: true, contentDigest: digest(`${row.key}-skill`) }];
      const payload = {
        schemaVersion: 'eaagp.ready-evidence/v1',
        sessionId: row.sessionId,
        loaded,
        degraded: [],
        failures: [],
        result: 'READY',
        loadReport: { status: 'READY', loaded, degraded: [], failures: [] },
      };
      await q(client, `INSERT INTO market_ready_evidence
        (evidence_row_id, tenant_id, session_id, session_manifest_id, session_manifest_digest, lease_id, nonce,
         idempotency_key, request_digest, evidence_digest, status, declared_result, computed_result, error_code,
         steps, evidence, received_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'READY','READY','READY',NULL,'[]'::jsonb,$11::jsonb,now())`, [
        `mrev.${row.sessionId}`, TENANT, row.sessionId, row.manifestId, manifestDigest, row.leaseId, LAB_NONCE,
        `idem.ready.${row.sessionId}`, digest(`${row.key}-ready-req`), digest(`${row.key}-ready-ev`),
        JSON.stringify(payload),
      ]);
      row.manifestDigest = manifestDigest;
    }
    const fixture = {
      label: 'local-lab',
      syntheticHumanSession: true,
      notWeComSso: true,
      notProduction: true,
      authDisabled: false,
      renewAheadSeconds: RENEW_AHEAD_SECONDS,
      renewAheadSource: 'FLT_ATTESTATION_RENEW_AHEAD_SECONDS unset; product default 7200',
      seededAt: new Date(nowMs).toISOString(),
      tenantId: TENANT,
      cases: cases.map((row) => ({
        key: row.key,
        sessionId: row.sessionId,
        resourceId: row.resourceId,
        instanceId: row.instanceId,
        registrationStatus: row.registrationStatus,
        storedState: row.storedState,
        digestPresent: row.server.digestPresent,
        expiresAt: row.expiresAt,
        uiMode: row.uiMode,
        server: row.server,
        note: row.note,
      })),
    };
    mkdirSync(resolve(evidenceRoot, 'fixtures'), { recursive: true });
    writeFileSync(resolve(evidenceRoot, 'fixtures', 'cases.json'), `${JSON.stringify(fixture, null, 2)}\n`);
    console.log(`SEEDED ${cases.length} attestation sessions`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
