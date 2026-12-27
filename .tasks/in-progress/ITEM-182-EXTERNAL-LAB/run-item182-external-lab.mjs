// DRAFT ONLY - NOT RUN in the drafting task.
// item 182 external LAB acceptance-matrix runner (isolated LAB182 only; NOT production).
//
// SAFETY:
//   - Default mode is preflight-only (dry-run). Nothing is executed against the LAB stack.
//   - Execution requires BOTH `--i-understand-lab-only` AND env `LAB182_CONFIRM=LAB-ONLY-182`,
//     plus a passing preflight. It refuses to touch 10.0.6.185/production.
//   - Reuses node-agent/transport.mjs + node-agent/rit.mjs for real RIT over real mTLS and MCP calls.
//   - Never prints or persists tokens/passwords/private keys/nonces/cookies; evidence is redacted.
//   - ERP write tool erp.update_work_order_status is NEVER invoked; the script only asserts that
//     it has no allow policy and the write backend fails closed (zero external writes).
//
// Run (future window only):
//   node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs --env-file .../.env.lab182
//   LAB182_CONFIRM=LAB-ONLY-182 node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/run-item182-external-lab.mjs \
//     --env-file .../.env.lab182 --evidence-dir "$LAB_EVIDENCE_DIR" --i-understand-lab-only
//
// Exit contract:
//   - preflight-only/dry-run: runStatus NOT RUN (not a matrix PASS). Exit 0 when preflight passes, else 1.
//   - missing confirm phrase: exit 2. Bad evidence dir / usage: exit 2. Contract refusal: exit 1.
//   - completed matrix: exit 0 only when there is at least one PASS and every verdict is PASS or an
//     explicit NOT RUN gap. Any FAIL, ABORTED, or other verdict exits 1 with runStatus
//     EXECUTED_LAB_ONLY_FAIL. Explicit NOT RUN stays NOT RUN and is not rewritten to PASS.
//   - thrown ABORT before the matrix finishes: exit 1, runStatus ABORTED.
// NOT RUN: this file is a DRAFT for A/C review. Unit tests cover the exit helper; the LAB matrix is not executed here.

import { createHmac, createHash, randomBytes, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import https from 'node:https';

import {
  runPreflight,
  parseEnvFile,
  stripComments,
  REPO_ROOT,
  REQUIRED_NODE_ID,
  isColonFingerprint,
  certificateFingerprintColon,
  isUnderTempLabDir,
  isForbiddenProductionPath,
  isInside,
} from './preflight-item182.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const LABEL = Object.freeze({
  draft: true,
  environment: 'lab',
  labId: 'LAB182',
  notProduction: true,
  notAdmission: true,
  notM4Pass: true,
  notItem182Verified: true,
  evidenceScope: 'LAB/integration only',
});
const CONFIRM_ENV = 'LAB182_CONFIRM';
const CONFIRM_VALUE = 'LAB-ONLY-182';
const HARD_DENY_HOSTS = Object.freeze(['10.0.6.185']);
const QMS_TOOL_ID = 'tool.qms.search_quality_records';
const QMS_TOOL_NAME = 'qms.search_quality_records';
const QMS_PERMISSION_REF = 'qms.tool.invoke';
const QMS_MCP_PATH = '/api/v1/integrations/qms/mcp';
const ERP_MCP_PATH = '/api/v1/integrations/erp/mcp';
const ERP_TOOL_ACTION = 'erp.tool.invoke';
const QMS_LIFECYCLE = ['FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED'];

// Caddy client_auth enables strict SNI-Host. Clients must use a SAN name.
// localhost matches DNS:localhost. An IP literal sends no SNI and gets HTTP 421.
export const LAB_CADDY_CLIENT_HOST = 'localhost';

export function labCaddyOrigin(env) {
  const port = Number(env?.LAB_CADDY_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('LAB_CADDY_PORT must be an integer port');
  }
  const host = String(env?.LAB_CADDY_HOST ?? LAB_CADDY_CLIENT_HOST).trim().toLowerCase();
  if (host !== LAB_CADDY_CLIENT_HOST) {
    throw new Error('LAB_CADDY_HOST must be localhost so TLS SNI matches the server certificate SAN');
  }
  return `https://${host}:${port}`;
}

/* ==================== generic helpers ==================== */

function parseArgs(argv) {
  const args = { envFile: null, evidenceDir: null, execute: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];
    if (token === '--env-file' && next) { args.envFile = next; i += 1; }
    else if (token === '--evidence-dir' && next) { args.evidenceDir = next; i += 1; }
    else if (token === '--i-understand-lab-only') args.execute = true;
    else if (token === '--preflight-only') args.execute = false;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

function canonicalJson(value) {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map((item) => (item === undefined ? null : normalize(item)));
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input).sort().flatMap((key) => (input[key] === undefined ? [] : [[key, normalize(input[key])]])),
      );
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

function digestContent(value) {
  return `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`;
}

function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function redactString(input) {
  let text = String(input ?? '');
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  text = text.replace(/\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_TOKEN]');
  text = text.replace(/\beyJ[A-Za-z0-9._-]{20,}\b/g, '[REDACTED_TOKEN]');
  if (text.length > 2000) text = `${text.slice(0, 2000)}…[truncated ${text.length}]`;
  return text;
}

export function redact(value, key = '') {
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [childKey, child] of Object.entries(value)) {
      if (/token|secret|password|passwd|private|authorization|cookie|nonce/i.test(childKey)) {
        out[childKey] = '[REDACTED]';
        continue;
      }
      out[childKey] = redact(child, childKey);
    }
    return out;
  }
  if (typeof value === 'string') {
    if (/token|secret|password|passwd|private|authorization|cookie|nonce/i.test(key) && value) return '[REDACTED]';
    return redactString(value);
  }
  return value;
}

function summarizeJsonRpc(response, { maxDepth = 4 } = {}) {
  const body = response?.json ?? null;
  const result = body?.result ?? null;
  const structured = result?.structuredContent ?? null;
  const error = structured?.error ?? body?.error ?? null;
  const items = Array.isArray(structured?.items) ? structured.items : null;
  return redact({
    httpStatus: response?.status ?? null,
    jsonrpcId: body?.id ?? null,
    isError: typeof result?.isError === 'boolean' ? result.isError : null,
    errorCode: error?.code ?? null,
    errorMessage: error?.message ? redactString(error.message) : null,
    reasonCode: error?.details?.reasonCode ?? error?.data?.code ?? null,
    policyId: error?.details?.policyId ?? null,
    decisionId: error?.details?.decisionId ?? error?.details?.authorizationDecisionId ?? null,
    sessionDecision: error?.details?.sessionDecision ?? structured?.sessionDecision ?? null,
    adapterMode: structured?.adapterMode ?? structured?._meta?.adapterMode ?? error?.details?.adapterMode ?? null,
    fixture: structured?.fixture ?? structured?._meta?.fixture ?? null,
    itemCount: items ? items.length : (typeof structured?.total === 'number' ? structured.total : null),
    structuredKeys: structured ? Object.keys(structured).sort() : [],
    bodyDigest: digestContent(body ?? null),
    responseBytes: String(response?.text ?? '').length,
  });
}

const RUNTIME_ACTOR_SIX_FIELDS = Object.freeze(['runtimeIdentity', 'tenantId', 'sessionId', 'taskId', 'grantId', 'delegatedBy']);

function hasCompleteRuntimeActor(decisionRow) {
  const actor = decisionRow?.environment?.runtimeActor;
  return Boolean(actor)
    && typeof actor === 'object'
    && RUNTIME_ACTOR_SIX_FIELDS.every((field) => Object.prototype.hasOwnProperty.call(actor, field));
}

function issueHumanToken(userId, jwtSecret, ttlSeconds = 1800) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: userId,
    iat: now,
    nbf: now,
    exp: now + ttlSeconds,
    iss: 'mfg-governance',
    aud: 'mfg-console',
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', jwtSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function decodeRitClaims(token) {
  try {
    const [headerPart, payloadPart] = token.split('.');
    const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    return {
      alg: header.alg ?? null,
      kid: header.kid ?? null,
      sub: payload.sub ?? null,
      aud: payload.aud ?? null,
      kind: payload.kind ?? null,
      tenantId: payload.tenantId ?? null,
      nodeId: payload.nodeId ?? null,
      resourceId: payload.resourceId ?? null,
      scope: payload.scope ?? [],
      revocationEpoch: payload.revocationEpoch ?? null,
      iat: payload.iat ?? null,
      exp: payload.exp ?? null,
      jti: payload.jti ?? null,
    };
  } catch {
    return null;
  }
}

function httpsRequest(url, { method = 'GET', headers = {}, body, mtls = {}, timeoutMs = 90_000 } = {}) {
  const parsed = new URL(url);
  if (HARD_DENY_HOSTS.includes(parsed.hostname)) {
    return Promise.reject(new Error(`refusing forbidden production host ${parsed.hostname}`));
  }
  if (isIP(parsed.hostname)) {
    return Promise.reject(new Error('LAB control-plane URL must use SAN name localhost; an IP literal sends no SNI and Caddy returns HTTP 421'));
  }
  return new Promise((resolveReq, rejectReq) => {
    const req = https.request(parsed, { method, headers, timeout: timeoutMs, ...mtls }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on('error', rejectReq);
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        resolveReq({ status: res.statusCode ?? 0, headers: res.headers, text, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('lab request timeout')));
    req.on('error', rejectReq);
    if (body !== undefined && body !== null) {
      const payload = typeof body === 'string' ? body : JSON.stringify(body);
      req.setHeader('content-type', 'application/json');
      req.write(payload);
    }
    req.end();
  });
}

function loadEnvFileOrThrow(envFile) {
  if (!envFile || !existsSync(envFile)) throw new Error('LAB env file is required');
  return parseEnvFile(readFileSync(envFile, 'utf8'));
}

/* ==================== evidence result collector ==================== */

function createRecorder(evidenceDir) {
  const results = [];
  const timeline = [];
  const addTimeline = (event, detail = null) => {
    timeline.push({ at: new Date().toISOString(), event, ...(detail ? { detail: redact(detail) } : {}) });
  };
  const record = (id, title, verdict, evidence = {}) => {
    const entry = {
      id,
      title,
      verdict,
      label: LABEL,
      recordedAt: new Date().toISOString(),
      ...redact(evidence),
    };
    results.push(entry);
    addTimeline(`case:${id}`, { verdict });
    return entry;
  };
  const write = (meta = {}) => {
    const summary = {
      schema: 'eaagp.item182.lab-run/v1',
      generatedAt: new Date().toISOString(),
      label: LABEL,
      runStatus: meta.runStatus ?? 'NOT RUN',
      draft: true,
      ...redact(meta),
      counts: {
        pass: results.filter((item) => item.verdict === 'PASS').length,
        fail: results.filter((item) => item.verdict === 'FAIL').length,
        notRun: results.filter((item) => item.verdict === 'NOT RUN').length,
      },
      timeline,
      results,
      notRun: meta.notRun ?? [],
      evidenceRedaction: {
        policy: 'no token/cookie/private key/real nonce/password/secret value; cert fingerprints truncated; no business rows retained',
        redactedFields: ['authorization', 'cookie', 'token', 'secret', 'password', 'privateKey', 'nonce'],
      },
      claims: {
        notProductionAcceptance: true,
        notAdmission: true,
        notM4Pass: true,
        notItem182Verified: true,
      },
    };
    mkdirSync(evidenceDir, { recursive: true });
    const jsonPath = join(evidenceDir, 'results.json');
    writeFileSync(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    writeFileSync(join(evidenceDir, 'report.md'), renderReport(summary), 'utf8');
    return { summary, jsonPath, reportPath: join(evidenceDir, 'report.md') };
  };
  return { results, timeline, addTimeline, record, write };
}

function renderReport(summary) {
  const lines = [
    '# item 182 External LAB Acceptance Report (DRAFT / LAB only)',
    '',
    `- runStatus: **${summary.runStatus}**`,
    `- label: environment=lab, labId=LAB182, notProduction=true, notAdmission=true, notM4Pass=true, notItem182Verified=true`,
    `- generatedAt: ${summary.generatedAt}`,
    `- counts: PASS ${summary.counts.pass} / FAIL ${summary.counts.fail} / NOT RUN ${summary.counts.notRun}`,
    '',
    '| id | verdict | title |',
    '|---|---|---|',
    ...summary.results.map((item) => `| ${item.id} | ${item.verdict} | ${String(item.title).replace(/\|/g, '/')} |`),
    '',
    '## NOT RUN',
    '',
    ...(summary.notRun.length ? summary.notRun.map((item) => `- ${item}`) : ['- (none listed; see per-case NOT RUN verdicts)']),
    '',
    '## Boundary',
    '',
    '- LAB/integration evidence only; NOT production acceptance, NOT M4 PASS, NOT admission, NOT item182 verified.',
    '- Redacted results: see `results.json`; no token/cookie/private key/real nonce/password/secret values.',
    '- Production read-only baseline pre/mid/post is NOT RUN by this runner; use `baseline-prod-readonly.mjs` per the README.',
    '- Mapped-but-NOT-RUN by this draft runner: QMS P2 runtimeActor six fields under image 830ec81c, literal ToolGrant, N8 503 mapping (RUN vs B), N9 N-2/N-3 lease fault injection, N6 node-cached old-ALLOW replay, N6b old-epoch Decision 409 fault injection, full DSH task execution.',
    '- Teardown/cleanup and Owner/A-C review are still required; do not close item 182 from this draft runner alone.',
    '',
  ];
  return lines.join('\n');
}

/* ==================== DB helpers ==================== */

function ensurePgAvailable() {
  const require = createRequire(join(REPO_ROOT, 'governance', 'package.json'));
  const { Client } = require('pg');
  return Client;
}

function buildLabDbConfig(env) {
  return {
    host: '127.0.0.1',
    port: Number(env.LAB_PG_PORT),
    user: String(env.LAB_PG_USER || 'mfg'),
    password: String(env.LAB_PG_PASSWORD),
    database: String(env.LAB_PG_DB_NAME),
    connectionTimeoutMillis: 10_000,
  };
}

function makeSql(ctx) {
  return async (text, params = []) => {
    try {
      return await ctx.client.query(text, params);
    } catch (error) {
      const wrapped = new Error(`${error.code ?? 'DB_ERROR'}: ${String(error.message ?? '').slice(0, 240)}`);
      wrapped.code = error.code;
      throw wrapped;
    }
  };
}

/* ==================== LAB fixtures ==================== */

async function discoverQmsTool(q) {
  const { rows } = await q(
    `SELECT av.id, av.asset_id, av.version, av.content_digest, av.lifecycle_state, ad.tenant_id, ad.canonical_kind
       FROM asset_version av JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.asset_id = $1 AND av.lifecycle_state = ANY($2::text[])
      ORDER BY av.created_at DESC, av.version DESC LIMIT 1`,
    [QMS_TOOL_ID, QMS_LIFECYCLE],
  );
  const row = rows[0];
  if (!row) throw new Error('LAB182_QMS_TOOL_ASSET_MISSING (no consumable QMS tool asset in restored DB)');
  return {
    assetVersionId: String(row.id),
    assetId: String(row.asset_id),
    version: String(row.version),
    contentDigest: String(row.content_digest),
    lifecycleState: String(row.lifecycle_state),
    tenantId: String(row.tenant_id),
  };
}

async function ensureLabWorld(q, env, { runId, toolAsset, nodeFingerprint }) {
  const nodeId = String(env.LAB_NODE_ID || REQUIRED_NODE_ID);
  if (nodeId !== REQUIRED_NODE_ID) throw new Error(`LAB node id must be ${REQUIRED_NODE_ID}`);
  const tenantId = toolAsset.tenantId;
  const adminUser = `u.lab182.${runId}`;
  const position = `pos.lab182.${runId}`;
  const resourceId = String(env.LAB_NODE_RESOURCE_ID || `dshres.lab182.${nodeId}`);
  const instanceId = String(env.LAB_NODE_INSTANCE_ID || `dsh.lab182.${nodeId}`);
  const prefix = `lab182.${runId}`;

  await q(`INSERT INTO tenants (id, code, name, status) VALUES ($1,$1,$1,'active') ON CONFLICT (id) DO NOTHING`, [tenantId]);
  await q(`INSERT INTO users (id, name, status) VALUES ($1,'LAB182 admin','active') ON CONFLICT (id) DO NOTHING`, [adminUser]);
  await q(`INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ($1,$2,true) ON CONFLICT DO NOTHING`, [adminUser, tenantId]);
  await q(`INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ($1,'admin',$2) ON CONFLICT DO NOTHING`, [adminUser, tenantId]);

  // Pre-enroll node.lab.182 in the isolated DB with the LAB client cert fingerprint. No enrollment token.
  const nodeRes = await q(
    `INSERT INTO node (id, name, tenant_id, status, certificate_fingerprint, enrollment_status, revocation_epoch, last_seen)
     VALUES ($1,$2,$3,'active',$4,'enrolled',1,now())
     ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, tenant_id=EXCLUDED.tenant_id, status='active',
       certificate_fingerprint=EXCLUDED.certificate_fingerprint, enrollment_status='enrolled',
       revocation_epoch=1, last_seen=now()
     RETURNING id, tenant_id, revocation_epoch, certificate_fingerprint`,
    [nodeId, nodeId, tenantId, nodeFingerprint],
  );

  await q(
    `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks, last_heartbeat)
     VALUES ($1,$2,'ready',true,now())
     ON CONFLICT (id) DO UPDATE SET node_id=EXCLUDED.node_id, status='ready', accept_new_tasks=true, last_heartbeat=now()`,
    [instanceId, nodeId],
  );
  await q(
    `INSERT INTO flt_dsh_resource
       (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status, tenant_binding,
        node_public_key, attestation_digest, attested_at, attestation_expires_at, attestation_version, attestation_state,
        certificate_fingerprint, last_seen, last_heartbeat_at)
     VALUES ($1,$2,$3,$4,'LAB182 isolated resource','REGISTERED',$2,'lab182-node-key',$5,now(),now() + interval '1 day',1,'VALID',$6,now(),now())
     ON CONFLICT (resource_id) DO UPDATE SET tenant_id=EXCLUDED.tenant_id, node_id=EXCLUDED.node_id,
       runtime_instance_id=EXCLUDED.runtime_instance_id, registration_status='REGISTERED', tenant_binding=EXCLUDED.tenant_binding,
       attestation_state='VALID', certificate_fingerprint=EXCLUDED.certificate_fingerprint, last_seen=now(), last_heartbeat_at=now()`,
    [resourceId, tenantId, nodeId, instanceId, `sha256:${'c'.repeat(64)}`, nodeFingerprint],
  );

  const roleId = `${prefix}.role`;
  const rolePackageId = `${prefix}.rp`;
  const artifactId = `${prefix}.ba`;
  const releaseId = `${prefix}.rel`;
  const releaseDigest = `sha256:${'b'.repeat(64)}`;
  await q(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,'LAB182 role',$2,'active') ON CONFLICT (id) DO NOTHING`,
    [roleId, tenantId],
  );
  await q(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies) VALUES ($1,$2,'1.0.0','{}'::jsonb,'{}'::jsonb) ON CONFLICT (id) DO NOTHING`,
    [rolePackageId, roleId],
  );
  await q(
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest) VALUES ($1,$2,'dsh','0.2.2-lab',$3) ON CONFLICT (id) DO NOTHING`,
    [artifactId, rolePackageId, releaseDigest],
  );
  await q(
    `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,'APPROVED') ON CONFLICT (id) DO NOTHING`,
    [releaseId, artifactId, releaseDigest],
  );

  // LAB-only node policies: read-only tools only. NO erp.update_work_order_status policy.
  const policySubject = `runtime:node:${nodeId}`;
  await q(`DELETE FROM policy WHERE subject=$1`, [policySubject]);
  const policyRows = [
    [policySubject, `qms-tool:${QMS_TOOL_NAME}`, QMS_PERMISSION_REF, null, 'allow'],
    [policySubject, 'erp-tool:erp.query_work_order', ERP_TOOL_ACTION, null, 'allow'],
    [policySubject, 'erp-tool:erp.query_work_order_materials', ERP_TOOL_ACTION, null, 'allow'],
    [policySubject, 'erp-tool:erp.query_inventory_availability', ERP_TOOL_ACTION, null, 'allow'],
    [policySubject, 'erp-tool:eaagp.check_kitting', ERP_TOOL_ACTION, null, 'allow'],
  ];
  for (const row of policyRows) {
    await q(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,$4,$5)`,
      row,
    );
  }

  return {
    runId,
    prefix,
    nodeId,
    tenantId,
    adminUser,
    position,
    resourceId,
    instanceId,
    roleId,
    rolePackageId,
    artifactId,
    releaseId,
    releaseDigest,
    toolAsset,
    nodeRow: nodeRes.rows[0],
  };
}

async function seedCaseFixture(q, world, caseKey, opts = {}) {
  const suffix = `${world.prefix}.${caseKey}`;
  const grantId = `${suffix}.grant`;
  const sessionId = `${suffix}.ses`;
  const leaseId = `${suffix}.lease`;
  const manifestId = `${suffix}.sm`;
  const assignmentId = `${suffix}.asg`;
  const runId = `${suffix}.run`;
  const position = opts.grantPosition ?? world.position;
  const sessionPosition = opts.sessionPosition ?? world.position;
  const tenantId = opts.tenantId ?? world.tenantId;
  const status = opts.grantStatus ?? 'ACTIVE';
  const epoch = opts.grantEpoch ?? 1;
  const nodeEpoch = Number(opts.revocationEpoch ?? 1);
  const toolIds = [`${world.toolAsset.assetId}@${world.toolAsset.version}`];
  const allowedCapabilities = {
    skills: [],
    tools: toolIds,
    contexts: [],
    dataScopes: ['qms.quality.read'],
    knowledge: [],
  };
  const now = Date.now();
  const effectiveAt = new Date(now - 3600_000).toISOString();
  const expiresAt = new Date(now + (opts.grantExpiresInMs ?? 3600_000)).toISOString();
  await q(
    `INSERT INTO market_grant
       (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, revision_no, revision_digest,
        role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest,
        environment_constraints, requested_by, purpose, idempotency_key, create_request_digest, approval_id, approval_payload_hash,
        effective_at, expires_at, revoked_at, revoked_by, revoke_reason, revocation_epoch, revision)
     VALUES ($1,$2,$3,'ORG_POSITION',$4::jsonb,$5,$6,'1',$7,$8,$9,$10,$11,$12::jsonb,$13,'{}'::jsonb,'{}'::jsonb,
             'LAB182 isolated fixture',$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,1)`,
    [
      grantId, tenantId, status, JSON.stringify({ orgPositionIds: [position] }),
      `sha256:${'1'.repeat(64)}`, `${suffix}.listing`, `sha256:${'2'.repeat(64)}`,
      world.rolePackageId, `sha256:${'3'.repeat(64)}`, world.releaseId, world.releaseDigest,
      JSON.stringify(allowedCapabilities), `sha256:${'5'.repeat(64)}`,
      `${suffix}.idem`, `sha256:${'6'.repeat(64)}`, `${suffix}.approval`, `sha256:${'7'.repeat(64)}`,
      effectiveAt, expiresAt,
      status === 'REVOKED' ? new Date().toISOString() : null,
      status === 'REVOKED' ? 'lab182-fixture' : null,
      status === 'REVOKED' ? 'lab182 fixture revoked' : null,
      epoch,
    ],
  );
  await q(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest,
        state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest,
        tenant_id, subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ($1,$2,$3,$4,$5,$6,'ready',true,true,$7,1,$8,$4,$6,$9,'ORG_POSITION',$10,$11,$12,'ACTIVE',$8)`,
    [
      assignmentId, world.instanceId, world.roleId, world.releaseId, world.artifactId, world.releaseDigest,
      grantId, epoch, tenantId, position, `sha256:${'1'.repeat(64)}`, `sha256:${'8'.repeat(64)}`,
    ],
  );

  const manifest = {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: manifestId,
    sessionId,
    tenantId,
    principal: { userId: world.adminUser, orgPositionIds: [sessionPosition], subjectType: 'ORG_POSITION' },
    resource: { resourceId: world.resourceId, attestationDigest: `sha256:${'c'.repeat(64)}`, runtimeVersion: '0.2.2-lab' },
    revocationEpoch: nodeEpoch,
    entries: [{
      type: 'TOOL',
      ref: world.toolAsset.assetId,
      version: world.toolAsset.version,
      digest: world.toolAsset.contentDigest,
      delivery: 'GATEWAY',
      mandatory: true,
      metadata: { runtimeToolName: QMS_TOOL_NAME, namespace: 'qms', executionMode: 'gateway', riskClass: 'READ' },
    }],
    authorization: { grantId, allowedCapabilities },
  };
  const manifestDigest = digestContent(manifest);
  await q(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY',$3,$4,NULL,$5,$6,'rm.lab182',$7,'{}'::jsonb,'{}'::jsonb,
        $8,$2,$9,'LAB182 isolated fixture',$10,$11,$12,$13,$14,$15)`,
    [
      sessionId, tenantId, world.adminUser, sessionPosition, grantId, world.releaseId,
      `sha256:${'4'.repeat(64)}`, world.resourceId, `sha256:${'c'.repeat(64)}`,
      `idem.${sessionId}`, `sha256:${'6'.repeat(64)}`, manifestId, manifestDigest, leaseId, nodeEpoch,
    ],
  );
  await q(
    `INSERT INTO market_session_manifest
       (session_manifest_id,tenant_id,session_id,digest,schema_version,status,manifest,signing_key_id,issued_at,created_at)
     VALUES ($1,$2,$3,$4,'eaagp.session-manifest/v1','ACTIVE',$5::jsonb,'key.lab',now(),now())`,
    [manifestId, tenantId, sessionId, manifestDigest, JSON.stringify(manifest)],
  );
  await q(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,'ACTIVE',$7,1800,now(),now() + interval '30 minutes',now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","labFixture":true}'::jsonb,1)`,
    [leaseId, tenantId, sessionId, manifestDigest, world.resourceId, `nonce.${sessionId}`, nodeEpoch],
  );

  const columns = (await q(
    `SELECT column_name FROM information_schema.columns WHERE table_name='task_run'`,
  )).rows.map((row) => row.column_name);
  const values = {
    id: runId,
    runtime_instance_id: world.instanceId,
    assignment_id: assignmentId,
    package_release_id: world.releaseId,
    role_package_id: world.rolePackageId,
    artifact_id: world.artifactId,
    runtime_type: 'dsh',
    runtime_version: '0.2.2-lab',
    input: { prompt: `lab182 ${caseKey}` },
    status: 'RUNNING',
    session_id: sessionId,
    result: { labFixture: true, marker: `do-not-touch-${caseKey}` },
    role_package_release_digest: world.releaseDigest,
    role_package_digest: `sha256:${'d'.repeat(64)}`,
    artifact_digest: world.releaseDigest,
    policy_snapshot_digest: `sha256:${'9'.repeat(64)}`,
    authorization_snapshot_digest: `sha256:${'a'.repeat(64)}`,
    assembly_digest: `sha256:${'f'.repeat(64)}`,
  };
  const keys = Object.keys(values).filter((key) => columns.includes(key));
  const placeholders = keys.map((_, index) => `$${index + 1}`);
  await q(
    `INSERT INTO task_run (${keys.join(',')}) VALUES (${placeholders.join(',')})`,
    keys.map((key) => (typeof values[key] === 'object' ? JSON.stringify(values[key]) : values[key])),
  );
  await q(
    `INSERT INTO task_run_lease_binding (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status)
     VALUES ($1,$2,$3,$4,$5,1,'ACTIVE')`,
    [`trlb.${runId}`, runId, leaseId, tenantId, sessionId],
  );

  return {
    caseKey,
    suffix,
    grantId,
    sessionId,
    leaseId,
    manifestId,
    manifestDigest,
    assignmentId,
    runId,
    tenantId,
    position,
    sessionPosition,
  };
}

async function revokeGrantInLabDb(q, ids, reason) {
  const { rows } = await q(
    `UPDATE market_grant SET status='REVOKED', revoked_at=now(), revoked_by='lab182-fixture', revoke_reason=$3,
            revocation_epoch=revocation_epoch+1, revision=revision+1, updated_at=now()
      WHERE grant_id=$1 AND tenant_id=$2 AND status='ACTIVE'
     RETURNING status, revocation_epoch, revision`,
    [ids.grantId, ids.tenantId, reason],
  );
  return rows[0] ?? null;
}

async function expireGrantInLabDb(q, ids) {
  const { rows } = await q(
    `UPDATE market_grant SET expires_at = now() - interval '1 minute', updated_at=now()
      WHERE grant_id=$1 AND tenant_id=$2
     RETURNING status, revocation_epoch, revision, expires_at`,
    [ids.grantId, ids.tenantId],
  );
  return rows[0] ?? null;
}

/** Restore the standard LAB read-only node policy rows (idempotent; used in finally blocks). */
async function restoreLabNodeReadPolicies(q, policySubject) {
  await q(
    `DELETE FROM policy WHERE subject=$1 AND action IN ($2,$3)`,
    [policySubject, QMS_PERMISSION_REF, ERP_TOOL_ACTION],
  );
  const rows = [
    [policySubject, `qms-tool:${QMS_TOOL_NAME}`, QMS_PERMISSION_REF],
    [policySubject, 'erp-tool:erp.query_work_order', ERP_TOOL_ACTION],
    [policySubject, 'erp-tool:erp.query_work_order_materials', ERP_TOOL_ACTION],
    [policySubject, 'erp-tool:erp.query_inventory_availability', ERP_TOOL_ACTION],
    [policySubject, 'erp-tool:eaagp.check_kitting', ERP_TOOL_ACTION],
  ];
  for (const row of rows) {
    await q(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,NULL,'allow')`,
      row,
    );
  }
}

/* ==================== evidence read helpers ==================== */

async function snapshotCase(q, ids, { runStart } = {}) {
  const session = (await q(
    `SELECT session_id, status, revocation_epoch, grant_id, tenant_id, resource_id, session_manifest_id, manifest_digest, lease_id
       FROM market_session WHERE session_id=$1`, [ids.sessionId],
  )).rows[0] ?? null;
  const manifest = (await q(
    `SELECT session_manifest_id, session_id, digest, schema_version, status, manifest, issued_at
       FROM market_session_manifest WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1`, [ids.sessionId],
  )).rows[0] ?? null;
  const lease = (await q(
    `SELECT lease_id, status, lease_generation, revocation_epoch, expires_at, resource_id
       FROM market_lease WHERE lease_id=$1`, [ids.leaseId],
  )).rows[0] ?? null;
  const runs = (await q(
    `SELECT id, status, result, termination, role_package_digest, artifact_digest, assembly_digest, updated_at
       FROM task_run WHERE id=$1`, [ids.runId],
  )).rows;
  const invocations = (await q(
    `SELECT id, task_run_id, session_id, session_manifest_id, tool_version_id, runtime_tool_name, result_status,
            authz_decision_id, request_id, result_digest, occurred_at
       FROM tool_invocations WHERE session_id=$1 OR task_run_id=$2 ORDER BY occurred_at NULLS LAST, created_at`,
    [ids.sessionId, ids.runId],
  )).rows;
  const decisions = (await q(
    `SELECT id, subject, subject_kind, action, resource, decision, reason,
            environment->>'policyId' AS policy_id, policy_version, policy_digest,
            tenant_id, decided_at, request_id, environment
       FROM authorization_decisions
      WHERE environment->>'sessionId'=$1 OR environment->>'grantId'=$2 OR environment->>'taskRunId'=$3
      ORDER BY decided_at`,
    [ids.sessionId, ids.grantId, ids.runId],
  )).rows;
  const decisionIds = decisions.map((row) => row.id);
  const runtimeAudits = (await q(
    `SELECT event_id, tenant_id, runtime_identity, session_id, task_id, grant_id, delegated_by, action, resource,
            asset_version_id, decision_id, outcome, reason_code, item_count, details, occurred_at
       FROM runtime_audit_event
      WHERE session_id=$1 OR task_id=$2 OR decision_id = ANY($3::text[])
      ORDER BY occurred_at`, [ids.sessionId, ids.runId, decisionIds],
  )).rows;
  const erpAudits = (await q(
    `SELECT event_id, tenant_id, occurred_at, actor_type, actor_id, event_type, outcome, reason_code, adapter_mode,
            work_order_no, request_id, decision_id, payload_hash, detail
       FROM erp_audit_event
      WHERE occurred_at >= $1 AND (actor_id=$2 OR request_id = ANY($3::text[]))
      ORDER BY occurred_at`, [runStart ?? new Date(0).toISOString(), REQUIRED_NODE_ID, decisionIds],
  )).rows;
  const authzLogs = (await q(
    `SELECT id, user_id, resource, action, allowed, data_scope, when_ts
       FROM authz_log
      WHERE when_ts >= $1
        AND (data_scope LIKE '%' || $2 || '%' OR data_scope LIKE '%' || $3 || '%')
      ORDER BY id`, [runStart ?? new Date(0).toISOString(), ids.sessionId, ids.grantId],
  )).rows;
  const outbox = (await q(
    `SELECT id, aggregate_type, aggregate_id, event_type, status, payload, retry_count, available_at
       FROM outbox_events
      WHERE aggregate_id=$1 OR payload::text LIKE '%' || $1 || '%'
      ORDER BY available_at`, [ids.sessionId],
  )).rows;
  return redact({
    session,
    manifest: manifest ? {
      sessionManifestId: manifest.session_manifest_id,
      sessionId: manifest.session_id,
      digest: manifest.digest,
      schemaVersion: manifest.schema_version,
      status: manifest.status,
      issuedAt: manifest.issued_at,
      manifestSummary: {
        tenantId: manifest.manifest?.tenantId ?? null,
        principal: manifest.manifest?.principal ?? null,
        resource: manifest.manifest?.resource ?? null,
        revocationEpoch: manifest.manifest?.revocationEpoch ?? null,
        authorization: manifest.manifest?.authorization ?? null,
        entries: (manifest.manifest?.entries ?? []).map((entry) => ({
          type: entry.type, ref: entry.ref, version: entry.version, digest: entry.digest, delivery: entry.delivery,
        })),
      },
    } : null,
    lease,
    runs: runs.map((row) => ({
      id: row.id,
      status: row.status,
      termination: row.termination,
      result: row.result,
      role_package_digest: row.role_package_digest,
      artifact_digest: row.artifact_digest,
      assembly_digest: row.assembly_digest,
      updated_at: row.updated_at,
    })),
    toolInvocations: invocations,
    authorizationDecisions: decisions,
    runtimeAuditEvents: runtimeAudits,
    erpAuditEvents: erpAudits,
    authzLog: authzLogs,
    outboxEvents: outbox,
    counts: {
      toolInvocations: invocations.length,
      succeededToolInvocations: invocations.filter((row) => row.result_status === 'SUCCEEDED').length,
      deniedToolInvocations: invocations.filter((row) => row.result_status === 'DENIED').length,
      decisionsPermit: decisions.filter((row) => row.decision === 'PERMIT').length,
      decisionsDeny: decisions.filter((row) => row.decision === 'DENY').length,
    },
  });
}

async function globalSnapshot(q, runStart) {
  const tables = [
    ['market_grant', 'grant_id'], ['market_listing', 'id'], ['market_session', 'session_id'],
    ['market_lease', 'lease_id'], ['task_run', 'id'], ['authorization_decisions', 'id'],
    ['tool_invocations', 'id'], ['runtime_audit_event', 'event_id'], ['erp_audit_event', 'event_id'],
    ['outbox_events', 'id'], ['policy', 'id'], ['node', 'id'],
  ];
  const out = {};
  for (const [table, pk] of tables) {
    const total = (await q(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n ?? null;
    const nonLab = (await q(
      `SELECT count(*)::int AS n FROM ${table} WHERE CAST(${pk} AS text) NOT LIKE 'lab182.%' AND CAST(${pk} AS text) NOT LIKE 'agr.lab.%' AND CAST(${pk} AS text) NOT LIKE 'ses.lab.%'`,
    )).rows[0]?.n ?? null;
    out[table] = { total, nonLabSnapshot: nonLab };
  }
  const recent = await q(
    `SELECT count(*)::int AS n FROM erp_audit_event WHERE occurred_at >= $1 AND event_type IN ('erp.update_work_order_status','erp.work_order.status_change')`,
    [runStart],
  );
  out.erpWriteAuditRowsSinceRunStart = recent.rows[0]?.n ?? null;
  return out;
}

/* ==================== MCP / RIT calls ==================== */

async function setupRit(env, mtlsOptions, transportRequest) {
  const { createRitProvider, createRitTokenFetcher, resolveRitConfig } = await import(
    pathToFileURL(join(REPO_ROOT, 'node-agent', 'rit.mjs')).href
  );
  const controlPlane = labCaddyOrigin(env);
  const ritConfig = resolveRitConfig({
    NODE_ID: String(env.LAB_NODE_ID || REQUIRED_NODE_ID),
    RIT_SCOPES: 'erp.tool.invoke,qms.tool.invoke,mkt.session.read',
    RIT_RESOURCE_ID: String(env.LAB_NODE_RESOURCE_ID || ''),
    RUNTIME_IDENTITY_ENABLED: 'true',
    RIT_LEGACY_FALLBACK: 'false',
    RIT_TTL_SECONDS: '600',
    RIT_REFRESH_BEFORE_SECONDS: '120',
    RIT_SPAWN_MIN_REMAINING_SECONDS: '60',
  });
  if (ritConfig.errors.length) throw new Error(`RIT config invalid: ${ritConfig.errors.join('; ')}`);
  const fetchToken = createRitTokenFetcher({
    url: `${controlPlane}/api/v1/runtime/identity/token`,
    request: (url, init) => transportRequest(url, init, mtlsOptions),
  });
  const provider = createRitProvider({ config: ritConfig, fetchToken });
  const state = await provider.getToken({ minRemainingSeconds: 60 });
  return { provider, state, controlPlane, ritConfig };
}

async function callQms(env, mtls, token, ids, body, timeoutMs = 90_000) {
  const url = `${labCaddyOrigin(env)}${QMS_MCP_PATH}`;
  const headers = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json',
    'x-eaagp-session-id': ids.sessionId,
    'x-eaagp-task-id': ids.runId,
  };
  return httpsRequest(url, { method: 'POST', headers, body, mtls, timeoutMs });
}

async function callErp(env, mtls, token, toolName, args, timeoutMs = 90_000) {
  const url = `${labCaddyOrigin(env)}${ERP_MCP_PATH}`;
  const body = {
    jsonrpc: '2.0',
    id: `lab182-${toolName}-${randomBytes(3).toString('hex')}`,
    method: 'tools/call',
    params: { name: toolName, arguments: args },
  };
  const headers = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json',
  };
  return httpsRequest(url, { method: 'POST', headers, body, mtls, timeoutMs });
}

async function callAdmin(env, caOnlyMtls, jwtSecret, userId, method, path, body) {
  const token = issueHumanToken(userId, jwtSecret);
  const url = `${labCaddyOrigin(env)}${path}`;
  return httpsRequest(url, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    body,
    mtls: caOnlyMtls,
    timeoutMs: 30_000,
  });
}

/* ==================== acceptance matrix ==================== */

async function runMatrix(ctx) {
  const { env, q, world, recorder, mtls, caOnlyMtls, transportRequest, jwtSecret, runStart, evidenceDir } = ctx;
  const { nodeCertFingerprint } = ctx;
  const resultsRef = recorder;

  // P0: LAB stack isolation + governance adapter status (real / mysql)
  try {
    const health = await httpsRequest(`${labCaddyOrigin(env)}/healthz`, { mtls: caOnlyMtls });
    const erpStatus = await callAdmin(env, caOnlyMtls, jwtSecret, world.adminUser, 'GET', '/api/v1/integrations/erp/adapter-status');
    const qmsStatus = await callAdmin(env, caOnlyMtls, jwtSecret, world.adminUser, 'GET', '/api/v1/integrations/qms/adapter-status');
    const erpBody = erpStatus.json ?? {};
    const qmsBody = qmsStatus.json ?? {};
    const ok = health.status === 200
      && erpStatus.status === 200
      && erpBody.adapterMode === 'real'
      && erpBody.backend === 'oracle-db'
      && erpBody.writeBackend === 'ssh-program'
      && erpBody.sshHostKeyPinned === false
      && erpBody.production === false
      && erpBody.deploymentEnv === 'lab'
      && qmsStatus.status === 200
      && qmsBody.adapterMode === 'mysql'
      && qmsBody.fixture === null;
    recorder.record('P0-lab-stack-isolation', 'LAB182 isolated stack health + real/mysql adapter status', ok ? 'PASS' : 'FAIL', {
      health: { httpStatus: health.status },
      erpAdapterStatus: {
        httpStatus: erpStatus.status,
        adapterMode: erpBody.adapterMode ?? null,
        backend: erpBody.backend ?? null,
        writeBackend: erpBody.writeBackend ?? null,
        sshHostKeyPinned: erpBody.sshHostKeyPinned ?? null,
        mockAllowed: erpBody.mockAllowed ?? null,
        production: erpBody.production ?? null,
        deploymentEnv: erpBody.deploymentEnv ?? null,
      },
      qmsAdapterStatus: {
        httpStatus: qmsStatus.status,
        adapterMode: qmsBody.adapterMode ?? null,
        fixture: qmsBody.fixture ?? null,
        readOnly: qmsBody.readOnly ?? qmsBody.readOnlyHint ?? null,
      },
      expected: {
        healthStatus: 200,
        erp: { adapterMode: 'real', backend: 'oracle-db', writeBackend: 'ssh-program', sshHostKeyPinned: false, production: false, deploymentEnv: 'lab' },
        qms: { adapterMode: 'mysql', fixture: null },
      },
      note: 'LAB only; adapter status confirms real read paths and fail-closed write path',
    });
  } catch (error) {
    recorder.record('P0-lab-stack-isolation', 'LAB182 isolated stack health + real/mysql adapter status', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // P1: real LAB RIT/mTLS node node.lab.182 issuance/usage
  try {
    const ritState = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    const claims = ritState.ok ? decodeRitClaims(ritState.token) : null;
    const heartbeat = await httpsRequest(
      `${labCaddyOrigin(env)}/api/v1/nodes/${encodeURIComponent(REQUIRED_NODE_ID)}/heartbeat`,
      { method: 'POST', headers: { authorization: `Bearer ${ritState.token ?? ''}`, 'content-type': 'application/json' }, body: { capabilities: ['ontology.artifact.v1', 'knowledge.reference.v1'] }, mtls },
    );
    const ritAuditRows = (await q(
      `SELECT event_id, tenant_id, runtime_identity, action, resource, outcome, reason_code, occurred_at
         FROM runtime_audit_event
        WHERE occurred_at >= $1
          AND tenant_id = $2
          AND runtime_identity = $3
          AND outcome = 'PERMIT'
          AND ((action = 'runtime.identity.issue' AND reason_code = 'RUNTIME_IDENTITY_ISSUED')
            OR (action = 'runtime.node.heartbeat' AND reason_code = 'HEARTBEAT_ACCEPTED'))
        ORDER BY occurred_at`,
      [runStart, world.tenantId, `runtime:node:${REQUIRED_NODE_ID}`],
    )).rows;
    const ritIssueAudit = ritAuditRows.find((row) => row.action === 'runtime.identity.issue') ?? null;
    const ritHeartbeatAudit = ritAuditRows.find((row) => row.action === 'runtime.node.heartbeat') ?? null;
    const ok = ritState.ok === true
      && Array.isArray(claims?.scope)
      && claims.scope.includes('qms.tool.invoke')
      && claims.scope.includes('erp.tool.invoke')
      && claims.scope.includes('mkt.session.read')
      && claims.tenantId === world.tenantId
      && claims.nodeId === REQUIRED_NODE_ID
      && Boolean(ritIssueAudit)
      && Boolean(ritHeartbeatAudit)
      && heartbeat.status === 200;
    recorder.record('P1-rit-mtls-node', 'Real LAB RIT over mTLS through lab-caddy for node.lab.182', ok ? 'PASS' : 'FAIL', {
      cert: {
        nodeSubject: ctx.certInfo.node.subject,
        nodeFingerprintRedacted: ctx.certInfo.node.fingerprintRedacted,
        caSubject: ctx.certInfo.ca.subject,
        caFingerprintRedacted: ctx.certInfo.ca.fingerprintRedacted,
      },
      rit: {
        issued: Boolean(ritState.ok),
        scope: ritState.scope ?? claims?.scope ?? null,
        expiresAt: ritState.expiresAt ?? null,
        remainingSeconds: ritState.remainingSeconds ?? null,
        claims: claims ? {
          sub: claims.sub, aud: claims.aud, kind: claims.kind, tenantId: claims.tenantId,
          nodeId: claims.nodeId, resourceId: claims.resourceId, scope: claims.scope,
          revocationEpoch: claims.revocationEpoch, kid: claims.kid, jti: claims.jti,
        } : null,
        token: '[REDACTED]',
      },
      heartbeat: { httpStatus: heartbeat.status, body: redact(heartbeat.json) },
      runtimeAuditEvents: {
        issue: ritIssueAudit,
        heartbeat: ritHeartbeatAudit,
        expected: {
          issue: { action: 'runtime.identity.issue', outcome: 'PERMIT', reason_code: 'RUNTIME_IDENTITY_ISSUED' },
          heartbeat: { action: 'runtime.node.heartbeat', outcome: 'PERMIT', reason_code: 'HEARTBEAT_ACCEPTED' },
        },
      },
      transport: 'https://localhost:<lab-caddy-port> via node-agent/transport.mjs + node-agent/rit.mjs (real mTLS; SAN localhost)',
    });
  } catch (error) {
    recorder.record('P1-rit-mtls-node', 'Real LAB RIT over mTLS through lab-caddy for node.lab.182', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // P2: real QMS read-only MySQL through governance QMS tool gate
  const qmsIds = await seedCaseFixture(q, world, 'p2qms', {});
  try {
    const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
    const listResp = await callQms(env, mtls, rit.token, qmsIds, {
      jsonrpc: '2.0', id: 'lab182-qms-list', method: 'tools/list', params: {},
    });
    const callResp = await callQms(env, mtls, rit.token, qmsIds, {
      jsonrpc: '2.0', id: 'lab182-qms-call', method: 'tools/call',
      params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
    });
    const summary = summarizeJsonRpc(callResp);
    const listJson = listResp.json ?? null;
    const listContainsQmsTool = JSON.stringify(listJson ?? {}).includes(QMS_TOOL_NAME);
    const evidence = await snapshotCase(q, qmsIds, { runStart });
    const latest = evidence.authorizationDecisions.at(-1) ?? null;
    const ok = listResp.status === 200
      && listContainsQmsTool
      && summary.httpStatus === 200
      && summary.isError === false
      && summary.adapterMode === 'mysql'
      && summary.fixture === null
      && (summary.itemCount ?? 0) >= 1
      && latest?.decision === 'PERMIT'
      && evidence.session?.status === 'READY'
      && evidence.lease?.status === 'ACTIVE'
      && evidence.counts.succeededToolInvocations >= 1;
    recorder.record('P2-qms-real-read', 'Real QMS read-only MySQL via QMS tool gate PERMIT + session/lease/task_run', ok ? 'PASS' : 'FAIL', {
      toolList: { ...summarizeJsonRpc(listResp), listContainsQmsTool },
      toolCall: summary,
      sample: { productNoProvided: Boolean(env.LAB_QMS_SAMPLE_PRODUCT_NO), productNoEcho: String(env.LAB_QMS_SAMPLE_PRODUCT_NO).slice(0, 24) },
      expected: {
        tool: QMS_TOOL_NAME,
        adapterMode: 'mysql',
        fixture: null,
        decision: 'PERMIT',
        runtimeActorSixFields: 'NOT RUN (not covered by image 830ec81c; see P2-qms-runtimeActor-six-fields)',
      },
      evidence,
    });
    // Owner decision: keep image 830ec81c for this draft window. That image was built from 407bc56
    // before PR #170 (838c778) added runtimeActor to QMS tool decisions; tools/tool-invocation.ts has
    // no runtimeActor and qms-mcp-server.ts does not pass it. Record explicit NOT RUN instead of
    // implying the six fields were verified or letting P2 silently PASS past the matrix expectation.
    const observedRuntimeActorKeys = latest?.environment && typeof latest.environment === 'object'
      ? Object.keys(latest.environment).filter((key) => /runtimeActor/i.test(key))
      : [];
    recorder.record(
      'P2-qms-runtimeActor-six-fields',
      'QMS authorization_decisions runtimeActor six fields (runtimeIdentity/tenantId/sessionId/taskId/grantId/delegatedBy)',
      'NOT RUN',
      {
        status: 'NOT RUN / expected not covered under image 830ec81c',
        reason: 'Image 830ec81c (source 407bc56) predates PR #170 / 838c778: tools/tool-invocation.ts has no runtimeActor and qms-mcp-server.ts does not pass it. Verifying the six fields requires a new image build including #170 (Owner/A-C pre-window decision).',
        observedRuntimeActorEnvironmentKeys: observedRuntimeActorKeys,
        expectedSixFields: ['runtimeIdentity', 'tenantId', 'sessionId', 'taskId', 'grantId', 'delegatedBy'],
        preWindowConfirmation: 'Confirm keep 830ec81c (NOT RUN / not covered) vs build a new image including PR #170 (#172 for ERP write gate). Do not mark this expectation PASS without a real six-field row.',
      },
    );
  } catch (error) {
    recorder.record('P2-qms-real-read', 'Real QMS read-only MySQL via QMS tool gate PERMIT + session/lease/task_run', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // P3: real ERP read-only Oracle through ERP tool gate
  const erpIds = await seedCaseFixture(q, world, 'p3erp', {});
  try {
    const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
    const baseArgs = {
      sessionId: erpIds.sessionId,
      taskId: erpIds.runId,
      grantId: erpIds.grantId,
    };
    const wo = String(env.LAB_ERP_SAMPLE_WORK_ORDER);
    const matCode = String(env.LAB_ERP_SAMPLE_MATERIAL_CODE ?? '').trim();
    if (!wo || wo.includes('__')) throw new Error('LAB_ERP_SAMPLE_WORK_ORDER is required (no placeholder/default)');
    if (!matCode || matCode.includes('__')) throw new Error('LAB_ERP_SAMPLE_MATERIAL_CODE is required (no placeholder/default)');
    const woResp = await callErp(env, mtls, rit.token, 'erp.query_work_order', { ...baseArgs, workOrderNo: wo });
    const materialsResp = await callErp(env, mtls, rit.token, 'erp.query_work_order_materials', { ...baseArgs, workOrderNo: wo });
    const availabilityResp = await callErp(env, mtls, rit.token, 'erp.query_inventory_availability', { ...baseArgs, materialCodes: [matCode] });
    const kittingResp = await callErp(env, mtls, rit.token, 'eaagp.check_kitting', {
      ...baseArgs,
      workOrderNo: wo,
      lines: [{ materialCode: matCode, requiredQty: 1 }],
    });
    const summaries = {
      queryWorkOrder: summarizeJsonRpc(woResp),
      queryWorkOrderMaterials: summarizeJsonRpc(materialsResp),
      queryInventoryAvailability: summarizeJsonRpc(availabilityResp),
      checkKitting: summarizeJsonRpc(kittingResp),
    };
    const evidence = await snapshotCase(q, erpIds, { runStart });
    const ok = summaries.queryWorkOrder.httpStatus === 200
      && summaries.queryWorkOrder.isError === false
      && summaries.queryWorkOrder.adapterMode === 'real'
      && summaries.queryWorkOrder.fixture === null
      && summaries.queryWorkOrderMaterials.isError === false
      && summaries.queryInventoryAvailability.isError === false
      && summaries.checkKitting.isError === false
      && summaries.checkKitting.adapterMode === 'real'
      && evidence.authorizationDecisions.some((row) => row.decision === 'PERMIT')
      && evidence.authorizationDecisions.some((row) => row.decision === 'PERMIT'
        && row.action === ERP_TOOL_ACTION
        && hasCompleteRuntimeActor(row))
      && evidence.erpAuditEvents.some((row) => row.event_type === 'erp.query_work_order' && row.outcome === 'SUCCEEDED' && row.adapter_mode === 'real');
    recorder.record('P3-erp-real-read', 'Real ERP read-only Oracle via ERP tool gate (query/materials/inventory/kitting)', ok ? 'PASS' : 'FAIL', {
      sample: { workOrderNoProvided: Boolean(wo), materialCodeProvided: Boolean(matCode) },
      responses: summaries,
      expected: {
        adapterMode: 'real',
        fixture: null,
        tools: ['erp.query_work_order', 'erp.query_work_order_materials', 'erp.query_inventory_availability', 'eaagp.check_kitting'],
        runtimeActorSixFields: `PERMIT decision environment.runtimeActor contains ${RUNTIME_ACTOR_SIX_FIELDS.join('/')} (present in image 830ec81c ERP read path)`,
      },
      evidence,
    });
  } catch (error) {
    recorder.record('P3-erp-real-read', 'Real ERP read-only Oracle via ERP tool gate (query/materials/inventory/kitting)', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // P4: ERP NOT_FOUND sample (real response vs nonexistent)
  const erpNotFoundIds = await seedCaseFixture(q, world, 'p4notfound', {});
  try {
    const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
    const missing = `LAB182-NO-SUCH-WO-${world.runId}`;
    const resp = await callErp(env, mtls, rit.token, 'erp.query_work_order', {
      sessionId: erpNotFoundIds.sessionId,
      taskId: erpNotFoundIds.runId,
      grantId: erpNotFoundIds.grantId,
      workOrderNo: missing,
    });
    const summary = summarizeJsonRpc(resp);
    const evidence = await snapshotCase(q, erpNotFoundIds, { runStart });
    const ok = summary.httpStatus === 200
      && summary.isError === true
      && summary.errorCode === 'ERP_NOT_FOUND'
      && summary.adapterMode === 'real'
      && evidence.erpAuditEvents.some((row) => row.event_type === 'erp.query_work_order' && row.outcome === 'FAILED' && row.reason_code === 'ERP_NOT_FOUND')
      && evidence.authorizationDecisions.some((row) => row.decision === 'PERMIT');
    recorder.record('P4-erp-not-found', 'Real ERP oracle read: ERP_NOT_FOUND on nonexistent work order (adapterMode=real)', ok ? 'PASS' : 'FAIL', {
      response: summary,
      expected: { errorCode: 'ERP_NOT_FOUND', adapterMode: 'real', fixture: null },
      evidence,
    });
  } catch (error) {
    recorder.record('P4-erp-not-found', 'Real ERP oracle read: ERP_NOT_FOUND on nonexistent work order (adapterMode=real)', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // N1: cross-tenant (LAB node RIT is tenant A; fixture session/grant belongs to another tenant)
  let crossIds = null;
  let otherTenant = null;
  try {
    otherTenant = `tenant-lab182-b-${world.runId}`;
    await q(`INSERT INTO tenants (id, code, name, status) VALUES ($1,$1,'LAB182 tenant B','active') ON CONFLICT (id) DO NOTHING`, [otherTenant]);
    crossIds = await seedCaseFixture(q, world, 'n1xtenant', { tenantId: otherTenant });
    const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
    const qmsResp = await callQms(env, mtls, rit.token, crossIds, {
      jsonrpc: '2.0', id: 'lab182-xtenant-qms', method: 'tools/call',
      params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
    });
    const erpResp = await callErp(env, mtls, rit.token, 'erp.query_work_order', {
      sessionId: crossIds.sessionId, taskId: crossIds.runId, grantId: crossIds.grantId,
      workOrderNo: String(env.LAB_ERP_SAMPLE_WORK_ORDER),
    });
    const qmsSummary = summarizeJsonRpc(qmsResp);
    const erpSummary = summarizeJsonRpc(erpResp);
    const evidence = await snapshotCase(q, crossIds, { runStart });
    const ok = (qmsResp.status === 401 || qmsResp.status === 403 || qmsSummary.isError === true)
      && (erpResp.status === 401 || erpResp.status === 403 || erpSummary.isError === true)
      && evidence.counts.succeededToolInvocations === 0
      && evidence.session?.status === 'READY'
      && evidence.lease?.status === 'ACTIVE'
      && evidence.runs[0]?.status === 'RUNNING';
    recorder.record('N1-cross-tenant', 'Cross-tenant denied (no tool invocation, session/lease/task_run unchanged)', ok ? 'PASS' : 'FAIL', {
      note: 'LAB node RIT tenant cannot bind another tenant/session; governance rejects on tenant check/cross-tenant session load',
      otherTenantLabel: 'tenant-lab182-b',
      qmsResponse: qmsSummary,
      erpResponse: erpSummary,
      evidence,
    });
  } catch (error) {
    recorder.record('N1-cross-tenant', 'Cross-tenant denied (no tool invocation, session/lease/task_run unchanged)', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // N2: no policy (remove node read policies temporarily in isolated DB, then restore)
  const noPolicyIds = await seedCaseFixture(q, world, 'n2nopolicy', {});
  const noPolicySubject = `runtime:node:${world.nodeId}`;
  let noPolicyRemovedCount = 0;
  let noPolicyQmsSummary = null;
  let noPolicyErpSummary = null;
  let noPolicyEvidence = null;
  try {
    const removed = await q(
      `DELETE FROM policy WHERE subject=$1 AND action IN ($2,$3) RETURNING subject, resource, action, effect`,
      [noPolicySubject, QMS_PERMISSION_REF, ERP_TOOL_ACTION],
    );
    noPolicyRemovedCount = removed.rows?.length ?? 0;
    try {
      const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
      if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
      const qmsResp = await callQms(env, mtls, rit.token, noPolicyIds, {
        jsonrpc: '2.0', id: 'lab182-nopolicy-qms', method: 'tools/call',
        params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
      });
      const erpResp = await callErp(env, mtls, rit.token, 'erp.query_work_order', {
        sessionId: noPolicyIds.sessionId, taskId: noPolicyIds.runId, grantId: noPolicyIds.grantId,
        workOrderNo: String(env.LAB_ERP_SAMPLE_WORK_ORDER),
      });
      noPolicyQmsSummary = summarizeJsonRpc(qmsResp);
      noPolicyErpSummary = summarizeJsonRpc(erpResp);
      noPolicyEvidence = await snapshotCase(q, noPolicyIds, { runStart });
    } finally {
      // Always restore the LAB read-only policies, even when the negative probe throws.
      await restoreLabNodeReadPolicies(q, noPolicySubject);
    }
    const evidence = noPolicyEvidence;
    const qmsDecisionDenied = evidence.authorizationDecisions.some((row) => row.decision === 'DENY'
      && row.reason === 'NO_MATCHING_POLICY' && row.action === QMS_PERMISSION_REF);
    const erpDecisionDenied = evidence.authorizationDecisions.some((row) => row.decision === 'DENY'
      && row.reason === 'NO_MATCHING_POLICY' && (row.action === ERP_TOOL_ACTION || /^erp\.tool\.invoke/.test(String(row.action ?? ''))));
    const ok = noPolicyRemovedCount >= 5
      && noPolicyQmsSummary?.isError === true
      && noPolicyQmsSummary?.reasonCode === 'NO_MATCHING_POLICY'
      && noPolicyErpSummary?.isError === true
      && noPolicyErpSummary?.reasonCode === 'NO_MATCHING_POLICY'
      && qmsDecisionDenied
      && erpDecisionDenied
      && evidence.counts.succeededToolInvocations === 0
      && evidence.session?.status === 'READY'
      && evidence.lease?.status === 'ACTIVE'
      && evidence.runs[0]?.status === 'RUNNING';
    recorder.record('N2-no-policy', 'No matching policy: tool gate denies, tool not executed, session not terminated', ok ? 'PASS' : 'FAIL', {
      removedPolicies: noPolicyRemovedCount,
      policiesRestoredInFinally: true,
      qmsResponse: noPolicyQmsSummary,
      erpResponse: noPolicyErpSummary,
      expected: {
        qms: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
        erp: { isError: true, reasonCode: 'NO_MATCHING_POLICY' },
        authorizationDecisions: 'DENY reason=NO_MATCHING_POLICY for both QMS and ERP',
        toolNotExecuted: true,
        sessionStatus: 'READY',
        leaseStatus: 'ACTIVE',
        runStatus: 'RUNNING',
      },
      evidence,
    });
  } catch (error) {
    recorder.record('N2-no-policy', 'No matching policy: tool gate denies, tool not executed, session not terminated', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // N3: non-Grant position (policy allow exists, but session position is not in Grant subject)
  const nonGrantIds = await seedCaseFixture(q, world, 'n3nongrant', {
    grantPosition: `pos.lab182.grantee.${world.runId}`,
    sessionPosition: `pos.lab182.nongrantee.${world.runId}`,
  });
  try {
    const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
    const resp = await callQms(env, mtls, rit.token, nonGrantIds, {
      jsonrpc: '2.0', id: 'lab182-nongrant-qms', method: 'tools/call',
      params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
    });
    const summary = summarizeJsonRpc(resp);
    const evidence = await snapshotCase(q, nonGrantIds, { runStart });
    const mismatchDecision = evidence.authorizationDecisions.find((row) => row.reason === 'GRANT_SUBJECT_MISMATCH')
      ?? evidence.authorizationDecisions.find((row) => row.reason === 'DENY_ONLY')
      ?? evidence.authorizationDecisions.at(-1);
    const ok = summary.isError === true
      && mismatchDecision?.decision === 'DENY'
      && ['GRANT_SUBJECT_MISMATCH', 'DENY_ONLY'].includes(mismatchDecision?.reason)
      && evidence.counts.succeededToolInvocations === 0
      && evidence.session?.status === 'READY'
      && evidence.runs[0]?.status === 'RUNNING';
    recorder.record('N3-non-grant-position', 'Non-Grant position denied: GRANT_SUBJECT_MISMATCH / DENY_ONLY (no termination)', ok ? 'PASS' : 'FAIL', {
      response: summary,
      decision: mismatchDecision ?? null,
      expected: { reason: ['GRANT_SUBJECT_MISMATCH', 'DENY_ONLY'], sessionStatus: 'READY', runStatus: 'RUNNING' },
      evidence,
    });
  } catch (error) {
    recorder.record('N3-non-grant-position', 'Non-Grant position denied: GRANT_SUBJECT_MISMATCH / DENY_ONLY (no termination)', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // N4: revoke -> new DENY GRANT_REVOKED/STOP -> Session TERMINATED / Lease REVOKED / TaskRun TERMINATION_REQUESTED
  const revokeIds = await seedCaseFixture(q, world, 'n4revoke', {});
  try {
    const revoked = await revokeGrantInLabDb(q, revokeIds, 'LAB182 revoke-stop probe');
    const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
    const before = await snapshotCase(q, revokeIds, { runStart });
    const resp = await callQms(env, mtls, rit.token, revokeIds, {
      jsonrpc: '2.0', id: 'lab182-revoke-qms', method: 'tools/call',
      params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
    });
    const summary = summarizeJsonRpc(resp);
    const after = await snapshotCase(q, revokeIds, { runStart });
    const denyDecision = after.authorizationDecisions.find((row) => row.decision === 'DENY' && ['GRANT_REVOKED', 'GRANT_EXPIRED'].includes(row.reason))
      ?? after.authorizationDecisions.at(-1);
    const ok = revoked !== null
      && summary.isError === true
      && denyDecision?.decision === 'DENY'
      && denyDecision?.reason === 'GRANT_REVOKED'
      && String(denyDecision?.policy_id ?? '').startsWith('pol.grant.')
      && after.session?.status === 'TERMINATED'
      && after.lease?.status === 'REVOKED'
      && after.runs[0]?.status === 'TERMINATION_REQUESTED'
      && after.counts.succeededToolInvocations === 0
      && after.authzLog.some((row) => JSON.stringify(row).includes('SESSION_GRANT_DECISION_TERMINATED'))
      && after.outboxEvents.some((row) => row.event_type === 'market.session.terminated.v1');
    recorder.record('N4-grant-revoked-stop', 'Revoke -> new DENY GRANT_REVOKED STOP -> Session TERMINATED/Lease REVOKED/TaskRun TERMINATION_REQUESTED', ok ? 'PASS' : 'FAIL', {
      revoked,
      response: summary,
      decision: denyDecision ?? null,
      before: { session: before.session, lease: before.lease, runs: before.runs, counts: before.counts },
      after,
      expected: {
        decision: 'DENY', reason: 'GRANT_REVOKED', policyIdPrefix: 'pol.grant.',
        sessionStatus: 'TERMINATED', leaseStatus: 'REVOKED', taskRunStatus: 'TERMINATION_REQUESTED',
      },
    });
  } catch (error) {
    recorder.record('N4-grant-revoked-stop', 'Revoke -> new DENY GRANT_REVOKED STOP -> Session TERMINATED/Lease REVOKED/TaskRun TERMINATION_REQUESTED', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // N5: expiry -> new DENY (GRANT_EXPIRED) STOP -> termination chain
  const expiryIds = await seedCaseFixture(q, world, 'n5expiry', {});
  try {
    const expired = await expireGrantInLabDb(q, expiryIds);
    const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
    const resp = await callQms(env, mtls, rit.token, expiryIds, {
      jsonrpc: '2.0', id: 'lab182-expiry-qms', method: 'tools/call',
      params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
    });
    const summary = summarizeJsonRpc(resp);
    const after = await snapshotCase(q, expiryIds, { runStart });
    const denyDecision = after.authorizationDecisions.find((row) => row.decision === 'DENY' && ['GRANT_EXPIRED', 'GRANT_REVOKED'].includes(row.reason))
      ?? after.authorizationDecisions.at(-1);
    const ok = summary.isError === true
      && denyDecision?.decision === 'DENY'
      && ['GRANT_EXPIRED', 'GRANT_REVOKED'].includes(denyDecision?.reason)
      && after.session?.status === 'TERMINATED'
      && after.lease?.status === 'REVOKED'
      && after.runs[0]?.status === 'TERMINATION_REQUESTED'
      && after.counts.succeededToolInvocations === 0;
    recorder.record('N5-grant-expired-stop', 'Grant expiry -> new DENY STOP -> Session TERMINATED/Lease REVOKED/TaskRun TERMINATION_REQUESTED', ok ? 'PASS' : 'FAIL', {
      expired,
      response: summary,
      decision: denyDecision ?? null,
      expected: { decision: 'DENY', reason: ['GRANT_EXPIRED', 'GRANT_REVOKED'], sessionStatus: 'TERMINATED', leaseStatus: 'REVOKED', runStatus: 'TERMINATION_REQUESTED' },
      after,
    });
  } catch (error) {
    recorder.record('N5-grant-expired-stop', 'Grant expiry -> new DENY STOP -> Session TERMINATED/Lease REVOKED/TaskRun TERMINATION_REQUESTED', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // N6: old ALLOW/old RIT/epoch replay not honored; node cached old ALLOW replay denied
  const replayIds = await seedCaseFixture(q, world, 'n6replay', {});
  try {
    const rit1 = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
    if (!rit1.ok) throw new Error(`RIT unavailable: ${rit1.reason ?? 'unknown'}`);
    const oldRit = rit1.token;
    const oldRitClaims = decodeRitClaims(oldRit);
    const first = await callQms(env, mtls, oldRit, replayIds, {
      jsonrpc: '2.0', id: 'lab182-replay-first', method: 'tools/call',
      params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
    });
    const firstSummary = summarizeJsonRpc(first);
    const firstEvidence = await snapshotCase(q, replayIds, { runStart });
    const oldDecision = firstEvidence.authorizationDecisions.find((row) => row.decision === 'PERMIT') ?? null;
    const firstRun = firstEvidence.runs[0] ?? null;
    const historySignature = (run) => JSON.stringify({
      status: run?.status ?? null,
      result: run?.result ?? null,
      role_package_digest: run?.role_package_digest ?? null,
      artifact_digest: run?.artifact_digest ?? null,
      assembly_digest: run?.assembly_digest ?? null,
    });

    // Bump node epoch with a LAB RIT revoke? The admin-allowed revoke endpoint is not usable from a
    // node identity, so simulate the isolated-DB epoch bump (epoch+1) and verify the old RIT is stale.
    await q(`UPDATE node SET revocation_epoch = revocation_epoch + 1 WHERE id=$1`, [world.nodeId]);
    const replayResp = await callQms(env, mtls, oldRit, replayIds, {
      jsonrpc: '2.0', id: 'lab182-replay-old-rit', method: 'tools/call',
      params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
    });
    const replaySummary = summarizeJsonRpc(replayResp);
    const after = await snapshotCase(q, replayIds, { runStart });
    // The stale-epoch rejection is audited by the route PEP in runtime_audit_event (actor has no
    // session/task/grant), so query it directly instead of via the session-scoped snapshot filter.
    const epochDenyAudits = (await q(
      `SELECT event_id, tenant_id, runtime_identity, action, resource, outcome, reason_code, occurred_at
         FROM runtime_audit_event
        WHERE occurred_at >= $1
          AND outcome = 'DENY'
          AND reason_code = 'RUNTIME_IDENTITY_EPOCH_STALE'
          AND runtime_identity = $2
        ORDER BY occurred_at`,
      [runStart, `runtime:node:${world.nodeId}`],
    )).rows;
    // Also replay the old request with a fresh RIT (old ALLOW decision id must not be honored).
    const rit2 = await ctx.rit.provider.refresh({ force: true });
    const freshResp = rit2.ok
      ? await callQms(env, mtls, rit2.token, replayIds, {
          jsonrpc: '2.0', id: 'lab182-replay-fresh-rit', method: 'tools/call',
          params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
        })
      : null;
    const freshSummary = freshResp ? summarizeJsonRpc(freshResp) : null;
    const afterFresh = await snapshotCase(q, replayIds, { runStart });
    const freshDenied = freshSummary === null
      || freshSummary.isError === true
      || (freshResp && [401, 403, 409].includes(freshResp.status));
    const oldRitReplayDenied = [401, 403, 409].includes(replayResp.status) || replaySummary.isError === true;
    const oldRitNoSuccess = after.counts.succeededToolInvocations === firstEvidence.counts.succeededToolInvocations;
    const freshNoSuccess = afterFresh.counts.succeededToolInvocations === after.counts.succeededToolInvocations;
    const newDenyAuditRecorded = epochDenyAudits.length >= 1;
    const newPermitAfterFresh = afterFresh.authorizationDecisions.some((row) => row.decision === 'PERMIT'
      && row.id !== oldDecision?.id);
    const oldDecisionPreserved = Boolean(oldDecision)
      && afterFresh.authorizationDecisions.some((row) => row.id === oldDecision.id
        && row.decision === 'PERMIT' && row.reason === oldDecision.reason);
    const historyImmutable = Boolean(firstRun) && Boolean(afterFresh.runs[0])
      && historySignature(firstRun) === historySignature(afterFresh.runs[0]);
    const ok = firstSummary.isError === false
      && oldDecision?.decision === 'PERMIT'
      && oldRitReplayDenied
      && oldRitNoSuccess
      && newDenyAuditRecorded
      && freshDenied
      && freshNoSuccess
      && !newPermitAfterFresh
      && oldDecisionPreserved
      && historyImmutable;
    recorder.record('N6-old-rit-epoch-replay', 'Old RIT/epoch replay not honored (401/403/409); new DENY audit recorded; no new PERMIT; history unchanged', ok ? 'PASS' : 'FAIL', {
      oldRitClaims: oldRitClaims ? { jti: oldRitClaims.jti, exp: oldRitClaims.exp, revocationEpoch: oldRitClaims.revocationEpoch } : null,
      firstCall: firstSummary,
      oldDecision: oldDecision ?? null,
      oldDecisionPreserved,
      historyImmutable,
      oldRitNoSuccess,
      freshNoSuccess,
      newDenyAuditRecorded,
      epochDenyAuditRows: epochDenyAudits,
      newPermitAfterFresh,
      oldRitReplay: replaySummary,
      freshRitAfterEpoch: freshSummary,
      leaseVsDecision: {
        oldDecision: oldDecision?.decision ?? null,
        leaseStatusAfterFresh: afterFresh.lease?.status ?? null,
        independent: true,
        note: 'authorization_decisions.decision and market_lease.status are independent; PERMIT does not bypass lease state (docs/contracts/lease-vs-authz.md:64,70 N-2/N-3)',
      },
      expectedStatuses: {
        oldRitReplay: [401, 403, 409],
        newDenyAudit: 'runtime_audit_event outcome=DENY reason_code=RUNTIME_IDENTITY_EPOCH_STALE',
        oldEpochDecision409: 'AUTHORIZATION_DECISION_EPOCH_STALE / AUTHORIZATION_DECISION_EPOCH_MISMATCH (source-verified; fault injection path NOT RUN unless window constructs it safely)',
      },
      note: 'Node epoch bump simulated in isolated LAB DB; RIT token value never stored in evidence',
      evidence: afterFresh,
    });
    // Node-side cached old-ALLOW replay (M7) cannot be constructed from the governance HTTP
    // runner without modifying node-agent code; record explicit NOT RUN with mapped expectation
    // instead of claiming PASS. Fresh RIT after epoch bump is rejected by the manifest epoch gate.
    recorder.record(
      'N6-node-cached-old-allow-replay',
      'Node cached old ALLOW replay without a new Decision (M7 Lease≠Decision)',
      'NOT RUN',
      {
        reason: 'Node-side local cache replay is not constructible via the governance HTTP runner without modifying node-agent; not drilled in this DRAFT runner.',
        mappedExpectation: 'A valid Lease plus a cached old ALLOW / no new Decision must not execute a protected tool (docs/ops/acx-b-m3-plan-20261224.md:16 M7).',
        partialEvidence: 'N6 fresh RIT replay was rejected with no new PERMIT Decision and no new tool success; P2/P3 each successful call requires a fresh authorization_decisions row.',
        preWindowConfirmation: 'A/C/Owner to confirm this remains NOT RUN or approve a node-agent fault-injection change before the window.',
      },
    );
  } catch (error) {
    recorder.record('N6-old-rit-epoch-replay', 'Old RIT/epoch replay not honored; cached old ALLOW replay denied', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // N7: ERP write tool fail-closed — NEVER invoked
  try {
    const policySubject = `runtime:node:${world.nodeId}`;
    const writePolicy = await q(
      `SELECT id, subject, resource, action, effect FROM policy
        WHERE subject=$1
          AND (action='erp.update_work_order_status'
               OR resource LIKE 'erp-tool:erp.update_work_order_status%'
               OR resource LIKE 'erp.work-order:%')
        ORDER BY id`, [policySubject],
    );
    const writeDecisionsPermit = await q(
      `SELECT count(*)::int AS n FROM authorization_decisions
        WHERE decided_at >= $1
          AND decision='PERMIT'
          AND (action='erp.update_work_order_status'
               OR resource LIKE 'erp-tool:erp.update_work_order_status%'
               OR resource LIKE 'erp.work-order:%')`, [runStart],
    );
    const writeAudit = await q(
      `SELECT count(*)::int AS n FROM erp_audit_event
        WHERE occurred_at >= $1
          AND (event_type IN ('erp.update_work_order_status','erp.work_order.status_change'))`, [runStart],
    );
    const statusResp = await callAdmin(env, caOnlyMtls, jwtSecret, world.adminUser, 'GET', '/api/v1/integrations/erp/adapter-status');
    const status = statusResp.json ?? {};
    const secretsDir = resolve(env.LAB_SECRETS_DIR);
    const erpSshSecretPresent = existsSync(join(secretsDir, 'erp-ssh.json'));
    const envForbidden = stripComments(readFileSync(ctx.envFile, 'utf8'));
    const sshEnvPresent = /^\s*ERP_SSH_/m.test(envForbidden);
    const retryConfigValid = status.writeBackend === 'ssh-program'
      && status.sshHostKeyPinned === false
      && status.adapterMode === 'real'
      && status.backend === 'oracle-db';
    const ok = writePolicy.rows.length === 0
      && (writeDecisionsPermit.rows[0]?.n ?? 0) === 0
      && (writeAudit.rows[0]?.n ?? 0) === 0
      && !erpSshSecretPresent
      && !sshEnvPresent
      && retryConfigValid;
    recorder.record('N7-erp-write-failclosed', 'ERP write tool erp.update_work_order_status never invoked; fail-closed and zero external write', ok ? 'PASS' : 'FAIL', {
      writeToolInvokedByScript: false,
      writeAllowPolicies: writePolicy.rows,
      writePermitDecisionsSinceRunStart: writeDecisionsPermit.rows[0]?.n ?? null,
      erpWriteAuditRowsSinceRunStart: writeAudit.rows[0]?.n ?? null,
      erpSshSecretPresent,
      erpSshEnvPresent: sshEnvPresent,
      adapterStatus: {
        httpStatus: statusResp.status,
        adapterMode: status.adapterMode ?? null,
        backend: status.backend ?? null,
        writeBackend: status.writeBackend ?? null,
        sshHostKeyPinned: status.sshHostKeyPinned ?? null,
      },
      expected: {
        writeAllowPolicyCount: 0, writePermitDecisionCount: 0, writeAuditCount: 0,
        erpSshSecretPresent: false, writeBackend: 'ssh-program', sshHostKeyPinned: false,
        note: 'tool is NEVER invoked; assertion is static/policy/audit based',
      },
    });
  } catch (error) {
    recorder.record('N7-erp-write-failclosed', 'ERP write tool erp.update_work_order_status never invoked; fail-closed and zero external write', 'FAIL', {
      error: redactString(error?.message ?? error),
    });
  }

  // N9: Lease≠Decision (explicit M7 sub-case: valid Lease + no new PERMIT Decision -> no execution)
  const n9NodeEpoch = Number((await q(`SELECT revocation_epoch FROM node WHERE id=$1`, [world.nodeId])).rows[0]?.revocation_epoch ?? 1);
  const leaseIds = await seedCaseFixture(q, world, 'n9lease', { revocationEpoch: n9NodeEpoch });
  const leasePolicySubject = `runtime:node:${world.nodeId}`;
  try {
    let removedCount = 0;
    let leaseQmsSummary = null;
    let leaseEvidence = null;
    try {
      const removed = await q(
        `DELETE FROM policy WHERE subject=$1 AND action=$2 AND resource=$3 RETURNING id`,
        [leasePolicySubject, QMS_PERMISSION_REF, `qms-tool:${QMS_TOOL_NAME}`],
      );
      removedCount = removed.rows?.length ?? 0;
      const rit = await ctx.rit.provider.getToken({ minRemainingSeconds: 60 });
      if (!rit.ok) throw new Error(`RIT unavailable: ${rit.reason ?? 'unknown'}`);
      const resp = await callQms(env, mtls, rit.token, leaseIds, {
        jsonrpc: '2.0', id: 'lab182-n9-lease-no-decision', method: 'tools/call',
        params: { name: QMS_TOOL_NAME, arguments: { productNo: String(env.LAB_QMS_SAMPLE_PRODUCT_NO) } },
      });
      leaseQmsSummary = summarizeJsonRpc(resp);
      leaseEvidence = await snapshotCase(q, leaseIds, { runStart });
    } finally {
      await restoreLabNodeReadPolicies(q, leasePolicySubject);
    }
    const evidence = leaseEvidence;
    const ok = removedCount >= 1
      && leaseQmsSummary?.isError === true
      && leaseQmsSummary?.reasonCode === 'NO_MATCHING_POLICY'
      && evidence.counts.succeededToolInvocations === 0
      && evidence.authorizationDecisions.some((row) => row.decision === 'DENY' && row.reason === 'NO_MATCHING_POLICY')
      && !evidence.authorizationDecisions.some((row) => row.decision === 'PERMIT')
      && evidence.session?.status === 'READY'
      && evidence.lease?.status === 'ACTIVE'
      && evidence.runs[0]?.status === 'RUNNING';
    recorder.record(
      'N9-lease-vs-decision',
      'Lease≠Decision: ACTIVE Lease with no new PERMIT Decision does not execute the tool (M7 explicit sub-case)',
      ok ? 'PASS' : 'FAIL',
      {
        reference: 'docs/ops/acx-b-m3-plan-20261224.md:16 M7; docs/contracts/lease-vs-authz.md:13,15,64,70 (N-2/N-3)',
        subCase: 'valid Lease ACTIVE + no new PERMIT Decision (allow policy removed) -> tool not executed; session/lease/task_run unchanged',
        removedPolicyCount: removedCount,
        policiesRestoredInFinally: true,
        response: leaseQmsSummary,
        leaseStatus: evidence.lease?.status ?? null,
        sessionStatus: evidence.session?.status ?? null,
        runStatus: evidence.runs[0]?.status ?? null,
        expected: {
          toolExecuted: false,
          newDecision: 'DENY reason=NO_MATCHING_POLICY (no PERMIT)',
          sessionStatus: 'READY',
          leaseStatus: 'ACTIVE',
          runStatus: 'RUNNING',
        },
        evidence,
      },
    );
    recorder.record(
      'N9-lease-fault-injection',
      'Lease expiry / stale generation while authorization passes (contract N-2/N-3)',
      'NOT RUN',
      {
        reference: 'docs/contracts/lease-vs-authz.md:64,70 N-2/N-3',
        reason: 'Lease expiry/generation fault injection is NOT RUN by this DRAFT runner; it requires a separate A/C/Owner-agreed injection path.',
        mappedExpectation: 'N-2: LEASE_EXPIRED, never COMPLETED/success; N-3: LEASE_GENERATION_STALE, never COMPLETED/success.',
        note: 'Do not treat the mapped contract or the N9 sub-case above as a PASS for N-2/N-3 fault injection.',
      },
    );
  } catch (error) {
    recorder.record(
      'N9-lease-vs-decision',
      'Lease≠Decision: ACTIVE Lease with no new PERMIT Decision does not execute the tool (M7 explicit sub-case)',
      'FAIL',
      { error: redactString(error?.message ?? error) },
    );
  }

  // Explicit NOT RUN records for mapped-only items (no fake PASS).
  recorder.record('N8-503-mapping-not-run', '503 mapping (RUN vs B) fault injection', 'NOT RUN', {
    reference: 'docs/contracts/gapc-p0-07-run-revocation.md:148',
    reason: 'DRAFT runner implements no fault injection for RUN/B grant or decision stores; mapped expectations only, NOT PASS.',
    mappedExpectation: 'RUN authoritative Grant store unavailable -> 503 AUTHORIZATION_DECISION_UNAVAILABLE (detail reason=GRANT_STORE_UNAVAILABLE); B Grant store unavailable -> 503 AUTHORIZATION_DECISION_GRANT_UNAVAILABLE; B Decision store unavailable -> 503 AUTHORIZATION_DECISION_UNAVAILABLE; B calling RUN helper failure -> 502 AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED; shared 409 epoch/grant mismatch codes.',
  });
  recorder.record('NOTRUN-literal-toolgrant', 'Literal ToolGrant (public.tool_grant / ADR-0010)', 'NOT RUN', {
    reference: 'docs/ops/handover-20261225.md:27,45; ACX-B-M3 recorded NOT RUN; docs/contracts/lease-vs-authz.md:76-80,194,206-209',
    reason: 'Literal ToolGrant was stripped from item 182 by Owner; repo has no public.tool_grant table/endpoint/ToolGrant verification implementation. Do not fake a PASS.',
    preWindowConfirmation: 'A/C/Owner to re-confirm literal ToolGrant remains out of scope / NOT RUN for the LAB window.',
  });

  return resultsRef;
}

export function completedMatrixExitCode(results) {
  if (!Array.isArray(results) || results.length === 0) return 1;
  const passCount = results.filter((item) => item?.verdict === 'PASS').length;
  if (passCount < 1) return 1;
  for (const item of results) {
    const verdict = item?.verdict;
    if (verdict !== 'PASS' && verdict !== 'NOT RUN') return 1;
  }
  return 0;
}

export function dryRunExitCode(preflightOk) {
  return preflightOk ? 0 : 1;
}

export const ABORTED_EXIT_CODE = 1;

/* ==================== main ==================== */

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`usage error: ${error.message}`);
    process.exit(2);
  }
  if (args.help) {
    console.log('usage: node run-item182-external-lab.mjs [--env-file <path>] [--evidence-dir <dir>] [--i-understand-lab-only]');
    console.log('default mode is preflight-only (NOT RUN); execution needs --i-understand-lab-only AND LAB182_CONFIRM=LAB-ONLY-182');
    process.exit(0);
  }
  if (HARD_DENY_HOSTS.some((host) => String(process.env.DATABASE_URL ?? '').includes(host))) {
    console.error('refusing: DATABASE_URL references a forbidden production host');
    process.exit(2);
  }
  const envFile = resolve(args.envFile ?? join(HERE, '.env.lab182'));
  const evidenceDirArg = args.evidenceDir ?? process.env.LAB_EVIDENCE_DIR;
  const preflight = await runPreflight({
    envFile,
    evidenceDir: evidenceDirArg ?? join(tmpdir(), `eaagp-lab182-preflight-${Date.now()}`),
  });

  const executeRequested = args.execute === true;
  const confirmOk = String(process.env[CONFIRM_ENV] ?? '') === CONFIRM_VALUE;
  if (executeRequested && !confirmOk) {
    console.error(`refusing to execute: --i-understand-lab-only requires ${CONFIRM_ENV}=${CONFIRM_VALUE}`);
    process.exit(2);
  }
  if (executeRequested && !preflight.ok) {
    console.error('refusing to execute: preflight failed (fail-closed)');
    process.exit(1);
  }

  const env = loadEnvFileOrThrow(envFile);
  const evidenceDir = resolve(evidenceDirArg ?? env.LAB_EVIDENCE_DIR ?? join(tmpdir(), `eaagp-lab182-evidence-${Date.now()}`));
  const evidenceDirIsolated = isUnderTempLabDir(evidenceDir)
    && !isInside(evidenceDir, REPO_ROOT)
    && !isForbiddenProductionPath(evidenceDir);
  if (!evidenceDirIsolated) {
    console.error('refusing: --evidence-dir / LAB_EVIDENCE_DIR must be a LAB182 temp directory outside the repository (e.g. $LAB182_RUN_DIR/evidence)');
    process.exit(2);
  }
  const recorder = createRecorder(evidenceDir);

  if (!executeRequested) {
    const out = recorder.write({
      runStatus: 'NOT RUN',
      mode: 'preflight-only/dry-run',
      preflightPassed: preflight.ok,
      preflightFailedChecks: preflight.failedChecks,
      envPresence: preflight.fingerprint?.envPresence ?? null,
      envFile: 'lab-env-file',
      evidenceDir: 'lab-evidence-dir',
      draftNote: 'DRAFT script: this run was preflight-only and did not execute the acceptance matrix against any host.',
      notRun: [
        'Acceptance matrix P0-P4/N1-N7 NOT RUN',
        'No LAB container/DB/network was started',
        'No external QMS/ERP/RIT call was made',
        'No production host/secret/DB was accessed',
        'QMS P2 runtimeActor six fields NOT RUN/expected not covered under image 830ec81c (built before PR #170; new image build required to verify)',
        'Literal ToolGrant (public.tool_grant / ADR-0010) NOT RUN (stripped by Owner)',
        'N8 503 mapping (RUN vs B), N9 N-2/N-3 lease fault injection, N6 node-cached old-ALLOW replay / old-epoch Decision 409 fault injection NOT RUN',
        'Production/MARKET/external LAB/real QMS/ERP/RIT and teardown drill NOT RUN',
      ],
    });
    console.log(JSON.stringify({
      label: LABEL,
      runStatus: 'NOT RUN',
      mode: 'preflight-only/dry-run',
      preflightPassed: preflight.ok,
      failedChecks: preflight.failedChecks,
      envPresence: preflight.fingerprint?.envPresence ?? null,
      evidence: out.jsonPath ? 'lab-evidence-dir/results.json' : null,
    }));
    process.exit(dryRunExitCode(preflight.ok));
  }

  // Execute mode. Final guard: never run against production host or non-lab env.
  if (String(env.DEPLOYMENT_ENV ?? '') !== 'lab' || String(env.AUTH_DISABLED ?? '') !== 'false') {
    console.error('refusing to execute: LAB env contract not satisfied');
    process.exit(1);
  }
  if (!env.LAB_JWT_SECRET || String(env.LAB_JWT_SECRET).length < 32 || /__[A-Z0-9_]+__/.test(String(env.LAB_JWT_SECRET))) {
    console.error('refusing to execute: LAB_JWT_SECRET is missing/placeholder (compose maps it to container JWT_SECRET)');
    process.exit(1);
  }
  const transport = await import(pathToFileURL(join(REPO_ROOT, 'node-agent', 'transport.mjs')).href);
  const nodeMtlsEnv = {
    MTLS_CLIENT_CERT_FILE: env.LAB_NODE_CERT_FILE,
    MTLS_CLIENT_KEY_FILE: env.LAB_NODE_KEY_FILE,
    MTLS_CA_FILE: env.LAB_CA_FILE,
  };
  const mtls = transport.nodeMtlsOptions(nodeMtlsEnv);
  if (!mtls.cert || !mtls.key || !mtls.ca) {
    console.error('refusing to execute: LAB mTLS cert/key/CA unavailable');
    process.exit(1);
  }
  const caOnlyMtls = { ca: readFileSync(env.LAB_CA_FILE) };
  const nodeCert = new X509Certificate(readFileSync(env.LAB_NODE_CERT_FILE));
  const caCert = new X509Certificate(readFileSync(env.LAB_CA_FILE));
  const redactFp = (fp) => {
    const hex = String(fp ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    if (hex.length < 12) return '[redacted]';
    const colon = hex.match(/.{2}/g)?.slice(0, 6).join(':') ?? '';
    return colon ? `${colon}…[redacted]` : '[redacted]';
  };
  // Canonical governance format (governance/src/tls.ts): uppercase colon-separated `XX:XX:...`.
  // The DB pre-enrollment below must match `node WHERE certificate_fingerprint=$1` exactly,
  // otherwise the global runtime gate returns 401 node_certificate_not_enrolled.
  const nodeCertFingerprint = certificateFingerprintColon(nodeCert);
  if (!isColonFingerprint(nodeCertFingerprint)) {
    console.error('refusing to execute: LAB node certificate fingerprint is not canonical colon-separated uppercase SHA-256');
    process.exit(1);
  }
  const certInfo = {
    node: { subject: String(nodeCert.subject ?? ''), fingerprintRedacted: redactFp(nodeCert.fingerprint256) },
    ca: { subject: String(caCert.subject ?? ''), fingerprintRedacted: redactFp(caCert.fingerprint256) },
  };

  const Client = ensurePgAvailable();
  const client = new Client(buildLabDbConfig(env));
  await client.connect();
  const q = makeSql({ client });
  const runId = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  const runStart = new Date().toISOString();
  recorder.addTimeline('run:start', { runId, mode: 'execute', label: LABEL });

  try {
    const toolAsset = await discoverQmsTool(q);
    const world = await ensureLabWorld(q, env, { runId, toolAsset, nodeFingerprint: nodeCertFingerprint });
    const rit = await setupRit(env, mtls, transport.transportRequest);
    const beforeGlobal = await globalSnapshot(q, runStart);
    const ctx = {
      env,
      envFile,
      q,
      world,
      recorder,
      mtls,
      caOnlyMtls,
      transportRequest: transport.transportRequest,
      jwtSecret: String(env.LAB_JWT_SECRET),
      runStart,
      evidenceDir,
      nodeCertFingerprint,
      certInfo,
      rit,
    };
    // P1 case uses ctx.rit; ensure RIT state ready.
    if (rit.state?.ok) recorder.addTimeline('rit:issued', { scope: rit.state.scope, expiresAt: rit.state.expiresAt });
    await runMatrix(ctx);
    const afterGlobal = await globalSnapshot(q, runStart);
    const notRun = [
      'No production host/DB/secret was accessed; production acceptance NOT RUN',
      'M4 PASS / admission / item182 verification are NOT claimed',
      'Node-agent full DSH task execution is NOT RUN unless separately exercised in the window',
      'QMS P2 runtimeActor six fields NOT RUN / expected not covered under image 830ec81c (built from 407bc56 before PR #170 / 838c778; requires new image build to verify; Owner/A-C pre-window decision)',
      'ERP write-gate runtimeActor six fields NOT RUN (PR #172 / bbc2ba6 not in 830ec81c; erp.update_work_order_status is never invoked)',
      'Literal ToolGrant (public.tool_grant / ADR-0010) NOT RUN (stripped by Owner; handover-20261225.md:27,45)',
      'N8 503 mapping (RUN vs B), N9 N-2/N-3 lease fault injection, N6 node-cached old-ALLOW replay and old-epoch Decision 409 fault injection are NOT RUN by this runner',
      'Production/MARKET/external LAB/real QMS/ERP/RIT, teardown drill and A/C/Owner pre-window confirmations are NOT RUN by this runner',
      'A/C independent rerun/spot-check and post-window production baseline (baseline-prod-readonly.mjs) are NOT RUN by this runner',
    ];
    const matrixExit = completedMatrixExitCode(recorder.results);
    const out = recorder.write({
      runStatus: matrixExit === 0 ? 'EXECUTED_LAB_ONLY' : 'EXECUTED_LAB_ONLY_FAIL',
      mode: 'execute',
      preflightPassed: true,
      preflightFingerprint: 'preflight-fingerprint (see preflight evidence)',
      envPresence: preflight.fingerprint?.envPresence ?? null,
      envFile: 'lab-env-file',
      evidenceDir: 'lab-evidence-dir',
      runId,
      labLabel: LABEL,
      toolAsset: {
        assetVersionId: toolAsset.assetVersionId,
        assetId: toolAsset.assetId,
        version: toolAsset.version,
        contentDigest: toolAsset.contentDigest,
        lifecycleState: toolAsset.lifecycleState,
        tenantId: toolAsset.tenantId,
      },
      nodeAgent: {
        nodeId: world.nodeId,
        tenantId: world.tenantId,
        enrolledInIsolatedDb: true,
        certFingerprintRedacted: redactFp(nodeCert.fingerprint256),
        certFingerprintFormat: 'XX:XX:... (64 hex uppercase colon-separated; matches governance tls.ts)',
        note: 'node.lab.182 pre-enrolled in isolated DB with LAB cert fingerprint; no production node referenced',
      },
      globalSnapshotBefore: beforeGlobal,
      globalSnapshotAfter: afterGlobal,
      notRun,
    });
    console.log(JSON.stringify({
      label: LABEL,
      runStatus: out.summary.runStatus,
      exitCode: matrixExit,
      counts: out.summary.counts,
      failed: out.summary.results.filter((r) => r.verdict === 'FAIL').map((r) => r.id),
      notRunCases: out.summary.results.filter((r) => r.verdict === 'NOT RUN').map((r) => r.id),
      notRunCount: notRun.length,
    }));
    process.exitCode = matrixExit;
  } catch (error) {
    recorder.record('RUN-ABORTED', 'LAB runner aborted before completing matrix', 'FAIL', {
      error: redactString(error?.message ?? error),
      stack: redactString(error?.stack ?? ''),
    });
    const out = recorder.write({
      runStatus: 'ABORTED',
      mode: 'execute',
      preflightPassed: true,
      error: redactString(error?.message ?? error),
      notRun: ['Matrix incomplete; all unexecuted cases remain NOT RUN', 'Teardown/rollback required'],
    });
    console.error(JSON.stringify({ label: LABEL, runStatus: 'ABORTED', error: redactString(error?.message ?? error) }));
    process.exitCode = ABORTED_EXIT_CODE;
  } finally {
    await client.end().catch(() => {});
  }
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  await main();
}
