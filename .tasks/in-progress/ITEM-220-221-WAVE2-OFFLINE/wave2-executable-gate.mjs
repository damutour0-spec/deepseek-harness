// Wave-2 window gate. Builds real commands and can run them only after the
// confirm, window authorization, and local lab checks all pass.
// The default call is a dry-run plan. It does not spawn or open a socket.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { EVIDENCE_MANIFEST, PRODUCTION_IMAGE_ID, WAVE2_GATES, evaluateWave2WindowArchive } from './wave2-lab-contracts.mjs';
import { assertWindowD1Fields, d1WindowFields } from './wave2-b3-fixtures.mjs';
import { E00_ID, E00_STATUS, evaluateBoundWindowE00, resolveBoundE00 } from './wave2-e00-draft.mjs';
import { assessDshTemplate, judgeOwnerNotRunCase } from './wave2-offline-contracts.mjs';
import {
  LAB182_DIR,
  NEW_WAVE2_SCRIPTS,
  REUSED_LAB182_SCRIPTS,
  SPAWNABLE_SCRIPTS,
  WAVE2_COMPOSE_PROJECT,
  WAVE2_CONFIRM_ENV,
  WAVE2_CONFIRM_VALUE,
  WAVE2_DIR,
  WAVE2_HEALTHZ_PATH,
  WAVE2_LAB_DB,
  WAVE2_LAB_HOST,
  WAVE2_LAB_MARKER,
  WAVE2_LAB_ORIGIN,
  WINDOW_AUTHORIZATION_SCHEMA,
} from './wave2-reuse-manifest.mjs';

const COMPOSE_FILE = `${LAB182_DIR}/compose.lab182.yml`;
const ENV_EXAMPLE = `${LAB182_DIR}/env.lab182.example`;
const NODE_TEMPLATE = `${WAVE2_DIR}/node-agent.config.env.example`;
const FORBIDDEN_ARG = /\b(ssh|scp)\b/i;

export function checkControlledLf(files) {
  const reasons = [];
  for (const file of files ?? []) {
    const text = String(file?.text ?? '');
    if (text.includes('\0')) reasons.push(`nul:${file.path}`);
    if (text.includes('\r')) reasons.push(`crlf:${file.path}`);
  }
  return { ok: reasons.length === 0, reasons };
}

const WAVE2_IMAGE_TAG_SHAPE = /^deploy-governance:wave2-lab-[a-z0-9._-]+$/;
const PRODUCTION_IMAGE_TAG = 'deploy-governance:window1-407bc56-20261225';

export function resolveWindowGovernanceImage({ env = {}, imageRef = '', expectedImageDigest = '' } = {}) {
  const labTag = String(env.LAB_GOVERNANCE_IMAGE_TAG ?? '').trim();
  const labId = String(env.LAB_GOVERNANCE_IMAGE_ID ?? '').trim();
  const waveTag = String(env.WAVE2_EXPECTED_IMAGE_TAG ?? '').trim();
  const waveId = String(env.WAVE2_EXPECTED_IMAGE_ID ?? '').trim();
  const cliTag = String(imageRef ?? '').trim();
  const cliId = String(expectedImageDigest ?? '').trim();
  const envRequested = Boolean(waveTag || waveId);
  if (!envRequested && !cliTag && !cliId) {
    return { ok: true, requested: false, wave2NewImage: false, imageRef: '', expectedImageDigest: '', reasons: [] };
  }
  if (!envRequested) {
    const reasons = [];
    if (!cliTag || !cliId) reasons.push('image-pair');
    if (cliId === PRODUCTION_IMAGE_ID || cliTag === PRODUCTION_IMAGE_TAG || cliTag.includes('window1-407bc56-20261225')) reasons.push('production-image');
    return {
      ok: reasons.length === 0,
      requested: true,
      wave2NewImage: false,
      imageRef: cliTag,
      expectedImageDigest: cliId,
      reasons,
    };
  }
  const reasons = [];
  if (!waveTag || !waveId || !labTag || !labId) reasons.push('image-pair');
  if (waveTag && labTag && waveTag !== labTag) reasons.push('image-tag-mismatch');
  if (waveId && labId && waveId !== labId) reasons.push('image-id-mismatch');
  const tag = waveTag;
  const id = waveId;
  if (tag && !WAVE2_IMAGE_TAG_SHAPE.test(tag)) reasons.push('wave2-tag-shape');
  if (tag === PRODUCTION_IMAGE_TAG || tag.includes('window1-407bc56-20261225')) reasons.push('production-tag');
  if (id && !/^sha256:[0-9a-f]{64}$/.test(id)) reasons.push('wave2-id-shape');
  if (id === PRODUCTION_IMAGE_ID) reasons.push('production-image-id');
  if ((cliTag && !cliId) || (!cliTag && cliId)) reasons.push('cli-pair');
  if (cliTag && tag && cliTag !== tag) reasons.push('cli-tag-mismatch');
  if (cliId && id && cliId !== id) reasons.push('cli-id-mismatch');
  const unique = [...new Set(reasons)];
  return {
    ok: unique.length === 0,
    requested: true,
    wave2NewImage: unique.length === 0,
    imageRef: tag,
    expectedImageDigest: id,
    reasons: unique,
  };
}

export function evaluateImageInspect({ imageId, productionImageId = PRODUCTION_IMAGE_ID } = {}) {
  if (imageId == null || imageId === '') {
    return { ok: true, reasons: [], imageBuild: 'NOT_RUN', imageId: null, replacesProductionImage830ec81c: false };
  }
  const reasons = [];
  if (imageId === productionImageId) reasons.push('replaces-production');
  if (typeof imageId !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(imageId)) reasons.push('image-id');
  return {
    ok: reasons.length === 0,
    reasons,
    imageBuild: 'INSPECT_ONLY',
    imageId: reasons.length === 0 ? imageId : null,
    replacesProductionImage830ec81c: false,
  };
}

export function redactEvidence(value) {
  if (typeof value === 'string') {
    if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(value)) return '[REDACTED]';
    return value.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/g, 'Bearer [REDACTED]');
  }
  if (Array.isArray(value)) return value.map((item) => redactEvidence(item));
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (/password|secret|private|token|authorization/i.test(key) && typeof item === 'string') out[key] = '[REDACTED]';
    else out[key] = redactEvidence(item);
  }
  return out;
}

export function assertLabHttpUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw Object.assign(new Error('origin'), { code: 'origin' });
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'localhost' || parsed.port !== '14433') {
    throw Object.assign(new Error('origin'), { code: 'origin' });
  }
  return parsed;
}

export function assertCommandAllowed(command) {
  const file = String(command?.file ?? '');
  const args = Array.isArray(command?.args) ? command.args.map((item) => String(item)) : [];
  const blob = `${file}\n${args.join('\n')}`;
  if (FORBIDDEN_ARG.test(blob) || blob.includes(WAVE2_LAB_HOST) || blob.includes('node.win.1')) {
    throw Object.assign(new Error('forbidden-target'), { code: 'forbidden-target' });
  }
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(blob)) throw Object.assign(new Error('secret-material'), { code: 'secret-material' });
  const base = file.replace(/\\/g, '/').split('/').pop();
  if (base === 'node' || base === 'node.exe' || file === process.execPath) {
    const script = String(args[0] ?? '').replace(/\\/g, '/');
    const allowed = SPAWNABLE_SCRIPTS.some((item) => script === item || script.endsWith(`/${item}`));
    if (!allowed) throw Object.assign(new Error('script'), { code: 'script' });
    return { ok: true, kind: 'node' };
  }
  if (base === 'docker' || base === 'docker.exe') {
    if (args.includes('build') || args.includes('push') || args.includes('pull')) {
      throw Object.assign(new Error('docker-mutation'), { code: 'docker-mutation' });
    }
    if (args[0] === 'image' && args[1] === 'inspect') return { ok: true, kind: 'docker-inspect' };
    const projectAt = args.indexOf('-p');
    if (args[0] !== 'compose' || args[projectAt + 1] !== WAVE2_COMPOSE_PROJECT) {
      throw Object.assign(new Error('docker-project'), { code: 'docker-project' });
    }
    return { ok: true, kind: 'docker-compose' };
  }
  if (base === 'psql' || base === 'psql.exe') {
    const host = args[args.indexOf('-h') + 1];
    const port = args[args.indexOf('-p') + 1];
    const database = args[args.indexOf('-d') + 1];
    if (host !== WAVE2_LAB_DB.host || port !== String(WAVE2_LAB_DB.port) || database !== WAVE2_LAB_DB.database) {
      throw Object.assign(new Error('psql-target'), { code: 'psql-target' });
    }
    return { ok: true, kind: 'psql' };
  }
  throw Object.assign(new Error('command'), { code: 'command' });
}

export function assertCleanupPath(target) {
  if (target == null || target === '') return { ok: false, reasons: ['cleanup-path'] };
  const text = String(target).replace(/\\/g, '/');
  if (text.includes('*') || text.includes('eaagp-lab182') || text.split('/').some((seg) => seg === '.' || seg === '..')) {
    return { ok: false, reasons: ['cleanup-glob'] };
  }
  if (!/^\/tmp\/eaagp-wave2-\d{8}-[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)?$/.test(text)) {
    return { ok: false, reasons: ['cleanup-path'] };
  }
  return { ok: true, reasons: [] };
}

export function assertLab182RunPath(target) {
  const checked = assertCleanupPath(target);
  if (!checked.ok) return checked;
  const text = String(target).replace(/\\/g, '/');
  if (!/lab182/i.test(text)) return { ok: false, reasons: ['run-dir-lab182'] };
  return { ok: true, reasons: [] };
}

const ISOLATED_LAB182_FILE_RE = /^\/tmp\/eaagp-wave2-\d{8}-[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+$/;
const FORBIDDEN_MTLS_PATH_TOKENS = Object.freeze([
  '/opt/eaagp',
  '.runtime/security',
  '/secrets/mtls',
  '/deploy/mtls',
  'node.win.1',
  '.env.prod',
  'erp-ssh.json',
  'C:/eaagp',
  'c:/eaagp',
]);

function mtlsCodeForKind(kind) {
  if (kind === 'ca') return 'ca-file';
  if (kind === 'cert') return 'node-cert-file';
  if (kind === 'key') return 'node-key-file';
  if (kind === 'token') return 'rit-token-file';
  return 'mtls-file';
}

export function assertLabMtlsFilePath(filePath, kind = 'ca', { runDir = null } = {}) {
  const code = mtlsCodeForKind(kind);
  const normalized = String(filePath ?? '').trim().replace(/\\/g, '/');
  if (!normalized || normalized.includes('__') || normalized.includes('*')) {
    throw Object.assign(new Error(code), { code });
  }
  if (normalized.split('/').some((seg) => seg === '.' || seg === '..')) {
    throw Object.assign(new Error(code), { code });
  }
  if (FORBIDDEN_MTLS_PATH_TOKENS.some((token) => normalized.includes(token))) {
    throw Object.assign(new Error(code), { code });
  }
  if (!ISOLATED_LAB182_FILE_RE.test(normalized) || !/lab182/i.test(normalized)) {
    throw Object.assign(new Error(code), { code });
  }
  if (runDir) {
    const normalizedRun = String(runDir).trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (!normalizedRun || !normalized.startsWith(`${normalizedRun}/`)) {
      throw Object.assign(new Error(code), { code });
    }
  }
  return normalized;
}

export function cleanupRunDir(target) {
  const checked = assertCleanupPath(target);
  if (!checked.ok) return { ...checked, removed: false, verifiedAbsent: false };
  if (!existsSync(target)) return { ok: true, reasons: [], removed: false, verifiedAbsent: true };
  let real;
  try {
    real = realpathSync(target);
  } catch {
    return { ok: false, reasons: ['cleanup-realpath'], removed: false, verifiedAbsent: false };
  }
  const normalized = real.replace(/\\/g, '/');
  const base = basename(target);
  if (!normalized.endsWith(`/${base}`) || !normalized.includes('/eaagp-wave2-')) {
    return { ok: false, reasons: ['cleanup-realpath'], removed: false, verifiedAbsent: false };
  }
  rmSync(real, { recursive: true, force: false });
  if (existsSync(target) || existsSync(real)) {
    return { ok: false, reasons: ['cleanup-not-zero'], removed: false, verifiedAbsent: false };
  }
  return { ok: true, reasons: [], removed: true, verifiedAbsent: true };
}

export function localInterfacesIncludeLab(listInterfaces = networkInterfaces) {
  const nets = listInterfaces() ?? {};
  for (const entries of Object.values(nets)) {
    for (const entry of entries ?? []) {
      if (entry?.address === WAVE2_LAB_HOST) return true;
    }
  }
  return false;
}

export function evaluateWindowAuthorization(record) {
  const reasons = [];
  if (!record || record.schema !== WINDOW_AUTHORIZATION_SCHEMA) reasons.push('schema');
  if (record?.e00Id !== E00_ID) reasons.push('e00-id');
  if (record?.status !== 'AUTHORIZED_WINDOW') reasons.push('status');
  if (record?.labHost !== WAVE2_LAB_HOST) reasons.push('lab-host');
  if (record?.zeroProductionWrite !== true) reasons.push('zero-production-write');
  if (record?.executionAuthorized !== true) reasons.push('execution-authorized');
  if (record?.replacesProductionImage830ec81c === true) reasons.push('replaces-production');
  if (record?.imageId === PRODUCTION_IMAGE_ID) reasons.push('production-image');
  return { ok: reasons.length === 0, reasons };
}

export function canonicalJson(value) {
  return `${JSON.stringify(value)}\n`;
}

export function sha256Text(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

export function buildExecutedProof(evidence, body, extra = {}) {
  const text = canonicalJson(body);
  return JSON.stringify({
    execution: 'EXECUTED',
    evidence,
    evidenceSha256: sha256Text(text),
    body,
    ...extra,
  });
}

export function parseExecutedPayload(stdout) {
  const text = String(stdout ?? '');
  let payload = null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      payload = JSON.parse(text.slice(start, end + 1));
    } catch {
      payload = null;
    }
  }
  const executed = payload?.execution === 'EXECUTED' || String(payload?.runStatus ?? '').startsWith('EXECUTED');
  const notRunLine = /^(WAVE2_WINDOW_NOT_RUN|WAVE2_D1_NOT_RUN|ITEM220_NOT_RUN)$/m.test(text);
  const notRunStatus = payload?.runStatus === 'NOT RUN' || payload?.execution === 'NOT_RUN';
  if ((notRunLine || notRunStatus) && !executed) return { ok: false, reasons: ['not-run'], payload };
  if (!executed) return { ok: false, reasons: ['missing-executed'], payload };
  return { ok: true, reasons: [], payload };
}

const EXCLUDED_CASE_IDS = new Set(['D3_TOOL_GRANT', 'D2_REAL_ENGINES']);

function caseVerdictProblem(item) {
  const id = String(item?.id ?? item?.caseId ?? '');
  const exclusion = item?.exclusion === true || EXCLUDED_CASE_IDS.has(id);
  const verdict = item?.verdict;
  const notRun = verdict === 'NOT RUN' || verdict === 'NOT_RUN';
  if (exclusion) {
    if (verdict === 'PASS') return 'exclusion-pass';
    if (item?.ownerAccepted === true || item?.ownerAcceptedNotRun === true) return 'exclusion-accepted';
    if (notRun) return null;
    return 'case-verdict';
  }
  const judged = judgeOwnerNotRunCase(item);
  if (judged.whitelisted && notRun && item?.ok !== true && item?.ownerAccepted === true && item?.ownerAcceptedNotRun === true && item?.passForbidden === true && judged.ok) return null;
  if (judged.whitelisted && verdict === 'PASS') return 'whitelist-pass';
  if (!judged.ok) return judged.reasons[0];
  if (verdict !== 'PASS') return 'case-verdict';
  return null;
}

export function acceptChildResult({ stdout = '', status = 0, expectedEvidence = null, storedText = undefined } = {}) {
  if (status !== 0) return { ok: false, reasons: ['exit'] };
  const parsed = parseExecutedPayload(stdout);
  if (!parsed.ok) return { ok: false, reasons: parsed.reasons };
  const payload = parsed.payload ?? {};
  if (!payload.evidence) return { ok: false, reasons: ['evidence-missing'] };
  if (expectedEvidence && payload.evidence !== expectedEvidence) return { ok: false, reasons: ['evidence-binding'] };
  if (!payload.body || typeof payload.body !== 'object') return { ok: false, reasons: ['evidence-body'] };
  const text = canonicalJson(payload.body);
  if (payload.evidenceSha256 !== sha256Text(text)) return { ok: false, reasons: ['evidence-sha'] };
  if (payload.body.ok !== true) return { ok: false, reasons: ['body-ok'], text, payload };
  const cases = [
    ...(Array.isArray(payload.body.results) ? payload.body.results : []),
    ...(Array.isArray(payload.body.cases) ? payload.body.cases : []),
  ];
  const reasons = [];
  for (const item of cases) {
    const problem = caseVerdictProblem(item);
    if (problem) reasons.push(problem);
  }
  if (reasons.length > 0) return { ok: false, reasons, text, payload };
  if (storedText !== undefined && String(storedText) !== text) return { ok: false, reasons: ['evidence-file'], text, payload };
  return { ok: true, reasons: [], body: payload.body, evidence: payload.evidence, evidenceSha256: payload.evidenceSha256, text, payload };
}

const SECRET_TEXT = /BEGIN [A-Z0-9 ]*PRIVATE KEY|PGPASSWORD\s*=\s*\S+|postgres:\/\/[^\s:]+:[^@\s]+@/;

export function scanRedactionTexts(texts) {
  const list = (texts ?? []).map((item) => String(item ?? ''));
  if (list.length === 0 || list.every((item) => item.trim() === '')) return { ok: false, reasons: ['redaction-empty'], scanned: 0 };
  const reasons = [];
  for (const text of list) {
    if (SECRET_TEXT.test(text)) reasons.push('secret');
    if (/Bearer\s+[A-Za-z0-9._~+/-]{8,}/.test(text)) reasons.push('bearer');
  }
  return { ok: reasons.length === 0, reasons, scanned: list.length };
}

export function materializeNodeConfig(template, values) {
  let text = String(template ?? '');
  for (const [key, value] of Object.entries(values ?? {})) {
    if (value == null) continue;
    if (typeof value !== 'string' || value.includes('__') || SECRET_TEXT.test(value)) {
      throw Object.assign(new Error('placeholder'), { code: 'placeholder' });
    }
    text = text.split(`__${key}__`).join(value);
  }
  if (text.includes('__')) throw Object.assign(new Error('placeholder'), { code: 'placeholder' });
  return text;
}

export function configValuesFromInput(input = {}) {
  return {
    LAB_SESSION_RESOURCE_ID: input.sessionResourceId,
    LAB_CADDY_PORT: input.caddyPort ?? '14433',
    LAB_NODE_CERT_FILE: input.nodeCertFile,
    LAB_NODE_KEY_FILE: input.nodeKeyFile,
    LAB_CA_FILE: input.caFile,
    LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE: input.sessionKeysFile,
    LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE: input.releaseKeysFile,
    DSH_CLI_PATH_OR_UNUSED_PLACEHOLDER: input.dshCli ?? 'unused',
    LAB_NODE_ID: input.nodeId ?? 'node.lab.182',
    LAB_NODE_INSTANCE_ID: input.instanceId ?? 'dsh.lab182.node.lab.182',
    ...(input.configValues ?? {}),
  };
}

const WINDOW_ENV_FIELDS = Object.freeze({
  LAB_CA_FILE: 'caFile',
  LAB_NODE_CERT_FILE: 'nodeCertFile',
  LAB_NODE_KEY_FILE: 'nodeKeyFile',
  LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE: 'sessionKeysFile',
  LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE: 'releaseKeysFile',
  LAB_CADDY_PORT: 'caddyPort',
  LAB_NODE_RESOURCE_ID: 'sessionResourceId',
  LAB_SESSION_RESOURCE_ID: 'sessionResourceId',
  LAB_NODE_ID: 'nodeId',
  LAB_NODE_INSTANCE_ID: 'instanceId',
  LAB_RUN_DIR: 'runDir',
  N7_TENANT_ID: 'n7TenantId',
  WRITE_GATE_TENANT_ID: 'writeGateTenantId',
  QMS_TENANT_ID: 'qmsTenantId',
  N7_SESSION_ID: 'n7SessionId',
  N7_POLICY_SUBJECT: 'n7PolicySubject',
  WRITE_GATE_SESSION_ID: 'writeGateSessionId',
  WRITE_GATE_TASK_ID: 'writeGateTaskId',
  WRITE_GATE_GRANT_ID: 'writeGateGrantId',
  WRITE_GATE_DELEGATED_BY: 'writeGateDelegatedBy',
  WRITE_GATE_CALL_ID: 'writeGateCallId',
  WRITE_GATE_LEASE_ID: 'writeGateLeaseId',
  WRITE_GATE_MANIFEST_ID: 'writeGateManifestId',
  WRITE_GATE_ASSIGNMENT_ID: 'writeGateAssignmentId',
  WRITE_GATE_POLICY_RESOURCE: 'writeGatePolicyResource',
  WRITE_GATE_POLICY_SUBJECT: 'writeGatePolicySubject',
  N7_TASK_ID: 'n7TaskId',
  N7_GRANT_ID: 'n7GrantId',
  QMS_SESSION_ID: 'qmsSessionId',
  QMS_TASK_ID: 'qmsTaskId',
  QMS_GRANT_ID: 'qmsGrantId',
  QMS_DELEGATED_BY: 'qmsDelegatedBy',
  QMS_CALL_ID: 'qmsCallId',
  FIXTURE_SEED_SCRIPT: 'fixtureSeedScript',
  D1_N8_SESSION_ID: 'd1N8SessionId',
  D1_N8_TASK_ID: 'd1N8TaskId',
  D1_N8_GRANT_ID: 'd1N8GrantId',
  D1_N8_CALL_ID: 'd1N8CallId',
  D1_N8_DELEGATED_BY: 'd1N8DelegatedBy',
  D1_N6_SESSION_ID: 'd1N6SessionId',
  D1_N6_TASK_ID: 'd1N6TaskId',
  D1_N6_GRANT_ID: 'd1N6GrantId',
  D1_N6_CALL_ID: 'd1N6CallId',
  D1_N6_DELEGATED_BY: 'd1N6DelegatedBy',
  D1_N9_SESSION_ID: 'd1N9SessionId',
  D1_N9_TASK_ID: 'd1N9TaskId',
  D1_N9_GRANT_ID: 'd1N9GrantId',
  D1_N9_CALL_ID: 'd1N9CallId',
  D1_N9_DELEGATED_BY: 'd1N9DelegatedBy',
  LAB_RIT_TOKEN_FILE: 'ritTokenFile',
  LAB_PG_PASSWORD: 'dbPassword',
  LAB_QMS_SAMPLE_PRODUCT_NO: 'qmsSampleProductNo',
  LAB_ERP_SAMPLE_WORK_ORDER: 'erpSampleWorkOrder',
});

export const D1_WINDOW_FIELD_NAMES = Object.freeze([
  'd1N8SessionId', 'd1N8TaskId', 'd1N8GrantId', 'd1N8CallId', 'd1N8DelegatedBy',
  'd1N502SessionId', 'd1N502TaskId', 'd1N502GrantId', 'd1N502CallId', 'd1N502DelegatedBy',
  'd1N502ControlSessionId', 'd1N502ControlTaskId', 'd1N502ControlGrantId', 'd1N502ControlCallId', 'd1N502ControlDelegatedBy',
  'd1N6SessionId', 'd1N6TaskId', 'd1N6GrantId', 'd1N6CallId', 'd1N6DelegatedBy',
  'd1N9SessionId', 'd1N9TaskId', 'd1N9GrantId', 'd1N9CallId', 'd1N9DelegatedBy',
]);

export const AUTHORIZED_STRINGS = Object.freeze([
  'authorizationPath', 'markerPath', 'runDir', 'caFile', 'sessionResourceId',
  'nodeId', 'instanceId',
  'nodeCertFile', 'nodeKeyFile', 'sessionKeysFile', 'releaseKeysFile', 'caddyPort',
  'n7TenantId', 'writeGateTenantId', 'qmsTenantId', 'n7SessionId', 'n7TaskId', 'n7GrantId', 'n7PolicySubject',
  'writeGateSessionId', 'writeGateTaskId', 'writeGateGrantId', 'writeGateDelegatedBy', 'writeGateCallId', 'writeGatePolicySubject',
  'qmsSessionId', 'qmsTaskId', 'qmsGrantId', 'qmsDelegatedBy', 'qmsCallId', 'fixtureSeedScript',
  ...D1_WINDOW_FIELD_NAMES,
]);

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

function parseJsonField(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function loadWindowConfig(envText, authorization = null) {
  const env = parseEnvAssignments(envText);
  const fromEnv = {};
  for (const [key, field] of Object.entries(WINDOW_ENV_FIELDS)) {
    if (env[key]) fromEnv[field] = env[key];
  }
  const windowConfig = authorization?.windowConfig && typeof authorization.windowConfig === 'object'
    ? { ...authorization.windowConfig }
    : {};
  delete windowConfig.dbPassword;
  delete windowConfig.password;
  const config = { ...fromEnv, ...windowConfig };
  config.expectedQmsActor = parseJsonField(config.expectedQmsActor);
  if (config.writeGate && typeof config.writeGate === 'object') {
    config.writeGate = { ...config.writeGate, expectedActor: parseJsonField(config.writeGate.expectedActor) };
  }
  const dbPassword = fromEnv.dbPassword ?? env.LAB_PG_PASSWORD ?? null;
  delete config.dbPassword;
  return { config, dbPassword };
}

export function filledSecretFree(value) {
  return typeof value === 'string' && value.trim() !== '' && !value.includes('__') && !SECRET_TEXT.test(value);
}

export function assessAuthorizedConfig(input = {}) {
  const reasons = [];
  for (const key of AUTHORIZED_STRINGS) {
    const value = input[key];
    if (value == null || value === '') reasons.push(`missing:${key}`);
    else if (!filledSecretFree(String(value))) reasons.push(`placeholder:${key}`);
  }
  if (input.caddyPort && input.caddyPort !== '14433') reasons.push('caddy-port');
  if (!input.expectedQmsActor || typeof input.expectedQmsActor !== 'object') reasons.push('missing:expectedQmsActor');
  if (!input.writeGate?.expectedActor || typeof input.writeGate.expectedActor !== 'object') reasons.push('missing:writeGate.expectedActor');
  if (!input.writeGate?.evidence || typeof input.writeGate.evidence !== 'object') reasons.push('missing:writeGate.evidence');
  if (!assertCleanupPath(input.runDir).ok) reasons.push('run-dir');
  for (const [key, kind] of [['caFile', 'ca'], ['nodeCertFile', 'cert'], ['nodeKeyFile', 'key']]) {
    const value = input[key];
    if (typeof value === 'string' && value !== '' && filledSecretFree(value)) {
      try {
        assertLabMtlsFilePath(value, kind, { runDir: input.runDir ?? null });
      } catch {
        reasons.push(`invalid:${key}`);
      }
    }
  }
  reasons.push(...assertWindowD1Fields(input).reasons);
  return { ok: reasons.length === 0, reasons };
}

export function nodeAgentEnv(input = {}) {
  const resource = input.sessionResourceId ?? '';
  const port = input.caddyPort ?? '14433';
  // 05e lab identity. node.lab.wave2 is only a certificate SAN and an explicit test fixture.
  return {
    CONTROL_PLANE: `https://localhost:${port}`,
    DEPLOYMENT_ENV: 'lab',
    NODE_ID: input.nodeId ?? 'node.lab.182',
    INSTANCE_ID: input.instanceId ?? 'dsh.lab182.node.lab.182',
    MTLS_CLIENT_CERT_FILE: input.nodeCertFile ?? '',
    MTLS_CLIENT_KEY_FILE: input.nodeKeyFile ?? '',
    MTLS_CA_FILE: input.caFile ?? '',
    SESSION_RESOURCE_ID: resource,
    RIT_RESOURCE_ID: resource,
    SESSION_TRUSTED_PUBLIC_KEYS_FILE: input.sessionKeysFile ?? '',
    RELEASE_TRUSTED_PUBLIC_KEYS_FILE: input.releaseKeysFile ?? '',
  };
}

export function nodeAgentConfigPath(runDir) {
  return `${String(runDir ?? '').replace(/\\/g, '/')}/node-agent/config.env`;
}

export function nodeAgentLogPath(runDir) {
  return `${String(runDir ?? '').replace(/\\/g, '/')}/node-agent/node-agent.log`;
}

export function assertCaPem(text) {
  const body = String(text ?? '');
  if (!body.includes('BEGIN CERTIFICATE') || body.includes('PRIVATE KEY')) {
    throw Object.assign(new Error('ca-file'), { code: 'ca-file' });
  }
  return { ok: true };
}

export function writeControlledConfig(outputPath, text, runDir) {
  const expected = nodeAgentConfigPath(runDir);
  const got = String(outputPath ?? '').replace(/\\/g, '/');
  if (!assertCleanupPath(String(runDir ?? '').replace(/\\/g, '/')).ok || got !== expected) {
    throw Object.assign(new Error('config-path'), { code: 'config-path' });
  }
  if (String(text ?? '').includes('__') || SECRET_TEXT.test(text)) {
    throw Object.assign(new Error('placeholder'), { code: 'placeholder' });
  }
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, text, { encoding: 'utf8', mode: 0o600 });
  chmodSync(outputPath, 0o600);
  return { path: got, mode: 0o600, sha256: sha256Text(text), inEvidence: false };
}

export function openEvidenceArchive(dir) {
  const base = basename(String(dir ?? '').replace(/\\/g, '/'));
  const judged = evaluateWave2WindowArchive(base, { exists: existsSync(dir) });
  if (!judged.ok) throw Object.assign(new Error(judged.reasons[0] || 'archive'), { code: judged.reasons[0] || 'archive' });
  mkdirSync(dir);
  return {
    dir,
    write(name, text) {
      const target = join(dir, name);
      if (existsSync(target)) throw Object.assign(new Error('evidence-exists'), { code: 'evidence-exists' });
      writeFileSync(target, text, 'utf8');
      const readBack = readFileSync(target, 'utf8');
      if (readBack !== text) throw Object.assign(new Error('evidence-sha'), { code: 'evidence-sha' });
    },
  };
}

export function createEvidenceStore(archive = null) {
  const files = new Map();
  return {
    files,
    write(name, text) {
      if (files.has(name)) throw Object.assign(new Error('evidence-exists'), { code: 'evidence-exists' });
      files.set(name, String(text));
      if (archive) archive.write(name, String(text));
    },
    text(name) {
      return files.get(name) ?? null;
    },
    entries() {
      return [...files.entries()];
    },
  };
}

export function sealEvidenceStore(store) {
  const reserved = new Set(['SHA256SUMS.txt', 'FILELIST.txt', 'redaction-scan.txt', 'operator-witness.json']);
  const payload = store.entries().filter(([name]) => !reserved.has(name));
  if (payload.length === 0) return { ok: false, reasons: ['redaction-empty'] };
  const scan = scanRedactionTexts(payload.map(([, text]) => text));
  if (!scan.ok) return { ok: false, reasons: scan.reasons, scan };
  store.write('redaction-scan.txt', `scanned: ${payload.length}\nfindings: 0\n`);
  store.write('operator-witness.json', canonicalJson({ schema: 'wave2-operator-witness', status: 'PENDING', signed: false }));
  const listed = [...store.files.keys()].filter((name) => name !== 'SHA256SUMS.txt' && name !== 'FILELIST.txt').sort();
  store.write('FILELIST.txt', `${listed.join('\n')}\n`);
  const sumLines = [];
  for (const name of [...store.files.keys()].filter((item) => item !== 'SHA256SUMS.txt').sort()) {
    sumLines.push(`${sha256Text(store.text(name))}  ${name}`);
  }
  store.write('SHA256SUMS.txt', `${sumLines.join('\n')}\n`);
  const sums = store.text('SHA256SUMS.txt').trim().split('\n');
  if (sums.length !== store.files.size - 1) return { ok: false, reasons: ['sums-count'] };
  const fileList = new Set(store.text('FILELIST.txt').trim().split('\n'));
  for (const line of sums) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) return { ok: false, reasons: ['sums-parse'] };
    if (!fileList.has(match[2]) && match[2] !== 'FILELIST.txt') return { ok: false, reasons: ['filelist'] };
    if (sha256Text(store.text(match[2])) !== match[1]) return { ok: false, reasons: ['sums-mismatch'] };
  }
  if ([...fileList].some((name) => !store.files.has(name))) return { ok: false, reasons: ['filelist'] };
  return { ok: true, reasons: [], files: store.files.size, scanned: payload.length };
}

export function defaultProbeTcp({ host = '127.0.0.1', port = 15432, expect = 'open' } = {}) {
  return new Promise((resolveProbe) => {
    const socket = connect({ host, port, family: 4 });
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (expect === 'closed') resolveProbe({ ok: open === false, reasons: open ? ['port-open'] : [], open });
      else resolveProbe({ ok: open === true, reasons: open ? [] : ['port-closed'], open });
    };
    socket.setTimeout(300);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function nodeStep(id, script, args, env, evidence, extra = {}) {
  return {
    id,
    kind: 'spawn',
    proof: 'child-executed',
    cleanup: extra.cleanup === true,
    evidence,
    command: { file: process.execPath, args: [script, ...args], env, cwd: '.' },
    inputs: extra.inputs ?? [],
    outputs: [evidence],
  };
}

function composeCommand(envFile, args, withEnv = true) {
  const prefix = ['compose', '-p', WAVE2_COMPOSE_PROJECT, '-f', COMPOSE_FILE];
  if (withEnv) prefix.push('--env-file', envFile);
  return { file: 'docker', args: [...prefix, ...args], cwd: '.' };
}

function childAuthArgs(input, envFile, evidenceDir) {
  return [
    '--env-file', envFile,
    '--evidence-dir', evidenceDir,
    '--window-authorization', input.authorizationPath ?? '',
    '--lab-marker', input.markerPath ?? '',
    '--i-understand-lab-only',
  ];
}

export function buildWindowPlan(input = {}) {
  const evidenceDir = input.evidenceDir ?? 'evidence-YYYYMMDD-wave2-item220-d1-window';
  const envFile = input.envFile ?? ENV_EXAMPLE;
  const baselineEnv = { [ 'LAB182_BASELINE_CONFIRM' ]: 'LAB182-READONLY-BASELINE' };
  const configPath = input.configPath ?? (input.runDir ? nodeAgentConfigPath(input.runDir) : 'wave2-node-agent.config.env');
  const childEnv = { [WAVE2_CONFIRM_ENV]: input.confirm ?? '' };
  const agentEnv = nodeAgentEnv(input);
  const agentLog = input.runDir ? nodeAgentLogPath(input.runDir) : null;
  const steps = [
    nodeStep('G1-baseline-pre', `${LAB182_DIR}/baseline-prod-readonly.mjs`, ['--capture', '--phase', 'pre', '--env-file', envFile, '--evidence-dir', evidenceDir], baselineEnv, '01-g1-baseline-pre.json'),
    {
      id: 'Step1-run-base',
      kind: 'checks',
      cleanup: false,
      evidence: '02-step1-run-base.json',
      outputs: ['02-step1-run-base.json'],
      actions: [
        { kind: 'lf-check', files: [...REUSED_LAB182_SCRIPTS, ...NEW_WAVE2_SCRIPTS, NODE_TEMPLATE] },
        { kind: 'template-check', file: NODE_TEMPLATE },
        {
          kind: 'image-inspect',
          command: { file: 'docker', args: ['image', 'inspect', '--format', '{{.Id}}', input.imageRef ?? 'deploy-governance:wave2-lab-NOTRUN'], cwd: '.' },
        },
      ],
    },
    {
      id: 'Step2-pg16-restore',
      kind: 'checks',
      cleanup: false,
      evidence: '03-step2-pg16.json',
      outputs: ['03-step2-pg16.json'],
      actions: [
        { kind: 'spawn', confirmProbe: 'pg-healthy', command: composeCommand(envFile, ['up', '-d', 'lab-postgres']) },
        { kind: 'tcp-probe', confirms: 'pg-healthy', host: '127.0.0.1', port: 15432, expect: 'open' },
        {
          kind: 'spawn',
          confirmProbe: 'pg-restored',
          command: {
            file: 'docker',
            args: ['compose', '-p', WAVE2_COMPOSE_PROJECT, '--profile', 'restore', '-f', COMPOSE_FILE, '--env-file', envFile, 'run', '--rm', 'lab-pg-restore'],
            cwd: '.',
          },
        },
        { kind: 'tcp-probe', confirms: 'pg-restored', host: '127.0.0.1', port: 15432, expect: 'open' },
      ],
    },
    {
      id: 'Step3a-d6-localhost',
      kind: 'checks',
      cleanup: false,
      evidence: '04-step3a-d6-localhost.json',
      outputs: ['04-step3a-d6-localhost.json'],
      actions: [
        { kind: 'spawn', confirmProbe: 'healthz', command: composeCommand(envFile, ['up', '-d', 'lab-governance', 'lab-caddy']) },
        {
          kind: 'http',
          confirms: 'healthz',
          request: { method: 'GET', url: `${WAVE2_LAB_ORIGIN}${WAVE2_HEALTHZ_PATH}`, servername: 'localhost', rejectUnauthorized: true, caFile: input.caFile ?? null, caCheck: 'provided-ca' },
          expectStatus: 200,
        },
      ],
    },
    nodeStep('G2-baseline-mid', `${LAB182_DIR}/baseline-prod-readonly.mjs`, ['--capture', '--phase', 'mid', '--baseline', `${evidenceDir}/01-g1-baseline-pre.json`, '--env-file', envFile, '--evidence-dir', evidenceDir], baselineEnv, '05-g2-baseline-mid.json'),
    nodeStep('Step4a-preregister', `${LAB182_DIR}/preregister-lab182-node.mjs`, ['--env-file', envFile, '--evidence-dir', evidenceDir], { LAB182_PREREG_CONFIRM: 'LAB182-ISOLATED-PREREG' }, '06-step4a-preregister.json'),
    {
      id: 'Step4b-node-agent',
      kind: 'checks',
      cleanup: false,
      evidence: '07-step4b-node-agent.json',
      outputs: ['07-step4b-node-agent.json'],
      inputs: ['CONTROL_PLANE is localhost', 'release signature stays required', 'audience stays enforced', 'background pid and log'],
      actions: [
        { kind: 'materialize-config', file: NODE_TEMPLATE, values: configValuesFromInput(input), outputPath: configPath, runDir: input.runDir ?? null },
        {
          kind: 'spawn-background',
          evidence: '07-step4b-node-agent.json',
          command: {
            file: process.execPath,
            args: ['node-agent/node-agent.mjs', '--config', configPath],
            env: agentEnv,
            cwd: input.runDir ?? '.',
            runDir: input.runDir ?? null,
            logPath: agentLog,
          },
        },
      ],
    },
    nodeStep('G2-preflight', `${LAB182_DIR}/preflight-item182.mjs`, ['--env-file', envFile, '--evidence-dir', evidenceDir], {}, '05-g2-preflight.json'),
    nodeStep('fixtures-seed', `${WAVE2_DIR}/wave2-b3-fixtures.mjs`, ['--apply', '--i-understand-lab-only', '--evidence', '07a-fixtures-seed.json'], childEnv, '07a-fixtures-seed.json'),
    nodeStep('Step5-matrix', `${WAVE2_DIR}/item220-matrix-hook.mjs`, childAuthArgs(input, envFile, evidenceDir), childEnv, '08-step5-matrix.json'),
    nodeStep('Step6-dsh', `${WAVE2_DIR}/d1-injection.mjs`, childAuthArgs(input, envFile, evidenceDir), childEnv, '09-step6-dsh.json'),
    nodeStep('fixtures-cleanup', `${WAVE2_DIR}/wave2-b3-fixtures.mjs`, ['--apply', '--cleanup-all', '--i-understand-lab-only', '--evidence', '09a-fixtures-cleanup.json'], childEnv, '09a-fixtures-cleanup.json', { cleanup: true }),
    nodeStep('fixtures-residue', `${WAVE2_DIR}/wave2-b3-fixtures.mjs`, ['--apply', '--verify-residue', '--i-understand-lab-only', '--evidence', '09b-fixtures-residue.json'], childEnv, '09b-fixtures-residue.json', { cleanup: true }),
    {
      id: 'teardown',
      kind: 'checks',
      cleanup: true,
      evidence: '10-teardown.json',
      outputs: ['10-teardown.json', 'SHA256SUMS.txt', 'FILELIST.txt', 'redaction-scan.txt', 'operator-witness.json'],
      actions: [
        { kind: 'spawn', confirmProbe: 'pg-down', command: composeCommand(envFile, ['down', '-v', '--remove-orphans'], false) },
        { kind: 'tcp-probe', confirms: 'pg-down', host: '127.0.0.1', port: 15432, expect: 'closed' },
        { kind: 'stop-background' },
        { kind: 'cleanup-path', path: input.runDir ?? null },
        { kind: 'redaction', texts: input.redactionTexts ?? [] },
      ],
    },
    nodeStep('G3-baseline-post', `${LAB182_DIR}/baseline-prod-readonly.mjs`, ['--capture', '--phase', 'post', '--baseline', `${evidenceDir}/01-g1-baseline-pre.json`, '--env-file', envFile, '--evidence-dir', evidenceDir], baselineEnv, '11-g3-baseline-post.json', { cleanup: true }),
  ];
  const bound = resolveBoundE00(input);
  return {
    ...bound,
    schema: 'wave2-window-plan-20261227',
    sourceCommit: bound.sourceCommit,
    e00: E00_STATUS,
    imageBuild: bound.imageBuild,
    imageId: bound.imageId,
    productionImageId: PRODUCTION_IMAGE_ID,
    replacesProductionImage830ec81c: false,
    evidenceDir,
    evidenceManifest: EVIDENCE_MANIFEST,
    lifecycle: {
      owner: `${WAVE2_DIR}/d1-injection.mjs`,
      faultProxy: `${WAVE2_DIR}/wave2-fault-proxy.mjs`,
      decisionReplay: `${WAVE2_DIR}/wave2-decision-replay.mjs`,
      dshHarness: 'NOT_RUN',
    },
    windowConfig: {
      caFile: input.caFile ?? null,
      nodeId: input.nodeId ?? null,
      instanceId: input.instanceId ?? null,
      sessionResourceId: input.sessionResourceId ?? null,
      nodeCertFile: input.nodeCertFile ?? null,
      nodeKeyFile: input.nodeKeyFile ?? null,
      sessionKeysFile: input.sessionKeysFile ?? null,
      releaseKeysFile: input.releaseKeysFile ?? null,
      caddyPort: input.caddyPort ?? null,
      n7TenantId: input.n7TenantId ?? null,
      writeGateTenantId: input.writeGateTenantId ?? null,
      qmsTenantId: input.qmsTenantId ?? null,
      n7SessionId: input.n7SessionId ?? null,
      n7PolicySubject: input.n7PolicySubject ?? null,
      writeGateSessionId: input.writeGateSessionId ?? null,
      writeGateTaskId: input.writeGateTaskId ?? null,
      writeGateGrantId: input.writeGateGrantId ?? null,
      writeGateDelegatedBy: input.writeGateDelegatedBy ?? null,
      writeGateCallId: input.writeGateCallId ?? null,
      writeGateLeaseId: input.writeGateLeaseId ?? null,
      writeGateManifestId: input.writeGateManifestId ?? null,
      writeGateAssignmentId: input.writeGateAssignmentId ?? null,
      writeGatePolicyResource: input.writeGatePolicyResource ?? null,
      writeGatePolicySubject: input.writeGatePolicySubject ?? null,
      qmsSessionId: input.qmsSessionId ?? null,
      qmsTaskId: input.qmsTaskId ?? null,
      qmsGrantId: input.qmsGrantId ?? null,
      qmsDelegatedBy: input.qmsDelegatedBy ?? null,
      qmsCallId: input.qmsCallId ?? null,
      n7TaskId: input.n7TaskId ?? null,
      n7GrantId: input.n7GrantId ?? null,
      fixtureSeedScript: input.fixtureSeedScript ?? null,
      ...Object.fromEntries(Object.keys(d1WindowFields()).map((key) => [key, input[key] ?? null])),
      markerPath: input.markerPath ?? '',
    },
    steps,
  };
}

export function assessWindowGate(input = {}, deps = {}) {
  const refused = ['--build', '--push', '--up', '--ssh', '--docker'].find((flag) => (input.argv ?? []).includes(flag));
  if (refused) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: [refused] };
  if (input.evidenceDir) {
    const archive = evaluateWave2WindowArchive(input.evidenceDir, { exists: input.evidenceExists === true });
    if (!archive.ok) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: archive.reasons };
  }
  const wants = input.understand === true && input.confirm === WAVE2_CONFIRM_VALUE;
  if (!wants) return { execute: false, exitCode: 0, code: 'WAVE2_WINDOW_NOT_RUN', reasons: [] };
  const authorization = evaluateWindowAuthorization(input.authorization);
  if (!authorization.ok) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: authorization.reasons };
  const marker = String(input.labMarker ?? '');
  if (marker !== WAVE2_LAB_MARKER) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: ['lab-marker'] };
  const onLab = (deps.listInterfaces ? localInterfacesIncludeLab(deps.listInterfaces) : input.onIsolatedLab) === true;
  if (!onLab) return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: ['not-on-isolated-lab'] };
  if (input.targetHost && input.targetHost !== 'localhost' && input.targetHost !== '127.0.0.1') {
    return { execute: false, exitCode: 2, code: 'WAVE2_WINDOW_REFUSED', reasons: ['target-host'] };
  }
  return { execute: true, exitCode: 0, code: 'WAVE2_WINDOW_AUTHORIZED', reasons: [] };
}

function commandHasPlaceholder(command) {
  const values = [...Object.values(command?.env ?? {}), ...(command?.args ?? [])];
  return values.some((item) => String(item).includes('__'));
}

async function runAction(action, deps) {
  if (action.kind === 'lf-check') {
    const files = await deps.readTextFiles(action.files);
    const checked = checkControlledLf(files);
    return { ok: checked.ok, reasons: checked.reasons, kind: action.kind };
  }
  if (action.kind === 'template-check') {
    const text = await deps.readText(action.file);
    const checked = assessDshTemplate(text);
    return { ok: checked.ok, reasons: checked.reasons, kind: action.kind };
  }
  if (action.kind === 'materialize-config') {
    try {
      const template = await deps.readText(action.file);
      const text = materializeNodeConfig(template, action.values);
      if (!deps.writeConfig) return { ok: false, reasons: ['write-config'], kind: 'materialize-config' };
      await deps.writeConfig(action.outputPath, text, action.runDir);
      return { ok: true, reasons: [], kind: 'materialize-config', configSha256: sha256Text(text), configPath: action.outputPath };
    } catch (error) {
      return { ok: false, reasons: [error.code || 'placeholder'], kind: 'materialize-config' };
    }
  }
  if (action.kind === 'cleanup-path') {
    const removed = deps.cleanupDir ? await deps.cleanupDir(action.path) : cleanupRunDir(action.path);
    return { ...removed, kind: 'cleanup-path' };
  }
  if (action.kind === 'stop-background') {
    const handles = [...(deps.background ?? [])];
    for (const handle of handles) {
      if (handle.stop) await handle.stop();
      else if (deps.stopPid) await deps.stopPid(handle.pid);
    }
    deps.background.length = 0;
    return { ok: true, reasons: [], kind: 'stop-background', stopped: handles.length };
  }
  if (action.kind === 'redaction') {
    const stored = deps.store ? deps.store.entries().map(([, text]) => text) : [];
    const scan = scanRedactionTexts([...(action.texts ?? []), ...stored]);
    return { ...scan, kind: 'redaction' };
  }
  if (action.kind === 'tcp-probe') {
    const probed = await (deps.probeTcp ?? defaultProbeTcp)(action);
    return { ...probed, kind: 'tcp-probe', confirms: action.confirms ?? null };
  }
  if (action.kind === 'image-inspect') {
    const ref = String(action.command?.args?.at(-1) ?? '');
    if (/NOTRUN|NOT_RUN/i.test(ref) || !deps.input?.expectedImageDigest) {
      return { ok: false, reasons: ['image-ref'], kind: 'image-inspect' };
    }
    assertCommandAllowed(action.command);
    const result = await deps.execute(action.command);
    const digest = String(result.stdout ?? '').trim();
    const judged = evaluateImageInspect({ imageId: digest || null });
    const matched = result.status === 0 && digest === deps.input.expectedImageDigest && judged.ok && judged.imageId === digest;
    return { ok: matched, reasons: matched ? [] : ['image-digest', ...(judged.reasons ?? [])], kind: 'image-inspect', imageId: matched ? digest : null };
  }
  if (action.kind === 'spawn-background') {
    if (commandHasPlaceholder(action.command)) return { ok: false, reasons: ['placeholder'], kind: 'spawn-background' };
    const requiredEnv = ['CONTROL_PLANE', 'NODE_ID', 'MTLS_CLIENT_CERT_FILE', 'MTLS_CLIENT_KEY_FILE', 'MTLS_CA_FILE', 'SESSION_RESOURCE_ID', 'RIT_RESOURCE_ID', 'SESSION_TRUSTED_PUBLIC_KEYS_FILE', 'RELEASE_TRUSTED_PUBLIC_KEYS_FILE'];
    const missingEnv = requiredEnv.filter((key) => !filledSecretFree(action.command?.env?.[key]));
    if (missingEnv.length > 0) return { ok: false, reasons: missingEnv.map((key) => `missing-env:${key}`), kind: 'spawn-background' };
    if (!action.command?.logPath || !String(action.command.logPath).startsWith(`${String(action.command.runDir ?? '').replace(/\\/g, '/')}/`)) {
      return { ok: false, reasons: ['log-path'], kind: 'spawn-background' };
    }
    assertCommandAllowed(action.command);
    const started = deps.spawnBackground ? await deps.spawnBackground(action.command) : await deps.execute(action.command);
    const accepted = acceptChildResult({
      stdout: started?.stdout ?? '',
      status: started?.status ?? 0,
      expectedEvidence: action.evidence,
    });
    const agent = started?.agent ?? parseExecutedPayload(started?.stdout ?? '').payload?.agent;
    if (!accepted.ok) return { ok: false, reasons: accepted.reasons, kind: 'spawn-background' };
    if (!agent?.ritReady || !agent?.mtlsEnrolled || !agent?.heartbeat) return { ok: false, reasons: ['agent-not-ready'], kind: 'spawn-background' };
    if (agent.degraded === true || agent.status421 === true || agent.status401 === true) {
      return { ok: false, reasons: ['agent-unhealthy'], kind: 'spawn-background' };
    }
    const pid = started?.pid ?? agent.pid;
    if (!Number.isInteger(pid) || pid <= 0) return { ok: false, reasons: ['agent-pid'], kind: 'spawn-background' };
    deps.background.push({ pid, stop: started?.stop ?? null });
    return { ok: true, reasons: [], kind: 'spawn-background', pid, evidenceText: accepted.text, evidenceSha256: accepted.evidenceSha256 };
  }
  if (action.kind === 'spawn' || action.command) {
    if (commandHasPlaceholder(action.command)) return { ok: false, reasons: ['placeholder'], kind: 'spawn' };
    assertCommandAllowed(action.command);
    const result = await deps.execute(action.command);
    if (action.proof === 'child-executed') {
      const accepted = acceptChildResult({
        stdout: result?.stdout ?? '',
        status: result?.status ?? 1,
        expectedEvidence: action.evidence,
      });
      return {
        ok: accepted.ok,
        reasons: accepted.reasons,
        kind: 'spawn',
        evidenceText: accepted.text,
        evidenceSha256: accepted.evidenceSha256,
      };
    }
    if (action.confirmProbe) {
      const blob = `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`;
      if (result?.status !== 0) return { ok: false, reasons: ['exit'], kind: 'spawn', status: result?.status };
      if (/NOT_RUN|NOT RUN/.test(blob)) return { ok: false, reasons: ['not-run'], kind: 'spawn' };
      return { ok: true, reasons: [], kind: 'spawn', pendingProbe: action.confirmProbe, status: 0 };
    }
    return { ok: false, reasons: ['exit0-without-proof'], kind: 'spawn', status: result?.status };
  }
  if (action.kind === 'http' || action.request) {
    if (action.request.servername !== 'localhost' || action.request.rejectUnauthorized !== true) {
      return { ok: false, reasons: ['tls'], kind: 'http' };
    }
    if (!filledSecretFree(action.request.caFile)) return { ok: false, reasons: ['ca-file'], kind: 'http' };
    if (String(action.request.url).includes('127.0.0.1')) return { ok: false, reasons: ['origin'], kind: 'http' };
    assertLabHttpUrl(action.request.url);
    const response = await deps.http(action.request);
    const ok = response.status === (action.expectStatus ?? 200);
    return { ok, reasons: ok ? [] : ['status'], kind: 'http', status: response.status, confirms: action.confirms ?? null };
  }
  return { ok: false, reasons: ['action'], kind: action.kind ?? 'unknown' };
}

function rememberEvidence(deps, name, text) {
  deps.store.write(name, text);
  if (deps.writeEvidence) return deps.writeEvidence(name, text, { sha256: sha256Text(text) });
  return null;
}

export async function runWave2Window(input = {}, deps = {}) {
  const plan = buildWindowPlan(input);
  const gate = assessWindowGate(input, deps);
  if (!gate.execute) {
    return {
      ok: gate.exitCode === 0,
      exitCode: gate.exitCode,
      code: gate.code,
      runStatus: 'NOT RUN',
      execution: 'NOT_RUN',
      executionAuthorized: false,
      reasons: gate.reasons,
      plan: redactEvidence(plan),
      results: plan.steps.map((step) => ({ id: step.id, execution: 'NOT_RUN', verdict: 'NOT RUN' })),
    };
  }
  const configGate = assessAuthorizedConfig(input);
  if (!configGate.ok) {
    return {
      ok: false,
      exitCode: 2,
      code: 'WAVE2_WINDOW_REFUSED',
      runStatus: 'NOT RUN',
      execution: 'NOT_RUN',
      executionAuthorized: false,
      reasons: configGate.reasons,
      plan: redactEvidence(plan),
      results: plan.steps.map((step) => ({ id: step.id, execution: 'NOT_RUN', verdict: 'NOT RUN' })),
    };
  }
  const bound = resolveBoundE00(input);
  const boundGate = evaluateBoundWindowE00(bound);
  if (!boundGate.ok) {
    return {
      ok: false,
      exitCode: 2,
      code: 'WAVE2_WINDOW_REFUSED',
      runStatus: 'NOT RUN',
      execution: 'NOT_RUN',
      executionAuthorized: false,
      reasons: boundGate.reasons,
      plan: redactEvidence(plan),
      results: plan.steps.map((step) => ({ id: step.id, execution: 'NOT_RUN', verdict: 'NOT RUN' })),
    };
  }
  let archive = null;
  if (input.persistEvidence === true) archive = openEvidenceArchive(input.evidenceDir);
  const runtime = { ...deps, input, store: createEvidenceStore(archive), background: [] };
  const results = [];
  let failed = false;
  await rememberEvidence(runtime, '00-e00.json', canonicalJson({
    ...bound,
    evidence: '00-e00.json',
  }));
  for (const step of plan.steps) {
    if (failed && step.cleanup !== true) {
      results.push({ id: step.id, execution: 'SKIPPED', verdict: 'NOT RUN', ok: true });
      continue;
    }
    const actions = step.actions ?? [step];
    const actionResults = [];
    const pending = new Set();
    let stepOk = true;
    for (const action of actions) {
      try {
        const outcome = await runAction(action, runtime);
        actionResults.push(outcome);
        if (outcome.pendingProbe) pending.add(outcome.pendingProbe);
        if (outcome.ok && outcome.confirms) pending.delete(outcome.confirms);
        if (!outcome.ok) stepOk = false;
      } catch (error) {
        actionResults.push({ ok: false, reasons: [error.code || error.message || 'error'] });
        stepOk = false;
      }
      if (!stepOk) break;
    }
    if (pending.size > 0) {
      stepOk = false;
      actionResults.push({ ok: false, reasons: ['unconfirmed-exit'] });
    }
    const carried = [...actionResults].reverse().find((item) => item.evidenceText);
    try {
      if (carried) {
        if (sha256Text(carried.evidenceText) !== carried.evidenceSha256) {
          stepOk = false;
          actionResults.push({ ok: false, reasons: ['evidence-sha'] });
        }
        await rememberEvidence(runtime, step.evidence, carried.evidenceText);
        if (runtime.store.text(step.evidence) !== carried.evidenceText) {
          stepOk = false;
          actionResults.push({ ok: false, reasons: ['evidence-file'] });
        }
      } else {
        await rememberEvidence(runtime, step.evidence, canonicalJson({
          id: step.id,
          execution: 'EXECUTED',
          ok: stepOk,
          reasons: actionResults.flatMap((item) => item.reasons ?? []),
        }));
      }
    } catch (error) {
      stepOk = false;
      actionResults.push({ ok: false, reasons: [error.code || 'evidence'] });
    }
    results.push({ id: step.id, execution: 'EXECUTED', verdict: stepOk ? 'PASS' : 'FAIL', ok: stepOk, actions: actionResults.map((item) => ({ ok: item.ok, kind: item.kind, reasons: item.reasons ?? [] })) });
    if (!stepOk) failed = true;
  }
  let seal = { ok: false, reasons: ['redaction-empty'] };
  try {
    seal = sealEvidenceStore(runtime.store);
  } catch (error) {
    seal = { ok: false, reasons: [error.code || 'seal'] };
  }
  if (!seal.ok) failed = true;
  return {
    ok: !failed,
    exitCode: failed ? 1 : 0,
    code: failed ? 'WAVE2_WINDOW_FAIL' : 'WAVE2_WINDOW_EXECUTED',
    runStatus: failed ? 'EXECUTED_LAB_ONLY_FAIL' : 'EXECUTED_LAB_ONLY',
    execution: failed ? 'FAIL' : 'EXECUTED',
    executionAuthorized: true,
    reasons: seal.ok ? [] : seal.reasons,
    plan: redactEvidence(plan),
    results,
    seal,
    evidenceFiles: [...runtime.store.files.keys()],
  };
}

export function defaultExecute(command) {
  assertCommandAllowed(command);
  return spawnSync(command.file, command.args, {
    cwd: command.cwd,
    env: { ...process.env, ...(command.env ?? {}) },
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
}

export function validateExecutableSurface(rootDir) {
  const reasons = [];
  const plan = buildWindowPlan();
  let previous = -1;
  for (const gate of WAVE2_GATES) {
    const at = plan.steps.findIndex((step) => step.id === gate);
    if (at < 0 || at < previous) reasons.push(`gate-order:${gate}`);
    else previous = at;
  }
  const commandBlob = JSON.stringify(plan.steps);
  if (commandBlob.includes(WAVE2_LAB_HOST) || /\bssh\b/.test(commandBlob)) reasons.push('plan-targets-remote');
  if (!commandBlob.includes(`${WAVE2_LAB_ORIGIN}${WAVE2_HEALTHZ_PATH}`)) reasons.push('healthz');
  for (const relative of [...NEW_WAVE2_SCRIPTS, `${WAVE2_DIR}/d1-injection.mjs`, `${WAVE2_DIR}/item220-matrix-hook.mjs`]) {
    let text = '';
    try {
      text = readFileSync(resolve(rootDir, relative), 'utf8');
    } catch {
      reasons.push(`missing:${relative}`);
      continue;
    }
    if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(text)) reasons.push(`secret:${relative}`);
  }
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN', plan };
}
