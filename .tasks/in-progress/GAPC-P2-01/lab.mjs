// GAPC-P2-01 local LAB driver. Not a product path and not an admission claim.
// Identity rows are inserted because WeCom is the only human provisioning route.
// Published Release rows match the P0-02 minimum the read model accepts; RolePackage,
// Listing submit, Grant, and Application then go through HTTP so P0-01..P0-04 decide.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import pg from '../../../governance/node_modules/pg/lib/index.js';

const { Client } = pg;
import { issueToken } from '../../../governance/src/auth-tokens.ts';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://mfg:mfg@127.0.0.1:55432/mfg_gapc_p2';
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:7175';
const TENANT = 'tenant-lab';
const POSITION = 'pos.lab.analyst';
const SKILL_ID = 'skill.gapc.p2';
const SKILL_VERSION = '1.0.0';
const SKILL_RELEASE = `${SKILL_ID}@${SKILL_VERSION}`;
const ONTOLOGY_ASSET = 'ontology.gapc.p2';
const ONTOLOGY_RELEASE = 'assetv_gapc_p2_ontology_1';
const ROLE_ID = 'role.gapc.p2';
const COMPILED = { toolRefs: [] };
const CLOSURE = { tools: [], note: 'gapc-p2-lab' };

function canonicalJson(value) {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map((item) => (item === undefined ? null : normalize(item)));
    if (input && typeof input === 'object') {
      return Object.fromEntries(Object.keys(input).sort().flatMap((key) => (input[key] === undefined ? [] : [[key, normalize(input[key])]])));
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}
function digestContent(payload) {
  return `sha256:${createHash('sha256').update(canonicalJson(payload)).digest('hex')}`;
}

const ONTOLOGY_DIGEST = digestContent(COMPILED);
const SKILL_DIGEST = digestContent({ lab: 'gapc-p2-skill', version: SKILL_VERSION });
const SOURCE_DIGEST = digestContent({ source: ONTOLOGY_RELEASE });

const USERS = [
  ['u.lab.admin', 'LAB Admin', ['admin']],
  ['u.lab.approver1', 'LAB Approver 1', ['mkt-listing-reviewer', 'mkt-grant-approver']],
  ['u.lab.approver2', 'LAB Approver 2', ['mkt-listing-reviewer', 'mkt-grant-approver']],
  ['u.lab.member', 'LAB Member', []],
];

export function tokenFor(userId) {
  return issueToken(userId);
}

async function seed() {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO tenants (id, code, name, status) VALUES ($1,$1,'GAPC P2 LAB','active') ON CONFLICT (id) DO NOTHING`,
      [TENANT],
    );
    for (const [id, name] of USERS) {
      await client.query(
        `INSERT INTO users (id, name, status) VALUES ($1,$2,'active') ON CONFLICT (id) DO UPDATE SET status='active', name=EXCLUDED.name`,
        [id, name],
      );
      await client.query(
        `INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ($1,$2,true) ON CONFLICT (user_id, tenant_id) DO UPDATE SET is_default=true`,
        [id, TENANT],
      );
    }
    await client.query(`DELETE FROM role_assignment WHERE user_id LIKE 'u.lab.%'`);
    for (const [id, , roles] of USERS) {
      for (const role of roles) {
        await client.query(
          `INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ($1,$2,$3)`,
          [id, role, TENANT],
        );
      }
    }
    await client.query(
      `INSERT INTO market_org_position_projection (position_id, tenant_id, status, display_name, position_version, position_digest, source)
       VALUES ($1,$2,'ACTIVE','LAB analyst','1',$3,'SEC')
       ON CONFLICT (position_id) DO UPDATE SET status='ACTIVE', tenant_id=EXCLUDED.tenant_id`,
      [POSITION, TENANT, digestContent({ position: POSITION })],
    );
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
       VALUES ($1,'Skill','LAB skill','u.lab.admin',$3,'active','skill','skill'),
              ($2,'Ontology','LAB ontology','u.lab.admin',$3,'active','ontology','ontology')
       ON CONFLICT (id) DO NOTHING`,
      [SKILL_ID, ONTOLOGY_ASSET, TENANT],
    );
    await client.query(
      `INSERT INTO asset_version
         (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
       VALUES ($1,$2,$3,$4,'{}','[]','{}','passed','u.lab.admin','ACTIVE','PUBLISHED','apr.lab.skill','skill')
       ON CONFLICT (id) DO NOTHING`,
      [SKILL_RELEASE, SKILL_ID, SKILL_VERSION, SKILL_DIGEST],
    );
    await client.query(
      `INSERT INTO asset_version
         (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
       VALUES ($1,$2,'0.1.0',$3,$3,'{}','[]','{}','passed','u.lab.admin','ACTIVE','PUBLISHED','apr.lab.ontology','ontology')
       ON CONFLICT (id) DO NOTHING`,
      [ONTOLOGY_RELEASE, ONTOLOGY_ASSET, ONTOLOGY_DIGEST],
    );
    await client.query(
      `INSERT INTO ontology_spec
         (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
       VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,$5::jsonb,$6::jsonb,'[]'::jsonb)
       ON CONFLICT (asset_version_id) DO NOTHING`,
      [ONTOLOGY_RELEASE, TENANT, SOURCE_DIGEST, ONTOLOGY_DIGEST, JSON.stringify(COMPILED), JSON.stringify(CLOSURE)],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
  const out = {
    tenant: TENANT,
    position: POSITION,
    skillRelease: SKILL_RELEASE,
    skillDigest: SKILL_DIGEST,
    ontologyRelease: ONTOLOGY_RELEASE,
    ontologyDigest: ONTOLOGY_DIGEST,
    users: USERS.map(([id, , roles]) => ({ id, roles })),
  };
  writeFileSync(new URL('./seed.json', import.meta.url), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

async function call(userId, method, path, body, extraHeaders = {}) {
  const headers = { authorization: `Bearer ${tokenFor(userId)}`, ...extraHeaders };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, json };
}

function expect(step, result, statuses) {
  if (!statuses.includes(result.status)) {
    throw new Error(`${step} HTTP ${result.status} ${JSON.stringify(result.json).slice(0, 800)}`);
  }
  console.log(`OK ${step} HTTP ${result.status}`);
  return result;
}

async function decide(approvalId, payloadHash, userId) {
  const nonce = expect('nonce', await call(userId, 'POST', `/api/v1/approvals/${approvalId}/decision-nonce`), [200]);
  return expect('decide', await call(userId, 'POST', `/api/v1/approvals/${approvalId}/decide`, {
    decision: 'APPROVE',
    expectedPayloadHash: payloadHash,
    nonce: nonce.json.nonce,
  }), [200]);
}

async function drive() {
  const evidence = { base: BASE, steps: [] };
  const note = (name, result) => {
    evidence.steps.push({ name, status: result.status, body: result.json });
    return result;
  };
  const wecom = await fetch(`${BASE}/auth/wecom/login`, { redirect: 'manual' });
  const wecomText = await wecom.text();
  evidence.wecomLogin = { status: wecom.status, body: wecomText.slice(0, 300) };
  console.log(`wecom login HTTP ${wecom.status} ${wecomText.slice(0, 180)}`);

  const role = expect('create role', note('create role', await call('u.lab.admin', 'POST', '/api/v1/roles', {
    id: ROLE_ID, name: 'GAPC P2 LAB', tenantId: TENANT,
  })), [200, 409]);
  const packaged = expect('create package', note('create package', await call('u.lab.admin', 'POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    assets: {
      skills: [{ assetId: SKILL_ID, versionId: SKILL_RELEASE }],
      tools: [],
      knowledge: [],
      contexts: [],
      ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: ONTOLOGY_RELEASE }],
    },
    policies: {},
    evaluation: {},
  })), [200]);
  const packageId = packaged.json.id;
  const packageDigest = packaged.json.content_digest;
  const listing = expect('create listing', note('create listing', await call('u.lab.admin', 'POST', '/api/v1/market/listings', {
    title: 'GAPC P2 LAB',
    summary: 'lab reconciled listing',
    source: { rolePackageId: packageId, releaseId: SKILL_RELEASE },
    capabilityManifest: {
      skills: [{ skillId: SKILL_ID, version: SKILL_VERSION, contentDigest: SKILL_DIGEST }],
      tools: [],
      contexts: [],
      dataScopes: ['QMS-READ'],
    },
    dataScopes: ['QMS-READ'],
  })), [201]);
  const listingId = listing.json.listingId;
  const draftDigest = listing.json.currentRevision?.revisionDigest;
  const submitted = expect('submit listing', note('submit listing', await call('u.lab.admin', 'POST', `/api/v1/market/listings/${listingId}/revisions/lrev_001/submit`, {
    expectedRevisionDigest: draftDigest,
  })), [202]);
  const listingApproval = submitted.json.currentRevision?.approvalId ?? submitted.json.approvalId;
  const listingHash = submitted.json.currentRevision?.payloadHash ?? submitted.json.payloadHash;
  evidence.listingApproval = { listingApproval, listingHash, authorityReconciled: submitted.json.currentRevision?.authorityReconciled ?? submitted.json.authorityReconciled };
  await decide(listingApproval, listingHash, 'u.lab.approver1');
  await decide(listingApproval, listingHash, 'u.lab.approver2');
  const published = expect('publish listing', note('publish listing', await call('u.lab.admin', 'POST', `/api/v1/market/listings/${listingId}/publish`, {})), [200]);
  evidence.published = {
    listingId,
    status: published.json.status,
    revisionNo: published.json.currentRevisionNo ?? published.json.currentRevision?.revisionNo,
    packageId,
    packageDigest,
    releaseId: SKILL_RELEASE,
  };
  writeFileSync(new URL('./http-prelude.json', import.meta.url), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence.published, null, 2));
}

const direct = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const phase = process.argv[2] ?? 'seed';
  if (phase === 'seed') await seed();
  else if (phase === 'drive') await drive();
  else if (phase === 'token') console.log(tokenFor(process.argv[3] ?? 'u.lab.admin'));
  else throw new Error(`unknown phase ${phase}`);
}
