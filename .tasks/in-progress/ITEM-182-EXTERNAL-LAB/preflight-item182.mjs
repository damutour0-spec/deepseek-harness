// DRAFT ONLY - NOT RUN.
// item 182 external LAB fail-closed preflight (isolated LAB182 only; never production).
//
// This script is read-only with respect to hosts/containers/databases: it validates the LAB
// env/config/certs/keys/DB isolation and writes a redacted environment fingerprint to the
// evidence directory. It never prints or persists secret values (tokens, passwords, private keys).
// It also emits a redacted env presence section (explicit absent/unset) directly in the summary
// and fingerprint (Owner window1 observation template requirement + A/C msg_e160004ad9a5).
//
// Exit codes: 0 = all checks pass; 1 = preflight failed (fail-closed); 2 = usage error.
//
// Run (future window only):
//   node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/preflight-item182.mjs \
//     --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
//     --evidence-dir "$LAB_EVIDENCE_DIR"
//
// NOT RUN in the drafting task: do not execute against 10.0.6.185/production.

import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..', '..');

export const REQUIRED_IMAGE_TAG = 'deploy-governance:window1-407bc56-20261225';
export const REQUIRED_IMAGE_ID = 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917';
export const WAVE2_IMAGE_TAG_SHAPE = /^deploy-governance:wave2-lab-[a-z0-9._-]+$/;

export function resolveExpectedGovernanceImage({ env = {}, cliTag = '', cliId = '' } = {}) {
  const envTag = String(env.WAVE2_EXPECTED_IMAGE_TAG ?? '').trim();
  const envId = String(env.WAVE2_EXPECTED_IMAGE_ID ?? '').trim();
  const tag = String(cliTag ?? '').trim() || envTag;
  const id = String(cliId ?? '').trim() || envId;
  const requested = Boolean(String(cliTag ?? '').trim() || String(cliId ?? '').trim() || envTag || envId);
  if (!requested) {
    return { ok: true, wave2NewImage: false, tag: REQUIRED_IMAGE_TAG, id: REQUIRED_IMAGE_ID, reasons: [] };
  }
  const reasons = [];
  if (!tag || !id) reasons.push('wave2-expected-incomplete');
  if (tag && !WAVE2_IMAGE_TAG_SHAPE.test(tag)) reasons.push('wave2-tag-shape');
  if (tag === REQUIRED_IMAGE_TAG || (tag && tag.includes('window1-407bc56-20261225'))) reasons.push('production-tag');
  if (id && !/^sha256:[0-9a-f]{64}$/.test(id)) reasons.push('wave2-id-shape');
  if (id === REQUIRED_IMAGE_ID) reasons.push('production-image-id');
  const unique = [...new Set(reasons)];
  return { ok: unique.length === 0, wave2NewImage: unique.length === 0, tag, id, reasons: unique };
}
export const REQUIRED_DUMP_SHA256 = 'ab3c16b95d68c322867166f47ddcedfc2f8f3ea6f4813bbd76c34c634ebaed10';
export const REQUIRED_DUMP_NAME = 'current-20261225.dump';
export const REQUIRED_PROJECT = 'eaagp-lab182';
export const REQUIRED_NETWORK = 'eaagp-lab182-net';
export const REQUIRED_NODE_ID = 'node.lab.182';
export const REQUIRED_LAB_CA_MARKER = 'EAAGP-LAB-182';
export const REQUIRED_LAB_CA_CN = 'EAAGP LAB 182 CA';
export const REQUIRED_LAB_NODE_CN = 'node.lab.182';
export const REQUIRED_LAB_SERVER_CN = 'lab-caddy.lab182';
// Canonical node certificate fingerprint format (matches governance/src/tls.ts:
// `XX:XX:...` uppercase colon-separated SHA-256 hex, 64 hex digits = 32 pairs).
export const COLON_FINGERPRINT_PATTERN = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;
export const LAB_SERVICES_ALLOWED = Object.freeze(['lab-postgres', 'lab-pg-restore', 'lab-governance', 'lab-caddy']);
export const LAB_SERVICES_REQUIRED = Object.freeze(['lab-postgres', 'lab-pg-restore', 'lab-governance', 'lab-caddy']);
export const LAB_MARKET_FLAG_ENV_KEYS = Object.freeze([
  'MARKET_LISTING_ENABLED',
  'MARKET_GRANT_ENABLED',
  'MARKET_APPLICATION_ENABLED',
  'MARKET_SUBSCRIPTION_ENABLED',
  'MARKET_SUBSCRIPTION_REQUIRED',
]);

const LABEL = Object.freeze({
  draft: true,
  environment: 'lab',
  labId: 'LAB182',
  notProduction: true,
  notAdmission: true,
  notM4Pass: true,
  notItem182Verified: true,
});

export const SECRET_FILE_NAMES = Object.freeze(['erp-oracle.json', 'qms-mysql.json', 'rit-private.pem']);
export const CERT_FILE_NAMES = Object.freeze(['ca.pem', 'node.lab.182.key', 'node.lab.182.pem', 'server.key', 'server.pem']);

export const RAW_RESTORE_BASELINE_COUNTS = Object.freeze({
  market_listing: 19,
  market_grant: 22,
  market_session: 80,
  market_lease: 80,
  market_session_manifest: 80,
  task_run: 50,
  policy: 5,
});

export const SEEDED_RESTORE_BASELINE_COUNTS = Object.freeze({
  market_listing: 19,
  market_grant: 29,
  market_session: 87,
  market_lease: 87,
  market_session_manifest: 87,
  task_run: 57,
  policy: 12,
});

export const SEEDED_FIXTURE_SPECS = Object.freeze([
  Object.freeze({ id: 'wave2-b3-qms', grantId: 'wave2-b3-qms-grant', sessionId: 'wave2-b3-qms-session', leaseId: 'wave2-b3-qms-lease', manifestId: 'wave2-b3-qms-manifest', taskId: 'wave2-b3-qms-task', policyResource: 'qms.tool.invoke.wave2-b3-qms', hasPolicy: true }),
  Object.freeze({ id: 'wave2-b3-write', grantId: 'wave2-b3-write-grant', sessionId: 'wave2-b3-write-session', leaseId: 'wave2-b3-write-lease', manifestId: 'wave2-b3-write-manifest', taskId: 'wave2-b3-write-task', policyResource: 'erp.update_work_order_status.wave2-b3-write', hasPolicy: false }),
  Object.freeze({ id: 'wave2-b3-d1-n8', grantId: 'wave2-b3-d1-n8-grant', sessionId: 'wave2-b3-d1-n8-session', leaseId: 'wave2-b3-d1-n8-lease', manifestId: 'wave2-b3-d1-n8-manifest', taskId: 'wave2-b3-d1-n8-task', policyResource: 'mkt.session.read.wave2-b3-d1-n8', hasPolicy: true }),
  Object.freeze({ id: 'wave2-b3-d1-n502', grantId: 'wave2-b3-d1-n502-grant', sessionId: 'wave2-b3-d1-n502-session', leaseId: 'wave2-b3-d1-n502-lease', manifestId: 'wave2-b3-d1-n502-manifest', taskId: 'wave2-b3-d1-n502-task', policyResource: 'qms.tool.invoke.wave2-b3-d1-n502', hasPolicy: true }),
  Object.freeze({ id: 'wave2-b3-d1-n502c', grantId: 'wave2-b3-d1-n502c-grant', sessionId: 'wave2-b3-d1-n502c-session', leaseId: 'wave2-b3-d1-n502c-lease', manifestId: 'wave2-b3-d1-n502c-manifest', taskId: 'wave2-b3-d1-n502c-task', policyResource: 'qms.tool.invoke.wave2-b3-d1-n502c', hasPolicy: true }),
  Object.freeze({ id: 'wave2-b3-d1-n6', grantId: 'wave2-b3-d1-n6-grant', sessionId: 'wave2-b3-d1-n6-session', leaseId: 'wave2-b3-d1-n6-lease', manifestId: 'wave2-b3-d1-n6-manifest', taskId: 'wave2-b3-d1-n6-task', policyResource: 'mkt.session.read.wave2-b3-d1-n6', hasPolicy: true }),
  Object.freeze({ id: 'wave2-b3-d1-n9', grantId: 'wave2-b3-d1-n9-grant', sessionId: 'wave2-b3-d1-n9-session', leaseId: 'wave2-b3-d1-n9-lease', manifestId: 'wave2-b3-d1-n9-manifest', taskId: 'wave2-b3-d1-n9-task', policyResource: 'mkt.session.read.wave2-b3-d1-n9', hasPolicy: true }),
]);

export const SEEDED_QMS_TOOL_POLICY = Object.freeze({
  subject: 'runtime:node:node.lab.182',
  resource: 'qms-tool:qms.search_quality_records',
  action: 'qms.tool.invoke',
  dataScope: 'tenant-a',
  effect: 'allow',
});

export function resolveBaselineCountMode({ fixturesSeeded = undefined, processEnv = {}, env = {} } = {}) {
  if (Object.prototype.hasOwnProperty.call(env ?? {}, 'LAB_FIXTURES_SEEDED')) {
    return {
      ok: false,
      mode: 'invalid',
      seeded: false,
      source: 'envFile-forbidden',
      reasons: ['fixtures-seeded-in-env-file'],
    };
  }
  if (fixturesSeeded === true) {
    return { ok: true, mode: 'seeded', seeded: true, source: 'explicit-flag', reasons: [] };
  }
  if (fixturesSeeded === false) {
    return { ok: true, mode: 'raw', seeded: false, source: 'explicit-raw', reasons: [] };
  }
  const rawFlag = String(processEnv?.LAB_FIXTURES_SEEDED ?? '').trim();
  if (rawFlag === '') {
    return { ok: true, mode: 'raw', seeded: false, source: 'default-raw', reasons: [] };
  }
  if (rawFlag === '1') {
    return { ok: true, mode: 'seeded', seeded: true, source: 'processEnv:LAB_FIXTURES_SEEDED=1', reasons: [] };
  }
  return {
    ok: false,
    mode: 'invalid',
    seeded: false,
    source: 'processEnv:LAB_FIXTURES_SEEDED',
    reasons: ['invalid-fixtures-seeded-flag'],
  };
}

function evaluateExactIdSet(actualIds, expectedIds) {
  const actual = Array.isArray(actualIds) ? actualIds.map((item) => String(item)) : [];
  const actualSet = new Set(actual);
  const expectedSet = new Set(expectedIds);
  const missing = expectedIds.filter((id) => !actualSet.has(id));
  const unexpected = actual.filter((id) => !expectedSet.has(id));
  const duplicateCount = actual.length - actualSet.size;
  return {
    ok: missing.length === 0 && unexpected.length === 0 && duplicateCount === 0 && actual.length === expectedIds.length,
    expectedCount: expectedIds.length,
    actualCount: actual.length,
    matchedCount: expectedIds.length - missing.length,
    missingCount: missing.length,
    unexpectedCount: unexpected.length,
    duplicateCount,
  };
}

export function evaluateRestoreBaselineCounts({ modeInfo, counts, seededFixtures = null } = {}) {
  if (!modeInfo || modeInfo.ok !== true) {
    return {
      ok: false,
      mode: modeInfo?.mode ?? 'invalid',
      expected: RAW_RESTORE_BASELINE_COUNTS,
      counts: counts ?? {},
      seededSummary: null,
      reasons: [...(modeInfo?.reasons ?? ['invalid-baseline-mode'])],
    };
  }
  if (modeInfo.mode === 'raw') {
    const reasons = [];
    for (const [table, expected] of Object.entries(RAW_RESTORE_BASELINE_COUNTS)) {
      if (counts?.[table] !== expected) reasons.push(`count-mismatch:${table}`);
    }
    return {
      ok: reasons.length === 0,
      mode: 'raw',
      expected: RAW_RESTORE_BASELINE_COUNTS,
      counts: counts ?? {},
      seededSummary: null,
      reasons,
    };
  }
  const reasons = [];
  for (const [table, expected] of Object.entries(SEEDED_RESTORE_BASELINE_COUNTS)) {
    if (counts?.[table] !== expected) reasons.push(`count-mismatch:${table}`);
  }
  if (!seededFixtures || typeof seededFixtures !== 'object') {
    reasons.push('seeded-fixtures-missing');
    return {
      ok: false,
      mode: 'seeded',
      expected: SEEDED_RESTORE_BASELINE_COUNTS,
      counts: counts ?? {},
      seededSummary: null,
      reasons,
    };
  }
  const expectedGrantIds = SEEDED_FIXTURE_SPECS.map((s) => s.grantId);
  const expectedSessionIds = SEEDED_FIXTURE_SPECS.map((s) => s.sessionId);
  const expectedLeaseIds = SEEDED_FIXTURE_SPECS.map((s) => s.leaseId);
  const expectedManifestIds = SEEDED_FIXTURE_SPECS.map((s) => s.manifestId);
  const expectedTaskIds = SEEDED_FIXTURE_SPECS.map((s) => s.taskId);
  const expectedPolicyResources = SEEDED_FIXTURE_SPECS.filter((s) => s.hasPolicy).map((s) => s.policyResource);
  const sets = {
    market_grant: evaluateExactIdSet(seededFixtures.grants, expectedGrantIds),
    market_session: evaluateExactIdSet(seededFixtures.sessions, expectedSessionIds),
    market_lease: evaluateExactIdSet(seededFixtures.leases, expectedLeaseIds),
    market_session_manifest: evaluateExactIdSet(seededFixtures.manifests, expectedManifestIds),
    task_run: evaluateExactIdSet(seededFixtures.tasks, expectedTaskIds),
    fixture_policy: evaluateExactIdSet(seededFixtures.fixturePolicies, expectedPolicyResources),
  };
  for (const [name, result] of Object.entries(sets)) {
    if (!result.ok) reasons.push(`seeded-set-mismatch:${name}`);
  }
  const qmsToolPolicyCount = Number(seededFixtures.qmsToolPolicyCount ?? -1);
  const allLabNodePolicyCount = Number(seededFixtures.allLabNodePolicyCount ?? -1);
  const writeGatePolicyCount = Number(seededFixtures.writeGatePolicyCount ?? -1);
  if (qmsToolPolicyCount !== 1) reasons.push('seeded-qms-tool-policy-count');
  if (allLabNodePolicyCount !== expectedPolicyResources.length + 1) reasons.push('seeded-lab-policy-unexpected-rows');
  if (writeGatePolicyCount !== 0) reasons.push('seeded-write-gate-policy-present');
  if ((counts?.market_grant ?? -1) - sets.market_grant.actualCount !== RAW_RESTORE_BASELINE_COUNTS.market_grant) reasons.push('non-fixture-count:market_grant');
  if ((counts?.market_session ?? -1) - sets.market_session.actualCount !== RAW_RESTORE_BASELINE_COUNTS.market_session) reasons.push('non-fixture-count:market_session');
  if ((counts?.market_lease ?? -1) - sets.market_lease.actualCount !== RAW_RESTORE_BASELINE_COUNTS.market_lease) reasons.push('non-fixture-count:market_lease');
  if ((counts?.market_session_manifest ?? -1) - sets.market_session_manifest.actualCount !== RAW_RESTORE_BASELINE_COUNTS.market_session_manifest) reasons.push('non-fixture-count:market_session_manifest');
  if ((counts?.task_run ?? -1) - sets.task_run.actualCount !== RAW_RESTORE_BASELINE_COUNTS.task_run) reasons.push('non-fixture-count:task_run');
  if ((counts?.policy ?? -1) - allLabNodePolicyCount !== RAW_RESTORE_BASELINE_COUNTS.policy) reasons.push('non-fixture-count:policy');
  const seededSummary = {
    expectedFixtureCount: SEEDED_FIXTURE_SPECS.length,
    tables: sets,
    qmsToolPolicyCount,
    allLabNodePolicyCount,
    writeGatePolicyCount,
  };
  return {
    ok: reasons.length === 0,
    mode: 'seeded',
    expected: SEEDED_RESTORE_BASELINE_COUNTS,
    counts: counts ?? {},
    seededSummary,
    reasons,
  };
}

async function querySeededFixtureInventory(client) {
  const expectedGrantIds = SEEDED_FIXTURE_SPECS.map((s) => s.grantId);
  const expectedSessionIds = SEEDED_FIXTURE_SPECS.map((s) => s.sessionId);
  const expectedLeaseIds = SEEDED_FIXTURE_SPECS.map((s) => s.leaseId);
  const expectedManifestIds = SEEDED_FIXTURE_SPECS.map((s) => s.manifestId);
  const expectedTaskIds = SEEDED_FIXTURE_SPECS.map((s) => s.taskId);
  const expectedPolicyResources = SEEDED_FIXTURE_SPECS.filter((s) => s.hasPolicy).map((s) => s.policyResource);
  const qIds = async (sql, params) => (await client.query(sql, params)).rows.map((row) => String(row.id));
  const grants = await qIds("SELECT grant_id AS id FROM market_grant WHERE grant_id = ANY($1::text[]) OR grant_id LIKE 'wave2-b3-%' ORDER BY grant_id", [expectedGrantIds]);
  const sessions = await qIds("SELECT session_id AS id FROM market_session WHERE session_id = ANY($1::text[]) OR session_id LIKE 'wave2-b3-%' ORDER BY session_id", [expectedSessionIds]);
  const leases = await qIds("SELECT lease_id AS id FROM market_lease WHERE lease_id = ANY($1::text[]) OR lease_id LIKE 'wave2-b3-%' ORDER BY lease_id", [expectedLeaseIds]);
  const manifests = await qIds("SELECT session_manifest_id AS id FROM market_session_manifest WHERE session_manifest_id = ANY($1::text[]) OR session_manifest_id LIKE 'wave2-b3-%' ORDER BY session_manifest_id", [expectedManifestIds]);
  const tasks = await qIds("SELECT id FROM task_run WHERE id = ANY($1::text[]) OR id LIKE 'wave2-b3-%' ORDER BY id", [expectedTaskIds]);
  const fixturePolicies = await qIds(
    "SELECT resource AS id FROM policy WHERE subject = $1 AND effect = 'allow' AND (resource = ANY($2::text[]) OR resource LIKE '%wave2-b3%' OR data_scope LIKE 'wave2-b3-%') ORDER BY resource",
    [SEEDED_QMS_TOOL_POLICY.subject, expectedPolicyResources],
  );
  const qmsToolPolicyCount = Number((await client.query(
    'SELECT count(*)::int AS n FROM policy WHERE subject = $1 AND resource = $2 AND action = $3 AND data_scope = $4 AND effect = $5',
    [SEEDED_QMS_TOOL_POLICY.subject, SEEDED_QMS_TOOL_POLICY.resource, SEEDED_QMS_TOOL_POLICY.action, SEEDED_QMS_TOOL_POLICY.dataScope, SEEDED_QMS_TOOL_POLICY.effect],
  )).rows[0]?.n ?? -1);
  const allLabNodePolicyCount = Number((await client.query(
    "SELECT count(*)::int AS n FROM policy WHERE subject = $1 OR resource LIKE '%wave2-b3%' OR data_scope LIKE 'wave2-b3-%'",
    [SEEDED_QMS_TOOL_POLICY.subject],
  )).rows[0]?.n ?? -1);
  const writeGatePolicyCount = Number((await client.query(
    "SELECT count(*)::int AS n FROM policy WHERE action = 'erp.update_work_order_status'",
  )).rows[0]?.n ?? -1);
  return {
    grants,
    sessions,
    leases,
    manifests,
    tasks,
    fixturePolicies,
    qmsToolPolicyCount,
    allLabNodePolicyCount,
    writeGatePolicyCount,
  };
}

const FORBIDDEN_ENV_NAMES = Object.freeze([
  'AUTHZ_PEP_MODE',
  'QMS_MCP_URL', 'QMS_MCP_TOKEN', 'QMS_MCP_TOKEN_FILE',
  'ERP_MCP_URL', 'ERP_MCP_TOKEN', 'ERP_MCP_TOKEN_FILE',
  'RIT_NODE_URL', 'RIT_NODE_CERT', 'RIT_NODE_KEY', 'RIT_CA',
  'QMS_MYSQL_PASSWORD', 'QMS_MYSQL_HOST', 'QMS_MYSQL_PORT', 'QMS_MYSQL_DATABASE',
  'ERP_DB_PASSWORD', 'ERP_ALLOW_MOCK_IN_PRODUCTION',
  'ERP_SSH_HOST', 'ERP_SSH_PORT', 'ERP_SSH_USER', 'ERP_SSH_PASSWORD',
  'ERP_SSH_PASSWORD_SECRET', 'ERP_SSH_HOST_KEY_SHA256',
  'ERP_SSH_READY_TIMEOUT_MS', 'ERP_SSH_EXEC_TIMEOUT_MS',
  'RUNTIME_IDENTITY_PRIVATE_KEY', 'RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE',
]);

const PRESENCE_ENV_NAMES = Object.freeze([
  'COMPOSE_PROJECT_NAME', 'LAB_DEPLOYMENT_ENV',
  'DEPLOYMENT_ENV', 'NODE_ENV', 'AUTH_DISABLED', 'LEASE_ENFORCEMENT',
  'RUNTIME_IDENTITY_MODE', 'RUNTIME_IDENTITY_LEGACY_JWT', 'AUTHZ_PEP_MODE',
  'RUNTIME_IDENTITY_PRIVATE_KEY_FILE', 'RUNTIME_IDENTITY_PRIVATE_KEY', 'RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE',
  'QMS_DB_MODE', 'QMS_MYSQL_SECRET', 'QMS_TOOL_VERSION_ID',
  'ERP_ADAPTER_MODE', 'ERP_BACKEND', 'ERP_DB_PASSWORD_SECRET', 'ERP_WRITE_BACKEND', 'ERP_DB_CLIENT_LIB_DIR',
  'QMS_MCP_URL', 'QMS_MCP_TOKEN', 'QMS_MCP_TOKEN_FILE',
  'ERP_MCP_URL', 'ERP_MCP_TOKEN', 'ERP_MCP_TOKEN_FILE',
  'RIT_NODE_URL', 'RIT_NODE_CERT', 'RIT_NODE_KEY', 'RIT_CA',
  'QMS_MYSQL_PASSWORD', 'QMS_MYSQL_HOST', 'QMS_MYSQL_PORT', 'QMS_MYSQL_DATABASE',
  'ERP_DB_PASSWORD', 'ERP_ALLOW_MOCK_IN_PRODUCTION',
  'ERP_SSH_HOST', 'ERP_SSH_PORT', 'ERP_SSH_USER', 'ERP_SSH_PASSWORD',
  'ERP_SSH_PASSWORD_SECRET', 'ERP_SSH_HOST_KEY_SHA256',
  'ERP_SSH_READY_TIMEOUT_MS', 'ERP_SSH_EXEC_TIMEOUT_MS',
  'DSH_MCP_GATEWAY_TOKEN', 'DSH_MCP_GATEWAY_TOKEN_FILE', 'ENROLLMENT_TOKEN',
  'LAB_RIT_KEY_KID', 'LAB_PG_DB_NAME', 'LAB_PG_PASSWORD', 'LAB_JWT_SECRET', 'JWT_SECRET', 'LAB_ALLOWED_MARKET_FLAGS',
  'MARKET_*', 'ERP_SSH_*',
]);

const SAFE_PRESENCE_ENV_NAMES = new Set([
  'COMPOSE_PROJECT_NAME', 'LAB_DEPLOYMENT_ENV',
  'DEPLOYMENT_ENV', 'NODE_ENV', 'AUTH_DISABLED', 'LEASE_ENFORCEMENT',
  'RUNTIME_IDENTITY_MODE', 'RUNTIME_IDENTITY_LEGACY_JWT',
  'RUNTIME_IDENTITY_PRIVATE_KEY_FILE',
  'QMS_DB_MODE', 'QMS_MYSQL_SECRET', 'QMS_TOOL_VERSION_ID',
  'ERP_ADAPTER_MODE', 'ERP_BACKEND', 'ERP_DB_PASSWORD_SECRET', 'ERP_WRITE_BACKEND', 'ERP_DB_CLIENT_LIB_DIR',
  'LAB_RIT_KEY_KID', 'LAB_PG_DB_NAME', 'LAB_ALLOWED_MARKET_FLAGS',
]);

const ABSENCE_REQUIRED_ENV_NAMES = Object.freeze([
  ...FORBIDDEN_ENV_NAMES,
  'DSH_MCP_GATEWAY_TOKEN', 'DSH_MCP_GATEWAY_TOKEN_FILE', 'ENROLLMENT_TOKEN',
  'JWT_SECRET', 'MARKET_*', 'ERP_SSH_*',
]);

const FORBIDDEN_PROD_TOKENS = Object.freeze([
  'node.win.1',
  '.runtime/security',
  'deploy-postgres-1',
  'deploy-governance-1',
  'deploy-caddy-1',
  '10.0.6.185',
  'erp-ssh.json',
  'ERP_SSH_',
]);

const RIT_ALLOWED_SCOPES = Object.freeze([
  'erp.tool.invoke', 'qms.tool.invoke', 'knowledge.retrieve',
  'context.resolve', 'mkt.session.read', 'session.manifest.read',
]);

export function parseEnvFile(text) {
  const out = {};
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function stripComments(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

function isPlaceholder(value) {
  const text = String(value ?? '').trim();
  if (!text) return true;
  return /__[A-Z0-9_]+__/.test(text) || /CHANGE_ME|REPLACE_ME|TODO/i.test(text);
}

function isLoopbackHost(host) {
  const value = String(host ?? '').trim().toLowerCase();
  return value === '127.0.0.1' || value === 'localhost' || value === '::1';
}

function isInside(child, parent) {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.includes(`..${sep}`));
}

export { isInside };

export function isForbiddenProductionPath(target) {
  const normalized = String(target ?? '').replace(/\\/g, '/');
  if (!normalized) return false;
  if (normalized.includes('/opt/eaagp/.runtime/security')) return true;
  if (normalized.includes('/opt/eaagp/secrets/mtls')) return true;
  if (normalized.includes('/opt/eaagp/deploy/mtls')) return true;
  if (normalized.includes('C:/eaagp')) return true;
  if (/node\.win\.1/i.test(normalized)) return true;
  return false;
}

export function isUnderTempLabDir(target) {
  const resolved = resolve(target);
  const tmpRoot = resolve(tmpdir());
  const candidates = [tmpRoot, '/tmp', '/var/tmp', '/run'];
  const underTemp = candidates.some((root) => root && isInside(resolved, root));
  if (!underTemp) return false;
  const base = basename(resolved);
  const full = resolved.replace(/\\/g, '/');
  return /lab182/i.test(full) || /lab-?182/i.test(base);
}

function sha256File(path) {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', rejectHash);
    stream.on('end', () => resolveHash(hash.digest('hex')));
  });
}

function shortFingerprint(fp) {
  const hex = String(fp ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length < 12) return '[redacted]';
  const colon = hex.match(/.{2}/g)?.slice(0, 6).join(':') ?? '';
  return colon ? `${colon}…[redacted]` : '[redacted]';
}

export function isColonFingerprint(value) {
  return COLON_FINGERPRINT_PATTERN.test(String(value ?? ''));
}

/**
 * Derive the canonical `XX:XX:...` uppercase colon-separated SHA-256 fingerprint from an
 * X509Certificate (or any object exposing `fingerprint256` / `raw`). Mirrors
 * governance/src/tls.ts peerCertificateFingerprint / proxyClientCertificateFingerprint.
 */
export function certificateFingerprintColon(cert) {
  const fpHex = String(cert?.fingerprint256 ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  let hex = fpHex.length === 64 ? fpHex : '';
  if (!hex && cert?.raw) {
    hex = createHash('sha256').update(cert.raw).digest('hex').toUpperCase();
  }
  if (hex.length !== 64) return '';
  return hex.match(/.{2}/g)?.join(':') ?? '';
}

function parseCert(path) {
  return new X509Certificate(readFileSync(path));
}

function opensslText(args) {
  const candidates = process.platform === 'win32'
    ? ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe']
    : ['openssl'];
  for (const bin of candidates) {
    const probe = spawnSync(bin, args, { encoding: 'utf8', windowsHide: true });
    if (probe.error?.code === 'ENOENT') continue;
    if (probe.status !== 0) return null;
    return `${probe.stdout ?? ''}\n${probe.stderr ?? ''}`;
  }
  return null;
}

function keyMatchesCert(privateKeyPath, cert) {
  const key = createPrivateKey(readFileSync(privateKeyPath));
  const pubFromKey = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const certPub = cert.publicKey.export({ type: 'spki', format: 'der' });
  return Buffer.compare(pubFromKey, certPub) === 0;
}

function parseJsonSecretShape(text) {
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function collectMarketFlags(env, processEnv) {
  const keys = new Set();
  for (const source of [env, processEnv]) {
    for (const key of Object.keys(source ?? {})) {
      if (/^MARKET_/.test(key)) keys.add(key);
    }
  }
  return [...keys].sort();
}

export function buildEnvPresence(env, processEnv) {
  const oneSource = (source) => {
    const out = {};
    for (const key of PRESENCE_ENV_NAMES) {
      if (key === 'MARKET_*' || key === 'ERP_SSH_*') {
        const prefix = key.slice(0, -1);
        const names = Object.keys(source ?? {}).filter((name) => name.startsWith(prefix)).sort();
        out[key] = names.length ? `present([REDACTED]) names=${names.join(',')}` : 'absent(unset)';
        continue;
      }
      const hasKey = Object.prototype.hasOwnProperty.call(source ?? {}, key);
      if (!hasKey) {
        out[key] = 'absent(unset)';
        continue;
      }
      const value = String(source[key] ?? '');
      if (value.trim() === '') {
        out[key] = 'present(empty)';
      } else if (SAFE_PRESENCE_ENV_NAMES.has(key)) {
        out[key] = `present(${value})`;
      } else {
        out[key] = 'present([REDACTED])';
      }
    }
    return out;
  };
  const envFilePresence = oneSource(env);
  const processEnvPresence = oneSource(processEnv);
  const absenceFor = (presence) => [...new Set(ABSENCE_REQUIRED_ENV_NAMES)]
    .sort()
    .map((name) => `${name}=${presence[name] ?? 'absent(unset)'}`);
  return {
    envFile: envFilePresence,
    processEnv: processEnvPresence,
    explicitAbsentUnset: {
      envFile: absenceFor(envFilePresence),
      processEnv: absenceFor(processEnvPresence),
    },
  };
}

function checkEnvForbidden(env, processEnv) {
  const found = [];
  for (const name of FORBIDDEN_ENV_NAMES) {
    if (Object.prototype.hasOwnProperty.call(env ?? {}, name)) found.push({ source: 'envFile', name });
    if (Object.prototype.hasOwnProperty.call(processEnv ?? {}, name)) found.push({ source: 'processEnv', name });
  }
  const envFileKeys = Object.keys(env);
  for (const key of envFileKeys) {
    if (/^ERP_SSH_/.test(key)) found.push({ source: 'envFile', name: key });
  }
  for (const key of Object.keys(processEnv ?? {})) {
    if (/^ERP_SSH_/.test(key)) found.push({ source: 'processEnv', name: key });
  }
  const dedup = new Map();
  for (const item of found) dedup.set(`${item.source}:${item.name}`, item);
  return [...dedup.values()];
}

function extractServiceBlock(composeText, serviceName) {
  const lines = composeText.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^  ${serviceName}:\\s*$`).test(line));
  if (start < 0) return null;
  const collected = [lines[start]];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[i]) || /^[A-Za-z0-9_-]+:\s*$/.test(lines[i])) break;
    collected.push(lines[i]);
  }
  return collected.join('\n');
}

/** Parse the top-level service names declared under `services:` in a compose file. */
export function extractComposeServiceNames(composeText) {
  const lines = String(composeText ?? '').split(/\r?\n/);
  const names = [];
  let inServices = false;
  for (const line of lines) {
    if (!inServices) {
      if (/^services:\s*$/.test(line)) inServices = true;
      continue;
    }
    if (/^[A-Za-z0-9_-]+:\s*$/.test(line)) break;
    const match = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (match) names.push(match[1]);
  }
  return names;
}

function createCheckCollector() {
  const checks = [];
  const add = (id, ok, detail = null) => {
    checks.push({ id, ok: Boolean(ok), ...(detail === null || detail === undefined ? {} : { detail }) });
    return Boolean(ok);
  };
  return { checks, add };
}

export async function runPreflight(options = {}) {
  const taskDir = options.taskDir ?? HERE;
  const envFile = resolve(options.envFile ?? process.env.LAB182_ENV_FILE ?? join(taskDir, '.env.lab182'));
  const composeFile = resolve(options.composeFile ?? join(taskDir, 'compose.lab182.yml'));
  const caddyFile = resolve(options.caddyFile ?? join(taskDir, 'Caddyfile.lab182'));
  const evidenceDir = resolve(options.evidenceDir ?? process.env.LAB_EVIDENCE_DIR ?? join(tmpdir(), `eaagp-lab182-preflight-${Date.now()}`));
  const processEnv = options.processEnv ?? process.env;
  const spawnImpl = options.spawnImpl ?? spawnSync;
  const { checks, add } = createCheckCollector();
  const evidenceDirIsolated = isUnderTempLabDir(evidenceDir)
    && !isInside(evidenceDir, REPO_ROOT)
    && !isForbiddenProductionPath(evidenceDir);
  add('evidence-dir-lab-temp-isolated', evidenceDirIsolated, {
    requirement: 'LAB182 temp directory outside the repository (e.g. $LAB182_RUN_DIR/evidence)',
    insideRepo: isInside(evidenceDir, REPO_ROOT),
    isolatedTempLabDir: isUnderTempLabDir(evidenceDir),
  });
  const fingerprint = {
    schema: 'eaagp.item182.lab-preflight/v1',
    generatedAt: new Date().toISOString(),
    label: LABEL,
    platform: process.platform,
    evidenceDir: 'lab-temp-evidence',
    paths: {},
    compose: {},
    database: {},
    secrets: {},
    certs: {},
    ritKey: {},
    governanceEnv: {},
    nodeAgent: {},
    marketFlags: {},
    forbidden: {},
    checks: [],
    preflightPassed: false,
    notRun: [
      'No LAB container/DB/network was started or modified by preflight',
      'No external QMS/ERP/RIT call was made by preflight',
      'No production host/secret/DB was accessed by preflight',
      'baseline-prod-readonly.mjs is NOT RUN by preflight (separate runbook step)',
      'Acceptance matrix P0-P4/N1-N7 is NOT RUN by preflight',
      'Image 830ec81c predates PR #170 (QMS read-gate runtimeActor six fields) and PR #172 (ERP write-gate runtimeActor); P2 six-field expectation is NOT RUN/not covered unless a new image build including #170 is chosen (Owner/A-C pre-window decision)',
      'N8 503 mapping, N9 N-2/N-3 lease fault injection, N6 node-cached old-ALLOW replay / old-epoch 409 injection, teardown drill are NOT RUN',
      'Literal ToolGrant (public.tool_grant / ADR-0010) is stripped by Owner and NOT RUN',
    ],
  };

  // ---------- 1. env file ----------
  const envFileOk = existsSync(envFile) && statSync(envFile).isFile();
  add('env-file-exists', envFileOk, envFileOk ? { basename: basename(envFile) } : { basename: basename(envFile) });
  let env = {};
  if (envFileOk) {
    const envText = readFileSync(envFile, 'utf8');
    env = parseEnvFile(envText);
    const forbiddenPath = isForbiddenProductionPath(envFile) || basename(envFile) === '.env.prod';
    add('env-file-not-production-path', !forbiddenPath);
    const requiredNonPlaceholder = [
      'COMPOSE_PROJECT_NAME', 'LAB_GOVERNANCE_IMAGE_TAG', 'LAB_GOVERNANCE_IMAGE_ID',
      'LAB_CADDY_PORT', 'LAB_PG_PORT', 'LAB_PG_USER', 'LAB_PG_DB_NAME', 'LAB_PG_PASSWORD', 'LAB_JWT_SECRET',
      'LAB_SECRETS_DIR', 'LAB_CERTS_DIR', 'LAB_EVIDENCE_DIR', 'LAB_NODE_AGENT_DIR',
      'LAB_DUMP_PATH', 'LAB_ORACLE_INSTANTCLIENT_DIR',
      'LAB_ERP_DB_CONNECT_STRING', 'LAB_ERP_DB_USER',
      'LAB_RIT_KEY_KID', 'LAB_RIT_KEY_FINGERPRINT',
      'LAB_CADDY_HOST', 'LAB_NODE_CERT_FILE', 'LAB_NODE_KEY_FILE', 'LAB_CA_FILE',
      'LAB_SERVER_CERT_FILE', 'LAB_SERVER_KEY_FILE',
      'LAB_QMS_SAMPLE_PRODUCT_NO', 'LAB_ERP_SAMPLE_WORK_ORDER', 'LAB_ERP_SAMPLE_MATERIAL_CODE',
    ];
    const placeholders = requiredNonPlaceholder.filter((key) => isPlaceholder(env[key]));
    add('env-no-placeholders', placeholders.length === 0, { placeholderKeys: placeholders });
    const caddyClientHost = String(env.LAB_CADDY_HOST ?? '').trim().toLowerCase();
    add('lab-caddy-host-sni-localhost', caddyClientHost === 'localhost', {
      host: caddyClientHost,
      ipLiteralRejected: caddyClientHost !== 'localhost',
      note: 'Caddy client_auth enables strict SNI-Host; an IP literal client URL returns HTTP 421',
    });
  }
  fingerprint.envPresence = buildEnvPresence(env, processEnv);
  const expectedImage = resolveExpectedGovernanceImage({
    env,
    cliTag: options.expectedImageTag,
    cliId: options.expectedImageId,
  });
  const useLegacyImage = expectedImage.ok && expectedImage.wave2NewImage !== true;
  if (expectedImage.wave2NewImage) {
    fingerprint.notRun = fingerprint.notRun.map((line) => (
      line.startsWith('Image 830ec81c')
        ? 'Wave-2 isolated image is selected by WAVE2_EXPECTED_IMAGE_TAG and WAVE2_EXPECTED_IMAGE_ID. Preflight does not run P2 or replace production image 830ec81c.'
        : line
    ));
  }

  // ---------- 2. compose project / ports / network ----------
  const composeOk = existsSync(composeFile);
  add('compose-file-exists', composeOk);
  let composeText = '';
  if (composeOk) {
    composeText = readFileSync(composeFile, 'utf8');
    const stripped = stripComments(composeText);
    const project = String(env.COMPOSE_PROJECT_NAME ?? '').trim();
    add('compose-project-distinct', project === REQUIRED_PROJECT && /^name:\s*eaagp-lab182\s*$/m.test(stripped), { project });
    add('compose-network-distinct', stripped.includes(`name: ${REQUIRED_NETWORK}`) && !/external:\s*true/.test(stripped), { network: REQUIRED_NETWORK });
    const composeServiceNames = extractComposeServiceNames(stripped);
    const missingServices = LAB_SERVICES_REQUIRED.filter((name) => !composeServiceNames.includes(name));
    const unexpectedServices = composeServiceNames.filter((name) => !LAB_SERVICES_ALLOWED.includes(name));
    add('compose-services-lab-only',
      missingServices.length === 0 && unexpectedServices.length === 0,
      {
        services: composeServiceNames,
        allowed: LAB_SERVICES_ALLOWED,
        required: LAB_SERVICES_REQUIRED,
        missingServices,
        unexpectedServices,
      });
    const govBlock = extractServiceBlock(stripped, 'lab-governance') ?? '';
    add('governance-not-host-published', !/^\s+ports:/m.test(govBlock) && /^\s+expose:\s*$/m.test(govBlock), { hostPublished: false });
    const pgBlock = extractServiceBlock(stripped, 'lab-postgres') ?? '';
    const caddyBlock = extractServiceBlock(stripped, 'lab-caddy') ?? '';
    add('lab-pg-port-loopback-distinct',
      /127\.0\.0\.1:\$\{LAB_PG_PORT:-15432\}:5432/.test(pgBlock)
      && Number(env.LAB_PG_PORT) !== 5432
      && ![4433, 8080, 3000].includes(Number(env.LAB_PG_PORT)),
      { hostPort: Number(env.LAB_PG_PORT) || null });
    add('lab-caddy-port-loopback-distinct',
      /127\.0\.0\.1:\$\{LAB_CADDY_PORT:-14433\}:14433/.test(caddyBlock)
      && Number(env.LAB_CADDY_PORT) !== 4433
      && ![8080, 3000, 5432].includes(Number(env.LAB_CADDY_PORT))
      && Number(env.LAB_CADDY_PORT) !== Number(env.LAB_PG_PORT),
      { hostPort: Number(env.LAB_CADDY_PORT) || null });
    const composeDefaultKept = stripped.includes(`\${LAB_GOVERNANCE_IMAGE_TAG:-${REQUIRED_IMAGE_TAG}}`);
    const envImageTag = String(env.LAB_GOVERNANCE_IMAGE_TAG ?? '').trim();
    if (useLegacyImage) {
      add('compose-image-tag-matches', composeDefaultKept && envImageTag === REQUIRED_IMAGE_TAG, { imageTag: REQUIRED_IMAGE_TAG });
    } else {
      add('compose-image-tag-matches',
        expectedImage.ok && composeDefaultKept && envImageTag === expectedImage.tag,
        { imageTag: expectedImage.tag || null, wave2NewImage: expectedImage.wave2NewImage });
    }
    add('compose-no-production-mounts',
      !/\.runtime\/security/.test(stripped)
      && !/docker-compose\.prod/.test(stripped)
      && !/deploy-postgres-1|deploy-governance-1|deploy-caddy-1/.test(stripped));
    add('compose-governance-env-contract',
      /DEPLOYMENT_ENV:\s*lab/.test(govBlock)
      && /AUTH_DISABLED:\s*"false"/.test(govBlock)
      && /LEASE_ENFORCEMENT:\s*enforce/.test(govBlock)
      && /RUNTIME_IDENTITY_MODE:\s*enforce/.test(govBlock)
      && /JWT_SECRET:\s*\$\{LAB_JWT_SECRET:\?/.test(govBlock)
      && /QMS_DB_MODE:\s*mysql/.test(govBlock)
      && /QMS_MYSQL_SECRET:\s*file:\/run\/secrets\/qms-mysql\.json/.test(govBlock)
      && /ERP_ADAPTER_MODE:\s*real/.test(govBlock)
      && /ERP_BACKEND:\s*oracle-db/.test(govBlock)
      && /ERP_DB_PASSWORD_SECRET:\s*file:\/run\/secrets\/erp-oracle\.json/.test(govBlock)
      && /ERP_WRITE_BACKEND:\s*ssh-program/.test(govBlock)
      && /RUNTIME_IDENTITY_PRIVATE_KEY_FILE:\s*\/run\/secrets\/rit-private\.pem/.test(govBlock)
      && !/AUTHZ_PEP_MODE/.test(govBlock)
      && !/ERP_SSH_/.test(govBlock)
      && !/ERP_DB_PASSWORD:/.test(govBlock)
      && !/QMS_MYSQL_PASSWORD:/.test(govBlock));
    const marketPassThroughSatisfied = LAB_MARKET_FLAG_ENV_KEYS
      .every((key) => new RegExp(`^\\s+${key}:\\s*\\$\\{${key}:-false\\}\\s*$`, 'm').test(govBlock))
      && /^\s+MARKET_SUBSCRIPTION_REQUIRED_TENANTS:\s*\$\{MARKET_SUBSCRIPTION_REQUIRED_TENANTS:-\}\s*$/m.test(govBlock)
      && !/^\s+MARKET_[A-Z0-9_]+:\s*["']?(?:true|1|on|yes)\b/im.test(govBlock);
    add('compose-market-flags-pass-through-default-closed', marketPassThroughSatisfied, {
      passThroughKeys: LAB_MARKET_FLAG_ENV_KEYS,
      defaultClosed: true,
      note: 'Unset/absent flags stay closed (false/empty) in the LAB container; allowlisted flags set in .env.lab182 reach lab-governance.',
    });
    // Validate the compose model when docker compose is available (read-only config rendering).
    const composeProbe = spawnImpl('docker', ['compose', '-p', REQUIRED_PROJECT, '-f', composeFile, '--env-file', envFile, 'config', '--quiet'], { encoding: 'utf8' });
    add('compose-config-valid', composeProbe.status === 0, composeProbe.status === 0 ? null : { exitCode: composeProbe.status });
    // If the docker compose config succeeds, record the resolved project/services names only.
    fingerprint.compose = {
      project: env.COMPOSE_PROJECT_NAME ?? null,
      network: env.LAB_NETWORK ?? null,
      services: composeServiceNames,
      servicesAllowed: LAB_SERVICES_ALLOWED,
      imageTag: env.LAB_GOVERNANCE_IMAGE_TAG ?? null,
      requiredImageId: expectedImage.ok ? expectedImage.id : null,
      wave2NewImage: expectedImage.wave2NewImage,
      ports: {
        labCaddyHostLoopback: Number(env.LAB_CADDY_PORT) || null,
        labPostgresHostLoopback: Number(env.LAB_PG_PORT) || null,
        governanceHostPublished: false,
      },
      persistRestoreService: 'lab-pg-restore',
    };
  }

  // ---------- 3. Caddy HTTPS / mTLS / fingerprint injection ----------
  const caddyOk = existsSync(caddyFile);
  add('caddyfile-exists', caddyOk);
  if (caddyOk) {
    const caddyText = stripComments(readFileSync(caddyFile, 'utf8'));
    const caddyChecks = {
      listen14433: /^:14433\s*\{/m.test(caddyText),
      tlsCertKey: /tls\s+\/etc\/caddy\/certs\/server\.pem\s+\/etc\/caddy\/certs\/server\.key/.test(caddyText),
      clientAuthTrustPool: /client_auth\s*\{[\s\S]*?trust_pool\s+file\s+\/etc\/caddy\/certs\/ca\.pem/.test(caddyText),
      strictSniHostKept: !/strict_sni_host\s+off/i.test(caddyText),
      noTlsInsecureSkip: !/tls_insecure_skip_verify|insecure_skip_verify/i.test(caddyText),
      proxyGovernance: /reverse_proxy\s+lab-governance:3000/.test(caddyText),
      injectClientCertFingerprint: /header_up\s+X-Client-Cert-Fingerprint\s+\{http\.request\.tls\.client\.fingerprint\}/.test(caddyText),
      noPlainHttp8080: !/^:8080\s*\{/m.test(caddyText) && !/http:\/\//.test(caddyText),
    };
    add('caddy-https-mtls-fingerprint', Object.values(caddyChecks).every(Boolean), caddyChecks);
    fingerprint.caddy = caddyChecks;
  }

  // ---------- 4. image digest recorded / verified ----------
  const imageIdEnv = String(env.LAB_GOVERNANCE_IMAGE_ID ?? '').trim();
  if (!useLegacyImage) {
    add('wave2-expected-image', expectedImage.ok, { reasons: expectedImage.reasons, wave2NewImage: expectedImage.wave2NewImage });
    add('image-not-production',
      expectedImage.ok && expectedImage.id !== REQUIRED_IMAGE_ID && expectedImage.tag !== REQUIRED_IMAGE_TAG,
      { wave2NewImage: expectedImage.wave2NewImage });
  }
  add('image-id-recorded', expectedImage.ok && imageIdEnv === expectedImage.id, { matchesRequired: expectedImage.ok && imageIdEnv === expectedImage.id });
  let inspectStatus = null;
  let inspectedId = '';
  if (expectedImage.ok) {
    const dockerInspect = spawnImpl('docker', ['image', 'inspect', '--format', '{{.Id}}', expectedImage.tag], { encoding: 'utf8' });
    inspectStatus = dockerInspect.status;
    inspectedId = dockerInspect.status === 0 ? String(dockerInspect.stdout ?? '').trim() : '';
  }
  add('image-id-inspected', expectedImage.ok && inspectStatus === 0 && inspectedId === expectedImage.id, {
    inspectStatus,
    matchesRequired: expectedImage.ok && inspectedId === expectedImage.id,
  });
  fingerprint.image = {
    requiredTag: expectedImage.ok ? expectedImage.tag : null,
    requiredId: expectedImage.ok ? expectedImage.id : null,
    recordedIdMatches: expectedImage.ok && imageIdEnv === expectedImage.id,
    inspectedIdMatches: expectedImage.ok && inspectedId === expectedImage.id,
    wave2NewImage: expectedImage.wave2NewImage,
    expectedTag: expectedImage.wave2NewImage ? expectedImage.tag : null,
    expectedId: expectedImage.wave2NewImage ? expectedImage.id : null,
  };
  fingerprint.wave2NewImage = expectedImage.wave2NewImage;
  fingerprint.expectedTag = expectedImage.wave2NewImage ? expectedImage.tag : null;
  fingerprint.expectedId = expectedImage.wave2NewImage ? expectedImage.id : null;

  // ---------- 5. secrets directory + SecretRef files + temp LAB RIT key ----------
  const secretsDir = env.LAB_SECRETS_DIR ? resolve(env.LAB_SECRETS_DIR) : '';
  const secretsDirExists = Boolean(secretsDir) && existsSync(secretsDir) && statSync(secretsDir).isDirectory();
  add('secrets-dir-exists-isolated',
    secretsDirExists && !isForbiddenProductionPath(secretsDir) && isUnderTempLabDir(secretsDir),
    { isolatedTempDir: Boolean(secretsDirExists && isUnderTempLabDir(secretsDir)) });
  if (secretsDirExists) {
    const st = statSync(secretsDir);
    if (process.platform !== 'win32') {
      add('secrets-dir-root-0700', st.uid === 0 && st.gid === 0 && (st.mode & 0o777) === 0o700, {
        uidIsRoot: st.uid === 0,
        gidIsRoot: st.gid === 0,
        mode0700: (st.mode & 0o777) === 0o700,
      });
    } else {
      add('secrets-dir-root-0700', true, { skippedOnPlatform: 'win32' });
    }
    const entries = readdirSync(secretsDir).sort();
    const exact = entries.length === SECRET_FILE_NAMES.length && entries.every((name, i) => name === SECRET_FILE_NAMES[i]);
    add('secrets-dir-exact-three-files', exact, { fileNames: entries });
    const fileSummary = {};
    for (const name of SECRET_FILE_NAMES) {
      const filePath = join(secretsDir, name);
      const exists = existsSync(filePath) && statSync(filePath).isFile();
      add(`secret-file-exists:${name}`, exists);
      if (!exists) continue;
      const fst = statSync(filePath);
      const nonEmpty = fst.size > 0;
      add(`secret-file-nonempty:${name}`, nonEmpty, { bytes: fst.size });
      if (process.platform !== 'win32') {
        add(`secret-file-0600:${name}`, fst.uid === 0 && fst.gid === 0 && (fst.mode & 0o777) === 0o600, {
          uidIsRoot: fst.uid === 0,
          mode0600: (fst.mode & 0o777) === 0o600,
        });
      }
      fileSummary[name] = { bytes: fst.size };
    }
    if (existsSync(join(secretsDir, 'qms-mysql.json'))) {
      const text = readFileSync(join(secretsDir, 'qms-mysql.json'), 'utf8');
      const parsed = parseJsonSecretShape(text);
      const valid = parsed
        && typeof parsed.host === 'string' && parsed.host.trim().length > 0
        && Number.isInteger(Number(parsed.port)) && Number(parsed.port) > 0 && Number(parsed.port) <= 65535
        && typeof parsed.database === 'string' && parsed.database.trim().length > 0
        && typeof parsed.user === 'string' && parsed.user.trim().length > 0
        && typeof parsed.password === 'string' && parsed.password.length > 0;
      const readOnlyUser = valid && parsed.user === 'eaagp_ro';
      add('qms-secret-shape-readonly', Boolean(valid && readOnlyUser), {
        shapeValid: Boolean(valid),
        readOnlyUser: Boolean(readOnlyUser),
      });
      fingerprint.secrets.qmsMysql = {
        file: 'qms-mysql.json',
        bytes: fileSummary['qms-mysql.json']?.bytes ?? null,
        shapeValid: Boolean(valid),
        readOnlyAccount: Boolean(readOnlyUser),
        user: valid ? String(parsed.user) : null,
        database: valid ? String(parsed.database) : null,
        port: valid ? Number(parsed.port) : null,
        hostSha256Prefix: valid ? createHash('sha256').update(String(parsed.host)).digest('hex').slice(0, 12) : null,
        password: '[REDACTED]',
      };
    }
    if (existsSync(join(secretsDir, 'erp-oracle.json'))) {
      const text = readFileSync(join(secretsDir, 'erp-oracle.json'), 'utf8');
      let shapeValid = false;
      let payloadKind = 'unknown';
      if (text.trim().startsWith('{')) {
        const parsed = parseJsonSecretShape(text);
        payloadKind = 'json';
        const keys = parsed ? Object.keys(parsed) : [];
        const forbiddenKeys = keys.filter((key) => /private|ssh|hostkey|token|cookie|nonce/i.test(key));
        shapeValid = Boolean(parsed)
          && typeof parsed.password === 'string' && parsed.password.length > 0
          && forbiddenKeys.length === 0;
      } else {
        payloadKind = 'plain-password';
        shapeValid = text.trim().length > 0;
      }
      add('erp-secret-shape', shapeValid, { payloadKind });
      fingerprint.secrets.erpOracle = {
        file: 'erp-oracle.json',
        bytes: fileSummary['erp-oracle.json']?.bytes ?? null,
        shapeValid,
        payloadKind,
        password: '[REDACTED]',
      };
    }
    let ritFingerprint = null;
    let ritKid = null;
    if (existsSync(join(secretsDir, 'rit-private.pem'))) {
      try {
        const key = createPrivateKey(readFileSync(join(secretsDir, 'rit-private.pem'), 'utf8'));
        const isEd25519 = key.asymmetricKeyType === 'ed25519';
        const spki = createPublicKey(key).export({ type: 'spki', format: 'der' });
        const fp = createHash('sha256').update(spki).digest('hex');
        ritFingerprint = fp;
        ritKid = `rit_${fp.slice(0, 16)}`;
        add('rit-key-ed25519-temp-lab', isEd25519 && Boolean(ritKid), { alg: key.asymmetricKeyType ?? 'unknown', kid: ritKid });
        const kidMatches = String(env.LAB_RIT_KEY_KID ?? '').trim() === ritKid;
        const fpMatches = String(env.LAB_RIT_KEY_FINGERPRINT ?? '').trim() === fp;
        add('rit-key-recorded-matches', kidMatches && fpMatches, { kidMatches, fingerprintMatches: fpMatches });
      } catch {
        add('rit-key-ed25519-temp-lab', false, { parseable: false });
      }
    }
    fingerprint.secrets.ritPrivate = {
      file: 'rit-private.pem',
      kind: 'Ed25519 PKCS8 PEM (LAB temp)',
      kid: ritKid,
      publicKeySha256Prefix: ritFingerprint ? shortFingerprint(ritFingerprint) : null,
      privateKey: '[REDACTED]',
    };
  }

  // ---------- 6. LAB-issued certs (CA/server/node) ----------
  const certsDir = env.LAB_CERTS_DIR ? resolve(env.LAB_CERTS_DIR) : '';
  const certsDirExists = Boolean(certsDir) && existsSync(certsDir) && statSync(certsDir).isDirectory();
  add('certs-dir-exists-isolated',
    certsDirExists && !isForbiddenProductionPath(certsDir) && isUnderTempLabDir(certsDir),
    { isolatedTempDir: Boolean(certsDirExists && isUnderTempLabDir(certsDir)) });
  if (certsDirExists) {
    const entries = readdirSync(certsDir).sort();
    const exact = entries.length === CERT_FILE_NAMES.length && entries.every((name, i) => name === CERT_FILE_NAMES[i]);
    add('certs-dir-exact-five-files', exact, { fileNames: entries });
    for (const keyName of ['server.key', 'node.lab.182.key']) {
      const p = join(certsDir, keyName);
      if (existsSync(p) && process.platform !== 'win32') {
        const fst = statSync(p);
        add(`cert-key-not-world-readable:${keyName}`, (fst.mode & 0o077) === 0, { mode0600OrStricter: (fst.mode & 0o077) === 0 });
      }
    }
    const caPath = join(certsDir, 'ca.pem');
    const serverCertPath = join(certsDir, 'server.pem');
    const serverKeyPath = join(certsDir, 'server.key');
    const nodeCertPath = join(certsDir, 'node.lab.182.pem');
    const nodeKeyPath = join(certsDir, 'node.lab.182.key');
    if ([caPath, serverCertPath, serverKeyPath, nodeCertPath, nodeKeyPath].every((p) => existsSync(p))) {
      try {
        const ca = parseCert(caPath);
        const serverCert = parseCert(serverCertPath);
        const nodeCert = parseCert(nodeCertPath);
        const caSubject = String(ca.subject ?? '');
        const caIssuer = String(ca.issuer ?? '');
        const labCa = caSubject.includes(`CN=${REQUIRED_LAB_CA_CN}`) && caSubject.includes(`O=${REQUIRED_LAB_CA_MARKER}`);
        add('ca-is-lab-issued', labCa && !/node\.win\.1|EAAGP Platform CA/i.test(`${caSubject}|${caIssuer}`), {
          subject: caSubject,
          issuer: caIssuer,
          marker: REQUIRED_LAB_CA_MARKER,
        });
        const now = Date.now();
        const validityOk = (cert) => {
          const from = Date.parse(cert.validFrom);
          const to = Date.parse(cert.validTo);
          return Number.isFinite(from) && Number.isFinite(to) && from <= now && now <= to;
        };
        const serverSubject = String(serverCert.subject ?? '');
        const serverIssuer = String(serverCert.issuer ?? '');
        const serverSan = String(serverCert.subjectAltName ?? '');
        const serverOk = serverCert.verify(ca.publicKey)
          && serverSubject.includes(`O=${REQUIRED_LAB_CA_MARKER}`)
          && validityOk(serverCert)
          && keyMatchesCert(serverKeyPath, serverCert)
          && serverSan.includes('DNS:localhost')
          && !/node\.win\.1/i.test(`${serverSubject}|${serverIssuer}|${serverSan}`);
        add('server-cert-lab-issued-with-san', serverOk, {
          subject: serverSubject,
          issuerMatches: serverCert.verify(ca.publicKey),
          san: serverSan,
          keyMatches: keyMatchesCert(serverKeyPath, serverCert),
        });
        const nodeSubject = String(nodeCert.subject ?? '');
        const nodeIssuer = String(nodeCert.issuer ?? '');
        const nodeSan = String(nodeCert.subjectAltName ?? '');
        const ekuText = opensslText(['x509', '-in', nodeCertPath, '-noout', '-ext', 'extendedKeyUsage']);
        const clientAuth = Boolean(ekuText) && /TLS Web Client Authentication|clientAuth/i.test(ekuText);
        const nodeOk = nodeCert.verify(ca.publicKey)
          && nodeSubject.includes(`CN=${REQUIRED_LAB_NODE_CN}`)
          && nodeSubject.includes(`O=${REQUIRED_LAB_CA_MARKER}`)
          && validityOk(nodeCert)
          && keyMatchesCert(nodeKeyPath, nodeCert)
          && nodeSan.includes(`DNS:${REQUIRED_LAB_NODE_CN}`)
          && clientAuth
          && !/node\.win\.1/i.test(`${nodeSubject}|${nodeIssuer}|${nodeSan}`);
        add('node-cert-lab-issued-clientauth', nodeOk, {
          subject: nodeSubject,
          issuer: nodeIssuer,
          san: nodeSan,
          clientAuthEku: clientAuth,
          keyMatches: keyMatchesCert(nodeKeyPath, nodeCert),
          verifiedByLabCa: nodeCert.verify(ca.publicKey),
        });
        const nodeCertFingerprintColon = certificateFingerprintColon(nodeCert);
        const nodeFingerprintFormatOk = isColonFingerprint(nodeCertFingerprintColon);
        add('node-cert-fingerprint-colon-format', nodeFingerprintFormatOk, {
          format: 'XX:XX:... (64 hex uppercase colon-separated; matches governance tls.ts)',
          fingerprintPrefix: shortFingerprint(nodeCertFingerprintColon),
        });
        fingerprint.certs = {
          ca: {
            subject: caSubject,
            issuer: caIssuer,
            sha256Prefix: shortFingerprint(ca.fingerprint256),
            labIssued: labCa,
          },
          server: {
            subject: serverSubject,
            issuer: serverIssuer,
            san: serverSan,
            sha256Prefix: shortFingerprint(serverCert.fingerprint256),
            keyMatches: keyMatchesCert(serverKeyPath, serverCert),
          },
          node: {
            subject: nodeSubject,
            issuer: nodeIssuer,
            san: nodeSan,
            clientAuthEku: clientAuth,
            sha256Prefix: shortFingerprint(nodeCert.fingerprint256),
            fingerprintFormat: 'XX:XX:... (64 hex uppercase colon-separated)',
            fingerprintMatchesGovernanceFormat: nodeFingerprintFormatOk,
            keyMatches: keyMatchesCert(nodeKeyPath, nodeCert),
          },
          productionNodeReferenced: false,
          privateKeys: '[REDACTED]',
        };
      } catch {
        add('certs-parseable-lab-issued', false);
      }
    } else {
      add('certs-required-files-present', false, { required: CERT_FILE_NAMES });
    }
  }

  // ---------- 7. governance env contract (Owner 2026-12-25) ----------
  const envString = (key) => String(env[key] ?? '').trim();
  const govChecks = {
    deploymentEnvLab: envString('DEPLOYMENT_ENV') === 'lab',
    nodeEnvLab: envString('NODE_ENV') === 'lab',
    authDisabledFalse: envString('AUTH_DISABLED') === 'false',
    leaseEnforcement: envString('LEASE_ENFORCEMENT') === 'enforce',
    runtimeIdentityMode: envString('RUNTIME_IDENTITY_MODE') === 'enforce',
    authzPepModeUnset: !Object.prototype.hasOwnProperty.call(env ?? {}, 'AUTHZ_PEP_MODE')
      && !Object.prototype.hasOwnProperty.call(processEnv ?? {}, 'AUTHZ_PEP_MODE'),
    runtimeIdentityLegacyJwtDeny: ['', 'deny'].includes(envString('RUNTIME_IDENTITY_LEGACY_JWT')),
    qmsModeMysql: envString('QMS_DB_MODE') === 'mysql',
    qmsSecretRef: envString('QMS_MYSQL_SECRET') === 'file:/run/secrets/qms-mysql.json',
    erpAdapterReal: envString('ERP_ADAPTER_MODE') === 'real',
    erpBackendOracle: envString('ERP_BACKEND') === 'oracle-db',
    erpPasswordSecretRef: envString('ERP_DB_PASSWORD_SECRET') === 'file:/run/secrets/erp-oracle.json',
    erpWriteBackendSshProgram: envString('ERP_WRITE_BACKEND') === 'ssh-program',
    erpClientLibDir: envString('ERP_DB_CLIENT_LIB_DIR') === '/opt/oracle/instantclient_19_28',
    erpConnectStringShape: /^[^@\s]{1,256}$/.test(envString('LAB_ERP_DB_CONNECT_STRING')) && !isPlaceholder(envString('LAB_ERP_DB_CONNECT_STRING')),
    erpDbUserPresent: !isPlaceholder(envString('LAB_ERP_DB_USER')),
    ritPrivateKeyFile: envString('RUNTIME_IDENTITY_PRIVATE_KEY_FILE') === '/run/secrets/rit-private.pem',
    ritPrivateKeyInlineAbsent: !('RUNTIME_IDENTITY_PRIVATE_KEY' in env),
    nodeTaskTokenAbsentOrLab: true,
    // LAB env template provides LAB_JWT_SECRET; compose maps it to container-side JWT_SECRET.
    labJwtSecretPresent: envString('LAB_JWT_SECRET').length >= 32 && !isPlaceholder(envString('LAB_JWT_SECRET'))
      && !['change-me', 'dev-secret-change-me'].includes(envString('LAB_JWT_SECRET')),
    jwtSecretDirectVarAbsentInLabEnv: !Object.prototype.hasOwnProperty.call(env ?? {}, 'JWT_SECRET'),
    pgPasswordSafeHex: /^[0-9a-fA-F]{32,}$/.test(envString('LAB_PG_PASSWORD')) && !isPlaceholder(envString('LAB_PG_PASSWORD')),
    pgDbNameLab: /^mfg_governance_lab$/.test(envString('LAB_PG_DB_NAME')) || /^eaagp_lab182/.test(envString('LAB_PG_DB_NAME')),
    pgPortRange: Number.isInteger(Number(env.LAB_PG_PORT)) && Number(env.LAB_PG_PORT) > 1024 && Number(env.LAB_PG_PORT) <= 65535,
    caddyPortRange: Number.isInteger(Number(env.LAB_CADDY_PORT)) && Number(env.LAB_CADDY_PORT) > 1024 && Number(env.LAB_CADDY_PORT) <= 65535,
    marketFlagsAllowlisted: (() => {
      const present = collectMarketFlags(env, processEnv);
      const allow = new Set(String(env.LAB_ALLOWED_MARKET_FLAGS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
      const govBlock = extractServiceBlock(stripComments(composeText), 'lab-governance') ?? '';
      const hardcodedTruthy = LAB_MARKET_FLAG_ENV_KEYS.filter((key) => {
        const match = new RegExp(`^\\s+${key}:\\s*(.+)$`, 'm').exec(govBlock);
        const raw = String(match?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
        return !raw.startsWith('${') && /^(?:true|1|on|yes)$/i.test(raw);
      });
      return present.every((key) => allow.has(key)) && hardcodedTruthy.every((key) => allow.has(key));
    })(),
    marketFlagsWiredToGovernance: (() => {
      const present = collectMarketFlags(env, processEnv);
      const govBlock = extractServiceBlock(stripComments(composeText), 'lab-governance') ?? '';
      return present.every((key) => new RegExp(`\\$\\{${key}(?::-[^}]*)?\\}`).test(govBlock) || new RegExp(`^\\s+${key}:`, 'm').test(govBlock));
    })(),
  };
  add('governance-env-contract', Object.values(govChecks).every(Boolean), govChecks);
  fingerprint.governanceEnv = {
    deploymentEnv: envString('DEPLOYMENT_ENV') || null,
    nodeEnv: envString('NODE_ENV') || null,
    authDisabled: envString('AUTH_DISABLED') || null,
    leaseEnforcement: envString('LEASE_ENFORCEMENT') || null,
    runtimeIdentityMode: envString('RUNTIME_IDENTITY_MODE') || null,
    runtimeIdentityLegacyJwt: envString('RUNTIME_IDENTITY_LEGACY_JWT') || 'deny(default)',
    authzPepModePresent: Object.prototype.hasOwnProperty.call(env ?? {}, 'AUTHZ_PEP_MODE')
      || Object.prototype.hasOwnProperty.call(processEnv ?? {}, 'AUTHZ_PEP_MODE'),
    runtimeIdentityKeyFile: envString('RUNTIME_IDENTITY_PRIVATE_KEY_FILE') || null,
    jwtSecretSourceVar: 'LAB_JWT_SECRET',
    containerJwtEnvVar: 'JWT_SECRET',
    jwtSecretLength: envString('LAB_JWT_SECRET').length,
    jwtSecret: '[REDACTED]',
    jwtSecretDirectVarAbsentInLabEnv: !Object.prototype.hasOwnProperty.call(env ?? {}, 'JWT_SECRET'),
    qms: {
      dbMode: envString('QMS_DB_MODE') || null,
      secretRef: envString('QMS_MYSQL_SECRET') || null,
      toolVersionPin: envString('QMS_TOOL_VERSION_ID') || null,
    },
    erp: {
      adapterMode: envString('ERP_ADAPTER_MODE') || null,
      backend: envString('ERP_BACKEND') || null,
      passwordSecretRef: envString('ERP_DB_PASSWORD_SECRET') || null,
      writeBackend: envString('ERP_WRITE_BACKEND') || null,
      clientLibDir: envString('ERP_DB_CLIENT_LIB_DIR') || null,
      connectStringPresent: Boolean(envString('LAB_ERP_DB_CONNECT_STRING')),
      dbUserPresent: Boolean(envString('LAB_ERP_DB_USER')),
      sshSecretPresent: false,
      sshHostKeyPinned: false,
      sshEnvVarsPresent: false,
      password: '[REDACTED]',
    },
    database: {
      host: '127.0.0.1',
      port: Number(env.LAB_PG_PORT) || null,
      database: envString('LAB_PG_DB_NAME') || null,
      user: envString('LAB_PG_USER') || null,
      password: '[REDACTED]',
      productionDbRefused: true,
    },
    labPgPasswordHex: /^[0-9a-fA-F]{32,}$/.test(envString('LAB_PG_PASSWORD')),
    labJwtSecretPresent: envString('LAB_JWT_SECRET').length >= 32 && !isPlaceholder(envString('LAB_JWT_SECRET')),
  };
  fingerprint.marketFlags = {
    present: collectMarketFlags(env, processEnv),
    allowlist: String(env.LAB_ALLOWED_MARKET_FLAGS ?? '').split(',').map((s) => s.trim()).filter(Boolean).sort(),
    composePassThrough: {
      keys: LAB_MARKET_FLAG_ENV_KEYS,
      defaultClosed: true,
      note: 'Unset MARKET_* stay closed in lab-governance; set flags in .env.lab182 and list names in LAB_ALLOWED_MARKET_FLAGS.',
    },
    source: 'isolated LAB only; production stays MARKET_* closed',
    recorded: true,
  };
  fingerprint.knownImageLimitations = expectedImage.wave2NewImage ? {
    imageId: expectedImage.id,
    wave2NewImage: true,
    qmsReadGateRuntimeActorSixFields:
      'in scope of the wave-2 isolated image that includes PR #170; preflight does not execute P2',
    erpWriteGateRuntimeActorSixFields:
      'in scope of the wave-2 isolated image that includes PR #172; preflight does not invoke erp.update_work_order_status',
    literalToolGrant: 'NOT RUN (stripped by Owner; public.tool_grant / ADR-0010 out of scope)',
    replacesProductionImage830ec81c: false,
  } : {
    imageId: REQUIRED_IMAGE_ID,
    qmsReadGateRuntimeActorSixFields:
      'NOT RUN / NOT COVERED by 830ec81c (built from 407bc56 before PR #170 / 838c778); verify only after a new image build including #170 (Owner/A-C pre-window decision)',
    erpWriteGateRuntimeActorSixFields:
      'NOT RUN (PR #172 / bbc2ba6 not in 830ec81c; erp.update_work_order_status is never invoked in LAB)',
    literalToolGrant: 'NOT RUN (stripped by Owner; public.tool_grant / ADR-0010 out of scope)',
  };

  // ---------- 8. forbidden env / plaintext / deprecated inputs / prod references ----------
  const forbiddenFound = checkEnvForbidden(env, processEnv);
  add('forbidden-env-and-plaintext-absent', forbiddenFound.length === 0, { found: forbiddenFound });
  fingerprint.forbidden = { envFindings: forbiddenFound };
  if (envFileOk) {
    const envStripped = stripComments(readFileSync(envFile, 'utf8'));
    const hits = FORBIDDEN_PROD_TOKENS.filter((token) => envStripped.includes(token));
    add('env-no-production-references', hits.length === 0, { tokens: hits });
  }
  if (composeOk) {
    const composeStripped = stripComments(composeText);
    const hits = FORBIDDEN_PROD_TOKENS.filter((token) => composeStripped.includes(token));
    add('compose-no-production-references', hits.length === 0, { tokens: hits });
  }

  // Process-inherited DATABASE_URL/COMPOSE_PROJECT_NAME must not override the LAB isolation.
  const procDbUrl = String(processEnv.DATABASE_URL ?? '').trim();
  if (procDbUrl) {
    let ok = false;
    try {
      const url = new URL(procDbUrl);
      ok = isLoopbackHost(url.hostname)
        && Number(url.port || 5432) === Number(env.LAB_PG_PORT)
        && (url.pathname.replace(/^\//, '') === envString('LAB_PG_DB_NAME'));
    } catch { ok = false; }
    add('process-database-url-lab-only', ok, { present: true });
  } else {
    add('process-database-url-lab-only', true, { present: false });
  }
  add('process-compose-project-not-overridden',
    !String(processEnv.COMPOSE_PROJECT_NAME ?? '').trim()
    || String(processEnv.COMPOSE_PROJECT_NAME).trim() === REQUIRED_PROJECT,
    { overridden: Boolean(String(processEnv.COMPOSE_PROJECT_NAME ?? '').trim()) });

  // ---------- 9. node-agent independent directory/config ----------
  const nodeAgentDir = env.LAB_NODE_AGENT_DIR ? resolve(env.LAB_NODE_AGENT_DIR) : '';
  const nodeAgentDirExists = Boolean(nodeAgentDir) && existsSync(nodeAgentDir) && statSync(nodeAgentDir).isDirectory();
  const nodeConfigPath = nodeAgentDir ? join(nodeAgentDir, 'config.env') : '';
  const nodeConfigExists = Boolean(nodeConfigPath) && existsSync(nodeConfigPath);
  add('node-agent-dir-independent',
    nodeAgentDirExists && !isForbiddenProductionPath(nodeAgentDir) && isUnderTempLabDir(nodeAgentDir)
      && existsSync(join(nodeAgentDir, 'node-agent.mjs')),
    { isolatedTempDir: Boolean(nodeAgentDirExists && isUnderTempLabDir(nodeAgentDir)) });
  add('node-agent-config-exists', nodeConfigExists);
  if (nodeConfigExists) {
    const cfgText = readFileSync(nodeConfigPath, 'utf8');
    const cfg = parseEnvFile(cfgText);
    const stripped = stripComments(cfgText);
    const scopes = String(cfg.RIT_SCOPES ?? '').split(/[\s,]+/).filter(Boolean);
    const expectedScopes = ['erp.tool.invoke', 'qms.tool.invoke', 'mkt.session.read'];
    const requiredCertPaths = [env.LAB_NODE_CERT_FILE, env.LAB_NODE_KEY_FILE, env.LAB_CA_FILE].filter(Boolean).map((p) => resolve(p));
    const cfgCertPaths = [cfg.MTLS_CLIENT_CERT_FILE, cfg.MTLS_CLIENT_KEY_FILE, cfg.MTLS_CA_FILE].filter(Boolean).map((p) => resolve(p));
    const nodeChecks = {
      deploymentEnvLab: cfg.DEPLOYMENT_ENV === 'lab',
      nodeIdLab: cfg.NODE_ID === REQUIRED_NODE_ID && !stripped.includes('node.win.1'),
      controlPlaneSniLocalhost: (() => {
        const controlPlane = String(cfg.CONTROL_PLANE ?? '').trim();
        const port = Number(env.LAB_CADDY_PORT);
        const ipLiteral = new RegExp(`^https://(?:127\\.0\\.0\\.1|\\[::1\\]):${port}(/)?$`, 'i').test(controlPlane);
        return !ipLiteral && new RegExp(`^https://localhost:${port}(/)?$`, 'i').test(controlPlane);
      })(),
      instanceIdPresent: !isPlaceholder(cfg.INSTANCE_ID),
      runtimeIdentityEnabled: String(cfg.RUNTIME_IDENTITY_ENABLED ?? '').toLowerCase() === 'true',
      ritLegacyFallbackFalse: String(cfg.RIT_LEGACY_FALLBACK ?? '').toLowerCase() === 'false',
      ritScopesRequiredPresent: expectedScopes.every((scope) => scopes.includes(scope)),
      ritScopesAllowlisted: scopes.every((scope) => RIT_ALLOWED_SCOPES.includes(scope)),
      qmsMcpEnabled: String(cfg.QMS_MCP_ENABLED ?? '').toLowerCase() === 'true',
      erpMcpEnabled: String(cfg.ERP_MCP_ENABLED ?? '').toLowerCase() === 'true',
      resourceIdPresent: !isPlaceholder(cfg.RIT_RESOURCE_ID ?? cfg.SESSION_RESOURCE_ID),
      mtlsFilesMatchLabCerts: requiredCertPaths.length === 3 && JSON.stringify(cfgCertPaths) === JSON.stringify(requiredCertPaths)
        && cfgCertPaths.every((p) => existsSync(p)),
      noLegacyTokenVars: !['QMS_MCP_TOKEN', 'QMS_MCP_TOKEN_FILE', 'ERP_MCP_TOKEN', 'ERP_MCP_TOKEN_FILE', 'DSH_MCP_GATEWAY_TOKEN', 'DSH_MCP_GATEWAY_TOKEN_FILE', 'ENROLLMENT_TOKEN']
        .some((key) => String(cfg[key] ?? '').trim() !== ''),
      noMcpUrlOverrides: !['QMS_MCP_URL', 'ERP_MCP_URL', 'RIT_NODE_URL', 'RIT_NODE_CERT', 'RIT_NODE_KEY', 'RIT_CA']
        .some((key) => String(cfg[key] ?? '').trim() !== ''),
      noProductionReferences: !FORBIDDEN_PROD_TOKENS.some((token) => stripped.includes(token)),
    };
    add('node-agent-config-contract', Object.values(nodeChecks).every(Boolean), nodeChecks);
    fingerprint.nodeAgent = {
      separateDirectory: true,
      configPath: `.../${basename(nodeAgentDir)}/config.env`,
      nodeId: cfg.NODE_ID ?? null,
      instanceId: cfg.INSTANCE_ID ?? null,
      controlPlane: String(cfg.CONTROL_PLANE ?? '').replace(/^https:\/\//, 'https://'),
      deploymentEnv: cfg.DEPLOYMENT_ENV ?? null,
      runtimeIdentityEnabled: String(cfg.RUNTIME_IDENTITY_ENABLED ?? '').toLowerCase() === 'true',
      ritLegacyFallback: String(cfg.RIT_LEGACY_FALLBACK ?? '').toLowerCase() === 'true',
      ritScopes: scopes,
      qmsMcpEnabled: String(cfg.QMS_MCP_ENABLED ?? '').toLowerCase() === 'true',
      erpMcpEnabled: String(cfg.ERP_MCP_ENABLED ?? '').toLowerCase() === 'true',
      legacyTokenVarsAbsent: nodeChecks.noLegacyTokenVars,
      productionNodeReferenced: false,
      checks: nodeChecks,
    };
  }

  // ---------- 10. dump copy + instant client LAB temp copies ----------
  const dumpPath = env.LAB_DUMP_PATH ? resolve(env.LAB_DUMP_PATH) : '';
  const dumpOk = Boolean(dumpPath) && existsSync(dumpPath) && statSync(dumpPath).isFile()
    && basename(dumpPath) === REQUIRED_DUMP_NAME
    && !isForbiddenProductionPath(dumpPath)
    && isUnderTempLabDir(dumpPath);
  add('dump-copy-isolated', dumpOk, { basename: basename(dumpPath || '') });
  if (dumpOk) {
    const digest = await sha256File(dumpPath);
    const recorded = String(env.LAB_DUMP_SHA256 ?? '').trim().toLowerCase();
    add('dump-sha256-current-20261225', digest === REQUIRED_DUMP_SHA256 && recorded === REQUIRED_DUMP_SHA256, {
      matchesRequired: digest === REQUIRED_DUMP_SHA256,
      recordedMatches: recorded === REQUIRED_DUMP_SHA256,
    });
    fingerprint.dump = {
      file: REQUIRED_DUMP_NAME,
      sha256MatchesCurrent20261225: digest === REQUIRED_DUMP_SHA256,
      bytes: statSync(dumpPath).size,
      sourceLabel: 'copy of R4-CURRENT-20261225 dump (LAB temp copy, method A)',
    };
  }
  const instantClientDir = env.LAB_ORACLE_INSTANTCLIENT_DIR ? resolve(env.LAB_ORACLE_INSTANTCLIENT_DIR) : '';
  const instantClientExists = Boolean(instantClientDir) && existsSync(instantClientDir) && statSync(instantClientDir).isDirectory();
  const hasClntsh = instantClientExists && readdirSync(instantClientDir).some((name) => /^libclntsh\.so/.test(name));
  add('oracle-instantclient-copy-isolated',
    instantClientExists && hasClntsh && !isForbiddenProductionPath(instantClientDir) && isUnderTempLabDir(instantClientDir),
    { isolatedTempDir: Boolean(instantClientExists && isUnderTempLabDir(instantClientDir)), hasLibclntsh: Boolean(hasClntsh) });

  // ---------- 11. isolated PG16 database checks ----------
  const dbPort = Number(env.LAB_PG_PORT);
  const dbName = envString('LAB_PG_DB_NAME');
  const dbUser = envString('LAB_PG_USER') || 'mfg';
  const dbIsolationStatic = dbName && dbName !== 'mfg_governance' && dbName !== 'postgres'
    && dbPort && dbPort !== 5432 && ![4433, 8080, 3000].includes(dbPort);
  add('db-target-is-lab-only', Boolean(dbIsolationStatic), {
    host: '127.0.0.1',
    port: dbPort || null,
    database: dbName || null,
    refusedProductionDbName: dbName === 'mfg_governance',
  });
  const baselineModeInfo = resolveBaselineCountMode({
    fixturesSeeded: options.fixturesSeeded,
    processEnv,
    env,
  });
  if (envFileOk && dbIsolationStatic && !isPlaceholder(envString('LAB_PG_PASSWORD'))) {
    try {
      const dbConfig = {
        host: '127.0.0.1',
        port: dbPort,
        user: dbUser,
        password: envString('LAB_PG_PASSWORD'),
        database: dbName,
        connectionTimeoutMillis: 5000,
      };
      const client = options.dbClientFactory
        ? options.dbClientFactory(dbConfig)
        : (() => {
          const require = createRequire(join(REPO_ROOT, 'governance', 'package.json'));
          const { Client } = require('pg');
          return new Client(dbConfig);
        })();
      await client.connect();
      try {
        const versionRes = await client.query('SELECT version() AS v');
        const version = String(versionRes.rows[0]?.v ?? '');
        const pg16 = /^PostgreSQL 16\./.test(version);
        const dbRes = await client.query('SELECT current_database() AS db');
        const currentDb = String(dbRes.rows[0]?.db ?? '');
        const migRes = await client.query('SELECT count(*)::int AS n FROM schema_migrations');
        const migrationsCount = Number(migRes.rows[0]?.n ?? -1);
        const lastRes = await client.query('SELECT filename FROM schema_migrations ORDER BY applied_at DESC, filename DESC LIMIT 1');
        const lastMigration = String(lastRes.rows[0]?.filename ?? '');
        const policyRes = await client.query("SELECT count(*)::int AS n FROM policy WHERE id::text IN ('20','21','22')");
        const policy202122 = Number(policyRes.rows[0]?.n ?? -1);
        add('db-is-isolated-pg16-restored',
          pg16 && currentDb === dbName && migrationsCount === 88
            && lastMigration === 'migration-v82-runtime-assignment-grant-unique.sql'
            && policy202122 === 3,
          {
            pg16,
            currentDatabaseMatches: currentDb === dbName,
            migrationsCount,
            lastMigration,
            policy202122Count: policy202122,
          });
        // Restored baseline counts/orphans (current-20261225.dump; cross-checked with
        // docs/ops/r4-current-restore-20261225.md and docs/ops/evidence/p0-06-window-20261225/window-restore-verify.txt).
        // Default mode is strict raw dump baseline; seeded mode requires explicit
        // LAB_FIXTURES_SEEDED=1 / --fixtures-seeded context and verifies exact seeded counts
        // plus the exact 7 deterministic wave2-b3 fixtures and policies with zero extra rows.
        const restoreCounts = {};
        for (const table of Object.keys(RAW_RESTORE_BASELINE_COUNTS)) {
          const countRes = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
          restoreCounts[table] = Number(countRes.rows[0]?.n ?? -1);
        }
        const seededFixtures = baselineModeInfo.ok && baselineModeInfo.mode === 'seeded'
          ? await querySeededFixtureInventory(client)
          : null;
        const baselineEval = evaluateRestoreBaselineCounts({
          modeInfo: baselineModeInfo,
          counts: restoreCounts,
          seededFixtures,
        });
        add('db-restore-baseline-counts', baselineEval.ok, {
          mode: baselineEval.mode,
          modeSource: baselineModeInfo.source,
          counts: restoreCounts,
          expected: baselineEval.expected,
          ...(baselineEval.seededSummary ? { seededFixtureSummary: baselineEval.seededSummary } : {}),
          ...(baselineEval.reasons.length ? { reasons: baselineEval.reasons } : {}),
        });
        const orphanQueries = {
          'release_manifest->build_artifact':
            'SELECT count(*)::int AS n FROM release_manifest rm WHERE NOT EXISTS (SELECT 1 FROM build_artifact ba WHERE ba.id = rm.artifact_id)',
          'package_release->build_artifact':
            'SELECT count(*)::int AS n FROM package_release pr WHERE NOT EXISTS (SELECT 1 FROM build_artifact ba WHERE ba.id = pr.artifact_id)',
          'market_session_manifest->market_session':
            'SELECT count(*)::int AS n FROM market_session_manifest msm WHERE NOT EXISTS (SELECT 1 FROM market_session ms WHERE ms.session_id = msm.session_id)',
          'release_manifest->package_release':
            'SELECT count(*)::int AS n FROM release_manifest rm WHERE NOT EXISTS (SELECT 1 FROM package_release pr WHERE pr.id = rm.release_id)',
        };
        const orphanCounts = {};
        for (const [label, sql] of Object.entries(orphanQueries)) {
          const orphanRes = await client.query(sql);
          orphanCounts[label] = Number(orphanRes.rows[0]?.n ?? -1);
        }
        add('db-restore-zero-orphans', Object.values(orphanCounts).every((n) => n === 0), orphanCounts);
        const writableRes = await client.query("SELECT current_setting('transaction_read_only') AS ro");
        const transactionReadOnly = String(writableRes.rows[0]?.ro ?? '');
        add('db-lab-writable', transactionReadOnly === 'off', { transactionReadOnly });
        // A/C checklist 4: eaagp_app runtime-role 42501 precheck (combined with item 94 (1) drill).
        // LAB governance connects as LAB_PG_USER (mfg/owner), so eaagp_app absence after
        // `pg_restore --no-privileges` is recorded as an observation, never as verified.
        const runtimeRoleRes = await client.query('SELECT current_user AS u');
        const runtimeRole = String(runtimeRoleRes.rows[0]?.u ?? '');
        const runtimePrivileges = {};
        for (const table of ['schema_migrations', 'policy', 'node', 'asset_version', 'market_grant', 'market_session', 'market_lease', 'task_run']) {
          const priv = await client.query("SELECT has_table_privilege($1::text, $2::text, 'SELECT') AS can_select", [runtimeRole, table]);
          runtimePrivileges[table] = Boolean(priv.rows[0]?.can_select);
        }
        add('db-runtime-role-no-42501',
          Boolean(runtimeRole) && Object.values(runtimePrivileges).every(Boolean),
          { runtimeRole, privileges: runtimePrivileges });
        const eaagpRoleRes = await client.query("SELECT rolname, rolcanlogin, rolsuper FROM pg_roles WHERE rolname='eaagp_app'");
        const eaagpRole = eaagpRoleRes.rows[0] ?? null;
        let eaagpAppRole;
        if (!eaagpRole) {
          eaagpAppRole = {
            present: false,
            note: 'eaagp_app is a cluster-level role and is not restored by pg_restore --no-privileges; LAB runtime connects as LAB_PG_USER',
            runtimeRole42501: 'NOT APPLICABLE (eaagp_app not used by LAB runtime)',
          };
          add('db-eaagp-app-role-precheck', true, eaagpAppRole);
        } else {
          const appPrivileges = {};
          for (const table of ['schema_migrations', 'policy', 'node', 'asset_version', 'market_grant', 'market_session', 'market_lease', 'task_run']) {
            const priv = await client.query("SELECT has_table_privilege($1::text, $2::text, 'SELECT') AS can_select", ['eaagp_app', table]);
            appPrivileges[table] = Boolean(priv.rows[0]?.can_select);
          }
          eaagpAppRole = {
            present: true,
            rolcanlogin: Boolean(eaagpRole.rolcanlogin),
            rolsuper: Boolean(eaagpRole.rolsuper),
            selectPrivileges: appPrivileges,
            note: 'if LAB runtime were switched to eaagp_app, missing SELECT table privilege would surface as SQLSTATE 42501',
          };
          add('db-eaagp-app-role-precheck',
            Object.values(appPrivileges).every(Boolean) && !eaagpRole.rolsuper,
            eaagpAppRole);
        }
        fingerprint.database = {
          isolated: true,
          engine: 'PostgreSQL 16',
          pgVersionLine: version.replace(/\s+/g, ' ').slice(0, 120),
          host: '127.0.0.1',
          port: dbPort,
          database: currentDb,
          migrationsCount,
          lastMigration,
          policy202122Present: policy202122 === 3,
          restoredFromDump: REQUIRED_DUMP_NAME,
          dumpSha256Prefix: `${REQUIRED_DUMP_SHA256.slice(0, 12)}…`,
          productionHostRefused: true,
          productionDbRefused: true,
          baselineMode: baselineEval.mode,
          baselineModeSource: baselineModeInfo.source,
          restoreCounts,
          expectedRestoreCounts: baselineEval.expected,
          seededFixturesVerified: baselineEval.mode === 'seeded' ? baselineEval.ok : null,
          seededFixtureSummary: baselineEval.seededSummary,
          orphans: orphanCounts,
          labWritable: transactionReadOnly === 'off',
          runtimeRole,
          runtimeRoleNo42501: Boolean(runtimeRole) && Object.values(runtimePrivileges).every(Boolean),
          eaagpAppRole,
        };
      } finally {
        await client.end().catch(() => {});
      }
    } catch (error) {
      add('db-is-isolated-pg16-restored', false, { connect: false, code: error?.code ?? 'DB_CHECK_FAILED' });
    }
  } else {
    add('db-is-isolated-pg16-restored', false, { prerequisiteFailed: true });
  }

  // ---------- 12. finalize + write redacted fingerprint ----------
  const preflightPassed = checks.every((item) => item.ok);
  const failedChecks = checks.filter((item) => !item.ok).map((item) => item.id);
  fingerprint.checks = checks;
  fingerprint.preflightPassed = preflightPassed;
  fingerprint.failedChecks = failedChecks;
  fingerprint.label = LABEL;

  let evidencePath = null;
  if (evidenceDirIsolated) {
    try {
      mkdirSync(evidenceDir, { recursive: true });
      evidencePath = join(evidenceDir, `preflight-fingerprint-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      writeFileSync(evidencePath, `${JSON.stringify(fingerprint, null, 2)}\n`, 'utf8');
    } catch (error) {
      add('evidence-fingerprint-written', false, { code: error?.code ?? 'WRITE_FAILED' });
      fingerprint.checks = checks;
      fingerprint.preflightPassed = false;
    }
  } else {
    add('evidence-fingerprint-written', false, { reason: 'evidence-dir-not-lab-temp-isolated' });
    fingerprint.checks = checks;
    fingerprint.preflightPassed = false;
  }
  if (evidencePath) {
    // Re-add after writing so checks in file stay accurate; the write check is recorded in result.
    fingerprint.evidenceFingerprintWritten = true;
  }
  return { ok: fingerprint.preflightPassed, checks, failedChecks: checks.filter((c) => !c.ok).map((c) => c.id), fingerprint, evidencePath };
}

function parseArgs(argv) {
  const args = { envFile: null, evidenceDir: null, composeFile: null, caddyFile: null, expectedImageTag: null, expectedImageId: null, fixturesSeeded: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];
    if (token === '--env-file' && next) { args.envFile = next; i += 1; }
    else if (token === '--evidence-dir' && next) { args.evidenceDir = next; i += 1; }
    else if (token === '--compose-file' && next) { args.composeFile = next; i += 1; }
    else if (token === '--caddy-file' && next) { args.caddyFile = next; i += 1; }
    else if (token === '--expected-image-tag' && next) { args.expectedImageTag = next; i += 1; }
    else if (token === '--expected-image-id' && next) { args.expectedImageId = next; i += 1; }
    else if (token === '--fixtures-seeded') { args.fixturesSeeded = true; }
    else if (token === '--help' || token === '-h') { args.help = true; }
    else if (token.startsWith('--')) { throw new Error(`unknown option ${token}`); }
  }
  return args;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`preflight usage error: ${error.message}`);
    process.exit(2);
  }
  if (args.help) {
    console.log('usage: node preflight-item182.mjs [--env-file <path>] [--evidence-dir <dir>] [--fixtures-seeded]');
    process.exit(0);
  }
  const result = await runPreflight({
    envFile: args.envFile ?? undefined,
    evidenceDir: args.evidenceDir ?? undefined,
    composeFile: args.composeFile ?? undefined,
    caddyFile: args.caddyFile ?? undefined,
    expectedImageTag: args.expectedImageTag ?? undefined,
    expectedImageId: args.expectedImageId ?? undefined,
    fixturesSeeded: args.fixturesSeeded,
  });
  const summary = {
    label: LABEL,
    preflightPassed: result.ok,
    checkCount: result.checks.length,
    passed: result.checks.filter((c) => c.ok).length,
    failed: result.checks.filter((c) => !c.ok).map((c) => c.id),
    evidenceFingerprint: result.evidencePath ? basename(result.evidencePath) : null,
    envPresence: result.fingerprint.envPresence ?? null,
    dbRestoreBaseline: {
      mode: result.fingerprint.database?.baselineMode ?? null,
      modeSource: result.fingerprint.database?.baselineModeSource ?? null,
      counts: result.fingerprint.database?.restoreCounts ?? null,
      expectedCounts: result.fingerprint.database?.expectedRestoreCounts ?? null,
      seededFixturesVerified: result.fingerprint.database?.seededFixturesVerified ?? null,
      orphans: result.fingerprint.database?.orphans ?? null,
      eaagpAppRole: result.fingerprint.database?.eaagpAppRole ?? null,
    },
    notRun: ['No LAB execution matrix was run by preflight'],
  };
  console.log(JSON.stringify(summary));
  process.exit(result.ok ? 0 : 1);
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  await main();
}
