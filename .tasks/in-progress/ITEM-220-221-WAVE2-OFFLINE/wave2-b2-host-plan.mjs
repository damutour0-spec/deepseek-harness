// Dry-run checklist for the later B-2 host window. This file does not connect or build.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { B2_CANDIDATE_BASE, EXPECTED_DUMP_SHA256, OWNER_DECISION_CASES } from './wave2-b2-freeze.mjs';
import { OWNER_NOT_RUN_DECISION, PRODUCTION_IMAGE_ID } from './wave2-offline-contracts.mjs';

const LAB_DIR = '.tasks/in-progress/ITEM-182-EXTERNAL-LAB';
const COMPOSE_TOKENS = Object.freeze([
  'LAB_CERTS_DIR',
  'LAB_SECRETS_DIR',
  'LAB_DUMP_PATH',
  'rit-private.pem',
  'qms-mysql.json',
  'erp-oracle.json',
]);
const CADDY_TOKENS = Object.freeze([
  '/etc/caddy/certs/server.pem',
  '/etc/caddy/certs/server.key',
  '/etc/caddy/certs/ca.pem',
]);
const REQUIRED_ENV = Object.freeze([
  'COMPOSE_PROJECT_NAME',
  'LAB_CERTS_DIR',
  'LAB_SECRETS_DIR',
  'LAB_EVIDENCE_DIR',
  'LAB_NODE_AGENT_DIR',
  'LAB_DUMP_PATH',
  'LAB_DUMP_SHA256',
  'LAB_PGDATA',
  'LAB_PG_PASSWORD',
  'LAB_PG_DB_NAME',
  'LAB_JWT_SECRET',
  'LAB_RIT_KEY_KID',
  'LAB_RIT_KEY_FINGERPRINT',
  'LAB_ERP_DB_CONNECT_STRING',
  'LAB_ERP_DB_USER',
  'LAB_ORACLE_INSTANTCLIENT_DIR',
  'LAB_CADDY_HOST',
  'LAB_CADDY_PORT',
  'LAB_NODE_CERT_FILE',
  'LAB_NODE_KEY_FILE',
  'LAB_CA_FILE',
  'LAB_SERVER_CERT_FILE',
  'LAB_SERVER_KEY_FILE',
]);
const REQUIRED_STEPS = Object.freeze([
  'materials',
  'run-tree',
  'compose-config',
  'runtime-prep',
  'freeze-manifest',
  'e00-bind',
  'remote-freeze',
  'image-build',
  'cleanup',
]);

export const B2_HOST_PREFLIGHT = Object.freeze([
  { id: 'node-runtime', status: 'AUTHORIZED_NOT_RUN', executed: false, detail: 'Owner 2026-12-27 22:22 authorized a later read-only check of Node, node-rt, and tsx. This offline tree does not install or start them.' },
  { id: 'postgres-client', status: 'AUTHORIZED_NOT_RUN', executed: false, detail: 'Owner authorized a later read-only check of psql, pg_restore, and a local postgres:16 image. This script does not pull or restore.' },
  { id: 'dump-file', status: 'AUTHORIZED_NOT_RUN', executed: false, detail: `Owner authorized a later read-only copy of current-20261225.dump to LAB_DUMP_PATH with sha256 ${EXPECTED_DUMP_SHA256}. The dump was not read and production databases are not written.` },
  { id: 'instantclient', status: 'AUTHORIZED_NOT_RUN', executed: false, detail: 'Owner authorized placing Oracle Instant Client on the lab host later. This offline tree does not download it.' },
  { id: 'qms-erp-readonly', status: 'AUTHORIZED_NOT_RUN', executed: false, detail: 'Owner authorized a later read-only copy of exactly /opt/eaagp/.runtime/security/qms-mysql.json and /opt/eaagp/.runtime/security/erp-oracle.json, mode 0600 root:root, shape check only, values not printed, and the read-only copy is not rewritten. qms-mysql.json is {host,port,database,user,password} and the actual readonly endpoint is host 10.0.6.179, port 3306, database lcmysql, user eaagp_ro. That host is allowed only in that qms host field. erp-oracle.json is {user,password} with user LCCS and no connectString. The non-secret LAB_ERP_DB_CONNECT_STRING basis is 192.168.1.246:1521/topprod. Do not mount /opt/eaagp/.runtime/security into LAB or compose. erp-ssh.json, ragflow.json, rit-private.pem, release-signing private keys, every other file, production private keys, and .env.prod stay forbidden. This script does not read production secrets or .env.prod.' },
  { id: 'docker-compose-config', status: 'AUTHORIZED_NOT_RUN', executed: false, detail: 'After A/C PASS and merge, the host runs docker compose config with a clean env and records exit 0. It must not up, build, or pull. This offline plan does not invoke it as a host start.' },
]);

export function buildB2HostPlan() {
  return {
    schema: 'wave2-b2-host-plan-20261227',
    execution: 'NOT_RUN',
    hostStarted: false,
    dockerInvoked: false,
    candidateBase: B2_CANDIDATE_BASE,
    frozenHead: null,
    replacesProductionImage830ec81c: false,
    productionImageId: PRODUCTION_IMAGE_ID,
    forbiddenTargets: ['10.0.6.185 ssh from this offline script', 'node.win.1', 'production compose', 'sealed evidence directories'],
    ownerDecision: { ...OWNER_NOT_RUN_DECISION },
    ownerDecisionCases: OWNER_DECISION_CASES.map((caseId) => ({
      caseId,
      verdict: 'NOT RUN',
      ownerAccepted: true,
      ownerAcceptedNotRun: true,
      passForbidden: true,
      b2FreezePrerequisite: false,
    })),
    rit: {
      initialTtlSeconds: 300,
      maxTtlSeconds: 3600,
      tokenFrozen: false,
      freezeRecords: ['kid', 'publicKey', 'metadata'],
      refreshBefore: ['prewindow', 'Step5-matrix', 'Step6-dsh', 'ttl-expiry'],
      prewindowSmoke: 'isolated-lab-governance-auth',
    },
    hostPreflight: B2_HOST_PREFLIGHT.map((item) => ({ ...item })),
    steps: [
      { id: 'materials', status: 'NOT_RUN', action: 'generate LAB CA (CN=EAAGP LAB 182 CA, O=EAAGP-LAB-182), server.pem/server.key, node.lab.182.pem/node.lab.182.key (exact 5 files in certs/), secrets/ mode 0700, trusted public keys, Ed25519 rit-private.pem, a signed RIT, and isolated qms/erp secret files under a lab182 RUN_DIR with mode 0600' },
      { id: 'run-tree', status: 'NOT_RUN', action: 'copy the node-agent runtime except tests, install scripts, and examples; write config.env, lab.env, and .env.lab182 with no placeholders' },
      { id: 'compose-config', status: 'NOT_RUN', action: 'check compose variables and Caddy cert paths offline, then on the host run docker compose config with a clean env and record exit 0; do not up or build' },
      { id: 'runtime-prep', status: 'NOT_RUN', authorized: true, authorizedAt: OWNER_NOT_RUN_DECISION.priorB2Decision.decidedAt, action: 'after this PR A/C PASS and merge, read-only copy exactly /opt/eaagp/.runtime/security/qms-mysql.json and /opt/eaagp/.runtime/security/erp-oracle.json over the lab placeholders as root:root mode 0600, check shape, do not print values, and do not rewrite the read-only copy. qms-mysql.json host 10.0.6.179 port 3306 database lcmysql user eaagp_ro is allowed only in that secret file. erp-oracle.json is JSON {user,password} with user LCCS and no connectString. Set LAB_ERP_DB_CONNECT_STRING to the non-secret readonly basis 192.168.1.246:1521/topprod and LAB_ERP_DB_USER to LCCS. Do not mount /opt/eaagp/.runtime/security into LAB or compose. Forbid erp-ssh.json, ragflow.json, rit-private.pem, release-signing private keys, any other file, production private keys, and .env.prod. Prewindow must reject any remaining .invalid placeholder. Also read-only copy current-20261225.dump and check Node, node-rt, tsx, pg, and Instant Client. Do not start that work from this offline script. The frozen HEAD is the merge commit of this change, not 5b3f443.' },
      { id: 'rit-refresh', status: 'NOT_RUN', action: 'Before the B-3 prewindow, and again inside the window before Step5, before Step6, and before the TTL expires, refresh auth/rit.token with the existing secrets/rit-private.pem. Do not regenerate the CA, keys, or other secrets. Keep the same kid, aud, and scopes. TTL must be <= 3600. A/C preflight Go checks that the token is unexpired and covers that step. The token is not frozen, not printed, and not written into evidence. The prewindow governance auth smoke runs only on the isolated LAB and does not touch production.' },
      { id: 'window-auth', status: 'NOT_RUN', action: 'place the window authorization, lab marker, and isolated .env.lab182 on the host after a later written authorization' },
      { id: 'freeze-manifest', status: 'NOT_RUN', action: 'write the full LF controlled-file manifest, remote PREP/RUN closure, 04-prewindow, SHA256SUMS, FILELIST, redaction scan, and a PENDING operator witness; do not overwrite historical evidence' },
      { id: 'archive', status: 'NOT_RUN', action: 'archive only the new evidence directory for this window' },
      { id: 'base-image', status: 'NOT_RUN', action: 'require a local node:22-slim image already present; do not pull from this script' },
      { id: 'npm-registry', status: 'NOT_RUN', action: 'governance image build runs npm ci; if the registry is unavailable, stop' },
      { id: 'image-build', status: 'NOT_RUN', action: 'build from the frozen governance context with pull disabled; image id stays null until that build. After the isolated build, write the same new pair into .env.lab182 as LAB_GOVERNANCE_IMAGE_TAG, LAB_GOVERNANCE_IMAGE_ID, WAVE2_EXPECTED_IMAGE_TAG, and WAVE2_EXPECTED_IMAGE_ID. The tag shape is deploy-governance:wave2-lab-<head>-<date>. The id must be sha256 and must not be production image 830ec81c. run-wave2-window --image-ref and --expected-image-digest, Step1 docker image inspect, preflight, and the lab runner then use that same tag and id. Preflight acceptance is fingerprint.wave2NewImage true with expectedTag and expectedId equal to the new pair, not 830ec81c. An absent or half pair keeps the old preflight check and does not inspect 830ec81c as the new image. This offline plan does not invent that digest. compose.lab182.yml keeps ${LAB_GOVERNANCE_IMAGE_TAG} and its old default.' },
      { id: 'e00-bind', status: 'NOT_RUN', action: 'after merge, fill the real frozen HEAD and only then archive sha256, config digest, and image id; do not copy the candidate base into frozenHead' },
      { id: 'remote-freeze', status: 'NOT_RUN', action: 'after PR 189 A/C PASS and merge, full remote freeze of the isolated lab only. Record the RIT kid, public key, and metadata. Do not freeze or print the volatile auth/rit.token. Still one window, no production push, and do not replace 830ec81c' },
      { id: 'cleanup', status: 'NOT_RUN', action: 'archive the new evidence directory and delete only that RUN_DIR realpath; do not touch node.win.1 or production image 830ec81c' },
    ],
  };
}

export function evaluateB2HostPlan(plan) {
  const reasons = [];
  if (plan?.execution !== 'NOT_RUN' || plan?.hostStarted !== false || plan?.dockerInvoked !== false) reasons.push('started');
  if (plan?.candidateBase !== B2_CANDIDATE_BASE) reasons.push('candidate-base');
  if (plan?.frozenHead != null) reasons.push('frozen-head');
  if (plan?.replacesProductionImage830ec81c !== false) reasons.push('replaces-production');
  if (plan?.productionImageId !== PRODUCTION_IMAGE_ID) reasons.push('production-image');
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  if (steps.length < 9) reasons.push('steps');
  if (steps.some((step) => step.status !== 'NOT_RUN')) reasons.push('step-status');
  for (const id of REQUIRED_STEPS) {
    if (!steps.some((step) => step.id === id)) reasons.push(`step:${id}`);
  }
  const decisions = plan?.ownerDecisionCases ?? [];
  for (const id of OWNER_DECISION_CASES) {
    const row = decisions.find((item) => item.caseId === id);
    if (!row || row.verdict !== 'NOT RUN' || row.ownerAccepted !== true || row.ownerAcceptedNotRun !== true || row.passForbidden !== true) reasons.push(`owner:${id}`);
    if (row?.verdict === 'PASS') reasons.push(`owner-pass:${id}`);
  }
  if (decisions.length !== OWNER_DECISION_CASES.length) reasons.push('owner-count');
  const prep = steps.find((step) => step.id === 'runtime-prep');
  if (prep?.authorized !== true || prep?.status !== 'NOT_RUN') reasons.push('runtime-prep');
  const prepAction = String(prep?.action ?? '');
  if (!prepAction.includes('LAB_ERP_DB_CONNECT_STRING') || !prepAction.includes('LCCS') || !prepAction.includes('.invalid') || !prepAction.includes('0600')) reasons.push('runtime-prep-handoff');
  if (!prepAction.includes('192.168.1.246:1521/topprod') || !prepAction.includes('no connectString') || !prepAction.includes('do not rewrite the read-only copy')) reasons.push('runtime-prep-readonly-basis');
  const ritStep = steps.find((step) => step.id === 'rit-refresh');
  if (!ritStep || ritStep.status !== 'NOT_RUN') reasons.push('rit-step');
  const rit = plan?.rit ?? {};
  if (rit.initialTtlSeconds !== 300 || rit.maxTtlSeconds !== 3600 || rit.tokenFrozen !== false) reasons.push('rit-ttl');
  for (const id of ['prewindow', 'Step5-matrix', 'Step6-dsh', 'ttl-expiry']) {
    if (!Array.isArray(rit.refreshBefore) || !rit.refreshBefore.includes(id)) reasons.push(`rit-refresh:${id}`);
  }
  if (rit.prewindowSmoke !== 'isolated-lab-governance-auth') reasons.push('rit-smoke');
  if (!Array.isArray(rit.freezeRecords) || !rit.freezeRecords.includes('kid') || !rit.freezeRecords.includes('publicKey')) reasons.push('rit-freeze-records');
  const preflight = Array.isArray(plan?.hostPreflight) ? plan.hostPreflight : [];
  for (const item of B2_HOST_PREFLIGHT) {
    const row = preflight.find((entry) => entry.id === item.id);
    if (!row || row.status !== 'AUTHORIZED_NOT_RUN' || row.executed !== false) reasons.push(`preflight:${item.id}`);
  }
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN' };
}

export function parseEnvAssignments(text) {
  const values = {};
  for (const line of String(text ?? '').split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    values[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return values;
}

export function validateComposeSources(rootDir) {
  const reasons = [];
  let compose = '';
  let caddy = '';
  try {
    compose = readFileSync(resolve(rootDir, LAB_DIR, 'compose.lab182.yml'), 'utf8');
    caddy = readFileSync(resolve(rootDir, LAB_DIR, 'Caddyfile.lab182'), 'utf8');
  } catch {
    return { ok: false, reasons: ['compose-source'], execution: 'NOT_RUN' };
  }
  for (const token of COMPOSE_TOKENS) {
    if (!compose.includes(token)) reasons.push(`compose:${token}`);
  }
  for (const token of CADDY_TOKENS) {
    if (!caddy.includes(token)) reasons.push(`caddy:${token}`);
  }
  if (/\n\s*build:/.test(compose)) reasons.push('compose-build');
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN' };
}

const AUTHORIZED_READONLY_ERP_CONNECT = '192.168.1.246:1521/topprod';
const OFFLINE_PLACEHOLDER_ERP_CONNECT = 'lab-oracle.invalid:1521/LAB';

function maskEnvAssignmentOnce(text, key, value) {
  const needle = `${key}=${value}`;
  const source = String(text ?? '');
  const index = source.indexOf(needle);
  if (index < 0) return source;
  return source.slice(0, index) + `${key}=` + source.slice(index + needle.length);
}

export function validateLab182EnvText(text, runDir) {
  const reasons = [];
  const root = String(runDir ?? '').replace(/\\/g, '/');
  const values = parseEnvAssignments(text);
  if (text.includes('__')) reasons.push('placeholder');
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(text) || text.includes('eyJ')) reasons.push('secret-material');
  const connect = values.LAB_ERP_DB_CONNECT_STRING ?? '';
  if (connect && !/^[^@\s]{1,256}$/.test(connect)) reasons.push('erp-connect-shape');
  const hostScan = connect === AUTHORIZED_READONLY_ERP_CONNECT
    ? maskEnvAssignmentOnce(text, 'LAB_ERP_DB_CONNECT_STRING', AUTHORIZED_READONLY_ERP_CONNECT)
    : text;
  if (hostScan.includes('10.0.6.179')) reasons.push('production-host:10.0.6.179');
  if (hostScan.includes('192.168.1.246')) reasons.push('production-host:192.168.1.246');
  const invalidScan = connect === OFFLINE_PLACEHOLDER_ERP_CONNECT
    ? maskEnvAssignmentOnce(text, 'LAB_ERP_DB_CONNECT_STRING', OFFLINE_PLACEHOLDER_ERP_CONNECT)
    : text;
  if (/\.invalid\b/i.test(invalidScan)) reasons.push('invalid-placeholder');
  if (!/lab182/i.test(root)) reasons.push('run-dir-lab182');
  for (const key of REQUIRED_ENV) {
    if (!values[key]) reasons.push(`missing:${key}`);
  }
  if (values.LAB_CADDY_HOST !== 'localhost') reasons.push('caddy-host');
  if (values.LAB_CADDY_PORT !== '14433') reasons.push('caddy-port');
  if (values.COMPOSE_PROJECT_NAME !== 'eaagp-lab182') reasons.push('project');
  if (values.LAB_DUMP_SHA256 && values.LAB_DUMP_SHA256.toLowerCase() !== EXPECTED_DUMP_SHA256) reasons.push('dump-sha256');
  const ritFp = values.LAB_RIT_KEY_FINGERPRINT ?? '';
  if (ritFp && !/^[0-9a-f]{64}$/.test(ritFp)) reasons.push('rit-fingerprint');
  if (ritFp && values.LAB_RIT_KEY_KID && values.LAB_RIT_KEY_KID !== `rit_${ritFp.slice(0, 16)}`) reasons.push('rit-kid-mismatch');
  const expect = {
    LAB_CERTS_DIR: `${root}/certs`,
    LAB_SECRETS_DIR: `${root}/secrets`,
    LAB_EVIDENCE_DIR: `${root}/evidence`,
    LAB_NODE_AGENT_DIR: `${root}/node-agent`,
    LAB_PGDATA: `${root}/pgdata`,
    LAB_DUMP_PATH: `${root}/current-20261225.dump`,
    LAB_ORACLE_INSTANTCLIENT_DIR: `${root}/instantclient`,
    LAB_CA_FILE: `${root}/certs/ca.pem`,
    LAB_SERVER_CERT_FILE: `${root}/certs/server.pem`,
    LAB_SERVER_KEY_FILE: `${root}/certs/server.key`,
    LAB_NODE_CERT_FILE: `${root}/certs/node.lab.182.pem`,
    LAB_NODE_KEY_FILE: `${root}/certs/node.lab.182.key`,
  };
  for (const [key, value] of Object.entries(expect)) {
    if (values[key] !== value) reasons.push(`path:${key}`);
  }
  if (values.QMS_MYSQL_SECRET !== 'file:/run/secrets/qms-mysql.json') reasons.push('qms-secret-ref');
  if (values.ERP_DB_PASSWORD_SECRET !== 'file:/run/secrets/erp-oracle.json') reasons.push('erp-secret-ref');
  if (values.RUNTIME_IDENTITY_PRIVATE_KEY_FILE !== '/run/secrets/rit-private.pem') reasons.push('rit-key-ref');
  if (values.LAB_ERP_DB_USER !== 'LCCS') reasons.push('erp-user');
  if (values.LAB_QMS_SAMPLE_PRODUCT_NO !== '3000042352') reasons.push('qms-sample');
  if (values.LAB_ERP_SAMPLE_WORK_ORDER !== 'AEMF-21120001') reasons.push('erp-work-order');
  if (values.LAB_ERP_SAMPLE_MATERIAL_CODE !== '01-3-001-1157001') reasons.push('erp-material');
  const allowedMarketFlags = new Set(String(values.LAB_ALLOWED_MARKET_FLAGS ?? '').split(',').map((item) => item.trim()).filter(Boolean));
  for (const [key, val] of Object.entries(values)) {
    if (!key.startsWith('MARKET_')) continue;
    if (/^(?:true|1|on|yes)$/i.test(String(val ?? '').trim())) reasons.push(`market-enabled:${key}`);
    if (!allowedMarketFlags.has(key)) reasons.push(`market-unallowlisted:${key}`);
  }
  if (text.includes('erp-ssh.json')) reasons.push('erp-ssh');
  const dumpPresent = existsSync(values.LAB_DUMP_PATH ?? '');
  const instantClientReady = existsSync(resolve(root, 'instantclient', 'libclntsh.so'))
    || existsSync(resolve(root, 'instantclient', 'oci.dll'));
  if (dumpPresent) reasons.push('dump-unexpected');
  return {
    ok: reasons.length === 0,
    reasons,
    dumpPresent,
    instantClientReady,
    pgdataIsNamedVolume: true,
    namedVolume: 'eaagp-lab182-pgdata',
  };
}

function redactProbe(text) {
  return String(text ?? '').replace(/[A-Fa-f0-9]{32,}/g, '<redacted>').slice(0, 240);
}

export function probeDockerComposeConfig({ composeFile, envFile, spawnImpl = spawnSync, env = process.env } = {}) {
  const args = ['compose', '-f', composeFile, '--env-file', envFile, 'config'];
  if (args.some((arg) => ['up', 'build', 'push', 'pull', 'run'].includes(arg))) {
    return { ok: false, status: 'REFUSED', reason: 'dangerous', dockerInvoked: false, stdoutOmitted: true };
  }
  const clean = {};
  for (const key of ['PATH', 'Path', 'SystemRoot', 'PATHEXT', 'COMSPEC', 'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'PROGRAMDATA', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'TEMP', 'TMP', 'WINDIR']) {
    if (env[key]) clean[key] = env[key];
  }
  let result;
  try {
    result = spawnImpl('docker', args, { encoding: 'utf8', timeout: 20000, windowsHide: true, env: clean });
  } catch {
    return { ok: false, status: 'NOT_RUN', reason: 'spawn', dockerInvoked: false, stdoutOmitted: true };
  }
  if (result?.error || result?.status == null) {
    return { ok: false, status: 'NOT_RUN', reason: result?.error?.code || 'docker-missing', dockerInvoked: false, stdoutOmitted: true };
  }
  const stderr = redactProbe(result.stderr);
  const leaked = /BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(String(result.stdout ?? ''));
  return {
    ok: result.status === 0 && !leaked,
    status: result.status === 0 ? 'CONFIG_OK' : 'CONFIG_FAIL',
    exitCode: result.status,
    dockerInvoked: true,
    stdoutOmitted: true,
    leaked,
    stderr,
  };
}

function main() {
  const refused = process.argv.slice(2).find((token) => ['--build', '--push', '--up', '--ssh', '--docker'].includes(token));
  if (refused) {
    console.error(`WAVE2_B2_HOST_REFUSED ${refused}`);
    process.exit(2);
  }
  const plan = buildB2HostPlan();
  const judged = evaluateB2HostPlan(plan);
  if (!judged.ok) {
    console.error('WAVE2_B2_HOST_FAIL');
    process.exit(1);
  }
  console.log(JSON.stringify(plan, null, 2));
  console.log('WAVE2_B2_HOST_NOT_RUN');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
